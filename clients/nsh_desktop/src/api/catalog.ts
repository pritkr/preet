// Catalog API implementing the frozen CatalogApi v1 contract.
// Wraps the hardened InnerTube and collection browse modules with strict
// mapping to Track/CollectionRef and sanitized error messages.

import type { CollectionRef, Track } from "../model/player_model";
import type {
  CatalogApi,
  CollectionDetail,
  HomeSection,
  SearchResults,
  StreamResolution,
} from "../model/v1_contracts";
import { clearBrowseCache, fetchCollectionDetail, isPodcastBrowseId } from "./browse";
import { buildSwrKey, SwrCache } from "./swr_cache";
import {
  fetchExploreYouTubeMusic,
  fetchLikedSongsRaw,
  fetchLibraryPlaylistsRaw,
  fetchSearchSuggestions,
  fetchStreamInfo,
  fetchUpNextQueue,
  redactSensitive,
  searchYouTubeMusicResults,
  setRemoteLikeStatus,
  type YtMusicCollectionMatch,
  type YtMusicTrack,
} from "../ytmusic_live";

export type CatalogErrorCode = "auth_required" | "offline" | "stream_failed" | "collection_failed" | "aborted";

export class CatalogError extends Error {
  readonly code: CatalogErrorCode;
  constructor(code: CatalogErrorCode, message: string) {
    super(message);
    this.name = "CatalogError";
    this.code = code;
  }
}

export const HOME_CACHE_TTL_MS = 5 * 60 * 1000;
export const SEARCH_CACHE_TTL_MS = 2 * 60 * 1000;
export const COLLECTION_CACHE_TTL_MS = 10 * 60 * 1000;
export const CATALOG_CACHE_MAX_ENTRIES = 256;

function safeMessage(error: unknown): string {
  if (error instanceof Error) return redactSensitive(error.message || "");
  return redactSensitive(String(error ?? ""));
}

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  const rec = error !== null && typeof error === "object" ? (error as Record<string, unknown>) : null;
  return rec?.name === "AbortError" || rec?.code === "aborted";
}

function looksOffline(message: string): boolean {
  return /offline|network|failed to fetch|fetch failed|enotfound|econnrefused|timed? ?out|dns/i.test(message);
}

function looksAuthGated(message: string): boolean {
  return /sign in|signin|login|log in|unauthorized|forbidden|\b401\b|\b403\b|po[-_ ]?token|age[- ]?restricted|playability/i.test(message);
}

function mapTrack(raw: YtMusicTrack): Track | null {
  if (raw === null || typeof raw !== "object") return null;
  const videoId = typeof raw.videoId === "string" ? raw.videoId.trim() : "";
  if (!videoId) return null;
  const title = typeof raw.title === "string" ? raw.title.trim() : "";
  if (!title) return null;
  const artist = typeof raw.artist === "string" && raw.artist.trim() ? raw.artist.trim() : "Unknown Artist";
  const album = typeof raw.album === "string" && raw.album.trim() ? raw.album.trim() : undefined;
  const artworkUrl =
    typeof raw.thumbnailUrl === "string" && /^https?:\/\//i.test(raw.thumbnailUrl.trim())
      ? raw.thumbnailUrl.trim()
      : undefined;
  const durationSec =
    typeof raw.durationMs === "number" && Number.isFinite(raw.durationMs) && raw.durationMs > 0
      ? raw.durationMs / 1000
      : undefined;
  return {
    videoId,
    title,
    artist,
    ...(album ? { album } : {}),
    ...(durationSec !== undefined ? { durationSec } : {}),
    ...(artworkUrl ? { artworkUrl } : {}),
  };
}

function mapCollection(raw: YtMusicCollectionMatch): CollectionRef | null {
  if (raw === null || typeof raw !== "object") return null;
  const browseId = typeof raw.browseId === "string" ? raw.browseId.trim() : "";
  const title = typeof raw.title === "string" ? raw.title.trim() : "";
  if (!browseId || !title) return null;
  const kind = raw.kind === "album" || raw.kind === "artist" || raw.kind === "playlist" ? raw.kind : null;
  if (!kind) return null;
  const subtitle = typeof raw.subtitle === "string" && raw.subtitle.trim() ? raw.subtitle.trim() : undefined;
  const artworkUrl =
    typeof raw.artworkUrl === "string" && /^https?:\/\//i.test(raw.artworkUrl.trim())
      ? raw.artworkUrl.trim()
      : undefined;
  return {
    browseId,
    kind,
    title,
    ...(subtitle ? { subtitle } : {}),
    ...(artworkUrl ? { artworkUrl } : {}),
  };
}

function collectionKind(raw: string): "album" | "playlist" | "artist" | null {
  return raw === "album" || raw === "playlist" || raw === "artist" ? raw : null;
}

export interface RemotePlaylistSummary {
  id: string;
  name: string;
  artworkUrl?: string;
  subtitle?: string;
  source: "youtube";
}

export interface ExtendedCatalogApi extends CatalogApi {
  fetchSearchSuggestions(query: string, signal?: AbortSignal): Promise<string[]>;
  fetchLikedSongs(signal?: AbortSignal): Promise<Track[]>;
  fetchLibraryPlaylists(signal?: AbortSignal): Promise<RemotePlaylistSummary[]>;
  syncLike(videoId: string, liked: boolean, signal?: AbortSignal): Promise<boolean>;
  clearCache(): void;
}

export interface CreateCatalogApiOptions {
  fetchHomeRaw?: typeof fetchExploreYouTubeMusic;
  searchRaw?: typeof searchYouTubeMusicResults;
  fetchCollectionRaw?: typeof fetchCollectionDetail;
  fetchUpNextRaw?: typeof fetchUpNextQueue;
  resolveStreamRaw?: typeof fetchStreamInfo;
  fetchSearchSuggestionsRaw?: typeof fetchSearchSuggestions;
  fetchLikedSongsRaw?: typeof fetchLikedSongsRaw;
  fetchLibraryPlaylistsRaw?: typeof fetchLibraryPlaylistsRaw;
  setRemoteLikeRaw?: typeof setRemoteLikeStatus;
  /** Optional shared SWR cache (bounded LRU, 256 entries by default). */
  cache?: SwrCache;
  /** Account scope for cache isolation. May be a getter to follow channel switches. */
  accountKey?: string | (() => string | undefined);
  /** Clock override for cache TTL tests. */
  now?: () => number;
}

export function createCatalogApi(options: CreateCatalogApiOptions = {}): ExtendedCatalogApi {
  const fetchHomeRaw = options.fetchHomeRaw ?? fetchExploreYouTubeMusic;
  const searchRaw = options.searchRaw ?? searchYouTubeMusicResults;
  const fetchCollectionRaw = options.fetchCollectionRaw ?? fetchCollectionDetail;
  const fetchUpNextRaw = options.fetchUpNextRaw ?? fetchUpNextQueue;
  const resolveStreamRaw = options.resolveStreamRaw ?? fetchStreamInfo;
  const searchSuggestionsRaw = options.fetchSearchSuggestionsRaw ?? fetchSearchSuggestions;
  const likedSongsRaw = options.fetchLikedSongsRaw ?? fetchLikedSongsRaw;
  const libraryPlaylistsRaw = options.fetchLibraryPlaylistsRaw ?? fetchLibraryPlaylistsRaw;
  const likeSyncRaw = options.setRemoteLikeRaw ?? setRemoteLikeStatus;

  const catalogCache =
    options.cache ??
    new SwrCache({ maxEntries: CATALOG_CACHE_MAX_ENTRIES, now: options.now });

  const readAccountKey = (): string => {
    const source = options.accountKey;
    if (typeof source === "function") {
      try {
        const value = source();
        return typeof value === "string" ? value : "";
      } catch {
        return "";
      }
    }
    return typeof source === "string" ? source : "";
  };

  interface ActiveWaiter {
    readonly signal?: AbortSignal;
  }
  const waitersByKey = new Map<string, Set<ActiveWaiter>>();

  function registerWaiter(cacheKey: string, signal: AbortSignal | undefined): () => void {
    let set = waitersByKey.get(cacheKey);
    if (!set) {
      set = new Set<ActiveWaiter>();
      waitersByKey.set(cacheKey, set);
    }
    const waiter: ActiveWaiter = { signal };
    set.add(waiter);
    return () => {
      set?.delete(waiter);
      if (set && set.size === 0) waitersByKey.delete(cacheKey);
    };
  }

  function selectLiveWaiter(cacheKey: string): ActiveWaiter | undefined {
    const set = waitersByKey.get(cacheKey);
    if (!set) return undefined;
    for (const waiter of set) {
      if (!waiter.signal?.aborted) return waiter;
    }
    return undefined;
  }

  async function runSharedLoader<T>(
    cacheKey: string,
    loader: (requestSignal: AbortSignal | undefined) => Promise<T>
  ): Promise<T> {
    while (true) {
      const chosen = selectLiveWaiter(cacheKey);
      const requestSignal = chosen?.signal;
      try {
        return await loader(requestSignal);
      } catch (err) {
        // One waiter aborting must not poison a shared load for other live
        // waiters; retry with another waiter's signal when one is available.
        if (!chosen?.signal?.aborted || !isAbortError(err)) throw err;
        const set = waitersByKey.get(cacheKey);
        let hasOtherLive = false;
        if (set) {
          for (const waiter of set) {
            if (waiter !== chosen && !waiter.signal?.aborted) {
              hasOtherLive = true;
              break;
            }
          }
        }
        if (!hasOtherLive) throw err;
      }
    }
  }

  async function loadCached<T>(
    cacheKey: string,
    loader: (requestSignal: AbortSignal | undefined) => Promise<T>,
    signal: AbortSignal | undefined,
    ttlMs: number,
    shouldCache: (value: T) => boolean,
    fallbackMessage: string
  ): Promise<T> {
    if (signal?.aborted) throw new CatalogError("aborted", "Request cancelled.");
    const unregister = registerWaiter(cacheKey, signal);
    try {
      const result = await catalogCache.getOrLoad<T>(
        cacheKey,
        () => runSharedLoader(cacheKey, loader),
        {
          ttlMs,
          signal,
          shouldCache,
          shouldServeStale: () => true,
        }
      );
      if (signal?.aborted) throw new CatalogError("aborted", "Request cancelled.");
      return result.value;
    } catch (err) {
      if (err instanceof CatalogError) throw err;
      if (isAbortError(err, signal)) throw new CatalogError("aborted", "Request cancelled.");
      const message = safeMessage(err);
      throw new CatalogError("collection_failed", message || fallbackMessage);
    } finally {
      unregister();
    }
  }

  return {
    async fetchHome(signal) {
      if (signal?.aborted) throw new CatalogError("aborted", "Request cancelled.");
      return loadCached(
        buildSwrKey("catalog-home", readAccountKey(), "home"),
        async (requestSignal) => {
          try {
            const rawHome = await fetchHomeRaw(requestSignal);
            if (requestSignal?.aborted) throw new CatalogError("aborted", "Request cancelled.");
            if (!rawHome || typeof rawHome !== "object" || !Array.isArray(rawHome.sections)) {
              throw new TypeError("Invalid home sections");
            }
            const sections = rawHome.sections;
            const out: HomeSection[] = [];
            let index = 0;
            for (const section of sections) {
              if (!section || typeof section !== "object") continue;
              const tracks: Track[] = [];
              const collections: CollectionRef[] = [];
              const items = Array.isArray(section.items) ? section.items : [];
              for (const item of items) {
                if (!item || typeof item !== "object") continue;
                if (item.videoId) {
                  const mapped = mapTrack({
                    videoId: item.videoId,
                    title: item.title,
                    artist: item.subtitle,
                    album: "",
                    durationText: "",
                    durationMs: 0,
                    thumbnailUrl: item.thumbnailUrl,
                  });
                  if (mapped) tracks.push(mapped);
                  continue;
                }
                if (item.browseId) {
                  if (item.kind === "mood") continue;
                  const baseKind = collectionKind(item.kind);
                  if (!baseKind) continue;
                  const kind = isPodcastBrowseId(item.browseId) ? "playlist" : baseKind;
                  const mapped = mapCollection({
                    browseId: item.browseId,
                    kind,
                    title: item.title,
                    subtitle: item.subtitle,
                    artworkUrl: item.thumbnailUrl,
                  });
                  if (mapped) collections.push(mapped);
                }
              }
              const title =
                typeof section.title === "string" && section.title.trim()
                  ? section.title.trim()
                  : "Featured";
              const hasTracks = tracks.length > 0;
              const hasCollections = collections.length > 0;
              if (hasTracks && hasCollections) {
                out.push({ id: `home-${index++}-tracks`, title, kind: "tracks", items: tracks });
                out.push({
                  id: `home-${index++}-albums`,
                  title: `${title} · Collections`,
                  kind: "albums",
                  items: collections,
                });
              } else if (hasTracks) {
                out.push({ id: `home-${index++}-tracks`, title, kind: "tracks", items: tracks });
              } else if (hasCollections) {
                out.push({ id: `home-${index++}-albums`, title, kind: "albums", items: collections });
              }
            }
            return out;
          } catch (err) {
            if (err instanceof CatalogError) throw err;
            if (isAbortError(err, requestSignal)) throw new CatalogError("aborted", "Request cancelled.");
            const message = safeMessage(err);
            if (looksOffline(message)) throw new CatalogError("offline", "You're offline. Check your connection.");
            throw new CatalogError("collection_failed", message || "Couldn't load home.");
          }
        },
        signal,
        HOME_CACHE_TTL_MS,
        (value) => Array.isArray(value),
        "Couldn't load home."
      );
    },

    async search(query, signal) {
      const trimmed = typeof query === "string" ? query.trim() : "";
      if (!trimmed) return { query: "", songs: [], albums: [], artists: [] };
      if (signal?.aborted) throw new CatalogError("aborted", "Request cancelled.");
      return loadCached(
        buildSwrKey("catalog-search", readAccountKey(), trimmed),
        async (requestSignal) => {
          try {
            const raw = await searchRaw(trimmed, requestSignal);
            if (requestSignal?.aborted) throw new CatalogError("aborted", "Request cancelled.");
            const songs: Track[] = [];
            for (const track of raw.tracks) {
              const mapped = mapTrack(track);
              if (mapped) songs.push(mapped);
            }
            const albums: CollectionRef[] = [];
            for (const album of raw.albums) {
              const mapped = mapCollection(album);
              if (mapped) albums.push(mapped);
            }
            const artists: CollectionRef[] = [];
            for (const artist of raw.artists) {
              const mapped = mapCollection(artist);
              if (mapped) artists.push(mapped);
            }
            return { query: trimmed, songs, albums, artists };
          } catch (err) {
            if (err instanceof CatalogError) throw err;
            if (isAbortError(err, requestSignal)) throw new CatalogError("aborted", "Request cancelled.");
            const message = safeMessage(err);
            if (looksOffline(message)) throw new CatalogError("offline", "You're offline. Check your connection.");
            throw new CatalogError("collection_failed", message || "Couldn't search right now.");
          }
        },
        signal,
        SEARCH_CACHE_TTL_MS,
        (value) => value !== null && typeof value === "object",
        "Couldn't search right now."
      );
    },

    async fetchCollection(ref, signal) {
      const cleanRef: CollectionRef = {
        browseId: typeof ref?.browseId === "string" ? ref.browseId.trim() : "",
        kind: ref?.kind,
        title: typeof ref?.title === "string" ? ref.title : "",
        ...(ref?.subtitle ? { subtitle: ref.subtitle } : {}),
        ...(ref?.artworkUrl ? { artworkUrl: ref.artworkUrl } : {}),
      };
      if (!cleanRef.browseId) throw new CatalogError("collection_failed", "Couldn't load this collection.");
      return loadCached(
        buildSwrKey("catalog-collection", readAccountKey(), cleanRef.kind ?? "", cleanRef.browseId),
        async (requestSignal) => {
          try {
            const detail = await fetchCollectionRaw(cleanRef.browseId, requestSignal, {
              accountKey: readAccountKey(),
              bypassCache: true,
            });
            if (isAbortError(null, requestSignal)) throw new CatalogError("aborted", "Request cancelled.");
            if (!detail) throw new CatalogError("collection_failed", "Couldn't load this collection.");
            const tracks: Track[] = [];
            for (const item of detail.tracks) {
              if (!item || typeof item !== "object") continue;
              const mapped = mapTrack({
                videoId: item.videoId,
                title: item.title,
                artist: item.artist,
                album: item.album ?? "",
                durationText: item.durationText,
                durationMs: item.durationMs,
                thumbnailUrl: item.thumbnailUrl,
              });
              if (!mapped) continue;
              tracks.push({
                ...mapped,
                ...(item.artistBrowseId ? { artistId: item.artistBrowseId } : {}),
                ...(item.albumBrowseId ? { albumId: item.albumBrowseId } : {}),
              });
            }
            const mergedRef: CollectionRef = {
              ...cleanRef,
              title: detail.title || cleanRef.title,
              ...(detail.subtitle || cleanRef.subtitle ? { subtitle: detail.subtitle || cleanRef.subtitle } : {}),
              ...(detail.thumbnailUrl || cleanRef.artworkUrl
                ? { artworkUrl: detail.thumbnailUrl || cleanRef.artworkUrl }
                : {}),
            };
            const result: CollectionDetail = {
              ref: mergedRef,
              tracks,
              ...(detail.description ? { description: detail.description } : {}),
            };
            return result;
          } catch (err) {
            if (err instanceof CatalogError) throw err;
            if (isAbortError(err, requestSignal)) throw new CatalogError("aborted", "Request cancelled.");
            const message = safeMessage(err);
            if (looksOffline(message)) throw new CatalogError("offline", "You're offline. Check your connection.");
            throw new CatalogError("collection_failed", "Couldn't load this collection.");
          }
        },
        signal,
        COLLECTION_CACHE_TTL_MS,
        (value) =>
          value !== null && typeof value === "object" && Array.isArray((value as CollectionDetail).tracks),
        "Couldn't load this collection."
      );
    },

    async fetchUpNext(videoId, signal) {
      try {
        const raw = await fetchUpNextRaw(videoId, signal);
        if (signal?.aborted) return [];
        const out: Track[] = [];
        for (const track of raw) {
          const mapped = mapTrack(track);
          if (mapped) out.push(mapped);
        }
        return out;
      } catch (err) {
        if (isAbortError(err, signal)) return [];
        return [];
      }
    },

    async resolveStream(videoId, signal) {
      try {
        const info = await resolveStreamRaw(videoId, signal, { preferHls: true });
        if (isAbortError(null, signal)) throw new CatalogError("aborted", "Request cancelled.");
        if (!info || !info.ok) {
          const message = safeMessage(info?.error ?? "");
          if (looksAuthGated(message)) {
            throw new CatalogError("auth_required", "Sign in to play this track.");
          }
          throw new CatalogError("stream_failed", "Couldn't play this track.");
        }
        const direct = typeof info.audioUrl === "string" ? info.audioUrl.trim() : "";
        const hls = typeof info.hlsManifestUrl === "string" ? info.hlsManifestUrl.trim() : "";
        const validDirect = /^https:\/\//i.test(direct) ? direct : "";
        const validHls = /^https:\/\//i.test(hls) ? hls : "";
        const streamUrl = validDirect || validHls;
        if (!streamUrl) throw new CatalogError("stream_failed", "Couldn't play this track.");
        const headers: Record<string, string> | undefined =
          typeof info.userAgent === "string" && info.userAgent.trim()
            ? { "User-Agent": info.userAgent.trim().slice(0, 512) }
            : undefined;
        const resolution: StreamResolution = {
          streamUrl,
          ...(validHls ? { hlsManifestUrl: validHls } : {}),
          ...(info.durationMs > 0 ? { durationSec: info.durationMs / 1000 } : {}),
          mimeType: validDirect
            ? info.mimeType || undefined
            : "application/vnd.apple.mpegurl",
          ...(headers ? { headers } : {}),
        };
        return resolution;
      } catch (err) {
        if (err instanceof CatalogError) throw err;
        if (isAbortError(err, signal)) throw new CatalogError("aborted", "Request cancelled.");
        const message = safeMessage(err);
        if (looksOffline(message)) throw new CatalogError("offline", "You're offline. Check your connection.");
        if (looksAuthGated(message)) throw new CatalogError("auth_required", "Sign in to play this track.");
        throw new CatalogError("stream_failed", "Couldn't play this track.");
      }
    },

    async fetchSearchSuggestions(query, signal) {
      const trimmed = typeof query === "string" ? query.trim() : "";
      if (!trimmed || signal?.aborted) return [];
      try {
        const raw = await searchSuggestionsRaw(trimmed, signal);
        if (signal?.aborted) return [];
        if (!Array.isArray(raw)) return [];
        const out: string[] = [];
        for (const item of raw) {
          if (typeof item !== "string") continue;
          const text = item.trim();
          if (text) out.push(text);
        }
        return out;
      } catch {
        return [];
      }
    },

    async fetchLikedSongs(signal) {
      if (signal?.aborted) return [];
      try {
        const raw = await likedSongsRaw(signal);
        if (signal?.aborted) return [];
        if (!Array.isArray(raw)) return [];
        const out: Track[] = [];
        for (const track of raw) {
          const mapped = mapTrack(track);
          if (mapped) out.push(mapped);
        }
        return out;
      } catch {
        return [];
      }
    },

    async fetchLibraryPlaylists(signal) {
      if (signal?.aborted) return [];
      try {
        const raw = await libraryPlaylistsRaw(signal);
        if (signal?.aborted) return [];
        if (!Array.isArray(raw)) return [];
        const out: RemotePlaylistSummary[] = [];
        const seen = new Set<string>();
        for (const item of raw) {
          if (!item || item.kind !== "playlist") continue;
          const id = typeof item.browseId === "string" ? item.browseId.trim() : "";
          const name = typeof item.title === "string" ? item.title.trim() : "";
          if (!id || !name || seen.has(id)) continue;
          seen.add(id);
          const subtitle = typeof item.subtitle === "string" && item.subtitle.trim() ? item.subtitle.trim() : undefined;
          const artworkUrl =
            typeof item.artworkUrl === "string" && /^https?:\/\//i.test(item.artworkUrl.trim())
              ? item.artworkUrl.trim()
              : undefined;
          out.push({
            id,
            name,
            ...(artworkUrl ? { artworkUrl } : {}),
            ...(subtitle ? { subtitle } : {}),
            source: "youtube",
          });
        }
        return out;
      } catch {
        return [];
      }
    },

    async syncLike(videoId, liked, signal) {
      const cleanId = typeof videoId === "string" ? videoId.trim() : "";
      if (!cleanId || signal?.aborted) return false;
      try {
        const ok = await likeSyncRaw(cleanId, Boolean(liked), signal);
        if (signal?.aborted) return false;
        return Boolean(ok);
      } catch (err) {
        if (isAbortError(err, signal)) return false;
        if (err instanceof CatalogError) throw err;
        const message = safeMessage(err);
        if (looksAuthGated(message)) {
          throw new CatalogError("auth_required", "Sign in to update your library.");
        }
        throw new CatalogError("stream_failed", "Couldn't update your library.");
      }
    },

    clearCache() {
      catalogCache.clear();
      waitersByKey.clear();
      clearBrowseCache();
    },
  };
}

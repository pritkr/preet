// Desktop runtime composition root implementing the frozen factory and extended
// authenticated, account-isolated, offline-resilient runtime facade.

import type {
  AuthStatus,
  BrandChannel,
  DesktopRuntime,
  DesktopRuntimeOverrides,
  HydratedSession,
  MediaServiceClient,
  PlaybackSnapshot,
  PlaybackStatus,
  PlaylistRecord,
  StoreClient,
  Track,
} from "../model/v1_contracts";
import { DEFAULT_SESSION_SETTINGS } from "../model/v1_contracts";
import { createAuthClient, redactClientAuthError } from "./auth_client";
import { createDownloadsClient, type DownloadsClient } from "./downloads_client";
import { setInnerTubeTransport, type InnerTubeTransport } from "../ytmusic_live";
import { createCatalogApi } from "../api/catalog";
import { createLyricsApi } from "../api/lyrics";
import { createMediaService, DEFAULT_BRIDGE_PORT } from "./media_service";
import { createNavStore } from "./nav_store";
import { createPlaybackController } from "./playback_controller";
import { createProgressBus } from "./progress_bus";
import { createSessionPrefs } from "./session_prefs";
import {
  createStoreClient,
  type ExtendedStoreClient,
  type StoredDownloadRecord,
} from "./store_client";
import { createSubscriptionsClient, type SubscriptionsClient } from "./subscriptions_client";
import { createWatchClient, type WatchClient } from "./watch_client";

const GUEST_ACCOUNT_ID = "guest";
const HISTORY_LIMIT = 24;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const TOKEN_INVALID_RE = /[\u0000-\u0020\u007f]/;

function resolveLoopbackBridgeBinding(
  rawBaseUrl: string | undefined,
  rawToken: string | undefined,
): { baseUrl: string; token: string } | null {
  if (typeof rawToken !== "string") return null;
  const token = rawToken.trim();
  if (!token || TOKEN_INVALID_RE.test(token)) return null;
  const candidateUrl =
    typeof rawBaseUrl === "string" && rawBaseUrl.trim()
      ? rawBaseUrl.trim().replace(/\/+$/, "")
      : `http://127.0.0.1:${DEFAULT_BRIDGE_PORT}`;
  if (CONTROL_CHAR_RE.test(candidateUrl)) return null;
  let parsed: URL;
  try {
    parsed = new URL(candidateUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:") return null;
  if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) return null;
  if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
  return { baseUrl: candidateUrl, token };
}

type NowPlayingStatus = "idle" | "loading" | "playing" | "paused" | "error";

type MediaCommand =
  | { type: "play" | "pause" | "toggle" | "next" | "previous" | "stop" }
  | { type: "seek"; positionMs: number };

type NowPlayingMetadata = {
  videoId: string | null;
  title: string;
  artist: string;
  album?: string;
  artworkUrl?: string;
  durationMs?: number;
  positionMs?: number;
  status: NowPlayingStatus;
};

type OptionalExtendedMedia = MediaServiceClient & {
  isOffline?(): boolean;
  setAccountHeader?(accountId: string | null): void;
  setNowPlayingMetadata?(meta: NowPlayingMetadata): Promise<void>;
  onMediaCommand?(listener: (cmd: MediaCommand) => void): () => void;
};

type OptionalExtendedStore = StoreClient & Partial<ExtendedStoreClient>;

export interface RuntimeAccountState {
  readonly mode: "anonymous" | "authenticated";
  readonly health: "ok" | "expired" | "error";
  readonly activeAccountId: string; // "guest" when anonymous
  readonly activeChannel: BrandChannel | null;
  readonly channels: readonly BrandChannel[];
  readonly syncing: boolean;
  readonly offline: boolean;
  readonly lastSyncAtMs: number | null;
  readonly lastError: string | null;
}

export interface PersonalizedSnapshot {
  readonly accountId: string;
  readonly likes: readonly Track[];
  readonly playlists: readonly PlaylistRecord[];
  readonly history: readonly Track[];
  readonly downloads: readonly StoredDownloadRecord[];
  readonly offline: boolean;
  readonly lastError: string | null;
}

export interface LibraryFacade {
  getSnapshot(): PersonalizedSnapshot;
  subscribe(listener: (snap: PersonalizedSnapshot) => void): () => void;
  refresh(): Promise<PersonalizedSnapshot>;
  toggleLike(track: Track): Promise<boolean>;
  createPlaylist(name: string): Promise<PlaylistRecord | null>;
  renamePlaylist(playlistId: string, name: string): Promise<PlaylistRecord | null>;
  deletePlaylist(playlistId: string): Promise<boolean>;
  addToPlaylist(playlistId: string, track: Track): Promise<boolean>;
  removeFromPlaylist(playlistId: string, videoId: string): Promise<boolean>;
  clearHistory(): Promise<boolean>;
  recordPlay(track: Track): Promise<void>;
  queueDownload(track: Track): Promise<boolean>;
  removeDownload(videoId: string): Promise<boolean>;
}

export interface StartupTimings {
  readonly bootStartMs: number;
  readonly firstPaintMs: number | null;
  readonly bridgeReadyMs: number | null;
  readonly hydratedMs: number | null;
}

export interface ExtendedDesktopRuntimeOverrides extends DesktopRuntimeOverrides {
  watch?: WatchClient | null;
  subscriptions?: SubscriptionsClient | null;
  downloads?: DownloadsClient | null;
  fetchImpl?: typeof fetch;
}

export interface ExtendedDesktopRuntime extends DesktopRuntime {
  readonly library: LibraryFacade;
  readonly watch: WatchClient | null;
  readonly subscriptions: SubscriptionsClient | null;
  readonly downloads: DownloadsClient | null;
  readonly bridgeBound: boolean;
  getAccountState(): RuntimeAccountState;
  subscribeAccount(listener: (state: RuntimeAccountState) => void): () => void;
  syncAuthState(): Promise<RuntimeAccountState>;
  switchAccount(channelId: string): Promise<RuntimeAccountState>;
  signOutAndIsolate(): Promise<RuntimeAccountState>;
  clearRuntimeError(): void;
  getStartupTimings(): StartupTimings;
  markFirstPaint(): StartupTimings;
}

function resolveAccountId(status: AuthStatus): string {
  if (status.mode !== "authenticated") return GUEST_ACCOUNT_ID;
  return status.activeChannel?.id ?? "authenticated";
}

function isMediaOffline(media: OptionalExtendedMedia): boolean {
  try {
    return typeof media.isOffline === "function" && media.isOffline();
  } catch {
    return false;
  }
}

function isOfflineError(err: unknown, media: OptionalExtendedMedia): boolean {
  if (isMediaOffline(media)) return true;
  if (err === null || err === undefined) return false;
  if (typeof err === "object") {
    const rec = err as { code?: unknown; message?: unknown };
    if (
      rec.code === "network" ||
      rec.code === "timeout" ||
      rec.code === "unavailable" ||
      rec.code === "offline"
    ) {
      return true;
    }
    if (typeof rec.message === "string") {
      return /offline|network|unavailable|timed out|failed to fetch|econnrefused|enotfound/i.test(
        rec.message,
      );
    }
  }
  if (typeof err === "string") {
    return /offline|network|unavailable|timed out|failed to fetch|econnrefused|enotfound/i.test(err);
  }
  return false;
}

function toSafeErrorMessage(err: unknown, fallback: string): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : fallback;
  const redacted = redactClientAuthError(raw);
  return redacted || fallback;
}

function mapNowPlayingStatus(status: PlaybackStatus, hasTrack: boolean): NowPlayingStatus {
  if (!hasTrack) return status === "error" ? "error" : "idle";
  if (status === "playing") return "playing";
  if (status === "paused") return "paused";
  if (status === "loading" || status === "buffering") return "loading";
  if (status === "error") return "error";
  return "idle";
}

function nowMs(): number {
  if (typeof performance !== "undefined" && typeof performance.now === "function") {
    const v = performance.now();
    if (Number.isFinite(v) && v >= 0) return Math.round(v * 100) / 100;
  }
  return Date.now();
}

function safeNotify<T>(listeners: ReadonlySet<(value: T) => void>, value: T): void {
  for (const listener of listeners) {
    try {
      listener(value);
    } catch {
      // Listener errors must never break runtime state updates.
    }
  }
}

export function createDesktopRuntime(
  overrides: ExtendedDesktopRuntimeOverrides = {},
): ExtendedDesktopRuntime {
  const bootStartMs = nowMs();
  const bridgeBinding = resolveLoopbackBridgeBinding(overrides.baseUrl, overrides.token);
  const fetchImpl = overrides.fetchImpl;
  const watch: WatchClient | null =
    overrides.watch !== undefined
      ? overrides.watch
      : bridgeBinding
        ? (() => {
            try {
              return createWatchClient({
                baseUrl: bridgeBinding.baseUrl,
                token: bridgeBinding.token,
                ...(fetchImpl ? { fetchImpl } : {}),
              });
            } catch {
              return null;
            }
          })()
        : null;
  const subscriptions: SubscriptionsClient | null =
    overrides.subscriptions !== undefined
      ? overrides.subscriptions
      : bridgeBinding
        ? (() => {
            try {
              return createSubscriptionsClient({
                baseUrl: bridgeBinding.baseUrl,
                token: bridgeBinding.token,
                ...(fetchImpl ? { fetchImpl } : {}),
              });
            } catch {
              return null;
            }
          })()
        : null;
  const downloads: DownloadsClient | null =
    overrides.downloads !== undefined
      ? overrides.downloads
      : bridgeBinding
        ? (() => {
            try {
              return createDownloadsClient({
                baseUrl: bridgeBinding.baseUrl,
                token: bridgeBinding.token,
                ...(fetchImpl ? { fetchImpl } : {}),
              });
            } catch {
              return null;
            }
          })()
        : null;
  const bridgeBound = watch !== null || subscriptions !== null || downloads !== null;
  const media: OptionalExtendedMedia =
    overrides.media ??
    createMediaService({
      ...(overrides.baseUrl ? { baseUrl: overrides.baseUrl } : {}),
      ...(overrides.token !== undefined ? { token: overrides.token } : {}),
    });
  const catalog = overrides.catalog ?? createCatalogApi();
  const lyrics = overrides.lyrics ?? createLyricsApi();
  const store: OptionalExtendedStore = overrides.store ?? createStoreClient(media);
  const auth = overrides.auth ?? createAuthClient(media);
  const progressBus = overrides.progressBus ?? createProgressBus();
  const nav = overrides.nav ?? createNavStore();

  let prefs: DesktopRuntimeOverrides["prefs"] | undefined = overrides.prefs;
  const playback =
    overrides.playback ??
    createPlaybackController({
      media,
      catalog,
      progressBus,
      onQueueChange: (snapshot) => {
        if (prefs) void prefs.persistQueue(snapshot).catch(() => undefined);
      },
    });
  if (!prefs) prefs = createSessionPrefs({ store });
  const resolvedPrefs = prefs;

  let disposed = false;
  let accountGen = 0;

  // ---- Startup timing marks (no secrets/URLs ever recorded) ----
  let firstPaintMs: number | null = null;
  let bridgeReadyMs: number | null = null;
  let hydratedMs: number | null = null;

  function currentStartupTimings(): StartupTimings {
    return {
      bootStartMs,
      firstPaintMs,
      bridgeReadyMs,
      hydratedMs,
    };
  }

  function markStartupTime(): number {
    return Math.max(bootStartMs, nowMs());
  }

  // ---- Account state ----
  let accountState: RuntimeAccountState = {
    mode: "anonymous",
    health: "ok",
    activeAccountId: GUEST_ACCOUNT_ID,
    activeChannel: null,
    channels: [],
    syncing: false,
    offline: isMediaOffline(media),
    lastSyncAtMs: null,
    lastError: null,
  };
  const accountListeners = new Set<(state: RuntimeAccountState) => void>();

  // ---- Authenticated InnerTube transport ----
  // Routes InnerTube calls through the local media service's /auth/innertube proxy
  // only while a healthy authenticated session is active. Anonymous sessions never
  // touch /auth/innertube.
  const innerTubeTransport: InnerTubeTransport = async (endpoint, body, signal) => {
    if (disposed || accountState.mode !== "authenticated" || typeof media.request !== "function") {
      throw new Error("unauthenticated");
    }
    const res = await media.request<unknown>("/auth/innertube", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint, body }),
      ...(signal ? { signal } : {}),
    });
    const rec =
      res && typeof res === "object" && !Array.isArray(res)
        ? (res as Record<string, unknown>)
        : null;
    if (!rec || rec.ok === false) {
      const code = typeof rec?.code === "string" ? rec.code : "";
      if (code === "expired" || code === "unauthenticated") {
        throw new Error("InnerTube auth expired (401)");
      }
      throw new Error(toSafeErrorMessage(rec?.error, "InnerTube proxy request failed"));
    }
    const data = rec.data;
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw new Error("InnerTube proxy returned non-object data");
    }
    return data as Record<string, unknown>;
  };

  function syncInnerTubeTransport(): void {
    if (
      !disposed &&
      accountState.mode === "authenticated" &&
      accountState.health === "ok" &&
      typeof media.request === "function"
    ) {
      setInnerTubeTransport(innerTubeTransport);
    } else {
      setInnerTubeTransport(null);
    }
  }

  function setAccountState(next: Partial<RuntimeAccountState>): RuntimeAccountState {
    accountState = { ...accountState, ...next };
    syncInnerTubeTransport();
    safeNotify(accountListeners, accountState);
    return accountState;
  }

  function applyAccountHeader(accountId: string): void {
    try {
      if (typeof media.setAccountHeader === "function") {
        media.setAccountHeader(accountId === GUEST_ACCOUNT_ID ? null : accountId);
      }
    } catch {
      // Best effort.
    }
  }

  // ---- Personalized library state ----
  let librarySnap: PersonalizedSnapshot = {
    accountId: GUEST_ACCOUNT_ID,
    likes: [],
    playlists: [],
    history: [],
    downloads: [],
    offline: isMediaOffline(media),
    lastError: null,
  };
  const libraryListeners = new Set<(snap: PersonalizedSnapshot) => void>();

  function setLibrarySnap(next: Partial<PersonalizedSnapshot>): PersonalizedSnapshot {
    librarySnap = { ...librarySnap, ...next };
    safeNotify(libraryListeners, librarySnap);
    return librarySnap;
  }

  function clearLibraryState(accountId: string): void {
    setLibrarySnap({
      accountId,
      likes: [],
      playlists: [],
      history: [],
      downloads: [],
      offline: isMediaOffline(media),
      lastError: null,
    });
  }

  function markOffline(offline: boolean): void {
    if (accountState.offline !== offline) setAccountState({ offline });
    if (librarySnap.offline !== offline) setLibrarySnap({ offline });
  }

  // ---- Library facade ----
  const library: LibraryFacade = {
    getSnapshot() {
      return librarySnap;
    },

    subscribe(listener) {
      libraryListeners.add(listener);
      return () => {
        libraryListeners.delete(listener);
      };
    },

    async refresh() {
      if (disposed) return librarySnap;
      const gen = accountGen;
      if (isMediaOffline(media)) {
        markOffline(true);
        return librarySnap;
      }

      const [likesRes, playlistsRes, historyRes, downloadsRes] = await Promise.allSettled([
        store.getLikes(),
        store.getPlaylists(),
        store.getHistory(),
        typeof store.getDownloads === "function" ? store.getDownloads() : Promise.resolve([]),
      ]);

      if (disposed || gen !== accountGen) return librarySnap;

      const results = [likesRes, playlistsRes, historyRes, downloadsRes];
      const allRejected = results.every((res) => res.status === "rejected");
      const anyOffline = results.some(
        (res) => res.status === "rejected" && isOfflineError(res.reason, media),
      );
      const firstError = results.find((res) => res.status === "rejected");

      if (anyOffline) markOffline(true);
      else if (results.some((res) => res.status === "fulfilled")) markOffline(false);

      const patch: Partial<PersonalizedSnapshot> = {
        accountId: accountState.activeAccountId,
        likes: likesRes.status === "fulfilled" ? [...likesRes.value] : librarySnap.likes,
        playlists:
          playlistsRes.status === "fulfilled" ? [...playlistsRes.value] : librarySnap.playlists,
        history: historyRes.status === "fulfilled" ? [...historyRes.value] : librarySnap.history,
        downloads:
          downloadsRes.status === "fulfilled" ? [...downloadsRes.value] : librarySnap.downloads,
        lastError:
          allRejected && firstError?.status === "rejected" && !anyOffline
            ? toSafeErrorMessage(firstError.reason, "Couldn't load library.")
            : null,
      };
      return setLibrarySnap(patch);
    },

    async toggleLike(track) {
      if (disposed || !track?.videoId) return false;
      const gen = accountGen;
      const prevLikes = librarySnap.likes;
      const wasLiked = prevLikes.some((item) => item.videoId === track.videoId);
      const nextLikes = wasLiked
        ? prevLikes.filter((item) => item.videoId !== track.videoId)
        : [track, ...prevLikes];

      setLibrarySnap({ likes: nextLikes, lastError: null });

      try {
        if (wasLiked) await store.unlike(track.videoId);
        else await store.like(track);
        if (!disposed && gen === accountGen) markOffline(false);
        return true;
      } catch (err) {
        if (disposed || gen !== accountGen) return false;
        if (isOfflineError(err, media)) {
          markOffline(true);
          return true;
        }
        setLibrarySnap({
          likes: prevLikes,
          lastError: toSafeErrorMessage(err, "Couldn't update liked songs."),
        });
        return false;
      }
    },

    async createPlaylist(name) {
      if (disposed) return null;
      const clean = typeof name === "string" ? name.trim() : "";
      if (!clean) {
        setLibrarySnap({ lastError: "Playlist name is required." });
        return null;
      }
      const gen = accountGen;
      try {
        const created = await store.createPlaylist(clean);
        if (disposed || gen !== accountGen) return null;
        markOffline(false);
        const existing = librarySnap.playlists.filter((p) => p.id !== created.id);
        setLibrarySnap({ playlists: [created, ...existing], lastError: null });
        return created;
      } catch (err) {
        if (disposed || gen !== accountGen) return null;
        if (isOfflineError(err, media)) {
          markOffline(true);
          const local: PlaylistRecord = {
            id: `local-${Date.now()}`,
            name: clean,
            tracks: [],
            updatedAtMs: Date.now(),
          };
          setLibrarySnap({ playlists: [local, ...librarySnap.playlists], lastError: null });
          return local;
        }
        setLibrarySnap({
          lastError: toSafeErrorMessage(err, "Couldn't create playlist."),
        });
        return null;
      }
    },

    async renamePlaylist(playlistId, name) {
      if (disposed) return null;
      const cleanId = typeof playlistId === "string" ? playlistId.trim() : "";
      const cleanName = typeof name === "string" ? name.trim() : "";
      if (!cleanId || !cleanName) return null;
      const prevPlaylists = librarySnap.playlists;
      const idx = prevPlaylists.findIndex((p) => p.id === cleanId);
      if (idx === -1) return null;
      const target = prevPlaylists[idx]!;
      const optimistic: PlaylistRecord = { ...target, name: cleanName, updatedAtMs: Date.now() };
      const nextPlaylists = prevPlaylists.slice();
      nextPlaylists[idx] = optimistic;

      const gen = accountGen;
      setLibrarySnap({ playlists: nextPlaylists, lastError: null });

      if (typeof store.renamePlaylist !== "function") {
        return optimistic;
      }

      try {
        const updated = await store.renamePlaylist(cleanId, cleanName);
        if (disposed || gen !== accountGen) return null;
        markOffline(false);
        const merged = librarySnap.playlists.map((p) =>
          p.id === cleanId ? { ...p, ...updated, tracks: updated.tracks.length > 0 ? updated.tracks : p.tracks } : p,
        );
        setLibrarySnap({ playlists: merged, lastError: null });
        return merged.find((p) => p.id === cleanId) ?? updated;
      } catch (err) {
        if (disposed || gen !== accountGen) return null;
        if (isOfflineError(err, media)) {
          markOffline(true);
          return optimistic;
        }
        setLibrarySnap({
          playlists: prevPlaylists,
          lastError: toSafeErrorMessage(err, "Couldn't rename playlist."),
        });
        return null;
      }
    },

    async deletePlaylist(playlistId) {
      if (disposed) return false;
      const cleanId = typeof playlistId === "string" ? playlistId.trim() : "";
      if (!cleanId) return false;
      const prevPlaylists = librarySnap.playlists;
      const gen = accountGen;
      setLibrarySnap({
        playlists: prevPlaylists.filter((p) => p.id !== cleanId),
        lastError: null,
      });

      try {
        await store.deletePlaylist(cleanId);
        if (!disposed && gen === accountGen) markOffline(false);
        return true;
      } catch (err) {
        if (disposed || gen !== accountGen) return false;
        if (isOfflineError(err, media)) {
          markOffline(true);
          return true;
        }
        setLibrarySnap({
          playlists: prevPlaylists,
          lastError: toSafeErrorMessage(err, "Couldn't delete playlist."),
        });
        return false;
      }
    },

    async addToPlaylist(playlistId, track) {
      if (disposed || !track?.videoId) return false;
      const cleanId = typeof playlistId === "string" ? playlistId.trim() : "";
      if (!cleanId) return false;
      const prevPlaylists = librarySnap.playlists;
      const gen = accountGen;
      const nextPlaylists = prevPlaylists.map((p) => {
        if (p.id !== cleanId) return p;
        if (p.tracks.some((t) => t.videoId === track.videoId)) return p;
        return { ...p, tracks: [...p.tracks, track], updatedAtMs: Date.now() };
      });
      setLibrarySnap({ playlists: nextPlaylists, lastError: null });

      try {
        await store.addToPlaylist(cleanId, track);
        if (!disposed && gen === accountGen) markOffline(false);
        return true;
      } catch (err) {
        if (disposed || gen !== accountGen) return false;
        if (isOfflineError(err, media)) {
          markOffline(true);
          return true;
        }
        setLibrarySnap({
          playlists: prevPlaylists,
          lastError: toSafeErrorMessage(err, "Couldn't add track to playlist."),
        });
        return false;
      }
    },

    async removeFromPlaylist(playlistId, videoId) {
      if (disposed) return false;
      const cleanId = typeof playlistId === "string" ? playlistId.trim() : "";
      const cleanVideoId = typeof videoId === "string" ? videoId.trim() : "";
      if (!cleanId || !cleanVideoId) return false;
      const prevPlaylists = librarySnap.playlists;
      const gen = accountGen;
      const nextPlaylists = prevPlaylists.map((p) => {
        if (p.id !== cleanId) return p;
        return {
          ...p,
          tracks: p.tracks.filter((t) => t.videoId !== cleanVideoId),
          updatedAtMs: Date.now(),
        };
      });
      setLibrarySnap({ playlists: nextPlaylists, lastError: null });

      if (typeof store.removeFromPlaylist !== "function") {
        return true;
      }

      try {
        await store.removeFromPlaylist(cleanId, cleanVideoId);
        if (!disposed && gen === accountGen) markOffline(false);
        return true;
      } catch (err) {
        if (disposed || gen !== accountGen) return false;
        if (isOfflineError(err, media)) {
          markOffline(true);
          return true;
        }
        setLibrarySnap({
          playlists: prevPlaylists,
          lastError: toSafeErrorMessage(err, "Couldn't remove track from playlist."),
        });
        return false;
      }
    },

    async clearHistory() {
      if (disposed) return false;
      const prevHistory = librarySnap.history;
      const gen = accountGen;
      setLibrarySnap({ history: [], lastError: null });

      if (typeof store.clearHistory !== "function") {
        return true;
      }

      try {
        await store.clearHistory();
        if (!disposed && gen === accountGen) markOffline(false);
        return true;
      } catch (err) {
        if (disposed || gen !== accountGen) return false;
        if (isOfflineError(err, media)) {
          markOffline(true);
          return true;
        }
        setLibrarySnap({
          history: prevHistory,
          lastError: toSafeErrorMessage(err, "Couldn't clear history."),
        });
        return false;
      }
    },

    async recordPlay(track) {
      if (disposed || !track?.videoId) return;
      const gen = accountGen;
      const prev = librarySnap.history;
      if (prev[0]?.videoId !== track.videoId) {
        setLibrarySnap({ history: [track, ...prev].slice(0, HISTORY_LIMIT) });
      }
      try {
        await store.recordHistory(track);
        if (!disposed && gen === accountGen) markOffline(false);
      } catch (err) {
        if (!disposed && gen === accountGen && isOfflineError(err, media)) {
          markOffline(true);
        }
      }
    },

    async queueDownload(track) {
      if (disposed || !track?.videoId) return false;
      const gen = accountGen;
      const prevDownloads = librarySnap.downloads;
      const now = Date.now();
      const existing = prevDownloads.find((d) => d.videoId === track.videoId);
      const record: StoredDownloadRecord = {
        videoId: track.videoId,
        track,
        status: "queued",
        progressPct: 0,
        addedAtMs: existing?.addedAtMs ?? now,
        updatedAtMs: now,
      };
      const nextDownloads = existing
        ? prevDownloads.map((d) => (d.videoId === track.videoId ? record : d))
        : [record, ...prevDownloads];

      setLibrarySnap({ downloads: nextDownloads, lastError: null });

      if (typeof store.saveDownload !== "function") {
        return true;
      }

      try {
        await store.saveDownload(record);
        if (!disposed && gen === accountGen) markOffline(false);
        return true;
      } catch (err) {
        if (disposed || gen !== accountGen) return false;
        if (isOfflineError(err, media)) {
          markOffline(true);
          return true;
        }
        setLibrarySnap({
          downloads: prevDownloads,
          lastError: toSafeErrorMessage(err, "Couldn't queue download."),
        });
        return false;
      }
    },

    async removeDownload(videoId) {
      if (disposed) return false;
      const cleanId = typeof videoId === "string" ? videoId.trim() : "";
      if (!cleanId) return false;
      const gen = accountGen;
      const prevDownloads = librarySnap.downloads;
      setLibrarySnap({
        downloads: prevDownloads.filter((d) => d.videoId !== cleanId),
        lastError: null,
      });

      if (typeof store.removeDownload !== "function") {
        return true;
      }

      try {
        await store.removeDownload(cleanId);
        if (!disposed && gen === accountGen) markOffline(false);
        return true;
      } catch (err) {
        if (disposed || gen !== accountGen) return false;
        if (isOfflineError(err, media)) {
          markOffline(true);
          return true;
        }
        setLibrarySnap({
          downloads: prevDownloads,
          lastError: toSafeErrorMessage(err, "Couldn't remove download."),
        });
        return false;
      }
    },
  };

  // ---- Auth lifecycle ----
  async function syncAuthState(): Promise<RuntimeAccountState> {
    if (disposed) return accountState;
    const gen = accountGen;
    setAccountState({ syncing: true, lastError: null });
    try {
      const status = await auth.getStatus();
      if (disposed || gen !== accountGen) return accountState;
      const nextAccountId = resolveAccountId(status);
      const accountChanged = nextAccountId !== accountState.activeAccountId;
      applyAccountHeader(nextAccountId);
      if (accountChanged) {
        accountGen += 1;
        clearLibraryState(nextAccountId);
      }
      return setAccountState({
        mode: status.mode,
        health: status.health,
        activeAccountId: nextAccountId,
        activeChannel: status.activeChannel ?? null,
        channels: [...status.channels],
        syncing: false,
        offline: isMediaOffline(media),
        lastSyncAtMs: Date.now(),
        lastError: null,
      });
    } catch (err) {
      if (disposed || gen !== accountGen) return accountState;
      const offline = isOfflineError(err, media);
      return setAccountState({
        syncing: false,
        offline,
        lastError: offline ? null : toSafeErrorMessage(err, "Couldn't sync account state."),
      });
    }
  }

  async function switchAccount(channelId: string): Promise<RuntimeAccountState> {
    if (disposed) return accountState;
    const cleanId = typeof channelId === "string" ? channelId.trim() : "";
    if (!cleanId) {
      return setAccountState({ lastError: "Channel identifier is required." });
    }
    const gen = ++accountGen;
    clearLibraryState(cleanId);
    setAccountState({ syncing: true, lastError: null });
    try {
      const status = await auth.switchChannel(cleanId);
      if (disposed || gen !== accountGen) return accountState;
      const nextAccountId = resolveAccountId(status);
      applyAccountHeader(nextAccountId);
      clearLibraryState(nextAccountId);
      setAccountState({
        mode: status.mode,
        health: status.health,
        activeAccountId: nextAccountId,
        activeChannel: status.activeChannel ?? null,
        channels: [...status.channels],
        syncing: false,
        offline: isMediaOffline(media),
        lastSyncAtMs: Date.now(),
        lastError: null,
      });
      await library.refresh();
      return accountState;
    } catch (err) {
      if (disposed || gen !== accountGen) return accountState;
      const offline = isOfflineError(err, media);
      return setAccountState({
        syncing: false,
        offline,
        lastError: offline ? null : toSafeErrorMessage(err, "Couldn't switch account."),
      });
    }
  }

  async function signOutAndIsolate(): Promise<RuntimeAccountState> {
    if (disposed) return accountState;
    const gen = ++accountGen;
    applyAccountHeader(GUEST_ACCOUNT_ID);
    clearLibraryState(GUEST_ACCOUNT_ID);
    setAccountState({
      mode: "anonymous",
      health: "ok",
      activeAccountId: GUEST_ACCOUNT_ID,
      activeChannel: null,
      channels: [],
      syncing: true,
      lastError: null,
    });
    try {
      await auth.signOut();
      if (disposed || gen !== accountGen) return accountState;
      setAccountState({
        syncing: false,
        offline: isMediaOffline(media),
        lastSyncAtMs: Date.now(),
        lastError: null,
      });
      try {
        await library.refresh();
      } catch {
        // Best effort.
      }
      return accountState;
    } catch (err) {
      if (disposed || gen !== accountGen) return accountState;
      const offline = isOfflineError(err, media);
      return setAccountState({
        syncing: false,
        offline,
        lastError: offline ? null : toSafeErrorMessage(err, "Couldn't sign out cleanly."),
      });
    }
  }

  // ---- Now-playing metadata & OS media command wiring ----
  let lastMetaKey = "";
  const publishNowPlaying = (snap: PlaybackSnapshot): void => {
    if (disposed || typeof media.setNowPlayingMetadata !== "function") return;
    const track = snap.activeEntry?.track ?? null;
    const status = mapNowPlayingStatus(snap.status, track !== null);
    const durationMs =
      track?.durationSec !== undefined && Number.isFinite(track.durationSec) && track.durationSec > 0
        ? Math.round(track.durationSec * 1000)
        : undefined;
    const positionMs = (() => {
      try {
        const pos = progressBus.getSnapshot().positionMs;
        return Number.isFinite(pos) && pos >= 0 ? Math.round(pos) : undefined;
      } catch {
        return undefined;
      }
    })();
    const key = [
      track?.videoId ?? "",
      track?.title ?? "",
      track?.artist ?? "",
      track?.album ?? "",
      track?.artworkUrl ?? "",
      durationMs ?? "",
      status,
    ].join("|");
    if (key === lastMetaKey) return;
    lastMetaKey = key;
    const meta: NowPlayingMetadata = {
      videoId: track?.videoId ?? null,
      title: track?.title ?? "",
      artist: track?.artist ?? "",
      ...(track?.album ? { album: track.album } : {}),
      ...(track?.artworkUrl ? { artworkUrl: track.artworkUrl } : {}),
      ...(durationMs !== undefined ? { durationMs } : {}),
      ...(positionMs !== undefined ? { positionMs } : {}),
      status,
    };
    try {
      void media.setNowPlayingMetadata(meta).catch(() => undefined);
    } catch {
      // Best effort.
    }
  };

  let unsubPlayback: (() => void) | null = null;
  if (typeof playback.subscribe === "function") {
    try {
      unsubPlayback = playback.subscribe(publishNowPlaying);
    } catch {
      unsubPlayback = null;
    }
  }

  let unsubMediaCmd: (() => void) | null = null;
  if (typeof media.onMediaCommand === "function") {
    try {
      unsubMediaCmd = media.onMediaCommand((cmd) => {
        if (disposed || !cmd) return;
        try {
          switch (cmd.type) {
            case "play":
            case "toggle":
              void playback.togglePlayPause?.();
              break;
            case "pause":
            case "stop":
              void playback.pause?.();
              break;
            case "next":
              void playback.next?.();
              break;
            case "previous":
              void playback.prev?.();
              break;
            case "seek":
              void playback.seekTo?.(cmd.positionMs);
              break;
          }
        } catch {
          // Best effort.
        }
      });
    } catch {
      unsubMediaCmd = null;
    }
  }

  return {
    media,
    catalog,
    lyrics,
    store,
    auth,
    progressBus,
    playback,
    nav,
    prefs: resolvedPrefs,
    library,
    watch,
    subscriptions,
    downloads,
    bridgeBound,

    getAccountState() {
      return accountState;
    },

    subscribeAccount(listener) {
      accountListeners.add(listener);
      return () => {
        accountListeners.delete(listener);
      };
    },

    syncAuthState,
    switchAccount,
    signOutAndIsolate,

    clearRuntimeError() {
      if (accountState.lastError !== null) setAccountState({ lastError: null });
      if (librarySnap.lastError !== null) setLibrarySnap({ lastError: null });
    },

    async hydrate() {
      if (disposed) return;
      let hydrated: HydratedSession | null = null;
      try {
        hydrated = await resolvedPrefs.hydrate();
      } catch {
        hydrated = null;
      }
      const settings = (() => {
        try {
          return resolvedPrefs.getSettings();
        } catch {
          return hydrated?.settings ?? DEFAULT_SESSION_SETTINGS;
        }
      })();
      if (hydrated?.queue && hydrated.queue.entries.length > 0) {
        try {
          playback.restorePersistedQueue(hydrated.queue);
        } catch {
          // Corrupt persisted queue is ignored.
        }
      }
      try {
        await playback.hydrateFromBridge();
      } catch {
        // Bridge down: keep local state usable.
      } finally {
        if (bridgeReadyMs === null && !disposed) bridgeReadyMs = markStartupTime();
      }
      try {
        await playback.setVolume(settings.volume);
      } catch {
        // Best effort.
      }
      if (!disposed && (typeof media.request === "function" || overrides.auth !== undefined || overrides.store !== undefined)) {
        try {
          await syncAuthState();
        } catch {
          // Best effort.
        }
        try {
          await library.refresh();
        } catch {
          // Best effort.
        }
      }
      if (hydratedMs === null && !disposed) hydratedMs = markStartupTime();
    },

    getStartupTimings() {
      return currentStartupTimings();
    },

    markFirstPaint() {
      if (firstPaintMs === null) firstPaintMs = markStartupTime();
      return currentStartupTimings();
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      accountGen += 1;
      setInnerTubeTransport(null);
      if (unsubMediaCmd) {
        try {
          unsubMediaCmd();
        } catch {
          // ignore
        }
        unsubMediaCmd = null;
      }
      if (unsubPlayback) {
        try {
          unsubPlayback();
        } catch {
          // ignore
        }
        unsubPlayback = null;
      }
      accountListeners.clear();
      libraryListeners.clear();
      try {
        playback.dispose();
      } catch {
        // ignore
      }
      try {
        resolvedPrefs.dispose();
      } catch {
        // ignore
      }
      try {
        const bus = progressBus as { reset?: () => void; dispose?: () => void };
        if (typeof bus.reset === "function") bus.reset();
        if (typeof bus.dispose === "function") bus.dispose();
      } catch {
        // ignore
      }
      try {
        const navDisposable = nav as { dispose?: () => void };
        if (typeof navDisposable.dispose === "function") navDisposable.dispose();
      } catch {
        // ignore
      }
    },
  };
}

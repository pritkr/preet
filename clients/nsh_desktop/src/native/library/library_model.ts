// Pure Preet desktop library model helpers.
// Zero "nsh" imports, zero raw color literals, zero character-level lyric splitting.

import type { Track } from "../../model/player_model";
import type {
  OfflineQueueItem,
  OfflineQueueItemStatus,
  OfflineQueueState,
} from "../../model/offline_queue_model";
import type { PlaylistRecord } from "../../model/v1_contracts";
import type { LibraryAlbum } from "../v1_props";

export type ExtendedLibraryTab =
  | "playlists"
  | "songs"
  | "albums"
  | "artists"
  | "history"
  | "downloads";

export type LibrarySortKey =
  | "recent"
  | "title"
  | "artist"
  | "album"
  | "duration"
  | "track_count"
  | "name";

export type LibrarySortDirection = "asc" | "desc";

export interface LibraryArtist {
  key: string;
  name: string;
  artistId?: string;
  artworkUrl?: string;
  trackCount: number;
  albumCount: number;
  tracks: readonly Track[];
}

export interface HistoryEntry {
  track: Track;
  playedAtMs: number;
  playCount: number;
}

export type HistoryBucketLabel = "Today" | "Yesterday" | "This week" | "Earlier";

export interface HistoryBucket {
  label: HistoryBucketLabel;
  entries: readonly HistoryEntry[];
}

export type DownloadStatus =
  | "queued"
  | "downloading"
  | "completed"
  | "failed"
  | "paused";

export interface DownloadItem {
  videoId: string;
  track: Track;
  status: DownloadStatus;
  progressPct: number;
  bytesDownloaded?: number;
  totalBytes?: number;
  error?: string;
  addedAtMs: number;
  updatedAtMs: number;
}

export type LibrarySourceFilter = "all" | "youtube" | "local";

export type LibraryItemSource = "youtube" | "local";

export const LIBRARY_SOURCE_FILTERS: readonly {
  readonly id: LibrarySourceFilter;
  readonly label: string;
}[] = [
  { id: "all", label: "All" },
  { id: "youtube", label: "YouTube Music" },
  { id: "local", label: "Local" },
];

export const EXTENDED_LIBRARY_TABS: readonly ExtendedLibraryTab[] = [
  "playlists",
  "songs",
  "albums",
  "artists",
  "history",
  "downloads",
];

export const EXTENDED_TAB_LABELS: Record<ExtendedLibraryTab, string> = {
  playlists: "Playlists",
  songs: "Songs",
  albums: "Albums",
  artists: "Artists",
  history: "History",
  downloads: "Downloads",
};

const SORT_OPTIONS: Record<ExtendedLibraryTab, readonly LibrarySortKey[]> = {
  playlists: ["recent", "name", "track_count"],
  songs: ["recent", "title", "artist", "album", "duration"],
  albums: ["recent", "title", "artist", "track_count"],
  artists: ["name", "track_count"],
  history: ["recent", "title", "artist"],
  downloads: ["recent", "title", "artist", "duration"],
};

const AUTO_PLAYLIST_ID = "liked_music";
const MAX_PLAYLIST_NAME_LEN = 80;
const HISTORY_BUCKET_ORDER: readonly HistoryBucketLabel[] = [
  "Today",
  "Yesterday",
  "This week",
  "Earlier",
];

function cleanText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeText(value: unknown): string {
  return cleanText(value).normalize("NFC").toLowerCase();
}

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function queryTokens(query: unknown): string[] {
  const normalized = normalizeText(query);
  if (normalized.length === 0) return [];
  return normalized.split(/\s+/u).filter((token) => token.length > 0);
}

function matchesTokens(
  parts: readonly unknown[],
  tokens: readonly string[],
): boolean {
  if (tokens.length === 0) return true;
  const haystack = parts.map((part) => normalizeText(part)).join(" ");
  return tokens.every((token) => haystack.includes(token));
}

function copyList<T>(value: readonly T[] | null | undefined): T[] {
  return Array.isArray(value) ? value.slice() : [];
}

export function sortOptionsForTab(
  tab: ExtendedLibraryTab,
): readonly LibrarySortKey[] {
  return SORT_OPTIONS[tab] ?? SORT_OPTIONS.songs;
}

export function reorderPlaylistTracks<T>(
  tracks: readonly T[],
  fromIndex: number,
  toIndex: number,
): T[] {
  const list = copyList(tracks);
  if (list.length <= 1) return list;
  if (!Number.isFinite(fromIndex) || !Number.isFinite(toIndex)) return list;
  const clamp = (idx: number): number =>
    Math.max(0, Math.min(list.length - 1, Math.trunc(idx)));
  const from = clamp(fromIndex);
  const to = clamp(toIndex);
  if (from === to) return list;
  const moved = list[from];
  if (moved === undefined) return list;
  list.splice(from, 1);
  list.splice(to, 0, moved);
  return list;
}

// ---- Derivation ----

function albumKey(track: Track): string {
  const albumId = cleanText(track.albumId);
  if (albumId.length > 0) return `album:${albumId}`;
  return `album:${normalizeText(track.album)}::${normalizeText(track.artist)}`;
}

export function deriveAlbums(tracks: readonly Track[]): LibraryAlbum[] {
  const order: string[] = [];
  const grouped = new Map<
    string,
    { title: string; artist: string; artworkUrl?: string; tracks: Track[] }
  >();

  for (const track of copyList(tracks)) {
    if (!track || typeof track !== "object") continue;
    const albumTitle = cleanText(track.album);
    const albumId = cleanText(track.albumId);
    if (albumTitle.length === 0 && albumId.length === 0) continue;

    const key = albumKey(track);
    let group = grouped.get(key);
    if (!group) {
      group = {
        title: albumTitle.length > 0 ? albumTitle : "Untitled album",
        artist: cleanText(track.artist) || "Unknown artist",
        tracks: [],
      };
      const artwork = cleanText(track.artworkUrl);
      if (artwork.length > 0) group.artworkUrl = artwork;
      grouped.set(key, group);
      order.push(key);
    } else if (group.artworkUrl === undefined) {
      const artwork = cleanText(track.artworkUrl);
      if (artwork.length > 0) group.artworkUrl = artwork;
    }
    group.tracks.push(track);
  }

  return order.map((key) => {
    const group = grouped.get(key)!;
    const album: LibraryAlbum =
      group.artworkUrl !== undefined
        ? {
            key,
            title: group.title,
            artist: group.artist,
            artworkUrl: group.artworkUrl,
            tracks: group.tracks,
          }
        : { key, title: group.title, artist: group.artist, tracks: group.tracks };
    return album;
  });
}

function artistKey(track: Track): string {
  const artistId = cleanText(track.artistId);
  if (artistId.length > 0) return `artist:${artistId}`;
  return `artist:${normalizeText(track.artist)}`;
}

export function deriveArtists(tracks: readonly Track[]): LibraryArtist[] {
  const order: string[] = [];
  const grouped = new Map<
    string,
    {
      name: string;
      artistId?: string;
      artworkUrl?: string;
      tracks: Track[];
      albums: Set<string>;
    }
  >();

  for (const track of copyList(tracks)) {
    if (!track || typeof track !== "object") continue;
    const name = cleanText(track.artist);
    const artistId = cleanText(track.artistId);
    if (name.length === 0) continue;

    const key = artistKey(track);
    let group = grouped.get(key);
    if (!group) {
      group = { name, tracks: [], albums: new Set<string>() };
      if (artistId.length > 0) group.artistId = artistId;
      const artwork = cleanText(track.artworkUrl);
      if (artwork.length > 0) group.artworkUrl = artwork;
      grouped.set(key, group);
      order.push(key);
    } else {
      if (group.artistId === undefined && artistId.length > 0) {
        group.artistId = artistId;
      }
      if (group.artworkUrl === undefined) {
        const artwork = cleanText(track.artworkUrl);
        if (artwork.length > 0) group.artworkUrl = artwork;
      }
    }
    group.tracks.push(track);

    const albumId = cleanText(track.albumId);
    const albumTitle = normalizeText(track.album);
    if (albumId.length > 0) group.albums.add(`id:${albumId}`);
    else if (albumTitle.length > 0) group.albums.add(`title:${albumTitle}`);
  }

  return order.map((key) => {
    const group = grouped.get(key)!;
    const artist: LibraryArtist = {
      key,
      name: group.name,
      ...(group.artistId !== undefined ? { artistId: group.artistId } : {}),
      ...(group.artworkUrl !== undefined ? { artworkUrl: group.artworkUrl } : {}),
      trackCount: group.tracks.length,
      albumCount: group.albums.size,
      tracks: group.tracks,
    };
    return artist;
  });
}

export function buildLikedAutoPlaylist(
  likes: readonly Track[],
  ownerName?: string,
): PlaylistRecord {
  void ownerName;
  return {
    id: AUTO_PLAYLIST_ID,
    name: "Liked Music",
    tracks: copyList(likes),
    updatedAtMs: Date.now(),
  };
}

// ---- Filtering ----

export function filterTracks(tracks: readonly Track[], query: string): Track[] {
  const tokens = queryTokens(query);
  return copyList(tracks).filter(
    (track) =>
      !!track &&
      matchesTokens([track.title, track.artist, track.album], tokens),
  );
}

export function filterPlaylists(
  playlists: readonly PlaylistRecord[],
  query: string,
): PlaylistRecord[] {
  const tokens = queryTokens(query);
  return copyList(playlists).filter(
    (playlist) => !!playlist && matchesTokens([playlist.name], tokens),
  );
}

export function inferTrackSource(
  track: Track | null | undefined,
): LibraryItemSource {
  const source =
    track && typeof track === "object"
      ? (track as { source?: unknown }).source
      : undefined;
  if (typeof source === "string") {
    const normalized = source.trim().toLowerCase();
    if (normalized === "local") return "local";
    if (normalized === "youtube" || normalized === "ytm") return "youtube";
  }
  return "youtube";
}

export function inferPlaylistSource(
  playlist: PlaylistRecord | null | undefined,
): LibraryItemSource {
  const source =
    playlist && typeof playlist === "object"
      ? (playlist as { source?: unknown }).source
      : undefined;
  if (typeof source === "string") {
    const normalized = source.trim().toLowerCase();
    if (normalized === "youtube" || normalized === "ytm") return "youtube";
    if (normalized === "local") return "local";
  }
  const id = cleanText(playlist?.id);
  if (id === AUTO_PLAYLIST_ID || id.startsWith("VL")) return "youtube";
  return "local";
}

export function filterTracksBySource(
  tracks: readonly Track[],
  source: LibrarySourceFilter,
): Track[] {
  const list = copyList(tracks);
  if (source === "all") return list;
  return list.filter(
    (track) => !!track && inferTrackSource(track) === source,
  );
}

export function filterPlaylistsBySource(
  playlists: readonly PlaylistRecord[],
  source: LibrarySourceFilter,
): PlaylistRecord[] {
  const list = copyList(playlists);
  if (source === "all") return list;
  return list.filter(
    (playlist) => !!playlist && inferPlaylistSource(playlist) === source,
  );
}

export function filterAlbums(
  albums: readonly LibraryAlbum[],
  query: string,
): LibraryAlbum[] {
  const tokens = queryTokens(query);
  return copyList(albums).filter(
    (album) => !!album && matchesTokens([album.title, album.artist], tokens),
  );
}

export function filterArtists(
  artists: readonly LibraryArtist[],
  query: string,
): LibraryArtist[] {
  const tokens = queryTokens(query);
  return copyList(artists).filter(
    (artist) => !!artist && matchesTokens([artist.name], tokens),
  );
}

export function filterHistory(
  entries: readonly HistoryEntry[],
  query: string,
): HistoryEntry[] {
  const tokens = queryTokens(query);
  return copyList(entries).filter(
    (entry) =>
      !!entry &&
      !!entry.track &&
      matchesTokens(
        [entry.track.title, entry.track.artist, entry.track.album],
        tokens,
      ),
  );
}

export function filterDownloads(
  items: readonly DownloadItem[],
  query: string,
): DownloadItem[] {
  const tokens = queryTokens(query);
  return copyList(items).filter(
    (item) =>
      !!item &&
      ((!!item.track &&
        matchesTokens(
          [item.track.title, item.track.artist, item.track.album],
          tokens,
        )) ||
        tokens.every((token) => normalizeText(item.videoId).includes(token))),
  );
}

// ---- Sorting ----

function compareText(a: unknown, b: unknown): number {
  const left = normalizeText(a);
  const right = normalizeText(b);
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function defaultDirection(key: LibrarySortKey): LibrarySortDirection {
  return key === "recent" ? "desc" : "asc";
}

function stableSort<T>(
  items: readonly T[],
  keyFn: (item: T, index: number) => string | number,
  dir: LibrarySortDirection,
): T[] {
  const sign = dir === "desc" ? -1 : 1;
  const decorated = copyList(items).map((item, index) => ({
    item,
    index,
    key: keyFn(item, index),
  }));
  decorated.sort((a, b) => {
    let cmp: number;
    if (typeof a.key === "number" && typeof b.key === "number") {
      cmp = a.key === b.key ? 0 : a.key < b.key ? -1 : 1;
    } else {
      cmp = compareText(a.key, b.key);
    }
    if (cmp !== 0) return cmp * sign;
    return a.index - b.index;
  });
  return decorated.map((entry) => entry.item);
}

function trackDuration(track: Track): number {
  return Math.max(0, finiteOr(track?.durationSec, 0));
}

function totalDuration(tracks: readonly Track[]): number {
  let total = 0;
  for (const track of copyList(tracks)) total += trackDuration(track);
  return total;
}

function trackSortKey(track: Track, key: LibrarySortKey, index: number): string | number {
  switch (key) {
    case "recent":
      return -index;
    case "title":
    case "name":
    case "track_count":
      return cleanText(track?.title);
    case "artist":
      return cleanText(track?.artist);
    case "album":
      return cleanText(track?.album);
    case "duration":
      return trackDuration(track);
  }
}

export function sortTracks(
  tracks: readonly Track[],
  key: LibrarySortKey,
  dir?: LibrarySortDirection,
): Track[] {
  return stableSort(
    tracks,
    (track, index) => trackSortKey(track, key, index),
    dir ?? defaultDirection(key),
  );
}

function playlistSortKey(
  playlist: PlaylistRecord,
  key: LibrarySortKey,
): string | number {
  const name = cleanText(playlist?.name);
  switch (key) {
    case "recent":
      return finiteOr(playlist?.updatedAtMs, 0);
    case "name":
    case "title":
    case "artist":
    case "album":
      return name;
    case "track_count":
      return copyList(playlist?.tracks).length;
    case "duration":
      return totalDuration(playlist?.tracks);
  }
}

export function sortPlaylists(
  playlists: readonly PlaylistRecord[],
  key: LibrarySortKey,
  dir?: LibrarySortDirection,
): PlaylistRecord[] {
  return stableSort(
    playlists,
    (playlist) => playlistSortKey(playlist, key),
    dir ?? defaultDirection(key),
  );
}

function albumSortKey(
  album: LibraryAlbum,
  key: LibrarySortKey,
  index: number,
): string | number {
  switch (key) {
    case "recent":
      return -index;
    case "title":
    case "album":
    case "name":
      return cleanText(album?.title);
    case "artist":
      return cleanText(album?.artist);
    case "track_count":
      return copyList(album?.tracks).length;
    case "duration":
      return totalDuration(album?.tracks);
  }
}

export function sortAlbums(
  albums: readonly LibraryAlbum[],
  key: LibrarySortKey,
  dir?: LibrarySortDirection,
): LibraryAlbum[] {
  return stableSort(
    albums,
    (album, index) => albumSortKey(album, key, index),
    dir ?? defaultDirection(key),
  );
}

function artistSortKey(
  artist: LibraryArtist,
  key: LibrarySortKey,
  index: number,
): string | number {
  switch (key) {
    case "recent":
      return -index;
    case "name":
    case "title":
    case "artist":
    case "album":
      return cleanText(artist?.name);
    case "track_count":
      return finiteOr(artist?.trackCount, copyList(artist?.tracks).length);
    case "duration":
      return totalDuration(artist?.tracks);
  }
}

export function sortArtists(
  artists: readonly LibraryArtist[],
  key: LibrarySortKey,
  dir?: LibrarySortDirection,
): LibraryArtist[] {
  return stableSort(
    artists,
    (artist, index) => artistSortKey(artist, key, index),
    dir ?? defaultDirection(key),
  );
}

function downloadSortKey(
  item: DownloadItem,
  key: LibrarySortKey,
  index: number,
): string | number {
  const track = item?.track;
  switch (key) {
    case "recent":
      return finiteOr(item?.addedAtMs, -index);
    case "title":
    case "name":
    case "track_count":
      return cleanText(track?.title);
    case "artist":
      return cleanText(track?.artist);
    case "album":
      return cleanText(track?.album);
    case "duration":
      return trackDuration(track);
  }
}

export function sortDownloads(
  items: readonly DownloadItem[],
  key: LibrarySortKey,
  dir?: LibrarySortDirection,
): DownloadItem[] {
  return stableSort(
    items,
    (item, index) => downloadSortKey(item, key, index),
    dir ?? defaultDirection(key),
  );
}

// ---- History ----

export function normalizeHistoryEntries(
  tracks: readonly Track[],
  existing: readonly HistoryEntry[] = [],
  nowMs?: number,
): HistoryEntry[] {
  const now = finiteOr(nowMs, Date.now());

  const priorById = new Map<string, HistoryEntry>();
  for (const entry of copyList(existing)) {
    const id = cleanText(entry?.track?.videoId);
    if (id.length > 0 && !priorById.has(id)) priorById.set(id, entry);
  }

  const order: string[] = [];
  const counts = new Map<string, number>();
  const firstTrack = new Map<string, Track>();

  for (const track of copyList(tracks)) {
    const id = cleanText(track?.videoId);
    if (id.length === 0) continue;
    if (!counts.has(id)) {
      order.push(id);
      counts.set(id, 0);
      firstTrack.set(id, track);
    }
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }

  return order.map((id, index) => {
    const prior = priorById.get(id);
    const occurrences = counts.get(id) ?? 1;
    const priorCount =
      prior && typeof prior.playCount === "number" && Number.isFinite(prior.playCount) && prior.playCount > 0
        ? prior.playCount
        : 0;
    const playedAtMs =
      prior && typeof prior.playedAtMs === "number" && Number.isFinite(prior.playedAtMs)
        ? prior.playedAtMs
        : Math.max(0, now - index);
    return {
      track: firstTrack.get(id) ?? prior!.track,
      playedAtMs,
      playCount: Math.max(priorCount, occurrences),
    };
  });
}

function startOfLocalDay(ms: number): number {
  const date = new Date(ms);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function shiftLocalDays(dayStartMs: number, deltaDays: number): number {
  const date = new Date(dayStartMs);
  date.setDate(date.getDate() + deltaDays);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

export function groupHistoryByDate(
  entries: readonly HistoryEntry[],
  nowMs?: number,
): HistoryBucket[] {
  const now = finiteOr(nowMs, Date.now());
  const todayStart = startOfLocalDay(now);
  const yesterdayStart = shiftLocalDays(todayStart, -1);
  const weekStart = shiftLocalDays(todayStart, -6);

  const buckets: Record<HistoryBucketLabel, HistoryEntry[]> = {
    Today: [],
    Yesterday: [],
    "This week": [],
    Earlier: [],
  };

  for (const entry of copyList(entries)) {
    if (!entry) continue;
    const playedAtMs = entry.playedAtMs;
    let label: HistoryBucketLabel;
    if (typeof playedAtMs !== "number" || !Number.isFinite(playedAtMs)) {
      label = "Earlier";
    } else if (playedAtMs >= todayStart) {
      label = "Today";
    } else if (playedAtMs >= yesterdayStart) {
      label = "Yesterday";
    } else if (playedAtMs >= weekStart) {
      label = "This week";
    } else {
      label = "Earlier";
    }
    buckets[label].push(entry);
  }

  return HISTORY_BUCKET_ORDER.filter((label) => buckets[label].length > 0).map(
    (label) => ({ label, entries: buckets[label] }),
  );
}

// ---- Formatting ----

export function formatBytes(bytes: number | undefined): string {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) {
    return "0 B";
  }
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  if (unitIndex === 0) return `${Math.round(value)} B`;
  const rounded = Math.round(value * 10) / 10;
  const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  return `${text} ${units[unitIndex]}`;
}

export function formatPlaylistMeta(
  playlist: PlaylistRecord,
  ownerName?: string,
): string {
  if (playlist?.id === AUTO_PLAYLIST_ID) return "Auto playlist";
  const count = copyList(playlist?.tracks).length;
  const trackLabel = `${count} ${count === 1 ? "track" : "tracks"}`;
  const owner = cleanText(ownerName);
  return owner.length > 0 ? `${owner} • ${trackLabel}` : trackLabel;
}

// ---- Downloads ----

function clampProgressPct(pct: number): number {
  if (typeof pct !== "number" || !Number.isFinite(pct)) return 0;
  if (pct <= 0) return 0;
  if (pct >= 100) return 100;
  return pct;
}

function validByteCount(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

export function enqueueDownload(
  items: readonly DownloadItem[],
  track: Track,
  nowMs?: number,
): DownloadItem[] {
  const list = copyList(items);
  const videoId = cleanText(track?.videoId);
  if (videoId.length === 0) return list;
  if (list.some((item) => item?.videoId === videoId)) return list;
  const now = finiteOr(nowMs, Date.now());
  return [
    ...list,
    {
      videoId,
      track,
      status: "queued",
      progressPct: 0,
      addedAtMs: now,
      updatedAtMs: now,
    },
  ];
}

export function updateDownloadProgress(
  items: readonly DownloadItem[],
  videoId: string,
  progressPct: number,
  bytesDownloaded?: number,
  totalBytes?: number,
  nowMs?: number,
): DownloadItem[] {
  const id = cleanText(videoId);
  const now = finiteOr(nowMs, Date.now());
  return copyList(items).map((item) => {
    if (!item || item.videoId !== id) return item;
    const pct = clampProgressPct(progressPct);
    const status: DownloadStatus =
      pct >= 100 ? "completed" : item.status === "completed" ? "completed" : "downloading";
    const { error: _error, ...rest } = item;
    const next: DownloadItem = {
      ...rest,
      status,
      progressPct: status === "completed" ? 100 : pct,
      updatedAtMs: now,
    };
    if (validByteCount(bytesDownloaded)) next.bytesDownloaded = bytesDownloaded;
    if (validByteCount(totalBytes)) next.totalBytes = totalBytes;
    if (status === "completed" && validByteCount(next.totalBytes)) {
      next.bytesDownloaded = next.totalBytes;
    }
    return next;
  });
}

export function setDownloadStatus(
  items: readonly DownloadItem[],
  videoId: string,
  status: DownloadStatus,
  error?: string,
  nowMs?: number,
): DownloadItem[] {
  const id = cleanText(videoId);
  const now = finiteOr(nowMs, Date.now());
  return copyList(items).map((item) => {
    if (!item || item.videoId !== id) return item;
    const { error: _error, ...rest } = item;
    const next: DownloadItem = {
      ...rest,
      status,
      progressPct:
        status === "completed"
          ? 100
          : status === "queued"
            ? 0
            : clampProgressPct(item.progressPct),
      updatedAtMs: now,
    };
    if (status === "completed" && validByteCount(next.totalBytes)) {
      next.bytesDownloaded = next.totalBytes;
    }
    if (status === "failed") {
      const message = cleanText(error);
      next.error = message.length > 0 ? message : "Download failed";
    }
    return next;
  });
}

export function retryDownload(
  items: readonly DownloadItem[],
  videoId: string,
  nowMs?: number,
): DownloadItem[] {
  const id = cleanText(videoId);
  const now = finiteOr(nowMs, Date.now());
  return copyList(items).map((item) => {
    if (!item || item.videoId !== id) return item;
    if (item.status !== "failed" && item.status !== "paused") return item;
    const { error: _error, bytesDownloaded: _bytes, ...rest } = item;
    return {
      ...rest,
      status: "queued",
      progressPct: 0,
      updatedAtMs: now,
    };
  });
}

export function formatHonestDownloadStatus(item: DownloadItem): {
  readonly label: string;
  readonly detail?: string;
  readonly tone: "accent" | "neutral" | "danger";
} {
  const status = item?.status;
  if (status === "completed") return { label: "Downloaded", tone: "accent" };
  if (status === "downloading") {
    return { label: "Downloading", tone: "accent" };
  }
  if (status === "paused") return { label: "Paused", tone: "neutral" };
  if (status === "failed") {
    return {
      label: "Failed",
      detail: cleanText(item?.error) || "Download failed",
      tone: "danger",
    };
  }
  const error = cleanText(item?.error).toLowerCase();
  if (error.includes("preetd") || error.includes("daemon")) {
    return {
      label: "Unavailable offline",
      detail: "Background downloader not running",
      tone: "neutral",
    };
  }
  return {
    label: "Queued",
    detail: "Waiting for offline download worker",
    tone: "neutral",
  };
}

export function removeDownload(
  items: readonly DownloadItem[],
  videoId: string,
): DownloadItem[] {
  const id = cleanText(videoId);
  return copyList(items).filter((item) => !!item && item.videoId !== id);
}

export function clearCompletedDownloads(
  items: readonly DownloadItem[],
): DownloadItem[] {
  return copyList(items).filter(
    (item) => !!item && item.status !== "completed",
  );
}

const DEFAULT_FALLBACK_RETRY_POLICY = {
  baseDelayMs: 1_000,
  factor: 2,
  maxDelayMs: 60_000,
  maxRetries: 5,
  jitterRatio: 0,
} as const;

export function downloadItemsToOfflineQueue(
  items: readonly DownloadItem[],
  options?: { readonly pausedAll?: boolean },
): OfflineQueueState {
  const mapped: OfflineQueueItem[] = copyList(items)
    .filter((item): item is DownloadItem => !!item && cleanText(item.videoId).length > 0)
    .map((item) => {
      const id = cleanText(item.videoId);
      const status: OfflineQueueItemStatus = item.status;
      const bytesDownloaded = validByteCount(item.bytesDownloaded) ? item.bytesDownloaded : 0;
      const totalBytes = validByteCount(item.totalBytes) ? item.totalBytes : 0;
      const addedAtMs = validByteCount(item.addedAtMs) ? item.addedAtMs : 0;
      const updatedAtMs = validByteCount(item.updatedAtMs) ? item.updatedAtMs : addedAtMs;
      const errorText = cleanText(item.error);
      const artist = cleanText(item.track?.artist);
      return {
        id,
        trackId: id,
        title: cleanText(item.track?.title) || id,
        ...(artist.length > 0 ? { artist } : {}),
        status,
        bytesDownloaded,
        totalBytes,
        speedBytesPerSec: 0,
        attempt: status === "failed" ? 1 : 0,
        maxRetries: DEFAULT_FALLBACK_RETRY_POLICY.maxRetries,
        nextRetryAtMs: null,
        lastError: errorText.length > 0 ? errorText : null,
        addedAtMs,
        updatedAtMs,
        completedAtMs: status === "completed" ? updatedAtMs : null,
      };
    });
  return {
    items: mapped,
    wifiOnly: true,
    network: "wifi",
    pausedAll: options?.pausedAll === true,
    maxConcurrent: 2,
    retryPolicy: { ...DEFAULT_FALLBACK_RETRY_POLICY },
  };
}

// ---- Playlist CRUD helpers ----

export function validatePlaylistName(
  name: string,
): { ok: true; value: string } | { ok: false; error: string } {
  const value = cleanText(name);
  if (value.length === 0) {
    return { ok: false, error: "Playlist name can't be empty." };
  }
  if (value.length > MAX_PLAYLIST_NAME_LEN) {
    return {
      ok: false,
      error: `Playlist name must be ${MAX_PLAYLIST_NAME_LEN} characters or fewer.`,
    };
  }
  return { ok: true, value };
}

export function toggleSelectionId(
  selected: readonly string[],
  id: string,
): string[] {
  const list = copyList(selected);
  if (typeof id !== "string" || id.length === 0) return list;
  if (list.includes(id)) return list.filter((entry) => entry !== id);
  return [...list, id];
}

export function isTrackLiked(
  likedIds: readonly string[],
  videoId: string,
): boolean {
  if (!Array.isArray(likedIds) || typeof videoId !== "string") return false;
  return likedIds.includes(videoId);
}

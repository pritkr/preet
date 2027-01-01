// Pure, deterministic smart dynamic playlist engine for Preet desktop.
// Zero "nsh" imports, zero raw color literals, zero network calls, zero input mutation.

import type { Track } from "./player_model";

export type SmartPlaylistId =
  | "heavy_rotation"
  | "late_night_chill"
  | "recent_gems"
  | "long_mixes"
  | "offline_ready"
  | "unheard_favorites";

export interface SmartPlaylistHistoryEntry {
  readonly track: Track;
  readonly playedAtMs?: number;
  readonly playCount?: number;
}

export interface SmartPlaylistInput {
  /** Tracks explicitly liked or favorited by the user. */
  readonly likes?: readonly Track[];
  /** Play history entries (bare Track or wrapper carrying playedAtMs / playCount). */
  readonly history?: readonly (Track | SmartPlaylistHistoryEntry)[];
  /** Additional known tracks (e.g. local folders, saved playlists, cached catalog). */
  readonly library?: readonly Track[];
  /** videoIds cached or downloaded for offline playback. */
  readonly offlineVideoIds?: ReadonlySet<string> | readonly string[];
  /** Reference timestamp in ms for recency/staleness windows (never reads wall clock). */
  readonly nowMs?: number;
  /** Timezone offset in minutes for late-night hour bucketing (default 0 = UTC). */
  readonly timezoneOffsetMinutes?: number;
  /** Maximum number of tracks returned per smart playlist (default 25). */
  readonly limit?: number;
}

export interface SmartPlaylistDefinition {
  readonly id: SmartPlaylistId;
  readonly title: string;
  readonly description: string;
  readonly defaultLimit: number;
}

export interface SmartPlaylistTrack {
  readonly track: Track;
  readonly score: number;
  readonly playCount: number;
  readonly lastPlayedAtMs: number;
  readonly isLiked: boolean;
  readonly isOffline: boolean;
  readonly reason: string;
}

export interface SmartPlaylistResult {
  readonly id: SmartPlaylistId;
  readonly title: string;
  readonly description: string;
  readonly tracks: readonly SmartPlaylistTrack[];
  readonly totalMatched: number;
  readonly limit: number;
}

export const DEFAULT_SMART_PLAYLIST_LIMIT = 25;
export const HEAVY_ROTATION_MIN_PLAYS = 2;
export const RECENT_GEMS_WINDOW_DAYS = 14;
export const LONG_MIX_MIN_DURATION_SEC = 420;
export const UNHEARD_FAVORITE_STALE_DAYS = 30;
export const LATE_NIGHT_START_HOUR = 22;
export const LATE_NIGHT_END_HOUR = 5;

const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 86_400_000;
const NEVER_PLAYED_SCORE = 1_000;
const MAX_STALE_SCORE = 999;

export const SMART_PLAYLIST_DEFINITIONS: readonly SmartPlaylistDefinition[] = [
  {
    id: "heavy_rotation",
    title: "Heavy Rotation",
    description: "Your most-played tracks on repeat.",
    defaultLimit: DEFAULT_SMART_PLAYLIST_LIMIT,
  },
  {
    id: "late_night_chill",
    title: "Late Night Chill",
    description: "Tracks you reach for between 22:00 and 05:00.",
    defaultLimit: DEFAULT_SMART_PLAYLIST_LIMIT,
  },
  {
    id: "recent_gems",
    title: "Recent Gems",
    description: "Standout listens from the past two weeks.",
    defaultLimit: DEFAULT_SMART_PLAYLIST_LIMIT,
  },
  {
    id: "long_mixes",
    title: "Long Mixes",
    description: "Extended sessions and tracks 7 minutes or longer.",
    defaultLimit: DEFAULT_SMART_PLAYLIST_LIMIT,
  },
  {
    id: "offline_ready",
    title: "Offline Ready",
    description: "Downloaded tracks available without a connection.",
    defaultLimit: DEFAULT_SMART_PLAYLIST_LIMIT,
  },
  {
    id: "unheard_favorites",
    title: "Unheard Favorites",
    description: "Liked tracks you haven't played yet or in 30+ days.",
    defaultLimit: DEFAULT_SMART_PLAYLIST_LIMIT,
  },
];

const DEFINITIONS_BY_ID: ReadonlyMap<SmartPlaylistId, SmartPlaylistDefinition> = new Map(
  SMART_PLAYLIST_DEFINITIONS.map((def) => [def.id, def]),
);

export function getSmartPlaylistDefinition(id: SmartPlaylistId): SmartPlaylistDefinition {
  const def = DEFINITIONS_BY_ID.get(id);
  if (!def) {
    throw new Error(`Unknown smart playlist id: ${String(id)}`);
  }
  return def;
}

interface AggregatedTrack {
  videoId: string;
  track: Track;
  playCount: number;
  lateNightPlays: number;
  lastPlayedAtMs: number;
  isLiked: boolean;
  isOffline: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readNonEmptyString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function readFiniteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function resolveLimit(value: unknown, fallback: number): number {
  const num = readFiniteNumber(value);
  if (num === undefined) return fallback;
  const floored = Math.floor(num);
  return floored < 0 ? 0 : floored;
}

function resolveTimestamp(value: unknown): number {
  const num = readFiniteNumber(value);
  return num !== undefined && num > 0 ? num : 0;
}

function resolveTimezoneOffsetMinutes(value: unknown): number {
  const num = readFiniteNumber(value);
  return num !== undefined ? num : 0;
}

function isLateNightHour(playedAtMs: number, offsetMinutes: number): boolean {
  if (playedAtMs <= 0) return false;
  const shiftedMs = playedAtMs + offsetMinutes * MS_PER_MINUTE;
  const hour = new Date(shiftedMs).getUTCHours();
  return hour >= LATE_NIGHT_START_HOUR || hour < LATE_NIGHT_END_HOUR;
}

function mergeTrackMeta(existing: Track, incoming: Track): Track {
  const needsDuration =
    (existing.durationSec === undefined || !Number.isFinite(existing.durationSec)) &&
    incoming.durationSec !== undefined &&
    Number.isFinite(incoming.durationSec);
  const needsArtwork = !existing.artworkUrl && Boolean(incoming.artworkUrl);
  const needsAlbum = !existing.album && Boolean(incoming.album);
  const needsArtistId = !existing.artistId && Boolean(incoming.artistId);

  if (!needsDuration && !needsArtwork && !needsAlbum && !needsArtistId) {
    return existing;
  }

  return {
    ...existing,
    ...(needsDuration ? { durationSec: incoming.durationSec } : {}),
    ...(needsArtwork ? { artworkUrl: incoming.artworkUrl } : {}),
    ...(needsAlbum ? { album: incoming.album } : {}),
    ...(needsArtistId ? { artistId: incoming.artistId } : {}),
  };
}

function normalizeTrack(raw: unknown): Track | null {
  if (!isRecord(raw)) return null;
  const videoId = readNonEmptyString(raw.videoId);
  if (videoId.length === 0) return null;
  const title = typeof raw.title === "string" ? raw.title : "";
  const artist = typeof raw.artist === "string" ? raw.artist : "";
  const track: Track = {
    ...(raw as unknown as Track),
    videoId,
    title,
    artist,
  };
  return track;
}

function normalizeOfflineIds(raw: unknown): Set<string> {
  const ids = new Set<string>();
  if (raw instanceof Set) {
    for (const item of raw) {
      const id = readNonEmptyString(item);
      if (id.length > 0) ids.add(id);
    }
    return ids;
  }
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const id = readNonEmptyString(item);
      if (id.length > 0) ids.add(id);
    }
  }
  return ids;
}

function upsertTrack(
  map: Map<string, AggregatedTrack>,
  track: Track,
  offlineIds: ReadonlySet<string>,
): AggregatedTrack {
  const existing = map.get(track.videoId);
  if (existing) {
    existing.track = mergeTrackMeta(existing.track, track);
    return existing;
  }
  const created: AggregatedTrack = {
    videoId: track.videoId,
    track,
    playCount: 0,
    lateNightPlays: 0,
    lastPlayedAtMs: 0,
    isLiked: false,
    isOffline: offlineIds.has(track.videoId),
  };
  map.set(track.videoId, created);
  return created;
}

function aggregateInput(
  input: SmartPlaylistInput | null | undefined,
  offsetMinutes: number,
): AggregatedTrack[] {
  if (!isRecord(input)) return [];

  const offlineIds = normalizeOfflineIds(input.offlineVideoIds);
  const byId = new Map<string, AggregatedTrack>();

  if (Array.isArray(input.likes)) {
    for (const raw of input.likes) {
      const track = normalizeTrack(raw);
      if (!track) continue;
      const entry = upsertTrack(byId, track, offlineIds);
      entry.isLiked = true;
    }
  }

  if (Array.isArray(input.library)) {
    for (const raw of input.library) {
      const track = normalizeTrack(raw);
      if (!track) continue;
      upsertTrack(byId, track, offlineIds);
    }
  }

  if (Array.isArray(input.history)) {
    for (const raw of input.history) {
      if (!isRecord(raw)) continue;
      const isWrapper = "track" in raw && isRecord(raw.track);
      const track = normalizeTrack(isWrapper ? raw.track : raw);
      if (!track) continue;

      const entry = upsertTrack(byId, track, offlineIds);
      const rawPlayCount = isWrapper ? readFiniteNumber(raw.playCount) : undefined;
      const playCount =
        rawPlayCount !== undefined && rawPlayCount > 0 ? Math.max(1, Math.floor(rawPlayCount)) : 1;
      const playedAtMs = isWrapper ? resolveTimestamp(raw.playedAtMs) : 0;

      entry.playCount += playCount;
      if (playedAtMs > entry.lastPlayedAtMs) {
        entry.lastPlayedAtMs = playedAtMs;
      }
      if (isLateNightHour(playedAtMs, offsetMinutes)) {
        entry.lateNightPlays += playCount;
      }
    }
  }

  return Array.from(byId.values());
}

function formatDurationReason(durationSec: number): string {
  const totalSec = Math.max(0, Math.round(durationSec));
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  if (hours > 0) {
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  }
  return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
}

function compareVideoIdAsc(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function compareDefault(a: SmartPlaylistTrack, b: SmartPlaylistTrack): number {
  if (b.score !== a.score) return b.score - a.score;
  if (b.lastPlayedAtMs !== a.lastPlayedAtMs) return b.lastPlayedAtMs - a.lastPlayedAtMs;
  return compareVideoIdAsc(a.track.videoId, b.track.videoId);
}

function compareHeavyRotation(a: SmartPlaylistTrack, b: SmartPlaylistTrack): number {
  if (b.score !== a.score) return b.score - a.score;
  if (a.isLiked !== b.isLiked) return a.isLiked ? -1 : 1;
  if (b.lastPlayedAtMs !== a.lastPlayedAtMs) return b.lastPlayedAtMs - a.lastPlayedAtMs;
  return compareVideoIdAsc(a.track.videoId, b.track.videoId);
}

function compareLongMixes(a: SmartPlaylistTrack, b: SmartPlaylistTrack): number {
  if (b.score !== a.score) return b.score - a.score;
  if (b.playCount !== a.playCount) return b.playCount - a.playCount;
  return compareVideoIdAsc(a.track.videoId, b.track.videoId);
}

function compareUnheardFavorites(a: SmartPlaylistTrack, b: SmartPlaylistTrack): number {
  if (b.score !== a.score) return b.score - a.score;
  if (a.lastPlayedAtMs !== b.lastPlayedAtMs) return a.lastPlayedAtMs - b.lastPlayedAtMs;
  return compareVideoIdAsc(a.track.videoId, b.track.videoId);
}

function toPlaylistTrack(entry: AggregatedTrack, score: number, reason: string): SmartPlaylistTrack {
  return {
    track: entry.track,
    score,
    playCount: entry.playCount,
    lastPlayedAtMs: entry.lastPlayedAtMs,
    isLiked: entry.isLiked,
    isOffline: entry.isOffline,
    reason,
  };
}

function evaluateRule(
  id: SmartPlaylistId,
  entries: readonly AggregatedTrack[],
  nowMs: number,
): SmartPlaylistTrack[] {
  const matched: SmartPlaylistTrack[] = [];

  switch (id) {
    case "heavy_rotation": {
      for (const entry of entries) {
        if (entry.playCount < HEAVY_ROTATION_MIN_PLAYS) continue;
        matched.push(toPlaylistTrack(entry, entry.playCount, `${entry.playCount} plays`));
      }
      matched.sort(compareHeavyRotation);
      return matched;
    }

    case "late_night_chill": {
      for (const entry of entries) {
        if (entry.lateNightPlays <= 0) continue;
        const unit = entry.lateNightPlays === 1 ? "play" : "plays";
        matched.push(
          toPlaylistTrack(entry, entry.lateNightPlays, `${entry.lateNightPlays} late-night ${unit}`),
        );
      }
      matched.sort(compareDefault);
      return matched;
    }

    case "recent_gems": {
      const windowStartMs = nowMs > 0 ? nowMs - RECENT_GEMS_WINDOW_DAYS * MS_PER_DAY : 0;
      for (const entry of entries) {
        if (entry.lastPlayedAtMs <= 0) continue;
        if (nowMs > 0 && (entry.lastPlayedAtMs < windowStartMs || entry.lastPlayedAtMs > nowMs)) {
          continue;
        }
        const score = (entry.isLiked ? 10 : 0) + Math.min(entry.playCount, 10);
        const reason = entry.isLiked ? "Liked & recently played" : "Recently played";
        matched.push(toPlaylistTrack(entry, score, reason));
      }
      matched.sort(compareDefault);
      return matched;
    }

    case "long_mixes": {
      for (const entry of entries) {
        const duration = readFiniteNumber(entry.track.durationSec);
        if (duration === undefined || duration < LONG_MIX_MIN_DURATION_SEC) continue;
        matched.push(toPlaylistTrack(entry, duration, formatDurationReason(duration)));
      }
      matched.sort(compareLongMixes);
      return matched;
    }

    case "offline_ready": {
      for (const entry of entries) {
        if (!entry.isOffline) continue;
        const score = (entry.isLiked ? 10 : 0) + entry.playCount;
        const reason = entry.isLiked ? "Downloaded favorite" : "Available offline";
        matched.push(toPlaylistTrack(entry, score, reason));
      }
      matched.sort(compareDefault);
      return matched;
    }

    case "unheard_favorites": {
      const staleThresholdMs = UNHEARD_FAVORITE_STALE_DAYS * MS_PER_DAY;
      for (const entry of entries) {
        if (!entry.isLiked) continue;
        if (entry.playCount === 0) {
          matched.push(toPlaylistTrack(entry, NEVER_PLAYED_SCORE, "Liked, not played yet"));
          continue;
        }
        if (nowMs > 0 && entry.lastPlayedAtMs > 0) {
          const ageMs = nowMs - entry.lastPlayedAtMs;
          if (ageMs >= staleThresholdMs) {
            const days = Math.floor(ageMs / MS_PER_DAY);
            const score = Math.min(MAX_STALE_SCORE, days);
            matched.push(toPlaylistTrack(entry, score, `Liked, ${days}d since last play`));
          }
        }
      }
      matched.sort(compareUnheardFavorites);
      return matched;
    }
  }
}

/** Build a single smart dynamic playlist without mutating any input. */
export function buildSmartPlaylist(
  id: SmartPlaylistId,
  input: SmartPlaylistInput = {},
): SmartPlaylistResult {
  const def = getSmartPlaylistDefinition(id);
  const safeInput = isRecord(input) ? input : {};
  const nowMs = resolveTimestamp(safeInput.nowMs);
  const offsetMinutes = resolveTimezoneOffsetMinutes(safeInput.timezoneOffsetMinutes);
  const limit = resolveLimit(safeInput.limit, def.defaultLimit);

  const entries = aggregateInput(safeInput, offsetMinutes);
  const ranked = evaluateRule(id, entries, nowMs);

  return {
    id: def.id,
    title: def.title,
    description: def.description,
    tracks: limit === 0 ? [] : ranked.slice(0, limit),
    totalMatched: ranked.length,
    limit,
  };
}

/** Build all six smart dynamic playlists in canonical order. */
export function buildAllSmartPlaylists(
  input: SmartPlaylistInput = {},
): SmartPlaylistResult[] {
  const safeInput = isRecord(input) ? input : {};
  const nowMs = resolveTimestamp(safeInput.nowMs);
  const offsetMinutes = resolveTimezoneOffsetMinutes(safeInput.timezoneOffsetMinutes);
  const entries = aggregateInput(safeInput, offsetMinutes);

  return SMART_PLAYLIST_DEFINITIONS.map((def) => {
    const limit = resolveLimit(safeInput.limit, def.defaultLimit);
    const ranked = evaluateRule(def.id, entries, nowMs);
    return {
      id: def.id,
      title: def.title,
      description: def.description,
      tracks: limit === 0 ? [] : ranked.slice(0, limit),
      totalMatched: ranked.length,
      limit,
    };
  });
}

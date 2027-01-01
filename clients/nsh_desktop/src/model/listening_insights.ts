// Pure Preet desktop listening insight helpers.
// Zero "nsh" imports, zero raw color literals, zero network calls, zero mutation of inputs.

import type { Track } from "./player_model";

export type InsightsWindow = "7d" | "30d" | "all";

export interface TopArtistInsight {
  readonly key: string;
  readonly name: string;
  readonly artistId?: string;
  readonly artworkUrl?: string;
  readonly playCount: number;
  readonly totalSeconds: number;
  readonly minutes: number;
}

export interface TopTrackInsight {
  readonly videoId: string;
  readonly track: Track;
  readonly playCount: number;
  readonly totalSeconds: number;
  readonly minutes: number;
  readonly lastPlayedAtMs: number;
}

export interface ListeningClockBucket {
  readonly hour: number; // 0..23
  readonly playCount: number;
  readonly totalSeconds: number;
  readonly intensity: number; // normalized 0..1 relative to peak hour
}

export interface ListeningInsightsSummary {
  readonly window: InsightsWindow;
  readonly nowMs: number;
  readonly totalPlays: number;
  readonly totalSeconds: number;
  readonly totalMinutes: number;
  readonly uniqueTracks: number;
  readonly uniqueArtists: number;
  readonly discoveryRatio: number; // 0..1 fraction of window artists unseen before window start
  readonly discoveryPct: number; // rounded 0..100
  readonly topArtists: readonly TopArtistInsight[]; // max 5
  readonly topTracks: readonly TopTrackInsight[]; // max 5
  readonly clock: readonly ListeningClockBucket[]; // length 24 (0..23)
  readonly currentStreakDays: number;
  readonly longestStreakDays: number;
  readonly activeDays: number;
}

export interface ComputeListeningInsightsOptions {
  readonly timezoneOffsetMinutes?: number; // default 0 (UTC) for deterministic cross-machine bucketing
  readonly defaultTrackDurationSec?: number; // fallback when track.durationSec missing, default 0
}

const MS_PER_DAY = 86_400_000;
const MS_PER_MINUTE = 60_000;
const MAX_TOP = 5;
const UNKNOWN_ARTIST = "Unknown artist";
const MAX_TIMEZONE_OFFSET_MINUTES = 14 * 60;
const MAX_TIMESTAMP_MS = 8_640_000_000_000_000;
const MAX_HISTORY_VALUE = Number.MAX_SAFE_INTEGER;

interface MinimalHistoryEntry {
  readonly track?: unknown;
  readonly playedAtMs?: unknown;
  readonly playCount?: unknown;
}

interface NormalizedEntry {
  readonly track: Track;
  readonly playedAtMs: number;
  readonly playCount: number;
  readonly secondsPerPlay: number;
  readonly artistKey: string;
  readonly artistName: string;
  readonly artistId?: string;
  readonly artworkUrl?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function normalizeEntry(raw: unknown, defaultDurationSec: number): NormalizedEntry | null {
  if (!isRecord(raw)) return null;
  const entry = raw as MinimalHistoryEntry;
  if (!isRecord(entry.track)) return null;
  const rawTrack = entry.track as Record<string, unknown>;
  const videoId = nonEmptyString(rawTrack.videoId);
  if (!videoId) return null;
  const playedAtMs = finiteNumber(entry.playedAtMs);
  if (playedAtMs === undefined || playedAtMs <= 0 || playedAtMs > MAX_TIMESTAMP_MS) return null;

  const title = typeof rawTrack.title === "string" ? rawTrack.title : "";
  const rawArtist = nonEmptyString(rawTrack.artist) ?? UNKNOWN_ARTIST;
  const artistId = nonEmptyString(rawTrack.artistId);
  const artworkUrl = nonEmptyString(rawTrack.artworkUrl);
  const track: Track = { ...(rawTrack as unknown as Track), videoId, title, artist: rawArtist };

  const rawCount = finiteNumber(entry.playCount);
  const playCount =
    rawCount !== undefined && rawCount > 0
      ? Math.min(MAX_HISTORY_VALUE, Math.max(1, Math.floor(rawCount)))
      : 1;

  const rawDuration = finiteNumber(rawTrack.durationSec);
  const secondsPerPlay =
    rawDuration !== undefined && rawDuration > 0
      ? Math.min(MAX_HISTORY_VALUE, rawDuration)
      : defaultDurationSec;

  const artistKey = artistId ? `id:${artistId}` : `name:${rawArtist.toLowerCase()}`;

  return {
    track,
    playedAtMs,
    playCount,
    secondsPerPlay,
    artistKey,
    artistName: rawArtist,
    ...(artistId ? { artistId } : {}),
    ...(artworkUrl ? { artworkUrl } : {}),
  };
}

function shiftedTime(playedAtMs: number, offsetMinutes: number): number {
  return playedAtMs + offsetMinutes * MS_PER_MINUTE;
}

function compareAsc(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

interface MutableClockBucket {
  hour: number;
  playCount: number;
  totalSeconds: number;
  intensity: number;
}

function emptyClock(): MutableClockBucket[] {
  const clock: MutableClockBucket[] = [];
  for (let hour = 0; hour < 24; hour += 1) {
    clock.push({ hour, playCount: 0, totalSeconds: 0, intensity: 0 });
  }
  return clock;
}

function cutOffForWindow(window: InsightsWindow, nowMs: number): number | null {
  if (window === "7d") return nowMs - 7 * MS_PER_DAY;
  if (window === "30d") return nowMs - 30 * MS_PER_DAY;
  return null;
}

/**
 * Compute a deterministic listening insights summary from play history.
 * Never mutates \`history\` or any entry/track; malformed rows are skipped.
 */
export function computeListeningInsights(
  history: readonly unknown[],
  window: InsightsWindow = "30d",
  nowMs: number = Date.now(),
  opts: ComputeListeningInsightsOptions = {},
): ListeningInsightsSummary {
  const safeWindow: InsightsWindow =
    window === "7d" || window === "30d" || window === "all" ? window : "30d";
  const rawNow = finiteNumber(nowMs);
  const now =
    rawNow !== undefined && rawNow > 0
      ? Math.min(rawNow, MAX_TIMESTAMP_MS)
      : Math.min(Date.now(), MAX_TIMESTAMP_MS);
  const rawOffset = finiteNumber(opts?.timezoneOffsetMinutes) ?? 0;
  const offsetMinutes = Math.max(
    -MAX_TIMEZONE_OFFSET_MINUTES,
    Math.min(MAX_TIMEZONE_OFFSET_MINUTES, rawOffset),
  );
  const rawDefaultDuration = finiteNumber(opts?.defaultTrackDurationSec);
  const defaultDurationSec =
    rawDefaultDuration !== undefined && rawDefaultDuration > 0
      ? Math.min(MAX_HISTORY_VALUE, rawDefaultDuration)
      : 0;

  const rows = Array.isArray(history) ? history : [];
  const cutoff = cutOffForWindow(safeWindow, now);

  const normalized: NormalizedEntry[] = [];
  for (const raw of rows) {
    const entry = normalizeEntry(raw, defaultDurationSec);
    if (!entry) continue;
    normalized.push(entry);
  }

  const priorArtistKeys = new Set<string>();
  if (cutoff !== null) {
    for (const entry of normalized) {
      if (entry.playedAtMs < cutoff) priorArtistKeys.add(entry.artistKey);
    }
  }

  const artists = new Map<
    string,
    {
      key: string;
      name: string;
      artistId?: string;
      artworkUrl?: string;
      playCount: number;
      totalSeconds: number;
    }
  >();
  const tracks = new Map<
    string,
    {
      videoId: string;
      track: Track;
      playCount: number;
      totalSeconds: number;
      lastPlayedAtMs: number;
    }
  >();
  const clock = emptyClock();
  const activeDaySet = new Set<number>();

  let totalPlays = 0;
  let totalSeconds = 0;
  let windowArtistKeys = new Set<string>();

  for (const entry of normalized) {
    if (entry.playedAtMs > now) continue;
    if (cutoff !== null && entry.playedAtMs < cutoff) continue;

    const entrySeconds = Math.min(
      MAX_HISTORY_VALUE,
      entry.secondsPerPlay * entry.playCount,
    );
    totalPlays += entry.playCount;
    totalSeconds += entrySeconds;
    windowArtistKeys.add(entry.artistKey);

    const artist = artists.get(entry.artistKey);
    if (artist) {
      artist.playCount += entry.playCount;
      artist.totalSeconds += entrySeconds;
      if (!artist.artistId && entry.artistId) artist.artistId = entry.artistId;
      if (!artist.artworkUrl && entry.artworkUrl) artist.artworkUrl = entry.artworkUrl;
    } else {
      artists.set(entry.artistKey, {
        key: entry.artistKey,
        name: entry.artistName,
        ...(entry.artistId ? { artistId: entry.artistId } : {}),
        ...(entry.artworkUrl ? { artworkUrl: entry.artworkUrl } : {}),
        playCount: entry.playCount,
        totalSeconds: entrySeconds,
      });
    }

    const track = tracks.get(entry.track.videoId);
    if (track) {
      track.playCount += entry.playCount;
      track.totalSeconds += entrySeconds;
      if (entry.playedAtMs > track.lastPlayedAtMs) track.lastPlayedAtMs = entry.playedAtMs;
    } else {
      tracks.set(entry.track.videoId, {
        videoId: entry.track.videoId,
        track: entry.track,
        playCount: entry.playCount,
        totalSeconds: entrySeconds,
        lastPlayedAtMs: entry.playedAtMs,
      });
    }

    const shifted = shiftedTime(entry.playedAtMs, offsetMinutes);
    const hour = new Date(shifted).getUTCHours();
    if (Number.isFinite(hour) && hour >= 0 && hour < 24) {
      const bucket = clock[hour];
      bucket.playCount += entry.playCount;
      bucket.totalSeconds += entrySeconds;
    }
    const dayIndex = Math.floor(shifted / MS_PER_DAY);
    if (Number.isFinite(dayIndex)) activeDaySet.add(dayIndex);
  }

  const peakPlays = clock.reduce((max, bucket) => (bucket.playCount > max ? bucket.playCount : max), 0);
  const clockWithIntensity: ListeningClockBucket[] = clock.map((bucket) => ({
    hour: bucket.hour,
    playCount: bucket.playCount,
    totalSeconds: bucket.totalSeconds,
    intensity: peakPlays === 0 ? 0 : bucket.playCount / peakPlays,
  }));

  let discoveryRatio = 0;
  if (windowArtistKeys.size > 0) {
    if (cutoff === null) {
      discoveryRatio = 1;
    } else {
      let freshCount = 0;
      for (const key of windowArtistKeys) {
        if (!priorArtistKeys.has(key)) freshCount += 1;
      }
      discoveryRatio = freshCount / windowArtistKeys.size;
    }
  }

  const topArtists: TopArtistInsight[] = Array.from(artists.values())
    .sort((a, b) => {
      if (b.playCount !== a.playCount) return b.playCount - a.playCount;
      if (b.totalSeconds !== a.totalSeconds) return b.totalSeconds - a.totalSeconds;
      return compareAsc(a.name, b.name);
    })
    .slice(0, MAX_TOP)
    .map((artist) => ({
      key: artist.key,
      name: artist.name,
      ...(artist.artistId ? { artistId: artist.artistId } : {}),
      ...(artist.artworkUrl ? { artworkUrl: artist.artworkUrl } : {}),
      playCount: artist.playCount,
      totalSeconds: artist.totalSeconds,
      minutes: Math.round(artist.totalSeconds / 60),
    }));

  const topTracks: TopTrackInsight[] = Array.from(tracks.values())
    .sort((a, b) => {
      if (b.playCount !== a.playCount) return b.playCount - a.playCount;
      if (b.totalSeconds !== a.totalSeconds) return b.totalSeconds - a.totalSeconds;
      if (b.lastPlayedAtMs !== a.lastPlayedAtMs) return b.lastPlayedAtMs - a.lastPlayedAtMs;
      return compareAsc(a.videoId, b.videoId);
    })
    .slice(0, MAX_TOP)
    .map((track) => ({
      videoId: track.videoId,
      track: track.track,
      playCount: track.playCount,
      totalSeconds: track.totalSeconds,
      minutes: Math.round(track.totalSeconds / 60),
      lastPlayedAtMs: track.lastPlayedAtMs,
    }));

  const sortedDays = Array.from(activeDaySet).sort((a, b) => a - b);
  let longestStreakDays = 0;
  let run = 0;
  let prevDay: number | null = null;
  for (const day of sortedDays) {
    if (prevDay !== null && day === prevDay + 1) {
      run += 1;
    } else if (prevDay !== null && day === prevDay) {
      // duplicate day indices never appear in a Set, but stay defensive
    } else {
      run = 1;
    }
    if (run > longestStreakDays) longestStreakDays = run;
    prevDay = day;
  }

  const todayDayIndex = Math.floor(shiftedTime(now, offsetMinutes) / MS_PER_DAY);
  let currentStreakDays = 0;
  if (activeDaySet.has(todayDayIndex) || activeDaySet.has(todayDayIndex - 1)) {
    let cursor = activeDaySet.has(todayDayIndex) ? todayDayIndex : todayDayIndex - 1;
    while (activeDaySet.has(cursor)) {
      currentStreakDays += 1;
      cursor -= 1;
    }
  }

  const uniqueTracks = tracks.size;
  const uniqueArtists = windowArtistKeys.size;

  return {
    window: safeWindow,
    nowMs: now,
    totalPlays,
    totalSeconds,
    totalMinutes: Math.round(totalSeconds / 60),
    uniqueTracks,
    uniqueArtists,
    discoveryRatio,
    discoveryPct: Math.round(discoveryRatio * 100),
    topArtists,
    topTracks,
    clock: clockWithIntensity,
    currentStreakDays,
    longestStreakDays,
    activeDays: activeDaySet.size,
  };
}

/**
 * Format a total-seconds value as compact human minutes, e.g. "0m", "42m", "1h 5m".
 */
export function formatInsightMinutes(totalSeconds: number): string {
  const safe = typeof totalSeconds === "number" && Number.isFinite(totalSeconds) && totalSeconds > 0 ? totalSeconds : 0;
  const totalMinutes = Math.round(safe / 60);
  if (totalMinutes <= 0) return "0m";
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours <= 0) return `${minutes}m`;
  if (minutes === 0) return `${hours}h`;
  return `${hours}h ${minutes}m`;
}

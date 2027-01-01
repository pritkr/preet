// Pure Preet desktop insights model helpers.
// Zero "nsh" imports, zero raw color literals, zero fake/placeholder data.
// Deterministic: never mutates input arrays or objects and never throws on malformed input.

import type { Track } from "../../model/player_model";
import type { HistoryEntry } from "../library/library_model";

export type InsightsTimeRange = "7d" | "30d" | "90d" | "all";

export interface InsightsTimeRangeOption {
  readonly id: InsightsTimeRange;
  readonly label: string;
  readonly shortLabel: string;
  readonly days: number | null;
}

export const INSIGHTS_TIME_RANGES: readonly InsightsTimeRangeOption[] = [
  { id: "7d", label: "Last 7 days", shortLabel: "7D", days: 7 },
  { id: "30d", label: "Last 30 days", shortLabel: "30D", days: 30 },
  { id: "90d", label: "Last 90 days", shortLabel: "90D", days: 90 },
  { id: "all", label: "All time", shortLabel: "All", days: null },
];

// Structurally compatible with HistoryEntry.
export interface ListeningEvent {
  readonly track: Track;
  readonly playedAtMs: number;
  readonly playCount?: number;
  readonly listenedSec?: number;
  readonly genre?: string;
  readonly mood?: string;
}

export interface TopArtistStat {
  readonly key: string;
  readonly name: string;
  readonly artistId?: string;
  readonly artworkUrl?: string;
  readonly playCount: number;
  readonly totalSeconds: number;
  readonly sharePct: number;
  readonly uniqueTracks: number;
  readonly tracks: readonly Track[];
}

export interface TopTrackStat {
  readonly videoId: string;
  readonly track: Track;
  readonly playCount: number;
  readonly totalSeconds: number;
  readonly sharePct: number;
  readonly lastPlayedAtMs: number;
}

export interface HourBucket {
  readonly hour: number;
  readonly label: string;
  readonly playCount: number;
  readonly totalSeconds: number;
  readonly pctOfPeak: number;
}

export interface ListeningStreak {
  readonly currentDays: number;
  readonly longestDays: number;
  readonly activeToday: boolean;
  readonly activeDaysTotal: number;
  readonly lastActiveDayKey: string | null;
}

export interface CategoryBreakdownItem {
  readonly label: string;
  readonly count: number;
  readonly totalSeconds: number;
  readonly sharePct: number;
}

export interface InsightsOptions {
  readonly range?: InsightsTimeRange;
  readonly nowMs?: number;
  readonly topArtistLimit?: number;
  readonly topTrackLimit?: number;
  readonly breakdownLimit?: number;
}

export interface InsightsSummary {
  readonly range: InsightsTimeRange;
  readonly hasData: boolean;
  readonly totalPlays: number;
  readonly totalSeconds: number;
  readonly uniqueTracks: number;
  readonly uniqueArtists: number;
  readonly averageDailySeconds: number;
  readonly topArtists: readonly TopArtistStat[];
  readonly topTracks: readonly TopTrackStat[];
  readonly timeOfDay: readonly HourBucket[];
  readonly peakHour: number | null;
  readonly peakHourLabel: string | null;
  readonly streak: ListeningStreak;
  readonly genres: readonly CategoryBreakdownItem[];
  readonly moods: readonly CategoryBreakdownItem[];
  readonly windowStartMs: number | null;
  readonly windowEndMs: number;
}

const MS_PER_DAY = 86_400_000;
const DEFAULT_RANGE: InsightsTimeRange = "30d";
const DEFAULT_TOP_ARTIST_LIMIT = 5;
const DEFAULT_TOP_TRACK_LIMIT = 5;
const DEFAULT_BREAKDOWN_LIMIT = 6;
const HOURS_PER_DAY = 24;

// ---- Internal helpers ----

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function cleanText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function collapseSpaces(value: string): string {
  return value.replace(/\s+/gu, " ").trim();
}

function normalizeText(value: unknown): string {
  return cleanText(value).normalize("NFC").toLowerCase();
}

function compareText(a: string, b: string): number {
  const left = normalizeText(a);
  const right = normalizeText(b);
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function resolveNow(nowMs?: number): number {
  return typeof nowMs === "number" && Number.isFinite(nowMs) ? nowMs : Date.now();
}

function safeLimit(limit: number | undefined, fallback: number): number {
  if (typeof limit !== "number" || !Number.isFinite(limit)) return fallback;
  return Math.max(0, Math.floor(limit));
}

function copyEvents(events: readonly ListeningEvent[]): readonly ListeningEvent[] {
  return Array.isArray(events) ? events : [];
}

function isValidEvent(value: unknown): value is ListeningEvent {
  if (!isRecord(value)) return false;
  if (!isRecord(value.track)) return false;
  const playedAtMs = value.playedAtMs;
  return (
    typeof playedAtMs === "number" &&
    Number.isFinite(playedAtMs) &&
    playedAtMs >= 0
  );
}

function validEvents(events: readonly ListeningEvent[]): ListeningEvent[] {
  const result: ListeningEvent[] = [];
  for (const event of copyEvents(events)) {
    if (isValidEvent(event)) result.push(event);
  }
  return result;
}

function effectivePlayCount(event: ListeningEvent): number {
  const raw = event.playCount;
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return Math.max(1, Math.round(raw));
  }
  return 1;
}

function effectiveSeconds(event: ListeningEvent): number {
  const listened = event.listenedSec;
  if (typeof listened === "number" && Number.isFinite(listened) && listened >= 0) {
    return Math.max(0, listened);
  }
  const duration = event.track?.durationSec;
  if (typeof duration === "number" && Number.isFinite(duration) && duration >= 0) {
    return Math.max(0, duration) * effectivePlayCount(event);
  }
  return 0;
}

function roundPct(part: number, total: number): number {
  if (
    typeof part !== "number" ||
    !Number.isFinite(part) ||
    typeof total !== "number" ||
    !Number.isFinite(total) ||
    total <= 0 ||
    part <= 0
  ) {
    return 0;
  }
  const pct = Math.round((part / total) * 1000) / 10;
  if (!Number.isFinite(pct) || pct <= 0) return 0;
  if (pct >= 100) return 100;
  return pct;
}

function rangeOption(range: unknown): InsightsTimeRangeOption | undefined {
  if (typeof range !== "string") return undefined;
  return INSIGHTS_TIME_RANGES.find((option) => option.id === range);
}

function isTimeRange(value: unknown): value is InsightsTimeRange {
  return rangeOption(value) !== undefined;
}

function localDayNumber(ms: number): number | null {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) return null;
  const date = new Date(ms);
  const time = date.getTime();
  if (!Number.isFinite(time)) return null;
  return Math.floor(
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / MS_PER_DAY,
  );
}

function dayKeyFromNumber(dayNumber: number): string {
  const date = new Date(dayNumber * MS_PER_DAY);
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function artistGroupKey(artistName: string, artistId: string): string {
  const id = cleanText(artistId);
  if (id.length > 0) return `artist:${id}`;
  return `artist:${normalizeText(artistName)}`;
}

// ---- Filtering ----

export function filterEventsByRange(
  events: readonly ListeningEvent[],
  range: InsightsTimeRange,
  nowMs?: number,
): ListeningEvent[] {
  const valid = validEvents(events);
  const now = resolveNow(nowMs);
  const option = rangeOption(range);
  if (!option || option.days === null) {
    return valid.filter((event) => event.playedAtMs <= now);
  }
  const windowStartMs = now - option.days * MS_PER_DAY;
  return valid.filter(
    (event) =>
      event.playedAtMs >= windowStartMs && event.playedAtMs <= now,
  );
}

// ---- Streak ----

export function computeListeningStreak(
  events: readonly ListeningEvent[],
  nowMs?: number,
): ListeningStreak {
  const now = resolveNow(nowMs);
  const activeDays = new Set<number>();

  for (const event of copyEvents(events)) {
    if (!isRecord(event)) continue;
    const playedAtMs = (event as Partial<ListeningEvent>).playedAtMs;
    if (typeof playedAtMs !== "number" || !Number.isFinite(playedAtMs) || playedAtMs < 0) {
      continue;
    }
    const dayNumber = localDayNumber(playedAtMs);
    if (dayNumber === null) continue;
    activeDays.add(dayNumber);
  }

  if (activeDays.size === 0) {
    return {
      currentDays: 0,
      longestDays: 0,
      activeToday: false,
      activeDaysTotal: 0,
      lastActiveDayKey: null,
    };
  }

  const sortedDays = Array.from(activeDays).sort((a, b) => a - b);

  let longestDays = 1;
  let run = 1;
  for (let i = 1; i < sortedDays.length; i += 1) {
    if (sortedDays[i] === sortedDays[i - 1] + 1) {
      run += 1;
    } else {
      run = 1;
    }
    if (run > longestDays) longestDays = run;
  }

  const todayNumber = localDayNumber(now);
  const lastDayNumber = sortedDays[sortedDays.length - 1];
  const activeToday = todayNumber !== null && activeDays.has(todayNumber);

  let currentDays = 0;
  if (todayNumber !== null) {
    const anchor = activeToday
      ? todayNumber
      : activeDays.has(todayNumber - 1)
        ? todayNumber - 1
        : null;
    if (anchor !== null) {
      let cursor = anchor;
      while (activeDays.has(cursor)) {
        currentDays += 1;
        cursor -= 1;
      }
    }
  }

  return {
    currentDays,
    longestDays,
    activeToday,
    activeDaysTotal: activeDays.size,
    lastActiveDayKey: dayKeyFromNumber(lastDayNumber),
  };
}

// ---- Time of day ----

export function computeTimeOfDayHistogram(
  events: readonly ListeningEvent[],
): HourBucket[] {
  const playCounts = new Array<number>(HOURS_PER_DAY).fill(0);
  const seconds = new Array<number>(HOURS_PER_DAY).fill(0);

  for (const event of validEvents(events)) {
    const date = new Date(event.playedAtMs);
    if (!Number.isFinite(date.getTime())) continue;
    const hour = date.getHours();
    if (hour < 0 || hour >= HOURS_PER_DAY) continue;
    playCounts[hour] += effectivePlayCount(event);
    seconds[hour] += effectiveSeconds(event);
  }

  let peakPlays = 0;
  for (let hour = 0; hour < HOURS_PER_DAY; hour += 1) {
    if (playCounts[hour] > peakPlays) peakPlays = playCounts[hour];
  }

  const buckets: HourBucket[] = [];
  for (let hour = 0; hour < HOURS_PER_DAY; hour += 1) {
    buckets.push({
      hour,
      label: formatHourLabel(hour),
      playCount: playCounts[hour],
      totalSeconds: seconds[hour],
      pctOfPeak:
        peakPlays > 0 ? Math.round((playCounts[hour] / peakPlays) * 100) : 0,
    });
  }
  return buckets;
}

// ---- Top artists ----

export function computeTopArtists(
  events: readonly ListeningEvent[],
  limit = DEFAULT_TOP_ARTIST_LIMIT,
): TopArtistStat[] {
  interface ArtistGroup {
    key: string;
    name: string;
    artistId?: string;
    artworkUrl?: string;
    playCount: number;
    totalSeconds: number;
    trackIds: Set<string>;
    tracks: Track[];
  }

  const groups = new Map<string, ArtistGroup>();
  let totalSecondsAll = 0;
  let totalPlaysAll = 0;

  for (const event of validEvents(events)) {
    const eventSeconds = effectiveSeconds(event);
    const eventPlays = effectivePlayCount(event);
    totalSecondsAll += eventSeconds;
    totalPlaysAll += eventPlays;

    const name = cleanText(event.track?.artist);
    if (name.length === 0) continue;
    const artistId = cleanText(event.track?.artistId);
    const key = artistGroupKey(name, artistId);

    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        name,
        playCount: 0,
        totalSeconds: 0,
        trackIds: new Set<string>(),
        tracks: [],
      };
      if (artistId.length > 0) group.artistId = artistId;
      const artwork = cleanText(event.track?.artworkUrl);
      if (artwork.length > 0) group.artworkUrl = artwork;
      groups.set(key, group);
    } else if (group.artworkUrl === undefined) {
      const artwork = cleanText(event.track?.artworkUrl);
      if (artwork.length > 0) group.artworkUrl = artwork;
    }

    group.playCount += eventPlays;
    group.totalSeconds += eventSeconds;

    const videoId = cleanText(event.track?.videoId);
    const trackKey =
      videoId.length > 0
        ? `id:${videoId}`
        : `meta:${normalizeText(event.track?.title)}|${normalizeText(event.track?.artist)}`;
    if (!group.trackIds.has(trackKey)) {
      group.trackIds.add(trackKey);
      group.tracks.push(event.track);
    }
  }

  const maxItems = safeLimit(limit, DEFAULT_TOP_ARTIST_LIMIT);
  const sorted = Array.from(groups.values()).sort((a, b) => {
    if (b.totalSeconds !== a.totalSeconds) return b.totalSeconds - a.totalSeconds;
    if (b.playCount !== a.playCount) return b.playCount - a.playCount;
    return compareText(a.name, b.name);
  });

  return sorted.slice(0, maxItems).map((group) => {
    const sharePct =
      totalSecondsAll > 0
        ? roundPct(group.totalSeconds, totalSecondsAll)
        : roundPct(group.playCount, totalPlaysAll);
    const stat: TopArtistStat = {
      key: group.key,
      name: group.name,
      ...(group.artistId !== undefined ? { artistId: group.artistId } : {}),
      ...(group.artworkUrl !== undefined ? { artworkUrl: group.artworkUrl } : {}),
      playCount: group.playCount,
      totalSeconds: group.totalSeconds,
      sharePct,
      uniqueTracks: group.tracks.length,
      tracks: group.tracks,
    };
    return stat;
  });
}

// ---- Top tracks ----

export function computeTopTracks(
  events: readonly ListeningEvent[],
  limit = DEFAULT_TOP_TRACK_LIMIT,
): TopTrackStat[] {
  interface TrackGroup {
    videoId: string;
    track: Track;
    title: string;
    artist: string;
    artworkUrl: string;
    filledTitle?: string;
    filledArtist?: string;
    filledArtwork?: string;
    playCount: number;
    totalSeconds: number;
    lastPlayedAtMs: number;
  }

  const groups = new Map<string, TrackGroup>();
  let totalPlaysAll = 0;

  for (const event of validEvents(events)) {
    totalPlaysAll += effectivePlayCount(event);
    const track = event.track;
    const videoId = cleanText(track?.videoId);
    if (videoId.length === 0) continue;

    const title = cleanText(track?.title);
    const artist = cleanText(track?.artist);
    const artworkUrl = cleanText(track?.artworkUrl);

    let group = groups.get(videoId);
    if (!group) {
      group = {
        videoId,
        track,
        title: "",
        artist: "",
        artworkUrl: "",
        playCount: 0,
        totalSeconds: 0,
        lastPlayedAtMs: 0,
      };
      if (title.length > 0) {
        group.title = title;
        group.filledTitle = title;
      }
      if (artist.length > 0) {
        group.artist = artist;
        group.filledArtist = artist;
      }
      if (artworkUrl.length > 0) {
        group.artworkUrl = artworkUrl;
        group.filledArtwork = artworkUrl;
      }
      groups.set(videoId, group);
    } else {
      // Keep first non-empty metadata, filling blanks observed later.
      if (group.title.length === 0 && title.length > 0) {
        group.title = title;
        group.filledTitle = title;
      }
      if (group.artist.length === 0 && artist.length > 0) {
        group.artist = artist;
        group.filledArtist = artist;
      }
      if (group.artworkUrl.length === 0 && artworkUrl.length > 0) {
        group.artworkUrl = artworkUrl;
        group.filledArtwork = artworkUrl;
      }
    }

    group.playCount += effectivePlayCount(event);
    group.totalSeconds += effectiveSeconds(event);
    if (event.playedAtMs > group.lastPlayedAtMs) {
      group.lastPlayedAtMs = event.playedAtMs;
    }
  }

  const maxItems = safeLimit(limit, DEFAULT_TOP_TRACK_LIMIT);
  const sorted = Array.from(groups.values()).sort((a, b) => {
    if (b.playCount !== a.playCount) return b.playCount - a.playCount;
    if (b.totalSeconds !== a.totalSeconds) return b.totalSeconds - a.totalSeconds;
    if (b.lastPlayedAtMs !== a.lastPlayedAtMs) {
      return b.lastPlayedAtMs - a.lastPlayedAtMs;
    }
    return compareText(a.title, b.title);
  });

  return sorted.slice(0, maxItems).map((group) => {
    const base = group.track;
    const baseTitle = cleanText(base?.title);
    const baseArtist = cleanText(base?.artist);
    const baseArtwork = cleanText(base?.artworkUrl);
    const needsTitleFill = baseTitle.length === 0 && group.filledTitle !== undefined;
    const needsArtistFill = baseArtist.length === 0 && group.filledArtist !== undefined;
    const needsArtworkFill =
      baseArtwork.length === 0 && group.filledArtwork !== undefined;

    let trackOut = base;
    if (needsTitleFill || needsArtistFill || needsArtworkFill) {
      const next: Track = { ...base };
      if (needsTitleFill) next.title = group.title;
      if (needsArtistFill) next.artist = group.artist;
      if (needsArtworkFill) next.artworkUrl = group.artworkUrl;
      trackOut = next;
    }

    return {
      videoId: group.videoId,
      track: trackOut,
      playCount: group.playCount,
      totalSeconds: group.totalSeconds,
      sharePct: roundPct(group.playCount, totalPlaysAll),
      lastPlayedAtMs: group.lastPlayedAtMs,
    };
  });
}

// ---- Category breakdown ----

function readCategoryLabel(event: ListeningEvent, kind: "genre" | "mood"): string {
  if (isRecord(event)) {
    const direct = (event as unknown as Record<string, unknown>)[kind];
    if (typeof direct === "string") {
      const cleaned = collapseSpaces(direct.normalize("NFC"));
      if (cleaned.length > 0) return cleaned;
    }
  }
  if (isRecord(event.track)) {
    const fromTrack = (event.track as unknown as Record<string, unknown>)[kind];
    if (typeof fromTrack === "string") {
      const cleaned = collapseSpaces(fromTrack.normalize("NFC"));
      if (cleaned.length > 0) return cleaned;
    }
  }
  return "";
}

export function computeCategoryBreakdown(
  events: readonly ListeningEvent[],
  kind: "genre" | "mood",
  limit = DEFAULT_BREAKDOWN_LIMIT,
): CategoryBreakdownItem[] {
  interface CategoryGroup {
    label: string;
    count: number;
    totalSeconds: number;
  }

  const groups = new Map<string, CategoryGroup>();
  let taggedSeconds = 0;
  let taggedCount = 0;

  for (const event of validEvents(events)) {
    const label = readCategoryLabel(event, kind);
    if (label.length === 0) continue;
    const key = normalizeText(label);
    if (key.length === 0) continue;

    const eventSeconds = effectiveSeconds(event);
    const eventPlays = effectivePlayCount(event);
    taggedSeconds += eventSeconds;
    taggedCount += eventPlays;

    let group = groups.get(key);
    if (!group) {
      group = { label, count: 0, totalSeconds: 0 };
      groups.set(key, group);
    }
    group.count += eventPlays;
    group.totalSeconds += eventSeconds;
  }

  const maxItems = safeLimit(limit, DEFAULT_BREAKDOWN_LIMIT);
  const sorted = Array.from(groups.values()).sort((a, b) => {
    if (b.totalSeconds !== a.totalSeconds) return b.totalSeconds - a.totalSeconds;
    if (b.count !== a.count) return b.count - a.count;
    return compareText(a.label, b.label);
  });

  const denominator = taggedSeconds > 0 ? taggedSeconds : taggedCount;
  return sorted.slice(0, maxItems).map((group) => ({
    label: group.label,
    count: group.count,
    totalSeconds: group.totalSeconds,
    sharePct:
      taggedSeconds > 0
        ? roundPct(group.totalSeconds, denominator)
        : roundPct(group.count, taggedCount),
  }));
}

// ---- Summary ----

export function computeListeningInsights(
  events: readonly ListeningEvent[],
  options?: InsightsOptions,
): InsightsSummary {
  const opts: InsightsOptions = isRecord(options) ? options : {};
  const range: InsightsTimeRange = isTimeRange(opts.range)
    ? opts.range
    : DEFAULT_RANGE;
  const now = resolveNow(opts.nowMs);
  const topArtistLimit = safeLimit(opts.topArtistLimit, DEFAULT_TOP_ARTIST_LIMIT);
  const topTrackLimit = safeLimit(opts.topTrackLimit, DEFAULT_TOP_TRACK_LIMIT);
  const breakdownLimit = safeLimit(opts.breakdownLimit, DEFAULT_BREAKDOWN_LIMIT);

  const option = rangeOption(range);
  const days = option?.days ?? null;
  const windowStartMs = days === null ? null : now - days * MS_PER_DAY;

  const allValid = validEvents(events);
  const streak = computeListeningStreak(
    allValid.filter((event) => event.playedAtMs <= now),
    now,
  );

  const rangeEvents = filterEventsByRange(events, range, now);

  let totalPlays = 0;
  let totalSeconds = 0;
  const trackIds = new Set<string>();
  const artistKeys = new Set<string>();

  for (const event of rangeEvents) {
    totalPlays += effectivePlayCount(event);
    totalSeconds += effectiveSeconds(event);

    const videoId = cleanText(event.track?.videoId);
    if (videoId.length > 0) trackIds.add(videoId);

    const artistName = cleanText(event.track?.artist);
    if (artistName.length > 0) {
      artistKeys.add(artistGroupKey(artistName, cleanText(event.track?.artistId)));
    }
  }

  const hasData = rangeEvents.length > 0;
  const timeOfDay = computeTimeOfDayHistogram(rangeEvents);

  let peakHour: number | null = null;
  let peakPlays = 0;
  let peakSeconds = 0;
  for (const bucket of timeOfDay) {
    if (bucket.playCount <= 0) continue;
    if (
      peakHour === null ||
      bucket.playCount > peakPlays ||
      (bucket.playCount === peakPlays && bucket.totalSeconds > peakSeconds)
    ) {
      peakHour = bucket.hour;
      peakPlays = bucket.playCount;
      peakSeconds = bucket.totalSeconds;
    }
  }
  const peakHourLabel = peakHour === null ? null : formatHourLabel(peakHour);

  let averageDailySeconds = 0;
  if (hasData) {
    if (days !== null && days > 0) {
      averageDailySeconds = totalSeconds / days;
    } else {
      let earliestMs: number | null = null;
      for (const event of rangeEvents) {
        if (earliestMs === null || event.playedAtMs < earliestMs) {
          earliestMs = event.playedAtMs;
        }
      }
      const earliestDay = earliestMs === null ? null : localDayNumber(earliestMs);
      const todayDay = localDayNumber(now);
      const spanDays =
        earliestDay !== null && todayDay !== null
          ? Math.max(1, todayDay - earliestDay + 1)
          : 1;
      averageDailySeconds = totalSeconds / spanDays;
    }
  }

  return {
    range,
    hasData,
    totalPlays,
    totalSeconds,
    uniqueTracks: trackIds.size,
    uniqueArtists: artistKeys.size,
    averageDailySeconds,
    topArtists: computeTopArtists(rangeEvents, topArtistLimit),
    topTracks: computeTopTracks(rangeEvents, topTrackLimit),
    timeOfDay,
    peakHour,
    peakHourLabel,
    streak,
    genres: computeCategoryBreakdown(rangeEvents, "genre", breakdownLimit),
    moods: computeCategoryBreakdown(rangeEvents, "mood", breakdownLimit),
    windowStartMs,
    windowEndMs: now,
  };
}

// ---- Formatting ----

/**
 * Compact human summary of a total duration.
 * - <= 0 / non-finite -> "0m"
 * - < 60s (positive) -> "<1m"
 * - < 1h -> "<minutes>m"
 * - >= 1h -> "<hours>h" when the minute remainder is 0, otherwise
 *   "<hours>h <MM>m" (zero-padded minutes, e.g. "2h 05m").
 */
export function formatDurationSummary(totalSeconds: number): string {
  if (
    typeof totalSeconds !== "number" ||
    !Number.isFinite(totalSeconds) ||
    totalSeconds <= 0
  ) {
    return "0m";
  }
  if (totalSeconds < 60) return "<1m";
  const totalMinutes = Math.floor(totalSeconds / 60);
  if (totalMinutes < 60) return `${totalMinutes}m`;
  const hours = Math.floor(totalMinutes / 60);
  const remMinutes = totalMinutes % 60;
  if (remMinutes === 0) return `${hours}h`;
  return `${hours}h ${String(remMinutes).padStart(2, "0")}m`;
}

/**
 * Ultra-compact duration label for dense stats tiles.
 * - <= 0 / non-finite -> "0m"
 * - < 60s -> "<rounded>s"
 * - < 1h -> "<rounded>m"
 * - >= 1h -> one-decimal hours, dropping ".0" for whole hours ("2h", "1.5h").
 */
export function formatDurationCompact(totalSeconds: number): string {
  if (
    typeof totalSeconds !== "number" ||
    !Number.isFinite(totalSeconds) ||
    totalSeconds <= 0
  ) {
    return "0m";
  }
  if (totalSeconds < 60) return `${Math.round(totalSeconds)}s`;
  if (totalSeconds < 3600) return `${Math.round(totalSeconds / 60)}m`;
  const rounded = Math.round((totalSeconds / 3600) * 10) / 10;
  if (Number.isInteger(rounded)) return `${rounded}h`;
  return `${rounded.toFixed(1)}h`;
}

export function formatHourLabel(hour: number): string {
  if (typeof hour !== "number" || !Number.isFinite(hour)) return "12a";
  const normalized = ((Math.floor(hour) % 24) + 24) % 24;
  if (normalized === 0) return "12a";
  if (normalized < 12) return `${normalized}a`;
  if (normalized === 12) return "12p";
  return `${normalized - 12}p`;
}

export function formatRangeLabel(range: InsightsTimeRange): string {
  const option = rangeOption(range);
  return option ? option.label : "Last 30 days";
}

export function formatDayPeriodLabel(hour: number | null): string {
  if (typeof hour !== "number" || !Number.isFinite(hour)) return "—";
  const normalized = ((Math.floor(hour) % 24) + 24) % 24;
  if (normalized >= 5 && normalized <= 11) return "Morning";
  if (normalized >= 12 && normalized <= 16) return "Afternoon";
  if (normalized >= 17 && normalized <= 20) return "Evening";
  return "Late night";
}

export function totalDurationFromHistory(entries: readonly HistoryEntry[]): number {
  const list: readonly HistoryEntry[] = Array.isArray(entries) ? entries : [];
  let total = 0;
  for (const entry of list) {
    if (!isRecord(entry)) continue;
    const track = (entry as Partial<HistoryEntry>).track;
    if (!isRecord(track)) continue;
    const duration = track.durationSec;
    if (typeof duration !== "number" || !Number.isFinite(duration)) continue;
    const seconds = Math.max(0, duration);
    const rawCount = (entry as Partial<HistoryEntry>).playCount;
    const plays =
      typeof rawCount === "number" && Number.isFinite(rawCount) && rawCount > 0
        ? Math.max(1, Math.round(rawCount))
        : 1;
    total += seconds * plays;
  }
  return total;
}

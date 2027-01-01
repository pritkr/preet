// Pure Preet desktop seasonal/monthly listening recap card builder.
// Zero "nsh" imports, zero raw color literals, zero network calls, zero fake data, zero mutation.
// Every field is derived from real history; missing genre/artist/hour data stays null instead of
// inventing placeholders. Malformed history rows are skipped and never throw.

import type { Track } from "./player_model";
import { formatInsightMinutes } from "./listening_insights";

export type RecapPeriodKind = "monthly" | "seasonal";
export type RecapSeason = "winter" | "spring" | "summer" | "autumn";

export interface RecapPeriod {
  readonly kind: RecapPeriodKind;
  readonly id: string;
  readonly label: string;
  readonly startMs: number;
  readonly endMs: number;
}

export interface RecapHistoryEntry {
  readonly track: Track;
  readonly playedAtMs: number;
  readonly playCount?: number;
  readonly listenedSec?: number;
  readonly genre?: string;
}

export interface RecapPersona {
  readonly id:
    | "night_owl"
    | "early_bird"
    | "genre_devotee"
    | "artist_explorer"
    | "loyal_listener"
    | "evening_regular"
    | "afternoon_drifter"
    | "steady_listener";
  readonly title: string;
  readonly subtitle: string;
}

export interface PeakListeningHour {
  readonly hour: number; // 0..23 in the requested timezone offset
  readonly label: string; // e.g. "11 PM"
  readonly dayPeriod: "Morning" | "Afternoon" | "Evening" | "Late night";
  readonly playCount: number;
  readonly totalSeconds: number;
}

export interface RecapGenre {
  readonly label: string;
  readonly playCount: number;
  readonly totalSeconds: number;
  readonly sharePct: number; // 0..100 share of total period listening
}

export interface RecapArtist {
  readonly key: string;
  readonly name: string;
  readonly artistId?: string;
  readonly artworkUrl?: string;
  readonly playCount: number;
  readonly totalSeconds: number;
  readonly minutes: number;
  readonly sharePct: number; // 0..100 share of total period listening
  readonly uniqueTracks: number;
}

export interface RecapStreakBadge {
  readonly currentDays: number;
  readonly longestDays: number;
  readonly activeToday: boolean;
  readonly activeDays: number; // active days across all history
  readonly earned: boolean; // true only while a real active streak exists
  readonly label: string;
  readonly detail: string;
}

export interface ListeningRecapCard {
  readonly periodKind: RecapPeriodKind;
  readonly periodId: string;
  readonly periodLabel: string;
  readonly periodStartMs: number;
  readonly periodEndMs: number;
  readonly nowMs: number;
  readonly hasData: boolean;
  readonly totalPlays: number;
  readonly totalSeconds: number;
  readonly totalMinutes: number;
  readonly uniqueTracks: number;
  readonly uniqueArtists: number;
  readonly activeDays: number; // active days inside the recap period
  readonly persona: RecapPersona | null;
  readonly peakHour: PeakListeningHour | null;
  readonly topGenre: RecapGenre | null;
  readonly topArtist: RecapArtist | null;
  readonly streak: RecapStreakBadge;
  readonly shareText: string; // "" when there is no period data to share
}

export interface BuildListeningRecapOptions {
  readonly period?: RecapPeriodKind; // default "monthly"
  readonly nowMs?: number; // default Date.now()
  readonly timezoneOffsetMinutes?: number; // default 0 (UTC) for deterministic bucketing
}

export type ListeningRecapPeriodOptions = Omit<BuildListeningRecapOptions, "period">;

const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 86_400_000;
const HOURS_PER_DAY = 24;
const DEFAULT_TIMEZONE_OFFSET_MINUTES = 0;
const MAX_TIMEZONE_OFFSET_MINUTES = 14 * 60;
const MAX_TIMESTAMP_MS = 8_640_000_000_000_000;
const MAX_RECAP_NOW_MS = Date.UTC(9999, 11, 31, 23, 59, 59, 999);
const MAX_HISTORY_VALUE = Number.MAX_SAFE_INTEGER;

const MONTH_NAMES: readonly string[] = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

interface NormalizedRecapEntry {
  readonly videoId: string;
  readonly playedAtMs: number;
  readonly playCount: number;
  readonly totalSeconds: number;
  readonly artistKey: string | null;
  readonly artistName: string;
  readonly artistId?: string;
  readonly artworkUrl?: string;
  readonly genreKey: string | null;
  readonly genreLabel: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function sanitizeOffsetMinutes(value: unknown): number {
  const raw = finiteNumber(value);
  if (raw === undefined) return DEFAULT_TIMEZONE_OFFSET_MINUTES;
  return Math.max(
    -MAX_TIMEZONE_OFFSET_MINUTES,
    Math.min(MAX_TIMEZONE_OFFSET_MINUTES, raw),
  );
}

function sanitizeRecapNowMs(value: unknown): number {
  const raw = finiteNumber(value);
  if (raw === undefined || raw <= 0) {
    return Math.min(Date.now(), MAX_RECAP_NOW_MS);
  }
  return Math.min(raw, MAX_RECAP_NOW_MS);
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

function roundPct(part: number, total: number): number {
  if (
    !Number.isFinite(part) ||
    !Number.isFinite(total) ||
    part <= 0 ||
    total <= 0
  ) {
    return 0;
  }
  const pct = Math.round((part / total) * 1000) / 10;
  if (!Number.isFinite(pct) || pct <= 0) return 0;
  if (pct >= 100) return 100;
  return pct;
}

function formatPct(pct: number): string {
  const safe = Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) : 0;
  return Number.isInteger(safe) ? String(safe) : safe.toFixed(1);
}

function pluralize(word: string, count: number): string {
  return count === 1 ? word : `${word}s`;
}

export function formatRecapHour(hour: number): string {
  if (typeof hour !== "number" || !Number.isFinite(hour)) return "12 AM";
  const normalized = ((Math.floor(hour) % HOURS_PER_DAY) + HOURS_PER_DAY) % HOURS_PER_DAY;
  const suffix = normalized < 12 ? "AM" : "PM";
  const twelve = normalized % 12 === 0 ? 12 : normalized % 12;
  return `${twelve} ${suffix}`;
}

export function dayPeriodForRecapHour(hour: number): PeakListeningHour["dayPeriod"] {
  if (typeof hour !== "number" || !Number.isFinite(hour)) return "Late night";
  const normalized = ((Math.floor(hour) % HOURS_PER_DAY) + HOURS_PER_DAY) % HOURS_PER_DAY;
  if (normalized >= 5 && normalized <= 11) return "Morning";
  if (normalized >= 12 && normalized <= 16) return "Afternoon";
  if (normalized >= 17 && normalized <= 20) return "Evening";
  return "Late night";
}

/**
 * Resolve the calendar monthly or meteorological seasonal window containing `nowMs`.
 * Timezone offset is applied before calendar slicing, so period boundaries are local
 * midnight boundaries expressed as UTC epoch milliseconds.
 */
export function resolveRecapPeriod(
  kind: RecapPeriodKind,
  nowMs: number,
  timezoneOffsetMinutes: number = DEFAULT_TIMEZONE_OFFSET_MINUTES,
): RecapPeriod {
  const safeNow = sanitizeRecapNowMs(nowMs);
  const offsetMinutes = sanitizeOffsetMinutes(timezoneOffsetMinutes);
  const offsetMs = offsetMinutes * MS_PER_MINUTE;
  const local = new Date(safeNow + offsetMs);
  const year = local.getUTCFullYear();
  const month = local.getUTCMonth();
  const resolvedKind: RecapPeriodKind = kind === "seasonal" ? "seasonal" : "monthly";

  if (resolvedKind === "seasonal") {
    let season: RecapSeason;
    let startMonth: number;
    let anchorYear: number;
    if (month === 11 || month === 0 || month === 1) {
      season = "winter";
      startMonth = 11;
      anchorYear = month === 11 ? year : year - 1;
    } else if (month <= 4) {
      season = "spring";
      startMonth = 2;
      anchorYear = year;
    } else if (month <= 7) {
      season = "summer";
      startMonth = 5;
      anchorYear = year;
    } else {
      season = "autumn";
      startMonth = 8;
      anchorYear = year;
    }
    const startMs = Date.UTC(anchorYear, startMonth, 1) - offsetMs;
    const endMs = Date.UTC(anchorYear, startMonth + 3, 1) - offsetMs;
    const label = `${season.charAt(0).toUpperCase()}${season.slice(1)} ${anchorYear}`;
    return {
      kind: "seasonal",
      id: `seasonal:${anchorYear}-${season}`,
      label,
      startMs,
      endMs,
    };
  }

  const startMs = Date.UTC(year, month, 1) - offsetMs;
  const endMs = Date.UTC(year, month + 1, 1) - offsetMs;
  return {
    kind: "monthly",
    id: `monthly:${year}-${String(month + 1).padStart(2, "0")}`,
    label: `${MONTH_NAMES[month]} ${year}`,
    startMs,
    endMs,
  };
}

function readGenre(
  event: Record<string, unknown>,
  track: Record<string, unknown>,
): { key: string; label: string } | null {
  for (const candidate of [event.genre, track.genre]) {
    if (typeof candidate !== "string") continue;
    const label = collapseSpaces(candidate.normalize("NFC"));
    if (label.length === 0) continue;
    return { key: normalizeText(label), label };
  }
  return null;
}

function normalizeRecapEntry(raw: unknown): NormalizedRecapEntry | null {
  if (!isRecord(raw)) return null;
  const rawTrack = raw.track;
  if (!isRecord(rawTrack)) return null;

  const videoId = cleanText(rawTrack.videoId);
  if (videoId.length === 0) return null;

  const playedAtMs = finiteNumber(raw.playedAtMs);
  if (playedAtMs === undefined || playedAtMs < 0 || playedAtMs > MAX_TIMESTAMP_MS) {
    return null;
  }

  const rawCount = finiteNumber(raw.playCount);
  const playCount =
    rawCount !== undefined && rawCount > 0
      ? Math.min(MAX_HISTORY_VALUE, Math.max(1, Math.floor(rawCount)))
      : 1;

  const listenedSec = finiteNumber(raw.listenedSec);
  const durationSec = finiteNumber(rawTrack.durationSec);
  let totalSeconds = 0;
  if (listenedSec !== undefined && listenedSec >= 0) {
    totalSeconds = Math.min(MAX_HISTORY_VALUE, Math.max(0, listenedSec));
  } else if (durationSec !== undefined && durationSec > 0) {
    const perPlay = Math.min(MAX_HISTORY_VALUE, Math.max(0, durationSec));
    totalSeconds = Math.min(MAX_HISTORY_VALUE, perPlay * playCount);
  }

  const artistName = collapseSpaces(cleanText(rawTrack.artist));
  const artistId = cleanText(rawTrack.artistId);
  const artistKey =
    artistName.length === 0
      ? null
      : artistId.length > 0
        ? `artist:${artistId}`
        : `artist:${normalizeText(artistName)}`;
  const artworkUrl = cleanText(rawTrack.artworkUrl);
  const genre = readGenre(raw, rawTrack);

  const entry: NormalizedRecapEntry = {
    videoId,
    playedAtMs,
    playCount,
    totalSeconds,
    artistKey,
    artistName,
    ...(artistId.length > 0 ? { artistId } : {}),
    ...(artworkUrl.length > 0 ? { artworkUrl } : {}),
    genreKey: genre?.key ?? null,
    genreLabel: genre?.label ?? "",
  };
  return entry;
}

function computeStreakBadge(
  activeDays: ReadonlySet<number>,
  nowMs: number,
  offsetMinutes: number,
): RecapStreakBadge {
  const todayIndex = Math.floor((nowMs + offsetMinutes * MS_PER_MINUTE) / MS_PER_DAY);
  let longestDays = 0;
  if (activeDays.size > 0) {
    const sorted = Array.from(activeDays).sort((a, b) => a - b);
    let run = 0;
    let prev: number | null = null;
    for (const day of sorted) {
      if (prev !== null && day === prev + 1) {
        run += 1;
      } else {
        run = 1;
      }
      if (run > longestDays) longestDays = run;
      prev = day;
    }
  }

  const activeToday = activeDays.has(todayIndex);
  let currentDays = 0;
  const anchor = activeToday
    ? todayIndex
    : activeDays.has(todayIndex - 1)
      ? todayIndex - 1
      : null;
  if (anchor !== null) {
    let cursor = anchor;
    while (activeDays.has(cursor)) {
      currentDays += 1;
      cursor -= 1;
    }
  }

  const earned = currentDays > 0;
  const label = currentDays > 0 ? `${currentDays}-day streak` : "No active streak";
  const detail =
    longestDays > 0
      ? `Best: ${longestDays} ${pluralize("day", longestDays)}`
      : "No plays yet";

  return {
    currentDays,
    longestDays,
    activeToday,
    activeDays: activeDays.size,
    earned,
    label,
    detail,
  };
}

interface PersonaInputs {
  readonly peakHour: PeakListeningHour | null;
  readonly topGenre: RecapGenre | null;
  readonly topArtist: RecapArtist | null;
  readonly uniqueArtists: number;
  readonly periodLabel: string;
}

function derivePersona(inputs: PersonaInputs): RecapPersona | null {
  const { peakHour, topGenre, topArtist, uniqueArtists, periodLabel } = inputs;
  if (!peakHour) return null;
  const hour = peakHour.hour;
  const peakSubtitle = `Peak listening around ${peakHour.label}`;

  if (hour >= 21 || hour <= 4) {
    return { id: "night_owl", title: "Night Owl", subtitle: peakSubtitle };
  }
  if (hour >= 5 && hour <= 11) {
    return { id: "early_bird", title: "Early Bird", subtitle: peakSubtitle };
  }
  if (topGenre && topGenre.sharePct >= 50) {
    return {
      id: "genre_devotee",
      title: `${topGenre.label} Devotee`,
      subtitle: `${formatPct(topGenre.sharePct)}% of your listening`,
    };
  }
  if (uniqueArtists >= 10) {
    return {
      id: "artist_explorer",
      title: "Artist Explorer",
      subtitle: `${uniqueArtists} artists in ${periodLabel}`,
    };
  }
  if (topArtist && topArtist.sharePct >= 50) {
    return {
      id: "loyal_listener",
      title: "Loyal Listener",
      subtitle: `${formatPct(topArtist.sharePct)}% of listening to ${topArtist.name}`,
    };
  }
  if (hour >= 17 && hour <= 20) {
    return { id: "evening_regular", title: "Evening Regular", subtitle: peakSubtitle };
  }
  if (hour >= 12 && hour <= 16) {
    return { id: "afternoon_drifter", title: "Afternoon Drifter", subtitle: peakSubtitle };
  }
  return { id: "steady_listener", title: "Steady Listener", subtitle: peakSubtitle };
}

function composeShareText(card: Omit<ListeningRecapCard, "shareText">): string {
  if (!card.hasData) return "";
  const lines: string[] = [`${card.periodLabel} listening recap`];
  if (card.persona) lines.push(card.persona.title);
  if (card.topArtist) {
    lines.push(
      `Top artist: ${card.topArtist.name} · ${card.topArtist.playCount} ${pluralize("play", card.topArtist.playCount)}`,
    );
  }
  if (card.topGenre) {
    lines.push(`Top genre: ${card.topGenre.label} · ${formatPct(card.topGenre.sharePct)}%`);
  }
  if (card.peakHour) {
    lines.push(`Peak hour: ${card.peakHour.label} · ${card.peakHour.dayPeriod}`);
  }
  if (card.streak.earned) {
    lines.push(`Streak: ${card.streak.label} (best ${card.streak.longestDays}d)`);
  }
  lines.push(
    `${formatInsightMinutes(card.totalSeconds)} across ${card.totalPlays} ${pluralize("play", card.totalPlays)}`,
  );
  return lines.join("\n");
}

function sharePctFor(
  partSeconds: number,
  partPlays: number,
  totalSeconds: number,
  totalPlays: number,
): number {
  if (totalSeconds > 0) return roundPct(partSeconds, totalSeconds);
  return roundPct(partPlays, totalPlays);
}

/**
 * Build a deterministic, shareable monthly or seasonal recap card from play history.
 * Never mutates `history` or any entry/track; malformed rows are skipped.
 * Missing signal (no period plays, no genre tags, no named artists) yields null fields.
 */
export function buildListeningRecapCard(
  history: readonly unknown[],
  options: BuildListeningRecapOptions = {},
): ListeningRecapCard {
  const opts: BuildListeningRecapOptions = isRecord(options)
    ? (options as BuildListeningRecapOptions)
    : {};
  const periodKind: RecapPeriodKind = opts.period === "seasonal" ? "seasonal" : "monthly";
  const nowMs = sanitizeRecapNowMs(opts.nowMs);
  const offsetMinutes = sanitizeOffsetMinutes(opts.timezoneOffsetMinutes);
  const period = resolveRecapPeriod(periodKind, nowMs, offsetMinutes);
  const offsetMs = offsetMinutes * MS_PER_MINUTE;

  const rows = Array.isArray(history) ? history : [];
  const normalized: NormalizedRecapEntry[] = [];
  const allActiveDays = new Set<number>();
  for (const raw of rows) {
    const entry = normalizeRecapEntry(raw);
    if (!entry) continue;
    normalized.push(entry);
    if (entry.playedAtMs > nowMs) continue;
    const dayIndex = Math.floor((entry.playedAtMs + offsetMs) / MS_PER_DAY);
    if (Number.isFinite(dayIndex)) allActiveDays.add(dayIndex);
  }

  const streak = computeStreakBadge(allActiveDays, nowMs, offsetMinutes);

  const playCountsByHour = new Array<number>(HOURS_PER_DAY).fill(0);
  const secondsByHour = new Array<number>(HOURS_PER_DAY).fill(0);
  const periodActiveDays = new Set<number>();
  const uniqueTrackIds = new Set<string>();
  const artistKeys = new Set<string>();

  interface ArtistGroup {
    key: string;
    name: string;
    artistId?: string;
    artworkUrl?: string;
    playCount: number;
    totalSeconds: number;
    trackIds: Set<string>;
  }
  interface GenreGroup {
    label: string;
    playCount: number;
    totalSeconds: number;
  }
  const artistGroups = new Map<string, ArtistGroup>();
  const genreGroups = new Map<string, GenreGroup>();

  let totalPlays = 0;
  let totalSeconds = 0;
  let includedEntries = 0;

  for (const entry of normalized) {
    if (entry.playedAtMs < period.startMs) continue;
    if (entry.playedAtMs >= period.endMs) continue;
    if (entry.playedAtMs > nowMs) continue;

    includedEntries += 1;
    totalPlays += entry.playCount;
    totalSeconds += entry.totalSeconds;
    uniqueTrackIds.add(entry.videoId);

    const dayIndex = Math.floor((entry.playedAtMs + offsetMs) / MS_PER_DAY);
    if (Number.isFinite(dayIndex)) periodActiveDays.add(dayIndex);

    if (entry.artistKey !== null) {
      artistKeys.add(entry.artistKey);
      const existing = artistGroups.get(entry.artistKey);
      if (existing) {
        existing.playCount += entry.playCount;
        existing.totalSeconds += entry.totalSeconds;
        if (!existing.artistId && entry.artistId) existing.artistId = entry.artistId;
        if (!existing.artworkUrl && entry.artworkUrl) existing.artworkUrl = entry.artworkUrl;
        existing.trackIds.add(entry.videoId);
      } else {
        const group: ArtistGroup = {
          key: entry.artistKey,
          name: entry.artistName,
          playCount: entry.playCount,
          totalSeconds: entry.totalSeconds,
          trackIds: new Set<string>([entry.videoId]),
        };
        if (entry.artistId) group.artistId = entry.artistId;
        if (entry.artworkUrl) group.artworkUrl = entry.artworkUrl;
        artistGroups.set(entry.artistKey, group);
      }
    }

    if (entry.genreKey !== null) {
      const existingGenre = genreGroups.get(entry.genreKey);
      if (existingGenre) {
        existingGenre.playCount += entry.playCount;
        existingGenre.totalSeconds += entry.totalSeconds;
      } else {
        genreGroups.set(entry.genreKey, {
          label: entry.genreLabel,
          playCount: entry.playCount,
          totalSeconds: entry.totalSeconds,
        });
      }
    }

    const localHour = new Date(entry.playedAtMs + offsetMs).getUTCHours();
    if (Number.isFinite(localHour) && localHour >= 0 && localHour < HOURS_PER_DAY) {
      playCountsByHour[localHour] += entry.playCount;
      secondsByHour[localHour] += entry.totalSeconds;
    }
  }

  const hasData = includedEntries > 0;

  let peakHour: PeakListeningHour | null = null;
  let peakPlays = 0;
  let peakSeconds = 0;
  for (let hour = 0; hour < HOURS_PER_DAY; hour += 1) {
    const plays = playCountsByHour[hour];
    if (plays <= 0) continue;
    const seconds = secondsByHour[hour];
    if (
      peakHour === null ||
      plays > peakPlays ||
      (plays === peakPlays && seconds > peakSeconds)
    ) {
      peakPlays = plays;
      peakSeconds = seconds;
      peakHour = {
        hour,
        label: formatRecapHour(hour),
        dayPeriod: dayPeriodForRecapHour(hour),
        playCount: plays,
        totalSeconds: seconds,
      };
    }
  }

  let topGenre: RecapGenre | null = null;
  const sortedGenres = Array.from(genreGroups.values()).sort((a, b) => {
    if (b.totalSeconds !== a.totalSeconds) return b.totalSeconds - a.totalSeconds;
    if (b.playCount !== a.playCount) return b.playCount - a.playCount;
    return compareText(a.label, b.label);
  });
  if (sortedGenres.length > 0) {
    const top = sortedGenres[0];
    topGenre = {
      label: top.label,
      playCount: top.playCount,
      totalSeconds: top.totalSeconds,
      sharePct: sharePctFor(top.totalSeconds, top.playCount, totalSeconds, totalPlays),
    };
  }

  let topArtist: RecapArtist | null = null;
  const sortedArtists = Array.from(artistGroups.values()).sort((a, b) => {
    if (b.totalSeconds !== a.totalSeconds) return b.totalSeconds - a.totalSeconds;
    if (b.playCount !== a.playCount) return b.playCount - a.playCount;
    return compareText(a.name, b.name);
  });
  if (sortedArtists.length > 0) {
    const top = sortedArtists[0];
    topArtist = {
      key: top.key,
      name: top.name,
      ...(top.artistId !== undefined ? { artistId: top.artistId } : {}),
      ...(top.artworkUrl !== undefined ? { artworkUrl: top.artworkUrl } : {}),
      playCount: top.playCount,
      totalSeconds: top.totalSeconds,
      minutes: Math.round(top.totalSeconds / 60),
      sharePct: sharePctFor(top.totalSeconds, top.playCount, totalSeconds, totalPlays),
      uniqueTracks: top.trackIds.size,
    };
  }

  const persona = hasData
    ? derivePersona({
        peakHour,
        topGenre,
        topArtist,
        uniqueArtists: artistKeys.size,
        periodLabel: period.label,
      })
    : null;

  const base: Omit<ListeningRecapCard, "shareText"> = {
    periodKind: period.kind,
    periodId: period.id,
    periodLabel: period.label,
    periodStartMs: period.startMs,
    periodEndMs: period.endMs,
    nowMs,
    hasData,
    totalPlays,
    totalSeconds,
    totalMinutes: Math.round(totalSeconds / 60),
    uniqueTracks: uniqueTrackIds.size,
    uniqueArtists: artistKeys.size,
    activeDays: periodActiveDays.size,
    persona,
    peakHour,
    topGenre,
    topArtist,
    streak,
  };

  return { ...base, shareText: composeShareText(base) };
}

export function formatRecapShareText(card: ListeningRecapCard): string {
  if (!isRecord(card)) return "";
  return composeShareText(card);
}

export function buildMonthlyRecapCard(
  history: readonly unknown[],
  options: ListeningRecapPeriodOptions = {},
): ListeningRecapCard {
  return buildListeningRecapCard(history, {
    ...(isRecord(options) ? (options as ListeningRecapPeriodOptions) : {}),
    period: "monthly",
  });
}

export function buildSeasonalRecapCard(
  history: readonly unknown[],
  options: ListeningRecapPeriodOptions = {},
): ListeningRecapCard {
  return buildListeningRecapCard(history, {
    ...(isRecord(options) ? (options as ListeningRecapPeriodOptions) : {}),
    period: "seasonal",
  });
}

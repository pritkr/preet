// Pure, deterministic smart-radio ranking for Preet desktop.
// Zero "nsh" imports, zero raw color literals, zero network calls, zero input mutation.

import type { Track } from "./player_model";

export interface SmartRadioOptions {
  /**
   * 0.0 = stay close to the familiar/top-of-pool tracks, 1.0 = strongly favor
   * artists that do not appear anywhere in recent history. Clamped to 0..1.
   * Default 0.35.
   */
  readonly exploration?: number;
  /** How many of the most recent history entries block their artist (default 3). */
  readonly artistCooldownWindow?: number;
  /** How many of the most recent history entries suppress exact videoIds (default 15). */
  readonly trackSuppressionWindow?: number;
  /** Deterministic tie-breaking jitter seed (default 0). */
  readonly seed?: number | string;
  /**
   * The track the radio was seeded from. Only its duration is read: a seed
   * longer than maxStandardDurationSec switches off the long-form penalty.
   */
  readonly seedTrack?: Track | null;
  /** Tracks longer than this (in seconds) count as long-form (default 720 = 12 min). */
  readonly maxStandardDurationSec?: number;
  /** Reserved for callers/telemetry; ranking is pure and never reads wall-clock time. */
  readonly nowMs?: number;
}

export interface RankedRadioCandidate {
  readonly track: Track;
  readonly score: number;
  readonly baseIndex: number;
  readonly primaryArtistKey: string;
  readonly penalizedForArtistCooldown: boolean;
  readonly suppressedForRecentTrack: boolean;
  readonly penalizedForDuration: boolean;
  readonly novelArtist: boolean;
}

/**
 * A history entry is either a bare Track or a wrapper carrying a Track plus
 * optional playback metadata. Wrapper timestamps drive recency when present.
 */
export type SmartRadioHistoryItem =
  | Track
  | { readonly track: Track; readonly playedAtMs?: number; readonly playCount?: number };

const DEFAULT_EXPLORATION = 0.35;
const DEFAULT_ARTIST_COOLDOWN_WINDOW = 3;
const DEFAULT_TRACK_SUPPRESSION_WINDOW = 15;
const DEFAULT_MAX_STANDARD_DURATION_SEC = 720;
const MAX_JITTER = 0.05;
const FAMILIARITY_WEIGHT_AT_FULL_EXPLORATION = 0.1;
const NOVELTY_BOOST = 1;
const AFFINITY_DECAY = 0.5;
const DURATION_PENALTY = 1;
const ARTIST_COOLDOWN_BASE_PENALTY = 2;
const EXACT_TRACK_SUPPRESSION_PENALTY = 100;

/**
 * Splits primary artist from credited collaborators on common separators.
 * "x" only splits when surrounded by whitespace so names like "The xx" and
 * "X Ambassadors" stay intact.
 */
const PRIMARY_ARTIST_SPLIT = /\s*(?:,|&|\bfeat\b\.?|\bft\b\.?)\s*|\s+x\s+/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readNonEmptyString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Stable artist identity used for cooldown and novelty rules.
 *
 * Prefers a non-empty trimmed/lowercased artistId; otherwise uses the
 * lowercased, whitespace-collapsed primary artist name (text before common
 * featuring separators: ",", "&", "feat.", "ft.", " x ").
 * Returns "" for missing or malformed input.
 */
export function normalizePrimaryArtistKey(track: Track | null | undefined): string {
  if (!isRecord(track)) return "";
  const rawArtistId = readNonEmptyString(track.artistId);
  if (rawArtistId.length > 0) return rawArtistId.toLowerCase();
  const rawArtist = readNonEmptyString(track.artist);
  if (rawArtist.length === 0) return "";
  const normalized = rawArtist.toLowerCase().replace(/\s+/g, " ");
  const primary = normalized.split(PRIMARY_ARTIST_SPLIT)[0]?.trim() ?? "";
  return primary.length > 0 ? primary : normalized;
}

interface NormalizedHistoryEntry {
  readonly track: Track;
  readonly videoId: string;
  readonly artistKey: string;
  readonly playedAtMs: number | null;
}

function normalizeHistoryEntry(item: unknown): NormalizedHistoryEntry | null {
  if (!isRecord(item)) return null;
  let trackValue: unknown = item;
  let playedAtMs: number | null = null;
  if ("track" in item && isRecord(item.track)) {
    trackValue = item.track;
    const rawPlayedAt = item.playedAtMs;
    if (typeof rawPlayedAt === "number" && Number.isFinite(rawPlayedAt)) {
      playedAtMs = rawPlayedAt;
    }
  }
  if (!isRecord(trackValue)) return null;
  const track = trackValue as unknown as Track;
  const videoId = readNonEmptyString(trackValue.videoId);
  const artistKey = normalizePrimaryArtistKey(track);
  if (videoId.length === 0 && artistKey.length === 0) return null;
  return { track, videoId, artistKey, playedAtMs };
}

/**
 * Recency convention: the returned list is ordered most-recent-first.
 * - If ANY valid history entry carries a finite playedAtMs, timestamped
 *   entries are ordered by descending playedAtMs (newest first); entries
 *   without a timestamp follow in their original order.
 * - If no entry carries playedAtMs, input order is assumed with index 0 being
 *   the most recent history entry.
 */
function orderHistoryByRecency(
  recentHistory: readonly SmartRadioHistoryItem[] | null | undefined,
): NormalizedHistoryEntry[] {
  if (!Array.isArray(recentHistory)) return [];
  const entries: NormalizedHistoryEntry[] = [];
  for (const item of recentHistory) {
    const entry = normalizeHistoryEntry(item);
    if (entry) entries.push(entry);
  }
  const hasTimestamp = entries.some((entry) => entry.playedAtMs !== null);
  if (!hasTimestamp) return entries;
  return entries
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => {
      const aMs = a.entry.playedAtMs;
      const bMs = b.entry.playedAtMs;
      if (aMs !== null && bMs !== null && aMs !== bMs) return bMs - aMs;
      if (aMs !== null && bMs === null) return -1;
      if (aMs === null && bMs !== null) return 1;
      return a.index - b.index;
    })
    .map((item) => item.entry);
}

interface ResolvedOptions {
  readonly exploration: number;
  readonly artistCooldownWindow: number;
  readonly trackSuppressionWindow: number;
  readonly seedKey: string;
  readonly seedTrack: Track | null;
  readonly maxStandardDurationSec: number;
}

function clampExploration(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_EXPLORATION;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function resolveWindow(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  const floored = Math.floor(value);
  return floored < 0 ? 0 : floored;
}

function resolveSeedKey(seed: unknown): string {
  if (typeof seed === "string") return seed;
  if (typeof seed === "number" && Number.isFinite(seed)) return String(seed);
  return "0";
}

function resolveMaxStandardDurationSec(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return DEFAULT_MAX_STANDARD_DURATION_SEC;
  }
  return value;
}

function resolveOptions(opts: SmartRadioOptions | null | undefined): ResolvedOptions {
  const source: Record<string, unknown> = isRecord(opts) ? opts : {};
  const seedTrackRaw = source.seedTrack;
  const seedTrack = isRecord(seedTrackRaw) ? (seedTrackRaw as unknown as Track) : null;
  return {
    exploration: clampExploration(source.exploration),
    artistCooldownWindow: resolveWindow(source.artistCooldownWindow, DEFAULT_ARTIST_COOLDOWN_WINDOW),
    trackSuppressionWindow: resolveWindow(source.trackSuppressionWindow, DEFAULT_TRACK_SUPPRESSION_WINDOW),
    seedKey: resolveSeedKey(source.seed),
    seedTrack,
    maxStandardDurationSec: resolveMaxStandardDurationSec(source.maxStandardDurationSec),
  };
}

function isLongFormSeed(seedTrack: Track | null, maxStandardDurationSec: number): boolean {
  if (!seedTrack || !isRecord(seedTrack)) return false;
  const duration = seedTrack.durationSec;
  return typeof duration === "number" && Number.isFinite(duration) && duration > maxStandardDurationSec;
}

function candidateDurationSec(track: Track): number | null {
  if (!isRecord(track)) return null;
  const duration = track.durationSec;
  return typeof duration === "number" && Number.isFinite(duration) ? duration : null;
}

interface DedupedCandidate {
  readonly track: Track;
  readonly baseIndex: number;
  readonly videoId: string;
  readonly primaryArtistKey: string;
}

function dedupeCandidates(candidates: unknown): DedupedCandidate[] {
  if (!Array.isArray(candidates)) return [];
  const seen = new Set<string>();
  const pool: DedupedCandidate[] = [];
  for (let index = 0; index < candidates.length; index += 1) {
    const raw = candidates[index];
    if (!isRecord(raw)) continue;
    const videoId = readNonEmptyString(raw.videoId);
    if (videoId.length === 0 || seen.has(videoId)) continue;
    seen.add(videoId);
    const track = raw as unknown as Track;
    pool.push({ track, baseIndex: index, videoId, primaryArtistKey: normalizePrimaryArtistKey(track) });
  }
  return pool;
}

interface HistorySignals {
  readonly suppressionIds: ReadonlySet<string>;
  readonly cooldownDistance: ReadonlyMap<string, number>;
  readonly seenArtistKeys: ReadonlySet<string>;
  readonly mostRecentArtistKey: string;
}

function collectHistorySignals(orderedHistory: readonly NormalizedHistoryEntry[], resolved: ResolvedOptions): HistorySignals {
  const suppressionIds = new Set<string>();
  for (const entry of orderedHistory.slice(0, resolved.trackSuppressionWindow)) {
    if (entry.videoId.length > 0) suppressionIds.add(entry.videoId);
  }

  const cooldownDistance = new Map<string, number>();
  const cooldownSlice = orderedHistory.slice(0, resolved.artistCooldownWindow);
  for (let distance = 0; distance < cooldownSlice.length; distance += 1) {
    const key = cooldownSlice[distance].artistKey;
    if (key.length > 0 && !cooldownDistance.has(key)) cooldownDistance.set(key, distance);
  }

  const seenArtistKeys = new Set<string>();
  for (const entry of orderedHistory) {
    if (entry.artistKey.length > 0) seenArtistKeys.add(entry.artistKey);
  }

  const mostRecentArtistKey = orderedHistory.length > 0 ? orderedHistory[0].artistKey : "";
  return { suppressionIds, cooldownDistance, seenArtistKeys, mostRecentArtistKey };
}

/** 32-bit FNV-1a over UTF-16 code units. */
function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function deterministicJitter(seedKey: string, videoId: string): number {
  const hash = fnv1a32(`${seedKey}\u0000${videoId}`);
  return (hash / 0xffffffff) * MAX_JITTER;
}

function compareRankedCandidates(a: RankedRadioCandidate, b: RankedRadioCandidate): number {
  if (b.score !== a.score) return b.score - a.score;
  if (a.baseIndex !== b.baseIndex) return a.baseIndex - b.baseIndex;
  const aId = readNonEmptyString(a.track.videoId);
  const bId = readNonEmptyString(b.track.videoId);
  if (aId < bId) return -1;
  if (aId > bId) return 1;
  return 0;
}

/**
 * Rank smart-radio candidates without mutating any input.
 *
 * Scoring:
 *   score = familiarityWeight * affinity(baseIndex)          (familiarity)
 *         + noveltyWeight * (novelArtist ? 1 : 0)            (exploration)
 *         - DURATION_PENALTY          when long-form is disallowed by seedTrack
 *         - 2 / (cooldownDistance + 1) when artist is in cooldown window
 *         - 100                       when exact videoId is in suppression window
 *         + deterministic jitter in [0, 0.05) from FNV-1a(seed, videoId)
 *
 * Superseded (suppressed) tracks always sort below every non-suppressed track,
 * so they only resurface when the entire candidate pool is suppressed.
 *
 * Back-to-back artist guard: after sorting, if the #1 non-suppressed pick has
 * the same primary artist as the most recent history entry and another
 * non-suppressed candidate with a different artist exists, that best
 * alternative is promoted to #1.
 */
export function rankSmartRadioCandidates(
  candidates: readonly Track[],
  recentHistory: readonly SmartRadioHistoryItem[] = [],
  opts: SmartRadioOptions = {},
): RankedRadioCandidate[] {
  const resolved = resolveOptions(opts);
  const pool = dedupeCandidates(candidates);
  if (pool.length === 0) return [];

  const orderedHistory = orderHistoryByRecency(recentHistory);
  const signals = collectHistorySignals(orderedHistory, resolved);
  const seedIsLongForm = isLongFormSeed(resolved.seedTrack, resolved.maxStandardDurationSec);

  const familiarityWeight = 1 - resolved.exploration * (1 - FAMILIARITY_WEIGHT_AT_FULL_EXPLORATION);
  const noveltyWeight = resolved.exploration * NOVELTY_BOOST;

  const ranked: RankedRadioCandidate[] = pool.map((candidate) => {
    const affinity = 1 / (1 + AFFINITY_DECAY * candidate.baseIndex);
    const novelArtist =
      candidate.primaryArtistKey.length > 0 && !signals.seenArtistKeys.has(candidate.primaryArtistKey);
    const suppressedForRecentTrack = signals.suppressionIds.has(candidate.videoId);
    const cooldownDistance =
      candidate.primaryArtistKey.length > 0
        ? signals.cooldownDistance.get(candidate.primaryArtistKey)
        : undefined;
    const penalizedForArtistCooldown = cooldownDistance !== undefined;

    const durationSec = candidateDurationSec(candidate.track);
    const penalizedForDuration =
      !seedIsLongForm && durationSec !== null && durationSec > resolved.maxStandardDurationSec;

    let score = familiarityWeight * affinity + (novelArtist ? noveltyWeight : 0);
    if (penalizedForDuration) score -= DURATION_PENALTY;
    if (cooldownDistance !== undefined) {
      score -= ARTIST_COOLDOWN_BASE_PENALTY / (cooldownDistance + 1);
    }
    if (suppressedForRecentTrack) score -= EXACT_TRACK_SUPPRESSION_PENALTY;
    score += deterministicJitter(resolved.seedKey, candidate.videoId);

    return {
      track: candidate.track,
      score,
      baseIndex: candidate.baseIndex,
      primaryArtistKey: candidate.primaryArtistKey,
      penalizedForArtistCooldown,
      suppressedForRecentTrack,
      penalizedForDuration,
      novelArtist,
    };
  });

  ranked.sort(compareRankedCandidates);

  const top = ranked[0];
  if (
    top &&
    !top.suppressedForRecentTrack &&
    signals.mostRecentArtistKey.length > 0 &&
    top.primaryArtistKey === signals.mostRecentArtistKey
  ) {
    const alternativeIndex = ranked.findIndex(
      (candidate, index) =>
        index > 0 &&
        !candidate.suppressedForRecentTrack &&
        candidate.primaryArtistKey !== signals.mostRecentArtistKey,
    );
    if (alternativeIndex > 0) {
      const [alternative] = ranked.splice(alternativeIndex, 1);
      ranked.unshift(alternative);
    }
  }

  return ranked;
}

/** Returns the highest-ranked candidate track, or null for an empty/invalid pool. */
export function selectNextSmartRadioTrack(
  candidates: readonly Track[],
  recentHistory: readonly SmartRadioHistoryItem[] = [],
  opts: SmartRadioOptions = {},
): Track | null {
  const ranked = rankSmartRadioCandidates(candidates, recentHistory, opts);
  return ranked.length > 0 ? ranked[0].track : null;
}

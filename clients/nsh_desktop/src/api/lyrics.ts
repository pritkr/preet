// Lyrics API implementing the frozen LyricsApi v1 contract.
// Maps provider output to whole-word lines (never character-sliced) and runs the
// local_lrc -> lrclib_synced -> ytm_timedtext -> betterlyrics -> plain waterfall
// with a bounded LRU cache and untrusted-data hardening.

import type { LyricsApi, LyricLine, LyricsResult } from "../model/v1_contracts";
import type { Track } from "../model/player_model";
import {
  type FetchSyncedLyricsParams,
  type LiveLyricLine,
  type LiveLyricsResult,
} from "../ytmusic_live";
import {
  LyricsLruCache,
  LyricsResolver,
  buildLyricsCacheKey,
  createDefaultCloudProviders,
  createEmptyLyricsResult,
  type LyricsCacheOptions,
  type LyricsProviderFetch,
  type LyricsProviderId,
  type LyricsWaterfallOutcome,
  type RawLyricsProviderResult,
} from "./lyrics_providers";

/** Largest millisecond timestamp we accept from a provider (keeps arithmetic exact). */
const MAX_TIMESTAMP_MS = Number.MAX_SAFE_INTEGER;

export type LyricsProviderSource =
  | LiveLyricsResult["source"]
  | "betterlyrics"
  | "local_lrc"
  | "lrclib_synced"
  | "ytm_timedtext";

/**
 * Loosely-typed provider payload. The live providers are trusted in shape, but
 * fallback providers (Better Lyrics, sidecars) are untrusted network JSON, so
 * every field is validated before it reaches the frozen contract.
 */
export interface LyricsProviderResult {
  readonly source?: LyricsProviderSource | string;
  readonly synced?: boolean;
  readonly lines?: readonly LiveLyricLine[] | null;
  readonly plainText?: string;
  readonly lrc?: string;
}

interface GraphemeSegmenter {
  segment(input: string): Iterable<{ segment: string }>;
}

type SegmenterCtor = new (
  locale?: string,
  options?: { granularity: "grapheme" }
) => GraphemeSegmenter;

const graphemeSegmenter: GraphemeSegmenter | null = (() => {
  try {
    const ctor = (Intl as unknown as { Segmenter?: SegmenterCtor }).Segmenter;
    return typeof ctor === "function" ? new ctor(undefined, { granularity: "grapheme" }) : null;
  } catch {
    return null;
  }
})();

/**
 * Counts user-perceived grapheme clusters (e.g. Devanagari conjuncts/matras as
 * one cluster) so word timing weights are Indic-safe. Falls back to code points.
 */
function graphemeLength(word: string): number {
  if (graphemeSegmenter) {
    let count = 0;
    for (const _ of graphemeSegmenter.segment(word)) count += 1;
    if (count > 0) return count;
  }
  return Array.from(word).length;
}

function clampTimestampMs(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
  const rounded = Math.round(value);
  return rounded > MAX_TIMESTAMP_MS ? MAX_TIMESTAMP_MS : rounded;
}

/**
 * Returns true when `text` contains any Devanagari or common Indic script
 * character (Unicode blocks U+0900-U+0D7F). Non-string and blank input is false.
 */
export function hasIndicScript(text: string | null | undefined): boolean {
  if (typeof text !== "string" || text.length === 0) return false;
  return /[\u0900-\u0D7F]/.test(text);
}

/**
 * Returns true when any word in `lyrics.lines` contains a Devanagari character
 * (U+0900-U+097F), so callers can pick Devanagari-safe typography and layout.
 */
export function hasDevanagariScript(lyrics: LyricsResult | null | undefined): boolean {
  const lines = lyrics?.lines;
  if (!Array.isArray(lines)) return false;
  for (const line of lines) {
    const words = line?.words;
    if (!Array.isArray(words)) continue;
    for (const word of words) {
      if (typeof word === "string" && /[\u0900-\u097F]/.test(word)) return true;
    }
  }
  return false;
}

/**
 * Converts plain-text lyrics (LF, CRLF or CR separated) into unsynced whole-word
 * lines (`startMs: 0, endMs: 0`). Blank lines are dropped and splitting is
 * whitespace-only, so Devanagari/Indic conjuncts and matras stay intact.
 */
export function normalizePlainLyricsLines(text: string | null | undefined): LyricLine[] {
  if (typeof text !== "string") return [];
  const lines: LyricLine[] = [];
  for (const rawLine of text.split(/\r\n|\r|\n/)) {
    const words = rawLine.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;
    lines.push({ startMs: 0, endMs: 0, words });
  }
  return lines;
}

export interface WordSpan {
  readonly word: string;
  readonly startMs: number;
  readonly endMs: number;
}

/** Whole-word cursor fields (active_word / lit_words only — never per-character progress). */
export interface ActiveWordState {
  readonly active_word: number;
  readonly lit_words: number;
}

function filterWords(line: LyricLine | null | undefined): string[] {
  if (!line || !Array.isArray(line.words)) return [];
  const words: string[] = [];
  for (let i = 0; i < line.words.length; i++) {
    const word = line.words[i];
    if (typeof word === "string" && word.trim().length > 0) words.push(word);
  }
  return words;
}

/**
 * Splits a lyric line into whole-word timed spans (never character-sliced),
 * weighted by grapheme length and guaranteed monotonic with no overlaps.
 */
export function computeWordSpans(line: LyricLine | null | undefined, nextStartMs?: number): readonly WordSpan[] {
  const words = filterWords(line);
  if (words.length === 0 || !line) return [];

  const startMs = clampTimestampMs(line.startMs);
  const lineEndMs = clampTimestampMs(line.endMs);
  const nextMs = clampTimestampMs(nextStartMs);

  let endMs: number;
  if (lineEndMs > startMs) {
    endMs = lineEndMs;
  } else if (nextMs > startMs) {
    endMs = nextMs;
  } else {
    endMs = Math.min(MAX_TIMESTAMP_MS, startMs + words.length * 400);
  }

  const weights = words.map((word) => Math.max(1, graphemeLength(word)));
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  const duration = endMs - startMs;
  const boundaries: number[] = [startMs];
  let cumulative = 0;
  for (let i = 0; i < words.length; i++) {
    cumulative += weights[i];
    // Multiply by the fraction first so large durations cannot overflow.
    const raw = i === words.length - 1 ? endMs : startMs + duration * (cumulative / totalWeight);
    const previous = boundaries[i];
    boundaries.push(Math.max(previous, Math.min(raw, endMs)));
  }
  boundaries[boundaries.length - 1] = endMs;

  const spans: WordSpan[] = [];
  for (let i = 0; i < words.length; i++) {
    spans.push({ word: words[i], startMs: boundaries[i], endMs: boundaries[i + 1] });
  }
  return spans;
}

export function activeWordIndex(
  line: LyricLine | null | undefined,
  positionMs: number,
  nextStartMs?: number
): number {
  if (!line || typeof positionMs !== "number" || !Number.isFinite(positionMs)) return -1;
  const spans = computeWordSpans(line, nextStartMs);
  if (spans.length === 0) return -1;
  const lineStart = spans[0].startMs;
  if (positionMs < lineStart) return -1;
  const last = spans.length - 1;
  if (positionMs >= spans[last].endMs) return last;
  for (let i = 0; i < spans.length; i++) {
    if (positionMs >= spans[i].startMs && positionMs < spans[i].endMs) return i;
  }
  return last;
}

/**
 * Contract-shaped whole-word lyric cursor state: active_word (index, -1 before
 * the line starts) and lit_words (0..word count). Deliberately exposes no
 * per-character progress field because character slicing breaks Indic shaping.
 */
export function activeWordState(
  line: LyricLine | null | undefined,
  positionMs: number,
  nextStartMs?: number
): ActiveWordState {
  const active = activeWordIndex(line, positionMs, nextStartMs);
  if (active < 0) return { active_word: -1, lit_words: 0 };
  const total = filterWords(line).length;
  return { active_word: active, lit_words: Math.min(total, active + 1) };
}

export function safeSeekTargetMs(
  line: LyricLine | null | undefined,
  synced: boolean,
  durationMs?: number
): number | null {
  if (!synced || !line) return null;
  if (typeof line.startMs !== "number" || !Number.isFinite(line.startMs) || line.startMs < 0) return null;
  let target = Math.min(Math.round(line.startMs), MAX_TIMESTAMP_MS);
  if (target < 0) target = 0;
  if (typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs > 0) {
    const maxMs = Math.min(Math.floor(durationMs), MAX_TIMESTAMP_MS);
    if (target > maxMs) target = maxMs;
  }
  return target;
}

export type LocalLrcRaw = RawLyricsProviderResult | LyricsProviderResult;
export type FetchLocalLrcRaw = (
  params: FetchSyncedLyricsParams,
  track: Track
) => Promise<LocalLrcRaw> | LocalLrcRaw;

export interface CreateLyricsApiOptions {
  /**
   * Legacy primary provider (LRCLIB synced/plain + YTM browse fallback).
   * Evaluated at the lrclib_synced waterfall stage when fetchLrclibSyncedRaw is absent.
   */
  fetchSyncedRaw?: (
    params: FetchSyncedLyricsParams
  ) => Promise<LyricsProviderResult | null | undefined> | LyricsProviderResult | null | undefined;
  /** Secondary Better Lyrics fallback at the betterlyrics stage. */
  fetchBetterLyricsRaw?: (
    params: FetchSyncedLyricsParams
  ) => Promise<LyricsProviderResult | null | undefined> | LyricsProviderResult | null | undefined;
  /** Local .lrc sidecar loader (queried first when the track is local). */
  fetchLocalLrcRaw?: FetchLocalLrcRaw;
  /** LRCLIB synced lyrics provider (lrclib_synced stage). */
  fetchLrclibSyncedRaw?: (
    params: FetchSyncedLyricsParams
  ) => Promise<LyricsProviderResult | null | undefined> | LyricsProviderResult | null | undefined;
  /** YouTube Music / timedtext caption provider (ytm_timedtext stage). */
  fetchYtTimedTextRaw?: LyricsProviderFetch;
  /** Plain unsynced fallback provider (final plain stage). */
  fetchPlainRaw?: LyricsProviderFetch;
  /** Per-provider timeout cap in milliseconds. Defaults to 4000ms. */
  providerTimeoutMs?: number;
  /**
   * Install built-in cloud providers (LRCLIB, YTM timedtext, Better Lyrics,
   * plain) alongside any explicit callbacks. Defaults to true only when no
   * custom provider callback is supplied (keeps injected/test callers hermetic).
   */
  includeDefaultProviders?: boolean;
  /** Provide an existing cache, or pass false/null to disable caching. */
  cache?: LyricsLruCache | null | false;
  cacheOptions?: LyricsCacheOptions;
  now?: () => number;
  onProvider?: (info: {
    readonly provider: LyricsProviderId | "none";
    readonly cached: boolean;
    readonly cacheKey: string;
  }) => void;
}

export interface LyricsApiWithProvenance extends LyricsApi {
  fetchLyricsWithProvenance(track: Track, signal?: AbortSignal): Promise<LyricsWaterfallOutcome>;
  clearCache(): void;
}

export function createLyricsApi(options: CreateLyricsApiOptions = {}): LyricsApiWithProvenance {
  const customProviderProvided = Boolean(
    options.fetchLocalLrcRaw ||
      options.fetchSyncedRaw ||
      options.fetchLrclibSyncedRaw ||
      options.fetchYtTimedTextRaw ||
      options.fetchBetterLyricsRaw ||
      options.fetchPlainRaw
  );
  const includeDefaults = options.includeDefaultProviders ?? !customProviderProvided;
  const providers: Partial<Record<LyricsProviderId, LyricsProviderFetch>> = {};
  if (includeDefaults) {
    Object.assign(providers, createDefaultCloudProviders());
  }
  if (options.fetchLocalLrcRaw) {
    const fetchLocal = options.fetchLocalLrcRaw;
    providers.local_lrc = (params, context) =>
      fetchLocal(params, (context.track ?? ({} as Track)) as Track);
  }
  const lrclibProvider = options.fetchLrclibSyncedRaw ?? options.fetchSyncedRaw;
  if (lrclibProvider) providers.lrclib_synced = lrclibProvider;
  if (options.fetchYtTimedTextRaw) providers.ytm_timedtext = options.fetchYtTimedTextRaw;
  if (options.fetchBetterLyricsRaw) providers.betterlyrics = options.fetchBetterLyricsRaw;
  if (options.fetchPlainRaw) providers.plain = options.fetchPlainRaw;

  const cache: LyricsLruCache | null =
    options.cache === null || options.cache === false
      ? null
      : options.cache instanceof LyricsLruCache
        ? options.cache
        : new LyricsLruCache({
            ...options.cacheOptions,
            now: options.cacheOptions?.now ?? options.now,
          });

  const resolver = new LyricsResolver({
    providers,
    cache,
    providerTimeoutMs: options.providerTimeoutMs,
  });

  const emptyOutcome = (): LyricsWaterfallOutcome => ({
    result: createEmptyLyricsResult(),
    provider: "none",
    cached: false,
  });

  const fetchLyricsWithProvenance = async (
    track: Track,
    signal?: AbortSignal
  ): Promise<LyricsWaterfallOutcome> => {
    if (!track || typeof track !== "object") return emptyOutcome();
    const title = typeof track.title === "string" ? track.title.trim() : "";
    if (!title) return emptyOutcome();
    if (signal?.aborted) return emptyOutcome();

    const params: FetchSyncedLyricsParams = {
      videoId: typeof track.videoId === "string" ? track.videoId : undefined,
      title,
      artist: typeof track.artist === "string" ? track.artist : undefined,
      durationMs:
        typeof track.durationSec === "number" && Number.isFinite(track.durationSec) && track.durationSec > 0
          ? Math.min(MAX_TIMESTAMP_MS, Math.round(track.durationSec * 1000))
          : undefined,
      signal,
    };
    const cacheKey = buildLyricsCacheKey({
      videoId: params.videoId,
      title: params.title,
      artist: params.artist,
      durationMs: params.durationMs,
    });
    const outcome = await resolver.resolve({ params, cacheKey, track });
    if (signal?.aborted) return emptyOutcome();
    if (options.onProvider) {
      try {
        options.onProvider({ provider: outcome.provider, cached: outcome.cached, cacheKey });
      } catch {
        // Observer callbacks must never break lyrics resolution.
      }
    }
    return outcome;
  };

  return {
    async fetchLyrics(track, signal) {
      const outcome = await fetchLyricsWithProvenance(track, signal);
      return outcome.result;
    },
    fetchLyricsWithProvenance,
    clearCache() {
      cache?.clear();
    },
  };
}

export type {
  EnrichedLyricLine,
  LyricsSecondaryMode,
  TimedTranslationEntry,
} from "./lyrics_translit";
export {
  alignTranslationsByTimestamp,
  containsDevanagari,
  enrichLyricLines,
  getSecondaryLineText,
  transliterateDevanagariLine,
  transliterateDevanagariWord,
} from "./lyrics_translit";
export type {
  LyricQuoteCardOptions,
  LyricQuoteCardPayload,
  LyricsExportFormat,
  LyricsExportTrack,
  QuoteCardThemeTokens,
} from "./lyrics_export";
export {
  MAX_QUOTE_LINES,
  escapeXml,
  exportLyrics,
  formatLrcTimestampMs,
  formatLyricQuoteCard,
  formatLyricsLrc,
  formatLyricsPlain,
} from "./lyrics_export";
export {
  LYRICS_CACHE_MAX_ENTRIES,
  LYRICS_CACHE_NEGATIVE_TTL_MS,
  LYRICS_CACHE_POSITIVE_TTL_MS,
  LYRICS_PROVIDER_TIMEOUT_MS,
  LYRICS_WATERFALL_ORDER,
  buildLyricsCacheKey,
  normalizeTimedTextCues,
  parseLrcSidecar,
  parseTimedTextXml,
  parseTimedTextVtt,
} from "./lyrics_providers";
export type {
  LyricsCacheOptions,
  LyricsProviderFetch,
  LyricsProviderId,
  LyricsWaterfallOutcome,
} from "./lyrics_providers";

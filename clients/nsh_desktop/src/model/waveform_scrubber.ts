// Pure, deterministic pseudo-waveform and scrubber geometry helpers for Preet desktop.
// Zero "nsh" imports, zero raw color literals, zero network calls, zero input mutation.

export const DEFAULT_WAVEFORM_BARS = 64;
export const MIN_WAVEFORM_BARS = 1;
export const MAX_WAVEFORM_BARS = 512;
export const DEFAULT_WAVEFORM_MIN_HEIGHT = 0.14;
export const DEFAULT_WAVEFORM_MAX_HEIGHT = 1;

export interface WaveformOptions {
  /** Number of bars to generate, clamped to MIN_WAVEFORM_BARS..MAX_WAVEFORM_BARS. */
  readonly barCount?: number;
  /** Lowest bar height (0..1) after normalization. Default 0.14. */
  readonly minHeight?: number;
  /** Highest bar height (0..1) reached by the peak bar. Default 1. */
  readonly maxHeight?: number;
}

export interface ScrubberHit {
  /** Pointer position as a fraction of track width, clamped to 0..1. */
  readonly ratio: number;
  /** Seek target in milliseconds, rounded and clamped to 0..durationMs. */
  readonly positionMs: number;
  /** Bar index under the pointer for the given bar count, or -1 when invalid. */
  readonly barIndex: number;
}

function clampUnit(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

function clampBarCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_WAVEFORM_BARS;
  const rounded = Math.round(value);
  if (rounded < MIN_WAVEFORM_BARS) return MIN_WAVEFORM_BARS;
  if (rounded > MAX_WAVEFORM_BARS) return MAX_WAVEFORM_BARS;
  return rounded;
}

function hashString(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Deterministic PRNG (mulberry32); the same seed always yields the same stream. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Peak-normalizes non-negative bar heights so the tallest bar is 1.
 * Non-finite or negative inputs collapse to 0; an all-zero input stays all-zero.
 * Returns a new array and never mutates the input.
 */
export function normalizeWaveformPeaks(values: readonly number[]): number[] {
  if (!Array.isArray(values) || values.length === 0) return [];
  const clean = values.map((value) =>
    typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0,
  );
  let peak = 0;
  for (const value of clean) {
    if (value > peak) peak = value;
  }
  if (peak <= 0) return clean;
  return clean.map((value) => value / peak);
}

/**
 * Generates deterministic pseudo-waveform bars seeded by videoId.
 * Same videoId + options always produce identical bars; different videoIds
 * diverge. Output heights sit in [minHeight, maxHeight] with the peak bar at
 * maxHeight (peak-normalized).
 */
export function generateWaveformBars(videoId: string, options: WaveformOptions = {}): number[] {
  const opts = options !== null && typeof options === "object" ? options : {};
  const count = clampBarCount(opts.barCount);
  const low = clampUnit(opts.minHeight, DEFAULT_WAVEFORM_MIN_HEIGHT);
  const high = clampUnit(opts.maxHeight, DEFAULT_WAVEFORM_MAX_HEIGHT);
  const minHeight = Math.min(low, high);
  const maxHeight = Math.max(low, high);
  const seed = hashString(typeof videoId === "string" ? videoId : "");
  const random = mulberry32(seed ^ 0x9e3779b9);

  const raw: number[] = new Array(count);
  for (let i = 0; i < count; i++) {
    const jitter = random();
    // Gentle center-weighted arc keeps bars lively without a fake equalizer look.
    const position = count === 1 ? 0.5 : i / (count - 1);
    const arc = 0.55 + 0.45 * Math.sin(Math.PI * position);
    raw[i] = 0.12 + 0.88 * jitter * arc;
  }
  // One smoothing pass for a more organic, less noisy envelope.
  const smoothed: number[] = new Array(count);
  for (let i = 0; i < count; i++) {
    const prev = raw[Math.max(0, i - 1)];
    const next = raw[Math.min(count - 1, i + 1)];
    smoothed[i] = 0.5 * raw[i] + 0.25 * prev + 0.25 * next;
  }
  const normalized = normalizeWaveformPeaks(smoothed);
  const span = maxHeight - minHeight;
  return normalized.map((value) => minHeight + value * span);
}

/** Clamped pointer fraction across a scrubber track; invalid inputs yield 0. */
export function scrubberRatioAtX(x: unknown, width: unknown): number {
  if (typeof x !== "number" || !Number.isFinite(x)) return 0;
  if (typeof width !== "number" || !Number.isFinite(width) || width <= 0) return 0;
  const ratio = x / width;
  if (ratio <= 0) return 0;
  if (ratio >= 1) return 1;
  return ratio;
}

/** Clamped seek position in ms for a pointer x across a track of width. */
export function scrubberPositionMsAtX(x: unknown, width: unknown, durationMs: unknown): number {
  if (typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs <= 0) return 0;
  const ratio = scrubberRatioAtX(x, width);
  return Math.round(ratio * durationMs);
}

/** Bar index under pointer x for barCount bars, clamped to 0..barCount-1; -1 if invalid. */
export function scrubberBarIndexAtX(x: unknown, width: unknown, barCount: unknown): number {
  if (typeof width !== "number" || !Number.isFinite(width) || width <= 0) return -1;
  if (typeof barCount !== "number" || !Number.isFinite(barCount)) return -1;
  let count = Math.floor(barCount);
  if (count <= 0) return -1;
  if (count > MAX_WAVEFORM_BARS) count = MAX_WAVEFORM_BARS;
  const ratio = scrubberRatioAtX(x, width);
  const index = Math.floor(ratio * count);
  if (index < 0) return 0;
  if (index > count - 1) return count - 1;
  return index;
}

/** Combined scrubber hit test: ratio, seek position in ms, and bar index. */
export function hitTestScrubber(
  x: unknown,
  width: unknown,
  durationMs: unknown,
  barCount: unknown = DEFAULT_WAVEFORM_BARS,
): ScrubberHit {
  const ratio = scrubberRatioAtX(x, width);
  return {
    ratio,
    positionMs: scrubberPositionMsAtX(x, width, durationMs),
    barIndex: scrubberBarIndexAtX(x, width, barCount),
  };
}

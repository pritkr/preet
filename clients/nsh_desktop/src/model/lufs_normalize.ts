// Pure ReplayGain / LUFS loudness normalization gain calculator.
// Target -14 LUFS, peak-safe clamp against a true-peak ceiling (-1.0 dBTP by default,
// never above 0 dBTP), NaN-safe, zero side effects, zero input mutation, zero "nsh" imports.

export const DEFAULT_TARGET_LUFS = -14;
export const DEFAULT_PEAK_CEILING_DBTP = -1.0;
export const MAX_PEAK_CEILING_DBTP = 0;
export const SILENCE_LUFS = -70;
export const MIN_GAIN_DB = -24;
export const MAX_GAIN_DB = 24;

export interface LoudnessMeasurement {
  /** EBU R128 integrated loudness in LUFS. Non-finite or <= SILENCE_LUFS bypasses normalization. */
  readonly integratedLufs: number;
  /** Optional measured true peak in dBTP; missing/invalid assumes full scale (0 dBTP). */
  readonly truePeakDbtp?: number | null;
}

export interface NormalizationOptions {
  /** Target integrated loudness in LUFS. Default -14. */
  readonly targetLufs?: number;
  /** True-peak ceiling in dBTP. Default -1.0; clamped to <= 0 dBTP. */
  readonly peakCeilingDbtp?: number;
  /** Minimum gain in dB. Default -24. */
  readonly minGainDb?: number;
  /** Maximum gain in dB. Default +24. */
  readonly maxGainDb?: number;
}

export interface NormalizationGain {
  /** Applied gain in dB (0 when bypassed). */
  readonly gainDb: number;
  /** Applied linear voltage gain (1 when bypassed). */
  readonly gainLinear: number;
  /** Effective target LUFS used for this calculation. */
  readonly targetLufs: number;
  /** Effective peak ceiling in dBTP used for this calculation. */
  readonly peakCeilingDbtp: number;
  /** True when the gain was reduced to keep the true peak under the ceiling. */
  readonly limitedByPeak: boolean;
  /** True when the gain was clamped by the [minGainDb, maxGainDb] range. */
  readonly limitedByRange: boolean;
  /** True when the measurement was silent/unknown and normalization is bypassed. */
  readonly bypassed: boolean;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Converts a dB value to a linear voltage/magnitude ratio. Non-finite input yields 1. */
export function dbToLinear(db: number): number {
  if (!isFiniteNumber(db)) return 1;
  return Math.pow(10, db / 20);
}

/** Converts a linear magnitude ratio to dB. Non-finite or <= 0 yields -Infinity dB. */
export function linearToDb(linear: number): number {
  if (!isFiniteNumber(linear) || linear <= 0) return Number.NEGATIVE_INFINITY;
  return 20 * Math.log10(linear);
}

/** Neutral (0 dB) gain result, used as the safe fallback for invalid input. */
function neutralGain(targetLufs: number, peakCeilingDbtp: number): NormalizationGain {
  return {
    gainDb: 0,
    gainLinear: 1,
    targetLufs,
    peakCeilingDbtp,
    limitedByPeak: false,
    limitedByRange: false,
    bypassed: true,
  };
}

function resolveTargetLufs(targetLufs: number | undefined): number {
  return isFiniteNumber(targetLufs) ? targetLufs : DEFAULT_TARGET_LUFS;
}

function resolvePeakCeiling(ceiling: number | undefined): number {
  const requested = isFiniteNumber(ceiling) ? ceiling : DEFAULT_PEAK_CEILING_DBTP;
  return Math.min(requested, MAX_PEAK_CEILING_DBTP);
}

function resolveGainRange(options: NormalizationOptions | undefined): { min: number; max: number } {
  const minRaw = options?.minGainDb;
  const maxRaw = options?.maxGainDb;
  const min = clamp(
    isFiniteNumber(minRaw) ? minRaw : MIN_GAIN_DB,
    MIN_GAIN_DB,
    MAX_GAIN_DB,
  );
  const max = clamp(
    isFiniteNumber(maxRaw) ? maxRaw : MAX_GAIN_DB,
    MIN_GAIN_DB,
    MAX_GAIN_DB,
  );
  return min <= max ? { min, max } : { min: max, max: min };
}

/**
 * Computes the peak-safe normalization gain for a measured track.
 * Desired gain is targetLufs - integratedLufs; the gain is then reduced so that
 * truePeakDbtp + gainDb <= peakCeilingDbtp, and finally clamped to the gain range.
 * Missing/invalid true peak is treated as 0 dBTP (full scale) so the ceiling holds.
 * Silent or non-finite measurements bypass normalization with unity gain.
 */
export function computeNormalizationGain(
  measurement: LoudnessMeasurement | null | undefined,
  options?: NormalizationOptions,
): NormalizationGain {
  const targetLufs = resolveTargetLufs(options?.targetLufs);
  const peakCeilingDbtp = resolvePeakCeiling(options?.peakCeilingDbtp);
  const range = resolveGainRange(options);

  if (!measurement || !isFiniteNumber(measurement.integratedLufs)) {
    return neutralGain(targetLufs, peakCeilingDbtp);
  }
  if (measurement.integratedLufs <= SILENCE_LUFS) {
    return neutralGain(targetLufs, peakCeilingDbtp);
  }

  const desiredGainDb = targetLufs - measurement.integratedLufs;
  if (!isFiniteNumber(desiredGainDb)) return neutralGain(targetLufs, peakCeilingDbtp);

  const truePeakDbtp = isFiniteNumber(measurement.truePeakDbtp)
    ? measurement.truePeakDbtp
    : 0;
  const peakLimitedGainDb = peakCeilingDbtp - truePeakDbtp;
  const afterPeakDb = Math.min(desiredGainDb, peakLimitedGainDb);
  const limitedByPeak = afterPeakDb < desiredGainDb;

  const clampedGainDb = clamp(afterPeakDb, range.min, range.max);
  const limitedByRange = clampedGainDb !== afterPeakDb;

  const gainLinear = dbToLinear(clampedGainDb);
  return {
    gainDb: clampedGainDb,
    gainLinear: isFiniteNumber(gainLinear) ? gainLinear : 1,
    targetLufs,
    peakCeilingDbtp,
    limitedByPeak,
    limitedByRange,
    bypassed: false,
  };
}

/**
 * Computes normalization gain directly from a ReplayGain track gain tag (dB)
 * and optional ReplayGain peak ratio (linear, e.g. 0.9881). The peak ratio,
 * when valid, is converted to dBTP and clamped against the peak ceiling.
 */
export function computeReplayGainNormalization(
  replayGainDb: number,
  peakRatio?: number | null,
  options?: NormalizationOptions,
): NormalizationGain {
  const targetLufs = resolveTargetLufs(options?.targetLufs);
  const peakCeilingDbtp = resolvePeakCeiling(options?.peakCeilingDbtp);
  const range = resolveGainRange(options);

  if (!isFiniteNumber(replayGainDb)) {
    return neutralGain(targetLufs, peakCeilingDbtp);
  }

  const peakDbtp = isFiniteNumber(peakRatio) && peakRatio > 0 ? linearToDb(peakRatio) : 0;
  const peakLimitedGainDb = peakCeilingDbtp - peakDbtp;
  const afterPeakDb = Math.min(replayGainDb, peakLimitedGainDb);
  const limitedByPeak = afterPeakDb < replayGainDb;

  const clampedGainDb = clamp(afterPeakDb, range.min, range.max);
  const limitedByRange = clampedGainDb !== afterPeakDb;
  const gainLinear = dbToLinear(clampedGainDb);

  return {
    gainDb: clampedGainDb,
    gainLinear: isFiniteNumber(gainLinear) ? gainLinear : 1,
    targetLufs,
    peakCeilingDbtp,
    limitedByPeak,
    limitedByRange,
    bypassed: false,
  };
}

const DB_TAG_RE = /^([+-]?\d+(?:\.\d+)?)\s*dB$/i;

/** Parses a ReplayGain-style dB tag such as "-7.50 dB" or "+3.2 dB"; returns null when malformed. */
export function parseReplayGainDbTag(tag: string | null | undefined): number | null {
  if (typeof tag !== "string") return null;
  const match = tag.trim().replace(/\u2212/g, "-").match(DB_TAG_RE);
  if (!match) return null;
  const value = Number(match[1]);
  if (!Number.isFinite(value)) return null;
  // Normalize -0 to 0.
  return value === 0 ? 0 : value;
}

/** Parses a ReplayGain peak ratio tag (linear, > 0); returns null when malformed or non-positive. */
export function parseReplayGainPeakTag(tag: string | null | undefined): number | null {
  if (typeof tag !== "string") return null;
  const trimmed = tag.trim();
  if (trimmed.length === 0) return null;
  if (!/^\+?(?:\d+\.?\d*|\.\d+)$/.test(trimmed)) return null;
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value <= 0) return null;
  return value;
}

/** Formats a gain result as a short signed dB label, e.g. "-3.4 dB" or "+2.0 dB"; empty when bypassed. */
export function formatNormalizationGain(gain: NormalizationGain | null | undefined): string {
  if (!gain || gain.bypassed || !isFiniteNumber(gain.gainDb)) return "";
  const raw = gain.gainDb;
  const abs = Math.abs(raw);
  if (abs >= 1e15) {
    const sign = raw > 0 ? "+" : "-";
    return `${sign}${abs.toExponential(1)} dB`;
  }
  const rounded = Math.round(raw * 10) / 10;
  const normalized = rounded === 0 ? 0 : rounded;
  const sign = normalized > 0 ? "+" : "";
  return `${sign}${normalized.toFixed(1)} dB`;
}

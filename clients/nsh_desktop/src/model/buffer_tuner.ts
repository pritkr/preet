// Pure, deterministic adaptive prefetch/read-ahead buffer sizing for Preet desktop.
// Zero "nsh" imports, zero raw color literals, zero network calls, zero input mutation.

export type QualityTier = "low" | "normal" | "high";
export type NetworkClass = "offline" | "slow" | "moderate" | "fast" | "unknown";

export interface BufferTunerInput {
  /** Measured download throughput in kbps. Missing, non-finite or <= 0 means unknown. */
  readonly throughputKbps?: number | null;
  /** Stream quality tier. Unknown values fall back to "normal". */
  readonly quality?: QualityTier | string | null;
  /** True when the connection is metered; shrinks buffers and disables next-track prefetch. */
  readonly metered?: boolean;
  /** True when offline; disables all network prefetch and read-ahead. */
  readonly offline?: boolean;
}

export interface BufferPlan {
  readonly quality: QualityTier;
  readonly bitrateKbps: number;
  /** Sanitized measured throughput, or null when unknown. */
  readonly throughputKbps: number | null;
  readonly networkClass: NetworkClass;
  readonly metered: boolean;
  readonly offline: boolean;
  /** Seconds of audio to keep buffered ahead of the playhead. */
  readonly readAheadSeconds: number;
  /** Estimated bytes for readAheadSeconds at bitrateKbps. */
  readonly targetBufferBytes: number;
  /** Upcoming tracks worth the bandwidth to prefetch (0, 1 or 2). */
  readonly prefetchTrackCount: number;
  /** True only when network prefetching is sensible right now. */
  readonly canPrefetch: boolean;
}

export const DEFAULT_QUALITY_TIER: QualityTier = "normal";

export const QUALITY_BITRATE_KBPS: Readonly<Record<QualityTier, number>> = {
  low: 48,
  normal: 128,
  high: 256,
};

export const MIN_READ_AHEAD_SECONDS = 4;
export const MAX_READ_AHEAD_SECONDS = 30;

/** Throughput/bitrate ratio below this is "slow", below 3 is "moderate", at/above 3 is "fast". */
export const SLOW_RATIO_THRESHOLD = 1.5;
export const FAST_RATIO_THRESHOLD = 3;

const READ_AHEAD_SECONDS_BY_CLASS: Readonly<
  Record<Exclude<NetworkClass, "offline">, { readonly unmetered: number; readonly metered: number }>
> = {
  slow: { unmetered: 30, metered: 12 },
  unknown: { unmetered: 12, metered: 6 },
  moderate: { unmetered: 14, metered: 6 },
  fast: { unmetered: 8, metered: 4 },
};

/** Normalizes a quality tier; unknown/malformed inputs fall back to "normal". */
export function normalizeQualityTier(quality: unknown): QualityTier {
  return quality === "low" || quality === "normal" || quality === "high"
    ? quality
    : DEFAULT_QUALITY_TIER;
}

/** Bitrate in kbps for a quality tier (unknown tiers resolve to "normal"). */
export function qualityBitrateKbps(quality: unknown): number {
  return QUALITY_BITRATE_KBPS[normalizeQualityTier(quality)];
}

/** Positive finite throughput in kbps, or null when unknown. */
export function normalizeThroughputKbps(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  return value;
}

/** Classifies a network from throughput and stream bitrate; offline wins outright. */
export function classifyNetwork(
  throughputKbps: number | null,
  bitrateKbps: number,
  offline: boolean,
): NetworkClass {
  if (offline) return "offline";
  if (
    typeof throughputKbps !== "number" ||
    !Number.isFinite(throughputKbps) ||
    throughputKbps <= 0
  ) {
    return "unknown";
  }
  if (typeof bitrateKbps !== "number" || !Number.isFinite(bitrateKbps) || bitrateKbps <= 0) {
    return "unknown";
  }
  const ratio = throughputKbps / bitrateKbps;
  if (ratio < SLOW_RATIO_THRESHOLD) return "slow";
  if (ratio < FAST_RATIO_THRESHOLD) return "moderate";
  return "fast";
}

const PREFETCH_TRACKS_BY_CLASS: Readonly<Record<NetworkClass, { readonly unmetered: number; readonly metered: number }>> = {
  offline: { unmetered: 0, metered: 0 },
  slow: { unmetered: 0, metered: 0 },
  unknown: { unmetered: 1, metered: 0 },
  moderate: { unmetered: 1, metered: 0 },
  fast: { unmetered: 2, metered: 0 },
};

function readAheadSecondsFor(networkClass: NetworkClass, metered: boolean): number {
  if (networkClass === "offline") return 0;
  const row = READ_AHEAD_SECONDS_BY_CLASS[networkClass];
  const raw = metered ? row.metered : row.unmetered;
  if (raw < MIN_READ_AHEAD_SECONDS) return MIN_READ_AHEAD_SECONDS;
  if (raw > MAX_READ_AHEAD_SECONDS) return MAX_READ_AHEAD_SECONDS;
  return raw;
}

function bytesForSeconds(seconds: number, bitrateKbps: number): number {
  if (seconds <= 0 || bitrateKbps <= 0) return 0;
  return Math.ceil((seconds * bitrateKbps * 1000) / 8);
}

/**
 * Computes an adaptive read-ahead buffer plan from measured throughput, quality
 * tier, and metered/offline hints. Low throughput relative to the tier bitrate
 * deepens the buffer (seconds) to absorb stalls; metered links cap the buffer
 * and disable next-track prefetch; offline links disable prefetch entirely.
 * Pure and deterministic; malformed inputs are sanitized conservatively.
 */
export function tuneBuffer(input: BufferTunerInput | null | undefined): BufferPlan {
  const hints = input !== null && typeof input === "object" ? input : {};
  const quality = normalizeQualityTier(hints.quality);
  const bitrateKbps = QUALITY_BITRATE_KBPS[quality];
  const throughputKbps = normalizeThroughputKbps(hints.throughputKbps);
  const metered = hints.metered === true;
  const offline = hints.offline === true;

  const networkClass = classifyNetwork(throughputKbps, bitrateKbps, offline);
  const readAheadSeconds = readAheadSecondsFor(networkClass, metered);
  const targetBufferBytes = bytesForSeconds(readAheadSeconds, bitrateKbps);
  const prefetchRow = PREFETCH_TRACKS_BY_CLASS[networkClass];
  const prefetchTrackCount = metered || offline ? 0 : prefetchRow.unmetered;
  const canPrefetch = !offline && readAheadSeconds > 0;

  return {
    quality,
    bitrateKbps,
    throughputKbps,
    networkClass,
    metered,
    offline,
    readAheadSeconds,
    targetBufferBytes,
    prefetchTrackCount,
    canPrefetch,
  };
}

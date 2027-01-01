// Pure, deterministic offline storage quota breakdown, LRU eviction planner,
// and safe free-space warning thresholds for Preet desktop.
// Zero "nsh" imports, zero raw color literals, zero filesystem/network calls,
// zero input mutation.

export type StorageCategory = "audio" | "artwork" | "lyrics" | "temp_part";

export type StorageWarningLevel = "ok" | "warning" | "critical";

export type StorageWarningReason =
  | "quota_near_limit"
  | "quota_exceeded"
  | "low_free_space"
  | "critical_free_space"
  | "stale_temp_parts";

export type EvictionReason = "stale_part" | "lru";

export interface StorageEntry {
  readonly id: string;
  readonly category: StorageCategory;
  /** Size on disk in bytes. Negative, non-finite, or fractional values are sanitized. */
  readonly bytes: number;
  /** Last access timestamp in epoch milliseconds (used for LRU ordering). */
  readonly lastAccessedMs: number;
  /** Optional creation timestamp in epoch milliseconds (used for stale `.part` checks). */
  readonly createdMs?: number;
  /** Pinned entries are excluded from eviction unless explicitly allowed. */
  readonly pinned?: boolean;
  /** Active in-progress downloads (e.g. `.part` currently writing) are never evicted as stale. */
  readonly active?: boolean;
  /** Optional display label. */
  readonly label?: string;
}

export interface CategoryBreakdown {
  readonly bytes: number;
  readonly count: number;
  /** Fraction of total managed offline storage in [0, 1]. */
  readonly shareOfTotal: number;
  /** Fraction of quotaBytes in [0, ∞), or null when no quota is set. */
  readonly shareOfQuota: number | null;
}

export interface StorageThresholds {
  /** Quota usage ratio at/above which a warning is raised (default 0.85). */
  readonly quotaWarnRatio?: number;
  /** Quota usage ratio at/above which status becomes critical (default 0.95). */
  readonly quotaCriticalRatio?: number;
  /** Disk free space at/below which a warning is raised (default 1 GiB). */
  readonly freeSpaceWarnBytes?: number;
  /** Disk free space at/below which status becomes critical (default 256 MiB). */
  readonly freeSpaceCriticalBytes?: number;
  /** Age in ms after which an inactive `.part` file is considered stale (default 24 h). */
  readonly stalePartMaxAgeMs?: number;
}

export interface StorageWarning {
  readonly level: StorageWarningLevel;
  readonly reasons: readonly StorageWarningReason[];
  readonly message: string;
  readonly quotaRatio: number | null;
  readonly freeSpaceBytes: number | null;
  /** False when free space or quota is already critical. */
  readonly safeToDownload: boolean;
}

export interface StorageBreakdownInput extends StorageThresholds {
  readonly quotaBytes?: number | null;
  readonly freeSpaceBytes?: number | null;
  readonly nowMs?: number;
}

export interface StorageBreakdown {
  readonly totalBytes: number;
  readonly totalCount: number;
  readonly byCategory: Readonly<Record<StorageCategory, CategoryBreakdown>>;
  readonly stalePartBytes: number;
  readonly stalePartCount: number;
  readonly evictableBytes: number;
  readonly pinnedBytes: number;
  readonly quotaBytes: number | null;
  readonly freeSpaceBytes: number | null;
  readonly remainingQuotaBytes: number | null;
  readonly overQuotaBytes: number;
  /** Ratio totalBytes / quotaBytes, or null when no quota is set. */
  readonly quotaRatio: number | null;
  /** Percentage of quota used (0..100+ rounded to 1 decimal), or null when no quota is set. */
  readonly usedPercent: number | null;
  readonly stalePartMaxAgeMs: number;
  readonly warning: StorageWarning;
}

export interface EvictionPlanOptions extends StorageThresholds {
  /** Explicit bytes to reclaim. Combined with any quota/free-space deficit via max(). */
  readonly targetBytesToFree?: number;
  readonly quotaBytes?: number | null;
  readonly freeSpaceBytes?: number | null;
  /** Desired minimum free space after eviction (defaults to freeSpaceCriticalBytes when freeSpaceBytes is set). */
  readonly minFreeSpaceBytes?: number;
  readonly nowMs?: number;
  /** When true, pinned entries may be evicted after unpinned entries of higher priority. */
  readonly includePinned?: boolean;
  /** Categories that must never be evicted. */
  readonly protectedCategories?: readonly StorageCategory[];
  /** Eviction category order (default: temp_part, lyrics, artwork, audio). */
  readonly priorityOrder?: readonly StorageCategory[];
}

export interface EvictionCandidate {
  readonly id: string;
  readonly category: StorageCategory;
  readonly bytes: number;
  readonly lastAccessedMs: number;
  readonly reason: EvictionReason;
}

export interface EvictionPlan {
  readonly targetBytesToFree: number;
  readonly reclaimedBytes: number;
  readonly remainingDeficitBytes: number;
  readonly satisfied: boolean;
  readonly candidates: readonly EvictionCandidate[];
  readonly reclaimedByCategory: Readonly<Record<StorageCategory, number>>;
  readonly skippedPinnedCount: number;
  readonly skippedActivePartCount: number;
  readonly projectedTotalBytes: number;
  readonly projectedFreeSpaceBytes: number | null;
}

export interface SafetyCheckResult {
  readonly allowed: boolean;
  readonly projectedQuotaBytes: number | null;
  readonly projectedFreeSpaceBytes: number | null;
  readonly warning: StorageWarning;
}

export const STORAGE_CATEGORIES: readonly StorageCategory[] = [
  "audio",
  "artwork",
  "lyrics",
  "temp_part",
];

export const DEFAULT_EVICTION_PRIORITY: readonly StorageCategory[] = [
  "temp_part",
  "lyrics",
  "artwork",
  "audio",
];

const KIB = 1024;
const MIB = 1024 * KIB;
const GIB = 1024 * MIB;

export const DEFAULT_QUOTA_WARN_RATIO = 0.85;
export const DEFAULT_QUOTA_CRITICAL_RATIO = 0.95;
export const DEFAULT_FREE_SPACE_WARN_BYTES = 1 * GIB;
export const DEFAULT_FREE_SPACE_CRITICAL_BYTES = 256 * MIB;
export const DEFAULT_STALE_PART_MAX_AGE_MS = 24 * 60 * 60 * 1000;

function isStorageCategory(value: unknown): value is StorageCategory {
  return value === "audio" || value === "artwork" || value === "lyrics" || value === "temp_part";
}

function sanitizeBytes(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

function sanitizeOptionalBytes(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return Math.floor(value);
}

function sanitizeTimestamp(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.floor(value);
}

function sanitizeRatio(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

function resolveThresholds(input?: StorageThresholds) {
  const quotaWarnRatio = sanitizeRatio(input?.quotaWarnRatio, DEFAULT_QUOTA_WARN_RATIO);
  const rawCritical = sanitizeRatio(input?.quotaCriticalRatio, DEFAULT_QUOTA_CRITICAL_RATIO);
  const quotaCriticalRatio = Math.max(quotaWarnRatio, rawCritical);

  const freeSpaceCriticalBytes =
    sanitizeOptionalBytes(input?.freeSpaceCriticalBytes) ?? DEFAULT_FREE_SPACE_CRITICAL_BYTES;
  const rawWarnFree =
    sanitizeOptionalBytes(input?.freeSpaceWarnBytes) ?? DEFAULT_FREE_SPACE_WARN_BYTES;
  const freeSpaceWarnBytes = Math.max(freeSpaceCriticalBytes, rawWarnFree);

  const stalePartMaxAgeMs =
    typeof input?.stalePartMaxAgeMs === "number" &&
    Number.isFinite(input.stalePartMaxAgeMs) &&
    input.stalePartMaxAgeMs >= 0
      ? Math.floor(input.stalePartMaxAgeMs)
      : DEFAULT_STALE_PART_MAX_AGE_MS;

  return {
    quotaWarnRatio,
    quotaCriticalRatio,
    freeSpaceWarnBytes,
    freeSpaceCriticalBytes,
    stalePartMaxAgeMs,
  };
}

function zeroCategoryBytes(): Record<StorageCategory, number> {
  return {
    audio: 0,
    artwork: 0,
    lyrics: 0,
    temp_part: 0,
  };
}

/** Returns true when a filename or path ends with `.part` (case-insensitive). */
export function isPartFileName(name: string): boolean {
  return name.trim().toLowerCase().endsWith(".part");
}

/**
 * Returns true when an entry is an inactive `temp_part` older than or equal to
 * `stalePartMaxAgeMs` relative to `nowMs`.
 */
export function isStalePartEntry(
  entry: StorageEntry,
  nowMs: number,
  stalePartMaxAgeMs: number = DEFAULT_STALE_PART_MAX_AGE_MS,
): boolean {
  if (!entry || typeof entry !== "object") return false;
  if (entry.category !== "temp_part") return false;
  if (entry.active === true) return false;
  const referenceMs = sanitizeTimestamp(entry.createdMs ?? entry.lastAccessedMs);
  const currentMs = sanitizeTimestamp(nowMs);
  const maxAge =
    typeof stalePartMaxAgeMs === "number" &&
    Number.isFinite(stalePartMaxAgeMs) &&
    stalePartMaxAgeMs >= 0
      ? Math.floor(stalePartMaxAgeMs)
      : DEFAULT_STALE_PART_MAX_AGE_MS;
  return currentMs - referenceMs >= maxAge;
}

/** Formats a byte count using binary IEC units (B, KiB, MiB, GiB, TiB). */
export function formatStorageBytes(bytes: number): string {
  const safe = sanitizeBytes(bytes);
  if (safe < KIB) return `${safe} B`;
  const units = ["KiB", "MiB", "GiB", "TiB"] as const;
  let value = safe;
  let unitIndex = -1;
  while (value >= KIB && unitIndex < units.length - 1) {
    value /= KIB;
    unitIndex += 1;
  }
  return `${value.toFixed(1)} ${units[unitIndex]}`;
}

/**
 * Evaluates quota usage, free disk space, and stale `.part` presence against
 * safe warning/critical thresholds.
 */
export function evaluateStorageWarning(params: {
  readonly totalBytes: number;
  readonly quotaBytes?: number | null;
  readonly freeSpaceBytes?: number | null;
  readonly stalePartBytes?: number;
  readonly stalePartCount?: number;
} & StorageThresholds): StorageWarning {
  const source: {
    readonly totalBytes: number;
    readonly quotaBytes?: number | null;
    readonly freeSpaceBytes?: number | null;
    readonly stalePartBytes?: number;
    readonly stalePartCount?: number;
  } & StorageThresholds =
    params && typeof params === "object" ? params : { totalBytes: 0 };
  const thresholds = resolveThresholds(source);
  const totalBytes = sanitizeBytes(source.totalBytes);
  const quotaBytes = sanitizeOptionalBytes(source.quotaBytes);
  const freeSpaceBytes = sanitizeOptionalBytes(source.freeSpaceBytes);
  const stalePartBytes = sanitizeBytes(source.stalePartBytes);
  const stalePartCount = sanitizeBytes(source.stalePartCount);

  const reasons: StorageWarningReason[] = [];
  let level: StorageWarningLevel = "ok";

  const promote = (current: StorageWarningLevel, next: StorageWarningLevel): StorageWarningLevel => {
    if (next === "critical" || current === "critical") return "critical";
    if (next === "warning" || current === "warning") return "warning";
    return "ok";
  };

  let quotaRatio: number | null = null;
  if (quotaBytes !== null) {
    quotaRatio = quotaBytes === 0 ? (totalBytes > 0 ? Infinity : 0) : totalBytes / quotaBytes;
    if (totalBytes > quotaBytes) {
      reasons.push("quota_exceeded");
      level = promote(level, "critical");
    } else if (quotaRatio >= thresholds.quotaCriticalRatio) {
      reasons.push("quota_near_limit");
      level = promote(level, "critical");
    } else if (quotaRatio >= thresholds.quotaWarnRatio) {
      reasons.push("quota_near_limit");
      level = promote(level, "warning");
    }
  }

  if (freeSpaceBytes !== null) {
    if (freeSpaceBytes <= thresholds.freeSpaceCriticalBytes) {
      reasons.push("critical_free_space");
      level = promote(level, "critical");
    } else if (freeSpaceBytes <= thresholds.freeSpaceWarnBytes) {
      reasons.push("low_free_space");
      level = promote(level, "warning");
    }
  }

  if (stalePartCount > 0 && stalePartBytes > 0) {
    reasons.push("stale_temp_parts");
    level = promote(level, "warning");
  }

  const message = buildWarningMessage(level, reasons, freeSpaceBytes, stalePartBytes, stalePartCount);

  return {
    level,
    reasons,
    message,
    quotaRatio,
    freeSpaceBytes,
    safeToDownload: level !== "critical",
  };
}

function buildWarningMessage(
  level: StorageWarningLevel,
  reasons: readonly StorageWarningReason[],
  freeSpaceBytes: number | null,
  stalePartBytes: number,
  stalePartCount: number,
): string {
  if (level === "ok") return "Offline storage is within safe limits.";
  const parts: string[] = [];
  if (reasons.includes("critical_free_space") && freeSpaceBytes !== null) {
    parts.push(`Critical free disk space (${formatStorageBytes(freeSpaceBytes)} left).`);
  } else if (reasons.includes("low_free_space") && freeSpaceBytes !== null) {
    parts.push(`Low free disk space (${formatStorageBytes(freeSpaceBytes)} left).`);
  }
  if (reasons.includes("quota_exceeded")) {
    parts.push("Offline storage quota exceeded.");
  } else if (reasons.includes("quota_near_limit")) {
    parts.push("Offline storage is nearing its quota.");
  }
  if (reasons.includes("stale_temp_parts")) {
    parts.push(
      `${stalePartCount} stale temp .part ${stalePartCount === 1 ? "file" : "files"} (${formatStorageBytes(stalePartBytes)}) can be cleaned up.`,
    );
  }
  return parts.join(" ");
}

/**
 * Computes a full offline storage quota breakdown across audio downloads,
 * artwork cache, lyrics cache, and temp `.part` files.
 */
export function computeStorageBreakdown(
  entries: readonly StorageEntry[],
  input?: StorageBreakdownInput,
): StorageBreakdown {
  const thresholds = resolveThresholds(input);
  const quotaBytes = sanitizeOptionalBytes(input?.quotaBytes);
  const freeSpaceBytes = sanitizeOptionalBytes(input?.freeSpaceBytes);
  const nowMs = sanitizeTimestamp(input?.nowMs ?? 0);

  const rawBytes = zeroCategoryBytes();
  const rawCounts = zeroCategoryBytes();

  let totalBytes = 0;
  let totalCount = 0;
  let stalePartBytes = 0;
  let stalePartCount = 0;
  let evictableBytes = 0;
  let pinnedBytes = 0;

  const list = Array.isArray(entries) ? entries : [];
  for (const entry of list) {
    if (!entry || typeof entry !== "object" || !isStorageCategory(entry.category)) continue;
    const category = entry.category as StorageCategory;
    const bytes = sanitizeBytes(entry.bytes);
    rawBytes[category] += bytes;
    rawCounts[category] += 1;
    totalBytes += bytes;
    totalCount += 1;

    const stale = isStalePartEntry(entry, nowMs, thresholds.stalePartMaxAgeMs);
    if (stale) {
      stalePartBytes += bytes;
      stalePartCount += 1;
    }

    if (entry.pinned === true) {
      pinnedBytes += bytes;
    } else if (entry.category !== "temp_part" || entry.active !== true) {
      evictableBytes += bytes;
    }
  }

  const byCategory = {} as Record<StorageCategory, CategoryBreakdown>;
  for (const category of STORAGE_CATEGORIES) {
    const bytes = rawBytes[category];
    byCategory[category] = {
      bytes,
      count: rawCounts[category],
      shareOfTotal: totalBytes > 0 ? bytes / totalBytes : 0,
      shareOfQuota:
        quotaBytes === null ? null : quotaBytes === 0 ? (bytes > 0 ? Infinity : 0) : bytes / quotaBytes,
    };
  }

  const remainingQuotaBytes = quotaBytes === null ? null : Math.max(0, quotaBytes - totalBytes);
  const overQuotaBytes = quotaBytes === null ? 0 : Math.max(0, totalBytes - quotaBytes);
  const quotaRatio =
    quotaBytes === null ? null : quotaBytes === 0 ? (totalBytes > 0 ? Infinity : 0) : totalBytes / quotaBytes;
  const usedPercent =
    quotaRatio === null || !Number.isFinite(quotaRatio) ? null : Math.round(quotaRatio * 1000) / 10;

  const warning = evaluateStorageWarning({
    totalBytes,
    quotaBytes,
    freeSpaceBytes,
    stalePartBytes,
    stalePartCount,
    quotaWarnRatio: thresholds.quotaWarnRatio,
    quotaCriticalRatio: thresholds.quotaCriticalRatio,
    freeSpaceWarnBytes: thresholds.freeSpaceWarnBytes,
    freeSpaceCriticalBytes: thresholds.freeSpaceCriticalBytes,
    stalePartMaxAgeMs: thresholds.stalePartMaxAgeMs,
  });

  return {
    totalBytes,
    totalCount,
    byCategory,
    stalePartBytes,
    stalePartCount,
    evictableBytes,
    pinnedBytes,
    quotaBytes,
    freeSpaceBytes,
    remainingQuotaBytes,
    overQuotaBytes,
    quotaRatio,
    usedPercent,
    stalePartMaxAgeMs: thresholds.stalePartMaxAgeMs,
    warning,
  };
}

/**
 * Checks whether storing `additionalBytes` would keep both the offline quota
 * and disk free space above critical thresholds.
 */
export function canSafelyStoreBytes(
  params: {
    readonly currentTotalBytes: number;
    readonly additionalBytes: number;
    readonly quotaBytes?: number | null;
    readonly freeSpaceBytes?: number | null;
  } & StorageThresholds,
): SafetyCheckResult {
  const source: {
    readonly currentTotalBytes: number;
    readonly additionalBytes: number;
    readonly quotaBytes?: number | null;
    readonly freeSpaceBytes?: number | null;
  } & StorageThresholds =
    params && typeof params === "object"
      ? params
      : { currentTotalBytes: 0, additionalBytes: 0 };
  const currentTotalBytes = sanitizeBytes(source.currentTotalBytes);
  const additionalBytes = sanitizeBytes(source.additionalBytes);
  const quotaBytes = sanitizeOptionalBytes(source.quotaBytes);
  const freeSpaceBytes = sanitizeOptionalBytes(source.freeSpaceBytes);

  const projectedTotalBytes = currentTotalBytes + additionalBytes;
  const projectedFreeSpaceBytes =
    freeSpaceBytes === null ? null : Math.max(0, freeSpaceBytes - additionalBytes);
  const projectedQuotaBytes = quotaBytes === null ? null : projectedTotalBytes;

  const warning = evaluateStorageWarning({
    totalBytes: projectedTotalBytes,
    quotaBytes,
    freeSpaceBytes: projectedFreeSpaceBytes,
    quotaWarnRatio: source.quotaWarnRatio,
    quotaCriticalRatio: source.quotaCriticalRatio,
    freeSpaceWarnBytes: source.freeSpaceWarnBytes,
    freeSpaceCriticalBytes: source.freeSpaceCriticalBytes,
    stalePartMaxAgeMs: source.stalePartMaxAgeMs,
  });

  return {
    allowed: warning.safeToDownload,
    projectedQuotaBytes,
    projectedFreeSpaceBytes,
    warning,
  };
}

function compareIds(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Plans a deterministic LRU eviction pass to reclaim enough bytes to satisfy
 * `targetBytesToFree`, any quota overage, and any free-space floor deficit.
 *
 * Order:
 * 1. Eligible stale `temp_part` entries first (oldest first).
 * 2. Remaining eligible entries by `priorityOrder` (default: temp_part, lyrics,
 *    artwork, audio), unpinned before pinned, then strictly LRU (`lastAccessedMs`
 *    ascending), breaking ties by larger byte size first, then `id` ascending.
 *
 * Active `temp_part` files are never evicted. Pinned items are skipped unless
 * `includePinned` is true.
 */
export function planStorageEviction(
  entries: readonly StorageEntry[],
  options?: EvictionPlanOptions,
): EvictionPlan {
  const thresholds = resolveThresholds(options);
  const nowMs = sanitizeTimestamp(options?.nowMs ?? 0);
  const quotaBytes = sanitizeOptionalBytes(options?.quotaBytes);
  const freeSpaceBytes = sanitizeOptionalBytes(options?.freeSpaceBytes);
  const minFreeSpaceBytes =
    sanitizeOptionalBytes(options?.minFreeSpaceBytes) ?? thresholds.freeSpaceCriticalBytes;
  const includePinned = options?.includePinned === true;
  const protectedSet = new Set<StorageCategory>(options?.protectedCategories ?? []);
  const priorityList = options?.priorityOrder ?? DEFAULT_EVICTION_PRIORITY;

  const priorityRank = new Map<StorageCategory, number>();
  priorityList.forEach((cat, idx) => {
    if (!priorityRank.has(cat)) priorityRank.set(cat, idx);
  });
  for (const cat of STORAGE_CATEGORIES) {
    if (!priorityRank.has(cat)) priorityRank.set(cat, priorityRank.size);
  }

  let totalBytes = 0;
  let skippedPinnedCount = 0;
  let skippedActivePartCount = 0;

  interface EligibleItem {
    readonly entry: StorageEntry;
    readonly bytes: number;
    readonly lastAccessedMs: number;
    readonly stalePart: boolean;
    readonly pinned: boolean;
    readonly rank: number;
  }

  const eligible: EligibleItem[] = [];

  const list = Array.isArray(entries) ? entries : [];
  for (const entry of list) {
    if (!entry || typeof entry !== "object" || !isStorageCategory(entry.category)) continue;
    const bytes = sanitizeBytes(entry.bytes);
    totalBytes += bytes;

    if (entry.category === "temp_part" && entry.active === true) {
      skippedActivePartCount += 1;
      continue;
    }

    if (protectedSet.has(entry.category)) {
      continue;
    }

    const pinned = entry.pinned === true;
    if (pinned && !includePinned) {
      skippedPinnedCount += 1;
      continue;
    }

    const stalePart = isStalePartEntry(entry, nowMs, thresholds.stalePartMaxAgeMs);
    if (entry.category === "temp_part" && !stalePart) {
      // Inactive but not yet stale `.part` files are lower urgency than stale ones,
      // still eligible under pressure.
    }

    eligible.push({
      entry,
      bytes,
      lastAccessedMs: sanitizeTimestamp(entry.lastAccessedMs),
      stalePart,
      pinned,
      rank: priorityRank.get(entry.category) ?? STORAGE_CATEGORIES.length,
    });
  }

  const explicitTarget = sanitizeBytes(options?.targetBytesToFree);
  const quotaDeficit = quotaBytes === null ? 0 : Math.max(0, totalBytes - quotaBytes);
  const freeSpaceDeficit =
    freeSpaceBytes === null ? 0 : Math.max(0, minFreeSpaceBytes - freeSpaceBytes);
  const targetBytesToFree = Math.max(explicitTarget, quotaDeficit, freeSpaceDeficit);

  const reclaimedByCategory = zeroCategoryBytes();
  if (targetBytesToFree === 0) {
    return {
      targetBytesToFree: 0,
      reclaimedBytes: 0,
      remainingDeficitBytes: 0,
      satisfied: true,
      candidates: [],
      reclaimedByCategory,
      skippedPinnedCount,
      skippedActivePartCount,
      projectedTotalBytes: totalBytes,
      projectedFreeSpaceBytes: freeSpaceBytes,
    };
  }

  eligible.sort((a, b) => {
    // Unpinned entries always precede pinned entries (when includePinned is true).
    if (a.pinned !== b.pinned) return a.pinned ? 1 : -1;
    // Stale temp .part files are reclaimed first.
    if (a.stalePart !== b.stalePart) return a.stalePart ? -1 : 1;
    // Category priority order.
    if (a.rank !== b.rank) return a.rank - b.rank;
    // Strict LRU: oldest lastAccessedMs first.
    if (a.lastAccessedMs !== b.lastAccessedMs) return a.lastAccessedMs - b.lastAccessedMs;
    // Deterministic tie-breakers: larger bytes first, then id ascending.
    if (a.bytes !== b.bytes) return b.bytes - a.bytes;
    return compareIds(a.entry.id, b.entry.id);
  });

  const candidates: EvictionCandidate[] = [];
  let reclaimedBytes = 0;

  for (const item of eligible) {
    if (reclaimedBytes >= targetBytesToFree) break;
    candidates.push({
      id: item.entry.id,
      category: item.entry.category,
      bytes: item.bytes,
      lastAccessedMs: item.lastAccessedMs,
      reason: item.stalePart ? "stale_part" : "lru",
    });
    reclaimedBytes += item.bytes;
    reclaimedByCategory[item.entry.category] += item.bytes;
  }

  const remainingDeficitBytes = Math.max(0, targetBytesToFree - reclaimedBytes);
  const projectedTotalBytes = Math.max(0, totalBytes - reclaimedBytes);
  const projectedFreeSpaceBytes =
    freeSpaceBytes === null ? null : freeSpaceBytes + reclaimedBytes;

  return {
    targetBytesToFree,
    reclaimedBytes,
    remainingDeficitBytes,
    satisfied: remainingDeficitBytes === 0,
    candidates,
    reclaimedByCategory,
    skippedPinnedCount,
    skippedActivePartCount,
    projectedTotalBytes,
    projectedFreeSpaceBytes,
  };
}

/**
 * Formats a used-quota percentage with one decimal place, or an em dash when
 * the percentage is unknown (no quota set / non-finite input).
 */
export function formatStoragePercent(percent: number | null | undefined): string {
  if (typeof percent !== "number" || !Number.isFinite(percent)) return "\u2014";
  const clamped = Math.max(0, Math.min(999.9, percent));
  return clamped.toFixed(1) + "%";
}
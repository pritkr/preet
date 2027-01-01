// Pure offline download queue state machine for Preet's NSH desktop client.
// Zero "nsh" imports, zero "node:*" imports, zero raw color literals, zero side effects, zero input mutation.

export type OfflineNetworkType = "wifi" | "cellular" | "ethernet" | "offline" | "unknown";

export type OfflineQueueItemStatus =
  | "queued"
  | "downloading"
  | "paused"
  | "waiting_retry"
  | "completed"
  | "failed"
  | "canceled";

export type OfflineQueueBlockReason = "none" | "paused" | "offline" | "wifi_required";

export interface OfflineRetryPolicy {
  readonly baseDelayMs: number;
  readonly factor: number;
  readonly maxDelayMs: number;
  readonly maxRetries: number;
  readonly jitterRatio: number;
}

export interface OfflineQueueItem {
  readonly id: string;
  readonly trackId: string;
  readonly title: string;
  readonly artist?: string;
  readonly status: OfflineQueueItemStatus;
  readonly bytesDownloaded: number;
  readonly totalBytes: number;
  readonly speedBytesPerSec: number;
  readonly attempt: number;
  readonly maxRetries: number;
  readonly nextRetryAtMs: number | null;
  readonly lastError: string | null;
  readonly addedAtMs: number;
  readonly updatedAtMs: number;
  readonly completedAtMs: number | null;
}

export interface OfflineQueueItemInput {
  readonly id: string;
  readonly trackId: string;
  readonly title: string;
  readonly artist?: string;
  readonly totalBytes?: number;
  readonly maxRetries?: number;
}

export interface OfflineQueueState {
  readonly items: readonly OfflineQueueItem[];
  readonly wifiOnly: boolean;
  readonly network: OfflineNetworkType;
  readonly pausedAll: boolean;
  readonly maxConcurrent: number;
  readonly retryPolicy: OfflineRetryPolicy;
}

export interface OfflineQueueOptions {
  readonly wifiOnly?: boolean;
  readonly network?: OfflineNetworkType;
  readonly pausedAll?: boolean;
  readonly maxConcurrent?: number;
  readonly retryPolicy?: Partial<OfflineRetryPolicy>;
}

export interface OfflineQueueProgress {
  readonly totalItems: number;
  readonly completedItems: number;
  readonly downloadingItems: number;
  readonly queuedItems: number;
  readonly pausedItems: number;
  readonly waitingRetryItems: number;
  readonly failedItems: number;
  readonly totalBytes: number;
  readonly downloadedBytes: number;
  readonly remainingBytes: number;
  readonly percent: number;
  readonly speedBytesPerSec: number;
  readonly etaMs: number | null;
  readonly blockReason: OfflineQueueBlockReason;
  readonly isActive: boolean;
  readonly isDone: boolean;
}

export const DEFAULT_OFFLINE_RETRY_POLICY: OfflineRetryPolicy = {
  baseDelayMs: 1_000,
  factor: 2,
  maxDelayMs: 60_000,
  maxRetries: 5,
  jitterRatio: 0,
};

export const DEFAULT_MAX_CONCURRENT_DOWNLOADS = 2;

function sanitizeNonNegative(value: unknown, fallback = 0): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return fallback;
  return value;
}

function sanitizeNowMs(nowMs: number): number {
  return typeof nowMs === "number" && Number.isFinite(nowMs) ? nowMs : 0;
}

function sanitizeMaxConcurrent(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_MAX_CONCURRENT_DOWNLOADS;
  return Math.max(1, Math.floor(value));
}

function normalizeRetryPolicy(partial?: Partial<OfflineRetryPolicy>): OfflineRetryPolicy {
  const baseDelayMs = Math.max(1, Math.floor(sanitizeNonNegative(partial?.baseDelayMs, DEFAULT_OFFLINE_RETRY_POLICY.baseDelayMs)));
  const factor =
    typeof partial?.factor === "number" && Number.isFinite(partial.factor) && partial.factor >= 1
      ? partial.factor
      : DEFAULT_OFFLINE_RETRY_POLICY.factor;
  const maxDelayMs = Math.max(
    baseDelayMs,
    Math.floor(sanitizeNonNegative(partial?.maxDelayMs, DEFAULT_OFFLINE_RETRY_POLICY.maxDelayMs)),
  );
  const maxRetries = Math.floor(sanitizeNonNegative(partial?.maxRetries, DEFAULT_OFFLINE_RETRY_POLICY.maxRetries));
  const rawJitter =
    typeof partial?.jitterRatio === "number" && Number.isFinite(partial.jitterRatio)
      ? partial.jitterRatio
      : DEFAULT_OFFLINE_RETRY_POLICY.jitterRatio;
  const jitterRatio = Math.min(1, Math.max(0, rawJitter));
  return { baseDelayMs, factor, maxDelayMs, maxRetries, jitterRatio };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function withItems(state: OfflineQueueState, items: readonly OfflineQueueItem[]): OfflineQueueState {
  return { ...state, items };
}

/** Creates a fresh offline queue state with safe defaults. */
export function createOfflineQueueState(options?: OfflineQueueOptions): OfflineQueueState {
  return {
    items: [],
    wifiOnly: options?.wifiOnly ?? true,
    network: options?.network ?? "wifi",
    pausedAll: options?.pausedAll ?? false,
    maxConcurrent: sanitizeMaxConcurrent(options?.maxConcurrent),
    retryPolicy: normalizeRetryPolicy(options?.retryPolicy),
  };
}

/** Returns true when downloads are permitted on the current network under the Wi-Fi-only policy. */
export function isNetworkAllowed(network: OfflineNetworkType, wifiOnly: boolean): boolean {
  if (network === "offline") return false;
  if (!wifiOnly) return true;
  return network === "wifi" || network === "ethernet";
}

/** Reason why the queue cannot currently start or continue downloads. */
export function getQueueBlockReason(state: OfflineQueueState): OfflineQueueBlockReason {
  if (state.pausedAll) return "paused";
  if (state.network === "offline") return "offline";
  if (state.wifiOnly && state.network !== "wifi" && state.network !== "ethernet") return "wifi_required";
  return "none";
}

/**
 * Exponential retry backoff in ms for a 1-based failed attempt number.
 * Uses optional `randomValue` in [0, 1] for deterministic jitter when `jitterRatio > 0`.
 */
export function computeRetryBackoffMs(
  attempt: number,
  policy?: Partial<OfflineRetryPolicy>,
  randomValue?: number,
): number {
  const normalized = normalizeRetryPolicy(policy);
  if (typeof attempt !== "number" || !Number.isFinite(attempt) || attempt <= 0) return 0;
  const exponent = Math.max(0, Math.floor(attempt) - 1);
  const rawDelay = normalized.baseDelayMs * Math.pow(normalized.factor, exponent);
  const capped = Number.isFinite(rawDelay) ? Math.min(normalized.maxDelayMs, rawDelay) : normalized.maxDelayMs;

  if (normalized.jitterRatio <= 0 || typeof randomValue !== "number" || !Number.isFinite(randomValue)) {
    return Math.round(capped);
  }
  const u = clamp(randomValue, 0, 1);
  const multiplier = 1 + (u * 2 - 1) * normalized.jitterRatio;
  return Math.round(clamp(capped * multiplier, 0, normalized.maxDelayMs));
}

/** Schedules queued items up to `maxConcurrent`, or suspends active items if policy blocks downloads. */
export function scheduleOfflineQueue(state: OfflineQueueState, nowMs: number): OfflineQueueState {
  const now = sanitizeNowMs(nowMs);
  const blocked = getQueueBlockReason(state) !== "none";

  if (blocked) {
    let changed = false;
    const nextItems = state.items.map((item) => {
      if (item.status !== "downloading") return item;
      changed = true;
      return {
        ...item,
        status: state.pausedAll ? ("paused" as const) : ("queued" as const),
        speedBytesPerSec: 0,
        updatedAtMs: now,
      };
    });
    return changed ? withItems(state, nextItems) : state;
  }

  let activeCount = 0;
  for (const item of state.items) {
    if (item.status === "downloading") {
      activeCount += 1;
      if (activeCount >= state.maxConcurrent) return state;
    }
  }

  if (activeCount >= state.maxConcurrent) return state;

  let changed = false;
  const nextItems = state.items.map((item) => {
    if (item.status !== "queued" || activeCount >= state.maxConcurrent) return item;
    activeCount += 1;
    changed = true;
    return {
      ...item,
      status: "downloading" as const,
      nextRetryAtMs: null,
      updatedAtMs: now,
    };
  });
  return changed ? withItems(state, nextItems) : state;
}

/** Enqueues a track download if neither `id` nor `trackId` is already present as a live/completed item. */
export function enqueueOfflineItem(
  state: OfflineQueueState,
  input: OfflineQueueItemInput,
  nowMs: number,
): OfflineQueueState {
  if (!input || typeof input !== "object") return state;
  const id = typeof input.id === "string" ? input.id.trim() : "";
  const trackId = typeof input.trackId === "string" ? input.trackId.trim() : "";
  if (id.length === 0 || trackId.length === 0) return state;

  const duplicate = state.items.some(
    (item) =>
      item.status !== "canceled" && (item.id === id || item.trackId === trackId),
  );
  if (duplicate) return state;

  const now = sanitizeNowMs(nowMs);
  const title = typeof input.title === "string" && input.title.trim().length > 0 ? input.title.trim() : trackId;
  const artist =
    typeof input.artist === "string" && input.artist.trim().length > 0 ? input.artist.trim() : undefined;
  const maxRetries =
    input.maxRetries !== undefined
      ? Math.floor(sanitizeNonNegative(input.maxRetries, state.retryPolicy.maxRetries))
      : state.retryPolicy.maxRetries;

  const item: OfflineQueueItem = {
    id,
    trackId,
    title,
    ...(artist !== undefined ? { artist } : {}),
    status: "queued",
    bytesDownloaded: 0,
    totalBytes: Math.floor(sanitizeNonNegative(input.totalBytes, 0)),
    speedBytesPerSec: 0,
    attempt: 0,
    maxRetries,
    nextRetryAtMs: null,
    lastError: null,
    addedAtMs: now,
    updatedAtMs: now,
    completedAtMs: null,
  };

  return scheduleOfflineQueue(withItems(state, [...state.items, item]), now);
}

/** Removes an item from the queue by id and promotes queued items if a slot frees up. */
export function removeOfflineItem(state: OfflineQueueState, id: string, nowMs: number): OfflineQueueState {
  const nextItems = state.items.filter((item) => item.id !== id);
  if (nextItems.length === state.items.length) return state;
  return scheduleOfflineQueue(withItems(state, nextItems), nowMs);
}

/** Marks an item as canceled and schedules the next eligible item. */
export function cancelOfflineItem(state: OfflineQueueState, id: string, nowMs: number): OfflineQueueState {
  const now = sanitizeNowMs(nowMs);
  let changed = false;
  const nextItems = state.items.map((item) => {
    if (item.id !== id || item.status === "completed" || item.status === "canceled") return item;
    changed = true;
    return {
      ...item,
      status: "canceled" as const,
      speedBytesPerSec: 0,
      nextRetryAtMs: null,
      updatedAtMs: now,
    };
  });
  return changed ? scheduleOfflineQueue(withItems(state, nextItems), now) : state;
}

/** Pauses an individual item and frees its concurrency slot. */
export function pauseOfflineItem(state: OfflineQueueState, id: string, nowMs: number): OfflineQueueState {
  const now = sanitizeNowMs(nowMs);
  let changed = false;
  const nextItems = state.items.map((item) => {
    if (item.id !== id) return item;
    if (item.status !== "queued" && item.status !== "downloading" && item.status !== "waiting_retry") {
      return item;
    }
    changed = true;
    return {
      ...item,
      status: "paused" as const,
      speedBytesPerSec: 0,
      nextRetryAtMs: null,
      updatedAtMs: now,
    };
  });
  return changed ? scheduleOfflineQueue(withItems(state, nextItems), now) : state;
}

/** Resumes a paused item (or retries a failed item from attempt 0) and schedules if permitted. */
export function resumeOfflineItem(state: OfflineQueueState, id: string, nowMs: number): OfflineQueueState {
  const now = sanitizeNowMs(nowMs);
  let changed = false;
  const nextItems = state.items.map((item) => {
    if (item.id !== id) return item;
    if (item.status === "paused") {
      changed = true;
      return {
        ...item,
        status: "queued" as const,
        nextRetryAtMs: null,
        updatedAtMs: now,
      };
    }
    if (item.status === "failed") {
      changed = true;
      return {
        ...item,
        status: "queued" as const,
        attempt: 0,
        lastError: null,
        nextRetryAtMs: null,
        updatedAtMs: now,
      };
    }
    return item;
  });
  return changed ? scheduleOfflineQueue(withItems(state, nextItems), now) : state;
}

/** Globally pauses all active/queued/waiting_retry downloads. */
export function pauseAllDownloads(state: OfflineQueueState, nowMs: number): OfflineQueueState {
  const now = sanitizeNowMs(nowMs);
  const nextItems = state.items.map((item) => {
    if (item.status !== "downloading" && item.status !== "queued" && item.status !== "waiting_retry") {
      return item;
    }
    return {
      ...item,
      status: "paused" as const,
      speedBytesPerSec: 0,
      nextRetryAtMs: null,
      updatedAtMs: now,
    };
  });
  return { ...state, pausedAll: true, items: nextItems };
}

/** Globally resumes paused downloads and schedules up to `maxConcurrent` if network permits. */
export function resumeAllDownloads(state: OfflineQueueState, nowMs: number): OfflineQueueState {
  const now = sanitizeNowMs(nowMs);
  const nextItems = state.items.map((item) => {
    if (item.status !== "paused") return item;
    return {
      ...item,
      status: "queued" as const,
      nextRetryAtMs: null,
      updatedAtMs: now,
    };
  });
  return scheduleOfflineQueue({ ...state, pausedAll: false, items: nextItems }, now);
}

/** Updates the Wi-Fi-only policy and immediately re-evaluates active downloads. */
export function setWifiOnlyPolicy(state: OfflineQueueState, wifiOnly: boolean, nowMs: number): OfflineQueueState {
  const next = Boolean(wifiOnly);
  if (state.wifiOnly === next) return state;
  return scheduleOfflineQueue({ ...state, wifiOnly: next }, nowMs);
}

/** Updates the current network type and immediately re-evaluates active downloads. */
export function setNetworkType(
  state: OfflineQueueState,
  network: OfflineNetworkType,
  nowMs: number,
): OfflineQueueState {
  if (state.network === network) return state;
  return scheduleOfflineQueue({ ...state, network }, nowMs);
}

/** Updates byte progress and transfer speed for an item without mutating state. */
export function updateOfflineItemProgress(
  state: OfflineQueueState,
  id: string,
  bytesDownloaded: number,
  options?: { readonly totalBytes?: number; readonly speedBytesPerSec?: number; readonly nowMs?: number },
): OfflineQueueState {
  const now = options?.nowMs !== undefined ? sanitizeNowMs(options.nowMs) : undefined;
  let changed = false;
  const nextItems = state.items.map((item) => {
    if (item.id !== id || item.status === "completed" || item.status === "canceled") return item;
    const totalBytes =
      options?.totalBytes !== undefined
        ? Math.floor(sanitizeNonNegative(options.totalBytes, item.totalBytes))
        : item.totalBytes;
    const rawBytes = Math.floor(sanitizeNonNegative(bytesDownloaded, item.bytesDownloaded));
    const clampedBytes = totalBytes > 0 ? Math.min(totalBytes, rawBytes) : rawBytes;
    const speedBytesPerSec =
      options?.speedBytesPerSec !== undefined
        ? sanitizeNonNegative(options.speedBytesPerSec, item.speedBytesPerSec)
        : item.speedBytesPerSec;

    if (
      clampedBytes === item.bytesDownloaded &&
      totalBytes === item.totalBytes &&
      speedBytesPerSec === item.speedBytesPerSec &&
      (now === undefined || now === item.updatedAtMs)
    ) {
      return item;
    }

    changed = true;
    return {
      ...item,
      bytesDownloaded: clampedBytes,
      totalBytes,
      speedBytesPerSec,
      updatedAtMs: now ?? item.updatedAtMs,
    };
  });
  return changed ? withItems(state, nextItems) : state;
}

/** Marks an item completed and schedules the next queued item. */
export function markOfflineItemCompleted(state: OfflineQueueState, id: string, nowMs: number): OfflineQueueState {
  const now = sanitizeNowMs(nowMs);
  let changed = false;
  const nextItems = state.items.map((item) => {
    if (item.id !== id || item.status === "completed" || item.status === "canceled") return item;
    changed = true;
    const finalBytes = Math.max(item.bytesDownloaded, item.totalBytes);
    return {
      ...item,
      status: "completed" as const,
      bytesDownloaded: finalBytes,
      totalBytes: finalBytes,
      speedBytesPerSec: 0,
      nextRetryAtMs: null,
      lastError: null,
      updatedAtMs: now,
      completedAtMs: now,
    };
  });
  return changed ? scheduleOfflineQueue(withItems(state, nextItems), now) : state;
}

/**
 * Records a download failure. Schedules exponential backoff retry when attempts remain,
 * otherwise transitions to terminal `"failed"`.
 */
export function markOfflineItemFailed(
  state: OfflineQueueState,
  id: string,
  error: string,
  nowMs: number,
  randomValue?: number,
): OfflineQueueState {
  const now = sanitizeNowMs(nowMs);
  const message = typeof error === "string" && error.trim().length > 0 ? error.trim() : "Download failed";
  let changed = false;
  const nextItems = state.items.map((item) => {
    if (item.id !== id || item.status === "completed" || item.status === "canceled") return item;
    changed = true;
    const nextAttempt = item.attempt + 1;
    if (nextAttempt <= item.maxRetries) {
      const delayMs = computeRetryBackoffMs(nextAttempt, state.retryPolicy, randomValue);
      const rawNextRetryAtMs = now + delayMs;
      const nextRetryAtMs = Number.isFinite(rawNextRetryAtMs)
        ? Math.min(Number.MAX_SAFE_INTEGER, rawNextRetryAtMs)
        : Number.MAX_SAFE_INTEGER;
      return {
        ...item,
        status: "waiting_retry" as const,
        attempt: nextAttempt,
        speedBytesPerSec: 0,
        lastError: message,
        nextRetryAtMs,
        updatedAtMs: now,
      };
    }
    return {
      ...item,
      status: "failed" as const,
      attempt: nextAttempt,
      speedBytesPerSec: 0,
      lastError: message,
      nextRetryAtMs: null,
      updatedAtMs: now,
    };
  });
  return changed ? scheduleOfflineQueue(withItems(state, nextItems), now) : state;
}

/** Promotes retry-eligible items whose backoff timer elapsed and schedules open slots. */
export function tickOfflineQueue(state: OfflineQueueState, nowMs: number): OfflineQueueState {
  const now = sanitizeNowMs(nowMs);
  let changed = false;
  const nextItems = state.items.map((item) => {
    if (item.status !== "waiting_retry") return item;
    if (item.nextRetryAtMs === null || now < item.nextRetryAtMs) return item;
    changed = true;
    return {
      ...item,
      status: "queued" as const,
      nextRetryAtMs: null,
      updatedAtMs: now,
    };
  });
  return scheduleOfflineQueue(changed ? withItems(state, nextItems) : state, now);
}

/** Removes completed and canceled items from the queue. */
export function clearFinishedItems(state: OfflineQueueState): OfflineQueueState {
  const nextItems = state.items.filter((item) => item.status !== "completed" && item.status !== "canceled");
  return nextItems.length === state.items.length ? state : withItems(state, nextItems);
}

/** Per-item download progress percentage clamped to [0, 100]. */
export function calculateItemProgressPercent(item: OfflineQueueItem): number {
  if (item.status === "completed") return 100;
  if (item.totalBytes <= 0) return 0;
  return clamp((sanitizeNonNegative(item.bytesDownloaded) / item.totalBytes) * 100, 0, 100);
}

/** Estimated time remaining in ms, or null when speed is unknown/zero. */
export function calculateEtaMs(remainingBytes: number, speedBytesPerSec: number): number | null {
  const remaining = sanitizeNonNegative(remainingBytes, 0);
  if (remaining <= 0) return 0;
  if (typeof speedBytesPerSec !== "number" || !Number.isFinite(speedBytesPerSec) || speedBytesPerSec <= 0) {
    return null;
  }
  return Math.ceil((remaining / speedBytesPerSec) * 1000);
}

/**
 * Formats an ETA duration as m:ss (or h:mm:ss past an hour), matching Preet's timer formatting.
 * Returns empty string when ETA is null/unknown.
 */
export function formatEta(etaMs: number | null): string {
  if (etaMs === null || typeof etaMs !== "number" || !Number.isFinite(etaMs)) return "";
  if (etaMs <= 0) return "0:00";
  const wholeMs = Math.floor(etaMs);
  const extra = wholeMs % 1000 > 0 ? 1 : 0;
  const totalSeconds = Math.floor(wholeMs / 1000) + extra;
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const secondsLabel = seconds < 10 ? `0${seconds}` : `${seconds}`;
  if (hours > 0) {
    const minutesLabel = minutes < 10 ? `0${minutes}` : `${minutes}`;
    return `${hours}:${minutesLabel}:${secondsLabel}`;
  }
  return `${minutes}:${secondsLabel}`;
}

/** Computes aggregate queue counts, byte totals, progress percentage [0..100], speed, and ETA. */
export function computeOfflineQueueProgress(
  state: OfflineQueueState,
  overrideSpeedBytesPerSec?: number,
): OfflineQueueProgress {
  let totalItems = 0;
  let completedItems = 0;
  let downloadingItems = 0;
  let queuedItems = 0;
  let pausedItems = 0;
  let waitingRetryItems = 0;
  let failedItems = 0;
  let totalBytes = 0;
  let downloadedBytes = 0;
  let activeSpeedBytesPerSec = 0;

  for (const item of state.items) {
    if (item.status === "canceled") continue;
    totalItems += 1;

    switch (item.status) {
      case "completed":
        completedItems += 1;
        break;
      case "downloading":
        downloadingItems += 1;
        activeSpeedBytesPerSec += sanitizeNonNegative(item.speedBytesPerSec, 0);
        break;
      case "queued":
        queuedItems += 1;
        break;
      case "paused":
        pausedItems += 1;
        break;
      case "waiting_retry":
        waitingRetryItems += 1;
        break;
      case "failed":
        failedItems += 1;
        break;
    }

    const itemTotal = sanitizeNonNegative(item.totalBytes, 0);
    if (item.status === "completed") {
      const doneBytes = Math.max(itemTotal, sanitizeNonNegative(item.bytesDownloaded, 0));
      totalBytes += doneBytes;
      downloadedBytes += doneBytes;
    } else if (itemTotal > 0) {
      totalBytes += itemTotal;
      downloadedBytes += Math.min(itemTotal, sanitizeNonNegative(item.bytesDownloaded, 0));
    } else {
      downloadedBytes += sanitizeNonNegative(item.bytesDownloaded, 0);
    }
  }

  const remainingBytes = Math.max(0, totalBytes - downloadedBytes);
  let percent = 0;
  if (totalItems > 0) {
    if (completedItems === totalItems) {
      percent = 100;
    } else if (totalBytes > 0) {
      percent = clamp((downloadedBytes / totalBytes) * 100, 0, 100);
    } else {
      percent = clamp((completedItems / totalItems) * 100, 0, 100);
    }
  }

  const effectiveSpeed =
    typeof overrideSpeedBytesPerSec === "number" &&
    Number.isFinite(overrideSpeedBytesPerSec) &&
    overrideSpeedBytesPerSec > 0
      ? overrideSpeedBytesPerSec
      : activeSpeedBytesPerSec;

  let hasUnknownRemaining = false;
  for (const item of state.items) {
    if (item.status !== "canceled" && item.status !== "completed" && sanitizeNonNegative(item.totalBytes, 0) <= 0) {
      hasUnknownRemaining = true;
      break;
    }
  }

  const etaMs =
    totalItems === 0 || (remainingBytes === 0 && completedItems === totalItems)
      ? 0
      : hasUnknownRemaining
        ? null
        : calculateEtaMs(remainingBytes, effectiveSpeed);

  return {
    totalItems,
    completedItems,
    downloadingItems,
    queuedItems,
    pausedItems,
    waitingRetryItems,
    failedItems,
    totalBytes,
    downloadedBytes,
    remainingBytes,
    percent,
    speedBytesPerSec: activeSpeedBytesPerSec,
    etaMs,
    blockReason: getQueueBlockReason(state),
    isActive: downloadingItems > 0,
    isDone:
      totalItems > 0 &&
      queuedItems === 0 &&
      downloadingItems === 0 &&
      waitingRetryItems === 0 &&
      pausedItems === 0,
  };
}

// ---------------------------------------------------------------------------
// Downloads tab UI options & pure view helpers (additive)
// ---------------------------------------------------------------------------

export type DownloadFormatOption = "audio" | "360p" | "480p" | "720p" | "1080p" | "1440p" | "2160p";

export type SubtitleLang = "off" | "en" | "hi" | "es" | "ja";

export type SubtitleFormat = "vtt" | "srt";

export interface DownloadOptionChoice<T extends string> {
  readonly id: T;
  readonly label: string;
}

export const DOWNLOAD_FORMAT_OPTIONS: readonly DownloadOptionChoice<DownloadFormatOption>[] = [
  { id: "audio", label: "Audio Only" },
  { id: "360p", label: "360p" },
  { id: "480p", label: "480p" },
  { id: "720p", label: "720p" },
  { id: "1080p", label: "1080p" },
  { id: "1440p", label: "1440p" },
  { id: "2160p", label: "2160p" },
];

export const SUBTITLE_LANG_OPTIONS: readonly DownloadOptionChoice<SubtitleLang>[] = [
  { id: "off", label: "Off" },
  { id: "en", label: "en" },
  { id: "hi", label: "hi" },
  { id: "es", label: "es" },
  { id: "ja", label: "ja" },
];

export const SUBTITLE_FORMAT_OPTIONS: readonly DownloadOptionChoice<SubtitleFormat>[] = [
  { id: "vtt", label: "VTT" },
  { id: "srt", label: "SRT" },
];

export type OfflineQueueBucket = "all" | "active" | "paused" | "failed" | "completed";

export interface OfflineQueueBucketChoice {
  readonly id: OfflineQueueBucket;
  readonly label: string;
}

export const OFFLINE_QUEUE_BUCKET_OPTIONS: readonly OfflineQueueBucketChoice[] = [
  { id: "all", label: "All" },
  { id: "active", label: "Active" },
  { id: "paused", label: "Paused" },
  { id: "failed", label: "Failed" },
  { id: "completed", label: "Done" },
];

export interface OfflineQueueBucketCounts {
  readonly all: number;
  readonly active: number;
  readonly paused: number;
  readonly failed: number;
  readonly completed: number;
}

function isQueueItemLike(value: unknown): value is OfflineQueueItem {
  return typeof value === "object" && value !== null && typeof (value as OfflineQueueItem).status === "string";
}

function isActiveQueueStatus(status: OfflineQueueItemStatus): boolean {
  return status === "queued" || status === "downloading" || status === "waiting_retry";
}

/**
 * Filters queue items into Downloads-tab buckets without mutating the input.
 * "active" covers queued/downloading/waiting_retry; "all" excludes canceled items.
 */
export function filterQueueItemsByBucket(
  items: readonly OfflineQueueItem[],
  bucket: OfflineQueueBucket | string,
): readonly OfflineQueueItem[] {
  const list = Array.isArray(items) ? items.filter(isQueueItemLike) : [];
  switch (bucket) {
    case "active":
      return list.filter((item) => isActiveQueueStatus(item.status));
    case "paused":
      return list.filter((item) => item.status === "paused");
    case "failed":
      return list.filter((item) => item.status === "failed");
    case "completed":
      return list.filter((item) => item.status === "completed");
    case "all":
    default:
      return list.filter((item) => item.status !== "canceled");
  }
}

/** Counts queue items per Downloads-tab bucket; "all" excludes canceled items. */
export function countQueueItemsByBucket(items: readonly OfflineQueueItem[]): OfflineQueueBucketCounts {
  const list = Array.isArray(items) ? items.filter(isQueueItemLike) : [];
  let active = 0;
  let paused = 0;
  let failed = 0;
  let completed = 0;
  for (const item of list) {
    if (isActiveQueueStatus(item.status)) active += 1;
    else if (item.status === "paused") paused += 1;
    else if (item.status === "failed") failed += 1;
    else if (item.status === "completed") completed += 1;
  }
  return { all: active + paused + failed + completed, active, paused, failed, completed };
}

/** Human-readable label for a queue item status badge. */
export function formatQueueStatusLabel(status: OfflineQueueItemStatus): string {
  switch (status) {
    case "queued":
      return "Queued";
    case "downloading":
      return "Downloading";
    case "paused":
      return "Paused";
    case "waiting_retry":
      return "Retrying";
    case "completed":
      return "Done";
    case "failed":
      return "Failed";
    case "canceled":
      return "Canceled";
    default:
      return "Unknown";
  }
}

/** Formats a transfer speed in bytes/second using binary IEC units (B/s .. GiB/s). */
export function formatDownloadSpeed(bytesPerSec: number): string {
  if (typeof bytesPerSec !== "number" || !Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return "0 B/s";
  const units = ["B/s", "KiB/s", "MiB/s", "GiB/s"] as const;
  let value = bytesPerSec;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  if (unitIndex === 0) return String(Math.round(value)) + " B/s";
  return value.toFixed(1) + " " + units[unitIndex];
}

/**
 * Redacts URLs and signed query fragments from a download error message so
 * cookies/tokens/signed links never render or leak into logs.
 */
export function redactOfflineError(message: string | null | undefined): string {
  if (typeof message !== "string") return "";
  let text = message.trim();
  if (text.length === 0) return "";
  text = text.replace(/https?:\/\/[^\s]+/gi, "[redacted-url]");
  text = text.replace(/(?:^|[?&\s])(token|sig|signature|key|expire|ip|sapisid|pot|po_token)=[^\s&]*/gi, " [redacted]");
  text = text.replace(/\s+/g, " ").trim();
  if (text.length > 160) text = text.slice(0, 157) + "...";
  return text;
}
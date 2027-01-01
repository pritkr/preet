// Playback and queue controller for Preet desktop v1 (frozen PlaybackController).
// QuickJS-safe and Bun-compatible (zero node:* imports).
// Queue entries are occurrence-unique (entryId); every mutation addresses entries by
// entryId, never by videoId, so duplicate tracks move/remove/undo to the exact slot.

import type {
  CatalogApi,
  MediaServiceClient,
  PlaybackController,
  PlaybackErrorKind,
  PlaybackSnapshot,
  PlaybackStatus,
  ProgressBus,
  QueueEntry,
  QueueUndoToken,
  RepeatMode,
  StoredQueueSnapshot,
  StreamResolution,
  Track,
} from "../model/v1_contracts";
import { clampVolumePct, trackDurationMs } from "../model/player_model";
import { ProgressBus as ProgressBusImpl } from "./progress_bus";

export const UNDO_LIMIT = 10;
export const UNDO_TTL_MS = 10_000;
export const HISTORY_LIMIT = 50;

// Resume positions are only meaningful for long-form audio (podcasts, mixes, DJ sets).
export const RESUME_MIN_DURATION_MS = 600_000;
export const RESUME_SAVE_INTERVAL_MS = 10_000;
export const RESUME_COMPLETE_RATIO = 0.95;

// Bounded exponential-backoff stream re-resolve delays (max 2 retries).
export const STREAM_RETRY_DELAYS_MS: readonly number[] = [300, 900];
export const MAX_STREAM_RETRIES = 2;

export interface PlaybackRecoveryHint {
  readonly retryable: boolean;
  readonly hasOfflineCopy: boolean;
  readonly requiresSignIn: boolean;
  readonly attemptsUsed: number;
  readonly maxAttempts: number;
}

export type PlaybackErrorWithRecovery = PlaybackErrorKind & {
  readonly recovery?: PlaybackRecoveryHint;
};

export type PlaybackMode = "audio" | "video";

export const MIN_PLAYBACK_RATE = 0.25;
export const MAX_PLAYBACK_RATE = 3;
export const DEFAULT_PLAYBACK_RATE = 1;

export interface PlaybackHandoffOptions {
  /** Explicit timestamp to carry across the handoff; defaults to current progressBus position. */
  readonly positionMs?: number;
  /** Optional playback speed to preserve/apply across the handoff (clamped to 0.25–3.0). */
  readonly playbackRate?: number;
  /** Optional hint whether to keep playing or remain paused after handoff. Defaults to current play state. */
  readonly resumePlayback?: boolean;
}

export interface PlaybackHandoffResult {
  readonly mode: PlaybackMode;
  readonly positionMs: number;
  readonly playbackRate: number;
  readonly volume: number;
  readonly muted: boolean;
  readonly repeat: RepeatMode;
  readonly shuffle: boolean;
  readonly activeEntryId: string | null;
  readonly activeIndex: number;
  readonly queueGen: number;
  readonly resumed: boolean;
}

export interface PlaybackSnapshotV2 extends PlaybackSnapshot {
  readonly activeSource?: "offline" | "remote";
  readonly mode?: PlaybackMode;
  readonly playbackRate?: number;
  readonly error: PlaybackErrorWithRecovery | null;
}

export interface PlaybackControllerV2 extends PlaybackController {
  getSnapshot(): PlaybackSnapshotV2;
  subscribe(listener: (snap: PlaybackSnapshotV2) => void): () => void;
  getHistory(): readonly QueueEntry[];
  clearUpNext(): QueueUndoToken | null;
  moveEntryTo(entryId: string, targetIndex: number): boolean;
  getAutoplaySimilar(): boolean;
  setAutoplaySimilar(enabled: boolean): void;
  getMode(): PlaybackMode;
  getPlaybackRate(): number;
  setPlaybackRate(rate: number): void;
  handoffMode(targetMode: PlaybackMode, options?: PlaybackHandoffOptions): Promise<PlaybackHandoffResult>;
  retryActive(): Promise<void>;
  fallbackToOffline(): Promise<boolean>;
}

export interface SavedResumePosition {
  positionMs: number;
  durationMs?: number | null;
}

export interface PlaybackControllerDeps {
  media: MediaServiceClient;
  catalog: CatalogApi;
  progressBus?: ProgressBus;
  onQueueChange?: (snapshot: StoredQueueSnapshot) => void;
  fetchSimilar?: (track: Track) => Promise<readonly Track[]>;
  getOfflineStreamUrl?: (videoId: string) => Promise<string | null> | string | null;
  getResumePosition?: (videoId: string) => Promise<SavedResumePosition | null>;
  saveResumePosition?: (videoId: string, positionMs: number, durationMs: number | null) => Promise<void>;
  retryDelaysMs?: readonly number[];
}

// Optional capabilities exposed by the extended media client beyond the frozen
// v1 contract; all access is feature-detected and best-effort.
interface ExtendedMediaLike extends MediaServiceClient {
  getDownloads?: () => Promise<unknown[]>;
  getDownloadStreamUrl?: (videoId: string) => string | null;
  getResumePosition?: (videoId: string) => Promise<SavedResumePosition | null>;
  saveResumePosition?: (videoId: string, positionMs: number, durationMs?: number | null) => Promise<unknown>;
}

function errorFor(
  kind: PlaybackErrorKind["kind"],
  overrideMessage?: string,
  recovery?: PlaybackRecoveryHint
): PlaybackErrorWithRecovery {
  let base: PlaybackErrorKind;
  switch (kind) {
    case "auth_required":
      base = { kind: "auth_required", message: overrideMessage ?? "Sign in to play this track." };
      break;
    case "offline":
      base = { kind: "offline", message: overrideMessage ?? "You're offline. Check your connection to play music." };
      break;
    case "bridge_unavailable":
      base = { kind: "bridge_unavailable", message: overrideMessage ?? "Audio service unavailable." };
      break;
    case "stream_failed":
      base = { kind: "stream_failed", message: overrideMessage ?? "Couldn't play this track." };
      break;
  }
  return recovery ? { ...base, recovery } : base;
}

function buildRecoveryHint(
  kind: PlaybackErrorKind["kind"],
  opts: { hasOfflineCopy: boolean; attemptsUsed: number; maxAttempts: number }
): PlaybackRecoveryHint {
  const requiresSignIn = kind === "auth_required";
  return {
    retryable: !requiresSignIn,
    hasOfflineCopy: opts.hasOfflineCopy,
    requiresSignIn,
    attemptsUsed: opts.attemptsUsed,
    maxAttempts: opts.maxAttempts,
  };
}

function errorMessageLower(err: unknown): string {
  if (err instanceof Error && typeof err.message === "string") return err.message.toLowerCase();
  if (err !== null && typeof err === "object") {
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === "string") return msg.toLowerCase();
  }
  return "";
}

const MAX_ERROR_DETAIL_LEN = 180;
const GENERIC_HTTP_STATUS_MESSAGES = new Set([
  "bad gateway",
  "service unavailable",
  "gateway timeout",
  "http 502",
  "http 503",
  "http 504",
]);

function sanitizeErrorDetail(err: unknown): string | null {
  let raw = "";
  if (err instanceof Error && typeof err.message === "string") {
    raw = err.message;
  } else if (err !== null && typeof err === "object") {
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === "string") raw = msg;
  }
  if (!raw) return null;
  let cleaned = raw
    .replace(/[\x00-\x1f\x7f]/g, " ")
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(/\b(SAPISIDHASH|Bearer)\s+[^\s,;]+/gi, "$1 [redacted]")
    .replace(/\b(cookie|authorization|sapisid|token|secret)\s*[:=]\s*[^\s,;]+/gi, "$1=[redacted]")
    .replace(/\b[A-Za-z0-9+/_-]{32,}={0,2}\b/g, "[redacted]")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned || cleaned === "[redacted]" || cleaned === "[url]") return null;
  if (cleaned.length > MAX_ERROR_DETAIL_LEN) {
    cleaned = `${cleaned.slice(0, MAX_ERROR_DETAIL_LEN - 3).trimEnd()}...`;
  }
  return cleaned;
}

function isMissingAudioBackendError(err: unknown): boolean {
  const lower = errorMessageLower(err);
  return lower.includes("no audio backend") || lower.includes("install mpv or ffplay");
}

function isTransientBridgeError(err: unknown): boolean {
  const code = errorCodeOf(err);
  const status = errorStatusOf(err);
  if (code === "aborted" || code === "cancelled") return false;
  if (isMissingAudioBackendError(err)) return false;
  if (code === "network" || code === "timeout" || code === "bridge_unavailable" || code === "econnreset") return true;
  if (status === 502 || status === 503 || status === 504) return true;
  const lower = errorMessageLower(err);
  return (
    lower.includes("econnreset") ||
    lower.includes("socket hang up") ||
    lower.includes("econnrefused") ||
    lower.includes("connection refused") ||
    lower.includes("failed to fetch") ||
    lower.includes("fetch failed") ||
    lower.includes("bridge disconnected") ||
    lower.includes("service unavailable")
  );
}

function clampPlaybackRate(rate: number): number {
  if (typeof rate !== "number" || !Number.isFinite(rate)) return DEFAULT_PLAYBACK_RATE;
  const clamped = Math.max(MIN_PLAYBACK_RATE, Math.min(MAX_PLAYBACK_RATE, rate));
  return Math.round(clamped * 100) / 100;
}

function isExpiredStreamError(err: unknown): boolean {
  const code = errorCodeOf(err);
  if (code === "aborted" || code === "cancelled") return false;
  const lower = errorMessageLower(err);
  if (
    lower.includes("/auth/innertube") ||
    lower.includes("account auth") ||
    lower.includes("cookie expired") ||
    lower.includes("sapisid")
  ) {
    return false;
  }
  if (code === "stream_expired" || code === "expired") return true;
  const status = errorStatusOf(err);
  if (status === 410) return true;
  if (status === 403) {
    return (
      lower.includes("googlevideo") ||
      lower.includes("expired") ||
      lower.includes("signature") ||
      lower.includes("signed url") ||
      lower.includes("stream") ||
      lower.includes("playback url")
    );
  }
  return lower.includes("premature eof") || lower.includes("unexpected eof");
}

function isOfflineNetworkError(err: unknown): boolean {
  const code = errorCodeOf(err);
  if (code === "aborted" || code === "cancelled") return false;
  if (code === "offline" || code === "network" || code === "timeout") return true;
  const lower = errorMessageLower(err);
  return (
    lower.includes("offline") ||
    lower.includes("econnrefused") ||
    lower.includes("enotfound") ||
    lower.includes("failed to fetch") ||
    lower.includes("network down")
  );
}

function sleepAbortable(
  ms: number,
  signal?: AbortSignal,
  registerCancel?: (cancel: () => void) => () => void
): Promise<boolean> {
  if (!Number.isFinite(ms) || ms <= 0) return Promise.resolve(!(signal?.aborted ?? false));
  return new Promise<boolean>((resolve) => {
    if (signal?.aborted) {
      resolve(false);
      return;
    }
    let settled = false;
    let unregister: (() => void) | null = null;
    const cleanup = (): void => {
      if (unregister !== null) {
        unregister();
        unregister = null;
      }
      if (signal) {
        try {
          signal.removeEventListener("abort", onAbort);
        } catch {
          // Ignore.
        }
      }
    };
    const cancel = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      resolve(false);
    };
    const onAbort = (): void => {
      cancel();
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(true);
    }, ms);
    if (registerCancel) {
      unregister = registerCancel(cancel);
    }
    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
    }
  });
}

function errorCodeOf(err: unknown): string | undefined {
  if (err !== null && typeof err === "object") {
    const code = (err as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  return undefined;
}

function errorStatusOf(err: unknown): number | null {
  if (err !== null && typeof err === "object") {
    const status = (err as { status?: unknown }).status;
    if (typeof status === "number" && Number.isFinite(status)) return status;
  }
  return null;
}

// Catalog failures lean toward offline/auth/stream_failed; bridge failures toward
// bridge_unavailable. Returns null when the failure belongs to a cancelled attempt.
function mapCatalogError(err: unknown): PlaybackErrorWithRecovery | null {
  const code = errorCodeOf(err);
  if (code === "cancelled" || code === "aborted") return null;
  if (isExpiredStreamError(err)) {
    return errorFor("stream_failed", "Stream expired. Retry to reload this track.");
  }
  if (code === "auth_required") return errorFor("auth_required");
  if (code === "offline" || code === "network") return errorFor("offline");
  const status = errorStatusOf(err);
  if (status === 401 || status === 403) return errorFor("auth_required");
  return errorFor("stream_failed");
}

function mapMediaError(err: unknown): PlaybackErrorWithRecovery | null {
  const code = errorCodeOf(err);
  const status = errorStatusOf(err);
  if (code === "aborted" || code === "cancelled") return null;
  if (isExpiredStreamError(err)) {
    return errorFor("stream_failed", "Stream expired. Retry to reload this track.");
  }
  if (code === "auth" || status === 401 || status === 403) return errorFor("auth_required");
  if (isMissingAudioBackendError(err)) {
    return errorFor("bridge_unavailable", "Audio player (mpv or ffplay) is not installed.");
  }
  const detail = sanitizeErrorDetail(err);
  if (
    code === "network" ||
    code === "timeout" ||
    code === "bridge_unavailable" ||
    code === "econnreset" ||
    code === "empty_body" ||
    code === "invalid_json" ||
    code === "invalid_body" ||
    code === "invalid_path"
  ) {
    return errorFor("bridge_unavailable", detail ? `Audio service unavailable: ${detail}` : undefined);
  }
  if (status === 502 || status === 503 || status === 504) {
    const isGeneric = detail !== null && GENERIC_HTTP_STATUS_MESSAGES.has(detail.toLowerCase());
    return errorFor(
      "stream_failed",
      detail && !isGeneric
        ? `Audio bridge couldn't start this stream: ${detail}`
        : "Audio bridge couldn't start this stream. Try again."
    );
  }
  return errorFor("stream_failed", detail ? `Couldn't play this track: ${detail}` : undefined);
}

function parseTrack(raw: unknown): Track | null {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const videoId = typeof rec.videoId === "string" ? rec.videoId.trim() : "";
  const title = typeof rec.title === "string" ? rec.title.trim() : "";
  const artist = typeof rec.artist === "string" ? rec.artist.trim() : "";
  if (!videoId || !title || !artist) return null;
  const track: Track = { videoId, title, artist };
  if (typeof rec.artistId === "string" && rec.artistId.trim().length > 0) track.artistId = rec.artistId.trim();
  if (typeof rec.album === "string" && rec.album.trim().length > 0) track.album = rec.album.trim();
  if (typeof rec.albumId === "string" && rec.albumId.trim().length > 0) track.albumId = rec.albumId.trim();
  if (typeof rec.durationSec === "number" && Number.isFinite(rec.durationSec) && rec.durationSec > 0) {
    track.durationSec = rec.durationSec;
  }
  if (typeof rec.artworkUrl === "string" && rec.artworkUrl.trim().length > 0) {
    track.artworkUrl = rec.artworkUrl.trim();
  }
  if (typeof rec.isExplicit === "boolean") track.isExplicit = rec.isExplicit;
  return track;
}

interface UndoRecord {
  readonly token: QueueUndoToken;
  readonly entries: readonly QueueEntry[];
  readonly index: number;
  readonly wasActive: boolean;
  readonly wasPlaying: boolean;
  readonly prevPositionMs: number;
  readonly statusBefore: PlaybackStatus;
}

export function createPlaybackController(deps: PlaybackControllerDeps): PlaybackControllerV2 {
  const media = deps.media;
  const extendedMedia = deps.media as ExtendedMediaLike;
  const catalog = deps.catalog;
  const onQueueChange = deps.onQueueChange;
  const fetchSimilar = deps.fetchSimilar;
  const retryDelays: readonly number[] =
    Array.isArray(deps.retryDelaysMs) && deps.retryDelaysMs.length > 0
      ? deps.retryDelaysMs.slice(0, MAX_STREAM_RETRIES)
      : STREAM_RETRY_DELAYS_MS;
  const maxRetries = Math.min(MAX_STREAM_RETRIES, retryDelays.length);
  const ownsProgressBus = deps.progressBus === undefined;
  const progressBus: ProgressBus = deps.progressBus ?? new ProgressBusImpl();

  let disposed = false;
  let queue: QueueEntry[] = [];
  let activeEntryId: string | null = null;
  let status: PlaybackStatus = "idle";
  let repeat: RepeatMode = "off";
  let shuffle = false;
  let volume = 100;
  let muted = false;
  let lastNonZeroVolume = 100;
  let error: PlaybackErrorWithRecovery | null = null;
  let lastUndo: QueueUndoToken | null = null;
  let bridgeEpochId: string | null = null;
  let committedQueueRev = 0;
  let queueGen = 0;
  let playAttemptSeq = 0;
  let seekAttemptSeq = 0;
  let playAbort: AbortController | null = null;
  const activeSleepCancels = new Set<() => void>();
  let entrySeq = 0;
  let tokenSeq = 0;
  let history: QueueEntry[] = [];
  let autoplaySimilar = false;
  let autoplayInFlight = false;
  let autoplayTried = false;
  let activeSource: "offline" | "remote" | undefined;
  let mode: PlaybackMode = "audio";
  let playbackRate = DEFAULT_PLAYBACK_RATE;
  let lastResumeSaveAtMs = 0;

  const listeners = new Set<(snap: PlaybackSnapshotV2) => void>();
  const undoRecords = new Map<string, UndoRecord>();
  const usedEntryIds = new Set<string>();
  const unsubscribeProgress = progressBus.subscribe((snap) => {
    if (disposed || status !== "playing") return;
    const entry = findActiveEntry();
    if (!entry) return;
    const rawDuration = snap.durationMs;
    const durationMs =
      typeof rawDuration === "number" && Number.isFinite(rawDuration) && rawDuration > 0
        ? rawDuration
        : trackDurationMs(entry.track);
    if (!(durationMs >= RESUME_MIN_DURATION_MS)) return;
    const now = Date.now();
    if (lastResumeSaveAtMs !== 0 && now - lastResumeSaveAtMs < RESUME_SAVE_INTERVAL_MS) return;
    persistActiveResume();
  });

  function recordHistory(entry: QueueEntry): void {
    if (history.length > 0 && history[0].entryId === entry.entryId) return;
    const copy: QueueEntry = { entryId: entry.entryId, track: entry.track, source: entry.source };
    history = [copy, ...history];
    if (history.length > HISTORY_LIMIT) history = history.slice(0, HISTORY_LIMIT);
  }

  function nextEntryId(): string {
    for (;;) {
      entrySeq += 1;
      const id = `qe_${entrySeq}`;
      if (!usedEntryIds.has(id)) {
        usedEntryIds.add(id);
        return id;
      }
    }
  }

  function activeIndex(): number {
    return activeEntryId === null ? -1 : queue.findIndex((entry) => entry.entryId === activeEntryId);
  }

  function findActiveEntry(): QueueEntry | null {
    if (activeEntryId === null) return null;
    const found = queue.find((entry) => entry.entryId === activeEntryId);
    return found ?? null;
  }

  function buildSnapshot(): PlaybackSnapshotV2 {
    const activeEntry = findActiveEntry();
    const now = Date.now();
    const visibleUndo = lastUndo !== null && lastUndo.expiresAtMs >= now ? lastUndo : null;
    return {
      status,
      queue: queue.slice(),
      activeEntryId: activeEntry !== null ? activeEntry.entryId : null,
      activeEntry,
      repeat,
      shuffle,
      volume,
      muted,
      bridgeEpochId,
      committedQueueRev,
      queueGen,
      error,
      lastUndo: visibleUndo,
      mode,
      playbackRate,
      ...(activeSource !== undefined ? { activeSource } : {}),
    };
  }

  function getSnapshot(): PlaybackSnapshotV2 {
    return buildSnapshot();
  }

  function notify(): void {
    if (listeners.size === 0) return;
    const snap = buildSnapshot();
    const list = Array.from(listeners);
    for (let i = 0; i < list.length; i++) {
      try {
        list[i](snap);
      } catch {
        // Listener failures must never break playback state.
      }
    }
  }

  function emitQueueChange(): void {
    if (!onQueueChange) return;
    const idx = activeIndex();
    const pos = progressBus.getSnapshot().positionMs;
    const snapshot: StoredQueueSnapshot = {
      entries: queue.slice(),
      activeEntryId: activeEntryId !== null && idx >= 0 ? activeEntryId : null,
      activeIndex: idx >= 0 ? idx : 0,
      positionMs: Number.isFinite(pos) && pos > 0 ? Math.round(pos) : 0,
    };
    try {
      onQueueChange(snapshot);
    } catch {
      // Persistence failures must never break playback.
    }
  }

  function clearUndoState(): void {
    undoRecords.clear();
    lastUndo = null;
  }

  function storeUndoRecord(tokenId: string, record: UndoRecord): void {
    const now = Date.now();
    for (const [id, rec] of undoRecords) {
      if (rec.token.expiresAtMs < now) undoRecords.delete(id);
    }
    while (undoRecords.size >= UNDO_LIMIT) {
      const oldest = undoRecords.keys().next().value;
      if (oldest === undefined) break;
      undoRecords.delete(oldest);
    }
    undoRecords.set(tokenId, record);
  }

  function registerSleepCancel(cancel: () => void): () => void {
    activeSleepCancels.add(cancel);
    return () => {
      activeSleepCancels.delete(cancel);
    };
  }

  function cancelActiveSleeps(): void {
    if (activeSleepCancels.size === 0) return;
    const cancels = Array.from(activeSleepCancels);
    activeSleepCancels.clear();
    for (let i = 0; i < cancels.length; i++) {
      try {
        cancels[i]();
      } catch {
        // Ignore timer cancel errors.
      }
    }
  }

  function cancelActiveAttempt(): void {
    playAttemptSeq += 1;
    cancelActiveSleeps();
    if (playAbort !== null) {
      try {
        playAbort.abort();
      } catch {
        // Ignore abort on an already-aborted controller.
      }
      playAbort = null;
    }
  }

  function isCurrentAttempt(attempt: number): boolean {
    return !disposed && attempt === playAttemptSeq;
  }

  function normalizeSavedResume(raw: unknown): SavedResumePosition | null {
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
    const rec = raw as Record<string, unknown>;
    const positionMs = rec.positionMs;
    if (typeof positionMs !== "number" || !Number.isFinite(positionMs) || positionMs <= 0) return null;
    const durationRaw = rec.durationMs;
    const durationMs =
      typeof durationRaw === "number" && Number.isFinite(durationRaw) && durationRaw > 0
        ? Math.round(durationRaw)
        : null;
    return { positionMs, durationMs };
  }

  async function fetchSavedResume(videoId: string): Promise<SavedResumePosition | null> {
    try {
      if (typeof deps.getResumePosition === "function") {
        return normalizeSavedResume(await deps.getResumePosition(videoId));
      }
      if (typeof extendedMedia.getResumePosition === "function") {
        return normalizeSavedResume(await extendedMedia.getResumePosition(videoId));
      }
    } catch {
      // Resume lookup is best-effort; never block playback.
    }
    return null;
  }

  async function resolveOfflineStreamUrl(videoId: string): Promise<string | null> {
    if (typeof deps.getOfflineStreamUrl === "function") {
      try {
        const url = await deps.getOfflineStreamUrl(videoId);
        if (typeof url === "string" && url.trim().length > 0) return url.trim();
      } catch {
        // Offline lookup must never break online playback.
      }
      return null;
    }
    if (
      typeof extendedMedia.getDownloads !== "function" ||
      typeof extendedMedia.getDownloadStreamUrl !== "function"
    ) {
      return null;
    }
    try {
      const downloads = await extendedMedia.getDownloads();
      if (!Array.isArray(downloads)) return null;
      for (let i = 0; i < downloads.length; i++) {
        const raw = downloads[i];
        if (raw === null || typeof raw !== "object") continue;
        const rec = raw as Record<string, unknown>;
        if (rec.videoId !== videoId || rec.status !== "completed") continue;
        const url = extendedMedia.getDownloadStreamUrl(videoId);
        if (typeof url === "string" && url.trim().length > 0) return url.trim();
        return null;
      }
    } catch {
      // Offline lookup must never break online playback.
    }
    return null;
  }

  async function resolveResumeStartMs(track: Track, attempt: number): Promise<number> {
    const knownDurationMs = trackDurationMs(track);
    if (knownDurationMs > 0 && knownDurationMs < RESUME_MIN_DURATION_MS) return 0;
    const saved = await fetchSavedResume(track.videoId);
    if (!isCurrentAttempt(attempt)) return 0;
    if (saved === null) return 0;
    const effectiveDuration = knownDurationMs > 0 ? knownDurationMs : (saved.durationMs ?? 0);
    if (effectiveDuration < RESUME_MIN_DURATION_MS) return 0;
    if (saved.positionMs <= 0 || saved.positionMs >= effectiveDuration * RESUME_COMPLETE_RATIO) return 0;
    return Math.round(saved.positionMs);
  }

  function persistActiveResume(forceClear = false): void {
    const entry = findActiveEntry();
    if (!entry) return;
    const progress = progressBus.getSnapshot();
    const rawDuration = progress.durationMs;
    const durationMs =
      typeof rawDuration === "number" && Number.isFinite(rawDuration) && rawDuration > 0
        ? rawDuration
        : trackDurationMs(entry.track);
    if (!(durationMs >= RESUME_MIN_DURATION_MS)) return;
    const rawPos = progress.positionMs;
    const pos = typeof rawPos === "number" && Number.isFinite(rawPos) && rawPos > 0 ? rawPos : 0;
    const completed = forceClear || pos >= durationMs * RESUME_COMPLETE_RATIO;
    const positionMs = Math.round(completed ? durationMs : pos);
    if (!completed && positionMs <= 0) return;

    let pending: Promise<unknown> | null = null;
    try {
      if (typeof deps.saveResumePosition === "function") {
        pending = deps.saveResumePosition(entry.track.videoId, positionMs, durationMs);
      } else if (typeof extendedMedia.saveResumePosition === "function") {
        pending = extendedMedia.saveResumePosition(entry.track.videoId, positionMs, durationMs);
      }
    } catch {
      pending = null;
    }
    if (pending === null) return;
    lastResumeSaveAtMs = Date.now();
    try {
      void Promise.resolve(pending).catch(() => undefined);
    } catch {
      // Persistence is best-effort and must never break playback.
    }
  }

  async function startEntryPlayback(
    entry: QueueEntry,
    startMs = 0,
    options?: { forceOffline?: boolean; isHandoff?: boolean }
  ): Promise<boolean> {
    if (disposed) return false;
    playAttemptSeq += 1;
    const attempt = playAttemptSeq;
    cancelActiveSleeps();
    if (playAbort !== null) {
      try {
        playAbort.abort();
      } catch {
        // Ignore.
      }
    }
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    playAbort = controller;

    activeEntryId = entry.entryId;
    autoplayTried = false;
    recordHistory(entry);
    error = null;
    status = "loading";
    notify();

    if (!media.hasToken) {
      if (!isCurrentAttempt(attempt)) return false;
      error = errorFor(
        "auth_required",
        undefined,
        buildRecoveryHint("auth_required", { hasOfflineCopy: false, attemptsUsed: 0, maxAttempts: maxRetries })
      );
      status = "error";
      notify();
      return false;
    }

    activeSource = undefined;
    let offlineUrl = await resolveOfflineStreamUrl(entry.track.videoId);
    if (!isCurrentAttempt(attempt)) return false;

    if (options?.forceOffline && offlineUrl === null) {
      error = errorFor(
        "offline",
        "No offline copy available for this track.",
        buildRecoveryHint("offline", { hasOfflineCopy: false, attemptsUsed: 0, maxAttempts: maxRetries })
      );
      status = "error";
      notify();
      return false;
    }

    let start = typeof startMs === "number" && Number.isFinite(startMs) && startMs > 0 ? Math.round(startMs) : 0;
    let resumeResolved = false;

    async function ensureStartMs(): Promise<number> {
      if (start > 0 || resumeResolved) return start;
      resumeResolved = true;
      start = await resolveResumeStartMs(entry.track, attempt);
      return start;
    }

    function attachRecovery(
      base: PlaybackErrorWithRecovery,
      hasOfflineCopy: boolean,
      attemptsUsed: number
    ): PlaybackErrorWithRecovery {
      return errorFor(
        base.kind,
        base.message,
        buildRecoveryHint(base.kind, {
          hasOfflineCopy,
          attemptsUsed,
          maxAttempts: maxRetries,
        })
      );
    }

    async function playWithUrl(
      url: string,
      source: "offline" | "remote",
      stream: StreamResolution | null
    ) {
      const resolvedStart = await ensureStartMs();
      if (!isCurrentAttempt(attempt)) return { cancelled: true as const };
      const hlsManifestUrl =
        stream !== null && typeof stream.hlsManifestUrl === "string" && stream.hlsManifestUrl.trim().length > 0
          ? stream.hlsManifestUrl.trim()
          : undefined;
      activeSource = source;
      lastResumeSaveAtMs = 0;
      const playReq = {
        streamUrl: url,
        ...(hlsManifestUrl !== undefined ? { hlsManifestUrl } : {}),
        videoId: entry.track.videoId,
        title: entry.track.title,
        volume,
        startMs: resolvedStart,
        ...(stream !== null && stream.headers !== undefined ? { headers: stream.headers } : {}),
      };
      const bridgeStatus = await media.play(playReq, controller?.signal);
      if (!isCurrentAttempt(attempt)) return { cancelled: true as const };
      return { cancelled: false as const, bridgeStatus, resolvedStart, stream };
    }

    function finishPlayback(
      bridgeStatus: Awaited<ReturnType<MediaServiceClient["play"]>>,
      resolvedStart: number,
      stream: StreamResolution | null
    ): true {
      if (typeof bridgeStatus.bridgeEpochId === "string" && bridgeStatus.bridgeEpochId.length > 0) {
        bridgeEpochId = bridgeStatus.bridgeEpochId;
      }
      if (Number.isFinite(bridgeStatus.committedQueueRev)) {
        committedQueueRev = Math.max(0, Math.round(bridgeStatus.committedQueueRev));
      }
      const streamDurationSec = stream !== null ? stream.durationSec : undefined;
      const bridgeDurationMs =
        typeof bridgeStatus.durationMs === "number" &&
        Number.isFinite(bridgeStatus.durationMs) &&
        bridgeStatus.durationMs > 0
          ? Math.round(bridgeStatus.durationMs)
          : 0;
      const durationMs =
        bridgeDurationMs > 0
          ? bridgeDurationMs
          : streamDurationSec !== undefined && Number.isFinite(streamDurationSec) && streamDurationSec > 0
            ? Math.round(streamDurationSec * 1000)
            : trackDurationMs(entry.track);
      progressBus.reset(durationMs);
      const bridgePosMs =
        typeof bridgeStatus.positionMs === "number" &&
        Number.isFinite(bridgeStatus.positionMs) &&
        bridgeStatus.positionMs > 0
          ? Math.round(bridgeStatus.positionMs)
          : 0;
      const startPosition =
        options?.isHandoff && resolvedStart > 0 && bridgePosMs < resolvedStart
          ? resolvedStart
          : bridgePosMs > 0
            ? bridgePosMs
            : resolvedStart;
      if (startPosition > 0) {
        if (options?.isHandoff) {
          progressBus.commitScrub(startPosition);
        } else {
          progressBus.publishPoll(startPosition, durationMs);
        }
      }

      error = null;
      status = bridgeStatus.buffering ? "buffering" : "playing";
      notify();
      return true;
    }

    // Play verified offline copy directly when already available.
    if (offlineUrl !== null) {
      try {
        const res = await playWithUrl(offlineUrl, "offline", null);
        if (res.cancelled) return false;
        return finishPlayback(res.bridgeStatus, res.resolvedStart, null);
      } catch (err) {
        if (!isCurrentAttempt(attempt)) return false;
        const mapped = mapMediaError(err);
        if (mapped === null) return false;
        error = attachRecovery(mapped, true, 0);
        status = "error";
        notify();
        return false;
      }
    }

    let retriesUsed = 0;
    let cachedStream: StreamResolution | null = null;
    let needResolve = true;

    for (;;) {
      let stream: StreamResolution | null = cachedStream;
      if (needResolve) {
        try {
          stream = await catalog.resolveStream(entry.track.videoId, controller?.signal);
        } catch (err) {
          if (!isCurrentAttempt(attempt)) return false;
          const expired = isExpiredStreamError(err);
          const transient = isTransientBridgeError(err);
          if ((expired || transient) && retriesUsed < maxRetries) {
            const delay = retryDelays[retriesUsed] ?? retryDelays[retryDelays.length - 1] ?? 900;
            const ok = await sleepAbortable(delay, controller?.signal, registerSleepCancel);
            if (!ok || !isCurrentAttempt(attempt)) return false;
            retriesUsed += 1;
            continue;
          }
          // Try automatic offline fallback on network/offline failure or exhausted retries.
          if (isOfflineNetworkError(err) || expired || transient) {
            offlineUrl = await resolveOfflineStreamUrl(entry.track.videoId);
            if (!isCurrentAttempt(attempt)) return false;
            if (offlineUrl !== null) {
              try {
                const res = await playWithUrl(offlineUrl, "offline", null);
                if (res.cancelled) return false;
                return finishPlayback(res.bridgeStatus, res.resolvedStart, null);
              } catch (offlineErr) {
                if (!isCurrentAttempt(attempt)) return false;
                const mappedOff = mapMediaError(offlineErr);
                if (mappedOff === null) return false;
                error = attachRecovery(mappedOff, true, retriesUsed);
                status = "error";
                notify();
                return false;
              }
            }
          }
          const mapped = mapCatalogError(err);
          if (mapped === null) return false;
          const fallbackExists = offlineUrl !== null || (await resolveOfflineStreamUrl(entry.track.videoId)) !== null;
          if (!isCurrentAttempt(attempt)) return false;
          error = attachRecovery(mapped, fallbackExists, retriesUsed);
          status = "error";
          notify();
          return false;
        }
        if (!isCurrentAttempt(attempt)) return false;
        if (!stream || typeof stream.streamUrl !== "string" || stream.streamUrl.trim().length === 0) {
          error = attachRecovery(errorFor("stream_failed"), false, retriesUsed);
          status = "error";
          notify();
          return false;
        }
        cachedStream = stream;
        needResolve = false;
      }

      try {
        const res = await playWithUrl(stream!.streamUrl, "remote", stream);
        if (res.cancelled) return false;
        return finishPlayback(res.bridgeStatus, res.resolvedStart, stream);
      } catch (err) {
        if (!isCurrentAttempt(attempt)) return false;
        const expired = isExpiredStreamError(err);
        const transient = isTransientBridgeError(err);
        const offline = isOfflineNetworkError(err);

        // If network dropped and an offline copy exists, switch seamlessly before surfacing an error.
        if (offline) {
          offlineUrl = await resolveOfflineStreamUrl(entry.track.videoId);
          if (!isCurrentAttempt(attempt)) return false;
          if (offlineUrl !== null) {
            try {
              const res = await playWithUrl(offlineUrl, "offline", null);
              if (res.cancelled) return false;
              return finishPlayback(res.bridgeStatus, res.resolvedStart, null);
            } catch (offlineErr) {
              if (!isCurrentAttempt(attempt)) return false;
              const mappedOff = mapMediaError(offlineErr);
              if (mappedOff === null) return false;
              error = attachRecovery(mappedOff, true, retriesUsed);
              status = "error";
              notify();
              return false;
            }
          }
        }

        if ((expired || transient) && retriesUsed < maxRetries) {
          const delay = retryDelays[retriesUsed] ?? retryDelays[retryDelays.length - 1] ?? 900;
          const ok = await sleepAbortable(delay, controller?.signal, registerSleepCancel);
          if (!ok || !isCurrentAttempt(attempt)) return false;
          if (transient && !expired && typeof media.health === "function") {
            try {
              const health = await media.health();
              if (!isCurrentAttempt(attempt)) return false;
              const h = health as { ok?: boolean; backend?: string } | null | undefined;
              if (h && h.ok === false && h.backend === "none") {
                error = attachRecovery(
                  errorFor("bridge_unavailable", "Audio player (mpv or ffplay) is not installed."),
                  offlineUrl !== null,
                  retriesUsed + 1
                );
                status = "error";
                notify();
                return false;
              }
            } catch {
              if (!isCurrentAttempt(attempt)) return false;
              // Bridge may still be restarting; continue into the bounded retry.
            }
          }
          retriesUsed += 1;
          if (expired) {
            cachedStream = null;
            needResolve = true;
          }
          continue;
        }

        // After exhausting retries on expired/transient stream failure, check offline fallback one last time.
        if (expired || transient) {
          offlineUrl = await resolveOfflineStreamUrl(entry.track.videoId);
          if (!isCurrentAttempt(attempt)) return false;
          if (offlineUrl !== null) {
            try {
              const res = await playWithUrl(offlineUrl, "offline", null);
              if (res.cancelled) return false;
              return finishPlayback(res.bridgeStatus, res.resolvedStart, null);
            } catch (offlineErr) {
              if (!isCurrentAttempt(attempt)) return false;
              const mappedOff = mapMediaError(offlineErr);
              if (mappedOff === null) return false;
              error = attachRecovery(mappedOff, true, retriesUsed);
              status = "error";
              notify();
              return false;
            }
          }
        }

        const mapped = mapMediaError(err);
        if (mapped === null) return false;
        const fallbackExists = offlineUrl !== null || (await resolveOfflineStreamUrl(entry.track.videoId)) !== null;
        if (!isCurrentAttempt(attempt)) return false;
        error = attachRecovery(mapped, fallbackExists, retriesUsed);
        status = "error";
        notify();
        return false;
      }
    }
  }

  async function playIndex(index: number): Promise<void> {
    const entry = queue[index];
    if (!entry) return;
    activeEntryId = entry.entryId;
    emitQueueChange();
    await startEntryPlayback(entry, 0);
  }

  function pickRandomOther(current: number): number {
    if (queue.length <= 1) return current;
    const pick = Math.floor(Math.random() * (queue.length - 1));
    return pick >= current ? pick + 1 : pick;
  }

  async function playNow(track: Track, seedQueue?: readonly Track[], startIndex?: number): Promise<void> {
    if (disposed) return;
    persistActiveResume();
    const seed: readonly Track[] = Array.isArray(seedQueue) && seedQueue.length > 0 ? seedQueue : [track];
    const entries: QueueEntry[] = [];
    for (let i = 0; i < seed.length; i++) {
      const item = seed[i];
      if (item === null || typeof item !== "object") continue;
      entries.push({ entryId: nextEntryId(), track: item, source: "user" });
    }
    if (entries.length === 0) {
      entries.push({ entryId: nextEntryId(), track, source: "user" });
    }

    let idx = 0;
    if (typeof startIndex === "number" && Number.isFinite(startIndex)) {
      idx = Math.trunc(startIndex);
    }
    if (idx < 0) idx = 0;
    if (idx > entries.length - 1) idx = entries.length - 1;

    if (entries[idx].track.videoId !== track.videoId) {
      const match = entries.findIndex((entry) => entry.track.videoId === track.videoId);
      if (match >= 0) {
        idx = match;
      } else {
        entries.push({ entryId: nextEntryId(), track, source: "user" });
        idx = entries.length - 1;
      }
    }

    queue = entries;
    activeEntryId = entries[idx].entryId;
    queueGen += 1;
    clearUndoState();
    emitQueueChange();
    await startEntryPlayback(entries[idx], 0);
  }

  async function selectEntry(entryId: string): Promise<void> {
    if (disposed) return;
    const entry = queue.find((item) => item.entryId === entryId);
    if (!entry) return;
    if (entry.entryId !== activeEntryId) persistActiveResume();
    activeEntryId = entry.entryId;
    emitQueueChange();
    await startEntryPlayback(entry, 0);
  }

  function enqueueNext(track: Track): void {
    if (disposed) return;
    const entry: QueueEntry = { entryId: nextEntryId(), track, source: "user" };
    const cur = activeIndex();
    const insertAt = cur >= 0 ? cur + 1 : 0;
    const next = queue.slice();
    next.splice(insertAt, 0, entry);
    queue = next;
    queueGen += 1;
    clearUndoState();
    emitQueueChange();
    notify();
  }

  function enqueueEnd(track: Track): void {
    if (disposed) return;
    const entry: QueueEntry = { entryId: nextEntryId(), track, source: "user" };
    queue = [...queue, entry];
    queueGen += 1;
    clearUndoState();
    emitQueueChange();
    notify();
  }

  function moveEntry(entryId: string, direction: "up" | "down"): boolean {
    if (disposed) return false;
    if (direction !== "up" && direction !== "down") return false;
    const from = queue.findIndex((entry) => entry.entryId === entryId);
    if (from < 0) return false;
    const to = direction === "up" ? from - 1 : from + 1;
    if (to < 0 || to >= queue.length) return false;
    const next = queue.slice();
    const moved = next[from];
    next[from] = next[to];
    next[to] = moved;
    queue = next;
    queueGen += 1;
    clearUndoState();
    emitQueueChange();
    notify();
    return true;
  }

  function removeEntry(entryId: string): QueueUndoToken | null {
    if (disposed) return null;
    const idx = queue.findIndex((entry) => entry.entryId === entryId);
    if (idx < 0) return null;
    const removed = queue[idx];
    const prevStatus = status;
    const wasActive = activeEntryId === removed.entryId;
    const wasPlaying = status === "playing" || status === "buffering";
    const prevPositionMs = progressBus.getSnapshot().positionMs;

    const next = queue.slice();
    next.splice(idx, 1);
    queue = next;
    queueGen += 1;

    tokenSeq += 1;
    const token: QueueUndoToken = {
      tokenId: `undo_${tokenSeq}`,
      queueGen,
      expiresAtMs: Date.now() + UNDO_TTL_MS,
      removedCount: 1,
      label: removed.track.title || "Track",
    };

    if (wasActive) {
      cancelActiveAttempt();
      activeSource = undefined;
      if (queue.length === 0) {
        activeEntryId = null;
        status = "idle";
        error = null;
        progressBus.reset(0);
        void media.stop().catch(() => undefined);
      } else {
        const nextIdx = Math.min(idx, queue.length - 1);
        const nextEntry = queue[nextIdx];
        activeEntryId = nextEntry.entryId;
        if (wasPlaying) {
          void startEntryPlayback(nextEntry, 0);
        } else {
          progressBus.reset(trackDurationMs(nextEntry.track));
          status = prevStatus === "paused" || prevStatus === "ended" ? "paused" : "idle";
          void media.stop().catch(() => undefined);
        }
      }
    }

    // Older tokens stay stored (bounded) but are invalidated by the queueGen bump.
    storeUndoRecord(token.tokenId, {
      token,
      entries: [removed],
      index: idx,
      wasActive,
      wasPlaying,
      prevPositionMs,
      statusBefore: prevStatus,
    });
    lastUndo = token;
    emitQueueChange();
    notify();
    return token;
  }

  function clearUpNext(): QueueUndoToken | null {
    if (disposed) return null;
    const idx = activeIndex();
    if (idx < 0) return null;
    const removed = queue.slice(idx + 1);
    if (removed.length === 0) return null;

    queue = queue.slice(0, idx + 1);
    queueGen += 1;

    tokenSeq += 1;
    const token: QueueUndoToken = {
      tokenId: `undo_${tokenSeq}`,
      queueGen,
      expiresAtMs: Date.now() + UNDO_TTL_MS,
      removedCount: removed.length,
      label: removed.length === 1 ? removed[0].track.title || "Track" : `${removed.length} tracks`,
    };

    storeUndoRecord(token.tokenId, {
      token,
      entries: removed,
      index: idx + 1,
      wasActive: false,
      wasPlaying: false,
      prevPositionMs: progressBus.getSnapshot().positionMs,
      statusBefore: status,
    });
    lastUndo = token;
    emitQueueChange();
    notify();
    return token;
  }

  function moveEntryTo(entryId: string, targetIndex: number): boolean {
    if (disposed) return false;
    if (typeof targetIndex !== "number" || !Number.isFinite(targetIndex)) return false;
    const from = queue.findIndex((entry) => entry.entryId === entryId);
    if (from < 0) return false;
    const to = Math.max(0, Math.min(queue.length - 1, Math.trunc(targetIndex)));
    if (from === to) return false;
    const next = queue.slice();
    const moved = next[from];
    next.splice(from, 1);
    next.splice(to, 0, moved);
    queue = next;
    queueGen += 1;
    clearUndoState();
    emitQueueChange();
    notify();
    return true;
  }

  function undoRemove(token: QueueUndoToken): boolean {
    if (disposed || !token || typeof token !== "object") return false;
    const record = undoRecords.get(token.tokenId);
    if (!record) return false;
    if (token.queueGen !== queueGen || record.token.queueGen !== queueGen) {
      undoRecords.delete(token.tokenId);
      return false;
    }
    if (
      Date.now() > record.token.expiresAtMs ||
      (typeof token.expiresAtMs === "number" && Date.now() > token.expiresAtMs)
    ) {
      undoRecords.delete(token.tokenId);
      return false;
    }
    if (record.entries.length === 0) return false;
    for (let i = 0; i < record.entries.length; i++) {
      const entryId = record.entries[i].entryId;
      if (queue.some((entry) => entry.entryId === entryId)) return false;
    }

    const insertAt = Math.max(0, Math.min(record.index, queue.length));
    const next = queue.slice();
    // Restore the full batch at the original index in exact order.
    next.splice(insertAt, 0, ...record.entries);
    queue = next;
    queueGen += 1;
    undoRecords.delete(token.tokenId);
    lastUndo = null;

    if (record.wasActive) {
      const primary = record.entries[0];
      cancelActiveAttempt();
      activeEntryId = primary.entryId;
      if (record.wasPlaying) {
        void startEntryPlayback(primary, record.prevPositionMs);
      } else {
        const duration = trackDurationMs(primary.track);
        progressBus.reset(duration);
        if (record.prevPositionMs > 0) {
          progressBus.publishPoll(record.prevPositionMs, duration);
        }
        const prev = record.statusBefore;
        status = prev === "playing" || prev === "buffering" || prev === "loading" ? "paused" : prev;
        void media.stop().catch(() => undefined);
      }
    }

    emitQueueChange();
    notify();
    return true;
  }

  async function tryAutoplaySimilar(active: QueueEntry): Promise<boolean> {
    if (autoplayInFlight) return false;
    autoplayInFlight = true;
    const attempt = playAttemptSeq;
    let similar: readonly Track[] = [];
    try {
      const fetched = fetchSimilar
        ? await fetchSimilar(active.track)
        : await catalog.fetchUpNext(active.track.videoId);
      if (Array.isArray(fetched)) similar = fetched;
    } catch {
      similar = [];
    } finally {
      autoplayInFlight = false;
    }
    if (disposed || attempt !== playAttemptSeq) return false;

    const seen = new Set<string>();
    for (let i = 0; i < queue.length; i++) seen.add(queue[i].track.videoId);
    const additions: QueueEntry[] = [];
    for (let i = 0; i < similar.length; i++) {
      const item = similar[i];
      if (item === null || typeof item !== "object") continue;
      const videoId = typeof item.videoId === "string" ? item.videoId.trim() : "";
      if (!videoId || seen.has(videoId)) continue;
      seen.add(videoId);
      additions.push({ entryId: nextEntryId(), track: item, source: "radio" });
    }
    if (additions.length === 0) return false;

    const firstNewIndex = queue.length;
    queue = [...queue, ...additions];
    queueGen += 1;
    clearUndoState();
    await playIndex(firstNewIndex);
    return true;
  }

  async function next(): Promise<void> {
    if (disposed) return;
    if (queue.length === 0) return;
    persistActiveResume();
    const cur = activeIndex();
    if (cur < 0) {
      await playIndex(0);
      return;
    }
    if (repeat === "one") {
      await startEntryPlayback(queue[cur], 0);
      return;
    }
    if (shuffle && queue.length > 1) {
      await playIndex(pickRandomOther(cur));
      return;
    }
    const nextIdx = cur + 1;
    if (nextIdx < queue.length) {
      await playIndex(nextIdx);
      return;
    }
    if (repeat === "all") {
      await playIndex(0);
      return;
    }
    if (repeat === "off" && autoplaySimilar) {
      const active = findActiveEntry();
      if (active !== null) {
        if (autoplayInFlight) return;
        if (!autoplayTried) {
          autoplayTried = true;
          const attemptBefore = playAttemptSeq;
          const started = await tryAutoplaySimilar(active);
          if (started || disposed || playAttemptSeq !== attemptBefore) return;
        }
      }
    }
    cancelActiveAttempt();
    persistActiveResume(true);
    status = "ended";
    notify();
    void media.stop().catch(() => undefined);
  }

  async function prev(): Promise<void> {
    if (disposed) return;
    if (queue.length === 0) return;
    persistActiveResume();
    const cur = activeIndex();
    if (cur < 0) {
      await playIndex(0);
      return;
    }
    if (repeat === "one") {
      await startEntryPlayback(queue[cur], 0);
      return;
    }
    if (shuffle && queue.length > 1) {
      await playIndex(pickRandomOther(cur));
      return;
    }
    const prevIdx = cur - 1;
    if (prevIdx >= 0) {
      await playIndex(prevIdx);
      return;
    }
    if (repeat === "all") {
      await playIndex(queue.length - 1);
      return;
    }
    await startEntryPlayback(queue[cur], 0);
  }

  async function pause(): Promise<void> {
    if (disposed) return;
    if (status !== "playing" && status !== "buffering") return;
    persistActiveResume();
    status = "paused";
    notify();
    try {
      await media.pause();
    } catch {
      // Status stays paused; bridge errors must not trap.
    }
  }

  async function resume(): Promise<void> {
    if (disposed) return;
    if (status !== "paused") return;
    const active = findActiveEntry();
    if (!active) {
      status = "idle";
      notify();
      return;
    }
    if (!media.hasToken) {
      error = errorFor("auth_required");
      status = "error";
      notify();
      return;
    }
    const attempt = playAttemptSeq;
    const entryId = active.entryId;
    try {
      await media.resume();
      if (disposed || attempt !== playAttemptSeq || activeEntryId !== entryId || status !== "paused") return;
      error = null;
      status = "playing";
      notify();
    } catch (err) {
      if (disposed || attempt !== playAttemptSeq || activeEntryId !== entryId || status !== "paused") return;
      const code = errorCodeOf(err);
      const httpStatus = errorStatusOf(err);
      if (code === "conflict" || httpStatus === 409) {
        const pos = progressBus.getSnapshot().positionMs;
        const resumeAt = Number.isFinite(pos) && pos > 0 ? Math.round(pos) : 0;
        await startEntryPlayback(active, resumeAt, resumeAt > 0 ? { isHandoff: true } : undefined);
        return;
      }
      const mapped = mapMediaError(err);
      if (mapped === null) return;
      error = mapped;
      status = "error";
      notify();
    }
  }

  async function togglePlayPause(): Promise<void> {
    if (disposed) return;
    if (status === "playing" || status === "buffering") {
      await pause();
      return;
    }
    if (status === "paused") {
      await resume();
      return;
    }
    if (status === "loading") return;
    const active = findActiveEntry();
    if (!active) return;
    await startEntryPlayback(active, 0);
  }

  async function seekTo(positionMs: number): Promise<void> {
    if (disposed) return;
    if (typeof positionMs !== "number" || !Number.isFinite(positionMs)) return;
    const active = findActiveEntry();
    const snap = progressBus.getSnapshot();
    const rawTrackMs = active !== null ? trackDurationMs(active.track) : 0;
    const trackMs = Number.isFinite(rawTrackMs) && rawTrackMs > 0 ? rawTrackMs : 0;
    const rawSnapDuration = snap.durationMs;
    const snapDuration =
      typeof rawSnapDuration === "number" && Number.isFinite(rawSnapDuration) && rawSnapDuration > 0
        ? rawSnapDuration
        : 0;
    const duration = trackMs > 0 ? trackMs : snapDuration;
    let target = Math.max(0, Math.round(positionMs));
    if (duration > 0 && target > duration) target = duration;

    const attempt = playAttemptSeq;
    const entryId = active !== null ? active.entryId : null;
    const seekSeq = ++seekAttemptSeq;
    progressBus.publishPoll(target, duration);
    try {
      await media.seek(target);
    } catch (err) {
      if (
        disposed ||
        attempt !== playAttemptSeq ||
        seekSeq !== seekAttemptSeq ||
        activeEntryId !== entryId
      ) {
        return;
      }
      const mapped = mapMediaError(err);
      if (mapped !== null) {
        error = mapped;
        notify();
      }
    }
  }

  async function setVolume(percent: number): Promise<void> {
    if (disposed) return;
    const clamped = clampVolumePct(percent);
    const changed = clamped !== volume || (clamped > 0 && muted);
    volume = clamped;
    if (clamped > 0) {
      lastNonZeroVolume = clamped;
      muted = false;
    }
    if (changed) notify();
    try {
      await media.setVolume(clamped);
    } catch {
      // Best-effort: the bridge may be unavailable or have no active stream.
    }
  }

  async function toggleMute(): Promise<void> {
    if (disposed) return;
    if (muted || volume === 0) {
      volume = clampVolumePct(lastNonZeroVolume > 0 ? lastNonZeroVolume : 100);
      muted = false;
    } else {
      lastNonZeroVolume = volume;
      volume = 0;
      muted = true;
    }
    notify();
    try {
      await media.setVolume(volume);
    } catch {
      // Best-effort.
    }
  }

  function setRepeat(mode: RepeatMode): void {
    if (mode !== "off" && mode !== "all" && mode !== "one") return;
    if (repeat === mode) return;
    repeat = mode;
    notify();
  }

  function toggleShuffle(): void {
    shuffle = !shuffle;
    notify();
  }

  function getMode(): PlaybackMode {
    return mode;
  }

  function getPlaybackRate(): number {
    return playbackRate;
  }

  function setPlaybackRate(rate: number): void {
    if (disposed) return;
    const nextRate = clampPlaybackRate(rate);
    if (nextRate === playbackRate) return;
    playbackRate = nextRate;
    notify();
  }

  function buildHandoffResult(positionMs: number, resumed: boolean): PlaybackHandoffResult {
    return {
      mode,
      positionMs,
      playbackRate,
      volume,
      muted,
      repeat,
      shuffle,
      activeEntryId: findActiveEntry()?.entryId ?? null,
      activeIndex: activeIndex(),
      queueGen,
      resumed,
    };
  }

  async function handoffMode(
    targetMode: PlaybackMode,
    options?: PlaybackHandoffOptions
  ): Promise<PlaybackHandoffResult> {
    const progressSnap = progressBus.getSnapshot();
    const rawCurrentPos =
      progressSnap.scrubbing && progressSnap.previewMs !== null
        ? progressSnap.previewMs
        : progressSnap.positionMs;
    const currentPos = Number.isFinite(rawCurrentPos) && rawCurrentPos > 0 ? Math.round(rawCurrentPos) : 0;

    if (disposed || (targetMode !== "audio" && targetMode !== "video")) {
      return buildHandoffResult(currentPos, false);
    }

    const active = findActiveEntry();
    const rawTrackMs = active !== null ? trackDurationMs(active.track) : 0;
    const rawSnapDur = progressSnap.durationMs;
    const durationMs =
      Number.isFinite(rawSnapDur) && rawSnapDur > 0
        ? Math.round(rawSnapDur)
        : Number.isFinite(rawTrackMs) && rawTrackMs > 0
          ? Math.round(rawTrackMs)
          : 0;

    const requestedPos = options?.positionMs;
    let preservedPos =
      typeof requestedPos === "number" && Number.isFinite(requestedPos) && requestedPos >= 0
        ? Math.round(requestedPos)
        : currentPos;
    if (durationMs > 0 && preservedPos > durationMs) preservedPos = durationMs;

    const nextRate =
      typeof options?.playbackRate === "number" && Number.isFinite(options.playbackRate)
        ? clampPlaybackRate(options.playbackRate)
        : playbackRate;

    const modeChanged = targetMode !== mode;
    const rateChanged = nextRate !== playbackRate;
    const explicitPosProvided =
      typeof requestedPos === "number" && Number.isFinite(requestedPos) && requestedPos >= 0;

    mode = targetMode;
    playbackRate = nextRate;

    if (!active) {
      if (modeChanged || rateChanged) notify();
      return buildHandoffResult(preservedPos, false);
    }

    // No mode switch and no explicit seek handoff: preserve active stream untouched.
    if (!modeChanged && !explicitPosProvided) {
      if (rateChanged) notify();
      return buildHandoffResult(preservedPos, status === "playing" || status === "buffering");
    }

    const wasPlaying =
      typeof options?.resumePlayback === "boolean"
        ? options.resumePlayback
        : status === "playing" || status === "buffering" || status === "loading";

    // Lock the exact handoff position immediately so UI never flashes 0:00 and
    // transient bridge failures still leave retryActive() at preservedPos.
    if (preservedPos > 0 || explicitPosProvided) {
      progressBus.commitScrub(preservedPos);
    }

    if (!wasPlaying) {
      cancelActiveAttempt();
      if (status === "playing" || status === "buffering" || status === "loading") {
        status = "paused";
      }
      notify();
      return buildHandoffResult(preservedPos, false);
    }

    // Seamless handoff: keep queue, activeEntryId, queueGen, volume, muted, repeat,
    // shuffle, and playbackRate intact while restarting the bridge at preservedPos.
    const started = await startEntryPlayback(active, preservedPos, { isHandoff: true });
    return buildHandoffResult(preservedPos, started);
  }

  async function retryActive(): Promise<void> {
    if (disposed) return;
    const active = findActiveEntry();
    if (!active) return;
    const pos = progressBus.getSnapshot().positionMs;
    const start = Number.isFinite(pos) && pos > 0 ? Math.round(pos) : 0;
    await startEntryPlayback(active, start);
  }

  async function fallbackToOffline(): Promise<boolean> {
    if (disposed) return false;
    const active = findActiveEntry();
    if (!active) return false;
    const pos = progressBus.getSnapshot().positionMs;
    const start = Number.isFinite(pos) && pos > 0 ? Math.round(pos) : 0;
    return startEntryPlayback(active, start, { forceOffline: true });
  }

  function clearError(): void {
    if (error === null) return;
    error = null;
    if (status === "error") status = activeEntryId !== null ? "paused" : "idle";
    notify();
  }

  async function hydrateFromBridge(): Promise<void> {
    if (disposed) return;
    const attempt = playAttemptSeq;
    try {
      const health = await media.health();
      if (disposed || attempt !== playAttemptSeq) return;
      if (health.ok === true && typeof health.bridgeEpochId === "string" && health.bridgeEpochId.length > 0) {
        bridgeEpochId = health.bridgeEpochId;
      }
    } catch {
      // Tolerate bridge down.
    }
    if (disposed || attempt !== playAttemptSeq) return;
    try {
      const st = await media.status();
      if (disposed || attempt !== playAttemptSeq) return;
      if (typeof st.bridgeEpochId === "string" && st.bridgeEpochId.length > 0) {
        bridgeEpochId = st.bridgeEpochId;
      }
      if (typeof st.committedQueueRev === "number" && Number.isFinite(st.committedQueueRev) && st.committedQueueRev >= 0) {
        committedQueueRev = Math.round(st.committedQueueRev);
      }
      volume = clampVolumePct(st.volume);
      if (st.playing && st.paused) {
        status = "paused";
      } else if (st.playing) {
        status = st.buffering ? "buffering" : "playing";
      } else if (st.buffering) {
        status = "buffering";
      } else if (st.ended) {
        status = "ended";
      }
      const safePos =
        typeof st.positionMs === "number" && Number.isFinite(st.positionMs) && st.positionMs >= 0
          ? Math.round(st.positionMs)
          : 0;
      const safeDur =
        typeof st.durationMs === "number" && Number.isFinite(st.durationMs) && st.durationMs > 0
          ? Math.round(st.durationMs)
          : undefined;
      progressBus.publishPoll(safePos, safeDur);
      notify();
    } catch {
      // Tolerate bridge down: keep local state.
    }
  }

  function restorePersistedQueue(snapshot: StoredQueueSnapshot): void {
    if (disposed || !snapshot || !Array.isArray(snapshot.entries)) return;
    const entries: QueueEntry[] = [];
    const seenIds = new Set<string>();
    for (let i = 0; i < snapshot.entries.length; i++) {
      const raw: unknown = snapshot.entries[i];
      if (raw === null || typeof raw !== "object") continue;
      const rec = raw as Record<string, unknown>;
      const track = parseTrack(rec.track);
      if (!track) continue;
      let entryId = typeof rec.entryId === "string" && rec.entryId.trim().length > 0 ? rec.entryId.trim() : "";
      if (!entryId || seenIds.has(entryId)) entryId = nextEntryId();
      seenIds.add(entryId);
      usedEntryIds.add(entryId);
      entries.push({ entryId, track, source: rec.source === "radio" ? "radio" : "user" });
    }

    queue = entries;
    queueGen += 1;
    activeSource = undefined;
    undoRecords.clear();
    lastUndo = null;

    let active: string | null = null;
    const savedActiveId =
      typeof snapshot.activeEntryId === "string" && snapshot.activeEntryId.trim().length > 0
        ? snapshot.activeEntryId.trim()
        : null;
    if (savedActiveId !== null) {
      const match = entries.find((entry) => entry.entryId === savedActiveId);
      if (match) active = match.entryId;
    }
    if (active === null && entries.length > 0) {
      const rawIndex = snapshot.activeIndex;
      if (
        typeof rawIndex === "number" &&
        Number.isFinite(rawIndex) &&
        rawIndex >= 0 &&
        Math.trunc(rawIndex) < entries.length
      ) {
        active = entries[Math.trunc(rawIndex)].entryId;
      }
    }
    if (active === null && entries.length > 0) {
      const extraVideoIdRaw = (snapshot as { activeVideoId?: unknown }).activeVideoId;
      const extraVideoId = typeof extraVideoIdRaw === "string" ? extraVideoIdRaw.trim() : "";
      if (extraVideoId) {
        const match = entries.find((entry) => entry.track.videoId === extraVideoId);
        if (match) active = match.entryId;
      }
    }
    if (active === null && entries.length > 0) {
      active = entries[0].entryId;
    }
    activeEntryId = active;

    if (status !== "idle" && status !== "ended") {
      status = "idle";
      error = null;
    }

    const activeEntry = active !== null ? entries.find((entry) => entry.entryId === active) ?? null : null;
    const duration = activeEntry !== null ? trackDurationMs(activeEntry.track) : 0;
    progressBus.reset(duration);
    const rawPos = snapshot.positionMs;
    if (typeof rawPos === "number" && Number.isFinite(rawPos) && rawPos > 0) {
      const pos = Math.round(rawPos);
      progressBus.publishPoll(duration > 0 && pos > duration ? duration : pos, duration);
    }
    notify();
  }

  function getHistory(): readonly QueueEntry[] {
    return history.slice();
  }

  function getAutoplaySimilar(): boolean {
    return autoplaySimilar;
  }

  function setAutoplaySimilar(enabled: boolean): void {
    if (disposed) return;
    const nextValue = enabled === true;
    if (autoplaySimilar === nextValue) return;
    autoplaySimilar = nextValue;
    notify();
  }

  function dispose(): void {
    if (disposed) return;
    persistActiveResume();
    disposed = true;
    cancelActiveAttempt();
    unsubscribeProgress();
    listeners.clear();
    undoRecords.clear();
    if (ownsProgressBus) {
      const bus = progressBus as ProgressBus & { dispose?: () => void };
      if (typeof bus.dispose === "function") bus.dispose();
    }
  }

  return {
    getSnapshot,
    subscribe(listener: (snap: PlaybackSnapshotV2) => void): () => void {
      if (disposed) return () => {};
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    hydrateFromBridge,
    restorePersistedQueue,
    playNow,
    selectEntry,
    enqueueNext,
    enqueueEnd,
    moveEntry,
    removeEntry,
    clearUpNext,
    moveEntryTo,
    undoRemove,
    getHistory,
    getAutoplaySimilar,
    setAutoplaySimilar,
    getMode,
    getPlaybackRate,
    setPlaybackRate,
    handoffMode,
    retryActive,
    fallbackToOffline,
    togglePlayPause,
    pause,
    next,
    prev,
    seekTo,
    setVolume,
    toggleMute,
    setRepeat,
    toggleShuffle,
    clearError,
    dispose,
  };
}

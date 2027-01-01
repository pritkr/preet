// Typed defensive HTTP client for the mounted `/downloads/*` bridge routes.
// Zero node:* imports. Safe in NSH QuickJS and Bun.
// Handles enqueue/list/pause/resume/retry/remove/purge/subtitles and HTTP 507 quota errors.
// Malformed wire items are dropped; secrets/signed URLs are redacted from errors.

export type DownloadAudioQuality = "low" | "medium" | "high" | "opus";
export type DownloadMediaKind = "audio" | "video";
export type DownloadVideoQuality = "360p" | "480p" | "720p" | "1080p" | "1440p" | "2160p";
export type DownloadSubtitleFormat = "vtt" | "srt";
export type DownloadStatus = "queued" | "downloading" | "completed" | "failed" | "paused";

export interface DownloadTrackMeta {
  readonly videoId: string;
  readonly title: string;
  readonly artist: string;
  readonly album?: string;
  readonly artworkUrl?: string;
  readonly durationSec?: number;
}

export interface DownloadRecord {
  readonly videoId: string;
  readonly track: DownloadTrackMeta;
  readonly status: DownloadStatus;
  readonly progressPct: number;
  readonly bytesDownloaded?: number;
  readonly totalBytes?: number;
  readonly error?: string;
  readonly addedAtMs: number;
  readonly updatedAtMs: number;
  readonly mediaKind?: DownloadMediaKind;
  readonly videoQuality?: DownloadVideoQuality;
  readonly subtitleLangs?: readonly string[];
  readonly subtitleFormat?: DownloadSubtitleFormat;
  readonly subtitlesReady?: boolean;
}

export interface DownloadQuotaSummary {
  readonly usedBytes: number;
  readonly maxBytes: number;
  readonly remainingBytes: number;
  readonly activeCount: number;
  readonly pausedCount: number;
  readonly failedCount: number;
  readonly completedCount: number;
}

export interface DownloadsListResponse {
  readonly downloads: DownloadRecord[];
  readonly quota: DownloadQuotaSummary;
}

export interface EnqueueDownloadInput {
  readonly videoId: string;
  readonly title?: string | null;
  readonly artist?: string | null;
  readonly album?: string | null;
  readonly artworkUrl?: string | null;
  readonly thumbnailUrl?: string | null;
  readonly durationMs?: number | null;
  readonly quality?: DownloadAudioQuality;
  readonly mediaKind?: DownloadMediaKind;
  readonly videoQuality?: DownloadVideoQuality;
  readonly subtitleLangs?: readonly string[];
  readonly subtitleFormat?: DownloadSubtitleFormat;
  readonly streamUrl?: string;
}

export interface PurgeDownloadsInput {
  readonly failed?: boolean;
  readonly staleParts?: boolean;
  readonly completed?: boolean;
}

export interface PurgeDownloadsResult {
  readonly removedRecords: number;
  readonly removedFiles: number;
  readonly reclaimedBytes: number;
}

export interface SubtitleFetchResult {
  readonly content: string;
  readonly contentType: string;
}

export type DownloadsErrorCode =
  | "quota_exceeded"
  | "not_found"
  | "conflict"
  | "bad_request"
  | "http_error"
  | "malformed_response"
  | "validation"
  | "aborted"
  | "timeout";

export class DownloadsClientError extends Error {
  readonly status: number;
  readonly code: DownloadsErrorCode;
  readonly isQuotaExceeded: boolean;

  constructor(message: string, status: number, code: DownloadsErrorCode) {
    super(message);
    this.name = "DownloadsClientError";
    this.status = status;
    this.code = code;
    this.isQuotaExceeded = status === 507 || code === "quota_exceeded";
  }
}

export function isQuotaExceededError(err: unknown): err is DownloadsClientError {
  return err instanceof DownloadsClientError && err.isQuotaExceeded;
}

export interface DownloadsClientOptions {
  readonly baseUrl: string;
  readonly token?: string;
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
  readonly subtitleCacheMaxEntries?: number;
  readonly subtitleCacheTtlMs?: number;
  readonly now?: () => number;
}

export interface DownloadsClient {
  list(signal?: AbortSignal): Promise<DownloadsListResponse>;
  enqueue(input: EnqueueDownloadInput, signal?: AbortSignal): Promise<DownloadRecord>;
  pause(videoId: string, signal?: AbortSignal): Promise<DownloadRecord>;
  resume(videoId: string, signal?: AbortSignal): Promise<DownloadRecord>;
  retry(videoId: string, signal?: AbortSignal): Promise<DownloadRecord>;
  remove(videoId: string, signal?: AbortSignal): Promise<boolean>;
  purge(options?: PurgeDownloadsInput, signal?: AbortSignal): Promise<PurgeDownloadsResult>;
  fetchSubtitle(videoId: string, lang: string, signal?: AbortSignal): Promise<SubtitleFetchResult>;
  getStreamUrl(videoId: string): string;
  getSubtitleUrl(videoId: string, lang: string): string;
  clearCache(): void;
  dispose(): void;
}

export const DEFAULT_DOWNLOADS_TIMEOUT_MS = 10_000;
export const DEFAULT_SUBTITLE_CACHE_MAX_ENTRIES = 32;
export const DEFAULT_SUBTITLE_CACHE_TTL_MS = 300_000;
const MAX_TIMEOUT_MS = 60_000;

const MAX_ID_LEN = 64;
const MAX_TEXT_LEN = 512;
const MAX_URL_LEN = 2048;
const MAX_ERROR_LEN = 200;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const CONTROL_OR_SPACE_RE = /[\u0000-\u001f\u007f\s]/;
const ABSOLUTE_URL_RE = /^https?:\/\//i;
const SIGNED_URL_QUERY_RE = /https?:\/\/[^\s"'<>]+/gi;
const BEARER_OR_SECRET_RE = /\b(Bearer\s+[A-Za-z0-9._~+/=-]+|SAPISID[=:]\S+|token[=:]\S+|cookie[=:]\S+)/gi;

const STATUS_VALUES: readonly DownloadStatus[] = [
  "queued",
  "downloading",
  "completed",
  "failed",
  "paused",
];
const MEDIA_KINDS: readonly DownloadMediaKind[] = ["audio", "video"];
const VIDEO_QUALITIES: readonly DownloadVideoQuality[] = [
  "360p",
  "480p",
  "720p",
  "1080p",
  "1440p",
  "2160p",
];
const SUBTITLE_FORMATS: readonly DownloadSubtitleFormat[] = ["vtt", "srt"];
const SUBTITLE_LANG_RE = /^[a-zA-Z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown, maxLen: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || CONTROL_CHAR_RE.test(trimmed)) return undefined;
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

function asFiniteNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return undefined;
}

function asNonNegativeInt(value: unknown): number {
  const num = asFiniteNumber(value);
  if (num === undefined || num <= 0) return 0;
  return Math.floor(num);
}

function asSafeUrl(value: unknown): string | undefined {
  const raw = asString(value, MAX_URL_LEN);
  if (!raw || CONTROL_OR_SPACE_RE.test(raw)) return undefined;
  if (raw.startsWith("/") && !raw.startsWith("//")) return raw;
  if (ABSOLUTE_URL_RE.test(raw)) return raw;
  return undefined;
}

function redactErrorDetail(raw: string): string {
  const cleaned = raw
    .replace(SIGNED_URL_QUERY_RE, "[url]")
    .replace(BEARER_OR_SECRET_RE, "[redacted]")
    .replace(CONTROL_CHAR_RE, " ")
    .trim();
  return cleaned.length > MAX_ERROR_LEN ? cleaned.slice(0, MAX_ERROR_LEN) : cleaned;
}

function stripTrailingSlashes(raw: string): string {
  return raw.trim().replace(/\/+$/, "");
}

function encodeSegment(raw: string): string {
  return encodeURIComponent(typeof raw === "string" ? raw : "");
}

function requireNonEmptySegment(value: string, label: string): string {
  const clean = typeof value === "string" ? value.trim() : "";
  if (!clean || clean.includes("/") || clean.includes("\\") || CONTROL_CHAR_RE.test(clean)) {
    throw new DownloadsClientError(`Invalid ${label}.`, 400, "validation");
  }
  return clean;
}

function requireSubtitleLang(lang: string): string {
  const clean = requireNonEmptySegment(lang, "subtitle language");
  if (!SUBTITLE_LANG_RE.test(clean)) {
    throw new DownloadsClientError("Invalid subtitle language.", 400, "validation");
  }
  return clean;
}

function errorCodeForStatus(status: number): DownloadsErrorCode {
  if (status === 507) return "quota_exceeded";
  if (status === 404) return "not_found";
  if (status === 409) return "conflict";
  if (status === 400) return "bad_request";
  return "http_error";
}

function errorDetailFromBody(text: string): string {
  if (!text) return "";
  try {
    const parsed: unknown = JSON.parse(text);
    const rec = asRecord(parsed);
    if (!rec) return "";
    return typeof rec.error === "string" ? redactErrorDetail(rec.error) : "";
  } catch {
    return "";
  }
}

export function mapDownloadRecord(raw: unknown): DownloadRecord | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const videoId = asString(rec.videoId, MAX_ID_LEN);
  if (!videoId) return null;
  const statusRaw = rec.status;
  if (typeof statusRaw !== "string" || !(STATUS_VALUES as readonly string[]).includes(statusRaw)) {
    return null;
  }

  const trackRec = asRecord(rec.track);
  const trackVideoId = asString(trackRec?.videoId, MAX_ID_LEN) ?? videoId;
  const title = asString(trackRec?.title, MAX_TEXT_LEN) ?? videoId;
  const artist = asString(trackRec?.artist, MAX_TEXT_LEN) ?? "Unknown artist";
  const album = asString(trackRec?.album, MAX_TEXT_LEN);
  const artworkUrl = asSafeUrl(trackRec?.artworkUrl);
  const durationRaw = asFiniteNumber(trackRec?.durationSec);
  const durationSec = durationRaw !== undefined && durationRaw > 0 ? durationRaw : undefined;

  const progressRaw = asFiniteNumber(rec.progressPct) ?? 0;
  const progressPct = Math.max(0, Math.min(100, progressRaw));
  const bytesDownloadedRaw = asFiniteNumber(rec.bytesDownloaded);
  const bytesDownloaded =
    bytesDownloadedRaw !== undefined && bytesDownloadedRaw >= 0
      ? Math.floor(bytesDownloadedRaw)
      : undefined;
  const totalBytesRaw = asFiniteNumber(rec.totalBytes);
  const totalBytes =
    totalBytesRaw !== undefined && totalBytesRaw >= 0 ? Math.floor(totalBytesRaw) : undefined;
  const error = typeof rec.error === "string" ? redactErrorDetail(rec.error) || undefined : undefined;
  const addedAtMs = asNonNegativeInt(rec.addedAtMs);
  const updatedAtMs = asNonNegativeInt(rec.updatedAtMs);

  const mediaKind =
    typeof rec.mediaKind === "string" && (MEDIA_KINDS as readonly string[]).includes(rec.mediaKind)
      ? (rec.mediaKind as DownloadMediaKind)
      : undefined;
  const videoQuality =
    typeof rec.videoQuality === "string" &&
    (VIDEO_QUALITIES as readonly string[]).includes(rec.videoQuality)
      ? (rec.videoQuality as DownloadVideoQuality)
      : undefined;
  const subtitleFormat =
    typeof rec.subtitleFormat === "string" &&
    (SUBTITLE_FORMATS as readonly string[]).includes(rec.subtitleFormat)
      ? (rec.subtitleFormat as DownloadSubtitleFormat)
      : undefined;
  let subtitleLangs: string[] | undefined;
  if (Array.isArray(rec.subtitleLangs)) {
    const valid: string[] = [];
    for (const item of rec.subtitleLangs) {
      if (typeof item === "string") {
        const trimmed = item.trim();
        if (SUBTITLE_LANG_RE.test(trimmed) && !valid.includes(trimmed)) {
          valid.push(trimmed);
        }
      }
    }
    subtitleLangs = valid;
  }
  const subtitlesReady = typeof rec.subtitlesReady === "boolean" ? rec.subtitlesReady : undefined;

  return {
    videoId,
    track: {
      videoId: trackVideoId,
      title,
      artist,
      ...(album !== undefined ? { album } : {}),
      ...(artworkUrl !== undefined ? { artworkUrl } : {}),
      ...(durationSec !== undefined ? { durationSec } : {}),
    },
    status: statusRaw as DownloadStatus,
    progressPct,
    ...(bytesDownloaded !== undefined ? { bytesDownloaded } : {}),
    ...(totalBytes !== undefined ? { totalBytes } : {}),
    ...(error !== undefined ? { error } : {}),
    addedAtMs,
    updatedAtMs,
    ...(mediaKind !== undefined ? { mediaKind } : {}),
    ...(videoQuality !== undefined ? { videoQuality } : {}),
    ...(subtitleLangs !== undefined ? { subtitleLangs } : {}),
    ...(subtitleFormat !== undefined ? { subtitleFormat } : {}),
    ...(subtitlesReady !== undefined ? { subtitlesReady } : {}),
  };
}

export function mapDownloadQuotaSummary(raw: unknown): DownloadQuotaSummary {
  const rec = asRecord(raw);
  const usedBytes = asNonNegativeInt(rec?.usedBytes);
  const maxBytes = asNonNegativeInt(rec?.maxBytes);
  const remainingRaw = asFiniteNumber(rec?.remainingBytes);
  const remainingBytes =
    remainingRaw !== undefined && remainingRaw >= 0
      ? Math.floor(remainingRaw)
      : Math.max(0, maxBytes - usedBytes);
  return {
    usedBytes,
    maxBytes,
    remainingBytes,
    activeCount: asNonNegativeInt(rec?.activeCount),
    pausedCount: asNonNegativeInt(rec?.pausedCount),
    failedCount: asNonNegativeInt(rec?.failedCount),
    completedCount: asNonNegativeInt(rec?.completedCount),
  };
}

function resolveTimeoutMs(raw: number | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) {
    throw new DownloadsClientError("timeoutMs must be a positive finite number.", 0, "validation");
  }
  return Math.min(Math.floor(raw), MAX_TIMEOUT_MS);
}

function resolveCacheMaxEntries(raw: number | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0) {
    throw new DownloadsClientError(
      "subtitleCacheMaxEntries must be a non-negative integer.",
      0,
      "validation",
    );
  }
  return raw;
}

function resolveCacheTtlMs(raw: number | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) {
    throw new DownloadsClientError(
      "subtitleCacheTtlMs must be a positive finite number.",
      0,
      "validation",
    );
  }
  return Math.floor(raw);
}

interface CacheEntry<T> {
  readonly value: T;
  readonly expiresAt: number;
}

interface BoundedCache<T> {
  get(key: string): { hit: true; value: T } | { hit: false };
  set(key: string, value: T): void;
  deleteByPrefix(prefix: string): void;
  clear(): void;
}

function createBoundedCache<T>(
  maxEntries: number,
  ttlMs: number,
  now: () => number,
): BoundedCache<T> {
  const entries = new Map<string, CacheEntry<T>>();

  function pruneExpired(ts: number): void {
    for (const [key, entry] of entries) {
      if (entry.expiresAt <= ts) {
        entries.delete(key);
      }
    }
  }

  return {
    get(key: string): { hit: true; value: T } | { hit: false } {
      if (maxEntries === 0) return { hit: false };
      const entry = entries.get(key);
      if (!entry) return { hit: false };
      if (entry.expiresAt <= now()) {
        entries.delete(key);
        return { hit: false };
      }
      entries.delete(key);
      entries.set(key, entry);
      return { hit: true, value: entry.value };
    },

    set(key: string, value: T): void {
      if (maxEntries === 0) return;
      const ts = now();
      if (entries.has(key)) {
        entries.delete(key);
      } else if (entries.size >= maxEntries) {
        pruneExpired(ts);
        while (entries.size >= maxEntries) {
          const oldest = entries.keys().next();
          if (oldest.done) break;
          entries.delete(oldest.value);
        }
      }
      entries.set(key, { value, expiresAt: ts + ttlMs });
    },

    deleteByPrefix(prefix: string): void {
      for (const key of entries.keys()) {
        if (key.startsWith(prefix)) {
          entries.delete(key);
        }
      }
    },

    clear(): void {
      entries.clear();
    },
  };
}

interface ActiveDownloadRequest {
  readonly controller: AbortController;
  timedOut: boolean;
  abortedByCaller: boolean;
  abortedByDispose: boolean;
  cleanup: () => void;
}

export function createDownloadsClient(options: DownloadsClientOptions): DownloadsClient {
  const baseUrl = stripTrailingSlashes(typeof options.baseUrl === "string" ? options.baseUrl : "");
  const token = typeof options.token === "string" ? options.token.trim() : "";
  const defaultTimeoutMs = resolveTimeoutMs(options.timeoutMs, DEFAULT_DOWNLOADS_TIMEOUT_MS);
  const subtitleCacheMaxEntries = resolveCacheMaxEntries(
    options.subtitleCacheMaxEntries,
    DEFAULT_SUBTITLE_CACHE_MAX_ENTRIES,
  );
  const subtitleCacheTtlMs = resolveCacheTtlMs(
    options.subtitleCacheTtlMs,
    DEFAULT_SUBTITLE_CACHE_TTL_MS,
  );
  const now = options.now ?? Date.now;
  const fetchImpl: typeof fetch = options.fetchImpl ?? fetch;

  const subtitleCache = createBoundedCache<SubtitleFetchResult>(
    subtitleCacheMaxEntries,
    subtitleCacheTtlMs,
    now,
  );
  const activeRequests = new Set<ActiveDownloadRequest>();
  let disposed = false;

  const urlFor = (path: string): string => `${baseUrl}${path}`;

  const authHeaders = (accept: string): Record<string, string> => {
    const headers: Record<string, string> = { Accept: accept };
    if (token) headers.Authorization = `Bearer ${token}`;
    return headers;
  };

  const toAbortError = (
    active: ActiveDownloadRequest,
    callerSignal: AbortSignal | undefined,
  ): DownloadsClientError | null => {
    if (active.timedOut) {
      return new DownloadsClientError(
        `Downloads request timed out after ${defaultTimeoutMs}ms.`,
        0,
        "timeout",
      );
    }
    if (active.abortedByDispose) {
      return new DownloadsClientError("Downloads client has been disposed.", 0, "aborted");
    }
    if (active.abortedByCaller || callerSignal?.aborted) {
      return new DownloadsClientError("Downloads request was aborted.", 0, "aborted");
    }
    return null;
  };

  const beginRequest = (callerSignal?: AbortSignal): ActiveDownloadRequest => {
    if (disposed) {
      throw new DownloadsClientError("Downloads client has been disposed.", 0, "aborted");
    }
    if (callerSignal?.aborted) {
      throw new DownloadsClientError("Downloads request was aborted.", 0, "aborted");
    }

    const controller = new AbortController();
    let cleanedUp = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const onCallerAbort = (): void => {
      active.abortedByCaller = true;
      try {
        controller.abort();
      } catch {
        // Ignore abort races.
      }
    };

    const active: ActiveDownloadRequest = {
      controller,
      timedOut: false,
      abortedByCaller: false,
      abortedByDispose: false,
      cleanup: () => {
        if (cleanedUp) return;
        cleanedUp = true;
        if (timer !== undefined) {
          clearTimeout(timer);
          timer = undefined;
        }
        if (callerSignal) {
          callerSignal.removeEventListener("abort", onCallerAbort);
        }
        activeRequests.delete(active);
      },
    };

    activeRequests.add(active);
    if (callerSignal) {
      callerSignal.addEventListener("abort", onCallerAbort, { once: true });
    }
    timer = setTimeout(() => {
      active.timedOut = true;
      try {
        controller.abort();
      } catch {
        // Ignore abort races.
      }
    }, defaultTimeoutMs);

    return active;
  };

  const toHttpError = async (res: Response, fallbackPrefix: string): Promise<DownloadsClientError> => {
    const status = typeof res.status === "number" ? res.status : 0;
    const code = errorCodeForStatus(status);
    let detail = "";
    try {
      detail = errorDetailFromBody(await res.text());
    } catch {
      detail = "";
    }
    if (status === 507) {
      return new DownloadsClientError(
        detail || "Offline storage quota exceeded.",
        507,
        "quota_exceeded",
      );
    }
    return new DownloadsClientError(
      detail ? `${fallbackPrefix} (${status}): ${detail}` : `${fallbackPrefix} (${status})`,
      status,
      code,
    );
  };

  const requestJson = async (
    method: string,
    path: string,
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<unknown> => {
    const active = beginRequest(signal);
    const headers = authHeaders("application/json");
    const init: RequestInit = { method, headers, signal: active.controller.signal };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }
    try {
      let res: Response;
      try {
        res = await fetchImpl(urlFor(path), init);
      } catch (err) {
        const abortErr = toAbortError(active, signal);
        if (abortErr) throw abortErr;
        throw err;
      }
      const preReadAbort = toAbortError(active, signal);
      if (preReadAbort) throw preReadAbort;
      const status = typeof res.status === "number" ? res.status : 0;
      const ok = typeof res.ok === "boolean" ? res.ok : status >= 200 && status < 300;
      if (!ok) {
        const httpErr = await toHttpError(res, "Downloads request failed");
        const abortErr = toAbortError(active, signal);
        if (abortErr) throw abortErr;
        throw httpErr;
      }
      let text = "";
      try {
        text = await res.text();
      } catch {
        const abortErr = toAbortError(active, signal);
        if (abortErr) throw abortErr;
        return null;
      }
      const postReadAbort = toAbortError(active, signal);
      if (postReadAbort) throw postReadAbort;
      if (!text) return null;
      try {
        return JSON.parse(text) as unknown;
      } catch {
        return null;
      }
    } finally {
      active.cleanup();
    }
  };

  const expectRecord = (raw: unknown, label: string): DownloadRecord => {
    const rec = asRecord(raw);
    if (!rec) {
      throw new DownloadsClientError(`Malformed ${label} response.`, 0, "malformed_response");
    }
    if (rec.ok === false) {
      const msg = typeof rec.error === "string" ? redactErrorDetail(rec.error) : "";
      throw new DownloadsClientError(
        msg || `Downloads ${label} failed.`,
        0,
        "http_error",
      );
    }
    const record = mapDownloadRecord(rec.record ?? rec);
    if (!record) {
      throw new DownloadsClientError(`Malformed ${label} record.`, 0, "malformed_response");
    }
    return record;
  };

  const list = async (signal?: AbortSignal): Promise<DownloadsListResponse> => {
    const raw = await requestJson("GET", "/downloads", undefined, signal);
    const rec = asRecord(raw);
    if (!rec || rec.ok === false) {
      return {
        downloads: [],
        quota: mapDownloadQuotaSummary(null),
      };
    }
    const items = Array.isArray(rec.downloads) ? rec.downloads : [];
    const downloads: DownloadRecord[] = [];
    for (const item of items) {
      const mapped = mapDownloadRecord(item);
      if (mapped) downloads.push(mapped);
    }
    return {
      downloads,
      quota: mapDownloadQuotaSummary(rec.quota),
    };
  };

  const enqueue = async (
    input: EnqueueDownloadInput,
    signal?: AbortSignal,
  ): Promise<DownloadRecord> => {
    const videoId = requireNonEmptySegment(input.videoId, "videoId");
    const payload: Record<string, unknown> = { videoId };
    if (input.title !== undefined) payload.title = input.title;
    if (input.artist !== undefined) payload.artist = input.artist;
    if (input.album !== undefined) payload.album = input.album;
    if (input.artworkUrl !== undefined) payload.artworkUrl = input.artworkUrl;
    if (input.thumbnailUrl !== undefined) payload.thumbnailUrl = input.thumbnailUrl;
    if (input.durationMs !== undefined) payload.durationMs = input.durationMs;
    if (input.quality !== undefined) payload.quality = input.quality;
    if (input.mediaKind !== undefined) payload.mediaKind = input.mediaKind;
    if (input.videoQuality !== undefined) payload.videoQuality = input.videoQuality;
    if (input.subtitleLangs !== undefined) payload.subtitleLangs = [...input.subtitleLangs];
    if (input.subtitleFormat !== undefined) payload.subtitleFormat = input.subtitleFormat;
    if (input.streamUrl !== undefined) payload.streamUrl = input.streamUrl;
    const raw = await requestJson("POST", "/downloads", payload, signal);
    return expectRecord(raw, "enqueue");
  };

  const pause = async (videoId: string, signal?: AbortSignal): Promise<DownloadRecord> => {
    const cleanId = requireNonEmptySegment(videoId, "videoId");
    const raw = await requestJson(
      "POST",
      `/downloads/${encodeSegment(cleanId)}/pause`,
      undefined,
      signal,
    );
    return expectRecord(raw, "pause");
  };

  const resume = async (videoId: string, signal?: AbortSignal): Promise<DownloadRecord> => {
    const cleanId = requireNonEmptySegment(videoId, "videoId");
    const raw = await requestJson(
      "POST",
      `/downloads/${encodeSegment(cleanId)}/resume`,
      undefined,
      signal,
    );
    return expectRecord(raw, "resume");
  };

  const retry = async (videoId: string, signal?: AbortSignal): Promise<DownloadRecord> => {
    const cleanId = requireNonEmptySegment(videoId, "videoId");
    const raw = await requestJson(
      "POST",
      `/downloads/${encodeSegment(cleanId)}/retry`,
      undefined,
      signal,
    );
    return expectRecord(raw, "retry");
  };

  const remove = async (videoId: string, signal?: AbortSignal): Promise<boolean> => {
    const cleanId = requireNonEmptySegment(videoId, "videoId");
    const raw = await requestJson(
      "DELETE",
      `/downloads/${encodeSegment(cleanId)}`,
      undefined,
      signal,
    );
    const rec = asRecord(raw);
    if (rec && rec.ok === false) {
      const msg = typeof rec.error === "string" ? redactErrorDetail(rec.error) : "";
      throw new DownloadsClientError(msg || "Couldn't remove download.", 0, "http_error");
    }
    const deleted = rec?.deleted === true;
    if (deleted) {
      subtitleCache.deleteByPrefix(`${cleanId}:`);
    }
    return deleted;
  };

  const purge = async (
    input: PurgeDownloadsInput = {},
    signal?: AbortSignal,
  ): Promise<PurgeDownloadsResult> => {
    const payload: Record<string, boolean> = {};
    if (typeof input.failed === "boolean") payload.failed = input.failed;
    if (typeof input.staleParts === "boolean") payload.staleParts = input.staleParts;
    if (typeof input.completed === "boolean") payload.completed = input.completed;
    const raw = await requestJson("POST", "/downloads/purge", payload, signal);
    const rec = asRecord(raw);
    if (!rec || rec.ok === false) {
      const msg = typeof rec?.error === "string" ? redactErrorDetail(rec.error) : "";
      throw new DownloadsClientError(msg || "Couldn't purge downloads.", 0, "http_error");
    }
    subtitleCache.clear();
    return {
      removedRecords: asNonNegativeInt(rec.removedRecords),
      removedFiles: asNonNegativeInt(rec.removedFiles),
      reclaimedBytes: asNonNegativeInt(rec.reclaimedBytes),
    };
  };

  const fetchSubtitle = async (
    videoId: string,
    lang: string,
    signal?: AbortSignal,
  ): Promise<SubtitleFetchResult> => {
    if (disposed) {
      throw new DownloadsClientError("Downloads client has been disposed.", 0, "aborted");
    }
    const cleanId = requireNonEmptySegment(videoId, "videoId");
    const cleanLang = requireSubtitleLang(lang);
    const cacheKey = `${cleanId}:${cleanLang}`;
    const cached = subtitleCache.get(cacheKey);
    if (cached.hit) return { ...cached.value };

    const active = beginRequest(signal);
    const path = `/downloads/${encodeSegment(cleanId)}/subtitles/${encodeSegment(cleanLang)}`;
    try {
      let res: Response;
      try {
        res = await fetchImpl(urlFor(path), {
          method: "GET",
          headers: authHeaders("text/vtt, application/x-subrip, text/plain"),
          signal: active.controller.signal,
        });
      } catch (err) {
        const abortErr = toAbortError(active, signal);
        if (abortErr) throw abortErr;
        throw err;
      }
      const preReadAbort = toAbortError(active, signal);
      if (preReadAbort) throw preReadAbort;
      const status = typeof res.status === "number" ? res.status : 0;
      const ok = typeof res.ok === "boolean" ? res.ok : status >= 200 && status < 300;
      if (!ok) {
        const httpErr = await toHttpError(res, "Subtitle request failed");
        const abortErr = toAbortError(active, signal);
        if (abortErr) throw abortErr;
        throw httpErr;
      }
      const contentType = res.headers?.get("content-type") ?? "text/plain";
      let content = "";
      try {
        content = await res.text();
      } catch (err) {
        const abortErr = toAbortError(active, signal);
        if (abortErr) throw abortErr;
        throw err;
      }
      const postReadAbort = toAbortError(active, signal);
      if (postReadAbort) throw postReadAbort;
      const result: SubtitleFetchResult = { content, contentType };
      if (!disposed) {
        subtitleCache.set(cacheKey, result);
      }
      return { ...result };
    } finally {
      active.cleanup();
    }
  };

  const getStreamUrl = (videoId: string): string =>
    `${baseUrl}/downloads/${encodeSegment(videoId)}/stream`;

  const getSubtitleUrl = (videoId: string, lang: string): string =>
    `${baseUrl}/downloads/${encodeSegment(videoId)}/subtitles/${encodeSegment(lang)}`;

  const clearCache = (): void => {
    subtitleCache.clear();
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    const pending = Array.from(activeRequests);
    for (const active of pending) {
      active.abortedByDispose = true;
      active.cleanup();
      try {
        active.controller.abort();
      } catch {
        // Ignore abort races.
      }
    }
    activeRequests.clear();
    subtitleCache.clear();
  };

  return {
    list,
    enqueue,
    pause,
    resume,
    retry,
    remove,
    purge,
    fetchSubtitle,
    getStreamUrl,
    getSubtitleUrl,
    clearCache,
    dispose,
  };
}

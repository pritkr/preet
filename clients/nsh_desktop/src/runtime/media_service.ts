// Loopback media service client for Preet desktop v1 (frozen MediaServiceClient).
// Zero node:* imports. Safe in NSH QuickJS and Bun.
// Injects the per-session bearer token on every request; never logs or echoes it.

import type {
  BridgeHealth,
  BridgeStatus,
  MediaServiceClient,
  MediaServiceOptions,
  PlayStreamRequest,
} from "../model/v1_contracts";

export const DEFAULT_BRIDGE_PORT = 18923;
export const DEFAULT_MEDIA_TIMEOUT_MS = 8000;

// Strict YouTube video ID shape; rejects traversal, slashes, and control chars.
export const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

export interface ResumePosition {
  videoId: string;
  positionMs: number;
  durationMs: number | null;
  updatedAtMs: number;
}

export interface DownloadTrackInput {
  videoId: string;
  title: string;
  artist: string;
  album?: string;
  artworkUrl?: string;
  durationSec?: number;
}

export type MediaControlCommand =
  | { type: "play" | "pause" | "toggle" | "next" | "previous" | "stop" }
  | { type: "seek"; positionMs: number };

export type NowPlayingStatus = "idle" | "loading" | "playing" | "paused" | "error";

export interface NowPlayingMetadata {
  videoId: string | null;
  title: string;
  artist: string;
  album?: string;
  artworkUrl?: string;
  durationMs?: number;
  positionMs?: number;
  status: NowPlayingStatus;
}

export interface ConnectionState {
  online: boolean;
  lastErrorCode: string | null;
  lastSuccessAtMs: number | null;
  consecutiveFailures: number;
}

export interface ExtendedMediaServiceOptions extends MediaServiceOptions {
  maxRetries?: number;
  retryDelayMs?: number;
  onOfflineChange?: (offline: boolean) => void;
  onError?: (err: MediaServiceError) => void;
  accountId?: string | null;
}

export type CrossfadeCurve = "equal_power" | "s_curve" | "linear";

const VALID_CROSSFADE_CURVES: Readonly<Record<string, true>> = {
  equal_power: true,
  s_curve: true,
  linear: true,
};

export interface ExtendedMediaServiceClient extends MediaServiceClient {
  isOffline(): boolean;
  getConnectionState(): ConnectionState;
  setAccountHeader(accountId: string | null): void;
  setNowPlayingMetadata(meta: NowPlayingMetadata): Promise<void>;
  getNowPlayingMetadata(): NowPlayingMetadata | null;
  onMediaCommand(listener: (cmd: MediaControlCommand) => void): () => void;
  dispatchMediaCommand(cmd: MediaControlCommand): void;
  onNowPlayingChange(listener: (meta: NowPlayingMetadata) => void): () => void;
  setCrossfadeCurve(curve: CrossfadeCurve, crossfadeMs?: number): Promise<void>;
  getDownloadStreamUrl(videoId: string): string | null;
  getDownloads(signal?: AbortSignal): Promise<unknown[]>;
  startDownload(track: DownloadTrackInput, quality?: string): Promise<unknown>;
  removeDownload(videoId: string): Promise<void>;
  getResumePosition(videoId: string, signal?: AbortSignal): Promise<ResumePosition | null>;
  saveResumePosition(
    videoId: string,
    positionMs: number,
    durationMs?: number | null
  ): Promise<{ cleared: boolean }>;
}

export class MediaServiceError extends Error {
  readonly status: number | null;
  readonly code: string;

  constructor(message: string, status: number | null, code: string) {
    super(message);
    this.name = "MediaServiceError";
    this.status = status;
    this.code = code;
    try {
      Object.setPrototypeOf(this, MediaServiceError.prototype);
    } catch {
      // Ignore runtimes without a mutable prototype.
    }
  }
}

function readEnv(name: string): string | undefined {
  try {
    if (typeof process === "undefined" || process === null) return undefined;
    const env = process.env as unknown as Record<string, string | undefined> | undefined;
    if (!env) return undefined;
    const value = env[name];
    return typeof value === "string" ? value : undefined;
  } catch {
    return undefined;
  }
}

function defaultBaseUrl(): string {
  const rawPort = readEnv("PREET_BRIDGE_PORT");
  let port = DEFAULT_BRIDGE_PORT;
  if (rawPort && /^\d{1,5}$/.test(rawPort.trim())) {
    const parsed = Number(rawPort.trim());
    if (Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= 65535) port = parsed;
  }
  return `http://127.0.0.1:${port}`;
}

function isLoopbackHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return host === "127.0.0.1" || host === "localhost" || host === "::1";
}

function normalizeBaseUrl(raw: string | undefined): string {
  const fallback = defaultBaseUrl();
  if (typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (!trimmed || /[\r\n\u0000]/.test(trimmed)) return fallback;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:") return fallback;
    if (!isLoopbackHostname(parsed.hostname)) return fallback;
    if (parsed.username || parsed.password) return fallback;
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return fallback;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function nonNegativeInt(value: unknown, fallback: number): number {
  const num = finiteNumber(value);
  if (num === null || num < 0) return fallback;
  return Math.round(num);
}

function clampVolume(value: unknown, fallback: number): number {
  const num = finiteNumber(value);
  if (num === null) return fallback;
  if (num < 0) return 0;
  if (num > 200) return 200;
  return Math.round(num);
}

type AnyHeaders = RequestInit["headers"];

function copyHeaders(input: AnyHeaders): Record<string, string> {
  const out: Record<string, string> = {};
  const raw: unknown = input;
  if (raw === undefined || raw === null) return out;
  if (Array.isArray(raw)) {
    for (let i = 0; i < raw.length; i++) {
      const pair = raw[i] as unknown;
      if (Array.isArray(pair) && pair.length >= 2) {
        const key = pair[0];
        const value = pair[1];
        if (typeof key === "string" && typeof value === "string") out[key] = value;
      }
    }
    return out;
  }
  const maybeForEach = raw as { forEach?: unknown };
  if (typeof maybeForEach.forEach === "function") {
    (raw as { forEach: (cb: (value: string, key: string) => void) => void }).forEach((value, key) => {
      if (typeof key === "string" && typeof value === "string") out[key] = value;
    });
    return out;
  }
  if (typeof raw === "object") {
    const rec = raw as Record<string, unknown>;
    const keys = Object.keys(rec);
    for (let i = 0; i < keys.length; i++) {
      const value = rec[keys[i]];
      if (typeof value === "string") out[keys[i]] = value;
    }
  }
  return out;
}

function getHeader(headers: Record<string, string>, name: string): string | undefined {
  const lower = name.toLowerCase();
  const keys = Object.keys(headers);
  for (let i = 0; i < keys.length; i++) {
    if (keys[i].toLowerCase() === lower) return headers[keys[i]];
  }
  return undefined;
}

function setHeader(headers: Record<string, string>, name: string, value: string): void {
  const lower = name.toLowerCase();
  const keys = Object.keys(headers);
  for (let i = 0; i < keys.length; i++) {
    if (keys[i].toLowerCase() === lower) delete headers[keys[i]];
  }
  headers[name] = value;
}

function extractUserAgent(headers: Record<string, string> | undefined): string | undefined {
  if (!headers || typeof headers !== "object") return undefined;
  const raw = getHeader(headers, "user-agent");
  if (typeof raw !== "string") return undefined;
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  if (!cleaned) return undefined;
  return cleaned.length > 512 ? cleaned.slice(0, 512) : cleaned;
}

function sanitizeMessage(raw: string, token: string): string {
  let out = raw;
  if (token.length > 0) out = out.split(token).join("[redacted]");
  out = out
    .replace(/https?:\/\/[^\s"'<>]+/gi, "[redacted]")
    .replace(/\b(?:set-)?cookie["']?\s*[:=]\s*[^\r\n]+/gi, "[redacted]")
    .replace(/\b(bearer|basic)\s+[^\s,;"']+/gi, "$1 [redacted]")
    .replace(/\bsapisid(?:hash)?\b\s*[:=]?\s*[^\s,;"']*/gi, "[redacted]")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return out.length > 200 ? out.slice(0, 200) : out;
}

function isStreamExpiredErrorMessage(raw: string): boolean {
  const lower = raw.toLowerCase();
  if (
    lower.includes("/auth/innertube") ||
    lower.includes("account auth") ||
    lower.includes("cookie expired") ||
    lower.includes("sapisid")
  ) {
    return false;
  }
  return (
    lower.includes("googlevideo") ||
    lower.includes("signed url") ||
    lower.includes("signature") ||
    lower.includes("stream expired") ||
    lower.includes("url expired") ||
    lower.includes("expired url") ||
    lower.includes("premature eof")
  );
}

function codeForStatus(status: number, rawMessage = ""): string {
  if (status === 410) return "stream_expired";
  if (status === 403 && isStreamExpiredErrorMessage(rawMessage)) return "stream_expired";
  if (status === 401 || status === 403) return "auth";
  if (status === 400 || status === 422) return "bad_request";
  if (status === 409) return "conflict";
  if (status === 416) return "range";
  if (status === 502) return "upstream";
  return "http";
}

function defaultMessageForStatus(status: number, code = ""): string {
  if (code === "stream_expired") return "Audio stream URL expired.";
  if (status === 401 || status === 403) return "Audio service authentication failed.";
  if (status === 400 || status === 422) return "Audio service rejected the request.";
  if (status === 409) return "No active audio stream.";
  if (status === 416) return "Requested range not satisfiable.";
  if (status === 502) return "Audio playback failed.";
  return `Audio service request failed (HTTP ${status}).`;
}

function validatePath(path: string): void {
  if (typeof path !== "string" || path.length === 0 || path.charCodeAt(0) !== 47) {
    throw new MediaServiceError("Invalid request path.", null, "invalid_path");
  }
  if (
    path.startsWith("//") ||
    path.indexOf("\\") !== -1 ||
    path.indexOf("://") !== -1 ||
    /[\r\n\u0000]/.test(path)
  ) {
    throw new MediaServiceError("Invalid request path.", null, "invalid_path");
  }
}

function mapStatus(raw: unknown): BridgeStatus {
  const rec = asRecord(raw);
  if (!rec) {
    throw new MediaServiceError("Invalid response from audio service.", null, "invalid_body");
  }
  const epoch = typeof rec.bridgeEpochId === "string" ? rec.bridgeEpochId : "";
  const videoId =
    typeof rec.videoId === "string" && rec.videoId.trim().length > 0 ? rec.videoId.trim() : null;
  return {
    bridgeEpochId: epoch,
    committedQueueRev: nonNegativeInt(rec.committedQueueRev, 0),
    playing: rec.playing === true,
    paused: rec.paused === true,
    buffering: rec.buffering === true,
    ended: rec.ended === true,
    positionMs: nonNegativeInt(rec.positionMs, 0),
    durationMs: nonNegativeInt(rec.durationMs, 0),
    volume:
      finiteNumber(rec.volumePct) !== null
        ? clampVolume(rec.volumePct, 100)
        : clampVolume(rec.volume, 100),
    videoId,
  };
}

const MAX_ACCOUNT_ID_LEN = 128;
const MAX_METADATA_TEXT_LEN = 512;

function sanitizeAccountId(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (!cleaned) return null;
  return cleaned.length > MAX_ACCOUNT_ID_LEN ? cleaned.slice(0, MAX_ACCOUNT_ID_LEN) : cleaned;
}

function sanitizeMetadataText(raw: unknown, maxLen = MAX_METADATA_TEXT_LEN): string {
  if (typeof raw !== "string") return "";
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

function sanitizeArtworkUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;
    if (parsed.username || parsed.password) return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

const VALID_NOW_PLAYING_STATUSES: Readonly<Record<string, true>> = {
  idle: true,
  loading: true,
  playing: true,
  paused: true,
  error: true,
};

function sanitizeNowPlayingMetadata(meta: NowPlayingMetadata): NowPlayingMetadata {
  const videoIdRaw = meta && typeof meta.videoId === "string" ? sanitizeMetadataText(meta.videoId, 128) : "";
  const statusRaw = meta && typeof meta.status === "string" ? meta.status : "idle";
  const out: NowPlayingMetadata = {
    videoId: videoIdRaw.length > 0 ? videoIdRaw : null,
    title: sanitizeMetadataText(meta?.title),
    artist: sanitizeMetadataText(meta?.artist),
    status: VALID_NOW_PLAYING_STATUSES[statusRaw] ? (statusRaw as NowPlayingStatus) : "idle",
  };
  const album = sanitizeMetadataText(meta?.album);
  if (album.length > 0) out.album = album;
  const artworkUrl = sanitizeArtworkUrl(meta?.artworkUrl);
  if (artworkUrl !== undefined) out.artworkUrl = artworkUrl;
  const durationMs = finiteNumber(meta?.durationMs);
  if (durationMs !== null && durationMs >= 0) out.durationMs = Math.round(durationMs);
  const positionMs = finiteNumber(meta?.positionMs);
  if (positionMs !== null && positionMs >= 0) out.positionMs = Math.round(positionMs);
  return out;
}

function cloneNowPlayingMetadata(meta: NowPlayingMetadata): NowPlayingMetadata {
  const out: NowPlayingMetadata = {
    videoId: meta.videoId,
    title: meta.title,
    artist: meta.artist,
    status: meta.status,
  };
  if (meta.album !== undefined) out.album = meta.album;
  if (meta.artworkUrl !== undefined) out.artworkUrl = meta.artworkUrl;
  if (meta.durationMs !== undefined) out.durationMs = meta.durationMs;
  if (meta.positionMs !== undefined) out.positionMs = meta.positionMs;
  return out;
}

function requireVideoId(videoId: unknown): string {
  if (typeof videoId !== "string" || !VIDEO_ID_RE.test(videoId)) {
    throw new MediaServiceError("Invalid video ID.", null, "bad_request");
  }
  return videoId;
}

function normalizeResumePosition(raw: unknown, fallbackVideoId: string): ResumePosition | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const positionMs = finiteNumber(rec.positionMs);
  if (positionMs === null || positionMs < 0) return null;
  const durationRaw = finiteNumber(rec.durationMs);
  const durationMs = durationRaw !== null && durationRaw > 0 ? Math.round(durationRaw) : null;
  const updatedAtRaw = finiteNumber(rec.updatedAtMs);
  const updatedAtMs = updatedAtRaw !== null && updatedAtRaw >= 0 ? Math.round(updatedAtRaw) : 0;
  const videoId =
    typeof rec.videoId === "string" && VIDEO_ID_RE.test(rec.videoId) ? rec.videoId : fallbackVideoId;
  return {
    videoId,
    positionMs: Math.round(positionMs),
    durationMs,
    updatedAtMs,
  };
}

const VALID_SIMPLE_COMMANDS: Readonly<Record<string, true>> = {
  play: true,
  pause: true,
  toggle: true,
  next: true,
  previous: true,
  stop: true,
};

function normalizeMediaCommand(cmd: MediaControlCommand): MediaControlCommand | null {
  if (!cmd || typeof cmd !== "object") return null;
  if (cmd.type === "seek") {
    const pos = finiteNumber(cmd.positionMs);
    if (pos === null) return null;
    return { type: "seek", positionMs: Math.max(0, Math.round(pos)) };
  }
  if (typeof cmd.type === "string" && VALID_SIMPLE_COMMANDS[cmd.type]) {
    return { type: cmd.type };
  }
  return null;
}

function isOfflineError(err: unknown): err is MediaServiceError {
  return err instanceof MediaServiceError && (err.code === "network" || err.code === "timeout");
}

function isTransientError(err: MediaServiceError): boolean {
  if (
    err.code === "auth" ||
    err.code === "bad_request" ||
    err.code === "aborted" ||
    err.code === "invalid_path"
  ) {
    return false;
  }
  if (err.code === "network" || err.code === "timeout" || err.code === "upstream") return true;
  if (err.status === 502 || err.status === 503 || err.status === 504) return true;
  return false;
}

function isIdempotentMethod(method: string | undefined): boolean {
  const m = (method ?? "GET").toUpperCase();
  return m === "GET" || m === "HEAD";
}

function waitMs(ms: number, signal: AbortSignal | null): Promise<boolean> {
  if (!Number.isFinite(ms) || ms <= 0) return Promise.resolve(!(signal?.aborted ?? false));
  return new Promise<boolean>((resolve) => {
    if (signal?.aborted) {
      resolve(false);
      return;
    }
    let settled = false;
    const onAbort = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      if (signal) {
        try {
          signal.removeEventListener("abort", onAbort);
        } catch {
          // Ignore.
        }
      }
      resolve(true);
    }, ms);
    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
    }
  });
}

export async function withOfflineFallback<T>(
  run: () => Promise<T>,
  fallback: T | (() => T | Promise<T>)
): Promise<{ value: T; offline: boolean; error?: MediaServiceError }> {
  try {
    const value = await run();
    return { value, offline: false };
  } catch (err) {
    if (isOfflineError(err)) {
      const value =
        typeof fallback === "function" ? await (fallback as () => T | Promise<T>)() : fallback;
      return { value, offline: true, error: err };
    }
    throw err;
  }
}

export function createMediaService(
  options: ExtendedMediaServiceOptions = {}
): ExtendedMediaServiceClient {
  const baseUrl = normalizeBaseUrl(options.baseUrl);
  const rawToken = options.token !== undefined ? options.token : readEnv("PREET_BRIDGE_TOKEN");
  const token = typeof rawToken === "string" ? rawToken.trim() : "";
  const hasToken = token.length > 0;
  type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
  const fetchImpl: FetchLike = options.fetchImpl
    ? (options.fetchImpl as unknown as FetchLike)
    : (input: string, init?: RequestInit): Promise<Response> => fetch(input, init);
  const timeoutMs =
    typeof options.timeoutMs === "number" && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
      ? Math.floor(options.timeoutMs)
      : DEFAULT_MEDIA_TIMEOUT_MS;
  const maxRetries =
    typeof options.maxRetries === "number" && Number.isFinite(options.maxRetries) && options.maxRetries > 0
      ? Math.floor(options.maxRetries)
      : 0;
  const retryDelayMs =
    typeof options.retryDelayMs === "number" &&
    Number.isFinite(options.retryDelayMs) &&
    options.retryDelayMs > 0
      ? Math.floor(options.retryDelayMs)
      : 0;
  const onOfflineChange = typeof options.onOfflineChange === "function" ? options.onOfflineChange : null;
  const onError = typeof options.onError === "function" ? options.onError : null;

  let accountHeader: string | null = sanitizeAccountId(options.accountId);
  let nowPlayingMetadata: NowPlayingMetadata | null = null;
  const mediaCommandListeners = new Set<(cmd: MediaControlCommand) => void>();
  const nowPlayingListeners = new Set<(meta: NowPlayingMetadata) => void>();

  const connectionState: ConnectionState = {
    online: true,
    lastErrorCode: null,
    lastSuccessAtMs: null,
    consecutiveFailures: 0,
  };

  function notifyOfflineTransition(wasOnline: boolean, isOnline: boolean): void {
    if (!onOfflineChange || wasOnline === isOnline) return;
    try {
      onOfflineChange(!isOnline);
    } catch {
      // Isolate listener exceptions.
    }
  }

  function recordSuccess(): void {
    const wasOnline = connectionState.online;
    connectionState.online = true;
    connectionState.lastErrorCode = null;
    connectionState.lastSuccessAtMs = Date.now();
    connectionState.consecutiveFailures = 0;
    notifyOfflineTransition(wasOnline, true);
  }

  function recordFailure(err: MediaServiceError): void {
    if (err.code === "aborted" || err.code === "invalid_path") return;
    const wasOnline = connectionState.online;
    connectionState.lastErrorCode = err.code;
    if (isOfflineError(err)) {
      connectionState.online = false;
      connectionState.consecutiveFailures += 1;
      notifyOfflineTransition(wasOnline, false);
    }
  }

  function notifyError(err: MediaServiceError): void {
    if (!onError) return;
    try {
      onError(err);
    } catch {
      // Isolate listener exceptions.
    }
  }

  async function requestOnce<T>(path: string, init: RequestInit): Promise<T> {
    validatePath(path);

    const headers = copyHeaders(init.headers);
    if (hasToken) setHeader(headers, "Authorization", `Bearer ${token}`);
    if (accountHeader !== null && getHeader(headers, "x-preet-account") === undefined) {
      setHeader(headers, "X-Preet-Account", accountHeader);
    }
    setHeader(headers, "Accept", "application/json");
    const hasBody = init.body !== undefined && init.body !== null;
    if (hasBody && getHeader(headers, "content-type") === undefined) {
      setHeader(headers, "Content-Type", "application/json");
    }

    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const external = init.signal ?? null;
    const onExternalAbort = (): void => {
      try {
        controller?.abort();
      } catch {
        // Ignore abort on already-aborted controller.
      }
    };

    if (external) {
      if (external.aborted) {
        throw new MediaServiceError("Request cancelled.", null, "aborted");
      }
      external.addEventListener("abort", onExternalAbort, { once: true });
    }
    if (controller) {
      timer = setTimeout(() => {
        timedOut = true;
        try {
          controller.abort();
        } catch {
          // Ignore abort on already-aborted controller.
        }
      }, timeoutMs);
    }

    let res: Response;
    let text = "";
    try {
      const requestInit: RequestInit = { ...init, headers };
      if (controller) {
        requestInit.signal = controller.signal;
      } else {
        delete requestInit.signal;
      }
      res = await fetchImpl(`${baseUrl}${path}`, requestInit);
      try {
        if (controller) {
          text = await new Promise<string>((resolve, reject) => {
            const onAbort = (): void => {
              reject(new Error("aborted"));
            };
            if (controller.signal.aborted) {
              reject(new Error("aborted"));
              return;
            }
            controller.signal.addEventListener("abort", onAbort, { once: true });
            res.text().then(
              (value) => {
                controller.signal.removeEventListener("abort", onAbort);
                resolve(value);
              },
              (err) => {
                controller.signal.removeEventListener("abort", onAbort);
                reject(err);
              }
            );
          });
        } else {
          text = await res.text();
        }
      } catch {
        if (external?.aborted) {
          throw new MediaServiceError("Request cancelled.", null, "aborted");
        }
        if (timedOut) {
          throw new MediaServiceError("Audio service timed out.", null, "timeout");
        }
        throw new MediaServiceError("Invalid response from audio service.", res.status, "invalid_body");
      }
    } catch (err) {
      if (err instanceof MediaServiceError) throw err;
      if (external?.aborted) {
        throw new MediaServiceError("Request cancelled.", null, "aborted");
      }
      if (timedOut) {
        throw new MediaServiceError("Audio service timed out.", null, "timeout");
      }
      if (err !== null && typeof err === "object" && (err as { name?: unknown }).name === "AbortError") {
        throw new MediaServiceError("Request cancelled.", null, "aborted");
      }
      throw new MediaServiceError("Audio service unavailable.", null, "network");
    } finally {
      if (timer !== null) clearTimeout(timer);
      if (external) {
        try {
          external.removeEventListener("abort", onExternalAbort);
        } catch {
          // Ignore.
        }
      }
    }
    const trimmed = text.trim();

    let parsed: unknown = undefined;
    let parseFailed = false;
    if (trimmed.length > 0) {
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        parseFailed = true;
      }
    }

    if (!res.ok) {
      const rec = asRecord(parsed);
      const rawServerError = rec && typeof rec.error === "string" ? rec.error : "";
      const serverMessage = rawServerError ? sanitizeMessage(rawServerError, token) : "";
      const code = codeForStatus(res.status, rawServerError);
      throw new MediaServiceError(
        serverMessage || defaultMessageForStatus(res.status, code),
        res.status,
        code
      );
    }
    if (parseFailed) {
      throw new MediaServiceError("Invalid response from audio service.", res.status, "invalid_json");
    }
    if (trimmed.length === 0) {
      throw new MediaServiceError("Empty response from audio service.", res.status, "empty_body");
    }
    if (parsed === undefined || parsed === null) {
      throw new MediaServiceError("Invalid response from audio service.", res.status, "invalid_body");
    }
    const rec = asRecord(parsed);
    if (rec && rec.ok === false) {
      const serverMessage = typeof rec.error === "string" ? sanitizeMessage(rec.error, token) : "";
      throw new MediaServiceError(
        serverMessage || "Audio service rejected the request.",
        res.status,
        "rejected"
      );
    }
    return parsed as T;
  }

  async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const canRetry = maxRetries > 0 && isIdempotentMethod(init.method);
    const totalAttempts = canRetry ? maxRetries + 1 : 1;
    const external = init.signal ?? null;

    for (let attempt = 0; attempt < totalAttempts; attempt++) {
      try {
        const result = await requestOnce<T>(path, init);
        recordSuccess();
        return result;
      } catch (err) {
        const mediaErr =
          err instanceof MediaServiceError
            ? err
            : new MediaServiceError("Audio service unavailable.", null, "network");
        const shouldRetry = attempt + 1 < totalAttempts && isTransientError(mediaErr);
        if (shouldRetry) {
          const okToContinue = await waitMs(retryDelayMs, external);
          if (!okToContinue) {
            const abortErr = new MediaServiceError("Request cancelled.", null, "aborted");
            notifyError(abortErr);
            throw abortErr;
          }
          continue;
        }
        recordFailure(mediaErr);
        notifyError(mediaErr);
        throw mediaErr;
      }
    }
    throw new MediaServiceError("Audio service unavailable.", null, "network");
  }

  async function health(signal?: AbortSignal): Promise<BridgeHealth> {
    const raw = await request<unknown>("/health", { method: "GET", signal });
    const rec = asRecord(raw);
    if (!rec || rec.ok !== true) {
      throw new MediaServiceError("Invalid health response.", null, "invalid_body");
    }
    const backend = rec.backend;
    if (backend !== "mpv" && backend !== "ffplay") {
      throw new MediaServiceError("Invalid health response.", null, "invalid_body");
    }
    const epoch = rec.bridgeEpochId;
    if (typeof epoch !== "string" || epoch.trim().length === 0) {
      throw new MediaServiceError("Invalid health response.", null, "invalid_body");
    }
    return { ok: true, backend, bridgeEpochId: epoch };
  }

  async function status(signal?: AbortSignal): Promise<BridgeStatus> {
    const raw = await request<unknown>("/status", { method: "GET", signal });
    return mapStatus(raw);
  }

  async function play(req: PlayStreamRequest, signal?: AbortSignal): Promise<BridgeStatus> {
    if (!req || typeof req.streamUrl !== "string" || req.streamUrl.trim().length === 0) {
      throw new MediaServiceError("Missing stream URL.", null, "bad_request");
    }
    const payload: Record<string, unknown> = {
      url: req.streamUrl,
      videoId: typeof req.videoId === "string" ? req.videoId : "",
      title: typeof req.title === "string" ? req.title : "",
    };
    if (typeof req.hlsManifestUrl === "string" && req.hlsManifestUrl.trim().length > 0) {
      payload.hlsManifestUrl = req.hlsManifestUrl.trim();
    }
    if (typeof req.volume === "number" && Number.isFinite(req.volume)) {
      payload.volumePct = clampVolume(req.volume, 100);
    }
    if (typeof req.startMs === "number" && Number.isFinite(req.startMs) && req.startMs >= 0) {
      payload.startMs = Math.round(req.startMs);
    }
    const userAgent = extractUserAgent(req.headers);
    if (userAgent !== undefined) payload.userAgent = userAgent;
    const raw = await request<unknown>("/play", {
      method: "POST",
      body: JSON.stringify(payload),
      signal,
    });
    return mapStatus(raw);
  }

  async function pause(): Promise<void> {
    await request<unknown>("/pause", { method: "POST" });
  }

  async function resume(): Promise<void> {
    await request<unknown>("/resume", { method: "POST" });
  }

  async function stop(): Promise<void> {
    await request<unknown>("/stop", { method: "POST" });
  }

  async function seek(positionMs: number): Promise<void> {
    if (typeof positionMs !== "number" || !Number.isFinite(positionMs)) {
      throw new MediaServiceError("Invalid seek position.", null, "bad_request");
    }
    await request<unknown>("/seek", {
      method: "POST",
      body: JSON.stringify({ positionMs: Math.max(0, Math.round(positionMs)) }),
    });
  }

  async function setVolume(volume: number): Promise<void> {
    if (typeof volume !== "number" || !Number.isFinite(volume)) {
      throw new MediaServiceError("Invalid volume.", null, "bad_request");
    }
    await request<unknown>("/volume", {
      method: "POST",
      body: JSON.stringify({ volumePct: clampVolume(volume, 100) }),
    });
  }

  async function prefetch(req: { streamUrl: string; videoId: string }): Promise<void> {
    if (!req || typeof req.streamUrl !== "string" || req.streamUrl.trim().length === 0) {
      throw new MediaServiceError("Missing stream URL.", null, "bad_request");
    }
    await request<unknown>("/prefetch", {
      method: "POST",
      body: JSON.stringify({ url: req.streamUrl }),
    });
  }

  async function setCrossfadeCurve(curve: CrossfadeCurve, crossfadeMs?: number): Promise<void> {
    if (typeof curve !== "string" || !VALID_CROSSFADE_CURVES[curve]) {
      throw new MediaServiceError("Invalid crossfade curve.", null, "bad_request");
    }
    const payload: Record<string, unknown> = { crossfadeCurve: curve };
    if (crossfadeMs !== undefined) {
      if (typeof crossfadeMs !== "number" || !Number.isFinite(crossfadeMs)) {
        throw new MediaServiceError("Invalid crossfade duration.", null, "bad_request");
      }
      payload.crossfadeMs = Math.max(0, Math.min(12000, Math.round(crossfadeMs)));
    }
    await request<unknown>("/crossfade", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  function getDownloadStreamUrl(videoId: string): string | null {
    if (typeof videoId !== "string" || !VIDEO_ID_RE.test(videoId)) return null;
    return `${baseUrl}/downloads/${videoId}/stream`;
  }

  async function getDownloads(signal?: AbortSignal): Promise<unknown[]> {
    const raw = await request<unknown>("/store/downloads", { method: "GET", signal });
    const rec = asRecord(raw);
    const downloads = rec ? rec.downloads : undefined;
    return Array.isArray(downloads) ? downloads : [];
  }

  async function startDownload(track: DownloadTrackInput, quality?: string): Promise<unknown> {
    if (!track || typeof track !== "object") {
      throw new MediaServiceError("Invalid video ID.", null, "bad_request");
    }
    requireVideoId(track.videoId);
    const payload: Record<string, unknown> = { track };
    if (typeof quality === "string" && quality.length > 0) payload.quality = quality;
    return request<unknown>("/downloads/start", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  async function removeDownload(videoId: string): Promise<void> {
    const id = requireVideoId(videoId);
    await request<unknown>(`/downloads/${id}`, { method: "DELETE" });
  }

  async function getResumePosition(
    videoId: string,
    signal?: AbortSignal
  ): Promise<ResumePosition | null> {
    const id = requireVideoId(videoId);
    try {
      const raw = await request<unknown>(`/store/positions/${id}`, { method: "GET", signal });
      return normalizeResumePosition(raw, id);
    } catch (err) {
      if (err instanceof MediaServiceError && err.status === 404) return null;
      throw err;
    }
  }

  async function saveResumePosition(
    videoId: string,
    positionMs: number,
    durationMs?: number | null
  ): Promise<{ cleared: boolean }> {
    const id = requireVideoId(videoId);
    if (typeof positionMs !== "number" || !Number.isFinite(positionMs) || positionMs < 0) {
      throw new MediaServiceError("Invalid resume position.", null, "bad_request");
    }
    const payload: Record<string, unknown> = { positionMs: Math.round(positionMs) };
    if (typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs > 0) {
      payload.durationMs = Math.round(durationMs);
    }
    const raw = await request<unknown>(`/store/positions/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
    const rec = asRecord(raw);
    return { cleared: rec?.cleared === true };
  }

  function isOffline(): boolean {
    return !connectionState.online;
  }

  function getConnectionState(): ConnectionState {
    return {
      online: connectionState.online,
      lastErrorCode: connectionState.lastErrorCode,
      lastSuccessAtMs: connectionState.lastSuccessAtMs,
      consecutiveFailures: connectionState.consecutiveFailures,
    };
  }

  function setAccountHeader(accountId: string | null): void {
    accountHeader = sanitizeAccountId(accountId);
  }

  async function setNowPlayingMetadata(meta: NowPlayingMetadata): Promise<void> {
    const sanitized = sanitizeNowPlayingMetadata(meta);
    nowPlayingMetadata = sanitized;
    const listeners = Array.from(nowPlayingListeners);
    for (let i = 0; i < listeners.length; i++) {
      try {
        listeners[i](cloneNowPlayingMetadata(sanitized));
      } catch {
        // Isolate listener exceptions.
      }
    }
    if (!connectionState.online) return;
    const headers: Record<string, string> = {
      Accept: "application/json",
      "Content-Type": "application/json",
    };
    if (hasToken) setHeader(headers, "Authorization", `Bearer ${token}`);
    if (accountHeader !== null) setHeader(headers, "X-Preet-Account", accountHeader);
    try {
      const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = controller
        ? setTimeout(() => {
            try {
              controller.abort();
            } catch {
              // Ignore.
            }
          }, timeoutMs)
        : null;
      try {
        const init: RequestInit = {
          method: "POST",
          headers,
          body: JSON.stringify(sanitized),
        };
        if (controller) init.signal = controller.signal;
        await fetchImpl(`${baseUrl}/media/now-playing`, init);
      } finally {
        if (timer !== null) clearTimeout(timer);
      }
    } catch {
      // Best-effort metadata sync: silently ignore 404/network/offline errors.
    }
  }

  function getNowPlayingMetadata(): NowPlayingMetadata | null {
    return nowPlayingMetadata ? cloneNowPlayingMetadata(nowPlayingMetadata) : null;
  }

  function onMediaCommand(listener: (cmd: MediaControlCommand) => void): () => void {
    mediaCommandListeners.add(listener);
    return () => {
      mediaCommandListeners.delete(listener);
    };
  }

  function dispatchMediaCommand(cmd: MediaControlCommand): void {
    const normalized = normalizeMediaCommand(cmd);
    if (!normalized) return;
    const listeners = Array.from(mediaCommandListeners);
    for (let i = 0; i < listeners.length; i++) {
      try {
        listeners[i](normalized);
      } catch {
        // Isolate listener exceptions so one throwing listener never breaks others.
      }
    }
  }

  function onNowPlayingChange(listener: (meta: NowPlayingMetadata) => void): () => void {
    nowPlayingListeners.add(listener);
    return () => {
      nowPlayingListeners.delete(listener);
    };
  }

  return {
    hasToken,
    health,
    status,
    play,
    pause,
    resume,
    stop,
    seek,
    setVolume,
    prefetch,
    request,
    isOffline,
    getConnectionState,
    setAccountHeader,
    setNowPlayingMetadata,
    getNowPlayingMetadata,
    onMediaCommand,
    dispatchMediaCommand,
    onNowPlayingChange,
    setCrossfadeCurve,
    getDownloadStreamUrl,
    getDownloads,
    startDownload,
    removeDownload,
    getResumePosition,
    saveResumePosition,
  };
}

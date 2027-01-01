/**
 * Atomic offline download manager for the Preet dev media bridge.
 *
 * Downloads write to <downloadsDir>/<videoId>.m4a.part (audio) or
 * <downloadsDir>/<videoId>.mp4.part (video) with 0600 permissions, are
 * renamed atomically on completion, and are served back over HTTP with strict
 * Range support (zero network calls). Optional subtitle sidecars are saved as
 * <downloadsDir>/<videoId>.<lang>.<vtt|srt> (0600, atomic rename). Quota is
 * enforced against completed media/subtitle files plus in-flight bytes. Errors
 * are redacted; cookies, tokens, and signed stream URLs are never logged or
 * persisted (including the queue_state.json sidecar).
 */

import {
  chmodSync,
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
  writeSync,
  type Dirent,
} from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve, sep } from "node:path";

import type { DownloadRecord, LocalStore, TrackInput } from "../local_store";
import { type AudioQuality, IOS_USER_AGENT, redactErrorText } from "./playback_state";
import { validateStreamUrl } from "./security";

export const DEFAULT_OFFLINE_MAX_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB
export const DEFAULT_MAX_CONCURRENT = 2;
export const DEFAULT_OFFLINE_DIR = join(homedir(), ".local", "share", "preet", "downloads");
export const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
export const OFFLINE_QUEUE_STATE_FILENAME = "queue_state.json";

export const OFFLINE_QUOTA_ERROR = "offline storage quota exceeded";
export const PROGRESS_THROTTLE_MS = 100;
const CANCEL_CLEANUP_WAIT_MS = 2_000;
const SHUTDOWN_CLEANUP_WAIT_MS = 2_000;
const MEDIA_CONTENT_TYPE = "audio/mp4";
const VIDEO_CONTENT_TYPE = "video/mp4";
const MAX_ERROR_LENGTH = 160;
const MAX_SUBTITLE_LANGS = 16;
const QUEUE_STATE_VERSION = 1;
const MAX_QUEUE_STATE_BYTES = 1024 * 1024;

const AUDIO_QUALITIES: readonly AudioQuality[] = ["low", "medium", "high", "opus"];

export type DownloadMediaKind = "audio" | "video";
export type VideoQuality = "360p" | "480p" | "720p" | "1080p" | "1440p" | "2160p";
export type SubtitleFormat = "vtt" | "srt";

const MEDIA_KINDS: readonly DownloadMediaKind[] = ["audio", "video"];
const VIDEO_QUALITIES: readonly VideoQuality[] = [
  "360p",
  "480p",
  "720p",
  "1080p",
  "1440p",
  "2160p",
];
const SUBTITLE_FORMATS: readonly SubtitleFormat[] = ["vtt", "srt"];
const VIDEO_QUALITY_HEIGHT: Record<VideoQuality, number> = {
  "360p": 360,
  "480p": 480,
  "720p": 720,
  "1080p": 1080,
  "1440p": 1440,
  "2160p": 2160,
};
const SUBTITLE_LANG_RE = /^[a-zA-Z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/;

export interface StoredDownloadRecord {
  videoId: string;
  track: {
    videoId: string;
    title: string;
    artist: string;
    album?: string;
    artworkUrl?: string;
    durationSec?: number;
  };
  status: "queued" | "downloading" | "completed" | "failed" | "paused";
  progressPct: number;
  bytesDownloaded?: number;
  totalBytes?: number;
  error?: string;
  addedAtMs: number;
  updatedAtMs: number;
  mediaKind?: DownloadMediaKind;
  videoQuality?: VideoQuality;
  subtitleLangs?: string[];
  subtitleFormat?: SubtitleFormat;
  subtitlesReady?: boolean;
}

export interface OfflineDownloadParams {
  videoId: string;
  quality: AudioQuality;
  partPath: string;
  signal: AbortSignal;
  streamUrl?: string;
  onProgress: (bytesDownloaded: number, totalBytes: number | null) => void;
  mediaKind?: DownloadMediaKind;
  videoQuality?: VideoQuality;
  subtitleLangs?: readonly string[];
  subtitleFormat?: SubtitleFormat;
  resumeFromBytes?: number;
}

export type OfflineDownloadFn = (params: OfflineDownloadParams) => Promise<{ totalBytes: number }>;

export interface OfflineDownloadManagerOptions {
  store: LocalStore;
  downloadsDir?: string;
  maxBytes?: number;
  maxConcurrent?: number;
  downloadFn?: OfflineDownloadFn;
  onLog?: (msg: string) => void;
}

export interface StartDownloadOptions {
  quality?: AudioQuality;
  streamUrl?: string;
  mediaKind?: DownloadMediaKind;
  videoQuality?: VideoQuality;
  subtitleLangs?: readonly string[];
  subtitleFormat?: SubtitleFormat;
}

export type StartDownloadResult =
  | { ok: true; record: StoredDownloadRecord }
  | { ok: false; status: 400 | 409 | 507; error: string };

export type CancelDownloadResult =
  | { ok: true; deleted: boolean }
  | { ok: false; status: 400; error: string };

export type PauseDownloadResult =
  | { ok: true; record: StoredDownloadRecord }
  | { ok: false; status: 400 | 404 | 409; error: string };

export type ResumeDownloadResult =
  | StartDownloadResult
  | { ok: false; status: 404; error: string };

export type RetryDownloadResult = ResumeDownloadResult;

export interface PurgeDownloadsOptions {
  failed?: boolean;
  staleParts?: boolean;
  completed?: boolean;
}

export interface PurgeDownloadsResult {
  removedRecords: number;
  removedFiles: number;
  reclaimedBytes: number;
}

export interface OfflineDownloadManager {
  readonly downloadsDir: string;
  readonly maxBytes: number;
  readonly maxConcurrent: number;
  startDownload(track: TrackInput, opts?: StartDownloadOptions): StartDownloadResult;
  pauseDownload(videoId: string): Promise<PauseDownloadResult>;
  resumeDownload(videoId: string): ResumeDownloadResult;
  retryDownload(videoId: string): RetryDownloadResult;
  purgeDownloads(opts?: PurgeDownloadsOptions): PurgeDownloadsResult;
  cancelAndRemove(videoId: string): Promise<CancelDownloadResult>;
  listDownloads(): StoredDownloadRecord[];
  getDownload(videoId: string): StoredDownloadRecord | null;
  getCompletedFilePath(videoId: string): string | null;
  serveDownloadStream(req: Request, videoId: string): Response;
  listSubtitleLangs(videoId: string): string[];
  serveSubtitleFile(req: Request, videoId: string, lang: string): Response;
  getTotalUsedBytes(): number;
  waitForIdle(): Promise<void>;
  shutdown(): Promise<void>;
}

interface DownloadJob {
  videoId: string;
  track: TrackInput;
  quality: AudioQuality;
  mediaKind: DownloadMediaKind;
  videoQuality?: VideoQuality;
  subtitleLangs?: string[];
  subtitleFormat: SubtitleFormat;
  resumeFromBytes?: number;
  streamUrl?: string;
  cancelled: boolean;
  paused: boolean;
  quotaExceeded: boolean;
  controller: AbortController | null;
  promise: Promise<void> | null;
}

interface JobMeta {
  quality: AudioQuality;
  mediaKind: DownloadMediaKind;
  videoQuality?: VideoQuality;
  subtitleLangs?: string[];
  subtitleFormat: SubtitleFormat;
  /** In-memory only: signed stream URLs are never persisted to disk. */
  streamUrl?: string;
}

export function isValidOfflineVideoId(raw: unknown): raw is string {
  return typeof raw === "string" && raw.length === 11 && VIDEO_ID_RE.test(raw);
}

export function isValidSubtitleLang(raw: unknown): raw is string {
  return typeof raw === "string" && raw.length <= 16 && SUBTITLE_LANG_RE.test(raw);
}

export function isValidDownloadMediaKind(raw: unknown): raw is DownloadMediaKind {
  return typeof raw === "string" && (MEDIA_KINDS as readonly string[]).includes(raw);
}

export function isValidVideoQuality(raw: unknown): raw is VideoQuality {
  return typeof raw === "string" && (VIDEO_QUALITIES as readonly string[]).includes(raw);
}

export function isValidSubtitleFormat(raw: unknown): raw is SubtitleFormat {
  return typeof raw === "string" && (SUBTITLE_FORMATS as readonly string[]).includes(raw);
}

function isAudioQuality(raw: unknown): raw is AudioQuality {
  return typeof raw === "string" && (AUDIO_QUALITIES as readonly string[]).includes(raw);
}

function normalizeSubtitleLangs(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (!isValidSubtitleLang(item)) continue;
    if (out.includes(item)) continue;
    out.push(item);
    if (out.length >= MAX_SUBTITLE_LANGS) break;
  }
  return out;
}

function durationSecFromMs(durationMs: number | null): number | undefined {
  if (typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs <= 0) return undefined;
  return Math.round(durationMs / 10) / 100;
}

export function toStoredDownloadRecord(row: DownloadRecord): StoredDownloadRecord {
  const durationSec = durationSecFromMs(row.durationMs);
  return {
    videoId: row.videoId,
    track: {
      videoId: row.videoId,
      title: row.title,
      artist: row.artist,
      ...(row.album ? { album: row.album } : {}),
      ...(row.thumbnailUrl ? { artworkUrl: row.thumbnailUrl } : {}),
      ...(durationSec !== undefined ? { durationSec } : {}),
    },
    status: row.status,
    progressPct: row.progressPct,
    ...(typeof row.bytesDownloaded === "number" ? { bytesDownloaded: row.bytesDownloaded } : {}),
    ...(typeof row.totalBytes === "number" ? { totalBytes: row.totalBytes } : {}),
    ...(row.error ? { error: row.error } : {}),
    addedAtMs: row.addedAtMs,
    updatedAtMs: row.updatedAtMs,
  };
}

export function subtitleFileName(
  videoId: string,
  lang: string,
  format: SubtitleFormat,
): string | null {
  if (!isValidOfflineVideoId(videoId)) return null;
  if (!isValidSubtitleLang(lang)) return null;
  if (!isValidSubtitleFormat(format)) return null;
  return videoId + "." + lang + "." + format;
}

/** Sanitizes subtitle sidecar text (normalizes line endings, strips NULs and script tags). */
export function sanitizeSubtitleContent(
  content: string | Uint8Array,
  format: SubtitleFormat,
): string {
  const raw =
    typeof content === "string"
      ? content
      : new TextDecoder("utf-8", { fatal: false }).decode(content);
  let cleaned = raw
    .replace(/\u0000/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<\/?script\b[^>]*>/gi, "");
  if (format === "vtt") {
    const withoutBom = cleaned.replace(/^\uFEFF/, "");
    const trimmed = withoutBom.trimStart();
    if (trimmed.length > 0 && !trimmed.startsWith("WEBVTT")) {
      cleaned = `WEBVTT\n\n${withoutBom}`;
    } else {
      cleaned = withoutBom;
    }
  }
  return cleaned;
}

/** Atomically writes a sanitized subtitle sidecar (0600, .part rename) inside downloadsDir. */
export function writeSubtitleSidecar(
  downloadsDir: string,
  videoId: string,
  lang: string,
  format: SubtitleFormat,
  content: string | Uint8Array,
): string | null {
  const name = subtitleFileName(videoId, lang, format);
  if (!name) return null;
  const dir = resolve(downloadsDir);
  const dirPrefix = dir.endsWith(sep) ? dir : `${dir}${sep}`;
  const finalPath = resolve(dir, name);
  const tmpPath = `${finalPath}.part`;
  if (!finalPath.startsWith(dirPrefix) || !tmpPath.startsWith(dirPrefix)) return null;
  const sanitized = sanitizeSubtitleContent(content, format);
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    try {
      const tmpStats = lstatSync(tmpPath);
      if (tmpStats.isFile() || tmpStats.isSymbolicLink()) unlinkSync(tmpPath);
    } catch {
      // no stale .part file
    }
    writeFileSync(tmpPath, sanitized, { mode: 0o600 });
    try {
      chmodSync(tmpPath, 0o600);
    } catch {
      // best effort on filesystems without POSIX modes
    }
    renameSync(tmpPath, finalPath);
    try {
      chmodSync(finalPath, 0o600);
    } catch {
      // best effort
    }
    return finalPath;
  } catch {
    try {
      const tmpStats = lstatSync(tmpPath);
      if (tmpStats.isFile() || tmpStats.isSymbolicLink()) unlinkSync(tmpPath);
    } catch {
      // ignore
    }
    return null;
  }
}

function resolveDownloadsDir(raw?: string): string {
  const explicit = typeof raw === "string" ? raw.trim() : "";
  if (explicit) return resolve(explicit);
  const envDir = process.env.PREET_OFFLINE_DIR?.trim();
  if (envDir) return resolve(envDir);
  return resolve(DEFAULT_OFFLINE_DIR);
}

function resolveMaxBytes(raw?: number): number {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) return Math.floor(raw);
  const envRaw = process.env.PREET_OFFLINE_MAX_BYTES?.trim();
  if (envRaw && /^\d+$/.test(envRaw)) {
    const parsed = Number(envRaw);
    if (Number.isFinite(parsed) && parsed > 0) return Math.floor(parsed);
  }
  return DEFAULT_OFFLINE_MAX_BYTES;
}

function resolveMaxConcurrent(raw?: number): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return DEFAULT_MAX_CONCURRENT;
  return Math.max(1, Math.floor(raw));
}

function makeAbortError(): Error {
  const err = new Error("download aborted");
  err.name = "AbortError";
  return err;
}

function makeQuotaError(): Error {
  const err = new Error(OFFLINE_QUOTA_ERROR);
  err.name = "QuotaExceededError";
  return err;
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError");
}

function redactDownloadError(raw: unknown): string {
  const text = raw instanceof Error ? raw.message : typeof raw === "string" ? raw : "";
  const sanitized = redactErrorText(text)
    .replace(
      /\b(cookie|set-cookie|authorization|bearer|sapisid|sapisidhash|po_token|potoken|token|signature|sig)\b\s*[=:]\s*\S+/gi,
      "$1 [redacted]",
    )
    .replace(/[A-Za-z0-9_-]{32,}/g, "[redacted]")
    .trim();
  if (!sanitized) return "download failed";
  return sanitized.length > MAX_ERROR_LENGTH
    ? sanitized.slice(0, MAX_ERROR_LENGTH - 3) + "..."
    : sanitized;
}

function parseHeaderInt(raw: string | null): number | null {
  if (typeof raw !== "string" || !/^\d+$/.test(raw.trim())) return null;
  const parsed = Number(raw.trim());
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function parseTotalFromContentRange(raw: string | null): number | null {
  if (typeof raw !== "string") return null;
  const match = /\/(\d+)\s*$/.exec(raw.trim());
  if (!match) return null;
  const parsed = Number(match[1]);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}
async function downloadViaStreamUrl(params: OfflineDownloadParams): Promise<{ totalBytes: number }> {
  const { partPath, signal, onProgress } = params;
  const validation = validateStreamUrl(params.streamUrl);
  if (!validation.ok) {
    throw new Error(`stream url rejected: ${validation.error}`);
  }
  if (signal.aborted) throw makeAbortError();

  const requestedOffset =
    typeof params.resumeFromBytes === "number" &&
    Number.isFinite(params.resumeFromBytes) &&
    params.resumeFromBytes > 0
      ? Math.floor(params.resumeFromBytes)
      : 0;

  const requestHeaders: Record<string, string> = {
    "User-Agent": IOS_USER_AGENT,
    Accept: "*/*",
  };
  if (requestedOffset > 0) requestHeaders.Range = `bytes=${requestedOffset}-`;

  const response = await fetch(validation.url, {
    method: "GET",
    redirect: "manual",
    signal,
    headers: requestHeaders,
  });
  if (!response.ok) {
    throw new Error(`download HTTP ${response.status}`);
  }

  // Resume only when the server honored the Range request with 206. A 200
  // response means the server sent the whole body, so restart the .part file.
  let appendOffset = 0;
  if (requestedOffset > 0 && response.status === 206) {
    let existingSize = 0;
    try {
      const existing = statSync(partPath);
      if (existing.isFile() && Number.isFinite(existing.size) && existing.size > 0) {
        existingSize = existing.size;
      }
    } catch {
      existingSize = 0;
    }
    appendOffset = existingSize;
  }

  const declaredTotal =
    response.status === 206
      ? (parseTotalFromContentRange(response.headers.get("content-range")) ??
        (() => {
          const len = parseHeaderInt(response.headers.get("content-length"));
          return len !== null ? appendOffset + len : null;
        })())
      : (parseHeaderInt(response.headers.get("content-length")) ??
        parseTotalFromContentRange(response.headers.get("content-range")));

  let fd: number | null = null;
  let bytes = appendOffset;
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  try {
    fd = openSync(partPath, appendOffset > 0 ? "a" : "w", 0o600);
    try {
      chmodSync(partPath, 0o600);
    } catch {
      // best effort
    }
    const body = response.body;
    if (body) {
      reader = body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (signal.aborted) throw makeAbortError();
        if (!value || value.byteLength === 0) continue;
        writeSync(fd, value);
        bytes += value.byteLength;
        onProgress(bytes, declaredTotal);
      }
    } else {
      const buffer = new Uint8Array(await response.arrayBuffer());
      if (signal.aborted) throw makeAbortError();
      if (buffer.byteLength > 0) {
        writeSync(fd, buffer);
        bytes += buffer.byteLength;
        onProgress(bytes, declaredTotal ?? bytes);
      }
    }
    if (bytes <= 0) throw new Error("download produced an empty file");
    onProgress(bytes, declaredTotal ?? bytes);
    return { totalBytes: bytes };
  } catch (err) {
    if (reader) {
      try {
        await reader.cancel();
      } catch {
        // ignore cancel errors
      }
    }
    throw err;
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // ignore close errors
      }
    }
  }
}

const defaultDownloadFn: OfflineDownloadFn = async (params) => {
  if (typeof params.streamUrl === "string" && params.streamUrl.length > 0) {
    return downloadViaStreamUrl(params);
  }
  throw new Error("direct stream URL required for native offline download");
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => {
    const timer = setTimeout(resolveSleep, ms);
    if (typeof timer === "object" && timer !== null && "unref" in timer) {
      (timer as { unref?: () => void }).unref?.();
    }
  });
}

function parseByteRange(header: string, totalSize: number): { start: number; end: number } | null {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match) return null;
  const rawStart = match[1];
  const rawEnd = match[2];
  if (rawStart === "" && rawEnd === "") return null;
  if (rawStart === "") {
    const suffix = Number(rawEnd);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return null;
    return { start: Math.max(0, totalSize - suffix), end: totalSize - 1 };
  }
  const start = Number(rawStart);
  if (!Number.isSafeInteger(start) || start < 0 || start >= totalSize) return null;
  let end = totalSize - 1;
  if (rawEnd !== "") {
    const parsedEnd = Number(rawEnd);
    if (!Number.isSafeInteger(parsedEnd) || parsedEnd < start) return null;
    end = Math.min(parsedEnd, totalSize - 1);
  }
  return { start, end };
}

function jsonErrorResponse(status: number, error: string, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ ok: false, error }), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}export function createOfflineDownloadManager(
  options: OfflineDownloadManagerOptions,
): OfflineDownloadManager {
  const { store } = options;
  const logFn = typeof options.onLog === "function" ? options.onLog : () => {};
  const downloadsDir = resolveDownloadsDir(options.downloadsDir);
  const dirPrefix = downloadsDir.endsWith(sep) ? downloadsDir : `${downloadsDir}${sep}`;
  const maxBytes = resolveMaxBytes(options.maxBytes);
  const maxConcurrent = resolveMaxConcurrent(options.maxConcurrent);
  const downloadFn: OfflineDownloadFn =
    typeof options.downloadFn === "function" ? options.downloadFn : defaultDownloadFn;

  const pending: DownloadJob[] = [];
  const active = new Map<string, DownloadJob>();
  const activeBytes = new Map<string, number>();
  const jobMeta = new Map<string, JobMeta>();
  let shuttingDown = false;

  // Best-effort logging helper: callers pass already-redacted strings only.
  const log = (msg: string): void => {
    try {
      logFn(msg);
    } catch {
      // logging must never break downloads
    }
  };

  mkdirSync(downloadsDir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(downloadsDir, 0o700);
  } catch {
    // best effort on filesystems without POSIX modes
  }

  const isInsideDownloadsDir = (candidate: string): boolean => {
    const resolved = resolve(candidate);
    return resolved !== downloadsDir && resolved.startsWith(dirPrefix);
  };

  const statePath = join(downloadsDir, OFFLINE_QUEUE_STATE_FILENAME);

  const deleteCorruptStateFile = (): void => {
    try {
      const stats = lstatSync(statePath);
      if (stats.isFile() || stats.isSymbolicLink()) unlinkSync(statePath);
    } catch {
      // ignore missing/corrupt state
    }
  };

  const loadQueueState = (): void => {
    let raw: string;
    try {
      const stats = lstatSync(statePath);
      if (!stats.isFile()) {
        if (stats.isSymbolicLink()) deleteCorruptStateFile();
        return;
      }
      if (stats.size <= 0 || stats.size > MAX_QUEUE_STATE_BYTES) {
        deleteCorruptStateFile();
        return;
      }
      raw = readFileSync(statePath, "utf8");
    } catch {
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      deleteCorruptStateFile();
      return;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      deleteCorruptStateFile();
      return;
    }
    const record = parsed as { version?: unknown; jobs?: unknown };
    if (record.version !== QUEUE_STATE_VERSION || !Array.isArray(record.jobs)) {
      deleteCorruptStateFile();
      return;
    }
    for (const item of record.jobs) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const entry = item as Record<string, unknown>;
      if (!isValidOfflineVideoId(entry.videoId)) continue;
      const quality = isAudioQuality(entry.quality) ? entry.quality : "high";
      const mediaKind = isValidDownloadMediaKind(entry.mediaKind) ? entry.mediaKind : "audio";
      const videoQuality = isValidVideoQuality(entry.videoQuality) ? entry.videoQuality : undefined;
      const subtitleLangs = normalizeSubtitleLangs(entry.subtitleLangs);
      const subtitleFormat = isValidSubtitleFormat(entry.subtitleFormat)
        ? entry.subtitleFormat
        : "vtt";
      jobMeta.set(entry.videoId, {
        quality,
        mediaKind,
        ...(videoQuality ? { videoQuality } : {}),
        ...(subtitleLangs.length > 0 ? { subtitleLangs } : {}),
        subtitleFormat,
      });
    }
  };

  const persistQueueState = (): void => {
    if (jobMeta.size === 0) {
      try {
        const stats = lstatSync(statePath);
        if (stats.isFile() || stats.isSymbolicLink()) unlinkSync(statePath);
      } catch {
        // nothing to remove
      }
      return;
    }
    const jobs = Array.from(jobMeta.entries()).map(([videoId, meta]) => ({
      videoId,
      quality: meta.quality,
      mediaKind: meta.mediaKind,
      ...(meta.videoQuality ? { videoQuality: meta.videoQuality } : {}),
      ...(meta.subtitleLangs && meta.subtitleLangs.length > 0
        ? { subtitleLangs: [...meta.subtitleLangs] }
        : {}),
      subtitleFormat: meta.subtitleFormat,
    }));
    const tmpPath = join(downloadsDir, `${OFFLINE_QUEUE_STATE_FILENAME}.part`);
    try {
      if (existsSync(tmpPath)) {
        try {
          unlinkSync(tmpPath);
        } catch {
          // ignore stale temp
        }
      }
      writeFileSync(tmpPath, JSON.stringify({ version: QUEUE_STATE_VERSION, jobs }), {
        mode: 0o600,
      });
      try {
        chmodSync(tmpPath, 0o600);
      } catch {
        // best effort
      }
      renameSync(tmpPath, statePath);
    } catch {
      try {
        if (existsSync(tmpPath)) unlinkSync(tmpPath);
      } catch {
        // ignore
      }
    }
  };

  loadQueueState();

  const isStalePartFileName = (name: string): boolean =>
    name.endsWith(".part") || name.includes(".part.");

  const nameVideoId = (name: string): string | null => {
    if (name.length <= 12 || name[11] !== ".") return null;
    const candidate = name.slice(0, 11);
    return isValidOfflineVideoId(candidate) ? candidate : null;
  };

  const getPausedVideoIds = (): Set<string> => {
    const pausedIds = new Set<string>();
    try {
      for (const row of store.listDownloads("paused")) {
        if (isValidOfflineVideoId(row.videoId)) pausedIds.add(row.videoId);
      }
    } catch {
      // ignore store errors
    }
    return pausedIds;
  };

  const removeStalePartFiles = (): void => {
    const pausedIds = getPausedVideoIds();
    let entries: Dirent[] = [];
    try {
      entries = readdirSync(downloadsDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isFile() || !isStalePartFileName(entry.name)) continue;
      const owner = nameVideoId(entry.name);
      if (owner !== null && pausedIds.has(owner)) continue;
      const target = resolve(downloadsDir, entry.name);
      if (!isInsideDownloadsDir(target)) continue;
      try {
        unlinkSync(target);
      } catch {
        // ignore stale cleanup failures
      }
    }
  };

  const safeUnlinkInside = (candidate: string): { removed: boolean; freedBytes: number } => {
    const resolved = resolve(candidate);
    if (!isInsideDownloadsDir(resolved)) return { removed: false, freedBytes: 0 };
    try {
      const stats = lstatSync(resolved);
      if (!stats.isFile()) return { removed: false, freedBytes: 0 };
      const freedBytes = Number.isFinite(stats.size) && stats.size > 0 ? stats.size : 0;
      unlinkSync(resolved);
      return { removed: true, freedBytes };
    } catch {
      return { removed: false, freedBytes: 0 };
    }
  };

  const removePartFilesForVideo = (videoId: string): boolean => {
    let removed = false;
    const prefix = `${videoId}.`;
    let entries: Dirent[] = [];
    try {
      entries = readdirSync(downloadsDir, { withFileTypes: true });
    } catch {
      return false;
    }
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (!entry.name.startsWith(prefix)) continue;
      if (!isStalePartFileName(entry.name)) continue;
      const target = resolve(downloadsDir, entry.name);
      if (!isInsideDownloadsDir(target)) continue;
      try {
        unlinkSync(target);
        removed = true;
      } catch {
        // ignore cleanup failures
      }
    }
    return removed;
  };

  const isSubtitleFinalNameFor = (videoId: string, name: string): boolean => {
    if (!name.startsWith(`${videoId}.`)) return false;
    if (!name.endsWith(".vtt") && !name.endsWith(".srt")) return false;
    const rest = name.slice(videoId.length + 1);
    const dot = rest.lastIndexOf(".");
    if (dot <= 0) return false;
    return isValidSubtitleLang(rest.slice(0, dot));
  };

  const removeArtifactsForVideo = (
    videoId: string,
    opts: { includeFinal: boolean; includeParts: boolean },
  ): { files: number; freedBytes: number } => {
    let files = 0;
    let freedBytes = 0;
    let entries: Dirent[] = [];
    try {
      entries = readdirSync(downloadsDir, { withFileTypes: true });
    } catch {
      return { files, freedBytes };
    }
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const name = entry.name;
      if (!name.startsWith(`${videoId}.`)) continue;
      const isPart = isStalePartFileName(name);
      const isMediaFinal = name === `${videoId}.m4a` || name === `${videoId}.mp4`;
      const isSubtitleFinal = isSubtitleFinalNameFor(videoId, name);
      if (isPart) {
        if (!opts.includeParts) continue;
      } else if (opts.includeFinal) {
        if (!isMediaFinal && !isSubtitleFinal) continue;
      } else {
        continue;
      }
      const result = safeUnlinkInside(join(downloadsDir, name));
      if (result.removed) {
        files++;
        freedBytes += result.freedBytes;
      }
    }
    return { files, freedBytes };
  };

  removeStalePartFiles();

  const listSubtitleLangs = (videoId: string): string[] => {
    if (!isValidOfflineVideoId(videoId)) return [];
    let entries: Dirent[] = [];
    try {
      entries = readdirSync(downloadsDir, { withFileTypes: true });
    } catch {
      return [];
    }
    const langs = new Set<string>();
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (!isSubtitleFinalNameFor(videoId, entry.name)) continue;
      const rest = entry.name.slice(videoId.length + 1);
      const dot = rest.lastIndexOf(".");
      const lang = rest.slice(0, dot);
      if (!isValidSubtitleLang(lang)) continue;
      const target = resolve(downloadsDir, entry.name);
      if (!isInsideDownloadsDir(target)) continue;
      langs.add(lang);
    }
    return Array.from(langs).sort();
  };

  const mapRecordWithMeta = (row: DownloadRecord): StoredDownloadRecord => {
    const base = toStoredDownloadRecord(row);
    const meta = jobMeta.get(row.videoId);
    if (!meta) return base;
    const subtitleLangs =
      meta.subtitleLangs && meta.subtitleLangs.length > 0 ? meta.subtitleLangs : undefined;
    return {
      ...base,
      mediaKind: meta.mediaKind,
      ...(meta.videoQuality ? { videoQuality: meta.videoQuality } : {}),
      ...(subtitleLangs
        ? {
            subtitleLangs: [...subtitleLangs],
            subtitleFormat: meta.subtitleFormat,
            subtitlesReady: listSubtitleLangs(row.videoId).length > 0,
          }
        : {}),
    };
  };

  const getTotalUsedBytes = (): number => {
    let total = 0;
    let entries: Dirent[] = [];
    try {
      entries = readdirSync(downloadsDir, { withFileTypes: true });
    } catch {
      return 0;
    }
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const name = entry.name;
      if (
        !name.endsWith(".m4a") &&
        !name.endsWith(".mp4") &&
        !name.endsWith(".vtt") &&
        !name.endsWith(".srt")
      ) {
        continue;
      }
      try {
        const stats = statSync(join(downloadsDir, entry.name));
        if (stats.isFile() && Number.isFinite(stats.size) && stats.size > 0) total += stats.size;
      } catch {
        // ignore vanishing files
      }
    }
    return total;
  };

  const sumActiveBytes = (): number => {
    let total = 0;
    for (const bytes of activeBytes.values()) total += bytes;
    return total;
  };

  const markJobPaused = (job: DownloadJob, partPath: string): void => {
    let bytes = 0;
    try {
      const stats = statSync(partPath);
      if (stats.isFile() && Number.isFinite(stats.size) && stats.size > 0) {
        bytes = Math.floor(stats.size);
      }
    } catch {
      bytes = 0;
    }
    try {
      store.updateDownloadStatus(job.videoId, {
        status: "paused",
        bytesDownloaded: bytes,
        error: null,
        updatedAtMs: Date.now(),
      });
    } catch {
      // store may be closed during teardown
    }
    persistQueueState();
    log(`offline download paused ${job.videoId}`);
  };

  async function runJob(job: DownloadJob): Promise<void> {
    const controller = new AbortController();
    job.controller = controller;
    active.set(job.videoId, job);
    activeBytes.set(job.videoId, 0);
    const extension = job.mediaKind === "video" ? "mp4" : "m4a";
    const finalPath = join(downloadsDir, `${job.videoId}.${extension}`);
    const partPath = `${finalPath}.part`;
    let lastFlushAt = 0;

    if (!job.cancelled && !job.paused) {
      store.updateDownloadStatus(job.videoId, {
        status: "downloading",
        progressPct: 0,
        bytesDownloaded: job.resumeFromBytes !== undefined && job.resumeFromBytes > 0 ? job.resumeFromBytes : 0,
        totalBytes: null,
        error: null,
        updatedAtMs: Date.now(),
      });
    }

    const onProgress = (bytesDownloaded: number, totalBytes: number | null): void => {
      if (job.cancelled || job.paused) throw makeAbortError();
      if (job.quotaExceeded) throw makeQuotaError();
      if (controller.signal.aborted) throw makeAbortError();

      const bytes =
        typeof bytesDownloaded === "number" && Number.isFinite(bytesDownloaded) && bytesDownloaded > 0
          ? Math.floor(bytesDownloaded)
          : 0;
      const total =
        typeof totalBytes === "number" && Number.isFinite(totalBytes) && totalBytes > 0
          ? Math.floor(totalBytes)
          : null;
      activeBytes.set(job.videoId, bytes);

      if (getTotalUsedBytes() + sumActiveBytes() > maxBytes) {
        job.quotaExceeded = true;
        try {
          controller.abort();
        } catch {
          // ignore
        }
        throw makeQuotaError();
      }

      const now = Date.now();
      if (now - lastFlushAt >= PROGRESS_THROTTLE_MS || total !== null && bytes >= total) {
        lastFlushAt = now;
        const pct =
          total !== null && total > 0
            ? Math.min(99, Math.max(0, Math.round((bytes / total) * 1000) / 10))
            : 0;
        store.updateDownloadStatus(job.videoId, {
          status: "downloading",
          progressPct: pct,
          bytesDownloaded: bytes,
          totalBytes: total,
          error: null,
          updatedAtMs: now,
        });
      }
    };

    try {
      if (getTotalUsedBytes() + sumActiveBytes() >= maxBytes) {
        job.quotaExceeded = true;
        throw makeQuotaError();
      }
      const params: OfflineDownloadParams = {
        videoId: job.videoId,
        quality: job.quality,
        partPath,
        signal: controller.signal,
        onProgress,
        mediaKind: job.mediaKind,
        subtitleFormat: job.subtitleFormat,
        ...(job.videoQuality ? { videoQuality: job.videoQuality } : {}),
        ...(job.subtitleLangs && job.subtitleLangs.length > 0
          ? { subtitleLangs: job.subtitleLangs }
          : {}),
        ...(job.resumeFromBytes !== undefined && job.resumeFromBytes > 0
          ? { resumeFromBytes: job.resumeFromBytes }
          : {}),
        ...(job.streamUrl !== undefined ? { streamUrl: job.streamUrl } : {}),
      };
      await downloadFn(params);

      if (job.paused) {
        markJobPaused(job, partPath);
        return;
      }
      if (job.cancelled) {
        removePartFilesForVideo(job.videoId);
        return;
      }
      if (controller.signal.aborted) {
        throw job.quotaExceeded ? makeQuotaError() : makeAbortError();
      }
      if (!existsSync(partPath)) throw new Error("download did not produce a file");
      const partSize = statSync(partPath).size;
      if (!Number.isFinite(partSize) || partSize <= 0) {
        throw new Error("download produced an empty file");
      }
      if (getTotalUsedBytes() + partSize > maxBytes) {
        job.quotaExceeded = true;
        throw makeQuotaError();
      }

      activeBytes.delete(job.videoId);
      chmodSync(partPath, 0o600);
      renameSync(partPath, finalPath);
      const finalSize = statSync(finalPath).size;
      if (!Number.isFinite(finalSize) || finalSize <= 0) {
        try {
          unlinkSync(finalPath);
        } catch {
          // ignore
        }
        throw new Error("downloaded file is empty");
      }
      if (getTotalUsedBytes() > maxBytes) {
        job.quotaExceeded = true;
        try {
          unlinkSync(finalPath);
        } catch {
          // ignore
        }
        throw makeQuotaError();
      }

      if (job.subtitleLangs && job.subtitleLangs.length > 0) {
        for (const lang of job.subtitleLangs) {
          for (const fmt of ["vtt", "srt"] as const) {
            const subPath = resolve(downloadsDir, `${job.videoId}.${lang}.${fmt}`);
            if (!isInsideDownloadsDir(subPath)) continue;
            try {
              if (existsSync(subPath)) chmodSync(subPath, 0o600);
            } catch {
              // best effort
            }
          }
        }
      }

      if (!job.cancelled && !job.paused) {
        store.updateDownloadStatus(job.videoId, {
          status: "completed",
          progressPct: 100,
          bytesDownloaded: finalSize,
          totalBytes: finalSize,
          localPath: finalPath,
          error: null,
          updatedAtMs: Date.now(),
        });
        persistQueueState();
        log(`offline download completed ${job.videoId} (${finalSize} bytes)`);
      }
    } catch (err) {
      if (job.paused) {
        markJobPaused(job, partPath);
      } else {
        removePartFilesForVideo(job.videoId);
        if (!job.cancelled) {
          const quota =
            job.quotaExceeded || (err instanceof Error && err.message === OFFLINE_QUOTA_ERROR);
          const message = quota
            ? OFFLINE_QUOTA_ERROR
            : isAbortError(err)
              ? "download aborted"
              : redactDownloadError(err);
          try {
            store.updateDownloadStatus(job.videoId, {
              status: "failed",
              error: message,
              updatedAtMs: Date.now(),
            });
          } catch {
            // store may be closed during teardown
          }
          persistQueueState();
          log(`offline download failed ${job.videoId}: ${message}`);
        }
      }
    } finally {
      activeBytes.delete(job.videoId);
      if (active.get(job.videoId) === job) active.delete(job.videoId);
      if (job.controller === controller) job.controller = null;
      pump();
    }
  }

  function pump(): void {
    if (shuttingDown) return;
    while (active.size < maxConcurrent && pending.length > 0) {
      const job = pending.shift();
      if (!job || job.cancelled || job.paused) continue;
      const promise = runJob(job);
      job.promise = promise;
    }
  }
  const trackFromRow = (row: DownloadRecord): TrackInput => ({
    videoId: row.videoId,
    title: row.title,
    artist: row.artist,
    album: row.album,
    thumbnailUrl: row.thumbnailUrl,
    durationMs: row.durationMs,
  });

  const getOrCreateMeta = (videoId: string): JobMeta => {
    const existing = jobMeta.get(videoId);
    if (existing) return existing;
    let mediaKind: DownloadMediaKind = "audio";
    if (
      existsSync(join(downloadsDir, `${videoId}.mp4`)) ||
      existsSync(join(downloadsDir, `${videoId}.mp4.part`))
    ) {
      mediaKind = "video";
    }
    const meta: JobMeta = {
      quality: "high",
      mediaKind,
      ...(mediaKind === "video" ? { videoQuality: "720p" as VideoQuality } : {}),
      subtitleFormat: "vtt",
    };
    jobMeta.set(videoId, meta);
    return meta;
  };

  const makeJob = (
    videoId: string,
    track: TrackInput,
    meta: JobMeta,
    resumeFromBytes?: number,
  ): DownloadJob => ({
    videoId,
    track,
    quality: meta.quality,
    mediaKind: meta.mediaKind,
    ...(meta.videoQuality ? { videoQuality: meta.videoQuality } : {}),
    ...(meta.subtitleLangs && meta.subtitleLangs.length > 0
      ? { subtitleLangs: [...meta.subtitleLangs] }
      : {}),
    subtitleFormat: meta.subtitleFormat,
    ...(resumeFromBytes !== undefined && resumeFromBytes > 0 ? { resumeFromBytes } : {}),
    ...(meta.streamUrl !== undefined ? { streamUrl: meta.streamUrl } : {}),
    cancelled: false,
    paused: false,
    quotaExceeded: false,
    controller: null,
    promise: null,
  });

  const getCompletedFilePath = (videoId: string): string | null => {
    if (!isValidOfflineVideoId(videoId)) return null;
    let row: DownloadRecord | null;
    try {
      row = store.getDownload(videoId);
    } catch {
      return null;
    }
    if (!row || row.status !== "completed") return null;
    const meta = jobMeta.get(videoId);
    const candidates =
      meta?.mediaKind === "video"
        ? [`${videoId}.mp4`]
        : meta?.mediaKind === "audio"
          ? [`${videoId}.m4a`]
          : [`${videoId}.m4a`, `${videoId}.mp4`];
    for (const name of candidates) {
      const candidate = resolve(downloadsDir, name);
      if (!isInsideDownloadsDir(candidate)) continue;
      try {
        const stats = lstatSync(candidate);
        if (!stats.isFile() || !Number.isFinite(stats.size) || stats.size <= 0) continue;
        return candidate;
      } catch {
        // try next candidate
      }
    }
    return null;
  };

  const startDownload: OfflineDownloadManager["startDownload"] = (track, opts) => {
    const rawId = (track as { videoId?: unknown } | null | undefined)?.videoId;
    if (!isValidOfflineVideoId(rawId)) {
      return { ok: false, status: 400, error: "invalid videoId" };
    }
    if (shuttingDown) {
      return { ok: false, status: 409, error: "download manager is shut down" };
    }
    const videoId = rawId;
    let existing: DownloadRecord | null = null;
    try {
      existing = store.getDownload(videoId);
    } catch {
      existing = null;
    }
    if (existing) {
      if (existing.status === "completed" && getCompletedFilePath(videoId) !== null) {
        return { ok: true, record: mapRecordWithMeta(existing) };
      }
      if (existing.status === "queued" || existing.status === "downloading") {
        return { ok: true, record: mapRecordWithMeta(existing) };
      }
    }
    const inFlight = active.get(videoId) ?? pending.find((job) => job.videoId === videoId);
    if (inFlight && existing) {
      return { ok: true, record: mapRecordWithMeta(existing) };
    }

    if (getTotalUsedBytes() + sumActiveBytes() >= maxBytes) {
      return { ok: false, status: 507, error: OFFLINE_QUOTA_ERROR };
    }

    const quality = isAudioQuality(opts?.quality) ? opts.quality : "high";
    const mediaKind: DownloadMediaKind = isValidDownloadMediaKind(opts?.mediaKind)
      ? opts.mediaKind
      : "audio";
    const videoQuality: VideoQuality | undefined =
      mediaKind === "video"
        ? isValidVideoQuality(opts?.videoQuality)
          ? opts.videoQuality
          : "720p"
        : undefined;
    const subtitleLangs = normalizeSubtitleLangs(opts?.subtitleLangs);
    const subtitleFormat: SubtitleFormat = isValidSubtitleFormat(opts?.subtitleFormat)
      ? opts.subtitleFormat
      : "vtt";
    const now = Date.now();
    const row = store.upsertDownload({
      videoId,
      title: track.title ?? null,
      artist: track.artist ?? null,
      album: track.album ?? null,
      thumbnailUrl: track.thumbnailUrl ?? null,
      durationMs: track.durationMs ?? null,
      status: "queued",
      progressPct: 0,
      bytesDownloaded: 0,
      totalBytes: null,
      localPath: null,
      error: null,
      addedAtMs: existing?.addedAtMs ?? now,
      updatedAtMs: now,
    });
    if (existing?.status === "paused") {
      removePartFilesForVideo(videoId);
    }
    const meta: JobMeta = {
      quality,
      mediaKind,
      ...(videoQuality ? { videoQuality } : {}),
      ...(subtitleLangs.length > 0 ? { subtitleLangs } : {}),
      subtitleFormat,
      ...(opts?.streamUrl !== undefined ? { streamUrl: opts.streamUrl } : {}),
    };
    jobMeta.set(videoId, meta);
    persistQueueState();
    const job = makeJob(videoId, track, meta);
    pending.push(job);
    log(`offline download queued ${videoId}`);
    pump();
    return { ok: true, record: mapRecordWithMeta(row) };
  };

  const pauseDownload: OfflineDownloadManager["pauseDownload"] = async (videoId) => {
    if (!isValidOfflineVideoId(videoId)) {
      return { ok: false, status: 400, error: "invalid videoId" };
    }
    let row: DownloadRecord | null = null;
    try {
      row = store.getDownload(videoId);
    } catch {
      row = null;
    }
    if (!row) return { ok: false, status: 404, error: "download not found" };
    if (row.status === "completed") {
      return { ok: false, status: 409, error: "download already completed" };
    }
    if (row.status === "failed") {
      return { ok: false, status: 409, error: "download has failed" };
    }
    if (row.status === "paused") {
      return { ok: true, record: mapRecordWithMeta(row) };
    }

    for (let i = pending.length - 1; i >= 0; i--) {
      const job = pending[i];
      if (job.videoId === videoId) {
        job.cancelled = true;
        job.paused = true;
        pending.splice(i, 1);
      }
    }
    let activeMediaKind: DownloadMediaKind | undefined;
    const activeJob = active.get(videoId);
    if (activeJob) {
      activeMediaKind = activeJob.mediaKind;
      activeJob.paused = true;
      try {
        activeJob.controller?.abort();
      } catch {
        // ignore abort errors
      }
      const promise = activeJob.promise;
      if (promise) {
        await Promise.race([promise.catch(() => {}), sleep(CANCEL_CLEANUP_WAIT_MS)]);
      }
    }

    const meta = getOrCreateMeta(videoId);
    const ext = (meta.mediaKind ?? activeMediaKind) === "video" ? "mp4" : "m4a";
    let bytes = 0;
    try {
      const stats = statSync(join(downloadsDir, `${videoId}.${ext}.part`));
      if (stats.isFile() && Number.isFinite(stats.size) && stats.size > 0) {
        bytes = Math.floor(stats.size);
      }
    } catch {
      bytes = 0;
    }
    let updated: DownloadRecord | null = null;
    try {
      updated = store.updateDownloadStatus(videoId, {
        status: "paused",
        bytesDownloaded: bytes,
        error: null,
        updatedAtMs: Date.now(),
      });
    } catch {
      updated = null;
    }
    persistQueueState();
    log(`offline download paused ${videoId}`);
    return { ok: true, record: mapRecordWithMeta(updated ?? row) };
  };

  const resumeDownload: OfflineDownloadManager["resumeDownload"] = (videoId) => {
    if (!isValidOfflineVideoId(videoId)) {
      return { ok: false, status: 400, error: "invalid videoId" };
    }
    if (shuttingDown) {
      return { ok: false, status: 409, error: "download manager is shut down" };
    }
    let row: DownloadRecord | null = null;
    try {
      row = store.getDownload(videoId);
    } catch {
      row = null;
    }
    if (!row) return { ok: false, status: 404, error: "download not found" };
    if (row.status !== "paused") {
      return { ok: false, status: 409, error: "download is not paused" };
    }
    if (active.has(videoId) || pending.some((job) => job.videoId === videoId)) {
      return { ok: false, status: 409, error: "download is already active" };
    }
    if (getTotalUsedBytes() + sumActiveBytes() >= maxBytes) {
      return { ok: false, status: 507, error: OFFLINE_QUOTA_ERROR };
    }
    const meta = getOrCreateMeta(videoId);
    const ext = meta.mediaKind === "video" ? "mp4" : "m4a";
    let resumeFromBytes = 0;
    try {
      const stats = statSync(join(downloadsDir, `${videoId}.${ext}.part`));
      if (stats.isFile() && Number.isFinite(stats.size) && stats.size > 0) {
        resumeFromBytes = Math.floor(stats.size);
      }
    } catch {
      resumeFromBytes = 0;
    }
    let updated: DownloadRecord | null = null;
    try {
      updated = store.updateDownloadStatus(videoId, {
        status: "queued",
        ...(resumeFromBytes > 0 ? { bytesDownloaded: resumeFromBytes } : {}),
        error: null,
        updatedAtMs: Date.now(),
      });
    } catch {
      updated = null;
    }
    if (!updated) {
      return { ok: false, status: 409, error: "download could not be resumed" };
    }
    const job = makeJob(videoId, trackFromRow(row), meta, resumeFromBytes);
    pending.push(job);
    persistQueueState();
    log(`offline download resumed ${videoId}`);
    pump();
    return { ok: true, record: mapRecordWithMeta(updated) };
  };

  const retryDownload: OfflineDownloadManager["retryDownload"] = (videoId) => {
    if (!isValidOfflineVideoId(videoId)) {
      return { ok: false, status: 400, error: "invalid videoId" };
    }
    if (shuttingDown) {
      return { ok: false, status: 409, error: "download manager is shut down" };
    }
    let row: DownloadRecord | null = null;
    try {
      row = store.getDownload(videoId);
    } catch {
      row = null;
    }
    if (!row) return { ok: false, status: 404, error: "download not found" };
    if (row.status !== "failed" && row.status !== "paused") {
      return { ok: false, status: 409, error: "download is not failed or paused" };
    }
    if (active.has(videoId) || pending.some((job) => job.videoId === videoId)) {
      return { ok: false, status: 409, error: "download is already active" };
    }
    if (getTotalUsedBytes() + sumActiveBytes() >= maxBytes) {
      return { ok: false, status: 507, error: OFFLINE_QUOTA_ERROR };
    }
    const meta = getOrCreateMeta(videoId);
    removePartFilesForVideo(videoId);
    let updated: DownloadRecord | null = null;
    try {
      updated = store.updateDownloadStatus(videoId, {
        status: "queued",
        progressPct: 0,
        bytesDownloaded: 0,
        totalBytes: null,
        error: null,
        updatedAtMs: Date.now(),
      });
    } catch {
      updated = null;
    }
    if (!updated) {
      return { ok: false, status: 409, error: "download could not be retried" };
    }
    const job = makeJob(videoId, trackFromRow(row), meta);
    pending.push(job);
    persistQueueState();
    log(`offline download retried ${videoId}`);
    pump();
    return { ok: true, record: mapRecordWithMeta(updated) };
  };

  const purgeDownloads: OfflineDownloadManager["purgeDownloads"] = (opts = {}) => {
    const purgeFailed = opts.failed ?? true;
    const purgeStaleParts = opts.staleParts ?? true;
    const purgeCompleted = opts.completed ?? false;
    let removedRecords = 0;
    let removedFiles = 0;
    let reclaimedBytes = 0;
    let metaChanged = false;

    if (purgeFailed) {
      let failedRows: DownloadRecord[] = [];
      try {
        failedRows = store.listDownloads("failed");
      } catch {
        failedRows = [];
      }
      for (const row of failedRows) {
        if (!isValidOfflineVideoId(row.videoId)) continue;
        const artifacts = removeArtifactsForVideo(row.videoId, {
          includeFinal: true,
          includeParts: true,
        });
        removedFiles += artifacts.files;
        reclaimedBytes += artifacts.freedBytes;
        try {
          if (store.removeDownload(row.videoId)) removedRecords++;
        } catch {
          // ignore store errors
        }
        if (jobMeta.delete(row.videoId)) metaChanged = true;
      }
    }

    if (purgeStaleParts) {
      const pausedIds = getPausedVideoIds();
      let entries: Dirent[] = [];
      try {
        entries = readdirSync(downloadsDir, { withFileTypes: true });
      } catch {
        entries = [];
      }
      for (const entry of entries) {
        if (!entry.isFile() || !isStalePartFileName(entry.name)) continue;
        const owner = nameVideoId(entry.name);
        if (owner !== null && pausedIds.has(owner)) continue;
        const result = safeUnlinkInside(join(downloadsDir, entry.name));
        if (result.removed) {
          removedFiles++;
          reclaimedBytes += result.freedBytes;
        }
      }
    }

    if (purgeCompleted) {
      let completedRows: DownloadRecord[] = [];
      try {
        completedRows = store.listDownloads("completed");
      } catch {
        completedRows = [];
      }
      for (const row of completedRows) {
        if (!isValidOfflineVideoId(row.videoId)) continue;
        const artifacts = removeArtifactsForVideo(row.videoId, {
          includeFinal: true,
          includeParts: true,
        });
        removedFiles += artifacts.files;
        reclaimedBytes += artifacts.freedBytes;
        try {
          if (store.removeDownload(row.videoId)) removedRecords++;
        } catch {
          // ignore store errors
        }
        if (jobMeta.delete(row.videoId)) metaChanged = true;
      }
    }

    if (metaChanged) persistQueueState();
    return { removedRecords, removedFiles, reclaimedBytes };
  };

  const cancelAndRemove: OfflineDownloadManager["cancelAndRemove"] = async (videoId) => {
    if (!isValidOfflineVideoId(videoId)) {
      return { ok: false, status: 400, error: "invalid videoId" };
    }
    let deleted = false;
    for (let i = pending.length - 1; i >= 0; i--) {
      const job = pending[i];
      if (job.videoId === videoId) {
        job.cancelled = true;
        pending.splice(i, 1);
      }
    }
    const activeJob = active.get(videoId);
    if (activeJob) {
      activeJob.cancelled = true;
      try {
        activeJob.controller?.abort();
      } catch {
        // ignore abort errors
      }
      const promise = activeJob.promise;
      if (promise) {
        await Promise.race([promise.catch(() => {}), sleep(CANCEL_CLEANUP_WAIT_MS)]);
      }
    }
    const artifacts = removeArtifactsForVideo(videoId, { includeFinal: true, includeParts: true });
    if (artifacts.files > 0) deleted = true;
    if (removePartFilesForVideo(videoId)) deleted = true;
    try {
      if (store.removeDownload(videoId)) deleted = true;
    } catch {
      // ignore store errors
    }
    if (jobMeta.delete(videoId)) persistQueueState();
    log(`offline download removed ${videoId}`);
    return { ok: true, deleted };
  };

  const waitForIdle = async (): Promise<void> => {
    for (;;) {
      if (active.size === 0 && pending.length === 0) return;
      if (active.size < maxConcurrent && pending.length > 0) pump();
      const promises: Promise<void>[] = [];
      for (const job of active.values()) {
        if (job.promise) promises.push(job.promise);
      }
      if (promises.length === 0) {
        if (active.size === 0 && pending.length === 0) return;
        pump();
        if (promises.length === 0 && active.size === 0 && pending.length > 0) return;
        continue;
      }
      await Promise.allSettled(promises);
    }
  };

  const shutdown = async (): Promise<void> => {
    shuttingDown = true;
    const queued = pending.splice(0);
    for (const job of queued) {
      job.cancelled = true;
      try {
        store.updateDownloadStatus(job.videoId, {
          status: "failed",
          error: "download cancelled",
          updatedAtMs: Date.now(),
        });
      } catch {
        // ignore store errors during teardown
      }
    }
    const actives = Array.from(active.values());
    for (const job of actives) {
      try {
        job.controller?.abort();
      } catch {
        // ignore abort errors
      }
    }
    if (actives.length > 0) {
      const promises = actives
        .map((job) => job.promise)
        .filter((promise): promise is Promise<void> => Boolean(promise));
      if (promises.length > 0) {
        await Promise.race([Promise.allSettled(promises), sleep(SHUTDOWN_CLEANUP_WAIT_MS)]);
      }
    }
    removeStalePartFiles();
  };

  const serveDownloadStream: OfflineDownloadManager["serveDownloadStream"] = (req, videoId) => {
    if (!isValidOfflineVideoId(videoId)) {
      return jsonErrorResponse(400, "invalid videoId");
    }
    const filePath = getCompletedFilePath(videoId);
    if (!filePath) return jsonErrorResponse(404, "download not found");
    let totalSize = 0;
    try {
      totalSize = statSync(filePath).size;
    } catch {
      return jsonErrorResponse(404, "download not found");
    }
    if (!Number.isFinite(totalSize) || totalSize <= 0) {
      return jsonErrorResponse(404, "download not found");
    }
    const method = req.method.toUpperCase();
    if (method !== "GET" && method !== "HEAD") {
      return jsonErrorResponse(405, "method not allowed", { Allow: "GET, HEAD" });
    }

    const baseHeaders: Record<string, string> = {
      "Accept-Ranges": "bytes",
      "Content-Type": filePath.toLowerCase().endsWith(".mp4") ? VIDEO_CONTENT_TYPE : MEDIA_CONTENT_TYPE,
      "Cache-Control": "no-store",
      "X-Preet-Source": "offline",
      "X-Content-Type-Options": "nosniff",
    };

    const rangeHeader = req.headers.get("range");
    let status: 200 | 206 = 200;
    let start = 0;
    let end = totalSize - 1;
    if (rangeHeader !== null && rangeHeader.trim() !== "") {
      const parsed = parseByteRange(rangeHeader, totalSize);
      if (!parsed) {
        return new Response(null, {
          status: 416,
          headers: {
            ...baseHeaders,
            "Content-Range": `bytes */${totalSize}`,
            "Content-Length": "0",
          },
        });
      }
      status = 206;
      start = parsed.start;
      end = parsed.end;
      baseHeaders["Content-Range"] = `bytes ${start}-${end}/${totalSize}`;
    }
    baseHeaders["Content-Length"] = String(end - start + 1);
    if (method === "HEAD") {
      return new Response(null, { status, headers: baseHeaders });
    }
    const body = Bun.file(filePath).slice(start, end + 1);
    return new Response(body, { status, headers: baseHeaders });
  };

  const serveSubtitleFile: OfflineDownloadManager["serveSubtitleFile"] = (req, videoId, lang) => {
    if (!isValidOfflineVideoId(videoId)) {
      return jsonErrorResponse(400, "invalid videoId");
    }
    if (!isValidSubtitleLang(lang)) {
      return jsonErrorResponse(400, "invalid subtitle language");
    }
    const method = req.method.toUpperCase();
    if (method !== "GET" && method !== "HEAD") {
      return jsonErrorResponse(405, "method not allowed", { Allow: "GET, HEAD" });
    }
    const meta = jobMeta.get(videoId);
    const formats: SubtitleFormat[] = [];
    if (meta && isValidSubtitleFormat(meta.subtitleFormat)) formats.push(meta.subtitleFormat);
    for (const fmt of ["vtt", "srt"] as const) {
      if (!formats.includes(fmt)) formats.push(fmt);
    }
    let filePath: string | null = null;
    let chosenFormat: SubtitleFormat | null = null;
    for (const fmt of formats) {
      const candidate = resolve(downloadsDir, `${videoId}.${lang}.${fmt}`);
      if (!isInsideDownloadsDir(candidate)) continue;
      try {
        const stats = lstatSync(candidate);
        if (stats.isFile() && Number.isFinite(stats.size) && stats.size >= 0) {
          filePath = candidate;
          chosenFormat = fmt;
          break;
        }
      } catch {
        // try next format
      }
    }
    if (!filePath || !chosenFormat) {
      return jsonErrorResponse(404, "subtitle not found");
    }
    const totalSize = statSync(filePath).size;
    const headers: Record<string, string> = {
      "Content-Type":
        chosenFormat === "srt"
          ? "application/x-subrip; charset=utf-8"
          : "text/vtt; charset=utf-8",
      "Content-Length": String(totalSize),
      "Cache-Control": "no-store",
      "X-Preet-Source": "offline",
      "X-Content-Type-Options": "nosniff",
    };
    if (method === "HEAD") {
      return new Response(null, { status: 200, headers });
    }
    return new Response(Bun.file(filePath), { status: 200, headers });
  };

  return {
    downloadsDir,
    maxBytes,
    maxConcurrent,
    startDownload,
    pauseDownload,
    resumeDownload,
    retryDownload,
    purgeDownloads,
    cancelAndRemove,
    listDownloads: () => {
      try {
        return store.listDownloads().map(mapRecordWithMeta);
      } catch {
        return [];
      }
    },
    getDownload: (videoId: string) => {
      if (!isValidOfflineVideoId(videoId)) return null;
      try {
        const row = store.getDownload(videoId);
        return row ? mapRecordWithMeta(row) : null;
      } catch {
        return null;
      }
    },
    getCompletedFilePath,
    serveDownloadStream,
    listSubtitleLangs,
    serveSubtitleFile,
    getTotalUsedBytes,
    waitForIdle,
    shutdown,
  };
}
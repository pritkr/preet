/**
 * Authoritative playback and queue revision state for the dev media bridge.
 *
 * Exposes `bridgeEpochId` (fresh per bridge process) and monotonic
 * `committedQueueRev` so clients can detect bridge restarts and reconcile
 * concurrent queue mutations cleanly.
 */

import { randomBytes } from "node:crypto";

export type Backend = "mpv" | "ffplay" | "none";

export const IOS_USER_AGENT =
  "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X)";
export const MAX_ERROR_LEN = 160;
export const FATAL_STDERR_RE =
  /(?:HTTP error \d+|Server returned \d+|Invalid data found|Error opening input|Failed to open|Could not open|Option .+ not found|No such filter|Connection refused|SDL_OpenAudio|Unable to open audio|partial file)/i;

export interface StreamMeta {
  url: string;
  token: string;
  totalSize: number | null;
  contentType: string;
  supportsRange: boolean;
  userAgent: string;
  anonymousOnly: boolean;
}

export interface PlaybackState {
  bridgeEpochId: string;
  committedQueueRev: number;
  proc: Bun.Subprocess | null;
  url: string | null;
  hlsManifestUrl: string | null;
  userAgent: string;
  anonymousOnly: boolean;
  isHls: boolean;
  hlsFallbackAttempted: boolean;
  stream: StreamMeta | null;
  streamAbort: AbortController | null;
  playing: boolean;
  paused: boolean;
  ended: boolean;
  lastError: string | null;
  volumePct: number;
  startOffsetMs: number;
  startedAtMs: number;
  pausedAtMs: number;
  accumulatedPausedMs: number;
  generation: number;
  playbackOpSeq: number;
}

export interface PlaybackSnapshot {
  playing: boolean;
  paused: boolean;
  ended: boolean;
  lastError: string | null;
  positionMs: number;
  volumePct: number;
  backend: Backend;
  bridgeEpochId: string;
  committedQueueRev: number;
}

export function createBridgeEpochId(): string {
  return randomBytes(8).toString("hex");
}

export function createPlaybackState(epochId = createBridgeEpochId()): PlaybackState {
  return {
    bridgeEpochId: epochId,
    committedQueueRev: 0,
    proc: null,
    url: null,
    hlsManifestUrl: null,
    userAgent: IOS_USER_AGENT,
    anonymousOnly: false,
    isHls: false,
    hlsFallbackAttempted: false,
    stream: null,
    streamAbort: null,
    playing: false,
    paused: false,
    ended: false,
    lastError: null,
    volumePct: 100,
    startOffsetMs: 0,
    startedAtMs: 0,
    pausedAtMs: 0,
    accumulatedPausedMs: 0,
    generation: 0,
    playbackOpSeq: 0,
  };
}

export const state: PlaybackState = createPlaybackState();

export function bumpCommittedQueueRev(target: PlaybackState = state): number {
  target.committedQueueRev += 1;
  return target.committedQueueRev;
}

export function getBridgeMeta(target: PlaybackState = state): {
  bridgeEpochId: string;
  committedQueueRev: number;
} {
  return {
    bridgeEpochId: target.bridgeEpochId,
    committedQueueRev: target.committedQueueRev,
  };
}

export function resetPlaybackFields(
  target: PlaybackState,
  clearError = true,
  bumpOpSeq = true,
): { proc: Bun.Subprocess | null; abort: AbortController | null } {
  if (bumpOpSeq) {
    target.playbackOpSeq += 1;
  }
  target.generation += 1;
  const proc = target.proc;
  const abort = target.streamAbort;
  target.proc = null;
  target.stream = null;
  target.streamAbort = null;
  target.playing = false;
  target.paused = false;
  target.ended = false;
  if (clearError) target.lastError = null;
  target.url = null;
  target.hlsManifestUrl = null;
  target.userAgent = IOS_USER_AGENT;
  target.anonymousOnly = false;
  target.isHls = false;
  target.hlsFallbackAttempted = false;
  target.startOffsetMs = 0;
  target.startedAtMs = 0;
  target.pausedAtMs = 0;
  target.accumulatedPausedMs = 0;
  return { proc, abort };
}

export function estimatePositionMs(target: PlaybackState = state, nowMs = Date.now()): number {
  if (!target.playing) return target.startOffsetMs;
  const now = target.paused ? target.pausedAtMs : nowMs;
  const elapsed = Math.max(0, now - target.startedAtMs - target.accumulatedPausedMs);
  return Math.round(target.startOffsetMs + elapsed);
}

export function buildPlaybackSnapshot(
  backend: Backend,
  positionMs: number,
  target: PlaybackState = state,
): PlaybackSnapshot {
  return {
    playing: target.playing,
    paused: target.paused,
    ended: target.ended,
    lastError: target.lastError,
    positionMs,
    volumePct: target.volumePct,
    backend,
    bridgeEpochId: target.bridgeEpochId,
    committedQueueRev: target.committedQueueRev,
  };
}

export function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

export function log(msg: string): void {
  process.stdout.write(`[dev_media_bridge] ${msg}\n`);
}

export function redactUrl(raw: string): string {
  try {
    const parsed = new URL(raw);
    return `${parsed.protocol}//${parsed.host}/[redacted]`;
  } catch {
    return "[invalid-url]";
  }
}

export function redactErrorText(raw: string): string {
  const sanitized = raw
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(/\b(?:authorization|x-goog-[a-z0-9-]+)\s*:\s*[^\r\n]+/gi, "[redacted-header]")
    .replace(/\bSAPISIDHASH\s+\S+/gi, "SAPISIDHASH [redacted]")
    .replace(/\b(?:sig|lsig|signature|token|pot|cookie|sapisid|__secure-[a-z0-9-]+)=[^&\s;]+/gi, "[redacted]")
    .replace(/\s+/g, " ")
    .trim();
  if (!sanitized) return "";
  return sanitized.length > MAX_ERROR_LEN ? `${sanitized.slice(0, MAX_ERROR_LEN - 3)}...` : sanitized;
}

export function extractFatalStderrReason(stderrText: string): string | null {
  if (!stderrText.trim()) return null;
  const lines = stderrText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  for (const line of lines) {
    if (FATAL_STDERR_RE.test(line)) {
      return redactErrorText(line);
    }
  }
  return null;
}

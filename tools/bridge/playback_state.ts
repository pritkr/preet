/**
 * Authoritative playback and queue revision state for the dev media bridge.
 *
 * Exposes `bridgeEpochId` (fresh per bridge process) and monotonic
 * `committedQueueRev` so clients can detect bridge restarts and reconcile
 * concurrent queue mutations cleanly.
 */

import { randomBytes } from "node:crypto";

import { redactAuthError } from "../auth_vault";

export type Backend = "mpv" | "ffplay" | "none";
export type AudioQuality = "low" | "medium" | "high" | "opus";

export const EQ_FREQUENCIES_HZ = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;
export const DEFAULT_EQ_BANDS: readonly number[] = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
export const MIN_EQ_DB = -12;
export const MAX_EQ_DB = 12;
export const MIN_SPEED = 0.25;
export const MAX_SPEED = 4.0;
export const MAX_CROSSFADE_MS = 12_000;

export type PlaybackEventType =
  | "playing"
  | "paused"
  | "resumed"
  | "stopped"
  | "ended"
  | "seek"
  | "volume"
  | "mute"
  | "speed"
  | "eq"
  | "normalize"
  | "gapless"
  | "crossfade"
  | "quality"
  | "error"
  | "queue_next";

export interface PlaybackEvent {
  type: PlaybackEventType;
  atMs: number;
  bridgeEpochId: string;
  positionMs?: number;
  volumePct?: number;
  muted?: boolean;
  speed?: number;
  audioQuality?: AudioQuality;
  crossfadeMs?: number;
  gapless?: boolean;
  normalize?: boolean;
  error?: string | null;
}

export type PlaybackEventListener = (event: PlaybackEvent) => void;

export const IOS_USER_AGENT =
  "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X)";
export const MAX_ERROR_LEN = 160;
export const FATAL_STDERR_RE =
  /(?:^ERROR:\s+\S+|HTTP error \d+|Server returned \d+|Invalid data found|Error opening input|Failed to open|Could not open|Option .+ not found|No such filter|Connection refused|SDL_OpenAudio|Unable to open audio|partial file)/i;

export interface StreamMeta {
  url: string;
  token: string;
  totalSize: number | null;
  contentType: string;
  supportsRange: boolean;
  userAgent: string;
  anonymousOnly: boolean;
  filePath?: string;
  fileDone?: boolean;
  fileFailed?: boolean;
  fileAbort?: AbortController;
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
  streams: Map<string, StreamMeta>;
  streamAbort: AbortController | null;
  playing: boolean;
  paused: boolean;
  ended: boolean;
  lastError: string | null;
  volumePct: number;
  muted: boolean;
  speed: number;
  audioQuality: AudioQuality;
  eqBands: number[];
  normalize: boolean;
  gapless: boolean;
  crossfadeMs: number;
  nextQueuedUrl: string | null;
  nextQueuedVideoId: string | null;
  nextQueuedStreamToken: string | null;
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

export interface ExtendedPlaybackSnapshot extends PlaybackSnapshot {
  muted: boolean;
  speed: number;
  audioQuality: AudioQuality;
  eqBands: number[];
  normalize: boolean;
  gapless: boolean;
  crossfadeMs: number;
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
    streams: new Map(),
    streamAbort: null,
    playing: false,
    paused: false,
    ended: false,
    lastError: null,
    volumePct: 100,
    muted: false,
    speed: 1.0,
    audioQuality: "high",
    eqBands: [...DEFAULT_EQ_BANDS],
    normalize: false,
    gapless: true,
    crossfadeMs: 0,
    nextQueuedUrl: null,
    nextQueuedVideoId: null,
    nextQueuedStreamToken: null,
    startOffsetMs: 0,
    startedAtMs: 0,
    pausedAtMs: 0,
    accumulatedPausedMs: 0,
    generation: 0,
    playbackOpSeq: 0,
  };
}

export type StreamMode = "native";

export function resolveStreamMode(_env: Record<string, string | undefined> = process.env): StreamMode {
  return "native";
}

export function registerStream(meta: StreamMeta, target: PlaybackState = state): void {
  target.streams.set(meta.token, meta);
}

export function lookupStream(token: string, target: PlaybackState = state): StreamMeta | null {
  return target.streams.get(token) ?? (target.stream?.token === token ? target.stream : null);
}

export function unregisterStream(token: string, target: PlaybackState = state): void {
  target.streams.delete(token);
}

export function clearStreams(target: PlaybackState = state): StreamMeta[] {
  const removed = Array.from(target.streams.values());
  target.streams.clear();
  return removed;
}

export const state: PlaybackState = createPlaybackState();

const eventListeners = new Set<PlaybackEventListener>();

export function subscribePlaybackEvents(listener: PlaybackEventListener): () => void {
  eventListeners.add(listener);
  return () => {
    eventListeners.delete(listener);
  };
}

export function emitPlaybackEvent(
  type: PlaybackEventType,
  extra: Omit<PlaybackEvent, "type" | "atMs" | "bridgeEpochId"> = {},
  target: PlaybackState = state,
): void {
  const event: PlaybackEvent = {
    type,
    atMs: Date.now(),
    bridgeEpochId: target.bridgeEpochId,
    ...extra,
  };
  for (const listener of eventListeners) {
    try {
      listener(event);
    } catch {
      // Listeners must never break playback state transitions.
    }
  }
}

export function isValidAudioQuality(raw: unknown): raw is AudioQuality {
  return raw === "low" || raw === "medium" || raw === "high" || raw === "opus";
}

export function normalizeEqBands(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [...DEFAULT_EQ_BANDS];
  const out = [...DEFAULT_EQ_BANDS];
  const limit = Math.min(raw.length, EQ_FREQUENCIES_HZ.length);
  for (let i = 0; i < limit; i++) {
    const v = raw[i];
    if (typeof v === "number" && Number.isFinite(v)) {
      out[i] = Math.round(clamp(v, MIN_EQ_DB, MAX_EQ_DB) * 10) / 10;
    }
  }
  return out;
}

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
): { proc: Bun.Subprocess | null; abort: AbortController | null; streams: StreamMeta[] } {
  if (bumpOpSeq) {
    target.playbackOpSeq += 1;
  }
  target.generation += 1;
  const proc = target.proc;
  const abort = target.streamAbort;
  const streams = clearStreams(target);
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
  target.nextQueuedUrl = null;
  target.nextQueuedVideoId = null;
  target.nextQueuedStreamToken = null;
  target.startOffsetMs = 0;
  target.startedAtMs = 0;
  target.pausedAtMs = 0;
  target.accumulatedPausedMs = 0;
  return { proc, abort, streams };
}

export function estimatePositionMs(target: PlaybackState = state, nowMs = Date.now()): number {
  if (!target.playing) return target.startOffsetMs;
  const now = target.paused ? target.pausedAtMs : nowMs;
  const elapsed = Math.max(0, now - target.startedAtMs - target.accumulatedPausedMs) * target.speed;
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

export function buildExtendedPlaybackSnapshot(
  backend: Backend,
  positionMs: number,
  target: PlaybackState = state,
): ExtendedPlaybackSnapshot {
  return {
    ...buildPlaybackSnapshot(backend, positionMs, target),
    muted: target.muted,
    speed: target.speed,
    audioQuality: target.audioQuality,
    eqBands: [...target.eqBands],
    normalize: target.normalize,
    gapless: target.gapless,
    crossfadeMs: target.crossfadeMs,
  };
}

export function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

export function log(msg: string): void {
  process.stdout.write(`[dev_media_bridge] ${msg}\n`);
}

export function redactUrl(raw: unknown): string {
  if (typeof raw !== "string") return "[invalid-url]";
  try {
    const parsed = new URL(raw);
    return `${parsed.protocol}//${parsed.host}/[redacted]`;
  } catch {
    return "[invalid-url]";
  }
}

export function redactErrorText(raw: unknown): string {
  if (typeof raw !== "string" || raw.length === 0) return "";
  const sanitized = redactAuthError(raw)
    .replace(/https?:\/\/\S+/gi, "[url]")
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

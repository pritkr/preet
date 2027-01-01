/**
 * `mpv` (preferred) / `ffplay` (fallback) subprocess engine with UNIX socket
 * JSON IPC, bounded stdout/stderr ring buffer capture, and clean teardown.
 */

import net from "node:net";
import { randomBytes } from "node:crypto";
import { existsSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  consumePrefetch,
  probeStream,
  resolveUserAgent,
} from "./innertube_resolver";
import {
  type AudioQuality,
  type Backend,
  type ExtendedPlaybackSnapshot,
  EQ_FREQUENCIES_HZ,
  IOS_USER_AGENT,
  MAX_CROSSFADE_MS,
  MAX_SPEED,
  MIN_SPEED,
  type StreamMeta,
  type StreamMode,
  buildExtendedPlaybackSnapshot,
  clamp,
  clearStreams,
  emitPlaybackEvent,
  estimatePositionMs,
  extractFatalStderrReason,
  log,
  normalizeEqBands,
  redactErrorText,
  redactUrl,
  registerStream,
  resetPlaybackFields,
  resolveStreamMode,
  state,
  unregisterStream,
} from "./playback_state";

export const LIMITER_CEILING_DB = -1.0;
export const LIMITER_CEILING = "0.891"; // ~ -1.0 dBTP (10^(-1/20))
export const LIMITER_FILTER = `alimiter=limit=${LIMITER_CEILING}:attack=1.5:release=50:asc=1:level=disabled`;

const mpvPath = Bun.which("mpv");
const ffplayPath = Bun.which("ffplay");
export const BACKEND: Backend = mpvPath ? "mpv" : ffplayPath ? "ffplay" : "none";
export const ipcSocketPath = join(tmpdir(), `preet-dev-media-${process.pid}.sock`);

const YOUTUBE_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const MAX_RING_BYTES = 16 * 1024;
let queueNextOpSeq = 0;
const liveSubprocs = new Set<Bun.Subprocess>();

function trackSubprocess(proc: Bun.Subprocess | null | undefined): void {
  if (!proc) return;
  liveSubprocs.add(proc);
  void proc.exited
    .catch(() => -1)
    .finally(() => {
      liveSubprocs.delete(proc);
    });
}

function isProcessAlive(proc: Bun.Subprocess): boolean {
  return proc.exitCode === null && proc.signalCode === null;
}

export function getLiveSubprocessCount(): number {
  let count = 0;
  for (const proc of liveSubprocs) {
    if (isProcessAlive(proc)) count++;
  }
  return count;
}
let lastBridgeHost = "127.0.0.1";
let lastBridgePort = 18923;
let pendingFfplayVolume: number | null = null;
let ffplayVolumeInFlight = false;
let pendingMpvAf: string | null = null;
let mpvAfInFlight = false;

export function isValidYouTubeVideoId(raw: unknown): raw is string {
  return typeof raw === "string" && YOUTUBE_VIDEO_ID_RE.test(raw.trim());
}

export type QualityFormatTier = AudioQuality | "lossless";

export function normalizeQualityTier(raw: unknown): QualityFormatTier {
  if (typeof raw !== "string") return "high";
  const key = raw.trim().toLowerCase();
  if (key === "low" || key === "medium" || key === "high" || key === "opus" || key === "lossless") {
    return key;
  }
  return "high";
}

export function shouldUseYtdlpBuffer(
  _videoId: string | null,
  _streamMode: StreamMode = resolveStreamMode(),
  _hasYtdlp: boolean = false,
): boolean {
  return false;
}

function removeTempFile(filePath: string | null | undefined): void {
  if (!filePath) return;
  try {
    if (existsSync(filePath)) unlinkSync(filePath);
  } catch {
    // ignore cleanup failures
  }
}

export function isWithinSeekableRanges(targetSec: number, cacheState: unknown, edgeMarginSec = 0.25): boolean {
  if (typeof targetSec !== "number" || !Number.isFinite(targetSec) || targetSec < 0) return false;
  if (!cacheState || typeof cacheState !== "object") return false;
  const ranges = (cacheState as { "seekable-ranges"?: unknown })["seekable-ranges"];
  if (!Array.isArray(ranges)) return false;
  const margin = Number.isFinite(edgeMarginSec) ? Math.max(0, edgeMarginSec) : 0.25;
  for (const range of ranges) {
    if (!range || typeof range !== "object") continue;
    const { start, end } = range as { start?: unknown; end?: unknown };
    if (typeof start !== "number" || !Number.isFinite(start)) continue;
    if (typeof end !== "number" || !Number.isFinite(end)) continue;
    if (end <= start) continue;
    const upper = Math.max(start, end - margin);
    if (targetSec >= start && targetSec <= upper) return true;
  }
  return false;
}

export function resolvePipePositionMs(mpvTimePosSec: number, baseOffsetMs: number): number {
  const sec = Number.isFinite(mpvTimePosSec) ? mpvTimePosSec : 0;
  const base = Number.isFinite(baseOffsetMs) ? baseOffsetMs : 0;
  const total = base + sec * 1000;
  if (!Number.isFinite(total)) return 0;
  return Math.max(0, Math.round(total));
}

async function terminateProcess(proc: Bun.Subprocess | null, waitMs = 300): Promise<void> {
  if (!proc) return;
  if (!isProcessAlive(proc)) {
    liveSubprocs.delete(proc);
    return;
  }
  try { proc.kill("SIGTERM"); } catch { /* already exited */ }
  let timer: ReturnType<typeof setTimeout> | null = null;
  const exited = proc.exited.catch(() => -1);
  try {
    await Promise.race([
      exited,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, waitMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
  if (isProcessAlive(proc)) {
    try { proc.kill("SIGKILL"); } catch { /* ignore */ }
    let killTimer: ReturnType<typeof setTimeout> | null = null;
    try {
      await Promise.race([
        exited,
        new Promise<void>((resolve) => {
          killTimer = setTimeout(resolve, Math.min(Math.max(waitMs, 100), 300));
          killTimer.unref?.();
        }),
      ]);
    } finally {
      if (killTimer !== null) clearTimeout(killTimer);
    }
  }
  if (!isProcessAlive(proc)) liveSubprocs.delete(proc);
}

async function cancelPrebuffer(): Promise<void> {
  if (state.nextQueuedStreamToken) {
    unregisterStream(state.nextQueuedStreamToken);
    state.nextQueuedStreamToken = null;
  }
}

export interface SpawnOptions {
  reuseStreamMeta?: StreamMeta | null;
  hlsManifestUrl?: string | null;
  videoId?: string | null;
  isHls?: boolean;
  hlsFallbackAttempted?: boolean;
  userAgent?: string;
  anonymousOnly?: boolean;
}

class RingTextBuffer {
  private buf = "";
  append(chunk: string): void {
    if (!chunk) return;
    this.buf += chunk;
    if (this.buf.length > MAX_RING_BYTES) this.buf = this.buf.slice(this.buf.length - MAX_RING_BYTES);
  }
  toString(): string { return this.buf; }
}

async function drainToRing(stream: unknown, ring: RingTextBuffer): Promise<void> {
  if (!stream || typeof stream === "number") return;
  const reader = (stream as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value?.byteLength) ring.append(decoder.decode(value, { stream: true }));
    }
    ring.append(decoder.decode());
  } catch { /* closed pipe */ }
}

export function removeIpcSocket(): void {
  try { if (existsSync(ipcSocketPath)) unlinkSync(ipcSocketPath); } catch { /* ignore */ }
}

export function forceKillAndCleanup(): void {
  for (const proc of Array.from(liveSubprocs)) {
    try { if (isProcessAlive(proc)) proc.kill("SIGKILL"); } catch { /* ignore */ }
    liveSubprocs.delete(proc);
  }
  try { state.proc?.kill("SIGKILL"); } catch { /* ignore */ }
  clearStreams();
  removeIpcSocket();
}

export function sendMpvCommand(command: unknown[], timeoutMs = 400): Promise<{ ok: boolean; data?: unknown }> {
  if (BACKEND !== "mpv" || !existsSync(ipcSocketPath)) return Promise.resolve({ ok: false });
  return new Promise((resolve) => {
    let settled = false;
    let buf = "";
    const finish = (res: { ok: boolean; data?: unknown }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { socket.destroy(); } catch { /* ignore */ }
      resolve(res);
    };
    const socket = net.createConnection(ipcSocketPath);
    const timer = setTimeout(() => finish({ ok: false }), timeoutMs);
    socket.on("error", () => finish({ ok: false }));
    socket.on("connect", () => socket.write(`${JSON.stringify({ command })}\n`));
    socket.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      const nl = buf.indexOf("\n");
      if (nl === -1) return;
      try {
        const parsed = JSON.parse(buf.slice(0, nl).trim()) as { error?: string; data?: unknown };
        finish({ ok: parsed.error === "success", data: parsed.data });
      } catch { finish({ ok: false }); }
    });
  });
}

export async function stopChild(clearError = true, bumpOpSeq = true): Promise<void> {
  const { proc, abort, streams } = resetPlaybackFields(state, clearError, bumpOpSeq);
  const myOp = state.playbackOpSeq;
  queueNextOpSeq++;
  try { abort?.abort(); } catch { /* ignore */ }
  for (const s of streams) {
    try { s.fileAbort?.abort(); } catch { /* ignore */ }
    if (s.filePath) removeTempFile(s.filePath);
  }
  await cancelPrebuffer();
  if (!proc) {
    if (state.playbackOpSeq === myOp && state.proc === null) removeIpcSocket();
    return;
  }
  try {
    if (BACKEND === "mpv" && state.playbackOpSeq === myOp) await sendMpvCommand(["quit"], 200);
    else if (BACKEND === "ffplay") { try { proc.kill("SIGCONT"); } catch { /* ignore */ } }
  } catch { /* already exited */ }
  await terminateProcess(proc, 600);
  if (state.playbackOpSeq === myOp && state.proc === null) removeIpcSocket();
}

export type CrossfadeCurve = "equal_power" | "s_curve" | "linear";
export const DEFAULT_CROSSFADE_CURVE: CrossfadeCurve = "equal_power";
const CROSSFADE_HALF_PI = Math.PI / 2;

let activeCrossfadeCurve: CrossfadeCurve = DEFAULT_CROSSFADE_CURVE;

export function isValidCrossfadeCurve(raw: unknown): raw is CrossfadeCurve {
  return raw === "equal_power" || raw === "s_curve" || raw === "linear";
}

export function clampCrossfadeProgress(progress: number): number {
  if (!Number.isFinite(progress)) {
    return progress === Number.POSITIVE_INFINITY ? 1 : 0;
  }
  return clamp(progress, 0, 1);
}

/**
 * Evaluates crossfade gains matching C11 `preet_crossfade_eval` and Blood
 * `crossfade_gains` within `<= 1e-4`.
 */
export function evalCrossfadeGains(
  curve: CrossfadeCurve,
  progress: number,
): { gainOut: number; gainIn: number } {
  const t = clampCrossfadeProgress(progress);
  if (t === 0) return { gainOut: 1, gainIn: 0 };
  if (t === 1) return { gainOut: 0, gainIn: 1 };
  switch (curve) {
    case "s_curve": {
      const s = t * t * (3 - 2 * t);
      return { gainOut: 1 - s, gainIn: s };
    }
    case "linear":
      return { gainOut: 1 - t, gainIn: t };
    case "equal_power":
    default: {
      const angle = t * CROSSFADE_HALF_PI;
      return { gainOut: Math.cos(angle), gainIn: Math.sin(angle) };
    }
  }
}

export function getCrossfadeCurve(): CrossfadeCurve {
  return activeCrossfadeCurve;
}

export function setCrossfadeCurve(curve: CrossfadeCurve): CrossfadeCurve {
  activeCrossfadeCurve = isValidCrossfadeCurve(curve) ? curve : DEFAULT_CROSSFADE_CURVE;
  emitPlaybackEvent("crossfade", { crossfadeMs: state.crossfadeMs });
  return activeCrossfadeCurve;
}

function resolveAfadeCurve(curve: CrossfadeCurve): "qsin" | "hsin" | "tri" {
  switch (curve) {
    case "s_curve":
      return "hsin";
    case "linear":
      return "tri";
    case "equal_power":
    default:
      return "qsin";
  }
}

export interface AudioFilterOptions {
  muted?: boolean;
  eqBands?: readonly number[];
  normalize?: boolean;
  atempoSpeed?: number;
  crossfadeMs?: number;
  crossfadeCurve?: CrossfadeCurve;
  crossfadeProgress?: number;
}

/**
 * Computes preamp headroom attenuation in dB (<= 0) to place before the 10-band
 * EQ whenever volume boost > 100% or any EQ band > 0 dB, keeping headroom
 * safe upstream of the -1.0 dBTP brickwall limiter.
 */
export function computePreampHeadroomDb(
  volumePct: number,
  eqBands?: readonly number[],
  muted = false,
): number {
  if (muted) return 0;
  const clampedVol = Number.isFinite(volumePct) ? clamp(volumePct, 0, 200) : 100;
  const volBoostDb = clampedVol > 100 ? 20 * Math.log10(clampedVol / 100) : 0;
  const maxEqBoostDb =
    eqBands && eqBands.length > 0
      ? Math.max(0, ...normalizeEqBands(eqBands))
      : 0;
  const totalBoostDb = volBoostDb + maxEqBoostDb;
  if (totalBoostDb <= 0) return 0;
  const rounded = Math.round(totalBoostDb * 10) / 10;
  return rounded > 0 ? -rounded : 0;
}

/**
 * Builds an ffmpeg/mpv lavfi audio filter chain:
 *   volume -> optional atempo (ffplay) -> optional preamp headroom compensation
 *   -> optional 10-band EQ -> optional dynaudnorm
 *   -> optional crossfade fade-in envelope -> -1.0 dBTP limiter (ALWAYS last).
 */
export function buildAudioFilter(volumePct: number, opts: AudioFilterOptions = {}): string {
  const effectiveVol = opts.muted ? 0 : Number.isFinite(volumePct) ? clamp(volumePct, 0, 200) : 100;
  const filters: string[] = [`volume=${(effectiveVol / 100).toFixed(3)}`];

  if (typeof opts.atempoSpeed === "number" && Number.isFinite(opts.atempoSpeed)) {
    let remaining = clamp(opts.atempoSpeed, MIN_SPEED, MAX_SPEED);
    while (remaining > 2.0 + 1e-6) {
      filters.push("atempo=2.000");
      remaining /= 2.0;
    }
    while (remaining < 0.5 - 1e-6) {
      filters.push("atempo=0.500");
      remaining /= 0.5;
    }
    if (Math.abs(remaining - 1.0) > 1e-3) {
      filters.push(`atempo=${remaining.toFixed(3)}`);
    }
  }

  // Guarantee preamp headroom compensation before the 10-band EQ whenever
  // boost > 100% or any band > 0 dB.
  const preampDb = computePreampHeadroomDb(effectiveVol, opts.eqBands, Boolean(opts.muted));
  if (preampDb < 0) {
    filters.push(`volume=${preampDb.toFixed(1)}dB`);
  }

  if (opts.eqBands && opts.eqBands.length > 0) {
    const normalized = normalizeEqBands(opts.eqBands);
    for (let i = 0; i < EQ_FREQUENCIES_HZ.length; i++) {
      const gainDb = normalized[i];
      if (Math.abs(gainDb) >= 0.1) {
        filters.push(`equalizer=f=${EQ_FREQUENCIES_HZ[i]}:t=q:w=1.41:g=${gainDb.toFixed(1)}`);
      }
    }
  }

  if (opts.normalize) {
    filters.push("dynaudnorm=f=150:g=15");
  }

  const rawCrossfadeMs =
    typeof opts.crossfadeMs === "number" && Number.isFinite(opts.crossfadeMs)
      ? Math.round(clamp(opts.crossfadeMs, 0, MAX_CROSSFADE_MS))
      : 0;
  if (rawCrossfadeMs > 0) {
    const curve = isValidCrossfadeCurve(opts.crossfadeCurve) ? opts.crossfadeCurve : DEFAULT_CROSSFADE_CURVE;
    if (typeof opts.crossfadeProgress === "number") {
      const { gainIn } = evalCrossfadeGains(curve, opts.crossfadeProgress);
      filters.push(`volume=${gainIn.toFixed(4)}`);
    } else {
      const durationSec = (rawCrossfadeMs / 1000).toFixed(3);
      filters.push(`afade=t=in:st=0:d=${durationSec}:curve=${resolveAfadeCurve(curve)}`);
    }
  }

  // Always end with the -1.0 dBTP brickwall safety limiter.
  filters.push(LIMITER_FILTER);
  return filters.join(",");
}

/**
 * Returns true when the signal chain can exceed unity gain and therefore needs
 * the brickwall limiter: volume boost above 100% or any positive EQ band gain.
 */
export function needsBrickwallLimiter(volumePct: number, eqBands?: readonly number[]): boolean {
  if (Number.isFinite(volumePct) && volumePct > 100) return true;
  if (!eqBands || eqBands.length === 0) return false;
  return normalizeEqBands(eqBands).some((gainDb) => gainDb > 0);
}

function buildCurrentAudioFilter(
  volumePct = state.volumePct,
  includeAtempo = false,
  applyCrossfadeHandoff = false,
): string {
  return buildAudioFilter(volumePct, {
    muted: state.muted,
    eqBands: state.eqBands,
    normalize: state.normalize,
    ...(includeAtempo ? { atempoSpeed: state.speed } : {}),
    ...(applyCrossfadeHandoff && state.crossfadeMs > 0
      ? { crossfadeMs: state.crossfadeMs, crossfadeCurve: activeCrossfadeCurve }
      : {}),
  });
}

function makeStreamMeta(url: string, totalSize: number | null, contentType: string, userAgent: string, anonymousOnly: boolean): StreamMeta {
  return { url, token: randomBytes(16).toString("hex"), totalSize, contentType, supportsRange: true, userAgent, anonymousOnly };
}

export async function spawnPlayback(
  host: string,
  port: number,
  url: string,
  volumePct: number,
  startMs: number,
  keepPaused = false,
  options?: SpawnOptions,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (BACKEND === "none") {
    state.lastError = "no audio backend available (install mpv or ffplay)";
    return { ok: false, error: state.lastError };
  }
  lastBridgeHost = host;
  lastBridgePort = port;
  const hlsManifestUrl = options?.hlsManifestUrl ?? null;
  const isHls = options?.isHls ?? false;
  const hlsFallbackAttempted = options?.hlsFallbackAttempted ?? false;
  const reuseStreamMeta = options?.reuseStreamMeta ?? null;
  const userAgent = resolveUserAgent(options?.userAgent);
  const anonymousOnly = options?.anonymousOnly ?? false;
  const myOp = ++state.playbackOpSeq;
  await stopChild(true, false);
  if (myOp !== state.playbackOpSeq) return { ok: false, error: "playback superseded" };

  let streamMeta: StreamMeta | null = null;
  if (!isHls) {
    if (reuseStreamMeta && reuseStreamMeta.url === url && reuseStreamMeta.anonymousOnly === anonymousOnly && !reuseStreamMeta.filePath) {
      streamMeta = makeStreamMeta(url, reuseStreamMeta.totalSize, reuseStreamMeta.contentType, userAgent, anonymousOnly);
    } else {
      const hit = consumePrefetch(url, userAgent, anonymousOnly);
      if (hit) {
        if (hit.supportsRange) streamMeta = makeStreamMeta(url, hit.totalSize, hit.contentType, userAgent, anonymousOnly);
      } else {
        const probe = await probeStream(url, userAgent, anonymousOnly);
        if (myOp !== state.playbackOpSeq) return { ok: false, error: "playback superseded" };
        if (!probe.ok) {
          if (hlsManifestUrl && !hlsFallbackAttempted) {
            log(`probe failed url=${redactUrl(url)} reason=${probe.error}; falling back to hlsManifestUrl`);
            return spawnPlayback(host, port, hlsManifestUrl, volumePct, startMs, keepPaused, {
              hlsManifestUrl, isHls: true, hlsFallbackAttempted: true, userAgent, anonymousOnly,
            });
          }
          state.playing = false; state.paused = false; state.ended = false; state.lastError = probe.error;
          log(`probe failed url=${redactUrl(url)} reason=${probe.error}`);
          return { ok: false, error: probe.error };
        }
        if (probe.supportsRange) streamMeta = makeStreamMeta(url, probe.totalSize, probe.contentType, userAgent, anonymousOnly);
      }
    }
  }

  const clampedVol = Number.isFinite(volumePct) ? clamp(volumePct, 0, 200) : 100;
  const clampedStartMs = Number.isFinite(startMs) ? Math.max(0, Math.round(startMs)) : 0;
  const startSec = (clampedStartMs / 1000).toFixed(3);
  const gen = state.generation;

  const localUrl = streamMeta ? `http://${host}:${port}/_stream/${streamMeta.token}` : null;
  if (streamMeta) registerStream(streamMeta);

  let cmd: string[];
  if (BACKEND === "mpv" && mpvPath) {
    removeIpcSocket();
    cmd = [
      mpvPath, "--no-video", "--no-ytdl", "--no-config", "--msg-level=all=error",
      "--volume=100",
      `--af=${buildCurrentAudioFilter(clampedVol, false, true)}`,
      `--speed=${state.speed.toFixed(3)}`,
      `--gapless-audio=${state.gapless ? "yes" : "no"}`,
      `--input-ipc-server=${ipcSocketPath}`,
    ];
    if (!localUrl) {
      cmd.push(`--user-agent=${userAgent}`);
    }
    if (clampedStartMs > 0) cmd.push(`--start=${startSec}`);
    if (keepPaused) cmd.push("--pause=yes");
    cmd.push("--", localUrl ?? url);
  } else if (ffplayPath) {
    cmd = [ffplayPath, "-vn", "-nodisp", "-autoexit", "-nostats", "-loglevel", "warning"];
    if (!localUrl) cmd.push("-user_agent", userAgent, "-reconnect", "1", "-reconnect_streamed", "1", "-reconnect_delay_max", "5");
    cmd.push("-af", buildCurrentAudioFilter(clampedVol, true, true));
    if (clampedStartMs > 0) cmd.push("-ss", startSec);
    cmd.push(localUrl ?? url);
  } else {
    if (streamMeta) unregisterStream(streamMeta.token);
    state.lastError = "no audio backend available";
    return { ok: false, error: state.lastError };
  }

  state.stream = streamMeta;
  state.streamAbort = streamMeta ? new AbortController() : null;
  let proc: Bun.Subprocess;
  try {
    proc = Bun.spawn(cmd, {
      stdin: "ignore",
      stdout: BACKEND === "mpv" ? "pipe" : "ignore",
      stderr: "pipe",
    });
    trackSubprocess(proc);
  } catch (err) {
    if (streamMeta) unregisterStream(streamMeta.token);
    const msg = redactErrorText(`failed to start ${BACKEND}: ${String(err)}`) || `failed to start ${BACKEND}`;
    state.stream = null; state.streamAbort?.abort(); state.streamAbort = null; state.lastError = msg;
    log(msg);
    return { ok: false, error: msg };
  }

  Object.assign(state, {
    proc, url, hlsManifestUrl, userAgent, anonymousOnly, isHls, hlsFallbackAttempted,
    playing: true, paused: keepPaused, ended: false, lastError: null,
    volumePct: clampedVol, startOffsetMs: clampedStartMs, startedAtMs: Date.now(),
    pausedAtMs: keepPaused ? Date.now() : 0, accumulatedPausedMs: 0,
  });
  if (BACKEND === "ffplay" && keepPaused) { try { proc.kill("SIGSTOP"); } catch { /* ignore */ } }
  emitPlaybackEvent("playing", { positionMs: clampedStartMs, volumePct: clampedVol, speed: state.speed });

  const stdoutRing = new RingTextBuffer();
  const stderrRing = new RingTextBuffer();
  const stdoutDone = drainToRing(proc.stdout, stdoutRing);
  const stderrDone = drainToRing(proc.stderr, stderrRing);
  void proc.exited.then(async (code) => {
    await Promise.race([Promise.all([stdoutDone, stderrDone]), new Promise((r) => setTimeout(r, 200))]);
    if (state.generation !== gen) {
      if (streamMeta) unregisterStream(streamMeta.token);
      return;
    }
    const stderrText = stderrRing.toString();
    const stdoutText = stdoutRing.toString();
    const fatalReason = extractFatalStderrReason(stderrText ? `${stderrText}\n${stdoutText}` : stdoutText);
    const upstreamErr = state.lastError;
    const queuedNext = state.nextQueuedUrl;
    if (code === 0 && !fatalReason && !upstreamErr) {
      state.ended = true; state.lastError = null;
      emitPlaybackEvent("ended", { positionMs: estimatePositionMs() });
      if (queuedNext) emitPlaybackEvent("queue_next");
      log(`${BACKEND} ended cleanly code=0`);
    } else {
      state.ended = false; state.lastError = upstreamErr || fatalReason || `${BACKEND} exited with code ${code}`;
      emitPlaybackEvent("error", { error: state.lastError });
      log(`${BACKEND} failed code=${code} reason=${state.lastError}`);
    }
    if (streamMeta) unregisterStream(streamMeta.token);
    await cancelPrebuffer();
    state.proc = null; state.stream = null; state.streamAbort?.abort(); state.streamAbort = null;
    state.playing = false; state.paused = false; state.url = null; state.hlsManifestUrl = null;
    state.userAgent = IOS_USER_AGENT; state.anonymousOnly = false; state.isHls = false; state.hlsFallbackAttempted = false;
    state.nextQueuedUrl = null;
    removeIpcSocket();
  }).catch(() => {});

  const modeLabel = isHls ? "hls" : streamMeta ? "chunked-range" : "direct";
  log(`play backend=${BACKEND} mode=${modeLabel} quality=${state.audioQuality} url=${redactUrl(url)} volumePct=${clampedVol} startMs=${clampedStartMs}`);
  return { ok: true };
}

export async function getStatus(): Promise<ExtendedPlaybackSnapshot> {
  let positionMs = estimatePositionMs();
  if (BACKEND === "mpv" && state.playing) {
    const res = await sendMpvCommand(["get_property", "time-pos"], 200);
    if (res.ok && typeof res.data === "number" && Number.isFinite(res.data)) positionMs = resolvePipePositionMs(res.data, 0);
  }
  return buildExtendedPlaybackSnapshot(BACKEND, positionMs);
}

export async function pausePlayback(): Promise<void> {
  if (!state.playing || state.paused) return;
  const gen = state.generation;
  if (BACKEND === "mpv") {
    const res = await sendMpvCommand(["set_property", "pause", true]);
    if (res.ok && state.generation === gen && state.playing && !state.paused) {
      state.paused = true; state.pausedAtMs = Date.now();
      emitPlaybackEvent("paused", { positionMs: estimatePositionMs() });
    }
  } else if (BACKEND === "ffplay" && state.proc) {
    try {
      state.proc.kill("SIGSTOP"); state.paused = true; state.pausedAtMs = Date.now();
      emitPlaybackEvent("paused", { positionMs: estimatePositionMs() });
    } catch { /* exited */ }
  }
}

export async function resumePlayback(): Promise<void> {
  if (!state.playing || !state.paused) return;
  const gen = state.generation;
  if (BACKEND === "mpv") {
    const res = await sendMpvCommand(["set_property", "pause", false]);
    if (res.ok && state.generation === gen && state.playing && state.paused) {
      state.accumulatedPausedMs += Math.max(0, Date.now() - state.pausedAtMs); state.pausedAtMs = 0; state.paused = false;
      emitPlaybackEvent("resumed", { positionMs: estimatePositionMs() });
    }
  } else if (BACKEND === "ffplay" && state.proc) {
    try {
      state.proc.kill("SIGCONT"); state.accumulatedPausedMs += Math.max(0, Date.now() - state.pausedAtMs); state.pausedAtMs = 0; state.paused = false;
      emitPlaybackEvent("resumed", { positionMs: estimatePositionMs() });
    } catch { /* exited */ }
  }
}

const currentRestartOpts = (): SpawnOptions => ({
  reuseStreamMeta: state.isHls ? null : state.stream,
  hlsManifestUrl: state.hlsManifestUrl, isHls: state.isHls, hlsFallbackAttempted: state.hlsFallbackAttempted,
  userAgent: state.userAgent, anonymousOnly: state.anonymousOnly,
});

async function applyLiveFilter(host: string, port: number): Promise<void> {
  if (!state.playing || !state.url) return;
  if (BACKEND === "mpv") {
    // Coalesce rapid live DSP updates into serialized `af set` commands for zero-dropout swaps.
    pendingMpvAf = buildCurrentAudioFilter(state.volumePct, false);
    if (mpvAfInFlight) return;
    mpvAfInFlight = true;
    try {
      while (pendingMpvAf !== null && state.playing && state.url) {
        const nextAf = pendingMpvAf;
        pendingMpvAf = null;
        await sendMpvCommand(["af", "set", nextAf]);
      }
    } finally {
      pendingMpvAf = null;
      mpvAfInFlight = false;
    }
    return;
  }
  if (BACKEND === "ffplay") {
    pendingFfplayVolume = state.volumePct;
    if (ffplayVolumeInFlight) return;
    ffplayVolumeInFlight = true;
    try {
      while (pendingFfplayVolume !== null && state.playing && state.url) {
        const targetVol = pendingFfplayVolume;
        pendingFfplayVolume = null;
        if (!(await spawnPlayback(host, port, state.url, targetVol, estimatePositionMs(), state.paused, currentRestartOpts())).ok) break;
      }
    } finally { pendingFfplayVolume = null; ffplayVolumeInFlight = false; }
  }
}

export async function setVolumeLevel(host: string, port: number, nextVol: number): Promise<void> {
  if (typeof nextVol !== "number" || !Number.isFinite(nextVol)) return;
  const clamped = clamp(nextVol, 0, 200);
  state.volumePct = clamped;
  emitPlaybackEvent("volume", { volumePct: clamped, muted: state.muted });
  await applyLiveFilter(host, port);
}

export async function setMuted(host: string, port: number, muted: boolean): Promise<void> {
  state.muted = muted;
  emitPlaybackEvent("mute", { muted, volumePct: state.volumePct });
  await applyLiveFilter(host, port);
}

export async function setEqualizerBands(host: string, port: number, bands: unknown): Promise<number[]> {
  state.eqBands = normalizeEqBands(bands);
  emitPlaybackEvent("eq");
  await applyLiveFilter(host, port);
  return [...state.eqBands];
}

export async function setNormalize(host: string, port: number, enabled: boolean): Promise<void> {
  state.normalize = enabled;
  emitPlaybackEvent("normalize", { normalize: enabled });
  await applyLiveFilter(host, port);
}

export async function setSpeed(host: string, port: number, rawSpeed: number): Promise<number> {
  if (typeof rawSpeed !== "number" || !Number.isFinite(rawSpeed)) return state.speed;
  const nextSpeed = Math.round(clamp(rawSpeed, MIN_SPEED, MAX_SPEED) * 1000) / 1000;
  if (state.playing) {
    // Rebase elapsed time before updating speed so position estimates never jump.
    const currentPos = estimatePositionMs();
    const now = Date.now();
    state.startOffsetMs = currentPos;
    state.startedAtMs = now;
    state.accumulatedPausedMs = 0;
    if (state.paused) state.pausedAtMs = now;
  }
  state.speed = nextSpeed;
  emitPlaybackEvent("speed", { speed: nextSpeed });
  if (!state.playing || !state.url) return nextSpeed;
  if (BACKEND === "mpv") {
    await sendMpvCommand(["set_property", "speed", nextSpeed]);
  } else if (BACKEND === "ffplay") {
    await applyLiveFilter(host, port);
  }
  return nextSpeed;
}

export async function setGapless(enabled: boolean): Promise<void> {
  state.gapless = enabled;
  emitPlaybackEvent("gapless", { gapless: enabled });
  if (BACKEND === "mpv" && state.playing) {
    await sendMpvCommand(["set_property", "gapless-audio", enabled ? "yes" : "no"]);
  }
}

export function setCrossfadeMs(crossfadeMs: number): number {
  const clamped = Number.isFinite(crossfadeMs)
    ? Math.round(clamp(crossfadeMs, 0, MAX_CROSSFADE_MS))
    : crossfadeMs === Number.POSITIVE_INFINITY
      ? MAX_CROSSFADE_MS
      : 0;
  state.crossfadeMs = clamped;
  emitPlaybackEvent("crossfade", { crossfadeMs: clamped });
  return clamped;
}

export function setAudioQuality(quality: AudioQuality): void {
  state.audioQuality = quality;
  emitPlaybackEvent("quality", { audioQuality: quality });
}

export interface QueueNextOptions {
  videoId?: string | null;
  userAgent?: string;
  anonymousOnly?: boolean;
  host?: string;
  port?: number;
}

/**
 * Queues the next track for gapless playback. When `mpv` is warm and running,
 * registers/prebuffers the next track in `state.streams` and sends
 * `["loadfile", localNextUrl, "append-play"]` over the live IPC socket.
 */
export async function queueNextUrl(
  url: string | null,
  opts: QueueNextOptions = {},
): Promise<{ queued: boolean; appended: boolean }> {
  const cleanVideoId = isValidYouTubeVideoId(opts.videoId) ? opts.videoId.trim() : null;
  const myQueueOp = ++queueNextOpSeq;
  const startGen = state.generation;
  await cancelPrebuffer();
  if (myQueueOp !== queueNextOpSeq || state.generation !== startGen) {
    return { queued: false, appended: false };
  }
  if (!url) {
    state.nextQueuedUrl = null;
    state.nextQueuedVideoId = null;
    return { queued: false, appended: false };
  }
  state.nextQueuedUrl = url;
  state.nextQueuedVideoId = cleanVideoId;
  if (BACKEND !== "mpv" || !state.playing || !state.gapless) {
    return { queued: true, appended: false };
  }

  const host = opts.host ?? lastBridgeHost;
  const port = opts.port ?? lastBridgePort;
  const userAgent = resolveUserAgent(opts.userAgent ?? state.userAgent);
  const anonymousOnly = opts.anonymousOnly ?? state.anonymousOnly;

  const meta = makeStreamMeta(url, null, "audio/mp4", userAgent, anonymousOnly);
  registerStream(meta);
  state.nextQueuedStreamToken = meta.token;
  const localNextUrl = `http://${host}:${port}/_stream/${meta.token}`;

  const res = await sendMpvCommand(["loadfile", localNextUrl, "append-play"], 400);
  if (myQueueOp !== queueNextOpSeq || state.generation !== startGen) {
    return { queued: false, appended: false };
  }
  if (res.ok) {
    log(`gapless appended next track via warm mpv IPC`);
    return { queued: true, appended: true };
  }
  await cancelPrebuffer();
  return { queued: true, appended: false };
}

export async function seekToPosition(host: string, port: number, nextPosMs: number): Promise<void> {
  if (typeof nextPosMs !== "number" || !Number.isFinite(nextPosMs)) return;
  const clampedPos = Math.max(0, Math.round(nextPosMs));
  emitPlaybackEvent("seek", { positionMs: clampedPos });
  if (!state.playing || !state.url) { state.startOffsetMs = clampedPos; return; }
  if (BACKEND === "mpv") {
    const gen = state.generation;
    const res = await sendMpvCommand(["set_property", "time-pos", clampedPos / 1000]);
    if (res.ok && state.generation === gen && state.playing) {
      state.startOffsetMs = clampedPos; state.startedAtMs = Date.now(); state.accumulatedPausedMs = 0;
      if (state.paused) state.pausedAtMs = state.startedAtMs;
    }
    return;
  }
  if (BACKEND === "ffplay") await spawnPlayback(host, port, state.url, state.volumePct, clampedPos, state.paused, currentRestartOpts());
}

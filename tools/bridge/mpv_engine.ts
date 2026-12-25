/**
 * `mpv` (preferred) / `ffplay` (fallback) subprocess engine with UNIX socket
 * JSON IPC, bounded stdout/stderr ring buffer capture, and clean teardown.
 */

import net from "node:net";
import { randomBytes } from "node:crypto";
import { existsSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { consumePrefetch, probeStream, resolveUserAgent } from "./innertube_resolver";
import {
  type Backend,
  IOS_USER_AGENT,
  type PlaybackSnapshot,
  type StreamMeta,
  buildPlaybackSnapshot,
  clamp,
  estimatePositionMs,
  extractFatalStderrReason,
  log,
  redactErrorText,
  redactUrl,
  resetPlaybackFields,
  state,
} from "./playback_state";

export const LIMITER_CEILING = "0.891"; // ~ -1.0 dBTP (10^(-1/20))

const mpvPath = Bun.which("mpv");
const ffplayPath = Bun.which("ffplay");
export const BACKEND: Backend = mpvPath ? "mpv" : ffplayPath ? "ffplay" : "none";
export const ipcSocketPath = join(tmpdir(), `preet-dev-media-${process.pid}.sock`);

const MAX_RING_BYTES = 16 * 1024;
let pendingFfplayVolume: number | null = null;
let ffplayVolumeInFlight = false;

export interface SpawnOptions {
  reuseStreamMeta?: StreamMeta | null;
  hlsManifestUrl?: string | null;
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
  try { state.proc?.kill("SIGKILL"); } catch { /* ignore */ }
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
  const { proc, abort } = resetPlaybackFields(state, clearError, bumpOpSeq);
  try { abort?.abort(); } catch { /* ignore */ }
  if (!proc) { removeIpcSocket(); return; }
  try {
    if (BACKEND === "mpv") await sendMpvCommand(["quit"], 200);
    else if (BACKEND === "ffplay") { try { proc.kill("SIGCONT"); } catch { /* ignore */ } }
    proc.kill("SIGTERM");
  } catch { /* already exited */ }
  await Promise.race([proc.exited.catch(() => -1), new Promise((r) => setTimeout(r, 600))]);
  try { if (proc.exitCode === null) proc.kill("SIGKILL"); } catch { /* ignore */ }
  removeIpcSocket();
}

export function buildAudioFilter(volumePct: number): string {
  return `volume=${(clamp(volumePct, 0, 200) / 100).toFixed(3)},alimiter=limit=${LIMITER_CEILING}:level=disabled`;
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
    if (reuseStreamMeta && reuseStreamMeta.url === url && reuseStreamMeta.anonymousOnly === anonymousOnly) {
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

  const clampedVol = clamp(volumePct, 0, 200);
  const clampedStartMs = Math.max(0, Math.round(startMs));
  const startSec = (clampedStartMs / 1000).toFixed(3);
  const gen = state.generation;
  const localUrl = streamMeta ? `http://${host}:${port}/_stream/${streamMeta.token}` : null;

  let cmd: string[];
  if (BACKEND === "mpv" && mpvPath) {
    removeIpcSocket();
    cmd = [
      mpvPath, "--no-video", "--no-ytdl", "--no-config", "--msg-level=all=error",
      "--volume=100", `--af=${buildAudioFilter(clampedVol)}`,
      `--input-ipc-server=${ipcSocketPath}`,
    ];
    if (!localUrl) cmd.push(`--user-agent=${userAgent}`);
    if (clampedStartMs > 0) cmd.push(`--start=${startSec}`);
    if (keepPaused) cmd.push("--pause=yes");
    cmd.push("--", localUrl ?? url);
  } else if (ffplayPath) {
    cmd = [ffplayPath, "-vn", "-nodisp", "-autoexit", "-nostats", "-loglevel", "warning"];
    if (!localUrl) cmd.push("-user_agent", userAgent, "-reconnect", "1", "-reconnect_streamed", "1", "-reconnect_delay_max", "5");
    cmd.push("-af", buildAudioFilter(clampedVol));
    if (clampedStartMs > 0) cmd.push("-ss", startSec);
    cmd.push(localUrl ?? url);
  } else {
    state.lastError = "no audio backend available";
    return { ok: false, error: state.lastError };
  }

  state.stream = streamMeta;
  state.streamAbort = streamMeta ? new AbortController() : null;
  let proc: Bun.Subprocess;
  try {
    proc = Bun.spawn(cmd, { stdin: "ignore", stdout: BACKEND === "mpv" ? "pipe" : "ignore", stderr: "pipe" });
  } catch (err) {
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

  const stdoutRing = new RingTextBuffer();
  const stderrRing = new RingTextBuffer();
  const stdoutDone = drainToRing(proc.stdout, stdoutRing);
  const stderrDone = drainToRing(proc.stderr, stderrRing);
  void proc.exited.then(async (code) => {
    await Promise.race([Promise.all([stdoutDone, stderrDone]), new Promise((r) => setTimeout(r, 200))]);
    if (state.generation !== gen) return;
    const stderrText = stderrRing.toString();
    const stdoutText = stdoutRing.toString();
    const fatalReason = extractFatalStderrReason(stderrText ? `${stderrText}\n${stdoutText}` : stdoutText);
    const upstreamErr = state.lastError;
    if (code === 0 && !fatalReason && !upstreamErr) {
      state.ended = true; state.lastError = null;
      log(`${BACKEND} ended cleanly code=0`);
    } else {
      state.ended = false; state.lastError = upstreamErr || fatalReason || `${BACKEND} exited with code ${code}`;
      log(`${BACKEND} failed code=${code} reason=${state.lastError}`);
    }
    state.proc = null; state.stream = null; state.streamAbort?.abort(); state.streamAbort = null;
    state.playing = false; state.paused = false; state.url = null; state.hlsManifestUrl = null;
    state.userAgent = IOS_USER_AGENT; state.anonymousOnly = false; state.isHls = false; state.hlsFallbackAttempted = false;
    removeIpcSocket();
  }).catch(() => {});

  log(`play backend=${BACKEND} mode=${isHls ? "hls" : streamMeta ? "chunked-range" : "direct"} url=${redactUrl(url)} volumePct=${clampedVol} startMs=${clampedStartMs}`);
  return { ok: true };
}

export async function getStatus(): Promise<PlaybackSnapshot> {
  let positionMs = estimatePositionMs();
  if (BACKEND === "mpv" && state.playing) {
    const res = await sendMpvCommand(["get_property", "time-pos"], 200);
    if (res.ok && typeof res.data === "number" && Number.isFinite(res.data)) positionMs = Math.max(0, Math.round(res.data * 1000));
  }
  return buildPlaybackSnapshot(BACKEND, positionMs);
}

export async function pausePlayback(): Promise<void> {
  if (!state.playing || state.paused) return;
  const gen = state.generation;
  if (BACKEND === "mpv") {
    const res = await sendMpvCommand(["set_property", "pause", true]);
    if (res.ok && state.generation === gen && state.playing && !state.paused) { state.paused = true; state.pausedAtMs = Date.now(); }
  } else if (BACKEND === "ffplay" && state.proc) {
    try { state.proc.kill("SIGSTOP"); state.paused = true; state.pausedAtMs = Date.now(); } catch { /* exited */ }
  }
}

export async function resumePlayback(): Promise<void> {
  if (!state.playing || !state.paused) return;
  const gen = state.generation;
  if (BACKEND === "mpv") {
    const res = await sendMpvCommand(["set_property", "pause", false]);
    if (res.ok && state.generation === gen && state.playing && state.paused) {
      state.accumulatedPausedMs += Math.max(0, Date.now() - state.pausedAtMs); state.pausedAtMs = 0; state.paused = false;
    }
  } else if (BACKEND === "ffplay" && state.proc) {
    try { state.proc.kill("SIGCONT"); state.accumulatedPausedMs += Math.max(0, Date.now() - state.pausedAtMs); state.pausedAtMs = 0; state.paused = false; } catch { /* exited */ }
  }
}

const currentRestartOpts = (): SpawnOptions => ({
  reuseStreamMeta: state.isHls ? null : state.stream,
  hlsManifestUrl: state.hlsManifestUrl, isHls: state.isHls, hlsFallbackAttempted: state.hlsFallbackAttempted,
  userAgent: state.userAgent, anonymousOnly: state.anonymousOnly,
});

export async function setVolumeLevel(host: string, port: number, nextVol: number): Promise<void> {
  state.volumePct = nextVol;
  if (!state.playing || !state.url) return;
  if (BACKEND === "mpv") { await sendMpvCommand(["set_property", "af", buildAudioFilter(nextVol)]); return; }
  if (BACKEND === "ffplay") {
    pendingFfplayVolume = nextVol;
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

export async function seekToPosition(host: string, port: number, nextPosMs: number): Promise<void> {
  if (!state.playing || !state.url) { state.startOffsetMs = nextPosMs; return; }
  if (BACKEND === "mpv") {
    const gen = state.generation;
    const res = await sendMpvCommand(["set_property", "time-pos", nextPosMs / 1000]);
    if (res.ok && state.generation === gen && state.playing) {
      state.startOffsetMs = nextPosMs; state.startedAtMs = Date.now(); state.accumulatedPausedMs = 0;
      if (state.paused) state.pausedAtMs = state.startedAtMs;
    }
    return;
  }
  if (BACKEND === "ffplay") await spawnPlayback(host, port, state.url, state.volumePct, nextPosMs, state.paused, currentRestartOpts());
}

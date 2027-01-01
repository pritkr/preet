// Native NSH AudioPlayer + MediaSession backend implementing ExtendedMediaServiceClient.
// Used automatically on Android, iOS, and standalone desktop builds when no loopback
// dev_media_bridge server is running. Zero node:* imports.

import { AudioPlayer, MediaSession } from "nsh";
import type {
  BridgeHealth,
  BridgeStatus,
  PlayStreamRequest,
} from "../model/v1_contracts";
import { withFullRangeParam } from "../ytmusic_live";
import {
  sendYtEmbedCommand,
  subscribeYtEmbedEvents,
} from "./webview_audio_bridge";
import {
  MediaServiceError,
  type ConnectionState,
  type CrossfadeCurve,
  type DownloadTrackInput,
  type ExtendedMediaServiceClient,
  type MediaControlCommand,
  type NowPlayingMetadata,
  type ResumePosition,
} from "./media_service";

const NATIVE_EPOCH_ID = "native-audio";

function clampVolumePct(value: number): number {
  if (!Number.isFinite(value)) return 100;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.max(0, Math.min(1, value));
}

function msToSec(ms: number): number {
  if (!Number.isFinite(ms) || ms <= 0) return 0;
  return ms / 1000;
}

function secToMs(sec: number): number {
  if (!Number.isFinite(sec) || sec <= 0) return 0;
  return Math.round(sec * 1000);
}

/**
 * Returns true if the current NSH host can play audio directly via AudioPlayer.
 */
export function hasNativeAudioPlayer(): boolean {
  return typeof AudioPlayer === "function";
}

export function createNativeAudioMediaService(): ExtendedMediaServiceClient {
  let player: AudioPlayer | null = null;
  let activeBlobUrl: string | null = null;
  let fetchController: AbortController | null = null;
  let unsubs: Array<() => void> = [];
  let embedMode = false;
  let unsubEmbedEvents: (() => void) | null = null;
  let rev = 0;
  let activeVideoId: string | null = null;
  let activeTitle = "";
  let playing = false;
  let paused = false;
  let buffering = false;
  let ended = false;
  let positionMs = 0;
  let durationMs = 0;
  let volumePct = 100;
  let nowPlaying: NowPlayingMetadata | null = null;
  let mediaSessionBound = false;
  let fallbackHlsTried = false;
  let currentHlsFallback: string | null = null;

  const cmdListeners = new Set<(cmd: MediaControlCommand) => void>();
  const nowPlayingListeners = new Set<(meta: NowPlayingMetadata) => void>();

  function emitCommand(cmd: MediaControlCommand): void {
    for (const listener of Array.from(cmdListeners)) {
      try {
        listener(cmd);
      } catch {
        // Isolate listener exceptions.
      }
    }
  }

  function bindMediaSession(): void {
    if (mediaSessionBound) return;
    mediaSessionBound = true;
    try {
      if (typeof MediaSession?.setActionHandler === "function") {
        MediaSession.setActionHandler("play", () => emitCommand({ type: "play" }));
        MediaSession.setActionHandler("pause", () => emitCommand({ type: "pause" }));
        MediaSession.setActionHandler("stop", () => emitCommand({ type: "stop" }));
      }
    } catch {
      // Best-effort OS media controls.
    }
  }

  function updateMediaSessionState(): void {
    try {
      if (typeof MediaSession?.playbackState !== "undefined") {
        MediaSession.playbackState = playing ? "playing" : paused ? "paused" : "none";
      }
    } catch {
      // Best-effort.
    }
  }

  function disposePlayer(): void {
    if (embedMode) {
      embedMode = false;
      sendYtEmbedCommand({ type: "stop" });
    }
    if (unsubEmbedEvents) {
      unsubEmbedEvents();
      unsubEmbedEvents = null;
    }
    if (fetchController) {
      try {
        fetchController.abort();
      } catch {
        // Ignore.
      }
      fetchController = null;
    }
    for (const unsub of unsubs) {
      try {
        unsub();
      } catch {
        // Ignore cleanup errors.
      }
    }
    unsubs = [];
    if (player) {
      try {
        player.pause();
      } catch {
        // Ignore.
      }
      try {
        player.dispose();
      } catch {
        // Ignore.
      }
      player = null;
    }
    if (activeBlobUrl) {
      try {
        if (typeof URL?.revokeObjectURL === "function") {
          URL.revokeObjectURL(activeBlobUrl);
        }
      } catch {
        // Ignore.
      }
      activeBlobUrl = null;
    }
  }

  async function resolvePlayableSrc(
    rawUrl: string,
    myRev: number,
  ): Promise<{ src: string; blobUrl: string | null }> {
    const rangedUrl = withFullRangeParam(rawUrl);
    const isGoogleVideo = (() => {
      try {
        return new URL(rangedUrl).hostname.toLowerCase().endsWith(".googlevideo.com");
      } catch {
        return false;
      }
    })();
    if (
      !isGoogleVideo ||
      typeof fetch !== "function" ||
      typeof Blob === "undefined" ||
      typeof URL?.createObjectURL !== "function"
    ) {
      return { src: rangedUrl, blobUrl: null };
    }
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    fetchController = ctrl;
    try {
      const res = await fetch(rangedUrl, ctrl ? { signal: ctrl.signal } : undefined);
      if (myRev !== rev) return { src: rangedUrl, blobUrl: null };
      if (!res.ok) {
        throw new MediaServiceError(`Audio stream returned HTTP ${res.status}.`, res.status, "stream_failed");
      }
      const bytes = await res.arrayBuffer();
      if (myRev !== rev) return { src: rangedUrl, blobUrl: null };
      const ct = (res.headers?.get("content-type") || "audio/mp4").split(";")[0].trim() || "audio/mp4";
      const blob = new Blob([bytes], { type: ct });
      const blobUrl = URL.createObjectURL(blob);
      return { src: blobUrl, blobUrl };
    } finally {
      if (fetchController === ctrl) fetchController = null;
    }
  }

  function snapshotStatus(): BridgeStatus {
    return {
      bridgeEpochId: NATIVE_EPOCH_ID,
      committedQueueRev: rev,
      playing,
      paused,
      buffering,
      ended,
      positionMs,
      durationMs,
      volume: volumePct,
      videoId: activeVideoId,
    };
  }

  function startEmbedFallback(
    videoId: string,
    myRev: number,
    startMs: number,
    volPct: number,
  ): BridgeStatus {
    disposePlayer();
    bindMediaSession();
    embedMode = true;
    activeVideoId = videoId;
    volumePct = clampVolumePct(volPct);
    positionMs = Math.max(0, Math.round(startMs));
    durationMs = 0;
    playing = true;
    paused = false;
    buffering = false;
    ended = false;
    updateMediaSessionState();

    unsubEmbedEvents = subscribeYtEmbedEvents((ev) => {
      if (myRev !== rev || !embedMode) return;
      if (ev.type === "progress") {
        positionMs = secToMs(ev.currentTime);
        const dur = secToMs(ev.duration);
        if (dur > 0) durationMs = dur;
        if (playing) buffering = false;
      } else if (ev.type === "state") {
        if (ev.state === "playing") {
          playing = true;
          paused = false;
          buffering = false;
          ended = false;
        } else if (ev.state === "paused") {
          playing = false;
          paused = true;
          buffering = false;
        } else if (ev.state === "buffering") {
          buffering = true;
        } else if (ev.state === "ended") {
          playing = false;
          paused = false;
          buffering = false;
          ended = true;
          if (durationMs > 0) positionMs = durationMs;
        }
        updateMediaSessionState();
      } else if (ev.type === "error") {
        playing = false;
        paused = false;
        buffering = false;
        updateMediaSessionState();
      }
    });

    sendYtEmbedCommand({
      type: "load",
      videoId,
      startSec: msToSec(startMs),
      volumePct,
    });
    return snapshotStatus();
  }

  async function startSource(
    src: string,
    videoId: string,
    startMs: number,
    volPct: number,
    hlsFallback: string | null,
  ): Promise<BridgeStatus> {
    disposePlayer();
    bindMediaSession();

    const myRev = ++rev;
    activeVideoId = videoId;
    volumePct = clampVolumePct(volPct);
    positionMs = Math.max(0, Math.round(startMs));
    durationMs = 0;
    playing = false;
    paused = false;
    buffering = true;
    ended = false;
    currentHlsFallback = hlsFallback;

    // Fast path: try fetching ranged audio/mp4 into a Blob for native AudioPlayer.
    // Whenever YouTube returns HTTP 403 (PO-token gate), seamlessly fall back to
    // the embedded YouTube IFrame WebView player so 100% of tracks play reliably.
    let pSrc: { src: string; blobUrl: string | null };
    try {
      pSrc = await resolvePlayableSrc(src, myRev);
    } catch {
      if (myRev !== rev) return snapshotStatus();
      if (currentHlsFallback && !fallbackHlsTried && currentHlsFallback !== src) {
        fallbackHlsTried = true;
        return startSource(currentHlsFallback, videoId, startMs, volumePct, null);
      }
      return startEmbedFallback(videoId, myRev, startMs, volumePct);
    }
    if (myRev !== rev) {
      if (pSrc.blobUrl) {
        try {
          URL.revokeObjectURL(pSrc.blobUrl);
        } catch {
          // Ignore.
        }
      }
      return snapshotStatus();
    }
    activeBlobUrl = pSrc.blobUrl;

    const p = new AudioPlayer(pSrc.src, { volume: clampUnit(volumePct / 100), rate: 1, loop: false });
    player = p;

    let firstError: { code: string; message: string } | null = null;
    const isCurrent = () => myRev === rev && player === p;

    unsubs.push(
      p.on("load", (info) => {
        if (!isCurrent()) return;
        const nextDur = secToMs(info.duration);
        if (nextDur > 0) durationMs = nextDur;
        buffering = false;
      }),
    );

    unsubs.push(
      p.on("progress", (prog) => {
        if (!isCurrent()) return;
        positionMs = secToMs(prog.currentTime);
        const nextDur = secToMs(prog.duration);
        if (nextDur > 0) durationMs = nextDur;
        if (playing) buffering = false;
      }),
    );

    unsubs.push(
      p.on("buffer", (buf) => {
        if (!isCurrent()) return;
        buffering = Boolean(buf.buffering);
      }),
    );

    unsubs.push(
      p.on("end", () => {
        if (!isCurrent()) return;
        playing = false;
        paused = false;
        buffering = false;
        ended = true;
        if (durationMs > 0) positionMs = durationMs;
        updateMediaSessionState();
      }),
    );

    unsubs.push(
      p.on("error", (err) => {
        if (!isCurrent()) return;
        firstError = { code: err.code || "failed", message: err.message || "Audio playback failed." };
        playing = false;
        paused = false;
        buffering = false;
        updateMediaSessionState();
      }),
    );

    if (startMs > 0) {
      try {
        p.seek(msToSec(startMs));
      } catch {
        // Some backends seek only after load; ignore initial seek errors.
      }
    }

    try {
      await p.play();
    } catch {
      if (!isCurrent()) return snapshotStatus();
      if (currentHlsFallback && !fallbackHlsTried && currentHlsFallback !== src) {
        fallbackHlsTried = true;
        return startSource(currentHlsFallback, videoId, startMs, volumePct, null);
      }
      return startEmbedFallback(videoId, myRev, startMs, volumePct);
    }

    if (!isCurrent()) return snapshotStatus();
    if (firstError !== null) {
      if (currentHlsFallback && !fallbackHlsTried && currentHlsFallback !== src) {
        fallbackHlsTried = true;
        return startSource(currentHlsFallback, videoId, startMs, volumePct, null);
      }
      return startEmbedFallback(videoId, myRev, startMs, volumePct);
    }

    playing = true;
    paused = false;
    buffering = false;
    ended = false;
    if (Number.isFinite(p.duration) && p.duration > 0) {
      durationMs = secToMs(p.duration);
    }
    updateMediaSessionState();
    return snapshotStatus();
  }

  return {
    hasToken: true,

    async health(): Promise<BridgeHealth> {
      return { ok: true, backend: "mpv", bridgeEpochId: NATIVE_EPOCH_ID };
    },

    async status(): Promise<BridgeStatus> {
      if (player) {
        if (Number.isFinite(player.currentTime) && player.currentTime >= 0) {
          positionMs = secToMs(player.currentTime);
        }
        if (Number.isFinite(player.duration) && player.duration > 0) {
          durationMs = secToMs(player.duration);
        }
      }
      return snapshotStatus();
    },

    async play(req: PlayStreamRequest): Promise<BridgeStatus> {
      const directRaw = typeof req.streamUrl === "string" ? req.streamUrl.trim() : "";
      const direct = directRaw ? withFullRangeParam(directRaw) : "";
      const hls = typeof req.hlsManifestUrl === "string" ? req.hlsManifestUrl.trim() : "";
      const primary = direct || hls;
      if (!primary) {
        throw new MediaServiceError("No playable audio URL resolved for this track.", null, "stream_failed");
      }
      activeTitle = req.title || "";
      fallbackHlsTried = false;
      const startMs = typeof req.startMs === "number" && Number.isFinite(req.startMs) ? req.startMs : 0;
      const vol = typeof req.volume === "number" ? req.volume : volumePct;
      return startSource(
        primary,
        req.videoId,
        startMs,
        vol,
        direct && hls && hls !== direct ? hls : null,
      );
    },

    async pause(): Promise<void> {
      if (embedMode) {
        sendYtEmbedCommand({ type: "pause" });
      } else if (player) {
        try {
          player.pause();
        } catch {
          // Ignore.
        }
      }
      playing = false;
      paused = activeVideoId !== null && !ended;
      buffering = false;
      updateMediaSessionState();
    },

    async resume(): Promise<void> {
      if (embedMode) {
        sendYtEmbedCommand({ type: "play" });
        playing = true;
        paused = false;
        buffering = false;
        ended = false;
        updateMediaSessionState();
        return;
      }
      if (!player) return;
      try {
        await player.play();
        playing = true;
        paused = false;
        buffering = false;
        ended = false;
        updateMediaSessionState();
      } catch (err) {
        playing = false;
        paused = false;
        updateMediaSessionState();
        throw new MediaServiceError(
          err instanceof Error ? err.message : "Could not resume playback.",
          null,
          "stream_failed",
        );
      }
    },

    async stop(): Promise<void> {
      rev += 1;
      disposePlayer();
      activeVideoId = null;
      activeTitle = "";
      playing = false;
      paused = false;
      buffering = false;
      ended = false;
      positionMs = 0;
      durationMs = 0;
      updateMediaSessionState();
    },

    async seek(targetMs: number): Promise<void> {
      const clamped = Math.max(0, Math.round(Number.isFinite(targetMs) ? targetMs : 0));
      positionMs = clamped;
      if (embedMode) {
        sendYtEmbedCommand({ type: "seek", positionSec: msToSec(clamped) });
      } else if (player) {
        try {
          player.seek(msToSec(clamped));
        } catch {
          // Ignore out-of-range / pre-load seek errors.
        }
      }
    },

    async setVolume(volume: number): Promise<void> {
      volumePct = clampVolumePct(volume);
      if (embedMode) {
        sendYtEmbedCommand({ type: "volume", volumePct });
      } else if (player) {
        try {
          player.volume = clampUnit(volumePct / 100);
        } catch {
          // Ignore.
        }
      }
    },

    async prefetch(): Promise<void> {
      // Single-player native backend skips prefetch to keep mobile memory light.
    },

    async request<T>(): Promise<T> {
      throw new MediaServiceError("Local media bridge is not running on this device.", null, "unavailable");
    },

    isOffline(): boolean {
      return false;
    },

    getConnectionState(): ConnectionState {
      return {
        online: true,
        lastErrorCode: null,
        lastSuccessAtMs: Date.now(),
        consecutiveFailures: 0,
      };
    },

    setAccountHeader(): void {
      // Not needed for native playback.
    },

    async setNowPlayingMetadata(meta: NowPlayingMetadata): Promise<void> {
      nowPlaying = { ...meta };
      try {
        if (typeof MediaSession?.metadata !== "undefined") {
          MediaSession.metadata = {
            title: meta.title || activeTitle || "Preet",
            artist: meta.artist || undefined,
            album: meta.album || undefined,
          };
        }
        updateMediaSessionState();
      } catch {
        // Best-effort.
      }
      for (const listener of Array.from(nowPlayingListeners)) {
        try {
          listener({ ...meta });
        } catch {
          // Isolate listener exceptions.
        }
      }
    },

    getNowPlayingMetadata(): NowPlayingMetadata | null {
      return nowPlaying ? { ...nowPlaying } : null;
    },

    onMediaCommand(listener: (cmd: MediaControlCommand) => void): () => void {
      cmdListeners.add(listener);
      return () => {
        cmdListeners.delete(listener);
      };
    },

    dispatchMediaCommand(cmd: MediaControlCommand): void {
      emitCommand(cmd);
    },

    onNowPlayingChange(listener: (meta: NowPlayingMetadata) => void): () => void {
      nowPlayingListeners.add(listener);
      return () => {
        nowPlayingListeners.delete(listener);
      };
    },

    async setCrossfadeCurve(_curve: CrossfadeCurve, _crossfadeMs?: number): Promise<void> {
      // Native single-player backend skips crossfade curves.
    },

    getDownloadStreamUrl(): string | null {
      return null;
    },

    async getDownloads(): Promise<unknown[]> {
      return [];
    },

    async startDownload(_track: DownloadTrackInput): Promise<unknown> {
      throw new MediaServiceError("Offline downloads require the desktop bridge.", null, "unavailable");
    },

    async removeDownload(): Promise<void> {
      // No-op without bridge.
    },

    async getResumePosition(): Promise<ResumePosition | null> {
      return null;
    },

    async saveResumePosition(): Promise<{ cleared: boolean }> {
      return { cleared: false };
    },
  };
}

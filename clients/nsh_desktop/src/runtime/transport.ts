// PlaybackTransport seam decoupling UI/state from the dev media bridge and future preetd UDS IPC.
// Zero node:* imports; compatible with both NSH QuickJS and Bun.

import {
  checkMediaBridge,
  getStatusLive,
  pauseLive,
  playStreamLive,
  resumeLive,
  seekLive,
  setVolumeLive,
  type LiveBridgeActionResult,
  type LivePlaybackStatus,
} from "../live_media";
import {
  fetchExploreYouTubeMusic,
  fetchStreamInfo,
  fetchSyncedLyrics,
  fetchUpNextQueue,
  redactSensitive,
  searchYouTubeMusic,
  type FetchSyncedLyricsParams,
  type LiveLyricsResult,
  type YtMusicExploreSection,
  type YtMusicStreamInfo,
  type YtMusicTrack,
} from "../ytmusic_live";

export type TransportKind = "dev_bridge" | "preetd";

export type TransportBackend = "mpv" | "ffplay" | "nsh" | "preetd" | "none";

export const PREETD_IPC_NOT_WIRED_ERROR = "preetd_ipc_not_wired_yet";

export interface TransportActionResult {
  ok: boolean;
  error?: string;
}

export interface TransportHealthResult {
  ok: boolean;
  backend: TransportBackend;
  error?: string;
}

export interface TransportPlayResult {
  ok: boolean;
  backend: string;
  error?: string;
}

export interface TransportStatusResult {
  ok: boolean;
  status: LivePlaybackStatus | null;
  error?: string;
}

export interface TransportDataResult<T> {
  ok: boolean;
  data: T;
  error?: string;
}

export interface TransportLyricsResult extends LiveLyricsResult {
  ok: boolean;
  error?: string;
}

export interface PlaybackTransport {
  readonly kind: TransportKind;
  checkHealth(): Promise<TransportHealthResult>;
  play(
    audioUrl: string,
    volumePct: number,
    startMs?: number,
    hlsManifestUrl?: string,
    userAgent?: string,
    anonymousOnly?: boolean
  ): Promise<TransportPlayResult>;
  pause(): Promise<TransportActionResult>;
  resume(): Promise<TransportActionResult>;
  seek(positionMs: number): Promise<TransportActionResult>;
  setVolume(volumePct: number): Promise<TransportActionResult>;
  getStatus(): Promise<TransportStatusResult>;
  search(query: string): Promise<TransportDataResult<YtMusicTrack[]>>;
  explore(): Promise<TransportDataResult<YtMusicExploreSection[]>>;
  getUpNext(videoId: string): Promise<TransportDataResult<YtMusicTrack[]>>;
  getStreamInfo(videoId: string): Promise<YtMusicStreamInfo>;
  getLyrics(input: FetchSyncedLyricsParams): Promise<TransportLyricsResult>;
}

function formatError(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  const cleaned = redactSensitive(raw.trim());
  return cleaned || fallback;
}

function normalizeActionResult(
  result: LiveBridgeActionResult,
  fallback: string
): TransportActionResult {
  if (!result.ok) {
    return {
      ok: false,
      error: redactSensitive(result.error?.trim() || fallback),
    };
  }
  return { ok: true };
}

function emptyStreamInfo(videoId: string, error: string): YtMusicStreamInfo {
  return {
    ok: false,
    videoId: videoId.trim(),
    title: "",
    artist: "",
    thumbnailUrl: "",
    durationMs: 0,
    audioUrl: "",
    mimeType: "",
    bitrate: 0,
    error,
  };
}

function emptyLyricsResult(error?: string): TransportLyricsResult {
  return {
    ok: false,
    source: "none",
    synced: false,
    lines: [],
    plainText: "",
    ...(error ? { error } : {}),
  };
}

export function createDevBridgeTransport(): PlaybackTransport {
  return {
    kind: "dev_bridge",

    async checkHealth(): Promise<TransportHealthResult> {
      try {
        const health = await checkMediaBridge();
        if (!health.ok) {
          return { ok: false, backend: health.backend, error: "media_bridge_offline" };
        }
        return { ok: true, backend: health.backend };
      } catch (err) {
        return { ok: false, backend: "none", error: formatError(err, "media_bridge_health_failed") };
      }
    },

    async play(
      audioUrl: string,
      volumePct: number,
      startMs?: number,
      hlsManifestUrl?: string,
      userAgent?: string,
      anonymousOnly?: boolean
    ): Promise<TransportPlayResult> {
      try {
        const result = await playStreamLive(
          audioUrl,
          volumePct,
          startMs,
          hlsManifestUrl,
          userAgent,
          anonymousOnly
        );
        if (!result.ok) {
          return {
            ok: false,
            backend: result.backend,
            error: redactSensitive(result.error?.trim() || "playback_failed"),
          };
        }
        return result;
      } catch (err) {
        return { ok: false, backend: "none", error: formatError(err, "playback_failed") };
      }
    },

    async pause(): Promise<TransportActionResult> {
      try {
        return normalizeActionResult(await pauseLive(), "pause_failed");
      } catch (err) {
        return { ok: false, error: formatError(err, "pause_failed") };
      }
    },

    async resume(): Promise<TransportActionResult> {
      try {
        return normalizeActionResult(await resumeLive(), "resume_failed");
      } catch (err) {
        return { ok: false, error: formatError(err, "resume_failed") };
      }
    },

    async seek(positionMs: number): Promise<TransportActionResult> {
      try {
        return normalizeActionResult(await seekLive(positionMs), "seek_failed");
      } catch (err) {
        return { ok: false, error: formatError(err, "seek_failed") };
      }
    },

    async setVolume(volumePct: number): Promise<TransportActionResult> {
      try {
        return normalizeActionResult(await setVolumeLive(volumePct), "volume_failed");
      } catch (err) {
        return { ok: false, error: formatError(err, "volume_failed") };
      }
    },

    async getStatus(): Promise<TransportStatusResult> {
      try {
        const status = await getStatusLive();
        if (!status) {
          return { ok: false, status: null, error: "media_bridge_status_unavailable" };
        }
        return { ok: true, status };
      } catch (err) {
        return { ok: false, status: null, error: formatError(err, "media_bridge_status_failed") };
      }
    },

    async search(query: string): Promise<TransportDataResult<YtMusicTrack[]>> {
      try {
        const tracks = await searchYouTubeMusic(query);
        return { ok: true, data: tracks };
      } catch (err) {
        return { ok: false, data: [], error: formatError(err, "search_failed") };
      }
    },

    async explore(): Promise<TransportDataResult<YtMusicExploreSection[]>> {
      try {
        const result = await fetchExploreYouTubeMusic();
        return { ok: true, data: result.sections };
      } catch (err) {
        return { ok: false, data: [], error: formatError(err, "explore_failed") };
      }
    },

    async getUpNext(videoId: string): Promise<TransportDataResult<YtMusicTrack[]>> {
      try {
        const tracks = await fetchUpNextQueue(videoId);
        return { ok: true, data: tracks };
      } catch (err) {
        return { ok: false, data: [], error: formatError(err, "up_next_failed") };
      }
    },

    async getStreamInfo(videoId: string): Promise<YtMusicStreamInfo> {
      try {
        const info = await fetchStreamInfo(videoId);
        if (!info.ok) {
          return {
            ...info,
            error: redactSensitive(info.error?.trim() || "stream_info_failed"),
          };
        }
        return info;
      } catch (err) {
        return emptyStreamInfo(videoId, formatError(err, "stream_info_failed"));
      }
    },

    async getLyrics(input: FetchSyncedLyricsParams): Promise<TransportLyricsResult> {
      try {
        const result = await fetchSyncedLyrics(input);
        if (result.source === "none") {
          return { ...result, ok: false, error: "lyrics_unavailable" };
        }
        return { ...result, ok: true };
      } catch (err) {
        return emptyLyricsResult(formatError(err, "lyrics_failed"));
      }
    },
  };
}

export function createPreetdTransportSkeleton(socketPath?: string): PlaybackTransport {
  const configuredSocket = typeof socketPath === "string" ? socketPath.trim() : "";
  const error = configuredSocket
    ? `${PREETD_IPC_NOT_WIRED_ERROR}: ${redactSensitive(configuredSocket)}`
    : PREETD_IPC_NOT_WIRED_ERROR;

  return {
    kind: "preetd",

    async checkHealth(): Promise<TransportHealthResult> {
      return { ok: false, backend: "none", error };
    },

    async play(): Promise<TransportPlayResult> {
      return { ok: false, backend: "none", error };
    },

    async pause(): Promise<TransportActionResult> {
      return { ok: false, error };
    },

    async resume(): Promise<TransportActionResult> {
      return { ok: false, error };
    },

    async seek(): Promise<TransportActionResult> {
      return { ok: false, error };
    },

    async setVolume(): Promise<TransportActionResult> {
      return { ok: false, error };
    },

    async getStatus(): Promise<TransportStatusResult> {
      return { ok: false, status: null, error };
    },

    async search(): Promise<TransportDataResult<YtMusicTrack[]>> {
      return { ok: false, data: [], error };
    },

    async explore(): Promise<TransportDataResult<YtMusicExploreSection[]>> {
      return { ok: false, data: [], error };
    },

    async getUpNext(): Promise<TransportDataResult<YtMusicTrack[]>> {
      return { ok: false, data: [], error };
    },

    async getStreamInfo(videoId: string): Promise<YtMusicStreamInfo> {
      return emptyStreamInfo(videoId, error);
    },

    async getLyrics(): Promise<TransportLyricsResult> {
      return emptyLyricsResult(error);
    },
  };
}

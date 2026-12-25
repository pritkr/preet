// Frozen backend seam for Preet NSH desktop.
// Implemented today by HttpBridgeAdapter (127.0.0.1:18923 + InnerTube fetch)
// and structured for future drop-in cutover to the Blood `preetd` daemon.
// Zero node:* imports; compatible with both NSH QuickJS and Bun.

import type { CollectionDetail } from "../api/browse";
import type { LiveBridgeActionResult, LivePlaybackStatus } from "../live_media";
import type {
  FetchStreamInfoOptions,
  FetchSyncedLyricsParams,
  LiveLyricsResult,
  YtMusicExploreSection,
  YtMusicStreamInfo,
  YtMusicTrack,
} from "../ytmusic_live";
import type { AuthActionResult, CookieImportKind, SanitizedAuthStatus } from "./auth_client";
import type {
  StoredPlaylistDetail,
  StoredPlaylistSummary,
  StoredQueueState,
  StoredSettings,
  StoredTrack,
} from "./store_client";

export interface PlaybackPlayRequest {
  readonly url: string;
  readonly volumePct: number;
  readonly startMs?: number;
  readonly hlsManifestUrl?: string;
  readonly userAgent?: string;
  readonly anonymousOnly?: boolean;
}

export interface PlaybackPlayResult {
  readonly ok: boolean;
  readonly backend: string;
  readonly error?: string;
}

export interface PlaybackHealthResult {
  readonly ok: boolean;
  readonly backend: "mpv" | "ffplay" | "none";
}

export interface MediaPlaybackPort {
  checkHealth(): Promise<PlaybackHealthResult>;
  play(request: PlaybackPlayRequest): Promise<PlaybackPlayResult>;
  pause(): Promise<LiveBridgeActionResult>;
  resume(): Promise<LiveBridgeActionResult>;
  stop(): Promise<void>;
  setVolume(volumePct: number): Promise<LiveBridgeActionResult>;
  seek(positionMs: number): Promise<LiveBridgeActionResult>;
  getStatus(): Promise<LivePlaybackStatus | null>;
}

export interface MediaCatalogPort {
  search(query: string): Promise<YtMusicTrack[]>;
  fetchExplore(): Promise<YtMusicExploreSection[]>;
  fetchStreamInfo(videoId: string, options?: FetchStreamInfoOptions): Promise<YtMusicStreamInfo>;
  fetchUpNext(videoId: string): Promise<YtMusicTrack[]>;
  fetchLyrics(params: FetchSyncedLyricsParams): Promise<LiveLyricsResult | null>;
  fetchCollection(browseId: string): Promise<CollectionDetail | null>;
}

export interface MediaStorePort {
  fetchLikes(): Promise<StoredTrack[]>;
  toggleLike(track: StoredTrack): Promise<{ ok: boolean; liked: boolean }>;
  fetchPlaylists(): Promise<StoredPlaylistSummary[]>;
  fetchPlaylistDetail(id: string): Promise<StoredPlaylistDetail | null>;
  createPlaylist(name: string, description?: string): Promise<StoredPlaylistSummary | null>;
  deletePlaylist(id: string): Promise<boolean>;
  addTrackToPlaylist(playlistId: string, track: StoredTrack): Promise<boolean>;
  removeTrackFromPlaylist(playlistId: string, videoId: string): Promise<boolean>;
  fetchHistory(limit?: number): Promise<StoredTrack[]>;
  recordHistoryPlay(track: StoredTrack): Promise<void>;
  fetchQueue(): Promise<StoredQueueState | null>;
  saveQueue(state: StoredQueueState): Promise<void>;
  fetchSettings(): Promise<StoredSettings | null>;
  saveSetting(key: string, value: unknown): Promise<boolean>;
}

export interface MediaAuthPort {
  fetchStatus(): Promise<SanitizedAuthStatus | null>;
  importCookies(kind: CookieImportKind, payload: string): Promise<AuthActionResult>;
  refresh(): Promise<AuthActionResult>;
  switchChannel(dataSyncId: string): Promise<AuthActionResult>;
  signOut(): Promise<AuthActionResult>;
}

export interface MediaBackendPort {
  readonly kind: "http_bridge" | "preetd";
  readonly playback: MediaPlaybackPort;
  readonly catalog: MediaCatalogPort;
  readonly store: MediaStorePort;
  readonly auth: MediaAuthPort;
}

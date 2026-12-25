// Thin MediaBackendPort adapter over the existing local HTTP bridge clients
// (live_media.ts, store_client.ts, auth_client.ts, browse.ts, ytmusic_live.ts).
// Zero node:* imports; compatible with both NSH QuickJS and Bun.

import { fetchCollectionDetail } from "../api/browse";
import {
  checkMediaBridge,
  getStatusLive,
  pauseLive,
  playStreamLive,
  resumeLive,
  seekLive,
  setVolumeLive,
  stopLive,
} from "../live_media";
import {
  fetchExploreYouTubeMusic,
  fetchStreamInfo,
  fetchSyncedLyrics,
  fetchUpNextQueue,
  searchYouTubeMusic,
} from "../ytmusic_live";
import {
  fetchAuthStatus,
  importAuthCookies,
  refreshAuthSession,
  signOutAuth,
  switchAuthChannel,
} from "./auth_client";
import type { MediaBackendPort, PlaybackPlayRequest } from "./backend_port";
import {
  addTrackToPlaylist,
  createPlaylist,
  deletePlaylist,
  fetchHistory,
  fetchLikes,
  fetchPlaylistDetail,
  fetchPlaylists,
  fetchQueueState,
  fetchSettings,
  recordHistoryPlay,
  removeTrackFromPlaylist,
  saveQueueState,
  saveSetting,
  toggleLikeTrack,
} from "./store_client";

export interface HttpBridgeDeps {
  readonly checkMediaBridge: typeof checkMediaBridge;
  readonly playStreamLive: typeof playStreamLive;
  readonly pauseLive: typeof pauseLive;
  readonly resumeLive: typeof resumeLive;
  readonly stopLive: typeof stopLive;
  readonly setVolumeLive: typeof setVolumeLive;
  readonly seekLive: typeof seekLive;
  readonly getStatusLive: typeof getStatusLive;
  readonly searchYouTubeMusic: typeof searchYouTubeMusic;
  readonly fetchExploreYouTubeMusic: typeof fetchExploreYouTubeMusic;
  readonly fetchStreamInfo: typeof fetchStreamInfo;
  readonly fetchUpNextQueue: typeof fetchUpNextQueue;
  readonly fetchSyncedLyrics: typeof fetchSyncedLyrics;
  readonly fetchCollectionDetail: typeof fetchCollectionDetail;
  readonly fetchLikes: typeof fetchLikes;
  readonly toggleLikeTrack: typeof toggleLikeTrack;
  readonly fetchPlaylists: typeof fetchPlaylists;
  readonly fetchPlaylistDetail: typeof fetchPlaylistDetail;
  readonly createPlaylist: typeof createPlaylist;
  readonly deletePlaylist: typeof deletePlaylist;
  readonly addTrackToPlaylist: typeof addTrackToPlaylist;
  readonly removeTrackFromPlaylist: typeof removeTrackFromPlaylist;
  readonly fetchHistory: typeof fetchHistory;
  readonly recordHistoryPlay: typeof recordHistoryPlay;
  readonly fetchQueueState: typeof fetchQueueState;
  readonly saveQueueState: typeof saveQueueState;
  readonly fetchSettings: typeof fetchSettings;
  readonly saveSetting: typeof saveSetting;
  readonly fetchAuthStatus: typeof fetchAuthStatus;
  readonly importAuthCookies: typeof importAuthCookies;
  readonly refreshAuthSession: typeof refreshAuthSession;
  readonly switchAuthChannel: typeof switchAuthChannel;
  readonly signOutAuth: typeof signOutAuth;
}

const DEFAULT_DEPS: HttpBridgeDeps = {
  checkMediaBridge,
  playStreamLive,
  pauseLive,
  resumeLive,
  stopLive,
  setVolumeLive,
  seekLive,
  getStatusLive,
  searchYouTubeMusic,
  fetchExploreYouTubeMusic,
  fetchStreamInfo,
  fetchUpNextQueue,
  fetchSyncedLyrics,
  fetchCollectionDetail,
  fetchLikes,
  toggleLikeTrack,
  fetchPlaylists,
  fetchPlaylistDetail,
  createPlaylist,
  deletePlaylist,
  addTrackToPlaylist,
  removeTrackFromPlaylist,
  fetchHistory,
  recordHistoryPlay,
  fetchQueueState,
  saveQueueState,
  fetchSettings,
  saveSetting,
  fetchAuthStatus,
  importAuthCookies,
  refreshAuthSession,
  switchAuthChannel,
  signOutAuth,
};

export function createHttpBridgeAdapter(overrides?: Partial<HttpBridgeDeps>): MediaBackendPort {
  const d: HttpBridgeDeps = overrides ? { ...DEFAULT_DEPS, ...overrides } : DEFAULT_DEPS;

  return {
    kind: "http_bridge",
    playback: {
      checkHealth: () => d.checkMediaBridge(),
      play: (req: PlaybackPlayRequest) =>
        d.playStreamLive(
          req.url,
          req.volumePct,
          req.startMs,
          req.hlsManifestUrl,
          req.userAgent,
          req.anonymousOnly,
        ),
      pause: () => d.pauseLive(),
      resume: () => d.resumeLive(),
      stop: () => d.stopLive(),
      setVolume: (volumePct: number) => d.setVolumeLive(volumePct),
      seek: (positionMs: number) => d.seekLive(positionMs),
      getStatus: () => d.getStatusLive(),
    },
    catalog: {
      search: (query: string) => d.searchYouTubeMusic(query),
      fetchExplore: () => d.fetchExploreYouTubeMusic(),
      fetchStreamInfo: (videoId: string, options) => d.fetchStreamInfo(videoId, undefined, options),
      fetchUpNext: (videoId: string) => d.fetchUpNextQueue(videoId),
      fetchLyrics: (params) => d.fetchSyncedLyrics(params),
      fetchCollection: (browseId: string) => d.fetchCollectionDetail(browseId),
    },
    store: {
      fetchLikes: () => d.fetchLikes(),
      toggleLike: (track) => d.toggleLikeTrack(track),
      fetchPlaylists: () => d.fetchPlaylists(),
      fetchPlaylistDetail: (id) => d.fetchPlaylistDetail(id),
      createPlaylist: (name, description) => d.createPlaylist(name, description),
      deletePlaylist: (id) => d.deletePlaylist(id),
      addTrackToPlaylist: (playlistId, track) => d.addTrackToPlaylist(playlistId, track),
      removeTrackFromPlaylist: (playlistId, videoId) => d.removeTrackFromPlaylist(playlistId, videoId),
      fetchHistory: (limit) => d.fetchHistory(limit),
      recordHistoryPlay: (track) => d.recordHistoryPlay(track),
      fetchQueue: () => d.fetchQueueState(),
      saveQueue: (state) => d.saveQueueState(state),
      fetchSettings: () => d.fetchSettings(),
      saveSetting: (key, value) => d.saveSetting(key, value),
    },
    auth: {
      fetchStatus: () => d.fetchAuthStatus(),
      importCookies: (kind, payload) => d.importAuthCookies(kind, payload),
      refresh: () => d.refreshAuthSession(),
      switchChannel: (dataSyncId) => d.switchAuthChannel(dataSyncId),
      signOut: () => d.signOutAuth(),
    },
  };
}

export const defaultHttpBridgeAdapter: MediaBackendPort = createHttpBridgeAdapter();

// Frozen Preet desktop v1 contracts — single source of truth for parallel lanes.
// Type-only module: imports nothing at runtime.

import type {
  CollectionRef,
  NavEntry,
  OverlayLayer,
  PlaybackStatus,
  QueueEntry,
  QueueUndoToken,
  RepeatMode,
  RouteId,
  ThemePreference,
  Track,
} from "./player_model";

export type {
  CollectionRef,
  NavEntry,
  OverlayLayer,
  PlaybackStatus,
  QueueEntry,
  QueueUndoToken,
  RepeatMode,
  RouteId,
  ThemePreference,
  Track,
};

// Additive Wave 5 route contracts (existing RouteId stays untouched for compatibility).
export type FeedRouteId =
  | "subscriptions"
  | "channel"
  | "shorts"
  | "history"
  | "downloads";

export type AppRouteId = RouteId | "explore" | "rooms" | "video" | FeedRouteId;

export type ChannelTabId = "videos" | "shorts" | "live" | "playlists" | "community";

export interface ChannelRouteParams {
  readonly channelId: string;
  readonly tab?: ChannelTabId;
}

export interface PrivacyToggleState {
  readonly privacyProxyEnabled: boolean;
  readonly privacyProxyKind: "none" | "piped" | "invidious";
  readonly privacyProxyInstanceUrl: string;
  readonly sponsorBlockEnabled: boolean;
  readonly deArrowEnabled: boolean;
  readonly watchHistoryPaused: boolean;
  readonly localOnlyHistoryMode: boolean;
}

// ---- Navigation ----

export interface NavSnapshot {
  readonly stack: readonly NavEntry[];
  readonly index: number;
  readonly active: NavEntry;
  readonly canBack: boolean;
  readonly canForward: boolean;
  readonly overlay: OverlayLayer;
  readonly nowPlayingTab: "lyrics" | "queue";
}

export interface NavStore {
  getSnapshot(): NavSnapshot;
  subscribe(listener: (snap: NavSnapshot) => void): () => void;
  push(entry: Omit<NavEntry, "id" | "scrollY"> & { scrollY?: number }): void;
  replace(entry: Omit<NavEntry, "id" | "scrollY"> & { scrollY?: number }): void;
  patchActive(patch: Partial<Pick<NavEntry, "query" | "scrollY" | "libraryTab">>): void;
  back(): boolean;
  forward(): boolean;
  setOverlay(layer: OverlayLayer): void;
  toggleOverlay(layer: Exclude<OverlayLayer, null>): void;
  setNowPlayingTab(tab: "lyrics" | "queue"): void;
  closeTopLayer(): boolean;
}

// ---- Progress bus ----

export interface ProgressSnapshot {
  readonly positionMs: number;
  readonly durationMs: number;
  readonly scrubbing: boolean;
  readonly previewMs: number | null;
  readonly settleUntilMs: number;
}

export interface ProgressBus {
  getSnapshot(): ProgressSnapshot;
  subscribe(listener: (snap: ProgressSnapshot) => void): () => void;
  publishPoll(positionMs: number | undefined, durationMs: number | undefined, nowMs?: number): void;
  beginScrub(positionMs: number): void;
  updateScrub(positionMs: number): void;
  commitScrub(positionMs: number, nowMs?: number): number;
  reset(durationMs?: number): void;
}

// ---- Playback controller ----

export type PlaybackErrorKind =
  | { kind: "auth_required"; message: string }
  | { kind: "offline"; message: string }
  | { kind: "bridge_unavailable"; message: string }
  | { kind: "stream_failed"; message: string };

export interface PlaybackSnapshot {
  readonly status: PlaybackStatus;
  readonly queue: readonly QueueEntry[];
  readonly activeEntryId: string | null;
  readonly activeEntry: QueueEntry | null;
  readonly repeat: RepeatMode;
  readonly shuffle: boolean;
  readonly volume: number;
  readonly muted: boolean;
  readonly bridgeEpochId: string | null;
  readonly committedQueueRev: number;
  readonly queueGen: number;
  readonly error: PlaybackErrorKind | null;
  readonly lastUndo: QueueUndoToken | null;
}

export interface PlaybackController {
  getSnapshot(): PlaybackSnapshot;
  subscribe(listener: (snap: PlaybackSnapshot) => void): () => void;
  hydrateFromBridge(): Promise<void>;
  restorePersistedQueue(snapshot: StoredQueueSnapshot): void;
  playNow(track: Track, seedQueue?: readonly Track[], startIndex?: number): Promise<void>;
  selectEntry(entryId: string): Promise<void>;
  enqueueNext(track: Track): void;
  enqueueEnd(track: Track): void;
  moveEntry(entryId: string, direction: "up" | "down"): boolean;
  removeEntry(entryId: string): QueueUndoToken | null;
  undoRemove(token: QueueUndoToken): boolean;
  togglePlayPause(): Promise<void>;
  pause(): Promise<void>;
  next(): Promise<void>;
  prev(): Promise<void>;
  seekTo(positionMs: number): Promise<void>;
  setVolume(percent: number): Promise<void>;
  toggleMute(): Promise<void>;
  setRepeat(mode: RepeatMode): void;
  toggleShuffle(): void;
  clearError(): void;
  dispose(): void;
}

// ---- Media service / bridge ----

export interface BridgeHealth {
  ok: true;
  backend: "mpv" | "ffplay";
  bridgeEpochId: string;
}

export interface BridgeStatus {
  bridgeEpochId: string;
  committedQueueRev: number;
  playing: boolean;
  paused: boolean;
  buffering: boolean;
  ended: boolean;
  positionMs: number;
  durationMs: number;
  volume: number;
  videoId: string | null;
}

export interface MediaServiceOptions {
  baseUrl?: string;
  token?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface PlayStreamRequest {
  streamUrl: string;
  hlsManifestUrl?: string;
  videoId: string;
  title: string;
  volume?: number;
  startMs?: number;
  headers?: Record<string, string>;
}

export interface MediaServiceClient {
  readonly hasToken: boolean;
  health(signal?: AbortSignal): Promise<BridgeHealth>;
  status(signal?: AbortSignal): Promise<BridgeStatus>;
  play(req: PlayStreamRequest, signal?: AbortSignal): Promise<BridgeStatus>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  stop(): Promise<void>;
  seek(positionMs: number): Promise<void>;
  setVolume(volume: number): Promise<void>;
  prefetch(req: { streamUrl: string; videoId: string }): Promise<void>;
  request<T>(path: string, init?: RequestInit): Promise<T>;
}

// ---- Catalog / lyrics API ----

export interface HomeSection {
  id: string;
  title: string;
  kind: "albums" | "tracks";
  items: Array<Track | CollectionRef>;
}

export interface SearchResults {
  query: string;
  songs: Track[];
  albums: CollectionRef[];
  artists: CollectionRef[];
}

export interface CollectionDetail {
  ref: CollectionRef;
  tracks: Track[];
  description?: string;
}

export interface StreamResolution {
  streamUrl: string;
  hlsManifestUrl?: string;
  durationSec?: number;
  mimeType?: string;
  headers?: Record<string, string>;
}

export interface CatalogApi {
  fetchHome(signal?: AbortSignal): Promise<HomeSection[]>;
  search(query: string, signal?: AbortSignal): Promise<SearchResults>;
  fetchCollection(ref: CollectionRef, signal?: AbortSignal): Promise<CollectionDetail>;
  fetchUpNext(videoId: string, signal?: AbortSignal): Promise<Track[]>;
  resolveStream(videoId: string, signal?: AbortSignal): Promise<StreamResolution>;
}

export interface LyricLine {
  readonly startMs: number;
  readonly endMs: number;
  readonly words: readonly string[];
}

export interface LyricsResult {
  readonly source: "lrclib" | "ytm" | "none";
  readonly synced: boolean;
  readonly lines: readonly LyricLine[];
}

export interface LyricsApi {
  fetchLyrics(track: Track, signal?: AbortSignal): Promise<LyricsResult>;
}

// ---- Store / settings / auth ----

export interface PlaylistRecord {
  id: string;
  name: string;
  tracks: Track[];
  updatedAtMs: number;
}

export interface SessionSettings {
  theme: ThemePreference;
  reduceMotion: boolean;
  boostEnabled: boolean;
  volume: number;
}

export const DEFAULT_SESSION_SETTINGS: SessionSettings = {
  theme: "system",
  reduceMotion: false,
  boostEnabled: false,
  volume: 100,
};

export interface StoredQueueSnapshot {
  entries: readonly QueueEntry[];
  activeEntryId: string | null;
  activeIndex: number;
  positionMs: number;
}

export interface StoreClient {
  getLikes(): Promise<Track[]>;
  like(track: Track): Promise<void>;
  unlike(videoId: string): Promise<void>;
  getHistory(): Promise<Track[]>;
  recordHistory(track: Track): Promise<void>;
  getPlaylists(): Promise<PlaylistRecord[]>;
  createPlaylist(name: string): Promise<PlaylistRecord>;
  addToPlaylist(playlistId: string, track: Track): Promise<void>;
  deletePlaylist(playlistId: string): Promise<void>;
  getSettings(): Promise<SessionSettings>;
  saveSettings(patch: Partial<SessionSettings>): Promise<SessionSettings>;
  getQueue(): Promise<StoredQueueSnapshot | null>;
  saveQueue(snapshot: StoredQueueSnapshot): Promise<{ bridgeEpochId?: string; committedQueueRev?: number }>;
}

export interface BrandChannel {
  id: string;
  name: string;
  handle?: string;
  avatarUrl?: string;
}

export interface AuthStatus {
  mode: "anonymous" | "authenticated";
  health: "ok" | "expired" | "error";
  activeChannel?: BrandChannel;
  channels: BrandChannel[];
  avatarUrl?: string;
}

export interface AuthClient {
  getStatus(): Promise<AuthStatus>;
  importCookies(cookieHeader: string): Promise<AuthStatus>;
  refresh(): Promise<AuthStatus>;
  switchChannel(channelId: string): Promise<AuthStatus>;
  signOut(): Promise<AuthStatus>;
}

// ---- Session preferences ----

export interface HydratedSession {
  settings: SessionSettings;
  queue: StoredQueueSnapshot | null;
}

export interface SessionPrefs {
  hydrate(): Promise<HydratedSession>;
  getSettings(): SessionSettings;
  saveSettings(patch: Partial<SessionSettings>): Promise<void>;
  persistQueue(snapshot: StoredQueueSnapshot): Promise<void>;
  flush(): Promise<void>;
  dispose(): void;
}

// ---- Desktop runtime composition root ----

export interface DesktopRuntime {
  readonly media: MediaServiceClient;
  readonly catalog: CatalogApi;
  readonly lyrics: LyricsApi;
  readonly store: StoreClient;
  readonly auth: AuthClient;
  readonly progressBus: ProgressBus;
  readonly playback: PlaybackController;
  readonly nav: NavStore;
  readonly prefs: SessionPrefs;
  hydrate(): Promise<void>;
  dispose(): void;
}

export interface DesktopRuntimeOverrides {
  media?: MediaServiceClient;
  catalog?: CatalogApi;
  lyrics?: LyricsApi;
  store?: StoreClient;
  auth?: AuthClient;
  progressBus?: ProgressBus;
  playback?: PlaybackController;
  nav?: NavStore;
  prefs?: SessionPrefs;
  token?: string;
  baseUrl?: string;
}

export interface DesktopRuntimeFactories {
  createDesktopRuntime(overrides?: DesktopRuntimeOverrides): DesktopRuntime;
}

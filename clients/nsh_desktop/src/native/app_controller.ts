// Preet desktop v1 — application controller.
// Owns all state, async effects, and command handlers; NativeApp.tsx is a thin view.

import { colorScheme, signal, windowSize } from "nsh";
import type { Accessor, Signal } from "nsh";
import { isAvailable as isDesktopAvailable, titleBar } from "nsh/desktop";
import type {
  AuthStatus,
  CollectionDetail,
  CollectionRef,
  DesktopRuntime,
  HomeSection,
  LyricsResult,
  NavSnapshot,
  PlaybackSnapshot,
  PlaylistRecord,
  ProgressSnapshot,
  SearchResults,
  ThemePreference,
  Track,
} from "../model/v1_contracts";
import { DEFAULT_SESSION_SETTINGS } from "../model/v1_contracts";
import type { ExtendedAuthClient } from "../runtime/auth_client";
import type { ExtendedStoreClient } from "../runtime/store_client";
import type {
  DownloadQuotaSummary,
  DownloadRecord,
  DownloadsClient,
} from "../runtime/downloads_client";
import type {
  ChannelBrowseResponse,
  ChannelGroup,
  ChannelTab,
  SubscribedChannel,
  SubscriptionFeedItem as BridgeSubscriptionFeedItem,
  SubscriptionFeedSource,
  SubscriptionsClient,
} from "../runtime/subscriptions_client";
import type {
  ChannelHeaderInfo,
  ChannelTabId,
} from "../api/subscriptions";
import type {
  SubscriptionFeedItem as GroupSubscriptionFeedItem,
  SubscriptionGroup,
} from "../model/subscription_groups";
import type { ShortsItem } from "./browse/shorts_helpers";
import type { WatchClient } from "../runtime/watch_client";
import type { CatalogApi, FeedRouteId } from "../model/v1_contracts";

interface OptionalBridgeRuntime extends DesktopRuntime {
  readonly watch?: WatchClient | null;
  readonly subscriptions?: SubscriptionsClient | null;
  readonly downloads?: DownloadsClient | null;
}

interface ExtendedCatalogApi extends CatalogApi {
  fetchSearchSuggestions?(query: string, signal?: AbortSignal): Promise<readonly string[]>;
  fetchLikedSongs?(): Promise<readonly Track[]>;
  fetchLibraryPlaylists?(): Promise<readonly PlaylistRecord[]>;
  syncLike?(videoId: string, liked: boolean): Promise<boolean>;
}
import { clampVolumePct, trackDurationMs } from "../model/player_model";
import { rankSmartRadioCandidates } from "../model/smart_radio";
import { rankRadioCandidates } from "../runtime/radio_engine";
import {
  fetchRydStats,
  fetchSponsorBlockSegments,
  findActiveSkipSegment,
  getSkipSegmentId,
  type RydStats,
  type SkipSegment,
} from "../api/sponsorblock_ryd";
import { ALL_THEMES, type KawarpSeeds, type ThemeId } from "../themes";
import {
  DEFAULT_EXTENDED_PREFERENCES,
  createExtendedPrefsController,
  type ExtendedPreferences,
  type ExtendedPrefsController,
} from "../runtime/session_prefs";
import { buildResolvedTheme } from "./materials/glass_policy";
import {
  catalogThemeToResolvedTheme,
  getCatalogThemeById,
  type CatalogTheme,
} from "./materials/themes_catalog";
import type { ResolvedTheme } from "../themes";
import type { AppearanceChoice, LayoutMode, LibraryAlbum } from "./v1_props";
import {
  initialAccountSnapshot,
  initialDeviceCodeState,
  type AccountSnapshot,
  type CookieInputKind,
  type DeviceCodeState,
} from "./account/account_model";
import {
  deriveArtists,
  type DownloadItem,
  type ExtendedLibraryTab,
  type HistoryEntry,
  type LibraryArtist,
} from "./library/library_model";
import { createRoomStore, type RoomSnapshot } from "./rooms/rooms_model";
import {
  DEFAULT_VIDEO_PREFS,
  normalizeVideoPrefs,
  type MediaPlaybackMode,
  type RelatedVideoItem,
  type VideoMetadata,
  type VideoPrefs,
  type VideoQuality,
  type VideoStreamStatus,
} from "./video/video_model";
import {
  buildPaletteItems,
  type PaletteAction,
  type PaletteItem,
  type SleepTimerOption,
} from "./palette/palette_model";
import {
  createMediaSessionController,
  type MediaSessionController,
  type MediaSessionHostLike,
} from "./platform/media_session";
import { createWave3BackController } from "./platform/back_handler";
import { activeLyricIndex, lineText } from "./player/player_helpers";
import {
  createInitialOutputDeviceState,
  selectOutputDevice,
  setNetworkScanning,
  type OutputDeviceState,
} from "./player/output_devices";
import {
  DEFAULT_PRIVACY_PREFERENCES,
  EQ_PRESET_OPTIONS,
  type PrivacyPreferences,
  type PrivacyPreferencesPatch,
  type SettingsSectionId,
} from "./settings/settings_model";

export type ExtendedRouteId =
  | "home"
  | "explore"
  | "search"
  | "library"
  | "collection"
  | "rooms"
  | "video"
  | FeedRouteId;
export type ExtendedOverlayId = "account" | "palette" | "output_devices" | null;
export type LibrarySourceTag = "youtube" | "local";
export type TaggedTrack = Track & { readonly source?: LibrarySourceTag };
export type TaggedPlaylistRecord = PlaylistRecord & { readonly source?: LibrarySourceTag };

const MAX_ARTWORK_SEED_CACHE = 128;
const SUGGESTIONS_DEBOUNCE_MS = 180;
const SMART_RADIO_QUEUE_LIMIT = 15;
const SLEEP_TIMER_MINUTES: Readonly<Partial<Record<SleepTimerOption, number>>> = {
  "15m": 15,
  "30m": 30,
  "45m": 45,
  "60m": 60,
};

export interface AppControllerOptions {
  readonly mediaSessionHost?: MediaSessionHostLike | null;
}

const CHANNEL_TAB_SET: ReadonlySet<ChannelTab> = new Set<ChannelTab>([
  "videos",
  "shorts",
  "live",
  "playlists",
  "community",
]);

function normalizeChannelTab(value: unknown): ChannelTab {
  return typeof value === "string" && CHANNEL_TAB_SET.has(value as ChannelTab)
    ? (value as ChannelTab)
    : "videos";
}

function mapBridgeFeedItem(
  item: BridgeSubscriptionFeedItem,
  seenIds: ReadonlySet<string>,
): GroupSubscriptionFeedItem {
  const channelId = item.channelId ?? "";
  const channelTitle = item.channelTitle ?? channelId;
  const isSeen = item.seen === true || seenIds.has(item.videoId);
  return {
    videoId: item.videoId,
    channelId,
    channelTitle,
    title: item.title,
    publishedAtMs: item.publishedAtMs ?? 0,
    ...(item.durationText ? { durationText: item.durationText } : {}),
    ...(item.viewCountText ? { viewCountText: item.viewCountText } : {}),
    ...(item.thumbnailUrl ? { thumbnailUrl: item.thumbnailUrl } : {}),
    ...(item.kind === "short" ? { isShort: true } : {}),
    ...(item.isLive === true ? { isLive: true } : {}),
    seen: isSeen,
  };
}

function mapChannelHeader(
  browse: ChannelBrowseResponse | null,
  subscribedChannels: readonly SubscribedChannel[],
): ChannelHeaderInfo | null {
  if (!browse) return null;
  const h = browse.header;
  const subscribed = subscribedChannels.some((ch) => ch.channelId === h.channelId);
  return {
    channelId: h.channelId,
    title: h.title ?? h.channelId,
    ...(h.handle ? { handle: h.handle } : {}),
    ...(h.subscriberCountText ? { subscriberCountText: h.subscriberCountText } : {}),
    ...(h.description ? { description: h.description } : {}),
    ...(h.avatarUrl ? { avatarUrl: h.avatarUrl } : {}),
    subscribed,
  };
}

function mapChannelTabItems(
  browse: ChannelBrowseResponse | null,
  seenIds: ReadonlySet<string>,
): readonly GroupSubscriptionFeedItem[] {
  if (!browse) return [];
  const out: GroupSubscriptionFeedItem[] = [];
  for (const item of browse.items) {
    if ((item.kind !== "video" && item.kind !== "short") || !item.videoId) continue;
    const channelId = item.channelId ?? browse.header.channelId;
    const channelTitle = item.channelTitle ?? browse.header.title ?? channelId;
    out.push({
      videoId: item.videoId,
      channelId,
      channelTitle,
      title: item.title ?? "Untitled",
      publishedAtMs: 0,
      ...(item.durationText ? { durationText: item.durationText } : {}),
      ...(item.viewCountText ? { viewCountText: item.viewCountText } : {}),
      ...(item.thumbnailUrl ? { thumbnailUrl: item.thumbnailUrl } : {}),
      ...(item.kind === "short" ? { isShort: true } : {}),
      seen: seenIds.has(item.videoId),
    });
  }
  return out;
}

function mapBridgeFeedToShorts(
  items: readonly BridgeSubscriptionFeedItem[],
  likedIds: ReadonlySet<string>,
): readonly ShortsItem[] {
  const out: ShortsItem[] = [];
  for (const item of items) {
    if (item.kind !== "short") continue;
    out.push({
      videoId: item.videoId,
      title: item.title,
      ...(item.channelTitle ? { channel: item.channelTitle } : {}),
      ...(item.thumbnailUrl ? { artworkUrl: item.thumbnailUrl } : {}),
      ...(item.viewCountText ? { viewCountText: item.viewCountText } : {}),
      ...(item.isLive === true ? { isLive: true } : {}),
      liked: likedIds.has(item.videoId),
    });
  }
  return out;
}

function errorCodeOf(err: unknown): string {
  if (err && typeof err === "object" && "code" in err) {
    const code = (err as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  return "";
}

function nextRepeat(mode: "off" | "all" | "one"): "off" | "all" | "one" {
  return mode === "off" ? "all" : mode === "all" ? "one" : "off";
}

function deriveAccountSnapshot(
  auth: AuthStatus | null,
  busy: boolean,
  errorMsg: string | null,
): AccountSnapshot {
  if (!auth || auth.mode !== "authenticated") {
    return {
      ...initialAccountSnapshot(),
      busy,
      errorKind: errorMsg ? "network" : "none",
      errorMessage: errorMsg,
    };
  }
  const channels = Array.isArray(auth.channels)
    ? auth.channels.map((ch) => ({
        name: ch.name,
        ...(ch.handle ? { handle: ch.handle } : {}),
        ...(ch.avatarUrl ? { avatarUrl: ch.avatarUrl } : {}),
        dataSyncId: ch.id,
        active: auth.activeChannel?.id === ch.id,
      }))
    : [];
  const active = auth.activeChannel;
  const avatarUrl = active?.avatarUrl ?? auth.avatarUrl;
  return {
    mode: "authenticated",
    health: auth.health === "expired" ? "expired" : "ok",
    ...(active?.name ? { accountName: active.name } : {}),
    ...(active?.handle ? { handle: active.handle } : {}),
    ...(avatarUrl ? { avatarUrl } : {}),
    lastVerifiedMs: Date.now(),
    channels,
    pendingChannelId: null,
    busy,
    errorKind: errorMsg ? "network" : "none",
    errorMessage: errorMsg,
  };
}

function buildTrackVideoMetadata(track: Track | null, likedIds: readonly string[]): VideoMetadata | null {
  if (!track) return null;
  const durMs = trackDurationMs(track);
  return {
    videoId: track.videoId,
    title: track.title,
    artist: track.artist || "Unknown artist",
    ...(track.artistId ? { artistId: track.artistId } : {}),
    ...(track.artworkUrl ? { artworkUrl: track.artworkUrl } : {}),
    ...(durMs > 0 ? { durationMs: durMs } : {}),
    liked: likedIds.includes(track.videoId),
    saved: false,
    subscribed: false,
  };
}

export interface AppController {
  readonly nav: Signal<NavSnapshot>;
  readonly playback: Signal<PlaybackSnapshot>;
  readonly progress: Signal<ProgressSnapshot>;
  readonly searchInput: Signal<string>;
  readonly focusSearchTick: Signal<number>;
  readonly searchResults: Signal<SearchResults | null>;
  readonly searchSuggestions: Signal<string[]>;
  readonly searchLoading: Signal<boolean>;
  readonly searchError: Signal<string | null>;
  readonly artworkSeeds: Signal<KawarpSeeds | null>;
  readonly homeSections: Signal<HomeSection[]>;
  readonly homeLoading: Signal<boolean>;
  readonly homeRefreshing: Signal<boolean>;
  readonly homeError: Signal<string | null>;
  readonly collectionDetail: Signal<CollectionDetail | null>;
  readonly collectionLoading: Signal<boolean>;
  readonly collectionError: Signal<string | null>;
  readonly likes: Signal<Track[]>;
  readonly playlists: Signal<PlaylistRecord[]>;
  readonly history: Signal<HistoryEntry[]>;
  readonly downloads: Signal<DownloadItem[]>;
  readonly extendedLibraryTab: Signal<ExtendedLibraryTab>;
  readonly libraryLoading: Signal<boolean>;
  readonly libraryError: Signal<string | null>;
  readonly authStatus: Signal<AuthStatus | null>;
  readonly authLoading: Signal<boolean>;
  readonly authError: Signal<string | null>;
  readonly deviceCodeState: Signal<DeviceCodeState>;
  readonly bridgeOnline: Signal<boolean>;
  readonly lyrics: Signal<LyricsResult | null>;
  readonly lyricsLoading: Signal<boolean>;
  readonly lyricsError: Signal<string | null>;
  readonly toast: Signal<string | null>;
  readonly extendedOverlay: Signal<ExtendedOverlayId>;
  readonly settingsSection: Signal<SettingsSectionId>;
  readonly extendedPrefsState: Signal<ExtendedPreferences>;
  readonly prefsController: ExtendedPrefsController;
  readonly activeThemeId: Signal<ThemeId>;
  readonly activeCatalogThemeId: Signal<string | null>;
  readonly onboardingOpen: Signal<boolean>;
  readonly insightsOpen: Signal<boolean>;
  readonly paletteQuery: Signal<string>;
  readonly recentSearches: Signal<string[]>;
  readonly roomSnapshot: Signal<RoomSnapshot>;
  readonly mediaMode: Signal<MediaPlaybackMode>;
  readonly videoPrefs: Signal<VideoPrefs>;
  readonly outputDevicesState: Signal<OutputDeviceState>;
  readonly miniPlayerOpen: Signal<boolean>;
  readonly sleepTimerOption: Signal<SleepTimerOption>;
  readonly sleepTimerRemainingMs: Signal<number | null>;
  readonly rydStats: Signal<RydStats | null>;
  readonly sponsorBlockSegments: Signal<SkipSegment[]>;
  readonly activeChannelId: Signal<string | null>;
  readonly subscriptionFeed: Signal<readonly BridgeSubscriptionFeedItem[]>;
  readonly subscriptionChannels: Signal<readonly SubscribedChannel[]>;
  readonly subscriptionsLoading: Signal<boolean>;
  readonly subscriptionsError: Signal<string | null>;
  readonly subscriptionsSource: Signal<SubscriptionFeedSource>;
  readonly subscriptionsActiveGroupId: Signal<string | null>;
  readonly channelBrowse: Signal<ChannelBrowseResponse | null>;
  readonly channelLoading: Signal<boolean>;
  readonly channelError: Signal<string | null>;
  readonly downloadsQuota: Signal<DownloadQuotaSummary | null>;
  readonly privacyPrefs: Signal<PrivacyPreferences>;
  readonly isDesktop: boolean;
  readonly titleBarHeight: Accessor<number>;
  readonly layoutMode: Accessor<LayoutMode>;
  readonly activeRoute: Accessor<ExtendedRouteId>;
  readonly resolvedTheme: Accessor<ResolvedTheme>;
  readonly allowAmbient: Accessor<boolean>;
  readonly activeTrack: Accessor<Track | null>;
  readonly displayPositionMs: Accessor<number>;
  readonly displayDurationMs: Accessor<number>;
  readonly accountLabel: Accessor<string>;
  readonly accountActive: Accessor<boolean>;
  readonly accountStatus: Accessor<"guest" | "signed_in" | "expired">;
  readonly accountSnapshot: Accessor<AccountSnapshot>;
  readonly appearance: Accessor<AppearanceChoice>;
  readonly albums: Accessor<LibraryAlbum[]>;
  readonly artists: Accessor<LibraryArtist[]>;
  readonly currentVideo: Accessor<VideoMetadata | null>;
  readonly videoStreamStatus: Accessor<VideoStreamStatus>;
  readonly relatedVideos: Accessor<RelatedVideoItem[]>;
  readonly paletteItems: Accessor<PaletteItem[]>;
  readonly rydEnabled: Accessor<boolean>;
  readonly shellKey: Accessor<string>;
  readonly subscriptionsItems: Accessor<readonly GroupSubscriptionFeedItem[]>;
  readonly subscriptionsGroups: Accessor<readonly SubscriptionGroup[]>;
  readonly subscriptionsUnreadCounts: Accessor<Readonly<Record<string, number>>>;
  readonly subscriptionsUnseenCount: Accessor<number>;
  readonly channelHeader: Accessor<ChannelHeaderInfo | null>;
  readonly channelActiveTab: Accessor<ChannelTabId>;
  readonly channelItems: Accessor<readonly GroupSubscriptionFeedItem[]>;
  readonly shortsItems: Accessor<readonly ShortsItem[]>;
  readonly shortsLoading: Accessor<boolean>;
  start(): Promise<void>;
  dispose(): void;
  focusSearch(): void;
  handleQueryChange(value: string): void;
  handleSearchSubmit(value: string): void;
  clearSearch(): void;
  searchMood(mood: string): void;
  navigate(route: "home" | "library"): void;
  navigateExplore(): void;
  navigateRooms(): void;
  navigateSubscriptions(): void;
  openChannel(channelId: string, tab?: ChannelTab): void;
  navigateShorts(): void;
  navigateDownloads(): void;
  navigateHistory(): void;
  refreshPersonalizedFeeds(): Promise<void>;
  refreshSubscriptions(): void;
  selectSubscriptionGroup(groupId: string | null): void;
  markAllSubscriptionsSeen(): void;
  markSubscriptionItemSeen(videoId: string): void;
  openVideo(track?: Track): void;
  openSettings(section?: SettingsSectionId): void;
  openAccount(): void;
  togglePalette(): void;
  closePalette(): void;
  setPaletteQuery(query: string): void;
  executePaletteAction(action: PaletteAction): void;
  toggleOutputDevices(): void;
  selectAudioOutputDevice(deviceId: string): void;
  toggleNetworkDeviceScan(enabled: boolean): void;
  toggleMiniPlayer(): void;
  openNowPlaying(tab?: "lyrics" | "queue"): void;
  setNowPlayingTab(tab: "lyrics" | "queue"): void;
  toggleQueue(): void;
  closeOverlay(): void;
  reloadHome(): void;
  retryCollection(): void;
  retrySearch(): void;
  reloadLibrary(): void;
  retryLyrics(): void;
  playTrack(track: Track, seed?: readonly Track[]): void;
  playPlaylist(playlist: PlaylistRecord): void;
  playAll(tracks: readonly Track[], startIndex: number): void;
  playNext(track: Track): void;
  addToQueue(track: Track): void;
  toggleLike(track: Track): void;
  createPlaylist(name: string): void;
  deletePlaylist(id: string): void;
  renamePlaylist(id: string, name: string): void;
  removeFromPlaylist(playlistId: string, videoId: string): void;
  clearHistory(): void;
  downloadTrack(track: Track): void;
  retryDownload(videoId: string): void;
  removeDownload(videoId: string): void;
  clearCompletedDownloads(): void;
  changeExtendedLibraryTab(tab: ExtendedLibraryTab): void;
  seekPreview(positionMs: number): void;
  seekCommit(positionMs: number): void;
  seekBy(deltaMs: number): void;
  setVolume(pct: number): void;
  toggleMute(): void;
  toggleShuffle(): void;
  cycleRepeat(): void;
  playPause(): void;
  prev(): void;
  next(): void;
  selectEntry(entryId: string): void;
  moveEntry(entryId: string, direction: "up" | "down"): void;
  removeEntry(entryId: string): void;
  undoRemove(): void;
  retryPlayback(): void;
  retryActiveTrack(): void;
  playActiveOfflineFallback(): boolean;
  nextFromError(): void;
  setAppearance(choice: AppearanceChoice): void;
  selectTheme(themeId: ThemeId): void;
  selectCatalogTheme(catalogTheme: CatalogTheme): void;
  dismissOnboarding(): void;
  setInsightsOpen(open: boolean): void;
  updateExtendedPrefs(prefs: ExtendedPreferences): void;
  toggleReduceMotion(value: boolean): void;
  setMediaMode(mode: MediaPlaybackMode): void;
  toggleMediaMode(): void;
  setVideoQuality(quality: VideoQuality): void;
  toggleVideoCaptions(): void;
  toggleSponsorBlock(): void;
  toggleDeArrow(): void;
  toggleWatchHistoryPaused(): void;
  toggleLocalOnlyHistoryMode(): void;
  updatePrivacyPrefs(patch: PrivacyPreferencesPatch): void;
  toggleRyd(): void;
  startTrackRadio(seed?: Track): void;
  setSleepTimer(option: SleepTimerOption): void;
  setRoomDisplayName(name: string): void;
  startRoom(hostName: string): void;
  joinRoom(codeOrUrl: string, guestName: string): void;
  leaveRoom(): void;
  toggleRoomCollaborative(enabled: boolean): void;
  copyRoomShareUrl(shareUrl: string): void;
  removeRoomQueueItem(entryId: string): void;
  clearRoomError(): void;
  refreshAuth(): void;
  importCookies(cookie: string): void;
  importAccountCookies(kind: CookieInputKind, payload: string): void;
  openBrowserSignIn(): void;
  captureBrowserSession(): void;
  startDeviceCode(): void;
  pollDeviceCode(): void;
  cancelDeviceCode(): void;
  switchChannel(channelId: string): void;
  signOut(): void;
  goBack(): void;
  goForward(): void;
  backOrHome(): void;
  changeLibraryTab(tab: "songs" | "albums" | "playlists"): void;
  openCollection(ref: CollectionRef): void;
  notify(message: string): void;
}

export function createAppController(
  runtime: DesktopRuntime,
  options: AppControllerOptions = {},
): AppController {
  const nav = signal<NavSnapshot>(runtime.nav.getSnapshot());
  const playback = signal<PlaybackSnapshot>(runtime.playback.getSnapshot());
  const progress = signal<ProgressSnapshot>(runtime.progressBus.getSnapshot());
  const themePref = signal<ThemePreference>("studio_dark");
  const reduceMotionPref = signal(false);
  const activeThemeId = signal<ThemeId>("dynamic-bg");
  const activeCatalogThemeId = signal<string | null>(null);
  const onboardingOpen = signal(false);
  const insightsOpen = signal(false);
  const extendedRoute = signal<
    "explore" | "rooms" | "video" | FeedRouteId | null
  >(null);
  const activeChannelId = signal<string | null>(null);
  const subscriptionFeed = signal<readonly BridgeSubscriptionFeedItem[]>([]);
  const subscriptionChannels = signal<readonly SubscribedChannel[]>([]);
  const subscriptionGroupsState = signal<readonly ChannelGroup[]>([]);
  const subscriptionsActiveGroupId = signal<string | null>(null);
  const subscriptionsSeenIds = signal<ReadonlySet<string>>(new Set());
  const subscriptionsSource = signal<SubscriptionFeedSource>("empty");
  const subscriptionsLoading = signal(false);
  const subscriptionsError = signal<string | null>(null);
  const channelBrowse = signal<ChannelBrowseResponse | null>(null);
  const channelLoading = signal(false);
  const channelError = signal<string | null>(null);
  const downloadsQuota = signal<DownloadQuotaSummary | null>(null);
  const privacyPrefs = signal<PrivacyPreferences>({ ...DEFAULT_PRIVACY_PREFERENCES });
  const extendedOverlay = signal<ExtendedOverlayId>(null);
  const settingsSection = signal<SettingsSectionId>("themes");
  const prefsController = createExtendedPrefsController();
  const extendedPrefsState = signal<ExtendedPreferences>(DEFAULT_EXTENDED_PREFERENCES);
  const paletteQuery = signal("");
  const recentSearches = signal<string[]>([]);
  const roomStore = createRoomStore();
  const roomSnapshot = signal<RoomSnapshot>(roomStore.getSnapshot());
  const mediaMode = signal<MediaPlaybackMode>("audio");
  const videoPrefs = signal<VideoPrefs>(DEFAULT_VIDEO_PREFS);
  const outputDevicesState = signal<OutputDeviceState>(createInitialOutputDeviceState());
  const miniPlayerOpen = signal(false);
  const sleepTimerOption = signal<SleepTimerOption>("off");
  const sleepTimerRemainingMs = signal<number | null>(null);
  const rydStats = signal<RydStats | null>(null);
  const sponsorBlockSegments = signal<SkipSegment[]>([]);

  const focusSearchTick = signal(0);
  const searchInput = signal("");
  const searchResults = signal<SearchResults | null>(null);
  const searchSuggestions = signal<string[]>([]);
  const searchLoading = signal(false);
  const searchError = signal<string | null>(null);
  const artworkSeeds = signal<KawarpSeeds | null>(null);
  const homeSections = signal<HomeSection[]>([]);
  const homeLoading = signal(true);
  const homeRefreshing = signal(false);
  const homeError = signal<string | null>(null);
  const collectionDetail = signal<CollectionDetail | null>(null);
  const collectionLoading = signal(false);
  const collectionError = signal<string | null>(null);
  const likes = signal<Track[]>([]);
  const playlists = signal<PlaylistRecord[]>([]);
  const history = signal<HistoryEntry[]>([]);
  const downloads = signal<DownloadItem[]>([]);
  const extendedLibraryTab = signal<ExtendedLibraryTab>("songs");
  const libraryLoading = signal(true);
  const libraryError = signal<string | null>(null);
  const authStatus = signal<AuthStatus | null>(null);
  const authLoading = signal(false);
  const authError = signal<string | null>(null);
  const deviceCodeState = signal<DeviceCodeState>(initialDeviceCodeState());
  const bridgeOnline = signal(false);
  const lyrics = signal<LyricsResult | null>(null);
  const lyricsLoading = signal(false);
  const lyricsError = signal<string | null>(null);
  const toast = signal<string | null>(null);

  let disposed = false;
  let fromInput = false;
  let homeSeq = 0;
  let searchSeq = 0;
  let suggestionsSeq = 0;
  let artworkSeq = 0;
  let collSeq = 0;
  let lyricsSeq = 0;
  let homeAbort: AbortController | null = null;
  let searchAbort: AbortController | null = null;
  let suggestionsAbort: AbortController | null = null;
  let collAbort: AbortController | null = null;
  let lyricsAbort: AbortController | null = null;
  let searchTimer: number | null = null;
  let suggestionsTimer: number | null = null;
  let toastTimer: number | null = null;
  let lyricsTrackId: string | null = null;
  let artworkTrackUrl: string | null = null;
  const artworkSeedCache = new Map<string, KawarpSeeds>();
  let lastNavId = nav().active.id;
  let bridgeTimer: number | null = null;
  let progressTimer: ReturnType<typeof setInterval> | null = null;
  let feedsSeq = 0;
  let channelSeq = 0;
  let downloadsSeq = 0;
  let sleepTimerInterval: number | null = null;
  let sleepTimerEndsAtMs: number | null = null;
  let lastTrackIdForHooks: string | null = runtime.playback.getSnapshot().activeEntry?.track.videoId ?? null;
  let sponsorBlockSeq = 0;
  let rydSeq = 0;
  const skippedSegmentIds = new Set<string>();

  const mediaSession: MediaSessionController = createMediaSessionController({
    host: options.mediaSessionHost ?? null,
    handlers: {
      onPlay: () => {
        if (runtime.playback.getSnapshot().status !== "playing") {
          void runtime.playback.togglePlayPause();
        }
      },
      onPause: () => {
        if (runtime.playback.getSnapshot().status === "playing") {
          void runtime.playback.togglePlayPause();
        }
      },
      onNext: () => void runtime.playback.next(),
      onPrev: () => void runtime.playback.prev(),
      onSeek: (positionMs) => void runtime.playback.seekTo(positionMs),
    },
  });

  function clearSleepTimerInterval(): void {
    if (sleepTimerInterval !== null) {
      clearInterval(sleepTimerInterval);
      sleepTimerInterval = null;
    }
    sleepTimerEndsAtMs = null;
  }

  function resetSleepTimer(): void {
    clearSleepTimerInterval();
    sleepTimerOption.set("off");
    sleepTimerRemainingMs.set(null);
  }

  function syncMediaSession(): void {
    if (disposed) return;
    const snap = runtime.playback.getSnapshot();
    const track = snap.activeEntry?.track ?? null;
    if (!extendedPrefsState().playback.osMediaSessionEnabled || !track) {
      mediaSession.clear();
      return;
    }
    const prog = runtime.progressBus.getSnapshot();
    const durMs = prog.durationMs > 0 ? prog.durationMs : trackDurationMs(track);
    mediaSession.update({
      title: track.title,
      artist: track.artist || "Unknown artist",
      album: track.album ?? "",
      artworkUrl: track.artworkUrl ?? null,
      positionMs: prog.positionMs,
      durationMs: durMs,
      playbackRate: 1,
      playbackState:
        snap.status === "playing" ? "playing" : snap.status === "paused" ? "paused" : "stopped",
    });
  }

  async function loadSponsorBlockForTrack(videoId: string): Promise<void> {
    const seq = ++sponsorBlockSeq;
    skippedSegmentIds.clear();
    sponsorBlockSegments.set([]);
    if (!extendedPrefsState().playback.sponsorBlockEnabled) return;
    const segments = await fetchSponsorBlockSegments(videoId);
    if (disposed || seq !== sponsorBlockSeq) return;
    if (!extendedPrefsState().playback.sponsorBlockEnabled) return;
    sponsorBlockSegments.set(segments);
  }

  async function loadRydForTrack(videoId: string): Promise<void> {
    const seq = ++rydSeq;
    rydStats.set(null);
    if (!extendedPrefsState().playback.rydEnabled) return;
    const stats = await fetchRydStats(videoId);
    if (disposed || seq !== rydSeq) return;
    if (!extendedPrefsState().playback.rydEnabled) return;
    rydStats.set(stats);
  }

  function checkSponsorBlockSkip(positionMs: number): void {
    if (!extendedPrefsState().playback.sponsorBlockEnabled) return;
    const segments = sponsorBlockSegments();
    if (segments.length === 0) return;
    if (runtime.playback.getSnapshot().status !== "playing") return;
    const active = findActiveSkipSegment(positionMs, segments, skippedSegmentIds);
    if (!active) return;
    skippedSegmentIds.add(getSkipSegmentId(active));
    void runtime.playback.seekTo(active.endMs);
    showToast(`Skipped ${active.category.replace("_", " ")} segment.`);
  }

  function showToast(message: string): void {
    toast.set(message);
    if (toastTimer !== null) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastTimer = null;
      toast.set(null);
    }, 3200);
  }

  function rememberSearch(raw: string): void {
    const trimmed = raw.trim();
    if (!trimmed) return;
    const prev = recentSearches().filter((q) => q.toLowerCase() !== trimmed.toLowerCase());
    recentSearches.set([trimmed, ...prev].slice(0, 8));
  }

  async function checkBridge(): Promise<void> {
    try {
      await runtime.media.health();
      if (!disposed) bridgeOnline.set(true);
    } catch {
      if (!disposed) bridgeOnline.set(false);
    }
  }

  async function loadHome(refresh: boolean): Promise<void> {
    const seq = ++homeSeq;
    homeAbort?.abort();
    const ac = new AbortController();
    homeAbort = ac;
    if (refresh) homeRefreshing.set(true);
    else if (homeSections().length === 0) homeLoading.set(true);
    homeError.set(null);
    try {
      const sections = await runtime.catalog.fetchHome(ac.signal);
      if (disposed || seq !== homeSeq) return;
      homeSections.set(Array.isArray(sections) ? sections.slice(0, 12) : []);
      homeLoading.set(false);
      homeRefreshing.set(false);
    } catch (err) {
      if (disposed || seq !== homeSeq) return;
      homeError.set(errorCodeOf(err) === "offline" ? "offline" : "refresh");
      homeLoading.set(false);
      homeRefreshing.set(false);
    }
  }

  function abortSearch(): void {
    searchSeq += 1;
    searchAbort?.abort();
    searchAbort = null;
  }

  function abortSuggestions(): void {
    suggestionsSeq += 1;
    suggestionsAbort?.abort();
    suggestionsAbort = null;
  }

  async function runSearchSuggestions(rawQuery: string): Promise<void> {
    const query = rawQuery.trim();
    if (!query) {
      abortSuggestions();
      searchSuggestions.set([]);
      return;
    }
    const extCatalog = runtime.catalog as Partial<ExtendedCatalogApi>;
    if (typeof extCatalog.fetchSearchSuggestions !== "function") {
      searchSuggestions.set([]);
      return;
    }
    const seq = ++suggestionsSeq;
    suggestionsAbort?.abort();
    const ac = new AbortController();
    suggestionsAbort = ac;
    try {
      const items = await extCatalog.fetchSearchSuggestions(query, ac.signal);
      if (disposed || seq !== suggestionsSeq) return;
      searchSuggestions.set(Array.isArray(items) ? items : []);
    } catch {
      if (disposed || seq !== suggestionsSeq) return;
      searchSuggestions.set([]);
    }
  }

  async function loadArtworkSeeds(rawUrl: string | undefined): Promise<void> {
    const url = typeof rawUrl === "string" ? rawUrl.trim() : "";
    if (url === artworkTrackUrl && (url === "" || artworkSeeds() !== null)) return;
    artworkTrackUrl = url;
    const seq = ++artworkSeq;
    if (!url || !/^https?:\/\//i.test(url)) {
      artworkSeeds.set(null);
      return;
    }
    const cached = artworkSeedCache.get(url);
    if (cached) {
      artworkSeeds.set(cached);
      return;
    }
    try {
      const res = await runtime.media.request<{ ok?: boolean; seeds?: KawarpSeeds }>(
        `/artwork/palette?url=${encodeURIComponent(url)}`,
        { method: "GET" },
      );
      if (disposed || seq !== artworkSeq) return;
      if (res && res.ok !== false && res.seeds && typeof res.seeds === "object") {
        if (artworkSeedCache.size >= MAX_ARTWORK_SEED_CACHE) {
          const oldestKey = artworkSeedCache.keys().next().value;
          if (oldestKey !== undefined) artworkSeedCache.delete(oldestKey);
        }
        artworkSeedCache.set(url, res.seeds);
        artworkSeeds.set(res.seeds);
        return;
      }
      artworkSeeds.set(fallbackSeedsForArtworkUrl(url));
    } catch {
      if (disposed || seq !== artworkSeq) return;
      artworkSeeds.set(fallbackSeedsForArtworkUrl(url));
    }
  }

  function fallbackSeedsForArtworkUrl(url: string): KawarpSeeds {
    let h = 2166136261;
    for (let i = 0; i < url.length; i++) {
      h ^= url.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const baseHue = ((h >>> 0) % 360);
    const hslToRgba = (hue: number, s: number, l: number) => {
      const hh = ((hue % 360) + 360) % 360;
      const c = (1 - Math.abs(2 * l - 1)) * s;
      const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
      const m = l - c / 2;
      let r = 0, g = 0, b = 0;
      if (hh < 60) { r = c; g = x; }
      else if (hh < 120) { r = x; g = c; }
      else if (hh < 180) { g = c; b = x; }
      else if (hh < 240) { g = x; b = c; }
      else if (hh < 300) { r = x; b = c; }
      else { r = c; b = x; }
      return `rgba(${Math.round((r + m) * 255)}, ${Math.round((g + m) * 255)}, ${Math.round((b + m) * 255)}, 1)`;
    };
    const isDark = resolvedTheme().polarity === "dark";
    const sat = isDark ? 0.68 : 0.46;
    const l1 = isDark ? 0.34 : 0.72;
    const l2 = isDark ? 0.24 : 0.80;
    return {
      top_left: hslToRgba(baseHue, sat, l1),
      top_right: hslToRgba(baseHue + 52, sat * 0.92, l2 + 0.06),
      bottom_left: hslToRgba(baseHue + 132, sat * 0.85, l2),
      bottom_right: hslToRgba(baseHue + 218, sat * 0.9, l1 - 0.04),
    };
  }

  async function runSearch(rawQuery: string): Promise<void> {
    const query = rawQuery.trim();
    if (!query) {
      abortSearch();
      searchResults.set(null);
      searchLoading.set(false);
      searchError.set(null);
      return;
    }
    const seq = ++searchSeq;
    searchAbort?.abort();
    const ac = new AbortController();
    searchAbort = ac;
    searchLoading.set(true);
    searchError.set(null);
    try {
      const results = await runtime.catalog.search(query, ac.signal);
      if (disposed || seq !== searchSeq) return;
      searchResults.set(results);
      searchLoading.set(false);
    } catch (err) {
      if (disposed || seq !== searchSeq) return;
      searchError.set(errorCodeOf(err) === "offline" ? "offline" : "refresh");
      searchLoading.set(false);
    }
  }

  async function loadCollection(ref: CollectionRef): Promise<void> {
    const seq = ++collSeq;
    collAbort?.abort();
    const ac = new AbortController();
    collAbort = ac;
    collectionDetail.set(null);
    collectionLoading.set(true);
    collectionError.set(null);
    try {
      const detail = await runtime.catalog.fetchCollection(ref, ac.signal);
      if (disposed || seq !== collSeq) return;
      collectionDetail.set(detail);
      collectionLoading.set(false);
    } catch (err) {
      if (disposed || seq !== collSeq) return;
      collectionError.set(errorCodeOf(err) === "offline" ? "offline" : "refresh");
      collectionLoading.set(false);
    }
  }

  async function loadLibrary(): Promise<void> {
    if (likes().length === 0 && playlists().length === 0) libraryLoading.set(true);
    libraryError.set(null);
    const isSignedIn = accountActive();
    const extCatalog = runtime.catalog as Partial<ExtendedCatalogApi>;
    const canRemoteLikes = isSignedIn && typeof extCatalog.fetchLikedSongs === "function";
    const canRemotePlaylists = isSignedIn && typeof extCatalog.fetchLibraryPlaylists === "function";

    const [likesRes, playlistsRes, remoteLikesRes, remotePlaylistsRes] = await Promise.allSettled([
      runtime.store.getLikes(),
      runtime.store.getPlaylists(),
      canRemoteLikes ? extCatalog.fetchLikedSongs!() : Promise.resolve([]),
      canRemotePlaylists ? extCatalog.fetchLibraryPlaylists!() : Promise.resolve([]),
    ]);
    if (disposed) return;

    const mergedLikes: TaggedTrack[] = [];
    const seenLikeIds = new Set<string>();
    if (likesRes.status === "fulfilled" && Array.isArray(likesRes.value)) {
      for (const track of likesRes.value) {
        if (!seenLikeIds.has(track.videoId)) {
          seenLikeIds.add(track.videoId);
          mergedLikes.push({ ...track, source: "local" });
        }
      }
    }
    if (remoteLikesRes.status === "fulfilled" && Array.isArray(remoteLikesRes.value)) {
      for (const track of remoteLikesRes.value) {
        if (!seenLikeIds.has(track.videoId)) {
          seenLikeIds.add(track.videoId);
          mergedLikes.push({ ...track, source: "youtube" });
        }
      }
    }
    if (likesRes.status === "fulfilled" || remoteLikesRes.status === "fulfilled") {
      likes.set(mergedLikes);
    }

    const mergedPlaylists: TaggedPlaylistRecord[] = [];
    const seenPlaylistIds = new Set<string>();
    if (playlistsRes.status === "fulfilled" && Array.isArray(playlistsRes.value)) {
      for (const pl of playlistsRes.value) {
        if (!seenPlaylistIds.has(pl.id)) {
          seenPlaylistIds.add(pl.id);
          mergedPlaylists.push({ ...pl, source: "local" });
        }
      }
    }
    if (remotePlaylistsRes.status === "fulfilled" && Array.isArray(remotePlaylistsRes.value)) {
      for (const remote of remotePlaylistsRes.value) {
        if (!seenPlaylistIds.has(remote.id)) {
          seenPlaylistIds.add(remote.id);
          mergedPlaylists.push({
            id: remote.id,
            name: remote.name,
            tracks: [],
            updatedAtMs: 0,
            source: "youtube",
          });
        }
      }
    }
    if (playlistsRes.status === "fulfilled" || remotePlaylistsRes.status === "fulfilled") {
      playlists.set(mergedPlaylists);
    }

    libraryError.set(likesRes.status === "rejected" || playlistsRes.status === "rejected" ? "refresh" : null);
    libraryLoading.set(false);
  }

  async function loadLyrics(track: Track, force = false): Promise<void> {
    if (!force && lyricsTrackId === track.videoId && (lyrics() !== null || lyricsLoading())) return;
    lyricsTrackId = track.videoId;
    const seq = ++lyricsSeq;
    lyricsAbort?.abort();
    const ac = new AbortController();
    lyricsAbort = ac;
    lyrics.set(null);
    lyricsLoading.set(true);
    lyricsError.set(null);
    try {
      const result = await runtime.lyrics.fetchLyrics(track, ac.signal);
      if (disposed || seq !== lyricsSeq) return;
      lyrics.set(result);
      lyricsLoading.set(false);
    } catch {
      if (disposed || seq !== lyricsSeq) return;
      lyricsError.set("Couldn't load lyrics.");
      lyricsLoading.set(false);
    }
  }

  async function loadAuth(): Promise<void> {
    try {
      const status = await runtime.auth.getStatus();
      if (!disposed) authStatus.set(status);
    } catch {
      if (!disposed) authStatus.set({ mode: "anonymous", health: "error", channels: [] });
    }
  }

  async function runAuth(op: () => Promise<AuthStatus>, failMessage: string): Promise<void> {
    if (authLoading()) return;
    authLoading.set(true);
    authError.set(null);
    const prev = authStatus();
    try {
      const status = await op();
      if (disposed) return;
      authStatus.set(status);
      const authChanged =
        prev?.mode !== status.mode ||
        prev?.health !== status.health ||
        prev?.activeChannel?.id !== status.activeChannel?.id;
      if (authChanged) {
        // Immediately refresh personalized Home, Library, Likes, Playlists, and History.
        void Promise.allSettled([
          loadHome(true),
          loadLibrary(),
          runtime.store.getHistory(),
        ]);
      }
    } catch {
      if (!disposed) authError.set(failMessage);
    } finally {
      if (!disposed) authLoading.set(false);
    }
  }

  function syncActiveRoute(snap: NavSnapshot): void {
    const active = snap.active;
    if (active.route === "search") {
      if (!fromInput) {
        const query = active.query ?? "";
        searchInput.set(query);
        if (query.trim()) void runSearch(query);
        else void runSearch("");
      }
    } else if (active.route === "collection" && active.collection) {
      void loadCollection(active.collection);
    } else if (active.route === "library") {
      void loadLibrary();
    }
  }

  const unsubNav = runtime.nav.subscribe((snap) => {
    nav.set(snap);
    if (snap.active.id === lastNavId) return;
    lastNavId = snap.active.id;
    syncActiveRoute(snap);
  });
  const unsubPlayback = runtime.playback.subscribe((snap) => {
    playback.set(snap);
    const track = snap.activeEntry?.track ?? null;
    const nextTrackId = track?.videoId ?? null;
    const trackChanged = nextTrackId !== lastTrackIdForHooks;
    const prevTrackId = lastTrackIdForHooks;
    lastTrackIdForHooks = nextTrackId;

    if (
      trackChanged &&
      prevTrackId !== null &&
      sleepTimerOption() === "end_of_track"
    ) {
      resetSleepTimer();
      if (snap.status === "playing") void runtime.playback.togglePlayPause();
      showToast("Sleep timer ended playback.");
    }

    if (track && track.videoId !== lyricsTrackId) void loadLyrics(track);
    void loadArtworkSeeds(track?.artworkUrl);
    if (trackChanged) {
      if (track) {
        void loadSponsorBlockForTrack(track.videoId);
        void loadRydForTrack(track.videoId);
      } else {
        sponsorBlockSeq += 1;
        rydSeq += 1;
        skippedSegmentIds.clear();
        sponsorBlockSegments.set([]);
        rydStats.set(null);
      }
    }
    syncMediaSession();
    if (!track) {
      if (runtime.nav.getSnapshot().overlay === "now_playing") runtime.nav.setOverlay(null);
      if (mediaMode() !== "audio") mediaMode.set("audio");
      if (extendedRoute() === "video") extendedRoute.set(null);
    }
  });
  const unsubProgress = runtime.progressBus.subscribe((snap) => {
    progress.set(snap);
    if (!snap.scrubbing) checkSponsorBlockSkip(snap.positionMs);
    syncMediaSession();
  });
  const unsubRooms = roomStore.subscribe((snap) => roomSnapshot.set(snap));
  const unsubPrefs = prefsController.subscribe((next) => {
    const prev = extendedPrefsState();
    extendedPrefsState.set(next);
    if (videoPrefs().sponsorBlockEnabled !== next.playback.sponsorBlockEnabled) {
      videoPrefs.set(
        normalizeVideoPrefs(
          { sponsorBlockEnabled: next.playback.sponsorBlockEnabled },
          videoPrefs(),
        ),
      );
    }
    if (prev.playback.osMediaSessionEnabled !== next.playback.osMediaSessionEnabled) {
      syncMediaSession();
    }
    if (prev.playback.sponsorBlockEnabled !== next.playback.sponsorBlockEnabled) {
      const tr = runtime.playback.getSnapshot().activeEntry?.track ?? null;
      if (next.playback.sponsorBlockEnabled && tr) void loadSponsorBlockForTrack(tr.videoId);
      else {
        sponsorBlockSeq += 1;
        skippedSegmentIds.clear();
        sponsorBlockSegments.set([]);
      }
    }
    if (prev.playback.rydEnabled !== next.playback.rydEnabled) {
      const tr = runtime.playback.getSnapshot().activeEntry?.track ?? null;
      if (next.playback.rydEnabled && tr) void loadRydForTrack(tr.videoId);
      else {
        rydSeq += 1;
        rydStats.set(null);
      }
    }
  });

  function withInputNav(op: () => void): void {
    fromInput = true;
    try {
      op();
    } finally {
      fromInput = false;
    }
  }

  function clearExtendedRoute(): void {
    if (extendedRoute() !== null) extendedRoute.set(null);
  }

  function focusSearch(): void {
    clearExtendedRoute();
    focusSearchTick.update((v) => v + 1);
    if (runtime.nav.getSnapshot().active.route !== "search") {
      const query = searchInput();
      withInputNav(() => runtime.nav.push({ route: "search", query }));
      if (query.trim()) void runSearch(query);
    }
  }

  function handleQueryChange(value: string): void {
    clearExtendedRoute();
    searchInput.set(value);
    const snap = runtime.nav.getSnapshot();
    withInputNav(() => {
      if (snap.active.route === "search") runtime.nav.patchActive({ query: value });
      else runtime.nav.push({ route: "search", query: value });
    });
    if (searchTimer !== null) clearTimeout(searchTimer);
    searchTimer = null;
    if (suggestionsTimer !== null) clearTimeout(suggestionsTimer);
    suggestionsTimer = null;
    if (!value.trim()) {
      abortSuggestions();
      searchSuggestions.set([]);
      void runSearch("");
      return;
    }
    abortSuggestions();
    suggestionsTimer = setTimeout(() => {
      suggestionsTimer = null;
      void runSearchSuggestions(searchInput());
    }, SUGGESTIONS_DEBOUNCE_MS);
    abortSearch();
    searchLoading.set(true);
    searchTimer = setTimeout(() => {
      searchTimer = null;
      void runSearch(searchInput());
    }, 240);
  }

  function handleSearchSubmit(value: string): void {
    clearExtendedRoute();
    searchInput.set(value);
    rememberSearch(value);
    const snap = runtime.nav.getSnapshot();
    withInputNav(() => {
      if (snap.active.route === "search") runtime.nav.patchActive({ query: value });
      else runtime.nav.push({ route: "search", query: value });
    });
    if (searchTimer !== null) clearTimeout(searchTimer);
    searchTimer = null;
    if (suggestionsTimer !== null) clearTimeout(suggestionsTimer);
    suggestionsTimer = null;
    abortSuggestions();
    searchSuggestions.set([]);
    void runSearch(value);
  }

  function clearSearch(): void {
    if (searchTimer !== null) clearTimeout(searchTimer);
    searchTimer = null;
    if (suggestionsTimer !== null) clearTimeout(suggestionsTimer);
    suggestionsTimer = null;
    abortSuggestions();
    searchSuggestions.set([]);
    searchInput.set("");
    void runSearch("");
    const snap = runtime.nav.getSnapshot();
    if (snap.active.route !== "search") return;
    withInputNav(() => runtime.nav.patchActive({ query: "" }));
  }

  function searchMood(mood: string): void {
    handleSearchSubmit(mood);
  }

  function navigate(route: "home" | "library"): void {
    clearExtendedRoute();
    if (runtime.nav.getSnapshot().active.route === route) return;
    runtime.nav.push({ route });
  }

  function mapDownloadRecordToItem(rec: DownloadRecord): DownloadItem {
    return {
      videoId: rec.videoId,
      track: {
        videoId: rec.track.videoId,
        title: rec.track.title,
        artist: rec.track.artist,
        ...(rec.track.album ? { album: rec.track.album } : {}),
        ...(rec.track.artworkUrl ? { artworkUrl: rec.track.artworkUrl } : {}),
        ...(rec.track.durationSec !== undefined ? { durationSec: rec.track.durationSec } : {}),
      },
      status: rec.status,
      progressPct: rec.progressPct,
      totalBytes: rec.totalBytes ?? 0,
      bytesDownloaded: rec.bytesDownloaded ?? 0,
      ...(rec.error ? { error: rec.error } : {}),
      addedAtMs: rec.addedAtMs,
      updatedAtMs: rec.updatedAtMs,
    };
  }

  async function refreshDownloads(): Promise<void> {
    const bridge = runtime as OptionalBridgeRuntime;
    const dlClient = bridge.downloads;
    if (!dlClient) return;
    const seq = ++downloadsSeq;
    try {
      const res = await dlClient.list();
      if (disposed || seq !== downloadsSeq) return;
      downloads.set(res.downloads.map(mapDownloadRecordToItem));
      downloadsQuota.set(res.quota);
    } catch {
      // Offline / bridge unavailable: retain current local list.
    }
  }

  async function refreshHistory(): Promise<void> {
    try {
      const rows = await runtime.store.getHistory();
      if (disposed || !Array.isArray(rows)) return;
      const existingCounts = new Map<string, number>();
      for (const h of history()) existingCounts.set(h.track.videoId, h.playCount);
      const now = Date.now();
      history.set(
        rows.map((track, idx) => ({
          track,
          playedAtMs: now - idx * 1000,
          playCount: existingCounts.get(track.videoId) ?? 1,
        })),
      );
    } catch {
      // Offline / store unavailable: retain current history.
    }
  }

  async function refreshPersonalizedFeeds(): Promise<void> {
    const seq = ++feedsSeq;
    const bridge = runtime as OptionalBridgeRuntime;
    const subsClient = bridge.subscriptions;
    const tasks: Promise<unknown>[] = [refreshDownloads(), refreshHistory()];
    if (!subsClient) {
      subscriptionsSource.set("empty");
      subscriptionsLoading.set(false);
      subscriptionsError.set(null);
      await Promise.allSettled(tasks);
      return;
    }
    subscriptionsLoading.set(true);
    subscriptionsError.set(null);
    tasks.push(
      Promise.allSettled([
        subsClient.getFeed(),
        subsClient.listSubscriptions(),
        typeof subsClient.listGroups === "function"
          ? subsClient.listGroups()
          : Promise.resolve({ ok: true as const, groups: [] as readonly ChannelGroup[], count: 0 }),
      ]).then(([feedRes, listRes, groupsRes]) => {
        if (disposed || seq !== feedsSeq) return;
        if (feedRes.status === "fulfilled") {
          subscriptionFeed.set(feedRes.value.items);
          subscriptionsSource.set(feedRes.value.source);
          const nextSeen = new Set(subscriptionsSeenIds());
          for (const item of feedRes.value.items) {
            if (item.seen === true) nextSeen.add(item.videoId);
          }
          subscriptionsSeenIds.set(nextSeen);
        } else if (subscriptionFeed().length === 0) {
          subscriptionsSource.set("empty");
        }
        if (listRes.status === "fulfilled") {
          subscriptionChannels.set(listRes.value.channels);
        }
        if (groupsRes.status === "fulfilled") {
          subscriptionGroupsState.set(groupsRes.value.groups);
        }
        if (
          feedRes.status === "rejected" &&
          listRes.status === "rejected" &&
          groupsRes.status === "rejected"
        ) {
          subscriptionsError.set("Couldn't refresh subscriptions feed.");
        }
        subscriptionsLoading.set(false);
      }),
    );
    await Promise.allSettled(tasks);
  }

  function refreshSubscriptions(): void {
    void refreshPersonalizedFeeds();
  }

  function selectSubscriptionGroup(groupId: string | null): void {
    const clean = typeof groupId === "string" && groupId.trim().length > 0 && groupId !== "all"
      ? groupId.trim()
      : null;
    subscriptionsActiveGroupId.set(clean);
  }

  function markAllSubscriptionsSeen(): void {
    const items = subscriptionFeed();
    const nextSeen = new Set(subscriptionsSeenIds());
    for (const item of items) nextSeen.add(item.videoId);
    subscriptionsSeenIds.set(nextSeen);
    const bridge = runtime as OptionalBridgeRuntime;
    const subsClient = bridge.subscriptions;
    if (subsClient && typeof subsClient.markSeen === "function") {
      void subsClient.markSeen({ all: true }).catch(() => undefined);
    }
  }

  function markSubscriptionItemSeen(videoId: string): void {
    const clean = typeof videoId === "string" ? videoId.trim() : "";
    if (!clean) return;
    const nextSeen = new Set(subscriptionsSeenIds());
    if (!nextSeen.has(clean)) {
      nextSeen.add(clean);
      subscriptionsSeenIds.set(nextSeen);
    }
    const bridge = runtime as OptionalBridgeRuntime;
    const subsClient = bridge.subscriptions;
    if (subsClient && typeof subsClient.markSeen === "function") {
      void subsClient.markSeen({ videoIds: [clean] }).catch(() => undefined);
    }
  }

  async function loadChannel(channelId: string, tab: ChannelTab = "videos"): Promise<void> {
    const safeTab = normalizeChannelTab(tab);
    const bridge = runtime as OptionalBridgeRuntime;
    const subsClient = bridge.subscriptions;
    if (!subsClient) {
      channelBrowse.set(null);
      channelLoading.set(false);
      channelError.set("Channel browsing requires the local bridge daemon.");
      return;
    }
    const seq = ++channelSeq;
    channelLoading.set(true);
    channelError.set(null);
    try {
      const res = await subsClient.browseChannel({ channelId, tab: safeTab });
      if (disposed || seq !== channelSeq) return;
      channelBrowse.set(res);
      channelLoading.set(false);
    } catch {
      if (disposed || seq !== channelSeq) return;
      channelError.set("Couldn't load channel.");
      channelLoading.set(false);
    }
  }

  function navigateExplore(): void {
    extendedRoute.set("explore");
  }

  function navigateRooms(): void {
    extendedRoute.set("rooms");
  }

  function navigateSubscriptions(): void {
    extendedRoute.set("subscriptions");
    void refreshPersonalizedFeeds();
  }

  function openChannel(channelId: string, tab: ChannelTab = "videos"): void {
    const clean = typeof channelId === "string" ? channelId.trim() : "";
    if (!clean) return;
    activeChannelId.set(clean);
    extendedRoute.set("channel");
    void loadChannel(clean, tab);
  }

  function navigateShorts(): void {
    extendedRoute.set("shorts");
    if (subscriptionFeed().length === 0) void refreshPersonalizedFeeds();
  }

  function navigateDownloads(): void {
    extendedRoute.set("downloads");
    void refreshDownloads();
  }

  function navigateHistory(): void {
    extendedRoute.set("history");
    void refreshHistory();
  }

  function openVideo(track?: Track): void {
    if (track) playTrack(track);
    mediaMode.set("video");
    extendedRoute.set("video");
  }

  function openSettings(section?: SettingsSectionId): void {
    if (section) settingsSection.set(section);
    extendedOverlay.set(null);
    runtime.nav.setOverlay("settings");
  }

  function openAccount(): void {
    runtime.nav.setOverlay(null);
    extendedOverlay.set("account");
  }

  function togglePalette(): void {
    if (extendedOverlay() === "palette") {
      extendedOverlay.set(null);
      return;
    }
    paletteQuery.set("");
    extendedOverlay.set("palette");
  }

  function closePalette(): void {
    if (extendedOverlay() === "palette") extendedOverlay.set(null);
  }

  function toggleOutputDevices(): void {
    extendedOverlay.set(extendedOverlay() === "output_devices" ? null : "output_devices");
  }

  function selectAudioOutputDevice(deviceId: string): void {
    outputDevicesState.set(selectOutputDevice(outputDevicesState(), deviceId));
    showToast("Audio output updated.");
  }

  function toggleNetworkDeviceScan(enabled: boolean): void {
    outputDevicesState.set(setNetworkScanning(outputDevicesState(), enabled));
  }

  function toggleMiniPlayer(): void {
    miniPlayerOpen.set(!miniPlayerOpen());
  }

  function openNowPlaying(tab?: "lyrics" | "queue"): void {
    const track = runtime.playback.getSnapshot().activeEntry?.track ?? null;
    if (!track) return;
    extendedOverlay.set(null);
    if (lyricsTrackId !== track.videoId || lyrics() === null) void loadLyrics(track);
    if (tab) runtime.nav.setNowPlayingTab(tab);
    runtime.nav.setOverlay("now_playing");
  }

  function toggleQueue(): void {
    extendedOverlay.set(null);
    const snap = runtime.nav.getSnapshot();
    if (snap.overlay === "now_playing") {
      runtime.nav.setNowPlayingTab(snap.nowPlayingTab === "queue" ? "lyrics" : "queue");
      return;
    }
    runtime.nav.toggleOverlay("queue");
  }

  function closeOverlay(): void {
    if (extendedOverlay() !== null) {
      extendedOverlay.set(null);
      return;
    }
    if (runtime.nav.closeTopLayer()) return;
    if (miniPlayerOpen()) miniPlayerOpen.set(false);
  }

  function playTrack(track: Track, seed?: readonly Track[]): void {
    void runtime.playback.playNow(track, seed);
    if (privacyPrefs().watchHistoryPaused) return;
    void runtime.store.recordHistory(track).catch(() => undefined);
    const entry: HistoryEntry = { track, playedAtMs: Date.now(), playCount: 1 };
    const next = [entry, ...history().filter((h) => h.track.videoId !== track.videoId)].slice(0, 100);
    history.set(next);
  }

  function playPlaylist(playlist: PlaylistRecord): void {
    const first = playlist.tracks[0];
    if (first) playTrack(first, playlist.tracks);
  }

  function playAll(tracks: readonly Track[], startIndex: number): void {
    const track = tracks[startIndex];
    if (track) playTrack(track, tracks);
  }

  function playNext(track: Track): void {
    runtime.playback.enqueueNext(track);
  }

  function addToQueue(track: Track): void {
    runtime.playback.enqueueEnd(track);
  }

  function toggleLike(track: Track): void {
    const prev = likes();
    const exists = prev.some((item) => item.videoId === track.videoId);
    const nextLiked = !exists;
    likes.set(exists ? prev.filter((item) => item.videoId !== track.videoId) : [track, ...prev]);
    const localOp = exists ? runtime.store.unlike(track.videoId) : runtime.store.like(track);
    const extCatalog = runtime.catalog as Partial<ExtendedCatalogApi>;
    const shouldSyncRemote = accountActive() && typeof extCatalog.syncLike === "function";
    const remoteOp = shouldSyncRemote ? extCatalog.syncLike!(track.videoId, nextLiked) : Promise.resolve(true);

    void Promise.all([localOp, remoteOp]).catch(() => {
      if (disposed) return;
      likes.set(prev);
      showToast("Couldn't update your library.");
    });
  }

  function createPlaylist(name: string): void {
    const trimmed = name.trim();
    if (!trimmed) return;
    void runtime.store
      .createPlaylist(trimmed)
      .then((record) => {
        if (!disposed) playlists.set([record, ...playlists()]);
      })
      .catch(() => {
        if (!disposed) showToast("Couldn't create playlist.");
      });
  }

  function deletePlaylist(id: string): void {
    const prev = playlists();
    playlists.set(prev.filter((item) => item.id !== id));
    void runtime.store.deletePlaylist(id).catch(() => {
      if (disposed) return;
      playlists.set(prev);
      showToast("Couldn't delete playlist.");
    });
  }

  function renamePlaylist(id: string, name: string): void {
    const trimmed = name.trim();
    if (!trimmed) return;
    const prev = playlists();
    playlists.set(prev.map((pl) => (pl.id === id ? { ...pl, name: trimmed } : pl)));
    const extStore = runtime.store as Partial<ExtendedStoreClient>;
    if (typeof extStore.renamePlaylist !== "function") {
      showToast(`Renamed playlist to "${trimmed}".`);
      return;
    }
    void extStore
      .renamePlaylist(id, trimmed)
      .then((updated) => {
        if (disposed) return;
        playlists.set(
          playlists().map((pl) =>
            pl.id === id
              ? { ...pl, name: updated.name, updatedAtMs: updated.updatedAtMs }
              : pl,
          ),
        );
        showToast(`Renamed playlist to "${trimmed}".`);
      })
      .catch(() => {
        if (disposed) return;
        playlists.set(prev);
        showToast("Couldn't rename playlist.");
      });
  }

  function removeFromPlaylist(playlistId: string, videoId: string): void {
    const prev = playlists();
    playlists.set(
      prev.map((pl) =>
        pl.id === playlistId
          ? { ...pl, tracks: pl.tracks.filter((tr) => tr.videoId !== videoId) }
          : pl,
      ),
    );
    const extStore = runtime.store as Partial<ExtendedStoreClient>;
    if (typeof extStore.removeFromPlaylist !== "function") return;
    void extStore.removeFromPlaylist(playlistId, videoId).catch(() => {
      if (disposed) return;
      playlists.set(prev);
      showToast("Couldn't remove track from playlist.");
    });
  }

  function clearHistory(): void {
    const prev = history();
    history.set([]);
    const extStore = runtime.store as Partial<ExtendedStoreClient>;
    if (typeof extStore.clearHistory !== "function") {
      showToast("Listening history cleared.");
      return;
    }
    void extStore
      .clearHistory()
      .then(() => {
        if (!disposed) showToast("Listening history cleared.");
      })
      .catch(() => {
        if (disposed) return;
        history.set(prev);
        showToast("Couldn't clear listening history.");
      });
  }

  function downloadTrack(track: Track): void {
    if (downloads().some((d) => d.track.videoId === track.videoId)) {
      showToast("Already in downloads.");
      return;
    }
    const now = Date.now();
    const item: DownloadItem = {
      videoId: track.videoId,
      track,
      status: "queued",
      progressPct: 0,
      totalBytes: 0,
      bytesDownloaded: 0,
      addedAtMs: now,
      updatedAtMs: now,
    };
    downloads.set([item, ...downloads()]);
    showToast("Queued for offline download (requires preetd daemon).");
  }

  function retryDownload(videoId: string): void {
    downloads.set(
      downloads().map((d) => (d.track.videoId === videoId ? { ...d, status: "queued", error: undefined } : d)),
    );
  }

  function removeDownload(videoId: string): void {
    downloads.set(downloads().filter((d) => d.track.videoId !== videoId));
  }

  function clearCompletedDownloads(): void {
    downloads.set(downloads().filter((d) => d.status !== "completed"));
  }

  function changeExtendedLibraryTab(tab: ExtendedLibraryTab): void {
    extendedLibraryTab.set(tab);
    if (tab === "songs" || tab === "albums" || tab === "playlists") {
      runtime.nav.patchActive({ libraryTab: tab });
    }
  }

  function seekPreview(positionMs: number): void {
    const bus = runtime.progressBus;
    if (bus.getSnapshot().scrubbing) bus.updateScrub(positionMs);
    else bus.beginScrub(positionMs);
  }

  function seekCommit(positionMs: number): void {
    const target = runtime.progressBus.commitScrub(positionMs);
    void runtime.playback.seekTo(target);
  }

  function seekBy(deltaMs: number): void {
    const dur = displayDurationMs();
    const max = dur > 0 ? dur : Number.MAX_SAFE_INTEGER;
    const target = Math.max(0, Math.min(max, displayPositionMs() + deltaMs));
    void runtime.playback.seekTo(target);
  }

  function setVolume(pct: number): void {
    const next = clampVolumePct(pct);
    void runtime.playback.setVolume(next);
    void runtime.prefs.saveSettings({ volume: next }).catch(() => undefined);
  }

  function setThemePreference(next: ThemePreference): void {
    themePref.set(next);
    void runtime.prefs.saveSettings({ theme: next }).catch(() => undefined);
  }

  function setAppearance(choice: AppearanceChoice): void {
    setThemePreference(choice === "light" ? "paper_light" : choice === "dark" ? "studio_dark" : "system");
  }

  function selectTheme(themeId: ThemeId): void {
    activeCatalogThemeId.set(null);
    activeThemeId.set(themeId);
    const def = ALL_THEMES.find((item) => item.id === themeId);
    if (def) {
      themePref.set(def.appearance === "light" ? "paper_light" : "studio_dark");
    }
    void prefsController.update("themes", { activeThemeId: themeId });
  }

  function selectCatalogTheme(catalogTheme: CatalogTheme): void {
    activeCatalogThemeId.set(catalogTheme.id);
    activeThemeId.set(catalogTheme.fallbackThemeId);
    themePref.set(catalogTheme.polarity === "light" ? "paper_light" : "studio_dark");
    void prefsController.update("themes", { activeThemeId: catalogTheme.fallbackThemeId });
  }

  function dismissOnboarding(): void {
    onboardingOpen.set(false);
  }

  function setInsightsOpen(open: boolean): void {
    insightsOpen.set(open);
  }

  function updateExtendedPrefs(next: ExtendedPreferences): void {
    extendedPrefsState.set(next);
    if (next.themes.activeThemeId !== activeThemeId()) {
      activeThemeId.set(next.themes.activeThemeId);
    }
  }

  function toggleReduceMotion(value: boolean): void {
    reduceMotionPref.set(value);
    void runtime.prefs.saveSettings({ reduceMotion: value }).catch(() => undefined);
  }

  function setMediaMode(mode: MediaPlaybackMode): void {
    mediaMode.set(mode);
    videoPrefs.set(normalizeVideoPrefs({ preferredMode: mode }, videoPrefs()));
  }

  function toggleMediaMode(): void {
    const next: MediaPlaybackMode = mediaMode() === "video" ? "audio" : "video";
    setMediaMode(next);
    if (next === "video" && activeTrack()) {
      extendedRoute.set("video");
      if (runtime.nav.getSnapshot().overlay === "now_playing") {
        runtime.nav.setOverlay(null);
      }
    } else if (next === "audio" && extendedRoute() === "video") {
      clearExtendedRoute();
    }
  }

  function setVideoQuality(quality: VideoQuality): void {
    videoPrefs.set(normalizeVideoPrefs({ quality }, videoPrefs()));
  }

  function toggleVideoCaptions(): void {
    videoPrefs.set(normalizeVideoPrefs({ captionsEnabled: !videoPrefs().captionsEnabled }, videoPrefs()));
  }

  function toggleSponsorBlock(): void {
    const next = !videoPrefs().sponsorBlockEnabled;
    videoPrefs.set(normalizeVideoPrefs({ sponsorBlockEnabled: next }, videoPrefs()));
    privacyPrefs.set({ ...privacyPrefs(), sponsorBlockEnabled: next });
    void prefsController.update("playback", { sponsorBlockEnabled: next });
    showToast(next ? "SponsorBlock enabled." : "SponsorBlock disabled.");
  }

  function updatePrivacyPrefs(patch: PrivacyPreferencesPatch): void {
    const prev = privacyPrefs();
    const next: PrivacyPreferences = { ...prev, ...patch };
    privacyPrefs.set(next);
    if (patch.sponsorBlockEnabled !== undefined && patch.sponsorBlockEnabled !== prev.sponsorBlockEnabled) {
      videoPrefs.set(normalizeVideoPrefs({ sponsorBlockEnabled: next.sponsorBlockEnabled }, videoPrefs()));
      void prefsController.update("playback", { sponsorBlockEnabled: next.sponsorBlockEnabled });
    }
  }

  function toggleDeArrow(): void {
    const next = !privacyPrefs().deArrowEnabled;
    privacyPrefs.set({ ...privacyPrefs(), deArrowEnabled: next });
    showToast(next ? "DeArrow enabled." : "DeArrow disabled.");
  }

  function toggleWatchHistoryPaused(): void {
    const next = !privacyPrefs().watchHistoryPaused;
    privacyPrefs.set({ ...privacyPrefs(), watchHistoryPaused: next });
    showToast(next ? "Watch history paused." : "Watch history resumed.");
  }

  function toggleLocalOnlyHistoryMode(): void {
    const next = !privacyPrefs().localOnlyHistoryMode;
    privacyPrefs.set({ ...privacyPrefs(), localOnlyHistoryMode: next });
    showToast(next ? "Local-only history enabled." : "Local-only history disabled.");
  }

  function toggleRyd(): void {
    const next = !extendedPrefsState().playback.rydEnabled;
    void prefsController.update("playback", { rydEnabled: next });
    showToast(next ? "Return YouTube Dislike enabled." : "Return YouTube Dislike disabled.");
  }

  function setSleepTimer(option: SleepTimerOption): void {
    clearSleepTimerInterval();
    if (option === "off") {
      sleepTimerOption.set("off");
      sleepTimerRemainingMs.set(null);
      showToast("Sleep timer turned off.");
      return;
    }
    if (option === "end_of_track") {
      sleepTimerOption.set("end_of_track");
      sleepTimerRemainingMs.set(null);
      showToast("Playback will stop at end of track.");
      return;
    }
    const minutes = SLEEP_TIMER_MINUTES[option];
    if (!minutes) {
      resetSleepTimer();
      return;
    }
    const durationMs = minutes * 60 * 1000;
    sleepTimerEndsAtMs = Date.now() + durationMs;
    sleepTimerOption.set(option);
    sleepTimerRemainingMs.set(durationMs);
    sleepTimerInterval = setInterval(() => {
      if (disposed || sleepTimerEndsAtMs === null) {
        clearSleepTimerInterval();
        return;
      }
      const remaining = sleepTimerEndsAtMs - Date.now();
      if (remaining <= 0) {
        resetSleepTimer();
        if (runtime.playback.getSnapshot().status === "playing") {
          void runtime.playback.togglePlayPause();
        }
        showToast("Sleep timer ended playback.");
        return;
      }
      sleepTimerRemainingMs.set(remaining);
    }, 1000);
    showToast(`Sleep timer set for ${option}.`);
  }

  function collectRadioCandidates(seed: Track | null): Track[] {
    const seen = new Set<string>();
    if (seed?.videoId) seen.add(seed.videoId);
    const out: Track[] = [];
    const pushTrack = (track: Track | undefined | null): void => {
      if (!track || typeof track.videoId !== "string") return;
      const id = track.videoId.trim();
      if (!id || seen.has(id)) return;
      seen.add(id);
      out.push(track);
    };
    for (const section of homeSections()) {
      if (section.kind !== "tracks") continue;
      for (const item of section.items) {
        if ("videoId" in item) pushTrack(item);
      }
    }
    const results = searchResults();
    if (results) {
      for (const track of results.songs) pushTrack(track);
    }
    for (const track of likes()) pushTrack(track);
    for (const entry of playback().queue) pushTrack(entry.track);
    return out;
  }

  function startTrackRadio(seed?: Track): void {
    const activeSeed = seed ?? activeTrack();
    const candidates = collectRadioCandidates(activeSeed);
    const ranked = rankSmartRadioCandidates(candidates, history(), {
      exploration: extendedPrefsState().playback.smartRadioExploration,
      seedTrack: activeSeed,
      seed: activeSeed?.videoId ?? 0,
    });
    if (ranked.length === 0) {
      showToast("No tracks available for Smart Radio yet.");
      return;
    }
    const radioPlan = rankRadioCandidates(
      ranked.map((item) => item.track),
      {
        seedTrack: activeSeed,
        recentTracks: history().map((h) => h.track),
        limit: SMART_RADIO_QUEUE_LIMIT,
        seed: activeSeed?.videoId ?? 0,
      },
    );
    const slice =
      radioPlan.tracks.length > 0
        ? radioPlan.tracks
        : ranked.slice(0, SMART_RADIO_QUEUE_LIMIT).map((item) => item.track);
    for (const track of slice) runtime.playback.enqueueEnd(track);
    showToast(`Queued ${slice.length} Smart Radio tracks.`);
  }

  function retryPlayback(): void {
    const snap = runtime.playback.getSnapshot();
    runtime.playback.clearError();
    const entryId = snap.activeEntryId;
    if (entryId) {
      void runtime.playback.selectEntry(entryId);
      return;
    }
    const track = snap.activeEntry?.track ?? null;
    if (track) void runtime.playback.playNow(track);
  }

  function retryActiveTrack(): void {
    retryPlayback();
  }

  function playActiveOfflineFallback(): boolean {
    const ready = downloads().filter((d) => d.status === "completed");
    if (ready.length === 0) return false;
    const activeId = activeTrack()?.videoId;
    const target = (activeId ? ready.find((d) => d.videoId === activeId) : undefined) ?? ready[0];
    if (!target) return false;
    playTrack(
      target.track,
      ready.map((d) => d.track),
    );
    return true;
  }

  function nextFromError(): void {
    runtime.playback.clearError();
    void runtime.playback.next();
  }

  function undoRemove(): void {
    const token = runtime.playback.getSnapshot().lastUndo;
    if (token) runtime.playback.undoRemove(token);
  }

  const backController = createWave3BackController(
    () => ({
      overlayOpen:
        extendedOverlay() !== null ||
        nav().overlay === "queue" ||
        nav().overlay === "settings",
      nowPlayingOpen: nav().overlay === "now_playing",
      collectionDetailOpen: nav().active.route === "collection",
      activeTab: activeRoute(),
    }),
    {
      "overlay-sheet": () => {
        if (extendedOverlay() !== null) {
          extendedOverlay.set(null);
          return true;
        }
        return runtime.nav.closeTopLayer();
      },
      "now-playing-stage": () => runtime.nav.closeTopLayer(),
      "collection-detail": () => {
        if (extendedRoute() !== null) {
          clearExtendedRoute();
          return true;
        }
        return runtime.nav.back();
      },
      "secondary-tab": () => {
        if (extendedRoute() !== null) {
          clearExtendedRoute();
          return true;
        }
        if (!runtime.nav.back()) runtime.nav.replace({ route: "home" });
        return true;
      },
    },
  );

  function backOrHome(): void {
    const result = backController();
    if (!result.handled && extendedRoute() !== null) {
      clearExtendedRoute();
    }
  }

  function executePaletteAction(action: PaletteAction): void {
    extendedOverlay.set(null);
    switch (action.type) {
      case "navigate_home":
        navigate("home");
        return;
      case "navigate_explore":
        navigateExplore();
        return;
      case "navigate_search":
        if (action.query) handleSearchSubmit(action.query);
        else focusSearch();
        return;
      case "navigate_library":
        if (action.tab !== "podcasts") changeExtendedLibraryTab(action.tab);
        navigate("library");
        return;
      case "navigate_listen_together":
        navigateRooms();
        return;
      case "open_settings":
        openSettings(action.section as SettingsSectionId | undefined);
        return;
      case "open_now_playing":
        openNowPlaying();
        return;
      case "open_queue":
        toggleQueue();
        return;
      case "open_video":
        openVideo();
        return;
      case "open_radio":
        startTrackRadio();
        return;
      case "playback_toggle":
        void runtime.playback.togglePlayPause();
        return;
      case "playback_next":
        void runtime.playback.next();
        return;
      case "playback_prev":
        void runtime.playback.prev();
        return;
      case "playback_toggle_shuffle":
        runtime.playback.toggleShuffle();
        return;
      case "playback_cycle_repeat":
        runtime.playback.setRepeat(nextRepeat(runtime.playback.getSnapshot().repeat));
        return;
      case "playback_toggle_mute":
        void runtime.playback.toggleMute();
        return;
      case "toggle_media_mode":
        toggleMediaMode();
        return;
      case "play_track":
        playTrack({
          videoId: action.videoId,
          title: action.title,
          artist: action.artist ?? "Unknown artist",
          ...(action.artworkUrl ? { artworkUrl: action.artworkUrl } : {}),
        });
        return;
      case "open_playlist": {
        const pl = playlists().find((p) => p.id === action.id);
        if (pl) playPlaylist(pl);
        return;
      }
      case "set_theme":
        selectTheme(action.themeId);
        return;
      case "set_appearance":
        setAppearance(action.appearance);
        return;
      case "toggle_dynamic_background": {
        const next = !extendedPrefsState().appearance.animatedBackground;
        void prefsController.update("appearance", { animatedBackground: next });
        return;
      }
      case "toggle_frosted_glass": {
        const next = !extendedPrefsState().appearance.frostedGlass;
        void prefsController.update("appearance", { frostedGlass: next });
        return;
      }
      case "toggle_reduce_motion":
        toggleReduceMotion(!reduceMotionPref());
        return;
      case "set_eq_preset":
        void prefsController.update("equalizer", { preset: action.presetId as ExtendedPreferences["equalizer"]["preset"] });
        showToast(`EQ preset: ${action.label}`);
        return;
      case "account_open_switcher":
      case "account_sign_in":
        openAccount();
        return;
      case "account_refresh":
        void runAuth(() => runtime.auth.refresh(), "Couldn't refresh your session.");
        return;
      case "account_sign_out":
        void runAuth(() => runtime.auth.signOut(), "Couldn't sign out.");
        return;
      case "search_recent":
        handleSearchSubmit(action.query);
        return;
      case "set_sleep_timer":
        setSleepTimer(action.option);
        return;
      case "toggle_lyrics":
        if (nav().overlay === "now_playing" && nav().nowPlayingTab === "lyrics") {
          closeOverlay();
        } else {
          openNowPlaying("lyrics");
        }
        return;
      case "toggle_lyrics_script": {
        const currentMode = extendedPrefsState().lyrics.lyricsSecondaryMode;
        const nextMode = currentMode === "transliterate" ? "off" : "transliterate";
        void prefsController.update("lyrics", {
          lyricsSecondaryMode: nextMode,
          romanization: nextMode === "transliterate",
          translation: false,
        });
        showToast(nextMode === "transliterate" ? "Lyrics: Romanized script." : "Lyrics: Original script.");
        return;
      }
      case "copy_lyrics_quote": {
        const tr = activeTrack();
        const lyr = lyrics();
        if (!tr || !lyr || lyr.lines.length === 0) {
          showToast("No active lyric line to copy.");
          return;
        }
        const idx = activeLyricIndex(lyr, displayPositionMs());
        const activeLine = idx >= 0 ? lyr.lines[idx] : lyr.lines[0];
        const quote = activeLine ? lineText(activeLine).trim() : "";
        if (!quote) {
          showToast("No active lyric line to copy.");
          return;
        }
        const formatted = `"${quote}" — ${tr.title}`;
        const clip = (globalThis as { navigator?: { clipboard?: { writeText?: (text: string) => Promise<void> } } })
          .navigator?.clipboard;
        if (clip && typeof clip.writeText === "function") {
          void clip
            .writeText(formatted)
            .then(() => showToast("Copied lyric quote."))
            .catch(() => showToast("Lyric quote ready."));
        } else {
          showToast("Lyric quote ready.");
        }
        return;
      }
      case "open_listening_insights":
        changeExtendedLibraryTab("history");
        navigate("library");
        return;
      case "scan_local_folders":
        changeExtendedLibraryTab("songs");
        navigate("library");
        showToast("Local folder scan requires the desktop daemon.");
        return;
      case "import_playlist":
        changeExtendedLibraryTab("playlists");
        navigate("library");
        showToast("Open Library → Playlists to import M3U8 or JSON.");
        return;
      case "export_playlist": {
        const first = playlists()[0];
        if (!first) {
          showToast("No playlists available to export.");
          return;
        }
        showToast(`Ready to export "${first.name}" as ${action.format.toUpperCase()}.`);
        return;
      }
      case "switch_song_video":
        setMediaMode(action.mode);
        if (action.mode === "video" && activeTrack()) extendedRoute.set("video");
        else if (action.mode === "audio" && extendedRoute() === "video") clearExtendedRoute();
        return;
    }
  }

  const layoutMode = (): LayoutMode => {
    const width = windowSize().width;
    return width >= 1200 ? "expanded" : width >= 960 ? "rail" : "compact";
  };
  const activeRoute = (): ExtendedRouteId => extendedRoute() ?? nav().active.route;
  const resolvedTheme = (): ResolvedTheme => {
    const pref = themePref();
    const dark = pref === "studio_dark" ? true : pref === "paper_light" ? false : colorScheme() !== "light";
    const opaqueFallback = !extendedPrefsState().appearance.frostedGlass;
    const catalogId = activeCatalogThemeId();
    if (catalogId) {
      const catalogTheme = getCatalogThemeById(catalogId);
      if (catalogTheme) {
        return catalogThemeToResolvedTheme(catalogTheme, {
          appearanceMode: catalogTheme.polarity,
          systemPolarity: dark ? "dark" : "light",
          customizer: catalogTheme.preset,
          artworkPaletteId: null,
          preferredRenderTier: "TierA:KawarpMesh",
          opaqueFallback,
          reducedMotion: reduceMotionPref(),
        });
      }
    }
    const chosen = activeThemeId();
    const themeId: ThemeId = chosen === "studio" || chosen === "paper" ? (dark ? "studio" : "paper") : chosen;
    return buildResolvedTheme(themeId, dark ? "dark" : "light", null, opaqueFallback, reduceMotionPref());
  };
  const allowAmbient = (): boolean => {
    const t = resolvedTheme();
    return !t.reducedMotion && extendedPrefsState().appearance.animatedBackground;
  };
  const activeTrack = (): Track | null => playback().activeEntry?.track ?? null;
  const displayPositionMs = (): number => {
    const p = progress();
    return p.scrubbing && p.previewMs !== null ? p.previewMs : p.positionMs;
  };
  const displayDurationMs = (): number => {
    const p = progress();
    return p.durationMs > 0 ? p.durationMs : trackDurationMs(activeTrack());
  };
  const accountLabel = (): string => {
    const a = authStatus();
    if (!a || a.mode !== "authenticated" || a.health !== "ok") return "Sign in";
    return a.activeChannel?.name || "Account";
  };
  const accountActive = (): boolean => {
    const a = authStatus();
    return a !== null && a.mode === "authenticated" && a.health === "ok";
  };
  const accountStatus = (): "guest" | "signed_in" | "expired" => {
    const a = authStatus();
    if (!a || a.mode !== "authenticated") return "guest";
    if (a.health === "expired") return "expired";
    return "signed_in";
  };
  const accountSnapshot = (): AccountSnapshot => deriveAccountSnapshot(authStatus(), authLoading(), authError());
  const appearance = (): AppearanceChoice => {
    const pref = themePref();
    return pref === "paper_light" ? "light" : pref === "studio_dark" ? "dark" : "system";
  };
  const albums = (): LibraryAlbum[] => {
    const map = new Map<string, { title: string; artist: string; artworkUrl?: string; tracks: Track[] }>();
    for (const track of likes()) {
      const album = (track.album ?? "").trim();
      if (!album) continue;
      const artist = (track.artist ?? "").trim() || "Unknown artist";
      const key = album + "::" + artist;
      let entry = map.get(key);
      if (!entry) {
        entry = {
          title: album,
          artist,
          ...(track.artworkUrl ? { artworkUrl: track.artworkUrl } : {}),
          tracks: [],
        };
        map.set(key, entry);
      }
      entry.tracks.push(track);
    }
    return Array.from(map.entries()).map(([key, value]) => ({
      key,
      title: value.title,
      artist: value.artist,
      ...(value.artworkUrl ? { artworkUrl: value.artworkUrl } : {}),
      tracks: value.tracks,
    }));
  };
  const artists = (): LibraryArtist[] => deriveArtists(likes());
  const currentVideo = (): VideoMetadata | null =>
    buildTrackVideoMetadata(
      activeTrack(),
      likes().map((tr) => tr.videoId),
    );
  const videoStreamStatus = (): VideoStreamStatus =>
    activeTrack() ? "unavailable" : "idle";
  const relatedVideos = (): RelatedVideoItem[] => {
    const currentId = activeTrack()?.videoId;
    const seen = new Set<string>();
    const out: RelatedVideoItem[] = [];
    for (const entry of playback().queue) {
      const tr = entry.track;
      if (tr.videoId === currentId || seen.has(tr.videoId)) continue;
      seen.add(tr.videoId);
      out.push({
        videoId: tr.videoId,
        title: tr.title,
        artist: tr.artist,
        ...(tr.artworkUrl ? { artworkUrl: tr.artworkUrl } : {}),
        ...(trackDurationMs(tr) > 0 ? { durationMs: trackDurationMs(tr) } : {}),
      });
      if (out.length >= 16) break;
    }
    return out;
  };
  const paletteItems = (): PaletteItem[] => {
    const pb = playback();
    const prefs = extendedPrefsState();
    const repeatLabel = pb.repeat === "one" ? "One" : pb.repeat === "all" ? "All" : "Off";
    return buildPaletteItems({
      currentThemeId: activeThemeId(),
      currentAppearance: appearance(),
      dynamicBackgroundEnabled: prefs.appearance.animatedBackground,
      frostedGlassEnabled: prefs.appearance.frostedGlass,
      reduceMotion: reduceMotionPref(),
      currentEqPresetId: prefs.equalizer.preset,
      isAuthenticated: accountActive(),
      activeAccountName: accountActive() ? accountLabel() : undefined,
      hasActiveTrack: activeTrack() !== null,
      isPlaying: pb.status === "playing",
      isMuted: pb.muted,
      isShuffleOn: pb.shuffle,
      repeatLabel,
      mediaMode: mediaMode(),
      themes: ALL_THEMES.map((def) => ({ id: def.id, name: def.name })),
      eqPresets: EQ_PRESET_OPTIONS.map((eq) => ({ id: eq.value, label: eq.label })),
      recentSearches: recentSearches(),
      playlists: playlists().slice(0, 10).map((pl) => ({
        id: pl.id,
        name: pl.name,
        trackCount: pl.tracks.length,
      })),
      sleepTimerOption: sleepTimerOption(),
      sleepTimerRemainingMs: sleepTimerRemainingMs(),
      exportPlaylistName: playlists()[0]?.name,
      lyricsScriptRomanized: prefs.lyrics.lyricsSecondaryMode === "transliterate",
    });
  };
  const rydEnabled = (): boolean => extendedPrefsState().playback.rydEnabled;
  const subscriptionsGroups = (): readonly SubscriptionGroup[] => subscriptionGroupsState();
  const subscriptionsItems = (): readonly GroupSubscriptionFeedItem[] => {
    const seenIds = subscriptionsSeenIds();
    const mapped = subscriptionFeed().map((item) => mapBridgeFeedItem(item, seenIds));
    const activeGroup = subscriptionsActiveGroupId();
    if (!activeGroup) return mapped;
    const group = subscriptionGroupsState().find((g) => g.id === activeGroup);
    if (!group) return [];
    const allowed = new Set(group.channelIds.map((id) => id.toLowerCase()));
    return mapped.filter((item) => allowed.has(item.channelId.toLowerCase()));
  };
  const subscriptionsUnreadCounts = (): Readonly<Record<string, number>> => {
    const seenIds = subscriptionsSeenIds();
    const items = subscriptionFeed();
    const counts: Record<string, number> = {
      all: items.reduce((acc, item) => (seenIds.has(item.videoId) ? acc : acc + 1), 0),
    };
    for (const group of subscriptionGroupsState()) {
      const allowed = new Set(group.channelIds.map((id) => id.toLowerCase()));
      counts[group.id] = items.reduce(
        (acc, item) =>
          item.channelId && allowed.has(item.channelId.toLowerCase()) && !seenIds.has(item.videoId)
            ? acc + 1
            : acc,
        0,
      );
    }
    return counts;
  };
  const subscriptionsUnseenCount = (): number => subscriptionsUnreadCounts().all ?? 0;
  const channelHeader = (): ChannelHeaderInfo | null =>
    mapChannelHeader(channelBrowse(), subscriptionChannels());
  const channelActiveTab = (): ChannelTabId => channelBrowse()?.tab ?? "videos";
  const channelItems = (): readonly GroupSubscriptionFeedItem[] =>
    mapChannelTabItems(channelBrowse(), subscriptionsSeenIds());
  const shortsItems = (): readonly ShortsItem[] => {
    const likedIds = new Set(likes().map((track) => track.videoId));
    return mapBridgeFeedToShorts(subscriptionFeed(), likedIds);
  };
  const shortsLoading = (): boolean => subscriptionsLoading();
  const shellKey = (): string =>
    layoutMode() +
    ":" +
    themePref() +
    ":" +
    activeThemeId() +
    ":" +
    (activeCatalogThemeId() ?? "") +
    ":" +
    colorScheme() +
    ":" +
    String(reduceMotionPref()) +
    ":" +
    String(extendedPrefsState().appearance.frostedGlass);

  async function start(): Promise<void> {
    void checkBridge();
    try {
      await runtime.hydrate();
    } catch {
      // Keep local state usable when hydration fails.
    }
    if (disposed) return;
    const settings = runtime.prefs.getSettings();
    themePref.set(settings.theme === "paper_light" ? "paper_light" : "studio_dark");
    reduceMotionPref.set(settings.reduceMotion);
    const restoredTrack = runtime.playback.getSnapshot().activeEntry?.track ?? null;
    if (restoredTrack && lyricsTrackId !== restoredTrack.videoId) void loadLyrics(restoredTrack);
    void loadArtworkSeeds(restoredTrack?.artworkUrl);
    bridgeTimer = setInterval(() => void checkBridge(), 20000);
    let pollingProgress = false;
    progressTimer = setInterval(() => {
      if (disposed || pollingProgress) return;
      const snap = runtime.playback.getSnapshot();
      if (snap.status !== "playing" && snap.status !== "buffering") return;
      pollingProgress = true;
      void runtime.media
        .status()
        .then((st) => {
          if (disposed || !st) return;
          const pos =
            typeof st.positionMs === "number" && Number.isFinite(st.positionMs) && st.positionMs >= 0
              ? Math.round(st.positionMs)
              : undefined;
          const dur =
            typeof st.durationMs === "number" && Number.isFinite(st.durationMs) && st.durationMs > 0
              ? Math.round(st.durationMs)
              : undefined;
          if (pos !== undefined || dur !== undefined) {
            runtime.progressBus.publishPoll(pos, dur);
          }
          if (st.ended === true && snap.activeEntry !== null) {
            void runtime.playback.next();
          }
        })
        .catch(() => {
          // Ignore transient poll errors.
        })
        .finally(() => {
          pollingProgress = false;
        });
    }, 400);
    await Promise.allSettled([loadAuth(), loadHome(false), loadLibrary()]);
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    if (progressTimer !== null) {
      clearInterval(progressTimer);
      progressTimer = null;
    }
    if (bridgeTimer !== null) {
      clearInterval(bridgeTimer);
      bridgeTimer = null;
    }
    if (searchTimer !== null) {
      clearTimeout(searchTimer);
      searchTimer = null;
    }
    if (suggestionsTimer !== null) {
      clearTimeout(suggestionsTimer);
      suggestionsTimer = null;
    }
    if (toastTimer !== null) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    clearSleepTimerInterval();
    mediaSession.clear();
    mediaSession.dispose();
    homeAbort?.abort();
    homeAbort = null;
    searchAbort?.abort();
    searchAbort = null;
    suggestionsAbort?.abort();
    suggestionsAbort = null;
    collAbort?.abort();
    collAbort = null;
    lyricsAbort?.abort();
    lyricsAbort = null;
    unsubNav();
    unsubPlayback();
    unsubProgress();
    unsubRooms();
    unsubPrefs();
    prefsController.dispose();
    runtime.dispose();
  }

  return {
    nav,
    playback,
    progress,
    searchInput,
    focusSearchTick,
    searchResults,
    searchSuggestions,
    searchLoading,
    searchError,
    artworkSeeds,
    homeSections,
    homeLoading,
    homeRefreshing,
    homeError,
    collectionDetail,
    collectionLoading,
    collectionError,
    likes,
    playlists,
    history,
    downloads,
    extendedLibraryTab,
    libraryLoading,
    libraryError,
    authStatus,
    authLoading,
    authError,
    deviceCodeState,
    bridgeOnline,
    lyrics,
    lyricsLoading,
    lyricsError,
    toast,
    extendedOverlay,
    settingsSection,
    extendedPrefsState,
    prefsController,
    activeThemeId,
    activeCatalogThemeId,
    onboardingOpen,
    insightsOpen,
    paletteQuery,
    recentSearches,
    roomSnapshot,
    mediaMode,
    videoPrefs,
    outputDevicesState,
    miniPlayerOpen,
    sleepTimerOption,
    sleepTimerRemainingMs,
    rydStats,
    sponsorBlockSegments,
    activeChannelId,
    subscriptionFeed,
    subscriptionChannels,
    subscriptionsLoading,
    subscriptionsError,
    subscriptionsSource,
    subscriptionsActiveGroupId,
    subscriptionsItems,
    subscriptionsGroups,
    subscriptionsUnreadCounts,
    subscriptionsUnseenCount,
    channelBrowse,
    channelLoading,
    channelError,
    channelHeader,
    channelActiveTab,
    channelItems,
    shortsItems,
    shortsLoading,
    downloadsQuota,
    privacyPrefs,
    isDesktop: isDesktopAvailable,
    titleBarHeight: () => (isDesktopAvailable ? titleBar().height : 0),
    layoutMode,
    activeRoute,
    resolvedTheme,
    allowAmbient,
    activeTrack,
    displayPositionMs,
    displayDurationMs,
    accountLabel,
    accountActive,
    accountStatus,
    accountSnapshot,
    appearance,
    albums,
    artists,
    currentVideo,
    videoStreamStatus,
    relatedVideos,
    paletteItems,
    rydEnabled,
    shellKey,
    start,
    dispose,
    focusSearch,
    handleQueryChange,
    handleSearchSubmit,
    clearSearch,
    searchMood,
    navigate,
    navigateExplore,
    navigateRooms,
    navigateSubscriptions,
    openChannel,
    navigateShorts,
    navigateDownloads,
    navigateHistory,
    refreshPersonalizedFeeds,
    refreshSubscriptions,
    selectSubscriptionGroup,
    markAllSubscriptionsSeen,
    markSubscriptionItemSeen,
    openVideo,
    openSettings,
    openAccount,
    togglePalette,
    closePalette,
    setPaletteQuery: (query) => paletteQuery.set(query),
    executePaletteAction,
    toggleOutputDevices,
    selectAudioOutputDevice,
    toggleNetworkDeviceScan,
    toggleMiniPlayer,
    openNowPlaying,
    setNowPlayingTab: (tab) => runtime.nav.setNowPlayingTab(tab),
    toggleQueue,
    closeOverlay,
    reloadHome: () => void loadHome(homeSections().length > 0),
    retryCollection: () => {
      const ref = runtime.nav.getSnapshot().active.collection;
      if (ref) void loadCollection(ref);
    },
    retrySearch: () => void runSearch(searchInput()),
    reloadLibrary: () => void loadLibrary(),
    retryLyrics: () => {
      const track = activeTrack();
      if (track) void loadLyrics(track, true);
    },
    playTrack,
    playPlaylist,
    playAll,
    playNext,
    addToQueue,
    toggleLike,
    createPlaylist,
    deletePlaylist,
    renamePlaylist,
    removeFromPlaylist,
    clearHistory,
    downloadTrack,
    retryDownload,
    removeDownload,
    clearCompletedDownloads,
    changeExtendedLibraryTab,
    seekPreview,
    seekCommit,
    seekBy,
    setVolume,
    toggleMute: () => void runtime.playback.toggleMute(),
    toggleShuffle: () => runtime.playback.toggleShuffle(),
    cycleRepeat: () => runtime.playback.setRepeat(nextRepeat(runtime.playback.getSnapshot().repeat)),
    playPause: () => void runtime.playback.togglePlayPause(),
    prev: () => void runtime.playback.prev(),
    next: () => void runtime.playback.next(),
    selectEntry: (entryId) => void runtime.playback.selectEntry(entryId),
    moveEntry: (entryId, direction) => {
      runtime.playback.moveEntry(entryId, direction);
    },
    removeEntry: (entryId) => {
      runtime.playback.removeEntry(entryId);
    },
    undoRemove,
    retryPlayback,
    retryActiveTrack,
    playActiveOfflineFallback,
    nextFromError,
    setAppearance,
    selectTheme,
    selectCatalogTheme,
    dismissOnboarding,
    setInsightsOpen,
    updateExtendedPrefs,
    toggleReduceMotion,
    setMediaMode,
    toggleMediaMode,
    setVideoQuality,
    toggleVideoCaptions,
    toggleSponsorBlock,
    toggleDeArrow,
    toggleWatchHistoryPaused,
    toggleLocalOnlyHistoryMode,
    updatePrivacyPrefs,
    toggleRyd,
    startTrackRadio,
    setSleepTimer,
    setRoomDisplayName: (name) => roomStore.setDisplayName(name),
    startRoom: (hostName) => {
      const res = roomStore.createRoom(hostName, activeTrack());
      if (!res.ok) showToast(res.error);
    },
    joinRoom: (codeOrUrl, guestName) => {
      const res = roomStore.joinRoom(codeOrUrl, guestName);
      if (!res.ok) showToast(res.error);
    },
    leaveRoom: () => roomStore.leaveRoom(),
    toggleRoomCollaborative: (enabled) => {
      const res = roomStore.setCollaborativeControls(enabled);
      if (!res.ok) showToast(res.error);
    },
    copyRoomShareUrl: (shareUrl) => showToast(`Room link ready: ${shareUrl}`),
    removeRoomQueueItem: (entryId) => {
      const res = roomStore.removeTrackFromQueue(entryId);
      if (!res.ok) showToast(res.error);
    },
    clearRoomError: () => roomStore.clearError(),
    refreshAuth: () =>
      void runAuth(() => runtime.auth.refresh(), "Couldn't refresh your session. Sign in again."),
    importCookies: (cookie) =>
      void runAuth(
        () => runtime.auth.importCookies(cookie),
        "Couldn't sign in. Check the cookie header and try again.",
      ),
    importAccountCookies: (kind, payload) =>
      void runAuth(
        () => {
          const auth = runtime.auth as ExtendedAuthClient;
          return typeof auth.importCookiesWithKind === "function"
            ? auth.importCookiesWithKind(kind, payload)
            : runtime.auth.importCookies(payload);
        },
        "Couldn't sign in. Check the exported cookies and try again.",
      ),
    openBrowserSignIn: () =>
      showToast("Use the embedded sign-in tab, Cookie import, or Device Code."),
    captureBrowserSession: () =>
      void runAuth(() => runtime.auth.refresh(), "No verified browser session found in vault yet."),
    startDeviceCode: () => {
      const auth = runtime.auth as ExtendedAuthClient;
      if (typeof auth.startDeviceCode !== "function") {
        deviceCodeState.set({
          ...initialDeviceCodeState(),
          phase: "error",
          errorMessage: "Device code sign-in is unavailable in this build.",
        });
        return;
      }
      deviceCodeState.set({
        ...initialDeviceCodeState(),
        phase: "requesting",
      });
      void auth
        .startDeviceCode()
        .then((challenge) => {
          if (disposed) return;
          deviceCodeState.set({
            phase: "awaiting_user",
            deviceCode: challenge.deviceCode,
            userCode: challenge.userCode,
            verificationUrl: challenge.verificationUrl,
            expiresAtMs: challenge.expiresAtMs,
            intervalSec: challenge.intervalSec,
            errorMessage: null,
          });
        })
        .catch(() => {
          if (disposed) return;
          deviceCodeState.set({
            ...initialDeviceCodeState(),
            phase: "error",
            errorMessage: "Couldn't start device code sign-in. Try Cookie import instead.",
          });
        });
    },
    pollDeviceCode: () => {
      const auth = runtime.auth as ExtendedAuthClient;
      const cur = deviceCodeState();
      if (!cur.deviceCode || typeof auth.pollDeviceCode !== "function") {
        showToast("Start Device Code sign-in first.");
        return;
      }
      deviceCodeState.set({ ...cur, phase: "polling", errorMessage: null });
      void auth
        .pollDeviceCode(cur.deviceCode, cur.intervalSec)
        .then((res) => {
          if (disposed) return;
          if (res.status === "authorized") {
            deviceCodeState.set({ ...cur, phase: "authorized", errorMessage: null });
            authStatus.set(res.authStatus);
            void Promise.allSettled([
              loadHome(true),
              loadLibrary(),
              runtime.store.getHistory(),
            ]);
            showToast("Signed in via Device Code.");
          } else if (res.status === "pending" || res.status === "slow_down") {
            deviceCodeState.set({
              ...cur,
              phase: "awaiting_user",
              intervalSec: res.intervalSec,
              errorMessage: null,
            });
          } else if (res.status === "expired") {
            deviceCodeState.set({ ...cur, phase: "expired", errorMessage: res.error });
          } else if (res.status === "denied") {
            deviceCodeState.set({ ...cur, phase: "denied", errorMessage: res.error });
          } else {
            deviceCodeState.set({ ...cur, phase: "error", errorMessage: res.error });
          }
        })
        .catch(() => {
          if (disposed) return;
          deviceCodeState.set({
            ...cur,
            phase: "error",
            errorMessage: "Couldn't check authorization status. Try again.",
          });
        });
    },
    cancelDeviceCode: () => deviceCodeState.set(initialDeviceCodeState()),
    switchChannel: (channelId) =>
      void runAuth(() => runtime.auth.switchChannel(channelId), "Couldn't switch accounts."),
    signOut: () => void runAuth(() => runtime.auth.signOut(), "Couldn't sign out."),
    goBack: () => {
      if (extendedRoute() !== null) {
        clearExtendedRoute();
        return;
      }
      runtime.nav.back();
    },
    goForward: () => {
      clearExtendedRoute();
      runtime.nav.forward();
    },
    backOrHome,
    changeLibraryTab: (tab) => {
      extendedLibraryTab.set(tab);
      runtime.nav.patchActive({ libraryTab: tab });
    },
    openCollection: (ref) => {
      clearExtendedRoute();
      runtime.nav.push({ route: "collection", collection: ref });
    },
    notify: showToast,
  };
}

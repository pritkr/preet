/**
 * Preet — Flagship Native NSH 0.10.0 macOS AppKit Desktop App.
 *
 * YouTube Music Web App / Apple Music-grade desktop experience:
 * - GPU WGSL `<Shader>` Kawarp dynamic artwork-reactive ambient background (alive even paused)
 * - Rich blurred album artwork bleed (`<Image blurRadius={56} />`)
 * - Real macOS `NSVisualEffectView` translucent frosted glass with crisp specular hairlines
 * - Matte zero-blur `Paper` theme & opaque accessibility fallback (0.95 surface)
 * - Split `Now Playing` theater (54% Artwork & Transport Stage / 46% `Up Next` | `Lyrics` | `Related`)
 * - Persistent dockable right-side `Up Next` | `Lyrics` rail on Explore / Search / Library
 * - Live YouTube Music Explore (`FEmusic_home`), Search, Up Next Radio, and LRCLIB/YTM synced lyrics
 * - Live `0–200%` peak-limited playback via `tools/dev_media_bridge.ts` (`ffplay alimiter`)
 * - Zero raw hex literals: 100% semantic tokens from `src/themes.ts`
 */

import { Image, keymap, mount, openUrl, platform, Scroll, Shader, signal, Text, View } from "nsh";
import {
  currentWindow,
  isAvailable as isDesktopAvailable,
  titleBar,
} from "nsh/desktop";
import {
  ContextMenu,
  Input,
  MenuItem,
  MenuSeparator,
  ResizablePanel,
  ResizablePanelGroup,
  Slider,
  Switch,
  Tab,
  Tabs,
  Toast,
  ToastStack,
} from "nsh/base";
import { AeriCommandPalette } from "./src/native/AeriCommandPalette";
import { AccountView } from "./src/native/account/AccountView";
import {
  applyChannelSwitchFailure,
  applyChannelSwitchSuccess,
  applyImportFailure,
  applyImportSuccess,
  applySignOut,
  beginChannelSwitch,
  beginImportVerification,
  initialAccountSnapshot,
  type AccountSnapshot,
  type ImportErrorKind,
} from "./src/native/account/account_model";
import { YOUTUBE_MUSIC_SIGN_IN_URL } from "./src/native/account/BrowserSignInView";
import { ChannelSwitcher } from "./src/native/account/ChannelSwitcher";
import type { CookieImportErrorCode, CookieImportKind } from "./src/native/account/CookieImportView";
import { SignInSheet, type SignInSheetTab } from "./src/native/account/SignInSheet";
import {
  fetchCollectionDetail,
  inferCollectionKind,
  type CollectionDetail as ApiCollectionDetail,
} from "./src/api/browse";
import {
  CollectionDetailView,
  type CollectionDetail as ViewCollectionDetail,
  type CollectionTrack as ViewCollectionTrack,
} from "./src/native/browse/CollectionDetailView";
import { SearchView, type SearchFilter } from "./src/native/browse/SearchView";
import { TrackCard } from "./src/native/browse/TrackCard";
import {
  LibraryView,
  type LibraryPlaylistItem,
  type LibraryTab,
} from "./src/native/library/LibraryView";
import { LyricsPanel } from "./src/native/player/LyricsPanel";
import { NowPlayingStage } from "./src/native/player/NowPlayingStage";
import { QueuePanel } from "./src/native/player/QueuePanel";
import { VideoWatchView } from "./src/native/player/VideoWatchView";
import {
  fetchAuthStatus,
  importAuthCookies,
  refreshAuthSession,
  signOutAuth,
  switchAuthChannel,
} from "./src/runtime/auth_client";
import {
  createPlaylist,
  deletePlaylist,
  fetchHistory,
  fetchLikes,
  fetchPlaylistDetail,
  fetchPlaylists,
  fetchQueueState,
  fetchSettings,
  recordHistoryPlay,
  saveQueueState,
  saveSetting,
  toggleLikeTrack,
  type StoredTrack,
} from "./src/runtime/store_client";
import {
  SettingsView,
  type SettingsAuthMode,
  type SettingsImportStage,
  type SettingsUpdatePolicy,
} from "./src/native/settings/SettingsView";
import { BoostSafetyModal } from "./src/native/shell/BoostSafetyModal";
import { FloatingDock } from "./src/native/shell/FloatingDock";
import { SidebarNav } from "./src/native/shell/SidebarNav";
import { TopBar } from "./src/native/shell/TopBar";
import { ThemeGalleryView } from "./src/native/themes/ThemeGalleryView";
import {
  BG_MODE_OPTIONS,
  buildPreetCommandItems,
  type BgMode,
} from "./src/native/command_palette";
import {
  buildAmbientGradientCss,
  KAWARP_WGSL,
  parseColorToRgba,
} from "./src/kawarp_shader";
import {
  checkMediaBridge,
  fetchExploreYouTubeMusic,
  fetchStreamInfo,
  fetchUpNextQueue,
  getStatusLive,
  pauseLive,
  playStreamLive,
  resumeLive,
  searchYouTubeMusic,
  seekLive,
  setVolumeLive,
  type YtMusicExploreSection,
  type YtMusicTrack,
} from "./src/live_media";
import {
  authGatedMessage,
  fetchSyncedLyrics,
  isOneMibGateError,
  type LiveLyricsResult,
} from "./src/ytmusic_live";
import { PREET_LAYOUT_METRICS } from "./src/shared_tokens";
import {
  ARTWORK_PALETTES,
  buildResolvedTheme,
  configureGlassPlatform,
  formatTimeMs,
  glassProps,
} from "./src/native/materials/glass_policy";
import {
  NAV_ITEMS,
  type RepeatMode,
  type RightPanelTab,
  type RouteId,
} from "./src/model/player_model";

import {
  appendToastPure,
  computeSidebarTopPadding,
  computeTopBarHeight,
  dismissToastPure,
  type ToastItem,
} from "./src/native/shell/shell_helpers";
import {
  clampSeekTargetMs,
  formatBoostLabel,
  formatRepeatLabel,
  nextRepeatMode,
} from "./src/native/player/player_helpers";
import {
  CANONICAL_THEMES,
  COMMUNITY_THEMES,
  type AppearanceMode,
  type EditorialPaletteId,
  type ResolvedTheme,
  type ThemeId,
} from "./src/themes";

configureGlassPlatform(() => platform);

function lyricsSourceBadge(res: LiveLyricsResult): string {
  if (res.source === "lrclib") {
    return res.synced ? "Synced lyrics" : "Lyrics";
  }
  if (res.source === "ytmusic") {
    return "Lyrics";
  }
  return "";
}

function activeLiveLyricIndex(
  res: LiveLyricsResult,
  posMs: number,
  manualIdx: number,
): number {
  if (!res.synced) return manualIdx;
  const idx = res.lines.findIndex((line) => posMs >= line.startMs && posMs < line.endMs);
  return idx >= 0 ? idx : manualIdx;
}

function pickPaletteForId(id: string): EditorialPaletteId {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) | 0;
  }
  return ARTWORK_PALETTES[Math.abs(hash) % ARTWORK_PALETTES.length]!;
}

function toStoredTrack(track: YtMusicTrack): StoredTrack {
  return {
    videoId: track.videoId,
    title: track.title,
    artist: track.artist || "YouTube Music",
    ...(track.album ? { album: track.album } : {}),
    ...(track.thumbnailUrl ? { thumbnailUrl: track.thumbnailUrl } : {}),
    ...(track.durationMs > 0 ? { durationMs: track.durationMs } : {}),
  };
}

function fromStoredTrack(st: StoredTrack): YtMusicTrack {
  const durationMs = typeof st.durationMs === "number" && st.durationMs > 0 ? st.durationMs : 0;
  return {
    videoId: st.videoId,
    title: st.title,
    artist: st.artist,
    album: st.album ?? "",
    thumbnailUrl: st.thumbnailUrl ?? "",
    durationMs,
    durationText: durationMs > 0 ? formatTimeMs(durationMs) : "",
  };
}

function toCollectionViewModel(api: ApiCollectionDetail): ViewCollectionDetail {
  return {
    id: api.browseId,
    kind: api.kind,
    title: api.title,
    subtitle: api.subtitle || undefined,
    artistName: api.kind === "artist" ? api.title : undefined,
    artistId: api.artistBrowseId,
    year: api.year,
    trackCount: api.tracks.length,
    description: api.description,
    thumbnailUrl: api.thumbnailUrl || undefined,
    tracks: api.tracks.map((tr) => ({
      id: tr.videoId,
      videoId: tr.videoId,
      title: tr.title,
      artist: tr.artist,
      artistId: tr.artistBrowseId,
      album: tr.album,
      durationText: tr.durationText,
      durationMs: tr.durationMs,
      thumbnailUrl: tr.thumbnailUrl || undefined,
      trackNumber: tr.index + 1,
    })),
  };
}

function collectionTrackToYtTrack(
  tr: ViewCollectionTrack,
  detail: ViewCollectionDetail,
): YtMusicTrack | null {
  const videoId = (tr.videoId || tr.id || "").trim();
  if (!videoId) return null;
  const durationMs = typeof tr.durationMs === "number" && tr.durationMs > 0 ? tr.durationMs : 0;
  return {
    videoId,
    title: tr.title,
    artist: tr.artist || detail.artistName || "YouTube Music",
    album: tr.album || (detail.kind === "album" ? detail.title : ""),
    thumbnailUrl: tr.thumbnailUrl || detail.thumbnailUrl || "",
    durationMs,
    durationText: tr.durationText || (durationMs > 0 ? formatTimeMs(durationMs) : ""),
  };
}

function NativePreetApp() {
  if (isDesktopAvailable) {
    currentWindow().set({
      titleBar: {
        style: "hidden",
        height: 52,
        controls: "system",
      },
    });
  }
  const route = signal<RouteId>("home");
  const themeId = signal<ThemeId>("studio");
  const appearanceMode = signal<AppearanceMode>("dark");
  const opaqueFallback = signal(false);
  const reducedMotion = signal(false);
  const bgMode = signal<BgMode>("kawarp");
  const commandPaletteOpen = signal(false);
  const shaderFailed = signal(false);
  const artworkPalette = signal<EditorialPaletteId | null>(null);

  // Default right-side queue rail to OPEN so desktop immediately feels like YouTube Music Web App.
  const queueOpen = signal(true);
  const rightRailWidth = signal(340);
  const rightTab = signal<RightPanelTab>("up_next");
  const toasts = signal<ToastItem[]>([]);
  let nextToastId = 1;
  const pushToast = (message: string) => {
    const id = String(nextToastId++);
    toasts.update((prev) => appendToastPure(prev, id, message));
    setTimeout(() => {
      toasts.update((prev) => dismissToastPure(prev, id));
    }, 2600);
  };
  const dismissToast = (id: string) => {
    toasts.update((prev) => dismissToastPure(prev, id));
  };
  const shuffleEnabled = signal(false);
  const repeatMode = signal<RepeatMode>("off");

  const updateStaged = signal(false);
  const updateChannel = signal<"stable" | "nightly">("stable");
  const updatePolicy = signal<"auto" | "manual-only">("auto");
  const boostSafetyAck = signal(false);
  const safetyModalOpen = signal(false);
  const pendingBoostPct = signal(150);

  const bridgeBackend = signal<"mpv" | "ffplay" | "none">("none");
  const exploreSections = signal<YtMusicExploreSection[]>([]);
  const exploreLoading = signal(false);
  const exploreError = signal<string | null>(null);

  const searchQuery = signal("Kesariya");
  const searchFilter = signal<SearchFilter>("all");
  const searchResults = signal<YtMusicTrack[]>([]);
  const searchLoading = signal(false);
  const searchError = signal<string | null>(null);

  const queue = signal<YtMusicTrack[]>([]);
  const radioLoadedFor = signal<string | null>(null);
  const radioLoading = signal(false);
  const pinnedVersion = signal(0);
  const pinnedIds = new Set<string>();
  const activeTrack = signal<YtMusicTrack | null>(null);
  const playing = signal(false);
  const streamLoading = signal(false);
  const streamStatus = signal<string>("Ready to play");
  const volumePct = signal(100);
  const activeLine = signal(0);
  const liveLyrics = signal<LiveLyricsResult | null>(null);
  const lyricsLoading = signal(false);
  const positionMs = signal(0);
  const scrubbingMs = signal<number | null>(null);
  const displayPosMs = () => scrubbingMs() ?? positionMs();
  const likedIds = signal<string[]>([]);
  const likedTracks = signal<YtMusicTrack[]>([]);
  const historyTracks = signal<YtMusicTrack[]>([]);
  const playlists = signal<LibraryPlaylistItem[]>([]);
  const playlistsLoading = signal(false);
  const playlistsError = signal<string | null>(null);
  const newPlaylistName = signal("");
  const libraryTab = signal<LibraryTab>("likes");
  const collectionOpen = signal(false);
  const collectionDetail = signal<ViewCollectionDetail | null>(null);
  const collectionLoading = signal(false);
  const collectionError = signal<string | null>(null);
  const collectionBrowseId = signal<string | null>(null);
  const sponsorBlockEnabled = signal(true);
  const authMode = signal<SettingsAuthMode>("AnonymousOnly");
  const importStage = signal<SettingsImportStage>("idle");
  const settingsUpdatePolicy = signal<SettingsUpdatePolicy>("AutoStage");
  const deviceSwitchNotice = signal<string | null>(null);
  const accountSnapshot = signal<AccountSnapshot>(initialAccountSnapshot());
  const signInSheetOpen = signal(false);
  const signInSheetTab = signal<SignInSheetTab>("browser");
  const channelSwitcherOpen = signal(false);
  const signOutSheetOpen = signal(false);
  const browserOpened = signal(false);
  const oneMibGateActive = signal(false);
  const videoCaptionsEnabled = signal(true);
  const queueRev = signal(0);
  const savedQueueRev = signal(0);
  let lastSwitchChannelId: string | null = null;
  let playRequestSeq = 0;
  let searchReqSeq = 0;
  let lyricsReqSeq = 0;
  let collectionReqSeq = 0;
  let storeHydrating = true;
  let persistQueueTimer: ReturnType<typeof setTimeout> | null = null;
  let activeStreamInfo: Awaited<ReturnType<typeof fetchStreamInfo>> | null = null;
  let triedClients = new Set<string>();
  let hlsFallbackUsed = false;
  let recoveringStream = false;

  const theme = (): ResolvedTheme =>
    buildResolvedTheme(
      themeId(),
      appearanceMode(),
      artworkPalette(),
      opaqueFallback(),
      reducedMotion(),
    );

  const fetchLyricsForTrack = (track: YtMusicTrack) => {
    const reqId = ++lyricsReqSeq;
    liveLyrics.set(null);
    lyricsLoading.set(true);
    activeLine.set(0);
    void fetchSyncedLyrics({
      videoId: track.videoId,
      title: track.title,
      artist: track.artist,
      durationMs: track.durationMs,
      timeoutMs: 7000,
    })
      .then((res) => {
        if (reqId !== lyricsReqSeq) return;
        liveLyrics.set(res);
        lyricsLoading.set(false);
      })
      .catch(() => {
        if (reqId !== lyricsReqSeq) return;
        liveLyrics.set({ source: "none", synced: false, lines: [], plainText: "" });
        lyricsLoading.set(false);
      });
  };

  let radioReqSeq = 0;
  const persistQueueSoon = () => {
    if (storeHydrating) return;
    if (persistQueueTimer !== null) clearTimeout(persistQueueTimer);
    persistQueueTimer = setTimeout(() => {
      persistQueueTimer = null;
      const items = queue().map(toStoredTrack);
      const activeVideoId = activeTrack()?.videoId ?? null;
      const pos = Math.max(0, Math.round(positionMs()));
      void saveQueueState({ activeVideoId, positionMs: pos, items });
    }, 300);
  };

  const loadPersistedState = async () => {
    try {
      const [likes, history, savedQueue, settings] = await Promise.all([
        fetchLikes(),
        fetchHistory(24),
        fetchQueueState(),
        fetchSettings(),
      ]);
      likedIds.set(likes.map((tr) => tr.videoId));
      likedTracks.set(likes.map(fromStoredTrack));
      if (history.length > 0) {
        historyTracks.set(history.map(fromStoredTrack));
      }
      if (settings) {
        const savedTheme = settings.theme;
        if (
          typeof savedTheme === "string" &&
          [...CANONICAL_THEMES, ...COMMUNITY_THEMES].some((th) => th.id === savedTheme)
        ) {
          themeId.set(savedTheme as ThemeId);
        }
        const savedMode = settings.themeMode;
        if (savedMode === "dark" || savedMode === "light") {
          appearanceMode.set(savedMode);
        }
        const savedVol = settings.volume;
        if (typeof savedVol === "number" && Number.isFinite(savedVol)) {
          volumePct.set(Math.max(0, Math.min(200, Math.round(savedVol))));
        }
        const savedRepeat = settings.repeatMode;
        if (savedRepeat === "off" || savedRepeat === "all" || savedRepeat === "one") {
          repeatMode.set(savedRepeat);
        }
        if (typeof settings.shuffle === "boolean") {
          shuffleEnabled.set(settings.shuffle);
        }
        if (typeof settings.sponsorBlockEnabled === "boolean") {
          sponsorBlockEnabled.set(settings.sponsorBlockEnabled);
        }
      }
      if (savedQueue && savedQueue.items.length > 0 && queue().length === 0 && !activeTrack()) {
        const restoredTracks = savedQueue.items.map(fromStoredTrack);
        for (const tr of restoredTracks) pinnedIds.add(tr.videoId);
        pinnedVersion.update((n) => n + 1);
        queue.set(restoredTracks);
        const active =
          (savedQueue.activeVideoId
            ? restoredTracks.find((tr) => tr.videoId === savedQueue.activeVideoId)
            : undefined) ?? restoredTracks[0]!;
        activeTrack.set(active);
        positionMs.set(Math.max(0, Math.round(savedQueue.positionMs || 0)));
        artworkPalette.set(pickPaletteForId(active.videoId));
        streamStatus.set("Ready · click Play to resume");
        fetchLyricsForTrack(active);
      }
    } finally {
      storeHydrating = false;
    }
  };

  const navigate = (id: RouteId) => {
    if (collectionOpen()) {
      collectionReqSeq += 1;
      collectionOpen.set(false);
      collectionLoading.set(false);
    }
    if (id === "video_watch") {
      savedQueueRev.set(queueRev());
    }
    route.set(id);
  };

  const closeCollection = () => {
    collectionReqSeq += 1;
    collectionOpen.set(false);
    collectionLoading.set(false);
  };

  const openCollection = (browseId: string, fallbackTitle?: string) => {
    const trimmed = browseId.trim();
    if (!trimmed || !inferCollectionKind(trimmed)) {
      if (fallbackTitle) {
        searchQuery.set(fallbackTitle);
        navigate("search");
        void runSearch(fallbackTitle);
      }
      return;
    }
    const reqId = ++collectionReqSeq;
    collectionOpen.set(true);
    collectionBrowseId.set(trimmed);
    collectionDetail.set(null);
    collectionError.set(null);
    collectionLoading.set(true);
    void fetchCollectionDetail(trimmed)
      .then((apiDetail) => {
        if (reqId !== collectionReqSeq) return;
        collectionLoading.set(false);
        if (!apiDetail) {
          collectionError.set("We couldn't load this right now. Check your connection and try again.");
          return;
        }
        collectionDetail.set(toCollectionViewModel(apiDetail));
      })
      .catch(() => {
        if (reqId !== collectionReqSeq) return;
        collectionLoading.set(false);
        collectionError.set("We couldn't load this right now. Check your connection and try again.");
      });
  };

  const retryCollection = () => {
    const id = collectionBrowseId();
    if (id) openCollection(id);
  };

  const loadUpNextRadio = async (seed: YtMusicTrack) => {
    const reqId = ++radioReqSeq;
    radioLoadedFor.set(seed.videoId);
    radioLoading.set(true);
    try {
      const related = await fetchUpNextQueue(seed.videoId);
      if (reqId !== radioReqSeq || radioLoadedFor() !== seed.videoId) return;
      const current = queue();
      const pinned = current.filter(
        (t) => t.videoId !== seed.videoId && pinnedIds.has(t.videoId),
      );
      const seen = new Set<string>([seed.videoId, ...pinned.map((t) => t.videoId)]);
      const radioItems = related.filter((r) => {
        if (seen.has(r.videoId)) return false;
        seen.add(r.videoId);
        return true;
      });
      queue.set([seed, ...pinned, ...radioItems]);
      queueRev.update((n) => n + 1);
      persistQueueSoon();
    } catch {
      // Keep seeded queue intact if Up Next fails transiently.
    } finally {
      if (reqId === radioReqSeq && radioLoadedFor() === seed.videoId) {
        radioLoading.set(false);
      }
    }
  };

  /**
   * Seeds track metadata, artwork glow, Up Next radio, and synced lyrics WITHOUT
   * auto-playing audio so the player feels rich and alive immediately on boot.
   */
  const seedInitialTrack = (track: YtMusicTrack) => {
    if (activeTrack()) return;
    activeTrack.set(track);
    positionMs.set(0);
    artworkPalette.set(pickPaletteForId(track.videoId));
    pinnedIds.add(track.videoId);
    pinnedVersion.update((n) => n + 1);
    queue.set([track]);
    streamStatus.set("Ready · click Play to stream");
    fetchLyricsForTrack(track);
    void loadUpNextRadio(track);
  };

  const firstExploreTrack = (): YtMusicTrack | null => {
    for (const sec of exploreSections()) {
      for (const item of sec.items) {
        if (item.videoId) {
          return {
            videoId: item.videoId,
            title: item.title,
            artist: item.subtitle || "YouTube Music",
            album: sec.title,
            durationText: "",
            durationMs: 0,
            thumbnailUrl: item.thumbnailUrl,
          };
        }
      }
    }
    return null;
  };

  const loadExplore = async () => {
    exploreLoading.set(true);
    exploreError.set(null);
    try {
      const res = await fetchExploreYouTubeMusic();
      if (res.sections.length > 0) {
        exploreSections.set(res.sections);
        if (!activeTrack()) {
          const seed = firstExploreTrack();
          if (seed) seedInitialTrack(seed);
        }
      } else {
        exploreError.set("No Explore shelves returned right now. Try Search.");
      }
    } catch {
      exploreError.set("Couldn't reach YouTube Music right now. Check your connection and try again.");
    } finally {
      exploreLoading.set(false);
    }
  };

  const runSearch = async (q?: string) => {
    const query = (q ?? searchQuery()).trim();
    if (!query) return;
    const reqId = ++searchReqSeq;
    searchLoading.set(true);
    searchError.set(null);
    try {
      const tracks = await searchYouTubeMusic(query);
      if (reqId !== searchReqSeq) return;
      searchResults.set(tracks);
      if (tracks.length === 0) {
        searchError.set(`No results for "${query}"`);
      } else if (!activeTrack()) {
        seedInitialTrack(tracks[0]!);
      }
    } catch {
      if (reqId !== searchReqSeq) return;
      searchResults.set([]);
      searchError.set("Couldn't search YouTube Music right now. Try again.");
    } finally {
      if (reqId === searchReqSeq) {
        searchLoading.set(false);
      }
    }
  };

  const addToQueueEnd = (track: YtMusicTrack) => {
    pinnedIds.add(track.videoId);
    pinnedVersion.update((n) => n + 1);
    const current = queue();
    if (!current.some((t) => t.videoId === track.videoId)) {
      queue.set([...current, track]);
      queueRev.update((n) => n + 1);
      persistQueueSoon();
      pushToast(`Added "${track.title}" to queue`);
    } else {
      pushToast(`"${track.title}" is already queued`);
    }
  };

  const playNextInQueue = (track: YtMusicTrack) => {
    pinnedIds.add(track.videoId);
    pinnedVersion.update((n) => n + 1);
    const current = queue().filter((t) => t.videoId !== track.videoId);
    const curId = activeTrack()?.videoId;
    const curIdx = curId ? current.findIndex((t) => t.videoId === curId) : -1;
    const insertAt = curIdx >= 0 ? curIdx + 1 : 0;
    const next = [...current.slice(0, insertAt), track, ...current.slice(insertAt)];
    queue.set(next);
    queueRev.update((n) => n + 1);
    persistQueueSoon();
    pushToast(`Playing "${track.title}" next`);
  };

  const removeFromQueue = (videoId: string) => {
    const removed = queue().find((t) => t.videoId === videoId);
    pinnedIds.delete(videoId);
    pinnedVersion.update((n) => n + 1);
    queue.set(queue().filter((t) => t.videoId !== videoId));
    queueRev.update((n) => n + 1);
    persistQueueSoon();
    if (removed) pushToast(`Removed "${removed.title}"`);
  };

  const moveQueueItem = (index: number, delta: -1 | 1) => {
    const current = queue();
    const target = index + delta;
    if (index < 0 || index >= current.length || target < 0 || target >= current.length) return;
    const next = [...current];
    const tmp = next[index]!;
    next[index] = next[target]!;
    next[target] = tmp;
    queue.set(next);
    queueRev.update((n) => n + 1);
    persistQueueSoon();
  };

  const clearQueue = () => {
    pinnedIds.clear();
    pinnedVersion.update((n) => n + 1);
    radioLoadedFor.set(null);
    radioLoading.set(false);
    queue.set([]);
    queueRev.update((n) => n + 1);
    persistQueueSoon();
  };

  const cycleRepeat = () => {
    const next = nextRepeatMode(repeatMode());
    repeatMode.set(next);
    void saveSetting("repeatMode", next);
  };

  const relatedTracks = (): YtMusicTrack[] => {
    const curId = activeTrack()?.videoId;
    const out: YtMusicTrack[] = [];
    const seen = new Set<string>();
    if (curId) seen.add(curId);
    for (const sec of exploreSections()) {
      for (const item of sec.items) {
        if (!item.videoId || seen.has(item.videoId)) continue;
        seen.add(item.videoId);
        out.push({
          videoId: item.videoId,
          title: item.title,
          artist: item.subtitle || "YouTube Music",
          album: sec.title,
          durationText: "",
          durationMs: 0,
          thumbnailUrl: item.thumbnailUrl,
        });
        if (out.length >= 24) return out;
      }
    }
    for (const tr of searchResults()) {
      if (seen.has(tr.videoId)) continue;
      seen.add(tr.videoId);
      out.push(tr);
      if (out.length >= 24) return out;
    }
    return out;
  };

  const playTrack = async (track: YtMusicTrack, addToQueue = true) => {
    const reqId = ++playRequestSeq;
    togglePlaySeq += 1;
    activeTrack.set(track);
    positionMs.set(0);
    artworkPalette.set(pickPaletteForId(track.videoId));
    fetchLyricsForTrack(track);
    if (addToQueue) {
      pinnedIds.add(track.videoId);
      pinnedVersion.update((n) => n + 1);
      const existing = queue();
      const sameRadio =
        radioLoadedFor() === track.videoId &&
        existing.some((t) => t.videoId === track.videoId);
      if (!sameRadio) {
        const pinned = existing.filter(
          (t) => t.videoId !== track.videoId && pinnedIds.has(t.videoId),
        );
        queue.set([track, ...pinned]);
        queueRev.update((n) => n + 1);
        void loadUpNextRadio(track);
      }
    }
    activeStreamInfo = null;
    triedClients = new Set<string>();
    hlsFallbackUsed = false;
    recoveringStream = false;
    streamLoading.set(true);
    streamStatus.set(`Resolving "${track.title}"…`);
    const info = await fetchStreamInfo(track.videoId);
    if (reqId !== playRequestSeq) return;
    if (!info.ok || !(info.audioUrl || info.hlsManifestUrl)) {
      playing.set(false);
      streamLoading.set(false);
      streamStatus.set(info.error ?? "This track isn't available right now");
      return;
    }
    activeStreamInfo = info;
    if (info.clientName) triedClients.add(info.clientName);
    // Enrich duration metadata if the card came from Explore without a duration string.
    if (info.durationMs > 0 && track.durationMs === 0) {
      const enriched: YtMusicTrack = {
        ...track,
        durationMs: info.durationMs,
        durationText: formatTimeMs(info.durationMs),
        artist: track.artist || info.artist || "YouTube Music",
        thumbnailUrl: track.thumbnailUrl || info.thumbnailUrl,
      };
      if (activeTrack()?.videoId === track.videoId) {
        activeTrack.set(enriched);
      }
    }
    const bridge = await checkMediaBridge();
    if (reqId !== playRequestSeq) return;
    bridgeBackend.set(bridge.backend);
    if (!bridge.ok) {
      playing.set(false);
      streamLoading.set(false);
      streamStatus.set("Audio player offline");
      return;
    }
    const started = await playStreamLive(
      info.audioUrl,
      volumePct(),
      0,
      info.hlsManifestUrl,
      info.userAgent,
    );
    if (reqId !== playRequestSeq) return;
    streamLoading.set(false);
    if (!started.ok) {
      playing.set(false);
      streamStatus.set(started.error ?? "Playback failed");
      return;
    }
    playing.set(true);
    streamStatus.set("Playing");
    const stored = toStoredTrack(track);
    void recordHistoryPlay(stored);
    historyTracks.update((prev) => [track, ...prev.filter((t) => t.videoId !== track.videoId)].slice(0, 24));
    persistQueueSoon();
  };

  const playTrackList = (tracks: readonly YtMusicTrack[], startIndex: number) => {
    if (tracks.length === 0) return;
    const idx = Math.max(0, Math.min(tracks.length - 1, Math.floor(startIndex)));
    const ordered = [...tracks.slice(idx), ...tracks.slice(0, idx)];
    for (const tr of tracks) pinnedIds.add(tr.videoId);
    pinnedVersion.update((n) => n + 1);
    queue.set(ordered);
    queueRev.update((n) => n + 1);
    radioLoadedFor.set(null);
    void playTrack(ordered[0]!, true);
  };

  const playCollectionTracks = (detail: ViewCollectionDetail, startIndex: number) => {
    const tracks: YtMusicTrack[] = [];
    for (const tr of detail.tracks) {
      const mapped = collectionTrackToYtTrack(tr, detail);
      if (mapped) tracks.push(mapped);
    }
    playTrackList(tracks, startIndex);
  };

  const handleToggleLike = (track: YtMusicTrack) => {
    void toggleLikeTrack(toStoredTrack(track)).then((res) => {
      if (!res.ok) {
        pushToast("Couldn't update liked songs");
        return;
      }
      if (res.liked) {
        likedIds.update((prev) =>
          prev.includes(track.videoId) ? prev : [...prev, track.videoId],
        );
        likedTracks.update((prev) => [
          track,
          ...prev.filter((tr) => tr.videoId !== track.videoId),
        ]);
        pushToast(`Liked "${track.title}"`);
      } else {
        likedIds.update((prev) => prev.filter((id) => id !== track.videoId));
        likedTracks.update((prev) => prev.filter((tr) => tr.videoId !== track.videoId));
        pushToast(`Unliked "${track.title}"`);
      }
    });
  };

  const loadPlaylists = async () => {
    playlistsLoading.set(true);
    playlistsError.set(null);
    try {
      const list = await fetchPlaylists();
      playlists.set(
        list.map((pl) => ({
          id: pl.id,
          name: pl.name,
          trackCount: pl.trackCount,
          ownership: "local" as const,
          ...(pl.description ? { description: pl.description } : {}),
        })),
      );
    } catch {
      playlistsError.set("Couldn't load playlists right now.");
    } finally {
      playlistsLoading.set(false);
    }
  };

  const handleCreatePlaylist = (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    void createPlaylist(trimmed).then((summary) => {
      if (!summary) {
        pushToast("Couldn't create playlist");
        return;
      }
      const item: LibraryPlaylistItem = {
        id: summary.id,
        name: summary.name,
        trackCount: summary.trackCount,
        ownership: "local",
        ...(summary.description ? { description: summary.description } : {}),
      };
      playlists.update((prev) =>
        prev.some((pl) => pl.id === item.id) ? prev : [...prev, item],
      );
      newPlaylistName.set("");
      pushToast(`Created playlist "${summary.name}"`);
    });
  };

  const handleDeletePlaylist = (id: string) => {
    void deletePlaylist(id).then((ok) => {
      if (!ok) {
        pushToast("Couldn't delete playlist");
        return;
      }
      playlists.update((prev) => prev.filter((pl) => pl.id !== id));
      pushToast("Playlist deleted");
    });
  };

  const handleOpenPlaylist = (id: string, name: string) => {
    void fetchPlaylistDetail(id).then((detail) => {
      if (!detail) {
        pushToast(`Couldn't open "${name}"`);
        return;
      }
      const tracks = detail.tracks.map(fromStoredTrack);
      if (tracks.length === 0) {
        pushToast(`"${name}" has no tracks yet`);
        return;
      }
      playTrackList(tracks, 0);
      pushToast(`Playing "${name}"`);
    });
  };

  let togglePlaySeq = 0;
  const togglePlay = async () => {
    const cur = activeTrack();
    if (!cur) return;
    const seq = ++togglePlaySeq;
    const reqId = playRequestSeq;
    if (playing()) {
      // Optimistic immediate UI flip so pause feels instant.
      playing.set(false);
      streamStatus.set("Paused");
      const res = await pauseLive();
      if (seq !== togglePlaySeq || reqId !== playRequestSeq) return;
      if (!res.ok) {
        streamStatus.set(res.error ?? "Paused");
      }
    } else if (positionMs() > 0 && bridgeBackend() !== "none" && !streamLoading()) {
      // Optimistic immediate UI flip, then verify the bridge actually holds a live stream.
      playing.set(true);
      streamStatus.set("Playing");
      const res = await resumeLive();
      if (seq !== togglePlaySeq || reqId !== playRequestSeq) return;
      if (!res.ok) {
        // Bridge stream exited — re-resolve cleanly.
        playing.set(false);
        await playTrack(cur, false);
      }
    } else {
      // Fresh seeded track (not yet started) — resolve & play immediately.
      await playTrack(cur, false);
    }
  };

  const stepQueue = (delta: number) => {
    const q = queue();
    const cur = activeTrack();
    if (q.length === 0 || !cur) return;
    if (repeatMode() === "one" && delta > 0) {
      void playTrack(cur, false);
      return;
    }
    const idx = q.findIndex((t) => t.videoId === cur.videoId);
    if (shuffleEnabled() && q.length > 1) {
      let nextIdx = Math.floor(Math.random() * q.length);
      if (nextIdx === idx) nextIdx = (idx + 1 + q.length) % q.length;
      void playTrack(q[nextIdx]!, false);
      return;
    }
    const nextIdx =
      idx < 0
        ? delta >= 0
          ? 0
          : q.length - 1
        : (idx + delta + q.length) % q.length;
    void playTrack(q[nextIdx]!, false);
  };

  const seekByMs = (deltaMs: number) => {
    const cur = activeTrack();
    if (!cur) return;
    const maxMs = cur.durationMs > 0 ? cur.durationMs : positionMs() + Math.max(0, deltaMs);
    const target = Math.max(0, Math.min(maxMs, positionMs() + deltaMs));
    positionMs.set(target);
    if (playing()) {
      void seekLive(target);
    }
  };

  const commitSeek = (targetMs: number) => {
    const cur = activeTrack();
    const maxMs = cur?.durationMs || 0;
    const clamped = Math.max(0, Math.min(maxMs, Math.round(targetMs)));
    scrubbingMs.set(null);
    positionMs.set(clamped);
    if (playing()) {
      void seekLive(clamped);
    }
  };

  let volumeSendTimer: ReturnType<typeof setTimeout> | null = null;
  const applyVolume = (next: number) => {
    const clamped = Math.max(0, Math.min(200, Math.round(next)));
    if (clamped > 150 && volumePct() <= 150 && !boostSafetyAck()) {
      pendingBoostPct.set(clamped);
      safetyModalOpen.set(true);
      return;
    }
    volumePct.set(clamped);
    if (volumeSendTimer !== null) clearTimeout(volumeSendTimer);
    volumeSendTimer = setTimeout(() => {
      volumeSendTimer = null;
      void setVolumeLive(clamped);
      void saveSetting("volume", clamped);
    }, 120);
  };

  const mapImportErrorKind = (code?: string): ImportErrorKind => {
    if (code === "malformed") return "malformed";
    if (code === "expired") return "expired";
    if (code === "missing_cookies") return "missing_cookies";
    if (code === "offline") return "offline";
    if (code === "network") return "network";
    return "network";
  };

  const mapCookieImportErrorCode = (kind: ImportErrorKind): CookieImportErrorCode | null => {
    if (kind === "malformed") return "malformed_file";
    if (kind === "expired") return "expired_session";
    if (kind === "missing_cookies") return "missing_cookies";
    if (kind === "network" || kind === "offline") return "network_offline";
    return null;
  };

  const loadAuthStatus = async () => {
    const status = await fetchAuthStatus();
    if (!status) return;
    if (status.mode === "authenticated") {
      accountSnapshot.set(applyImportSuccess(accountSnapshot(), status));
      authMode.set("Authenticated");
    } else {
      accountSnapshot.set(applySignOut());
    }
  };

  const handleOpenBrowserSignIn = () => {
    browserOpened.set(true);
    void openUrl(YOUTUBE_MUSIC_SIGN_IN_URL).catch(() => {
      pushToast("Open music.youtube.com in your browser, then import cookies");
    });
  };

  const handleImportCookies = async (kind: CookieImportKind, payload: string) => {
    accountSnapshot.set(beginImportVerification(accountSnapshot()));
    const res = await importAuthCookies(kind, payload);
    if (res.ok) {
      accountSnapshot.set(applyImportSuccess(accountSnapshot(), res.status));
      authMode.set("Authenticated");
      oneMibGateActive.set(false);
      signInSheetOpen.set(false);
      pushToast(
        res.status.accountName
          ? `Signed in as ${res.status.accountName}`
          : "Signed in to YouTube Music",
      );
      const cur = activeTrack();
      if (cur && !playing() && positionMs() >= 20_000) {
        void playTrack(cur, false);
      }
    } else {
      accountSnapshot.set(
        applyImportFailure(accountSnapshot(), mapImportErrorKind(res.code), res.error),
      );
    }
  };

  const handleRefreshAuth = async () => {
    accountSnapshot.set(beginImportVerification(accountSnapshot()));
    const res = await refreshAuthSession();
    if (res.ok) {
      accountSnapshot.set(applyImportSuccess(accountSnapshot(), res.status));
      pushToast("Session verified");
    } else {
      accountSnapshot.set(
        applyImportFailure(accountSnapshot(), mapImportErrorKind(res.code), res.error),
      );
    }
  };

  const handleSwitchChannel = async (dataSyncId: string) => {
    lastSwitchChannelId = dataSyncId;
    accountSnapshot.set(beginChannelSwitch(accountSnapshot(), dataSyncId));
    const res = await switchAuthChannel(dataSyncId);
    if (res.ok) {
      accountSnapshot.set(applyChannelSwitchSuccess(accountSnapshot(), res.status));
      channelSwitcherOpen.set(false);
      pushToast(
        res.status.accountName
          ? `Switched to ${res.status.accountName}`
          : "Channel switched",
      );
    } else {
      accountSnapshot.set(applyChannelSwitchFailure(accountSnapshot(), res.error));
    }
  };

  const handleSignOut = async () => {
    const res = await signOutAuth();
    accountSnapshot.set(applySignOut());
    signOutSheetOpen.set(false);
    channelSwitcherOpen.set(false);
    authMode.set("AnonymousOnly");
    browserOpened.set(false);
    if (res.ok) {
      pushToast("Signed out");
    } else {
      pushToast("Signed out locally");
    }
  };

  // Boot live media check, auth status, persisted store, Explore feed, and initial search once.
  void (async () => {
    const bridge = await checkMediaBridge();
    bridgeBackend.set(bridge.backend);
    await loadPersistedState();
    await Promise.all([
      loadAuthStatus(),
      loadPlaylists(),
      loadExplore(),
      runSearch("Kesariya"),
    ]);
  })();

  // Lightweight 1s playback health & auto-advance loop (active only while playing).
  let statusPollInFlight = false;
  setInterval(() => {
    if (!playing() || statusPollInFlight) return;
    statusPollInFlight = true;
    void (async () => {
      try {
        const status = (await getStatusLive()) as
          | (Awaited<ReturnType<typeof getStatusLive>> & {
              lastError?: string | null;
              ended?: boolean;
            })
          | null;
        if (!status || !playing()) return;
        if (
          scrubbingMs() === null &&
          typeof status.positionMs === "number" &&
          Number.isFinite(status.positionMs)
        ) {
          positionMs.set(status.positionMs);
        }
        const curTrack = activeTrack();
        const isEarlyEnded = Boolean(
          status.ended &&
            curTrack &&
            curTrack.durationMs > 0 &&
            status.positionMs < curTrack.durationMs - 3000,
        );
        if ((status.lastError || isEarlyEnded) && curTrack && !recoveringStream) {
          recoveringStream = true;
          const resumeMs = Math.max(0, Math.round(status.positionMs || positionMs()));
          const reqId = playRequestSeq;
          const errText = status.lastError ?? "Playback interrupted";
          void (async () => {
            try {
              // 1. Try HLS manifest fallback if available and untried.
              if (activeStreamInfo?.hlsManifestUrl && !hlsFallbackUsed) {
                hlsFallbackUsed = true;
                streamStatus.set("Reconnecting…");
                const hlsRes = await playStreamLive(
                  "",
                  volumePct(),
                  resumeMs,
                  activeStreamInfo.hlsManifestUrl,
                  activeStreamInfo.userAgent,
                );
                if (reqId !== playRequestSeq) return;
                if (hlsRes.ok) {
                  playing.set(true);
                  streamStatus.set("Playing");
                  return;
                }
              }
              // 2. Try next anonymous InnerTube client, excluding already-tried clients.
              const alt = await fetchStreamInfo(curTrack.videoId, undefined, {
                excludeClients: Array.from(triedClients),
                preferHls: true,
              });
              if (reqId !== playRequestSeq) return;
              if (alt.ok && (alt.audioUrl || alt.hlsManifestUrl)) {
                activeStreamInfo = alt;
                if (alt.clientName) triedClients.add(alt.clientName);
                const altRes = await playStreamLive(
                  alt.audioUrl,
                  volumePct(),
                  resumeMs,
                  alt.hlsManifestUrl,
                  alt.userAgent,
                );
                if (reqId !== playRequestSeq) return;
                if (altRes.ok) {
                  playing.set(true);
                  streamStatus.set("Playback resumed");
                  return;
                }
              }
              // 3. All anonymous clients exhausted — surface honest, actionable message.
              playing.set(false);
              const isOneMibGate = isOneMibGateError(errText, resumeMs);
              const msg = isOneMibGate ? authGatedMessage() : errText;
              if (isOneMibGate) {
                oneMibGateActive.set(true);
              }
              streamStatus.set(msg);
              pushToast(isOneMibGate ? "Sign in to keep listening" : msg);
            } finally {
              if (reqId === playRequestSeq) {
                recoveringStream = false;
              }
            }
          })();
          return;
        }
        if (status.lastError) {
          playing.set(false);
          streamStatus.set(status.lastError);
          return;
        }
        if (status.ended) {
          const q = queue();
          const cur = activeTrack();
          if (repeatMode() === "one" && cur) {
            void playTrack(cur, false);
            return;
          }
          const idx = cur ? q.findIndex((t) => t.videoId === cur.videoId) : -1;
          playing.set(false);
          if (idx >= 0 && idx + 1 < q.length) {
            void playTrack(q[idx + 1]!, false);
          } else if (repeatMode() === "all" && q.length > 0) {
            void playTrack(q[0]!, false);
          } else {
            streamStatus.set("Finished");
          }
        }
      } finally {
        statusPollInFlight = false;
      }
    })();
  }, 1000);

  // Real keyboard shortcuts via NSH keymap.
  const runCommand = (id: string) => {
    commandPaletteOpen.set(false);
    if (id.startsWith("nav:")) {
      navigate(id.slice(4) as RouteId);
    } else if (id.startsWith("theme:")) {
      const nextTheme = id.slice(6) as ThemeId;
      themeId.set(nextTheme);
      pushToast(`Theme: ${nextTheme}`);
    } else if (id.startsWith("bg:")) {
      const nextBg = id.slice(3) as BgMode;
      bgMode.set(nextBg);
      const label = BG_MODE_OPTIONS.find((o) => o.id === nextBg)?.label ?? nextBg;
      pushToast(`Background: ${label}`);
    } else if (id === "mode:dark") {
      appearanceMode.set("dark");
    } else if (id === "mode:light") {
      appearanceMode.set("light");
    } else if (id === "toggle:reduced_motion") {
      reducedMotion.update((v) => !v);
    } else if (id === "toggle:opaque_fallback") {
      opaqueFallback.update((v) => !v);
    } else if (id === "playback:toggle") {
      void togglePlay();
    } else if (id === "playback:next") {
      stepQueue(1);
    } else if (id === "playback:prev") {
      stepQueue(-1);
    } else if (id === "playback:reset_volume") {
      applyVolume(100);
    } else if (id === "playback:clear_queue") {
      clearQueue();
    } else if (id === "playback:toggle_rail") {
      queueOpen.update((v) => !v);
    }
  };

  keymap.bind("mod+k", () => commandPaletteOpen.update((v) => !v));
  keymap.bind("space", () => void togglePlay(), { when: "notEditing" });
  keymap.bind("0", () => applyVolume(100), { when: "notEditing" });
  keymap.bind("up", () => applyVolume(volumePct() + 10), { when: "notEditing" });
  keymap.bind("down", () => applyVolume(volumePct() - 10), { when: "notEditing" });
  keymap.bind("l", () => navigate("lyrics"), { when: "notEditing" });
  keymap.bind("q", () => queueOpen.update((v) => !v), { when: "notEditing" });
  keymap.bind("1", () => themeId.set("studio"), { when: "notEditing" });
  keymap.bind("2", () => themeId.set("paper"), { when: "notEditing" });
  keymap.bind("3", () => themeId.set("nocturne"), { when: "notEditing" });
  keymap.bind("4", () => themeId.set("sleeve"), { when: "notEditing" });
  keymap.bind("5", () => themeId.set("blood"), { when: "notEditing" });

  // Reusable Queue / Lyrics / Related panel content builder (used in both Now Playing split & Side Rail).
  const renderRightPanelContent = (
    t: ResolvedTheme,
    allowAmbient: boolean,
    interactiveStates: Record<string, unknown>,
    includeRelatedTab: boolean,
  ) => {
    void pinnedVersion();
    const curTab = rightTab() === "related" && !includeRelatedTab ? "up_next" : rightTab();
    const allQueue = queue();
    const pinnedQueue: { track: YtMusicTrack; idx: number }[] = [];
    const radioQueue: { track: YtMusicTrack; idx: number }[] = [];
    allQueue.forEach((tr, idx) => {
      if (pinnedIds.has(tr.videoId)) {
        pinnedQueue.push({ track: tr, idx });
      } else {
        radioQueue.push({ track: tr, idx });
      }
    });

    const renderQueueRow = (tr: YtMusicTrack, idx: number) => {
      const isCurrent = activeTrack()?.videoId === tr.videoId;
      return (
        <ContextMenu
          popupStyle={{
            minWidth: 190,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: t.tokens.border,
            backgroundColor: t.tokens.elevated,
            paddingTop: 4,
            paddingBottom: 4,
          }}
          trigger={
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
                borderRadius: 12,
                padding: 6,
                borderWidth: isCurrent ? 1 : 0,
                borderColor: isCurrent ? parseColorToRgba(t.tokens.accent_vivid, 0.45) : undefined,
                backgroundColor: isCurrent
                  ? parseColorToRgba(t.tokens.accent_vivid, t.polarity === "dark" ? 0.20 : 0.14)
                  : undefined,
              }}
            >
              <View
                role="button"
            onPress={() => void playTrack(tr, false)}
            {...interactiveStates}
            style={{
              flex: 1,
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              borderRadius: 8,
              padding: 2,
            }}
          >
            {tr.thumbnailUrl ? (
              <Image
                src={tr.thumbnailUrl}
                style={{ width: 42, height: 42, borderRadius: 8, objectFit: "cover" }}
              />
            ) : (
              <View
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: 8,
                  backgroundColor: t.tokens.ambient_primary,
                }}
              />
            )}
            <View style={{ flex: 1, gap: 2 }}>
              <Text
                style={{
                  fontSize: 13,
                  fontWeight: isCurrent ? "700" : "600",
                  color: isCurrent ? t.tokens.accent_vivid : t.tokens.ink_active,
                  numberOfLines: 1,
                  textOverflow: "ellipsis",
                }}
              >
                {isCurrent ? `● ${tr.title}` : tr.title}
              </Text>
              <Text
                style={{
                  fontSize: 11,
                  color: t.tokens.ink_distant,
                  numberOfLines: 1,
                  textOverflow: "ellipsis",
                }}
              >
                {tr.artist}
              </Text>
            </View>
            {tr.durationText ? (
              <Text style={{ fontSize: 11, color: t.tokens.ink_distant }}>
                {tr.durationText}
              </Text>
            ) : null}
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
            <View
              role="button"
              onPress={() => moveQueueItem(idx, -1)}
              {...interactiveStates}
              style={{
                borderRadius: 6,
                paddingLeft: 5,
                paddingRight: 5,
                paddingTop: 3,
                paddingBottom: 3,
                opacity: idx === 0 ? 0.35 : 1,
              }}
            >
              <Text style={{ fontSize: 11, color: t.tokens.ink_middle }}>↑</Text>
            </View>
            <View
              role="button"
              onPress={() => moveQueueItem(idx, 1)}
              {...interactiveStates}
              style={{
                borderRadius: 6,
                paddingLeft: 5,
                paddingRight: 5,
                paddingTop: 3,
                paddingBottom: 3,
                opacity: idx === allQueue.length - 1 ? 0.35 : 1,
              }}
            >
              <Text style={{ fontSize: 11, color: t.tokens.ink_middle }}>↓</Text>
            </View>
            <View
              role="button"
              onPress={() => removeFromQueue(tr.videoId)}
              {...interactiveStates}
              style={{
                borderRadius: 6,
                paddingLeft: 5,
                paddingRight: 5,
                paddingTop: 3,
                paddingBottom: 3,
              }}
            >
              <Text style={{ fontSize: 13, color: t.tokens.ink_distant }}>×</Text>
            </View>
          </View>
            </View>
          }
        >
          <MenuItem
            onSelect={() => void playTrack(tr, false)}
            style={{ paddingLeft: 12, paddingRight: 12, paddingTop: 7, paddingBottom: 7 }}
          >
            <Text style={{ fontSize: 13, color: t.tokens.ink_active }}>Play Now</Text>
          </MenuItem>
          <MenuItem
            disabled={idx === 0}
            onSelect={() => moveQueueItem(idx, -1)}
            style={{ paddingLeft: 12, paddingRight: 12, paddingTop: 7, paddingBottom: 7 }}
          >
            <Text style={{ fontSize: 13, color: t.tokens.ink_active }}>Move Up</Text>
          </MenuItem>
          <MenuItem
            disabled={idx === allQueue.length - 1}
            onSelect={() => moveQueueItem(idx, 1)}
            style={{ paddingLeft: 12, paddingRight: 12, paddingTop: 7, paddingBottom: 7 }}
          >
            <Text style={{ fontSize: 13, color: t.tokens.ink_active }}>Move Down</Text>
          </MenuItem>
          <MenuItem
            onSelect={() => {
              rightTab.set("lyrics");
              navigate("lyrics");
            }}
            style={{ paddingLeft: 12, paddingRight: 12, paddingTop: 7, paddingBottom: 7 }}
          >
            <Text style={{ fontSize: 13, color: t.tokens.ink_active }}>Open Lyrics</Text>
          </MenuItem>
          <MenuSeparator style={{ height: 1, backgroundColor: t.tokens.border, marginTop: 4, marginBottom: 4 }} />
          <MenuItem
            destructive
            onSelect={() => removeFromQueue(tr.videoId)}
            style={{ paddingLeft: 12, paddingRight: 12, paddingTop: 7, paddingBottom: 7 }}
          >
            <Text style={{ fontSize: 13, color: t.tokens.destructive }}>Remove from Queue</Text>
          </MenuItem>
        </ContextMenu>
      );
    };

    const tabs: { id: RightPanelTab; label: string }[] = [
      { id: "up_next", label: `Up Next · ${allQueue.length}` },
      { id: "lyrics", label: "Lyrics" },
    ];
    if (includeRelatedTab) {
      tabs.push({ id: "related", label: "Related" });
    }

    return (
      <View style={{ flex: 1, gap: 12 }}>
        {/* Crisp Segmented Tab Header */}
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            borderBottomWidth: 1,
            borderBottomColor: t.tokens.border,
            paddingBottom: 8,
            gap: 6,
          }}
        >
          <Tabs
            orientation="horizontal"
            accessibilityLabel="Player panel tabs"
            indicatorStyle={{
              bottom: 0,
              height: 2,
              borderRadius: 2,
              backgroundColor: t.tokens.accent_vivid,
            }}
            style={{ flexDirection: "row", alignItems: "center", gap: 4 }}
          >
            {tabs.map((tab) => {
              const active = curTab === tab.id;
              return (
                <Tab
                  selected={active}
                  onPress={() => rightTab.set(tab.id)}
                  selectedStyle={{
                    backgroundColor: parseColorToRgba(t.tokens.accent_vivid, t.polarity === "dark" ? 0.22 : 0.14),
                  }}
                  style={{
                    borderRadius: 10,
                    paddingLeft: 10,
                    paddingRight: 10,
                    paddingTop: 6,
                    paddingBottom: 6,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: active ? "700" : "600",
                      color: active ? t.tokens.ink_active : t.tokens.ink_middle,
                    }}
                  >
                    {tab.label}
                  </Text>
                </Tab>
              );
            })}
          </Tabs>
          {curTab === "up_next" && allQueue.length > 0 ? (
            <View
              role="button"
              onPress={() => clearQueue()}
              {...interactiveStates}
              style={{
                borderRadius: 8,
                borderWidth: 1,
                borderColor: t.tokens.border,
                paddingLeft: 8,
                paddingRight: 8,
                paddingTop: 3,
                paddingBottom: 3,
              }}
            >
              <Text style={{ fontSize: 11, fontWeight: "600", color: t.tokens.ink_middle }}>
                Clear
              </Text>
            </View>
          ) : null}
        </View>

        {/* Tab Body */}
        {curTab === "up_next" ? (
          <Scroll style={{ flex: 1 }}>
            <View style={{ gap: 10, paddingBottom: 12 }}>
              {radioLoading() ? (
                <Text style={{ fontSize: 11, color: t.tokens.ink_distant }}>
                  Loading Autoplay Radio…
                </Text>
              ) : null}
              {allQueue.length === 0 && !radioLoading() ? (
                <Text style={{ fontSize: 12, color: t.tokens.ink_distant, paddingTop: 6 }}>
                  Play a song or tap + Queue to build Up Next.
                </Text>
              ) : null}
              {pinnedQueue.length > 0 ? (
                <View style={{ gap: 4 }}>
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: "700",
                      color: t.tokens.ink_distant,
                      paddingLeft: 6,
                    }}
                  >
                    Queue
                  </Text>
                  {pinnedQueue.map((entry) => renderQueueRow(entry.track, entry.idx))}
                </View>
              ) : null}
              {radioQueue.length > 0 ? (
                <View style={{ gap: 4, paddingTop: pinnedQueue.length > 0 ? 6 : 0 }}>
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: "700",
                      color: t.tokens.ink_distant,
                      paddingLeft: 6,
                    }}
                  >
                    Playing from Autoplay Radio
                  </Text>
                  {radioQueue.map((entry) => renderQueueRow(entry.track, entry.idx))}
                </View>
              ) : null}
            </View>
          </Scroll>
        ) : curTab === "lyrics" ? (
          <Scroll style={{ flex: 1 }}>
            <View style={{ gap: 14, paddingBottom: 20, paddingLeft: 4, paddingRight: 4 }}>
              {(() => {
                if (lyricsLoading()) {
                  return (
                    <Text style={{ fontSize: 14, fontWeight: "500", color: t.tokens.ink_distant }}>
                      Loading synced lyrics…
                    </Text>
                  );
                }
                const live = liveLyrics();
                if (activeTrack()) {
                  if (live && live.lines.length > 0) {
                    const curIdx = activeLiveLyricIndex(live, positionMs(), activeLine());
                    const badge = lyricsSourceBadge(live);
                    return (
                      <View style={{ gap: 14 }}>
                        {badge ? (
                          <View style={{ flexDirection: "row" }}>
                            <View
                              style={{
                                borderRadius: 10,
                                borderWidth: 1,
                                borderColor: t.tokens.border,
                                backgroundColor: parseColorToRgba(t.tokens.surface, allowAmbient ? 0.35 : 0.92),
                                paddingLeft: 10,
                                paddingRight: 10,
                                paddingTop: 4,
                                paddingBottom: 4,
                              }}
                            >
                              <Text style={{ fontSize: 11, fontWeight: "600", color: t.tokens.ink_near }}>
                                {badge}
                              </Text>
                            </View>
                          </View>
                        ) : null}
                        {live.lines.map((line, idx) => {
                          const isActive = idx === curIdx;
                          const isNear = curIdx >= 0 && Math.abs(idx - curIdx) === 1;
                          const color = isActive
                            ? t.tokens.ink_active
                            : isNear
                              ? t.tokens.ink_near
                              : t.tokens.ink_distant;
                          return (
                            <View
                              role="button"
                              onPress={() => {
                                activeLine.set(idx);
                                if (live.synced && line.startMs >= 0) {
                                  positionMs.set(line.startMs);
                                  if (playing()) void seekLive(line.startMs);
                                }
                              }}
                              {...interactiveStates}
                              style={{
                                flexDirection: "row",
                                flexWrap: "wrap",
                                gap: 6,
                                borderRadius: 10,
                                padding: 4,
                              }}
                            >
                              {line.words.map((word) => (
                                <Text
                                  style={{
                                    fontSize: isActive ? 22 : 18,
                                    lineHeight: isActive ? 34 : 28,
                                    fontWeight: isActive ? "700" : "600",
                                    color,
                                  }}
                                >
                                  {word}
                                </Text>
                              ))}
                            </View>
                          );
                        })}
                      </View>
                    );
                  }
                  return (
                    <Text style={{ fontSize: 14, fontWeight: "500", color: t.tokens.ink_distant }}>
                      No synced lyrics found for this track.
                    </Text>
                  );
                }
                return (
                  <Text style={{ fontSize: 14, fontWeight: "500", color: t.tokens.ink_distant }}>
                    Play a song to see lyrics.
                  </Text>
                );
              })()}
            </View>
          </Scroll>
        ) : (
          <Scroll style={{ flex: 1 }}>
            <View style={{ gap: 6, paddingBottom: 12 }}>
              {relatedTracks().map((tr) => (
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    borderRadius: 12,
                    padding: 6,
                  }}
                >
                  <View
                    role="button"
                    onPress={() => void playTrack(tr, true)}
                    {...interactiveStates}
                    style={{
                      flex: 1,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 10,
                      borderRadius: 8,
                      padding: 2,
                    }}
                  >
                    {tr.thumbnailUrl ? (
                      <Image
                        src={tr.thumbnailUrl}
                        style={{ width: 42, height: 42, borderRadius: 8, objectFit: "cover" }}
                      />
                    ) : (
                      <View
                        style={{
                          width: 42,
                          height: 42,
                          borderRadius: 8,
                          backgroundColor: t.tokens.ambient_primary,
                        }}
                      />
                    )}
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text
                        style={{
                          fontSize: 13,
                          fontWeight: "600",
                          color: t.tokens.ink_active,
                          numberOfLines: 1,
                          textOverflow: "ellipsis",
                        }}
                      >
                        {tr.title}
                      </Text>
                      <Text
                        style={{
                          fontSize: 11,
                          color: t.tokens.ink_distant,
                          numberOfLines: 1,
                          textOverflow: "ellipsis",
                        }}
                      >
                        {tr.artist}
                      </Text>
                    </View>
                  </View>
                  <View
                    role="button"
                    onPress={() => addToQueueEnd(tr)}
                    {...interactiveStates}
                    style={{
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: t.tokens.border,
                      backgroundColor: parseColorToRgba(t.tokens.surface, allowAmbient ? 0.36 : 0.9),
                      paddingLeft: 8,
                      paddingRight: 8,
                      paddingTop: 4,
                      paddingBottom: 4,
                    }}
                  >
                    <Text style={{ fontSize: 11, fontWeight: "600", color: t.tokens.ink_near }}>
                      + Queue
                    </Text>
                  </View>
                </View>
              ))}
            </View>
          </Scroll>
        )}
      </View>
    );
  };

  return (
    <View
      style={{
        flex: 1,
        position: "relative",
        overflow: "hidden",
        backgroundColor: theme().tokens.foundation,
      }}
    >
      {/* Layer 1 & 2: Full-bleed living Kawarp WGSL shader + blurred album artwork glow */}
      {() => {
        const t = theme();
        const allowAmbient = t.customizer.glass.enabled && !opaqueFallback();
        const gradCss = buildAmbientGradientCss(
          t.tokens.kawarp_seeds.top_left,
          t.tokens.kawarp_seeds.bottom_right,
          t.tokens.foundation,
        );
        const activeBgMode = bgMode();
        const showGradient = allowAmbient && activeBgMode !== "solid";
        const showKawarp = allowAmbient && activeBgMode === "kawarp" && !shaderFailed();
        const showCoverBleed =
          allowAmbient &&
          Boolean(activeTrack()?.thumbnailUrl) &&
          (activeBgMode === "kawarp" || activeBgMode === "cover_fullbleed");
        return (
          <View
            style={{
              pointerEvents: "none",
              position: "absolute",
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              backgroundColor: t.tokens.foundation,
              backgroundImage: showGradient ? gradCss : undefined,
            }}
          >
            {showKawarp ? (
              <Shader
                source={KAWARP_WGSL}
                paused={reducedMotion()}
                renderScale={0.5}
                onError={() => {
                  shaderFailed.set(true);
                  pushToast("Ambient shader unavailable — using gradient fallback");
                }}
                uniforms={{
                  c0: t.tokens.kawarp_seeds.top_left,
                  c1: t.tokens.kawarp_seeds.top_right,
                  c2: t.tokens.accent_vivid,
                  c3: t.tokens.kawarp_seeds.bottom_left,
                  foundation: t.tokens.foundation,
                  intensity: t.polarity === "dark" ? 0.95 : 0.58,
                  speed: playing() ? 1.45 : 0.85,
                  _pad: [0, 0],
                }}
                style={{
                  position: "absolute",
                  top: 0,
                  right: 0,
                  bottom: 0,
                  left: 0,
                  opacity: t.polarity === "dark" ? 0.98 : 0.88,
                }}
              />
            ) : null}

            {/* Layer 2: Blurred album artwork bleed behind frosted glass (kept light in kawarp mode so motion shines through) */}
            {showCoverBleed ? (
              <Image
                src={activeTrack()!.thumbnailUrl}
                blurRadius={activeBgMode === "cover_fullbleed" ? 42 : 64}
                style={{
                  position: "absolute",
                  top: -64,
                  right: -64,
                  bottom: -64,
                  left: -64,
                  opacity:
                    activeBgMode === "cover_fullbleed"
                      ? t.polarity === "dark"
                        ? 0.62
                        : 0.46
                      : t.polarity === "dark"
                        ? 0.16
                        : 0.12,
                  objectFit: "cover",
                }}
              />
            ) : null}
          </View>
        );
      }}

      {/* Layer 3: Main Shell */}
      {() => {
        const t = theme();
        const allowAmbient = t.customizer.glass.enabled && !opaqueFallback();
        const isDark = t.polarity === "dark";
        const curTrack = activeTrack();

        const interactiveStates = {
          hoverStyle: {
            backgroundColor: parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.14 : 0.10),
          },
          activeStyle: {
            opacity: 0.86,
          },
          focusVisibleStyle: {
            borderWidth: 1,
            borderColor: t.tokens.focus,
          },
        };
        const accentButtonStates = {
          hoverStyle: {
            opacity: 0.92,
          },
          activeStyle: {
            opacity: 0.82,
          },
          focusVisibleStyle: {
            borderWidth: 2,
            borderColor: t.tokens.focus,
          },
        };
        const titleBarMetrics = isDesktopAvailable ? titleBar() : { height: 0, left: 0, right: 0 };
        const topBarHeight = computeTopBarHeight(isDesktopAvailable, titleBarMetrics.height);
        const rightRailGlass = glassProps(t, "Queue", 0, {
          flex: 1,
          borderTopWidth: 0,
          borderRightWidth: 0,
          borderBottomWidth: 0,
          borderLeftWidth: 1,
          paddingTop: 76,
          paddingBottom: 108,
          paddingLeft: 16,
          paddingRight: 16,
        });
        const theaterPanelGlass = glassProps(t, "Queue", 20, {
          flex: 46,
          padding: 18,
          minHeight: 420,
        });

        const repeatLabel = formatRepeatLabel(repeatMode());
        const showSideRail = queueOpen() && route() !== "now_playing";

        return (
          <View style={{ flex: 1, flexDirection: "row" }}>
            {/* Sidebar */}
            <SidebarNav
              theme={t}
              activeRoute={route()}
              activeThemeId={themeId()}
              allowAmbient={allowAmbient}
              opaqueFallback={opaqueFallback()}
              isDesktop={isDesktopAvailable}
              titleBarHeight={titleBarMetrics.height}
              bridgeBackend={bridgeBackend()}
              interactiveStates={interactiveStates}
              onSelectRoute={(id) => navigate(id)}
              onSelectTheme={(id) => themeId.set(id)}
              onTogglePolarity={() =>
                appearanceMode.set(appearanceMode() === "dark" ? "light" : "dark")
              }
              onToggleOpaqueFallback={() => opaqueFallback.update((v) => !v)}
            />

            {/* Main Viewport (Resizable Content + Persistent Right Rail + Floating TopBar & Dock) */}
            <View style={{ flex: 1, position: "relative", overflow: "hidden" }}>
              <ResizablePanelGroup
                axis="horizontal"
                handleAccessibilityLabel="Resize queue panel"
                handleStyle={{
                  width: 1,
                  backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.14 : 0.10),
                }}
                handleThumbStyle={{
                  width: 3,
                  height: 36,
                  borderRadius: 999,
                  backgroundColor: t.tokens.accent_vivid,
                }}
                style={{ flex: 1, flexDirection: "row" }}
              >
                {/* Primary Content Area */}
                <ResizablePanel minSize={420} style={{ flex: 1, position: "relative", overflow: "hidden" }}>
                  {route() === "now_playing" ? (
                    /* Flagship YouTube Music Web App Split Now Playing Theater */
                    <View
                      style={{
                        flex: 1,
                        flexDirection: "row",
                        gap: 28,
                        paddingTop: 82,
                        paddingBottom: 108,
                        paddingLeft: 28,
                        paddingRight: 28,
                        alignItems: "stretch",
                      }}
                    >
                      {/* Left Column (54%): Artwork & Icon Transport Stage */}
                      <View
                        style={{
                          flex: 54,
                          alignItems: "center",
                          justifyContent: "center",
                          gap: 14,
                        }}
                      >
                        <NowPlayingStage
                          theme={t}
                          track={curTrack}
                          playing={playing()}
                          displayPosMs={displayPosMs()}
                          shuffleEnabled={shuffleEnabled()}
                          repeatMode={repeatMode()}
                          onScrubPreview={(ms) => scrubbingMs.set(ms)}
                          onCommitSeek={(ms) => commitSeek(ms)}
                          onSeekBy={(deltaMs) => seekByMs(deltaMs)}
                          onToggleShuffle={() => shuffleEnabled.update((v) => !v)}
                          onPrev={() => stepQueue(-1)}
                          onTogglePlay={() => void togglePlay()}
                          onNext={() => stepQueue(1)}
                          onCycleRepeat={() => cycleRepeat()}
                        />
                        <View
                          style={{
                            borderRadius: 14,
                            borderWidth: 1,
                            borderColor: t.tokens.border,
                            backgroundColor: parseColorToRgba(t.tokens.surface, allowAmbient ? 0.28 : 0.92),
                            paddingLeft: 12,
                            paddingRight: 12,
                            paddingTop: 6,
                            paddingBottom: 6,
                          }}
                        >
                          <Text style={{ fontSize: 11, fontWeight: "600", color: t.tokens.ink_middle }}>
                            {streamLoading() ? "Resolving stream…" : streamStatus()}
                          </Text>
                        </View>
                      </View>

                      {/* Right Column (46%): Always-Visible Segmented Up Next | Lyrics | Related Panel */}
                      <View {...theaterPanelGlass}>
                        {renderRightPanelContent(t, allowAmbient, interactiveStates, true)}
                      </View>
                    </View>
                  ) : (
                    /* Full-bleed Scrollable Content (Explore / Search / Lyrics / Library / Themes / Settings) */
                    <Scroll
                      style={{
                        position: "absolute",
                        top: 0,
                        right: 0,
                        bottom: 0,
                        left: 0,
                      }}
                    >
                      <View style={{ padding: 28, paddingTop: 84, paddingBottom: 114, gap: 22 }}>
                        {collectionOpen() ? (
                          <CollectionDetailView
                            theme={t}
                            allowAmbient={allowAmbient}
                            detail={collectionDetail()}
                            loading={collectionLoading()}
                            error={collectionError()}
                            activeTrackId={curTrack?.videoId ?? null}
                            onBack={closeCollection}
                            onOpenCollection={(id) => openCollection(id)}
                            onOpenArtist={(artistName, artistId) => {
                              if (artistId) {
                                openCollection(artistId, artistName);
                              } else if (artistName.trim()) {
                                searchQuery.set(artistName);
                                navigate("search");
                                void runSearch(artistName);
                              }
                            }}
                            onPlayAll={(detail) => playCollectionTracks(detail, 0)}
                            onShuffle={(detail) => {
                              if (detail.tracks.length === 0) return;
                              playCollectionTracks(
                                detail,
                                Math.floor(Math.random() * detail.tracks.length),
                              );
                            }}
                            onPlayTrack={(track, _index) => {
                              const detail = collectionDetail();
                              if (!detail) return;
                              const mapped = collectionTrackToYtTrack(track, detail);
                              if (mapped) void playTrack(mapped, true);
                            }}
                            onRetry={retryCollection}
                          />
                        ) : route() === "home" ? (
                          <View style={{ gap: 22 }}>
                            <View
                              style={{
                                borderRadius: 20,
                                borderWidth: 1,
                                borderColor: t.tokens.border,
                                backgroundColor: parseColorToRgba(t.tokens.surface, allowAmbient ? 0.26 : 0.96),
                                padding: 24,
                                gap: 10,
                              }}
                            >
                              <Text style={{ fontSize: 11, fontWeight: "700", color: t.tokens.accent_vivid }}>
                                YOUTUBE MUSIC
                              </Text>
                              <Text style={{ fontSize: 28, fontWeight: "700", color: t.tokens.ink_active }}>
                                Play anything, crisp & warm
                              </Text>
                              <Text style={{ fontSize: 14, color: t.tokens.ink_middle }}>
                                Discover music, playlists, and synced lyrics.
                              </Text>
                              <View style={{ flexDirection: "row", gap: 10, marginTop: 6 }}>
                                <View
                                  role="button"
                                  onPress={() => navigate("now_playing")}
                                  {...accentButtonStates}
                                  style={{
                                    borderRadius: 12,
                                    backgroundColor: t.tokens.accent_vivid,
                                    paddingLeft: 16,
                                    paddingRight: 16,
                                    paddingTop: 9,
                                    paddingBottom: 9,
                                  }}
                                >
                                  <Text style={{ fontSize: 13, fontWeight: "600", color: t.tokens.on_accent }}>
                                    Open Now Playing
                                  </Text>
                                </View>
                                <View
                                  role="button"
                                  onPress={() => navigate("search")}
                                  {...interactiveStates}
                                  style={{
                                    borderRadius: 12,
                                    borderWidth: 1,
                                    borderColor: t.tokens.border,
                                    backgroundColor: parseColorToRgba(t.tokens.surface, allowAmbient ? 0.34 : 0.92),
                                    paddingLeft: 16,
                                    paddingRight: 16,
                                    paddingTop: 9,
                                    paddingBottom: 9,
                                  }}
                                >
                                  <Text style={{ fontSize: 13, color: t.tokens.ink_active }}>
                                    Search music
                                  </Text>
                                </View>
                                <View
                                  role="button"
                                  onPress={() => void loadExplore()}
                                  {...interactiveStates}
                                  style={{
                                    borderRadius: 12,
                                    borderWidth: 1,
                                    borderColor: t.tokens.border,
                                    backgroundColor: parseColorToRgba(t.tokens.surface, allowAmbient ? 0.34 : 0.92),
                                    paddingLeft: 16,
                                    paddingRight: 16,
                                    paddingTop: 9,
                                    paddingBottom: 9,
                                  }}
                                >
                                  <Text style={{ fontSize: 13, color: t.tokens.ink_active }}>
                                    {exploreLoading() ? "Refreshing…" : "Refresh Explore"}
                                  </Text>
                                </View>
                              </View>
                            </View>

                            {exploreError() ? (
                              <Text style={{ color: t.tokens.destructive, fontSize: 13 }}>
                                {exploreError()}
                              </Text>
                            ) : null}

                            {exploreSections().map((sec) => (
                              <View style={{ gap: 12 }}>
                                <Text style={{ fontSize: 20, fontWeight: "700", color: t.tokens.ink_active }}>
                                  {sec.title}
                                </Text>
                                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 14 }}>
                                  {sec.items.slice(0, 8).map((item) => {
                                    const cardTrack: YtMusicTrack | null = item.videoId
                                      ? {
                                          videoId: item.videoId,
                                          title: item.title,
                                          artist: item.subtitle || "YouTube Music",
                                          album: sec.title,
                                          durationText: "",
                                          durationMs: 0,
                                          thumbnailUrl: item.thumbnailUrl,
                                        }
                                      : null;
                                    return (
                                      <TrackCard
                                        theme={t}
                                        allowAmbient={allowAmbient}
                                        title={item.title}
                                        subtitle={item.subtitle || item.kind}
                                        thumbnailUrl={item.thumbnailUrl}
                                        track={cardTrack}
                                        onPress={() => {
                                          if (cardTrack) {
                                            void playTrack(cardTrack, true);
                                          } else if (
                                            item.browseId &&
                                            (item.kind === "album" ||
                                              item.kind === "artist" ||
                                              item.kind === "playlist")
                                          ) {
                                            openCollection(item.browseId, item.title);
                                          } else {
                                            searchQuery.set(item.title);
                                            navigate("search");
                                            void runSearch(item.title);
                                          }
                                        }}
                                        onPlayNow={(tr) => void playTrack(tr, true)}
                                        onPlayNext={(tr) => playNextInQueue(tr)}
                                        onAddToQueue={(tr) => addToQueueEnd(tr)}
                                        onOpenLyrics={(tr) => {
                                          void playTrack(tr, true);
                                          rightTab.set("lyrics");
                                          navigate("lyrics");
                                        }}
                                      />
                                    );
                                  })}
                                </View>
                              </View>
                            ))}
                          </View>
                        ) : route() === "search" ? (
                          <SearchView
                            theme={t}
                            allowAmbient={allowAmbient}
                            query={searchQuery()}
                            filter={searchFilter()}
                            results={searchResults()}
                            activeTrackId={curTrack?.videoId ?? null}
                            likedIds={likedIds()}
                            loading={searchLoading()}
                            error={searchError()}
                            onQueryChange={(val) => searchQuery.set(val)}
                            onFilterChange={(filter) => searchFilter.set(filter)}
                            onSubmit={(text) => void runSearch(text)}
                            onPlayTrack={(tr) => void playTrack(tr, true)}
                            onOpenCollection={(browseId, title) => openCollection(browseId, title)}
                            onPlayNext={(tr) => playNextInQueue(tr)}
                            onAddToQueue={(tr) => addToQueueEnd(tr)}
                            onToggleLike={(tr) => handleToggleLike(tr)}
                            onOpenLyrics={(tr) => {
                              void playTrack(tr, true);
                              rightTab.set("lyrics");
                              navigate("lyrics");
                            }}
                          />
                        ) : route() === "lyrics" ? (
                          <View style={{ gap: 20 }}>
                            <Text style={{ fontSize: 13, fontWeight: "600", color: t.tokens.ink_middle }}>
                              Synced lyrics
                            </Text>

                            <View style={{ gap: 20 }}>
                              {(() => {
                                if (lyricsLoading()) {
                                  return (
                                    <Text style={{ fontSize: 18, fontWeight: "500", color: t.tokens.ink_distant }}>
                                      Loading synced lyrics…
                                    </Text>
                                  );
                                }
                                const live = liveLyrics();
                                if (activeTrack()) {
                                  if (live && live.lines.length > 0) {
                                    const curIdx = activeLiveLyricIndex(live, positionMs(), activeLine());
                                    const badge = lyricsSourceBadge(live);
                                    return (
                                      <View style={{ gap: 20 }}>
                                        {badge ? (
                                          <View style={{ flexDirection: "row" }}>
                                            <View
                                              style={{
                                                borderRadius: 10,
                                                borderWidth: 1,
                                                borderColor: t.tokens.border,
                                                backgroundColor: parseColorToRgba(t.tokens.surface, allowAmbient ? 0.32 : 0.92),
                                                paddingLeft: 10,
                                                paddingRight: 10,
                                                paddingTop: 4,
                                                paddingBottom: 4,
                                              }}
                                            >
                                              <Text style={{ fontSize: 11, fontWeight: "600", color: t.tokens.ink_near }}>
                                                {badge}
                                              </Text>
                                            </View>
                                          </View>
                                        ) : null}
                                        {live.lines.map((line, idx) => {
                                          const isActive = idx === curIdx;
                                          const isNear = curIdx >= 0 && Math.abs(idx - curIdx) === 1;
                                          const color = isActive
                                            ? t.tokens.ink_active
                                            : isNear
                                              ? t.tokens.ink_near
                                              : t.tokens.ink_distant;
                                          return (
                                            <View
                                              role="button"
                                              onPress={() => {
                                                activeLine.set(idx);
                                                if (live.synced && line.startMs >= 0) {
                                                  positionMs.set(line.startMs);
                                                  if (playing()) void seekLive(line.startMs);
                                                }
                                              }}
                                              {...interactiveStates}
                                              style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, alignItems: "baseline", borderRadius: 10, padding: 4 }}
                                            >
                                              {live.synced ? (
                                                <Text style={{ width: 42, fontSize: 12, color: t.tokens.ink_distant }}>
                                                  {formatTimeMs(line.startMs)}
                                                </Text>
                                              ) : null}
                                              {line.words.map((word) => (
                                                <Text
                                                  style={{
                                                    fontSize: isActive ? 34 : 26,
                                                    lineHeight: isActive ? 50 : 40,
                                                    fontWeight: isActive ? "700" : "600",
                                                    color,
                                                  }}
                                                >
                                                  {word}
                                                </Text>
                                              ))}
                                            </View>
                                          );
                                        })}
                                      </View>
                                    );
                                  }
                                  return (
                                    <Text style={{ fontSize: 18, fontWeight: "500", color: t.tokens.ink_distant }}>
                                      No synced lyrics found for this track.
                                    </Text>
                                  );
                                }
                                return (
                                  <Text style={{ fontSize: 18, fontWeight: "500", color: t.tokens.ink_distant }}>
                                    Play a song to see lyrics.
                                  </Text>
                                );
                              })()}
                            </View>
                          </View>
                        ) : route() === "library" ? (
                          <LibraryView
                            theme={t}
                            allowAmbient={allowAmbient}
                            likes={likedTracks()}
                            playlists={playlists()}
                            history={historyTracks()}
                            activeTab={libraryTab()}
                            newPlaylistName={newPlaylistName()}
                            activeTrackId={curTrack?.videoId ?? null}
                            likedIds={likedIds()}
                            loading={libraryTab() === "playlists" && playlistsLoading()}
                            error={libraryTab() === "playlists" ? playlistsError() : null}
                            onTabChange={(tab) => libraryTab.set(tab)}
                            onNewPlaylistNameChange={(name) => newPlaylistName.set(name)}
                            onCreatePlaylist={(name) => handleCreatePlaylist(name)}
                            onDeletePlaylist={(id) => handleDeletePlaylist(id)}
                            onOpenPlaylist={(id, name) => handleOpenPlaylist(id, name)}
                            onRetry={() => void loadPlaylists()}
                            onPlayTrack={(tr) => void playTrack(tr, true)}
                            onQueueNext={(tr) => playNextInQueue(tr)}
                            onAddToQueue={(tr) => addToQueueEnd(tr)}
                            onToggleLike={(tr) => handleToggleLike(tr)}
                            onOpenLyrics={(tr) => {
                              void playTrack(tr, true);
                              rightTab.set("lyrics");
                              navigate("lyrics");
                            }}
                          />
                        ) : route() === "themes" ? (
                          <ThemeGalleryView
                            theme={t}
                            activeThemeId={themeId()}
                            appearanceMode={appearanceMode()}
                            opaqueFallback={opaqueFallback()}
                            allowAmbient={allowAmbient}
                            artworkPaletteId={artworkPalette()}
                            reducedMotion={reducedMotion()}
                            onSelectTheme={(id) => {
                              themeId.set(id);
                              pushToast(`Theme: ${id}`);
                            }}
                            onTogglePolarity={() =>
                              appearanceMode.set(appearanceMode() === "dark" ? "light" : "dark")
                            }
                            onToggleOpaqueFallback={() => opaqueFallback.update((v) => !v)}
                          />
                        ) : route() === "video_watch" ? (
                          <VideoWatchView
                            theme={t}
                            track={curTrack}
                            savedQueueRev={savedQueueRev()}
                            queueRev={queueRev()}
                            videoBackendLinked={false}
                            captionsEnabled={videoCaptionsEnabled()}
                            onToggleCaptions={() => videoCaptionsEnabled.update((v) => !v)}
                            onReturnToAudio={() => navigate("now_playing")}
                          />
                        ) : route() === "account" ? (
                          <AccountView
                            theme={t}
                            snapshot={accountSnapshot()}
                            busy={accountSnapshot().busy}
                            errorMessage={accountSnapshot().errorMessage}
                            signOutOpen={signOutSheetOpen()}
                            onSignInGoogle={() => {
                              signInSheetTab.set("browser");
                              signInSheetOpen.set(true);
                            }}
                            onImportCookies={() => {
                              signInSheetTab.set("import");
                              signInSheetOpen.set(true);
                            }}
                            onSwitchChannel={() => channelSwitcherOpen.set(true)}
                            onRefreshSession={() => void handleRefreshAuth()}
                            onOpenSignOut={() => signOutSheetOpen.set(true)}
                            onCancelSignOut={() => signOutSheetOpen.set(false)}
                            onConfirmSignOut={() => void handleSignOut()}
                          />
                        ) : (
                          <SettingsView
                            theme={t}
                            allowAmbient={allowAmbient}
                            bgMode={bgMode()}
                            reducedMotion={reducedMotion()}
                            opaqueFallback={opaqueFallback()}
                            onSelectBgMode={(mode) => {
                              bgMode.set(mode);
                              pushToast(`Background: ${mode}`);
                            }}
                            onToggleReducedMotion={(checked) => reducedMotion.set(checked)}
                            onToggleOpaqueFallback={(checked) => opaqueFallback.set(checked)}
                            onTogglePolarity={() =>
                              appearanceMode.set(appearanceMode() === "dark" ? "light" : "dark")
                            }
                            limiterActive={true}
                            volumePct={volumePct()}
                            activeOutputDevice="System Output"
                            deviceSwitchNotice={deviceSwitchNotice()}
                            sponsorBlockEnabled={sponsorBlockEnabled()}
                            onSimulateDeviceSwitch={() => {
                              applyVolume(100);
                              deviceSwitchNotice.set("Output changed — volume reset to 100%");
                              pushToast("Output changed · volume reset");
                            }}
                            onToggleSponsorBlock={(checked) => sponsorBlockEnabled.set(checked)}
                            authMode={authMode()}
                            brandAccountStatus="Not signed in"
                            onSelectAuthMode={(mode) => authMode.set(mode)}
                            importStage={importStage()}
                            importSummary={
                              importStage() === "preview_ready"
                                ? "Ready to import subscriptions"
                                : importStage() === "applied"
                                  ? "Import applied"
                                  : null
                            }
                            onPreviewImport={() => {
                              importStage.set("preview_ready");
                              pushToast("Import preview ready");
                            }}
                            onApplyImport={() => {
                              importStage.set("applied");
                              pushToast("Import applied");
                            }}
                            updatePolicy={settingsUpdatePolicy()}
                            updatePillVisible={updateStaged()}
                            rollbackStatus="Up to date"
                            onSelectUpdatePolicy={(p) => settingsUpdatePolicy.set(p)}
                            onToggleUpdatePill={() => updateStaged.update((v) => !v)}
                            activeBackend="dev_media_bridge"
                            preetdUdsStatus="Local playback active"
                          />
                        )}
                      </View>
                    </Scroll>
                  )}
                </ResizablePanel>

                {/* Persistent Dockable Frosted Right-Side Queue / Lyrics Rail */}
                <ResizablePanel
                  visible={showSideRail}
                  size={rightRailWidth()}
                  minSize={260}
                  maxSize={520}
                  fixed
                  onResize={(e) => rightRailWidth.set(Math.round(e.size))}
                  style={{ overflow: "hidden" }}
                >
                  <View {...rightRailGlass}>
                    {renderRightPanelContent(t, allowAmbient, interactiveStates, false)}
                  </View>
                </ResizablePanel>
              </ResizablePanelGroup>

              {/* Floating Frosted Glass Top Bar (also draggable window chrome) */}
              <TopBar
                theme={t}
                title={NAV_ITEMS.find((n) => n.id === route())?.label ?? "Preet"}
                statusText={streamStatus()}
                height={topBarHeight}
                allowAmbient={allowAmbient}
                updateStaged={updateStaged()}
                commandPaletteOpen={commandPaletteOpen()}
                queueOpen={queueOpen()}
                queueCount={queue().length}
                connectionLabel={bridgeBackend() === "none" ? "Offline" : "Connected"}
                connectionActive={bridgeBackend() !== "none"}
                onApplyUpdate={() => updateStaged.set(false)}
                onOpenCommandPalette={() => commandPaletteOpen.set(true)}
                onToggleQueue={() => queueOpen.update((v) => !v)}
              />

              {/* Polished Floating Frosted Bottom Dock with Top-Edge Interactive Scrubber */}
              <FloatingDock
                theme={t}
                title={curTrack?.title ?? "Nothing playing"}
                artist={curTrack?.artist ?? "Select a track"}
                thumbnailUrl={curTrack?.thumbnailUrl}
                hasTrack={Boolean(curTrack)}
                playing={playing()}
                streamLoading={streamLoading()}
                displayPosMs={displayPosMs()}
                durationMs={curTrack?.durationMs || 0}
                durationText={curTrack?.durationText}
                shuffleEnabled={shuffleEnabled()}
                repeatMode={repeatMode()}
                queueOpen={queueOpen()}
                volumePct={volumePct()}
                onScrubPreview={(ms) => scrubbingMs.set(ms)}
                onCommitSeek={(ms) => commitSeek(ms)}
                onOpenNowPlaying={() => navigate("now_playing")}
                onTogglePlay={() => void togglePlay()}
                onPrev={() => stepQueue(-1)}
                onNext={() => stepQueue(1)}
                onToggleShuffle={() => shuffleEnabled.update((v) => !v)}
                onCycleRepeat={() => cycleRepeat()}
                onOpenLyrics={() => {
                  rightTab.set("lyrics");
                  navigate("now_playing");
                }}
                onToggleQueue={() => queueOpen.update((v) => !v)}
                onChangeVolume={(pct) => applyVolume(pct)}
              />
            </View>

            {/* Calm inline 1 MiB gate recovery banner */}
            {oneMibGateActive() && !signInSheetOpen() ? (
              <View
                testID="one-mib-gate-banner"
                style={{
                  position: "absolute",
                  right: 24,
                  bottom: 100,
                  zIndex: 45,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 12,
                  borderRadius: 16,
                  borderWidth: 1,
                  borderColor: t.tokens.border,
                  backgroundColor: t.tokens.elevated,
                  paddingLeft: 16,
                  paddingRight: 10,
                  paddingTop: 10,
                  paddingBottom: 10,
                }}
              >
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: "500",
                    color: t.tokens.ink_active,
                    numberOfLines: 1,
                  }}
                >
                  {authGatedMessage()}
                </Text>
                <View
                  role="button"
                  accessibilityLabel="Sign in to continue playback"
                  onPress={() => {
                    oneMibGateActive.set(false);
                    signInSheetTab.set("browser");
                    signInSheetOpen.set(true);
                  }}
                  style={{
                    borderRadius: 12,
                    backgroundColor: t.tokens.accent_vivid,
                    paddingLeft: 12,
                    paddingRight: 12,
                    paddingTop: 6,
                    paddingBottom: 6,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: "700",
                      color: t.tokens.on_accent,
                    }}
                  >
                    Sign in
                  </Text>
                </View>
              </View>
            ) : null}

            {/* In-App Sign-In Sheet (Browser | Import cookies) */}
            <SignInSheet
              open={signInSheetOpen()}
              theme={t}
              activeTab={signInSheetTab()}
              busy={accountSnapshot().busy}
              browserOpened={browserOpened()}
              errorCode={mapCookieImportErrorCode(accountSnapshot().errorKind)}
              errorMessage={accountSnapshot().errorMessage}
              onTabChange={(tab) => signInSheetTab.set(tab)}
              onOpenBrowser={handleOpenBrowserSignIn}
              onImportCookies={(kind, payload) => void handleImportCookies(kind, payload)}
              onClose={() => signInSheetOpen.set(false)}
            />

            {/* Brand Account / Channel Switcher Sheet */}
            <ChannelSwitcher
              open={channelSwitcherOpen()}
              theme={t}
              channels={accountSnapshot().channels}
              pendingChannelId={accountSnapshot().pendingChannelId}
              errorMessage={accountSnapshot().errorMessage}
              onSelectChannel={(id) => void handleSwitchChannel(id)}
              onRetry={() => {
                if (lastSwitchChannelId) void handleSwitchChannel(lastSwitchChannelId);
              }}
              onClose={() => channelSwitcherOpen.set(false)}
            />

            {/* >150% Boost Safety Modal */}
            <BoostSafetyModal
              theme={t}
              open={safetyModalOpen()}
              pendingBoostPct={pendingBoostPct()}
              onCancel={() => safetyModalOpen.set(false)}
              onConfirm={() => {
                boostSafetyAck.set(true);
                safetyModalOpen.set(false);
                applyVolume(pendingBoostPct());
              }}
            />

            <AeriCommandPalette
              open={commandPaletteOpen()}
              theme={t}
              items={buildPreetCommandItems({
                activeRoute: route(),
                activeThemeId: themeId(),
                appearanceMode: t.polarity,
                bgMode: bgMode(),
                playing: playing(),
                reducedMotion: reducedMotion(),
                opaqueFallback: opaqueFallback(),
                queueCount: queue().length,
                rightPanelOpen: queueOpen(),
              })}
              onSelect={runCommand}
              onClose={() => commandPaletteOpen.set(false)}
            />

            {toasts().length > 0 ? (
              <ToastStack
                placement="topRight"
                onCancel={() => {
                  const list = toasts();
                  if (list.length > 0) dismissToast(list[list.length - 1]!.id);
                }}
                style={{
                  position: "absolute",
                  top: 72,
                  right: 18,
                  width: 300,
                  zIndex: 80,
                }}
              >
                {toasts().map((item) => (
                  <Toast
                    role="status"
                    accessibilityLabel={item.message}
                    onDismissRequest={() => dismissToast(item.id)}
                    style={{
                      borderRadius: 12,
                      borderWidth: 1,
                      borderColor: t.tokens.border,
                      backgroundColor: t.tokens.elevated,
                      paddingLeft: 14,
                      paddingRight: 14,
                      paddingTop: 10,
                      paddingBottom: 10,
                    }}
                  >
                    <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_active }}>
                      {item.message}
                    </Text>
                  </Toast>
                ))}
              </ToastStack>
            ) : null}
          </View>
        );
      }}
    </View>
  );
}

mount(NativePreetApp);

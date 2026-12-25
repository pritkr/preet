/**
 * Complete reactive application state & deterministic reducer for Preet NSH app.
 * Covers all 10+ screens, responsive viewports, themes/customizer, playback/queue,
 * 0-200% boost + detent + safety warning + limiter GR telemetry + device switch clamp,
 * whole-word Devanagari lyrics sync, local folders/SAF, offline pools/quota/.part recovery,
 * OPML/NewPipe N33 import, Video Watch AnonymousOnly lease, and Smooth Updates.
 */

import {
  SAMPLE_AUDIO_DEVICES,
  SAMPLE_BRAND_ACCOUNTS,
  SAMPLE_COLLECTIONS,
  SAMPLE_DOWNLOADS,
  SAMPLE_FOLDERS,
  SAMPLE_NEWPIPE_JSON,
  SAMPLE_OPML_XML,
  SAMPLE_TRACKS,
  SAMPLE_VIDEO_WATCH,
  type AudioDeviceFixture,
  type BrandAccountFixture,
  type CollectionFixture,
  type LocalFolderFixture,
  type OfflineDownloadFixture,
  type TimedLyricLine,
  type TrackFixture,
} from "./fixtures";
import type { DaemonTransportState } from "./ipc";
import {
  ALL_THEMES,
  clampCustomizer,
  findThemeById,
  LAYOUT,
  resolveTheme,
  type AppearanceMode,
  type BgMode,
  type EditorialPaletteId,
  type RenderTier,
  type ResolvedPolarity,
  type ResolvedTheme,
  type ThemeCustomizer,
  type ThemeFilter,
  type ThemeId,
} from "./themes";

export type RouteId =
  | "home"
  | "explore"
  | "search"
  | "library"
  | "collection"
  | "now_playing"
  | "lyrics"
  | "offline"
  | "themes"
  | "settings"
  | "video_watch";

export type ViewportPreset = "1440x900" | "1024x700" | "800x600" | "390x844";
export type LibraryTab = "albums" | "artists" | "tracks" | "playlists" | "folders";
export type SearchScope = "all" | "tracks" | "albums" | "artists" | "lyrics";
export type SettingsSection =
  | "playback"
  | "appearance"
  | "library"
  | "offline"
  | "account"
  | "import"
  | "updates";
export type AuthMode = "Authenticated" | "AnonymousOnly";
export type UpdateChannel = "stable" | "nightly";
export type UpdatePolicy = "auto" | "manual-only";
export type UpdatePillState =
  | "absent"
  | "checking"
  | "downloading"
  | "ready"
  | "focused"
  | "restarting"
  | "rolled_back";

export interface QueueEntry {
  instanceId: number;
  trackId: string;
}

export interface UndoToastState {
  id: number;
  kind: "queue_remove" | "sponsorblock_skip";
  message: string;
  removedItem?: { entry: QueueEntry; index: number };
  previousPositionMs?: number;
  pausedOnHover: boolean;
  remainingMs: number;
}

export interface ContextMenuState {
  trackId: string;
  collectionId?: string;
  anchorLabel: string;
}

export interface QuotaPromptState {
  trackId: string;
  trackTitle: string;
  neededBytes: number;
  availableBytes: number;
}

export interface ImportEntry {
  channelId: string;
  name: string;
  duplicateInInput: boolean;
  alreadyPresent: boolean;
}

export interface ImportPreviewState {
  importPlanId: string;
  planHash: string;
  sourceKind: "opml" | "newpipe";
  totalEntries: number;
  uniqueNew: number;
  duplicateInInput: number;
  alreadyPresent: number;
  entries: ImportEntry[];
  applied: boolean;
}

export interface VideoWatchLeaseState {
  active: boolean;
  videoId: string;
  title: string;
  channel: string;
  durationMs: number;
  positionMs: number;
  playing: boolean;
  captionsEnabled: boolean;
  activeChapterIndex: number;
  savedMusicPlaying: boolean;
  savedQueueRev: number;
  lastRestoreMessage: string | null;
}

export interface UpdaterState {
  channel: UpdateChannel;
  policy: UpdatePolicy;
  scheduledChecksCount: number;
  state: UpdatePillState;
  currentVersion: string;
  targetVersion: string;
  progressPct: number;
  rolledBackFrom: string | null;
  recoveryNotice: string | null;
}

export interface ViewportMetrics {
  preset: ViewportPreset;
  width: number;
  height: number;
  isMobile: boolean;
  isCompactDesktop: boolean;
  sidebarWidthDp: number;
  gridColumns: number;
  nowPlayingSplit: boolean;
  touchTargetMinDp: number;
}

export interface AppState {
  route: RouteId;
  viewport: ViewportPreset;
  // Theme & Visual
  activeThemeId: ThemeId;
  appearanceMode: AppearanceMode;
  systemPolarity: ResolvedPolarity;
  customizer: ThemeCustomizer;
  installedThemeIds: ThemeId[];
  themeFilter: ThemeFilter;
  preferredRenderTier: RenderTier;
  opaqueFallback: boolean;
  reducedMotion: boolean;
  themeStatusMessage: string | null;
  // Player & Queue
  tracks: TrackFixture[];
  collections: CollectionFixture[];
  currentTrackId: string;
  playing: boolean;
  positionMs: number;
  shuffle: boolean;
  repeat: "off" | "all" | "one";
  queue: QueueEntry[];
  nextQueueInstanceId: number;
  queueRev: number;
  queueOpen: boolean;
  undoToast: UndoToastState | null;
  // Volume 0-200%, safety warning, limiter GR telemetry, device switch clamp
  volumePct: number;
  pendingBoostTargetPct: number | null;
  safetyWarningOpen: boolean;
  boostConfirmedByDevice: Record<string, boolean>;
  devices: AudioDeviceFixture[];
  activeDeviceId: string;
  deviceSwitchNotice: string | null;
  limiterGrDb: number;
  limiterAttackMs: number;
  limiterReleaseMs: number;
  limiterIndicatorActive: boolean;
  // Lyrics sync
  lyricsManualScrollOffsetRatio: number;
  lyricsManualScrollMsRemaining: number;
  lyricsShowTranslation: boolean;
  lyricsLastSeekSnapped: boolean;
  // Library & Folders
  emptyLibraryMode: boolean;
  libraryTab: LibraryTab;
  selectedCollectionId: string;
  folders: LocalFolderFixture[];
  removeFolderModalId: string | null;
  // Search
  searchQuery: string;
  searchComposing: boolean;
  searchScope: SearchScope;
  searchStatus: "idle" | "loading" | "loaded" | "error";
  // Context popover
  contextMenu: ContextMenuState | null;
  // Offline downloads
  downloads: OfflineDownloadFixture[];
  quotaLimitBytes: number;
  quotaPrompt: QuotaPromptState | null;
  offlineSweepNotice: string | null;
  // Settings, Account, Import, Video Watch, Updates
  settingsSection: SettingsSection;
  authMode: AuthMode;
  accounts: BrandAccountFixture[];
  activeAccountIndex: number;
  accountNotice: string | null;
  importSourceKind: "opml" | "newpipe";
  importRawText: string;
  importedChannelIds: string[];
  importPreview: ImportPreviewState | null;
  videoWatch: VideoWatchLeaseState;
  updater: UpdaterState;
  // Daemon IPC status
  daemon: DaemonTransportState;
}

export function getViewportMetrics(preset: ViewportPreset): ViewportMetrics {
  switch (preset) {
    case "1440x900":
      return {
        preset,
        width: 1440,
        height: 900,
        isMobile: false,
        isCompactDesktop: false,
        sidebarWidthDp: LAYOUT.sidebarWidthDp,
        gridColumns: 4,
        nowPlayingSplit: true,
        touchTargetMinDp: 36,
      };
    case "1024x700":
      return {
        preset,
        width: 1024,
        height: 700,
        isMobile: false,
        isCompactDesktop: false,
        sidebarWidthDp: LAYOUT.sidebarWidthDp,
        gridColumns: 3,
        nowPlayingSplit: true,
        touchTargetMinDp: 36,
      };
    case "800x600":
      return {
        preset,
        width: 800,
        height: 600,
        isMobile: false,
        isCompactDesktop: true,
        sidebarWidthDp: LAYOUT.sidebarRailWidthDp,
        gridColumns: 2,
        nowPlayingSplit: false,
        touchTargetMinDp: 40,
      };
    case "390x844":
      return {
        preset,
        width: 390,
        height: 844,
        isMobile: true,
        isCompactDesktop: false,
        sidebarWidthDp: 0,
        gridColumns: 2,
        nowPlayingSplit: false,
        touchTargetMinDp: LAYOUT.touchTargetMinDp,
      };
  }
}

export function formatTimeMs(ms: number): string {
  const safe = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs < 10 ? "0" : ""}${secs}`;
}

export function formatBytesMb(bytes: number): string {
  return `${(Math.max(0, bytes) / 1_000_000).toFixed(1)} MB`;
}

export function snapVolumeWithDetent(rawPct: number): number {
  const clamped = Math.max(0, Math.min(200, Math.round(rawPct)));
  if (clamped >= 98 && clamped <= 102) {
    return 100;
  }
  return clamped;
}

/** Realistic 4x oversampled -1.0 dBTP limiter GR estimation for UI telemetry. */
export function estimateInstantLimiterGrDb(volumePct: number, playing: boolean): number {
  if (!playing || volumePct <= 100) return 0;
  if (volumePct <= 125) return Number(((volumePct - 100) * 0.025).toFixed(2));
  if (volumePct <= 150) return Number((0.625 + (volumePct - 125) * 0.045).toFixed(2));
  return Number((1.75 + (volumePct - 150) * 0.065).toFixed(2));
}

export function getActiveTrack(state: AppState): TrackFixture {
  return state.tracks.find((t) => t.id === state.currentTrackId) ?? state.tracks[0];
}

export function resolveAppTheme(state: AppState): ResolvedTheme {
  const track = getActiveTrack(state);
  return resolveTheme({
    themeId: state.activeThemeId,
    appearanceMode: state.appearanceMode,
    systemPolarity: state.systemPolarity,
    customizer: state.customizer,
    artworkPaletteId: track ? track.paletteId : null,
    preferredRenderTier: state.preferredRenderTier,
    opaqueFallback: state.opaqueFallback,
    reducedMotion: state.reducedMotion,
  });
}

export interface ComputedLyricLineView {
  line: TimedLyricLine;
  index: number;
  distance: number;
  inkRole: "active" | "near" | "middle" | "distant";
  activeWordIndex: number | null;
  litWords: string[];
}

/**
 * Whole-word synced lyrics evaluation — strictly ZERO character slicing (never splits
 * Devanagari matras or conjuncts). Solid 100%-opacity InkRamp roles only.
 */
export function computeLyricView(
  track: TrackFixture,
  positionMs: number,
  manualOffsetRatio: number,
  manualMsRemaining: number,
): {
  activeLineIndex: number;
  lines: ComputedLyricLineView[];
  showResumeSync: boolean;
} {
  let activeLineIndex = 0;
  for (let i = 0; i < track.lyrics.length; i++) {
    const line = track.lyrics[i];
    if (positionMs >= line.startMs) {
      activeLineIndex = i;
    }
  }

  const lines: ComputedLyricLineView[] = track.lyrics.map((line, index) => {
    const dist = Math.abs(index - activeLineIndex);
    const inkRole =
      dist === 0 ? "active" : dist === 1 ? "near" : dist === 2 ? "middle" : "distant";

    let activeWordIndex: number | null = null;
    const litWords: string[] = [];
    if (index === activeLineIndex) {
      for (let w = 0; w < line.words.length; w++) {
        const word = line.words[w];
        if (positionMs >= word.startMs) {
          litWords.push(word.text);
          if (positionMs < word.endMs || w === line.words.length - 1) {
            activeWordIndex = w;
          }
        }
      }
      if (activeWordIndex === null && line.words.length > 0) {
        activeWordIndex = 0;
      }
    }

    return {
      line,
      index,
      distance: dist,
      inkRole,
      activeWordIndex,
      litWords,
    };
  });

  const showResumeSync =
    manualMsRemaining > 0 && Math.abs(manualOffsetRatio) > LAYOUT.lyricsResumeOffsetRatio;

  return { activeLineIndex, lines, showResumeSync };
}

function stableHashHex(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

export function buildImportPreview(
  sourceKind: "opml" | "newpipe",
  rawText: string,
  existingChannelIds: string[],
): ImportPreviewState {
  const existing = new Set(existingChannelIds);
  const seen = new Set<string>();
  const rawItems: Array<{ channelId: string; name: string }> = [];

  if (sourceKind === "opml") {
    const regex = /<outline[^>]*title="([^"]+)"[^>]*channel_id=([A-Za-z0-9_-]+)/g;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(rawText)) !== null) {
      rawItems.push({ name: match[1], channelId: match[2] });
    }
  } else {
    try {
      const parsed = JSON.parse(rawText) as {
        subscriptions?: Array<{ name?: string; url?: string }>;
      };
      for (const sub of parsed.subscriptions ?? []) {
        const url = sub.url ?? "";
        const idMatch = url.match(/channel\/([A-Za-z0-9_-]+)/);
        if (idMatch) {
          rawItems.push({
            name: sub.name ?? idMatch[1],
            channelId: idMatch[1],
          });
        }
      }
    } catch {
      // Invalid JSON yields an empty preview rather than trapping.
    }
  }

  let duplicateInInput = 0;
  let alreadyPresent = 0;
  let uniqueNew = 0;
  const entries: ImportEntry[] = rawItems.map((item) => {
    const dup = seen.has(item.channelId);
    seen.add(item.channelId);
    const present = existing.has(item.channelId);
    if (dup) duplicateInInput++;
    else if (present) alreadyPresent++;
    else uniqueNew++;
    return {
      channelId: item.channelId,
      name: item.name,
      duplicateInInput: dup,
      alreadyPresent: !dup && present,
    };
  });

  const planHash = stableHashHex(`${sourceKind}:${rawText}`);
  return {
    importPlanId: `plan-${sourceKind}-${planHash.slice(0, 6)}`,
    planHash,
    sourceKind,
    totalEntries: entries.length,
    uniqueNew,
    duplicateInInput,
    alreadyPresent,
    entries,
    applied: false,
  };
}

export function createInitialState(): AppState {
  const studio = findThemeById("studio");
  return {
    route: "home",
    viewport: "1440x900",
    activeThemeId: "studio",
    appearanceMode: "dark",
    systemPolarity: "dark",
    customizer: clampCustomizer({ ...studio.preset, appearance: "dark" }),
    installedThemeIds: ["studio", "paper", "nocturne", "sleeve", "dynamic-bg"],
    themeFilter: "all",
    preferredRenderTier: "TierA:KawarpMesh",
    opaqueFallback: false,
    reducedMotion: false,
    themeStatusMessage: null,
    tracks: [...SAMPLE_TRACKS],
    collections: [...SAMPLE_COLLECTIONS],
    currentTrackId: SAMPLE_TRACKS[0].id,
    playing: true,
    positionMs: 14_200, // lands squarely on Devanagari line l3 for immediate visual showcase
    shuffle: false,
    repeat: "off",
    queue: [
      { instanceId: 1, trackId: "trk-yaman" },
      { instanceId: 2, trackId: "trk-monsoon" },
      { instanceId: 3, trackId: "trk-yaman" }, // intentional duplicate to verify unique instanceId & badge
      { instanceId: 4, trackId: "trk-garnet" },
    ],
    nextQueueInstanceId: 5,
    queueRev: 1,
    queueOpen: false,
    undoToast: null,
    volumePct: 100,
    pendingBoostTargetPct: null,
    safetyWarningOpen: false,
    boostConfirmedByDevice: {},
    devices: SAMPLE_AUDIO_DEVICES.map((d) => ({ ...d })),
    activeDeviceId: SAMPLE_AUDIO_DEVICES[0].deviceId,
    deviceSwitchNotice: null,
    limiterGrDb: 0,
    limiterAttackMs: 0,
    limiterReleaseMs: 600,
    limiterIndicatorActive: false,
    lyricsManualScrollOffsetRatio: 0,
    lyricsManualScrollMsRemaining: 0,
    lyricsShowTranslation: true,
    lyricsLastSeekSnapped: false,
    emptyLibraryMode: false,
    libraryTab: "albums",
    selectedCollectionId: SAMPLE_COLLECTIONS[0].id,
    folders: SAMPLE_FOLDERS.map((f) => ({ ...f })),
    removeFolderModalId: null,
    searchQuery: "",
    searchComposing: false,
    searchScope: "all",
    searchStatus: "idle",
    contextMenu: null,
    downloads: SAMPLE_DOWNLOADS.map((d) => ({ ...d })),
    quotaLimitBytes: 120_000_000,
    quotaPrompt: null,
    offlineSweepNotice: null,
    settingsSection: "playback",
    authMode: "Authenticated",
    accounts: SAMPLE_BRAND_ACCOUNTS.map((a) => ({ ...a })),
    activeAccountIndex: 0,
    accountNotice: null,
    importSourceKind: "opml",
    importRawText: SAMPLE_OPML_XML,
    importedChannelIds: ["UC_EXISTING_000"],
    importPreview: null,
    videoWatch: {
      active: false,
      videoId: SAMPLE_VIDEO_WATCH.videoId,
      title: SAMPLE_VIDEO_WATCH.title,
      channel: SAMPLE_VIDEO_WATCH.channel,
      durationMs: SAMPLE_VIDEO_WATCH.durationMs,
      positionMs: 0,
      playing: false,
      captionsEnabled: true,
      activeChapterIndex: 0,
      savedMusicPlaying: false,
      savedQueueRev: 1,
      lastRestoreMessage: null,
    },
    updater: {
      channel: "stable",
      policy: "auto",
      scheduledChecksCount: 1,
      state: "absent",
      currentVersion: "0.1.0-alpha",
      targetVersion: "0.1.1",
      progressPct: 0,
      rolledBackFrom: null,
      recoveryNotice: null,
    },
    daemon: {
      status: "disconnected",
      socketPath: "/tmp/preetd.sock",
      lastResponse: "Local playback mode (preetd offline)",
      lastError: null,
      lastCommandAtMs: null,
    },
  };
}

export type AppAction =
  | { type: "NAVIGATE"; route: RouteId }
  | { type: "OPEN_COLLECTION"; collectionId: string }
  | { type: "SET_VIEWPORT"; viewport: ViewportPreset }
  // Theme & Visual
  | { type: "SELECT_THEME"; themeId: ThemeId }
  | { type: "INSTALL_THEME"; themeId: ThemeId }
  | { type: "SET_THEME_FILTER"; filter: ThemeFilter }
  | { type: "SET_APPEARANCE_MODE"; mode: AppearanceMode }
  | { type: "SET_SYSTEM_POLARITY"; polarity: ResolvedPolarity }
  | { type: "UPDATE_CUSTOMIZER"; patch: Partial<ThemeCustomizer> }
  | { type: "SET_BROWSE_BG_MODE"; mode: BgMode; mix?: number }
  | { type: "SET_IMMERSIVE_BG_MODE"; mode: BgMode; mix?: number; pulse?: number }
  | { type: "SET_GLASS_CONFIG"; enabled?: boolean; strength?: number; tint?: number }
  | { type: "RESET_THEME_CUSTOMIZER" }
  | { type: "SET_RENDER_TIER"; tier: RenderTier }
  | { type: "TOGGLE_OPAQUE_FALLBACK"; value?: boolean }
  | { type: "TOGGLE_REDUCED_MOTION"; value?: boolean }
  // Playback & Queue
  | { type: "TOGGLE_PLAY" }
  | { type: "PLAY_TRACK"; trackId: string }
  | { type: "PLAY_COLLECTION"; collectionId: string; shuffle?: boolean }
  | { type: "NEXT_TRACK" }
  | { type: "PREV_TRACK" }
  | { type: "SEEK_MS"; positionMs: number }
  | { type: "TICK_PLAYBACK"; deltaMs: number }
  | { type: "TOGGLE_SHUFFLE" }
  | { type: "CYCLE_REPEAT" }
  | { type: "TOGGLE_QUEUE"; open?: boolean }
  | { type: "QUEUE_ADD"; trackId: string; playNext?: boolean }
  | { type: "QUEUE_MOVE"; instanceId: number; direction: "up" | "down" }
  | { type: "QUEUE_REMOVE"; instanceId: number }
  | { type: "QUEUE_CLEAR" }
  | { type: "TRIGGER_SPONSORBLOCK_SKIP"; skipToMs: number }
  | { type: "UNDO_TOAST_ACTION" }
  | { type: "TOAST_HOVER"; hovered: boolean }
  | { type: "DISMISS_TOAST" }
  // Volume & Audio devices
  | { type: "SET_VOLUME"; pct: number; bypassDetent?: boolean }
  | { type: "RESET_VOLUME_UNITY" }
  | { type: "CONFIRM_BOOST_SAFETY" }
  | { type: "CANCEL_BOOST_SAFETY" }
  | { type: "TOGGLE_DEVICE_BOOST_OPT_IN"; deviceId: string }
  | { type: "SWITCH_AUDIO_DEVICE"; deviceId: string }
  // Lyrics
  | { type: "LYRICS_MANUAL_SCROLL"; offsetRatio: number }
  | { type: "LYRICS_RESUME_SYNC" }
  | { type: "LYRICS_TOGGLE_TRANSLATION" }
  // Library & Folders
  | { type: "SET_EMPTY_LIBRARY_MODE"; empty: boolean }
  | { type: "SET_LIBRARY_TAB"; tab: LibraryTab }
  | { type: "ADD_LOCAL_FOLDER"; displayName: string; location: string }
  | { type: "PROMPT_REMOVE_FOLDER"; folderId: string | null }
  | { type: "CONFIRM_REMOVE_FOLDER" }
  | { type: "SIMULATE_SAF_REVOKE"; folderId: string }
  | { type: "REGRANT_SAF_FOLDER"; folderId: string }
  // Search
  | { type: "SET_SEARCH_QUERY"; query: string }
  | { type: "SET_SEARCH_COMPOSING"; composing: boolean }
  | { type: "SET_SEARCH_SCOPE"; scope: SearchScope }
  | { type: "SET_SEARCH_STATUS"; status: AppState["searchStatus"] }
  // Context Menu
  | { type: "OPEN_CONTEXT_MENU"; menu: ContextMenuState | null }
  // Offline Downloads
  | { type: "PIN_OFFLINE_TRACK"; trackId: string; sizeBytes?: number }
  | { type: "UNPIN_OFFLINE_ITEM"; itemId: string }
  | { type: "TOGGLE_PAUSE_DOWNLOAD"; itemId: string }
  | { type: "SWEEP_OFFLINE_PARTS" }
  | { type: "EVICT_EPHEMERAL_AND_RETRY" }
  | { type: "DISMISS_QUOTA_PROMPT" }
  // Settings, Account, Import, Video Watch, Updates
  | { type: "SET_SETTINGS_SECTION"; section: SettingsSection }
  | { type: "SET_AUTH_MODE"; mode: AuthMode }
  | { type: "SELECT_BRAND_ACCOUNT"; index: number }
  | { type: "SET_IMPORT_SOURCE"; kind: "opml" | "newpipe"; rawText?: string }
  | { type: "PREVIEW_IMPORT" }
  | { type: "APPLY_IMPORT" }
  | { type: "ENTER_VIDEO_WATCH" }
  | { type: "VIDEO_WATCH_TOGGLE_PLAY" }
  | { type: "VIDEO_WATCH_TOGGLE_CAPTIONS" }
  | { type: "VIDEO_WATCH_SELECT_CHAPTER"; index: number }
  | { type: "EXIT_VIDEO_WATCH" }
  | { type: "SET_UPDATE_CHANNEL"; channel: UpdateChannel }
  | { type: "SET_UPDATE_POLICY"; policy: UpdatePolicy }
  | { type: "SIMULATE_UPDATE_STATE"; state: UpdatePillState }
  | { type: "FOCUS_UPDATE_PILL" }
  | { type: "TRIGGER_UPDATE_RESTART" }
  | { type: "DISMISS_ROLLBACK_NOTICE" }
  | { type: "SET_DAEMON_STATE"; daemon: DaemonTransportState };

function updateLimiterTelemetry(
  state: AppState,
  volumePct: number,
  playing: boolean,
  deltaMs: number,
): Pick<AppState, "limiterGrDb" | "limiterAttackMs" | "limiterReleaseMs" | "limiterIndicatorActive"> {
  const grDb = estimateInstantLimiterGrDb(volumePct, playing);
  let attackMs = state.limiterAttackMs;
  let releaseMs = state.limiterReleaseMs;
  let active = state.limiterIndicatorActive;

  if (grDb >= 1.0) {
    attackMs = Math.min(2000, attackMs + deltaMs);
    releaseMs = 0;
    if (attackMs >= 250) {
      active = true;
    }
  } else if (grDb < 0.5) {
    releaseMs = Math.min(2000, releaseMs + deltaMs);
    attackMs = 0;
    if (releaseMs >= 600) {
      active = false;
    }
  }

  return {
    limiterGrDb: grDb,
    limiterAttackMs: attackMs,
    limiterReleaseMs: releaseMs,
    limiterIndicatorActive: active,
  };
}

export function reduceState(state: AppState, action: AppAction): AppState {
  switch (action.type) {
    case "NAVIGATE":
      return { ...state, route: action.route, contextMenu: null };

    case "OPEN_COLLECTION":
      return {
        ...state,
        selectedCollectionId: action.collectionId,
        route: "collection",
        contextMenu: null,
      };

    case "SET_VIEWPORT":
      return { ...state, viewport: action.viewport };

    case "SELECT_THEME": {
      const def = findThemeById(action.themeId);
      const installed = state.installedThemeIds.includes(action.themeId)
        ? state.installedThemeIds
        : [...state.installedThemeIds, action.themeId];
      // Preserve explicit user polarity if the selected theme supports it; otherwise adopt theme polarity.
      let nextAppearance = state.appearanceMode;
      if (action.themeId === "paper" || action.themeId === "daylight-paper" || action.themeId === "frotia") {
        nextAppearance = "light";
      } else if (action.themeId === "nocturne" || action.themeId === "grayspin" || action.themeId === "everforest-dark") {
        nextAppearance = "dark";
      } else if (nextAppearance === "dark" && !def.hasDark) {
        nextAppearance = "light";
      } else if (nextAppearance === "light" && !def.hasLight) {
        nextAppearance = "dark";
      }
      return {
        ...state,
        activeThemeId: action.themeId,
        appearanceMode: nextAppearance,
        installedThemeIds: installed,
        customizer: clampCustomizer({ ...def.preset, appearance: nextAppearance }),
        themeStatusMessage: `Activated ${def.name} (${nextAppearance})`,
      };
    }

    case "INSTALL_THEME": {
      const def = findThemeById(action.themeId);
      if (state.installedThemeIds.includes(action.themeId)) {
        return { ...state, themeStatusMessage: `${def.name} is already installed` };
      }
      return {
        ...state,
        installedThemeIds: [...state.installedThemeIds, action.themeId],
        themeStatusMessage: `Installed ${def.name} v${def.version}`,
      };
    }

    case "SET_THEME_FILTER":
      return { ...state, themeFilter: action.filter };

    case "SET_APPEARANCE_MODE": {
      const def = findThemeById(state.activeThemeId);
      const nextCustomizer = clampCustomizer({
        ...state.customizer,
        appearance: action.mode,
      });
      return {
        ...state,
        appearanceMode: action.mode,
        customizer: nextCustomizer,
        themeStatusMessage: `${def.name} switched to ${action.mode} mode`,
      };
    }

    case "SET_SYSTEM_POLARITY":
      return { ...state, systemPolarity: action.polarity };

    case "UPDATE_CUSTOMIZER":
      return {
        ...state,
        customizer: clampCustomizer({ ...state.customizer, ...action.patch }),
      };

    case "SET_BROWSE_BG_MODE":
      return {
        ...state,
        customizer: clampCustomizer({
          ...state.customizer,
          browse: {
            bg_mode: action.mode,
            mix: action.mix ?? state.customizer.browse.mix,
          },
        }),
      };

    case "SET_IMMERSIVE_BG_MODE":
      return {
        ...state,
        customizer: clampCustomizer({
          ...state.customizer,
          immersive: {
            ...state.customizer.immersive,
            bg_mode: action.mode,
            mix: action.mix ?? state.customizer.immersive.mix,
            pulse: action.pulse ?? state.customizer.immersive.pulse,
          },
        }),
      };

    case "SET_GLASS_CONFIG":
      return {
        ...state,
        customizer: clampCustomizer({
          ...state.customizer,
          glass: {
            enabled: action.enabled ?? state.customizer.glass.enabled,
            strength: action.strength ?? state.customizer.glass.strength,
            tint: action.tint ?? state.customizer.glass.tint,
          },
        }),
      };

    case "RESET_THEME_CUSTOMIZER": {
      const def = findThemeById(state.activeThemeId);
      return {
        ...state,
        appearanceMode: def.preset.appearance,
        customizer: clampCustomizer({ ...def.preset }),
        opaqueFallback: false,
        reducedMotion: false,
        preferredRenderTier: "TierA:KawarpMesh",
        themeStatusMessage: `Reset ${def.name} to preset defaults`,
      };
    }

    case "SET_RENDER_TIER":
      return { ...state, preferredRenderTier: action.tier };

    case "TOGGLE_OPAQUE_FALLBACK":
      return { ...state, opaqueFallback: action.value ?? !state.opaqueFallback };

    case "TOGGLE_REDUCED_MOTION":
      return { ...state, reducedMotion: action.value ?? !state.reducedMotion };

    case "TOGGLE_PLAY": {
      const playing = !state.playing;
      return {
        ...state,
        playing,
        ...updateLimiterTelemetry(state, state.volumePct, playing, playing ? 300 : 650),
      };
    }

    case "PLAY_TRACK": {
      const target = state.tracks.find((t) => t.id === action.trackId);
      if (!target) return state;
      return {
        ...state,
        currentTrackId: target.id,
        playing: true,
        positionMs: 1_500,
        queueRev: state.queueRev + 1,
        lyricsManualScrollOffsetRatio: 0,
        lyricsManualScrollMsRemaining: 0,
        contextMenu: null,
        ...updateLimiterTelemetry(state, state.volumePct, true, 300),
      };
    }

    case "PLAY_COLLECTION": {
      const col = state.collections.find((c) => c.id === action.collectionId);
      if (!col || col.trackIds.length === 0) return state;
      const ordered = action.shuffle
        ? [...col.trackIds].reverse()
        : [...col.trackIds];
      const [first, ...rest] = ordered;
      let nextId = state.nextQueueInstanceId;
      const nextQueue: QueueEntry[] = rest.map((trackId) => ({
        instanceId: nextId++,
        trackId,
      }));
      return {
        ...state,
        currentTrackId: first,
        playing: true,
        positionMs: 1_500,
        shuffle: Boolean(action.shuffle),
        queue: nextQueue,
        nextQueueInstanceId: nextId,
        queueRev: state.queueRev + 1,
        lyricsManualScrollOffsetRatio: 0,
        lyricsManualScrollMsRemaining: 0,
        ...updateLimiterTelemetry(state, state.volumePct, true, 300),
      };
    }

    case "NEXT_TRACK": {
      if (state.queue.length > 0) {
        const [head, ...tail] = state.queue;
        return {
          ...state,
          currentTrackId: head.trackId,
          queue: tail,
          queueRev: state.queueRev + 1,
          positionMs: 1_500,
          playing: true,
          lyricsManualScrollOffsetRatio: 0,
          lyricsManualScrollMsRemaining: 0,
          ...updateLimiterTelemetry(state, state.volumePct, true, 300),
        };
      }
      const idx = state.tracks.findIndex((t) => t.id === state.currentTrackId);
      const nextTrack = state.tracks[(idx + 1) % state.tracks.length];
      return {
        ...state,
        currentTrackId: nextTrack.id,
        positionMs: 1_500,
        playing: true,
        queueRev: state.queueRev + 1,
        lyricsManualScrollOffsetRatio: 0,
        lyricsManualScrollMsRemaining: 0,
      };
    }

    case "PREV_TRACK": {
      if (state.positionMs > 5_000) {
        return { ...state, positionMs: 0 };
      }
      const idx = state.tracks.findIndex((t) => t.id === state.currentTrackId);
      const prevTrack =
        state.tracks[(idx - 1 + state.tracks.length) % state.tracks.length];
      return {
        ...state,
        currentTrackId: prevTrack.id,
        positionMs: 1_500,
        playing: true,
        queueRev: state.queueRev + 1,
      };
    }

    case "SEEK_MS": {
      const track = getActiveTrack(state);
      const clamped = Math.max(0, Math.min(track.durationMs, Math.round(action.positionMs)));
      const jumpDeltaMs = Math.abs(clamped - state.positionMs);
      // Large seek (>1.5 viewports ~ >= 12s) snaps immediately without spring lag.
      const snapped = jumpDeltaMs >= 12_000;
      return {
        ...state,
        positionMs: clamped,
        lyricsManualScrollOffsetRatio: 0,
        lyricsManualScrollMsRemaining: 0,
        lyricsLastSeekSnapped: snapped,
      };
    }

    case "TICK_PLAYBACK": {
      const track = getActiveTrack(state);
      const nextPos = state.playing
        ? Math.min(track.durationMs, state.positionMs + action.deltaMs)
        : state.positionMs;
      const nextManualMs = Math.max(0, state.lyricsManualScrollMsRemaining - action.deltaMs);
      const nextOffset = nextManualMs === 0 ? 0 : state.lyricsManualScrollOffsetRatio;
      let nextToast = state.undoToast;
      if (nextToast && !nextToast.pausedOnHover) {
        const rem = nextToast.remainingMs - action.deltaMs;
        nextToast = rem <= 0 ? null : { ...nextToast, remainingMs: rem };
      }
      return {
        ...state,
        positionMs: nextPos,
        lyricsManualScrollMsRemaining: nextManualMs,
        lyricsManualScrollOffsetRatio: nextOffset,
        undoToast: nextToast,
        ...updateLimiterTelemetry(state, state.volumePct, state.playing, action.deltaMs),
      };
    }

    case "TOGGLE_SHUFFLE":
      return { ...state, shuffle: !state.shuffle };

    case "CYCLE_REPEAT": {
      const order: AppState["repeat"][] = ["off", "all", "one"];
      const next = order[(order.indexOf(state.repeat) + 1) % order.length];
      return { ...state, repeat: next };
    }

    case "TOGGLE_QUEUE":
      return { ...state, queueOpen: action.open ?? !state.queueOpen };

    case "QUEUE_ADD": {
      const entry: QueueEntry = {
        instanceId: state.nextQueueInstanceId,
        trackId: action.trackId,
      };
      const nextQueue = action.playNext
        ? [entry, ...state.queue]
        : [...state.queue, entry];
      return {
        ...state,
        queue: nextQueue,
        nextQueueInstanceId: state.nextQueueInstanceId + 1,
        queueRev: state.queueRev + 1,
        contextMenu: null,
      };
    }

    case "QUEUE_MOVE": {
      const idx = state.queue.findIndex((q) => q.instanceId === action.instanceId);
      if (idx === -1) return state;
      const targetIdx = action.direction === "up" ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= state.queue.length) return state;
      const next = [...state.queue];
      const [item] = next.splice(idx, 1);
      next.splice(targetIdx, 0, item);
      return { ...state, queue: next, queueRev: state.queueRev + 1 };
    }

    case "QUEUE_REMOVE": {
      const idx = state.queue.findIndex((q) => q.instanceId === action.instanceId);
      if (idx === -1) return state;
      const removed = state.queue[idx];
      const track = state.tracks.find((t) => t.id === removed.trackId);
      const next = state.queue.filter((q) => q.instanceId !== action.instanceId);
      return {
        ...state,
        queue: next,
        queueRev: state.queueRev + 1,
        undoToast: {
          id: state.nextQueueInstanceId + 1000,
          kind: "queue_remove",
          message: `Removed "${track?.title ?? removed.trackId}" from queue`,
          removedItem: { entry: removed, index: idx },
          pausedOnHover: false,
          remainingMs: 6000,
        },
      };
    }

    case "QUEUE_CLEAR":
      return { ...state, queue: [], queueRev: state.queueRev + 1 };

    case "TRIGGER_SPONSORBLOCK_SKIP": {
      const track = getActiveTrack(state);
      const prev = state.positionMs;
      const target = Math.max(0, Math.min(track.durationMs, action.skipToMs));
      return {
        ...state,
        positionMs: target,
        undoToast: {
          id: state.nextQueueInstanceId + 2000,
          kind: "sponsorblock_skip",
          message: `Skipped non-music segment (${formatTimeMs(prev)} → ${formatTimeMs(target)})`,
          previousPositionMs: prev,
          pausedOnHover: false,
          remainingMs: 6000,
        },
      };
    }

    case "UNDO_TOAST_ACTION": {
      if (!state.undoToast) return state;
      if (state.undoToast.kind === "queue_remove" && state.undoToast.removedItem) {
        const { entry, index } = state.undoToast.removedItem;
        const next = [...state.queue];
        next.splice(Math.min(index, next.length), 0, entry);
        return {
          ...state,
          queue: next,
          queueRev: state.queueRev + 1,
          undoToast: null,
        };
      }
      if (
        state.undoToast.kind === "sponsorblock_skip" &&
        typeof state.undoToast.previousPositionMs === "number"
      ) {
        return {
          ...state,
          positionMs: state.undoToast.previousPositionMs,
          undoToast: null,
        };
      }
      return { ...state, undoToast: null };
    }

    case "TOAST_HOVER":
      if (!state.undoToast) return state;
      return {
        ...state,
        undoToast: { ...state.undoToast, pausedOnHover: action.hovered },
      };

    case "DISMISS_TOAST":
      return { ...state, undoToast: null };

    case "SET_VOLUME": {
      const target = action.bypassDetent
        ? Math.max(0, Math.min(200, Math.round(action.pct)))
        : snapVolumeWithDetent(action.pct);

      const confirmed = Boolean(state.boostConfirmedByDevice[state.activeDeviceId]);
      // First deliberate crossing >150% opens the safety warning dialog before committing.
      if (target > 150 && state.volumePct <= 150 && !confirmed) {
        return {
          ...state,
          pendingBoostTargetPct: target,
          safetyWarningOpen: true,
        };
      }

      return {
        ...state,
        volumePct: target,
        deviceSwitchNotice: null,
        ...updateLimiterTelemetry(state, target, state.playing, 300),
      };
    }

    case "RESET_VOLUME_UNITY":
      return {
        ...state,
        volumePct: 100,
        pendingBoostTargetPct: null,
        safetyWarningOpen: false,
        ...updateLimiterTelemetry(state, 100, state.playing, 650),
      };

    case "CONFIRM_BOOST_SAFETY": {
      const target = state.pendingBoostTargetPct ?? 160;
      const updatedConfirm = {
        ...state.boostConfirmedByDevice,
        [state.activeDeviceId]: true,
      };
      return {
        ...state,
        volumePct: target,
        pendingBoostTargetPct: null,
        safetyWarningOpen: false,
        boostConfirmedByDevice: updatedConfirm,
        ...updateLimiterTelemetry(state, target, state.playing, 300),
      };
    }

    case "CANCEL_BOOST_SAFETY":
      return {
        ...state,
        pendingBoostTargetPct: null,
        safetyWarningOpen: false,
      };

    case "TOGGLE_DEVICE_BOOST_OPT_IN": {
      const devices = state.devices.map((d) =>
        d.deviceId === action.deviceId ? { ...d, boostOptIn: !d.boostOptIn } : d,
      );
      return { ...state, devices };
    }

    case "SWITCH_AUDIO_DEVICE": {
      const target = state.devices.find((d) => d.deviceId === action.deviceId);
      if (!target) return state;
      const clampedVol = Math.min(state.volumePct, 100);
      const didClamp = state.volumePct > 100;
      return {
        ...state,
        activeDeviceId: target.deviceId,
        volumePct: clampedVol,
        pendingBoostTargetPct: null,
        safetyWarningOpen: false,
        deviceSwitchNotice: didClamp
          ? `Switched to ${target.name} — boost clamped to 100% before unmute`
          : `Switched audio output to ${target.name}`,
        ...updateLimiterTelemetry(state, clampedVol, state.playing, 650),
      };
    }

    case "LYRICS_MANUAL_SCROLL":
      return {
        ...state,
        lyricsManualScrollOffsetRatio: action.offsetRatio,
        lyricsManualScrollMsRemaining: LAYOUT.lyricsManualHysteresisMs,
      };

    case "LYRICS_RESUME_SYNC":
      return {
        ...state,
        lyricsManualScrollOffsetRatio: 0,
        lyricsManualScrollMsRemaining: 0,
      };

    case "LYRICS_TOGGLE_TRANSLATION":
      return { ...state, lyricsShowTranslation: !state.lyricsShowTranslation };

    case "SET_EMPTY_LIBRARY_MODE":
      return { ...state, emptyLibraryMode: action.empty };

    case "SET_LIBRARY_TAB":
      return { ...state, libraryTab: action.tab };

    case "ADD_LOCAL_FOLDER": {
      const nextFolder: LocalFolderFixture = {
        id: `fld-${state.folders.length + 1}`,
        displayName: action.displayName,
        location: action.location,
        state: "Ready",
        safStatus: "Persisted",
        trackCount: 16,
        playlistCount: 1,
        lrcCount: 14,
      };
      return {
        ...state,
        emptyLibraryMode: false,
        folders: [...state.folders, nextFolder],
      };
    }

    case "PROMPT_REMOVE_FOLDER":
      return { ...state, removeFolderModalId: action.folderId };

    case "CONFIRM_REMOVE_FOLDER": {
      if (!state.removeFolderModalId) return state;
      const remaining = state.folders.filter((f) => f.id !== state.removeFolderModalId);
      return {
        ...state,
        folders: remaining,
        removeFolderModalId: null,
        emptyLibraryMode: remaining.length === 0 ? true : state.emptyLibraryMode,
      };
    }

    case "SIMULATE_SAF_REVOKE":
      return {
        ...state,
        folders: state.folders.map((f) =>
          f.id === action.folderId
            ? { ...f, state: "PermissionRevoked", safStatus: "Revoked" }
            : f,
        ),
      };

    case "REGRANT_SAF_FOLDER":
      return {
        ...state,
        folders: state.folders.map((f) =>
          f.id === action.folderId
            ? { ...f, state: "Ready", safStatus: "Persisted" }
            : f,
        ),
      };

    case "SET_SEARCH_QUERY":
      return {
        ...state,
        searchQuery: action.query,
        searchStatus: action.query.trim().length > 0 ? "loaded" : "idle",
      };

    case "SET_SEARCH_COMPOSING":
      return { ...state, searchComposing: action.composing };

    case "SET_SEARCH_SCOPE":
      return { ...state, searchScope: action.scope };

    case "SET_SEARCH_STATUS":
      return { ...state, searchStatus: action.status };

    case "OPEN_CONTEXT_MENU":
      return { ...state, contextMenu: action.menu };

    case "PIN_OFFLINE_TRACK": {
      const track = state.tracks.find((t) => t.id === action.trackId);
      if (!track) return state;
      const neededBytes = action.sizeBytes ?? 35_000_000;
      const usedBytes = state.downloads.reduce((acc, d) => acc + d.totalBytes, 0);
      const availableBytes = Math.max(0, state.quotaLimitBytes - usedBytes);
      if (neededBytes > availableBytes) {
        return {
          ...state,
          contextMenu: null,
          quotaPrompt: {
            trackId: track.id,
            trackTitle: track.title,
            neededBytes,
            availableBytes,
          },
        };
      }
      const nextItem: OfflineDownloadFixture = {
        itemId: `dl-${state.downloads.length + 1}`,
        trackId: track.id,
        title: track.title,
        artist: track.artist,
        pool: "ExplicitlyRetained",
        state: "Available",
        downloadedBytes: neededBytes,
        totalBytes: neededBytes,
        hasPartFile: false,
        referencedInDb: true,
        ageHours: 0,
        lastAccessSeq: 99,
      };
      return {
        ...state,
        contextMenu: null,
        downloads: [...state.downloads, nextItem],
        quotaPrompt: null,
      };
    }

    case "UNPIN_OFFLINE_ITEM":
      return {
        ...state,
        downloads: state.downloads.filter((d) => d.itemId !== action.itemId),
      };

    case "TOGGLE_PAUSE_DOWNLOAD":
      return {
        ...state,
        downloads: state.downloads.map((d) =>
          d.itemId === action.itemId
            ? { ...d, state: d.state === "Paused" ? "Downloading" : "Paused" }
            : d,
        ),
      };

    case "SWEEP_OFFLINE_PARTS": {
      // Never delete referenced paused .part files even when ageHours > 24h.
      const retainedParts = state.downloads.filter((d) => d.hasPartFile && d.referencedInDb);
      const cleaned = state.downloads.filter((d) => !(d.hasPartFile && !d.referencedInDb));
      return {
        ...state,
        downloads: cleaned,
        offlineSweepNotice: `Orphan sweep complete: preserved ${retainedParts.length} referenced .part download(s) safely.`,
      };
    }

    case "EVICT_EPHEMERAL_AND_RETRY": {
      if (!state.quotaPrompt) return state;
      const ephemeral = state.downloads
        .filter((d) => d.pool === "EphemeralCache")
        .sort((a, b) => a.lastAccessSeq - b.lastAccessSeq);
      const nextDownloads = [...state.downloads];
      let used = nextDownloads.reduce((acc, d) => acc + d.totalBytes, 0);
      for (const candidate of ephemeral) {
        if (state.quotaLimitBytes - used >= state.quotaPrompt.neededBytes) break;
        const idx = nextDownloads.findIndex((d) => d.itemId === candidate.itemId);
        if (idx !== -1) {
          used -= nextDownloads[idx].totalBytes;
          nextDownloads.splice(idx, 1);
        }
      }
      const available = Math.max(0, state.quotaLimitBytes - used);
      if (available < state.quotaPrompt.neededBytes) {
        return {
          ...state,
          downloads: nextDownloads,
          quotaPrompt: { ...state.quotaPrompt, availableBytes: available },
          offlineSweepNotice:
            "ExplicitlyRetained downloads were never evicted. Free space or raise quota to continue.",
        };
      }
      const track = state.tracks.find((t) => t.id === state.quotaPrompt!.trackId);
      const pinned: OfflineDownloadFixture = {
        itemId: `dl-pin-${nextDownloads.length + 1}`,
        trackId: state.quotaPrompt.trackId,
        title: track?.title ?? state.quotaPrompt.trackTitle,
        artist: track?.artist ?? "Local",
        pool: "ExplicitlyRetained",
        state: "Available",
        downloadedBytes: state.quotaPrompt.neededBytes,
        totalBytes: state.quotaPrompt.neededBytes,
        hasPartFile: false,
        referencedInDb: true,
        ageHours: 0,
        lastAccessSeq: 100,
      };
      return {
        ...state,
        downloads: [...nextDownloads, pinned],
        quotaPrompt: null,
        offlineSweepNotice: `Evicted EphemeralCache LRU entries only; pinned "${pinned.title}" without touching ExplicitlyRetained items.`,
      };
    }

    case "DISMISS_QUOTA_PROMPT":
      return { ...state, quotaPrompt: null };

    case "SET_SETTINGS_SECTION":
      return { ...state, settingsSection: action.section };

    case "SET_AUTH_MODE":
      return {
        ...state,
        authMode: action.mode,
        accountNotice:
          action.mode === "AnonymousOnly"
            ? "AnonymousOnly active — account cookies & Brand Account writes isolated."
            : "Authenticated mode active.",
      };

    case "SELECT_BRAND_ACCOUNT": {
      const target = state.accounts[action.index];
      if (!target) return state;
      if (target.pageId === "brand-offline-test") {
        const current = state.accounts[state.activeAccountIndex];
        return {
          ...state,
          accountNotice: `Brand Account switch failed (network unreachable) — atomically rolled back to ${current.displayName} (authuser=${current.authUser}, pageId=${current.pageId}).`,
        };
      }
      return {
        ...state,
        activeAccountIndex: action.index,
        accountNotice: `Switched to ${target.displayName} (authuser=${target.authUser}, pageId=${target.pageId}).`,
      };
    }

    case "SET_IMPORT_SOURCE":
      return {
        ...state,
        importSourceKind: action.kind,
        importRawText:
          action.rawText ?? (action.kind === "opml" ? SAMPLE_OPML_XML : SAMPLE_NEWPIPE_JSON),
        importPreview: null,
      };

    case "PREVIEW_IMPORT":
      return {
        ...state,
        importPreview: buildImportPreview(
          state.importSourceKind,
          state.importRawText,
          state.importedChannelIds,
        ),
      };

    case "APPLY_IMPORT": {
      if (!state.importPreview || state.importPreview.applied) return state;
      const newIds = state.importPreview.entries
        .filter((e) => !e.duplicateInInput && !e.alreadyPresent)
        .map((e) => e.channelId);
      return {
        ...state,
        importedChannelIds: [...state.importedChannelIds, ...newIds],
        importPreview: { ...state.importPreview, applied: true },
      };
    }

    case "ENTER_VIDEO_WATCH":
      return {
        ...state,
        route: "video_watch",
        playing: false,
        videoWatch: {
          ...state.videoWatch,
          active: true,
          playing: true,
          savedMusicPlaying: state.playing,
          savedQueueRev: state.queueRev,
          lastRestoreMessage: null,
        },
      };

    case "VIDEO_WATCH_TOGGLE_PLAY":
      return {
        ...state,
        videoWatch: { ...state.videoWatch, playing: !state.videoWatch.playing },
      };

    case "VIDEO_WATCH_TOGGLE_CAPTIONS":
      return {
        ...state,
        videoWatch: {
          ...state.videoWatch,
          captionsEnabled: !state.videoWatch.captionsEnabled,
        },
      };

    case "VIDEO_WATCH_SELECT_CHAPTER": {
      const chap = SAMPLE_VIDEO_WATCH.chapters[action.index];
      if (!chap) return state;
      return {
        ...state,
        videoWatch: {
          ...state.videoWatch,
          activeChapterIndex: action.index,
          positionMs: chap.startMs,
        },
      };
    }

    case "EXIT_VIDEO_WATCH": {
      const queueUnchanged = state.queueRev === state.videoWatch.savedQueueRev;
      const shouldRestoreMusic = queueUnchanged && state.videoWatch.savedMusicPlaying;
      return {
        ...state,
        route: "now_playing",
        playing: shouldRestoreMusic ? true : state.playing,
        videoWatch: {
          ...state.videoWatch,
          active: false,
          playing: false,
          lastRestoreMessage: queueUnchanged
            ? shouldRestoreMusic
              ? "Exited Video Watch (AnonymousOnly) — restored previous music playback (queue unchanged)."
              : "Exited Video Watch (AnonymousOnly) — music remained paused."
            : "Exited Video Watch — music not auto-resumed because queue changed during lease.",
        },
      };
    }

    case "SET_UPDATE_CHANNEL":
      return {
        ...state,
        updater: { ...state.updater, channel: action.channel },
      };

    case "SET_UPDATE_POLICY":
      return {
        ...state,
        updater: {
          ...state.updater,
          policy: action.policy,
          // N35: manual-only issues ZERO scheduled update requests while preserving channel!
          scheduledChecksCount: action.policy === "manual-only" ? 0 : 1,
        },
      };

    case "SIMULATE_UPDATE_STATE": {
      const version = state.updater.currentVersion;
      const isRollback = action.state === "rolled_back";
      return {
        ...state,
        updater: {
          ...state.updater,
          state: action.state,
          progressPct:
            action.state === "downloading"
              ? 64
              : action.state === "ready" || action.state === "focused"
                ? 100
                : 0,
          rolledBackFrom: isRollback ? state.updater.targetVersion : null,
          recoveryNotice: isRollback
            ? `Preet returned to version ${version} because the update couldn't start. Your library and queue are intact.`
            : null,
        },
      };
    }

    case "FOCUS_UPDATE_PILL":
      if (state.updater.state !== "ready" && state.updater.state !== "focused") {
        return state;
      }
      return {
        ...state,
        updater: { ...state.updater, state: "focused" },
      };

    case "TRIGGER_UPDATE_RESTART":
      if (state.updater.state !== "ready" && state.updater.state !== "focused") {
        return state;
      }
      return {
        ...state,
        updater: { ...state.updater, state: "restarting" },
      };

    case "DISMISS_ROLLBACK_NOTICE":
      return {
        ...state,
        updater: {
          ...state.updater,
          state: "absent",
          recoveryNotice: null,
          rolledBackFrom: null,
        },
      };

    case "SET_DAEMON_STATE":
      return { ...state, daemon: action.daemon };
  }
}

export interface KeyEventLike {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  targetIsInput?: boolean;
}

/**
 * Global keyboard shortcuts matching Astra's desktop shell contract:
 * Space (play/pause), ←/→ (±5s), ↑/↓ (±5% volume), 0 (reset 100%), L (lyrics),
 * Q (queue), / (search), Cmd/Ctrl+Shift+U (focus update pill without restarting),
 * 1–5 (quick-switch Studio / Paper / Nocturne / Sleeve / Blood).
 */
export function mapKeyboardShortcut(
  state: AppState,
  event: KeyEventLike,
): AppAction | null {
  if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === "u") {
    return { type: "FOCUS_UPDATE_PILL" };
  }
  if (event.targetIsInput) return null;

  switch (event.key) {
    case " ":
      return { type: "TOGGLE_PLAY" };
    case "ArrowLeft":
      return { type: "SEEK_MS", positionMs: state.positionMs - 5_000 };
    case "ArrowRight":
      return { type: "SEEK_MS", positionMs: state.positionMs + 5_000 };
    case "ArrowUp":
      return { type: "SET_VOLUME", pct: state.volumePct + 5, bypassDetent: true };
    case "ArrowDown":
      return { type: "SET_VOLUME", pct: state.volumePct - 5, bypassDetent: true };
    case "0":
      return { type: "RESET_VOLUME_UNITY" };
    case "l":
    case "L":
      return { type: "NAVIGATE", route: state.route === "lyrics" ? "now_playing" : "lyrics" };
    case "q":
    case "Q":
      return { type: "TOGGLE_QUEUE" };
    case "/":
      return { type: "NAVIGATE", route: "search" };
    case "1":
      return { type: "SELECT_THEME", themeId: "studio" };
    case "2":
      return { type: "SELECT_THEME", themeId: "paper" };
    case "3":
      return { type: "SELECT_THEME", themeId: "nocturne" };
    case "4":
      return { type: "SELECT_THEME", themeId: "sleeve" };
    case "5":
      return { type: "SELECT_THEME", themeId: "blood" };
    default:
      return null;
  }
}

export interface AppStore {
  getState: () => AppState;
  dispatch: (action: AppAction) => AppState;
  subscribe: (listener: (state: AppState) => void) => () => void;
  getThemesFiltered: () => typeof ALL_THEMES;
}

export function createStore(initial: AppState = createInitialState()): AppStore {
  let current = initial;
  const listeners = new Set<(state: AppState) => void>();

  return {
    getState: () => current,
    dispatch: (action: AppAction) => {
      current = reduceState(current, action);
      for (const listener of listeners) {
        listener(current);
      }
      return current;
    },
    subscribe: (listener: (state: AppState) => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getThemesFiltered: () => {
      const f = current.themeFilter;
      return ALL_THEMES.filter((t) => {
        if (f === "all") return true;
        if (f === "dark") return t.hasDark;
        if (f === "light") return t.hasLight;
        if (f === "dual") return t.hasDark && t.hasLight;
        if (f === "installed") return current.installedThemeIds.includes(t.id);
        return true;
      });
    },
  };
}

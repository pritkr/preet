/**
 * Pure headless model for Preet's Music Video Watch View & Audio/Video Mode.
 * Zero `"nsh"` imports so all logic is directly unit-testable under `bun test`.
 * Zero raw hex literals; UI consumes semantic tokens from `ResolvedTheme`.
 */

export type MediaPlaybackMode = "audio" | "video";

export type VideoQuality =
  | "auto"
  | "360p"
  | "480p"
  | "720p"
  | "1080p"
  | "1440p"
  | "2160p";

export type VideoStreamStatus =
  | "idle"
  | "loading"
  | "ready"
  | "unavailable"
  | "error";

export type VideoRailTab = "related" | "up_next" | "details";

export type SponsorBlockCategory =
  | "sponsor"
  | "intro"
  | "outro"
  | "selfpromo"
  | "interaction"
  | "music_offtopic";

export interface VideoMetadata {
  readonly videoId: string;
  readonly title: string;
  readonly artist: string;
  readonly artistId?: string;
  readonly artworkUrl?: string;
  readonly streamUrl?: string;
  readonly durationMs?: number;
  readonly viewCount?: number;
  readonly publishLabel?: string;
  readonly description?: string;
  readonly isOfficialVideo?: boolean;
  readonly subscribed?: boolean;
  readonly liked?: boolean;
  readonly saved?: boolean;
}

export interface RelatedVideoItem {
  readonly videoId: string;
  readonly title: string;
  readonly artist: string;
  readonly artworkUrl?: string;
  readonly durationMs?: number;
  readonly viewCount?: number;
  readonly isOfficialVideo?: boolean;
}

export interface VideoPrefs {
  readonly quality: VideoQuality;
  readonly captionsEnabled: boolean;
  readonly captionsLang: string;
  readonly sponsorBlockEnabled: boolean;
  readonly sponsorBlockCategories: readonly SponsorBlockCategory[];
  readonly autoSwitchOfficialVideo: boolean;
  readonly preferredMode: MediaPlaybackMode;
  readonly playbackRate?: number;
  readonly preservePitch?: boolean;
}

export interface VideoFallbackDescriptor {
  readonly canPlayVideo: boolean;
  readonly effectiveMode: MediaPlaybackMode;
  readonly showFallbackBanner: boolean;
  readonly badge: string;
  readonly reason: string;
  readonly ctaLabel: string;
  readonly canRetry: boolean;
}

export interface ToggleMediaModeResult {
  readonly nextMode: MediaPlaybackMode;
  readonly showFallbackNotice: boolean;
  readonly noticeMessage: string | null;
}

export const VIDEO_QUALITY_ORDER: readonly VideoQuality[] = [
  "auto",
  "360p",
  "480p",
  "720p",
  "1080p",
  "1440p",
  "2160p",
] as const;

export const VIDEO_QUALITY_LABELS: Readonly<Record<VideoQuality, string>> = {
  auto: "Auto",
  "360p": "360p",
  "480p": "480p",
  "720p": "720p HD",
  "1080p": "1080p HD",
  "1440p": "1440p QHD",
  "2160p": "4K 2160p",
};

export const DEFAULT_SPONSORBLOCK_CATEGORIES: readonly SponsorBlockCategory[] = [
  "sponsor",
  "intro",
  "outro",
  "music_offtopic",
] as const;

export const SPONSORBLOCK_CATEGORY_LABELS: Readonly<Record<SponsorBlockCategory, string>> = {
  sponsor: "Sponsor",
  intro: "Intro",
  outro: "Outro",
  selfpromo: "Self-promo",
  interaction: "Reminders",
  music_offtopic: "Non-music",
};

export const MIN_PLAYBACK_RATE = 0.25;

export const MAX_PLAYBACK_RATE = 3.0;

export const DEFAULT_PLAYBACK_RATE = 1.0;

export const PLAYBACK_RATE_PRESETS: readonly number[] = [
  0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3,
] as const;

export const DEFAULT_VIDEO_PREFS: VideoPrefs = {
  quality: "auto",
  captionsEnabled: false,
  captionsLang: "en",
  sponsorBlockEnabled: true,
  sponsorBlockCategories: DEFAULT_SPONSORBLOCK_CATEGORIES,
  autoSwitchOfficialVideo: false,
  preferredMode: "video",
  playbackRate: DEFAULT_PLAYBACK_RATE,
  preservePitch: true,
};

const VALID_QUALITIES: Readonly<Record<string, VideoQuality>> = {
  auto: "auto",
  "360p": "360p",
  "480p": "480p",
  "720p": "720p",
  "1080p": "1080p",
  "1440p": "1440p",
  "2160p": "2160p",
};

const VALID_SPONSOR_CATEGORIES: Readonly<Record<string, SponsorBlockCategory>> = {
  sponsor: "sponsor",
  intro: "intro",
  outro: "outro",
  selfpromo: "selfpromo",
  interaction: "interaction",
  music_offtopic: "music_offtopic",
};

/**
 * Safely merges and validates VideoPrefs updates without throwing on bad input.
 */
export function normalizeVideoPrefs(
  patch?: Partial<VideoPrefs>,
  base: VideoPrefs = DEFAULT_VIDEO_PREFS,
): VideoPrefs {
  if (!patch) return base;

  const quality: VideoQuality =
    typeof patch.quality === "string" &&
    Object.prototype.hasOwnProperty.call(VALID_QUALITIES, patch.quality)
      ? VALID_QUALITIES[patch.quality]
      : base.quality;

  const captionsEnabled =
    typeof patch.captionsEnabled === "boolean"
      ? patch.captionsEnabled
      : base.captionsEnabled;

  const captionsLang =
    typeof patch.captionsLang === "string" && patch.captionsLang.trim().length > 0
      ? patch.captionsLang.trim().toLowerCase()
      : base.captionsLang;

  const sponsorBlockEnabled =
    typeof patch.sponsorBlockEnabled === "boolean"
      ? patch.sponsorBlockEnabled
      : base.sponsorBlockEnabled;

  let sponsorBlockCategories = base.sponsorBlockCategories;
  if (Array.isArray(patch.sponsorBlockCategories)) {
    const seen = new Set<SponsorBlockCategory>();
    const clean: SponsorBlockCategory[] = [];
    for (let i = 0; i < patch.sponsorBlockCategories.length; i++) {
      const cat = patch.sponsorBlockCategories[i];
      if (
        typeof cat === "string" &&
        Object.prototype.hasOwnProperty.call(VALID_SPONSOR_CATEGORIES, cat)
      ) {
        const valid = VALID_SPONSOR_CATEGORIES[cat];
        if (!seen.has(valid)) {
          seen.add(valid);
          clean.push(valid);
        }
      }
    }
    sponsorBlockCategories = clean;
  }

  const autoSwitchOfficialVideo =
    typeof patch.autoSwitchOfficialVideo === "boolean"
      ? patch.autoSwitchOfficialVideo
      : base.autoSwitchOfficialVideo;

  const preferredMode: MediaPlaybackMode =
    patch.preferredMode === "audio" || patch.preferredMode === "video"
      ? patch.preferredMode
      : base.preferredMode;

  const playbackRate =
    typeof patch.playbackRate === "number"
      ? clampPlaybackRate(patch.playbackRate)
      : typeof base.playbackRate === "number"
        ? clampPlaybackRate(base.playbackRate)
        : DEFAULT_PLAYBACK_RATE;

  const preservePitch =
    typeof patch.preservePitch === "boolean"
      ? patch.preservePitch
      : typeof base.preservePitch === "boolean"
        ? base.preservePitch
        : true;

  return {
    quality,
    captionsEnabled,
    captionsLang,
    sponsorBlockEnabled,
    sponsorBlockCategories,
    autoSwitchOfficialVideo,
    preferredMode,
    playbackRate,
    preservePitch,
  };
}

/**
 * Clamps and rounds a playback rate into the supported 0.25x–3.0x range.
 * Non-finite or missing input falls back to the default 1.0x rate.
 */
export function clampPlaybackRate(rate: number): number {
  if (typeof rate !== "number" || !Number.isFinite(rate)) return DEFAULT_PLAYBACK_RATE;
  const clamped = Math.min(MAX_PLAYBACK_RATE, Math.max(MIN_PLAYBACK_RATE, rate));
  return Math.round(clamped * 100) / 100;
}

/**
 * Steps to the next higher or next lower preset relative to the current rate.
 * Already-at-bound values stay on the bound instead of wrapping.
 */
export function stepPlaybackRate(current: number, direction: 1 | -1): number {
  const clamped = clampPlaybackRate(current);
  if (direction === 1) {
    for (let i = 0; i < PLAYBACK_RATE_PRESETS.length; i++) {
      if (PLAYBACK_RATE_PRESETS[i] > clamped) return PLAYBACK_RATE_PRESETS[i];
    }
    return MAX_PLAYBACK_RATE;
  }
  for (let i = PLAYBACK_RATE_PRESETS.length - 1; i >= 0; i--) {
    if (PLAYBACK_RATE_PRESETS[i] < clamped) return PLAYBACK_RATE_PRESETS[i];
  }
  return MIN_PLAYBACK_RATE;
}

/**
 * Cycles to the next preset in PLAYBACK_RATE_PRESETS, wrapping back to the
 * slowest preset after the fastest one.
 */
export function cyclePlaybackRate(current: number): number {
  const clamped = clampPlaybackRate(current);
  for (let i = 0; i < PLAYBACK_RATE_PRESETS.length; i++) {
    if (PLAYBACK_RATE_PRESETS[i] > clamped) return PLAYBACK_RATE_PRESETS[i];
  }
  return PLAYBACK_RATE_PRESETS[0];
}

/**
 * Formats a playback rate for display, e.g. 1 -> "1×", 1.25 -> "1.25×", 0.5 -> "0.5×".
 */
export function formatPlaybackRate(rate: number): string {
  return `${clampPlaybackRate(rate)}×`;
}

export interface PlaybackSpeedOption {
  readonly rate: number;
  readonly label: string;
  readonly isDefault: boolean;
  readonly selected: boolean;
}

export interface PlaybackSpeedState {
  readonly rate: number;
  readonly label: string;
  readonly isDefault: boolean;
  readonly canStepDown: boolean;
  readonly canStepUp: boolean;
  readonly preservePitch: boolean;
  readonly preservePitchLabel: string;
}

/**
 * Returns true when the clamped playback rate matches the default 1.0× speed.
 */
export function isDefaultPlaybackRate(rate: number): boolean {
  return Math.abs(clampPlaybackRate(rate) - DEFAULT_PLAYBACK_RATE) < 0.001;
}

/**
 * Toggles pitch preservation cleanly; missing values default to true (locked).
 */
export function togglePreservePitch(current: boolean | undefined): boolean {
  return !(current ?? true);
}

/**
 * Returns a concise UI label for the pitch-preservation toggle state.
 */
export function formatPreservePitchLabel(preservePitch: boolean | undefined): string {
  return (preservePitch ?? true) ? "Pitch lock" : "Pitch free";
}

/**
 * Builds the ordered 0.25×–3.0× preset list with active selection metadata.
 */
export function buildPlaybackSpeedOptions(currentRate: number): PlaybackSpeedOption[] {
  const clamped = clampPlaybackRate(currentRate);
  return PLAYBACK_RATE_PRESETS.map((preset) => ({
    rate: preset,
    label: `${preset}×`,
    isDefault: preset === DEFAULT_PLAYBACK_RATE,
    selected: Math.abs(preset - clamped) < 0.001,
  }));
}

/**
 * Resolves display and step-boundary state for playback speed and pitch lock controls.
 */
export function resolvePlaybackSpeedState(
  rate?: number,
  preservePitch?: boolean,
): PlaybackSpeedState {
  const clamped = clampPlaybackRate(rate ?? DEFAULT_PLAYBACK_RATE);
  const locked = preservePitch ?? true;
  return {
    rate: clamped,
    label: formatPlaybackRate(clamped),
    isDefault: isDefaultPlaybackRate(clamped),
    canStepDown: clamped > MIN_PLAYBACK_RATE,
    canStepUp: clamped < MAX_PLAYBACK_RATE,
    preservePitch: locked,
    preservePitchLabel: formatPreservePitchLabel(locked),
  };
}

/**
 * Cycles through available video quality tiers cleanly.
 */
export function cycleVideoQuality(
  current: VideoQuality,
  available: readonly VideoQuality[] = VIDEO_QUALITY_ORDER,
): VideoQuality {
  const list = available.length > 0 ? available : VIDEO_QUALITY_ORDER;
  const idx = list.indexOf(current);
  if (idx === -1) return list[0];
  return list[(idx + 1) % list.length];
}

/**
 * Computes clean fallback behavior when a video stream is unavailable, errored, or loading.
 */
export function resolveVideoFallback(input: {
  readonly requestedMode: MediaPlaybackMode;
  readonly streamStatus: VideoStreamStatus;
  readonly unavailableReason?: string | null;
  readonly offline?: boolean;
}): VideoFallbackDescriptor {
  if (input.offline) {
    return {
      canPlayVideo: false,
      effectiveMode: "audio",
      showFallbackBanner: input.requestedMode === "video",
      badge: "Offline",
      reason: "Video streaming is unavailable offline. Playing cached audio instead.",
      ctaLabel: "Switch to Audio",
      canRetry: true,
    };
  }

  if (input.requestedMode === "audio") {
    return {
      canPlayVideo: input.streamStatus === "ready" || input.streamStatus === "loading",
      effectiveMode: "audio",
      showFallbackBanner: false,
      badge: input.streamStatus === "unavailable" ? "Audio Only" : "Audio Mode",
      reason:
        input.streamStatus === "unavailable"
          ? (input.unavailableReason?.trim() || "No music video stream is available for this track.")
          : "",
      ctaLabel: "Switch to Video",
      canRetry: input.streamStatus === "error",
    };
  }

  switch (input.streamStatus) {
    case "ready":
      return {
        canPlayVideo: true,
        effectiveMode: "video",
        showFallbackBanner: false,
        badge: "Music Video",
        reason: "",
        ctaLabel: "Switch to Audio",
        canRetry: false,
      };
    case "loading":
      return {
        canPlayVideo: false,
        effectiveMode: "video",
        showFallbackBanner: false,
        badge: "Loading Video",
        reason: "Preparing video stream…",
        ctaLabel: "Switch to Audio",
        canRetry: false,
      };
    case "unavailable":
      return {
        canPlayVideo: false,
        effectiveMode: "audio",
        showFallbackBanner: true,
        badge: "Audio Only",
        reason:
          input.unavailableReason?.trim() ||
          "Video stream is unavailable for this track. Continuing with high-quality audio.",
        ctaLabel: "Switch to Audio",
        canRetry: false,
      };
    case "error":
      return {
        canPlayVideo: false,
        effectiveMode: "audio",
        showFallbackBanner: true,
        badge: "Video Error",
        reason:
          input.unavailableReason?.trim() ||
          "Couldn't load the video stream right now. You can retry or switch to audio.",
        ctaLabel: "Switch to Audio",
        canRetry: true,
      };
    case "idle":
    default:
      return {
        canPlayVideo: false,
        effectiveMode: "audio",
        showFallbackBanner: false,
        badge: "Audio Mode",
        reason: "",
        ctaLabel: "Switch to Video",
        canRetry: true,
      };
  }
}

/**
 * Toggles Audio ↔ Video mode and emits a non-blocking notice if video is unavailable.
 */
export function toggleMediaMode(
  current: MediaPlaybackMode,
  streamStatus: VideoStreamStatus,
): ToggleMediaModeResult {
  const nextMode: MediaPlaybackMode = current === "audio" ? "video" : "audio";
  if (nextMode === "video" && streamStatus === "unavailable") {
    return {
      nextMode: "audio",
      showFallbackNotice: true,
      noticeMessage: "No video stream available for this track — staying in audio mode.",
    };
  }
  return {
    nextMode,
    showFallbackNotice: false,
    noticeMessage: null,
  };
}

/**
 * Formats view counts concisely (e.g. 1234 -> "1.2K", 2500000 -> "2.5M").
 */
export function formatViewCount(count: number | undefined): string {
  if (typeof count !== "number" || !Number.isFinite(count) || count < 0) return "";
  if (count >= 1_000_000_000) {
    const val = count / 1_000_000_000;
    return `${val >= 10 ? Math.round(val) : val.toFixed(1).replace(/\.0$/, "")}B views`;
  }
  if (count >= 1_000_000) {
    const val = count / 1_000_000;
    return `${val >= 10 ? Math.round(val) : val.toFixed(1).replace(/\.0$/, "")}M views`;
  }
  if (count >= 1_000) {
    const val = count / 1_000;
    return `${val >= 10 ? Math.round(val) : val.toFixed(1).replace(/\.0$/, "")}K views`;
  }
  return `${Math.floor(count)} views`;
}

/**
 * Formats video duration in milliseconds to M:SS or H:MM:SS.
 */
export function formatVideoDuration(ms: number | undefined): string {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return "0:00";
  const totalSec = Math.floor(ms / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const padSecs = secs < 10 ? `0${secs}` : String(secs);
  if (hours > 0) {
    const padMins = mins < 10 ? `0${mins}` : String(mins);
    return `${hours}:${padMins}:${padSecs}`;
  }
  return `${mins}:${padSecs}`;
}

// ---------------------------------------------------------------------------
// Chapter model helpers
// ---------------------------------------------------------------------------

export interface WatchChapter {
  readonly title: string;
  readonly startMs: number;
  readonly endMs?: number;
  readonly thumbnailUrl?: string;
}

function validChapterStart(chapter: WatchChapter | null | undefined): number | null {
  if (!chapter || typeof chapter !== "object") return null;
  const start = chapter.startMs;
  if (typeof start !== "number" || !Number.isFinite(start) || start < 0) return null;
  return start;
}

/**
 * Returns the index of the chapter containing `positionMs`.
 * Returns -1 for empty chapter lists, before the first chapter, invalid
 * positions, or positions after an explicit chapter `endMs` gap.
 */
export function findActiveChapterIndex(
  chapters: readonly WatchChapter[],
  positionMs: number,
): number {
  if (!Array.isArray(chapters) || chapters.length === 0) return -1;
  if (typeof positionMs !== "number" || !Number.isFinite(positionMs) || positionMs < 0) {
    return -1;
  }

  let active = -1;
  let activeStart = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < chapters.length; i++) {
    const start = validChapterStart(chapters[i]);
    if (start === null || start > positionMs) continue;
    if (start >= activeStart) {
      active = i;
      activeStart = start;
    }
  }
  if (active === -1) return -1;

  const chapter = chapters[active];
  if (
    typeof chapter.endMs === "number" &&
    Number.isFinite(chapter.endMs) &&
    chapter.endMs > activeStart &&
    positionMs >= chapter.endMs
  ) {
    return -1;
  }
  return active;
}

/**
 * Finds the adjacent chapter to jump to from `positionMs`:
 * offset 1 -> the next chapter starting strictly after `positionMs`;
 * offset -1 -> the chapter before the active one (or the last chapter starting
 * before `positionMs` when between chapters). Returns null at either edge.
 */
export function seekChapterByOffset(
  chapters: readonly WatchChapter[],
  positionMs: number,
  offset: 1 | -1,
): WatchChapter | null {
  if (!Array.isArray(chapters) || chapters.length === 0) return null;
  if (typeof positionMs !== "number" || !Number.isFinite(positionMs) || positionMs < 0) {
    return null;
  }

  if (offset === 1) {
    let best: WatchChapter | null = null;
    let bestStart = Number.POSITIVE_INFINITY;
    for (let i = 0; i < chapters.length; i++) {
      const chapter = chapters[i];
      const start = validChapterStart(chapter);
      if (start === null || start <= positionMs) continue;
      if (start < bestStart) {
        bestStart = start;
        best = chapter;
      }
    }
    return best;
  }

  const active = findActiveChapterIndex(chapters, positionMs);
  const activeStart = active !== -1 ? validChapterStart(chapters[active]) : null;
  const threshold = activeStart !== null ? activeStart : positionMs;

  let best: WatchChapter | null = null;
  let bestStart = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < chapters.length; i++) {
    const chapter = chapters[i];
    const start = validChapterStart(chapter);
    if (start === null || start >= threshold) continue;
    if (start > bestStart) {
      bestStart = start;
      best = chapter;
    }
  }
  return best;
}

export interface ChapterJumpModifiers {
  readonly control?: boolean;
  readonly alt?: boolean;
  readonly platform?: boolean;
  readonly meta?: boolean;
}

/**
 * Handles `[` (previous chapter) and `]` (next chapter) keyboard shortcuts.
 * Returns the target chapter or null for unrelated keys, modified chords, or edges.
 */
export function handleChapterJumpKey(
  key: string,
  chapters: readonly WatchChapter[],
  positionMs: number,
  modifiers?: ChapterJumpModifiers,
): WatchChapter | null {
  if (modifiers?.control || modifiers?.alt || modifiers?.platform || modifiers?.meta) {
    return null;
  }
  if (key === "[") return seekChapterByOffset(chapters, positionMs, -1);
  if (key === "]") return seekChapterByOffset(chapters, positionMs, 1);
  return null;
}

/**
 * Formats a hovered or scrubbed timeline tooltip label as `"M:SS"` or
 * `"M:SS · Chapter Title"` when a chapter covers the clamped position.
 */
export function formatTimelineTooltip(
  positionMs: number,
  chapters?: readonly WatchChapter[],
  durationMs?: number,
): string {
  const safeDuration =
    typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs > 0
      ? durationMs
      : undefined;
  let clampedMs =
    typeof positionMs === "number" && Number.isFinite(positionMs) && positionMs > 0
      ? positionMs
      : 0;
  if (safeDuration !== undefined && clampedMs > safeDuration) {
    clampedMs = safeDuration;
  }
  const timeLabel = formatVideoDuration(clampedMs);
  if (!Array.isArray(chapters) || chapters.length === 0) return timeLabel;

  const activeIdx = findActiveChapterIndex(chapters, clampedMs);
  if (activeIdx === -1) return timeLabel;
  const rawTitle = chapters[activeIdx]?.title;
  const title = typeof rawTitle === "string" ? rawTitle.trim() : "";
  return title.length > 0 ? `${timeLabel} · ${title}` : timeLabel;
}

/**
 * Deduplicates related videos and up-next items and excludes the active videoId.
 */
export function partitionRelatedVideos(
  related: readonly RelatedVideoItem[],
  upNext: readonly RelatedVideoItem[],
  currentVideoId?: string | null,
): { related: RelatedVideoItem[]; upNext: RelatedVideoItem[] } {
  const activeId = typeof currentVideoId === "string" ? currentVideoId.trim() : "";

  const cleanList = (list: readonly RelatedVideoItem[]): RelatedVideoItem[] => {
    const seen = new Set<string>();
    const out: RelatedVideoItem[] = [];
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (!item || typeof item.videoId !== "string") continue;
      const id = item.videoId.trim();
      if (!id || id === activeId || seen.has(id)) continue;
      seen.add(id);
      out.push(item);
    }
    return out;
  };

  return {
    related: cleanList(related),
    upNext: cleanList(upNext),
  };
}

/**
 * Builds a concise status label for SponsorBlock preference pill.
 */
export function getSponsorBlockStatusLabel(prefs: VideoPrefs): string {
  if (!prefs.sponsorBlockEnabled) return "SponsorBlock Off";
  const count = prefs.sponsorBlockCategories.length;
  if (count === 0) return "SponsorBlock Idle";
  return `SponsorBlock · ${count}`;
}

/**
 * Toggles a single SponsorBlock category cleanly without mutating input.
 */
export function toggleSponsorBlockCategory(
  categories: readonly SponsorBlockCategory[],
  category: SponsorBlockCategory,
): SponsorBlockCategory[] {
  const exists = categories.includes(category);
  if (exists) {
    return categories.filter((c) => c !== category);
  }
  return [...categories, category];
}


// ---------------------------------------------------------------------------
// Timestamp-preserving Song <-> Music Video switching state machine
// ---------------------------------------------------------------------------

export interface MediaSwitchState {
  readonly mode: MediaPlaybackMode;
  readonly positionMs: number;
  readonly isPlaying: boolean;
  readonly hasVideoStream: boolean;
  readonly pendingMode: MediaPlaybackMode | null;
  readonly fallbackNotice: string | null;
}

export interface MediaSwitchResult {
  readonly state: MediaSwitchState;
  readonly seekToMs: number;
  readonly preservePlaying: boolean;
  readonly switched: boolean;
  readonly noticeMessage: string | null;
}

function isMediaPlaybackMode(value: unknown): value is MediaPlaybackMode {
  return value === "audio" || value === "video";
}

function sanitizePositionMs(value: unknown, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return Math.floor(value);
  }
  return typeof fallback === "number" && Number.isFinite(fallback) && fallback >= 0
    ? Math.floor(fallback)
    : 0;
}

function sanitizeNotice(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Creates a normalized media switch state with safe defaults.
 */
export function createMediaSwitchState(init?: Partial<MediaSwitchState>): MediaSwitchState {
  const mode: MediaPlaybackMode = isMediaPlaybackMode(init?.mode) ? init.mode : "audio";
  const pendingMode: MediaPlaybackMode | null = isMediaPlaybackMode(init?.pendingMode)
    ? init.pendingMode
    : null;

  return {
    mode,
    positionMs: sanitizePositionMs(init?.positionMs, 0),
    isPlaying: typeof init?.isPlaying === "boolean" ? init.isPlaying : false,
    hasVideoStream: typeof init?.hasVideoStream === "boolean" ? init.hasVideoStream : false,
    pendingMode,
    fallbackNotice: sanitizeNotice(init?.fallbackNotice),
  };
}

/**
 * Switches between audio and video mode while preserving the exact timestamp and
 * play/pause state. Falls back cleanly to audio when video cannot be played.
 */
export function switchMediaModeWithPosition(
  state: MediaSwitchState,
  targetMode: MediaPlaybackMode,
  currentPositionMs: number,
  options?: {
    readonly isPlaying?: boolean;
    readonly streamStatus?: VideoStreamStatus;
    readonly offline?: boolean;
    readonly hasVideoStream?: boolean;
  },
): MediaSwitchResult {
  const currentMode: MediaPlaybackMode = isMediaPlaybackMode(state.mode) ? state.mode : "audio";
  const requestedMode: MediaPlaybackMode = isMediaPlaybackMode(targetMode)
    ? targetMode
    : currentMode;
  const safePositionMs = sanitizePositionMs(currentPositionMs, sanitizePositionMs(state.positionMs, 0));
  const nextPlaying =
    typeof options?.isPlaying === "boolean" ? options.isPlaying : state.isPlaying;
  const hasVideoStream =
    typeof options?.hasVideoStream === "boolean" ? options.hasVideoStream : state.hasVideoStream;
  const streamStatus = options?.streamStatus;
  const offline = options?.offline === true;

  const buildState = (
    mode: MediaPlaybackMode,
    pendingMode: MediaPlaybackMode | null,
    fallbackNotice: string | null,
  ): MediaSwitchState => ({
    mode,
    positionMs: safePositionMs,
    isPlaying: nextPlaying,
    hasVideoStream,
    pendingMode,
    fallbackNotice,
  });

  const blockedVideo =
    requestedMode === "video" &&
    (!hasVideoStream || streamStatus === "unavailable" || offline);

  if (blockedVideo) {
    const notice = offline
      ? "Video streaming is unavailable offline — continuing with audio."
      : streamStatus === "unavailable"
        ? "Video stream is unavailable for this track — continuing with audio."
        : "No video stream available for this track — continuing with audio.";
    return {
      state: buildState("audio", null, notice),
      seekToMs: safePositionMs,
      preservePlaying: nextPlaying,
      switched: currentMode !== "audio",
      noticeMessage: notice,
    };
  }

  if (requestedMode === currentMode) {
    return {
      state: buildState(currentMode, null, null),
      seekToMs: safePositionMs,
      preservePlaying: nextPlaying,
      switched: false,
      noticeMessage: null,
    };
  }

  const pendingMode: MediaPlaybackMode | null =
    streamStatus === "loading" && requestedMode === "video" ? "video" : null;

  return {
    state: buildState(requestedMode, pendingMode, null),
    seekToMs: safePositionMs,
    preservePlaying: nextPlaying,
    switched: true,
    noticeMessage: null,
  };
}

// ---------------------------------------------------------------------------
// SponsorBlock skip/undo banner state helpers
// ---------------------------------------------------------------------------

export interface SkipBannerState {
  readonly segmentUuid: string;
  readonly category: SponsorBlockCategory;
  readonly undoFromMs: number;
  readonly skippedToMs: number;
  readonly message: string;
}

export function formatSkipBannerMessage(category: SponsorBlockCategory): string {
  switch (category) {
    case "intro":
      return "Skipped non-music intro";
    case "outro":
      return "Skipped non-music outro";
    case "music_offtopic":
      return "Skipped non-music segment";
    case "sponsor":
      return "Skipped sponsor";
    case "selfpromo":
      return "Skipped self-promo";
    case "interaction":
      return "Skipped reminder";
    default:
      return "Skipped segment";
  }
}

export function createSkipBanner(
  segmentUuid: string,
  category: SponsorBlockCategory,
  undoFromMs: number,
  skippedToMs: number,
): SkipBannerState {
  const safeCategory: SponsorBlockCategory =
    typeof category === "string" &&
    Object.prototype.hasOwnProperty.call(VALID_SPONSOR_CATEGORIES, category)
      ? VALID_SPONSOR_CATEGORIES[category]
      : category;

  return {
    segmentUuid: typeof segmentUuid === "string" ? segmentUuid : "",
    category: safeCategory,
    undoFromMs: sanitizePositionMs(undoFromMs, 0),
    skippedToMs: sanitizePositionMs(skippedToMs, 0),
    message: formatSkipBannerMessage(safeCategory),
  };
}

/**
 * Undoes a skip and records the segment as skipped, preventing an infinite
 * re-skip loop when seeking back to the undo position.
 */
export function applyUndoSkip(
  banner: SkipBannerState,
  skippedIds: ReadonlySet<string>,
): { readonly seekToMs: number; readonly skippedIds: Set<string> } {
  const next = new Set<string>(skippedIds);
  const id = typeof banner.segmentUuid === "string" ? banner.segmentUuid : "";
  if (id.trim().length > 0) {
    next.add(id);
  }
  return {
    seekToMs: sanitizePositionMs(banner.undoFromMs, 0),
    skippedIds: next,
  };
}

// Session preferences implementing the frozen SessionPrefs v1 contract.
// Loads/saves validated SessionSettings and debounces queue persistence.

import { clampVolumePct, type ThemePreference } from "../model/player_model";
import { ALL_THEMES, type ThemeId } from "../themes";
import {
  DEFAULT_SESSION_SETTINGS,
  type HydratedSession,
  type SessionPrefs,
  type SessionSettings,
  type StoreClient,
  type StoredQueueSnapshot,
} from "../model/v1_contracts";

const QUEUE_PERSIST_DEBOUNCE_MS = 300;

export interface SessionPrefsDeps {
  store: StoreClient;
}

function isThemePreference(value: unknown): value is ThemePreference {
  return value === "system" || value === "studio_dark" || value === "paper_light";
}

export function sanitizeSessionSettings(raw: unknown, base: SessionSettings = DEFAULT_SESSION_SETTINGS): SessionSettings {
  const rec = raw !== null && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
  return {
    theme: isThemePreference(rec.theme) ? rec.theme : base.theme,
    reduceMotion: typeof rec.reduceMotion === "boolean" ? rec.reduceMotion : base.reduceMotion,
    boostEnabled: typeof rec.boostEnabled === "boolean" ? rec.boostEnabled : base.boostEnabled,
    volume: rec.volume !== undefined ? clampVolumePct(typeof rec.volume === "number" ? rec.volume : base.volume) : base.volume,
  };
}

export function createSessionPrefs(deps: SessionPrefsDeps): SessionPrefs {
  const { store } = deps;
  let settings: SessionSettings = { ...DEFAULT_SESSION_SETTINGS };
  let pendingQueue: StoredQueueSnapshot | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let savingSettings: Promise<void> = Promise.resolve();
  let flushingQueue: Promise<void> = Promise.resolve();
  let disposed = false;

  const clearTimer = (): void => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const flushQueue = async (): Promise<void> => {
    clearTimer();
    const snapshot = pendingQueue;
    pendingQueue = null;
    if (!snapshot) return;
    const run = flushingQueue.then(async () => {
      try {
        await store.saveQueue(snapshot);
      } catch {
        // Offline persistence is best effort.
      }
    });
    flushingQueue = run;
    await run;
  };

  return {
    async hydrate() {
      let loadedSettings: SessionSettings = { ...DEFAULT_SESSION_SETTINGS };
      try {
        const fetched = await store.getSettings();
        loadedSettings = sanitizeSessionSettings(fetched, DEFAULT_SESSION_SETTINGS);
      } catch {
        loadedSettings = { ...DEFAULT_SESSION_SETTINGS };
      }
      settings = loadedSettings;
      let queue: StoredQueueSnapshot | null = null;
      try {
        queue = await store.getQueue();
      } catch {
        queue = null;
      }
      return { settings: { ...settings }, queue };
    },

    getSettings: () => ({ ...settings }),

    async saveSettings(patch) {
      const merged = sanitizeSessionSettings(
        {
          ...settings,
          ...(patch.theme !== undefined ? { theme: patch.theme } : {}),
          ...(patch.reduceMotion !== undefined ? { reduceMotion: patch.reduceMotion } : {}),
          ...(patch.boostEnabled !== undefined ? { boostEnabled: patch.boostEnabled } : {}),
          ...(patch.volume !== undefined ? { volume: patch.volume } : {}),
        },
        settings,
      );
      settings = merged;
      const task = savingSettings.then(async () => {
        try {
          await store.saveSettings(merged);
        } catch {
          // Best effort persistence; in-memory settings remain updated.
        }
      });
      savingSettings = task;
      await task;
    },

    async persistQueue(snapshot) {
      if (disposed) return;
      pendingQueue = snapshot;
      clearTimer();
      timer = setTimeout(() => {
        timer = null;
        void flushQueue();
      }, QUEUE_PERSIST_DEBOUNCE_MS);
    },

    async flush() {
      await flushQueue();
      try {
        await flushingQueue;
        await savingSettings;
      } catch {
        // ignore
      }
    },

    dispose() {
      disposed = true;
      clearTimer();
      pendingQueue = null;
    },
  };
}

// ---------------------------------------------------------------------------
// Extended preferences (Aeri / ArchiveTune / ytm-rs compatible schema).
// Additive only: the frozen 4-key SessionSettings contract is untouched.
// ---------------------------------------------------------------------------

export type AccentColorId = "theme" | "terracotta" | "atlantic" | "olive" | "garnet" | "cobalt" | "graphite";
export type LyricsStyleId = "theme" | "editorial" | "minimal" | "karaoke" | "spotlight" | "classic";
export type LyricsLineWeightId = "theme" | "regular" | "medium" | "semibold" | "bold";
export type LyricsFontId = "app" | "system" | "devanagari" | "serif" | "mono";
export type EqPresetId =
  | "flat"
  | "bass_boost"
  | "treble_boost"
  | "vocal"
  | "rock"
  | "pop"
  | "jazz"
  | "classical"
  | "electronic"
  | "hip_hop"
  | "rnb"
  | "acoustic"
  | "custom";
export type SoundNormalizationMode = "off" | "quiet" | "normal" | "loud";
export type VolumeStepPct = 1 | 2 | 5 | 10;
export type HeadphoneCrossfeedMode = "off" | "subtle" | "medium" | "strong";
export type CrossfadeCurve = "equal_power" | "s_curve" | "linear";
/** Legacy name for the crossfade gain curve; kept for stored-pref compatibility. */
export type CrossfadeStyle = CrossfadeCurve;
export type VideoQuality = "360p" | "480p" | "720p" | "1080p" | "1440p" | "2160p";
export type LyricsSecondaryMode = "off" | "transliterate" | "translate";
export type BackgroundPresetId = "aurora" | "mesh" | "ribbon" | "lava" | "minimal" | "static" | "artwork";

/** Default Smart Radio exploration (0 = familiar, 1 = adventurous). */
export const DEFAULT_SMART_RADIO_EXPLORATION = 0.35;

export interface ThemesPreferences {
  activeThemeId: ThemeId;
  installedThemeIds: ThemeId[];
  accentColor: AccentColorId;
  accentColoredControls: boolean;
}

export interface AppearancePreferences {
  alwaysShowSeekKnob: boolean;
  centeredSearchBar: boolean;
  artistColumnInSongLists: boolean;
  animatedBackground: boolean;
  pauseWhenIdle: boolean;
  backgroundIntensityPct: number;
  backgroundSpeedPct: number;
  backgroundBrightnessPct: number;
  backgroundPreset: BackgroundPresetId;
  artworkColorReactive: boolean;
  artworkBlendPct: number;
  flatBackground: boolean;
  frostedGlass: boolean;
  /** Whether the first-run onboarding tour was completed or dismissed. */
  onboardingCompleted: boolean;
}

export interface LyricsPreferences {
  romanization: boolean;
  translation: boolean;
  /** Allow the multi-provider lyric fallback chain when the primary source misses. */
  lyricsFallbackEnabled: boolean;
  /** Secondary lyric line mode: off, transliterate (romanize), or translate. */
  lyricsSecondaryMode: LyricsSecondaryMode;
  translateInto: string;
  dontTranslateLanguages: string[];
  style: LyricsStyleId;
  textSizePct: number;
  lineWeight: LyricsLineWeightId;
  font: LyricsFontId;
  translationSizePct: number;
}

export interface EqualizerPreferences {
  enabled: boolean;
  preset: EqPresetId;
  bandsDb: readonly number[];
  preventClipping: boolean;
}

export interface SoundPreferences {
  normalization: SoundNormalizationMode;
  logarithmicVolume: boolean;
  volumeStepPct: VolumeStepPct;
  fadeWhenPausing: boolean;
  highQualityAudio: boolean;
  headphoneCrossfeed: HeadphoneCrossfeedMode;
  monoAudio: boolean;
  balance: number;
}

export interface PlaybackPreferences {
  autoplay: boolean;
  pickUpQueueFromOtherDevices: boolean;
  resumeOnOpen: boolean;
  shuffleOnlyUnplayedAlbumTracks: boolean;
  smartShuffle: boolean;
  /** Smart Radio exploration weight, clamped to 0..1. */
  smartRadioExploration: number;
  /** Publish Now Playing metadata to the OS media session (media keys/MPRIS). */
  osMediaSessionEnabled: boolean;
  /** Opt-in SponsorBlock skipping (privacy-preserving k-anonymity). */
  sponsorBlockEnabled: boolean;
  /** Opt-in Return YouTube Dislike estimates. */
  rydEnabled: boolean;
  gaplessPlayback: boolean;
  crossfadeEnabled: boolean;
  crossfadeLengthSec: number;
  /** Crossfade gain curve applied by audio engines. */
  crossfadeCurve: CrossfadeCurve;
  /** Legacy alias of `crossfadeCurve`; sanitizer keeps both in sync. */
  crossfadeStyle: CrossfadeStyle;
}

export interface MiniPlayerPreferences {
  switchWhenUnfocused: boolean;
  pillMode: boolean;
  autoHideControls: boolean;
  showLyricTranslations: boolean;
  keepPillExtendedInLyrics: boolean;
  pillOpacityPct: number;
  keepOnTop: boolean;
  showOnAllDesktops: boolean;
}

export interface MusicVideosPreferences {
  playSongsNotVideos: boolean;
  showMusicVideos: boolean;
  videoQuality: VideoQuality;
  ambientLight: boolean;
  animatedCovers: boolean;
  hideVideosInSearch: boolean;
  showVideosOnHome: boolean;
  widescreenThumbnailsOnHome: boolean;
}

export interface ExtendedPreferences {
  themes: ThemesPreferences;
  appearance: AppearancePreferences;
  lyrics: LyricsPreferences;
  equalizer: EqualizerPreferences;
  sound: SoundPreferences;
  playback: PlaybackPreferences;
  miniPlayer: MiniPlayerPreferences;
  musicVideos: MusicVideosPreferences;
}

/** Deep-partial section patch accepted for initial seeds and `update`. */
export type ExtendedPreferencesPatch = {
  [K in keyof ExtendedPreferences]?: Partial<ExtendedPreferences[K]>;
};

// ---- Equalizer constants ----

export const EQ_BAND_COUNT = 10;
export const EQ_BAND_MIN_DB = -12;
export const EQ_BAND_MAX_DB = 12;

export const EQ_BAND_LABELS = ["31", "62", "125", "250", "500", "1k", "2k", "4k", "8k", "16k"] as const;
export const EQ_BAND_FREQUENCIES_HZ = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;

function freezePreset(bands: readonly number[]): readonly number[] {
  return Object.freeze([...bands]);
}

export const EQ_PRESETS: Record<EqPresetId, readonly number[]> = Object.freeze({
  flat: freezePreset([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
  bass_boost: freezePreset([6, 5, 4, 2, 0, 0, 0, 0, 0, 0]),
  treble_boost: freezePreset([0, 0, 0, 0, 0, 1, 2, 4, 5, 6]),
  vocal: freezePreset([-2, -1, 0, 2, 4, 4, 3, 1, 0, -1]),
  rock: freezePreset([5, 4, 3, 1, -1, 0, 2, 3, 4, 4]),
  pop: freezePreset([-1, -1, 0, 2, 4, 4, 2, 0, -1, -1]),
  jazz: freezePreset([4, 3, 1, 2, -1, -1, 0, 2, 3, 4]),
  classical: freezePreset([4, 3, 2, 1, -1, -1, 0, 2, 3, 4]),
  electronic: freezePreset([5, 4, 1, 0, -2, 2, 1, 4, 5, 5]),
  hip_hop: freezePreset([5, 4, 2, 1, -1, 0, 1, 2, 3, 4]),
  rnb: freezePreset([4, 3, 1, 2, -1, 1, 2, 3, 4, 4]),
  acoustic: freezePreset([4, 3, 1, 1, 2, 2, 3, 3, 2, 1]),
  custom: freezePreset([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
});

const ACCENT_COLOR_IDS: readonly AccentColorId[] = [
  "theme",
  "terracotta",
  "atlantic",
  "olive",
  "garnet",
  "cobalt",
  "graphite",
];
const LYRICS_STYLES: readonly LyricsStyleId[] = ["theme", "editorial", "minimal", "karaoke", "spotlight", "classic"];
const LYRICS_LINE_WEIGHTS: readonly LyricsLineWeightId[] = ["theme", "regular", "medium", "semibold", "bold"];
const LYRICS_FONTS: readonly LyricsFontId[] = ["app", "system", "devanagari", "serif", "mono"];
const EQ_PRESET_IDS: readonly EqPresetId[] = [
  "flat",
  "bass_boost",
  "treble_boost",
  "vocal",
  "rock",
  "pop",
  "jazz",
  "classical",
  "electronic",
  "hip_hop",
  "rnb",
  "acoustic",
  "custom",
];
const SOUND_NORMALIZATION_MODES: readonly SoundNormalizationMode[] = ["off", "quiet", "normal", "loud"];
const VOLUME_STEP_PCTS: readonly VolumeStepPct[] = [1, 2, 5, 10];
const HEADPHONE_CROSSFEED_MODES: readonly HeadphoneCrossfeedMode[] = ["off", "subtle", "medium", "strong"];
const CROSSFADE_CURVES: readonly CrossfadeCurve[] = ["equal_power", "s_curve", "linear"];
const VIDEO_QUALITIES: readonly VideoQuality[] = ["360p", "480p", "720p", "1080p", "1440p", "2160p"];
const LYRICS_SECONDARY_MODES: readonly LyricsSecondaryMode[] = ["off", "transliterate", "translate"];
const BACKGROUND_PRESET_IDS: readonly BackgroundPresetId[] = [
  "aurora",
  "mesh",
  "ribbon",
  "lava",
  "minimal",
  "static",
  "artwork",
];

const THEME_IDS: ReadonlySet<string> = new Set(ALL_THEMES.map((theme) => theme.id));

function isThemeId(value: unknown): value is ThemeId {
  return typeof value === "string" && THEME_IDS.has(value);
}

export function isCrossfadeCurve(value: unknown): value is CrossfadeCurve {
  return typeof value === "string" && (CROSSFADE_CURVES as readonly string[]).includes(value);
}

// ---- Defaults ----

const DEFAULT_INSTALLED_THEME_IDS: readonly ThemeId[] = [
  "studio",
  "paper",
  "nocturne",
  "sleeve",
  "dynamic-bg",
  "grayspin",
  "annie",
  "frotia",
];

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      deepFreeze(record[key]);
    }
    Object.freeze(value);
  }
  return value;
}

export const DEFAULT_EXTENDED_PREFERENCES: ExtendedPreferences = deepFreeze<ExtendedPreferences>({
  themes: {
    activeThemeId: "dynamic-bg",
    installedThemeIds: [...DEFAULT_INSTALLED_THEME_IDS],
    accentColor: "theme",
    accentColoredControls: false,
  },
  appearance: {
    alwaysShowSeekKnob: false,
    centeredSearchBar: false,
    artistColumnInSongLists: false,
    animatedBackground: true,
    pauseWhenIdle: false,
    backgroundIntensityPct: 100,
    backgroundSpeedPct: 100,
    backgroundBrightnessPct: 100,
    backgroundPreset: "aurora",
    artworkColorReactive: true,
    artworkBlendPct: 65,
    flatBackground: false,
    frostedGlass: true,
    onboardingCompleted: false,
  },
  lyrics: {
    romanization: false,
    translation: false,
    lyricsFallbackEnabled: true,
    lyricsSecondaryMode: "off",
    translateInto: "English",
    dontTranslateLanguages: [],
    style: "theme",
    textSizePct: 100,
    lineWeight: "theme",
    font: "app",
    translationSizePct: 100,
  },
  equalizer: {
    enabled: false,
    preset: "flat",
    bandsDb: [...EQ_PRESETS.flat],
    preventClipping: true,
  },
  sound: {
    normalization: "quiet",
    logarithmicVolume: true,
    volumeStepPct: 5,
    fadeWhenPausing: true,
    highQualityAudio: false,
    headphoneCrossfeed: "off",
    monoAudio: false,
    balance: 0,
  },
  playback: {
    autoplay: true,
    pickUpQueueFromOtherDevices: true,
    resumeOnOpen: false,
    shuffleOnlyUnplayedAlbumTracks: false,
    smartShuffle: false,
    smartRadioExploration: DEFAULT_SMART_RADIO_EXPLORATION,
    osMediaSessionEnabled: true,
    sponsorBlockEnabled: false,
    rydEnabled: false,
    gaplessPlayback: true,
    crossfadeEnabled: false,
    crossfadeLengthSec: 4,
    crossfadeCurve: "equal_power",
    crossfadeStyle: "equal_power",
  },
  miniPlayer: {
    switchWhenUnfocused: false,
    pillMode: false,
    autoHideControls: true,
    showLyricTranslations: false,
    keepPillExtendedInLyrics: false,
    pillOpacityPct: 100,
    keepOnTop: true,
    showOnAllDesktops: true,
  },
  musicVideos: {
    playSongsNotVideos: true,
    showMusicVideos: false,
    videoQuality: "1080p",
    ambientLight: true,
    animatedCovers: true,
    hideVideosInSearch: false,
    showVideosOnHome: false,
    widescreenThumbnailsOnHome: false,
  },
});

// ---- Sanitizers ----

type PlainRecord = Record<string, unknown>;

function asRecord(value: unknown): PlainRecord | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as PlainRecord) : null;
}

function readBool(rec: PlainRecord, key: string, fallback: boolean): boolean {
  const value = rec[key];
  return typeof value === "boolean" ? value : fallback;
}

function clampNumber(value: number, min: number, max: number): number {
  const clamped = Math.min(max, Math.max(min, value));
  return clamped === 0 ? 0 : clamped;
}

function readClampedNumber(rec: PlainRecord, key: string, fallback: number, min: number, max: number): number {
  const safeFallback =
    typeof fallback === "number" && Number.isFinite(fallback) ? clampNumber(fallback, min, max) : clampNumber(0, min, max);
  const value = rec[key];
  if (typeof value !== "number" || !Number.isFinite(value)) return safeFallback;
  return clampNumber(value, min, max);
}

function readEnum<T extends string>(rec: PlainRecord, key: string, allowed: readonly T[], fallback: T): T {
  const value = rec[key];
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

function readNumberEnum<T extends number>(rec: PlainRecord, key: string, allowed: readonly T[], fallback: T): T {
  const value = rec[key];
  return typeof value === "number" && (allowed as readonly number[]).includes(value) ? (value as T) : fallback;
}

function sanitizeThemeIdList(value: unknown, fallback: readonly ThemeId[]): ThemeId[] {
  const fallbackList = fallback.filter(isThemeId);
  if (!Array.isArray(value)) return fallbackList.length > 0 ? [...fallbackList] : ["studio"];
  const seen = new Set<string>();
  const out: ThemeId[] = [];
  for (const item of value) {
    if (!isThemeId(item) || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  if (out.length > 0) return out;
  return fallbackList.length > 0 ? [...fallbackList] : ["studio"];
}

function sanitizeLanguageList(value: unknown, fallback: readonly string[]): string[] {
  if (!Array.isArray(value)) return [...fallback];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || trimmed.length > 64) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
    if (out.length >= 64) break;
  }
  return out;
}

function sanitizeLabel(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  return trimmed.length > 64 ? trimmed.slice(0, 64) : trimmed;
}

function sanitizeBandValue(value: unknown, fallback: number): number {
  const fallbackValue = typeof fallback === "number" && Number.isFinite(fallback) ? fallback : 0;
  const raw = typeof value === "number" && Number.isFinite(value) ? value : fallbackValue;
  return clampNumber(raw, EQ_BAND_MIN_DB, EQ_BAND_MAX_DB);
}

function sanitizeBandsDb(value: unknown, fallback: readonly number[]): number[] {
  const fallbackList =
    Array.isArray(fallback) && fallback.length === EQ_BAND_COUNT ? fallback : EQ_PRESETS.flat;
  const source = Array.isArray(value) && value.length === EQ_BAND_COUNT ? value : null;
  const out: number[] = new Array(EQ_BAND_COUNT);
  for (let i = 0; i < EQ_BAND_COUNT; i += 1) {
    const baseBand = fallbackList[i] ?? 0;
    out[i] = source ? sanitizeBandValue(source[i], baseBand) : sanitizeBandValue(baseBand, 0);
  }
  return out;
}

function sanitizeThemesPreferences(raw: unknown, base: ThemesPreferences): ThemesPreferences {
  const rec: PlainRecord = asRecord(raw) ?? {};
  return {
    activeThemeId: isThemeId(rec.activeThemeId) ? rec.activeThemeId : base.activeThemeId,
    installedThemeIds: sanitizeThemeIdList(rec.installedThemeIds, base.installedThemeIds),
    accentColor: readEnum(rec, "accentColor", ACCENT_COLOR_IDS, base.accentColor),
    accentColoredControls: readBool(rec, "accentColoredControls", base.accentColoredControls),
  };
}

function sanitizeAppearancePreferences(raw: unknown, base: AppearancePreferences): AppearancePreferences {
  const rec: PlainRecord = asRecord(raw) ?? {};
  return {
    alwaysShowSeekKnob: readBool(rec, "alwaysShowSeekKnob", base.alwaysShowSeekKnob),
    centeredSearchBar: readBool(rec, "centeredSearchBar", base.centeredSearchBar),
    artistColumnInSongLists: readBool(rec, "artistColumnInSongLists", base.artistColumnInSongLists),
    animatedBackground: readBool(rec, "animatedBackground", base.animatedBackground),
    pauseWhenIdle: readBool(rec, "pauseWhenIdle", base.pauseWhenIdle),
    backgroundIntensityPct: readClampedNumber(
      rec,
      "backgroundIntensityPct",
      base.backgroundIntensityPct,
      25,
      150,
    ),
    backgroundSpeedPct: readClampedNumber(rec, "backgroundSpeedPct", base.backgroundSpeedPct, 25, 200),
    backgroundBrightnessPct: readClampedNumber(
      rec,
      "backgroundBrightnessPct",
      base.backgroundBrightnessPct,
      25,
      200,
    ),
    backgroundPreset: readEnum(
      rec,
      "backgroundPreset",
      BACKGROUND_PRESET_IDS,
      base.backgroundPreset,
    ),
    artworkColorReactive: readBool(rec, "artworkColorReactive", base.artworkColorReactive),
    artworkBlendPct: readClampedNumber(rec, "artworkBlendPct", base.artworkBlendPct, 0, 100),
    flatBackground: readBool(rec, "flatBackground", base.flatBackground),
    frostedGlass: readBool(rec, "frostedGlass", base.frostedGlass),
    onboardingCompleted: readBool(rec, "onboardingCompleted", base.onboardingCompleted),
  };
}

function sanitizeLyricsPreferences(raw: unknown, base: LyricsPreferences): LyricsPreferences {
  const rec: PlainRecord = asRecord(raw) ?? {};
  return {
    romanization: readBool(rec, "romanization", base.romanization),
    translation: readBool(rec, "translation", base.translation),
    lyricsFallbackEnabled: readBool(rec, "lyricsFallbackEnabled", base.lyricsFallbackEnabled),
    lyricsSecondaryMode: readEnum(
      rec,
      "lyricsSecondaryMode",
      LYRICS_SECONDARY_MODES,
      base.lyricsSecondaryMode,
    ),
    translateInto: sanitizeLabel(rec.translateInto, base.translateInto),
    dontTranslateLanguages: sanitizeLanguageList(rec.dontTranslateLanguages, base.dontTranslateLanguages),
    style: readEnum(rec, "style", LYRICS_STYLES, base.style),
    textSizePct: readClampedNumber(rec, "textSizePct", base.textSizePct, 70, 160),
    lineWeight: readEnum(rec, "lineWeight", LYRICS_LINE_WEIGHTS, base.lineWeight),
    font: readEnum(rec, "font", LYRICS_FONTS, base.font),
    translationSizePct: readClampedNumber(rec, "translationSizePct", base.translationSizePct, 70, 140),
  };
}

function sanitizeEqualizerPreferences(raw: unknown, base: EqualizerPreferences): EqualizerPreferences {
  const rec: PlainRecord = asRecord(raw) ?? {};
  return {
    enabled: readBool(rec, "enabled", base.enabled),
    preset: readEnum(rec, "preset", EQ_PRESET_IDS, base.preset),
    bandsDb: sanitizeBandsDb(rec.bandsDb, base.bandsDb),
    preventClipping: readBool(rec, "preventClipping", base.preventClipping),
  };
}

function sanitizeSoundPreferences(raw: unknown, base: SoundPreferences): SoundPreferences {
  const rec: PlainRecord = asRecord(raw) ?? {};
  return {
    normalization: readEnum(rec, "normalization", SOUND_NORMALIZATION_MODES, base.normalization),
    logarithmicVolume: readBool(rec, "logarithmicVolume", base.logarithmicVolume),
    volumeStepPct: readNumberEnum(rec, "volumeStepPct", VOLUME_STEP_PCTS, base.volumeStepPct),
    fadeWhenPausing: readBool(rec, "fadeWhenPausing", base.fadeWhenPausing),
    highQualityAudio: readBool(rec, "highQualityAudio", base.highQualityAudio),
    headphoneCrossfeed: readEnum(rec, "headphoneCrossfeed", HEADPHONE_CROSSFEED_MODES, base.headphoneCrossfeed),
    monoAudio: readBool(rec, "monoAudio", base.monoAudio),
    balance: readClampedNumber(rec, "balance", base.balance, -100, 100),
  };
}

function sanitizePlaybackPreferences(raw: unknown, base: PlaybackPreferences): PlaybackPreferences {
  const rec: PlainRecord = asRecord(raw) ?? {};
  const fallbackCurve = isCrossfadeCurve(base.crossfadeCurve)
    ? base.crossfadeCurve
    : isCrossfadeCurve(base.crossfadeStyle)
      ? base.crossfadeStyle
      : DEFAULT_EXTENDED_PREFERENCES.playback.crossfadeCurve;
  const crossfadeCurve = isCrossfadeCurve(rec.crossfadeCurve)
    ? rec.crossfadeCurve
    : isCrossfadeCurve(rec.crossfadeStyle)
      ? rec.crossfadeStyle
      : fallbackCurve;
  return {
    autoplay: readBool(rec, "autoplay", base.autoplay),
    pickUpQueueFromOtherDevices: readBool(rec, "pickUpQueueFromOtherDevices", base.pickUpQueueFromOtherDevices),
    resumeOnOpen: readBool(rec, "resumeOnOpen", base.resumeOnOpen),
    shuffleOnlyUnplayedAlbumTracks: readBool(
      rec,
      "shuffleOnlyUnplayedAlbumTracks",
      base.shuffleOnlyUnplayedAlbumTracks,
    ),
    smartShuffle: readBool(rec, "smartShuffle", base.smartShuffle),
    smartRadioExploration: readClampedNumber(
      rec,
      "smartRadioExploration",
      base.smartRadioExploration,
      0,
      1,
    ),
    osMediaSessionEnabled: readBool(rec, "osMediaSessionEnabled", base.osMediaSessionEnabled),
    sponsorBlockEnabled: readBool(rec, "sponsorBlockEnabled", base.sponsorBlockEnabled),
    rydEnabled: readBool(rec, "rydEnabled", base.rydEnabled),
    gaplessPlayback: readBool(rec, "gaplessPlayback", base.gaplessPlayback),
    crossfadeEnabled: readBool(rec, "crossfadeEnabled", base.crossfadeEnabled),
    crossfadeLengthSec: readClampedNumber(rec, "crossfadeLengthSec", base.crossfadeLengthSec, 1, 12),
    crossfadeCurve,
    crossfadeStyle: crossfadeCurve,
  };
}

function sanitizeMiniPlayerPreferences(raw: unknown, base: MiniPlayerPreferences): MiniPlayerPreferences {
  const rec: PlainRecord = asRecord(raw) ?? {};
  return {
    switchWhenUnfocused: readBool(rec, "switchWhenUnfocused", base.switchWhenUnfocused),
    pillMode: readBool(rec, "pillMode", base.pillMode),
    autoHideControls: readBool(rec, "autoHideControls", base.autoHideControls),
    showLyricTranslations: readBool(rec, "showLyricTranslations", base.showLyricTranslations),
    keepPillExtendedInLyrics: readBool(rec, "keepPillExtendedInLyrics", base.keepPillExtendedInLyrics),
    pillOpacityPct: readClampedNumber(rec, "pillOpacityPct", base.pillOpacityPct, 10, 100),
    keepOnTop: readBool(rec, "keepOnTop", base.keepOnTop),
    showOnAllDesktops: readBool(rec, "showOnAllDesktops", base.showOnAllDesktops),
  };
}

function sanitizeMusicVideosPreferences(raw: unknown, base: MusicVideosPreferences): MusicVideosPreferences {
  const rec: PlainRecord = asRecord(raw) ?? {};
  return {
    playSongsNotVideos: readBool(rec, "playSongsNotVideos", base.playSongsNotVideos),
    showMusicVideos: readBool(rec, "showMusicVideos", base.showMusicVideos),
    videoQuality: readEnum(rec, "videoQuality", VIDEO_QUALITIES, base.videoQuality),
    ambientLight: readBool(rec, "ambientLight", base.ambientLight),
    animatedCovers: readBool(rec, "animatedCovers", base.animatedCovers),
    hideVideosInSearch: readBool(rec, "hideVideosInSearch", base.hideVideosInSearch),
    showVideosOnHome: readBool(rec, "showVideosOnHome", base.showVideosOnHome),
    widescreenThumbnailsOnHome: readBool(rec, "widescreenThumbnailsOnHome", base.widescreenThumbnailsOnHome),
  };
}

export function sanitizeExtendedPreferences(
  raw: unknown,
  base: ExtendedPreferences = DEFAULT_EXTENDED_PREFERENCES,
): ExtendedPreferences {
  const fallback = asRecord(base) ?? (DEFAULT_EXTENDED_PREFERENCES as unknown as PlainRecord);
  const baseSection = <T>(key: keyof ExtendedPreferences, defaults: T): T => {
    const candidate = fallback[key as string];
    return asRecord(candidate) ? (candidate as unknown as T) : defaults;
  };
  const source: PlainRecord = asRecord(raw) ?? {};
  return {
    themes: sanitizeThemesPreferences(
      source.themes,
      baseSection("themes", DEFAULT_EXTENDED_PREFERENCES.themes),
    ),
    appearance: sanitizeAppearancePreferences(
      source.appearance,
      baseSection("appearance", DEFAULT_EXTENDED_PREFERENCES.appearance),
    ),
    lyrics: sanitizeLyricsPreferences(
      source.lyrics,
      baseSection("lyrics", DEFAULT_EXTENDED_PREFERENCES.lyrics),
    ),
    equalizer: sanitizeEqualizerPreferences(
      source.equalizer,
      baseSection("equalizer", DEFAULT_EXTENDED_PREFERENCES.equalizer),
    ),
    sound: sanitizeSoundPreferences(
      source.sound,
      baseSection("sound", DEFAULT_EXTENDED_PREFERENCES.sound),
    ),
    playback: sanitizePlaybackPreferences(
      source.playback,
      baseSection("playback", DEFAULT_EXTENDED_PREFERENCES.playback),
    ),
    miniPlayer: sanitizeMiniPlayerPreferences(
      source.miniPlayer,
      baseSection("miniPlayer", DEFAULT_EXTENDED_PREFERENCES.miniPlayer),
    ),
    musicVideos: sanitizeMusicVideosPreferences(
      source.musicVideos,
      baseSection("musicVideos", DEFAULT_EXTENDED_PREFERENCES.musicVideos),
    ),
  };
}

/** Deep defensive copy so callers can never mutate controller-owned state. */
export function cloneExtendedPreferences(prefs: ExtendedPreferences): ExtendedPreferences {
  return {
    themes: {
      ...prefs.themes,
      installedThemeIds: [...prefs.themes.installedThemeIds],
    },
    appearance: { ...prefs.appearance },
    lyrics: {
      ...prefs.lyrics,
      dontTranslateLanguages: [...prefs.lyrics.dontTranslateLanguages],
    },
    equalizer: {
      ...prefs.equalizer,
      bandsDb: [...prefs.equalizer.bandsDb],
    },
    sound: { ...prefs.sound },
    playback: { ...prefs.playback },
    miniPlayer: { ...prefs.miniPlayer },
    musicVideos: { ...prefs.musicVideos },
  };
}

// ---- Equalizer pure helpers ----

/**
 * Peak-derived preamp that keeps boosted EQ curves inside the 0 dBFS ceiling.
 * Silent (0) when the EQ or clipping protection is disabled.
 */
export function computeEqPreampDb(eq: EqualizerPreferences): number {
  if (!eq || !eq.enabled || !eq.preventClipping) return 0;
  const bands = Array.isArray(eq.bandsDb) ? eq.bandsDb : [];
  let peak = 0;
  for (const band of bands) {
    if (typeof band === "number" && Number.isFinite(band) && band > peak) peak = band;
  }
  if (peak <= 0) return 0;
  const preamp = -peak;
  const clamped = Math.max(EQ_BAND_MIN_DB, Math.min(0, preamp));
  return clamped === 0 ? 0 : clamped;
}

export function applyEqPreset(eq: EqualizerPreferences, preset: EqPresetId): EqualizerPreferences {
  const currentBands = sanitizeBandsDb(eq?.bandsDb, EQ_PRESETS.flat);
  if (preset === "custom") {
    return { ...eq, preset: "custom", bandsDb: currentBands };
  }
  const presetBands = EQ_PRESETS[preset];
  if (!presetBands) {
    return { ...eq, bandsDb: currentBands };
  }
  return { ...eq, preset, bandsDb: [...presetBands] };
}

export function setEqBandDb(eq: EqualizerPreferences, bandIndex: number, db: number): EqualizerPreferences {
  const bands = sanitizeBandsDb(eq?.bandsDb, EQ_PRESETS.flat);
  if (
    !Number.isInteger(bandIndex) ||
    bandIndex < 0 ||
    bandIndex >= EQ_BAND_COUNT ||
    typeof db !== "number" ||
    !Number.isFinite(db)
  ) {
    return { ...eq, bandsDb: bands };
  }
  const clamped = clampNumber(Math.round(db), EQ_BAND_MIN_DB, EQ_BAND_MAX_DB);
  bands[bandIndex] = clamped;
  return { ...eq, preset: "custom", bandsDb: bands };
}

export function resetEqualizer(eq: EqualizerPreferences): EqualizerPreferences {
  return {
    enabled: typeof eq?.enabled === "boolean" ? eq.enabled : DEFAULT_EXTENDED_PREFERENCES.equalizer.enabled,
    preset: "flat",
    bandsDb: [...EQ_PRESETS.flat],
    preventClipping:
      typeof eq?.preventClipping === "boolean"
        ? eq.preventClipping
        : DEFAULT_EXTENDED_PREFERENCES.equalizer.preventClipping,
  };
}

/**
 * Gapless and crossfade are mutually exclusive: an active crossfade (enabled
 * with a positive length) suppresses gapless playback.
 */
export function isGaplessEffective(playback: PlaybackPreferences): boolean {
  if (!playback || playback.gaplessPlayback !== true) return false;
  const crossfadeActive =
    playback.crossfadeEnabled === true &&
    typeof playback.crossfadeLengthSec === "number" &&
    Number.isFinite(playback.crossfadeLengthSec) &&
    playback.crossfadeLengthSec > 0;
  return !crossfadeActive;
}

// ---- Extended preferences controller ----

export interface ExtendedPrefsStorage {
  load(): unknown | Promise<unknown>;
  save(prefs: ExtendedPreferences): void | Promise<void>;
}

/** In-memory storage adapter; useful as a default and in tests. */
export function createMemoryExtendedPrefsStorage(seed?: unknown): ExtendedPrefsStorage {
  let stored: unknown = seed === undefined ? null : seed;
  return {
    load() {
      return stored;
    },
    save(prefs) {
      stored = cloneExtendedPreferences(prefs);
    },
  };
}

export interface ExtendedPrefsControllerOptions {
  storage?: ExtendedPrefsStorage;
  initial?: ExtendedPreferencesPatch;
}

export interface ExtendedPrefsController {
  hydrate(): Promise<ExtendedPreferences>;
  get(): ExtendedPreferences;
  update<K extends keyof ExtendedPreferences>(
    section: K,
    patch: Partial<ExtendedPreferences[K]>,
  ): Promise<ExtendedPreferences>;
  setAll(next: ExtendedPreferences): Promise<ExtendedPreferences>;
  resetSection<K extends keyof ExtendedPreferences>(section: K): Promise<ExtendedPreferences>;
  subscribe(listener: (prefs: ExtendedPreferences) => void): () => void;
  dispose(): void;
}

export function createExtendedPrefsController(
  options: ExtendedPrefsControllerOptions = {},
): ExtendedPrefsController {
  const storage = options.storage ?? createMemoryExtendedPrefsStorage();
  const listeners = new Set<(prefs: ExtendedPreferences) => void>();
  let state: ExtendedPreferences = sanitizeExtendedPreferences(
    options.initial ?? {},
    DEFAULT_EXTENDED_PREFERENCES,
  );
  let disposed = false;
  let saving: Promise<void> = Promise.resolve();

  const get = (): ExtendedPreferences => cloneExtendedPreferences(state);

  const notify = (): void => {
    if (disposed) return;
    for (const listener of [...listeners]) {
      try {
        listener(cloneExtendedPreferences(state));
      } catch {
        // A faulty listener must not break preference propagation.
      }
    }
  };

  const persist = (next: ExtendedPreferences): Promise<void> => {
    const run = saving.then(async () => {
      if (disposed) return;
      try {
        await storage.save(cloneExtendedPreferences(next));
      } catch {
        // Best-effort persistence; in-memory preferences remain authoritative.
      }
    });
    saving = run;
    return run;
  };

  const commit = async (next: ExtendedPreferences): Promise<ExtendedPreferences> => {
    if (disposed) return get();
    state = next;
    notify();
    const committed = cloneExtendedPreferences(next);
    await persist(next);
    return committed;
  };

  return {
    async hydrate() {
      if (disposed) return get();
      let raw: unknown;
      try {
        raw = await storage.load();
      } catch {
        return get();
      }
      if (disposed || raw === undefined || raw === null) return get();
      state = sanitizeExtendedPreferences(raw, state);
      notify();
      return get();
    },

    get,

    async update<K extends keyof ExtendedPreferences>(
      section: K,
      patch: Partial<ExtendedPreferences[K]>,
    ): Promise<ExtendedPreferences> {
      if (disposed) return get();
      if (!Object.prototype.hasOwnProperty.call(DEFAULT_EXTENDED_PREFERENCES, section)) return get();
      const patchRecord = asRecord(patch);
      if (!patchRecord) return get();
      const current = asRecord(state[section]) ?? {};
      const merged: PlainRecord = { ...current, ...patchRecord };
      const candidate: PlainRecord = { ...state, [section as string]: merged };
      const next = sanitizeExtendedPreferences(candidate, state);
      return commit(next);
    },

    async setAll(next: ExtendedPreferences) {
      if (disposed) return get();
      return commit(sanitizeExtendedPreferences(next, DEFAULT_EXTENDED_PREFERENCES));
    },

    async resetSection<K extends keyof ExtendedPreferences>(section: K) {
      if (disposed) return get();
      if (!Object.prototype.hasOwnProperty.call(DEFAULT_EXTENDED_PREFERENCES, section)) return get();
      const next = sanitizeExtendedPreferences(
        { [section as string]: DEFAULT_EXTENDED_PREFERENCES[section] },
        state,
      );
      return commit(next);
    },

    subscribe(listener) {
      if (disposed || typeof listener !== "function") return () => {};
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    dispose() {
      disposed = true;
      listeners.clear();
    },
  };
}
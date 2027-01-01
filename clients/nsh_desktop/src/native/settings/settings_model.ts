/**
 * Pure data/logic model backing all Settings sections.
 *
 * No framework imports — safe to unit-test directly with `bun test`.
 */

import {
  ALL_THEMES,
  type ThemeDefinition,
  type ThemeFilter,
  type ThemeId,
} from "../../themes";
import type { AnimatedBackgroundPreset } from "../materials/dynamic_background_model";

// ---------------------------------------------------------------------------
// Section navigation metadata
// ---------------------------------------------------------------------------

export type SettingsSectionId =
  | "playback"
  | "sound"
  | "equalizer"
  | "lyrics"
  | "music_videos"
  | "themes"
  | "appearance"
  | "mini_player"
  | "privacy"
  | "account";

export type SettingsNavGroup = "listening" | "look" | "accounts";

export interface SettingsSectionMeta {
  readonly id: SettingsSectionId;
  readonly group: SettingsNavGroup;
  readonly label: string;
  readonly icon: string;
  readonly keywords: readonly string[];
}

export interface SettingsNavGroupMeta {
  readonly id: SettingsNavGroup;
  readonly label: string;
}

export const SETTINGS_GROUPS: readonly SettingsNavGroupMeta[] = [
  { id: "listening", label: "Listening" },
  { id: "look", label: "Look" },
  { id: "accounts", label: "Accounts" },
];

export const SETTINGS_SECTIONS: readonly SettingsSectionMeta[] = [
  {
    id: "playback",
    group: "listening",
    label: "Playback",
    icon: "play",
    keywords: [
      "autoplay",
      "resume",
      "last position",
      "shuffle",
      "gapless",
      "crossfade",
      "crossfade style",
      "crossfade curve",
      "crossfade length",
      "equal power",
      "s-curve",
      "smooth transitions",
      "queue",
      "devices",
      "pi",
      "auto",
      "smart radio",
      "exploration",
      "os media session",
      "media keys",
      "now playing",
      "sponsorblock",
      "ryd",
      "dislikes",
    ],
  },
  {
    id: "sound",
    group: "listening",
    label: "Sound",
    icon: "volume",
    keywords: [
      "normalization",
      "normalize volume",
      "logarithmic",
      "logarithmic volume",
      "crossfeed",
      "headphones",
      "mono",
      "balance",
      "left",
      "right",
      "fade",
      "fade in",
      "fade out",
      "volume",
      "volume step",
      "256",
      "quality",
      "bitrate",
      "aac",
    ],
  },
  {
    id: "equalizer",
    group: "listening",
    label: "Equalizer",
    icon: "command",
    keywords: [
      "preset",
      "equalizer",
      "eq",
      "bass",
      "treble",
      "clipping",
      "prevent clipping",
      "bands",
      "band",
      "gain",
      "reset",
      "custom",
      "flat",
    ],
  },
  {
    id: "lyrics",
    group: "listening",
    label: "Lyrics",
    icon: "lyrics",
    keywords: [
      "romanization",
      "translation",
      "translate",
      "transliterate",
      "secondary",
      "secondary mode",
      "dont translate",
      "font",
      "weight",
      "size",
      "text size",
      "translation size",
      "style",
      "language",
      "alignment",
      "karaoke",
      "fallback",
      "lyrics fallback",
    ],
  },
  {
    id: "music_videos",
    group: "listening",
    label: "Music videos",
    icon: "video",
    keywords: [
      "video",
      "quality",
      "resolution",
      "ambient",
      "ambient mode",
      "animated covers",
      "animated cover",
      "widescreen",
      "search",
      "home",
      "music video",
    ],
  },
  {
    id: "themes",
    group: "look",
    label: "Themes",
    icon: "themes",
    keywords: [
      "colors",
      "mode",
      "accent",
      "installed",
      "community",
      "dark",
      "light",
      "dual",
      "gallery",
      "theme",
    ],
  },
  {
    id: "appearance",
    group: "look",
    label: "Appearance",
    icon: "settings",
    keywords: [
      "seek knob",
      "centered search",
      "artist column",
      "animated background",
      "speed",
      "brightness",
      "flat",
      "frosted",
      "reduce motion",
      "glass",
      "background",
      "preset",
      "artwork",
      "reactive",
      "blend",
      "onboarding",
      "first run",
      "welcome tour",
    ],
  },
  {
    id: "mini_player",
    group: "look",
    label: "Mini player",
    icon: "now_playing",
    keywords: [
      "pill",
      "opacity",
      "on top",
      "always on top",
      "desktops",
      "all desktops",
      "unfocused",
      "auto-hide",
      "hide",
      "mini player",
    ],
  },
  {
    id: "privacy",
    group: "accounts",
    label: "Privacy",
    icon: "shield",
    keywords: [
      "privacy",
      "proxy",
      "piped",
      "invidious",
      "dearrow",
      "sponsorblock",
      "history",
      "pause history",
      "local-only",
      "k-anonymous",
      "tracking",
    ],
  },
  {
    id: "account",
    group: "accounts",
    label: "Account",
    icon: "user",
    keywords: [
      "sign in",
      "cookies",
      "cookie",
      "channel",
      "brand",
      "brand account",
      "sign out",
      "refresh",
      "account",
      "session",
    ],
  },
];

// ---------------------------------------------------------------------------
// Search filtering
// ---------------------------------------------------------------------------

export function filterSettingsSections(
  query: string,
): readonly SettingsSectionMeta[] {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) return SETTINGS_SECTIONS;
  return SETTINGS_SECTIONS.filter((section) => {
    if (section.label.toLowerCase().includes(needle)) return true;
    if (section.id.toLowerCase().includes(needle)) return true;
    return section.keywords.some((keyword) =>
      keyword.toLowerCase().includes(needle),
    );
  });
}

// ---------------------------------------------------------------------------
// Option lists
// ---------------------------------------------------------------------------

export interface SelectOption<T> {
  readonly value: T;
  readonly label: string;
}

export type AppearanceModeOption = "system" | "light" | "dark";

export const APPEARANCE_MODE_OPTIONS: readonly SelectOption<AppearanceModeOption>[] =
  [
    { value: "system", label: "System" },
    { value: "light", label: "Light" },
    { value: "dark", label: "Dark" },
  ];

export type AccentColorOption =
  | "theme"
  | "terracotta"
  | "atlantic"
  | "olive"
  | "garnet"
  | "cobalt"
  | "graphite";

export const ACCENT_COLOR_OPTIONS: readonly SelectOption<AccentColorOption>[] = [
  { value: "theme", label: "Theme default" },
  { value: "terracotta", label: "Terracotta" },
  { value: "atlantic", label: "Atlantic" },
  { value: "olive", label: "Olive" },
  { value: "garnet", label: "Garnet" },
  { value: "cobalt", label: "Cobalt" },
  { value: "graphite", label: "Graphite" },
];

export const THEME_FILTER_OPTIONS: readonly SelectOption<ThemeFilter>[] = [
  { value: "all", label: "All" },
  { value: "dark", label: "Dark" },
  { value: "light", label: "Light" },
  { value: "dual", label: "Dual" },
  { value: "installed", label: "Installed" },
];

export type TranslateLanguage =
  | "English"
  | "Hindi"
  | "Spanish"
  | "French"
  | "Japanese"
  | "Korean"
  | "German"
  | "Portuguese"
  | "Arabic"
  | "Chinese";

export const TRANSLATE_LANGUAGE_OPTIONS: readonly SelectOption<TranslateLanguage>[] =
  [
    { value: "English", label: "English" },
    { value: "Hindi", label: "Hindi" },
    { value: "Spanish", label: "Spanish" },
    { value: "French", label: "French" },
    { value: "Japanese", label: "Japanese" },
    { value: "Korean", label: "Korean" },
    { value: "German", label: "German" },
    { value: "Portuguese", label: "Portuguese" },
    { value: "Arabic", label: "Arabic" },
    { value: "Chinese", label: "Chinese" },
  ];

export type DontTranslateLanguage =
  | "None"
  | "English"
  | "Hindi"
  | "Japanese"
  | "Korean"
  | "Spanish"
  | "Chinese";

export const DONT_TRANSLATE_OPTIONS: readonly SelectOption<DontTranslateLanguage>[] =
  [
    { value: "None", label: "None" },
    { value: "English", label: "English" },
    { value: "Hindi", label: "Hindi" },
    { value: "Japanese", label: "Japanese" },
    { value: "Korean", label: "Korean" },
    { value: "Spanish", label: "Spanish" },
    { value: "Chinese", label: "Chinese" },
  ];

export type LyricsSecondaryMode =
  | "off"
  | "transliterate"
  | "translate";

export const LYRICS_SECONDARY_MODE_OPTIONS: readonly SelectOption<LyricsSecondaryMode>[] =
  [
    { value: "off", label: "Off" },
    { value: "transliterate", label: "Transliterate" },
    { value: "translate", label: "Translate" },
  ];

export type LyricsStyleOption =
  | "theme"
  | "editorial"
  | "minimal"
  | "karaoke"
  | "spotlight"
  | "classic";

export const LYRICS_STYLE_OPTIONS: readonly SelectOption<LyricsStyleOption>[] = [
  { value: "theme", label: "Theme default" },
  { value: "editorial", label: "Editorial" },
  { value: "minimal", label: "Minimal" },
  { value: "karaoke", label: "Karaoke" },
  { value: "spotlight", label: "Spotlight" },
  { value: "classic", label: "Classic" },
];

export type LyricsWeightOption =
  | "theme"
  | "regular"
  | "medium"
  | "semibold"
  | "bold";

export const LYRICS_WEIGHT_OPTIONS: readonly SelectOption<LyricsWeightOption>[] =
  [
    { value: "theme", label: "Theme default" },
    { value: "regular", label: "Regular" },
    { value: "medium", label: "Medium" },
    { value: "semibold", label: "Semibold" },
    { value: "bold", label: "Bold" },
  ];

export type LyricsFontOption =
  | "app"
  | "system"
  | "devanagari"
  | "serif"
  | "mono";

export const LYRICS_FONT_OPTIONS: readonly SelectOption<LyricsFontOption>[] = [
  { value: "app", label: "App's font" },
  { value: "system", label: "System sans" },
  { value: "devanagari", label: "Noto Sans Devanagari" },
  { value: "serif", label: "Serif editorial" },
  { value: "mono", label: "Monospace" },
];

export type EqPresetOption =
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

export const EQ_PRESET_OPTIONS: readonly SelectOption<EqPresetOption>[] = [
  { value: "flat", label: "Flat" },
  { value: "bass_boost", label: "Bass boost" },
  { value: "treble_boost", label: "Treble boost" },
  { value: "vocal", label: "Vocal" },
  { value: "rock", label: "Rock" },
  { value: "pop", label: "Pop" },
  { value: "jazz", label: "Jazz" },
  { value: "classical", label: "Classical" },
  { value: "electronic", label: "Electronic" },
  { value: "hip_hop", label: "Hip-hop" },
  { value: "rnb", label: "R&B" },
  { value: "acoustic", label: "Acoustic" },
  { value: "custom", label: "Custom" },
];

export type NormalizationOption = "off" | "quiet" | "normal" | "loud";

export const NORMALIZATION_OPTIONS: readonly SelectOption<NormalizationOption>[] =
  [
    { value: "off", label: "Off" },
    { value: "quiet", label: "Quiet" },
    { value: "normal", label: "Normal" },
    { value: "loud", label: "Loud" },
  ];

export type VolumeStepOption = 1 | 2 | 5 | 10;

export const VOLUME_STEP_OPTIONS: readonly SelectOption<VolumeStepOption>[] = [
  { value: 1, label: "1%" },
  { value: 2, label: "2%" },
  { value: 5, label: "5%" },
  { value: 10, label: "10%" },
];

export type CrossfeedOption = "off" | "subtle" | "medium" | "strong";

export const CROSSFEED_OPTIONS: readonly SelectOption<CrossfeedOption>[] = [
  { value: "off", label: "Off" },
  { value: "subtle", label: "Subtle" },
  { value: "medium", label: "Medium" },
  { value: "strong", label: "Strong" },
];

export type CrossfadeCurveOption = "equal_power" | "s_curve" | "linear";

export const DEFAULT_CROSSFADE_CURVE: CrossfadeCurveOption = "equal_power";

export const CROSSFADE_CURVE_OPTIONS: readonly SelectOption<CrossfadeCurveOption>[] =
  [
    { value: "equal_power", label: "Equal power" },
    { value: "s_curve", label: "S-curve" },
    { value: "linear", label: "Linear" },
  ];

/** @deprecated Use CROSSFADE_CURVE_OPTIONS; kept for older callers/tests. */
export type CrossfadeStyleOption = "linear" | "equal_power" | "s_curve";

/** @deprecated Use CROSSFADE_CURVE_OPTIONS. */
export const CROSSFADE_STYLE_OPTIONS: readonly SelectOption<CrossfadeStyleOption>[] =
  [
    { value: "linear", label: "Linear" },
    { value: "equal_power", label: "Equal power" },
    { value: "s_curve", label: "S-curve" },
  ];

export function isCrossfadeCurve(value: unknown): value is CrossfadeCurveOption {
  return CROSSFADE_CURVE_OPTIONS.some((option) => option.value === value);
}

export function resolveCrossfadeCurve(value: unknown): CrossfadeCurveOption {
  return isCrossfadeCurve(value) ? value : DEFAULT_CROSSFADE_CURVE;
}

export type VideoQualityOption =
  | "360p"
  | "480p"
  | "720p"
  | "1080p"
  | "1440p"
  | "2160p";

export const VIDEO_QUALITY_OPTIONS: readonly SelectOption<VideoQualityOption>[] =
  [
    { value: "360p", label: "360p" },
    { value: "480p", label: "480p" },
    { value: "720p", label: "720p" },
    { value: "1080p", label: "1080p" },
    { value: "1440p", label: "1440p" },
    { value: "2160p", label: "2160p" },
  ];

export type BackgroundPresetOption = AnimatedBackgroundPreset;

export const DEFAULT_SMART_RADIO_EXPLORATION = 0.35;
export const DEFAULT_LYRICS_SECONDARY_MODE: LyricsSecondaryMode = "off";
export const DEFAULT_OS_MEDIA_SESSION_ENABLED = true;
export const DEFAULT_SPONSORBLOCK_ENABLED = false;
export const DEFAULT_RYD_ENABLED = false;
export const DEFAULT_ONBOARDING_COMPLETED = false;
export const DEFAULT_LYRICS_FALLBACK_ENABLED = true;

export interface Wave4Preferences {
  readonly smartRadioExploration: number;
  readonly lyricsSecondaryMode: LyricsSecondaryMode;
  readonly osMediaSessionEnabled: boolean;
  readonly sponsorBlockEnabled: boolean;
  readonly rydEnabled: boolean;
}

export type Wave4PreferencesPatch = Partial<Wave4Preferences>;

export const DEFAULT_WAVE4_PREFERENCES: Wave4Preferences = Object.freeze({
  smartRadioExploration: DEFAULT_SMART_RADIO_EXPLORATION,
  lyricsSecondaryMode: DEFAULT_LYRICS_SECONDARY_MODE,
  osMediaSessionEnabled: DEFAULT_OS_MEDIA_SESSION_ENABLED,
  sponsorBlockEnabled: DEFAULT_SPONSORBLOCK_ENABLED,
  rydEnabled: DEFAULT_RYD_ENABLED,
});

export function isLyricsSecondaryMode(
  value: unknown,
): value is LyricsSecondaryMode {
  return LYRICS_SECONDARY_MODE_OPTIONS.some((option) => option.value === value);
}

export function resolveLyricsSecondaryMode(
  value: unknown,
): LyricsSecondaryMode {
  return isLyricsSecondaryMode(value)
    ? value
    : DEFAULT_LYRICS_SECONDARY_MODE;
}

export function resolveSmartRadioExploration(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_SMART_RADIO_EXPLORATION;
  }
  const bounds = SETTINGS_BOUNDS.smartRadioExploration;
  const clamped = clampNumber(value, bounds.min, bounds.max);
  return clamped === 0 ? 0 : clamped;
}

function resolveBooleanPref(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

/**
 * Validates the Wave 4 persisted prefs, clamping out-of-range values and
 * falling back to safe defaults for missing or malformed stored data.
 */
export function resolveWave4Preferences(
  raw?: Wave4PreferencesPatch | null,
): Wave4Preferences {
  const source =
    raw !== null && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  return {
    smartRadioExploration: resolveSmartRadioExploration(
      source.smartRadioExploration,
    ),
    lyricsSecondaryMode: resolveLyricsSecondaryMode(source.lyricsSecondaryMode),
    osMediaSessionEnabled: resolveBooleanPref(
      source.osMediaSessionEnabled,
      DEFAULT_OS_MEDIA_SESSION_ENABLED,
    ),
    sponsorBlockEnabled: resolveBooleanPref(
      source.sponsorBlockEnabled,
      DEFAULT_SPONSORBLOCK_ENABLED,
    ),
    rydEnabled: resolveBooleanPref(source.rydEnabled, DEFAULT_RYD_ENABLED),
  };
}

// ---------------------------------------------------------------------------
// Privacy preferences (proxy, community lookups, history)
// ---------------------------------------------------------------------------

export type PrivacyProxyKind = "none" | "piped" | "invidious";

export const PRIVACY_PROXY_KIND_OPTIONS: readonly SelectOption<PrivacyProxyKind>[] =
  [
    { value: "none", label: "Off" },
    { value: "piped", label: "Piped" },
    { value: "invidious", label: "Invidious" },
  ];

export const DEFAULT_PRIVACY_PROXY_ENABLED = false;
export const DEFAULT_PRIVACY_PROXY_KIND: PrivacyProxyKind = "none";
export const DEFAULT_PRIVACY_PROXY_INSTANCE_URL = "";
export const DEFAULT_DEARROW_ENABLED = false;
export const DEFAULT_WATCH_HISTORY_PAUSED = false;
export const DEFAULT_LOCAL_ONLY_HISTORY_MODE = false;

export interface PrivacyPreferences {
  readonly privacyProxyEnabled: boolean;
  readonly privacyProxyKind: PrivacyProxyKind;
  readonly privacyProxyInstanceUrl: string;
  readonly sponsorBlockEnabled: boolean;
  readonly deArrowEnabled: boolean;
  readonly watchHistoryPaused: boolean;
  readonly localOnlyHistoryMode: boolean;
}

export type PrivacyPreferencesPatch = Partial<PrivacyPreferences>;

export const DEFAULT_PRIVACY_PREFERENCES: PrivacyPreferences = Object.freeze({
  privacyProxyEnabled: DEFAULT_PRIVACY_PROXY_ENABLED,
  privacyProxyKind: DEFAULT_PRIVACY_PROXY_KIND,
  privacyProxyInstanceUrl: DEFAULT_PRIVACY_PROXY_INSTANCE_URL,
  sponsorBlockEnabled: DEFAULT_SPONSORBLOCK_ENABLED,
  deArrowEnabled: DEFAULT_DEARROW_ENABLED,
  watchHistoryPaused: DEFAULT_WATCH_HISTORY_PAUSED,
  localOnlyHistoryMode: DEFAULT_LOCAL_ONLY_HISTORY_MODE,
});

export function isPrivacyProxyKind(value: unknown): value is PrivacyProxyKind {
  return PRIVACY_PROXY_KIND_OPTIONS.some((option) => option.value === value);
}

const PRIVACY_INSTANCE_URL_MAX_LENGTH = 2048;

/**
 * Pure HTTPS-only origin validator for proxy instance URLs. Rejects plain
 * HTTP, credentials, queries/fragments, non-root paths, non-443 ports,
 * control characters, and local/loopback/private/link-local hosts so a
 * stored instance URL can never become an SSRF pivot.
 */
export function isValidPrivacyInstanceUrl(raw: unknown): boolean {
  if (typeof raw !== "string") return false;
  // Validators are strict: callers trim before calling, so any leftover
  // whitespace or control character is rejected outright.
  const trimmed = raw;
  if (trimmed.length === 0 || trimmed.length > PRIVACY_INSTANCE_URL_MAX_LENGTH) {
    return false;
  }
  if (/[\u0000-\u0020\u007f-\u009f]/.test(trimmed)) return false;
  if (!/^https:\/\//i.test(trimmed)) return false;
  if (trimmed.includes("?") || trimmed.includes("#")) return false;
  const authorityStart = trimmed.indexOf("://") + 3;
  const rest = trimmed.slice(authorityStart);
  const slash = rest.indexOf("/");
  const authority = slash === -1 ? rest : rest.slice(0, slash);
  const path = slash === -1 ? "" : rest.slice(slash);
  if (authority.length === 0) return false;
  if (authority.includes("@")) return false;
  if (path !== "" && path !== "/") return false;
  let host = authority.toLowerCase();
  const portMatch = /^(.*):(\d*)$/.exec(host);
  if (portMatch) {
    if (host.startsWith("[")) return false;
    if (portMatch[2] !== "443") return false;
    host = portMatch[1] ?? "";
  }
  if (host.length === 0 || host.endsWith(".")) return false;
  if (host === "localhost" || host.endsWith(".localhost")) return false;
  if (host.endsWith(".local") || host.endsWith(".internal")) return false;
  // Reject IPv6 literals and any dotted-numeric / hex IPv4 literal.
  if (host.startsWith("[") || host.includes(":")) return false;
  if (/^\d+(?:\.\d+){0,3}$/.test(host) || /^0x[0-9a-f.]+$/i.test(host)) return false;
  const labels = host.split(".");
  if (labels.length < 2) return false;
  for (const label of labels) {
    if (label.length === 0 || label.length > 63) return false;
    if (!/^[a-z0-9-]+$/.test(label)) return false;
    if (label.startsWith("-") || label.endsWith("-")) return false;
  }
  const tld = labels[labels.length - 1] ?? "";
  if (!/^(?:[a-z]{2,}|xn--[a-z0-9-]{2,})$/.test(tld)) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return false;
    if (parsed.username !== "" || parsed.password !== "") return false;
    if (parsed.port !== "") return false;
    if (parsed.search !== "" || parsed.hash !== "") return false;
    if (parsed.pathname !== "" && parsed.pathname !== "/") return false;
    if (parsed.hostname.toLowerCase() !== host) return false;
    return true;
  } catch {
    return false;
  }
}

function resolvePrivacyInstanceUrl(value: unknown): string {
  if (typeof value !== "string") return DEFAULT_PRIVACY_PROXY_INSTANCE_URL;
  const trimmed = value.trim();
  if (trimmed.length === 0) return DEFAULT_PRIVACY_PROXY_INSTANCE_URL;
  if (!isValidPrivacyInstanceUrl(trimmed)) return DEFAULT_PRIVACY_PROXY_INSTANCE_URL;
  try {
    return new URL(trimmed).origin;
  } catch {
    return DEFAULT_PRIVACY_PROXY_INSTANCE_URL;
  }
}

/**
 * Validates persisted privacy preferences, falling back to safe defaults for
 * missing or malformed stored data and resetting invalid instance URLs to "".
 */
export function resolvePrivacyPreferences(
  raw?: PrivacyPreferencesPatch | null,
): PrivacyPreferences {
  const source =
    raw !== null && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  return {
    privacyProxyEnabled: resolveBooleanPref(
      source.privacyProxyEnabled,
      DEFAULT_PRIVACY_PROXY_ENABLED,
    ),
    privacyProxyKind: isPrivacyProxyKind(source.privacyProxyKind)
      ? source.privacyProxyKind
      : DEFAULT_PRIVACY_PROXY_KIND,
    privacyProxyInstanceUrl: resolvePrivacyInstanceUrl(
      source.privacyProxyInstanceUrl,
    ),
    sponsorBlockEnabled: resolveBooleanPref(
      source.sponsorBlockEnabled,
      DEFAULT_SPONSORBLOCK_ENABLED,
    ),
    deArrowEnabled: resolveBooleanPref(
      source.deArrowEnabled,
      DEFAULT_DEARROW_ENABLED,
    ),
    watchHistoryPaused: resolveBooleanPref(
      source.watchHistoryPaused,
      DEFAULT_WATCH_HISTORY_PAUSED,
    ),
    localOnlyHistoryMode: resolveBooleanPref(
      source.localOnlyHistoryMode,
      DEFAULT_LOCAL_ONLY_HISTORY_MODE,
    ),
  };
}

export const DEFAULT_BACKGROUND_PRESET: AnimatedBackgroundPreset = "aurora";
export const DEFAULT_ARTWORK_COLOR_REACTIVE = true;
export const DEFAULT_ARTWORK_BLEND_PCT = 65;

export const BACKGROUND_PRESET_OPTIONS: readonly SelectOption<AnimatedBackgroundPreset>[] = [
  { value: "aurora", label: "Aurora" },
  { value: "mesh", label: "Mesh" },
  { value: "ribbon", label: "Ribbon" },
  { value: "lava", label: "Lava" },
  { value: "minimal", label: "Minimal" },
  { value: "static", label: "Static" },
  { value: "artwork", label: "Artwork" },
];

export interface AppearanceBackgroundPrefs {
  readonly backgroundPreset?: AnimatedBackgroundPreset;
  readonly artworkColorReactive?: boolean;
  readonly artworkBlendPct?: number;
}

export interface ResolvedAppearanceBackgroundPrefs {
  readonly backgroundPreset: AnimatedBackgroundPreset;
  readonly artworkColorReactive: boolean;
  readonly artworkBlendPct: number;
}

function isBackgroundPreset(value: unknown): value is AnimatedBackgroundPreset {
  return BACKGROUND_PRESET_OPTIONS.some((option) => option.value === value);
}

export function resolveAppearanceBackgroundPrefs(
  raw?: AppearanceBackgroundPrefs | null,
): ResolvedAppearanceBackgroundPrefs {
  const preset = raw?.backgroundPreset;
  const reactive = raw?.artworkColorReactive;
  const blend = raw?.artworkBlendPct;
  return {
    backgroundPreset: isBackgroundPreset(preset) ? preset : DEFAULT_BACKGROUND_PRESET,
    artworkColorReactive:
      typeof reactive === "boolean" ? reactive : DEFAULT_ARTWORK_COLOR_REACTIVE,
    artworkBlendPct:
      typeof blend === "number" && Number.isFinite(blend)
        ? clampNumber(blend, SETTINGS_BOUNDS.artworkBlendPct.min, SETTINGS_BOUNDS.artworkBlendPct.max)
        : DEFAULT_ARTWORK_BLEND_PCT,
  };
}

// ---------------------------------------------------------------------------
// Numeric bounds & formatting helpers
// ---------------------------------------------------------------------------

export interface NumericBounds {
  readonly min: number;
  readonly max: number;
  readonly step: number;
}

export const SETTINGS_BOUNDS = {
  smartRadioExploration: { min: 0, max: 1, step: 0.05 },
  backgroundIntensityPct: { min: 25, max: 150, step: 25 },
  backgroundSpeedPct: { min: 25, max: 200, step: 25 },
  backgroundBrightnessPct: { min: 25, max: 200, step: 25 },
  artworkBlendPct: { min: 0, max: 100, step: 5 },
  lyricsTextSizePct: { min: 70, max: 160, step: 10 },
  translationSizePct: { min: 70, max: 140, step: 10 },
  eqDb: { min: -12, max: 12, step: 1 },
  balance: { min: -100, max: 100, step: 5 },
  crossfadeLengthSec: { min: 1, max: 12, step: 1 },
  pillOpacityPct: { min: 10, max: 100, step: 5 },
} as const satisfies Record<string, NumericBounds>;

export function clampNumber(value: number, min: number, max: number): number {
  if (Number.isNaN(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function stepNumber(
  value: number,
  delta: number,
  min: number,
  max: number,
): number {
  const base = Number.isFinite(value) ? value : min;
  const step = Number.isFinite(delta) ? delta : 0;
  return clampNumber(base + step, min, max);
}

export function formatBalanceLabel(balance: number): string {
  const clamped = Math.round(clampNumber(balance, -100, 100));
  if (clamped === 0) return "Center";
  return clamped < 0 ? `L ${Math.abs(clamped)}` : `R ${clamped}`;
}

export function formatDbLabel(db: number): string {
  const rounded = Math.round(Number.isFinite(db) ? db : 0);
  if (rounded === 0) return "0 dB";
  return rounded > 0 ? `+${rounded} dB` : `${rounded} dB`;
}

export function cycleSelectOption<T>(
  options: readonly SelectOption<T>[],
  current: T,
  dir: 1 | -1 = 1,
): T {
  if (options.length === 0) return current;
  const index = options.findIndex((option) => option.value === current);
  if (index < 0) {
    return dir < 0 ? options[options.length - 1].value : options[0].value;
  }
  const next = (index + dir + options.length) % options.length;
  return options[next].value;
}

// ---------------------------------------------------------------------------
// Theme gallery helpers
// ---------------------------------------------------------------------------

export function filterThemes(
  themes: readonly ThemeDefinition[],
  filter: ThemeFilter,
  installedIds: readonly ThemeId[],
): readonly ThemeDefinition[] {
  switch (filter) {
    case "all":
      return themes;
    case "dark":
      return themes.filter((theme) => theme.hasDark);
    case "light":
      return themes.filter((theme) => theme.hasLight);
    case "dual":
      return themes.filter((theme) => theme.hasDark && theme.hasLight);
    case "installed": {
      const installed = new Set<ThemeId>(installedIds);
      return themes.filter((theme) => installed.has(theme.id));
    }
    default:
      return themes;
  }
}

export function partitionThemes(
  themes: readonly ThemeDefinition[],
  installedIds: readonly ThemeId[],
): { installed: readonly ThemeDefinition[]; gallery: readonly ThemeDefinition[] } {
  const installedSet = new Set<ThemeId>(installedIds);
  const installed: ThemeDefinition[] = [];
  const gallery: ThemeDefinition[] = [];
  for (const theme of themes) {
    if (installedSet.has(theme.id)) installed.push(theme);
    else gallery.push(theme);
  }
  return { installed, gallery };
}

export { ALL_THEMES };

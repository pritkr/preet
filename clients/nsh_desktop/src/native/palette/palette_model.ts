/**
 * Pure headless model for Preet's Aeri-style Command Palette (Cmd+K).
 * Zero `"nsh"` imports so all logic is directly unit-testable under `bun test`.
 * Zero raw hex literals; UI consumes semantic tokens from `ResolvedTheme`.
 */

import type { PreetIconName } from "../icons/PreetIcons";
import type {
  ExtendedLibraryTab,
  SettingsSubPageId,
} from "../../runtime/nav_store";
import type { AppearanceMode, ThemeId } from "../../themes";

export type PaletteCategory =
  | "recent_commands"
  | "recent"
  | "navigation"
  | "playback"
  | "tracks"
  | "playlists"
  | "themes"
  | "appearance"
  | "equalizer"
  | "account";

export interface PaletteCategoryMeta {
  readonly id: PaletteCategory;
  readonly label: string;
  readonly order: number;
}

export const PALETTE_CATEGORIES: readonly PaletteCategoryMeta[] = [
  { id: "recent_commands", label: "Recent Commands", order: 0 },
  { id: "recent", label: "Recent Searches", order: 1 },
  { id: "navigation", label: "Navigation", order: 2 },
  { id: "playback", label: "Playback", order: 3 },
  { id: "tracks", label: "Tracks", order: 4 },
  { id: "playlists", label: "Playlists", order: 5 },
  { id: "themes", label: "Themes", order: 6 },
  { id: "appearance", label: "Visual & Background", order: 7 },
  { id: "equalizer", label: "Equalizer Presets", order: 8 },
  { id: "account", label: "Account", order: 9 },
] as const;

export const PALETTE_CATEGORY_ORDER: Readonly<Record<PaletteCategory, number>> = {
  recent_commands: 0,
  recent: 1,
  navigation: 2,
  playback: 3,
  tracks: 4,
  playlists: 5,
  themes: 6,
  appearance: 7,
  equalizer: 8,
  account: 9,
};

export const PALETTE_CATEGORY_LABELS: Readonly<Record<PaletteCategory, string>> = {
  recent_commands: "Recent Commands",
  recent: "Recent Searches",
  navigation: "Navigation",
  playback: "Playback",
  tracks: "Tracks",
  playlists: "Playlists",
  themes: "Themes",
  appearance: "Visual & Background",
  equalizer: "Equalizer Presets",
  account: "Account",
};

/** Default cap for recently executed command IDs surfaced in the palette. */
export const DEFAULT_MAX_RECENT_COMMANDS = 5;

/** Sleep timer presets surfaced in the palette and Playback settings. */
export type SleepTimerOption = "off" | "15m" | "30m" | "45m" | "60m" | "end_of_track";

export interface SleepTimerChoice {
  readonly id: SleepTimerOption;
  readonly label: string;
  readonly minutes: number | null;
}

/** Ordered sleep timer choices; `minutes` is null for `off` and `end_of_track`. */
export const SLEEP_TIMER_OPTIONS: readonly SleepTimerChoice[] = [
  { id: "off", label: "Off", minutes: null },
  { id: "15m", label: "15m", minutes: 15 },
  { id: "30m", label: "30m", minutes: 30 },
  { id: "45m", label: "45m", minutes: 45 },
  { id: "60m", label: "60m", minutes: 60 },
  { id: "end_of_track", label: "End of track", minutes: null },
] as const;

/**
 * Formats remaining sleep timer time as `m:ss` (or `h:mm:ss` past an hour).
 * Returns `"End of track"` when `endOfTrack` is set, and `""` for
 * null/undefined/NaN/non-positive input.
 */
export function formatSleepTimerRemaining(
  remainingMs: number | null | undefined,
  endOfTrack?: boolean,
): string {
  if (endOfTrack === true) return "End of track";
  if (typeof remainingMs !== "number" || !Number.isFinite(remainingMs) || remainingMs <= 0) {
    return "";
  }
  const totalSeconds = Math.ceil(remainingMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const secondsLabel = String(seconds).padStart(2, "0");
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${secondsLabel}`;
  }
  return `${minutes}:${secondsLabel}`;
}

/** Discriminated union of executable actions so callers wire zero dead buttons. */
export type PaletteAction =
  | { type: "navigate_home" }
  | { type: "navigate_explore" }
  | { type: "navigate_search"; query?: string }
  | { type: "navigate_library"; tab: ExtendedLibraryTab }
  | { type: "navigate_listen_together"; roomCode?: string }
  | { type: "open_settings"; section?: SettingsSubPageId }
  | { type: "open_now_playing" }
  | { type: "open_queue" }
  | { type: "open_video"; videoId?: string }
  | { type: "open_radio" }
  | { type: "playback_toggle" }
  | { type: "playback_next" }
  | { type: "playback_prev" }
  | { type: "playback_toggle_shuffle" }
  | { type: "playback_cycle_repeat" }
  | { type: "playback_toggle_mute" }
  | { type: "toggle_media_mode" }
  | { type: "play_track"; videoId: string; title: string; artist?: string; artworkUrl?: string }
  | { type: "open_playlist"; id: string; title: string }
  | { type: "set_theme"; themeId: ThemeId }
  | { type: "set_appearance"; appearance: AppearanceMode }
  | { type: "toggle_dynamic_background" }
  | { type: "toggle_frosted_glass" }
  | { type: "toggle_reduce_motion" }
  | { type: "set_eq_preset"; presetId: string; label: string }
  | { type: "account_open_switcher" }
  | { type: "account_sign_in" }
  | { type: "account_refresh" }
  | { type: "account_sign_out" }
  | { type: "set_sleep_timer"; option: SleepTimerOption }
  | { type: "toggle_lyrics" }
  | { type: "toggle_lyrics_script" }
  | { type: "copy_lyrics_quote" }
  | { type: "open_listening_insights" }
  | { type: "scan_local_folders" }
  | { type: "import_playlist" }
  | { type: "export_playlist"; format: PlaylistExportFormat }
  | { type: "switch_song_video"; mode: "audio" | "video" }
  | { type: "search_recent"; query: string };

/** Portable playlist export formats surfaced by palette quick commands. */
export type PlaylistExportFormat = "m3u8" | "json";

export interface PaletteItem {
  readonly id: string;
  readonly category: PaletteCategory;
  readonly title: string;
  readonly subtitle?: string;
  readonly icon: PreetIconName;
  readonly keywords?: readonly string[];
  readonly shortcut?: string;
  readonly active?: boolean;
  readonly priority?: number;
  readonly action: PaletteAction;
}

export interface PaletteThemeOption {
  readonly id: ThemeId;
  readonly name: string;
  readonly description?: string;
}

export interface PaletteTrackOption {
  readonly videoId: string;
  readonly title: string;
  readonly artist?: string;
  readonly artworkUrl?: string;
}

export interface PalettePlaylistOption {
  readonly id: string;
  readonly name: string;
  readonly trackCount?: number;
}

export interface PaletteEqPresetOption {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
}

export interface PaletteBuildInput {
  readonly currentThemeId?: ThemeId;
  readonly currentAppearance?: AppearanceMode;
  readonly dynamicBackgroundEnabled?: boolean;
  readonly frostedGlassEnabled?: boolean;
  readonly reduceMotion?: boolean;
  readonly currentEqPresetId?: string;
  readonly isAuthenticated?: boolean;
  readonly activeAccountName?: string;
  readonly hasActiveTrack?: boolean;
  readonly isPlaying?: boolean;
  readonly isMuted?: boolean;
  readonly isShuffleOn?: boolean;
  readonly repeatLabel?: string;
  readonly mediaMode?: "audio" | "video";
  readonly themes?: readonly PaletteThemeOption[];
  readonly eqPresets?: readonly PaletteEqPresetOption[];
  readonly recentCommandIds?: readonly string[];
  readonly recentSearches?: readonly string[];
  readonly tracks?: readonly PaletteTrackOption[];
  readonly playlists?: readonly PalettePlaylistOption[];
  readonly sleepTimerOption?: SleepTimerOption;
  readonly sleepTimerRemainingMs?: number | null;
  readonly exportPlaylistName?: string;
  readonly lyricsScriptRomanized?: boolean;
}

export interface PaletteGroupedSection {
  readonly category: PaletteCategory;
  readonly label: string;
  readonly items: readonly PaletteItem[];
}

export interface PaletteKeyboardState {
  readonly query: string;
  readonly selectedIndex: number;
}

export type PaletteKeyResult =
  | { readonly type: "select"; readonly selectedIndex: number }
  | { readonly type: "execute"; readonly selectedIndex: number }
  | { readonly type: "close" }
  | { readonly type: "noop" };

export interface PaletteShortcutInput {
  readonly key: string;
  readonly meta?: boolean;
  readonly ctrl?: boolean;
  readonly shift?: boolean;
  readonly alt?: boolean;
}

export const DEFAULT_PALETTE_THEMES: readonly PaletteThemeOption[] = [
  { id: "studio", name: "Studio", description: "Default balanced dark & light theme" },
  { id: "paper", name: "Paper", description: "Crisp matte editorial surface, zero frost" },
  { id: "nocturne", name: "Nocturne", description: "Deep low-light listening palette" },
  { id: "sleeve", name: "Sleeve", description: "Album-cover adaptive accent palette" },
  { id: "blood", name: "Blood", description: "High-contrast obsidian & crimson" },
  { id: "dynamic-bg", name: "Dynamic BG", description: "Vivid artwork-reactive ambient mesh" },
  { id: "grayspin", name: "Grayspin", description: "Minimal neutral monochrome" },
  { id: "annie", name: "Annie", description: "Warm pastel studio accents" },
  { id: "frotia", name: "Frotia", description: "Cool frosted blue glass" },
  { id: "everforest-dark", name: "Everforest Dark", description: "Soft botanical dark tones" },
  { id: "daylight-paper", name: "Daylight Paper", description: "Bright matte daylight surface" },
] as const;

export const DEFAULT_PALETTE_EQ_PRESETS: readonly PaletteEqPresetOption[] = [
  { id: "flat", label: "Flat", description: "Neutral reference response" },
  { id: "bass_boost", label: "Bass Boost", description: "Extra low-end punch" },
  { id: "vocal", label: "Vocal", description: "Crisp midrange clarity" },
  { id: "warm", label: "Warm", description: "Smooth rolled-off highs" },
  { id: "bright", label: "Bright", description: "Airy presence and sparkle" },
  { id: "acoustic", label: "Acoustic", description: "Natural strings and voice" },
  { id: "electronic", label: "Electronic", description: "Tight sub-bass and highs" },
  { id: "late_night", label: "Late Night", description: "Gentle dynamics for quiet listening" },
] as const;

/** Canonical keycap labels shown in the palette chrome and result rows. */
export const PALETTE_KEY_HINTS = {
  toggle: "⌘K",
  close: "Esc",
  run: "Enter",
  navigate: "↑↓",
} as const;

const SHORTCUT_MODIFIER_SYMBOLS: Readonly<Record<string, string>> = {
  ctrl: "⌃",
  control: "⌃",
  "⌃": "⌃",
  alt: "⌥",
  opt: "⌥",
  option: "⌥",
  "⌥": "⌥",
  shift: "⇧",
  "⇧": "⇧",
  cmd: "⌘",
  command: "⌘",
  meta: "⌘",
  super: "⌘",
  win: "⌘",
  mod: "⌘",
  "⌘": "⌘",
};

const SHORTCUT_MODIFIER_ORDER: readonly string[] = ["⌃", "⌥", "⇧", "⌘"];

const SHORTCUT_KEY_SYMBOLS: Readonly<Record<string, string>> = {
  enter: "Enter",
  return: "Enter",
  esc: "Esc",
  escape: "Esc",
  space: "Space",
  spacebar: "Space",
  tab: "Tab",
  up: "↑",
  arrowup: "↑",
  down: "↓",
  arrowdown: "↓",
  left: "←",
  arrowleft: "←",
  right: "→",
  arrowright: "→",
  delete: "⌫",
  backspace: "⌫",
  pageup: "PgUp",
  pgup: "PgUp",
  pagedown: "PgDn",
  pgdn: "PgDn",
};

/**
 * Formats a shortcut into a crisp keycap label: "Cmd+Shift+P" -> "⇧⌘P",
 * "Ctrl+K" -> "⌃K", "Esc"/"Escape" -> "Esc", "Return" -> "Enter".
 * Accepts "Cmd+…", "Ctrl+…", "mod+…", plain keys and already-symbolic hints.
 */
export function formatShortcutHint(shortcut: string | null | undefined): string {
  if (typeof shortcut !== "string") return "";
  const trimmed = shortcut.trim();
  if (!trimmed) return "";
  if (trimmed === "+") return "+";

  const rawParts = trimmed.split("+");
  const modifiers = new Set<string>();
  let key = "";
  for (let i = 0; i < rawParts.length; i++) {
    const part = rawParts[i].trim();
    if (!part) continue;
    const lowered = part.toLowerCase();
    const modifier = SHORTCUT_MODIFIER_SYMBOLS[lowered];
    if (modifier !== undefined) {
      modifiers.add(modifier);
      continue;
    }
    key = SHORTCUT_KEY_SYMBOLS[lowered] ?? part;
  }

  if (modifiers.size === 0 && !key) return "";
  let out = "";
  for (let i = 0; i < SHORTCUT_MODIFIER_ORDER.length; i++) {
    const symbol = SHORTCUT_MODIFIER_ORDER[i];
    if (modifiers.has(symbol)) out += symbol;
  }
  if (key) out += key.length === 1 ? key.toUpperCase() : key;
  return out || trimmed;
}

/**
 * Detects Cmd+K (macOS) or Ctrl+K (Windows/Linux) to toggle the Command Palette.
 * Intentionally ignores Shift/Alt combinations so other chords remain free.
 */
export function isPaletteShortcut(input: PaletteShortcutInput): boolean {
  if (typeof input.key !== "string") return false;
  if (input.shift === true || input.alt === true) return false;
  return input.key.toLowerCase() === "k" && (input.meta === true || input.ctrl === true);
}

/**
 * Normalizes a search query for consistent fuzzy matching.
 */
export function normalizePaletteQuery(query: string): string {
  if (typeof query !== "string") return "";
  return query.trim().toLowerCase().replace(/\s+/g, " ");
}

const FIELD_SPLIT_RE = /[\s\-_·/:]+/;
const FIELD_DELIMITER_RE = /[\s\-_·/:]/;

/** Pre-normalized scoring view of a single string field. */
interface PreparedField {
  readonly text: string;
  readonly words: readonly string[];
}

/** Pre-normalized scoring view of a palette item, cached by object identity. */
interface PreparedPaletteItem {
  readonly title: PreparedField;
  readonly subtitle: PreparedField | null;
  readonly category: PreparedField;
  readonly keywords: readonly PreparedField[];
  readonly priority: number;
}

const EMPTY_FIELD: PreparedField = { text: "", words: [] };

function prepareField(raw: string): PreparedField {
  if (typeof raw !== "string") return EMPTY_FIELD;
  const text = raw.trim().toLowerCase();
  if (!text) return EMPTY_FIELD;
  return { text, words: text.split(FIELD_SPLIT_RE) };
}

function isFieldDelimiter(ch: string): boolean {
  if (ch.length === 0) return false;
  const code = ch.charCodeAt(0);
  if (code === 32 || code === 45 || code === 47 || code === 58 || code === 95 || code === 183) {
    return true; // space - / : _ ·
  }
  if (code < 128) return code >= 9 && code <= 13; // \t \n \v \f \r
  return FIELD_DELIMITER_RE.test(ch);
}

/** Category labels never change, so normalize them once at module load. */
const PREPARED_CATEGORY_LABELS: Readonly<Record<PaletteCategory, PreparedField>> = {
  recent_commands: prepareField(PALETTE_CATEGORY_LABELS.recent_commands),
  recent: prepareField(PALETTE_CATEGORY_LABELS.recent),
  navigation: prepareField(PALETTE_CATEGORY_LABELS.navigation),
  playback: prepareField(PALETTE_CATEGORY_LABELS.playback),
  tracks: prepareField(PALETTE_CATEGORY_LABELS.tracks),
  playlists: prepareField(PALETTE_CATEGORY_LABELS.playlists),
  themes: prepareField(PALETTE_CATEGORY_LABELS.themes),
  appearance: prepareField(PALETTE_CATEGORY_LABELS.appearance),
  equalizer: prepareField(PALETTE_CATEGORY_LABELS.equalizer),
  account: prepareField(PALETTE_CATEGORY_LABELS.account),
};

const preparedItemCache = new WeakMap<PaletteItem, PreparedPaletteItem>();

function preparePaletteItem(item: PaletteItem): PreparedPaletteItem {
  const cached = preparedItemCache.get(item);
  if (cached !== undefined) return cached;

  const rawPriority = item.priority;
  const priority =
    typeof rawPriority === "number" && Number.isFinite(rawPriority) ? rawPriority : 0;

  let keywords: PreparedField[];
  if (item.keywords && item.keywords.length > 0) {
    keywords = new Array<PreparedField>(item.keywords.length);
    for (let i = 0; i < item.keywords.length; i++) {
      keywords[i] = prepareField(item.keywords[i]);
    }
  } else {
    keywords = [];
  }

  const prepared: PreparedPaletteItem = {
    title: prepareField(item.title),
    subtitle: item.subtitle ? prepareField(item.subtitle) : null,
    category: PREPARED_CATEGORY_LABELS[item.category] ?? EMPTY_FIELD,
    keywords,
    priority,
  };
  preparedItemCache.set(item, prepared);
  return prepared;
}

/**
 * Scores a single pre-normalized string field against a normalized query.
 * Higher score = stronger match; 0 = no match.
 */
function scorePreparedField(field: PreparedField, query: string): number {
  const target = field.text;
  if (!target || !query) return 0;

  if (target === query) return 1000;
  if (target.startsWith(query)) {
    // A clean prefix ending on a word boundary is not penalised for length,
    // so "theme" ranks "Theme: Paper" the same as "Theme: Day-Break".
    const boundary = target.charAt(query.length);
    if (boundary === "" || isFieldDelimiter(boundary)) return 820;
    return 820 - Math.min(100, target.length - query.length);
  }

  // Word-boundary prefix match
  const words = field.words;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w === query) return 760;
    if (w.startsWith(query)) return 680 - Math.min(60, i * 8);
  }

  // Contiguous substring match
  const subIdx = target.indexOf(query);
  if (subIdx !== -1) {
    return 540 - Math.min(120, subIdx * 4);
  }

  // Ordered fuzzy subsequence match
  let qi = 0;
  let score = 0;
  let consecutive = 0;
  let firstMatchIdx = -1;
  for (let ti = 0; ti < target.length && qi < query.length; ti++) {
    if (target[ti] === query[qi]) {
      if (firstMatchIdx === -1) firstMatchIdx = ti;
      consecutive += 1;
      score += 12 + consecutive * 8;
      if (ti === 0 || isFieldDelimiter(target.charAt(ti - 1))) {
        score += 14;
      }
      qi += 1;
    } else {
      consecutive = 0;
    }
  }
  if (qi < query.length) return 0;
  const penalty = Math.min(80, Math.max(0, firstMatchIdx * 2));
  return Math.max(1, Math.min(420, 120 + score - penalty));
}

/**
 * Best single-term score across title, subtitle, category label and keywords.
 * Returns 0 when the term matches none of them.
 */
function scoreItemForToken(prepared: PreparedPaletteItem, token: string): number {
  const titleScore = scorePreparedField(prepared.title, token);
  const subtitleScore = prepared.subtitle
    ? scorePreparedField(prepared.subtitle, token) * 0.72
    : 0;
  const categoryScore = scorePreparedField(prepared.category, token) * 0.55;

  let keywordScore = 0;
  const keywords = prepared.keywords;
  for (let i = 0; i < keywords.length; i++) {
    const candidate = scorePreparedField(keywords[i], token) * 0.72;
    if (candidate > keywordScore) keywordScore = candidate;
  }

  return Math.max(titleScore, subtitleScore, categoryScore, keywordScore);
}

/**
 * Splits a normalized query into tokens once; returns null for single-term
 * queries so the phrase score is used directly.
 */
function tokenizeNormalizedQuery(q: string): string[] | null {
  if (q.indexOf(" ") === -1) return null;
  return q.split(" ");
}

/**
 * Scores a prepared item against an already-normalized query and tokens.
 * Multi-term queries ("account sign out", "theme nocturne", "playback mute")
 * match when every term hits somewhere, so navigation stays fast without
 * typing exact contiguous titles.
 */
function scorePreparedItem(
  prepared: PreparedPaletteItem,
  q: string,
  tokens: readonly string[] | null,
): number {
  const priority = prepared.priority;
  if (!q) return 1 + priority;

  const phraseScore = scoreItemForToken(prepared, q);
  if (tokens === null) return phraseScore > 0 ? phraseScore + priority : 0;

  let tokenSum = 0;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (!token) continue;
    const tokenScore = scoreItemForToken(prepared, token);
    if (tokenScore <= 0) {
      tokenSum = -1;
      break;
    }
    tokenSum += tokenScore;
  }
  const tokenScore = tokenSum > 0 ? tokenSum / tokens.length : 0;
  const best = Math.max(phraseScore, tokenScore);
  return best > 0 ? best + priority : 0;
}

/**
 * Computes the fuzzy match score for a PaletteItem against a query.
 * Empty query returns a positive base score so items preserve curated ordering.
 */
export function scorePaletteMatch(query: string, item: PaletteItem): number {
  const q = normalizePaletteQuery(query);
  return scorePreparedItem(preparePaletteItem(item), q, tokenizeNormalizedQuery(q));
}

/**
 * Filters and ranks palette items for the given query.
 * Deterministic tie-breaking by score desc, category order asc, original index asc.
 */
export function filterPaletteItems(
  items: readonly PaletteItem[],
  query: string,
  maxItems = 60,
): PaletteItem[] {
  const q = normalizePaletteQuery(query);
  const limit = Number.isFinite(maxItems) && maxItems > 0 ? Math.floor(maxItems) : 60;

  if (!q) {
    return items.slice(0, limit);
  }

  const tokens = tokenizeNormalizedQuery(q);
  const scored: Array<{ item: PaletteItem; score: number; index: number }> = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.category === "recent_commands") continue;
    const score = scorePreparedItem(preparePaletteItem(item), q, tokens);
    if (score > 0) {
      scored.push({ item, score, index: i });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const catDiff =
      PALETTE_CATEGORY_ORDER[a.item.category] - PALETTE_CATEGORY_ORDER[b.item.category];
    if (catDiff !== 0) return catDiff;
    return a.index - b.index;
  });

  return scored.slice(0, limit).map((entry) => entry.item);
}

/**
 * Groups filtered items by category while preserving order inside each group.
 */
export function groupPaletteItems(
  items: readonly PaletteItem[],
): PaletteGroupedSection[] {
  const buckets = new Map<PaletteCategory, PaletteItem[]>();
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const existing = buckets.get(item.category);
    if (existing) {
      existing.push(item);
    } else {
      buckets.set(item.category, [item]);
    }
  }

  const sections: PaletteGroupedSection[] = [];
  for (const meta of PALETTE_CATEGORIES) {
    const list = buckets.get(meta.id);
    if (list && list.length > 0) {
      sections.push({
        category: meta.id,
        label: meta.label,
        items: list,
      });
    }
  }
  return sections;
}

/**
 * Formats a grouped section header with its live item count,
 * e.g. `NAVIGATION · 12`.
 */
export function formatPaletteSectionHeader(
  section: Pick<PaletteGroupedSection, "label" | "items">,
): string {
  const label = typeof section.label === "string" ? section.label : "";
  return `${label.toUpperCase()} · ${section.items.length}`;
}

/**
 * Picks a small, deterministic set of high-priority navigation/playback
 * fallback items for empty or no-result states. Sorted by priority descending
 * with original index as the tie-breaker, capped at `maxCount`.
 */
export function getPaletteEmptySuggestions(
  items: readonly PaletteItem[],
  maxCount = 4,
): PaletteItem[] {
  const limit = Number.isFinite(maxCount) ? Math.max(0, Math.floor(maxCount)) : 4;
  if (limit === 0 || !items || items.length === 0) return [];

  const candidates: Array<{ item: PaletteItem; index: number; priority: number }> = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!item) continue;
    if (item.category !== "navigation" && item.category !== "playback") continue;
    const raw = item.priority;
    const priority = typeof raw === "number" && Number.isFinite(raw) ? raw : 0;
    candidates.push({ item, index: i, priority });
  }

  candidates.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    return a.index - b.index;
  });

  return candidates.slice(0, limit).map((entry) => entry.item);
}

/**
 * Pure keyboard handler for ArrowUp/ArrowDown/Home/End/Enter/Escape.
 * Supports Ctrl+P / Ctrl+N Emacs bindings for power users.
 */
export function handlePaletteKey(
  state: PaletteKeyboardState,
  key: string,
  itemCount: number,
  modifiers?: { ctrl?: boolean; meta?: boolean },
): PaletteKeyResult {
  if (typeof key !== "string" || key.length === 0) return { type: "noop" };
  const lowered = key.toLowerCase();

  if (lowered === "escape" || lowered === "esc") {
    return { type: "close" };
  }

  if (itemCount <= 0) {
    return { type: "noop" };
  }

  const current = Math.max(0, Math.min(itemCount - 1, Math.floor(state.selectedIndex)));

  if (lowered === "arrowdown" || (modifiers?.ctrl === true && lowered === "n")) {
    return { type: "select", selectedIndex: (current + 1) % itemCount };
  }

  if (lowered === "arrowup" || (modifiers?.ctrl === true && lowered === "p")) {
    return { type: "select", selectedIndex: (current - 1 + itemCount) % itemCount };
  }

  if (lowered === "home") {
    return { type: "select", selectedIndex: 0 };
  }

  if (lowered === "end") {
    return { type: "select", selectedIndex: itemCount - 1 };
  }

  if (lowered === "enter" || lowered === "return") {
    return { type: "execute", selectedIndex: current };
  }

  return { type: "noop" };
}

/**
 * Deduplicates, trims, and caps recent search strings.
 */
export function sanitizeRecentSearches(
  recent: readonly string[] | undefined,
  maxCount = 6,
): string[] {
  if (!recent || recent.length === 0) return [];
  const limit = Number.isFinite(maxCount) && maxCount > 0 ? Math.floor(maxCount) : 6;
  const seen = new Set<string>();
  const out: string[] = [];
  for (let i = 0; i < recent.length; i++) {
    const raw = recent[i];
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
    if (out.length >= limit) break;
  }
  return out;
}

const RECENT_COMMAND_PREFIX = "recent_cmd:";

/**
 * Strips the synthetic `recent_cmd:` prefix and excludes `search_recent` rows
 * so recorded IDs always point to a canonical command.
 */
export function canonicalPaletteCommandId(
  item: Pick<PaletteItem, "id" | "action"> | null | undefined,
): string | null {
  if (!item || typeof item.id !== "string") return null;
  if (item.action?.type === "search_recent") return null;
  const trimmed = item.id.trim();
  if (!trimmed) return null;
  const canonical = trimmed.startsWith(RECENT_COMMAND_PREFIX)
    ? trimmed.slice(RECENT_COMMAND_PREFIX.length)
    : trimmed;
  if (!canonical || canonical.startsWith("recent:")) return null;
  return canonical;
}

/**
 * Deduplicates, trims, normalizes `recent_cmd:` prefixes, and caps recent command IDs.
 */
export function sanitizeRecentCommandIds(
  recent: readonly string[] | undefined,
  maxCount = DEFAULT_MAX_RECENT_COMMANDS,
): string[] {
  if (!recent || recent.length === 0) return [];
  const limit =
    Number.isFinite(maxCount) && maxCount > 0 ? Math.floor(maxCount) : DEFAULT_MAX_RECENT_COMMANDS;
  const seen = new Set<string>();
  const out: string[] = [];
  for (let i = 0; i < recent.length; i++) {
    const raw = recent[i];
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const canonical = trimmed.startsWith(RECENT_COMMAND_PREFIX)
      ? trimmed.slice(RECENT_COMMAND_PREFIX.length)
      : trimmed;
    if (!canonical || canonical.startsWith("recent:") || seen.has(canonical)) continue;
    seen.add(canonical);
    out.push(canonical);
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * Records an executed command ID at the front of the recent commands list,
 * deduplicating and capping at `maxCount`.
 */
export function recordRecentCommandId(
  recent: readonly string[] | undefined,
  commandId: string,
  maxCount = DEFAULT_MAX_RECENT_COMMANDS,
): string[] {
  const limit =
    Number.isFinite(maxCount) && maxCount > 0 ? Math.floor(maxCount) : DEFAULT_MAX_RECENT_COMMANDS;
  const trimmed = typeof commandId === "string" ? commandId.trim() : "";
  const canonical = trimmed.startsWith(RECENT_COMMAND_PREFIX)
    ? trimmed.slice(RECENT_COMMAND_PREFIX.length)
    : trimmed;
  if (!canonical || canonical.startsWith("recent:")) {
    return sanitizeRecentCommandIds(recent, limit);
  }
  return sanitizeRecentCommandIds([canonical, ...(recent ?? [])], limit);
}

/**
 * Synthesizes `recent_commands` rows from canonical items for the given recent IDs.
 */
export function buildRecentCommandItems(
  items: readonly PaletteItem[],
  recentCommandIds: readonly string[] | undefined,
  maxCount = DEFAULT_MAX_RECENT_COMMANDS,
): PaletteItem[] {
  const ids = sanitizeRecentCommandIds(recentCommandIds, maxCount);
  if (ids.length === 0 || items.length === 0) return [];
  const byId = new Map<string, PaletteItem>();
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.category === "recent" || item.category === "recent_commands") continue;
    if (!byId.has(item.id)) byId.set(item.id, item);
  }
  const out: PaletteItem[] = [];
  for (let i = 0; i < ids.length; i++) {
    const source = byId.get(ids[i]);
    if (!source) continue;
    out.push({
      ...source,
      id: `${RECENT_COMMAND_PREFIX}${source.id}`,
      category: "recent_commands",
      subtitle: source.subtitle ? `Recent · ${source.subtitle}` : "Recent command",
      priority: 30 - i,
    });
  }
  return out;
}

/**
 * Builds the complete, curated list of Command Palette actions from current app state.
 */
export function buildPaletteItems(input: PaletteBuildInput = {}): PaletteItem[] {
  const items: PaletteItem[] = [];

  // 1. Recent searches
  const recents = sanitizeRecentSearches(input.recentSearches, 6);
  for (let i = 0; i < recents.length; i++) {
    const q = recents[i];
    items.push({
      id: `recent:${q.toLowerCase()}`,
      category: "recent",
      title: q,
      subtitle: "Recent search",
      icon: "clock",
      keywords: ["history", "search", "recent"],
      priority: 20 - i,
      action: { type: "search_recent", query: q },
    });
  }

  // 2. Navigation routes
  const navItems: PaletteItem[] = [
    {
      id: "nav:home",
      category: "navigation",
      title: "Go to Home",
      subtitle: "For you & quick picks",
      icon: "home",
      keywords: ["feed", "start", "home"],
      priority: 18,
      action: { type: "navigate_home" },
    },
    {
      id: "nav:explore",
      category: "navigation",
      title: "Go to Explore",
      subtitle: "Charts, moods & new releases",
      icon: "explore",
      keywords: ["discover", "browse", "charts", "moods"],
      priority: 16,
      action: { type: "navigate_explore" },
    },
    {
      id: "nav:search",
      category: "navigation",
      title: "Search YouTube Music",
      subtitle: "Songs, albums, artists & videos",
      icon: "search",
      shortcut: "⌘F",
      keywords: ["find", "query", "lookup"],
      priority: 15,
      action: { type: "navigate_search" },
    },
    {
      id: "nav:library:songs",
      category: "navigation",
      title: "Library · Songs",
      subtitle: "Liked songs & tracks",
      icon: "music",
      keywords: ["likes", "favorites", "songs"],
      priority: 12,
      action: { type: "navigate_library", tab: "songs" },
    },
    {
      id: "nav:library:albums",
      category: "navigation",
      title: "Library · Albums",
      subtitle: "Saved albums",
      icon: "library",
      keywords: ["records", "albums", "library"],
      priority: 11,
      action: { type: "navigate_library", tab: "albums" },
    },
    {
      id: "nav:library:playlists",
      category: "navigation",
      title: "Library · Playlists",
      subtitle: "Your playlists",
      icon: "queue",
      keywords: ["mixes", "playlists", "library"],
      priority: 11,
      action: { type: "navigate_library", tab: "playlists" },
    },
    {
      id: "nav:library:podcasts",
      category: "navigation",
      title: "Library · Podcasts",
      subtitle: "Saved shows & episodes",
      icon: "podcast",
      keywords: ["shows", "episodes", "podcasts"],
      priority: 9,
      action: { type: "navigate_library", tab: "podcasts" },
    },
    {
      id: "nav:library:downloads",
      category: "navigation",
      title: "Library · Downloads",
      subtitle: "Offline tracks",
      icon: "bookmark",
      keywords: ["offline", "saved", "downloads"],
      priority: 9,
      action: { type: "navigate_library", tab: "downloads" },
    },
    {
      id: "nav:library:history",
      category: "navigation",
      title: "Library · History",
      subtitle: "Recently played",
      icon: "clock",
      keywords: ["played", "history", "recent"],
      priority: 8,
      action: { type: "navigate_library", tab: "history" },
    },
    {
      id: "nav:listen_together",
      category: "navigation",
      title: "Listen Together",
      subtitle: "Create or join a synced room",
      icon: "users",
      keywords: ["room", "party", "sync", "friends", "listen"],
      priority: 13,
      action: { type: "navigate_listen_together" },
    },
    {
      id: "nav:video",
      category: "navigation",
      title: "Open Music Video",
      subtitle: "Watch video & related tracks",
      icon: "video",
      keywords: ["watch", "mv", "video", "youtube"],
      priority: 13,
      action: { type: "open_video" },
    },
    {
      id: "nav:now_playing",
      category: "navigation",
      title: "Open Now Playing",
      subtitle: "Stage, lyrics & controls",
      icon: "now_playing",
      shortcut: "F",
      keywords: ["stage", "lyrics", "player", "full"],
      priority: 12,
      action: { type: "open_now_playing" },
    },
    {
      id: "nav:queue",
      category: "navigation",
      title: "Toggle Queue",
      subtitle: "View & reorder up next",
      icon: "queue",
      shortcut: "Q",
      keywords: ["up next", "queue", "list"],
      priority: 12,
      action: { type: "open_queue" },
    },
    {
      id: "nav:listening_insights",
      category: "navigation",
      title: "Listening Insights",
      subtitle: "Top artists, minutes & listening clock (local only)",
      icon: "clock",
      keywords: [
        "insights",
        "listening insights",
        "stats",
        "statistics",
        "history",
        "top artists",
        "minutes",
        "analytics",
      ],
      priority: 14,
      action: { type: "open_listening_insights" },
    },
    {
      id: "nav:scan_local_folders",
      category: "navigation",
      title: "Scan Local Folders",
      subtitle: "Rescan local music folders for new audio files",
      icon: "refresh",
      keywords: [
        "local",
        "local folders",
        "scan",
        "rescan",
        "scan local folders",
        "folders",
        "files",
        "music",
        "library",
        "offline",
      ],
      priority: 13,
      action: { type: "scan_local_folders" },
    },
    {
      id: "nav:settings",
      category: "navigation",
      title: "Open Settings",
      subtitle: "Audio, look, lyrics & account",
      icon: "settings",
      shortcut: "⌘,",
      keywords: ["preferences", "config", "settings"],
      priority: 10,
      action: { type: "open_settings" },
    },
    {
      id: "nav:settings:music_videos",
      category: "navigation",
      title: "Settings · Music Videos",
      subtitle: "Quality, captions & SponsorBlock",
      icon: "captions",
      keywords: ["sponsorblock", "subtitles", "quality", "video settings"],
      priority: 8,
      action: { type: "open_settings", section: "music_videos" },
    },
    {
      id: "nav:settings:equalizer",
      category: "navigation",
      title: "Settings · Equalizer",
      subtitle: "EQ bands, presets & limiter",
      icon: "sliders",
      keywords: ["eq", "bass", "sound", "audio"],
      priority: 8,
      action: { type: "open_settings", section: "equalizer" },
    },
    {
      id: "nav:settings:themes",
      category: "navigation",
      title: "Settings · Themes",
      subtitle: "Gallery & appearance mode",
      icon: "themes",
      keywords: ["colors", "dark", "light", "theme gallery"],
      priority: 8,
      action: { type: "open_settings", section: "themes" },
    },
  ];
  items.push(...navItems);

  // 3. Playback commands
  const nextModeLabel =
    input.mediaMode === "video" ? "Switch to Audio Mode" : "Switch to Video Mode";
  const nextMediaTarget = input.mediaMode === "video" ? "audio" : "video";
  items.push(
    {
      id: "playback:toggle",
      category: "playback",
      title: input.isPlaying ? "Pause" : "Play",
      subtitle: input.hasActiveTrack ? "Toggle current track playback" : "Resume playback",
      icon: input.isPlaying ? "pause" : "play",
      shortcut: "Space",
      keywords: ["play", "pause", "resume", "stop", "playback"],
      priority: 15,
      action: { type: "playback_toggle" },
    },
    {
      id: "playback:next",
      category: "playback",
      title: "Next Track",
      subtitle: "Skip to the next song in queue",
      icon: "next",
      shortcut: "N",
      keywords: ["skip", "forward", "next"],
      priority: 12,
      action: { type: "playback_next" },
    },
    {
      id: "playback:prev",
      category: "playback",
      title: "Previous Track",
      subtitle: "Restart or go back one track",
      icon: "prev",
      shortcut: "P",
      keywords: ["previous", "back", "rewind"],
      priority: 11,
      action: { type: "playback_prev" },
    },
    {
      id: "playback:shuffle",
      category: "playback",
      title: input.isShuffleOn ? "Disable Shuffle" : "Enable Shuffle",
      subtitle: "Toggle random queue order",
      icon: "shuffle",
      active: input.isShuffleOn === true,
      keywords: ["random", "mix", "shuffle"],
      priority: 10,
      action: { type: "playback_toggle_shuffle" },
    },
    {
      id: "playback:repeat",
      category: "playback",
      title: input.repeatLabel ? `Cycle Repeat (${input.repeatLabel})` : "Cycle Repeat Mode",
      subtitle: "Off → All → One",
      icon: input.repeatLabel === "One" ? "repeat_one" : "repeat",
      keywords: ["loop", "repeat", "one", "all"],
      priority: 10,
      action: { type: "playback_cycle_repeat" },
    },
    {
      id: "playback:mute",
      category: "playback",
      title: input.isMuted ? "Unmute Audio" : "Mute Audio",
      subtitle: "Toggle output mute",
      icon: input.isMuted ? "volume_muted" : "volume",
      shortcut: "M",
      active: input.isMuted === true,
      keywords: ["volume", "silent", "mute", "unmute"],
      priority: 9,
      action: { type: "playback_toggle_mute" },
    },
    {
      id: "playback:media_mode",
      category: "playback",
      title: nextModeLabel,
      subtitle: "Toggle seamless Audio ↔ Music Video mode",
      icon: input.mediaMode === "video" ? "music" : "video",
      keywords: ["audio", "video", "toggle", "watch", "mv"],
      priority: 11,
      action: { type: "toggle_media_mode" },
    },
    {
      id: "playback:switch_song_video",
      category: "playback",
      title: "Switch Song / Video",
      subtitle:
        input.mediaMode === "video"
          ? "Currently playing the video · switch to song without losing position"
          : "Currently playing the song · switch to music video without losing position",
      icon: input.mediaMode === "video" ? "music" : "video",
      keywords: [
        "switch",
        "song",
        "video",
        "switch song video",
        "switch song/video",
        "music video",
        "audio",
        "watch",
        "mode",
        "mv",
      ],
      priority: 12,
      action: { type: "switch_song_video", mode: nextMediaTarget },
    },
    {
      id: "playback:radio",
      category: "playback",
      title: "Start Track Radio",
      subtitle: "Queue related tracks automatically",
      icon: "radio",
      keywords: ["radio", "mix", "autoplay", "related", "up next", "start track radio"],
      priority: 10,
      action: { type: "open_radio" },
    },
    {
      id: "playback:lyrics",
      category: "playback",
      title: "Toggle Lyrics",
      subtitle: "Show or hide synchronized lyrics",
      icon: "lyrics",
      shortcut: "Y",
      keywords: ["lyrics", "toggle lyrics", "words", "sing"],
      priority: 9,
      action: { type: "toggle_lyrics" },
    },
    {
      id: "playback:lyrics_script",
      category: "playback",
      title: "Toggle Script/Lyrics",
      subtitle:
        input.lyricsScriptRomanized === true
          ? "Showing romanized lyrics script · switch back to original"
          : "Switch lyrics between original script and romanized",
      icon: "lyrics",
      active: input.lyricsScriptRomanized === true,
      keywords: [
        "lyrics",
        "script",
        "script/lyrics",
        "toggle script/lyrics",
        "transliteration",
        "transliterate",
        "romanize",
        "romanized",
        "romanization",
        "original",
      ],
      priority: 9,
      action: { type: "toggle_lyrics_script" },
    },
    {
      id: "playback:lyrics_quote",
      category: "playback",
      title: "Copy Lyrics Quote",
      subtitle: "Copy the active lyric line as a shareable quote",
      icon: "share",
      keywords: [
        "copy",
        "lyrics",
        "quote",
        "share",
        "clipboard",
        "copy lyrics quote",
        "lyric line",
      ],
      priority: 8,
      action: { type: "copy_lyrics_quote" },
    },
    {
      id: "playback:import_playlist",
      category: "playback",
      title: "Import Playlist",
      subtitle: "Import an M3U8 or JSON playlist file",
      icon: "library",
      keywords: [
        "import",
        "import playlist",
        "playlist",
        "m3u",
        "m3u8",
        "json",
        "newpipe",
        "file",
        "portable",
      ],
      priority: 7,
      action: { type: "import_playlist" },
    },
    {
      id: "playback:export_playlist:m3u8",
      category: "playback",
      title: "Export Playlist (M3U8)",
      subtitle: input.exportPlaylistName
        ? `Export “${input.exportPlaylistName}” as an M3U8 playlist`
        : "Export the active playlist as M3U8",
      icon: "share",
      keywords: ["export", "export playlist", "playlist", "m3u", "m3u8", "save", "backup"],
      priority: 7,
      action: { type: "export_playlist", format: "m3u8" },
    },
    {
      id: "playback:export_playlist:json",
      category: "playback",
      title: "Export Playlist (JSON)",
      subtitle: input.exportPlaylistName
        ? `Export “${input.exportPlaylistName}” as a JSON playlist`
        : "Export the active playlist as JSON",
      icon: "share",
      keywords: ["export", "export playlist", "playlist", "json", "save", "backup"],
      priority: 7,
      action: { type: "export_playlist", format: "json" },
    },
  );

  // 3b. Sleep timer quick commands (one per preset, active state mirrored from props)
  const activeSleepOption = input.sleepTimerOption ?? "off";
  for (let i = 0; i < SLEEP_TIMER_OPTIONS.length; i++) {
    const option = SLEEP_TIMER_OPTIONS[i];
    const isActive = activeSleepOption === option.id;
    const remaining =
      option.id === "off"
        ? ""
        : formatSleepTimerRemaining(
            input.sleepTimerRemainingMs ?? null,
            option.id === "end_of_track",
          );
    items.push({
      id: `playback:sleep_timer:${option.id}`,
      category: "playback",
      title: option.id === "off" ? "Sleep Timer: Off" : `Sleep Timer: ${option.label}`,
      subtitle: isActive
        ? remaining.length > 0
          ? `Active · ${remaining}`
          : "Active sleep timer"
        : option.id === "off"
          ? "Disable automatic stop"
          : option.id === "end_of_track"
            ? "Stop after the current track ends"
            : `Stop playback after ${option.label}`,
      icon: "clock",
      active: isActive,
      keywords: [
        "sleep",
        "timer",
        "sleep timer",
        "auto stop",
        "bed",
        option.label.toLowerCase(),
      ],
      priority: 8,
      action: { type: "set_sleep_timer", option: option.id },
    });
  }

  // 4. Tracks
  if (input.tracks) {
    for (let i = 0; i < input.tracks.length; i++) {
      const track = input.tracks[i];
      if (!track || typeof track.videoId !== "string" || !track.videoId.trim()) continue;
      items.push({
        id: `track:${track.videoId}`,
        category: "tracks",
        title: track.title || track.videoId,
        subtitle: track.artist ? `Track · ${track.artist}` : "Track",
        icon: "music",
        keywords: ["song", "track", "play", ...(track.artist ? [track.artist] : [])],
        priority: 6,
        action: {
          type: "play_track",
          videoId: track.videoId,
          title: track.title,
          ...(track.artist ? { artist: track.artist } : {}),
          ...(track.artworkUrl ? { artworkUrl: track.artworkUrl } : {}),
        },
      });
    }
  }

  // 5. Playlists
  if (input.playlists) {
    for (let i = 0; i < input.playlists.length; i++) {
      const pl = input.playlists[i];
      if (!pl || typeof pl.id !== "string" || !pl.id.trim()) continue;
      const countText =
        typeof pl.trackCount === "number" && Number.isFinite(pl.trackCount)
          ? `Playlist · ${pl.trackCount} ${pl.trackCount === 1 ? "track" : "tracks"}`
          : "Playlist";
      items.push({
        id: `playlist:${pl.id}`,
        category: "playlists",
        title: pl.name || "Untitled Playlist",
        subtitle: countText,
        icon: "library",
        keywords: ["playlist", "mix", "collection"],
        priority: 6,
        action: { type: "open_playlist", id: pl.id, title: pl.name },
      });
    }
  }

  // 6. Themes
  const themeList = input.themes ?? DEFAULT_PALETTE_THEMES;
  for (let i = 0; i < themeList.length; i++) {
    const th = themeList[i];
    const isActive = input.currentThemeId === th.id;
    items.push({
      id: `theme:${th.id}`,
      category: "themes",
      title: `Theme: ${th.name}`,
      subtitle: isActive ? "Active theme" : (th.description ?? "Switch color theme"),
      icon: "themes",
      active: isActive,
      keywords: ["theme", "color", "palette", "look", th.id],
      priority: isActive ? 9 : 7,
      action: { type: "set_theme", themeId: th.id },
    });
  }

  // 7. Dynamic background & visual toggles
  const appearanceChoices: Array<{ id: AppearanceMode; label: string }> = [
    { id: "system", label: "System" },
    { id: "dark", label: "Dark" },
    { id: "light", label: "Light" },
  ];
  for (const mode of appearanceChoices) {
    const isActive = input.currentAppearance === mode.id;
    items.push({
      id: `appearance:${mode.id}`,
      category: "appearance",
      title: `Appearance: ${mode.label}`,
      subtitle: isActive ? "Active appearance mode" : `Switch to ${mode.label.toLowerCase()} mode`,
      icon: "sparkles",
      active: isActive,
      keywords: ["appearance", "mode", "polarity", mode.id],
      priority: isActive ? 8 : 6,
      action: { type: "set_appearance", appearance: mode.id },
    });
  }

  items.push(
    {
      id: "visual:dynamic_bg",
      category: "appearance",
      title: input.dynamicBackgroundEnabled
        ? "Disable Dynamic Background"
        : "Enable Dynamic Background",
      subtitle: "Toggle Kawarp artwork-reactive ambient mesh",
      icon: "sparkles",
      active: input.dynamicBackgroundEnabled === true,
      keywords: ["kawarp", "dynamic background", "ambient", "mesh", "shader", "toggle"],
      priority: 9,
      action: { type: "toggle_dynamic_background" },
    },
    {
      id: "visual:frosted_glass",
      category: "appearance",
      title: input.frostedGlassEnabled ? "Disable Frosted Glass" : "Enable Frosted Glass",
      subtitle: "Toggle translucent dock & overlay materials",
      icon: "sparkles",
      active: input.frostedGlassEnabled === true,
      keywords: ["glass", "frost", "blur", "material", "liquid"],
      priority: 7,
      action: { type: "toggle_frosted_glass" },
    },
    {
      id: "visual:reduce_motion",
      category: "appearance",
      title: input.reduceMotion ? "Disable Reduce Motion" : "Enable Reduce Motion",
      subtitle: "Respect motion sensitivity & flatten transitions",
      icon: "shield",
      active: input.reduceMotion === true,
      keywords: ["motion", "accessibility", "animation", "calm"],
      priority: 6,
      action: { type: "toggle_reduce_motion" },
    },
    {
      id: "visual:switch_theme",
      category: "appearance",
      title: "Switch Theme",
      subtitle: "Open Theme Gallery & color palettes",
      icon: "themes",
      keywords: ["switch theme", "theme", "colors", "palette", "gallery"],
      priority: 8,
      action: { type: "open_settings", section: "themes" },
    },
  );

  // 8. Equalizer presets
  const eqList = input.eqPresets ?? DEFAULT_PALETTE_EQ_PRESETS;
  for (let i = 0; i < eqList.length; i++) {
    const preset = eqList[i];
    const isActive = input.currentEqPresetId === preset.id;
    items.push({
      id: `eq:${preset.id}`,
      category: "equalizer",
      title: `EQ: ${preset.label}`,
      subtitle: isActive ? "Active preset" : (preset.description ?? "Apply equalizer preset"),
      icon: "sliders",
      active: isActive,
      keywords: ["eq", "equalizer", "preset", "audio", "sound", preset.id],
      priority: isActive ? 8 : 5,
      action: { type: "set_eq_preset", presetId: preset.id, label: preset.label },
    });
  }

  // 9. Account actions
  if (input.isAuthenticated) {
    items.push(
      {
        id: "account:switch",
        category: "account",
        title: "Switch Account / Channel",
        subtitle: input.activeAccountName
          ? `Signed in as ${input.activeAccountName}`
          : "Choose a brand channel",
        icon: "user",
        keywords: ["account", "channel", "brand", "profile", "switch"],
        priority: 9,
        action: { type: "account_open_switcher" },
      },
      {
        id: "account:refresh",
        category: "account",
        title: "Sync Account",
        subtitle: "Re-verify YouTube Music sign-in",
        icon: "refresh",
        keywords: ["sync account", "sync", "auth", "session", "refresh", "cookies"],
        priority: 6,
        action: { type: "account_refresh" },
      },
      {
        id: "account:sign_out",
        category: "account",
        title: "Sign Out",
        subtitle: "Clear local session & switch to anonymous",
        icon: "log_out",
        keywords: ["logout", "disconnect", "sign out"],
        priority: 5,
        action: { type: "account_sign_out" },
      },
    );
  } else {
    items.push(
      {
        id: "account:sign_in",
        category: "account",
        title: "Sign In to YouTube Music",
        subtitle: "Connect account for likes, playlists & history",
        icon: "log_in",
        keywords: ["login", "sign in", "auth", "cookies", "account"],
        priority: 10,
        action: { type: "account_sign_in" },
      },
      {
        id: "account:switch",
        category: "account",
        title: "Open Account Switcher",
        subtitle: "Manage accounts & channels",
        icon: "user",
        keywords: ["account", "channel", "switch"],
        priority: 7,
        action: { type: "account_open_switcher" },
      },
    );
  }

  const recentCommands = buildRecentCommandItems(items, input.recentCommandIds);
  if (recentCommands.length > 0) {
    return [...recentCommands, ...items];
  }

  return items;
}

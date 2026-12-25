import type { BgMode as CanonicalBgMode } from "../themes";

/**
 * Snake_case background mode IDs used by the native desktop shell command palette
 * and UI state. Distinct from canonical PascalCase `BgMode` in `src/themes.ts`
 * (`"Solid" | "AccentGradient" | "CoverStatic" | "CoverFullbleed" | "Kawarp"`).
 * Use {@link bgModeToCanonical} when passing a native mode to theme helpers.
 */
export type BgMode = "kawarp" | "cover_fullbleed" | "accent_gradient" | "solid";

/** Explicit alias for native shell snake_case background mode IDs. */
export type NativeBgMode = BgMode;

const NATIVE_TO_CANONICAL_BG_MODE: Record<NativeBgMode, CanonicalBgMode> = {
  kawarp: "Kawarp",
  cover_fullbleed: "CoverFullbleed",
  accent_gradient: "AccentGradient",
  solid: "Solid",
};

/** Converts a native snake_case `NativeBgMode` to the canonical PascalCase `BgMode` from `src/themes.ts`. */
export function bgModeToCanonical(mode: NativeBgMode): CanonicalBgMode {
  return Object.prototype.hasOwnProperty.call(NATIVE_TO_CANONICAL_BG_MODE, mode)
    ? NATIVE_TO_CANONICAL_BG_MODE[mode]
    : (undefined as unknown as CanonicalBgMode);
}

export interface BgModeOption {
  readonly id: BgMode;
  readonly label: string;
  readonly description: string;
}

export const BG_MODE_OPTIONS: readonly BgModeOption[] = [
  {
    id: "kawarp",
    label: "Kawarp Mesh",
    description: "Fluid animated aurora reactive to cover art",
  },
  {
    id: "cover_fullbleed",
    label: "Cover Fullbleed",
    description: "Soft blurred album artwork across the stage",
  },
  {
    id: "accent_gradient",
    label: "Accent Gradient",
    description: "Calm directional gradient from active palette",
  },
  {
    id: "solid",
    label: "Solid Surface",
    description: "Minimal distraction-free matte canvas",
  },
];

export interface PreetCommandContext {
  activeRoute: string;
  activeThemeId: string;
  appearanceMode: "dark" | "light";
  bgMode: BgMode;
  playing: boolean;
  reducedMotion: boolean;
  opaqueFallback: boolean;
  queueCount: number;
  rightPanelOpen: boolean;
}

/** Matches `nsh/base` `CommandEntry` structurally with required `group`. */
export interface PreetCommandItem {
  id: string;
  label: string;
  group: string;
  keywords: string[];
  shortcut?: string | null;
  checked: boolean;
  disabled: boolean;
}

const GROUP_NAVIGATION = "Navigation";
const GROUP_PLAYBACK = "Playback";
const GROUP_THEMES = "Themes";
const GROUP_APPEARANCE = "Appearance";
const GROUP_BACKGROUND = "Background Mode";

export function buildPreetCommandItems(
  ctx: PreetCommandContext,
): PreetCommandItem[] {
  const navItems: PreetCommandItem[] = [
    {
      id: "nav:home",
      label: "Go to Home",
      group: GROUP_NAVIGATION,
      keywords: ["home", "discover", "feed", "navigate"],
      shortcut: null,
      checked: ctx.activeRoute === "home",
      disabled: false,
    },
    {
      id: "nav:search",
      label: "Go to Search",
      group: GROUP_NAVIGATION,
      keywords: ["search", "find", "query", "navigate"],
      shortcut: null,
      checked: ctx.activeRoute === "search",
      disabled: false,
    },
    {
      id: "nav:library",
      label: "Go to Library",
      group: GROUP_NAVIGATION,
      keywords: ["library", "playlists", "saved", "albums", "navigate"],
      shortcut: null,
      checked: ctx.activeRoute === "library",
      disabled: false,
    },
    {
      id: "nav:now_playing",
      label: "Go to Now Playing",
      group: GROUP_NAVIGATION,
      keywords: ["now playing", "player", "stage", "track", "navigate"],
      shortcut: null,
      checked: ctx.activeRoute === "now_playing",
      disabled: false,
    },
    {
      id: "nav:lyrics",
      label: "Go to Lyrics",
      group: GROUP_NAVIGATION,
      keywords: ["lyrics", "synced", "words", "text", "navigate"],
      shortcut: "l",
      checked: ctx.activeRoute === "lyrics",
      disabled: false,
    },
    {
      id: "nav:themes",
      label: "Go to Themes",
      group: GROUP_NAVIGATION,
      keywords: ["themes", "palette", "colors", "style", "navigate"],
      shortcut: null,
      checked: ctx.activeRoute === "themes",
      disabled: false,
    },
    {
      id: "nav:settings",
      label: "Go to Settings",
      group: GROUP_NAVIGATION,
      keywords: ["settings", "preferences", "config", "options", "navigate"],
      shortcut: null,
      checked: ctx.activeRoute === "settings",
      disabled: false,
    },
  ];

  const playbackItems: PreetCommandItem[] = [
    {
      id: "playback:toggle",
      label: ctx.playing ? "Pause Playback" : "Resume Playback",
      group: GROUP_PLAYBACK,
      keywords: ["play", "pause", "toggle", "resume", "audio"],
      shortcut: "space",
      checked: ctx.playing,
      disabled: false,
    },
    {
      id: "playback:next",
      label: "Next Track",
      group: GROUP_PLAYBACK,
      keywords: ["next", "skip", "forward", "track"],
      shortcut: null,
      checked: false,
      disabled: false,
    },
    {
      id: "playback:prev",
      label: "Previous Track",
      group: GROUP_PLAYBACK,
      keywords: ["previous", "back", "restart", "track"],
      shortcut: null,
      checked: false,
      disabled: false,
    },
    {
      id: "playback:reset_volume",
      label: "Reset Volume to 100%",
      group: GROUP_PLAYBACK,
      keywords: ["volume", "reset", "unity", "gain", "100"],
      shortcut: "0",
      checked: false,
      disabled: false,
    },
    {
      id: "playback:clear_queue",
      label: "Clear Queue",
      group: GROUP_PLAYBACK,
      keywords: ["queue", "clear", "empty", "up next"],
      shortcut: null,
      checked: false,
      disabled: ctx.queueCount === 0,
    },
    {
      id: "playback:toggle_rail",
      label: ctx.rightPanelOpen ? "Hide Queue Panel" : "Show Queue Panel",
      group: GROUP_PLAYBACK,
      keywords: ["queue", "rail", "panel", "sidebar", "toggle"],
      shortcut: "q",
      checked: ctx.rightPanelOpen,
      disabled: false,
    },
  ];

  const themeItems: PreetCommandItem[] = [
    {
      id: "theme:studio",
      label: "Theme: Studio",
      group: GROUP_THEMES,
      keywords: ["theme", "studio", "neutral", "default"],
      shortcut: "1",
      checked: ctx.activeThemeId === "studio",
      disabled: false,
    },
    {
      id: "theme:paper",
      label: "Theme: Paper",
      group: GROUP_THEMES,
      keywords: ["theme", "paper", "warm", "editorial"],
      shortcut: "2",
      checked: ctx.activeThemeId === "paper",
      disabled: false,
    },
    {
      id: "theme:nocturne",
      label: "Theme: Nocturne",
      group: GROUP_THEMES,
      keywords: ["theme", "nocturne", "night", "deep"],
      shortcut: "3",
      checked: ctx.activeThemeId === "nocturne",
      disabled: false,
    },
    {
      id: "theme:sleeve",
      label: "Theme: Sleeve",
      group: GROUP_THEMES,
      keywords: ["theme", "sleeve", "artwork", "adaptive", "cover"],
      shortcut: "4",
      checked: ctx.activeThemeId === "sleeve",
      disabled: false,
    },
    {
      id: "theme:blood",
      label: "Theme: Blood",
      group: GROUP_THEMES,
      keywords: ["theme", "blood", "crimson", "accent"],
      shortcut: "5",
      checked: ctx.activeThemeId === "blood",
      disabled: false,
    },
  ];

  const appearanceItems: PreetCommandItem[] = [
    {
      id: "mode:dark",
      label: "Dark Appearance",
      group: GROUP_APPEARANCE,
      keywords: ["dark", "mode", "appearance", "night"],
      shortcut: null,
      checked: ctx.appearanceMode === "dark",
      disabled: false,
    },
    {
      id: "mode:light",
      label: "Light Appearance",
      group: GROUP_APPEARANCE,
      keywords: ["light", "mode", "appearance", "day"],
      shortcut: null,
      checked: ctx.appearanceMode === "light",
      disabled: false,
    },
    {
      id: "toggle:reduced_motion",
      label: "Reduced Motion",
      group: GROUP_APPEARANCE,
      keywords: ["motion", "reduced", "animation", "accessibility", "a11y"],
      shortcut: null,
      checked: ctx.reducedMotion,
      disabled: false,
    },
    {
      id: "toggle:opaque_fallback",
      label: "Opaque Glass Fallback",
      group: GROUP_APPEARANCE,
      keywords: ["opaque", "glass", "fallback", "solid", "transparency", "a11y"],
      shortcut: null,
      checked: ctx.opaqueFallback,
      disabled: false,
    },
  ];

  const backgroundItems: PreetCommandItem[] = BG_MODE_OPTIONS.map((opt) => ({
    id: `bg:${opt.id}`,
    label: `Background: ${opt.label}`,
    group: GROUP_BACKGROUND,
    keywords: ["background", "backdrop", "stage", "mode", opt.id, ...opt.label.toLowerCase().split(" ")],
    shortcut: null,
    checked: ctx.bgMode === opt.id,
    disabled: false,
  }));

  return [
    ...navItems,
    ...playbackItems,
    ...themeItems,
    ...appearanceItems,
    ...backgroundItems,
  ];
}

/**
 * Pure helper for headless filtering and unit tests.
 * Native `<Command>` filters items by `label` and `keywords` directly in the UI layer.
 */
export function filterCommandItems(
  items: readonly PreetCommandItem[],
  query: string,
): PreetCommandItem[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) {
    return items.slice();
  }
  return items.filter(
    (item) =>
      item.label.toLowerCase().includes(normalized) ||
      item.group.toLowerCase().includes(normalized) ||
      item.keywords.some((kw) => kw.toLowerCase().includes(normalized)),
  );
}

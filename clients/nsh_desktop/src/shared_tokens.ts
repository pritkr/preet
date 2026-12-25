/**
 * Shared Blood-to-NSH Token Bridge for Preet.
 *
 * Bridges the canonical Blood UI frame output (`blood run apps/preet_ui -- --json`)
 * and NSH Desktop's `ResolvedTheme` (`clients/nsh_desktop/src/themes.ts`) so token
 * and layout drift are caught automatically without duplicating color tables.
 */

import type { CanonicalThemeId, ResolvedPolarity, ResolvedTheme } from "./themes";

export const CANONICAL_THEME_IDS: readonly CanonicalThemeId[] = [
  "studio",
  "paper",
  "nocturne",
  "sleeve",
] as const;

export const POLARITY_MODES: readonly ResolvedPolarity[] = ["dark", "light"] as const;

/** Shared geometry metrics locked between Blood UI and NSH Desktop. */
export const PREET_LAYOUT_METRICS = {
  sidebarExpandedDp: 232,
  sidebarRailDp: 72,
  dockHeightDp: 84,
  dockRadiusDp: 22,
  updateSlotWidthDp: 160,
  updateSlotHeightDp: 32,
  nowPlayingSplitLeft: 44,
  nowPlayingSplitRight: 56,
} as const;

export interface BloodColorTokens {
  foundation: string;
  surface: string;
  elevated: string;
  ink_active: string;
  ink_distant: string;
  accent_vivid: string;
}

export interface BloodGlassTokens {
  dock_frost: boolean;
  dock_blur_dp: number;
  dock_alpha: number;
  queue_blur_dp: number;
}

export interface BloodLayoutTokens {
  sidebar_dp: number;
  grid_cols: number;
  now_playing_split: string;
  update_pill_slot: string;
}

export interface BloodLyricsTokens {
  active_line: string;
  lit_words: number;
  solid_and_sharp: boolean;
}

export interface BloodGuards {
  dark_ink_ok: boolean;
  light_ink_ok: boolean;
  virtual_lists_blur_free: boolean;
  paper_disables_frost: boolean;
  kawarp_tier_b_ok: boolean;
}

/** Exact schema emitted by `apps/preet_ui -- --theme <t> --mode <m> --json`. */
export interface BloodTokenSnapshot {
  app: string;
  theme: CanonicalThemeId;
  mode: ResolvedPolarity;
  palette: string;
  viewport: string;
  screen: string;
  render_tier: string;
  tokens: BloodColorTokens;
  glass: BloodGlassTokens;
  layout: BloodLayoutTokens;
  lyrics: BloodLyricsTokens;
  guards: BloodGuards;
}

export interface TokenDiff {
  field: string;
  blood: string;
  nsh: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === "boolean";
}

function isCanonicalThemeId(value: unknown): value is CanonicalThemeId {
  return (
    value === "studio" ||
    value === "paper" ||
    value === "nocturne" ||
    value === "sleeve"
  );
}

function isPolarityMode(value: unknown): value is ResolvedPolarity {
  return value === "dark" || value === "light";
}

/**
 * Safely parses and validates untrusted JSON output from `apps/preet_ui --json`.
 * Never throws on malformed input; returns `null` if validation fails.
 */
export function parseBloodTokenSnapshot(json: string): BloodTokenSnapshot | null {
  if (typeof json !== "string" || json.trim().length === 0) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;

  const { app, theme, mode, palette, viewport, screen, render_tier } = parsed;
  const { tokens, glass, layout, lyrics, guards } = parsed;

  if (
    !isString(app) ||
    !isCanonicalThemeId(theme) ||
    !isPolarityMode(mode) ||
    !isString(palette) ||
    !isString(viewport) ||
    !isString(screen) ||
    !isString(render_tier)
  ) {
    return null;
  }

  if (!isRecord(tokens) || !isRecord(glass) || !isRecord(layout) || !isRecord(lyrics) || !isRecord(guards)) {
    return null;
  }

  if (
    !isString(tokens.foundation) ||
    !isString(tokens.surface) ||
    !isString(tokens.elevated) ||
    !isString(tokens.ink_active) ||
    !isString(tokens.ink_distant) ||
    !isString(tokens.accent_vivid)
  ) {
    return null;
  }

  if (
    !isBoolean(glass.dock_frost) ||
    !isFiniteNumber(glass.dock_blur_dp) ||
    !isFiniteNumber(glass.dock_alpha) ||
    !isFiniteNumber(glass.queue_blur_dp)
  ) {
    return null;
  }

  if (
    !isFiniteNumber(layout.sidebar_dp) ||
    !isFiniteNumber(layout.grid_cols) ||
    !isString(layout.now_playing_split) ||
    !isString(layout.update_pill_slot)
  ) {
    return null;
  }

  if (
    !isString(lyrics.active_line) ||
    !isFiniteNumber(lyrics.lit_words) ||
    !isBoolean(lyrics.solid_and_sharp)
  ) {
    return null;
  }

  if (
    !isBoolean(guards.dark_ink_ok) ||
    !isBoolean(guards.light_ink_ok) ||
    !isBoolean(guards.virtual_lists_blur_free) ||
    !isBoolean(guards.paper_disables_frost) ||
    !isBoolean(guards.kawarp_tier_b_ok)
  ) {
    return null;
  }

  return {
    app,
    theme,
    mode,
    palette,
    viewport,
    screen,
    render_tier,
    tokens: {
      foundation: tokens.foundation,
      surface: tokens.surface,
      elevated: tokens.elevated,
      ink_active: tokens.ink_active,
      ink_distant: tokens.ink_distant,
      accent_vivid: tokens.accent_vivid,
    },
    glass: {
      dock_frost: glass.dock_frost,
      dock_blur_dp: glass.dock_blur_dp,
      dock_alpha: glass.dock_alpha,
      queue_blur_dp: glass.queue_blur_dp,
    },
    layout: {
      sidebar_dp: layout.sidebar_dp,
      grid_cols: layout.grid_cols,
      now_playing_split: layout.now_playing_split,
      update_pill_slot: layout.update_pill_slot,
    },
    lyrics: {
      active_line: lyrics.active_line,
      lit_words: lyrics.lit_words,
      solid_and_sharp: lyrics.solid_and_sharp,
    },
    guards: {
      dark_ink_ok: guards.dark_ink_ok,
      light_ink_ok: guards.light_ink_ok,
      virtual_lists_blur_free: guards.virtual_lists_blur_free,
      paper_disables_frost: guards.paper_disables_frost,
      kawarp_tier_b_ok: guards.kawarp_tier_b_ok,
    },
  };
}

/** Converts a 6-digit CSS hex string into Blood's canonical `rgb(r,g,b)` tuple format. */
export function hexToRgbTupleString(hex: string): string {
  const clean = hex.replace("#", "").slice(0, 6);
  const n = parseInt(clean, 16);
  if (!Number.isFinite(n)) return hex;
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgb(${r},${g},${b})`;
}

function numbersEqual(a: number, b: number, epsilon = 0.001): boolean {
  return Math.abs(a - b) <= epsilon;
}

/**
 * Compares a Blood UI snapshot against an NSH Desktop `ResolvedTheme`.
 * Returns an array of exact diffs (empty array means 100% aligned).
 */
export function compareBloodAndNshTokens(
  blood: BloodTokenSnapshot,
  nsh: ResolvedTheme,
): TokenDiff[] {
  const diffs: TokenDiff[] = [];

  const colorFields: Array<[keyof BloodColorTokens, string]> = [
    ["foundation", nsh.tokens.foundation],
    ["surface", nsh.tokens.surface],
    ["elevated", nsh.tokens.elevated],
    ["ink_active", nsh.tokens.ink_active],
    ["ink_distant", nsh.tokens.ink_distant],
    ["accent_vivid", nsh.tokens.accent_vivid],
  ];

  for (const [key, nshHex] of colorFields) {
    const bloodVal = blood.tokens[key];
    const nshRgb = hexToRgbTupleString(nshHex);
    if (bloodVal !== nshRgb) {
      diffs.push({ field: `tokens.${key}`, blood: bloodVal, nsh: `${nshRgb} (${nshHex})` });
    }
  }

  if (blood.render_tier !== nsh.renderTier) {
    diffs.push({ field: "render_tier", blood: blood.render_tier, nsh: nsh.renderTier });
  }

  const nshDock = nsh.glass.Dock;
  const nshQueue = nsh.glass.Queue;

  if (blood.glass.dock_frost !== nshDock.frostActive) {
    diffs.push({
      field: "glass.dock_frost",
      blood: String(blood.glass.dock_frost),
      nsh: String(nshDock.frostActive),
    });
  }
  if (!numbersEqual(blood.glass.dock_blur_dp, nshDock.blurDp)) {
    diffs.push({
      field: "glass.dock_blur_dp",
      blood: String(blood.glass.dock_blur_dp),
      nsh: String(nshDock.blurDp),
    });
  }
  if (!numbersEqual(blood.glass.dock_alpha, nshDock.alpha)) {
    diffs.push({
      field: "glass.dock_alpha",
      blood: String(blood.glass.dock_alpha),
      nsh: String(nshDock.alpha),
    });
  }
  if (!numbersEqual(blood.glass.queue_blur_dp, nshQueue.blurDp)) {
    diffs.push({
      field: "glass.queue_blur_dp",
      blood: String(blood.glass.queue_blur_dp),
      nsh: String(nshQueue.blurDp),
    });
  }

  const expectedSplit = `${PREET_LAYOUT_METRICS.nowPlayingSplitLeft}/${PREET_LAYOUT_METRICS.nowPlayingSplitRight}`;
  const expectedSlot = `${PREET_LAYOUT_METRICS.updateSlotWidthDp}x${PREET_LAYOUT_METRICS.updateSlotHeightDp}`;

  if (blood.layout.sidebar_dp !== PREET_LAYOUT_METRICS.sidebarExpandedDp) {
    diffs.push({
      field: "layout.sidebar_dp",
      blood: String(blood.layout.sidebar_dp),
      nsh: String(PREET_LAYOUT_METRICS.sidebarExpandedDp),
    });
  }
  if (blood.layout.now_playing_split !== expectedSplit) {
    diffs.push({
      field: "layout.now_playing_split",
      blood: blood.layout.now_playing_split,
      nsh: expectedSplit,
    });
  }
  if (blood.layout.update_pill_slot !== expectedSlot) {
    diffs.push({
      field: "layout.update_pill_slot",
      blood: blood.layout.update_pill_slot,
      nsh: expectedSlot,
    });
  }

  return diffs;
}

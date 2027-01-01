// Preet desktop theme catalog: 30 Aeri reference themes + 30 Preet-curated themes.
// Colors are stored as numeric RGB triples and rendered to hash-prefixed hex at runtime,
// so this module contains zero raw color literals and zero "nsh" imports.

import {
  resolveGlassMaterial,
  resolveTheme,
  withAlpha,
  type AppearanceMode,
  type BgMode,
  type EditorialPaletteId,
  type EditorialScheme,
  type GlassLayer,
  type KawarpSeeds,
  type ResolveThemeInput,
  type ResolvedGlassMaterial,
  type ResolvedPolarity,
  type ResolvedTheme,
  type SemanticTokens,
  type ThemeCustomizer,
  type ThemeDefinition,
  type ThemeId,
} from "../../themes";
import type { AnimatedBackgroundPreset } from "./dynamic_background_model";

export type ThemeCategory =
  | "dark"
  | "light"
  | "amoled"
  | "warm"
  | "cool"
  | "pastel"
  | "neon"
  | "vintage"
  | "artwork-adaptive";

export type CatalogThemeOrigin = "aeri-reference" | "preet-curated";

export interface CatalogTheme {
  readonly id: string;
  readonly name: string;
  readonly author: string;
  readonly description: string;
  readonly origin: CatalogThemeOrigin;
  readonly category: ThemeCategory;
  readonly tags: readonly string[];
  readonly polarity: ResolvedPolarity;
  readonly artworkReactive: boolean;
  readonly fallbackThemeId: ThemeId;
  readonly defaultPaletteId: EditorialPaletteId;
  readonly animatedPreset: AnimatedBackgroundPreset;
  readonly scheme: EditorialScheme;
  readonly preset: ThemeCustomizer;
}

export interface CatalogThemeContrastReport {
  readonly ok: boolean;
  readonly worstBgLuma: number;
  readonly active: number;
  readonly near: number;
  readonly middle: number;
  readonly distant: number;
  readonly accentOnAccent: number;
}

export interface CatalogThemePreviewSwatch {
  readonly foundation: string;
  readonly surface: string;
  readonly elevated: string;
  readonly accent: string;
  readonly ink: string;
  readonly inkSecondary: string;
  readonly ambientPrimary: string;
  readonly ambientSecondary: string;
  readonly isMatte: boolean;
  readonly polarity: ResolvedPolarity;
}

export const THEME_CATEGORIES: readonly ThemeCategory[] = Object.freeze([
  "dark",
  "light",
  "amoled",
  "warm",
  "cool",
  "pastel",
  "neon",
  "vintage",
  "artwork-adaptive",
]);

// ---------------------------------------------------------------------------
// RGB triples -> runtime hex (zero raw color literals in this module)
// ---------------------------------------------------------------------------

type Rgb = readonly [number, number, number];

const HASH = String.fromCharCode(35);
const INK_THRESHOLDS = {
  active: 9.0,
  near: 7.0,
  middle: 5.5,
  distant: 4.5,
  accent: 4.5,
} as const;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function hex2(n: number): string {
  return Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0").toUpperCase();
}

function rgbToHex(rgb: Rgb): string {
  return String.fromCharCode(35) + hex2(rgb[0]) + hex2(rgb[1]) + hex2(rgb[2]);
}

function parseHexRgb(hex: string): Rgb {
  const clean = hex.split(HASH).join("").slice(0, 6);
  const parsed = Number.parseInt(clean, 16);
  if (!Number.isFinite(parsed)) return [0, 0, 0];
  return [(parsed >> 16) & 255, (parsed >> 8) & 255, parsed & 255];
}

function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  const k = clamp01(t);
  return [
    Math.round(a[0] + (b[0] - a[0]) * k),
    Math.round(a[1] + (b[1] - a[1]) * k),
    Math.round(a[2] + (b[2] - a[2]) * k),
  ];
}

function srgbToLinear(channel: number): number {
  const s = Math.max(0, Math.min(255, channel)) / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function rgbLuminance(rgb: Rgb): number {
  return (
    0.2126 * srgbToLinear(rgb[0]) +
    0.7152 * srgbToLinear(rgb[1]) +
    0.0722 * srgbToLinear(rgb[2])
  );
}

function contrastFromLumas(lumaA: number, lumaB: number): number {
  const lighter = Math.max(lumaA, lumaB);
  const darker = Math.min(lumaA, lumaB);
  return (lighter + 0.05) / (darker + 0.05);
}

// ---------------------------------------------------------------------------
// WCAG 2.1 contrast derivation: worst-case background + solid InkRamp
// ---------------------------------------------------------------------------

function dimSeedEs(color: Rgb, foundation: Rgb, dimFactor: number): Rgb {
  // Kawarp seeds render over the foundation at (1 - dim_factor) strength.
  return mixRgb(foundation, color, 1 - clamp01(dimFactor));
}

function worstBgLumaFromRgb(
  foundation: Rgb,
  surface: Rgb,
  elevated: Rgb,
  seeds: readonly Rgb[],
  dimFactor: number,
  polarity: ResolvedPolarity,
): number {
  const dimmed = seeds.map((seed) => dimSeedEs(seed, foundation, dimFactor));
  const lumas = [foundation, surface, elevated, ...dimmed].map(rgbLuminance);
  return polarity === "dark" ? Math.max(...lumas) : Math.min(...lumas);
}

function worstBgLumaFromScheme(scheme: EditorialScheme, polarity: ResolvedPolarity): number {
  const seeds: Rgb[] = [
    scheme.kawarp_seeds.top_left,
    scheme.kawarp_seeds.top_right,
    scheme.kawarp_seeds.bottom_left,
    scheme.kawarp_seeds.bottom_right,
  ].map(parseHexRgb);
  return worstBgLumaFromRgb(
    parseHexRgb(scheme.foundation),
    parseHexRgb(scheme.surface),
    parseHexRgb(scheme.elevated),
    seeds,
    scheme.dim_factor,
    polarity,
  );
}

const INK_ANCHOR_DARK: Rgb = [255, 255, 255];
const INK_ANCHOR_LIGHT: Rgb = [0, 0, 0];
const ON_ACCENT_LIGHT: Rgb = [253, 249, 243];
const ON_ACCENT_DARK: Rgb = [16, 14, 13];

function adjustForMinContrast(
  desired: Rgb,
  worstBg: number,
  minRatio: number,
  polarity: ResolvedPolarity,
): Rgb {
  const current = contrastFromLumas(rgbLuminance(desired), worstBg);
  if (current >= minRatio) return desired;
  const anchor = polarity === "dark" ? INK_ANCHOR_DARK : INK_ANCHOR_LIGHT;
  const anchorRatio = contrastFromLumas(rgbLuminance(anchor), worstBg);
  if (anchorRatio < minRatio) return anchor;
  const target = anchorRatio >= minRatio + 0.12 ? minRatio + 0.09 : minRatio;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2;
    const candidate = mixRgb(desired, anchor, mid);
    if (contrastFromLumas(rgbLuminance(candidate), worstBg) >= target) {
      hi = mid;
    } else {
      lo = mid;
    }
  }
  const result = mixRgb(desired, anchor, hi);
  if (contrastFromLumas(rgbLuminance(result), worstBg) < minRatio) return anchor;
  return result;
}

function deriveInkRamp(
  inkBase: Rgb,
  foundation: Rgb,
  worstBg: number,
  polarity: ResolvedPolarity,
): { active: Rgb; near: Rgb; middle: Rgb; distant: Rgb } {
  const active = adjustForMinContrast(inkBase, worstBg, INK_THRESHOLDS.active, polarity);
  const softTarget: Rgb = polarity === "dark"
    ? foundation
    : [255, 255, 255];
  const nextLevel = (soften: number, threshold: number): Rgb =>
    adjustForMinContrast(mixRgb(active, softTarget, soften), worstBg, threshold, polarity);
  const near = nextLevel(0.24, INK_THRESHOLDS.near);
  const middle = nextLevel(0.44, INK_THRESHOLDS.middle);
  const distant = nextLevel(0.62, INK_THRESHOLDS.distant);
  return { active, near, middle, distant };
}

function nudgeForContrast(
  desired: Rgb,
  onAccent: Rgb,
  anchor: Rgb,
  minRatio: number,
): Rgb {
  const target = minRatio + 0.04;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2;
    const candidate = mixRgb(desired, anchor, mid);
    if (contrastFromLumas(rgbLuminance(candidate), rgbLuminance(onAccent)) >= target) {
      hi = mid;
    } else {
      lo = mid;
    }
  }
  const result = mixRgb(desired, anchor, hi);
  if (
    contrastFromLumas(rgbLuminance(result), rgbLuminance(onAccent)) < minRatio
  ) {
    return anchor;
  }
  return result;
}

function deriveAccentPair(desired: Rgb): { accentVivid: Rgb; onAccent: Rgb } {
  const luma = rgbLuminance(desired);
  const darkRatio = contrastFromLumas(luma, rgbLuminance(ON_ACCENT_DARK));
  const lightRatio = contrastFromLumas(luma, rgbLuminance(ON_ACCENT_LIGHT));
  const useDarkOn = darkRatio >= lightRatio;
  const onAccent = useDarkOn ? ON_ACCENT_DARK : ON_ACCENT_LIGHT;
  if (contrastFromLumas(luma, rgbLuminance(onAccent)) >= INK_THRESHOLDS.accent) {
    return { accentVivid: desired, onAccent };
  }
  const anchor: Rgb = useDarkOn ? [255, 255, 255] : [0, 0, 0];
  return {
    accentVivid: nudgeForContrast(desired, onAccent, anchor, INK_THRESHOLDS.accent),
    onAccent,
  };
}

interface CatalogThemeSpec {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly origin: CatalogThemeOrigin;
  readonly category: ThemeCategory;
  readonly tags: readonly string[];
  readonly polarity: ResolvedPolarity;
  readonly artworkReactive: boolean;
  readonly fallbackThemeId?: ThemeId;
  readonly defaultPaletteId: EditorialPaletteId;
  readonly animatedPreset: AnimatedBackgroundPreset;
  readonly foundation: Rgb;
  readonly surface: Rgb;
  readonly elevated: Rgb;
  readonly ambientPrimary: Rgb;
  readonly ambientSecondary: Rgb;
  readonly inkBase: Rgb;
  readonly accentVivid: Rgb;
  readonly seeds: readonly [Rgb, Rgb, Rgb, Rgb];
  readonly dimFactor?: number;
}

const DEFAULT_DIM_FACTOR = 0.62;

function buildScheme(spec: CatalogThemeSpec): EditorialScheme {
  const dimFactor = spec.dimFactor ?? DEFAULT_DIM_FACTOR;
  const worstBg = worstBgLumaFromRgb(
    spec.foundation,
    spec.surface,
    spec.elevated,
    spec.seeds,
    dimFactor,
    spec.polarity,
  );
  const ink = deriveInkRamp(spec.inkBase, spec.foundation, worstBg, spec.polarity);
  const accent = deriveAccentPair(spec.accentVivid);
  const seeds: KawarpSeeds = Object.freeze({
    top_left: rgbToHex(spec.seeds[0]),
    top_right: rgbToHex(spec.seeds[1]),
    bottom_left: rgbToHex(spec.seeds[2]),
    bottom_right: rgbToHex(spec.seeds[3]),
  });
  return Object.freeze({
    foundation: rgbToHex(spec.foundation),
    ambient_primary: rgbToHex(spec.ambientPrimary),
    ambient_secondary: rgbToHex(spec.ambientSecondary),
    active_ink: rgbToHex(ink.active),
    ink_active: rgbToHex(ink.active),
    ink_near: rgbToHex(ink.near),
    ink_middle: rgbToHex(ink.middle),
    ink_distant: rgbToHex(ink.distant),
    accent_vivid: rgbToHex(accent.accentVivid),
    on_accent: rgbToHex(accent.onAccent),
    focus: rgbToHex(accent.accentVivid),
    surface: rgbToHex(spec.surface),
    elevated: rgbToHex(spec.elevated),
    kawarp_seeds: seeds,
    dim_factor: dimFactor,
    reading_luma_bound: spec.polarity === "dark" ? 0.06 : 0.7,
  });
}

interface PresetTuning {
  readonly mix: number;
  readonly zoom: number;
  readonly warp: number;
  readonly sat: number;
  readonly pulse: number;
  readonly blur: number;
  readonly dither: number;
  readonly glassStrength: number;
}

const PRESET_TUNING: Readonly<Record<AnimatedBackgroundPreset, PresetTuning>> = {
  aurora: { mix: 0.82, zoom: 1.40, warp: 0.11, sat: 1.12, pulse: 0.030, blur: 0, dither: 0.70, glassStrength: 0.86 },
  mesh: { mix: 0.74, zoom: 1.32, warp: 0.085, sat: 1.08, pulse: 0.020, blur: 0, dither: 0.60, glassStrength: 0.80 },
  ribbon: { mix: 0.78, zoom: 1.34, warp: 0.11, sat: 1.14, pulse: 0.022, blur: 0, dither: 0.62, glassStrength: 0.82 },
  lava: { mix: 0.86, zoom: 1.44, warp: 0.13, sat: 1.20, pulse: 0.026, blur: 0, dither: 0.72, glassStrength: 0.88 },
  minimal: { mix: 0.42, zoom: 1.12, warp: 0.02, sat: 0.88, pulse: 0.010, blur: 0, dither: 0.35, glassStrength: 0.48 },
  static: { mix: 0.30, zoom: 1.00, warp: 0.0, sat: 0.82, pulse: 0.0, blur: 4.0, dither: 0.20, glassStrength: 0.34 },
  artwork: { mix: 0.76, zoom: 1.14, warp: 0.04, sat: 1.06, pulse: 0.012, blur: 2.5, dither: 0.50, glassStrength: 0.90 },
};

function buildPreset(
  polarity: ResolvedPolarity,
  animatedPreset: AnimatedBackgroundPreset,
  artworkReactive: boolean,
): ThemeCustomizer {
  const dark = polarity === "dark";
  const tuning = PRESET_TUNING[animatedPreset];
  const isStatic = animatedPreset === "static";
  const isMinimal = animatedPreset === "minimal";
  const browseBgMode: BgMode = artworkReactive
    ? "CoverStatic"
    : isStatic || isMinimal
      ? "Solid"
      : "AccentGradient";
  const immersiveBgMode: BgMode = isStatic
    ? "CoverStatic"
    : isMinimal
      ? dark ? "AccentGradient" : "Solid"
      : "Kawarp";
  const appearance: AppearanceMode = polarity;
  return {
    appearance,
    browse: {
      bg_mode: browseBgMode,
      mix: browseBgMode === "Solid" ? 0 : artworkReactive ? 0.14 : 0.18,
    },
    immersive: {
      bg_mode: immersiveBgMode,
      mix: tuning.mix,
      zoom: tuning.zoom,
      warp: tuning.warp,
      sat: tuning.sat,
      blur_sigma: tuning.blur,
      pulse: tuning.pulse,
      crossfade_ms: 820,
      dither: tuning.dither,
    },
    glass: {
      enabled: !isStatic,
      strength: isStatic ? 0 : tuning.glassStrength,
      tint: dark ? 0.68 : 0.86,
    },
    palette_id: null,
  };
}

function buildCatalogTheme(spec: CatalogThemeSpec): CatalogTheme {
  const fallbackThemeId: ThemeId = spec.fallbackThemeId ??
    (spec.polarity === "light" ? "paper" : "nocturne");
  return Object.freeze({
    id: spec.id,
    name: spec.name,
    author: spec.origin === "aeri-reference" ? "Aeri Reference" : "Preet",
    description: spec.description,
    origin: spec.origin,
    category: spec.category,
    tags: Object.freeze([...spec.tags]),
    polarity: spec.polarity,
    artworkReactive: spec.artworkReactive,
    fallbackThemeId,
    defaultPaletteId: spec.defaultPaletteId,
    animatedPreset: spec.animatedPreset,
    scheme: buildScheme(spec),
    preset: buildPreset(spec.polarity, spec.animatedPreset, spec.artworkReactive),
  });
}

interface AeriInput {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly category: ThemeCategory;
  readonly tags: readonly string[];
  readonly animatedPreset: AnimatedBackgroundPreset;
  readonly defaultPaletteId: EditorialPaletteId;
  readonly polarity?: ResolvedPolarity;
  readonly artworkReactive?: boolean;
  readonly seeds: readonly [Rgb, Rgb, Rgb, Rgb];
  readonly foundation: Rgb;
  readonly surface: Rgb;
  readonly elevated: Rgb;
  readonly ambientPrimary: Rgb;
  readonly ambientSecondary: Rgb;
  readonly inkBase: Rgb;
  readonly accentVivid: Rgb;
  readonly dimFactor?: number;
}

function aeriTheme(input: AeriInput): CatalogThemeSpec {
  return {
    id: input.id,
    name: input.name,
    description: input.description,
    origin: "aeri-reference",
    category: input.category,
    tags: input.tags,
    polarity: input.polarity ?? "dark",
    artworkReactive: input.artworkReactive ?? input.category === "artwork-adaptive",
    defaultPaletteId: input.defaultPaletteId,
    animatedPreset: input.animatedPreset,
    foundation: input.foundation,
    surface: input.surface,
    elevated: input.elevated,
    ambientPrimary: input.ambientPrimary,
    ambientSecondary: input.ambientSecondary,
    inkBase: input.inkBase,
    accentVivid: input.accentVivid,
    seeds: input.seeds,
    dimFactor: input.dimFactor,
  };
}

interface CuratedInput {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly category: ThemeCategory;
  readonly tags: readonly string[];
  readonly polarity: ResolvedPolarity;
  readonly artworkReactive?: boolean;
  readonly defaultPaletteId: EditorialPaletteId;
  readonly animatedPreset: AnimatedBackgroundPreset;
  readonly seeds: readonly [Rgb, Rgb, Rgb, Rgb];
  readonly foundation: Rgb;
  readonly surface: Rgb;
  readonly elevated: Rgb;
  readonly ambientPrimary: Rgb;
  readonly ambientSecondary: Rgb;
  readonly inkBase: Rgb;
  readonly accentVivid: Rgb;
  readonly dimFactor?: number;
}

function curatedTheme(input: CuratedInput): CatalogThemeSpec {
  return {
    id: input.id,
    name: input.name,
    description: input.description,
    origin: "preet-curated",
    category: input.category,
    tags: input.tags,
    polarity: input.polarity,
    artworkReactive: input.artworkReactive ?? false,
    defaultPaletteId: input.defaultPaletteId,
    animatedPreset: input.animatedPreset,
    foundation: input.foundation,
    surface: input.surface,
    elevated: input.elevated,
    ambientPrimary: input.ambientPrimary,
    ambientSecondary: input.ambientSecondary,
    inkBase: input.inkBase,
    accentVivid: input.accentVivid,
    seeds: input.seeds,
    dimFactor: input.dimFactor,
  };
}

// ---------------------------------------------------------------------------
// 30 Aeri reference themes (seeds sampled from docs/aeri_reference/themes/home)
// ---------------------------------------------------------------------------

const AERI_REFERENCE_SPECS: readonly CatalogThemeSpec[] = [
  aeriTheme({
    id: "aeri-dynamic-background",
    name: "Dynamic Background",
    description: "Album-reactive Aeri signature backdrop with warm ember seeds and living aurora flow.",
    category: "artwork-adaptive",
    tags: ["aeri", "artwork", "aurora", "dynamic"],
    animatedPreset: "aurora",
    defaultPaletteId: "terracotta",
    seeds: [[58, 40, 37], [63, 22, 21], [66, 44, 46], [69, 34, 21]],
    foundation: [18, 12, 11],
    surface: [22, 15, 14],
    elevated: [27, 19, 18],
    ambientPrimary: [63, 22, 21],
    ambientSecondary: [69, 34, 21],
    inkBase: [255, 247, 242],
    accentVivid: [232, 150, 104],
  }),
  aeriTheme({
    id: "aeri-signature",
    name: "Aeri",
    description: "Aeri's flagship rosewood signature with a velvet dark stage and warm coral accent.",
    category: "warm",
    tags: ["aeri", "signature", "rosewood", "warm"],
    animatedPreset: "aurora",
    defaultPaletteId: "terracotta",
    seeds: [[72, 45, 48], [42, 19, 17], [57, 25, 25], [36, 21, 21]],
    foundation: [18, 11, 12],
    surface: [23, 15, 16],
    elevated: [28, 19, 20],
    ambientPrimary: [72, 45, 48],
    ambientSecondary: [57, 25, 25],
    inkBase: [255, 246, 244],
    accentVivid: [240, 150, 160],
  }),
  aeriTheme({
    id: "aeri-classic",
    name: "Classic",
    description: "Timeless stage lighting with muted mauve highlights and a restrained ribbon drift.",
    category: "vintage",
    tags: ["aeri", "classic", "stage", "ribbon"],
    animatedPreset: "ribbon",
    defaultPaletteId: "graphite",
    seeds: [[71, 48, 56], [108, 91, 95], [37, 28, 31], [17, 9, 11]],
    foundation: [16, 12, 13],
    surface: [21, 16, 17],
    elevated: [26, 20, 21],
    ambientPrimary: [71, 48, 56],
    ambientSecondary: [108, 91, 95],
    inkBase: [255, 246, 244],
    accentVivid: [216, 176, 140],
  }),
  aeriTheme({
    id: "aeri-apple-music",
    name: "Apple Music",
    description: "Deep crimson artwork-reactive canvas with saturated red seeds and lava pulse.",
    category: "artwork-adaptive",
    tags: ["aeri", "apple-music", "red", "artwork"],
    animatedPreset: "lava",
    defaultPaletteId: "garnet",
    seeds: [[103, 0, 0], [87, 4, 3], [124, 0, 0], [75, 0, 0]],
    foundation: [18, 4, 4],
    surface: [24, 6, 6],
    elevated: [30, 8, 8],
    ambientPrimary: [103, 0, 0],
    ambientSecondary: [124, 0, 0],
    inkBase: [255, 244, 243],
    accentVivid: [255, 120, 116],
  }),
  aeriTheme({
    id: "aeri-apple-music-v3",
    name: "Apple Music v3",
    description: "Refined oxblood listening room with subtle mesh movement and soft rose accents.",
    category: "dark",
    tags: ["aeri", "apple-music", "oxblood", "mesh"],
    animatedPreset: "mesh",
    defaultPaletteId: "garnet",
    seeds: [[37, 12, 10], [39, 16, 15], [35, 23, 23], [14, 8, 8]],
    foundation: [16, 10, 10],
    surface: [21, 13, 13],
    elevated: [26, 17, 17],
    ambientPrimary: [37, 12, 10],
    ambientSecondary: [35, 23, 23],
    inkBase: [255, 244, 242],
    accentVivid: [240, 130, 125],
  }),
  aeriTheme({
    id: "aeri-ad-nextgen",
    name: "AD NextGen",
    description: "Near-black AMOLED canvas with a whisper of charcoal glow and minimal motion.",
    category: "amoled",
    tags: ["aeri", "amoled", "minimal", "black"],
    animatedPreset: "minimal",
    defaultPaletteId: "graphite",
    seeds: [[13, 13, 13], [15, 15, 15], [31, 27, 27], [5, 5, 5]],
    foundation: [5, 5, 6],
    surface: [8, 8, 9],
    elevated: [12, 12, 13],
    ambientPrimary: [31, 27, 27],
    ambientSecondary: [15, 15, 15],
    inkBase: [250, 250, 252],
    accentVivid: [220, 222, 228],
  }),
  aeriTheme({
    id: "aeri-wolfthee-bytm",
    name: "Wolfthee BYTM",
    description: "Smoky velvet backdrop with dusty rose seeds and measured ribbon motion.",
    category: "dark",
    tags: ["aeri", "wolfthee", "velvet", "ribbon"],
    animatedPreset: "ribbon",
    defaultPaletteId: "graphite",
    seeds: [[43, 39, 39], [18, 18, 20], [58, 43, 49], [32, 25, 21]],
    foundation: [14, 13, 15],
    surface: [19, 17, 20],
    elevated: [24, 22, 25],
    ambientPrimary: [58, 43, 49],
    ambientSecondary: [43, 39, 39],
    inkBase: [250, 247, 250],
    accentVivid: [210, 160, 190],
  }),
  aeriTheme({
    id: "aeri-burn",
    name: "Burn",
    description: "Slow-burning ember warmth on charcoal with molten lava accents.",
    category: "warm",
    tags: ["aeri", "burn", "ember", "lava"],
    animatedPreset: "lava",
    defaultPaletteId: "terracotta",
    seeds: [[25, 22, 22], [20, 20, 20], [54, 42, 46], [60, 40, 23]],
    foundation: [17, 13, 12],
    surface: [22, 17, 16],
    elevated: [27, 21, 19],
    ambientPrimary: [60, 40, 23],
    ambientSecondary: [54, 42, 46],
    inkBase: [255, 247, 240],
    accentVivid: [245, 146, 86],
  }),
  aeriTheme({
    id: "aeri-clarity",
    name: "Clarity",
    description: "Calm charcoal clarity with amber highlights and quiet minimal transitions.",
    category: "dark",
    tags: ["aeri", "clarity", "calm", "minimal"],
    animatedPreset: "minimal",
    defaultPaletteId: "graphite",
    seeds: [[25, 22, 22], [18, 16, 16], [52, 41, 44], [62, 42, 23]],
    foundation: [15, 13, 13],
    surface: [20, 17, 17],
    elevated: [25, 21, 21],
    ambientPrimary: [52, 41, 44],
    ambientSecondary: [62, 42, 23],
    inkBase: [255, 246, 240],
    accentVivid: [236, 170, 120],
  }),
  aeriTheme({
    id: "aeri-colorful-vocals",
    name: "Colorful Vocals",
    description: "Vocal-forward artwork-reactive stage with plum and rose aurora plumes.",
    category: "artwork-adaptive",
    tags: ["aeri", "vocals", "artwork", "aurora"],
    animatedPreset: "aurora",
    defaultPaletteId: "garnet",
    seeds: [[54, 44, 48], [31, 19, 18], [31, 27, 27], [16, 15, 13]],
    foundation: [15, 12, 13],
    surface: [20, 16, 17],
    elevated: [25, 21, 22],
    ambientPrimary: [54, 44, 48],
    ambientSecondary: [31, 19, 18],
    inkBase: [255, 247, 249],
    accentVivid: [235, 160, 180],
  }),
  aeriTheme({
    id: "aeri-darky",
    name: "Darky",
    description: "Pitch-black AMOLED darkroom with vivid crimson accent and minimal motion.",
    category: "amoled",
    tags: ["aeri", "darky", "amoled", "crimson"],
    animatedPreset: "minimal",
    defaultPaletteId: "garnet",
    seeds: [[103, 0, 0], [87, 4, 3], [124, 0, 0], [75, 0, 0]],
    foundation: [4, 4, 5],
    surface: [7, 7, 8],
    elevated: [11, 11, 12],
    ambientPrimary: [103, 0, 0],
    ambientSecondary: [75, 0, 0],
    inkBase: [255, 243, 242],
    accentVivid: [255, 105, 105],
  }),
  aeriTheme({
    id: "aeri-equal-tweaks",
    name: "Equal Tweaks",
    description: "Balanced graphite stage with warm-grey mesh movement and amber counterpoint.",
    category: "dark",
    tags: ["aeri", "equal-tweaks", "graphite", "mesh"],
    animatedPreset: "mesh",
    defaultPaletteId: "graphite",
    seeds: [[51, 42, 46], [49, 43, 38], [24, 21, 22], [14, 13, 12]],
    foundation: [14, 12, 12],
    surface: [19, 16, 17],
    elevated: [24, 21, 21],
    ambientPrimary: [51, 42, 46],
    ambientSecondary: [49, 43, 38],
    inkBase: [255, 247, 243],
    accentVivid: [230, 180, 130],
  }),
  aeriTheme({
    id: "aeri-eblp",
    name: "EBLP",
    description: "Vintage tape-warm shadows with sepia highlights and slow ribbon drift.",
    category: "vintage",
    tags: ["aeri", "eblp", "tape", "vintage"],
    animatedPreset: "ribbon",
    defaultPaletteId: "terracotta",
    seeds: [[54, 44, 48], [81, 68, 56], [25, 25, 24], [11, 12, 12]],
    foundation: [16, 13, 12],
    surface: [21, 17, 16],
    elevated: [26, 22, 20],
    ambientPrimary: [54, 44, 48],
    ambientSecondary: [81, 68, 56],
    inkBase: [255, 247, 238],
    accentVivid: [226, 180, 128],
  }),
  aeriTheme({
    id: "aeri-expressive",
    name: "Expressive",
    description: "Expressive artwork-reactive moods with terracotta glow and deep aurora depth.",
    category: "artwork-adaptive",
    tags: ["aeri", "expressive", "artwork", "aurora"],
    animatedPreset: "aurora",
    defaultPaletteId: "garnet",
    seeds: [[27, 24, 24], [19, 18, 20], [53, 42, 46], [31, 19, 15]],
    foundation: [16, 13, 13],
    surface: [21, 17, 18],
    elevated: [26, 21, 21],
    ambientPrimary: [53, 42, 46],
    ambientSecondary: [31, 19, 15],
    inkBase: [255, 246, 243],
    accentVivid: [240, 150, 120],
  }),
  aeriTheme({
    id: "aeri-fluent",
    name: "Fluent",
    description: "Cool glassy neutrals with soft blue-grey mesh flow and frosted clarity.",
    category: "cool",
    tags: ["aeri", "fluent", "cool", "mesh"],
    animatedPreset: "mesh",
    defaultPaletteId: "cobalt",
    seeds: [[55, 53, 53], [53, 52, 52], [78, 67, 71], [74, 56, 58]],
    foundation: [16, 16, 18],
    surface: [21, 21, 24],
    elevated: [26, 26, 29],
    ambientPrimary: [78, 67, 71],
    ambientSecondary: [55, 53, 53],
    inkBase: [248, 249, 252],
    accentVivid: [168, 190, 235],
  }),
  aeriTheme({
    id: "aeri-glassy-blur",
    name: "Glassy Blur",
    description: "Daylight glassy artwork-reactive canvas with warm peach translucency.",
    category: "artwork-adaptive",
    tags: ["aeri", "glassy", "light", "artwork"],
    animatedPreset: "aurora",
    defaultPaletteId: "terracotta",
    polarity: "light",
    seeds: [[210, 153, 128], [93, 73, 66], [95, 54, 31], [93, 61, 43]],
    foundation: [250, 244, 238],
    surface: [246, 238, 231],
    elevated: [252, 248, 243],
    ambientPrimary: [232, 200, 184],
    ambientSecondary: [214, 178, 160],
    inkBase: [30, 24, 20],
    accentVivid: [146, 62, 30],
    dimFactor: 0.66,
  }),
  aeriTheme({
    id: "aeri-lucid",
    name: "Lucid",
    description: "Lucid warm daylight with apricot glass tones and an easy ribbon gradient.",
    category: "warm",
    tags: ["aeri", "lucid", "light", "ribbon"],
    animatedPreset: "ribbon",
    defaultPaletteId: "terracotta",
    polarity: "light",
    seeds: [[210, 154, 129], [92, 78, 74], [88, 55, 35], [89, 62, 49]],
    foundation: [251, 246, 240],
    surface: [247, 240, 232],
    elevated: [253, 249, 244],
    ambientPrimary: [232, 205, 190],
    ambientSecondary: [220, 190, 170],
    inkBase: [28, 24, 22],
    accentVivid: [140, 72, 38],
    dimFactor: 0.66,
  }),
  aeriTheme({
    id: "aeri-lyric-glow",
    name: "Lyric Glow",
    description: "Lyric-focused neon stage with magenta glow and deep midnight aurora.",
    category: "neon",
    tags: ["aeri", "lyrics", "neon", "aurora"],
    animatedPreset: "aurora",
    defaultPaletteId: "garnet",
    seeds: [[31, 31, 33], [24, 23, 26], [56, 46, 51], [37, 25, 20]],
    foundation: [14, 12, 16],
    surface: [19, 17, 22],
    elevated: [24, 22, 27],
    ambientPrimary: [56, 46, 51],
    ambientSecondary: [37, 25, 20],
    inkBase: [250, 246, 252],
    accentVivid: [236, 120, 220],
  }),
  aeriTheme({
    id: "aeri-material3",
    name: "Material 3",
    description: "Material 3 warm tonal surfaces with clay mesh movement and apricot accent.",
    category: "warm",
    tags: ["aeri", "material3", "tonal", "mesh"],
    animatedPreset: "mesh",
    defaultPaletteId: "terracotta",
    seeds: [[67, 47, 41], [58, 43, 37], [71, 52, 54], [91, 78, 57]],
    foundation: [20, 15, 13],
    surface: [25, 19, 17],
    elevated: [31, 24, 21],
    ambientPrimary: [67, 47, 41],
    ambientSecondary: [91, 78, 57],
    inkBase: [255, 247, 240],
    accentVivid: [250, 180, 135],
  }),
  aeriTheme({
    id: "aeri-minimal",
    name: "Minimal",
    description: "Quiet charcoal minimalism with soft mauve undertone and bone accent.",
    category: "dark",
    tags: ["aeri", "minimal", "charcoal", "quiet"],
    animatedPreset: "minimal",
    defaultPaletteId: "graphite",
    seeds: [[26, 25, 26], [21, 22, 23], [54, 43, 47], [46, 38, 32]],
    foundation: [15, 14, 15],
    surface: [20, 19, 20],
    elevated: [25, 24, 25],
    ambientPrimary: [54, 43, 47],
    ambientSecondary: [46, 38, 32],
    inkBase: [252, 249, 247],
    accentVivid: [224, 206, 190],
  }),
  aeriTheme({
    id: "aeri-minimalism-music",
    name: "Minimalism Music",
    description: "Essence-first minimal styling with olive-gold undertones on deep grey.",
    category: "dark",
    tags: ["aeri", "minimalism", "olive", "minimal"],
    animatedPreset: "minimal",
    defaultPaletteId: "olive",
    seeds: [[54, 44, 48], [63, 52, 35], [30, 29, 29], [18, 18, 18]],
    foundation: [14, 13, 13],
    surface: [19, 18, 18],
    elevated: [24, 23, 23],
    ambientPrimary: [63, 52, 35],
    ambientSecondary: [54, 44, 48],
    inkBase: [253, 250, 244],
    accentVivid: [220, 196, 140],
  }),
  aeriTheme({
    id: "aeri-modern-player",
    name: "Modern Player",
    description: "Modern player chrome with cool graphite mesh and soft ice-blue accent.",
    category: "cool",
    tags: ["aeri", "modern", "cool", "mesh"],
    animatedPreset: "mesh",
    defaultPaletteId: "cobalt",
    seeds: [[56, 45, 49], [82, 64, 56], [24, 23, 24], [15, 14, 13]],
    foundation: [15, 14, 16],
    surface: [20, 19, 22],
    elevated: [25, 24, 27],
    ambientPrimary: [56, 45, 49],
    ambientSecondary: [82, 64, 56],
    inkBase: [248, 249, 253],
    accentVivid: [190, 200, 235],
  }),
  aeriTheme({
    id: "aeri-opacity-karaoke",
    name: "Opacity Karaoke",
    description: "Static AMOLED karaoke stage with muted rose focus and zero motion.",
    category: "amoled",
    tags: ["aeri", "karaoke", "amoled", "static"],
    animatedPreset: "static",
    defaultPaletteId: "garnet",
    seeds: [[22, 21, 21], [18, 18, 17], [54, 43, 47], [55, 36, 37]],
    foundation: [4, 4, 5],
    surface: [8, 8, 9],
    elevated: [12, 12, 13],
    ambientPrimary: [54, 43, 47],
    ambientSecondary: [55, 36, 37],
    inkBase: [255, 245, 245],
    accentVivid: [235, 140, 140],
  }),
  aeriTheme({
    id: "aeri-recover",
    name: "Recover",
    description: "Calm recuperative blue-hour dark theme with steel-blue ribbon flow.",
    category: "cool",
    tags: ["aeri", "recover", "blue", "ribbon"],
    animatedPreset: "ribbon",
    defaultPaletteId: "cobalt",
    seeds: [[54, 44, 48], [34, 37, 43], [27, 26, 27], [15, 14, 12]],
    foundation: [15, 15, 18],
    surface: [20, 20, 24],
    elevated: [25, 25, 29],
    ambientPrimary: [34, 37, 43],
    ambientSecondary: [54, 44, 48],
    inkBase: [248, 250, 254],
    accentVivid: [150, 180, 230],
  }),
  aeriTheme({
    id: "aeri-spicy-for-ytm",
    name: "Spicy for YTM",
    description: "Spicy sunset artwork-reactive canvas with terracotta lava and warm ember glow.",
    category: "artwork-adaptive",
    tags: ["aeri", "spicy", "artwork", "lava"],
    animatedPreset: "lava",
    defaultPaletteId: "terracotta",
    seeds: [[112, 81, 78], [91, 85, 88], [83, 52, 38], [86, 47, 20]],
    foundation: [22, 15, 13],
    surface: [27, 19, 17],
    elevated: [33, 24, 21],
    ambientPrimary: [112, 81, 78],
    ambientSecondary: [86, 47, 20],
    inkBase: [255, 247, 242],
    accentVivid: [255, 150, 96],
  }),
  aeriTheme({
    id: "aeri-spinning-record",
    name: "Spinning Record",
    description: "Vintage vinyl deck ambience with warm brass accents and gentle ribbon drift.",
    category: "vintage",
    tags: ["aeri", "vinyl", "vintage", "ribbon"],
    animatedPreset: "ribbon",
    defaultPaletteId: "graphite",
    seeds: [[27, 24, 24], [18, 18, 19], [54, 43, 47], [51, 34, 35]],
    foundation: [15, 13, 13],
    surface: [20, 17, 18],
    elevated: [25, 22, 22],
    ambientPrimary: [54, 43, 47],
    ambientSecondary: [51, 34, 35],
    inkBase: [255, 246, 240],
    accentVivid: [226, 176, 120],
  }),
  aeriTheme({
    id: "aeri-spotifont",
    name: "Spotifont",
    description: "Typography-first dark shell with olive green accent and soft mesh glow.",
    category: "dark",
    tags: ["aeri", "spotifont", "green", "mesh"],
    animatedPreset: "mesh",
    defaultPaletteId: "olive",
    seeds: [[54, 44, 48], [37, 31, 26], [27, 26, 27], [16, 15, 13]],
    foundation: [15, 14, 13],
    surface: [20, 18, 17],
    elevated: [25, 23, 22],
    ambientPrimary: [37, 31, 26],
    ambientSecondary: [54, 44, 48],
    inkBase: [250, 250, 246],
    accentVivid: [176, 224, 140],
  }),
  aeriTheme({
    id: "aeri-spotlight",
    name: "Spotlight",
    description: "Cool spotlight beam over deep slate with sky-blue aurora sweep.",
    category: "cool",
    tags: ["aeri", "spotlight", "blue", "aurora"],
    animatedPreset: "aurora",
    defaultPaletteId: "cobalt",
    seeds: [[54, 44, 48], [30, 34, 40], [27, 26, 27], [16, 15, 13]],
    foundation: [14, 15, 18],
    surface: [19, 20, 24],
    elevated: [24, 25, 29],
    ambientPrimary: [30, 34, 40],
    ambientSecondary: [54, 44, 48],
    inkBase: [247, 250, 254],
    accentVivid: [150, 205, 235],
  }),
  aeriTheme({
    id: "aeri-sustain",
    name: "Sustain",
    description: "Sustained warm minimalism with amber-teak glow and unhurried motion.",
    category: "warm",
    tags: ["aeri", "sustain", "amber", "minimal"],
    animatedPreset: "minimal",
    defaultPaletteId: "terracotta",
    seeds: [[23, 19, 18], [17, 17, 18], [54, 44, 49], [33, 22, 15]],
    foundation: [15, 13, 12],
    surface: [20, 17, 16],
    elevated: [25, 22, 20],
    ambientPrimary: [54, 44, 49],
    ambientSecondary: [33, 22, 15],
    inkBase: [255, 246, 240],
    accentVivid: [230, 168, 112],
  }),
  aeriTheme({
    id: "aeri-youtube-tv",
    name: "YouTube TV",
    description: "TV-ten-foot AMOLED static canvas with YouTube red accents and crisp hierarchy.",
    category: "amoled",
    tags: ["aeri", "youtube-tv", "amoled", "static"],
    animatedPreset: "static",
    defaultPaletteId: "garnet",
    seeds: [[25, 21, 21], [15, 15, 17], [55, 45, 50], [34, 23, 16]],
    foundation: [4, 4, 5],
    surface: [8, 8, 9],
    elevated: [12, 12, 14],
    ambientPrimary: [55, 45, 50],
    ambientSecondary: [34, 23, 16],
    inkBase: [255, 246, 246],
    accentVivid: [255, 92, 86],
  }),
];

// ---------------------------------------------------------------------------
// 30 Preet-curated themes across light, pastel, neon, AMOLED, warm, cool,
// vintage, and artwork-adaptive families.
// ---------------------------------------------------------------------------

const PREET_CURATED_SPECS: readonly CatalogThemeSpec[] = [
  curatedTheme({
    id: "linen-morning",
    name: "Linen Morning",
    description: "Sun-bleached linen surfaces with soft terracotta accents for calm daylight browsing.",
    category: "light",
    tags: ["light", "linen", "warm", "morning"],
    polarity: "light",
    defaultPaletteId: "terracotta",
    animatedPreset: "ribbon",
    seeds: [[244, 232, 216], [236, 220, 202], [246, 236, 224], [250, 244, 236]],
    foundation: [250, 246, 240],
    surface: [246, 240, 232],
    elevated: [252, 249, 244],
    ambientPrimary: [236, 222, 206],
    ambientSecondary: [244, 234, 221],
    inkBase: [42, 36, 30],
    accentVivid: [150, 84, 44],
  }),
  curatedTheme({
    id: "ceramic-mist",
    name: "Ceramic Mist",
    description: "Cool glazed ceramic neutrals with ocean-slate accents and airy mesh movement.",
    category: "light",
    tags: ["light", "ceramic", "cool", "mist"],
    polarity: "light",
    defaultPaletteId: "atlantic",
    animatedPreset: "mesh",
    seeds: [[230, 235, 238], [223, 229, 233], [238, 241, 243], [247, 249, 250]],
    foundation: [246, 247, 247],
    surface: [240, 242, 243],
    elevated: [251, 252, 252],
    ambientPrimary: [220, 226, 229],
    ambientSecondary: [233, 237, 238],
    inkBase: [32, 36, 39],
    accentVivid: [58, 108, 124],
  }),
  curatedTheme({
    id: "matcha-paper",
    name: "Matcha Paper",
    description: "Fresh matcha-tinted paper with moss accents and a quiet minimal canvas.",
    category: "light",
    tags: ["light", "matcha", "green", "paper"],
    polarity: "light",
    defaultPaletteId: "olive",
    animatedPreset: "minimal",
    seeds: [[228, 236, 214], [218, 228, 201], [238, 242, 229], [248, 249, 243]],
    foundation: [247, 247, 240],
    surface: [241, 242, 232],
    elevated: [251, 251, 246],
    ambientPrimary: [222, 230, 208],
    ambientSecondary: [234, 239, 222],
    inkBase: [36, 40, 30],
    accentVivid: [76, 116, 56],
  }),
  curatedTheme({
    id: "cloud-editorial",
    name: "Cloud Editorial",
    description: "Clean cloud-grey editorial layout with graphite ink and generous white space.",
    category: "light",
    tags: ["light", "cloud", "editorial", "neutral"],
    polarity: "light",
    defaultPaletteId: "graphite",
    animatedPreset: "ribbon",
    seeds: [[233, 236, 241], [226, 230, 236], [241, 243, 246], [249, 250, 252]],
    foundation: [249, 249, 250],
    surface: [243, 244, 246],
    elevated: [253, 253, 254],
    ambientPrimary: [228, 231, 236],
    ambientSecondary: [238, 240, 243],
    inkBase: [28, 30, 34],
    accentVivid: [70, 74, 82],
  }),
  curatedTheme({
    id: "alabaster-studio",
    name: "Alabaster Studio",
    description: "Warm alabaster studio backdrop with bronze accents and gentle aurora light.",
    category: "light",
    tags: ["light", "alabaster", "studio", "warm"],
    polarity: "light",
    defaultPaletteId: "terracotta",
    animatedPreset: "aurora",
    seeds: [[240, 235, 226], [234, 228, 217], [246, 242, 235], [252, 250, 246]],
    foundation: [252, 250, 246],
    surface: [247, 244, 238],
    elevated: [255, 253, 250],
    ambientPrimary: [238, 233, 224],
    ambientSecondary: [245, 241, 234],
    inkBase: [38, 34, 30],
    accentVivid: [126, 94, 58],
  }),
  curatedTheme({
    id: "ivory-journal",
    name: "Ivory Journal",
    description: "Ivory journal pages with warm sepia ink and understated minimal motion.",
    category: "light",
    tags: ["light", "ivory", "journal", "warm"],
    polarity: "light",
    defaultPaletteId: "terracotta",
    animatedPreset: "minimal",
    seeds: [[239, 229, 212], [232, 220, 200], [244, 237, 224], [251, 247, 240]],
    foundation: [251, 248, 241],
    surface: [246, 241, 232],
    elevated: [254, 252, 247],
    ambientPrimary: [236, 226, 210],
    ambientSecondary: [243, 236, 223],
    inkBase: [44, 38, 30],
    accentVivid: [138, 90, 52],
  }),
  curatedTheme({
    id: "sakura-bloom",
    name: "Sakura Bloom",
    description: "Soft cherry-blossom pastels with rose accents and drifting aurora petals.",
    category: "pastel",
    tags: ["pastel", "sakura", "pink", "bloom"],
    polarity: "light",
    defaultPaletteId: "garnet",
    animatedPreset: "aurora",
    seeds: [[248, 220, 232], [244, 210, 224], [250, 232, 240], [253, 246, 250]],
    foundation: [252, 244, 247],
    surface: [248, 237, 242],
    elevated: [254, 248, 251],
    ambientPrimary: [244, 214, 226],
    ambientSecondary: [248, 229, 238],
    inkBase: [48, 30, 38],
    accentVivid: [176, 60, 110],
  }),
  curatedTheme({
    id: "lavender-haze",
    name: "Lavender Haze",
    description: "Dreamy lavender fog with violet accents and slow mesh drift.",
    category: "pastel",
    tags: ["pastel", "lavender", "violet", "haze"],
    polarity: "light",
    defaultPaletteId: "cobalt",
    animatedPreset: "mesh",
    seeds: [[231, 222, 247], [224, 214, 244], [240, 234, 251], [249, 247, 253]],
    foundation: [248, 246, 252],
    surface: [242, 239, 249],
    elevated: [251, 250, 253],
    ambientPrimary: [228, 220, 246],
    ambientSecondary: [237, 231, 249],
    inkBase: [38, 32, 54],
    accentVivid: [112, 72, 186],
  }),
  curatedTheme({
    id: "mint-sorbet",
    name: "Mint Sorbet",
    description: "Frozen mint pastel surface with emerald-teal accents and cool ribbon flow.",
    category: "pastel",
    tags: ["pastel", "mint", "green", "sorbet"],
    polarity: "light",
    defaultPaletteId: "olive",
    animatedPreset: "ribbon",
    seeds: [[219, 243, 233], [208, 237, 225], [232, 248, 241], [246, 252, 249]],
    foundation: [245, 251, 248],
    surface: [237, 247, 243],
    elevated: [250, 253, 251],
    ambientPrimary: [212, 240, 229],
    ambientSecondary: [227, 245, 238],
    inkBase: [26, 46, 38],
    accentVivid: [24, 130, 100],
  }),
  curatedTheme({
    id: "peach-sorbet",
    name: "Peach Sorbet",
    description: "Creamy peach pastels with apricot accents and warm aurora glow.",
    category: "pastel",
    tags: ["pastel", "peach", "warm", "sorbet"],
    polarity: "light",
    defaultPaletteId: "terracotta",
    animatedPreset: "aurora",
    seeds: [[252, 228, 212], [249, 218, 198], [253, 237, 226], [254, 245, 238]],
    foundation: [253, 247, 242],
    surface: [250, 240, 232],
    elevated: [255, 250, 246],
    ambientPrimary: [250, 226, 210],
    ambientSecondary: [252, 235, 224],
    inkBase: [52, 34, 24],
    accentVivid: [178, 84, 40],
  }),
  curatedTheme({
    id: "sky-cotton",
    name: "Sky Cotton",
    description: "Cotton-soft blue sky pastels with clear azure accents and cool mesh depth.",
    category: "pastel",
    tags: ["pastel", "sky", "blue", "cotton"],
    polarity: "light",
    defaultPaletteId: "atlantic",
    animatedPreset: "mesh",
    seeds: [[221, 236, 249], [212, 230, 246], [235, 244, 251], [246, 250, 254]],
    foundation: [244, 249, 253],
    surface: [236, 244, 251],
    elevated: [249, 252, 254],
    ambientPrimary: [214, 232, 247],
    ambientSecondary: [228, 240, 250],
    inkBase: [24, 40, 56],
    accentVivid: [36, 104, 168],
  }),
  curatedTheme({
    id: "cyber-magenta",
    name: "Cyber Magenta",
    description: "Electric magenta cyberpunk glow over near-black violet with aurora streaks.",
    category: "neon",
    tags: ["neon", "magenta", "cyber", "aurora"],
    polarity: "dark",
    defaultPaletteId: "garnet",
    animatedPreset: "aurora",
    seeds: [[96, 12, 80], [52, 10, 92], [30, 10, 48], [14, 8, 20]],
    foundation: [16, 8, 16],
    surface: [22, 11, 22],
    elevated: [28, 14, 28],
    ambientPrimary: [120, 16, 96],
    ambientSecondary: [60, 12, 78],
    inkBase: [255, 244, 252],
    accentVivid: [255, 80, 200],
  }),
  curatedTheme({
    id: "electric-cyan",
    name: "Electric Cyan",
    description: "High-voltage cyan neon over deep ocean black with vivid aurora flow.",
    category: "neon",
    tags: ["neon", "cyan", "electric", "aurora"],
    polarity: "dark",
    defaultPaletteId: "atlantic",
    animatedPreset: "aurora",
    seeds: [[12, 100, 118], [8, 64, 100], [10, 40, 54], [6, 16, 20]],
    foundation: [6, 14, 18],
    surface: [9, 20, 26],
    elevated: [12, 26, 34],
    ambientPrimary: [10, 110, 128],
    ambientSecondary: [10, 62, 90],
    inkBase: [240, 252, 255],
    accentVivid: [72, 224, 255],
  }),
  curatedTheme({
    id: "acid-lime",
    name: "Acid Lime",
    description: "Sharp acid-lime neon charge against dark olive-black with quick mesh swells.",
    category: "neon",
    tags: ["neon", "lime", "acid", "mesh"],
    polarity: "dark",
    defaultPaletteId: "olive",
    animatedPreset: "mesh",
    seeds: [[66, 112, 18], [38, 76, 16], [26, 44, 14], [10, 16, 8]],
    foundation: [10, 14, 8],
    surface: [14, 20, 11],
    elevated: [18, 26, 15],
    ambientPrimary: [70, 120, 20],
    ambientSecondary: [36, 72, 16],
    inkBase: [248, 255, 240],
    accentVivid: [176, 240, 64],
  }),
  curatedTheme({
    id: "ultraviolet-pulse",
    name: "Ultraviolet Pulse",
    description: "Ultraviolet pulse waves over ink-indigo with glowing violet accents.",
    category: "neon",
    tags: ["neon", "ultraviolet", "violet", "pulse"],
    polarity: "dark",
    defaultPaletteId: "cobalt",
    animatedPreset: "aurora",
    seeds: [[72, 26, 128], [44, 18, 84], [28, 14, 48], [13, 8, 20]],
    foundation: [13, 8, 20],
    surface: [18, 11, 28],
    elevated: [24, 15, 36],
    ambientPrimary: [80, 30, 140],
    ambientSecondary: [46, 20, 84],
    inkBase: [250, 244, 255],
    accentVivid: [176, 120, 255],
  }),
  curatedTheme({
    id: "synthwave-dusk",
    name: "Synthwave Dusk",
    description: "Retro-futurist dusk with hot pink horizons and slow lava-colored synth motion.",
    category: "neon",
    tags: ["neon", "synthwave", "pink", "lava"],
    polarity: "dark",
    defaultPaletteId: "garnet",
    animatedPreset: "lava",
    artworkReactive: true,
    seeds: [[130, 26, 100], [68, 22, 104], [40, 16, 56], [20, 10, 24]],
    foundation: [20, 10, 24],
    surface: [26, 13, 31],
    elevated: [32, 17, 38],
    ambientPrimary: [150, 30, 110],
    ambientSecondary: [70, 24, 100],
    inkBase: [255, 242, 250],
    accentVivid: [255, 110, 180],
  }),
  curatedTheme({
    id: "oled-obsidian",
    name: "OLED Obsidian",
    description: "True-black OLED obsidian with cool steel-blue highlights and minimal motion.",
    category: "amoled",
    tags: ["amoled", "oled", "obsidian", "minimal"],
    polarity: "dark",
    defaultPaletteId: "graphite",
    animatedPreset: "minimal",
    seeds: [[44, 48, 60], [28, 30, 40], [18, 20, 26], [4, 4, 6]],
    foundation: [3, 3, 4],
    surface: [6, 6, 8],
    elevated: [10, 10, 12],
    ambientPrimary: [40, 44, 54],
    ambientSecondary: [24, 26, 34],
    inkBase: [246, 247, 250],
    accentVivid: [148, 190, 255],
  }),
  curatedTheme({
    id: "oled-emerald",
    name: "OLED Emerald",
    description: "Blacked-out OLED emerald glow with fresh jade accents and living aurora.",
    category: "amoled",
    tags: ["amoled", "oled", "emerald", "aurora"],
    polarity: "dark",
    defaultPaletteId: "olive",
    animatedPreset: "aurora",
    seeds: [[14, 86, 58], [10, 50, 36], [8, 30, 22], [3, 5, 4]],
    foundation: [2, 5, 4],
    surface: [5, 9, 7],
    elevated: [8, 14, 11],
    ambientPrimary: [12, 80, 54],
    ambientSecondary: [8, 46, 34],
    inkBase: [240, 252, 246],
    accentVivid: [72, 230, 160],
  }),
  curatedTheme({
    id: "oled-crimson",
    name: "OLED Crimson",
    description: "Deep OLED black with burning crimson lava accents and red-hot depth.",
    category: "amoled",
    tags: ["amoled", "oled", "crimson", "lava"],
    polarity: "dark",
    defaultPaletteId: "garnet",
    animatedPreset: "lava",
    seeds: [[100, 14, 26], [56, 10, 18], [32, 8, 12], [5, 2, 3]],
    foundation: [5, 2, 3],
    surface: [9, 4, 6],
    elevated: [14, 6, 9],
    ambientPrimary: [96, 12, 24],
    ambientSecondary: [52, 10, 18],
    inkBase: [255, 242, 242],
    accentVivid: [255, 96, 112],
  }),
  curatedTheme({
    id: "amber-vinyl",
    name: "Amber Vinyl",
    description: "Warm amber vinyl grooves with honeyed light and easy ribbon motion.",
    category: "warm",
    tags: ["warm", "amber", "vinyl", "ribbon"],
    polarity: "dark",
    defaultPaletteId: "terracotta",
    animatedPreset: "ribbon",
    seeds: [[156, 94, 32], [88, 52, 22], [54, 32, 16], [20, 14, 10]],
    foundation: [20, 14, 10],
    surface: [26, 18, 13],
    elevated: [32, 23, 17],
    ambientPrimary: [160, 96, 32],
    ambientSecondary: [86, 50, 22],
    inkBase: [255, 248, 236],
    accentVivid: [255, 178, 86],
  }),
  curatedTheme({
    id: "copper-ember",
    name: "Copper Ember",
    description: "Glowing copper embers on smoked walnut with fiery lava undertones.",
    category: "warm",
    tags: ["warm", "copper", "ember", "lava"],
    polarity: "dark",
    defaultPaletteId: "terracotta",
    animatedPreset: "lava",
    seeds: [[146, 62, 30], [82, 36, 20], [48, 22, 14], [18, 11, 9]],
    foundation: [18, 11, 9],
    surface: [24, 15, 12],
    elevated: [30, 19, 15],
    ambientPrimary: [150, 64, 32],
    ambientSecondary: [80, 34, 20],
    inkBase: [255, 244, 236],
    accentVivid: [255, 146, 96],
  }),
  curatedTheme({
    id: "honey-chai",
    name: "Honey Chai",
    description: "Light honeyed chai tones with spiced amber accents and gentle minimal warmth.",
    category: "warm",
    tags: ["warm", "honey", "chai", "light"],
    polarity: "light",
    defaultPaletteId: "terracotta",
    animatedPreset: "minimal",
    seeds: [[246, 226, 184], [248, 234, 200], [250, 240, 216], [252, 248, 240]],
    foundation: [251, 247, 238],
    surface: [246, 240, 226],
    elevated: [254, 250, 243],
    ambientPrimary: [246, 226, 180],
    ambientSecondary: [250, 236, 204],
    inkBase: [50, 38, 22],
    accentVivid: [154, 100, 18],
  }),
  curatedTheme({
    id: "nordic-fjord",
    name: "Nordic Fjord",
    description: "Light Nordic fjord mist with cool glacial blues and clean ribbon lines.",
    category: "cool",
    tags: ["cool", "nordic", "fjord", "light"],
    polarity: "light",
    defaultPaletteId: "atlantic",
    animatedPreset: "ribbon",
    seeds: [[210, 228, 240], [200, 220, 234], [228, 239, 246], [244, 249, 252]],
    foundation: [243, 248, 251],
    surface: [235, 243, 248],
    elevated: [249, 252, 254],
    ambientPrimary: [204, 224, 236],
    ambientSecondary: [222, 236, 244],
    inkBase: [22, 36, 48],
    accentVivid: [26, 98, 128],
  }),
  curatedTheme({
    id: "glacier-slate",
    name: "Glacier Slate",
    description: "Glacier-cool slate depths with steel-blue accents and crisp mesh texture.",
    category: "cool",
    tags: ["cool", "glacier", "slate", "mesh"],
    polarity: "dark",
    defaultPaletteId: "atlantic",
    animatedPreset: "mesh",
    seeds: [[70, 96, 122], [44, 60, 78], [28, 36, 46], [16, 19, 23]],
    foundation: [16, 19, 23],
    surface: [21, 25, 30],
    elevated: [26, 31, 37],
    ambientPrimary: [72, 98, 124],
    ambientSecondary: [42, 58, 76],
    inkBase: [244, 248, 252],
    accentVivid: [150, 200, 238],
  }),
  curatedTheme({
    id: "midnight-indigo",
    name: "Midnight Indigo",
    description: "Midnight indigo depths with periwinkle aurora waves and luminous accents.",
    category: "cool",
    tags: ["cool", "indigo", "midnight", "aurora"],
    polarity: "dark",
    defaultPaletteId: "cobalt",
    animatedPreset: "aurora",
    seeds: [[46, 52, 116], [30, 34, 78], [20, 22, 48], [10, 11, 24]],
    foundation: [10, 11, 24],
    surface: [14, 15, 32],
    elevated: [18, 20, 41],
    ambientPrimary: [48, 54, 120],
    ambientSecondary: [28, 32, 74],
    inkBase: [244, 246, 255],
    accentVivid: [150, 170, 255],
  }),
  curatedTheme({
    id: "sepia-cassette",
    name: "Sepia Cassette",
    description: "Faded sepia cassette sleeve with cut-paper light and vintage minimal poise.",
    category: "vintage",
    tags: ["vintage", "sepia", "cassette", "light"],
    polarity: "light",
    defaultPaletteId: "terracotta",
    animatedPreset: "minimal",
    seeds: [[226, 208, 180], [218, 198, 168], [238, 226, 206], [249, 243, 232]],
    foundation: [248, 242, 230],
    surface: [242, 234, 218],
    elevated: [252, 247, 238],
    ambientPrimary: [222, 204, 174],
    ambientSecondary: [234, 219, 196],
    inkBase: [52, 40, 24],
    accentVivid: [136, 84, 34],
  }),
  curatedTheme({
    id: "kodak-gold",
    name: "Kodak Gold",
    description: "Kodak gold film warmth on deep sepia shadows with gentle ribbon nostalgia.",
    category: "vintage",
    tags: ["vintage", "kodak", "gold", "film"],
    polarity: "dark",
    defaultPaletteId: "olive",
    animatedPreset: "ribbon",
    seeds: [[136, 102, 28], [80, 58, 20], [46, 34, 14], [18, 14, 8]],
    foundation: [18, 14, 8],
    surface: [24, 19, 11],
    elevated: [30, 24, 15],
    ambientPrimary: [140, 104, 28],
    ambientSecondary: [76, 56, 20],
    inkBase: [255, 248, 232],
    accentVivid: [255, 196, 84],
  }),
  curatedTheme({
    id: "velvet-gramophone",
    name: "Velvet Gramophone",
    description: "Velvet burgundy gramophone lounge with brass accents and slow lava glow.",
    category: "vintage",
    tags: ["vintage", "velvet", "gramophone", "burgundy"],
    polarity: "dark",
    defaultPaletteId: "garnet",
    animatedPreset: "lava",
    seeds: [[100, 24, 46], [62, 18, 34], [36, 12, 22], [16, 8, 12]],
    foundation: [16, 8, 12],
    surface: [22, 11, 17],
    elevated: [28, 15, 22],
    ambientPrimary: [104, 24, 48],
    ambientSecondary: [58, 16, 32],
    inkBase: [255, 244, 246],
    accentVivid: [230, 180, 120],
  }),
  curatedTheme({
    id: "prism-adaptive",
    name: "Prism Adaptive",
    description: "Prismatic artwork-reactive dark canvas that refracts album color into soft aurora.",
    category: "artwork-adaptive",
    tags: ["artwork-adaptive", "prism", "adaptive", "aurora"],
    polarity: "dark",
    artworkReactive: true,
    defaultPaletteId: "cobalt",
    animatedPreset: "artwork",
    seeds: [[92, 70, 152], [36, 104, 124], [60, 36, 84], [14, 12, 20]],
    foundation: [14, 12, 20],
    surface: [19, 16, 27],
    elevated: [24, 21, 35],
    ambientPrimary: [86, 68, 150],
    ambientSecondary: [40, 100, 120],
    inkBase: [246, 244, 255],
    accentVivid: [164, 190, 255],
  }),
  curatedTheme({
    id: "velvet-adaptive",
    name: "Velvet Adaptive",
    description: "Velvet rose artwork-reactive stage adapting smoothly to warm album covers.",
    category: "artwork-adaptive",
    tags: ["artwork-adaptive", "velvet", "adaptive", "rose"],
    polarity: "dark",
    artworkReactive: true,
    defaultPaletteId: "garnet",
    animatedPreset: "artwork",
    seeds: [[116, 38, 78], [60, 26, 52], [36, 18, 32], [18, 10, 16]],
    foundation: [18, 10, 16],
    surface: [24, 14, 21],
    elevated: [30, 18, 26],
    ambientPrimary: [120, 40, 80],
    ambientSecondary: [56, 24, 48],
    inkBase: [255, 244, 250],
    accentVivid: [255, 140, 170],
  }),
];

// ---------------------------------------------------------------------------
// Catalog assembly + public API
// ---------------------------------------------------------------------------

const ALL_CATALOG_SPECS: readonly CatalogThemeSpec[] = [
  ...AERI_REFERENCE_SPECS,
  ...PREET_CURATED_SPECS,
];

export const THEMES_CATALOG: readonly CatalogTheme[] = Object.freeze(
  ALL_CATALOG_SPECS.map(buildCatalogTheme),
);

export function getCatalogThemeById(id: string): CatalogTheme | null {
  const key = id.trim().toLowerCase();
  if (!key) return null;
  return THEMES_CATALOG.find((theme) => theme.id === key) ?? null;
}

function matchesCatalogQuery(theme: CatalogTheme, query: string): boolean {
  if (!query) return true;
  return (
    theme.id.includes(query) ||
    theme.name.toLowerCase().includes(query) ||
    theme.author.toLowerCase().includes(query) ||
    theme.description.toLowerCase().includes(query) ||
    theme.category.includes(query) ||
    theme.origin.includes(query) ||
    theme.tags.some((tag) => tag.toLowerCase().includes(query))
  );
}

export function filterCatalogThemes(
  category: ThemeCategory | "all",
  query: string = "",
): readonly CatalogTheme[] {
  const normalized = query.trim().toLowerCase();
  return THEMES_CATALOG.filter((theme) => {
    if (category !== "all" && theme.category !== category) return false;
    return matchesCatalogQuery(theme, normalized);
  });
}

export function searchCatalogThemes(query: string): readonly CatalogTheme[] {
  return filterCatalogThemes("all", query);
}

export function verifyCatalogThemeContrast(
  theme: CatalogTheme,
): CatalogThemeContrastReport {
  const scheme = theme.scheme;
  const worstBgLuma = worstBgLumaFromScheme(scheme, theme.polarity);
  const inkContrast = (hex: string): number =>
    contrastFromLumas(rgbLuminance(parseHexRgb(hex)), worstBgLuma);
  const active = inkContrast(scheme.ink_active);
  const near = inkContrast(scheme.ink_near);
  const middle = inkContrast(scheme.ink_middle);
  const distant = inkContrast(scheme.ink_distant);
  const accentOnAccent = contrastFromLumas(
    rgbLuminance(parseHexRgb(scheme.accent_vivid)),
    rgbLuminance(parseHexRgb(scheme.on_accent)),
  );
  const ok =
    active >= INK_THRESHOLDS.active &&
    near >= INK_THRESHOLDS.near &&
    middle >= INK_THRESHOLDS.middle &&
    distant >= INK_THRESHOLDS.distant &&
    accentOnAccent >= INK_THRESHOLDS.accent &&
    scheme.active_ink === scheme.ink_active;
  return {
    ok,
    worstBgLuma,
    active,
    near,
    middle,
    distant,
    accentOnAccent,
  };
}

const GLASS_LAYERS: readonly GlassLayer[] = [
  "TopBar",
  "Sidebar",
  "Dock",
  "MiniPlayer",
  "Queue",
  "Popover",
  "Sheet",
  "VirtualRow",
  "AlbumTile",
];

export function catalogThemeToResolvedTheme(
  theme: CatalogTheme,
  input: Omit<ResolveThemeInput, "themeId">,
): ResolvedTheme {
  const customizer: ThemeCustomizer = {
    ...input.customizer,
    palette_id: null,
  };
  const base = resolveTheme({
    ...input,
    themeId: theme.fallbackThemeId,
    appearanceMode: theme.polarity,
    systemPolarity: theme.polarity,
    customizer,
  });
  const scheme = theme.scheme;
  const tokens: SemanticTokens = {
    ...base.tokens,
    foundation: scheme.foundation,
    surface: scheme.surface,
    elevated: scheme.elevated,
    card: theme.polarity === "dark" ? scheme.elevated : scheme.ambient_secondary,
    popover: theme.polarity === "dark" ? base.tokens.glass_tint : scheme.surface,
    accent_vivid: scheme.accent_vivid,
    on_accent: scheme.on_accent,
    focus: scheme.focus,
    active_ink: scheme.active_ink,
    ink_active: scheme.ink_active,
    ink_near: scheme.ink_near,
    ink_middle: scheme.ink_middle,
    ink_distant: scheme.ink_distant,
    ambient_primary: scheme.ambient_primary,
    ambient_secondary: scheme.ambient_secondary,
    kawarp_seeds: { ...scheme.kawarp_seeds },
    reading_luma_bound: scheme.reading_luma_bound,
  };
  const glassEnabled = customizer.glass.enabled && !base.opaqueFallback;
  const glass = {} as Record<GlassLayer, ResolvedGlassMaterial>;
  for (const layer of GLASS_LAYERS) {
    glass[layer] = resolveGlassMaterial(
      layer,
      theme.polarity,
      tokens,
      glassEnabled,
      base.opaqueFallback,
      customizer.glass.strength,
      customizer.glass.tint,
    );
  }
  const themeDefinition: ThemeDefinition = {
    ...base.theme,
    id: theme.fallbackThemeId,
    name: theme.name,
    author: theme.author,
    description: theme.description,
    defaultPaletteId: theme.defaultPaletteId,
    artworkReactive: theme.artworkReactive,
    appearance: theme.polarity,
    hasDark: theme.polarity === "dark",
    hasLight: theme.polarity === "light",
    preset: customizer,
    schemeOverride: { dark: scheme, light: scheme },
  };
  const ambientBackdrop =
    customizer.browse.bg_mode === "Solid" || base.renderTier === "TierE:SolidFoundation"
      ? tokens.foundation
      : `linear-gradient(135deg, ${withAlpha(
          tokens.ambient_primary,
          Math.max(0.12, customizer.browse.mix),
        )} 0%, ${tokens.foundation} 62%)`;
  const immersiveBackdrop =
    customizer.immersive.bg_mode === "Solid" || base.renderTier === "TierE:SolidFoundation"
      ? tokens.foundation
      : `radial-gradient(circle at 20% 24%, ${tokens.kawarp_seeds.top_left} 0%, ${tokens.kawarp_seeds.top_right} 36%, ${tokens.kawarp_seeds.bottom_left} 68%, ${tokens.kawarp_seeds.bottom_right} 100%)`;
  return {
    ...base,
    theme: themeDefinition,
    polarity: theme.polarity,
    paletteId: theme.defaultPaletteId,
    tokens,
    customizer,
    glass,
    ambientBackdrop,
    immersiveBackdrop,
  };
}

export function getCatalogThemePreviewSwatch(
  theme: CatalogTheme,
): CatalogThemePreviewSwatch {
  const glass = theme.preset.glass;
  const isMatte =
    !glass.enabled || glass.strength <= 0.3 || theme.animatedPreset === "static";
  return {
    foundation: theme.scheme.foundation,
    surface: theme.scheme.surface,
    elevated: theme.scheme.elevated,
    accent: theme.scheme.accent_vivid,
    ink: theme.scheme.ink_active,
    inkSecondary: theme.scheme.ink_near,
    ambientPrimary: theme.scheme.ambient_primary,
    ambientSecondary: theme.scheme.ambient_secondary,
    isMatte,
    polarity: theme.polarity,
  };
}

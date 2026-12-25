/**
 * Preet Theme & Semantic Token Engine — generated directly from:
 *   - config/appearance/themes.json
 *   - config/appearance/community_themes.json
 *   - config/appearance/editorial_palettes.json
 *   - config/appearance/tokens.json
 *
 * Raw hex literals live EXCLUSIVELY in this palette table and config JSON.
 * Screens, components, and controls MUST consume SemanticTokens only.
 */

import { PREET_LAYOUT_METRICS } from "./shared_tokens";

export type CanonicalThemeId = "studio" | "paper" | "nocturne" | "sleeve";
export type CommunityThemeId =
  | "blood"
  | "dynamic-bg"
  | "grayspin"
  | "annie"
  | "frotia"
  | "everforest-dark"
  | "daylight-paper";
export type ThemeId = CanonicalThemeId | CommunityThemeId;
export type EditorialPaletteId =
  | "terracotta"
  | "atlantic"
  | "olive"
  | "garnet"
  | "cobalt"
  | "graphite";

export type AppearanceMode = "system" | "dark" | "light";
export type ResolvedPolarity = "dark" | "light";
export type BgMode =
  | "Solid"
  | "AccentGradient"
  | "CoverStatic"
  | "CoverFullbleed"
  | "Kawarp";
export type RenderTier =
  | "TierA:KawarpMesh"
  | "TierB:FieldTexture"
  | "TierC:StaticArtwork"
  | "TierD:AnalyticalGradient"
  | "TierE:SolidFoundation";

export type ThemeSource = "builtin" | "installed" | "community";
export type ThemeFilter = "all" | "dark" | "light" | "dual" | "installed";
export type GlassLayer =
  | "TopBar"
  | "Sidebar"
  | "Dock"
  | "MiniPlayer"
  | "Queue"
  | "Popover"
  | "Sheet"
  | "VirtualRow"
  | "AlbumTile";

export interface KawarpSeeds {
  top_left: string;
  top_right: string;
  bottom_left: string;
  bottom_right: string;
}

export interface EditorialScheme {
  foundation: string;
  ambient_primary: string;
  ambient_secondary: string;
  active_ink: string;
  ink_active: string;
  ink_near: string;
  ink_middle: string;
  ink_distant: string;
  accent_vivid: string;
  on_accent: string;
  focus: string;
  surface: string;
  elevated: string;
  kawarp_seeds: KawarpSeeds;
  dim_factor: number;
  reading_luma_bound: number;
}

export interface SemanticTokens {
  foundation: string;
  surface: string;
  elevated: string;
  card: string;
  popover: string;
  border: string;
  input: string;
  accent_vivid: string;
  on_accent: string;
  focus: string;
  active_ink: string;
  ink_active: string;
  ink_near: string;
  ink_middle: string;
  ink_distant: string;
  destructive: string;
  status_ok: string;
  status_warning: string;
  ambient_primary: string;
  ambient_secondary: string;
  kawarp_seeds: KawarpSeeds;
  glass_tint: string;
  hairline_top: string;
  reading_luma_bound: number;
}

export interface BrowseBgConfig {
  bg_mode: BgMode;
  mix: number;
}

export interface ImmersiveBgConfig {
  bg_mode: BgMode;
  mix: number;
  zoom: number;
  warp: number;
  sat: number;
  blur_sigma: number;
  pulse: number;
  crossfade_ms: number;
  dither: number;
}

export interface GlassConfig {
  enabled: boolean;
  strength: number;
  tint: number;
}

export interface ThemeCustomizer {
  appearance: AppearanceMode;
  browse: BrowseBgConfig;
  immersive: ImmersiveBgConfig;
  glass: GlassConfig;
  palette_id: EditorialPaletteId | null;
}

export interface ThemeDefinition {
  id: ThemeId;
  name: string;
  author: string;
  version: string;
  description: string;
  downloads: number;
  source: ThemeSource;
  isDefault: boolean;
  appearance: AppearanceMode;
  hasDark: boolean;
  hasLight: boolean;
  defaultPaletteId: EditorialPaletteId;
  artworkReactive: boolean;
  preset: ThemeCustomizer;
  schemeOverride?: { dark: EditorialScheme; light: EditorialScheme };
}

export interface ResolvedGlassMaterial {
  layer: GlassLayer;
  backgroundColor: string;
  alpha: number;
  blurDp: number;
  frostActive: boolean;
  opaqueFallback: boolean;
  hairlineColor: string;
  hairlineWidthDp: number;
  radiusDp: number;
}

export interface ResolvedTheme {
  theme: ThemeDefinition;
  polarity: ResolvedPolarity;
  paletteId: EditorialPaletteId;
  tokens: SemanticTokens;
  customizer: ThemeCustomizer;
  renderTier: RenderTier;
  opaqueFallback: boolean;
  reducedMotion: boolean;
  glass: Record<GlassLayer, ResolvedGlassMaterial>;
  ambientBackdrop: string;
  immersiveBackdrop: string;
}

// ---------------------------------------------------------------------------
// Typography & Geometry Tokens (from config/appearance/tokens.json)
// ---------------------------------------------------------------------------

export const UI_FONT_STACK =
  "system-ui, -apple-system, BlinkMacSystemFont, 'Noto Sans Devanagari', sans-serif";
export const MONO_FONT_STACK = "ui-monospace, SFMono-Regular, Menlo, monospace";

export const TYPOGRAPHY = {
  caption: { size: 12, lineHeight: 16 },
  metadata: { size: 13, lineHeight: 18 },
  bodyDesktop: { size: 14, lineHeight: 20 },
  bodyMobile: { size: 16, lineHeight: 24 },
  section: { size: 20, lineHeight: 26 },
  page: { size: 30, lineHeight: 36 },
  collection: { size: 38, lineHeight: 44 },
  playerTitle: { size: 26, lineHeight: 32 },
  lyricsDesktop: { size: 34, lineHeight: 50 }, // >= 1.45x for Devanagari safety
  lyricsMobile: { size: 28, lineHeight: 42 },  // >= 1.45x for Devanagari safety
  translation: { size: 19, lineHeight: 28 },
  devanagariMinLineHeightRatio: 1.45,
} as const;

export const LAYOUT = {
  sidebarWidthDp: PREET_LAYOUT_METRICS.sidebarExpandedDp,
  sidebarRailWidthDp: PREET_LAYOUT_METRICS.sidebarRailDp,
  topBarHeightDp: 64,
  desktopInsetDp: 32,
  dockHeightDp: PREET_LAYOUT_METRICS.dockHeightDp,
  dockRadiusDp: PREET_LAYOUT_METRICS.dockRadiusDp,
  artworkRadiusDp: 18,
  popoverRadiusDp: 14,
  queueDrawerRadiusDp: 20,
  queueDrawerWidthDp: 400,
  sheetRadiusDp: 24,
  miniPlayerHeightDp: 60,
  miniPlayerRadiusDp: 30,
  miniPlayerArtDp: 44,
  bottomTabsHeightDp: 64,
  touchTargetMinDp: 48,
  updatePillWidthDp: PREET_LAYOUT_METRICS.updateSlotWidthDp,
  updatePillHeightDp: PREET_LAYOUT_METRICS.updateSlotHeightDp,
  nowPlayingArtworkPct: PREET_LAYOUT_METRICS.nowPlayingSplitLeft,
  nowPlayingLyricsPct: PREET_LAYOUT_METRICS.nowPlayingSplitRight,
  lyricsAnchorRatio: 0.38,
  lyricsManualHysteresisMs: 5000,
  lyricsResumeOffsetRatio: 0.12,
  lyricsJumpThresholdViewports: 1.5,
  maxPulse: 0.030,
  crossfadeMs: 820,
} as const;

export const GLASS_FALLBACK_MIN_ALPHA = 0.90;
export const GLASS_FALLBACK_MAX_ALPHA = 0.98;

// ---------------------------------------------------------------------------
// 6 Locked Editorial Palettes (verbatim from config/appearance/editorial_palettes.json)
// ---------------------------------------------------------------------------

const DARK_INK = {
  active: "#FFF9F1",
  near: "#E3DED7",
  middle: "#CBC7C2",
  distant: "#B8B5B1",
} as const;

const LIGHT_INK = {
  active: "#181715",
  near: "#33312F",
  middle: "#494643",
  distant: "#595652",
} as const;

const SEMANTIC_EXTRAS = {
  dark: {
    destructive: "#F5A6B5",
    status_ok: "#C5DDA1",
    status_warning: "#FFB58A",
    border: "#FFF9F124",
    input: "#FFF9F126",
    glass_tint: "#191B1F",
    hairline_top: "rgba(255,255,255,0.20)",
  },
  light: {
    destructive: "#96334C",
    status_ok: "#486027",
    status_warning: "#A14416",
    border: "#1817151F",
    input: "#18171524",
    glass_tint: "#FAF9F6",
    hairline_top: "rgba(255,255,255,0.76)",
  },
} as const;

export const EDITORIAL_PALETTES: Record<
  EditorialPaletteId,
  { id: EditorialPaletteId; name: string; dark: EditorialScheme; light: EditorialScheme }
> = {
  terracotta: {
    id: "terracotta",
    name: "Terracotta",
    dark: {
      foundation: "#171311",
      ambient_primary: "#633B2D",
      ambient_secondary: "#473029",
      active_ink: DARK_INK.active,
      ink_active: DARK_INK.active,
      ink_near: DARK_INK.near,
      ink_middle: DARK_INK.middle,
      ink_distant: DARK_INK.distant,
      accent_vivid: "#FFB58A",
      on_accent: "#171311",
      focus: "#FFB58A",
      surface: "#1B1513",
      elevated: "#1F1814",
      kawarp_seeds: {
        top_left: "#633B2D",
        top_right: "#473029",
        bottom_left: "#382722",
        bottom_right: "#171311",
      },
      dim_factor: 0.62,
      reading_luma_bound: 0.06,
    },
    light: {
      foundation: "#FBF7F2",
      ambient_primary: "#EED7C8",
      ambient_secondary: "#F3E7DE",
      active_ink: LIGHT_INK.active,
      ink_active: LIGHT_INK.active,
      ink_near: LIGHT_INK.near,
      ink_middle: LIGHT_INK.middle,
      ink_distant: LIGHT_INK.distant,
      accent_vivid: "#A14416",
      on_accent: "#FFF9F1",
      focus: "#A14416",
      surface: "#FAF5EF",
      elevated: "#F9F3ED",
      kawarp_seeds: {
        top_left: "#EED7C8",
        top_right: "#F3E7DE",
        bottom_left: "#F5ECE4",
        bottom_right: "#FBF7F2",
      },
      dim_factor: 0.58,
      reading_luma_bound: 0.7,
    },
  },
  atlantic: {
    id: "atlantic",
    name: "Atlantic",
    dark: {
      foundation: "#101619",
      ambient_primary: "#234B59",
      ambient_secondary: "#293A49",
      active_ink: DARK_INK.active,
      ink_active: DARK_INK.active,
      ink_near: DARK_INK.near,
      ink_middle: DARK_INK.middle,
      ink_distant: DARK_INK.distant,
      accent_vivid: "#91D5DE",
      on_accent: "#101619",
      focus: "#91D5DE",
      surface: "#11191C",
      elevated: "#131C20",
      kawarp_seeds: {
        top_left: "#234B59",
        top_right: "#293A49",
        bottom_left: "#212F3A",
        bottom_right: "#101619",
      },
      dim_factor: 0.62,
      reading_luma_bound: 0.06,
    },
    light: {
      foundation: "#F4F8F8",
      ambient_primary: "#CDE4E8",
      ambient_secondary: "#DFE8EF",
      active_ink: LIGHT_INK.active,
      ink_active: LIGHT_INK.active,
      ink_near: LIGHT_INK.near,
      ink_middle: LIGHT_INK.middle,
      ink_distant: LIGHT_INK.distant,
      accent_vivid: "#14606D",
      on_accent: "#FFF9F1",
      focus: "#14606D",
      surface: "#F2F7F7",
      elevated: "#EFF6F6",
      kawarp_seeds: {
        top_left: "#CDE4E8",
        top_right: "#DFE8EF",
        bottom_left: "#E5EDF2",
        bottom_right: "#F4F8F8",
      },
      dim_factor: 0.58,
      reading_luma_bound: 0.7,
    },
  },
  olive: {
    id: "olive",
    name: "Olive",
    dark: {
      foundation: "#141610",
      ambient_primary: "#414D32",
      ambient_secondary: "#3E402D",
      active_ink: DARK_INK.active,
      ink_active: DARK_INK.active,
      ink_near: DARK_INK.near,
      ink_middle: DARK_INK.middle,
      ink_distant: DARK_INK.distant,
      accent_vivid: "#C5DDA1",
      on_accent: "#141610",
      focus: "#C5DDA1",
      surface: "#161912",
      elevated: "#191C14",
      kawarp_seeds: {
        top_left: "#414D32",
        top_right: "#3E402D",
        bottom_left: "#313324",
        bottom_right: "#141610",
      },
      dim_factor: 0.62,
      reading_luma_bound: 0.06,
    },
    light: {
      foundation: "#F8F8F2",
      ambient_primary: "#DCE5CD",
      ambient_secondary: "#E9E7D8",
      active_ink: LIGHT_INK.active,
      ink_active: LIGHT_INK.active,
      ink_near: LIGHT_INK.near,
      ink_middle: LIGHT_INK.middle,
      ink_distant: LIGHT_INK.distant,
      accent_vivid: "#486027",
      on_accent: "#FFF9F1",
      focus: "#486027",
      surface: "#F6F7F0",
      elevated: "#F5F6EE",
      kawarp_seeds: {
        top_left: "#DCE5CD",
        top_right: "#E9E7D8",
        bottom_left: "#EDECE0",
        bottom_right: "#F8F8F2",
      },
      dim_factor: 0.58,
      reading_luma_bound: 0.7,
    },
  },
  garnet: {
    id: "garnet",
    name: "Garnet",
    dark: {
      foundation: "#191214",
      ambient_primary: "#633342",
      ambient_secondary: "#4B2B2C",
      active_ink: DARK_INK.active,
      ink_active: DARK_INK.active,
      ink_near: DARK_INK.near,
      ink_middle: DARK_INK.middle,
      ink_distant: DARK_INK.distant,
      accent_vivid: "#F5A6B5",
      on_accent: "#191214",
      focus: "#F5A6B5",
      surface: "#1D1417",
      elevated: "#211619",
      kawarp_seeds: {
        top_left: "#633342",
        top_right: "#4B2B2C",
        bottom_left: "#3B2325",
        bottom_right: "#191214",
      },
      dim_factor: 0.62,
      reading_luma_bound: 0.06,
    },
    light: {
      foundation: "#FBF5F5",
      ambient_primary: "#EED3D9",
      ambient_secondary: "#F1E2DD",
      active_ink: LIGHT_INK.active,
      ink_active: LIGHT_INK.active,
      ink_near: LIGHT_INK.near,
      ink_middle: LIGHT_INK.middle,
      ink_distant: LIGHT_INK.distant,
      accent_vivid: "#96334C",
      on_accent: "#FFF9F1",
      focus: "#96334C",
      surface: "#FAF3F3",
      elevated: "#FAF1F2",
      kawarp_seeds: {
        top_left: "#EED3D9",
        top_right: "#F1E2DD",
        bottom_left: "#F4E8E4",
        bottom_right: "#FBF5F5",
      },
      dim_factor: 0.58,
      reading_luma_bound: 0.7,
    },
  },
  cobalt: {
    id: "cobalt",
    name: "Cobalt",
    dark: {
      foundation: "#11141B",
      ambient_primary: "#30476A",
      ambient_secondary: "#30334E",
      active_ink: DARK_INK.active,
      ink_active: DARK_INK.active,
      ink_near: DARK_INK.near,
      ink_middle: DARK_INK.middle,
      ink_distant: DARK_INK.distant,
      accent_vivid: "#A7C8FF",
      on_accent: "#11141B",
      focus: "#A7C8FF",
      surface: "#13171F",
      elevated: "#151A24",
      kawarp_seeds: {
        top_left: "#30476A",
        top_right: "#30334E",
        bottom_left: "#26293E",
        bottom_right: "#11141B",
      },
      dim_factor: 0.62,
      reading_luma_bound: 0.06,
    },
    light: {
      foundation: "#F5F7FB",
      ambient_primary: "#D4E0F2",
      ambient_secondary: "#E3E3F0",
      active_ink: LIGHT_INK.active,
      ink_active: LIGHT_INK.active,
      ink_near: LIGHT_INK.near,
      ink_middle: LIGHT_INK.middle,
      ink_distant: LIGHT_INK.distant,
      accent_vivid: "#315B9A",
      on_accent: "#FFF9F1",
      focus: "#315B9A",
      surface: "#F3F6FA",
      elevated: "#F1F4FA",
      kawarp_seeds: {
        top_left: "#D4E0F2",
        top_right: "#E3E3F0",
        bottom_left: "#E8E9F3",
        bottom_right: "#F5F7FB",
      },
      dim_factor: 0.58,
      reading_luma_bound: 0.7,
    },
  },
  graphite: {
    id: "graphite",
    name: "Graphite",
    dark: {
      foundation: "#121315",
      ambient_primary: "#33363A",
      ambient_secondary: "#292A2D",
      active_ink: DARK_INK.active,
      ink_active: DARK_INK.active,
      ink_near: DARK_INK.near,
      ink_middle: DARK_INK.middle,
      ink_distant: DARK_INK.distant,
      accent_vivid: "#E0D9CE",
      on_accent: "#121315",
      focus: "#E0D9CE",
      surface: "#141517",
      elevated: "#161719",
      kawarp_seeds: {
        top_left: "#2E3A63",
        top_right: "#4A2B52",
        bottom_left: "#21374A",
        bottom_right: "#161822",
      },
      dim_factor: 0.62,
      reading_luma_bound: 0.06,
    },
    light: {
      foundation: "#F8F7F4",
      ambient_primary: "#E3E2DF",
      ambient_secondary: "#ECEAE6",
      active_ink: LIGHT_INK.active,
      ink_active: LIGHT_INK.active,
      ink_near: LIGHT_INK.near,
      ink_middle: LIGHT_INK.middle,
      ink_distant: LIGHT_INK.distant,
      accent_vivid: "#514D47",
      on_accent: "#FFF9F1",
      focus: "#514D47",
      surface: "#F7F6F3",
      elevated: "#F5F4F1",
      kawarp_seeds: {
        top_left: "#E3E2DF",
        top_right: "#ECEAE6",
        bottom_left: "#F0EEEA",
        bottom_right: "#F8F7F4",
      },
      dim_factor: 0.58,
      reading_luma_bound: 0.7,
    },
  },
};

// ---------------------------------------------------------------------------
// 4 Canonical + 6 Community Theme Definitions (verbatim from config/appearance/)
// ---------------------------------------------------------------------------

export const CANONICAL_THEMES: readonly ThemeDefinition[] = [
  {
    id: "studio",
    name: "Studio",
    author: "Preet",
    version: "1.0.0",
    description:
      "Warm graphite & parchment editorial shell with artwork-reactive Kawarp backdrop and frosted floating chrome.",
    downloads: 0,
    source: "builtin",
    isDefault: true,
    appearance: "system",
    hasDark: true,
    hasLight: true,
    defaultPaletteId: "graphite",
    artworkReactive: true,
    preset: {
      appearance: "system",
      browse: { bg_mode: "AccentGradient", mix: 0.18 },
      immersive: {
        bg_mode: "Kawarp",
        mix: 0.80,
        zoom: 1.42,
        warp: 0.105,
        sat: 1.12,
        blur_sigma: 0.0,
        pulse: 0.030,
        crossfade_ms: 820,
        dither: 0.70,
      },
      glass: { enabled: true, strength: 1.0, tint: 0.68 },
      palette_id: null,
    },
  },
  {
    id: "paper",
    name: "Paper",
    author: "Preet",
    version: "1.0.0",
    description:
      "Matte warm parchment reading surface with terracotta editorial accents and zero glass blur.",
    downloads: 0,
    source: "builtin",
    isDefault: false,
    appearance: "light",
    hasDark: true,
    hasLight: true,
    defaultPaletteId: "terracotta",
    artworkReactive: false,
    preset: {
      appearance: "light",
      browse: { bg_mode: "Solid", mix: 0.0 },
      immersive: {
        bg_mode: "CoverStatic",
        mix: 0.32,
        zoom: 1.0,
        warp: 0.0,
        sat: 0.78,
        blur_sigma: 7.0,
        pulse: 0.0,
        crossfade_ms: 820,
        dither: 0.0,
      },
      glass: { enabled: false, strength: 0.0, tint: 0.96 },
      palette_id: "terracotta",
    },
  },
  {
    id: "nocturne",
    name: "Nocturne",
    author: "Preet",
    version: "1.0.0",
    description:
      "Deep cobalt low-glare dark listening room with calm solid browsing and restrained ambient gradient.",
    downloads: 0,
    source: "builtin",
    isDefault: false,
    appearance: "dark",
    hasDark: true,
    hasLight: true,
    defaultPaletteId: "cobalt",
    artworkReactive: true,
    preset: {
      appearance: "dark",
      browse: { bg_mode: "Solid", mix: 0.0 },
      immersive: {
        bg_mode: "AccentGradient",
        mix: 0.38,
        zoom: 1.0,
        warp: 0.0,
        sat: 1.0,
        blur_sigma: 0.0,
        pulse: 0.0,
        crossfade_ms: 820,
        dither: 0.0,
      },
      glass: { enabled: true, strength: 0.60, tint: 0.81 },
      palette_id: "cobalt",
    },
  },
  {
    id: "sleeve",
    name: "Sleeve",
    author: "Preet",
    version: "1.0.0",
    description:
      "Garnet sleeve-led full-bleed cover framing with high-strength frost and artwork-first immersion.",
    downloads: 0,
    source: "builtin",
    isDefault: false,
    appearance: "system",
    hasDark: true,
    hasLight: true,
    defaultPaletteId: "garnet",
    artworkReactive: true,
    preset: {
      appearance: "system",
      browse: { bg_mode: "CoverStatic", mix: 0.12 },
      immersive: {
        bg_mode: "CoverFullbleed",
        mix: 0.66,
        zoom: 1.08,
        warp: 0.0,
        sat: 1.0,
        blur_sigma: 2.5,
        pulse: 0.0,
        crossfade_ms: 820,
        dither: 0.0,
      },
      glass: { enabled: true, strength: 0.90, tint: 0.73 },
      palette_id: "garnet",
    },
  },
];

export const COMMUNITY_THEMES: readonly ThemeDefinition[] = [
  {
    id: "blood",
    name: "Blood",
    author: "Preet / Blood",
    version: "1.0.0",
    description:
      "Signature theme inspired by the Blood programming language — obsidian, oxblood, and molten crimson in Dark; warm vellum and editorial burgundy in Light.",
    downloads: 0,
    source: "community",
    isDefault: false,
    appearance: "system",
    hasDark: true,
    hasLight: true,
    defaultPaletteId: "garnet",
    artworkReactive: true,
    preset: {
      appearance: "system",
      browse: { bg_mode: "AccentGradient", mix: 0.22 },
      immersive: {
        bg_mode: "Kawarp",
        mix: 0.82,
        zoom: 1.38,
        warp: 0.11,
        sat: 1.12,
        blur_sigma: 0.0,
        pulse: 0.025,
        crossfade_ms: 820,
        dither: 0.70,
      },
      glass: { enabled: true, strength: 0.88, tint: 0.70 },
      palette_id: null,
    },
    schemeOverride: {
      dark: {
        foundation: "#0E0A0B",
        ambient_primary: "#5E1D24",
        ambient_secondary: "#3D131A",
        active_ink: "#FFF8F8",
        ink_active: "#FFF8F8",
        ink_near: "#ECE1E2",
        ink_middle: "#D2C5C6",
        ink_distant: "#C0B1B3",
        accent_vivid: "#D9464E",
        on_accent: "#0E0A0B",
        focus: "#D9464E",
        surface: "#181113",
        elevated: "#23171B",
        kawarp_seeds: {
          top_left: "#5A1921",
          top_right: "#3B151D",
          bottom_left: "#2B1015",
          bottom_right: "#120C0E",
        },
        dim_factor: 0.62,
        reading_luma_bound: 0.06,
      },
      light: {
        foundation: "#FAF5F4",
        ambient_primary: "#E6C9CB",
        ambient_secondary: "#EEDBD9",
        active_ink: "#1D1416",
        ink_active: "#1D1416",
        ink_near: "#322427",
        ink_middle: "#4E3B3E",
        ink_distant: "#6A5357",
        accent_vivid: "#A6222B",
        on_accent: "#FAF5F4",
        focus: "#A6222B",
        surface: "#F3EAE8",
        elevated: "#FFFFFF",
        kawarp_seeds: {
          top_left: "#E9CBCE",
          top_right: "#F0DCDA",
          bottom_left: "#F4E8E6",
          bottom_right: "#FAF5F4",
        },
        dim_factor: 0.58,
        reading_luma_bound: 0.7,
      },
    },
  },
  {
    id: "dynamic-bg",
    name: "Dynamic BG",
    author: "ytm-community",
    version: "1.2.0",
    description:
      "Album-reactive Kawarp backdrop with restrained frosted glass across dark and light modes.",
    downloads: 18420,
    source: "community",
    isDefault: false,
    appearance: "system",
    hasDark: true,
    hasLight: true,
    defaultPaletteId: "cobalt",
    artworkReactive: true,
    preset: {
      appearance: "system",
      browse: { bg_mode: "AccentGradient", mix: 0.22 },
      immersive: {
        bg_mode: "Kawarp",
        mix: 0.84,
        zoom: 1.38,
        warp: 0.12,
        sat: 1.15,
        blur_sigma: 0.0,
        pulse: 0.025,
        crossfade_ms: 900,
        dither: 0.72,
      },
      glass: { enabled: true, strength: 0.85, tint: 0.66 },
      palette_id: "cobalt",
    },
  },
  {
    id: "grayspin",
    name: "Grayspin",
    author: "aeri-themes",
    version: "1.0.4",
    description:
      "Monochrome graphite shell inspired by spinning vinyl in low studio light.",
    downloads: 12950,
    source: "community",
    isDefault: false,
    appearance: "dark",
    hasDark: true,
    hasLight: false,
    defaultPaletteId: "graphite",
    artworkReactive: false,
    preset: {
      appearance: "dark",
      browse: { bg_mode: "Solid", mix: 0.0 },
      immersive: {
        bg_mode: "CoverStatic",
        mix: 0.45,
        zoom: 1.04,
        warp: 0.0,
        sat: 0.18,
        blur_sigma: 12.0,
        pulse: 0.0,
        crossfade_ms: 600,
        dither: 0.45,
      },
      glass: { enabled: true, strength: 0.55, tint: 0.84 },
      palette_id: "graphite",
    },
  },
  {
    id: "annie",
    name: "Annie",
    author: "aeri-themes",
    version: "2.1.0",
    description:
      "Warm garnet rose accents with crisp full-bleed cover framing and balanced frost.",
    downloads: 15310,
    source: "community",
    isDefault: false,
    appearance: "dark",
    hasDark: true,
    hasLight: true,
    defaultPaletteId: "garnet",
    artworkReactive: true,
    preset: {
      appearance: "dark",
      browse: { bg_mode: "CoverStatic", mix: 0.14 },
      immersive: {
        bg_mode: "CoverFullbleed",
        mix: 0.70,
        zoom: 1.12,
        warp: 0.04,
        sat: 1.08,
        blur_sigma: 4.0,
        pulse: 0.018,
        crossfade_ms: 750,
        dither: 0.55,
      },
      glass: { enabled: true, strength: 0.78, tint: 0.72 },
      palette_id: "garnet",
    },
  },
  {
    id: "frotia",
    name: "Frotia",
    author: "ytm-community",
    version: "1.4.2",
    description:
      "Crisp coastal daylight surface with airy atlantic accents and frosted chrome.",
    downloads: 9840,
    source: "community",
    isDefault: false,
    appearance: "light",
    hasDark: false,
    hasLight: true,
    defaultPaletteId: "atlantic",
    artworkReactive: false,
    preset: {
      appearance: "light",
      browse: { bg_mode: "AccentGradient", mix: 0.16 },
      immersive: {
        bg_mode: "AccentGradient",
        mix: 0.42,
        zoom: 1.0,
        warp: 0.0,
        sat: 0.92,
        blur_sigma: 8.0,
        pulse: 0.0,
        crossfade_ms: 650,
        dither: 0.35,
      },
      glass: { enabled: true, strength: 0.70, tint: 0.88 },
      palette_id: "atlantic",
    },
  },
  {
    id: "everforest-dark",
    name: "Everforest Dark",
    author: "sainnhe-port",
    version: "1.1.0",
    description:
      "Calm forest-olive palette tuned for late-night listening and solid ink contrast.",
    downloads: 14180,
    source: "community",
    isDefault: false,
    appearance: "dark",
    hasDark: true,
    hasLight: false,
    defaultPaletteId: "olive",
    artworkReactive: false,
    preset: {
      appearance: "dark",
      browse: { bg_mode: "Solid", mix: 0.0 },
      immersive: {
        bg_mode: "Kawarp",
        mix: 0.56,
        zoom: 1.24,
        warp: 0.075,
        sat: 0.88,
        blur_sigma: 2.0,
        pulse: 0.012,
        crossfade_ms: 800,
        dither: 0.60,
      },
      glass: { enabled: true, strength: 0.62, tint: 0.82 },
      palette_id: "olive",
    },
  },
  {
    id: "daylight-paper",
    name: "Daylight Paper",
    author: "preet-community",
    version: "1.0.0",
    description:
      "Warm parchment light theme with editorial terracotta accents and opaque reading surfaces.",
    downloads: 7630,
    source: "community",
    isDefault: false,
    appearance: "light",
    hasDark: false,
    hasLight: true,
    defaultPaletteId: "terracotta",
    artworkReactive: false,
    preset: {
      appearance: "light",
      browse: { bg_mode: "Solid", mix: 0.0 },
      immersive: {
        bg_mode: "CoverStatic",
        mix: 0.28,
        zoom: 1.0,
        warp: 0.0,
        sat: 0.80,
        blur_sigma: 6.0,
        pulse: 0.0,
        crossfade_ms: 500,
        dither: 0.25,
      },
      glass: { enabled: false, strength: 0.0, tint: 0.96 },
      palette_id: "terracotta",
    },
  },
];

export const ALL_THEMES: readonly ThemeDefinition[] = [
  ...CANONICAL_THEMES,
  ...COMMUNITY_THEMES,
];

export function findThemeById(id: ThemeId): ThemeDefinition {
  return ALL_THEMES.find((t) => t.id === id) ?? CANONICAL_THEMES[0];
}

// ---------------------------------------------------------------------------
// Glass Material Pyramid (exact values from config/appearance/tokens.json)
// ---------------------------------------------------------------------------

const GLASS_LAYER_SPECS: Record<
  GlassLayer,
  { darkAlpha: number; lightAlpha: number; opaqueDark: number; opaqueLight: number; blurDp: number; radiusDp: number }
> = {
  TopBar: { darkAlpha: 0.64, lightAlpha: 0.72, opaqueDark: 0.90, opaqueLight: 0.92, blurDp: 16, radiusDp: 0 },
  Sidebar: { darkAlpha: 0.72, lightAlpha: 0.80, opaqueDark: 0.92, opaqueLight: 0.94, blurDp: 18, radiusDp: 0 },
  Dock: { darkAlpha: 0.68, lightAlpha: 0.76, opaqueDark: 0.91, opaqueLight: 0.93, blurDp: 24, radiusDp: 22 },
  MiniPlayer: { darkAlpha: 0.74, lightAlpha: 0.82, opaqueDark: 0.93, opaqueLight: 0.95, blurDp: 20, radiusDp: 30 },
  Queue: { darkAlpha: 0.82, lightAlpha: 0.88, opaqueDark: 0.95, opaqueLight: 0.96, blurDp: 24, radiusDp: 20 },
  Popover: { darkAlpha: 0.84, lightAlpha: 0.90, opaqueDark: 0.96, opaqueLight: 0.97, blurDp: 20, radiusDp: 14 },
  Sheet: { darkAlpha: 0.88, lightAlpha: 0.92, opaqueDark: 0.97, opaqueLight: 0.98, blurDp: 24, radiusDp: 24 },
  // Virtual rows and album tiles MUST ALWAYS remain zero blur & opaque!
  VirtualRow: { darkAlpha: 1.0, lightAlpha: 1.0, opaqueDark: 1.0, opaqueLight: 1.0, blurDp: 0, radiusDp: 10 },
  AlbumTile: { darkAlpha: 1.0, lightAlpha: 1.0, opaqueDark: 1.0, opaqueLight: 1.0, blurDp: 0, radiusDp: 14 },
};

function hexToRgbTuple(hex: string): [number, number, number] {
  const clean = hex.replace("#", "").slice(0, 6);
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function withAlpha(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgbTuple(hex);
  const clamped = Math.max(0, Math.min(1, alpha));
  return `rgba(${r}, ${g}, ${b}, ${clamped.toFixed(2)})`;
}

export function resolveGlassMaterial(
  layer: GlassLayer,
  polarity: ResolvedPolarity,
  tokens: SemanticTokens,
  glassEnabled: boolean,
  opaqueFallback: boolean,
  glassStrength: number,
  glassTintOverride?: number,
): ResolvedGlassMaterial {
  const spec = GLASS_LAYER_SPECS[layer];
  if (layer === "VirtualRow" || layer === "AlbumTile") {
    return {
      layer,
      backgroundColor: tokens.surface,
      alpha: 1.0,
      blurDp: 0,
      frostActive: false,
      opaqueFallback: false,
      hairlineColor: tokens.border,
      hairlineWidthDp: 1,
      radiusDp: spec.radiusDp,
    };
  }

  const frostActive = glassEnabled && !opaqueFallback && glassStrength > 0;
  const rawBase = polarity === "dark" ? spec.darkAlpha : spec.lightAlpha;
  void glassTintOverride;
  const tintedBase = rawBase;

  if (frostActive) {
    const blurDp = spec.blurDp;
    return {
      layer,
      backgroundColor: withAlpha(tokens.glass_tint, tintedBase),
      alpha: Number(tintedBase.toFixed(2)),
      blurDp,
      frostActive: true,
      opaqueFallback: false,
      hairlineColor: tokens.hairline_top,
      hairlineWidthDp: 1,
      radiusDp: spec.radiusDp,
    };
  }

  const fallbackAlpha = Math.max(
    GLASS_FALLBACK_MIN_ALPHA,
    Math.min(
      GLASS_FALLBACK_MAX_ALPHA,
      polarity === "dark" ? spec.opaqueDark : spec.opaqueLight,
    ),
  );
  return {
    layer,
    backgroundColor: withAlpha(tokens.surface, fallbackAlpha),
    alpha: Number(fallbackAlpha.toFixed(2)),
    blurDp: 0,
    frostActive: false,
    opaqueFallback: true,
    hairlineColor: tokens.hairline_top,
    hairlineWidthDp: 1,
    radiusDp: spec.radiusDp,
  };
}

// ---------------------------------------------------------------------------
// WCAG Luminance & Contrast Verification
// ---------------------------------------------------------------------------

export function hexToRelativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgbTuple(hex);
  const linear = [r, g, b].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

export function wcagContrastRatio(hexA: string, hexB: string): number {
  const la = hexToRelativeLuminance(hexA);
  const lb = hexToRelativeLuminance(hexB);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

export function verifySolidInkContrast(tokens: SemanticTokens): {
  ok: boolean;
  active: number;
  near: number;
  middle: number;
  distant: number;
} {
  const bound = tokens.reading_luma_bound;
  const ratio = (hex: string) => {
    const l = hexToRelativeLuminance(hex);
    return (Math.max(l, bound) + 0.05) / (Math.min(l, bound) + 0.05);
  };
  const active = ratio(tokens.ink_active);
  const near = ratio(tokens.ink_near);
  const middle = ratio(tokens.ink_middle);
  const distant = ratio(tokens.ink_distant);
  return {
    ok: active >= 9.0 && near >= 7.0 && middle >= 5.5 && distant >= 4.5,
    active: Number(active.toFixed(2)),
    near: Number(near.toFixed(2)),
    middle: Number(middle.toFixed(2)),
    distant: Number(distant.toFixed(2)),
  };
}

// ---------------------------------------------------------------------------
// Complete Runtime Theme Resolution
// ---------------------------------------------------------------------------

export function resolvePolarity(
  appearanceMode: AppearanceMode,
  systemPolarity: ResolvedPolarity,
  theme: ThemeDefinition,
): ResolvedPolarity {
  if (appearanceMode === "dark") {
    return theme.hasDark ? "dark" : "light";
  }
  if (appearanceMode === "light") {
    return theme.hasLight ? "light" : "dark";
  }
  // System mode
  if (theme.hasDark && theme.hasLight) return systemPolarity;
  return theme.hasDark ? "dark" : "light";
}

export function resolveRenderTier(
  requestedTier: RenderTier,
  bgMode: BgMode,
  reducedMotion: boolean,
): RenderTier {
  if (bgMode === "Solid") return "TierE:SolidFoundation";
  if (bgMode === "AccentGradient") return "TierD:AnalyticalGradient";
  if (bgMode === "CoverStatic" || bgMode === "CoverFullbleed") {
    return requestedTier === "TierE:SolidFoundation" ||
      requestedTier === "TierD:AnalyticalGradient"
      ? requestedTier
      : "TierC:StaticArtwork";
  }
  if (reducedMotion && (requestedTier === "TierA:KawarpMesh" || requestedTier === "TierB:FieldTexture")) {
    return "TierC:StaticArtwork";
  }
  return requestedTier;
}

export interface ResolveThemeInput {
  themeId: ThemeId;
  appearanceMode: AppearanceMode;
  systemPolarity: ResolvedPolarity;
  customizer: ThemeCustomizer;
  artworkPaletteId: EditorialPaletteId | null;
  preferredRenderTier: RenderTier;
  opaqueFallback: boolean;
  reducedMotion: boolean;
}

export function resolveTheme(input: ResolveThemeInput): ResolvedTheme {
  const theme = findThemeById(input.themeId);
  const polarity = resolvePolarity(input.appearanceMode, input.systemPolarity, theme);

  // Base editorial palette comes from the theme/customizer; artwork palette overrides
  // ambient stops & accents on artwork-reactive themes while Paper stays matte.
  const basePaletteId: EditorialPaletteId =
    input.customizer.palette_id ?? theme.defaultPaletteId;
  const baseScheme =
    input.customizer.palette_id === null && theme.schemeOverride
      ? theme.schemeOverride[polarity]
      : EDITORIAL_PALETTES[basePaletteId][polarity];

  const reactivePaletteId: EditorialPaletteId =
    theme.artworkReactive && input.artworkPaletteId
      ? input.artworkPaletteId
      : basePaletteId;
  const reactiveScheme =
    theme.artworkReactive && input.artworkPaletteId
      ? EDITORIAL_PALETTES[input.artworkPaletteId][polarity]
      : baseScheme;

  const extras = SEMANTIC_EXTRAS[polarity];
  const cardColor = polarity === "dark" ? baseScheme.elevated : baseScheme.ambient_secondary;
  const popoverColor = polarity === "dark" ? extras.glass_tint : baseScheme.surface;

  const tokens: SemanticTokens = {
    foundation: baseScheme.foundation,
    surface: baseScheme.surface,
    elevated: baseScheme.elevated,
    card: cardColor,
    popover: popoverColor,
    border: extras.border,
    input: extras.input,
    accent_vivid: reactiveScheme.accent_vivid,
    on_accent: reactiveScheme.on_accent,
    focus: reactiveScheme.focus,
    active_ink: baseScheme.active_ink,
    ink_active: baseScheme.ink_active,
    ink_near: baseScheme.ink_near,
    ink_middle: baseScheme.ink_middle,
    ink_distant: baseScheme.ink_distant,
    destructive: extras.destructive,
    status_ok: extras.status_ok,
    status_warning: extras.status_warning,
    ambient_primary: reactiveScheme.ambient_primary,
    ambient_secondary: reactiveScheme.ambient_secondary,
    kawarp_seeds: reactiveScheme.kawarp_seeds,
    glass_tint: extras.glass_tint,
    hairline_top: extras.hairline_top,
    reading_luma_bound: baseScheme.reading_luma_bound,
  };

  const glassEnabled = input.customizer.glass.enabled && !input.opaqueFallback;
  const glassLayers: GlassLayer[] = [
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
  const glass = {} as Record<GlassLayer, ResolvedGlassMaterial>;
  for (const layer of glassLayers) {
    glass[layer] = resolveGlassMaterial(
      layer,
      polarity,
      tokens,
      glassEnabled,
      input.opaqueFallback,
      input.customizer.glass.strength,
      input.customizer.glass.tint,
    );
  }

  const renderTier = resolveRenderTier(
    input.preferredRenderTier,
    input.customizer.immersive.bg_mode,
    input.reducedMotion,
  );

  const browseBgMode = input.customizer.browse.bg_mode;
  const ambientBackdrop =
    browseBgMode === "Solid" || renderTier === "TierE:SolidFoundation"
      ? tokens.foundation
      : `linear-gradient(135deg, ${withAlpha(tokens.ambient_primary, Math.max(0.12, input.customizer.browse.mix))} 0%, ${tokens.foundation} 62%)`;

  const immersiveBackdrop =
    input.customizer.immersive.bg_mode === "Solid" ||
    renderTier === "TierE:SolidFoundation"
      ? tokens.foundation
      : `radial-gradient(circle at 20% 24%, ${tokens.kawarp_seeds.top_left} 0%, ${tokens.kawarp_seeds.top_right} 36%, ${tokens.kawarp_seeds.bottom_left} 68%, ${tokens.kawarp_seeds.bottom_right} 100%)`;

  return {
    theme,
    polarity,
    paletteId: reactivePaletteId,
    tokens,
    customizer: input.customizer,
    renderTier,
    opaqueFallback: input.opaqueFallback || !input.customizer.glass.enabled,
    reducedMotion: input.reducedMotion,
    glass,
    ambientBackdrop,
    immersiveBackdrop,
  };
}

export function clampCustomizer(c: ThemeCustomizer): ThemeCustomizer {
  const clamp = (v: number, min: number, max: number) =>
    Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : min;
  return {
    appearance: c.appearance,
    browse: {
      bg_mode: c.browse.bg_mode,
      mix: clamp(c.browse.mix, 0, 1),
    },
    immersive: {
      bg_mode: c.immersive.bg_mode,
      mix: clamp(c.immersive.mix, 0, 1),
      zoom: clamp(c.immersive.zoom, 1, 2),
      warp: clamp(c.immersive.warp, 0, 0.5),
      sat: clamp(c.immersive.sat, 0, 2),
      blur_sigma: clamp(c.immersive.blur_sigma, 0, 32),
      pulse: clamp(c.immersive.pulse, 0, LAYOUT.maxPulse),
      crossfade_ms: Math.round(clamp(c.immersive.crossfade_ms, 0, 2000)),
      dither: clamp(c.immersive.dither, 0, 1),
    },
    glass: {
      enabled: c.glass.enabled,
      strength: clamp(c.glass.strength, 0, 1),
      tint: clamp(c.glass.tint, 0, 1),
    },
    palette_id: c.palette_id,
  };
}

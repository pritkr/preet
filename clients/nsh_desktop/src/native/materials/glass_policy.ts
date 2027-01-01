/**
 * Pure cross-OS translucent glass material policy, theme resolver, and formatting helpers
 * extracted from `clients/nsh_desktop/NativeApp.tsx`.
 *
 * Keeps zero top-level `"nsh"` import so unit tests run directly under `bun test`.
 * Native hosts may call `configureGlassPlatform(() => platform)` once at startup,
 * or pass `os` / `version` directly.
 */

import { parseColorToRgba } from "../../kawarp_shader";
import {
  findThemeById,
  resolveGlassMaterial,
  resolveTheme,
  type AppearanceMode,
  type EditorialPaletteId,
  type GlassLayer,
  type ResolvedPolarity,
  type ResolvedTheme,
  type ThemeId,
} from "../../themes";

/** Scrolling-list layers where backdrop blur is strictly forbidden for 60fps scroll performance. */
export type NoBlurListLayer = "Row" | "Card" | "Item" | "VirtualRow" | "AlbumTile";

export const NO_BLUR_LIST_LAYERS: readonly NoBlurListLayer[] = [
  "Row",
  "Card",
  "Item",
  "VirtualRow",
  "AlbumTile",
];

/** Returns true for any scrolling-list layer where blur / glass effects are forbidden. */
export function isNoBlurListLayer(layer: string): layer is NoBlurListLayer {
  return (
    layer === "Row" ||
    layer === "Card" ||
    layer === "Item" ||
    layer === "VirtualRow" ||
    layer === "AlbumTile"
  );
}

/** Policy layers: every theme `GlassLayer`, `BottomNav`, and zero-blur list layers (`Row`/`Card`/`Item`). */
export type GlassPolicyLayer = GlassLayer | "BottomNav" | "Row" | "Card" | "Item";

export interface PlatformInfo {
  readonly os: string;
  readonly version: string;
}

export interface GlassPropsResult {
  ios?: { backdropMaterial: "ultraThin" | "thin" | "regular" };
  windows?: { backdrop: { material: "blur" } };
  style: Record<string, unknown>;
}

export const ARTWORK_PALETTES: readonly EditorialPaletteId[] = [
  "graphite",
  "terracotta",
  "atlantic",
  "olive",
  "garnet",
  "cobalt",
];

type PlatformProvider = () => PlatformInfo;

let configuredPlatformProvider: PlatformProvider | null = null;

/**
 * Optionally registers a lazy platform reader (for example `() => platform` from `"nsh"`).
 * Pass `null` to clear it.
 */
export function configureGlassPlatform(provider: PlatformProvider | null): void {
  configuredPlatformProvider = provider;
}

function resolveDefaultPlatform(): PlatformInfo {
  if (configuredPlatformProvider) {
    return configuredPlatformProvider();
  }
  const g = globalThis as {
    __PREET_PLATFORM__?: PlatformInfo;
    nsh?: { platform?: PlatformInfo };
  };
  if (g.__PREET_PLATFORM__) {
    return g.__PREET_PLATFORM__;
  }
  if (g.nsh?.platform) {
    return g.nsh.platform;
  }
  return { os: "web", version: "0" };
}

export function supportsNativeLiquidGlass(os?: string, version?: string): boolean {
  const defaults = os === undefined || version === undefined ? resolveDefaultPlatform() : null;
  const resolvedOs = os ?? defaults?.os ?? "web";
  const resolvedVersion = version ?? defaults?.version ?? "0";
  const major = Number.parseInt(resolvedVersion.split(".")[0] ?? "0", 10);
  if (!Number.isFinite(major)) return false;
  return (
    (resolvedOs === "macos" && major >= 26) ||
    (resolvedOs === "ios" && major >= 26) ||
    (resolvedOs === "android" && major >= 33)
  );
}

export function iosBackdropMaterialForLayer(
  layer: GlassPolicyLayer,
): "ultraThin" | "thin" | "regular" {
  switch (layer) {
    case "TopBar":
    case "Sidebar":
      return "thin";
    case "BottomNav":
    case "Dock":
    case "MiniPlayer":
    case "Queue":
    case "Sheet":
    case "Popover":
    default:
      return "regular";
  }
}

/**
 * Smoky dark glass / crisp frosted glass tint alphas anchored to `t.tokens.foundation`:
 * Keeps every glass card unmistakably translucent over Kawarp + artwork while preserving >=4.5:1 text contrast.
 */
export function nativeGlassTintAlphaForLayer(layer: GlassPolicyLayer, isDark: boolean): number {
  switch (layer) {
    case "TopBar":
    case "Sidebar":
      return isDark ? 0.18 : 0.15;
    case "BottomNav":
      // Slightly higher foundation opacity than Dock so stacked bottom chrome reads as one
      // cohesive hierarchy without double-seam mud.
      return isDark ? 0.30 : 0.28;
    case "Dock":
    case "MiniPlayer":
    case "Queue":
    case "Sheet":
    case "Popover":
    default:
      return isDark ? 0.26 : 0.24;
  }
}

export function fallbackGlassAlphaForLayer(layer: GlassPolicyLayer, isDark: boolean): number {
  switch (layer) {
    case "Sheet":
    case "Popover":
      return isDark ? 0.72 : 0.66;
    case "BottomNav":
      return isDark ? 0.48 : 0.40;
    case "Dock":
    case "MiniPlayer":
    case "Queue":
      return isDark ? 0.44 : 0.36;
    case "TopBar":
    case "Sidebar":
    default:
      return isDark ? 0.28 : 0.22;
  }
}

/**
 * Soft `ink_active` low-alpha hairline used for Aeri glass rims and subtle secondary
 * button borders so overlays never feel boxed-in by harsh opaque edges.
 */
export function glassHairlineColor(t: ResolvedTheme, alpha?: number): string {
  const isDark = t.polarity === "dark";
  const resolvedAlpha = alpha ?? (isDark ? 0.08 : 0.08);
  return parseColorToRgba(t.tokens.ink_active, resolvedAlpha);
}

/**
 * Cross-OS Aeri-style translucent frosted glass material pyramid backed directly by `t.glass[layer]`:
 * - Apple Liquid Glass (`glassEffect` / `glassTintColor`) is intentionally NEVER emitted so macOS
 *   does not render bright milky pills, bevels, rims, or glare over the album-art wash.
 * - Clean translucent foundation tint + subtle hairline border + `blur(24px) saturate(1.65)` fallback.
 * - `ios.backdropMaterial` (iOS <26 UIBlurEffect material) and `windows.backdrop` (Win 11 DWM blur)
 * - Matte themes (`paper`, `daylight-paper`), `opaqueFallback`, & `reducedMotion`: ZERO blur, NO backdrop, NO ios/windows, 0.95 matte surface
 */
export function glassProps(
  t: ResolvedTheme,
  layer: GlassPolicyLayer,
  radius: number,
  extra?: Record<string, unknown>,
  _platformOverride?: PlatformInfo,
): GlassPropsResult {
  const isDark = t.polarity === "dark";
  const forbidBlur = isNoBlurListLayer(layer);
  const mat =
    layer === "BottomNav"
      ? t.glass.Dock
      : forbidBlur
        ? t.glass.VirtualRow
        : t.glass[layer];
  // Scrolling list layers (Row/Card/Item/VirtualRow/AlbumTile) and reduced motion always
  // collapse to a zero-blur matte surface, even if the theme requests frost.
  const allowFrost = !forbidBlur && mat.frostActive && !t.reducedMotion;
  const fallbackAlpha = fallbackGlassAlphaForLayer(layer, isDark);
  const matteAlpha = 0.95;

  const sideBorderColor = allowFrost ? glassHairlineColor(t) : t.tokens.border;
  const shadowColor = isDark
    ? parseColorToRgba(t.tokens.foundation, 0.42)
    : parseColorToRgba(t.tokens.ink_active, 0.1);

  const isElevatedSurface =
    layer === "Dock" ||
    layer === "BottomNav" ||
    layer === "MiniPlayer" ||
    layer === "Queue" ||
    layer === "Sheet" ||
    layer === "Popover";

  const style: Record<string, unknown> = {
    backgroundColor: allowFrost
      ? parseColorToRgba(t.tokens.foundation, fallbackAlpha)
      : parseColorToRgba(t.tokens.surface, matteAlpha),
    borderWidth: 1,
    borderTopColor: t.tokens.hairline_top,
    borderRightColor: sideBorderColor,
    borderBottomColor: sideBorderColor,
    borderLeftColor: sideBorderColor,
    borderRadius: radius,
    borderCurve: "continuous",
    ...(allowFrost
      ? {
          backdropFilter: "blur(24px) saturate(1.65)",
        }
      : {}),
    boxShadow: isElevatedSurface
      ? `0px 14px 36px ${shadowColor}`
      : `0px 1px 0px ${sideBorderColor}`,
    ...extra,
  };

  // Unconditionally forbid Apple Liquid Glass pill rims/bevels/glare on every platform.
  delete style.glassEffect;
  delete style.glassTintColor;

  if (!allowFrost) {
    delete style.backdropFilter;
    return { style };
  }

  return {
    ios: { backdropMaterial: iosBackdropMaterialForLayer(layer) },
    windows: { backdrop: { material: "blur" } },
    style,
  };
}

export function formatTimeMs(ms: number): string {
  const safe = Number.isFinite(ms) && ms > 0 ? Math.floor(ms) : 0;
  const totalSec = Math.floor(safe / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs < 10 ? "0" : ""}${secs}`;
}

/**
 * Clamps every resolved glass layer to zero-blur matte under reduced motion, mirroring
 * the theme resolver's opaque fallback without mutating the user's opaque fallback flag.
 */
function collapseGlassForReducedMotion(theme: ResolvedTheme): ResolvedTheme {
  if (!theme.reducedMotion) return theme;
  const glass = { ...theme.glass };
  for (const layer of Object.keys(glass) as GlassLayer[]) {
    glass[layer] = resolveGlassMaterial(
      layer,
      theme.polarity,
      theme.tokens,
      false,
      true,
      theme.customizer.glass.strength,
      theme.customizer.glass.tint,
    );
  }
  return { ...theme, glass };
}

export function buildResolvedTheme(
  themeId: ThemeId,
  appearanceMode: AppearanceMode,
  artworkPaletteId: EditorialPaletteId | null,
  opaqueFallback: boolean,
  reducedMotion: boolean,
): ResolvedTheme {
  const def = findThemeById(themeId);
  const resolved = resolveTheme({
    themeId,
    appearanceMode,
    systemPolarity: "dark",
    customizer: {
      ...def.preset,
      appearance: appearanceMode,
      palette_id: def.preset.palette_id,
    },
    artworkPaletteId,
    preferredRenderTier: "TierA:KawarpMesh",
    opaqueFallback,
    reducedMotion,
  });
  return collapseGlassForReducedMotion(resolved);
}

/**
 * Downgrade-cap only (per the architecture rule): native Liquid Glass is allowed
 * ONLY when the user has enabled frosted glass, has not requested reduced motion or
 * the opaque fallback, and the OS/version supports native Liquid Glass. This helper
 * never forces native backdrop materials on unsupported OSes/versions.
 */
export function resolveFrostedGlassAllowed(
  frostedGlassEnabled: boolean,
  reducedMotion: boolean,
  opaqueFallback: boolean,
  os?: string,
  version?: string,
): boolean {
  return (
    isFrostedGlassPreferenceApplied(frostedGlassEnabled, reducedMotion, opaqueFallback) &&
    supportsNativeLiquidGlass(os, version)
  );
}

/**
 * Effective frosted-glass preference passed into `buildResolvedTheme` / `resolveTheme`
 * regardless of OS tier, so users on older OSes can still toggle frosted fallback blur off.
 */
export function isFrostedGlassPreferenceApplied(
  frostedGlassEnabled: boolean,
  reducedMotion: boolean,
  opaqueFallback: boolean,
): boolean {
  return frostedGlassEnabled && !reducedMotion && !opaqueFallback;
}

export interface ThemePreviewSwatch {
  readonly foundation: string;
  readonly surface: string;
  readonly elevated: string;
  readonly accent: string;
  readonly ink: string;
  readonly ambientPrimary: string;
  readonly ambientSecondary: string;
  readonly isMatte: boolean;
}

/**
 * Semantic preview tokens for theme gallery cards, resolved through `resolveTheme`
 * so JSX components never need raw hex literals.
 */
export function getThemePreviewSwatch(
  themeId: ThemeId,
  polarity: ResolvedPolarity = "dark",
): ThemePreviewSwatch {
  const def = findThemeById(themeId);
  const appearanceMode: AppearanceMode = def.hasDark && def.hasLight
    ? polarity
    : def.hasDark
      ? "dark"
      : "light";
  const resolved = buildResolvedTheme(themeId, appearanceMode, null, false, false);
  return {
    foundation: resolved.tokens.foundation,
    surface: resolved.tokens.surface,
    elevated: resolved.tokens.elevated,
    accent: resolved.tokens.accent_vivid,
    ink: resolved.tokens.ink_active,
    ambientPrimary: resolved.tokens.ambient_primary,
    ambientSecondary: resolved.tokens.ambient_secondary,
    isMatte: !resolved.glass.Dock.frostActive,
  };
}

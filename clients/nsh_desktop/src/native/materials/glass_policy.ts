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
  resolveTheme,
  type AppearanceMode,
  type EditorialPaletteId,
  type GlassLayer,
  type ResolvedTheme,
  type ThemeId,
} from "../../themes";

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
  layer: GlassLayer,
): "ultraThin" | "thin" | "regular" {
  switch (layer) {
    case "TopBar":
    case "Sidebar":
      return "thin";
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
export function nativeGlassTintAlphaForLayer(layer: GlassLayer, isDark: boolean): number {
  switch (layer) {
    case "TopBar":
    case "Sidebar":
      return isDark ? 0.32 : 0.28;
    case "Dock":
    case "MiniPlayer":
    case "Queue":
    case "Sheet":
    case "Popover":
    default:
      return isDark ? 0.40 : 0.34;
  }
}

export function fallbackGlassAlphaForLayer(layer: GlassLayer, isDark: boolean): number {
  switch (layer) {
    case "Sheet":
    case "Popover":
      return isDark ? 0.62 : 0.56;
    default:
      return isDark ? 0.54 : 0.48;
  }
}

/**
 * Cross-OS translucent frosted glass material pyramid backed directly by `t.glass[layer]`:
 * - Native Liquid Glass (`macos >= 26`, `ios >= 26`, `android >= 33`): `glassEffect: "clear"` + foundation tint + `blur(28px) saturate(1.75)`
 * - Other OSes (Windows, Linux, macOS <26, iOS <26, Android <13, Web): `blur(24px) saturate(1.65)` + smoky foundation translucent fallback
 * - `ios.backdropMaterial` (iOS <26 UIBlurEffect material) and `windows.backdrop` (Win 11 DWM blur)
 * - Matte themes (`paper`, `daylight-paper`) & `opaqueFallback`: ZERO blur, NO backdrop, NO ios/windows, 0.95 matte surface
 */
export function glassProps(
  t: ResolvedTheme,
  layer: GlassLayer,
  radius: number,
  extra?: Record<string, unknown>,
  platformOverride?: PlatformInfo,
): GlassPropsResult {
  const isDark = t.polarity === "dark";
  const mat = t.glass[layer];
  const allowFrost = mat.frostActive;
  const nativeGlass = supportsNativeLiquidGlass(
    platformOverride?.os,
    platformOverride?.version,
  );
  const tintAlpha = nativeGlassTintAlphaForLayer(layer, isDark);
  const fallbackAlpha = fallbackGlassAlphaForLayer(layer, isDark);
  const matteAlpha = 0.95;

  const shadowColor = isDark
    ? parseColorToRgba(t.tokens.foundation, 0.48)
    : parseColorToRgba(t.tokens.ink_active, 0.12);

  const style: Record<string, unknown> = {
    backgroundColor: allowFrost
      ? nativeGlass
        ? "transparent"
        : parseColorToRgba(t.tokens.foundation, fallbackAlpha)
      : parseColorToRgba(t.tokens.surface, matteAlpha),
    borderWidth: 1,
    borderTopColor: t.tokens.hairline_top,
    borderRightColor: t.tokens.border,
    borderBottomColor: t.tokens.border,
    borderLeftColor: t.tokens.border,
    borderRadius: radius,
    borderCurve: "continuous",
    ...(allowFrost
      ? nativeGlass
        ? {
            backdropFilter: "blur(28px) saturate(1.75)",
            glassEffect: "clear",
            glassTintColor: parseColorToRgba(t.tokens.foundation, tintAlpha),
          }
        : {
            backdropFilter: "blur(24px) saturate(1.65)",
          }
      : {}),
    boxShadow:
      layer === "Dock" || layer === "Queue" || layer === "Sheet" || layer === "Popover"
        ? `0px 14px 36px ${shadowColor}`
        : `0px 1px 0px ${t.tokens.border}`,
    ...extra,
  };

  if (!allowFrost) {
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

export function buildResolvedTheme(
  themeId: ThemeId,
  appearanceMode: AppearanceMode,
  artworkPaletteId: EditorialPaletteId | null,
  opaqueFallback: boolean,
  reducedMotion: boolean,
): ResolvedTheme {
  const def = findThemeById(themeId);
  return resolveTheme({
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
}

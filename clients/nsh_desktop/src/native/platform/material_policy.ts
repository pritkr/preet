/**
 * Cross-platform material policy: per-OS material profiles and a strictly
 * monotonic downgrade cap over frosted glass, native Liquid Glass, backdrop
 * blur and dynamic background modes.
 *
 * Pure module: zero top-level "nsh" imports so tests run directly under bun test.
 */

import {
  glassProps,
  resolveFrostedGlassAllowed,
  supportsNativeLiquidGlass,
  type GlassPropsResult,
} from "../materials/glass_policy";
import type {
  DynamicBackgroundMode,
  GlassMaterialTier,
} from "../materials/dynamic_background_model";
import type { GlassLayer, ResolvedTheme } from "../../themes";
import { isWindows11 } from "./platform_provider";
import type { TargetOs } from "./platform_types";

export interface OsMaterialProfile {
  readonly nativeLiquidGlass: boolean;
  readonly maxGlassTier: GlassMaterialTier;
  readonly backdropBlur: boolean;
  readonly iosBackdrop: boolean;
  readonly windowsBackdrop: boolean;
  readonly defaultBgMode: DynamicBackgroundMode;
}

export interface MaterialPolicyInput {
  readonly os: TargetOs;
  readonly version: string;
  readonly frostedGlassEnabled: boolean;
  readonly reducedMotion: boolean;
  readonly reducedTransparency: boolean;
  readonly opaqueFallback: boolean;
  readonly themeAllowsFrost: boolean;
  readonly requestedBgMode: DynamicBackgroundMode;
  readonly isListItem?: boolean;
}

export interface ResolvedMaterialPolicy {
  readonly glassTier: GlassMaterialTier;
  readonly nativeLiquidGlass: boolean;
  readonly allowBackdropBlur: boolean;
  readonly dynamicBgMode: DynamicBackgroundMode;
  readonly animateBackground: boolean;
}

const LINUX_PROFILE: OsMaterialProfile = {
  nativeLiquidGlass: false,
  maxGlassTier: "subtle",
  backdropBlur: false,
  iosBackdrop: false,
  windowsBackdrop: false,
  defaultBgMode: "gradient",
};

const WEB_PROFILE: OsMaterialProfile = {
  nativeLiquidGlass: false,
  maxGlassTier: "frosted",
  backdropBlur: true,
  iosBackdrop: false,
  windowsBackdrop: false,
  defaultBgMode: "gradient",
};

/** Resolves the OS/version material ceiling. Never upgrades beyond the platform capability. */
export function resolveOsMaterialProfile(
  os: TargetOs,
  version: string,
): OsMaterialProfile {
  const liquid = supportsNativeLiquidGlass(os, version);
  switch (os) {
    case "macos":
      return {
        nativeLiquidGlass: liquid,
        maxGlassTier: liquid ? "liquid" : "frosted",
        backdropBlur: true,
        iosBackdrop: false,
        windowsBackdrop: false,
        defaultBgMode: "shader",
      };
    case "ios":
      return {
        nativeLiquidGlass: liquid,
        maxGlassTier: liquid ? "liquid" : "frosted",
        backdropBlur: true,
        iosBackdrop: true,
        windowsBackdrop: false,
        defaultBgMode: "shader",
      };
    case "android":
      return {
        nativeLiquidGlass: liquid,
        maxGlassTier: liquid ? "liquid" : "subtle",
        backdropBlur: liquid,
        iosBackdrop: false,
        windowsBackdrop: false,
        defaultBgMode: liquid ? "shader" : "gradient",
      };
    case "windows": {
      const win11 = isWindows11(os, version);
      return {
        nativeLiquidGlass: false,
        maxGlassTier: win11 ? "frosted" : "subtle",
        backdropBlur: win11,
        iosBackdrop: false,
        windowsBackdrop: win11,
        defaultBgMode: win11 ? "shader" : "gradient",
      };
    }
    case "linux":
      return LINUX_PROFILE;
    case "web":
      return WEB_PROFILE;
  }
}

const GLASS_TIER_RANK: Readonly<Record<GlassMaterialTier, number>> = {
  matte: 0,
  subtle: 1,
  frosted: 2,
  liquid: 3,
};

const BG_MODE_RANK: Readonly<Record<DynamicBackgroundMode, number>> = {
  solid: 0,
  gradient: 1,
  shader: 2,
};

function capGlassTier(
  tier: GlassMaterialTier,
  max: GlassMaterialTier,
): GlassMaterialTier {
  return GLASS_TIER_RANK[tier] <= GLASS_TIER_RANK[max] ? tier : max;
}

function capBgMode(
  mode: DynamicBackgroundMode,
  max: DynamicBackgroundMode,
): DynamicBackgroundMode {
  return BG_MODE_RANK[mode] <= BG_MODE_RANK[max] ? mode : max;
}

const MATTE_POLICY: ResolvedMaterialPolicy = {
  glassTier: "matte",
  nativeLiquidGlass: false,
  allowBackdropBlur: false,
  dynamicBgMode: "solid",
  animateBackground: false,
};

/**
 * Applies the monotonic downgrade cap: list rows and opacity/accessibility
 * preferences force a flat matte surface; reduced motion lowers the dynamic
 * background and disables native Liquid Glass; the OS profile sets the ceiling.
 */
export function resolveMaterialPolicy(
  input: MaterialPolicyInput,
): ResolvedMaterialPolicy {
  if (input.isListItem === true) return MATTE_POLICY;
  if (!input.themeAllowsFrost || input.opaqueFallback || input.reducedTransparency) {
    return MATTE_POLICY;
  }

  const profile = resolveOsMaterialProfile(input.os, input.version);
  const reducedMotion = input.reducedMotion;

  const nativeGlass =
    input.frostedGlassEnabled &&
    profile.nativeLiquidGlass &&
    resolveFrostedGlassAllowed(
      input.frostedGlassEnabled,
      input.reducedMotion,
      input.opaqueFallback,
      input.os,
      input.version,
    );

  let glassTier: GlassMaterialTier = !input.frostedGlassEnabled
    ? "matte"
    : nativeGlass
      ? "liquid"
      : "frosted";
  let allowBackdropBlur = input.frostedGlassEnabled && profile.backdropBlur;
  let dynamicBgMode = input.requestedBgMode;
  let animateBackground = !reducedMotion;

  if (reducedMotion) {
    dynamicBgMode = capBgMode(dynamicBgMode, "gradient");
  }

  glassTier = capGlassTier(glassTier, profile.maxGlassTier);
  allowBackdropBlur = allowBackdropBlur && profile.backdropBlur;
  dynamicBgMode = capBgMode(dynamicBgMode, profile.defaultBgMode);

  return {
    glassTier,
    nativeLiquidGlass: nativeGlass && glassTier === "liquid",
    allowBackdropBlur,
    dynamicBgMode,
    animateBackground,
  };
}

/**
 * Builds glass surface props through `glassProps` and strips backdrop material
 * keys the resolved policy forbids (no blur, no native liquid glass, or a
 * platform that has no iOS/Windows backdrop).
 */
export function resolveGlassLayerProps(
  theme: ResolvedTheme,
  layer: GlassLayer,
  radius: number,
  policy: ResolvedMaterialPolicy,
  extra?: Record<string, unknown>,
  platform?: { readonly os: TargetOs; readonly version: string },
): GlassPropsResult {
  const base = glassProps(theme, layer, radius, extra, platform);
  const style: Record<string, unknown> = { ...base.style };
  const result: GlassPropsResult = { ...base, style };

  if (!policy.allowBackdropBlur) {
    delete style.backdropFilter;
    delete style.glassEffect;
    delete style.glassTintColor;
    delete result.ios;
    delete result.windows;
    return result;
  }

  if (platform !== undefined) {
    const profile = resolveOsMaterialProfile(platform.os, platform.version);
    if (!profile.iosBackdrop) delete result.ios;
    if (!profile.windowsBackdrop) delete result.windows;
  }

  if (!policy.nativeLiquidGlass) {
    delete style.glassEffect;
    delete style.glassTintColor;
  }

  return result;
}

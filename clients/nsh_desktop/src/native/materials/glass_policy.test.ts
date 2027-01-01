import { afterEach, describe, expect, test } from "bun:test";
import { parseColorToRgba } from "../../kawarp_shader";
import type { KawarpSeeds } from "../../themes";
import {
  GLASS_MATERIAL_TOKENS,
  blendKawarpSeeds,
  lerpSeedTransition,
  resolveDynamicBackground,
  resolveGlassMaterialToken,
} from "./dynamic_background_model";
import type { GlassPolicyLayer } from "./glass_policy";
import {
  ARTWORK_PALETTES,
  NO_BLUR_LIST_LAYERS,
  buildResolvedTheme,
  configureGlassPlatform,
  fallbackGlassAlphaForLayer,
  formatTimeMs,
  getThemePreviewSwatch,
  glassHairlineColor,
  glassProps,
  iosBackdropMaterialForLayer,
  isFrostedGlassPreferenceApplied,
  isNoBlurListLayer,
  nativeGlassTintAlphaForLayer,
  resolveFrostedGlassAllowed,
  supportsNativeLiquidGlass,
} from "./glass_policy";

const ALL_LAYERS: readonly GlassPolicyLayer[] = [
  "TopBar",
  "Sidebar",
  "Dock",
  "BottomNav",
  "MiniPlayer",
  "Queue",
  "Sheet",
  "Popover",
];

afterEach(() => {
  configureGlassPlatform(null);
});

describe("ARTWORK_PALETTES", () => {
  test("contains the six canonical editorial palettes", () => {
    expect(ARTWORK_PALETTES).toEqual([
      "graphite",
      "terracotta",
      "atlantic",
      "olive",
      "garnet",
      "cobalt",
    ]);
  });
});

describe("supportsNativeLiquidGlass", () => {
  test("detects native Liquid Glass thresholds across OSes", () => {
    expect(supportsNativeLiquidGlass("macos", "25.4")).toBe(false);
    expect(supportsNativeLiquidGlass("macos", "26.0")).toBe(true);
    expect(supportsNativeLiquidGlass("macos", "27.1")).toBe(true);

    expect(supportsNativeLiquidGlass("ios", "25.9")).toBe(false);
    expect(supportsNativeLiquidGlass("ios", "26.0")).toBe(true);

    expect(supportsNativeLiquidGlass("android", "32")).toBe(false);
    expect(supportsNativeLiquidGlass("android", "33")).toBe(true);

    expect(supportsNativeLiquidGlass("windows", "11.0")).toBe(false);
    expect(supportsNativeLiquidGlass("linux", "6.8")).toBe(false);
    expect(supportsNativeLiquidGlass("web", "1.0")).toBe(false);
  });

  test("handles malformed version strings gracefully", () => {
    expect(supportsNativeLiquidGlass("macos", "invalid")).toBe(false);
    expect(supportsNativeLiquidGlass("ios", "")).toBe(false);
  });

  test("parses multi-segment versions by leading major and rejects v-prefixed or non-numeric strings", () => {
    expect(supportsNativeLiquidGlass("macos", "26.0.1")).toBe(true);
    expect(supportsNativeLiquidGlass("macos", "26")).toBe(true);
    expect(supportsNativeLiquidGlass("ios", "26.0.0")).toBe(true);
    expect(supportsNativeLiquidGlass("android", "33.0.0")).toBe(true);
    expect(supportsNativeLiquidGlass("macos", "25.9.9")).toBe(false);
    expect(supportsNativeLiquidGlass("macos", "beta")).toBe(false);
    expect(supportsNativeLiquidGlass("macos", "v26.0")).toBe(false);
    expect(supportsNativeLiquidGlass("macos", "-26")).toBe(false);
    // OS names are matched case-sensitively.
    expect(supportsNativeLiquidGlass("macOS", "26.0")).toBe(false);
  });

  test("uses configured lazy platform provider when args are omitted", () => {
    expect(supportsNativeLiquidGlass()).toBe(false);
    configureGlassPlatform(() => ({ os: "macos", version: "26.2" }));
    expect(supportsNativeLiquidGlass()).toBe(true);
    configureGlassPlatform(() => ({ os: "windows", version: "11" }));
    expect(supportsNativeLiquidGlass()).toBe(false);
  });
});

describe("backdrop and tint alpha helpers", () => {
  test("maps ios backdrop material by layer", () => {
    expect(iosBackdropMaterialForLayer("TopBar")).toBe("thin");
    expect(iosBackdropMaterialForLayer("Sidebar")).toBe("thin");
    expect(iosBackdropMaterialForLayer("Dock")).toBe("regular");
    expect(iosBackdropMaterialForLayer("MiniPlayer")).toBe("regular");
    expect(iosBackdropMaterialForLayer("Queue")).toBe("regular");
    expect(iosBackdropMaterialForLayer("Sheet")).toBe("regular");
    expect(iosBackdropMaterialForLayer("Popover")).toBe("regular");
  });

  test("keeps dark and light native tint alphas within safe contrast bounds", () => {
    for (const layer of ALL_LAYERS) {
      const darkAlpha = nativeGlassTintAlphaForLayer(layer, true);
      const lightAlpha = nativeGlassTintAlphaForLayer(layer, false);
      expect(darkAlpha).toBeGreaterThanOrEqual(0.15);
      expect(darkAlpha).toBeLessThanOrEqual(0.5);
      expect(lightAlpha).toBeGreaterThanOrEqual(0.12);
      expect(lightAlpha).toBeLessThanOrEqual(0.5);
      expect(darkAlpha).toBeGreaterThan(lightAlpha);
    }
  });

  test("keeps fallback glass alphas elevated for sheets/popovers", () => {
    for (const layer of ALL_LAYERS) {
      const darkAlpha = fallbackGlassAlphaForLayer(layer, true);
      const lightAlpha = fallbackGlassAlphaForLayer(layer, false);
      expect(darkAlpha).toBeGreaterThan(lightAlpha);
      expect(darkAlpha).toBeGreaterThanOrEqual(0.25);
      expect(darkAlpha).toBeLessThanOrEqual(0.75);
      expect(lightAlpha).toBeGreaterThanOrEqual(0.22);
      expect(lightAlpha).toBeLessThanOrEqual(0.7);
    }
    expect(fallbackGlassAlphaForLayer("Sheet", true)).toBeGreaterThan(
      fallbackGlassAlphaForLayer("TopBar", true),
    );
    expect(fallbackGlassAlphaForLayer("Popover", false)).toBeGreaterThan(
      fallbackGlassAlphaForLayer("Sidebar", false),
    );
  });

  test("BottomNav ios backdrop material is regular", () => {
    expect(iosBackdropMaterialForLayer("BottomNav")).toBe("regular");
  });

  test("BottomNav tint and fallback alphas sit slightly above Dock for dark and light", () => {
    expect(nativeGlassTintAlphaForLayer("BottomNav", true)).toBeGreaterThan(
      nativeGlassTintAlphaForLayer("Dock", true),
    );
    expect(nativeGlassTintAlphaForLayer("BottomNav", false)).toBeGreaterThan(
      nativeGlassTintAlphaForLayer("Dock", false),
    );
    expect(fallbackGlassAlphaForLayer("BottomNav", true)).toBeGreaterThan(
      fallbackGlassAlphaForLayer("Dock", true),
    );
    expect(fallbackGlassAlphaForLayer("BottomNav", false)).toBeGreaterThan(
      fallbackGlassAlphaForLayer("Dock", false),
    );
  });
});

describe("glassProps", () => {
  test("matte paper theme guarantees zero blur, zero glassEffect, zero platform backdrops, and 0.95 alpha", () => {
    const paper = buildResolvedTheme("paper", "light", null, false, false);
    for (const layer of ALL_LAYERS) {
      const props = glassProps(paper, layer, 12, undefined, { os: "macos", version: "26.0" });
      expect(props.ios).toBeUndefined();
      expect(props.windows).toBeUndefined();
      expect(props.style.backdropFilter).toBeUndefined();
      expect(props.style.glassEffect).toBeUndefined();
      expect(props.style.glassTintColor).toBeUndefined();
      expect(props.style.backgroundColor).toBe(parseColorToRgba(paper.tokens.surface, 0.95));
    }
  });

  test("opaqueFallback forces zero blur, zero glassEffect, zero platform backdrops, and 0.95 alpha even on studio", () => {
    const studioOpaque = buildResolvedTheme("studio", "dark", null, true, false);
    for (const layer of ALL_LAYERS) {
      const props = glassProps(studioOpaque, layer, 16, undefined, { os: "macos", version: "26.0" });
      expect(props.ios).toBeUndefined();
      expect(props.windows).toBeUndefined();
      expect(props.style.backdropFilter).toBeUndefined();
      expect(props.style.glassEffect).toBeUndefined();
      expect(props.style.glassTintColor).toBeUndefined();
      expect(props.style.backgroundColor).toBe(parseColorToRgba(studioOpaque.tokens.surface, 0.95));
    }
  });

  test("disables native Apple Liquid Glass (glassEffect) and emits Aeri translucent tint on macOS 26+", () => {
    const studio = buildResolvedTheme("studio", "dark", null, false, false);
    const props = glassProps(studio, "Dock", 20, { padding: 8 }, { os: "macos", version: "26.0" });
    expect(props.ios).toEqual({ backdropMaterial: "regular" });
    expect(props.windows).toEqual({ backdrop: { material: "blur" } });
    expect(props.style.backgroundColor).toBe(parseColorToRgba(studio.tokens.foundation, 0.44));
    expect(props.style.backdropFilter).toBe("blur(24px) saturate(1.65)");
    expect(props.style.glassEffect).toBeUndefined();
    expect(props.style.glassTintColor).toBeUndefined();
    expect(props.style.borderRadius).toBe(20);
    expect(props.style.padding).toBe(8);
  });

  test("BottomNav respects matte paper and opaqueFallback (zero blur, no backdrop, 0.95 matte surface)", () => {
    const paper = buildResolvedTheme("paper", "light", null, false, false);
    const paperProps = glassProps(paper, "BottomNav", 20, undefined, { os: "macos", version: "26.0" });
    expect(paperProps.ios).toBeUndefined();
    expect(paperProps.windows).toBeUndefined();
    expect(paperProps.style.backdropFilter).toBeUndefined();
    expect(paperProps.style.glassEffect).toBeUndefined();
    expect(paperProps.style.glassTintColor).toBeUndefined();
    expect(paperProps.style.backgroundColor).toBe(parseColorToRgba(paper.tokens.surface, 0.95));

    const opaque = buildResolvedTheme("studio", "dark", null, true, false);
    const opaqueProps = glassProps(opaque, "BottomNav", 20, undefined, { os: "macos", version: "26.0" });
    expect(opaqueProps.ios).toBeUndefined();
    expect(opaqueProps.windows).toBeUndefined();
    expect(opaqueProps.style.backdropFilter).toBeUndefined();
    expect(opaqueProps.style.glassEffect).toBeUndefined();
    expect(opaqueProps.style.glassTintColor).toBeUndefined();
    expect(opaqueProps.style.backgroundColor).toBe(parseColorToRgba(opaque.tokens.surface, 0.95));
  });

  test("BottomNav disables native Apple Liquid Glass on macOS 26+ and emits Aeri translucent bar with elevated shadow", () => {
    const studio = buildResolvedTheme("studio", "dark", null, false, false);
    const props = glassProps(studio, "BottomNav", 24, undefined, { os: "macos", version: "26.0" });
    expect(props.ios).toEqual({ backdropMaterial: "regular" });
    expect(props.windows).toEqual({ backdrop: { material: "blur" } });
    expect(props.style.backgroundColor).toBe(parseColorToRgba(studio.tokens.foundation, 0.48));
    expect(props.style.backdropFilter).toBe("blur(24px) saturate(1.65)");
    expect(props.style.glassEffect).toBeUndefined();
    expect(props.style.glassTintColor).toBeUndefined();
    expect(props.style.borderWidth).toBe(1);
    expect(props.style.borderTopColor).toBe(studio.tokens.hairline_top);
    expect(props.style.borderRadius).toBe(24);
    expect(typeof props.style.boxShadow).toBe("string");
    expect(props.style.boxShadow as string).toContain("0px 14px 36px");
  });

  test("fallback blur emits smoky translucent background and no glassEffect on older OSes", () => {
    const studio = buildResolvedTheme("studio", "dark", null, false, false);
    const props = glassProps(studio, "TopBar", 12, undefined, { os: "macos", version: "25.0" });
    expect(props.ios).toEqual({ backdropMaterial: "thin" });
    expect(props.windows).toEqual({ backdrop: { material: "blur" } });
    expect(props.style.backgroundColor).toBe(parseColorToRgba(studio.tokens.foundation, 0.28));
    expect(props.style.backdropFilter).toBe("blur(24px) saturate(1.65)");
    expect(props.style.glassEffect).toBeUndefined();
    expect(props.style.glassTintColor).toBeUndefined();
  });

  test("matte and opaqueFallback stay blur-free on older macOS, Android 33, and the default web platform", () => {
    const paper = buildResolvedTheme("paper", "light", null, false, false);
    const opaque = buildResolvedTheme("studio", "dark", null, true, false);
    const overrides = [
      { os: "macos", version: "25.4" },
      { os: "android", version: "34" },
      { os: "ios", version: "26.0" },
      undefined,
    ];
    for (const theme of [paper, opaque]) {
      for (const override of overrides) {
        const props = glassProps(theme, "Dock", 20, undefined, override);
        expect(props.ios).toBeUndefined();
        expect(props.windows).toBeUndefined();
        expect(props.style.backdropFilter).toBeUndefined();
        expect(props.style.glassEffect).toBeUndefined();
        expect(props.style.glassTintColor).toBeUndefined();
        expect(props.style.backgroundColor).toBe(parseColorToRgba(theme.tokens.surface, 0.95));
      }
    }
  });

  test("uses the 24px fallback blur when no platform override or provider is configured", () => {
    const studio = buildResolvedTheme("studio", "dark", null, false, false);
    const props = glassProps(studio, "Popover", 14);
    expect(props.style.backdropFilter).toBe("blur(24px) saturate(1.65)");
    expect(props.style.glassEffect).toBeUndefined();
    expect(props.style.glassTintColor).toBeUndefined();
    expect(props.style.backgroundColor).toBe(parseColorToRgba(studio.tokens.foundation, 0.72));
    expect(props.ios).toEqual({ backdropMaterial: "regular" });
    expect(props.windows).toEqual({ backdrop: { material: "blur" } });
  });
});

describe("formatTimeMs", () => {
  test("formats edge cases cleanly", () => {
    expect(formatTimeMs(0)).toBe("0:00");
    expect(formatTimeMs(-5000)).toBe("0:00");
    expect(formatTimeMs(Number.NaN)).toBe("0:00");
    expect(formatTimeMs(Number.POSITIVE_INFINITY)).toBe("0:00");
    expect(formatTimeMs(999)).toBe("0:00");
    expect(formatTimeMs(1000)).toBe("0:01");
    expect(formatTimeMs(9000)).toBe("0:09");
    expect(formatTimeMs(10000)).toBe("0:10");
    expect(formatTimeMs(59999)).toBe("0:59");
    expect(formatTimeMs(60000)).toBe("1:00");
    expect(formatTimeMs(125432)).toBe("2:05");
    expect(formatTimeMs(3661000)).toBe("61:01");
  });

  test("truncates fractional milliseconds and treats negative zero / negative infinity as zero", () => {
    expect(formatTimeMs(-0)).toBe("0:00");
    expect(formatTimeMs(Number.NEGATIVE_INFINITY)).toBe("0:00");
    expect(formatTimeMs(0.9)).toBe("0:00");
    expect(formatTimeMs(1999.9)).toBe("0:01");
    expect(formatTimeMs(59_999.999)).toBe("0:59");
    expect(formatTimeMs(60_000.5)).toBe("1:00");
    expect(formatTimeMs(3_599_999)).toBe("59:59");
  });
});

describe("resolveFrostedGlassAllowed (downgrade-cap only)", () => {
  test("allows native Liquid Glass only when enabled, no reduced motion/opaque fallback, and OS is supported", () => {
    expect(resolveFrostedGlassAllowed(true, false, false, "macos", "26.0")).toBe(true);
    expect(resolveFrostedGlassAllowed(true, false, false, "ios", "26.0")).toBe(true);
    expect(resolveFrostedGlassAllowed(true, false, false, "android", "33")).toBe(true);
  });

  test("never forces native materials on unsupported OSes or older versions", () => {
    expect(resolveFrostedGlassAllowed(true, false, false, "macos", "25.4")).toBe(false);
    expect(resolveFrostedGlassAllowed(true, false, false, "ios", "25.9")).toBe(false);
    expect(resolveFrostedGlassAllowed(true, false, false, "android", "32")).toBe(false);
    expect(resolveFrostedGlassAllowed(true, false, false, "windows", "11.0")).toBe(false);
    expect(resolveFrostedGlassAllowed(true, false, false, "linux", "6.8")).toBe(false);
    expect(resolveFrostedGlassAllowed(true, false, false, "web", "1.0")).toBe(false);
  });

  test("reducedMotion forces false even on macOS 26+", () => {
    expect(resolveFrostedGlassAllowed(true, true, false, "macos", "26.0")).toBe(false);
    expect(resolveFrostedGlassAllowed(true, true, false, "android", "34")).toBe(false);
  });

  test("respects frostedGlassEnabled and opaqueFallback toggles", () => {
    expect(resolveFrostedGlassAllowed(false, false, false, "macos", "26.0")).toBe(false);
    expect(resolveFrostedGlassAllowed(true, false, true, "macos", "26.0")).toBe(false);
    expect(resolveFrostedGlassAllowed(false, false, true, "macos", "26.0")).toBe(false);
  });

  test("uses the configured lazy platform provider when os/version are omitted", () => {
    configureGlassPlatform(() => ({ os: "macos", version: "26.2" }));
    expect(resolveFrostedGlassAllowed(true, false, false)).toBe(true);
    expect(resolveFrostedGlassAllowed(true, true, false)).toBe(false);
    configureGlassPlatform(() => ({ os: "windows", version: "11" }));
    expect(resolveFrostedGlassAllowed(true, false, false)).toBe(false);
  });
});

describe("isFrostedGlassPreferenceApplied", () => {
  test("returns frostedGlassEnabled && !reducedMotion && !opaqueFallback", () => {
    expect(isFrostedGlassPreferenceApplied(true, false, false)).toBe(true);
    expect(isFrostedGlassPreferenceApplied(true, true, false)).toBe(false);
    expect(isFrostedGlassPreferenceApplied(true, false, true)).toBe(false);
    expect(isFrostedGlassPreferenceApplied(true, true, true)).toBe(false);
    expect(isFrostedGlassPreferenceApplied(false, false, false)).toBe(false);
    expect(isFrostedGlassPreferenceApplied(false, false, true)).toBe(false);
    expect(isFrostedGlassPreferenceApplied(false, true, false)).toBe(false);
    expect(isFrostedGlassPreferenceApplied(false, true, true)).toBe(false);
  });
});

describe("getThemePreviewSwatch", () => {
  test("resolves semantic preview tokens for studio via resolveTheme", () => {
    const resolved = buildResolvedTheme("studio", "dark", null, false, false);
    const swatch = getThemePreviewSwatch("studio");
    expect(swatch).toEqual({
      foundation: resolved.tokens.foundation,
      surface: resolved.tokens.surface,
      elevated: resolved.tokens.elevated,
      accent: resolved.tokens.accent_vivid,
      ink: resolved.tokens.ink_active,
      ambientPrimary: resolved.tokens.ambient_primary,
      ambientSecondary: resolved.tokens.ambient_secondary,
      isMatte: false,
    });
    expect(swatch).toEqual(getThemePreviewSwatch("studio", "dark"));
  });

  test("resolves the requested polarity for dual-polarity themes", () => {
    const dark = buildResolvedTheme("studio", "dark", null, false, false);
    const light = buildResolvedTheme("studio", "light", null, false, false);
    const darkSwatch = getThemePreviewSwatch("studio", "dark");
    const lightSwatch = getThemePreviewSwatch("studio", "light");
    expect(darkSwatch.foundation).toBe(dark.tokens.foundation);
    expect(lightSwatch.foundation).toBe(light.tokens.foundation);
    expect(darkSwatch.foundation).not.toBe(lightSwatch.foundation);
  });

  test("marks matte paper themes with isMatte: true", () => {
    for (const polarity of ["dark", "light"] as const) {
      const swatch = getThemePreviewSwatch("paper", polarity);
      const resolved = buildResolvedTheme("paper", polarity, null, false, false);
      expect(swatch.isMatte).toBe(true);
      expect(swatch.foundation).toBe(resolved.tokens.foundation);
    }
    expect(getThemePreviewSwatch("daylight-paper", "light").isMatte).toBe(true);
  });

  test("falls back to the valid polarity for light-only themes", () => {
    const expected = buildResolvedTheme("daylight-paper", "light", null, false, false);
    const fromDarkRequest = getThemePreviewSwatch("daylight-paper", "dark");
    const fromLightRequest = getThemePreviewSwatch("daylight-paper", "light");
    expect(fromDarkRequest).toEqual(fromLightRequest);
    expect(fromDarkRequest.foundation).toBe(expected.tokens.foundation);
    expect(fromDarkRequest.accent).toBe(expected.tokens.accent_vivid);

    const frotiaExpected = buildResolvedTheme("frotia", "light", null, false, false);
    expect(getThemePreviewSwatch("frotia", "dark").foundation).toBe(frotiaExpected.tokens.foundation);
  });

  test("falls back to the valid polarity for dark-only themes", () => {
    const expected = buildResolvedTheme("grayspin", "dark", null, false, false);
    const fromLightRequest = getThemePreviewSwatch("grayspin", "light");
    const fromDarkRequest = getThemePreviewSwatch("grayspin", "dark");
    expect(fromLightRequest).toEqual(fromDarkRequest);
    expect(fromLightRequest.foundation).toBe(expected.tokens.foundation);
    expect(fromLightRequest.ink).toBe(expected.tokens.ink_active);

    const everforestExpected = buildResolvedTheme("everforest-dark", "dark", null, false, false);
    expect(getThemePreviewSwatch("everforest-dark", "light").foundation).toBe(
      everforestExpected.tokens.foundation,
    );
  });
});


describe("BottomNav + Dock matte fallback contract", () => {
  const matteThemes = [
    buildResolvedTheme("paper", "light", null, false, false),
    buildResolvedTheme("daylight-paper", "light", null, false, false),
    buildResolvedTheme("studio", "dark", null, true, false),
    buildResolvedTheme("studio", "light", null, true, false),
  ] as const;
  const platformOverrides = [
    { os: "macos", version: "26.0" },
    { os: "macos", version: "25.4" },
    { os: "ios", version: "26.0" },
    { os: "android", version: "34" },
    undefined,
  ] as const;

  test("both BottomNav and Dock emit the 0.95 matte surface with zero blur on every platform", () => {
    for (const theme of matteThemes) {
      expect(theme.glass.Dock.frostActive).toBe(false);
      for (const layer of ["BottomNav", "Dock"] as const) {
        for (const platform of platformOverrides) {
          const props = glassProps(theme, layer, 20, undefined, platform);
          expect(props.ios).toBeUndefined();
          expect(props.windows).toBeUndefined();
          expect(props.style.backgroundColor).toBe(parseColorToRgba(theme.tokens.surface, 0.95));
          expect(props.style.backdropFilter).toBeUndefined();
          expect(props.style.glassEffect).toBeUndefined();
          expect(props.style.glassTintColor).toBeUndefined();
          expect(props.style.borderWidth).toBe(1);
          expect(props.style.borderTopColor).toBe(theme.tokens.hairline_top);
          expect(props.style.borderRadius).toBe(20);
          expect(String(props.style.boxShadow)).toContain("0px 14px 36px");
        }
      }
    }
  });

  test("BottomNav mirrors Dock exactly for matte surfaces (shared Dock material)", () => {
    for (const theme of matteThemes) {
      for (const platform of platformOverrides) {
        const bottomNav = glassProps(theme, "BottomNav", 20, undefined, platform);
        const dock = glassProps(theme, "Dock", 20, undefined, platform);
        expect(bottomNav).toEqual(dock);
      }
    }
  });
});

describe("reduced-motion instant fallbacks", () => {
  test("reduced-motion themes downgrade from Kawarp mesh to the static render tier", () => {
    const still = buildResolvedTheme("studio", "dark", null, false, false);
    const reduced = buildResolvedTheme("studio", "dark", null, false, true);
    expect(still.renderTier).toBe("TierA:KawarpMesh");
    expect(still.reducedMotion).toBe(false);
    expect(reduced.renderTier).toBe("TierC:StaticArtwork");
    expect(reduced.reducedMotion).toBe(true);
  });

  test("glass material tokens collapse to matte immediately under reduced motion", () => {
    for (const tier of ["liquid", "frosted", "subtle", "matte"] as const) {
      expect(resolveGlassMaterialToken(tier, true, true, false)).toEqual(GLASS_MATERIAL_TOKENS.matte);
      expect(resolveGlassMaterialToken(tier, true, false, true)).toEqual(GLASS_MATERIAL_TOKENS.matte);
    }
    expect(resolveGlassMaterialToken("liquid", true, false, false)).not.toEqual(GLASS_MATERIAL_TOKENS.matte);
  });

  test("dynamic background pauses under reduced motion without changing mode or preset", () => {
    const reduced = buildResolvedTheme("studio", "dark", null, false, true);
    const resolved = resolveDynamicBackground({ surface: "immersive", theme: reduced, isPlaying: true });
    expect(resolved.paused).toBe(true);
    expect(resolved.mode).toBe("shader");
  });

  test("seed transition snaps instantly to the target under reduced motion", () => {
    const from: KawarpSeeds = {
      top_left: "rgba(0, 0, 0, 1)",
      top_right: "rgba(0, 0, 0, 1)",
      bottom_left: "rgba(0, 0, 0, 1)",
      bottom_right: "rgba(0, 0, 0, 1)",
    };
    const to: KawarpSeeds = {
      top_left: "rgba(200, 100, 50, 1)",
      top_right: "rgba(200, 100, 50, 1)",
      bottom_left: "rgba(200, 100, 50, 1)",
      bottom_right: "rgba(200, 100, 50, 1)",
    };
    const snapped = lerpSeedTransition(from, to, 120, 600, true);
    expect(snapped.done).toBe(true);
    expect(snapped.progress).toBe(1);
    expect(snapped.seeds).toEqual(blendKawarpSeeds(from, to, 1));
    expect(snapped.seeds).toEqual(to);
  });
});

describe("zero-blur scrolling list layers (Row/Card/Item/VirtualRow/AlbumTile)", () => {
  test("NO_BLUR_LIST_LAYERS and isNoBlurListLayer classify list layers accurately", () => {
    expect(NO_BLUR_LIST_LAYERS).toEqual(["Row", "Card", "Item", "VirtualRow", "AlbumTile"]);
    for (const layer of NO_BLUR_LIST_LAYERS) {
      expect(isNoBlurListLayer(layer)).toBe(true);
    }
    for (const layer of ALL_LAYERS) {
      expect(isNoBlurListLayer(layer)).toBe(false);
    }
  });

  test("forbids blur, glassEffect, glassTintColor, and native backdrops on every platform even for frosted studio", () => {
    const studio = buildResolvedTheme("studio", "dark", null, false, false);
    const platforms = [
      { os: "macos", version: "26.0" },
      { os: "macos", version: "25.4" },
      { os: "ios", version: "26.0" },
      { os: "android", version: "34" },
      { os: "windows", version: "11.0" },
      undefined,
    ] as const;

    for (const layer of NO_BLUR_LIST_LAYERS) {
      for (const platform of platforms) {
        const props = glassProps(studio, layer, 12, { padding: 8 }, platform);
        expect(props.ios).toBeUndefined();
        expect(props.windows).toBeUndefined();
        expect(props.style.backdropFilter).toBeUndefined();
        expect(props.style.glassEffect).toBeUndefined();
        expect(props.style.glassTintColor).toBeUndefined();
        expect(props.style.backgroundColor).toBe(parseColorToRgba(studio.tokens.surface, 0.95));
        expect(props.style.padding).toBe(8);
      }
    }
  });

  test("strips backdropFilter, glassEffect, and glassTintColor even when passed via extra", () => {
    const studio = buildResolvedTheme("studio", "dark", null, false, false);
    for (const layer of NO_BLUR_LIST_LAYERS) {
      const props = glassProps(
        studio,
        layer,
        10,
        {
          backdropFilter: "blur(24px) saturate(1.65)",
          glassEffect: "clear",
          glassTintColor: parseColorToRgba(studio.tokens.foundation, 0.4),
          gap: 6,
        },
        { os: "macos", version: "26.0" },
      );
      expect(props.ios).toBeUndefined();
      expect(props.windows).toBeUndefined();
      expect(props.style.backdropFilter).toBeUndefined();
      expect(props.style.glassEffect).toBeUndefined();
      expect(props.style.glassTintColor).toBeUndefined();
      expect(props.style.gap).toBe(6);
    }
  });
});

describe("Aeri hairline & translucency unification", () => {
  test("glassHairlineColor emits soft ink_active low-alpha hairlines for dark and light polarities", () => {
    const dark = buildResolvedTheme("studio", "dark", null, false, false);
    const light = buildResolvedTheme("studio", "light", null, false, false);
    expect(glassHairlineColor(dark)).toBe(parseColorToRgba(dark.tokens.ink_active, 0.08));
    expect(glassHairlineColor(light)).toBe(parseColorToRgba(light.tokens.ink_active, 0.08));
    expect(glassHairlineColor(dark, 0.18)).toBe(parseColorToRgba(dark.tokens.ink_active, 0.18));
  });

  test("frosted floating layers share soft ink_active hairlines and delicate depth shadow (including MiniPlayer)", () => {
    const studioDark = buildResolvedTheme("studio", "dark", null, false, false);
    const studioLight = buildResolvedTheme("studio", "light", null, false, false);
    const floatingLayers: readonly GlassPolicyLayer[] = [
      "Dock",
      "BottomNav",
      "MiniPlayer",
      "Queue",
      "Sheet",
      "Popover",
    ];
    for (const theme of [studioDark, studioLight]) {
      const expectedBorder = glassHairlineColor(theme);
      for (const layer of floatingLayers) {
        const props = glassProps(theme, layer, 16, undefined, { os: "macos", version: "26.0" });
        expect(props.style.borderRightColor).toBe(expectedBorder);
        expect(props.style.borderBottomColor).toBe(expectedBorder);
        expect(props.style.borderLeftColor).toBe(expectedBorder);
        expect(String(props.style.boxShadow)).toContain("0px 14px 36px");
      }
    }
  });

  test("reduced motion and matte themes strip blur props even if passed via extra on non-list layers", () => {
    const reduced = buildResolvedTheme("studio", "dark", null, false, true);
    const paper = buildResolvedTheme("paper", "light", null, false, false);
    for (const theme of [reduced, paper]) {
      for (const layer of ["Popover", "Sheet", "Queue", "MiniPlayer"] as const) {
        const props = glassProps(
          theme,
          layer,
          14,
          {
            backdropFilter: "blur(24px) saturate(1.65)",
            glassEffect: "clear",
            glassTintColor: parseColorToRgba(theme.tokens.foundation, 0.4),
            padding: 12,
          },
          { os: "macos", version: "26.0" },
        );
        expect(props.ios).toBeUndefined();
        expect(props.windows).toBeUndefined();
        expect(props.style.backdropFilter).toBeUndefined();
        expect(props.style.glassEffect).toBeUndefined();
        expect(props.style.glassTintColor).toBeUndefined();
        expect(props.style.backgroundColor).toBe(parseColorToRgba(theme.tokens.surface, 0.95));
        expect(props.style.padding).toBe(12);
      }
    }
  });
});

import { afterEach, describe, expect, test } from "bun:test";
import { parseColorToRgba } from "../../kawarp_shader";
import type { GlassLayer } from "../../themes";
import {
  ARTWORK_PALETTES,
  buildResolvedTheme,
  configureGlassPlatform,
  fallbackGlassAlphaForLayer,
  formatTimeMs,
  glassProps,
  iosBackdropMaterialForLayer,
  nativeGlassTintAlphaForLayer,
  supportsNativeLiquidGlass,
} from "./glass_policy";

const ALL_LAYERS: readonly GlassLayer[] = [
  "TopBar",
  "Sidebar",
  "Dock",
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
      expect(darkAlpha).toBeGreaterThanOrEqual(0.25);
      expect(darkAlpha).toBeLessThanOrEqual(0.5);
      expect(lightAlpha).toBeGreaterThanOrEqual(0.25);
      expect(lightAlpha).toBeLessThanOrEqual(0.5);
      expect(darkAlpha).toBeGreaterThan(lightAlpha);
    }
  });

  test("keeps fallback glass alphas elevated for sheets/popovers", () => {
    for (const layer of ALL_LAYERS) {
      const darkAlpha = fallbackGlassAlphaForLayer(layer, true);
      const lightAlpha = fallbackGlassAlphaForLayer(layer, false);
      expect(darkAlpha).toBeGreaterThan(lightAlpha);
      expect(darkAlpha).toBeGreaterThanOrEqual(0.5);
      expect(darkAlpha).toBeLessThanOrEqual(0.75);
      expect(lightAlpha).toBeGreaterThanOrEqual(0.4);
      expect(lightAlpha).toBeLessThanOrEqual(0.65);
    }
    expect(fallbackGlassAlphaForLayer("Sheet", true)).toBeGreaterThan(
      fallbackGlassAlphaForLayer("TopBar", true),
    );
    expect(fallbackGlassAlphaForLayer("Popover", false)).toBeGreaterThan(
      fallbackGlassAlphaForLayer("Sidebar", false),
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

  test("native Liquid Glass emits clear glassEffect and foundation tint on macOS 26+", () => {
    const studio = buildResolvedTheme("studio", "dark", null, false, false);
    const props = glassProps(studio, "Dock", 20, { padding: 8 }, { os: "macos", version: "26.0" });
    expect(props.ios).toEqual({ backdropMaterial: "regular" });
    expect(props.windows).toEqual({ backdrop: { material: "blur" } });
    expect(props.style.backgroundColor).toBe("transparent");
    expect(props.style.backdropFilter).toBe("blur(28px) saturate(1.75)");
    expect(props.style.glassEffect).toBe("clear");
    expect(props.style.glassTintColor).toBe(parseColorToRgba(studio.tokens.foundation, 0.4));
    expect(props.style.borderRadius).toBe(20);
    expect(props.style.padding).toBe(8);
  });

  test("fallback blur emits smoky translucent background and no glassEffect on older OSes", () => {
    const studio = buildResolvedTheme("studio", "dark", null, false, false);
    const props = glassProps(studio, "TopBar", 12, undefined, { os: "macos", version: "25.0" });
    expect(props.ios).toEqual({ backdropMaterial: "thin" });
    expect(props.windows).toEqual({ backdrop: { material: "blur" } });
    expect(props.style.backgroundColor).toBe(parseColorToRgba(studio.tokens.foundation, 0.54));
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
    expect(props.style.backgroundColor).toBe(parseColorToRgba(studio.tokens.foundation, 0.62));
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

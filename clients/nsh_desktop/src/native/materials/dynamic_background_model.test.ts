import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseColorToRgba } from "../../kawarp_shader";
import {
  ALL_THEMES,
  EDITORIAL_PALETTES,
  findThemeById,
  resolveTheme,
  type KawarpSeeds,
  type RenderTier,
  type ResolvedTheme,
} from "../../themes";
import { buildResolvedTheme, glassProps } from "./glass_policy";
import {
  ANIMATED_BG_PRESETS,
  ARTWORK_CROSSFADE_DURATION_MS,
  DYNAMIC_BACKGROUND_WGSL,
  GLASS_MATERIAL_TOKENS,
  KAWARP_ARTWORK_EFFECT_WGSL,
  SEED_TRANSITION_DURATION_MS,
  blendKawarpSeeds,
  buildDynamicBackgroundFallbackCss,
  clampSeedsForContrast,
  contrastRatio,
  deriveSeedsFromHueShift,
  extractArtworkSeedsFromRgb,
  lerpArtworkCrossfade,
  lerpSeedTransition,
  relativeLuminance,
  resolveDynamicBackground,
  resolveGlassMaterialToken,
  selectArtworkPalettePreset,
  type AnimatedBackgroundPreset,
  type DynamicBackgroundConfigInput,
  type DynamicBackgroundSurface,
  type GlassMaterialTier,
} from "./dynamic_background_model";

const MATERIALS_DIR = import.meta.dir;
const HEX_COLOR_RE = /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/g;

function studioTheme(reducedMotion = false): ResolvedTheme {
  return buildResolvedTheme("studio", "dark", null, false, reducedMotion);
}

function dynamicBgTheme(): ResolvedTheme {
  return buildResolvedTheme("dynamic-bg", "dark", null, false, false);
}

function paperTheme(): ResolvedTheme {
  return buildResolvedTheme("paper", "light", null, false, false);
}

/** Paper (matte, glass disabled) configured for solid foundation output. */
function paperSolidTheme(): ResolvedTheme {
  const def = findThemeById("paper");
  return resolveTheme({
    themeId: "paper",
    appearanceMode: "light",
    systemPolarity: "light",
    customizer: {
      ...def.preset,
      immersive: { ...def.preset.immersive, bg_mode: "Solid" },
    },
    artworkPaletteId: null,
    preferredRenderTier: "TierA:KawarpMesh",
    opaqueFallback: false,
    reducedMotion: false,
  });
}

function themeWithMix(theme: ResolvedTheme, mix: number): ResolvedTheme {
  return {
    ...theme,
    customizer: {
      ...theme.customizer,
      immersive: { ...theme.customizer.immersive, mix },
    },
  };
}

function themeWithImmersiveMode(
  theme: ResolvedTheme,
  bgMode: ResolvedTheme["customizer"]["immersive"]["bg_mode"],
): ResolvedTheme {
  return {
    ...theme,
    customizer: {
      ...theme.customizer,
      immersive: { ...theme.customizer.immersive, bg_mode: bgMode },
    },
  };
}

function resolveFor(
  surface: DynamicBackgroundSurface,
  overrides: Partial<DynamicBackgroundConfigInput> = {},
) {
  return resolveDynamicBackground({
    surface,
    theme: studioTheme(),
    ...overrides,
  });
}

function parseRgbaAlphas(css: string): number[] {
  return [...css.matchAll(/rgba\(\s*[0-9.]+\s*,\s*[0-9.]+\s*,\s*[0-9.]+\s*,\s*([0-9.]+)\s*\)/g)].map(
    (m) => Number(m[1]),
  );
}

const ALL_PRESETS = Object.keys(ANIMATED_BG_PRESETS) as AnimatedBackgroundPreset[];
const ALL_SURFACES: readonly DynamicBackgroundSurface[] = ["browse", "immersive", "mini"];
const SEED_KEYS: readonly (keyof KawarpSeeds)[] = [
  "top_left",
  "top_right",
  "bottom_left",
  "bottom_right",
];
const PALETTE_IDS = ["terracotta", "atlantic", "olive", "garnet", "cobalt", "graphite"] as const;
const SOLID_WHITE: KawarpSeeds = {
  top_left: "rgba(255, 255, 255, 1)",
  top_right: "rgba(255, 255, 255, 1)",
  bottom_left: "rgba(255, 255, 255, 1)",
  bottom_right: "rgba(255, 255, 255, 1)",
};
const SOLID_BLACK: KawarpSeeds = {
  top_left: "rgba(0, 0, 0, 1)",
  top_right: "rgba(0, 0, 0, 1)",
  bottom_left: "rgba(0, 0, 0, 1)",
  bottom_right: "rgba(0, 0, 0, 1)",
};
const MID_GREY: KawarpSeeds = {
  top_left: "rgba(128, 128, 128, 1)",
  top_right: "rgba(128, 128, 128, 1)",
  bottom_left: "rgba(128, 128, 128, 1)",
  bottom_right: "rgba(128, 128, 128, 1)",
};

function rgbaChannels(color: string): readonly [number, number, number] {
  const match = /^rgba\((\d+), (\d+), (\d+), 1\)$/.exec(color);
  expect(match).not.toBeNull();
  const rgb = [Number(match![1]), Number(match![2]), Number(match![3])] as const;
  for (const channel of rgb) {
    expect(channel).toBeGreaterThanOrEqual(0);
    expect(channel).toBeLessThanOrEqual(255);
  }
  return rgb;
}

function expectTransitionSeedsValid(seeds: KawarpSeeds): void {
  for (const key of SEED_KEYS) {
    const value = seeds[key];
    expect(value).toMatch(/^rgba\(\d+, \d+, \d+, 1\)$/);
    expect(value).not.toContain("NaN");
    expect(value).not.toContain("Infinity");
    expect(value).not.toMatch(HEX_COLOR_RE);
  }
}

describe("resolveDynamicBackground mode selection", () => {
  test("flatBackground forces solid and pauses", () => {
    const resolved = resolveFor("browse", { theme: studioTheme(), flatBackground: true });
    expect(resolved.mode).toBe("solid");
    expect(resolved.paused).toBe(true);
    expect(resolved.foundation).toBe(studioTheme().tokens.foundation);
  });

  test("matte paper theme in solid config resolves to solid and pauses", () => {
    const theme = paperSolidTheme();
    expect(theme.opaqueFallback).toBe(true);
    expect(theme.renderTier).toBe("TierE:SolidFoundation");
    const resolved = resolveFor("browse", { theme });
    expect(resolved.mode).toBe("solid");
    expect(resolved.paused).toBe(true);
  });

  test("immersive bg_mode Solid resolves to solid even on a shader theme", () => {
    const theme = themeWithImmersiveMode(studioTheme(), "Solid");
    const resolved = resolveFor("immersive", { theme });
    expect(resolved.mode).toBe("solid");
    expect(resolved.paused).toBe(true);
  });

  test("studio and dynamic-bg themes resolve to live shader mode", () => {
    const studio = resolveFor("immersive", { theme: studioTheme() });
    expect(studio.mode).toBe("shader");
    expect(studio.paused).toBe(false);

    const dynamicBg = resolveFor("immersive", { theme: dynamicBgTheme() });
    expect(dynamicBg.mode).toBe("shader");
    expect(dynamicBg.paused).toBe(false);
  });

  test("AccentGradient and CoverStatic downgrade to gradient and pause", () => {
    const accentTheme = buildResolvedTheme("nocturne", "dark", null, false, false);
    const accent = resolveFor("immersive", { theme: accentTheme });
    expect(accent.mode).toBe("gradient");
    expect(accent.paused).toBe(true);

    const cover = resolveFor("browse", { theme: paperTheme() });
    expect(cover.mode).toBe("gradient");
    expect(cover.paused).toBe(true);
  });

  test("shaderFailed downgrades shader mode to gradient and pauses", () => {
    const resolved = resolveFor("immersive", { theme: studioTheme(), shaderFailed: true });
    expect(resolved.mode).toBe("gradient");
    expect(resolved.paused).toBe(true);
  });
});

describe("resolveDynamicBackground paused state", () => {
  test("pauses for reducedMotion", () => {
    const theme = studioTheme(true);
    expect(theme.reducedMotion).toBe(true);
    const resolved = resolveFor("browse", { theme });
    expect(resolved.mode).toBe("shader");
    expect(resolved.paused).toBe(true);
  });

  test("pauses when animatedBackground is false", () => {
    const resolved = resolveFor("browse", { animatedBackground: false });
    expect(resolved.mode).toBe("shader");
    expect(resolved.paused).toBe(true);
  });

  test("pauseWhenIdle (default true) pauses while not playing, but can be disabled", () => {
    const pausedWhenIdle = resolveFor("browse", { isPlaying: false });
    expect(pausedWhenIdle.paused).toBe(true);

    const explicitPauseWhenIdle = resolveFor("browse", {
      isPlaying: false,
      pauseWhenIdle: true,
    });
    expect(explicitPauseWhenIdle.paused).toBe(true);

    const alwaysAnimate = resolveFor("browse", {
      isPlaying: false,
      pauseWhenIdle: false,
    });
    expect(alwaysAnimate.paused).toBe(false);
  });

  test("pauses when the window loses focus", () => {
    const resolved = resolveFor("browse", { windowFocused: false });
    expect(resolved.mode).toBe("shader");
    expect(resolved.paused).toBe(true);
  });

  test("animates live when playing and focused", () => {
    const resolved = resolveFor("browse", {
      isPlaying: true,
      windowFocused: true,
      animatedBackground: true,
      pauseWhenIdle: true,
    });
    expect(resolved.mode).toBe("shader");
    expect(resolved.paused).toBe(false);
  });
});

describe("resolveDynamicBackground intensity, speed, and brightness", () => {
  test("surface scaling by default studio mix 0.80", () => {
    const browse = resolveFor("browse");
    expect(browse.intensity).toBeCloseTo(0.4, 5);
    expect(browse.speed).toBeCloseTo(0.55, 5);
    expect(browse.brightness).toBeCloseTo(1.0, 5);
    expect(browse.frameRate).toBe(24);
    expect(browse.renderScale).toBe(0.5);

    const immersive = resolveFor("immersive");
    expect(immersive.intensity).toBeCloseTo(0.704, 5);
    expect(immersive.speed).toBeCloseTo(0.9, 5);
    expect(immersive.frameRate).toBe(30);
    expect(immersive.renderScale).toBe(0.5);

    const mini = resolveFor("mini");
    expect(mini.intensity).toBeCloseTo(0.496, 5);
    expect(mini.speed).toBeCloseTo(0.45, 5);
    expect(mini.frameRate).toBe(30);
    expect(mini.renderScale).toBe(0.35);
  });

  test("clamps theme mix into 0.25..1.0", () => {
    const lowMix = themeWithMix(studioTheme(), 0.01);
    const low = resolveFor("browse", { theme: lowMix });
    expect(low.intensity).toBeCloseTo(0.5 * 0.25, 5);

    const highMix = themeWithMix(studioTheme(), 4.2);
    const high = resolveFor("browse", { theme: highMix });
    expect(high.intensity).toBeCloseTo(0.5 * 1.0, 5);
  });

  test("clamps speed percentage to 25..200 and scales by surface", () => {
    expect(resolveFor("browse", { backgroundSpeedPct: 1 }).speed).toBeCloseTo(0.55 * 0.25, 5);
    expect(resolveFor("browse", { backgroundSpeedPct: 500 }).speed).toBeCloseTo(0.55 * 2.0, 5);
    expect(resolveFor("immersive", { backgroundSpeedPct: 1 }).speed).toBeCloseTo(0.9 * 0.25, 5);
    expect(resolveFor("immersive", { backgroundSpeedPct: 500 }).speed).toBeCloseTo(0.9 * 2.0, 5);
    expect(resolveFor("mini", { backgroundSpeedPct: 1 }).speed).toBeCloseTo(0.45 * 0.25, 5);
    expect(resolveFor("mini", { backgroundSpeedPct: 500 }).speed).toBeCloseTo(0.45 * 2.0, 5);
    expect(resolveFor("browse", { backgroundSpeedPct: 150 }).speed).toBeCloseTo(0.55 * 1.5, 5);
  });

  test("clamps brightness percentage to 25..200", () => {
    expect(resolveFor("browse", { backgroundBrightnessPct: 1 }).brightness).toBeCloseTo(0.25, 5);
    expect(resolveFor("browse", { backgroundBrightnessPct: 400 }).brightness).toBeCloseTo(2.0, 5);
    expect(resolveFor("browse", { backgroundBrightnessPct: 150 }).brightness).toBeCloseTo(1.5, 5);
    expect(resolveFor("browse", { backgroundBrightnessPct: Number.NaN }).brightness).toBeCloseTo(
      1.0,
      5,
    );
  });
});

describe("resolveDynamicBackground seeds, uniforms, and fallback CSS", () => {
  test("builds rgba vec4 uniforms and fallback css from theme seeds", () => {
    const theme = studioTheme();
    const resolved = resolveFor("immersive", { theme });
    const seeds = theme.tokens.kawarp_seeds;

    expect(resolved.seeds).toEqual(seeds);
    expect(resolved.uniforms.c0).toBe(parseColorToRgba(seeds.top_left, 1));
    expect(resolved.uniforms.c1).toBe(parseColorToRgba(seeds.top_right, 1));
    expect(resolved.uniforms.c2).toBe(parseColorToRgba(seeds.bottom_left, 1));
    expect(resolved.uniforms.c3).toBe(parseColorToRgba(seeds.bottom_right, 1));
    expect(resolved.uniforms.foundation).toBe(parseColorToRgba(theme.tokens.foundation, 1));
    expect(resolved.uniforms.intensity).toBe(resolved.intensity);
    expect(resolved.uniforms.speed).toBe(resolved.speed);
    expect(resolved.uniforms.brightness).toBe(resolved.brightness);
    expect(resolved.uniforms._pad).toBe(0);
    expect(resolved.fallbackCss).toBe(
      buildDynamicBackgroundFallbackCss(seeds, theme.tokens.foundation, resolved.intensity),
    );
    expect(resolved.fallbackCss).toContain("radial-gradient(");
  });

  test("seedsOverride replaces theme seeds and copies input", () => {
    const override: KawarpSeeds = {
      top_left: "rgba(10, 20, 30, 1)",
      top_right: "rgba(40, 50, 60, 1)",
      bottom_left: "rgba(70, 80, 90, 1)",
      bottom_right: "rgba(100, 110, 120, 1)",
    };
    const resolved = resolveFor("browse", { seedsOverride: override });
    expect(resolved.seeds).toEqual(override);
    expect(resolved.seeds).not.toBe(override);
    expect(resolved.uniforms.c0).toBe(override.top_left);
    expect(resolved.uniforms.c3).toBe(override.bottom_right);

    const nullOverride = resolveFor("browse", { seedsOverride: null });
    expect(nullOverride.seeds).toEqual(studioTheme().tokens.kawarp_seeds);
  });
});

describe("DYNAMIC_BACKGROUND_WGSL", () => {
  test("declares required Uniforms struct fields", () => {
    const structMatch = /struct\s+Uniforms\s*\{([\s\S]*?)\};/.exec(DYNAMIC_BACKGROUND_WGSL);
    expect(structMatch).not.toBeNull();
    const body = structMatch![1];
    for (const field of [
      "c0: vec4f,",
      "c1: vec4f,",
      "c2: vec4f,",
      "c3: vec4f,",
      "foundation: vec4f,",
      "intensity: f32,",
      "speed: f32,",
      "brightness: f32,",
      "_pad: f32,",
    ]) {
      expect(body).toContain(field);
    }
  });

  test("contains shade entry point, uniform usage, nsh bindings, and 8-bit dither", () => {
    expect(DYNAMIC_BACKGROUND_WGSL).toContain("fn shade(uv: vec2f) -> vec4f");
    expect(DYNAMIC_BACKGROUND_WGSL).toContain("brightness");
    expect(DYNAMIC_BACKGROUND_WGSL).toContain("speed");
    expect(DYNAMIC_BACKGROUND_WGSL).toContain("intensity");
    expect(DYNAMIC_BACKGROUND_WGSL).toContain("uniforms.brightness");
    expect(DYNAMIC_BACKGROUND_WGSL).toContain("clamp(uniforms.brightness, 0.25, 2.0)");
    expect(DYNAMIC_BACKGROUND_WGSL).toContain("nsh.size");
    expect(DYNAMIC_BACKGROUND_WGSL).toContain("nsh.time");
    expect(DYNAMIC_BACKGROUND_WGSL).toContain("(1.0 / 255.0)");
  });
});

describe("KAWARP_ARTWORK_EFFECT_WGSL and artwork crossfade", () => {
  test("declares required Uniforms struct, aspect-aware bokeh blur, adaptive tone mapping, and IGN dither", () => {
    const structMatch = /struct\s+Uniforms\s*\{([\s\S]*?)\};/.exec(KAWARP_ARTWORK_EFFECT_WGSL);
    expect(structMatch).not.toBeNull();
    const body = structMatch![1];
    for (const field of [
      "foundation: vec4f,",
      "intensity: f32,",
      "speed: f32,",
      "brightness: f32,",
      "is_dark: f32,",
    ]) {
      expect(body).toContain(field);
    }
    expect(KAWARP_ARTWORK_EFFECT_WGSL).toContain("fn shade(uv: vec2f) -> vec4f");
    expect(KAWARP_ARTWORK_EFFECT_WGSL).toContain("sample_content(");
    expect(KAWARP_ARTWORK_EFFECT_WGSL).toContain("sample_kawarp_blur(");
    expect(KAWARP_ARTWORK_EFFECT_WGSL).toContain("snoise(");
    expect(KAWARP_ARTWORK_EFFECT_WGSL).toContain("centerWeight");
    expect(KAWARP_ARTWORK_EFFECT_WGSL).toContain("0.60");
    expect(KAWARP_ARTWORK_EFFECT_WGSL).toContain("1.68");
    expect(KAWARP_ARTWORK_EFFECT_WGSL).toContain("kawarp_hash(");
    expect(KAWARP_ARTWORK_EFFECT_WGSL).toContain("0.008");
    expect(KAWARP_ARTWORK_EFFECT_WGSL).toContain("nsh.size");
    expect(KAWARP_ARTWORK_EFFECT_WGSL).toContain("nsh.time");
    expect(KAWARP_ARTWORK_EFFECT_WGSL).toContain("clamp(uniforms.brightness, 0.25, 2.0)");
  });

  test("lerpArtworkCrossfade keeps outgoing layer opaque during fade-in and snaps cleanly", () => {
    expect(ARTWORK_CROSSFADE_DURATION_MS).toBe(1000);

    const start = lerpArtworkCrossfade(0);
    expect(start.done).toBe(false);
    expect(start.progress).toBe(0);
    expect(start.fromOpacity).toBe(1);
    expect(start.toOpacity).toBe(0);

    const mid = lerpArtworkCrossfade(ARTWORK_CROSSFADE_DURATION_MS / 2);
    expect(mid.done).toBe(false);
    expect(mid.progress).toBeCloseTo(0.5, 4);
    expect(mid.fromOpacity).toBe(1);
    expect(mid.toOpacity).toBeGreaterThan(0.5);
    expect(mid.toOpacity).toBeLessThan(1);

    const end = lerpArtworkCrossfade(ARTWORK_CROSSFADE_DURATION_MS);
    expect(end).toEqual({ progress: 1, fromOpacity: 0, toOpacity: 1, done: true });

    const reduced = lerpArtworkCrossfade(100, ARTWORK_CROSSFADE_DURATION_MS, true);
    expect(reduced).toEqual({ progress: 1, fromOpacity: 0, toOpacity: 1, done: true });

    const invalidElapsed = lerpArtworkCrossfade(Number.NaN);
    expect(invalidElapsed).toEqual({ progress: 0, fromOpacity: 1, toOpacity: 0, done: false });

    const invalidDuration = lerpArtworkCrossfade(100, 0);
    expect(invalidDuration).toEqual({ progress: 1, fromOpacity: 0, toOpacity: 1, done: true });
  });

  test("resolveDynamicBackground behaves identically regardless of glass frostActive", () => {
    const frosted = studioTheme();
    expect(frosted.glass.Dock.frostActive).toBe(true);
    const nonFrosted: ResolvedTheme = {
      ...frosted,
      glass: {
        ...frosted.glass,
        Dock: { ...frosted.glass.Dock, frostActive: false },
      },
    };
    expect(nonFrosted.glass.Dock.frostActive).toBe(false);

    for (const surface of ALL_SURFACES) {
      for (const preset of ALL_PRESETS) {
        const a = resolveFor(surface, { theme: frosted, preset });
        const b = resolveFor(surface, { theme: nonFrosted, preset });
        expect(b).toEqual(a);
      }
    }
  });
});

describe("selectArtworkPalettePreset", () => {
  test("returns palette seeds for dark and light polarities", () => {
    expect(selectArtworkPalettePreset("terracotta", "dark")).toEqual(
      EDITORIAL_PALETTES.terracotta.dark.kawarp_seeds,
    );
    expect(selectArtworkPalettePreset("terracotta", "light")).toEqual(
      EDITORIAL_PALETTES.terracotta.light.kawarp_seeds,
    );
    expect(selectArtworkPalettePreset("cobalt", "dark")).toEqual(
      EDITORIAL_PALETTES.cobalt.dark.kawarp_seeds,
    );
  });

  test("falls back to graphite for null or undefined palette ids", () => {
    expect(selectArtworkPalettePreset(null, "dark")).toEqual(
      EDITORIAL_PALETTES.graphite.dark.kawarp_seeds,
    );
    expect(selectArtworkPalettePreset(undefined, "light")).toEqual(
      EDITORIAL_PALETTES.graphite.light.kawarp_seeds,
    );
  });

  test("returns a defensive copy of the palette seeds", () => {
    const seeds = selectArtworkPalettePreset("garnet", "dark");
    seeds.top_left = "rgba(0, 0, 0, 1)";
    expect(EDITORIAL_PALETTES.garnet.dark.kawarp_seeds.top_left).not.toBe("rgba(0, 0, 0, 1)");
  });
});

describe("buildDynamicBackgroundFallbackCss", () => {
  const darkScheme = EDITORIAL_PALETTES.cobalt.dark;

  test("emits a radial gradient using seeds and foundation rgba stops", () => {
    const css = buildDynamicBackgroundFallbackCss(darkScheme.kawarp_seeds, darkScheme.foundation, 0.8);
    expect(css).toContain("radial-gradient(");
    expect(css).toContain(parseColorToRgba(darkScheme.kawarp_seeds.top_left, 0.52 * 0.8));
    expect(css).toContain(parseColorToRgba(darkScheme.kawarp_seeds.top_right, 0.40 * 0.8));
    expect(css).toContain(parseColorToRgba(darkScheme.kawarp_seeds.bottom_left, 0.34 * 0.8));
    expect(css).toContain(parseColorToRgba(darkScheme.foundation, 0.96));
    expect(css).not.toContain("NaN");
    expect(css).not.toMatch(HEX_COLOR_RE);
  });

  test("clamps intensity and scales alpha stops monotonically", () => {
    const low = parseRgbaAlphas(
      buildDynamicBackgroundFallbackCss(darkScheme.kawarp_seeds, darkScheme.foundation, 0.2),
    );
    const high = parseRgbaAlphas(
      buildDynamicBackgroundFallbackCss(darkScheme.kawarp_seeds, darkScheme.foundation, 0.9),
    );
    expect(high.length).toBeGreaterThanOrEqual(4);
    expect(low.length).toBe(high.length);
    for (let i = 0; i < 3; i++) {
      expect(high[i]).toBeGreaterThan(low[i]!);
    }

    const negative = parseRgbaAlphas(
      buildDynamicBackgroundFallbackCss(darkScheme.kawarp_seeds, darkScheme.foundation, -2),
    );
    expect(negative.slice(0, 3)).toEqual([0, 0, 0]);

    const huge = parseRgbaAlphas(
      buildDynamicBackgroundFallbackCss(darkScheme.kawarp_seeds, darkScheme.foundation, 9),
    );
    expect(huge[0]).toBeCloseTo(0.52, 4);
  });
});

describe("deriveSeedsFromHueShift", () => {
  const base = EDITORIAL_PALETTES.graphite.dark.kawarp_seeds;
  const tint = EDITORIAL_PALETTES.garnet.dark.accent_vivid;

  test("mixRatio 0 reproduces the base colors as rgba", () => {
    const derived = deriveSeedsFromHueShift(base, tint, 0);
    expect(derived.top_left).toBe(parseColorToRgba(base.top_left, 1));
    expect(derived.top_right).toBe(parseColorToRgba(base.top_right, 1));
    expect(derived.bottom_left).toBe(parseColorToRgba(base.bottom_left, 1));
    expect(derived.bottom_right).toBe(parseColorToRgba(base.bottom_right, 1));
  });

  test("mixRatio 1 pulls every seed to the tint color", () => {
    const derived = deriveSeedsFromHueShift(base, tint, 1);
    const expected = parseColorToRgba(tint, 1);
    expect(derived.top_left).toBe(expected);
    expect(derived.top_right).toBe(expected);
    expect(derived.bottom_left).toBe(expected);
    expect(derived.bottom_right).toBe(expected);
  });

  test("defaults to 0.35 blend and clamps out-of-range ratios", () => {
    const byDefault = deriveSeedsFromHueShift(base, tint);
    expect(byDefault).toEqual(deriveSeedsFromHueShift(base, tint, 0.35));
    expect(deriveSeedsFromHueShift(base, tint, -5)).toEqual(deriveSeedsFromHueShift(base, tint, 0));
    expect(deriveSeedsFromHueShift(base, tint, 9)).toEqual(deriveSeedsFromHueShift(base, tint, 1));
    expect(deriveSeedsFromHueShift(base, tint, Number.NaN)).toEqual(
      deriveSeedsFromHueShift(base, tint, 0.35),
    );
  });

  test("produces rgba strings with zero raw hex literals and never throws on malformed input", () => {
    const derived = deriveSeedsFromHueShift(base, tint, 0.5);
    for (const value of Object.values(derived)) {
      expect(value).toMatch(/^rgba\(\d+, \d+, \d+, 1\)$/);
      expect(value).not.toMatch(HEX_COLOR_RE);
    }

    const malformed = deriveSeedsFromHueShift(base, "not-a-color", 0.5);
    for (const value of Object.values(malformed)) {
      expect(value).toMatch(/^rgba\(\d+, \d+, \d+, 1\)$/);
    }
  });
});

describe("GLASS_MATERIAL_TOKENS", () => {
  const tiers: readonly GlassMaterialTier[] = ["liquid", "frosted", "subtle", "matte"];

  test("defines every tier with complete material fields", () => {
    for (const tier of tiers) {
      const token = GLASS_MATERIAL_TOKENS[tier];
      expect(token).toBeDefined();
      expect(token.blurPx).toBeGreaterThanOrEqual(0);
      expect(token.saturate).toBeGreaterThanOrEqual(1);
      expect(token.darkAlpha).toBeGreaterThan(0);
      expect(token.darkAlpha).toBeLessThanOrEqual(1);
      expect(token.lightAlpha).toBeGreaterThan(0);
      expect(token.lightAlpha).toBeLessThanOrEqual(1);
      expect(typeof token.windowsBlur).toBe("boolean");
      expect(["ultraThin", "thin", "regular", null]).toContain(token.iosMaterial);
    }
  });

  test("orders blur/saturation from liquid down to matte", () => {
    expect(GLASS_MATERIAL_TOKENS.liquid.blurPx).toBeGreaterThan(GLASS_MATERIAL_TOKENS.frosted.blurPx);
    expect(GLASS_MATERIAL_TOKENS.frosted.blurPx).toBeGreaterThan(GLASS_MATERIAL_TOKENS.subtle.blurPx);
    expect(GLASS_MATERIAL_TOKENS.subtle.blurPx).toBeGreaterThan(GLASS_MATERIAL_TOKENS.matte.blurPx);
    expect(GLASS_MATERIAL_TOKENS.liquid.saturate).toBeGreaterThanOrEqual(
      GLASS_MATERIAL_TOKENS.frosted.saturate,
    );
    expect(GLASS_MATERIAL_TOKENS.frosted.saturate).toBeGreaterThanOrEqual(
      GLASS_MATERIAL_TOKENS.subtle.saturate,
    );
    expect(GLASS_MATERIAL_TOKENS.subtle.saturate).toBeGreaterThanOrEqual(
      GLASS_MATERIAL_TOKENS.matte.saturate,
    );
  });

  test("matte tier has zero blur, no native materials, and opaque matte surface", () => {
    expect(GLASS_MATERIAL_TOKENS.matte).toEqual({
      blurPx: 0,
      saturate: 1.0,
      darkAlpha: 0.95,
      lightAlpha: 0.95,
      iosMaterial: null,
      windowsBlur: false,
    });
  });
});


describe("ANIMATED_BG_PRESETS", () => {
  const presets: readonly AnimatedBackgroundPreset[] = [
    "aurora",
    "mesh",
    "ribbon",
    "lava",
    "minimal",
    "static",
    "artwork",
  ];

  test("defines every preset with sane scaling fields", () => {
    for (const preset of presets) {
      const spec = ANIMATED_BG_PRESETS[preset];
      expect(spec).toBeDefined();
      expect(spec.intensityScale).toBeGreaterThan(0);
      expect(spec.intensityScale).toBeLessThanOrEqual(1.5);
      expect(spec.speedScale).toBeGreaterThan(0);
      expect(spec.speedScale).toBeLessThanOrEqual(2);
      expect(spec.driftScale).toBeGreaterThanOrEqual(0);
      expect(spec.blurPx).toBeGreaterThanOrEqual(0);
      expect(typeof spec.staticOnly).toBe("boolean");
    }
  });

  test("only the static preset is staticOnly", () => {
    for (const preset of presets) {
      expect(ANIMATED_BG_PRESETS[preset].staticOnly).toBe(preset === "static");
    }
  });
});

describe("blendKawarpSeeds", () => {
  const from: KawarpSeeds = {
    top_left: "rgba(0, 0, 0, 1)",
    top_right: "rgba(10, 20, 30, 1)",
    bottom_left: "rgba(200, 100, 50, 1)",
    bottom_right: "rgba(255, 255, 255, 1)",
  };
  const to: KawarpSeeds = {
    top_left: "rgba(255, 255, 255, 1)",
    top_right: "rgba(110, 120, 130, 1)",
    bottom_left: "rgba(0, 0, 0, 1)",
    bottom_right: "rgba(0, 0, 0, 1)",
  };

  test("ratio 0 and 1 reproduce endpoints", () => {
    expect(blendKawarpSeeds(from, to, 0)).toEqual(from);
    expect(blendKawarpSeeds(from, to, 1)).toEqual(to);
  });

  test("midpoint interpolates each channel linearly", () => {
    const mid = blendKawarpSeeds(from, to, 0.5);
    expect(mid.top_left).toBe("rgba(128, 128, 128, 1)");
    expect(mid.top_right).toBe("rgba(60, 70, 80, 1)");
    expect(mid.bottom_left).toBe("rgba(100, 50, 25, 1)");
    expect(mid.bottom_right).toBe("rgba(128, 128, 128, 1)");
  });

  test("clamps ratios and never throws on malformed input", () => {
    expect(blendKawarpSeeds(from, to, -3)).toEqual(blendKawarpSeeds(from, to, 0));
    expect(blendKawarpSeeds(from, to, 12)).toEqual(blendKawarpSeeds(from, to, 1));
    expect(blendKawarpSeeds(from, to, Number.NaN)).toEqual(blendKawarpSeeds(from, to, 0));
    const malformed = blendKawarpSeeds(
      { top_left: "nope", top_right: "", bottom_left: "x", bottom_right: "y" },
      to,
      0.5,
    );
    for (const value of Object.values(malformed)) {
      expect(value).toMatch(/^rgba\(\d+, \d+, \d+, 1\)$/);
      expect(value).not.toMatch(HEX_COLOR_RE);
    }
  });
});

describe("extractArtworkSeedsFromRgb", () => {
  const fallback = EDITORIAL_PALETTES.graphite.dark.kawarp_seeds;

  test("returns a fallback copy for empty samples", () => {
    const seeds = extractArtworkSeedsFromRgb([], fallback);
    expect(seeds).toEqual(fallback);
    expect(seeds).not.toBe(fallback);
  });

  test("extracts four hue-bucketed rgba seed colors", () => {
    const seeds = extractArtworkSeedsFromRgb(
      [
        [255, 0, 0],
        [0, 255, 0],
        [0, 255, 255],
        [255, 0, 255],
      ],
      fallback,
    );
    expect(seeds).toEqual({
      top_left: "rgba(255, 0, 0, 1)",
      top_right: "rgba(0, 255, 0, 1)",
      bottom_left: "rgba(0, 255, 255, 1)",
      bottom_right: "rgba(255, 0, 255, 1)",
    });
    for (const value of Object.values(seeds)) {
      expect(value).toMatch(/^rgba\(\d+, \d+, \d+, 1\)$/);
      expect(value).not.toMatch(HEX_COLOR_RE);
    }
  });

  test("averages multiple samples in the same quadrant and fills empty quadrants from fallback", () => {
    const seeds = extractArtworkSeedsFromRgb(
      [
        [200, 0, 0],
        [100, 0, 0],
      ],
      fallback,
    );
    // Average red (150, 0, 0), enriched toward saturation.
    expect(seeds.top_left).toBe("rgba(168, 0, 0, 1)");
    expect(seeds.top_right).toBe(parseColorToRgba(fallback.top_right, 1));
    expect(seeds.bottom_left).toBe(parseColorToRgba(fallback.bottom_left, 1));
    expect(seeds.bottom_right).toBe(parseColorToRgba(fallback.bottom_right, 1));
  });

  test("ignores malformed samples and never throws", () => {
    const seeds = extractArtworkSeedsFromRgb(
      [[Number.NaN, 0, 0] as unknown as readonly [number, number, number]],
      fallback,
    );
    expect(seeds).toEqual({
      top_left: parseColorToRgba(fallback.top_left, 1),
      top_right: parseColorToRgba(fallback.top_right, 1),
      bottom_left: parseColorToRgba(fallback.bottom_left, 1),
      bottom_right: parseColorToRgba(fallback.bottom_right, 1),
    });
  });
});

describe("resolveGlassMaterialToken", () => {
  test("returns the requested tier when frosting is active", () => {
    expect(resolveGlassMaterialToken("liquid", true, false, false)).toEqual(
      GLASS_MATERIAL_TOKENS.liquid,
    );
    expect(resolveGlassMaterialToken("frosted", true, false, false)).toEqual(
      GLASS_MATERIAL_TOKENS.frosted,
    );
    expect(resolveGlassMaterialToken("subtle", true, false, false)).toEqual(
      GLASS_MATERIAL_TOKENS.subtle,
    );
  });

  test("downgrades to matte when frosting is disabled, reduced motion, or opaque fallback", () => {
    expect(resolveGlassMaterialToken("liquid", false, false, false)).toEqual(
      GLASS_MATERIAL_TOKENS.matte,
    );
    expect(resolveGlassMaterialToken("frosted", true, true, false)).toEqual(
      GLASS_MATERIAL_TOKENS.matte,
    );
    expect(resolveGlassMaterialToken("subtle", true, false, true)).toEqual(
      GLASS_MATERIAL_TOKENS.matte,
    );
  });
});

describe("resolveDynamicBackground presets and artwork seeds", () => {
  test("defaults to aurora preset with zero ambient blur and existing math preserved", () => {
    const resolved = resolveFor("browse");
    expect(resolved.preset).toBe("aurora");
    expect(resolved.ambientBlurPx).toBe(0);
    expect(resolved.intensity).toBeCloseTo(0.4, 5);
    expect(resolved.speed).toBeCloseTo(0.55, 5);
  });

  test("applies preset intensity and speed scaling when provided", () => {
    const minimal = resolveFor("browse", { preset: "minimal" });
    expect(minimal.preset).toBe("minimal");
    expect(minimal.intensity).toBeCloseTo(0.4 * ANIMATED_BG_PRESETS.minimal.intensityScale, 5);
    expect(minimal.speed).toBeCloseTo(0.55 * ANIMATED_BG_PRESETS.minimal.speedScale, 5);
  });

  test("static preset forces solid mode and pauses", () => {
    const resolved = resolveFor("immersive", { preset: "static" });
    expect(resolved.mode).toBe("solid");
    expect(resolved.paused).toBe(true);
    expect(resolved.preset).toBe("static");
    expect(resolved.ambientBlurPx).toBe(0);
  });

  test("artwork preset exposes ambient blur while shader mode is active", () => {
    const resolved = resolveFor("browse", { preset: "artwork" });
    expect(resolved.mode).toBe("shader");
    expect(resolved.ambientBlurPx).toBe(ANIMATED_BG_PRESETS.artwork.blurPx);
  });

  test("blends theme seeds toward artwork seeds using artworkBlendPct / 100", () => {
    const theme = studioTheme();
    const artworkSeeds: KawarpSeeds = {
      top_left: "rgba(255, 0, 0, 1)",
      top_right: "rgba(0, 255, 0, 1)",
      bottom_left: "rgba(0, 0, 255, 1)",
      bottom_right: "rgba(255, 255, 0, 1)",
    };
    const resolved = resolveFor("browse", { theme, artworkSeeds });
    expect(resolved.seeds).toEqual(blendKawarpSeeds(theme.tokens.kawarp_seeds, artworkSeeds, 0.96));
    expect(resolved.uniforms.c0).toBe(parseColorToRgba(resolved.seeds.top_left, 1));
  });

  test("respects explicit artworkBlendPct and ignores artwork when seedsOverride is set", () => {
    const theme = studioTheme();
    const artworkSeeds: KawarpSeeds = {
      top_left: "rgba(255, 0, 0, 1)",
      top_right: "rgba(255, 0, 0, 1)",
      bottom_left: "rgba(255, 0, 0, 1)",
      bottom_right: "rgba(255, 0, 0, 1)",
    };
    const full = resolveFor("browse", { theme, artworkSeeds, artworkBlendPct: 100 });
    expect(full.seeds).toEqual(artworkSeeds);

    const override = resolveFor("browse", { theme, artworkSeeds, seedsOverride: theme.tokens.kawarp_seeds });
    expect(override.seeds).toEqual(theme.tokens.kawarp_seeds);
  });
});

describe("resolveDynamicBackground edge-case robustness", () => {
  test("unknown preset keys (including prototype keys) fall back to aurora with finite uniforms", () => {
    for (const badPreset of ["bogus", "toString", "__proto__", "", null]) {
      const resolved = resolveFor("browse", { preset: badPreset as unknown as AnimatedBackgroundPreset });
      expect(resolved.preset).toBe("aurora");
      expect(resolved.ambientBlurPx).toBe(0);
      expect(resolved.intensity).toBeCloseTo(0.4, 5);
      expect(resolved.speed).toBeCloseTo(0.55, 5);
      expect(resolved.brightness).toBeCloseTo(1.0, 5);
      for (const value of Object.values(resolved.uniforms)) {
        if (typeof value === "number") expect(Number.isFinite(value)).toBe(true);
      }
    }
  });

  test("unknown surface values fall back to browse timing and scaling", () => {
    for (const badSurface of ["bogus", "toString", "constructor", ""]) {
      const resolved = resolveDynamicBackground({
        surface: badSurface as unknown as DynamicBackgroundSurface,
        theme: studioTheme(),
      });
      expect(resolved.frameRate).toBe(24);
      expect(resolved.renderScale).toBe(0.5);
      expect(resolved.intensity).toBeCloseTo(0.4, 5);
      expect(resolved.speed).toBeCloseTo(0.55, 5);
    }
  });

  test("non-finite percentages and mix use safe defaults", () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const resolved = resolveFor("browse", {
        backgroundIntensityPct: bad,
        backgroundSpeedPct: bad,
        backgroundBrightnessPct: bad,
        artworkBlendPct: bad,
      });
      expect(resolved.intensity).toBeCloseTo(0.4, 5);
      expect(resolved.speed).toBeCloseTo(0.55, 5);
      expect(resolved.brightness).toBeCloseTo(1.0, 5);
      for (const value of Object.values(resolved.uniforms)) {
        if (typeof value === "number") expect(Number.isFinite(value)).toBe(true);
      }
    }

    const nanMix = resolveFor("browse", { theme: themeWithMix(studioTheme(), Number.NaN) });
    expect(nanMix.intensity).toBeCloseTo(0.5 * 0.25, 5);
  });

  test("intensity, speed and brightness stay within safe bounds across presets, surfaces and extremes", () => {
    const presets: readonly AnimatedBackgroundPreset[] = [
      "aurora",
      "mesh",
      "ribbon",
      "lava",
      "minimal",
      "static",
      "artwork",
    ];
    const surfaces: readonly DynamicBackgroundSurface[] = ["browse", "immersive", "mini"];
    const pcts = [-1000, 0, 1, 100, 400, 1e9];
    for (const surface of surfaces) {
      for (const preset of presets) {
        for (const pct of pcts) {
          const resolved = resolveFor(surface, {
            preset,
            backgroundIntensityPct: pct,
            backgroundSpeedPct: pct,
            backgroundBrightnessPct: pct,
          });
          expect(resolved.intensity).toBeGreaterThanOrEqual(0);
          expect(resolved.intensity).toBeLessThanOrEqual(1);
          expect(resolved.speed).toBeGreaterThanOrEqual(0.05);
          expect(resolved.speed).toBeLessThanOrEqual(4.0);
          expect(resolved.brightness).toBeGreaterThanOrEqual(0.25);
          expect(resolved.brightness).toBeLessThanOrEqual(2.0);
          expect(resolved.ambientBlurPx).toBeGreaterThanOrEqual(0);
          for (const value of Object.values(resolved.uniforms)) {
            if (typeof value === "number") expect(Number.isFinite(value)).toBe(true);
          }
          expect(resolved.fallbackCss).not.toContain("NaN");
          expect(resolved.fallbackCss).not.toContain("Infinity");
          if (preset === "static") {
            expect(resolved.mode).toBe("solid");
            expect(resolved.paused).toBe(true);
            expect(resolved.ambientBlurPx).toBe(0);
          } else {
            expect(resolved.mode).toBe("shader");
            expect(resolved.paused).toBe(false);
          }
        }
      }
    }
  });

  test("windowFocused=false always pauses, even with pauseWhenIdle disabled", () => {
    const resolved = resolveFor("browse", {
      isPlaying: true,
      pauseWhenIdle: false,
      windowFocused: false,
    });
    expect(resolved.mode).toBe("shader");
    expect(resolved.paused).toBe(true);
    expect(resolved.frameRate).toBe(0);
  });

  test("hidden=true always pauses and zeroes frameRate, even when playing and focused", () => {
    const resolved = resolveFor("immersive", {
      isPlaying: true,
      pauseWhenIdle: false,
      windowFocused: true,
      hidden: true,
    });
    expect(resolved.mode).toBe("shader");
    expect(resolved.paused).toBe(true);
    expect(resolved.frameRate).toBe(0);
  });

  test("all paused, idle, reduced-motion, and matte paths burn zero frames and zero ambient blur", () => {
    const idle = resolveFor("browse", { isPlaying: false, preset: "artwork" });
    expect(idle.paused).toBe(true);
    expect(idle.frameRate).toBe(0);

    const reduced = resolveFor("immersive", { theme: studioTheme(true), preset: "artwork" });
    expect(reduced.paused).toBe(true);
    expect(reduced.frameRate).toBe(0);
    expect(reduced.ambientBlurPx).toBe(0);

    const opaque = resolveFor("immersive", {
      theme: buildResolvedTheme("studio", "dark", null, true, false),
      preset: "artwork",
    });
    expect(opaque.ambientBlurPx).toBe(0);

    const mattePaper = resolveFor("browse", { theme: paperTheme(), preset: "artwork" });
    expect(mattePaper.paused).toBe(true);
    expect(mattePaper.frameRate).toBe(0);
    expect(mattePaper.ambientBlurPx).toBe(0);
  });

  test("reducedMotion pauses every non-static preset while keeping preset metadata", () => {
    for (const preset of ["aurora", "mesh", "ribbon", "lava", "minimal", "artwork"] as const) {
      const resolved = resolveFor("immersive", { theme: studioTheme(true), preset });
      expect(resolved.mode).toBe("shader");
      expect(resolved.paused).toBe(true);
      expect(resolved.preset).toBe(preset);
    }
    const solid = resolveFor("immersive", { theme: studioTheme(true), preset: "static" });
    expect(solid.mode).toBe("solid");
    expect(solid.paused).toBe(true);
  });

  test("artworkBlendPct is clamped to 0..100 and ignored without artworkSeeds", () => {
    const theme = studioTheme();
    const artworkSeeds: KawarpSeeds = {
      top_left: "rgba(255, 0, 0, 1)",
      top_right: "rgba(0, 255, 0, 1)",
      bottom_left: "rgba(0, 0, 255, 1)",
      bottom_right: "rgba(255, 255, 0, 1)",
    };
    const none = resolveFor("browse", { theme, artworkBlendPct: 100 });
    expect(none.seeds).toEqual(theme.tokens.kawarp_seeds);

    const low = resolveFor("browse", { theme, artworkSeeds, artworkBlendPct: -50 });
    expect(low.seeds).toEqual(blendKawarpSeeds(theme.tokens.kawarp_seeds, artworkSeeds, 0));

    const high = resolveFor("browse", { theme, artworkSeeds, artworkBlendPct: 500 });
    expect(high.seeds).toEqual(blendKawarpSeeds(theme.tokens.kawarp_seeds, artworkSeeds, 1));
  });

  test("malformed seed strings never throw and emit finite uniforms", () => {
    const resolved = resolveFor("browse", {
      seedsOverride: {
        top_left: "not-a-color",
        top_right: "",
        bottom_left: "rgb(1, 2, 3)",
        bottom_right: "#ffffff",
      },
    });
    expect(resolved.uniforms.c0).toBe("rgba(0, 0, 0, 1)");
    expect(resolved.uniforms.c1).toBe("rgba(0, 0, 0, 1)");
    expect(resolved.uniforms.c2).toBe("rgba(1, 2, 3, 1)");
    expect(resolved.uniforms.c3).toBe("rgba(255, 255, 255, 1)");
    expect(resolved.fallbackCss).toContain("radial-gradient(");
    expect(resolved.fallbackCss).not.toContain("NaN");
  });

  test("non-shader modes zero ambient blur", () => {
    expect(resolveFor("browse", { preset: "artwork", shaderFailed: true }).ambientBlurPx).toBe(0);
    expect(resolveFor("browse", { preset: "artwork", flatBackground: true }).ambientBlurPx).toBe(0);
    expect(resolveFor("browse", { preset: "artwork" }).ambientBlurPx).toBe(
      ANIMATED_BG_PRESETS.artwork.blurPx,
    );
  });
});

describe("resolveGlassMaterialToken edge cases", () => {
  test("unknown tier keys fall back to matte", () => {
    for (const badTier of ["glass", "toString", "__proto__", "", null, undefined]) {
      expect(
        resolveGlassMaterialToken(badTier as unknown as GlassMaterialTier, true, false, false),
      ).toEqual(GLASS_MATERIAL_TOKENS.matte);
    }
  });

  test("reduced motion, opaque fallback, and disabled frosting downgrade every tier to zero-blur matte", () => {
    for (const tier of ["liquid", "frosted", "subtle", "matte"] as const) {
      const reduced = resolveGlassMaterialToken(tier, true, true, false);
      expect(reduced).toEqual(GLASS_MATERIAL_TOKENS.matte);
      expect(reduced.blurPx).toBe(0);
      expect(resolveGlassMaterialToken(tier, true, false, true)).toEqual(GLASS_MATERIAL_TOKENS.matte);
      expect(resolveGlassMaterialToken(tier, false, false, false)).toEqual(GLASS_MATERIAL_TOKENS.matte);
    }
  });

  test("active frost tiers stay within the 28px blur cap and translucent alpha bounds", () => {
    for (const tier of ["liquid", "frosted", "subtle"] as const) {
      const token = resolveGlassMaterialToken(tier, true, false, false);
      expect(token.blurPx).toBeGreaterThanOrEqual(0);
      expect(token.blurPx).toBeLessThanOrEqual(28);
      expect(token.saturate).toBeLessThanOrEqual(2);
      expect(token.darkAlpha).toBeGreaterThan(0);
      expect(token.darkAlpha).toBeLessThanOrEqual(1);
    }
  });
});

describe("selectArtworkPalettePreset edge cases", () => {
  test("unknown and prototype palette ids fall back to graphite", () => {
    for (const bad of ["toString", "constructor", "__proto__", "unknown"]) {
      expect(
        selectArtworkPalettePreset(
          bad as unknown as Parameters<typeof selectArtworkPalettePreset>[0],
          "dark",
        ),
      ).toEqual(EDITORIAL_PALETTES.graphite.dark.kawarp_seeds);
    }
  });
});

describe("static hygiene", () => {
  test("zero raw hex literals in dynamic_background_model.ts and DynamicBackground.tsx", () => {
    for (const relPath of ["dynamic_background_model.ts", "DynamicBackground.tsx"]) {
      const raw = readFileSync(join(MATERIALS_DIR, relPath), "utf8");
      expect(raw.length).toBeGreaterThan(300);
      expect(raw.match(HEX_COLOR_RE) ?? []).toEqual([]);
    }
  });

  test("dynamic_background_model.ts does not import nsh", () => {
    const raw = readFileSync(join(MATERIALS_DIR, "dynamic_background_model.ts"), "utf8");
    expect(raw).not.toMatch(/from\s+["']nsh["']/);
  });

  test("DynamicBackground.tsx has zero key props, zero whiteSpace, zero frostActive lock-in, and wires artwork crossfade", () => {
    const raw = readFileSync(join(MATERIALS_DIR, "DynamicBackground.tsx"), "utf8");
    expect(raw).not.toMatch(/\bkey\s*=\s*[{"']/);
    expect(raw).not.toContain("whiteSpace");
    expect(raw).not.toContain("frostActive");
    expect(raw).toContain("lerpArtworkCrossfade");
    expect(raw).toContain("dynamic-background-kawarp-artwork");
  });

  test("player/DynamicBackground.tsx delegates to materials/DynamicBackground with zero duplicate Shader", () => {
    const playerBg = readFileSync(join(MATERIALS_DIR, "../player/DynamicBackground.tsx"), "utf8");
    expect(playerBg).toContain("../materials/DynamicBackground");
    expect(playerBg).toContain('surface="immersive"');
    expect(playerBg).not.toContain("<Shader");
    expect(playerBg).not.toContain("KAWARP_WGSL");
    expect(playerBg.match(HEX_COLOR_RE) ?? []).toEqual([]);
  });
});

describe("contrast clamping and smooth seed lerp", () => {
  test("relativeLuminance and contrastRatio follow WCAG bounds and stay safe on malformed input", () => {
    expect(relativeLuminance("rgba(0, 0, 0, 1)")).toBeCloseTo(0, 4);
    expect(relativeLuminance("rgba(255, 255, 255, 1)")).toBeCloseTo(1, 4);
    expect(relativeLuminance("not-a-color")).toBe(0);
    expect(contrastRatio("rgba(255, 255, 255, 1)", "rgba(0, 0, 0, 1)")).toBeCloseTo(21, 1);
    expect(contrastRatio("rgba(128, 128, 128, 1)", "rgba(128, 128, 128, 1)")).toBeCloseTo(1, 2);
  });

  test("clampSeedsForContrast enforces >= 4.5:1 on both dark and light foregrounds", () => {
    const bright: KawarpSeeds = {
      top_left: "rgba(255, 255, 255, 1)",
      top_right: "rgba(240, 220, 180, 1)",
      bottom_left: "rgba(180, 255, 220, 1)",
      bottom_right: "rgba(220, 220, 255, 1)",
    };
    const lightInk = "rgba(245, 245, 247, 1)";
    const clampedDark = clampSeedsForContrast(bright, lightInk, 4.5);
    for (const value of Object.values(clampedDark)) {
      expect(value).toMatch(/^rgba\(\d+, \d+, \d+, 1\)$/);
      expect(value).not.toMatch(HEX_COLOR_RE);
      expect(contrastRatio(lightInk, value)).toBeGreaterThanOrEqual(4.5);
    }

    const darkSeeds: KawarpSeeds = {
      top_left: "rgba(10, 10, 14, 1)",
      top_right: "rgba(25, 30, 45, 1)",
      bottom_left: "rgba(40, 10, 20, 1)",
      bottom_right: "rgba(0, 0, 0, 1)",
    };
    const darkInk = "rgba(18, 18, 22, 1)";
    const clampedLight = clampSeedsForContrast(darkSeeds, darkInk, 4.5);
    for (const value of Object.values(clampedLight)) {
      expect(value).toMatch(/^rgba\(\d+, \d+, \d+, 1\)$/);
      expect(contrastRatio(darkInk, value)).toBeGreaterThanOrEqual(4.5);
    }
  });

  test("resolveDynamicBackground applies clampContrast only when opted in", () => {
    const theme = studioTheme();
    const brightArtwork: KawarpSeeds = {
      top_left: "rgba(255, 255, 255, 1)",
      top_right: "rgba(255, 255, 255, 1)",
      bottom_left: "rgba(255, 255, 255, 1)",
      bottom_right: "rgba(255, 255, 255, 1)",
    };
    const unclamped = resolveFor("immersive", {
      theme,
      artworkSeeds: brightArtwork,
      artworkBlendPct: 100,
    });
    expect(unclamped.seeds).toEqual(brightArtwork);
    const clamped = resolveFor("immersive", {
      theme,
      artworkSeeds: brightArtwork,
      artworkBlendPct: 100,
      clampContrast: true,
    });
    expect(clamped.seeds).not.toEqual(unclamped.seeds);
    for (const value of Object.values(clamped.seeds)) {
      expect(contrastRatio(theme.tokens.ink_active, value)).toBeGreaterThanOrEqual(4.5);
    }
    expect(clamped.uniforms.c0).toBe(parseColorToRgba(clamped.seeds.top_left, 1));
    expect(clamped.fallbackCss).toBe(
      buildDynamicBackgroundFallbackCss(clamped.seeds, clamped.foundation, clamped.intensity),
    );
  });

  test("lerpSeedTransition eases over 600ms and snaps instantly for reduced motion", () => {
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
    expect(SEED_TRANSITION_DURATION_MS).toBe(600);

    const start = lerpSeedTransition(from, to, 0);
    expect(start.done).toBe(false);
    expect(start.progress).toBe(0);
    expect(start.seeds).toEqual(from);

    const mid = lerpSeedTransition(from, to, 300);
    expect(mid.done).toBe(false);
    expect(mid.progress).toBeCloseTo(0.5, 4);
    expect(mid.seeds.top_left).toBe("rgba(175, 88, 44, 1)");

    for (const elapsed of [600, 601, 10_000]) {
      const end = lerpSeedTransition(from, to, elapsed);
      expect(end.done).toBe(true);
      expect(end.progress).toBe(1);
      expect(end.seeds).toEqual(to);
    }

    const snapped = lerpSeedTransition(from, to, 120, 600, true);
    expect(snapped.done).toBe(true);
    expect(snapped.progress).toBe(1);
    expect(snapped.seeds).toEqual(to);

    const badElapsed = lerpSeedTransition(from, to, Number.NaN);
    expect(badElapsed.done).toBe(false);
    expect(badElapsed.progress).toBe(0);
    expect(badElapsed.seeds).toEqual(from);
  });
});

describe("preset transition smoothness across all presets", () => {
  test("each preset resolves finite, bounded transition endpoints on every surface", () => {
    ALL_PRESETS.forEach((preset, index) => {
      const artworkSeeds = selectArtworkPalettePreset(
        PALETTE_IDS[index % PALETTE_IDS.length],
        "light",
      );
      for (const surface of ALL_SURFACES) {
        const resolved = resolveFor(surface, {
          preset,
          artworkSeeds,
          artworkBlendPct: 100,
        });
        expect(resolved.preset).toBe(preset);
        expectTransitionSeedsValid(resolved.seeds);
        for (const value of Object.values(resolved.uniforms)) {
          if (typeof value === "number") expect(Number.isFinite(value)).toBe(true);
        }
        if (preset === "static") {
          expect(resolved.mode).toBe("solid");
          expect(resolved.paused).toBe(true);
        } else {
          expect(resolved.mode).toBe("shader");
          expect(resolved.ambientBlurPx).toBe(ANIMATED_BG_PRESETS[preset].blurPx);
        }
      }
    });
  });

  test("theme-to-artwork seed transitions are monotonic, continuous, overshoot-free, and land on target for every preset", () => {
    const steps = 20;
    ALL_PRESETS.forEach((preset, index) => {
      const fromSeeds = selectArtworkPalettePreset(PALETTE_IDS[index % PALETTE_IDS.length], "dark");
      const toSeeds = selectArtworkPalettePreset(
        PALETTE_IDS[(index + 3) % PALETTE_IDS.length],
        "light",
      );
      const endCanonical = blendKawarpSeeds(fromSeeds, toSeeds, 1);
      for (const surface of ALL_SURFACES) {
        const fromResolved = resolveFor(surface, {
          preset,
          artworkSeeds: fromSeeds,
          artworkBlendPct: 100,
        });
        const toResolved = resolveFor(surface, {
          preset,
          artworkSeeds: toSeeds,
          artworkBlendPct: 100,
        });
        const from = fromResolved.seeds;
        const to = toResolved.seeds;
        const startCanonical = blendKawarpSeeds(from, to, 0);
        const targetCanonical = blendKawarpSeeds(from, to, 1);
        expect(targetCanonical).toEqual(endCanonical);

        const ranges = SEED_KEYS.map((key) => {
          const startRgb = rgbaChannels(startCanonical[key]);
          const endRgb = rgbaChannels(targetCanonical[key]);
          return [0, 1, 2].map((channel) => Math.abs(endRgb[channel]! - startRgb[channel]!));
        });

        let prev = lerpSeedTransition(from, to, 0);
        expect(prev.done).toBe(false);
        expect(prev.progress).toBe(0);
        expect(prev.seeds).toEqual(startCanonical);
        expectTransitionSeedsValid(prev.seeds);

        for (let step = 1; step <= steps; step += 1) {
          const elapsed = (SEED_TRANSITION_DURATION_MS * step) / steps;
          const frame = lerpSeedTransition(from, to, elapsed);
          expect(frame.progress).toBeGreaterThanOrEqual(prev.progress);
          expect(frame.progress).toBeCloseTo(step / steps, 4);
          expect(frame.done).toBe(step === steps);
          expectTransitionSeedsValid(frame.seeds);

          SEED_KEYS.forEach((key, keyIndex) => {
            const startRgb = rgbaChannels(startCanonical[key]);
            const endRgb = rgbaChannels(targetCanonical[key]);
            const prevRgb = rgbaChannels(prev.seeds[key]);
            const currRgb = rgbaChannels(frame.seeds[key]);
            for (let channel = 0; channel < 3; channel += 1) {
              const startValue = startRgb[channel]!;
              const endValue = endRgb[channel]!;
              const prevValue = prevRgb[channel]!;
              const currValue = currRgb[channel]!;
              const low = Math.min(startValue, endValue);
              const high = Math.max(startValue, endValue);
              expect(currValue).toBeGreaterThanOrEqual(low);
              expect(currValue).toBeLessThanOrEqual(high);
              if (endValue >= startValue) {
                expect(currValue).toBeGreaterThanOrEqual(prevValue);
              } else {
                expect(currValue).toBeLessThanOrEqual(prevValue);
              }
              const maxStepDelta = Math.ceil((ranges[keyIndex]![channel]! * 3) / steps) + 1;
              expect(Math.abs(currValue - prevValue)).toBeLessThanOrEqual(maxStepDelta);
            }
          });
          prev = frame;
        }

        expect(prev.done).toBe(true);
        expect(prev.progress).toBe(1);
        expect(prev.seeds).toEqual(targetCanonical);
      }
    });
  });

  test("every preset follows the same 600ms cubic ease-out curve", () => {
    const from = SOLID_BLACK;
    ALL_PRESETS.forEach((preset, index) => {
      const resolved = resolveFor("immersive", {
        preset,
        artworkSeeds: selectArtworkPalettePreset(PALETTE_IDS[index % PALETTE_IDS.length], "light"),
        artworkBlendPct: 100,
      });
      expect(resolved.preset).toBe(preset);
      const to = resolved.seeds;
      const samples: readonly (readonly [number, number])[] = [
        [150, 1 - Math.pow(0.75, 3)],
        [300, 1 - Math.pow(0.5, 3)],
        [450, 1 - Math.pow(0.25, 3)],
      ];
      for (const [elapsed, eased] of samples) {
        const frame = lerpSeedTransition(from, to, elapsed);
        expect(frame.done).toBe(false);
        expect(frame.progress).toBeCloseTo(elapsed / SEED_TRANSITION_DURATION_MS, 4);
        expect(frame.seeds).toEqual(blendKawarpSeeds(from, to, eased));
      }
    });
  });

  test("jittered and repeated rAF timestamps stay stable and monotonic for every preset", () => {
    const timings = [0, 0, 7, 16.7, 16.7, 33.4, 120, 120.1, 300, 599.9, 600, 900];
    ALL_PRESETS.forEach((preset, index) => {
      const from = selectArtworkPalettePreset(PALETTE_IDS[index % PALETTE_IDS.length], "dark");
      const to = selectArtworkPalettePreset(
        PALETTE_IDS[(index + 2) % PALETTE_IDS.length],
        "light",
      );
      for (const surface of ALL_SURFACES) {
        const resolved = resolveFor(surface, { preset });
        expect(resolved.preset).toBe(preset);
        let prevProgress = -1;
        let prevElapsed = Number.NaN;
        let prevSeeds: KawarpSeeds | null = null;
        for (const elapsed of timings) {
          const frame = lerpSeedTransition(from, to, elapsed);
          expectTransitionSeedsValid(frame.seeds);
          expect(frame.progress).toBeGreaterThanOrEqual(prevProgress);
          expect(frame.done).toBe(elapsed >= SEED_TRANSITION_DURATION_MS);
          if (prevSeeds !== null && elapsed === prevElapsed) {
            expect(frame.seeds).toEqual(prevSeeds);
          }
          prevProgress = frame.progress;
          prevElapsed = elapsed;
          prevSeeds = frame.seeds;
        }
      }
    });
  });

  test("switching between every ordered preset pair is retargetable without overshoot", () => {
    const retarget = selectArtworkPalettePreset("graphite", "dark");
    for (const surface of ALL_SURFACES) {
      ALL_PRESETS.forEach((fromPreset, fromIndex) => {
        ALL_PRESETS.forEach((toPreset, toIndex) => {
          const fromResolved = resolveFor(surface, {
            preset: fromPreset,
            artworkSeeds: selectArtworkPalettePreset(
              PALETTE_IDS[fromIndex % PALETTE_IDS.length],
              "dark",
            ),
            artworkBlendPct: 100,
          });
          const toResolved = resolveFor(surface, {
            preset: toPreset,
            artworkSeeds: selectArtworkPalettePreset(
              PALETTE_IDS[toIndex % PALETTE_IDS.length],
              "light",
            ),
            artworkBlendPct: 100,
          });
          expect(fromResolved.preset).toBe(fromPreset);
          expect(toResolved.preset).toBe(toPreset);
          expectTransitionSeedsValid(fromResolved.seeds);
          expectTransitionSeedsValid(toResolved.seeds);

          for (const [preset, resolved] of [
            [fromPreset, fromResolved],
            [toPreset, toResolved],
          ] as const) {
            if (preset === "static") {
              expect(resolved.mode).toBe("solid");
              expect(resolved.paused).toBe(true);
              expect(resolved.ambientBlurPx).toBe(0);
            } else {
              expect(resolved.mode).toBe("shader");
              expect(resolved.ambientBlurPx).toBe(ANIMATED_BG_PRESETS[preset].blurPx);
            }
          }

          const mid = lerpSeedTransition(fromResolved.seeds, toResolved.seeds, 300);
          expect(mid.done).toBe(false);
          expect(mid.progress).toBe(0.5);
          expectTransitionSeedsValid(mid.seeds);

          const retargeted = lerpSeedTransition(mid.seeds, retarget, 120);
          expect(retargeted.done).toBe(false);
          expect(retargeted.progress).toBeCloseTo(0.2, 4);
          expectTransitionSeedsValid(retargeted.seeds);

          const completed = lerpSeedTransition(mid.seeds, retarget, 600);
          expect(completed.done).toBe(true);
          expect(completed.progress).toBe(1);
          expect(completed.seeds).toEqual(blendKawarpSeeds(mid.seeds, retarget, 1));
        });
      });
    }
  });

  test("reduced motion and malformed timings snap or clamp defined for every preset and surface", () => {
    ALL_PRESETS.forEach((preset, index) => {
      const artworkSeeds = selectArtworkPalettePreset(PALETTE_IDS[index % PALETTE_IDS.length], "light");
      for (const surface of ALL_SURFACES) {
        const resolved = resolveFor(surface, { preset, artworkSeeds, artworkBlendPct: 100 });
        expect(resolved.preset).toBe(preset);
        const from = SOLID_BLACK;
        const targetCanonical = blendKawarpSeeds(from, resolved.seeds, 1);
        const startCanonical = blendKawarpSeeds(from, resolved.seeds, 0);

        const snaps = [
          lerpSeedTransition(from, resolved.seeds, 0, 600, true),
          lerpSeedTransition(from, resolved.seeds, 120, 600, true),
          lerpSeedTransition(from, resolved.seeds, 600, 600, true),
          lerpSeedTransition(from, resolved.seeds, 120, 0),
          lerpSeedTransition(from, resolved.seeds, 120, -100),
          lerpSeedTransition(from, resolved.seeds, 120, Number.NaN),
          lerpSeedTransition(from, resolved.seeds, 120, Number.POSITIVE_INFINITY),
        ];
        for (const frame of snaps) {
          expect(frame.done).toBe(true);
          expect(frame.progress).toBe(1);
          expect(frame.seeds).toEqual(targetCanonical);
        }

        for (const badElapsed of [
          Number.NaN,
          Number.POSITIVE_INFINITY,
          Number.NEGATIVE_INFINITY,
          -50,
        ]) {
          const frame = lerpSeedTransition(from, resolved.seeds, badElapsed);
          expect(frame.done).toBe(false);
          expect(frame.progress).toBe(0);
          expect(frame.seeds).toEqual(startCanonical);
          expectTransitionSeedsValid(frame.seeds);
        }
      }
    });
  });
});

describe("worst-case luminance clamping across all presets", () => {
  test("clampSeedsForContrast enforces 4.5:1 for worst-case seeds and mid-luminance foregrounds", () => {
    const foregrounds = [
      "rgba(255, 255, 255, 1)",
      "rgba(0, 0, 0, 1)",
      "rgba(245, 245, 247, 1)",
      "rgba(24, 23, 21, 1)",
      "rgba(128, 128, 128, 1)",
      "rgba(118, 118, 118, 1)",
      "rgba(119, 119, 119, 1)",
    ];
    const seedCases: readonly KawarpSeeds[] = [
      SOLID_WHITE,
      SOLID_BLACK,
      MID_GREY,
      {
        top_left: "rgba(254, 254, 254, 1)",
        top_right: "rgba(1, 1, 1, 1)",
        bottom_left: "rgba(255, 0, 0, 1)",
        bottom_right: "rgba(0, 0, 255, 1)",
      },
    ];
    for (const foreground of foregrounds) {
      for (const seeds of seedCases) {
        const clamped = clampSeedsForContrast(seeds, foreground, 4.5);
        for (const key of SEED_KEYS) {
          const value = clamped[key];
          expect(value).toMatch(/^rgba\(\d+, \d+, \d+, 1\)$/);
          expect(value).not.toMatch(HEX_COLOR_RE);
          expect(contrastRatio(foreground, value)).toBeGreaterThanOrEqual(4.5);
        }
        expect(clampSeedsForContrast(clamped, foreground, 4.5)).toEqual(clamped);
      }
    }
  });

  test("every grayscale foreground can be clamped to 4.5:1 from both pure endpoints", () => {
    const values = new Set<number>([117, 118, 119, 120, 128]);
    for (let value = 0; value <= 255; value += 5) values.add(value);
    for (const value of values) {
      const foreground = `rgba(${value}, ${value}, ${value}, 1)`;
      for (const seeds of [SOLID_WHITE, SOLID_BLACK]) {
        const clamped = clampSeedsForContrast(seeds, foreground, 4.5);
        for (const key of SEED_KEYS) {
          expect(contrastRatio(foreground, clamped[key])).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  test("extreme minContrast clamps to 1..21 and impossible targets fall back to the best pure endpoint", () => {
    const midGrey = "rgba(128, 128, 128, 1)";
    const impossible = clampSeedsForContrast(SOLID_WHITE, midGrey, 21);
    for (const key of SEED_KEYS) {
      expect(impossible[key]).toBe("rgba(0, 0, 0, 1)");
    }
    expect(contrastRatio(midGrey, "rgba(0, 0, 0, 1)")).toBeGreaterThan(
      contrastRatio(midGrey, "rgba(255, 255, 255, 1)"),
    );
    expect(contrastRatio(midGrey, impossible.top_left)).toBeCloseTo(
      contrastRatio(midGrey, "rgba(0, 0, 0, 1)"),
      6,
    );

    const whiteFgCeiling = clampSeedsForContrast(SOLID_WHITE, "rgba(255, 255, 255, 1)", 21);
    for (const key of SEED_KEYS) {
      expect(whiteFgCeiling[key]).toBe("rgba(0, 0, 0, 1)");
    }

    const canonicalWhite = blendKawarpSeeds(SOLID_WHITE, SOLID_WHITE, 0);
    expect(clampSeedsForContrast(SOLID_WHITE, "rgba(255, 255, 255, 1)", 0)).toEqual(canonicalWhite);
    expect(clampSeedsForContrast(SOLID_WHITE, "rgba(255, 255, 255, 1)", -500)).toEqual(
      canonicalWhite,
    );
    expect(clampSeedsForContrast(SOLID_WHITE, "rgba(255, 255, 255, 1)", Number.NaN)).toEqual(
      clampSeedsForContrast(SOLID_WHITE, "rgba(255, 255, 255, 1)", 4.5),
    );
    expect(clampSeedsForContrast(SOLID_WHITE, "rgba(255, 255, 255, 1)", 1e6)).toEqual(
      clampSeedsForContrast(SOLID_WHITE, "rgba(255, 255, 255, 1)", 21),
    );

    for (const badForeground of ["not-a-color", "", "rgba()", "???"]) {
      const clamped = clampSeedsForContrast(
        { top_left: "nope", top_right: "", bottom_left: "x", bottom_right: "y" },
        badForeground,
        4.5,
      );
      for (const key of SEED_KEYS) {
        expect(clamped[key]).toMatch(/^rgba\(\d+, \d+, \d+, 1\)$/);
        expect(clamped[key]).not.toMatch(HEX_COLOR_RE);
      }
    }
  });

  test("every editorial palette seed is contrast-safe for both polarities once clamped across extremes", () => {
    const paletteIds = Object.keys(EDITORIAL_PALETTES) as (keyof typeof EDITORIAL_PALETTES)[];
    for (const paletteId of paletteIds) {
      for (const polarity of ["dark", "light"] as const) {
        const scheme = EDITORIAL_PALETTES[paletteId][polarity];
        const inputs: KawarpSeeds[] = [
          scheme.kawarp_seeds,
          SOLID_WHITE,
          SOLID_BLACK,
          MID_GREY,
          blendKawarpSeeds(scheme.kawarp_seeds, SOLID_WHITE, 0.5),
          blendKawarpSeeds(scheme.kawarp_seeds, SOLID_BLACK, 0.5),
        ];
        for (const input of inputs) {
          const clamped = clampSeedsForContrast(input, scheme.ink_active, 4.5);
          for (const key of SEED_KEYS) {
            expect(clamped[key]).toMatch(/^rgba\(\d+, \d+, \d+, 1\)$/);
            expect(clamped[key]).not.toMatch(HEX_COLOR_RE);
            expect(contrastRatio(scheme.ink_active, clamped[key])).toBeGreaterThanOrEqual(4.5);
          }
          expect(clampSeedsForContrast(clamped, scheme.ink_active, 4.5)).toEqual(clamped);
        }
      }
    }
  });

  test("clampContrast keeps every preset readable for worst-case artwork on dark and light themes", () => {
    const themes = [studioTheme(), paperTheme()];
    const artworks: readonly KawarpSeeds[] = [
      SOLID_WHITE,
      SOLID_BLACK,
      MID_GREY,
      {
        top_left: "rgba(255, 0, 0, 1)",
        top_right: "rgba(0, 255, 0, 1)",
        bottom_left: "rgba(0, 0, 255, 1)",
        bottom_right: "rgba(255, 255, 0, 1)",
      },
    ];
    for (const theme of themes) {
      for (const surface of ALL_SURFACES) {
        for (const preset of ALL_PRESETS) {
          for (const artworkSeeds of artworks) {
            for (const blendPct of [0, 45, 100]) {
              const resolved = resolveFor(surface, {
                theme,
                preset,
                artworkSeeds,
                artworkBlendPct: blendPct,
                clampContrast: true,
              });
              expect(resolved.preset).toBe(preset);
              for (const key of SEED_KEYS) {
                const value = resolved.seeds[key];
                expect(value).toMatch(/^rgba\(\d+, \d+, \d+, 1\)$/);
                expect(value).not.toMatch(HEX_COLOR_RE);
                expect(contrastRatio(theme.tokens.ink_active, value)).toBeGreaterThanOrEqual(4.5);
              }
              expect(resolved.uniforms.c0).toBe(parseColorToRgba(resolved.seeds.top_left, 1));
              expect(resolved.uniforms.c1).toBe(parseColorToRgba(resolved.seeds.top_right, 1));
              expect(resolved.uniforms.c2).toBe(parseColorToRgba(resolved.seeds.bottom_left, 1));
              expect(resolved.uniforms.c3).toBe(parseColorToRgba(resolved.seeds.bottom_right, 1));
              expect(resolved.fallbackCss).toContain("radial-gradient(");
              expect(resolved.fallbackCss).not.toContain("NaN");
              expect(resolved.fallbackCss).not.toContain("Infinity");
              expect(resolved.fallbackCss).not.toMatch(HEX_COLOR_RE);
            }
          }
        }
      }
    }
  });
});

describe("reduced-motion and tier fallback across all core themes", () => {
  function resolveThemeWith(
    themeId: (typeof ALL_THEMES)[number]["id"],
    appearanceMode: "dark" | "light",
    opts: {
      readonly bgMode?: "Solid" | "AccentGradient" | "CoverStatic" | "CoverFullbleed" | "Kawarp";
      readonly tier?: RenderTier;
      readonly reducedMotion?: boolean;
      readonly opaqueFallback?: boolean;
    } = {},
  ): ResolvedTheme {
    const def = findThemeById(themeId);
    const bgMode = opts.bgMode ?? "Kawarp";
    return resolveTheme({
      themeId,
      appearanceMode,
      systemPolarity: appearanceMode,
      customizer: {
        ...def.preset,
        appearance: appearanceMode,
        browse: { ...def.preset.browse, bg_mode: bgMode },
        immersive: { ...def.preset.immersive, bg_mode: bgMode },
      },
      artworkPaletteId: null,
      preferredRenderTier: opts.tier ?? "TierA:KawarpMesh",
      opaqueFallback: opts.opaqueFallback ?? false,
      reducedMotion: opts.reducedMotion ?? false,
    });
  }

  test("reduced motion downgrades TierA/TierB to TierC for every core theme", () => {
    for (const theme of ALL_THEMES) {
      const appearance = theme.hasDark ? "dark" : "light";
      for (const tier of ["TierA:KawarpMesh", "TierB:FieldTexture"] as const) {
        const still = resolveThemeWith(theme.id, appearance, { tier, reducedMotion: false });
        expect(still.renderTier, theme.id).toBe(tier);
        const reduced = resolveThemeWith(theme.id, appearance, { tier, reducedMotion: true });
        expect(reduced.renderTier, theme.id).toBe("TierC:StaticArtwork");
        expect(reduced.reducedMotion, theme.id).toBe(true);
      }
    }
  });

  test("reduced motion pauses the dynamic background for every theme, surface and preset", () => {
    for (const theme of ALL_THEMES) {
      const appearance = theme.hasDark ? "dark" : "light";
      const reduced = resolveThemeWith(theme.id, appearance, { reducedMotion: true });
      for (const surface of ALL_SURFACES) {
        for (const preset of ALL_PRESETS) {
          const resolved = resolveDynamicBackground({
            surface,
            theme: reduced,
            preset,
            isPlaying: true,
            windowFocused: true,
            animatedBackground: true,
            pauseWhenIdle: false,
          });
          const label = `${theme.id}:${surface}:${preset}`;
          expect(resolved.paused, label).toBe(true);
          expect(resolved.frameRate, label).toBe(0);
          expect(resolved.ambientBlurPx, label).toBe(0);
          if (preset === "static") {
            expect(resolved.mode, label).toBe("solid");
          } else {
            expect(resolved.mode, label).toBe("shader");
          }
          expect(resolved.fallbackCss, label).not.toMatch(/NaN|Infinity/);
          for (const value of Object.values(resolved.uniforms)) {
            if (typeof value === "number") expect(Number.isFinite(value), label).toBe(true);
          }
        }
      }
    }
  });

  test("solid, gradient and cover tier fallbacks map to paused non-shader modes for every theme", () => {
    for (const theme of ALL_THEMES) {
      const appearance = theme.hasDark ? "dark" : "light";

      const solid = resolveThemeWith(theme.id, appearance, { bgMode: "Solid" });
      expect(solid.renderTier, theme.id).toBe("TierE:SolidFoundation");
      for (const surface of ALL_SURFACES) {
        const resolved = resolveDynamicBackground({
          surface,
          theme: solid,
          preset: "aurora",
          isPlaying: true,
          windowFocused: true,
          pauseWhenIdle: false,
        });
        expect(resolved.mode, theme.id).toBe("solid");
        expect(resolved.paused, theme.id).toBe(true);
        expect(resolved.ambientBlurPx, theme.id).toBe(0);
      }

      const gradient = resolveThemeWith(theme.id, appearance, { bgMode: "AccentGradient" });
      expect(gradient.renderTier, theme.id).toBe("TierD:AnalyticalGradient");
      const gradientResolved = resolveDynamicBackground({
        surface: "immersive",
        theme: gradient,
        preset: "aurora",
        isPlaying: true,
        windowFocused: true,
        pauseWhenIdle: false,
      });
      expect(gradientResolved.mode, theme.id).toBe("gradient");
      expect(gradientResolved.paused, theme.id).toBe(true);
      expect(gradientResolved.ambientBlurPx, theme.id).toBe(0);

      const cover = resolveThemeWith(theme.id, appearance, {
        bgMode: "CoverStatic",
        tier: "TierA:KawarpMesh",
      });
      expect(cover.renderTier, theme.id).toBe("TierC:StaticArtwork");
      const coverResolved = resolveDynamicBackground({
        surface: "immersive",
        theme: cover,
        preset: "aurora",
        isPlaying: true,
        windowFocused: true,
        pauseWhenIdle: false,
      });
      expect(coverResolved.mode, theme.id).toBe("gradient");
      expect(coverResolved.paused, theme.id).toBe(true);
      expect(coverResolved.ambientBlurPx, theme.id).toBe(0);
    }
  });

  test("reduced motion forces every glass material tier to zero-blur matte for every core theme", () => {
    const tiers: readonly GlassMaterialTier[] = ["liquid", "frosted", "subtle", "matte"];
    for (const theme of ALL_THEMES) {
      const appearance = theme.hasDark ? "dark" : "light";
      const reduced = resolveThemeWith(theme.id, appearance, { reducedMotion: true });
      expect(reduced.reducedMotion, theme.id).toBe(true);
      for (const tier of tiers) {
        const material = resolveGlassMaterialToken(
          tier,
          true,
          reduced.reducedMotion,
          reduced.opaqueFallback,
        );
        expect(material, `${theme.id}:${tier}`).toEqual(GLASS_MATERIAL_TOKENS.matte);
        expect(material.blurPx, `${theme.id}:${tier}`).toBe(0);
      }
      expect(reduced.glass.VirtualRow.blurDp, theme.id).toBe(0);
      expect(reduced.glass.VirtualRow.alpha, theme.id).toBe(1);
      expect(reduced.glass.AlbumTile.blurDp, theme.id).toBe(0);
      expect(reduced.glass.AlbumTile.alpha, theme.id).toBe(1);
    }
  });

  test("reduced motion collapses every glass layer to zero-blur matte for every core theme", () => {
    const platform = { os: "macos", version: "26.0" };
    for (const theme of ALL_THEMES) {
      const appearance = theme.hasDark ? "dark" : "light";
      const reduced = buildResolvedTheme(theme.id, appearance, null, false, true);
      expect(reduced.reducedMotion, theme.id).toBe(true);
      for (const layer of Object.keys(reduced.glass) as (keyof ResolvedTheme["glass"])[]) {
        const label = `${theme.id}:${layer}`;
        expect(reduced.glass[layer].blurDp, label).toBe(0);
        expect(reduced.glass[layer].frostActive, label).toBe(false);
        const props = glassProps(reduced, layer, 16, undefined, platform);
        expect(props.ios, label).toBeUndefined();
        expect(props.windows, label).toBeUndefined();
        expect(props.style.backgroundColor, label).toBe(
          parseColorToRgba(reduced.tokens.surface, 0.95),
        );
        expect(props.style.backdropFilter, label).toBeUndefined();
        expect(props.style.glassEffect, label).toBeUndefined();
        expect(props.style.glassTintColor, label).toBeUndefined();
      }
      const bottomNav = glassProps(reduced, "BottomNav", 16, undefined, platform);
      expect(bottomNav.ios, theme.id).toBeUndefined();
      expect(bottomNav.windows, theme.id).toBeUndefined();
      expect(bottomNav.style.backgroundColor, theme.id).toBe(
        parseColorToRgba(reduced.tokens.surface, 0.95),
      );
      expect(bottomNav.style.backdropFilter, theme.id).toBeUndefined();
    }
  });

  test("non-reduced dark glass stays frosted while opaque fallback collapses it", () => {
    const still = resolveThemeWith("studio", "dark", { reducedMotion: false });
    expect(still.glass.Dock.frostActive).toBe(true);
    expect(still.glass.Dock.blurDp).toBeGreaterThan(0);

    const opaque = resolveThemeWith("studio", "dark", { opaqueFallback: true });
    expect(opaque.opaqueFallback).toBe(true);
    for (const [layer, material] of Object.entries(opaque.glass)) {
      expect(material.blurDp, layer).toBe(0);
      expect(material.frostActive, layer).toBe(false);
    }
  });
});

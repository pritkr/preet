import { describe, expect, test } from "bun:test";
import {
  ALL_THEMES,
  EDITORIAL_PALETTES,
  resolveRenderTier,
  resolveTheme,
  type BgMode,
  type RenderTier,
} from "./themes";
import {
  KAWARP_WGSL,
  buildAmbientGradientCss,
  parseColorToRgba,
} from "./kawarp_shader";

function parseRgbaMatches(css: string): Array<[number, number, number, number]> {
  const matches = [...css.matchAll(/rgba\(\s*([^,]+),\s*([^,]+),\s*([^,]+),\s*([^)]+)\s*\)/g)];
  return matches.map((m) => [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])]);
}

describe("KAWARP_WGSL", () => {
  test("declares required Uniforms struct fields", () => {
    const structMatch = /struct\s+Uniforms\s*\{([\s\S]*?)\};/.exec(KAWARP_WGSL);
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
      "_pad: vec2f,",
    ]) {
      expect(body).toContain(field);
    }
  });

  test("contains enrich_seed, smoothstep, and 8-bit dither", () => {
    expect(KAWARP_WGSL).toContain("fn enrich_seed(");
    expect(KAWARP_WGSL).toContain("enrich_seed(");
    expect(KAWARP_WGSL).toContain("smoothstep(");
    expect(KAWARP_WGSL).toContain("(1.0 / 255.0)");
  });
});

describe("parseColorToRgba", () => {
  test("parses #RGB, #RRGGBB, rgb(), and rgba() with clamped alpha", () => {
    expect(parseColorToRgba("#0fa", 0.5)).toBe("rgba(0, 255, 170, 0.5)");
    expect(parseColorToRgba("  #1a2B3c  ", 0.123456)).toBe("rgba(26, 43, 60, 0.1235)");
    expect(parseColorToRgba("rgb(12, 34, 56)", 1.5)).toBe("rgba(12, 34, 56, 1)");
    expect(parseColorToRgba("rgba(300, -10, 127.6, 0.2)", -0.5)).toBe("rgba(255, 0, 128, 0)");
  });

  test("handles non-finite alpha and malformed or non-string inputs without throwing", () => {
    const cases: Array<[unknown, number]> = [
      ["", Number.NaN],
      ["#12", Number.POSITIVE_INFINITY],
      ["#zzzzzz", Number.NEGATIVE_INFINITY],
      ["hsl(120, 100%, 50%)", 0.4],
      ["not-a-color", 0.8],
      [null, 0.5],
      [undefined, 0.5],
    ];

    for (const [input, alpha] of cases) {
      const result = parseColorToRgba(input as string, alpha);
      const tuples = parseRgbaMatches(result);
      expect(tuples.length).toBe(1);
      const [r, g, b, a] = tuples[0];
      expect(Number.isFinite(r) && r >= 0 && r <= 255).toBe(true);
      expect(Number.isFinite(g) && g >= 0 && g <= 255).toBe(true);
      expect(Number.isFinite(b) && b >= 0 && b <= 255).toBe(true);
      expect(Number.isFinite(a) && a >= 0 && a <= 1).toBe(true);
    }
  });
});

describe("buildAmbientGradientCss", () => {
  test("produces NSH-compatible linear-gradient without radial-gradient for dark and light palettes", () => {
    const darkCss = buildAmbientGradientCss("#1e2a4a", "#5a2a6b", "#090b10");
    const lightCss = buildAmbientGradientCss("#d8e4ff", "#ffe2ef", "#f7f8fb");

    for (const css of [darkCss, lightCss]) {
      expect(css.startsWith("linear-gradient(135deg, ")).toBe(true);
      expect(css.endsWith(" 100%)")).toBe(true);
      expect(css).not.toContain("radial-gradient(");

      const tuples = parseRgbaMatches(css);
      expect(tuples.length).toBe(3);
      for (const [r, g, b, a] of tuples) {
        expect(Number.isFinite(r) && r >= 0 && r <= 255).toBe(true);
        expect(Number.isFinite(g) && g >= 0 && g <= 255).toBe(true);
        expect(Number.isFinite(b) && b >= 0 && b <= 255).toBe(true);
        expect(Number.isFinite(a) && a >= 0 && a <= 1).toBe(true);
      }
    }

    expect(darkCss).not.toBe(lightCss);
  });

  test("handles malformed and edge-case inputs safely without throwing", () => {
    const css = buildAmbientGradientCss("", "invalid", "#12345");
    expect(css.startsWith("linear-gradient(")).toBe(true);
    expect(css).not.toContain("radial-gradient(");
    expect(css).toBe(
      "linear-gradient(135deg, rgba(0, 0, 0, 0.42) 0%, rgba(0, 0, 0, 0.94) 52%, rgba(0, 0, 0, 0.36) 100%)"
    );
  });

  test("cannot be CSS-injected through color inputs", () => {
    const css = buildAmbientGradientCss("red) !important; x", "url(javascript:1)", "#fff}");
    expect(css.startsWith("linear-gradient(135deg, ")).toBe(true);
    expect(css).not.toContain("!important");
    expect(css).not.toContain("javascript");
    expect(css.endsWith(" 100%)")).toBe(true);
  });
});

describe("parseColorToRgba edge contracts", () => {
  test("explicit alpha argument wins and string alpha is ignored (documented behavior)", () => {
    expect(parseColorToRgba("rgba(10, 20, 30, 0.9)", 0.5)).toBe("rgba(10, 20, 30, 0.5)");
    expect(parseColorToRgba("rgb(1, 2, 3, 0.9)", 0.25)).toBe("rgba(1, 2, 3, 0.25)");
  });

  test("unsupported color syntaxes fall back to black with the given alpha instead of throwing", () => {
    const unsupported = [
      "#1234",
      "#1a2b3c80",
      "#1234567",
      "rgb(100%, 0%, 0%)",
      "rgb(12 34 56)",
      "rgb(1e2, 0, 0)",
      "rgb(5., 0, 0)",
    ];
    for (const input of unsupported) {
      expect(parseColorToRgba(input, 0.5)).toBe("rgba(0, 0, 0, 0.5)");
    }
  });

  test("alpha is clamped, rounded at 4 decimals, and non-finite alpha clamps to 0", () => {
    expect(parseColorToRgba("#fff", Number.POSITIVE_INFINITY)).toBe("rgba(255, 255, 255, 0)");
    expect(parseColorToRgba("#fff", Number.NaN)).toBe("rgba(255, 255, 255, 0)");
    expect(parseColorToRgba("#fff", 1e308)).toBe("rgba(255, 255, 255, 1)");
    expect(parseColorToRgba("#fff", -0.00001)).toBe("rgba(255, 255, 255, 0)");
    // 0.99996 rounds to 1.0000 at 4 decimals -> fully opaque.
    expect(parseColorToRgba("#fff", 0.99996)).toBe("rgba(255, 255, 255, 1)");
    expect(parseColorToRgba("#fff", 0.00004)).toBe("rgba(255, 255, 255, 0)");
  });

  test("channel clamping rounds fractional values and preserves case-insensitive hex", () => {
    expect(parseColorToRgba("rgb(-1.5, 254.5, 255.5)", 0.5)).toBe("rgba(0, 255, 255, 0.5)");
    expect(parseColorToRgba("RGB(10, 20, 30)", 1)).toBe("rgba(10, 20, 30, 1)");
    expect(parseColorToRgba("#AbCdEf", 1)).toBe("rgba(171, 205, 239, 1)");
  });
});

describe("KAWARP_WGSL dark/light luminance contract (static)", () => {
  test("dark path caps luminance at 0.44 with a 0.22 target floor and bounded scale", () => {
    expect(KAWARP_WGSL).toContain("clamp(b_luma, 0.22, 0.44)");
    expect(KAWARP_WGSL).toContain("max(b_luma, 0.02)");
    expect(KAWARP_WGSL).toContain("clamp(dark_peak / max(b_luma, 0.02), 0.18, 1.35)");
  });

  test("light path bounds luma between 0.44 and a foundation-relative ceiling", () => {
    expect(KAWARP_WGSL).toContain("max(f_luma - 0.24, 0.44)");
    expect(KAWARP_WGSL).toContain("max(f_luma - 0.06, 0.60)");
  });

  test("is_dark is derived from foundation luma, and final output is clamped with fixed alpha 1", () => {
    expect(KAWARP_WGSL).toContain("smoothstep(0.22, 0.58, f_luma)");
    expect(KAWARP_WGSL).toContain("return vec4f(color, 1.0);");
    expect(KAWARP_WGSL).toContain("max(l0 * 1.25 + l1 * 1.15 + l2 * 1.05 + l3 * 1.10 + 0.30, 0.001)");
  });

  test("Uniforms struct is 16-byte aligned (5 vec4f + f32 + f32 + vec2f = 96 bytes)", () => {
    const structMatch = /struct\s+Uniforms\s*\{([\s\S]*?)\};/.exec(KAWARP_WGSL)!;
    const fields = structMatch[1]
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const size: Record<string, number> = { vec4f: 16, vec2f: 8, f32: 4 };
    const order = fields.map((f) => f.split(":")[1].trim());
    let offset = 0;
    const aligned: number[] = [];
    for (const t of order) {
      const a = size[t];
      offset = Math.ceil(offset / a) * a;
      aligned.push(offset);
      offset += a;
    }
    expect(order).toEqual(["vec4f", "vec4f", "vec4f", "vec4f", "vec4f", "f32", "f32", "vec2f"]);
    expect(aligned).toEqual([0, 16, 32, 48, 64, 80, 84, 88]);
    expect(offset).toBe(96);
  });
});

describe("KAWARP_WGSL uniform bounds contract", () => {
  const structMatch = /struct\s+Uniforms\s*\{([\s\S]*?)\};/.exec(KAWARP_WGSL);
  const structBody = structMatch ? structMatch[1] : "";
  const fields = structBody
    .split(",")
    .map((field) => field.trim())
    .filter(Boolean)
    .map((field) => {
      const [name, type] = field.split(":").map((part) => part.trim());
      return { name, type };
    });

  test("every uniforms.<name> reference is declared exactly once in the Uniforms struct", () => {
    const declaredNames = fields.map((field) => field.name);
    expect(new Set(declaredNames).size).toBe(declaredNames.length);
    expect(declaredNames).toEqual([
      "c0",
      "c1",
      "c2",
      "c3",
      "foundation",
      "intensity",
      "speed",
      "_pad",
    ]);

    const referenced = new Set(
      [...KAWARP_WGSL.matchAll(/uniforms\.([A-Za-z_][A-Za-z0-9_]*)/g)].map((match) => match[1]),
    );
    expect(referenced.size).toBeGreaterThan(0);
    for (const name of referenced) {
      expect(declaredNames, name).toContain(name);
    }
  });

  test("uniform fields fit a 16-byte-aligned 96-byte bound with expected WGSL offsets", () => {
    const sizes: Record<string, number> = { vec4f: 16, vec2f: 8, f32: 4 };
    let offset = 0;
    const offsets: Record<string, number> = {};
    for (const field of fields) {
      const size = sizes[field.type];
      expect(size, field.type).toBeGreaterThan(0);
      offset = Math.ceil(offset / size) * size;
      expect(offset, field.name).toBeGreaterThanOrEqual(0);
      expect(offset, field.name).toBeLessThan(96);
      offsets[field.name] = offset;
      offset += size;
    }

    expect(offsets).toEqual({
      c0: 0,
      c1: 16,
      c2: 32,
      c3: 48,
      foundation: 64,
      intensity: 80,
      speed: 84,
      _pad: 88,
    });
    expect(offset).toBe(96);
    expect(offset % 16).toBe(0);
    expect(offset).toBeLessThanOrEqual(128);
  });

  test("uniform-driven shader values stay clamped within 0..1 and alpha is fixed opaque", () => {
    expect(KAWARP_WGSL).toContain(
      "let energy = clamp(plume * radialMask * uniforms.intensity, 0.0, 0.94);",
    );
    expect(KAWARP_WGSL).toContain(
      "let radialMask = clamp(1.0 - radialDist * 0.48, 0.42, 1.0);",
    );
    expect(KAWARP_WGSL).toContain(
      "let color = clamp(mix(uniforms.foundation.rgb, mesh, energy) + vec3f(dither), vec3f(0.0), vec3f(1.0));",
    );
    expect(KAWARP_WGSL).toContain("return vec4f(color, 1.0);");
  });
});

describe("reduced-motion render tier fallback", () => {
  const ALL_TIERS: readonly RenderTier[] = [
    "TierA:KawarpMesh",
    "TierB:FieldTexture",
    "TierC:StaticArtwork",
    "TierD:AnalyticalGradient",
    "TierE:SolidFoundation",
  ];

  test("resolveRenderTier downgrades Kawarp and FieldTexture to TierC under reduced motion", () => {
    for (const tier of ALL_TIERS) {
      expect(resolveRenderTier(tier, "Kawarp", false)).toBe(tier);
      const expected =
        tier === "TierA:KawarpMesh" || tier === "TierB:FieldTexture"
          ? "TierC:StaticArtwork"
          : tier;
      expect(resolveRenderTier(tier, "Kawarp", true)).toBe(expected);
    }
  });

  test("Solid and AccentGradient bypass shader tiers regardless of reduced motion", () => {
    for (const tier of ALL_TIERS) {
      expect(resolveRenderTier(tier, "Solid", false)).toBe("TierE:SolidFoundation");
      expect(resolveRenderTier(tier, "Solid", true)).toBe("TierE:SolidFoundation");
      expect(resolveRenderTier(tier, "AccentGradient", false)).toBe("TierD:AnalyticalGradient");
      expect(resolveRenderTier(tier, "AccentGradient", true)).toBe("TierD:AnalyticalGradient");
    }
  });

  test("CoverStatic and CoverFullbleed clamp shader tiers to TierC while preserving D and E", () => {
    const modes: readonly BgMode[] = ["CoverStatic", "CoverFullbleed"];
    for (const mode of modes) {
      for (const reduced of [false, true]) {
        expect(resolveRenderTier("TierA:KawarpMesh", mode, reduced)).toBe("TierC:StaticArtwork");
        expect(resolveRenderTier("TierB:FieldTexture", mode, reduced)).toBe("TierC:StaticArtwork");
        expect(resolveRenderTier("TierC:StaticArtwork", mode, reduced)).toBe("TierC:StaticArtwork");
        expect(resolveRenderTier("TierD:AnalyticalGradient", mode, reduced)).toBe(
          "TierD:AnalyticalGradient",
        );
        expect(resolveRenderTier("TierE:SolidFoundation", mode, reduced)).toBe(
          "TierE:SolidFoundation",
        );
      }
    }
  });

  test("reduced-motion themes resolve to TierC and never keep Kawarp or FieldTexture tiers", () => {
    for (const theme of ALL_THEMES) {
      const appearance = theme.hasDark ? "dark" : "light";
      for (const tier of ["TierA:KawarpMesh", "TierB:FieldTexture"] as const) {
        const resolved = resolveTheme({
          themeId: theme.id,
          appearanceMode: appearance,
          systemPolarity: appearance,
          customizer: {
            ...theme.preset,
            appearance,
            browse: { ...theme.preset.browse, bg_mode: "Kawarp" },
            immersive: { ...theme.preset.immersive, bg_mode: "Kawarp" },
          },
          artworkPaletteId: null,
          preferredRenderTier: tier,
          opaqueFallback: false,
          reducedMotion: true,
        });
        expect(resolved.renderTier, theme.id).toBe("TierC:StaticArtwork");
        expect(resolved.reducedMotion, theme.id).toBe(true);
      }
    }
  });

  test("tier E solid and tier C/D backdrops stay static with no animation or shader markup", () => {
    for (const theme of ALL_THEMES) {
      const appearance = theme.hasDark ? "dark" : "light";
      const solid = resolveTheme({
        themeId: theme.id,
        appearanceMode: appearance,
        systemPolarity: appearance,
        customizer: {
          ...theme.preset,
          appearance,
          browse: { ...theme.preset.browse, bg_mode: "Solid" },
          immersive: { ...theme.preset.immersive, bg_mode: "Solid" },
        },
        artworkPaletteId: null,
        preferredRenderTier: "TierA:KawarpMesh",
        opaqueFallback: false,
        reducedMotion: false,
      });
      expect(solid.renderTier, theme.id).toBe("TierE:SolidFoundation");
      expect(solid.ambientBackdrop, theme.id).toBe(solid.tokens.foundation);
      expect(solid.immersiveBackdrop, theme.id).toBe(solid.tokens.foundation);

      const reduced = resolveTheme({
        themeId: theme.id,
        appearanceMode: appearance,
        systemPolarity: appearance,
        customizer: {
          ...theme.preset,
          appearance,
          browse: { ...theme.preset.browse, bg_mode: "AccentGradient" },
          immersive: { ...theme.preset.immersive, bg_mode: "Kawarp" },
        },
        artworkPaletteId: null,
        preferredRenderTier: "TierA:KawarpMesh",
        opaqueFallback: false,
        reducedMotion: true,
      });
      expect(reduced.renderTier, theme.id).toBe("TierC:StaticArtwork");
      for (const css of [reduced.ambientBackdrop, reduced.immersiveBackdrop]) {
        expect(css.length, theme.id).toBeGreaterThan(0);
        expect(css, theme.id).not.toMatch(/animation|@keyframes|transition/i);
        expect(css, theme.id).not.toMatch(/NaN|Infinity/);
      }
    }
  });
});

describe("tier C/D/E ambient gradient CSS fallback", () => {
  const PALETTE_IDS = Object.keys(EDITORIAL_PALETTES) as (keyof typeof EDITORIAL_PALETTES)[];

  test("emits a static linear-gradient with three clamped stops for every palette and polarity", () => {
    for (const paletteId of PALETTE_IDS) {
      for (const polarity of ["dark", "light"] as const) {
        const scheme = EDITORIAL_PALETTES[paletteId][polarity];
        const css = buildAmbientGradientCss(
          scheme.ambient_primary,
          scheme.ambient_secondary,
          scheme.foundation,
        );
        const label = `${paletteId}:${polarity}`;
        expect(css.startsWith("linear-gradient(135deg, "), label).toBe(true);
        expect(css.endsWith(" 100%)"), label).toBe(true);
        expect(css, label).not.toContain("radial-gradient(");
        expect(css, label).not.toMatch(/animation|@keyframes|transition/i);
        expect(css, label).not.toContain("url(");
        expect(css, label).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
        expect(css, label).not.toMatch(/NaN|Infinity/);
        expect(css, label).toBe(
          buildAmbientGradientCss(
            scheme.ambient_primary,
            scheme.ambient_secondary,
            scheme.foundation,
          ),
        );

        const tuples = parseRgbaMatches(css);
        expect(tuples.length, label).toBe(3);
        for (const [r, g, b, a] of tuples) {
          expect(Number.isFinite(r) && r >= 0 && r <= 255, label).toBe(true);
          expect(Number.isFinite(g) && g >= 0 && g <= 255, label).toBe(true);
          expect(Number.isFinite(b) && b >= 0 && b <= 255, label).toBe(true);
          expect(Number.isFinite(a) && a >= 0 && a <= 1, label).toBe(true);
        }
        expect(tuples[0][3], label).toBeCloseTo(0.42, 4);
        expect(tuples[1][3], label).toBeCloseTo(0.94, 4);
        expect(tuples[2][3], label).toBeCloseTo(0.36, 4);
        expect(css, label).toContain(parseColorToRgba(scheme.foundation, 0.94));
      }
    }
  });
});

import { describe, expect, test } from "bun:test";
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

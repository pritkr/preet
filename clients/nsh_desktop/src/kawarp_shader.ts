// Kawarp-style ambient mesh gradient WGSL shader and color/CSS fallback helpers.
// Zero raw hex literals; pure standard TypeScript compatible with NSH QuickJS and Bun.

export const KAWARP_WGSL: string = /* wgsl */ `
struct Uniforms {
  c0: vec4f,
  c1: vec4f,
  c2: vec4f,
  c3: vec4f,
  foundation: vec4f,
  intensity: f32,
  speed: f32,
  _pad: vec2f,
};

fn kawarp_warp(p: vec2f, t: f32) -> vec2f {
  // Octave 1: broad counter-rotating flow field
  let w1 = vec2f(
    sin(p.y * 1.35 + t * 0.78) + cos((p.x + p.y) * 0.86 - t * 0.52),
    cos(p.x * 1.28 - t * 0.68) + sin((p.x - p.y) * 0.82 + t * 0.58)
  );
  let q1 = p + w1 * 0.34;

  // Octave 2: sinuous liquid ribbon fold
  let w2 = vec2f(
    sin(q1.y * 1.72 - q1.x * 0.64 - t * 0.49 + 1.3),
    cos(q1.x * 1.66 + q1.y * 0.58 + t * 0.44 - 0.7)
  );
  let q2 = q1 + w2 * 0.24;

  // Octave 3: fine silk drift across the viewport
  let w3 = vec2f(
    sin((q2.x + q2.y * 1.15) * 1.95 + t * 0.36 + 2.4),
    cos((q2.y - q2.x * 1.08) * 1.88 - t * 0.33 + 0.9)
  );
  return q2 + w3 * 0.13;
}

fn enrich_seed(raw: vec3f, foundation: vec3f, is_dark: f32) -> vec3f {
  let luma_w = vec3f(0.2126, 0.7152, 0.0722);
  let raw_luma = dot(raw, luma_w);
  let boosted = clamp(mix(vec3f(raw_luma), raw, 1.85), vec3f(0.0), vec3f(1.0));
  let b_luma = dot(boosted, luma_w);
  let f_luma = dot(foundation, luma_w);

  // Dark mode: keep seeds jewel-rich and deep (never lift into pale pastel fog).
  // Scale proportionally to preserve hue/chroma while capping peak luminance at ~0.44.
  let dark_peak = clamp(b_luma, 0.22, 0.44);
  let dark_scale = clamp(dark_peak / max(b_luma, 0.02), 0.18, 1.35);
  let dark_color = clamp(boosted * dark_scale, vec3f(0.0), vec3f(1.0));

  // Light mode: keep colors soft, airy, and pastel near the light foundation.
  let light_soft = mix(boosted, foundation, 0.28);
  let ls_luma = dot(light_soft, luma_w);
  let min_light_luma = max(f_luma - 0.24, 0.44);
  let max_light_luma = max(f_luma - 0.06, 0.60);
  let light_target = clamp(ls_luma, min_light_luma, max_light_luma);
  let light_color = clamp(light_soft + vec3f(light_target - ls_luma), vec3f(0.0), vec3f(1.0));

  return mix(light_color, dark_color, is_dark);
}

fn shade(uv: vec2f) -> vec4f {
  let safeSize = max(nsh.size, vec2f(1.0, 1.0));
  let aspect = safeSize.x / safeSize.y;
  let p = (uv - vec2f(0.5, 0.5)) * vec2f(aspect, 1.0);
  let t = nsh.time * uniforms.speed * 1.10;

  let q = kawarp_warp(p, t);

  let f_luma = dot(uniforms.foundation.rgb, vec3f(0.2126, 0.7152, 0.0722));
  let is_dark = clamp(1.0 - smoothstep(0.22, 0.58, f_luma), 0.0, 1.0);

  let s0 = enrich_seed(uniforms.c0.rgb, uniforms.foundation.rgb, is_dark);
  let s1 = enrich_seed(uniforms.c1.rgb, uniforms.foundation.rgb, is_dark);
  let s2 = enrich_seed(uniforms.c2.rgb, uniforms.foundation.rgb, is_dark);
  let s3 = enrich_seed(uniforms.c3.rgb, uniforms.foundation.rgb, is_dark);

  let o0 = vec2f(-0.38 + sin(t * 0.71) * 0.42, -0.24 + cos(t * 0.53) * 0.24);
  let o1 = vec2f(0.40 + cos(t * 0.47 + 2.1) * 0.46, -0.22 + sin(t * 0.63 + 1.2) * 0.26);
  let o2 = vec2f(-0.32 + sin(t * 0.39 + 4.2) * 0.38, 0.26 + cos(t * 0.41 + 3.4) * 0.24);
  let o3 = vec2f(0.36 + cos(t * 0.43 + 5.1) * 0.42, 0.28 + sin(t * 0.37 + 2.7) * 0.26);

  let d0 = q - o0;
  let d1 = q - o1;
  let d2 = q - o2;
  let d3 = q - o3;

  let l0 = exp(-dot(d0, d0) * 1.65);
  let l1 = exp(-dot(d1, d1) * 1.85);
  let l2 = exp(-dot(d2, d2) * 2.05);
  let l3 = exp(-dot(d3, d3) * 1.90);

  let ribbonA = smoothstep(0.18, 0.88, 0.5 + 0.5 * sin(q.x * 1.45 + q.y * 0.95 - t * 0.42));
  let ribbonB = smoothstep(0.22, 0.90, 0.5 + 0.5 * cos(q.x * 0.88 - q.y * 1.38 + t * 0.36 + 1.1));
  let veil = clamp(mix(s0, s3, ribbonA) * 0.58 + mix(s1, s2, ribbonB) * 0.42, vec3f(0.0), vec3f(1.0));

  let wSum = max(l0 * 1.25 + l1 * 1.15 + l2 * 1.05 + l3 * 1.10 + 0.30, 0.001);
  let mesh = (
    s0 * (l0 * 1.25) +
    s1 * (l1 * 1.15) +
    s2 * (l2 * 1.05) +
    s3 * (l3 * 1.10) +
    veil * 0.30
  ) / wSum;

  // Keep corners and outer edges anchored to the obsidian/light foundation while
  // vibrant deep aurora plumes sweep gracefully across the middle.
  let radialDist = dot(p * vec2f(0.72, 0.92), p * vec2f(0.72, 0.92));
  let radialMask = clamp(1.0 - radialDist * 0.48, 0.42, 1.0);
  let plume = (l0 + l1 + l2 + l3) * 0.46 + (ribbonA * 0.58 + ribbonB * 0.42) * 0.18;
  let energy = clamp(plume * radialMask * uniforms.intensity, 0.0, 0.94);
  let dither = (fract(sin(dot(uv * safeSize, vec2f(12.9898, 78.233))) * 43758.5453) - 0.5) * (1.0 / 255.0);

  let color = clamp(mix(uniforms.foundation.rgb, mesh, energy) + vec3f(dither), vec3f(0.0), vec3f(1.0));
  return vec4f(color, 1.0);
}
`;

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

function clampByte(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 255) return 255;
  return Math.round(value);
}

/**
 * Converts `#RRGGBB`, `#RGB`, or `rgb(r, g, b)`/`rgba(r, g, b, a)` to `rgba(r, g, b, alpha)`.
 * Never throws on malformed input.
 */
export function parseColorToRgba(input: string, alpha: number): string {
  const safeAlpha = Number(clampUnit(alpha).toFixed(4));
  if (typeof input !== "string") {
    return `rgba(0, 0, 0, ${safeAlpha})`;
  }

  const trimmed = input.trim();
  if (trimmed.startsWith("#")) {
    const hex = trimmed.slice(1);
    if (hex.length === 3 && /^[0-9a-fA-F]{3}$/.test(hex)) {
      const r = parseInt(hex[0] + hex[0], 16);
      const g = parseInt(hex[1] + hex[1], 16);
      const b = parseInt(hex[2] + hex[2], 16);
      return `rgba(${r}, ${g}, ${b}, ${safeAlpha})`;
    }
    if (hex.length === 6 && /^[0-9a-fA-F]{6}$/.test(hex)) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      return `rgba(${r}, ${g}, ${b}, ${safeAlpha})`;
    }
  }

  const rgbMatch = /^rgba?\(\s*([+-]?\d*\.?\d+)\s*,\s*([+-]?\d*\.?\d+)\s*,\s*([+-]?\d*\.?\d+)(?:\s*,\s*([+-]?\d*\.?\d+))?\s*\)$/i.exec(
    trimmed
  );
  if (rgbMatch) {
    const r = clampByte(Number(rgbMatch[1]));
    const g = clampByte(Number(rgbMatch[2]));
    const b = clampByte(Number(rgbMatch[3]));
    return `rgba(${r}, ${g}, ${b}, ${safeAlpha})`;
  }

  return `rgba(0, 0, 0, ${safeAlpha})`;
}

/**
 * Builds a single NSH-compatible linear ambient backdrop for Tier C/D/E fallback.
 */
export function buildAmbientGradientCss(
  primary: string,
  secondary: string,
  foundation: string
): string {
  return `linear-gradient(135deg, ${parseColorToRgba(primary, 0.42)} 0%, ${parseColorToRgba(foundation, 0.94)} 52%, ${parseColorToRgba(secondary, 0.36)} 100%)`;
}

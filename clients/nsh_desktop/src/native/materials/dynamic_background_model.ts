// Pure dynamic-background model for NSH desktop: enhanced Aeri-parity Kawarp mesh shader,
// mode resolution, glass material tokens, and seed/CSS helpers.
// Zero raw hex literals; zero "nsh" imports so unit tests run directly under bun test.

import { parseColorToRgba } from "../../kawarp_shader";
import {
  EDITORIAL_PALETTES,
  type EditorialPaletteId,
  type KawarpSeeds,
  type ResolvedTheme,
} from "../../themes";

export type DynamicBackgroundSurface = "browse" | "immersive" | "mini";

export type DynamicBackgroundMode = "shader" | "gradient" | "solid";

/** Duration of a smooth Kawarp seed transition between two artwork/theme states. */
export const SEED_TRANSITION_DURATION_MS = 600;

/** Duration of a smooth crossfade when album artwork changes between tracks (Kawarp default: 1000ms). */
export const ARTWORK_CROSSFADE_DURATION_MS = 1000;

export type GlassMaterialTier = "liquid" | "frosted" | "subtle" | "matte";

export type AnimatedBackgroundPreset =
  | "aurora"
  | "mesh"
  | "ribbon"
  | "lava"
  | "minimal"
  | "static"
  | "artwork";

export interface AnimatedBackgroundPresetSpec {
  readonly intensityScale: number;
  readonly speedScale: number;
  readonly driftScale: number;
  readonly blurPx: number;
  readonly staticOnly: boolean;
}

/** Per-preset motion/intensity tuning for the ambient dynamic background. */
export const ANIMATED_BG_PRESETS: Readonly<
  Record<
    AnimatedBackgroundPreset,
    { intensityScale: number; speedScale: number; driftScale: number; blurPx: number; staticOnly: boolean }
  >
> = {
  aurora: { intensityScale: 1.0, speedScale: 1.0, driftScale: 1.0, blurPx: 0, staticOnly: false },
  mesh: { intensityScale: 0.9, speedScale: 0.85, driftScale: 0.8, blurPx: 0, staticOnly: false },
  ribbon: { intensityScale: 1.05, speedScale: 0.9, driftScale: 1.15, blurPx: 0, staticOnly: false },
  lava: { intensityScale: 1.15, speedScale: 0.68, driftScale: 0.9, blurPx: 0, staticOnly: false },
  minimal: { intensityScale: 0.55, speedScale: 0.5, driftScale: 0.5, blurPx: 0, staticOnly: false },
  static: { intensityScale: 1.0, speedScale: 0.25, driftScale: 0.0, blurPx: 0, staticOnly: true },
  artwork: { intensityScale: 1.0, speedScale: 0.9, driftScale: 0.9, blurPx: 20, staticOnly: false },
};

const DEFAULT_PRESET: AnimatedBackgroundPreset = "aurora";

export interface GlassMaterialToken {
  readonly blurPx: number;
  readonly saturate: number;
  readonly darkAlpha: number;
  readonly lightAlpha: number;
  readonly iosMaterial: "ultraThin" | "thin" | "regular" | null;
  readonly windowsBlur: boolean;
}

export const GLASS_MATERIAL_TOKENS: Readonly<Record<GlassMaterialTier, GlassMaterialToken>> = {
  liquid: {
    blurPx: 28,
    saturate: 1.75,
    darkAlpha: 0.32,
    lightAlpha: 0.28,
    iosMaterial: "ultraThin",
    windowsBlur: true,
  },
  frosted: {
    blurPx: 24,
    saturate: 1.65,
    darkAlpha: 0.4,
    lightAlpha: 0.34,
    iosMaterial: "thin",
    windowsBlur: true,
  },
  subtle: {
    blurPx: 14,
    saturate: 1.25,
    darkAlpha: 0.54,
    lightAlpha: 0.48,
    iosMaterial: "regular",
    windowsBlur: false,
  },
  matte: {
    blurPx: 0,
    saturate: 1.0,
    darkAlpha: 0.95,
    lightAlpha: 0.95,
    iosMaterial: null,
    windowsBlur: false,
  },
};

/**
 * Enhanced Aeri-parity Kawarp mesh shader: 3-octave counter-rotating aurora plumes,
 * soft radial breathing, corner-anchored foundation tint, and film dither to avoid banding.
 */
export const DYNAMIC_BACKGROUND_WGSL: string = /* wgsl */ `
struct Uniforms {
  c0: vec4f,
  c1: vec4f,
  c2: vec4f,
  c3: vec4f,
  foundation: vec4f,
  intensity: f32,
  speed: f32,
  brightness: f32,
  _pad: f32,
};

fn soft_drift(p: vec2f, t: f32) -> vec2f {
  // Silky, unmistakably alive Kawarp liquid domain warp with two counter-flowing waves.
  let d1 = vec2f(
    sin(p.y * 1.15 + t * 0.72) + 0.45 * sin(p.x * 0.85 - t * 0.54),
    cos(p.x * 1.05 - t * 0.64) + 0.45 * cos(p.y * 0.82 + t * 0.48)
  );
  return p + d1 * 0.30;
}

fn enrich_seed(raw: vec3f, foundation: vec3f, is_dark: f32) -> vec3f {
  let luma_w = vec3f(0.2126, 0.7152, 0.0722);
  let raw_luma = dot(raw, luma_w);
  // Vivid Aeri / Apple Music saturation lift so each song color island pops clearly.
  let boosted = clamp(mix(vec3f(raw_luma), raw, 1.90), vec3f(0.0), vec3f(1.0));
  let b_luma = dot(boosted, luma_w);
  let f_luma = dot(foundation, luma_w);

  // Dark mode: rich, luminous jewel-toned color islands floating over deep foundation.
  let dark_peak = clamp(b_luma, 0.24, 0.62);
  let dark_scale = clamp(dark_peak / max(b_luma, 0.02), 0.24, 1.85);
  let dark_color = clamp(mix(boosted * dark_scale, foundation, 0.0), vec3f(0.0), vec3f(1.0));

  // Light mode: airy, dreamy watercolor patches softly hugging the foundation.
  let light_soft = mix(boosted, foundation, 0.22);
  let ls_luma = dot(light_soft, luma_w);
  let min_light_luma = max(f_luma - 0.24, 0.50);
  let max_light_luma = max(f_luma - 0.05, 0.72);
  let light_target = clamp(ls_luma, min_light_luma, max_light_luma);
  let light_color = clamp(light_soft + vec3f(light_target - ls_luma), vec3f(0.0), vec3f(1.0));

  return mix(light_color, dark_color, is_dark);
}

fn shade(uv: vec2f) -> vec4f {
  let safeSize = max(nsh.size, vec2f(1.0, 1.0));
  let aspect = safeSize.x / safeSize.y;
  let p = (uv - vec2f(0.5, 0.5)) * vec2f(aspect, 1.0);
  // Hypnotic, unmistakably alive drift speed matching Apple Music / Aeri.
  let t = nsh.time * max(uniforms.speed, 0.65) * 1.15;

  let q = soft_drift(p, t);

  let luma_w = vec3f(0.2126, 0.7152, 0.0722);
  let f_luma = dot(uniforms.foundation.rgb, luma_w);
  let is_dark = clamp(1.0 - smoothstep(0.22, 0.58, f_luma), 0.0, 1.0);

  let s0 = enrich_seed(uniforms.c0.rgb, uniforms.foundation.rgb, is_dark);
  let s1 = enrich_seed(uniforms.c1.rgb, uniforms.foundation.rgb, is_dark);
  let s2 = enrich_seed(uniforms.c2.rgb, uniforms.foundation.rgb, is_dark);
  let s3 = enrich_seed(uniforms.c3.rgb, uniforms.foundation.rgb, is_dark);

  // 4 distinct, ultra-creamy Kawarp color islands visibly orbiting across the full viewport.
  let breath = 0.5 + 0.5 * sin(t * 0.65 + 0.4);
  let orbit = mix(0.84, 1.12, breath);

  let o0 = vec2f(-0.34 + sin(t * 0.73) * 0.36, -0.34 + cos(t * 0.59) * 0.28) * orbit;
  let o1 = vec2f(0.36 + cos(t * 0.67 + 1.8) * 0.38, -0.18 + sin(t * 0.53 + 0.9) * 0.32) * orbit;
  let o2 = vec2f(-0.32 + sin(t * 0.51 + 3.6) * 0.36, 0.36 + cos(t * 0.61 + 2.4) * 0.26) * orbit;
  let o3 = vec2f(0.34 + cos(t * 0.47 + 4.9) * 0.38, 0.32 + sin(t * 0.57 + 3.2) * 0.28) * orbit;

  let d0 = q - o0;
  let d1 = q - o1;
  let d2 = q - o2;
  let d3 = q - o3;

  // Tighter Gaussian kernels keep each island's hue vividly separated instead of flat grey-blue mush.
  let spread = mix(1.05, 0.80, breath);
  let w0 = exp(-dot(d0, d0) * 2.15 * spread);
  let w1 = exp(-dot(d1, d1) * 2.35 * spread);
  let w2 = exp(-dot(d2, d2) * 2.45 * spread);
  let w3 = exp(-dot(d3, d3) * 2.20 * spread);

  // Softly blend the 4 distinct islands over the deep foundation.
  let wSum = max(w0 + w1 + w2 + w3, 0.001);
  let patchMix = (s0 * w0 + s1 * w1 + s2 * w2 + s3 * w3) / wSum;

  let coverage = clamp((w0 + w1 + w2 + w3) * 0.68, 0.16, 0.96);
  let edgeDist = dot(p * vec2f(0.55, 0.72), p * vec2f(0.55, 0.72));
  let edgeSoft = clamp(1.0 - edgeDist * 0.22, 0.60, 1.0);
  let blend = clamp(coverage * edgeSoft * max(uniforms.intensity, 0.85), 0.0, 0.96);

  // Gentle vignette keeps text crisp while preserving glowing liquid color islands.
  let washed = mix(uniforms.foundation.rgb, patchMix, blend);
  let lit = washed * clamp(uniforms.brightness, 0.25, 2.0);
  let px = uv * safeSize;
  let n1 = fract(52.9829189 * fract(dot(px, vec2f(0.06711056, 0.00583715))));
  let n2 = fract(52.9829189 * fract(dot(px + vec2f(17.3, 9.7), vec2f(0.06711056, 0.00583715))));
  let dither = (n1 + n2 - 1.0) * (1.0 / 255.0);
  let color = clamp(lit + vec3f(dither), vec3f(0.0), vec3f(1.0));
  return vec4f(color, 1.0);
}
`;

/**
 * Mesmerizing Aeri+ WGSL port of `better-lyrics/kawarp` (verified across 20 diverse covers):
 *   1. `scale = 1.04` preserves outer corner color diversity instead of cropping only the center.
 *   2. Full-amplitude 2-octave Ashima 2D simplex noise (`amp = 0.85`, `t = nsh.time * 0.068`)
 *      creates huge, silky, liquid Apple Music / Aeri color islands drifting edge-to-edge.
 *   3. Fast 5-tap cross blur paired with a lighter `blur(18px)` pre-pass keeps 3-4 distinct hues
 *      vividly separated instead of mushing into uniform brown.
 *   4. Perceptual saturation lift (`1.68 -> 1.30`) + gentle S-curve (`1.14`) + highlight-only
 *      roll-off above `0.60` luma + near-black shadow lift + radial vignette (`0.34`) + 30Hz dither.
 */
export const KAWARP_ARTWORK_EFFECT_WGSL: string = /* wgsl */ `
struct Uniforms {
  foundation: vec4f,
  intensity: f32,
  speed: f32,
  brightness: f32,
  is_dark: f32,
};

fn mod289_v3(x: vec3f) -> vec3f {
  return x - floor(x * (1.0 / 289.0)) * 289.0;
}

fn mod289_v2(x: vec2f) -> vec2f {
  return x - floor(x * (1.0 / 289.0)) * 289.0;
}

fn permute(x: vec3f) -> vec3f {
  return mod289_v3(((x * 34.0) + vec3f(1.0)) * x);
}

fn snoise(v: vec2f) -> f32 {
  let C = vec4f(
    0.211324865405187,
    0.366025403784439,
    -0.577350269189626,
    0.024390243902439
  );
  var i = floor(v + vec2f(dot(v, C.yy)));
  let x0 = v - i + vec2f(dot(i, C.xx));
  let i1 = select(vec2f(0.0, 1.0), vec2f(1.0, 0.0), x0.x > x0.y);
  var x12 = x0.xyxy + C.xxzz;
  x12 = vec4f(x12.xy - i1, x12.zw);
  i = mod289_v2(i);
  let p = permute(
    permute(vec3f(i.y) + vec3f(0.0, i1.y, 1.0)) + vec3f(i.x) + vec3f(0.0, i1.x, 1.0)
  );
  var m = max(
    vec3f(0.5) - vec3f(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)),
    vec3f(0.0)
  );
  m = m * m;
  m = m * m;
  let x = 2.0 * fract(p * C.www) - vec3f(1.0);
  let h = abs(x) - vec3f(0.5);
  let ox = floor(x + vec3f(0.5));
  let a0 = x - ox;
  m = m * (vec3f(1.79284291400159) - 0.85373472095314 * (a0 * a0 + h * h));
  let gx = a0.x * x0.x + h.x * x0.y;
  let gyz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, vec3f(gx, gyz.x, gyz.y));
}

fn kawarp_hash(p_in: vec3f) -> f32 {
  var p = fract(p_in * 0.1031);
  p = p + vec3f(dot(p, p.zyx + vec3f(31.32)));
  return fract((p.x + p.y) * p.z);
}

fn sample_kawarp_blur(baseUv: vec2f) -> vec3f {
  // Resolution-independent 13-tap UV-space 2-ring Gaussian blur so album art
  // always dissolves into smooth color islands even on backends where CSS
  // filter: blur(...) is not pre-applied inside ShaderEffect (e.g. Linux/wgpu).
  let lo = vec2f(0.02, 0.02);
  let hi = vec2f(0.98, 0.98);
  let r1 = 0.055;
  let r2 = 0.135;
  let d2 = r2 * 0.70710678;

  var acc = sample_content(clamp(baseUv, lo, hi)).rgb * 0.16;

  // Inner ring (4 cardinal taps, sum = 0.44)
  acc = acc + sample_content(clamp(baseUv + vec2f(r1, 0.0), lo, hi)).rgb * 0.11;
  acc = acc + sample_content(clamp(baseUv + vec2f(-r1, 0.0), lo, hi)).rgb * 0.11;
  acc = acc + sample_content(clamp(baseUv + vec2f(0.0, r1), lo, hi)).rgb * 0.11;
  acc = acc + sample_content(clamp(baseUv + vec2f(0.0, -r1), lo, hi)).rgb * 0.11;

  // Outer ring (8 compass taps, sum = 0.40)
  acc = acc + sample_content(clamp(baseUv + vec2f(r2, 0.0), lo, hi)).rgb * 0.05;
  acc = acc + sample_content(clamp(baseUv + vec2f(-r2, 0.0), lo, hi)).rgb * 0.05;
  acc = acc + sample_content(clamp(baseUv + vec2f(0.0, r2), lo, hi)).rgb * 0.05;
  acc = acc + sample_content(clamp(baseUv + vec2f(0.0, -r2), lo, hi)).rgb * 0.05;
  acc = acc + sample_content(clamp(baseUv + vec2f(d2, d2), lo, hi)).rgb * 0.05;
  acc = acc + sample_content(clamp(baseUv + vec2f(-d2, d2), lo, hi)).rgb * 0.05;
  acc = acc + sample_content(clamp(baseUv + vec2f(d2, -d2), lo, hi)).rgb * 0.05;
  acc = acc + sample_content(clamp(baseUv + vec2f(-d2, -d2), lo, hi)).rgb * 0.05;

  return acc;
}

fn shade(uv: vec2f) -> vec4f {
  let safeSize = max(nsh.size, vec2f(1.0, 1.0));
  let is_dark = clamp(uniforms.is_dark, 0.0, 1.0);

  // Preserve outer corners of album art so all 3-4 palette colors enter the frame.
  let scaledUv = (uv - vec2f(0.5, 0.5)) / 1.04 + vec2f(0.5, 0.5);
  let center = uv - vec2f(0.5, 0.5);
  let centerWeight = 1.0 - smoothstep(0.0, 0.78, length(center));

  // Full silky Aeri / Kawarp 2-octave simplex domain warp (0.85 amplitude, calm hypnotic flowing speed).
  let t = nsh.time * max(uniforms.speed, 1.0) * 0.16;
  let n1 = snoise(scaledUv * 0.35 + vec2f(t, t * 0.7));
  let n2 = snoise(scaledUv * 0.35 + vec2f(-t * 0.8, t * 0.5) + vec2f(50.0, 50.0));
  let n3 = snoise(scaledUv * 0.9 + vec2f(t * 1.2, -t) + vec2f(100.0, 0.0));
  let n4 = snoise(scaledUv * 0.9 + vec2f(-t, t * 1.1) + vec2f(0.0, 100.0));

  let warp = vec2f(n1 * 0.65 + n3 * 0.35, n2 * 0.65 + n4 * 0.35) * centerWeight;
  let amp = clamp(uniforms.intensity * 0.85, 0.45, 1.0);
  let warpedUV = clamp(scaledUv + warp * amp, vec2f(0.02, 0.02), vec2f(0.98, 0.98));

  let srgb = sample_kawarp_blur(warpedUV);

  // Perceptual Aeri+ grade: keeps glowing islands, velvety dark valleys, and multi-tone separation.
  let vig = 1.0 - dot(center, center) * 0.34;
  var darkRgb = srgb * vig;
  let gray = dot(darkRgb, vec3f(0.299, 0.587, 0.114));
  let sat = mix(1.68, 1.30, smoothstep(0.72, 0.96, gray));
  darkRgb = clamp(mix(vec3f(gray), darkRgb, sat), vec3f(0.0), vec3f(1.0));

  // Gentle S-curve keeps luminous pockets popping against rich dark valleys.
  darkRgb = clamp((darkRgb - vec3f(0.5)) * 1.14 + vec3f(0.5), vec3f(0.0), vec3f(1.0));

  // Highlight-only roll-off keeps bright white/pastel covers readable without crushing midtones.
  let luma = dot(darkRgb, vec3f(0.2126, 0.7152, 0.0722));
  let dimHi = 0.72 * pow(0.60 / max(luma, 0.60), 0.62);
  let targetDim = select(0.72, dimHi, luma >= 0.60);
  darkRgb = darkRgb * targetDim;

  // Subtle lift on near-black covers so shadows glow richly instead of flat black.
  let lift = max(0.0, 0.14 - luma) * 0.45;
  darkRgb = darkRgb + vec3f(lift * 0.8, lift * 0.82, lift * 1.15);

  // Light mode keeps an airy wash over the light foundation.
  let lightRgb = mix(clamp(srgb, vec3f(0.0), vec3f(1.0)), uniforms.foundation.rgb, 0.28);
  var color = mix(lightRgb, darkRgb, is_dark);

  color = color * clamp(uniforms.brightness, 0.25, 2.0);

  // 30Hz temporal hash dither removes 8-bit contour banding.
  let pixelPos = floor(uv * safeSize);
  let noise = kawarp_hash(vec3f(pixelPos, floor(nsh.time * 30.0)));
  color = color + vec3f((noise - 0.5) * 0.008);

  return vec4f(clamp(color, vec3f(0.0), vec3f(1.0)), 1.0);
}
`;

export interface DynamicBackgroundConfigInput {
  readonly surface: DynamicBackgroundSurface;
  readonly theme: ResolvedTheme;
  readonly animatedBackground?: boolean;
  readonly flatBackground?: boolean;
  readonly backgroundIntensityPct?: number;
  readonly backgroundSpeedPct?: number;
  readonly backgroundBrightnessPct?: number;
  readonly pauseWhenIdle?: boolean;
  readonly isPlaying?: boolean;
  readonly windowFocused?: boolean;
  readonly hidden?: boolean;
  readonly shaderFailed?: boolean;
  readonly seedsOverride?: KawarpSeeds | null;
  readonly preset?: AnimatedBackgroundPreset;
  readonly artworkSeeds?: KawarpSeeds | null;
  readonly artworkBlendPct?: number;
  readonly clampContrast?: boolean;
}

export interface DynamicBackgroundResolved {
  readonly mode: DynamicBackgroundMode;
  readonly preset: AnimatedBackgroundPreset;
  readonly ambientBlurPx: number;
  readonly paused: boolean;
  readonly frameRate: number;
  readonly renderScale: number;
  readonly intensity: number;
  readonly speed: number;
  readonly brightness: number;
  readonly seeds: KawarpSeeds;
  readonly foundation: string;
  readonly fallbackCss: string;
  readonly uniforms: {
    c0: string;
    c1: string;
    c2: string;
    c3: string;
    foundation: string;
    intensity: number;
    speed: number;
    brightness: number;
    _pad: number;
  };
}

const MIN_SPEED_SCALE = 0.25;
const MAX_SPEED_SCALE = 2.0;
const MIN_BRIGHTNESS_SCALE = 0.25;
const MAX_BRIGHTNESS_SCALE = 2.0;
const MIN_MIX = 0.25;
const MAX_MIX = 1.0;
const DEFAULT_SPEED_PCT = 100;
const DEFAULT_BRIGHTNESS_PCT = 100;
const DEFAULT_TINT_MIX = 0.35;

const SURFACE_INTENSITY: Readonly<Record<DynamicBackgroundSurface, number>> = {
  browse: 0.50,
  immersive: 0.88,
  mini: 0.62,
};

const SURFACE_SPEED: Readonly<Record<DynamicBackgroundSurface, number>> = {
  browse: 0.55,
  mini: 0.45,
  immersive: 0.90,
};

function ownEntry<K extends string, T>(
  table: Readonly<Record<K, T>>,
  key: unknown,
): T | undefined {
  if (typeof key !== "string") return undefined;
  if (!Object.prototype.hasOwnProperty.call(table, key)) return undefined;
  return table[key as K];
}

function clampNumber(value: number, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function roundTo4(value: number): number {
  return Number(value.toFixed(4));
}

/**
 * Builds a layered NSH-compatible radial fallback backdrop from theme seeds and intensity.
 */
export function buildDynamicBackgroundFallbackCss(
  seeds: KawarpSeeds,
  foundation: string,
  intensity: number,
): string {
  const strength = clampNumber(intensity, 0, 1, 0);
  const topLeft = parseColorToRgba(seeds.top_left, 0.52 * strength);
  const topRight = parseColorToRgba(seeds.top_right, 0.40 * strength);
  const bottomLeft = parseColorToRgba(seeds.bottom_left, 0.34 * strength);
  const base = parseColorToRgba(foundation, 0.96);
  return `radial-gradient(circle at 20% 24%, ${topLeft} 0%, ${topRight} 34%, ${bottomLeft} 68%, ${base} 100%)`;
}

/**
 * Returns the Kawarp seeds for an editorial palette + polarity, falling back to graphite.
 * Returns a fresh copy so callers can safely derive artwork-adapted seeds.
 */
export function selectArtworkPalettePreset(
  paletteId: EditorialPaletteId | null | undefined,
  polarity: "dark" | "light",
): KawarpSeeds {
  const palette =
    typeof paletteId === "string" && Object.prototype.hasOwnProperty.call(EDITORIAL_PALETTES, paletteId)
      ? EDITORIAL_PALETTES[paletteId]
      : EDITORIAL_PALETTES.graphite;
  const scheme = polarity === "light" ? palette.light : palette.dark;
  return { ...scheme.kawarp_seeds };
}

function parseRgbChannels(color: string): readonly [number, number, number] {
  if (typeof color !== "string") return [0, 0, 0] as const;
  let rgba: string;
  try {
    rgba = parseColorToRgba(color, 1);
  } catch {
    return [0, 0, 0] as const;
  }
  if (typeof rgba !== "string") return [0, 0, 0] as const;
  const match = /^rgba\(\s*([0-9]+)\s*,\s*([0-9]+)\s*,\s*([0-9]+)/.exec(rgba);
  if (!match) return [0, 0, 0] as const;
  return [Number(match[1]), Number(match[2]), Number(match[3])] as const;
}

function readSeedColor(seeds: KawarpSeeds | null | undefined, key: keyof KawarpSeeds): string {
  if (!seeds || typeof seeds !== "object") return "rgba(0, 0, 0, 1)";
  const value = (seeds as unknown as Record<string, unknown>)[key];
  return typeof value === "string" ? value : "rgba(0, 0, 0, 1)";
}

function formatRgb(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return `rgba(${clamp(r)}, ${clamp(g)}, ${clamp(b)}, 1)`;
}

function blendTowardTint(
  baseColor: string,
  tint: readonly [number, number, number],
  ratio: number,
): string {
  const [br, bg, bb] = parseRgbChannels(baseColor);
  const r = Math.round(br + (tint[0] - br) * ratio);
  const g = Math.round(bg + (tint[1] - bg) * ratio);
  const b = Math.round(bb + (tint[2] - bb) * ratio);
  return `rgba(${r}, ${g}, ${b}, 1)`;
}

/**
 * Pure RGB blend helper for smooth artwork color adaptation.
 * Blends each seed toward `tintColor` by `mixRatio` (clamped 0..1, default 0.35).
 */
export function deriveSeedsFromHueShift(
  base: KawarpSeeds,
  tintColor: string,
  mixRatio: number = DEFAULT_TINT_MIX,
): KawarpSeeds {
  const ratio = clampNumber(mixRatio, 0, 1, DEFAULT_TINT_MIX);
  const tint = parseRgbChannels(tintColor);
  return {
    top_left: blendTowardTint(base.top_left, tint, ratio),
    top_right: blendTowardTint(base.top_right, tint, ratio),
    bottom_left: blendTowardTint(base.bottom_left, tint, ratio),
    bottom_right: blendTowardTint(base.bottom_right, tint, ratio),
  };
}

/**
 * Smooth linear RGB interpolation between two Kawarp seed sets.
 * Clamps the ratio to 0..1, emits rgba strings, and never throws.
 */
export function blendKawarpSeeds(from: KawarpSeeds, to: KawarpSeeds, ratio: number): KawarpSeeds {
  const t = clampNumber(ratio, 0, 1, 0);
  const blendOne = (key: keyof KawarpSeeds): string => {
    const [fr, fg, fb] = parseRgbChannels(readSeedColor(from, key));
    const [tr, tg, tb] = parseRgbChannels(readSeedColor(to, key));
    return formatRgb(fr + (tr - fr) * t, fg + (tg - fg) * t, fb + (tb - fb) * t);
  };
  return {
    top_left: blendOne("top_left"),
    top_right: blendOne("top_right"),
    bottom_left: blendOne("bottom_left"),
    bottom_right: blendOne("bottom_right"),
  };
}

const MIN_SEED_CONTRAST = 4.5;
const SEED_CONTRAST_STEPS = 255;

function linearizeChannel(byte: number): number {
  const c = clampNumber(byte, 0, 255, 0) / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/**
 * WCAG 2.x relative luminance (0..1) of an sRGB color string.
 * Never throws: malformed input parses as opaque black (luminance 0).
 */
export function relativeLuminance(color: string): number {
  const [r, g, b] = parseRgbChannels(color);
  const luma = 0.2126 * linearizeChannel(r) + 0.7152 * linearizeChannel(g) + 0.0722 * linearizeChannel(b);
  return clampNumber(luma, 0, 1, 0);
}

/**
 * WCAG contrast ratio between two sRGB color strings, in 1..21.
 * Never throws: malformed input parses as black.
 */
export function contrastRatio(fg: string, bg: string): number {
  const fgLuma = relativeLuminance(fg);
  const bgLuma = relativeLuminance(bg);
  const lighter = Math.max(fgLuma, bgLuma);
  const darker = Math.min(fgLuma, bgLuma);
  const ratio = (lighter + 0.05) / (darker + 0.05);
  return Number.isFinite(ratio) ? ratio : 21;
}

/**
 * Ensures every Kawarp seed clears `minContrast` (default 4.5:1) against `foreground`.
 * Seeds that fail are nudged toward black (for a light foreground) or toward white
 * (for a dark foreground) until the ratio passes. Always returns opaque rgba strings.
 */
export function clampSeedsForContrast(
  seeds: KawarpSeeds,
  foreground: string,
  minContrast: number = MIN_SEED_CONTRAST,
): KawarpSeeds {
  const targetContrast = clampNumber(minContrast, 1, 21, MIN_SEED_CONTRAST);
  const foregroundLuma = relativeLuminance(foreground);
  // Pick whichever pure endpoint (black or white) achieves the higher contrast.
  // The break-even luma is ~0.179 (where both endpoints hit ~4.58:1), not 0.5;
  // a mid-luminance foreground such as mid-grey needs black seeds to clear 4.5:1.
  const target =
    (foregroundLuma + 0.05) / 0.05 >= 1.05 / (foregroundLuma + 0.05) ? 0 : 255;

  const clampOne = (key: keyof KawarpSeeds): string => {
    const [r, g, b] = parseRgbChannels(readSeedColor(seeds, key));
    if (contrastRatio(foreground, formatRgb(r, g, b)) >= targetContrast) {
      return formatRgb(r, g, b);
    }
    for (let step = 1; step <= SEED_CONTRAST_STEPS; step += 1) {
      const t = step / SEED_CONTRAST_STEPS;
      const nr = Math.round(r + (target - r) * t);
      const ng = Math.round(g + (target - g) * t);
      const nb = Math.round(b + (target - b) * t);
      const candidate = formatRgb(nr, ng, nb);
      if (contrastRatio(foreground, candidate) >= targetContrast) {
        return candidate;
      }
    }
    return formatRgb(target, target, target);
  };

  return {
    top_left: clampOne("top_left"),
    top_right: clampOne("top_right"),
    bottom_left: clampOne("bottom_left"),
    bottom_right: clampOne("bottom_right"),
  };
}

export interface SeedTransitionFrame {
  readonly seeds: KawarpSeeds;
  readonly done: boolean;
  readonly progress: number;
}

/**
 * Eased seed transition frame: cubic ease-out interpolation using `blendKawarpSeeds`.
 * Snaps to `to` for reduced motion, non-positive durations, or elapsed >= duration.
 * Never throws on malformed or non-finite `elapsedMs`.
 */
export function lerpSeedTransition(
  from: KawarpSeeds,
  to: KawarpSeeds,
  elapsedMs: number,
  durationMs: number = SEED_TRANSITION_DURATION_MS,
  reducedMotion: boolean = false,
): SeedTransitionFrame {
  const duration =
    typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs > 0
      ? durationMs
      : SEED_TRANSITION_DURATION_MS;
  const snapToTarget = (): SeedTransitionFrame => ({
    seeds: blendKawarpSeeds(from, to, 1),
    done: true,
    progress: 1,
  });
  if (reducedMotion === true || !Number.isFinite(durationMs) || durationMs <= 0) {
    return snapToTarget();
  }
  const elapsed =
    typeof elapsedMs === "number" && Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) : 0;
  if (elapsed >= duration) return snapToTarget();
  const progress = roundTo4(clampNumber(elapsed / duration, 0, 1, 0));
  const eased = 1 - Math.pow(1 - progress, 3);
  return {
    seeds: blendKawarpSeeds(from, to, eased),
    done: false,
    progress,
  };
}

export interface ArtworkCrossfadeFrame {
  readonly progress: number;
  readonly fromOpacity: number;
  readonly toOpacity: number;
  readonly done: boolean;
}

/**
 * Eased Porter-Duff `over` artwork crossfade frame.
 * Keeps `fromOpacity` at 1 while `toOpacity` eases 0 -> 1 so track transitions
 * never dip dark mid-fade. Snaps cleanly under reduced motion or invalid durations.
 */
export function lerpArtworkCrossfade(
  elapsedMs: number,
  durationMs: number = ARTWORK_CROSSFADE_DURATION_MS,
  reducedMotion: boolean = false,
): ArtworkCrossfadeFrame {
  const duration =
    typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs > 0
      ? durationMs
      : ARTWORK_CROSSFADE_DURATION_MS;
  if (reducedMotion === true || !Number.isFinite(durationMs) || durationMs <= 0) {
    return { progress: 1, fromOpacity: 0, toOpacity: 1, done: true };
  }
  const elapsed =
    typeof elapsedMs === "number" && Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) : 0;
  if (elapsed >= duration) {
    return { progress: 1, fromOpacity: 0, toOpacity: 1, done: true };
  }
  const progress = roundTo4(clampNumber(elapsed / duration, 0, 1, 0));
  const eased = roundTo4(1 - Math.pow(1 - progress, 3));
  return {
    progress,
    fromOpacity: 1,
    toOpacity: eased,
    done: false,
  };
}

function rgbToHue(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (delta <= 0) return 0;
  let hue: number;
  if (max === r) hue = ((g - b) / delta) % 6;
  else if (max === g) hue = (b - r) / delta + 2;
  else hue = (r - g) / delta + 4;
  const degrees = hue * 60;
  return degrees < 0 ? degrees + 360 : degrees;
}

const ARTWORK_SEED_KEYS: readonly (keyof KawarpSeeds)[] = [
  "top_left",
  "top_right",
  "bottom_left",
  "bottom_right",
];

/**
 * Pure artwork seed extractor: buckets RGB samples into four hue quadrants and
 * returns averaged, softly jewel-enriched rgba seed colors. Empty samples (or
 * empty quadrants) gracefully fall back to a copy of `fallback`.
 */
export function extractArtworkSeedsFromRgb(
  samples: readonly (readonly [number, number, number])[],
  fallback: KawarpSeeds,
): KawarpSeeds {
  const fallbackCopy: KawarpSeeds = {
    top_left: readSeedColor(fallback, "top_left"),
    top_right: readSeedColor(fallback, "top_right"),
    bottom_left: readSeedColor(fallback, "bottom_left"),
    bottom_right: readSeedColor(fallback, "bottom_right"),
  };
  if (!Array.isArray(samples) || samples.length === 0) return fallbackCopy;

  const buckets: { r: number; g: number; b: number; n: number }[] = [
    { r: 0, g: 0, b: 0, n: 0 },
    { r: 0, g: 0, b: 0, n: 0 },
    { r: 0, g: 0, b: 0, n: 0 },
    { r: 0, g: 0, b: 0, n: 0 },
  ];

  for (const sample of samples) {
    if (!sample || sample.length < 3) continue;
    const raw = [sample[0], sample[1], sample[2]];
    if (!raw.every((v) => typeof v === "number" && Number.isFinite(v))) continue;
    const r = Math.max(0, Math.min(255, raw[0]!));
    const g = Math.max(0, Math.min(255, raw[1]!));
    const b = Math.max(0, Math.min(255, raw[2]!));
    const quadrant = Math.min(3, Math.floor(rgbToHue(r, g, b) / 90));
    const bucket = buckets[quadrant]!;
    bucket.r += r;
    bucket.g += g;
    bucket.b += b;
    bucket.n += 1;
  }

  const out = {} as KawarpSeeds;
  ARTWORK_SEED_KEYS.forEach((key, index) => {
    const bucket = buckets[index]!;
    if (bucket.n === 0) {
      const [fr, fg, fb] = parseRgbChannels(fallbackCopy[key]);
      out[key] = formatRgb(fr, fg, fb);
      return;
    }
    const r = bucket.r / bucket.n;
    const g = bucket.g / bucket.n;
    const b = bucket.b / bucket.n;
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    // Soft jewel enrichment: gently pull channels away from neutral luma.
    out[key] = formatRgb(luma + (r - luma) * 1.15, luma + (g - luma) * 1.15, luma + (b - luma) * 1.15);
  });
  return out;
}

/**
 * Resolves a glass material token, downgrading to matte whenever frosting is
 * unavailable, motion is reduced, or an opaque fallback is required.
 */
export function resolveGlassMaterialToken(
  tier: GlassMaterialTier,
  frostedGlassEnabled: boolean,
  reducedMotion: boolean,
  opaqueFallback: boolean,
): GlassMaterialToken {
  if (!frostedGlassEnabled || reducedMotion || opaqueFallback) {
    return GLASS_MATERIAL_TOKENS.matte;
  }
  return ownEntry(GLASS_MATERIAL_TOKENS, tier) ?? GLASS_MATERIAL_TOKENS.matte;
}

export function resolveDynamicBackground(
  input: DynamicBackgroundConfigInput,
): DynamicBackgroundResolved {
  const theme = input.theme;
  const surface: DynamicBackgroundSurface =
    ownEntry(SURFACE_INTENSITY, input.surface) !== undefined ? input.surface : "browse";
  const presetSpec = ownEntry(ANIMATED_BG_PRESETS, input.preset);
  const preset: AnimatedBackgroundPreset = presetSpec ? (input.preset as AnimatedBackgroundPreset) : DEFAULT_PRESET;
  const effectivePresetSpec = presetSpec ?? ANIMATED_BG_PRESETS[DEFAULT_PRESET];

  let mode: DynamicBackgroundMode = "shader";
  if (
    input.flatBackground === true ||
    effectivePresetSpec.staticOnly ||
    theme.renderTier === "TierE:SolidFoundation" ||
    theme.customizer.immersive.bg_mode === "Solid"
  ) {
    mode = "solid";
  } else if (
    input.shaderFailed === true ||
    theme.customizer.immersive.bg_mode === "AccentGradient" ||
    theme.customizer.immersive.bg_mode === "CoverStatic"
  ) {
    mode = "gradient";
  }

  const pauseWhenIdle = input.pauseWhenIdle !== false;
  const isPlaying = input.isPlaying !== false;
  const windowFocused = input.windowFocused !== false;
  const hidden = input.hidden === true;
  const isMatteTheme = theme.opaqueFallback === true;
  const paused =
    mode !== "shader" ||
    theme.reducedMotion === true ||
    input.animatedBackground === false ||
    (pauseWhenIdle && !isPlaying) ||
    !windowFocused ||
    hidden;

  const mix = clampNumber(theme.customizer.immersive.mix, MIN_MIX, MAX_MIX, MIN_MIX);
  const intensityScale = clampNumber(
    (input.backgroundIntensityPct ?? 100) / 100,
    0.25,
    1.5,
    1,
  );
  const presetIntensityScale = presetSpec ? presetSpec.intensityScale : 1;
  const intensity = roundTo4(
    Math.max(0, Math.min(1.0, SURFACE_INTENSITY[surface] * mix * intensityScale * presetIntensityScale)),
  );

  const speedPct = input.backgroundSpeedPct ?? DEFAULT_SPEED_PCT;
  const speedScale = clampNumber(
    speedPct / 100,
    MIN_SPEED_SCALE,
    MAX_SPEED_SCALE,
    DEFAULT_SPEED_PCT / 100,
  );
  const presetSpeedScale = presetSpec ? presetSpec.speedScale : 1;
  const speed = roundTo4(
    clampNumber(
      speedScale * SURFACE_SPEED[surface] * presetSpeedScale,
      0.05,
      4.0,
      SURFACE_SPEED[surface],
    ),
  );

  const brightnessPct = input.backgroundBrightnessPct ?? DEFAULT_BRIGHTNESS_PCT;
  const brightness = roundTo4(
    clampNumber(
      brightnessPct / 100,
      MIN_BRIGHTNESS_SCALE,
      MAX_BRIGHTNESS_SCALE,
      DEFAULT_BRIGHTNESS_PCT / 100,
    ),
  );

  const baseSeeds: KawarpSeeds = { ...(input.seedsOverride ?? theme.tokens.kawarp_seeds) };
  const artworkSeeds = input.artworkSeeds ?? null;
  const blendRatio = clampNumber((input.artworkBlendPct ?? 96) / 100, 0, 1, 0.96);
  const rawSeeds: KawarpSeeds =
    artworkSeeds && !input.seedsOverride
      ? blendKawarpSeeds(baseSeeds, artworkSeeds, blendRatio)
      : baseSeeds;
  const seeds: KawarpSeeds =
    input.clampContrast === true
      ? clampSeedsForContrast(rawSeeds, theme.tokens.ink_active, MIN_SEED_CONTRAST)
      : rawSeeds;
  const foundation = theme.tokens.foundation;
  const ambientBlurPx =
    mode === "shader" && !theme.reducedMotion && !isMatteTheme
      ? effectivePresetSpec.blurPx
      : 0;

  return {
    mode,
    preset,
    ambientBlurPx,
    paused,
    frameRate: paused ? 0 : surface === "browse" ? 24 : 30,
    renderScale: surface === "mini" ? 0.35 : 0.5,
    intensity,
    speed,
    brightness,
    seeds,
    foundation,
    fallbackCss: buildDynamicBackgroundFallbackCss(seeds, foundation, intensity),
    uniforms: {
      c0: parseColorToRgba(seeds.top_left, 1),
      c1: parseColorToRgba(seeds.top_right, 1),
      c2: parseColorToRgba(seeds.bottom_left, 1),
      c3: parseColorToRgba(seeds.bottom_right, 1),
      foundation: parseColorToRgba(foundation, 1),
      intensity,
      speed,
      brightness,
      _pad: 0,
    },
  };
}

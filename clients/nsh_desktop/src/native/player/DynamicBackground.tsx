// Preet desktop — thin immersive adapter delegating to the unified materials DynamicBackground.
// Semantic tokens only: zero raw hex colors, zero duplicate Shader pipeline.
import { parseColorToRgba } from "../../kawarp_shader";
import type { KawarpSeeds, ResolvedTheme } from "../../themes";
import { DynamicBackground as MaterialsDynamicBackground } from "../materials/DynamicBackground";
import type { AnimatedBackgroundPreset } from "../materials/dynamic_background_model";

export interface DynamicBackgroundProps {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly artworkUrl?: string | null;
  readonly getArtworkUrl?: () => string | null;
  readonly getArtworkSeeds?: () => KawarpSeeds | null;
  readonly getIsPlaying?: () => boolean;
  readonly intensity?: number;
  readonly rounded?: number;
  readonly preset?: AnimatedBackgroundPreset;
  readonly artworkSeeds?: KawarpSeeds | null;
  readonly artworkBlendPct?: number;
  readonly flatBackground?: boolean;
  readonly animatedBackground?: boolean;
  readonly backgroundSpeedPct?: number;
  readonly backgroundBrightnessPct?: number;
  readonly pauseWhenIdle?: boolean;
  readonly isPlaying?: boolean;
  readonly testID?: string;
}

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

function clampIntensity(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 1;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

function clampRadius(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.max(0, value);
}

/**
 * Converts any semantic color token (or CSS rgb/rgba string) into a WGSL
 * vec4f tuple of straight sRGB components in 0..1. Never throws: malformed
 * input becomes opaque black.
 */
export function colorToVec4(color: string): readonly [number, number, number, number] {
  const rgba = parseColorToRgba(color, 1);
  const match = /^rgba\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)(?:\s*,\s*([0-9.]+))?\s*\)$/i.exec(rgba);
  if (!match) return [0, 0, 0, 1] as const;
  const r = clampUnit(Number(match[1]) / 255);
  const g = clampUnit(Number(match[2]) / 255);
  const b = clampUnit(Number(match[3]) / 255);
  return [r, g, b, 1] as const;
}

export function DynamicBackground(props: DynamicBackgroundProps) {
  const intensity = () => clampIntensity(props.intensity);
  const radius = () => clampRadius(props.rounded);
  const forceFlat = () =>
    props.flatBackground === true || props.allowAmbient !== true || intensity() <= 0;

  return (
    <MaterialsDynamicBackground
      theme={props.theme}
      surface="immersive"
      animatedBackground={props.animatedBackground ?? props.allowAmbient}
      flatBackground={forceFlat()}
      backgroundIntensityPct={Math.round(intensity() * 100)}
      backgroundSpeedPct={props.backgroundSpeedPct}
      backgroundBrightnessPct={props.backgroundBrightnessPct}
      pauseWhenIdle={props.pauseWhenIdle ?? false}
      isPlaying={props.isPlaying}
      preset={props.preset}
      artworkSeeds={props.artworkSeeds}
      artworkBlendPct={props.artworkBlendPct}
      artworkUrl={props.artworkUrl ?? null}
      getArtworkUrl={props.getArtworkUrl}
      getArtworkSeeds={props.getArtworkSeeds}
      getIsPlaying={props.getIsPlaying}
      testID={props.testID ?? "dynamic-background"}
      style={radius() > 0 ? { borderRadius: radius() } : undefined}
    />
  );
}

// Preet desktop — dynamic ambient background surface (Kawarp shader, gradient, or solid).
// Semantic tokens only: zero raw hex colors.
import { Image, Shader, ShaderEffect, View, computed, effect, platform, signal } from "nsh";
import type { ViewStyle } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import type { KawarpSeeds, ResolvedTheme } from "../../themes";
import {
  DYNAMIC_BACKGROUND_WGSL,
  KAWARP_ARTWORK_EFFECT_WGSL,
  buildDynamicBackgroundFallbackCss,
  lerpArtworkCrossfade,
  lerpSeedTransition,
  resolveDynamicBackground,
  type AnimatedBackgroundPreset,
  type DynamicBackgroundSurface,
} from "./dynamic_background_model";

export interface DynamicBackgroundProps {
  readonly theme: ResolvedTheme;
  readonly surface?: DynamicBackgroundSurface;
  readonly animatedBackground?: boolean;
  readonly flatBackground?: boolean;
  readonly backgroundIntensityPct?: number;
  readonly backgroundSpeedPct?: number;
  readonly backgroundBrightnessPct?: number;
  readonly pauseWhenIdle?: boolean;
  readonly isPlaying?: boolean;
  readonly windowFocused?: boolean;
  readonly hidden?: boolean;
  readonly seedsOverride?: KawarpSeeds | null;
  readonly preset?: AnimatedBackgroundPreset;
  readonly artworkSeeds?: KawarpSeeds | null;
  readonly artworkBlendPct?: number;
  /** Live album artwork URL for true Aeri / ytm-rs Kawarp ShaderEffect backdrop. */
  readonly artworkUrl?: string | null;
  /** Optional reactive getters so parent `<Each>` shells never freeze song changes. */
  readonly getArtworkUrl?: () => string | null;
  readonly getArtworkSeeds?: () => KawarpSeeds | null;
  readonly getIsPlaying?: () => boolean;
  readonly style?: ViewStyle;
  readonly testID?: string;
}

const FILL_STYLE = { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 } as const;

function seedKey(seeds: KawarpSeeds): string {
  return `${seeds.top_left}|${seeds.top_right}|${seeds.bottom_left}|${seeds.bottom_right}`;
}

export function DynamicBackground(props: DynamicBackgroundProps) {
  const isAndroid =
    typeof platform === "object" && platform !== null && platform.os === "android";
  const isLinux =
    typeof platform === "object" && platform !== null && platform.os === "linux";
  const shaderFailed = signal(false);
  const artworkImgFailed = signal(false);
  const transitionSeeds = signal<KawarpSeeds | null>(null);
  const activeArtworkUrl = signal<string | null>(null);
  const prevArtworkUrl = signal<string | null>(null);
  const artworkFadeOpacity = signal(1);

  // All computed() declarations strictly follow every signal/computed they read (no TDZ).
  const safeArtworkUrl = computed(() => {
    const raw = typeof props.getArtworkUrl === "function" ? props.getArtworkUrl() : props.artworkUrl;
    if (typeof raw !== "string") return null;
    const trimmed = raw.trim();
    if (!/^https?:\/\//i.test(trimmed)) return null;
    return trimmed;
  });

  const resolved = computed(() => {
    const rawSeeds =
      typeof props.getArtworkSeeds === "function" ? props.getArtworkSeeds() : props.artworkSeeds;
    const artUrl = safeArtworkUrl();
    const effectiveSeeds =
      rawSeeds ??
      ((isAndroid || isLinux) && artUrl
        ? (() => {
            let h = 2166136261;
            for (let i = 0; i < artUrl.length; i++) {
              h ^= artUrl.charCodeAt(i);
              h = Math.imul(h, 16777619);
            }
            const base = (h >>> 0) % 360;
            const hsl = (hue: number, s: number, l: number) => {
              const hh = ((hue % 360) + 360) % 360;
              const c = (1 - Math.abs(2 * l - 1)) * s;
              const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
              const m = l - c / 2;
              let r = 0, g = 0, b = 0;
              if (hh < 60) { r = c; g = x; }
              else if (hh < 120) { r = x; g = c; }
              else if (hh < 180) { g = c; b = x; }
              else if (hh < 240) { g = x; b = c; }
              else if (hh < 300) { r = x; b = c; }
              else { r = c; b = x; }
              return `rgba(${Math.round((r + m) * 255)}, ${Math.round((g + m) * 255)}, ${Math.round((b + m) * 255)}, 1)`;
            };
            const dark = props.theme.polarity === "dark";
            const sat = dark ? 0.72 : 0.48;
            const l1 = dark ? 0.38 : 0.72;
            const l2 = dark ? 0.26 : 0.80;
            return {
              top_left: hsl(base, sat, l1),
              top_right: hsl(base + 58, sat * 0.94, l2 + 0.06),
              bottom_left: hsl(base + 148, sat * 0.88, l2),
              bottom_right: hsl(base + 228, sat * 0.92, l1 - 0.02),
            };
          })()
        : null);
    return resolveDynamicBackground({
      surface: props.surface ?? "browse",
      theme: props.theme,
      animatedBackground: props.animatedBackground,
      flatBackground: props.flatBackground,
      backgroundIntensityPct: props.backgroundIntensityPct,
      backgroundSpeedPct: props.backgroundSpeedPct,
      backgroundBrightnessPct: props.backgroundBrightnessPct,
      pauseWhenIdle: props.pauseWhenIdle,
      isPlaying: typeof props.getIsPlaying === "function" ? props.getIsPlaying() : props.isPlaying,
      windowFocused: props.windowFocused,
      hidden: props.hidden,
      shaderFailed: shaderFailed(),
      seedsOverride: props.seedsOverride,
      preset: props.preset,
      artworkSeeds: effectiveSeeds,
      artworkBlendPct: props.artworkBlendPct,
      clampContrast: false,
    });
  });

  const activeUniforms = computed(() => {
    const config = resolved();
    const transitioning = transitionSeeds();
    if (!transitioning) return config.uniforms;
    return {
      ...config.uniforms,
      c0: parseColorToRgba(transitioning.top_left, 1),
      c1: parseColorToRgba(transitioning.top_right, 1),
      c2: parseColorToRgba(transitioning.bottom_left, 1),
      c3: parseColorToRgba(transitioning.bottom_right, 1),
    };
  });

  const activeFallbackCss = computed(() => {
    const config = resolved();
    const transitioning = transitionSeeds();
    if (!transitioning) return config.fallbackCss;
    return buildDynamicBackgroundFallbackCss(transitioning, config.foundation, config.intensity);
  });

  const mode = computed(() => resolved().mode);
  const isDark = computed(() => props.theme.polarity === "dark");

  const artworkLayerOpacity = computed(() => (isDark() ? 1.0 : 0.92));
  const artworkUniforms = computed(() => {
    const cfg = resolved();
    return {
      foundation: cfg.uniforms.foundation,
      intensity: 1.0,
      speed: Math.max(1.0, cfg.speed),
      brightness: cfg.brightness,
      is_dark: isDark() ? 1 : 0,
    };
  });
  // Combine optional CSS pre-blur (eliminates tap ghosting on macOS/Windows) with
  // the in-shader 13-tap UV-space blur (guarantees smooth islands on Linux/wgpu).
  const artworkPreBlur = "blur(14px)";

  const showArtworkKawarp = computed(
    () =>
      !isAndroid &&
      !isLinux &&
      mode() !== "solid" &&
      props.flatBackground !== true &&
      (activeArtworkUrl() !== null || prevArtworkUrl() !== null) &&
      !artworkImgFailed(),
  );

  // Very soft atmospheric depth vignette so the blurred color patches glow seamlessly
  // behind the sidebar, top bar, and bottom chrome (Aeri / ytm-rs look).
  const vignetteCss = computed(() => {
    const f = resolved().foundation;
    const edgeAlpha = isDark() ? 0.10 : 0.04;
    const midAlpha = isDark() ? 0.02 : 0.01;
    return `radial-gradient(ellipse at 50% 42%, ${parseColorToRgba(f, 0)} 0%, ${parseColorToRgba(f, midAlpha)} 70%, ${parseColorToRgba(f, edgeAlpha)} 100%)`;
  });

  // Whisper-subtle ambient veil so artwork color patches stay true to the song cover
  // instead of being overwritten by a fixed theme tint. Zero blur, zero raw hex.
  const warmthVeilCss = computed(() => {
    const cfg = resolved();
    const scale = Math.max(0.25, Math.min(1, cfg.intensity));
    const artworkActive = showArtworkKawarp();
    const warmAlpha = (artworkActive ? (isDark() ? 0.02 : 0.015) : isDark() ? 0.08 : 0.05) * scale;
    const coolAlpha = (artworkActive ? (isDark() ? 0.015 : 0.01) : isDark() ? 0.05 : 0.03) * scale;
    const primary = parseColorToRgba(props.theme.tokens.ambient_primary, warmAlpha);
    const secondary = parseColorToRgba(props.theme.tokens.ambient_secondary, coolAlpha);
    const clear = parseColorToRgba(cfg.foundation, 0);
    return `radial-gradient(ellipse at 28% 18%, ${primary} 0%, ${clear} 58%), radial-gradient(ellipse at 78% 76%, ${secondary} 0%, ${clear} 54%)`;
  });

  // Smooth ~1000ms Porter-Duff `over` crossfade when artworkUrl changes between tracks.
  // Outgoing artwork stays at opacity 1 underneath while incoming artwork eases 0 -> 1.
  let currentTrackedArtwork: string | null = null;
  let currentArtworkFailed = false;
  let crossfading = false;
  effect(() => {
    const next = safeArtworkUrl();
    const currentMode = mode();
    const snap =
      props.theme.reducedMotion === true ||
      props.flatBackground === true ||
      currentMode === "solid" ||
      typeof requestAnimationFrame !== "function";

    if (currentTrackedArtwork === next) {
      // If a reactive change (e.g. mode/flat/reducedMotion) interrupted an in-flight fade,
      // settle cleanly instead of leaving prevArtworkUrl mounted and artworkFadeOpacity stuck < 1.
      if (crossfading) {
        crossfading = false;
        prevArtworkUrl.set(null);
        artworkFadeOpacity.set(1);
      }
      return;
    }

    const previous = currentTrackedArtwork;
    const previousFailed = currentArtworkFailed;
    currentTrackedArtwork = next;
    currentArtworkFailed = false;
    artworkImgFailed.set(false);

    if (snap || previous === null || previousFailed || next === null) {
      crossfading = false;
      prevArtworkUrl.set(null);
      activeArtworkUrl.set(next);
      artworkFadeOpacity.set(1);
      return;
    }

    crossfading = true;
    prevArtworkUrl.set(previous);
    activeArtworkUrl.set(next);
    artworkFadeOpacity.set(0);

    let rafId: number | undefined;
    let startTime: number | null = null;
    let cancelled = false;

    const step = (now: number) => {
      if (cancelled) return;
      const timestamp = typeof now === "number" && Number.isFinite(now) ? now : 0;
      if (startTime === null) startTime = timestamp;
      const frame = lerpArtworkCrossfade(timestamp - startTime);
      if (frame.done) {
        rafId = undefined;
        crossfading = false;
        prevArtworkUrl.set(null);
        artworkFadeOpacity.set(1);
        return;
      }
      artworkFadeOpacity.set(frame.toOpacity);
      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);

    return () => {
      cancelled = true;
      if (rafId !== undefined && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(rafId);
      }
      rafId = undefined;
    };
  });

  let lastThemeKey: string | null = null;
  effect(() => {
    const nextTheme = props.theme;
    const key = `${nextTheme.theme.id}:${nextTheme.polarity}`;
    if (lastThemeKey !== null && lastThemeKey !== key) {
      shaderFailed.set(false);
    }
    lastThemeKey = key;
  });

  // Smooth ~600ms seed transition between artwork/theme states. Snaps instantly
  // with zero animation frames when reduced motion is active, the shader is
  // paused/idle/unfocused, surface is flat/solid/gradient, or rAF is unavailable.
  let lastSeedsKey: string | null = null;
  let lastSeeds: KawarpSeeds | null = null;
  let shownSeeds: KawarpSeeds | null = null;
  let lastEmittedSeedKey: string | null = null;

  effect(() => {
    const config = resolved();
    const target = config.seeds;
    const key = seedKey(target);
    const snap =
      props.theme.reducedMotion === true ||
      props.flatBackground === true ||
      config.mode !== "shader" ||
      config.paused === true ||
      typeof requestAnimationFrame !== "function";

    const clearTransition = () => {
      if (shownSeeds === null && lastEmittedSeedKey === null) return;
      shownSeeds = null;
      lastEmittedSeedKey = null;
      transitionSeeds.set(null);
    };

    if (snap) {
      lastSeedsKey = key;
      lastSeeds = target;
      clearTransition();
      return;
    }

    if (lastSeedsKey === null || lastSeeds === null) {
      lastSeedsKey = key;
      lastSeeds = target;
      clearTransition();
      return;
    }

    const pending = shownSeeds;
    if (key === lastSeedsKey && pending === null) {
      lastSeeds = target;
      return;
    }

    const from = pending ?? lastSeeds;
    lastSeedsKey = key;
    lastSeeds = target;

    let rafId: number | undefined;
    let startTime: number | null = null;
    let cancelled = false;

    const step = (now: number) => {
      if (cancelled) return;
      const timestamp = typeof now === "number" && Number.isFinite(now) ? now : 0;
      if (startTime === null) startTime = timestamp;
      const frame = lerpSeedTransition(from, target, timestamp - startTime);
      if (frame.done) {
        rafId = undefined;
        shownSeeds = null;
        lastEmittedSeedKey = null;
        transitionSeeds.set(null);
        return;
      }
      const frameKey = seedKey(frame.seeds);
      if (frameKey !== lastEmittedSeedKey) {
        shownSeeds = frame.seeds;
        lastEmittedSeedKey = frameKey;
        transitionSeeds.set(frame.seeds);
      }
      rafId = requestAnimationFrame(step);
    };

    const fromKey = seedKey(from);
    if (fromKey !== lastEmittedSeedKey) {
      shownSeeds = from;
      lastEmittedSeedKey = fromKey;
      transitionSeeds.set(from);
    }
    rafId = requestAnimationFrame(step);

    return () => {
      cancelled = true;
      if (rafId !== undefined && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(rafId);
      }
      rafId = undefined;
    };
  });

  return (
    <View
      testID={props.testID ?? "dynamic-background"}
      style={{ ...FILL_STYLE, overflow: "hidden", pointerEvents: "none" }}
    >
      <If when={mode() === "solid"}>
        <View
          style={{
            ...FILL_STYLE,
            backgroundColor: resolved().foundation,
            pointerEvents: "none",
            ...props.style,
          }}
        />
      </If>

      <If when={mode() === "gradient"}>
        <View
          style={{
            ...FILL_STYLE,
            backgroundImage: activeFallbackCss(),
            backgroundColor: resolved().foundation,
            pointerEvents: "none",
            ...props.style,
          }}
        />
      </If>

      <If when={mode() === "shader"}>
        <View
          style={{
            ...FILL_STYLE,
            backgroundImage: activeFallbackCss(),
            backgroundColor: resolved().foundation,
            pointerEvents: "none",
            ...props.style,
          }}
        >
          <Shader
            source={DYNAMIC_BACKGROUND_WGSL}
            uniforms={activeUniforms()}
            paused={resolved().paused}
            renderScale={isAndroid ? 0.22 : resolved().renderScale}
            frameRate={resolved().frameRate}
            onError={() => shaderFailed.set(true)}
            style={{ width: "100%", height: "100%" }}
          />
        </View>
      </If>

      <If when={showArtworkKawarp()}>
        <View
          testID="dynamic-background-kawarp-artwork"
          style={{
            ...FILL_STYLE,
            overflow: "hidden",
            pointerEvents: "none",
            opacity: artworkLayerOpacity(),
            ...props.style,
          }}
        >
          <ShaderEffect
            source={KAWARP_ARTWORK_EFFECT_WGSL}
            uniforms={artworkUniforms()}
            paused={resolved().paused}
            maxSampleOffset={0}
            style={{ ...FILL_STYLE, width: "100%", height: "100%", overflow: "hidden" }}
          >
            <If when={prevArtworkUrl() !== null}>
              <Image
                src={prevArtworkUrl()!}
                accessibilityLabel=""
                style={{
                  ...FILL_STYLE,
                  width: "100%",
                  height: "100%",
                  objectFit: "cover",
                  filter: artworkPreBlur,
                  opacity: 1,
                }}
              />
            </If>
            <If when={activeArtworkUrl() !== null}>
              <Image
                src={activeArtworkUrl()!}
                accessibilityLabel=""
                onError={() => {
                  currentArtworkFailed = true;
                  artworkImgFailed.set(true);
                }}
                style={{
                  ...FILL_STYLE,
                  width: "100%",
                  height: "100%",
                  objectFit: "cover",
                  filter: artworkPreBlur,
                  opacity: artworkFadeOpacity(),
                }}
              />
            </If>
          </ShaderEffect>
        </View>
      </If>

      <If when={showArtworkKawarp()}>
        <View
          testID="dynamic-background-artwork-scrim"
          style={{
            ...FILL_STYLE,
            backgroundColor: isDark() ? "rgba(12, 10, 14, 0.08)" : "rgba(255, 255, 255, 0.04)",
            pointerEvents: "none",
          }}
        />
      </If>

      <If when={!showArtworkKawarp() && mode() !== "solid" && props.flatBackground !== true}>
        <View
          testID="dynamic-background-warmth-veil"
          style={{
            ...FILL_STYLE,
            backgroundImage: warmthVeilCss(),
            pointerEvents: "none",
          }}
        />
        <View
          testID="dynamic-background-depth-vignette"
          style={{
            ...FILL_STYLE,
            backgroundImage: vignetteCss(),
            pointerEvents: "none",
          }}
        />
      </If>
    </View>
  );
}

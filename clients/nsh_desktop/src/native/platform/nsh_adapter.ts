/**
 * Defensive bridge from an NSH 0.12 runtime surface to Preet's platform provider.
 * Zero top-level `"nsh"` imports: callers pass the runtime in, so this module
 * runs directly under `bun test`.
 */

import type {
  ColorScheme,
  DeviceIdiom,
  Edges,
  KeyboardFrame,
  PlatformProvider,
  PlatformSnapshot,
  TargetOs,
  ViewportSize,
} from "./platform_types";
import { DEFAULT_PLATFORM_SNAPSHOT } from "./platform_provider";
import {
  createHapticsController,
  type HapticsController,
  type HapticsOptions,
  type NshHapticsHostLike,
} from "./haptics";

export interface NshRuntimeLike {
  readonly platform?: {
    readonly os?: string;
    readonly version?: string;
    readonly idiom?: string;
    readonly desktop?: boolean;
    readonly catalyst?: boolean;
  };
  readonly windowSize?: () => Partial<ViewportSize>;
  readonly safeAreaInsets?: () => Partial<Edges>;
  readonly keyboardFrame?: () => Partial<KeyboardFrame>;
  readonly colorScheme?: () => string;
  readonly fontScale?: () => number;
  readonly pixelRatio?: () => number;
  readonly reducedMotion?: () => boolean;
  readonly reducedTransparency?: () => boolean;
  readonly haptics?: NshHapticsHostLike;
}

export interface NshMobileLike {
  readonly isAvailable?: boolean;
}

type MutableSnapshot = {
  -readonly [K in keyof PlatformSnapshot]?: PlatformSnapshot[K];
};

const TARGET_OS: readonly string[] = ["ios", "android", "macos", "windows", "linux", "web"];
const DEVICE_IDIOMS: readonly string[] = ["phone", "pad", "mac", "tv", "desktop", "terminal"];
const COLOR_SCHEMES: readonly string[] = ["light", "dark"];

function readAccessor<T>(runtime: object, accessor: (() => T) | undefined): T | undefined {
  if (typeof accessor !== "function") return undefined;
  try {
    return accessor.call(runtime);
  } catch {
    return undefined;
  }
}

function positiveNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function nonNegativeNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function readViewport(runtime: NshRuntimeLike): ViewportSize | undefined {
  const raw = readAccessor(runtime, runtime.windowSize);
  if (raw === null || typeof raw !== "object") return undefined;
  const fallback = DEFAULT_PLATFORM_SNAPSHOT.viewport;
  return {
    width: positiveNumber(raw.width) ?? fallback.width,
    height: positiveNumber(raw.height) ?? fallback.height,
  };
}

function readEdges(runtime: NshRuntimeLike): Edges | undefined {
  const raw = readAccessor(runtime, runtime.safeAreaInsets);
  if (raw === null || typeof raw !== "object") return undefined;
  return {
    top: nonNegativeNumber(raw.top) ?? 0,
    right: nonNegativeNumber(raw.right) ?? 0,
    bottom: nonNegativeNumber(raw.bottom) ?? 0,
    left: nonNegativeNumber(raw.left) ?? 0,
  };
}

function readKeyboard(runtime: NshRuntimeLike): KeyboardFrame | undefined {
  const raw = readAccessor(runtime, runtime.keyboardFrame);
  if (raw === null || typeof raw !== "object") return undefined;
  return {
    height: nonNegativeNumber(raw.height) ?? 0,
    duration: nonNegativeNumber(raw.duration) ?? 0,
  };
}

/**
 * Wraps the NSH runtime surface in a lazy provider. Every accessor is optional:
 * missing, invalid, or throwing accessors simply omit their snapshot field.
 */
export function createNshPlatformProvider(
  runtime: NshRuntimeLike | null | undefined,
  mobile?: NshMobileLike,
): PlatformProvider {
  return () => {
    const snapshot: MutableSnapshot = {};
    if (runtime === null || runtime === undefined || typeof runtime !== "object") {
      snapshot.tabBarAvailable = mobile?.isAvailable === true;
      return snapshot;
    }

    let platform: NshRuntimeLike["platform"];
    try {
      platform = runtime.platform;
    } catch {
      platform = undefined;
    }
    if (platform !== null && typeof platform === "object") {
      if (typeof platform.os === "string" && TARGET_OS.includes(platform.os)) {
        snapshot.os = platform.os as TargetOs;
      }
      if (typeof platform.version === "string") snapshot.version = platform.version;
      if (typeof platform.idiom === "string" && DEVICE_IDIOMS.includes(platform.idiom)) {
        snapshot.idiom = platform.idiom as DeviceIdiom;
      }
      if (typeof platform.desktop === "boolean") snapshot.desktop = platform.desktop;
      if (typeof platform.catalyst === "boolean") snapshot.catalyst = platform.catalyst;
    }

    const scheme = readAccessor(runtime, runtime.colorScheme);
    if (typeof scheme === "string" && COLOR_SCHEMES.includes(scheme)) {
      snapshot.colorScheme = scheme as ColorScheme;
    }

    const viewport = readViewport(runtime);
    if (viewport) snapshot.viewport = viewport;

    const safeArea = readEdges(runtime);
    if (safeArea) snapshot.safeArea = safeArea;

    const keyboard = readKeyboard(runtime);
    if (keyboard) snapshot.keyboard = keyboard;

    const fontScale = positiveNumber(readAccessor(runtime, runtime.fontScale));
    if (fontScale !== undefined) snapshot.fontScale = fontScale;

    const pixelRatio = positiveNumber(readAccessor(runtime, runtime.pixelRatio));
    if (pixelRatio !== undefined) snapshot.pixelRatio = pixelRatio;

    const reducedMotion = readAccessor(runtime, runtime.reducedMotion);
    if (typeof reducedMotion === "boolean") snapshot.reducedMotion = reducedMotion;

    const reducedTransparency = readAccessor(runtime, runtime.reducedTransparency);
    if (typeof reducedTransparency === "boolean") {
      snapshot.reducedTransparency = reducedTransparency;
    }

    snapshot.tabBarAvailable = mobile?.isAvailable === true;
    return snapshot;
  };
}


/**
 * Builds a haptics controller bridged from the NSH runtime surface. Missing
 * runtimes or hosts degrade to a silent no-op; reduced motion is read from the
 * runtime accessor on every trigger unless the caller overrides it.
 */
export function createNshHapticsController(
  runtime: NshRuntimeLike | null | undefined,
  options: Omit<HapticsOptions, "host"> = {},
): HapticsController {
  const safeRuntime =
    runtime !== null && runtime !== undefined && typeof runtime === "object"
      ? runtime
      : undefined;

  const reducedMotion =
    options.reducedMotion ??
    (() => {
      if (!safeRuntime) return false;
      return readAccessor(safeRuntime, safeRuntime.reducedMotion) === true;
    });

  return createHapticsController({
    ...options,
    host: safeRuntime?.haptics,
    reducedMotion,
  });
}

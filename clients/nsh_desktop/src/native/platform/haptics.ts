/**
 * Defensive haptics bridge for Preet's NSH surface (frozen §2.3 contract).
 * Zero top-level `"nsh"` imports: callers pass a host in, so this module
 * runs directly under `bun test`.
 */

export type PreetHapticEvent =
  | "selection"
  | "detent"
  | "success"
  | "warning"
  | "impact_light"
  | "impact_medium";

export interface HapticsController {
  trigger(event: PreetHapticEvent): void;
}

/** Optional, defensively-read host surface bridged from NSH or a test double. */
export interface NshHapticsHostLike {
  readonly trigger?: (event: PreetHapticEvent) => void;
  readonly selection?: () => void;
  readonly impact?: (style: "light" | "medium") => void;
  readonly notification?: (kind: "success" | "warning") => void;
}

export interface HapticsOptions {
  readonly host?: NshHapticsHostLike | null;
  readonly enabled?: boolean | (() => boolean);
  readonly reducedMotion?: boolean | (() => boolean);
  readonly minIntervalMs?: number;
  readonly now?: () => number;
}

export const DEFAULT_HAPTICS_MIN_INTERVAL_MS = 45;

export const NOOP_HAPTICS_CONTROLLER: HapticsController = {
  trigger(_event: PreetHapticEvent): void {
    // intentionally empty: unsupported surfaces stay silent
  },
};

function readFlag(
  source: boolean | (() => boolean) | undefined,
  fallback: boolean,
): boolean {
  if (typeof source === "function") {
    try {
      return source() === true;
    } catch {
      return fallback;
    }
  }
  return typeof source === "boolean" ? source : fallback;
}

function sanitizeMinInterval(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_HAPTICS_MIN_INTERVAL_MS;
  }
  return value >= 0 ? value : 0;
}

function invokeSafely(fn: (() => void) | undefined): void {
  if (typeof fn !== "function") return;
  try {
    fn();
  } catch {
    // Throwing native bridges must never escape into render/gesture paths.
  }
}

function readTimestamp(now: () => number): number | undefined {
  try {
    const value = now();
    return typeof value === "number" && Number.isFinite(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

export function createHapticsController(options: HapticsOptions = {}): HapticsController {
  const { host } = options;
  const minIntervalMs = sanitizeMinInterval(options.minIntervalMs);
  const now = options.now ?? (() => Date.now());
  let lastTriggerAt: number | undefined;

  const isEnabled = (): boolean => readFlag(options.enabled, true);
  const isReducedMotion = (): boolean => readFlag(options.reducedMotion, false);

  const dispatch = (event: PreetHapticEvent): void => {
    if (!host) return;
    if (!isEnabled() || isReducedMotion()) return;

    const timestamp = readTimestamp(now);
    if (timestamp === undefined) return;
    if (lastTriggerAt !== undefined) {
      const elapsed = timestamp - lastTriggerAt;
      // Clock rollbacks (e.g. NTP adjustment) reset the window instead of
      // permanently silencing haptics until the clock catches back up.
      if (elapsed >= 0 && elapsed < minIntervalMs) {
        return;
      }
    }
    lastTriggerAt = timestamp;

    if (typeof host.trigger === "function") {
      invokeSafely(() => host.trigger!(event));
      return;
    }

    switch (event) {
      case "selection":
        invokeSafely(host.selection ? () => host.selection!() : undefined);
        return;
      case "detent":
        if (typeof host.impact === "function") {
          invokeSafely(() => host.impact!("light"));
        } else {
          invokeSafely(host.selection ? () => host.selection!() : undefined);
        }
        return;
      case "impact_light":
        invokeSafely(host.impact ? () => host.impact!("light") : undefined);
        return;
      case "impact_medium":
        invokeSafely(host.impact ? () => host.impact!("medium") : undefined);
        return;
      case "success":
        invokeSafely(host.notification ? () => host.notification!("success") : undefined);
        return;
      case "warning":
        invokeSafely(host.notification ? () => host.notification!("warning") : undefined);
        return;
    }
  };

  return { trigger: dispatch };
}

/**
 * True when a value crosses the unity (100%) detent boundary in either
 * direction. Landing on unity from either side counts; staying on the same
 * side or resting at unity does not.
 */
export function didCrossUnityDetent(
  prevVolumePct: number,
  nextVolumePct: number,
  unityPct = 100,
): boolean {
  if (
    !Number.isFinite(prevVolumePct) ||
    !Number.isFinite(nextVolumePct) ||
    !Number.isFinite(unityPct)
  ) {
    return false;
  }
  const crossedUp = prevVolumePct < unityPct && nextVolumePct >= unityPct;
  const crossedDown = prevVolumePct > unityPct && nextVolumePct <= unityPct;
  return crossedUp || crossedDown;
}

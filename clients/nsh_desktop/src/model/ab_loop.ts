// Pure A-B loop & playback speed preset state machine.
// Zero "nsh" imports, zero raw color literals, zero side effects.

export const SPEED_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;
export type SpeedPreset = (typeof SPEED_PRESETS)[number];

export const MIN_SPEED = SPEED_PRESETS[0];
export const MAX_SPEED = SPEED_PRESETS[SPEED_PRESETS.length - 1];
export const DEFAULT_SPEED: SpeedPreset = 1;
export const DEFAULT_MIN_LOOP_SPAN_MS = 100;

export interface AbLoopState {
  readonly pointAMs: number | null;
  readonly pointBMs: number | null;
  readonly speed: number;
}

export interface LoopWrapResult {
  readonly positionMs: number;
  readonly wrapped: boolean;
}

export type AbLoopAction =
  | { readonly type: "set_a"; readonly positionMs: number; readonly durationMs: number }
  | { readonly type: "set_b"; readonly positionMs: number; readonly durationMs: number }
  | { readonly type: "clear_loop" }
  | { readonly type: "set_speed"; readonly speed: number }
  | { readonly type: "cycle_speed"; readonly direction?: 1 | -1 }
  | { readonly type: "reset_speed" }
  | { readonly type: "track_changed"; readonly preserveSpeed?: boolean }
  | { readonly type: "clamp_duration"; readonly durationMs: number };

export function createAbLoopState(initialSpeed: number = DEFAULT_SPEED): AbLoopState {
  return {
    pointAMs: null,
    pointBMs: null,
    speed: clampSpeed(initialSpeed),
  };
}

export function normalizeDurationMs(durationMs: number): number {
  if (typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs <= 0) {
    return 0;
  }
  return Math.round(durationMs);
}

export function clampPositionMs(positionMs: number, durationMs: number): number {
  const safeDuration = normalizeDurationMs(durationMs);
  if (safeDuration <= 0) return 0;
  if (typeof positionMs !== "number" || !Number.isFinite(positionMs) || positionMs <= 0) {
    return 0;
  }
  const rounded = Math.round(positionMs);
  return rounded > safeDuration ? safeDuration : rounded;
}

export function clampSpeed(speed: number): number {
  if (typeof speed !== "number" || !Number.isFinite(speed)) return DEFAULT_SPEED;
  if (speed < MIN_SPEED) return MIN_SPEED;
  if (speed > MAX_SPEED) return MAX_SPEED;
  return speed;
}

export function isLoopActive(state: AbLoopState | null | undefined): boolean {
  if (!state) return false;
  const { pointAMs, pointBMs } = state;
  return (
    typeof pointAMs === "number" &&
    typeof pointBMs === "number" &&
    Number.isFinite(pointAMs) &&
    Number.isFinite(pointBMs) &&
    pointAMs >= 0 &&
    pointBMs > pointAMs
  );
}

function coerceState(state: AbLoopState | null | undefined): AbLoopState {
  if (!state || typeof state !== "object") return createAbLoopState();
  const pointAMs =
    typeof state.pointAMs === "number" && Number.isFinite(state.pointAMs) ? state.pointAMs : null;
  const pointBMs =
    typeof state.pointBMs === "number" && Number.isFinite(state.pointBMs) ? state.pointBMs : null;
  const speed = clampSpeed(state.speed);
  if (pointAMs === state.pointAMs && pointBMs === state.pointBMs && speed === state.speed) {
    return state;
  }
  return { pointAMs, pointBMs, speed };
}

function normalizeMinSpanMs(minSpanMs: number): number {
  if (typeof minSpanMs !== "number" || !Number.isFinite(minSpanMs) || minSpanMs < 1) {
    return DEFAULT_MIN_LOOP_SPAN_MS;
  }
  return Math.round(minSpanMs);
}

export function setLoopA(
  state: AbLoopState,
  positionMs: number,
  durationMs: number,
  minSpanMs: number = DEFAULT_MIN_LOOP_SPAN_MS,
): AbLoopState {
  const base = coerceState(state);
  const safeDuration = normalizeDurationMs(durationMs);
  if (safeDuration <= 0) {
    return clearLoop(base);
  }
  const safeMinSpan = normalizeMinSpanMs(minSpanMs);
  const nextA = clampPositionMs(positionMs, safeDuration);

  let nextB: number | null = base.pointBMs;
  if (typeof nextB !== "number" || !Number.isFinite(nextB)) {
    nextB = null;
  } else {
    nextB = clampPositionMs(nextB, safeDuration);
    if (nextB - nextA < safeMinSpan) {
      nextB = null;
    }
  }

  return {
    ...base,
    pointAMs: nextA,
    pointBMs: nextB,
  };
}

export function setLoopB(
  state: AbLoopState,
  positionMs: number,
  durationMs: number,
  minSpanMs: number = DEFAULT_MIN_LOOP_SPAN_MS,
): AbLoopState {
  const current = coerceState(state);
  const safeDuration = normalizeDurationMs(durationMs);
  if (safeDuration <= 0) {
    return clearLoop(current);
  }
  const safeMinSpan = normalizeMinSpanMs(minSpanMs);
  const nextB = clampPositionMs(positionMs, safeDuration);

  const hasValidA =
    typeof current.pointAMs === "number" &&
    Number.isFinite(current.pointAMs) &&
    current.pointAMs >= 0;

  const baseA = hasValidA ? clampPositionMs(current.pointAMs as number, safeDuration) : 0;
  if (nextB - baseA < safeMinSpan) {
    return current;
  }

  return {
    ...current,
    pointAMs: baseA,
    pointBMs: nextB,
  };
}

export function clearLoop(state: AbLoopState): AbLoopState {
  const current = coerceState(state);
  if (current.pointAMs === null && current.pointBMs === null) {
    return current;
  }
  return {
    ...current,
    pointAMs: null,
    pointBMs: null,
  };
}

export function clampLoopToDuration(
  state: AbLoopState,
  durationMs: number,
  minSpanMs: number = DEFAULT_MIN_LOOP_SPAN_MS,
): AbLoopState {
  const current = coerceState(state);
  const safeDuration = normalizeDurationMs(durationMs);
  if (safeDuration <= 0) {
    return clearLoop(current);
  }
  const safeMinSpan = normalizeMinSpanMs(minSpanMs);

  const rawA = current.pointAMs;
  const rawB = current.pointBMs;
  const nextA =
    typeof rawA === "number" && Number.isFinite(rawA)
      ? clampPositionMs(rawA, safeDuration)
      : null;
  let nextB =
    typeof rawB === "number" && Number.isFinite(rawB)
      ? clampPositionMs(rawB, safeDuration)
      : null;

  if (nextA !== null && nextB !== null && nextB - nextA < safeMinSpan) {
    nextB = null;
  }
  if (nextA === null && nextB !== null && nextB < safeMinSpan) {
    nextB = null;
  }

  if (nextA === current.pointAMs && nextB === current.pointBMs) {
    return current;
  }

  return {
    ...current,
    pointAMs: nextA,
    pointBMs: nextB,
  };
}

export function wrapLoopPosition(
  positionMs: number,
  state: AbLoopState,
  durationMs: number,
): LoopWrapResult {
  const safeDuration = normalizeDurationMs(durationMs);
  if (safeDuration <= 0) {
    return { positionMs: 0, wrapped: false };
  }

  const current = coerceState(state);
  const clampedPos = clampPositionMs(positionMs, safeDuration);
  if (!isLoopActive(current)) {
    return { positionMs: clampedPos, wrapped: false };
  }

  const a = clampPositionMs(current.pointAMs as number, safeDuration);
  const b = clampPositionMs(current.pointBMs as number, safeDuration);
  if (b <= a) {
    return { positionMs: clampedPos, wrapped: false };
  }

  if (clampedPos < b) {
    return { positionMs: clampedPos, wrapped: false };
  }

  const span = b - a;
  const overflow = clampedPos - a;
  return {
    positionMs: a + (overflow % span),
    wrapped: true,
  };
}

export function setPlaybackSpeed(state: AbLoopState, speed: number): AbLoopState {
  const current = coerceState(state);
  const nextSpeed = clampSpeed(speed);
  if (nextSpeed === current.speed) return current;
  return {
    ...current,
    speed: nextSpeed,
  };
}

export function cyclePlaybackSpeed(
  currentSpeed: number,
  direction: 1 | -1 = 1,
): SpeedPreset {
  const safeSpeed = clampSpeed(currentSpeed);
  const eps = 1e-6;
  const lastIdx = SPEED_PRESETS.length - 1;

  if (direction !== -1) {
    for (let i = 0; i < SPEED_PRESETS.length; i++) {
      if (SPEED_PRESETS[i] > safeSpeed + eps) {
        return SPEED_PRESETS[i];
      }
    }
    return SPEED_PRESETS[0];
  }

  for (let i = lastIdx; i >= 0; i--) {
    if (SPEED_PRESETS[i] < safeSpeed - eps) {
      return SPEED_PRESETS[i];
    }
  }
  return SPEED_PRESETS[lastIdx];
}

export function formatSpeedLabel(speed: number): string {
  const safe = clampSpeed(speed);
  const text = Number.isInteger(safe) ? String(safe) : String(Number(safe.toFixed(2)));
  return `${text}x`;
}

export function reduceAbLoop(state: AbLoopState, action: AbLoopAction): AbLoopState {
  if (!action || typeof action !== "object") return coerceState(state);
  switch (action.type) {
    case "set_a":
      return setLoopA(state, action.positionMs, action.durationMs);
    case "set_b":
      return setLoopB(state, action.positionMs, action.durationMs);
    case "clear_loop":
      return clearLoop(state);
    case "set_speed":
      return setPlaybackSpeed(state, action.speed);
    case "cycle_speed":
      return setPlaybackSpeed(state, cyclePlaybackSpeed(state.speed, action.direction ?? 1));
    case "reset_speed":
      return setPlaybackSpeed(state, DEFAULT_SPEED);
    case "track_changed":
      return action.preserveSpeed === false
        ? createAbLoopState(DEFAULT_SPEED)
        : clearLoop(state);
    case "clamp_duration":
      return clampLoopToDuration(state, action.durationMs);
    default:
      return coerceState(state);
  }
}

// Pure Preet desktop sleep timer state machine.
// Zero "nsh" imports, zero raw color literals, zero side effects, zero input mutation.

export type SleepTimerPreset = "off" | "15m" | "30m" | "45m" | "60m" | "end_of_track";

export interface SleepTimerPresetOption {
  readonly preset: SleepTimerPreset;
  readonly label: string;
  readonly durationMs: number | null;
}

export interface SleepTimerState {
  readonly preset: SleepTimerPreset;
  readonly startedAtMs: number | null;
  readonly endsAtMs: number | null;
}

export const SLEEP_TIMER_FADE_OUT_MS = 10_000;

const MS_PER_MINUTE = 60_000;

const PRESET_DURATIONS: Readonly<Record<SleepTimerPreset, number | null>> = {
  off: null,
  "15m": 15 * MS_PER_MINUTE,
  "30m": 30 * MS_PER_MINUTE,
  "45m": 45 * MS_PER_MINUTE,
  "60m": 60 * MS_PER_MINUTE,
  end_of_track: null,
};

export const SLEEP_TIMER_OPTIONS: readonly SleepTimerPresetOption[] = [
  { preset: "off", label: "Off", durationMs: PRESET_DURATIONS.off },
  { preset: "15m", label: "15m", durationMs: PRESET_DURATIONS["15m"] },
  { preset: "30m", label: "30m", durationMs: PRESET_DURATIONS["30m"] },
  { preset: "45m", label: "45m", durationMs: PRESET_DURATIONS["45m"] },
  { preset: "60m", label: "60m", durationMs: PRESET_DURATIONS["60m"] },
  { preset: "end_of_track", label: "End of track", durationMs: null },
];

export const SLEEP_TIMER_OFF: SleepTimerState = {
  preset: "off",
  startedAtMs: null,
  endsAtMs: null,
};

function normalizeNowMs(nowMs: number): number {
  return typeof nowMs === "number" && Number.isFinite(nowMs) ? nowMs : 0;
}

function isKnownPreset(preset: unknown): preset is SleepTimerPreset {
  return (
    preset === "off" ||
    preset === "15m" ||
    preset === "30m" ||
    preset === "45m" ||
    preset === "60m" ||
    preset === "end_of_track"
  );
}

/** Duration of a timed preset in ms; null for "off" and "end_of_track". */
export function sleepTimerPresetDurationMs(preset: SleepTimerPreset): number | null {
  return isKnownPreset(preset) ? PRESET_DURATIONS[preset] : null;
}

/** Starts (or replaces) the sleep timer. Unknown presets fall back to off. */
export function startSleepTimer(preset: SleepTimerPreset, nowMs: number): SleepTimerState {
  if (!isKnownPreset(preset) || preset === "off") return SLEEP_TIMER_OFF;
  const now = normalizeNowMs(nowMs);
  if (preset === "end_of_track") {
    return { preset, startedAtMs: now, endsAtMs: null };
  }
  const durationMs = PRESET_DURATIONS[preset] as number;
  return { preset, startedAtMs: now, endsAtMs: now + durationMs };
}

/** Cancels any active sleep timer. */
export function cancelSleepTimer(): SleepTimerState {
  return SLEEP_TIMER_OFF;
}

/** True when a preset other than "off" is configured (even if elapsed). */
export function hasActiveSleepTimer(state: SleepTimerState | null | undefined): boolean {
  return !!state && isKnownPreset(state.preset) && state.preset !== "off";
}

/** Remaining timed milliseconds, clamped to >= 0. Zero for off, end_of_track, or malformed state. */
export function sleepTimerRemainingMs(state: SleepTimerState | null | undefined, nowMs: number): number {
  if (!state || !isKnownPreset(state.preset) || state.preset === "off" || state.preset === "end_of_track") {
    return 0;
  }
  if (typeof state.endsAtMs !== "number" || !Number.isFinite(state.endsAtMs)) return 0;
  const now = normalizeNowMs(nowMs);
  return Math.max(0, state.endsAtMs - now);
}

/** True once a timed preset has reached or passed its deadline. */
export function isSleepTimerExpired(state: SleepTimerState | null | undefined, nowMs: number): boolean {
  if (!state || !isKnownPreset(state.preset) || state.preset === "off" || state.preset === "end_of_track") {
    return false;
  }
  if (typeof state.endsAtMs !== "number" || !Number.isFinite(state.endsAtMs)) return false;
  return normalizeNowMs(nowMs) >= state.endsAtMs;
}

/**
 * Soft fade-out envelope gain (0..1) for remaining timed milliseconds.
 * Full gain until the last SLEEP_TIMER_FADE_OUT_MS, then a raised-cosine ramp
 * with zero slope at both ends so the fade never clicks at start or stop.
 */
export function fadeOutGainForRemainingMs(remainingMs: number): number {
  if (typeof remainingMs !== "number" || !Number.isFinite(remainingMs)) return 0;
  if (remainingMs >= SLEEP_TIMER_FADE_OUT_MS) return 1;
  if (remainingMs <= 0) return 0;
  const elapsedInFade = (SLEEP_TIMER_FADE_OUT_MS - remainingMs) / SLEEP_TIMER_FADE_OUT_MS;
  return 0.5 * (1 + Math.cos(Math.PI * elapsedInFade));
}

/**
 * Fade-out envelope gain for the current sleep timer state.
 * Off and end_of_track do not fade from this timed envelope (gain stays 1).
 */
export function sleepTimerFadeOutGain(state: SleepTimerState | null | undefined, nowMs: number): number {
  if (!state || !isKnownPreset(state.preset) || state.preset === "off" || state.preset === "end_of_track") {
    return 1;
  }
  if (typeof state.endsAtMs !== "number" || !Number.isFinite(state.endsAtMs)) return 1;
  return fadeOutGainForRemainingMs(sleepTimerRemainingMs(state, nowMs));
}

/**
 * Formats remaining time as m:ss (h:mm:ss past an hour), matching the TUI.
 * Empty when inactive/expired; "End of track" for the end_of_track preset.
 */
export function formatSleepTimerRemaining(remainingMs: number, endOfTrack: boolean): string {
  if (endOfTrack) return "End of track";
  if (typeof remainingMs !== "number" || !Number.isFinite(remainingMs) || remainingMs <= 0) return "";
  const wholeMs = Math.floor(remainingMs);
  const extra = wholeMs % 1000 > 0 ? 1 : 0;
  const totalSeconds = Math.floor(wholeMs / 1000) + extra;
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const secondsLabel = seconds < 10 ? `0${seconds}` : `${seconds}`;
  if (hours > 0) {
    const minutesLabel = minutes < 10 ? `0${minutes}` : `${minutes}`;
    return `${hours}:${minutesLabel}:${secondsLabel}`;
  }
  return `${minutes}:${secondsLabel}`;
}

/** Countdown text for a state at nowMs; empty when off or expired. */
export function formatSleepTimerCountdown(state: SleepTimerState | null | undefined, nowMs: number): string {
  if (!state || !isKnownPreset(state.preset) || state.preset === "off") return "";
  if (state.preset === "end_of_track") return "End of track";
  return formatSleepTimerRemaining(sleepTimerRemainingMs(state, nowMs), false);
}

/** Status-bar indicator; empty when no countdown should be shown. */
export function formatSleepTimerIndicator(state: SleepTimerState | null | undefined, nowMs: number): string {
  const formatted = formatSleepTimerCountdown(state, nowMs);
  return formatted.length === 0 ? "" : `sleep timer: ${formatted}`;
}

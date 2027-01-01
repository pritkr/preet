import { describe, expect, it } from "bun:test";
import {
  cancelSleepTimer,
  fadeOutGainForRemainingMs,
  formatSleepTimerCountdown,
  formatSleepTimerIndicator,
  formatSleepTimerRemaining,
  hasActiveSleepTimer,
  isSleepTimerExpired,
  SLEEP_TIMER_FADE_OUT_MS,
  SLEEP_TIMER_OFF,
  SLEEP_TIMER_OPTIONS,
  sleepTimerFadeOutGain,
  sleepTimerPresetDurationMs,
  sleepTimerRemainingMs,
  startSleepTimer,
  type SleepTimerPreset,
} from "./sleep_timer_model";

describe("sleep timer presets", () => {
  it("exposes off, 15m, 30m, 45m, 60m and end_of_track in order", () => {
    expect(SLEEP_TIMER_OPTIONS.map((option) => option.preset)).toEqual([
      "off",
      "15m",
      "30m",
      "45m",
      "60m",
      "end_of_track",
    ]);
    expect(SLEEP_TIMER_OPTIONS.map((option) => option.label)).toEqual([
      "Off",
      "15m",
      "30m",
      "45m",
      "60m",
      "End of track",
    ]);
    expect(SLEEP_TIMER_OPTIONS.every((option) => option.label.trim().length > 0)).toBe(true);
  });

  it("maps timed presets to durations and non-timed presets to null", () => {
    expect(SLEEP_TIMER_OPTIONS.map((option) => option.durationMs)).toEqual([
      null,
      15 * 60_000,
      30 * 60_000,
      45 * 60_000,
      60 * 60_000,
      null,
    ]);
    expect(sleepTimerPresetDurationMs("15m")).toBe(900_000);
    expect(sleepTimerPresetDurationMs("60m")).toBe(3_600_000);
    expect(sleepTimerPresetDurationMs("end_of_track")).toBeNull();
    expect(sleepTimerPresetDurationMs("off")).toBeNull();
    expect(sleepTimerPresetDurationMs("bogus" as SleepTimerPreset)).toBeNull();
  });
});

describe("sleep timer state machine", () => {
  it("starts off and has no active timer", () => {
    expect(SLEEP_TIMER_OFF).toEqual({ preset: "off", startedAtMs: null, endsAtMs: null });
    expect(hasActiveSleepTimer(SLEEP_TIMER_OFF)).toBe(false);
    expect(hasActiveSleepTimer(cancelSleepTimer())).toBe(false);
    expect(hasActiveSleepTimer(null)).toBe(false);
  });

  it("starts timed presets from nowMs", () => {
    const state = startSleepTimer("15m", 1_000);
    expect(state.preset).toBe("15m");
    expect(state.startedAtMs).toBe(1_000);
    expect(state.endsAtMs).toBe(1_000 + 900_000);
    expect(hasActiveSleepTimer(state)).toBe(true);
    expect(isSleepTimerExpired(state, 1_000)).toBe(false);
  });

  it("starts end_of_track without a deadline", () => {
    const state = startSleepTimer("end_of_track", 500);
    expect(state.preset).toBe("end_of_track");
    expect(state.startedAtMs).toBe(500);
    expect(state.endsAtMs).toBeNull();
    expect(hasActiveSleepTimer(state)).toBe(true);
    expect(sleepTimerRemainingMs(state, 10_000)).toBe(0);
    expect(isSleepTimerExpired(state, 999_999_999)).toBe(false);
    expect(sleepTimerFadeOutGain(state, 10_000)).toBe(1);
  });

  it("falls back to off for invalid presets or off", () => {
    expect(startSleepTimer("off", 123)).toEqual(SLEEP_TIMER_OFF);
    expect(startSleepTimer("2h" as SleepTimerPreset, 123)).toEqual(SLEEP_TIMER_OFF);
    expect(hasActiveSleepTimer(startSleepTimer("off", 0))).toBe(false);
  });

  it("treats non-finite nowMs defensively", () => {
    const nanState = startSleepTimer("15m", Number.NaN);
    expect(nanState.startedAtMs).toBe(0);
    expect(nanState.endsAtMs).toBe(900_000);
    expect(sleepTimerRemainingMs(nanState, Number.NaN)).toBe(900_000);
    expect(sleepTimerRemainingMs(nanState, Number.NEGATIVE_INFINITY)).toBe(900_000);
    expect(sleepTimerRemainingMs(nanState, Number.POSITIVE_INFINITY)).toBe(900_000);
    expect(isSleepTimerExpired(nanState, Number.NaN)).toBe(false);
  });

  it("counts down remaining time and clamps at zero", () => {
    const state = startSleepTimer("30m", 10_000);
    expect(sleepTimerRemainingMs(state, 10_000)).toBe(1_800_000);
    expect(sleepTimerRemainingMs(state, 10_000 + 500_000)).toBe(1_300_000);
    expect(sleepTimerRemainingMs(state, 10_000 + 1_800_000)).toBe(0);
    expect(sleepTimerRemainingMs(state, 10_000 + 5_000_000)).toBe(0);
    expect(sleepTimerRemainingMs(SLEEP_TIMER_OFF, 0)).toBe(0);
    expect(sleepTimerRemainingMs(null, 0)).toBe(0);
    expect(sleepTimerRemainingMs({ preset: "15m", startedAtMs: 0, endsAtMs: Number.NaN }, 0)).toBe(0);
  });

  it("reports expiry at and after the deadline only", () => {
    const state = startSleepTimer("45m", 100);
    const endsAt = 100 + 2_700_000;
    expect(isSleepTimerExpired(state, endsAt - 1)).toBe(false);
    expect(isSleepTimerExpired(state, endsAt)).toBe(true);
    expect(isSleepTimerExpired(state, endsAt + 1)).toBe(true);
    expect(isSleepTimerExpired(SLEEP_TIMER_OFF, 1e12)).toBe(false);
  });

  it("replaces an existing timer when started again", () => {
    const first = startSleepTimer("15m", 0);
    const second = startSleepTimer("60m", 500_000);
    expect(first.endsAtMs).toBe(900_000);
    expect(second.endsAtMs).toBe(500_000 + 3_600_000);
    expect(sleepTimerRemainingMs(second, 500_000)).toBe(3_600_000);
  });
});

describe("sleep timer fade-out envelope", () => {
  it("keeps full gain before the last 10 seconds", () => {
    expect(SLEEP_TIMER_FADE_OUT_MS).toBe(10_000);
    expect(fadeOutGainForRemainingMs(600_000)).toBe(1);
    expect(fadeOutGainForRemainingMs(10_001)).toBe(1);
    expect(fadeOutGainForRemainingMs(10_000)).toBe(1);
  });

  it("ramps smoothly to zero across the fade window", () => {
    const atHalf = fadeOutGainForRemainingMs(5_000);
    expect(atHalf).toBeCloseTo(0.5, 6);
    expect(fadeOutGainForRemainingMs(0)).toBe(0);
    expect(fadeOutGainForRemainingMs(-500)).toBe(0);

    let prev = 1;
    for (let remaining = SLEEP_TIMER_FADE_OUT_MS; remaining >= 0; remaining -= 250) {
      const gain = fadeOutGainForRemainingMs(remaining);
      expect(gain).toBeGreaterThanOrEqual(0);
      expect(gain).toBeLessThanOrEqual(1);
      expect(gain).toBeLessThanOrEqual(prev + 1e-9);
      prev = gain;
    }
    expect(prev).toBe(0);
  });

  it("handles malformed remaining values safely", () => {
    expect(fadeOutGainForRemainingMs(Number.NaN)).toBe(0);
    expect(fadeOutGainForRemainingMs(Number.POSITIVE_INFINITY)).toBe(0);
    expect(fadeOutGainForRemainingMs(Number.NEGATIVE_INFINITY)).toBe(0);
  });

  it("applies the fade to timed states and stays unity for off/end_of_track", () => {
    const state = startSleepTimer("15m", 0);
    const endsAt = 900_000;
    expect(sleepTimerFadeOutGain(state, endsAt - 20_000)).toBe(1);
    expect(sleepTimerFadeOutGain(state, endsAt - 5_000)).toBeCloseTo(0.5, 6);
    expect(sleepTimerFadeOutGain(state, endsAt)).toBe(0);
    expect(sleepTimerFadeOutGain(state, endsAt + 5_000)).toBe(0);
    expect(sleepTimerFadeOutGain(SLEEP_TIMER_OFF, 0)).toBe(1);
    expect(sleepTimerFadeOutGain(startSleepTimer("end_of_track", 0), 0)).toBe(1);
    expect(sleepTimerFadeOutGain(null, 0)).toBe(1);
  });
});

describe("sleep timer countdown formatter", () => {
  it("matches the TUI m:ss, h:mm:ss and end-of-track formatting", () => {
    expect(formatSleepTimerRemaining(0, false)).toBe("");
    expect(formatSleepTimerRemaining(1, false)).toBe("0:01");
    expect(formatSleepTimerRemaining(1000, false)).toBe("0:01");
    expect(formatSleepTimerRemaining(1001, false)).toBe("0:02");
    expect(formatSleepTimerRemaining(59_000, false)).toBe("0:59");
    expect(formatSleepTimerRemaining(60_000, false)).toBe("1:00");
    expect(formatSleepTimerRemaining(90_000, false)).toBe("1:30");
    expect(formatSleepTimerRemaining(3_599_000, false)).toBe("59:59");
    expect(formatSleepTimerRemaining(3_600_000, false)).toBe("1:00:00");
    expect(formatSleepTimerRemaining(3_661_000, false)).toBe("1:01:01");
    expect(formatSleepTimerRemaining(0, true)).toBe("End of track");
    expect(formatSleepTimerRemaining(5_000, true)).toBe("End of track");
  });

  it("returns empty for malformed remaining values", () => {
    expect(formatSleepTimerRemaining(Number.NaN, false)).toBe("");
    expect(formatSleepTimerRemaining(Number.POSITIVE_INFINITY, false)).toBe("");
    expect(formatSleepTimerRemaining(Number.NEGATIVE_INFINITY, false)).toBe("");
    expect(formatSleepTimerRemaining(-1, false)).toBe("");
    expect(formatSleepTimerRemaining("5000" as unknown as number, false)).toBe("");
  });

  it("formats countdowns and indicators from state", () => {
    const state = startSleepTimer("15m", 0);
    expect(formatSleepTimerCountdown(state, 0)).toBe("15:00");
    expect(formatSleepTimerCountdown(state, 775_000)).toBe("2:05");
    expect(formatSleepTimerCountdown(state, 880_000)).toBe("0:20");
    expect(formatSleepTimerCountdown(state, 895_000)).toBe("0:05");
    expect(formatSleepTimerCountdown(state, 900_000)).toBe("");
    expect(formatSleepTimerIndicator(state, 775_000)).toBe("sleep timer: 2:05");

    expect(formatSleepTimerIndicator(SLEEP_TIMER_OFF, 0)).toBe("");
    expect(formatSleepTimerCountdown(null, 0)).toBe("");
    const eot = startSleepTimer("end_of_track", 0);
    expect(formatSleepTimerCountdown(eot, 123)).toBe("End of track");
    expect(formatSleepTimerIndicator(eot, 123)).toBe("sleep timer: End of track");
  });
});

describe("sleep timer adversarial regressions", () => {
  it("does not mute on malformed/unknown presets or non-finite deadlines", () => {
    const bogus = { preset: "bogus", startedAtMs: 0, endsAtMs: 1_000 } as never;
    expect(hasActiveSleepTimer(bogus)).toBe(false);
    expect(sleepTimerRemainingMs(bogus, 0)).toBe(0);
    expect(isSleepTimerExpired(bogus, 0)).toBe(false);
    expect(sleepTimerFadeOutGain(bogus, 0)).toBe(1);
    expect(formatSleepTimerCountdown(bogus, 0)).toBe("");

    const nanEnds = { preset: "15m", startedAtMs: 0, endsAtMs: Number.NaN } as never;
    expect(sleepTimerFadeOutGain(nanEnds, 0)).toBe(1);
    expect(formatSleepTimerCountdown(nanEnds, 0)).toBe("");
  });
});

import { describe, expect, it } from "bun:test";
import {
  clampLoopToDuration,
  clampPositionMs,
  clampSpeed,
  clearLoop,
  createAbLoopState,
  cyclePlaybackSpeed,
  DEFAULT_MIN_LOOP_SPAN_MS,
  DEFAULT_SPEED,
  formatSpeedLabel,
  isLoopActive,
  MAX_SPEED,
  MIN_SPEED,
  normalizeDurationMs,
  reduceAbLoop,
  setLoopA,
  setLoopB,
  setPlaybackSpeed,
  SPEED_PRESETS,
  wrapLoopPosition,
} from "./ab_loop";

describe("ab_loop state creation and normalization", () => {
  it("initializes empty loop at default 1x speed", () => {
    const state = createAbLoopState();
    expect(state).toEqual({ pointAMs: null, pointBMs: null, speed: DEFAULT_SPEED });
    expect(isLoopActive(state)).toBe(false);
  });

  it("clamps initial speed safely", () => {
    expect(createAbLoopState(0.1).speed).toBe(MIN_SPEED);
    expect(createAbLoopState(4.5).speed).toBe(MAX_SPEED);
    expect(createAbLoopState(Number.NaN).speed).toBe(DEFAULT_SPEED);
    expect(createAbLoopState(Number.POSITIVE_INFINITY).speed).toBe(DEFAULT_SPEED);
    expect(createAbLoopState(Number.NEGATIVE_INFINITY).speed).toBe(DEFAULT_SPEED);
  });

  it("normalizes duration and clamps positions safely", () => {
    expect(normalizeDurationMs(12000.6)).toBe(12001);
    expect(normalizeDurationMs(0)).toBe(0);
    expect(normalizeDurationMs(-500)).toBe(0);
    expect(normalizeDurationMs(Number.NaN)).toBe(0);
    expect(normalizeDurationMs(Number.POSITIVE_INFINITY)).toBe(0);
    expect(normalizeDurationMs("5000" as unknown as number)).toBe(0);

    expect(clampPositionMs(-100, 10000)).toBe(0);
    expect(clampPositionMs(500.4, 10000)).toBe(500);
    expect(clampPositionMs(15000, 10000)).toBe(10000);
    expect(clampPositionMs(Number.NaN, 10000)).toBe(0);
    expect(clampPositionMs(Number.POSITIVE_INFINITY, 10000)).toBe(0);
    expect(clampPositionMs(2000, 0)).toBe(0);
    expect(clampPositionMs(2000, Number.NaN)).toBe(0);
  });
});

describe("set A, set B, and clear", () => {
  const DURATION = 180_000;

  it("sets A then B and activates loop", () => {
    let state = createAbLoopState();
    state = setLoopA(state, 10_000, DURATION);
    expect(state.pointAMs).toBe(10_000);
    expect(state.pointBMs).toBeNull();
    expect(isLoopActive(state)).toBe(false);

    state = setLoopB(state, 25_000, DURATION);
    expect(state.pointAMs).toBe(10_000);
    expect(state.pointBMs).toBe(25_000);
    expect(isLoopActive(state)).toBe(true);
  });

  it("defaults A to 0 when setting B with no prior A", () => {
    const state = setLoopB(createAbLoopState(), 12_000, DURATION);
    expect(state.pointAMs).toBe(0);
    expect(state.pointBMs).toBe(12_000);
    expect(isLoopActive(state)).toBe(true);
  });

  it("rejects B <= A or below minimum span without losing A", () => {
    const withA = setLoopA(createAbLoopState(), 10_000, DURATION);
    expect(setLoopB(withA, 5_000, DURATION)).toBe(withA);
    expect(setLoopB(withA, 10_000, DURATION)).toBe(withA);
    expect(setLoopB(withA, 10_000 + DEFAULT_MIN_LOOP_SPAN_MS - 1, DURATION)).toBe(withA);

    const valid = setLoopB(withA, 10_000 + DEFAULT_MIN_LOOP_SPAN_MS, DURATION);
    expect(valid.pointBMs).toBe(10_000 + DEFAULT_MIN_LOOP_SPAN_MS);
  });

  it("clears B when moving A at or past B", () => {
    let state = setLoopA(createAbLoopState(), 10_000, DURATION);
    state = setLoopB(state, 20_000, DURATION);

    const movedPast = setLoopA(state, 20_000, DURATION);
    expect(movedPast.pointAMs).toBe(20_000);
    expect(movedPast.pointBMs).toBeNull();
    expect(isLoopActive(movedPast)).toBe(false);

    const movedTooClose = setLoopA(state, 20_000 - DEFAULT_MIN_LOOP_SPAN_MS + 1, DURATION);
    expect(movedTooClose.pointAMs).toBe(20_000 - DEFAULT_MIN_LOOP_SPAN_MS + 1);
    expect(movedTooClose.pointBMs).toBeNull();
  });

  it("clamps A and B to duration and clears on zero/invalid duration", () => {
    const s1 = setLoopA(createAbLoopState(), -500, DURATION);
    expect(s1.pointAMs).toBe(0);

    const s2 = setLoopB(s1, DURATION + 50_000, DURATION);
    expect(s2.pointBMs).toBe(DURATION);

    const cleared = setLoopA(s2, 10_000, 0);
    expect(cleared.pointAMs).toBeNull();
    expect(cleared.pointBMs).toBeNull();

    const clearedNaN = setLoopB(s2, 10_000, Number.NaN);
    expect(clearedNaN.pointAMs).toBeNull();
    expect(clearedNaN.pointBMs).toBeNull();
  });

  it("clearLoop preserves speed and is idempotent", () => {
    let state = createAbLoopState(1.5);
    state = setLoopA(state, 5_000, DURATION);
    state = setLoopB(state, 15_000, DURATION);

    const cleared = clearLoop(state);
    expect(cleared).toEqual({ pointAMs: null, pointBMs: null, speed: 1.5 });
    expect(clearLoop(cleared)).toBe(cleared);
  });

  it("clampLoopToDuration shrinks or drops invalid loop markers when track duration shrinks", () => {
    let state = createAbLoopState(1.25);
    state = setLoopA(state, 10_000, DURATION);
    state = setLoopB(state, 25_000, DURATION);

    const shrunk = clampLoopToDuration(state, 20_000);
    expect(shrunk).toEqual({ pointAMs: 10_000, pointBMs: 20_000, speed: 1.25 });

    const tooShort = clampLoopToDuration(state, 10_050);
    expect(tooShort).toEqual({ pointAMs: 10_000, pointBMs: null, speed: 1.25 });

    const zeroDur = clampLoopToDuration(state, 0);
    expect(zeroDur).toEqual({ pointAMs: null, pointBMs: null, speed: 1.25 });
  });
});

describe("wrapLoopPosition", () => {
  const DURATION = 60_000;

  it("does not wrap when loop is inactive", () => {
    const empty = createAbLoopState();
    expect(wrapLoopPosition(15_000, empty, DURATION)).toEqual({
      positionMs: 15_000,
      wrapped: false,
    });

    const onlyA = setLoopA(empty, 10_000, DURATION);
    expect(wrapLoopPosition(25_000, onlyA, DURATION)).toEqual({
      positionMs: 25_000,
      wrapped: false,
    });
  });

  it("does not jump forward before reaching B", () => {
    const loop = setLoopB(setLoopA(createAbLoopState(), 10_000, DURATION), 20_000, DURATION);
    expect(wrapLoopPosition(5_000, loop, DURATION)).toEqual({ positionMs: 5_000, wrapped: false });
    expect(wrapLoopPosition(10_000, loop, DURATION)).toEqual({ positionMs: 10_000, wrapped: false });
    expect(wrapLoopPosition(19_999, loop, DURATION)).toEqual({ positionMs: 19_999, wrapped: false });
  });

  it("wraps cleanly at and beyond B using modulo span", () => {
    const loop = setLoopB(setLoopA(createAbLoopState(), 10_000, DURATION), 20_000, DURATION);
    expect(wrapLoopPosition(20_000, loop, DURATION)).toEqual({ positionMs: 10_000, wrapped: true });
    expect(wrapLoopPosition(20_250, loop, DURATION)).toEqual({ positionMs: 10_250, wrapped: true });
    expect(wrapLoopPosition(32_500, loop, DURATION)).toEqual({ positionMs: 12_500, wrapped: true });
  });

  it("handles NaN, Infinity, negative position, and zero duration safely", () => {
    const loop = setLoopB(setLoopA(createAbLoopState(), 10_000, DURATION), 20_000, DURATION);
    expect(wrapLoopPosition(Number.NaN, loop, DURATION)).toEqual({ positionMs: 0, wrapped: false });
    expect(wrapLoopPosition(-999, loop, DURATION)).toEqual({ positionMs: 0, wrapped: false });
    expect(wrapLoopPosition(Number.POSITIVE_INFINITY, loop, DURATION)).toEqual({
      positionMs: 0,
      wrapped: false,
    });
    expect(wrapLoopPosition(15_000, loop, 0)).toEqual({ positionMs: 0, wrapped: false });
    expect(wrapLoopPosition(15_000, loop, Number.NaN)).toEqual({ positionMs: 0, wrapped: false });
  });

  it("wraps cleanly when B equals track duration and position overflows duration", () => {
    const loop = setLoopB(setLoopA(createAbLoopState(), 50_000, DURATION), DURATION, DURATION);
    expect(wrapLoopPosition(DURATION + 5_000, loop, DURATION)).toEqual({
      positionMs: 50_000,
      wrapped: true,
    });
  });
});

describe("speed presets and cycling", () => {
  it("defines strictly ascending presets from 0.5x to 2.0x", () => {
    expect(SPEED_PRESETS).toEqual([0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]);
    expect(MIN_SPEED).toBe(0.5);
    expect(MAX_SPEED).toBe(2);
    for (let i = 1; i < SPEED_PRESETS.length; i++) {
      expect(SPEED_PRESETS[i]).toBeGreaterThan(SPEED_PRESETS[i - 1]);
    }
  });

  it("cycles forward and backward with wrap-around", () => {
    expect(cyclePlaybackSpeed(0.5, 1)).toBe(0.75);
    expect(cyclePlaybackSpeed(1, 1)).toBe(1.25);
    expect(cyclePlaybackSpeed(2, 1)).toBe(0.5);

    expect(cyclePlaybackSpeed(0.5, -1)).toBe(2);
    expect(cyclePlaybackSpeed(1, -1)).toBe(0.75);
    expect(cyclePlaybackSpeed(2, -1)).toBe(1.75);
  });

  it("cycles cleanly from non-preset intermediate and invalid speeds", () => {
    expect(cyclePlaybackSpeed(1.1, 1)).toBe(1.25);
    expect(cyclePlaybackSpeed(1.1, -1)).toBe(1);
    expect(cyclePlaybackSpeed(Number.NaN, 1)).toBe(1.25);
    expect(cyclePlaybackSpeed(Number.NaN, -1)).toBe(0.75);
    expect(clampSpeed("1.5" as unknown as number)).toBe(DEFAULT_SPEED);
  });

  it("formats speed labels cleanly", () => {
    expect(formatSpeedLabel(0.5)).toBe("0.5x");
    expect(formatSpeedLabel(0.75)).toBe("0.75x");
    expect(formatSpeedLabel(1)).toBe("1x");
    expect(formatSpeedLabel(1.25)).toBe("1.25x");
    expect(formatSpeedLabel(1.5)).toBe("1.5x");
    expect(formatSpeedLabel(1.75)).toBe("1.75x");
    expect(formatSpeedLabel(2)).toBe("2x");
    expect(formatSpeedLabel(Number.NaN)).toBe("1x");
  });

  it("setPlaybackSpeed returns same reference when unchanged", () => {
    const state = createAbLoopState(1.25);
    expect(setPlaybackSpeed(state, 1.25)).toBe(state);
    expect(setPlaybackSpeed(state, 1.5).speed).toBe(1.5);
  });
});

describe("reduceAbLoop state machine", () => {
  const DURATION = 120_000;

  it("transitions cleanly through full loop + speed lifecycle", () => {
    let state = createAbLoopState();
    state = reduceAbLoop(state, { type: "set_a", positionMs: 15_000, durationMs: DURATION });
    state = reduceAbLoop(state, { type: "set_b", positionMs: 30_000, durationMs: DURATION });
    state = reduceAbLoop(state, { type: "cycle_speed" });
    expect(state).toEqual({ pointAMs: 15_000, pointBMs: 30_000, speed: 1.25 });

    state = reduceAbLoop(state, { type: "cycle_speed", direction: -1 });
    expect(state.speed).toBe(1);

    state = reduceAbLoop(state, { type: "set_speed", speed: 1.75 });
    expect(state.speed).toBe(1.75);

    state = reduceAbLoop(state, { type: "track_changed" });
    expect(state).toEqual({ pointAMs: null, pointBMs: null, speed: 1.75 });

    state = reduceAbLoop(state, { type: "set_a", positionMs: 5_000, durationMs: DURATION });
    state = reduceAbLoop(state, { type: "set_b", positionMs: 10_000, durationMs: DURATION });
    state = reduceAbLoop(state, { type: "clamp_duration", durationMs: 8_000 });
    expect(state).toEqual({ pointAMs: 5_000, pointBMs: 8_000, speed: 1.75 });

    state = reduceAbLoop(state, { type: "clear_loop" });
    expect(state).toEqual({ pointAMs: null, pointBMs: null, speed: 1.75 });

    state = reduceAbLoop(state, { type: "reset_speed" });
    expect(state.speed).toBe(1);

    state = reduceAbLoop(state, { type: "set_speed", speed: 2 });
    state = reduceAbLoop(state, { type: "track_changed", preserveSpeed: false });
    expect(state).toEqual({ pointAMs: null, pointBMs: null, speed: 1 });
  });
});

describe("ab_loop adversarial D2 regressions", () => {
  it("unknown actions and null states never throw or yield undefined", () => {
    const state = createAbLoopState();
    const same = reduceAbLoop(state, { type: "bogus" } as never);
    expect(same).toEqual(state);
    expect(reduceAbLoop(null as never, { type: "bogus" } as never).speed).toBe(DEFAULT_SPEED);
    expect(clampLoopToDuration(null as never, 1000)).toEqual({
      pointAMs: null,
      pointBMs: null,
      speed: DEFAULT_SPEED,
    });
    expect(setLoopA(null as never, 500, 1000)).toEqual({
      pointAMs: 500,
      pointBMs: null,
      speed: DEFAULT_SPEED,
    });
    expect(clearLoop(null as never).pointAMs).toBeNull();
    expect(wrapLoopPosition(500, null as never, 1000)).toEqual({ positionMs: 500, wrapped: false });
    expect(cyclePlaybackSpeed(1, 0 as never)).toBe(1.25);
    expect(isLoopActive({ pointAMs: 0, pointBMs: Number.NaN, speed: 1 })).toBe(false);
    expect(wrapLoopPosition(Number.MAX_VALUE, { pointAMs: 100, pointBMs: 900, speed: 1 }, 10000).positionMs).toBe(400);
    expect(normalizeDurationMs(-10)).toBe(0);
    expect(clampPositionMs(Number.POSITIVE_INFINITY, 1000)).toBe(0);
  });
});

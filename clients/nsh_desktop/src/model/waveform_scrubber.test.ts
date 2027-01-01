import { describe, expect, it } from "bun:test";
import {
  DEFAULT_WAVEFORM_BARS,
  DEFAULT_WAVEFORM_MAX_HEIGHT,
  DEFAULT_WAVEFORM_MIN_HEIGHT,
  generateWaveformBars,
  hitTestScrubber,
  MAX_WAVEFORM_BARS,
  MIN_WAVEFORM_BARS,
  normalizeWaveformPeaks,
  scrubberBarIndexAtX,
  scrubberPositionMsAtX,
  scrubberRatioAtX,
} from "./waveform_scrubber";

describe("waveform_scrubber", () => {
  it("generates deterministic bars seeded by videoId", () => {
    const a = generateWaveformBars("dQw4w9WgXcQ");
    const b = generateWaveformBars("dQw4w9WgXcQ");
    expect(a).toEqual(b);
    expect(a.length).toBe(DEFAULT_WAVEFORM_BARS);

    const c = generateWaveformBars("9bZkp7q19f0");
    expect(c.length).toBe(a.length);
    expect(c).not.toEqual(a);
  });

  it("differs on nearby videoIds and handles unicode/empty ids deterministically", () => {
    expect(generateWaveformBars("abc123")).not.toEqual(generateWaveformBars("abc124"));
    const empty = generateWaveformBars("");
    expect(empty).toEqual(generateWaveformBars(""));
    expect(empty.length).toBe(DEFAULT_WAVEFORM_BARS);
    const unicode = generateWaveformBars("पहला-गीत");
    expect(unicode).toEqual(generateWaveformBars("पहला-गीत"));
  });

  it("keeps bars in range with the peak bar at maxHeight", () => {
    for (const id of ["one", "two", "three", "four", "five"]) {
      const bars = generateWaveformBars(id, { barCount: 40 });
      expect(bars.length).toBe(40);
      expect(Math.max(...bars)).toBeCloseTo(DEFAULT_WAVEFORM_MAX_HEIGHT, 10);
      expect(Math.min(...bars)).toBeGreaterThanOrEqual(DEFAULT_WAVEFORM_MIN_HEIGHT - 1e-12);
      expect(Math.max(...bars)).toBeLessThanOrEqual(DEFAULT_WAVEFORM_MAX_HEIGHT + 1e-12);
      expect(bars.every((v) => Number.isFinite(v))).toBe(true);
      expect(new Set(bars).size).toBeGreaterThan(1);
    }
  });

  it("respects custom min/max heights and swaps inverted ranges", () => {
    const bars = generateWaveformBars("custom", { barCount: 16, minHeight: 0.2, maxHeight: 0.8 });
    expect(Math.max(...bars)).toBeCloseTo(0.8, 10);
    expect(Math.min(...bars)).toBeGreaterThanOrEqual(0.2 - 1e-12);

    const swapped = generateWaveformBars("custom", { barCount: 16, minHeight: 0.9, maxHeight: 0.1 });
    expect(Math.max(...swapped)).toBeCloseTo(0.9, 10);
    expect(Math.min(...swapped)).toBeGreaterThanOrEqual(0.1 - 1e-12);
  });

  it("clamps barCount and sanitizes malformed options", () => {
    expect(generateWaveformBars("x", { barCount: 0 }).length).toBe(MIN_WAVEFORM_BARS);
    expect(generateWaveformBars("x", { barCount: -10 }).length).toBe(MIN_WAVEFORM_BARS);
    expect(generateWaveformBars("x", { barCount: 99999 }).length).toBe(MAX_WAVEFORM_BARS);
    expect(generateWaveformBars("x", { barCount: Number.NaN }).length).toBe(DEFAULT_WAVEFORM_BARS);
    expect(generateWaveformBars("x", { barCount: 12.6 }).length).toBe(13);
    expect(generateWaveformBars("x", { minHeight: 5, maxHeight: -2 }).every((v) => v >= 0 && v <= 1)).toBe(true);
    expect(generateWaveformBars("x", { minHeight: Number.NaN, maxHeight: Number.POSITIVE_INFINITY })).toEqual(generateWaveformBars("x"));
    expect(generateWaveformBars("x", null as never)).toEqual(generateWaveformBars("x"));
    expect(generateWaveformBars(42 as never)).toEqual(generateWaveformBars(""));
  });

  it("normalizes peaks without mutating input and sanitizes bad values", () => {
    const input = [2, 4, 1];
    const out = normalizeWaveformPeaks(input);
    expect(out).toEqual([0.5, 1, 0.25]);
    expect(input).toEqual([2, 4, 1]);

    expect(normalizeWaveformPeaks([-1, Number.NaN, Number.POSITIVE_INFINITY, 0])).toEqual([0, 0, 0, 0]);
    expect(normalizeWaveformPeaks([0, 0])).toEqual([0, 0]);
    expect(normalizeWaveformPeaks([])).toEqual([]);
  });

  it("computes clamped scrubber ratios", () => {
    expect(scrubberRatioAtX(0, 200)).toBe(0);
    expect(scrubberRatioAtX(50, 200)).toBe(0.25);
    expect(scrubberRatioAtX(100, 200)).toBe(0.5);
    expect(scrubberRatioAtX(200, 200)).toBe(1);
    expect(scrubberRatioAtX(999, 200)).toBe(1);
    expect(scrubberRatioAtX(-30, 200)).toBe(0);
    expect(scrubberRatioAtX(50, 0)).toBe(0);
    expect(scrubberRatioAtX(50, -200)).toBe(0);
    expect(scrubberRatioAtX(Number.NaN, 200)).toBe(0);
    expect(scrubberRatioAtX(50, Number.POSITIVE_INFINITY)).toBe(0);
    expect(scrubberRatioAtX("50" as never, 200)).toBe(0);
  });

  it("maps pointer x to a clamped seek position in ms", () => {
    expect(scrubberPositionMsAtX(0, 300, 180000)).toBe(0);
    expect(scrubberPositionMsAtX(150, 300, 180000)).toBe(90000);
    expect(scrubberPositionMsAtX(300, 300, 180000)).toBe(180000);
    expect(scrubberPositionMsAtX(900, 300, 180000)).toBe(180000);
    expect(scrubberPositionMsAtX(-5, 300, 180000)).toBe(0);
    expect(scrubberPositionMsAtX(100, 300, 0)).toBe(0);
    expect(scrubberPositionMsAtX(100, 300, -10)).toBe(0);
    expect(scrubberPositionMsAtX(100, 300, Number.NaN)).toBe(0);
    expect(scrubberPositionMsAtX(100, 0, 180000)).toBe(0);
  });

  it("maps pointer x to a bar index, clamping edges", () => {
    expect(scrubberBarIndexAtX(0, 100, 10)).toBe(0);
    expect(scrubberBarIndexAtX(19, 100, 10)).toBe(1);
    expect(scrubberBarIndexAtX(50, 100, 10)).toBe(5);
    expect(scrubberBarIndexAtX(99, 100, 10)).toBe(9);
    expect(scrubberBarIndexAtX(100, 100, 10)).toBe(9);
    expect(scrubberBarIndexAtX(500, 100, 10)).toBe(9);
    expect(scrubberBarIndexAtX(-20, 100, 10)).toBe(0);
    expect(scrubberBarIndexAtX(50, 0, 10)).toBe(-1);
    expect(scrubberBarIndexAtX(50, 100, 0)).toBe(-1);
    expect(scrubberBarIndexAtX(50, 100, Number.NaN)).toBe(-1);
  });

  it("produces combined hit-test results", () => {
    expect(hitTestScrubber(75, 300, 120000, 12)).toEqual({
      ratio: 0.25,
      positionMs: 30000,
      barIndex: 3,
    });
    expect(hitTestScrubber(1000, 300, 120000)).toEqual({
      ratio: 1,
      positionMs: 120000,
      barIndex: DEFAULT_WAVEFORM_BARS - 1,
    });
    expect(hitTestScrubber(-10, 0, 0, 0)).toEqual({
      ratio: 0,
      positionMs: 0,
      barIndex: -1,
    });
  });
});

describe("waveform_scrubber adversarial regressions", () => {
  it("bounds bar index lookup to the maximum renderable bar count", () => {
    expect(scrubberBarIndexAtX(1000, 1000, 1e20)).toBe(MAX_WAVEFORM_BARS - 1);
    expect(hitTestScrubber(50, 100, 1000, 1e20).barIndex).toBe(256);
    expect(scrubberBarIndexAtX(50, 100, Number.POSITIVE_INFINITY)).toBe(-1);
  });
});

import { describe, expect, it } from "bun:test";
import {
  computeNormalizationGain,
  computeReplayGainNormalization,
  dbToLinear,
  DEFAULT_PEAK_CEILING_DBTP,
  DEFAULT_TARGET_LUFS,
  formatNormalizationGain,
  linearToDb,
  MAX_GAIN_DB,
  MAX_PEAK_CEILING_DBTP,
  MIN_GAIN_DB,
  parseReplayGainDbTag,
  parseReplayGainPeakTag,
  SILENCE_LUFS,
  type LoudnessMeasurement,
  type NormalizationOptions,
} from "./lufs_normalize";

describe("lufs normalize constants and dB math", () => {
  it("targets -14 LUFS with a -1.0 dBTP ceiling below the 0 dBTP hard cap", () => {
    expect(DEFAULT_TARGET_LUFS).toBe(-14);
    expect(DEFAULT_PEAK_CEILING_DBTP).toBe(-1);
    expect(MAX_PEAK_CEILING_DBTP).toBe(0);
    expect(SILENCE_LUFS).toBe(-70);
    expect(MIN_GAIN_DB).toBe(-24);
    expect(MAX_GAIN_DB).toBe(24);
  });

  it("converts dB to linear and back", () => {
    expect(dbToLinear(0)).toBe(1);
    expect(dbToLinear(-6.0206)).toBeCloseTo(0.5, 4);
    expect(dbToLinear(6.0206)).toBeCloseTo(2, 4);
    expect(linearToDb(1)).toBe(0);
    expect(linearToDb(0.5)).toBeCloseTo(-6.0206, 4);
    expect(linearToDb(2)).toBeCloseTo(6.0206, 4);
  });

  it("handles malformed dB math inputs safely", () => {
    expect(dbToLinear(Number.NaN)).toBe(1);
    expect(dbToLinear(Number.POSITIVE_INFINITY)).toBe(1);
    expect(dbToLinear(Number.NEGATIVE_INFINITY)).toBe(1);
    expect(dbToLinear("3" as unknown as number)).toBe(1);
    expect(linearToDb(0)).toBe(Number.NEGATIVE_INFINITY);
    expect(linearToDb(-1)).toBe(Number.NEGATIVE_INFINITY);
    expect(linearToDb(Number.NaN)).toBe(Number.NEGATIVE_INFINITY);
  });
});

describe("computeNormalizationGain", () => {
  it("boosts a quiet track up to the -14 LUFS target when there is headroom", () => {
    const result = computeNormalizationGain({ integratedLufs: -20, truePeakDbtp: -10 });
    expect(result.gainDb).toBeCloseTo(6, 10);
    expect(result.gainLinear).toBeCloseTo(dbToLinear(6), 12);
    expect(result.targetLufs).toBe(-14);
    expect(result.peakCeilingDbtp).toBe(-1);
    expect(result.limitedByPeak).toBe(false);
    expect(result.limitedByRange).toBe(false);
    expect(result.bypassed).toBe(false);
  });

  it("attenuates a loud track down to the -14 LUFS target", () => {
    const result = computeNormalizationGain({ integratedLufs: -9, truePeakDbtp: -0.2 });
    expect(result.gainDb).toBeCloseTo(-5, 10);
    expect(result.gainLinear).toBeCloseTo(dbToLinear(-5), 12);
    expect(result.limitedByPeak).toBe(false);
    expect(result.limitedByRange).toBe(false);
    expect(result.bypassed).toBe(false);
  });

  it("clamps the gain so the true peak stays at or below -1.0 dBTP", () => {
    const result = computeNormalizationGain({ integratedLufs: -20, truePeakDbtp: -3 });
    expect(result.gainDb).toBeCloseTo(2, 10);
    expect(result.gainLinear).toBeCloseTo(dbToLinear(2), 12);
    expect(result.limitedByPeak).toBe(true);
    expect(result.limitedByRange).toBe(false);
    expect(result.bypassed).toBe(false);
    expect(result.peakCeilingDbtp).toBe(-1);
  });

  it("honors a 0 dBTP ceiling when requested but never exceeds it", () => {
    const atZero = computeNormalizationGain(
      { integratedLufs: -20, truePeakDbtp: -3 },
      { peakCeilingDbtp: 0 },
    );
    expect(atZero.peakCeilingDbtp).toBe(0);
    expect(atZero.gainDb).toBeCloseTo(3, 10);
    expect(atZero.limitedByPeak).toBe(true);

    const aboveZero = computeNormalizationGain(
      { integratedLufs: -20, truePeakDbtp: -3 },
      { peakCeilingDbtp: 6 },
    );
    expect(aboveZero.peakCeilingDbtp).toBe(0);
    expect(aboveZero.gainDb).toBeCloseTo(3, 10);
  });

  it("assumes full scale (0 dBTP) when true peak is missing or invalid", () => {
    const missing = computeNormalizationGain({ integratedLufs: -20 });
    expect(missing.gainDb).toBeCloseTo(-1, 10);
    expect(missing.limitedByPeak).toBe(true);

    const nanPeak = computeNormalizationGain({ integratedLufs: -20, truePeakDbtp: Number.NaN });
    expect(nanPeak.gainDb).toBeCloseTo(-1, 10);
    expect(nanPeak.limitedByPeak).toBe(true);

    const nullPeak = computeNormalizationGain({ integratedLufs: -20, truePeakDbtp: null });
    expect(nullPeak.gainDb).toBeCloseTo(-1, 10);

    const infinitePeak = computeNormalizationGain({ integratedLufs: -20, truePeakDbtp: Number.POSITIVE_INFINITY });
    expect(infinitePeak.gainDb).toBeCloseTo(-1, 10);
  });

  it("bypasses silence and non-finite integrated loudness with unity gain", () => {
    const cases: Array<LoudnessMeasurement | null | undefined> = [
      null,
      undefined,
      { integratedLufs: Number.NaN },
      { integratedLufs: Number.POSITIVE_INFINITY },
      { integratedLufs: Number.NEGATIVE_INFINITY },
      { integratedLufs: -70 },
      { integratedLufs: -120, truePeakDbtp: -20 },
      { integratedLufs: "-20" as unknown as number },
    ];
    for (const measurement of cases) {
      const result = computeNormalizationGain(measurement);
      expect(result.gainDb).toBe(0);
      expect(result.gainLinear).toBe(1);
      expect(result.bypassed).toBe(true);
      expect(result.limitedByPeak).toBe(false);
      expect(result.limitedByRange).toBe(false);
      expect(Number.isNaN(result.gainDb)).toBe(false);
      expect(Number.isNaN(result.gainLinear)).toBe(false);
    }
  });

  it("just above silence is normalized, not bypassed", () => {
    const result = computeNormalizationGain({ integratedLufs: -69.9, truePeakDbtp: -20 });
    expect(result.bypassed).toBe(false);
    expect(result.gainDb).toBeCloseTo(19, 10);
    expect(result.limitedByPeak).toBe(true);
    expect(result.limitedByRange).toBe(false);
  });

  it("clamps gain to [minGainDb, maxGainDb] and reports range limiting", () => {
    const boosted = computeNormalizationGain({ integratedLufs: -40, truePeakDbtp: -30 });
    expect(boosted.gainDb).toBe(MAX_GAIN_DB);
    expect(boosted.limitedByRange).toBe(true);
    expect(boosted.limitedByPeak).toBe(false);
    expect(boosted.gainLinear).toBeCloseTo(dbToLinear(MAX_GAIN_DB), 12);

    const cut = computeNormalizationGain({ integratedLufs: 12, truePeakDbtp: 10 });
    expect(cut.gainDb).toBe(MIN_GAIN_DB);
    expect(cut.limitedByRange).toBe(true);
    expect(cut.limitedByPeak).toBe(false);

    const custom = computeNormalizationGain(
      { integratedLufs: -20, truePeakDbtp: -10 },
      { maxGainDb: 3 },
    );
    expect(custom.gainDb).toBe(3);
    expect(custom.limitedByRange).toBe(true);
  });

  it("supports a custom target LUFS", () => {
    const result = computeNormalizationGain(
      { integratedLufs: -20, truePeakDbtp: -10 },
      { targetLufs: -16 },
    );
    expect(result.targetLufs).toBe(-16);
    expect(result.gainDb).toBeCloseTo(4, 10);
    expect(result.limitedByPeak).toBe(false);
  });

  it("falls back to defaults for non-finite options and normalizes reversed ranges", () => {
    const nanOptions: NormalizationOptions = {
      targetLufs: Number.NaN,
      peakCeilingDbtp: Number.NaN,
      minGainDb: Number.NaN,
      maxGainDb: Number.NaN,
    };
    const result = computeNormalizationGain({ integratedLufs: -20, truePeakDbtp: -10 }, nanOptions);
    expect(result.targetLufs).toBe(-14);
    expect(result.peakCeilingDbtp).toBe(-1);
    expect(result.gainDb).toBeCloseTo(6, 10);

    const reversed = computeNormalizationGain(
      { integratedLufs: -20, truePeakDbtp: -10 },
      { minGainDb: 5, maxGainDb: 1 },
    );
    expect(reversed.gainDb).toBe(5);
    expect(reversed.limitedByRange).toBe(true);
  });

  it("never mutates the measurement or options objects", () => {
    const measurement = Object.freeze({ integratedLufs: -20, truePeakDbtp: -3 });
    const options = Object.freeze({ targetLufs: -14, peakCeilingDbtp: -1 });
    const result = computeNormalizationGain(measurement, options);
    expect(result.gainDb).toBeCloseTo(2, 10);
    expect(measurement).toEqual({ integratedLufs: -20, truePeakDbtp: -3 });
  });

  it("produces a finite linear gain for every finite input", () => {
    for (const integratedLufs of [-69, -40, -24, -14, -8, -1, 0, 3]) {
      for (const truePeakDbtp of [-30, -6, -1, 0, 1]) {
        const result = computeNormalizationGain({ integratedLufs, truePeakDbtp });
        expect(Number.isFinite(result.gainDb)).toBe(true);
        expect(Number.isFinite(result.gainLinear)).toBe(true);
        expect(result.gainLinear).toBeGreaterThan(0);
        expect(result.gainDb).toBeGreaterThanOrEqual(MIN_GAIN_DB);
        expect(result.gainDb).toBeLessThanOrEqual(MAX_GAIN_DB);
        expect(truePeakDbtp + result.gainDb).toBeLessThanOrEqual(DEFAULT_PEAK_CEILING_DBTP + 1e-9);
      }
    }
  });
});

describe("computeReplayGainNormalization", () => {
  it("attenuates when the ReplayGain tag is negative and peak headroom allows it", () => {
    const result = computeReplayGainNormalization(-7.5, 0.5);
    expect(result.gainDb).toBeCloseTo(-7.5, 10);
    expect(result.gainLinear).toBeCloseTo(dbToLinear(-7.5), 12);
    expect(result.limitedByPeak).toBe(false);
    expect(result.limitedByRange).toBe(false);
    expect(result.bypassed).toBe(false);
  });

  it("peak-clamps a positive ReplayGain tag against the ceiling", () => {
    const result = computeReplayGainNormalization(6, 0.9);
    const peakDbtp = linearToDb(0.9);
    expect(result.gainDb).toBeCloseTo(-1 - peakDbtp, 10);
    expect(result.gainDb).toBeLessThan(6);
    expect(result.limitedByPeak).toBe(true);
    expect(result.limitedByRange).toBe(false);
  });

  it("uses the 0 dBTP assumption when peak ratio is missing or invalid", () => {
    const missing = computeReplayGainNormalization(8, null);
    expect(missing.gainDb).toBeCloseTo(-1, 10);
    expect(missing.limitedByPeak).toBe(true);

    const zero = computeReplayGainNormalization(8, 0);
    expect(zero.gainDb).toBeCloseTo(-1, 10);

    const negative = computeReplayGainNormalization(8, -0.4);
    expect(negative.gainDb).toBeCloseTo(-1, 10);

    const nanPeak = computeReplayGainNormalization(8, Number.NaN);
    expect(nanPeak.gainDb).toBeCloseTo(-1, 10);
  });

  it("respects a 0 dBTP ceiling option", () => {
    const result = computeReplayGainNormalization(6, 0.9, { peakCeilingDbtp: 0 });
    expect(result.peakCeilingDbtp).toBe(0);
    expect(result.gainDb).toBeCloseTo(-linearToDb(0.9), 10);
    expect(result.limitedByPeak).toBe(true);
  });

  it("bypasses non-finite ReplayGain values", () => {
    for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const result = computeReplayGainNormalization(value, 0.5);
      expect(result.gainDb).toBe(0);
      expect(result.gainLinear).toBe(1);
      expect(result.bypassed).toBe(true);
    }
    const stringValue = computeReplayGainNormalization("-5" as unknown as number, 0.5);
    expect(stringValue.bypassed).toBe(true);
    expect(stringValue.gainDb).toBe(0);
  });

  it("clamps to the gain range", () => {
    const low = computeReplayGainNormalization(-100, 0.01);
    expect(low.gainDb).toBe(MIN_GAIN_DB);
    expect(low.limitedByRange).toBe(true);

    const high = computeReplayGainNormalization(40, 0.0001);
    expect(high.gainDb).toBe(MAX_GAIN_DB);
    expect(high.limitedByRange).toBe(true);
  });
});

describe("ReplayGain tag parsing and gain formatting", () => {
  it("parses valid dB gain tags", () => {
    expect(parseReplayGainDbTag("-7.50 dB")).toBe(-7.5);
    expect(parseReplayGainDbTag("+3.2 dB")).toBe(3.2);
    expect(parseReplayGainDbTag("  0 dB  ")).toBe(0);
    expect(parseReplayGainDbTag("-0.0 dB")).toBe(0);
    expect(parseReplayGainDbTag("\u22127.5 dB")).toBe(-7.5);
    expect(parseReplayGainDbTag("4dB")).toBe(4);
  });

  it("rejects malformed dB gain tags", () => {
    for (const tag of [
      "",
      "   ",
      "dB",
      "-7.5",
      "loud",
      "NaN dB",
      "Infinity dB",
      "-7.5 dB extra",
      null,
      undefined,
      42 as unknown as string,
    ]) {
      expect(parseReplayGainDbTag(tag)).toBeNull();
    }
  });

  it("parses valid peak ratio tags", () => {
    expect(parseReplayGainPeakTag("0.9881")).toBeCloseTo(0.9881, 10);
    expect(parseReplayGainPeakTag("  1.0  ")).toBe(1);
    expect(parseReplayGainPeakTag("2.5")).toBe(2.5);
  });

  it("rejects malformed or non-positive peak ratio tags", () => {
    for (const tag of [
      "",
      "   ",
      "0",
      "-0.5",
      "NaN",
      "Infinity",
      "abc",
      "0.5 0.6",
      null,
      undefined,
      0.5 as unknown as string,
    ]) {
      expect(parseReplayGainPeakTag(tag)).toBeNull();
    }
  });

  it("formats signed dB labels and hides bypassed results", () => {
    const positive = computeNormalizationGain({ integratedLufs: -20, truePeakDbtp: -10 });
    expect(formatNormalizationGain(positive)).toBe("+6.0 dB");
    const negative = computeReplayGainNormalization(-7.46, 1);
    expect(formatNormalizationGain(negative)).toBe("-7.5 dB");
    const tiny = computeReplayGainNormalization(-0.04, 0.1);
    expect(formatNormalizationGain(tiny)).toBe("0.0 dB");
    const exactZero = computeReplayGainNormalization(0, 0.1);
    expect(formatNormalizationGain(exactZero)).toBe("0.0 dB");

    expect(formatNormalizationGain(computeNormalizationGain({ integratedLufs: -80 }))).toBe("");
    expect(formatNormalizationGain(null)).toBe("");
    expect(formatNormalizationGain(undefined)).toBe("");
    expect(
      formatNormalizationGain({
        gainDb: Number.NaN,
        gainLinear: 1,
        targetLufs: -14,
        peakCeilingDbtp: -1,
        limitedByPeak: false,
        limitedByRange: false,
        bypassed: false,
      }),
    ).toBe("");
  });
});

describe("lufs normalize adversarial regressions", () => {
  it("clamps extreme gain-range options to the global bounds", () => {
    const boosted = computeNormalizationGain(
      { integratedLufs: -40, truePeakDbtp: -30 },
      { minGainDb: -999, maxGainDb: 999 },
    );
    expect(boosted.gainDb).toBe(MAX_GAIN_DB);
    expect(Number.isFinite(boosted.gainLinear)).toBe(true);
    expect(boosted.limitedByRange).toBe(true);

    const cut = computeNormalizationGain(
      { integratedLufs: 20, truePeakDbtp: 0 },
      { minGainDb: -999, maxGainDb: 999 },
    );
    expect(cut.gainDb).toBe(MIN_GAIN_DB);
    expect(cut.limitedByRange).toBe(true);
  });

  it("rejects non-decimal peak tags and formats extreme gain by magnitude", () => {
    expect(parseReplayGainPeakTag("0x10")).toBeNull();
    expect(parseReplayGainPeakTag("1e2")).toBeNull();
    expect(parseReplayGainPeakTag("+0.5")).toBe(0.5);

    const huge = formatNormalizationGain({
      gainDb: 1e308,
      gainLinear: 1,
      targetLufs: -14,
      peakCeilingDbtp: -1,
      limitedByPeak: false,
      limitedByRange: false,
      bypassed: false,
    });
    expect(huge).toContain("e+308");
    expect(huge).not.toContain("Infinity");
  });
});

import { describe, expect, it } from "bun:test";
import {
  CANONICAL_EQ_PRESETS,
  clampEqBands,
  clampEqDb,
  computePreampHeadroomDb,
  EQ_BAND_COUNT,
  EQ_BAND_LABELS,
  EQ_EXPORT_FORMAT,
  EQ_EXPORT_VERSION,
  EQ_FREQUENCIES_HZ,
  EQ_MAX_DB,
  EQ_MIN_DB,
  exportEqPresetToJson,
  findMatchingCanonicalPreset,
  getCanonicalEqPreset,
  getEffectivePeakDb,
  importEqPresetFromJson,
  validateEqPresetEnvelope,
} from "./eq_presets";

describe("eq_presets constants and canonical catalog", () => {
  it("defines 10 ISO octave-band frequencies and matching labels", () => {
    expect(EQ_BAND_COUNT).toBe(10);
    expect(EQ_FREQUENCIES_HZ).toEqual([31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]);
    expect(EQ_BAND_LABELS).toEqual(["31", "62", "125", "250", "500", "1k", "2k", "4k", "8k", "16k"]);
    expect(EQ_MIN_DB).toBe(-12);
    expect(EQ_MAX_DB).toBe(12);
  });

  it("includes all 8 canonical presets, deeply frozen, in range, with clipping-safe preamp", () => {
    expect(CANONICAL_EQ_PRESETS.map((p) => p.name)).toEqual([
      "Flat",
      "Bass Boost",
      "Vocal",
      "Acoustic",
      "Electronic",
      "Late Night",
      "Podcast",
      "Treble Sparkle",
    ]);
    expect(Object.isFrozen(CANONICAL_EQ_PRESETS)).toBe(true);

    for (const preset of CANONICAL_EQ_PRESETS) {
      expect(Object.isFrozen(preset)).toBe(true);
      expect(Object.isFrozen(preset.bandsDb)).toBe(true);
      expect(preset.builtin).toBe(true);
      expect(preset.bandsDb).toHaveLength(EQ_BAND_COUNT);
      for (const db of preset.bandsDb) {
        expect(db).toBeGreaterThanOrEqual(EQ_MIN_DB);
        expect(db).toBeLessThanOrEqual(EQ_MAX_DB);
      }
      expect(preset.preampDb).toBe(computePreampHeadroomDb(preset.bandsDb));
      expect(preset.preampDb).toBeLessThanOrEqual(0);
      expect(preset.preampDb).toBeGreaterThanOrEqual(EQ_MIN_DB);
      expect(getEffectivePeakDb(preset.bandsDb, preset.preampDb)).toBeLessThanOrEqual(0);
    }
  });

  it("looks up canonical presets by id and throws for unknown id", () => {
    const flat = getCanonicalEqPreset("flat");
    expect(flat.bandsDb).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(flat.preampDb).toBe(0);

    const bass = getCanonicalEqPreset("bass_boost");
    expect(bass.preampDb).toBe(-6);

    const sparkle = getCanonicalEqPreset("treble_sparkle");
    expect(sparkle.preampDb).toBe(-6);

    expect(() => getCanonicalEqPreset("unknown" as never)).toThrow();
  });

  it("finds a matching canonical preset within tolerance", () => {
    const vocal = getCanonicalEqPreset("vocal");
    expect(findMatchingCanonicalPreset(vocal.bandsDb)?.id).toBe("vocal");
    expect(findMatchingCanonicalPreset([0, 0.005, 0, 0, 0, 0, 0, 0, 0, 0])?.id).toBe("flat");
    expect(findMatchingCanonicalPreset([1, 2, 3, 4, 5, 6, 5, 4, 3, 2])).toBeNull();
    expect(findMatchingCanonicalPreset([0, 0, 0])).toBeNull();
  });
});

describe("clamping and preamp headroom formula", () => {
  it("clamps single dB values to [-12, +12] and sanitizes non-finite inputs", () => {
    expect(clampEqDb(-20)).toBe(-12);
    expect(clampEqDb(-12)).toBe(-12);
    expect(clampEqDb(-3.5)).toBe(-3.5);
    expect(clampEqDb(0)).toBe(0);
    expect(Object.is(clampEqDb(-0), 0)).toBe(true);
    expect(clampEqDb(12)).toBe(12);
    expect(clampEqDb(18.5)).toBe(12);
    expect(clampEqDb(Number.NaN)).toBe(0);
    expect(clampEqDb(Number.POSITIVE_INFINITY)).toBe(0);
    expect(clampEqDb(Number.NEGATIVE_INFINITY)).toBe(0);
    expect(clampEqDb("6" as unknown as number)).toBe(0);
  });

  it("clamps band arrays to 10 frozen slots", () => {
    const clamped = clampEqBands([-30, -0, 3.25, 20, Number.NaN]);
    expect(Object.isFrozen(clamped)).toBe(true);
    expect(clamped).toEqual([-12, 0, 3.25, 12, 0, 0, 0, 0, 0, 0]);
    expect(Object.is(clamped[1], 0)).toBe(true);

    const truncated = clampEqBands([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(truncated).toHaveLength(10);
    expect(truncated[9]).toBe(10);
  });

  it("computes peak-derived preamp headroom with optional safety margin", () => {
    expect(computePreampHeadroomDb([0, 0, 0, 0, 0, 0, 0, 0, 0, 0])).toBe(0);
    expect(Object.is(computePreampHeadroomDb([-6, -4, -2, 0, 0, 0, 0, 0, 0, 0]), 0)).toBe(true);
    expect(computePreampHeadroomDb([0, 0, 0, 0, 4.5, 0, 0, 0, 0, 0])).toBe(-4.5);
    expect(computePreampHeadroomDb([18, 0, 0, 0, 0, 0, 0, 0, 0, 0])).toBe(-12);
    expect(computePreampHeadroomDb([3, 0, 0, 0, 0, 0, 0, 0, 0, 0], 1.5)).toBe(-4.5);
    expect(computePreampHeadroomDb([0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 0.5)).toBe(-0.5);
    expect(computePreampHeadroomDb([10, 0, 0, 0, 0, 0, 0, 0, 0, 0], 5)).toBe(-12);
    expect(computePreampHeadroomDb([3, 0, 0, 0, 0, 0, 0, 0, 0, 0], -2)).toBe(-3);
    expect(computePreampHeadroomDb([3, 0, 0, 0, 0, 0, 0, 0, 0, 0], Number.NaN)).toBe(-3);
  });
});

describe("JSON export and import validation", () => {
  it("round-trips a canonical preset through exportEqPresetToJson and importEqPresetFromJson", () => {
    const acoustic = getCanonicalEqPreset("acoustic");
    const json = exportEqPresetToJson(acoustic);
    const parsedEnvelope = JSON.parse(json);

    expect(parsedEnvelope.format).toBe(EQ_EXPORT_FORMAT);
    expect(parsedEnvelope.version).toBe(EQ_EXPORT_VERSION);

    const imported = importEqPresetFromJson(json);
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;

    expect(imported.value).toEqual({
      id: "acoustic",
      name: "Acoustic",
      description: acoustic.description,
      bandsDb: acoustic.bandsDb,
      preampDb: acoustic.preampDb,
      builtin: false,
    });
    expect(Object.isFrozen(imported.value)).toBe(true);
    expect(Object.isFrozen(imported.value.bandsDb)).toBe(true);
  });

  it("supports compact export and clamps out-of-range bands on export", () => {
    const compact = exportEqPresetToJson(
      {
        id: "warm-custom",
        name: "Warm Custom",
        bandsDb: [15, -18, 2, 0, 0, 0, 0, 0, 0, 0],
      },
      false,
    );
    expect(compact).not.toContain("\n");

    const imported = importEqPresetFromJson(compact);
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.value.bandsDb).toEqual([12, -12, 2, 0, 0, 0, 0, 0, 0, 0]);
    expect(imported.value.preampDb).toBe(-12);
  });

  it("computes preamp headroom automatically when omitted in imported JSON", () => {
    const raw = JSON.stringify({
      format: EQ_EXPORT_FORMAT,
      version: EQ_EXPORT_VERSION,
      preset: {
        id: "custom_vocal",
        name: "Custom Vocal",
        bandsDb: [0, 0, 0, 2, 3.5, 2, 0, 0, 0, 0],
      },
    });
    const res = importEqPresetFromJson(raw);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.description).toBe("");
    expect(res.value.preampDb).toBe(-3.5);
  });

  it("clamps out-of-range finite values by default and rejects them when strictRange is true", () => {
    const envelope = {
      format: EQ_EXPORT_FORMAT,
      version: EQ_EXPORT_VERSION,
      preset: {
        id: "hot",
        name: "Hot Curve",
        bandsDb: [14, -15, 0, 0, 0, 0, 0, 0, 0, 0],
        preampDb: 2,
      },
    };

    const lenient = validateEqPresetEnvelope(envelope);
    expect(lenient.ok).toBe(true);
    if (lenient.ok) {
      expect(lenient.value.bandsDb).toEqual([12, -12, 0, 0, 0, 0, 0, 0, 0, 0]);
      expect(lenient.value.preampDb).toBe(0);
    }

    const strict = validateEqPresetEnvelope(envelope, { strictRange: true });
    expect(strict.ok).toBe(false);
    if (!strict.ok) {
      expect(strict.error).toContain("bandsDb[0]");
    }

    const strictPreamp = validateEqPresetEnvelope(
      {
        ...envelope,
        preset: { ...envelope.preset, bandsDb: [4, 0, 0, 0, 0, 0, 0, 0, 0, 0], preampDb: 1 },
      },
      { strictRange: true },
    );
    expect(strictPreamp.ok).toBe(false);
    if (!strictPreamp.ok) {
      expect(strictPreamp.error).toContain("preampDb");
    }
  });

  it("rejects malformed JSON, wrong format/version, bad band arrays, and invalid metadata", () => {
    expect(importEqPresetFromJson("").ok).toBe(false);
    expect(importEqPresetFromJson("{not json").ok).toBe(false);
    expect(importEqPresetFromJson("[]").ok).toBe(false);
    expect(importEqPresetFromJson("null").ok).toBe(false);

    expect(
      validateEqPresetEnvelope({
        format: "other",
        version: EQ_EXPORT_VERSION,
        preset: { id: "a", name: "A", bandsDb: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
      }).ok,
    ).toBe(false);

    expect(
      validateEqPresetEnvelope({
        format: EQ_EXPORT_FORMAT,
        version: 2,
        preset: { id: "a", name: "A", bandsDb: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
      }).ok,
    ).toBe(false);

    expect(
      validateEqPresetEnvelope({
        format: EQ_EXPORT_FORMAT,
        version: EQ_EXPORT_VERSION,
        preset: { id: "   ", name: "A", bandsDb: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
      }).ok,
    ).toBe(false);

    expect(
      validateEqPresetEnvelope({
        format: EQ_EXPORT_FORMAT,
        version: EQ_EXPORT_VERSION,
        preset: { id: "a", name: "Bad\nName", bandsDb: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
      }).ok,
    ).toBe(false);

    expect(
      validateEqPresetEnvelope({
        format: EQ_EXPORT_FORMAT,
        version: EQ_EXPORT_VERSION,
        preset: { id: "a", name: "A", bandsDb: [0, 0, 0] },
      }).ok,
    ).toBe(false);

    expect(
      validateEqPresetEnvelope({
        format: EQ_EXPORT_FORMAT,
        version: EQ_EXPORT_VERSION,
        preset: { id: "a", name: "A", bandsDb: [0, "1", 0, 0, 0, 0, 0, 0, 0, 0] },
      }).ok,
    ).toBe(false);

    expect(
      validateEqPresetEnvelope({
        format: EQ_EXPORT_FORMAT,
        version: EQ_EXPORT_VERSION,
        preset: { id: "a", name: "A", bandsDb: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], preampDb: "auto" },
      }).ok,
    ).toBe(false);
  });

  it("throws from exportEqPresetToJson when required fields or band length are invalid", () => {
    expect(() =>
      exportEqPresetToJson({ id: "", name: "Bad", bandsDb: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }),
    ).toThrow();
    expect(() => exportEqPresetToJson({ id: "bad", name: "Bad", bandsDb: [0, 1, 2] })).toThrow();
  });
});

describe("eq_presets adversarial regressions", () => {
  it("rejects non-finite bands when matching canonical presets", () => {
    expect(findMatchingCanonicalPreset([Number.NaN, 0, 0, 0, 0, 0, 0, 0, 0, 0])).toBeNull();
    expect(findMatchingCanonicalPreset([Number.POSITIVE_INFINITY, 0, 0, 0, 0, 0, 0, 0, 0, 0])).toBeNull();
    expect(findMatchingCanonicalPreset(["0", 0, 0, 0, 0, 0, 0, 0, 0, 0] as never)).toBeNull();
  });

  it("rejects envelopes relying on inherited prototype fields", () => {
    const fake = Object.create({
      format: EQ_EXPORT_FORMAT,
      version: EQ_EXPORT_VERSION,
      preset: { id: "a", name: "A", bandsDb: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
    });
    expect(validateEqPresetEnvelope(fake).ok).toBe(false);
    const inherited = Object.create({ format: EQ_EXPORT_FORMAT, version: EQ_EXPORT_VERSION });
    inherited.preset = { id: "a", name: "A", bandsDb: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
    expect(validateEqPresetEnvelope(inherited).ok).toBe(false);
  });
});

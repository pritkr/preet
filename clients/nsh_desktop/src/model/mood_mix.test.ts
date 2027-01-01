import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { findThemeById, resolveTheme } from "../themes";
import {
  MOOD_IDS,
  MOOD_MIX_PRESETS,
  buildQuickMixQueryBatch,
  generateQuickMixSeedPlan,
  getMoodPreset,
  resolveMoodAccentTokens,
  suggestMoodsForHour,
} from "./mood_mix";

const REQUIRED_MOODS = [
  "focus",
  "workout",
  "late_night",
  "commute",
  "desi_vibes",
  "lofi_rain",
  "party",
] as const;

describe("MOOD_MIX_PRESETS invariants", () => {
  test("contains all 7 required moods with unique IDs and labels", () => {
    expect(MOOD_IDS).toEqual(REQUIRED_MOODS);
    expect(MOOD_MIX_PRESETS).toHaveLength(REQUIRED_MOODS.length);
    const ids = new Set(MOOD_MIX_PRESETS.map((p) => p.id));
    const labels = new Set(MOOD_MIX_PRESETS.map((p) => p.label));
    expect(ids.size).toBe(REQUIRED_MOODS.length);
    expect(labels.size).toBe(REQUIRED_MOODS.length);
  });

  test("every preset has valid BPM range, energy, exploration, duration targets, and seed queries", () => {
    for (const preset of MOOD_MIX_PRESETS) {
      expect(preset.seedQueries.length).toBeGreaterThanOrEqual(3);
      for (const q of preset.seedQueries) {
        expect(q.trim().length).toBeGreaterThan(3);
      }
      expect(preset.bpm.min).toBeGreaterThan(0);
      expect(preset.bpm.sweetSpot).toBeGreaterThanOrEqual(preset.bpm.min);
      expect(preset.bpm.max).toBeGreaterThanOrEqual(preset.bpm.sweetSpot);
      expect(preset.energy).toBeGreaterThanOrEqual(0);
      expect(preset.energy).toBeLessThanOrEqual(1);
      expect(preset.exploration).toBeGreaterThanOrEqual(0);
      expect(preset.exploration).toBeLessThanOrEqual(1);
      expect(preset.duration.minMinutes).toBeGreaterThan(0);
      expect(preset.duration.defaultMinutes).toBeGreaterThanOrEqual(preset.duration.minMinutes);
      expect(preset.duration.maxMinutes).toBeGreaterThanOrEqual(preset.duration.defaultMinutes);
      expect(preset.duration.targetTrackCount).toBeGreaterThan(0);
      expect(preset.duration.avgTrackSeconds).toBeGreaterThan(60);
      expect(preset.idealHours.length).toBeGreaterThan(0);
      for (const h of preset.idealHours) {
        expect(h).toBeGreaterThanOrEqual(0);
        expect(h).toBeLessThanOrEqual(23);
      }
    }
  });

  test("mood_mix.ts contains ZERO raw hex color literals", () => {
    const source = readFileSync(join(import.meta.dir, "mood_mix.ts"), "utf8");
    const hexPattern = /#[0-9a-fA-F]{3,8}\b/g;
    expect(source.match(hexPattern)).toBeNull();
  });

  test("accent roles resolve cleanly against real Preet theme tokens", () => {
    const studioDef = findThemeById("studio");
    const paperDef = findThemeById("paper");
    const darkTheme = resolveTheme({
      themeId: "studio",
      appearanceMode: "dark",
      systemPolarity: "dark",
      customizer: studioDef.preset,
      artworkPaletteId: null,
      preferredRenderTier: "TierB:FieldTexture",
      opaqueFallback: false,
      reducedMotion: false,
    });
    const lightTheme = resolveTheme({
      themeId: "paper",
      appearanceMode: "light",
      systemPolarity: "light",
      customizer: paperDef.preset,
      artworkPaletteId: null,
      preferredRenderTier: "TierE:SolidFoundation",
      opaqueFallback: false,
      reducedMotion: false,
    });
    for (const preset of MOOD_MIX_PRESETS) {
      const darkAccent = resolveMoodAccentTokens(preset, darkTheme.tokens);
      const lightAccent = resolveMoodAccentTokens(preset, lightTheme.tokens);
      expect(darkAccent.accent).toBe(darkTheme.tokens[preset.accent.accentRole]);
      expect(darkAccent.secondary).toBe(darkTheme.tokens[preset.accent.secondaryRole]);
      expect(darkAccent.ink).toBe(darkTheme.tokens[preset.accent.inkRole]);
      expect(darkAccent.badge).toBe(darkTheme.tokens[preset.accent.badgeRole]);
      expect(lightAccent.accent).toBe(lightTheme.tokens[preset.accent.accentRole]);
    }
  });
});

describe("getMoodPreset", () => {
  test("resolves canonical IDs and user-friendly aliases", () => {
    expect(getMoodPreset("focus")?.id).toBe("focus");
    expect(getMoodPreset("Late Night")?.id).toBe("late_night");
    expect(getMoodPreset("late-night")?.id).toBe("late_night");
    expect(getMoodPreset("Lo-Fi Rain")?.id).toBe("lofi_rain");
    expect(getMoodPreset("lofi")?.id).toBe("lofi_rain");
    expect(getMoodPreset("DESI_VIBES")?.id).toBe("desi_vibes");
    expect(getMoodPreset("desi")?.id).toBe("desi_vibes");
  });

  test("returns null for unknown or empty input", () => {
    expect(getMoodPreset("")).toBeNull();
    expect(getMoodPreset("   ")).toBeNull();
    expect(getMoodPreset("unknown_mood")).toBeNull();
    expect(getMoodPreset(null)).toBeNull();
    expect(getMoodPreset(undefined)).toBeNull();
  });
});

describe("generateQuickMixSeedPlan", () => {
  test("builds default plan matching preset metadata", () => {
    const plan = generateQuickMixSeedPlan("workout");
    expect(plan).not.toBeNull();
    expect(plan!.moodId).toBe("workout");
    expect(plan!.label).toBe("Workout");
    expect(plan!.targetDurationMinutes).toBe(40);
    expect(plan!.targetDurationSec).toBe(2400);
    expect(plan!.targetTrackCount).toBe(12);
    expect(plan!.bpm.sweetSpot).toBe(146);
    expect(plan!.energyLevel).toBe("peak");
    expect(plan!.queries.length).toBe(4);
  });

  test("clamps out-of-range duration and ignores non-finite values", () => {
    const tooShort = generateQuickMixSeedPlan("focus", { durationMinutes: 2 });
    expect(tooShort!.targetDurationMinutes).toBe(20);

    const tooLong = generateQuickMixSeedPlan("focus", { durationMinutes: 999 });
    expect(tooLong!.targetDurationMinutes).toBe(120);

    const nanDur = generateQuickMixSeedPlan("focus", { durationMinutes: Number.NaN });
    expect(nanDur!.targetDurationMinutes).toBe(45);
  });

  test("rotates seed queries deterministically based on seed", () => {
    const a1 = generateQuickMixSeedPlan("party", { seed: "session-42" });
    const a2 = generateQuickMixSeedPlan("party", { seed: "session-42" });
    const b = generateQuickMixSeedPlan("party", { seed: "session-43" });
    expect(a1!.queries).toEqual(a2!.queries);
    expect(a1!.queries.length).toBe(b!.queries.length);
    expect([...a1!.queries].sort()).toEqual([...b!.queries].sort());
  });

  test("applies queryLimit and preferredLanguage without duplicating language token", () => {
    const plan = generateQuickMixSeedPlan("desi_vibes", {
      preferredLanguage: "punjabi",
      queryLimit: 4,
    });
    expect(plan!.queries).toHaveLength(4);
    for (const q of plan!.queries) {
      const occurrences = q.toLowerCase().split("punjabi").length - 1;
      expect(occurrences).toBe(1);
    }

    const limited = generateQuickMixSeedPlan("commute", { queryLimit: 2 });
    expect(limited!.queries).toHaveLength(2);
  });

  test("returns null for invalid mood", () => {
    expect(generateQuickMixSeedPlan("nonexistent")).toBeNull();
  });
});

describe("suggestMoodsForHour", () => {
  test("highlights contextual moods across morning, work, late night", () => {
    const morningIds = suggestMoodsForHour(7, 2).map((p) => p.id);
    expect(morningIds).toContain("workout");

    const workIds = suggestMoodsForHour(10, 2).map((p) => p.id);
    expect(workIds).toContain("focus");

    const lateIds = suggestMoodsForHour(23, 3).map((p) => p.id);
    expect(lateIds).toContain("late_night");
    expect(lateIds).toContain("lofi_rain");
  });

  test("wraps negative/large hours and handles NaN safely", () => {
    expect(suggestMoodsForHour(-1, 3).map((p) => p.id)).toEqual(
      suggestMoodsForHour(23, 3).map((p) => p.id),
    );
    expect(suggestMoodsForHour(25, 3).map((p) => p.id)).toEqual(
      suggestMoodsForHour(1, 3).map((p) => p.id),
    );
    expect(suggestMoodsForHour(Number.NaN, 3)).toHaveLength(3);
  });
});

describe("buildQuickMixQueryBatch", () => {
  test("deduplicates and bounds query list", () => {
    const plan = generateQuickMixSeedPlan("focus")!;
    const batch = buildQuickMixQueryBatch(
      { ...plan, queries: ["  Deep Focus  ", "deep focus", "ambient flow", "piano"] },
      2,
    );
    expect(batch).toEqual(["Deep Focus", "ambient flow"]);
  });
});

describe("mood_mix adversarial D2 regressions", () => {
  test("null options and malformed plans degrade safely", () => {
    const plan = generateQuickMixSeedPlan("focus", null as never);
    expect(plan?.moodId).toBe("focus");
    expect(plan?.queries.length).toBeGreaterThan(0);
    expect(buildQuickMixQueryBatch(null as never, 3)).toEqual([]);
    expect(buildQuickMixQueryBatch({ quotes: [] } as never, 3)).toEqual([]);
    const weird = generateQuickMixSeedPlan("late_night", {
      durationMinutes: Number.NaN,
      seed: Number.NaN,
      queryLimit: Number.POSITIVE_INFINITY,
      preferredLanguage: "<script>alert(1)</script>",
    });
    expect(weird?.targetDurationMinutes).toBe(50);
    expect(weird?.queries.length).toBeGreaterThan(0);
    const neg = generateQuickMixSeedPlan("focus", { durationMinutes: -1000, queryLimit: -5 });
    expect(neg?.targetDurationMinutes).toBe(20);
    expect(neg?.queries.length).toBe(1);
    expect(getMoodPreset(123 as never)).toBeNull();
    expect(suggestMoodsForHour(Number.NaN, Number.NaN).length).toBe(3);
    expect(suggestMoodsForHour(Number.POSITIVE_INFINITY, 100).length).toBe(7);
    expect(suggestMoodsForHour(-25, 0).length).toBe(1);
  });
});

// Pure, deterministic Mood & Activity Quick-Mix Generator for Preet desktop.
// Zero "nsh" imports, zero raw hex literals, zero network calls, zero input mutation.

import type { SemanticTokens } from "../themes";

export type MoodId =
  | "focus"
  | "workout"
  | "late_night"
  | "commute"
  | "desi_vibes"
  | "lofi_rain"
  | "party";

export type MoodCategory = "activity" | "mood";

export type EnergyLevel = "low" | "medium" | "high" | "peak";

export type ThemeTokenRole = keyof Pick<
  SemanticTokens,
  | "accent_vivid"
  | "ambient_primary"
  | "ambient_secondary"
  | "focus"
  | "ink_active"
  | "ink_near"
  | "ink_middle"
  | "ink_distant"
  | "status_ok"
  | "status_warning"
  | "on_accent"
  | "surface"
  | "elevated"
  | "card"
>;

export interface MoodAccentRoles {
  readonly accentRole: ThemeTokenRole;
  readonly secondaryRole: ThemeTokenRole;
  readonly inkRole: ThemeTokenRole;
  readonly badgeRole: ThemeTokenRole;
}

export interface BpmRange {
  readonly min: number;
  readonly max: number;
  readonly sweetSpot: number;
}

export interface DurationTarget {
  readonly defaultMinutes: number;
  readonly minMinutes: number;
  readonly maxMinutes: number;
  readonly targetTrackCount: number;
  readonly avgTrackSeconds: number;
}

export interface MoodMixPreset {
  readonly id: MoodId;
  readonly label: string;
  readonly tagline: string;
  readonly category: MoodCategory;
  readonly seedQueries: readonly string[];
  readonly bpm: BpmRange;
  readonly energy: number; // normalized 0..1
  readonly energyLevel: EnergyLevel;
  readonly duration: DurationTarget;
  readonly idealHours: readonly number[]; // 0..23 local hours
  readonly exploration: number; // 0..1 hint for smart-radio diversity
  readonly accent: MoodAccentRoles;
}

export interface QuickMixPlanOptions {
  readonly durationMinutes?: number;
  readonly seed?: number | string;
  readonly queryLimit?: number;
  readonly preferredLanguage?: string;
}

export interface QuickMixSeedPlan {
  readonly moodId: MoodId;
  readonly label: string;
  readonly tagline: string;
  readonly queries: readonly string[];
  readonly targetDurationMinutes: number;
  readonly targetDurationSec: number;
  readonly targetTrackCount: number;
  readonly bpm: BpmRange;
  readonly energy: number;
  readonly energyLevel: EnergyLevel;
  readonly exploration: number;
  readonly accent: MoodAccentRoles;
}

export interface ResolvedMoodAccent {
  readonly accent: string;
  readonly secondary: string;
  readonly ink: string;
  readonly badge: string;
}

export const MOOD_IDS: readonly MoodId[] = Object.freeze([
  "focus",
  "workout",
  "late_night",
  "commute",
  "desi_vibes",
  "lofi_rain",
  "party",
]);

function freezePreset(preset: MoodMixPreset): MoodMixPreset {
  return Object.freeze({
    ...preset,
    seedQueries: Object.freeze([...preset.seedQueries]),
    bpm: Object.freeze({ ...preset.bpm }),
    duration: Object.freeze({ ...preset.duration }),
    idealHours: Object.freeze([...preset.idealHours]),
    accent: Object.freeze({ ...preset.accent }),
  });
}

export const MOOD_MIX_PRESETS: readonly MoodMixPreset[] = Object.freeze([
  freezePreset({
    id: "focus",
    label: "Focus",
    tagline: "Steady instrumental grooves for deep work",
    category: "activity",
    seedQueries: [
      "deep focus instrumental beats",
      "minimal ambient study music",
      "electronic concentration flow",
      "modern classical focus piano",
    ],
    bpm: { min: 72, max: 112, sweetSpot: 92 },
    energy: 0.34,
    energyLevel: "low",
    duration: {
      defaultMinutes: 45,
      minMinutes: 20,
      maxMinutes: 120,
      targetTrackCount: 12,
      avgTrackSeconds: 225,
    },
    idealHours: [9, 10, 11, 14, 15, 16],
    exploration: 0.28,
    accent: {
      accentRole: "focus",
      secondaryRole: "ambient_secondary",
      inkRole: "ink_active",
      badgeRole: "ink_near",
    },
  }),
  freezePreset({
    id: "workout",
    label: "Workout",
    tagline: "High-drive rhythms to keep pace",
    category: "activity",
    seedQueries: [
      "high energy gym workout hits",
      "upbeat running cadence playlist",
      "bass heavy training anthems",
      "power cardio electronic mix",
    ],
    bpm: { min: 128, max: 165, sweetSpot: 146 },
    energy: 0.92,
    energyLevel: "peak",
    duration: {
      defaultMinutes: 40,
      minMinutes: 15,
      maxMinutes: 90,
      targetTrackCount: 12,
      avgTrackSeconds: 200,
    },
    idealHours: [6, 7, 8, 17, 18, 19],
    exploration: 0.32,
    accent: {
      accentRole: "accent_vivid",
      secondaryRole: "status_warning",
      inkRole: "on_accent",
      badgeRole: "status_ok",
    },
  }),
  freezePreset({
    id: "late_night",
    label: "Late Night",
    tagline: "Velvet textures and unhurried tempo",
    category: "mood",
    seedQueries: [
      "late night mellow indie electronic",
      "midnight chill R&B slow jams",
      "after hours ambient synth pop",
      "quiet acoustic night drive",
    ],
    bpm: { min: 64, max: 96, sweetSpot: 80 },
    energy: 0.24,
    energyLevel: "low",
    duration: {
      defaultMinutes: 50,
      minMinutes: 20,
      maxMinutes: 120,
      targetTrackCount: 13,
      avgTrackSeconds: 230,
    },
    idealHours: [22, 23, 0, 1, 2, 3],
    exploration: 0.42,
    accent: {
      accentRole: "ambient_primary",
      secondaryRole: "ambient_secondary",
      inkRole: "ink_active",
      badgeRole: "ink_middle",
    },
  }),
  freezePreset({
    id: "commute",
    label: "Commute",
    tagline: "Easy momentum for trains, buses, and walks",
    category: "activity",
    seedQueries: [
      "feel good indie pop roadtrip",
      "morning commute upbeat favorites",
      "smooth groove city drive mix",
      "alt pop travel playlist",
    ],
    bpm: { min: 96, max: 126, sweetSpot: 112 },
    energy: 0.62,
    energyLevel: "medium",
    duration: {
      defaultMinutes: 35,
      minMinutes: 15,
      maxMinutes: 75,
      targetTrackCount: 10,
      avgTrackSeconds: 210,
    },
    idealHours: [8, 9, 17, 18, 19],
    exploration: 0.36,
    accent: {
      accentRole: "status_ok",
      secondaryRole: "ambient_primary",
      inkRole: "ink_active",
      badgeRole: "ink_near",
    },
  }),
  freezePreset({
    id: "desi_vibes",
    label: "Desi Vibes",
    tagline: "Warm South Asian grooves, indie to classics",
    category: "mood",
    seedQueries: [
      "indian indie chill hits",
      "bollywood acoustic unplugged",
      "punjabi groove smooth vibe",
      "coke studio soul favorites",
    ],
    bpm: { min: 82, max: 122, sweetSpot: 100 },
    energy: 0.58,
    energyLevel: "medium",
    duration: {
      defaultMinutes: 45,
      minMinutes: 20,
      maxMinutes: 120,
      targetTrackCount: 11,
      avgTrackSeconds: 245,
    },
    idealHours: [12, 13, 18, 19, 20, 21],
    exploration: 0.45,
    accent: {
      accentRole: "status_warning",
      secondaryRole: "accent_vivid",
      inkRole: "ink_active",
      badgeRole: "ambient_primary",
    },
  }),
  freezePreset({
    id: "lofi_rain",
    label: "Lo-Fi Rain",
    tagline: "Soft vinyl crackle and rainy-window keys",
    category: "mood",
    seedQueries: [
      "lofi hip hop rain beats",
      "warm tape chillhop study",
      "rainy window jazz lofi",
      "soft mellow boom bap instrumental",
    ],
    bpm: { min: 60, max: 88, sweetSpot: 74 },
    energy: 0.2,
    energyLevel: "low",
    duration: {
      defaultMinutes: 60,
      minMinutes: 20,
      maxMinutes: 150,
      targetTrackCount: 20,
      avgTrackSeconds: 180,
    },
    idealHours: [13, 14, 15, 20, 21, 22, 23],
    exploration: 0.3,
    accent: {
      accentRole: "ambient_secondary",
      secondaryRole: "focus",
      inkRole: "ink_near",
      badgeRole: "ink_distant",
    },
  }),
  freezePreset({
    id: "party",
    label: "Party",
    tagline: "Peak-room hooks and dancefloor energy",
    category: "activity",
    seedQueries: [
      "dancefloor party anthems",
      "upbeat house pop club mix",
      "weekend house party hits",
      "bollywood dance party bangers",
    ],
    bpm: { min: 118, max: 138, sweetSpot: 126 },
    energy: 0.88,
    energyLevel: "high",
    duration: {
      defaultMinutes: 60,
      minMinutes: 20,
      maxMinutes: 180,
      targetTrackCount: 18,
      avgTrackSeconds: 200,
    },
    idealHours: [20, 21, 22, 23, 0, 1],
    exploration: 0.38,
    accent: {
      accentRole: "accent_vivid",
      secondaryRole: "ambient_primary",
      inkRole: "on_accent",
      badgeRole: "status_warning",
    },
  }),
]);

const PRESET_BY_ID: ReadonlyMap<MoodId, MoodMixPreset> = new Map(
  MOOD_MIX_PRESETS.map((preset) => [preset.id, preset]),
);

function normalizeMoodKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_")
    .replace(/_+/g, "_");
}

/**
 * Safely looks up a mood preset by canonical ID or user-friendly label
 * (e.g. "late_night", "late-night", "Late Night", "lo-fi rain").
 * Returns `null` for unknown or invalid input.
 */
export function getMoodPreset(id: MoodId | string | null | undefined): MoodMixPreset | null {
  if (typeof id !== "string" || id.trim().length === 0) return null;
  const key = normalizeMoodKey(id);
  const direct = PRESET_BY_ID.get(key as MoodId);
  if (direct) return direct;
  // Support "lo_fi_rain" / "lo-fi rain" alias for "lofi_rain".
  if (key === "lo_fi_rain" || key === "lofi") {
    return PRESET_BY_ID.get("lofi_rain") ?? null;
  }
  if (key === "desi") {
    return PRESET_BY_ID.get("desi_vibes") ?? null;
  }
  return null;
}

/** Resolves a mood's semantic token role names against the active theme tokens. */
export function resolveMoodAccentTokens(
  preset: MoodMixPreset,
  tokens: SemanticTokens,
): ResolvedMoodAccent {
  return {
    accent: tokens[preset.accent.accentRole],
    secondary: tokens[preset.accent.secondaryRole],
    ink: tokens[preset.accent.inkRole],
    badge: tokens[preset.accent.badgeRole],
  };
}

/** Deterministic FNV-1a 32-bit hash for stable seed-based query ordering. */
function hashSeed(seed: number | string): number {
  const input = String(seed);
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function rotateQueries(queries: readonly string[], seed?: number | string): string[] {
  const copy = [...queries];
  if (copy.length <= 1 || seed === undefined || seed === "" || seed === 0) {
    return copy;
  }
  const offset = hashSeed(seed) % copy.length;
  return [...copy.slice(offset), ...copy.slice(0, offset)];
}

/**
 * Generates a deterministic Quick-Mix seed plan for a given mood.
 * Returns `null` if `moodId` is unrecognized.
 */
export function generateQuickMixSeedPlan(
  moodId: MoodId | string | null | undefined,
  options: QuickMixPlanOptions = {},
): QuickMixSeedPlan | null {
  const preset = getMoodPreset(moodId);
  if (!preset) return null;
  const safeOptions: QuickMixPlanOptions =
    options && typeof options === "object" ? options : {};

  const rawDuration = safeOptions.durationMinutes;
  const targetDurationMinutes =
    typeof rawDuration === "number" && Number.isFinite(rawDuration)
      ? Math.round(clamp(rawDuration, preset.duration.minMinutes, preset.duration.maxMinutes))
      : preset.duration.defaultMinutes;

  const targetDurationSec = targetDurationMinutes * 60;
  const targetTrackCount = Math.max(
    1,
    Math.round(targetDurationSec / preset.duration.avgTrackSeconds),
  );

  const rotated = rotateQueries(preset.seedQueries, safeOptions.seed);

  const rawLang =
    typeof safeOptions.preferredLanguage === "string"
      ? safeOptions.preferredLanguage.trim().toLowerCase()
      : "";
  const localized =
    rawLang.length > 0
      ? rotated.map((q) => (q.toLowerCase().includes(rawLang) ? q : `${rawLang} ${q}`))
      : rotated;

  const rawLimit = safeOptions.queryLimit;
  const queryLimit =
    typeof rawLimit === "number" && Number.isFinite(rawLimit)
      ? Math.max(1, Math.min(localized.length, Math.floor(rawLimit)))
      : localized.length;

  return {
    moodId: preset.id,
    label: preset.label,
    tagline: preset.tagline,
    queries: Object.freeze(localized.slice(0, queryLimit)),
    targetDurationMinutes,
    targetDurationSec,
    targetTrackCount,
    bpm: preset.bpm,
    energy: preset.energy,
    energyLevel: preset.energyLevel,
    exploration: preset.exploration,
    accent: preset.accent,
  };
}

/** Circular distance between two hours on a 24-hour clock (0..12). */
function circularHourDistance(a: number, b: number): number {
  const diff = Math.abs(a - b) % 24;
  return Math.min(diff, 24 - diff);
}

/**
 * Returns the moods best suited to the given local hour (0..23), ordered from
 * closest contextual match to farthest. Invalid hours default to 12.
 */
export function suggestMoodsForHour(hour: number, limit = 3): readonly MoodMixPreset[] {
  const safeHour =
    typeof hour === "number" && Number.isFinite(hour) ? ((Math.floor(hour) % 24) + 24) % 24 : 12;
  const safeLimit =
    typeof limit === "number" && Number.isFinite(limit)
      ? Math.max(1, Math.min(MOOD_MIX_PRESETS.length, Math.floor(limit)))
      : 3;

  return MOOD_MIX_PRESETS.map((preset, index) => {
    const minDist = preset.idealHours.reduce(
      (best, h) => Math.min(best, circularHourDistance(safeHour, h)),
      24,
    );
    return { preset, minDist, index };
  })
    .sort((a, b) => a.minDist - b.minDist || a.index - b.index)
    .slice(0, safeLimit)
    .map((entry) => entry.preset);
}

/** Returns a bounded, deduplicated batch of search queries from a seed plan. */
export function buildQuickMixQueryBatch(
  plan: QuickMixSeedPlan,
  maxQueries = 3,
): readonly string[] {
  if (!plan || typeof plan !== "object" || !Array.isArray(plan.queries)) return [];
  const limit =
    typeof maxQueries === "number" && Number.isFinite(maxQueries)
      ? Math.max(1, Math.floor(maxQueries))
      : 3;
  const seen = new Set<string>();
  const batch: string[] = [];
  for (const raw of plan.queries) {
    const q = raw.trim();
    if (q.length === 0) continue;
    const key = q.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    batch.push(q);
    if (batch.length >= limit) break;
  }
  return batch;
}

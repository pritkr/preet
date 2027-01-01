// Pure 10-band equalizer preset catalog, preamp headroom math, and JSON import/export validation.
// Zero "nsh" imports, zero raw color literals, zero side effects.

export const EQ_BAND_COUNT = 10;
export const EQ_MIN_DB = -12;
export const EQ_MAX_DB = 12;

export const EQ_FREQUENCIES_HZ = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;
export const EQ_BAND_LABELS = ["31", "62", "125", "250", "500", "1k", "2k", "4k", "8k", "16k"] as const;

export const EQ_EXPORT_FORMAT = "preet-eq-preset" as const;
export const EQ_EXPORT_VERSION = 1 as const;

export type EqBandGains = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

export type EqCanonicalPresetId =
  | "flat"
  | "bass_boost"
  | "vocal"
  | "acoustic"
  | "electronic"
  | "late_night"
  | "podcast"
  | "treble_sparkle";

export interface EqPreset {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly bandsDb: EqBandGains;
  readonly preampDb: number;
  readonly builtin: boolean;
}

export interface EqPresetInput {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly bandsDb: readonly number[];
  readonly preampDb?: number;
}

export interface EqPresetEnvelope {
  readonly format: typeof EQ_EXPORT_FORMAT;
  readonly version: typeof EQ_EXPORT_VERSION;
  readonly preset: {
    readonly id: string;
    readonly name: string;
    readonly description: string;
    readonly bandsDb: EqBandGains;
    readonly preampDb: number;
  };
}

export interface EqImportOptions {
  /** When true, reject finite band gains outside [-12, +12] dB or preamp outside [-12, 0] dB instead of clamping. */
  readonly strictRange?: boolean;
}

export type EqValidationResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: string };

const MAX_TEXT_ID_LENGTH = 64;
const MAX_TEXT_NAME_LENGTH = 64;
const MAX_TEXT_DESC_LENGTH = 200;
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F]/;

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

function roundTo2(value: number): number {
  return normalizeZero(Math.round(value * 100) / 100);
}

/**
 * Clamps a single EQ gain value to [EQ_MIN_DB, EQ_MAX_DB] (-12..+12 dB).
 * Non-finite or non-numeric inputs safely fall back to 0 dB.
 */
export function clampEqDb(db: number): number {
  if (typeof db !== "number" || !Number.isFinite(db)) return 0;
  if (db < EQ_MIN_DB) return EQ_MIN_DB;
  if (db > EQ_MAX_DB) return EQ_MAX_DB;
  return normalizeZero(db);
}

/**
 * Produces a frozen 10-band gain tuple with every band clamped to [-12, +12] dB.
 * Missing or non-finite slots default to 0 dB; extra slots beyond 10 are ignored.
 */
export function clampEqBands(bands: readonly number[]): EqBandGains {
  const source = Array.isArray(bands) ? bands : [];
  const out = new Array<number>(EQ_BAND_COUNT);
  for (let i = 0; i < EQ_BAND_COUNT; i += 1) {
    out[i] = clampEqDb(source[i] as number);
  }
  return Object.freeze(out) as unknown as EqBandGains;
}

/**
 * Computes the negative preamp attenuation (in dB) needed so the highest positive
 * EQ band boost stays at or below 0 dBFS, preventing digital clipping.
 *
 * Formula:
 *   peakDb   = max(0, ...clampEqDb(band))
 *   marginDb = clamp(safetyMarginDb, 0, EQ_MAX_DB)
 *   preampDb = peakDb > 0 || marginDb > 0 ? clamp(-(peakDb + marginDb), EQ_MIN_DB, 0) : 0
 */
export function computePreampHeadroomDb(
  bandsDb: readonly number[],
  safetyMarginDb: number = 0,
): number {
  const clampedBands = clampEqBands(bandsDb);
  let peakDb = 0;
  for (let i = 0; i < EQ_BAND_COUNT; i += 1) {
    if (clampedBands[i] > peakDb) {
      peakDb = clampedBands[i];
    }
  }
  const margin =
    typeof safetyMarginDb === "number" && Number.isFinite(safetyMarginDb)
      ? Math.max(0, Math.min(EQ_MAX_DB, safetyMarginDb))
      : 0;
  if (peakDb <= 0 && margin <= 0) return 0;
  const rawPreamp = -(peakDb + margin);
  const clamped = Math.max(EQ_MIN_DB, Math.min(0, rawPreamp));
  return roundTo2(clamped);
}

/**
 * Returns the maximum resulting band gain after applying preamp attenuation.
 */
export function getEffectivePeakDb(bandsDb: readonly number[], preampDb: number): number {
  const clampedBands = clampEqBands(bandsDb);
  const safePreamp =
    typeof preampDb === "number" && Number.isFinite(preampDb)
      ? Math.max(EQ_MIN_DB, Math.min(EQ_MAX_DB, preampDb))
      : 0;
  let peak = -Infinity;
  for (let i = 0; i < EQ_BAND_COUNT; i += 1) {
    if (clampedBands[i] > peak) {
      peak = clampedBands[i];
    }
  }
  return roundTo2(peak + safePreamp);
}

function makeBuiltinPreset(
  id: EqCanonicalPresetId,
  name: string,
  description: string,
  bands: readonly number[],
): EqPreset {
  const bandsDb = clampEqBands(bands);
  const preampDb = computePreampHeadroomDb(bandsDb);
  return Object.freeze({
    id,
    name,
    description,
    bandsDb,
    preampDb,
    builtin: true,
  });
}

export const CANONICAL_EQ_PRESETS: readonly EqPreset[] = Object.freeze([
  makeBuiltinPreset(
    "flat",
    "Flat",
    "Neutral studio response with no tonal coloration.",
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  ),
  makeBuiltinPreset(
    "bass_boost",
    "Bass Boost",
    "Added sub-bass weight and low-end punch.",
    [6, 5, 4, 2, 0, 0, 0, 0, 0, 0],
  ),
  makeBuiltinPreset(
    "vocal",
    "Vocal",
    "Forward midrange presence for clear lead vocals.",
    [-2, -1, 0, 2, 4, 4, 3, 1, 0, -1],
  ),
  makeBuiltinPreset(
    "acoustic",
    "Acoustic",
    "Warm body with crisp string and room detail.",
    [4, 3, 1, 1, 2, 2, 3, 3, 2, 1],
  ),
  makeBuiltinPreset(
    "electronic",
    "Electronic",
    "Deep sub energy and airy high-frequency sparkle.",
    [5, 4, 1, 0, -2, 2, 1, 4, 5, 5],
  ),
  makeBuiltinPreset(
    "late_night",
    "Late Night",
    "Tamed lows and softer highs for low-volume listening.",
    [-5, -4, -2, 0, 1, 2, 1, -1, -3, -4],
  ),
  makeBuiltinPreset(
    "podcast",
    "Podcast",
    "Rumble-cut low end with boosted speech intelligibility.",
    [-6, -4, -2, 1, 4, 5, 4, 2, -1, -3],
  ),
  makeBuiltinPreset(
    "treble_sparkle",
    "Treble Sparkle",
    "Lifted upper harmonics for extra air and clarity.",
    [0, 0, 0, 0, 0, 1, 2, 4, 5, 6],
  ),
]);

const CANONICAL_PRESET_MAP: ReadonlyMap<EqCanonicalPresetId, EqPreset> = new Map(
  CANONICAL_EQ_PRESETS.map((preset) => [preset.id as EqCanonicalPresetId, preset]),
);

export function getCanonicalEqPreset(id: EqCanonicalPresetId): EqPreset {
  const preset = CANONICAL_PRESET_MAP.get(id);
  if (!preset) {
    throw new Error(`Unknown canonical EQ preset: ${String(id)}`);
  }
  return preset;
}

export function findMatchingCanonicalPreset(
  bandsDb: readonly number[],
  toleranceDb: number = 0.01,
): EqPreset | null {
  if (!Array.isArray(bandsDb) || bandsDb.length !== EQ_BAND_COUNT) return null;
  for (let i = 0; i < EQ_BAND_COUNT; i += 1) {
    const value = bandsDb[i];
    if (typeof value !== "number" || !Number.isFinite(value)) return null;
  }
  const eps = typeof toleranceDb === "number" && Number.isFinite(toleranceDb) && toleranceDb >= 0
    ? toleranceDb
    : 0.01;
  const clamped = clampEqBands(bandsDb);
  for (const preset of CANONICAL_EQ_PRESETS) {
    let matches = true;
    for (let i = 0; i < EQ_BAND_COUNT; i += 1) {
      if (Math.abs(clamped[i] - preset.bandsDb[i]) > eps) {
        matches = false;
        break;
      }
    }
    if (matches) return preset;
  }
  return null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function validateTextField(
  raw: unknown,
  fieldName: string,
  maxLength: number,
  required: boolean,
): EqValidationResult<string> {
  if (raw === undefined && !required) {
    return { ok: true, value: "" };
  }
  if (typeof raw !== "string") {
    return { ok: false, error: `${fieldName} must be a string` };
  }
  const trimmed = raw.trim();
  if (required && trimmed.length === 0) {
    return { ok: false, error: `${fieldName} must not be empty` };
  }
  if (trimmed.length > maxLength) {
    return { ok: false, error: `${fieldName} exceeds maximum length of ${maxLength}` };
  }
  if (CONTROL_CHAR_RE.test(trimmed)) {
    return { ok: false, error: `${fieldName} must not contain control characters` };
  }
  return { ok: true, value: trimmed };
}

function validateBandsField(
  raw: unknown,
  strictRange: boolean,
): EqValidationResult<EqBandGains> {
  if (!Array.isArray(raw)) {
    return { ok: false, error: "bandsDb must be an array" };
  }
  if (raw.length !== EQ_BAND_COUNT) {
    return { ok: false, error: `bandsDb must contain exactly ${EQ_BAND_COUNT} bands` };
  }
  const out = new Array<number>(EQ_BAND_COUNT);
  for (let i = 0; i < EQ_BAND_COUNT; i += 1) {
    const val = raw[i];
    if (typeof val !== "number" || !Number.isFinite(val)) {
      return { ok: false, error: `bandsDb[${i}] must be a finite number` };
    }
    if (strictRange && (val < EQ_MIN_DB || val > EQ_MAX_DB)) {
      return {
        ok: false,
        error: `bandsDb[${i}] must be between ${EQ_MIN_DB} and ${EQ_MAX_DB} dB`,
      };
    }
    out[i] = clampEqDb(val);
  }
  return { ok: true, value: Object.freeze(out) as unknown as EqBandGains };
}

function validatePreampField(
  raw: unknown,
  bandsDb: EqBandGains,
  strictRange: boolean,
): EqValidationResult<number> {
  if (raw === undefined) {
    return { ok: true, value: computePreampHeadroomDb(bandsDb) };
  }
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    return { ok: false, error: "preampDb must be a finite number" };
  }
  if (strictRange && (raw < EQ_MIN_DB || raw > 0)) {
    return { ok: false, error: `preampDb must be between ${EQ_MIN_DB} and 0 dB` };
  }
  const clamped = Math.max(EQ_MIN_DB, Math.min(0, raw));
  return { ok: true, value: roundTo2(clamped) };
}

/**
 * Validates a parsed JSON envelope representing an exported EQ preset.
 */
export function validateEqPresetEnvelope(
  raw: unknown,
  options: EqImportOptions = {},
): EqValidationResult<EqPreset> {
  const strictRange = options.strictRange === true;

  if (!isPlainObject(raw)) {
    return { ok: false, error: "EQ preset envelope must be a JSON object" };
  }
  if (raw.format !== EQ_EXPORT_FORMAT) {
    return { ok: false, error: `Unsupported EQ preset format: expected "${EQ_EXPORT_FORMAT}"` };
  }
  if (raw.version !== EQ_EXPORT_VERSION) {
    return { ok: false, error: `Unsupported EQ preset version: expected ${EQ_EXPORT_VERSION}` };
  }
  if (!isPlainObject(raw.preset)) {
    return { ok: false, error: "preset must be an object" };
  }

  const p = raw.preset;
  const idRes = validateTextField(p.id, "preset.id", MAX_TEXT_ID_LENGTH, true);
  if (!idRes.ok) return idRes;

  const nameRes = validateTextField(p.name, "preset.name", MAX_TEXT_NAME_LENGTH, true);
  if (!nameRes.ok) return nameRes;

  const descRes = validateTextField(p.description, "preset.description", MAX_TEXT_DESC_LENGTH, false);
  if (!descRes.ok) return descRes;

  const bandsRes = validateBandsField(p.bandsDb, strictRange);
  if (!bandsRes.ok) return bandsRes;

  const preampRes = validatePreampField(p.preampDb, bandsRes.value, strictRange);
  if (!preampRes.ok) return preampRes;

  return {
    ok: true,
    value: Object.freeze({
      id: idRes.value,
      name: nameRes.value,
      description: descRes.value,
      bandsDb: bandsRes.value,
      preampDb: preampRes.value,
      builtin: false,
    }),
  };
}

/**
 * Exports an EQ preset as a versioned JSON envelope string.
 * Bands are clamped to [-12, +12] dB; preampDb defaults to the headroom formula.
 */
export function exportEqPresetToJson(preset: EqPresetInput, pretty: boolean = true): string {
  const idRes = validateTextField(preset?.id, "preset.id", MAX_TEXT_ID_LENGTH, true);
  if (!idRes.ok) throw new Error(idRes.error);

  const nameRes = validateTextField(preset?.name, "preset.name", MAX_TEXT_NAME_LENGTH, true);
  if (!nameRes.ok) throw new Error(nameRes.error);

  const descRes = validateTextField(preset?.description, "preset.description", MAX_TEXT_DESC_LENGTH, false);
  if (!descRes.ok) throw new Error(descRes.error);

  const bandsRes = validateBandsField(preset?.bandsDb, false);
  if (!bandsRes.ok) throw new Error(bandsRes.error);

  const preampRes = validatePreampField(preset?.preampDb, bandsRes.value, false);
  if (!preampRes.ok) throw new Error(preampRes.error);

  const envelope: EqPresetEnvelope = {
    format: EQ_EXPORT_FORMAT,
    version: EQ_EXPORT_VERSION,
    preset: {
      id: idRes.value,
      name: nameRes.value,
      description: descRes.value,
      bandsDb: bandsRes.value,
      preampDb: preampRes.value,
    },
  };

  return pretty ? JSON.stringify(envelope, null, 2) : JSON.stringify(envelope);
}

/**
 * Parses and validates an exported EQ preset JSON string.
 */
export function importEqPresetFromJson(
  json: string,
  options: EqImportOptions = {},
): EqValidationResult<EqPreset> {
  if (typeof json !== "string" || json.trim().length === 0) {
    return { ok: false, error: "JSON input must be a non-empty string" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return { ok: false, error: "Invalid JSON syntax" };
  }
  return validateEqPresetEnvelope(parsed, options);
}

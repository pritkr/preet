// Whole-word Devanagari transliteration and translation alignment helpers.
// Every operation is whole-line / whole-word only: lyrics are never sliced
// character-by-character (no lit_chars), keeping Indic shaping safe.

import type { LyricLine } from "../model/v1_contracts";

export type LyricsSecondaryMode = "off" | "transliterate" | "translate";

// Whole-line optional fields only (ZERO lit_chars; Indic/Devanagari shaping safe):
export interface EnrichedLyricLine extends LyricLine {
  readonly romanizedText?: string;
  readonly translatedText?: string;
}

export interface TimedTranslationEntry {
  readonly startMs: number;
  readonly text: string;
}

const DEVANAGARI_RANGE = /[\u0900-\u097F]/;

const VIRAMA = "\u094D";
const NUKTA = "\u093C";
const ANUSVARA = "\u0902";
const CHANDRABINDU = "\u0901";
const VISARGA = "\u0903";
const AVAGRAHA = "\u093D";
const DANDA = "\u0964";
const DOUBLE_DANDA = "\u0965";

const CONSONANTS: Record<string, string> = {
  क: "k", ख: "kh", ग: "g", घ: "gh", ङ: "ng",
  च: "ch", छ: "chh", ज: "j", झ: "jh", ञ: "ny",
  ट: "t", ठ: "th", ड: "d", ढ: "dh", ण: "n",
  त: "t", थ: "th", द: "d", ध: "dh", न: "n",
  प: "p", फ: "ph", ब: "b", भ: "bh", म: "m",
  य: "y", र: "r", ल: "l", व: "v", श: "sh",
  ष: "sh", स: "s", ह: "h",
};

const NUKTA_CONSONANTS: Record<string, string> = {
  क: "q", ख: "kh", ग: "gh", ज: "z", ड: "r", ढ: "rh", फ: "f", य: "y",
};

const PRECOMPOSED_NUKTA: Record<string, string> = {
  "क़": "q", "ख़": "kh", "ग़": "gh", "ज़": "z", "ड़": "r", "ढ़": "rh", "फ़": "f", "य़": "y",
};

const INDEPENDENT_VOWELS: Record<string, string> = {
  अ: "a", आ: "aa", इ: "i", ई: "ee", उ: "u", ऊ: "oo",
  ऋ: "ri", ॠ: "rii", ऌ: "li", ॡ: "lii",
  ऍ: "e", ऎ: "e", ए: "e", ऐ: "ai", ऑ: "o", ऒ: "o", ओ: "o", औ: "au",
};

const MATRAS: Record<string, string> = {
  "\u093E": "aa", "\u093F": "i", "\u0940": "ee", "\u0941": "u", "\u0942": "oo",
  "\u0943": "ri", "\u0944": "rii", "\u0945": "e", "\u0946": "e", "\u0947": "e",
  "\u0948": "ai", "\u0949": "o", "\u094A": "o", "\u094B": "o", "\u094C": "au",
};

// Consonants after which anusvara nasalizes as "m" (labials).
const LABIAL_CODES = new Set([0x092A, 0x092B, 0x092C, 0x092D, 0x092E, 0x095E]);

function lookup(map: Record<string, string>, key: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined;
}

function isConsonantChar(ch: string): boolean {
  return lookup(CONSONANTS, ch) !== undefined || lookup(PRECOMPOSED_NUKTA, ch) !== undefined;
}

function isPhoneticDevanagari(ch: string): boolean {
  return (
    isConsonantChar(ch) ||
    lookup(INDEPENDENT_VOWELS, ch) !== undefined ||
    lookup(MATRAS, ch) !== undefined ||
    ch === ANUSVARA ||
    ch === CHANDRABINDU ||
    ch === VISARGA ||
    ch === VIRAMA
  );
}

function hasFollowingPhonetic(word: string, from: number): boolean {
  for (let i = from; i < word.length; i += 1) {
    if (isPhoneticDevanagari(word.charAt(i))) return true;
  }
  return false;
}

function syllableUnitCount(word: string): number {
  let count = 0;
  for (let i = 0; i < word.length; i += 1) {
    const ch = word.charAt(i);
    if (isConsonantChar(ch) || lookup(INDEPENDENT_VOWELS, ch) !== undefined) count += 1;
  }
  return count;
}

/** True iff the text contains any character in the Devanagari block (U+0900–U+097F). */
export function containsDevanagari(text: string | null | undefined): boolean {
  return typeof text === "string" && DEVANAGARI_RANGE.test(text);
}

/**
 * Deterministic, zero-dependency Devanagari -> readable Latin romanization for
 * one whole word. Non-Devanagari input is returned untouched.
 */
export function transliterateDevanagariWord(word: string): string {
  if (typeof word !== "string" || !containsDevanagari(word)) return word;
  if (word.length === 0) return "";

  const unitCount = syllableUnitCount(word);
  let out = "";
  let i = 0;

  while (i < word.length) {
    const ch = word.charAt(i);

    // ---- Consonants (including precomposed and combining nukta forms) ----
    const preBase = lookup(PRECOMPOSED_NUKTA, ch);
    const consBase = lookup(CONSONANTS, ch);
    let base: string | undefined;
    let consumed = 0;
    if (preBase !== undefined) {
      base = preBase;
      consumed = 1;
    } else if (consBase !== undefined) {
      if (word.charAt(i + 1) === NUKTA) {
        base = lookup(NUKTA_CONSONANTS, ch) ?? consBase;
        consumed = 2;
      } else {
        base = consBase;
        consumed = 1;
      }
    }

    if (base !== undefined) {
      i += consumed;
      const after = word.charAt(i);
      if (after === VIRAMA) {
        out += base;
        i += 1;
      } else {
        const matra = lookup(MATRAS, after);
        if (matra !== undefined) {
          out += base + matra;
          i += 1;
        } else if (!hasFollowingPhonetic(word, i) && unitCount >= 2) {
          // Word-final schwa deletion for polysyllabic / multi-consonant words.
          out += base;
        } else {
          out += base + "a";
        }
      }
      continue;
    }

    // ---- Independent vowels ----
    const vowel = lookup(INDEPENDENT_VOWELS, ch);
    if (vowel !== undefined) {
      out += vowel;
      i += 1;
      continue;
    }

    // ---- Stray matras (no preceding consonant) ----
    const strayMatra = lookup(MATRAS, ch);
    if (strayMatra !== undefined) {
      out += strayMatra;
      i += 1;
      continue;
    }

    // ---- Signs, punctuation, digits ----
    switch (ch) {
      case ANUSVARA: {
        const nextCode = word.charCodeAt(i + 1);
        out += LABIAL_CODES.has(nextCode) ? "m" : "n";
        i += 1;
        break;
      }
      case CHANDRABINDU:
        out += "n";
        i += 1;
        break;
      case VISARGA:
        out += "h";
        i += 1;
        break;
      case AVAGRAHA:
        out += "'";
        i += 1;
        break;
      case DANDA:
        out += ".";
        i += 1;
        break;
      case DOUBLE_DANDA:
        out += "..";
        i += 1;
        break;
      case NUKTA:
      case VIRAMA:
        i += 1;
        break;
      default: {
        const code = ch.charCodeAt(0);
        if (code >= 0x0966 && code <= 0x096f) {
          out += String.fromCharCode(48 + (code - 0x0966));
        } else {
          out += ch;
        }
        i += 1;
        break;
      }
    }
  }

  return out;
}

/**
 * Splits on whitespace only, transliterates each whole word, and joins with a
 * single space. Non-string or blank input returns "".
 */
export function transliterateDevanagariLine(text: string | null | undefined): string {
  if (typeof text !== "string") return "";
  const trimmed = text.trim();
  if (trimmed.length === 0) return "";
  return trimmed
    .split(/\s+/)
    .map((word) => transliterateDevanagariWord(word))
    .join(" ");
}

/**
 * Matches each line's startMs to the closest valid translation within
 * toleranceMs (default 1500ms). Malformed entries are ignored safely.
 */
export function alignTranslationsByTimestamp(
  lines: readonly LyricLine[] | null | undefined,
  translations: readonly TimedTranslationEntry[] | null | undefined,
  toleranceMs = 1500
): readonly (string | undefined)[] {
  if (!Array.isArray(lines)) return [];
  const tolerance =
    typeof toleranceMs === "number" && Number.isFinite(toleranceMs) && toleranceMs >= 0
      ? toleranceMs
      : 1500;

  const validTranslations: TimedTranslationEntry[] = [];
  if (Array.isArray(translations)) {
    for (const raw of translations) {
      if (raw === null || typeof raw !== "object") continue;
      const candidate = raw as { startMs?: unknown; text?: unknown };
      if (typeof candidate.startMs !== "number" || !Number.isFinite(candidate.startMs)) continue;
      if (typeof candidate.text !== "string") continue;
      validTranslations.push({ startMs: candidate.startMs, text: candidate.text });
    }
  }

  const aligned: (string | undefined)[] = [];
  for (const line of lines) {
    const start = line && typeof line === "object" ? line.startMs : undefined;
    if (typeof start !== "number" || !Number.isFinite(start)) {
      aligned.push(undefined);
      continue;
    }
    let best: TimedTranslationEntry | undefined;
    let bestDiff = Number.POSITIVE_INFINITY;
    for (const entry of validTranslations) {
      const diff = Math.abs(entry.startMs - start);
      if (diff <= tolerance && diff < bestDiff) {
        best = entry;
        bestDiff = diff;
      }
    }
    aligned.push(best ? best.text : undefined);
  }
  return aligned;
}

/**
 * Enriches lyric lines with whole-line romanization/translation fields while
 * preserving startMs, endMs, and the whole-word words array verbatim.
 */
export function enrichLyricLines(
  lines: readonly LyricLine[] | null | undefined,
  translatedLines?: readonly (string | null | undefined)[] | null
): readonly EnrichedLyricLine[] {
  if (!Array.isArray(lines)) return [];
  const enrichedLines: EnrichedLyricLine[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line || typeof line !== "object") continue;
    const words: string[] = [];
    if (Array.isArray(line.words)) {
      for (const word of line.words) {
        if (typeof word === "string") words.push(word);
      }
    }
    const joined = words.join(" ");

    const romanizedText = containsDevanagari(joined)
      ? transliterateDevanagariLine(joined)
      : "";
    const rawTranslated = Array.isArray(translatedLines) ? translatedLines[index] : undefined;
    const translatedText = typeof rawTranslated === "string" ? rawTranslated.trim() : "";

    const enriched: EnrichedLyricLine = {
      startMs: line.startMs,
      endMs: line.endMs,
      words,
      ...(romanizedText.length > 0 ? { romanizedText } : {}),
      ...(translatedText.length > 0 ? { translatedText } : {}),
    };
    enrichedLines.push(enriched);
  }

  return enrichedLines;
}

/**
 * Returns the secondary whole-line text for the given mode, or null when the
 * mode is off, the line is missing, or no target text exists.
 */
export function getSecondaryLineText(
  line: EnrichedLyricLine | null | undefined,
  mode: LyricsSecondaryMode
): string | null {
  if (mode === "off" || !line || typeof line !== "object") return null;

  if (mode === "transliterate") {
    if (typeof line.romanizedText === "string" && line.romanizedText.trim().length > 0) {
      return line.romanizedText;
    }
    const words: string[] = [];
    if (Array.isArray(line.words)) {
      for (const word of line.words) {
        if (typeof word === "string") words.push(word);
      }
    }
    const joined = words.join(" ");
    if (!containsDevanagari(joined)) return null;
    const computed = transliterateDevanagariLine(joined);
    if (computed.length === 0 || computed === joined) return null;
    return computed;
  }

  if (mode === "translate") {
    if (typeof line.translatedText === "string" && line.translatedText.trim().length > 0) {
      return line.translatedText;
    }
    return null;
  }

  return null;
}

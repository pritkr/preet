import type { LyricLine, LyricsResult } from "../../model/v1_contracts";
import { clampSyncOffsetMs, lineText } from "./player_helpers";

export type LyricScriptMode = "original" | "romanized";
export type LyricsExportFormat = "lrc" | "txt";

export interface LyricsExportMeta {
  readonly title?: string;
  readonly artist?: string;
  readonly album?: string;
  readonly offsetMs?: number;
}

export interface ClipboardLike {
  readonly writeText?: (text: string) => Promise<unknown>;
}

const ZERO_TIMESTAMP = "[00:00.00]";
const FILENAME_MAX_CODE_POINTS = 64;

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/**
 * Formats a millisecond offset as an LRC timestamp `[mm:ss.cc]`.
 * Non-finite or non-positive values render as `[00:00.00]`. Rounding to the
 * nearest centisecond happens before splitting so carries are exact
 * (e.g. 59999 -> "[01:00.00]").
 */
export function formatLrcTimestamp(ms: number): string {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) {
    return ZERO_TIMESTAMP;
  }
  const totalCentis = Math.round(ms / 10);
  const centis = totalCentis % 100;
  const totalSeconds = (totalCentis - centis) / 100;
  const seconds = totalSeconds % 60;
  const minutes = (totalSeconds - seconds) / 60;
  return `[${String(minutes).padStart(2, "0")}:${pad2(seconds)}.${pad2(centis)}]`;
}

/** Strips control chars and LRC tag brackets, collapsing whitespace. */
function sanitizeLrcTag(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .replace(/[\[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Sanitizes single-line metadata (title/artist) for TXT headers and filenames. */
function sanitizeSingleLineMeta(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function nonEmptyLineText(line: LyricLine | null | undefined): string {
  const text = lineText(line).trim();
  return text.length > 0 ? text : "";
}

function safeLineStartMs(line: LyricLine | null | undefined): number {
  if (!line) return 0;
  const startMs = line.startMs;
  return typeof startMs === "number" ? startMs : 0;
}

/**
 * Exports lyrics as LRC text with optional `[ti:] [ar:] [al:] [offset:]` tags.
 * Returns "" when there are no lyrics or no non-empty lines.
 */
export function exportLyricsAsLrc(
  lyrics: LyricsResult | null | undefined,
  meta?: LyricsExportMeta,
): string {
  if (!lyrics) return "";
  const lines = Array.isArray(lyrics.lines) ? lyrics.lines : [];
  const body: string[] = [];
  for (const line of lines) {
    if (!line) continue;
    const text = nonEmptyLineText(line);
    if (text.length === 0) continue;
    body.push(`${formatLrcTimestamp(safeLineStartMs(line))} ${text}`);
  }
  if (body.length === 0) return "";

  const headers: string[] = [];
  const title = sanitizeLrcTag(meta?.title);
  const artist = sanitizeLrcTag(meta?.artist);
  const album = sanitizeLrcTag(meta?.album);
  if (title.length > 0) headers.push(`[ti:${title}]`);
  if (artist.length > 0) headers.push(`[ar:${artist}]`);
  if (album.length > 0) headers.push(`[al:${album}]`);

  const rawOffset = meta?.offsetMs;
  if (typeof rawOffset === "number" && Number.isFinite(rawOffset)) {
    const offset = clampSyncOffsetMs(rawOffset);
    if (offset !== 0) {
      headers.push(`[offset:${offset}]`);
    }
  }

  return [...headers, ...body].join("\n");
}

/**
 * Exports lyrics as plain text, optionally prefixed by a sanitized
 * "Title — Artist" header block.
 */
export function exportLyricsAsTxt(
  lyrics: LyricsResult | null | undefined,
  meta?: LyricsExportMeta,
): string {
  if (!lyrics) return "";
  const lines = Array.isArray(lyrics.lines) ? lyrics.lines : [];
  const body: string[] = [];
  for (const line of lines) {
    if (!line) continue;
    const text = nonEmptyLineText(line);
    if (text.length > 0) body.push(text);
  }
  if (body.length === 0) return "";

  const title = sanitizeSingleLineMeta(meta?.title);
  const artist = sanitizeSingleLineMeta(meta?.artist);
  let header = "";
  if (title.length > 0 && artist.length > 0) {
    header = `${title} — ${artist}`;
  } else if (title.length > 0) {
    header = title;
  } else if (artist.length > 0) {
    header = artist;
  }

  const text = body.join("\n");
  return header.length > 0 ? `${header}\n\n${text}` : text;
}

/**
 * Builds a safe export filename: reserved/path characters removed, whitespace
 * collapsed to "-", truncated to 64 code points, and given a .lrc/.txt suffix.
 */
export function buildExportFilename(
  meta: LyricsExportMeta | undefined,
  format: LyricsExportFormat,
): string {
  const title = sanitizeSingleLineMeta(meta?.title);
  const artist = sanitizeSingleLineMeta(meta?.artist);
  const raw =
    title.length > 0
      ? artist.length > 0
        ? `${title} - ${artist}`
        : title
      : "lyrics";

  const cleaned = raw
    .replace(/[\/\\<>:"|?*]/g, " ")
    .replace(/[\s-]+/g, "-")
    .replace(/^[.\s-]+|[.\s-]+$/g, "");

  const codePoints = Array.from(cleaned);
  const truncated =
    codePoints.length > FILENAME_MAX_CODE_POINTS
      ? codePoints.slice(0, FILENAME_MAX_CODE_POINTS).join("")
      : cleaned;
  const base = truncated.replace(/^[.\s-]+|[.\s-]+$/g, "");
  return `${base.length > 0 ? base : "lyrics"}.${format}`;
}

/**
 * Copies text to the clipboard. Returns false for empty/non-string text, a
 * missing clipboard, or a rejected writeText promise. When `clipboard` is
 * supplied it is the only target used (passing null disables the fallback).
 */
export async function copyLyricsToClipboard(
  text: string,
  clipboard?: ClipboardLike | null,
): Promise<boolean> {
  if (typeof text !== "string" || text.length === 0) return false;

  let target: ClipboardLike | null;
  if (arguments.length >= 2) {
    target = clipboard ?? null;
  } else {
    const nav = (
      globalThis as { navigator?: { clipboard?: ClipboardLike | null } }
    ).navigator;
    target = nav?.clipboard ?? null;
  }
  if (!target) return false;

  const writer = target.writeText;
  if (typeof writer !== "function") return false;
  try {
    await writer.call(target, text);
    return true;
  } catch {
    return false;
  }
}

/** True when the string contains at least one Devanagari code point. */
export function detectDevanagari(text: string): boolean {
  if (typeof text !== "string" || text.length === 0) return false;
  return /[\u0900-\u097F]/.test(text);
}

/** True when any word in any lyric line contains Devanagari. */
export function lyricsContainDevanagari(
  lyrics: LyricsResult | null | undefined,
): boolean {
  if (!lyrics || !Array.isArray(lyrics.lines)) return false;
  for (const line of lyrics.lines) {
    if (!line || !Array.isArray(line.words)) continue;
    for (const word of line.words) {
      if (typeof word === "string" && detectDevanagari(word)) return true;
    }
  }
  return false;
}

const INDEPENDENT_VOWELS: ReadonlyMap<string, string> = new Map([
  ["अ", "a"],
  ["आ", "aa"],
  ["इ", "i"],
  ["ई", "ee"],
  ["उ", "u"],
  ["ऊ", "oo"],
  ["ऋ", "ri"],
  ["ॠ", "ree"],
  ["ऌ", "li"],
  ["ऍ", "e"],
  ["ऎ", "e"],
  ["ए", "e"],
  ["ऐ", "ai"],
  ["ऑ", "o"],
  ["ऒ", "o"],
  ["ओ", "o"],
  ["औ", "au"],
]);

const CONSONANTS: ReadonlyMap<string, string> = new Map([
  ["क", "k"],
  ["ख", "kh"],
  ["ग", "g"],
  ["घ", "gh"],
  ["ङ", "ng"],
  ["च", "ch"],
  ["छ", "chh"],
  ["ज", "j"],
  ["झ", "jh"],
  ["ञ", "ny"],
  ["ट", "t"],
  ["ठ", "th"],
  ["ड", "d"],
  ["ढ", "dh"],
  ["ण", "n"],
  ["त", "t"],
  ["थ", "th"],
  ["द", "d"],
  ["ध", "dh"],
  ["न", "n"],
  ["ऩ", "n"],
  ["प", "p"],
  ["फ", "ph"],
  ["ब", "b"],
  ["भ", "bh"],
  ["म", "m"],
  ["य", "y"],
  ["र", "r"],
  ["ऱ", "r"],
  ["ल", "l"],
  ["ळ", "l"],
  ["ऴ", "zh"],
  ["व", "v"],
  ["श", "sh"],
  ["ष", "sh"],
  ["स", "s"],
  ["ह", "h"],
  ["क़", "q"],
  ["ख़", "kh"],
  ["ग़", "gh"],
  ["ज़", "z"],
  ["ड़", "r"],
  ["ढ़", "rh"],
  ["फ़", "f"],
  ["य़", "y"],
]);

const NUKTA_CONSONANTS: ReadonlyMap<string, string> = new Map([
  ["क", "q"],
  ["ख", "kh"],
  ["ग", "gh"],
  ["ज", "z"],
  ["ड", "r"],
  ["ढ", "rh"],
  ["फ", "f"],
  ["य", "y"],
]);

const MATRAS: ReadonlyMap<string, string> = new Map([
  ["ा", "aa"],
  ["ि", "i"],
  ["ी", "ee"],
  ["ु", "u"],
  ["ू", "oo"],
  ["ृ", "ri"],
  ["ॄ", "ree"],
  ["ॅ", "e"],
  ["ॆ", "e"],
  ["े", "e"],
  ["ै", "ai"],
  ["ॉ", "o"],
  ["ॊ", "o"],
  ["ो", "o"],
  ["ौ", "au"],
]);

const LABIALS: ReadonlySet<string> = new Set(["प", "फ", "ब", "भ", "म", "फ़"]);

const NUKTA = "\u093C";
const VIRAMA = "\u094D";
const ANUSVARA = "\u0902";
const CHANDRABINDU = "\u0901";
const VISARGA = "\u0903";
const AVAGRAHA = "\u093D";
const DANDA = "\u0964";
const DOUBLE_DANDA = "\u0965";

/** Counts Devanagari consonants, treating consonant + combining nukta as one. */
function countConsonants(chars: readonly string[]): number {
  let count = 0;
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i];
    if (ch === undefined) continue;
    if (ch === NUKTA) continue;
    if (CONSONANTS.has(ch)) {
      count += 1;
      if (chars[i + 1] === NUKTA) i += 1;
    }
  }
  return count;
}

function isDevanagariContinuation(ch: string | undefined): boolean {
  if (ch === undefined) return false;
  return (
    CONSONANTS.has(ch) ||
    INDEPENDENT_VOWELS.has(ch) ||
    ch === ANUSVARA ||
    ch === CHANDRABINDU ||
    ch === VISARGA
  );
}

function shouldEmitInherentA(
  next: string | undefined,
  consonantCount: number,
): boolean {
  if (next === VIRAMA) return false;
  if (next !== undefined && MATRAS.has(next)) return false;
  if (isDevanagariContinuation(next)) return true;
  return consonantCount === 1;
}

/**
 * Whole-word Devanagari -> Latin transliteration. Non-Devanagari strings are
 * returned untouched (same string reference). Uses code-point iteration only.
 */
export function transliterateDevanagariWord(word: string): string {
  if (typeof word !== "string") return word;
  if (!detectDevanagari(word)) return word;

  const chars = Array.from(word);
  const consonantCount = countConsonants(chars);
  let out = "";

  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i];
    if (ch === undefined) continue;

    const consonant = CONSONANTS.get(ch);
    if (consonant !== undefined) {
      let symbol = consonant;
      let last = i;
      if (chars[last + 1] === NUKTA) {
        const nuktaed = NUKTA_CONSONANTS.get(ch);
        if (nuktaed !== undefined) symbol = nuktaed;
        last += 1;
      }
      out += symbol;
      const next = chars[last + 1];
      if (shouldEmitInherentA(next, consonantCount)) out += "a";
      i = last;
      continue;
    }

    if (ch === NUKTA) continue;

    const vowel = INDEPENDENT_VOWELS.get(ch);
    if (vowel !== undefined) {
      out += vowel;
      continue;
    }

    const matra = MATRAS.get(ch);
    if (matra !== undefined) {
      out += matra;
      continue;
    }

    if (ch === VIRAMA) continue;

    if (ch === ANUSVARA) {
      const next = chars[i + 1];
      out += next !== undefined && LABIALS.has(next) ? "m" : "n";
      continue;
    }
    if (ch === CHANDRABINDU) {
      out += "n";
      continue;
    }
    if (ch === VISARGA) {
      out += "h";
      continue;
    }
    if (ch === AVAGRAHA) {
      out += "'";
      continue;
    }
    if (ch === DANDA) {
      out += ".";
      continue;
    }
    if (ch === DOUBLE_DANDA) {
      out += "..";
      continue;
    }

    const code = ch.codePointAt(0);
    if (code !== undefined && code >= 0x0966 && code <= 0x096f) {
      out += String(code - 0x0966);
      continue;
    }

    out += ch;
  }

  return out;
}

/**
 * Maps lyric words for the requested script mode while preserving one output
 * entry per input word (whole-word shaping safety, never char-level).
 */
export function transformLyricLineWords(
  words: readonly string[],
  mode: LyricScriptMode,
): readonly string[] {
  if (!Array.isArray(words) || words.length === 0) return [];
  if (mode !== "romanized") {
    let allStrings = true;
    const filtered: string[] = [];
    for (const word of words) {
      if (typeof word === "string") filtered.push(word);
      else allStrings = false;
    }
    return allStrings ? words : filtered;
  }
  const romanized: string[] = [];
  for (const word of words) {
    if (typeof word === "string") {
      romanized.push(transliterateDevanagariWord(word));
    }
  }
  return romanized;
}

/** Joins a lyric line's words for display in the selected script mode. */
export function formatLyricDisplayLine(
  line: LyricLine | null | undefined,
  mode: LyricScriptMode,
): string {
  const words = transformLyricLineWords(line?.words ?? [], mode);
  const parts: string[] = [];
  for (const word of words) {
    if (typeof word !== "string") continue;
    const trimmed = word.trim();
    if (trimmed.length > 0) parts.push(trimmed);
  }
  return parts.join(" ");
}

/** Toggles between original and romanized lyric script modes. */
export function nextLyricScriptMode(mode: LyricScriptMode): LyricScriptMode {
  return mode === "original" ? "romanized" : "original";
}

/** Label for the script toggle button (shows the target mode). */
export function formatScriptToggleLabel(mode: LyricScriptMode): string {
  return mode === "original" ? "Roman" : "Original";
}

/**
 * Applies a script mode to a full lyrics result. "original" returns the same
 * result reference; "romanized" returns a new result with mapped words.
 */
export function applyScriptModeToLyrics(
  lyrics: LyricsResult | null | undefined,
  mode: LyricScriptMode,
): LyricsResult | null {
  if (!lyrics) return null;
  if (mode === "original") return lyrics;

  const lines = Array.isArray(lyrics.lines) ? lyrics.lines : [];
  return {
    source: lyrics.source,
    synced: lyrics.synced,
    lines: lines.map((line) => ({
      startMs: typeof line?.startMs === "number" ? line.startMs : 0,
      endMs: typeof line?.endMs === "number" ? line.endMs : 0,
      words: transformLyricLineWords(line?.words ?? [], mode),
    })),
  };
}

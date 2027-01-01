// Multi-provider lyrics waterfall + bounded LRU cache + tolerant LRC/timedtext parsers.
// Pure standard fetch / Web APIs only (runs in Bun and NSH QuickJS).
// Whole-word Devanagari/Indic-safe cues only: zero character-level splitting.

import type { LyricLine, LyricsResult } from "../model/v1_contracts";
import type { FetchSyncedLyricsParams, LiveLyricLine } from "../ytmusic_live";
import { fetchSyncedLyrics } from "../ytmusic_live";

export type LyricsProviderId =
  | "local_lrc"
  | "lrclib_synced"
  | "ytm_timedtext"
  | "betterlyrics"
  | "plain";

export const LYRICS_WATERFALL_ORDER: readonly LyricsProviderId[] = Object.freeze([
  "local_lrc",
  "lrclib_synced",
  "ytm_timedtext",
  "betterlyrics",
  "plain",
] as const);

export const LYRICS_PROVIDER_TIMEOUT_MS = 4000;
export const LYRICS_CACHE_MAX_ENTRIES = 256;
export const LYRICS_CACHE_POSITIVE_TTL_MS = 6 * 60 * 60 * 1000;
export const LYRICS_CACHE_NEGATIVE_TTL_MS = 10 * 60 * 1000;
export const LYRICS_CACHE_DURATION_BUCKET_MS = 5000;

const MAX_TIMESTAMP_MS = Number.MAX_SAFE_INTEGER;
const DEFAULT_LAST_LINE_TAIL_MS = 4000;
const MAX_PROVIDER_TEXT_CHARS = 2_000_000;
const LRC_INLINE_TIMESTAMP_RE = /<\d{1,3}:\d{1,2}(?:\.\d+)?>/g;
const LRC_TIMESTAMP_TAG_RE = /^(\d{1,3}):([0-5]?\d)(?:[.:](\d{1,3}))?$/;
const LRC_OFFSET_TAG_RE = /(?:^|[\r\n])[ \t]*\[\s*offset\s*:\s*([+-]?\d+)\s*\][ \t]*(?=$|[\r\n])/i;
const MAX_OFFSET_MS = 3_600_000;
const LRCLIB_GET = "https://lrclib.net/api/get";
const BETTER_LYRICS_UNISON = "https://unison.betterlyrics.org/lyrics";
const YTM_PLAYER = "https://music.youtube.com/youtubei/v1/player";
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

export interface LyricsProviderPayload {
  readonly source?: unknown;
  readonly synced?: unknown;
  readonly lines?: unknown;
  readonly plainText?: unknown;
  readonly lrc?: unknown;
}

export type RawLyricsProviderResult =
  | LyricsProviderPayload
  | string
  | Uint8Array
  | ArrayBuffer
  | ArrayBufferView
  | null
  | undefined;

export interface LyricsProviderContext {
  readonly provider: LyricsProviderId;
  readonly timeoutMs: number;
  readonly signal: AbortSignal;
  readonly track?: unknown;
}

export type LyricsProviderFetch = (
  params: FetchSyncedLyricsParams,
  context: LyricsProviderContext
) => Promise<RawLyricsProviderResult> | RawLyricsProviderResult;

export interface LyricsWaterfallOutcome {
  readonly result: LyricsResult;
  readonly provider: LyricsProviderId | "none";
  readonly cached: boolean;
}

export function createEmptyLyricsResult(): LyricsResult {
  return { source: "none", synced: false, lines: [] };
}

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonRecord)
    : undefined;
}

function asNonEmptyString(value: unknown): string {
  return typeof value === "string" && value.trim().length > 0 ? value : "";
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function clampLyricTimestampMs(value: unknown): number {
  const numeric = toFiniteNumber(value);
  if (numeric === null || numeric <= 0) return 0;
  const rounded = Math.round(numeric);
  return rounded > MAX_TIMESTAMP_MS ? MAX_TIMESTAMP_MS : rounded;
}

/** Splits text on whitespace only, preserving Devanagari/Indic conjuncts and matras. */
function splitWholeWords(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  return trimmed.split(/\s+/).filter(Boolean);
}

export function normalizePlainLyricsLines(text: string | null | undefined): LyricLine[] {
  if (typeof text !== "string" || text.length === 0) return [];
  const lines: LyricLine[] = [];
  for (const rawLine of text.split(/\r\n|\r|\n/)) {
    const words = splitWholeWords(rawLine);
    if (words.length === 0) continue;
    lines.push({ startMs: 0, endMs: 0, words });
  }
  return lines;
}

export function normalizeLyricSource(rawSource: unknown): LyricsResult["source"] {
  if (typeof rawSource !== "string") return "none";
  const normalized = rawSource.trim().toLowerCase().replace(/[-_\s]/g, "");
  if (
    normalized === "ytmusic" ||
    normalized === "ytm" ||
    normalized === "ytmtimedtext" ||
    normalized === "timedtext" ||
    normalized === "youtubetimedtext" ||
    normalized === "captions"
  ) {
    return "ytm";
  }
  if (
    normalized === "lrclib" ||
    normalized === "lrclibsynced" ||
    normalized === "betterlyrics" ||
    normalized === "betterlyricsunison" ||
    normalized === "local" ||
    normalized === "locallrc" ||
    normalized === "plain" ||
    normalized === "plainlyrics"
  ) {
    return "lrclib";
  }
  return "none";
}

function providerDefaultSource(provider: LyricsProviderId): string {
  switch (provider) {
    case "ytm_timedtext":
      return "ytm";
    case "local_lrc":
      return "local_lrc";
    case "lrclib_synced":
      return "lrclib";
    case "betterlyrics":
      return "betterlyrics";
    case "plain":
      return "lrclib";
  }
}

function extractLineWords(rawLine: JsonRecord): string[] {
  const words: string[] = [];
  if (Array.isArray(rawLine.words)) {
    for (const word of rawLine.words) {
      if (typeof word === "string") {
        if (word.trim().length > 0) words.push(word);
        continue;
      }
      const wordRec = asRecord(word);
      if (!wordRec) continue;
      const candidate =
        asNonEmptyString(wordRec.word) ||
        asNonEmptyString(wordRec.text) ||
        asNonEmptyString(wordRec.utf8);
      if (candidate) words.push(...splitWholeWords(candidate));
    }
  }
  if (words.length > 0) return words;
  const text =
    typeof rawLine.text === "string"
      ? rawLine.text
      : typeof rawLine.utf8 === "string"
        ? rawLine.utf8
        : typeof rawLine.content === "string"
          ? rawLine.content
          : "";
  return splitWholeWords(text);
}

function normalizeLyricLines(rawLines: unknown): LyricLine[] {
  if (!Array.isArray(rawLines)) return [];
  const lines: LyricLine[] = [];
  for (const rawLine of rawLines) {
    const rec = asRecord(rawLine);
    if (!rec) continue;
    const words = extractLineWords(rec);
    if (words.length === 0) continue;
    const startRaw = rec.startMs ?? rec.start_ms ?? rec.tStartMs;
    const endRaw = rec.endMs ?? rec.end_ms ?? rec.tEndMs;
    const startMs = clampLyricTimestampMs(startRaw);
    const endMsRaw = clampLyricTimestampMs(endRaw);
    lines.push({
      startMs,
      endMs: endMsRaw < startMs ? startMs : endMsRaw,
      words,
    });
  }
  return lines;
}

export function normalizeProviderPayload(
  raw: unknown,
  fallbackSource?: LyricsProviderId | string
): LyricsResult | null {
  const record = asRecord(raw);
  if (!record) return null;
  const rawSource = record.source === undefined || record.source === null ? fallbackSource : record.source;
  const source = normalizeLyricSource(rawSource);
  if (source === "none") return null;

  const lines = normalizeLyricLines(record.lines);
  if (lines.length > 0) {
    return { source, synced: record.synced === true, lines };
  }
  if (typeof record.plainText === "string") {
    const plainLines = normalizePlainLyricsLines(record.plainText);
    if (plainLines.length > 0) {
      return { source, synced: false, lines: plainLines };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Tolerant byte decoding + local .lrc sidecar parser
// ---------------------------------------------------------------------------

interface TextDecoderLike {
  decode(input?: Uint8Array): string;
}
type TextDecoderCtor = new (label?: string, options?: { fatal?: boolean }) => TextDecoderLike;

function isByteInput(input: unknown): input is Uint8Array | ArrayBuffer | ArrayBufferView {
  if (input instanceof Uint8Array) return true;
  if (typeof ArrayBuffer !== "undefined" && input instanceof ArrayBuffer) return true;
  return typeof ArrayBuffer !== "undefined" && ArrayBuffer.isView(input);
}

function toUint8Array(input: Uint8Array | ArrayBuffer | ArrayBufferView): Uint8Array {
  if (input instanceof Uint8Array) return input;
  if (typeof ArrayBuffer !== "undefined" && input instanceof ArrayBuffer) {
    return new Uint8Array(input);
  }
  if (typeof ArrayBuffer !== "undefined" && ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  return new Uint8Array(0);
}

function decodeUtf8Fallback(bytes: Uint8Array): string {
  let out = "";
  let i = 0;
  while (i < bytes.length) {
    const b = bytes[i] ?? 0;
    if (b < 0x80) {
      out += String.fromCharCode(b);
      i += 1;
      continue;
    }
    let cp = 0;
    let needed = 0;
    if ((b & 0xe0) === 0xc0) {
      cp = b & 0x1f;
      needed = 1;
    } else if ((b & 0xf0) === 0xe0) {
      cp = b & 0x0f;
      needed = 2;
    } else if ((b & 0xf8) === 0xf0) {
      cp = b & 0x07;
      needed = 3;
    } else {
      out += "\uFFFD";
      i += 1;
      continue;
    }
    if (i + needed >= bytes.length) {
      out += "\uFFFD";
      i += 1;
      continue;
    }
    let valid = true;
    for (let k = 1; k <= needed; k += 1) {
      const cont = bytes[i + k] ?? 0;
      if ((cont & 0xc0) !== 0x80) {
        valid = false;
        break;
      }
      cp = (cp << 6) | (cont & 0x3f);
    }
    if (!valid || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
      out += "\uFFFD";
      i += 1;
      continue;
    }
    try {
      out += String.fromCodePoint(cp);
    } catch {
      out += "\uFFFD";
    }
    i += needed + 1;
  }
  return out;
}

export function decodeLyricsBytes(input: unknown): string {
  if (typeof input === "string") return input;
  if (!isByteInput(input)) return "";
  const bytes = toUint8Array(input);
  if (bytes.length === 0) return "";
  try {
    const ctor = (globalThis as unknown as { TextDecoder?: TextDecoderCtor }).TextDecoder;
    if (typeof ctor === "function") {
      const decoded = new ctor("utf-8", { fatal: false }).decode(bytes);
      if (typeof decoded === "string") return decoded;
    }
  } catch {
    // Fall through to tolerant manual UTF-8 decoding.
  }
  return decodeUtf8Fallback(bytes);
}

function cleanDecodedText(input: unknown): string {
  const decoded = decodeLyricsBytes(input);
  if (!decoded) return "";
  return decoded.replace(/^\uFEFF/, "").replace(/\u0000/g, "");
}

function parseLrcTimestampTag(tag: string): number | null {
  const match = LRC_TIMESTAMP_TAG_RE.exec(tag.trim());
  if (!match) return null;
  const minutes = Number(match[1]);
  const seconds = Number(match[2]);
  if (!Number.isFinite(minutes) || !Number.isFinite(seconds)) return null;
  const frac = match[3] ?? "";
  const ms = frac ? Number(frac.padEnd(3, "0").slice(0, 3)) : 0;
  if (!Number.isFinite(ms)) return null;
  const total = minutes * 60_000 + seconds * 1000 + ms;
  if (!Number.isFinite(total) || total < 0) return null;
  return Math.min(MAX_TIMESTAMP_MS, Math.round(total));
}

interface TimedEntry {
  readonly startMs: number;
  readonly endMs?: number;
  readonly words: readonly string[];
  readonly order: number;
}

function finalizeTimedEntries(entries: readonly TimedEntry[], fallbackDurationMs?: number): LyricLine[] {
  if (entries.length === 0) return [];
  const sorted = [...entries].sort((a, b) =>
    a.startMs !== b.startMs ? a.startMs - b.startMs : a.order - b.order
  );
  const validDuration =
    typeof fallbackDurationMs === "number" &&
    Number.isFinite(fallbackDurationMs) &&
    fallbackDurationMs > 0
      ? Math.min(MAX_TIMESTAMP_MS, Math.floor(fallbackDurationMs))
      : 0;

  const lines: LyricLine[] = [];
  for (let i = 0; i < sorted.length; i += 1) {
    const entry = sorted[i];
    if (!entry) continue;
    const startMs = entry.startMs;
    let endMs = 0;
    if (typeof entry.endMs === "number" && Number.isFinite(entry.endMs) && entry.endMs > startMs) {
      endMs = Math.min(MAX_TIMESTAMP_MS, Math.round(entry.endMs));
    } else {
      let nextStart: number | undefined;
      for (let j = i + 1; j < sorted.length; j += 1) {
        const candidate = sorted[j];
        if (candidate && candidate.startMs > startMs) {
          nextStart = candidate.startMs;
          break;
        }
      }
      if (nextStart !== undefined) {
        endMs = nextStart;
      } else if (validDuration > startMs) {
        endMs = validDuration;
      } else {
        endMs = Math.min(MAX_TIMESTAMP_MS, startMs + DEFAULT_LAST_LINE_TAIL_MS);
      }
    }
    lines.push({ startMs, endMs, words: [...entry.words] });
  }
  return lines;
}

/**
 * Tolerant local .lrc sidecar parser.
 * Supports [mm:ss.xx], [mm:ss.xxx], [mm:ss], multi-timestamp lines,
 * [offset:+/-ms] (positive moves lyrics earlier), enhanced inline timestamps,
 * UTF-8 BOM and malformed UTF-8 bytes without ever throwing.
 */
export function parseLrcSidecar(input: unknown, fallbackDurationMs?: number): LyricLine[] {
  let text = "";
  try {
    text = cleanDecodedText(input);
  } catch {
    return [];
  }
  if (!text) return [];

  let offsetMs = 0;
  const offsetMatch = LRC_OFFSET_TAG_RE.exec(text);
  if (offsetMatch) {
    const parsed = Number(offsetMatch[1]);
    if (Number.isFinite(parsed)) {
      offsetMs = Math.max(-MAX_OFFSET_MS, Math.min(MAX_OFFSET_MS, Math.trunc(parsed)));
    }
  }

  const entries: TimedEntry[] = [];
  let order = 0;
  for (const rawLine of text.split(/\r\n|\r|\n/)) {
    const rest = rawLine.trim();
    if (!rest) continue;
    const timestamps: number[] = [];
    let cursor = 0;
    while (cursor < rest.length && rest.charCodeAt(cursor) === 0x5b) {
      const close = rest.indexOf("]", cursor + 1);
      if (close < 0) break;
      const tag = rest.slice(cursor + 1, close);
      const parsed = parseLrcTimestampTag(tag);
      if (parsed !== null) timestamps.push(parsed);
      cursor = close + 1;
      while (cursor < rest.length && /\s/.test(rest.charAt(cursor))) cursor += 1;
    }
    if (timestamps.length === 0) continue;
    const lyricText = rest.slice(cursor).replace(LRC_INLINE_TIMESTAMP_RE, "").trim();
    const words = splitWholeWords(lyricText);
    if (words.length === 0) continue;
    for (const rawStart of timestamps) {
      const shifted = Math.max(0, rawStart - offsetMs);
      entries.push({ startMs: shifted, words, order: order++ });
    }
  }
  return finalizeTimedEntries(entries, fallbackDurationMs);
}

export const parseLocalLrc = parseLrcSidecar;

// ---------------------------------------------------------------------------
// YouTube Music / timedtext caption normalizer
// ---------------------------------------------------------------------------

function decodeXmlEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (whole, entity: string) => {
    const lower = entity.toLowerCase();
    if (lower === "amp") return "&";
    if (lower === "lt") return "<";
    if (lower === "gt") return ">";
    if (lower === "quot") return '"';
    if (lower === "apos") return "'";
    if (lower === "nbsp") return " ";
    if (lower.startsWith("#x")) {
      const code = Number.parseInt(lower.slice(2), 16);
      return Number.isFinite(code) ? safeCodePoint(code) : whole;
    }
    if (lower.startsWith("#")) {
      const code = Number.parseInt(lower.slice(1), 10);
      return Number.isFinite(code) ? safeCodePoint(code) : whole;
    }
    return whole;
  });
}

function isXmlChar(code: number): boolean {
  return (
    code === 0x9 ||
    code === 0xa ||
    code === 0xd ||
    (code >= 0x20 && code <= 0xd7ff) ||
    (code >= 0xe000 && code <= 0xfffd) ||
    (code >= 0x10000 && code <= 0x10ffff)
  );
}

function safeCodePoint(code: number): string {
  if (!Number.isFinite(code) || code < 0 || code > 0x10ffff || !isXmlChar(code)) {
    return "\uFFFD";
  }
  try {
    return String.fromCodePoint(code);
  } catch {
    return "\uFFFD";
  }
}

function readNumericField(record: JsonRecord, keys: readonly string[]): number | null {
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(record, key)) continue;
    const numeric = toFiniteNumber(record[key]);
    if (numeric !== null) return numeric;
  }
  return null;
}

function readCueStartMs(record: JsonRecord): number | null {
  const ms = readNumericField(record, ["startMs", "tStartMs", "startTimeMs", "offsetMs"]);
  if (ms !== null) return ms;
  const seconds = readNumericField(record, ["start", "startSec", "startSeconds", "begin", "t"]);
  if (seconds !== null) return seconds * 1000;
  return null;
}

function readCueEndMs(record: JsonRecord, startMs: number): number | null {
  const endMs = readNumericField(record, ["endMs", "endTimeMs", "tEndMs"]);
  if (endMs !== null) return endMs;
  const durationMs = readNumericField(record, ["durationMs", "dDurationMs", "durMs"]);
  if (durationMs !== null) return startMs + durationMs;
  const endSec = readNumericField(record, ["end", "endSec", "endSeconds"]);
  if (endSec !== null) return endSec * 1000;
  const durationSec = readNumericField(record, ["dur", "duration", "d"]);
  if (durationSec !== null) return startMs + durationSec * 1000;
  return null;
}

function readCueText(record: JsonRecord): string {
  const wordsRaw = record.words;
  if (Array.isArray(wordsRaw)) {
    const words: string[] = [];
    for (const item of wordsRaw) {
      if (typeof item === "string") {
        words.push(...splitWholeWords(item));
        continue;
      }
      const rec = asRecord(item);
      if (!rec) continue;
      const candidate =
        asNonEmptyString(rec.word) ||
        asNonEmptyString(rec.text) ||
        asNonEmptyString(rec.utf8);
      if (candidate) words.push(...splitWholeWords(candidate));
    }
    if (words.length > 0) return words.join(" ");
  }
  const segs = record.segs;
  if (Array.isArray(segs)) {
    let combined = "";
    for (const seg of segs) {
      if (typeof seg === "string") {
        combined += seg;
        continue;
      }
      const rec = asRecord(seg);
      if (!rec) continue;
      combined +=
        (typeof rec.utf8 === "string" ? rec.utf8 : "") ||
        (typeof rec.text === "string" ? rec.text : "") ||
        (typeof rec.word === "string" ? rec.word : "");
    }
    if (combined.trim().length > 0) return combined;
  }
  for (const key of ["text", "utf8", "content"] as const) {
    const value = record[key];
    if (typeof value === "string") return value;
  }
  return "";
}

function extractCueRecords(input: unknown): unknown[] {
  if (Array.isArray(input)) return input;
  const record = asRecord(input);
  if (!record) return [];
  if (Array.isArray(record.events)) return record.events;
  if (Array.isArray(record.cues)) return record.cues;
  if (Array.isArray(record.captions)) return record.captions;
  return [];
}

function buildEntriesFromCues(cues: readonly unknown[]): TimedEntry[] {
  const entries: TimedEntry[] = [];
  let order = 0;
  for (const cue of cues) {
    const record = asRecord(cue);
    if (!record) continue;
    const startRaw = readCueStartMs(record);
    if (startRaw === null) continue;
    const startMs = clampLyricTimestampMs(startRaw);
    const endRaw = readCueEndMs(record, startRaw);
    const endMs = endRaw === null ? undefined : clampLyricTimestampMs(endRaw);
    const text = readCueText(record);
    const words = splitWholeWords(text);
    if (words.length === 0) continue;
    entries.push({ startMs, endMs, words, order: order++ });
  }
  return entries;
}

export function parseTimedTextXml(xmlInput: unknown, fallbackDurationMs?: number): LyricLine[] {
  const xml = typeof xmlInput === "string" ? xmlInput.replace(/^\uFEFF/, "") : "";
  if (!xml) return [];
  const closingTags: Array<{ start: number; end: number }> = [];
  const closeTagRe = /<\/text\s*>/gi;
  let closeMatch: RegExpExecArray | null;
  while ((closeMatch = closeTagRe.exec(xml)) !== null) {
    closingTags.push({ start: closeMatch.index, end: closeMatch.index + closeMatch[0].length });
  }
  const cues: JsonRecord[] = [];
  const openTagRe = /<text\b/gi;
  let closeCursor = 0;
  let openMatch: RegExpExecArray | null;
  while ((openMatch = openTagRe.exec(xml)) !== null) {
    const openIndex = openMatch.index;
    const tagEnd = xml.indexOf(">", openIndex + 5);
    if (tagEnd < 0) break;
    const attrs = xml.slice(openIndex + 5, tagEnd);
    const contentStart = tagEnd + 1;
    while (closeCursor < closingTags.length && closingTags[closeCursor].start < contentStart) {
      closeCursor += 1;
    }
    const closeTag = closingTags[closeCursor];
    if (!closeTag) break;
    openTagRe.lastIndex = closeTag.end;
    const inner = xml.slice(contentStart, closeTag.start);
    const startMatch = /(?:^|\s)start\s*=\s*["']([^"']+)["']/i.exec(attrs);
    if (!startMatch) continue;
    const startSec = toFiniteNumber(startMatch[1]);
    if (startSec === null) continue;
    const durMatch = /(?:^|\s)dur\s*=\s*["']([^"']+)["']/i.exec(attrs);
    const durSec = durMatch ? toFiniteNumber(durMatch[1]) : null;
    const rawText = inner
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]*>/g, "");
    const decoded = decodeXmlEntities(rawText);
    if (!decoded.trim()) continue;
    const cue: JsonRecord = { start: startSec, text: decoded };
    if (durSec !== null) cue.dur = durSec;
    cues.push(cue);
  }
  return normalizeTimedTextCues(cues, fallbackDurationMs);
}

function parseVttTimestamp(raw: string): number | null {
  const match = /^(?:(\d+):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?$/.exec(raw.trim());
  if (!match) return null;
  const hours = match[1] ? Number(match[1]) : 0;
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || !Number.isFinite(seconds)) return null;
  if (minutes >= 60 || seconds >= 60) return null;
  const frac = match[4] ?? "";
  const ms = frac ? Number(frac.padEnd(3, "0").slice(0, 3)) : 0;
  if (!Number.isFinite(ms)) return null;
  const total = ((hours * 60 + minutes) * 60 + seconds) * 1000 + ms;
  return Number.isFinite(total) && total >= 0 ? total : null;
}

export function parseTimedTextVtt(vttInput: unknown, fallbackDurationMs?: number): LyricLine[] {
  const vtt = typeof vttInput === "string" ? vttInput.replace(/^\uFEFF/, "") : "";
  if (!vtt) return [];
  const lines = vtt.split(/\r\n|\r|\n/);
  const cues: JsonRecord[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? "";
    const arrow = line.indexOf("-->");
    if (arrow < 0) {
      i += 1;
      continue;
    }
    const start = parseVttTimestamp(line.slice(0, arrow));
    const endPart = line.slice(arrow + 3).trim().split(/\s+/)[0] ?? "";
    const end = parseVttTimestamp(endPart);
    const textLines: string[] = [];
    i += 1;
    while (i < lines.length) {
      const current = lines[i] ?? "";
      if (!current.trim()) break;
      if (current.includes("-->")) break;
      textLines.push(current.replace(/<[^>]*>/g, ""));
      i += 1;
    }
    if (start === null) continue;
    const text = decodeXmlEntities(textLines.join("\n"));
    if (!text.trim()) continue;
    const cue: JsonRecord = { startMs: start, text };
    if (end !== null) cue.endMs = end;
    cues.push(cue);
  }
  return normalizeTimedTextCues(cues, fallbackDurationMs);
}

function parseTimedTextString(text: string, fallbackDurationMs?: number): LyricLine[] {
  const trimmed = text.replace(/^\uFEFF/, "").trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      return normalizeTimedTextCues(parsed, fallbackDurationMs);
    } catch {
      // Not valid JSON; try XML/VTT below.
    }
  }
  if (/<text\b/i.test(trimmed) || /<transcript\b/i.test(trimmed)) {
    return parseTimedTextXml(trimmed, fallbackDurationMs);
  }
  if (/^WEBVTT/i.test(trimmed)) {
    return parseTimedTextVtt(trimmed, fallbackDurationMs);
  }
  return [];
}

/**
 * Normalizes YouTube timedtext / JSON3 / XML / VTT / cue arrays into whole-word
 * synced LyricLine cues. Devanagari conjuncts and matras are never split.
 */
export function normalizeTimedTextCues(input: unknown, fallbackDurationMs?: number): LyricLine[] {
  if (typeof input === "string") {
    try {
      return parseTimedTextString(input, fallbackDurationMs);
    } catch {
      return [];
    }
  }
  try {
    const cues = extractCueRecords(input);
    if (cues.length === 0) return [];
    return finalizeTimedEntries(buildEntriesFromCues(cues), fallbackDurationMs);
  } catch {
    return [];
  }
}

export const parseTimedTextCues = normalizeTimedTextCues;

export function parseTimedTextPayload(input: unknown, fallbackDurationMs?: number): LyricLine[] {
  return normalizeTimedTextCues(input, fallbackDurationMs);
}

// ---------------------------------------------------------------------------
// Stage coercion
// ---------------------------------------------------------------------------

export function coerceProviderPayload(provider: LyricsProviderId, raw: unknown): LyricsResult | null {
  if (raw === null || raw === undefined) return null;

  if (typeof raw === "string" || isByteInput(raw)) {
    if (provider === "ytm_timedtext") {
      const text = cleanDecodedText(raw);
      const lines = normalizeTimedTextCues(text);
      if (lines.length === 0) return null;
      return { source: "ytm", synced: true, lines };
    }
    if (provider === "plain") {
      const lines = normalizePlainLyricsLines(cleanDecodedText(raw));
      if (lines.length === 0) return null;
      return { source: "lrclib", synced: false, lines };
    }
    const lines = parseLrcSidecar(raw);
    if (lines.length === 0) return null;
    return {
      source: providerDefaultSource(provider) === "ytm" ? "ytm" : "lrclib",
      synced: true,
      lines,
    };
  }

  if (provider === "ytm_timedtext" && Array.isArray(raw)) {
    const lines = normalizeTimedTextCues(raw);
    if (lines.length === 0) return null;
    return { source: "ytm", synced: true, lines };
  }

  const record = asRecord(raw);
  if (!record) return null;

  if (
    provider === "ytm_timedtext" &&
    (Array.isArray(record.events) ||
      Array.isArray(record.cues) ||
      Array.isArray(record.captions))
  ) {
    const lines = normalizeTimedTextCues(record);
    if (lines.length === 0) return null;
    return { source: "ytm", synced: true, lines };
  }

  if (typeof record.lrc === "string" && record.lrc.trim().length > 0) {
    const lines = parseLrcSidecar(record.lrc);
    if (lines.length > 0) {
      return {
        source: providerDefaultSource(provider) === "ytm" ? "ytm" : "lrclib",
        synced: true,
        lines,
      };
    }
  }

  return normalizeProviderPayload(record, providerDefaultSource(provider));
}

// ---------------------------------------------------------------------------
// Bounded LRU cache with positive / negative TTL
// ---------------------------------------------------------------------------

export interface LyricsCacheOptions {
  readonly maxEntries?: number;
  readonly positiveTtlMs?: number;
  readonly negativeTtlMs?: number;
  readonly now?: () => number;
}

interface CacheRecord {
  readonly result: LyricsResult;
  readonly provider: LyricsProviderId | "none";
  readonly expiresAtMs: number;
}

function positiveInt(value: unknown, fallback: number): number {
  const numeric = toFiniteNumber(value);
  if (numeric === null || numeric <= 0) return fallback;
  return Math.max(1, Math.floor(numeric));
}

function positiveMs(value: unknown, fallback: number): number {
  const numeric = toFiniteNumber(value);
  if (numeric === null || numeric <= 0) return fallback;
  return numeric;
}

function cloneLyricsResult(result: LyricsResult): LyricsResult {
  return {
    source: result.source,
    synced: result.synced,
    lines: result.lines.map((line) => ({
      startMs: line.startMs,
      endMs: line.endMs,
      words: [...line.words],
    })),
  };
}

export class LyricsLruCache {
  readonly maxEntries: number;
  readonly positiveTtlMs: number;
  readonly negativeTtlMs: number;
  private readonly now: () => number;
  private readonly entries = new Map<string, CacheRecord>();

  constructor(options: LyricsCacheOptions = {}) {
    this.maxEntries = positiveInt(options.maxEntries, LYRICS_CACHE_MAX_ENTRIES);
    this.positiveTtlMs = positiveMs(options.positiveTtlMs, LYRICS_CACHE_POSITIVE_TTL_MS);
    this.negativeTtlMs = positiveMs(options.negativeTtlMs, LYRICS_CACHE_NEGATIVE_TTL_MS);
    this.now = typeof options.now === "function" ? options.now : Date.now;
  }

  get size(): number {
    const now = this.now();
    for (const [key, record] of this.entries) {
      if (now >= record.expiresAtMs) this.entries.delete(key);
    }
    return this.entries.size;
  }

  get(key: string): LyricsWaterfallOutcome | undefined {
    const record = this.entries.get(key);
    if (!record) return undefined;
    const now = this.now();
    if (now >= record.expiresAtMs) {
      this.entries.delete(key);
      return undefined;
    }
    // Refresh recency for LRU ordering.
    this.entries.delete(key);
    this.entries.set(key, record);
    return {
      result: cloneLyricsResult(record.result),
      provider: record.provider,
      cached: true,
    };
  }

  set(key: string, result: LyricsResult, provider: LyricsProviderId | "none"): void {
    const positive = result.source !== "none" && result.lines.length > 0;
    const ttl = positive ? this.positiveTtlMs : this.negativeTtlMs;
    this.entries.delete(key);
    this.entries.set(key, {
      result: cloneLyricsResult(result),
      provider,
      expiresAtMs: this.now() + ttl,
    });
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  delete(key: string): boolean {
    return this.entries.delete(key);
  }

  clear(): void {
    this.entries.clear();
  }
}

export interface LyricsCacheKeyInput {
  readonly videoId?: string;
  readonly title?: string;
  readonly artist?: string;
  readonly durationMs?: number;
}

function normalizeKeyPart(value: unknown): string {
  if (typeof value !== "string") return "";
  const compatible = typeof value.normalize === "function" ? value.normalize("NFKC") : value;
  return compatible
    .toLowerCase()
    .replace(/\|/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function durationBucket(durationMs: unknown): number {
  const numeric = toFiniteNumber(durationMs);
  if (numeric === null || numeric <= 0) return 0;
  return Math.max(1, Math.round(numeric / LYRICS_CACHE_DURATION_BUCKET_MS));
}

/** Normalized cache key: videoId|title|artist|durationBucket (no secrets). */
export function buildLyricsCacheKey(input: LyricsCacheKeyInput): string {
  const source: Partial<LyricsCacheKeyInput> =
    input !== null && typeof input === "object" ? input : {};
  const videoId = normalizeKeyPart(source.videoId);
  const title = normalizeKeyPart(source.title);
  const artist = normalizeKeyPart(source.artist);
  return `${videoId}|${title}|${artist}|${durationBucket(source.durationMs)}`;
}

// ---------------------------------------------------------------------------
// Default live providers (standard fetch only)
// ---------------------------------------------------------------------------

interface FetchTextOutcome {
  readonly ok: boolean;
  readonly status: number;
  readonly text: string;
}

async function fetchTextWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  outerSignal: AbortSignal
): Promise<FetchTextOutcome> {
  if (typeof fetch !== "function") return { ok: false, status: 0, text: "" };
  const controller = new AbortController();
  const onAbort = (): void => {
    try {
      controller.abort();
    } catch {
      // Ignore abort races.
    }
  };
  if (outerSignal.aborted) onAbort();
  else outerSignal.addEventListener("abort", onAbort, { once: true });
  const limit = Number.isFinite(timeoutMs) && timeoutMs > 0 ? Math.floor(timeoutMs) : LYRICS_PROVIDER_TIMEOUT_MS;
  const timer = setTimeout(() => {
    try {
      controller.abort();
    } catch {
      // Ignore abort races.
    }
  }, limit);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    let text = await response.text();
    if (text.length > MAX_PROVIDER_TEXT_CHARS) text = text.slice(0, MAX_PROVIDER_TEXT_CHARS);
    return { ok: response.ok, status: response.status, text };
  } catch {
    return { ok: false, status: 0, text: "" };
  } finally {
    clearTimeout(timer);
    outerSignal.removeEventListener("abort", onAbort);
  }
}

async function fetchJsonRecord(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  signal: AbortSignal
): Promise<{ record: JsonRecord | null; array: unknown[] | null }> {
  const outcome = await fetchTextWithTimeout(url, init, timeoutMs, signal);
  if (!outcome.ok || !outcome.text) return { record: null, array: null };
  try {
    const parsed: unknown = JSON.parse(outcome.text);
    if (Array.isArray(parsed)) return { record: null, array: parsed };
    const record = asRecord(parsed);
    return { record: record ?? null, array: null };
  } catch {
    return { record: null, array: null };
  }
}

export async function fetchLrclibSyncedProvider(
  params: FetchSyncedLyricsParams,
  context: LyricsProviderContext
): Promise<LyricsProviderPayload | null> {
  const title = typeof params.title === "string" ? params.title.trim() : "";
  if (!title) return null;
  const query = new URLSearchParams({ track_name: title });
  const artist = typeof params.artist === "string" ? params.artist.trim() : "";
  if (artist) query.set("artist_name", artist);
  const durationMs = toFiniteNumber(params.durationMs);
  if (durationMs !== null && durationMs > 0) {
    query.set("duration", String(Math.round(durationMs / 1000)));
  }
  const { record } = await fetchJsonRecord(
    `${LRCLIB_GET}?${query.toString()}`,
    { method: "GET", headers: { "User-Agent": "Preet/0.1" } },
    context.timeoutMs,
    context.signal
  );
  if (!record) return null;
  const syncedLrc = typeof record.syncedLyrics === "string" ? record.syncedLyrics : "";
  if (!syncedLrc.trim()) return null;
  const lines = parseLrcSidecar(syncedLrc, durationMs ?? undefined);
  if (lines.length === 0) return null;
  return { source: "lrclib", synced: true, lines };
}

function findCaptionBaseUrl(node: unknown, depth = 0): string {
  if (depth > 64) return "";
  const record = asRecord(node);
  if (!record) return "";
  const captures = asRecord(record.playerCaptionsTracklistRenderer);
  if (captures) {
    const tracks = captures.captionTracks;
    if (Array.isArray(tracks)) {
      let fallback = "";
      for (const track of tracks) {
        const rec = asRecord(track);
        if (!rec) continue;
        const baseUrl = asNonEmptyString(rec.baseUrl);
        if (!baseUrl) continue;
        if (!fallback) fallback = baseUrl;
        if (rec.kind !== "asr") return baseUrl;
      }
      if (fallback) return fallback;
    }
  }
  for (const key of Object.keys(record)) {
    if (key === "responseContext") continue;
    const found = findCaptionBaseUrl(record[key], depth + 1);
    if (found) return found;
  }
  return "";
}

export async function fetchYtTimedTextProvider(
  params: FetchSyncedLyricsParams,
  context: LyricsProviderContext
): Promise<LyricsProviderPayload | null> {
  const videoId = typeof params.videoId === "string" ? params.videoId.trim() : "";
  if (!VIDEO_ID_RE.test(videoId)) return null;

  const player = await fetchJsonRecord(
    YTM_PLAYER,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        context: {
          client: {
            clientName: "WEB_REMIX",
            clientVersion: "1.20250101.01.00",
            hl: "en",
            gl: "IN",
          },
        },
        videoId,
      }),
    },
    context.timeoutMs,
    context.signal
  );
  if (!player.record) return null;
  const baseUrl = findCaptionBaseUrl(player.record);
  if (!baseUrl) return null;
  const separator = baseUrl.includes("?") ? "&" : "?";
  const captionUrl = baseUrl.includes("fmt=") ? baseUrl : `${baseUrl}${separator}fmt=json3`;
  const outcome = await fetchTextWithTimeout(
    captionUrl,
    { method: "GET" },
    context.timeoutMs,
    context.signal
  );
  if (!outcome.ok || !outcome.text) return null;
  const durationMs = toFiniteNumber(params.durationMs);
  const lines = normalizeTimedTextCues(outcome.text, durationMs ?? undefined);
  if (lines.length === 0) return null;
  return { source: "ytm", synced: true, lines };
}

export async function fetchBetterLyricsProvider(
  params: FetchSyncedLyricsParams,
  context: LyricsProviderContext
): Promise<LyricsProviderPayload | null> {
  const title = typeof params.title === "string" ? params.title.trim() : "";
  if (!title) return null;
  const query = new URLSearchParams({ s: title });
  const artist = typeof params.artist === "string" ? params.artist.trim() : "";
  if (artist) query.set("a", artist);
  const durationMs = toFiniteNumber(params.durationMs);
  if (durationMs !== null && durationMs > 0) {
    query.set("d", String(Math.round(durationMs / 1000)));
  }
  const { record } = await fetchJsonRecord(
    `${BETTER_LYRICS_UNISON}?${query.toString()}`,
    { method: "GET", headers: { "User-Agent": "Preet/0.1" } },
    context.timeoutMs,
    context.signal
  );
  if (!record) return null;
  const lrc = typeof record.lrc === "string" ? record.lrc : "";
  if (!lrc.trim()) return null;
  const lines = parseLrcSidecar(lrc, durationMs ?? undefined);
  if (lines.length === 0) return null;
  return { source: "betterlyrics", synced: true, lines };
}

export async function fetchPlainLyricsProvider(
  params: FetchSyncedLyricsParams,
  context: LyricsProviderContext
): Promise<LyricsProviderPayload | null> {
  const durationMs = toFiniteNumber(params.durationMs);
  const result = await fetchSyncedLyrics({
    ...params,
    timeoutMs: context.timeoutMs,
    signal: context.signal,
  });
  if (!result || result.source === "none" || result.lines.length === 0) return null;
  const lines: LiveLyricLine[] = result.lines;
  return {
    source: result.source === "ytmusic" ? "ytm" : "lrclib",
    synced: result.synced,
    lines,
    plainText: result.plainText,
  };
}

export function createDefaultCloudProviders(): Partial<Record<LyricsProviderId, LyricsProviderFetch>> {
  return {
    lrclib_synced: fetchLrclibSyncedProvider,
    ytm_timedtext: fetchYtTimedTextProvider,
    betterlyrics: fetchBetterLyricsProvider,
    plain: fetchPlainLyricsProvider,
  };
}

// ---------------------------------------------------------------------------
// Waterfall resolver with abort-safe in-flight deduplication
// ---------------------------------------------------------------------------

export interface LyricsQuery {
  readonly params: FetchSyncedLyricsParams;
  readonly cacheKey: string;
  readonly track?: unknown;
}

export interface LyricsResolverOptions {
  readonly providers?: Partial<Record<LyricsProviderId, LyricsProviderFetch>>;
  readonly cache?: LyricsLruCache | null;
  readonly providerTimeoutMs?: number;
}

interface InflightJob {
  controller: AbortController;
  promise: Promise<LyricsWaterfallOutcome>;
  activeWaiters: number;
}

function raceWithTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  const limit =
    Number.isFinite(timeoutMs) && timeoutMs > 0
      ? Math.floor(timeoutMs)
      : LYRICS_PROVIDER_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => reject(new Error("lyrics_provider_timeout")), limit);
    promise.then(
      (value) => {
        if (timer !== undefined) clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        if (timer !== undefined) clearTimeout(timer);
        reject(error);
      }
    );
  });
}

function emptyOutcome(cached = false): LyricsWaterfallOutcome {
  return { result: createEmptyLyricsResult(), provider: "none", cached };
}

export class LyricsResolver {
  private readonly providers: Partial<Record<LyricsProviderId, LyricsProviderFetch>>;
  private readonly cache: LyricsLruCache | null;
  private readonly providerTimeoutMs: number;
  private readonly inflight = new Map<string, InflightJob>();

  constructor(options: LyricsResolverOptions = {}) {
    this.providers = options.providers ?? {};
    this.cache = options.cache ?? null;
    this.providerTimeoutMs =
      typeof options.providerTimeoutMs === "number" &&
      Number.isFinite(options.providerTimeoutMs) &&
      options.providerTimeoutMs > 0
        ? Math.floor(options.providerTimeoutMs)
        : LYRICS_PROVIDER_TIMEOUT_MS;
  }

  async resolve(query: LyricsQuery): Promise<LyricsWaterfallOutcome> {
    const callerSignal = query.params.signal;
    if (callerSignal?.aborted) return emptyOutcome(false);

    const cached = this.cache?.get(query.cacheKey);
    if (cached) return cached;

    let job = this.inflight.get(query.cacheKey);
    if (!job) {
      const controller = new AbortController();
      const jobRef = {
        controller,
        activeWaiters: 0,
        promise: undefined as unknown as Promise<LyricsWaterfallOutcome>,
      };
      jobRef.promise = this.runWaterfall(query, controller.signal).finally(() => {
        if (this.inflight.get(query.cacheKey) === jobRef) {
          this.inflight.delete(query.cacheKey);
        }
      });
      job = jobRef;
      this.inflight.set(query.cacheKey, job);
    }

    const activeJob = job;
    activeJob.activeWaiters += 1;

    return await new Promise<LyricsWaterfallOutcome>((resolve) => {
      let settled = false;
      const cleanup = (): void => {
        callerSignal?.removeEventListener("abort", onAbort);
      };
      const finish = (outcome: LyricsWaterfallOutcome): void => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(outcome);
      };
      const onAbort = (): void => {
        if (settled) return;
        activeJob.activeWaiters = Math.max(0, activeJob.activeWaiters - 1);
        if (activeJob.activeWaiters <= 0) {
          // Detach before aborting so a later caller starts a fresh job rather
          // than joining an already-aborted waterfall that returns empty.
          if (this.inflight.get(query.cacheKey) === activeJob) {
            this.inflight.delete(query.cacheKey);
          }
          try {
            activeJob.controller.abort();
          } catch {
            // Ignore abort races.
          }
        }
        finish(emptyOutcome(false));
      };

      if (callerSignal) {
        if (callerSignal.aborted) {
          onAbort();
          return;
        }
        callerSignal.addEventListener("abort", onAbort, { once: true });
      }

      activeJob.promise.then(
        (outcome) => {
          if (settled) return;
          activeJob.activeWaiters = Math.max(0, activeJob.activeWaiters - 1);
          finish(outcome);
        },
        () => {
          if (settled) return;
          activeJob.activeWaiters = Math.max(0, activeJob.activeWaiters - 1);
          finish(emptyOutcome(false));
        }
      );
    });
  }

  private async runWaterfall(
    query: LyricsQuery,
    signal: AbortSignal
  ): Promise<LyricsWaterfallOutcome> {
    const providerParams: FetchSyncedLyricsParams = { ...query.params, signal };
    for (const provider of LYRICS_WATERFALL_ORDER) {
      if (signal.aborted) return emptyOutcome(false);
      const fetchFn = this.providers[provider];
      if (!fetchFn) continue;
      let raw: RawLyricsProviderResult;
      try {
        const context: LyricsProviderContext = {
          provider,
          timeoutMs: this.providerTimeoutMs,
          signal,
          track: query.track,
        };
        raw = await raceWithTimeout(
          Promise.resolve(fetchFn(providerParams, context)),
          this.providerTimeoutMs
        );
      } catch {
        continue;
      }
      if (signal.aborted) return emptyOutcome(false);
      const normalized = coerceProviderPayload(provider, raw);
      if (!normalized) continue;
      this.cache?.set(query.cacheKey, normalized, provider);
      return { result: normalized, provider, cached: false };
    }
    if (signal.aborted) return emptyOutcome(false);
    const empty = createEmptyLyricsResult();
    this.cache?.set(query.cacheKey, empty, "none");
    return { result: empty, provider: "none", cached: false };
  }
}

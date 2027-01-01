// Lyrics export formatters: synced .lrc, plain .txt with optional
// transliteration/translation, and a theme-token SVG lyric quote card.
// Pure, dependency-free, XML/XSS-safe, and free of raw color literals.

import type { LyricLine } from "../model/v1_contracts";
import type { EnrichedLyricLine, LyricsSecondaryMode } from "./lyrics_translit";

export type LyricsExportFormat = "lrc" | "txt" | "quote";

export interface LyricsExportTrack {
  readonly title?: string;
  readonly artist?: string;
  readonly album?: string;
}

export interface QuoteCardThemeTokens {
  readonly background?: string;
  readonly border?: string;
  readonly inkPrimary?: string;
  readonly inkSecondary?: string;
  readonly accent?: string;
}

export interface LyricQuoteCardOptions {
  readonly secondaryMode?: LyricsSecondaryMode;
  readonly themeTokens?: QuoteCardThemeTokens;
}

export interface LyricQuoteCardPayload {
  readonly text: string;
  readonly svg: string;
  readonly lineCount: number;
  readonly truncated: boolean;
}

/** Maximum number of non-empty lyric lines rendered on a quote card. */
export const MAX_QUOTE_LINES = 4;

const DEFAULT_THEME_TOKENS: Required<QuoteCardThemeTokens> = {
  background: "var(--preet-surface)",
  border: "var(--preet-border)",
  inkPrimary: "var(--preet-ink-active)",
  inkSecondary: "var(--preet-ink-middle)",
  accent: "var(--preet-accent-vivid)",
};

// Control characters including CR/LF and DEL, used when flattening single-line fields.
const ALL_CONTROL_CHARS = /[\u0000-\u001F\u007F]/g;

type SecondaryFields = {
  readonly romanizedText?: string;
  readonly translatedText?: string;
};

/**
 * Keeps only characters legal in XML 1.0 (tab/LF/CR, #x20-#xD7FF, #xE000-#xFFFD,
 * #x10000-#x10FFFF). Unpaired UTF-16 surrogates and U+FFFE/U+FFFF are replaced
 * with U+FFFD; other illegal control characters are dropped.
 */
function sanitizeXmlChars(value: string): string {
  let out = "";
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < value.length ? value.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += value[i] + value[i + 1];
        i += 1;
      } else {
        out += "\uFFFD";
      }
      continue;
    }
    if (code >= 0xdc00 && code <= 0xdfff) {
      out += "\uFFFD";
      continue;
    }
    if (code === 0xfffe || code === 0xffff) {
      out += "\uFFFD";
      continue;
    }
    if (code === 0x9 || code === 0xa || code === 0xd || (code >= 0x20 && code <= 0xfffd)) {
      out += value[i];
    }
  }
  return out;
}

/** Sanitizes illegal XML chars, then escapes markup-significant characters. */
export function escapeXml(value: string): string {
  return sanitizeXmlChars(typeof value === "string" ? value : String(value ?? ""))
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Formats a millisecond timestamp as LRC `[mm:ss.xx]` (centisecond rounding first). */
export function formatLrcTimestampMs(ms: number): string {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return "[00:00.00]";
  const safeMs = Math.min(ms, Number.MAX_SAFE_INTEGER);
  const totalCentis = Math.round(safeMs / 10);
  const centis = totalCentis % 100;
  const totalSeconds = Math.floor(totalCentis / 100);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60);
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  const xx = String(centis).padStart(2, "0");
  return `[${mm}:${ss}.${xx}]`;
}

/** Flattens a single-line metadata value, dropping CR/LF/control chars and brackets. */
function sanitizeHeaderValue(value: string | null | undefined): string {
  if (typeof value !== "string") return "";
  return value
    .replace(ALL_CONTROL_CHARS, " ")
    .replace(/[\[\]]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Joins the whole words of a lyric line into one sanitized single-line string. */
function lineText(line: LyricLine | EnrichedLyricLine | null | undefined): string {
  if (!line || !Array.isArray(line.words)) return "";
  const words: string[] = [];
  for (const raw of line.words) {
    if (typeof raw !== "string") continue;
    const cleaned = raw.replace(ALL_CONTROL_CHARS, " ").replace(/\s+/g, " ").trim();
    if (cleaned.length > 0) words.push(cleaned);
  }
  return words.join(" ").trim();
}

function secondaryLine(
  line: LyricLine | EnrichedLyricLine,
  mode: LyricsSecondaryMode | undefined
): string {
  if (mode !== "transliterate" && mode !== "translate") return "";
  const enriched = line as SecondaryFields;
  const raw = mode === "transliterate" ? enriched.romanizedText : enriched.translatedText;
  if (typeof raw !== "string") return "";
  return raw.replace(ALL_CONTROL_CHARS, " ").replace(/\s+/g, " ").trim();
}

interface ResolvedLine {
  readonly text: string;
  readonly secondary: string;
}

function collectLines(
  lines: readonly (LyricLine | EnrichedLyricLine)[] | null | undefined,
  mode?: LyricsSecondaryMode
): ResolvedLine[] {
  if (!Array.isArray(lines)) return [];
  const out: ResolvedLine[] = [];
  for (const line of lines) {
    const text = lineText(line);
    if (text.length === 0) continue;
    out.push({ text, secondary: line ? secondaryLine(line, mode) : "" });
  }
  return out;
}

/** Formats synced lyrics as an LRC file. Returns "" when there are no lyric lines. */
export function formatLyricsLrc(
  track: LyricsExportTrack | null | undefined,
  lines: readonly (LyricLine | EnrichedLyricLine)[] | null | undefined
): string {
  const resolved: { readonly text: string; readonly startMs: number }[] = [];
  if (Array.isArray(lines)) {
    for (const line of lines) {
      const text = lineText(line);
      if (text.length === 0 || !line) continue;
      const startMs = typeof line.startMs === "number" && Number.isFinite(line.startMs) ? line.startMs : 0;
      resolved.push({ text, startMs });
    }
  }
  if (resolved.length === 0) return "";

  const out: string[] = [];
  const title = sanitizeHeaderValue(track?.title);
  const artist = sanitizeHeaderValue(track?.artist);
  const album = sanitizeHeaderValue(track?.album);
  if (title) out.push(`[ti:${title}]`);
  if (artist) out.push(`[ar:${artist}]`);
  if (album) out.push(`[al:${album}]`);
  for (const entry of resolved) {
    out.push(`${formatLrcTimestampMs(entry.startMs)} ${entry.text}`);
  }
  return out.join("\n");
}

/** Formats plain-text lyrics with optional inline transliteration/translation. */
export function formatLyricsPlain(
  track: LyricsExportTrack | null | undefined,
  lines: readonly (LyricLine | EnrichedLyricLine)[] | null | undefined,
  secondaryMode?: LyricsSecondaryMode
): string {
  const resolved = collectLines(lines, secondaryMode);
  if (resolved.length === 0) return "";

  const out: string[] = [];
  const title = sanitizeHeaderValue(track?.title);
  const artist = sanitizeHeaderValue(track?.artist);
  const meta = [title, artist].filter((part) => part.length > 0).join(" — ");
  if (meta) {
    out.push(meta);
    out.push("");
  }
  for (const entry of resolved) {
    out.push(entry.text);
    if (entry.secondary) out.push(entry.secondary);
  }
  return out.join("\n");
}

function resolveToken(value: string | undefined, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  if (trimmed.length === 0) return fallback;
  return trimmed;
}

/** Builds a copyable quote + theme-token SVG card from up to 4 non-empty lines. */
export function formatLyricQuoteCard(
  track: LyricsExportTrack | null | undefined,
  selectedLines: readonly (LyricLine | EnrichedLyricLine)[] | null | undefined,
  options?: LyricQuoteCardOptions
): LyricQuoteCardPayload {
  const all = collectLines(selectedLines, options?.secondaryMode);
  if (all.length === 0) {
    return { text: "", svg: "", lineCount: 0, truncated: false };
  }
  const truncated = all.length > MAX_QUOTE_LINES;
  const kept = all.slice(0, MAX_QUOTE_LINES);

  const title = sanitizeHeaderValue(track?.title);
  const artist = sanitizeHeaderValue(track?.artist);
  const attributionParts = [title, artist].filter((part) => part.length > 0);
  const attribution = attributionParts.length > 0 ? `— ${attributionParts.join(" · ")}` : "";

  const textLines: string[] = [];
  for (const entry of kept) {
    textLines.push(entry.text);
    if (entry.secondary) textLines.push(entry.secondary);
  }
  let text = textLines.join("\n");
  if (attribution) text = `${text}\n\n${attribution}`;

  const tokens = options?.themeTokens;
  const background = resolveToken(tokens?.background, DEFAULT_THEME_TOKENS.background);
  const border = resolveToken(tokens?.border, DEFAULT_THEME_TOKENS.border);
  const inkPrimary = resolveToken(tokens?.inkPrimary, DEFAULT_THEME_TOKENS.inkPrimary);
  const inkSecondary = resolveToken(tokens?.inkSecondary, DEFAULT_THEME_TOKENS.inkSecondary);
  const accent = resolveToken(tokens?.accent, DEFAULT_THEME_TOKENS.accent);

  const width = 900;
  const contentX = 96;
  const mainSize = 34;
  const secondarySize = 22;
  const footerSize = 20;

  let cursorY = 112;
  const body: string[] = [];
  for (const entry of kept) {
    body.push(
      `  <text x="${contentX}" y="${cursorY}" fill="${escapeXml(inkPrimary)}" font-size="${mainSize}" font-weight="600">${escapeXml(entry.text)}</text>`
    );
    if (entry.secondary) {
      cursorY += 36;
      body.push(
        `  <text x="${contentX}" y="${cursorY}" fill="${escapeXml(inkSecondary)}" font-size="${secondarySize}">${escapeXml(entry.secondary)}</text>`
      );
    }
    cursorY += 54;
  }

  const footerBaseline = cursorY + 6;
  const height = footerBaseline + 56;
  const footer = attribution
    ? [
        `  <text x="${contentX}" y="${footerBaseline}" fill="${escapeXml(inkSecondary)}" font-size="${footerSize}">${escapeXml(attribution)}</text>`,
      ]
    : [];

  const accentTop = 56;
  const lastBodyBaseline = cursorY - 54;
  const accentBottom = Math.max(accentTop + 24, lastBodyBaseline + 12);
  const accentHeight = accentBottom - accentTop;

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="Lyric quote card" font-family="system-ui, -apple-system, 'Segoe UI', sans-serif">`,
    `  <rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="24" fill="${escapeXml(background)}" stroke="${escapeXml(border)}" stroke-width="2"/>`,
    `  <rect x="56" y="${accentTop}" width="6" height="${accentHeight}" rx="3" fill="${escapeXml(accent)}"/>`,
    ...body,
    ...footer,
    "</svg>",
  ].join("\n");

  return { text, svg, lineCount: kept.length, truncated };
}

/** Dispatches to the requested export format. */
export function exportLyrics(
  track: LyricsExportTrack | null | undefined,
  lines: readonly (LyricLine | EnrichedLyricLine)[] | null | undefined,
  format: LyricsExportFormat,
  secondaryMode?: LyricsSecondaryMode
): string {
  if (format === "lrc") return formatLyricsLrc(track, lines);
  if (format === "quote") return formatLyricQuoteCard(track, lines, { secondaryMode }).text;
  return formatLyricsPlain(track, lines, secondaryMode);
}

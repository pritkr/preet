// Pure Preet desktop share-card SVG builders for tracks, lyric quotes and
// Listening Insights recaps.
// Zero "nsh" imports, zero raw color literals, zero network calls, zero mutation of inputs.

import {
  formatInsightMinutes,
  type ListeningInsightsSummary,
} from "./listening_insights";
import type { Track } from "./player_model";

export const SHARE_CARD_WIDTH = 1080;
export const SHARE_CARD_HEIGHT = 1350;
export const MAX_LYRIC_QUOTE_LINES = 4;
export const SHARE_CARD_FONT_FAMILY =
  "system-ui, -apple-system, 'Noto Sans Devanagari', sans-serif";

export interface ShareCardThemeTokens {
  readonly foundation?: string;
  readonly surface?: string;
  readonly elevated?: string;
  readonly border?: string;
  readonly accent?: string;
  readonly onAccent?: string;
  readonly inkActive?: string;
  readonly inkNear?: string;
  readonly inkMiddle?: string;
  readonly inkDistant?: string;
}

export interface SemanticShareCardTokens {
  readonly foundation?: string;
  readonly surface?: string;
  readonly elevated?: string;
  readonly border?: string;
  readonly accent_vivid?: string;
  readonly on_accent?: string;
  readonly ink_active?: string;
  readonly ink_near?: string;
  readonly ink_middle?: string;
  readonly ink_distant?: string;
}

export interface TrackShareCardInput {
  readonly track?: Partial<Track> | null;
  readonly theme?: ShareCardThemeTokens | null;
}

export type ShareCardLyricLine =
  | string
  | { readonly words?: readonly unknown[] };

export interface LyricQuoteShareCardInput {
  readonly lines?: readonly ShareCardLyricLine[] | null;
  readonly track?: Partial<Track> | null;
  readonly theme?: ShareCardThemeTokens | null;
  readonly maxLines?: number;
}

export interface InsightsRecapShareCardInput {
  readonly summary?: Partial<ListeningInsightsSummary> | null;
  readonly theme?: ShareCardThemeTokens | null;
  readonly title?: string;
}

export interface ShareCardWrappedText {
  readonly lines: readonly string[];
  readonly truncated: boolean;
}

interface ResolvedShareCardTokens {
  readonly foundation: string;
  readonly surface: string;
  readonly elevated: string;
  readonly border: string;
  readonly accent: string;
  readonly onAccent: string;
  readonly inkActive: string;
  readonly inkNear: string;
  readonly inkMiddle: string;
  readonly inkDistant: string;
}

const DEFAULT_TOKENS: ResolvedShareCardTokens = {
  foundation: "var(--preet-foundation)",
  surface: "var(--preet-surface)",
  elevated: "var(--preet-elevated)",
  border: "var(--preet-border)",
  accent: "var(--preet-accent-vivid)",
  onAccent: "var(--preet-on-accent)",
  inkActive: "var(--preet-ink-active)",
  inkNear: "var(--preet-ink-near)",
  inkMiddle: "var(--preet-ink-middle)",
  inkDistant: "var(--preet-ink-distant)",
};

// Illegal XML 1.0 control characters (tab/LF/CR are legal and kept).
const ILLEGAL_XML_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Strips illegal XML control chars and escapes markup-significant characters. */
export function escapeXml(value: unknown): string {
  const text =
    typeof value === "string"
      ? value
      : typeof value === "number" && Number.isFinite(value)
        ? String(value)
        : typeof value === "boolean"
          ? String(value)
          : "";
  return text
    .replace(ILLEGAL_XML_CHARS, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function safeText(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .replace(ILLEGAL_XML_CHARS, "")
    .replace(/\s+/g, " ")
    .trim();
}

function resolveToken(value: unknown, fallback: string): string {
  const cleaned = safeText(value);
  if (cleaned.length === 0) return fallback;
  if (/url\s*\(|expression\s*\(|javascript:/i.test(cleaned)) return fallback;
  return cleaned;
}

function resolveShareCardTheme(theme: unknown): ResolvedShareCardTokens {
  const source = isRecord(theme) ? theme : {};
  return {
    foundation: resolveToken(source.foundation, DEFAULT_TOKENS.foundation),
    surface: resolveToken(source.surface, DEFAULT_TOKENS.surface),
    elevated: resolveToken(source.elevated, DEFAULT_TOKENS.elevated),
    border: resolveToken(source.border, DEFAULT_TOKENS.border),
    accent: resolveToken(source.accent, DEFAULT_TOKENS.accent),
    onAccent: resolveToken(source.onAccent, DEFAULT_TOKENS.onAccent),
    inkActive: resolveToken(source.inkActive, DEFAULT_TOKENS.inkActive),
    inkNear: resolveToken(source.inkNear, DEFAULT_TOKENS.inkNear),
    inkMiddle: resolveToken(source.inkMiddle, DEFAULT_TOKENS.inkMiddle),
    inkDistant: resolveToken(source.inkDistant, DEFAULT_TOKENS.inkDistant),
  };
}

/** Maps a ResolvedTheme token table (snake_case) to ShareCardThemeTokens. */
export function shareCardThemeFromSemanticTokens(
  tokens: SemanticShareCardTokens | null | undefined,
): ShareCardThemeTokens {
  if (!isRecord(tokens)) return {};
  const source = tokens as Record<string, unknown>;
  const pick = (key: string): string | undefined => {
    const value = source[key];
    return typeof value === "string" ? value : undefined;
  };
  return {
    foundation: pick("foundation"),
    surface: pick("surface"),
    elevated: pick("elevated"),
    border: pick("border"),
    accent: pick("accent_vivid"),
    onAccent: pick("on_accent"),
    inkActive: pick("ink_active"),
    inkNear: pick("ink_near"),
    inkMiddle: pick("ink_middle"),
    inkDistant: pick("ink_distant"),
  };
}

function codePointLength(value: string): number {
  let count = 0;
  for (const _char of value) count += 1;
  return count;
}

function truncateToCodePoints(value: string, maxChars: number): string {
  if (maxChars <= 0) return "";
  const chars = Array.from(value);
  if (chars.length <= maxChars) return value;
  if (maxChars === 1) return "…";
  return chars.slice(0, maxChars - 1).join("") + "…";
}

/**
 * Whole-word text wrapping for SVG text lines. Never splits a word across lines;
 * overlong single words and overflowing tails are clipped with an ellipsis.
 */
export function wrapShareCardText(
  value: unknown,
  maxCharsPerLine: number,
  maxLines: number,
): ShareCardWrappedText {
  const text = safeText(value);
  if (text.length === 0) return { lines: [], truncated: false };

  const rawLimit =
    typeof maxCharsPerLine === "number" && Number.isFinite(maxCharsPerLine)
      ? maxCharsPerLine
      : 20;
  const limit = Math.max(1, Math.floor(rawLimit));
  const rawMax =
    typeof maxLines === "number" && Number.isFinite(maxLines) ? maxLines : 1;
  const max = Math.max(0, Math.floor(rawMax));
  if (max <= 0) return { lines: [], truncated: true };

  const words = text.split(" ").filter((word) => word.length > 0);
  const lines: string[] = [];
  let index = 0;
  let truncated = false;

  while (index < words.length && lines.length < max) {
    let line = "";
    let consumed = 0;
    while (index < words.length) {
      const word = words[index];
      const candidate = line.length === 0 ? word : `${line} ${word}`;
      if (codePointLength(candidate) <= limit) {
        line = candidate;
        index += 1;
        consumed += 1;
      } else {
        break;
      }
    }
    if (consumed === 0) {
      const word = words[index];
      const clipped = truncateToCodePoints(word, limit);
      if (clipped !== word) truncated = true;
      line = clipped;
      index += 1;
    }
    lines.push(line);
  }

  if (index < words.length) truncated = true;

  if (truncated && lines.length > 0) {
    const lastIndex = lines.length - 1;
    const last = lines[lastIndex];
    if (!last.endsWith("…")) {
      if (codePointLength(last) + 1 <= limit) {
        lines[lastIndex] = `${last}…`;
      } else {
        lines[lastIndex] = truncateToCodePoints(last, limit);
      }
    }
  }

  return { lines, truncated };
}

/** Formats a duration in seconds as m:ss or h:mm:ss; returns "" when invalid. */
export function formatShareCardDuration(durationSec: unknown): string {
  if (typeof durationSec !== "number" || !Number.isFinite(durationSec) || durationSec <= 0) {
    return "";
  }
  const total = Math.max(0, Math.round(durationSec));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const ss = String(seconds).padStart(2, "0");
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${ss}`;
  }
  return `${minutes}:${ss}`;
}

function openSvg(label: string, _tokens: ResolvedShareCardTokens): string[] {
  const safeLabel = safeText(label) || "Share card";
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SHARE_CARD_WIDTH}" height="${SHARE_CARD_HEIGHT}" viewBox="0 0 ${SHARE_CARD_WIDTH} ${SHARE_CARD_HEIGHT}" role="img" aria-label="${escapeXml(safeLabel)}" font-family="${escapeXml(SHARE_CARD_FONT_FAMILY)}">`,
    `  <title>${escapeXml(safeLabel)}</title>`,
  ];
}

function baseLayers(tokens: ResolvedShareCardTokens): string[] {
  return [
    `  <rect x="0" y="0" width="${SHARE_CARD_WIDTH}" height="${SHARE_CARD_HEIGHT}" fill="${escapeXml(tokens.foundation)}"/>`,
    `  <rect x="72" y="72" width="936" height="1206" rx="48" fill="${escapeXml(tokens.surface)}" stroke="${escapeXml(tokens.border)}" stroke-width="3"/>`,
  ];
}

function headerChrome(
  eyebrow: string,
  tokens: ResolvedShareCardTokens,
): string[] {
  return [
    `  <text x="144" y="178" fill="${escapeXml(tokens.inkDistant)}" font-size="24" font-weight="600" letter-spacing="4">${escapeXml(eyebrow)}</text>`,
    `  <rect x="144" y="204" width="112" height="6" rx="3" fill="${escapeXml(tokens.accent)}"/>`,
  ];
}

/** Builds a 1080x1350 theme-token SVG share card for a single track. */
export function buildTrackShareCard(input: TrackShareCardInput): string {
  const safeInput: Record<string, unknown> = isRecord(input) ? input : {};
  const track = isRecord(safeInput.track) ? safeInput.track : {};
  const tokens = resolveShareCardTheme(safeInput.theme);

  const title = safeText(track.title) || "Untitled track";
  const artist = safeText(track.artist) || "Unknown artist";
  const album = safeText(track.album);
  const duration = formatShareCardDuration(track.durationSec);

  const titleLines = wrapShareCardText(title, 18, 3);
  const artistLines = wrapShareCardText(artist, 26, 2);
  const albumLines = album.length > 0 ? wrapShareCardText(album, 34, 1) : { lines: [], truncated: false };

  const out = openSvg(`Track card: ${title} — ${artist}`, tokens);
  out.push(...baseLayers(tokens));
  out.push(
    `  <circle cx="864" cy="214" r="112" fill="${escapeXml(tokens.accent)}" opacity="0.14"/>`,
    `  <circle cx="864" cy="214" r="70" fill="none" stroke="${escapeXml(tokens.accent)}" stroke-width="3" opacity="0.5"/>`,
  );
  out.push(...headerChrome("PREET · TRACK", tokens));

  let baseline = 380;
  for (const line of titleLines.lines) {
    out.push(
      `  <text x="144" y="${baseline}" fill="${escapeXml(tokens.inkActive)}" font-size="76" font-weight="700">${escapeXml(line)}</text>`,
    );
    baseline += 98;
  }
  baseline += 28;
  for (const line of artistLines.lines) {
    out.push(
      `  <text x="144" y="${baseline}" fill="${escapeXml(tokens.inkNear)}" font-size="42" font-weight="500">${escapeXml(line)}</text>`,
    );
    baseline += 56;
  }
  if (albumLines.lines.length > 0) {
    baseline += 20;
    for (const line of albumLines.lines) {
      out.push(
        `  <text x="144" y="${baseline}" fill="${escapeXml(tokens.inkMiddle)}" font-size="30">${escapeXml(line)}</text>`,
      );
      baseline += 42;
    }
  }

  out.push(
    `  <line x1="144" y1="1110" x2="936" y2="1110" stroke="${escapeXml(tokens.border)}" stroke-width="2"/>`,
    `  <text x="144" y="1190" fill="${escapeXml(tokens.inkActive)}" font-size="30" font-weight="700" letter-spacing="5">PREET</text>`,
  );
  if (duration.length > 0) {
    out.push(
      `  <text x="936" y="1190" fill="${escapeXml(tokens.inkMiddle)}" font-size="30" text-anchor="end">${escapeXml(duration)}</text>`,
    );
  }
  out.push("</svg>");
  return out.join("\n");
}

function lyricLineText(line: unknown): string {
  if (typeof line === "string") return safeText(line);
  if (!isRecord(line)) return "";
  const words = line.words;
  if (!Array.isArray(words)) return "";
  const parts: string[] = [];
  for (const raw of words) {
    const cleaned = safeText(raw);
    if (cleaned.length > 0) parts.push(cleaned);
  }
  return parts.join(" ");
}

/** Builds a 1080x1350 theme-token SVG lyric quote card from whole words/lines. */
export function buildLyricQuoteShareCard(input: LyricQuoteShareCardInput): string {
  const safeInput: Record<string, unknown> = isRecord(input) ? input : {};
  const tokens = resolveShareCardTheme(safeInput.theme);
  const track = isRecord(safeInput.track) ? safeInput.track : {};
  const rawLines = Array.isArray(safeInput.lines) ? safeInput.lines : [];
  const rawMax =
    typeof safeInput.maxLines === "number" && Number.isFinite(safeInput.maxLines)
      ? Math.floor(safeInput.maxLines)
      : MAX_LYRIC_QUOTE_LINES;
  const maxLines = Math.min(MAX_LYRIC_QUOTE_LINES, Math.max(1, rawMax));

  const MAX_CHARS = 22;
  const wrappedLines: string[] = [];
  let hasMore = false;
  for (const raw of rawLines) {
    if (hasMore) break;
    const source = lyricLineText(raw);
    if (source.length === 0) continue;
    const wrapped = wrapShareCardText(source, MAX_CHARS, 2);
    for (const line of wrapped.lines) {
      if (wrappedLines.length < maxLines) {
        wrappedLines.push(line);
      } else {
        hasMore = true;
        break;
      }
    }
    if (!hasMore && wrapped.truncated) hasMore = true;
  }
  if (hasMore && wrappedLines.length > 0) {
    const lastIndex = wrappedLines.length - 1;
    const last = wrappedLines[lastIndex];
    if (!last.endsWith("…")) {
      if (codePointLength(last) + 1 <= MAX_CHARS) {
        wrappedLines[lastIndex] = `${last}…`;
      } else {
        wrappedLines[lastIndex] = truncateToCodePoints(last, MAX_CHARS);
      }
    }
  }

  const title = safeText(track.title);
  const artist = safeText(track.artist);
  const label = title.length > 0 ? `Lyric quote: ${title}` : "Lyric quote";

  const out = openSvg(label, tokens);
  out.push(...baseLayers(tokens));
  out.push(...headerChrome("PREET · LYRIC", tokens));
  out.push(
    `  <text x="132" y="360" fill="${escapeXml(tokens.accent)}" font-size="180" font-weight="700" opacity="0.85">“</text>`,
  );

  let baseline = 450;
  for (const line of wrappedLines) {
    out.push(
      `  <text x="144" y="${baseline}" fill="${escapeXml(tokens.inkActive)}" font-size="50" font-weight="600">${escapeXml(line)}</text>`,
    );
    baseline += 82;
  }

  out.push(
    `  <line x1="144" y1="1060" x2="936" y2="1060" stroke="${escapeXml(tokens.border)}" stroke-width="2"/>`,
  );
  let attributionBaseline = 1140;
  if (title.length > 0) {
    const titleLine = wrapShareCardText(title, 28, 1).lines[0] ?? "";
    out.push(
      `  <text x="144" y="${attributionBaseline}" fill="${escapeXml(tokens.inkActive)}" font-size="38" font-weight="600">${escapeXml(titleLine)}</text>`,
    );
    attributionBaseline += 48;
  }
  if (artist.length > 0) {
    const artistLine = wrapShareCardText(artist, 34, 1).lines[0] ?? "";
    out.push(
      `  <text x="144" y="${attributionBaseline}" fill="${escapeXml(tokens.inkMiddle)}" font-size="28">${escapeXml(artistLine)}</text>`,
    );
  }
  out.push("</svg>");
  return out.join("\n");
}

function finiteNonNegative(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

function clampPct(value: unknown): number {
  return Math.min(100, Math.round(finiteNonNegative(value)));
}

function formatCount(value: unknown): string {
  const n = Math.floor(finiteNonNegative(value));
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function insightsWindowLabel(windowValue: unknown): string {
  if (windowValue === "7d") return "Last 7 days";
  if (windowValue === "30d") return "Last 30 days";
  if (windowValue === "all") return "All time";
  return "Listening recap";
}

/** Builds a 1080x1350 theme-token SVG Listening Insights recap card. */
export function buildInsightsRecapShareCard(input: InsightsRecapShareCardInput): string {
  const safeInput: Record<string, unknown> = isRecord(input) ? input : {};
  const tokens = resolveShareCardTheme(safeInput.theme);
  const summary = isRecord(safeInput.summary) ? safeInput.summary : {};
  const heading = safeText(safeInput.title) || "LISTENING INSIGHTS";
  const windowLabel = insightsWindowLabel(summary.window);

  const totalSeconds = finiteNonNegative(summary.totalSeconds);
  const playsInt = Math.floor(finiteNonNegative(summary.totalPlays));
  const uniqueTracks = Math.floor(finiteNonNegative(summary.uniqueTracks));
  const uniqueArtists = Math.floor(finiteNonNegative(summary.uniqueArtists));
  const discoveryPct = clampPct(summary.discoveryPct);
  const currentStreakDays = Math.floor(finiteNonNegative(summary.currentStreakDays));
  const activeDays = Math.floor(finiteNonNegative(summary.activeDays));

  const minutesText = formatInsightMinutes(totalSeconds);
  const heroText = truncateToCodePoints(minutesText, 14);
  const heroLength = codePointLength(heroText);
  const heroSize = heroLength <= 5 ? 104 : heroLength <= 9 ? 82 : 64;
  const subtitle = truncateToCodePoints(
    `${windowLabel} · ${formatCount(playsInt)} ${playsInt === 1 ? "play" : "plays"}`,
    46,
  );

  const rawArtists = Array.isArray(summary.topArtists) ? summary.topArtists : [];
  const artists: Array<{ readonly name: string; readonly playCount: number }> = [];
  for (const raw of rawArtists) {
    if (artists.length >= 3) break;
    if (!isRecord(raw)) continue;
    artists.push({
      name: safeText(raw.name) || "Unknown artist",
      playCount: Math.floor(finiteNonNegative(raw.playCount)),
    });
  }

  const rawTracks = Array.isArray(summary.topTracks) ? summary.topTracks : [];
  const tracks: Array<{ readonly title: string; readonly playCount: number }> = [];
  for (const raw of rawTracks) {
    if (tracks.length >= 3) break;
    if (!isRecord(raw)) continue;
    const trackObj = isRecord(raw.track) ? raw.track : {};
    tracks.push({
      title: safeText(trackObj.title) || "Untitled track",
      playCount: Math.floor(finiteNonNegative(raw.playCount)),
    });
  }

  const rawClock = Array.isArray(summary.clock) ? summary.clock : [];
  const intensities: number[] = new Array<number>(24).fill(0);
  for (const raw of rawClock) {
    if (!isRecord(raw)) continue;
    const hour =
      typeof raw.hour === "number" && Number.isFinite(raw.hour)
        ? Math.floor(raw.hour)
        : -1;
    if (hour < 0 || hour > 23) continue;
    let intensity = finiteNonNegative(raw.intensity);
    if (intensity > 1) intensity = 1;
    if (intensity > intensities[hour]) intensities[hour] = intensity;
  }

  const out = openSvg(`Listening Insights recap: ${windowLabel}`, tokens);
  out.push(...baseLayers(tokens));
  out.push(...headerChrome(heading, tokens));
  out.push(
    `  <text x="144" y="322" fill="${escapeXml(tokens.inkActive)}" font-size="${heroSize}" font-weight="700">${escapeXml(heroText)}</text>`,
    `  <text x="144" y="374" fill="${escapeXml(tokens.inkMiddle)}" font-size="28">${escapeXml(subtitle)}</text>`,
  );

  const statY = 430;
  const statW = 184;
  const statH = 130;
  const stats = [
    { value: formatCount(uniqueTracks), label: "TRACKS" },
    { value: formatCount(uniqueArtists), label: "ARTISTS" },
    { value: `${discoveryPct}%`, label: "DISCOVERY" },
    { value: `${currentStreakDays}d`, label: "STREAK" },
  ];
  for (let i = 0; i < stats.length; i += 1) {
    const stat = stats[i];
    const x = 144 + i * (statW + 18);
    out.push(
      `  <rect x="${x}" y="${statY}" width="${statW}" height="${statH}" rx="20" fill="${escapeXml(tokens.elevated)}" stroke="${escapeXml(tokens.border)}" stroke-width="2"/>`,
      `  <text x="${x + 22}" y="${statY + 62}" fill="${escapeXml(tokens.inkActive)}" font-size="40" font-weight="700">${escapeXml(stat.value)}</text>`,
      `  <text x="${x + 22}" y="${statY + 104}" fill="${escapeXml(tokens.inkDistant)}" font-size="18" font-weight="600" letter-spacing="2">${escapeXml(stat.label)}</text>`,
    );
  }

  out.push(
    `  <text x="144" y="634" fill="${escapeXml(tokens.inkDistant)}" font-size="22" font-weight="600" letter-spacing="3">LISTENING CLOCK</text>`,
  );
  const chartX = 144;
  const barStep = 33;
  const barWidth = 24;
  const baselineY = 820;
  const maxBarHeight = 150;
  for (let hour = 0; hour < 24; hour += 1) {
    const x = chartX + hour * barStep;
    const intensity = intensities[hour];
    if (intensity <= 0) {
      out.push(
        `  <rect x="${x}" y="${baselineY - 4}" width="${barWidth}" height="4" rx="2" fill="${escapeXml(tokens.border)}" opacity="0.7"/>`,
      );
    } else {
      const height = Math.max(10, Math.round(intensity * maxBarHeight));
      const y = baselineY - height;
      const opacity = (0.55 + 0.45 * intensity).toFixed(2);
      out.push(
        `  <rect x="${x}" y="${y}" width="${barWidth}" height="${height}" rx="6" fill="${escapeXml(tokens.accent)}" opacity="${opacity}"/>`,
      );
    }
  }
  for (const hour of [0, 6, 12, 18]) {
    const x = chartX + hour * barStep + barWidth / 2;
    out.push(
      `  <text x="${x}" y="856" fill="${escapeXml(tokens.inkDistant)}" font-size="20" text-anchor="middle">${hour}</text>`,
    );
  }

  out.push(
    `  <line x1="144" y1="900" x2="936" y2="900" stroke="${escapeXml(tokens.border)}" stroke-width="2"/>`,
    `  <text x="144" y="956" fill="${escapeXml(tokens.inkDistant)}" font-size="22" font-weight="600" letter-spacing="3">TOP ARTISTS</text>`,
    `  <text x="560" y="956" fill="${escapeXml(tokens.inkDistant)}" font-size="22" font-weight="600" letter-spacing="3">TOP TRACKS</text>`,
  );

  const rowStartY = 1014;
  const rowStep = 58;
  const columnWidth = 376;

  if (artists.length === 0) {
    out.push(
      `  <text x="144" y="${rowStartY}" fill="${escapeXml(tokens.inkDistant)}" font-size="26">—</text>`,
    );
  } else {
    for (let i = 0; i < artists.length; i += 1) {
      const artist = artists[i];
      const y = rowStartY + i * rowStep;
      const name = wrapShareCardText(artist.name, 16, 1).lines[0] ?? "";
      const countText = `${formatCount(artist.playCount)} ${artist.playCount === 1 ? "play" : "plays"}`;
      out.push(
        `  <text x="144" y="${y}" fill="${escapeXml(tokens.accent)}" font-size="24" font-weight="700">${i + 1}</text>`,
        `  <text x="180" y="${y}" fill="${escapeXml(tokens.inkActive)}" font-size="26" font-weight="500">${escapeXml(name)}</text>`,
        `  <text x="${144 + columnWidth}" y="${y}" fill="${escapeXml(tokens.inkDistant)}" font-size="18" text-anchor="end">${escapeXml(countText)}</text>`,
      );
    }
  }

  if (tracks.length === 0) {
    out.push(
      `  <text x="560" y="${rowStartY}" fill="${escapeXml(tokens.inkDistant)}" font-size="26">—</text>`,
    );
  } else {
    for (let i = 0; i < tracks.length; i += 1) {
      const track = tracks[i];
      const y = rowStartY + i * rowStep;
      const name = wrapShareCardText(track.title, 16, 1).lines[0] ?? "";
      const countText = `${formatCount(track.playCount)} ${track.playCount === 1 ? "play" : "plays"}`;
      out.push(
        `  <text x="560" y="${y}" fill="${escapeXml(tokens.accent)}" font-size="24" font-weight="700">${i + 1}</text>`,
        `  <text x="596" y="${y}" fill="${escapeXml(tokens.inkActive)}" font-size="26" font-weight="500">${escapeXml(name)}</text>`,
        `  <text x="${560 + columnWidth}" y="${y}" fill="${escapeXml(tokens.inkDistant)}" font-size="18" text-anchor="end">${escapeXml(countText)}</text>`,
      );
    }
  }

  out.push(
    `  <text x="144" y="1238" fill="${escapeXml(tokens.inkDistant)}" font-size="24" font-weight="700" letter-spacing="4">PREET</text>`,
  );
  if (activeDays > 0) {
    out.push(
      `  <text x="936" y="1238" fill="${escapeXml(tokens.inkDistant)}" font-size="20" text-anchor="end">${escapeXml(`${formatCount(activeDays)} active ${activeDays === 1 ? "day" : "days"}`)}</text>`,
    );
  }
  out.push("</svg>");
  return out.join("\n");
}

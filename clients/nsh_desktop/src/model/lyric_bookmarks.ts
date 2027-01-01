// Pure Preet desktop lyric bookmarks & quote highlights model.
// Zero "nsh" imports, zero raw color literals, zero network calls, zero input mutation.
// Devanagari/Indic safe: whole-line quotes only, never slices characters or strips ZWJ/ZWNJ.

export const MAX_LYRIC_BOOKMARKS = 500;

export type LyricBookmarkExportFormat = "json" | "markdown" | "txt";

export interface LyricBookmark {
  readonly id: string;
  readonly quote: string;
  readonly timestampMs: number;
  readonly trackTitle: string;
  readonly trackArtist: string;
  readonly videoId?: string;
  readonly artworkUrl?: string;
  readonly album?: string;
  readonly note?: string;
  readonly savedAtMs: number;
}

export interface SaveLyricBookmarkInput {
  readonly quote: string;
  readonly timestampMs: number;
  readonly trackTitle: string;
  readonly trackArtist: string;
  readonly videoId?: string;
  readonly artworkUrl?: string;
  readonly album?: string;
  readonly note?: string;
  readonly savedAtMs?: number;
}

export type LyricBookmarkKeyInput = Pick<
  SaveLyricBookmarkInput,
  "quote" | "timestampMs" | "trackTitle" | "trackArtist" | "videoId"
>;

// ASCII control characters only; intentionally preserves Unicode ZWJ (\u200D) and ZWNJ (\u200C).
const ASCII_CONTROL_CHARS = /[\u0000-\u001F\u007F]+/g;

function normalizeTimestampMs(value: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.round(value);
}

function normalizeSingleLine(value: string | undefined | null): string {
  if (typeof value !== "string") return "";
  return value.replace(ASCII_CONTROL_CHARS, " ").replace(/\s+/g, " ").trim().normalize("NFC");
}

function optionalSingleLine(value: string | undefined | null): string | undefined {
  const cleaned = normalizeSingleLine(value);
  return cleaned.length > 0 ? cleaned : undefined;
}

function normalizeCap(max: number | undefined): number {
  if (typeof max !== "number" || !Number.isFinite(max)) return MAX_LYRIC_BOOKMARKS;
  const floored = Math.floor(max);
  if (floored <= 0) return 0;
  return Math.min(floored, MAX_LYRIC_BOOKMARKS);
}

/**
 * Normalizes a whole-line lyric quote without slicing characters.
 * Preserves Devanagari/Indic combining marks, matras, virama conjuncts, ZWJ, and ZWNJ.
 */
export function normalizeLyricQuote(quote: string): string {
  return normalizeSingleLine(quote);
}

/**
 * Formats a millisecond timestamp as `mm:ss` or `h:mm:ss` for bookmark display/export.
 */
export function formatBookmarkTimestamp(timestampMs: number): string {
  const safeMs = normalizeTimestampMs(timestampMs);
  const totalSeconds = Math.floor(safeMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const ss = String(seconds).padStart(2, "0");
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${ss}`;
  }
  return `${String(minutes).padStart(2, "0")}:${ss}`;
}

/**
 * Computes a deterministic deduplication key from track identity, timestamp, and whole-line quote.
 */
export function lyricBookmarkDedupeKey(input: LyricBookmarkKeyInput): string {
  const source: LyricBookmarkKeyInput =
    input && typeof input === "object" ? input : ({} as LyricBookmarkKeyInput);
  const videoId = optionalSingleLine(source.videoId);
  const title = normalizeSingleLine(source.trackTitle).toLowerCase();
  const artist = normalizeSingleLine(source.trackArtist).toLowerCase();
  const trackKey = videoId ? `vid:${videoId}` : `meta:${title}\0${artist}`;
  const ts = normalizeTimestampMs(source.timestampMs);
  const quote = normalizeLyricQuote(source.quote).toLowerCase();
  return `${trackKey}|${ts}|${quote}`;
}

function buildBookmark(input: SaveLyricBookmarkInput, fallbackSavedAtMs?: number): LyricBookmark | null {
  if (!input || typeof input !== "object") return null;
  const quote = normalizeLyricQuote(input.quote);
  if (quote.length === 0) return null;

  const timestampMs = normalizeTimestampMs(input.timestampMs);
  const trackTitle = normalizeSingleLine(input.trackTitle);
  const trackArtist = normalizeSingleLine(input.trackArtist);
  const videoId = optionalSingleLine(input.videoId);
  const artworkUrl = optionalSingleLine(input.artworkUrl);
  const album = optionalSingleLine(input.album);
  const note = optionalSingleLine(input.note);
  const rawSavedAt = input.savedAtMs ?? fallbackSavedAtMs ?? Date.now();
  const savedAtMs = normalizeTimestampMs(rawSavedAt);

  const id = lyricBookmarkDedupeKey({
    quote,
    timestampMs,
    trackTitle,
    trackArtist,
    videoId,
  });

  const bookmark: LyricBookmark = {
    id,
    quote,
    timestampMs,
    trackTitle,
    trackArtist,
    savedAtMs,
    ...(videoId !== undefined ? { videoId } : {}),
    ...(artworkUrl !== undefined ? { artworkUrl } : {}),
    ...(album !== undefined ? { album } : {}),
    ...(note !== undefined ? { note } : {}),
  };

  return bookmark;
}

/**
 * Deduplicates bookmarks by id (keeping the most recently saved entry for each key)
 * and trims the result to the bounded cap (default MAX_LYRIC_BOOKMARKS = 500).
 */
export function dedupeLyricBookmarks(
  bookmarks: readonly LyricBookmark[],
  max: number = MAX_LYRIC_BOOKMARKS,
): readonly LyricBookmark[] {
  const cap = normalizeCap(max);
  if (!Array.isArray(bookmarks) || bookmarks.length === 0 || cap === 0) {
    return [];
  }

  const byId = new Map<string, LyricBookmark>();
  for (const raw of bookmarks) {
    if (!raw || typeof raw !== "object") continue;
    const normalized = buildBookmark(raw, raw.savedAtMs);
    if (!normalized) continue;
    const existing = byId.get(normalized.id);
    if (!existing || normalized.savedAtMs >= existing.savedAtMs) {
      byId.set(normalized.id, normalized);
    }
  }

  const result = Array.from(byId.values());
  result.sort((a, b) => b.savedAtMs - a.savedAtMs);
  return result.length > cap ? result.slice(0, cap) : result;
}

/**
 * Saves a lyric bookmark to the front of the list (most-recent-first).
 * Deduplicates matching track/timestamp/quote entries, preserves whole-line quotes,
 * never mutates the input array, and enforces the bounded cap (default 500).
 */
export function saveLyricBookmark(
  bookmarks: readonly LyricBookmark[],
  input: SaveLyricBookmarkInput,
  max: number = MAX_LYRIC_BOOKMARKS,
): readonly LyricBookmark[] {
  const existing = Array.isArray(bookmarks) ? bookmarks : [];
  const cap = normalizeCap(max);
  const candidate = buildBookmark(input);
  if (!candidate) {
    return dedupeLyricBookmarks(existing, cap);
  }
  if (cap === 0) {
    return [];
  }

  const prior = existing.find((item) => item && item.id === candidate.id);
  const merged: LyricBookmark = prior
    ? {
        ...prior,
        ...candidate,
        artworkUrl: candidate.artworkUrl ?? prior.artworkUrl,
        album: candidate.album ?? prior.album,
        note: candidate.note ?? prior.note,
      }
    : candidate;

  const rest = existing.filter((item) => item && item.id !== merged.id);
  const next = [merged, ...rest];
  return next.length > cap ? next.slice(0, cap) : next;
}

/**
 * Removes a bookmark by id without mutating the input array.
 */
export function removeLyricBookmark(
  bookmarks: readonly LyricBookmark[],
  id: string,
): readonly LyricBookmark[] {
  if (!Array.isArray(bookmarks) || bookmarks.length === 0) return [];
  if (typeof id !== "string" || id.length === 0) return bookmarks.slice();
  return bookmarks.filter((item) => item && item.id !== id);
}

/**
 * Checks whether a lyric moment is already bookmarked using the deterministic dedupe key.
 */
export function isLyricBookmarked(
  bookmarks: readonly LyricBookmark[],
  input: LyricBookmarkKeyInput,
): boolean {
  if (!Array.isArray(bookmarks) || bookmarks.length === 0) return false;
  if (!input || typeof input !== "object") return false;
  const quote = normalizeLyricQuote(input.quote);
  if (quote.length === 0) return false;
  const key = lyricBookmarkDedupeKey(input);
  return bookmarks.some((item) => item && item.id === key);
}

function escapeMarkdownInline(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]")
    .replace(/`/g, "\\`");
}

/**
 * Exports bookmarked lyric moments in JSON, Markdown, or plain text format.
 */
export function exportLyricBookmarks(
  bookmarks: readonly LyricBookmark[],
  format: LyricBookmarkExportFormat = "markdown",
): string {
  const safeList = dedupeLyricBookmarks(bookmarks);

  if (format === "json") {
    return JSON.stringify(
      {
        version: 1,
        count: safeList.length,
        bookmarks: safeList,
      },
      null,
      2,
    );
  }

  if (format === "txt") {
    if (safeList.length === 0) return "";
    return safeList
      .map((item) => {
        const meta = [item.trackTitle, item.trackArtist].filter((s) => s.length > 0).join(" — ");
        const ts = formatBookmarkTimestamp(item.timestampMs);
        const header = meta.length > 0 ? `${meta} [${ts}]` : `[${ts}]`;
        const noteLine = item.note ? `\nNote: ${item.note}` : "";
        return `"${item.quote}"\n${header}${noteLine}`;
      })
      .join("\n\n");
  }

  // Default: "markdown"
  if (safeList.length === 0) return "# Preet Lyric Bookmarks\n\nNo bookmarks saved.";
  const sections = safeList.map((item) => {
    const meta = [item.trackTitle, item.trackArtist]
      .filter((s) => s.length > 0)
      .map(escapeMarkdownInline)
      .join(" — ");
    const ts = formatBookmarkTimestamp(item.timestampMs);
    const citation = meta.length > 0 ? `— ${meta} \`${ts}\`` : `— \`${ts}\``;
    const noteLine = item.note ? `\n\n_Note: ${escapeMarkdownInline(item.note)}_` : "";
    return `> ${escapeMarkdownInline(item.quote)}\n>\n> ${citation}${noteLine}`;
  });
  return `# Preet Lyric Bookmarks\n\n${sections.join("\n\n")}`;
}

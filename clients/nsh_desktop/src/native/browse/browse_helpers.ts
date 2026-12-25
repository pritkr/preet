import type { YtMusicTrack } from "../../live_media";

export interface ExploreItemInput {
  readonly videoId?: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly thumbnailUrl?: string;
}

export interface BrowseViewStateInput {
  readonly loading: boolean;
  readonly error?: string | null;
  readonly count: number;
}

export type BrowseViewState = "loading" | "error" | "empty" | "ready";

function cleanText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeForMatch(value: unknown): string {
  return cleanText(value).normalize("NFC").toLowerCase();
}

/**
 * Converts an Explore shelf item into a playable track.
 * Returns null when the item has no usable (non-empty, trimmed) videoId.
 */
export function exploreItemToTrack(
  item: ExploreItemInput,
  sectionTitle: string,
): YtMusicTrack | null {
  const videoId = cleanText(item.videoId);
  if (!videoId) return null;

  return {
    videoId,
    title: cleanText(item.title),
    artist: cleanText(item.subtitle) || "YouTube Music",
    album: cleanText(sectionTitle),
    durationText: "",
    durationMs: 0,
    thumbnailUrl: cleanText(item.thumbnailUrl),
  };
}

/**
 * Pure track filter over title, artist, and album.
 * Case-insensitive and Unicode/Devanagari-safe: NFC-normalizes text and uses
 * whole substring tokens (never character-slices or reorders combining marks).
 */
export function filterTracksPure(
  tracks: readonly YtMusicTrack[],
  query: string,
): YtMusicTrack[] {
  const normalizedQuery = normalizeForMatch(query);
  if (!normalizedQuery) return tracks.slice();

  const tokens = normalizedQuery.split(/\s+/u).filter((token) => token.length > 0);
  return tracks.filter((track) => {
    const haystack = [
      normalizeForMatch(track.title),
      normalizeForMatch(track.artist),
      normalizeForMatch(track.album),
    ].join(" ");
    return tokens.every((token) => haystack.includes(token));
  });
}

/**
 * Resolves the browse surface state.
 * Precedence: error > loading (only while no items exist) > empty > ready.
 * While refreshing with existing items, the view stays ready.
 */
export function selectBrowseViewState(input: BrowseViewStateInput): BrowseViewState {
  if (cleanText(input.error).length > 0) return "error";
  const count = Number.isFinite(input.count) ? input.count : 0;
  if (input.loading && count <= 0) return "loading";
  if (count <= 0) return "empty";
  return "ready";
}

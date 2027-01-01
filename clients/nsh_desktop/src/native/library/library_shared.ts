// Preet desktop v1 — shared constants, helpers, and row-windowing utils for Library views.
// Semantic tokens only; zero raw hex colors, zero runtime traps.

import type { PlaylistRecord, Track } from "../../model/v1_contracts";
import type { LibraryAlbum, LibraryViewProps } from "../v1_props";
import type { DownloadItem, LibraryArtist, LibrarySortKey } from "./library_model";
import { exportPlaylist, type PlaylistFormat } from "./playlist_io";

/** Initial visible row count per tab/list for instant 60fps tab switching. */
export const INITIAL_ROW_LIMIT = 60;
export const ROW_LIMIT_STEP = 60;
export const INITIAL_CARD_LIMIT = 36;
export const CARD_LIMIT_STEP = 36;

export const SORT_LABELS: Record<LibrarySortKey, string> = {
  recent: "Recent",
  title: "Title",
  artist: "Artist",
  album: "Album",
  duration: "Duration",
  track_count: "Tracks",
  name: "Name",
};

export const EMPTY_TRACKS: readonly Track[] = [];
export const EMPTY_ALBUMS: readonly LibraryAlbum[] = [];
export const EMPTY_PLAYLISTS: readonly PlaylistRecord[] = [];
export const EMPTY_ARTISTS: readonly LibraryArtist[] = [];
export const EMPTY_DOWNLOADS: readonly DownloadItem[] = [];
export const EMPTY_IDS: readonly string[] = [];

export const singleLine = { numberOfLines: 1, textOverflow: "ellipsis" as const };

export const clean = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object";

export const isValidTrack = (value: unknown): value is Track =>
  isRecord(value) && typeof value.videoId === "string" && value.videoId.trim().length > 0;

export const isValidPlaylist = (value: unknown): value is PlaylistRecord =>
  isRecord(value) && typeof value.id === "string" && value.id.trim().length > 0;

export const isValidDownload = (value: unknown): value is DownloadItem =>
  isRecord(value) &&
  typeof value.videoId === "string" &&
  value.videoId.trim().length > 0 &&
  isValidTrack(value.track);

export const horizontalPadding = (mode: LibraryViewProps["mode"]): number =>
  mode === "expanded" ? 32 : mode === "rail" ? 24 : 16;

export function playlistArtworks(playlist: PlaylistRecord): string[] {
  const tracks = playlist && Array.isArray(playlist.tracks) ? playlist.tracks : EMPTY_TRACKS;
  const urls: string[] = [];
  for (const tr of tracks) {
    if (!isRecord(tr)) continue;
    const url = clean(tr.artworkUrl);
    if (url && !urls.includes(url)) urls.push(url);
    if (urls.length >= 4) break;
  }
  return urls;
}

export type SafePlaylistExport =
  | {
      readonly ok: true;
      readonly format: PlaylistFormat;
      readonly content: string;
      readonly filename: string;
      readonly trackCount: number;
    }
  | { readonly ok: false; readonly error: string };

export function safeExportPlaylist(playlist: PlaylistRecord, format: PlaylistFormat): SafePlaylistExport {
  try {
    const result = exportPlaylist(playlist, format);
    return {
      ok: true,
      format: result.format,
      content: result.content,
      filename: result.filename,
      trackCount: result.trackCount,
    };
  } catch {
    return { ok: false, error: "Couldn't prepare this playlist export. Try again." };
  }
}

export interface WindowedList<T> {
  readonly items: readonly T[];
  readonly total: number;
  readonly remaining: number;
  readonly hasMore: boolean;
}

/** Bounds rendered rows/cards while preserving total count for explicit progressive reveal. */
export function sliceWithMore<T>(items: readonly T[], limit: number): WindowedList<T> {
  const safeItems = Array.isArray(items) ? items : ([] as readonly T[]);
  const safeLimit = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : INITIAL_ROW_LIMIT;
  const total = safeItems.length;
  if (total <= safeLimit) {
    return { items: safeItems, total, remaining: 0, hasMore: false };
  }
  return {
    items: safeItems.slice(0, safeLimit),
    total,
    remaining: total - safeLimit,
    hasMore: true,
  };
}

// Preet desktop — pure helpers for the compact floating mini player.
// Pure TypeScript: zero "nsh" imports, zero "node:*" imports, zero raw color literals.

import type { Track } from "../../model/player_model";

/**
 * Title shown in the mini player: the trimmed track title. A missing or
 * malformed track yields "Not playing", and a blank title yields
 * "Untitled track".
 */
export function formatMiniTitle(track: Track | null | undefined): string {
  if (!track || typeof track !== "object") return "Not playing";
  const title = typeof track.title === "string" ? track.title.trim() : "";
  return title.length > 0 ? title : "Untitled track";
}

/**
 * Subtitle shown under the mini-player title: the trimmed artist name.
 * An empty or missing track yields "", and a track without an artist yields
 * "Unknown artist" (matching the Now Playing stage).
 */
export function formatMiniSubtitle(track: Track | null | undefined): string {
  if (!track || typeof track !== "object") return "";
  const artist = typeof track.artist === "string" ? track.artist.trim() : "";
  return artist.length > 0 ? artist : "Unknown artist";
}

/**
 * The mini player is only shown while a track is loaded and the full Now
 * Playing stage is closed.
 */
export function shouldShowMiniPlayer(
  track: Track | null | undefined,
  nowPlayingOpen: boolean,
): boolean {
  if (track == null || typeof track !== "object") return false;
  return nowPlayingOpen !== true;
}

/**
 * Clamps a playback position into [0, durationMs]. Non-finite positions are
 * treated as 0; a missing, zero, negative or non-finite duration is unknown
 * and yields 0.
 */
export function clampMiniPosition(positionMs: number, durationMs: number): number {
  const position = typeof positionMs === "number" && Number.isFinite(positionMs) ? positionMs : 0;
  if (typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs <= 0) {
    return 0;
  }
  if (position <= 0) return 0;
  if (position >= durationMs) return durationMs;
  return position;
}

/**
 * Playback progress ratio in [0, 1] for the thin mini-player hairline.
 * Unknown durations and non-finite values yield 0.
 */
export function miniProgressRatio(positionMs: number, durationMs: number): number {
  if (typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs <= 0) {
    return 0;
  }
  const position = clampMiniPosition(positionMs, durationMs);
  if (position <= 0) return 0;
  const ratio = position / durationMs;
  if (!Number.isFinite(ratio)) return 0;
  if (ratio <= 0) return 0;
  if (ratio >= 1) return 1;
  return ratio;
}

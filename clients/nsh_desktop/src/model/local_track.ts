// Pure local-library domain model for Preet's NSH desktop client.
// Zero "nsh" imports, zero "node:*" imports, zero raw color literals.

import type { Track } from "./player_model";

export const SUPPORTED_LOCAL_AUDIO_EXTENSIONS = [".mp3", ".m4a", ".flac", ".ogg", ".wav", ".opus"] as const;

export type LocalAudioExtension = (typeof SUPPORTED_LOCAL_AUDIO_EXTENSIONS)[number];

export type LocalMetadataSource = "id3v1" | "mp4" | "filename";

export interface LocalTrack {
  readonly id: string;
  readonly path: string;
  readonly extension: LocalAudioExtension;
  readonly title: string;
  readonly artist: string;
  readonly album?: string;
  readonly year?: number;
  readonly trackNumber?: number;
  readonly sizeBytes: number;
  readonly mtimeMs: number;
  readonly metadataSource: LocalMetadataSource;
}

const UNKNOWN_ARTIST = "Unknown Artist";
const UNTITLED_TITLE = "Untitled";
const WINDOWS_DRIVE_PREFIX = /^([A-Za-z]:)(?:\/|$)/;
const EXTENSION_SUFFIX = /\.[A-Za-z0-9]{1,8}$/;
const LEADING_TRACK_WITH_DELIMITER = /^(\d{1,3})\s*[-.]\s+(.+)$/;
const LEADING_TRACK_WITH_SPACE = /^(\d{1,3})\s+(.+)$/;

function isLocalAudioExtension(extension: string): extension is LocalAudioExtension {
  return (SUPPORTED_LOCAL_AUDIO_EXTENSIONS as readonly string[]).includes(extension);
}

function stripQueryAndHash(value: string): string {
  const queryIndex = value.indexOf("?");
  const hashIndex = value.indexOf("#");
  let cutIndex = -1;
  if (queryIndex >= 0) cutIndex = queryIndex;
  if (hashIndex >= 0 && (cutIndex < 0 || hashIndex < cutIndex)) cutIndex = hashIndex;
  return cutIndex >= 0 ? value.slice(0, cutIndex) : value;
}

export function getAudioExtension(filePath: string): LocalAudioExtension | null {
  if (typeof filePath !== "string") return null;
  const candidate = stripQueryAndHash(filePath).trim();
  if (candidate.length === 0) return null;
  const lastSeparator = Math.max(candidate.lastIndexOf("/"), candidate.lastIndexOf("\\"));
  const lastDot = candidate.lastIndexOf(".");
  if (lastDot <= lastSeparator + 1 || lastDot === candidate.length - 1) return null;
  const extension = candidate.slice(lastDot).toLowerCase();
  return isLocalAudioExtension(extension) ? extension : null;
}

export function isSupportedAudioExtension(extOrPath: string): boolean {
  if (typeof extOrPath !== "string") return false;
  const trimmed = extOrPath.trim();
  if (trimmed.length === 0) return false;
  if (getAudioExtension(trimmed) !== null) return true;
  const candidate = trimmed.startsWith(".") ? trimmed : `.${trimmed}`;
  return isLocalAudioExtension(candidate.toLowerCase());
}

export function normalizeLocalPath(rawPath: string): string {
  if (typeof rawPath !== "string") return "";
  const unified = rawPath.trim().replace(/\\/g, "/");
  if (unified.length === 0) return "";

  let drivePrefix = "";
  let remainder = unified;
  const driveMatch = WINDOWS_DRIVE_PREFIX.exec(unified);
  if (driveMatch) {
    drivePrefix = driveMatch[1];
    remainder = unified.slice(drivePrefix.length);
  }

  const hasRoot = remainder.startsWith("/");
  const isAbsolute = drivePrefix.length > 0 || hasRoot;
  const resolved: string[] = [];
  for (const segment of remainder.split("/")) {
    if (segment.length === 0 || segment === ".") continue;
    if (segment === "..") {
      if (resolved.length > 0 && resolved[resolved.length - 1] !== "..") {
        resolved.pop();
      } else if (!isAbsolute) {
        resolved.push("..");
      }
      continue;
    }
    resolved.push(segment);
  }

  if (drivePrefix.length > 0) {
    return resolved.length === 0 ? `${drivePrefix}/` : `${drivePrefix}/${resolved.join("/")}`;
  }
  if (hasRoot) {
    return resolved.length === 0 ? "/" : `/${resolved.join("/")}`;
  }
  return resolved.length === 0 ? "." : resolved.join("/");
}

function extractBasename(filePath: string): string {
  const lastSeparator = Math.max(filePath.lastIndexOf("/"), filePath.lastIndexOf("\\"));
  return filePath.slice(lastSeparator + 1);
}

function normalizeFilenameStem(basename: string): string {
  let stem = basename.replace(EXTENSION_SUFFIX, "");
  if (stem.length > 0 && !/\s/.test(stem) && stem.includes("_")) {
    stem = stem.replace(/_/g, " ");
  }
  return stem.replace(/\s+/g, " ").trim();
}

function parseTrackNumber(value: string): number | undefined {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 1 || parsed > 999) return undefined;
  return parsed;
}

function splitArtistTitle(value: string): { artist: string; title: string } | null {
  const separatorIndex = value.indexOf(" - ");
  if (separatorIndex <= 0) return null;
  const artist = value.slice(0, separatorIndex).trim();
  const title = value.slice(separatorIndex + 3).trim();
  if (artist.length === 0 || title.length === 0) return null;
  return { artist, title };
}

export function parseFilenameMetadata(filePath: string): { title: string; artist: string; trackNumber?: number } {
  const rawPath = typeof filePath === "string" ? filePath : "";
  const cleaned = normalizeFilenameStem(extractBasename(rawPath));
  if (cleaned.length === 0) return { title: UNTITLED_TITLE, artist: UNKNOWN_ARTIST };

  const delimited = LEADING_TRACK_WITH_DELIMITER.exec(cleaned);
  if (delimited) {
    const trackNumber = parseTrackNumber(delimited[1]);
    const remainder = delimited[2].trim();
    if (trackNumber !== undefined && remainder.length > 0) {
      const split = splitArtistTitle(remainder);
      if (split) return { title: split.title, artist: split.artist, trackNumber };
      return { title: remainder, artist: UNKNOWN_ARTIST, trackNumber };
    }
  }

  const spaced = LEADING_TRACK_WITH_SPACE.exec(cleaned);
  if (spaced) {
    const trackNumber = parseTrackNumber(spaced[1]);
    const remainder = spaced[2].trim();
    if (trackNumber !== undefined && remainder.length > 0) {
      const split = splitArtistTitle(remainder);
      if (split) return { title: split.title, artist: split.artist, trackNumber };
    }
  }

  const split = splitArtistTitle(cleaned);
  if (split) return { title: split.title, artist: split.artist };

  return { title: cleaned, artist: UNKNOWN_ARTIST };
}

export function toPlaybackTrack(local: LocalTrack): Track {
  const track: Track = {
    videoId: local.id,
    title: local.title,
    artist: local.artist,
  };
  if (local.album !== undefined) track.album = local.album;
  return track;
}

function compareCaseInsensitive(left: string, right: string): number {
  const normalizedLeft = left.toLowerCase();
  const normalizedRight = right.toLowerCase();
  if (normalizedLeft < normalizedRight) return -1;
  if (normalizedLeft > normalizedRight) return 1;
  return 0;
}

export function sortLocalTracks(tracks: readonly LocalTrack[]): LocalTrack[] {
  return [...tracks].sort((left, right) => {
    const artistOrder = compareCaseInsensitive(left.artist, right.artist);
    if (artistOrder !== 0) return artistOrder;

    const albumOrder = compareCaseInsensitive(left.album ?? "", right.album ?? "");
    if (albumOrder !== 0) return albumOrder;

    const leftTrackNumber = left.trackNumber ?? Number.POSITIVE_INFINITY;
    const rightTrackNumber = right.trackNumber ?? Number.POSITIVE_INFINITY;
    if (leftTrackNumber !== rightTrackNumber) return leftTrackNumber - rightTrackNumber;

    const titleOrder = compareCaseInsensitive(left.title, right.title);
    if (titleOrder !== 0) return titleOrder;

    if (left.id < right.id) return -1;
    if (left.id > right.id) return 1;
    return 0;
  });
}

export function filterLocalTracks(tracks: readonly LocalTrack[], query: string): LocalTrack[] {
  const needle = (typeof query === "string" ? query : "").trim().toLowerCase();
  if (needle.length === 0) return [...tracks];

  return tracks.filter((track) => {
    if (track.title.toLowerCase().includes(needle)) return true;
    if (track.artist.toLowerCase().includes(needle)) return true;
    if ((track.album ?? "").toLowerCase().includes(needle)) return true;
    return track.path.toLowerCase().includes(needle);
  });
}

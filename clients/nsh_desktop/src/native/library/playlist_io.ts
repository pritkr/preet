// Pure Preet desktop playlist import/export helpers.
// Zero "nsh" imports, zero node imports, zero runtime traps on untrusted input.

import type { PlaylistRecord, Track } from "../../model/v1_contracts";

export type PlaylistFormat = "m3u8" | "json";

export type PlaylistExportFormat = "m3u8" | "json";

export interface PlaylistImportPreview {
  readonly name: string;
  readonly format: PlaylistExportFormat;
  readonly tracks: readonly Track[];
  readonly duplicateCount: number;
  readonly skippedLines: number;
  readonly warnings: readonly string[];
}

export interface PlaylistExportResult {
  readonly ok: true;
  readonly format: PlaylistFormat;
  readonly content: string;
  readonly filename: string;
  readonly trackCount: number;
}

export interface PlaylistParseFailure {
  readonly line: number;
  readonly reason: string;
  readonly raw?: string;
}

export type PlaylistImportResult =
  | {
      readonly ok: true;
      readonly format: PlaylistFormat;
      readonly name: string;
      readonly tracks: Track[];
      readonly rejected: readonly PlaylistParseFailure[];
    }
  | {
      readonly ok: false;
      readonly format: PlaylistFormat | "unknown";
      readonly error: string;
      readonly rejected: readonly PlaylistParseFailure[];
    };

export interface SerializedPlaylistJson {
  readonly schema: "preet.playlist.v1";
  readonly version: 1;
  readonly format: "preet-playlist";
  readonly name: string;
  readonly updatedAtMs: number;
  readonly exportedAtMs: number;
  readonly tracks: readonly Track[];
}

const MAX_PAYLOAD_BYTES = 2 * 1024 * 1024;
const MAX_TRACKS = 5000;
const MAX_IMPORT_TRACKS = 2000;
const MAX_REF_LEN = 2048;
const MAX_FILENAME_BASE_LEN = 64;
const MAX_REJECTED = 1000;
const MAX_TRACK_TITLE_LEN = 500;
const MAX_TRACK_ARTIST_LEN = 300;
const MAX_TRACK_META_LEN = 200;
const MAX_PLAYLIST_NAME_LEN = 200;
const DEFAULT_PLAYLIST_NAME = "Imported Playlist";
const DEFAULT_TRACK_TITLE = "Unknown Title";
const DEFAULT_TRACK_ARTIST = "Unknown Artist";

const textEncoder = new TextEncoder();

function isControlCode(code: number): boolean {
  return code < 0x20 || code === 0x7f;
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    if (isControlCode(value.charCodeAt(i))) return true;
  }
  return false;
}

function cleanInline(value: unknown, maxLen: number): string {
  if (typeof value !== "string") return "";
  const cleaned = value.replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
  if (cleaned.length <= maxLen) return cleaned;
  return cleaned.slice(0, maxLen).trim();
}

function isSafeHttpUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (value.length === 0 || value.length > MAX_REF_LEN) return false;
  if (hasControlChar(value) || /\s/.test(value)) return false;
  if (!/^https?:\/\//i.test(value)) return false;
  const rest = value.slice(value.indexOf("://") + 3);
  if (rest.length === 0 || rest.startsWith("/")) return false;
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    if (url.hostname.length === 0) return false;
  } catch {
    return false;
  }
  return true;
}

function isBareSafeId(value: string): boolean {
  if (value.length === 0 || value.length > MAX_REF_LEN) return false;
  if (!/^[A-Za-z0-9_.-]+$/.test(value)) return false;
  if (value.includes("..")) return false;
  return true;
}

export function isSafePlaylistRef(raw: string): boolean {
  if (typeof raw !== "string") return false;
  if (raw.length === 0 || raw.length > MAX_REF_LEN) return false;
  if (raw.trim().length === 0) return false;
  if (raw !== raw.trim()) return false;
  if (hasControlChar(raw)) return false;
  if (/\s/.test(raw)) return false;

  // Reject path traversal, raw or URL-encoded (case-insensitive).
  if (raw.includes("..")) return false;
  if (/%2e/i.test(raw)) return false;

  const schemeMatch = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(raw);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    if (scheme === "http" || scheme === "https") {
      if (!/^https?:\/\//i.test(raw)) return false;
      return isSafeHttpUrl(raw);
    }
    if (scheme === "preet") {
      if (!raw.startsWith("preet:track:")) return false;
      const id = raw.slice("preet:track:".length);
      return isBareSafeId(id);
    }
    // file:, javascript:, data:, vbscript:, blob:, ftp:, Windows drive letters, etc.
    return false;
  }

  // Non-URL refs must not contain path separators, UNC prefixes, or drive letters.
  if (raw.includes("/") || raw.includes("\\")) return false;
  if (/^[A-Za-z]:/.test(raw)) return false;
  if (!/^[A-Za-z0-9_.:-]+$/.test(raw)) return false;
  if (raw.includes("..")) return false;
  return true;
}

function stripFilenameDanger(input: string): string {
  let value = typeof input === "string" ? input : "";
  value = value.replace(/[\u0000-\u001f\u007f]/g, " ");
  value = value.replace(/[\/\\]/g, " ");
  while (value.includes("..")) value = value.replace(/\.\./g, ".");
  value = value.replace(/[<>:"|?*]/g, " ");
  value = value.replace(/\s+/g, " ").trim();
  value = value.replace(/^[.\s]+|[.\s]+$/g, "");
  if (value.length > MAX_FILENAME_BASE_LEN) value = value.slice(0, MAX_FILENAME_BASE_LEN);
  value = value.replace(/^[.\s]+|[.\s]+$/g, "");
  return value.length > 0 ? value : "playlist";
}

export function sanitizePlaylistFilename(name: string, format: PlaylistFormat): string {
  const base = stripFilenameDanger(name);
  const ext = format === "json" ? ".json" : ".m3u8";
  return base + ext;
}

function cleanPlaylistName(name: unknown, fallback: string = DEFAULT_PLAYLIST_NAME): string {
  const cleaned = cleanInline(name, MAX_PLAYLIST_NAME_LEN);
  if (cleaned.length > 0) return cleaned;
  const fallbackCleaned = cleanInline(fallback, MAX_PLAYLIST_NAME_LEN);
  return fallbackCleaned.length > 0 ? fallbackCleaned : DEFAULT_PLAYLIST_NAME;
}

function roundExportDuration(durationSec: unknown): number {
  if (typeof durationSec !== "number" || !Number.isFinite(durationSec) || durationSec < 0) return -1;
  return Math.round(durationSec);
}

function toExportedTrack(track: Track): Track | null {
  if (!track || typeof track !== "object") return null;
  if (typeof track.videoId !== "string" || !isSafePlaylistRef(track.videoId)) return null;
  const out: Track = {
    videoId: track.videoId,
    title: cleanInline(track.title, MAX_TRACK_TITLE_LEN) || DEFAULT_TRACK_TITLE,
    artist: cleanInline(track.artist, MAX_TRACK_ARTIST_LEN) || DEFAULT_TRACK_ARTIST,
  };
  const artistId = cleanInline(track.artistId, MAX_TRACK_META_LEN);
  if (artistId.length > 0) out.artistId = artistId;
  const album = cleanInline(track.album, MAX_TRACK_META_LEN);
  if (album.length > 0) out.album = album;
  const albumId = cleanInline(track.albumId, MAX_TRACK_META_LEN);
  if (albumId.length > 0) out.albumId = albumId;
  if (
    typeof track.durationSec === "number" &&
    Number.isFinite(track.durationSec) &&
    track.durationSec >= 0
  ) {
    out.durationSec = track.durationSec;
  }
  if (isSafeHttpUrl(track.artworkUrl)) out.artworkUrl = track.artworkUrl;
  return out;
}

function playlistTracks(playlist: PlaylistRecord): readonly Track[] {
  if (!playlist || typeof playlist !== "object") return [];
  return Array.isArray(playlist.tracks) ? playlist.tracks : [];
}

export function exportPlaylistM3U8(playlist: PlaylistRecord): PlaylistExportResult {
  const name = cleanPlaylistName(playlist?.name, "playlist");
  const lines: string[] = ["#EXTM3U", `#PLAYLIST:${name}`];
  let trackCount = 0;
  for (const track of playlistTracks(playlist)) {
    const safe = toExportedTrack(track);
    if (!safe) continue;
    const duration = roundExportDuration(safe.durationSec);
    lines.push(`#EXTINF:${duration},${safe.artist} - ${safe.title}`);
    lines.push(`https://music.youtube.com/watch?v=${encodeURIComponent(safe.videoId)}`);
    trackCount += 1;
  }
  return {
    ok: true,
    format: "m3u8",
    content: lines.join("\n") + "\n",
    filename: sanitizePlaylistFilename(playlist?.name ?? "", "m3u8"),
    trackCount,
  };
}

export function exportPlaylistJson(playlist: PlaylistRecord): PlaylistExportResult {
  const tracks: Track[] = [];
  for (const track of playlistTracks(playlist)) {
    const safe = toExportedTrack(track);
    if (safe) tracks.push(safe);
  }
  const payload: SerializedPlaylistJson = {
    schema: "preet.playlist.v1",
    version: 1,
    format: "preet-playlist",
    name: cleanPlaylistName(playlist?.name, "playlist"),
    updatedAtMs:
      typeof playlist?.updatedAtMs === "number" && Number.isFinite(playlist.updatedAtMs)
        ? playlist.updatedAtMs
        : 0,
    exportedAtMs: Date.now(),
    tracks,
  };
  return {
    ok: true,
    format: "json",
    content: JSON.stringify(payload, null, 2),
    filename: sanitizePlaylistFilename(playlist?.name ?? "", "json"),
    trackCount: tracks.length,
  };
}

export function exportPlaylist(playlist: PlaylistRecord, format: PlaylistFormat): PlaylistExportResult {
  return format === "json" ? exportPlaylistJson(playlist) : exportPlaylistM3U8(playlist);
}

function failImport(
  format: PlaylistFormat | "unknown",
  error: string,
  rejected: readonly PlaylistParseFailure[] = [],
): PlaylistImportResult {
  return { ok: false, format, error, rejected };
}

function checkPayload(text: string): string | null {
  if (typeof text !== "string") return "Playlist input must be a string";
  if (text.length > MAX_PAYLOAD_BYTES) return `Playlist exceeds maximum size of ${MAX_PAYLOAD_BYTES} bytes`;
  let bytes: number;
  try {
    bytes = textEncoder.encode(text).length;
  } catch {
    return "Playlist input could not be read";
  }
  if (bytes > MAX_PAYLOAD_BYTES) {
    return `Playlist exceeds maximum size of ${MAX_PAYLOAD_BYTES} bytes`;
  }
  return null;
}

function extractVideoIdFromRef(raw: string): string | null {
  if (!isSafePlaylistRef(raw)) return null;
  if (/^https?:\/\//i.test(raw)) {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      return null;
    }
    const host = url.hostname.toLowerCase();
    if (host === "youtu.be" || host === "www.youtu.be") {
      const segments = url.pathname.split("/").filter((s) => s.length > 0);
      const id = segments.length === 1 ? segments[0] : "";
      return isBareSafeId(id) ? id : null;
    }
    if (
      host === "youtube.com" ||
      host === "www.youtube.com" ||
      host === "music.youtube.com" ||
      host === "m.youtube.com"
    ) {
      if (url.pathname === "/watch" || url.pathname === "/watch/") {
        const id = url.searchParams.get("v");
        if (id && isSafePlaylistRef(id)) return id;
      }
      return null;
    }
    return null;
  }
  if (raw.startsWith("preet:track:")) {
    const id = raw.slice("preet:track:".length);
    return isBareSafeId(id) ? id : null;
  }
  return isBareSafeId(raw) ? raw : null;
}

interface PendingExtInf {
  durationSec?: number;
  artist: string;
  title: string;
}

function parseExtInf(line: string): PendingExtInf | null {
  const body = line.slice("#EXTINF:".length);
  const comma = body.indexOf(",");
  if (comma < 0) return null;
  const durRaw = body.slice(0, comma).trim();
  const meta = body.slice(comma + 1).trim();
  let durationSec: number | undefined;
  if (durRaw.length > 0) {
    const parsed = Number(durRaw);
    if (Number.isFinite(parsed) && parsed >= 0) durationSec = parsed;
  }
  if (meta.length === 0) return { durationSec, artist: DEFAULT_TRACK_ARTIST, title: DEFAULT_TRACK_TITLE };
  const sep = meta.indexOf(" - ");
  if (sep >= 0) {
    const artist = meta.slice(0, sep).trim() || DEFAULT_TRACK_ARTIST;
    const title = meta.slice(sep + 3).trim() || DEFAULT_TRACK_TITLE;
    return { durationSec, artist, title };
  }
  return { durationSec, artist: DEFAULT_TRACK_ARTIST, title: meta };
}

export function parsePlaylistM3U8(text: string, fallbackName?: string): PlaylistImportResult {
  const payloadError = checkPayload(text);
  if (payloadError) return failImport("m3u8", payloadError);
  const source = text.replace(/^\ufeff/, "");
  const splitLines = source.split(/\r\n|\r|\n/);
  const rejected: PlaylistParseFailure[] = [];
  const tracks: Track[] = [];
  let headerName: string | null = null;
  let pending: PendingExtInf | null = null;

  for (let i = 0; i < splitLines.length; i += 1) {
    const rawLine = splitLines[i] ?? "";
    const line = rawLine.trim();
    const lineNo = i + 1;
    if (line.length === 0) continue;
    if (line.startsWith("#")) {
      if (line.startsWith("#EXTINF:")) {
        pending = parseExtInf(line);
      } else if (line.startsWith("#PLAYLIST:")) {
        const namePart = cleanInline(line.slice("#PLAYLIST:".length), MAX_PLAYLIST_NAME_LEN);
        if (namePart.length > 0 && headerName === null) headerName = namePart;
      }
      continue;
    }
    if (tracks.length >= MAX_TRACKS) {
      if (rejected.length < MAX_REJECTED) {
        rejected.push({
          line: lineNo,
          reason: `Track limit of ${MAX_TRACKS} exceeded`,
          raw: line.slice(0, 120),
        });
      }
      break;
    }
    const videoId = extractVideoIdFromRef(line);
    if (!videoId) {
      if (rejected.length < MAX_REJECTED) {
        rejected.push({
          line: lineNo,
          reason: "Unsafe or unsupported media reference",
          raw: line.slice(0, 120),
        });
      }
      pending = null;
      continue;
    }
    const info = pending ?? { artist: DEFAULT_TRACK_ARTIST, title: DEFAULT_TRACK_TITLE };
    const track: Track = {
      videoId,
      title: cleanInline(info.title, MAX_TRACK_TITLE_LEN) || DEFAULT_TRACK_TITLE,
      artist: cleanInline(info.artist, MAX_TRACK_ARTIST_LEN) || DEFAULT_TRACK_ARTIST,
    };
    if (info.durationSec !== undefined) track.durationSec = info.durationSec;
    tracks.push(track);
    pending = null;
  }
  if (tracks.length === 0 && rejected.length > 0) {
    return failImport("m3u8", `No valid tracks found (${rejected.length} rejected)`, rejected);
  }
  return {
    ok: true,
    format: "m3u8",
    name: headerName ?? cleanPlaylistName(fallbackName),
    tracks,
    rejected,
  };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function ownString(obj: Record<string, unknown>, key: string): string | undefined {
  if (!Object.prototype.hasOwnProperty.call(obj, key)) return undefined;
  const value = obj[key];
  return typeof value === "string" ? value : undefined;
}

function ownNumber(obj: Record<string, unknown>, key: string): number | undefined | "invalid" {
  if (!Object.prototype.hasOwnProperty.call(obj, key)) return undefined;
  const value = obj[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return "invalid";
  return value;
}

function parseJsonTrack(raw: unknown): { track: Track } | { reason: string; raw?: string } {
  if (!isPlainRecord(raw)) return { reason: "Track entry must be an object" };
  const videoIdRaw = Object.prototype.hasOwnProperty.call(raw, "videoId") ? raw.videoId : undefined;
  if (typeof videoIdRaw !== "string") return { reason: "Track videoId must be a string" };
  if (!isSafePlaylistRef(videoIdRaw)) {
    return { reason: "Unsafe or unsupported track videoId", raw: videoIdRaw.slice(0, 120) };
  }
  const titleRaw = Object.prototype.hasOwnProperty.call(raw, "title") ? raw.title : undefined;
  if (titleRaw !== undefined && titleRaw !== null && typeof titleRaw !== "string") {
    return { reason: "Track title must be a string", raw: videoIdRaw.slice(0, 120) };
  }
  const artistRaw = Object.prototype.hasOwnProperty.call(raw, "artist") ? raw.artist : undefined;
  if (artistRaw !== undefined && artistRaw !== null && typeof artistRaw !== "string") {
    return { reason: "Track artist must be a string", raw: videoIdRaw.slice(0, 120) };
  }
  const durationSec = ownNumber(raw, "durationSec");
  if (durationSec === "invalid") {
    return { reason: "Track durationSec must be a non-negative finite number", raw: videoIdRaw.slice(0, 120) };
  }
  const track: Track = {
    videoId: videoIdRaw,
    title: cleanInline(titleRaw, MAX_TRACK_TITLE_LEN) || DEFAULT_TRACK_TITLE,
    artist: cleanInline(artistRaw, MAX_TRACK_ARTIST_LEN) || DEFAULT_TRACK_ARTIST,
  };
  const artistId = cleanInline(ownString(raw, "artistId"), MAX_TRACK_META_LEN);
  if (artistId.length > 0) track.artistId = artistId;
  const album = cleanInline(ownString(raw, "album"), MAX_TRACK_META_LEN);
  if (album.length > 0) track.album = album;
  const albumId = cleanInline(ownString(raw, "albumId"), MAX_TRACK_META_LEN);
  if (albumId.length > 0) track.albumId = albumId;
  if (durationSec !== undefined) track.durationSec = durationSec;
  const artworkUrl = ownString(raw, "artworkUrl");
  if (artworkUrl !== undefined && isSafeHttpUrl(artworkUrl)) track.artworkUrl = artworkUrl;
  return { track };
}

export function parsePlaylistJson(text: string, fallbackName?: string): PlaylistImportResult {
  const payloadError = checkPayload(text);
  if (payloadError) return failImport("json", payloadError);
  const source = text.replace(/^\ufeff/, "");
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    return failImport("json", "Invalid JSON playlist");
  }

  let name = cleanPlaylistName(fallbackName);
  let rawTracks: unknown[];
  if (Array.isArray(parsed)) {
    rawTracks = parsed;
  } else if (isPlainRecord(parsed)) {
    if (typeof parsed.name === "string") {
      const cleaned = cleanInline(parsed.name, MAX_PLAYLIST_NAME_LEN);
      if (cleaned.length > 0) name = cleaned;
    }
    if (!Array.isArray(parsed.tracks)) {
      return failImport("json", "Playlist JSON is missing a tracks array");
    }
    rawTracks = parsed.tracks;
  } else {
    return failImport("json", "Playlist JSON must be an object or array");
  }

  const tracks: Track[] = [];
  const rejected: PlaylistParseFailure[] = [];
  for (let i = 0; i < rawTracks.length; i += 1) {
    if (tracks.length >= MAX_TRACKS) {
      rejected.push({
        line: i + 1,
        reason: `Track limit of ${MAX_TRACKS} exceeded`,
      });
      break;
    }
    const parsedTrack = parseJsonTrack(rawTracks[i]);
    if ("reason" in parsedTrack) {
      if (rejected.length < MAX_REJECTED) {
        rejected.push({
          line: i + 1,
          reason: parsedTrack.reason,
          ...(parsedTrack.raw !== undefined ? { raw: parsedTrack.raw } : {}),
        });
      }
      continue;
    }
    tracks.push(parsedTrack.track);
  }

  if (tracks.length === 0 && rejected.length > 0) {
    return failImport("json", `No valid tracks found (${rejected.length} rejected)`, rejected);
  }
  return {
    ok: true,
    format: "json",
    name,
    tracks,
    rejected,
  };
}

export function parsePlaylistText(
  text: string,
  fallbackName?: string,
  formatHint?: PlaylistFormat,
): PlaylistImportResult {
  if (typeof text !== "string") {
    return failImport(formatHint ?? "unknown", "Playlist input must be a string");
  }
  const payloadError = checkPayload(text);
  if (payloadError) {
    return failImport(formatHint ?? "unknown", payloadError);
  }
  const trimmed = text.replace(/^\ufeff/, "").trim();
  if (trimmed.length === 0) {
    return failImport(formatHint ?? "unknown", "Playlist input is empty");
  }
  const detected: PlaylistFormat =
    formatHint ?? (trimmed.startsWith("{") || trimmed.startsWith("[") ? "json" : "m3u8");
  return detected === "json"
    ? parsePlaylistJson(text, fallbackName)
    : parsePlaylistM3U8(text, fallbackName);
}

function toExistingIdSet(
  existingVideoIds?: readonly string[] | ReadonlySet<string>,
): Set<string> {
  const ids = new Set<string>();
  if (!existingVideoIds) return ids;
  if (existingVideoIds instanceof Set) {
    for (const id of existingVideoIds) {
      if (typeof id === "string") ids.add(id);
    }
    return ids;
  }
  if (Array.isArray(existingVideoIds)) {
    for (const id of existingVideoIds) {
      if (typeof id === "string") ids.add(id);
    }
  }
  return ids;
}

export function parsePlaylistImport(
  rawText: string,
  existingVideoIds?: readonly string[] | ReadonlySet<string>,
  fallbackName?: string,
  formatHint?: PlaylistExportFormat,
): PlaylistImportPreview {
  const parsed = parsePlaylistText(rawText, fallbackName, formatHint);
  const skippedLines = parsed.rejected.length;
  const warnings: string[] = [];

  if (!parsed.ok) {
    warnings.push(parsed.error.length > 0 ? parsed.error : "Playlist could not be parsed");
    if (skippedLines > 0) warnings.push(`Skipped ${skippedLines} invalid line(s)`);
    return {
      name: cleanPlaylistName(fallbackName),
      format: parsed.format === "json" ? "json" : "m3u8",
      tracks: [],
      duplicateCount: 0,
      skippedLines,
      warnings,
    };
  }

  const existing = toExistingIdSet(existingVideoIds);
  const seen = new Set<string>(existing);
  const unique: Track[] = [];
  let duplicateCount = 0;
  for (const track of parsed.tracks) {
    const id = track.videoId;
    if (seen.has(id)) {
      duplicateCount += 1;
      continue;
    }
    seen.add(id);
    unique.push(track);
  }

  let tracks: Track[] = unique;
  if (unique.length > MAX_IMPORT_TRACKS) {
    tracks = unique.slice(0, MAX_IMPORT_TRACKS);
    warnings.push(`Playlist truncated to ${MAX_IMPORT_TRACKS} tracks`);
  }
  if (skippedLines > 0) warnings.push(`Skipped ${skippedLines} invalid line(s)`);
  if (duplicateCount > 0) warnings.push(`Removed ${duplicateCount} duplicate track(s)`);

  return {
    name: parsed.name,
    format: parsed.format === "json" ? "json" : "m3u8",
    tracks,
    duplicateCount,
    skippedLines,
    warnings,
  };
}

export function canMoveTrack(index: number, length: number, direction: "up" | "down"): boolean {
  if (!Number.isInteger(index) || !Number.isInteger(length)) return false;
  if (length <= 0 || index < 0 || index >= length) return false;
  if (direction === "up") return index > 0;
  if (direction === "down") return index < length - 1;
  return false;
}

export function moveTrackByIndex(
  tracks: readonly Track[],
  fromIndex: number,
  toIndex: number,
): Track[] {
  const list = Array.isArray(tracks) ? Array.from(tracks) : [];
  const length = list.length;
  if (length === 0) return list;
  if (!Number.isInteger(fromIndex) || !Number.isInteger(toIndex)) return list;
  if (fromIndex < 0 || fromIndex >= length || toIndex < 0 || toIndex >= length) return list;
  if (fromIndex === toIndex) return list;
  const moved = list[fromIndex];
  if (moved === undefined) return list;
  list.splice(fromIndex, 1);
  list.splice(toIndex, 0, moved);
  return list;
}

export function moveTrackStep(
  tracks: readonly Track[],
  index: number,
  direction: "up" | "down",
): Track[] {
  const list = Array.isArray(tracks) ? Array.from(tracks) : [];
  if (direction !== "up" && direction !== "down") return list;
  if (!canMoveTrack(index, list.length, direction)) return list;
  return moveTrackByIndex(list, index, direction === "up" ? index - 1 : index + 1);
}

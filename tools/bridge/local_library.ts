// Local audio library scanner and metadata reader for Preet's NSH desktop bridge.
// Pure Bun/Node built-ins only; no server is started on import and untrusted
// file bytes are always parsed defensively (zero uncaught traps).

import { createHash } from "node:crypto";
import {
  closeSync,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  readdirSync,
  realpathSync,
  statSync,
  type Stats,
} from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";

import {
  SUPPORTED_LOCAL_AUDIO_EXTENSIONS,
  getAudioExtension,
  normalizeLocalPath,
  parseFilenameMetadata,
  sortLocalTracks,
  type LocalAudioExtension,
  type LocalMetadataSource,
  type LocalTrack,
} from "../../clients/nsh_desktop/src/model/local_track";

export {
  SUPPORTED_LOCAL_AUDIO_EXTENSIONS,
  type LocalAudioExtension,
  type LocalMetadataSource,
  type LocalTrack,
};

export const DEFAULT_MAX_SCAN_DEPTH = 16;
export const DEFAULT_MAX_SCAN_FILES = 10_000;
export const MAX_MP4_HEADER_BYTES = 1024 * 1024; // 1 MiB cap for MP4 header reads
export const UNKNOWN_ARTIST = "Unknown Artist";
export const UNKNOWN_ALBUM = "Unknown Album";
export const UNTITLED_TITLE = "Untitled";
export const VARIOUS_ARTISTS = "Various Artists";
export const ROOT_FOLDER_KEY = ".";
const ID3V1_TAG_BYTES = 128;
const DATA_ATOM_HEADER_BYTES = 8;
const META_FULLBOX_BYTES = 4;
const MAX_SAFE_HIGH_WORD = 0x001f_ffff; // largest high 32-bit word keeping a 64-bit size safe

export interface ScanOptions {
  readonly maxDepth?: number;
  readonly maxFiles?: number;
  readonly followSymlinks?: boolean;
  readonly ignoreHidden?: boolean;
}

export interface ScanSkippedEntry {
  readonly path: string;
  readonly reason:
    | "symlink_escape"
    | "symlink_ignored"
    | "symlink_broken"
    | "unsupported_extension"
    | "hidden"
    | "max_depth"
    | "max_files"
    | "io_error";
}

export interface ScanResult {
  readonly rootPath: string;
  readonly tracks: LocalTrack[];
  readonly skipped: ScanSkippedEntry[];
  readonly truncated: boolean;
}

export interface ParsedAudioTags {
  title?: string;
  artist?: string;
  album?: string;
  year?: number;
  trackNumber?: number;
}

export interface LocalLibraryGroup {
  readonly key: string;
  readonly label: string;
  readonly trackCount: number;
  readonly totalBytes: number;
  readonly tracks: LocalTrack[];
}

export interface LocalAlbumGroup extends LocalLibraryGroup {
  readonly artist: string;
  readonly year?: number;
}

export interface ScanDiffSummary {
  readonly added: LocalTrack[];
  readonly removed: LocalTrack[];
  readonly modified: LocalTrack[];
  readonly unchangedCount: number;
  readonly previousCount: number;
  readonly currentCount: number;
  readonly hasChanges: boolean;
}

type AudioMetadata = {
  title: string;
  artist: string;
  album?: string;
  year?: number;
  trackNumber?: number;
  metadataSource: LocalMetadataSource;
};

// Big-endian 32-bit atom type codes (e.g. "moov", "©nam").
const ATOM_MOOV = 0x6d6f_6f76;
const ATOM_UDTA = 0x7564_7461;
const ATOM_META = 0x6d65_7461;
const ATOM_ILST = 0x696c_7374;
const ATOM_DATA = 0x6461_7461;
const ATOM_NAM = 0xa96e_616d;
const ATOM_ART = 0xa941_5254;
const ATOM_ALB = 0xa961_6c62;
const ATOM_DAY = 0xa964_6179;
const ATOM_TRKN = 0x7472_6b6e;

export function computeLocalTrackId(canonicalPath: string): string {
  const digest = createHash("sha256").update(normalizeLocalPath(canonicalPath), "utf8").digest("hex");
  return `local_${digest.slice(0, 24)}`;
}

export function normalizeAndValidateRoot(rootDir: string): string {
  if (typeof rootDir !== "string" || rootDir.trim().length === 0) {
    throw new Error("local library root must be a non-empty directory path");
  }
  const resolved = resolve(rootDir);
  let realRoot: string;
  try {
    realRoot = realpathSync(resolved);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`local library root does not exist or is not accessible: ${resolved} (${detail})`);
  }
  let stats: Stats;
  try {
    stats = statSync(realRoot);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`local library root cannot be inspected: ${realRoot} (${detail})`);
  }
  if (!stats.isDirectory()) {
    throw new Error(`local library root is not a directory: ${realRoot}`);
  }
  return normalizeLocalPath(realRoot);
}

export function isPathWithinRoot(candidateRealPath: string, realRoot: string): boolean {
  const rel = relative(resolve(realRoot), resolve(candidateRealPath));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function decodeLatin1Field(buffer: Uint8Array, start: number, end: number): string {
  const limit = Math.min(end, buffer.length);
  let value = "";
  for (let index = Math.max(0, start); index < limit; index++) {
    const code = buffer[index];
    if (code === 0) break;
    value += String.fromCharCode(code);
  }
  return value.trim();
}

export function parseId3v1Tag(buffer: Uint8Array): ParsedAudioTags | null {
  try {
    if (!(buffer instanceof Uint8Array) || buffer.length < ID3V1_TAG_BYTES) return null;
    const tagStart = buffer.length - ID3V1_TAG_BYTES;
    if (
      buffer[tagStart] !== 0x54 || // "T"
      buffer[tagStart + 1] !== 0x41 || // "A"
      buffer[tagStart + 2] !== 0x47 // "G"
    ) {
      return null;
    }

    const tags: ParsedAudioTags = {};
    let foundField = false;

    const title = decodeLatin1Field(buffer, tagStart + 3, tagStart + 33);
    if (title.length > 0) {
      tags.title = title;
      foundField = true;
    }
    const artist = decodeLatin1Field(buffer, tagStart + 33, tagStart + 63);
    if (artist.length > 0) {
      tags.artist = artist;
      foundField = true;
    }
    const album = decodeLatin1Field(buffer, tagStart + 63, tagStart + 93);
    if (album.length > 0) {
      tags.album = album;
      foundField = true;
    }
    const yearText = decodeLatin1Field(buffer, tagStart + 93, tagStart + 97);
    if (/^\d{4}$/.test(yearText)) {
      const year = Number.parseInt(yearText, 10);
      if (year >= 1900 && year <= 2100) {
        tags.year = year;
        foundField = true;
      }
    }
    // ID3v1.1 stores the track number in the last byte of the comment field,
    // preceded by a zero byte marker.
    if (buffer[tagStart + 125] === 0 && buffer[tagStart + 126] > 0) {
      tags.trackNumber = buffer[tagStart + 126];
      foundField = true;
    }

    return foundField ? tags : null;
  } catch {
    return null;
  }
}

function readUint32BE(buffer: Uint8Array, offset: number): number {
  return (
    ((buffer[offset] << 24) |
      (buffer[offset + 1] << 16) |
      (buffer[offset + 2] << 8) |
      buffer[offset + 3]) >>>
    0
  );
}

function readUint16BE(buffer: Uint8Array, offset: number): number {
  return (buffer[offset] << 8) | buffer[offset + 1];
}

interface BoxRange {
  readonly payloadStart: number;
  readonly end: number;
}

type BoxVisitor = (typeCode: number, payloadStart: number, boxEnd: number) => boolean | void;

/** Bounds-checked box walker. Stops quietly on malformed or truncated boxes. */
function walkBoxes(buffer: Uint8Array, start: number, end: number, visit: BoxVisitor): void {
  let offset = start;
  const limit = Math.min(end, buffer.length);
  while (offset + 8 <= limit) {
    const size32 = readUint32BE(buffer, offset);
    const typeCode = readUint32BE(buffer, offset + 4);
    let headerSize = 8;
    let size = size32;

    if (size32 === 1) {
      // 64-bit largesize follows the 8-byte header.
      if (offset + 16 > limit) return;
      const high = readUint32BE(buffer, offset + 8);
      const low = readUint32BE(buffer, offset + 12);
      if (high > MAX_SAFE_HIGH_WORD) return;
      size = high * 0x1_0000_0000 + low;
      if (!Number.isSafeInteger(size)) return;
      headerSize = 16;
    } else if (size32 === 0) {
      // Extends to the end of the enclosing range/buffer.
      size = limit - offset;
    }

    if (size < headerSize) return;
    const declaredEnd = offset + size;
    if (!Number.isSafeInteger(declaredEnd)) return;
    const boxEnd = Math.min(declaredEnd, limit);
    if (boxEnd < offset + headerSize) return;

    const stop = visit(typeCode, offset + headerSize, boxEnd);
    if (stop === true) return;
    offset = declaredEnd;
  }
}

function findBox(buffer: Uint8Array, start: number, end: number, typeCode: number): BoxRange | null {
  let found: BoxRange | null = null;
  walkBoxes(buffer, start, end, (code, payloadStart, boxEnd) => {
    if (code !== typeCode) return false;
    found = { payloadStart, end: boxEnd };
    return true;
  });
  return found;
}

function decodeUtf8Range(buffer: Uint8Array, start: number, end: number): string {
  const slice = buffer.subarray(start, end);
  try {
    return new TextDecoder("utf-8", { fatal: false }).decode(slice);
  } catch {
    let value = "";
    for (let index = 0; index < slice.length; index++) value += String.fromCharCode(slice[index]);
    return value;
  }
}

function parseFourDigitYear(text: string): number | undefined {
  const pattern = /(?<!\d)(\d{4})(?!\d)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const year = Number.parseInt(match[1], 10);
    if (year >= 1900 && year <= 2100) return year;
  }
  return undefined;
}

function parseIlstBox(buffer: Uint8Array, start: number, end: number, tags: ParsedAudioTags): void {
  walkBoxes(buffer, start, end, (typeCode, itemStart, itemEnd) => {
    if (
      typeCode !== ATOM_NAM &&
      typeCode !== ATOM_ART &&
      typeCode !== ATOM_ALB &&
      typeCode !== ATOM_DAY &&
      typeCode !== ATOM_TRKN
    ) {
      return false;
    }

    const dataBox = findBox(buffer, itemStart, itemEnd, ATOM_DATA);
    if (!dataBox) return false;
    const payloadStart = dataBox.payloadStart + DATA_ATOM_HEADER_BYTES; // indicator + locale
    if (payloadStart > dataBox.end) return false;
    const length = dataBox.end - payloadStart;

    if (typeCode === ATOM_TRKN) {
      if (length >= 4) {
        const trackNumber = readUint16BE(buffer, payloadStart + 2);
        if (trackNumber > 0) tags.trackNumber = trackNumber;
      }
      return false;
    }

    const text = decodeUtf8Range(buffer, payloadStart, dataBox.end).trim();
    if (text.length === 0) return false;

    if (typeCode === ATOM_NAM) {
      tags.title = text;
    } else if (typeCode === ATOM_ART) {
      tags.artist = text;
    } else if (typeCode === ATOM_ALB) {
      tags.album = text;
    } else if (typeCode === ATOM_DAY) {
      const year = parseFourDigitYear(text);
      if (year !== undefined) tags.year = year;
    }
    return false;
  });
}

export function parseMp4Atoms(buffer: Uint8Array): ParsedAudioTags | null {
  try {
    if (!(buffer instanceof Uint8Array) || buffer.length < 8) return null;

    const moov = findBox(buffer, 0, buffer.length, ATOM_MOOV);
    if (!moov) return null;
    const udta = findBox(buffer, moov.payloadStart, moov.end, ATOM_UDTA);
    if (!udta) return null;
    const meta = findBox(buffer, udta.payloadStart, udta.end, ATOM_META);
    if (!meta) return null;
    const metaChildrenStart = meta.payloadStart + META_FULLBOX_BYTES;
    if (metaChildrenStart > meta.end) return null;
    const ilst = findBox(buffer, metaChildrenStart, meta.end, ATOM_ILST);
    if (!ilst) return null;

    const tags: ParsedAudioTags = {};
    parseIlstBox(buffer, ilst.payloadStart, ilst.end, tags);
    return Object.keys(tags).length > 0 ? tags : null;
  } catch {
    return null;
  }
}

function readId3v1FromFile(filePath: string): ParsedAudioTags | null {
  let fd: number | null = null;
  try {
    fd = openSync(filePath, "r");
    const size = fstatSync(fd).size;
    if (size < ID3V1_TAG_BYTES) return null;
    const buffer = new Uint8Array(ID3V1_TAG_BYTES);
    const bytesRead = readSync(fd, buffer, 0, ID3V1_TAG_BYTES, size - ID3V1_TAG_BYTES);
    if (bytesRead !== ID3V1_TAG_BYTES) return null;
    return parseId3v1Tag(buffer);
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // best-effort close
      }
    }
  }
}

function readMp4FromFile(filePath: string): ParsedAudioTags | null {
  let fd: number | null = null;
  try {
    fd = openSync(filePath, "r");
    const size = fstatSync(fd).size;
    if (!Number.isFinite(size) || size <= 0) return null;
    const bytesToRead = Math.min(Math.floor(size), MAX_MP4_HEADER_BYTES);
    if (bytesToRead <= 0) return null;
    const buffer = new Uint8Array(bytesToRead);
    const bytesRead = readSync(fd, buffer, 0, bytesToRead, 0);
    if (bytesRead <= 0) return null;
    const view = bytesRead === bytesToRead ? buffer : buffer.subarray(0, bytesRead);
    return parseMp4Atoms(view);
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // best-effort close
      }
    }
  }
}

function cleanTagText(value: string | undefined): string | undefined {
  if (typeof value !== "string") return undefined;
  const cleaned = value.replace(/\u0000/g, "").trim();
  return cleaned.length > 0 ? cleaned : undefined;
}

function cleanValidYear(value: number | undefined): number | undefined {
  if (typeof value !== "number" || !Number.isInteger(value)) return undefined;
  return value >= 1900 && value <= 2100 ? value : undefined;
}

function cleanValidTrackNumber(value: number | undefined): number | undefined {
  if (typeof value !== "number" || !Number.isInteger(value)) return undefined;
  return value >= 1 && value <= 999 ? value : undefined;
}

export function resolveTrackTitle(title: string | undefined): string {
  return cleanTagText(title) ?? UNTITLED_TITLE;
}

export function resolveTrackArtist(artist: string | undefined): string {
  return cleanTagText(artist) ?? UNKNOWN_ARTIST;
}

export function resolveTrackAlbum(album: string | undefined): string {
  return cleanTagText(album) ?? UNKNOWN_ALBUM;
}

export function readAudioMetadata(filePath: string, extension: LocalAudioExtension): AudioMetadata {
  const filename = parseFilenameMetadata(filePath);
  let tags: ParsedAudioTags | null = null;

  if (extension === ".mp3") {
    tags = readId3v1FromFile(filePath);
  } else if (extension === ".m4a") {
    tags = readMp4FromFile(filePath);
  }

  const tagTitle = cleanTagText(tags?.title);
  const tagArtist = cleanTagText(tags?.artist);
  const tagAlbum = cleanTagText(tags?.album);
  const tagYear = cleanValidYear(tags?.year);
  const tagTrackNumber = cleanValidTrackNumber(tags?.trackNumber);

  const hasAppliedTag =
    tagTitle !== undefined ||
    tagArtist !== undefined ||
    tagAlbum !== undefined ||
    tagYear !== undefined ||
    tagTrackNumber !== undefined;

  const title = tagTitle ?? resolveTrackTitle(filename.title);
  const artist = tagArtist ?? resolveTrackArtist(filename.artist);
  const album = tagAlbum;
  const year = tagYear;
  const trackNumber = tagTrackNumber ?? cleanValidTrackNumber(filename.trackNumber);
  const metadataSource: LocalMetadataSource = hasAppliedTag
    ? extension === ".mp3"
      ? "id3v1"
      : extension === ".m4a"
        ? "mp4"
        : "filename"
    : "filename";

  const result: AudioMetadata = { title, artist, metadataSource };
  if (album !== undefined) result.album = album;
  if (year !== undefined) result.year = year;
  if (trackNumber !== undefined) result.trackNumber = trackNumber;
  return result;
}

function compareEntryNames(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

export function scanLocalLibrary(rootDir: string, options: ScanOptions = {}): ScanResult {
  const rootPath = normalizeAndValidateRoot(rootDir);
  const realRoot = realpathSync(resolve(rootDir));
  const rawMaxDepth = options.maxDepth ?? DEFAULT_MAX_SCAN_DEPTH;
  const rawMaxFiles = options.maxFiles ?? DEFAULT_MAX_SCAN_FILES;
  const maxDepth = Number.isFinite(rawMaxDepth) ? Math.max(0, Math.floor(rawMaxDepth)) : DEFAULT_MAX_SCAN_DEPTH;
  const maxFiles = Number.isFinite(rawMaxFiles) ? Math.max(0, Math.floor(rawMaxFiles)) : DEFAULT_MAX_SCAN_FILES;
  const followSymlinks = options.followSymlinks ?? false;
  const ignoreHidden = options.ignoreHidden ?? true;

  const tracks: LocalTrack[] = [];
  const skipped: ScanSkippedEntry[] = [];
  let truncated = false;

  const visitedDirs = new Set<string>([realRoot]);
  const stack: Array<{ dirPath: string; depth: number }> = [{ dirPath: realRoot, depth: 0 }];

  const addAudioFile = (
    entryPath: string,
    name: string,
    canonicalPath: string | null,
    fileStats: { size: number; mtimeMs: number },
  ): void => {
    const extension = getAudioExtension(name);
    if (extension === null) {
      skipped.push({ path: entryPath, reason: "unsupported_extension" });
      return;
    }
    if (tracks.length >= maxFiles) {
      truncated = true;
      skipped.push({ path: entryPath, reason: "max_files" });
      return;
    }

    let canonical = canonicalPath;
    if (canonical === null) {
      try {
        canonical = realpathSync(entryPath);
      } catch {
        canonical = entryPath;
      }
    }

    const metadata = readAudioMetadata(canonical, extension);
    const track: LocalTrack = {
      id: computeLocalTrackId(canonical),
      path: canonical,
      extension,
      title: metadata.title,
      artist: metadata.artist,
      ...(metadata.album !== undefined ? { album: metadata.album } : {}),
      ...(metadata.year !== undefined ? { year: metadata.year } : {}),
      ...(metadata.trackNumber !== undefined ? { trackNumber: metadata.trackNumber } : {}),
      sizeBytes: fileStats.size,
      mtimeMs: fileStats.mtimeMs,
      metadataSource: metadata.metadataSource,
    };
    tracks.push(track);
  };

  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) break;
    const { dirPath, depth } = current;

    let entryNames: string[];
    try {
      entryNames = readdirSync(dirPath);
    } catch {
      skipped.push({ path: dirPath, reason: "io_error" });
      continue;
    }
    entryNames.sort(compareEntryNames);

    for (const name of entryNames) {
      const entryPath = join(dirPath, name);
      if (ignoreHidden && name.startsWith(".")) {
        skipped.push({ path: entryPath, reason: "hidden" });
        continue;
      }

      let entryStats: Stats;
      try {
        entryStats = lstatSync(entryPath);
      } catch {
        skipped.push({ path: entryPath, reason: "io_error" });
        continue;
      }

      if (entryStats.isSymbolicLink()) {
        let targetReal: string;
        try {
          targetReal = realpathSync(entryPath);
        } catch {
          skipped.push({ path: entryPath, reason: "symlink_broken" });
          continue;
        }
        if (!isPathWithinRoot(targetReal, realRoot)) {
          skipped.push({ path: entryPath, reason: "symlink_escape" });
          continue;
        }
        if (!followSymlinks) {
          skipped.push({ path: entryPath, reason: "symlink_ignored" });
          continue;
        }

        let targetStats: Stats;
        try {
          targetStats = statSync(targetReal);
        } catch {
          skipped.push({ path: entryPath, reason: "symlink_broken" });
          continue;
        }

        if (targetStats.isDirectory()) {
          if (depth >= maxDepth) {
            skipped.push({ path: entryPath, reason: "max_depth" });
            continue;
          }
          if (visitedDirs.has(targetReal)) continue;
          visitedDirs.add(targetReal);
          stack.push({ dirPath: targetReal, depth: depth + 1 });
        } else if (targetStats.isFile()) {
          addAudioFile(entryPath, name, targetReal, targetStats);
        }
        continue;
      }

      if (entryStats.isDirectory()) {
        if (depth >= maxDepth) {
          skipped.push({ path: entryPath, reason: "max_depth" });
          continue;
        }
        let dirReal: string;
        try {
          dirReal = realpathSync(entryPath);
        } catch {
          skipped.push({ path: entryPath, reason: "io_error" });
          continue;
        }
        if (visitedDirs.has(dirReal)) continue;
        visitedDirs.add(dirReal);
        stack.push({ dirPath: dirReal, depth: depth + 1 });
        continue;
      }

      if (entryStats.isFile()) {
        addAudioFile(entryPath, name, null, entryStats);
      }
    }
  }

  return { rootPath, tracks: sortLocalTracks(tracks), skipped, truncated };
}

function compareTextInsensitive(left: string, right: string): number {
  const a = left.toLowerCase();
  const b = right.toLowerCase();
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function safeTrackBytes(track: LocalTrack): number {
  return Number.isFinite(track.sizeBytes) && track.sizeBytes > 0 ? track.sizeBytes : 0;
}

function compareAlbumTracks(left: LocalTrack, right: LocalTrack): number {
  const leftNum = left.trackNumber ?? Number.POSITIVE_INFINITY;
  const rightNum = right.trackNumber ?? Number.POSITIVE_INFINITY;
  if (leftNum !== rightNum) return leftNum - rightNum;

  const titleOrder = compareTextInsensitive(
    resolveTrackTitle(left.title),
    resolveTrackTitle(right.title),
  );
  if (titleOrder !== 0) return titleOrder;

  if (left.id < right.id) return -1;
  if (left.id > right.id) return 1;
  return 0;
}

function extractFolderKey(trackPath: string, normalizedRoot: string | null): string {
  const normalized = normalizeLocalPath(trackPath);
  if (normalized.length === 0) return ROOT_FOLDER_KEY;

  const lastSlash = normalized.lastIndexOf("/");
  const parentDir = lastSlash > 0 ? normalized.slice(0, lastSlash) : lastSlash === 0 ? "/" : ROOT_FOLDER_KEY;

  if (normalizedRoot === null || normalizedRoot.length === 0) {
    return parentDir;
  }
  if (parentDir === normalizedRoot) {
    return ROOT_FOLDER_KEY;
  }
  if (normalizedRoot === "/" && parentDir.startsWith("/")) {
    const rel = parentDir.slice(1);
    return rel.length > 0 ? rel : ROOT_FOLDER_KEY;
  }
  const prefix = `${normalizedRoot}/`;
  if (parentDir.startsWith(prefix)) {
    const rel = parentDir.slice(prefix.length);
    return rel.length > 0 ? rel : ROOT_FOLDER_KEY;
  }
  return parentDir;
}

/** Groups tracks by normalized artist name, placing "Unknown Artist" last. */
export function groupTracksByArtist(tracks: readonly LocalTrack[]): LocalLibraryGroup[] {
  const buckets = new Map<string, { label: string; totalBytes: number; tracks: LocalTrack[] }>();

  for (const track of tracks) {
    const label = resolveTrackArtist(track.artist);
    const key = label.toLowerCase();
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { label, totalBytes: 0, tracks: [] };
      buckets.set(key, bucket);
    }
    bucket.totalBytes += safeTrackBytes(track);
    bucket.tracks.push(track);
  }

  const unknownKey = UNKNOWN_ARTIST.toLowerCase();
  return Array.from(buckets.entries())
    .sort(([leftKey, left], [rightKey, right]) => {
      if (leftKey === unknownKey && rightKey !== unknownKey) return 1;
      if (rightKey === unknownKey && leftKey !== unknownKey) return -1;
      return compareTextInsensitive(left.label, right.label);
    })
    .map(([key, bucket]) => ({
      key,
      label: bucket.label,
      trackCount: bucket.tracks.length,
      totalBytes: bucket.totalBytes,
      tracks: sortLocalTracks(bucket.tracks),
    }));
}

/** Groups tracks by normalized album name, resolving multi-artist albums to "Various Artists" and placing "Unknown Album" last. */
export function groupTracksByAlbum(tracks: readonly LocalTrack[]): LocalAlbumGroup[] {
  const buckets = new Map<
    string,
    { label: string; totalBytes: number; tracks: LocalTrack[]; artists: Map<string, string>; year?: number }
  >();

  for (const track of tracks) {
    const label = resolveTrackAlbum(track.album);
    const key = label.toLowerCase();
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { label, totalBytes: 0, tracks: [], artists: new Map() };
      buckets.set(key, bucket);
    }
    bucket.totalBytes += safeTrackBytes(track);
    bucket.tracks.push(track);

    const artistLabel = resolveTrackArtist(track.artist);
    const artistKey = artistLabel.toLowerCase();
    if (!bucket.artists.has(artistKey)) {
      bucket.artists.set(artistKey, artistLabel);
    }

    const year = cleanValidYear(track.year);
    if (year !== undefined && (bucket.year === undefined || year < bucket.year)) {
      bucket.year = year;
    }
  }

  const unknownKey = UNKNOWN_ALBUM.toLowerCase();
  return Array.from(buckets.entries())
    .sort(([leftKey, left], [rightKey, right]) => {
      if (leftKey === unknownKey && rightKey !== unknownKey) return 1;
      if (rightKey === unknownKey && leftKey !== unknownKey) return -1;
      return compareTextInsensitive(left.label, right.label);
    })
    .map(([key, bucket]) => {
      const artist =
        bucket.artists.size === 1
          ? (bucket.artists.values().next().value ?? UNKNOWN_ARTIST)
          : VARIOUS_ARTISTS;
      const group: LocalAlbumGroup = {
        key,
        label: bucket.label,
        artist,
        trackCount: bucket.tracks.length,
        totalBytes: bucket.totalBytes,
        tracks: [...bucket.tracks].sort(compareAlbumTracks),
      };
      return bucket.year !== undefined ? { ...group, year: bucket.year } : group;
    });
}

/** Groups tracks by parent folder (relative to rootPath when supplied), placing "." first. */
export function groupTracksByFolder(
  tracks: readonly LocalTrack[],
  rootPath?: string,
): LocalLibraryGroup[] {
  const normalizedRoot =
    typeof rootPath === "string" && rootPath.trim().length > 0 ? normalizeLocalPath(rootPath) : null;
  const buckets = new Map<string, { label: string; totalBytes: number; tracks: LocalTrack[] }>();

  for (const track of tracks) {
    const key = extractFolderKey(track.path, normalizedRoot);
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { label: key, totalBytes: 0, tracks: [] };
      buckets.set(key, bucket);
    }
    bucket.totalBytes += safeTrackBytes(track);
    bucket.tracks.push(track);
  }

  return Array.from(buckets.entries())
    .sort(([leftKey], [rightKey]) => {
      if (leftKey === ROOT_FOLDER_KEY && rightKey !== ROOT_FOLDER_KEY) return -1;
      if (rightKey === ROOT_FOLDER_KEY && leftKey !== ROOT_FOLDER_KEY) return 1;
      return compareTextInsensitive(leftKey, rightKey);
    })
    .map(([key, bucket]) => ({
      key,
      label: bucket.label,
      trackCount: bucket.tracks.length,
      totalBytes: bucket.totalBytes,
      tracks: sortLocalTracks(bucket.tracks),
    }));
}

function tracksEqual(left: LocalTrack, right: LocalTrack): boolean {
  return (
    left.path === right.path &&
    left.extension === right.extension &&
    left.title === right.title &&
    left.artist === right.artist &&
    left.album === right.album &&
    left.year === right.year &&
    left.trackNumber === right.trackNumber &&
    left.sizeBytes === right.sizeBytes &&
    left.mtimeMs === right.mtimeMs &&
    left.metadataSource === right.metadataSource
  );
}

/** Computes an incremental diff summary between two library scan snapshots by track ID. */
export function diffLocalLibraryScans(
  previousTracks: readonly LocalTrack[],
  currentTracks: readonly LocalTrack[],
): ScanDiffSummary {
  const previousById = new Map<string, LocalTrack>();
  for (const track of previousTracks) {
    previousById.set(track.id, track);
  }

  const seenIds = new Set<string>();
  const added: LocalTrack[] = [];
  const modified: LocalTrack[] = [];
  let unchangedCount = 0;

  for (const track of currentTracks) {
    seenIds.add(track.id);
    const previous = previousById.get(track.id);
    if (!previous) {
      added.push(track);
      continue;
    }
    if (tracksEqual(previous, track)) {
      unchangedCount++;
    } else {
      modified.push(track);
    }
  }

  const removed: LocalTrack[] = [];
  for (const [id, track] of previousById) {
    if (!seenIds.has(id)) {
      removed.push(track);
    }
  }

  const sortedAdded = sortLocalTracks(added);
  const sortedRemoved = sortLocalTracks(removed);
  const sortedModified = sortLocalTracks(modified);

  return {
    added: sortedAdded,
    removed: sortedRemoved,
    modified: sortedModified,
    unchangedCount,
    previousCount: previousTracks.length,
    currentCount: currentTracks.length,
    hasChanges: sortedAdded.length > 0 || sortedRemoved.length > 0 || sortedModified.length > 0,
  };
}

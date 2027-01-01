/**
 * Pure binary audio tag & album art scanner with a safe recursive folder walk
 * for the Preet local-library bridge.
 *
 * All tag parsers are pure functions over Uint8Array headers: they never throw
 * on truncated/corrupt/garbage input, perform strict bounds checks, and only
 * extract the small set of fields Preet surfaces (title, artist, album,
 * duration, and JPEG/PNG cover art). Directory traversal rejects hidden
 * entries, symlink escapes and cycles, caps depth and file counts, and reuses
 * previously parsed tags when size+mtime are unchanged.
 */

import { createHash } from "node:crypto";
import { lstat, open, readdir, realpath, stat } from "node:fs/promises";
import { basename, extname, isAbsolute, join, relative, resolve } from "node:path";

export const SUPPORTED_AUDIO_EXTENSIONS = [".flac", ".mp3", ".m4a", ".ogg", ".opus", ".wav"] as const;
export const MAX_SCAN_DEPTH = 8;
export const MAX_SCAN_FILES = 10_000;
export const MAX_HEADER_ART_BYTES = 4 * 1024 * 1024;

export interface LocalFolderRecord {
  readonly id: string;
  readonly path: string;
  readonly label: string;
  readonly addedAtMs: number;
  readonly lastScannedAtMs?: number;
  readonly trackCount: number;
}

export interface EmbeddedArtwork {
  readonly mimeType: "image/jpeg" | "image/png";
  readonly data: Uint8Array;
}

export interface ParsedAudioTags {
  readonly title?: string;
  readonly artist?: string;
  readonly album?: string;
  readonly durationSec?: number;
  readonly artwork?: EmbeddedArtwork;
}

export interface ScannedAudioFile {
  readonly id: string;
  readonly folderId: string;
  readonly absPath: string;
  readonly relPath: string;
  readonly ext: string;
  readonly sizeBytes: number;
  readonly mtimeMs: number;
  readonly mimeType: string;
  readonly tags: ParsedAudioTags;
}

export interface LocalAudioTrack {
  readonly id: string;
  readonly folderId: string;
  readonly source: "local";
  readonly title: string;
  readonly artist: string;
  readonly album?: string;
  readonly durationSec?: number;
  readonly ext: string;
  readonly sizeBytes: number;
  readonly mtimeMs: number;
  readonly mimeType: string;
  readonly hasArtwork: boolean;
  readonly artworkUrl?: string;
  readonly streamUrl: string;
}

export interface FolderScanResult {
  readonly scanned: number;
  readonly added: number;
  readonly updated: number;
  readonly removed: number;
  readonly tracks: ScannedAudioFile[];
}

// ---------------------------------------------------------------------------
// Binary read helpers (all bounds-checked, null on out-of-range)
// ---------------------------------------------------------------------------

function readU16BE(buf: Uint8Array, off: number): number | null {
  if (off < 0 || off + 2 > buf.length) return null;
  return (buf[off]! << 8) | buf[off + 1]!;
}

function readU24BE(buf: Uint8Array, off: number): number | null {
  if (off < 0 || off + 3 > buf.length) return null;
  return (buf[off]! << 16) | (buf[off + 1]! << 8) | buf[off + 2]!;
}

function readU32BE(buf: Uint8Array, off: number): number | null {
  if (off < 0 || off + 4 > buf.length) return null;
  return ((buf[off]! << 24) | (buf[off + 1]! << 16) | (buf[off + 2]! << 8) | buf[off + 3]!) >>> 0;
}

function readU32LE(buf: Uint8Array, off: number): number | null {
  if (off < 0 || off + 4 > buf.length) return null;
  return ((buf[off + 3]! << 24) | (buf[off + 2]! << 16) | (buf[off + 1]! << 8) | buf[off]!) >>> 0;
}

/** Decodes a 4-byte synchsafe integer (7 bits per byte). Returns null if out of bounds. */
function readSynchsafe(buf: Uint8Array, off: number): number | null {
  if (off < 0 || off + 4 > buf.length) return null;
  const a = buf[off]!;
  const b = buf[off + 1]!;
  const c = buf[off + 2]!;
  const d = buf[off + 3]!;
  return ((a & 0x7f) << 21) | ((b & 0x7f) << 14) | ((c & 0x7f) << 7) | (d & 0x7f);
}

function readU64BE(buf: Uint8Array, off: number): number | null {
  const hi = readU32BE(buf, off);
  const lo = readU32BE(buf, off + 4);
  if (hi === null || lo === null) return null;
  const value = hi * 4294967296 + lo;
  return Number.isSafeInteger(value) ? value : null;
}

function indexOfByte(buf: Uint8Array, byte: number, from: number, to: number): number {
  const end = Math.min(to, buf.length);
  for (let i = Math.max(0, from); i < end; i++) {
    if (buf[i] === byte) return i;
  }
  return -1;
}

function decodeLatin1(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]!);
  return out;
}

function decodeUtf8(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8").decode(bytes);
  } catch {
    return decodeLatin1(bytes);
  }
}

function decodeUtf16(bytes: Uint8Array, bigEndian: boolean): string {
  const even = bytes.length - (bytes.length % 2);
  const aligned = bytes.subarray(0, even);
  try {
    return new TextDecoder(bigEndian ? "utf-16be" : "utf-16le").decode(aligned);
  } catch {
    // Manual byte swap fallback for environments lacking utf-16be decoding.
    const swapped = new Uint8Array(even);
    for (let i = 0; i + 1 < even; i += 2) {
      swapped[i] = aligned[i + 1]!;
      swapped[i + 1] = aligned[i]!;
    }
    try {
      return new TextDecoder("utf-16le").decode(bigEndian ? swapped : aligned);
    } catch {
      return decodeLatin1(aligned);
    }
  }
}

function cleanText(raw: string): string | undefined {
  const zero = raw.indexOf("\u0000");
  const cut = zero >= 0 ? raw.slice(0, zero) : raw;
  const trimmed = cut.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function normalizeImageMime(mime: string): "image/jpeg" | "image/png" | null {
  const lower = mime.trim().toLowerCase();
  if (lower === "image/jpeg" || lower === "image/jpg") return "image/jpeg";
  if (lower === "image/png") return "image/png";
  return null;
}

// ---------------------------------------------------------------------------
// ID3v2 (v2.3 & v2.4)
// ---------------------------------------------------------------------------

function decodeId3Text(data: Uint8Array): string | undefined {
  if (data.length < 1) return undefined;
  const encoding = data[0]!;
  const body = data.subarray(1);
  let text: string;
  if (encoding === 0) {
    text = decodeLatin1(body);
  } else if (encoding === 3) {
    text = decodeUtf8(body);
  } else if (encoding === 1 || encoding === 2) {
    let bigEndian = encoding === 2;
    let bytes = body;
    if (encoding === 1) {
      if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
        bigEndian = false;
        bytes = bytes.subarray(2);
      } else if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
        bigEndian = true;
        bytes = bytes.subarray(2);
      } else {
        bigEndian = false;
      }
    }
    text = decodeUtf16(bytes, bigEndian);
  } else {
    return undefined;
  }
  return cleanText(text);
}

function skipUtf16Terminated(data: Uint8Array, from: number): number {
  for (let i = from; i + 1 < data.length; i += 2) {
    if (data[i] === 0 && data[i + 1] === 0) return i + 2;
  }
  return data.length;
}

function parseId3Apic(data: Uint8Array): EmbeddedArtwork | undefined {
  if (data.length < 4) return undefined;
  const encoding = data[0]!;
  let p = 1;
  const mimeEnd = indexOfByte(data, 0, p, data.length);
  if (mimeEnd < 0) return undefined;
  const mime = normalizeImageMime(decodeLatin1(data.subarray(p, mimeEnd)));
  p = mimeEnd + 1;
  if (p >= data.length) return undefined;
  p += 1; // picture type
  if (p >= data.length) return undefined;
  if (encoding === 1 || encoding === 2) {
    p = skipUtf16Terminated(data, p);
  } else {
    const descEnd = indexOfByte(data, 0, p, data.length);
    if (descEnd < 0) return undefined;
    p = descEnd + 1;
  }
  if (p >= data.length) return undefined;
  const image = data.subarray(p);
  if (image.length === 0 || mime === null) return undefined;
  return { mimeType: mime, data: image.slice() };
}

/** Parses ID3v2.3 / v2.4 tags (TIT2, TPE1, TALB, TLEN, APIC). Never throws. */
export function parseId3v2Tags(buf: Uint8Array): ParsedAudioTags {
  if (!(buf instanceof Uint8Array) || buf.length < 10) return {};
  if (buf[0] !== 0x49 || buf[1] !== 0x44 || buf[2] !== 0x33) return {}; // "ID3"
  const version = buf[3]!;
  if (version !== 3 && version !== 4) return {};
  const flags = buf[5]!;
  const declaredSize = readSynchsafe(buf, 6);
  if (declaredSize === null) return {};
  let offset = 10;
  const end = Math.min(buf.length, 10 + declaredSize);
  if (end <= offset) return {};

  if ((flags & 0x40) !== 0) {
    if (version === 4) {
      const extSize = readSynchsafe(buf, offset);
      if (extSize === null || extSize < 4) return {};
      offset += extSize;
    } else {
      const extSize = readU32BE(buf, offset);
      if (extSize === null) return {};
      offset += 4 + extSize;
    }
    if (offset >= end) return {};
  }

  const out: {
    title?: string;
    artist?: string;
    album?: string;
    durationSec?: number;
    artwork?: EmbeddedArtwork;
  } = {};

  let guard = 0;
  while (offset + 10 <= end && guard++ < 100_000) {
    if (buf[offset] === 0) break; // padding
    const id = String.fromCharCode(buf[offset]!, buf[offset + 1]!, buf[offset + 2]!, buf[offset + 3]!);
    if (!/^[A-Z0-9]{4}$/.test(id)) break;
    const rawSize = version === 4 ? readSynchsafe(buf, offset + 4) : readU32BE(buf, offset + 4);
    if (rawSize === null) break;
    const dataStart = offset + 10;
    if (rawSize <= 0 || dataStart >= end) break;
    const dataEnd = Math.min(end, dataStart + rawSize);
    const data = buf.subarray(dataStart, dataEnd);
    offset = dataStart + rawSize;
    if (data.length === 0) break;

    if (id === "TIT2") {
      if (out.title === undefined) out.title = decodeId3Text(data);
    } else if (id === "TPE1") {
      if (out.artist === undefined) out.artist = decodeId3Text(data);
    } else if (id === "TALB") {
      if (out.album === undefined) out.album = decodeId3Text(data);
    } else if (id === "TLEN") {
      const text = decodeId3Text(data);
      if (text !== undefined) {
        const ms = Number.parseInt(text, 10);
        if (Number.isFinite(ms) && ms > 0) out.durationSec = ms / 1000;
      }
    } else if (id === "APIC") {
      if (out.artwork === undefined) {
        const art = parseId3Apic(data);
        if (art !== undefined) out.artwork = art;
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// FLAC
// ---------------------------------------------------------------------------

/** Parses FLAC STREAMINFO / VORBIS_COMMENT / PICTURE metadata blocks. Never throws. */
export function parseFlacTags(buf: Uint8Array): ParsedAudioTags {
  if (!(buf instanceof Uint8Array) || buf.length < 4) return {};
  if (buf[0] !== 0x66 || buf[1] !== 0x4c || buf[2] !== 0x61 || buf[3] !== 0x43) return {}; // "fLaC"

  const out: {
    title?: string;
    artist?: string;
    album?: string;
    durationSec?: number;
    artwork?: EmbeddedArtwork;
  } = {};

  let offset = 4;
  let guard = 0;
  while (offset + 4 <= buf.length && guard++ < 100_000) {
    const header = buf[offset]!;
    const isLast = (header & 0x80) !== 0;
    const blockType = header & 0x7f;
    const length = readU24BE(buf, offset + 1);
    if (length === null) break;
    const dataStart = offset + 4;
    const dataEnd = Math.min(buf.length, dataStart + length);
    if (dataStart >= buf.length) break;
    offset = dataStart + length;

    if (blockType === 0 && dataEnd - dataStart >= 18) {
      // STREAMINFO: after 10 bytes of block/frame sizes comes a 64-bit packed field:
      // sampleRate (20 bits), channels-1 (3), bitsPerSample-1 (5), totalSamples (36).
      const hi = readU32BE(buf, dataStart + 10);
      const lo = readU32BE(buf, dataStart + 14);
      if (hi !== null && lo !== null) {
        const sampleRate = hi >>> 12;
        const totalSamples = (hi & 0x0f) * 4294967296 + lo;
        if (sampleRate > 0 && totalSamples > 0) {
          out.durationSec = totalSamples / sampleRate;
        }
      }
    } else if (blockType === 4) {
      let p = dataStart;
      const vendorLen = readU32LE(buf, p);
      if (vendorLen !== null && p + 4 + vendorLen <= dataEnd) {
        p += 4 + vendorLen;
        const count = readU32LE(buf, p);
        if (count !== null) {
          p += 4;
          let comments = 0;
          const maxComments = Math.min(count, 10_000);
          while (comments < maxComments) {
            const len = readU32LE(buf, p);
            if (len === null) break;
            const start = p + 4;
            const stop = start + len;
            if (stop > dataEnd) break;
            const entry = decodeUtf8(buf.subarray(start, stop));
            p = stop;
            comments++;
            const eq = entry.indexOf("=");
            if (eq <= 0) continue;
            const key = entry.slice(0, eq).trim().toUpperCase();
            const value = cleanText(entry.slice(eq + 1));
            if (value === undefined) continue;
            if (key === "TITLE" && out.title === undefined) out.title = value;
            else if (key === "ARTIST" && out.artist === undefined) out.artist = value;
            else if (key === "ALBUM" && out.album === undefined) out.album = value;
          }
        }
      }
    } else if (blockType === 6) {
      let p = dataStart;
      const picType = readU32BE(buf, p);
      if (picType === null) {
        if (isLast) break;
        continue;
      }
      p += 4;
      const mimeLen = readU32BE(buf, p);
      if (mimeLen === null || p + 4 + mimeLen > dataEnd) {
        if (isLast) break;
        continue;
      }
      p += 4;
      const mime = normalizeImageMime(decodeLatin1(buf.subarray(p, p + mimeLen)));
      p += mimeLen;
      const descLen = readU32BE(buf, p);
      if (descLen === null || p + 4 + descLen > dataEnd) {
        if (isLast) break;
        continue;
      }
      p += 4 + descLen;
      if (p + 16 > dataEnd) {
        if (isLast) break;
        continue;
      }
      p += 16; // width, height, depth, colors
      const dataLen = readU32BE(buf, p);
      if (dataLen === null) {
        if (isLast) break;
        continue;
      }
      p += 4;
      if (p > dataEnd) {
        if (isLast) break;
        continue;
      }
      const available = Math.min(dataLen, dataEnd - p);
      if (available > 0 && mime !== null && out.artwork === undefined) {
        out.artwork = { mimeType: mime, data: buf.subarray(p, p + available).slice() };
      }
    }

    if (isLast) break;
    if (offset >= buf.length) break;
  }
  return out;
}

// ---------------------------------------------------------------------------
// MP4 / M4A (ISO BMFF)
// ---------------------------------------------------------------------------

type Mp4Visitor = (type: string, payloadStart: number, boxEnd: number) => void;

function walkMp4Boxes(buf: Uint8Array, start: number, end: number, visit: Mp4Visitor): void {
  let offset = start;
  let guard = 0;
  const limit = Math.min(end, buf.length);
  while (offset + 8 <= limit && guard++ < 100_000) {
    let size = readU32BE(buf, offset);
    if (size === null) return;
    const type = String.fromCharCode(buf[offset + 4]!, buf[offset + 5]!, buf[offset + 6]!, buf[offset + 7]!);
    let headerSize = 8;
    if (size === 1) {
      if (offset + 16 > limit) return;
      const big = readU64BE(buf, offset + 8);
      if (big === null || big < 16) return;
      size = big;
      headerSize = 16;
    } else if (size === 0) {
      size = limit - offset;
    }
    if (size < headerSize) return;
    const payloadStart = offset + headerSize;
    if (payloadStart > limit) return;
    const boxEnd = Math.min(limit, offset + size);
    visit(type, payloadStart, boxEnd);
    if (size <= 0) return;
    offset += size;
  }
}

function parseMp4Mvhd(buf: Uint8Array, start: number, end: number): number | undefined {
  if (start + 4 > end) return undefined;
  const version = buf[start]!;
  if (version === 0) {
    if (start + 20 > end) return undefined;
    const timescale = readU32BE(buf, start + 12);
    const duration = readU32BE(buf, start + 16);
    if (timescale === null || duration === null || timescale === 0 || duration === 0) return undefined;
    return duration / timescale;
  }
  if (version === 1) {
    if (start + 32 > end) return undefined;
    const timescale = readU32BE(buf, start + 20);
    const duration = readU64BE(buf, start + 24);
    if (timescale === null || duration === null || timescale === 0 || duration === 0) return undefined;
    return duration / timescale;
  }
  return undefined;
}

/** Parses moov -> mvhd and moov -> udta -> meta -> ilst tags. Never throws. */
export function parseMp4Tags(buf: Uint8Array): ParsedAudioTags {
  if (!(buf instanceof Uint8Array) || buf.length < 8) return {};

  const out: {
    title?: string;
    artist?: string;
    album?: string;
    durationSec?: number;
    artwork?: EmbeddedArtwork;
  } = {};

  const parseDataAtom = (itemType: string, start: number, end: number): void => {
    if (start + 8 > end) return;
    const typeIndicator = readU32BE(buf, start);
    if (typeIndicator === null) return;
    const kind = typeIndicator & 0x00ffffff;
    const value = buf.subarray(start + 8, end);
    if (itemType === "\u00a9nam" || itemType === "\u00a9ART" || itemType === "\u00a9alb") {
      if (kind === 1) {
        const text = cleanText(decodeUtf8(value));
        if (text !== undefined) {
          if (itemType === "\u00a9nam" && out.title === undefined) out.title = text;
          else if (itemType === "\u00a9ART" && out.artist === undefined) out.artist = text;
          else if (itemType === "\u00a9alb" && out.album === undefined) out.album = text;
        }
      }
      return;
    }
    if (itemType === "covr" && out.artwork === undefined) {
      if (kind === 13 && value.length > 0) {
        out.artwork = { mimeType: "image/jpeg", data: value.slice() };
      } else if (kind === 14 && value.length > 0) {
        out.artwork = { mimeType: "image/png", data: value.slice() };
      }
    }
  };

  const parseIlst = (start: number, end: number): void => {
    walkMp4Boxes(buf, start, end, (itemType, itemStart, itemEnd) => {
      if (itemType !== "covr" && itemType !== "\u00a9nam" && itemType !== "\u00a9ART" && itemType !== "\u00a9alb") {
        return;
      }
      walkMp4Boxes(buf, itemStart, itemEnd, (childType, childStart, childEnd) => {
        if (childType === "data") parseDataAtom(itemType, childStart, childEnd);
      });
    });
  };

  const parseMeta = (start: number, end: number): void => {
    // meta is a fullbox: 4 bytes version/flags precede child boxes.
    if (start + 4 > end) return;
    walkMp4Boxes(buf, start + 4, end, (childType, childStart, childEnd) => {
      if (childType === "ilst") parseIlst(childStart, childEnd);
    });
  };

  const parseUdta = (start: number, end: number): void => {
    walkMp4Boxes(buf, start, end, (childType, childStart, childEnd) => {
      if (childType === "meta") parseMeta(childStart, childEnd);
    });
  };

  const parseMoov = (start: number, end: number): void => {
    walkMp4Boxes(buf, start, end, (childType, childStart, childEnd) => {
      if (childType === "mvhd") {
        const dur = parseMp4Mvhd(buf, childStart, childEnd);
        if (dur !== undefined) out.durationSec = dur;
      } else if (childType === "udta") {
        parseUdta(childStart, childEnd);
      } else if (childType === "meta") {
        parseMeta(childStart, childEnd);
      }
    });
  };

  walkMp4Boxes(buf, 0, buf.length, (type, start, end) => {
    if (type === "moov") parseMoov(start, end);
  });

  return out;
}

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

/** Dispatches to the matching parser by magic / extension. Returns {} on corrupt input. */
export function parseAudioMetadata(buf: Uint8Array, ext: string): ParsedAudioTags {
  if (!(buf instanceof Uint8Array) || buf.length === 0) return {};
  try {
    if (buf.length >= 10 && buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) {
      return parseId3v2Tags(buf);
    }
    if (buf.length >= 4 && buf[0] === 0x66 && buf[1] === 0x4c && buf[2] === 0x61 && buf[3] === 0x43) {
      return parseFlacTags(buf);
    }
    if (buf.length >= 12 && buf[4] === 0x66 && buf[5] === 0x74 && buf[6] === 0x79 && buf[7] === 0x70) {
      return parseMp4Tags(buf);
    }
    const lower = typeof ext === "string" ? ext.trim().toLowerCase() : "";
    const normalized = lower.startsWith(".") ? lower : "." + lower;
    if (normalized === ".mp3") return parseId3v2Tags(buf);
    if (normalized === ".flac") return parseFlacTags(buf);
    if (normalized === ".m4a" || normalized === ".mp4") return parseMp4Tags(buf);
    return {};
  } catch {
    return {};
  }
}

// ---------------------------------------------------------------------------
// Path / metadata helpers
// ---------------------------------------------------------------------------

/** SHA-256 of the canonical path, first 24 lowercase hex chars. */
export function computeOpaqueId(canonicalPath: string): string {
  return createHash("sha256").update(canonicalPath).digest("hex").slice(0, 24);
}

export function audioMimeTypeForExt(ext: string): string {
  const lower = typeof ext === "string" ? ext.trim().toLowerCase() : "";
  const normalized = lower.startsWith(".") ? lower : "." + lower;
  switch (normalized) {
    case ".flac":
      return "audio/flac";
    case ".mp3":
      return "audio/mpeg";
    case ".m4a":
      return "audio/mp4";
    case ".ogg":
      return "audio/ogg";
    case ".opus":
      return "audio/ogg";
    case ".wav":
      return "audio/wav";
    default:
      return "application/octet-stream";
  }
}

function splitPathSegments(filePath: string): string[] {
  return filePath.split(/[\\/]+/);
}

/** Case-insensitive extension check that rejects hidden entries, "..", NUL bytes and empty stems. */
export function isSupportedAudioExt(filePath: string): boolean {
  if (typeof filePath !== "string" || filePath.length === 0) return false;
  if (filePath.includes("\u0000")) return false;
  if (/[\\/]$/.test(filePath)) return false;
  const segments = splitPathSegments(filePath);
  let filename: string | null = null;
  for (const segment of segments) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") return false;
    if (segment.startsWith(".")) return false;
    filename = segment;
  }
  if (filename === null) return false;
  const ext = extname(filename).toLowerCase();
  if (ext === "" || ext === filename) return false;
  const stem = filename.slice(0, filename.length - ext.length);
  if (stem.length === 0) return false;
  return (SUPPORTED_AUDIO_EXTENSIONS as readonly string[]).includes(ext);
}

/** Derives { artist, title } from "Artist - Title.ext"; defaults to Unknown Artist. */
export function parseFilenameFallback(filePath: string): { title: string; artist: string } {
  const raw = typeof filePath === "string" ? filePath : "";
  const segments = splitPathSegments(raw).filter((s) => s.length > 0 && s !== "." && s !== "..");
  const filename = segments.length > 0 ? segments[segments.length - 1]! : "";
  const ext = extname(filename);
  const stem = (ext !== "" && ext !== filename ? filename.slice(0, filename.length - ext.length) : filename).trim();
  const separator = " - ";
  const idx = stem.indexOf(separator);
  if (idx > 0) {
    const artist = stem.slice(0, idx).trim();
    const title = stem.slice(idx + separator.length).trim();
    if (artist.length > 0 && title.length > 0) return { title, artist };
  }
  return { title: stem.length > 0 ? stem : filename, artist: "Unknown Artist" };
}

/** Strict separator-boundary containment check: /music-evil and ../ escapes do not match /music. */
export function isPathInsideRoot(candidateRealPath: string, rootRealPath: string): boolean {
  if (typeof candidateRealPath !== "string" || typeof rootRealPath !== "string") return false;
  if (candidateRealPath.length === 0 || rootRealPath.length === 0) return false;
  if (candidateRealPath.includes("\u0000") || rootRealPath.includes("\u0000")) return false;
  const rel = relative(resolve(rootRealPath), resolve(candidateRealPath));
  return rel === "" || (rel !== ".." && !rel.startsWith("../") && !rel.startsWith("..\\") && !isAbsolute(rel));
}

export type FolderRootValidation =
  | { ok: true; realPath: string; label: string }
  | { ok: false; error: string; status: 400 | 403 };

/** Validates a user-supplied folder root path and resolves its realpath. */
export async function validateFolderRoot(rawPath: string): Promise<FolderRootValidation> {
  if (typeof rawPath !== "string") return { ok: false, error: "invalid folder path", status: 400 };
  if (rawPath.trim().length === 0) return { ok: false, error: "folder path is empty", status: 400 };
  if (rawPath.includes("\u0000") || /[\u0000-\u001f\u007f]/.test(rawPath)) {
    return { ok: false, error: "invalid folder path", status: 400 };
  }
  let realPathValue: string;
  try {
    const info = await stat(rawPath);
    if (!info.isDirectory()) return { ok: false, error: "path is not a directory", status: 400 };
    realPathValue = await realpath(rawPath);
  } catch {
    return { ok: false, error: "folder path does not exist or is not accessible", status: 400 };
  }
  if (realPathValue === "/" || /^[A-Za-z]:[\\/]?$/.test(realPathValue)) {
    return { ok: false, error: "filesystem root cannot be scanned", status: 403 };
  }
  const label = basename(realPathValue) || realPathValue;
  return { ok: true, realPath: realPathValue, label };
}

async function readHeaderBytes(
  filePath: string,
  maxBytes: number,
  knownSize?: number,
): Promise<Uint8Array> {
  let fileSize = knownSize;
  if (fileSize === undefined) {
    const info = await stat(filePath);
    if (!info.isFile()) return new Uint8Array(0);
    fileSize = info.size;
  }
  const targetLength = Math.min(maxBytes, fileSize);
  if (targetLength <= 0) return new Uint8Array(0);
  const handle = await open(filePath, "r");
  try {
    const buffer = new Uint8Array(targetLength);
    let total = 0;
    while (total < targetLength) {
      const { bytesRead } = await handle.read(buffer, total, targetLength - total, total);
      if (bytesRead <= 0) break;
      total += bytesRead;
    }
    return total === targetLength ? buffer : buffer.subarray(0, total);
  } finally {
    await handle.close();
  }
}

async function readTagsSafe(
  filePath: string,
  ext: string,
  knownSize?: number,
): Promise<ParsedAudioTags> {
  try {
    const header = await readHeaderBytes(filePath, MAX_HEADER_ART_BYTES, knownSize);
    if (header.length === 0) return {};
    return parseAudioMetadata(header, ext);
  } catch {
    return {};
  }
}

/** Reads embedded artwork from a file only when its realpath is inside the root. */
export async function extractEmbeddedArtwork(
  filePath: string,
  rootRealPath: string,
): Promise<EmbeddedArtwork | null> {
  try {
    const root = await realpath(rootRealPath);
    const candidate = await realpath(filePath);
    if (!isPathInsideRoot(candidate, root)) return null;
    const ext = extname(candidate).toLowerCase();
    const tags = await readTagsSafe(candidate, ext);
    return tags.artwork ?? null;
  } catch {
    return null;
  }
}

/** Maps a scanned file to the public local track shape; never exposes filesystem paths. */
export function toLocalAudioTrack(file: ScannedAudioFile): LocalAudioTrack {
  const fallback = parseFilenameFallback(file.relPath);
  const titleRaw = typeof file.tags.title === "string" ? file.tags.title.trim() : "";
  const artistRaw = typeof file.tags.artist === "string" ? file.tags.artist.trim() : "";
  const albumRaw = typeof file.tags.album === "string" ? file.tags.album.trim() : "";
  const hasArtwork = file.tags.artwork !== undefined;
  const track: LocalAudioTrack = {
    id: file.id,
    folderId: file.folderId,
    source: "local",
    title: titleRaw.length > 0 ? titleRaw : fallback.title,
    artist: artistRaw.length > 0 ? artistRaw : fallback.artist,
    ...(albumRaw.length > 0 ? { album: albumRaw } : {}),
    ...(file.tags.durationSec !== undefined ? { durationSec: file.tags.durationSec } : {}),
    ext: file.ext,
    sizeBytes: file.sizeBytes,
    mtimeMs: file.mtimeMs,
    mimeType: file.mimeType,
    hasArtwork,
    ...(hasArtwork ? { artworkUrl: `/local/tracks/${file.id}/art` } : {}),
    streamUrl: `/local/tracks/${file.id}/stream`,
  };
  return track;
}

// ---------------------------------------------------------------------------
// Safe recursive folder scan
// ---------------------------------------------------------------------------

interface ScanDirFrame {
  dir: string;
  rel: string;
  depth: number;
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Recursively scans a folder for supported audio files. Skips hidden entries,
 * rejects symlinks escaping the root, guards against cycles, caps depth and
 * file count, and reuses previously parsed tags when size+mtime are unchanged.
 */
export async function scanLocalFolder(
  folderId: string,
  rootRealPath: string,
  previousByPath?: ReadonlyMap<string, ScannedAudioFile>,
  options?: { maxDepth?: number; maxFiles?: number },
): Promise<FolderScanResult> {
  const previous = previousByPath ?? new Map<string, ScannedAudioFile>();
  const requestedDepth = options?.maxDepth ?? MAX_SCAN_DEPTH;
  const requestedFiles = options?.maxFiles ?? MAX_SCAN_FILES;
  const maxDepth = Number.isFinite(requestedDepth) ? Math.max(0, Math.floor(requestedDepth)) : MAX_SCAN_DEPTH;
  const maxFiles = Number.isFinite(requestedFiles) ? Math.max(0, Math.floor(requestedFiles)) : MAX_SCAN_FILES;

  let root: string;
  try {
    root = await realpath(rootRealPath);
  } catch {
    return { scanned: 0, added: 0, updated: 0, removed: previous.size, tracks: [] };
  }

  const tracks: ScannedAudioFile[] = [];
  const seenIds = new Set<string>();
  const visitedDirs = new Set<string>([root]);
  const stack: ScanDirFrame[] = [{ dir: root, rel: "", depth: 0 }];

  while (stack.length > 0 && tracks.length < maxFiles) {
    const frame = stack.pop()!;
    let entries;
    try {
      entries = await readdir(frame.dir, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a: { name: string }, b: { name: string }) => compareStrings(a.name, b.name));

    for (const entry of entries) {
      if (tracks.length >= maxFiles) break;
      const name = entry.name;
      if (name.length === 0 || name.startsWith(".")) continue;
      if (name.includes("\u0000")) continue;
      const fullPath = join(frame.dir, name);
      const relPath = frame.rel.length > 0 ? `${frame.rel}/${name}` : name;

      // Fast-skip known non-audio regular files without issuing lstat().
      if (entry.isFile() && !entry.isSymbolicLink() && !isSupportedAudioExt(relPath)) {
        continue;
      }

      let info;
      try {
        info = await lstat(fullPath);
      } catch {
        continue;
      }

      const isSymlink = info.isSymbolicLink();
      let isDir = info.isDirectory();
      let isFile = info.isFile();

      if (isSymlink) {
        let realTarget: string;
        try {
          realTarget = await realpath(fullPath);
        } catch {
          continue;
        }
        if (!isPathInsideRoot(realTarget, root)) continue;
        let targetInfo;
        try {
          targetInfo = await stat(realTarget);
        } catch {
          continue;
        }
        isDir = targetInfo.isDirectory();
        isFile = targetInfo.isFile();
        if (!isDir && !isFile) continue;
        if (isFile) info = targetInfo;
      }

      if (isDir) {
        if (frame.depth + 1 > maxDepth) continue;
        let realDir: string;
        try {
          realDir = await realpath(fullPath);
        } catch {
          continue;
        }
        if (!isPathInsideRoot(realDir, root)) continue;
        if (visitedDirs.has(realDir)) continue;
        visitedDirs.add(realDir);
        stack.push({ dir: fullPath, rel: relPath, depth: frame.depth + 1 });
        continue;
      }

      if (!isFile) continue;
      if (!isSupportedAudioExt(relPath)) continue;

      const sizeBytes = info.size;
      const mtimeMs = info.mtimeMs;

      // Incremental fast path: for unchanged regular files inside an already-verified
      // directory, skip realpath(), SHA-256 id computation, and header reads.
      if (!isSymlink) {
        const directPrev = previous.get(fullPath);
        if (
          directPrev !== undefined &&
          directPrev.sizeBytes === sizeBytes &&
          directPrev.mtimeMs === mtimeMs
        ) {
          if (seenIds.has(directPrev.id)) continue;
          seenIds.add(directPrev.id);
          tracks.push({
            id: directPrev.id,
            folderId,
            absPath: fullPath,
            relPath,
            ext: directPrev.ext,
            sizeBytes,
            mtimeMs,
            mimeType: directPrev.mimeType,
            tags: directPrev.tags,
          });
          continue;
        }
      }

      let canonical: string;
      try {
        canonical = await realpath(fullPath);
      } catch {
        continue;
      }
      if (!isPathInsideRoot(canonical, root)) continue;

      const id = computeOpaqueId(canonical);
      if (seenIds.has(id)) continue;
      seenIds.add(id);

      const ext = extname(name).toLowerCase();

      const prev = previous.get(fullPath) ?? previous.get(canonical);
      let tags: ParsedAudioTags;
      if (prev !== undefined && prev.sizeBytes === sizeBytes && prev.mtimeMs === mtimeMs) {
        tags = prev.tags;
      } else {
        tags = await readTagsSafe(canonical, ext, sizeBytes);
      }

      tracks.push({
        id,
        folderId,
        absPath: fullPath,
        relPath,
        ext,
        sizeBytes,
        mtimeMs,
        mimeType: audioMimeTypeForExt(ext),
        tags,
      });
    }
  }

  tracks.sort((a, b) => compareStrings(a.relPath, b.relPath));

  const currentPaths = new Set<string>();
  let added = 0;
  let updated = 0;
  for (const track of tracks) {
    currentPaths.add(track.absPath);
    const prev = previous.get(track.absPath);
    if (prev === undefined) {
      added++;
    } else if (
      prev.sizeBytes !== track.sizeBytes ||
      prev.mtimeMs !== track.mtimeMs ||
      prev.tags !== track.tags
    ) {
      updated++;
    }
  }
  let removed = 0;
  for (const key of previous.keys()) {
    if (!currentPaths.has(key)) removed++;
  }

  return { scanned: tracks.length, added, updated, removed, tracks };
}

/**
 * `/local/*` HTTP route handlers for Preet's local music folder library.
 *
 * Serves registered folder metadata, incremental rescans, opaque-id track
 * listings, Range-capable local audio streaming (200/206/416 + HEAD) and
 * embedded cover art. All filesystem paths stay server-side: tracks never
 * expose canonical or relative paths, and every stream/art request re-verifies
 * that the resolved file still lives inside its registered folder root.
 *
 * Unregistering a folder only drops in-memory metadata; user audio files on
 * disk are never unlinked or modified.
 */

import { closeSync, constants as fsConstants, openSync, readSync } from "node:fs";
import { realpath, stat } from "node:fs/promises";

import {
  type EmbeddedArtwork,
  type FolderScanResult,
  type LocalAudioTrack,
  type LocalFolderRecord,
  type ScannedAudioFile,
  computeOpaqueId,
  extractEmbeddedArtwork,
  isPathInsideRoot,
  scanLocalFolder,
  toLocalAudioTrack,
  validateFolderRoot,
} from "./local_folder_scanner";

const OPAQUE_ID_RE = /^[0-9a-f]{1,64}$/i;
const STREAM_CHUNK_BYTES = 64 * 1024;
const MAX_ARTWORK_BYTES = 8 * 1024 * 1024;
const DEFAULT_CONTENT_TYPE = "application/octet-stream";
const SAFE_MIME_RE = /^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/i;

export interface LocalFolderRouteHelpers {
  json: (req: Request, status: number, body: unknown) => Response;
  readJson: (
    req: Request,
    maxBytes?: number,
  ) => Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; error: string }>;
  maxBodyBytes?: number;
}

export interface LocalFolderScanSummary {
  readonly scanned: number;
  readonly added: number;
  readonly updated: number;
  readonly removed: number;
}

export interface LocalFolderRegistry {
  listFolders(): LocalFolderRecord[];
  getFolder(id: string): LocalFolderRecord | undefined;
  getTrack(id: string): ScannedAudioFile | undefined;
  listTracks(folderId?: string): LocalAudioTrack[];
  registerFolder(realPath: string, label: string): LocalFolderRecord;
  removeFolder(id: string): boolean;
  rescanFolder(id: string): Promise<LocalFolderScanSummary | null>;
  rescanAll(): Promise<LocalFolderScanSummary>;
}

export type ByteRangeResult =
  | { kind: "none" }
  | { kind: "range"; start: number; end: number }
  | { kind: "unsatisfiable" };

/**
 * Parses a single-range `Range` header against a known total size.
 * Supports `bytes=start-end`, `bytes=start-` and `bytes=-suffix`.
 * Malformed, multi-range or unsatisfiable ranges yield `unsatisfiable`.
 */
export function parseByteRange(header: string | null, totalSize: number): ByteRangeResult {
  if (header === null || typeof header !== "string") return { kind: "none" };
  const trimmed = header.trim();
  if (trimmed.length === 0) return { kind: "none" };

  const match = /^bytes=(\d*)-(\d*)$/i.exec(trimmed);
  if (!match) return { kind: "unsatisfiable" };
  const rawStart = match[1] ?? "";
  const rawEnd = match[2] ?? "";
  if (rawStart.length === 0 && rawEnd.length === 0) return { kind: "unsatisfiable" };

  const total = Number.isFinite(totalSize) && totalSize > 0 ? Math.floor(totalSize) : 0;
  if (total <= 0) return { kind: "unsatisfiable" };

  if (rawStart.length === 0) {
    const suffix = Number(rawEnd);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return { kind: "unsatisfiable" };
    const start = Math.max(0, total - suffix);
    return { kind: "range", start, end: total - 1 };
  }

  const start = Number(rawStart);
  if (!Number.isSafeInteger(start) || start < 0 || start >= total) return { kind: "unsatisfiable" };
  if (rawEnd.length === 0) return { kind: "range", start, end: total - 1 };

  const parsedEnd = Number(rawEnd);
  if (!Number.isSafeInteger(parsedEnd) || parsedEnd < start) return { kind: "unsatisfiable" };
  return { kind: "range", start, end: Math.min(parsedEnd, total - 1) };
}

// ---------------------------------------------------------------------------
// In-memory registry
// ---------------------------------------------------------------------------

interface FolderEntry {
  record: LocalFolderRecord;
  filesByAbsPath: Map<string, ScannedAudioFile>;
}

export function createLocalFolderRegistry(): LocalFolderRegistry {
  const folders = new Map<string, FolderEntry>();
  const tracksById = new Map<string, ScannedAudioFile>();

  const rebuildTrackIndex = (): void => {
    tracksById.clear();
    for (const entry of folders.values()) {
      for (const file of entry.filesByAbsPath.values()) {
        if (!tracksById.has(file.id)) tracksById.set(file.id, file);
      }
    }
  };

  const listFolders = (): LocalFolderRecord[] => {
    const out: LocalFolderRecord[] = [];
    for (const entry of folders.values()) out.push(entry.record);
    return out;
  };

  const getFolder = (id: string): LocalFolderRecord | undefined => folders.get(id)?.record;

  const getTrack = (id: string): ScannedAudioFile | undefined => tracksById.get(id);

  const listTracks = (folderId?: string): LocalAudioTrack[] => {
    const out: LocalAudioTrack[] = [];
    if (folderId !== undefined && folderId.length > 0) {
      const entry = folders.get(folderId);
      if (!entry) return out;
      for (const file of entry.filesByAbsPath.values()) out.push(toLocalAudioTrack(file));
      return out;
    }
    for (const entry of folders.values()) {
      for (const file of entry.filesByAbsPath.values()) out.push(toLocalAudioTrack(file));
    }
    return out;
  };

  const registerFolder = (realPath: string, label: string): LocalFolderRecord => {
    const id = computeOpaqueId(realPath);
    const existing = folders.get(id);
    if (existing) return existing.record;
    const record: LocalFolderRecord = {
      id,
      path: realPath,
      label,
      addedAtMs: Date.now(),
      trackCount: 0,
    };
    folders.set(id, { record, filesByAbsPath: new Map() });
    return record;
  };

  const removeFolder = (id: string): boolean => {
    if (!folders.has(id)) return false;
    folders.delete(id);
    rebuildTrackIndex();
    return true;
  };

  const rescanFolder = async (id: string): Promise<LocalFolderScanSummary | null> => {
    const entry = folders.get(id);
    if (!entry) return null;
    const previous = entry.filesByAbsPath;
    const result: FolderScanResult = await scanLocalFolder(entry.record.id, entry.record.path, previous);
    // The folder may have been unregistered while the scan was in flight.
    if (folders.get(id) !== entry) return null;

    const nextFiles = new Map<string, ScannedAudioFile>();
    for (const file of result.tracks) {
      if (!nextFiles.has(file.absPath)) nextFiles.set(file.absPath, file);
    }
    entry.filesByAbsPath = nextFiles;
    entry.record = {
      ...entry.record,
      lastScannedAtMs: Date.now(),
      trackCount: nextFiles.size,
    };
    rebuildTrackIndex();
    return {
      scanned: result.scanned,
      added: result.added,
      updated: result.updated,
      removed: result.removed,
    };
  };

  const rescanAll = async (): Promise<LocalFolderScanSummary> => {
    let scanned = 0;
    let added = 0;
    let updated = 0;
    let removed = 0;
    for (const id of Array.from(folders.keys())) {
      const summary = await rescanFolder(id);
      if (!summary) continue;
      scanned += summary.scanned;
      added += summary.added;
      updated += summary.updated;
      removed += summary.removed;
    }
    return { scanned, added, updated, removed };
  };

  return {
    listFolders,
    getFolder,
    getTrack,
    listTracks,
    registerFolder,
    removeFolder,
    rescanFolder,
    rescanAll,
  };
}

export const defaultLocalFolderRegistry: LocalFolderRegistry = createLocalFolderRegistry();

// ---------------------------------------------------------------------------
// Stream / artwork helpers
// ---------------------------------------------------------------------------

const isOpaqueId = (value: string): boolean => OPAQUE_ID_RE.test(value);

const safeContentType = (raw: string): string => {
  if (typeof raw !== "string") return DEFAULT_CONTENT_TYPE;
  const base = raw.split(";")[0].trim();
  return SAFE_MIME_RE.test(base) ? base : DEFAULT_CONTENT_TYPE;
};

function jsonWithHeaders(
  req: Request,
  h: LocalFolderRouteHelpers,
  status: number,
  body: unknown,
  extra: Record<string, string>,
): Response {
  const base = h.json(req, status, body);
  const headers = new Headers(base.headers);
  for (const [name, value] of Object.entries(extra)) headers.set(name, value);
  return new Response(base.body, { status: base.status, headers });
}

interface ResolvedTrackFile {
  readonly ok: true;
  readonly realPath: string;
  readonly size: number;
  readonly folder: LocalFolderRecord;
}

interface ResolvedTrackFileError {
  readonly ok: false;
  readonly status: 403 | 404;
  readonly error: string;
}

async function resolveTrackFile(
  registry: LocalFolderRegistry,
  track: ScannedAudioFile,
): Promise<ResolvedTrackFile | ResolvedTrackFileError> {
  const folder = registry.getFolder(track.folderId);
  if (!folder) return { ok: false, status: 404, error: "folder not found" };

  let rootInfo;
  try {
    rootInfo = await stat(folder.path);
  } catch {
    return { ok: false, status: 404, error: "folder no longer exists" };
  }
  if (!rootInfo.isDirectory()) return { ok: false, status: 404, error: "folder no longer exists" };

  let fileReal: string;
  try {
    fileReal = await realpath(track.absPath);
  } catch {
    return { ok: false, status: 404, error: "track file not found" };
  }
  if (!isPathInsideRoot(fileReal, folder.path)) {
    return { ok: false, status: 403, error: "track path escapes folder root" };
  }

  let fileInfo;
  try {
    fileInfo = await stat(fileReal);
  } catch {
    return { ok: false, status: 404, error: "track file not found" };
  }
  if (!fileInfo.isFile()) return { ok: false, status: 404, error: "track file not found" };

  return { ok: true, realPath: fileReal, size: fileInfo.size, folder };
}

/** Streams a bounded byte slice of a local file with natural backpressure. */
function createFileRangeStream(filePath: string, start: number, endInclusive: number): ReadableStream<Uint8Array> {
  let fd: number | null = null;
  let cursor = start;
  const closeFd = (): void => {
    if (fd !== null) {
      const current = fd;
      fd = null;
      try {
        closeSync(current);
      } catch {
        // ignore close errors
      }
    }
  };

  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (fd === null) {
        try {
          fd = openSync(filePath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
        } catch {
          controller.close();
          return;
        }
      }
      const remaining = endInclusive - cursor + 1;
      if (remaining <= 0) {
        closeFd();
        controller.close();
        return;
      }
      const toRead = Math.min(STREAM_CHUNK_BYTES, remaining);
      const buffer = new Uint8Array(toRead);
      let bytesRead = 0;
      try {
        bytesRead = readSync(fd, buffer, 0, toRead, cursor);
      } catch {
        closeFd();
        controller.close();
        return;
      }
      if (bytesRead <= 0) {
        closeFd();
        controller.close();
        return;
      }
      cursor += bytesRead;
      controller.enqueue(bytesRead === buffer.byteLength ? buffer : buffer.subarray(0, bytesRead));
      if (cursor > endInclusive) {
        closeFd();
        controller.close();
      }
    },
    cancel() {
      closeFd();
    },
  });
}

function normalizeArtwork(value: EmbeddedArtwork | undefined | null): EmbeddedArtwork | null {
  if (!value || typeof value !== "object") return null;
  const mimeType = value.mimeType;
  if (mimeType !== "image/jpeg" && mimeType !== "image/png") return null;
  const data = value.data;
  if (!(data instanceof Uint8Array)) return null;
  if (data.byteLength <= 0 || data.byteLength > MAX_ARTWORK_BYTES) return null;
  return { mimeType, data };
}

// ---------------------------------------------------------------------------
// Route handlers
// ---------------------------------------------------------------------------

async function handleStreamRoute(
  req: Request,
  h: LocalFolderRouteHelpers,
  registry: LocalFolderRegistry,
  trackId: string,
): Promise<Response> {
  const method = req.method.toUpperCase();
  if (!isOpaqueId(trackId)) return h.json(req, 400, { ok: false, error: "invalid track id" });
  const track = registry.getTrack(trackId);
  if (!track) return h.json(req, 404, { ok: false, error: "track not found" });

  const resolved = await resolveTrackFile(registry, track);
  if (!resolved.ok) return h.json(req, resolved.status, { ok: false, error: resolved.error });

  const totalSize = resolved.size;
  const contentType = safeContentType(track.mimeType);
  const range = parseByteRange(req.headers.get("range"), totalSize);

  if (range.kind === "unsatisfiable") {
    const extra: Record<string, string> = {
      "Content-Range": `bytes */${totalSize}`,
      "Accept-Ranges": "bytes",
    };
    if (method === "HEAD") {
      const base = h.json(req, 416, { ok: false, error: "range not satisfiable" });
      const headers = new Headers(base.headers);
      for (const [name, value] of Object.entries(extra)) headers.set(name, value);
      return new Response(null, { status: 416, headers });
    }
    return jsonWithHeaders(req, h, 416, { ok: false, error: "range not satisfiable" }, extra);
  }

  const isPartial = range.kind === "range";
  const start = isPartial ? range.start : 0;
  const end = isPartial ? range.end : totalSize - 1;
  const length = isPartial ? end - start + 1 : totalSize;

  const headers: Record<string, string> = {
    "Content-Type": contentType,
    "Accept-Ranges": "bytes",
    "Content-Length": String(length),
    "Cache-Control": "private, max-age=0",
    "X-Content-Type-Options": "nosniff",
  };
  if (isPartial) headers["Content-Range"] = `bytes ${start}-${end}/${totalSize}`;

  const status = isPartial ? 206 : 200;
  if (method === "HEAD") return new Response(null, { status, headers });
  if (length <= 0) return new Response(new Uint8Array(0), { status, headers });
  return new Response(createFileRangeStream(resolved.realPath, start, end), { status, headers });
}

async function handleArtRoute(
  req: Request,
  h: LocalFolderRouteHelpers,
  registry: LocalFolderRegistry,
  trackId: string,
): Promise<Response> {
  const method = req.method.toUpperCase();
  if (!isOpaqueId(trackId)) return h.json(req, 400, { ok: false, error: "invalid track id" });
  const track = registry.getTrack(trackId);
  if (!track) return h.json(req, 404, { ok: false, error: "track not found" });

  const resolved = await resolveTrackFile(registry, track);
  if (!resolved.ok) return h.json(req, resolved.status, { ok: false, error: resolved.error });

  let artwork = normalizeArtwork(track.tags.artwork);
  if (!artwork) {
    try {
      artwork = normalizeArtwork(await extractEmbeddedArtwork(resolved.realPath, resolved.folder.path));
    } catch {
      artwork = null;
    }
  }
  if (!artwork) return h.json(req, 404, { ok: false, error: "artwork not found" });

  const headers: Record<string, string> = {
    "Content-Type": artwork.mimeType,
    "Content-Length": String(artwork.data.byteLength),
    "Cache-Control": "private, max-age=86400",
    "X-Content-Type-Options": "nosniff",
  };
  if (method === "HEAD") return new Response(null, { status: 200, headers });
  return new Response(artwork.data, { status: 200, headers });
}

export async function handleLocalFolderRoute(
  req: Request,
  path: string,
  h: LocalFolderRouteHelpers,
  registry: LocalFolderRegistry = defaultLocalFolderRegistry,
): Promise<Response | null> {
  if (typeof path !== "string" || !path.startsWith("/local/")) return null;
  const method = req.method.toUpperCase();

  if (path === "/local/folders") {
    if (method === "GET") {
      return h.json(req, 200, { ok: true, folders: registry.listFolders() });
    }
    if (method === "POST") {
      const body = await h.readJson(req, h.maxBodyBytes);
      if (!body.ok) return h.json(req, 400, { ok: false, error: body.error });
      const rawPath = body.data.path;
      if (typeof rawPath !== "string" || rawPath.trim().length === 0) {
        return h.json(req, 400, { ok: false, error: "path must be a non-empty string" });
      }
      const validation = await validateFolderRoot(rawPath);
      if (!validation.ok) return h.json(req, validation.status, { ok: false, error: validation.error });

      const folderId = computeOpaqueId(validation.realPath);
      const existing = registry.getFolder(folderId);
      if (existing) {
        let scan: LocalFolderScanSummary | null;
        try {
          scan = await registry.rescanFolder(folderId);
        } catch {
          return h.json(req, 500, { ok: false, error: "folder scan failed" });
        }
        if (!scan) return h.json(req, 404, { ok: false, error: "folder not found" });
        const folder = registry.getFolder(folderId) ?? existing;
        return h.json(req, 200, { ok: true, folder, scan: { ...scan } });
      }

      registry.registerFolder(validation.realPath, validation.label);
      let scan: LocalFolderScanSummary | null;
      try {
        scan = await registry.rescanFolder(folderId);
      } catch {
        registry.removeFolder(folderId);
        return h.json(req, 500, { ok: false, error: "folder scan failed" });
      }
      if (!scan) {
        registry.removeFolder(folderId);
        return h.json(req, 500, { ok: false, error: "folder scan failed" });
      }
      const folder = registry.getFolder(folderId);
      if (!folder) return h.json(req, 500, { ok: false, error: "folder scan failed" });
      return h.json(req, 201, { ok: true, folder, scan: { ...scan } });
    }
    return h.json(req, 405, { ok: false, error: "method not allowed" });
  }

  if (path.startsWith("/local/folders/")) {
    if (method !== "DELETE") return h.json(req, 405, { ok: false, error: "method not allowed" });
    const folderId = path.slice("/local/folders/".length);
    if (!isOpaqueId(folderId)) return h.json(req, 400, { ok: false, error: "invalid folder id" });
    if (!registry.removeFolder(folderId)) {
      return h.json(req, 404, { ok: false, error: "folder not found" });
    }
    return h.json(req, 200, { ok: true, removedId: folderId });
  }

  if (path === "/local/scan") {
    if (method !== "POST") return h.json(req, 405, { ok: false, error: "method not allowed" });
    try {
      const summary = await registry.rescanAll();
      return h.json(req, 200, { ok: true, ...summary });
    } catch {
      return h.json(req, 500, { ok: false, error: "folder scan failed" });
    }
  }

  if (path === "/local/tracks") {
    if (method !== "GET") return h.json(req, 405, { ok: false, error: "method not allowed" });
    const url = new URL(req.url);
    const rawFolderId = url.searchParams.get("folderId");
    let folderId: string | undefined;
    if (rawFolderId !== null && rawFolderId.trim().length > 0) {
      const trimmed = rawFolderId.trim();
      if (!isOpaqueId(trimmed)) return h.json(req, 400, { ok: false, error: "invalid folderId" });
      folderId = trimmed;
    }
    return h.json(req, 200, { ok: true, tracks: registry.listTracks(folderId) });
  }

  const streamMatch = /^\/local\/tracks\/([^/]+)\/stream$/.exec(path);
  if (streamMatch) {
    if (method !== "GET" && method !== "HEAD") {
      return h.json(req, 405, { ok: false, error: "method not allowed" });
    }
    return handleStreamRoute(req, h, registry, streamMatch[1]!);
  }

  const artMatch = /^\/local\/tracks\/([^/]+)\/art$/.exec(path);
  if (artMatch) {
    if (method !== "GET" && method !== "HEAD") {
      return h.json(req, 405, { ok: false, error: "method not allowed" });
    }
    return handleArtRoute(req, h, registry, artMatch[1]!);
  }

  return h.json(req, 404, { ok: false, error: "not found" });
}

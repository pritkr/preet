/**
 * Local folder & audio library HTTP route handlers (`/local/*`) for Preet's
 * localhost dev media bridge.
 *
 * All routes sit behind the bridge's bearer-token & loopback request gate
 * (`evaluateRequestGate`). Every path lookup enforces canonical root
 * confinement (`isPathWithinRoot` + `realpath`), opaque ID validation,
 * strict `4 MiB` embedded artwork caps, and RFC 9110 single byte-range
 * (`206 Partial Content`) audio streaming. Raw filesystem paths are never
 * exposed in track responses or error bodies.
 */

import { realpath, stat } from "node:fs/promises";
import {
  MAX_HEADER_ART_BYTES,
  type LocalAudioTrack,
  type LocalFolderRecord,
  type ScannedAudioFile,
  computeOpaqueId,
  extractEmbeddedArtwork,
  scanLocalFolder,
  toLocalAudioTrack,
  validateFolderRoot,
} from "./local_folder_scanner";
import { isPathWithinRoot } from "./local_library";

export const MAX_LOCAL_ART_BYTES = MAX_HEADER_ART_BYTES; // 4 MiB

const OPAQUE_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const BYTE_RANGE_RE = /^bytes=(\d*)-(\d*)$/;

export interface LocalRouteHelpers {
  json: (req: Request, status: number, body: unknown, extraHeaders?: Record<string, string>) => Response;
  readJson: (req: Request, maxBytes?: number) => Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; error: string }>;
  corsHeaders?: (req: Request) => Record<string, string>;
}

export interface LocalLibraryRouterOptions {
  /** Optional allowlist of canonical root directories confining POST /local/folders. */
  allowedRoots?: readonly string[];
  /** Optional max recursion depth passed to scanLocalFolder. */
  maxDepth?: number;
  /** Optional max file count passed to scanLocalFolder. */
  maxFiles?: number;
}

export interface LocalLibraryRouter {
  handleLocalRoute(req: Request, path: string, helpers: LocalRouteHelpers): Promise<Response | null>;
  listFolders(): LocalFolderRecord[];
  listTracks(): LocalAudioTrack[];
  clear(): void;
}

export interface ParsedByteRange {
  readonly start: number;
  readonly end: number;
}

/**
 * Parses a single HTTP `Range: bytes=...` header against `totalSize`.
 * Rejects multi-ranges, non-byte units, inverted bounds, and out-of-range
 * starts so callers can return `416 Range Not Satisfiable`.
 */
export function parseByteRange(rawHeader: string, totalSize: number): ParsedByteRange | null {
  if (typeof rawHeader !== "string" || rawHeader.length > 128) return null;
  if (!Number.isSafeInteger(totalSize) || totalSize <= 0) return null;
  const trimmed = rawHeader.trim();
  const match = BYTE_RANGE_RE.exec(trimmed);
  if (!match) return null;
  const startRaw = match[1] ?? "";
  const endRaw = match[2] ?? "";
  if (startRaw === "" && endRaw === "") return null;

  if (startRaw === "") {
    // Suffix range: bytes=-N
    const suffixLen = Number.parseInt(endRaw, 10);
    if (!Number.isSafeInteger(suffixLen) || suffixLen <= 0) return null;
    const start = Math.max(0, totalSize - suffixLen);
    return { start, end: totalSize - 1 };
  }

  const start = Number.parseInt(startRaw, 10);
  if (!Number.isSafeInteger(start) || start < 0 || start >= totalSize) return null;

  if (endRaw === "") {
    return { start, end: totalSize - 1 };
  }

  const end = Number.parseInt(endRaw, 10);
  if (!Number.isSafeInteger(end) || end < start) return null;
  return { start, end: Math.min(end, totalSize - 1) };
}

function isValidOpaqueId(raw: unknown): raw is string {
  return typeof raw === "string" && OPAQUE_ID_RE.test(raw);
}

function hasTraversalSegment(rawPath: string): boolean {
  const segments = rawPath.split(/[\\/]+/);
  return segments.some((seg) => seg === "..");
}

function decodeTrackId(rawSegment: string): string | null {
  if (!rawSegment || rawSegment.includes("/") || rawSegment.includes("\\")) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawSegment);
  } catch {
    return null;
  }
  if (!isValidOpaqueId(decoded)) return null;
  return decoded;
}

function toWireLocalTrack(file: ScannedAudioFile): LocalAudioTrack {
  const base = toLocalAudioTrack(file);
  return {
    ...base,
    ...(base.hasArtwork ? { artworkUrl: `/local/art/${file.id}` } : {}),
    streamUrl: `/local/stream/${file.id}`,
  };
}

function extraCors(req: Request, helpers: LocalRouteHelpers): Record<string, string> {
  return helpers.corsHeaders ? helpers.corsHeaders(req) : {};
}

export function createLocalLibraryRouter(options: LocalLibraryRouterOptions = {}): LocalLibraryRouter {
  const folders = new Map<string, LocalFolderRecord>();
  const foldersByRealPath = new Map<string, string>();
  const filesByFolder = new Map<string, Map<string, ScannedAudioFile>>();
  const tracksById = new Map<string, ScannedAudioFile>();

  const maxDepth = options.maxDepth;
  const maxFiles = options.maxFiles;
  const configuredAllowedRoots = options.allowedRoots ? [...options.allowedRoots] : null;

  async function isWithinAllowedRoots(candidateRealPath: string): Promise<boolean> {
    if (!configuredAllowedRoots) return true;
    for (const rawRoot of configuredAllowedRoots) {
      if (typeof rawRoot !== "string" || rawRoot.trim().length === 0) continue;
      try {
        const realAllowed = await realpath(rawRoot);
        if (isPathWithinRoot(candidateRealPath, realAllowed)) return true;
      } catch {
        // Ignore unresolvable configured root entries.
      }
    }
    return false;
  }

  async function resolveConfinedTrackFile(
    trackId: string,
  ): Promise<
    | { ok: true; file: ScannedAudioFile; folder: LocalFolderRecord; realRootPath: string; realFilePath: string; sizeBytes: number }
    | { ok: false; status: 403 | 404; error: string }
  > {
    const file = tracksById.get(trackId);
    if (!file) return { ok: false, status: 404, error: "track not found" };
    const folder = folders.get(file.folderId);
    if (!folder) return { ok: false, status: 404, error: "track folder not found" };

    let realRoot: string;
    let realFile: string;
    try {
      realRoot = await realpath(folder.path);
      realFile = await realpath(file.absPath);
    } catch {
      return { ok: false, status: 404, error: "track file not found" };
    }

    if (!(await isWithinAllowedRoots(realRoot))) {
      return { ok: false, status: 403, error: "forbidden path outside allowed roots" };
    }
    if (!isPathWithinRoot(realFile, realRoot)) {
      return { ok: false, status: 403, error: "forbidden path outside folder root" };
    }

    try {
      const info = await stat(realFile);
      if (!info.isFile() || !Number.isFinite(info.size) || info.size < 0) {
        return { ok: false, status: 404, error: "track file not available" };
      }
      return { ok: true, file, folder, realRootPath: realRoot, realFilePath: realFile, sizeBytes: info.size };
    } catch {
      return { ok: false, status: 404, error: "track file not found" };
    }
  }

  function listFolders(): LocalFolderRecord[] {
    return Array.from(folders.values());
  }

  function listTracks(folderId?: string): LocalAudioTrack[] {
    if (folderId !== undefined) {
      const folderFiles = filesByFolder.get(folderId);
      if (!folderFiles) return [];
      return Array.from(folderFiles.values()).map(toWireLocalTrack);
    }
    const out: LocalAudioTrack[] = [];
    for (const file of tracksById.values()) {
      out.push(toWireLocalTrack(file));
    }
    return out;
  }

  function clear(): void {
    folders.clear();
    foldersByRealPath.clear();
    filesByFolder.clear();
    tracksById.clear();
  }

  async function scanSingleFolder(folder: LocalFolderRecord): Promise<ScannedAudioFile[]> {
    const previous = filesByFolder.get(folder.id) ?? new Map<string, ScannedAudioFile>();
    const scanOpts: { maxDepth?: number; maxFiles?: number } = {};
    if (maxDepth !== undefined) scanOpts.maxDepth = maxDepth;
    if (maxFiles !== undefined) scanOpts.maxFiles = maxFiles;

    const result = await scanLocalFolder(folder.id, folder.path, previous, scanOpts);

    // Replace tracks belonging to this folder.
    for (const oldFile of previous.values()) {
      const current = tracksById.get(oldFile.id);
      if (current && current.folderId === folder.id) {
        tracksById.delete(oldFile.id);
      }
    }

    const nextByPath = new Map<string, ScannedAudioFile>();
    for (const scannedFile of result.tracks) {
      nextByPath.set(scannedFile.absPath, scannedFile);
      tracksById.set(scannedFile.id, scannedFile);
    }
    filesByFolder.set(folder.id, nextByPath);

    const updatedFolder: LocalFolderRecord = {
      ...folder,
      lastScannedAtMs: Date.now(),
      trackCount: result.tracks.length,
    };
    folders.set(folder.id, updatedFolder);
    return result.tracks;
  }

  async function handleLocalRoute(
    req: Request,
    path: string,
    helpers: LocalRouteHelpers,
  ): Promise<Response | null> {
    if (!path.startsWith("/local/")) return null;
    const method = req.method.toUpperCase();

    if (path === "/local/folders") {
      if (method === "GET") {
        return helpers.json(req, 200, { ok: true, folders: listFolders() });
      }
      if (method === "POST") {
        const body = await helpers.readJson(req);
        if (!body.ok) return helpers.json(req, 400, { ok: false, error: body.error });
        const rawPath = body.data.path;
        if (typeof rawPath !== "string" || rawPath.trim().length === 0 || rawPath.length > 4096) {
          return helpers.json(req, 400, { ok: false, error: "path must be a non-empty string" });
        }
        if (CONTROL_CHAR_RE.test(rawPath) || rawPath.includes("\u0000") || hasTraversalSegment(rawPath)) {
          return helpers.json(req, 400, { ok: false, error: "invalid folder path" });
        }
        const validated = await validateFolderRoot(rawPath);
        if (!validated.ok) {
          return helpers.json(req, validated.status, { ok: false, error: validated.error });
        }
        if (!(await isWithinAllowedRoots(validated.realPath))) {
          return helpers.json(req, 403, { ok: false, error: "folder path is outside allowed roots" });
        }
        const existingId = foldersByRealPath.get(validated.realPath);
        if (existingId) {
          const existing = folders.get(existingId);
          if (existing) {
            return helpers.json(req, 200, { ok: true, folder: existing });
          }
        }
        const id = computeOpaqueId(validated.realPath);
        const record: LocalFolderRecord = {
          id,
          path: validated.realPath,
          label: validated.label,
          addedAtMs: Date.now(),
          trackCount: 0,
        };
        folders.set(id, record);
        foldersByRealPath.set(validated.realPath, id);
        filesByFolder.set(id, new Map());
        return helpers.json(req, 201, { ok: true, folder: record });
      }
      return helpers.json(req, 405, { ok: false, error: "method not allowed" }, { Allow: "GET, POST" });
    }

    if (path === "/local/scan") {
      if (method !== "POST") {
        return helpers.json(req, 405, { ok: false, error: "method not allowed" }, { Allow: "POST" });
      }
      const body = await helpers.readJson(req);
      if (!body.ok) return helpers.json(req, 400, { ok: false, error: body.error });
      const rawFolderId = body.data.folderId;
      if (rawFolderId !== undefined && rawFolderId !== null && rawFolderId !== "") {
        if (!isValidOpaqueId(rawFolderId)) {
          return helpers.json(req, 400, { ok: false, error: "invalid folderId" });
        }
        const target = folders.get(rawFolderId);
        if (!target) {
          return helpers.json(req, 404, { ok: false, error: "folder not found" });
        }
        const scannedFiles = await scanSingleFolder(target);
        return helpers.json(req, 200, {
          ok: true,
          scanned: scannedFiles.length,
          tracks: scannedFiles.map(toWireLocalTrack),
        });
      }

      const allFiles: ScannedAudioFile[] = [];
      for (const folder of Array.from(folders.values())) {
        const scannedFiles = await scanSingleFolder(folder);
        allFiles.push(...scannedFiles);
      }
      return helpers.json(req, 200, {
        ok: true,
        scanned: allFiles.length,
        tracks: allFiles.map(toWireLocalTrack),
      });
    }

    if (path === "/local/tracks") {
      if (method !== "GET") {
        return helpers.json(req, 405, { ok: false, error: "method not allowed" }, { Allow: "GET" });
      }
      const url = new URL(req.url);
      const folderId = url.searchParams.get("folderId");
      if (folderId !== null && folderId !== "") {
        if (!isValidOpaqueId(folderId)) {
          return helpers.json(req, 400, { ok: false, error: "invalid folderId" });
        }
        return helpers.json(req, 200, { ok: true, tracks: listTracks(folderId) });
      }
      return helpers.json(req, 200, { ok: true, tracks: listTracks() });
    }

    if (path.startsWith("/local/art/")) {
      if (method !== "GET" && method !== "HEAD") {
        return helpers.json(req, 405, { ok: false, error: "method not allowed" }, { Allow: "GET, HEAD" });
      }
      const trackId = decodeTrackId(path.slice("/local/art/".length));
      if (!trackId) {
        return helpers.json(req, 400, { ok: false, error: "invalid trackId" });
      }
      const resolved = await resolveConfinedTrackFile(trackId);
      if (!resolved.ok) {
        return helpers.json(req, resolved.status, { ok: false, error: resolved.error });
      }
      const artwork = await extractEmbeddedArtwork(resolved.realFilePath, resolved.realRootPath);
      if (!artwork) {
        return helpers.json(req, 404, { ok: false, error: "artwork not found" });
      }
      if (artwork.data.byteLength > MAX_LOCAL_ART_BYTES) {
        return helpers.json(req, 413, { ok: false, error: "artwork exceeds 4 MiB limit" });
      }
      const headers: Record<string, string> = {
        ...extraCors(req, helpers),
        "Content-Type": artwork.mimeType,
        "Content-Length": String(artwork.data.byteLength),
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      };
      if (method === "HEAD") {
        return new Response(null, { status: 200, headers });
      }
      return new Response(artwork.data, { status: 200, headers });
    }

    if (path.startsWith("/local/stream/")) {
      if (method !== "GET" && method !== "HEAD") {
        return helpers.json(req, 405, { ok: false, error: "method not allowed" }, { Allow: "GET, HEAD" });
      }
      const trackId = decodeTrackId(path.slice("/local/stream/".length));
      if (!trackId) {
        return helpers.json(req, 400, { ok: false, error: "invalid trackId" });
      }
      const resolved = await resolveConfinedTrackFile(trackId);
      if (!resolved.ok) {
        return helpers.json(req, resolved.status, { ok: false, error: resolved.error });
      }
      const totalSize = resolved.sizeBytes;
      if (totalSize <= 0) {
        return helpers.json(req, 404, { ok: false, error: "track file is empty" });
      }
      const baseHeaders: Record<string, string> = {
        ...extraCors(req, helpers),
        "Accept-Ranges": "bytes",
        "Content-Type": resolved.file.mimeType,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Preet-Source": "local",
      };

      const rangeHeader = req.headers.get("range");
      let status: 200 | 206 = 200;
      let start = 0;
      let end = totalSize - 1;
      if (rangeHeader !== null && rangeHeader.trim() !== "") {
        const parsed = parseByteRange(rangeHeader, totalSize);
        if (!parsed) {
          return new Response(null, {
            status: 416,
            headers: {
              ...baseHeaders,
              "Content-Range": `bytes */${totalSize}`,
              "Content-Length": "0",
            },
          });
        }
        status = 206;
        start = parsed.start;
        end = parsed.end;
        baseHeaders["Content-Range"] = `bytes ${start}-${end}/${totalSize}`;
      }
      baseHeaders["Content-Length"] = String(end - start + 1);
      if (method === "HEAD") {
        return new Response(null, { status, headers: baseHeaders });
      }
      const body = Bun.file(resolved.realFilePath).slice(start, end + 1);
      return new Response(body, { status, headers: baseHeaders });
    }

    return null;
  }

  return {
    handleLocalRoute,
    listFolders,
    listTracks: () => listTracks(),
    clear,
  };
}

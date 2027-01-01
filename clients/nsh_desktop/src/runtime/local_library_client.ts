// Typed defensive HTTP client for the frozen Wave 4 local folder bridge routes.
// Zero node:* imports. Safe in NSH QuickJS and Bun.
// Malformed wire payloads are dropped silently; network/HTTP failures surface as clear Errors.

import type { Track } from "../model/player_model";

export interface LocalFolderRecord {
  readonly id: string;
  readonly path: string;
  readonly label: string;
  readonly addedAtMs: number;
  readonly lastScannedAtMs?: number;
  readonly trackCount: number;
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

export interface LocalScanSummary {
  readonly scanned: number;
  readonly added: number;
  readonly updated: number;
  readonly removed: number;
}

export interface LocalLibraryClientOptions {
  readonly baseUrl: string;
  readonly token?: string;
  readonly fetchImpl?: typeof fetch;
}

export interface LocalLibraryClient {
  listFolders(): Promise<LocalFolderRecord[]>;
  addFolder(path: string): Promise<{ folder: LocalFolderRecord; scan?: LocalScanSummary }>;
  removeFolder(folderId: string): Promise<void>;
  scanFolders(): Promise<LocalScanSummary>;
  listTracks(folderId?: string): Promise<LocalAudioTrack[]>;
  getStreamUrl(trackId: string): string;
  getArtworkUrl(trackId: string): string;
}

const MAX_ID_LEN = 256;
const MAX_TEXT_LEN = 300;
const MAX_URL_LEN = 2048;
const CONTROL_OR_SPACE_RE = /[\u0000-\u001f\u007f\s]/;
const ABSOLUTE_URL_RE = /^https?:\/\//i;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown, maxLen: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

function asFiniteNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function asNonNegativeInt(value: unknown): number {
  const num = asFiniteNumber(value);
  if (num === undefined || num <= 0) return 0;
  return Math.round(num);
}

function asPositiveTimestamp(value: unknown): number | undefined {
  const num = asFiniteNumber(value);
  if (num === undefined || num <= 0) return undefined;
  return Math.round(num);
}

function asSafeUrl(value: unknown): string | undefined {
  const raw = asString(value, MAX_URL_LEN);
  if (!raw) return undefined;
  if (CONTROL_OR_SPACE_RE.test(raw)) return undefined;
  if (raw.startsWith("/") && !raw.startsWith("//")) return raw;
  if (ABSOLUTE_URL_RE.test(raw)) return raw;
  return undefined;
}

function encodeId(id: string): string {
  return encodeURIComponent(typeof id === "string" ? id : "");
}

export function mapLocalFolderRecord(raw: unknown): LocalFolderRecord | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const id = asString(rec.id, MAX_ID_LEN);
  const path = asString(rec.path, 2048);
  if (!id || !path) return null;
  const label = asString(rec.label, MAX_TEXT_LEN) ?? path;
  const addedAtMs = asPositiveTimestamp(rec.addedAtMs) ?? 0;
  const lastScannedAtMs = asPositiveTimestamp(rec.lastScannedAtMs);
  const trackCount = asNonNegativeInt(rec.trackCount);
  return {
    id,
    path,
    label,
    addedAtMs,
    ...(lastScannedAtMs !== undefined ? { lastScannedAtMs } : {}),
    trackCount,
  };
}

export function mapLocalAudioTrack(raw: unknown): LocalAudioTrack | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const id = asString(rec.id, MAX_ID_LEN);
  const folderId = asString(rec.folderId, MAX_ID_LEN);
  if (!id || !folderId) return null;
  const artworkUrl = asSafeUrl(rec.artworkUrl);
  const hasArtwork = rec.hasArtwork === true || artworkUrl !== undefined;
  const title = asString(rec.title, MAX_TEXT_LEN) ?? "Untitled";
  const artist = asString(rec.artist, MAX_TEXT_LEN) ?? "Unknown Artist";
  const album = asString(rec.album, MAX_TEXT_LEN);
  const durationRaw = asFiniteNumber(rec.durationSec);
  const durationSec =
    durationRaw !== undefined && durationRaw > 0 ? Math.round(durationRaw * 100) / 100 : undefined;
  const ext = asString(rec.ext, 16) ?? "";
  const sizeBytes = asNonNegativeInt(rec.sizeBytes);
  const mtimeMs = asPositiveTimestamp(rec.mtimeMs) ?? 0;
  const mimeType = asString(rec.mimeType, 128) ?? "application/octet-stream";
  const streamUrl = asSafeUrl(rec.streamUrl) ?? `/local/tracks/${encodeId(id)}/stream`;
  return {
    id,
    folderId,
    source: "local",
    title,
    artist,
    ...(album ? { album } : {}),
    ...(durationSec !== undefined ? { durationSec } : {}),
    ext,
    sizeBytes,
    mtimeMs,
    mimeType,
    hasArtwork,
    ...(artworkUrl ? { artworkUrl } : {}),
    streamUrl,
  };
}

function mapScanSummary(raw: unknown): LocalScanSummary | undefined {
  const rec = asRecord(raw);
  if (!rec) return undefined;
  return {
    scanned: asNonNegativeInt(rec.scanned),
    added: asNonNegativeInt(rec.added),
    updated: asNonNegativeInt(rec.updated),
    removed: asNonNegativeInt(rec.removed),
  };
}

function stripTrailingSlashes(raw: string): string {
  return raw.trim().replace(/\/+$/, "");
}

function resolveLocalUrl(url: string, baseUrl?: string): string {
  if (ABSOLUTE_URL_RE.test(url)) return url;
  const base = typeof baseUrl === "string" ? stripTrailingSlashes(baseUrl) : "";
  if (!base) return url;
  return url.startsWith("/") ? `${base}${url}` : `${base}/${url}`;
}

export function localTrackToTrack(local: LocalAudioTrack, baseUrl?: string): Track {
  const explicitArtwork = asSafeUrl(local.artworkUrl);
  const artworkPath = explicitArtwork ?? (local.hasArtwork ? `/local/tracks/${encodeId(local.id)}/art` : undefined);
  const artworkUrl = artworkPath ? resolveLocalUrl(artworkPath, baseUrl) : undefined;
  const durationSec =
    typeof local.durationSec === "number" && Number.isFinite(local.durationSec) && local.durationSec > 0
      ? local.durationSec
      : undefined;
  const album = asString(local.album, MAX_TEXT_LEN);
  return {
    videoId: `local:${local.id}`,
    title: asString(local.title, MAX_TEXT_LEN) ?? "Untitled",
    artist: asString(local.artist, MAX_TEXT_LEN) ?? "Unknown Artist",
    ...(album ? { album } : {}),
    ...(durationSec !== undefined ? { durationSec } : {}),
    ...(artworkUrl ? { artworkUrl } : {}),
  };
}

function errorDetailFromBody(text: string): string {
  if (!text) return "";
  try {
    const parsed: unknown = JSON.parse(text);
    const rec = asRecord(parsed);
    if (!rec) return "";
    return asString(rec.error, MAX_TEXT_LEN) ?? "";
  } catch {
    return "";
  }
}

export function createLocalLibraryClient(options: LocalLibraryClientOptions): LocalLibraryClient {
  const baseUrl = stripTrailingSlashes(typeof options.baseUrl === "string" ? options.baseUrl : "");
  const token = typeof options.token === "string" ? options.token.trim() : "";
  const fetchImpl: typeof fetch = options.fetchImpl ?? fetch;

  const urlFor = (path: string): string => `${baseUrl}${path}`;

  const requestJson = async (method: string, path: string, body?: unknown): Promise<unknown> => {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    const init: RequestInit = { method, headers };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }
    const res = await fetchImpl(urlFor(path), init);
    const status = typeof res.status === "number" ? res.status : 0;
    const ok = typeof res.ok === "boolean" ? res.ok : status >= 200 && status < 300;
    if (!ok) {
      let detail = "";
      try {
        detail = errorDetailFromBody(await res.text());
      } catch {
        detail = "";
      }
      throw new Error(
        detail
          ? `Local library request failed (${status}): ${detail}`
          : `Local library request failed (${status})`,
      );
    }
    try {
      const text = await res.text();
      if (!text) return null;
      try {
        return JSON.parse(text) as unknown;
      } catch {
        return null;
      }
    } catch {
      return null;
    }
  };

  const listFolders = async (): Promise<LocalFolderRecord[]> => {
    const raw = await requestJson("GET", "/local/folders");
    const rec = asRecord(raw);
    if (rec && rec.ok === false) return [];
    const items = Array.isArray(raw) ? raw : rec && Array.isArray(rec.folders) ? rec.folders : [];
    const out: LocalFolderRecord[] = [];
    for (const item of items) {
      const mapped = mapLocalFolderRecord(item);
      if (mapped) out.push(mapped);
    }
    return out;
  };

  const addFolder = async (
    path: string,
  ): Promise<{ folder: LocalFolderRecord; scan?: LocalScanSummary }> => {
    const cleanPath = typeof path === "string" ? path.trim() : "";
    if (!cleanPath) throw new Error("Folder path is required.");
    const raw = await requestJson("POST", "/local/folders", { path: cleanPath });
    const rec = asRecord(raw);
    if (!rec) throw new Error("Malformed folder response.");
    if (rec.ok === false) {
      const msg = asString(rec.error, MAX_TEXT_LEN);
      throw new Error(msg ? `Couldn't add folder: ${msg}` : "Couldn't add folder.");
    }
    const folder = mapLocalFolderRecord(rec.folder ?? rec);
    if (!folder) throw new Error("Malformed folder response.");
    const scan = mapScanSummary(rec.scan);
    return { folder, ...(scan ? { scan } : {}) };
  };

  const removeFolder = async (folderId: string): Promise<void> => {
    const cleanId = typeof folderId === "string" ? folderId.trim() : "";
    if (!cleanId) throw new Error("Folder identifier is required.");
    const raw = await requestJson("DELETE", `/local/folders/${encodeId(cleanId)}`);
    const rec = asRecord(raw);
    if (rec && rec.ok === false) {
      const msg = asString(rec.error, MAX_TEXT_LEN);
      throw new Error(msg ? `Couldn't remove folder: ${msg}` : "Couldn't remove folder.");
    }
  };

  const scanFolders = async (): Promise<LocalScanSummary> => {
    const raw = await requestJson("POST", "/local/scan");
    const rec = asRecord(raw);
    if (rec && rec.ok === false) {
      const msg = asString(rec.error, MAX_TEXT_LEN);
      throw new Error(msg ? `Local scan failed: ${msg}` : "Local scan failed.");
    }
    return mapScanSummary(raw) ?? { scanned: 0, added: 0, updated: 0, removed: 0 };
  };

  const listTracks = async (folderId?: string): Promise<LocalAudioTrack[]> => {
    const cleanFolderId = typeof folderId === "string" ? folderId.trim() : "";
    const path = cleanFolderId
      ? `/local/tracks?folderId=${encodeId(cleanFolderId)}`
      : "/local/tracks";
    const raw = await requestJson("GET", path);
    const rec = asRecord(raw);
    if (rec && rec.ok === false) return [];
    const items = Array.isArray(raw) ? raw : rec && Array.isArray(rec.tracks) ? rec.tracks : [];
    const out: LocalAudioTrack[] = [];
    for (const item of items) {
      const mapped = mapLocalAudioTrack(item);
      if (mapped) out.push(mapped);
    }
    return out;
  };

  const getStreamUrl = (trackId: string): string =>
    `${baseUrl}/local/tracks/${encodeId(trackId)}/stream`;

  const getArtworkUrl = (trackId: string): string =>
    `${baseUrl}/local/tracks/${encodeId(trackId)}/art`;

  return {
    listFolders,
    addFolder,
    removeFolder,
    scanFolders,
    listTracks,
    getStreamUrl,
    getArtworkUrl,
  };
}

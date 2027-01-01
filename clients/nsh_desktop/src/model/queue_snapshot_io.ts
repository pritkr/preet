// Pure Preet desktop named queue snapshot persistence helpers.
// Zero "nsh" imports, zero node imports, zero raw color literals, zero network calls.
// Schema-validated JSON, bounded sizes, deduped names/entries, and zero secret fields.

import type { QueueEntry, Track } from "./player_model";

export const QUEUE_SNAPSHOT_SCHEMA = "preet.queue_snapshots.v1";
export const QUEUE_SNAPSHOT_VERSION = 1;
export const MAX_QUEUE_SNAPSHOTS = 50;
export const MAX_QUEUE_SNAPSHOT_ENTRIES = 500;
export const MAX_QUEUE_SNAPSHOT_PAYLOAD_BYTES = 512 * 1024;
export const MAX_QUEUE_SNAPSHOT_NAME_LEN = 80;
export const MAX_QUEUE_SNAPSHOT_ID_LEN = 128;
export const MAX_QUEUE_SNAPSHOT_TITLE_LEN = 500;
export const MAX_QUEUE_SNAPSHOT_ARTIST_LEN = 300;
export const MAX_QUEUE_SNAPSHOT_META_LEN = 200;
export const MAX_QUEUE_SNAPSHOT_URL_LEN = 2048;

const DEFAULT_TRACK_TITLE = "Unknown Title";
const DEFAULT_TRACK_ARTIST = "Unknown Artist";
const VIDEO_ID_PATTERN = /^[A-Za-z0-9_.:-]+$/;
const ENTRY_ID_PATTERN = /^[A-Za-z0-9_.:-]+$/;
const textEncoder = new TextEncoder();

export interface NamedQueueSnapshot {
  readonly id: string;
  readonly name: string;
  readonly updatedAtMs: number;
  readonly entries: readonly QueueEntry[];
  readonly activeEntryId: string | null;
  readonly activeIndex: number;
  readonly positionMs: number;
}

export interface SaveQueueSnapshotInput {
  readonly name: string;
  readonly entries: readonly QueueEntry[];
  readonly activeEntryId?: string | null;
  readonly activeIndex?: number;
  readonly positionMs?: number;
  readonly updatedAtMs?: number;
}

export interface RestoredQueueSnapshot {
  readonly name: string;
  readonly entries: QueueEntry[];
  readonly activeEntryId: string | null;
  readonly activeIndex: number;
  readonly positionMs: number;
}

export interface SerializedQueueSnapshotsJson {
  readonly schema: typeof QUEUE_SNAPSHOT_SCHEMA;
  readonly version: typeof QUEUE_SNAPSHOT_VERSION;
  readonly exportedAtMs: number;
  readonly snapshots: readonly NamedQueueSnapshot[];
}

export interface QueueSnapshotParseSuccess {
  readonly ok: true;
  readonly snapshots: readonly NamedQueueSnapshot[];
  readonly skippedSnapshots: number;
  readonly skippedEntries: number;
  readonly duplicateSnapshots: number;
  readonly duplicateEntries: number;
  readonly truncated: boolean;
}

export interface QueueSnapshotParseFailure {
  readonly ok: false;
  readonly error: string;
}

export type QueueSnapshotParseResult =
  | QueueSnapshotParseSuccess
  | QueueSnapshotParseFailure;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSafeIntegerish(value: number): boolean {
  return Number.isFinite(value) && value >= 0;
}

function normalizeTimestamp(value: unknown): number | undefined {
  if (typeof value !== "number" || !isSafeIntegerish(value)) return undefined;
  return Math.min(Number.MAX_SAFE_INTEGER, Math.round(value));
}

function cleanInline(value: unknown, maxLen: number): string {
  if (typeof value !== "string") return "";
  const cleaned = value
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  let cut = maxLen;
  const last = cleaned.charCodeAt(cut - 1);
  if (last >= 0xd800 && last <= 0xdbff) cut -= 1;
  return cleaned.slice(0, cut).trim();
}

function cleanToken(value: unknown, maxLen: number, pattern: RegExp): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLen) return "";
  if (!pattern.test(trimmed)) return "";
  return trimmed;
}

function sanitizeArtworkUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  if (value.length === 0 || value.length > MAX_QUEUE_SNAPSHOT_URL_LEN) return undefined;
  if (/[\u0000-\u001f\u007f]/.test(value) || /\s/.test(value)) return undefined;
  // Never persist signed URLs, tokens, query params, fragments, or credentials.
  if (value.includes("?") || value.includes("#")) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
    if (url.username.length > 0 || url.password.length > 0) return undefined;
    if (url.hostname.length === 0) return undefined;
    if (url.search.length > 0 || url.hash.length > 0) return undefined;
  } catch {
    return undefined;
  }
  return value;
}

export function sanitizeQueueSnapshotName(value: unknown): string {
  return cleanInline(value, MAX_QUEUE_SNAPSHOT_NAME_LEN);
}

export function queueSnapshotIdForName(name: unknown): string {
  return sanitizeQueueSnapshotName(name).toLowerCase();
}

function sanitizeTrack(raw: unknown): Track | null {
  if (!isRecord(raw)) return null;
  const videoId = cleanToken(raw.videoId, MAX_QUEUE_SNAPSHOT_ID_LEN, VIDEO_ID_PATTERN);
  if (videoId.length === 0) return null;
  const track: Track = {
    videoId,
    title: cleanInline(raw.title, MAX_QUEUE_SNAPSHOT_TITLE_LEN) || DEFAULT_TRACK_TITLE,
    artist: cleanInline(raw.artist, MAX_QUEUE_SNAPSHOT_ARTIST_LEN) || DEFAULT_TRACK_ARTIST,
  };
  const artistId = cleanInline(raw.artistId, MAX_QUEUE_SNAPSHOT_META_LEN);
  if (artistId.length > 0) track.artistId = artistId;
  const album = cleanInline(raw.album, MAX_QUEUE_SNAPSHOT_META_LEN);
  if (album.length > 0) track.album = album;
  const albumId = cleanInline(raw.albumId, MAX_QUEUE_SNAPSHOT_META_LEN);
  if (albumId.length > 0) track.albumId = albumId;
  if (
    typeof raw.durationSec === "number" &&
    Number.isFinite(raw.durationSec) &&
    raw.durationSec >= 0
  ) {
    const roundedDuration = Math.round(raw.durationSec * 1000) / 1000;
    if (Number.isFinite(roundedDuration) && roundedDuration >= 0) {
      track.durationSec = roundedDuration;
    }
  }
  const artworkUrl = sanitizeArtworkUrl(raw.artworkUrl);
  if (artworkUrl !== undefined) track.artworkUrl = artworkUrl;
  if (typeof raw.isExplicit === "boolean") track.isExplicit = raw.isExplicit;
  return track;
}

interface RawEntryResult {
  readonly entry: QueueEntry;
  readonly originalEntryId: string;
}

function sanitizeRawEntry(raw: unknown, index: number): RawEntryResult | null {
  if (!isRecord(raw)) return null;
  const track = sanitizeTrack(raw.track);
  if (!track) return null;
  const originalEntryId = cleanToken(raw.entryId, MAX_QUEUE_SNAPSHOT_ID_LEN, ENTRY_ID_PATTERN);
  const entryId = originalEntryId || `entry-${index + 1}`;
  return {
    originalEntryId: entryId,
    entry: {
      entryId,
      track,
      source: raw.source === "radio" ? "radio" : "user",
    },
  };
}

interface BuiltSnapshot {
  readonly snapshot: NamedQueueSnapshot;
  readonly skippedEntries: number;
  readonly duplicateEntries: number;
  readonly truncated: boolean;
}

function buildNamedSnapshot(
  rawName: unknown,
  rawEntries: unknown,
  hints: {
    readonly activeEntryId?: unknown;
    readonly activeIndex?: unknown;
    readonly positionMs?: unknown;
    readonly updatedAtMs?: unknown;
  },
  fallbackNowMs: number,
): BuiltSnapshot | null {
  const name = sanitizeQueueSnapshotName(rawName);
  const id = queueSnapshotIdForName(name);
  if (name.length === 0 || id.length === 0) return null;
  if (!Array.isArray(rawEntries)) return null;

  const kept: QueueEntry[] = [];
  const keptByVideoId = new Map<string, QueueEntry>();
  const usedEntryIds = new Set<string>();
  const videoByOriginalEntryId = new Map<string, string>();
  let skippedEntries = 0;
  let duplicateEntries = 0;
  let truncated = false;

  const rawLimit = Math.min(rawEntries.length, MAX_QUEUE_SNAPSHOT_ENTRIES * 4);
  for (let i = 0; i < rawLimit; i += 1) {
    if (rawEntries.length > rawLimit && rawLimit > 0) truncated = true;
    const parsed = sanitizeRawEntry(rawEntries[i], i);
    if (!parsed) {
      skippedEntries += 1;
      continue;
    }
    const { entry, originalEntryId } = parsed;
    const videoId = entry.track.videoId;
    if (!videoByOriginalEntryId.has(originalEntryId)) {
      videoByOriginalEntryId.set(originalEntryId, videoId);
    }
    if (keptByVideoId.has(videoId)) {
      duplicateEntries += 1;
      continue;
    }
    if (kept.length >= MAX_QUEUE_SNAPSHOT_ENTRIES) {
      truncated = true;
      continue;
    }
    let entryId = entry.entryId;
    if (usedEntryIds.has(entryId)) {
      let suffix = i + 1;
      let candidate = `entry-${suffix}`;
      while (usedEntryIds.has(candidate)) {
        suffix += 1;
        candidate = `entry-${suffix}`;
      }
      entryId = candidate;
    }
    usedEntryIds.add(entryId);
    const finalEntry: QueueEntry =
      entryId === entry.entryId ? entry : { ...entry, entryId };
    kept.push(finalEntry);
    keptByVideoId.set(videoId, finalEntry);
  }

  if (kept.length === 0) return null;

  let activeEntryId: string | null = null;
  const rawActiveId =
    typeof hints.activeEntryId === "string" ? hints.activeEntryId.trim() : "";
  if (rawActiveId.length > 0) {
    const direct = kept.find((entry) => entry.entryId === rawActiveId);
    if (direct) {
      activeEntryId = direct.entryId;
    } else {
      const mappedVideoId = videoByOriginalEntryId.get(rawActiveId);
      const mapped = mappedVideoId ? keptByVideoId.get(mappedVideoId) : undefined;
      if (mapped) activeEntryId = mapped.entryId;
    }
  }
  if (activeEntryId === null && typeof hints.activeIndex === "number" && Number.isFinite(hints.activeIndex)) {
    const idx = Math.max(0, Math.min(kept.length - 1, Math.trunc(hints.activeIndex)));
    activeEntryId = kept[idx]?.entryId ?? null;
  }
  if (activeEntryId === null) {
    activeEntryId = kept[0]?.entryId ?? null;
  }
  const activeIndex = activeEntryId
    ? Math.max(
        0,
        kept.findIndex((entry) => entry.entryId === activeEntryId),
      )
    : 0;
  const positionMs = normalizeTimestamp(hints.positionMs) ?? 0;
  const updatedAtMs = normalizeTimestamp(hints.updatedAtMs) ?? normalizeTimestamp(fallbackNowMs) ?? 0;

  return {
    snapshot: {
      id,
      name,
      updatedAtMs,
      entries: kept,
      activeEntryId,
      activeIndex,
      positionMs,
    },
    skippedEntries,
    duplicateEntries,
    truncated,
  };
}

function normalizeCap(max: number): number {
  if (typeof max !== "number" || !Number.isFinite(max)) return MAX_QUEUE_SNAPSHOTS;
  const floored = Math.floor(max);
  if (floored <= 0) return 0;
  return Math.min(floored, MAX_QUEUE_SNAPSHOTS);
}

export function dedupeQueueSnapshots(
  snapshots: readonly NamedQueueSnapshot[],
  max: number = MAX_QUEUE_SNAPSHOTS,
): readonly NamedQueueSnapshot[] {
  const cap = normalizeCap(max);
  if (!Array.isArray(snapshots) || snapshots.length === 0 || cap === 0) return [];
  const byId = new Map<string, NamedQueueSnapshot>();
  for (const raw of snapshots) {
    if (!isRecord(raw)) continue;
    const built = buildNamedSnapshot(
      raw.name,
      raw.entries,
      {
        activeEntryId: raw.activeEntryId,
        activeIndex: raw.activeIndex,
        positionMs: raw.positionMs,
        updatedAtMs: raw.updatedAtMs,
      },
      typeof raw.updatedAtMs === "number" ? raw.updatedAtMs : 0,
    );
    if (!built) continue;
    const snapshot = built.snapshot;
    const existing = byId.get(snapshot.id);
    if (!existing || snapshot.updatedAtMs > existing.updatedAtMs) {
      byId.set(snapshot.id, snapshot);
    }
  }
  const result = Array.from(byId.values());
  result.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  return result.length > cap ? result.slice(0, cap) : result;
}

export function createNamedQueueSnapshot(
  input: SaveQueueSnapshotInput,
  nowMs: number = Date.now(),
): NamedQueueSnapshot | null {
  if (!isRecord(input)) return null;
  const built = buildNamedSnapshot(
    input.name,
    input.entries,
    {
      activeEntryId: input.activeEntryId,
      activeIndex: input.activeIndex,
      positionMs: input.positionMs,
      updatedAtMs: input.updatedAtMs,
    },
    nowMs,
  );
  return built?.snapshot ?? null;
}

export function saveNamedQueueSnapshot(
  snapshots: readonly NamedQueueSnapshot[],
  input: SaveQueueSnapshotInput,
  max: number = MAX_QUEUE_SNAPSHOTS,
  nowMs: number = Date.now(),
): readonly NamedQueueSnapshot[] {
  const cap = normalizeCap(max);
  const created = createNamedQueueSnapshot(input, nowMs);
  if (cap === 0) return [];
  const existing = dedupeQueueSnapshots(Array.isArray(snapshots) ? snapshots : [], cap);
  if (!created) return existing;
  return dedupeQueueSnapshots([created, ...existing], cap);
}

export function findNamedQueueSnapshot(
  snapshots: readonly NamedQueueSnapshot[],
  nameOrId: string,
): NamedQueueSnapshot | null {
  if (!Array.isArray(snapshots)) return null;
  const key = queueSnapshotIdForName(nameOrId);
  if (key.length === 0) return null;
  for (const snapshot of snapshots) {
    if (!snapshot || typeof snapshot !== "object") continue;
    if (snapshot.id === key || queueSnapshotIdForName(snapshot.name) === key) {
      return snapshot;
    }
  }
  return null;
}

export function removeNamedQueueSnapshot(
  snapshots: readonly NamedQueueSnapshot[],
  nameOrId: string,
  max: number = MAX_QUEUE_SNAPSHOTS,
): readonly NamedQueueSnapshot[] {
  const deduped = dedupeQueueSnapshots(Array.isArray(snapshots) ? snapshots : [], max);
  const key = queueSnapshotIdForName(nameOrId);
  if (key.length === 0) return deduped;
  return deduped.filter((snapshot) => snapshot.id !== key);
}

export function restoreQueueSnapshot(
  snapshot: NamedQueueSnapshot | null | undefined,
): RestoredQueueSnapshot | null {
  if (!isRecord(snapshot)) return null;
  const built = buildNamedSnapshot(
    snapshot.name,
    snapshot.entries,
    {
      activeEntryId: snapshot.activeEntryId,
      activeIndex: snapshot.activeIndex,
      positionMs: snapshot.positionMs,
      updatedAtMs: snapshot.updatedAtMs,
    },
    typeof snapshot.updatedAtMs === "number" ? snapshot.updatedAtMs : 0,
  );
  if (!built) return null;
  const normalised = built.snapshot;
  const entries: QueueEntry[] = normalised.entries.map((entry) => ({
    entryId: entry.entryId,
    track: { ...entry.track },
    source: entry.source,
  }));
  return {
    name: normalised.name,
    entries,
    activeEntryId: normalised.activeEntryId,
    activeIndex: normalised.activeIndex,
    positionMs: normalised.positionMs,
  };
}

export function restoreNamedQueueSnapshot(
  snapshots: readonly NamedQueueSnapshot[],
  nameOrId: string,
): RestoredQueueSnapshot | null {
  const found = findNamedQueueSnapshot(snapshots, nameOrId);
  return found ? restoreQueueSnapshot(found) : null;
}

export function serializeQueueSnapshots(
  snapshots: readonly NamedQueueSnapshot[],
  exportedAtMs: number = Date.now(),
  max: number = MAX_QUEUE_SNAPSHOTS,
): string {
  const safeSnapshots = dedupeQueueSnapshots(snapshots, max);
  const payload: SerializedQueueSnapshotsJson = {
    schema: QUEUE_SNAPSHOT_SCHEMA,
    version: QUEUE_SNAPSHOT_VERSION,
    exportedAtMs: normalizeTimestamp(exportedAtMs) ?? 0,
    snapshots: safeSnapshots,
  };
  return JSON.stringify(payload);
}

export function parseQueueSnapshotsJson(text: string): QueueSnapshotParseResult {
  if (typeof text !== "string") {
    return { ok: false, error: "Queue snapshot input must be a string" };
  }
  if (text.length > MAX_QUEUE_SNAPSHOT_PAYLOAD_BYTES) {
    return { ok: false, error: "Queue snapshot payload exceeds maximum size" };
  }
  let bytes: number;
  try {
    bytes = textEncoder.encode(text).length;
  } catch {
    return { ok: false, error: "Queue snapshot input could not be read" };
  }
  if (bytes > MAX_QUEUE_SNAPSHOT_PAYLOAD_BYTES) {
    return { ok: false, error: "Queue snapshot payload exceeds maximum size" };
  }
  const source = text.replace(/^\ufeff/, "").trim();
  if (source.length === 0) {
    return { ok: false, error: "Queue snapshot input is empty" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    return { ok: false, error: "Invalid queue snapshot JSON" };
  }
  if (!isRecord(parsed)) {
    return { ok: false, error: "Queue snapshot JSON must be an object" };
  }
  if (parsed.schema !== QUEUE_SNAPSHOT_SCHEMA) {
    return { ok: false, error: "Unsupported queue snapshot schema" };
  }
  if (parsed.version !== QUEUE_SNAPSHOT_VERSION) {
    return { ok: false, error: "Unsupported queue snapshot version" };
  }
  if (!Array.isArray(parsed.snapshots)) {
    return { ok: false, error: "Queue snapshot JSON is missing a snapshots array" };
  }

  const byId = new Map<string, NamedQueueSnapshot>();
  let skippedSnapshots = 0;
  let skippedEntries = 0;
  let duplicateSnapshots = 0;
  let duplicateEntries = 0;
  let truncated = false;
  const maxRawSnapshots = MAX_QUEUE_SNAPSHOTS * 4;
  if (parsed.snapshots.length > maxRawSnapshots) truncated = true;
  const limit = Math.min(parsed.snapshots.length, maxRawSnapshots);

  for (let i = 0; i < limit; i += 1) {
    const raw = parsed.snapshots[i];
    if (!isRecord(raw)) {
      skippedSnapshots += 1;
      continue;
    }
    const built = buildNamedSnapshot(
      raw.name,
      raw.entries,
      {
        activeEntryId: raw.activeEntryId,
        activeIndex: raw.activeIndex,
        positionMs: raw.positionMs,
        updatedAtMs: raw.updatedAtMs,
      },
      0,
    );
    if (!built) {
      skippedSnapshots += 1;
      continue;
    }
    skippedEntries += built.skippedEntries;
    duplicateEntries += built.duplicateEntries;
    if (built.truncated) truncated = true;
    const snapshot = built.snapshot;
    const existing = byId.get(snapshot.id);
    if (existing) {
      duplicateSnapshots += 1;
      if (snapshot.updatedAtMs > existing.updatedAtMs) {
        byId.set(snapshot.id, snapshot);
      }
    } else {
      byId.set(snapshot.id, snapshot);
    }
  }

  const result = Array.from(byId.values());
  result.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  const capped = result.length > MAX_QUEUE_SNAPSHOTS ? result.slice(0, MAX_QUEUE_SNAPSHOTS) : result;
  if (capped.length < result.length) truncated = true;

  return {
    ok: true,
    snapshots: capped,
    skippedSnapshots,
    skippedEntries,
    duplicateSnapshots,
    duplicateEntries,
    truncated,
  };
}

export function exportQueueSnapshotsJson(
  snapshots: readonly NamedQueueSnapshot[],
  exportedAtMs: number = Date.now(),
  max: number = MAX_QUEUE_SNAPSHOTS,
): string {
  return serializeQueueSnapshots(snapshots, exportedAtMs, max);
}

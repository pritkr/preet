// Pure Preet desktop local followed-artists feed helpers.
// Zero "nsh" imports, zero raw color literals, zero network calls, zero input mutation.
// Follow/unfollow, deterministic dedupe, new-release sort, and schema-validated JSON backup/restore.

export const ARTIST_FOLLOWS_SCHEMA = "preet.artist_follows.v1";
export const ARTIST_FOLLOWS_VERSION = 1;
export const MAX_FOLLOWED_ARTISTS = 500;
export const MAX_ARTIST_RELEASES = 100;
export const MAX_ARTIST_FOLLOWS_PAYLOAD_BYTES = 512 * 1024;
export const MAX_ARTIST_ID_LEN = 128;
export const MAX_ARTIST_NAME_LEN = 200;
export const MAX_ARTIST_SUBTITLE_LEN = 300;
export const MAX_RELEASE_ID_LEN = 128;
export const MAX_RELEASE_TITLE_LEN = 500;
export const MAX_IMAGE_URL_LEN = 2048;

export const ARTIST_RELEASE_KINDS = ["album", "single", "ep", "song", "video", "other"] as const;
export type ArtistReleaseKind = (typeof ARTIST_RELEASE_KINDS)[number];

const UNKNOWN_ARTIST = "Unknown Artist";
const ID_PATTERN = /^[A-Za-z0-9_.:-]+$/;
const CONTROL_CHARS = /[\u0000-\u001F\u007F]+/g;
const textEncoder = new TextEncoder();

export interface FollowedArtist {
  readonly artistId: string;
  readonly name: string;
  readonly thumbnailUrl?: string;
  readonly subtitle?: string;
  readonly followedAtMs: number;
}

export interface FollowArtistInput {
  /** Stable artist/channel id (e.g. "UC..."); whitespace is trimmed. Required. */
  readonly artistId?: string;
  /** Display name; falls back to the prior name or the artist id when blank. */
  readonly name?: string;
  readonly thumbnailUrl?: string;
  readonly subtitle?: string;
  /** Follow timestamp; defaults to nowMs for new follows and is preserved on re-follow. */
  readonly followedAtMs?: number;
}

export interface ArtistRelease {
  readonly releaseId: string;
  readonly artistId?: string;
  readonly artistName: string;
  readonly title: string;
  readonly kind: ArtistReleaseKind;
  readonly publishedAtMs: number;
  readonly thumbnailUrl?: string;
}

export interface ArtistReleaseInput {
  readonly releaseId?: string;
  /** Alias accepted from InnerTube explore items. */
  readonly browseId?: string;
  readonly artistId?: string;
  readonly artistName?: string;
  readonly title?: string;
  readonly kind?: string;
  readonly releaseType?: string;
  readonly publishedAtMs?: number;
  readonly releaseDateMs?: number;
  readonly thumbnailUrl?: string;
}

export interface FollowedArtistsFeedOptions {
  /** Maximum releases returned (default MAX_ARTIST_RELEASES). */
  readonly limit?: number;
  /** When set, releases published before this timestamp are excluded. */
  readonly sinceMs?: number;
}

export interface SerializedArtistFollowsJson {
  readonly schema: typeof ARTIST_FOLLOWS_SCHEMA;
  readonly version: typeof ARTIST_FOLLOWS_VERSION;
  readonly exportedAtMs: number;
  readonly artists: readonly FollowedArtist[];
}

export interface ArtistFollowParseSuccess {
  readonly ok: true;
  readonly artists: readonly FollowedArtist[];
  readonly skippedArtists: number;
  readonly duplicateArtists: number;
  readonly truncated: boolean;
}

export interface ArtistFollowParseFailure {
  readonly ok: false;
  readonly error: string;
}

export type ArtistFollowParseResult = ArtistFollowParseSuccess | ArtistFollowParseFailure;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function compareAsc(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function normalizeTimestampMs(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return undefined;
  return Math.min(Number.MAX_SAFE_INTEGER, Math.round(value));
}

function cleanInline(value: unknown, maxLen: number): string {
  if (typeof value !== "string") return "";
  const cleaned = value
    .replace(CONTROL_CHARS, " ")
    .replace(/\s+/g, " ")
    .trim()
    .normalize("NFC");
  if (cleaned.length <= maxLen) return cleaned;
  // Truncate on code points so surrogate pairs are never split.
  const points = Array.from(cleaned);
  return points.slice(0, maxLen).join("").trim();
}

function optionalInline(value: unknown, maxLen: number): string | undefined {
  const cleaned = cleanInline(value, maxLen);
  return cleaned.length > 0 ? cleaned : undefined;
}

function cleanToken(value: unknown, maxLen: number): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLen) return "";
  return ID_PATTERN.test(trimmed) ? trimmed : "";
}

function sanitizeImageUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_IMAGE_URL_LEN) return undefined;
  if (/[\u0000-\u001f\u007f]/.test(trimmed) || /\s/.test(trimmed)) return undefined;
  // Never persist signed URLs, tokens, query params, fragments, or credentials.
  if (trimmed.includes("?") || trimmed.includes("#")) return undefined;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
    if (url.username.length > 0 || url.password.length > 0) return undefined;
    if (url.hostname.length === 0) return undefined;
    if (url.search.length > 0 || url.hash.length > 0) return undefined;
  } catch {
    return undefined;
  }
  return trimmed;
}

function normalizeCap(value: unknown, fallback: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  const floored = Math.floor(value);
  if (floored <= 0) return 0;
  return Math.min(floored, max);
}

/**
 * Stable identity key for a followed artist: lowercased artistId when present,
 * otherwise the lowercased normalized name. Returns "" for malformed input.
 */
export function artistFollowKey(target: unknown): string {
  if (typeof target === "string") {
    const name = cleanInline(target, MAX_ARTIST_NAME_LEN).toLowerCase();
    return name.length > 0 ? `name:${name}` : "";
  }
  if (!isRecord(target)) return "";
  const artistId = cleanToken(target.artistId, MAX_ARTIST_ID_LEN);
  if (artistId.length > 0) return `id:${artistId.toLowerCase()}`;
  const name = cleanInline(target.name, MAX_ARTIST_NAME_LEN).toLowerCase();
  return name.length > 0 ? `name:${name}` : "";
}

export function normalizeFollowedArtist(raw: unknown, fallbackNowMs = 0): FollowedArtist | null {
  if (!isRecord(raw)) return null;
  const artistId = cleanToken(raw.artistId, MAX_ARTIST_ID_LEN);
  if (artistId.length === 0) return null;
  const name = cleanInline(raw.name, MAX_ARTIST_NAME_LEN) || artistId;
  const thumbnailUrl = sanitizeImageUrl(raw.thumbnailUrl);
  const subtitle = optionalInline(raw.subtitle, MAX_ARTIST_SUBTITLE_LEN);
  const followedAtMs = normalizeTimestampMs(raw.followedAtMs) ?? normalizeTimestampMs(fallbackNowMs) ?? 0;
  return {
    artistId,
    name,
    followedAtMs,
    ...(thumbnailUrl !== undefined ? { thumbnailUrl } : {}),
    ...(subtitle !== undefined ? { subtitle } : {}),
  };
}

function mergeFollowedArtists(primary: FollowedArtist, candidate: FollowedArtist): FollowedArtist {
  const newer = candidate.followedAtMs > primary.followedAtMs ? candidate : primary;
  const older = newer === candidate ? primary : candidate;
  const thumbnailUrl = newer.thumbnailUrl ?? older.thumbnailUrl;
  const subtitle = newer.subtitle ?? older.subtitle;
  return {
    artistId: newer.artistId,
    name: newer.name || older.name,
    followedAtMs: newer.followedAtMs,
    ...(thumbnailUrl !== undefined ? { thumbnailUrl } : {}),
    ...(subtitle !== undefined ? { subtitle } : {}),
  };
}

function compareFollowedArtists(a: FollowedArtist, b: FollowedArtist): number {
  if (b.followedAtMs !== a.followedAtMs) return b.followedAtMs - a.followedAtMs;
  return (
    compareAsc(a.artistId.toLowerCase(), b.artistId.toLowerCase()) ||
    compareAsc(a.artistId, b.artistId)
  );
}

interface CanonicalFollowedResult {
  readonly artists: readonly FollowedArtist[];
  readonly skippedArtists: number;
  readonly duplicateArtists: number;
  readonly truncated: boolean;
}

function canonicalizeFollowedArtists(rawList: readonly unknown[], cap: number): CanonicalFollowedResult {
  const byKey = new Map<string, FollowedArtist>();
  let skippedArtists = 0;
  let duplicateArtists = 0;
  for (const raw of rawList) {
    const artist = normalizeFollowedArtist(raw, 0);
    if (!artist) {
      skippedArtists += 1;
      continue;
    }
    const key = artist.artistId.toLowerCase();
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, artist);
      continue;
    }
    duplicateArtists += 1;
    byKey.set(key, mergeFollowedArtists(existing, artist));
  }
  const all = Array.from(byKey.values());
  all.sort(compareFollowedArtists);
  if (cap <= 0) {
    return { artists: [], skippedArtists, duplicateArtists, truncated: all.length > 0 };
  }
  if (all.length > cap) {
    return { artists: all.slice(0, cap), skippedArtists, duplicateArtists, truncated: true };
  }
  return { artists: all, skippedArtists, duplicateArtists, truncated: false };
}

/**
 * Deduplicates followed artists by case-insensitive artistId, keeps the most
 * recently followed record (filling missing metadata from older duplicates),
 * sorts newest-followed-first with a deterministic id tie-break, and caps.
 */
export function dedupeFollowedArtists(
  followed: readonly FollowedArtist[],
  max: number = MAX_FOLLOWED_ARTISTS,
): readonly FollowedArtist[] {
  const cap = normalizeCap(max, MAX_FOLLOWED_ARTISTS, MAX_FOLLOWED_ARTISTS);
  if (!Array.isArray(followed) || followed.length === 0 || cap === 0) return [];
  return canonicalizeFollowedArtists(followed, cap).artists;
}

/**
 * Follows an artist (idempotent). Re-following refreshes provided metadata while
 * preserving the original followedAtMs, and never mutates the input list.
 */
export function followArtist(
  followed: readonly FollowedArtist[],
  input: FollowArtistInput,
  nowMs: number = Date.now(),
  max: number = MAX_FOLLOWED_ARTISTS,
): readonly FollowedArtist[] {
  const cap = normalizeCap(max, MAX_FOLLOWED_ARTISTS, MAX_FOLLOWED_ARTISTS);
  const existing = dedupeFollowedArtists(followed, cap);
  if (cap === 0) return [];
  if (!isRecord(input)) return existing;

  const artistId = cleanToken(input.artistId, MAX_ARTIST_ID_LEN);
  if (artistId.length === 0) return existing;

  const name = cleanInline(input.name, MAX_ARTIST_NAME_LEN);
  const thumbnailUrl = sanitizeImageUrl(input.thumbnailUrl);
  const subtitle = optionalInline(input.subtitle, MAX_ARTIST_SUBTITLE_LEN);
  const followedAtMs = normalizeTimestampMs(input.followedAtMs) ?? normalizeTimestampMs(nowMs) ?? 0;
  const key = artistId.toLowerCase();
  const prior = existing.find((artist) => artist.artistId.toLowerCase() === key);

  let merged: FollowedArtist;
  if (prior) {
    const mergedName = name || prior.name;
    const mergedThumbnail = thumbnailUrl ?? prior.thumbnailUrl;
    const mergedSubtitle = subtitle ?? prior.subtitle;
    merged = {
      artistId: prior.artistId,
      name: mergedName,
      followedAtMs: prior.followedAtMs,
      ...(mergedThumbnail !== undefined ? { thumbnailUrl: mergedThumbnail } : {}),
      ...(mergedSubtitle !== undefined ? { subtitle: mergedSubtitle } : {}),
    };
  } else {
    merged = {
      artistId,
      name: name || artistId,
      followedAtMs,
      ...(thumbnailUrl !== undefined ? { thumbnailUrl } : {}),
      ...(subtitle !== undefined ? { subtitle } : {}),
    };
  }

  const rest = existing.filter((artist) => artist.artistId.toLowerCase() !== key);
  return dedupeFollowedArtists([merged, ...rest], cap);
}

function matchesFollowTarget(
  artist: FollowedArtist,
  target: string | { readonly artistId?: string; readonly name?: string },
): boolean {
  if (typeof target === "string") {
    const raw = target.trim();
    if (raw.length === 0) return false;
    if (raw.toLowerCase() === artist.artistId.toLowerCase()) return true;
    return cleanInline(raw, MAX_ARTIST_NAME_LEN).toLowerCase() === artist.name.toLowerCase();
  }
  if (!isRecord(target)) return false;
  const artistId = cleanToken(target.artistId, MAX_ARTIST_ID_LEN);
  if (artistId.length > 0) return artistId.toLowerCase() === artist.artistId.toLowerCase();
  const name = cleanInline(target.name, MAX_ARTIST_NAME_LEN).toLowerCase();
  return name.length > 0 && name === artist.name.toLowerCase();
}

/**
 * Unfollows an artist by artistId (case-insensitive), display name
 * (case-insensitive, whitespace-collapsed), or { artistId?, name? } target.
 */
export function unfollowArtist(
  followed: readonly FollowedArtist[],
  target: string | { readonly artistId?: string; readonly name?: string } | null | undefined,
): readonly FollowedArtist[] {
  const existing = dedupeFollowedArtists(followed, MAX_FOLLOWED_ARTISTS);
  if (existing.length === 0 || target === null || target === undefined) return existing;
  if (typeof target !== "string" && !isRecord(target)) return existing;
  return existing.filter((artist) => !matchesFollowTarget(artist, target));
}

export function isArtistFollowed(
  followed: readonly FollowedArtist[],
  target: string | { readonly artistId?: string; readonly name?: string } | null | undefined,
): boolean {
  const existing = dedupeFollowedArtists(followed, MAX_FOLLOWED_ARTISTS);
  if (existing.length === 0 || target === null || target === undefined) return false;
  if (typeof target !== "string" && !isRecord(target)) return false;
  return existing.some((artist) => matchesFollowTarget(artist, target));
}

function normalizeKnownReleaseKind(raw: unknown): ArtistReleaseKind | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim().toLowerCase().replace(/\s+/g, " ");
  if (value === "album") return "album";
  if (value === "single") return "single";
  if (value === "ep" || value === "extended play") return "ep";
  if (value === "song" || value === "track" || value === "music") return "song";
  if (value === "video" || value === "music video") return "video";
  return null;
}

function normalizeReleaseKind(raw: unknown): ArtistReleaseKind {
  return normalizeKnownReleaseKind(raw) ?? "other";
}

export function normalizeArtistRelease(raw: unknown): ArtistRelease | null {
  if (!isRecord(raw)) return null;
  const releaseId =
    cleanToken(raw.releaseId, MAX_RELEASE_ID_LEN) || cleanToken(raw.browseId, MAX_RELEASE_ID_LEN);
  if (releaseId.length === 0) return null;
  const title = cleanInline(raw.title, MAX_RELEASE_TITLE_LEN);
  if (title.length === 0) return null;
  const artistId = cleanToken(raw.artistId, MAX_ARTIST_ID_LEN);
  const artistName = cleanInline(raw.artistName, MAX_ARTIST_NAME_LEN) || UNKNOWN_ARTIST;
  const kind =
    normalizeKnownReleaseKind(raw.kind) ??
    normalizeKnownReleaseKind(raw.releaseType) ??
    "other";
  const publishedAtMs =
    normalizeTimestampMs(raw.publishedAtMs) ?? normalizeTimestampMs(raw.releaseDateMs) ?? 0;
  const thumbnailUrl = sanitizeImageUrl(raw.thumbnailUrl);
  return {
    releaseId,
    artistName,
    title,
    kind,
    publishedAtMs,
    ...(artistId.length > 0 ? { artistId } : {}),
    ...(thumbnailUrl !== undefined ? { thumbnailUrl } : {}),
  };
}

function compareReleasesNewestFirst(a: ArtistRelease, b: ArtistRelease): number {
  if (b.publishedAtMs !== a.publishedAtMs) return b.publishedAtMs - a.publishedAtMs;
  return (
    compareAsc(a.title.toLowerCase(), b.title.toLowerCase()) ||
    compareAsc(a.artistName.toLowerCase(), b.artistName.toLowerCase()) ||
    compareAsc(a.releaseId, b.releaseId)
  );
}

/**
 * Normalizes releases, dedupes by releaseId (keeping the newest entry for that
 * id), sorts newest-published-first with deterministic tie-breaks, and caps.
 */
export function dedupeArtistReleases(
  releases: readonly ArtistRelease[],
  max: number = MAX_ARTIST_RELEASES,
): readonly ArtistRelease[] {
  const cap = normalizeCap(max, MAX_ARTIST_RELEASES, MAX_ARTIST_RELEASES);
  if (!Array.isArray(releases) || releases.length === 0 || cap === 0) return [];
  const normalized: ArtistRelease[] = [];
  for (const raw of releases) {
    const release = normalizeArtistRelease(raw);
    if (release) normalized.push(release);
  }
  normalized.sort(compareReleasesNewestFirst);
  const seen = new Set<string>();
  const result: ArtistRelease[] = [];
  for (const release of normalized) {
    if (seen.has(release.releaseId)) continue;
    seen.add(release.releaseId);
    result.push(release);
    if (result.length >= cap) break;
  }
  return result;
}

/**
 * Builds the local "new releases from artists you follow" feed.
 * A release matches a followed artist by lowercased artistId; when the release
 * carries no artistId, it falls back to the normalized artistName. Results are
 * deduped by releaseId and sorted newest-published-first.
 */
export function buildFollowedArtistsFeed(
  followed: readonly FollowedArtist[],
  releases: readonly ArtistReleaseInput[],
  options: FollowedArtistsFeedOptions = {},
): readonly ArtistRelease[] {
  const artists = dedupeFollowedArtists(followed, MAX_FOLLOWED_ARTISTS);
  if (artists.length === 0 || !Array.isArray(releases) || releases.length === 0) return [];
  const limit = normalizeCap(
    isRecord(options) ? options.limit : undefined,
    MAX_ARTIST_RELEASES,
    MAX_ARTIST_RELEASES,
  );
  if (limit === 0) return [];

  const followedIds = new Set<string>();
  const followedNames = new Set<string>();
  for (const artist of artists) {
    followedIds.add(artist.artistId.toLowerCase());
    followedNames.add(artist.name.toLowerCase());
  }

  const rawSince = isRecord(options) ? options.sinceMs : undefined;
  const sinceMs = typeof rawSince === "number" && Number.isFinite(rawSince) ? rawSince : null;

  const matched: ArtistRelease[] = [];
  for (const raw of releases) {
    const release = normalizeArtistRelease(raw);
    if (!release) continue;
    const matches = release.artistId
      ? followedIds.has(release.artistId.toLowerCase())
      : followedNames.has(release.artistName.toLowerCase());
    if (!matches) continue;
    if (sinceMs !== null && release.publishedAtMs < sinceMs) continue;
    matched.push(release);
  }
  return dedupeArtistReleases(matched, limit);
}

/**
 * Serializes the followed-artists list into a deterministic backup JSON payload.
 * The output is deduped, sorted, capped, and contains no secrets or signed URLs.
 */
export function exportFollowedArtistsJson(
  followed: readonly FollowedArtist[],
  exportedAtMs: number = Date.now(),
  max: number = MAX_FOLLOWED_ARTISTS,
): string {
  const payload: SerializedArtistFollowsJson = {
    schema: ARTIST_FOLLOWS_SCHEMA,
    version: ARTIST_FOLLOWS_VERSION,
    exportedAtMs: normalizeTimestampMs(exportedAtMs) ?? 0,
    artists: dedupeFollowedArtists(followed, max),
  };
  return JSON.stringify(payload);
}

/**
 * Parses a followed-artists backup JSON payload with strict schema/version and
 * size limits. Never throws: malformed payloads return a typed failure; bad
 * artist rows are skipped and duplicates merged with counters.
 */
export function parseFollowedArtistsJson(text: string): ArtistFollowParseResult {
  if (typeof text !== "string") {
    return { ok: false, error: "Followed artists input must be a string" };
  }
  if (text.length > MAX_ARTIST_FOLLOWS_PAYLOAD_BYTES) {
    return { ok: false, error: "Followed artists payload exceeds maximum size" };
  }
  let bytes: number;
  try {
    bytes = textEncoder.encode(text).length;
  } catch {
    return { ok: false, error: "Followed artists input could not be read" };
  }
  if (bytes > MAX_ARTIST_FOLLOWS_PAYLOAD_BYTES) {
    return { ok: false, error: "Followed artists payload exceeds maximum size" };
  }
  const source = text.replace(/^\ufeff/, "").trim();
  if (source.length === 0) {
    return { ok: false, error: "Followed artists input is empty" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    return { ok: false, error: "Invalid followed artists JSON" };
  }
  if (!isRecord(parsed)) {
    return { ok: false, error: "Followed artists JSON must be an object" };
  }
  if (parsed.schema !== ARTIST_FOLLOWS_SCHEMA) {
    return { ok: false, error: "Unsupported followed artists schema" };
  }
  if (parsed.version !== ARTIST_FOLLOWS_VERSION) {
    return { ok: false, error: "Unsupported followed artists version" };
  }
  if (!Array.isArray(parsed.artists)) {
    return { ok: false, error: "Followed artists JSON is missing an artists array" };
  }

  const rawArtists = parsed.artists;
  const maxRawArtists = MAX_FOLLOWED_ARTISTS * 4;
  const scanLength = Math.min(rawArtists.length, maxRawArtists);
  const scanned = rawArtists.slice(0, scanLength);
  const canonical = canonicalizeFollowedArtists(scanned, MAX_FOLLOWED_ARTISTS);
  const truncated = rawArtists.length > maxRawArtists || canonical.truncated;

  return {
    ok: true,
    artists: canonical.artists,
    skippedArtists: canonical.skippedArtists,
    duplicateArtists: canonical.duplicateArtists,
    truncated,
  };
}

/**
 * Convenience restore: returns the parsed followed artists, or [] when the
 * payload is invalid. Use parseFollowedArtistsJson for error details.
 */
export function restoreFollowedArtistsJson(text: string): readonly FollowedArtist[] {
  const parsed = parseFollowedArtistsJson(text);
  return parsed.ok ? parsed.artists : [];
}

export interface FollowedArtistChannelInput {
  /** Channel header fields (ChannelHeaderInfo-compatible). */
  readonly channelId?: string;
  readonly title?: string;
  readonly channelTitle?: string;
  readonly name?: string;
  readonly avatarUrl?: string;
  readonly thumbnailUrl?: string;
  readonly handle?: string;
  readonly followedAtMs?: number;
}

/**
 * Maps a channel header (e.g. ChannelHeaderInfo from a channel tab) to a
 * FollowedArtist record. Returns null when no valid channelId is present.
 */
export function toFollowedArtistFromChannel(
  input: FollowedArtistChannelInput | null | undefined,
  nowMs: number = Date.now(),
): FollowedArtist | null {
  if (!isRecord(input)) return null;
  const artistId = cleanToken(input.channelId, MAX_ARTIST_ID_LEN);
  if (artistId.length === 0) return null;
  const name = cleanInline(
    input.title ?? input.channelTitle ?? input.name,
    MAX_ARTIST_NAME_LEN,
  );
  const thumbnailUrl = sanitizeImageUrl(input.avatarUrl ?? input.thumbnailUrl);
  const subtitle = optionalInline(input.handle, MAX_ARTIST_SUBTITLE_LEN);
  return normalizeFollowedArtist(
    {
      artistId,
      name: name || artistId,
      followedAtMs: input.followedAtMs ?? nowMs,
      ...(thumbnailUrl !== undefined ? { thumbnailUrl } : {}),
      ...(subtitle !== undefined ? { subtitle } : {}),
    },
    nowMs,
  );
}

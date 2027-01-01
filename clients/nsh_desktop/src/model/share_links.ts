// Canonical share URL builder & parser for Preet desktop v1.
// Pure module: zero "nsh" imports, zero raw color literals, zero external deps.
// Reconstructs share URLs strictly from allowlisted fields so tracking, auth,
// cookie, session, signed-URL, and fragment data can never leak into outputs.

import type { CollectionRef, Track } from "./player_model";

export const PREET_SHARE_PROTOCOL = "preet:";
export const PREET_SHARE_SCHEME = "preet://";
export const PREET_WEB_SHARE_ORIGIN = "https://preet.music";
export const ROOM_SHARE_SCHEME = "preet://jam/";

export const MAX_SHARE_ID_LENGTH = 128;
export const MAX_SHARE_URL_LENGTH = 2048;
export const MAX_TIMESTAMP_SEC = 24 * 60 * 60; // 24 hours
export const ROOM_CODE_LENGTH = 6;

const SHARE_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const ROOM_CODE_PATTERN = /^[A-Z0-9]{6}$/;
const CONTROL_AND_FORMAT_RE =
  /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g;

const NUMERIC_SEC_RE = /^\d+(?:\.\d+)?s?$/i;
const COMPOUND_DURATION_RE = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/i;
const COLON_DURATION_RE = /^(\d{1,3}):([0-5]?\d)(?::([0-5]?\d))?$/;

const ALLOWED_WEB_HOSTS = new Set(["preet.music", "www.preet.music"]);
const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
]);
const YOUTU_BE_HOSTS = new Set(["youtu.be", "www.youtu.be"]);

/**
 * Exact parameter names that carry tracking, auth, cookie, session, anti-bot,
 * or signed-stream state and must never survive into a canonical share link.
 */
const BLOCKED_PARAM_NAMES = new Set([
  // Tracking & attribution
  "si",
  "fbclid",
  "gclid",
  "dclid",
  "msclkid",
  "mc_cid",
  "mc_eid",
  "yclid",
  "igshid",
  "twclid",
  "ref",
  "ref_src",
  "ref_url",
  "feature",
  "pp",
  "kw",
  "ab_channel",
  "app",
  "persist_app",
  "source",
  "src",
  "share",
  "share_id",
  "spm",
  "_ga",
  "_gl",
  "_hsenc",
  "_hsmi",
  "mkt_tok",
  "vero_id",
  "wickedid",
  "oly_enc_id",
  "oly_anon_id",
  // Auth, cookies & sessions
  "cookie",
  "cookies",
  "set-cookie",
  "sapisid",
  "hsid",
  "ssid",
  "apisid",
  "sid",
  "sapisidhash",
  "lsid",
  "auth",
  "authorization",
  "authuser",
  "token",
  "access_token",
  "id_token",
  "refresh_token",
  "bearer",
  "session",
  "session_id",
  "sessionid",
  "sess",
  "key",
  "api_key",
  "apikey",
  "client_secret",
  "secret",
  "password",
  "passwd",
  "csrf",
  "xsrf",
  "nonce",
  "state",
  // Signed stream / anti-bot / internal YT params
  "signature",
  "sig",
  "lsig",
  "sparams",
  "expire",
  "expires",
  "pot",
  "po_token",
  "visitor_data",
  "visitordata",
  "ei",
  "ved",
  "usg",
  "sqp",
  "rs",
  "bps",
  "ip",
  "itag",
  "range",
  "ratebypass",
  "mime",
]);

const BLOCKED_PARAM_PREFIXES = ["utm_", "__secure-", "__host-", "_ga_", "sapisid"];

export type ShareLinkKind = "track" | "album" | "playlist" | "room";
export type ShareLinkFormat = "preet" | "web";

export interface TrackShareLink {
  readonly kind: "track";
  readonly id: string;
  readonly startSec?: number;
}

export interface AlbumShareLink {
  readonly kind: "album";
  readonly id: string;
}

export interface PlaylistShareLink {
  readonly kind: "playlist";
  readonly id: string;
}

export interface RoomShareLink {
  readonly kind: "room";
  readonly code: string;
}

export type ShareLink =
  | TrackShareLink
  | AlbumShareLink
  | PlaylistShareLink
  | RoomShareLink;

export interface ShareUrlBuildOptions {
  readonly format?: ShareLinkFormat;
}

export type ShareLinkErrorCode =
  | "empty"
  | "too_long"
  | "invalid_url"
  | "unsupported_scheme"
  | "unsupported_host"
  | "unsupported_path"
  | "invalid_id"
  | "invalid_room_code"
  | "invalid_timestamp";

export type ShareLinkBuildResult =
  | { readonly ok: true; readonly url: string; readonly link: ShareLink }
  | { readonly ok: false; readonly error: ShareLinkErrorCode; readonly message: string };

export type ShareLinkParseResult =
  | {
      readonly ok: true;
      readonly link: ShareLink;
      readonly canonicalUrl: string;
      readonly strippedParams: readonly string[];
      readonly hadFragment: boolean;
    }
  | { readonly ok: false; readonly error: ShareLinkErrorCode; readonly message: string };

function stripControlChars(raw: string): string {
  return raw.replace(CONTROL_AND_FORMAT_RE, "");
}

function safeDecodeURIComponent(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

function fail(error: ShareLinkErrorCode, message: string): {
  readonly ok: false;
  readonly error: ShareLinkErrorCode;
  readonly message: string;
} {
  return { ok: false, error, message };
}

function normalizeShareId(raw: string): string | null {
  if (typeof raw !== "string") return null;
  const decoded = safeDecodeURIComponent(stripControlChars(raw).trim());
  if (decoded === null) return null;
  if (decoded.length === 0 || decoded.length > MAX_SHARE_ID_LENGTH) return null;
  if (!SHARE_ID_PATTERN.test(decoded)) return null;
  return decoded;
}

function normalizeRoomCodeToken(raw: string): string | null {
  if (typeof raw !== "string") return null;
  const decoded = safeDecodeURIComponent(stripControlChars(raw).normalize("NFKC").trim());
  if (decoded === null) return null;
  const cleaned = decoded.replace(/-/g, "").toUpperCase();
  if (cleaned.length !== ROOM_CODE_LENGTH || !ROOM_CODE_PATTERN.test(cleaned)) return null;
  return cleaned;
}

function isValidStartSec(seconds: number): boolean {
  return Number.isFinite(seconds) && seconds >= 0 && seconds <= MAX_TIMESTAMP_SEC;
}

/**
 * Returns `true` when a query parameter name belongs to a tracking, auth,
 * cookie, session, anti-bot, or signed-stream family that must be stripped.
 */
export function isBlockedParamName(name: string): boolean {
  if (typeof name !== "string") return false;
  const normalized = stripControlChars(name).trim().toLowerCase();
  if (normalized.length === 0) return false;
  if (BLOCKED_PARAM_NAMES.has(normalized)) return true;
  for (const prefix of BLOCKED_PARAM_PREFIXES) {
    if (normalized.startsWith(prefix)) return true;
  }
  return false;
}

/**
 * Parses a timestamp query value (`90`, `90s`, `1m30s`, `1h2m3s`, `1:30`,
 * `01:02:03`, `12.9`) into non-negative integer seconds in `[0, MAX_TIMESTAMP_SEC]`.
 * Returns `null` for invalid, negative, non-finite, or out-of-range values.
 */
export function parseTimestampParam(
  raw: string | number | null | undefined,
): number | null {
  if (raw === null || raw === undefined) return null;

  if (typeof raw === "number") {
    if (!isValidStartSec(raw)) return null;
    return Math.floor(raw);
  }

  if (typeof raw !== "string") return null;
  const trimmed = stripControlChars(raw).trim();
  if (trimmed.length === 0) return null;

  let totalSec: number;

  if (NUMERIC_SEC_RE.test(trimmed)) {
    const parsed = Number.parseFloat(trimmed.replace(/s$/i, ""));
    if (!Number.isFinite(parsed)) return null;
    totalSec = Math.floor(parsed);
  } else {
    const colonMatch = COLON_DURATION_RE.exec(trimmed);
    if (colonMatch) {
      const a = Number.parseInt(colonMatch[1] ?? "0", 10);
      const b = Number.parseInt(colonMatch[2] ?? "0", 10);
      const c = colonMatch[3] !== undefined ? Number.parseInt(colonMatch[3], 10) : null;
      totalSec = c === null ? a * 60 + b : a * 3600 + b * 60 + c;
    } else {
      const compoundMatch = COMPOUND_DURATION_RE.exec(trimmed);
      if (!compoundMatch || compoundMatch[0].length === 0) return null;
      const hours = compoundMatch[1] ? Number.parseInt(compoundMatch[1], 10) : 0;
      const minutes = compoundMatch[2] ? Number.parseInt(compoundMatch[2], 10) : 0;
      const seconds = compoundMatch[3] ? Number.parseInt(compoundMatch[3], 10) : 0;
      if (hours === 0 && minutes === 0 && seconds === 0 && !/0[hms]/i.test(trimmed)) {
        return null;
      }
      totalSec = hours * 3600 + minutes * 60 + seconds;
    }
  }

  if (!isValidStartSec(totalSec)) return null;
  return totalSec;
}

/**
 * Formats a start offset into a canonical `?t=<seconds>` suffix.
 * Returns `""` for `0`, invalid, or negative values.
 */
export function formatTimestampQuery(seconds: number | null | undefined): string {
  const parsed = parseTimestampParam(seconds);
  if (parsed === null || parsed <= 0) return "";
  return `?t=${parsed}`;
}

function baseForFormat(format: ShareLinkFormat): string {
  return format === "web" ? `${PREET_WEB_SHARE_ORIGIN}/` : PREET_SHARE_SCHEME;
}

function formatNormalizedLink(link: ShareLink, format: ShareLinkFormat): string {
  const base = baseForFormat(format);
  switch (link.kind) {
    case "track": {
      const query = link.startSec && link.startSec > 0 ? `?t=${link.startSec}` : "";
      return `${base}track/${link.id}${query}`;
    }
    case "album":
      return `${base}album/${link.id}`;
    case "playlist":
      return `${base}playlist/${link.id}`;
    case "room":
      return `${base}jam/${link.code}`;
  }
}

/**
 * Validates a typed {@link ShareLink} and returns its canonical share URL.
 * Never throws; returns a structured error for invalid inputs.
 */
export function buildShareLink(
  link: ShareLink,
  options?: ShareUrlBuildOptions,
): ShareLinkBuildResult {
  if (!link || typeof link !== "object") {
    return fail("invalid_id", "Invalid share link.");
  }
  const format: ShareLinkFormat = options?.format === "web" ? "web" : "preet";

  switch (link.kind) {
    case "track": {
      const id = normalizeShareId(link.id);
      if (id === null) {
        return fail("invalid_id", "Invalid track ID.");
      }
      let startSec: number | undefined;
      if (link.startSec !== undefined) {
        const parsed = parseTimestampParam(link.startSec);
        if (parsed === null) {
          return fail("invalid_timestamp", "Invalid timestamp offset.");
        }
        if (parsed > 0) startSec = parsed;
      }
      const normalized: TrackShareLink =
        startSec !== undefined ? { kind: "track", id, startSec } : { kind: "track", id };
      return { ok: true, link: normalized, url: formatNormalizedLink(normalized, format) };
    }
    case "album": {
      const id = normalizeShareId(link.id);
      if (id === null) return fail("invalid_id", "Invalid album ID.");
      const normalized: AlbumShareLink = { kind: "album", id };
      return { ok: true, link: normalized, url: formatNormalizedLink(normalized, format) };
    }
    case "playlist": {
      const id = normalizeShareId(link.id);
      if (id === null) return fail("invalid_id", "Invalid playlist ID.");
      const normalized: PlaylistShareLink = { kind: "playlist", id };
      return { ok: true, link: normalized, url: formatNormalizedLink(normalized, format) };
    }
    case "room": {
      const code = normalizeRoomCodeToken(link.code);
      if (code === null) return fail("invalid_room_code", "Invalid room invite code.");
      const normalized: RoomShareLink = { kind: "room", code };
      return { ok: true, link: normalized, url: formatNormalizedLink(normalized, format) };
    }
  }
}

/** Builds a canonical share URL string, or `""` when the link is invalid. */
export function buildShareUrl(link: ShareLink, options?: ShareUrlBuildOptions): string {
  const result = buildShareLink(link, options);
  return result.ok ? result.url : "";
}

/** Builds a canonical track share URL, optionally with a `?t=<seconds>` moment. */
export function buildTrackShareUrl(
  videoId: string,
  startSec?: number | null,
  options?: ShareUrlBuildOptions,
): string {
  const link: TrackShareLink =
    startSec === null || startSec === undefined
      ? { kind: "track", id: videoId }
      : { kind: "track", id: videoId, startSec };
  return buildShareUrl(link, options);
}

/** Builds a canonical album share URL. */
export function buildAlbumShareUrl(
  albumId: string,
  options?: ShareUrlBuildOptions,
): string {
  return buildShareUrl({ kind: "album", id: albumId }, options);
}

/** Builds a canonical playlist share URL. */
export function buildPlaylistShareUrl(
  playlistId: string,
  options?: ShareUrlBuildOptions,
): string {
  return buildShareUrl({ kind: "playlist", id: playlistId }, options);
}

/** Builds a canonical Listen Together room invite URL (`preet://jam/<CODE>`). */
export function buildRoomInviteUrl(
  code: string,
  options?: ShareUrlBuildOptions,
): string {
  return buildShareUrl({ kind: "room", code }, options);
}

/** Builds a canonical share URL from a {@link Track} and optional millisecond position. */
export function buildShareUrlFromTrack(
  track: Pick<Track, "videoId"> | null | undefined,
  startMs?: number | null,
  options?: ShareUrlBuildOptions,
): string {
  if (!track) return "";
  let startSec: number | undefined;
  if (typeof startMs === "number" && Number.isFinite(startMs) && startMs > 0) {
    startSec = Math.floor(startMs / 1000);
  }
  return buildTrackShareUrl(track.videoId, startSec, options);
}

/** Builds a canonical share URL from an album or playlist {@link CollectionRef}. */
export function buildShareUrlFromCollection(
  ref: Pick<CollectionRef, "browseId" | "kind"> | null | undefined,
  options?: ShareUrlBuildOptions,
): string {
  if (!ref) return "";
  if (ref.kind === "album") return buildAlbumShareUrl(ref.browseId, options);
  if (ref.kind === "playlist") return buildPlaylistShareUrl(ref.browseId, options);
  return "";
}

function collectStrippedParams(
  url: URL,
  consumedKeys: ReadonlySet<string>,
): string[] {
  const seen = new Set<string>();
  const stripped: string[] = [];

  if (url.username.length > 0 || url.password.length > 0) {
    seen.add("userinfo");
    stripped.push("userinfo");
  }

  for (const key of url.searchParams.keys()) {
    const normalized = stripControlChars(key).trim().toLowerCase();
    if (consumedKeys.has(normalized) && !isBlockedParamName(normalized)) continue;
    const label = normalized.length > 0 ? normalized : "<empty>";
    if (!seen.has(label)) {
      seen.add(label);
      stripped.push(label);
    }
  }

  return stripped;
}

function extractPathSegments(pathname: string): string[] {
  return pathname
    .split("/")
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);
}

function parseTimestampFromSearchParams(
  params: URLSearchParams,
  consumedKeys: Set<string>,
): { ok: true; startSec: number | undefined } | { ok: false; error: ShareLinkErrorCode; message: string } {
  const rawT = params.has("t") ? params.get("t") : null;
  const rawStart = rawT === null && params.has("start") ? params.get("start") : null;

  if (rawT !== null) {
    consumedKeys.add("t");
    const parsed = parseTimestampParam(rawT);
    if (parsed === null) {
      return fail("invalid_timestamp", "Invalid timestamp query parameter.");
    }
    return { ok: true, startSec: parsed > 0 ? parsed : undefined };
  }

  if (rawStart !== null) {
    consumedKeys.add("start");
    const parsed = parseTimestampParam(rawStart);
    if (parsed === null) {
      return fail("invalid_timestamp", "Invalid start timestamp query parameter.");
    }
    return { ok: true, startSec: parsed > 0 ? parsed : undefined };
  }

  return { ok: true, startSec: undefined };
}

function finalizeParsed(
  link: ShareLink,
  url: URL,
  consumedKeys: ReadonlySet<string>,
): ShareLinkParseResult {
  const built = buildShareLink(link, { format: "preet" });
  if (!built.ok) return built;
  const strippedParams = collectStrippedParams(url, consumedKeys);
  return {
    ok: true,
    link: built.link,
    canonicalUrl: built.url,
    strippedParams,
    hadFragment: url.hash.length > 0,
  };
}

function parsePreetPath(
  kindRaw: string,
  segments: readonly string[],
  url: URL,
): ShareLinkParseResult {
  const kind = stripControlChars(kindRaw).trim().toLowerCase();
  const consumedKeys = new Set<string>();

  if (segments.length !== 1) {
    return fail("unsupported_path", "Share URL must contain exactly one identifier segment.");
  }
  const target = segments[0] ?? "";

  switch (kind) {
    case "track": {
      const id = normalizeShareId(target);
      if (id === null) return fail("invalid_id", "Invalid track ID.");
      const ts = parseTimestampFromSearchParams(url.searchParams, consumedKeys);
      if (!ts.ok) return ts;
      const link: TrackShareLink =
        ts.startSec !== undefined ? { kind: "track", id, startSec: ts.startSec } : { kind: "track", id };
      return finalizeParsed(link, url, consumedKeys);
    }
    case "album": {
      const id = normalizeShareId(target);
      if (id === null) return fail("invalid_id", "Invalid album ID.");
      return finalizeParsed({ kind: "album", id }, url, consumedKeys);
    }
    case "playlist": {
      const id = normalizeShareId(target);
      if (id === null) return fail("invalid_id", "Invalid playlist ID.");
      return finalizeParsed({ kind: "playlist", id }, url, consumedKeys);
    }
    case "jam":
    case "room": {
      const code = normalizeRoomCodeToken(target);
      if (code === null) return fail("invalid_room_code", "Invalid room invite code.");
      return finalizeParsed({ kind: "room", code }, url, consumedKeys);
    }
    default:
      return fail("unsupported_path", `Unsupported Preet share link kind "${kind}".`);
  }
}

function parseYouTubeUrl(url: URL, host: string): ShareLinkParseResult {
  const segments = extractPathSegments(url.pathname);
  const consumedKeys = new Set<string>();

  if (YOUTU_BE_HOSTS.has(host)) {
    if (segments.length !== 1) {
      return fail("unsupported_path", "Unsupported youtu.be path.");
    }
    const id = normalizeShareId(segments[0] ?? "");
    if (id === null) return fail("invalid_id", "Invalid track ID.");
    const ts = parseTimestampFromSearchParams(url.searchParams, consumedKeys);
    if (!ts.ok) return ts;
    const link: TrackShareLink =
      ts.startSec !== undefined ? { kind: "track", id, startSec: ts.startSec } : { kind: "track", id };
    return finalizeParsed(link, url, consumedKeys);
  }

  const head = (segments[0] ?? "").toLowerCase();

  if (head === "watch" && segments.length === 1) {
    const rawId = url.searchParams.get("v");
    if (rawId === null) return fail("invalid_id", "Missing video ID parameter.");
    consumedKeys.add("v");
    const id = normalizeShareId(rawId);
    if (id === null) return fail("invalid_id", "Invalid track ID.");
    const ts = parseTimestampFromSearchParams(url.searchParams, consumedKeys);
    if (!ts.ok) return ts;
    const link: TrackShareLink =
      ts.startSec !== undefined ? { kind: "track", id, startSec: ts.startSec } : { kind: "track", id };
    return finalizeParsed(link, url, consumedKeys);
  }

  if (head === "playlist" && segments.length === 1) {
    const rawList = url.searchParams.get("list");
    if (rawList === null) return fail("invalid_id", "Missing playlist ID parameter.");
    consumedKeys.add("list");
    const id = normalizeShareId(rawList);
    if (id === null) return fail("invalid_id", "Invalid playlist ID.");
    return finalizeParsed({ kind: "playlist", id }, url, consumedKeys);
  }

  if (head === "browse" && segments.length === 2) {
    const rawBrowse = segments[1] ?? "";
    if (rawBrowse.startsWith("VL")) {
      const id = normalizeShareId(rawBrowse.slice(2));
      if (id === null) return fail("invalid_id", "Invalid playlist browse ID.");
      return finalizeParsed({ kind: "playlist", id }, url, consumedKeys);
    }
    const id = normalizeShareId(rawBrowse);
    if (id === null) return fail("invalid_id", "Invalid album browse ID.");
    return finalizeParsed({ kind: "album", id }, url, consumedKeys);
  }

  return fail("unsupported_path", "Unsupported YouTube share path.");
}

/**
 * Parses a canonical `preet://`, `https://preet.music`, or YouTube / YouTube Music
 * share URL into a validated {@link ShareLink} and canonical URL with all
 * tracking, auth, cookie, session, unknown query params, userinfo, and fragments stripped.
 *
 * `strippedParams` reports parameter *names* only (never values).
 */
export function parseShareUrl(raw: string): ShareLinkParseResult {
  if (typeof raw !== "string") {
    return fail("empty", "Share URL must be a string.");
  }

  const cleaned = stripControlChars(raw).trim();
  if (cleaned.length === 0) {
    return fail("empty", "Share URL is empty.");
  }
  if (cleaned.length > MAX_SHARE_URL_LENGTH) {
    return fail("too_long", "Share URL exceeds maximum allowed length.");
  }

  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    return fail("invalid_url", "Malformed share URL.");
  }

  const protocol = parsed.protocol.toLowerCase();

  if (protocol === PREET_SHARE_PROTOCOL) {
    const kind = parsed.hostname;
    const segments = extractPathSegments(parsed.pathname);
    return parsePreetPath(kind, segments, parsed);
  }

  if (protocol !== "https:" && protocol !== "http:") {
    return fail("unsupported_scheme", `Unsupported share URL scheme "${protocol}".`);
  }

  const host = parsed.hostname.toLowerCase();

  if (ALLOWED_WEB_HOSTS.has(host)) {
    const segments = extractPathSegments(parsed.pathname);
    if (segments.length < 2) {
      return fail("unsupported_path", "Missing share link kind or identifier.");
    }
    return parsePreetPath(segments[0] ?? "", segments.slice(1), parsed);
  }

  if (YOUTUBE_HOSTS.has(host) || YOUTU_BE_HOSTS.has(host)) {
    return parseYouTubeUrl(parsed, host);
  }

  return fail("unsupported_host", `Unsupported share URL host "${host}".`);
}

/** Returns the canonical share URL for `raw`, or `null` if invalid/unsupported. */
export function canonicalizeShareUrl(
  raw: string,
  options?: ShareUrlBuildOptions,
): string | null {
  const result = parseShareUrl(raw);
  if (!result.ok) return null;
  if (options?.format === "web") {
    return formatNormalizedLink(result.link, "web");
  }
  return result.canonicalUrl;
}

/** Returns `true` when `raw` parses as a valid supported share link. */
export function isValidShareUrl(raw: string): boolean {
  return parseShareUrl(raw).ok;
}

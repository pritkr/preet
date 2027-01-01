// Pure standard-TS discovery helpers: search filter/sort params encoding for
// InnerTube, trending regions/categories, live badges, and defensive parsers
// for Trending / Shorts / Live Chat payloads. Works in Bun and NSH QuickJS
// (zero node:* imports, zero raw hex colors, zero secrets).

// ---------------------------------------------------------------------------
// Search filters & sorts
// ---------------------------------------------------------------------------

export const SEARCH_FILTER_IDS = [
  "all",
  "videos",
  "channels",
  "playlists",
  "songs",
  "albums",
  "live",
  "shorts",
] as const;

export type SearchFilterId = (typeof SEARCH_FILTER_IDS)[number];

export const SEARCH_SORT_IDS = [
  "relevance",
  "upload_date",
  "view_count",
  "rating",
] as const;

export type SearchSortId = (typeof SEARCH_SORT_IDS)[number];

export interface SearchFilterMeta {
  id: SearchFilterId;
  label: string;
}

export interface SearchSortMeta {
  id: SearchSortId;
  label: string;
}

export const SEARCH_FILTERS: SearchFilterMeta[] = [
  { id: "all", label: "All" },
  { id: "videos", label: "Videos" },
  { id: "channels", label: "Channels" },
  { id: "playlists", label: "Playlists" },
  { id: "songs", label: "Songs" },
  { id: "albums", label: "Albums" },
  { id: "live", label: "Live" },
  { id: "shorts", label: "Shorts" },
];

export const SEARCH_SORTS: SearchSortMeta[] = [
  { id: "relevance", label: "Relevance" },
  { id: "upload_date", label: "Upload date" },
  { id: "view_count", label: "View count" },
  { id: "rating", label: "Rating" },
];

// Outer SearchRequest protobuf:
//   field 1 (varint): sort order (0 relevance omitted, 1 rating, 2 upload date, 3 view count)
//   field 2 (length-delimited): filter submessage
//
// Filter submessage conventions:
//   type field 1 varint: 1 videos, 2 channels, 3 playlists
//   feature field 2 varint: 4 live
//   duration field 3 varint: 1 short
//   YTM music filters use field 17 (0x8a 0x01) with inner type field 1/3:
//     songs -> inner { field 1 = 1 }, albums -> inner { field 3 = 1 }
const SORT_CODE_BY_ID: Record<SearchSortId, number> = {
  relevance: 0,
  rating: 1,
  upload_date: 2,
  view_count: 3,
};

const SORT_ID_BY_CODE: SearchSortId[] = [
  "relevance",
  "rating",
  "upload_date",
  "view_count",
];

const FILTER_SUBMESSAGE_BYTES: Record<Exclude<SearchFilterId, "all">, number[]> = {
  videos: [0x08, 0x01],
  channels: [0x08, 0x02],
  playlists: [0x08, 0x03],
  live: [0x08, 0x01, 0x10, 0x04],
  shorts: [0x08, 0x01, 0x18, 0x01],
  songs: [0x8a, 0x01, 0x02, 0x08, 0x01],
  albums: [0x8a, 0x01, 0x02, 0x18, 0x01],
};

const FILTER_BY_SUBMESSAGE_KEY = new Map<string, SearchFilterId>();
for (const id of SEARCH_FILTER_IDS) {
  if (id === "all") continue;
  FILTER_BY_SUBMESSAGE_KEY.set(FILTER_SUBMESSAGE_BYTES[id].join(","), id);
}

const B64URL_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const B64URL_DECODE = new Map<string, number>();
for (let i = 0; i < B64URL_ALPHABET.length; i++) {
  B64URL_DECODE.set(B64URL_ALPHABET[i], i);
}

function bytesToBase64Url(bytes: number[]): string {
  let out = "";
  let i = 0;
  while (i + 2 < bytes.length) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out += B64URL_ALPHABET[(n >> 18) & 63];
    out += B64URL_ALPHABET[(n >> 12) & 63];
    out += B64URL_ALPHABET[(n >> 6) & 63];
    out += B64URL_ALPHABET[n & 63];
    i += 3;
  }
  const rem = bytes.length - i;
  if (rem === 1) {
    const n = bytes[i] << 16;
    out += B64URL_ALPHABET[(n >> 18) & 63];
    out += B64URL_ALPHABET[(n >> 12) & 63];
  } else if (rem === 2) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8);
    out += B64URL_ALPHABET[(n >> 18) & 63];
    out += B64URL_ALPHABET[(n >> 12) & 63];
    out += B64URL_ALPHABET[(n >> 6) & 63];
  }
  return out;
}

function base64UrlToBytes(input: string): number[] | null {
  const trimmed = input.trim();
  if (trimmed.length === 0) return [];
  // Accept standard base64 as well as base64url, with optional padding.
  const normalized = trimmed.replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
  if (!/^[A-Za-z0-9_-]+$/.test(normalized)) return null;
  if (normalized.length % 4 === 1) return null;
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < normalized.length; i++) {
    const value = B64URL_DECODE.get(normalized[i]);
    if (value === undefined) return null;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  return bytes;
}

function encodeVarint(value: number): number[] {
  let v = Math.max(0, Math.floor(value));
  const out: number[] = [];
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v = Math.floor(v / 128);
  }
  out.push(v & 0x7f);
  return out;
}

function readVarint(
  bytes: number[],
  start: number
): { value: number; next: number } | null {
  let value = 0;
  let multiplier = 1;
  let idx = start;
  for (let i = 0; i < 5; i++) {
    if (idx >= bytes.length) return null;
    const byte = bytes[idx];
    idx += 1;
    value += (byte & 0x7f) * multiplier;
    if ((byte & 0x80) === 0) {
      return { value, next: idx };
    }
    multiplier *= 128;
  }
  return null;
}

export function encodeSearchParams(
  filter: SearchFilterId,
  sort: SearchSortId
): string {
  const safeFilter = normalizeSearchFilter(filter);
  const safeSort = normalizeSearchSort(sort);
  const bytes: number[] = [];
  const sortCode = SORT_CODE_BY_ID[safeSort];
  if (sortCode > 0) {
    bytes.push(0x08);
    bytes.push(...encodeVarint(sortCode));
  }
  if (safeFilter !== "all") {
    const sub = FILTER_SUBMESSAGE_BYTES[safeFilter];
    bytes.push(0x12);
    bytes.push(...encodeVarint(sub.length));
    bytes.push(...sub);
  }
  return bytesToBase64Url(bytes);
}

export function decodeSearchParams(
  params: string
): { filter: SearchFilterId; sort: SearchSortId } | null {
  if (typeof params !== "string") return null;
  const trimmed = params.trim();
  if (trimmed === "") return { filter: "all", sort: "relevance" };
  const bytes = base64UrlToBytes(trimmed);
  if (!bytes) return null;
  let idx = 0;
  let sort: SearchSortId = "relevance";
  let filter: SearchFilterId = "all";
  while (idx < bytes.length) {
    const key = readVarint(bytes, idx);
    if (!key) return null;
    idx = key.next;
    const field = Math.floor(key.value / 8);
    const wire = key.value & 7;
    if (field === 1 && wire === 0) {
      const value = readVarint(bytes, idx);
      if (!value) return null;
      idx = value.next;
      const mapped = SORT_ID_BY_CODE[value.value];
      if (!mapped) return null;
      sort = mapped;
    } else if (field === 2 && wire === 2) {
      const length = readVarint(bytes, idx);
      if (!length) return null;
      idx = length.next;
      if (length.value < 0 || idx + length.value > bytes.length) return null;
      const sub = bytes.slice(idx, idx + length.value);
      idx += length.value;
      const mapped = FILTER_BY_SUBMESSAGE_KEY.get(sub.join(","));
      if (!mapped) return null;
      filter = mapped;
    } else {
      return null;
    }
  }
  return { filter, sort };
}

export function normalizeSearchFilter(value: unknown): SearchFilterId {
  if (typeof value !== "string") return "all";
  const normalized = value.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if ((SEARCH_FILTER_IDS as readonly string[]).includes(normalized)) {
    return normalized as SearchFilterId;
  }
  switch (normalized) {
    case "artist":
    case "artists":
    case "channel":
      return "channels";
    case "video":
      return "videos";
    case "playlist":
      return "playlists";
    case "song":
    case "tracks":
    case "track":
      return "songs";
    case "album":
      return "albums";
    case "short":
      return "shorts";
    case "live_now":
    case "livestream":
      return "live";
    default:
      return "all";
  }
}

export function normalizeSearchSort(value: unknown): SearchSortId {
  if (typeof value !== "string") return "relevance";
  const normalized = value.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if ((SEARCH_SORT_IDS as readonly string[]).includes(normalized)) {
    return normalized as SearchSortId;
  }
  switch (normalized) {
    case "uploaddate":
    case "date":
    case "latest":
    case "recent":
    case "upload":
      return "upload_date";
    case "viewcount":
    case "views":
    case "popular":
    case "most_viewed":
      return "view_count";
    case "rate":
    case "rated":
    case "top":
      return "rating";
    default:
      return "relevance";
  }
}

// ---------------------------------------------------------------------------
// Trending regions & categories
// ---------------------------------------------------------------------------

export interface TrendingRegion {
  code: string;
  label: string;
  hl: string;
}

export const TRENDING_REGIONS: TrendingRegion[] = [
  { code: "IN", label: "India", hl: "en" },
  { code: "US", label: "United States", hl: "en" },
  { code: "GB", label: "United Kingdom", hl: "en" },
  { code: "JP", label: "Japan", hl: "ja" },
  { code: "KR", label: "South Korea", hl: "ko" },
  { code: "DE", label: "Germany", hl: "de" },
  { code: "FR", label: "France", hl: "fr" },
  { code: "BR", label: "Brazil", hl: "pt-BR" },
  { code: "CA", label: "Canada", hl: "en" },
  { code: "AU", label: "Australia", hl: "en" },
  { code: "ID", label: "Indonesia", hl: "id" },
  { code: "MX", label: "Mexico", hl: "es" },
  { code: "GLOBAL", label: "Global", hl: "en" },
];

export type TrendingCategoryId =
  | "now"
  | "music"
  | "gaming"
  | "movies"
  | "news"
  | "sports"
  | "podcasts"
  | "live";

export interface TrendingCategory {
  id: TrendingCategoryId;
  label: string;
  params?: string;
}

export const TRENDING_CATEGORIES: TrendingCategory[] = [
  { id: "now", label: "Trending now" },
  {
    id: "music",
    label: "Music",
    params: "4gINGgt5dG1hX2NoYXJ0cw%3D%3D",
  },
  {
    id: "gaming",
    label: "Gaming",
    params: "4gIcGhpnYW1pbmdfY29ycHVzX21vc3RfcG9wdWxhcg%3D%3D",
  },
  {
    id: "movies",
    label: "Movies",
    params: "4gIKGgh0cmFpbGVycw%3D%3D",
  },
  { id: "news", label: "News" },
  { id: "sports", label: "Sports" },
  { id: "podcasts", label: "Podcasts" },
];

export const EXPLORE_TRENDING_CATEGORIES: TrendingCategory[] = [
  {
    id: "music",
    label: "Music",
    params: "4gINGgt5dG1hX2NoYXJ0cw%3D%3D",
  },
  {
    id: "gaming",
    label: "Gaming",
    params: "4gIcGhpnYW1pbmdfY29ycHVzX21vc3RfcG9wdWxhcg%3D%3D",
  },
  { id: "news", label: "News" },
  {
    id: "movies",
    label: "Movies",
    params: "4gIKGgh0cmFpbGVycw%3D%3D",
  },
  { id: "podcasts", label: "Podcasts" },
  { id: "live", label: "Live" },
];

const REGION_BY_CODE = new Map<string, TrendingRegion>(
  TRENDING_REGIONS.map((r) => [r.code, r])
);
const CATEGORY_BY_ID = new Map<TrendingCategoryId, TrendingCategory>(
  [...TRENDING_CATEGORIES, ...EXPLORE_TRENDING_CATEGORIES].map((c) => [c.id, c])
);

export function normalizeRegionCode(value: unknown): string {
  if (typeof value !== "string") return "IN";
  const code = value.trim().toUpperCase();
  if (code === "GLOBAL") return "GLOBAL";
  if (!/^[A-Z]{2}$/.test(code)) return "IN";
  return REGION_BY_CODE.has(code) ? code : "IN";
}

export function getTrendingRegion(value: unknown): TrendingRegion {
  const code = normalizeRegionCode(value);
  return REGION_BY_CODE.get(code) ?? TRENDING_REGIONS[0];
}

export function resolveTrendingClientContext(value: unknown): {
  region: string;
  hl: string;
  gl?: string;
} {
  const regionMeta = getTrendingRegion(value);
  if (regionMeta.code === "GLOBAL") {
    return { region: "GLOBAL", hl: regionMeta.hl };
  }
  return {
    region: regionMeta.code,
    hl: regionMeta.hl,
    gl: regionMeta.code,
  };
}

export function normalizeTrendingCategory(value: unknown): TrendingCategoryId {
  if (typeof value !== "string") return "now";
  const normalized = value.trim().toLowerCase();
  return CATEGORY_BY_ID.has(normalized as TrendingCategoryId)
    ? (normalized as TrendingCategoryId)
    : "now";
}

export function getTrendingCategory(value: unknown): TrendingCategory {
  const id = normalizeTrendingCategory(value);
  return CATEGORY_BY_ID.get(id) ?? TRENDING_CATEGORIES[0];
}

export const TRENDING_PREFS_STORAGE_KEY = "preet.trending.prefs.v1";

export interface TrendingPreferences {
  readonly region: string;
  readonly category: TrendingCategoryId;
}

export interface TrendingPrefsStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const DEFAULT_TRENDING_PREFERENCES: TrendingPreferences = {
  region: "IN",
  category: "now",
};

export function serializeTrendingPreferences(
  prefs: Partial<TrendingPreferences> | null | undefined
): string {
  const region = normalizeRegionCode(prefs?.region);
  const category = normalizeTrendingCategory(prefs?.category);
  return JSON.stringify({ region, category });
}

export function parseTrendingPreferences(raw: unknown): TrendingPreferences {
  if (typeof raw !== "string") return { ...DEFAULT_TRENDING_PREFERENCES };
  const trimmed = raw.trim();
  if (!trimmed) return { ...DEFAULT_TRENDING_PREFERENCES };
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    const rec = asRecord(parsed);
    if (!rec) return { ...DEFAULT_TRENDING_PREFERENCES };
    return {
      region: normalizeRegionCode(rec.region),
      category: normalizeTrendingCategory(rec.category),
    };
  } catch {
    return { ...DEFAULT_TRENDING_PREFERENCES };
  }
}

export function loadTrendingPreferences(
  storage: TrendingPrefsStorage | null | undefined,
  key: string = TRENDING_PREFS_STORAGE_KEY
): TrendingPreferences {
  if (!storage || typeof storage.getItem !== "function") {
    return { ...DEFAULT_TRENDING_PREFERENCES };
  }
  try {
    return parseTrendingPreferences(storage.getItem(key));
  } catch {
    return { ...DEFAULT_TRENDING_PREFERENCES };
  }
}

export function saveTrendingPreferences(
  storage: TrendingPrefsStorage | null | undefined,
  prefs: Partial<TrendingPreferences> | null | undefined,
  key: string = TRENDING_PREFS_STORAGE_KEY
): TrendingPreferences {
  const normalized: TrendingPreferences = {
    region: normalizeRegionCode(prefs?.region),
    category: normalizeTrendingCategory(prefs?.category),
  };
  if (storage && typeof storage.setItem === "function") {
    try {
      storage.setItem(key, JSON.stringify(normalized));
    } catch {
      // Storage errors (quota, privacy mode) must never trap callers.
    }
  }
  return normalized;
}

// ---------------------------------------------------------------------------
// Shared defensive helpers
// ---------------------------------------------------------------------------

type JsonRecord = Record<string, unknown>;

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const HTTPS_URL_RE = /^https:\/\/[^\s"'<>]+$/i;

function asRecord(value: unknown): JsonRecord | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonRecord)
    : undefined;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function readText(node: unknown): string {
  if (typeof node === "string") return node.trim();
  const rec = asRecord(node);
  if (!rec) return "";
  if (typeof rec.simpleText === "string") return rec.simpleText.trim();
  if (typeof rec.content === "string") return rec.content.trim();
  const runs = asArray(rec.runs);
  if (runs.length === 0) return "";
  let out = "";
  for (const run of runs) {
    const r = asRecord(run);
    if (r && typeof r.text === "string") out += r.text;
  }
  return out.trim();
}

function cleanVideoId(value: unknown): string {
  const id = asString(value).trim();
  if (!id || !VIDEO_ID_RE.test(id)) return "";
  return id;
}

function normalizeHttpsUrl(value: unknown): string {
  const raw = asString(value).trim();
  if (!raw) return "";
  const url = raw.startsWith("//") ? `https:${raw}` : raw;
  return HTTPS_URL_RE.test(url) ? url : "";
}

function pickThumbnailUrl(rec: JsonRecord): string {
  const candidates: unknown[] = [];

  const collectFromThumbContainer = (node: unknown) => {
    const container = asRecord(node);
    if (!container) return;
    const list = asArray(container.thumbnails);
    for (const entry of list) candidates.push(entry);
  };

  collectFromThumbContainer(rec.thumbnail);
  if (Array.isArray(rec.thumbnails)) {
    for (const entry of rec.thumbnails) candidates.push(entry);
  }
  const musicThumb = asRecord(rec.musicThumbnailRenderer);
  if (musicThumb) collectFromThumbContainer(musicThumb.thumbnail);
  const thumbRenderer = asRecord(rec.thumbnailRenderer);
  const rendererMusicThumb = asRecord(thumbRenderer?.musicThumbnailRenderer);
  if (rendererMusicThumb) collectFromThumbContainer(rendererMusicThumb.thumbnail);
  const cropped = asRecord(rec.croppedSquareThumbnailRenderer);
  if (cropped) collectFromThumbContainer(cropped.thumbnail);

  let bestUrl = "";
  let bestArea = -1;
  for (const entry of candidates) {
    const item = asRecord(entry);
    if (!item) continue;
    const url = normalizeHttpsUrl(item.url);
    if (!url) continue;
    const width = typeof item.width === "number" && Number.isFinite(item.width) ? item.width : 0;
    const height = typeof item.height === "number" && Number.isFinite(item.height) ? item.height : 0;
    const area = width > 0 && height > 0 ? width * height : 0;
    if (bestUrl === "" || area > bestArea) {
      bestUrl = url;
      bestArea = area;
    }
  }
  return bestUrl;
}

function extractChannel(node: JsonRecord): { name: string; browseId: string } {
  for (const key of ["ownerText", "longBylineText", "shortBylineText"]) {
    const textNode = asRecord(node[key]);
    if (!textNode) continue;
    const runs = asArray(textNode.runs);
    let name = "";
    let browseId = "";
    for (const run of runs) {
      const r = asRecord(run);
      if (!r) continue;
      if (typeof r.text === "string") name += r.text;
      if (!browseId) {
        const nav = asRecord(r.navigationEndpoint);
        const fromNav = asString(asRecord(nav?.browseEndpoint)?.browseId).trim();
        if (fromNav) browseId = fromNav;
        const fromClick = asString(
          asRecord(asRecord(r.clickCommand)?.browseEndpoint)?.browseId
        ).trim();
        if (fromClick) browseId = fromClick;
      }
    }
    const trimmed = name.trim();
    if (trimmed || browseId) return { name: trimmed, browseId };
  }
  return { name: "", browseId: "" };
}

function joinSubtitle(parts: Array<string | undefined>): string {
  const out: string[] = [];
  for (const part of parts) {
    if (typeof part === "string") {
      const trimmed = part.trim();
      if (trimmed && !out.includes(trimmed)) out.push(trimmed);
    }
  }
  return out.join(" · ");
}

function walkPayload(payload: unknown, visit: (rec: JsonRecord) => void): void {
  const stack: Array<{ value: unknown; depth: number }> = [
    { value: payload, depth: 0 },
  ];
  const seen = new Set<object>();
  let visited = 0;
  while (stack.length > 0) {
    const frame = stack.pop();
    if (!frame) break;
    const { value, depth } = frame;
    if (visited >= 50000 || depth > 40) continue;
    visited += 1;
    if (Array.isArray(value)) {
      if (seen.has(value)) continue;
      seen.add(value);
      for (let i = value.length - 1; i >= 0; i--) {
        stack.push({ value: value[i], depth: depth + 1 });
      }
      continue;
    }
    const rec = asRecord(value);
    if (!rec) continue;
    if (seen.has(rec)) continue;
    seen.add(rec);
    visit(rec);
    const keys = Object.keys(rec);
    for (let i = keys.length - 1; i >= 0; i--) {
      stack.push({ value: rec[keys[i]], depth: depth + 1 });
    }
  }
}

// ---------------------------------------------------------------------------
// Live badges
// ---------------------------------------------------------------------------

export interface LiveBadgeInfo {
  isLive: boolean;
  isUpcoming?: boolean;
  viewerCountText?: string;
  viewerCountLabel?: string;
  label?: string;
}

export function formatViewerCountLabel(raw: unknown): string | undefined {
  const text = readText(raw).replace(/\s+/g, " ").trim();
  if (!text) return undefined;
  return text;
}

export function detectLiveBadge(renderer: unknown): LiveBadgeInfo {
  const rec = asRecord(renderer);
  if (!rec) return { isLive: false };

  let isLive = false;
  let isUpcoming = false;
  let label = "";
  let viewerCountText = "";

  const markLabel = (raw: unknown) => {
    const text = readText(raw);
    if (!text) return;
    const upper = text.toUpperCase();
    if (
      upper === "LIVE" ||
      upper.startsWith("LIVE ") ||
      upper === "LIVE NOW" ||
      upper === "LIVESTREAM"
    ) {
      isLive = true;
      if (!label) label = text;
      return;
    }
    if (
      upper.includes("UPCOMING") ||
      upper === "PREMIERE" ||
      upper === "PREMIERES"
    ) {
      isUpcoming = true;
      if (!label) label = text;
    }
  };

  const inspectBadge = (badge: unknown) => {
    if (typeof badge === "string") {
      markLabel(badge);
      return;
    }
    const b = asRecord(badge);
    if (!b) return;
    const m = asRecord(b.metadataBadgeRenderer) ?? b;
    const style = asString(m.style).toUpperCase();
    const badgeLabel = asString(m.label);
    if (style.includes("LIVE")) {
      isLive = true;
      if (!label) label = badgeLabel || "LIVE";
    }
    if (style.includes("UPCOMING") || style.includes("SCHEDULED")) {
      isUpcoming = true;
      if (!label) label = badgeLabel || "UPCOMING";
    }
    if (badgeLabel) markLabel(badgeLabel);
    const iconType = asString(asRecord(m.icon)?.iconType).toUpperCase();
    if (iconType.includes("LIVE")) {
      isLive = true;
      if (!label) label = badgeLabel || "LIVE";
    }
    const tooltip = asString(m.tooltip);
    if (tooltip) markLabel(tooltip);
  };

  for (const badge of asArray(rec.badges)) {
    inspectBadge(badge);
  }

  const inspectTimeStatus = (timeStatus: JsonRecord) => {
    const style = asString(timeStatus.style).toUpperCase();
    if (style.includes("LIVE")) {
      isLive = true;
      if (!label) label = "LIVE";
    }
    if (style.includes("UPCOMING") || style.includes("SCHEDULED")) {
      isUpcoming = true;
      if (!label) label = "UPCOMING";
    }
    const text = readText(timeStatus.text);
    if (text) {
      const upper = text.toUpperCase();
      if (upper === "LIVE" || upper.startsWith("LIVE ")) {
        isLive = true;
        markLabel(text);
      } else if (upper.includes("UPCOMING")) {
        isUpcoming = true;
        markLabel(text);
      }
      if (upper.includes("WATCHING") && !viewerCountText) {
        viewerCountText = text;
      }
    }
    const iconType = asString(asRecord(timeStatus.icon)?.iconType).toUpperCase();
    if (iconType.includes("LIVE")) {
      isLive = true;
      if (!label) label = "LIVE";
    }
  };

  for (const overlay of asArray(rec.thumbnailOverlays)) {
    const o = asRecord(overlay);
    if (!o) continue;
    const timeStatus = asRecord(o.thumbnailOverlayTimeStatusRenderer);
    if (timeStatus) inspectTimeStatus(timeStatus);
    const badgeOverlay = asRecord(o.thumbnailOverlayBadgeRenderer);
    if (badgeOverlay) inspectBadge(badgeOverlay);
  }
  const directTimeStatus = asRecord(rec.thumbnailOverlayTimeStatusRenderer);
  if (directTimeStatus) inspectTimeStatus(directTimeStatus);

  const lengthText = readText(rec.lengthText);
  if (lengthText) {
    const upper = lengthText.toUpperCase();
    if (upper === "LIVE" || upper.startsWith("LIVE ") || upper.includes("LIVE NOW")) {
      isLive = true;
      if (!label) label = lengthText;
    }
    if (upper.includes("UPCOMING")) {
      isUpcoming = true;
      if (!label) label = lengthText;
    }
  }

  const upcoming = asRecord(rec.upcomingEventData);
  if (upcoming && Object.keys(upcoming).length > 0) {
    isUpcoming = true;
    if (!label) label = "UPCOMING";
  }

  if (rec.isLive === true || rec.isLiveNow === true || rec.isUpcoming === true) {
    if (rec.isUpcoming === true) {
      isUpcoming = true;
      if (!label) label = "UPCOMING";
    }
    if (rec.isLive === true || rec.isLiveNow === true) {
      isLive = true;
      if (!label) label = "LIVE";
    }
  }
  const liveBroadcast = asRecord(rec.liveBroadcastDetails);
  if (liveBroadcast?.isLiveNow === true) {
    isLive = true;
    if (!label) label = "LIVE";
  }

  for (const key of [
    "viewerCountText",
    "shortViewerCountText",
    "viewCountText",
    "shortViewCountText",
  ]) {
    const text = readText(rec[key]);
    if (!text) continue;
    const upper = text.toUpperCase();
    if (upper.includes("WATCHING")) {
      isLive = true;
      if (!label) label = "LIVE";
      if (!viewerCountText) viewerCountText = text;
    } else if (isLive && !viewerCountText) {
      viewerCountText = text;
    }
  }

  if (isLive && !label) label = "LIVE";
  if (!isLive && isUpcoming && !label) label = "UPCOMING";

  const result: LiveBadgeInfo = { isLive };
  if (isUpcoming) result.isUpcoming = true;
  if (viewerCountText) {
    result.viewerCountText = viewerCountText;
    const formatted = formatViewerCountLabel(viewerCountText);
    if (formatted) result.viewerCountLabel = formatted;
  }
  if (label) result.label = label;
  return result;
}

export const extractLiveBadge = detectLiveBadge;

// ---------------------------------------------------------------------------
// Shorts detection & filtering helpers
// ---------------------------------------------------------------------------

const SHORTS_URL_RE = /(?:^|\/)shorts(?:\/|\?|$)/i;
const SHORTS_HASHTAG_RE = /(?:^|\s)#shorts?\b/i;

export function isShortRenderer(renderer: unknown): boolean {
  const rec = asRecord(renderer);
  if (!rec) return false;

  if (asRecord(rec.reelItemRenderer) || asRecord(rec.shortsLockupViewModel)) {
    return true;
  }

  const nav = asRecord(rec.navigationEndpoint);
  if (asRecord(nav?.reelWatchEndpoint)) return true;

  const onTap = asRecord(asRecord(rec.onTap)?.innertubeCommand);
  if (asRecord(onTap?.reelWatchEndpoint)) return true;

  for (const key of ["url", "canonicalBaseUrl"]) {
    const rawUrl = asString(rec[key]);
    if (rawUrl && SHORTS_URL_RE.test(rawUrl)) return true;
  }
  const webMeta = asRecord(nav?.commandMetadata);
  const webUrl = asString(asRecord(webMeta?.webCommandMetadata)?.url);
  if (webUrl && SHORTS_URL_RE.test(webUrl)) return true;

  for (const badge of asArray(rec.badges)) {
    const b = asRecord(badge);
    if (!b) continue;
    const m = asRecord(b.metadataBadgeRenderer) ?? b;
    const label = asString(m.label).trim().toUpperCase();
    const style = asString(m.style).trim().toUpperCase();
    if (label === "SHORT" || label === "SHORTS" || style.includes("SHORTS")) {
      return true;
    }
  }

  for (const overlay of asArray(rec.thumbnailOverlays)) {
    const timeStatus = asRecord(asRecord(overlay)?.thumbnailOverlayTimeStatusRenderer);
    if (!timeStatus) continue;
    const style = asString(timeStatus.style).trim().toUpperCase();
    const text = readText(timeStatus.text).toUpperCase();
    if (style === "SHORTS" || text === "SHORTS") return true;
  }

  const titleText =
    readText(rec.title) ||
    readText(rec.headline) ||
    readText(asRecord(rec.overlayMetadata)?.primaryText);
  if (titleText && SHORTS_HASHTAG_RE.test(titleText)) return true;

  return false;
}

export function isShortItem(item: unknown): boolean {
  const rec = asRecord(item);
  if (!rec) return false;
  if (rec.kind === "short" || rec.isShort === true) return true;
  const url = asString(rec.url);
  if (url && SHORTS_URL_RE.test(url)) return true;
  const title = readText(rec.title);
  if (title && SHORTS_HASHTAG_RE.test(title)) return true;
  const subtitle = readText(rec.subtitle);
  if (subtitle && SHORTS_HASHTAG_RE.test(subtitle)) return true;
  return false;
}

export function filterShortsItems<T>(
  items: readonly T[] | null | undefined,
  mode: "exclude" | "only" = "exclude"
): T[] {
  if (!Array.isArray(items)) return [];
  const out: T[] = [];
  for (const item of items) {
    if (item === null || item === undefined) continue;
    const short = isShortItem(item);
    if (mode === "exclude" ? !short : short) {
      out.push(item);
    }
  }
  return out;
}

export function excludeShorts<T>(items: readonly T[] | null | undefined): T[] {
  return filterShortsItems(items, "exclude");
}

export function onlyShorts<T>(items: readonly T[] | null | undefined): T[] {
  return filterShortsItems(items, "only");
}

// ---------------------------------------------------------------------------
// Discovery item types
// ---------------------------------------------------------------------------

export interface DiscoveryItem {
  videoId: string;
  title: string;
  subtitle: string;
  channelName?: string;
  channelBrowseId?: string;
  thumbnailUrl: string;
  durationText?: string;
  viewCountText?: string;
  publishedText?: string;
  kind: "video" | "short" | "live" | "song";
  live: LiveBadgeInfo;
}

export interface TrendingFeed {
  region: string;
  category: TrendingCategoryId;
  items: DiscoveryItem[];
}

export interface LiveChatStub {
  videoId: string;
  available: boolean;
  continuation?: string;
  messageCountText?: string;
}

function buildItem(args: {
  videoId: string;
  title: string;
  subtitle: string;
  channelName?: string;
  channelBrowseId?: string;
  thumbnailUrl: string;
  durationText?: string;
  viewCountText?: string;
  publishedText?: string;
  kind: DiscoveryItem["kind"];
  live: LiveBadgeInfo;
}): DiscoveryItem {
  const item: DiscoveryItem = {
    videoId: args.videoId,
    title: args.title,
    subtitle: args.subtitle,
    thumbnailUrl: args.thumbnailUrl,
    kind: args.kind,
    live: args.live,
  };
  if (args.channelName) item.channelName = args.channelName;
  if (args.channelBrowseId) item.channelBrowseId = args.channelBrowseId;
  if (args.durationText) item.durationText = args.durationText;
  if (args.viewCountText) item.viewCountText = args.viewCountText;
  if (args.publishedText) item.publishedText = args.publishedText;
  return item;
}

function parseVideoRenderer(rec: JsonRecord): DiscoveryItem | null {
  const videoId =
    cleanVideoId(rec.videoId) ||
    cleanVideoId(asRecord(asRecord(rec.navigationEndpoint)?.watchEndpoint)?.videoId);
  if (!videoId) return null;
  const thumbnailUrl = pickThumbnailUrl(rec);
  if (!thumbnailUrl) return null;

  const title =
    readText(rec.title) ||
    readText(rec.headline) ||
    readText(rec.accessibilityText);
  const channel = extractChannel(rec);
  const viewCountText =
    readText(rec.viewCountText) || readText(rec.shortViewCountText);
  const publishedText = readText(rec.publishedTimeText);
  const durationText = readText(rec.lengthText);
  const live = detectLiveBadge(rec);
  const subtitle =
    joinSubtitle([channel.name, viewCountText, publishedText]) ||
    readText(rec.descriptionSnippet);
  const kind: DiscoveryItem["kind"] = live.isLive
    ? "live"
    : isShortRenderer(rec)
      ? "short"
      : "video";

  return buildItem({
    videoId,
    title,
    subtitle,
    channelName: channel.name || undefined,
    channelBrowseId: channel.browseId || undefined,
    thumbnailUrl,
    durationText: durationText || undefined,
    viewCountText: viewCountText || undefined,
    publishedText: publishedText || undefined,
    kind,
    live,
  });
}

function parseReelItemRenderer(rec: JsonRecord): DiscoveryItem | null {
  const nav = asRecord(rec.navigationEndpoint);
  const videoId =
    cleanVideoId(rec.videoId) ||
    cleanVideoId(asRecord(nav?.reelWatchEndpoint)?.videoId) ||
    cleanVideoId(asRecord(nav?.watchEndpoint)?.videoId);
  if (!videoId) return null;
  const thumbnailUrl = pickThumbnailUrl(rec);
  if (!thumbnailUrl) return null;

  const title =
    readText(rec.headline) ||
    readText(rec.title) ||
    readText(rec.accessibilityText);
  const viewCountText =
    readText(rec.viewCountText) || readText(rec.shortViewCountText);
  const channel = extractChannel(rec);
  const live = detectLiveBadge(rec);
  const subtitle = joinSubtitle([channel.name, viewCountText]) || "Short";

  return buildItem({
    videoId,
    title,
    subtitle,
    channelName: channel.name || undefined,
    channelBrowseId: channel.browseId || undefined,
    thumbnailUrl,
    durationText: readText(rec.lengthText) || undefined,
    viewCountText: viewCountText || undefined,
    kind: live.isLive ? "live" : "short",
    live,
  });
}

function parseShortsLockupViewModel(rec: JsonRecord): DiscoveryItem | null {
  const onTap = asRecord(rec.onTap);
  const onTapCommand = asRecord(onTap?.innertubeCommand);
  const nav = asRecord(rec.navigationEndpoint);
  const videoId =
    cleanVideoId(asRecord(onTapCommand?.reelWatchEndpoint)?.videoId) ||
    cleanVideoId(asRecord(onTapCommand?.watchEndpoint)?.videoId) ||
    cleanVideoId(asRecord(nav?.reelWatchEndpoint)?.videoId) ||
    cleanVideoId(asRecord(nav?.watchEndpoint)?.videoId) ||
    cleanVideoId(rec.videoId) ||
    cleanVideoId(rec.entityId);
  if (!videoId) return null;
  const thumbnailUrl = pickThumbnailUrl(rec);
  if (!thumbnailUrl) return null;

  const overlayMetadata = asRecord(rec.overlayMetadata);
  const title =
    readText(overlayMetadata?.primaryText) ||
    readText(rec.title) ||
    readText(rec.headline) ||
    readText(rec.accessibilityText);
  const viewCountText =
    readText(overlayMetadata?.secondaryText) || readText(rec.viewCountText);
  const live = detectLiveBadge(rec);
  const subtitle = joinSubtitle([viewCountText]) || "Short";

  return buildItem({
    videoId,
    title,
    subtitle,
    thumbnailUrl,
    viewCountText: viewCountText || undefined,
    kind: live.isLive ? "live" : "short",
    live,
  });
}

function responsiveColumnText(col: unknown): string {
  const rec = asRecord(col);
  if (!rec) return "";
  const flex = asRecord(rec.musicResponsiveListItemFlexColumnRenderer);
  if (flex) return readText(flex.text);
  const fixed = asRecord(rec.musicResponsiveListItemFixedColumnRenderer);
  if (fixed) return readText(fixed.text);
  return "";
}

function responsiveColumnRuns(col: unknown): JsonRecord[] {
  const rec = asRecord(col);
  const flex = asRecord(rec?.musicResponsiveListItemFlexColumnRenderer);
  const runs = asArray(asRecord(flex?.text)?.runs);
  const out: JsonRecord[] = [];
  for (const run of runs) {
    const r = asRecord(run);
    if (r) out.push(r);
  }
  return out;
}

function parseMusicResponsive(rec: JsonRecord): DiscoveryItem | null {
  const flexColumns = asArray(rec.flexColumns);
  let videoId = "";
  const playlistData = asRecord(rec.playlistItemData);
  videoId = cleanVideoId(playlistData?.videoId);
  if (!videoId) {
    const nav = asRecord(rec.navigationEndpoint);
    videoId = cleanVideoId(asRecord(nav?.watchEndpoint)?.videoId);
  }
  if (!videoId) {
    const overlay = asRecord(rec.overlay);
    const itemOverlay = asRecord(overlay?.musicItemThumbnailOverlayRenderer);
    const playButton = asRecord(
      asRecord(itemOverlay?.content)?.musicPlayButtonRenderer
    );
    videoId = cleanVideoId(
      asRecord(asRecord(playButton?.playNavigationEndpoint)?.watchEndpoint)?.videoId
    );
  }
  if (!videoId) {
    outer: for (const col of flexColumns) {
      for (const run of responsiveColumnRuns(col)) {
        const nav = asRecord(run.navigationEndpoint);
        const candidate = cleanVideoId(
          asRecord(nav?.watchEndpoint)?.videoId
        );
        if (candidate) {
          videoId = candidate;
          break outer;
        }
      }
    }
  }
  if (!videoId) videoId = cleanVideoId(rec.videoId);
  if (!videoId) return null;
  const thumbnailUrl = pickThumbnailUrl(rec);
  if (!thumbnailUrl) return null;

  const title = responsiveColumnText(flexColumns[0]) || readText(rec.title);
  const subtitleParts = [
    responsiveColumnText(flexColumns[1]),
    responsiveColumnText(flexColumns[2]),
  ].filter((t) => t.length > 0);
  let subtitle = joinSubtitle(subtitleParts);
  let channelName = "";
  let channelBrowseId = "";
  const subtitleRuns = responsiveColumnRuns(flexColumns[1]);
  for (const run of subtitleRuns) {
    const nav = asRecord(run.navigationEndpoint);
    const browseId = asString(asRecord(nav?.browseEndpoint)?.browseId).trim();
    if (browseId.startsWith("UC")) {
      channelBrowseId = browseId;
      channelName = asString(run.text).trim();
      break;
    }
  }
  if (!subtitle) subtitle = joinSubtitle([channelName]);
  const fixedColumns = asArray(rec.fixedColumns);
  const durationText = fixedColumns.length > 0 ? responsiveColumnText(fixedColumns[0]) : "";
  const live = detectLiveBadge(rec);
  const kind: DiscoveryItem["kind"] = live.isLive ? "live" : "song";

  return buildItem({
    videoId,
    title,
    subtitle,
    channelName: channelName || undefined,
    channelBrowseId: channelBrowseId || undefined,
    thumbnailUrl,
    durationText: durationText || undefined,
    kind,
    live,
  });
}

function pushUnique(
  items: DiscoveryItem[],
  seen: Set<string>,
  item: DiscoveryItem | null
): void {
  if (!item) return;
  if (seen.has(item.videoId)) return;
  seen.add(item.videoId);
  items.push(item);
}

export function parseTrendingResponse(
  payload: unknown,
  opts?: { region?: string; category?: TrendingCategoryId | string; excludeShorts?: boolean }
): TrendingFeed {
  const region = normalizeRegionCode(opts?.region);
  const category = normalizeTrendingCategory(opts?.category);
  const items: DiscoveryItem[] = [];
  const seen = new Set<string>();

  walkPayload(payload, (rec) => {
    const video = asRecord(rec.videoRenderer);
    if (video) pushUnique(items, seen, parseVideoRenderer(video));
    const reel = asRecord(rec.reelItemRenderer);
    if (reel) pushUnique(items, seen, parseReelItemRenderer(reel));
    const lockup = asRecord(rec.shortsLockupViewModel);
    if (lockup) pushUnique(items, seen, parseShortsLockupViewModel(lockup));
    const responsive = asRecord(rec.musicResponsiveListItemRenderer);
    if (responsive) pushUnique(items, seen, parseMusicResponsive(responsive));
  });

  let filtered = opts?.excludeShorts ? excludeShorts(items) : items;
  if (category === "live") {
    filtered = filtered.filter(
      (item) => item.kind === "live" || item.live.isLive || item.live.isUpcoming === true
    );
  }

  return { region, category, items: filtered };
}

export function parseShortsResponse(payload: unknown): DiscoveryItem[] {
  const items: DiscoveryItem[] = [];
  const seen = new Set<string>();

  const asShort = (item: DiscoveryItem | null): DiscoveryItem | null => {
    if (!item) return null;
    return { ...item, kind: "short" };
  };

  walkPayload(payload, (rec) => {
    const reel = asRecord(rec.reelItemRenderer);
    if (reel) pushUnique(items, seen, asShort(parseReelItemRenderer(reel)));
    const lockup = asRecord(rec.shortsLockupViewModel);
    if (lockup) pushUnique(items, seen, asShort(parseShortsLockupViewModel(lockup)));
    const video = asRecord(rec.videoRenderer);
    if (video) pushUnique(items, seen, asShort(parseVideoRenderer(video)));
  });

  return items;
}

function extractLiveChatContinuation(
  renderer: JsonRecord,
  depth = 0
): string {
  if (depth > 4) return "";
  for (const entry of asArray(renderer.continuations)) {
    const r = asRecord(entry);
    if (!r) continue;
    for (const key of [
      "reloadContinuationData",
      "invalidationContinuationData",
      "timedContinuationData",
      "signatureContinuationData",
    ]) {
      const data = asRecord(r[key]);
      const token = asString(data?.continuation).trim();
      if (token) return token;
    }
    const direct = asString(r.continuation).trim();
    if (direct) return direct;
  }
  const cc = asRecord(
    asRecord(renderer.continuationContents)?.liveChatContinuation
  );
  if (cc) {
    const nested = extractLiveChatContinuation(cc, depth + 1);
    if (nested) return nested;
  }
  const direct = asString(renderer.continuation).trim();
  if (direct) return direct;
  return "";
}

export function parseLiveChatStub(
  videoId: string,
  payload: unknown
): LiveChatStub {
  const id = cleanVideoId(videoId);
  let renderer: JsonRecord | undefined;

  walkPayload(payload, (rec) => {
    if (!renderer) {
      const candidate = asRecord(rec.liveChatRenderer);
      if (candidate) renderer = candidate;
    }
  });

  if (!renderer) {
    const root = asRecord(payload);
    if (
      root &&
      (root.continuations !== undefined ||
        root.header !== undefined ||
        root.continuationContents !== undefined)
    ) {
      renderer = root;
    }
  }

  if (!renderer) {
    return { videoId: id, available: false };
  }

  const continuation = extractLiveChatContinuation(renderer);
  const header = asRecord(renderer.header);
  const chatHeader = asRecord(header?.liveChatHeaderRenderer);
  const messageCountText =
    readText(chatHeader?.viewerCountText) ||
    readText(renderer.viewerCountText) ||
    readText(renderer.messageCountText) ||
    readText(
      asRecord(asRecord(chatHeader?.viewCountText)?.videoViewCountRenderer)?.viewCount
    ) ||
    readText(
      asRecord(asRecord(renderer.viewCountText)?.videoViewCountRenderer)?.viewCount
    );

  const stub: LiveChatStub = {
    videoId: id,
    available: continuation.length > 0,
  };
  if (continuation) stub.continuation = continuation;
  if (messageCountText) stub.messageCountText = messageCountText;
  return stub;
}

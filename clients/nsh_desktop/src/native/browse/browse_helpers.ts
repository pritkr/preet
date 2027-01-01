// Pure Preet desktop v1 browse helpers. No nsh imports, no raw colors.
import type { CollectionRef, HomeSection, SearchResults, Track } from "../../model/v1_contracts";
import { computeBottomChromeMetrics } from "../shell/shell_helpers";

export interface BrowseViewStateInput {
  readonly loading: boolean;
  readonly error?: string | null;
  readonly count: number;
}

export type BrowseViewState = "loading" | "error" | "empty" | "ready";

/** Trims a runtime string; anything else becomes the empty string. */
export function cleanText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function normalizeForMatch(value: unknown): string {
  return cleanText(value).normalize("NFC").toLowerCase();
}

/** Structural guard for catalog Tracks mixed with CollectionRefs. */
export function isTrack(item: unknown): item is Track {
  if (!isRecord(item)) return false;
  return (
    typeof item.videoId === "string" &&
    item.videoId.trim().length > 0 &&
    typeof item.title === "string" &&
    typeof item.artist === "string"
  );
}

/** Structural guard for CollectionRefs mixed with Tracks. */
export function isCollectionRef(item: unknown): item is CollectionRef {
  if (!isRecord(item)) return false;
  const kind = item.kind;
  return (
    typeof item.browseId === "string" &&
    item.browseId.trim().length > 0 &&
    typeof item.title === "string" &&
    (kind === "album" || kind === "playlist" || kind === "artist")
  );
}

/**
 * Pure track filter over title, artist and album (case-insensitive, NFC-normalized).
 * Empty or whitespace-only queries return a shallow copy of every track.
 */
export function filterTracksPure(tracks: readonly Track[], query: string): Track[] {
  const list = Array.isArray(tracks) ? tracks : [];
  const normalizedQuery = normalizeForMatch(query);
  if (!normalizedQuery) return list.slice();

  const tokens = normalizedQuery.split(/\s+/u).filter((token) => token.length > 0);
  return list.filter((track) => {
    if (!isRecord(track)) return false;
    const haystack = [
      normalizeForMatch(track.title),
      normalizeForMatch(track.artist),
      normalizeForMatch(track.album),
    ].join(" ");
    return tokens.every((token) => haystack.includes(token));
  });
}

/** Stable string identity for a track: videoId, else title + artist fallback. */
export function trackKey(track: Track): string {
  const id = cleanText(track?.videoId);
  if (id) return id;
  return `${cleanText(track?.title)}\u0000${cleanText(track?.artist)}`;
}

/** Subtitle line for a collection: its own subtitle, else "Album"/"Playlist"/"Artist". */
export function collectionSubtitle(ref: CollectionRef): string {
  const subtitle = cleanText(ref?.subtitle);
  if (subtitle) return subtitle;
  const kind = ref?.kind;
  if (kind === "album") return "Album";
  if (kind === "playlist") return "Playlist";
  if (kind === "artist") return "Artist";
  return "";
}

/** Formats durationSec as "m:ss" (or "h:mm:ss"); invalid or non-positive durations are empty. */
export function formatTrackDuration(track: Track): string {
  const sec = track?.durationSec;
  if (typeof sec !== "number" || !Number.isFinite(sec) || sec <= 0) return "";
  const total = Math.floor(sec);
  if (total <= 0) return "";
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/** Recognizes the offline state strings the catalog layer may hand to browse views. */
export function isOfflineError(error: string | null | undefined): boolean {
  const normalized = cleanText(error).toLowerCase().replace(/\u2019/g, "'");
  if (normalized === "offline") return true;
  return normalized === "you're offline" || normalized === "you're offline.";
}

/** Horizontal browse inset by layout mode: 32 expanded, 24 rail, 16 compact/fallback. */
export function browseInset(mode: string | null | undefined): number {
  if (mode === "expanded") return 32;
  if (mode === "rail") return 24;
  return 16;
}

/** Bottom scroll clearance so the last card/row clears FloatingDock and BottomNavBar. */
export function browseBottomClearance(mode: string | null | undefined): number {
  const clearance = computeBottomChromeMetrics({ mode, hasActiveTrack: true }).scrollClearance;
  if (mode === "expanded" || mode === "rail") return clearance;
  return Math.max(200, clearance);
}

/**
 * Resolves the browse surface state.
 * Precedence: error > loading (only while no items exist) > empty > ready.
 * While refreshing with existing items, the view stays ready.
 */
export function selectBrowseViewState(input: BrowseViewStateInput): BrowseViewState {
  if (cleanText(input.error).length > 0) return "error";
  const count = Number.isFinite(input.count) ? input.count : 0;
  if (input.loading && count <= 0) return "loading";
  if (count <= 0) return "empty";
  return "ready";
}

// ---- Moods, collection sorting, and quick-pick helpers ----

/** Ordered mood filter chips rendered above browse rows. */
export const MOOD_CHIPS = [
  "Podcasts",
  "Romance",
  "Relax",
  "Feel good",
  "Energize",
  "Party",
  "Commute",
  "Workout",
  "Sad",
  "Focus",
  "Sleep",
] as const;

// ---- Discovery filters, sort options, regions, categories, and live detection ----

/** Ordered search result filter chips matching the discovery contract. */
export const SEARCH_FILTER_CHIPS = [
  { id: "all", label: "All" },
  { id: "songs", label: "Songs" },
  { id: "videos", label: "Videos" },
  { id: "albums", label: "Albums" },
  { id: "channels", label: "Channels" },
  { id: "playlists", label: "Playlists" },
  { id: "live", label: "Live" },
  { id: "shorts", label: "Shorts" },
] as const;

export type SearchFilterChipId = (typeof SEARCH_FILTER_CHIPS)[number]["id"];
export type SearchFilterChip = (typeof SEARCH_FILTER_CHIPS)[number];

/** Ordered search sort options. */
export const SEARCH_SORT_OPTIONS = [
  { id: "relevance", label: "Relevance" },
  { id: "upload_date", label: "Upload date" },
  { id: "view_count", label: "View count" },
  { id: "rating", label: "Rating" },
] as const;

export type SearchSortOption = (typeof SEARCH_SORT_OPTIONS)[number]["id"];
export type SearchSortOptionEntry = (typeof SEARCH_SORT_OPTIONS)[number];

/** Ordered Explore region codes with display labels. */
export const EXPLORE_REGIONS = [
  { code: "IN", label: "India" },
  { code: "US", label: "United States" },
  { code: "GB", label: "United Kingdom" },
  { code: "JP", label: "Japan" },
  { code: "KR", label: "South Korea" },
  { code: "DE", label: "Germany" },
  { code: "FR", label: "France" },
  { code: "BR", label: "Brazil" },
  { code: "CA", label: "Canada" },
  { code: "AU", label: "Australia" },
] as const;

export type ExploreRegionCode = (typeof EXPLORE_REGIONS)[number]["code"];
export type ExploreRegionEntry = (typeof EXPLORE_REGIONS)[number];

/** Ordered Explore category tabs. */
export const EXPLORE_CATEGORIES = [
  { id: "now", label: "Now" },
  { id: "music", label: "Music" },
  { id: "gaming", label: "Gaming" },
  { id: "movies", label: "Movies" },
  { id: "news", label: "News" },
  { id: "sports", label: "Sports" },
  { id: "podcasts", label: "Podcasts" },
] as const;

export type ExploreCategoryId = (typeof EXPLORE_CATEGORIES)[number]["id"];
export type ExploreCategoryEntry = (typeof EXPLORE_CATEGORIES)[number];

/** Normalizes any runtime region input to a supported code; defaults to "IN". */
export function normalizeExploreRegion(value: unknown): string {
  const code = cleanText(value).toUpperCase();
  for (const region of EXPLORE_REGIONS) {
    if (region.code === code) return region.code;
  }
  return "IN";
}

/** Normalizes any runtime Explore category input to a supported id; defaults to "now". */
export function normalizeExploreCategory(value: unknown): string {
  const id = cleanText(value).toLowerCase();
  for (const category of EXPLORE_CATEGORIES) {
    if (category.id === id) return category.id;
  }
  return "now";
}

const LIVE_WORD_PATTERN = /\blive\b/i;
const UPCOMING_WORD_PATTERN = /\b(?:upcoming|premiere|premieres|scheduled)\b/i;

export interface LiveStreamStatus {
  readonly isLive: boolean;
  readonly isUpcoming: boolean;
  readonly viewerCountLabel: string;
}

function formatCompactViewerCount(count: number): string {
  if (!Number.isFinite(count) || count < 0) return "";
  const whole = Math.floor(count);
  if (whole >= 1_000_000) {
    const scaled = (whole / 1_000_000).toFixed(whole >= 10_000_000 ? 0 : 1).replace(/\.0$/, "");
    return `${scaled}M watching`;
  }
  if (whole >= 1_000) {
    const scaled = (whole / 1_000).toFixed(whole >= 10_000 ? 0 : 1).replace(/\.0$/, "");
    return `${scaled}K watching`;
  }
  return `${whole} watching`;
}

/**
 * Extracts normalized live stream status (`isLive`, `isUpcoming`, `viewerCountLabel`)
 * from any track, discovery item, or badge payload. Defensive against untrusted input.
 */
export function resolveLiveStreamStatus(item: unknown): LiveStreamStatus {
  if (!isRecord(item)) {
    return { isLive: false, isUpcoming: false, viewerCountLabel: "" };
  }
  const nestedLive = isRecord(item.live) ? item.live : null;
  const subtitle = typeof item.subtitle === "string" ? item.subtitle : "";
  const album = typeof item.album === "string" ? item.album : "";
  const badgeLabel = typeof nestedLive?.label === "string" ? nestedLive.label : "";

  const explicitLive =
    item.isLive === true ||
    nestedLive?.isLive === true ||
    item.kind === "live";
  const explicitUpcoming =
    item.isUpcoming === true || nestedLive?.isUpcoming === true;

  const isLive =
    explicitLive ||
    (!explicitUpcoming &&
      (LIVE_WORD_PATTERN.test(badgeLabel) ||
        LIVE_WORD_PATTERN.test(subtitle) ||
        LIVE_WORD_PATTERN.test(album)));
  const isUpcoming =
    !isLive &&
    (explicitUpcoming ||
      UPCOMING_WORD_PATTERN.test(badgeLabel) ||
      UPCOMING_WORD_PATTERN.test(subtitle) ||
      UPCOMING_WORD_PATTERN.test(album));

  let viewerCountLabel = "";
  const rawViewerText =
    cleanText(nestedLive?.viewerCountText) ||
    cleanText(item.viewerCountText);
  if (rawViewerText) {
    viewerCountLabel = rawViewerText;
  } else if (
    typeof item.viewerCount === "number" &&
    Number.isFinite(item.viewerCount) &&
    item.viewerCount >= 0
  ) {
    viewerCountLabel = formatCompactViewerCount(item.viewerCount);
  }

  return { isLive, isUpcoming, viewerCountLabel };
}

/** Formats the compact pill label for a Live / Upcoming status badge. */
export function formatLiveBadgeLabel(
  status: LiveStreamStatus | null | undefined,
): string {
  if (!isRecord(status)) return "";
  if (status.isLive === true) {
    const viewers = cleanText(status.viewerCountLabel);
    return viewers.length > 0 ? `LIVE · ${viewers}` : "LIVE";
  }
  if (status.isUpcoming === true) return "UPCOMING";
  return "";
}

/** Formats the accessible label for a Live / Upcoming status badge. */
export function formatLiveBadgeA11y(
  status: LiveStreamStatus | null | undefined,
): string {
  if (!isRecord(status)) return "";
  if (status.isLive === true) {
    const viewers = cleanText(status.viewerCountLabel);
    return viewers.length > 0 ? `Live, ${viewers}` : "Live";
  }
  if (status.isUpcoming === true) return "Upcoming";
  return "";
}

/** Trims, drops blanks, de-duplicates case-insensitively, and caps a query list. */
export function sanitizeSearchQueryList(
  values: readonly string[] | null | undefined,
  limit = 12,
): string[] {
  if (!Array.isArray(values)) return [];
  const cap =
    typeof limit === "number" && Number.isFinite(limit)
      ? Math.max(0, Math.floor(limit))
      : 12;
  if (cap === 0) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    const text = cleanText(value);
    if (!text) continue;
    const key = text.normalize("NFC").toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= cap) break;
  }
  return out;
}

/**
 * Cleans autocomplete suggestions for an active query: returns `[]` for empty
 * queries, de-duplicates case-insensitively, and omits exact self-matches.
 */
export function filterSearchSuggestions(
  suggestions: readonly string[] | null | undefined,
  query: string | null | undefined,
  limit = 12,
): string[] {
  const normalizedQuery = normalizeForMatch(query);
  if (!normalizedQuery) return [];
  const cleaned = sanitizeSearchQueryList(suggestions, Number.MAX_SAFE_INTEGER);
  const cap =
    typeof limit === "number" && Number.isFinite(limit)
      ? Math.max(0, Math.floor(limit))
      : 12;
  if (cap === 0) return [];
  const out: string[] = [];
  for (const text of cleaned) {
    if (normalizeForMatch(text) === normalizedQuery) continue;
    out.push(text);
    if (out.length >= cap) break;
  }
  return out;
}

export interface SearchSurfaceStateInput {
  readonly query: string | null | undefined;
  readonly loading: boolean;
  readonly error?: string | null;
  readonly hasResults: boolean;
  readonly hasReceivedResults: boolean;
}

export type SearchSurfaceState = "idle" | "loading" | "error" | "no_results" | "ready";

/**
 * Resolves the primary SearchView surface state with deterministic precedence:
 * idle (empty query) > error (no cached results) > loading (no cached results)
 * > ready (results exist) > no_results (completed empty query) > idle.
 */
export function resolveSearchSurfaceState(
  input: SearchSurfaceStateInput,
): SearchSurfaceState {
  if (!cleanText(input.query)) return "idle";
  const hasError = cleanText(input.error).length > 0;
  if (hasError && !input.hasResults) return "error";
  if (input.loading && !input.hasResults && !hasError) return "loading";
  if (input.hasResults) return "ready";
  if (!input.loading && !hasError && input.hasReceivedResults) return "no_results";
  return "idle";
}

/**
 * True when a track carries an explicit live flag or a LIVE badge indicator in
 * its optional subtitle/album metadata. Defensive against untrusted input.
 */
export function isLiveTrack(track: unknown): boolean {
  if (!isRecord(track)) return false;
  if (track.isLive === true) return true;
  const subtitle = typeof track.subtitle === "string" ? track.subtitle : "";
  const album = typeof track.album === "string" ? track.album : "";
  return LIVE_WORD_PATTERN.test(subtitle) || LIVE_WORD_PATTERN.test(album);
}

export type CollectionSortMode = "default" | "title" | "artist" | "duration";

/** Minimal collection detail shape consumed by the browse helpers below. */
export interface CollectionDetailLike {
  readonly ref?: CollectionRef;
  readonly description?: string;
  readonly tracks?: readonly Track[];
}

const PODCAST_SUBTITLE_PATTERN = /\bpodcast|\bepisodes?\b/i;
const PODCAST_DESCRIPTION_PATTERN = /\bpodcast\b/i;

/** True when a collection looks like a podcast show/shelf rather than a music playlist. */
export function isPodcastCollection(detail: CollectionDetailLike | null | undefined): boolean {
  if (!isRecord(detail)) return false;
  const ref = isRecord(detail.ref) ? detail.ref : null;
  if (cleanText(ref?.browseId).toUpperCase().startsWith("MPSP")) return true;
  if (PODCAST_SUBTITLE_PATTERN.test(normalizeForMatch(ref?.subtitle))) return true;
  return PODCAST_DESCRIPTION_PATTERN.test(normalizeForMatch(detail.description));
}

/** Eyebrow label for a collection detail; podcast clues always win. */
export function inferCollectionEyebrow(
  detail: CollectionDetailLike | null | undefined,
): "PLAYLIST" | "ALBUM" | "ARTIST" | "PODCAST" {
  if (isPodcastCollection(detail)) return "PODCAST";
  const kind = isRecord(detail) && isRecord(detail.ref) ? detail.ref.kind : undefined;
  if (kind === "album") return "ALBUM";
  if (kind === "artist") return "ARTIST";
  return "PLAYLIST";
}

/** Human total runtime for a list of tracks: days/hours/minutes, or "< 1 min". */
export function computeTotalDurationText(tracks: readonly Track[]): string {
  const list: readonly Track[] = Array.isArray(tracks) ? tracks : [];
  let totalSec = 0;
  for (const track of list) {
    const sec = isRecord(track) ? track.durationSec : undefined;
    if (typeof sec === "number" && Number.isFinite(sec) && sec > 0) totalSec += sec;
  }
  if (!(totalSec > 0)) return "";
  const total = Math.floor(totalSec);
  if (total >= 86400) {
    const days = Math.floor(total / 86400);
    const hours = Math.floor((total % 86400) / 3600);
    const dayLabel = days === 1 ? "1 day" : `${days} days`;
    return hours > 0 ? `${dayLabel}, ${hours} hr` : dayLabel;
  }
  if (total >= 3600) {
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    return minutes > 0 ? `${hours} hr, ${minutes} min` : `${hours} hr`;
  }
  if (total >= 60) {
    return `${Math.floor(total / 60)} min`;
  }
  return "< 1 min";
}

/** Count label for a collection: "N episodes" for podcasts, "N songs" otherwise. */
export function collectionCountLabel(detail: CollectionDetailLike | null | undefined): string {
  if (!isRecord(detail)) return "";
  const tracks: readonly Track[] = Array.isArray(detail.tracks) ? detail.tracks : [];
  const count = tracks.length;
  if (count <= 0) return "";
  if (isPodcastCollection(detail)) {
    return count === 1 ? "1 episode" : `${count} episodes`;
  }
  return count === 1 ? "1 song" : `${count} songs`;
}

function compareNormalizedText(a: unknown, b: unknown): number {
  return normalizeForMatch(a).localeCompare(normalizeForMatch(b));
}

function sortableDurationSec(track: unknown): number {
  if (!isRecord(track)) return -1;
  const sec = track.durationSec;
  if (typeof sec !== "number" || !Number.isFinite(sec) || sec <= 0) return -1;
  return sec;
}

/** Sorts a shallow copy of the given tracks; "default" preserves input order. */
export function sortTracksPure(tracks: readonly Track[], mode: CollectionSortMode): Track[] {
  const list: Track[] = Array.isArray(tracks) ? tracks.slice() : [];
  if (mode === "title") {
    return list.sort((a, b) => compareNormalizedText(a?.title, b?.title));
  }
  if (mode === "artist") {
    return list.sort((a, b) => compareNormalizedText(a?.artist, b?.artist));
  }
  if (mode === "duration") {
    return list.sort((a, b) => {
      const durationA = sortableDurationSec(a);
      const durationB = sortableDurationSec(b);
      if (durationA < 0 && durationB < 0) return 0;
      if (durationA < 0) return 1;
      if (durationB < 0) return -1;
      return durationB - durationA;
    });
  }
  return list;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher-Yates shuffle of a shallow copy; a finite seed makes the order deterministic. */
export function shuffleTracksPure(tracks: readonly Track[], seed?: number): Track[] {
  const list: Track[] = Array.isArray(tracks) ? tracks.slice() : [];
  if (list.length <= 1) return list;
  const random =
    typeof seed === "number" && Number.isFinite(seed) ? mulberry32(seed) : () => Math.random();
  for (let i = list.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    const current = list[i];
    list[i] = list[j];
    list[j] = current;
  }
  return list;
}

const MOOD_KEYWORDS: Readonly<Record<string, readonly string[]>> = {
  podcasts: ["podcast", "episode", "show", "news", "business", "literature", "film", "religion", "mpsp"],
  romance: ["love", "roman", "dil", "ishq", "heart"],
  relax: ["relax", "chill", "lofi", "lo-fi", "calm", "sleep", "ambient"],
  "feel good": ["feel good", "happy", "smile", "sunshine", "good vibes"],
  energize: ["energ", "dance", "party", "workout", "upbeat", "boost", "rock"],
  party: ["party", "dance", "bollywood", "club", "dj", "remix"],
  commute: ["commute", "drive", "road", "travel", "car"],
  workout: ["workout", "gym", "fitness", "power", "run"],
  sad: ["sad", "heartbreak", "alone", "melanchol"],
  focus: ["focus", "study", "instrumental", "piano", "coding"],
  sleep: ["sleep", "night", "lullaby", "rain", "soft"],
};

function moodItemText(item: unknown): string {
  if (!isRecord(item)) return "";
  return [item.title, item.subtitle, item.artist, item.album, item.browseId]
    .map((part) => normalizeForMatch(part))
    .filter((part) => part.length > 0)
    .join("\u0000");
}

/**
 * Filters home sections against a mood chip keyword map.
 * Whole sections whose title matches are kept; otherwise only matching items survive.
 */
export function filterSectionsByMood(
  sections: readonly HomeSection[],
  mood: string | null | undefined,
): HomeSection[] {
  const list: readonly HomeSection[] = Array.isArray(sections) ? sections : [];
  const normalizedMood = normalizeForMatch(mood);
  if (!normalizedMood) return list.slice();
  const keywords = MOOD_KEYWORDS[normalizedMood] ?? [normalizedMood];
  const matches = (text: string): boolean => keywords.some((keyword) => text.includes(keyword));
  const result: HomeSection[] = [];
  for (const section of list) {
    if (!isRecord(section)) continue;
    if (matches(normalizeForMatch(section.title))) {
      result.push(section);
      continue;
    }
    const items = Array.isArray(section.items) ? section.items : [];
    const matchedItems = items.filter((item) => matches(moodItemText(item)));
    if (matchedItems.length > 0) {
      result.push({ ...section, items: matchedItems });
    }
  }
  return result;
}

export interface TopResultCandidate {
  kind: "artist" | "song" | "album";
  track?: Track;
  ref?: CollectionRef;
}

function topResultTitle(candidate: TopResultCandidate): unknown {
  return candidate.kind === "song" ? candidate.track?.title : candidate.ref?.title;
}

/** Picks an exact/prefix top result, falling back to the first artist, song, then album. */
export function pickTopResult(
  results: SearchResults | null | undefined,
  query: string,
): TopResultCandidate | null {
  if (!isRecord(results)) return null;
  const rawArtists: readonly CollectionRef[] = Array.isArray(results.artists) ? results.artists : [];
  const rawSongs: readonly Track[] = Array.isArray(results.songs) ? results.songs : [];
  const rawAlbums: readonly CollectionRef[] = Array.isArray(results.albums) ? results.albums : [];
  const artists: CollectionRef[] = rawArtists.filter(isCollectionRef);
  const songs: Track[] = rawSongs.filter(isTrack);
  const albums: CollectionRef[] = rawAlbums.filter(isCollectionRef);

  const candidates: TopResultCandidate[] = [
    ...artists.map((ref): TopResultCandidate => ({ kind: "artist", ref })),
    ...songs.map((track): TopResultCandidate => ({ kind: "song", track })),
    ...albums.map((ref): TopResultCandidate => ({ kind: "album", ref })),
  ];

  const normalizedQuery = normalizeForMatch(query);
  let bestIndex = -1;
  let bestScore = 0;
  if (normalizedQuery) {
    for (let index = 0; index < candidates.length; index += 1) {
      const title = normalizeForMatch(topResultTitle(candidates[index]));
      if (!title) continue;
      const score = title === normalizedQuery ? 2 : title.startsWith(normalizedQuery) ? 1 : 0;
      if (score > bestScore) {
        bestScore = score;
        bestIndex = index;
      }
    }
  }
  if (bestIndex >= 0) return candidates[bestIndex];
  if (artists.length > 0) return { kind: "artist", ref: artists[0] };
  if (songs.length > 0) return { kind: "song", track: songs[0] };
  if (albums.length > 0) return { kind: "album", ref: albums[0] };
  return null;
}

/** Chunks quick-pick tracks into columns of at most rowsPerColumn rows (clamped 1..6). */
export function groupQuickPicksColumns(tracks: readonly Track[], rowsPerColumn = 3): Track[][] {
  const list: readonly Track[] = Array.isArray(tracks) ? tracks : [];
  const requested =
    typeof rowsPerColumn === "number" && Number.isFinite(rowsPerColumn)
      ? Math.floor(rowsPerColumn)
      : 3;
  const rows = Math.min(6, Math.max(1, requested));
  const columns: Track[][] = [];
  for (let index = 0; index < list.length; index += rows) {
    columns.push(list.slice(index, index + rows));
  }
  return columns;
}

/** Keeps only unique selected IDs that still exist as a track videoId. */
export function intersectSelectedIds(selectedIds: readonly string[], tracks: readonly Track[]): string[] {
  const list: readonly Track[] = Array.isArray(tracks) ? tracks : [];
  const available = new Set<string>();
  for (const track of list) {
    if (!isRecord(track)) continue;
    const id = cleanText(track.videoId);
    if (id) available.add(id);
  }
  const selected: readonly string[] = Array.isArray(selectedIds) ? selectedIds : [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of selected) {
    const id = cleanText(raw);
    if (!id || seen.has(id) || !available.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
}

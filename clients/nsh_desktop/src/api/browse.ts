// Pure standard-fetch YouTube Music InnerTube browse destination client.
// Supports Album, Artist, and Playlist detail pages in Bun and NSH QuickJS
// (zero node:* imports, zero raw hex colors, zero secrets).

const YTM_ORIGIN = "https://music.youtube.com";
const BROWSE_TIMEOUT_MS = 8000;
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const BROWSE_ID_RE = /^[A-Za-z0-9_-]{2,128}$/;
const HTTPS_URL_RE = /^https:\/\/[^\s"'<>]+$/i;
const DURATION_RE = /^(?:(\d+):)?(\d{1,2}):(\d{2})$/;
const YEAR_RE = /\b((?:19|20)\d{2})\b/;
const TRACK_COUNT_RE = /\b(\d[\d,]*\s+(?:song|songs|track|tracks|video|videos|episode|episodes))\b/i;

const WEB_REMIX_CLIENT = {
  clientName: "WEB_REMIX",
  clientVersion: "1.20250101.01.00",
  hl: "en",
  gl: "IN",
} as const;

export type CollectionKind = "album" | "artist" | "playlist";

export interface CollectionTrack {
  videoId: string;
  title: string;
  artist: string;
  album?: string;
  thumbnailUrl: string;
  durationMs: number;
  durationText: string;
  index: number;
  artistBrowseId?: string;
  albumBrowseId?: string;
}

export interface CollectionRelatedItem {
  browseId: string;
  kind: CollectionKind;
  title: string;
  subtitle: string;
  thumbnailUrl: string;
}

export interface CollectionDetail {
  browseId: string;
  kind: CollectionKind;
  title: string;
  subtitle: string;
  description?: string;
  year?: string;
  trackCountLabel?: string;
  thumbnailUrl: string;
  artistBrowseId?: string;
  tracks: CollectionTrack[];
  related: CollectionRelatedItem[];
}

type JsonRecord = Record<string, unknown>;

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

function asNumber(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

function readText(node: unknown): string {
  if (typeof node === "string") return node.trim();
  const rec = asRecord(node);
  if (!rec) return "";
  if (typeof rec.simpleText === "string") return rec.simpleText.trim();
  const runs = asArray(rec.runs);
  if (runs.length === 0) return "";
  let out = "";
  for (const run of runs) {
    const r = asRecord(run);
    if (r && typeof r.text === "string") out += r.text;
  }
  return out.trim();
}

function parseDurationMs(text: string): number {
  if (typeof text !== "string") return 0;
  const match = DURATION_RE.exec(text.trim());
  if (!match) return 0;
  const hours = match[1] ? Number(match[1]) : 0;
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || !Number.isFinite(seconds)) {
    return 0;
  }
  if (seconds >= 60 || (match[1] !== undefined && minutes >= 60)) {
    return 0;
  }
  const totalMs = (hours * 3600 + minutes * 60 + seconds) * 1000;
  if (!Number.isSafeInteger(totalMs) || totalMs < 0) return 0;
  return totalMs;
}

function isValidDuration(text: string): boolean {
  if (typeof text !== "string") return false;
  const trimmed = text.trim();
  return (
    parseDurationMs(trimmed) > 0 ||
    trimmed === "0:00" ||
    trimmed === "00:00" ||
    trimmed === "0:00:00" ||
    trimmed === "00:00:00"
  );
}

function pickBestThumbnail(container: unknown): string {
  const rec = asRecord(container);
  if (!rec) return "";

  const direct = asArray(rec.thumbnails);
  const thumbObj = asRecord(rec.thumbnail);
  const nested = thumbObj ? asArray(thumbObj.thumbnails) : [];
  const musicThumb = asRecord(rec.musicThumbnailRenderer);
  const musicNested = musicThumb ? asArray(asRecord(musicThumb.thumbnail)?.thumbnails) : [];
  const croppedThumb = asRecord(rec.croppedSquareThumbnailRenderer);
  const croppedNested = croppedThumb ? asArray(asRecord(croppedThumb.thumbnail)?.thumbnails) : [];

  const list =
    direct.length > 0
      ? direct
      : nested.length > 0
        ? nested
        : musicNested.length > 0
          ? musicNested
          : croppedNested;

  let bestUrl = "";
  let bestIsSquare = false;
  let bestArea = -1;

  for (const entry of list) {
    const item = asRecord(entry);
    if (!item) continue;
    const rawUrl = asString(item.url).trim();
    if (!rawUrl) continue;
    const url = rawUrl.startsWith("//") ? `https:${rawUrl}` : rawUrl;
    if (!HTTPS_URL_RE.test(url)) continue;
    const width = asNumber(item.width);
    const height = asNumber(item.height);
    const area = width > 0 && height > 0 ? width * height : 0;
    const isSquare = width > 0 && height > 0 && Math.abs(width - height) <= 4;

    if (
      (isSquare && !bestIsSquare) ||
      (isSquare === bestIsSquare && area > bestArea) ||
      bestUrl === ""
    ) {
      bestUrl = url;
      bestIsSquare = isSquare;
      bestArea = area;
    }
  }

  return bestUrl;
}

function extractBrowseId(node: unknown): string {
  const rec = asRecord(node);
  if (!rec) return "";
  const nav = asRecord(rec.navigationEndpoint);
  const direct = asString(asRecord(nav?.browseEndpoint)?.browseId).trim();
  if (direct) return direct;
  const click = asRecord(rec.clickCommand);
  const fromClick = asString(asRecord(click?.browseEndpoint)?.browseId).trim();
  if (fromClick) return fromClick;
  return "";
}

function extractVideoIdFromRenderer(rec: JsonRecord): string {
  const playlistData = asRecord(rec.playlistItemData);
  const fromPlaylist = asString(playlistData?.videoId).trim();
  if (VIDEO_ID_RE.test(fromPlaylist)) return fromPlaylist;

  const navEndpoint = asRecord(rec.navigationEndpoint);
  const fromNav = asString(asRecord(navEndpoint?.watchEndpoint)?.videoId).trim();
  if (VIDEO_ID_RE.test(fromNav)) return fromNav;

  const overlay = asRecord(rec.overlay);
  const playBtn = asRecord(
    asRecord(asRecord(overlay?.musicItemThumbnailOverlayRenderer)?.content)
      ?.musicPlayButtonRenderer
  );
  const fromOverlay = asString(
    asRecord(asRecord(playBtn?.playNavigationEndpoint)?.watchEndpoint)?.videoId
  ).trim();
  if (VIDEO_ID_RE.test(fromOverlay)) return fromOverlay;

  const flexCols = asArray(rec.flexColumns);
  for (const col of flexCols) {
    const colRec = asRecord(asRecord(col)?.musicResponsiveListItemFlexColumnRenderer);
    const runs = asArray(asRecord(colRec?.text)?.runs);
    for (const run of runs) {
      const ep = asRecord(asRecord(run)?.navigationEndpoint);
      const vid = asString(asRecord(ep?.watchEndpoint)?.videoId).trim();
      if (VIDEO_ID_RE.test(vid)) return vid;
    }
  }

  const titleRuns = asArray(asRecord(rec.title)?.runs);
  for (const run of titleRuns) {
    const ep = asRecord(asRecord(run)?.navigationEndpoint);
    const vid = asString(asRecord(ep?.watchEndpoint)?.videoId).trim();
    if (VIDEO_ID_RE.test(vid)) return vid;
  }

  return "";
}

export function inferCollectionKind(browseId: string): CollectionKind | null {
  const id = typeof browseId === "string" ? browseId.trim() : "";
  if (!BROWSE_ID_RE.test(id)) return null;
  if ((id.startsWith("MPREb") && id.length > 5) || (id.startsWith("OLAK") && id.length > 4)) {
    return "album";
  }
  if (id.startsWith("UC") && id.length > 2) return "artist";
  if (
    id === "LM" ||
    (id.startsWith("VL") && id.length > 2) ||
    (id.startsWith("PL") && id.length > 2) ||
    (id.startsWith("RDCLAK") && id.length > 6)
  ) {
    return "playlist";
  }
  return null;
}

function normalizeBrowseRequestId(browseId: string): string {
  const id = browseId.trim();
  if (id.startsWith("PL") || id.startsWith("RDCLAK") || id === "LM") {
    return `VL${id}`;
  }
  return id;
}

interface ParsedHeader {
  title: string;
  subtitle: string;
  secondSubtitle: string;
  description?: string;
  thumbnailUrl: string;
  artistName?: string;
  artistBrowseId?: string;
}

function findFirstRunWithKind(
  node: unknown,
  target: CollectionKind
): { text: string; browseId: string } | undefined {
  const rec = asRecord(node);
  if (!rec) return undefined;
  for (const rawRun of asArray(rec.runs)) {
    const run = asRecord(rawRun);
    if (!run) continue;
    const bid = extractBrowseId(run);
    if (bid && inferCollectionKind(bid) === target) {
      const text = asString(run.text).trim();
      return { text, browseId: bid };
    }
  }
  return undefined;
}

function readHeaderDescription(node: unknown): string | undefined {
  if (!node) return undefined;
  const direct = readText(node);
  if (direct) return direct;
  const rec = asRecord(node);
  if (!rec) return undefined;
  const shelf = asRecord(rec.musicDescriptionShelfRenderer);
  if (shelf) {
    const text = readText(shelf.description);
    if (text) return text;
  }
  return undefined;
}

function parseHeaderRenderer(headerNode: unknown): ParsedHeader | undefined {
  const rec = asRecord(headerNode);
  if (!rec) return undefined;

  const immersive = asRecord(rec.musicImmersiveHeaderRenderer);
  if (immersive) {
    const title = readText(immersive.title);
    const subBtn = asRecord(asRecord(immersive.subscriptionButton)?.subscribeButtonRenderer);
    const subscriberText =
      readText(subBtn?.subscriberCountText) || readText(subBtn?.longSubscriberCountText);
    const subtitle = readText(immersive.subtitle) || subscriberText;
    const description = readHeaderDescription(immersive.description);
    const thumbnailUrl = pickBestThumbnail(immersive.thumbnail);
    return {
      title,
      subtitle,
      secondSubtitle: "",
      description,
      thumbnailUrl,
    };
  }

  const responsive = asRecord(rec.musicResponsiveHeaderRenderer);
  if (responsive) {
    const title = readText(responsive.title);
    const strapline = readText(responsive.straplineTextOne);
    const straplineArtist = findFirstRunWithKind(responsive.straplineTextOne, "artist");
    const subtitleRaw = readText(responsive.subtitle);
    const subtitleArtist = findFirstRunWithKind(responsive.subtitle, "artist");
    const secondSubtitle = readText(responsive.secondSubtitle);
    const description = readHeaderDescription(responsive.description);
    const thumbnailUrl =
      pickBestThumbnail(responsive.thumbnail) || pickBestThumbnail(responsive.straplineThumbnail);

    const subtitleParts = [strapline, subtitleRaw].filter(Boolean);
    const subtitle = subtitleParts.join(" • ");
    const artistMatch = straplineArtist ?? subtitleArtist;

    return {
      title,
      subtitle,
      secondSubtitle,
      description,
      thumbnailUrl,
      artistName: artistMatch?.text || strapline || undefined,
      artistBrowseId: artistMatch?.browseId || undefined,
    };
  }

  const detail = asRecord(rec.musicDetailHeaderRenderer);
  if (detail) {
    const title = readText(detail.title);
    const subtitle = readText(detail.subtitle);
    const secondSubtitle = readText(detail.secondSubtitle);
    const description = readHeaderDescription(detail.description);
    const thumbnailUrl = pickBestThumbnail(detail.thumbnail);
    const artistMatch = findFirstRunWithKind(detail.subtitle, "artist");
    return {
      title,
      subtitle,
      secondSubtitle,
      description,
      thumbnailUrl,
      artistName: artistMatch?.text || undefined,
      artistBrowseId: artistMatch?.browseId || undefined,
    };
  }

  return undefined;
}

function findHeader(node: unknown, depth = 0): ParsedHeader | undefined {
  if (depth > 14 || node === null || typeof node !== "object") return undefined;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findHeader(item, depth + 1);
      if (found) return found;
    }
    return undefined;
  }
  const rec = node as JsonRecord;
  const direct = parseHeaderRenderer(rec);
  if (direct && (direct.title || direct.thumbnailUrl || direct.description)) {
    return direct;
  }
  if (rec.header) {
    const fromHeader = findHeader(rec.header, depth + 1);
    if (fromHeader) return fromHeader;
  }
  for (const key of Object.keys(rec)) {
    if (key === "header" || key === "responseContext" || key === "trackingParams") continue;
    if (
      key === "contents" ||
      key === "twoColumnBrowseResultsRenderer" ||
      key === "singleColumnBrowseResultsRenderer" ||
      key === "tabs" ||
      key === "tabRenderer" ||
      key === "content" ||
      key === "sectionListRenderer"
    ) {
      const nested = findHeader(rec[key], depth + 1);
      if (nested) return nested;
    }
  }
  return undefined;
}

function parseTrackFromItem(
  renderer: unknown,
  fallbackArtist: string,
  fallbackArtistBrowseId: string | undefined,
  fallbackAlbum: string | undefined,
  fallbackAlbumBrowseId: string | undefined,
  fallbackThumbnailUrl: string,
  nextIndex: number
): CollectionTrack | undefined {
  const rec = asRecord(renderer);
  if (!rec) return undefined;

  const videoId = extractVideoIdFromRenderer(rec);
  if (!videoId) return undefined;

  const flexCols = asArray(rec.flexColumns);
  const colTextNodes = flexCols.map((col) =>
    asRecord(asRecord(col)?.musicResponsiveListItemFlexColumnRenderer)?.text
  );

  const title = readText(colTextNodes[0]) || readText(rec.title);
  if (!title) return undefined;

  let artistBrowseId: string | undefined;
  let albumBrowseId: string | undefined;
  let artist = "";
  let album = "";
  let durationText = "";

  for (let i = 1; i < colTextNodes.length; i += 1) {
    const textNode = colTextNodes[i];
    if (!artistBrowseId) {
      const artistRun = findFirstRunWithKind(textNode, "artist");
      if (artistRun) {
        artistBrowseId = artistRun.browseId;
        if (!artist) artist = artistRun.text;
      }
    }
    if (!albumBrowseId) {
      const albumRun = findFirstRunWithKind(textNode, "album");
      if (albumRun) {
        albumBrowseId = albumRun.browseId;
        if (!album) album = albumRun.text;
      }
    }
  }

  const col1Text = readText(colTextNodes[1]);
  const col2Text = readText(colTextNodes[2]);
  const combinedParts = [col1Text, col2Text]
    .filter(Boolean)
    .join(" • ")
    .split("•")
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !/^(song|video|single|ep|album|playlist)$/i.test(s));

  for (const part of combinedParts) {
    if (!durationText && isValidDuration(part)) {
      durationText = part;
    } else if (/^\d[\d.,]*[KMB]?\s*(views|plays|likes)$/i.test(part)) {
      continue;
    } else if (!artist && part !== album) {
      artist = part;
    } else if (
      !album &&
      part !== artist &&
      !(artist && part.startsWith(artist) && /[,&]|\b(?:feat\.?|ft\.?)\b/i.test(part))
    ) {
      album = part;
    }
  }

  if (!durationText) {
    for (const col of asArray(rec.fixedColumns)) {
      const txt = readText(
        asRecord(asRecord(col)?.musicResponsiveListItemFixedColumnRenderer)?.text
      );
      if (isValidDuration(txt)) {
        durationText = txt;
        break;
      }
    }
  }

  const resolvedArtist = artist || fallbackArtist;
  const resolvedArtistBrowseId = artistBrowseId || fallbackArtistBrowseId;
  const resolvedAlbum = album || fallbackAlbum || undefined;
  const resolvedAlbumBrowseId = albumBrowseId || fallbackAlbumBrowseId || undefined;
  const thumbnailUrl = pickBestThumbnail(rec.thumbnail) || fallbackThumbnailUrl;

  const track: CollectionTrack = {
    videoId,
    title,
    artist: resolvedArtist,
    thumbnailUrl,
    durationMs: parseDurationMs(durationText),
    durationText,
    index: nextIndex,
  };
  if (resolvedAlbum) track.album = resolvedAlbum;
  if (resolvedArtistBrowseId) track.artistBrowseId = resolvedArtistBrowseId;
  if (resolvedAlbumBrowseId) track.albumBrowseId = resolvedAlbumBrowseId;
  return track;
}

function parseRelatedItem(node: unknown): CollectionRelatedItem | undefined {
  const rec = asRecord(node);
  if (!rec) return undefined;

  const twoRow = asRecord(rec.musicTwoRowItemRenderer);
  if (twoRow) {
    const browseId = extractBrowseId(twoRow);
    const kind = inferCollectionKind(browseId);
    const title = readText(twoRow.title);
    if (!browseId || !kind || !title) return undefined;
    return {
      browseId,
      kind,
      title,
      subtitle: readText(twoRow.subtitle),
      thumbnailUrl: pickBestThumbnail(twoRow.thumbnailRenderer ?? twoRow.thumbnail),
    };
  }

  const responsive = asRecord(rec.musicResponsiveListItemRenderer);
  if (responsive) {
    const browseId = extractBrowseId(responsive);
    const kind = inferCollectionKind(browseId);
    if (!browseId || !kind) return undefined;
    const flexCols = asArray(responsive.flexColumns);
    const title = readText(
      asRecord(asRecord(flexCols[0])?.musicResponsiveListItemFlexColumnRenderer)?.text
    );
    if (!title) return undefined;
    const subtitle = readText(
      asRecord(asRecord(flexCols[1])?.musicResponsiveListItemFlexColumnRenderer)?.text
    );
    return {
      browseId,
      kind,
      title,
      subtitle,
      thumbnailUrl: pickBestThumbnail(responsive.thumbnail),
    };
  }

  return undefined;
}

interface CollectState {
  tracks: CollectionTrack[];
  related: CollectionRelatedItem[];
  seenVideos: Set<string>;
  seenRelated: Set<string>;
  fallbackArtist: string;
  fallbackArtistBrowseId?: string;
  fallbackAlbum?: string;
  fallbackAlbumBrowseId?: string;
  fallbackThumbnailUrl: string;
}

function collectShelfItems(shelfContents: unknown, state: CollectState): void {
  for (const entry of asArray(shelfContents)) {
    const itemRec = asRecord(entry);
    if (!itemRec) continue;
    const responsive = asRecord(itemRec.musicResponsiveListItemRenderer);
    if (responsive) {
      const track = parseTrackFromItem(
        responsive,
        state.fallbackArtist,
        state.fallbackArtistBrowseId,
        state.fallbackAlbum,
        state.fallbackAlbumBrowseId,
        state.fallbackThumbnailUrl,
        state.tracks.length
      );
      if (track && !state.seenVideos.has(track.videoId)) {
        state.seenVideos.add(track.videoId);
        state.tracks.push(track);
      }
      continue;
    }
    const related = parseRelatedItem(itemRec);
    if (related) {
      const relKey = normalizeBrowseRequestId(related.browseId);
      if (!state.seenRelated.has(relKey)) {
        state.seenRelated.add(relKey);
        state.related.push(related);
      }
    }
  }
}

function walkBrowseTree(node: unknown, state: CollectState, depth = 0): void {
  if (depth > 14 || node === null || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) walkBrowseTree(item, state, depth + 1);
    return;
  }
  const rec = node as JsonRecord;

  const musicShelf = asRecord(rec.musicShelfRenderer);
  if (musicShelf) {
    collectShelfItems(musicShelf.contents, state);
    return;
  }

  const playlistShelf = asRecord(rec.musicPlaylistShelfRenderer);
  if (playlistShelf) {
    collectShelfItems(playlistShelf.contents, state);
    return;
  }

  const carousel = asRecord(rec.musicCarouselShelfRenderer);
  if (carousel) {
    for (const entry of asArray(carousel.contents)) {
      const related = parseRelatedItem(entry);
      if (related) {
        const relKey = normalizeBrowseRequestId(related.browseId);
        if (!state.seenRelated.has(relKey)) {
          state.seenRelated.add(relKey);
          state.related.push(related);
        }
      }
    }
    return;
  }

  for (const key of Object.keys(rec)) {
    if (key === "responseContext" || key === "trackingParams" || key === "header") continue;
    walkBrowseTree(rec[key], state, depth + 1);
  }
}

export function parseCollectionBrowse(browseId: string, data: unknown): CollectionDetail | null {
  const id = typeof browseId === "string" ? browseId.trim() : "";
  const kind = inferCollectionKind(id);
  if (!kind) return null;

  const root = asRecord(data);
  if (!root) return null;

  const header = findHeader(root);
  const title = header?.title ?? "";
  const subtitle = header?.subtitle ?? "";
  const secondSubtitle = header?.secondSubtitle ?? "";
  const thumbnailUrl = header?.thumbnailUrl ?? "";
  const combinedMeta = [subtitle, secondSubtitle].filter(Boolean).join(" • ");

  const yearMatch = YEAR_RE.exec(combinedMeta);
  const year = yearMatch ? yearMatch[1] : undefined;
  const countMatch = TRACK_COUNT_RE.exec(combinedMeta);
  const trackCountLabel = countMatch ? countMatch[1] : undefined;

  const state: CollectState = {
    tracks: [],
    related: [],
    seenVideos: new Set<string>(),
    seenRelated: new Set<string>(),
    fallbackArtist: kind === "artist" ? title : (header?.artistName ?? ""),
    fallbackArtistBrowseId: kind === "artist" ? id : header?.artistBrowseId,
    fallbackAlbum: kind === "album" ? title || undefined : undefined,
    fallbackAlbumBrowseId: kind === "album" ? id : undefined,
    fallbackThumbnailUrl: thumbnailUrl,
  };

  walkBrowseTree(root, state);

  if (!title && state.tracks.length === 0 && state.related.length === 0) {
    return null;
  }

  const detail: CollectionDetail = {
    browseId: id,
    kind,
    title,
    subtitle,
    thumbnailUrl,
    tracks: state.tracks,
    related: state.related,
  };
  if (header?.description) detail.description = header.description;
  if (year) detail.year = year;
  if (trackCountLabel) detail.trackCountLabel = trackCountLabel;
  if (state.fallbackArtistBrowseId) detail.artistBrowseId = state.fallbackArtistBrowseId;

  return detail;
}

export async function fetchCollectionDetail(browseId: string): Promise<CollectionDetail | null> {
  const id = typeof browseId === "string" ? browseId.trim() : "";
  if (!inferCollectionKind(id)) return null;

  const requestBrowseId = normalizeBrowseRequestId(id);
  const controller = typeof AbortController !== "undefined" ? new AbortController() : undefined;
  let timerId: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timerId = setTimeout(() => {
      try {
        controller?.abort();
      } catch {
        // Ignore abort errors on runtimes with partial AbortController support.
      }
      reject(new Error(`browse timeout after ${BROWSE_TIMEOUT_MS}ms`));
    }, BROWSE_TIMEOUT_MS);
  });

  try {
    const requestPromise = (async (): Promise<CollectionDetail | null> => {
      const response = await fetch(`${YTM_ORIGIN}/youtubei/v1/browse`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          context: { client: WEB_REMIX_CLIENT },
          browseId: requestBrowseId,
        }),
        ...(controller ? { signal: controller.signal } : {}),
      });
      if (!response || !response.ok) return null;
      const json: unknown = await response.json();
      return parseCollectionBrowse(id, json);
    })().catch(() => null);

    return await Promise.race([requestPromise, timeoutPromise]);
  } catch {
    return null;
  } finally {
    if (timerId !== undefined) clearTimeout(timerId);
  }
}

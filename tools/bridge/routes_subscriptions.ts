/**
 * Subscriptions, feed & channel-group HTTP route handlers (`/subscriptions/*`)
 * for Preet's localhost dev media bridge.
 *
 * Handles the authenticated InnerTube `FEsubscriptions` feed with a strict
 * anonymous fallback to YouTube Atom RSS feeds, local subscribe/unsubscribe
 * state with optional remote sync, custom channel groups, per-tab channel
 * browsing, seen/unread tracking, and OPML/JSON/NewPipe subscription
 * export/import.
 *
 * Security invariants:
 * - Channel, group and video IDs are strictly validated; control characters
 *   and path traversal segments are rejected.
 * - RSS URLs are always constructed from a fixed `https://www.youtube.com`
 *   origin + validated channel ID (never caller-supplied URLs; SSRF-proof),
 *   redirects are rejected, responses are size-capped, and XML with DTD or
 *   entity declarations (XXE) is rejected.
 * - Upstream error bodies, cookies, bearer tokens and stack traces are never
 *   echoed on the wire.
 */

import { randomBytes } from "node:crypto";

import { authSession, proxyInnertubeRequest } from "./innertube_resolver";

const CHANNEL_ID_RE = /^[A-Za-z0-9_-]{4,64}$/;
const GROUP_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{4,64}$/;
const PLAYLIST_ID_RE = /^[A-Za-z0-9_-]{4,64}$/;
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const XML_UNSAFE_CONTROL_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;
const MAX_TITLE_LEN = 200;
const MAX_DESCRIPTION_LEN = 1000;
const MAX_URL_LEN = 2048;
const MAX_CONTINUATION_LEN = 512;
const DEFAULT_MAX_BODY_BYTES = 512 * 1024;
const DEFAULT_MAX_RSS_CHANNELS = 25;
const DEFAULT_RSS_TIMEOUT_MS = 8_000;
const MAX_RSS_BYTES = 2 * 1024 * 1024;
const MAX_SEEN_IDS = 5000;
const MAX_FEED_ITEMS_LIMIT = 200;
const DEFAULT_FEED_ITEMS = 100;
const MAX_IMPORT_ENTRIES = 5000;
const MAX_GROUP_CHANNELS = 500;
const MAX_SEEN_REQUEST_IDS = 1000;
const RSS_FEED_ORIGIN = "https://www.youtube.com";
const RSS_FEED_PATH = "/feeds/videos.xml";
const WATCH_ORIGIN = "https://www.youtube.com";
const THUMBNAIL_ORIGIN = "https://i.ytimg.com";
const YOUTUBE_HOSTS = new Set(["www.youtube.com", "youtube.com", "m.youtube.com", "music.youtube.com"]);

const CHANNEL_TABS = ["videos", "shorts", "live", "playlists", "community"] as const;
type ChannelTab = (typeof CHANNEL_TABS)[number];

const CHANNEL_TAB_PARAMS: Record<ChannelTab, string> = {
  videos: "EgZ2aWRlb3PyBgQKAjoA",
  shorts: "EgZzaG9ydHPyBgUKA5oBAA==",
  live: "EgdzdHJlYW1z8gYECgJ6AA==",
  playlists: "EglwbGF5bGlzdHPyBgQKAkIA",
  community: "Eg9jb21tdW5pdHlUYWJz",
};

export interface SubscriptionRouteHelpers {
  json: (req: Request, status: number, body: unknown) => Response;
  readJson: (
    req: Request,
    maxBytes?: number,
  ) => Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; error: string }>;
  maxBodyBytes?: number;
}

export interface SubscriptionsRouterOptions {
  /** Injectable InnerTube proxy (defaults to the bridge's proxyInnertubeRequest). */
  proxyInnertube?: typeof proxyInnertubeRequest;
  /** Injectable auth probe (defaults to the bridge auth session mode). */
  isAuthenticated?: () => boolean;
  /** Injectable fetch implementation used for Atom RSS requests. */
  fetchImpl?: typeof fetch;
  /** Injectable clock in milliseconds. */
  nowMs?: () => number;
  /** Max JSON/import request body size in bytes (default 512 KiB). */
  maxBodyBytes?: number;
  /** Max number of RSS channels fetched per anonymous feed request (default 25). */
  maxRssChannels?: number;
  /** Per-channel RSS fetch timeout in milliseconds (default 8000). */
  rssTimeoutMs?: number;
}

export interface SubscriptionsRouter {
  handleSubscriptionsRoute(
    req: Request,
    path: string,
    helpers: SubscriptionRouteHelpers,
  ): Promise<Response | null>;
  getState(): SubscriptionsStateSnapshot;
}

export interface SubscribedChannel {
  channelId: string;
  title?: string;
  url?: string;
  addedAtMs: number;
}

export interface ChannelGroup {
  id: string;
  name: string;
  icon?: string;
  channelIds: string[];
  notifyEnabled: boolean;
  sortOrder: number;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface SubscriptionFeedItem {
  videoId: string;
  title: string;
  kind: "video" | "short";
  url: string;
  channelId?: string;
  channelTitle?: string;
  publishedText?: string;
  publishedAtMs?: number;
  thumbnailUrl?: string;
  durationText?: string;
  viewCountText?: string;
  isLive?: boolean;
  seen: boolean;
}

export interface ChannelHeader {
  channelId: string;
  title?: string;
  description?: string;
  avatarUrl?: string;
  subscriberCountText?: string;
  handle?: string;
}

export interface ChannelTabItem {
  kind: "video" | "short" | "playlist" | "post";
  videoId?: string;
  playlistId?: string;
  postId?: string;
  title?: string;
  text?: string;
  url?: string;
  channelId?: string;
  channelTitle?: string;
  thumbnailUrl?: string;
  durationText?: string;
  viewCountText?: string;
  publishedText?: string;
}

export interface SubscriptionsStateSnapshot {
  channels: SubscribedChannel[];
  groups: ChannelGroup[];
  seenVideoIds: string[];
  seenCount: number;
}

interface RawFeedItem {
  videoId: string;
  title: string;
  kind: "video" | "short";
  url: string;
  channelId?: string;
  channelTitle?: string;
  publishedText?: string;
  publishedAtMs?: number;
  thumbnailUrl?: string;
  durationText?: string;
  viewCountText?: string;
  isLive?: boolean;
}

interface ParsedImportEntry {
  channelId: string;
  title?: string;
}

interface ParsedImportResult {
  entries: ParsedImportEntry[];
  skipped: number;
}

function normalizeInt(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  const floored = Math.floor(value);
  if (floored < min) return min;
  if (floored > max) return max;
  return floored;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function isValidChannelId(value: unknown): value is string {
  return typeof value === "string" && CHANNEL_ID_RE.test(value) && !CONTROL_CHAR_RE.test(value);
}

function isValidGroupId(value: unknown): value is string {
  return typeof value === "string" && GROUP_ID_RE.test(value) && !CONTROL_CHAR_RE.test(value);
}

function isValidVideoId(value: unknown): value is string {
  return typeof value === "string" && VIDEO_ID_RE.test(value) && !CONTROL_CHAR_RE.test(value);
}

function cleanText(value: unknown, maxLen = MAX_TITLE_LEN): string | undefined {
  if (typeof value !== "string") return undefined;
  const cleaned = value.replace(/[\x00-\x1f\x7f]+/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) return undefined;
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

function isSafeHttpsUrl(raw: unknown): raw is string {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_URL_LEN) return false;
  if (CONTROL_CHAR_RE.test(raw)) return false;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  if (parsed.username || parsed.password) return false;
  return true;
}

function isValidYouTubeChannelUrl(raw: unknown): raw is string {
  if (!isSafeHttpsUrl(raw)) return false;
  const parsed = new URL(raw);
  if (!YOUTUBE_HOSTS.has(parsed.hostname.toLowerCase())) return false;
  if (!parsed.pathname.startsWith("/") || parsed.pathname.startsWith("//")) return false;
  return true;
}

function watchUrl(videoId: string): string {
  return `${WATCH_ORIGIN}/watch?v=${videoId}`;
}

function thumbnailUrlFor(videoId: string): string {
  return `${THUMBNAIL_ORIGIN}/vi/${videoId}/hqdefault.jpg`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function textOf(value: unknown, depth = 0): string | undefined {
  if (typeof value === "string") return value.trim() || undefined;
  if (depth > 8 || !value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const obj = value as Record<string, unknown>;
  if (typeof obj.simpleText === "string") return obj.simpleText.trim() || undefined;
  if (typeof obj.content === "string") return obj.content.trim() || undefined;
  if (Array.isArray(obj.runs)) {
    let out = "";
    for (const run of obj.runs) {
      if (run && typeof run === "object" && typeof (run as Record<string, unknown>).text === "string") {
        out += (run as Record<string, unknown>).text as string;
      }
    }
    const trimmed = out.trim();
    if (trimmed) return trimmed;
  }
  if (obj.dynamicTextViewModel) return textOf(obj.dynamicTextViewModel, depth + 1);
  if (obj.text) return textOf(obj.text, depth + 1);
  if (obj.headline) return textOf(obj.headline, depth + 1);
  return undefined;
}

type ObjectVisitor = (obj: Record<string, unknown>) => readonly string[] | void | undefined;

function traverseJson(root: unknown, visit: ObjectVisitor, maxNodes = 40000): void {
  const stack: unknown[] = [root];
  const seen = new WeakSet<object>();
  let visited = 0;
  while (stack.length > 0 && visited < maxNodes) {
    const current = stack.pop();
    if (!current || typeof current !== "object") continue;
    if (Array.isArray(current)) {
      for (let i = current.length - 1; i >= 0; i--) stack.push(current[i]);
      continue;
    }
    if (seen.has(current)) continue;
    seen.add(current);
    visited++;
    const obj = current as Record<string, unknown>;
    const skipKeys = visit(obj);
    const skip = skipKeys && skipKeys.length > 0 ? new Set(skipKeys) : null;
    for (const [key, val] of Object.entries(obj)) {
      if (skip && skip.has(key)) continue;
      if (val && typeof val === "object") stack.push(val);
    }
  }
}

function findFirstObjectWithKey(root: unknown, key: string): Record<string, unknown> | undefined {
  let found: Record<string, unknown> | undefined;
  traverseJson(
    root,
    (obj) => {
      if (found) return;
      const val = obj[key];
      if (isRecord(val)) found = val;
    },
    15000,
  );
  return found;
}

function findFirstKeyText(root: unknown, keys: readonly string[]): string | undefined {
  let found: string | undefined;
  traverseJson(
    root,
    (obj) => {
      if (found) return;
      for (const key of keys) {
        if (key in obj) {
          const text = textOf(obj[key]);
          if (text) {
            found = text;
            return;
          }
        }
      }
    },
    15000,
  );
  return found;
}

function extractContinuationToken(root: unknown): string | undefined {
  let token: string | undefined;
  traverseJson(
    root,
    (obj) => {
      if (token) return;
      const cc = obj.continuationCommand;
      if (isRecord(cc)) {
        const raw = cc.token;
        if (
          typeof raw === "string" &&
          raw.length > 0 &&
          raw.length <= MAX_CONTINUATION_LEN &&
          !CONTROL_CHAR_RE.test(raw)
        ) {
          token = raw;
          return;
        }
      }
      const ncd = obj.nextContinuationData;
      if (isRecord(ncd)) {
        const raw = ncd.continuation;
        if (
          typeof raw === "string" &&
          raw.length > 0 &&
          raw.length <= MAX_CONTINUATION_LEN &&
          !CONTROL_CHAR_RE.test(raw)
        ) {
          token = raw;
        }
      }
    },
    40000,
  );
  return token;
}

function thumbnailUrlFromObject(obj: Record<string, unknown>): string | undefined {
  const thumb = obj.thumbnail;
  if (!isRecord(thumb)) return undefined;
  const list = thumb.thumbnails;
  if (!Array.isArray(list)) return undefined;
  for (let i = list.length - 1; i >= 0; i--) {
    const entry = list[i];
    if (!isRecord(entry)) continue;
    const raw = entry.url;
    if (isSafeHttpsUrl(raw)) return raw;
  }
  return undefined;
}

function findThumbnailUrl(root: unknown): string | undefined {
  if (!isRecord(root)) return undefined;
  const direct = thumbnailUrlFromObject(root);
  if (direct) return direct;
  let found: string | undefined;
  traverseJson(
    root,
    (obj) => {
      if (found) return;
      const url = thumbnailUrlFromObject(obj);
      if (url) found = url;
    },
    3000,
  );
  return found;
}

function findChannelIdInRenderer(root: unknown): string | undefined {
  let found: string | undefined;
  traverseJson(
    root,
    (obj) => {
      if (found) return;
      if (typeof obj.channelId === "string" && isValidChannelId(obj.channelId)) {
        found = obj.channelId;
        return;
      }
      const be = obj.browseEndpoint;
      if (isRecord(be)) {
        const browseId = be.browseId;
        if (typeof browseId === "string" && browseId.startsWith("UC") && isValidChannelId(browseId)) {
          found = browseId;
        }
      }
    },
    3000,
  );
  return found;
}

function extractBylineTitle(renderer: Record<string, unknown>): string | undefined {
  for (const key of ["shortBylineText", "longBylineText", "ownerText"]) {
    const text = textOf(renderer[key]);
    if (text) return text;
  }
  const owner = renderer.videoOwnerRenderer;
  if (isRecord(owner)) {
    const text = textOf(owner.title);
    if (text) return text;
  }
  return undefined;
}

function findRendererText(root: unknown, rendererKey: string, field: string): string | undefined {
  let found: string | undefined;
  traverseJson(
    root,
    (obj) => {
      if (found) return;
      const renderer = obj[rendererKey];
      if (isRecord(renderer)) {
        const text = textOf(renderer[field]);
        if (text) found = text;
      }
    },
    3000,
  );
  return found;
}

function detectLive(renderer: Record<string, unknown>): boolean {
  let live = false;
  traverseJson(
    renderer,
    (obj) => {
      if (live) return;
      const overlay = obj.thumbnailOverlayTimeStatusRenderer;
      if (isRecord(overlay) && overlay.style === "LIVE") live = true;
    },
    1500,
  );
  return live;
}

function hasReelEndpoint(renderer: Record<string, unknown>): boolean {
  let found = false;
  traverseJson(
    renderer,
    (obj) => {
      if (found) return;
      if (obj.reelWatchEndpoint) found = true;
    },
    1500,
  );
  return found;
}

function extractFlexColumns(renderer: Record<string, unknown>): string[] {
  const columns: string[] = [];
  const flex = renderer.flexColumns;
  if (!Array.isArray(flex)) return columns;
  for (const column of flex) {
    if (!isRecord(column)) continue;
    const inner = column.musicResponsiveListItemFlexColumnRenderer;
    if (!isRecord(inner)) continue;
    const text = textOf(inner.text);
    if (text) columns.push(text);
  }
  return columns;
}

interface BuildVideoOptions {
  rendererKind: string;
  kindHint?: "video" | "short";
  fallbackChannelId?: string;
  fallbackChannelTitle?: string;
}

function buildVideoItem(renderer: Record<string, unknown>, options: BuildVideoOptions): RawFeedItem | null {
  let videoIdRaw: unknown = renderer.videoId;
  if (typeof videoIdRaw !== "string") {
    const playlistItemData = renderer.playlistItemData;
    if (isRecord(playlistItemData)) videoIdRaw = playlistItemData.videoId;
  }
  if (!isValidVideoId(videoIdRaw)) return null;
  const videoId = videoIdRaw;

  const flex = extractFlexColumns(renderer);
  const rawTitle = textOf(renderer.title) ?? textOf(renderer.headline) ?? flex[0];
  const title = cleanText(rawTitle, 300) ?? "";

  const kind: "video" | "short" =
    options.kindHint ?? (options.rendererKind === "reelItemRenderer" || hasReelEndpoint(renderer) ? "short" : "video");

  const channelId = findChannelIdInRenderer(renderer) ?? options.fallbackChannelId;
  const rawChannelTitle = extractBylineTitle(renderer) ?? options.fallbackChannelTitle;
  const channelTitle = cleanText(rawChannelTitle, MAX_TITLE_LEN);
  const publishedText = cleanText(
    textOf(renderer.publishedTimeText) ?? textOf(renderer.publishedText),
    120,
  );
  const durationText = cleanText(
    textOf(renderer.lengthText) ?? findRendererText(renderer, "thumbnailOverlayTimeStatusRenderer", "text"),
    40,
  );
  const viewCountText = cleanText(
    textOf(renderer.viewCountText) ?? textOf(renderer.shortViewCountText) ?? textOf(renderer.videoInfo),
    80,
  );
  const thumbnailUrl = findThumbnailUrl(renderer);

  const item: RawFeedItem = {
    videoId,
    title,
    kind,
    url: watchUrl(videoId),
  };
  if (channelId) item.channelId = channelId;
  if (channelTitle) item.channelTitle = channelTitle;
  if (publishedText) item.publishedText = publishedText;
  if (durationText) item.durationText = durationText;
  if (viewCountText) item.viewCountText = viewCountText;
  if (thumbnailUrl) item.thumbnailUrl = thumbnailUrl;
  if (detectLive(renderer)) item.isLive = true;
  return item;
}

function parseInnertubeFeed(root: unknown): { items: RawFeedItem[]; continuation?: string } {
  const items: RawFeedItem[] = [];
  const seenIds = new Set<string>();
  const rendererKeys = [
    "videoRenderer",
    "gridVideoRenderer",
    "compactVideoRenderer",
    "reelItemRenderer",
    "musicResponsiveListItemRenderer",
  ] as const;

  traverseJson(root, (obj) => {
    const skip: string[] = [];
    for (const key of rendererKeys) {
      const renderer = obj[key];
      if (!isRecord(renderer)) continue;
      skip.push(key);
      const item = buildVideoItem(renderer, {
        rendererKind: key,
        ...(key === "reelItemRenderer" ? { kindHint: "short" as const } : {}),
      });
      if (item && !seenIds.has(item.videoId)) {
        seenIds.add(item.videoId);
        items.push(item);
      }
    }
    return skip.length > 0 ? skip : undefined;
  });

  const continuation = extractContinuationToken(root);
  return continuation ? { items, continuation } : { items };
}

function extractChannelHeader(root: unknown, channelId: string): ChannelHeader {
  const metadata = findFirstObjectWithKey(root, "channelMetadataRenderer");
  const c4 = findFirstObjectWithKey(root, "c4TabbedHeaderRenderer");
  const pageHeader =
    findFirstObjectWithKey(root, "pageHeaderViewModel") ?? findFirstObjectWithKey(root, "pageHeaderRenderer");

  let title = cleanText(metadata?.title, MAX_TITLE_LEN) ?? textOf(c4?.title) ?? textOf(pageHeader?.title);
  if (!title && pageHeader) {
    const metadataRows = isRecord(pageHeader.metadata) ? pageHeader.metadata.metadataRows : undefined;
    if (Array.isArray(metadataRows)) {
      for (const row of metadataRows) {
        if (!isRecord(row) || !Array.isArray(row.metadataParts)) continue;
        for (const part of row.metadataParts) {
          if (!isRecord(part)) continue;
          const text = textOf(part.text);
          if (text && !text.startsWith("@") && !/subscriber/i.test(text)) {
            title = cleanText(text, MAX_TITLE_LEN);
            break;
          }
        }
        if (title) break;
      }
    }
  }
  const cleanedTitle = cleanText(title, MAX_TITLE_LEN);
  const description = cleanText(
    metadata?.description ?? pageHeader?.description ?? c4?.description,
    MAX_DESCRIPTION_LEN,
  );
  const avatarUrl =
    (metadata ? thumbnailUrlFromObject({ thumbnail: metadata.avatar }) : undefined) ??
    (c4 ? thumbnailUrlFromObject({ thumbnail: c4.avatar }) : undefined) ??
    (pageHeader ? thumbnailUrlFromObject({ thumbnail: pageHeader.avatar }) : undefined);
  const subscriberCountText = cleanText(
    textOf(c4?.subscriberCountText) ??
      textOf(pageHeader?.subscriberCountText) ??
      findFirstKeyText(root, ["subscriberCountText", "videoCountText"]),
    80,
  );

  let handle: string | undefined;
  const vanity = metadata?.vanityChannelUrl;
  if (typeof vanity === "string") {
    const match = /\/@([A-Za-z0-9_.-]{1,64})/.exec(vanity);
    if (match) handle = `@${match[1]}`;
  }
  if (!handle) {
    const rawHandle = findFirstKeyText(root, ["channelHandleText"]);
    if (rawHandle) {
      const normalized = rawHandle.trim().replace(/^\/?@?/, "");
      if (normalized) handle = `@${normalized}`;
    }
  }

  const header: ChannelHeader = { channelId };
  if (cleanedTitle) header.title = cleanedTitle;
  if (description) header.description = description;
  if (avatarUrl) header.avatarUrl = avatarUrl;
  if (subscriberCountText) header.subscriberCountText = subscriberCountText;
  if (handle) header.handle = handle;
  return header;
}

function extractShortsLockup(
  obj: Record<string, unknown>,
  fallbackChannelId: string,
  fallbackChannelTitle?: string,
): ChannelTabItem | null {
  let videoId: string | undefined;
  const entityId = obj.entityId;
  if (typeof entityId === "string") {
    const match = /shorts-shelf-item-([A-Za-z0-9_-]{4,64})$/.exec(entityId);
    if (match && isValidVideoId(match[1])) videoId = match[1];
  }
  if (!videoId) {
    let found: string | undefined;
    traverseJson(
      obj,
      (inner) => {
        if (found) return;
        const reel = inner.reelWatchEndpoint;
        if (isRecord(reel) && isValidVideoId(reel.videoId)) found = reel.videoId;
      },
      800,
    );
    videoId = found;
  }
  if (!videoId || !isValidVideoId(videoId)) return null;

  const overlay = isRecord(obj.overlayMetadata) ? obj.overlayMetadata : undefined;
  const title = cleanText(overlay ? textOf(overlay.primaryText) : undefined, 300) ?? "";
  const viewCountText = cleanText(overlay ? textOf(overlay.secondaryText) : undefined, 80);

  const item: ChannelTabItem = {
    kind: "short",
    videoId,
    title,
    url: watchUrl(videoId),
    channelId: fallbackChannelId,
  };
  if (fallbackChannelTitle) item.channelTitle = fallbackChannelTitle;
  if (viewCountText) item.viewCountText = viewCountText;
  return item;
}

function extractPlaylistItem(renderer: Record<string, unknown>): ChannelTabItem | null {
  let playlistIdRaw: unknown = renderer.playlistId;
  if (typeof playlistIdRaw !== "string") {
    let found: string | undefined;
    traverseJson(
      renderer,
      (obj) => {
        if (found) return;
        const be = obj.browseEndpoint;
        if (isRecord(be) && typeof be.browseId === "string" && be.browseId.startsWith("VL")) {
          const candidate = be.browseId.slice(2);
          if (PLAYLIST_ID_RE.test(candidate)) found = candidate;
        }
      },
      800,
    );
    playlistIdRaw = found;
  }
  if (typeof playlistIdRaw !== "string" || !PLAYLIST_ID_RE.test(playlistIdRaw)) return null;
  const playlistId = playlistIdRaw;
  const title = cleanText(textOf(renderer.title), 300) ?? "";
  const thumbnailUrl = findThumbnailUrl(renderer);
  const videoCountText = cleanText(
    textOf(renderer.videoCountText) ?? textOf(renderer.videoCount) ?? textOf(renderer.itemCountText),
    80,
  );
  const item: ChannelTabItem = {
    kind: "playlist",
    playlistId,
    title,
    url: `${WATCH_ORIGIN}/playlist?list=${playlistId}`,
  };
  if (thumbnailUrl) item.thumbnailUrl = thumbnailUrl;
  if (videoCountText) item.videoCountText = videoCountText;
  return item;
}

function extractPostItem(renderer: Record<string, unknown>): ChannelTabItem | null {
  const postId = renderer.postId;
  if (typeof postId !== "string" || !PLAYLIST_ID_RE.test(postId)) return null;
  const text = cleanText(textOf(renderer.contentText), 2000) ?? "";
  const publishedText = cleanText(textOf(renderer.publishedTimeText), 120);
  const item: ChannelTabItem = {
    kind: "post",
    postId,
    text,
    url: `${WATCH_ORIGIN}/post/${postId}`,
  };
  if (publishedText) item.publishedText = publishedText;
  return item;
}

function parseChannelTabResponse(
  root: unknown,
  channelId: string,
  tab: ChannelTab,
): { header: ChannelHeader; items: ChannelTabItem[]; continuation?: string } {
  const header = extractChannelHeader(root, channelId);
  const items: ChannelTabItem[] = [];
  const seenKeys = new Set<string>();

  const pushItem = (item: ChannelTabItem | null): void => {
    if (!item) return;
    const key =
      item.kind === "playlist"
        ? `playlist:${item.playlistId}`
        : item.kind === "post"
          ? `post:${item.postId}`
          : `video:${item.videoId}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    items.push(item);
  };

  const videoKeys = [
    "videoRenderer",
    "gridVideoRenderer",
    "compactVideoRenderer",
    "reelItemRenderer",
    "musicResponsiveListItemRenderer",
  ] as const;

  traverseJson(root, (obj) => {
    const skip: string[] = [];
    for (const key of videoKeys) {
      const renderer = obj[key];
      if (!isRecord(renderer)) continue;
      skip.push(key);
      const raw = buildVideoItem(renderer, {
        rendererKind: key,
        ...(tab === "shorts" || key === "reelItemRenderer" ? { kindHint: "short" as const } : {}),
        fallbackChannelId: channelId,
        ...(header.title ? { fallbackChannelTitle: header.title } : {}),
      });
      if (!raw) continue;
      const item: ChannelTabItem = {
        kind: raw.kind,
        videoId: raw.videoId,
        title: raw.title,
        url: raw.url,
      };
      if (raw.channelId) item.channelId = raw.channelId;
      if (raw.channelTitle) item.channelTitle = raw.channelTitle;
      if (raw.thumbnailUrl) item.thumbnailUrl = raw.thumbnailUrl;
      if (raw.durationText) item.durationText = raw.durationText;
      if (raw.viewCountText) item.viewCountText = raw.viewCountText;
      if (raw.publishedText) item.publishedText = raw.publishedText;
      pushItem(item);
    }
    if (isRecord(obj.shortsLockupViewModel)) {
      skip.push("shortsLockupViewModel");
      pushItem(extractShortsLockup(obj.shortsLockupViewModel, channelId, header.title));
    }
    for (const key of ["playlistRenderer", "gridPlaylistRenderer"] as const) {
      const renderer = obj[key];
      if (!isRecord(renderer)) continue;
      skip.push(key);
      pushItem(extractPlaylistItem(renderer));
    }
    if (isRecord(obj.backstagePostRenderer)) {
      skip.push("backstagePostRenderer");
      pushItem(extractPostItem(obj.backstagePostRenderer));
    }
    return skip.length > 0 ? skip : undefined;
  });

  const continuation = extractContinuationToken(root);
  return continuation ? { header, items, continuation } : { header, items };
}

function validateXmlSafety(xml: string): { ok: true } | { ok: false; error: string } {
  if (typeof xml !== "string" || xml.length === 0) return { ok: false, error: "empty xml" };
  if (XML_UNSAFE_CONTROL_RE.test(xml)) return { ok: false, error: "unsafe xml control characters" };
  if (
    /<!DOCTYPE/i.test(xml) ||
    /<!ENTITY/i.test(xml) ||
    /<!ELEMENT/i.test(xml) ||
    /<!ATTLIST/i.test(xml)
  ) {
    return { ok: false, error: "unsafe xml declaration" };
  }
  return { ok: true };
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

function safeCodePoint(codePoint: number): string {
  if (!Number.isSafeInteger(codePoint) || codePoint <= 0 || codePoint > 0x10ffff) return "";
  if (codePoint < 0x20 && codePoint !== 0x09 && codePoint !== 0x0a && codePoint !== 0x0d) return "";
  if (codePoint === 0x7f) return "";
  try {
    return String.fromCodePoint(codePoint);
  } catch {
    return "";
  }
}

function decodeXmlEntities(input: string): string {
  return input.replace(
    /&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-zA-Z][a-zA-Z0-9]{1,10});/g,
    (whole, entity: string) => {
      if (entity.startsWith("#x") || entity.startsWith("#X")) {
        return safeCodePoint(Number.parseInt(entity.slice(2), 16));
      }
      if (entity.startsWith("#")) {
        return safeCodePoint(Number.parseInt(entity.slice(1), 10));
      }
      const named = NAMED_ENTITIES[entity.toLowerCase()];
      return named !== undefined ? named : whole;
    },
  );
}

function xmlTagRaw(body: string, tag: string): string | undefined {
  const escaped = escapeRegExp(tag);
  const re = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, "i");
  const match = re.exec(body);
  return match ? match[1] : undefined;
}

function xmlValue(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const cdata = /^<!\[CDATA\[([\s\S]*?)\]\]>$/.exec(trimmed);
  if (cdata) return cleanText(cdata[1], 500);
  const withoutTags = trimmed.replace(/<[^>]*>/g, " ");
  return cleanText(decodeXmlEntities(withoutTags), 500);
}

function xmlTagText(body: string, tag: string): string | undefined {
  const raw = xmlTagRaw(body, tag);
  if (raw === undefined) return undefined;
  return xmlValue(raw);
}

function parseAtomFeed(
  xml: string,
  requestedChannelId: string,
): { ok: true; items: RawFeedItem[] } | { ok: false } {
  if (!/<\s*feed\b/i.test(xml)) return { ok: false };
  const items: RawFeedItem[] = [];
  const seenIds = new Set<string>();
  const entryRe = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi;
  let match: RegExpExecArray | null;
  while ((match = entryRe.exec(xml)) !== null) {
    const body = match[1] ?? "";
    const videoId = xmlTagText(body, "yt:videoId");
    if (!isValidVideoId(videoId) || seenIds.has(videoId)) continue;
    seenIds.add(videoId);

    const rawChannelId = xmlTagText(body, "yt:channelId");
    const channelId = isValidChannelId(rawChannelId) ? rawChannelId : requestedChannelId;

    const title = xmlTagText(body, "title") ?? "";
    let channelTitle: string | undefined;
    const authorRaw = xmlTagRaw(body, "author");
    if (authorRaw) {
      const nameRaw = xmlTagRaw(authorRaw, "name");
      if (nameRaw !== undefined) channelTitle = xmlValue(nameRaw);
    }

    const publishedRaw = xmlTagText(body, "published") ?? xmlTagText(body, "updated");
    let publishedAtMs: number | undefined;
    if (publishedRaw) {
      const parsed = Date.parse(publishedRaw);
      if (Number.isFinite(parsed) && parsed > 0) publishedAtMs = parsed;
    }

    const item: RawFeedItem = {
      videoId,
      title: cleanText(title, 300) ?? "",
      kind: "video",
      url: watchUrl(videoId),
      channelId,
      thumbnailUrl: thumbnailUrlFor(videoId),
    };
    if (channelTitle) item.channelTitle = channelTitle;
    if (publishedAtMs !== undefined) item.publishedAtMs = publishedAtMs;
    if (publishedRaw) {
      const cleanedPublished = cleanText(publishedRaw, 80);
      if (cleanedPublished) item.publishedText = cleanedPublished;
    }
    items.push(item);
  }
  return { ok: true, items };
}

function xmlEscape(value: string): string {
  const cleaned = cleanText(value, 500) ?? "";
  return cleaned
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function buildOpml(channels: SubscribedChannel[], groups: ChannelGroup[], exportedAtMs: number): string {
  const channelTitle = (channelId: string): string => {
    const found = channels.find((c) => c.channelId === channelId);
    return found?.title ?? channelId;
  };
  const lines: string[] = [];
  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  lines.push('<opml version="2.0">');
  lines.push("  <head>");
  lines.push("    <title>Preet Subscriptions</title>");
  lines.push(`    <dateCreated>${xmlEscape(new Date(exportedAtMs).toISOString())}</dateCreated>`);
  lines.push("  </head>");
  lines.push("  <body>");
  lines.push('    <outline text="YouTube" title="YouTube">');
  for (const channel of channels) {
    const title = xmlEscape(channel.title ?? channel.channelId);
    const feedUrl = `${RSS_FEED_ORIGIN}${RSS_FEED_PATH}?channel_id=${encodeURIComponent(channel.channelId)}`;
    const htmlUrl = `${WATCH_ORIGIN}/channel/${channel.channelId}`;
    lines.push(
      `      <outline type="rss" text="${title}" title="${title}" xmlUrl="${xmlEscape(feedUrl)}" htmlUrl="${xmlEscape(htmlUrl)}" />`,
    );
  }
  lines.push("    </outline>");
  for (const group of groups) {
    const groupName = xmlEscape(group.name);
    lines.push(`    <outline text="${groupName}" title="${groupName}">`);
    for (const channelId of group.channelIds) {
      const title = xmlEscape(channelTitle(channelId));
      const feedUrl = `${RSS_FEED_ORIGIN}${RSS_FEED_PATH}?channel_id=${encodeURIComponent(channelId)}`;
      const htmlUrl = `${WATCH_ORIGIN}/channel/${channelId}`;
      lines.push(
        `      <outline type="rss" text="${title}" title="${title}" xmlUrl="${xmlEscape(feedUrl)}" htmlUrl="${xmlEscape(htmlUrl)}" />`,
      );
    }
    lines.push("    </outline>");
  }
  lines.push("  </body>");
  lines.push("</opml>");
  return lines.join("\n") + "\n";
}

function parseXmlAttributes(raw: string): Map<string, string> {
  const map = new Map<string, string>();
  const re = /([A-Za-z_:][A-Za-z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(raw)) !== null) {
    const key = match[1].toLowerCase();
    const value = match[2] !== undefined ? match[2] : (match[3] ?? "");
    map.set(key, value);
  }
  return map;
}

function extractChannelIdFromUrl(rawUrl: string): string | null {
  const decodedUrl = decodeXmlEntities(rawUrl);
  const queryMatch = /[?&]channel_id=([^&#\s"']+)/i.exec(decodedUrl);
  if (queryMatch) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(queryMatch[1]);
    } catch {
      return null;
    }
    return isValidChannelId(decoded) ? decoded : null;
  }
  const pathMatch = /\/channel\/([A-Za-z0-9_-]{4,64})(?:[/?#]|$)/i.exec(decodedUrl);
  if (pathMatch && isValidChannelId(pathMatch[1])) return pathMatch[1];
  return null;
}

function parseOpmlImport(
  xml: string,
): { ok: true; result: ParsedImportResult } | { ok: false; error: string } {
  const safety = validateXmlSafety(xml);
  if (!safety.ok) return { ok: false, error: safety.error };
  if (!/<\s*opml\b/i.test(xml)) return { ok: false, error: "invalid opml" };
  const entries: ParsedImportEntry[] = [];
  let skipped = 0;
  const outlineRe = /<\s*outline\b([^>]*)>/gi;
  let match: RegExpExecArray | null;
  while ((match = outlineRe.exec(xml)) !== null) {
    if (entries.length > MAX_IMPORT_ENTRIES) return { ok: false, error: "too many subscriptions" };
    const attrs = parseXmlAttributes(match[1] ?? "");
    const rawUrl = attrs.get("xmlurl") ?? attrs.get("url");
    if (rawUrl === undefined || rawUrl.trim() === "") continue;
    const channelId = extractChannelIdFromUrl(rawUrl);
    if (!channelId) {
      skipped++;
      continue;
    }
    const rawTitle = attrs.get("title") ?? attrs.get("text") ?? "";
    const title = cleanText(decodeXmlEntities(rawTitle), MAX_TITLE_LEN);
    const entry: ParsedImportEntry = { channelId };
    if (title) entry.title = title;
    entries.push(entry);
  }
  return { ok: true, result: { entries, skipped } };
}

function hasDangerousKeys(value: unknown, depth = 0, seen = new Set<object>()): boolean {
  if (depth > 32) return true;
  if (!value || typeof value !== "object") return false;
  if (seen.has(value)) return true;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) {
      if (hasDangerousKeys(item, depth + 1, seen)) return true;
    }
    return false;
  }
  const obj = value as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (key === "__proto__" || key === "constructor" || key === "prototype") return true;
    if (hasDangerousKeys(obj[key], depth + 1, seen)) return true;
  }
  return false;
}

function parseJsonImport(
  value: unknown,
): { ok: true; result: ParsedImportResult } | { ok: false; error: string } {
  if (hasDangerousKeys(value)) return { ok: false, error: "invalid json body" };
  let rawEntries: unknown[];
  if (Array.isArray(value)) {
    rawEntries = value;
  } else if (isRecord(value)) {
    if (Array.isArray(value.channels)) rawEntries = value.channels;
    else if (Array.isArray(value.subscriptions)) rawEntries = value.subscriptions;
    else return { ok: false, error: "no subscriptions found" };
  } else {
    return { ok: false, error: "invalid json body" };
  }
  if (rawEntries.length > MAX_IMPORT_ENTRIES) return { ok: false, error: "too many subscriptions" };

  const entries: ParsedImportEntry[] = [];
  let skipped = 0;
  for (const raw of rawEntries) {
    if (typeof raw === "string") {
      const channelId = isValidChannelId(raw) ? raw : extractChannelIdFromUrl(raw);
      if (channelId) entries.push({ channelId });
      else skipped++;
      continue;
    }
    if (!isRecord(raw)) {
      skipped++;
      continue;
    }
    let channelId: string | undefined;
    const directId = raw.channelId ?? raw.channel_id;
    if (isValidChannelId(directId)) channelId = directId;
    if (!channelId) {
      const rawUrl = raw.url ?? raw.xmlUrl ?? raw.channelUrl ?? raw.channel_url;
      if (typeof rawUrl === "string") {
        const extracted = extractChannelIdFromUrl(rawUrl);
        if (extracted) channelId = extracted;
      }
    }
    if (!channelId) {
      skipped++;
      continue;
    }
    const rawTitle = raw.title ?? raw.name;
    const title = typeof rawTitle === "string" ? cleanText(rawTitle, MAX_TITLE_LEN) : undefined;
    const entry: ParsedImportEntry = { channelId };
    if (title) entry.title = title;
    entries.push(entry);
  }
  return { ok: true, result: { entries, skipped } };
}

function sortChannels(channels: Iterable<SubscribedChannel>): SubscribedChannel[] {
  return [...channels].sort((a, b) => (a.channelId < b.channelId ? -1 : a.channelId > b.channelId ? 1 : 0));
}

function cloneChannel(channel: SubscribedChannel): SubscribedChannel {
  return { ...channel };
}

function sortGroups(groups: Iterable<ChannelGroup>): ChannelGroup[] {
  return [...groups].sort(
    (a, b) =>
      a.sortOrder - b.sortOrder ||
      a.createdAtMs - b.createdAtMs ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

function cloneGroup(group: ChannelGroup): ChannelGroup {
  return { ...group, channelIds: [...group.channelIds] };
}

function resolvePathAndQuery(req: Request, path: string): { pathname: string; query: URLSearchParams } {
  const queryIndex = path.indexOf("?");
  if (queryIndex >= 0) {
    return {
      pathname: path.slice(0, queryIndex),
      query: new URLSearchParams(path.slice(queryIndex + 1)),
    };
  }
  let query = new URLSearchParams();
  try {
    query = new URL(req.url).searchParams;
  } catch {
    // ignore malformed request URLs; treat as no query
  }
  return { pathname: path, query };
}

function parseChannelIdsQuery(raw: string | null): { ok: true; ids: string[] } | { ok: false; error: string } {
  if (raw === null) return { ok: true, ids: [] };
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (!isValidChannelId(trimmed)) return { ok: false, error: "invalid channelId" };
    if (!out.includes(trimmed)) out.push(trimmed);
  }
  return { ok: true, ids: out };
}

function parseChannelIdArray(raw: unknown): { ok: true; ids: string[] } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, ids: [] };
  if (!Array.isArray(raw)) return { ok: false, error: "invalid channelIds" };
  if (raw.length > MAX_GROUP_CHANNELS) return { ok: false, error: "too many channelIds" };
  const out: string[] = [];
  for (const item of raw) {
    if (!isValidChannelId(item)) return { ok: false, error: "invalid channelId" };
    if (!out.includes(item)) out.push(item);
  }
  return { ok: true, ids: out };
}

function validateGroupName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  if (CONTROL_CHAR_RE.test(raw)) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 100) return null;
  return trimmed;
}

function parseIcon(raw: unknown): { ok: true; value: string | undefined } | { ok: false; error: string } {
  if (typeof raw !== "string") return { ok: false, error: "invalid icon" };
  if (CONTROL_CHAR_RE.test(raw)) return { ok: false, error: "invalid icon" };
  const trimmed = raw.trim();
  if (trimmed.length === 0) return { ok: true, value: undefined };
  if (trimmed.length > 64) return { ok: false, error: "invalid icon" };
  return { ok: true, value: trimmed };
}

function isChannelTab(value: string): value is ChannelTab {
  return (CHANNEL_TABS as readonly string[]).includes(value);
}

async function cancelResponseBody(res: Response): Promise<void> {
  try {
    if (res.body) await res.body.cancel();
  } catch {
    // ignore body cancel failures
  }
}

async function readRawBodyText(
  req: Request,
  maxBytes: number,
): Promise<{ ok: true; text: string } | { ok: false; status: number; error: string }> {
  const lenHeader = req.headers.get("content-length");
  if (lenHeader !== null) {
    const len = Number(lenHeader);
    if (Number.isFinite(len) && len > maxBytes) {
      return { ok: false, status: 413, error: "request body too large" };
    }
  }
  if (!req.body) return { ok: true, text: "" };
  const reader = req.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let totalBytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // ignore cancel failures
        }
        return { ok: false, status: 413, error: "request body too large" };
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
  } catch {
    return { ok: false, status: 400, error: "unable to read request body" };
  }
  return { ok: true, text };
}

export function createSubscriptionsRouter(options: SubscriptionsRouterOptions = {}): SubscriptionsRouter {
  const proxyInnertube = options.proxyInnertube ?? proxyInnertubeRequest;
  const isAuthenticated = options.isAuthenticated ?? (() => authSession.status.mode !== "anonymous");
  const fetchImpl = options.fetchImpl ?? fetch;
  const nowMs = options.nowMs ?? (() => Date.now());
  const maxBodyBytes = normalizeInt(options.maxBodyBytes, DEFAULT_MAX_BODY_BYTES, 1, 16 * 1024 * 1024);
  const maxRssChannels = normalizeInt(options.maxRssChannels, DEFAULT_MAX_RSS_CHANNELS, 1, 100);
  const rssTimeoutMs = normalizeInt(options.rssTimeoutMs, DEFAULT_RSS_TIMEOUT_MS, 50, 60_000);

  const subscribed = new Map<string, SubscribedChannel>();
  const groups = new Map<string, ChannelGroup>();
  const seenIds = new Set<string>();
  const videoChannels = new Map<string, string>();

  function rememberVideoChannel(videoId: string, channelId: string): void {
    if (videoChannels.has(videoId)) videoChannels.delete(videoId);
    videoChannels.set(videoId, channelId);
    while (videoChannels.size > MAX_SEEN_IDS) {
      const oldest = videoChannels.keys().next().value;
      if (oldest === undefined) break;
      videoChannels.delete(oldest);
    }
  }

  function markSeen(videoId: string): boolean {
    const alreadySeen = seenIds.has(videoId);
    if (alreadySeen) seenIds.delete(videoId);
    seenIds.add(videoId);
    while (seenIds.size > MAX_SEEN_IDS) {
      const oldest = seenIds.values().next().value;
      if (oldest === undefined) break;
      seenIds.delete(oldest);
    }
    return !alreadySeen;
  }

  function generateGroupId(): string {
    for (let attempt = 0; attempt < 8; attempt++) {
      const id = `grp_${randomBytes(8).toString("hex")}`;
      if (!groups.has(id)) return id;
    }
    return `grp_${nowMs().toString(36)}_${groups.size}`;
  }

  function nextSortOrder(): number {
    let max = -1;
    for (const group of groups.values()) {
      if (group.sortOrder > max) max = group.sortOrder;
    }
    return max + 1;
  }

  function resolveRssChannels(
    explicitIds: string[],
    groupFilter: ChannelGroup | undefined,
  ): string[] {
    let candidates: string[];
    if (explicitIds.length > 0) {
      candidates = explicitIds;
    } else if (groupFilter) {
      candidates = groupFilter.channelIds.filter(isValidChannelId);
    } else {
      candidates = sortChannels(subscribed.values()).map((c) => c.channelId);
    }
    if (groupFilter && explicitIds.length > 0) {
      const members = new Set(groupFilter.channelIds);
      candidates = candidates.filter((id) => members.has(id));
    }
    const deduped: string[] = [];
    for (const id of candidates) {
      if (!isValidChannelId(id)) continue;
      if (!deduped.includes(id)) deduped.push(id);
    }
    return deduped.slice(0, maxRssChannels);
  }

  async function fetchChannelRss(
    channelId: string,
  ): Promise<{ ok: true; items: RawFeedItem[] } | { ok: false }> {
    if (!isValidChannelId(channelId)) return { ok: false };
    const urlString = `${RSS_FEED_ORIGIN}${RSS_FEED_PATH}?channel_id=${encodeURIComponent(channelId)}`;
    let target: URL;
    try {
      target = new URL(urlString);
    } catch {
      return { ok: false };
    }
    if (
      target.protocol !== "https:" ||
      target.hostname !== "www.youtube.com" ||
      target.pathname !== RSS_FEED_PATH ||
      target.username ||
      target.password
    ) {
      return { ok: false };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), rssTimeoutMs);
    try {
      const res = await fetchImpl(target.toString(), {
        method: "GET",
        redirect: "manual",
        headers: { Accept: "application/atom+xml, application/xml;q=0.9, text/xml;q=0.8" },
        signal: controller.signal,
      });
      if (res.status >= 300 && res.status < 400) {
        await cancelResponseBody(res);
        return { ok: false };
      }
      if (!res.ok) {
        await cancelResponseBody(res);
        return { ok: false };
      }
      let text: string;
      try {
        text = await res.text();
      } catch {
        return { ok: false };
      }
      if (new TextEncoder().encode(text).byteLength > MAX_RSS_BYTES) return { ok: false };
      if (!validateXmlSafety(text).ok) return { ok: false };
      const parsed = parseAtomFeed(text, channelId);
      if (!parsed.ok) return { ok: false };
      return { ok: true, items: parsed.items };
    } catch {
      return { ok: false };
    } finally {
      clearTimeout(timer);
    }
  }

  async function buildRssFeed(channels: string[]): Promise<{ anySuccess: boolean; items: RawFeedItem[] }> {
    const results = await Promise.all(channels.map((id) => fetchChannelRss(id)));
    let anySuccess = false;
    const byVideo = new Map<string, RawFeedItem>();
    for (const result of results) {
      if (!result.ok) continue;
      anySuccess = true;
      for (const item of result.items) {
        if (!byVideo.has(item.videoId)) byVideo.set(item.videoId, item);
      }
    }
    const items = Array.from(byVideo.values()).sort((a, b) => {
      const at = a.publishedAtMs ?? 0;
      const bt = b.publishedAtMs ?? 0;
      if (at !== bt) return bt - at;
      return a.videoId < b.videoId ? -1 : a.videoId > b.videoId ? 1 : 0;
    });
    return { anySuccess, items };
  }

  function finalizeFeed(
    rawItems: RawFeedItem[],
    groupList: ChannelGroup[],
    groupFilterId?: string,
    unreadOnly = false,
    maxItems = DEFAULT_FEED_ITEMS,
  ): { items: SubscriptionFeedItem[]; unreadCount: number; groupUnreadCounts: Record<string, number> } {
    for (const raw of rawItems) {
      if (raw.channelId) rememberVideoChannel(raw.videoId, raw.channelId);
    }
    const annotated: SubscriptionFeedItem[] = rawItems.map((raw) => ({
      ...raw,
      seen: seenIds.has(raw.videoId),
    }));
    const groupUnreadCounts: Record<string, number> = {};
    for (const group of groupList) groupUnreadCounts[group.id] = 0;
    for (const item of annotated) {
      if (item.seen || !item.channelId) continue;
      for (const group of groupList) {
        if (group.channelIds.includes(item.channelId)) {
          groupUnreadCounts[group.id] = (groupUnreadCounts[group.id] ?? 0) + 1;
        }
      }
    }
    let filtered = annotated;
    if (groupFilterId) {
      const target = groups.get(groupFilterId);
      const members = new Set(target?.channelIds ?? []);
      filtered = annotated.filter((item) => item.channelId !== undefined && members.has(item.channelId));
    }
    const unreadCount = filtered.reduce((acc, item) => acc + (item.seen ? 0 : 1), 0);
    const visible = unreadOnly ? filtered.filter((item) => !item.seen) : filtered;
    return { items: visible.slice(0, maxItems), unreadCount, groupUnreadCounts };
  }

  async function handleFeed(
    req: Request,
    helpers: SubscriptionRouteHelpers,
    query: URLSearchParams,
  ): Promise<Response> {
    const continuationRaw = query.get("continuation");
    let continuation: string | undefined;
    if (continuationRaw !== null && continuationRaw !== "") {
      if (continuationRaw.length > MAX_CONTINUATION_LEN || CONTROL_CHAR_RE.test(continuationRaw)) {
        return helpers.json(req, 400, { ok: false, error: "invalid continuation" });
      }
      continuation = continuationRaw;
    }

    const groupIdRaw = query.get("groupId");
    let groupFilter: ChannelGroup | undefined;
    if (groupIdRaw !== null && groupIdRaw !== "") {
      if (!isValidGroupId(groupIdRaw)) {
        return helpers.json(req, 400, { ok: false, error: "invalid groupId" });
      }
      groupFilter = groups.get(groupIdRaw);
      if (!groupFilter) {
        return helpers.json(req, 404, { ok: false, error: "group not found" });
      }
    }

    const channelIdsParam = parseChannelIdsQuery(query.get("channelIds"));
    if (!channelIdsParam.ok) {
      return helpers.json(req, 400, { ok: false, error: channelIdsParam.error });
    }

    const unreadRaw = query.get("unreadOnly");
    const unreadOnly = unreadRaw === "1" || unreadRaw === "true";

    const maxItemsRaw = query.get("maxItems");
    let maxItems = DEFAULT_FEED_ITEMS;
    if (maxItemsRaw !== null && maxItemsRaw !== "") {
      if (!/^\d{1,4}$/.test(maxItemsRaw)) {
        return helpers.json(req, 400, { ok: false, error: "invalid maxItems" });
      }
      const parsedMax = Number.parseInt(maxItemsRaw, 10);
      if (parsedMax < 1 || parsedMax > MAX_FEED_ITEMS_LIMIT) {
        return helpers.json(req, 400, { ok: false, error: "invalid maxItems" });
      }
      maxItems = parsedMax;
    }

    const groupList = sortGroups(groups.values());
    const authenticated = isAuthenticated();

    if (authenticated) {
      const payload: Record<string, unknown> = { browseId: "FEsubscriptions" };
      if (continuation) payload.continuation = continuation;
      const upstream = await proxyInnertube("browse", payload, false);
      const upstreamOk =
        upstream.status >= 200 &&
        upstream.status < 300 &&
        !(isRecord(upstream.body) && upstream.body.ok === false);
      if (upstreamOk) {
        const parsed = parseInnertubeFeed(upstream.body);
        const finalized = finalizeFeed(parsed.items, groupList, groupFilter?.id, unreadOnly, maxItems);
        return helpers.json(req, 200, {
          ok: true,
          source: "innertube",
          authenticated: true,
          items: finalized.items,
          ...(parsed.continuation ? { continuation: parsed.continuation } : {}),
          unreadCount: finalized.unreadCount,
          groupUnreadCounts: finalized.groupUnreadCounts,
        });
      }
      const rssChannels = resolveRssChannels(channelIdsParam.ids, groupFilter);
      if (rssChannels.length === 0) {
        return helpers.json(req, 502, { ok: false, error: "subscriptions feed unavailable" });
      }
      const { anySuccess, items } = await buildRssFeed(rssChannels);
      const finalized = finalizeFeed(items, groupList, groupFilter?.id, unreadOnly, maxItems);
      return helpers.json(req, 200, {
        ok: true,
        source: anySuccess ? "rss" : "empty",
        authenticated: false,
        items: finalized.items,
        unreadCount: finalized.unreadCount,
        groupUnreadCounts: finalized.groupUnreadCounts,
      });
    }

    const rssChannels = resolveRssChannels(channelIdsParam.ids, groupFilter);
    const { anySuccess, items } = await buildRssFeed(rssChannels);
    const finalized = finalizeFeed(items, groupList, groupFilter?.id, unreadOnly, maxItems);
    return helpers.json(req, 200, {
      ok: true,
      source: anySuccess ? "rss" : "empty",
      authenticated: false,
      items: finalized.items,
      unreadCount: finalized.unreadCount,
      groupUnreadCounts: finalized.groupUnreadCounts,
    });
  }

  async function handleSubscriptionToggle(
    req: Request,
    helpers: SubscriptionRouteHelpers,
    mode: "subscribe" | "unsubscribe",
  ): Promise<Response> {
    const bodyLimit = helpers.maxBodyBytes ?? maxBodyBytes;
    const body = await helpers.readJson(req, bodyLimit);
    if (!body.ok) return helpers.json(req, 400, { ok: false, error: body.error });

    const rawChannelId = body.data.channelId;
    if (!isValidChannelId(rawChannelId)) {
      return helpers.json(req, 400, { ok: false, error: "invalid channelId" });
    }
    const channelId = rawChannelId;

    let title: string | undefined;
    if (body.data.title !== undefined && body.data.title !== null) {
      if (typeof body.data.title !== "string") {
        return helpers.json(req, 400, { ok: false, error: "invalid title" });
      }
      if (CONTROL_CHAR_RE.test(body.data.title)) {
        return helpers.json(req, 400, { ok: false, error: "invalid title" });
      }
      title = cleanText(body.data.title, MAX_TITLE_LEN);
    }

    let url: string | undefined;
    if (body.data.url !== undefined && body.data.url !== null && body.data.url !== "") {
      if (!isValidYouTubeChannelUrl(body.data.url)) {
        return helpers.json(req, 400, { ok: false, error: "invalid url" });
      }
      url = body.data.url;
    }

    if (mode === "subscribe") {
      const existing = subscribed.get(channelId);
      const record: SubscribedChannel = existing
        ? { ...existing }
        : { channelId, addedAtMs: nowMs() };
      if (title) record.title = title;
      if (url) record.url = url;
      subscribed.set(channelId, record);
    } else {
      subscribed.delete(channelId);
    }

    let syncedRemote = false;
    let warning: string | undefined;
    if (isAuthenticated()) {
      const endpoint = mode === "subscribe" ? "subscription/subscribe" : "subscription/unsubscribe";
      const upstream = await proxyInnertube(endpoint, { channelIds: [channelId] }, false);
      const upstreamOk =
        upstream.status >= 200 &&
        upstream.status < 300 &&
        !(isRecord(upstream.body) && upstream.body.ok === false);
      if (upstreamOk) {
        syncedRemote = true;
      } else {
        warning =
          upstream.status === 401 || upstream.status === 403
            ? "remote sync failed: session expired"
            : "remote sync failed";
      }
    }

    return helpers.json(req, 200, {
      ok: true,
      channelId,
      subscribed: mode === "subscribe",
      syncedRemote,
      ...(warning ? { warning } : {}),
    });
  }

  async function handleGroupsCollection(
    req: Request,
    method: string,
    helpers: SubscriptionRouteHelpers,
  ): Promise<Response> {
    if (method === "GET") {
      const list = sortGroups(groups.values()).map(cloneGroup);
      return helpers.json(req, 200, { ok: true, groups: list, count: list.length });
    }
    if (method === "POST") {
      const bodyLimit = helpers.maxBodyBytes ?? maxBodyBytes;
      const body = await helpers.readJson(req, bodyLimit);
      if (!body.ok) return helpers.json(req, 400, { ok: false, error: body.error });
      const name = validateGroupName(body.data.name);
      if (!name) return helpers.json(req, 400, { ok: false, error: "invalid name" });

      let icon: string | undefined;
      if (body.data.icon !== undefined && body.data.icon !== null) {
        const parsedIcon = parseIcon(body.data.icon);
        if (!parsedIcon.ok) return helpers.json(req, 400, { ok: false, error: parsedIcon.error });
        icon = parsedIcon.value;
      }

      let notifyEnabled = false;
      if (body.data.notifyEnabled !== undefined && body.data.notifyEnabled !== null) {
        if (typeof body.data.notifyEnabled !== "boolean") {
          return helpers.json(req, 400, { ok: false, error: "invalid notifyEnabled" });
        }
        notifyEnabled = body.data.notifyEnabled;
      }

      const parsedIds = parseChannelIdArray(body.data.channelIds);
      if (!parsedIds.ok) return helpers.json(req, 400, { ok: false, error: parsedIds.error });

      const timestamp = nowMs();
      const group: ChannelGroup = {
        id: generateGroupId(),
        name,
        channelIds: parsedIds.ids,
        notifyEnabled,
        sortOrder: nextSortOrder(),
        createdAtMs: timestamp,
        updatedAtMs: timestamp,
      };
      if (icon !== undefined) group.icon = icon;
      groups.set(group.id, group);
      return helpers.json(req, 201, { ok: true, group: cloneGroup(group) });
    }
    return helpers.json(req, 405, { ok: false, error: "method not allowed" });
  }

  async function handleGroupItem(
    req: Request,
    method: string,
    pathname: string,
    helpers: SubscriptionRouteHelpers,
  ): Promise<Response> {
    const rawSegment = pathname.slice("/subscriptions/groups/".length);
    if (!rawSegment || rawSegment.includes("/") || rawSegment.includes("\\")) {
      return helpers.json(req, 400, { ok: false, error: "invalid groupId" });
    }
    let groupId: string;
    try {
      groupId = decodeURIComponent(rawSegment);
    } catch {
      return helpers.json(req, 400, { ok: false, error: "invalid groupId" });
    }
    if (!isValidGroupId(groupId)) {
      return helpers.json(req, 400, { ok: false, error: "invalid groupId" });
    }

    if (method === "DELETE") {
      if (!groups.has(groupId)) {
        return helpers.json(req, 404, { ok: false, error: "group not found" });
      }
      groups.delete(groupId);
      return helpers.json(req, 200, { ok: true, deleted: true, id: groupId });
    }

    if (method !== "PATCH") {
      return helpers.json(req, 405, { ok: false, error: "method not allowed" });
    }

    const existing = groups.get(groupId);
    if (!existing) {
      return helpers.json(req, 404, { ok: false, error: "group not found" });
    }
    const bodyLimit = helpers.maxBodyBytes ?? maxBodyBytes;
    const body = await helpers.readJson(req, bodyLimit);
    if (!body.ok) return helpers.json(req, 400, { ok: false, error: body.error });
    const patch = body.data;

    const next = cloneGroup(existing);
    let touched = false;

    if (patch.name !== undefined) {
      const name = validateGroupName(patch.name);
      if (!name) return helpers.json(req, 400, { ok: false, error: "invalid name" });
      next.name = name;
      touched = true;
    }
    if (patch.icon !== undefined) {
      if (patch.icon === null) {
        delete next.icon;
        touched = true;
      } else {
        const parsedIcon = parseIcon(patch.icon);
        if (!parsedIcon.ok) return helpers.json(req, 400, { ok: false, error: parsedIcon.error });
        if (parsedIcon.value !== undefined) next.icon = parsedIcon.value;
        else delete next.icon;
        touched = true;
      }
    }
    if (patch.notifyEnabled !== undefined) {
      if (typeof patch.notifyEnabled !== "boolean") {
        return helpers.json(req, 400, { ok: false, error: "invalid notifyEnabled" });
      }
      next.notifyEnabled = patch.notifyEnabled;
      touched = true;
    }
    if (patch.sortOrder !== undefined) {
      if (
        typeof patch.sortOrder !== "number" ||
        !Number.isFinite(patch.sortOrder) ||
        !Number.isInteger(patch.sortOrder) ||
        Math.abs(patch.sortOrder) > 1_000_000
      ) {
        return helpers.json(req, 400, { ok: false, error: "invalid sortOrder" });
      }
      next.sortOrder = patch.sortOrder;
      touched = true;
    }
    if (patch.channelIds !== undefined) {
      const parsedIds = parseChannelIdArray(patch.channelIds);
      if (!parsedIds.ok) return helpers.json(req, 400, { ok: false, error: parsedIds.error });
      next.channelIds = parsedIds.ids;
      touched = true;
    }
    if (patch.addChannelId !== undefined) {
      if (!isValidChannelId(patch.addChannelId)) {
        return helpers.json(req, 400, { ok: false, error: "invalid channelId" });
      }
      if (!next.channelIds.includes(patch.addChannelId)) next.channelIds.push(patch.addChannelId);
      touched = true;
    }
    if (patch.removeChannelId !== undefined) {
      if (!isValidChannelId(patch.removeChannelId)) {
        return helpers.json(req, 400, { ok: false, error: "invalid channelId" });
      }
      next.channelIds = next.channelIds.filter((id) => id !== patch.removeChannelId);
      touched = true;
    }

    if (touched) next.updatedAtMs = nowMs();
    groups.set(groupId, next);
    return helpers.json(req, 200, { ok: true, group: cloneGroup(next) });
  }

  async function handleSeen(
    req: Request,
    helpers: SubscriptionRouteHelpers,
  ): Promise<Response> {
    const bodyLimit = helpers.maxBodyBytes ?? maxBodyBytes;
    const body = await helpers.readJson(req, bodyLimit);
    if (!body.ok) return helpers.json(req, 400, { ok: false, error: body.error });
    const data = body.data;

    const hasVideoIds = data.videoIds !== undefined;
    const hasChannelId = data.channelId !== undefined;
    const hasAll = data.all !== undefined;
    if (!hasVideoIds && !hasChannelId && !hasAll) {
      return helpers.json(req, 400, { ok: false, error: "videoIds, channelId, or all is required" });
    }

    const idsToMark = new Set<string>();
    if (hasVideoIds) {
      if (!Array.isArray(data.videoIds)) {
        return helpers.json(req, 400, { ok: false, error: "invalid videoIds" });
      }
      if (data.videoIds.length > MAX_SEEN_REQUEST_IDS) {
        return helpers.json(req, 400, { ok: false, error: "too many videoIds" });
      }
      for (const videoId of data.videoIds) {
        if (!isValidVideoId(videoId)) {
          return helpers.json(req, 400, { ok: false, error: "invalid videoId" });
        }
        idsToMark.add(videoId);
      }
    }
    if (hasChannelId) {
      if (!isValidChannelId(data.channelId)) {
        return helpers.json(req, 400, { ok: false, error: "invalid channelId" });
      }
      const targetChannel = data.channelId;
      for (const [videoId, channelId] of videoChannels) {
        if (channelId === targetChannel) idsToMark.add(videoId);
      }
    }
    if (hasAll) {
      if (typeof data.all !== "boolean") {
        return helpers.json(req, 400, { ok: false, error: "invalid all" });
      }
      if (data.all) {
        for (const videoId of videoChannels.keys()) idsToMark.add(videoId);
      }
    }

    let marked = 0;
    for (const videoId of idsToMark) {
      if (markSeen(videoId)) marked++;
    }
    return helpers.json(req, 200, { ok: true, marked, seenCount: seenIds.size });
  }

  async function handleChannelRoute(
    req: Request,
    pathname: string,
    query: URLSearchParams,
    helpers: SubscriptionRouteHelpers,
  ): Promise<Response> {
    const rawSegment = pathname.slice("/subscriptions/channel/".length);
    if (!rawSegment || rawSegment.includes("/") || rawSegment.includes("\\")) {
      return helpers.json(req, 400, { ok: false, error: "invalid channelId" });
    }
    let channelId: string;
    try {
      channelId = decodeURIComponent(rawSegment);
    } catch {
      return helpers.json(req, 400, { ok: false, error: "invalid channelId" });
    }
    if (!isValidChannelId(channelId)) {
      return helpers.json(req, 400, { ok: false, error: "invalid channelId" });
    }

    const tabRaw = query.get("tab");
    const tab = tabRaw === null || tabRaw === "" ? "videos" : tabRaw;
    if (!isChannelTab(tab)) {
      return helpers.json(req, 400, { ok: false, error: "invalid tab" });
    }

    const continuationRaw = query.get("continuation");
    let continuation: string | undefined;
    if (continuationRaw !== null && continuationRaw !== "") {
      if (continuationRaw.length > MAX_CONTINUATION_LEN || CONTROL_CHAR_RE.test(continuationRaw)) {
        return helpers.json(req, 400, { ok: false, error: "invalid continuation" });
      }
      continuation = continuationRaw;
    }

    const payload: Record<string, unknown> = {
      browseId: channelId,
      params: CHANNEL_TAB_PARAMS[tab],
    };
    if (continuation) payload.continuation = continuation;

    const authenticated = isAuthenticated();
    const upstream = await proxyInnertube("browse", payload, !authenticated);
    const upstreamOk =
      upstream.status >= 200 &&
      upstream.status < 300 &&
      !(isRecord(upstream.body) && upstream.body.ok === false);
    if (!upstreamOk) {
      return helpers.json(req, 502, { ok: false, error: "channel browse failed" });
    }

    const parsed = parseChannelTabResponse(upstream.body, channelId, tab);
    return helpers.json(req, 200, {
      ok: true,
      channelId,
      tab,
      authenticated,
      header: parsed.header,
      items: parsed.items,
      ...(parsed.continuation ? { continuation: parsed.continuation } : {}),
    });
  }

  function handleExport(
    req: Request,
    query: URLSearchParams,
    helpers: SubscriptionRouteHelpers,
  ): Response {
    const formatRaw = query.get("format");
    const format = formatRaw === null || formatRaw === "" ? "json" : formatRaw.toLowerCase();
    if (format !== "json" && format !== "opml" && format !== "newpipe") {
      return helpers.json(req, 400, { ok: false, error: "invalid format" });
    }

    const channels = sortChannels(subscribed.values()).map(cloneChannel);
    const groupList = sortGroups(groups.values()).map(cloneGroup);
    const exportedAtMs = nowMs();

    if (format === "opml") {
      const xml = buildOpml(channels, groupList, exportedAtMs);
      return new Response(xml, {
        status: 200,
        headers: {
          "Content-Type": "application/xml; charset=utf-8",
          "Content-Disposition": 'attachment; filename="preet-subscriptions.opml"',
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    if (format === "newpipe") {
      const subscriptions = channels.map((channel) => ({
        service_id: 0,
        url: `${WATCH_ORIGIN}/channel/${channel.channelId}`,
        name: channel.title ?? channel.channelId,
      }));
      const body = {
        ok: true,
        format: "newpipe",
        app_version: "0.27.0",
        app_version_int: 1003,
        subscriptions,
      };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": 'attachment; filename="preet-subscriptions.json"',
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    const body = {
      ok: true,
      format: "json",
      version: 1,
      exportedAtMs,
      channels,
      groups: groupList,
    };
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": 'attachment; filename="preet-subscriptions.json"',
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  async function handleImport(
    req: Request,
    helpers: SubscriptionRouteHelpers,
  ): Promise<Response> {
    const bodyLimit = helpers.maxBodyBytes ?? maxBodyBytes;
    const raw = await readRawBodyText(req, bodyLimit);
    if (!raw.ok) return helpers.json(req, raw.status, { ok: false, error: raw.error });
    const trimmed = raw.text.trim();
    if (!trimmed) return helpers.json(req, 400, { ok: false, error: "import body is empty" });

    let format: "opml" | "json" | null = null;
    let content: string;

    if (trimmed.startsWith("<")) {
      format = "opml";
      content = raw.text;
    } else if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        return helpers.json(req, 400, { ok: false, error: "invalid json body" });
      }
      if (hasDangerousKeys(parsed)) {
        return helpers.json(req, 400, { ok: false, error: "invalid json body" });
      }
      if (isRecord(parsed) && "content" in parsed) {
        const fmtRaw = parsed.format;
        if (fmtRaw !== undefined && fmtRaw !== null && fmtRaw !== "auto" && fmtRaw !== "opml" && fmtRaw !== "json") {
          return helpers.json(req, 400, { ok: false, error: "invalid format" });
        }
        if (typeof parsed.content !== "string") {
          return helpers.json(req, 400, { ok: false, error: "invalid content" });
        }
        content = parsed.content;
        if (new TextEncoder().encode(content).byteLength > bodyLimit) {
          return helpers.json(req, 413, { ok: false, error: "import content too large" });
        }
        const contentTrimmed = content.trim();
        if (fmtRaw === "opml") format = "opml";
        else if (fmtRaw === "json") format = "json";
        else if (contentTrimmed.startsWith("<")) format = "opml";
        else if (contentTrimmed.startsWith("{") || contentTrimmed.startsWith("[")) format = "json";
        else return helpers.json(req, 400, { ok: false, error: "unable to detect import format" });
      } else {
        format = "json";
        content = trimmed;
      }
    } else {
      return helpers.json(req, 400, { ok: false, error: "unable to detect import format" });
    }

    if (!content || !content.trim()) {
      return helpers.json(req, 400, { ok: false, error: "import content is empty" });
    }
    if (new TextEncoder().encode(content).byteLength > bodyLimit) {
      return helpers.json(req, 413, { ok: false, error: "import content too large" });
    }

    let parsedImport: { ok: true; result: ParsedImportResult } | { ok: false; error: string };
    if (format === "opml") {
      parsedImport = parseOpmlImport(content);
    } else {
      let jsonValue: unknown;
      try {
        jsonValue = JSON.parse(content);
      } catch {
        return helpers.json(req, 400, { ok: false, error: "invalid json content" });
      }
      parsedImport = parseJsonImport(jsonValue);
    }
    if (!parsedImport.ok) {
      return helpers.json(req, 400, { ok: false, error: parsedImport.error });
    }

    let imported = 0;
    let duplicates = 0;
    let skipped = parsedImport.result.skipped;
    for (const entry of parsedImport.result.entries) {
      if (!isValidChannelId(entry.channelId)) {
        skipped++;
        continue;
      }
      const existing = subscribed.get(entry.channelId);
      if (existing) {
        duplicates++;
        if (!existing.title && entry.title) {
          subscribed.set(entry.channelId, { ...existing, title: entry.title });
        }
        continue;
      }
      const record: SubscribedChannel = { channelId: entry.channelId, addedAtMs: nowMs() };
      if (entry.title) record.title = entry.title;
      subscribed.set(entry.channelId, record);
      imported++;
    }

    return helpers.json(req, 200, {
      ok: true,
      imported,
      skipped,
      duplicates,
      total: subscribed.size,
    });
  }

  async function handleSubscriptionsRoute(
    req: Request,
    path: string,
    helpers: SubscriptionRouteHelpers,
  ): Promise<Response | null> {
    if (typeof path !== "string" || !path.startsWith("/subscriptions")) return null;
    const { pathname, query } = resolvePathAndQuery(req, path);
    if (pathname !== "/subscriptions" && !pathname.startsWith("/subscriptions/")) return null;
    const method = req.method.toUpperCase();

    if (pathname === "/subscriptions/feed") {
      if (method !== "GET") return helpers.json(req, 405, { ok: false, error: "method not allowed" });
      return handleFeed(req, helpers, query);
    }

    if (pathname === "/subscriptions/subscribe") {
      if (method !== "POST") return helpers.json(req, 405, { ok: false, error: "method not allowed" });
      return handleSubscriptionToggle(req, helpers, "subscribe");
    }

    if (pathname === "/subscriptions/unsubscribe") {
      if (method !== "POST") return helpers.json(req, 405, { ok: false, error: "method not allowed" });
      return handleSubscriptionToggle(req, helpers, "unsubscribe");
    }

    if (pathname === "/subscriptions/list") {
      if (method !== "GET") return helpers.json(req, 405, { ok: false, error: "method not allowed" });
      const channels = sortChannels(subscribed.values()).map(cloneChannel);
      return helpers.json(req, 200, { ok: true, channels, count: channels.length });
    }

    if (pathname === "/subscriptions/groups") {
      return handleGroupsCollection(req, method, helpers);
    }

    if (pathname.startsWith("/subscriptions/groups/")) {
      return handleGroupItem(req, method, pathname, helpers);
    }

    if (pathname === "/subscriptions/seen") {
      if (method !== "POST") return helpers.json(req, 405, { ok: false, error: "method not allowed" });
      return handleSeen(req, helpers);
    }

    if (pathname.startsWith("/subscriptions/channel/")) {
      if (method !== "GET") return helpers.json(req, 405, { ok: false, error: "method not allowed" });
      return handleChannelRoute(req, pathname, query, helpers);
    }

    if (pathname === "/subscriptions/export") {
      if (method !== "GET") return helpers.json(req, 405, { ok: false, error: "method not allowed" });
      return handleExport(req, query, helpers);
    }

    if (pathname === "/subscriptions/import") {
      if (method !== "POST") return helpers.json(req, 405, { ok: false, error: "method not allowed" });
      return handleImport(req, helpers);
    }

    return helpers.json(req, 404, { ok: false, error: "not found" });
  }

  function getState(): SubscriptionsStateSnapshot {
    return {
      channels: sortChannels(subscribed.values()).map(cloneChannel),
      groups: sortGroups(groups.values()).map(cloneGroup),
      seenVideoIds: [...seenIds],
      seenCount: seenIds.size,
    };
  }

  return { handleSubscriptionsRoute, getState };
}

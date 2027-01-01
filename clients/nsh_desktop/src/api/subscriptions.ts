// Pure standard-fetch InnerTube & Atom RSS subscriptions + channel tabs client.
// Runs in both Bun and NSH QuickJS (zero node:* imports, zero raw hex colors,
// zero secrets, never throws on untrusted input).

import {
  getInnerTubeTransport,
  redactSensitive,
  type InnerTubeTransport,
} from "../ytmusic_live";
import type { SubscriptionFeedItem } from "../model/subscription_groups";

const WWW_ORIGIN = "https://www.youtube.com";
const MAX_XML_LEN = 2 * 1024 * 1024;
const MAX_FEED_ITEMS = 100;
const DEFAULT_FEED_ITEMS = 50;
const MAX_RSS_CHANNELS = 50;
const CHANNEL_ID_RE = /^[A-Za-z0-9_-]{2,64}$/;
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{2,64}$/;
const DURATION_RE = /^(?:(\d+):)?(\d{1,2}):(\d{2})$/;
const HTTPS_URL_RE = /^https:\/\/[^\s"'<>]+$/i;
const CONTROL_CHARS = /[\u0000-\u001F\u007F]+/g;
const FORBIDDEN_XML_RE = /<!DOCTYPE|<!ENTITY/i;

const WEB_CLIENT = {
  clientName: "WEB",
  clientVersion: "2.20250101.00.00",
  hl: "en",
  gl: "IN",
} as const;

const CHANNEL_TAB_PARAMS: Record<ChannelTabId, string> = {
  videos: "EgZ2aWRlb3PyBgQKAjoA",
  shorts: "EgZzaG9ydHPyBgUKA5oBAA%3D%3D",
  live: "EgdzdHJlYW1z8gYECgJ6AA%3D%3D",
  playlists: "EglwbGF5bGlzdHPyBgQKAkIA",
  community: "Eghjb21tdW5pdHnyBgQKAkoA",
};

const CHANNEL_TABS: readonly ChannelTabId[] = [
  "videos",
  "shorts",
  "live",
  "playlists",
  "community",
];

export type ChannelTabId = "videos" | "shorts" | "live" | "playlists" | "community";

export interface SubscriptionFeedResponse {
  readonly ok: boolean;
  readonly source: "innertube" | "rss" | "empty";
  readonly authenticated: boolean;
  readonly items: readonly SubscriptionFeedItem[];
  readonly continuation?: string;
  readonly error?: string;
}

export interface ChannelHeaderInfo {
  readonly channelId: string;
  readonly title: string;
  readonly handle?: string;
  readonly subscriberCountText?: string;
  readonly description?: string;
  readonly avatarUrl?: string;
  readonly bannerUrl?: string;
  readonly subscribed?: boolean;
}

export interface ChannelCommunityPost {
  readonly postId: string;
  readonly authorName: string;
  readonly publishedText?: string;
  readonly contentText: string;
  readonly voteCountText?: string;
  readonly replyCountText?: string;
  readonly thumbnailUrl?: string;
}

export interface ChannelPlaylistItem {
  readonly playlistId: string;
  readonly title: string;
  readonly videoCountText?: string;
  readonly thumbnailUrl?: string;
}

export interface ChannelTabResponse {
  readonly ok: boolean;
  readonly channelId: string;
  readonly tab: ChannelTabId;
  readonly header?: ChannelHeaderInfo;
  readonly items: readonly SubscriptionFeedItem[];
  readonly playlists?: readonly ChannelPlaylistItem[];
  readonly communityPosts?: readonly ChannelCommunityPost[];
  readonly continuation?: string;
  readonly error?: string;
}

type JsonRecord = Record<string, unknown>;
type FetchLike = typeof fetch;

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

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
    const trimmed = value.trim();
    if (/^\d+$/.test(trimmed)) {
      const n = Number(trimmed);
      if (Number.isFinite(n)) return n;
    }
  }
  return 0;
}

function cleanInline(value: unknown, maxLen: number): string {
  if (typeof value !== "string") return "";
  const cleaned = value.replace(CONTROL_CHARS, " ").replace(/\s+/g, " ").trim();
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen).trim() : cleaned;
}

function cleanChannelId(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  return CHANNEL_ID_RE.test(trimmed) ? trimmed : "";
}

function cleanVideoId(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  return VIDEO_ID_RE.test(trimmed) ? trimmed : "";
}

function sanitizeImageUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 2048) return undefined;
  if (CONTROL_CHARS.test(trimmed) || /\s/.test(trimmed)) {
    CONTROL_CHARS.lastIndex = 0;
    return undefined;
  }
  CONTROL_CHARS.lastIndex = 0;
  if (trimmed.includes("?") || trimmed.includes("#")) return undefined;
  if (!HTTPS_URL_RE.test(trimmed)) return undefined;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:") return undefined;
    if (url.username.length > 0 || url.password.length > 0) return undefined;
    if (url.hostname.length === 0) return undefined;
    if (url.search.length > 0 || url.hash.length > 0) return undefined;
  } catch {
    return undefined;
  }
  return trimmed;
}

function safeError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  let message = "";
  try {
    message = redactSensitive(raw);
  } catch {
    message = "request failed";
  }
  message = message.replace(CONTROL_CHARS, " ").replace(/\s+/g, " ").trim();
  if (message.length === 0) message = "request failed";
  return message.length > 240 ? `${message.slice(0, 237)}...` : message;
}

function isAuthError(message: string): boolean {
  return /\b401\b|\b403\b|expired|unauthenticated|unauthorized/i.test(message);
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

function browseIdFromText(node: unknown): string {
  const rec = asRecord(node);
  if (!rec) return "";
  for (const run of asArray(rec.runs)) {
    const r = asRecord(run);
    if (!r) continue;
    const endpoint = asRecord(r.navigationEndpoint);
    const browse = asRecord(endpoint?.browseEndpoint);
    const id = cleanChannelId(browse?.browseId);
    if (id.length > 0) return id;
  }
  const directEndpoint = asRecord(rec.navigationEndpoint);
  const directBrowse = asRecord(directEndpoint?.browseEndpoint);
  return cleanChannelId(directBrowse?.browseId);
}

function watchVideoIdFromText(node: unknown): string {
  const rec = asRecord(node);
  if (!rec) return "";
  const runs = asArray(rec.runs);
  for (const run of runs) {
    const r = asRecord(run);
    if (!r) continue;
    const endpoint = asRecord(r.navigationEndpoint);
    const watch = asRecord(endpoint?.watchEndpoint);
    const id = cleanVideoId(watch?.videoId);
    if (id.length > 0) return id;
  }
  return "";
}

function pickThumbnailUrl(container: unknown): string | undefined {
  const rec = asRecord(container);
  if (!rec) return undefined;
  let best: string | undefined;
  const consider = (rawUrl: unknown): void => {
    if (typeof rawUrl !== "string") return;
    const normalized = rawUrl.trim().startsWith("//")
      ? `https:${rawUrl.trim()}`
      : rawUrl.trim();
    const clean = sanitizeImageUrl(normalized);
    if (clean !== undefined) best = clean;
  };
  for (const entry of asArray(rec.thumbnails)) {
    const e = asRecord(entry);
    if (!e) continue;
    consider(e.url);
  }
  const thumb = asRecord(rec.thumbnail);
  if (thumb) {
    for (const entry of asArray(thumb.thumbnails)) {
      const e = asRecord(entry);
      if (!e) continue;
      consider(e.url);
    }
  }
  const sources = asArray(
    asRecord(asRecord(rec.thumbnailViewModel)?.image)?.sources,
  );
  for (const entry of sources) {
    const e = asRecord(entry);
    if (!e) continue;
    consider(e.url);
  }
  // Single-tile or image containers.
  const single = asRecord(rec.image);
  if (single) consider(single.url);
  consider(rec.url);
  return best;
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
  if (minutes >= 60 || seconds >= 60) return 0;
  const total = (hours * 3600 + minutes * 60 + seconds) * 1000;
  if (!Number.isSafeInteger(total) || total < 0) return 0;
  return total;
}

/**
 * Parses ISO dates and YouTube-style relative strings ("2 hours ago",
 * "Streamed 5 hours ago", "Premiered 2 days ago", "just now") into epoch ms.
 * Returns 0 when the text cannot be parsed.
 */
export function parseRelativeOrIsoTimestampMs(
  text: string,
  nowMs: number = Date.now(),
): number {
  if (typeof text !== "string") return 0;
  const trimmed = text.replace(CONTROL_CHARS, " ").replace(/\s+/g, " ").trim();
  if (trimmed.length === 0) return 0;
  const now = typeof nowMs === "number" && Number.isFinite(nowMs) && nowMs > 0
    ? Math.round(nowMs)
    : 0;

  // ISO 8601 date (or RFC-ish date with a year).
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed) || /^[A-Z][a-z]{2},? \d{1,2} [A-Z][a-z]{2} \d{4}/.test(trimmed)) {
    const ms = Date.parse(trimmed);
    if (Number.isFinite(ms) && ms >= 0) return Math.min(Number.MAX_SAFE_INTEGER, Math.round(ms));
  }

  if (/^(just now|now|today|moments? ago)$/i.test(trimmed)) return now;

  const rel =
    /(?:^|\b)(\d+(?:\.\d+)?|a|an|one)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days|w|wk|wks|week|weeks|mo|mos|month|months|y|yr|yrs|year|years)\b(?:\s+ago)?\b/i.exec(
      trimmed,
    ) ?? null;
  if (!rel) return 0;
  const rawAmount = rel[1].toLowerCase();
  const amount = rawAmount === "a" || rawAmount === "an" || rawAmount === "one"
    ? 1
    : Number(rawAmount);
  if (!Number.isFinite(amount) || amount < 0) return 0;
  const unit = rel[2].toLowerCase();
  let unitMs = 0;
  if (/^(s|sec|secs|second|seconds)$/.test(unit)) unitMs = 1000;
  else if (/^(m|min|mins|minute|minutes)$/.test(unit)) unitMs = 60 * 1000;
  else if (/^(h|hr|hrs|hour|hours)$/.test(unit)) unitMs = 60 * 60 * 1000;
  else if (/^(d|day|days)$/.test(unit)) unitMs = 24 * 60 * 60 * 1000;
  else if (/^(w|wk|wks|week|weeks)$/.test(unit)) unitMs = 7 * 24 * 60 * 60 * 1000;
  else if (/^(mo|mos|month|months)$/.test(unit)) unitMs = 30 * 24 * 60 * 60 * 1000;
  else if (/^(y|yr|yrs|year|years)$/.test(unit)) unitMs = 365 * 24 * 60 * 60 * 1000;
  if (unitMs <= 0) return 0;
  const delta = amount * unitMs;
  if (!Number.isFinite(delta)) return 0;
  const result = now - Math.min(delta, Number.MAX_SAFE_INTEGER);
  return result > 0 ? Math.round(result) : 0;
}

interface FeedItemDraft {
  videoId: string;
  channelId?: string;
  channelTitle?: string;
  title?: string;
  publishedAtMs?: number;
  durationText?: string;
  viewCountText?: string;
  thumbnailUrl?: string;
  isShort?: boolean;
  isLive?: boolean;
}

function buildFeedItem(draft: FeedItemDraft): SubscriptionFeedItem | null {
  const videoId = cleanVideoId(draft.videoId);
  if (videoId.length === 0) return null;
  const channelId = cleanChannelId(draft.channelId);
  const channelTitle = cleanInline(draft.channelTitle, 200) || channelId;
  const title = cleanInline(draft.title, 500);
  if (title.length === 0) return null;
  const publishedAtMs =
    typeof draft.publishedAtMs === "number" && Number.isFinite(draft.publishedAtMs) && draft.publishedAtMs > 0
      ? Math.round(draft.publishedAtMs)
      : 0;
  const durationText = cleanInline(draft.durationText, 32);
  const durationMs = parseDurationMs(durationText);
  const viewCountText = cleanInline(draft.viewCountText, 80);
  const thumbnailUrl = sanitizeImageUrl(draft.thumbnailUrl);
  const item: {
    videoId: string;
    channelId: string;
    channelTitle: string;
    title: string;
    publishedAtMs: number;
    durationText?: string;
    durationMs?: number;
    viewCountText?: string;
    thumbnailUrl?: string;
    isShort?: boolean;
    isLive?: boolean;
  } = {
    videoId,
    channelId,
    channelTitle,
    title,
    publishedAtMs,
  };
  if (durationText.length > 0 && durationMs > 0) {
    item.durationText = durationText;
    item.durationMs = durationMs;
  }
  if (viewCountText.length > 0) item.viewCountText = viewCountText;
  if (thumbnailUrl !== undefined) item.thumbnailUrl = thumbnailUrl;
  if (draft.isShort === true) item.isShort = true;
  if (draft.isLive === true) item.isLive = true;
  return item;
}

function hasLiveBadge(rec: JsonRecord): boolean {
  for (const badge of asArray(rec.badges)) {
    const b = asRecord(badge);
    const renderer = asRecord(b?.metadataBadgeRenderer);
    const label = cleanInline(renderer?.label, 40) || cleanInline(asRecord(renderer?.style)?.toString?.(), 40);
    if (/LIVE/i.test(label)) return true;
    const style = asString(renderer?.style);
    if (/LIVE/i.test(style)) return true;
  }
  for (const overlay of asArray(rec.thumbnailOverlays)) {
    const o = asRecord(overlay);
    const status = asRecord(o?.thumbnailOverlayTimeStatusRenderer);
    if (!status) continue;
    const style = asString(status.style);
    const text = readText(status.text);
    if (/LIVE/i.test(style) || /^LIVE$/i.test(text)) return true;
  }
  return false;
}

function parseVideoRenderer(rec: JsonRecord, nowMs: number): SubscriptionFeedItem | null {
  const videoId = asString(rec.videoId);
  const title = readText(rec.title);
  const channelId =
    browseIdFromText(rec.ownerText) ||
    browseIdFromText(rec.longBylineText) ||
    browseIdFromText(rec.shortBylineText);
  const channelTitle =
    readText(rec.ownerText) || readText(rec.longBylineText) || readText(rec.shortBylineText);
  const publishedAtMs = parseRelativeOrIsoTimestampMs(readText(rec.publishedTimeText), nowMs);
  const durationText = readText(rec.lengthText);
  const viewCountText =
    readText(rec.viewCountText) ||
    readText(rec.shortViewCountText) ||
    readText(asRecord(rec.viewCountText)?.simpleText);
  const thumbnailUrl = pickThumbnailUrl(rec.thumbnail);
  const isLive = hasLiveBadge(rec);
  return buildFeedItem({
    videoId,
    channelId,
    channelTitle,
    title,
    publishedAtMs,
    durationText,
    viewCountText,
    thumbnailUrl,
    isLive,
  });
}

function parseGridVideoRenderer(rec: JsonRecord, nowMs: number): SubscriptionFeedItem | null {
  const videoId =
    asString(rec.videoId) ||
    cleanVideoId(asRecord(asRecord(rec.navigationEndpoint)?.watchEndpoint)?.videoId) ||
    cleanVideoId(
      asRecord(
        asRecord(asArray(rec.thumbnailOverlays)[0])?.thumbnailOverlayTimeStatusRenderer,
      )?.videoId,
    );
  const title = readText(rec.title);
  const channelId =
    browseIdFromText(rec.ownerText) ||
    browseIdFromText(rec.shortBylineText) ||
    browseIdFromText(rec.longBylineText);
  const channelTitle =
    readText(rec.ownerText) || readText(rec.shortBylineText) || readText(rec.longBylineText);
  const publishedAtMs = parseRelativeOrIsoTimestampMs(readText(rec.publishedTimeText), nowMs);
  const durationText = readText(rec.lengthText);
  const viewCountText = readText(rec.viewCountText) || readText(rec.shortViewCountText);
  const thumbnailUrl = pickThumbnailUrl(rec.thumbnail);
  const isLive = hasLiveBadge(rec);
  return buildFeedItem({
    videoId,
    channelId,
    channelTitle,
    title,
    publishedAtMs,
    durationText,
    viewCountText,
    thumbnailUrl,
    isLive,
  });
}

function parseCompactVideoRenderer(rec: JsonRecord, nowMs: number): SubscriptionFeedItem | null {
  const videoId = asString(rec.videoId);
  const title = readText(rec.title);
  const channelId =
    browseIdFromText(rec.shortBylineText) ||
    browseIdFromText(rec.longBylineText) ||
    browseIdFromText(rec.ownerText);
  const channelTitle =
    readText(rec.shortBylineText) || readText(rec.longBylineText) || readText(rec.ownerText);
  const publishedAtMs = parseRelativeOrIsoTimestampMs(readText(rec.publishedTimeText), nowMs);
  const durationText = readText(rec.lengthText);
  const viewCountText = readText(rec.shortViewCountText) || readText(rec.viewCountText);
  const thumbnailUrl = pickThumbnailUrl(rec.thumbnail);
  const isLive = hasLiveBadge(rec);
  return buildFeedItem({
    videoId,
    channelId,
    channelTitle,
    title,
    publishedAtMs,
    durationText,
    viewCountText,
    thumbnailUrl,
    isLive,
  });
}

function parseReelItemRenderer(rec: JsonRecord, nowMs: number): SubscriptionFeedItem | null {
  const nav = asRecord(rec.navigationEndpoint);
  const reelWatch = asRecord(nav?.reelWatchEndpoint);
  const videoId = asString(rec.videoId) || asString(reelWatch?.videoId);
  const overlay = asRecord(rec.overlayMetadata);
  const title = readText(rec.headline) || readText(rec.title) || readText(overlay?.primaryText);
  const viewCountText = readText(rec.viewCountText) || readText(overlay?.secondaryText);
  const channelId =
    cleanChannelId(asString(reelWatch?.channelId)) ||
    browseIdFromText(nav) ||
    cleanChannelId(asString(rec.channelId));
  const channelTitle = cleanInline(rec.channelTitle, 200);
  const thumbnailUrl = pickThumbnailUrl(rec.thumbnail);
  const publishedAtMs = parseRelativeOrIsoTimestampMs(
    readText(rec.publishedTimeText),
    nowMs,
  );
  return buildFeedItem({
    videoId,
    channelId,
    channelTitle,
    title,
    publishedAtMs,
    viewCountText,
    thumbnailUrl,
    isShort: true,
  });
}

function parseShortsLockupViewModel(rec: JsonRecord, nowMs: number): SubscriptionFeedItem | null {
  const onTap = asRecord(rec.onTap);
  const command = asRecord(onTap?.innertubeCommand);
  const reelWatch = asRecord(command?.reelWatchEndpoint);
  const entityId = asString(rec.entityId);
  const fromEntity = entityId.replace(/^shorts-shelf-item-/, "");
  const videoId =
    cleanVideoId(asString(reelWatch?.videoId)) ||
    cleanVideoId(asString(rec.contentId)) ||
    cleanVideoId(fromEntity);
  const overlay = asRecord(rec.overlayMetadata);
  const title = readText(overlay?.primaryText) || readText(rec.title);
  const viewCountText = readText(overlay?.secondaryText);
  const channelId = cleanChannelId(asString(reelWatch?.channelId));
  const thumbnailUrl = pickThumbnailUrl(rec.thumbnail);
  const publishedAtMs = parseRelativeOrIsoTimestampMs(
    readText(overlay?.publishedTimeText) || readText(rec.publishedTimeText),
    nowMs,
  );
  return buildFeedItem({
    videoId,
    channelId,
    channelTitle: "",
    title,
    publishedAtMs,
    viewCountText,
    thumbnailUrl,
    isShort: true,
  });
}

function parseMusicResponsiveListItemRenderer(
  rec: JsonRecord,
  nowMs: number,
): SubscriptionFeedItem | null {
  const playlistData = asRecord(rec.playlistItemData);
  const flexColumns = asArray(rec.flexColumns);
  const firstColumn = asRecord(
    asRecord(flexColumns[0])?.musicResponsiveListItemFlexColumnRenderer,
  );
  const secondColumn = asRecord(
    asRecord(flexColumns[1])?.musicResponsiveListItemFlexColumnRenderer,
  );
  const thirdColumn = asRecord(
    asRecord(flexColumns[2])?.musicResponsiveListItemFlexColumnRenderer,
  );
  const firstText = asRecord(firstColumn?.text);
  const secondText = asRecord(secondColumn?.text);
  const videoId =
    cleanVideoId(asString(playlistData?.videoId)) ||
    watchVideoIdFromText(firstText) ||
    watchVideoIdFromText(secondText);
  const title = readText(firstText);
  const channelId = browseIdFromText(secondText);
  let channelTitle = readText(secondText);
  const bullet = channelTitle.indexOf(" • ");
  if (bullet > 0) channelTitle = channelTitle.slice(0, bullet).trim();
  const fixedColumns = asArray(rec.fixedColumns);
  let durationText = "";
  for (const col of fixedColumns) {
    const fixed = asRecord(asRecord(col)?.musicResponsiveListItemFixedColumnRenderer);
    const text = readText(fixed?.text);
    if (text.length > 0) {
      durationText = text;
      break;
    }
  }
  const viewCountText = readText(thirdColumn?.text);
  const thumbnailUrl =
    pickThumbnailUrl(rec.thumbnail) ?? pickThumbnailUrl(firstColumn?.thumbnail);
  return buildFeedItem({
    videoId,
    channelId,
    channelTitle,
    title,
    publishedAtMs: 0,
    durationText,
    viewCountText,
    thumbnailUrl,
  });
}

const FEED_RENDERER_KEYS = new Set<string>([
  "videoRenderer",
  "gridVideoRenderer",
  "compactVideoRenderer",
  "reelItemRenderer",
  "shortsLockupViewModel",
  "musicResponsiveListItemRenderer",
]);

interface ParsedFeed {
  items: SubscriptionFeedItem[];
  continuation: string;
}

function finalizeFeedItems(items: readonly SubscriptionFeedItem[]): SubscriptionFeedItem[] {
  const seen = new Set<string>();
  const unique: SubscriptionFeedItem[] = [];
  for (const item of items) {
    if (seen.has(item.videoId)) continue;
    seen.add(item.videoId);
    unique.push(item);
  }
  const decorated = unique.map((item, index) => ({ item, index }));
  decorated.sort((a, b) => {
    if (b.item.publishedAtMs !== a.item.publishedAtMs) {
      return b.item.publishedAtMs - a.item.publishedAtMs;
    }
    return a.index - b.index;
  });
  return decorated.map((entry) => entry.item);
}

function parseFeedJson(json: unknown, nowMs: number): ParsedFeed {
  const root = asRecord(json);
  if (!root) return { items: [], continuation: "" };
  const items: SubscriptionFeedItem[] = [];
  let continuation = "";

  const captureContinuation = (rec: JsonRecord): void => {
    if (continuation.length > 0) return;
    const command = asRecord(rec.continuationCommand);
    const token = asString(command?.token).trim();
    if (token.length > 0 && token.length <= 4096) {
      continuation = token;
      return;
    }
    const next = asRecord(rec.nextContinuationData);
    const nextToken = asString(next?.continuation).trim();
    if (nextToken.length > 0 && nextToken.length <= 4096) continuation = nextToken;
  };

  const visit = (node: unknown): void => {
    const rec = asRecord(node);
    if (!rec) {
      if (Array.isArray(node)) {
        for (const entry of node) visit(entry);
      }
      return;
    }
    captureContinuation(rec);
    for (const key of Object.keys(rec)) {
      const value = rec[key];
      if (FEED_RENDERER_KEYS.has(key)) {
        const renderer = asRecord(value);
        if (!renderer) continue;
        let parsed: SubscriptionFeedItem | null = null;
        if (key === "videoRenderer") parsed = parseVideoRenderer(renderer, nowMs);
        else if (key === "gridVideoRenderer") parsed = parseGridVideoRenderer(renderer, nowMs);
        else if (key === "compactVideoRenderer") parsed = parseCompactVideoRenderer(renderer, nowMs);
        else if (key === "reelItemRenderer") parsed = parseReelItemRenderer(renderer, nowMs);
        else if (key === "shortsLockupViewModel") parsed = parseShortsLockupViewModel(renderer, nowMs);
        else parsed = parseMusicResponsiveListItemRenderer(renderer, nowMs);
        if (parsed) items.push(parsed);
        continue;
      }
      if (value !== null && typeof value === "object") visit(value);
    }
  };

  visit(root);
  return { items: finalizeFeedItems(items), continuation };
}

/**
 * Parses an InnerTube FEsubscriptions (or channel tab) response. Deduplicates
 * by videoId and sorts newest-first, preserving relative order for equal/zero
 * timestamps.
 */
export function parseSubscriptionsFeedResponse(
  json: unknown,
  nowMs: number = Date.now(),
): { items: SubscriptionFeedItem[]; continuation?: string } {
  const parsed = parseFeedJson(json, nowMs);
  const result: { items: SubscriptionFeedItem[]; continuation?: string } = {
    items: parsed.items,
  };
  if (parsed.continuation.length > 0) result.continuation = parsed.continuation;
  return result;
}

function decodeXmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (match, entity: string) => {
    const e = entity.toLowerCase();
    if (e === "amp") return "&";
    if (e === "lt") return "<";
    if (e === "gt") return ">";
    if (e === "quot") return '"';
    if (e === "apos") return "'";
    if (e.startsWith("#x")) {
      const code = Number.parseInt(e.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    }
    if (e.startsWith("#")) {
      const code = Number.parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    }
    return match;
  });
}

function stripCdata(input: string): string {
  return input.replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, "$1");
}

function readXmlTag(block: string, tagName: string): string {
  const lower = block;
  const openRe = new RegExp(`<${tagName}(?:\\s[^>]*)?>`, "i");
  const open = openRe.exec(lower);
  if (!open) return "";
  const afterOpen = block.slice(open.index + open[0].length);
  const closeRe = new RegExp(`</${tagName}>`, "i");
  const close = closeRe.exec(afterOpen);
  if (!close) return "";
  return stripCdata(afterOpen.slice(0, close.index)).trim();
}

function decodeXmlText(value: string): string {
  return cleanInline(decodeXmlEntities(stripCdata(value).replace(/<[^>]*>/g, "")), 800);
}

function formatCompactCount(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return "0";
  if (count < 1000) return String(Math.floor(count));
  const units: Array<{ value: number; suffix: string }> = [
    { value: 1_000_000_000, suffix: "B" },
    { value: 1_000_000, suffix: "M" },
    { value: 1_000, suffix: "K" },
  ];
  for (const unit of units) {
    if (count >= unit.value) {
      const scaled = count / unit.value;
      const rounded = Math.round(scaled * 10) / 10;
      const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
      return `${text}${unit.suffix}`;
    }
  }
  return String(Math.floor(count));
}

/**
 * Parses a YouTube Atom/RSS channel feed. Rejects DTD/entity declarations and
 * malformed XML without throwing; returns [] on any unsafe/invalid input.
 */
export function parseChannelRssXml(
  xml: string,
  fallbackChannelId?: string,
): SubscriptionFeedItem[] {
  if (typeof xml !== "string") return [];
  if (xml.length === 0 || xml.length > MAX_XML_LEN) return [];
  if (FORBIDDEN_XML_RE.test(xml)) return [];
  const fallbackId = cleanChannelId(fallbackChannelId);
  const items: SubscriptionFeedItem[] = [];
  const entryRe = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi;
  let match: RegExpExecArray | null = entryRe.exec(xml);
  while (match !== null) {
    const block = match[1];
    match = entryRe.exec(xml);
    const videoId = cleanVideoId(decodeXmlText(readXmlTag(block, "yt:videoId")));
    if (videoId.length === 0) continue;
    const rawChannelId = cleanChannelId(decodeXmlText(readXmlTag(block, "yt:channelId")));
    const channelId = rawChannelId || fallbackId;
    if (channelId.length === 0) continue;
    const title = decodeXmlText(readXmlTag(block, "title"));
    if (title.length === 0) continue;
    const authorBlock = /<author\b[^>]*>([\s\S]*?)<\/author>/i.exec(block);
    const authorName = authorBlock ? decodeXmlText(readXmlTag(authorBlock[1], "name")) : "";
    const publishedRaw = decodeXmlText(readXmlTag(block, "published"));
    const publishedAtMs = parseRelativeOrIsoTimestampMs(publishedRaw);
    const thumbMatch = /<media:thumbnail\b[^>]*\burl=["']([^"']+)["']/i.exec(block);
    const thumbnailUrl = thumbMatch
      ? sanitizeImageUrl(decodeXmlEntities(thumbMatch[1]))
      : undefined;
    const statsMatch = /<media:statistics\b[^>]*\bviews=["'](\d+)["']/i.exec(block);
    const views = statsMatch ? Number(statsMatch[1]) : 0;
    const viewCountText = views > 0 ? `${formatCompactCount(views)} views` : undefined;
    // RSS entries are plain uploads; duration is not present in the channel feed.
    const item = buildFeedItem({
      videoId,
      channelId,
      channelTitle: authorName || channelId,
      title,
      publishedAtMs,
      viewCountText,
      thumbnailUrl,
    });
    if (item) items.push(item);
  }
  return finalizeFeedItems(items);
}

function resolveFetch(fetchImpl: FetchLike | undefined): FetchLike | null {
  if (typeof fetchImpl === "function") return fetchImpl;
  if (typeof fetch === "function") return fetch;
  return null;
}

async function postInnertubeDirect(
  endpoint: string,
  body: Record<string, unknown>,
  fetchImpl: FetchLike | undefined,
  signal?: AbortSignal,
): Promise<JsonRecord> {
  const f = resolveFetch(fetchImpl);
  if (!f) throw new Error("fetch unavailable");
  const response = await f(`${WWW_ORIGIN}/youtubei/v1/${endpoint}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  });
  if (!response || !response.ok) {
    const status = response ? response.status : 0;
    throw new Error(`InnerTube ${endpoint} failed: HTTP ${status}`);
  }
  const json: unknown = await response.json();
  const rec = asRecord(json);
  if (!rec) throw new Error(`InnerTube ${endpoint} returned non-object JSON`);
  return rec;
}

function getTransport(
  fetchImpl: FetchLike | undefined,
): InnerTubeTransport | null {
  if (fetchImpl !== undefined) return null;
  return getInnerTubeTransport();
}

async function innerTubeRequest(
  endpoint: string,
  body: Record<string, unknown>,
  fetchImpl: FetchLike | undefined,
  signal?: AbortSignal,
): Promise<{ json: JsonRecord; usedTransport: boolean }> {
  const transport = getTransport(fetchImpl);
  if (transport) {
    const routed = await transport(endpoint, body, signal);
    const rec = asRecord(routed);
    if (!rec) throw new Error(`InnerTube ${endpoint} returned non-object JSON`);
    return { json: rec, usedTransport: true };
  }
  const json = await postInnertubeDirect(endpoint, body, fetchImpl, signal);
  return { json, usedTransport: false };
}

function clampLimit(value: unknown, fallback: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  const floored = Math.floor(value);
  if (floored <= 0) return 1;
  return Math.min(floored, max);
}

export interface FetchSubscriptionsFeedOptions {
  readonly continuation?: string;
  readonly channelIds?: readonly string[];
  readonly anonymousOnly?: boolean;
  readonly maxItems?: number;
  readonly fetchImpl?: typeof fetch;
  readonly signal?: AbortSignal;
  readonly nowMs?: number;
}

export interface FetchChannelRssFeedOptions {
  readonly maxPerChannel?: number;
  readonly fetchImpl?: typeof fetch;
  readonly signal?: AbortSignal;
}

export async function fetchChannelRssFeed(
  channelIds: readonly string[],
  options: FetchChannelRssFeedOptions = {},
): Promise<SubscriptionFeedResponse> {
  const opts = isRecord(options) ? options : {};
  const fetchImpl = (opts.fetchImpl as FetchLike | undefined) ?? undefined;
  const signal = opts.signal as AbortSignal | undefined;
  const maxPerChannel = clampLimit(opts.maxPerChannel, 15, 50);
  if (!Array.isArray(channelIds)) {
    return {
      ok: false,
      source: "empty",
      authenticated: false,
      items: [],
      error: "No channel ids provided",
    };
  }
  const ids: string[] = [];
  const seenIds = new Set<string>();
  for (const raw of channelIds) {
    const id = cleanChannelId(raw);
    if (id.length === 0) continue;
    const key = id.toLowerCase();
    if (seenIds.has(key)) continue;
    seenIds.add(key);
    ids.push(id);
    if (ids.length >= MAX_RSS_CHANNELS) break;
  }
  if (ids.length === 0) {
    return {
      ok: false,
      source: "empty",
      authenticated: false,
      items: [],
      error: "No valid channel ids",
    };
  }
  const f = resolveFetch(fetchImpl);
  if (!f) {
    return {
      ok: false,
      source: "rss",
      authenticated: false,
      items: [],
      error: "fetch unavailable",
    };
  }

  const results = await Promise.allSettled(
    ids.map(async (channelId): Promise<SubscriptionFeedItem[]> => {
      const url = `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelId)}`;
      const response = await f(url, {
        method: "GET",
        headers: { Accept: "application/atom+xml, application/xml, text/xml" },
        ...(signal ? { signal } : {}),
      });
      if (!response || !response.ok) {
        throw new Error(`Channel RSS failed: HTTP ${response ? response.status : 0}`);
      }
      const xml = await response.text();
      return parseChannelRssXml(xml, channelId).slice(0, maxPerChannel);
    }),
  );

  let successCount = 0;
  let lastError = "";
  const combined: SubscriptionFeedItem[] = [];
  for (const result of results) {
    if (result.status === "fulfilled") {
      successCount += 1;
      for (const item of result.value) combined.push(item);
    } else {
      lastError = safeError(result.reason);
    }
  }
  if (successCount === 0) {
    const response: SubscriptionFeedResponse = {
      ok: false,
      source: "rss",
      authenticated: false,
      items: [],
      error: lastError || "Failed to load channel feeds",
    };
    return response;
  }
  const items = finalizeFeedItems(combined).slice(0, MAX_FEED_ITEMS * MAX_RSS_CHANNELS);
  return {
    ok: true,
    source: "rss",
    authenticated: false,
    items,
  };
}

export async function fetchSubscriptionsFeed(
  options: FetchSubscriptionsFeedOptions = {},
): Promise<SubscriptionFeedResponse> {
  const opts = isRecord(options) ? options : {};
  const fetchImpl = (opts.fetchImpl as FetchLike | undefined) ?? undefined;
  const signal = opts.signal as AbortSignal | undefined;
  const nowMs =
    typeof opts.nowMs === "number" && Number.isFinite(opts.nowMs) ? opts.nowMs : Date.now();
  const maxItems = clampLimit(opts.maxItems, DEFAULT_FEED_ITEMS, MAX_FEED_ITEMS);
  const anonymousOnly = opts.anonymousOnly === true;
  const channelIds = Array.isArray(opts.channelIds)
    ? (opts.channelIds as readonly string[])
    : [];
  const continuation = typeof opts.continuation === "string" ? opts.continuation.trim() : "";
  const hasChannelIds = channelIds.some((id) => cleanChannelId(id).length > 0);

  if (signal?.aborted) {
    return {
      ok: false,
      source: "empty",
      authenticated: false,
      items: [],
      error: "Request aborted",
    };
  }

  let innertubeError = "";
  if (!anonymousOnly) {
    try {
      const body: Record<string, unknown> = {
        context: { client: WEB_CLIENT },
        browseId: "FEsubscriptions",
      };
      if (continuation.length > 0 && continuation.length <= 4096) {
        body.continuation = continuation;
      }
      const { json, usedTransport } = await innerTubeRequest("browse", body, fetchImpl, signal);
      const parsed = parseSubscriptionsFeedResponse(json, nowMs);
      if (parsed.items.length > 0) {
        const response: SubscriptionFeedResponse = {
          ok: true,
          source: "innertube",
          authenticated: usedTransport,
          items: parsed.items.slice(0, maxItems),
          ...(parsed.continuation !== undefined ? { continuation: parsed.continuation } : {}),
        };
        return response;
      }
      if (!hasChannelIds) {
        const response: SubscriptionFeedResponse = {
          ok: true,
          source: "innertube",
          authenticated: usedTransport,
          items: [],
          ...(parsed.continuation !== undefined ? { continuation: parsed.continuation } : {}),
        };
        return response;
      }
      // Empty authenticated feed with RSS channel ids available: fall through.
    } catch (error) {
      const message = safeError(error);
      innertubeError = message;
      if (!hasChannelIds) {
        return {
          ok: false,
          source: "empty",
          authenticated: false,
          items: [],
          error: message,
        };
      }
    }
  }

  if (hasChannelIds) {
    const rss = await fetchChannelRssFeed(channelIds, {
      maxPerChannel: maxItems,
      fetchImpl,
      signal,
    });
    if (rss.ok) {
      return {
        ok: true,
        source: "rss",
        authenticated: false,
        items: rss.items.slice(0, maxItems),
      };
    }
    return {
      ok: false,
      source: "rss",
      authenticated: false,
      items: [],
      error: rss.error ?? (innertubeError || "Failed to load subscriptions"),
    };
  }

  return {
    ok: false,
    source: "empty",
    authenticated: false,
    items: [],
    error: innertubeError || (anonymousOnly ? "Anonymous subscriptions unavailable" : "No subscriptions available"),
  };
}

interface HeaderCandidate {
  pageHeader?: JsonRecord;
  c4Header?: JsonRecord;
  metadata?: JsonRecord;
}

function findHeaderCandidate(json: unknown): HeaderCandidate {
  const found: HeaderCandidate = {};
  const visit = (node: unknown): void => {
    const rec = asRecord(node);
    if (!rec) {
      if (Array.isArray(node)) for (const entry of node) visit(entry);
      return;
    }
    if (!found.pageHeader) {
      const header = asRecord(rec.pageHeaderViewModel);
      if (header) found.pageHeader = header;
    }
    if (!found.c4Header) {
      const header = asRecord(rec.c4TabbedHeaderRenderer);
      if (header) found.c4Header = header;
    }
    if (!found.metadata) {
      const metadata = asRecord(rec.channelMetadataRenderer);
      if (metadata) found.metadata = metadata;
    }
    if (found.pageHeader && found.c4Header && found.metadata) return;
    for (const value of Object.values(rec)) {
      if (value !== null && typeof value === "object") visit(value);
    }
  };
  visit(json);
  return found;
}

function collectHeaderRuns(candidate: HeaderCandidate): string[] {
  const runs: string[] = [];
  const pushFromText = (node: unknown): void => {
    const rec = asRecord(node);
    if (!rec) return;
    if (typeof rec.content === "string") runs.push(rec.content);
    if (typeof rec.simpleText === "string") runs.push(rec.simpleText);
    for (const run of asArray(rec.runs)) {
      const r = asRecord(run);
      if (r && typeof r.text === "string") runs.push(r.text);
    }
  };
  const meta = asRecord(candidate.pageHeader?.metadata);
  const contentMeta = asRecord(meta?.contentMetadataViewModel);
  for (const row of asArray(contentMeta?.metadataRows)) {
    const rowRec = asRecord(row);
    for (const part of asArray(rowRec?.metadataParts)) {
      const partRec = asRecord(part);
      pushFromText(partRec?.text);
    }
  }
  pushFromText(candidate.pageHeader?.title);
  pushFromText(candidate.c4Header?.title);
  pushFromText(candidate.metadata?.title);
  return runs;
}

function parseHeaderInfo(
  json: unknown,
  fallbackChannelId: string,
): ChannelHeaderInfo | undefined {
  const candidate = findHeaderCandidate(json);
  if (!candidate.pageHeader && !candidate.c4Header && !candidate.metadata) return undefined;
  const header = candidate.pageHeader ?? {};
  const c4 = candidate.c4Header ?? {};
  const metadata = candidate.metadata ?? {};
  const runs = collectHeaderRuns(candidate);
  const channelId =
    cleanChannelId(c4.channelId) ||
    cleanChannelId(metadata.externalId) ||
    cleanChannelId(header.channelId) ||
    fallbackChannelId;
  const title =
    cleanInline(readText(header.title), 200) ||
    cleanInline(readText(c4.title), 200) ||
    cleanInline(readText(metadata.title), 200) ||
    cleanInline(runs[0], 200) ||
    channelId;
  const handleRun = runs.find((r) => /@[A-Za-z0-9_.-]{1,60}/.test(r));
  let handle = "";
  if (handleRun) {
    const m = /(@[A-Za-z0-9_.-]{1,60})/.exec(handleRun);
    handle = m ? m[1] : "";
  }
  if (handle.length === 0) {
    const c4Handle = cleanInline(readText(c4.channelHandleText), 80);
    if (c4Handle.length > 0) handle = c4Handle;
    const metadataUrl = cleanInline(asString(metadata.vanityChannelUrl), 200);
    const urlMatch = /\/@([A-Za-z0-9_.-]{1,60})/.exec(metadataUrl);
    if (handle.length === 0 && urlMatch) handle = `@${urlMatch[1]}`;
  }
  const subscriberRun = runs.find((r) => /subscriber|\bsubs\b/i.test(r));
  const subscriberCountText =
    cleanInline(readText(c4.subscriberCountText), 80) ||
    cleanInline(readText(header.subscriberCountText), 80) ||
    cleanInline(readText(metadata.subscriberCountText), 80) ||
    cleanInline(subscriberRun ?? "", 80);
  const description =
    cleanInline(readText(metadata.description), 800) ||
    cleanInline(readText(c4.description), 800) ||
    cleanInline(readText(header.description), 800);
  const avatarUrl =
    pickThumbnailUrl(c4.avatar) ??
    pickThumbnailUrl(header.avatar) ??
    pickThumbnailUrl(metadata.avatar) ??
    pickThumbnailUrl(asRecord(header.avatar)?.image);
  const bannerUrl =
    pickThumbnailUrl(c4.banner) ?? pickThumbnailUrl(header.banner) ?? pickThumbnailUrl(metadata.banner);
  const subscribeRenderer = asRecord(c4.subscribeButton);
  const subscribeButton = asRecord(subscribeRenderer?.subscribeButtonRenderer);
  const subscribed =
    typeof subscribeButton?.subscribed === "boolean"
      ? subscribeButton.subscribed
      : typeof c4.subscribed === "boolean"
        ? c4.subscribed
        : undefined;
  const info: {
    channelId: string;
    title: string;
    handle?: string;
    subscriberCountText?: string;
    description?: string;
    avatarUrl?: string;
    bannerUrl?: string;
    subscribed?: boolean;
  } = { channelId, title };
  if (handle.length > 0) info.handle = handle;
  if (subscriberCountText.length > 0) info.subscriberCountText = subscriberCountText;
  if (description.length > 0) info.description = description;
  if (avatarUrl !== undefined) info.avatarUrl = avatarUrl;
  if (bannerUrl !== undefined) info.bannerUrl = bannerUrl;
  if (subscribed !== undefined) info.subscribed = subscribed;
  return info;
}

interface ParsedPlaylists {
  playlists: ChannelPlaylistItem[];
  continuation: string;
}

function parseChannelPlaylists(json: unknown): ParsedPlaylists {
  const root = asRecord(json);
  if (!root) return { playlists: [], continuation: "" };
  const playlists: ChannelPlaylistItem[] = [];
  const seen = new Set<string>();
  let continuation = "";
  const push = (item: ChannelPlaylistItem | null): void => {
    if (!item) return;
    if (seen.has(item.playlistId)) return;
    seen.add(item.playlistId);
    playlists.push(item);
  };

  const visit = (node: unknown): void => {
    const rec = asRecord(node);
    if (!rec) {
      if (Array.isArray(node)) for (const entry of node) visit(entry);
      return;
    }
    if (continuation.length === 0) {
      const command = asRecord(rec.continuationCommand);
      const token = asString(command?.token).trim();
      if (token.length > 0 && token.length <= 4096) continuation = token;
    }
    for (const key of Object.keys(rec)) {
      const value = rec[key];
      if (key === "gridPlaylistRenderer" || key === "playlistRenderer") {
        const r = asRecord(value);
        if (!r) continue;
        const playlistId =
          cleanVideoId(asString(r.playlistId)) ||
          cleanChannelId(asString(asRecord(asRecord(r.navigationEndpoint)?.browseEndpoint)?.browseId));
        const title = readText(r.title);
        const videoCountText = readText(r.videoCountText) || readText(r.videoCountShortText);
        const thumbnailUrl =
          pickThumbnailUrl(r.thumbnail) ??
          pickThumbnailUrl(
            asRecord(asArray(r.thumbnailRenderer ? [r.thumbnailRenderer] : [])[0]),
          ) ??
          pickThumbnailUrl(asRecord(asRecord(r.thumbnailRenderer)?.playlistVideoThumbnailRenderer)?.thumbnail) ??
          pickThumbnailUrl(r.thumbnails);
        push(
          playlistId && title
            ? {
                playlistId,
                title: cleanInline(title, 300),
                ...(videoCountText.length > 0 ? { videoCountText: cleanInline(videoCountText, 60) } : {}),
                ...(thumbnailUrl !== undefined ? { thumbnailUrl } : {}),
              }
            : null,
        );
        continue;
      }
      if (key === "lockupViewModel") {
        const r = asRecord(value);
        if (!r) continue;
        const contentType = asString(r.contentType);
        const contentId = asString(r.contentId);
        const metadataRec = asRecord(r.metadata);
        const lockupMeta = asRecord(metadataRec?.lockupMetadataViewModel);
        const title = readText(lockupMeta?.title);
        const isPlaylist =
          contentType === "LOCKUP_CONTENT_TYPE_PLAYLIST" ||
          contentType === "PLAYLIST" ||
          contentId.startsWith("PL");
        if (!isPlaylist) continue;
        const playlistId = cleanVideoId(contentId);
        if (playlistId.length === 0 || title.length === 0) continue;
        const imageSources = asArray(
          asRecord(
            asRecord(
              asRecord(asRecord(r.contentImage)?.thumbnailViewModel)?.thumbnailViewModel,
            )?.image,
          )?.sources,
        );
        let thumbnailUrl: string | undefined;
        for (const src of imageSources) {
          const s = asRecord(src);
          const candidate = sanitizeImageUrl(s?.url);
          if (candidate !== undefined) thumbnailUrl = candidate;
        }
        const metaTexts = asArray(lockupMeta?.metadata);
        let videoCountText = "";
        for (const m of metaTexts) {
          const metaRec = asRecord(m);
          const contentMeta = asRecord(metaRec?.contentMetadataViewModel);
          const rowTexts: string[] = [];
          for (const row of asArray(contentMeta?.metadataRows)) {
            for (const part of asArray(asRecord(row)?.metadataParts)) {
              const text = readText(asRecord(part)?.text);
              if (text.length > 0) rowTexts.push(text);
            }
          }
          if (rowTexts.length > 0) {
            const joined = rowTexts.join(" ");
            const parts = joined.split(" \u2022 ");
            videoCountText = parts[0] ?? joined;
            break;
          }
        }
        push({
          playlistId,
          title: cleanInline(title, 300),
          ...(videoCountText.length > 0 ? { videoCountText: cleanInline(videoCountText, 60) } : {}),
          ...(thumbnailUrl !== undefined ? { thumbnailUrl } : {}),
        });
        continue;
      }
      if (value !== null && typeof value === "object") visit(value);
    }
  };
  visit(root);
  return { playlists, continuation };
}

interface ParsedCommunity {
  posts: ChannelCommunityPost[];
  continuation: string;
}

function parseChannelCommunity(json: unknown): ParsedCommunity {
  const root = asRecord(json);
  if (!root) return { posts: [], continuation: "" };
  const posts: ChannelCommunityPost[] = [];
  const seen = new Set<string>();
  let continuation = "";
  const visit = (node: unknown): void => {
    const rec = asRecord(node);
    if (!rec) {
      if (Array.isArray(node)) for (const entry of node) visit(entry);
      return;
    }
    if (continuation.length === 0) {
      const command = asRecord(rec.continuationCommand);
      const token = asString(command?.token).trim();
      if (token.length > 0 && token.length <= 4096) continuation = token;
    }
    for (const key of Object.keys(rec)) {
      const value = rec[key];
      if (key === "backstagePostRenderer" || key === "postRenderer") {
        const r = asRecord(value);
        if (!r) continue;
        const postId = cleanInline(asString(r.postId), 128);
        if (postId.length === 0 || seen.has(postId)) continue;
        const authorName = cleanInline(readText(r.authorText), 200) || cleanInline(r.authorName, 200);
        const contentText = readText(r.contentText) || readText(asRecord(r.backstagePostRenderer)?.contentText);
        if (contentText.length === 0) continue;
        const publishedText = cleanInline(readText(r.publishedTimeText), 80);
        const voteCountText = cleanInline(readText(r.voteCount) || readText(r.likeCount), 60);
        let replyCountText = cleanInline(readText(r.replyCount), 60);
        if (replyCountText.length === 0) {
          for (const action of asArray(r.actionButtons)) {
            const ab = asRecord(asRecord(action)?.buttonRenderer);
            const text = readText(ab?.text);
            if (/comment|repl/i.test(text)) {
              replyCountText = cleanInline(text, 60);
              break;
            }
          }
        }
        let thumbnailUrl: string | undefined;
        for (const attachment of asArray(r.backstageAttachment)) {
          const att = asRecord(attachment);
          thumbnailUrl =
            pickThumbnailUrl(asRecord(att?.backstageImageRenderer)?.image) ??
            pickThumbnailUrl(asRecord(att?.videoRenderer)?.thumbnail) ??
            pickThumbnailUrl(att?.postMultiImageRenderer);
          if (thumbnailUrl !== undefined) break;
        }
        if (thumbnailUrl === undefined) thumbnailUrl = pickThumbnailUrl(r.thumbnail);
        seen.add(postId);
        posts.push({
          postId,
          authorName: authorName || "Unknown",
          contentText: cleanInline(contentText, 2000),
          ...(publishedText.length > 0 ? { publishedText } : {}),
          ...(voteCountText.length > 0 ? { voteCountText } : {}),
          ...(replyCountText.length > 0 ? { replyCountText } : {}),
          ...(thumbnailUrl !== undefined ? { thumbnailUrl } : {}),
        });
        continue;
      }
      if (value !== null && typeof value === "object") visit(value);
    }
  };
  visit(root);
  return { posts, continuation };
}

export interface FetchChannelTabOptions {
  readonly continuation?: string;
  readonly fetchImpl?: typeof fetch;
  readonly signal?: AbortSignal;
  readonly nowMs?: number;
}

export async function fetchChannelTab(
  channelId: string,
  tab: ChannelTabId,
  options: FetchChannelTabOptions = {},
): Promise<ChannelTabResponse> {
  const safeChannel = cleanChannelId(channelId);
  const safeTab = CHANNEL_TABS.includes(tab) ? tab : null;
  const baseResponse = (): { ok: false; channelId: string; tab: ChannelTabId; items: SubscriptionFeedItem[] } => ({
    ok: false,
    channelId: safeChannel,
    tab: safeTab ?? "videos",
    items: [],
  });
  if (safeChannel.length === 0) {
    return { ...baseResponse(), error: "Invalid channel id" };
  }
  if (!safeTab) {
    return { ...baseResponse(), error: "Unsupported channel tab" };
  }
  const opts = isRecord(options) ? options : {};
  const fetchImpl = (opts.fetchImpl as FetchLike | undefined) ?? undefined;
  const signal = opts.signal as AbortSignal | undefined;
  const nowMs =
    typeof opts.nowMs === "number" && Number.isFinite(opts.nowMs) ? opts.nowMs : Date.now();
  const continuation = typeof opts.continuation === "string" ? opts.continuation.trim() : "";
  if (signal?.aborted) {
    return { ...baseResponse(), error: "Request aborted" };
  }

  const body: Record<string, unknown> = {
    context: { client: WEB_CLIENT },
    browseId: safeChannel,
    params: CHANNEL_TAB_PARAMS[safeTab],
  };
  if (continuation.length > 0 && continuation.length <= 4096) {
    body.continuation = continuation;
  }

  let json: JsonRecord;
  try {
    try {
      const result = await innerTubeRequest("browse", body, fetchImpl, signal);
      json = result.json;
    } catch (error) {
      const message = safeError(error);
      if (!isAuthError(message) || signal?.aborted) throw error;
      json = await postInnertubeDirect("browse", body, fetchImpl, signal);
    }
  } catch (error) {
    return { ...baseResponse(), error: safeError(error) };
  }

  const header = parseHeaderInfo(json, safeChannel);
  if (safeTab === "playlists") {
    const parsed = parseChannelPlaylists(json);
    return {
      ok: true,
      channelId: safeChannel,
      tab: safeTab,
      ...(header !== undefined ? { header } : {}),
      items: [],
      playlists: parsed.playlists,
      ...(parsed.continuation.length > 0 ? { continuation: parsed.continuation } : {}),
    };
  }
  if (safeTab === "community") {
    const parsed = parseChannelCommunity(json);
    return {
      ok: true,
      channelId: safeChannel,
      tab: safeTab,
      ...(header !== undefined ? { header } : {}),
      items: [],
      communityPosts: parsed.posts,
      ...(parsed.continuation.length > 0 ? { continuation: parsed.continuation } : {}),
    };
  }
  const feed = parseSubscriptionsFeedResponse(json, nowMs);
  const items = feed.items.map((item) =>
    safeTab === "shorts" && item.isShort !== true ? { ...item, isShort: true } : item,
  );
  return {
    ok: true,
    channelId: safeChannel,
    tab: safeTab,
    ...(header !== undefined ? { header } : {}),
    items,
    ...(feed.continuation !== undefined ? { continuation: feed.continuation } : {}),
  };
}

export interface SubscriptionMutationOptions {
  readonly fetchImpl?: typeof fetch;
  readonly signal?: AbortSignal;
}

async function mutateSubscription(
  endpoint: "subscription/subscribe" | "subscription/unsubscribe",
  channelId: string,
  options: SubscriptionMutationOptions,
  successSubscribed: boolean,
  failureSubscribed: boolean,
): Promise<{ ok: boolean; subscribed: boolean; error?: string }> {
  const safeChannel = cleanChannelId(channelId);
  if (safeChannel.length === 0) {
    return { ok: false, subscribed: failureSubscribed, error: "Invalid channel id" };
  }
  const opts = isRecord(options) ? options : {};
  const fetchImpl = (opts.fetchImpl as FetchLike | undefined) ?? undefined;
  const signal = opts.signal as AbortSignal | undefined;
  if (signal?.aborted) {
    return { ok: false, subscribed: failureSubscribed, error: "Request aborted" };
  }
  try {
    const body = {
      context: { client: WEB_CLIENT },
      channelIds: [safeChannel],
    };
    const transport = getTransport(fetchImpl);
    let json: JsonRecord;
    if (transport) {
      const routed = await transport(endpoint, body, signal);
      const rec = asRecord(routed);
      if (!rec) throw new Error("InnerTube returned non-object JSON");
      json = rec;
    } else {
      json = await postInnertubeDirect(endpoint, body, fetchImpl, signal);
    }
    const errorField = asRecord(json.error);
    if (errorField && (asString(errorField.status).length > 0 || asString(errorField.message).length > 0)) {
      const status = cleanInline(asString(errorField.status), 80) || "error";
      return {
        ok: false,
        subscribed: failureSubscribed,
        error: cleanInline(asString(errorField.message) || `Subscription failed: ${status}`, 200),
      };
    }
    return { ok: true, subscribed: successSubscribed };
  } catch (error) {
    return { ok: false, subscribed: failureSubscribed, error: safeError(error) };
  }
}

export async function subscribeChannel(
  channelId: string,
  options: SubscriptionMutationOptions = {},
): Promise<{ ok: boolean; subscribed: boolean; error?: string }> {
  return mutateSubscription("subscription/subscribe", channelId, options, true, false);
}

export async function unsubscribeChannel(
  channelId: string,
  options: SubscriptionMutationOptions = {},
): Promise<{ ok: boolean; subscribed: boolean; error?: string }> {
  return mutateSubscription("subscription/unsubscribe", channelId, options, false, true);
}

// Pure Preet desktop subscription import/export helpers.
// Zero "nsh" imports, zero node imports, zero runtime traps on untrusted input.
// Supports NewPipe / YouTube Takeout OPML & JSON plus the Preet JSON envelope.

export const SUBSCRIPTIONS_EXPORT_SCHEMA = "preet.subscriptions.v1";
export const SUBSCRIPTIONS_EXPORT_VERSION = 1;
export const MAX_SUBSCRIPTIONS_IMPORT_BYTES = 2 * 1024 * 1024;
export const MAX_SUBSCRIPTIONS_COUNT = 5000;

export type SubscriptionSource = "opml" | "newpipe_json" | "takeout_json" | "preet_json";

export type SubscriptionFormat = SubscriptionSource;

export interface SubscriptionEntry {
  readonly channelId: string;
  readonly title: string;
  readonly url?: string;
  readonly rssUrl?: string;
  readonly source?: SubscriptionSource;
  readonly addedAtMs?: number;
}

export type SubscriptionImportResult =
  | {
      readonly ok: true;
      readonly format: SubscriptionFormat;
      readonly subscriptions: readonly SubscriptionEntry[];
      readonly skipped: number;
      readonly duplicates: number;
      readonly truncated: boolean;
    }
  | {
      readonly ok: false;
      readonly error: string;
    };

const MAX_URL_LEN = 2048;
const MAX_TITLE_LEN = 300;
const MAX_APP_VERSION_LEN = 64;
const MAX_NUMERIC_ENTITY_DIGITS = 7;
const DEFAULT_OPML_TITLE = "Preet Subscriptions";
const DEFAULT_APP_VERSION = "0.27.0";
const CHANNEL_URL_BASE = "https://www.youtube.com/channel/";
const RSS_URL_BASE = "https://www.youtube.com/feeds/videos.xml?channel_id=";

const STRICT_CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;
const SAFE_CHANNEL_TOKEN = /^[A-Za-z0-9_-]{4,64}$/;
const YOUTUBE_HOSTS: ReadonlySet<string> = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "www.music.youtube.com",
]);
const XML_ENTITY = /&(?:(amp|lt|gt|quot|apos)|#([0-9]{1,7})|#[xX]([0-9A-Fa-f]{1,6}));/g;
const textEncoder = new TextEncoder();

function isSubscriptionSource(value: unknown): value is SubscriptionSource {
  return (
    value === "opml" ||
    value === "newpipe_json" ||
    value === "takeout_json" ||
    value === "preet_json"
  );
}

function isXmlWhitespace(ch: string | undefined): boolean {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r";
}

function cleanText(value: unknown, maxLen: number): string {
  if (typeof value !== "string") return "";
  let out = "";
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (
      code === 0 ||
      code === 0x7f ||
      (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d)
    ) {
      continue;
    }
    out += value[i];
  }
  out = out.replace(/[\t\n\r]+/g, " ").replace(/\s+/g, " ").trim();
  if (out.length > maxLen) {
    out = out.slice(0, maxLen);
    const last = out.charCodeAt(out.length - 1);
    if (last >= 0xd800 && last <= 0xdbff) out = out.slice(0, -1);
    out = out.trim();
  }
  return out;
}

function canonicalChannelUrl(channelId: string): string {
  return CHANNEL_URL_BASE + encodeURIComponent(channelId);
}

function canonicalRssUrl(channelId: string): string {
  return RSS_URL_BASE + encodeURIComponent(channelId);
}

function checkPayload(text: unknown): string | null {
  if (typeof text !== "string") return "Subscriptions input must be a string";
  if (text.length > MAX_SUBSCRIPTIONS_IMPORT_BYTES) {
    return `Subscriptions import exceeds maximum size of ${MAX_SUBSCRIPTIONS_IMPORT_BYTES} bytes`;
  }
  let bytes: number;
  try {
    bytes = textEncoder.encode(text).length;
  } catch {
    return "Subscriptions input could not be read";
  }
  if (bytes > MAX_SUBSCRIPTIONS_IMPORT_BYTES) {
    return `Subscriptions import exceeds maximum size of ${MAX_SUBSCRIPTIONS_IMPORT_BYTES} bytes`;
  }
  return null;
}

export function escapeXml(value: string): string {
  const input = typeof value === "string" ? value : "";
  let out = "";
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code === 0x26) {
      out += "&amp;";
    } else if (code === 0x3c) {
      out += "&lt;";
    } else if (code === 0x3e) {
      out += "&gt;";
    } else if (code === 0x22) {
      out += "&quot;";
    } else if (code === 0x27) {
      out += "&apos;";
    } else if (code === 0x7f || (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d)) {
      continue;
    } else {
      out += input[i];
    }
  }
  return out;
}

function isValidXmlCodePoint(code: number): boolean {
  if (code === 0x09 || code === 0x0a || code === 0x0d) return true;
  if (code >= 0x20 && code <= 0xd7ff) return code !== 0x7f;
  if (code >= 0xe000 && code <= 0xfffd) return true;
  if (code >= 0x10000 && code <= 0x10ffff) return true;
  return false;
}

export function unescapeXml(value: string): string {
  const input = typeof value === "string" ? value : "";
  return input.replace(XML_ENTITY, (match: string, named?: string, dec?: string, hex?: string) => {
    if (typeof named === "string") {
      if (named === "amp") return "&";
      if (named === "lt") return "<";
      if (named === "gt") return ">";
      if (named === "quot") return '"';
      if (named === "apos") return "'";
      return match;
    }
    if (typeof dec === "string" && dec.length > 0 && dec.length <= MAX_NUMERIC_ENTITY_DIGITS) {
      const code = Number.parseInt(dec, 10);
      if (Number.isInteger(code) && isValidXmlCodePoint(code)) {
        return String.fromCodePoint(code);
      }
      return match;
    }
    if (typeof hex === "string" && hex.length > 0) {
      const code = Number.parseInt(hex, 16);
      if (Number.isInteger(code) && isValidXmlCodePoint(code)) {
        return String.fromCodePoint(code);
      }
      return match;
    }
    return match;
  });
}

function isBareChannelId(value: string): boolean {
  if (value.length < 4 || value.length > 64) return false;
  return STRICT_CHANNEL_ID.test(value) || SAFE_CHANNEL_TOKEN.test(value);
}

export function extractChannelIdFromUrl(url: string): string | null {
  if (typeof url !== "string") return null;
  const value = url.trim();
  if (value.length === 0 || value.length > MAX_URL_LEN) return null;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) return null;
  }
  if (STRICT_CHANNEL_ID.test(value)) return value;
  if (!value.includes("://") && !value.startsWith("//")) {
    return isBareChannelId(value) ? value : null;
  }
  if (value.includes("..")) return null;
  if (/%2e/i.test(value)) return null;
  const withScheme = value.startsWith("//") ? `https:${value}` : value;
  if (!/^https?:\/\//i.test(withScheme)) return null;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  const host = parsed.hostname.toLowerCase();
  if (!YOUTUBE_HOSTS.has(host)) return null;
  const queryId = parsed.searchParams.get("channel_id");
  if (queryId !== null) {
    const trimmed = queryId.trim();
    if (STRICT_CHANNEL_ID.test(trimmed)) return trimmed;
  }
  const segments = parsed.pathname.split("/").filter((segment) => segment.length > 0);
  if (segments.length >= 2 && segments[0].toLowerCase() === "channel") {
    const candidate = segments[1] ?? "";
    if (STRICT_CHANNEL_ID.test(candidate)) return candidate;
  }
  return null;
}

function makeEntry(
  channelId: string,
  rawTitle: string,
  source?: SubscriptionSource,
  addedAtMs?: number,
): SubscriptionEntry {
  const cleaned = cleanText(rawTitle, MAX_TITLE_LEN);
  const entry: {
    channelId: string;
    title: string;
    url: string;
    rssUrl: string;
    source?: SubscriptionSource;
    addedAtMs?: number;
  } = {
    channelId,
    title: cleaned.length > 0 ? cleaned : channelId,
    url: canonicalChannelUrl(channelId),
    rssUrl: canonicalRssUrl(channelId),
  };
  if (source !== undefined) entry.source = source;
  if (addedAtMs !== undefined) entry.addedAtMs = addedAtMs;
  return entry;
}

function normalizeAddedAt(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return undefined;
  return Math.floor(value);
}

function mergeEntries(
  existing: SubscriptionEntry,
  channelId: string,
  incomingTitle: string,
  incomingSource: SubscriptionSource | undefined,
  incomingAddedAtMs: number | undefined,
): SubscriptionEntry {
  let title = existing.title;
  if (existing.title === existing.channelId && incomingTitle.length > 0 && incomingTitle !== channelId) {
    title = incomingTitle;
  } else if (title.length === 0) {
    title = incomingTitle;
  }
  const source = existing.source ?? incomingSource;
  let addedAtMs: number | undefined;
  if (existing.addedAtMs !== undefined && incomingAddedAtMs !== undefined) {
    addedAtMs = Math.min(existing.addedAtMs, incomingAddedAtMs);
  } else {
    addedAtMs = existing.addedAtMs ?? incomingAddedAtMs;
  }
  return makeEntry(existing.channelId, title, source, addedAtMs);
}

function compareEntries(a: SubscriptionEntry, b: SubscriptionEntry): number {
  const titleA = a.title.toLowerCase();
  const titleB = b.title.toLowerCase();
  if (titleA < titleB) return -1;
  if (titleA > titleB) return 1;
  const idA = a.channelId.toLowerCase();
  const idB = b.channelId.toLowerCase();
  if (idA < idB) return -1;
  if (idA > idB) return 1;
  if (a.channelId < b.channelId) return -1;
  if (a.channelId > b.channelId) return 1;
  return 0;
}

interface DedupeStats {
  readonly subscriptions: readonly SubscriptionEntry[];
  readonly duplicates: number;
  readonly truncated: boolean;
}

function normalizeLimit(max: number): number {
  if (typeof max !== "number" || !Number.isFinite(max) || max < 0) return MAX_SUBSCRIPTIONS_COUNT;
  return Math.floor(max);
}

function dedupeWithStats(entries: readonly SubscriptionEntry[], max: number): DedupeStats {
  const limit = normalizeLimit(max);
  const map = new Map<string, SubscriptionEntry>();
  const list: readonly SubscriptionEntry[] = Array.isArray(entries) ? entries : [];
  let duplicates = 0;
  for (let i = 0; i < list.length; i += 1) {
    const raw = list[i];
    if (!raw || typeof raw !== "object") continue;
    const channelIdRaw = (raw as { channelId?: unknown }).channelId;
    if (typeof channelIdRaw !== "string") continue;
    const channelId = extractChannelIdFromUrl(channelIdRaw);
    if (!channelId) continue;
    const title = cleanText((raw as { title?: unknown }).title, MAX_TITLE_LEN);
    const addedAtMs = normalizeAddedAt((raw as { addedAtMs?: unknown }).addedAtMs);
    const sourceRaw = (raw as { source?: unknown }).source;
    const source = isSubscriptionSource(sourceRaw) ? sourceRaw : undefined;
    const key = channelId.toLowerCase();
    const existing = map.get(key);
    if (existing !== undefined) {
      duplicates += 1;
      map.set(key, mergeEntries(existing, channelId, title, source, addedAtMs));
    } else {
      map.set(key, makeEntry(channelId, title, source, addedAtMs));
    }
  }
  const sorted = Array.from(map.values()).sort(compareEntries);
  const truncated = sorted.length > limit;
  return {
    subscriptions: truncated ? sorted.slice(0, limit) : sorted,
    duplicates,
    truncated,
  };
}

export function dedupeSubscriptions(
  entries: readonly SubscriptionEntry[],
  max: number = MAX_SUBSCRIPTIONS_COUNT,
): readonly SubscriptionEntry[] {
  return dedupeWithStats(entries, max).subscriptions;
}

function normalizeExportTime(ms: unknown): number {
  if (typeof ms === "number" && Number.isFinite(ms) && ms >= 0) return Math.floor(ms);
  return Date.now();
}

export function exportSubscriptionsOpml(
  subscriptions: readonly SubscriptionEntry[],
  options?: { readonly title?: string; readonly exportedAtMs?: number },
): string {
  const list = dedupeSubscriptions(subscriptions);
  const title = cleanText(options?.title, 200) || DEFAULT_OPML_TITLE;
  const exportedAtMs = normalizeExportTime(options?.exportedAtMs);
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    "  <head>",
    `    <title>${escapeXml(title)}</title>`,
    `    <dateCreated>${escapeXml(new Date(exportedAtMs).toUTCString())}</dateCreated>`,
    "  </head>",
    "  <body>",
  ];
  for (const entry of list) {
    const text = escapeXml(entry.title);
    lines.push(
      `    <outline text="${text}" title="${text}" type="rss" xmlUrl="${escapeXml(canonicalRssUrl(entry.channelId))}" htmlUrl="${escapeXml(canonicalChannelUrl(entry.channelId))}"/>`,
    );
  }
  lines.push("  </body>", "</opml>");
  return lines.join("\n") + "\n";
}

function parseOutlineTags(xml: string): Array<Record<string, string>> {
  const result: Array<Record<string, string>> = [];
  const lower = xml.toLowerCase();
  let index = 0;
  while (index < xml.length) {
    const found = lower.indexOf("<outline", index);
    if (found < 0) break;
    let cursor = found + "<outline".length;
    const nextChar = xml[cursor];
    if (
      nextChar !== undefined &&
      !isXmlWhitespace(nextChar) &&
      nextChar !== ">" &&
      nextChar !== "/"
    ) {
      index = cursor;
      continue;
    }
    const attrs = Object.create(null) as Record<string, string>;
    while (cursor < xml.length) {
      while (cursor < xml.length && isXmlWhitespace(xml[cursor])) cursor += 1;
      const ch = xml[cursor];
      if (ch === undefined) break;
      if (ch === ">") {
        cursor += 1;
        break;
      }
      if (ch === "/") {
        if (xml[cursor + 1] === ">") {
          cursor += 2;
          break;
        }
        cursor += 1;
        continue;
      }
      const nameStart = cursor;
      while (cursor < xml.length) {
        const c = xml[cursor] ?? "";
        if (isXmlWhitespace(c) || c === "=" || c === ">" || c === "/") break;
        cursor += 1;
      }
      const rawName = xml.slice(nameStart, cursor);
      if (rawName.length === 0) {
        cursor += 1;
        continue;
      }
      const name = rawName.toLowerCase();
      while (cursor < xml.length && isXmlWhitespace(xml[cursor])) cursor += 1;
      let rawValue = "";
      if (xml[cursor] === "=") {
        cursor += 1;
        while (cursor < xml.length && isXmlWhitespace(xml[cursor])) cursor += 1;
        const quote = xml[cursor];
        if (quote === '"' || quote === "'") {
          cursor += 1;
          const valStart = cursor;
          while (cursor < xml.length && xml[cursor] !== quote) cursor += 1;
          rawValue = xml.slice(valStart, cursor);
          if (xml[cursor] === quote) cursor += 1;
        } else {
          const valStart = cursor;
          while (cursor < xml.length) {
            const c = xml[cursor] ?? "";
            if (isXmlWhitespace(c) || c === ">" || c === "/") break;
            cursor += 1;
          }
          rawValue = xml.slice(valStart, cursor);
        }
      }
      if (!Object.prototype.hasOwnProperty.call(attrs, name)) {
        attrs[name] = unescapeXml(rawValue);
      }
    }
    result.push(attrs);
    index = cursor > found ? cursor : found + "<outline".length;
  }
  return result;
}

function ownString(record: Record<string, unknown>, key: string): string | undefined {
  if (!Object.prototype.hasOwnProperty.call(record, key)) return undefined;
  const value = record[key];
  return typeof value === "string" ? value : undefined;
}

function extractOutlineChannelId(attrs: Record<string, string>): string | null {
  const attrString = (key: string): string | undefined => {
    if (!Object.prototype.hasOwnProperty.call(attrs, key)) return undefined;
    const value = attrs[key];
    return typeof value === "string" ? value : undefined;
  };
  const urlCandidates = [attrString("xmlurl"), attrString("htmlurl"), attrString("url")];
  for (const candidate of urlCandidates) {
    if (candidate === undefined) continue;
    const id = extractChannelIdFromUrl(candidate);
    if (id) return id;
  }
  const textCandidates = [attrString("title"), attrString("text")];
  for (const candidate of textCandidates) {
    if (candidate === undefined) continue;
    const trimmed = candidate.trim();
    if (STRICT_CHANNEL_ID.test(trimmed)) return trimmed;
  }
  return null;
}

export function parseSubscriptionsOpml(xml: string): SubscriptionImportResult {
  try {
    if (typeof xml !== "string") return { ok: false, error: "OPML input must be a string" };
    const payloadError = checkPayload(xml);
    if (payloadError) return { ok: false, error: payloadError };
    const source = xml.replace(/^\ufeff/, "");
    if (/<!\s*(DOCTYPE|ENTITY)\b/i.test(source)) {
      return { ok: false, error: "OPML with DOCTYPE or ENTITY declarations is not allowed" };
    }
    if (!/<opml\b/i.test(source) && !/<outline\b/i.test(source)) {
      return { ok: false, error: "No OPML outlines found" };
    }
    const outlines = parseOutlineTags(source);
    const entries: SubscriptionEntry[] = [];
    let skipped = 0;
    for (const attrs of outlines) {
      const channelId = extractOutlineChannelId(attrs);
      if (!channelId) {
        skipped += 1;
        continue;
      }
      const rawTitle =
        (Object.prototype.hasOwnProperty.call(attrs, "title") ? attrs.title : undefined) ??
        (Object.prototype.hasOwnProperty.call(attrs, "text") ? attrs.text : undefined) ??
        "";
      entries.push(makeEntry(channelId, rawTitle, "opml"));
    }
    const deduped = dedupeWithStats(entries, MAX_SUBSCRIPTIONS_COUNT);
    return {
      ok: true,
      format: "opml",
      subscriptions: deduped.subscriptions,
      skipped,
      duplicates: deduped.duplicates,
      truncated: deduped.truncated,
    };
  } catch {
    return { ok: false, error: "OPML could not be parsed" };
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsePreetEntry(raw: unknown): SubscriptionEntry | null {
  if (!isPlainRecord(raw)) return null;
  const channelIdRaw = ownString(raw, "channelId");
  if (channelIdRaw === undefined) return null;
  const channelId = extractChannelIdFromUrl(channelIdRaw);
  if (!channelId) return null;
  const title = ownString(raw, "title") ?? "";
  const addedAtRaw = Object.prototype.hasOwnProperty.call(raw, "addedAtMs")
    ? raw.addedAtMs
    : undefined;
  return makeEntry(channelId, title, "preet_json", normalizeAddedAt(addedAtRaw));
}

function parseNewPipeEntry(raw: unknown): SubscriptionEntry | null {
  if (!isPlainRecord(raw)) return null;
  if (Object.prototype.hasOwnProperty.call(raw, "service_id")) {
    const service = raw.service_id;
    if (service !== undefined && service !== null) {
      if (typeof service !== "number" || service !== 0) return null;
    }
  }
  let channelId: string | null = null;
  const urlRaw = ownString(raw, "url");
  if (urlRaw !== undefined) channelId = extractChannelIdFromUrl(urlRaw);
  if (!channelId) {
    const idRaw = ownString(raw, "channelId") ?? ownString(raw, "channel_id");
    if (idRaw !== undefined) channelId = extractChannelIdFromUrl(idRaw);
  }
  if (!channelId) return null;
  const title = ownString(raw, "name") ?? ownString(raw, "title") ?? "";
  return makeEntry(channelId, title, "newpipe_json");
}

function parseTakeoutEntry(raw: unknown): SubscriptionEntry | null {
  if (!isPlainRecord(raw)) return null;
  const snippet = Object.prototype.hasOwnProperty.call(raw, "snippet") ? raw.snippet : undefined;
  if (!isPlainRecord(snippet)) return null;
  const resourceId = Object.prototype.hasOwnProperty.call(snippet, "resourceId")
    ? snippet.resourceId
    : undefined;
  if (!isPlainRecord(resourceId)) return null;
  const channelIdRaw = ownString(resourceId, "channelId");
  if (channelIdRaw === undefined) return null;
  const channelId = extractChannelIdFromUrl(channelIdRaw);
  if (!channelId) return null;
  const title = ownString(snippet, "title") ?? "";
  const publishedAtRaw = Object.prototype.hasOwnProperty.call(snippet, "publishedAt")
    ? snippet.publishedAt
    : undefined;
  return makeEntry(channelId, title, "takeout_json", normalizeAddedAt(publishedAtRaw));
}

function parseEntryAuto(raw: unknown): SubscriptionEntry | null {
  if (!isPlainRecord(raw)) return null;
  if (Object.prototype.hasOwnProperty.call(raw, "snippet")) return parseTakeoutEntry(raw);
  if (Object.prototype.hasOwnProperty.call(raw, "channelId")) return parsePreetEntry(raw);
  if (
    Object.prototype.hasOwnProperty.call(raw, "service_id") ||
    Object.prototype.hasOwnProperty.call(raw, "url") ||
    Object.prototype.hasOwnProperty.call(raw, "name")
  ) {
    return parseNewPipeEntry(raw);
  }
  return null;
}

function detectJsonFormat(parsed: unknown): SubscriptionFormat | null {
  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      if (!isPlainRecord(item)) continue;
      if (Object.prototype.hasOwnProperty.call(item, "snippet")) return "takeout_json";
      if (Object.prototype.hasOwnProperty.call(item, "channelId")) return "preet_json";
      if (
        Object.prototype.hasOwnProperty.call(item, "url") ||
        Object.prototype.hasOwnProperty.call(item, "service_id") ||
        Object.prototype.hasOwnProperty.call(item, "name")
      ) {
        return "newpipe_json";
      }
    }
    return "takeout_json";
  }
  if (!isPlainRecord(parsed)) return null;
  if (ownString(parsed, "schema") === SUBSCRIPTIONS_EXPORT_SCHEMA) return "preet_json";
  if (!Object.prototype.hasOwnProperty.call(parsed, "subscriptions")) return null;
  const subs = parsed.subscriptions;
  if (!Array.isArray(subs)) return null;
  for (const item of subs) {
    if (!isPlainRecord(item)) continue;
    if (Object.prototype.hasOwnProperty.call(item, "snippet")) return "takeout_json";
    if (Object.prototype.hasOwnProperty.call(item, "channelId")) return "preet_json";
    if (
      Object.prototype.hasOwnProperty.call(item, "url") ||
      Object.prototype.hasOwnProperty.call(item, "service_id") ||
      Object.prototype.hasOwnProperty.call(item, "name")
    ) {
      return "newpipe_json";
    }
  }
  return "newpipe_json";
}

export function parseSubscriptionsJson(jsonText: string): SubscriptionImportResult {
  try {
    if (typeof jsonText !== "string") return { ok: false, error: "Subscriptions JSON input must be a string" };
    const payloadError = checkPayload(jsonText);
    if (payloadError) return { ok: false, error: payloadError };
    const source = jsonText.replace(/^\ufeff/, "");
    if (source.trim().length === 0) return { ok: false, error: "Subscriptions JSON is empty" };
    let parsed: unknown;
    try {
      parsed = JSON.parse(source);
    } catch {
      return { ok: false, error: "Invalid JSON subscriptions file" };
    }
    const format = detectJsonFormat(parsed);
    if (format === null) return { ok: false, error: "Unrecognized subscriptions JSON format" };
    let rawList: unknown[];
    if (Array.isArray(parsed)) {
      rawList = parsed;
    } else if (isPlainRecord(parsed)) {
      const subs = Object.prototype.hasOwnProperty.call(parsed, "subscriptions")
        ? parsed.subscriptions
        : undefined;
      if (!Array.isArray(subs)) {
        return { ok: false, error: "Subscriptions JSON is missing a subscriptions array" };
      }
      rawList = subs;
    } else {
      return { ok: false, error: "Unrecognized subscriptions JSON format" };
    }
    const entries: SubscriptionEntry[] = [];
    let skipped = 0;
    for (const raw of rawList) {
      const entry = parseEntryAuto(raw);
      if (!entry) {
        skipped += 1;
        continue;
      }
      entries.push(entry);
    }
    const deduped = dedupeWithStats(entries, MAX_SUBSCRIPTIONS_COUNT);
    return {
      ok: true,
      format,
      subscriptions: deduped.subscriptions,
      skipped,
      duplicates: deduped.duplicates,
      truncated: deduped.truncated,
    };
  } catch {
    return { ok: false, error: "Subscriptions JSON could not be parsed" };
  }
}

export function exportSubscriptionsJson(
  subscriptions: readonly SubscriptionEntry[],
  exportedAtMs?: number,
): string {
  const list = dedupeSubscriptions(subscriptions);
  const payload = {
    schema: SUBSCRIPTIONS_EXPORT_SCHEMA,
    version: SUBSCRIPTIONS_EXPORT_VERSION,
    format: "preet-subscriptions",
    exportedAtMs: normalizeExportTime(exportedAtMs),
    subscriptions: list.map((entry) => {
      const out: {
        channelId: string;
        title: string;
        url: string;
        rssUrl: string;
        addedAtMs?: number;
      } = {
        channelId: entry.channelId,
        title: entry.title,
        url: canonicalChannelUrl(entry.channelId),
        rssUrl: canonicalRssUrl(entry.channelId),
      };
      if (entry.addedAtMs !== undefined) out.addedAtMs = entry.addedAtMs;
      return out;
    }),
  };
  return JSON.stringify(payload, null, 2);
}

function parseAppVersionInt(version: string): number {
  const match = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})/.exec(version);
  if (!match) return 0;
  const major = Number.parseInt(match[1] ?? "0", 10);
  const minor = Number.parseInt(match[2] ?? "0", 10);
  const patch = Number.parseInt(match[3] ?? "0", 10);
  if (!Number.isFinite(major) || !Number.isFinite(minor) || !Number.isFinite(patch)) return 0;
  return major * 10000 + minor * 100 + patch;
}

export function exportNewPipeSubscriptionsJson(
  subscriptions: readonly SubscriptionEntry[],
  appVersion?: string,
): string {
  const list = dedupeSubscriptions(subscriptions);
  const version = cleanText(appVersion, MAX_APP_VERSION_LEN) || DEFAULT_APP_VERSION;
  const payload = {
    app_version: version,
    app_version_int: parseAppVersionInt(version),
    subscriptions: list.map((entry) => ({
      service_id: 0,
      url: canonicalChannelUrl(entry.channelId),
      name: entry.title,
    })),
  };
  return JSON.stringify(payload, null, 2);
}

export function importSubscriptionsAuto(text: string): SubscriptionImportResult {
  try {
    if (typeof text !== "string") return { ok: false, error: "Subscriptions input must be a string" };
    const payloadError = checkPayload(text);
    if (payloadError) return { ok: false, error: payloadError };
    const stripped = text.replace(/^\ufeff/, "").trim();
    if (stripped.length === 0) return { ok: false, error: "Subscriptions input is empty" };
    if (stripped.startsWith("<")) return parseSubscriptionsOpml(text);
    if (stripped.startsWith("{") || stripped.startsWith("[")) return parseSubscriptionsJson(text);
    if (/<opml\b/i.test(stripped) || /<outline\b/i.test(stripped)) {
      return parseSubscriptionsOpml(text);
    }
    return { ok: false, error: "Unsupported subscriptions file format" };
  } catch {
    return { ok: false, error: "Subscriptions could not be imported" };
  }
}

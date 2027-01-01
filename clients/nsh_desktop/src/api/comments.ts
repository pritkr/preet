// Pure TypeScript watch-experience helpers: comments, replies, chapters,
// description tokenization, and safe external link sanitization.
// Zero "nsh" imports, zero node:* imports, zero secrets, zero network calls.
// Every parser is total: malformed input yields empty/neutral results instead of throwing.

export type CommentSortMode = "top" | "newest";

export interface CommentAuthor {
  readonly name: string;
  readonly channelId?: string;
  readonly avatarUrl?: string;
  readonly isVerified?: boolean;
  readonly isCreator?: boolean;
}

export interface VideoComment {
  readonly id: string;
  readonly author: CommentAuthor;
  readonly text: string;
  readonly publishedText: string;
  readonly likeCount: number;
  readonly likeLabel: string;
  readonly isPinned: boolean;
  readonly isCreatorHearted: boolean;
  readonly replyCount: number;
  readonly replyContinuation?: string;
  readonly replies?: readonly VideoComment[];
}

export interface CommentsPage {
  readonly comments: readonly VideoComment[];
  readonly totalCount?: number;
  readonly continuation?: string;
  readonly sortTokens?: { readonly top?: string; readonly newest?: string };
}

export interface VideoChapter {
  readonly title: string;
  readonly startMs: number;
  readonly endMs?: number;
  readonly thumbnailUrl?: string;
}

export type DescriptionSegment =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "timestamp"; readonly label: string; readonly ms: number }
  | { readonly kind: "link"; readonly label: string; readonly url: string };

// ---------------------------------------------------------------------------
// Small structural helpers
// ---------------------------------------------------------------------------

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const MAX_WALK_STEPS = 60000;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function nonEmptyString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function readText(node: unknown): string {
  if (typeof node === "string") return node.trim();
  const rec = asRecord(node);
  if (rec === null) return "";
  if (typeof rec.simpleText === "string") return rec.simpleText.trim();
  if (typeof rec.content === "string") return rec.content.trim();
  const runs = asArray(rec.runs);
  if (runs.length === 0) return "";
  let out = "";
  for (const run of runs) {
    const r = asRecord(run);
    if (r !== null && typeof r.text === "string") out += r.text;
  }
  return out.trim();
}

function readCountText(node: unknown): string {
  if (typeof node === "number" && Number.isFinite(node) && node >= 0) {
    return String(Math.floor(node));
  }
  return readText(node);
}

// ---------------------------------------------------------------------------
// Timestamps
// ---------------------------------------------------------------------------

const TIMESTAMP_RE = /^(?:(\d{1,2}):(\d{2}):(\d{2})|(\d{1,3}):(\d{2}))$/;

/**
 * Parses m:ss, mm:ss, h:mm:ss, or hh:mm:ss into milliseconds.
 * Seconds must be 00..59; minutes must be 00..59 whenever hours are present.
 * Returns null for anything malformed.
 */
export function parseTimestampToMs(raw: string): number | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 16) return null;
  const match = TIMESTAMP_RE.exec(trimmed);
  if (match === null) return null;

  let hours = 0;
  let minutes = 0;
  let seconds = 0;
  if (match[1] !== undefined) {
    hours = Number(match[1]);
    minutes = Number(match[2]);
    seconds = Number(match[3]);
    if (!Number.isInteger(hours) || hours < 0) return null;
    if (!Number.isInteger(minutes) || minutes < 0 || minutes > 59) return null;
    if (!Number.isInteger(seconds) || seconds < 0 || seconds > 59) return null;
  } else {
    minutes = Number(match[4]);
    seconds = Number(match[5]);
    if (!Number.isInteger(minutes) || minutes < 0) return null;
    if (!Number.isInteger(seconds) || seconds < 0 || seconds > 59) return null;
  }
  const ms = ((hours * 60 + minutes) * 60 + seconds) * 1000;
  if (!Number.isSafeInteger(ms) || ms < 0) return null;
  return ms;
}

// ---------------------------------------------------------------------------
// Safe external HTTPS URL sanitization
// ---------------------------------------------------------------------------

/**
 * Allows strictly https:// URLs with a non-empty host and no embedded
 * credentials or control characters. Returns the normalized href or null.
 * Rejects javascript:, data:, http:, file:, vbscript:, and every other scheme.
 */
export function sanitizeExternalHttpsUrl(raw: string): string | null {
  if (typeof raw !== "string") return null;
  if (CONTROL_CHAR_RE.test(raw)) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  if (!/^https:\/\//i.test(trimmed)) return null;
  if (trimmed.includes("\\")) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.username !== "" || url.password !== "") return null;
  if (url.hostname.length === 0) return null;
  if (url.href.length === 0) return null;
  return url.href;
}

// ---------------------------------------------------------------------------
// Description tokenization
// ---------------------------------------------------------------------------

const DESCRIPTION_TOKEN_RE =
  /((?:[a-zA-Z][a-zA-Z0-9+.-]*:\/\/|(?:javascript|data|vbscript|file):)[^\s<>"'`]+)|([0-9]{1,2}:[0-9]{2}:[0-9]{2}|[0-9]{1,3}:[0-9]{2})/gi;

function trimTrailingUrlPunctuation(raw: string): { value: string; trailing: string } {
  let end = raw.length;
  while (end > 0) {
    const ch = raw[end - 1];
    if (
      ch === "." ||
      ch === "," ||
      ch === ";" ||
      ch === "!" ||
      ch === "?" ||
      ch === ":" ||
      ch === "'" ||
      ch === '"'
    ) {
      end -= 1;
      continue;
    }
    if (ch === ")" || ch === "]" || ch === "}") {
      const open = ch === ")" ? "(" : ch === "]" ? "[" : "{";
      let openCount = 0;
      let closeCount = 0;
      for (let i = 0; i < end; i++) {
        const c = raw[i];
        if (c === open) openCount += 1;
        else if (c === ch) closeCount += 1;
      }
      if (closeCount > openCount) {
        end -= 1;
        continue;
      }
    }
    break;
  }
  return { value: raw.slice(0, end), trailing: raw.slice(end) };
}

function isTimestampChar(code: number): boolean {
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 95 ||
    code === 58
  );
}

/**
 * Splits a description into plain text, timestamp chips, and sanitized HTTPS
 * links. Unsafe URL-like tokens stay as plain text.
 */
export function tokenizeDescription(description: string): DescriptionSegment[] {
  try {
    if (typeof description !== "string" || description.length === 0) return [];
    const segments: DescriptionSegment[] = [];
    let textBuffer = "";
    const flushText = (): void => {
      if (textBuffer.length > 0) {
        segments.push({ kind: "text", text: textBuffer });
        textBuffer = "";
      }
    };

    DESCRIPTION_TOKEN_RE.lastIndex = 0;
    let cursor = 0;
    let match: RegExpExecArray | null;
    while ((match = DESCRIPTION_TOKEN_RE.exec(description)) !== null) {
      const rawMatch = match[0];
      const startIndex = match.index;
      const endIndex = startIndex + rawMatch.length;
      if (rawMatch.length === 0) {
        DESCRIPTION_TOKEN_RE.lastIndex += 1;
        continue;
      }
      if (startIndex > cursor) {
        textBuffer += description.slice(cursor, startIndex);
      }
      cursor = endIndex;
      const urlCandidate = match[1];
      if (urlCandidate !== undefined) {
        const { value, trailing } = trimTrailingUrlPunctuation(urlCandidate);
        const href = value.length > 0 ? sanitizeExternalHttpsUrl(value) : null;
        if (href === null) {
          textBuffer += rawMatch;
        } else {
          flushText();
          segments.push({ kind: "link", label: value, url: href });
          textBuffer += trailing;
        }
        continue;
      }
      const timestampText = match[2];
      if (timestampText !== undefined) {
        const prevCode = startIndex > 0 ? description.charCodeAt(startIndex - 1) : -1;
        const nextCode = endIndex < description.length ? description.charCodeAt(endIndex) : -1;
        const boundaryOk = !isTimestampChar(prevCode) && !isTimestampChar(nextCode);
        const ms = boundaryOk ? parseTimestampToMs(timestampText) : null;
        if (ms === null) {
          textBuffer += rawMatch;
        } else {
          flushText();
          segments.push({ kind: "timestamp", label: timestampText, ms });
        }
        continue;
      }
      textBuffer += rawMatch;
    }
    if (cursor < description.length) {
      textBuffer += description.slice(cursor);
    }
    flushText();
    return segments;
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Generic bounded object walking (cycle-safe, depth-safe)
// ---------------------------------------------------------------------------

function walkObjects(
  root: unknown,
  visit: (rec: Record<string, unknown>) => boolean | void,
  maxSteps = MAX_WALK_STEPS,
): void {
  const stack: unknown[] = [root];
  const seen = new WeakSet<object>();
  let steps = 0;
  while (stack.length > 0 && steps < maxSteps) {
    steps += 1;
    const node = stack.pop();
    if (node === null || typeof node !== "object") continue;
    if (seen.has(node)) continue;
    seen.add(node);
    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
      continue;
    }
    const rec = node as Record<string, unknown>;
    const stop = visit(rec);
    if (stop === true) continue;
    const keys = Object.keys(rec);
    for (let i = keys.length - 1; i >= 0; i--) {
      const value = rec[keys[i]];
      if (value !== null && typeof value === "object") stack.push(value);
    }
  }
}

function findKeyRecord(root: unknown, key: string, maxSteps = 2000): Record<string, unknown> | null {
  if (root === null || typeof root !== "object") return null;
  const stack: unknown[] = [root];
  const seen = new WeakSet<object>();
  let steps = 0;
  while (stack.length > 0 && steps < maxSteps) {
    steps += 1;
    const node = stack.pop();
    if (node === null || typeof node !== "object") continue;
    if (seen.has(node)) continue;
    seen.add(node);
    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
      continue;
    }
    const rec = node as Record<string, unknown>;
    const candidate = asRecord(rec[key]);
    if (candidate !== null) return candidate;
    for (const k of Object.keys(rec)) {
      const value = rec[k];
      if (value !== null && typeof value === "object") stack.push(value);
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Counts
// ---------------------------------------------------------------------------

function parseCompactCount(raw: unknown): number {
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
  }
  if (typeof raw !== "string") return 0;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return 0;
  const match = /([0-9][0-9.,]*)\s*([KkMmBb])?/.exec(trimmed);
  if (match === null) return 0;
  let numeric = match[1];
  numeric = numeric.replace(/,/g, "");
  numeric = numeric.replace(/[.,]+$/, "");
  const value = Number(numeric);
  if (!Number.isFinite(value) || value < 0) return 0;
  const suffix = (match[2] ?? "").toLowerCase();
  const multiplier = suffix === "k" ? 1e3 : suffix === "m" ? 1e6 : suffix === "b" ? 1e9 : 1;
  const rounded = Math.round(value * multiplier);
  if (!Number.isFinite(rounded) || rounded < 0) return 0;
  return Math.min(rounded, Number.MAX_SAFE_INTEGER);
}

// ---------------------------------------------------------------------------
// Continuation tokens
// ---------------------------------------------------------------------------

function normalizeToken(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 8192) return undefined;
  if (CONTROL_CHAR_RE.test(trimmed)) return undefined;
  return trimmed;
}

function readContinuationCarrier(container: unknown): string | undefined {
  const rec = asRecord(container);
  if (rec === null) return undefined;
  for (const key of ["continuationCommand", "nextContinuationData", "reloadContinuationData"]) {
    const sub = asRecord(rec[key]);
    if (sub === null) continue;
    const token = normalizeToken(sub.token) ?? normalizeToken(sub.continuation);
    if (token !== undefined) return token;
  }
  return undefined;
}

function findContinuationToken(root: unknown, maxSteps = 6000): string | undefined {
  if (root === null || root === undefined) return undefined;
  const stack: unknown[] = [root];
  const seen = new WeakSet<object>();
  let steps = 0;
  while (stack.length > 0 && steps < maxSteps) {
    steps += 1;
    const node = stack.pop();
    if (node === null || typeof node !== "object") continue;
    if (seen.has(node)) continue;
    seen.add(node);
    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
      continue;
    }
    const rec = node as Record<string, unknown>;
    const direct = readContinuationCarrier(rec);
    if (direct !== undefined) return direct;
    for (const key of Object.keys(rec)) {
      const value = rec[key];
      if (value !== null && typeof value === "object") stack.push(value);
    }
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Sort tokens
// ---------------------------------------------------------------------------

/**
 * Extracts Top / Newest sort continuation tokens from InnerTube
 * sortFilterSubMenuRenderer payloads. Never throws.
 */
export function extractCommentSortTokens(payload: unknown): { top?: string; newest?: string } {
  try {
    if (payload === null || typeof payload !== "object") return {};
    const menus: Record<string, unknown>[] = [];
    walkObjects(
      payload,
      (rec) => {
        const menu = asRecord(rec.sortFilterSubMenuRenderer);
        if (menu !== null) {
          menus.push(menu);
          return true;
        }
        return false;
      },
      30000,
    );

    let top: string | undefined;
    let newest: string | undefined;
    for (const menu of menus) {
      for (const rawItem of asArray(menu.subMenuItems)) {
        const item = asRecord(rawItem);
        if (item === null) continue;
        const title = readText(item.title).toLowerCase();
        if (title.length === 0) continue;
        const token = findContinuationToken(item, 400);
        if (token === undefined) continue;
        if (/new/.test(title) || /latest/.test(title)) {
          if (newest === undefined) newest = token;
        } else if (/top/.test(title)) {
          if (top === undefined) top = token;
        }
      }
    }
    return {
      ...(top !== undefined ? { top } : {}),
      ...(newest !== undefined ? { newest } : {}),
    };
  } catch {
    return {};
  }
}

// ---------------------------------------------------------------------------
// Comment parsing
// ---------------------------------------------------------------------------

function safeThumbnailFromThumbnails(thumbnails: unknown): string | undefined {
  const list = asArray(thumbnails);
  for (let i = list.length - 1; i >= 0; i--) {
    const item = asRecord(list[i]);
    if (item === null) continue;
    const rawUrl = item.url;
    if (typeof rawUrl !== "string") continue;
    const sanitized = sanitizeExternalHttpsUrl(rawUrl);
    if (sanitized !== null) return sanitized;
  }
  return undefined;
}

function pickThumbnailUrl(container: unknown): string | undefined {
  if (typeof container === "string") {
    return sanitizeExternalHttpsUrl(container) ?? undefined;
  }
  const rec = asRecord(container);
  if (rec === null) return undefined;
  const direct = typeof rec.url === "string" ? sanitizeExternalHttpsUrl(rec.url) : null;
  if (direct !== null) return direct;
  if (Array.isArray(rec.thumbnails)) {
    const found = safeThumbnailFromThumbnails(rec.thumbnails);
    if (found !== undefined) return found;
  }
  if (rec.thumbnail !== undefined) {
    const nested = pickThumbnailUrl(rec.thumbnail);
    if (nested !== undefined) return nested;
  }
  return undefined;
}

function isLegacyCommentLike(rec: Record<string, unknown>): boolean {
  if (typeof rec.commentId !== "string") return false;
  return (
    rec.contentText !== undefined ||
    rec.authorText !== undefined ||
    rec.voteCount !== undefined ||
    rec.publishedTimeText !== undefined ||
    rec.replyCount !== undefined ||
    rec.authorThumbnail !== undefined ||
    rec.authorEndpoint !== undefined
  );
}

function isViewModelLike(rec: Record<string, unknown>): boolean {
  if (typeof rec.commentId !== "string") return false;
  if (isLegacyCommentLike(rec)) return false;
  return (
    rec.toolbar !== undefined ||
    rec.replyLevel !== undefined ||
    rec.pinnedText !== undefined ||
    rec.sharedKey !== undefined ||
    rec.commentKey !== undefined ||
    rec.creatorThumbnailUrl !== undefined
  );
}

function badgeIndicatesVerified(badge: unknown): boolean {
  const rec = asRecord(badge);
  if (rec === null) return false;
  const inner = asRecord(rec.metadataBadgeRenderer) ?? asRecord(rec.badgeRenderer) ?? rec;
  const style = nonEmptyString(inner.style);
  const icon = nonEmptyString(inner.iconType);
  const tooltip = nonEmptyString(inner.tooltip);
  if (/verified/i.test(style) || /verified/i.test(tooltip)) return true;
  if (/CHECK/i.test(icon)) return true;
  return false;
}

function hasVerifiedBadge(container: Record<string, unknown> | null): boolean {
  if (container === null) return false;
  for (const key of ["authorBadges", "badges"]) {
    for (const badge of asArray(container[key])) {
      if (badgeIndicatesVerified(badge)) return true;
    }
  }
  return false;
}

function extractLegacyChannelId(legacy: Record<string, unknown> | null): string {
  if (legacy === null) return "";
  const authorEndpoint = asRecord(legacy.authorEndpoint);
  if (authorEndpoint === null) return "";
  const browse = asRecord(authorEndpoint.browseEndpoint);
  const browseId = nonEmptyString(browse?.browseId);
  if (browseId.length > 0) return browseId;
  const canonical = nonEmptyString(browse?.canonicalBaseUrl);
  const canonicalMatch = /\/channel\/([A-Za-z0-9_-]{1,128})/.exec(canonical);
  if (canonicalMatch !== null) return canonicalMatch[1];
  const webMeta = asRecord(asRecord(authorEndpoint.commandMetadata)?.webCommandMetadata);
  const url = nonEmptyString(webMeta?.url);
  const urlMatch = /\/channel\/([A-Za-z0-9_-]{1,128})/.exec(url);
  return urlMatch !== null ? urlMatch[1] : "";
}

function legacyLikeButtonText(legacy: Record<string, unknown> | null): string {
  if (legacy === null) return "";
  const buttons = asRecord(asRecord(legacy.actionButtons)?.commentActionButtonsRenderer);
  const likeButton = asRecord(buttons?.likeButton);
  const toggle = asRecord(likeButton?.toggleButtonRenderer);
  return readCountText(toggle?.defaultText) || readCountText(toggle?.toggledText);
}

function readEntityContent(props: Record<string, unknown> | null): string {
  if (props === null) return "";
  const content = props.content;
  if (typeof content === "string") return content.trim();
  const rec = asRecord(content);
  if (rec !== null && typeof rec.content === "string") return rec.content.trim();
  return readText(content);
}

interface EntityParts {
  readonly props: Record<string, unknown> | null;
  readonly author: Record<string, unknown> | null;
  readonly toolbar: Record<string, unknown> | null;
}

function entityParts(entity: Record<string, unknown> | null): EntityParts {
  return {
    props: asRecord(entity?.properties),
    author: asRecord(entity?.author),
    toolbar: asRecord(entity?.toolbar),
  };
}

function collectCommentEntities(root: unknown): Map<string, Record<string, unknown>> {
  const out = new Map<string, Record<string, unknown>>();
  walkObjects(
    root,
    (rec) => {
      const payload = asRecord(rec.commentEntityPayload);
      if (payload === null) return false;
      const props = asRecord(payload.properties);
      const id =
        nonEmptyString(props?.commentId) ||
        nonEmptyString(payload.commentId) ||
        nonEmptyString(payload.key);
      if (id.length > 0 && !out.has(id)) out.set(id, payload);
      return true;
    },
    30000,
  );
  return out;
}

function parseReplyCount(
  legacy: Record<string, unknown> | null,
  viewModel: Record<string, unknown> | null,
  entity: Record<string, unknown> | null,
  repliesNode: Record<string, unknown> | null,
): number {
  const { props, toolbar } = entityParts(entity);
  const vmToolbar = asRecord(viewModel?.toolbar);
  const candidates: unknown[] = [
    toolbar?.replyCount,
    vmToolbar?.replyCount,
    viewModel?.replyCount,
    props?.replyCount,
    legacy?.replyCount,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === "number" && Number.isFinite(candidate) && candidate >= 0) {
      return Math.floor(candidate);
    }
    if (typeof candidate === "string" && candidate.trim().length > 0) {
      const parsed = parseCompactCount(candidate);
      if (parsed > 0) return parsed;
    }
  }
  if (repliesNode !== null) {
    const crr = asRecord(repliesNode.commentRepliesRenderer);
    const vmReplies = asRecord(repliesNode.commentRepliesViewModel);
    const candidateTexts: string[] = [
      readCountText(asRecord(asRecord(crr?.viewReplies)?.buttonRenderer)?.text),
      readCountText(asRecord(asRecord(repliesNode.viewReplies)?.buttonRenderer)?.text),
      readCountText(asRecord(asRecord(vmReplies?.viewReplies)?.buttonRenderer)?.text),
    ];
    for (const text of candidateTexts) {
      if (text.length === 0) continue;
      const parsed = parseCompactCount(text);
      if (parsed > 0) return parsed;
    }
  }
  return 0;
}

function computeLikeCount(
  legacy: Record<string, unknown> | null,
  viewModel: Record<string, unknown> | null,
  entity: Record<string, unknown> | null,
  fallbackLabel: string,
): number {
  const { toolbar } = entityParts(entity);
  const vmToolbar = asRecord(viewModel?.toolbar);
  const numericCandidates = [
    toolbar?.likeCount,
    vmToolbar?.likeCount,
    viewModel?.likeCount,
    legacy?.likeCount,
  ];
  for (const candidate of numericCandidates) {
    if (typeof candidate === "number" && Number.isFinite(candidate) && candidate >= 0) {
      return Math.floor(candidate);
    }
  }
  const a11y = readCountText(toolbar?.likeCountA11y) || readCountText(vmToolbar?.likeCountA11y);
  if (a11y.length > 0) {
    const parsed = parseCompactCount(a11y);
    if (parsed > 0) return parsed;
  }
  return parseCompactCount(fallbackLabel);
}

function hasInlineHeart(
  legacy: Record<string, unknown> | null,
  viewModel: Record<string, unknown> | null,
): boolean {
  if (legacy !== null) {
    const creatorHeart = legacy.creatorHeart;
    if (creatorHeart !== null && creatorHeart !== undefined) {
      if (typeof creatorHeart !== "object") return true;
      const asObj = creatorHeart as Record<string, unknown>;
      if (Object.keys(asObj).length > 0) return true;
    }
    if (readText(legacy.heartedTooltip).length > 0) return true;
    const renderer = asRecord(asRecord(creatorHeart)?.creatorHeartRenderer);
    if (renderer !== null && readText(renderer.heartedTooltip).length > 0) return true;
    if (legacy.isHearted === true) return true;
  }
  if (viewModel !== null) {
    if (readText(viewModel.creatorThumbnailUrl).length > 0) return true;
    if (viewModel.isHearted === true) return true;
  }
  return false;
}

function parseInlineReplies(
  repliesNode: Record<string, unknown> | null,
  entityMap: Map<string, Record<string, unknown>>,
  parentId: string,
): VideoComment[] {
  if (repliesNode === null) return [];
  const out: VideoComment[] = [];
  const seen = new Set<string>();
  const stack: unknown[] = [repliesNode];
  const visited = new WeakSet<object>();
  let steps = 0;
  while (stack.length > 0 && steps < 12000) {
    steps += 1;
    const node = stack.pop();
    if (node === null || typeof node !== "object") continue;
    if (visited.has(node)) continue;
    visited.add(node);
    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
      continue;
    }
    const rec = node as Record<string, unknown>;
    const legacy = asRecord(rec.commentRenderer);
    if (legacy !== null) {
      const parsed = buildComment(legacy, null, entityMap, null, false);
      if (parsed !== null && parsed.id !== parentId && !seen.has(parsed.id)) {
        seen.add(parsed.id);
        out.push(parsed);
      }
      continue;
    }
    const vm = asRecord(rec.commentViewModel);
    if (vm !== null) {
      const parsed = buildComment(null, vm, entityMap, null, false);
      if (parsed !== null && parsed.id !== parentId && !seen.has(parsed.id)) {
        seen.add(parsed.id);
        out.push(parsed);
      }
      continue;
    }
    if (rec.continuationItemRenderer !== undefined) continue;
    if (isLegacyCommentLike(rec)) {
      const parsed = buildComment(rec, null, entityMap, null, false);
      if (parsed !== null && parsed.id !== parentId && !seen.has(parsed.id)) {
        seen.add(parsed.id);
        out.push(parsed);
      }
      continue;
    }
    const keys = Object.keys(rec);
    for (let i = keys.length - 1; i >= 0; i--) {
      const value = rec[keys[i]];
      if (value !== null && typeof value === "object") stack.push(value);
    }
  }
  return out;
}

function buildComment(
  legacy: Record<string, unknown> | null,
  viewModel: Record<string, unknown> | null,
  entityMap: Map<string, Record<string, unknown>>,
  thread: Record<string, unknown> | null,
  allowReplies: boolean,
): VideoComment | null {
  const idCandidates = [
    nonEmptyString(viewModel?.commentId),
    nonEmptyString(legacy?.commentId),
    nonEmptyString(asRecord(thread?.comment)?.commentId),
  ];
  let id = "";
  for (const candidate of idCandidates) {
    if (candidate.length > 0) {
      id = candidate;
      break;
    }
  }
  if (id.length === 0) return null;
  const entity: Record<string, unknown> | null = entityMap.get(id) ?? null;
  const parts = entityParts(entity);
  const entityProps = parts.props;
  const entityAuthor = parts.author;
  const entityToolbar = parts.toolbar;

  const authorName =
    readText(entityAuthor?.displayName) ||
    readText(legacy?.authorText) ||
    readText(viewModel?.authorText) ||
    "Unknown";

  const channelId =
    nonEmptyString(entityAuthor?.channelId) ||
    nonEmptyString(viewModel?.authorChannelId) ||
    extractLegacyChannelId(legacy);

  const avatarUrl =
    pickThumbnailUrl(entityAuthor?.avatarThumbnailUrl) ??
    pickThumbnailUrl(legacy?.authorThumbnail) ??
    pickThumbnailUrl(legacy?.authorThumbnailUrl) ??
    pickThumbnailUrl(viewModel?.authorThumbnailUrl) ??
    pickThumbnailUrl(viewModel?.avatarThumbnailUrl);

  const isVerified =
    entityAuthor?.isVerified === true ||
    hasVerifiedBadge(legacy) ||
    viewModel?.isVerified === true;

  const isCreator =
    entityAuthor?.isCreator === true ||
    legacy?.authorIsChannelOwner === true ||
    viewModel?.isCreator === true;

  const text =
    readEntityContent(entityProps) ||
    readText(legacy?.contentText) ||
    readText(viewModel?.contentText) ||
    readText(viewModel?.content);

  const publishedText =
    readText(entityProps?.publishedTime) ||
    readText(legacy?.publishedTimeText) ||
    readText(viewModel?.publishedTimeText) ||
    readText(viewModel?.publishedTime);

  const likeLabelRaw =
    readCountText(entityToolbar?.likeCountNotliked) ||
    readCountText(entityToolbar?.likeCountLiked) ||
    readCountText(viewModel?.likeCountNotliked) ||
    readCountText(asRecord(viewModel?.toolbar)?.likeCountNotliked) ||
    readCountText(asRecord(viewModel?.toolbar)?.likeCountLiked) ||
    readCountText(legacy?.voteCount) ||
    legacyLikeButtonText(legacy);
  const likeCount = computeLikeCount(legacy, viewModel, entity, likeLabelRaw);
  const likeLabel = likeLabelRaw.length > 0 ? likeLabelRaw : likeCount > 0 ? String(likeCount) : "";

  const pinnedBadge = legacy?.pinnedCommentBadge;
  let hasPinnedBadge = false;
  if (pinnedBadge !== null && pinnedBadge !== undefined) {
    if (typeof pinnedBadge !== "object") {
      hasPinnedBadge = true;
    } else {
      hasPinnedBadge = Object.keys(pinnedBadge as Record<string, unknown>).length > 0;
    }
  }
  const isPinned =
    viewModel?.isPinned === true ||
    readText(viewModel?.pinnedText).length > 0 ||
    readText(legacy?.pinnedText).length > 0 ||
    legacy?.isPinned === true ||
    hasPinnedBadge;

  const isCreatorHearted = hasInlineHeart(legacy, viewModel);

  const repliesNode =
    allowReplies
      ? asRecord(thread?.replies) ??
        asRecord(legacy?.replies) ??
        asRecord(viewModel?.replies) ??
        null
      : null;

  let replyCount = parseReplyCount(legacy, viewModel, entity, repliesNode);
  if (replyCount === 0 && !allowReplies) replyCount = 0;

  const replyContinuation = allowReplies
    ? findContinuationToken(repliesNode, 3000) ??
      normalizeToken(viewModel?.replyContinuation) ??
      normalizeToken(legacy?.replyContinuation) ??
      normalizeToken(thread?.replyContinuation)
    : undefined;

  const inlineReplies = allowReplies ? parseInlineReplies(repliesNode, entityMap, id) : [];
  if (replyCount === 0 && inlineReplies.length > 0) replyCount = inlineReplies.length;

  const author: CommentAuthor = {
    name: authorName,
    ...(channelId.length > 0 ? { channelId } : {}),
    ...(avatarUrl !== undefined ? { avatarUrl } : {}),
    ...(isVerified ? { isVerified: true } : {}),
    ...(isCreator ? { isCreator: true } : {}),
  };

  return {
    id,
    author,
    text,
    publishedText,
    likeCount,
    likeLabel,
    isPinned,
    isCreatorHearted,
    replyCount,
    ...(replyContinuation !== undefined ? { replyContinuation } : {}),
    ...(inlineReplies.length > 0 ? { replies: inlineReplies } : {}),
  };
}

function buildEntityOnlyComment(
  id: string,
  entity: Record<string, unknown>,
): VideoComment | null {
  const props = asRecord(entity.properties);
  const author = asRecord(entity.author);
  const toolbar = asRecord(entity.toolbar);
  if (id.length === 0) return null;
  const authorName = readText(author?.displayName) || "Unknown";
  const channelId = nonEmptyString(author?.channelId);
  const avatarUrl = pickThumbnailUrl(author?.avatarThumbnailUrl);
  const text = readEntityContent(props);
  const publishedText = readText(props?.publishedTime);
  const likeLabelRaw =
    readCountText(toolbar?.likeCountNotliked) || readCountText(toolbar?.likeCountLiked);
  const likeCount = computeLikeCount(null, null, entity, likeLabelRaw);
  const likeLabel = likeLabelRaw.length > 0 ? likeLabelRaw : likeCount > 0 ? String(likeCount) : "";
  const isPinned = props?.isPinned === true;
  const isCreatorHearted =
    readText((toolbar as Record<string, unknown> | null)?.creatorThumbnailUrl).length > 0;
  let replyCount = 0;
  const rawReplyCount = toolbar?.replyCount ?? props?.replyCount;
  if (typeof rawReplyCount === "number" && Number.isFinite(rawReplyCount) && rawReplyCount >= 0) {
    replyCount = Math.floor(rawReplyCount);
  } else if (typeof rawReplyCount === "string") {
    replyCount = parseCompactCount(rawReplyCount);
  }
  const replyContinuation =
    normalizeToken(props?.replyContinuation) ?? normalizeToken(toolbar?.replyContinuation);
  return {
    id,
    author: {
      name: authorName,
      ...(channelId.length > 0 ? { channelId } : {}),
      ...(avatarUrl !== undefined ? { avatarUrl } : {}),
      ...(author?.isVerified === true ? { isVerified: true } : {}),
      ...(author?.isCreator === true ? { isCreator: true } : {}),
    },
    text,
    publishedText,
    likeCount,
    likeLabel,
    isPinned,
    isCreatorHearted,
    replyCount,
    ...(replyContinuation !== undefined ? { replyContinuation } : {}),
  };
}

function parseCommentThread(
  thread: Record<string, unknown>,
  entityMap: Map<string, Record<string, unknown>>,
): VideoComment | null {
  const commentNode = asRecord(thread.comment);
  let legacy: Record<string, unknown> | null = null;
  let viewModel: Record<string, unknown> | null = null;
  if (commentNode !== null) {
    legacy =
      asRecord(commentNode.commentRenderer) ??
      (isLegacyCommentLike(commentNode) ? commentNode : null);
    viewModel =
      asRecord(commentNode.commentViewModel) ??
      (isViewModelLike(commentNode) ? commentNode : null);
  }
  if (legacy === null) legacy = asRecord(thread.commentRenderer);
  if (viewModel === null) viewModel = asRecord(thread.commentViewModel);
  if (legacy === null && viewModel === null) return null;
  return buildComment(legacy, viewModel, entityMap, thread, true);
}

function buildCommentsFromEntities(
  entityMap: Map<string, Record<string, unknown>>,
): VideoComment[] {
  const entries = Array.from(entityMap.entries());
  const isTopLevel = (entity: Record<string, unknown>): boolean => {
    const props = asRecord(entity.properties);
    const level = props?.replyLevel;
    if (typeof level === "number" && Number.isFinite(level)) return level === 0;
    if (typeof level === "string" && level.trim().length > 0) {
      const parsed = Number(level);
      if (Number.isFinite(parsed)) return parsed === 0;
    }
    return true;
  };
  let chosen = entries.filter(([, entity]) => isTopLevel(entity));
  if (chosen.length === 0) chosen = entries;
  const out: VideoComment[] = [];
  const seen = new Set<string>();
  for (const [mapId, entity] of chosen) {
    const props = asRecord(entity.properties);
    const id =
      nonEmptyString(props?.commentId) ||
      nonEmptyString(entity.commentId) ||
      nonEmptyString(mapId) ||
      nonEmptyString(entity.key);
    if (id.length === 0 || seen.has(id)) continue;
    const parsed = buildEntityOnlyComment(id, entity);
    if (parsed === null) continue;
    seen.add(id);
    out.push(parsed);
  }
  return out;
}

function collectContinuationItemArrays(root: Record<string, unknown>): unknown[][] {
  const out: unknown[][] = [];
  const endpoints = asArray(root.onResponseReceivedEndpoints);
  for (const endpoint of endpoints) {
    const rec = asRecord(endpoint);
    if (rec === null) continue;
    for (const key of ["reloadContinuationItemsCommand", "appendContinuationItemsAction"]) {
      const command = asRecord(rec[key]);
      if (command === null) continue;
      if (Array.isArray(command.continuationItems)) out.push(command.continuationItems);
    }
    const exec = asRecord(rec.commandExecutorCommand);
    if (exec !== null) {
      for (const rawCommand of asArray(exec.commands)) {
        const command = asRecord(rawCommand);
        if (command === null) continue;
        for (const key of ["reloadContinuationItemsCommand", "appendContinuationItemsAction"]) {
          const inner = asRecord(command[key]);
          if (inner !== null && Array.isArray(inner.continuationItems)) {
            out.push(inner.continuationItems);
          }
        }
      }
    }
  }
  if (Array.isArray(root.continuationItems)) out.push(root.continuationItems);
  return out;
}

function containsCommentMarker(node: unknown): boolean {
  let found = false;
  walkObjects(
    node,
    (rec) => {
      if (
        rec.commentThreadRenderer !== undefined ||
        rec.commentRenderer !== undefined ||
        rec.commentViewModel !== undefined ||
        rec.commentEntityPayload !== undefined
      ) {
        found = true;
        return true;
      }
      return false;
    },
    4000,
  );
  return found;
}

function collectCommentRegions(root: Record<string, unknown>): unknown[] {
  const continuationArrays = collectContinuationItemArrays(root);
  if (continuationArrays.length > 0) {
    const regions: unknown[] = [];
    for (const items of continuationArrays) {
      for (const item of items) regions.push(item);
    }
    return regions;
  }

  const panelRegions: unknown[] = [];
  for (const rawPanel of asArray(root.engagementPanels)) {
    const panel =
      asRecord(asRecord(rawPanel)?.engagementPanelSectionListRenderer) ?? asRecord(rawPanel);
    if (panel === null) continue;
    const identifier =
      nonEmptyString(panel.panelIdentifier) || nonEmptyString(panel.targetId);
    const content = panel.content ?? panel;
    if (/comment/i.test(identifier) || containsCommentMarker(content)) {
      panelRegions.push(content);
    }
  }
  if (panelRegions.length > 0) return panelRegions;

  const sectionRegions: unknown[] = [];
  walkObjects(
    root,
    (rec) => {
      const section = asRecord(rec.itemSectionRenderer);
      if (section === null) return false;
      const identifier = nonEmptyString(section.sectionIdentifier);
      const contents = section.contents;
      if (/comment/i.test(identifier) || containsCommentMarker(contents)) {
        for (const item of asArray(contents)) sectionRegions.push(item);
        return true;
      }
      return false;
    },
    30000,
  );
  if (sectionRegions.length > 0) return sectionRegions;

  return [root];
}

interface RegionParseResult {
  readonly comments: VideoComment[];
  readonly continuation?: string;
}

function parseRegionItems(
  regions: readonly unknown[],
  entityMap: Map<string, Record<string, unknown>>,
): RegionParseResult {
  const comments: VideoComment[] = [];
  const seenIds = new Set<string>();
  let continuation: string | undefined;
  const addComment = (comment: VideoComment | null): void => {
    if (comment === null) return;
    if (seenIds.has(comment.id)) return;
    seenIds.add(comment.id);
    comments.push(comment);
  };

  const stack: unknown[] = [];
  for (let i = regions.length - 1; i >= 0; i--) stack.push(regions[i]);
  const visited = new WeakSet<object>();
  let steps = 0;
  while (stack.length > 0 && steps < 100000) {
    steps += 1;
    const node = stack.pop();
    if (node === null || typeof node !== "object") continue;
    if (visited.has(node)) continue;
    visited.add(node);
    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
      continue;
    }
    const rec = node as Record<string, unknown>;

    const thread = asRecord(rec.commentThreadRenderer);
    if (thread !== null) {
      addComment(parseCommentThread(thread, entityMap));
      continue;
    }
    const legacy = asRecord(rec.commentRenderer);
    if (legacy !== null) {
      addComment(buildComment(legacy, null, entityMap, null, true));
      continue;
    }
    const viewModel = asRecord(rec.commentViewModel);
    if (viewModel !== null) {
      addComment(buildComment(null, viewModel, entityMap, null, true));
      continue;
    }
    if (rec.continuationItemRenderer !== undefined) {
      const token = findContinuationToken(rec.continuationItemRenderer, 400);
      if (token !== undefined) continuation = token;
      continue;
    }
    if (rec.commentEntityPayload !== undefined) continue;
    if (isLegacyCommentLike(rec)) {
      addComment(buildComment(rec, null, entityMap, null, true));
      continue;
    }
    if (isViewModelLike(rec)) {
      addComment(buildComment(null, rec, entityMap, null, true));
      continue;
    }

    const keys = Object.keys(rec);
    for (let i = keys.length - 1; i >= 0; i--) {
      const key = keys[i];
      if (key === "frameworkUpdates" || key === "sortFilterSubMenuRenderer") continue;
      if (key === "commentEntityPayload") continue;
      const value = rec[key];
      if (value !== null && typeof value === "object") stack.push(value);
    }
  }

  return continuation !== undefined ? { comments, continuation } : { comments };
}

function findTotalCount(root: Record<string, unknown>): number | undefined {
  let total: number | undefined;
  walkObjects(
    root,
    (rec) => {
      if (total !== undefined) return true;
      const header = asRecord(rec.commentsHeaderRenderer);
      if (header === null) return false;
      const text = readText(header.countText);
      if (text.length > 0 && /[0-9]/.test(text)) {
        const parsed = parseCompactCount(text);
        total = parsed;
      }
      return true;
    },
    30000,
  );
  return total;
}

interface CommentsCoreResult {
  readonly comments: VideoComment[];
  readonly totalCount?: number;
  readonly continuation?: string;
}

function parseCommentsCore(root: Record<string, unknown>): CommentsCoreResult {
  const entityMap = collectCommentEntities(root);
  const regions = collectCommentRegions(root);
  const regionResult = parseRegionItems(regions, entityMap);
  let comments = regionResult.comments;
  if (comments.length === 0 && entityMap.size > 0) {
    comments = buildCommentsFromEntities(entityMap);
  }
  const totalCount = findTotalCount(root);
  return {
    comments,
    ...(totalCount !== undefined ? { totalCount } : {}),
    ...(regionResult.continuation !== undefined
      ? { continuation: regionResult.continuation }
      : {}),
  };
}

/**
 * Parses an InnerTube next / continuation response into comments plus paging
 * and sort tokens. Supports legacy commentRenderer, entity-based
 * commentViewModel + commentEntityPayload, and commentThreadRenderer shapes.
 * Never throws; malformed input yields an empty page.
 */
export function parseCommentsFromNextResponse(payload: unknown): CommentsPage {
  try {
    const root = asRecord(payload);
    if (root === null) return { comments: [], sortTokens: {} };
    const core = parseCommentsCore(root);
    const sortTokens = extractCommentSortTokens(root);
    return {
      comments: core.comments,
      ...(core.totalCount !== undefined ? { totalCount: core.totalCount } : {}),
      ...(core.continuation !== undefined ? { continuation: core.continuation } : {}),
      sortTokens,
    };
  } catch {
    return { comments: [], sortTokens: {} };
  }
}

/**
 * Parses a comments reply continuation response. Never throws.
 */
export function parseRepliesContinuation(payload: unknown): {
  replies: VideoComment[];
  continuation?: string;
} {
  try {
    const root = asRecord(payload);
    if (root === null) return { replies: [] };
    const core = parseCommentsCore(root);
    return {
      replies: core.comments,
      ...(core.continuation !== undefined ? { continuation: core.continuation } : {}),
    };
  } catch {
    return { replies: [] };
  }
}

// ---------------------------------------------------------------------------
// Chapters
// ---------------------------------------------------------------------------

interface ChapterEntry {
  readonly title: string;
  readonly startMs: number;
  readonly thumbnailUrl?: string;
}

function finalizeChapters(entries: readonly ChapterEntry[], durationMs?: number): VideoChapter[] {
  if (entries.length === 0) return [];
  const validDuration =
    typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs > 0
      ? Math.floor(durationMs)
      : undefined;
  const byStart = new Map<number, { title: string; startMs: number; thumbnailUrl?: string }>();
  for (const entry of entries) {
    if (!Number.isFinite(entry.startMs) || entry.startMs < 0) continue;
    const start = Math.floor(entry.startMs);
    const title = entry.title.trim();
    if (title.length === 0) continue;
    const existing = byStart.get(start);
    if (existing === undefined) {
      byStart.set(start, {
        title,
        startMs: start,
        ...(entry.thumbnailUrl !== undefined ? { thumbnailUrl: entry.thumbnailUrl } : {}),
      });
      continue;
    }
    if (existing.thumbnailUrl === undefined && entry.thumbnailUrl !== undefined) {
      existing.thumbnailUrl = entry.thumbnailUrl;
    }
    if (existing.title.length === 0 && title.length > 0) {
      existing.title = title;
    }
  }
  const sorted = Array.from(byStart.values()).sort((a, b) => a.startMs - b.startMs);
  const out: VideoChapter[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const current = sorted[i];
    const next = sorted[i + 1];
    let endMs: number | undefined;
    if (next !== undefined) {
      if (next.startMs > current.startMs) endMs = next.startMs;
    } else if (validDuration !== undefined && validDuration > current.startMs) {
      endMs = validDuration;
    }
    out.push({
      title: current.title,
      startMs: current.startMs,
      ...(endMs !== undefined ? { endMs } : {}),
      ...(current.thumbnailUrl !== undefined ? { thumbnailUrl: current.thumbnailUrl } : {}),
    });
  }
  return out;
}

function secondsToMs(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) {
    const ms = Math.round(raw * 1000);
    return Number.isSafeInteger(ms) && ms >= 0 ? ms : null;
  }
  if (typeof raw === "string" && raw.trim().length > 0) {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0) {
      const ms = Math.round(parsed * 1000);
      return Number.isSafeInteger(ms) && ms >= 0 ? ms : null;
    }
  }
  return null;
}

function parseChapterRenderer(rec: Record<string, unknown>): ChapterEntry | null {
  const title = readText(rec.title);
  if (title.length === 0) return null;
  let startMs: number | null = null;
  const rangeStart = rec.timeRangeStartMillis;
  if (typeof rangeStart === "number" && Number.isFinite(rangeStart) && rangeStart >= 0) {
    startMs = rangeStart;
  } else if (
    typeof rec.startTimeMillis === "number" &&
    Number.isFinite(rec.startTimeMillis) &&
    rec.startTimeMillis >= 0
  ) {
    startMs = rec.startTimeMillis;
  } else if (typeof rec.startMs === "number" && Number.isFinite(rec.startMs) && rec.startMs >= 0) {
    startMs = rec.startMs;
  } else {
    const watchEndpoint = findKeyRecord(rec, "watchEndpoint", 600);
    if (watchEndpoint !== null) {
      startMs = secondsToMs(watchEndpoint.startTimeSeconds ?? watchEndpoint.startTimeMs);
      if (startMs === null && typeof watchEndpoint.startTimeMillis === "number") {
        const direct = watchEndpoint.startTimeMillis;
        if (Number.isFinite(direct) && direct >= 0) startMs = direct;
      }
    }
  }
  if (startMs === null) return null;
  const thumbnailUrl = pickThumbnailUrl(rec.thumbnail) ?? pickThumbnailUrl(rec.thumbnailUrl);
  return {
    title,
    startMs,
    ...(thumbnailUrl !== undefined ? { thumbnailUrl } : {}),
  };
}

function parseMacroMarkersItem(rec: Record<string, unknown>): ChapterEntry | null {
  const title = readText(rec.title) || readText(rec.headline);
  if (title.length === 0) return null;
  let startMs: number | null = null;
  const watchEndpoint = findKeyRecord(rec, "watchEndpoint", 600);
  if (watchEndpoint !== null) {
    const fromSeconds = secondsToMs(watchEndpoint.startTimeSeconds);
    if (fromSeconds !== null) startMs = fromSeconds;
    else if (typeof watchEndpoint.startTimeMillis === "number") {
      const direct = watchEndpoint.startTimeMillis;
      if (Number.isFinite(direct) && direct >= 0) startMs = direct;
    } else if (typeof watchEndpoint.startTimeMs === "number") {
      const direct = watchEndpoint.startTimeMs;
      if (Number.isFinite(direct) && direct >= 0) startMs = direct;
    }
  }
  if (startMs === null) {
    const timeText =
      readText(rec.timeDescription) ||
      readText(rec.timestamp) ||
      readText(rec.startTimeText);
    if (timeText.length > 0) startMs = parseTimestampToMs(timeText);
  }
  if (startMs === null) {
    const rangeStart = rec.timeRangeStartMillis;
    if (typeof rangeStart === "number" && Number.isFinite(rangeStart) && rangeStart >= 0) {
      startMs = rangeStart;
    }
  }
  if (startMs === null) return null;
  const thumbnailUrl = pickThumbnailUrl(rec.thumbnail) ?? pickThumbnailUrl(rec.thumbnailUrl);
  return {
    title,
    startMs,
    ...(thumbnailUrl !== undefined ? { thumbnailUrl } : {}),
  };
}

/**
 * Parses video chapters from playerOverlays chapterRenderer entries and/or
 * macroMarkersListItemRenderer entries in engagement panels. Sorts by startMs,
 * dedupes by start time, and fills endMs from the next chapter or durationMs.
 * Never throws.
 */
export function parseChaptersFromNextResponse(
  payload: unknown,
  durationMs?: number,
): VideoChapter[] {
  try {
    if (payload === null || typeof payload !== "object") return [];
    const entries: ChapterEntry[] = [];
    walkObjects(
      payload,
      (rec) => {
        const chapterRenderer = asRecord(rec.chapterRenderer);
        if (chapterRenderer !== null) {
          const entry = parseChapterRenderer(chapterRenderer);
          if (entry !== null) entries.push(entry);
        }
        const macroMarkers = asRecord(rec.macroMarkersListItemRenderer);
        if (macroMarkers !== null) {
          const entry = parseMacroMarkersItem(macroMarkers);
          if (entry !== null) entries.push(entry);
        }
        return false;
      },
      60000,
    );
    return finalizeChapters(entries, durationMs);
  } catch {
    return [];
  }
}

const DESCRIPTION_CHAPTER_RE =
  /^(\d{1,2}:\d{2}:\d{2}|\d{1,3}:\d{2})(?=$|[\s\-\u2013\u2014|]|:\s)\s*[-\u2013\u2014:|]?\s*(.+)$/;

/**
 * Fallback description parser for lines with a leading timestamp such as
 * "0:00 Intro" or "1:23:45 Outro". Requires at least two chapters.
 */
export function parseDescriptionChapters(
  description: string,
  durationMs?: number,
): VideoChapter[] {
  try {
    if (typeof description !== "string" || description.length === 0) return [];
    const entries: ChapterEntry[] = [];
    for (const rawLine of description.split(/\r?\n/)) {
      let line = rawLine.trim();
      if (line.length === 0) continue;
      line = line.replace(/^[-*\u2022\u00b7]\s+/, "");
      const match = DESCRIPTION_CHAPTER_RE.exec(line);
      if (match === null) continue;
      const startMs = parseTimestampToMs(match[1]);
      if (startMs === null) continue;
      const title = (match[2] ?? "").trim();
      if (title.length === 0) continue;
      entries.push({ title, startMs });
    }
    if (entries.length < 2) return [];
    return finalizeChapters(entries, durationMs);
  } catch {
    return [];
  }
}

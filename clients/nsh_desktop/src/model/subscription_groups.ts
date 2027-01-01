// Pure Preet subscription groups store: immutable channel groups, unread badge
// math, and schema-validated JSON backup/restore.
// Zero "nsh" imports, zero node:* imports, zero raw color literals, zero network
// calls, zero input mutation, never throws.

export const SUBSCRIPTION_GROUPS_SCHEMA = "preet.subscription_groups.v1";
export const SUBSCRIPTION_GROUPS_VERSION = 1;
export const MAX_SUBSCRIPTION_GROUPS = 64;
export const MAX_CHANNELS_PER_GROUP = 500;
export const MAX_SEEN_IDS = 5000;
export const MAX_GROUPS_PAYLOAD_BYTES = 512 * 1024;

const MAX_GROUP_ID_LEN = 128;
const MAX_GROUP_NAME_LEN = 120;
const MAX_ICON_LEN = 120;
const MAX_CHANNEL_ID_LEN = 128;
const MAX_VIDEO_ID_LEN = 64;
const ID_PATTERN = /^[A-Za-z0-9_.:-]+$/;
const CONTROL_CHARS = /[\u0000-\u001F\u007F]+/g;
const textEncoder = new TextEncoder();

export interface SubscriptionGroup {
  readonly id: string;
  readonly name: string;
  readonly icon?: string;
  readonly channelIds: readonly string[];
  readonly notifyEnabled: boolean;
  readonly sortOrder: number;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
}

export interface SubscriptionFeedItem {
  readonly videoId: string;
  readonly channelId: string;
  readonly channelTitle: string;
  readonly title: string;
  readonly publishedAtMs: number;
  readonly durationText?: string;
  readonly durationMs?: number;
  readonly viewCountText?: string;
  readonly thumbnailUrl?: string;
  readonly isShort?: boolean;
  readonly isLive?: boolean;
  readonly seen?: boolean;
}

export interface SubscriptionGroupStore {
  readonly groups: readonly SubscriptionGroup[];
  readonly seenVideoIds: readonly string[];
  readonly mutedChannelIds: readonly string[];
}

export interface CreateGroupInput {
  readonly name?: string;
  readonly icon?: string;
  readonly channelIds?: readonly string[];
  readonly notifyEnabled?: boolean;
}

export interface SerializedSubscriptionGroupsJson {
  readonly schema: typeof SUBSCRIPTION_GROUPS_SCHEMA;
  readonly version: typeof SUBSCRIPTION_GROUPS_VERSION;
  readonly exportedAtMs: number;
  readonly groups: readonly SubscriptionGroup[];
  readonly seenVideoIds: readonly string[];
  readonly mutedChannelIds: readonly string[];
}

export type SubscriptionGroupsParseResult =
  | {
      readonly ok: true;
      readonly store: SubscriptionGroupStore;
      readonly skippedGroups: number;
    }
  | { readonly ok: false; readonly error: string };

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
  const points = Array.from(cleaned);
  return points.slice(0, maxLen).join("").trim();
}

function cleanToken(value: unknown, maxLen: number): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLen) return "";
  return ID_PATTERN.test(trimmed) ? trimmed : "";
}

function cleanIcon(value: unknown): string | undefined {
  const cleaned = cleanInline(value, MAX_ICON_LEN);
  return cleaned.length > 0 ? cleaned : undefined;
}

function cleanChannelIds(raw: unknown, cap: number = MAX_CHANNELS_PER_GROUP): readonly string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of raw) {
    const id = cleanToken(entry, MAX_CHANNEL_ID_LEN);
    if (id.length === 0) continue;
    const key = id.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(id);
    if (out.length >= cap) break;
  }
  return out;
}

function cleanSeenIds(raw: unknown, cap: number = MAX_SEEN_IDS): readonly string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of raw) {
    const id = cleanToken(entry, MAX_VIDEO_ID_LEN);
    if (id.length === 0 || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  // Bounded FIFO: keep the most recent ids when over cap.
  return out.length > cap ? out.slice(out.length - cap) : out;
}

function compareGroups(a: SubscriptionGroup, b: SubscriptionGroup): number {
  if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
  if (a.createdAtMs !== b.createdAtMs) return a.createdAtMs - b.createdAtMs;
  return compareAsc(a.id, b.id);
}

function normalizeGroup(raw: unknown, fallbackNowMs: number): SubscriptionGroup | null {
  if (!isRecord(raw)) return null;
  const id = cleanToken(raw.id, MAX_GROUP_ID_LEN);
  if (id.length === 0) return null;
  const name = cleanInline(raw.name, MAX_GROUP_NAME_LEN);
  if (name.length === 0) return null;
  const icon = cleanIcon(raw.icon);
  const channelIds = cleanChannelIds(raw.channelIds);
  const notifyEnabled = raw.notifyEnabled === true;
  const sortOrderRaw = normalizeTimestampMs(raw.sortOrder);
  const createdAtMs = normalizeTimestampMs(raw.createdAtMs) ?? normalizeTimestampMs(fallbackNowMs) ?? 0;
  const updatedAtMs = normalizeTimestampMs(raw.updatedAtMs) ?? createdAtMs;
  return {
    id,
    name,
    ...(icon !== undefined ? { icon } : {}),
    channelIds,
    notifyEnabled,
    sortOrder: sortOrderRaw ?? 0,
    createdAtMs,
    updatedAtMs,
  };
}

function normalizeGroups(raw: readonly unknown[], fallbackNowMs: number): {
  groups: readonly SubscriptionGroup[];
  skipped: number;
} {
  const byId = new Map<string, SubscriptionGroup>();
  let skipped = 0;
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      const group = normalizeGroup(entry, fallbackNowMs);
      if (!group) {
        skipped += 1;
        continue;
      }
      const key = group.id.toLowerCase();
      if (byId.has(key)) {
        skipped += 1;
        continue;
      }
      byId.set(key, group);
      if (byId.size >= MAX_SUBSCRIPTION_GROUPS) break;
    }
  }
  const groups = Array.from(byId.values()).sort(compareGroups);
  return { groups: reindexGroups(groups), skipped };
}

function reindexGroups(groups: readonly SubscriptionGroup[]): readonly SubscriptionGroup[] {
  return groups.map((group, index) =>
    group.sortOrder === index ? group : { ...group, sortOrder: index },
  );
}

function isNormalizedStore(store: Record<string, unknown>): boolean {
  const groups = store.groups;
  if (!Array.isArray(groups) || groups.length > MAX_SUBSCRIPTION_GROUPS) return false;
  const groupKeys = new Set<string>();
  for (let i = 0; i < groups.length; i += 1) {
    const raw = groups[i];
    if (!isRecord(raw)) return false;
    const id = cleanToken(raw.id, MAX_GROUP_ID_LEN);
    if (id.length === 0 || id !== raw.id) return false;
    const key = id.toLowerCase();
    if (groupKeys.has(key)) return false;
    groupKeys.add(key);
    if (cleanInline(raw.name, MAX_GROUP_NAME_LEN) !== raw.name || raw.name.length === 0) {
      return false;
    }
    if (raw.sortOrder !== i) return false;
    if (!Array.isArray(raw.channelIds) || raw.channelIds.length > MAX_CHANNELS_PER_GROUP) {
      return false;
    }
    const seenChannels = new Set<string>();
    for (const channelId of raw.channelIds) {
      const cleaned = cleanToken(channelId, MAX_CHANNEL_ID_LEN);
      if (cleaned.length === 0 || cleaned !== channelId) return false;
      const ck = cleaned.toLowerCase();
      if (seenChannels.has(ck)) return false;
      seenChannels.add(ck);
    }
  }
  const seenIds = store.seenVideoIds;
  if (!Array.isArray(seenIds) || seenIds.length > MAX_SEEN_IDS) return false;
  const seenSet = new Set<string>();
  for (const entry of seenIds) {
    const id = cleanToken(entry, MAX_VIDEO_ID_LEN);
    if (id.length === 0 || id !== entry || seenSet.has(id)) return false;
    seenSet.add(id);
  }
  const muted = store.mutedChannelIds;
  if (!Array.isArray(muted) || muted.length > MAX_SEEN_IDS) return false;
  const mutedSet = new Set<string>();
  for (const entry of muted) {
    const id = cleanToken(entry, MAX_CHANNEL_ID_LEN);
    if (id.length === 0 || id !== entry || mutedSet.has(id)) return false;
    mutedSet.add(id.toLowerCase());
  }
  return true;
}

function normalizeStore(store: unknown): SubscriptionGroupStore {
  if (!isRecord(store)) return createEmptyGroupStore();
  if (isNormalizedStore(store)) return store as unknown as SubscriptionGroupStore;
  const groupsRaw = Array.isArray(store.groups) ? store.groups : [];
  const { groups } = normalizeGroups(groupsRaw, 0);
  const seenVideoIds = cleanSeenIds(store.seenVideoIds);
  const mutedChannelIds = cleanChannelIds(store.mutedChannelIds, MAX_SEEN_IDS);
  return { groups, seenVideoIds, mutedChannelIds };
}

export function createEmptyGroupStore(): SubscriptionGroupStore {
  return { groups: [], seenVideoIds: [], mutedChannelIds: [] };
}

function makeGroupId(name: string, groups: readonly SubscriptionGroup[], nowMs: number): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32) || "group";
  const base = `grp_${nowMs.toString(36)}_${slug}`;
  const taken = new Set(groups.map((g) => g.id.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let suffix = 2; suffix < 1000; suffix += 1) {
    const candidate = `${base}_${suffix}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return `${base}_${groups.length + 1}`;
}

export function createGroup(
  store: SubscriptionGroupStore,
  input: CreateGroupInput,
  nowMs: number = Date.now(),
): { store: SubscriptionGroupStore; group: SubscriptionGroup | null } {
  const current = normalizeStore(store);
  if (current.groups.length >= MAX_SUBSCRIPTION_GROUPS) {
    return { store: current, group: null };
  }
  if (!isRecord(input)) return { store: current, group: null };
  const name = cleanInline(input.name, MAX_GROUP_NAME_LEN);
  if (name.length === 0) return { store: current, group: null };

  const timestamp = normalizeTimestampMs(nowMs) ?? 0;
  const id = makeGroupId(name, current.groups, timestamp);
  const icon = cleanIcon(input.icon);
  const channelIds = cleanChannelIds(input.channelIds);
  const nextOrder =
    current.groups.reduce((max, group) => Math.max(max, group.sortOrder), -1) + 1;
  const group: SubscriptionGroup = {
    id,
    name,
    ...(icon !== undefined ? { icon } : {}),
    channelIds,
    notifyEnabled: input.notifyEnabled === true,
    sortOrder: nextOrder,
    createdAtMs: timestamp,
    updatedAtMs: timestamp,
  };
  const groups = reindexGroups([...current.groups, group]);
  const created = groups.find((g) => g.id === id) ?? group;
  return {
    store: { ...current, groups },
    group: created,
  };
}

function findGroupIndex(groups: readonly SubscriptionGroup[], groupId: string): number {
  const key = typeof groupId === "string" ? groupId.trim().toLowerCase() : "";
  if (key.length === 0) return -1;
  return groups.findIndex((group) => group.id.toLowerCase() === key);
}

function updateGroup(
  current: SubscriptionGroupStore,
  index: number,
  patch: (group: SubscriptionGroup) => SubscriptionGroup | null,
): SubscriptionGroupStore {
  const existing = current.groups[index];
  const updated = patch(existing);
  if (!updated || updated === existing) return current;
  const groups = current.groups.map((group, i) => (i === index ? updated : group));
  return { ...current, groups };
}

export function renameGroup(
  store: SubscriptionGroupStore,
  groupId: string,
  name: string,
  nowMs: number = Date.now(),
): SubscriptionGroupStore {
  const current = normalizeStore(store);
  const index = findGroupIndex(current.groups, groupId);
  if (index < 0) return current;
  const cleaned = cleanInline(name, MAX_GROUP_NAME_LEN);
  if (cleaned.length === 0) return current;
  const timestamp = normalizeTimestampMs(nowMs) ?? 0;
  return updateGroup(current, index, (group) =>
    group.name === cleaned ? group : { ...group, name: cleaned, updatedAtMs: timestamp },
  );
}

export function deleteGroup(
  store: SubscriptionGroupStore,
  groupId: string,
): SubscriptionGroupStore {
  const current = normalizeStore(store);
  const index = findGroupIndex(current.groups, groupId);
  if (index < 0) return current;
  const remaining = current.groups.filter((_, i) => i !== index);
  return { ...current, groups: reindexGroups(remaining) };
}

export function addChannelToGroup(
  store: SubscriptionGroupStore,
  groupId: string,
  channelId: string,
  nowMs: number = Date.now(),
): SubscriptionGroupStore {
  const current = normalizeStore(store);
  const index = findGroupIndex(current.groups, groupId);
  if (index < 0) return current;
  const id = cleanToken(channelId, MAX_CHANNEL_ID_LEN);
  if (id.length === 0) return current;
  const timestamp = normalizeTimestampMs(nowMs) ?? 0;
  return updateGroup(current, index, (group) => {
    if (group.channelIds.length >= MAX_CHANNELS_PER_GROUP) return group;
    if (group.channelIds.some((existing) => existing.toLowerCase() === id.toLowerCase())) {
      return group;
    }
    return {
      ...group,
      channelIds: [...group.channelIds, id],
      updatedAtMs: timestamp,
    };
  });
}

export function removeChannelFromGroup(
  store: SubscriptionGroupStore,
  groupId: string,
  channelId: string,
  nowMs: number = Date.now(),
): SubscriptionGroupStore {
  const current = normalizeStore(store);
  const index = findGroupIndex(current.groups, groupId);
  if (index < 0) return current;
  const id = cleanToken(channelId, MAX_CHANNEL_ID_LEN);
  if (id.length === 0) return current;
  const timestamp = normalizeTimestampMs(nowMs) ?? 0;
  return updateGroup(current, index, (group) => {
    const key = id.toLowerCase();
    if (!group.channelIds.some((existing) => existing.toLowerCase() === key)) return group;
    return {
      ...group,
      channelIds: group.channelIds.filter((existing) => existing.toLowerCase() !== key),
      updatedAtMs: timestamp,
    };
  });
}

export function setGroupChannels(
  store: SubscriptionGroupStore,
  groupId: string,
  channelIds: readonly string[],
  nowMs: number = Date.now(),
): SubscriptionGroupStore {
  const current = normalizeStore(store);
  const index = findGroupIndex(current.groups, groupId);
  if (index < 0) return current;
  const nextIds = cleanChannelIds(channelIds);
  const timestamp = normalizeTimestampMs(nowMs) ?? 0;
  return updateGroup(current, index, (group) => {
    const same =
      group.channelIds.length === nextIds.length &&
      group.channelIds.every((id, i) => id === nextIds[i]);
    if (same) return group;
    return { ...group, channelIds: nextIds, updatedAtMs: timestamp };
  });
}

export function toggleGroupNotify(
  store: SubscriptionGroupStore,
  groupId: string,
  enabled?: boolean,
  nowMs: number = Date.now(),
): SubscriptionGroupStore {
  const current = normalizeStore(store);
  const index = findGroupIndex(current.groups, groupId);
  if (index < 0) return current;
  const timestamp = normalizeTimestampMs(nowMs) ?? 0;
  return updateGroup(current, index, (group) => {
    const nextEnabled = typeof enabled === "boolean" ? enabled : !group.notifyEnabled;
    if (group.notifyEnabled === nextEnabled) return group;
    return { ...group, notifyEnabled: nextEnabled, updatedAtMs: timestamp };
  });
}

export function reorderGroups(
  store: SubscriptionGroupStore,
  orderedIds: readonly string[],
  nowMs: number = Date.now(),
): SubscriptionGroupStore {
  const current = normalizeStore(store);
  if (current.groups.length === 0 || !Array.isArray(orderedIds)) return current;
  const timestamp = normalizeTimestampMs(nowMs) ?? 0;
  const byKey = new Map<string, SubscriptionGroup>();
  for (const group of current.groups) byKey.set(group.id.toLowerCase(), group);
  const ordered: SubscriptionGroup[] = [];
  const used = new Set<string>();
  for (const raw of orderedIds) {
    const key = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    if (key.length === 0 || used.has(key)) continue;
    const group = byKey.get(key);
    if (!group) continue;
    used.add(key);
    ordered.push(group);
  }
  for (const group of current.groups) {
    const key = group.id.toLowerCase();
    if (used.has(key)) continue;
    used.add(key);
    ordered.push(group);
  }
  let changed = false;
  const groups = ordered.map((group, index) => {
    if (group.sortOrder === index) return group;
    changed = true;
    return { ...group, sortOrder: index, updatedAtMs: timestamp };
  });
  if (!changed) return current;
  return { ...current, groups };
}

function sortItemsNewestFirst(items: readonly SubscriptionFeedItem[]): SubscriptionFeedItem[] {
  if (!Array.isArray(items)) return [];
  const decorated: Array<{ item: SubscriptionFeedItem; index: number }> = [];
  items.forEach((item, index) => {
    if (isRecord(item)) decorated.push({ item: item as unknown as SubscriptionFeedItem, index });
  });
  decorated.sort((a, b) => {
    const pa = typeof a.item.publishedAtMs === "number" && Number.isFinite(a.item.publishedAtMs)
      ? a.item.publishedAtMs
      : 0;
    const pb = typeof b.item.publishedAtMs === "number" && Number.isFinite(b.item.publishedAtMs)
      ? b.item.publishedAtMs
      : 0;
    if (pb !== pa) return pb - pa;
    return a.index - b.index;
  });
  return decorated.map((entry) => entry.item);
}

export function filterFeedByGroup(
  items: readonly SubscriptionFeedItem[],
  store: SubscriptionGroupStore,
  groupId: string | null | undefined,
): readonly SubscriptionFeedItem[] {
  const sorted = sortItemsNewestFirst(items);
  if (groupId === null || groupId === undefined || groupId === "all") return sorted;
  const current = normalizeStore(store);
  const index = findGroupIndex(current.groups, groupId);
  if (index < 0) return [];
  const channelKeys = new Set(
    current.groups[index].channelIds.map((id) => id.toLowerCase()),
  );
  return sorted.filter(
    (item) =>
      typeof item.channelId === "string" && channelKeys.has(item.channelId.toLowerCase()),
  );
}

function seenSetFrom(seenVideoIds: readonly string[]): Set<string> {
  const set = new Set<string>();
  if (!Array.isArray(seenVideoIds)) return set;
  for (const entry of seenVideoIds) {
    if (typeof entry === "string" && entry.length > 0) set.add(entry);
  }
  return set;
}

export function computeUnreadCount(
  items: readonly SubscriptionFeedItem[],
  seenVideoIds: readonly string[],
): number {
  if (!Array.isArray(items) || items.length === 0) return 0;
  const seen = seenSetFrom(seenVideoIds);
  let count = 0;
  for (const item of items) {
    if (!isRecord(item)) continue;
    const videoId = typeof item.videoId === "string" ? item.videoId : "";
    if (videoId.length === 0) continue;
    if (!seen.has(videoId)) count += 1;
  }
  return count;
}

export function computeGroupUnreadCounts(
  items: readonly SubscriptionFeedItem[],
  store: SubscriptionGroupStore,
): Readonly<Record<string, number>> {
  const current = normalizeStore(store);
  const counts: Record<string, number> = {};
  counts["all"] = computeUnreadCount(items, current.seenVideoIds);
  for (const group of current.groups) {
    counts[group.id] = computeUnreadCount(
      filterFeedByGroup(items, current, group.id),
      current.seenVideoIds,
    );
  }
  return counts;
}

export function computeChannelUnreadCounts(
  items: readonly SubscriptionFeedItem[],
  seenVideoIds: readonly string[],
): Readonly<Record<string, number>> {
  const counts: Record<string, number> = {};
  if (!Array.isArray(items)) return counts;
  const seen = seenSetFrom(seenVideoIds);
  for (const item of items) {
    if (!isRecord(item)) continue;
    const channelId = typeof item.channelId === "string" ? item.channelId.trim() : "";
    const videoId = typeof item.videoId === "string" ? item.videoId : "";
    if (channelId.length === 0 || videoId.length === 0) continue;
    if (seen.has(videoId)) continue;
    counts[channelId] = (counts[channelId] ?? 0) + 1;
  }
  return counts;
}

export function markItemsSeen(
  store: SubscriptionGroupStore,
  videoIds: readonly string[],
): SubscriptionGroupStore {
  const current = normalizeStore(store);
  if (!Array.isArray(videoIds) || videoIds.length === 0) return current;
  const merged = [...current.seenVideoIds];
  const present = new Set(merged);
  let changed = false;
  for (const raw of videoIds) {
    const id = cleanToken(raw, MAX_VIDEO_ID_LEN);
    if (id.length === 0 || present.has(id)) continue;
    present.add(id);
    merged.push(id);
    changed = true;
  }
  if (!changed) return current;
  const bounded = merged.length > MAX_SEEN_IDS ? merged.slice(merged.length - MAX_SEEN_IDS) : merged;
  return { ...current, seenVideoIds: bounded };
}

export function markChannelSeen(
  store: SubscriptionGroupStore,
  items: readonly SubscriptionFeedItem[],
  channelId: string,
): SubscriptionGroupStore {
  const current = normalizeStore(store);
  const target = cleanToken(channelId, MAX_CHANNEL_ID_LEN);
  if (target.length === 0 || !Array.isArray(items)) return current;
  const key = target.toLowerCase();
  const ids: string[] = [];
  for (const item of items) {
    if (!isRecord(item)) continue;
    if (typeof item.channelId !== "string" || item.channelId.toLowerCase() !== key) continue;
    if (typeof item.videoId === "string" && item.videoId.length > 0) ids.push(item.videoId);
  }
  return markItemsSeen(current, ids);
}

export function markAllSeen(
  store: SubscriptionGroupStore,
  items: readonly SubscriptionFeedItem[],
): SubscriptionGroupStore {
  const current = normalizeStore(store);
  if (!Array.isArray(items)) return current;
  const ids: string[] = [];
  for (const item of items) {
    if (!isRecord(item)) continue;
    if (typeof item.videoId === "string" && item.videoId.length > 0) ids.push(item.videoId);
  }
  return markItemsSeen(current, ids);
}

export function exportSubscriptionGroupsJson(
  store: SubscriptionGroupStore,
  exportedAtMs: number = Date.now(),
): string {
  const current = normalizeStore(store);
  const payload: SerializedSubscriptionGroupsJson = {
    schema: SUBSCRIPTION_GROUPS_SCHEMA,
    version: SUBSCRIPTION_GROUPS_VERSION,
    exportedAtMs: normalizeTimestampMs(exportedAtMs) ?? 0,
    groups: current.groups,
    seenVideoIds: current.seenVideoIds,
    mutedChannelIds: current.mutedChannelIds,
  };
  return JSON.stringify(payload);
}

export function parseSubscriptionGroupsJson(text: string): SubscriptionGroupsParseResult {
  if (typeof text !== "string") {
    return { ok: false, error: "Subscription groups input must be a string" };
  }
  if (text.length > MAX_GROUPS_PAYLOAD_BYTES) {
    return { ok: false, error: "Subscription groups payload exceeds maximum size" };
  }
  let bytes: number;
  try {
    bytes = textEncoder.encode(text).length;
  } catch {
    return { ok: false, error: "Subscription groups input could not be read" };
  }
  if (bytes > MAX_GROUPS_PAYLOAD_BYTES) {
    return { ok: false, error: "Subscription groups payload exceeds maximum size" };
  }
  const source = text.replace(/^\ufeff/, "").trim();
  if (source.length === 0) {
    return { ok: false, error: "Subscription groups input is empty" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    return { ok: false, error: "Invalid subscription groups JSON" };
  }
  if (!isRecord(parsed)) {
    return { ok: false, error: "Subscription groups JSON must be an object" };
  }
  if (parsed.schema !== SUBSCRIPTION_GROUPS_SCHEMA) {
    return { ok: false, error: "Unsupported subscription groups schema" };
  }
  if (parsed.version !== SUBSCRIPTION_GROUPS_VERSION) {
    return { ok: false, error: "Unsupported subscription groups version" };
  }
  if (parsed.groups !== undefined && !Array.isArray(parsed.groups)) {
    return { ok: false, error: "Subscription groups JSON has an invalid groups field" };
  }
  const rawGroups = Array.isArray(parsed.groups) ? parsed.groups : [];
  const scan = rawGroups.slice(0, MAX_SUBSCRIPTION_GROUPS * 4);
  const { groups, skipped } = normalizeGroups(scan, 0);
  const skippedGroups = skipped + Math.max(0, rawGroups.length - scan.length);
  const store: SubscriptionGroupStore = {
    groups,
    seenVideoIds: cleanSeenIds(parsed.seenVideoIds),
    mutedChannelIds: cleanChannelIds(parsed.mutedChannelIds, MAX_SEEN_IDS),
  };
  return { ok: true, store, skippedGroups };
}

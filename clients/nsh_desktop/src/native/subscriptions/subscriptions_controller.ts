// Pure-state controller helpers for Preet subscriptions, channel groups,
// unseen upload tracking, and OPML/JSON import merge previews.
// Zero "nsh" imports, zero node:* imports, zero raw color literals, never throws.

import {
  addChannelToGroup,
  computeChannelUnreadCounts,
  computeGroupUnreadCounts,
  computeUnreadCount,
  createEmptyGroupStore,
  createGroup,
  deleteGroup,
  filterFeedByGroup,
  markAllSeen,
  markChannelSeen,
  markItemsSeen,
  removeChannelFromGroup,
  renameGroup,
  reorderGroups,
  toggleGroupNotify,
  type CreateGroupInput,
  type SubscriptionFeedItem,
  type SubscriptionGroup,
  type SubscriptionGroupStore,
} from "../../model/subscription_groups";
import {
  dedupeSubscriptions,
  importSubscriptionsAuto,
  type SubscriptionEntry,
  type SubscriptionFormat,
} from "./opml_io";

export interface SubscriptionsControllerState {
  readonly subscriptions: readonly SubscriptionEntry[];
  readonly groupsStore: SubscriptionGroupStore;
  readonly feedItems: readonly SubscriptionFeedItem[];
  readonly activeGroupId: string | null;
}

export interface UnseenSummary {
  readonly totalUnseen: number;
  readonly activeGroupUnseen: number;
  readonly byGroup: Readonly<Record<string, number>>;
  readonly byChannel: Readonly<Record<string, number>>;
}

export type ImportMergePreview =
  | {
      readonly ok: true;
      readonly format: SubscriptionFormat;
      readonly added: readonly SubscriptionEntry[];
      readonly alreadySubscribed: readonly SubscriptionEntry[];
      readonly merged: readonly SubscriptionEntry[];
      readonly skipped: number;
      readonly duplicates: number;
      readonly truncated: boolean;
      readonly summary: string;
    }
  | {
      readonly ok: false;
      readonly error: string;
    };

export type ApplyImportResult =
  | {
      readonly ok: true;
      readonly state: SubscriptionsControllerState;
      readonly preview: Extract<ImportMergePreview, { readonly ok: true }>;
    }
  | {
      readonly ok: false;
      readonly error: string;
    };

export function createSubscriptionsControllerState(
  initial?: Partial<SubscriptionsControllerState>,
): SubscriptionsControllerState {
  const subscriptions = dedupeSubscriptions(
    Array.isArray(initial?.subscriptions) ? initial.subscriptions : [],
  );
  const groupsStore = initial?.groupsStore ?? createEmptyGroupStore();
  const feedItems = Array.isArray(initial?.feedItems) ? initial.feedItems : [];
  const rawActive =
    typeof initial?.activeGroupId === "string" ? initial.activeGroupId.trim() : "";
  const activeGroupId =
    rawActive.length === 0 || rawActive === "all" ? null : rawActive;
  return {
    subscriptions,
    groupsStore,
    feedItems,
    activeGroupId,
  };
}

export function formatImportPreviewSummary(
  addedCount: number,
  alreadySubscribedCount: number,
): string {
  const added = Number.isFinite(addedCount) && addedCount > 0 ? Math.floor(addedCount) : 0;
  const existing =
    Number.isFinite(alreadySubscribedCount) && alreadySubscribedCount > 0
      ? Math.floor(alreadySubscribedCount)
      : 0;
  return `${added} added \u00B7 ${existing} already subscribed`;
}

export function previewSubscriptionsImport(
  existing: readonly SubscriptionEntry[],
  inputText: string,
): ImportMergePreview {
  const parsed = importSubscriptionsAuto(inputText);
  if (!parsed.ok) {
    return { ok: false, error: parsed.error };
  }
  const current = dedupeSubscriptions(Array.isArray(existing) ? existing : []);
  const existingKeys = new Set(current.map((entry) => entry.channelId.toLowerCase()));
  const added: SubscriptionEntry[] = [];
  const alreadySubscribed: SubscriptionEntry[] = [];
  for (const entry of parsed.subscriptions) {
    if (existingKeys.has(entry.channelId.toLowerCase())) {
      alreadySubscribed.push(entry);
    } else {
      added.push(entry);
    }
  }
  const merged = dedupeSubscriptions([...current, ...added]);
  return {
    ok: true,
    format: parsed.format,
    added,
    alreadySubscribed,
    merged,
    skipped: parsed.skipped,
    duplicates: parsed.duplicates,
    truncated: parsed.truncated,
    summary: formatImportPreviewSummary(added.length, alreadySubscribed.length),
  };
}

export function applySubscriptionsImport(
  state: SubscriptionsControllerState,
  inputText: string,
): ApplyImportResult {
  const preview = previewSubscriptionsImport(state.subscriptions, inputText);
  if (!preview.ok) {
    return { ok: false, error: preview.error };
  }
  return {
    ok: true,
    state: {
      ...state,
      subscriptions: preview.merged,
    },
    preview,
  };
}

export function annotateFeedItemsSeen(
  items: readonly SubscriptionFeedItem[],
  store: SubscriptionGroupStore,
): readonly SubscriptionFeedItem[] {
  if (!Array.isArray(items) || items.length === 0) return [];
  const seenSet = new Set(store.seenVideoIds);
  return items.map((item) => {
    const isSeen = seenSet.has(item.videoId);
    if (item.seen === isSeen) return item;
    return { ...item, seen: isSeen };
  });
}

export function getVisibleFeedItems(
  state: SubscriptionsControllerState,
): readonly SubscriptionFeedItem[] {
  const filtered = filterFeedByGroup(
    state.feedItems,
    state.groupsStore,
    state.activeGroupId,
  );
  return annotateFeedItemsSeen(filtered, state.groupsStore);
}

export function getUnseenUploads(
  state: SubscriptionsControllerState,
  groupId?: string | null,
): readonly SubscriptionFeedItem[] {
  const target = groupId === undefined ? state.activeGroupId : groupId;
  const filtered = filterFeedByGroup(state.feedItems, state.groupsStore, target);
  const seenSet = new Set(state.groupsStore.seenVideoIds);
  return filtered
    .filter((item) => item.videoId.length > 0 && !seenSet.has(item.videoId))
    .map((item) => (item.seen === false ? item : { ...item, seen: false }));
}

export function getUnseenSummary(
  state: SubscriptionsControllerState,
): UnseenSummary {
  const byGroup = computeGroupUnreadCounts(state.feedItems, state.groupsStore);
  const byChannel = computeChannelUnreadCounts(
    state.feedItems,
    state.groupsStore.seenVideoIds,
  );
  const totalUnseen = computeUnreadCount(
    state.feedItems,
    state.groupsStore.seenVideoIds,
  );
  const activeKey =
    state.activeGroupId === null || state.activeGroupId === "all"
      ? "all"
      : state.activeGroupId;
  const activeGroupUnseen = byGroup[activeKey] ?? 0;
  return {
    totalUnseen,
    activeGroupUnseen,
    byGroup,
    byChannel,
  };
}

export function markVideoRead(
  state: SubscriptionsControllerState,
  videoId: string,
): SubscriptionsControllerState {
  const nextStore = markItemsSeen(state.groupsStore, [videoId]);
  if (nextStore === state.groupsStore) return state;
  return { ...state, groupsStore: nextStore };
}

export function markChannelRead(
  state: SubscriptionsControllerState,
  channelId: string,
): SubscriptionsControllerState {
  const nextStore = markChannelSeen(
    state.groupsStore,
    state.feedItems,
    channelId,
  );
  if (nextStore === state.groupsStore) return state;
  return { ...state, groupsStore: nextStore };
}

export function markGroupRead(
  state: SubscriptionsControllerState,
  groupId: string | null | undefined,
): SubscriptionsControllerState {
  if (groupId === null || groupId === undefined || groupId === "all") {
    return markAllRead(state);
  }
  const itemsInGroup = filterFeedByGroup(
    state.feedItems,
    state.groupsStore,
    groupId,
  );
  if (itemsInGroup.length === 0) return state;
  const nextStore = markAllSeen(state.groupsStore, itemsInGroup);
  if (nextStore === state.groupsStore) return state;
  return { ...state, groupsStore: nextStore };
}

export function markAllRead(
  state: SubscriptionsControllerState,
): SubscriptionsControllerState {
  const nextStore = markAllSeen(state.groupsStore, state.feedItems);
  if (nextStore === state.groupsStore) return state;
  return { ...state, groupsStore: nextStore };
}

export function selectActiveGroup(
  state: SubscriptionsControllerState,
  groupId: string | null | undefined,
): SubscriptionsControllerState {
  const trimmed = typeof groupId === "string" ? groupId.trim() : "";
  if (trimmed.length === 0 || trimmed === "all") {
    if (state.activeGroupId === null) return state;
    return { ...state, activeGroupId: null };
  }
  const found = state.groupsStore.groups.find(
    (group) => group.id.toLowerCase() === trimmed.toLowerCase(),
  );
  if (!found) return state;
  if (state.activeGroupId === found.id) return state;
  return { ...state, activeGroupId: found.id };
}

export function createSubscriptionGroup(
  state: SubscriptionsControllerState,
  input: CreateGroupInput,
  nowMs?: number,
): { state: SubscriptionsControllerState; group: SubscriptionGroup | null } {
  const result = createGroup(state.groupsStore, input, nowMs);
  if (!result.group) return { state, group: null };
  return {
    state: { ...state, groupsStore: result.store },
    group: result.group,
  };
}

export function renameSubscriptionGroup(
  state: SubscriptionsControllerState,
  groupId: string,
  name: string,
  nowMs?: number,
): SubscriptionsControllerState {
  const nextStore = renameGroup(state.groupsStore, groupId, name, nowMs);
  if (nextStore === state.groupsStore) return state;
  return { ...state, groupsStore: nextStore };
}

export function deleteSubscriptionGroup(
  state: SubscriptionsControllerState,
  groupId: string,
): SubscriptionsControllerState {
  const nextStore = deleteGroup(state.groupsStore, groupId);
  if (nextStore === state.groupsStore) return state;
  const activeKey =
    typeof state.activeGroupId === "string"
      ? state.activeGroupId.toLowerCase()
      : "";
  const deletedKey =
    typeof groupId === "string" ? groupId.trim().toLowerCase() : "";
  const nextActiveId =
    activeKey.length > 0 && activeKey === deletedKey ? null : state.activeGroupId;
  return {
    ...state,
    groupsStore: nextStore,
    activeGroupId: nextActiveId,
  };
}

export function assignChannelToGroup(
  state: SubscriptionsControllerState,
  groupId: string,
  channelId: string,
  nowMs?: number,
): SubscriptionsControllerState {
  const nextStore = addChannelToGroup(
    state.groupsStore,
    groupId,
    channelId,
    nowMs,
  );
  if (nextStore === state.groupsStore) return state;
  return { ...state, groupsStore: nextStore };
}

export function unassignChannelFromGroup(
  state: SubscriptionsControllerState,
  groupId: string,
  channelId: string,
  nowMs?: number,
): SubscriptionsControllerState {
  const nextStore = removeChannelFromGroup(
    state.groupsStore,
    groupId,
    channelId,
    nowMs,
  );
  if (nextStore === state.groupsStore) return state;
  return { ...state, groupsStore: nextStore };
}

export function setChannelGroups(
  state: SubscriptionsControllerState,
  channelId: string,
  groupIds: readonly string[],
  nowMs?: number,
): SubscriptionsControllerState {
  const targetChannel = typeof channelId === "string" ? channelId.trim() : "";
  if (targetChannel.length === 0) return state;
  const desired = new Set(
    (Array.isArray(groupIds) ? groupIds : [])
      .filter((id): id is string => typeof id === "string")
      .map((id) => id.trim().toLowerCase())
      .filter((id) => id.length > 0),
  );
  let nextStore = state.groupsStore;
  for (const group of state.groupsStore.groups) {
    const wantsMember = desired.has(group.id.toLowerCase());
    const isMember = group.channelIds.some(
      (id) => id.toLowerCase() === targetChannel.toLowerCase(),
    );
    if (wantsMember && !isMember) {
      nextStore = addChannelToGroup(nextStore, group.id, targetChannel, nowMs);
    } else if (!wantsMember && isMember) {
      nextStore = removeChannelFromGroup(
        nextStore,
        group.id,
        targetChannel,
        nowMs,
      );
    }
  }
  if (nextStore === state.groupsStore) return state;
  return { ...state, groupsStore: nextStore };
}

export function getGroupsForChannel(
  state: SubscriptionsControllerState,
  channelId: string,
): readonly SubscriptionGroup[] {
  const key = typeof channelId === "string" ? channelId.trim().toLowerCase() : "";
  if (key.length === 0) return [];
  return state.groupsStore.groups.filter((group) =>
    group.channelIds.some((id) => id.toLowerCase() === key),
  );
}

export function toggleSubscriptionGroupNotify(
  state: SubscriptionsControllerState,
  groupId: string,
  enabled?: boolean,
  nowMs?: number,
): SubscriptionsControllerState {
  const nextStore = toggleGroupNotify(
    state.groupsStore,
    groupId,
    enabled,
    nowMs,
  );
  if (nextStore === state.groupsStore) return state;
  return { ...state, groupsStore: nextStore };
}

export function reorderSubscriptionGroups(
  state: SubscriptionsControllerState,
  orderedIds: readonly string[],
  nowMs?: number,
): SubscriptionsControllerState {
  const nextStore = reorderGroups(state.groupsStore, orderedIds, nowMs);
  if (nextStore === state.groupsStore) return state;
  return { ...state, groupsStore: nextStore };
}

export function addSubscription(
  state: SubscriptionsControllerState,
  entry: SubscriptionEntry,
): SubscriptionsControllerState {
  const merged = dedupeSubscriptions([...state.subscriptions, entry]);
  if (merged.length === state.subscriptions.length) {
    const prevKeySet = new Set(
      state.subscriptions.map((item) => item.channelId.toLowerCase()),
    );
    const sameMembership = merged.every((item) =>
      prevKeySet.has(item.channelId.toLowerCase()),
    );
    if (sameMembership) return state;
  }
  return { ...state, subscriptions: merged };
}

export function removeSubscription(
  state: SubscriptionsControllerState,
  channelId: string,
): SubscriptionsControllerState {
  const key = typeof channelId === "string" ? channelId.trim().toLowerCase() : "";
  if (key.length === 0) return state;
  const remainingSubs = state.subscriptions.filter(
    (entry) => entry.channelId.toLowerCase() !== key,
  );
  let nextStore = state.groupsStore;
  for (const group of state.groupsStore.groups) {
    if (group.channelIds.some((id) => id.toLowerCase() === key)) {
      nextStore = removeChannelFromGroup(nextStore, group.id, channelId);
    }
  }
  if (
    remainingSubs.length === state.subscriptions.length &&
    nextStore === state.groupsStore
  ) {
    return state;
  }
  return {
    ...state,
    subscriptions: remainingSubs,
    groupsStore: nextStore,
  };
}

import { describe, expect, it } from "bun:test";
import {
  MAX_CHANNELS_PER_GROUP,
  MAX_GROUPS_PAYLOAD_BYTES,
  MAX_SEEN_IDS,
  MAX_SUBSCRIPTION_GROUPS,
  SUBSCRIPTION_GROUPS_SCHEMA,
  SUBSCRIPTION_GROUPS_VERSION,
  addChannelToGroup,
  computeChannelUnreadCounts,
  computeGroupUnreadCounts,
  computeUnreadCount,
  createEmptyGroupStore,
  createGroup,
  deleteGroup,
  exportSubscriptionGroupsJson,
  filterFeedByGroup,
  markAllSeen,
  markChannelSeen,
  markItemsSeen,
  parseSubscriptionGroupsJson,
  removeChannelFromGroup,
  renameGroup,
  reorderGroups,
  setGroupChannels,
  toggleGroupNotify,
  type SubscriptionFeedItem,
  type SubscriptionGroupStore,
} from "./subscription_groups";

const NOW_MS = Date.UTC(2026, 11, 31, 12, 0, 0);

function mkVid(overrides: Partial<SubscriptionFeedItem> = {}): SubscriptionFeedItem {
  return {
    videoId: "vid-000001",
    channelId: "UC-alpha",
    channelTitle: "Alpha",
    title: "Video",
    publishedAtMs: NOW_MS,
    ...overrides,
  };
}

function seedStore(): SubscriptionGroupStore {
  let store = createEmptyGroupStore();
  store = createGroup(
    store,
    { name: "Music", icon: "star", channelIds: ["UC-alpha", " uc-beta "] },
    1000,
  ).store;
  store = createGroup(store, { name: "Tech", notifyEnabled: true }, 2000).store;
  return store;
}

describe("subscription_groups: constants & empty store", () => {
  it("exposes frozen contract values", () => {
    expect(SUBSCRIPTION_GROUPS_SCHEMA).toBe("preet.subscription_groups.v1");
    expect(SUBSCRIPTION_GROUPS_VERSION).toBe(1);
    expect(MAX_SUBSCRIPTION_GROUPS).toBe(64);
    expect(MAX_CHANNELS_PER_GROUP).toBe(500);
    expect(MAX_SEEN_IDS).toBe(5000);
    expect(MAX_GROUPS_PAYLOAD_BYTES).toBe(512 * 1024);
  });

  it("creates independent empty stores", () => {
    const a = createEmptyGroupStore();
    const b = createEmptyGroupStore();
    expect(a).toEqual({ groups: [], seenVideoIds: [], mutedChannelIds: [] });
    expect(a).not.toBe(b);
    expect(a.groups).not.toBe(b.groups);
  });
});

describe("subscription_groups: create / rename / delete", () => {
  it("creates a group with a deterministic id, cleaned fields, and sortOrder", () => {
    const initial = createEmptyGroupStore();
    const { store, group } = createGroup(
      initial,
      { name: "  My   Music  ", icon: "  music  ", channelIds: ["UC-a", "UC-a", "", "bad id", "UC-b"], notifyEnabled: true },
      1000,
    );
    expect(initial.groups).toHaveLength(0);
    expect(group).not.toBeNull();
    expect(group).toEqual({
      id: "grp_rs_my-music",
      name: "My Music",
      icon: "music",
      channelIds: ["UC-a", "UC-b"],
      notifyEnabled: true,
      sortOrder: 0,
      createdAtMs: 1000,
      updatedAtMs: 1000,
    });
    expect(store.groups).toHaveLength(1);
  });

  it("rejects blank names and caps at MAX_SUBSCRIPTION_GROUPS without mutating input", () => {
    const empty = createEmptyGroupStore();
    expect(createGroup(empty, { name: "   " }, 1000).group).toBeNull();
    expect(createGroup(empty, null as unknown as { name?: string }, 1000).group).toBeNull();

    let store = createEmptyGroupStore();
    for (let i = 0; i < MAX_SUBSCRIPTION_GROUPS; i += 1) {
      const res = createGroup(store, { name: `Group ${i}` }, 1000 + i);
      expect(res.group).not.toBeNull();
      store = res.store;
    }
    expect(store.groups).toHaveLength(MAX_SUBSCRIPTION_GROUPS);
    const overflow = createGroup(store, { name: "Overflow" }, 9999);
    expect(overflow.group).toBeNull();
    expect(overflow.store).toBe(store);
  });

  it("generates unique ids on same-name collisions", () => {
    let store = createEmptyGroupStore();
    const first = createGroup(store, { name: "Favs" }, 5000);
    store = first.store;
    const second = createGroup(store, { name: "Favs" }, 5000);
    expect(second.group).not.toBeNull();
    expect(second.group!.id).not.toBe(first.group!.id);
    expect(second.group!.sortOrder).toBe(1);
  });

  it("renames groups immutably and ignores blanks/unknown ids", () => {
    const store = seedStore();
    const snapshot = JSON.parse(JSON.stringify(store));
    const firstId = store.groups[0].id;
    const renamed = renameGroup(store, firstId, "  New   Name ", 3000);
    expect(renameGroup(store, firstId, "   ", 3000)).toBe(store);
    expect(renameGroup(store, "missing", "X", 3000)).toBe(store);
    expect(JSON.parse(JSON.stringify(store))).toEqual(snapshot);
    expect(renamed.groups[0].name).toBe("New Name");
    expect(renamed.groups[0].updatedAtMs).toBe(3000);
    expect(renamed.groups[0].createdAtMs).toBe(1000);
    expect(store.groups[0].name).toBe("Music");
  });

  it("deletes groups and reindexes sortOrder without touching seen/muted ids", () => {
    let store = seedStore();
    store = markItemsSeen(store, ["vid-1"]);
    const deleted = deleteGroup(store, store.groups[0].id);
    expect(deleted.groups).toHaveLength(1);
    expect(deleted.groups[0].name).toBe("Tech");
    expect(deleted.groups[0].sortOrder).toBe(0);
    expect(deleted.seenVideoIds).toEqual(["vid-1"]);
    expect(deleteGroup(store, "nope")).toBe(store);
  });
});

describe("subscription_groups: channel membership & notify", () => {
  it("adds, removes, and sets channels immutably with validation", () => {
    let store = seedStore();
    const groupId = store.groups[0].id;
    const withGamma = addChannelToGroup(store, groupId, "UC-gamma", 4000);
    expect(withGamma.groups[0].channelIds).toEqual(["UC-alpha", "uc-beta", "UC-gamma"]);
    expect(withGamma.groups[0].updatedAtMs).toBe(4000);
    expect(store.groups[0].channelIds).toEqual(["UC-alpha", "uc-beta"]);

    // duplicate and invalid ids are no-ops
    expect(addChannelToGroup(withGamma, groupId, "uc-alpha", 4000)).toBe(withGamma);
    expect(addChannelToGroup(withGamma, groupId, "bad id", 4000)).toBe(withGamma);
    expect(addChannelToGroup(withGamma, "missing", "UC-x", 4000)).toBe(withGamma);

    const withoutBeta = removeChannelFromGroup(withGamma, groupId, "UC-BETA", 5000);
    expect(withoutBeta.groups[0].channelIds).toEqual(["UC-alpha", "UC-gamma"]);
    expect(removeChannelFromGroup(withGamma, groupId, "UC-nope", 5000)).toBe(withGamma);

    const set = setGroupChannels(withGamma, groupId, ["UC-z", "UC-z", "UC-y"], 6000);
    expect(set.groups[0].channelIds).toEqual(["UC-z", "UC-y"]);
    expect(set.groups[0].updatedAtMs).toBe(6000);
    expect(setGroupChannels(set, groupId, ["UC-z", "UC-y"], 7000)).toBe(set);
  });

  it("caps channels per group at MAX_CHANNELS_PER_GROUP", () => {
    let store = createGroup(createEmptyGroupStore(), { name: "Big" }, 1000).store;
    const groupId = store.groups[0].id;
    const ids = Array.from({ length: MAX_CHANNELS_PER_GROUP }, (_, i) => `UC-${i}`);
    store = setGroupChannels(store, groupId, [...ids, "UC-overflow"], 2000);
    expect(store.groups[0].channelIds).toHaveLength(MAX_CHANNELS_PER_GROUP);
    const full = addChannelToGroup(store, groupId, "UC-extra", 3000);
    expect(full.groups[0].channelIds).toHaveLength(MAX_CHANNELS_PER_GROUP);
  });

  it("toggles or sets notifyEnabled", () => {
    const store = seedStore();
    const musicId = store.groups[0].id;
    const techId = store.groups[1].id;
    const toggled = toggleGroupNotify(store, musicId, undefined, 2000);
    expect(toggled.groups[0].notifyEnabled).toBe(true);
    expect(toggleGroupNotify(toggled, musicId, true, 2000)).toBe(toggled);
    const disabled = toggleGroupNotify(toggled, techId, false, 2000);
    expect(disabled.groups[1].notifyEnabled).toBe(false);
    expect(toggleGroupNotify(store, "missing", true, 2000)).toBe(store);
  });

  it("reorders groups, keeps unknown ids at the end, and ignores duplicates", () => {
    let store = createEmptyGroupStore();
    store = createGroup(store, { name: "A" }, 1).store;
    store = createGroup(store, { name: "B" }, 2).store;
    store = createGroup(store, { name: "C" }, 3).store;
    const [a, b, c] = store.groups;
    const reordered = reorderGroups(store, [c.id, "missing", c.id, a.id], 9000);
    expect(reordered.groups.map((g) => g.name)).toEqual(["C", "A", "B"]);
    expect(reordered.groups.map((g) => g.sortOrder)).toEqual([0, 1, 2]);
    expect(reordered.groups[0].updatedAtMs).toBe(9000);
    expect(reorderGroups(reordered, [c.id, a.id, b.id], 1000)).toBe(reordered);
    expect(b.sortOrder).toBe(1);
  });
});

describe("subscription_groups: feed filtering & unread math", () => {
  const items: SubscriptionFeedItem[] = [
    mkVid({ videoId: "v1", channelId: "UC-alpha", publishedAtMs: 100 }),
    mkVid({ videoId: "v2", channelId: "UC-beta", publishedAtMs: 300 }),
    mkVid({ videoId: "v3", channelId: "UC-gamma", publishedAtMs: 200 }),
    mkVid({ videoId: "v4", channelId: "UC-alpha", publishedAtMs: 300 }),
  ];

  it("filters by group newest-first and preserves order for equal timestamps", () => {
    const store = seedStore();
    const musicId = store.groups[0].id;
    const music = filterFeedByGroup(items, store, musicId);
    // group has UC-alpha and uc-beta; v2 (300) precedes v4 (300) by original index
    expect(music.map((i) => i.videoId)).toEqual(["v2", "v4", "v1"]);

    const all = filterFeedByGroup(items, store, null);
    expect(all.map((i) => i.videoId)).toEqual(["v2", "v4", "v3", "v1"]);
    expect(filterFeedByGroup(items, store, "all")).toEqual(all);
    expect(filterFeedByGroup(items, store, "missing")).toEqual([]);
    expect(items.map((i) => i.videoId)).toEqual(["v1", "v2", "v3", "v4"]);
  });

  it("computes unread counts overall, per group, and per channel", () => {
    const store = seedStore();
    expect(computeUnreadCount(items, ["v1", "v2"])).toBe(2);
    expect(computeUnreadCount(items, [])).toBe(4);
    expect(computeUnreadCount(null as unknown as SubscriptionFeedItem[], [])).toBe(0);

    const groupCounts = computeGroupUnreadCounts(items, store);
    expect(groupCounts["all"]).toBe(4);
    expect(groupCounts[store.groups[0].id]).toBe(3);
    expect(groupCounts[store.groups[1].id]).toBe(0);

    const channelCounts = computeChannelUnreadCounts(items, ["v1"]);
    expect(channelCounts).toEqual({ "UC-alpha": 1, "UC-beta": 1, "UC-gamma": 1 });
  });

  it("marks items, channels, and all seen with FIFO cap MAX_SEEN_IDS", () => {
    let store = createEmptyGroupStore();
    store = markItemsSeen(store, ["v1", "bad id", "v2", "v1"]);
    expect(store.seenVideoIds).toEqual(["v1", "v2"]);
    expect(markItemsSeen(store, ["v1"])).toBe(store);

    const byChannel = markChannelSeen(store, items, "UC-ALPHA");
    expect(byChannel.seenVideoIds).toEqual(["v1", "v2", "v4"]);

    const allSeen = markAllSeen(store, items);
    expect(allSeen.seenVideoIds).toEqual(["v1", "v2", "v3", "v4"]);

    const many = Array.from({ length: MAX_SEEN_IDS + 50 }, (_, i) => `vid${i}`);
    const capped = markItemsSeen(createEmptyGroupStore(), many);
    expect(capped.seenVideoIds).toHaveLength(MAX_SEEN_IDS);
    expect(capped.seenVideoIds[0]).toBe("vid50");
    expect(capped.seenVideoIds[capped.seenVideoIds.length - 1]).toBe(`vid${MAX_SEEN_IDS + 49}`);
  });
});

describe("subscription_groups: JSON backup & restore", () => {
  it("exports deterministic schema JSON and round-trips through parse", () => {
    let store = seedStore();
    store = markItemsSeen(store, ["v1", "v2"]);
    const json = exportSubscriptionGroupsJson(store, 7777);
    const payload = JSON.parse(json);
    expect(payload.schema).toBe(SUBSCRIPTION_GROUPS_SCHEMA);
    expect(payload.version).toBe(SUBSCRIPTION_GROUPS_VERSION);
    expect(payload.exportedAtMs).toBe(7777);
    expect(payload.groups).toHaveLength(2);

    const parsed = parseSubscriptionGroupsJson(json);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.skippedGroups).toBe(0);
    expect(parsed.store).toEqual(store);
    expect(exportSubscriptionGroupsJson(parsed.store, 7777)).toBe(json);
  });

  it("skips invalid and duplicate groups and sanitizes channel lists", () => {
    const raw = JSON.stringify({
      schema: SUBSCRIPTION_GROUPS_SCHEMA,
      version: SUBSCRIPTION_GROUPS_VERSION,
      exportedAtMs: 10,
      groups: [
        { id: "g1", name: "One", channelIds: ["UC-a", "", "UC-a", "bad id"], sortOrder: 5, createdAtMs: 1, updatedAtMs: 2 },
        { id: "g1", name: "Duplicate", channelIds: [], sortOrder: 6 },
        { id: "bad id", name: "BadId" },
        { id: "g2", name: "   " },
        "not an object",
        { id: "g3", name: "Three", notifyEnabled: true, sortOrder: 2, createdAtMs: 3, updatedAtMs: 4 },
      ],
      seenVideoIds: ["v1", "v1", "bad id", "v2"],
      mutedChannelIds: ["UC-m", "UC-m", ""],
    });
    const parsed = parseSubscriptionGroupsJson(raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.skippedGroups).toBe(4);
    expect(parsed.store.groups.map((g) => g.id)).toEqual(["g3", "g1"]);
    expect(parsed.store.groups.map((g) => g.sortOrder)).toEqual([0, 1]);
    expect(parsed.store.groups[1].channelIds).toEqual(["UC-a"]);
    expect(parsed.store.seenVideoIds).toEqual(["v1", "v2"]);
    expect(parsed.store.mutedChannelIds).toEqual(["UC-m"]);
  });

  it("returns typed failures without throwing for malformed payloads", () => {
    expect(parseSubscriptionGroupsJson(null as unknown as string).ok).toBe(false);
    expect(parseSubscriptionGroupsJson("").ok).toBe(false);
    expect(parseSubscriptionGroupsJson("not json").ok).toBe(false);
    expect(parseSubscriptionGroupsJson("[]").ok).toBe(false);
    expect(parseSubscriptionGroupsJson(JSON.stringify({ schema: "wrong", version: 1, groups: [] })).ok).toBe(false);
    expect(parseSubscriptionGroupsJson(JSON.stringify({ schema: SUBSCRIPTION_GROUPS_SCHEMA, version: 2, groups: [] })).ok).toBe(false);
    expect(parseSubscriptionGroupsJson(JSON.stringify({ schema: SUBSCRIPTION_GROUPS_SCHEMA, version: 1, groups: "x" })).ok).toBe(false);
    const huge = "x".repeat(MAX_GROUPS_PAYLOAD_BYTES + 1);
    expect(parseSubscriptionGroupsJson(huge).ok).toBe(false);
    const parsed = parseSubscriptionGroupsJson(JSON.stringify({ schema: SUBSCRIPTION_GROUPS_SCHEMA, version: 1 }));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.store).toEqual({ groups: [], seenVideoIds: [], mutedChannelIds: [] });
    }
  });
});

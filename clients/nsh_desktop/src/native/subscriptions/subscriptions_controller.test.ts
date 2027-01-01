import { describe, expect, it } from "bun:test";
import type { SubscriptionFeedItem } from "../../model/subscription_groups";
import {
  addSubscription,
  annotateFeedItemsSeen,
  applySubscriptionsImport,
  assignChannelToGroup,
  createSubscriptionGroup,
  createSubscriptionsControllerState,
  deleteSubscriptionGroup,
  formatImportPreviewSummary,
  getGroupsForChannel,
  getUnseenSummary,
  getUnseenUploads,
  getVisibleFeedItems,
  markAllRead,
  markChannelRead,
  markGroupRead,
  markVideoRead,
  previewSubscriptionsImport,
  removeSubscription,
  renameSubscriptionGroup,
  reorderSubscriptionGroups,
  selectActiveGroup,
  setChannelGroups,
  toggleSubscriptionGroupNotify,
  unassignChannelFromGroup,
} from "./subscriptions_controller";
import {
  exportNewPipeSubscriptionsJson,
  exportSubscriptionsJson,
  exportSubscriptionsOpml,
  type SubscriptionEntry,
} from "./opml_io";

const CH_A = "UCaaaaaaaaaaaaaaaaaaaaaa";
const CH_B = "UCbbbbbbbbbbbbbbbbbbbbbb";
const CH_C = "UCcccccccccccccccccccccc";
const CH_D = "UCdddddddddddddddddddddd";

const SUB_A: SubscriptionEntry = { channelId: CH_A, title: "Alpha Music" };
const SUB_B: SubscriptionEntry = { channelId: CH_B, title: "Beta Synth" };
const SUB_C: SubscriptionEntry = { channelId: CH_C, title: "Gamma Live" };
const SUB_D: SubscriptionEntry = { channelId: CH_D, title: "Delta Folk" };

const FEED: readonly SubscriptionFeedItem[] = [
  {
    videoId: "vid_1",
    channelId: CH_A,
    channelTitle: "Alpha Music",
    title: "Track One",
    publishedAtMs: 1_000,
  },
  {
    videoId: "vid_2",
    channelId: CH_A,
    channelTitle: "Alpha Music",
    title: "Track Two",
    publishedAtMs: 3_000,
  },
  {
    videoId: "vid_3",
    channelId: CH_B,
    channelTitle: "Beta Synth",
    title: "Synth Jam",
    publishedAtMs: 2_000,
  },
  {
    videoId: "vid_4",
    channelId: CH_C,
    channelTitle: "Gamma Live",
    title: "Live Session",
    publishedAtMs: 4_000,
  },
];

describe("subscriptions_controller: state creation & unseen tracking", () => {
  it("normalizes empty and initial state safely", () => {
    const empty = createSubscriptionsControllerState();
    expect(empty.subscriptions).toEqual([]);
    expect(empty.feedItems).toEqual([]);
    expect(empty.activeGroupId).toBeNull();
    expect(empty.groupsStore.groups).toEqual([]);

    const withAll = createSubscriptionsControllerState({ activeGroupId: "all" });
    expect(withAll.activeGroupId).toBeNull();
  });

  it("tracks unseen uploads globally, per group, and per channel", () => {
    let state = createSubscriptionsControllerState({
      subscriptions: [SUB_A, SUB_B, SUB_C],
      feedItems: FEED,
    });
    const g1 = createSubscriptionGroup(state, { name: "Music", channelIds: [CH_A, CH_B] }, 100);
    state = g1.state;
    const g2 = createSubscriptionGroup(state, { name: "Live", channelIds: [CH_C] }, 200);
    state = g2.state;
    expect(g1.group).not.toBeNull();
    expect(g2.group).not.toBeNull();
    if (!g1.group || !g2.group) return;

    const initial = getUnseenSummary(state);
    expect(initial.totalUnseen).toBe(4);
    expect(initial.activeGroupUnseen).toBe(4);
    expect(initial.byGroup["all"]).toBe(4);
    expect(initial.byGroup[g1.group.id]).toBe(3);
    expect(initial.byGroup[g2.group.id]).toBe(1);
    expect(initial.byChannel[CH_A]).toBe(2);
    expect(initial.byChannel[CH_B]).toBe(1);
    expect(initial.byChannel[CH_C]).toBe(1);

    state = selectActiveGroup(state, g1.group.id);
    expect(getUnseenSummary(state).activeGroupUnseen).toBe(3);
    expect(getVisibleFeedItems(state).map((item) => item.videoId)).toEqual([
      "vid_2",
      "vid_3",
      "vid_1",
    ]);

    state = markVideoRead(state, "vid_2");
    expect(getUnseenUploads(state).map((item) => item.videoId)).toEqual([
      "vid_3",
      "vid_1",
    ]);
    expect(getUnseenSummary(state).totalUnseen).toBe(3);
    expect(getUnseenSummary(state).activeGroupUnseen).toBe(2);

    const annotated = annotateFeedItemsSeen(FEED, state.groupsStore);
    expect(annotated.find((i) => i.videoId === "vid_2")?.seen).toBe(true);
    expect(annotated.find((i) => i.videoId === "vid_1")?.seen).toBe(false);
  });

  it("supports markChannelRead, markGroupRead, and markAllRead", () => {
    let state = createSubscriptionsControllerState({
      subscriptions: [SUB_A, SUB_B, SUB_C],
      feedItems: FEED,
    });
    const g1 = createSubscriptionGroup(state, { name: "Synth", channelIds: [CH_B] }, 10);
    state = g1.state;
    if (!g1.group) return;

    state = markChannelRead(state, CH_A);
    expect(getUnseenSummary(state).totalUnseen).toBe(2);
    expect(getUnseenSummary(state).byChannel[CH_A]).toBeUndefined();

    state = markGroupRead(state, g1.group.id);
    expect(getUnseenSummary(state).totalUnseen).toBe(1);
    expect(getUnseenSummary(state).byGroup[g1.group.id]).toBe(0);

    state = markAllRead(state);
    expect(getUnseenSummary(state).totalUnseen).toBe(0);
    expect(getUnseenUploads(state, "all")).toEqual([]);
    // Idempotent when already read
    expect(markAllRead(state)).toBe(state);
  });
});

describe("subscriptions_controller: group CRUD & channel assignment", () => {
  it("creates, renames, reorders, toggles notify, and deletes active group safely", () => {
    let state = createSubscriptionsControllerState({
      subscriptions: [SUB_A, SUB_B, SUB_C],
      feedItems: FEED,
    });
    const g1 = createSubscriptionGroup(state, { name: "First", channelIds: [CH_A] }, 10);
    state = g1.state;
    const g2 = createSubscriptionGroup(state, { name: "Second", channelIds: [CH_B] }, 20);
    state = g2.state;
    if (!g1.group || !g2.group) return;

    state = renameSubscriptionGroup(state, g1.group.id, "Renamed First", 30);
    expect(state.groupsStore.groups[0]?.name).toBe("Renamed First");

    state = toggleSubscriptionGroupNotify(state, g1.group.id, true, 40);
    expect(state.groupsStore.groups[0]?.notifyEnabled).toBe(true);

    state = reorderSubscriptionGroups(state, [g2.group.id, g1.group.id], 50);
    expect(state.groupsStore.groups.map((g) => g.id)).toEqual([
      g2.group.id,
      g1.group.id,
    ]);

    state = selectActiveGroup(state, g1.group.id);
    expect(state.activeGroupId).toBe(g1.group.id);

    state = deleteSubscriptionGroup(state, g1.group.id);
    expect(state.activeGroupId).toBeNull();
    expect(state.groupsStore.groups.map((g) => g.id)).toEqual([g2.group.id]);

    // Unknown group selection is a no-op
    expect(selectActiveGroup(state, "nonexistent")).toBe(state);
  });

  it("assigns, unassigns, and bulk-sets channel groups immutably", () => {
    let state = createSubscriptionsControllerState({
      subscriptions: [SUB_A, SUB_B],
    });
    const g1 = createSubscriptionGroup(state, { name: "G1" }, 1);
    state = g1.state;
    const g2 = createSubscriptionGroup(state, { name: "G2" }, 2);
    state = g2.state;
    if (!g1.group || !g2.group) return;

    state = assignChannelToGroup(state, g1.group.id, CH_A, 10);
    expect(getGroupsForChannel(state, CH_A).map((g) => g.id)).toEqual([g1.group.id]);

    state = setChannelGroups(state, CH_A, [g2.group.id], 20);
    expect(getGroupsForChannel(state, CH_A).map((g) => g.id)).toEqual([g2.group.id]);

    state = unassignChannelFromGroup(state, g2.group.id, CH_A, 30);
    expect(getGroupsForChannel(state, CH_A)).toEqual([]);

    // Removing a subscription cleans it out of groups too
    state = assignChannelToGroup(state, g1.group.id, CH_A, 40);
    state = removeSubscription(state, CH_A);
    expect(state.subscriptions.map((s) => s.channelId)).toEqual([CH_B]);
    expect(getGroupsForChannel(state, CH_A)).toEqual([]);
  });

  it("adds subscriptions without duplicating existing channel ids", () => {
    let state = createSubscriptionsControllerState({ subscriptions: [SUB_A] });
    const same = addSubscription(state, { channelId: CH_A, title: "Alpha Music" });
    expect(same).toBe(state);

    state = addSubscription(state, SUB_B);
    expect(state.subscriptions.map((s) => s.channelId)).toEqual([CH_A, CH_B]);
  });
});

describe("subscriptions_controller: OPML/JSON import merge preview", () => {
  it("formats preview summary cleanly", () => {
    expect(formatImportPreviewSummary(3, 2)).toBe("3 added \u00B7 2 already subscribed");
    expect(formatImportPreviewSummary(0, 0)).toBe("0 added \u00B7 0 already subscribed");
    expect(formatImportPreviewSummary(-5, Number.NaN)).toBe("0 added \u00B7 0 already subscribed");
  });

  it("computes merge preview for OPML with added and already-subscribed counts", () => {
    const opml = exportSubscriptionsOpml([SUB_A, SUB_B, SUB_C], {
      exportedAtMs: 1_700_000_000_000,
    });
    const preview = previewSubscriptionsImport([SUB_A], opml);
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    expect(preview.format).toBe("opml");
    expect(preview.added.map((e) => e.channelId)).toEqual([SUB_B.channelId, SUB_C.channelId]);
    expect(preview.alreadySubscribed.map((e) => e.channelId)).toEqual([SUB_A.channelId]);
    expect(preview.merged.map((e) => e.channelId)).toEqual([CH_A, CH_B, CH_C]);
    expect(preview.summary).toBe("2 added \u00B7 1 already subscribed");
  });

  it("computes merge preview for Preet JSON and NewPipe JSON and applies cleanly", () => {
    const state = createSubscriptionsControllerState({ subscriptions: [SUB_A, SUB_B] });
    const preetJson = exportSubscriptionsJson([SUB_B, SUB_C], 1_700_000_000_000);
    const applied = applySubscriptionsImport(state, preetJson);
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    expect(applied.preview.summary).toBe("1 added \u00B7 1 already subscribed");
    expect(applied.state.subscriptions.map((e) => e.channelId)).toEqual([
      CH_A,
      CH_B,
      CH_C,
    ]);

    const newPipeJson = exportNewPipeSubscriptionsJson([SUB_A, SUB_D]);
    const preview2 = previewSubscriptionsImport(applied.state.subscriptions, newPipeJson);
    expect(preview2.ok).toBe(true);
    if (!preview2.ok) return;
    expect(preview2.format).toBe("newpipe_json");
    expect(preview2.summary).toBe("1 added \u00B7 1 already subscribed");
  });

  it("handles Takeout JSON preview and rejects malformed input without throwing", () => {
    const takeout = JSON.stringify([
      { snippet: { resourceId: { channelId: CH_A }, title: "Alpha" } },
      { snippet: { resourceId: { channelId: CH_D }, title: "Delta" } },
    ]);
    const preview = previewSubscriptionsImport([SUB_A], takeout);
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    expect(preview.format).toBe("takeout_json");
    expect(preview.summary).toBe("1 added \u00B7 1 already subscribed");

    const bad = previewSubscriptionsImport([SUB_A], "not valid xml or json");
    expect(bad.ok).toBe(false);
    const state = createSubscriptionsControllerState({ subscriptions: [SUB_A] });
    expect(applySubscriptionsImport(state, "").ok).toBe(false);
  });
});

describe("subscriptions_controller: signed-out -> OPML import -> group filter -> mark-all-read flow", () => {
  it("runs the full local-first flow cleanly without duplicates or lost read state", () => {
    // 1. Signed-out empty state
    let state = createSubscriptionsControllerState();
    expect(state.subscriptions).toEqual([]);
    expect(getVisibleFeedItems(state)).toEqual([]);
    expect(getUnseenSummary(state).totalUnseen).toBe(0);
    expect(state.activeGroupId).toBeNull();

    // 2. Preview and apply OPML import while signed out
    const opml = exportSubscriptionsOpml([SUB_A, SUB_B, SUB_C], {
      exportedAtMs: 1_700_000_000_000,
    });
    const preview = previewSubscriptionsImport(state.subscriptions, opml);
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    expect(preview.format).toBe("opml");
    expect(preview.added.map((e) => e.channelId)).toEqual([CH_A, CH_B, CH_C]);
    expect(preview.alreadySubscribed).toEqual([]);
    expect(preview.summary).toBe("3 added \u00B7 0 already subscribed");

    const applied = applySubscriptionsImport(state, opml);
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    state = applied.state;
    expect(state.subscriptions.map((e) => e.channelId)).toEqual([CH_A, CH_B, CH_C]);

    // 3. Hydrate feed items from imported channels (e.g. RSS sync)
    state = { ...state, feedItems: FEED };
    const afterSync = getUnseenSummary(state);
    expect(afterSync.totalUnseen).toBe(4);
    expect(afterSync.byChannel[CH_A]).toBe(2);
    expect(afterSync.byChannel[CH_B]).toBe(1);
    expect(afterSync.byChannel[CH_C]).toBe(1);

    // 4. Create group and filter feed to it
    const musicGroup = createSubscriptionGroup(
      state,
      { name: "Synth & Indie", channelIds: [CH_A, CH_B] },
      1_000,
    );
    state = musicGroup.state;
    expect(musicGroup.group).not.toBeNull();
    if (!musicGroup.group) return;

    state = selectActiveGroup(state, musicGroup.group.id);
    expect(state.activeGroupId).toBe(musicGroup.group.id);
    expect(getVisibleFeedItems(state).map((i) => i.videoId)).toEqual([
      "vid_2",
      "vid_3",
      "vid_1",
    ]);
    expect(getUnseenSummary(state).activeGroupUnseen).toBe(3);

    // 5. Mark active group read — Gamma Live upload stays unseen
    state = markGroupRead(state, musicGroup.group.id);
    expect(getUnseenSummary(state).activeGroupUnseen).toBe(0);
    expect(getUnseenSummary(state).totalUnseen).toBe(1);
    expect(getUnseenUploads(state, "all").map((i) => i.videoId)).toEqual(["vid_4"]);

    // 6. Switch back to all channels and mark-all-read
    state = selectActiveGroup(state, null);
    expect(state.activeGroupId).toBeNull();
    state = markAllRead(state);
    expect(getUnseenSummary(state).totalUnseen).toBe(0);
    expect(getUnseenUploads(state, "all")).toEqual([]);
    expect(markAllRead(state)).toBe(state);

    // 7. Re-importing the same OPML is idempotent and preserves groups & read state
    const reimport = applySubscriptionsImport(state, opml);
    expect(reimport.ok).toBe(true);
    if (!reimport.ok) return;
    expect(reimport.preview.summary).toBe("0 added \u00B7 3 already subscribed");
    expect(reimport.state.subscriptions.map((e) => e.channelId)).toEqual([CH_A, CH_B, CH_C]);
    expect(reimport.state.groupsStore.groups.map((g) => g.id)).toEqual([musicGroup.group.id]);
    expect(getUnseenSummary(reimport.state).totalUnseen).toBe(0);
  });
});

import { describe, expect, it } from "bun:test";
import { partitionQueue } from "../native/player/player_helpers";
import { HISTORY_LIMIT, UNDO_LIMIT } from "../runtime/playback_controller";
import {
  applyUnityDetent,
  BOOST_SAFETY_THRESHOLD_PCT,
  clampVolumePct,
  MAX_VOLUME_PCT,
  MIN_VOLUME_PCT,
  NAV_ITEMS,
  requiresBoostSafetyWarning,
  trackDurationMs,
  UNITY_DETENT_PCT,
  UNITY_VOLUME_PCT,
  type QueueEntry,
  type Track,
} from "./player_model";

describe("player_model helpers", () => {
  it("clamps volume to 0..200 and rounds finite values", () => {
    expect(clampVolumePct(-20)).toBe(0);
    expect(clampVolumePct(0)).toBe(0);
    expect(clampVolumePct(100.6)).toBe(101);
    expect(clampVolumePct(350)).toBe(MAX_VOLUME_PCT);
    expect(clampVolumePct(Number.NaN)).toBe(UNITY_VOLUME_PCT);
    expect(clampVolumePct(Number.POSITIVE_INFINITY)).toBe(UNITY_VOLUME_PCT);
  });

  it("snaps only inside the unity detent window", () => {
    expect(applyUnityDetent(98.5)).toBe(100);
    expect(applyUnityDetent(101.5)).toBe(100);
    expect(applyUnityDetent(97)).toBe(97);
    expect(applyUnityDetent(103)).toBe(103);
    expect(applyUnityDetent(99, 0)).toBe(99);
  });

  it("warns when crossing the boost safety threshold once", () => {
    expect(requiresBoostSafetyWarning(140, 151, false)).toBe(true);
    expect(requiresBoostSafetyWarning(140, 160, true)).toBe(false);
    expect(requiresBoostSafetyWarning(151, 160, false)).toBe(false);
    expect(requiresBoostSafetyWarning(140, 150, false)).toBe(false);
  });

  it("computes duration in ms defensively", () => {
    const track: Track = { videoId: "abc", title: "T", artist: "A", durationSec: 180.4 };
    expect(trackDurationMs(track)).toBe(180400);
    expect(trackDurationMs({ videoId: "x", title: "T", artist: "A" })).toBe(0);
    expect(trackDurationMs(null)).toBe(0);
  });

  it("exposes sidebar nav items in order with accessible labels", () => {
    expect(NAV_ITEMS.map((item) => item.id)).toEqual(["home", "library"]);
    expect(NAV_ITEMS.map((item) => item.label)).toEqual(["Home", "Library"]);
    expect(NAV_ITEMS.every((item) => item.label.trim().length > 0)).toBe(true);
    expect(new Set(NAV_ITEMS.map((item) => item.id)).size).toBe(NAV_ITEMS.length);
  });

  it("keeps volume bounds monotonic and handles malformed values safely", () => {
    expect(MIN_VOLUME_PCT).toBe(0);
    expect(UNITY_VOLUME_PCT).toBe(100);
    expect(MAX_VOLUME_PCT).toBe(200);
    expect(BOOST_SAFETY_THRESHOLD_PCT).toBeGreaterThan(UNITY_VOLUME_PCT);
    expect(BOOST_SAFETY_THRESHOLD_PCT).toBeLessThan(MAX_VOLUME_PCT);
    expect(UNITY_DETENT_PCT).toBeGreaterThanOrEqual(0);
    expect(clampVolumePct("150" as unknown as number)).toBe(UNITY_VOLUME_PCT);
    expect(clampVolumePct(Number.NEGATIVE_INFINITY)).toBe(UNITY_VOLUME_PCT);
    expect(clampVolumePct(-0.4)).toBe(MIN_VOLUME_PCT);
    expect(clampVolumePct(200.4)).toBe(MAX_VOLUME_PCT);
    expect(applyUnityDetent(Number.NaN)).toBe(UNITY_VOLUME_PCT);
    expect(applyUnityDetent(100, Number.NaN)).toBe(UNITY_VOLUME_PCT);
    expect(applyUnityDetent(100, -1)).toBe(UNITY_VOLUME_PCT);
    expect(requiresBoostSafetyWarning(150, 151, false)).toBe(true);
    expect(requiresBoostSafetyWarning(150, 150, false)).toBe(false);
  });

  it("computes track duration defensively for malformed and negative durations", () => {
    expect(trackDurationMs({ videoId: "x", title: "T", artist: "A", durationSec: -42 })).toBe(0);
    expect(trackDurationMs({ videoId: "x", title: "T", artist: "A", durationSec: Number.NaN })).toBe(0);
    expect(trackDurationMs({ videoId: "x", title: "T", artist: "A", durationSec: Number.POSITIVE_INFINITY })).toBe(0);
    expect(trackDurationMs({ videoId: "x", title: "T", artist: "A", durationSec: "180" as unknown as number })).toBe(0);
  });
});

describe("bounded queue/history slice invariants", () => {
  const entry = (entryId: string): QueueEntry => ({
    entryId,
    track: { videoId: `vid_${entryId}`, title: entryId, artist: "Artist" },
    source: "user",
  });

  it("caps history and undo slices at small positive limits", () => {
    expect(Number.isInteger(HISTORY_LIMIT)).toBe(true);
    expect(HISTORY_LIMIT).toBeGreaterThan(0);
    expect(HISTORY_LIMIT).toBeLessThanOrEqual(100);
    expect(HISTORY_LIMIT).toBe(50);
    expect(Number.isInteger(UNDO_LIMIT)).toBe(true);
    expect(UNDO_LIMIT).toBeGreaterThan(0);
    expect(UNDO_LIMIT).toBeLessThanOrEqual(HISTORY_LIMIT);
    expect(UNDO_LIMIT).toBe(10);
  });

  it("partitionQueue slices up-next after the active entry and returns a defensive copy", () => {
    const queue = [entry("a"), entry("b"), entry("c")];
    const partition = partitionQueue(queue, "b");
    expect(partition.active?.entryId).toBe("b");
    expect(partition.upNext.map((item) => item.entryId)).toEqual(["c"]);
    expect(partition.upNext).not.toBe(queue);
    (partition.upNext as QueueEntry[]).length = 0;
    expect(queue.map((item) => item.entryId)).toEqual(["a", "b", "c"]);

    const noActive = partitionQueue(queue, null);
    expect(noActive.active).toBeNull();
    expect(noActive.upNext.map((item) => item.entryId)).toEqual(["a", "b", "c"]);
    expect(noActive.upNext).not.toBe(queue);

    const missing = partitionQueue(queue, "missing");
    expect(missing.active).toBeNull();
    expect(missing.upNext.map((item) => item.entryId)).toEqual(["a", "b", "c"]);

    const malformed = partitionQueue(null as unknown as readonly QueueEntry[], "a");
    expect(malformed.active).toBeNull();
    expect(malformed.upNext).toEqual([]);
  });
});

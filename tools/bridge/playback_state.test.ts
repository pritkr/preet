import { describe, expect, test } from "bun:test";

import {
  buildPlaybackSnapshot,
  bumpCommittedQueueRev,
  createPlaybackState,
  estimatePositionMs,
  getBridgeMeta,
  resetPlaybackFields,
} from "./playback_state";

describe("bridge playback_state", () => {
  test("initializes unique bridgeEpochId and zero committedQueueRev", () => {
    const a = createPlaybackState();
    const b = createPlaybackState();
    expect(a.bridgeEpochId.length).toBeGreaterThanOrEqual(8);
    expect(a.bridgeEpochId).not.toBe(b.bridgeEpochId);
    expect(a.committedQueueRev).toBe(0);
    expect(getBridgeMeta(a)).toEqual({
      bridgeEpochId: a.bridgeEpochId,
      committedQueueRev: 0,
    });
  });

  test("bumps committedQueueRev monotonically and preserves it across resets", () => {
    const s = createPlaybackState("epoch-test-1");
    expect(bumpCommittedQueueRev(s)).toBe(1);
    expect(bumpCommittedQueueRev(s)).toBe(2);
    resetPlaybackFields(s);
    expect(s.bridgeEpochId).toBe("epoch-test-1");
    expect(s.committedQueueRev).toBe(2);
    expect(bumpCommittedQueueRev(s)).toBe(3);
  });

  test("includes bridgeEpochId and committedQueueRev in playback snapshot", () => {
    const s = createPlaybackState("epoch-snap-9");
    s.playing = true;
    s.paused = false;
    s.volumePct = 125;
    s.startOffsetMs = 1000;
    s.startedAtMs = 5000;
    bumpCommittedQueueRev(s);

    const posMs = estimatePositionMs(s, 7500);
    expect(posMs).toBe(3500);

    const snap = buildPlaybackSnapshot("mpv", posMs, s);
    expect(snap).toEqual({
      playing: true,
      paused: false,
      ended: false,
      lastError: null,
      positionMs: 3500,
      volumePct: 125,
      backend: "mpv",
      bridgeEpochId: "epoch-snap-9",
      committedQueueRev: 1,
    });
  });
});

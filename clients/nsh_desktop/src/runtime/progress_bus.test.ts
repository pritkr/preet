import { describe, expect, it } from "bun:test";
import type { ProgressSnapshot } from "../model/v1_contracts";
import {
  createProgressBus,
  displayPositionMs,
  ProgressBus,
  SEEK_SETTLE_MS,
  UI_PROGRESS_THROTTLE_MS,
} from "./progress_bus";

describe("progress_bus", () => {
  it("publishes clamped, non-negative polls and ignores non-finite values", () => {
    const bus = createProgressBus();
    bus.publishPoll(1200.4, 180000);
    expect(bus.getSnapshot()).toMatchObject({ positionMs: 1200, durationMs: 180000 });

    bus.publishPoll(-500, 180000, 0);
    expect(bus.getSnapshot().positionMs).toBe(0);

    bus.publishPoll(5000, undefined, 0);
    expect(bus.getSnapshot().durationMs).toBe(180000);

    bus.publishPoll(Number.NaN, Number.NaN, 0);
    expect(bus.getSnapshot().positionMs).toBe(0);
    expect(bus.getSnapshot().durationMs).toBe(180000);

    bus.publishPoll(999999, 180000, 0);
    expect(bus.getSnapshot().positionMs).toBe(180000);
  });

  it("freezes polls while scrubbing and keeps the preview at the scrub target", () => {
    const bus = new ProgressBus(200000);
    const seen: ProgressSnapshot[] = [];
    const stop = bus.subscribe((snap) => seen.push(snap));

    bus.publishPoll(4000, 200000, 0);
    bus.beginScrub(10000);
    expect(bus.getSnapshot()).toMatchObject({
      scrubbing: true,
      previewMs: 10000,
      positionMs: 4000,
    });

    bus.publishPoll(9000, 200000, 10);
    expect(bus.getSnapshot().positionMs).toBe(4000);
    expect(bus.getSnapshot().previewMs).toBe(10000);

    bus.updateScrub(250000);
    expect(bus.getSnapshot().previewMs).toBe(200000);

    const committed = bus.commitScrub(250000, 1000);
    expect(committed).toBe(200000);
    expect(bus.getSnapshot()).toMatchObject({
      scrubbing: false,
      previewMs: null,
      positionMs: 200000,
      settleUntilMs: 1000 + SEEK_SETTLE_MS,
    });
    expect(seen.length).toBeGreaterThan(2);
    stop();
  });

  it("ignores polls during the settle window after a seek, then resumes", () => {
    const bus = new ProgressBus(100000);
    const target = bus.commitScrub(30000, 5000);
    expect(target).toBe(30000);

    bus.publishPoll(12000, 100000, 5000 + SEEK_SETTLE_MS - 1);
    expect(bus.getSnapshot().positionMs).toBe(30000);

    bus.publishPoll(12000, 100000, 5000 + SEEK_SETTLE_MS);
    expect(bus.getSnapshot().positionMs).toBe(12000);
  });

  it("resets all scrub/settle state and can carry a fresh duration", () => {
    const bus = new ProgressBus(100000);
    bus.beginScrub(40000);
    bus.commitScrub(50000, 1000);
    bus.reset(90000);
    expect(bus.getSnapshot()).toEqual({
      positionMs: 0,
      durationMs: 90000,
      scrubbing: false,
      previewMs: null,
      settleUntilMs: 0,
    });
    bus.reset();
    expect(bus.getSnapshot().durationMs).toBe(0);
  });
});

describe("displayPositionMs", () => {
  const snap = (over: Partial<ProgressSnapshot> = {}): ProgressSnapshot => ({
    positionMs: 10000,
    durationMs: 100000,
    scrubbing: false,
    previewMs: null,
    settleUntilMs: 0,
    ...over,
  });

  it("uses positionMs while idle and previewMs while scrubbing", () => {
    expect(displayPositionMs(snap())).toBe(10000);
    expect(displayPositionMs(snap({ scrubbing: false, previewMs: 42000 }))).toBe(10000);
    expect(displayPositionMs(snap({ scrubbing: true, previewMs: 42000 }))).toBe(42000);
    expect(displayPositionMs(snap({ scrubbing: true, previewMs: 0 }))).toBe(0);
  });

  it("falls back to positionMs when scrubbing has no preview and clamps negatives", () => {
    expect(displayPositionMs(snap({ scrubbing: true, previewMs: null }))).toBe(10000);
    expect(displayPositionMs(snap({ positionMs: -5 }))).toBe(0);
    expect(displayPositionMs(snap({ scrubbing: true, previewMs: -50 }))).toBe(0);
  });

  it("treats non-finite display inputs defensively", () => {
    expect(displayPositionMs(snap({ scrubbing: true, previewMs: Number.NaN }))).toBe(0);
    expect(displayPositionMs(snap({ positionMs: Number.POSITIVE_INFINITY }))).toBe(0);
    expect(displayPositionMs(snap({ scrubbing: true, previewMs: Number.NEGATIVE_INFINITY }))).toBe(0);
  });
});

describe("ProgressBus.isSettling", () => {
  it("is true during SEEK_SETTLE_MS and false at/after the boundary", () => {
    const bus = new ProgressBus(100000);
    expect(bus.isSettling(0)).toBe(false);
    bus.commitScrub(20000, 1000);
    expect(bus.getSnapshot().settleUntilMs).toBe(1000 + SEEK_SETTLE_MS);
    expect(bus.isSettling(1000)).toBe(true);
    expect(bus.isSettling(1000 + SEEK_SETTLE_MS - 1)).toBe(true);
    expect(bus.isSettling(1000 + SEEK_SETTLE_MS)).toBe(false);
    bus.reset();
    expect(bus.isSettling(1000)).toBe(false);
  });

  it("protects a click-to-seek target from stale poll ticks while settling", () => {
    const bus = new ProgressBus(180000);
    bus.publishPoll(45000, 180000, 0);
    const now = 1000;
    bus.commitScrub(120000, now);
    expect(displayPositionMs(bus.getSnapshot())).toBe(120000);
    expect(bus.isSettling(now + 50)).toBe(true);

    bus.publishPoll(45500, 180000, now + 50);
    expect(bus.getSnapshot().positionMs).toBe(120000);
    expect(displayPositionMs(bus.getSnapshot())).toBe(120000);

    bus.publishPoll(45999, 180000, now + SEEK_SETTLE_MS - 1);
    expect(bus.getSnapshot().positionMs).toBe(120000);

    bus.publishPoll(46000, 180000, now + SEEK_SETTLE_MS);
    expect(bus.isSettling(now + SEEK_SETTLE_MS)).toBe(false);
    expect(bus.getSnapshot().positionMs).toBe(46000);
    expect(displayPositionMs(bus.getSnapshot())).toBe(46000);
  });
});

describe("ProgressBus throttling & notification discipline", () => {
  it("does not notify on identical polls and keeps the cached snapshot stable", () => {
    const bus = new ProgressBus(100000);
    let calls = 0;
    bus.subscribe(() => {
      calls += 1;
    });
    bus.publishPoll(1000, 100000, 0);
    expect(calls).toBe(1);
    const snap = bus.getSnapshot();
    bus.publishPoll(1000, 100000, 1);
    expect(calls).toBe(1);
    expect(bus.getSnapshot()).toBe(snap);

    bus.publishPoll(undefined, 100000, 2);
    expect(calls).toBe(1);
    expect(bus.getSnapshot().positionMs).toBe(1000);

    bus.publishPoll(1001, 100000, 3);
    expect(calls).toBe(2);
    expect(bus.getSnapshot()).not.toBe(snap);
  });

  it("notifies only when the duration actually changes for undefined polls", () => {
    const bus = new ProgressBus(100000);
    let calls = 0;
    bus.subscribe(() => {
      calls += 1;
    });
    bus.publishPoll(undefined, 90000, 0);
    expect(calls).toBe(1);
    expect(bus.getSnapshot().durationMs).toBe(90000);
    bus.publishPoll(undefined, 90000, 10);
    expect(calls).toBe(1);
  });

  it("dedupes scrub updates and starts scrubbing from idle on updateScrub", () => {
    const bus = new ProgressBus(100000);
    let calls = 0;
    bus.subscribe(() => {
      calls += 1;
    });

    bus.beginScrub(5000);
    expect(calls).toBe(1);
    bus.beginScrub(5000);
    expect(calls).toBe(1);
    bus.updateScrub(5000);
    expect(calls).toBe(1);
    bus.updateScrub(6000);
    expect(calls).toBe(2);
    expect(bus.getSnapshot()).toMatchObject({ scrubbing: true, previewMs: 6000 });

    const idle = new ProgressBus(100000);
    idle.updateScrub(7000);
    expect(idle.getSnapshot()).toMatchObject({ scrubbing: true, previewMs: 7000, positionMs: 0 });
  });

  it("clamps position and preview when duration shrinks during scrubbing or settling", () => {
    const scrubbing = new ProgressBus(200000);
    scrubbing.publishPoll(150000, 200000, 0);
    scrubbing.beginScrub(180000);
    let calls = 0;
    scrubbing.subscribe(() => {
      calls += 1;
    });
    scrubbing.publishPoll(12000, 100000, 10);
    expect(calls).toBe(1);
    expect(scrubbing.getSnapshot()).toEqual({
      positionMs: 100000,
      durationMs: 100000,
      scrubbing: true,
      previewMs: 100000,
      settleUntilMs: 0,
    });
    scrubbing.publishPoll(12000, 100000, 20);
    expect(calls).toBe(1);

    const settling = new ProgressBus(100000);
    settling.commitScrub(90000, 1000);
    let settleCalls = 0;
    settling.subscribe(() => {
      settleCalls += 1;
    });
    settling.publishPoll(12000, 50000, 1100);
    expect(settleCalls).toBe(1);
    expect(settling.getSnapshot()).toMatchObject({
      positionMs: 50000,
      durationMs: 50000,
      settleUntilMs: 1000 + SEEK_SETTLE_MS,
    });
    settling.publishPoll(12000, 50000, 1200);
    expect(settleCalls).toBe(1);
  });

  it("clamps invalid scrub commits to zero and restarts the settle window", () => {
    const bus = new ProgressBus(100000);
    expect(bus.commitScrub(Number.NaN, 100)).toBe(0);
    expect(bus.getSnapshot()).toMatchObject({ positionMs: 0, settleUntilMs: 100 + SEEK_SETTLE_MS });
    expect(bus.commitScrub(-50, 200)).toBe(0);
    expect(bus.getSnapshot().settleUntilMs).toBe(200 + SEEK_SETTLE_MS);
    expect(bus.commitScrub(999999, 300)).toBe(100000);
    expect(bus.getSnapshot().positionMs).toBe(100000);
  });

  it("isolates listener failures, honors unsubscribe, and clears on dispose", () => {
    const bus = new ProgressBus(100000);
    const seen: number[] = [];
    const off = bus.subscribe(() => {
      throw new Error("listener boom");
    });
    bus.subscribe((snap) => {
      seen.push(snap.positionMs);
    });

    expect(() => bus.publishPoll(2000, 100000, 0)).not.toThrow();
    expect(seen).toEqual([2000]);
    off();
    bus.publishPoll(3000, 100000, 1);
    expect(seen).toEqual([2000, 3000]);

    bus.dispose();
    bus.publishPoll(4000, 100000, 2);
    expect(seen).toEqual([2000, 3000]);
    expect(bus.getSnapshot().positionMs).toBe(4000);
  });
});

describe("ProgressBus performance, throttling & GC discipline", () => {
  it("does zero notification work and keeps snapshot identity across 10k steady ticks", () => {
    const bus = new ProgressBus(240000);
    bus.publishPoll(90000, 240000, 0);
    let calls = 0;
    bus.subscribe(() => {
      calls += 1;
    });
    const snap = bus.getSnapshot();

    for (let i = 0; i < 10000; i++) bus.publishPoll(90000, 240000, i);

    expect(calls).toBe(0);
    expect(bus.getSnapshot()).toBe(snap);
  });

  it("reuses the listener snapshot across 10k notifying ticks", () => {
    const bus = new ProgressBus(240000);
    let calls = 0;
    let last: ProgressSnapshot | null = null;
    bus.subscribe((snap) => {
      calls += 1;
      last = snap;
    });
    bus.publishPoll(1, 240000, 0);

    const internal = bus as unknown as {
      listenerSnapshot: Array<(snap: ProgressSnapshot) => void> | null;
    };
    const list = internal.listenerSnapshot;
    expect(list).not.toBeNull();

    for (let i = 1; i <= 10000; i++) bus.publishPoll(i + 1, 240000, i);

    expect(calls).toBe(10001);
    expect(internal.listenerSnapshot).toBe(list);
    expect(last).toBe(bus.getSnapshot());
    expect(bus.getSnapshot().positionMs).toBe(10001);
  });

  it("keeps heap growth bounded while streaming 10k progress snapshots", () => {
    const bus = new ProgressBus(240000);
    bus.subscribe(() => {});
    for (let i = 0; i < 1000; i++) bus.publishPoll(1000 + (i % 100) * 10, 240000, i);
    Bun.gc(true);
    const before = process.memoryUsage().heapUsed;

    for (let i = 0; i < 10000; i++) bus.publishPoll(1000 + ((i + 1) % 100) * 10, 240000, i);
    Bun.gc(true);

    const growth = process.memoryUsage().heapUsed - before;
    expect(growth).toBeLessThan(1024 * 1024);
    expect(bus.getSnapshot().positionMs).toBe(1000);
  });

  it("drops 10k settle and scrub ticks without notifying", () => {
    const bus = new ProgressBus(180000);
    let calls = 0;
    bus.subscribe(() => {
      calls += 1;
    });
    bus.publishPoll(50000, 180000, 0);
    bus.commitScrub(120000, 1000);
    expect(calls).toBe(2);

    for (let i = 0; i < 10000; i++) bus.publishPoll(i, 180000, 1001 + (i % (SEEK_SETTLE_MS - 1)));
    expect(calls).toBe(2);
    expect(bus.getSnapshot().positionMs).toBe(120000);

    bus.beginScrub(120000);
    expect(calls).toBe(3);
    for (let i = 0; i < 10000; i++) {
      bus.beginScrub(120000);
      bus.updateScrub(120000);
    }
    expect(calls).toBe(3);
    expect(bus.getSnapshot().previewMs).toBe(120000);
  });

  it("takes a listener snapshot per notify so mid-notify subscribe/unsubscribe is safe", () => {
    const bus = new ProgressBus(100000);
    const seen: number[] = [];
    const added: number[] = [];
    let offFirst: (() => void) | undefined;
    offFirst = bus.subscribe((snap) => {
      seen.push(snap.positionMs);
      offFirst?.();
      bus.subscribe((next) => added.push(next.positionMs));
    });

    bus.publishPoll(1000, 100000, 0);
    expect(seen).toEqual([1000]);
    expect(added).toEqual([]);

    bus.publishPoll(2000, 100000, 1);
    expect(seen).toEqual([1000]);
    expect(added).toEqual([2000]);
  });

  it("subscribeThrottled caps 60Hz position ticks at <=4-5 Hz while keeping snapshot fresh", () => {
    expect(UI_PROGRESS_THROTTLE_MS).toBe(250);
    const bus = new ProgressBus(240000);
    const delivered4Hz: number[] = [];
    const delivered5Hz: number[] = [];
    let unthrottled = 0;

    bus.subscribe(() => {
      unthrottled += 1;
    });
    const off4 = bus.subscribeThrottled((snap) => delivered4Hz.push(snap.positionMs));
    const off5 = bus.subscribeThrottled((snap) => delivered5Hz.push(snap.positionMs), 200);

    // Simulate 1 full second of 60Hz position ticks (60 ticks, ~16.67ms apart).
    for (let i = 0; i < 60; i++) {
      const t = Math.round(i * (1000 / 60));
      bus.publishPoll(1000 + t, 240000, t);
    }

    expect(unthrottled).toBe(60);
    expect(delivered4Hz.length).toBeLessThanOrEqual(4);
    expect(delivered4Hz.length).toBe(4);
    expect(delivered5Hz.length).toBeLessThanOrEqual(5);
    expect(delivered5Hz.length).toBe(5);
    // getSnapshot always reflects the latest unthrottled tick.
    expect(bus.getSnapshot().positionMs).toBe(1000 + Math.round(59 * (1000 / 60)));

    off4();
    off5();
    bus.publishPoll(5000, 240000, 2000);
    expect(delivered4Hz).toHaveLength(4);
    expect(delivered5Hz).toHaveLength(5);
  });

  it("subscribeThrottled bypasses throttle instantaneously for seek preview, commit, duration change, and reset", () => {
    const bus = new ProgressBus(180000);
    const seen: Array<{ pos: number; dur: number; scrubbing: boolean; preview: number | null }> = [];
    bus.subscribeThrottled((snap) => {
      seen.push({
        pos: snap.positionMs,
        dur: snap.durationMs,
        scrubbing: snap.scrubbing,
        preview: snap.previewMs,
      });
    }, 250);

    // Initial tick at t=1000 delivers immediately.
    bus.publishPoll(10_000, 180_000, 1000);
    expect(seen).toHaveLength(1);

    // Poll inside the 250ms throttle window is suppressed.
    bus.publishPoll(10_050, 180_000, 1050);
    expect(seen).toHaveLength(1);

    // Seek preview (beginScrub / updateScrub) delivers immediately despite throttle window.
    bus.beginScrub(45_000);
    expect(seen).toHaveLength(2);
    expect(seen[1]).toEqual({ pos: 10_050, dur: 180_000, scrubbing: true, preview: 45_000 });

    bus.updateScrub(62_000);
    expect(seen).toHaveLength(3);
    expect(seen[2]).toEqual({ pos: 10_050, dur: 180_000, scrubbing: true, preview: 62_000 });

    // Seek commit delivers immediately even right after the previous notification.
    bus.commitScrub(62_000, 1060);
    expect(seen).toHaveLength(4);
    expect(seen[3]).toEqual({ pos: 62_000, dur: 180_000, scrubbing: false, preview: null });

    // Duration change bypasses throttle immediately.
    bus.publishPoll(62_000, 200_000, 1070);
    expect(seen).toHaveLength(5);
    expect(seen[4]?.dur).toBe(200_000);

    // Reset delivers immediately and clears throttle state for the next track.
    bus.reset(120_000);
    expect(seen).toHaveLength(6);
    expect(seen[5]).toEqual({ pos: 0, dur: 120_000, scrubbing: false, preview: null });

    // First poll on the new track delivers immediately even with an earlier timestamp.
    bus.publishPoll(500, 120_000, 100);
    expect(seen).toHaveLength(7);
    expect(seen[6]?.pos).toBe(500);
  });

  it("subscribeThrottled isolates errors, handles non-finite intervals, and clears on dispose", () => {
    const bus = new ProgressBus(100_000);
    const seen: number[] = [];
    bus.subscribeThrottled(() => {
      throw new Error("throttled boom");
    }, Number.NaN);
    bus.subscribeThrottled((snap) => seen.push(snap.positionMs), -50);

    expect(() => bus.publishPoll(1000, 100_000, 0)).not.toThrow();
    expect(seen).toEqual([1000]);

    // Default fallback interval (250ms) suppresses t=100 and delivers t=250.
    bus.publishPoll(2000, 100_000, 100);
    expect(seen).toEqual([1000]);
    bus.publishPoll(3000, 100_000, 250);
    expect(seen).toEqual([1000, 3000]);

    bus.dispose();
    bus.publishPoll(4000, 100_000, 5000);
    expect(seen).toEqual([1000, 3000]);
  });
});

import { describe, expect, it } from "bun:test";
import {
  AMBIENT_INTERVAL_MS,
  PLAYHEAD_INTERVAL_MS,
  ProgressBus,
  SEEK_SUPPRESS_TIMEOUT_MS,
  type ProgressBusScheduler,
  type ProgressSnapshot,
} from "./progress_bus";

interface FakeRafScheduler {
  scheduler: ProgressBusScheduler;
  advance(ms: number): void;
  stepFrames(count: number, stepMs: number): void;
  activeCount(): number;
  cancelCount(): number;
  now(): number;
}

function createFakeRafScheduler(initialNow = 1000): FakeRafScheduler {
  let currentNow = initialNow;
  let nextHandle = 1;
  const callbacks = new Map<number, (ts: number) => void>();
  let cancels = 0;

  const scheduler: ProgressBusScheduler = {
    hasRaf: true,
    requestFrame(cb) {
      const id = nextHandle++;
      callbacks.set(id, cb);
      return id;
    },
    cancelFrame(handle) {
      if (callbacks.delete(handle as number)) {
        cancels += 1;
      }
    },
  };

  return {
    scheduler,
    now: () => currentNow,
    activeCount: () => callbacks.size,
    cancelCount: () => cancels,
    advance(ms: number) {
      currentNow += ms;
    },
    stepFrames(count: number, stepMs: number) {
      for (let i = 0; i < count; i++) {
        currentNow += stepMs;
        const pending = Array.from(callbacks.entries());
        callbacks.clear();
        for (const [, cb] of pending) {
          cb(currentNow);
        }
      }
    },
  };
}

interface FakeIntervalScheduler {
  scheduler: ProgressBusScheduler;
  tick(stepMs: number): void;
  activeCount(): number;
  clearedCount(): number;
  lastIntervalMs(): number | null;
  now(): number;
}

function createFakeIntervalScheduler(initialNow = 500): FakeIntervalScheduler {
  let currentNow = initialNow;
  let nextHandle = 1;
  let cleared = 0;
  let lastMs: number | null = null;
  const timers = new Map<number, () => void>();

  const scheduler: ProgressBusScheduler = {
    hasRaf: false,
    setInterval(cb, ms) {
      const id = nextHandle++;
      lastMs = ms;
      timers.set(id, cb);
      return id;
    },
    clearInterval(handle) {
      if (timers.delete(handle as number)) {
        cleared += 1;
      }
    },
  };

  return {
    scheduler,
    now: () => currentNow,
    activeCount: () => timers.size,
    clearedCount: () => cleared,
    lastIntervalMs: () => lastMs,
    tick(stepMs: number) {
      currentNow += stepMs;
      for (const cb of Array.from(timers.values())) {
        cb();
      }
    },
  };
}

describe("ProgressBus", () => {
  it("ticks playhead at ~60 Hz only while playing && visible and stops immediately when paused or hidden", () => {
    const fake = createFakeRafScheduler(0);
    const bus = new ProgressBus({
      now: fake.now,
      scheduler: fake.scheduler,
      visible: true,
    });
    const ticks: ProgressSnapshot[] = [];
    const unsub = bus.subscribePlayhead((snap) => ticks.push(snap));

    // Idle: 0 Hz and no loop scheduled.
    expect(bus.isLoopActive()).toBe(false);
    expect(fake.activeCount()).toBe(0);
    expect(ticks.length).toBe(0);

    bus.setDuration(120_000);
    bus.setPlaying(true);
    expect(bus.isLoopActive()).toBe(true);
    expect(fake.activeCount()).toBe(1);
    const afterStart = ticks.length; // immediate forced emit on setPlaying(true)

    // 60 frames at 16ms (~960ms) -> 60 playhead emits
    fake.stepFrames(60, PLAYHEAD_INTERVAL_MS);
    expect(ticks.length - afterStart).toBe(60);
    expect(ticks[ticks.length - 1]?.positionMs).toBe(60 * PLAYHEAD_INTERVAL_MS);

    // Pause stops loop immediately.
    bus.setPlaying(false);
    expect(bus.isLoopActive()).toBe(false);
    expect(fake.activeCount()).toBe(0);
    expect(fake.cancelCount()).toBeGreaterThanOrEqual(1);
    const afterPause = ticks.length;
    fake.stepFrames(10, PLAYHEAD_INTERVAL_MS);
    expect(ticks.length).toBe(afterPause);

    // Resume then hide stops loop immediately.
    bus.setPlaying(true);
    expect(bus.isLoopActive()).toBe(true);
    bus.setVisible(false);
    expect(bus.isLoopActive()).toBe(false);
    expect(fake.activeCount()).toBe(0);
    const afterHide = ticks.length;
    fake.stepFrames(10, PLAYHEAD_INTERVAL_MS);
    expect(ticks.length).toBe(afterHide);

    unsub();
    bus.dispose();
  });

  it("caps ambient (Kawarp) ticks at 30 Hz and emits 0 Hz for Paper theme or reducedMotion", () => {
    const fake = createFakeRafScheduler(0);
    const bus = new ProgressBus({
      now: fake.now,
      scheduler: fake.scheduler,
      visible: true,
    });
    const ambientTicks: ProgressSnapshot[] = [];
    bus.subscribeAmbient((snap) => ambientTicks.push(snap));

    bus.setDuration(120_000);
    bus.setPlaying(true);
    expect(bus.isLoopActive()).toBe(true);

    // Run 60 frames of 16.67ms (~1000ms) -> <= 30 ambient ticks
    fake.stepFrames(60, 1000 / 60);
    expect(ambientTicks.length).toBeGreaterThanOrEqual(28);
    expect(ambientTicks.length).toBeLessThanOrEqual(30);
    expect(AMBIENT_INTERVAL_MS).toBeCloseTo(1000 / 30, 5);

    // Paper theme shuts off ambient loop immediately (0 Hz).
    bus.setPaperTheme(true);
    expect(bus.isLoopActive()).toBe(false);
    const afterPaper = ambientTicks.length;
    fake.stepFrames(20, PLAYHEAD_INTERVAL_MS);
    expect(ambientTicks.length).toBe(afterPaper);

    // Switching off Paper re-enables; reducedMotion shuts off again.
    bus.setPaperTheme(false);
    expect(bus.isLoopActive()).toBe(true);
    bus.setReducedMotion(true);
    expect(bus.isLoopActive()).toBe(false);
    const afterReduced = ambientTicks.length;
    fake.stepFrames(20, PLAYHEAD_INTERVAL_MS);
    expect(ambientTicks.length).toBe(afterReduced);

    bus.dispose();
  });

  it("falls back to 16ms setInterval when requestAnimationFrame is unavailable and cleans up on dispose", () => {
    const fake = createFakeIntervalScheduler(0);
    const bus = new ProgressBus({
      now: fake.now,
      scheduler: fake.scheduler,
      visible: true,
    });
    const ticks: ProgressSnapshot[] = [];
    bus.subscribePlayhead((snap) => ticks.push(snap));

    bus.setDuration(60_000);
    bus.setPlaying(true);
    expect(fake.activeCount()).toBe(1);
    expect(fake.lastIntervalMs()).toBe(16);

    const startCount = ticks.length;
    fake.tick(16);
    fake.tick(16);
    fake.tick(16);
    expect(ticks.length - startCount).toBe(3);

    bus.dispose();
    expect(fake.activeCount()).toBe(0);
    expect(fake.clearedCount()).toBe(1);
  });

  it("falls back cleanly when globalThis.performance and globalThis.requestAnimationFrame are missing", () => {
    const origPerf = globalThis.performance;
    const origRaf = globalThis.requestAnimationFrame;
    const origCancelRaf = globalThis.cancelAnimationFrame;

    Object.defineProperty(globalThis, "performance", {
      value: undefined,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, "requestAnimationFrame", {
      value: undefined,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, "cancelAnimationFrame", {
      value: undefined,
      configurable: true,
      writable: true,
    });

    try {
      const bus = new ProgressBus();
      bus.setDuration(30_000);
      bus.syncFromBridge({ positionMs: 5000, playing: false });
      expect(bus.getSnapshot().positionMs).toBe(5000);
      expect(bus.isLoopActive()).toBe(false);
      bus.dispose();
    } finally {
      Object.defineProperty(globalThis, "performance", {
        value: origPerf,
        configurable: true,
        writable: true,
      });
      Object.defineProperty(globalThis, "requestAnimationFrame", {
        value: origRaf,
        configurable: true,
        writable: true,
      });
      Object.defineProperty(globalThis, "cancelAnimationFrame", {
        value: origCancelRaf,
        configurable: true,
        writable: true,
      });
    }
  });

  it("enforces seekSeq stale-tick suppression, ack release, 1500ms timeout, and paused seek preservation", () => {
    const fake = createFakeRafScheduler(10_000);
    const bus = new ProgressBus({
      now: fake.now,
      scheduler: fake.scheduler,
    });
    bus.setDuration(180_000);
    bus.syncFromBridge({ positionMs: 10_000, playing: false });

    // During scrub drag, pointer owns previewMs locally.
    bus.beginScrub(42_000);
    expect(bus.getSnapshot().scrubbing).toBe(true);
    expect(bus.getSnapshot().positionMs).toBe(42_000);
    bus.updateScrub(55_000);
    expect(bus.getSnapshot().positionMs).toBe(55_000);

    // Commit seek while paused -> increments seekSeq, preserves paused state.
    const seq1 = bus.commitSeek(60_000);
    expect(seq1).toBe(1);
    expect(bus.getSnapshot().positionMs).toBe(60_000);
    expect(bus.getSnapshot().playing).toBe(false);
    expect(bus.getSnapshot().pendingSeekSeq).toBe(1);

    // Stale bridge tick before ack or timeout is suppressed.
    fake.advance(400);
    const appliedStale = bus.syncFromBridge({
      positionMs: 11_000,
      playing: true,
      ackSeekSeq: 0,
    });
    expect(appliedStale).toBe(false);
    expect(bus.getSnapshot().positionMs).toBe(60_000);
    expect(bus.getSnapshot().playing).toBe(false);

    // Matching ackSeekSeq releases suppression immediately.
    const appliedAck = bus.syncFromBridge({
      positionMs: 60_500,
      playing: false,
      ackSeekSeq: 1,
    });
    expect(appliedAck).toBe(true);
    expect(bus.getSnapshot().positionMs).toBe(60_500);
    expect(bus.getSnapshot().pendingSeekSeq).toBe(null);

    // Second seek: verify 1500ms timeout expires suppression even without ack.
    const seq2 = bus.commitSeek(120_000);
    expect(seq2).toBe(2);
    fake.advance(SEEK_SUPPRESS_TIMEOUT_MS - 1);
    expect(bus.syncFromBridge({ positionMs: 61_000 })).toBe(false);
    expect(bus.getSnapshot().positionMs).toBe(120_000);

    fake.advance(1);
    expect(bus.syncFromBridge({ positionMs: 119_000, playing: false })).toBe(true);
    expect(bus.getSnapshot().positionMs).toBe(119_000);
    expect(bus.getSnapshot().pendingSeekSeq).toBe(null);

    bus.dispose();
  });
});

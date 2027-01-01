// Playback progress bus for Preet desktop v1 (frozen ProgressBus contract).
// Pure state, zero timers, zero node:* imports. UI polls via the runtime bridge.

import type { ProgressBus as ProgressBusContract, ProgressSnapshot } from "../model/v1_contracts";

export const SEEK_SETTLE_MS = 1200;
export const UI_PROGRESS_THROTTLE_MS = 250; // 4 Hz cap for heavy UI subscribers

interface ThrottledListener {
  readonly listener: (snap: ProgressSnapshot) => void;
  readonly intervalMs: number;
  lastDeliveredAt: number;
  hasDelivered: boolean;
}

function sanitizeThrottleInterval(intervalMs: number | undefined): number {
  if (typeof intervalMs !== "number" || !Number.isFinite(intervalMs) || intervalMs <= 0) {
    return UI_PROGRESS_THROTTLE_MS;
  }
  return Math.round(intervalMs);
}

function sanitizeDuration(durationMs: number | undefined, fallback: number): number {
  if (typeof durationMs !== "number" || !Number.isFinite(durationMs)) return fallback;
  if (durationMs <= 0) return 0;
  return Math.round(durationMs);
}

function sanitizePosition(positionMs: number | undefined): number {
  if (typeof positionMs !== "number" || !Number.isFinite(positionMs)) return 0;
  return positionMs < 0 ? 0 : Math.round(positionMs);
}

function clampToDuration(positionMs: number, durationMs: number): number {
  const safe = sanitizePosition(positionMs);
  if (durationMs > 0 && safe > durationMs) return durationMs;
  return safe;
}

export function displayPositionMs(snap: ProgressSnapshot): number {
  const raw = snap.scrubbing && snap.previewMs !== null ? snap.previewMs : snap.positionMs;
  if (typeof raw !== "number" || !Number.isFinite(raw)) return 0;
  return raw < 0 ? 0 : raw;
}

export function createProgressBus(durationMs?: number): ProgressBusContract {
  return new ProgressBus(durationMs);
}

export class ProgressBus implements ProgressBusContract {
  private positionMs = 0;
  private durationMs = 0;
  private scrubbing = false;
  private previewMs: number | null = null;
  private settleUntilMs = 0;
  private readonly listeners = new Set<(snap: ProgressSnapshot) => void>();
  private listenerSnapshot: Array<(snap: ProgressSnapshot) => void> | null = null;
  private readonly throttledListeners = new Set<ThrottledListener>();
  private throttledSnapshot: Array<ThrottledListener> | null = null;
  private cached: ProgressSnapshot | null = null;

  constructor(durationMs?: number) {
    this.durationMs = sanitizeDuration(durationMs, 0);
  }

  getSnapshot(): ProgressSnapshot {
    if (this.cached === null) {
      this.cached = {
        positionMs: this.positionMs,
        durationMs: this.durationMs,
        scrubbing: this.scrubbing,
        previewMs: this.previewMs,
        settleUntilMs: this.settleUntilMs,
      };
    }
    return this.cached;
  }

  subscribe(listener: (snap: ProgressSnapshot) => void): () => void {
    this.listeners.add(listener);
    this.listenerSnapshot = null;
    return () => {
      this.listeners.delete(listener);
      this.listenerSnapshot = null;
    };
  }

  /**
   * Subscribe for heavy UI consumers with a minimum interval between position
   * ticks (defaults to 250ms / 4 Hz). Seek preview, seek commit, duration
   * changes, and reset always bypass the throttle and deliver immediately.
   */
  subscribeThrottled(
    listener: (snap: ProgressSnapshot) => void,
    intervalMs: number = UI_PROGRESS_THROTTLE_MS
  ): () => void {
    const entry: ThrottledListener = {
      listener,
      intervalMs: sanitizeThrottleInterval(intervalMs),
      lastDeliveredAt: 0,
      hasDelivered: false,
    };
    this.throttledListeners.add(entry);
    this.throttledSnapshot = null;
    return () => {
      this.throttledListeners.delete(entry);
      this.throttledSnapshot = null;
    };
  }

  private listenerList(): Array<(snap: ProgressSnapshot) => void> {
    // Rebuild only when subscriptions change; steady progress ticks reuse this
    // array so notification allocates at most the immutable snapshot.
    let list = this.listenerSnapshot;
    if (list === null) {
      list = Array.from(this.listeners);
      this.listenerSnapshot = list;
    }
    return list;
  }

  private throttledList(): Array<ThrottledListener> {
    let list = this.throttledSnapshot;
    if (list === null) {
      list = Array.from(this.throttledListeners);
      this.throttledSnapshot = list;
    }
    return list;
  }

  private notify(immediate = true, nowMs: number = Date.now(), resetThrottle = false): void {
    this.cached = null;
    if (this.listeners.size === 0 && this.throttledListeners.size === 0) return;
    const snap = this.getSnapshot();
    if (this.listeners.size > 0) {
      const list = this.listenerList();
      for (let i = 0; i < list.length; i++) {
        try {
          list[i](snap);
        } catch {
          // Listener failures must never break progress updates.
        }
      }
    }
    if (this.throttledListeners.size > 0) {
      const safeNow = typeof nowMs === "number" && Number.isFinite(nowMs) ? nowMs : Date.now();
      const tlist = this.throttledList();
      for (let i = 0; i < tlist.length; i++) {
        const entry = tlist[i];
        const due =
          immediate ||
          !entry.hasDelivered ||
          safeNow < entry.lastDeliveredAt ||
          safeNow - entry.lastDeliveredAt >= entry.intervalMs;
        if (!due) continue;
        if (resetThrottle) {
          entry.hasDelivered = false;
          entry.lastDeliveredAt = 0;
        } else {
          entry.hasDelivered = true;
          entry.lastDeliveredAt = safeNow;
        }
        try {
          entry.listener(snap);
        } catch {
          // Listener failures must never break progress updates.
        }
      }
    }
  }

  publishPoll(positionMs: number | undefined, durationMs: number | undefined, nowMs: number = Date.now()): void {
    const nextDuration = sanitizeDuration(durationMs, this.durationMs);
    let durationChanged = false;
    let changed = false;

    if (nextDuration !== this.durationMs) {
      this.durationMs = nextDuration;
      if (this.positionMs > nextDuration && nextDuration > 0) {
        this.positionMs = nextDuration;
      }
      if (this.previewMs !== null) {
        this.previewMs = clampToDuration(this.previewMs, nextDuration);
      }
      durationChanged = true;
      changed = true;
    }

    // While the user drags the scrubber, or while a seek is still settling,
    // ignore bridge polls so the bar never jumps back to the old position.
    const settling = nowMs < this.settleUntilMs;
    if (this.scrubbing || settling) {
      if (changed) this.notify(true, nowMs);
      return;
    }

    if (positionMs === undefined) {
      if (changed) this.notify(true, nowMs);
      return;
    }

    const nextPosition = clampToDuration(sanitizePosition(positionMs), this.durationMs);
    if (nextPosition !== this.positionMs) {
      this.positionMs = nextPosition;
      changed = true;
    }
    if (changed) this.notify(durationChanged, nowMs);
  }

  beginScrub(positionMs: number): void {
    const preview = clampToDuration(positionMs, this.durationMs);
    if (this.scrubbing && this.previewMs === preview) return;
    this.scrubbing = true;
    this.previewMs = preview;
    this.notify(true);
  }

  updateScrub(positionMs: number): void {
    const preview = clampToDuration(positionMs, this.durationMs);
    if (this.scrubbing && this.previewMs === preview) return;
    this.scrubbing = true;
    this.previewMs = preview;
    this.notify(true);
  }

  commitScrub(positionMs: number, nowMs: number = Date.now()): number {
    const target = clampToDuration(positionMs, this.durationMs);
    this.scrubbing = false;
    this.previewMs = null;
    this.positionMs = target;
    this.settleUntilMs = nowMs + SEEK_SETTLE_MS;
    this.notify(true, nowMs);
    return target;
  }

  isSettling(nowMs: number = Date.now()): boolean {
    return nowMs < this.settleUntilMs;
  }

  reset(durationMs?: number): void {
    this.positionMs = 0;
    this.durationMs = sanitizeDuration(durationMs, 0);
    this.scrubbing = false;
    this.previewMs = null;
    this.settleUntilMs = 0;
    this.notify(true, Date.now(), true);
  }

  dispose(): void {
    this.listeners.clear();
    this.listenerSnapshot = null;
    this.throttledListeners.clear();
    this.throttledSnapshot = null;
    this.cached = null;
  }
}

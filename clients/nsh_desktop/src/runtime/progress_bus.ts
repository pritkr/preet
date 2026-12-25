// Single monotonic playback clock shared by dock, Theater, lyrics, and sidecar.
// QuickJS-safe and Bun-compatible (zero node:* imports).

export const PLAYHEAD_INTERVAL_MS = 16; // ~60 Hz (matches 16ms setInterval fallback)
export const AMBIENT_INTERVAL_MS = 1000 / 30; // Capped at 30 Hz
export const SEEK_SUPPRESS_TIMEOUT_MS = 1500;

export interface ProgressSnapshot {
  readonly positionMs: number;
  readonly durationMs: number;
  readonly playing: boolean;
  readonly visible: boolean;
  readonly scrubbing: boolean;
  readonly previewMs: number | null;
  readonly seekSeq: number;
  readonly pendingSeekSeq: number | null;
  readonly paperTheme: boolean;
  readonly reducedMotion: boolean;
}

export interface BridgeProgressUpdate {
  readonly positionMs: number;
  readonly playing?: boolean;
  readonly durationMs?: number;
  readonly seekSeq?: number;
  readonly ackSeekSeq?: number;
}

export type ProgressListener = (snapshot: ProgressSnapshot) => void;

export interface ProgressBusScheduler {
  readonly hasRaf?: boolean;
  requestFrame?(cb: (timestamp: number) => void): unknown;
  cancelFrame?(handle: unknown): void;
  setInterval?(cb: () => void, ms: number): unknown;
  clearInterval?(handle: unknown): void;
}

export interface ProgressBusOptions {
  readonly now?: () => number;
  readonly scheduler?: ProgressBusScheduler;
  readonly visible?: boolean;
  readonly paperTheme?: boolean;
  readonly reducedMotion?: boolean;
  readonly seekSuppressTimeoutMs?: number;
}

function defaultMonotonicNow(): number {
  if (
    typeof globalThis.performance === "object" &&
    globalThis.performance !== null &&
    typeof globalThis.performance.now === "function"
  ) {
    return globalThis.performance.now();
  }
  return Date.now();
}

function clampMs(value: number, durationMs: number): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  if (durationMs > 0 && value > durationMs) return durationMs;
  return value;
}

function hasGlobalRaf(): boolean {
  return (
    typeof globalThis.requestAnimationFrame === "function" &&
    typeof globalThis.cancelAnimationFrame === "function"
  );
}

export class ProgressBus {
  private readonly nowFn: () => number;
  private readonly scheduler: ProgressBusScheduler | null;
  private readonly seekSuppressTimeoutMs: number;

  private readonly playheadListeners = new Set<ProgressListener>();
  private readonly ambientListeners = new Set<ProgressListener>();

  private anchorPositionMs = 0;
  private anchorNowMs: number;
  private durationMs = 0;
  private playing = false;
  private visible: boolean;
  private paperTheme: boolean;
  private reducedMotion: boolean;

  private scrubbing = false;
  private previewMs: number | null = null;

  private seekSeq = 0;
  private pendingSeekSeq: number | null = null;
  private seekSuppressUntilMs = 0;

  private lastPlayheadEmitMs = -Infinity;
  private lastAmbientEmitMs = -Infinity;

  private rafHandle: unknown = null;
  private intervalHandle: unknown = null;
  private disposed = false;

  constructor(options: ProgressBusOptions = {}) {
    this.nowFn = options.now ?? defaultMonotonicNow;
    this.scheduler = options.scheduler ?? null;
    this.seekSuppressTimeoutMs = options.seekSuppressTimeoutMs ?? SEEK_SUPPRESS_TIMEOUT_MS;
    this.visible = options.visible ?? true;
    this.paperTheme = options.paperTheme ?? false;
    this.reducedMotion = options.reducedMotion ?? false;
    this.anchorNowMs = this.nowFn();
  }

  private get useRaf(): boolean {
    if (this.scheduler) {
      if (typeof this.scheduler.hasRaf === "boolean") {
        return (
          this.scheduler.hasRaf &&
          typeof this.scheduler.requestFrame === "function" &&
          typeof this.scheduler.cancelFrame === "function"
        );
      }
      return (
        typeof this.scheduler.requestFrame === "function" &&
        typeof this.scheduler.cancelFrame === "function"
      );
    }
    return hasGlobalRaf();
  }

  private computeLivePositionMs(nowMs: number): number {
    if (!this.playing) {
      return clampMs(this.anchorPositionMs, this.durationMs);
    }
    const elapsed = Math.max(0, nowMs - this.anchorNowMs);
    return clampMs(this.anchorPositionMs + elapsed, this.durationMs);
  }

  private canEmitAmbient(): boolean {
    return this.playing && this.visible && !this.paperTheme && !this.reducedMotion;
  }

  private buildSnapshot(nowMs: number): ProgressSnapshot {
    const positionMs =
      this.scrubbing && this.previewMs !== null
        ? clampMs(this.previewMs, this.durationMs)
        : this.computeLivePositionMs(nowMs);
    return {
      positionMs,
      durationMs: this.durationMs,
      playing: this.playing,
      visible: this.visible,
      scrubbing: this.scrubbing,
      previewMs: this.previewMs,
      seekSeq: this.seekSeq,
      pendingSeekSeq: this.pendingSeekSeq,
      paperTheme: this.paperTheme,
      reducedMotion: this.reducedMotion,
    };
  }

  getSnapshot(): ProgressSnapshot {
    return this.buildSnapshot(this.nowFn());
  }

  isLoopActive(): boolean {
    return this.rafHandle !== null || this.intervalHandle !== null;
  }

  subscribePlayhead(listener: ProgressListener): () => void {
    if (this.disposed) return () => {};
    this.playheadListeners.add(listener);
    this.syncLoopState();
    return () => {
      this.playheadListeners.delete(listener);
      this.syncLoopState();
    };
  }

  subscribeAmbient(listener: ProgressListener): () => void {
    if (this.disposed) return () => {};
    this.ambientListeners.add(listener);
    this.syncLoopState();
    return () => {
      this.ambientListeners.delete(listener);
      this.syncLoopState();
    };
  }

  setVisible(visible: boolean): void {
    if (this.disposed || this.visible === visible) return;
    const nowMs = this.nowFn();
    this.anchorPositionMs = this.computeLivePositionMs(nowMs);
    this.anchorNowMs = nowMs;
    this.visible = visible;
    this.syncLoopState();
  }

  setPaperTheme(paperTheme: boolean): void {
    if (this.disposed || this.paperTheme === paperTheme) return;
    this.paperTheme = paperTheme;
    this.syncLoopState();
  }

  setReducedMotion(reducedMotion: boolean): void {
    if (this.disposed || this.reducedMotion === reducedMotion) return;
    this.reducedMotion = reducedMotion;
    this.syncLoopState();
  }

  setPlaying(playing: boolean): void {
    if (this.disposed || this.playing === playing) return;
    const nowMs = this.nowFn();
    this.anchorPositionMs = this.computeLivePositionMs(nowMs);
    this.anchorNowMs = nowMs;
    this.playing = playing;
    this.syncLoopState();
    this.emitPlayhead(nowMs, true);
  }

  setDuration(durationMs: number): void {
    if (this.disposed) return;
    const clean = Number.isFinite(durationMs) && durationMs >= 0 ? durationMs : 0;
    if (this.durationMs === clean) return;
    this.durationMs = clean;
    this.anchorPositionMs = clampMs(this.anchorPositionMs, this.durationMs);
    if (this.previewMs !== null) {
      this.previewMs = clampMs(this.previewMs, this.durationMs);
    }
  }

  beginScrub(previewMs: number): void {
    if (this.disposed) return;
    const clamped = clampMs(previewMs, this.durationMs);
    this.scrubbing = true;
    this.previewMs = clamped;
    this.emitPlayhead(this.nowFn(), true);
  }

  updateScrub(previewMs: number): void {
    if (this.disposed) return;
    const clamped = clampMs(previewMs, this.durationMs);
    this.scrubbing = true;
    this.previewMs = clamped;
    this.emitPlayhead(this.nowFn(), true);
  }

  cancelScrub(): void {
    if (this.disposed || !this.scrubbing) return;
    this.scrubbing = false;
    this.previewMs = null;
    this.emitPlayhead(this.nowFn(), true);
  }

  commitSeek(targetMs: number): number {
    if (this.disposed) return this.seekSeq;
    const nowMs = this.nowFn();
    const clamped = clampMs(targetMs, this.durationMs);
    this.seekSeq += 1;
    this.scrubbing = false;
    this.previewMs = null;
    this.anchorPositionMs = clamped;
    this.anchorNowMs = nowMs;
    this.pendingSeekSeq = this.seekSeq;
    this.seekSuppressUntilMs = nowMs + this.seekSuppressTimeoutMs;
    // Preserve paused/playing state explicitly.
    this.emitPlayhead(nowMs, true);
    return this.seekSeq;
  }

  syncFromBridge(update: BridgeProgressUpdate): boolean {
    if (this.disposed) return false;
    const nowMs = this.nowFn();

    if (
      typeof update.durationMs === "number" &&
      Number.isFinite(update.durationMs) &&
      update.durationMs >= 0
    ) {
      this.durationMs = update.durationMs;
      if (this.previewMs !== null) {
        this.previewMs = clampMs(this.previewMs, this.durationMs);
      }
    }

    if (this.pendingSeekSeq !== null) {
      const acked =
        typeof update.ackSeekSeq === "number" && update.ackSeekSeq >= this.pendingSeekSeq;
      const timedOut = nowMs >= this.seekSuppressUntilMs;
      if (!acked && !timedOut) {
        return false;
      }
      this.pendingSeekSeq = null;
      this.seekSuppressUntilMs = 0;
    }

    const nextPosition = clampMs(update.positionMs, this.durationMs);
    this.anchorPositionMs = nextPosition;
    this.anchorNowMs = nowMs;

    if (typeof update.playing === "boolean") {
      this.playing = update.playing;
    }

    this.syncLoopState();

    if (!this.scrubbing) {
      this.emitPlayhead(nowMs, true);
      if (this.canEmitAmbient()) {
        this.emitAmbient(nowMs, false);
      }
    }
    return true;
  }

  private emitPlayhead(nowMs: number, force: boolean): void {
    if (this.playheadListeners.size === 0) return;
    if (!force && nowMs - this.lastPlayheadEmitMs < PLAYHEAD_INTERVAL_MS) return;
    this.lastPlayheadEmitMs = nowMs;
    const snapshot = this.buildSnapshot(nowMs);
    for (const listener of this.playheadListeners) {
      listener(snapshot);
    }
  }

  private emitAmbient(nowMs: number, force: boolean): void {
    if (this.ambientListeners.size === 0 || !this.canEmitAmbient()) return;
    if (!force && nowMs - this.lastAmbientEmitMs < AMBIENT_INTERVAL_MS - 1e-3) return;
    this.lastAmbientEmitMs = nowMs;
    const snapshot = this.buildSnapshot(nowMs);
    for (const listener of this.ambientListeners) {
      listener(snapshot);
    }
  }

  private onFrameTick(): void {
    if (this.disposed || !this.playing || !this.visible) {
      this.stopLoop();
      return;
    }

    const nowMs = this.nowFn();
    this.emitPlayhead(nowMs, false);
    this.emitAmbient(nowMs, false);

    if (this.useRaf && this.rafHandle !== null) {
      this.scheduleNextRaf();
    }
  }

  private shouldRunLoop(): boolean {
    if (this.disposed || !this.playing || !this.visible) return false;
    const needsPlayhead = this.playheadListeners.size > 0;
    const needsAmbient = this.ambientListeners.size > 0 && this.canEmitAmbient();
    return needsPlayhead || needsAmbient;
  }

  private syncLoopState(): void {
    if (this.shouldRunLoop()) {
      this.startLoop();
    } else {
      this.stopLoop();
    }
  }

  private scheduleNextRaf(): void {
    const cb = () => {
      if (this.rafHandle === null) return;
      this.onFrameTick();
    };
    if (this.scheduler?.requestFrame) {
      this.rafHandle = this.scheduler.requestFrame(cb);
    } else {
      this.rafHandle = globalThis.requestAnimationFrame(cb);
    }
  }

  private startLoop(): void {
    if (this.isLoopActive()) return;
    if (this.useRaf) {
      this.scheduleNextRaf();
      return;
    }
    const cb = () => {
      this.onFrameTick();
    };
    if (this.scheduler?.setInterval) {
      this.intervalHandle = this.scheduler.setInterval(cb, PLAYHEAD_INTERVAL_MS);
    } else {
      this.intervalHandle = globalThis.setInterval(cb, PLAYHEAD_INTERVAL_MS);
    }
  }

  private stopLoop(): void {
    if (this.rafHandle !== null) {
      const handle = this.rafHandle;
      this.rafHandle = null;
      if (this.scheduler?.cancelFrame) {
        this.scheduler.cancelFrame(handle);
      } else if (typeof globalThis.cancelAnimationFrame === "function") {
        globalThis.cancelAnimationFrame(handle as number);
      }
    }
    if (this.intervalHandle !== null) {
      const handle = this.intervalHandle;
      this.intervalHandle = null;
      if (this.scheduler?.clearInterval) {
        this.scheduler.clearInterval(handle);
      } else {
        globalThis.clearInterval(handle as ReturnType<typeof setInterval>);
      }
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopLoop();
    this.playheadListeners.clear();
    this.ambientListeners.clear();
  }
}

// Playback & queue controller composing over MediaBackendPort and ProgressBus.
// QuickJS-safe and Bun-compatible (zero node:* imports).

import type { YtMusicStreamInfo, YtMusicTrack } from "../ytmusic_live";
import type { MediaBackendPort } from "./backend_port";
import { ProgressBus } from "./progress_bus";
import type { StoredTrack } from "./store_client";

export interface QueueEntry {
  readonly entryId: string;
  readonly track: YtMusicTrack;
}

export interface QueueUndoToken {
  readonly entry: QueueEntry;
  readonly index: number;
  readonly wasActive: boolean;
  readonly prevActiveEntryId: string | null;
  readonly prevPositionMs: number;
}

export interface PendingQueueMutation {
  readonly mutationId: string;
  readonly localQueueRev: number;
  readonly kind: string;
}

export interface BridgeQueueSnapshot {
  readonly bridgeEpochId: string;
  readonly committedQueueRev: number;
  readonly ackedMutationIds?: readonly string[];
  readonly items: readonly QueueEntry[];
  readonly activeEntryId: string | null;
  readonly positionMs?: number;
  readonly playing?: boolean;
  readonly durationMs?: number;
  readonly seekSeq?: number;
  readonly ackSeekSeq?: number;
}

export interface BridgeApplyResult {
  readonly applied: boolean;
  readonly reason: "applied" | "stale_rev" | "bridge_restart";
  readonly bridgeRestarted: boolean;
}

export interface AnonStreamGateState {
  readonly attemptId: number;
  readonly videoId: string;
  readonly positionMs: number;
  readonly dismissed: boolean;
}

export interface PlaybackSnapshot {
  readonly queue: readonly QueueEntry[];
  readonly activeEntryId: string | null;
  readonly activeIndex: number;
  readonly activeTrack: YtMusicTrack | null;
  readonly playing: boolean;
  readonly bridgeEpochId: string | null;
  readonly committedQueueRev: number;
  readonly localQueueRev: number;
  readonly pendingMutationCount: number;
  readonly likedVideoIds: readonly string[];
  readonly playAttemptId: number;
  readonly blockedGate: AnonStreamGateState | null;
  readonly lastError: string | null;
}

export type PlaybackStateListener = (snapshot: PlaybackSnapshot) => void;

export interface PlaybackControllerOptions {
  readonly progressBus?: ProgressBus;
  readonly initialLikedVideoIds?: readonly string[];
  readonly initialVolumePct?: number;
}

interface PrefetchRecord {
  readonly entryId: string;
  readonly videoId: string;
  readonly controller: AbortController;
  promise: Promise<YtMusicStreamInfo | null>;
}

function toStoredTrack(track: YtMusicTrack): StoredTrack {
  return {
    videoId: track.videoId,
    title: track.title,
    artist: track.artist,
    ...(track.album ? { album: track.album } : {}),
    ...(track.thumbnailUrl ? { thumbnailUrl: track.thumbnailUrl } : {}),
    ...(track.durationMs > 0 ? { durationMs: track.durationMs } : {}),
  };
}

function clampIndex(index: number, length: number): number {
  if (length <= 0) return -1;
  if (!Number.isFinite(index) || index < 0) return 0;
  if (index >= length) return length - 1;
  return Math.trunc(index);
}

function formatError(err: unknown): string {
  if (err instanceof Error && err.message.trim()) return err.message.trim();
  if (typeof err === "string" && err.trim()) return err.trim();
  return "Unknown playback error";
}

export class PlaybackController {
  readonly progressBus: ProgressBus;
  private readonly ownsProgressBus: boolean;
  private readonly backend: MediaBackendPort;

  private readonly listeners = new Set<PlaybackStateListener>();
  private queue: QueueEntry[] = [];
  private activeEntryId: string | null = null;
  private activeIndex = -1;
  private playing = false;
  private volumePct: number;

  private entrySeq = 0;
  private mutationSeq = 0;
  private playAttemptSeq = 0;

  private bridgeEpochId: string | null = null;
  private readonly retiredEpochIds = new Set<string>();
  private committedQueueRev = 0;
  private localQueueRev = 0;
  private readonly pendingMutationIds = new Map<string, PendingQueueMutation>();

  private queueGeneration = 0;
  private readonly undoMeta = new WeakMap<
    QueueUndoToken,
    { readonly queueGeneration: number; readonly wasPlaying: boolean }
  >();

  private readonly likedIds = new Set<string>();
  private blockedGate: AnonStreamGateState | null = null;
  private lastError: string | null = null;

  private prefetchController: AbortController | null = null;
  private readonly prefetchMap = new Map<string, PrefetchRecord>();
  private disposed = false;

  constructor(backend: MediaBackendPort, options: PlaybackControllerOptions = {}) {
    this.backend = backend;
    if (options.progressBus) {
      this.progressBus = options.progressBus;
      this.ownsProgressBus = false;
    } else {
      this.progressBus = new ProgressBus();
      this.ownsProgressBus = true;
    }
    this.volumePct = options.initialVolumePct ?? 100;
    if (options.initialLikedVideoIds) {
      for (const id of options.initialLikedVideoIds) {
        if (id) this.likedIds.add(id);
      }
    }
  }

  private nextEntryId(): string {
    this.entrySeq += 1;
    return `q_${this.entrySeq}`;
  }

  private recordMutation(kind: string): PendingQueueMutation {
    this.queueGeneration += 1;
    this.mutationSeq += 1;
    this.localQueueRev += 1;
    const mutation: PendingQueueMutation = {
      mutationId: `m_${this.mutationSeq}`,
      localQueueRev: this.localQueueRev,
      kind,
    };
    this.pendingMutationIds.set(mutation.mutationId, mutation);
    return mutation;
  }

  private recomputeActiveIndex(): void {
    if (this.activeEntryId === null) {
      this.activeIndex = -1;
      return;
    }
    this.activeIndex = this.queue.findIndex((entry) => entry.entryId === this.activeEntryId);
    if (this.activeIndex < 0) {
      this.activeEntryId = null;
    }
  }

  private getActiveEntry(): QueueEntry | null {
    if (this.activeIndex < 0 || this.activeIndex >= this.queue.length) return null;
    return this.queue[this.activeIndex] ?? null;
  }

  getSnapshot(): PlaybackSnapshot {
    const active = this.getActiveEntry();
    return {
      queue: this.queue.slice(),
      activeEntryId: this.activeEntryId,
      activeIndex: this.activeIndex,
      activeTrack: active ? active.track : null,
      playing: this.playing,
      bridgeEpochId: this.bridgeEpochId,
      committedQueueRev: this.committedQueueRev,
      localQueueRev: this.localQueueRev,
      pendingMutationCount: this.pendingMutationIds.size,
      likedVideoIds: Array.from(this.likedIds),
      playAttemptId: this.playAttemptSeq,
      blockedGate: this.blockedGate ? { ...this.blockedGate } : null,
      lastError: this.lastError,
    };
  }

  subscribe(listener: PlaybackStateListener): () => void {
    if (this.disposed) return () => {};
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    if (this.listeners.size === 0) return;
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  isLiked(videoId: string): boolean {
    return this.likedIds.has(videoId);
  }

  getPendingMutationIds(): string[] {
    return Array.from(this.pendingMutationIds.keys());
  }

  getActivePrefetchSignal(): AbortSignal | null {
    return this.prefetchController ? this.prefetchController.signal : null;
  }

  cancelPrefetch(): void {
    if (this.prefetchController) {
      this.prefetchController.abort();
      this.prefetchController = null;
    }
    this.prefetchMap.clear();
  }

  async prefetchNext(): Promise<YtMusicStreamInfo | null> {
    if (this.disposed) return null;
    const nextEntry =
      this.activeIndex >= 0 && this.activeIndex + 1 < this.queue.length
        ? this.queue[this.activeIndex + 1]
        : null;
    if (!nextEntry) {
      this.cancelPrefetch();
      return null;
    }

    const existing = this.prefetchMap.get(nextEntry.entryId);
    if (existing && !existing.controller.signal.aborted) {
      return existing.promise;
    }

    this.cancelPrefetch();
    const controller = new AbortController();
    this.prefetchController = controller;

    const promise = (async (): Promise<YtMusicStreamInfo | null> => {
      try {
        const info = await this.backend.catalog.fetchStreamInfo(nextEntry.track.videoId);
        if (controller.signal.aborted || this.disposed) {
          return null;
        }
        return info;
      } catch {
        return null;
      } finally {
        if (this.prefetchController === controller) {
          this.prefetchController = null;
        }
        if (this.prefetchMap.get(nextEntry.entryId)?.controller === controller) {
          this.prefetchMap.delete(nextEntry.entryId);
        }
      }
    })();

    this.prefetchMap.set(nextEntry.entryId, {
      entryId: nextEntry.entryId,
      videoId: nextEntry.track.videoId,
      controller,
      promise,
    });
    return promise;
  }

  private async startEntryPlayback(entry: QueueEntry, startMs = 0): Promise<boolean> {
    const attemptId = ++this.playAttemptSeq;
    this.blockedGate = null;
    this.lastError = null;
    this.activeEntryId = entry.entryId;
    this.recomputeActiveIndex();
    this.playing = false;
    this.cancelPrefetch();
    this.progressBus.syncFromBridge({
      positionMs: startMs,
      playing: false,
      durationMs: entry.track.durationMs,
    });
    this.notify();

    try {
      const stream = await this.backend.catalog.fetchStreamInfo(entry.track.videoId);
      if (this.disposed || attemptId !== this.playAttemptSeq) {
        return false;
      }
      if (!stream.ok || (!stream.audioUrl && !stream.hlsManifestUrl)) {
        this.lastError = stream.error || "Stream unavailable";
        this.notify();
        return false;
      }

      const result = await this.backend.playback.play({
        url: stream.audioUrl,
        volumePct: this.volumePct,
        startMs: startMs > 0 ? startMs : undefined,
        hlsManifestUrl: stream.hlsManifestUrl,
        userAgent: stream.userAgent,
      });

      if (this.disposed || attemptId !== this.playAttemptSeq) {
        return false;
      }
      if (!result.ok) {
        this.lastError = result.error || "Playback failed";
        this.notify();
        return false;
      }

      this.playing = true;
      this.progressBus.syncFromBridge({
        positionMs: startMs,
        playing: true,
        durationMs: stream.durationMs || entry.track.durationMs,
      });
      this.notify();
      return true;
    } catch (err) {
      if (this.disposed || attemptId !== this.playAttemptSeq) {
        return false;
      }
      this.lastError = formatError(err);
      this.notify();
      return false;
    }
  }

  async playQueue(
    tracks: readonly YtMusicTrack[],
    startIndex = 0,
    options: { readonly autoplay?: boolean } = {}
  ): Promise<PlaybackSnapshot> {
    if (this.disposed) return this.getSnapshot();
    const autoplay = options.autoplay ?? true;
    this.queue = tracks.map((track) => ({
      entryId: this.nextEntryId(),
      track,
    }));
    this.recordMutation("playQueue");
    this.cancelPrefetch();

    if (this.queue.length === 0) {
      this.playAttemptSeq += 1;
      this.blockedGate = null;
      this.activeEntryId = null;
      this.activeIndex = -1;
      this.playing = false;
      this.progressBus.syncFromBridge({ positionMs: 0, playing: false, durationMs: 0 });
      this.notify();
      return this.getSnapshot();
    }

    const idx = clampIndex(startIndex, this.queue.length);
    const entry = this.queue[idx];
    this.activeEntryId = entry.entryId;
    this.activeIndex = idx;

    if (autoplay) {
      await this.startEntryPlayback(entry, 0);
    } else {
      this.playAttemptSeq += 1;
      this.blockedGate = null;
      this.playing = false;
      this.progressBus.syncFromBridge({
        positionMs: 0,
        playing: false,
        durationMs: entry.track.durationMs,
      });
      this.notify();
    }
    return this.getSnapshot();
  }

  enqueueNext(track: YtMusicTrack): QueueEntry {
    const entry: QueueEntry = { entryId: this.nextEntryId(), track };
    const insertAt = this.activeIndex >= 0 ? this.activeIndex + 1 : 0;
    this.queue.splice(insertAt, 0, entry);
    this.recomputeActiveIndex();
    this.recordMutation("enqueueNext");
    this.cancelPrefetch();
    this.notify();
    return entry;
  }

  appendToQueue(track: YtMusicTrack): QueueEntry {
    const entry: QueueEntry = { entryId: this.nextEntryId(), track };
    this.queue.push(entry);
    this.recomputeActiveIndex();
    this.recordMutation("appendToQueue");
    this.cancelPrefetch();
    this.notify();
    return entry;
  }

  moveQueueItem(entryId: string, toIndex: number): boolean {
    const fromIndex = this.queue.findIndex((item) => item.entryId === entryId);
    if (fromIndex < 0) return false;
    const boundedTarget = clampIndex(toIndex, this.queue.length);
    if (boundedTarget < 0 || fromIndex === boundedTarget) return false;

    const [moved] = this.queue.splice(fromIndex, 1);
    this.queue.splice(boundedTarget, 0, moved);
    this.recomputeActiveIndex();
    this.recordMutation("moveQueueItem");
    this.cancelPrefetch();
    this.notify();
    return true;
  }

  removeQueueItem(entryId: string): QueueUndoToken | null {
    const idx = this.queue.findIndex((item) => item.entryId === entryId);
    if (idx < 0) return null;

    const prevActiveEntryId = this.activeEntryId;
    const prevPositionMs = this.progressBus.getSnapshot().positionMs;
    const wasActive = entryId === this.activeEntryId;
    const wasPlaying = this.playing;
    const [removed] = this.queue.splice(idx, 1);

    if (wasActive) {
      this.blockedGate = null;
      this.playAttemptSeq += 1;
      if (this.queue.length === 0) {
        this.activeEntryId = null;
        this.activeIndex = -1;
        this.playing = false;
        this.progressBus.syncFromBridge({ positionMs: 0, playing: false, durationMs: 0 });
        void this.backend.playback.stop().catch(() => undefined);
      } else {
        const nextIdx = Math.min(idx, this.queue.length - 1);
        const nextEntry = this.queue[nextIdx];
        this.activeEntryId = nextEntry.entryId;
        this.activeIndex = nextIdx;
        if (wasPlaying) {
          void this.startEntryPlayback(nextEntry, 0);
        } else {
          this.playing = false;
          this.progressBus.syncFromBridge({
            positionMs: 0,
            playing: false,
            durationMs: nextEntry.track.durationMs,
          });
          void this.backend.playback.stop().catch(() => undefined);
        }
      }
    } else {
      this.recomputeActiveIndex();
    }

    this.recordMutation("removeQueueItem");
    this.cancelPrefetch();
    this.notify();

    const token: QueueUndoToken = {
      entry: removed,
      index: idx,
      wasActive,
      prevActiveEntryId,
      prevPositionMs,
    };
    this.undoMeta.set(token, { queueGeneration: this.queueGeneration, wasPlaying });
    return token;
  }

  undoRemove(token: QueueUndoToken): boolean {
    const meta = this.undoMeta.get(token);
    if (!meta || meta.queueGeneration !== this.queueGeneration) {
      return false;
    }
    if (this.queue.some((item) => item.entryId === token.entry.entryId)) {
      return false;
    }
    const insertIdx = Math.max(0, Math.min(token.index, this.queue.length));
    this.queue.splice(insertIdx, 0, token.entry);
    if (token.wasActive) {
      this.blockedGate = null;
      this.playAttemptSeq += 1;
      this.activeEntryId = token.entry.entryId;
      this.recomputeActiveIndex();
      const safePosition =
        Number.isFinite(token.prevPositionMs) && token.prevPositionMs > 0
          ? token.prevPositionMs
          : 0;
      if (meta.wasPlaying) {
        void this.startEntryPlayback(token.entry, safePosition);
      } else {
        this.playing = false;
        this.progressBus.syncFromBridge({
          positionMs: safePosition,
          playing: false,
          durationMs: token.entry.track.durationMs,
        });
        void this.backend.playback.stop().catch(() => undefined);
      }
    } else {
      this.recomputeActiveIndex();
    }
    this.recordMutation("undoRemove");
    this.cancelPrefetch();
    this.notify();
    return true;
  }

  async selectEntry(entryId: string, options: { readonly autoplay?: boolean } = {}): Promise<boolean> {
    if (this.disposed) return false;
    const entry = this.queue.find((item) => item.entryId === entryId);
    if (!entry) return false;

    const autoplay = options.autoplay ?? true;
    this.activeEntryId = entry.entryId;
    this.recomputeActiveIndex();
    this.blockedGate = null;
    this.cancelPrefetch();

    if (autoplay) {
      return this.startEntryPlayback(entry, 0);
    }

    this.playAttemptSeq += 1;
    this.playing = false;
    this.progressBus.syncFromBridge({
      positionMs: 0,
      playing: false,
      durationMs: entry.track.durationMs,
    });
    this.notify();
    return true;
  }

  async next(options: { readonly autoplay?: boolean } = {}): Promise<boolean> {
    if (this.disposed || this.activeIndex < 0) return false;
    const nextIdx = this.activeIndex + 1;
    if (nextIdx >= this.queue.length) return false;
    return this.selectEntry(this.queue[nextIdx].entryId, options);
  }

  async prev(options: { readonly autoplay?: boolean } = {}): Promise<boolean> {
    if (this.disposed || this.activeIndex <= 0) return false;
    const prevIdx = this.activeIndex - 1;
    return this.selectEntry(this.queue[prevIdx].entryId, options);
  }

  async pause(): Promise<void> {
    if (this.disposed) return;
    // Explicit user pause invalidates any pending start or ANON_STREAM_GATE auto-resume.
    this.playAttemptSeq += 1;
    this.blockedGate = null;
    this.playing = false;
    this.progressBus.setPlaying(false);
    this.notify();
    await this.backend.playback.pause().catch(() => undefined);
  }

  async resume(): Promise<void> {
    if (this.disposed || !this.getActiveEntry()) return;
    this.blockedGate = null;
    this.playing = true;
    this.progressBus.setPlaying(true);
    this.notify();
    await this.backend.playback.resume().catch(() => undefined);
  }

  async stop(): Promise<void> {
    if (this.disposed) return;
    this.playAttemptSeq += 1;
    this.blockedGate = null;
    this.playing = false;
    this.cancelPrefetch();
    this.progressBus.syncFromBridge({ positionMs: 0, playing: false });
    this.notify();
    await this.backend.playback.stop().catch(() => undefined);
  }

  async seek(targetMs: number): Promise<number> {
    const seq = this.progressBus.commitSeek(targetMs);
    await this.backend.playback.seek(targetMs).catch(() => undefined);
    return seq;
  }

  applyBridgeSnapshot(snapshot: BridgeQueueSnapshot): BridgeApplyResult {
    if (this.disposed) {
      return { applied: false, reason: "stale_rev", bridgeRestarted: false };
    }

    if (this.retiredEpochIds.has(snapshot.bridgeEpochId)) {
      return { applied: false, reason: "stale_rev", bridgeRestarted: false };
    }

    const isSameEpoch =
      this.bridgeEpochId !== null && snapshot.bridgeEpochId === this.bridgeEpochId;
    const isRestart =
      this.bridgeEpochId !== null && snapshot.bridgeEpochId !== this.bridgeEpochId;

    if (isSameEpoch && snapshot.committedQueueRev < this.committedQueueRev) {
      return { applied: false, reason: "stale_rev", bridgeRestarted: false };
    }

    if (isRestart) {
      if (this.bridgeEpochId !== null) {
        this.retiredEpochIds.add(this.bridgeEpochId);
      }
      this.pendingMutationIds.clear();
    } else if (snapshot.ackedMutationIds) {
      for (const id of snapshot.ackedMutationIds) {
        this.pendingMutationIds.delete(id);
      }
    }

    this.bridgeEpochId = snapshot.bridgeEpochId;
    this.committedQueueRev = snapshot.committedQueueRev;

    this.queueGeneration += 1;
    this.queue = snapshot.items.slice();
    this.activeEntryId = snapshot.activeEntryId;
    this.recomputeActiveIndex();
    this.cancelPrefetch();

    if (typeof snapshot.playing === "boolean") {
      this.playing = snapshot.playing;
    }

    const hasProgressUpdate =
      typeof snapshot.positionMs === "number" ||
      typeof snapshot.playing === "boolean" ||
      typeof snapshot.durationMs === "number" ||
      typeof snapshot.seekSeq === "number" ||
      typeof snapshot.ackSeekSeq === "number";
    if (hasProgressUpdate) {
      this.progressBus.syncFromBridge({
        positionMs:
          typeof snapshot.positionMs === "number"
            ? snapshot.positionMs
            : this.progressBus.getSnapshot().positionMs,
        playing: snapshot.playing,
        durationMs: snapshot.durationMs,
        seekSeq: snapshot.seekSeq,
        ackSeekSeq: snapshot.ackSeekSeq,
      });
    }

    this.notify();
    return {
      applied: true,
      reason: isRestart ? "bridge_restart" : "applied",
      bridgeRestarted: isRestart,
    };
  }

  async toggleLike(track: YtMusicTrack): Promise<{ ok: boolean; liked: boolean; error?: string }> {
    const videoId = track.videoId;
    const prevLiked = this.likedIds.has(videoId);
    const optimisticLiked = !prevLiked;

    if (optimisticLiked) {
      this.likedIds.add(videoId);
    } else {
      this.likedIds.delete(videoId);
    }
    this.notify();

    try {
      const result = await this.backend.store.toggleLike(toStoredTrack(track));
      if (!result || result.ok !== true) {
        if (prevLiked) {
          this.likedIds.add(videoId);
        } else {
          this.likedIds.delete(videoId);
        }
        const error = "Failed to update like state";
        this.lastError = error;
        this.notify();
        return { ok: false, liked: prevLiked, error };
      }

      if (result.liked) {
        this.likedIds.add(videoId);
      } else {
        this.likedIds.delete(videoId);
      }
      this.lastError = null;
      this.notify();
      return { ok: true, liked: result.liked };
    } catch (err) {
      if (prevLiked) {
        this.likedIds.add(videoId);
      } else {
        this.likedIds.delete(videoId);
      }
      const error = formatError(err);
      this.lastError = error;
      this.notify();
      return { ok: false, liked: prevLiked, error };
    }
  }

  reportAnonStreamGate(attemptId: number, positionMs: number): boolean {
    if (this.disposed || attemptId !== this.playAttemptSeq) return false;
    const active = this.getActiveEntry();
    if (!active) return false;

    const safePosition = Number.isFinite(positionMs) && positionMs >= 0 ? positionMs : 0;
    this.playing = false;
    this.blockedGate = {
      attemptId,
      videoId: active.track.videoId,
      positionMs: safePosition,
      dismissed: false,
    };
    this.progressBus.syncFromBridge({
      positionMs: safePosition,
      playing: false,
      durationMs: active.track.durationMs,
    });
    void this.backend.playback.pause().catch(() => undefined);
    this.notify();
    return true;
  }

  dismissAnonGate(): void {
    if (this.disposed || !this.blockedGate || this.blockedGate.dismissed) return;
    this.blockedGate = { ...this.blockedGate, dismissed: true };
    this.notify();
  }

  async onAuthSignedIn(): Promise<boolean> {
    if (this.disposed || !this.blockedGate) return false;
    const gate = this.blockedGate;
    const active = this.getActiveEntry();

    const eligible =
      !gate.dismissed &&
      gate.attemptId === this.playAttemptSeq &&
      active !== null &&
      active.track.videoId === gate.videoId;

    this.blockedGate = null;
    if (!eligible) {
      this.notify();
      return false;
    }

    const seekRes = await this.backend.playback.seek(gate.positionMs).catch(() => ({ ok: false }));
    if (this.disposed || gate.attemptId !== this.playAttemptSeq) {
      return false;
    }
    if (!seekRes.ok) {
      this.lastError = "Failed to seek before resuming after sign-in";
      this.notify();
      return false;
    }

    const resumeRes = await this.backend.playback.resume().catch(() => ({ ok: false }));
    if (this.disposed || gate.attemptId !== this.playAttemptSeq) {
      return false;
    }
    if (!resumeRes.ok) {
      this.lastError = "Failed to resume playback after sign-in";
      this.notify();
      return false;
    }

    this.playing = true;
    this.lastError = null;
    this.progressBus.syncFromBridge({
      positionMs: gate.positionMs,
      playing: true,
      durationMs: active.track.durationMs,
    });
    this.notify();
    return true;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cancelPrefetch();
    this.listeners.clear();
    if (this.ownsProgressBus) {
      this.progressBus.dispose();
    }
  }
}

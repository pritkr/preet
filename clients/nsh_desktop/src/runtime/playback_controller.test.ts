import { describe, expect, it, spyOn } from "bun:test";
import type { Track } from "../model/player_model";
import type {
  BridgeHealth,
  BridgeStatus,
  CatalogApi,
  MediaServiceClient,
  PlaybackController,
  PlayStreamRequest,
  StreamResolution,
  StoredQueueSnapshot,
} from "../model/v1_contracts";
import {
  createPlaybackController,
  DEFAULT_PLAYBACK_RATE,
  HISTORY_LIMIT,
  MAX_PLAYBACK_RATE,
  MAX_STREAM_RETRIES,
  MIN_PLAYBACK_RATE,
  RESUME_COMPLETE_RATIO,
  RESUME_MIN_DURATION_MS,
  RESUME_SAVE_INTERVAL_MS,
  STREAM_RETRY_DELAYS_MS,
} from "./playback_controller";
import { createProgressBus } from "./progress_bus";

const track = (videoId: string, title = videoId): Track => ({
  videoId,
  title,
  artist: "Artist",
  durationSec: 180,
});

const longTrack = (videoId: string, durationSec = 1200): Track => ({
  videoId,
  title: videoId,
  artist: "Artist",
  durationSec,
});

type ResumeSaveCall = { videoId: string; positionMs: number; durationMs: number | null };

function baseStatus(over: Partial<BridgeStatus> = {}): BridgeStatus {
  return {
    bridgeEpochId: "epoch-1",
    committedQueueRev: 1,
    playing: true,
    paused: false,
    buffering: false,
    ended: false,
    positionMs: 0,
    durationMs: 180000,
    volume: 100,
    videoId: null,
    ...over,
  };
}

function codedError(message: string, code: string, status?: number): Error {
  const err = new Error(message) as Error & { code?: string; status?: number };
  err.code = code;
  if (status !== undefined) err.status = status;
  return err;
}

function makeHarness(
  options: {
    hasToken?: boolean;
    fetchSimilar?: (t: Track) => Promise<readonly Track[]>;
    deps?: {
      getOfflineStreamUrl?: (videoId: string) => Promise<string | null> | string | null;
      getResumePosition?: (videoId: string) => Promise<{ positionMs: number; durationMs?: number | null } | null>;
      saveResumePosition?: (videoId: string, positionMs: number, durationMs: number | null) => Promise<void>;
      retryDelaysMs?: readonly number[];
    };
    mediaExtensions?: {
      downloads?: Array<{ videoId: string; status: string }>;
      downloadsError?: unknown;
      getDownloadStreamUrl?: (videoId: string) => string | null;
      savedResume?: Record<string, { positionMs: number; durationMs?: number | null }>;
    };
  } = {}
) {
  const behavior = {
    upNext: [] as Track[],
    playError: undefined as unknown,
    resumeError: undefined as unknown,
    pauseError: undefined as unknown,
    seekError: undefined as unknown,
    setVolumeError: undefined as unknown,
    healthError: undefined as unknown,
    statusError: undefined as unknown,
    streamError: undefined as unknown,
    health: { ok: true, backend: "mpv", bridgeEpochId: "epoch-1" } as BridgeHealth,
    status: baseStatus(),
    playStatus: undefined as BridgeStatus | undefined,
    stream: { streamUrl: "https://rr1.googlevideo.com/audio" } as StreamResolution,
  };
  const calls = {
    play: [] as PlayStreamRequest[],
    pause: 0,
    resume: 0,
    stop: 0,
    seek: [] as number[],
    setVolume: [] as number[],
    health: 0,
    status: 0,
    resolve: [] as string[],
    upNext: [] as string[],
    fetchSimilar: [] as string[],
    getResume: [] as string[],
    saveResume: [] as ResumeSaveCall[],
  };
  const media: MediaServiceClient = {
    hasToken: options.hasToken !== false,
    async health() {
      calls.health += 1;
      if (behavior.healthError) throw behavior.healthError;
      return behavior.health;
    },
    async status() {
      calls.status += 1;
      if (behavior.statusError) throw behavior.statusError;
      return behavior.status;
    },
    async play(req) {
      calls.play.push(req);
      if (behavior.playError) throw behavior.playError;
      return behavior.playStatus ?? baseStatus({ videoId: req.videoId, volume: req.volume ?? 100 });
    },
    async pause() {
      calls.pause += 1;
      if (behavior.pauseError) throw behavior.pauseError;
    },
    async resume() {
      calls.resume += 1;
      if (behavior.resumeError) throw behavior.resumeError;
    },
    async stop() {
      calls.stop += 1;
    },
    async seek(ms) {
      calls.seek.push(ms);
      if (behavior.seekError) throw behavior.seekError;
    },
    async setVolume(v) {
      calls.setVolume.push(v);
      if (behavior.setVolumeError) throw behavior.setVolumeError;
    },
    async prefetch() {},
    async request<T>() {
      return {} as T;
    },
  };
  const catalog: CatalogApi = {
    async fetchHome() {
      return [];
    },
    async search(query) {
      return { query, songs: [], albums: [], artists: [] };
    },
    async fetchCollection(ref) {
      return { ref, tracks: [] };
    },
    async fetchUpNext(videoId) {
      calls.upNext.push(videoId);
      return behavior.upNext;
    },
    async resolveStream(videoId) {
      calls.resolve.push(videoId);
      if (behavior.streamError) throw behavior.streamError;
      return behavior.stream;
    },
  };
  if (options.mediaExtensions) {
    const ext = options.mediaExtensions;
    const rawMedia = media as unknown as Record<string, unknown>;
    rawMedia.getDownloads = async () => {
      if (ext.downloadsError) throw ext.downloadsError;
      return ext.downloads ?? [];
    };
    rawMedia.getDownloadStreamUrl = (videoId: string) =>
      ext.getDownloadStreamUrl ? ext.getDownloadStreamUrl(videoId) : `/downloads/${videoId}/stream`;
    rawMedia.getResumePosition = async (videoId: string) => {
      calls.getResume.push(videoId);
      return ext.savedResume?.[videoId] ?? null;
    };
    rawMedia.saveResumePosition = async (videoId: string, positionMs: number, durationMs?: number | null) => {
      calls.saveResume.push({ videoId, positionMs, durationMs: durationMs ?? null });
      return { cleared: false };
    };
  }
  const progressBus = createProgressBus();
  const queueChanges: StoredQueueSnapshot[] = [];
  const controller = createPlaybackController({
    media,
    catalog,
    progressBus,
    onQueueChange: (snap) => queueChanges.push(snap),
    ...(options.fetchSimilar
      ? {
          fetchSimilar: (t: Track) => {
            calls.fetchSimilar.push(t.videoId);
            return options.fetchSimilar!(t);
          },
        }
      : {}),
    ...(options.deps?.getOfflineStreamUrl
      ? { getOfflineStreamUrl: (videoId: string) => options.deps!.getOfflineStreamUrl!(videoId) }
      : {}),
    ...(options.deps?.getResumePosition
      ? {
          getResumePosition: (videoId: string) => {
            calls.getResume.push(videoId);
            return options.deps!.getResumePosition!(videoId);
          },
        }
      : {}),
    ...(options.deps?.saveResumePosition
      ? {
          saveResumePosition: (videoId: string, positionMs: number, durationMs: number | null) => {
            calls.saveResume.push({ videoId, positionMs, durationMs });
            return options.deps!.saveResumePosition!(videoId, positionMs, durationMs);
          },
        }
      : {}),
    ...(options.deps?.retryDelaysMs ? { retryDelaysMs: options.deps.retryDelaysMs } : {}),
  });
  return { controller, media, catalog, progressBus, calls, behavior, queueChanges };
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("playback_controller", () => {
  it("playNow builds an occurrence-unique queue and drives media.play", async () => {
    const h = makeHarness();
    const a = track("vid_a", "A");
    const b = track("vid_b", "B");
    await h.controller.playNow(a, [a, b, a], 2);

    const snap = h.controller.getSnapshot();
    expect(snap.status).toBe("playing");
    expect(snap.queue.map((entry) => entry.track.videoId)).toEqual(["vid_a", "vid_b", "vid_a"]);
    expect(new Set(snap.queue.map((entry) => entry.entryId)).size).toBe(3);
    expect(snap.activeEntryId).toBe(snap.queue[2]!.entryId);
    expect(snap.activeEntry?.track.videoId).toBe("vid_a");
    expect(snap.error).toBeNull();
    expect(h.calls.resolve).toEqual(["vid_a"]);
    expect(h.calls.play).toHaveLength(1);
    expect(h.calls.play[0]).toMatchObject({
      streamUrl: "https://rr1.googlevideo.com/audio",
      videoId: "vid_a",
      title: "A",
      volume: 100,
      startMs: 0,
    });
    expect(h.progressBus.getSnapshot().durationMs).toBe(180000);
    expect(h.calls.play[0]?.headers).toBeUndefined();

    const lastChange = h.queueChanges[h.queueChanges.length - 1]!;
    expect(lastChange.entries).toHaveLength(3);
    expect(lastChange.activeEntryId).toBe(snap.activeEntryId);
    expect(lastChange.activeIndex).toBe(2);
  });

  it("playNow appends a missing track and clamps invalid startIndex", async () => {
    const h = makeHarness();
    const a = track("vid_a");
    const b = track("vid_b");
    const c = track("vid_c");
    await h.controller.playNow(b, [a, c], 99);
    let snap = h.controller.getSnapshot();
    expect(snap.queue.map((entry) => entry.track.videoId)).toEqual(["vid_a", "vid_c", "vid_b"]);
    expect(snap.activeEntry?.track.videoId).toBe("vid_b");
    expect(snap.queue.indexOf(snap.activeEntry!)).toBe(2);

    await h.controller.playNow(b, [b], -5);
    snap = h.controller.getSnapshot();
    expect(snap.queue).toHaveLength(1);
    expect(snap.activeEntry?.track.videoId).toBe("vid_b");
  });

  it("maps provider and bridge failures to typed errors without leaking raw text", async () => {
    const noToken = makeHarness({ hasToken: false });
    await noToken.controller.playNow(track("vid_a"));
    expect(noToken.controller.getSnapshot().status).toBe("error");
    expect(noToken.controller.getSnapshot().error).toEqual({
      kind: "auth_required",
      message: "Sign in to play this track.",
      recovery: {
        retryable: false,
        hasOfflineCopy: false,
        requiresSignIn: true,
        attemptsUsed: 0,
        maxAttempts: MAX_STREAM_RETRIES,
      },
    });
    expect(noToken.calls.resolve).toEqual([]);
    expect(noToken.calls.play).toEqual([]);

    const h = makeHarness({ deps: { retryDelaysMs: [1, 1] } });
    h.behavior.streamError = codedError("network down", "offline");
    await h.controller.playNow(track("vid_a"));
    expect(h.controller.getSnapshot().error?.kind).toBe("offline");
    expect(h.controller.getSnapshot().error?.recovery).toMatchObject({
      retryable: true,
      hasOfflineCopy: false,
      requiresSignIn: false,
    });

    h.behavior.streamError = codedError("401 unauthorized", "auth_required");
    await h.controller.playNow(track("vid_a"));
    expect(h.controller.getSnapshot().error?.kind).toBe("auth_required");
    expect(h.controller.getSnapshot().error?.recovery).toMatchObject({
      retryable: false,
      requiresSignIn: true,
      attemptsUsed: 0,
    });

    h.behavior.streamError = new Error("secret-token boom");
    await h.controller.playNow(track("vid_a"));
    expect(h.controller.getSnapshot().error).toMatchObject({
      kind: "stream_failed",
      message: "Couldn't play this track.",
    });
    expect(JSON.stringify(h.controller.getSnapshot().error)).not.toContain("secret-token");

    h.behavior.streamError = undefined;
    h.behavior.playError = codedError("bridge unreachable", "network");
    await h.controller.playNow(track("vid_a"));
    expect(h.controller.getSnapshot().error?.kind).toBe("bridge_unavailable");
    expect(h.controller.getSnapshot().error?.recovery).toMatchObject({
      retryable: true,
      requiresSignIn: false,
      attemptsUsed: MAX_STREAM_RETRIES,
      maxAttempts: MAX_STREAM_RETRIES,
    });

    h.behavior.playError = codedError("forbidden", "auth", 403);
    await h.controller.playNow(track("vid_a"));
    expect(h.controller.getSnapshot().error?.kind).toBe("auth_required");

    h.behavior.playError = new Error("no audio backend available (install mpv or ffplay)");
    await h.controller.playNow(track("vid_a"));
    expect(h.controller.getSnapshot().error).toMatchObject({
      kind: "bridge_unavailable",
      message: "Audio player (mpv or ffplay) is not installed.",
    });

    h.behavior.playError = codedError("bad gateway", "http", 502);
    await h.controller.playNow(track("vid_a"));
    expect(h.controller.getSnapshot().error).toMatchObject({
      kind: "stream_failed",
      message: "Audio bridge couldn't start this stream. Try again.",
    });
  });

  it("enqueueNext/enqueueEnd/moveEntry mutate by entryId and notify snapshots", async () => {
    const h = makeHarness();
    const a = track("vid_a", "A");
    const b = track("vid_b", "B");
    const c = track("vid_c", "C");
    const d = track("vid_d", "D");
    await h.controller.playNow(a, [a, b], 0);
    const activeBefore = h.controller.getSnapshot().activeEntryId!;
    const changesBefore = h.queueChanges.length;

    h.controller.enqueueNext(c);
    let snap = h.controller.getSnapshot();
    expect(snap.queue.map((entry) => entry.track.videoId)).toEqual(["vid_a", "vid_c", "vid_b"]);
    expect(snap.activeEntryId).toBe(activeBefore);
    expect(h.queueChanges.length).toBeGreaterThan(changesBefore);
    expect(h.queueChanges[h.queueChanges.length - 1]?.entries.map((e) => e.track.videoId)).toEqual([
      "vid_a",
      "vid_c",
      "vid_b",
    ]);

    h.controller.enqueueEnd(d);
    snap = h.controller.getSnapshot();
    expect(snap.queue.map((entry) => entry.track.videoId)).toEqual(["vid_a", "vid_c", "vid_b", "vid_d"]);

    const bId = snap.queue.find((entry) => entry.track.videoId === "vid_b")!.entryId;
    expect(h.controller.moveEntry(bId, "up")).toBe(true);
    snap = h.controller.getSnapshot();
    expect(snap.queue.map((entry) => entry.track.videoId)).toEqual(["vid_a", "vid_b", "vid_c", "vid_d"]);
    expect(h.controller.moveEntry(snap.queue[0]!.entryId, "up")).toBe(false);
    expect(h.controller.moveEntry(snap.queue[snap.queue.length - 1]!.entryId, "down")).toBe(false);
    expect(h.controller.moveEntry("missing", "up")).toBe(false);
    snapshotQueueGenUnchanged: {
      expect(h.controller.getSnapshot().queueGen).toBe(snap.queueGen);
    }
  });

  it("removes and undoes duplicate entries at the exact index without touching active", async () => {
    const h = makeHarness();
    const a = track("vid_a", "A");
    const b = track("vid_b", "B");
    await h.controller.playNow(a, [a, a, b], 0);
    const initial = h.controller.getSnapshot();
    const firstDup = initial.queue[0]!;
    const secondDup = initial.queue[1]!;

    expect(h.controller.moveEntry(secondDup.entryId, "up")).toBe(true);
    let snap = h.controller.getSnapshot();
    expect(snap.queue.map((entry) => entry.entryId)).toEqual([
      secondDup.entryId,
      firstDup.entryId,
      initial.queue[2]!.entryId,
    ]);
    expect(snap.activeEntryId).toBe(firstDup.entryId);

    const token = h.controller.removeEntry(secondDup.entryId);
    expect(token).not.toBeNull();
    expect(token?.removedCount).toBe(1);
    expect(token?.label).toBe("A");
    snap = h.controller.getSnapshot();
    expect(snap.queue.map((entry) => entry.entryId)).toEqual([
      firstDup.entryId,
      initial.queue[2]!.entryId,
    ]);
    expect(snap.activeEntryId).toBe(firstDup.entryId);
    expect(snap.lastUndo?.tokenId).toBe(token!.tokenId);

    expect(h.controller.undoRemove(token!)).toBe(true);
    snap = h.controller.getSnapshot();
    expect(snap.queue.map((entry) => entry.entryId)).toEqual([
      secondDup.entryId,
      firstDup.entryId,
      initial.queue[2]!.entryId,
    ]);
    expect(snap.activeEntryId).toBe(firstDup.entryId);
    expect(h.controller.undoRemove(token!)).toBe(false);
  });

  it("advances when the active entry is removed, stops when empty, and expires undo tokens", async () => {
    const h = makeHarness();
    const a = track("vid_a", "A");
    const b = track("vid_b", "B");
    await h.controller.playNow(a, [a, b], 0);
    await tick();

    const firstId = h.controller.getSnapshot().activeEntryId!;
    const tokenA = h.controller.removeEntry(firstId);
    expect(tokenA).not.toBeNull();
    let snap = h.controller.getSnapshot();
    expect(snap.queue.map((entry) => entry.track.videoId)).toEqual(["vid_b"]);
    expect(snap.activeEntry?.track.videoId).toBe("vid_b");
    await tick();
    expect(h.calls.resolve).toEqual(["vid_a", "vid_b"]);

    const secondId = snap.activeEntryId!;
    const tokenB = h.controller.removeEntry(secondId);
    snap = h.controller.getSnapshot();
    expect(snap.queue).toHaveLength(0);
    expect(snap.activeEntryId).toBeNull();
    expect(snap.activeEntry).toBeNull();
    expect(snap.status).toBe("idle");
    expect(h.calls.stop).toBeGreaterThanOrEqual(1);

    expect(h.controller.undoRemove(tokenB!)).toBe(true);
    snap = h.controller.getSnapshot();
    expect(snap.queue.map((entry) => entry.track.videoId)).toEqual(["vid_b"]);
    expect(snap.activeEntryId).toBe(secondId);
    await tick();
    expect(h.controller.getSnapshot().status).toBe("playing");

    expect(h.controller.undoRemove(tokenA!)).toBe(false);

    const expiryHarness = makeHarness();
    const nowSpy = spyOn(Date, "now").mockReturnValue(100_000);
    try {
      await expiryHarness.controller.playNow(track("vid_e", "E"), [track("vid_e", "E")], 0);
      const token = expiryHarness.controller.removeEntry(expiryHarness.controller.getSnapshot().activeEntryId!);
      nowSpy.mockReturnValue(100_000 + 10_001);
      expect(expiryHarness.controller.undoRemove(token!)).toBe(false);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("next/prev honor repeat off/all/one and shuffle", async () => {
    const h = makeHarness();
    const a = track("vid_a", "A");
    const b = track("vid_b", "B");
    const c = track("vid_c", "C");
    await h.controller.playNow(a, [a, b, c], 0);

    await h.controller.next();
    expect(h.controller.getSnapshot().activeEntry?.track.videoId).toBe("vid_b");
    await h.controller.next();
    expect(h.controller.getSnapshot().activeEntry?.track.videoId).toBe("vid_c");
    await h.controller.next();
    expect(h.controller.getSnapshot().status).toBe("ended");
    expect(h.calls.stop).toBeGreaterThanOrEqual(1);

    h.controller.setRepeat("all");
    await h.controller.next();
    expect(h.controller.getSnapshot().activeEntry?.track.videoId).toBe("vid_a");
    await h.controller.prev();
    expect(h.controller.getSnapshot().activeEntry?.track.videoId).toBe("vid_c");
    await h.controller.next();
    expect(h.controller.getSnapshot().activeEntry?.track.videoId).toBe("vid_a");

    h.controller.setRepeat("one");
    const before = h.controller.getSnapshot();
    const resolveBefore = h.calls.resolve.length;
    await h.controller.next();
    const after = h.controller.getSnapshot();
    expect(after.activeEntryId).toBe(before.activeEntryId);
    expect(after.queue.map((entry) => entry.entryId)).toEqual(before.queue.map((entry) => entry.entryId));
    expect(h.calls.resolve.length).toBe(resolveBefore + 1);

    h.controller.setRepeat("off");
    const randomSpy = spyOn(Math, "random").mockReturnValue(0);
    try {
      h.controller.toggleShuffle();
      expect(h.controller.getSnapshot().shuffle).toBe(true);
      for (let i = 0; i < 4; i++) {
        const currentId = h.controller.getSnapshot().activeEntryId;
        await h.controller.next();
        expect(h.controller.getSnapshot().activeEntryId).not.toBe(currentId);
      }
    } finally {
      randomSpy.mockRestore();
    }
  });

  it("togglePlayPause drives pause/resume, retries 409, and replays idle/ended tracks", async () => {
    const h = makeHarness();
    await h.controller.playNow(track("vid_a", "A"), [track("vid_a", "A")], 0);
    await h.controller.togglePlayPause();
    expect(h.controller.getSnapshot().status).toBe("paused");
    expect(h.calls.pause).toBe(1);

    await h.controller.togglePlayPause();
    expect(h.controller.getSnapshot().status).toBe("playing");
    expect(h.calls.resume).toBe(1);

    h.behavior.resumeError = codedError("No active stream", "conflict", 409);
    await h.controller.togglePlayPause();
    expect(h.controller.getSnapshot().status).toBe("paused");
    const resolveBefore = h.calls.resolve.length;
    const playBefore = h.calls.play.length;
    await h.controller.togglePlayPause();
    expect(h.controller.getSnapshot().status).toBe("playing");
    expect(h.calls.resolve.length).toBe(resolveBefore + 1);
    expect(h.calls.play.length).toBe(playBefore + 1);
    expect(h.calls.play[h.calls.play.length - 1]?.startMs).toBe(0);

    const idleHarness = makeHarness();
    await idleHarness.controller.playNow(track("vid_a", "A"), [track("vid_a", "A")], 0);
    await idleHarness.controller.next();
    expect(idleHarness.controller.getSnapshot().status).toBe("ended");
    await idleHarness.controller.togglePlayPause();
    expect(idleHarness.controller.getSnapshot().status).toBe("playing");
    expect(idleHarness.calls.play).toHaveLength(2);
  });

  it("seekTo clamps to duration, volume/mute clamp and persist best-effort, clearError resets", async () => {
    const h = makeHarness();
    await h.controller.playNow(track("vid_a", "A"), [track("vid_a", "A")], 0);
    await h.controller.seekTo(50_000);
    expect(h.calls.seek[h.calls.seek.length - 1]).toBe(50_000);
    expect(h.progressBus.getSnapshot().positionMs).toBe(50_000);
    await h.controller.seekTo(999_999);
    expect(h.calls.seek[h.calls.seek.length - 1]).toBe(180_000);
    expect(h.progressBus.getSnapshot().positionMs).toBe(180_000);
    await h.controller.seekTo(-25);
    expect(h.calls.seek[h.calls.seek.length - 1]).toBe(0);

    await h.controller.setVolume(250);
    expect(h.controller.getSnapshot().volume).toBe(200);
    expect(h.calls.setVolume[h.calls.setVolume.length - 1]).toBe(200);
    await h.controller.setVolume(121.4);
    expect(h.controller.getSnapshot().volume).toBe(121);
    await h.controller.toggleMute();
    expect(h.controller.getSnapshot()).toMatchObject({ volume: 0, muted: true });
    await h.controller.toggleMute();
    expect(h.controller.getSnapshot()).toMatchObject({ volume: 121, muted: false });
    await h.controller.setVolume(0);
    await h.controller.toggleMute();
    expect(h.controller.getSnapshot()).toMatchObject({ volume: 121, muted: false });

    h.controller.setRepeat("one");
    expect(h.controller.getSnapshot().repeat).toBe("one");
    h.controller.setRepeat("bogus" as never);
    expect(h.controller.getSnapshot().repeat).toBe("one");
    h.controller.toggleShuffle();
    expect(h.controller.getSnapshot().shuffle).toBe(true);

    const noToken = makeHarness({ hasToken: false });
    await noToken.controller.playNow(track("vid_a", "A"));
    expect(noToken.controller.getSnapshot().status).toBe("error");
    noToken.controller.clearError();
    expect(noToken.controller.getSnapshot().error).toBeNull();
    expect(noToken.controller.getSnapshot().status).toBe("paused");
  });

  it("restores persisted queues without notifying onQueueChange and hydrates from bridge", async () => {
    const h = makeHarness();
    const x = track("vid_x", "X");
    const y = track("vid_y", "Y");
    const snapshot: StoredQueueSnapshot = {
      entries: [
        { entryId: "restored-x", track: x, source: "user" },
        { entryId: "bad", track: { videoId: "", title: "", artist: "" }, source: "user" },
        { entryId: "restored-y", track: y, source: "radio" },
      ],
      activeEntryId: "restored-y",
      activeIndex: 0,
      positionMs: 45_000,
    };
    h.controller.restorePersistedQueue(snapshot);
    let snap = h.controller.getSnapshot();
    expect(snap.queue.map((entry) => entry.entryId)).toEqual(["restored-x", "restored-y"]);
    expect(snap.queue[1]?.source).toBe("radio");
    expect(snap.activeEntryId).toBe("restored-y");
    expect(snap.status).toBe("idle");
    expect(h.queueChanges).toHaveLength(0);
    expect(h.progressBus.getSnapshot()).toMatchObject({ durationMs: 180000, positionMs: 45000 });

    h.controller.restorePersistedQueue({
      entries: [
        { entryId: "a1", track: x, source: "user" },
        { entryId: "a2", track: y, source: "user" },
      ],
      activeEntryId: null,
      activeIndex: 1,
      positionMs: 0,
    });
    snap = h.controller.getSnapshot();
    expect(snap.activeEntryId).toBe("a2");

    const h2 = makeHarness();
    await h2.controller.playNow(track("vid_a", "A"), [track("vid_a", "A")], 0);
    h2.behavior.health = { ok: true, backend: "ffplay", bridgeEpochId: "epoch-health" };
    h2.behavior.status = baseStatus({
      bridgeEpochId: "epoch-status",
      committedQueueRev: 9,
      playing: true,
      paused: false,
      positionMs: 3000,
      durationMs: 0,
      volume: 140,
    });
    await h2.controller.hydrateFromBridge();
    snap = h2.controller.getSnapshot();
    expect(snap.bridgeEpochId).toBe("epoch-status");
    expect(snap.committedQueueRev).toBe(9);
    expect(snap.status).toBe("playing");
    expect(snap.volume).toBe(140);
    expect(h2.progressBus.getSnapshot().durationMs).toBe(180000);
    expect(h2.progressBus.getSnapshot().positionMs).toBe(3000);

    h2.behavior.status = baseStatus({ playing: false, ended: true });
    await h2.controller.hydrateFromBridge();
    expect(h2.controller.getSnapshot().status).toBe("ended");

    h2.behavior.healthError = new Error("bridge down");
    h2.behavior.statusError = new Error("bridge down");
    const beforeDown = h2.controller.getSnapshot();
    await h2.controller.hydrateFromBridge();
    expect(h2.controller.getSnapshot()).toEqual(beforeDown);
  });

  it("dispose stops notifying and ignores later actions", async () => {
    const h = makeHarness();
    await h.controller.playNow(track("vid_a", "A"), [track("vid_a", "A")], 0);
    let notifications = 0;
    h.controller.subscribe(() => {
      notifications += 1;
    });
    h.controller.dispose();
    const volumeCalls = h.calls.setVolume.length;
    await h.controller.setVolume(150);
    await h.controller.playNow(track("vid_b", "B"));
    expect(h.calls.setVolume.length).toBe(volumeCalls);
    expect(notifications).toBe(0);
    expect(h.controller.getSnapshot().queue.map((entry) => entry.track.videoId)).toEqual(["vid_a"]);
  });

  it("getHistory records most-recent-first, dedupes consecutive entries, caps at HISTORY_LIMIT and is immutable", async () => {
    const h = makeHarness();
    expect(h.controller.getHistory()).toEqual([]);
    const a = track("vid_a", "A");
    const b = track("vid_b", "B");
    const c = track("vid_c", "C");
    await h.controller.playNow(a, [a, b, c], 0);
    expect(h.controller.getHistory().map((entry) => entry.track.videoId)).toEqual(["vid_a"]);

    await h.controller.next();
    await h.controller.next();
    expect(h.controller.getHistory().map((entry) => entry.track.videoId)).toEqual([
      "vid_c",
      "vid_b",
      "vid_a",
    ]);

    // Repeat-one replays the same entry consecutively; history must not duplicate it.
    h.controller.setRepeat("one");
    await h.controller.next();
    await h.controller.next();
    expect(h.controller.getHistory().map((entry) => entry.track.videoId)).toEqual([
      "vid_c",
      "vid_b",
      "vid_a",
    ]);

    // Mutating the returned array must never affect controller state.
    const snapshot = h.controller.getHistory();
    (snapshot as unknown as unknown[]).length = 0;
    const again = h.controller.getHistory();
    expect(again).not.toBe(snapshot);
    expect(again.map((entry) => entry.track.videoId)).toEqual(["vid_c", "vid_b", "vid_a"]);

    // HISTORY_LIMIT cap drops the oldest entries.
    expect(HISTORY_LIMIT).toBe(50);
    const big = makeHarness();
    await big.controller.playNow(track("vid_0", "T0"));
    for (let i = 1; i <= HISTORY_LIMIT + 10; i++) {
      big.controller.enqueueEnd(track(`vid_${i}`, `T${i}`));
      await big.controller.next();
    }
    const hist = big.controller.getHistory();
    expect(hist).toHaveLength(HISTORY_LIMIT);
    expect(hist[0]?.track.videoId).toBe(`vid_${HISTORY_LIMIT + 10}`);
    expect(hist[hist.length - 1]?.track.videoId).toBe("vid_11");
  });

  it("clearUpNext removes only entries after active and undo restores the whole batch in exact order", async () => {
    const empty = makeHarness();
    expect(empty.controller.clearUpNext()).toBeNull();

    const h = makeHarness();
    const a = track("vid_a", "A");
    const b = track("vid_b", "B");
    const c = track("vid_c", "C");
    const d = track("vid_d", "D");
    await h.controller.playNow(a, [a, b, c, d], 0);
    const ids = h.controller.getSnapshot().queue.map((entry) => entry.entryId);
    await h.controller.selectEntry(ids[1]!);
    expect(h.controller.getHistory().map((entry) => entry.track.videoId)).toEqual(["vid_b", "vid_a"]);
    const changesBefore = h.queueChanges.length;

    const token = h.controller.clearUpNext();
    expect(token).not.toBeNull();
    expect(token?.removedCount).toBe(2);
    expect(token?.label).toBe("2 tracks");
    let snap = h.controller.getSnapshot();
    expect(snap.queue.map((entry) => entry.entryId)).toEqual([ids[0], ids[1]]);
    expect(snap.activeEntryId).toBe(ids[1]);
    expect(snap.activeEntry?.track.videoId).toBe("vid_b");
    expect(snap.status).toBe("playing");
    expect(snap.lastUndo?.tokenId).toBe(token!.tokenId);
    expect(h.queueChanges.length).toBe(changesBefore + 1);
    expect(h.controller.getHistory().map((entry) => entry.track.videoId)).toEqual(["vid_b", "vid_a"]);

    expect(h.controller.undoRemove(token!)).toBe(true);
    snap = h.controller.getSnapshot();
    expect(snap.queue.map((entry) => entry.entryId)).toEqual(ids);
    expect(snap.activeEntryId).toBe(ids[1]);
    expect(snap.activeEntry?.track.videoId).toBe("vid_b");
    expect(snap.status).toBe("playing");
    expect(h.controller.getHistory().map((entry) => entry.track.videoId)).toEqual(["vid_b", "vid_a"]);
    expect(h.controller.undoRemove(token!)).toBe(false);

    // Single removed track uses its title as the undo label.
    const single = makeHarness();
    await single.controller.playNow(a, [a, b], 0);
    const singleToken = single.controller.clearUpNext();
    expect(singleToken?.removedCount).toBe(1);
    expect(singleToken?.label).toBe("B");
    expect(single.controller.getSnapshot().queue.map((entry) => entry.track.videoId)).toEqual(["vid_a"]);
    expect(single.controller.clearUpNext()).toBeNull();
    expect(single.controller.undoRemove(singleToken!)).toBe(true);
    expect(single.controller.getSnapshot().queue.map((entry) => entry.track.videoId)).toEqual(["vid_a", "vid_b"]);

    // Active at the end -> nothing after -> null.
    const atEnd = makeHarness();
    await atEnd.controller.playNow(b, [a, b], 1);
    expect(atEnd.controller.getSnapshot().activeEntry?.track.videoId).toBe("vid_b");
    expect(atEnd.controller.clearUpNext()).toBeNull();

    // Disposed controller clears nothing.
    const disposed = makeHarness();
    await disposed.controller.playNow(a, [a, b], 0);
    disposed.controller.dispose();
    expect(disposed.controller.clearUpNext()).toBeNull();
  });

  it("moveEntryTo clamps indices, preserves active entry, clears undo and handles duplicate videoIds", async () => {
    const h = makeHarness();
    const a = track("vid_a", "A");
    const b = track("vid_b", "B");
    const c = track("vid_c", "C");
    const d = track("vid_d", "D");
    await h.controller.playNow(b, [a, b, c, d], 1);
    let snap = h.controller.getSnapshot();
    const ids = snap.queue.map((entry) => entry.entryId);
    const activeId = ids[1]!;
    expect(snap.activeEntryId).toBe(activeId);

    // Addresses entries by entryId, never videoId.
    expect(h.controller.moveEntryTo("vid_d", 0)).toBe(false);

    // Removing d creates an undo token; moveEntryTo clears undo state and bumps queueGen.
    const token = h.controller.removeEntry(ids[3]!);
    expect(token).not.toBeNull();
    const genBefore = h.controller.getSnapshot().queueGen;
    const changesBefore = h.queueChanges.length;
    const notifications: number[] = [];
    h.controller.subscribe((s) => notifications.push(s.queueGen));

    // Clamp high target to the last index.
    expect(h.controller.moveEntryTo(ids[0]!, 999)).toBe(true);
    snap = h.controller.getSnapshot();
    expect(snap.queue.map((entry) => entry.entryId)).toEqual([ids[1], ids[2], ids[0]]);
    expect(snap.queue.map((entry) => entry.track.videoId)).toEqual(["vid_b", "vid_c", "vid_a"]);
    expect(snap.activeEntryId).toBe(activeId);
    expect(snap.activeEntry?.track.videoId).toBe("vid_b");
    expect(snap.queueGen).toBe(genBefore + 1);
    expect(snap.lastUndo).toBeNull();
    expect(h.controller.undoRemove(token!)).toBe(false);
    expect(h.queueChanges.length).toBe(changesBefore + 1);
    expect(notifications).toContain(snap.queueGen);

    // Clamp low target to index 0.
    expect(h.controller.moveEntryTo(ids[2]!, -5)).toBe(true);
    snap = h.controller.getSnapshot();
    expect(snap.queue.map((entry) => entry.entryId)).toEqual([ids[2], ids[1], ids[0]]);
    expect(snap.activeEntryId).toBe(activeId);

    // Same position, unknown entry, and non-finite indices are rejected.
    expect(h.controller.moveEntryTo(ids[1]!, 1)).toBe(false);
    expect(h.controller.moveEntryTo("missing", 0)).toBe(false);
    expect(h.controller.moveEntryTo(ids[1]!, Number.NaN)).toBe(false);
    expect(h.controller.moveEntryTo(ids[1]!, Number.POSITIVE_INFINITY)).toBe(false);

    // Duplicate videoIds move by exact entryId occurrence without touching active.
    const dup = makeHarness();
    const x = track("vid_x", "X");
    const y = track("vid_y", "Y");
    await dup.controller.playNow(x, [x, x, y], 0);
    const dsnap = dup.controller.getSnapshot();
    const e0 = dsnap.queue[0]!;
    const e1 = dsnap.queue[1]!;
    const e2 = dsnap.queue[2]!;
    expect(dup.controller.moveEntryTo(e1.entryId, 2)).toBe(true);
    const moved = dup.controller.getSnapshot();
    expect(moved.queue.map((entry) => entry.entryId)).toEqual([e0.entryId, e2.entryId, e1.entryId]);
    expect(moved.queue.map((entry) => entry.track.videoId)).toEqual(["vid_x", "vid_y", "vid_x"]);
    expect(moved.activeEntryId).toBe(e0.entryId);
  });

  it("autoplaySimilar fetches radio entries at queue end only for repeat off and is single-flight", async () => {
    const b = track("vid_b", "B");
    const c = track("vid_c", "C");
    const h = makeHarness({
      fetchSimilar: async () => [b, c, track("vid_a", "A"), b],
    });
    expect(h.controller.getAutoplaySimilar()).toBe(false);

    // Default disabled: next at end ends without fetching.
    await h.controller.playNow(track("vid_a", "A"));
    await h.controller.next();
    expect(h.controller.getSnapshot().status).toBe("ended");
    expect(h.calls.fetchSimilar).toEqual([]);

    h.controller.setAutoplaySimilar(true);
    expect(h.controller.getAutoplaySimilar()).toBe(true);

    // repeat !== "off" never triggers autoplay.
    h.controller.setRepeat("all");
    await h.controller.next();
    expect(h.calls.fetchSimilar).toEqual([]);
    expect(h.controller.getSnapshot().activeEntry?.track.videoId).toBe("vid_a");
    h.controller.setRepeat("one");
    await h.controller.next();
    expect(h.calls.fetchSimilar).toEqual([]);
    h.controller.setRepeat("off");

    const genBefore = h.controller.getSnapshot().queueGen;
    const changesBefore = h.queueChanges.length;
    await h.controller.next();
    const snap = h.controller.getSnapshot();
    expect(h.calls.fetchSimilar).toEqual(["vid_a"]);
    expect(h.calls.upNext).toEqual([]);
    expect(snap.queue.map((entry) => entry.track.videoId)).toEqual(["vid_a", "vid_b", "vid_c"]);
    expect(snap.queue.slice(1).every((entry) => entry.source === "radio")).toBe(true);
    expect(snap.activeEntryId).toBe(snap.queue[1]!.entryId);
    expect(snap.activeEntry?.track.videoId).toBe("vid_b");
    expect(snap.status).toBe("playing");
    expect(snap.queueGen).toBeGreaterThan(genBefore);
    expect(h.queueChanges.length).toBeGreaterThan(changesBefore);
    expect(h.queueChanges[h.queueChanges.length - 1]?.entries.map((e) => e.track.videoId)).toEqual([
      "vid_a",
      "vid_b",
      "vid_c",
    ]);

    // Concurrent next() calls while fetching trigger a single fetch.
    let resolveFetch: (tracks: readonly Track[]) => void = () => {};
    const gate = new Promise<readonly Track[]>((resolve) => {
      resolveFetch = resolve;
    });
    const sf = makeHarness({ fetchSimilar: () => gate });
    sf.controller.setAutoplaySimilar(true);
    await sf.controller.playNow(track("vid_a", "A"));
    const p1 = sf.controller.next();
    const p2 = sf.controller.next();
    await tick();
    expect(sf.calls.fetchSimilar).toEqual(["vid_a"]);
    resolveFetch([track("vid_b", "B")]);
    await Promise.all([p1, p2]);
    expect(sf.calls.fetchSimilar).toEqual(["vid_a"]);
    const sfSnap = sf.controller.getSnapshot();
    expect(sfSnap.queue.map((entry) => entry.track.videoId)).toEqual(["vid_a", "vid_b"]);
    expect(sfSnap.activeEntry?.track.videoId).toBe("vid_b");
    expect(sfSnap.status).toBe("playing");
  });

  it("autoplaySimilar fails closed to ended on empty or error and falls back to catalog.fetchUpNext", async () => {
    const empty = makeHarness({ fetchSimilar: async () => [] });
    empty.controller.setAutoplaySimilar(true);
    await empty.controller.playNow(track("vid_a", "A"));
    let notifications = 0;
    empty.controller.subscribe(() => {
      notifications += 1;
    });
    const stopsBefore = empty.calls.stop;
    await empty.controller.next();
    expect(empty.controller.getSnapshot().status).toBe("ended");
    expect(empty.calls.fetchSimilar).toEqual(["vid_a"]);
    expect(empty.calls.stop).toBeGreaterThanOrEqual(stopsBefore + 1);
    expect(notifications).toBeGreaterThan(0);
    // Latched per track end: repeated next does not refetch.
    await empty.controller.next();
    expect(empty.calls.fetchSimilar).toEqual(["vid_a"]);
    expect(empty.controller.getSnapshot().status).toBe("ended");

    const failing = makeHarness({
      fetchSimilar: async () => {
        throw new Error("similar endpoint down");
      },
    });
    failing.controller.setAutoplaySimilar(true);
    await failing.controller.playNow(track("vid_a", "A"));
    await failing.controller.next();
    expect(failing.controller.getSnapshot().status).toBe("ended");
    expect(failing.controller.getSnapshot().queue.map((entry) => entry.track.videoId)).toEqual(["vid_a"]);
    expect(failing.calls.fetchSimilar).toEqual(["vid_a"]);
    expect(failing.calls.stop).toBeGreaterThanOrEqual(1);

    // Without fetchSimilar, falls back to catalog.fetchUpNext(videoId).
    const fallback = makeHarness();
    fallback.behavior.upNext = [track("vid_s", "S"), track("vid_a", "A")];
    fallback.controller.setAutoplaySimilar(true);
    await fallback.controller.playNow(track("vid_a", "A"));
    await fallback.controller.next();
    expect(fallback.calls.upNext).toEqual(["vid_a"]);
    const fbSnap = fallback.controller.getSnapshot();
    expect(fbSnap.queue.map((entry) => entry.track.videoId)).toEqual(["vid_a", "vid_s"]);
    expect(fbSnap.queue[1]?.source).toBe("radio");
    expect(fbSnap.activeEntry?.track.videoId).toBe("vid_s");
    expect(fbSnap.status).toBe("playing");
  });

  it("plays completed offline downloads without touching catalog.resolveStream and falls back safely", async () => {
    expect(RESUME_MIN_DURATION_MS).toBe(600_000);
    expect(RESUME_SAVE_INTERVAL_MS).toBe(10_000);
    expect(RESUME_COMPLETE_RATIO).toBe(0.95);

    const h = makeHarness({
      mediaExtensions: { downloads: [{ videoId: "vid_off", status: "completed" }] },
    });
    await h.controller.playNow(track("vid_off", "Offline"));
    let snap = h.controller.getSnapshot();
    expect(snap.status).toBe("playing");
    expect(snap.activeSource).toBe("offline");
    expect(h.calls.resolve).toEqual([]);
    expect(h.calls.play).toHaveLength(1);
    expect(h.calls.play[0]).toMatchObject({
      streamUrl: "/downloads/vid_off/stream",
      videoId: "vid_off",
      title: "Offline",
    });
    expect(h.calls.play[0]?.hlsManifestUrl).toBeUndefined();

    // Incomplete downloads fall through to the remote catalog.
    const pending = makeHarness({
      mediaExtensions: { downloads: [{ videoId: "vid_pending", status: "downloading" }] },
    });
    await pending.controller.playNow(track("vid_pending", "Pending"));
    snap = pending.controller.getSnapshot();
    expect(snap.activeSource).toBe("remote");
    expect(pending.calls.resolve).toEqual(["vid_pending"]);
    expect(pending.calls.play[0]?.streamUrl).toBe("https://rr1.googlevideo.com/audio");

    // A throwing downloads lookup never breaks online playback.
    const broken = makeHarness({
      mediaExtensions: { downloadsError: new Error("bridge down"), downloads: [] },
    });
    await broken.controller.playNow(track("vid_broken", "Broken"));
    snap = broken.controller.getSnapshot();
    expect(snap.status).toBe("playing");
    expect(snap.activeSource).toBe("remote");
    expect(broken.calls.resolve).toEqual(["vid_broken"]);

    // Explicit deps.getOfflineStreamUrl takes precedence and is awaited.
    const depOffline = makeHarness({
      deps: { getOfflineStreamUrl: (videoId) => `offline://${videoId}` },
    });
    await depOffline.controller.playNow(track("vid_dep", "Dep"));
    snap = depOffline.controller.getSnapshot();
    expect(snap.activeSource).toBe("offline");
    expect(depOffline.calls.resolve).toEqual([]);
    expect(depOffline.calls.play[0]?.streamUrl).toBe("offline://vid_dep");

    // Explicit dep returning null stays authoritative (remote path, no media fallback).
    const depNull = makeHarness({
      deps: { getOfflineStreamUrl: () => null },
      mediaExtensions: { downloads: [{ videoId: "vid_n", status: "completed" }] },
    });
    await depNull.controller.playNow(track("vid_n", "N"));
    expect(depNull.controller.getSnapshot().activeSource).toBe("remote");
    expect(depNull.calls.resolve).toEqual(["vid_n"]);
    expect(depNull.calls.play[0]?.streamUrl).toBe("https://rr1.googlevideo.com/audio");
  });

  it("restores saved resume positions only for long tracks below 95% completion", async () => {
    const h = makeHarness({
      deps: {
        getResumePosition: async (videoId) =>
          videoId === "vid_long" ? { positionMs: 123_456, durationMs: 1_200_000 } : null,
      },
    });
    await h.controller.playNow(longTrack("vid_long"));
    expect(h.calls.getResume).toEqual(["vid_long"]);
    expect(h.calls.play[0]?.startMs).toBe(123_456);

    // Saved position at or beyond 95% is ignored (treated as finished).
    const nearEnd = makeHarness({
      deps: {
        getResumePosition: async () => ({
          positionMs: 1_200_000 * RESUME_COMPLETE_RATIO,
          durationMs: 1_200_000,
        }),
      },
    });
    await nearEnd.controller.playNow(longTrack("vid_near"));
    expect(nearEnd.calls.getResume).toEqual(["vid_near"]);
    expect(nearEnd.calls.play[0]?.startMs).toBe(0);

    // Short tracks never query or apply resume positions.
    const short = makeHarness({
      deps: { getResumePosition: async () => ({ positionMs: 60_000, durationMs: 180_000 }) },
    });
    await short.controller.playNow(track("vid_short"));
    expect(short.calls.getResume).toEqual([]);
    expect(short.calls.play[0]?.startMs).toBe(0);

    // Unknown track duration uses saved durationMs to qualify as long-form.
    const unknown = makeHarness({
      deps: { getResumePosition: async () => ({ positionMs: 300_000, durationMs: 1_200_000 }) },
    });
    await unknown.controller.playNow({ videoId: "vid_unknown", title: "U", artist: "A" });
    expect(unknown.calls.play[0]?.startMs).toBe(300_000);

    const unknownShort = makeHarness({
      deps: { getResumePosition: async () => ({ positionMs: 30_000, durationMs: 200_000 }) },
    });
    await unknownShort.controller.playNow({ videoId: "vid_unknown_short", title: "U", artist: "A" });
    expect(unknownShort.calls.play[0]?.startMs).toBe(0);

    // Falls back to the extended media client when deps.getResumePosition is absent.
    const viaMedia = makeHarness({
      mediaExtensions: { savedResume: { vid_media: { positionMs: 240_000, durationMs: 1_200_000 } } },
    });
    await viaMedia.controller.playNow(longTrack("vid_media"));
    expect(viaMedia.calls.getResume).toEqual(["vid_media"]);
    expect(viaMedia.calls.play[0]?.startMs).toBe(240_000);

    // Resume lookup failures never block playback.
    const failing = makeHarness({
      deps: {
        getResumePosition: async () => {
          throw new Error("positions store down");
        },
      },
    });
    await failing.controller.playNow(longTrack("vid_fail"));
    expect(failing.controller.getSnapshot().status).toBe("playing");
    expect(failing.calls.play[0]?.startMs).toBe(0);
  });

  it("persists resume positions every 10s, on pause and track switch, and clears at >= 95%", async () => {
    const nowSpy = spyOn(Date, "now").mockReturnValue(1_000_000);
    try {
      const h = makeHarness({ deps: { saveResumePosition: async () => {} } });
      h.behavior.playStatus = baseStatus({ durationMs: 1_200_000, videoId: "vid_long" });
      const long = longTrack("vid_long");
      await h.controller.playNow(long, [long, longTrack("vid_long2")], 0);
      expect(h.calls.saveResume).toEqual([]);

      h.progressBus.publishPoll(100_000, 1_200_000);
      expect(h.calls.saveResume).toEqual([
        { videoId: "vid_long", positionMs: 100_000, durationMs: 1_200_000 },
      ]);

      // Within the 10s window progress updates are throttled.
      nowSpy.mockReturnValue(1_000_000 + RESUME_SAVE_INTERVAL_MS - 1);
      h.progressBus.publishPoll(110_000, 1_200_000);
      expect(h.calls.saveResume).toHaveLength(1);

      nowSpy.mockReturnValue(1_000_000 + RESUME_SAVE_INTERVAL_MS);
      h.progressBus.publishPoll(120_000, 1_200_000);
      expect(h.calls.saveResume).toHaveLength(2);
      expect(h.calls.saveResume[1]).toEqual({
        videoId: "vid_long",
        positionMs: 120_000,
        durationMs: 1_200_000,
      });

      // pause() flushes the current position.
      nowSpy.mockReturnValue(1_002_000);
      h.progressBus.publishPoll(130_000, 1_200_000);
      await h.controller.pause();
      expect(h.calls.saveResume).toHaveLength(3);
      expect(h.calls.saveResume[2]).toEqual({
        videoId: "vid_long",
        positionMs: 130_000,
        durationMs: 1_200_000,
      });

      // Switching tracks flushes the outgoing track before starting the next one.
      nowSpy.mockReturnValue(1_004_000);
      h.progressBus.publishPoll(140_000, 1_200_000);
      await h.controller.next();
      expect(h.controller.getSnapshot().activeEntry?.track.videoId).toBe("vid_long2");
      expect(
        h.calls.saveResume.some(
          (call) => call.videoId === "vid_long" && call.positionMs === 140_000 && call.durationMs === 1_200_000,
        ),
      ).toBe(true);
    } finally {
      nowSpy.mockRestore();
    }

    // >= 95% completion is reported as durationMs so the store can clear it,
    // using the media.saveResumePosition fallback when deps lacks the callback.
    const clearHarness = makeHarness({
      mediaExtensions: { savedResume: {} },
    });
    clearHarness.behavior.playStatus = baseStatus({ durationMs: 1_200_000, videoId: "vid_done" });
    await clearHarness.controller.playNow(longTrack("vid_done"));
    clearHarness.progressBus.publishPoll(1_200_000 * RESUME_COMPLETE_RATIO, 1_200_000);
    expect(clearHarness.calls.saveResume).toHaveLength(1);
    expect(clearHarness.calls.saveResume[0]).toEqual({
      videoId: "vid_done",
      positionMs: 1_200_000,
      durationMs: 1_200_000,
    });

    // next() ending the queue force-clears the active long track.
    const ended = makeHarness({
      deps: { saveResumePosition: async () => {} },
    });
    ended.behavior.playStatus = baseStatus({ durationMs: 1_200_000, videoId: "vid_end" });
    await ended.controller.playNow(longTrack("vid_end"));
    await ended.controller.next();
    expect(ended.controller.getSnapshot().status).toBe("ended");
    expect(ended.calls.saveResume[ended.calls.saveResume.length - 1]).toEqual({
      videoId: "vid_end",
      positionMs: 1_200_000,
      durationMs: 1_200_000,
    });

    // Short tracks are never persisted, even at queue end or dispose.
    const short = makeHarness({ deps: { saveResumePosition: async () => {} } });
    await short.controller.playNow(track("vid_short"));
    await short.controller.next();
    expect(short.controller.getSnapshot().status).toBe("ended");
    short.controller.dispose();
    expect(short.calls.saveResume).toEqual([]);

    // dispose() flushes the active long track.
    const disposed = makeHarness({ deps: { saveResumePosition: async () => {} } });
    disposed.behavior.playStatus = baseStatus({ durationMs: 1_200_000, videoId: "vid_disposed" });
    await disposed.controller.playNow(longTrack("vid_disposed"));
    disposed.progressBus.publishPoll(250_000, 1_200_000);
    const savesBeforeDispose = disposed.calls.saveResume.length;
    disposed.controller.dispose();
    expect(disposed.calls.saveResume.length).toBe(savesBeforeDispose + 1);
    expect(disposed.calls.saveResume[disposed.calls.saveResume.length - 1]).toEqual({
      videoId: "vid_disposed",
      positionMs: 250_000,
      durationMs: 1_200_000,
    });
  });

  it("createPlaybackController stays assignable to the frozen PlaybackController contract", () => {
    const h = makeHarness();
    const asV1: PlaybackController = h.controller;
    expect(typeof asV1.getSnapshot).toBe("function");
    expect(typeof h.controller.getHistory).toBe("function");
    expect(typeof h.controller.clearUpNext).toBe("function");
    expect(typeof h.controller.moveEntryTo).toBe("function");
    expect(typeof h.controller.retryActive).toBe("function");
    expect(typeof h.controller.fallbackToOffline).toBe("function");
  });

  it("re-resolves expired googlevideo 403/410 stream URLs with bounded backoff without prompting sign-in", async () => {
    expect(STREAM_RETRY_DELAYS_MS).toEqual([300, 900]);
    expect(MAX_STREAM_RETRIES).toBe(2);

    const h = makeHarness({ deps: { retryDelaysMs: [5, 10] } });
    let playAttempts = 0;
    const origPlay = h.media.play.bind(h.media);
    h.media.play = async (req, signal) => {
      playAttempts += 1;
      if (playAttempts === 1) {
        throw codedError("403 forbidden from https://rr1.googlevideo.com/videoplayback", "auth", 403);
      }
      if (playAttempts === 2) {
        throw codedError("410 Gone", "stream_expired", 410);
      }
      return origPlay(req, signal);
    };

    await h.controller.playNow(track("vid_exp", "Expired"));
    const snap = h.controller.getSnapshot();
    expect(snap.status).toBe("playing");
    expect(snap.error).toBeNull();
    expect(snap.activeSource).toBe("remote");
    expect(h.calls.resolve).toEqual(["vid_exp", "vid_exp", "vid_exp"]);
    expect(playAttempts).toBe(3);

    // Exhausting all 2 retries surfaces stream_failed with retryable recovery hint, NOT auth_required.
    const exhausted = makeHarness({ deps: { retryDelaysMs: [1, 1] } });
    exhausted.behavior.playError = codedError("410 expired stream url", "stream_expired", 410);
    await exhausted.controller.playNow(track("vid_dead", "Dead"));
    expect(exhausted.calls.resolve).toEqual(["vid_dead", "vid_dead", "vid_dead"]);
    expect(exhausted.controller.getSnapshot().status).toBe("error");
    expect(exhausted.controller.getSnapshot().error).toMatchObject({
      kind: "stream_failed",
      recovery: {
        retryable: true,
        hasOfflineCopy: false,
        requiresSignIn: false,
        attemptsUsed: 2,
        maxAttempts: 2,
      },
    });
  });

  it("does not treat /auth/innertube 403 as expired stream URL and never retries it", async () => {
    const h = makeHarness({ deps: { retryDelaysMs: [1, 1] } });
    h.behavior.streamError = codedError("account auth failed at /auth/innertube", "auth_required", 403);
    await h.controller.playNow(track("vid_acct", "Account"));
    expect(h.calls.resolve).toEqual(["vid_acct"]);
    expect(h.controller.getSnapshot().error).toMatchObject({
      kind: "auth_required",
      recovery: {
        retryable: false,
        hasOfflineCopy: false,
        requiresSignIn: true,
        attemptsUsed: 0,
        maxAttempts: 2,
      },
    });
  });

  it("automatically falls back to offline copy on network drop and exposes retryActive/fallbackToOffline", async () => {
    let offlineAvailable = false;
    const h = makeHarness({
      deps: {
        retryDelaysMs: [1, 1],
        getOfflineStreamUrl: (videoId) => (offlineAvailable ? `offline://${videoId}` : null),
      },
    });

    // Offline copy appears right as remote stream resolution fails with network error.
    const origResolve = h.catalog.resolveStream.bind(h.catalog);
    h.catalog.resolveStream = async (videoId, signal) => {
      if (videoId === "vid_drop") {
        offlineAvailable = true;
        throw codedError("network down", "offline");
      }
      return origResolve(videoId, signal);
    };

    await h.controller.playNow(track("vid_drop", "Drop"));
    expect(h.controller.getSnapshot().status).toBe("playing");
    expect(h.controller.getSnapshot().activeSource).toBe("offline");
    expect(h.controller.getSnapshot().error).toBeNull();
    expect(h.calls.play[0]?.streamUrl).toBe("offline://vid_drop");

    // retryActive() retries the active track after an error.
    let failOnce = true;
    const rh = makeHarness({ deps: { retryDelaysMs: [1, 1] } });
    const rhOrigResolve = rh.catalog.resolveStream.bind(rh.catalog);
    rh.catalog.resolveStream = async (videoId, signal) => {
      if (failOnce) {
        failOnce = false;
        throw codedError("bad", "auth_required", 401);
      }
      return rhOrigResolve(videoId, signal);
    };
    await rh.controller.playNow(track("vid_retry", "Retry"));
    expect(rh.controller.getSnapshot().status).toBe("error");
    await rh.controller.retryActive();
    expect(rh.controller.getSnapshot().status).toBe("playing");
    expect(rh.controller.getSnapshot().error).toBeNull();

    // fallbackToOffline() returns false when no offline copy exists.
    expect(await rh.controller.fallbackToOffline()).toBe(false);
    expect(rh.controller.getSnapshot().status).toBe("error");
  });

  it("aborts pending retry backoff timers when skipping tracks rapidly", async () => {
    const h = makeHarness({ deps: { retryDelaysMs: [200, 400] } });
    const origPlay = h.media.play.bind(h.media);
    let trackAFails = 0;
    h.media.play = async (req, signal) => {
      if (req.videoId === "vid_a") {
        trackAFails += 1;
        throw codedError("410 expired stream url", "stream_expired", 410);
      }
      return origPlay(req, signal);
    };

    const a = track("vid_a", "A");
    const b = track("vid_b", "B");
    const playAPromise = h.controller.playNow(a, [a, b], 0);
    await tick();
    // Skip to B while A is sleeping inside its 200ms retry backoff timer.
    await h.controller.next();
    await playAPromise;

    expect(trackAFails).toBe(1);
    const snap = h.controller.getSnapshot();
    expect(snap.status).toBe("playing");
    expect(snap.activeEntry?.track.videoId).toBe("vid_b");
    expect(snap.error).toBeNull();
  });

  it("drops out-of-order rapid playNow/selectEntry resolutions and stale 403 refresh retries", async () => {
    const h = makeHarness({ deps: { retryDelaysMs: [5, 5] } });
    const deferredResolves = new Map<string, Array<(val: StreamResolution) => void>>();
    const resolveCallsFor: string[] = [];

    h.catalog.resolveStream = async (videoId) => {
      resolveCallsFor.push(videoId);
      return new Promise<StreamResolution>((resolve) => {
        const list = deferredResolves.get(videoId) ?? [];
        list.push(resolve);
        deferredResolves.set(videoId, list);
      });
    };

    const a = track("vid_a", "A");
    const b = track("vid_b", "B");
    const c = track("vid_c", "C");

    // Fire rapid track changes so A, B, and C are all in-flight in resolveStream concurrently.
    const pA = h.controller.playNow(a, [a, b, c], 0);
    await tick();
    const pB = h.controller.next();
    await tick();
    const pC = h.controller.next();
    await tick();

    // Resolve in reverse order: C first, then B, then A.
    deferredResolves.get("vid_c")!.shift()!({ streamUrl: "https://rr1.googlevideo.com/c" });
    await pC;
    deferredResolves.get("vid_b")!.shift()!({ streamUrl: "https://rr1.googlevideo.com/b" });
    await pB;
    deferredResolves.get("vid_a")!.shift()!({ streamUrl: "https://rr1.googlevideo.com/a" });
    await pA;

    expect(h.controller.getSnapshot().activeEntry?.track.videoId).toBe("vid_c");
    expect(h.controller.getSnapshot().status).toBe("playing");
    expect(h.calls.play.map((r) => r.videoId)).toEqual(["vid_c"]);

    // 403 refresh race: A hits 403 expired, begins re-resolve retry; user skips to B mid-refresh.
    const r = makeHarness({ deps: { retryDelaysMs: [1, 1] } });
    let aResolveCount = 0;
    let resolveStaleARefresh: ((val: StreamResolution) => void) | null = null;
    r.catalog.resolveStream = async (videoId) => {
      if (videoId === "vid_a") {
        aResolveCount += 1;
        if (aResolveCount === 2) {
          return new Promise<StreamResolution>((resolve) => {
            resolveStaleARefresh = resolve;
          });
        }
        return { streamUrl: "https://rr1.googlevideo.com/a-old" };
      }
      return { streamUrl: "https://rr1.googlevideo.com/b-fresh" };
    };
    const origPlayR = r.media.play.bind(r.media);
    let aPlayAttempts = 0;
    r.media.play = async (req, signal) => {
      if (req.videoId === "vid_a") {
        aPlayAttempts += 1;
        throw codedError("403 forbidden from https://rr1.googlevideo.com/videoplayback", "stream_expired", 403);
      }
      return origPlayR(req, signal);
    };

    const pRetryA = r.controller.playNow(a, [a, b], 0);
    await new Promise<void>((resolve) => setTimeout(resolve, 15));
    expect(aResolveCount).toBe(2);
    expect(resolveStaleARefresh).not.toBeNull();

    // User skips to B while A's 403 refresh is still in-flight.
    await r.controller.next();
    expect(r.controller.getSnapshot().activeEntry?.track.videoId).toBe("vid_b");
    expect(r.controller.getSnapshot().status).toBe("playing");

    // Stale A refresh finishes now — must be completely ignored.
    resolveStaleARefresh!({ streamUrl: "https://rr1.googlevideo.com/a-refreshed" });
    await pRetryA;

    expect(r.controller.getSnapshot().activeEntry?.track.videoId).toBe("vid_b");
    expect(r.controller.getSnapshot().status).toBe("playing");
    expect(r.controller.getSnapshot().error).toBeNull();
    expect(aPlayAttempts).toBe(1);
    expect(r.calls.play.filter((req) => req.videoId === "vid_b")).toHaveLength(1);
  });

  it("aborts retry timers immediately on dispose and on removing the active track", async () => {
    const h = makeHarness({ deps: { retryDelaysMs: [5000, 5000] } });
    let resolveCount = 0;
    h.catalog.resolveStream = async () => {
      resolveCount += 1;
      throw codedError("410 expired stream url", "stream_expired", 410);
    };

    const started = Date.now();
    const pPlay = h.controller.playNow(track("vid_a", "A"));
    await tick();
    expect(resolveCount).toBe(1);
    h.controller.dispose();
    await pPlay;
    expect(Date.now() - started).toBeLessThan(1000);
    expect(resolveCount).toBe(1);

    // Removing the active track stops playback and aborts pending retry timer.
    const h2 = makeHarness({ deps: { retryDelaysMs: [5000, 5000] } });
    let resolveCount2 = 0;
    h2.catalog.resolveStream = async () => {
      resolveCount2 += 1;
      throw codedError("503 service unavailable", "http", 503);
    };
    const started2 = Date.now();
    const pPlay2 = h2.controller.playNow(track("vid_only", "Only"));
    await tick();
    expect(resolveCount2).toBe(1);
    const activeId = h2.controller.getSnapshot().activeEntryId!;
    h2.controller.removeEntry(activeId);
    await pPlay2;
    expect(Date.now() - started2).toBeLessThan(1000);
    expect(resolveCount2).toBe(1);
    expect(h2.controller.getSnapshot().status).toBe("idle");
  });

  it("aborts retry timers even when AbortController is unavailable", async () => {
    const savedAC = globalThis.AbortController;
    // @ts-expect-error simulating runtime without AbortController
    globalThis.AbortController = undefined;
    try {
      const h = makeHarness({ deps: { retryDelaysMs: [5000, 5000] } });
      let resolveCount = 0;
      h.catalog.resolveStream = async () => {
        resolveCount += 1;
        throw codedError("410 expired stream url", "stream_expired", 410);
      };
      const started = Date.now();
      const pPlay = h.controller.playNow(track("vid_no_ac", "NoAC"));
      await tick();
      expect(resolveCount).toBe(1);
      h.controller.dispose();
      await pPlay;
      expect(Date.now() - started).toBeLessThan(1000);
      expect(resolveCount).toBe(1);
    } finally {
      globalThis.AbortController = savedAC;
    }
  });

  it("ignores stale resume, seek, and hydrateFromBridge completions after track change", async () => {
    // Stale resume() rejecting with 409 after skipping to B must not hijack back to A.
    const h = makeHarness();
    let rejectResume: (err: unknown) => void = () => {};
    h.media.resume = () =>
      new Promise<void>((_resolve, reject) => {
        rejectResume = reject;
      });
    const a = track("vid_a", "A");
    const b = track("vid_b", "B");
    await h.controller.playNow(a, [a, b], 0);
    await h.controller.pause();
    expect(h.controller.getSnapshot().status).toBe("paused");

    const pResume = h.controller.togglePlayPause();
    await h.controller.next();
    expect(h.controller.getSnapshot().activeEntry?.track.videoId).toBe("vid_b");
    expect(h.controller.getSnapshot().status).toBe("playing");

    rejectResume(codedError("No active stream", "conflict", 409));
    await pResume;
    expect(h.controller.getSnapshot().activeEntry?.track.videoId).toBe("vid_b");
    expect(h.controller.getSnapshot().status).toBe("playing");
    expect(h.controller.getSnapshot().error).toBeNull();

    // Stale seekTo() error after track change must not pollute new track error.
    let rejectSeek: (err: unknown) => void = () => {};
    h.media.seek = () =>
      new Promise<void>((_resolve, reject) => {
        rejectSeek = reject;
      });
    const pSeek = h.controller.seekTo(10_000);
    await h.controller.playNow(a, [a, b], 0);
    rejectSeek(codedError("seek boom", "http", 500));
    await pSeek;
    expect(h.controller.getSnapshot().error).toBeNull();
    expect(h.controller.getSnapshot().status).toBe("playing");

    // Stale hydrateFromBridge() resolving after playNow() must not overwrite live state.
    let resolveStatus: (s: BridgeStatus) => void = () => {};
    const hh = makeHarness();
    hh.media.status = () =>
      new Promise<BridgeStatus>((resolve) => {
        resolveStatus = resolve;
      });
    const pHydrate = hh.controller.hydrateFromBridge();
    await tick();
    await hh.controller.playNow(track("vid_live", "Live"));
    resolveStatus(baseStatus({ playing: false, ended: true, volume: 12, positionMs: 55_000 }));
    await pHydrate;
    expect(hh.controller.getSnapshot().status).toBe("playing");
    expect(hh.controller.getSnapshot().volume).toBe(100);
  });

  it("falls back to offline copy after exhausted 410/403 retries and handles failing offline copy", async () => {
    let offlineReady = false;
    const h = makeHarness({
      deps: {
        retryDelaysMs: [1, 1],
        getOfflineStreamUrl: (videoId) => (offlineReady ? `offline://${videoId}` : null),
      },
    });
    const origPlay = h.media.play.bind(h.media);
    let remoteAttempts = 0;
    h.media.play = async (req, signal) => {
      if (req.streamUrl.startsWith("https://")) {
        remoteAttempts += 1;
        if (remoteAttempts >= 3) offlineReady = true;
        throw codedError("410 expired stream url", "stream_expired", 410);
      }
      return origPlay(req, signal);
    };

    await h.controller.playNow(track("vid_fb", "Fallback"));
    expect(remoteAttempts).toBe(3);
    expect(h.controller.getSnapshot().status).toBe("playing");
    expect(h.controller.getSnapshot().activeSource).toBe("offline");
    expect(h.controller.getSnapshot().error).toBeNull();

    // Failing offline copy surfaces typed error with hasOfflineCopy: true.
    const badOff = makeHarness({
      deps: {
        retryDelaysMs: [1, 1],
        getOfflineStreamUrl: (videoId) => `offline://${videoId}`,
      },
    });
    badOff.behavior.playError = codedError("corrupt file", "http", 500);
    await badOff.controller.playNow(track("vid_corrupt", "Corrupt"));
    expect(badOff.controller.getSnapshot().status).toBe("error");
    expect(badOff.controller.getSnapshot().error?.recovery?.hasOfflineCopy).toBe(true);
  });

  it("guards NaN, Infinity, and negative duration/position inputs across playback flows", async () => {
    const h = makeHarness();
    h.behavior.playStatus = baseStatus({
      durationMs: Number.NaN,
      positionMs: Number.POSITIVE_INFINITY,
      videoId: "vid_nan",
    });
    await h.controller.playNow(track("vid_nan", "NaN"));
    expect(h.progressBus.getSnapshot().durationMs).toBe(180_000);
    expect(h.progressBus.getSnapshot().positionMs).toBe(0);

    const seeksBefore = h.calls.seek.length;
    await h.controller.seekTo(Number.NaN);
    await h.controller.seekTo(Number.POSITIVE_INFINITY);
    await h.controller.seekTo(Number.NEGATIVE_INFINITY);
    expect(h.calls.seek.length).toBe(seeksBefore);

    // Non-finite progressBus duration must not leak NaN into seekTo.
    h.progressBus.publishPoll(Number.NaN, Number.POSITIVE_INFINITY);
    await h.controller.seekTo(12_000);
    expect(h.calls.seek[h.calls.seek.length - 1]).toBe(12_000);
    expect(Number.isFinite(h.progressBus.getSnapshot().durationMs)).toBe(true);
    expect(Number.isFinite(h.progressBus.getSnapshot().positionMs)).toBe(true);

    // Non-finite hydrateFromBridge status values sanitize safely.
    h.behavior.status = baseStatus({
      positionMs: Number.NaN,
      durationMs: Number.POSITIVE_INFINITY,
      playing: true,
    });
    await h.controller.hydrateFromBridge();
    expect(h.progressBus.getSnapshot().positionMs).toBe(0);
    expect(Number.isFinite(h.progressBus.getSnapshot().durationMs)).toBe(true);

    // Non-finite persisted queue position leaves position at 0.
    h.controller.restorePersistedQueue({
      entries: [{ entryId: "e1", track: track("vid_nan", "NaN"), source: "user" }],
      activeEntryId: "e1",
      activeIndex: 0,
      positionMs: Number.NaN,
    });
    expect(h.progressBus.getSnapshot().positionMs).toBe(0);
  });

  it("handoffMode preserves exact position, speed, volume, repeat/shuffle, and queue cursor across video <-> audio", async () => {
    const h = makeHarness();
    const a = track("vid_a", "A");
    const b = track("vid_b", "B");
    const c = track("vid_c", "C");
    await h.controller.playNow(b, [a, b, c], 1);
    await h.controller.setVolume(135);
    h.controller.setRepeat("all");
    h.controller.toggleShuffle();
    h.controller.setPlaybackRate(1.5);
    h.progressBus.publishPoll(94_320, 180_000);

    const before = h.controller.getSnapshot();
    const activeId = before.activeEntryId!;
    const queueGenBefore = before.queueGen;
    expect(h.controller.getMode()).toBe("audio");
    expect(h.controller.getPlaybackRate()).toBe(1.5);

    // Bridge responds with positionMs: 0 immediately after play() during handoff;
    // controller must keep the exact handoff timestamp and never flash 0.
    h.behavior.playStatus = baseStatus({
      videoId: "vid_b",
      positionMs: 0,
      durationMs: 180_000,
      volume: 135,
    });

    const toVideo = await h.controller.handoffMode("video");
    expect(toVideo).toEqual({
      mode: "video",
      positionMs: 94_320,
      playbackRate: 1.5,
      volume: 135,
      muted: false,
      repeat: "all",
      shuffle: true,
      activeEntryId: activeId,
      activeIndex: 1,
      queueGen: queueGenBefore,
      resumed: true,
    });
    expect(h.calls.play[h.calls.play.length - 1]).toMatchObject({
      videoId: "vid_b",
      startMs: 94_320,
      volume: 135,
    });
    expect(h.progressBus.getSnapshot().positionMs).toBe(94_320);
    expect(h.controller.getSnapshot().queueGen).toBe(queueGenBefore);
    expect(h.controller.getSnapshot().activeEntryId).toBe(activeId);

    // Advance and hand back to audio-only while bridge reports a stale smaller position (15ms).
    h.progressBus.publishPoll(112_750, 180_000, Date.now() + 2000);
    h.behavior.playStatus = baseStatus({
      videoId: "vid_b",
      positionMs: 15,
      durationMs: 180_000,
      volume: 135,
    });

    const toAudio = await h.controller.handoffMode("audio");
    expect(toAudio).toMatchObject({
      mode: "audio",
      positionMs: 112_750,
      playbackRate: 1.5,
      volume: 135,
      muted: false,
      repeat: "all",
      shuffle: true,
      activeEntryId: activeId,
      activeIndex: 1,
      queueGen: queueGenBefore,
      resumed: true,
    });
    expect(h.calls.play[h.calls.play.length - 1]).toMatchObject({
      videoId: "vid_b",
      startMs: 112_750,
      volume: 135,
    });
    expect(h.progressBus.getSnapshot().positionMs).toBe(112_750);
    expect(h.controller.getMode()).toBe("audio");
    expect(h.controller.getPlaybackRate()).toBe(1.5);
    expect(h.controller.getSnapshot().queue.map((e) => e.entryId)).toEqual(
      before.queue.map((e) => e.entryId)
    );
  });

  it("handoffMode preserves paused state, clamps playbackRate, and skips redundant restarts", async () => {
    const h = makeHarness();
    await h.controller.playNow(track("vid_p", "P"), [track("vid_p", "P")], 0);
    await h.controller.pause();
    h.progressBus.publishPoll(67_500, 180_000);
    const playsBefore = h.calls.play.length;

    const pausedHandoff = await h.controller.handoffMode("video", { playbackRate: 9 });
    expect(pausedHandoff).toMatchObject({
      mode: "video",
      positionMs: 67_500,
      playbackRate: MAX_PLAYBACK_RATE,
      resumed: false,
    });
    expect(h.controller.getSnapshot().status).toBe("paused");
    expect(h.calls.play.length).toBe(playsBefore);
    expect(h.progressBus.getSnapshot().positionMs).toBe(67_500);

    // Low and non-finite rates sanitize properly.
    h.controller.setPlaybackRate(0.01);
    expect(h.controller.getPlaybackRate()).toBe(MIN_PLAYBACK_RATE);
    h.controller.setPlaybackRate(Number.NaN);
    expect(h.controller.getPlaybackRate()).toBe(DEFAULT_PLAYBACK_RATE);

    // Same mode with no explicit positionMs does not restart playback.
    const sameMode = await h.controller.handoffMode("video", { playbackRate: 1.25 });
    expect(sameMode.playbackRate).toBe(1.25);
    expect(h.calls.play.length).toBe(playsBefore);
  });

  it("recovers from transient bridge disconnects during A/V handoff and 409 resume without resetting position", async () => {
    const h = makeHarness({ deps: { retryDelaysMs: [1, 1] } });
    const a = track("vid_a", "A");
    const b = track("vid_b", "B");
    await h.controller.playNow(a, [a, b], 0);
    h.progressBus.publishPoll(81_000, 180_000);

    // Transient ECONNRESET on first handoff attempt recovers automatically at exact position.
    let attempts = 0;
    const origPlay = h.media.play.bind(h.media);
    h.media.play = async (req, signal) => {
      attempts += 1;
      if (attempts === 1) {
        throw codedError("socket hang up", "econnreset");
      }
      return origPlay(req, signal);
    };

    const res = await h.controller.handoffMode("video");
    expect(attempts).toBe(2);
    expect(res.resumed).toBe(true);
    expect(res.positionMs).toBe(81_000);
    expect(h.controller.getSnapshot().status).toBe("playing");
    expect(h.controller.getSnapshot().error).toBeNull();
    expect(h.calls.play[h.calls.play.length - 1]?.startMs).toBe(81_000);

    // If all retries fail during handoff, positionMs stays locked so retryActive() resumes at exact timestamp.
    h.media.play = async () => {
      throw codedError("bridge disconnected", "bridge_unavailable");
    };
    const failed = await h.controller.handoffMode("audio", { positionMs: 125_000 });
    expect(failed.resumed).toBe(false);
    expect(failed.positionMs).toBe(125_000);
    expect(h.controller.getSnapshot().status).toBe("error");
    expect(h.progressBus.getSnapshot().positionMs).toBe(125_000);

    h.media.play = origPlay;
    await h.controller.retryActive();
    expect(h.controller.getSnapshot().status).toBe("playing");
    expect(h.calls.play[h.calls.play.length - 1]?.startMs).toBe(125_000);

    // Mid-track resume() hitting 409 Conflict preserves current position instead of resetting to 0.
    h.progressBus.publishPoll(54_321, 180_000, Date.now() + 2000);
    await h.controller.pause();
    h.behavior.resumeError = codedError("No active stream", "conflict", 409);
    await h.controller.togglePlayPause();
    expect(h.controller.getSnapshot().status).toBe("playing");
    expect(h.calls.play[h.calls.play.length - 1]?.startMs).toBe(54_321);
  });

  it("checks bridge health on transient disconnect, retries once, and surfaces sanitized real errors", async () => {
    const h = makeHarness({ deps: { retryDelaysMs: [1, 1] } });
    const origPlay = h.media.play.bind(h.media);
    let playAttempts = 0;
    h.media.play = async (req, signal) => {
      playAttempts += 1;
      if (playAttempts === 1) {
        throw new Error("ECONNREFUSED 127.0.0.1:18923");
      }
      return origPlay(req, signal);
    };

    await h.controller.playNow(track("vid_retry", "Retry"));
    expect(playAttempts).toBe(2);
    expect(h.calls.health).toBeGreaterThanOrEqual(1);
    expect(h.controller.getSnapshot().status).toBe("playing");
    expect(h.controller.getSnapshot().error).toBeNull();

    // Non-generic 502 error surfaces sanitized real reason without leaking tokens/URLs.
    h.media.play = async () => {
      throw codedError(
        "yt-dlp failed: invalid Netscape format cookies file cookie=supersecret https://music.youtube.com/secret",
        "http",
        502
      );
    };
    await h.controller.playNow(track("vid_err", "Err"));
    const err = h.controller.getSnapshot().error;
    expect(err?.kind).toBe("stream_failed");
    expect(err?.message).toContain("invalid Netscape format cookies file");
    expect(err?.message).not.toContain("supersecret");
    expect(err?.message).not.toContain("music.youtube.com/secret");

    // Exhausted bridge_unavailable surfaces real underlying detail.
    h.media.play = async () => {
      throw codedError("connect ECONNREFUSED 127.0.0.1:18923", "network");
    };
    await h.controller.playNow(track("vid_down", "Down"));
    const downErr = h.controller.getSnapshot().error;
    expect(downErr?.kind).toBe("bridge_unavailable");
    expect(downErr?.message).toContain("ECONNREFUSED 127.0.0.1:18923");
  });
});

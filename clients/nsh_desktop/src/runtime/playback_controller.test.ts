import { describe, expect, it } from "bun:test";
import type { YtMusicStreamInfo, YtMusicTrack } from "../ytmusic_live";
import type { MediaBackendPort } from "./backend_port";
import { PlaybackController } from "./playback_controller";
import { ProgressBus } from "./progress_bus";

function makeTrack(videoId: string, title = videoId, durationMs = 180_000): YtMusicTrack {
  return {
    videoId,
    title,
    artist: `Artist ${videoId}`,
    album: `Album ${videoId}`,
    durationText: "3:00",
    durationMs,
    thumbnailUrl: "",
  };
}

function makeStream(videoId: string, durationMs = 180_000): YtMusicStreamInfo {
  return {
    ok: true,
    videoId,
    title: videoId,
    artist: `Artist ${videoId}`,
    thumbnailUrl: "",
    durationMs,
    audioUrl: `https://example.invalid/audio/${videoId}`,
    mimeType: "audio/mp4",
    bitrate: 128000,
  };
}

interface MockHarness {
  backend: MediaBackendPort;
  calls: {
    play: Array<{ url: string; startMs?: number }>;
    pause: number;
    resume: number;
    stop: number;
    seek: number[];
    fetchStreamInfo: string[];
    toggleLike: string[];
  };
  setStreamHandler(fn: (videoId: string) => Promise<YtMusicStreamInfo>): void;
  setLikeHandler(fn: (videoId: string) => Promise<{ ok: boolean; liked: boolean }>): void;
}

function createMockHarness(): MockHarness {
  const calls = {
    play: [] as Array<{ url: string; startMs?: number }>,
    pause: 0,
    resume: 0,
    stop: 0,
    seek: [] as number[],
    fetchStreamInfo: [] as string[],
    toggleLike: [] as string[],
  };

  let streamHandler = async (videoId: string) => makeStream(videoId);
  let likeHandler = async (_videoId: string) => ({ ok: true, liked: true });

  const backend: MediaBackendPort = {
    kind: "http_bridge",
    playback: {
      async checkHealth() {
        return { ok: true, backend: "mpv" };
      },
      async play(req) {
        calls.play.push({ url: req.url, startMs: req.startMs });
        return { ok: true, backend: "mpv" };
      },
      async pause() {
        calls.pause += 1;
        return { ok: true };
      },
      async resume() {
        calls.resume += 1;
        return { ok: true };
      },
      async stop() {
        calls.stop += 1;
      },
      async setVolume() {
        return { ok: true };
      },
      async seek(positionMs) {
        calls.seek.push(positionMs);
        return { ok: true };
      },
      async getStatus() {
        return null;
      },
    },
    catalog: {
      async search() {
        return [];
      },
      async fetchExplore() {
        return [];
      },
      async fetchStreamInfo(videoId) {
        calls.fetchStreamInfo.push(videoId);
        return streamHandler(videoId);
      },
      async fetchUpNext() {
        return [];
      },
      async fetchLyrics() {
        return null;
      },
      async fetchCollection() {
        return null;
      },
    },
    store: {
      async fetchLikes() {
        return [];
      },
      async toggleLike(track) {
        calls.toggleLike.push(track.videoId);
        return likeHandler(track.videoId);
      },
      async fetchPlaylists() {
        return [];
      },
      async fetchPlaylistDetail() {
        return null;
      },
      async createPlaylist() {
        return null;
      },
      async deletePlaylist() {
        return false;
      },
      async addTrackToPlaylist() {
        return false;
      },
      async removeTrackFromPlaylist() {
        return false;
      },
      async fetchHistory() {
        return [];
      },
      async recordHistoryPlay() {},
      async fetchQueue() {
        return null;
      },
      async saveQueue() {},
      async fetchSettings() {
        return null;
      },
      async saveSetting() {
        return false;
      },
    },
    auth: {
      async fetchStatus() {
        return null;
      },
      async importCookies() {
        return { ok: true };
      },
      async refresh() {
        return { ok: true };
      },
      async switchChannel() {
        return { ok: true };
      },
      async signOut() {
        return { ok: true };
      },
    },
  };

  return {
    backend,
    calls,
    setStreamHandler(fn) {
      streamHandler = fn;
    },
    setLikeHandler(fn) {
      likeHandler = fn;
    },
  };
}

describe("PlaybackController", () => {
  it("tracks duplicate queue occurrences (A -> B -> A -> C) accurately across selection, reorder, remove, undo, and Next", async () => {
    const harness = createMockHarness();
    const ctrl = new PlaybackController(harness.backend);

    const A = makeTrack("AAAAAAAAAAA", "Song A");
    const B = makeTrack("BBBBBBBBBBB", "Song B");
    const C = makeTrack("CCCCCCCCCCC", "Song C");

    const snap = await ctrl.playQueue([A, B, A, C], 2, { autoplay: false });
    expect(snap.queue.length).toBe(4);
    const [eA1, eB, eA2, eC] = snap.queue;
    expect(eA1.entryId).not.toBe(eA2.entryId);
    expect(snap.activeEntryId).toBe(eA2.entryId);
    expect(snap.activeIndex).toBe(2);

    // Move B from index 1 to index 0 -> queue is B -> A1 -> A2 -> C, A2 stays active at index 2.
    expect(ctrl.moveQueueItem(eB.entryId, 0)).toBe(true);
    expect(ctrl.getSnapshot().activeEntryId).toBe(eA2.entryId);
    expect(ctrl.getSnapshot().activeIndex).toBe(2);

    // Remove first A (not active) -> queue is B -> A2 -> C, A2 stays active at index 1.
    const undoToken = ctrl.removeQueueItem(eA1.entryId);
    expect(undoToken).not.toBeNull();
    expect(ctrl.getSnapshot().activeEntryId).toBe(eA2.entryId);
    expect(ctrl.getSnapshot().activeIndex).toBe(1);

    // Next() from second A advances to C (not B or A1).
    expect(await ctrl.next({ autoplay: false })).toBe(true);
    expect(ctrl.getSnapshot().activeEntryId).toBe(eC.entryId);
    expect(ctrl.getSnapshot().activeTrack?.videoId).toBe(C.videoId);

    // Undo restores the exact removed occurrence.
    expect(ctrl.undoRemove(undoToken!)).toBe(true);
    expect(ctrl.getSnapshot().queue.some((e) => e.entryId === eA1.entryId)).toBe(true);
    expect(ctrl.getSnapshot().activeEntryId).toBe(eC.entryId);

    ctrl.dispose();
  });

  it("rejects stale committedQueueRev snapshots and resets pending expectations on bridgeEpochId restart", async () => {
    const harness = createMockHarness();
    const ctrl = new PlaybackController(harness.backend);

    const A = makeTrack("AAAAAAAAAAA", "A");
    const B = makeTrack("BBBBBBBBBBB", "B");

    await ctrl.playQueue([A], 0, { autoplay: false });
    ctrl.appendToQueue(B);
    const pendingBefore = ctrl.getPendingMutationIds();
    expect(pendingBefore.length).toBe(2);

    const first = ctrl.applyBridgeSnapshot({
      bridgeEpochId: "epoch-1",
      committedQueueRev: 5,
      ackedMutationIds: [pendingBefore[0]],
      items: [
        { entryId: "srv_1", track: A },
        { entryId: "srv_2", track: B },
      ],
      activeEntryId: "srv_1",
      positionMs: 12_000,
      playing: false,
    });
    expect(first.applied).toBe(true);
    expect(first.bridgeRestarted).toBe(false);
    expect(ctrl.getPendingMutationIds()).toEqual([pendingBefore[1]]);
    expect(ctrl.getSnapshot().committedQueueRev).toBe(5);

    // Stale snapshot in same epoch is ignored.
    const stale = ctrl.applyBridgeSnapshot({
      bridgeEpochId: "epoch-1",
      committedQueueRev: 4,
      items: [{ entryId: "old_1", track: A }],
      activeEntryId: "old_1",
    });
    expect(stale.applied).toBe(false);
    expect(stale.reason).toBe("stale_rev");
    expect(ctrl.getSnapshot().activeEntryId).toBe("srv_1");
    expect(ctrl.getSnapshot().committedQueueRev).toBe(5);

    // Bridge restart with new epoch clears stale pending expectations and adopts new rev.
    const restarted = ctrl.applyBridgeSnapshot({
      bridgeEpochId: "epoch-2",
      committedQueueRev: 1,
      items: [{ entryId: "new_1", track: B }],
      activeEntryId: "new_1",
      positionMs: 0,
      playing: false,
    });
    expect(restarted.applied).toBe(true);
    expect(restarted.bridgeRestarted).toBe(true);
    expect(restarted.reason).toBe("bridge_restart");
    expect(ctrl.getPendingMutationIds().length).toBe(0);
    expect(ctrl.getSnapshot().bridgeEpochId).toBe("epoch-2");
    expect(ctrl.getSnapshot().committedQueueRev).toBe(1);
    expect(ctrl.getSnapshot().activeEntryId).toBe("new_1");

    ctrl.dispose();
  });

  it("cancels stale in-flight prefetch when queue changes", async () => {
    const harness = createMockHarness();
    let resolvePrefetch!: (info: YtMusicStreamInfo) => void;
    harness.setStreamHandler(
      (videoId) =>
        new Promise((resolve) => {
          if (videoId === "BBBBBBBBBBB") {
            resolvePrefetch = resolve;
          } else {
            resolve(makeStream(videoId));
          }
        })
    );

    const ctrl = new PlaybackController(harness.backend);
    const A = makeTrack("AAAAAAAAAAA", "A");
    const B = makeTrack("BBBBBBBBBBB", "B");
    const C = makeTrack("CCCCCCCCCCC", "C");

    await ctrl.playQueue([A, B], 0, { autoplay: false });

    const prefetchPromise = ctrl.prefetchNext();
    const signal = ctrl.getActivePrefetchSignal();
    expect(signal).not.toBeNull();
    expect(signal?.aborted).toBe(false);

    // Mutating queue cancels the in-flight prefetch.
    ctrl.enqueueNext(C);
    expect(signal?.aborted).toBe(true);
    expect(ctrl.getActivePrefetchSignal()).toBeNull();

    // Resolving the aborted request returns null (ignored).
    resolvePrefetch(makeStream("BBBBBBBBBBB"));
    expect(await prefetchPromise).toBeNull();

    ctrl.dispose();
  });

  it("applies optimistic likes and rolls back cleanly on failure or rejection", async () => {
    const harness = createMockHarness();
    const ctrl = new PlaybackController(harness.backend, {
      initialLikedVideoIds: ["LIKED000001"],
    });

    const newTrack = makeTrack("NEWTRACK001", "New Track");
    const likedTrack = makeTrack("LIKED000001", "Liked Track");

    // Server returns { ok: false } -> rolls back to false.
    harness.setLikeHandler(async () => {
      // Optimistically updated before the promise settles.
      expect(ctrl.isLiked(newTrack.videoId)).toBe(true);
      return { ok: false, liked: false };
    });
    const res1 = await ctrl.toggleLike(newTrack);
    expect(res1.ok).toBe(false);
    expect(res1.liked).toBe(false);
    expect(ctrl.isLiked(newTrack.videoId)).toBe(false);
    expect(ctrl.getSnapshot().lastError).not.toBeNull();

    // Server rejects -> rolls back previously liked track to true.
    harness.setLikeHandler(async () => {
      expect(ctrl.isLiked(likedTrack.videoId)).toBe(false);
      throw new Error("Network down");
    });
    const res2 = await ctrl.toggleLike(likedTrack);
    expect(res2.ok).toBe(false);
    expect(res2.liked).toBe(true);
    expect(ctrl.isLiked(likedTrack.videoId)).toBe(true);
    expect(ctrl.getSnapshot().lastError).toBe("Network down");

    ctrl.dispose();
  });

  it("conditionally resumes ANON_STREAM_GATE only for the matching playAttemptId without hijacking user actions", async () => {
    const harness = createMockHarness();
    const bus = new ProgressBus();
    const ctrl = new PlaybackController(harness.backend, { progressBus: bus });

    const A = makeTrack("AAAAAAAAAAA", "A");
    const B = makeTrack("BBBBBBBBBBB", "B");

    // 1. Happy path: same attemptId resumes from saved positionMs.
    await ctrl.playQueue([A, B], 0, { autoplay: true });
    const attempt1 = ctrl.getSnapshot().playAttemptId;

    // Stale attemptId is ignored.
    expect(ctrl.reportAnonStreamGate(attempt1 - 1, 10_000)).toBe(false);
    expect(ctrl.getSnapshot().blockedGate).toBeNull();

    // Matching attemptId pauses and records gate.
    expect(ctrl.reportAnonStreamGate(attempt1, 27_500)).toBe(true);
    expect(ctrl.getSnapshot().playing).toBe(false);
    expect(ctrl.getSnapshot().blockedGate).toEqual({
      attemptId: attempt1,
      videoId: A.videoId,
      positionMs: 27_500,
      dismissed: false,
    });

    expect(await ctrl.onAuthSignedIn()).toBe(true);
    expect(harness.calls.seek[harness.calls.seek.length - 1]).toBe(27_500);
    expect(ctrl.getSnapshot().playing).toBe(true);
    expect(ctrl.getSnapshot().blockedGate).toBeNull();

    // 2. Dismissed gate does NOT resume on sign-in.
    ctrl.reportAnonStreamGate(attempt1, 30_000);
    ctrl.dismissAnonGate();
    expect(ctrl.getSnapshot().blockedGate?.dismissed).toBe(true);
    const resumeBeforeDismiss = harness.calls.resume;
    expect(await ctrl.onAuthSignedIn()).toBe(false);
    expect(harness.calls.resume).toBe(resumeBeforeDismiss);
    expect(ctrl.getSnapshot().playing).toBe(false);

    // 3. Explicit user pause clears gate and prevents auto-resume.
    ctrl.reportAnonStreamGate(attempt1, 31_000);
    await ctrl.pause();
    expect(ctrl.getSnapshot().blockedGate).toBeNull();
    const resumeBeforePause = harness.calls.resume;
    expect(await ctrl.onAuthSignedIn()).toBe(false);
    expect(harness.calls.resume).toBe(resumeBeforePause);

    // 4. Skipping to next track invalidates previous gate.
    ctrl.reportAnonStreamGate(attempt1, 32_000);
    await ctrl.next({ autoplay: false });
    expect(ctrl.getSnapshot().blockedGate).toBeNull();
    expect(ctrl.getSnapshot().playAttemptId).toBeGreaterThan(attempt1);
    const resumeBeforeSkip = harness.calls.resume;
    expect(await ctrl.onAuthSignedIn()).toBe(false);
    expect(harness.calls.resume).toBe(resumeBeforeSkip);

    // 5. Starting a new queue invalidates previous gate.
    const attempt2 = ctrl.getSnapshot().playAttemptId;
    ctrl.reportAnonStreamGate(attempt2, 12_000);
    await ctrl.playQueue([B], 0, { autoplay: false });
    expect(ctrl.getSnapshot().blockedGate).toBeNull();
    expect(await ctrl.onAuthSignedIn()).toBe(false);

    ctrl.dispose();
    bus.dispose();
  });
});

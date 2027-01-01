import { describe, expect, it } from "bun:test";
import type {
  BridgeStatus,
  MediaServiceClient,
  PlaybackController,
  ProgressBus,
  SessionPrefs,
  StoredQueueSnapshot,
} from "../model/v1_contracts";
import { getInnerTubeTransport, setInnerTubeTransport } from "../ytmusic_live";
import { createDesktopRuntime } from "./desktop_runtime";
import { createNavStore } from "./nav_store";
import { createProgressBus } from "./progress_bus";

describe("desktop_runtime", () => {
  it("hydrates persisted queue, bridge status, then saved volume through real controllers", async () => {
    const volumeCalls: number[] = [];
    const status: BridgeStatus = {
      bridgeEpochId: "epoch-1",
      committedQueueRev: 2,
      playing: false,
      paused: false,
      buffering: false,
      ended: false,
      positionMs: 2500,
      durationMs: 0,
      volume: 90,
      videoId: null,
    };
    const media: MediaServiceClient = {
      hasToken: true,
      async health() {
        return { ok: true as const, backend: "mpv" as const, bridgeEpochId: "epoch-1" };
      },
      async status() {
        return status;
      },
      async play() {
        return status;
      },
      async pause() {},
      async resume() {},
      async stop() {},
      async seek() {},
      async setVolume(v) {
        volumeCalls.push(v);
      },
      async prefetch() {},
      async request<T>(path: string, init?: RequestInit): Promise<T> {
        const method = init?.method ?? "GET";
        if (path === "/store/settings" && method === "GET") {
          return {
            ok: true,
            settings: { theme: "paper_light", reduceMotion: false, boostEnabled: false, volume: 120 },
          } as T;
        }
        if (path === "/store/queue" && method === "GET") {
          return {
            ok: true,
            queue: {
              items: [{ entryId: "q1", videoId: "vid1", title: "One", artist: "A", durationMs: 60000 }],
              activeEntryId: "q1",
              activeIndex: 0,
              positionMs: 4000,
            },
          } as T;
        }
        return { ok: true } as T;
      },
    };

    const runtime = createDesktopRuntime({ media });
    expect(runtime.media).toBe(media);
    expect(runtime.playback).toBeDefined();
    expect(runtime.nav).toBeDefined();
    expect(runtime.prefs).toBeDefined();

    await runtime.hydrate();
    const snap = runtime.playback.getSnapshot();
    expect(snap.queue.map((entry) => entry.entryId)).toEqual(["q1"]);
    expect(snap.activeEntryId).toBe("q1");
    expect(snap.bridgeEpochId).toBe("epoch-1");
    expect(snap.committedQueueRev).toBe(2);
    expect(snap.volume).toBe(120);
    expect(runtime.prefs.getSettings().theme).toBe("paper_light");
    expect(volumeCalls).toEqual([120]);
    runtime.dispose();
  });

  it("hydrates in order and disposes every composable part", async () => {
    const order: string[] = [];
    const queue: StoredQueueSnapshot = {
      entries: [{ entryId: "q1", track: { videoId: "v1", title: "T", artist: "A" }, source: "user" }],
      activeEntryId: "q1",
      activeIndex: 0,
      positionMs: 0,
    };
    const prefs = {
      async hydrate() {
        order.push("prefs.hydrate");
        return {
          settings: { theme: "system" as const, reduceMotion: false, boostEnabled: false, volume: 77 },
          queue,
        };
      },
      getSettings() {
        return { theme: "system" as const, reduceMotion: false, boostEnabled: false, volume: 77 };
      },
      async saveSettings() {},
      async persistQueue() {},
      async flush() {},
      dispose() {
        order.push("prefs.dispose");
      },
    } as unknown as SessionPrefs;
    const playback = {
      async hydrateFromBridge() {
        order.push("bridge");
      },
      restorePersistedQueue() {
        order.push("restore");
      },
      async setVolume(v: number) {
        order.push("volume:" + v);
      },
      dispose() {
        order.push("playback.dispose");
      },
    } as unknown as PlaybackController;
    const realBus = createProgressBus();
    const progressBus = {
      getSnapshot: () => realBus.getSnapshot(),
      subscribe: (listener: Parameters<ProgressBus["subscribe"]>[0]) => realBus.subscribe(listener),
      publishPoll: (pos?: number, dur?: number, now?: number) => realBus.publishPoll(pos, dur, now),
      beginScrub: (pos: number) => realBus.beginScrub(pos),
      updateScrub: (pos: number) => realBus.updateScrub(pos),
      commitScrub: (pos: number, now?: number) => realBus.commitScrub(pos, now),
      reset: (dur?: number) => {
        order.push("bus.reset");
        realBus.reset(dur);
      },
      dispose: () => {
        order.push("bus.dispose");
        realBus.dispose();
      },
    } as unknown as ProgressBus;
    const nav = {
      ...createNavStore(),
      dispose: () => {
        order.push("nav.dispose");
      },
    };

    const runtime = createDesktopRuntime({
      media: { hasToken: false } as unknown as MediaServiceClient,
      prefs,
      playback,
      progressBus,
      nav,
    });
    await runtime.hydrate();
    expect(order).toEqual(["prefs.hydrate", "restore", "bridge", "volume:77"]);

    runtime.dispose();
    expect(order.slice(4)).toEqual([
      "playback.dispose",
      "prefs.dispose",
      "bus.reset",
      "bus.dispose",
      "nav.dispose",
    ]);

    const failingPrefs = {
      async hydrate() {
        throw new Error("store down");
      },
      getSettings() {
        return { theme: "system" as const, reduceMotion: false, boostEnabled: false, volume: 100 };
      },
      dispose() {},
    } as unknown as SessionPrefs;
    const failingPlayback = {
      async hydrateFromBridge() {
        throw new Error("bridge down");
      },
      restorePersistedQueue() {},
      async setVolume() {
        throw new Error("bridge down");
      },
      dispose() {},
    } as unknown as PlaybackController;
    const failingRuntime = createDesktopRuntime({
      media: { hasToken: false } as unknown as MediaServiceClient,
      prefs: failingPrefs,
      playback: failingPlayback,
    });
    await expect(failingRuntime.hydrate()).resolves.toBeUndefined();
    failingRuntime.dispose();
  });

  it("isolates library state across account switches and sign-out", async () => {
    const headers: Array<string | null> = [];
    let currentChannel = "ch-1";
    const statusFor = (ch: string) => ({
      mode: "authenticated" as const,
      health: "ok" as const,
      activeChannel: { id: ch, name: `Channel ${ch}` },
      channels: [
        { id: "ch-1", name: "Channel ch-1" },
        { id: "ch-2", name: "Channel ch-2" },
      ],
    });
    const media = {
      hasToken: true,
      isOffline: () => false,
      setAccountHeader(id: string | null) {
        headers.push(id);
      },
    } as unknown as MediaServiceClient;

    const auth = {
      getStatus: async () => statusFor(currentChannel),
      switchChannel: async (id: string) => {
        currentChannel = id;
        return statusFor(id);
      },
      signOut: async () => ({
        mode: "anonymous" as const,
        health: "ok" as const,
        activeChannel: null,
        channels: [],
      }),
    };

    const storeData: Record<string, { likes: Array<{ videoId: string; title: string; artist: string }> }> = {
      "ch-1": { likes: [{ videoId: "v1", title: "One", artist: "A" }] },
      "ch-2": { likes: [{ videoId: "v2", title: "Two", artist: "B" }] },
    };
    const store = {
      getLikes: async () => storeData[currentChannel]?.likes ?? [],
      getPlaylists: async () => [],
      getHistory: async () => [],
      getDownloads: async () => [],
      like: async () => {},
      unlike: async () => {},
      createPlaylist: async (name: string) => ({ id: "p1", name, tracks: [], updatedAtMs: 1 }),
      deletePlaylist: async () => {},
      addToPlaylist: async () => {},
      recordHistory: async () => {},
    };

    const runtime = createDesktopRuntime({
      media,
      auth: auth as never,
      store: store as never,
    });

    const s1 = await runtime.syncAuthState();
    expect(s1.activeAccountId).toBe("ch-1");
    await runtime.library.refresh();
    expect(runtime.library.getSnapshot().likes.map((t) => t.videoId)).toEqual(["v1"]);

    const s2 = await runtime.switchAccount("ch-2");
    expect(s2.activeAccountId).toBe("ch-2");
    expect(runtime.library.getSnapshot().likes.map((t) => t.videoId)).toEqual(["v2"]);

    const signedOut = await runtime.signOutAndIsolate();
    expect(signedOut.mode).toBe("anonymous");
    expect(signedOut.activeAccountId).toBe("guest");
    expect(headers).toEqual(["ch-1", "ch-2", null]);

    runtime.dispose();
  });

  it("supports optimistic library CRUD with rollback on server error and offline tolerance", async () => {
    let failNext = false;
    let offline = false;
    const media = {
      hasToken: true,
      isOffline: () => offline,
    } as unknown as MediaServiceClient;

    const store = {
      getLikes: async () => [],
      getPlaylists: async () => [],
      getHistory: async () => [],
      getDownloads: async () => [],
      like: async () => {
        if (failNext) throw new Error("server rejected");
      },
      unlike: async () => {
        if (failNext) throw new Error("server rejected");
      },
      createPlaylist: async (name: string) => {
        if (offline) throw new Error("network unavailable");
        return { id: "pl-1", name, tracks: [], updatedAtMs: 100 };
      },
      renamePlaylist: async (id: string, name: string) => {
        if (failNext) throw new Error("rename failed");
        return { id, name, tracks: [], updatedAtMs: 200 };
      },
      deletePlaylist: async () => {},
      addToPlaylist: async () => {},
      removeFromPlaylist: async () => {},
      clearHistory: async () => {},
      recordHistory: async () => {},
      saveDownload: async () => {},
      removeDownload: async () => {},
    };

    const runtime = createDesktopRuntime({ media, store: store as never });
    const track = { videoId: "t1", title: "Track", artist: "Artist" };

    // Optimistic like + rollback on non-offline error
    failNext = true;
    const likeRes = await runtime.library.toggleLike(track);
    expect(likeRes).toBe(false);
    expect(runtime.library.getSnapshot().likes).toEqual([]);
    expect(runtime.library.getSnapshot().lastError).toBeTruthy();

    runtime.clearRuntimeError();
    expect(runtime.library.getSnapshot().lastError).toBeNull();

    // Successful CRUD + download queue
    failNext = false;
    expect(await runtime.library.toggleLike(track)).toBe(true);
    expect(runtime.library.getSnapshot().likes.map((t) => t.videoId)).toEqual(["t1"]);

    const pl = await runtime.library.createPlaylist("Focus");
    expect(pl?.name).toBe("Focus");
    const renamed = await runtime.library.renamePlaylist(pl!.id, "Deep Focus");
    expect(renamed?.name).toBe("Deep Focus");

    expect(await runtime.library.addToPlaylist(pl!.id, track)).toBe(true);
    expect(await runtime.library.removeFromPlaylist(pl!.id, "t1")).toBe(true);
    expect(await runtime.library.queueDownload(track)).toBe(true);
    expect(runtime.library.getSnapshot().downloads).toHaveLength(1);
    expect(await runtime.library.removeDownload("t1")).toBe(true);
    expect(runtime.library.getSnapshot().downloads).toEqual([]);

    // Offline createPlaylist returns local fallback
    offline = true;
    const localPl = await runtime.library.createPlaylist("Offline Mix");
    expect(localPl?.id.startsWith("local-")).toBe(true);
    expect(runtime.library.getSnapshot().offline).toBe(true);

    runtime.dispose();
  });

  it("routes InnerTube through /auth/innertube only while authenticated and healthy", async () => {
    setInnerTubeTransport(null);
    const requests: Array<{ path: string; init?: RequestInit }> = [];
    const authStatus = {
      mode: "authenticated" as const,
      health: "ok" as const,
      activeChannel: { id: "ch-1", name: "Channel 1" },
      channels: [{ id: "ch-1", name: "Channel 1" }],
    };
    const media = {
      hasToken: true,
      isOffline: () => false,
      async request<T>(path: string, init?: RequestInit): Promise<T> {
        requests.push({ path, init });
        if (path === "/auth/innertube") {
          return { ok: true, data: { responseContext: { visitorData: "v" } } } as T;
        }
        return { ok: true } as T;
      },
    } as unknown as MediaServiceClient;
    const auth = {
      getStatus: async () => authStatus,
      signOut: async () => ({ mode: "anonymous" as const, health: "ok" as const, activeChannel: null, channels: [] }),
    };
    const store = {
      getLikes: async () => [],
      getPlaylists: async () => [],
      getHistory: async () => [],
      getDownloads: async () => [],
    };

    const runtime = createDesktopRuntime({ media, auth: auth as never, store: store as never });
    try {
      // Anonymous (pre-sync) never installs a transport.
      expect(getInnerTubeTransport()).toBeNull();

      await runtime.syncAuthState();
      const transport = getInnerTubeTransport();
      expect(transport).not.toBeNull();

      const data = await transport!("browse", { browseId: "FEmusic_home" });
      expect(data).toEqual({ responseContext: { visitorData: "v" } });

      const innertubeCalls = requests.filter((req) => req.path === "/auth/innertube");
      expect(innertubeCalls).toHaveLength(1);
      const init = innertubeCalls[0]!.init!;
      expect(init.method).toBe("POST");
      expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
      expect(JSON.parse(String(init.body))).toEqual({
        endpoint: "browse",
        body: { browseId: "FEmusic_home" },
      });

      // Signing out uninstalls the transport and never calls /auth/innertube again.
      const signedOut = await runtime.signOutAndIsolate();
      expect(signedOut.mode).toBe("anonymous");
      expect(getInnerTubeTransport()).toBeNull();
      const countAfterSignOut = requests.filter((req) => req.path === "/auth/innertube").length;
      expect(countAfterSignOut).toBe(1);

      // Anonymous runtime: transport stays null and /auth/innertube is never called.
      const anonMedia = media;
      const anonRuntime = createDesktopRuntime({ media: anonMedia, store: store as never });
      await anonRuntime.syncAuthState();
      expect(getInnerTubeTransport()).toBeNull();
      await anonRuntime.library.refresh();
      expect(requests.filter((req) => req.path === "/auth/innertube")).toHaveLength(1);
      anonRuntime.dispose();
    } finally {
      runtime.dispose();
      setInnerTubeTransport(null);
    }
    expect(getInnerTubeTransport()).toBeNull();
  });

  it("surfaces typed InnerTube proxy failures and avoids leaking raw errors", async () => {
    setInnerTubeTransport(null);
    let reply: unknown = { ok: true, data: { ok: true } };
    const authStatus = {
      mode: "authenticated" as const,
      health: "ok" as const,
      activeChannel: { id: "ch-1", name: "Channel 1" },
      channels: [{ id: "ch-1", name: "Channel 1" }],
    };
    const media = {
      hasToken: true,
      isOffline: () => false,
      async request<T>(_path: string, _init?: RequestInit): Promise<T> {
        return reply as T;
      },
    } as unknown as MediaServiceClient;
    const auth = { getStatus: async () => authStatus };
    const store = {
      getLikes: async () => [],
      getPlaylists: async () => [],
      getHistory: async () => [],
      getDownloads: async () => [],
    };
    const runtime = createDesktopRuntime({ media, auth: auth as never, store: store as never });
    try {
      await runtime.syncAuthState();
      const transport = getInnerTubeTransport();
      expect(transport).not.toBeNull();

      await expect(transport!("browse", {})).resolves.toEqual({ ok: true });

      reply = { ok: false, code: "expired" };
      await expect(transport!("browse", {})).rejects.toThrow("InnerTube auth expired (401)");

      reply = { ok: false, code: "unauthenticated" };
      await expect(transport!("browse", {})).rejects.toThrow("InnerTube auth expired (401)");

      reply = { ok: false, error: "proxy exploded" };
      await expect(transport!("browse", {})).rejects.toThrow("proxy exploded");

      reply = { ok: true, data: "not-an-object" };
      await expect(transport!("browse", {})).rejects.toThrow("InnerTube proxy returned non-object data");

      reply = null;
      await expect(transport!("browse", {})).rejects.toThrow();
    } finally {
      runtime.dispose();
      setInnerTubeTransport(null);
    }
  });

  it("persists renamePlaylist, removeFromPlaylist, and clearHistory with rollback on error", async () => {
    setInnerTubeTransport(null);
    let failRename = false;
    let failRemove = false;
    let failClear = false;
    const calls: string[] = [];
    const track = { videoId: "t1", title: "Track", artist: "Artist" };
    const media = {
      hasToken: true,
      isOffline: () => false,
    } as unknown as MediaServiceClient;

    const store = {
      getLikes: async () => [],
      getPlaylists: async () => [
        { id: "pl-1", name: "Focus", tracks: [track], updatedAtMs: 100 },
      ],
      getHistory: async () => [track],
      getDownloads: async () => [],
      renamePlaylist: async (id: string, name: string) => {
        calls.push(`rename:${id}:${name}`);
        if (failRename) throw new Error("server said no");
        return { id, name, tracks: [track], updatedAtMs: 200 };
      },
      removeFromPlaylist: async (id: string, videoId: string) => {
        calls.push(`remove:${id}:${videoId}`);
        if (failRemove) throw new Error("server said no");
      },
      clearHistory: async () => {
        calls.push("clearHistory");
        if (failClear) throw new Error("server said no");
      },
      addToPlaylist: async (id: string, t: { videoId: string }) => {
        calls.push(`add:${id}:${t.videoId}`);
      },
      recordHistory: async (t: { videoId: string }) => {
        calls.push(`history:${t.videoId}`);
      },
      like: async () => {},
      unlike: async () => {},
      deletePlaylist: async () => {},
      saveDownload: async () => {},
      removeDownload: async () => {},
    };

    const runtime = createDesktopRuntime({ media, store: store as never });
    try {
      await runtime.library.refresh();
      expect(runtime.library.getSnapshot().playlists[0]?.name).toBe("Focus");
      expect(runtime.library.getSnapshot().history.map((t) => t.videoId)).toEqual(["t1"]);

      // renamePlaylist persists and updates
      const renamed = await runtime.library.renamePlaylist("pl-1", "Deep Focus");
      expect(renamed?.name).toBe("Deep Focus");
      expect(runtime.library.getSnapshot().playlists[0]?.name).toBe("Deep Focus");
      expect(calls).toContain("rename:pl-1:Deep Focus");

      // renamePlaylist rolls back on server error
      failRename = true;
      expect(await runtime.library.renamePlaylist("pl-1", "Broken")).toBeNull();
      expect(runtime.library.getSnapshot().playlists[0]?.name).toBe("Deep Focus");
      expect(runtime.library.getSnapshot().lastError).toBeTruthy();
      runtime.clearRuntimeError();
      failRename = false;

      // removeFromPlaylist persists then rolls back
      expect(await runtime.library.removeFromPlaylist("pl-1", "t1")).toBe(true);
      expect(runtime.library.getSnapshot().playlists[0]?.tracks).toEqual([]);
      expect(calls).toContain("remove:pl-1:t1");

      // Re-add so there is a track to remove on failure
      await runtime.library.addToPlaylist("pl-1", track);
      failRemove = true;
      expect(await runtime.library.removeFromPlaylist("pl-1", "t1")).toBe(false);
      expect(runtime.library.getSnapshot().playlists[0]?.tracks.map((t) => t.videoId)).toEqual(["t1"]);
      expect(runtime.library.getSnapshot().lastError).toBeTruthy();
      runtime.clearRuntimeError();
      failRemove = false;

      // clearHistory persists then rolls back
      expect(await runtime.library.clearHistory()).toBe(true);
      expect(runtime.library.getSnapshot().history).toEqual([]);
      expect(calls.filter((c) => c === "clearHistory")).toHaveLength(1);

      await runtime.library.recordPlay(track);
      expect(runtime.library.getSnapshot().history.map((t) => t.videoId)).toEqual(["t1"]);
      failClear = true;
      expect(await runtime.library.clearHistory()).toBe(false);
      expect(runtime.library.getSnapshot().history.map((t) => t.videoId)).toEqual(["t1"]);
      expect(runtime.library.getSnapshot().lastError).toBeTruthy();
    } finally {
      runtime.dispose();
      setInnerTubeTransport(null);
    }
  });

  const makeTimingRuntime = (
    bridge: () => Promise<void> = async () => {},
  ) => {
    const prefs = {
      async hydrate() {
        return {
          settings: { theme: "system", reduceMotion: false, boostEnabled: false, volume: 50 },
        };
      },
      getSettings() {
        return { theme: "system", reduceMotion: false, boostEnabled: false, volume: 50 };
      },
      async saveSettings() {},
      async persistQueue() {},
      async flush() {},
      dispose() {},
    } as unknown as SessionPrefs;
    const playback = {
      hydrateFromBridge: bridge,
      restorePersistedQueue() {},
      async setVolume() {},
      dispose() {},
    } as unknown as PlaybackController;
    return createDesktopRuntime({
      media: { hasToken: false } as unknown as MediaServiceClient,
      prefs,
      playback,
    });
  };

  it("starts with finite bootStartMs and null pending startup marks", () => {
    const runtime = makeTimingRuntime();
    try {
      const timings = runtime.getStartupTimings();
      expect(Number.isFinite(timings.bootStartMs)).toBe(true);
      expect(timings.bootStartMs).toBeGreaterThanOrEqual(0);
      expect(timings.firstPaintMs).toBeNull();
      expect(timings.bridgeReadyMs).toBeNull();
      expect(timings.hydratedMs).toBeNull();
    } finally {
      runtime.dispose();
    }
  });

  it("records firstPaintMs once and is idempotent across calls", async () => {
    const runtime = makeTimingRuntime();
    try {
      const first = runtime.markFirstPaint();
      expect(first.firstPaintMs).not.toBeNull();
      expect(first.firstPaintMs!).toBeGreaterThanOrEqual(first.bootStartMs);

      await new Promise((resolve) => setTimeout(resolve, 5));
      const second = runtime.markFirstPaint();
      expect(second.firstPaintMs).toBe(first.firstPaintMs);
      expect(runtime.getStartupTimings().firstPaintMs).toBe(first.firstPaintMs);
    } finally {
      runtime.dispose();
    }
  });

  it("records bridgeReadyMs and hydratedMs in order during hydrate()", async () => {
    const runtime = makeTimingRuntime(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
    try {
      await runtime.hydrate();
      const timings = runtime.getStartupTimings();
      expect(timings.bridgeReadyMs).not.toBeNull();
      expect(timings.hydratedMs).not.toBeNull();
      expect(timings.bootStartMs).toBeLessThanOrEqual(timings.bridgeReadyMs!);
      expect(timings.bridgeReadyMs!).toBeLessThanOrEqual(timings.hydratedMs!);
    } finally {
      runtime.dispose();
    }
  });

  it("still records bridgeReadyMs and hydratedMs when the bridge rejects", async () => {
    const runtime = makeTimingRuntime(async () => {
      throw new Error("bridge down");
    });
    try {
      await expect(runtime.hydrate()).resolves.toBeUndefined();
      const timings = runtime.getStartupTimings();
      expect(timings.bridgeReadyMs).not.toBeNull();
      expect(timings.hydratedMs).not.toBeNull();
      expect(timings.bootStartMs).toBeLessThanOrEqual(timings.bridgeReadyMs!);
      expect(timings.bridgeReadyMs!).toBeLessThanOrEqual(timings.hydratedMs!);
    } finally {
      runtime.dispose();
    }
  });

  it("returns snapshot copies that cannot corrupt internal timing state", async () => {
    const runtime = makeTimingRuntime();
    try {
      runtime.markFirstPaint();
      await runtime.hydrate();
      const snapshot = runtime.getStartupTimings();
      const originalFirstPaint = snapshot.firstPaintMs;
      const originalBridge = snapshot.bridgeReadyMs;
      const originalHydrated = snapshot.hydratedMs;

      const mutated = snapshot as {
        bootStartMs: number;
        firstPaintMs: number | null;
        bridgeReadyMs: number | null;
        hydratedMs: number | null;
      };
      mutated.bootStartMs = -1;
      mutated.firstPaintMs = -1;
      mutated.bridgeReadyMs = -1;
      mutated.hydratedMs = -1;

      const fresh = runtime.getStartupTimings();
      expect(fresh).not.toBe(snapshot);
      expect(fresh.firstPaintMs).toBe(originalFirstPaint);
      expect(fresh.bridgeReadyMs).toBe(originalBridge);
      expect(fresh.hydratedMs).toBe(originalHydrated);
      expect(fresh.bootStartMs).toBeGreaterThanOrEqual(0);
    } finally {
      runtime.dispose();
    }
  });

  it("keeps getStartupTimings() working after dispose()", async () => {
    const runtime = makeTimingRuntime();
    runtime.markFirstPaint();
    await runtime.hydrate();
    const before = runtime.getStartupTimings();
    runtime.dispose();
    const after = runtime.getStartupTimings();
    expect(after).toEqual(before);
    expect(after.hydratedMs).not.toBeNull();
  });

  it("binds watch, subscriptions, and downloads clients on valid loopback baseUrl + token", async () => {
    const seen: Array<{ url: string; auth: string | null }> = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      seen.push({ url: String(input), auth: headers.get("Authorization") });
      const url = String(input);
      if (url.includes("/watch/chapters")) {
        return new Response(JSON.stringify({ ok: true, chapters: [] }), { status: 200 });
      }
      if (url.includes("/subscriptions/list")) {
        return new Response(JSON.stringify({ ok: true, channels: [], count: 0 }), { status: 200 });
      }
      if (url.includes("/downloads")) {
        return new Response(
          JSON.stringify({
            ok: true,
            downloads: [],
            quota: {
              usedBytes: 0,
              maxBytes: 1000,
              remainingBytes: 1000,
              activeCount: 0,
              pausedCount: 0,
              failedCount: 0,
              completedCount: 0,
            },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    const secretToken = "tok_test_loopback_secret_123";
    const runtime = createDesktopRuntime({
      baseUrl: "http://127.0.0.1:19876",
      token: secretToken,
      fetchImpl,
      media: { hasToken: true } as unknown as MediaServiceClient,
    });
    try {
      expect(runtime.bridgeBound).toBe(true);
      expect(runtime.watch).not.toBeNull();
      expect(runtime.subscriptions).not.toBeNull();
      expect(runtime.downloads).not.toBeNull();

      await runtime.watch!.getChapters("dQw4w9WgXcQ");
      await runtime.subscriptions!.listSubscriptions();
      await runtime.downloads!.list();

      expect(seen.map((r) => r.auth)).toEqual([
        `Bearer ${secretToken}`,
        `Bearer ${secretToken}`,
        `Bearer ${secretToken}`,
      ]);
      expect(seen.every((r) => r.url.startsWith("http://127.0.0.1:19876/"))).toBe(true);
    } finally {
      runtime.dispose();
    }
  });

  it("gracefully leaves bridge clients null when token is blank or baseUrl is non-loopback", () => {
    const cases = [
      {},
      { baseUrl: "http://127.0.0.1:18923", token: "" },
      { baseUrl: "http://127.0.0.1:18923", token: "   " },
      { baseUrl: "https://example.com", token: "valid-token" },
      { baseUrl: "http://192.168.1.50:18923", token: "valid-token" },
      { baseUrl: "http://user:pass@127.0.0.1:18923", token: "valid-token" },
      { baseUrl: "not-a-url", token: "valid-token" },
    ];
    for (const opts of cases) {
      const runtime = createDesktopRuntime({
        ...opts,
        media: { hasToken: false } as unknown as MediaServiceClient,
      });
      expect(runtime.bridgeBound).toBe(false);
      expect(runtime.watch).toBeNull();
      expect(runtime.subscriptions).toBeNull();
      expect(runtime.downloads).toBeNull();
      runtime.dispose();
    }
  });

  it("prefers explicit watch/subscriptions/downloads overrides over auto-binding", () => {
    const fakeWatch = { getChapters: async () => [] } as never;
    const runtime = createDesktopRuntime({
      watch: fakeWatch,
      subscriptions: null,
      downloads: null,
      baseUrl: "http://127.0.0.1:18923",
      token: "valid-token",
      media: { hasToken: true } as unknown as MediaServiceClient,
    });
    try {
      expect(runtime.bridgeBound).toBe(true);
      expect(runtime.watch).toBe(fakeWatch);
      expect(runtime.subscriptions).toBeNull();
      expect(runtime.downloads).toBeNull();
    } finally {
      runtime.dispose();
    }
  });
});

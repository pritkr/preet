import { describe, expect, it } from "bun:test";
import { createNavStore, NAV_MAX_DEPTH, type NavRoute, type NavSnapshot } from "./nav_store";

describe("nav_store", () => {
  it("supports all live destinations and basic push/replace/back/forward", () => {
    const store = createNavStore();
    expect(store.getCurrent().route).toBe("home");
    expect(store.canBack()).toBe(false);
    expect(store.canForward()).toBe(false);
    expect(store.back()).toBeNull();
    expect(store.forward()).toBeNull();

    const routes: NavRoute[] = [
      "explore",
      "search",
      "library",
      "collection",
      "watch",
      "downloads",
      "themes",
      "settings",
      "account",
    ];
    for (const route of routes) {
      const entry = store.push(route);
      expect(entry.route).toBe(route);
    }
    expect(store.getDepth()).toBe(routes.length + 1);
    expect(store.canBack()).toBe(true);
    expect(store.canForward()).toBe(false);

    const prev = store.back();
    expect(prev?.route).toBe("settings");
    expect(store.canForward()).toBe(true);

    const next = store.forward();
    expect(next?.route).toBe("account");
    expect(store.canForward()).toBe(false);

    const prevEntryId = store.getCurrent().entryId;
    const replaced = store.replace("themes", { filter: "matte" });
    expect(replaced.route).toBe("themes");
    expect(replaced.filter).toBe("matte");
    expect(replaced.entryId).not.toBe(prevEntryId);
    expect(store.getDepth()).toBe(routes.length + 1);
  });

  it("evicts oldest entries beyond max depth 50", () => {
    const store = createNavStore();
    expect(NAV_MAX_DEPTH).toBe(50);

    const seenIds = new Set<string>([store.getCurrent().entryId]);
    for (let i = 1; i <= 65; i++) {
      const entry = store.push("collection", { params: { browseId: `MPRE_${i}` } });
      expect(seenIds.has(entry.entryId)).toBe(false);
      seenIds.add(entry.entryId);
    }

    expect(store.getDepth()).toBe(50);
    expect(store.getIndex()).toBe(49);
    expect(store.getCurrent().params?.browseId).toBe("MPRE_65");
    expect(store.getHistory()[0]?.params?.browseId).toBe("MPRE_16");
  });

  it("assigns unique monotonic entryIds across forward-history truncation", () => {
    const store = createNavStore();
    const e1 = store.getCurrent();
    const e2 = store.push("search", { query: "first" });
    const e3 = store.push("collection", { params: { browseId: "VL_1" } });

    expect(store.back()?.entryId).toBe(e2.entryId);
    // Truncates e3 and allocates a brand new entryId even at the same stack index (2).
    const e4 = store.push("library", { libraryTab: "playlists" });

    expect(store.getIndex()).toBe(2);
    expect(store.getDepth()).toBe(3);
    expect(e4.entryId).not.toBe(e3.entryId);
    expect(e4.entryId).not.toBe(e2.entryId);
    expect(e4.entryId).not.toBe(e1.entryId);
    expect(store.canForward()).toBe(false);
  });

  it("restores query, scrollY, filter, libraryTab, sort, focusedItemId, sidecarTab, and params", () => {
    const store = createNavStore({ initialRoute: "explore" });
    store.updateCurrentState({ scrollY: 420, sidecarTab: "lyrics" });

    store.push("search", { query: "arijit", filter: "songs", sort: "relevance" });
    store.updateCurrentState({ scrollY: 185, focusedItemId: "vid_9" });

    store.push("library", { libraryTab: "likes", sort: "recent", scrollY: 90 });

    const backToSearch = store.back();
    expect(backToSearch?.route).toBe("search");
    expect(backToSearch?.query).toBe("arijit");
    expect(backToSearch?.filter).toBe("songs");
    expect(backToSearch?.sort).toBe("relevance");
    expect(backToSearch?.scrollY).toBe(185);
    expect(backToSearch?.focusedItemId).toBe("vid_9");

    const backToExplore = store.back();
    expect(backToExplore?.route).toBe("explore");
    expect(backToExplore?.scrollY).toBe(420);
    expect(backToExplore?.sidecarTab).toBe("lyrics");

    // Clamps negative scrollY to 0 and ignores non-finite values.
    store.updateCurrentState({ scrollY: -50 });
    expect(store.getCurrent().scrollY).toBe(0);
    store.updateCurrentState({ scrollY: Number.NaN });
    expect(store.getCurrent().scrollY).toBeUndefined();
  });

  it("aborts previous entry AbortController on push, back, forward, replace, and dispose", () => {
    const store = createNavStore();
    const s0 = store.getSignal();
    expect(s0.aborted).toBe(false);

    store.push("search", { query: "a" });
    const s1 = store.getSignal();
    expect(s0.aborted).toBe(true);
    expect(s1.aborted).toBe(false);

    store.back();
    const s2 = store.getSignal();
    expect(s1.aborted).toBe(true);
    expect(s2.aborted).toBe(false);

    store.forward();
    const s3 = store.getSignal();
    expect(s2.aborted).toBe(true);
    expect(s3.aborted).toBe(false);

    store.replace("library");
    const s4 = store.getSignal();
    expect(s3.aborted).toBe(true);
    expect(s4.aborted).toBe(false);

    store.dispose();
    expect(s4.aborted).toBe(true);

    // Subsequent calls after dispose are safe no-ops.
    const after = store.push("settings");
    expect(after.route).toBe("library");
    expect(store.back()).toBeNull();
    expect(store.forward()).toBeNull();
  });

  it("falls back safely when AbortController is unavailable", () => {
    const original = globalThis.AbortController;
    // @ts-expect-error simulating QuickJS environment without AbortController
    globalThis.AbortController = undefined;
    try {
      const store = createNavStore();
      const s0 = store.getSignal();
      let fired = 0;
      s0.addEventListener?.("abort", () => {
        fired += 1;
      });
      expect(s0.aborted).toBe(false);

      store.push("explore");
      expect(s0.aborted).toBe(true);
      expect(fired).toBe(1);
      expect(store.getSignal().aborted).toBe(false);

      const s1 = store.getSignal();
      store.dispose();
      expect(s1.aborted).toBe(true);
    } finally {
      globalThis.AbortController = original;
    }
  });

  it("keeps theater overlay orthogonal to browse history and active AbortSignal", () => {
    const store = createNavStore({ initialRoute: "search", initialState: { query: "raag" } });
    const snapshots: NavSnapshot[] = [];
    const unsubscribe = store.subscribe((snap) => snapshots.push(snap));

    const signalBefore = store.getSignal();
    const depthBefore = store.getDepth();

    store.openTheater();
    expect(store.isTheaterOpen()).toBe(true);
    expect(store.getDepth()).toBe(depthBefore);
    expect(store.getCurrent().route).toBe("search");
    expect(store.getCurrent().query).toBe("raag");
    expect(signalBefore.aborted).toBe(false);

    store.closeTheater();
    expect(store.isTheaterOpen()).toBe(false);
    expect(store.getDepth()).toBe(depthBefore);
    expect(signalBefore.aborted).toBe(false);
    expect(snapshots).toHaveLength(2);
    expect(snapshots[0]?.theaterOpen).toBe(true);
    expect(snapshots[1]?.theaterOpen).toBe(false);

    unsubscribe();
    store.openTheater();
    expect(snapshots).toHaveLength(2);
  });
});

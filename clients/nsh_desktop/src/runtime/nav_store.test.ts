import { describe, expect, it } from "bun:test";
import type { NavSnapshot } from "../model/v1_contracts";
import {
  createExtendedNavStore,
  createNavStore,
  formatExtendedRouteLabel,
  NAV_MAX_DEPTH,
  toLegacyRouteId,
  type ExtendedNavSnapshot,
} from "./nav_store";

describe("nav_store", () => {
  it("starts with a single home entry and no history or overlay", () => {
    const nav = createNavStore();
    const snap = nav.getSnapshot();
    expect(snap.stack).toHaveLength(1);
    expect(snap.index).toBe(0);
    expect(snap.active.route).toBe("home");
    expect(snap.canBack).toBe(false);
    expect(snap.canForward).toBe(false);
    expect(snap.overlay).toBeNull();
    expect(snap.nowPlayingTab).toBe("lyrics");
    expect(nav.back()).toBe(false);
    expect(nav.forward()).toBe(false);
    expect(nav.closeTopLayer()).toBe(false);
  });

  it("supports initial route/query/libraryTab and monotonic entry ids", () => {
    const nav = createNavStore({ route: "library", libraryTab: "playlists" });
    expect(nav.getSnapshot().active.route).toBe("library");
    expect(nav.getSnapshot().active.libraryTab).toBe("playlists");

    nav.push({ route: "search", query: "preet" });
    nav.push({ route: "home" });
    const ids = nav.getSnapshot().stack.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(3);
    const numeric = ids.map((id) => Number(id.replace("nav_", "")));
    expect(numeric[0]).toBeLessThan(numeric[1]);
    expect(numeric[1]).toBeLessThan(numeric[2]);
  });

  it("truncates forward history on push and walks back/forward", () => {
    const nav = createNavStore();
    nav.push({ route: "search", query: "a" });
    nav.push({ route: "library", libraryTab: "albums" });
    expect(nav.getSnapshot().stack).toHaveLength(3);
    expect(nav.back()).toBe(true);
    const backSnap = nav.getSnapshot();
    expect(backSnap.active.route).toBe("search");
    expect(backSnap.canBack).toBe(true);
    expect(backSnap.canForward).toBe(true);

    nav.push({ route: "home" });
    const snap = nav.getSnapshot();
    expect(snap.stack).toHaveLength(3);
    expect(snap.stack.map((entry) => entry.route)).toEqual(["home", "search", "home"]);
    expect(snap.canForward).toBe(false);

    expect(nav.back()).toBe(true);
    expect(nav.forward()).toBe(true);
    expect(nav.getSnapshot().active.route).toBe("home");
  });

  it("replaces the active entry without changing stack depth", () => {
    const nav = createNavStore();
    nav.push({ route: "search", query: "one" });
    const before = nav.getSnapshot().active.id;
    nav.replace({ route: "collection", collection: { browseId: "MPREb_1", kind: "playlist", title: "Mix" } });
    const snap = nav.getSnapshot();
    expect(snap.stack).toHaveLength(2);
    expect(snap.index).toBe(1);
    expect(snap.active.id).not.toBe(before);
    expect(snap.active.route).toBe("collection");
    expect(snap.active.collection?.browseId).toBe("MPREb_1");
  });

  it("patches active query, libraryTab, and scrollY immutably", () => {
    const nav = createNavStore();
    const first = nav.getSnapshot();
    nav.push({ route: "search", query: "old" });
    const oldSnap = nav.getSnapshot();
    nav.patchActive({ query: "new", scrollY: 420.4 });
    const nextSnap = nav.getSnapshot();
    expect(nextSnap.active.query).toBe("new");
    expect(nextSnap.active.scrollY).toBe(420);
    expect(oldSnap.active.query).toBe("old");
    expect(first.active.query).toBeUndefined();
    expect(nextSnap.stack).toHaveLength(2);
    nav.patchActive({ libraryTab: "songs" });
    expect(nav.getSnapshot().active.libraryTab).toBe("songs");
  });

  it("keeps overlays outside the stack and closes the top layer", () => {
    const nav = createNavStore();
    nav.push({ route: "home" });
    nav.setOverlay("now_playing");
    expect(nav.getSnapshot().overlay).toBe("now_playing");
    expect(nav.getSnapshot().stack).toHaveLength(2);
    nav.toggleOverlay("queue");
    expect(nav.getSnapshot().overlay).toBe("queue");
    expect(nav.closeTopLayer()).toBe(true);
    expect(nav.getSnapshot().overlay).toBeNull();
    expect(nav.closeTopLayer()).toBe(false);
    nav.setOverlay("settings");
    nav.toggleOverlay("settings");
    expect(nav.getSnapshot().overlay).toBeNull();
    nav.setNowPlayingTab("queue");
    expect(nav.getSnapshot().nowPlayingTab).toBe("queue");
  });

  it("caps history depth at 50 entries", () => {
    const nav = createNavStore();
    for (let i = 0; i < 70; i++) nav.push({ route: "search", query: String(i) });
    const snap = nav.getSnapshot();
    expect(snap.stack).toHaveLength(NAV_MAX_DEPTH);
    expect(snap.active.query).toBe("69");
    expect(snap.stack[0]?.query).toBe(String(70 - NAV_MAX_DEPTH));
    expect(snap.index).toBe(NAV_MAX_DEPTH - 1);
  });

  it("notifies subscribers and stops after unsubscribe", () => {
    const nav = createNavStore();
    const seen: NavSnapshot[] = [];
    const unsubscribe = nav.subscribe((snap) => seen.push(snap));
    nav.push({ route: "search", query: "x" });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.active.query).toBe("x");
    unsubscribe();
    nav.push({ route: "home" });
    expect(seen).toHaveLength(1);
  });
});

describe("extended_nav_store", () => {
  it("supports deep routes for Home, Explore, Search, Library tabs, Listen Together, collections, and video", () => {
    const nav = createExtendedNavStore();
    expect(nav.getSnapshot().active.route).toBe("home");
    expect(nav.getSnapshot().settingsSection).toBe("playback");
    expect(nav.getSnapshot().paletteOpen).toBe(false);
    expect(nav.getSnapshot().accountSwitcherOpen).toBe(false);

    nav.navigateExplore();
    expect(nav.getSnapshot().active.route).toBe("explore");

    nav.navigateSearch("arijit");
    expect(nav.getSnapshot().active.route).toBe("search");
    expect(nav.getSnapshot().active.query).toBe("arijit");

    nav.navigateLibrary("podcasts");
    expect(nav.getSnapshot().active.route).toBe("library");
    expect(nav.getSnapshot().active.libraryTab).toBe("podcasts");

    nav.navigateListenTogether("ab12cd");
    expect(nav.getSnapshot().active.route).toBe("listen_together");
    expect(nav.getSnapshot().active.roomCode).toBe("AB12CD");

    nav.openCollection({ browseId: "PL123", kind: "podcast", title: "Late Night Talks" });
    expect(nav.getSnapshot().active.route).toBe("collection");
    expect(nav.getSnapshot().active.collection?.kind).toBe("podcast");

    nav.openVideo({ videoId: "vid_99", title: "Kesariya", artist: "Pritam" });
    expect(nav.getSnapshot().active.route).toBe("video");
    expect(nav.getSnapshot().active.video?.videoId).toBe("vid_99");

    expect(nav.back()).toBe(true);
    expect(nav.getSnapshot().active.route).toBe("collection");
    expect(nav.forward()).toBe(true);
    expect(nav.getSnapshot().active.route).toBe("video");
  });

  it("ignores invalid collection or video refs safely", () => {
    const nav = createExtendedNavStore();
    nav.openCollection({ browseId: "   ", kind: "album", title: "Empty" });
    expect(nav.getSnapshot().stack).toHaveLength(1);
    nav.openVideo({ videoId: "   ", title: "Empty" });
    expect(nav.getSnapshot().stack).toHaveLength(1);
  });

  it("manages Settings sub-pages, Account Switcher, and Command Palette in LIFO order", () => {
    const nav = createExtendedNavStore();
    nav.openSettings("equalizer");
    expect(nav.getSnapshot().overlay).toBe("settings");
    expect(nav.getSnapshot().settingsSection).toBe("equalizer");

    nav.setSettingsSection("music_videos");
    expect(nav.getSnapshot().settingsSection).toBe("music_videos");

    nav.openAccountSwitcher();
    expect(nav.getSnapshot().accountSwitcherOpen).toBe(true);
    expect(nav.getSnapshot().overlay).toBe("account_switcher");

    nav.openPalette("theme");
    expect(nav.getSnapshot().paletteOpen).toBe(true);
    expect(nav.getSnapshot().paletteQuery).toBe("theme");
    expect(nav.getSnapshot().overlay).toBe("command_palette");

    // LIFO dismiss: palette -> account switcher -> settings
    expect(nav.closeTopLayer()).toBe(true);
    expect(nav.getSnapshot().paletteOpen).toBe(false);
    expect(nav.getSnapshot().paletteQuery).toBe("");
    expect(nav.getSnapshot().overlay).toBe("account_switcher");

    expect(nav.closeTopLayer()).toBe(true);
    expect(nav.getSnapshot().accountSwitcherOpen).toBe(false);
    expect(nav.getSnapshot().overlay).toBe("settings");

    expect(nav.closeTopLayer()).toBe(true);
    expect(nav.getSnapshot().overlay).toBeNull();
    expect(nav.closeTopLayer()).toBe(false);
  });

  it("closes transient overlays when navigating to a new route", () => {
    const nav = createExtendedNavStore();
    nav.openPalette("explore");
    nav.openAccountSwitcher();
    nav.navigateExplore();
    const snap = nav.getSnapshot();
    expect(snap.active.route).toBe("explore");
    expect(snap.paletteOpen).toBe(false);
    expect(snap.accountSwitcherOpen).toBe(false);
    expect(snap.overlay).toBeNull();
  });

  it("caps extended history depth at NAV_MAX_DEPTH and isolates listener errors", () => {
    const nav = createExtendedNavStore();
    const seen: ExtendedNavSnapshot[] = [];
    nav.subscribe(() => {
      throw new Error("boom");
    });
    const unsub = nav.subscribe((snap) => seen.push(snap));

    for (let i = 0; i < 65; i++) {
      nav.navigateSearch(`q_${i}`);
    }
    const snap = nav.getSnapshot();
    expect(snap.stack).toHaveLength(NAV_MAX_DEPTH);
    expect(snap.active.query).toBe("q_64");
    expect(seen.length).toBe(65);
    unsub();
  });

  it("formats readable labels and maps extended routes to legacy RouteId", () => {
    expect(formatExtendedRouteLabel({ id: "1", route: "home", scrollY: 0 })).toBe("Home");
    expect(formatExtendedRouteLabel({ id: "2", route: "explore", scrollY: 0 })).toBe("Explore");
    expect(formatExtendedRouteLabel({ id: "3", route: "search", query: "rock", scrollY: 0 })).toBe("Search: rock");
    expect(formatExtendedRouteLabel({ id: "4", route: "library", libraryTab: "downloads", scrollY: 0 })).toBe("Library · Downloads");
    expect(formatExtendedRouteLabel({ id: "5", route: "listen_together", roomCode: "ABCD12", scrollY: 0 })).toBe("Listen Together · ABCD12");
    expect(formatExtendedRouteLabel({ id: "6", route: "collection", collection: { browseId: "A", kind: "artist", title: "A. R. Rahman" }, scrollY: 0 })).toBe("A. R. Rahman");
    expect(formatExtendedRouteLabel({ id: "7", route: "video", video: { videoId: "v1", title: "Kun Faya Kun" }, scrollY: 0 })).toBe("Kun Faya Kun");

    expect(toLegacyRouteId("home")).toBe("home");
    expect(toLegacyRouteId("explore")).toBe("home");
    expect(toLegacyRouteId("listen_together")).toBe("home");
    expect(toLegacyRouteId("search")).toBe("search");
    expect(toLegacyRouteId("library")).toBe("library");
    expect(toLegacyRouteId("collection")).toBe("collection");
    expect(toLegacyRouteId("video")).toBe("collection");
  });
});

describe("nav_store back-stack bounds", () => {
  it("clamps back/forward at both ends without emitting or corrupting indices", () => {
    const nav = createNavStore();
    nav.push({ route: "search", query: "a" });
    nav.push({ route: "library" });

    let notifications = 0;
    nav.subscribe(() => {
      notifications += 1;
    });

    expect(nav.back()).toBe(true);
    expect(notifications).toBe(1);
    expect(nav.getSnapshot().index).toBe(1);

    expect(nav.back()).toBe(true);
    expect(notifications).toBe(2);
    expect(nav.getSnapshot().index).toBe(0);
    expect(nav.getSnapshot().canBack).toBe(false);

    // Back at index 0 is a no-op.
    expect(nav.back()).toBe(false);
    expect(nav.back()).toBe(false);
    expect(notifications).toBe(2);
    expect(nav.getSnapshot().index).toBe(0);

    expect(nav.forward()).toBe(true);
    expect(nav.forward()).toBe(true);
    expect(nav.getSnapshot().index).toBe(2);
    expect(nav.getSnapshot().canForward).toBe(false);

    // Forward at the top of the stack is a no-op.
    expect(nav.forward()).toBe(false);
    expect(nav.forward()).toBe(false);
    expect(notifications).toBe(4);
    expect(nav.getSnapshot().index).toBe(2);
    expect(nav.getSnapshot().stack).toHaveLength(3);
  });

  it("keeps the oldest entry dropped at NAV_MAX_DEPTH and walks the bounded history", () => {
    const nav = createNavStore();
    for (let i = 0; i < 70; i++) nav.push({ route: "search", query: String(i) });

    let snap = nav.getSnapshot();
    expect(snap.stack).toHaveLength(NAV_MAX_DEPTH);
    expect(snap.index).toBe(NAV_MAX_DEPTH - 1);
    expect(snap.active.query).toBe("69");
    expect(snap.canForward).toBe(false);

    let backSteps = 0;
    while (nav.back()) backSteps += 1;
    expect(backSteps).toBe(NAV_MAX_DEPTH - 1);
    expect(backSteps).toBe(49);
    snap = nav.getSnapshot();
    expect(snap.index).toBe(0);
    expect(snap.active.query).toBe("20");
    expect(snap.canBack).toBe(false);
    expect(snap.canForward).toBe(true);
    expect(nav.back()).toBe(false);

    let forwardSteps = 0;
    while (nav.forward()) forwardSteps += 1;
    expect(forwardSteps).toBe(NAV_MAX_DEPTH - 1);
    snap = nav.getSnapshot();
    expect(snap.index).toBe(NAV_MAX_DEPTH - 1);
    expect(snap.active.query).toBe("69");
    expect(snap.canForward).toBe(false);
    expect(nav.forward()).toBe(false);
  });

  it("truncates forward history before capping and preserves bounds after mid-stack pushes", () => {
    const nav = createNavStore();
    for (let i = 0; i < 70; i++) nav.push({ route: "search", query: String(i) });
    for (let i = 0; i < 10; i++) expect(nav.back()).toBe(true);
    expect(nav.getSnapshot().index).toBe(39);

    nav.push({ route: "home" });
    const snap = nav.getSnapshot();
    expect(snap.stack).toHaveLength(41);
    expect(snap.index).toBe(40);
    expect(snap.active.route).toBe("home");
    expect(snap.canForward).toBe(false);
    expect(snap.stack[39]?.query).toBe("59");
    expect(nav.forward()).toBe(false);
  });

  it("replace at a middle index keeps forward entries and index invariant", () => {
    const nav = createNavStore();
    nav.push({ route: "home" });
    nav.push({ route: "search", query: "future" });
    expect(nav.back()).toBe(true);
    const before = nav.getSnapshot();
    expect(before.index).toBe(1);
    expect(before.canForward).toBe(true);

    nav.replace({ route: "library" });
    const after = nav.getSnapshot();
    expect(after.stack).toHaveLength(3);
    expect(after.index).toBe(1);
    expect(after.active.route).toBe("library");
    expect(after.stack[2]?.query).toBe("future");
    expect(after.canBack).toBe(true);
    expect(after.canForward).toBe(true);
    expect(nav.forward()).toBe(true);
    expect(nav.getSnapshot().active.query).toBe("future");
  });
});

describe("extended_nav_store back-stack bounds", () => {
  it("clamps back/forward no-ops and caps history at NAV_MAX_DEPTH", () => {
    const nav = createExtendedNavStore();
    expect(nav.back()).toBe(false);
    expect(nav.forward()).toBe(false);

    let notifications = 0;
    const unsubscribe = nav.subscribe(() => {
      notifications += 1;
    });

    for (let i = 0; i < 70; i++) nav.navigateSearch(`q_${i}`);
    expect(notifications).toBe(70);
    let snap = nav.getSnapshot();
    expect(snap.stack).toHaveLength(NAV_MAX_DEPTH);
    expect(snap.index).toBe(NAV_MAX_DEPTH - 1);
    expect(snap.active.query).toBe("q_69");
    expect(snap.stack[0]?.query).toBe("q_20");
    expect(snap.canForward).toBe(false);

    let backSteps = 0;
    while (nav.back()) backSteps += 1;
    expect(backSteps).toBe(NAV_MAX_DEPTH - 1);
    snap = nav.getSnapshot();
    expect(snap.index).toBe(0);
    expect(snap.active.query).toBe("q_20");
    expect(snap.canBack).toBe(false);
    expect(notifications).toBe(70 + backSteps);

    expect(nav.back()).toBe(false);
    expect(notifications).toBe(70 + backSteps);

    let forwardSteps = 0;
    while (nav.forward()) forwardSteps += 1;
    expect(forwardSteps).toBe(NAV_MAX_DEPTH - 1);
    snap = nav.getSnapshot();
    expect(snap.index).toBe(NAV_MAX_DEPTH - 1);
    expect(snap.active.query).toBe("q_69");
    expect(notifications).toBe(70 + backSteps + forwardSteps);
    expect(nav.forward()).toBe(false);
    unsubscribe();
  });

  it("truncates extended forward history and keeps index within bounds after replace", () => {
    const nav = createExtendedNavStore();
    nav.navigateExplore();
    nav.navigateSearch("future");
    expect(nav.back()).toBe(true);
    let snap = nav.getSnapshot();
    expect(snap.index).toBe(1);
    expect(snap.canForward).toBe(true);

    nav.replace({ route: "home" });
    snap = nav.getSnapshot();
    expect(snap.stack).toHaveLength(3);
    expect(snap.index).toBe(1);
    expect(snap.active.route).toBe("home");
    expect(snap.stack[2]?.query).toBe("future");
    expect(snap.canForward).toBe(true);

    nav.push({ route: "library", libraryTab: "downloads" });
    snap = nav.getSnapshot();
    expect(snap.stack).toHaveLength(3);
    expect(snap.index).toBe(2);
    expect(snap.active.libraryTab).toBe("downloads");
    expect(snap.canForward).toBe(false);
    expect(snap.stack.map((entry) => entry.route)).toEqual(["home", "home", "library"]);
  });
});

describe("nav_store overflow and empty-pop safety", () => {
  it("never underflows on repeated back or overflows on repeated forward from a single entry", () => {
    const nav = createNavStore();
    let notifications = 0;
    nav.subscribe(() => {
      notifications += 1;
    });

    for (let i = 0; i < 100; i++) {
      expect(nav.back()).toBe(false);
    }
    for (let i = 0; i < 100; i++) {
      expect(nav.forward()).toBe(false);
    }

    const snap = nav.getSnapshot();
    expect(notifications).toBe(0);
    expect(snap.stack).toHaveLength(1);
    expect(snap.index).toBe(0);
    expect(snap.active.route).toBe("home");
    expect(snap.canBack).toBe(false);
    expect(snap.canForward).toBe(false);
    nav.replace({ route: "search", query: "only" });
    const replaced = nav.getSnapshot();
    expect(replaced.stack).toHaveLength(1);
    expect(replaced.index).toBe(0);
    expect(replaced.active.query).toBe("only");
    expect(replaced.canBack).toBe(false);
    expect(replaced.canForward).toBe(false);
    expect(nav.back()).toBe(false);
    expect(nav.forward()).toBe(false);
  });

  it("keeps bounded history stable across repeated overflow cycles and interleaved walks", () => {
    const nav = createNavStore();
    for (let i = 0; i < 200; i++) nav.push({ route: "search", query: String(i) });

    let snap = nav.getSnapshot();
    expect(snap.stack).toHaveLength(NAV_MAX_DEPTH);
    expect(snap.index).toBe(NAV_MAX_DEPTH - 1);
    expect(snap.active.query).toBe("199");
    expect(snap.stack[0]?.query).toBe("150");

    for (let cycle = 0; cycle < 3; cycle++) {
      for (let i = 0; i < NAV_MAX_DEPTH - 1; i++) expect(nav.back()).toBe(true);
      expect(nav.getSnapshot().index).toBe(0);
      expect(nav.getSnapshot().active.query).toBe("150");
      expect(nav.back()).toBe(false);
      for (let i = 0; i < NAV_MAX_DEPTH - 1; i++) expect(nav.forward()).toBe(true);
      expect(nav.getSnapshot().index).toBe(NAV_MAX_DEPTH - 1);
      expect(nav.getSnapshot().active.query).toBe("199");
      expect(nav.forward()).toBe(false);
    }

    // Walking back to the root then pushing truncates forward history instead of overflowing.
    for (let i = 0; i < NAV_MAX_DEPTH - 1; i++) expect(nav.back()).toBe(true);
    nav.push({ route: "home" });
    snap = nav.getSnapshot();
    expect(snap.stack).toHaveLength(2);
    expect(snap.index).toBe(1);
    expect(snap.active.route).toBe("home");
    expect(snap.stack[0]?.query).toBe("150");
    expect(snap.canBack).toBe(true);
    expect(snap.canForward).toBe(false);

    // Refilling past the cap again still starts the oldest retained entry at the new boundary.
    for (let i = 0; i < 80; i++) nav.push({ route: "search", query: "refill_" + i });
    snap = nav.getSnapshot();
    expect(snap.stack).toHaveLength(NAV_MAX_DEPTH);
    expect(snap.index).toBe(NAV_MAX_DEPTH - 1);
    expect(snap.active.query).toBe("refill_79");
    expect(snap.stack[0]?.query).toBe("refill_30");
    expect(snap.stack[NAV_MAX_DEPTH - 1]?.query).toBe("refill_79");
  });

  it("never underflows or emits spurious updates on extended store back/forward at bounds", () => {
    const nav = createExtendedNavStore();
    let notifications = 0;
    nav.subscribe(() => {
      notifications += 1;
    });

    for (let i = 0; i < 100; i++) {
      expect(nav.back()).toBe(false);
      expect(nav.forward()).toBe(false);
    }
    expect(notifications).toBe(0);
    expect(nav.getSnapshot().stack).toHaveLength(1);
    expect(nav.getSnapshot().index).toBe(0);
    expect(nav.getSnapshot().active.route).toBe("home");

    let snap = nav.getSnapshot();
    for (let i = 0; i < 120; i++) nav.navigateSearch("overflow_" + i);
    snap = nav.getSnapshot();
    expect(snap.stack).toHaveLength(NAV_MAX_DEPTH);
    expect(snap.index).toBe(NAV_MAX_DEPTH - 1);
    expect(snap.active.query).toBe("overflow_119");
    expect(snap.stack[0]?.query).toBe("overflow_70");

    for (let cycle = 0; cycle < 3; cycle++) {
      let steps = 0;
      while (nav.back()) steps += 1;
      expect(steps).toBe(NAV_MAX_DEPTH - 1);
      expect(nav.getSnapshot().index).toBe(0);
      expect(nav.getSnapshot().active.query).toBe("overflow_70");
      expect(nav.back()).toBe(false);

      steps = 0;
      while (nav.forward()) steps += 1;
      expect(steps).toBe(NAV_MAX_DEPTH - 1);
      expect(nav.getSnapshot().index).toBe(NAV_MAX_DEPTH - 1);
      expect(nav.getSnapshot().active.query).toBe("overflow_119");
      expect(nav.forward()).toBe(false);
    }

    // Back to root then push keeps stack length 2 and index 1.
    for (let i = 0; i < NAV_MAX_DEPTH - 1; i++) expect(nav.back()).toBe(true);
    nav.navigateSearch("after_empty");
    snap = nav.getSnapshot();
    expect(snap.stack).toHaveLength(2);
    expect(snap.index).toBe(1);
    expect(snap.active.query).toBe("after_empty");
    expect(snap.canBack).toBe(true);
    expect(snap.canForward).toBe(false);
  });
});



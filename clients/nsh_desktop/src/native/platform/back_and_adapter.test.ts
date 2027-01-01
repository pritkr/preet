import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
  BACK_LAYER_PRIORITY,
  bindNshBackHandler,
  createBackDispatcher,
  resolveBackAction,
  type BackDispatcher,
  type BackLayer,
  type BackLayerRegistration,
  type BackProgressEvent,
  type NshBackHandlerLike,
} from "./back_stack";
import { resolveShortcut } from "../shell/shortcuts";
import {
  createNshPlatformProvider,
  type NshMobileLike,
  type NshRuntimeLike,
} from "./nsh_adapter";
import { resolveNavigationChrome } from "./breakpoints";
import { computeKeyboardAvoidance, resolveSafeAreaLayout } from "./insets_and_targets";
import {
  configurePlatformProvider,
  detectPlatformCapabilities,
  getPlatformSnapshot,
} from "./platform_provider";
import type { PlatformSnapshot, TargetOs } from "./platform_types";

const REGISTERABLE_LAYERS = BACK_LAYER_PRIORITY.filter(
  (layer): layer is Exclude<BackLayer, "exit-app"> => layer !== "exit-app",
);

afterEach(() => {
  configurePlatformProvider(null);
});

function makeReg(
  overrides: Partial<BackLayerRegistration> & { isActive?: () => boolean } = {},
): BackLayerRegistration & { calls: number } {
  const reg = {
    calls: 0,
    isActive: overrides.isActive ?? (() => true),
    onBack: () => {
      reg.calls += 1;
      return overrides.onBack === undefined ? undefined : overrides.onBack();
    },
    onProgress: overrides.onProgress,
  };
  return reg;
}

class FakeBackHandler implements NshBackHandlerLike {
  readonly pressListeners: Array<() => boolean | void> = [];
  readonly progressListeners: Array<(event: BackProgressEvent) => void> = [];
  readonly offCalls: Array<"press" | "progress"> = [];

  on(event: "press", listener: () => boolean | void): () => void;
  on(event: "progress", listener: (event: BackProgressEvent) => void): () => void;
  on(
    event: "press" | "progress",
    listener: (() => boolean | void) | ((event: BackProgressEvent) => void),
  ): () => void {
    if (event === "press") {
      this.pressListeners.push(listener as () => boolean | void);
    } else {
      this.progressListeners.push(listener as (event: BackProgressEvent) => void);
    }
    return () => {
      this.offCalls.push(event);
    };
  }
}

describe("back layer priority resolution", () => {
  it("exposes all eight layers in strict priority order", () => {
    expect(BACK_LAYER_PRIORITY).toEqual([
      "modal-dialog",
      "popover",
      "bottom-sheet",
      "now-playing-overlay",
      "search-active",
      "nav-stack",
      "non-home-tab",
      "exit-app",
    ]);
    expect(BACK_LAYER_PRIORITY).toHaveLength(8);
  });

  it("returns exit-app unhandled at the root and never traps the user", () => {
    expect(resolveBackAction([])).toEqual({ layer: "exit-app", handled: false });
    expect(resolveBackAction(["exit-app"])).toEqual({ layer: "exit-app", handled: false });
    expect(resolveBackAction(["exit-app", "exit-app"])).toEqual({
      layer: "exit-app",
      handled: false,
    });
  });

  it("resolves every active stack to its highest-priority non-exit layer", () => {
    for (const layer of REGISTERABLE_LAYERS) {
      expect(resolveBackAction([layer])).toEqual({ layer, handled: true });
    }
    expect(resolveBackAction([...BACK_LAYER_PRIORITY].reverse())).toEqual({
      layer: "modal-dialog",
      handled: true,
    });
  });

  it("prefers each higher layer over every layer below it", () => {
    for (let i = 0; i < REGISTERABLE_LAYERS.length - 1; i += 1) {
      const higher = REGISTERABLE_LAYERS[i]!;
      const lower = REGISTERABLE_LAYERS[i + 1]!;
      expect(resolveBackAction([lower, higher])).toEqual({ layer: higher, handled: true });
      expect(resolveBackAction([higher, lower])).toEqual({ layer: higher, handled: true });
    }
  });
});

describe("createBackDispatcher press handling", () => {
  it("dispatches in strict layer order and only invokes the winning handler", () => {
    const dispatcher = createBackDispatcher();
    const regs = new Map<BackLayer, ReturnType<typeof makeReg>>();
    for (const layer of REGISTERABLE_LAYERS) {
      const reg = makeReg();
      regs.set(layer, reg);
      dispatcher.register(layer, reg);
    }
    expect(dispatcher.dispatchPress()).toEqual({ layer: "modal-dialog", handled: true });
    expect(regs.get("modal-dialog")!.calls).toBe(1);
    for (const layer of REGISTERABLE_LAYERS.slice(1)) {
      expect(regs.get(layer)!.calls).toBe(0);
    }
  });

  it("walks down the priority chain as higher layers become inactive", () => {
    const dispatcher = createBackDispatcher();
    let topActive = true;
    dispatcher.register("modal-dialog", makeReg({ isActive: () => topActive }));
    dispatcher.register("nav-stack", makeReg({ isActive: () => true }));
    expect(dispatcher.dispatchPress()).toEqual({ layer: "modal-dialog", handled: true });
    topActive = false;
    expect(dispatcher.dispatchPress()).toEqual({ layer: "nav-stack", handled: true });
  });

  it("returns exit-app unhandled when nothing is registered or active", () => {
    const dispatcher = createBackDispatcher();
    expect(dispatcher.dispatchPress()).toEqual({ layer: "exit-app", handled: false });
    dispatcher.register("non-home-tab", makeReg({ isActive: () => false }));
    expect(dispatcher.dispatchPress()).toEqual({ layer: "exit-app", handled: false });
    expect(dispatcher.activeLayers()).toEqual([]);
  });

  it("treats an undefined return as handled and only falls through on explicit false", () => {
    const dispatcher = createBackDispatcher();
    const handled = makeReg({ onBack: () => undefined });
    dispatcher.register("popover", handled);
    expect(dispatcher.dispatchPress()).toEqual({ layer: "popover", handled: true });
    expect(handled.calls).toBe(1);

    const declined = createBackDispatcher();
    const lower = makeReg({ onBack: () => true });
    declined.register("nav-stack", lower);
    declined.register("nav-stack", makeReg({ onBack: () => false }));
    expect(declined.dispatchPress()).toEqual({ layer: "nav-stack", handled: true });
    expect(lower.calls).toBe(1);
  });

  it("falls through across layers when every registration in a layer returns false", () => {
    const dispatcher = createBackDispatcher();
    dispatcher.register("modal-dialog", makeReg({ onBack: () => false }));
    dispatcher.register("bottom-sheet", makeReg({ onBack: () => false }));
    dispatcher.register("non-home-tab", makeReg({ onBack: () => true }));
    expect(dispatcher.dispatchPress()).toEqual({ layer: "non-home-tab", handled: true });
  });

  it("returns exit-app unhandled when all layers explicitly decline", () => {
    const dispatcher = createBackDispatcher();
    for (const layer of REGISTERABLE_LAYERS) {
      dispatcher.register(layer, makeReg({ onBack: () => false }));
    }
    expect(dispatcher.dispatchPress()).toEqual({ layer: "exit-app", handled: false });
  });

  it("runs multiple registrations for the same layer in LIFO order", () => {
    const dispatcher = createBackDispatcher();
    const order: string[] = [];
    dispatcher.register("bottom-sheet", {
      isActive: () => true,
      onBack: () => {
        order.push("first");
        return true;
      },
    });
    dispatcher.register("bottom-sheet", {
      isActive: () => true,
      onBack: () => {
        order.push("second");
        return undefined;
      },
    });
    dispatcher.register("bottom-sheet", {
      isActive: () => true,
      onBack: () => {
        order.push("third");
        return false;
      },
    });
    expect(dispatcher.dispatchPress()).toEqual({ layer: "bottom-sheet", handled: true });
    expect(order).toEqual(["third", "second"]);
  });

  it("skips inactive sibling registrations in LIFO order", () => {
    const dispatcher = createBackDispatcher();
    const order: string[] = [];
    dispatcher.register("nav-stack", {
      isActive: () => true,
      onBack: () => {
        order.push("older");
        return true;
      },
    });
    dispatcher.register("nav-stack", {
      isActive: () => false,
      onBack: () => {
        order.push("inactive");
        return true;
      },
    });
    expect(dispatcher.dispatchPress()).toEqual({ layer: "nav-stack", handled: true });
    expect(order).toEqual(["older"]);
  });

  it("lists active layers in priority order", () => {
    const dispatcher = createBackDispatcher();
    dispatcher.register("non-home-tab", makeReg());
    dispatcher.register("nav-stack", makeReg());
    dispatcher.register("bottom-sheet", makeReg({ isActive: () => false }));
    dispatcher.register("modal-dialog", makeReg());
    expect(dispatcher.activeLayers()).toEqual(["modal-dialog", "nav-stack", "non-home-tab"]);
  });

  it("removes a registration on unsubscribe, leaving siblings intact", () => {
    const dispatcher = createBackDispatcher();
    const keep = makeReg({ onBack: () => true });
    const first = makeReg();
    const removeFirst = dispatcher.register("search-active", first);
    const removeKeep = dispatcher.register("search-active", keep);

    removeFirst();
    removeFirst();
    expect(dispatcher.activeLayers()).toEqual(["search-active"]);
    expect(dispatcher.dispatchPress()).toEqual({ layer: "search-active", handled: true });
    expect(first.calls).toBe(0);
    expect(keep.calls).toBe(1);

    removeKeep();
    expect(dispatcher.activeLayers()).toEqual([]);
    expect(dispatcher.dispatchPress()).toEqual({ layer: "exit-app", handled: false });
  });

  it("falls back to exit-app after the last registration is removed", () => {
    const dispatcher = createBackDispatcher();
    const unsubscribe = dispatcher.register("popover", makeReg());
    expect(dispatcher.activeLayers()).toEqual(["popover"]);
    unsubscribe();
    expect(dispatcher.activeLayers()).toEqual([]);
    expect(dispatcher.dispatchPress()).toEqual({ layer: "exit-app", handled: false });
  });
});

describe("createBackDispatcher predictive back progress", () => {
  const progressEvents: Array<{ layer: BackLayer; event: BackProgressEvent }> = [];

  beforeEach(() => {
    progressEvents.length = 0;
  });

  function trackedReg(layer: BackLayer): BackLayerRegistration {
    return {
      isActive: () => true,
      onBack: () => true,
      onProgress: (event) => {
        progressEvents.push({ layer, event });
      },
    };
  }

  it("targets only the top-most gesture-dismissible active layer", () => {
    progressEvents.length = 0;
    const dispatcher = createBackDispatcher();
    let bottomSheetActive = true;
    let nowPlayingActive = true;

    dispatcher.register("modal-dialog", trackedReg("modal-dialog"));
    dispatcher.register("bottom-sheet", {
      isActive: () => bottomSheetActive,
      onBack: () => true,
      onProgress: (event) => progressEvents.push({ layer: "bottom-sheet", event }),
    });
    dispatcher.register("now-playing-overlay", {
      isActive: () => nowPlayingActive,
      onBack: () => true,
      onProgress: (event) => progressEvents.push({ layer: "now-playing-overlay", event }),
    });
    dispatcher.register("nav-stack", trackedReg("nav-stack"));

    const event: BackProgressEvent = { phase: "move", progress: 0.4, edge: "left" };
    expect(dispatcher.dispatchProgress(event)).toBe("bottom-sheet");
    expect(progressEvents).toEqual([{ layer: "bottom-sheet", event }]);

    progressEvents.length = 0;
    bottomSheetActive = false;
    expect(dispatcher.dispatchProgress(event)).toBe("now-playing-overlay");
    expect(progressEvents).toEqual([{ layer: "now-playing-overlay", event }]);

    progressEvents.length = 0;
    nowPlayingActive = false;
    expect(dispatcher.dispatchProgress(event)).toBe("nav-stack");
    expect(progressEvents).toEqual([{ layer: "nav-stack", event }]);
  });

  it("ignores non-dismissible layers and returns null when no gesture layer is active", () => {
    const dispatcher = createBackDispatcher();
    for (const layer of ["modal-dialog", "popover", "search-active", "non-home-tab"] as const) {
      dispatcher.register(layer, trackedReg(layer));
    }
    expect(dispatcher.dispatchProgress({ phase: "start", progress: 0 })).toBeNull();
    expect(progressEvents).toEqual([]);
  });

  it("clamps progress into [0, 1] and maps non-finite values to 0", () => {
    const received: number[] = [];
    const dispatcher = createBackDispatcher();
    dispatcher.register("nav-stack", {
      isActive: () => true,
      onBack: () => true,
      onProgress: (event) => received.push(event.progress),
    });

    for (const [input, expected] of [
      [-0.5, 0],
      [0, 0],
      [0.42, 0.42],
      [1, 1],
      [1.8, 1],
      [Number.NaN, 0],
      [Number.POSITIVE_INFINITY, 0],
      [Number.NEGATIVE_INFINITY, 0],
    ] as const) {
      expect(dispatcher.dispatchProgress({ phase: "move", progress: input })).toBe("nav-stack");
      expect(received.at(-1)).toBe(expected);
    }
  });

  it("resets progress to 0 on cancel and preserves phase and edge", () => {
    const received: BackProgressEvent[] = [];
    const dispatcher = createBackDispatcher();
    dispatcher.register("bottom-sheet", {
      isActive: () => true,
      onBack: () => true,
      onProgress: (event) => received.push(event),
    });

    expect(dispatcher.dispatchProgress({ phase: "move", progress: 0.8, edge: "right" })).toBe(
      "bottom-sheet",
    );
    expect(dispatcher.dispatchProgress({ phase: "cancel", progress: 0.8, edge: "right" })).toBe(
      "bottom-sheet",
    );
    expect(dispatcher.dispatchProgress({ phase: "cancel", progress: Number.NaN })).toBe(
      "bottom-sheet",
    );

    expect(received).toEqual([
      { phase: "move", progress: 0.8, edge: "right" },
      { phase: "cancel", progress: 0, edge: "right" },
      { phase: "cancel", progress: 0 },
    ]);
  });

  it("still targets an active layer whose registration has no onProgress callback", () => {
    const dispatcher = createBackDispatcher();
    dispatcher.register("now-playing-overlay", { isActive: () => true, onBack: () => true });
    expect(dispatcher.dispatchProgress({ phase: "start", progress: 0 })).toBe(
      "now-playing-overlay",
    );
  });

  it("skips inactive gesture layers and prefers the most recent active handler", () => {
    const received: string[] = [];
    const dispatcher = createBackDispatcher();
    dispatcher.register("now-playing-overlay", {
      isActive: () => false,
      onBack: () => true,
      onProgress: () => received.push("inactive"),
    });
    dispatcher.register("nav-stack", {
      isActive: () => true,
      onBack: () => true,
      onProgress: () => received.push("older"),
    });
    dispatcher.register("nav-stack", {
      isActive: () => true,
      onBack: () => true,
      onProgress: () => received.push("newer"),
    });
    expect(dispatcher.dispatchProgress({ phase: "move", progress: 0.3 })).toBe("nav-stack");
    expect(received).toEqual(["newer"]);
  });
});

describe("bindNshBackHandler", () => {
  it("wires press and progress on Android and returns a no-op-safe unsubscribe", () => {
    const dispatcher = createBackDispatcher();
    let sheetActive = true;
    const progress: number[] = [];
    dispatcher.register("bottom-sheet", {
      isActive: () => sheetActive,
      onBack: () => {
        sheetActive = false;
        return true;
      },
      onProgress: (event) => progress.push(event.progress),
    });
    const handler = new FakeBackHandler();

    const unsubscribe = bindNshBackHandler(handler, dispatcher, "android");
    expect(handler.pressListeners).toHaveLength(1);
    expect(handler.progressListeners).toHaveLength(1);

    handler.progressListeners[0]!({ phase: "move", progress: 1.5 });
    expect(progress).toEqual([1]);
    expect(handler.pressListeners[0]!()).toBe(true);
    expect(sheetActive).toBe(false);
    expect(handler.pressListeners[0]!()).toBe(false);

    unsubscribe();
    expect(handler.offCalls).toEqual(["press", "progress"]);
  });

  it("is a no-op for non-Android OSes", () => {
    const oses: TargetOs[] = ["ios", "macos", "windows", "linux", "web"];
    for (const os of oses) {
      const dispatcher = createBackDispatcher();
      let pressed = false;
      dispatcher.register("nav-stack", {
        isActive: () => true,
        onBack: () => {
          pressed = true;
          return true;
        },
      });
      const handler = new FakeBackHandler();
      const unsubscribe = bindNshBackHandler(handler, dispatcher, os);
      expect(handler.pressListeners).toEqual([]);
      expect(handler.progressListeners).toEqual([]);
      expect(() => unsubscribe()).not.toThrow();
      expect(pressed).toBe(false);
    }
  });

  it("handles a missing back handler on Android without throwing", () => {
    const dispatcher = createBackDispatcher();
    for (const handler of [null, undefined]) {
      const unsubscribe = bindNshBackHandler(handler, dispatcher, "android");
      expect(typeof unsubscribe).toBe("function");
      expect(() => unsubscribe()).not.toThrow();
    }
  });
});

describe("createNshPlatformProvider", () => {
  it("returns a safe empty snapshot for a minimal runtime", () => {
    const provider = createNshPlatformProvider({});
    expect(provider()).toEqual({ tabBarAvailable: false });
    expect(() => provider()).not.toThrow();
  });

  it("maps a full runtime surface into a partial snapshot", () => {
    const runtime: NshRuntimeLike = {
      platform: { os: "android", version: "14", idiom: "phone", catalyst: false },
      windowSize: () => ({ width: 412, height: 915 }),
      safeAreaInsets: () => ({ top: 24, bottom: 16, left: 0, right: 0 }),
      keyboardFrame: () => ({ height: 320, duration: 250 }),
      colorScheme: () => "dark",
      fontScale: () => 1.15,
      pixelRatio: () => 2.75,
      reducedMotion: () => true,
      reducedTransparency: () => false,
    };
    const mobile: NshMobileLike = { isAvailable: true };
    const provider = createNshPlatformProvider(runtime, mobile);
    expect(provider()).toEqual({
      os: "android",
      version: "14",
      idiom: "phone",
      catalyst: false,
      viewport: { width: 412, height: 915 },
      safeArea: { top: 24, bottom: 16, left: 0, right: 0 },
      keyboard: { height: 320, duration: 250 },
      colorScheme: "dark",
      fontScale: 1.15,
      pixelRatio: 2.75,
      reducedMotion: true,
      reducedTransparency: false,
      tabBarAvailable: true,
    });
  });

  it("is lazy and re-reads accessors on every call", () => {
    let calls = 0;
    let width = 800;
    const provider = createNshPlatformProvider({
      windowSize: () => {
        calls += 1;
        return { width, height: 600 };
      },
    });
    expect(calls).toBe(0);
    expect(provider().viewport).toEqual({ width: 800, height: 600 });
    expect(calls).toBe(1);
    width = 1024;
    expect(provider().viewport).toEqual({ width: 1024, height: 600 });
    expect(calls).toBe(2);
  });

  it("fills partial geometry with safe defaults", () => {
    const provider = createNshPlatformProvider({
      windowSize: () => ({ width: 390 }),
      safeAreaInsets: () => ({ top: 44 }),
      keyboardFrame: () => ({ height: 300 }),
    });
    const snapshot = provider();
    expect(snapshot.viewport).toEqual({ width: 390, height: 800 });
    expect(snapshot.safeArea).toEqual({ top: 44, right: 0, bottom: 0, left: 0 });
    expect(snapshot.keyboard).toEqual({ height: 300, duration: 0 });
  });

  it("ignores invalid enum values and non-positive numeric values", () => {
    const provider = createNshPlatformProvider({
      platform: { os: "beos", version: 42 as unknown as string, idiom: "watch", catalyst: "yes" as unknown as boolean },
      colorScheme: () => "sepia",
      fontScale: () => 0,
      pixelRatio: () => Number.NaN,
      reducedMotion: () => "true" as unknown as boolean,
      reducedTransparency: () => undefined as unknown as boolean,
    });
    expect(provider()).toEqual({ tabBarAvailable: false });
  });

  it("drops accessors that throw or return malformed geometry", () => {
    const provider = createNshPlatformProvider({
      windowSize: () => null as unknown as { width: number; height: number },
      safeAreaInsets: () => {
        throw new Error("native insets unavailable");
      },
      keyboardFrame: () => ({ height: -10, duration: Number.NaN }),
      fontScale: () => {
        throw new Error("no font scale");
      },
      reducedMotion: () => true,
    });
    const snapshot = provider();
    expect(snapshot.viewport).toBeUndefined();
    expect(snapshot.safeArea).toBeUndefined();
    expect(snapshot.keyboard).toEqual({ height: 0, duration: 0 });
    expect(snapshot.fontScale).toBeUndefined();
    expect(snapshot.reducedMotion).toBe(true);
    expect(snapshot.tabBarAvailable).toBe(false);
  });

  it("reads mobile.isAvailable strictly as a boolean", () => {
    const baseRuntime: NshRuntimeLike = {};
    expect(createNshPlatformProvider(baseRuntime)().tabBarAvailable).toBe(false);
    expect(createNshPlatformProvider(baseRuntime, {})().tabBarAvailable).toBe(false);
    expect(createNshPlatformProvider(baseRuntime, { isAvailable: false })().tabBarAvailable).toBe(
      false,
    );
    expect(
      createNshPlatformProvider(baseRuntime, { isAvailable: "true" as unknown as boolean })()
        .tabBarAvailable,
    ).toBe(false);
    expect(createNshPlatformProvider(baseRuntime, { isAvailable: true })().tabBarAvailable).toBe(
      true,
    );
  });

  it("reads platform fields defensively when partial or missing", () => {
    const classic = createNshPlatformProvider({ platform: {} })();
    expect(classic).toEqual({ tabBarAvailable: false });
    const iso = createNshPlatformProvider({
      platform: { os: "ios", idiom: "pad" },
    })();
    expect(iso).toEqual({ os: "ios", idiom: "pad", tabBarAvailable: false });
  });

  it("forwards a boolean platform.desktop and ignores non-boolean values", () => {
    expect(createNshPlatformProvider({ platform: { desktop: false } })()).toEqual({
      desktop: false,
      tabBarAvailable: false,
    });
    expect(createNshPlatformProvider({ platform: { desktop: true } })()).toEqual({
      desktop: true,
      tabBarAvailable: false,
    });
    expect(
      createNshPlatformProvider({
        platform: { desktop: "yes" as unknown as boolean },
      })(),
    ).toEqual({ tabBarAvailable: false });
    expect(
      createNshPlatformProvider({
        platform: { desktop: 0 as unknown as boolean },
      })(),
    ).toEqual({ tabBarAvailable: false });
  });

  it("android phone provider yields mobile, non-desktop, bottom-tabs after normalization", () => {
    configurePlatformProvider(createNshPlatformProvider({ platform: { os: "android", idiom: "phone" } }));
    const snapshot = getPlatformSnapshot();
    const caps = detectPlatformCapabilities(snapshot);
    expect(snapshot.desktop).toBe(false);
    expect(caps.isMobile).toBe(true);
    expect(caps.isDesktop).toBe(false);
    expect(resolveNavigationChrome(snapshot)).toBe("bottom-tabs");
  });
});

describe("NSH adapter bottom-nav safe area and keyboard avoidance", () => {
  it("android phone runtime with a native tab bar absorbs the gesture bar and resolves bottom-tabs", () => {
    const runtime: NshRuntimeLike = {
      platform: { os: "android", version: "15", idiom: "phone" },
      windowSize: () => ({ width: 412, height: 915 }),
      safeAreaInsets: () => ({ top: 24, right: 0, bottom: 24, left: 0 }),
      keyboardFrame: () => ({ height: 320, duration: 0.25 }),
    };
    configurePlatformProvider(
      createNshPlatformProvider(runtime, { isAvailable: true }),
    );
    const snap = getPlatformSnapshot();
    const caps = detectPlatformCapabilities(snap);

    expect(snap.desktop).toBe(false);
    expect(caps.isMobile).toBe(true);
    expect(caps.hasNativeTabBar).toBe(true);
    expect(resolveNavigationChrome(snap)).toBe("bottom-tabs");

    const layout = resolveSafeAreaLayout(snap, 0, caps.hasNativeTabBar);
    expect(layout.contentTop).toBe(24);
    expect(layout.contentBottom).toBe(0);
    expect(layout.topBarHeight).toBe(56);

    const avoidance = computeKeyboardAvoidance(snap.safeArea, snap.keyboard, caps.isMobile);
    expect(avoidance.visible).toBe(true);
    expect(avoidance.keyboardHeight).toBe(320);
    expect(avoidance.bottomClearance).toBe(320);
    expect(avoidance.keyboardLift).toBe(296);
    expect(avoidance.durationMs).toBe(250);
    expect(avoidance.hideFloatingDock).toBe(true);
  });

  it("iOS phone runtime without a native tab bar resolves bottom-tabs chrome but keeps the inset", () => {
    const runtime: NshRuntimeLike = {
      platform: { os: "ios", version: "26.0", idiom: "phone" },
      windowSize: () => ({ width: 393, height: 852 }),
      safeAreaInsets: () => ({ top: 59, right: 0, bottom: 34, left: 0 }),
      keyboardFrame: () => ({ height: 0, duration: 0 }),
    };
    configurePlatformProvider(createNshPlatformProvider(runtime));
    const snap = getPlatformSnapshot();
    const caps = detectPlatformCapabilities(snap);

    expect(snap.tabBarAvailable).toBe(false);
    expect(caps.hasNativeTabBar).toBe(false);
    expect(resolveNavigationChrome(snap)).toBe("bottom-tabs");

    const kept = resolveSafeAreaLayout(snap, 0, caps.hasNativeTabBar);
    expect(kept.contentTop).toBe(59);
    expect(kept.contentBottom).toBe(34);
    expect(kept.sidebarTopPadding).toBe(59);

    const avoidance = computeKeyboardAvoidance(snap.safeArea, snap.keyboard, caps.isMobile);
    expect(avoidance.visible).toBe(false);
    expect(avoidance.keyboardLift).toBe(0);
    expect(avoidance.bottomClearance).toBe(34);

    configurePlatformProvider(
      createNshPlatformProvider(runtime, { isAvailable: true }),
    );
    const withBar = getPlatformSnapshot();
    const capsWithBar = detectPlatformCapabilities(withBar);
    expect(capsWithBar.hasNativeTabBar).toBe(true);
    expect(resolveSafeAreaLayout(withBar, 0, capsWithBar.hasNativeTabBar).contentBottom).toBe(0);
  });

  it("re-reads safe-area and keyboard accessors so state changes survive normalization", () => {
    let safeBottom = 34;
    let keyboardHeight = 0;
    let keyboardDuration = 0;
    const provider = createNshPlatformProvider({
      platform: { os: "ios", version: "26.0", idiom: "phone" },
      windowSize: () => ({ width: 393, height: 852 }),
      safeAreaInsets: () => ({ top: 59, bottom: safeBottom }),
      keyboardFrame: () => ({ height: keyboardHeight, duration: keyboardDuration }),
    });
    configurePlatformProvider(provider);

    const hidden = getPlatformSnapshot();
    expect(hidden.safeArea).toEqual({ top: 59, right: 0, bottom: 34, left: 0 });
    expect(hidden.keyboard).toEqual({ height: 0, duration: 0 });
    expect(
      computeKeyboardAvoidance(hidden.safeArea, hidden.keyboard, true).hideFloatingDock,
    ).toBe(false);

    safeBottom = 21;
    keyboardHeight = 291;
    keyboardDuration = 0.3;
    const shown = getPlatformSnapshot();
    expect(shown.safeArea.bottom).toBe(21);
    expect(shown.keyboard).toEqual({ height: 291, duration: 0.3 });
    const avoidance = computeKeyboardAvoidance(shown.safeArea, shown.keyboard, true);
    expect(avoidance.keyboardLift).toBe(270);
    expect(avoidance.bottomClearance).toBe(291);
    expect(avoidance.durationMs).toBe(300);
    expect(avoidance.hideFloatingDock).toBe(true);
  });

  it("sanitizes malformed safe-area and keyboard payloads into safe zeros", () => {
    const provider = createNshPlatformProvider({
      platform: { os: "android", version: "35", idiom: "phone" },
      safeAreaInsets: () => ({
        top: Number.NaN,
        right: -12,
        bottom: Number.NEGATIVE_INFINITY,
        left: "4" as unknown as number,
      }),
      keyboardFrame: () => ({ height: -100, duration: Number.NaN }),
    });
    configurePlatformProvider(provider);
    const snap = getPlatformSnapshot();
    expect(snap.safeArea).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
    expect(snap.keyboard).toEqual({ height: 0, duration: 0 });
    const avoidance = computeKeyboardAvoidance(snap.safeArea, snap.keyboard, true);
    expect(avoidance).toEqual({
      visible: false,
      keyboardHeight: 0,
      bottomClearance: 0,
      keyboardLift: 0,
      durationMs: 0,
      hideFloatingDock: false,
    });
  });

  it("desktop runtimes never hide the floating dock and never absorb bottom insets", () => {
    const provider = createNshPlatformProvider(
      {
        platform: { os: "macos", version: "26.0", idiom: "mac", desktop: true },
        windowSize: () => ({ width: 1280, height: 800 }),
        safeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
        keyboardFrame: () => ({ height: 240, duration: 0.2 }),
      },
      { isAvailable: true },
    );
    configurePlatformProvider(provider);
    const snap: PlatformSnapshot = getPlatformSnapshot();
    const caps = detectPlatformCapabilities(snap);
    expect(snap.os).toBe("macos");
    expect(snap.idiom).toBe("mac");
    expect(caps.isMobile).toBe(false);
    expect(caps.hasNativeTabBar).toBe(false);
    expect(resolveNavigationChrome(snap)).toBe("sidebar");

    const avoidance = computeKeyboardAvoidance(snap.safeArea, snap.keyboard, caps.isMobile);
    expect(avoidance.visible).toBe(true);
    expect(avoidance.keyboardLift).toBe(240);
    expect(avoidance.hideFloatingDock).toBe(false);

    const layout = resolveSafeAreaLayout(snap, 0, caps.hasNativeTabBar);
    expect(layout.contentBottom).toBe(0);
    expect(layout.sidebarTopPadding).toBe(48);
    expect(layout.topBarHeight).toBe(54);
  });

  it("android runtime with desktop=true needs the native tab bar to resolve bottom-tabs", () => {
    const runtime: NshRuntimeLike = {
      platform: { os: "android", version: "35", idiom: "phone", desktop: true },
      windowSize: () => ({ width: 390, height: 844 }),
      safeAreaInsets: () => ({ top: 24, bottom: 24 }),
      keyboardFrame: () => ({ height: 300, duration: 0.2 }),
    };

    configurePlatformProvider(createNshPlatformProvider(runtime));
    const withoutBar = getPlatformSnapshot();
    expect(withoutBar.desktop).toBe(true);
    expect(detectPlatformCapabilities(withoutBar).isMobile).toBe(false);
    expect(resolveNavigationChrome(withoutBar)).toBe("compact-bar");

    configurePlatformProvider(createNshPlatformProvider(runtime, { isAvailable: true }));
    const withBar = getPlatformSnapshot();
    const caps = detectPlatformCapabilities(withBar);
    expect(caps.isMobile).toBe(false);
    expect(caps.hasNativeTabBar).toBe(true);
    expect(resolveNavigationChrome(withBar)).toBe("compact-bar");
    expect(resolveNavigationChrome(withBar, caps.hasNativeTabBar)).toBe("bottom-tabs");
    expect(
      computeKeyboardAvoidance(withBar.safeArea, withBar.keyboard, caps.isMobile)
        .hideFloatingDock,
    ).toBe(false);
  });
});


describe("mobile full gesture-back precedence stack", () => {
  function mountFullMobileStack() {
    const dispatcher = createBackDispatcher();
    const active = new Map<BackLayer, boolean>();
    const pressOrder: BackLayer[] = [];
    const progress: Array<{ layer: BackLayer; event: BackProgressEvent }> = [];
    const onProgress = (layer: BackLayer, event: BackProgressEvent) => {
      progress.push({ layer, event });
    };
    const register = (layer: Exclude<BackLayer, "exit-app">) => {
      active.set(layer, true);
      dispatcher.register(layer, {
        isActive: () => active.get(layer) === true,
        onBack: () => {
          pressOrder.push(layer);
          active.set(layer, false);
          return true;
        },
        onProgress: (event) => onProgress(layer, event),
      });
    };
    for (const layer of REGISTERABLE_LAYERS) register(layer);
    const handler = new FakeBackHandler();
    const unsubscribe = bindNshBackHandler(handler, dispatcher, "android");
    const sendProgress = (event: BackProgressEvent) => {
      for (const listener of handler.progressListeners) listener(event);
    };
    return { dispatcher, active, pressOrder, progress, handler, unsubscribe, sendProgress };
  }

  it("unwinds every layer top-to-bottom through the bound Android handler, then delegates exit", () => {
    const { dispatcher, pressOrder, handler, unsubscribe } = mountFullMobileStack();

    expect(handler.pressListeners).toHaveLength(1);
    expect(dispatcher.activeLayers()).toEqual([...REGISTERABLE_LAYERS]);

    for (const layer of REGISTERABLE_LAYERS) {
      expect(dispatcher.activeLayers()[0]).toBe(layer);
      expect(handler.pressListeners[0]!()).toBe(true);
    }
    expect(pressOrder).toEqual([...REGISTERABLE_LAYERS]);
    expect(dispatcher.activeLayers()).toEqual([]);

    // Nothing left in the stack: the handler declines so Android runs the exit gesture.
    expect(handler.pressListeners[0]!()).toBe(false);
    expect(pressOrder).toEqual([...REGISTERABLE_LAYERS]);
    unsubscribe();
  });

  it("routes predictive back progress to the top gesture-dismissible layer only", () => {
    const { dispatcher, active, progress, handler, sendProgress, unsubscribe } =
      mountFullMobileStack();

    expect(handler.progressListeners).toHaveLength(1);

    // Non-dismissible layers stay mounted above the gesture stack but never claim progress.
    for (const layer of ["modal-dialog", "popover", "search-active"] as const) {
      active.set(layer, false);
    }

    // Only bottom-sheet, now-playing-overlay and nav-stack claim gesture progress.
    for (const expectedLayer of ["bottom-sheet", "now-playing-overlay", "nav-stack"] as const) {
      progress.length = 0;
      const start: BackProgressEvent = { phase: "start", progress: 0, edge: "left" };
      const move: BackProgressEvent = { phase: "move", progress: 0.55, edge: "left" };
      const cancel: BackProgressEvent = { phase: "cancel", progress: 0.55, edge: "left" };
      sendProgress(start);
      sendProgress(move);
      sendProgress(cancel);
      expect(progress).toEqual([
        { layer: expectedLayer, event: start },
        { layer: expectedLayer, event: move },
        { layer: expectedLayer, event: { phase: "cancel", progress: 0, edge: "left" } },
      ]);
      // A cancelled gesture does not pop the layer.
      expect(dispatcher.activeLayers()[0]).toBe(expectedLayer);
      // Complete the gesture with a signed-off press and drop this layer.
      expect(dispatcher.dispatchPress()).toEqual({ layer: expectedLayer, handled: true });
    }

    // Only the non-dismissible non-home-tab layer is left and never claims gesture progress.
    progress.length = 0;
    sendProgress({ phase: "move", progress: 0.9 });
    expect(progress).toEqual([]);
    expect(dispatcher.activeLayers()).toEqual(["non-home-tab"]);
    unsubscribe();
  });

  it("clamps predictive progress from the bound handler and ignores cancelled edge state", () => {
    const { progress, sendProgress, unsubscribe } = mountFullMobileStack();
    sendProgress({ phase: "move", progress: 2.5, edge: "right" });
    sendProgress({ phase: "move", progress: -1 });
    sendProgress({ phase: "move", progress: Number.NaN });
    expect(progress.map(({ layer, event }) => [layer, event.progress])).toEqual([
      ["bottom-sheet", 1],
      ["bottom-sheet", 0],
      ["bottom-sheet", 0],
    ]);
    unsubscribe();
  });
});

describe("desktop Escape dismissal parity", () => {
  const DESKTOP_OSES: readonly TargetOs[] = ["macos", "windows", "linux"];

  function pressDesktopEscape(
    dispatcher: BackDispatcher,
    input: { isTextInputFocused?: boolean; meta?: boolean; ctrl?: boolean; alt?: boolean } = {},
  ) {
    const action = resolveShortcut({ key: "Escape", ...input });
    if (action !== "dismiss_overlay") return { action, result: null };
    return { action, result: dispatcher.dispatchPress() };
  }

  it("binds no native back handler on desktop OSes while Escape resolves to dismiss_overlay", () => {
    for (const os of DESKTOP_OSES) {
      const dispatcher = createBackDispatcher();
      let called = 0;
      dispatcher.register("modal-dialog", {
        isActive: () => true,
        onBack: () => {
          called += 1;
          return true;
        },
      });
      const handler = new FakeBackHandler();
      const unsubscribe = bindNshBackHandler(handler, dispatcher, os);
      expect(handler.pressListeners).toEqual([]);
      expect(handler.progressListeners).toEqual([]);

      for (const input of [
        {},
        { isTextInputFocused: true },
        { meta: true, alt: true },
        { ctrl: true, isTextInputFocused: true },
      ]) {
        const { action, result } = pressDesktopEscape(dispatcher, input);
        expect(action).toBe("dismiss_overlay");
        expect(result).toEqual({ layer: "modal-dialog", handled: true });
      }
      expect(called).toBe(4);
      unsubscribe();
    }
  });

  it("walks the full precedence stack on Escape and stays unhandled at the root", () => {
    const dispatcher = createBackDispatcher();
    const active = new Set<BackLayer>(REGISTERABLE_LAYERS);
    const order: BackLayer[] = [];
    for (const layer of REGISTERABLE_LAYERS) {
      dispatcher.register(layer, {
        isActive: () => active.has(layer),
        onBack: () => {
          order.push(layer);
          active.delete(layer);
          return true;
        },
      });
    }

    for (const layer of REGISTERABLE_LAYERS) {
      const { action, result } = pressDesktopEscape(dispatcher);
      expect(action).toBe("dismiss_overlay");
      expect(result).toEqual({ layer, handled: true });
    }
    expect(order).toEqual([...REGISTERABLE_LAYERS]);

    // Escape at the root must never trap or quit the desktop app.
    const atRoot = pressDesktopEscape(dispatcher);
    expect(atRoot).toEqual({ action: "dismiss_overlay", result: { layer: "exit-app", handled: false } });
  });

  it("only claims Escape from the top active layer even when lower layers stay registered", () => {
    const dispatcher = createBackDispatcher();
    const calls: BackLayer[] = [];
    let sheetOpen = true;
    dispatcher.register("bottom-sheet", {
      isActive: () => sheetOpen,
      onBack: () => {
        calls.push("bottom-sheet");
        sheetOpen = false;
        return true;
      },
    });
    dispatcher.register("nav-stack", {
      isActive: () => true,
      onBack: () => {
        calls.push("nav-stack");
        return true;
      },
    });

    expect(pressDesktopEscape(dispatcher).result).toEqual({ layer: "bottom-sheet", handled: true });
    expect(pressDesktopEscape(dispatcher).result).toEqual({ layer: "nav-stack", handled: true });
    expect(calls).toEqual(["bottom-sheet", "nav-stack"]);
  });

  it("falls through declining desktop layers on Escape to the next active handler", () => {
    const dispatcher = createBackDispatcher();
    const calls: string[] = [];
    dispatcher.register("popover", {
      isActive: () => true,
      onBack: () => {
        calls.push("popover:decline");
        return false;
      },
    });
    dispatcher.register("search-active", {
      isActive: () => true,
      onBack: () => {
        calls.push("search-active");
        return undefined;
      },
    });
    dispatcher.register("nav-stack", {
      isActive: () => true,
      onBack: () => {
        calls.push("nav-stack");
        return true;
      },
    });
    expect(pressDesktopEscape(dispatcher).result).toEqual({ layer: "search-active", handled: true });
    expect(calls).toEqual(["popover:decline", "search-active"]);
  });

  it("reports desktop capabilities without mobile gesture binding for macos", () => {
    configurePlatformProvider(
      createNshPlatformProvider({
        platform: { os: "macos", version: "26.0", idiom: "mac", desktop: true },
        windowSize: () => ({ width: 1280, height: 800 }),
      }),
    );
    const snap = getPlatformSnapshot();
    const caps = detectPlatformCapabilities(snap);
    expect(caps.isMobile).toBe(false);
    const dispatcher = createBackDispatcher();
    dispatcher.register("popover", makeReg({ onBack: () => true }));
    const handler = new FakeBackHandler();
    bindNshBackHandler(handler, dispatcher, snap.os ?? "macos");
    expect(handler.pressListeners).toEqual([]);
    expect(pressDesktopEscape(dispatcher).result).toEqual({ layer: "popover", handled: true });
  });
});

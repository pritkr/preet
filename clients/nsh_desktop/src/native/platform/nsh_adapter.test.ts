import { describe, expect, test } from "bun:test";
import {
  createNshHapticsController,
  createNshPlatformProvider,
  type NshRuntimeLike,
} from "./nsh_adapter";

describe("createNshPlatformProvider defensive hardening", () => {
  test("never throws for null, undefined, or non-object runtimes", () => {
    for (const bad of [null, undefined, 42, "nsh"]) {
      const provider = createNshPlatformProvider(
        bad as unknown as NshRuntimeLike,
        { isAvailable: true },
      );
      expect(() => provider()).not.toThrow();
      expect(provider()).toEqual({ tabBarAvailable: true });
    }
  });

  test("survives a throwing runtime.platform getter", () => {
    const hostile = {
      get platform(): never {
        throw new Error("platform getter exploded");
      },
      safeAreaInsets: () => ({ top: 24, bottom: 20, left: 0, right: 0 }),
    };
    const provider = createNshPlatformProvider(hostile as unknown as NshRuntimeLike);
    expect(() => provider()).not.toThrow();
    expect(provider().safeArea).toEqual({ top: 24, right: 0, bottom: 20, left: 0 });
    expect(provider().os).toBeUndefined();
  });

  test("sanitizes invalid gesture-bar and keyboard frames", () => {
    const runtime: NshRuntimeLike = {
      platform: { os: "android", idiom: "phone", desktop: false },
      safeAreaInsets: () => ({ top: 28, right: -4, bottom: Number.NaN, left: Number.POSITIVE_INFINITY }),
      keyboardFrame: () => ({ height: -120, duration: Number.NaN }),
    };
    const snap = createNshPlatformProvider(runtime)();
    expect(snap.safeArea).toEqual({ top: 28, right: 0, bottom: 0, left: 0 });
    expect(snap.keyboard).toEqual({ height: 0, duration: 0 });
  });
});

describe("createNshHapticsController defensive hardening", () => {
  test("is a silent no-op for non-object runtimes", () => {
    for (const bad of [null, undefined, 0, "host"]) {
      const controller = createNshHapticsController(bad as unknown as NshRuntimeLike);
      expect(() => controller.trigger("selection")).not.toThrow();
    }
  });
});

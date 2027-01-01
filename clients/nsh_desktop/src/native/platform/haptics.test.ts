import { describe, expect, it } from "bun:test";
import {
  createHapticsController,
  DEFAULT_HAPTICS_MIN_INTERVAL_MS,
  didCrossUnityDetent,
  NOOP_HAPTICS_CONTROLLER,
  type NshHapticsHostLike,
  type PreetHapticEvent,
} from "./haptics";
import { createNshHapticsController, type NshRuntimeLike } from "./nsh_adapter";

const ALL_EVENTS: readonly PreetHapticEvent[] = [
  "selection",
  "detent",
  "success",
  "warning",
  "impact_light",
  "impact_medium",
];

describe("NOOP_HAPTICS_CONTROLLER", () => {
  it("is silent and never throws for every event", () => {
    for (const event of ALL_EVENTS) {
      expect(() => NOOP_HAPTICS_CONTROLLER.trigger(event)).not.toThrow();
    }
  });
});

describe("createHapticsController guards", () => {
  it("is a no-op when host is missing or null", () => {
    const absent = createHapticsController();
    const explicitNull = createHapticsController({ host: null });
    for (const event of ALL_EVENTS) {
      expect(() => absent.trigger(event)).not.toThrow();
      expect(() => explicitNull.trigger(event)).not.toThrow();
    }
  });

  it("swallows throwing host trigger", () => {
    let calls = 0;
    const host: NshHapticsHostLike = {
      trigger: () => {
        calls += 1;
        throw new Error("native haptic bridge exploded");
      },
    };
    const controller = createHapticsController({ host, minIntervalMs: 0 });
    for (const event of ALL_EVENTS) {
      expect(() => controller.trigger(event)).not.toThrow();
    }
    expect(calls).toBe(ALL_EVENTS.length);
  });

  it("swallows throwing fallback host methods", () => {
    const host: NshHapticsHostLike = {
      selection: () => {
        throw new Error("selection bridge exploded");
      },
      impact: () => {
        throw new Error("impact bridge exploded");
      },
      notification: () => {
        throw new Error("notification bridge exploded");
      },
    };
    const controller = createHapticsController({ host });
    for (const event of ALL_EVENTS) {
      expect(() => controller.trigger(event)).not.toThrow();
    }
  });

  it("no-ops events when fallback host exposes none of the matching methods", () => {
    const host: NshHapticsHostLike = {};
    const controller = createHapticsController({ host });
    for (const event of ALL_EVENTS) {
      expect(() => controller.trigger(event)).not.toThrow();
    }
    const partial: NshHapticsHostLike = {
      notification: () => {
        throw new Error("should not be reached for selection");
      },
    };
    const partialController = createHapticsController({ host: partial });
    expect(() => partialController.trigger("selection")).not.toThrow();
    expect(() => partialController.trigger("impact_light")).not.toThrow();
  });

  it("respects static reducedMotion: true", () => {
    let calls = 0;
    const controller = createHapticsController({
      host: { trigger: () => (calls += 1) },
      reducedMotion: true,
    });
    for (const event of ALL_EVENTS) controller.trigger(event);
    expect(calls).toBe(0);
  });

  it("respects dynamic reducedMotion getter and re-reads each trigger", () => {
    let reduced = true;
    let calls = 0;
    const controller = createHapticsController({
      host: { trigger: () => (calls += 1) },
      reducedMotion: () => reduced,
    });
    controller.trigger("selection");
    expect(calls).toBe(0);
    reduced = false;
    controller.trigger("selection");
    expect(calls).toBe(1);
    reduced = true;
    controller.trigger("selection");
    expect(calls).toBe(1);
  });

  it("respects static enabled: false", () => {
    let calls = 0;
    const controller = createHapticsController({
      host: { trigger: () => (calls += 1) },
      enabled: false,
    });
    for (const event of ALL_EVENTS) controller.trigger(event);
    expect(calls).toBe(0);
  });

  it("respects dynamic enabled getter and re-reads each trigger", () => {
    let enabled = false;
    let calls = 0;
    const controller = createHapticsController({
      host: { trigger: () => (calls += 1) },
      enabled: () => enabled,
    });
    controller.trigger("selection");
    expect(calls).toBe(0);
    enabled = true;
    controller.trigger("selection");
    expect(calls).toBe(1);
    enabled = false;
    controller.trigger("selection");
    expect(calls).toBe(1);
  });

  it("treats a throwing enabled/reducedMotion getter as its default", () => {
    let calls = 0;
    const host: NshHapticsHostLike = { trigger: () => (calls += 1) };
    const enabledThrows = createHapticsController({
      host,
      enabled: () => {
        throw new Error("no enabled flag");
      },
    });
    enabledThrows.trigger("selection");
    expect(calls).toBe(1);

    const reducedThrows = createHapticsController({
      host,
      reducedMotion: () => {
        throw new Error("no reduced motion flag");
      },
    });
    reducedThrows.trigger("selection");
    expect(calls).toBe(2);
  });
});

describe("createHapticsController event dispatch", () => {
  it("prefers host.trigger for every event when present", () => {
    const seen: PreetHapticEvent[] = [];
    const host: NshHapticsHostLike = {
      trigger: (event) => seen.push(event),
      selection: () => {
        throw new Error("selection must not be used when trigger exists");
      },
      impact: () => {
        throw new Error("impact must not be used when trigger exists");
      },
      notification: () => {
        throw new Error("notification must not be used when trigger exists");
      },
    };
    const controller = createHapticsController({ host, minIntervalMs: 0 });
    for (const event of ALL_EVENTS) controller.trigger(event);
    expect(seen).toEqual([...ALL_EVENTS]);
  });

  it("maps each event onto the fallback host methods", () => {
    const calls: string[] = [];
    const host: NshHapticsHostLike = {
      selection: () => calls.push("selection"),
      impact: (style) => calls.push(`impact:${style}`),
      notification: (kind) => calls.push(`notification:${kind}`),
    };
    const controller = createHapticsController({ host, minIntervalMs: 0 });

    controller.trigger("selection");
    controller.trigger("detent");
    controller.trigger("impact_light");
    controller.trigger("impact_medium");
    controller.trigger("success");
    controller.trigger("warning");

    expect(calls).toEqual([
      "selection",
      "impact:light",
      "impact:light",
      "impact:medium",
      "notification:success",
      "notification:warning",
    ]);
  });

  it("falls back to selection for detent when impact is absent", () => {
    const calls: string[] = [];
    const controller = createHapticsController({
      host: { selection: () => calls.push("selection") },
      minIntervalMs: 0,
    });
    controller.trigger("detent");
    expect(calls).toEqual(["selection"]);
  });

  it("is silent for detent when neither impact nor selection exists", () => {
    const calls: string[] = [];
    const controller = createHapticsController({
      host: { notification: () => calls.push("notification") },
      minIntervalMs: 0,
    });
    expect(() => controller.trigger("detent")).not.toThrow();
    expect(calls).toEqual([]);
  });
});

describe("createHapticsController rate limiting", () => {
  it("defaults to 45ms and suppresses rapid scrub bursts", () => {
    expect(DEFAULT_HAPTICS_MIN_INTERVAL_MS).toBe(45);
    let clock = 1_000;
    const calls: number[] = [];
    const controller = createHapticsController({
      host: { trigger: () => calls.push(clock) },
      now: () => clock,
    });

    controller.trigger("selection");
    clock = 1_010;
    controller.trigger("selection");
    clock = 1_044;
    controller.trigger("selection");
    expect(calls).toEqual([1_000]);

    clock = 1_045;
    controller.trigger("selection");
    expect(calls).toEqual([1_000, 1_045]);

    clock = 1_200;
    controller.trigger("selection");
    expect(calls).toEqual([1_000, 1_045, 1_200]);
  });

  it("honors a custom minIntervalMs", () => {
    let clock = 0;
    const calls: number[] = [];
    const controller = createHapticsController({
      host: { trigger: () => calls.push(clock) },
      minIntervalMs: 100,
      now: () => clock,
    });
    controller.trigger("impact_light");
    clock = 99;
    controller.trigger("impact_light");
    clock = 100;
    controller.trigger("impact_light");
    expect(calls).toEqual([0, 100]);
  });

  it("disables throttling when minIntervalMs is 0", () => {
    let clock = 0;
    let calls = 0;
    const controller = createHapticsController({
      host: { trigger: () => (calls += 1) },
      minIntervalMs: 0,
      now: () => clock,
    });
    for (const event of ALL_EVENTS) controller.trigger(event);
    expect(calls).toBe(ALL_EVENTS.length);
  });

  it("sanitizes negative, NaN, and non-finite minIntervalMs", () => {
    for (const bad of [-10, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      let clock = 0;
      let calls = 0;
      const controller = createHapticsController({
        host: { trigger: () => (calls += 1) },
        minIntervalMs: bad,
        now: () => clock,
      });
      controller.trigger("selection");
      clock = 10;
      controller.trigger("selection");
      if (bad === -10) {
        expect(calls).toBe(2);
      } else {
        // NaN/non-finite fall back to the default 45ms window
        expect(calls).toBe(1);
        clock = DEFAULT_HAPTICS_MIN_INTERVAL_MS;
        controller.trigger("selection");
        expect(calls).toBe(2);
      }
    }
  });

  it("does not count suppressed triggers against the next allowed call", () => {
    let clock = 0;
    const calls: number[] = [];
    const controller = createHapticsController({
      host: { trigger: () => calls.push(clock) },
      now: () => clock,
    });
    controller.trigger("selection");
    clock = 30;
    controller.trigger("selection");
    clock = 45;
    controller.trigger("selection");
    expect(calls).toEqual([0, 45]);
  });

  it("recovers cleanly when the clock jumps backwards (NTP rollback)", () => {
    let clock = 10_000;
    const calls: number[] = [];
    const controller = createHapticsController({
      host: { trigger: () => calls.push(clock) },
      minIntervalMs: 45,
      now: () => clock,
    });
    controller.trigger("selection");
    clock = 9_000;
    controller.trigger("selection");
    clock = 9_030;
    controller.trigger("selection");
    clock = 9_045;
    controller.trigger("selection");
    expect(calls).toEqual([10_000, 9_000, 9_045]);
  });

  it("ignores throwing or non-finite now() clocks without poisoning state", () => {
    let clock: number | "throw" = 1_000;
    const calls: number[] = [];
    const controller = createHapticsController({
      host: { trigger: () => calls.push(typeof clock === "number" ? clock : -1) },
      minIntervalMs: 45,
      now: () => {
        if (clock === "throw") throw new Error("clock exploded");
        return clock;
      },
    });
    controller.trigger("selection");
    clock = "throw";
    expect(() => controller.trigger("selection")).not.toThrow();
    clock = Number.NaN;
    controller.trigger("selection");
    clock = Number.POSITIVE_INFINITY;
    controller.trigger("selection");
    clock = 1_020;
    controller.trigger("selection");
    clock = 1_045;
    controller.trigger("selection");
    expect(calls).toEqual([1_000, 1_045]);
  });
});

describe("didCrossUnityDetent", () => {
  it("detects crossing up onto and past unity", () => {
    expect(didCrossUnityDetent(99, 100)).toBe(true);
    expect(didCrossUnityDetent(99, 101)).toBe(true);
    expect(didCrossUnityDetent(0, 100)).toBe(true);
  });

  it("detects crossing down onto and past unity", () => {
    expect(didCrossUnityDetent(101, 100)).toBe(true);
    expect(didCrossUnityDetent(101, 99)).toBe(true);
    expect(didCrossUnityDetent(150, 80)).toBe(true);
  });

  it("is false when staying on the same side or resting at unity", () => {
    expect(didCrossUnityDetent(50, 90)).toBe(false);
    expect(didCrossUnityDetent(20, 50)).toBe(false);
    expect(didCrossUnityDetent(110, 150)).toBe(false);
    expect(didCrossUnityDetent(100, 100)).toBe(false);
    expect(didCrossUnityDetent(100, 120)).toBe(false);
    expect(didCrossUnityDetent(100, 80)).toBe(false);
    expect(didCrossUnityDetent(0, 0)).toBe(false);
  });

  it("supports a custom unity threshold", () => {
    expect(didCrossUnityDetent(79, 80, 80)).toBe(true);
    expect(didCrossUnityDetent(81, 80, 80)).toBe(true);
    expect(didCrossUnityDetent(74, 79, 80)).toBe(false);
    expect(didCrossUnityDetent(100, 100, 100)).toBe(false);
  });

  it("returns false for non-finite inputs", () => {
    expect(didCrossUnityDetent(Number.NaN, 100)).toBe(false);
    expect(didCrossUnityDetent(99, Number.NaN)).toBe(false);
    expect(didCrossUnityDetent(99, 100, Number.NaN)).toBe(false);
    expect(didCrossUnityDetent(Number.NEGATIVE_INFINITY, 100)).toBe(false);
    expect(didCrossUnityDetent(99, Number.POSITIVE_INFINITY)).toBe(false);
    expect(didCrossUnityDetent(Number.NaN, Number.NaN)).toBe(false);
  });
});

describe("createNshHapticsController", () => {
  it("delegates to runtime.haptics and reads runtime.reducedMotion dynamically", () => {
    const seen: PreetHapticEvent[] = [];
    let reduced = true;
    const runtime: NshRuntimeLike = {
      haptics: { trigger: (event) => seen.push(event) },
      reducedMotion: () => reduced,
    };
    const controller = createNshHapticsController(runtime, { minIntervalMs: 0 });
    controller.trigger("selection");
    expect(seen).toEqual([]);
    reduced = false;
    controller.trigger("selection");
    controller.trigger("detent");
    expect(seen).toEqual(["selection", "detent"]);
  });

  it("is a silent no-op for null, undefined, or host-less runtimes", () => {
    for (const runtime of [null, undefined, {}] as Array<
      NshRuntimeLike | null | undefined
    >) {
      const controller = createNshHapticsController(runtime);
      for (const event of ALL_EVENTS) {
        expect(() => controller.trigger(event)).not.toThrow();
      }
    }
  });

  it("swallows a throwing runtime.reducedMotion accessor and honors explicit option overrides", () => {
    const seen: PreetHapticEvent[] = [];
    const runtime: NshRuntimeLike = {
      haptics: { trigger: (event) => seen.push(event) },
      reducedMotion: () => {
        throw new Error("native reduced motion unavailable");
      },
    };
    const controller = createNshHapticsController(runtime, { minIntervalMs: 0 });
    expect(() => controller.trigger("success")).not.toThrow();
    expect(seen).toEqual(["success"]);

    const overrideEvents: PreetHapticEvent[] = [];
    const overridden = createNshHapticsController(
      { haptics: { trigger: (event) => overrideEvents.push(event) } },
      { reducedMotion: () => true, minIntervalMs: 0 },
    );
    overridden.trigger("warning");
    expect(overrideEvents).toEqual([]);

    const enabledOff = createNshHapticsController(
      { haptics: { trigger: (event) => overrideEvents.push(event) } },
      { enabled: false, minIntervalMs: 0 },
    );
    enabledOff.trigger("selection");
    expect(overrideEvents).toEqual([]);
  });
});

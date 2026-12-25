import { describe, expect, test } from "bun:test";
import {
  MAX_VISIBLE_TOASTS,
  UPDATE_SLOT_GEOMETRY,
  appendToastPure,
  computeSidebarMode,
  computeSidebarTopPadding,
  computeTopBarHeight,
  dismissToastPure,
  type ToastItem,
} from "./shell_helpers";

describe("computeSidebarTopPadding", () => {
  test("desktop reserves at least 48dp for macOS traffic lights", () => {
    expect(computeSidebarTopPadding(true, 0)).toBe(48);
    expect(computeSidebarTopPadding(true, 28)).toBe(48);
    expect(computeSidebarTopPadding(true, 48)).toBe(48);
    expect(computeSidebarTopPadding(true, 60)).toBe(60);
  });

  test("desktop sanitizes negative and non-finite titleBarHeight", () => {
    expect(computeSidebarTopPadding(true, -24)).toBe(48);
    expect(computeSidebarTopPadding(true, -0)).toBe(48);
    expect(computeSidebarTopPadding(true, Number.NaN)).toBe(48);
    expect(computeSidebarTopPadding(true, Number.POSITIVE_INFINITY)).toBe(48);
    expect(computeSidebarTopPadding(true, Number.NEGATIVE_INFINITY)).toBe(48);
  });

  test("desktop clamps fractional and tiny positive titleBarHeight", () => {
    expect(computeSidebarTopPadding(true, 47.999)).toBe(48);
    expect(computeSidebarTopPadding(true, 48.5)).toBe(48.5);
    expect(computeSidebarTopPadding(true, Number.MIN_VALUE)).toBe(48);
  });

  test("non-desktop always returns 18dp regardless of titleBarHeight", () => {
    expect(computeSidebarTopPadding(false, 0)).toBe(18);
    expect(computeSidebarTopPadding(false, 64)).toBe(18);
    expect(computeSidebarTopPadding(false, -10)).toBe(18);
    expect(computeSidebarTopPadding(false, Number.NaN)).toBe(18);
    expect(computeSidebarTopPadding(false, Number.POSITIVE_INFINITY)).toBe(18);
    expect(computeSidebarTopPadding(false, Number.NEGATIVE_INFINITY)).toBe(18);
  });
});

describe("computeTopBarHeight", () => {
  test("desktop enforces a 54dp minimum", () => {
    expect(computeTopBarHeight(true, 0)).toBe(54);
    expect(computeTopBarHeight(true, 28)).toBe(54);
    expect(computeTopBarHeight(true, 54)).toBe(54);
    expect(computeTopBarHeight(true, 64)).toBe(64);
  });

  test("desktop handles negative and non-finite values", () => {
    expect(computeTopBarHeight(true, -40)).toBe(54);
    expect(computeTopBarHeight(true, -0)).toBe(54);
    expect(computeTopBarHeight(true, Number.NaN)).toBe(54);
    expect(computeTopBarHeight(true, Number.POSITIVE_INFINITY)).toBe(54);
    expect(computeTopBarHeight(true, Number.NEGATIVE_INFINITY)).toBe(54);
  });

  test("desktop clamps fractional and tiny positive values", () => {
    expect(computeTopBarHeight(true, 53.999)).toBe(54);
    expect(computeTopBarHeight(true, 54.5)).toBe(54.5);
    expect(computeTopBarHeight(true, Number.MIN_VALUE)).toBe(54);
  });

  test("non-desktop is always 56dp", () => {
    expect(computeTopBarHeight(false, 0)).toBe(56);
    expect(computeTopBarHeight(false, 100)).toBe(56);
    expect(computeTopBarHeight(false, -5)).toBe(56);
    expect(computeTopBarHeight(false, Number.NaN)).toBe(56);
  });
});

describe("computeSidebarMode", () => {
  test("expanded at >= 1024", () => {
    expect(computeSidebarMode(1024)).toBe("expanded");
    expect(computeSidebarMode(1440)).toBe("expanded");
    expect(computeSidebarMode(4096)).toBe("expanded");
  });

  test("rail in [640, 1024)", () => {
    expect(computeSidebarMode(640)).toBe("rail");
    expect(computeSidebarMode(800)).toBe("rail");
    expect(computeSidebarMode(1023)).toBe("rail");
    expect(computeSidebarMode(1023.9)).toBe("rail");
  });

  test("mobile below 640 and on invalid widths", () => {
    expect(computeSidebarMode(639)).toBe("mobile");
    expect(computeSidebarMode(639.999)).toBe("mobile");
    expect(computeSidebarMode(0)).toBe("mobile");
    expect(computeSidebarMode(-0)).toBe("mobile");
    expect(computeSidebarMode(-100)).toBe("mobile");
    expect(computeSidebarMode(Number.MIN_VALUE)).toBe("mobile");
    expect(computeSidebarMode(Number.NaN)).toBe("mobile");
    expect(computeSidebarMode(Number.POSITIVE_INFINITY)).toBe("mobile");
    expect(computeSidebarMode(Number.NEGATIVE_INFINITY)).toBe("mobile");
  });

  test("finite extreme widths map to the expected desktop modes", () => {
    expect(computeSidebarMode(1023.999)).toBe("rail");
    expect(computeSidebarMode(Number.MAX_VALUE)).toBe("expanded");
  });
});

describe("toast helpers", () => {
  const makeList = (n: number): ToastItem[] =>
    Array.from({ length: n }, (_, i) => ({ id: "t" + i, message: "msg " + i }));

  test("MAX_VISIBLE_TOASTS is 3", () => {
    expect(MAX_VISIBLE_TOASTS).toBe(3);
  });

  test("appendToastPure adds without mutating input", () => {
    const input: ToastItem[] = [];
    const out = appendToastPure(input, "a", "hello");
    expect(out).toEqual([{ id: "a", message: "hello" }]);
    expect(input).toEqual([]);
    expect(out).not.toBe(input);
  });

  test("appendToastPure caps to the last 3 toasts", () => {
    let list: ToastItem[] = [];
    list = appendToastPure(list, "t1", "one");
    list = appendToastPure(list, "t2", "two");
    list = appendToastPure(list, "t3", "three");
    expect(list.map((t) => t.id)).toEqual(["t1", "t2", "t3"]);

    list = appendToastPure(list, "t4", "four");
    expect(list.map((t) => t.id)).toEqual(["t2", "t3", "t4"]);
    expect(list).toHaveLength(MAX_VISIBLE_TOASTS);

    list = appendToastPure(list, "t5", "five");
    expect(list.map((t) => t.id)).toEqual(["t3", "t4", "t5"]);

    const many = makeList(10);
    const appended = appendToastPure(many, "new", "newest");
    expect(appended.map((t) => t.id)).toEqual(["t8", "t9", "new"]);
    expect(many).toHaveLength(10);
  });

  test("appendToastPure replaces an existing id and moves it to the end", () => {
    const list: ToastItem[] = [
      { id: "a", message: "old" },
      { id: "b", message: "b" },
      { id: "c", message: "c" },
    ];
    const out = appendToastPure(list, "a", "updated");
    expect(out).toEqual([
      { id: "b", message: "b" },
      { id: "c", message: "c" },
      { id: "a", message: "updated" },
    ]);
    expect(list[0].message).toBe("old");
  });

  test("dismissToastPure removes by id without mutating input", () => {
    const list = makeList(4);
    const out = dismissToastPure(list, "t2");
    expect(out.map((t) => t.id)).toEqual(["t0", "t1", "t3"]);
    expect(list).toHaveLength(4);
    expect(out).not.toBe(list);
  });

  test("dismissToastPure is a no-op for unknown or empty input", () => {
    const list = makeList(2);
    expect(dismissToastPure(list, "missing").map((t) => t.id)).toEqual(["t0", "t1"]);
    expect(dismissToastPure([], "x")).toEqual([]);
  });

  test("appendToastPure keeps the cap isolated from input and output mutation", () => {
    const list = makeList(5);
    const snapshot = list.map((toast) => ({ ...toast }));
    const out = appendToastPure(list, "t4", "updated");

    expect(out.map((t) => t.id)).toEqual(["t2", "t3", "t4"]);
    expect(list).toEqual(snapshot);
    expect(MAX_VISIBLE_TOASTS).toBe(3);

    out.push({ id: "extra", message: "extra" });
    out.pop();
    expect(appendToastPure(list, "t5", "five").map((t) => t.id)).toEqual([
      "t3",
      "t4",
      "t5",
    ]);
    expect(MAX_VISIBLE_TOASTS).toBe(3);
  });

  test("appendToastPure handles frozen lists, duplicate ids, and replacement at cap", () => {
    const frozen = Object.freeze(makeList(4));
    const appendOut = appendToastPure(frozen, "t1", "replaced");
    expect(appendOut.map((t) => t.id)).toEqual(["t2", "t3", "t1"]);
    expect(frozen).toHaveLength(4);

    const duplicated: readonly ToastItem[] = [
      { id: "a", message: "first" },
      { id: "b", message: "b" },
      { id: "a", message: "second" },
      { id: "c", message: "c" },
    ];
    expect(appendToastPure(duplicated, "a", "new").map((t) => t.id)).toEqual([
      "b",
      "c",
      "a",
    ]);
    expect(dismissToastPure(frozen, "t2").map((t) => t.id)).toEqual([
      "t0",
      "t1",
      "t3",
    ]);
  });
});

describe("UPDATE_SLOT_GEOMETRY", () => {
  test("reserves fixed 160x32dp geometry to avoid CLS", () => {
    expect(UPDATE_SLOT_GEOMETRY).toEqual({ widthDp: 160, heightDp: 32 });
    expect(Object.isFrozen(UPDATE_SLOT_GEOMETRY)).toBe(true);
  });
});

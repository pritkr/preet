import { describe, expect, it } from "bun:test";
import {
  NAV_ITEMS,
  SAMPLE_LYRICS,
  addToQueueEndPure,
  applyUnityDetent,
  clampVolumePct,
  findActiveLyricPosition,
  mergeUpNextRadioPure,
  moveQueueItemPure,
  nextQueueIndexPure,
  parseTimeLabelToMs,
  playNextInQueuePure,
  removeFromQueuePure,
  requiresBoostSafetyWarning,
  type LyricLine,
  type QueueTrack,
} from "./player_model";

const t = (videoId: string): QueueTrack => ({ videoId });

describe("constants", () => {
  it("exports all shipping desktop nav items", () => {
    expect(NAV_ITEMS.map((item) => item.id)).toEqual([
      "home",
      "search",
      "library",
      "now_playing",
      "lyrics",
      "video_watch",
      "themes",
      "account",
      "settings",
    ]);
  });

  it("provides Devanagari-safe whole-word sample lyrics", () => {
    expect(SAMPLE_LYRICS.length).toBe(5);
    expect(SAMPLE_LYRICS[0]?.words).toEqual(["साँवरिया", "सुने", "जो", "धुन", "तेरी"]);
    expect(SAMPLE_LYRICS.every((line) => line.words.length > 0)).toBe(true);
  });
});

describe("queue helpers", () => {
  it("addToQueueEndPure appends new tracks and rejects duplicates", () => {
    const initial = [t("a"), t("b")];
    const added = addToQueueEndPure(initial, t("c"));
    expect(added.added).toBe(true);
    expect(added.queue.map((x) => x.videoId)).toEqual(["a", "b", "c"]);
    expect(initial.map((x) => x.videoId)).toEqual(["a", "b"]);

    const dup = addToQueueEndPure(added.queue, t("b"));
    expect(dup.added).toBe(false);
    expect(dup.queue.map((x) => x.videoId)).toEqual(["a", "b", "c"]);
  });

  it("playNextInQueuePure inserts right after active track and moves existing track", () => {
    const initial = [t("a"), t("b"), t("c"), t("d")];
    const moved = playNextInQueuePure(initial, t("d"), "a");
    expect(moved.map((x) => x.videoId)).toEqual(["a", "d", "b", "c"]);

    const inserted = playNextInQueuePure(initial, t("e"), "c");
    expect(inserted.map((x) => x.videoId)).toEqual(["a", "b", "c", "e", "d"]);

    const noActive = playNextInQueuePure(initial, t("e"), null);
    expect(noActive.map((x) => x.videoId)).toEqual(["e", "a", "b", "c", "d"]);
  });

  it("removeFromQueuePure removes matching videoId and reports removed track", () => {
    const initial = [t("a"), t("b"), t("c")];
    const res = removeFromQueuePure(initial, "b");
    expect(res.removed).toEqual(t("b"));
    expect(res.queue.map((x) => x.videoId)).toEqual(["a", "c"]);

    const miss = removeFromQueuePure(initial, "z");
    expect(miss.removed).toBeNull();
    expect(miss.queue.map((x) => x.videoId)).toEqual(["a", "b", "c"]);
  });

  it("moveQueueItemPure swaps adjacent items and guards out-of-bounds", () => {
    const initial = [t("a"), t("b"), t("c")];
    expect(moveQueueItemPure(initial, 1, -1).map((x) => x.videoId)).toEqual(["b", "a", "c"]);
    expect(moveQueueItemPure(initial, 1, 1).map((x) => x.videoId)).toEqual(["a", "c", "b"]);
    expect(moveQueueItemPure(initial, 0, -1).map((x) => x.videoId)).toEqual(["a", "b", "c"]);
    expect(moveQueueItemPure(initial, 2, 1).map((x) => x.videoId)).toEqual(["a", "b", "c"]);
    expect(moveQueueItemPure(initial, -1, 1).map((x) => x.videoId)).toEqual(["a", "b", "c"]);
  });

  it("mergeUpNextRadioPure preserves pinned items and deduplicates by videoId", () => {
    const seed = t("seed");
    const current = [t("seed"), t("pin1"), t("old_radio"), t("pin2"), t("pin1")];
    const pinned = new Set(["pin1", "pin2"]);
    const radio = [t("seed"), t("pin2"), t("r1"), t("r2"), t("r1")];

    const merged = mergeUpNextRadioPure(seed, current, pinned, radio);
    expect(merged.map((x) => x.videoId)).toEqual(["seed", "pin1", "pin2", "r1", "r2"]);
  });
});

describe("nextQueueIndexPure", () => {
  it("returns null for empty queue", () => {
    expect(
      nextQueueIndexPure({
        currentIndex: 0,
        queueLength: 0,
        delta: 1,
        shuffle: false,
        repeat: "all",
      }),
    ).toBeNull();
  });

  it("repeats current index when repeat is one and stepping forward", () => {
    expect(
      nextQueueIndexPure({
        currentIndex: 2,
        queueLength: 4,
        delta: 1,
        shuffle: true,
        repeat: "one",
      }),
    ).toBe(2);
  });

  it("handles repeat off bounds cleanly", () => {
    expect(
      nextQueueIndexPure({
        currentIndex: 2,
        queueLength: 3,
        delta: 1,
        shuffle: false,
        repeat: "off",
      }),
    ).toBeNull();
    expect(
      nextQueueIndexPure({
        currentIndex: 0,
        queueLength: 3,
        delta: -1,
        shuffle: false,
        repeat: "off",
      }),
    ).toBeNull();
    expect(
      nextQueueIndexPure({
        currentIndex: 1,
        queueLength: 3,
        delta: 1,
        shuffle: false,
        repeat: "off",
      }),
    ).toBe(2);
  });

  it("wraps in both directions when repeat is all", () => {
    expect(
      nextQueueIndexPure({
        currentIndex: 2,
        queueLength: 3,
        delta: 1,
        shuffle: false,
        repeat: "all",
      }),
    ).toBe(0);
    expect(
      nextQueueIndexPure({
        currentIndex: 0,
        queueLength: 3,
        delta: -1,
        shuffle: false,
        repeat: "all",
      }),
    ).toBe(2);
  });

  it("avoids repeating current index under shuffle when queueLength > 1", () => {
    expect(
      nextQueueIndexPure({
        currentIndex: 1,
        queueLength: 4,
        delta: 1,
        shuffle: true,
        repeat: "off",
        random: () => 0.3, // floor(1.2) === 1 -> bumps to 2
      }),
    ).toBe(2);
    expect(
      nextQueueIndexPure({
        currentIndex: 3,
        queueLength: 4,
        delta: 1,
        shuffle: true,
        repeat: "off",
        random: () => 0.99, // floor(3.96) === 3 -> wraps to 0
      }),
    ).toBe(0);
  });

  it("treats non-finite random and single-track shuffle safely", () => {
    expect(
      nextQueueIndexPure({
        currentIndex: 2,
        queueLength: 4,
        delta: 1,
        shuffle: true,
        repeat: "off",
        random: () => Number.NaN,
      }),
    ).toBe(0);
    expect(
      nextQueueIndexPure({
        currentIndex: 0,
        queueLength: 1,
        delta: 1,
        shuffle: true,
        repeat: "off",
      }),
    ).toBeNull();
  });
});

describe("volume and boost safety policy", () => {
  it("clamps volume strictly to 0..200 and handles non-finite input", () => {
    expect(clampVolumePct(-25)).toBe(0);
    expect(clampVolumePct(275)).toBe(200);
    expect(clampVolumePct(99.6)).toBe(100);
    expect(clampVolumePct(Number.NaN)).toBe(100);
    expect(clampVolumePct(Number.POSITIVE_INFINITY)).toBe(100);
  });

  it("snaps 100% ±2% to unity detent", () => {
    expect(applyUnityDetent(98)).toBe(100);
    expect(applyUnityDetent(100)).toBe(100);
    expect(applyUnityDetent(102)).toBe(100);
    expect(applyUnityDetent(97)).toBe(97);
    expect(applyUnityDetent(103)).toBe(103);
    expect(applyUnityDetent(205)).toBe(200);
  });

  it("requires boost safety warning only on first crossing above 150%", () => {
    expect(requiresBoostSafetyWarning(140, 150, false)).toBe(false);
    expect(requiresBoostSafetyWarning(150, 151, false)).toBe(true);
    expect(requiresBoostSafetyWarning(150, 180, true)).toBe(false);
    expect(requiresBoostSafetyWarning(160, 180, false)).toBe(false);
    expect(requiresBoostSafetyWarning(180, 120, false)).toBe(false);
  });
});

describe("lyrics timing and Devanagari whole-word indexing", () => {
  it("parses mm:ss and fractional labels safely", () => {
    expect(parseTimeLabelToMs("0:12")).toBe(12000);
    expect(parseTimeLabelToMs("1:05.50")).toBe(65500);
    expect(parseTimeLabelToMs("bad")).toBe(0);
    expect(parseTimeLabelToMs("")).toBe(0);
    expect(parseTimeLabelToMs("::")).toBe(0);
    expect(parseTimeLabelToMs("0:12.5.5")).toBe(0);
    expect(parseTimeLabelToMs(" 1 : 05 ")).toBe(65000);
  });

  it("returns -1 before the first lyric line and on empty input", () => {
    expect(findActiveLyricPosition([], 15000)).toEqual({
      lineIndex: -1,
      activeWordIndex: -1,
      litWordCount: 0,
    });
    expect(findActiveLyricPosition(SAMPLE_LYRICS, 5000)).toEqual({
      lineIndex: -1,
      activeWordIndex: -1,
      litWordCount: 0,
    });
  });

  it("advances strictly by whole Devanagari words without splitting matras", () => {
    // Line 0 starts at 12000, line 1 starts at 18000 (duration 6000, 5 words => 1200ms/word)
    const first = findActiveLyricPosition(SAMPLE_LYRICS, 12000);
    expect(first).toEqual({ lineIndex: 0, activeWordIndex: 0, litWordCount: 1 });
    expect(SAMPLE_LYRICS[first.lineIndex]!.words[first.activeWordIndex]).toBe("साँवरिया");

    const middle = findActiveLyricPosition(SAMPLE_LYRICS, 14500);
    expect(middle).toEqual({ lineIndex: 0, activeWordIndex: 2, litWordCount: 3 });
    expect(SAMPLE_LYRICS[middle.lineIndex]!.words[middle.activeWordIndex]).toBe("जो");

    const last = findActiveLyricPosition(SAMPLE_LYRICS, 17900);
    expect(last).toEqual({ lineIndex: 0, activeWordIndex: 4, litWordCount: 5 });
    expect(SAMPLE_LYRICS[last.lineIndex]!.words[last.activeWordIndex]).toBe("तेरी");

    const line1 = findActiveLyricPosition(SAMPLE_LYRICS, 18000);
    expect(line1).toEqual({ lineIndex: 1, activeWordIndex: 0, litWordCount: 1 });
    expect(SAMPLE_LYRICS[line1.lineIndex]!.words[line1.activeWordIndex]).toBe("शहर");
  });

  it("prefers explicit timeMs over timeLabel and handles empty words", () => {
    const custom: readonly LyricLine[] = [
      { id: 0, timeLabel: "0:00", timeMs: 1000, words: [] },
      { id: 1, timeLabel: "0:00", timeMs: 5000, words: ["दिल", "से"] },
    ];
    expect(findActiveLyricPosition(custom, 2000)).toEqual({
      lineIndex: 0,
      activeWordIndex: -1,
      litWordCount: 0,
    });
    expect(findActiveLyricPosition(custom, 7000)).toEqual({
      lineIndex: 1,
      activeWordIndex: 1,
      litWordCount: 2,
    });
  });

  it("handles empty-words lines in first, last, and all-empty lyric sets", () => {
    const emptyFirst: readonly LyricLine[] = [
      { id: 0, timeLabel: "0:00", words: [] },
      { id: 1, timeLabel: "0:05", words: ["a"] },
    ];
    expect(findActiveLyricPosition(emptyFirst, 4999)).toEqual({
      lineIndex: 0,
      activeWordIndex: -1,
      litWordCount: 0,
    });
    expect(findActiveLyricPosition(emptyFirst, 5000)).toEqual({
      lineIndex: 1,
      activeWordIndex: 0,
      litWordCount: 1,
    });

    const emptyLast: readonly LyricLine[] = [
      { id: 0, timeLabel: "0:00", words: ["a", "b"] },
      { id: 1, timeLabel: "0:05", words: [] },
    ];
    expect(findActiveLyricPosition(emptyLast, 6000)).toEqual({
      lineIndex: 1,
      activeWordIndex: -1,
      litWordCount: 0,
    });

    const allEmpty: readonly LyricLine[] = [{ id: 0, timeLabel: "0:10", words: [] }];
    expect(findActiveLyricPosition(allEmpty, 10000)).toEqual({
      lineIndex: 0,
      activeWordIndex: -1,
      litWordCount: 0,
    });
  });

  it("falls back to timeLabel for negative timeMs and clamps negative positions", () => {
    const negMs: readonly LyricLine[] = [
      { id: 0, timeLabel: "0:05", timeMs: -1000, words: ["a"] },
    ];
    expect(findActiveLyricPosition(negMs, 0)).toEqual({
      lineIndex: -1,
      activeWordIndex: -1,
      litWordCount: 0,
    });
    expect(findActiveLyricPosition([{ id: 0, timeLabel: "0:00", words: ["a"] }], -500)).toEqual({
      lineIndex: 0,
      activeWordIndex: 0,
      litWordCount: 1,
    });
  });

  it("keeps Devanagari combining marks intact inside normalized whole-word tokens", () => {
    const devanagari = SAMPLE_LYRICS.flatMap((line) => line.words).filter((token) =>
      /[ऀ-ॿ]/.test(token),
    );
    expect(devanagari.length).toBe(16);
    expect(SAMPLE_LYRICS[0]!.words[0]).toBe("साँवरिया");
    expect(Array.from(SAMPLE_LYRICS[0]!.words[0]!).length).toBe(8);
    for (const token of devanagari) {
      expect(token.normalize("NFC")).toBe(token);
      expect(token.normalize("NFD")).toBe(token);
      expect(Array.from(token).length).toBeGreaterThan(0);
    }
  });
});

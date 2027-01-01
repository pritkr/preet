import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  activeLineIndex,
  activeLyricIndex,
  clampSeekTargetMs,
  clampSyncOffsetMs,
  formatBoostLabel,
  formatPlaybackStatus,
  formatQueueSummary,
  formatRepeatLabel,
  formatSyncOffsetLabel,
  lineText,
  lyricDistanceTier,
  lyricLineStyleSpec,
  nextRepeatMode,
  partitionQueue,
  pickNextAutoplayTrack,
  resolveLyricScrollY,
  selectNextSmartRadioTrack,
  type LyricLineMeasure,
  type PlaybackBackend,
  type PlaybackStatusState,
  type RepeatMode,
} from "./player_helpers";
import type { QueueEntry, Track } from "../../model/player_model";
import {
  applyUnityDetent,
  clampVolumePct,
  MAX_VOLUME_PCT,
  MIN_VOLUME_PCT,
  UNITY_DETENT_PCT,
  UNITY_VOLUME_PCT,
} from "../../model/player_model";
import { didCrossUnityDetent } from "../platform/haptics";
import {
  clampCrossfadeProgress,
  evalCrossfadeGains,
  setCrossfadeMs,
} from "../../../../../tools/bridge/mpv_engine";
import { state as bridgeState } from "../../../../../tools/bridge/playback_state";
import type { LyricLine, LyricsResult } from "../../model/v1_contracts";

const playingState: PlaybackStatusState = {
  loading: false,
  playing: true,
  backend: "mpv",
  positionMs: 12_000,
  lastError: null,
};

describe("formatBoostLabel", () => {
  test("returns Unity at or below 100%", () => {
    expect(formatBoostLabel(100)).toBe("Unity");
    expect(formatBoostLabel(99.9)).toBe("Unity");
    expect(formatBoostLabel(50)).toBe("Unity");
    expect(formatBoostLabel(0)).toBe("Unity");
    expect(formatBoostLabel(-25)).toBe("Unity");
  });

  test("adds 0.06 dB per percent above 100% with one decimal", () => {
    expect(formatBoostLabel(101)).toBe("+0.1 dB");
    expect(formatBoostLabel(105)).toBe("+0.3 dB");
    expect(formatBoostLabel(125)).toBe("+1.5 dB");
    expect(formatBoostLabel(150)).toBe("+3.0 dB");
    expect(formatBoostLabel(200)).toBe("+6.0 dB");
  });

  test("rounds fractional percents correctly", () => {
    expect(formatBoostLabel(100.9)).toBe("+0.1 dB");
    expect(formatBoostLabel(133.3333)).toBe("+2.0 dB");
    expect(formatBoostLabel(175)).toBe("+4.5 dB");
  });

  test("boosts that round down to 0.0 dB stay Unity instead of showing +0.0 dB", () => {
    expect(formatBoostLabel(100.1)).toBe("Unity");
    expect(formatBoostLabel(100.5)).toBe("Unity");
    expect(formatBoostLabel(100.8)).toBe("Unity");
  });

  test("handles non-finite input", () => {
    expect(formatBoostLabel(Number.NaN)).toBe("Unity");
    expect(formatBoostLabel(Number.POSITIVE_INFINITY)).toBe("Unity");
    expect(formatBoostLabel(Number.NEGATIVE_INFINITY)).toBe("Unity");
  });
});

describe("0-200% boost math invariants", () => {
  test("unity detent holds across the full 0-100% range", () => {
    for (let pct = 0; pct <= 100; pct += 1) {
      expect(formatBoostLabel(pct)).toBe("Unity");
    }
  });

  test("boost dB is monotonic across 100-200% and caps at +6.0 dB", () => {
    let previous = 0;
    for (let pct = 100; pct <= 200; pct += 1) {
      const label = formatBoostLabel(pct);
      const db = label === "Unity" ? 0 : Number(label.replace(" dB", ""));
      expect(Number.isFinite(db)).toBe(true);
      expect(db).toBeGreaterThanOrEqual(previous);
      expect(db).toBeGreaterThanOrEqual(0);
      expect(db).toBeLessThanOrEqual(6);
      previous = db;
    }
    expect(formatBoostLabel(200)).toBe("+6.0 dB");
  });

  test("clampVolumePct locks the 0-200% range, rounds, and maps non-finite input to unity", () => {
    expect(MIN_VOLUME_PCT).toBe(0);
    expect(MAX_VOLUME_PCT).toBe(200);
    expect(clampVolumePct(-1)).toBe(0);
    expect(clampVolumePct(-500)).toBe(0);
    expect(clampVolumePct(0)).toBe(0);
    expect(clampVolumePct(100)).toBe(100);
    expect(clampVolumePct(200)).toBe(200);
    expect(clampVolumePct(201)).toBe(200);
    expect(clampVolumePct(999)).toBe(200);
    expect(clampVolumePct(100.4)).toBe(100);
    expect(clampVolumePct(100.5)).toBe(101);
    expect(clampVolumePct(199.6)).toBe(200);
    expect(clampVolumePct(Number.NaN)).toBe(100);
    expect(clampVolumePct(Number.POSITIVE_INFINITY)).toBe(100);
    expect(clampVolumePct(Number.NEGATIVE_INFINITY)).toBe(100);
    for (let pct = -50; pct <= 250; pct += 1) {
      const clamped = clampVolumePct(pct);
      expect(clamped).toBeGreaterThanOrEqual(MIN_VOLUME_PCT);
      expect(clamped).toBeLessThanOrEqual(MAX_VOLUME_PCT);
      expect(Number.isInteger(clamped)).toBe(true);
    }
  });

  test("applyUnityDetent only snaps the 98-102% window and honors the 0-200% bounds", () => {
    for (const pct of [0, 50, 96, 97, 103, 104, 150, 199, 200]) {
      expect(applyUnityDetent(pct)).toBe(pct);
    }
    for (const pct of [98, 99, 100, 101, 102]) {
      expect(applyUnityDetent(pct)).toBe(UNITY_VOLUME_PCT);
    }
    // Out-of-range input is clamped first, then detent-checked.
    expect(applyUnityDetent(-50)).toBe(0);
    expect(applyUnityDetent(250)).toBe(200);
    // Rounding happens inside clampVolumePct before the detent window check.
    expect(applyUnityDetent(100.6)).toBe(100);
    expect(applyUnityDetent(102.4)).toBe(100);
    expect(applyUnityDetent(102.5)).toBe(103);
    expect(applyUnityDetent(103.4)).toBe(103);
    // Invalid custom detent widths fall back to the default 2-point detent.
    expect(applyUnityDetent(102, Number.NaN)).toBe(100);
    expect(applyUnityDetent(102, -5)).toBe(100);
    expect(applyUnityDetent(102, 0)).toBe(102);
    expect(applyUnityDetent(110, 10)).toBe(100);
  });

  test("every 1% step from 100 to 200 renders the exact one-decimal dB readout", () => {
    for (let pct = 101; pct <= 200; pct += 1) {
      const expectedDb = Math.round((pct - 100) * 0.06 * 10) / 10;
      const label = formatBoostLabel(pct);
      if (expectedDb <= 0) {
        expect(label).toBe("Unity");
        continue;
      }
      expect(label).toBe(`+${expectedDb.toFixed(1)} dB`);
      expect(label).toMatch(/^\+\d+\.\d dB$/);
      expect(label).not.toContain("-");
    }
    expect(formatBoostLabel(101)).toBe("+0.1 dB");
    expect(formatBoostLabel(108)).toBe("+0.5 dB");
    expect(formatBoostLabel(109)).toBe("+0.5 dB");
    expect(formatBoostLabel(150)).toBe("+3.0 dB");
    expect(formatBoostLabel(199)).toBe("+5.9 dB");
    expect(formatBoostLabel(200)).toBe("+6.0 dB");
  });

  test("readout stays finite for out-of-range percents while clamping lives in the model", () => {
    // 200% is the UI/model max; formatBoostLabel itself stays linear at 0.06 dB/%.
    expect(formatBoostLabel(200)).toBe("+6.0 dB");
    expect(formatBoostLabel(201)).toBe("+6.1 dB");
    expect(formatBoostLabel(100.0001)).toBe("Unity");
    expect(clampVolumePct(201)).toBe(200);
  });
});

describe("formatRepeatLabel", () => {
  test("maps each repeat mode to its label", () => {
    expect(formatRepeatLabel("off")).toBe("Repeat");
    expect(formatRepeatLabel("all")).toBe("Repeat All");
    expect(formatRepeatLabel("one")).toBe("Repeat 1");
  });

  test("falls back to Repeat for unexpected runtime values", () => {
    expect(formatRepeatLabel("bogus" as RepeatMode)).toBe("Repeat");
    expect(formatRepeatLabel(undefined as unknown as RepeatMode)).toBe("Repeat");
  });
});

describe("nextRepeatMode", () => {
  test("cycles off -> all -> one -> off", () => {
    expect(nextRepeatMode("off")).toBe("all");
    expect(nextRepeatMode("all")).toBe("one");
    expect(nextRepeatMode("one")).toBe("off");
  });

  test("returns to the starting mode after a full cycle", () => {
    let mode: RepeatMode = "off";
    for (let i = 0; i < 3; i += 1) {
      mode = nextRepeatMode(mode);
    }
    expect(mode).toBe("off");
  });

  test("resets unexpected runtime values to off", () => {
    expect(nextRepeatMode("bogus" as RepeatMode)).toBe("off");
  });
});

describe("formatPlaybackStatus", () => {
  test("reports Playing only for a healthy active backend", () => {
    expect(formatPlaybackStatus(playingState)).toBe("Playing");
    expect(
      formatPlaybackStatus({ ...playingState, backend: "ffplay" }),
    ).toBe("Playing");
    expect(
      formatPlaybackStatus({ ...playingState, positionMs: 0 }),
    ).toBe("Playing");
  });

  test("reports Loading while loading, even if playing is also true", () => {
    expect(
      formatPlaybackStatus({ ...playingState, loading: true }),
    ).toBe("Loading");
    expect(
      formatPlaybackStatus({
        ...playingState,
        loading: true,
        playing: false,
      }),
    ).toBe("Loading");
  });

  test("error overrides playing", () => {
    for (const lastError of ["decode failed", "network timeout", "x", "  err "]) {
      const status = formatPlaybackStatus({
        ...playingState,
        lastError,
      });
      expect(status).toBe("Playback error");
      expect(status).not.toBe("Playing");
    }
  });

  test("error overrides loading and error takes precedence over missing backend", () => {
    expect(
      formatPlaybackStatus({
        ...playingState,
        loading: true,
        lastError: "boom",
      }),
    ).toBe("Playback error");
    expect(
      formatPlaybackStatus({
        ...playingState,
        backend: "none",
        lastError: "boom",
      }),
    ).toBe("Playback error");
  });

  test("blank or absent lastError does not trigger the error state", () => {
    expect(
      formatPlaybackStatus({ ...playingState, lastError: "" }),
    ).toBe("Playing");
    expect(
      formatPlaybackStatus({ ...playingState, lastError: "   " }),
    ).toBe("Playing");
    expect(
      formatPlaybackStatus({ ...playingState, lastError: undefined }),
    ).toBe("Playing");
    expect(
      formatPlaybackStatus({ ...playingState, lastError: null }),
    ).toBe("Playing");
  });

  test("backend none never reports Playing", () => {
    const noneStates: PlaybackStatusState[] = [
      { ...playingState, backend: "none" },
      { ...playingState, backend: "none", loading: true },
      { ...playingState, backend: "none", playing: false, positionMs: 500 },
      { ...playingState, backend: "none", playing: false, positionMs: 0 },
    ];
    for (const state of noneStates) {
      const status = formatPlaybackStatus(state);
      expect(status).toBe("No audio backend");
      expect(status).not.toBe("Playing");
    }
  });

  test("unknown runtime backend values are treated as missing", () => {
    expect(
      formatPlaybackStatus({
        ...playingState,
        backend: "bogus" as PlaybackBackend,
      }),
    ).toBe("No audio backend");
  });

  test("never reports Playing when an error is present or backend is none", () => {
    const backends: PlaybackBackend[] = ["mpv", "ffplay", "none"];
    const errors = [null, "", "   ", "failure"];
    for (const backend of backends) {
      for (const loading of [false, true]) {
        for (const playing of [false, true]) {
          for (const positionMs of [-1, 0, 1000, Number.NaN]) {
            for (const lastError of errors) {
              const status = formatPlaybackStatus({
                loading,
                playing,
                backend,
                positionMs,
                lastError,
              });
              const hasError =
                typeof lastError === "string" && lastError.trim().length > 0;
              if (hasError || backend === "none") {
                expect(status).not.toBe("Playing");
              }
              if (hasError) {
                expect(status).toBe("Playback error");
              }
            }
          }
        }
      }
    }
  });

  test("distinguishes Paused from Stopped when not playing", () => {
    expect(
      formatPlaybackStatus({
        ...playingState,
        playing: false,
        positionMs: 500,
      }),
    ).toBe("Paused");
    expect(
      formatPlaybackStatus({
        ...playingState,
        playing: false,
        positionMs: 0,
      }),
    ).toBe("Stopped");
  });

  test("non-finite or negative position when stopped still reports Stopped", () => {
    for (const positionMs of [-1, Number.NaN, Number.POSITIVE_INFINITY, -100]) {
      expect(
        formatPlaybackStatus({
          ...playingState,
          playing: false,
          positionMs,
        }),
      ).toBe("Stopped");
    }
  });
});

describe("clampSeekTargetMs", () => {
  test("applies forward and backward deltas within bounds", () => {
    expect(clampSeekTargetMs(1_000, 500, 10_000)).toBe(1_500);
    expect(clampSeekTargetMs(1_000, -500, 10_000)).toBe(500);
    expect(clampSeekTargetMs(0, 0, 10_000)).toBe(0);
    expect(clampSeekTargetMs(10_000, 0, 10_000)).toBe(10_000);
  });

  test("clamps at both ends of the track", () => {
    expect(clampSeekTargetMs(1_000, -5_000, 10_000)).toBe(0);
    expect(clampSeekTargetMs(9_000, 5_000, 10_000)).toBe(10_000);
    expect(clampSeekTargetMs(12_000, 0, 10_000)).toBe(10_000);
    expect(clampSeekTargetMs(-500, 1_000, 10_000)).toBe(500);
    expect(clampSeekTargetMs(-5_000, 1_000, 10_000)).toBe(0);
  });

  test("treats non-finite position or delta as 0", () => {
    expect(clampSeekTargetMs(Number.NaN, 500, 10_000)).toBe(500);
    expect(clampSeekTargetMs(Number.NaN, -500, 10_000)).toBe(0);
    expect(clampSeekTargetMs(1_000, Number.NaN, 10_000)).toBe(1_000);
    expect(clampSeekTargetMs(Number.NaN, Number.NaN, 10_000)).toBe(0);
    expect(
      clampSeekTargetMs(Number.POSITIVE_INFINITY, 500, 10_000),
    ).toBe(500);
    expect(
      clampSeekTargetMs(1_000, Number.POSITIVE_INFINITY, 10_000),
    ).toBe(1_000);
    expect(
      clampSeekTargetMs(1_000, Number.NEGATIVE_INFINITY, 10_000),
    ).toBe(1_000);
  });

  test("unknown duration (NaN, 0, negative) enforces only the lower bound", () => {
    expect(clampSeekTargetMs(1_000, 500, Number.NaN)).toBe(1_500);
    expect(clampSeekTargetMs(1_000, -5_000, Number.NaN)).toBe(0);
    expect(clampSeekTargetMs(1_000, 500, 0)).toBe(1_500);
    expect(clampSeekTargetMs(1_000, 500, -100)).toBe(1_500);
    expect(
      clampSeekTargetMs(1_000, 500, Number.POSITIVE_INFINITY),
    ).toBe(1_500);
  });

  test("finite duration wins over overflowing targets", () => {
    expect(clampSeekTargetMs(1e308, 1e308, 10_000)).toBe(10_000);
  });

  test("non-finite target without an upper bound falls back to 0", () => {
    expect(clampSeekTargetMs(1e308, 1e308, Number.NaN)).toBe(0);
    expect(clampSeekTargetMs(1e308, 1e308, 0)).toBe(0);
  });

  test("never returns negative zero", () => {
    const result = clampSeekTargetMs(0, -0, 10_000);
    expect(result).toBe(0);
    expect(Object.is(result, -0)).toBe(false);
    expect(Object.is(clampSeekTargetMs(1_000, -1_000, 10_000), -0)).toBe(false);
  });
});

function makeTrack(videoId: string, title = `Track ${videoId}`): Track {
  return { videoId, title, artist: "Artist", durationSec: 180 };
}

function makeEntry(
  entryId: string,
  videoId: string,
  source: "user" | "radio" = "user",
): QueueEntry {
  return { entryId, track: makeTrack(videoId), source };
}

function makeLine(startMs: number, ...words: string[]): LyricLine {
  return { startMs, endMs: startMs + 4_000, words };
}

describe("partitionQueue", () => {
  const queue: QueueEntry[] = [
    makeEntry("e1", "v1"),
    makeEntry("e2", "v1", "radio"),
    makeEntry("e3", "v2"),
    makeEntry("e4", "v1"),
  ];

  test("splits after the active entry and never duplicates it", () => {
    const part = partitionQueue(queue, "e2");
    expect(part.active?.entryId).toBe("e2");
    expect(part.upNext.map((entry) => entry.entryId)).toEqual(["e3", "e4"]);
    expect(part.upNext.some((entry) => entry.entryId === "e2")).toBe(false);
  });

  test("handles active entry at the first and last positions", () => {
    expect(partitionQueue(queue, "e1").upNext.map((e) => e.entryId)).toEqual([
      "e2",
      "e3",
      "e4",
    ]);
    const last = partitionQueue(queue, "e4");
    expect(last.active?.entryId).toBe("e4");
    expect(last.upNext).toEqual([]);
  });

  test("treats an absent or null active id as no active entry", () => {
    for (const id of ["missing", null]) {
      const part = partitionQueue(queue, id);
      expect(part.active).toBeNull();
      expect(part.upNext.map((entry) => entry.entryId)).toEqual([
        "e1",
        "e2",
        "e3",
        "e4",
      ]);
    }
  });

  test("keeps duplicate videoIds as distinct entryId occurrences", () => {
    const secondDuplicate = queue[1]!;
    const part = partitionQueue(queue, secondDuplicate.entryId);
    expect(part.active).toBe(secondDuplicate);
    expect(part.upNext.map((entry) => entry.entryId)).toEqual(["e3", "e4"]);
    expect(part.upNext.map((entry) => entry.track.videoId)).toEqual(["v2", "v1"]);
    // Removing/moving e1 (same videoId) never affects e2's identity.
    const withoutFirst = queue.filter((entry) => entry.entryId !== "e1");
    expect(partitionQueue(withoutFirst, "e2").active?.entryId).toBe("e2");
  });

  test("returns copies and handles an empty queue", () => {
    const part = partitionQueue(queue, "e1");
    part.upNext.pop();
    expect(queue).toHaveLength(4);
    expect(partitionQueue([], "e1")).toEqual({ active: null, upNext: [] });
  });

  test("tolerates non-array queue input at runtime", () => {
    const part = partitionQueue(undefined as unknown as QueueEntry[], "e1");
    expect(part).toEqual({ active: null, upNext: [] });
  });
});

describe("activeLineIndex / activeLyricIndex", () => {
  const lines: LyricLine[] = [
    makeLine(0, "one"),
    makeLine(5_000, "two"),
    makeLine(10_000, "three"),
  ];

  test("returns the last line at or before positionMs", () => {
    expect(activeLineIndex(lines, -100)).toBe(0);
    expect(activeLineIndex(lines, 0)).toBe(0);
    expect(activeLineIndex(lines, 4_999)).toBe(0);
    expect(activeLineIndex(lines, 5_000)).toBe(1);
    expect(activeLineIndex(lines, 9_999)).toBe(1);
    expect(activeLineIndex(lines, 10_000)).toBe(2);
    expect(activeLineIndex(lines, 999_999)).toBe(2);
  });

  test("returns 0 before the first line and for invalid positions", () => {
    const late = [makeLine(5_000, "late")];
    expect(activeLineIndex(late, 0)).toBe(0);
    expect(activeLineIndex(lines, Number.NaN)).toBe(0);
    expect(activeLineIndex(lines, Number.NEGATIVE_INFINITY)).toBe(0);
  });

  test("returns -1 for empty or missing lines", () => {
    expect(activeLineIndex([], 0)).toBe(-1);
    expect(activeLineIndex(null, 0)).toBe(-1);
    expect(activeLineIndex(undefined, 0)).toBe(-1);
  });

  test("picks the last of duplicate start times and skips invalid startMs", () => {
    const duplicate = [
      makeLine(0, "a"),
      makeLine(5_000, "b"),
      makeLine(5_000, "c"),
      makeLine(Number.NaN, "broken"),
    ];
    expect(activeLineIndex(duplicate, 5_000)).toBe(2);
    expect(activeLineIndex(duplicate, 100_000)).toBe(2);
  });

  test("activeLyricIndex requires synced lyrics with lines", () => {
    const synced: LyricsResult = { source: "lrclib", synced: true, lines };
    const unsynced: LyricsResult = { source: "lrclib", synced: false, lines };
    const empty: LyricsResult = { source: "none", synced: true, lines: [] };
    expect(activeLyricIndex(synced, 5_000)).toBe(1);
    expect(activeLyricIndex(unsynced, 5_000)).toBe(-1);
    expect(activeLyricIndex(empty, 5_000)).toBe(-1);
    expect(activeLyricIndex(null, 5_000)).toBe(-1);
  });
});

describe("lineText", () => {
  test("joins whole words with single spaces", () => {
    expect(lineText(makeLine(0, "Hello", "world"))).toBe("Hello world");
    expect(lineText(makeLine(0, "  padded  ", "words  "))).toBe("padded words");
  });

  test("preserves Devanagari and mixed-script words without splitting characters", () => {
    expect(lineText(makeLine(0, "नमस्ते", "दुनिया"))).toBe("नमस्ते दुनिया");
    expect(lineText(makeLine(0, "Preet", "संगीत", "2026"))).toBe("Preet संगीत 2026");
  });

  test("trims and skips empty or non-string words safely", () => {
    expect(lineText(makeLine(0, "  ", "only"))).toBe("only");
    expect(lineText(makeLine(0))).toBe("");
    expect(
      lineText({ startMs: 0, endMs: 1, words: [null, "ok", 7] } as unknown as LyricLine),
    ).toBe("ok");
    expect(lineText(null)).toBe("");
    expect(lineText({ startMs: 0, endMs: 1 } as unknown as LyricLine)).toBe("");
  });
});

describe("lyricDistanceTier", () => {
  test("falls back to tier 1 when there is no active line", () => {
    expect(lyricDistanceTier(0, -1)).toBe(1);
    expect(lyricDistanceTier(5, -1)).toBe(1);
    expect(lyricDistanceTier(0, -99)).toBe(1);
  });

  test("maps distance from the active line to the 4-step InkRamp", () => {
    expect(lyricDistanceTier(3, 3)).toBe(0);
    expect(lyricDistanceTier(2, 3)).toBe(1);
    expect(lyricDistanceTier(4, 3)).toBe(1);
    expect(lyricDistanceTier(1, 3)).toBe(2);
    expect(lyricDistanceTier(5, 3)).toBe(2);
    expect(lyricDistanceTier(0, 3)).toBe(3);
    expect(lyricDistanceTier(6, 3)).toBe(3);
    expect(lyricDistanceTier(13, 3)).toBe(3);
  });
});

describe("lyricLineStyleSpec", () => {
  test("uses the near tier with weight 500 when activeIndex is negative", () => {
    expect(lyricLineStyleSpec(4, -1)).toEqual({ tier: 1, inkRole: "ink_near", weight: 500 });
    expect(lyricLineStyleSpec(0, -1)).toEqual({ tier: 1, inkRole: "ink_near", weight: 500 });
  });

  test("assigns tier, semantic ink role, and weight by distance", () => {
    const activeIndex = 5;
    expect(lyricLineStyleSpec(5, activeIndex)).toEqual({ tier: 0, inkRole: "ink_active", weight: 700 });
    expect(lyricLineStyleSpec(4, activeIndex)).toEqual({ tier: 1, inkRole: "ink_near", weight: 600 });
    expect(lyricLineStyleSpec(6, activeIndex)).toEqual({ tier: 1, inkRole: "ink_near", weight: 600 });
    expect(lyricLineStyleSpec(3, activeIndex)).toEqual({ tier: 2, inkRole: "ink_middle", weight: 500 });
    expect(lyricLineStyleSpec(7, activeIndex)).toEqual({ tier: 2, inkRole: "ink_middle", weight: 500 });
    expect(lyricLineStyleSpec(2, activeIndex)).toEqual({ tier: 3, inkRole: "ink_distant", weight: 400 });
    expect(lyricLineStyleSpec(8, activeIndex)).toEqual({ tier: 3, inkRole: "ink_distant", weight: 400 });
  });

  test("saturates at the distant tier at distance 10 and beyond", () => {
    expect(lyricLineStyleSpec(0, 10)).toEqual({ tier: 3, inkRole: "ink_distant", weight: 400 });
    expect(lyricLineStyleSpec(20, 10)).toEqual({ tier: 3, inkRole: "ink_distant", weight: 400 });
  });

  test("keeps Devanagari whole-word lineText intact alongside style specs", () => {
    const line = makeLine(1_000, "नमस्ते", "दुनिया", "Preet");
    const spec = lyricLineStyleSpec(0, 0);
    expect(spec.tier).toBe(0);
    expect(lineText(line)).toBe("नमस्ते दुनिया Preet");
    expect(line.words).toEqual(["नमस्ते", "दुनिया", "Preet"]);
  });
});

describe("edge cases (characterization)", () => {
  test("formatBoostLabel treats -0 like 0 and never emits +0.0 for tiny boosts", () => {
    expect(formatBoostLabel(-0)).toBe("Unity");
    expect(formatBoostLabel(Number.MIN_VALUE)).toBe("Unity");
    expect(formatBoostLabel(100.83)).toBe("Unity");
    expect(formatBoostLabel(100.84)).toBe("+0.1 dB");
  });

  test("clampSeekTargetMs never returns NaN, negative, or -0 for any non-finite input", () => {
    const inputs = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      0,
      -0,
      Number.MIN_VALUE,
      1e308,
    ];
    for (const a of inputs) {
      for (const b of inputs) {
        for (const d of inputs) {
          const t = clampSeekTargetMs(a, b, d);
          expect(Number.isNaN(t)).toBe(false);
          expect(t).toBeGreaterThanOrEqual(0);
          expect(Object.is(t, -0)).toBe(false);
          if (Number.isFinite(d) && d > 0) {
            expect(t).toBeLessThanOrEqual(d);
          }
        }
      }
    }
  });

  test("clampSeekTargetMs overflow to Infinity yields duration when bounded, 0 when duration is unknown", () => {
    expect(clampSeekTargetMs(1e308, 1e308, 10_000)).toBe(10_000);
    expect(clampSeekTargetMs(1e308, 1e308, Number.POSITIVE_INFINITY)).toBe(0);
    expect(clampSeekTargetMs(1e308, 1e308, -100)).toBe(0);
  });

  test("clampSeekTargetMs passes huge finite targets through when no duration bound exists", () => {
    // Documented current behavior: unknown duration only enforces the lower bound.
    expect(clampSeekTargetMs(5e307, 0, Number.NaN)).toBe(5e307);
    expect(clampSeekTargetMs(-1e9, 1e9, -5)).toBe(0);
  });

  test("formatPlaybackStatus: missing backend outranks loading, and error outranks both", () => {
    expect(
      formatPlaybackStatus({
        loading: true,
        playing: false,
        backend: "none",
        positionMs: 0,
      }),
    ).toBe("No audio backend");
    expect(
      formatPlaybackStatus({
        loading: true,
        playing: false,
        backend: "none",
        positionMs: 0,
        lastError: "boom",
      }),
    ).toBe("Playback error");
  });

  test("formatPlaybackStatus: paused at 0ms is indistinguishable from stopped", () => {
    // Characterization: the state carries no paused flag, so 0ms -> Stopped.
    expect(
      formatPlaybackStatus({
        loading: false,
        playing: false,
        backend: "mpv",
        positionMs: 0,
      }),
    ).toBe("Stopped");
    expect(
      formatPlaybackStatus({
        loading: false,
        playing: false,
        backend: "mpv",
        positionMs: Number.POSITIVE_INFINITY,
      }),
    ).toBe("Stopped");
  });

  test("formatPlaybackStatus: non-string truthy lastError is ignored (current behavior)", () => {
    // Characterization only: a truthy non-string error (e.g. an Error object or number)
    // is not treated as an error, so the state still reports Playing on a live backend.
    const state = {
      loading: false,
      playing: true,
      backend: "mpv" as const,
      positionMs: 1_000,
    };
    expect(
      formatPlaybackStatus({ ...state, lastError: "0" }),
    ).toBe("Playback error");
    expect(
      formatPlaybackStatus({
        ...state,
        lastError: { message: "boom" } as unknown as string,
      }),
    ).toBe("Playing");
  });
});

describe("clampSyncOffsetMs / formatSyncOffsetLabel", () => {
  test("clamps offsets to [-10000, +10000] and normalizes non-finite and -0", () => {
    expect(clampSyncOffsetMs(0)).toBe(0);
    expect(Object.is(clampSyncOffsetMs(-0), -0)).toBe(false);
    expect(clampSyncOffsetMs(-250)).toBe(-250);
    expect(clampSyncOffsetMs(250)).toBe(250);
    expect(clampSyncOffsetMs(15_000)).toBe(10_000);
    expect(clampSyncOffsetMs(-15_000)).toBe(-10_000);
    expect(clampSyncOffsetMs(Number.NaN)).toBe(0);
    expect(clampSyncOffsetMs(Number.POSITIVE_INFINITY)).toBe(0);
  });

  test("formats compact sync offset labels", () => {
    expect(formatSyncOffsetLabel(0)).toBe("0s");
    expect(formatSyncOffsetLabel(-250)).toBe("-0.25s");
    expect(formatSyncOffsetLabel(250)).toBe("+0.25s");
    expect(formatSyncOffsetLabel(500)).toBe("+0.5s");
    expect(formatSyncOffsetLabel(-1000)).toBe("-1s");
    expect(formatSyncOffsetLabel(1250)).toBe("+1.25s");
  });
});

describe("resolveLyricScrollY", () => {
  test("uses measured y/h when available and centers within viewport", () => {
    const measured = new Map<number, LyricLineMeasure>([
      [3, { y: 400, h: 60 }],
    ]);
    // 400 - 500 * 0.38 + 30 = 400 - 190 + 30 = 240
    expect(resolveLyricScrollY(3, 500, false, measured)).toBe(240);
  });

  test("falls back to index * (compact ? 58 : 78) when unmeasured", () => {
    const empty = new Map<number, LyricLineMeasure>();
    expect(resolveLyricScrollY(4, 0, false, empty)).toBe(312);
    expect(resolveLyricScrollY(4, 0, true, empty)).toBe(232);
    // Clamped to 0 when line is near top of viewport
    expect(resolveLyricScrollY(1, 500, false, empty)).toBe(0);
    expect(resolveLyricScrollY(-1, 500, false, empty)).toBe(0);
  });
});

describe("formatQueueSummary", () => {
  test("formats track count and remaining duration", () => {
    expect(formatQueueSummary([])).toBe("0 tracks");
    expect(formatQueueSummary([makeEntry("e1", "v1")])).toBe("1 track · 3m left");
    const twelve = Array.from({ length: 12 }, (_, i) => ({
      entryId: `e${i}`,
      source: "user" as const,
      track: { videoId: `v${i}`, title: `T${i}`, artist: "A", durationSec: 220 },
    }));
    // 12 * 220 = 2640s = 44m
    expect(formatQueueSummary(twelve)).toBe("12 tracks · 44m left");
  });

  test("handles hours and missing/invalid durations", () => {
    const longList = [
      { entryId: "a", source: "user" as const, track: { videoId: "v1", title: "A", artist: "A", durationSec: 3600 } },
      { entryId: "b", source: "user" as const, track: { videoId: "v2", title: "B", artist: "A", durationSec: 300 } },
    ];
    expect(formatQueueSummary(longList)).toBe("2 tracks · 1h 5m left");
    const noDur = [
      { entryId: "a", source: "user" as const, track: { videoId: "v1", title: "A", artist: "A" } },
      { entryId: "b", source: "user" as const, track: { videoId: "v2", title: "B", artist: "A", durationSec: Number.NaN } },
    ];
    expect(formatQueueSummary(noDur)).toBe("2 tracks");
    const shortList = [
      { entryId: "a", source: "user" as const, track: { videoId: "v1", title: "A", artist: "A", durationSec: 45 } },
    ];
    expect(formatQueueSummary(shortList)).toBe("1 track · 45s left");
  });
});

describe("pickNextAutoplayTrack / smart radio wiring", () => {
  test("re-exports selectNextSmartRadioTrack and avoids back-to-back same-artist picks", () => {
    const recent: Track[] = [
      { videoId: "prev1", title: "Prev 1", artist: "Artist A", durationSec: 200 },
    ];
    const candidates: Track[] = [
      { videoId: "a2", title: "A2", artist: "Artist A", durationSec: 210 },
      { videoId: "b1", title: "B1", artist: "Artist B", durationSec: 195 },
    ];
    const picked = pickNextAutoplayTrack(candidates, recent, { seed: 42 });
    expect(picked?.videoId).toBe("b1");
    expect(selectNextSmartRadioTrack(candidates, recent, { seed: 42 })?.videoId).toBe("b1");
  });

  test("returns null when candidate pool is empty", () => {
    expect(pickNextAutoplayTrack([], [])).toBeNull();
  });
});

const TRANSPORT_BAR_SOURCE = readFileSync(join(import.meta.dir, "TransportBar.tsx"), "utf8");

describe("unity volume detent helpers used by TransportBar", () => {
  test("snaps a four-point window around 100% to unity and leaves other steps alone", () => {
    expect(UNITY_DETENT_PCT).toBe(2);
    expect(UNITY_VOLUME_PCT).toBe(100);
    for (const pct of [98, 99, 100, 101, 102]) {
      expect(applyUnityDetent(pct)).toBe(100);
    }
    expect(applyUnityDetent(95)).toBe(95);
    expect(applyUnityDetent(105)).toBe(105);
    expect(applyUnityDetent(200)).toBe(200);
    expect(clampVolumePct(Number.NaN)).toBe(100);
  });

  test("reports crossings onto unity from either side but not resting or staying on one side", () => {
    expect(didCrossUnityDetent(95, 100)).toBe(true);
    expect(didCrossUnityDetent(95, 105)).toBe(true);
    expect(didCrossUnityDetent(105, 100)).toBe(true);
    expect(didCrossUnityDetent(105, 95)).toBe(true);
    expect(didCrossUnityDetent(100, 100)).toBe(false);
    expect(didCrossUnityDetent(80, 95)).toBe(false);
    expect(didCrossUnityDetent(120, 200)).toBe(false);
    expect(didCrossUnityDetent(Number.NaN, 100)).toBe(false);
  });
});

describe("TransportBar polish contract", () => {
  test("scrubbing drives a live tooltip and keeps both time readouts on the preview", () => {
    expect(TRANSPORT_BAR_SOURCE).toContain("const scrubMs = signal<number | null>(null);");
    expect(TRANSPORT_BAR_SOURCE).toContain('testID="transport-seek-tooltip"');
    expect(TRANSPORT_BAR_SOURCE).toContain('testID="transport-elapsed"');
    expect(TRANSPORT_BAR_SOURCE).toContain('testID="transport-time-readout"');
    expect(TRANSPORT_BAR_SOURCE).toContain("scrubMs.set(next);");
    expect(TRANSPORT_BAR_SOURCE).toContain("scrubMs.set(null);");
    expect(TRANSPORT_BAR_SOURCE).toContain("value={displayMs()}");
    expect(TRANSPORT_BAR_SOURCE).toContain("onSeekPreview(next)");
    expect(TRANSPORT_BAR_SOURCE).toContain("onSeekCommit(next)");
    expect(TRANSPORT_BAR_SOURCE).toContain("remainingMs(props.durationMs, displayMs())");
    expect(TRANSPORT_BAR_SOURCE).toContain("onLayout={(e) => {");
    expect(TRANSPORT_BAR_SOURCE).toContain('pointerEvents: "none"');
    expect(TRANSPORT_BAR_SOURCE).toContain("accessibilityValue={{ text: rightTimeText() }}");
  });

  test("unity has a visible tick, snap, haptic detent, and boost/unity readout", () => {
    expect(TRANSPORT_BAR_SOURCE).toContain('testID="transport-volume-unity-tick"');
    expect(TRANSPORT_BAR_SOURCE).toContain('testID="transport-volume-unity"');
    expect(TRANSPORT_BAR_SOURCE).toContain('testID="transport-volume-boost"');
    expect(TRANSPORT_BAR_SOURCE).toContain("applyUnityDetent(clampVolumePct(sliderNumber(raw)), UNITY_DETENT_PCT)");
    expect(TRANSPORT_BAR_SOURCE).toContain("didCrossUnityDetent(previous, next, UNITY_VOLUME_PCT)");
    expect(TRANSPORT_BAR_SOURCE).toContain('props.haptics?.trigger("detent")');
    expect(TRANSPORT_BAR_SOURCE).toContain("formatBoostLabel(volumePct())");
    expect(TRANSPORT_BAR_SOURCE).toContain("accessibilityValue={{ text: volumeStateText() }}");
    expect(TRANSPORT_BAR_SOURCE).toContain("const atUnity = () => !props.muted && volumePct() === UNITY_VOLUME_PCT;");
    expect(TRANSPORT_BAR_SOURCE).toContain("min={MIN_VOLUME_PCT}");
    expect(TRANSPORT_BAR_SOURCE).toContain("max={MAX_VOLUME_PCT}");
  });

  test("Repeat and Shuffle announce their active state and keep the action as a hint", () => {
    expect(TRANSPORT_BAR_SOURCE).toContain("function shuffleWord(on: boolean): string {");
    expect(TRANSPORT_BAR_SOURCE).toContain('return on ? "Shuffle on" : "Shuffle off";');
    expect(TRANSPORT_BAR_SOURCE).toContain("stateLabel={shuffleWord(props.shuffle)}");
    expect(TRANSPORT_BAR_SOURCE).toContain("stateLabel={repeatWord(props.repeat)}");
    expect(TRANSPORT_BAR_SOURCE).toContain("accessibilityLabel={props.stateLabel ?? props.label}");
    expect(TRANSPORT_BAR_SOURCE).toContain("accessibilityHint={props.stateLabel === undefined ? undefined : props.label}");
    expect(TRANSPORT_BAR_SOURCE).toContain('${base}, ${shuffleWord(props.shuffle)}, ${repeatWord(props.repeat)}');
  });

  test("stays token-clean, matte, and keeps the labelled 44pt controls", () => {
    const rawHex = TRANSPORT_BAR_SOURCE.match(/#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/g) ?? [];
    expect(rawHex).toEqual([]);
    expect(TRANSPORT_BAR_SOURCE).not.toContain("lit_chars");
    expect(TRANSPORT_BAR_SOURCE).not.toMatch(/\bglassProps\s*\(/);
    expect(TRANSPORT_BAR_SOURCE).not.toContain("backdropFilter:");
    expect(TRANSPORT_BAR_SOURCE).toContain("minHeight: 44");
    expect(TRANSPORT_BAR_SOURCE).toContain("diameter={44}");
    expect(TRANSPORT_BAR_SOURCE).not.toContain("testId");
  });
});

describe("crossfade clamping", () => {
  test("clamps normalized crossfade progress to [0, 1] and maps non-finite input safely", () => {
    expect(clampCrossfadeProgress(0)).toBe(0);
    expect(clampCrossfadeProgress(0.5)).toBe(0.5);
    expect(clampCrossfadeProgress(1)).toBe(1);
    expect(clampCrossfadeProgress(-0.25)).toBe(0);
    expect(clampCrossfadeProgress(-5)).toBe(0);
    expect(clampCrossfadeProgress(1.25)).toBe(1);
    expect(clampCrossfadeProgress(Number.NaN)).toBe(0);
    expect(clampCrossfadeProgress(Number.NEGATIVE_INFINITY)).toBe(0);
    expect(clampCrossfadeProgress(Number.POSITIVE_INFINITY)).toBe(1);
  });

  test("clamped progress produces finite bounded gains with pinned endpoints for every curve", () => {
    for (const curve of ["equal_power", "s_curve", "linear"] as const) {
      expect(evalCrossfadeGains(curve, -5)).toEqual({ gainOut: 1, gainIn: 0 });
      expect(evalCrossfadeGains(curve, 5)).toEqual({ gainOut: 0, gainIn: 1 });
      expect(evalCrossfadeGains(curve, Number.NaN)).toEqual({ gainOut: 1, gainIn: 0 });
      expect(evalCrossfadeGains(curve, Number.NEGATIVE_INFINITY)).toEqual({
        gainOut: 1,
        gainIn: 0,
      });
      expect(evalCrossfadeGains(curve, Number.POSITIVE_INFINITY)).toEqual({
        gainOut: 0,
        gainIn: 1,
      });
      for (const progress of [-1, 0, 0.25, 0.5, 0.75, 1, 2]) {
        const { gainOut, gainIn } = evalCrossfadeGains(curve, progress);
        expect(Number.isFinite(gainOut)).toBe(true);
        expect(Number.isFinite(gainIn)).toBe(true);
        expect(gainOut).toBeGreaterThanOrEqual(0);
        expect(gainOut).toBeLessThanOrEqual(1);
        expect(gainIn).toBeGreaterThanOrEqual(0);
        expect(gainIn).toBeLessThanOrEqual(1);
      }
    }
  });

  test("clamps crossfade duration to [0, 12000] ms and rounds to whole milliseconds", () => {
    try {
      expect(setCrossfadeMs(Number.NEGATIVE_INFINITY)).toBe(0);
      expect(setCrossfadeMs(-500)).toBe(0);
      expect(setCrossfadeMs(-0)).toBe(0);
      expect(setCrossfadeMs(0)).toBe(0);
      expect(setCrossfadeMs(4500.6)).toBe(4501);
      expect(setCrossfadeMs(12_000)).toBe(12_000);
      expect(setCrossfadeMs(99_999)).toBe(12_000);
      expect(setCrossfadeMs(Number.POSITIVE_INFINITY)).toBe(12_000);
    } finally {
      bridgeState.crossfadeMs = 0;
    }
  });
});

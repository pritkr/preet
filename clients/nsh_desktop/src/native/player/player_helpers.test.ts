import { describe, expect, test } from "bun:test";
import {
  canMoveQueueEntry,
  clampSeekTargetMs,
  formatBoostLabel,
  formatPlaybackStatus,
  formatRepeatLabel,
  nextRepeatMode,
  type PlaybackBackend,
  type PlaybackStatusState,
  type RepeatMode,
} from "./player_helpers";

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

describe("canMoveQueueEntry", () => {
  const queue = ["p1", "p2", "r1", "r2"].map((videoId) => ({ videoId }));
  const pinnedIds = new Set(["p1", "p2"]);

  test("allows moves within a section and blocks the list ends", () => {
    expect(canMoveQueueEntry(queue, 0, 1, pinnedIds)).toBe(true);
    expect(canMoveQueueEntry(queue, 1, -1, pinnedIds)).toBe(true);
    expect(canMoveQueueEntry(queue, 2, 1, pinnedIds)).toBe(true);
    expect(canMoveQueueEntry(queue, 3, -1, pinnedIds)).toBe(true);

    expect(canMoveQueueEntry(queue, 0, -1, pinnedIds)).toBe(false);
    expect(canMoveQueueEntry(queue, 3, 1, pinnedIds)).toBe(false);
  });

  test("blocks moves across the pinned Up Next / Autoplay Radio boundary", () => {
    // QueuePanel renders pinned and radio entries as separate sections, so
    // swapping p2 with r1 would be a visual no-op.
    expect(canMoveQueueEntry(queue, 1, 1, pinnedIds)).toBe(false);
    expect(canMoveQueueEntry(queue, 2, -1, pinnedIds)).toBe(false);
  });

  test("blocks moves across interleaved sections even when both are pinned", () => {
    const interleaved = ["p1", "r1", "p2"].map((videoId) => ({ videoId }));
    expect(canMoveQueueEntry(interleaved, 0, 1, pinnedIds)).toBe(false);
    expect(canMoveQueueEntry(interleaved, 2, -1, pinnedIds)).toBe(false);
  });

  test("rejects empty lists, out-of-range and non-numeric indices", () => {
    expect(canMoveQueueEntry([], 0, 1, pinnedIds)).toBe(false);
    expect(canMoveQueueEntry([], 0, -1, pinnedIds)).toBe(false);
    expect(canMoveQueueEntry(queue, -1, 1, pinnedIds)).toBe(false);
    expect(canMoveQueueEntry(queue, 4, -1, pinnedIds)).toBe(false);
    expect(canMoveQueueEntry(queue, Number.NaN, 1, pinnedIds)).toBe(false);
    expect(canMoveQueueEntry(queue, 0, 2 as unknown as -1 | 1, pinnedIds)).toBe(false);
  });

  test("treats an empty pinnedIds set as a single radio section", () => {
    const radio = ["a", "b"].map((videoId) => ({ videoId }));
    expect(canMoveQueueEntry(radio, 0, 1, new Set())).toBe(true);
    expect(canMoveQueueEntry(radio, 1, -1, new Set())).toBe(true);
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

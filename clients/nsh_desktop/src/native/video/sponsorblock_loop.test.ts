import { describe, expect, it } from "bun:test";
import type { SkipSegment } from "../../api/sponsorblock_ryd";
import {
  acceptNotifiedSponsorBlockSegment,
  createSponsorBlockLoopState,
  dismissSponsorBlockBanner,
  resolveCategoryMode,
  stepSponsorBlockLoop,
  undoSponsorBlockSkip,
  type SponsorBlockModeMap,
} from "./sponsorblock_loop";

const SPONSOR: SkipSegment = {
  startMs: 10_000,
  endMs: 30_000,
  category: "sponsor",
  uuid: "seg-sponsor-1",
};

const SELFPROMO: SkipSegment = {
  startMs: 45_000,
  endMs: 60_000,
  category: "selfpromo",
  uuid: "seg-selfpromo-1",
};

const INTERACTION: SkipSegment = {
  startMs: 70_000,
  endMs: 80_000,
  category: "interaction",
  uuid: "seg-interaction-1",
};

describe("sponsorblock_loop", () => {
  it("resolves default and overridden per-category modes safely", () => {
    expect(resolveCategoryMode("sponsor")).toBe("skip");
    expect(resolveCategoryMode("intro")).toBe("skip");
    expect(resolveCategoryMode("selfpromo")).toBe("notify");
    expect(resolveCategoryMode("interaction")).toBe("off");

    const custom: SponsorBlockModeMap = { sponsor: "notify", interaction: "skip" };
    expect(resolveCategoryMode("sponsor", custom)).toBe("notify");
    expect(resolveCategoryMode("interaction", custom)).toBe("skip");
    expect(resolveCategoryMode("outro", custom)).toBe("skip");
  });

  it("skips a matching segment once and never loops on boundary ticks or overshoot", () => {
    const state0 = createSponsorBlockLoopState();
    const res1 = stepSponsorBlockLoop(state0, 10_000, [SPONSOR], { enabled: true });
    expect(res1.action).toBe("skip");
    expect(res1.seekToMs).toBe(30_000);
    expect(res1.segment?.uuid).toBe("seg-sponsor-1");
    expect(res1.banner?.undoFromMs).toBe(10_000);
    expect(res1.banner?.skippedToMs).toBe(30_000);
    expect(res1.message).toBe("Skipped sponsor");

    // Exact exit boundary never re-skips
    const res2 = stepSponsorBlockLoop(res1.state, 30_000, [SPONSOR], { enabled: true });
    expect(res2.action).toBe("none");
    expect(res2.seekToMs).toBeNull();

    // Decoder snap slightly before exit boundary (within hysteresis) never re-skips
    const res3 = stepSponsorBlockLoop(res2.state, 29_850, [SPONSOR], {
      enabled: true,
      hysteresisMs: 250,
    });
    expect(res3.action).toBe("none");

    // Re-entering the same segment after skip never loops
    const res4 = stepSponsorBlockLoop(res3.state, 15_000, [SPONSOR], { enabled: true });
    expect(res4.action).toBe("none");
  });

  it("supports manual Undo returning to segment start without immediate re-skip", () => {
    const state0 = createSponsorBlockLoopState();
    const skipped = stepSponsorBlockLoop(state0, 12_500, [SPONSOR], { enabled: true });
    expect(skipped.action).toBe("skip");
    expect(skipped.seekToMs).toBe(30_000);

    const undone = undoSponsorBlockSkip(skipped.state);
    expect(undone.seekToMs).toBe(10_000);
    expect(undone.state.activeBanner).toBeNull();

    // Playing from segment start right through the segment must NOT re-skip
    for (const pos of [10_000, 10_050, 15_000, 29_999]) {
      const tick = stepSponsorBlockLoop(undone.state, pos, [SPONSOR], { enabled: true });
      expect(tick.action).toBe("none");
      expect(tick.seekToMs).toBeNull();
    }
  });

  it("handles undo when there is no active banner as a safe no-op", () => {
    const state0 = createSponsorBlockLoopState();
    const undone = undoSponsorBlockSkip(state0);
    expect(undone.seekToMs).toBeNull();
    expect(undone.state).toBe(state0);
  });

  it("does not trigger a micro-skip when entering near the exit edge inside hysteresis", () => {
    const state0 = createSponsorBlockLoopState();
    const tick = stepSponsorBlockLoop(state0, 29_850, [SPONSOR], {
      enabled: true,
      hysteresisMs: 250,
    });
    expect(tick.action).toBe("none");
    expect(tick.seekToMs).toBeNull();
  });

  it("still skips a short segment when entered at exact startMs", () => {
    const shortSeg: SkipSegment = {
      startMs: 5_000,
      endMs: 5_200,
      category: "intro",
      uuid: "seg-short-1",
    };
    const res = stepSponsorBlockLoop(createSponsorBlockLoopState(), 5_000, [shortSeg], {
      enabled: true,
      hysteresisMs: 250,
    });
    expect(res.action).toBe("skip");
    expect(res.seekToMs).toBe(5_200);
  });

  it("enforces per-category skip | notify | off modes and notifies only once", () => {
    const segments = [SPONSOR, SELFPROMO, INTERACTION];
    const config = {
      enabled: true,
      modes: {
        sponsor: "skip" as const,
        selfpromo: "notify" as const,
        interaction: "off" as const,
      },
    };

    const s0 = createSponsorBlockLoopState();

    // `off` category is ignored completely
    const offRes = stepSponsorBlockLoop(s0, 72_000, segments, config);
    expect(offRes.action).toBe("none");
    expect(offRes.seekToMs).toBeNull();

    // `notify` emits once without seeking
    const notify1 = stepSponsorBlockLoop(offRes.state, 46_000, segments, config);
    expect(notify1.action).toBe("notify");
    expect(notify1.seekToMs).toBeNull();
    expect(notify1.segment?.uuid).toBe("seg-selfpromo-1");
    expect(notify1.message).toBe("Self-promo segment ahead");

    // Subsequent ticks inside the same notified segment do not spam
    const notify2 = stepSponsorBlockLoop(notify1.state, 50_000, segments, config);
    expect(notify2.action).toBe("none");

    // Accepting the notification skips cleanly and sets Undo banner
    const accepted = acceptNotifiedSponsorBlockSegment(notify2.state, SELFPROMO);
    expect(accepted.action).toBe("skip");
    expect(accepted.seekToMs).toBe(60_000);
    expect(accepted.banner?.undoFromMs).toBe(45_000);

    // Dismissing banner keeps segment suppressed
    const dismissed = dismissSponsorBlockBanner(accepted.state);
    expect(dismissed.activeBanner).toBeNull();
    expect(stepSponsorBlockLoop(dismissed, 47_000, segments, config).action).toBe("none");
  });

  it("does nothing when disabled or given invalid positions", () => {
    const s0 = createSponsorBlockLoopState();
    expect(stepSponsorBlockLoop(s0, 15_000, [SPONSOR], { enabled: false }).action).toBe("none");
    expect(stepSponsorBlockLoop(s0, -5, [SPONSOR], { enabled: true }).action).toBe("none");
    expect(stepSponsorBlockLoop(s0, Number.NaN, [SPONSOR], { enabled: true }).action).toBe("none");
  });

  it("merges touching segments so boundary jumps do not chain-loop", () => {
    const a: SkipSegment = { startMs: 10_000, endMs: 20_000, category: "sponsor", uuid: "a" };
    const b: SkipSegment = { startMs: 20_000, endMs: 30_000, category: "intro", uuid: "b" };
    const res = stepSponsorBlockLoop(createSponsorBlockLoopState(), 10_000, [a, b], {
      enabled: true,
    });
    expect(res.action).toBe("skip");
    expect(res.seekToMs).toBe(30_000);
    expect(stepSponsorBlockLoop(res.state, 30_000, [a, b], { enabled: true }).action).toBe("none");
  });
});

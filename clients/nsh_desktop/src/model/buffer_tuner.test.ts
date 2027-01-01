import { describe, expect, it } from "bun:test";
import {
  classifyNetwork,
  DEFAULT_QUALITY_TIER,
  FAST_RATIO_THRESHOLD,
  MAX_READ_AHEAD_SECONDS,
  MIN_READ_AHEAD_SECONDS,
  normalizeQualityTier,
  normalizeThroughputKbps,
  QUALITY_BITRATE_KBPS,
  qualityBitrateKbps,
  SLOW_RATIO_THRESHOLD,
  tuneBuffer,
} from "./buffer_tuner";

describe("buffer_tuner", () => {
  it("maps quality tiers to bitrates and sanitizes unknown tiers", () => {
    expect(QUALITY_BITRATE_KBPS.low).toBe(48);
    expect(QUALITY_BITRATE_KBPS.normal).toBe(128);
    expect(QUALITY_BITRATE_KBPS.high).toBe(256);
    expect(qualityBitrateKbps("low")).toBe(48);
    expect(qualityBitrateKbps("high")).toBe(256);
    expect(qualityBitrateKbps("ultra")).toBe(QUALITY_BITRATE_KBPS[DEFAULT_QUALITY_TIER]);
    expect(qualityBitrateKbps(null)).toBe(QUALITY_BITRATE_KBPS.normal);
    expect(normalizeQualityTier("bogus")).toBe("normal");
    expect(normalizeQualityTier("high")).toBe("high");
  });

  it("sanitizes throughput values", () => {
    expect(normalizeThroughputKbps(800)).toBe(800);
    expect(normalizeThroughputKbps(0)).toBeNull();
    expect(normalizeThroughputKbps(-5)).toBeNull();
    expect(normalizeThroughputKbps(Number.NaN)).toBeNull();
    expect(normalizeThroughputKbps(Number.POSITIVE_INFINITY)).toBeNull();
    expect(normalizeThroughputKbps("800" as never)).toBeNull();
    expect(normalizeThroughputKbps(undefined)).toBeNull();
  });

  it("classifies network from throughput relative to bitrate", () => {
    expect(classifyNetwork(null, 128, false)).toBe("unknown");
    expect(classifyNetwork(1000, 128, true)).toBe("offline");
    expect(classifyNetwork(10, 256, false)).toBe("slow");
    expect(classifyNetwork(128 * SLOW_RATIO_THRESHOLD - 1, 128, false)).toBe("slow");
    expect(classifyNetwork(128 * SLOW_RATIO_THRESHOLD, 128, false)).toBe("moderate");
    expect(classifyNetwork(128 * FAST_RATIO_THRESHOLD - 1, 128, false)).toBe("moderate");
    expect(classifyNetwork(128 * FAST_RATIO_THRESHOLD, 128, false)).toBe("fast");
  });

  it("deepens read-ahead on slow links and shrinks it on fast links", () => {
    const slow = tuneBuffer({ throughputKbps: 100, quality: "normal" });
    const fast = tuneBuffer({ throughputKbps: 5000, quality: "normal" });
    expect(slow.networkClass).toBe("slow");
    expect(fast.networkClass).toBe("fast");
    expect(slow.readAheadSeconds).toBeGreaterThan(fast.readAheadSeconds);
    expect(slow.readAheadSeconds).toBeLessThanOrEqual(MAX_READ_AHEAD_SECONDS);
    expect(fast.readAheadSeconds).toBeGreaterThanOrEqual(MIN_READ_AHEAD_SECONDS);
    expect(slow.targetBufferBytes).toBeGreaterThan(fast.targetBufferBytes);
  });

  it("adapts class by quality tier at the same throughput", () => {
    const low = tuneBuffer({ throughputKbps: 400, quality: "low" });
    const high = tuneBuffer({ throughputKbps: 400, quality: "high" });
    expect(low.networkClass).toBe("fast");
    expect(high.networkClass).toBe("moderate");
    expect(high.readAheadSeconds).toBeGreaterThan(low.readAheadSeconds);
    expect(high.targetBufferBytes).toBeGreaterThan(low.targetBufferBytes);
  });

  it("computes target buffer bytes from read-ahead seconds and bitrate", () => {
    const plan = tuneBuffer({ throughputKbps: 5000, quality: "high" });
    expect(plan.readAheadSeconds).toBe(8);
    expect(plan.targetBufferBytes).toBe(Math.ceil((8 * 256 * 1000) / 8));
    expect(plan.canPrefetch).toBe(true);
    expect(plan.prefetchTrackCount).toBe(2);
  });

  it("caps buffers and disables prefetch on metered links", () => {
    const unmetered = tuneBuffer({ throughputKbps: 5000, quality: "normal" });
    const metered = tuneBuffer({ throughputKbps: 5000, quality: "normal", metered: true });
    expect(metered.metered).toBe(true);
    expect(metered.networkClass).toBe("fast");
    expect(metered.readAheadSeconds).toBeLessThan(unmetered.readAheadSeconds);
    expect(metered.targetBufferBytes).toBeLessThan(unmetered.targetBufferBytes);
    expect(metered.prefetchTrackCount).toBe(0);
    expect(unmetered.prefetchTrackCount).toBe(2);
    expect(metered.canPrefetch).toBe(true);

    const slowMetered = tuneBuffer({ throughputKbps: 50, quality: "high", metered: true });
    expect(slowMetered.networkClass).toBe("slow");
    expect(slowMetered.prefetchTrackCount).toBe(0);
    expect(slowMetered.readAheadSeconds).toBe(12);
  });

  it("disables all prefetch and buffers when offline", () => {
    const offline = tuneBuffer({ throughputKbps: 9000, quality: "high", offline: true });
    expect(offline.offline).toBe(true);
    expect(offline.networkClass).toBe("offline");
    expect(offline.readAheadSeconds).toBe(0);
    expect(offline.targetBufferBytes).toBe(0);
    expect(offline.prefetchTrackCount).toBe(0);
    expect(offline.canPrefetch).toBe(false);
  });

  it("uses conservative defaults for unknown or malformed input", () => {
    const unknown = tuneBuffer({ quality: "normal" });
    expect(unknown.networkClass).toBe("unknown");
    expect(unknown.throughputKbps).toBeNull();
    expect(unknown.readAheadSeconds).toBe(12);
    expect(unknown.prefetchTrackCount).toBe(1);
    expect(unknown.canPrefetch).toBe(true);

    const meteredUnknown = tuneBuffer({ metered: true });
    expect(meteredUnknown.readAheadSeconds).toBe(6);
    expect(meteredUnknown.prefetchTrackCount).toBe(0);

    expect(tuneBuffer(undefined)).toEqual(tuneBuffer({}));
    expect(tuneBuffer(null)).toEqual(tuneBuffer({}));
    expect(tuneBuffer({ throughputKbps: -1, quality: "weird" as never })).toEqual(
      tuneBuffer({ quality: "normal" }),
    );
    expect(tuneBuffer({ throughputKbps: Number.NaN, metered: "yes" as never }).metered).toBe(false);
  });

  it("never mutates the input hints", () => {
    const input = { throughputKbps: 700, quality: "high" as const, metered: true, offline: false };
    const copy = { ...input };
    tuneBuffer(input);
    expect(input).toEqual(copy);
  });
});

describe("buffer_tuner adversarial regressions", () => {
  it("treats NaN/Infinity/non-positive throughput or bitrate as unknown", () => {
    expect(classifyNetwork(Number.NaN, 128, false)).toBe("unknown");
    expect(classifyNetwork(Number.POSITIVE_INFINITY, 128, false)).toBe("unknown");
    expect(classifyNetwork(-100, 128, false)).toBe("unknown");
    expect(classifyNetwork(1000, Number.NaN, false)).toBe("unknown");
    expect(classifyNetwork(1000, 0, false)).toBe("unknown");
    expect(classifyNetwork(1000, -128, false)).toBe("unknown");
    const plan = tuneBuffer({ throughputKbps: Number.POSITIVE_INFINITY, quality: "high" });
    expect(plan.networkClass).toBe("unknown");
    expect(plan.throughputKbps).toBeNull();
  });
});

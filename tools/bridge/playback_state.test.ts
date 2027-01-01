import { describe, expect, test } from "bun:test";

import {
  DEFAULT_EQ_BANDS,
  IOS_USER_AGENT,
  MAX_ERROR_LEN,
  type PlaybackEvent,
  type StreamMeta,
  buildExtendedPlaybackSnapshot,
  buildPlaybackSnapshot,
  bumpCommittedQueueRev,
  clearStreams,
  createPlaybackState,
  emitPlaybackEvent,
  estimatePositionMs,
  extractFatalStderrReason,
  getBridgeMeta,
  isValidAudioQuality,
  lookupStream,
  normalizeEqBands,
  redactErrorText,
  redactUrl,
  registerStream,
  resetPlaybackFields,
  resolveStreamMode,
  subscribePlaybackEvents,
  unregisterStream,
} from "./playback_state";

function makeStream(token: string): StreamMeta {
  return {
    url: `https://example.test/${token}`,
    token,
    totalSize: 1024,
    contentType: "audio/webm",
    supportsRange: true,
    userAgent: "test-agent",
    anonymousOnly: false,
  };
}

describe("bridge playback_state", () => {
  test("initializes unique bridgeEpochId and zero committedQueueRev", () => {
    const a = createPlaybackState();
    const b = createPlaybackState();
    expect(a.bridgeEpochId.length).toBeGreaterThanOrEqual(8);
    expect(a.bridgeEpochId).not.toBe(b.bridgeEpochId);
    expect(a.committedQueueRev).toBe(0);
    expect(getBridgeMeta(a)).toEqual({
      bridgeEpochId: a.bridgeEpochId,
      committedQueueRev: 0,
    });
  });

  test("bumps committedQueueRev monotonically and preserves it across resets", () => {
    const s = createPlaybackState("epoch-test-1");
    expect(bumpCommittedQueueRev(s)).toBe(1);
    expect(bumpCommittedQueueRev(s)).toBe(2);
    resetPlaybackFields(s);
    expect(s.bridgeEpochId).toBe("epoch-test-1");
    expect(s.committedQueueRev).toBe(2);
    expect(bumpCommittedQueueRev(s)).toBe(3);
  });

  test("includes bridgeEpochId and committedQueueRev in playback snapshot", () => {
    const s = createPlaybackState("epoch-snap-9");
    s.playing = true;
    s.paused = false;
    s.volumePct = 125;
    s.startOffsetMs = 1000;
    s.startedAtMs = 5000;
    bumpCommittedQueueRev(s);

    const posMs = estimatePositionMs(s, 7500);
    expect(posMs).toBe(3500);

    const snap = buildPlaybackSnapshot("mpv", posMs, s);
    expect(snap).toEqual({
      playing: true,
      paused: false,
      ended: false,
      lastError: null,
      positionMs: 3500,
      volumePct: 125,
      backend: "mpv",
      bridgeEpochId: "epoch-snap-9",
      committedQueueRev: 1,
    });
  });

  test("validates audio quality, normalizes EQ bands, scales position by speed, and emits events", () => {
    expect(isValidAudioQuality("low")).toBe(true);
    expect(isValidAudioQuality("medium")).toBe(true);
    expect(isValidAudioQuality("high")).toBe(true);
    expect(isValidAudioQuality("opus")).toBe(true);
    expect(isValidAudioQuality("lossless")).toBe(false);

    expect(normalizeEqBands([-20, 1.24, 15, Number.NaN])).toEqual([-12, 1.2, 12, 0, 0, 0, 0, 0, 0, 0]);

    const s = createPlaybackState("epoch-ext-1");
    s.playing = true;
    s.speed = 1.5;
    s.startOffsetMs = 1000;
    s.startedAtMs = 5000;
    s.muted = true;
    s.audioQuality = "opus";
    s.normalize = true;
    s.crossfadeMs = 2500;
    expect(estimatePositionMs(s, 7000)).toBe(4000);

    const ext = buildExtendedPlaybackSnapshot("mpv", 4000, s);
    expect(ext.muted).toBe(true);
    expect(ext.speed).toBe(1.5);
    expect(ext.audioQuality).toBe("opus");
    expect(ext.normalize).toBe(true);
    expect(ext.gapless).toBe(true);
    expect(ext.crossfadeMs).toBe(2500);

    const received: PlaybackEvent[] = [];
    const unsub = subscribePlaybackEvents((e) => received.push(e));
    emitPlaybackEvent("speed", { speed: 1.5 }, s);
    unsub();
    emitPlaybackEvent("stopped", {}, s);
    expect(received.length).toBe(1);
    expect(received[0].type).toBe("speed");
    expect(received[0].bridgeEpochId).toBe("epoch-ext-1");
  });

  test("registers, looks up, unregisters and clears streams with legacy fallback", () => {
    const s = createPlaybackState("epoch-streams-1");
    expect(s.streams.size).toBe(0);

    const first = makeStream("tok-a");
    const second = makeStream("tok-b");
    registerStream(first, s);
    registerStream(second, s);
    expect(s.streams.size).toBe(2);
    expect(lookupStream("tok-a", s)).toBe(first);
    expect(lookupStream("missing", s)).toBeNull();

    unregisterStream("tok-a", s);
    expect(s.streams.has("tok-a")).toBe(false);
    expect(lookupStream("tok-a", s)).toBeNull();

    const removed = clearStreams(s);
    expect(removed).toEqual([second]);
    expect(s.streams.size).toBe(0);

    // Legacy direct assignment fallback.
    const legacy = makeStream("legacy-tok");
    s.stream = legacy;
    expect(lookupStream("legacy-tok", s)).toBe(legacy);
    expect(lookupStream("other", s)).toBeNull();
    s.stream = null;
    expect(lookupStream("legacy-tok", s)).toBeNull();
  });

  test("resolves stream mode strictly to native regardless of env", () => {
    expect(resolveStreamMode({})).toBe("native");
    expect(resolveStreamMode({ PREET_STREAM_MODE: "" })).toBe("native");
    expect(resolveStreamMode({ PREET_STREAM_MODE: "YTDLP-BUFFER" })).toBe("native");
    expect(resolveStreamMode({ PREET_STREAM_MODE: "native" })).toBe("native");
    expect(resolveStreamMode({ PREET_STREAM_MODE: "  Native  " })).toBe("native");
  });

  test("resetPlaybackFields clears streams and queued lookahead fields", () => {
    const s = createPlaybackState("epoch-reset-streams");
    registerStream(makeStream("tok-x"), s);
    s.stream = makeStream("legacy");
    s.nextQueuedVideoId = "vid-1";
    s.nextQueuedStreamToken = "tok-x";
    s.nextQueuedUrl = "https://example.test/next";

    const result = resetPlaybackFields(s);
    expect(result.proc).toBeNull();
    expect(result.abort).toBeNull();
    expect(result.streams.map((m) => m.token)).toEqual(["tok-x"]);
    expect(s.streams.size).toBe(0);
    expect(s.stream).toBeNull();
    expect(s.nextQueuedVideoId).toBeNull();
    expect(s.nextQueuedStreamToken).toBeNull();
    expect(s.nextQueuedUrl).toBeNull();
  });

  test("estimates paused and accumulated-pause positions and copies extended snapshot eqBands", () => {
    const pausedState = createPlaybackState("epoch-paused");
    pausedState.playing = true;
    pausedState.paused = true;
    pausedState.pausedAtMs = 9_000;
    pausedState.startedAtMs = 5_000;
    pausedState.speed = 2;
    pausedState.startOffsetMs = 1_000;
    // now is ignored while paused; elapsed uses pausedAtMs.
    expect(estimatePositionMs(pausedState, 50_000)).toBe(9_000);

    const accumulated = createPlaybackState("epoch-accum");
    accumulated.playing = true;
    accumulated.startedAtMs = 5_000;
    accumulated.accumulatedPausedMs = 2_000;
    accumulated.startOffsetMs = 500;
    expect(estimatePositionMs(accumulated, 10_000)).toBe(3_500);

    accumulated.playing = false;
    expect(estimatePositionMs(accumulated, 10_000)).toBe(500);

    accumulated.eqBands = [3, -1, 0, 0, 0, 0, 0, 0, 0, 0];
    const extended = buildExtendedPlaybackSnapshot("none", 0, accumulated);
    extended.eqBands[0] = 11;
    expect(accumulated.eqBands[0]).toBe(3);
  });

  test("resetPlaybackFields preserves queue revision/settings and honors clearError and bumpOpSeq flags", () => {
    const s = createPlaybackState("epoch-reset-flags");
    s.playbackOpSeq = 7;
    s.generation = 3;
    s.lastError = "previous failure";
    s.volumePct = 80;
    s.speed = 1.25;
    s.audioQuality = "medium";
    s.eqBands = [1, 2, 0, 0, 0, 0, 0, 0, 0, 0];
    s.muted = true;
    s.normalize = true;
    s.crossfadeMs = 1_000;
    s.url = "https://example.test/stream";
    s.hlsManifestUrl = "https://example.test/manifest.m3u8";
    s.isHls = true;
    s.hlsFallbackAttempted = true;
    s.anonymousOnly = true;
    s.userAgent = "custom-agent";
    s.playing = true;
    s.paused = true;
    s.ended = true;
    bumpCommittedQueueRev(s);

    const returned = resetPlaybackFields(s, false, false);
    expect(returned).toEqual({ proc: null, abort: null, streams: [] });
    expect(s.generation).toBe(4);
    expect(s.playbackOpSeq).toBe(7);
    expect(s.lastError).toBe("previous failure");
    expect(s.bridgeEpochId).toBe("epoch-reset-flags");
    expect(s.committedQueueRev).toBe(1);
    expect(s.playing).toBe(false);
    expect(s.paused).toBe(false);
    expect(s.ended).toBe(false);
    expect(s.url).toBeNull();
    expect(s.hlsManifestUrl).toBeNull();
    expect(s.isHls).toBe(false);
    expect(s.hlsFallbackAttempted).toBe(false);
    expect(s.anonymousOnly).toBe(false);
    expect(s.userAgent).toBe(IOS_USER_AGENT);
    expect(s.startOffsetMs).toBe(0);
    expect(s.startedAtMs).toBe(0);
    expect(s.pausedAtMs).toBe(0);
    expect(s.accumulatedPausedMs).toBe(0);
    // Playback preferences are intentionally preserved.
    expect(s.volumePct).toBe(80);
    expect(s.speed).toBe(1.25);
    expect(s.audioQuality).toBe("medium");
    expect(s.eqBands).toEqual([1, 2, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(s.muted).toBe(true);
    expect(s.normalize).toBe(true);
    expect(s.crossfadeMs).toBe(1_000);

    // Defaults bump op seq and clear errors.
    s.lastError = "clear me";
    resetPlaybackFields(s);
    expect(s.playbackOpSeq).toBe(8);
    expect(s.generation).toBe(5);
    expect(s.lastError).toBeNull();
  });

  test("isolates throwing event listeners and delivers events to remaining listeners", () => {
    const s = createPlaybackState("epoch-listener");
    const seen: PlaybackEvent[] = [];
    const unsubBad = subscribePlaybackEvents(() => {
      throw new Error("listener boom");
    });
    const unsubGood = subscribePlaybackEvents((e) => seen.push(e));
    try {
      emitPlaybackEvent("volume", { volumePct: 55 }, s);
    } finally {
      unsubBad();
      unsubGood();
    }
    emitPlaybackEvent("mute", { muted: true }, s);

    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      type: "volume",
      volumePct: 55,
      bridgeEpochId: "epoch-listener",
    });
    expect(typeof seen[0].atMs).toBe("number");
  });

  test("normalizes malformed EQ inputs, bounds entries, and validates quality strings", () => {
    expect(normalizeEqBands(undefined)).toEqual([...DEFAULT_EQ_BANDS]);
    expect(normalizeEqBands("nope")).toEqual([...DEFAULT_EQ_BANDS]);
    expect(normalizeEqBands([1.25, "2", Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 12.06, -12.06, 5, 4, 3, 2, 1, 99]))
      .toEqual([1.3, 0, 0, 0, 12, -12, 5, 4, 3, 2]);
    expect(normalizeEqBands([])).toEqual([...DEFAULT_EQ_BANDS]);

    expect(isValidAudioQuality("lossless")).toBe(false);
    expect(isValidAudioQuality("")).toBe(false);
    expect(isValidAudioQuality(null)).toBe(false);
    expect(isValidAudioQuality(42)).toBe(false);
    expect(isValidAudioQuality("OPUS")).toBe(false);
  });

  test("overwrites duplicate stream tokens, handles missing removals, and redacts URLs/errors", () => {
    const s = createPlaybackState("epoch-streams-edge");
    const first = makeStream("dup");
    const replacement = makeStream("dup");
    registerStream(first, s);
    registerStream(replacement, s);
    expect(s.streams.size).toBe(1);
    expect(lookupStream("dup", s)).toBe(replacement);
    unregisterStream("missing", s);
    expect(s.streams.size).toBe(1);
    expect(clearStreams(s)).toEqual([replacement]);
    expect(clearStreams(s)).toEqual([]);

    expect(redactUrl("https://rr1.googlevideo.com/videoplayback?expire=1&sig=secret")).toBe(
      "https://rr1.googlevideo.com/[redacted]",
    );
    expect(redactUrl("http://example.test:8080/a/b")).toBe("http://example.test:8080/[redacted]");
    expect(redactUrl("not a url")).toBe("[invalid-url]");
    expect(redactUrl(null)).toBe("[invalid-url]");

    expect(redactErrorText("")).toBe("");
    expect(redactErrorText(null)).toBe("");
    expect(redactErrorText("  HTTP 403 for https://rr1.googlevideo.com/x   retry  ")).toBe(
      "HTTP 403 for [url] retry",
    );
    const longError = redactErrorText("x".repeat(MAX_ERROR_LEN + 50));
    expect(longError.length).toBe(MAX_ERROR_LEN);
    expect(longError.endsWith("...")).toBe(true);

    expect(extractFatalStderrReason("")).toBeNull();
    expect(extractFatalStderrReason("warning only\nstill fine")).toBeNull();
    expect(
      extractFatalStderrReason(
        "noise\nHTTP error 403 for https://rr1.googlevideo.com/videoplayback?sig=secret\nmore",
      ),
    ).toBe("HTTP error 403 for [url]");
    expect(extractFatalStderrReason("   \npartial file\n")).toBe("partial file");
  });
});

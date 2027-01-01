import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, unlinkSync } from "node:fs";
import net from "node:net";

import {
  BACKEND,
  DEFAULT_CROSSFADE_CURVE,
  LIMITER_CEILING,
  LIMITER_CEILING_DB,
  LIMITER_FILTER,
  buildAudioFilter,
  computePreampHeadroomDb,
  evalCrossfadeGains,
  forceKillAndCleanup,
  getCrossfadeCurve,
  getLiveSubprocessCount,
  ipcSocketPath,
  needsBrickwallLimiter,
  normalizeQualityTier,
  getStatus,
  isWithinSeekableRanges,
  isValidYouTubeVideoId,
  queueNextUrl,
  resolvePipePositionMs,
  seekToPosition,
  setAudioQuality,
  setCrossfadeCurve,
  setCrossfadeMs,
  setEqualizerBands,
  setGapless,
  setMuted,
  setNormalize,
  setSpeed,
  setVolumeLevel,
  shouldUseYtdlpBuffer,
  stopChild,
} from "./mpv_engine";
import {
  DEFAULT_EQ_BANDS,
  type PlaybackEvent,
  state,
  subscribePlaybackEvents,
} from "./playback_state";

afterEach(() => {
  state.playing = false;
  state.paused = false;
  state.volumePct = 100;
  state.muted = false;
  state.speed = 1.0;
  state.audioQuality = "high";
  state.eqBands = [...DEFAULT_EQ_BANDS];
  state.normalize = false;
  state.gapless = true;
  state.crossfadeMs = 0;
  setCrossfadeCurve(DEFAULT_CROSSFADE_CURVE);
  state.nextQueuedUrl = null;
  state.startOffsetMs = 0;
  state.startedAtMs = 0;
  state.pausedAtMs = 0;
  state.accumulatedPausedMs = 0;
});

describe("mpv_engine audio filter chain", () => {
  test("clamps volume, respects mute, applies preamp headroom, and always ends with -1.0 dBTP limiter", () => {
    expect(LIMITER_CEILING_DB).toBe(-1.0);
    expect(LIMITER_CEILING).toBe("0.891");
    expect(LIMITER_FILTER).toBe("alimiter=limit=0.891:attack=1.5:release=50:asc=1:level=disabled");
    expect(buildAudioFilter(150)).toBe(`volume=1.500,volume=-3.5dB,${LIMITER_FILTER}`);
    expect(buildAudioFilter(999)).toBe(`volume=2.000,volume=-6.0dB,${LIMITER_FILTER}`);
    expect(buildAudioFilter(120, { muted: true })).toBe(`volume=0.000,${LIMITER_FILTER}`);
    expect(buildAudioFilter(100)).toBe(`volume=1.000,${LIMITER_FILTER}`);
  });

  test("places preamp headroom compensation before 10-band EQ whenever boost > 100% or any band > 0 dB", () => {
    expect(computePreampHeadroomDb(100, [0, -3, 0, 0, 0, 0, 0, 0, 0, 0])).toBe(0);
    expect(computePreampHeadroomDb(150, [], true)).toBe(0);
    expect(computePreampHeadroomDb(80, [0, 0, 4.5, 0, 0, 0, 0, 0, 0, 0])).toBe(-4.5);
    expect(computePreampHeadroomDb(150, [6, 0, 0, 0, 0, 0, 0, 0, 0, 0])).toBe(-9.5);

    const eqBoostOnly = buildAudioFilter(80, { eqBands: [0, 0, 4.5, 0, 0, 0, 0, 0, 0, 0] });
    expect(eqBoostOnly).toBe(
      `volume=0.800,volume=-4.5dB,equalizer=f=125:t=q:w=1.41:g=4.5,${LIMITER_FILTER}`,
    );
    expect(eqBoostOnly.indexOf("volume=-4.5dB")).toBeLessThan(eqBoostOnly.indexOf("equalizer="));
    expect(eqBoostOnly.endsWith(LIMITER_FILTER)).toBe(true);

    const combinedBoost = buildAudioFilter(150, { eqBands: [6, 0, 0, 0, 0, 0, 0, 0, 0, 0] });
    expect(combinedBoost).toBe(
      `volume=1.500,volume=-9.5dB,equalizer=f=31:t=q:w=1.41:g=6.0,${LIMITER_FILTER}`,
    );
    expect(combinedBoost.indexOf("volume=-9.5dB")).toBeLessThan(combinedBoost.indexOf("equalizer="));
    expect(combinedBoost.endsWith(LIMITER_FILTER)).toBe(true);

    const cutOnly = buildAudioFilter(100, { eqBands: [0, -3, 0, 0, 0, 0, 0, 0, 0, 0] });
    expect(cutOnly).toBe(`volume=1.000,equalizer=f=62:t=q:w=1.41:g=-3.0,${LIMITER_FILTER}`);

    expect(needsBrickwallLimiter(80, [0, 0, 4.5, 0, 0, 0, 0, 0, 0, 0])).toBe(true);
    expect(needsBrickwallLimiter(101, [])).toBe(true);
    expect(needsBrickwallLimiter(100, [0, -3, 0, 0, 0, 0, 0, 0, 0, 0])).toBe(false);
  });

  test("emits 10-band equalizer filters only for non-zero bands plus preamp and dynaudnorm", () => {
    const chain = buildAudioFilter(100, {
      eqBands: [6, 0, 0, 0, 0, -3.5, 0, 0, 0, 12],
      normalize: true,
    });
    expect(chain.indexOf("volume=-12.0dB")).toBeLessThan(chain.indexOf("equalizer="));
    expect(chain).toContain("equalizer=f=31:t=q:w=1.41:g=6.0");
    expect(chain).toContain("equalizer=f=1000:t=q:w=1.41:g=-3.5");
    expect(chain).toContain("equalizer=f=16000:t=q:w=1.41:g=12.0");
    expect(chain).not.toContain("equalizer=f=62:");
    expect(chain).toContain("dynaudnorm=f=150:g=15");
    expect(chain.endsWith(LIMITER_FILTER)).toBe(true);
  });

  test("chains atempo stages cleanly for speeds outside [0.5, 2.0]", () => {
    expect(buildAudioFilter(100, { atempoSpeed: 4.0 })).toContain("atempo=2.000,atempo=2.000");
    expect(buildAudioFilter(100, { atempoSpeed: 0.25 })).toContain("atempo=0.500,atempo=0.500");
    expect(buildAudioFilter(100, { atempoSpeed: 1.5 })).toContain("atempo=1.500");
  });

  test("applies crossfade curve envelopes before the limiter and bypasses at 0ms", () => {
    expect(buildAudioFilter(100, { crossfadeMs: 0, crossfadeCurve: "equal_power" })).toBe(
      `volume=1.000,${LIMITER_FILTER}`,
    );

    const eqPower = buildAudioFilter(100, { crossfadeMs: 3000, crossfadeCurve: "equal_power" });
    expect(eqPower).toBe(`volume=1.000,afade=t=in:st=0:d=3.000:curve=qsin,${LIMITER_FILTER}`);

    const sCurve = buildAudioFilter(100, { crossfadeMs: 5000, crossfadeCurve: "s_curve" });
    expect(sCurve).toBe(`volume=1.000,afade=t=in:st=0:d=5.000:curve=hsin,${LIMITER_FILTER}`);

    const linear = buildAudioFilter(100, { crossfadeMs: 25000, crossfadeCurve: "linear" });
    expect(linear).toBe(`volume=1.000,afade=t=in:st=0:d=12.000:curve=tri,${LIMITER_FILTER}`);

    const instantaneous = buildAudioFilter(100, {
      crossfadeMs: 4000,
      crossfadeCurve: "equal_power",
      crossfadeProgress: 0.5,
    });
    expect(instantaneous).toBe(`volume=1.000,volume=0.7071,${LIMITER_FILTER}`);
  });

  test("evalCrossfadeGains matches C11 and Blood parity within 1e-4", () => {
    const eps = 1e-4;
    const ep25 = evalCrossfadeGains("equal_power", 0.25);
    expect(Math.abs(ep25.gainOut - 0.9238795)).toBeLessThanOrEqual(eps);
    expect(Math.abs(ep25.gainIn - 0.3826834)).toBeLessThanOrEqual(eps);
    expect(Math.abs(ep25.gainOut ** 2 + ep25.gainIn ** 2 - 1)).toBeLessThanOrEqual(eps);

    const ep50 = evalCrossfadeGains("equal_power", 0.5);
    expect(Math.abs(ep50.gainOut - 0.70710678)).toBeLessThanOrEqual(eps);
    expect(Math.abs(ep50.gainIn - 0.70710678)).toBeLessThanOrEqual(eps);

    const epNan = evalCrossfadeGains("equal_power", Number.NaN);
    expect(epNan).toEqual({ gainOut: 1, gainIn: 0 });

    const sc25 = evalCrossfadeGains("s_curve", 0.25);
    expect(Math.abs(sc25.gainOut - 0.84375)).toBeLessThanOrEqual(eps);
    expect(Math.abs(sc25.gainIn - 0.15625)).toBeLessThanOrEqual(eps);

    const sc75 = evalCrossfadeGains("s_curve", 0.75);
    expect(Math.abs(sc75.gainOut - 0.15625)).toBeLessThanOrEqual(eps);
    expect(Math.abs(sc75.gainIn - 0.84375)).toBeLessThanOrEqual(eps);

    const lin25 = evalCrossfadeGains("linear", 0.25);
    expect(lin25).toEqual({ gainOut: 0.75, gainIn: 0.25 });

    expect(setCrossfadeCurve("s_curve")).toBe("s_curve");
    expect(getCrossfadeCurve()).toBe("s_curve");
  });
});

describe("mpv_engine stream & quality helpers", () => {
  test("normalizeQualityTier normalizes valid tiers and defaults unknown values to high", () => {
    expect(normalizeQualityTier("  LOSSLESS ")).toBe("lossless");
    expect(normalizeQualityTier("medium")).toBe("medium");
    expect(normalizeQualityTier("unknown-tier")).toBe("high");
    expect(normalizeQualityTier(null)).toBe("high");
  });

  test("shouldUseYtdlpBuffer always returns false (native streaming only)", () => {
    expect(shouldUseYtdlpBuffer("dQw4w9WgXcQ", "native", true)).toBe(false);
    expect(shouldUseYtdlpBuffer("dQw4w9WgXcQ", "ytdlp-buffer", true)).toBe(false);
    expect(shouldUseYtdlpBuffer("dQw4w9WgXcQ", "ytdlp-buffer", false)).toBe(false);
    expect(shouldUseYtdlpBuffer(null, "ytdlp-buffer", true)).toBe(false);
  });

  test("isWithinSeekableRanges honours ranges and edge margin", () => {
    const cache = { "seekable-ranges": [{ start: 0, end: 10 }, { start: 20, end: 30 }] };
    expect(isWithinSeekableRanges(0, cache)).toBe(true);
    expect(isWithinSeekableRanges(5, cache)).toBe(true);
    expect(isWithinSeekableRanges(9.75, cache)).toBe(true);
    expect(isWithinSeekableRanges(9.99, cache)).toBe(false);
    expect(isWithinSeekableRanges(10, cache)).toBe(false);
    expect(isWithinSeekableRanges(15, cache)).toBe(false);
    expect(isWithinSeekableRanges(29.75, cache)).toBe(true);
    expect(isWithinSeekableRanges(29.8, cache)).toBe(false);
    expect(isWithinSeekableRanges(29.9, cache)).toBe(false);
    expect(isWithinSeekableRanges(5, cache, 0)).toBe(true);
    expect(isWithinSeekableRanges(9.99, cache, 0)).toBe(true);
    expect(isWithinSeekableRanges(-1, cache)).toBe(false);
    expect(isWithinSeekableRanges(Number.NaN, cache)).toBe(false);
    expect(isWithinSeekableRanges(Number.POSITIVE_INFINITY, cache)).toBe(false);
  });

  test("isWithinSeekableRanges rejects empty and malformed cache state", () => {
    expect(isWithinSeekableRanges(1, null)).toBe(false);
    expect(isWithinSeekableRanges(1, undefined)).toBe(false);
    expect(isWithinSeekableRanges(1, {})).toBe(false);
    expect(isWithinSeekableRanges(1, { "seekable-ranges": "oops" })).toBe(false);
    expect(isWithinSeekableRanges(1, { "seekable-ranges": [] })).toBe(false);
    expect(isWithinSeekableRanges(1, { "seekable-ranges": [null, 4, { start: "a", end: 5 }] })).toBe(false);
    expect(isWithinSeekableRanges(4, { "seekable-ranges": [{ start: 5, end: 5 }] })).toBe(false);
    expect(isWithinSeekableRanges(1, { "seekable-ranges": [{ start: 0, end: 2 }] })).toBe(true);
  });

  test("resolvePipePositionMs adds base offset and guards bad input", () => {
    expect(resolvePipePositionMs(3.5, 0)).toBe(3500);
    expect(resolvePipePositionMs(3.5, 12000)).toBe(15500);
    expect(resolvePipePositionMs(0, 500)).toBe(500);
    expect(resolvePipePositionMs(-2, 1000)).toBe(0);
    expect(resolvePipePositionMs(-2, 0)).toBe(0);
    expect(resolvePipePositionMs(Number.NaN, 1000)).toBe(1000);
    expect(resolvePipePositionMs(5, Number.NaN)).toBe(5000);
    expect(resolvePipePositionMs(Number.POSITIVE_INFINITY, 1000)).toBe(1000);
  });

  test("isValidYouTubeVideoId accepts only 11-char URL-safe IDs", () => {
    expect(isValidYouTubeVideoId("dQw4w9WgXcQ")).toBe(true);
    expect(isValidYouTubeVideoId("  dQw4w9WgXcQ  ")).toBe(true);
    expect(isValidYouTubeVideoId("_-abcDEF012")).toBe(true);
    expect(isValidYouTubeVideoId("short")).toBe(false);
    expect(isValidYouTubeVideoId("dQw4w9WgXcQx")).toBe(false);
    expect(isValidYouTubeVideoId("dQw4w9WgXc!")).toBe(false);
    expect(isValidYouTubeVideoId("dQw4w9WgXc ")).toBe(false);
    expect(isValidYouTubeVideoId("")).toBe(false);
    expect(isValidYouTubeVideoId(null)).toBe(false);
    expect(isValidYouTubeVideoId(123)).toBe(false);
  });

  test("stopChild is safe when idle and clears error while bumping generation", async () => {
    state.proc = null;
    state.lastError = "stale error";
    const genBefore = state.generation;
    await stopChild();
    expect(state.generation).toBe(genBefore + 1);
    expect(state.lastError).toBeNull();
    expect(state.proc).toBeNull();
    expect(state.playing).toBe(false);
  });
});

describe("mpv_engine state controls & events", () => {
  test("updates volume, mute, speed, eq, normalize, gapless, crossfade, quality and emits events", async () => {
    const events: PlaybackEvent[] = [];
    const unsubscribe = subscribePlaybackEvents((e) => events.push(e));
    try {
      await setVolumeLevel("127.0.0.1", 18923, 140);
      await setMuted("127.0.0.1", 18923, true);
      expect(await setSpeed("127.0.0.1", 18923, 1.25)).toBe(1.25);
      expect(await setEqualizerBands("127.0.0.1", 18923, [3, -2, 0, 20])).toEqual([
        3, -2, 0, 12, 0, 0, 0, 0, 0, 0,
      ]);
      await setNormalize("127.0.0.1", 18923, true);
      await setGapless(false);
      expect(setCrossfadeMs(50_000)).toBe(12_000);
      setAudioQuality("opus");
      await queueNextUrl("https://rr1.googlevideo.com/videoplayback?next=1", { videoId: "dQw4w9WgXcQ" });
      await seekToPosition("127.0.0.1", 18923, 4200);

      const snap = await getStatus();
      expect(snap.volumePct).toBe(140);
      expect(snap.muted).toBe(true);
      expect(snap.speed).toBe(1.25);
      expect(snap.eqBands[0]).toBe(3);
      expect(snap.eqBands[3]).toBe(12);
      expect(snap.normalize).toBe(true);
      expect(snap.gapless).toBe(false);
      expect(snap.crossfadeMs).toBe(12_000);
      expect(snap.audioQuality).toBe("opus");
      expect(snap.positionMs).toBe(4200);
      expect(state.nextQueuedUrl).toBe("https://rr1.googlevideo.com/videoplayback?next=1");
      expect(state.nextQueuedVideoId).toBe("dQw4w9WgXcQ");

      expect(events.map((e) => e.type)).toEqual([
        "volume",
        "mute",
        "speed",
        "eq",
        "normalize",
        "gapless",
        "crossfade",
        "quality",
        "seek",
      ]);
    } finally {
      unsubscribe();
    }
  });

  test("EQ and normalize apply live over mpv IPC `af set` without restarting the subprocess", async () => {
    if (BACKEND !== "mpv") return;

    const prevPlaying = state.playing;
    const prevUrl = state.url;
    const prevProc = state.proc;
    const prevEqBands = [...state.eqBands];
    const prevNormalize = state.normalize;
    const prevVolumePct = state.volumePct;
    const prevMuted = state.muted;
    const prevSpeed = state.speed;

    const received: unknown[] = [];
    try {
      if (existsSync(ipcSocketPath)) unlinkSync(ipcSocketPath);
      const server = net.createServer((socket) => {
        let buf = "";
        socket.on("data", (chunk) => {
          buf += chunk.toString("utf8");
          let nl = buf.indexOf("\n");
          while (nl !== -1) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            nl = buf.indexOf("\n");
            if (!line) continue;
            try {
              received.push(JSON.parse(line).command);
            } catch { /* ignore malformed */ }
            socket.write(JSON.stringify({ error: "success" }) + "\n");
          }
        });
      });
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(ipcSocketPath, () => resolve());
      });

      const sentinelProc = { kill: () => { throw new Error("subprocess must not be restarted"); } } as unknown as typeof state.proc;
      state.playing = true;
      state.url = "https://rr1.googlevideo.com/videoplayback?live=1";
      state.proc = sentinelProc;
      state.volumePct = 100;
      state.muted = false;
      state.speed = 1.0;

      try {
        await setEqualizerBands("127.0.0.1", 18923, [3, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        await setNormalize("127.0.0.1", 18923, true);
        expect(state.proc).toBe(sentinelProc);
        expect(state.playing).toBe(true);

        const afCommands = received.filter(
          (cmd): cmd is unknown[] => Array.isArray(cmd) && cmd[0] === "af" && cmd[1] === "set",
        );
        expect(afCommands.length).toBe(2);
        expect(typeof afCommands[0]?.[2]).toBe("string");
        expect(afCommands[0]?.[2]).toBe(
          `volume=1.000,volume=-3.0dB,equalizer=f=31:t=q:w=1.41:g=3.0,${LIMITER_FILTER}`,
        );
        expect(afCommands[1]?.[2]).toBe(
          `volume=1.000,volume=-3.0dB,equalizer=f=31:t=q:w=1.41:g=3.0,dynaudnorm=f=150:g=15,${LIMITER_FILTER}`,
        );
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    } finally {
      try { if (existsSync(ipcSocketPath)) unlinkSync(ipcSocketPath); } catch { /* ignore */ }
      state.playing = prevPlaying;
      state.url = prevUrl;
      state.proc = prevProc;
      state.eqBands = prevEqBands;
      state.normalize = prevNormalize;
      state.volumePct = prevVolumePct;
      state.muted = prevMuted;
      state.speed = prevSpeed;
    }
  });
});

describe("mpv_engine subprocess reliability", () => {
  test("stopChild escalates SIGTERM-ignoring process to SIGKILL and leaves zero live procs", async () => {
    const stubborn = Bun.spawn(["sh", "-c", "trap '' TERM; sleep 30"], {
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    });
    state.proc = stubborn;
    state.playing = true;
    try {
      await stopChild();
      const code = await stubborn.exited;
      expect(code).not.toBeNull();
      expect(state.proc).toBeNull();
      expect(state.playing).toBe(false);
      expect(getLiveSubprocessCount()).toBe(0);
    } finally {
      try { if (stubborn.exitCode === null) stubborn.kill("SIGKILL"); } catch { /* ignore */ }
      await stubborn.exited.catch(() => {});
    }
  });

  test("rapid stopChild calls with sequential subprocesses leave zero zombies and remove ipcSocket", async () => {
    const procs: Bun.Subprocess[] = [];
    try {
      for (let i = 0; i < 4; i++) {
        const proc = Bun.spawn(["sleep", "30"], {
          stdin: "ignore",
          stdout: "ignore",
          stderr: "ignore",
        });
        procs.push(proc);
        state.proc = proc;
        state.playing = true;
        // Fire-and-forget earlier stops to simulate rapid play/stop churn
        if (i < 3) {
          void stopChild();
        } else {
          await stopChild();
        }
      }
      await Promise.all(procs.map((p) => p.exited));
      for (const p of procs) {
        expect(p.exitCode !== null || p.signalCode !== null).toBe(true);
      }
      expect(state.proc).toBeNull();
      expect(state.playing).toBe(false);
      expect(getLiveSubprocessCount()).toBe(0);
      expect(existsSync(ipcSocketPath)).toBe(false);
    } finally {
      for (const p of procs) {
        try { if (p.exitCode === null) p.kill("SIGKILL"); } catch { /* ignore */ }
      }
      await Promise.all(procs.map((p) => p.exited.catch(() => {})));
    }
  });

  test("queueNextUrl without a direct url clears queued state and returns queued: false", async () => {
    state.playing = true;
    state.gapless = true;
    state.nextQueuedUrl = "https://rr1.googlevideo.com/videoplayback?old=1";
    state.nextQueuedVideoId = "aaaaaaaaaaa";
    const res = await queueNextUrl(null, { videoId: "dQw4w9WgXcQ" });
    expect(res).toEqual({ queued: false, appended: false });
    expect(state.nextQueuedUrl).toBeNull();
    expect(state.nextQueuedVideoId).toBeNull();
  });

  test("concurrent queueNextUrl calls and stopChild stay serialized without errors", async () => {
    state.playing = true;
    state.gapless = true;
    const results = await Promise.all([
      queueNextUrl("https://rr1.googlevideo.com/videoplayback?a=1", { videoId: "aaaaaaaaaaa" }),
      queueNextUrl("https://rr1.googlevideo.com/videoplayback?b=2", { videoId: "bbbbbbbbbbb" }),
      queueNextUrl("https://rr1.googlevideo.com/videoplayback?c=3", { videoId: "ccccccccccc" }),
    ]);
    // At least one completes; earlier superseded calls return { queued: false, appended: false }
    expect(results.some((r) => r.queued)).toBe(true);
    await stopChild();
    expect(state.playing).toBe(false);
    expect(getLiveSubprocessCount()).toBe(0);
  });

  test("forceKillAndCleanup terminates active subprocess and cleans socket", async () => {
    const proc = Bun.spawn(["sleep", "30"], {
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    });
    state.proc = proc;
    state.playing = true;
    try {
      forceKillAndCleanup();
      await proc.exited;
      expect(proc.exitCode !== null || proc.signalCode !== null).toBe(true);
      expect(getLiveSubprocessCount()).toBe(0);
      expect(existsSync(ipcSocketPath)).toBe(false);
    } finally {
      try { if (proc.exitCode === null) proc.kill("SIGKILL"); } catch { /* ignore */ }
      await proc.exited.catch(() => {});
      state.proc = null;
      state.playing = false;
    }
  });

  test("guards NaN, Infinity, and -Infinity in filter, volume, speed, crossfade, and seek", async () => {
    const prevVol = state.volumePct;
    const prevSpeed = state.speed;
    const prevCrossfade = state.crossfadeMs;
    const prevOffset = state.startOffsetMs;
    try {
      expect(buildAudioFilter(Number.NaN)).not.toContain("NaN");
      expect(buildAudioFilter(Number.POSITIVE_INFINITY)).toContain("volume=1.000");
      expect(buildAudioFilter(Number.NEGATIVE_INFINITY)).toContain("volume=1.000");

      state.volumePct = 75;
      await setVolumeLevel("127.0.0.1", 18923, Number.NaN);
      await setVolumeLevel("127.0.0.1", 18923, Number.POSITIVE_INFINITY);
      expect(state.volumePct).toBe(75);

      state.speed = 1.25;
      expect(await setSpeed("127.0.0.1", 18923, Number.NaN)).toBe(1.25);
      expect(await setSpeed("127.0.0.1", 18923, Number.NEGATIVE_INFINITY)).toBe(1.25);
      expect(state.speed).toBe(1.25);

      expect(setCrossfadeMs(Number.NaN)).toBe(0);
      expect(setCrossfadeMs(Number.NEGATIVE_INFINITY)).toBe(0);
      expect(setCrossfadeMs(Number.POSITIVE_INFINITY)).toBe(12_000);

      state.startOffsetMs = 4200;
      await seekToPosition("127.0.0.1", 18923, Number.NaN);
      await seekToPosition("127.0.0.1", 18923, Number.POSITIVE_INFINITY);
      expect(state.startOffsetMs).toBe(4200);
      await seekToPosition("127.0.0.1", 18923, -500);
      expect(state.startOffsetMs).toBe(0);
    } finally {
      state.volumePct = prevVol;
      state.speed = prevSpeed;
      state.crossfadeMs = prevCrossfade;
      state.startOffsetMs = prevOffset;
    }
  });
});

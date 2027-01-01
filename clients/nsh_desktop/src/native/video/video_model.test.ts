import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  applyUndoSkip,
  buildPlaybackSpeedOptions,
  clampPlaybackRate,
  createMediaSwitchState,
  createSkipBanner,
  cyclePlaybackRate,
  cycleVideoQuality,
  DEFAULT_PLAYBACK_RATE,
  DEFAULT_VIDEO_PREFS,
  findActiveChapterIndex,
  formatPlaybackRate,
  formatPreservePitchLabel,
  formatSkipBannerMessage,
  formatTimelineTooltip,
  formatVideoDuration,
  formatViewCount,
  getSponsorBlockStatusLabel,
  handleChapterJumpKey,
  isDefaultPlaybackRate,
  MAX_PLAYBACK_RATE,
  MIN_PLAYBACK_RATE,
  normalizeVideoPrefs,
  partitionRelatedVideos,
  PLAYBACK_RATE_PRESETS,
  resolvePlaybackSpeedState,
  resolveVideoFallback,
  seekChapterByOffset,
  SPONSORBLOCK_CATEGORY_LABELS,
  stepPlaybackRate,
  switchMediaModeWithPosition,
  toggleMediaMode,
  togglePreservePitch,
  toggleSponsorBlockCategory,
  VIDEO_QUALITY_LABELS,
  VIDEO_QUALITY_ORDER,
  type SponsorBlockCategory,
  type VideoQuality,
  type WatchChapter,
} from "./video_model";

describe("video_model", () => {
  it("normalizes video prefs safely and rejects invalid values", () => {
    const next = normalizeVideoPrefs(
      {
        quality: "1080p",
        captionsEnabled: true,
        captionsLang: "  HI ",
        sponsorBlockEnabled: true,
        sponsorBlockCategories: ["sponsor", "sponsor", "outro", "invalid" as never],
        preferredMode: "audio",
      },
      DEFAULT_VIDEO_PREFS,
    );

    expect(next.quality).toBe("1080p");
    expect(next.captionsEnabled).toBe(true);
    expect(next.captionsLang).toBe("hi");
    expect(next.sponsorBlockCategories).toEqual(["sponsor", "outro"]);
    expect(next.preferredMode).toBe("audio");

    const bad = normalizeVideoPrefs({ quality: "999p" as never, captionsLang: "  " }, next);
    expect(bad.quality).toBe("1080p");
    expect(bad.captionsLang).toBe("hi");
  });

  it("cycles video qualities cleanly", () => {
    expect(cycleVideoQuality("auto", ["auto", "720p", "1080p"])).toBe("720p");
    expect(cycleVideoQuality("720p", ["auto", "720p", "1080p"])).toBe("1080p");
    expect(cycleVideoQuality("1080p", ["auto", "720p", "1080p"])).toBe("auto");
    expect(cycleVideoQuality("480p", ["auto", "720p"])).toBe("auto");
  });

  it("resolves fallback descriptors cleanly for ready, loading, unavailable, error, and offline", () => {
    const ready = resolveVideoFallback({ requestedMode: "video", streamStatus: "ready" });
    expect(ready.canPlayVideo).toBe(true);
    expect(ready.effectiveMode).toBe("video");
    expect(ready.showFallbackBanner).toBe(false);

    const unavailable = resolveVideoFallback({
      requestedMode: "video",
      streamStatus: "unavailable",
      unavailableReason: "Track has no video version.",
    });
    expect(unavailable.canPlayVideo).toBe(false);
    expect(unavailable.effectiveMode).toBe("audio");
    expect(unavailable.showFallbackBanner).toBe(true);
    expect(unavailable.badge).toBe("Audio Only");
    expect(unavailable.reason).toBe("Track has no video version.");
    expect(unavailable.canRetry).toBe(false);

    const errored = resolveVideoFallback({ requestedMode: "video", streamStatus: "error" });
    expect(errored.effectiveMode).toBe("audio");
    expect(errored.showFallbackBanner).toBe(true);
    expect(errored.canRetry).toBe(true);

    const offline = resolveVideoFallback({
      requestedMode: "video",
      streamStatus: "ready",
      offline: true,
    });
    expect(offline.effectiveMode).toBe("audio");
    expect(offline.showFallbackBanner).toBe(true);
    expect(offline.badge).toBe("Offline");

    const audio = resolveVideoFallback({
      requestedMode: "audio",
      streamStatus: "unavailable",
    });
    expect(audio.showFallbackBanner).toBe(false);
    expect(audio.badge).toBe("Audio Only");
  });

  it("toggles audio <-> video mode with fallback notice when video unavailable", () => {
    expect(toggleMediaMode("audio", "ready")).toEqual({
      nextMode: "video",
      showFallbackNotice: false,
      noticeMessage: null,
    });
    expect(toggleMediaMode("video", "ready")).toEqual({
      nextMode: "audio",
      showFallbackNotice: false,
      noticeMessage: null,
    });
    const blocked = toggleMediaMode("audio", "unavailable");
    expect(blocked.nextMode).toBe("audio");
    expect(blocked.showFallbackNotice).toBe(true);
    expect(blocked.noticeMessage).toContain("No video stream");
  });

  it("formats view counts and durations safely", () => {
    expect(formatViewCount(undefined)).toBe("");
    expect(formatViewCount(-5)).toBe("");
    expect(formatViewCount(420)).toBe("420 views");
    expect(formatViewCount(1250)).toBe("1.3K views");
    expect(formatViewCount(15000)).toBe("15K views");
    expect(formatViewCount(2_500_000)).toBe("2.5M views");
    expect(formatViewCount(1_200_000_000)).toBe("1.2B views");

    expect(formatVideoDuration(undefined)).toBe("0:00");
    expect(formatVideoDuration(0)).toBe("0:00");
    expect(formatVideoDuration(245_000)).toBe("4:05");
    expect(formatVideoDuration(3_725_000)).toBe("1:02:05");
  });

  it("deduplicates related and up-next lists while excluding the active video", () => {
    const result = partitionRelatedVideos(
      [
        { videoId: "curr", title: "Current", artist: "A" },
        { videoId: "r1", title: "Rel 1", artist: "B" },
        { videoId: "r1", title: "Rel 1 dup", artist: "B" },
        { videoId: "  ", title: "Bad", artist: "C" },
      ],
      [
        { videoId: "curr", title: "Current", artist: "A" },
        { videoId: "u1", title: "Next 1", artist: "D" },
        { videoId: "u1", title: "Next 1 dup", artist: "D" },
      ],
      "curr",
    );

    expect(result.related.map((v) => v.videoId)).toEqual(["r1"]);
    expect(result.upNext.map((v) => v.videoId)).toEqual(["u1"]);
  });

  it("formats SponsorBlock status label and toggles categories immutably", () => {
    expect(getSponsorBlockStatusLabel(DEFAULT_VIDEO_PREFS)).toBe("SponsorBlock · 4");
    expect(
      getSponsorBlockStatusLabel({ ...DEFAULT_VIDEO_PREFS, sponsorBlockEnabled: false }),
    ).toBe("SponsorBlock Off");
    expect(
      getSponsorBlockStatusLabel({ ...DEFAULT_VIDEO_PREFS, sponsorBlockCategories: [] }),
    ).toBe("SponsorBlock Idle");

    const added = toggleSponsorBlockCategory(["sponsor"], "intro");
    expect(added).toEqual(["sponsor", "intro"]);
    const removed = toggleSponsorBlockCategory(added, "sponsor");
    expect(removed).toEqual(["intro"]);
  });
});

describe("video_model edge cases", () => {
  it("maps every SponsorBlock category to a non-empty label and prioritizes Off over Idle", () => {
    const categories: SponsorBlockCategory[] = [
      "sponsor",
      "intro",
      "outro",
      "selfpromo",
      "interaction",
      "music_offtopic",
    ];
    for (const category of categories) {
      const label = SPONSORBLOCK_CATEGORY_LABELS[category];
      expect(typeof label).toBe("string");
      expect(label.length).toBeGreaterThan(0);
    }
    expect(SPONSORBLOCK_CATEGORY_LABELS.music_offtopic).toBe("Non-music");

    expect(
      getSponsorBlockStatusLabel({
        ...DEFAULT_VIDEO_PREFS,
        sponsorBlockEnabled: false,
        sponsorBlockCategories: [],
      }),
    ).toBe("SponsorBlock Off");
    expect(
      getSponsorBlockStatusLabel({
        ...DEFAULT_VIDEO_PREFS,
        sponsorBlockCategories: ["sponsor", "intro", "outro"],
      }),
    ).toBe("SponsorBlock · 3");
  });

  it("toggles SponsorBlock categories immutably including empty and duplicate lists", () => {
    const empty: SponsorBlockCategory[] = [];
    const single = toggleSponsorBlockCategory(empty, "sponsor");
    expect(single).toEqual(["sponsor"]);
    expect(empty).toEqual([]);
    expect(single).not.toBe(empty);

    const duplicated: SponsorBlockCategory[] = ["intro", "intro", "sponsor"];
    const cleaned = toggleSponsorBlockCategory(duplicated, "intro");
    expect(cleaned).toEqual(["sponsor"]);
    expect(duplicated).toEqual(["intro", "intro", "sponsor"]);

    const all = [...single];
    let cursor = all;
    for (const category of [
      "intro",
      "outro",
      "selfpromo",
      "interaction",
      "music_offtopic",
    ] as SponsorBlockCategory[]) {
      cursor = toggleSponsorBlockCategory(cursor, category);
    }
    expect(cursor).toHaveLength(6);
    expect(new Set(cursor).size).toBe(6);
  });

  it("cycles through the full quality order and handles degenerate available lists", () => {
    expect(VIDEO_QUALITY_ORDER).toEqual([
      "auto",
      "360p",
      "480p",
      "720p",
      "1080p",
      "1440p",
      "2160p",
    ]);
    for (const quality of VIDEO_QUALITY_ORDER) {
      expect(VIDEO_QUALITY_LABELS[quality].length).toBeGreaterThan(0);
    }

    let current: VideoQuality = "auto";
    for (let i = 0; i < VIDEO_QUALITY_ORDER.length; i++) {
      current = cycleVideoQuality(current);
    }
    expect(current).toBe("auto");

    expect(cycleVideoQuality("auto")).toBe("360p");
    expect(cycleVideoQuality("2160p")).toBe("auto");
    expect(cycleVideoQuality("auto", [])).toBe("360p");
    expect(cycleVideoQuality("720p", ["720p"])).toBe("720p");
    expect(cycleVideoQuality("bogus" as never, ["480p", "1080p"])).toBe("480p");
  });

  it("normalizes invalid preference patches against a custom base", () => {
    expect(normalizeVideoPrefs(undefined)).toBe(DEFAULT_VIDEO_PREFS);

    const base = normalizeVideoPrefs({
      quality: "720p",
      captionsEnabled: true,
      captionsLang: "ta",
      sponsorBlockEnabled: false,
      sponsorBlockCategories: ["sponsor", "intro"],
      autoSwitchOfficialVideo: true,
      preferredMode: "audio",
    });

    const unchanged = normalizeVideoPrefs(
      {
        quality: "8K" as never,
        captionsEnabled: "yes" as never,
        captionsLang: "   ",
        sponsorBlockEnabled: undefined,
        sponsorBlockCategories: "sponsor" as never,
        autoSwitchOfficialVideo: "true" as never,
        preferredMode: "theater" as never,
      },
      base,
    );
    expect(unchanged.quality).toBe("720p");
    expect(unchanged.captionsEnabled).toBe(true);
    expect(unchanged.captionsLang).toBe("ta");
    expect(unchanged.sponsorBlockEnabled).toBe(false);
    expect(unchanged.sponsorBlockCategories).toEqual(["sponsor", "intro"]);
    expect(unchanged.autoSwitchOfficialVideo).toBe(true);
    expect(unchanged.preferredMode).toBe("audio");

    const emptied = normalizeVideoPrefs(
      { sponsorBlockCategories: ["nope", "intro", "intro", "outro"] as never },
      base,
    );
    expect(emptied.sponsorBlockCategories).toEqual(["intro", "outro"]);
    const none = normalizeVideoPrefs({ sponsorBlockCategories: [] }, base);
    expect(none.sponsorBlockCategories).toEqual([]);
  });

  it("describes loading and idle streams without false fallback banners", () => {
    const loading = resolveVideoFallback({ requestedMode: "video", streamStatus: "loading" });
    expect(loading).toEqual({
      canPlayVideo: false,
      effectiveMode: "video",
      showFallbackBanner: false,
      badge: "Loading Video",
      reason: "Preparing video stream…",
      ctaLabel: "Switch to Audio",
      canRetry: false,
    });

    const idle = resolveVideoFallback({ requestedMode: "video", streamStatus: "idle" });
    expect(idle.canPlayVideo).toBe(false);
    expect(idle.effectiveMode).toBe("audio");
    expect(idle.showFallbackBanner).toBe(false);
    expect(idle.badge).toBe("Audio Mode");
    expect(idle.reason).toBe("");
    expect(idle.canRetry).toBe(true);

    const audioReady = resolveVideoFallback({ requestedMode: "audio", streamStatus: "ready" });
    expect(audioReady.canPlayVideo).toBe(true);
    expect(audioReady.effectiveMode).toBe("audio");
    expect(audioReady.badge).toBe("Audio Mode");
    expect(audioReady.showFallbackBanner).toBe(false);
    expect(audioReady.canRetry).toBe(false);

    const audioLoading = resolveVideoFallback({ requestedMode: "audio", streamStatus: "loading" });
    expect(audioLoading.canPlayVideo).toBe(true);
    expect(audioLoading.badge).toBe("Audio Mode");
    expect(audioLoading.reason).toBe("");

    const audioError = resolveVideoFallback({ requestedMode: "audio", streamStatus: "error" });
    expect(audioError.canRetry).toBe(true);
    expect(audioError.showFallbackBanner).toBe(false);
  });

  it("falls back to default reasons when custom unavailable text is blank", () => {
    const unavailable = resolveVideoFallback({
      requestedMode: "video",
      streamStatus: "unavailable",
      unavailableReason: "   ",
    });
    expect(unavailable.reason).toMatch(/unavailable/i);
    expect(unavailable.canRetry).toBe(false);

    const errored = resolveVideoFallback({
      requestedMode: "video",
      streamStatus: "error",
      unavailableReason: "  ",
    });
    expect(errored.reason).toMatch(/retry/i);
    expect(errored.badge).toBe("Video Error");

    const customError = resolveVideoFallback({
      requestedMode: "video",
      streamStatus: "error",
      unavailableReason: "  Rate limited  ",
    });
    expect(customError.reason).toBe("Rate limited");

    const audioUnavailable = resolveVideoFallback({
      requestedMode: "audio",
      streamStatus: "unavailable",
      unavailableReason: "   ",
    });
    expect(audioUnavailable.reason).toMatch(/no music video stream/i);
  });

  it("treats offline as the top-priority fallback regardless of requested mode or status", () => {
    const videoOffline = resolveVideoFallback({
      requestedMode: "video",
      streamStatus: "error",
      unavailableReason: "ignored",
      offline: true,
    });
    expect(videoOffline.effectiveMode).toBe("audio");
    expect(videoOffline.canPlayVideo).toBe(false);
    expect(videoOffline.showFallbackBanner).toBe(true);
    expect(videoOffline.badge).toBe("Offline");
    expect(videoOffline.canRetry).toBe(true);

    const audioOffline = resolveVideoFallback({
      requestedMode: "audio",
      streamStatus: "ready",
      offline: true,
    });
    expect(audioOffline.effectiveMode).toBe("audio");
    expect(audioOffline.showFallbackBanner).toBe(false);
    expect(audioOffline.badge).toBe("Offline");
  });

  it("only blocks audio-to-video toggles for unavailable streams", () => {
    expect(toggleMediaMode("video", "unavailable")).toEqual({
      nextMode: "audio",
      showFallbackNotice: false,
      noticeMessage: null,
    });
    expect(toggleMediaMode("audio", "loading")).toEqual({
      nextMode: "video",
      showFallbackNotice: false,
      noticeMessage: null,
    });
    expect(toggleMediaMode("audio", "error")).toEqual({
      nextMode: "video",
      showFallbackNotice: false,
      noticeMessage: null,
    });
    expect(toggleMediaMode("audio", "idle")).toEqual({
      nextMode: "video",
      showFallbackNotice: false,
      noticeMessage: null,
    });
  });

  it("safely drops malformed related entries and empty active ids", () => {
    const result = partitionRelatedVideos(
      [
        null as never,
        { videoId: "  r1  ", title: "Rel", artist: "A" },
        { videoId: "r1", title: "dup", artist: "A" },
        { videoId: 7 as never, title: "bad", artist: "A" },
      ],
      [{ videoId: "u1", title: "Next", artist: "B" }],
      "   ",
    );
    expect(result.related.map((v) => v.videoId)).toEqual(["  r1  "]);
    expect(result.upNext.map((v) => v.videoId)).toEqual(["u1"]);

    const noActive = partitionRelatedVideos(
      [{ videoId: "  ", title: "bad", artist: "A" }],
      [],
      null,
    );
    expect(noActive.related).toEqual([]);
    expect(noActive.upNext).toEqual([]);
  });
});


describe("video_model media switch state machine", () => {
  it("creates media switch state with safe defaults and clamping", () => {
    expect(createMediaSwitchState()).toEqual({
      mode: "audio",
      positionMs: 0,
      isPlaying: false,
      hasVideoStream: false,
      pendingMode: null,
      fallbackNotice: null,
    });

    const clamped = createMediaSwitchState({
      mode: "video",
      positionMs: 1234.9,
      isPlaying: true,
      hasVideoStream: true,
      pendingMode: "video",
      fallbackNotice: "  Audio only  ",
    });
    expect(clamped.mode).toBe("video");
    expect(clamped.positionMs).toBe(1234);
    expect(clamped.isPlaying).toBe(true);
    expect(clamped.hasVideoStream).toBe(true);
    expect(clamped.pendingMode).toBe("video");
    expect(clamped.fallbackNotice).toBe("Audio only");

    const invalid = createMediaSwitchState({
      mode: "bogus" as never,
      positionMs: Number.NaN,
      pendingMode: "bogus" as never,
      fallbackNotice: "   ",
    });
    expect(invalid.mode).toBe("audio");
    expect(invalid.positionMs).toBe(0);
    expect(invalid.pendingMode).toBeNull();
    expect(invalid.fallbackNotice).toBeNull();

    expect(createMediaSwitchState({ positionMs: -42 }).positionMs).toBe(0);
    expect(createMediaSwitchState({ positionMs: Number.POSITIVE_INFINITY }).positionMs).toBe(0);
  });

  it("switches audio -> video and video -> audio preserving exact timestamp and playing state", () => {
    const audioState = createMediaSwitchState({
      mode: "audio",
      positionMs: 1000,
      isPlaying: true,
      hasVideoStream: true,
    });
    const toVideo = switchMediaModeWithPosition(audioState, "video", 42_500.7, {
      streamStatus: "ready",
    });
    expect(toVideo.switched).toBe(true);
    expect(toVideo.seekToMs).toBe(42_500);
    expect(toVideo.preservePlaying).toBe(true);
    expect(toVideo.noticeMessage).toBeNull();
    expect(toVideo.state).toEqual({
      mode: "video",
      positionMs: 42_500,
      isPlaying: true,
      hasVideoStream: true,
      pendingMode: null,
      fallbackNotice: null,
    });
    // input state is not mutated
    expect(audioState.mode).toBe("audio");
    expect(audioState.positionMs).toBe(1000);

    const videoState = createMediaSwitchState({
      mode: "video",
      positionMs: 5000,
      isPlaying: true,
      hasVideoStream: true,
    });
    const toAudio = switchMediaModeWithPosition(videoState, "audio", 61_000, {});
    expect(toAudio.switched).toBe(true);
    expect(toAudio.seekToMs).toBe(61_000);
    expect(toAudio.preservePlaying).toBe(true);
    expect(toAudio.state.mode).toBe("audio");
    expect(toAudio.state.positionMs).toBe(61_000);
    expect(toAudio.state.isPlaying).toBe(true);
    expect(toAudio.state.hasVideoStream).toBe(true);
    expect(toAudio.state.pendingMode).toBeNull();
    expect(toAudio.state.fallbackNotice).toBeNull();

    const paused = switchMediaModeWithPosition(videoState, "audio", 61_000, { isPlaying: false });
    expect(paused.preservePlaying).toBe(false);
    expect(paused.state.isPlaying).toBe(false);
  });

  it("falls back to audio when hasVideoStream is false, stream is unavailable, or offline", () => {
    const noStream = switchMediaModeWithPosition(
      createMediaSwitchState({ mode: "audio", positionMs: 1000, isPlaying: true, hasVideoStream: false }),
      "video",
      33_333,
      { streamStatus: "ready" },
    );
    expect(noStream.state.mode).toBe("audio");
    expect(noStream.state.positionMs).toBe(33_333);
    expect(noStream.state.isPlaying).toBe(true);
    expect(noStream.seekToMs).toBe(33_333);
    expect(noStream.preservePlaying).toBe(true);
    expect(noStream.switched).toBe(false);
    expect(noStream.noticeMessage).toContain("No video stream");
    expect(noStream.state.fallbackNotice).toBe(noStream.noticeMessage);
    expect(noStream.state.pendingMode).toBeNull();

    const unavailable = switchMediaModeWithPosition(
      createMediaSwitchState({ mode: "audio", positionMs: 1000, isPlaying: false, hasVideoStream: true }),
      "video",
      12_345.9,
      { streamStatus: "unavailable" },
    );
    expect(unavailable.state.mode).toBe("audio");
    expect(unavailable.state.positionMs).toBe(12_345);
    expect(unavailable.state.isPlaying).toBe(false);
    expect(unavailable.seekToMs).toBe(12_345);
    expect(unavailable.switched).toBe(false);
    expect(unavailable.noticeMessage).toContain("unavailable");
    expect(unavailable.state.fallbackNotice).toBe(unavailable.noticeMessage);

    const offline = switchMediaModeWithPosition(
      createMediaSwitchState({ mode: "video", positionMs: 1000, isPlaying: true, hasVideoStream: true }),
      "video",
      77_000,
      { streamStatus: "ready", offline: true },
    );
    expect(offline.state.mode).toBe("audio");
    expect(offline.state.positionMs).toBe(77_000);
    expect(offline.state.isPlaying).toBe(true);
    expect(offline.seekToMs).toBe(77_000);
    expect(offline.preservePlaying).toBe(true);
    // was playing video, so falling back to audio is a real switch
    expect(offline.switched).toBe(true);
    expect(offline.noticeMessage).toContain("offline");
    expect(offline.state.fallbackNotice).toBe(offline.noticeMessage);
  });

  it("is a no-op when switching to the already-active mode but still updates position", () => {
    const videoState = createMediaSwitchState({
      mode: "video",
      positionMs: 1000,
      isPlaying: true,
      hasVideoStream: true,
      pendingMode: "video",
      fallbackNotice: "stale",
    });
    const same = switchMediaModeWithPosition(videoState, "video", 9_000.8, {
      isPlaying: false,
      streamStatus: "ready",
    });
    expect(same.switched).toBe(false);
    expect(same.seekToMs).toBe(9_000);
    expect(same.preservePlaying).toBe(false);
    expect(same.noticeMessage).toBeNull();
    expect(same.state).toEqual({
      mode: "video",
      positionMs: 9_000,
      isPlaying: false,
      hasVideoStream: true,
      pendingMode: null,
      fallbackNotice: null,
    });
  });

  it("sets pendingMode video while the video stream is loading", () => {
    const audioState = createMediaSwitchState({
      mode: "audio",
      positionMs: 500,
      isPlaying: true,
      hasVideoStream: true,
    });
    const loading = switchMediaModeWithPosition(audioState, "video", 12_000, {
      streamStatus: "loading",
    });
    expect(loading.switched).toBe(true);
    expect(loading.state.mode).toBe("video");
    expect(loading.state.pendingMode).toBe("video");
    expect(loading.state.positionMs).toBe(12_000);
    expect(loading.state.isPlaying).toBe(true);
    expect(loading.noticeMessage).toBeNull();

    const videoState = createMediaSwitchState({
      mode: "video",
      positionMs: 500,
      isPlaying: true,
      hasVideoStream: true,
    });
    const toAudio = switchMediaModeWithPosition(videoState, "audio", 1_200, {
      streamStatus: "loading",
    });
    expect(toAudio.state.pendingMode).toBeNull();
    expect(toAudio.state.mode).toBe("audio");
  });

  it("falls back to state.positionMs when currentPositionMs is invalid, negative, or NaN", () => {
    const base = createMediaSwitchState({
      mode: "audio",
      positionMs: 7_777,
      isPlaying: true,
      hasVideoStream: true,
    });
    for (const bad of [Number.NaN, -1, -0.5, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const result = switchMediaModeWithPosition(base, "video", bad, { streamStatus: "ready" });
      expect(result.seekToMs).toBe(7_777);
      expect(result.state.positionMs).toBe(7_777);
      expect(result.switched).toBe(true);
      expect(result.state.mode).toBe("video");
    }
  });
});

describe("video_model sponsorblock skip banner", () => {
  it("formats messages for every SponsorBlock category", () => {
    expect(formatSkipBannerMessage("intro")).toBe("Skipped non-music intro");
    expect(formatSkipBannerMessage("outro")).toBe("Skipped non-music outro");
    expect(formatSkipBannerMessage("music_offtopic")).toBe("Skipped non-music segment");
    expect(formatSkipBannerMessage("sponsor")).toBe("Skipped sponsor");
    expect(formatSkipBannerMessage("selfpromo")).toBe("Skipped self-promo");
    expect(formatSkipBannerMessage("interaction")).toBe("Skipped reminder");
    expect(formatSkipBannerMessage("bogus" as never)).toBe("Skipped segment");
  });

  it("creates skip banners and undoes skips immutably with anti-loop tracking", () => {
    const banner = createSkipBanner("seg-1", "sponsor", 10_000, 30_500);
    expect(banner).toEqual({
      segmentUuid: "seg-1",
      category: "sponsor",
      undoFromMs: 10_000,
      skippedToMs: 30_500,
      message: "Skipped sponsor",
    });

    const introBanner = createSkipBanner("seg-2", "intro", 0, 5_000);
    expect(introBanner.message).toBe("Skipped non-music intro");
    expect(introBanner.category).toBe("intro");

    const clamped = createSkipBanner("seg-3", "music_offtopic", -10, Number.NaN);
    expect(clamped.undoFromMs).toBe(0);
    expect(clamped.skippedToMs).toBe(0);

    const existing = new Set<string>(["seg-0"]);
    const undone = applyUndoSkip(banner, existing);
    expect(undone.seekToMs).toBe(10_000);
    expect(undone.skippedIds.has("seg-0")).toBe(true);
    expect(undone.skippedIds.has("seg-1")).toBe(true);
    expect(undone.skippedIds.size).toBe(2);
    expect(undone.skippedIds).not.toBe(existing);
    // input set must remain untouched
    expect(existing.size).toBe(1);
    expect(existing.has("seg-1")).toBe(false);

    // anti-loop: applying undo again does not drop or duplicate the skipped id
    const again = applyUndoSkip(banner, undone.skippedIds);
    expect(again.seekToMs).toBe(10_000);
    expect(again.skippedIds.size).toBe(2);
    expect(again.skippedIds.has("seg-1")).toBe(true);
    expect(again.skippedIds).not.toBe(undone.skippedIds);

    // blank uuid is not added
    const blank = createSkipBanner("   ", "outro", 0, 1_000);
    const noId = applyUndoSkip(blank, new Set<string>());
    expect(noId.skippedIds.size).toBe(0);
    expect(noId.seekToMs).toBe(0);
  });
});


describe("video_model Song <-> Video timestamp handoff", () => {
  it("round-trips audio -> video -> audio without timestamp drift", () => {
    const start = createMediaSwitchState({
      mode: "audio",
      positionMs: 12_345,
      isPlaying: true,
      hasVideoStream: true,
    });

    const toVideo = switchMediaModeWithPosition(start, "video", 98_765.6, {
      isPlaying: true,
      streamStatus: "ready",
    });
    expect(toVideo.switched).toBe(true);
    expect(toVideo.seekToMs).toBe(98_765);
    expect(toVideo.preservePlaying).toBe(true);
    expect(toVideo.state.mode).toBe("video");
    expect(toVideo.state.positionMs).toBe(98_765);

    const backToAudio = switchMediaModeWithPosition(
      toVideo.state,
      "audio",
      98_765.9,
      { isPlaying: true, streamStatus: "ready" },
    );
    expect(backToAudio.switched).toBe(true);
    expect(backToAudio.seekToMs).toBe(98_765);
    expect(backToAudio.preservePlaying).toBe(true);
    expect(backToAudio.state.mode).toBe("audio");
    expect(backToAudio.state.positionMs).toBe(98_765);
    expect(backToAudio.state.pendingMode).toBeNull();
    expect(backToAudio.noticeMessage).toBeNull();
    // source state untouched at every step
    expect(start.mode).toBe("audio");
    expect(start.positionMs).toBe(12_345);
    expect(toVideo.state.positionMs).toBe(98_765);
  });

  it("carries the exact playback state across paused and loading handoffs", () => {
    const pausedAudio = createMediaSwitchState({
      mode: "audio",
      positionMs: 4_000,
      isPlaying: false,
      hasVideoStream: true,
    });
    const toLoadingVideo = switchMediaModeWithPosition(pausedAudio, "video", 4_000, {
      isPlaying: false,
      streamStatus: "loading",
    });
    expect(toLoadingVideo.state.mode).toBe("video");
    expect(toLoadingVideo.state.pendingMode).toBe("video");
    expect(toLoadingVideo.state.isPlaying).toBe(false);
    expect(toLoadingVideo.state.positionMs).toBe(4_000);
    expect(toLoadingVideo.seekToMs).toBe(4_000);
    expect(toLoadingVideo.preservePlaying).toBe(false);

    // loading video -> audio clears pendingMode and preserves position
    const backToAudio = switchMediaModeWithPosition(
      toLoadingVideo.state,
      "audio",
      4_500,
      { isPlaying: false, streamStatus: "loading" },
    );
    expect(backToAudio.state.mode).toBe("audio");
    expect(backToAudio.state.pendingMode).toBeNull();
    expect(backToAudio.state.positionMs).toBe(4_500);
    expect(backToAudio.state.isPlaying).toBe(false);
    expect(backToAudio.seekToMs).toBe(4_500);
  });

  it("keeps handoff position when video is unavailable while requesting video", () => {
    const audio = createMediaSwitchState({
      mode: "audio",
      positionMs: 20_000,
      isPlaying: true,
      hasVideoStream: false,
    });
    const blocked = switchMediaModeWithPosition(audio, "video", 55_555.5, {
      streamStatus: "unavailable",
    });
    expect(blocked.switched).toBe(false);
    expect(blocked.state.mode).toBe("audio");
    expect(blocked.state.positionMs).toBe(55_555);
    expect(blocked.seekToMs).toBe(55_555);
    expect(blocked.preservePlaying).toBe(true);
    expect(blocked.noticeMessage).not.toBeNull();
    expect(blocked.state.fallbackNotice).toBe(blocked.noticeMessage);
  });
});


describe("video_model playback speed helpers", () => {
  it("exposes the locked playback rate range and presets", () => {
    expect(MIN_PLAYBACK_RATE).toBe(0.25);
    expect(MAX_PLAYBACK_RATE).toBe(3.0);
    expect(DEFAULT_PLAYBACK_RATE).toBe(1.0);
    expect(PLAYBACK_RATE_PRESETS).toEqual([0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3]);
    expect(DEFAULT_VIDEO_PREFS.playbackRate).toBe(1.0);
    expect(DEFAULT_VIDEO_PREFS.preservePitch).toBe(true);
  });

  it("clamps playback rates, rounds to 2 decimals, and falls back to 1.0 for non-finite input", () => {
    expect(clampPlaybackRate(1)).toBe(1);
    expect(clampPlaybackRate(0.25)).toBe(0.25);
    expect(clampPlaybackRate(3)).toBe(3);
    expect(clampPlaybackRate(1.25)).toBe(1.25);
    expect(clampPlaybackRate(0.5)).toBe(0.5);

    expect(clampPlaybackRate(0.1)).toBe(0.25);
    expect(clampPlaybackRate(-4)).toBe(0.25);
    expect(clampPlaybackRate(5)).toBe(3);
    expect(clampPlaybackRate(99.9)).toBe(3);

    expect(clampPlaybackRate(1.333)).toBe(1.33);
    expect(clampPlaybackRate(2.718)).toBe(2.72);
    expect(clampPlaybackRate(0.256)).toBe(0.26);

    expect(clampPlaybackRate(Number.NaN)).toBe(1);
    expect(clampPlaybackRate(Number.POSITIVE_INFINITY)).toBe(1);
    expect(clampPlaybackRate(Number.NEGATIVE_INFINITY)).toBe(1);
    expect(clampPlaybackRate(undefined as never)).toBe(1);
    expect(clampPlaybackRate("1.5" as never)).toBe(1);
  });

  it("steps through presets cleanly in both directions without wrapping past bounds", () => {
    expect(stepPlaybackRate(1, 1)).toBe(1.25);
    expect(stepPlaybackRate(1, -1)).toBe(0.75);
    expect(stepPlaybackRate(0.25, 1)).toBe(0.5);
    expect(stepPlaybackRate(2.5, 1)).toBe(3);
    expect(stepPlaybackRate(3, -1)).toBe(2.5);
    expect(stepPlaybackRate(0.5, -1)).toBe(0.25);

    // bounds hold instead of wrapping
    expect(stepPlaybackRate(3, 1)).toBe(3);
    expect(stepPlaybackRate(0.25, -1)).toBe(0.25);

    // values between presets move past the nearest preset in the requested direction
    expect(stepPlaybackRate(1.1, 1)).toBe(1.25);
    expect(stepPlaybackRate(1.1, -1)).toBe(1);
    expect(stepPlaybackRate(0.9, 1)).toBe(1);
    expect(stepPlaybackRate(0.9, -1)).toBe(0.75);

    // out-of-range and non-finite inputs clamp first
    expect(stepPlaybackRate(9, -1)).toBe(2.5);
    expect(stepPlaybackRate(0.01, 1)).toBe(0.5);
    expect(stepPlaybackRate(Number.NaN, 1)).toBe(1.25);
    expect(stepPlaybackRate(Number.NaN, -1)).toBe(0.75);
  });

  it("cycles through every preset and wraps back to the slowest preset", () => {
    expect(cyclePlaybackRate(0.25)).toBe(0.5);
    expect(cyclePlaybackRate(0.5)).toBe(0.75);
    expect(cyclePlaybackRate(1)).toBe(1.25);
    expect(cyclePlaybackRate(1.25)).toBe(1.5);
    expect(cyclePlaybackRate(2.5)).toBe(3);
    expect(cyclePlaybackRate(3)).toBe(0.25);
    expect(cyclePlaybackRate(2.75)).toBe(3);
    expect(cyclePlaybackRate(Number.NaN)).toBe(1.25);

    let cursor = PLAYBACK_RATE_PRESETS[0];
    for (let i = 0; i < PLAYBACK_RATE_PRESETS.length; i++) {
      cursor = cyclePlaybackRate(cursor);
    }
    expect(cursor).toBe(PLAYBACK_RATE_PRESETS[0]);
  });

  it("formats playback rates for display", () => {
    expect(formatPlaybackRate(1)).toBe("1×");
    expect(formatPlaybackRate(1.0)).toBe("1×");
    expect(formatPlaybackRate(1.25)).toBe("1.25×");
    expect(formatPlaybackRate(0.5)).toBe("0.5×");
    expect(formatPlaybackRate(0.25)).toBe("0.25×");
    expect(formatPlaybackRate(1.5)).toBe("1.5×");
    expect(formatPlaybackRate(3)).toBe("3×");
    expect(formatPlaybackRate(0.1)).toBe("0.25×");
    expect(formatPlaybackRate(5)).toBe("3×");
    expect(formatPlaybackRate(1.333)).toBe("1.33×");
    expect(formatPlaybackRate(Number.NaN)).toBe("1×");
  });

  it("normalizes playbackRate and preservePitch in VideoPrefs", () => {
    expect(normalizeVideoPrefs(undefined)).toBe(DEFAULT_VIDEO_PREFS);

    const updated = normalizeVideoPrefs(
      { playbackRate: 1.75, preservePitch: false },
      DEFAULT_VIDEO_PREFS,
    );
    expect(updated.playbackRate).toBe(1.75);
    expect(updated.preservePitch).toBe(false);

    const clampedHigh = normalizeVideoPrefs({ playbackRate: 12 }, DEFAULT_VIDEO_PREFS);
    expect(clampedHigh.playbackRate).toBe(3);
    const clampedLow = normalizeVideoPrefs({ playbackRate: 0.05 }, DEFAULT_VIDEO_PREFS);
    expect(clampedLow.playbackRate).toBe(0.25);
    const rounded = normalizeVideoPrefs({ playbackRate: 1.337 }, DEFAULT_VIDEO_PREFS);
    expect(rounded.playbackRate).toBe(1.34);
    const nonFinite = normalizeVideoPrefs({ playbackRate: Number.NaN }, DEFAULT_VIDEO_PREFS);
    expect(nonFinite.playbackRate).toBe(1);

    const base = normalizeVideoPrefs(
      { playbackRate: 2, preservePitch: false },
      DEFAULT_VIDEO_PREFS,
    );
    const invalid = normalizeVideoPrefs(
      { playbackRate: "fast" as never, preservePitch: "no" as never },
      base,
    );
    expect(invalid.playbackRate).toBe(2);
    expect(invalid.preservePitch).toBe(false);
    const omitted = normalizeVideoPrefs({ captionsEnabled: true }, base);
    expect(omitted.playbackRate).toBe(2);
    expect(omitted.preservePitch).toBe(false);
    const defaulted = normalizeVideoPrefs({ quality: "720p" }, DEFAULT_VIDEO_PREFS);
    expect(defaulted.playbackRate).toBe(1);
    expect(defaulted.preservePitch).toBe(true);
  });

  it("builds playback speed selector options across 0.25x–3.0x with active selection", () => {
    const options = buildPlaybackSpeedOptions(1.25);
    expect(options.length).toBe(PLAYBACK_RATE_PRESETS.length);
    expect(options[0]).toEqual({ rate: 0.25, label: "0.25×", isDefault: false, selected: false });
    expect(options[options.length - 1]).toEqual({
      rate: 3,
      label: "3×",
      isDefault: false,
      selected: false,
    });
    expect(options.filter((o) => o.selected).map((o) => o.rate)).toEqual([1.25]);
    expect(options.filter((o) => o.isDefault).map((o) => o.rate)).toEqual([1]);

    const clampedHigh = buildPlaybackSpeedOptions(9);
    expect(clampedHigh[clampedHigh.length - 1].selected).toBe(true);
    const clampedLow = buildPlaybackSpeedOptions(0.05);
    expect(clampedLow[0].selected).toBe(true);
  });

  it("resolves default rate, pitch-preserve toggle, labels, and boundary state", () => {
    expect(isDefaultPlaybackRate(1)).toBe(true);
    expect(isDefaultPlaybackRate(Number.NaN)).toBe(true);
    expect(isDefaultPlaybackRate(1.25)).toBe(false);

    expect(togglePreservePitch(undefined)).toBe(false);
    expect(togglePreservePitch(true)).toBe(false);
    expect(togglePreservePitch(false)).toBe(true);

    expect(formatPreservePitchLabel(undefined)).toBe("Pitch lock");
    expect(formatPreservePitchLabel(true)).toBe("Pitch lock");
    expect(formatPreservePitchLabel(false)).toBe("Pitch free");

    expect(resolvePlaybackSpeedState()).toEqual({
      rate: 1,
      label: "1×",
      isDefault: true,
      canStepDown: true,
      canStepUp: true,
      preservePitch: true,
      preservePitchLabel: "Pitch lock",
    });

    const minState = resolvePlaybackSpeedState(0.1, false);
    expect(minState.rate).toBe(0.25);
    expect(minState.label).toBe("0.25×");
    expect(minState.isDefault).toBe(false);
    expect(minState.canStepDown).toBe(false);
    expect(minState.canStepUp).toBe(true);
    expect(minState.preservePitch).toBe(false);
    expect(minState.preservePitchLabel).toBe("Pitch free");

    const maxState = resolvePlaybackSpeedState(5, true);
    expect(maxState.rate).toBe(3);
    expect(maxState.canStepDown).toBe(true);
    expect(maxState.canStepUp).toBe(false);
  });

  it("wires the 0.25x–3.0x speed selector and pitch-preserve toggle cleanly in MusicVideoView", () => {
    const source = readFileSync(join(import.meta.dir, "MusicVideoView.tsx"), "utf8");
    expect(source).toContain('testID="music-video-speed-btn"');
    expect(source).toContain('testID="music-video-speed-panel"');
    expect(source).toContain('testID="music-video-speed-slower"');
    expect(source).toContain('testID="music-video-speed-faster"');
    expect(source).toContain('testID="music-video-speed-reset"');
    expect(source).toContain('testID="music-video-speed-pitch-toggle"');
    expect(source).toContain('testID="music-video-pitch-btn"');
    expect(source).toContain("buildPlaybackSpeedOptions(speedState.rate)");
    expect(source).toContain("resolvePlaybackSpeedState(");
    expect(source).not.toContain("whiteSpace");
    expect(source.match(/#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/g) ?? []).toEqual([]);
  });
});

describe("video_model chapter helpers", () => {
  const chapters: readonly WatchChapter[] = [
    { title: "Intro", startMs: 0, endMs: 10_000 },
    { title: "Verse", startMs: 10_000, endMs: 40_000 },
    { title: "Chorus", startMs: 40_000, endMs: 70_000 },
    { title: "Outro", startMs: 70_000 },
  ];

  it("finds the active chapter index across boundaries and gaps", () => {
    expect(findActiveChapterIndex([], 0)).toBe(-1);
    expect(findActiveChapterIndex(chapters, -1)).toBe(-1);
    expect(findActiveChapterIndex(chapters, Number.NaN)).toBe(-1);
    expect(findActiveChapterIndex(chapters, Number.POSITIVE_INFINITY)).toBe(-1);

    expect(findActiveChapterIndex(chapters, 0)).toBe(0);
    expect(findActiveChapterIndex(chapters, 9_999)).toBe(0);
    expect(findActiveChapterIndex(chapters, 10_000)).toBe(1);
    expect(findActiveChapterIndex(chapters, 39_999)).toBe(1);
    expect(findActiveChapterIndex(chapters, 40_000)).toBe(2);
    expect(findActiveChapterIndex(chapters, 69_999)).toBe(2);
    expect(findActiveChapterIndex(chapters, 70_000)).toBe(3);
    expect(findActiveChapterIndex(chapters, 999_999)).toBe(3);

    // before the first chapter
    expect(findActiveChapterIndex([{ title: "Late", startMs: 5_000 }], 4_999)).toBe(-1);
    expect(findActiveChapterIndex([{ title: "Late", startMs: 5_000 }], 5_000)).toBe(0);

    // explicit endMs creates a gap with no active chapter
    const gapped: readonly WatchChapter[] = [
      { title: "Part 1", startMs: 0, endMs: 5_000 },
      { title: "Part 2", startMs: 20_000 },
    ];
    expect(findActiveChapterIndex(gapped, 2_000)).toBe(0);
    expect(findActiveChapterIndex(gapped, 5_000)).toBe(-1);
    expect(findActiveChapterIndex(gapped, 19_999)).toBe(-1);
    expect(findActiveChapterIndex(gapped, 20_000)).toBe(1);

    // malformed entries are skipped
    const messy = [
      { title: "Bad", startMs: Number.NaN },
      null as never,
      { title: "Good", startMs: 1_000 },
    ] as readonly WatchChapter[];
    expect(findActiveChapterIndex(messy, 500)).toBe(-1);
    expect(findActiveChapterIndex(messy, 1_000)).toBe(2);

    // unsorted input resolves to the latest starting chapter that is <= position
    const unsorted: readonly WatchChapter[] = [
      { title: "Later", startMs: 20_000 },
      { title: "Earlier", startMs: 5_000 },
    ];
    expect(findActiveChapterIndex(unsorted, 25_000)).toBe(0);
    expect(findActiveChapterIndex(unsorted, 10_000)).toBe(1);
    expect(findActiveChapterIndex(unsorted, 1_000)).toBe(-1);
  });

  it("seeks to the adjacent chapter with next/previous offsets", () => {
    expect(seekChapterByOffset([], 0, 1)).toBeNull();
    expect(seekChapterByOffset([], 0, -1)).toBeNull();

    expect(seekChapterByOffset(chapters, 15_000, 1)).toEqual(chapters[2]);
    expect(seekChapterByOffset(chapters, 15_000, -1)).toEqual(chapters[0]);

    expect(seekChapterByOffset(chapters, 5_000, 1)).toEqual(chapters[1]);
    expect(seekChapterByOffset(chapters, 5_000, -1)).toBeNull();

    // exact chapter boundaries
    expect(seekChapterByOffset(chapters, 40_000, 1)).toEqual(chapters[3]);
    expect(seekChapterByOffset(chapters, 40_000, -1)).toEqual(chapters[1]);
    expect(seekChapterByOffset(chapters, 0, 1)).toEqual(chapters[1]);
    expect(seekChapterByOffset(chapters, 0, -1)).toBeNull();

    // edges
    expect(seekChapterByOffset(chapters, 70_000, 1)).toBeNull();
    expect(seekChapterByOffset(chapters, 70_000, -1)).toEqual(chapters[2]);
    expect(seekChapterByOffset(chapters, 999_999, 1)).toBeNull();
    expect(seekChapterByOffset(chapters, 999_999, -1)).toEqual(chapters[2]);

    // before the first chapter: next jumps to it, previous is unavailable
    const late: readonly WatchChapter[] = [{ title: "Start", startMs: 5_000 }];
    expect(seekChapterByOffset(late, 0, 1)).toEqual(late[0]);
    expect(seekChapterByOffset(late, 0, -1)).toBeNull();
    expect(seekChapterByOffset(late, 5_000, 1)).toBeNull();
    expect(seekChapterByOffset(late, 5_000, -1)).toBeNull();

    // gaps: next finds the upcoming chapter, previous finds the last started one
    const gapped: readonly WatchChapter[] = [
      { title: "Part 1", startMs: 0, endMs: 5_000 },
      { title: "Part 2", startMs: 20_000 },
    ];
    expect(seekChapterByOffset(gapped, 10_000, 1)).toEqual(gapped[1]);
    expect(seekChapterByOffset(gapped, 10_000, -1)).toEqual(gapped[0]);

    // invalid positions and entries
    expect(seekChapterByOffset(chapters, -10, 1)).toBeNull();
    expect(seekChapterByOffset(chapters, Number.NaN, -1)).toBeNull();
    const messy = [
      { title: "Bad", startMs: Number.NaN },
      { title: "Good", startMs: 1_000 },
    ] as readonly WatchChapter[];
    expect(seekChapterByOffset(messy, 500, 1)).toEqual(messy[1]);
    expect(seekChapterByOffset(messy, 500, -1)).toBeNull();
  });
});

describe("video_model SponsorBlock category toggle edge cases", () => {
  it("removes only the requested category and keeps other order intact", () => {
    const list: SponsorBlockCategory[] = ["sponsor", "intro", "outro", "music_offtopic"];
    const withoutIntro = toggleSponsorBlockCategory(list, "intro");
    expect(withoutIntro).toEqual(["sponsor", "outro", "music_offtopic"]);
    expect(list).toEqual(["sponsor", "intro", "outro", "music_offtopic"]);

    // re-adding appends at the end
    expect(toggleSponsorBlockCategory(withoutIntro, "intro")).toEqual([
      "sponsor",
      "outro",
      "music_offtopic",
      "intro",
    ]);
  });

  it("toggling twice restores membership and never mutates the source array", () => {
    const source: SponsorBlockCategory[] = ["sponsor", "music_offtopic"];
    const copy = [...source];
    const off = toggleSponsorBlockCategory(source, "sponsor");
    expect(off).toEqual(["music_offtopic"]);
    const on = toggleSponsorBlockCategory(off, "sponsor");
    expect(on).toEqual(["music_offtopic", "sponsor"]);
    expect(new Set(on)).toEqual(new Set(copy));
    expect(source).toEqual(copy);
    expect(off).not.toBe(source);
    expect(on).not.toBe(off);
  });

  it("toggling a non-member adds it and toggling the last member yields an empty array", () => {
    const single = toggleSponsorBlockCategory(["sponsor"], "selfpromo");
    expect(single).toEqual(["sponsor", "selfpromo"]);
    expect(toggleSponsorBlockCategory(["sponsor"], "sponsor")).toEqual([]);
    expect(toggleSponsorBlockCategory([], "interaction")).toEqual(["interaction"]);
  });

  it("drops duplicate occurrences of a removed category while preserving unknown stored entries", () => {
    const duplicates = ["intro", "sponsor", "intro", "outro"] as SponsorBlockCategory[];
    expect(toggleSponsorBlockCategory(duplicates, "intro")).toEqual(["sponsor", "outro"]);
    expect(duplicates).toEqual(["intro", "sponsor", "intro", "outro"]);

    const withUnknown = ["mystery", "sponsor"] as unknown as SponsorBlockCategory[];
    expect(toggleSponsorBlockCategory(withUnknown, "sponsor")).toEqual(["mystery"]);
  });

  it("can clear every default category and re-enable all six unique categories", () => {
    let cursor: readonly SponsorBlockCategory[] = [...DEFAULT_VIDEO_PREFS.sponsorBlockCategories];
    for (const cat of [...cursor]) {
      cursor = toggleSponsorBlockCategory(cursor, cat);
    }
    expect(cursor).toEqual([]);

    const all: SponsorBlockCategory[] = [
      "sponsor",
      "intro",
      "outro",
      "selfpromo",
      "interaction",
      "music_offtopic",
    ];
    for (const cat of all) {
      cursor = toggleSponsorBlockCategory(cursor, cat);
    }
    expect(cursor).toHaveLength(6);
    expect(new Set(cursor).size).toBe(6);

    // normalizeVideoPrefs dedupes and drops invalid categories around the toggle
    const normalized = normalizeVideoPrefs(
      {
        sponsorBlockCategories: ["sponsor", "sponsor", "nope", "outro"] as never,
      },
      DEFAULT_VIDEO_PREFS,
    );
    expect(normalized.sponsorBlockCategories).toEqual(["sponsor", "outro"]);
    expect(toggleSponsorBlockCategory(normalized.sponsorBlockCategories, "interaction")).toEqual([
      "sponsor",
      "outro",
      "interaction",
    ]);
  });
});

describe("video_model chapter jump key & timeline tooltip", () => {
  const chapters: readonly WatchChapter[] = [
    { title: "Intro", startMs: 0, endMs: 30_000 },
    { title: "Verse 1", startMs: 30_000, endMs: 90_000 },
    { title: "   ", startMs: 90_000, endMs: 120_000 },
    { title: "Chorus · कोरस", startMs: 120_000 },
  ];

  it("jumps with [ and ] and ignores unrelated keys or modified chords", () => {
    expect(handleChapterJumpKey("]", chapters, 10_000)).toEqual(chapters[1]);
    expect(handleChapterJumpKey("[", chapters, 45_000)).toEqual(chapters[0]);
    expect(handleChapterJumpKey("[", chapters, 0)).toBeNull();
    expect(handleChapterJumpKey("]", chapters, 130_000)).toBeNull();

    // Unrelated keys and modified shortcuts return null
    expect(handleChapterJumpKey("Enter", chapters, 10_000)).toBeNull();
    expect(handleChapterJumpKey("]", chapters, 10_000, { control: true })).toBeNull();
    expect(handleChapterJumpKey("[", chapters, 45_000, { alt: true })).toBeNull();
    expect(handleChapterJumpKey("]", chapters, 10_000, { platform: true })).toBeNull();
    expect(handleChapterJumpKey("[", chapters, 45_000, { meta: true })).toBeNull();
  });

  it("formats timeline tooltip with clamping, Devanagari titles, and blank-title fallback", () => {
    expect(formatTimelineTooltip(15_000, chapters, 180_000)).toBe("0:15 · Intro");
    expect(formatTimelineTooltip(95_000, chapters, 180_000)).toBe("1:35");
    expect(formatTimelineTooltip(125_000, chapters, 180_000)).toBe("2:05 · Chorus · कोरस");
    expect(formatTimelineTooltip(-5_000, chapters, 180_000)).toBe("0:00 · Intro");
    expect(formatTimelineTooltip(500_000, chapters, 180_000)).toBe("3:00 · Chorus · कोरस");
    expect(formatTimelineTooltip(Number.NaN, chapters, 180_000)).toBe("0:00 · Intro");
    expect(formatTimelineTooltip(62_000)).toBe("1:02");
  });
});

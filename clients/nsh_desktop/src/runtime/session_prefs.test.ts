import { describe, expect, it } from "bun:test";
import type { SessionSettings, StoreClient, StoredQueueSnapshot } from "../model/v1_contracts";
import { DEFAULT_SESSION_SETTINGS } from "../model/v1_contracts";
import { ALL_THEMES } from "../themes";
import {
  DEFAULT_EXTENDED_PREFERENCES,
  EQ_BAND_FREQUENCIES_HZ,
  EQ_BAND_LABELS,
  EQ_PRESETS,
  applyEqPreset,
  cloneExtendedPreferences,
  computeEqPreampDb,
  createExtendedPrefsController,
  createMemoryExtendedPrefsStorage,
  isGaplessEffective,
  resetEqualizer,
  sanitizeExtendedPreferences,
  setEqBandDb,
  type EqualizerPreferences,
  type EqPresetId,
  type ExtendedPreferences,
  type ExtendedPrefsStorage,
  type PlaybackPreferences,
} from "./session_prefs";
import { createSessionPrefs, sanitizeSessionSettings } from "./session_prefs";

function makeSnapshot(positionMs: number): StoredQueueSnapshot {
  return {
    entries: [
      {
        entryId: "e" + positionMs,
        track: { videoId: "v" + positionMs, title: "Title", artist: "Artist" },
        source: "user",
      },
    ],
    activeEntryId: "e" + positionMs,
    activeIndex: 0,
    positionMs,
  };
}

function makeStore() {
  const behavior = {
    settings: undefined as unknown,
    queue: undefined as unknown,
    getSettingsError: undefined as unknown,
    saveSettingsError: undefined as unknown,
    getQueueError: undefined as unknown,
    saveQueueError: undefined as unknown,
  };
  const calls = {
    getSettings: 0,
    getQueue: 0,
    saveSettings: [] as SessionSettings[],
    saveQueue: [] as StoredQueueSnapshot[],
  };
  const store = {
    async getSettings() {
      calls.getSettings += 1;
      if (behavior.getSettingsError) throw behavior.getSettingsError;
      return behavior.settings ?? { ...DEFAULT_SESSION_SETTINGS };
    },
    async saveSettings(patch: Partial<SessionSettings>) {
      calls.saveSettings.push(patch as SessionSettings);
      if (behavior.saveSettingsError) throw behavior.saveSettingsError;
      return patch as SessionSettings;
    },
    async getQueue() {
      calls.getQueue += 1;
      if (behavior.getQueueError) throw behavior.getQueueError;
      return (behavior.queue as StoredQueueSnapshot | null) ?? null;
    },
    async saveQueue(snapshot: StoredQueueSnapshot) {
      calls.saveQueue.push(snapshot);
      if (behavior.saveQueueError) throw behavior.saveQueueError;
      return {};
    },
  } as unknown as StoreClient;
  return { store, calls, behavior };
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe("session_prefs", () => {
  it("sanitizes settings and falls back to defaults on invalid values", () => {
    expect(sanitizeSessionSettings(null)).toEqual(DEFAULT_SESSION_SETTINGS);
    expect(
      sanitizeSessionSettings({
        theme: "neon",
        reduceMotion: "yes",
        boostEnabled: true,
        volume: 999,
      })
    ).toEqual({
      theme: "system",
      reduceMotion: false,
      boostEnabled: true,
      volume: 200,
    });
    expect(sanitizeSessionSettings({ theme: "studio_dark", volume: -10 })).toEqual({
      theme: "studio_dark",
      reduceMotion: false,
      boostEnabled: false,
      volume: 0,
    });
  });

  it("hydrates validated settings plus the stored queue, and defaults when store fails", async () => {
    const { store, calls, behavior } = makeStore();
    behavior.settings = {
      theme: "paper_light",
      reduceMotion: true,
      boostEnabled: "nope",
      volume: 150.4,
    };
    const queue = makeSnapshot(12_000);
    behavior.queue = queue;

    const prefs = createSessionPrefs({ store });
    expect(prefs.getSettings()).toEqual(DEFAULT_SESSION_SETTINGS);

    const hydrated = await prefs.hydrate();
    expect(hydrated.settings).toEqual({
      theme: "paper_light",
      reduceMotion: true,
      boostEnabled: false,
      volume: 150,
    });
    expect(hydrated.queue).toEqual(queue);
    expect(prefs.getSettings()).toEqual(hydrated.settings);
    expect(calls.getSettings).toBe(1);
    expect(calls.getQueue).toBe(1);

    const returned = prefs.getSettings();
    returned.theme = "studio_dark";
    expect(prefs.getSettings().theme).toBe("paper_light");

    const failing = makeStore();
    failing.behavior.getSettingsError = new Error("offline");
    failing.behavior.getQueueError = new Error("offline");
    const fallbackPrefs = createSessionPrefs({ store: failing.store });
    const offline = await fallbackPrefs.hydrate();
    expect(offline.settings).toEqual(DEFAULT_SESSION_SETTINGS);
    expect(offline.queue).toBeNull();
  });

  it("merges, validates, clamps, and persists settings patches", async () => {
    const { store, calls, behavior } = makeStore();
    const prefs = createSessionPrefs({ store });
    await prefs.hydrate();

    await prefs.saveSettings({ theme: "studio_dark", volume: 250 });
    expect(prefs.getSettings()).toEqual({
      theme: "studio_dark",
      reduceMotion: false,
      boostEnabled: false,
      volume: 200,
    });
    expect(calls.saveSettings[0]).toEqual(prefs.getSettings());

    await prefs.saveSettings({ reduceMotion: true, volume: -5 });
    expect(prefs.getSettings()).toEqual({
      theme: "studio_dark",
      reduceMotion: true,
      boostEnabled: false,
      volume: 0,
    });

    await prefs.saveSettings({ theme: "bogus" as never });
    expect(prefs.getSettings().theme).toBe("studio_dark");

    behavior.saveSettingsError = new Error("write failed");
    await prefs.saveSettings({ volume: 120 });
    expect(prefs.getSettings().volume).toBe(120);
  });

  it("debounces queue persistence to the latest snapshot", async () => {
    const { store, calls } = makeStore();
    const prefs = createSessionPrefs({ store });
    const first = makeSnapshot(1);
    const second = makeSnapshot(2);
    const third = makeSnapshot(3);

    await prefs.persistQueue(first);
    await prefs.persistQueue(second);
    expect(calls.saveQueue).toHaveLength(0);
    await sleep(340);
    expect(calls.saveQueue).toHaveLength(1);
    expect(calls.saveQueue[0]).toEqual(second);

    await prefs.persistQueue(third);
    await prefs.flush();
    expect(calls.saveQueue).toHaveLength(2);
    expect(calls.saveQueue[1]).toEqual(third);
    await sleep(340);
    expect(calls.saveQueue).toHaveLength(2);
    prefs.dispose();
  });

  it("flushes a pending queue snapshot once and tolerates store failures", async () => {
    const { store, calls, behavior } = makeStore();
    const prefs = createSessionPrefs({ store });
    await prefs.persistQueue(makeSnapshot(11));
    await prefs.flush();
    await prefs.flush();
    expect(calls.saveQueue).toHaveLength(1);
    expect(calls.saveQueue[0]).toEqual(makeSnapshot(11));
    await sleep(340);
    expect(calls.saveQueue).toHaveLength(1);

    behavior.saveQueueError = new Error("disk full");
    await prefs.persistQueue(makeSnapshot(12));
    await expect(prefs.flush()).resolves.toBeUndefined();
    expect(calls.saveQueue).toHaveLength(2);
    expect(calls.saveQueue[1]).toEqual(makeSnapshot(12));
    prefs.dispose();
  });

  it("dispose clears pending timers and ignores further queue writes", async () => {
    const { store, calls } = makeStore();
    const prefs = createSessionPrefs({ store });
    await prefs.persistQueue(makeSnapshot(9));
    prefs.dispose();
    await sleep(340);
    expect(calls.saveQueue).toHaveLength(0);
    await prefs.persistQueue(makeSnapshot(10));
    await sleep(10);
    expect(calls.saveQueue).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Extended preferences (Aeri / ArchiveTune / ytm-rs compatible schema)
// ---------------------------------------------------------------------------

const ZERO_BANDS = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

const EXPECTED_PRESET_KEYS: EqPresetId[] = [
  "flat",
  "bass_boost",
  "treble_boost",
  "vocal",
  "rock",
  "pop",
  "jazz",
  "classical",
  "electronic",
  "hip_hop",
  "rnb",
  "acoustic",
  "custom",
];

function makeEq(overrides: Partial<EqualizerPreferences> = {}): EqualizerPreferences {
  return {
    enabled: false,
    preset: "flat",
    bandsDb: [...DEFAULT_EXTENDED_PREFERENCES.equalizer.bandsDb],
    preventClipping: true,
    ...overrides,
  };
}

function makePlayback(overrides: Partial<PlaybackPreferences> = {}): PlaybackPreferences {
  return {
    ...DEFAULT_EXTENDED_PREFERENCES.playback,
    ...overrides,
  };
}

function makeExtStorage(initial: unknown = null) {
  const calls = { load: 0, save: [] as ExtendedPreferences[] };
  const behavior = {
    load: initial as unknown,
    loadError: undefined as unknown,
    saveError: undefined as unknown,
    saveDelays: [] as number[],
  };
  const metrics = { activeSaves: 0, maxActiveSaves: 0 };
  let saveIndex = 0;
  const storage: ExtendedPrefsStorage = {
    async load() {
      calls.load += 1;
      if (behavior.loadError) throw behavior.loadError;
      return behavior.load;
    },
    async save(prefs) {
      const index = saveIndex;
      saveIndex += 1;
      calls.save.push(prefs);
      metrics.activeSaves += 1;
      metrics.maxActiveSaves = Math.max(metrics.maxActiveSaves, metrics.activeSaves);
      try {
        if (behavior.saveError) throw behavior.saveError;
        const delay = behavior.saveDelays[index] ?? 0;
        if (delay > 0) await sleep(delay);
      } finally {
        metrics.activeSaves -= 1;
      }
    },
  };
  return { storage, calls, behavior, metrics };
}

describe("extended preferences: schema & sanitizer", () => {
  it("defaults to the complete schema when input is missing or garbage", () => {
    expect(sanitizeExtendedPreferences(null)).toEqual(DEFAULT_EXTENDED_PREFERENCES);
    expect(sanitizeExtendedPreferences(undefined)).toEqual(DEFAULT_EXTENDED_PREFERENCES);
    expect(sanitizeExtendedPreferences("nope")).toEqual(DEFAULT_EXTENDED_PREFERENCES);
    expect(sanitizeExtendedPreferences(42)).toEqual(DEFAULT_EXTENDED_PREFERENCES);
    expect(sanitizeExtendedPreferences([])).toEqual(DEFAULT_EXTENDED_PREFERENCES);
    expect(sanitizeExtendedPreferences({ themes: "bad", appearance: 7, lyrics: [], equalizer: null })).toEqual(
      DEFAULT_EXTENDED_PREFERENCES,
    );
  });

  it("locks the defaults (deeply frozen) and ships a complete 10-band EQ", () => {
    expect(Object.isFrozen(DEFAULT_EXTENDED_PREFERENCES)).toBe(true);
    expect(Object.isFrozen(DEFAULT_EXTENDED_PREFERENCES.themes)).toBe(true);
    expect(Object.isFrozen(DEFAULT_EXTENDED_PREFERENCES.themes.installedThemeIds)).toBe(true);
    expect(Object.isFrozen(DEFAULT_EXTENDED_PREFERENCES.equalizer.bandsDb)).toBe(true);
    expect(DEFAULT_EXTENDED_PREFERENCES.equalizer.bandsDb).toEqual(ZERO_BANDS);
    expect(DEFAULT_EXTENDED_PREFERENCES.themes.installedThemeIds).toEqual([
      "studio",
      "paper",
      "nocturne",
      "sleeve",
      "dynamic-bg",
      "grayspin",
      "annie",
      "frotia",
    ]);
    const validThemeIds = new Set(ALL_THEMES.map((theme) => theme.id));
    for (const id of DEFAULT_EXTENDED_PREFERENCES.themes.installedThemeIds) {
      expect(validThemeIds.has(id)).toBe(true);
    }
  });

  it("validates themes against ALL_THEMES and filters installed theme ids", () => {
    expect(sanitizeExtendedPreferences({ themes: { activeThemeId: "not-a-theme" } }).themes.activeThemeId).toBe(
      "dynamic-bg",
    );
    expect(sanitizeExtendedPreferences({ themes: { activeThemeId: 7 } }).themes.activeThemeId).toBe("dynamic-bg");
    expect(sanitizeExtendedPreferences({ themes: { activeThemeId: "frotia" } }).themes.activeThemeId).toBe("frotia");
    expect(sanitizeExtendedPreferences({ themes: { activeThemeId: "everforest-dark" } }).themes.activeThemeId).toBe(
      "everforest-dark",
    );

    const filtered = sanitizeExtendedPreferences({
      themes: {
        installedThemeIds: ["paper", "bogus", "paper", 42, "blood", "paper"],
        accentColor: "garnet",
        accentColoredControls: true,
      },
    });
    expect(filtered.themes.installedThemeIds).toEqual(["paper", "blood"]);
    expect(filtered.themes.accentColor).toBe("garnet");
    expect(filtered.themes.accentColoredControls).toBe(true);

    // Non-array or all-garbage lists fall back to the default installed set.
    const fallbackList = DEFAULT_EXTENDED_PREFERENCES.themes.installedThemeIds;
    expect(sanitizeExtendedPreferences({ themes: { installedThemeIds: "paper" } }).themes.installedThemeIds).toEqual(
      [...fallbackList],
    );
    expect(
      sanitizeExtendedPreferences({ themes: { installedThemeIds: ["nope", 3, null] } }).themes.installedThemeIds,
    ).toEqual([...fallbackList]);

    const badAccent = sanitizeExtendedPreferences({
      themes: { accentColor: "magenta", accentColoredControls: "yes" },
    }).themes;
    expect(badAccent.accentColor).toBe("theme");
    expect(badAccent.accentColoredControls).toBe(false);
  });

  it("clamps appearance values and rejects wrong types", () => {
    const prefs = sanitizeExtendedPreferences({
      appearance: {
        alwaysShowSeekKnob: true,
        centeredSearchBar: "yes",
        artistColumnInSongLists: true,
        animatedBackground: false,
        pauseWhenIdle: false,
        backgroundIntensityPct: 999,
        backgroundSpeedPct: 5,
        backgroundBrightnessPct: 999,
        flatBackground: true,
        frostedGlass: "no",
      },
    });
    expect(prefs.appearance).toEqual({
      alwaysShowSeekKnob: true,
      centeredSearchBar: false,
      artistColumnInSongLists: true,
      animatedBackground: false,
      pauseWhenIdle: false,
      backgroundIntensityPct: 150,
      backgroundSpeedPct: 25,
      backgroundBrightnessPct: 200,
      backgroundPreset: "aurora",
      artworkColorReactive: true,
      artworkBlendPct: 65,
      flatBackground: true,
      frostedGlass: true,
      onboardingCompleted: false,
    });

    const other = sanitizeExtendedPreferences({
      appearance: { backgroundIntensityPct: 10, backgroundSpeedPct: 200, backgroundBrightnessPct: 25 },
    }).appearance;
    expect(other.backgroundIntensityPct).toBe(25);
    expect(other.backgroundSpeedPct).toBe(200);
    expect(other.backgroundBrightnessPct).toBe(25);
  });

  it("sanitizes lyrics enums, labels, language lists, and size clamps", () => {
    const prefs = sanitizeExtendedPreferences({
      lyrics: {
        romanization: true,
        translation: true,
        translateInto: "  Hindi  ",
        dontTranslateLanguages: ["Hindi", " hindi ", "", "   ", 5, "x".repeat(65), "Marathi"],
        style: "karaoke",
        textSizePct: 999,
        lineWeight: "semibold",
        font: "devanagari",
        translationSizePct: 1,
      },
    });
    expect(prefs.lyrics.romanization).toBe(true);
    expect(prefs.lyrics.translation).toBe(true);
    expect(prefs.lyrics.translateInto).toBe("Hindi");
    expect(prefs.lyrics.dontTranslateLanguages).toEqual(["Hindi", "Marathi"]);
    expect(prefs.lyrics.style).toBe("karaoke");
    expect(prefs.lyrics.textSizePct).toBe(160);
    expect(prefs.lyrics.lineWeight).toBe("semibold");
    expect(prefs.lyrics.font).toBe("devanagari");
    expect(prefs.lyrics.translationSizePct).toBe(70);

    const cleared = sanitizeExtendedPreferences({ lyrics: { dontTranslateLanguages: [] } }).lyrics;
    expect(cleared.dontTranslateLanguages).toEqual([]);

    const defaults = DEFAULT_EXTENDED_PREFERENCES.lyrics;
    expect(
      sanitizeExtendedPreferences({
        lyrics: {
          translateInto: "   ",
          dontTranslateLanguages: "Hindi",
          style: "disco",
          textSizePct: 1,
          lineWeight: "heavy",
          font: "comic",
          translationSizePct: 999,
        },
      }).lyrics,
    ).toEqual({
      ...defaults,
      dontTranslateLanguages: [],
      textSizePct: 70,
      translationSizePct: 140,
    });
    expect(sanitizeExtendedPreferences({ lyrics: { dontTranslateLanguages: [12, null] } }).lyrics.dontTranslateLanguages).toEqual([]);
    expect(sanitizeExtendedPreferences({ lyrics: { translateInto: "y".repeat(100) } }).lyrics.translateInto).toHaveLength(64);
  });

  it("enforces exactly ten finite clamped EQ bands and normalizes -0", () => {
    const clamped = sanitizeExtendedPreferences({
      equalizer: {
        enabled: true,
        preset: "hip_hop",
        bandsDb: [-50, -12.5, 0, 12.5, 50, 1, 2, 3, 4, 5],
        preventClipping: false,
      },
    }).equalizer;
    expect(clamped).toEqual({
      enabled: true,
      preset: "hip_hop",
      bandsDb: [-12, -12, 0, 12, 12, 1, 2, 3, 4, 5],
      preventClipping: false,
    });

    const fallback = sanitizeExtendedPreferences({ equalizer: { bandsDb: [1, 2, 3] } }).equalizer.bandsDb;
    expect(fallback).toEqual(ZERO_BANDS);
    expect(sanitizeExtendedPreferences({ equalizer: { bandsDb: new Array(11).fill(4) } }).equalizer.bandsDb).toEqual(
      ZERO_BANDS,
    );
    expect(sanitizeExtendedPreferences({ equalizer: { bandsDb: "loud" } }).equalizer.bandsDb).toEqual(ZERO_BANDS);

    const elementFallback = sanitizeExtendedPreferences({
      equalizer: { bandsDb: [Number.NaN, Number.POSITIVE_INFINITY, "3", 4, 5, 6, 7, 8, 9, 10] },
    }).equalizer.bandsDb;
    expect(elementFallback).toEqual([0, 0, 0, 4, 5, 6, 7, 8, 9, 10]);

    const sparse = new Array<number>(10);
    sparse[0] = 3;
    const dense = sanitizeExtendedPreferences({ equalizer: { bandsDb: sparse } }).equalizer.bandsDb;
    expect(dense).toEqual([3, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(dense).toHaveLength(10);

    const negativeZero = sanitizeExtendedPreferences({
      equalizer: { bandsDb: [-0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
      sound: { balance: -0 },
    });
    expect(Object.is(negativeZero.equalizer.bandsDb[0], 0)).toBe(true);
    expect(Object.is(negativeZero.sound.balance, 0)).toBe(true);

    const badPreset = sanitizeExtendedPreferences({ equalizer: { preset: "metal" } }).equalizer;
    expect(badPreset.preset).toBe("flat");
    expect(badPreset.enabled).toBe(false);
    expect(badPreset.preventClipping).toBe(true);
  });

  it("validates sound, playback, mini player, and music video fields", () => {
    const prefs = sanitizeExtendedPreferences({
      sound: {
        normalization: "loud",
        logarithmicVolume: false,
        volumeStepPct: 10,
        fadeWhenPausing: false,
        highQualityAudio: true,
        headphoneCrossfeed: "strong",
        monoAudio: true,
        balance: 250,
      },
      playback: {
        autoplay: false,
        pickUpQueueFromOtherDevices: false,
        resumeOnOpen: true,
        shuffleOnlyUnplayedAlbumTracks: true,
        smartShuffle: true,
        gaplessPlayback: false,
        crossfadeEnabled: true,
        crossfadeLengthSec: 99,
        crossfadeStyle: "s_curve",
      },
      miniPlayer: {
        switchWhenUnfocused: true,
        pillMode: true,
        autoHideControls: false,
        showLyricTranslations: true,
        keepPillExtendedInLyrics: true,
        pillOpacityPct: 1,
        keepOnTop: false,
        showOnAllDesktops: false,
      },
      musicVideos: {
        playSongsNotVideos: false,
        showMusicVideos: true,
        videoQuality: "2160p",
        ambientLight: false,
        animatedCovers: false,
        hideVideosInSearch: true,
        showVideosOnHome: true,
        widescreenThumbnailsOnHome: true,
      },
    });
    expect(prefs.sound).toEqual({
      normalization: "loud",
      logarithmicVolume: false,
      volumeStepPct: 10,
      fadeWhenPausing: false,
      highQualityAudio: true,
      headphoneCrossfeed: "strong",
      monoAudio: true,
      balance: 100,
    });
    expect(prefs.playback).toEqual({
      autoplay: false,
      pickUpQueueFromOtherDevices: false,
      resumeOnOpen: true,
      shuffleOnlyUnplayedAlbumTracks: true,
      smartShuffle: true,
      smartRadioExploration: 0.35,
      osMediaSessionEnabled: true,
      sponsorBlockEnabled: false,
      rydEnabled: false,
      gaplessPlayback: false,
      crossfadeEnabled: true,
      crossfadeLengthSec: 12,
      crossfadeCurve: "s_curve",
      crossfadeStyle: "s_curve",
    });
    expect(prefs.miniPlayer).toEqual({
      switchWhenUnfocused: true,
      pillMode: true,
      autoHideControls: false,
      showLyricTranslations: true,
      keepPillExtendedInLyrics: true,
      pillOpacityPct: 10,
      keepOnTop: false,
      showOnAllDesktops: false,
    });
    expect(prefs.musicVideos).toEqual({
      playSongsNotVideos: false,
      showMusicVideos: true,
      videoQuality: "2160p",
      ambientLight: false,
      animatedCovers: false,
      hideVideosInSearch: true,
      showVideosOnHome: true,
      widescreenThumbnailsOnHome: true,
    });

    const invalid = sanitizeExtendedPreferences({
      sound: { normalization: "max", volumeStepPct: 3, headphoneCrossfeed: "extreme", balance: -500 },
      appearance: { onboardingCompleted: "yes" },
      lyrics: { lyricsFallbackEnabled: 1 },
      playback: { crossfadeStyle: "bouncy", crossfadeCurve: "bouncy", crossfadeLengthSec: 0 },
      miniPlayer: { pillOpacityPct: 500 },
      musicVideos: { videoQuality: "4320p" },
    });
    expect(invalid.sound.normalization).toBe("quiet");
    expect(invalid.sound.volumeStepPct).toBe(5);
    expect(invalid.sound.headphoneCrossfeed).toBe("off");
    expect(invalid.sound.balance).toBe(-100);
    expect(invalid.playback.crossfadeCurve).toBe("equal_power");
    expect(invalid.playback.crossfadeStyle).toBe("equal_power");
    expect(invalid.lyrics.lyricsFallbackEnabled).toBe(true);
    expect(invalid.appearance.onboardingCompleted).toBe(false);
    expect(invalid.playback.crossfadeLengthSec).toBe(1);
    expect(invalid.miniPlayer.pillOpacityPct).toBe(100);
    expect(invalid.musicVideos.videoQuality).toBe("1080p");

    expect(
      sanitizeExtendedPreferences({ sound: { balance: 500, volumeStepPct: "5" } }).sound,
    ).toEqual({ ...DEFAULT_EXTENDED_PREFERENCES.sound, balance: 100 });
    expect(sanitizeExtendedPreferences({ sound: { volumeStepPct: 1 } }).sound.volumeStepPct).toBe(1);
    expect(sanitizeExtendedPreferences({ sound: { volumeStepPct: 2 } }).sound.volumeStepPct).toBe(2);
    expect(sanitizeExtendedPreferences({ musicVideos: { videoQuality: "360p" } }).musicVideos.videoQuality).toBe("360p");
  });

  it("falls back on NaN and Infinity instead of leaking non-finite numbers", () => {
    const prefs = sanitizeExtendedPreferences({
      appearance: { backgroundSpeedPct: Number.NaN, backgroundBrightnessPct: Number.POSITIVE_INFINITY },
      lyrics: { textSizePct: Number.NaN, translationSizePct: Number.NEGATIVE_INFINITY },
      miniPlayer: { pillOpacityPct: Number.NaN },
      sound: { balance: Number.NaN },
      playback: { crossfadeLengthSec: Number.POSITIVE_INFINITY },
      equalizer: { bandsDb: [Number.NaN, 1, 2, 3, 4, 5, 6, 7, 8, 9] },
    });
    expect(prefs.appearance.backgroundSpeedPct).toBe(100);
    expect(prefs.appearance.backgroundBrightnessPct).toBe(100);
    expect(prefs.lyrics.textSizePct).toBe(100);
    expect(prefs.lyrics.translationSizePct).toBe(100);
    expect(prefs.miniPlayer.pillOpacityPct).toBe(100);
    expect(prefs.sound.balance).toBe(0);
    expect(prefs.playback.crossfadeLengthSec).toBe(4);
    expect(prefs.equalizer.bandsDb).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it("honors a caller-supplied base and never aliases raw or base arrays", () => {
    const base = sanitizeExtendedPreferences({
      themes: { activeThemeId: "nocturne", installedThemeIds: ["nocturne", "sleeve"] },
      appearance: { flatBackground: true },
      lyrics: { dontTranslateLanguages: ["Hindi"], translateInto: "Hindi" },
    });
    const patched = sanitizeExtendedPreferences(
      {
        themes: { activeThemeId: "missing" },
        appearance: { frostedGlass: false },
        lyrics: { dontTranslateLanguages: "not-an-array" },
      },
      base,
    );
    expect(patched.themes.activeThemeId).toBe("nocturne");
    expect(patched.themes.installedThemeIds).toEqual(["nocturne", "sleeve"]);
    expect(patched.appearance.flatBackground).toBe(true);
    expect(patched.appearance.frostedGlass).toBe(false);
    expect(patched.lyrics.dontTranslateLanguages).toEqual(["Hindi"]);
    expect(patched.lyrics.translateInto).toBe("Hindi");
    expect(patched.themes.installedThemeIds).not.toBe(base.themes.installedThemeIds);
    expect(patched.lyrics.dontTranslateLanguages).not.toBe(base.lyrics.dontTranslateLanguages);
    expect(patched.equalizer.bandsDb).not.toBe(base.equalizer.bandsDb);

    const rawBands = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    const rawLanguages = ["Marathi"];
    const cleaned = sanitizeExtendedPreferences({
      equalizer: { bandsDb: rawBands },
      lyrics: { dontTranslateLanguages: rawLanguages },
    });
    rawBands[0] = 12;
    rawLanguages.push("Hindi");
    expect(cleaned.equalizer.bandsDb[0]).toBe(0);
    expect(cleaned.lyrics.dontTranslateLanguages).toEqual(["Marathi"]);

    // A partial raw document never disturbs untouched sections.
    const partial = sanitizeExtendedPreferences({ appearance: { centeredSearchBar: true } });
    expect(partial.appearance.centeredSearchBar).toBe(true);
    expect(partial.themes).toEqual(DEFAULT_EXTENDED_PREFERENCES.themes);
    expect(partial.sound).toEqual(DEFAULT_EXTENDED_PREFERENCES.sound);
    expect(partial.musicVideos).toEqual(DEFAULT_EXTENDED_PREFERENCES.musicVideos);
  });

  it("ships safe migration defaults for Wave 4 prefs", () => {
    const defaults = sanitizeExtendedPreferences({});
    expect(defaults.playback.smartRadioExploration).toBe(0.35);
    expect(defaults.playback.osMediaSessionEnabled).toBe(true);
    expect(defaults.playback.sponsorBlockEnabled).toBe(false);
    expect(defaults.playback.rydEnabled).toBe(false);
    expect(defaults.lyrics.lyricsSecondaryMode).toBe("off");
    // Legacy stored docs that predate Wave 4 simply inherit the defaults.
    const legacy = sanitizeExtendedPreferences({
      playback: { autoplay: false },
      lyrics: { romanization: true },
    });
    expect(legacy.playback.autoplay).toBe(false);
    expect(legacy.lyrics.romanization).toBe(true);
    expect(legacy.playback.smartRadioExploration).toBe(0.35);
    expect(legacy.playback.osMediaSessionEnabled).toBe(true);
    expect(legacy.playback.sponsorBlockEnabled).toBe(false);
    expect(legacy.playback.rydEnabled).toBe(false);
    expect(legacy.lyrics.lyricsSecondaryMode).toBe("off");
  });

  it("adds crossfadeCurve, onboardingCompleted, and lyricsFallbackEnabled with safe defaults", () => {
    const defaults = sanitizeExtendedPreferences({});
    expect(defaults.playback.crossfadeCurve).toBe("equal_power");
    expect(defaults.playback.crossfadeStyle).toBe("equal_power");
    expect(defaults.appearance.onboardingCompleted).toBe(false);
    expect(defaults.lyrics.lyricsFallbackEnabled).toBe(true);

    const configured = sanitizeExtendedPreferences({
      appearance: { onboardingCompleted: true },
      lyrics: { lyricsFallbackEnabled: false },
      playback: { crossfadeCurve: "s_curve" },
    });
    expect(configured.appearance.onboardingCompleted).toBe(true);
    expect(configured.lyrics.lyricsFallbackEnabled).toBe(false);
    expect(configured.playback.crossfadeCurve).toBe("s_curve");
    // Legacy crossfadeStyle stays mirrored for older readers/engines.
    expect(configured.playback.crossfadeStyle).toBe("s_curve");

    const legacy = sanitizeExtendedPreferences({ playback: { crossfadeStyle: "linear" } });
    expect(legacy.playback.crossfadeCurve).toBe("linear");
    expect(legacy.playback.crossfadeStyle).toBe("linear");

    // crossfadeCurve is authoritative when both fields disagree.
    const authoritative = sanitizeExtendedPreferences({
      playback: { crossfadeCurve: "s_curve", crossfadeStyle: "linear" },
    });
    expect(authoritative.playback.crossfadeCurve).toBe("s_curve");
    expect(authoritative.playback.crossfadeStyle).toBe("s_curve");

    const invalid = sanitizeExtendedPreferences({
      appearance: { onboardingCompleted: "true" },
      lyrics: { lyricsFallbackEnabled: 0 },
      playback: { crossfadeCurve: "quadratic", crossfadeStyle: "bouncy" },
    });
    expect(invalid.appearance.onboardingCompleted).toBe(false);
    expect(invalid.lyrics.lyricsFallbackEnabled).toBe(true);
    expect(invalid.playback.crossfadeCurve).toBe("equal_power");
    expect(invalid.playback.crossfadeStyle).toBe("equal_power");

    const base = sanitizeExtendedPreferences({
      appearance: { onboardingCompleted: true },
      lyrics: { lyricsFallbackEnabled: false },
      playback: { crossfadeCurve: "linear" },
    });
    const inherited = sanitizeExtendedPreferences({}, base);
    expect(inherited.appearance.onboardingCompleted).toBe(true);
    expect(inherited.lyrics.lyricsFallbackEnabled).toBe(false);
    expect(inherited.playback.crossfadeCurve).toBe("linear");
    const legacyBase = sanitizeExtendedPreferences(
      { playback: { crossfadeStyle: "s_curve" } },
      { ...base, playback: { ...base.playback, crossfadeCurve: undefined as never } },
    );
    expect(legacyBase.playback.crossfadeCurve).toBe("s_curve");
  });

  it("round-trips Wave 6 curve, onboarding, and lyrics fallback prefs through the controller", async () => {
    const storage = createMemoryExtendedPrefsStorage();
    const controller = createExtendedPrefsController({ storage });
    await controller.hydrate();
    await controller.update("appearance", { onboardingCompleted: true });
    const updated = await controller.update("lyrics", { lyricsFallbackEnabled: false });
    const curve = await controller.update("playback", { crossfadeCurve: "s_curve" });
    expect(updated.appearance.onboardingCompleted).toBe(true);
    expect(updated.lyrics.lyricsFallbackEnabled).toBe(false);
    expect(curve.playback.crossfadeCurve).toBe("s_curve");
    expect(curve.playback.crossfadeStyle).toBe("s_curve");

    const reloaded = createExtendedPrefsController({ storage });
    await reloaded.hydrate();
    expect(reloaded.get().appearance.onboardingCompleted).toBe(true);
    expect(reloaded.get().lyrics.lyricsFallbackEnabled).toBe(false);
    expect(reloaded.get().playback.crossfadeCurve).toBe("s_curve");

    const reset = await reloaded.resetSection("lyrics");
    expect(reset.lyrics.lyricsFallbackEnabled).toBe(true);
    expect(reset.playback.crossfadeCurve).toBe("s_curve");
  });

  it("validates and clamps smartRadioExploration and lyricsSecondaryMode", () => {
    const valid = sanitizeExtendedPreferences({
      playback: {
        smartRadioExploration: 0.8,
        osMediaSessionEnabled: false,
        sponsorBlockEnabled: true,
        rydEnabled: true,
      },
      lyrics: { lyricsSecondaryMode: "transliterate" },
    });
    expect(valid.playback.smartRadioExploration).toBe(0.8);
    expect(valid.playback.osMediaSessionEnabled).toBe(false);
    expect(valid.playback.sponsorBlockEnabled).toBe(true);
    expect(valid.playback.rydEnabled).toBe(true);
    expect(valid.lyrics.lyricsSecondaryMode).toBe("transliterate");

    expect(
      sanitizeExtendedPreferences({ playback: { smartRadioExploration: 5 } }).playback
        .smartRadioExploration,
    ).toBe(1);
    expect(
      sanitizeExtendedPreferences({ playback: { smartRadioExploration: -2 } }).playback
        .smartRadioExploration,
    ).toBe(0);
    expect(
      sanitizeExtendedPreferences({ playback: { smartRadioExploration: 0 } }).playback
        .smartRadioExploration,
    ).toBe(0);
    expect(
      sanitizeExtendedPreferences({ playback: { smartRadioExploration: 1 } }).playback
        .smartRadioExploration,
    ).toBe(1);

    const invalid = sanitizeExtendedPreferences({
      playback: {
        smartRadioExploration: "loud",
        osMediaSessionEnabled: "yes",
        sponsorBlockEnabled: 1,
        rydEnabled: null,
      },
      lyrics: { lyricsSecondaryMode: "bogus" },
    });
    expect(invalid.playback.smartRadioExploration).toBe(0.35);
    expect(invalid.playback.osMediaSessionEnabled).toBe(true);
    expect(invalid.playback.sponsorBlockEnabled).toBe(false);
    expect(invalid.playback.rydEnabled).toBe(false);
    expect(invalid.lyrics.lyricsSecondaryMode).toBe("off");

    const nonFinite = sanitizeExtendedPreferences({
      playback: {
        smartRadioExploration: Number.NaN,
      },
    });
    expect(nonFinite.playback.smartRadioExploration).toBe(0.35);
    expect(
      sanitizeExtendedPreferences({
        playback: { smartRadioExploration: Number.POSITIVE_INFINITY },
      }).playback.smartRadioExploration,
    ).toBe(0.35);
    expect(
      sanitizeExtendedPreferences({ lyrics: { lyricsSecondaryMode: "translate" } }).lyrics
        .lyricsSecondaryMode,
    ).toBe("translate");
  });

  it("honors a supplied base for Wave 4 prefs and round-trips through the controller", async () => {
    const base = sanitizeExtendedPreferences({
      playback: { smartRadioExploration: 0.9, sponsorBlockEnabled: true },
      lyrics: { lyricsSecondaryMode: "translate" },
    });
    const patched = sanitizeExtendedPreferences(
      { playback: { smartRadioExploration: 0.2, rydEnabled: true } },
      base,
    );
    expect(patched.playback.smartRadioExploration).toBe(0.2);
    expect(patched.playback.sponsorBlockEnabled).toBe(true);
    expect(patched.playback.rydEnabled).toBe(true);
    expect(patched.lyrics.lyricsSecondaryMode).toBe("translate");

    const storage = createMemoryExtendedPrefsStorage();
    const controller = createExtendedPrefsController({ storage });
    await controller.update("playback", {
      smartRadioExploration: 2,
      osMediaSessionEnabled: false,
      sponsorBlockEnabled: true,
      rydEnabled: true,
    });
    const updated = await controller.update("lyrics", {
      lyricsSecondaryMode: "transliterate",
    });
    expect(updated.playback.smartRadioExploration).toBe(1);
    expect(updated.playback.osMediaSessionEnabled).toBe(false);
    expect(updated.playback.sponsorBlockEnabled).toBe(true);
    expect(updated.playback.rydEnabled).toBe(true);
    expect(updated.lyrics.lyricsSecondaryMode).toBe("transliterate");

    const reloaded = createExtendedPrefsController({ storage });
    await reloaded.hydrate();
    expect(reloaded.get().playback.smartRadioExploration).toBe(1);
    expect(reloaded.get().playback.sponsorBlockEnabled).toBe(true);
    expect(reloaded.get().playback.rydEnabled).toBe(true);
    expect(reloaded.get().lyrics.lyricsSecondaryMode).toBe("transliterate");

    const reset = await reloaded.resetSection("lyrics");
    expect(reset.lyrics.lyricsSecondaryMode).toBe("off");
  });
});

describe("extended preferences: equalizer constants & helpers", () => {
  it("exports complete 10-band metadata and every preset", () => {
    expect(EQ_BAND_LABELS).toHaveLength(10);
    expect(EQ_BAND_FREQUENCIES_HZ).toHaveLength(10);
    expect([...EQ_BAND_LABELS]).toEqual(["31", "62", "125", "250", "500", "1k", "2k", "4k", "8k", "16k"]);
    expect([...EQ_BAND_FREQUENCIES_HZ]).toEqual([31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]);
    expect(EQ_BAND_LABELS).toHaveLength(EQ_BAND_FREQUENCIES_HZ.length);
    expect(Object.keys(EQ_PRESETS).sort()).toEqual([...EXPECTED_PRESET_KEYS].sort());
    for (const key of EXPECTED_PRESET_KEYS) {
      const bands = EQ_PRESETS[key];
      expect(bands).toHaveLength(10);
      for (const db of bands) {
        expect(Number.isFinite(db)).toBe(true);
        expect(db).toBeGreaterThanOrEqual(-12);
        expect(db).toBeLessThanOrEqual(12);
      }
    }
    expect(EQ_PRESETS.flat).toEqual(ZERO_BANDS);
    expect(EQ_PRESETS.custom).toEqual(ZERO_BANDS);
    expect(EQ_PRESETS.bass_boost[0]).toBeGreaterThan(EQ_PRESETS.bass_boost[9]);
    expect(EQ_PRESETS.treble_boost[9]).toBeGreaterThan(EQ_PRESETS.treble_boost[0]);
  });

  it("computes a finite peak-derived preamp only when protected and enabled", () => {
    const boosted = [0, 6, 0, 0, 0, 0, 0, 0, 0, 0];
    expect(computeEqPreampDb(makeEq({ enabled: false, bandsDb: boosted }))).toBe(0);
    expect(computeEqPreampDb(makeEq({ enabled: true, preventClipping: false, bandsDb: boosted }))).toBe(0);
    expect(computeEqPreampDb(makeEq({ enabled: true, preventClipping: true, bandsDb: boosted }))).toBe(-6);
    expect(computeEqPreampDb(makeEq({ enabled: true, bandsDb: [0, 0, 0, 4, 0, 0, 0, 0, 0, 0] }))).toBe(-4);
    expect(computeEqPreampDb(makeEq({ enabled: true, bandsDb: [20, 0, 0, 0, 0, 0, 0, 0, 0, 0] }))).toBe(-12);

    const allCut = computeEqPreampDb(makeEq({ enabled: true, bandsDb: [-3, -2, -1, -12, 0, -1, -2, -3, -1, 0] }));
    expect(Object.is(allCut, 0)).toBe(true);
    const flat = computeEqPreampDb(makeEq({ enabled: true }));
    expect(Object.is(flat, 0)).toBe(true);

    expect(
      computeEqPreampDb(
        makeEq({ enabled: true, bandsDb: [Number.NaN, Number.POSITIVE_INFINITY, 4, 0, 0, 0, 0, 0, 0, 0] }),
      ),
    ).toBe(-4);
    expect(
      computeEqPreampDb(makeEq({ enabled: true, bandsDb: [Number.NaN, Number.POSITIVE_INFINITY, 0, 0, 0, 0, 0, 0, 0, 0] })),
    ).toBe(0);
  });

  it("applies named presets, keeps custom bands, and never mutates its input", () => {
    const source = makeEq({
      enabled: true,
      preset: "flat",
      bandsDb: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
      preventClipping: false,
    });
    const rock = applyEqPreset(source, "rock");
    expect(rock.preset).toBe("rock");
    expect(rock.bandsDb).toEqual([...EQ_PRESETS.rock]);
    expect(rock.bandsDb).not.toBe(EQ_PRESETS.rock);
    expect(rock.enabled).toBe(true);
    expect(rock.preventClipping).toBe(false);
    expect(source.preset).toBe("flat");
    expect(source.bandsDb).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1, 1]);

    const custom = applyEqPreset(rock, "custom");
    expect(custom.preset).toBe("custom");
    expect(custom.bandsDb).toEqual([...EQ_PRESETS.rock]);
    expect(custom.bandsDb).not.toBe(rock.bandsDb);

    const unknown = applyEqPreset(rock, "not_a_preset" as EqPresetId);
    expect(unknown.preset).toBe("rock");
    expect(unknown.bandsDb).toEqual([...EQ_PRESETS.rock]);

    const broken = applyEqPreset({ ...makeEq(), bandsDb: [1, 2] }, "flat");
    expect(broken.preset).toBe("flat");
    expect(broken.bandsDb).toEqual(ZERO_BANDS);
  });

  it("sets a single band, clamps/rounds dB, and marks the preset custom", () => {
    const source = makeEq({ preset: "rock", bandsDb: [...EQ_PRESETS.rock], enabled: true });
    const next = setEqBandDb(source, 3, 6.4);
    expect(next.preset).toBe("custom");
    expect(next.bandsDb[3]).toBe(6);
    expect(next.bandsDb[0]).toBe(EQ_PRESETS.rock[0]);
    expect(next.bandsDb).toHaveLength(10);
    expect(next.enabled).toBe(true);
    expect(source.preset).toBe("rock");
    expect(source.bandsDb[3]).toBe(EQ_PRESETS.rock[3]);

    expect(setEqBandDb(source, 3, 2.6).bandsDb[3]).toBe(3);
    expect(setEqBandDb(source, 0, 99).bandsDb[0]).toBe(12);
    expect(setEqBandDb(source, 0, -99).bandsDb[0]).toBe(-12);
    expect(Object.is(setEqBandDb(source, 4, -0).bandsDb[4], 0)).toBe(true);

    for (const badIndex of [-1, 10, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      const unchanged = setEqBandDb(source, badIndex, 5);
      expect(unchanged.bandsDb).toEqual([...EQ_PRESETS.rock]);
      expect(unchanged.preset).toBe("rock");
      expect(unchanged.bandsDb).not.toBe(source.bandsDb);
      expect(source.bandsDb).toEqual([...EQ_PRESETS.rock]);
    }
    const nanDb = setEqBandDb(source, 2, Number.NaN);
    expect(nanDb.bandsDb).toEqual([...EQ_PRESETS.rock]);
    expect(nanDb.preset).toBe("rock");
    const infDb = setEqBandDb(source, 2, Number.POSITIVE_INFINITY);
    expect(infDb.bandsDb).toEqual([...EQ_PRESETS.rock]);
    expect(infDb.preset).toBe("rock");
  });

  it("resets the EQ to flat while preserving enable/clipping preferences", () => {
    const eq = makeEq({
      enabled: true,
      preset: "electronic",
      bandsDb: [...EQ_PRESETS.electronic],
      preventClipping: false,
    });
    const reset = resetEqualizer(eq);
    expect(reset).toEqual({
      enabled: true,
      preset: "flat",
      bandsDb: ZERO_BANDS,
      preventClipping: false,
    });
    expect(reset.bandsDb).not.toBe(EQ_PRESETS.flat);
    (reset.bandsDb as number[])[0] = 5;
    expect(EQ_PRESETS.flat[0]).toBe(0);
    expect(resetEqualizer(makeEq())).toEqual(makeEq());
    expect(resetEqualizer(makeEq({ enabled: true }))).toEqual(makeEq({ enabled: true }));
  });

  it("keeps gapless and crossfade mutually exclusive", () => {
    expect(isGaplessEffective(makePlayback())).toBe(true);
    expect(isGaplessEffective(makePlayback({ crossfadeEnabled: true }))).toBe(false);
    expect(isGaplessEffective(makePlayback({ crossfadeEnabled: true, crossfadeLengthSec: 8 }))).toBe(false);
    expect(isGaplessEffective(makePlayback({ crossfadeEnabled: true, crossfadeLengthSec: 0 }))).toBe(true);
    expect(isGaplessEffective(makePlayback({ crossfadeEnabled: false, crossfadeLengthSec: 8 }))).toBe(true);
    expect(isGaplessEffective(makePlayback({ gaplessPlayback: false }))).toBe(false);
    expect(isGaplessEffective(makePlayback({ gaplessPlayback: false, crossfadeEnabled: false }))).toBe(false);
    expect(isGaplessEffective(makePlayback({ crossfadeEnabled: true, crossfadeLengthSec: Number.NaN }))).toBe(true);
  });
});

describe("extended preferences: controller", () => {
  it("starts from sanitized defaults and merges partial initial seeds", () => {
    const controller = createExtendedPrefsController();
    expect(controller.get()).toEqual(DEFAULT_EXTENDED_PREFERENCES);
    expect(controller.get()).not.toBe(DEFAULT_EXTENDED_PREFERENCES);

    const seeded = createExtendedPrefsController({
      initial: {
        themes: { activeThemeId: "paper" },
        appearance: { frostedGlass: false },
        equalizer: { bandsDb: [1, 2, 3, Number.NaN, 5, 6, 7, 8, 9, 10] },
      },
    });
    const prefs = seeded.get();
    expect(prefs.themes.activeThemeId).toBe("paper");
    expect(prefs.themes.installedThemeIds).toEqual(DEFAULT_EXTENDED_PREFERENCES.themes.installedThemeIds);
    expect(prefs.appearance.frostedGlass).toBe(false);
    expect(prefs.appearance.animatedBackground).toBe(true);
    expect(prefs.equalizer.bandsDb).toEqual([1, 2, 3, 0, 5, 6, 7, 8, 9, 10]);

    const invalidSeed = createExtendedPrefsController({
      initial: {
        themes: { activeThemeId: "bogus" as never },
        sound: { volumeStepPct: 3 as never, balance: 999 },
        musicVideos: { videoQuality: "8k" as never },
      },
    }).get();
    expect(invalidSeed.themes.activeThemeId).toBe("dynamic-bg");
    expect(invalidSeed.sound.volumeStepPct).toBe(5);
    expect(invalidSeed.sound.balance).toBe(100);
    expect(invalidSeed.musicVideos.videoQuality).toBe("1080p");
  });

  it("returns deep defensive copies from get() and never aliases defaults", () => {
    const controller = createExtendedPrefsController();
    const first = controller.get();
    first.themes.activeThemeId = "frotia";
    first.themes.installedThemeIds.push("blood");
    first.appearance.frostedGlass = false;
    first.lyrics.dontTranslateLanguages.push("Hindi");
    first.equalizer.preset = "rock";
    (first.equalizer.bandsDb as number[])[0] = 12;
    first.sound.balance = 50;

    const second = controller.get();
    expect(second).toEqual(DEFAULT_EXTENDED_PREFERENCES);
    expect(second).not.toBe(first);
    expect(second.themes).not.toBe(first.themes);
    expect(second.themes.installedThemeIds).not.toBe(first.themes.installedThemeIds);
    expect(second.equalizer.bandsDb).not.toBe(first.equalizer.bandsDb);
    expect(second).toEqual(cloneExtendedPreferences(DEFAULT_EXTENDED_PREFERENCES));
  });

  it("hydrates stored values over current state, sanitizing invalid fields", async () => {
    const storage = makeExtStorage({
      appearance: { centeredSearchBar: true, backgroundSpeedPct: 999 },
      themes: { activeThemeId: "not-real", accentColor: "atlantic" },
      equalizer: { bandsDb: [1, 2] },
      sound: { balance: Number.NaN },
    });
    const controller = createExtendedPrefsController({
      storage: storage.storage,
      initial: { sound: { balance: 30 } },
    });
    const hydrated = await controller.hydrate();
    expect(storage.calls.load).toBe(1);
    expect(hydrated.appearance.centeredSearchBar).toBe(true);
    expect(hydrated.appearance.backgroundSpeedPct).toBe(200);
    expect(hydrated.appearance.frostedGlass).toBe(true);
    expect(hydrated.themes.activeThemeId).toBe("dynamic-bg");
    expect(hydrated.themes.accentColor).toBe("atlantic");
    expect(hydrated.equalizer.bandsDb).toEqual(ZERO_BANDS);
    expect(hydrated.sound.balance).toBe(30);
    expect(controller.get()).toEqual(hydrated);
    expect(controller.get()).not.toBe(hydrated);

    const seededStorage = createMemoryExtendedPrefsStorage({ appearance: { flatBackground: true } });
    const seeded = createExtendedPrefsController({ storage: seededStorage });
    const seededHydrated = await seeded.hydrate();
    expect(seededHydrated.appearance.flatBackground).toBe(true);
    expect(seededHydrated.appearance.frostedGlass).toBe(true);
  });

  it("handles empty and failing storage on hydrate without throwing or clobbering state", async () => {
    const empty = makeExtStorage(null);
    const emptyController = createExtendedPrefsController({
      storage: empty.storage,
      initial: { appearance: { flatBackground: true } },
    });
    const emptyNotifications: ExtendedPreferences[] = [];
    emptyController.subscribe((prefs) => emptyNotifications.push(prefs));
    const emptyHydrated = await emptyController.hydrate();
    expect(emptyHydrated.appearance.flatBackground).toBe(true);
    expect(emptyNotifications).toHaveLength(0);

    const failing = makeExtStorage();
    failing.behavior.loadError = new Error("disk offline");
    const failingController = createExtendedPrefsController({
      storage: failing.storage,
      initial: { lyrics: { translation: true } },
    });
    const failingNotifications: ExtendedPreferences[] = [];
    failingController.subscribe((prefs) => failingNotifications.push(prefs));
    const result = await failingController.hydrate();
    expect(result.lyrics.translation).toBe(true);
    expect(result).toEqual(sanitizeExtendedPreferences({ lyrics: { translation: true } }));
    expect(failingNotifications).toHaveLength(0);

    const throwingLoad: ExtendedPrefsStorage = {
      load: () => {
        throw new Error("sync load boom");
      },
      save: () => {},
    };
    const syncFailing = createExtendedPrefsController({
      storage: throwingLoad,
      initial: { sound: { monoAudio: true } },
    });
    expect((await syncFailing.hydrate()).sound.monoAudio).toBe(true);
  });

  it("persists updates through an injected storage adapter and reloads them", async () => {
    const storage = createMemoryExtendedPrefsStorage();
    const first = createExtendedPrefsController({ storage });
    await first.update("appearance", { frostedGlass: false, backgroundSpeedPct: 150 });
    await first.update("themes", { activeThemeId: "sleeve" });
    first.dispose();

    const second = createExtendedPrefsController({ storage });
    const reloaded = await second.hydrate();
    expect(reloaded.appearance.frostedGlass).toBe(false);
    expect(reloaded.appearance.backgroundSpeedPct).toBe(150);
    expect(reloaded.themes.activeThemeId).toBe("sleeve");
    expect(reloaded.themes.installedThemeIds).toEqual(DEFAULT_EXTENDED_PREFERENCES.themes.installedThemeIds);
    expect(reloaded.sound).toEqual(DEFAULT_EXTENDED_PREFERENCES.sound);
  });

  it("updates one section at a time with sanitization and persisted snapshots", async () => {
    const { storage, calls } = makeExtStorage();
    const controller = createExtendedPrefsController({ storage });
    await controller.hydrate();

    const afterAppearance = await controller.update("appearance", {
      frostedGlass: false,
      backgroundSpeedPct: 999,
    });
    expect(afterAppearance.appearance.frostedGlass).toBe(false);
    expect(afterAppearance.appearance.backgroundSpeedPct).toBe(200);
    expect(afterAppearance.appearance.animatedBackground).toBe(true);
    expect(afterAppearance.themes).toEqual(DEFAULT_EXTENDED_PREFERENCES.themes);
    expect(calls.save).toHaveLength(1);
    expect(calls.save[0]).toEqual(afterAppearance);
    expect(calls.save[0]).not.toBe(afterAppearance);

    const afterEq = await controller.update("equalizer", {
      enabled: true,
      preset: "bass_boost",
      bandsDb: [...EQ_PRESETS.bass_boost],
    });
    expect(afterEq.equalizer.enabled).toBe(true);
    expect(afterEq.equalizer.bandsDb).toEqual([...EQ_PRESETS.bass_boost]);
    expect(afterEq.equalizer.preventClipping).toBe(true);
    expect(afterEq.appearance.frostedGlass).toBe(false);

    const afterInvalid = await controller.update("themes", {
      activeThemeId: "bogus" as never,
      accentColor: "chartreuse" as never,
      accentColoredControls: "yes" as never,
    });
    expect(afterInvalid.themes.activeThemeId).toBe("dynamic-bg");
    expect(afterInvalid.themes.accentColor).toBe("theme");
    expect(afterInvalid.themes.accentColoredControls).toBe(false);

    const afterClamp = await controller.update("sound", {
      balance: -250,
      volumeStepPct: 10,
      normalization: "loud",
    });
    expect(afterClamp.sound.balance).toBe(-100);
    expect(afterClamp.sound.volumeStepPct).toBe(10);
    expect(afterClamp.sound.normalization).toBe("loud");
    expect(afterClamp.sound.logarithmicVolume).toBe(true);

    const afterBands = await controller.update("equalizer", { bandsDb: [0, 1, 2, 3, 4, 5, 6, 7, 8] });
    expect(afterBands.equalizer.bandsDb).toEqual([...EQ_PRESETS.bass_boost]);

    const afterUndefinedField = await controller.update("appearance", {
      animatedBackground: undefined,
      centeredSearchBar: true,
    });
    expect(afterUndefinedField.appearance.animatedBackground).toBe(true);
    expect(afterUndefinedField.appearance.centeredSearchBar).toBe(true);

    expect(calls.save).toHaveLength(6);
    expect(calls.save[5]).toEqual(afterUndefinedField);
    expect(calls.save[0].appearance.frostedGlass).toBe(false);
    expect(calls.save[0].equalizer.enabled).toBe(false);
    expect(controller.get()).toEqual(afterUndefinedField);
  });

  it("serializes concurrent saves and keeps state authoritative when storage fails", async () => {
    const { storage, calls, behavior, metrics } = makeExtStorage();
    behavior.saveDelays = [25, 5, 5];
    const controller = createExtendedPrefsController({ storage });
    await controller.hydrate();

    const p1 = controller.update("appearance", { centeredSearchBar: true });
    const p2 = controller.update("appearance", { centeredSearchBar: false });
    const p3 = controller.update("appearance", { flatBackground: true });
    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
    expect(r1.appearance.centeredSearchBar).toBe(true);
    expect(r1.appearance.flatBackground).toBe(false);
    expect(r2.appearance.centeredSearchBar).toBe(false);
    expect(r2.appearance.flatBackground).toBe(false);
    expect(r3.appearance.centeredSearchBar).toBe(false);
    expect(r3.appearance.flatBackground).toBe(true);
    expect(metrics.maxActiveSaves).toBe(1);
    expect(calls.save).toHaveLength(3);
    expect(calls.save[0].appearance.centeredSearchBar).toBe(true);
    expect(calls.save[0].appearance.flatBackground).toBe(false);
    expect(calls.save[1].appearance.centeredSearchBar).toBe(false);
    expect(calls.save[1].appearance.flatBackground).toBe(false);
    expect(calls.save[2].appearance.flatBackground).toBe(true);
    expect(controller.get().appearance.flatBackground).toBe(true);

    behavior.saveError = new Error("write failed");
    const afterError = await controller.update("miniPlayer", { pillMode: true });
    expect(afterError.miniPlayer.pillMode).toBe(true);
    expect(controller.get().miniPlayer.pillMode).toBe(true);

    const throwingStorage: ExtendedPrefsStorage = {
      load: () => null,
      save: () => {
        throw new Error("sync boom");
      },
    };
    const resilient = createExtendedPrefsController({ storage: throwingStorage });
    const result = await resilient.update("playback", { smartShuffle: true });
    expect(result.playback.smartShuffle).toBe(true);
    expect(resilient.get().playback.smartShuffle).toBe(true);
  });

  it("replaces everything with setAll and resets single sections to defaults", async () => {
    const { storage, calls } = makeExtStorage();
    const controller = createExtendedPrefsController({ storage });
    await controller.hydrate();

    const replacement: ExtendedPreferences = sanitizeExtendedPreferences({
      themes: { activeThemeId: "nocturne", accentColor: "garnet", accentColoredControls: true },
      appearance: { flatBackground: true, frostedGlass: false, backgroundSpeedPct: 175 },
      lyrics: { translation: true, translateInto: "Hindi", dontTranslateLanguages: ["English"] },
      equalizer: { enabled: true, preset: "custom", bandsDb: [6, 4, 2, 0, 0, 0, 0, 0, 0, 0] },
      sound: { normalization: "loud", volumeStepPct: 1 },
      playback: { crossfadeEnabled: true, crossfadeLengthSec: 8 },
      miniPlayer: { pillMode: true, pillOpacityPct: 60 },
      musicVideos: { showMusicVideos: true, videoQuality: "720p" },
    });
    const applied = await controller.setAll(replacement);
    expect(applied).toEqual(replacement);
    expect(applied).not.toBe(replacement);
    expect(controller.get()).toEqual(replacement);
    expect(calls.save.at(-1)).toEqual(replacement);

    const invalidSetAll = await controller.setAll({
      ...replacement,
      sound: { ...replacement.sound, volumeStepPct: 3 as never, balance: 999 },
      themes: { ...replacement.themes, activeThemeId: "gone" as never },
    });
    expect(invalidSetAll.sound.volumeStepPct).toBe(5);
    expect(invalidSetAll.sound.balance).toBe(100);
    expect(invalidSetAll.sound.normalization).toBe("loud");
    expect(invalidSetAll.themes.activeThemeId).toBe("dynamic-bg");
    expect(invalidSetAll.themes.accentColor).toBe("garnet");
    expect(invalidSetAll.appearance).toEqual(replacement.appearance);

    await controller.setAll(replacement);
    const reset = await controller.resetSection("appearance");
    expect(reset.appearance).toEqual(DEFAULT_EXTENDED_PREFERENCES.appearance);
    expect(reset.appearance).not.toBe(DEFAULT_EXTENDED_PREFERENCES.appearance);
    expect(reset.themes).toEqual(replacement.themes);
    expect(reset.equalizer).toEqual(replacement.equalizer);
    expect(reset.sound).toEqual(replacement.sound);

    const eqReset = await controller.resetSection("equalizer");
    expect(eqReset.equalizer).toEqual(DEFAULT_EXTENDED_PREFERENCES.equalizer);
    expect(eqReset.equalizer.bandsDb).toEqual(ZERO_BANDS);
    expect(eqReset.themes.activeThemeId).toBe("nocturne");
    expect(eqReset.appearance).toEqual(DEFAULT_EXTENDED_PREFERENCES.appearance);
    expect(calls.save.at(-1)).toEqual(eqReset);
  });

  it("notifies subscribers, isolates listener failures, and honors unsubscribe", async () => {
    const { storage, calls } = makeExtStorage();
    const controller = createExtendedPrefsController({ storage });
    const seenA: ExtendedPreferences[] = [];
    const seenB: ExtendedPreferences[] = [];
    const offA = controller.subscribe((prefs) => seenA.push(prefs));
    controller.subscribe((prefs) => {
      (prefs.equalizer.bandsDb as number[])[0] = 12;
      prefs.lyrics.romanization = false;
      throw new Error("listener boom");
    });
    const offB = controller.subscribe((prefs) => seenB.push(prefs));

    const updated = await controller.update("lyrics", { romanization: true });
    expect(seenA).toHaveLength(1);
    expect(seenB).toHaveLength(1);
    expect(seenA[0].lyrics.romanization).toBe(true);
    expect(seenA[0]).not.toBe(updated);
    expect(seenA[0].equalizer.bandsDb[0]).toBe(0);
    expect(seenB[0].equalizer.bandsDb[0]).toBe(0);
    expect(seenB[0].lyrics.romanization).toBe(true);
    expect(controller.get().equalizer.bandsDb[0]).toBe(0);
    expect(updated.equalizer.bandsDb[0]).toBe(0);

    seenA[0].lyrics.romanization = false;
    expect(controller.get().lyrics.romanization).toBe(true);

    offA();
    offA();
    await controller.update("lyrics", { translation: true });
    expect(seenA).toHaveLength(1);
    expect(seenB).toHaveLength(2);
    expect(seenB[1].lyrics.translation).toBe(true);

    offB();
    await controller.resetSection("lyrics");
    expect(seenB).toHaveLength(2);
    expect(calls.save).toHaveLength(3);

    // Unknown sections and malformed patches are ignored without saving or notifying.
    const before = controller.get();
    expect(await controller.update("bogus" as never, { x: 1 } as never)).toEqual(before);
    expect(await controller.update("sound", null as never)).toEqual(before);
    expect(await controller.resetSection("bogus" as never)).toEqual(before);
    expect(calls.save).toHaveLength(3);
  });

  it("notifies subscribers when hydrate applies stored preferences", async () => {
    const { storage } = makeExtStorage({ appearance: { centeredSearchBar: true } });
    const controller = createExtendedPrefsController({ storage });
    const seen: ExtendedPreferences[] = [];
    controller.subscribe((prefs) => seen.push(prefs));
    await controller.hydrate();
    expect(seen).toHaveLength(1);
    expect(seen[0].appearance.centeredSearchBar).toBe(true);
  });

  it("stops notifying and persisting after dispose while get() stays readable", async () => {
    const { storage, calls } = makeExtStorage();
    const controller = createExtendedPrefsController({ storage });
    await controller.hydrate();
    let notifications = 0;
    controller.subscribe(() => {
      notifications += 1;
    });
    await controller.update("sound", { balance: 25 });
    expect(notifications).toBe(1);
    expect(calls.save).toHaveLength(1);

    controller.dispose();
    controller.dispose();
    const afterDispose = await controller.update("sound", { balance: -25 });
    expect(afterDispose.sound.balance).toBe(25);
    expect(controller.get().sound.balance).toBe(25);
    expect(notifications).toBe(1);
    expect(calls.save).toHaveLength(1);

    const setAllResult = await controller.setAll(DEFAULT_EXTENDED_PREFERENCES);
    expect(setAllResult.sound.balance).toBe(25);
    const resetResult = await controller.resetSection("sound");
    expect(resetResult.sound.balance).toBe(25);
    expect(await controller.hydrate()).toEqual(controller.get());
    expect(calls.load).toBe(1);

    let lateCalls = 0;
    const unsubscribe = controller.subscribe(() => {
      lateCalls += 1;
    });
    unsubscribe();
    expect(lateCalls).toBe(0);
    expect(controller.get().sound.balance).toBe(25);
  });
});

describe("session_prefs corrupt persisted JSON and out-of-range numeric prefs", () => {
  it("sanitizes real JSON-shaped corrupt payloads for legacy settings without trapping", async () => {
    const corruptPayloads: unknown[] = [
      "{not valid json",
      "null",
      JSON.parse("null"),
      JSON.parse('"settings"'),
      JSON.parse("42"),
      JSON.parse("[1,2,3]"),
      JSON.parse('{"theme":null,"reduceMotion":[],"boostEnabled":{},"volume":"loud"}'),
      JSON.parse('{"theme":"studio_dark","volume":null,"reduceMotion":0,"boostEnabled":1}'),
      JSON.parse('{"volume":{"value":50}}'),
      { ...DEFAULT_SESSION_SETTINGS, extra: "ignored" },
    ];

    for (const payload of corruptPayloads) {
      const { store, behavior } = makeStore();
      behavior.settings = payload;
      behavior.queue = "corrupt-queue-as-json" as unknown as StoredQueueSnapshot;
      const prefs = createSessionPrefs({ store });
      const hydrated = await prefs.hydrate();
      expect(hydrated.settings.theme).toBeDefined();
      expect(["system", "studio_dark", "paper_light"]).toContain(hydrated.settings.theme);
      expect(typeof hydrated.settings.reduceMotion).toBe("boolean");
      expect(typeof hydrated.settings.boostEnabled).toBe("boolean");
      expect(Number.isFinite(hydrated.settings.volume)).toBe(true);
      expect(hydrated.settings.volume).toBeGreaterThanOrEqual(0);
      expect(hydrated.settings.volume).toBeLessThanOrEqual(200);
      expect(prefs.getSettings()).toEqual(hydrated.settings);
    }

    const { store, behavior } = makeStore();
    behavior.settings = JSON.parse('{"theme":"paper_light","volume":"not-a-number"}');
    const prefs = createSessionPrefs({ store });
    const hydrated = await prefs.hydrate();
    expect(hydrated.settings.theme).toBe("paper_light");
    expect(hydrated.settings.volume).toBe(DEFAULT_SESSION_SETTINGS.volume);
  });

  it("hydrates corrupt persisted JSON in extended storage to safe defaults and preserves seeded state", async () => {
    const parsedCorrupt: unknown[] = [
      "{broken json",
      "null",
      JSON.parse("null"),
      JSON.parse('"prefs"'),
      JSON.parse("7"),
      JSON.parse("[1,2,3]"),
      JSON.parse('{"appearance":[],"themes":null,"equalizer":"flat","sound":42}'),
      JSON.parse('{"appearance":{"backgroundSpeedPct":1e400,"frostedGlass":1},"lyrics":{"textSizePct":1e400}}'),
      JSON.parse('{"__proto__":{"polluted":true,"themes":{"activeThemeId":"frotia"}}}'),
    ];

    for (const raw of parsedCorrupt) {
      const storage = createMemoryExtendedPrefsStorage(raw);
      const controller = createExtendedPrefsController({
        storage,
        initial: { appearance: { flatBackground: true } },
      });
      const hydrated = await controller.hydrate();
      expect(hydrated.appearance.flatBackground).toBe(true);
      expect(hydrated.appearance.frostedGlass).toBe(true);
      expect(hydrated.appearance.backgroundSpeedPct).toBe(100);
      expect(hydrated.lyrics.textSizePct).toBe(100);
      expect(hydrated.themes.activeThemeId).toBe("dynamic-bg");
      expect(hydrated.equalizer.bandsDb).toEqual(ZERO_BANDS);
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    }

    // Persisted JSON containing extreme-but-parseable numbers falls back to safe defaults.
    const extreme = sanitizeExtendedPreferences(
      JSON.parse('{"sound":{"balance":1e400},"playback":{"crossfadeLengthSec":1e400,"smartRadioExploration":-1e400},"appearance":{"backgroundIntensityPct":-1e400}}'),
    );
    expect(extreme.sound.balance).toBe(0);
    expect(extreme.playback.crossfadeLengthSec).toBe(4);
    expect(extreme.playback.smartRadioExploration).toBe(0.35);
    expect(extreme.appearance.backgroundIntensityPct).toBe(100);

    // A real JSON round-trip of valid persisted prefs hydrates cleanly.
    const persisted = JSON.parse(
      JSON.stringify(
        sanitizeExtendedPreferences({
          themes: { activeThemeId: "paper", installedThemeIds: ["paper", "sleeve"] },
          appearance: { frostedGlass: false },
          sound: { balance: -40, volumeStepPct: 2 },
        }),
      ),
    );
    const controller = createExtendedPrefsController({ storage: createMemoryExtendedPrefsStorage(persisted) });
    const hydrated = await controller.hydrate();
    expect(hydrated.themes.activeThemeId).toBe("paper");
    expect(hydrated.themes.installedThemeIds).toEqual(["paper", "sleeve"]);
    expect(hydrated.appearance.frostedGlass).toBe(false);
    expect(hydrated.sound.balance).toBe(-40);
    expect(hydrated.sound.volumeStepPct).toBe(2);
  });

  it("clamps out-of-range legacy volume including NaN, Infinity, fractions, and bounds", async () => {
    const cases: Array<[unknown, number]> = [
      [0, 0],
      [-0.4, 0],
      [-500, 0],
      [200, 200],
      [200.9, 200],
      [999, 200],
      [42.4, 42],
      [42.5, 43],
      [Number.NaN, 100],
      [Number.POSITIVE_INFINITY, 100],
      [Number.NEGATIVE_INFINITY, 100],
    ];
    for (const [input, expected] of cases) {
      expect(sanitizeSessionSettings({ volume: input }).volume).toBe(expected);
    }

    const { store } = makeStore();
    const prefs = createSessionPrefs({ store });
    await prefs.hydrate();
    await prefs.saveSettings({ volume: Number.NaN });
    expect(prefs.getSettings().volume).toBe(100);
    await prefs.saveSettings({ volume: Number.POSITIVE_INFINITY });
    expect(prefs.getSettings().volume).toBe(100);
    await prefs.saveSettings({ volume: 1e9 });
    expect(prefs.getSettings().volume).toBe(200);
    await prefs.saveSettings({ volume: -1e9 });
    expect(prefs.getSettings().volume).toBe(0);
  });

  it("clamps every out-of-range extended numeric preference at min and max boundaries", () => {
    const clamped = sanitizeExtendedPreferences({
      appearance: {
        backgroundIntensityPct: -999,
        backgroundSpeedPct: -999,
        backgroundBrightnessPct: -999,
      },
      lyrics: { textSizePct: -999, translationSizePct: -999 },
      equalizer: { bandsDb: [-999, 999, -12, 12, -12.5, 12.5, -20, 20, 0, 1] },
      sound: { balance: -999, volumeStepPct: 3, normalization: "loud" },
      playback: { smartRadioExploration: -999, crossfadeLengthSec: -999 },
      miniPlayer: { pillOpacityPct: -999 },
    });
    expect(clamped.appearance.backgroundIntensityPct).toBe(25);
    expect(clamped.appearance.backgroundSpeedPct).toBe(25);
    expect(clamped.appearance.backgroundBrightnessPct).toBe(25);
    expect(clamped.lyrics.textSizePct).toBe(70);
    expect(clamped.lyrics.translationSizePct).toBe(70);
    expect(clamped.equalizer.bandsDb).toEqual([-12, 12, -12, 12, -12, 12, -12, 12, 0, 1]);
    expect(clamped.sound.balance).toBe(-100);
    expect(clamped.sound.volumeStepPct).toBe(5);
    expect(clamped.playback.smartRadioExploration).toBe(0);
    expect(clamped.playback.crossfadeLengthSec).toBe(1);
    expect(clamped.miniPlayer.pillOpacityPct).toBe(10);

    const high = sanitizeExtendedPreferences({
      appearance: {
        backgroundIntensityPct: 999,
        backgroundSpeedPct: 999,
        backgroundBrightnessPct: 999,
      },
      lyrics: { textSizePct: 999, translationSizePct: 999 },
      equalizer: { bandsDb: [999, -999, 12, -12, 12.5, -12.5, 20, -20, 0, -1] },
      sound: { balance: 999, volumeStepPct: 7, normalization: "loud" },
      playback: { smartRadioExploration: 999, crossfadeLengthSec: 999 },
      miniPlayer: { pillOpacityPct: 999 },
    });
    expect(high.appearance.backgroundIntensityPct).toBe(150);
    expect(high.appearance.backgroundSpeedPct).toBe(200);
    expect(high.appearance.backgroundBrightnessPct).toBe(200);
    expect(high.lyrics.textSizePct).toBe(160);
    expect(high.lyrics.translationSizePct).toBe(140);
    expect(high.equalizer.bandsDb).toEqual([12, -12, 12, -12, 12, -12, 12, -12, 0, -1]);
    expect(high.sound.balance).toBe(100);
    expect(high.sound.volumeStepPct).toBe(5);
    expect(high.playback.smartRadioExploration).toBe(1);
    expect(high.playback.crossfadeLengthSec).toBe(12);
    expect(high.miniPlayer.pillOpacityPct).toBe(100);

    const exact = sanitizeExtendedPreferences({
      appearance: { backgroundIntensityPct: 150, backgroundSpeedPct: 200, backgroundBrightnessPct: 25 },
      lyrics: { textSizePct: 70, translationSizePct: 140 },
      sound: { balance: 100 },
      playback: { smartRadioExploration: 1, crossfadeLengthSec: 12 },
      miniPlayer: { pillOpacityPct: 10 },
    });
    expect(exact.appearance.backgroundIntensityPct).toBe(150);
    expect(exact.appearance.backgroundSpeedPct).toBe(200);
    expect(exact.appearance.backgroundBrightnessPct).toBe(25);
    expect(exact.lyrics.textSizePct).toBe(70);
    expect(exact.lyrics.translationSizePct).toBe(140);
    expect(exact.sound.balance).toBe(100);
    expect(exact.playback.smartRadioExploration).toBe(1);
    expect(exact.playback.crossfadeLengthSec).toBe(12);
    expect(exact.miniPlayer.pillOpacityPct).toBe(10);

    const nonFinite = sanitizeExtendedPreferences({
      appearance: {
        backgroundIntensityPct: Number.NaN,
        backgroundSpeedPct: Number.NEGATIVE_INFINITY,
        backgroundBrightnessPct: Number.POSITIVE_INFINITY,
      },
      lyrics: { textSizePct: Number.NEGATIVE_INFINITY, translationSizePct: Number.POSITIVE_INFINITY },
      sound: { balance: Number.NEGATIVE_INFINITY },
      playback: { smartRadioExploration: Number.NaN, crossfadeLengthSec: Number.NaN },
      miniPlayer: { pillOpacityPct: Number.NEGATIVE_INFINITY },
    });
    expect(nonFinite.appearance.backgroundIntensityPct).toBe(100);
    expect(nonFinite.appearance.backgroundSpeedPct).toBe(100);
    expect(nonFinite.appearance.backgroundBrightnessPct).toBe(100);
    expect(nonFinite.lyrics.textSizePct).toBe(100);
    expect(nonFinite.lyrics.translationSizePct).toBe(100);
    expect(nonFinite.sound.balance).toBe(0);
    expect(nonFinite.playback.smartRadioExploration).toBe(0.35);
    expect(nonFinite.playback.crossfadeLengthSec).toBe(4);
    expect(nonFinite.miniPlayer.pillOpacityPct).toBe(100);
  });

  it("clamps out-of-range values passed through the extended prefs controller and persists clamped snapshots", async () => {
    const storage = createMemoryExtendedPrefsStorage();
    const controller = createExtendedPrefsController({ storage });
    await controller.hydrate();

    const low = await controller.update("appearance", {
      backgroundIntensityPct: -50,
      backgroundSpeedPct: -50,
      backgroundBrightnessPct: -50,
    });
    expect(low.appearance.backgroundIntensityPct).toBe(25);
    expect(low.appearance.backgroundSpeedPct).toBe(25);
    expect(low.appearance.backgroundBrightnessPct).toBe(25);

    const high = await controller.update("lyrics", { textSizePct: 5000, translationSizePct: 5000 });
    expect(high.lyrics.textSizePct).toBe(160);
    expect(high.lyrics.translationSizePct).toBe(140);

    const audio = await controller.update("sound", { balance: 5000 });
    expect(audio.sound.balance).toBe(100);
    const audioLow = await controller.update("sound", { balance: -5000 });
    expect(audioLow.sound.balance).toBe(-100);

    const playback = await controller.update("playback", {
      smartRadioExploration: 4,
      crossfadeLengthSec: 500,
    });
    expect(playback.playback.smartRadioExploration).toBe(1);
    expect(playback.playback.crossfadeLengthSec).toBe(12);
    const playbackLow = await controller.update("playback", {
      smartRadioExploration: -4,
      crossfadeLengthSec: -500,
    });
    expect(playbackLow.playback.smartRadioExploration).toBe(0);
    expect(playbackLow.playback.crossfadeLengthSec).toBe(1);

    const mini = await controller.update("miniPlayer", { pillOpacityPct: 999 });
    expect(mini.miniPlayer.pillOpacityPct).toBe(100);
    const miniLow = await controller.update("miniPlayer", { pillOpacityPct: 1 });
    expect(miniLow.miniPlayer.pillOpacityPct).toBe(10);

    const eq = await controller.update("equalizer", {
      bandsDb: [-100, 100, -100, 100, -100, 100, -100, 100, -100, 100],
    });
    expect(eq.equalizer.bandsDb).toEqual([-12, 12, -12, 12, -12, 12, -12, 12, -12, 12]);

    // Reloading the persisted snapshots preserves the clamped values.
    const reloaded = createExtendedPrefsController({ storage });
    const hydrated = await reloaded.hydrate();
    expect(hydrated.appearance.backgroundIntensityPct).toBe(25);
    expect(hydrated.lyrics.textSizePct).toBe(160);
    expect(hydrated.sound.balance).toBe(-100);
    expect(hydrated.playback.crossfadeLengthSec).toBe(1);
    expect(hydrated.miniPlayer.pillOpacityPct).toBe(10);
    expect(hydrated.equalizer.bandsDb).toEqual([-12, 12, -12, 12, -12, 12, -12, 12, -12, 12]);
  });
});

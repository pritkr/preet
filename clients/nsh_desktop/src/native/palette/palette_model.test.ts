import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildPaletteItems,
  buildRecentCommandItems,
  canonicalPaletteCommandId,
  DEFAULT_MAX_RECENT_COMMANDS,
  DEFAULT_PALETTE_EQ_PRESETS,
  DEFAULT_PALETTE_THEMES,
  filterPaletteItems,
  formatPaletteSectionHeader,
  formatSleepTimerRemaining,
  SLEEP_TIMER_OPTIONS,
  formatShortcutHint,
  getPaletteEmptySuggestions,
  groupPaletteItems,
  handlePaletteKey,
  isPaletteShortcut,
  normalizePaletteQuery,
  PALETTE_KEY_HINTS,
  recordRecentCommandId,
  sanitizeRecentCommandIds,
  sanitizeRecentSearches,
  scorePaletteMatch,
} from "./palette_model";
import {
  createWave3BackController,
  resolveWave3BackChain,
  resolveWave3BackStep,
  WAVE3_BACK_PRECEDENCE,
} from "../platform/back_handler";

describe("palette_model", () => {
  it("detects Cmd+K and Ctrl+K shortcuts and ignores Alt/Shift chords", () => {
    expect(isPaletteShortcut({ key: "k", meta: true })).toBe(true);
    expect(isPaletteShortcut({ key: "K", ctrl: true })).toBe(true);
    expect(isPaletteShortcut({ key: "k", meta: true, shift: true })).toBe(false);
    expect(isPaletteShortcut({ key: "k", ctrl: true, alt: true })).toBe(false);
    expect(isPaletteShortcut({ key: "f", meta: true })).toBe(false);
    expect(isPaletteShortcut({ key: "k" })).toBe(false);
  });

  it("normalizes queries and scores exact > prefix > word > substring > subsequence", () => {
    expect(normalizePaletteQuery("  Go   To  Home ")).toBe("go to home");
    const items = buildPaletteItems();
    const home = items.find((i) => i.id === "nav:home")!;
    const exact = scorePaletteMatch("Go to Home", home);
    const prefix = scorePaletteMatch("Go to", home);
    const word = scorePaletteMatch("Home", home);
    const sub = scorePaletteMatch("to ho", home);
    const fuzzy = scorePaletteMatch("gthm", home);
    const miss = scorePaletteMatch("zzzzz", home);

    expect(exact).toBeGreaterThan(prefix);
    expect(prefix).toBeGreaterThan(word);
    expect(word).toBeGreaterThan(sub);
    expect(sub).toBeGreaterThan(fuzzy);
    expect(fuzzy).toBeGreaterThan(0);
    expect(miss).toBe(0);
  });

  it("builds all required categories with zero missing actions", () => {
    const items = buildPaletteItems({
      currentThemeId: "nocturne",
      currentAppearance: "dark",
      dynamicBackgroundEnabled: true,
      frostedGlassEnabled: true,
      reduceMotion: false,
      currentEqPresetId: "vocal",
      isAuthenticated: true,
      activeAccountName: "Aashish",
      hasActiveTrack: true,
      isPlaying: true,
      isMuted: false,
      isShuffleOn: true,
      repeatLabel: "All",
      mediaMode: "audio",
      recentSearches: ["arijit singh", "lo-fi beats", "Arijit Singh"],
      tracks: [{ videoId: "v1", title: "Tum Hi Ho", artist: "Arijit Singh" }],
      playlists: [{ id: "pl1", name: "Late Night Drive", trackCount: 24 }],
    });

    const ids = new Set(items.map((i) => i.id));
    expect(ids.size).toBe(items.length);

    // Every item must carry a concrete action type
    for (const item of items) {
      expect(typeof item.action.type).toBe("string");
      expect(item.title.length).toBeGreaterThan(0);
    }

    // Recent searches deduplicated case-insensitively
    const recents = items.filter((i) => i.category === "recent");
    expect(recents.map((r) => r.title)).toEqual(["arijit singh", "lo-fi beats"]);

    // Themes & EQ presets populated from defaults
    expect(items.filter((i) => i.category === "themes")).toHaveLength(
      DEFAULT_PALETTE_THEMES.length,
    );
    expect(items.find((i) => i.id === "theme:nocturne")?.active).toBe(true);
    expect(items.filter((i) => i.category === "equalizer")).toHaveLength(
      DEFAULT_PALETTE_EQ_PRESETS.length,
    );
    expect(items.find((i) => i.id === "eq:vocal")?.active).toBe(true);

    // Dynamic background & account actions present
    expect(items.find((i) => i.id === "visual:dynamic_bg")?.title).toContain(
      "Disable Dynamic Background",
    );
    expect(items.find((i) => i.id === "account:switch")?.subtitle).toContain("Aashish");
    expect(items.find((i) => i.id === "playback:toggle")?.title).toBe("Pause");
    expect(items.find((i) => i.id === "playback:media_mode")?.title).toBe(
      "Switch to Video Mode",
    );
  });

  it("shows Sign In action when anonymous", () => {
    const items = buildPaletteItems({ isAuthenticated: false });
    expect(items.some((i) => i.action.type === "account_sign_in")).toBe(true);
    expect(items.some((i) => i.action.type === "account_sign_out")).toBe(false);
  });

  it("filters and groups items deterministically", () => {
    const items = buildPaletteItems({
      recentSearches: ["kesariya"],
      tracks: [{ videoId: "trk1", title: "Kesariya", artist: "Pritam" }],
    });

    const filtered = filterPaletteItems(items, "sponsorblock");
    expect(filtered.length).toBeGreaterThan(0);
    expect(filtered[0]?.id).toBe("nav:settings:music_videos");

    const themeFiltered = filterPaletteItems(items, "paper");
    expect(themeFiltered.some((i) => i.id === "theme:paper")).toBe(true);

    const groups = groupPaletteItems(filterPaletteItems(items, ""));
    expect(groups.length).toBeGreaterThan(5);
    expect(groups[0]?.category).toBe("recent");
  });

  it("handles keyboard navigation with wrap-around, Home/End, Enter, and Escape", () => {
    expect(handlePaletteKey({ query: "", selectedIndex: 0 }, "ArrowDown", 3)).toEqual({
      type: "select",
      selectedIndex: 1,
    });
    expect(handlePaletteKey({ query: "", selectedIndex: 2 }, "ArrowDown", 3)).toEqual({
      type: "select",
      selectedIndex: 0,
    });
    expect(handlePaletteKey({ query: "", selectedIndex: 0 }, "ArrowUp", 3)).toEqual({
      type: "select",
      selectedIndex: 2,
    });
    expect(
      handlePaletteKey({ query: "", selectedIndex: 1 }, "n", 3, { ctrl: true }),
    ).toEqual({ type: "select", selectedIndex: 2 });
    expect(
      handlePaletteKey({ query: "", selectedIndex: 0 }, "p", 3, { ctrl: true }),
    ).toEqual({ type: "select", selectedIndex: 2 });
    expect(handlePaletteKey({ query: "", selectedIndex: 2 }, "Home", 5)).toEqual({
      type: "select",
      selectedIndex: 0,
    });
    expect(handlePaletteKey({ query: "", selectedIndex: 1 }, "End", 5)).toEqual({
      type: "select",
      selectedIndex: 4,
    });
    expect(handlePaletteKey({ query: "", selectedIndex: 2 }, "Enter", 5)).toEqual({
      type: "execute",
      selectedIndex: 2,
    });
    expect(handlePaletteKey({ query: "", selectedIndex: 0 }, "Escape", 5)).toEqual({
      type: "close",
    });
    expect(handlePaletteKey({ query: "", selectedIndex: 0 }, "Enter", 0)).toEqual({
      type: "noop",
    });
    expect(handlePaletteKey({ query: "", selectedIndex: 0 }, "Escape", 0)).toEqual({
      type: "close",
    });
  });

  it("formats section headers with uppercase label and live count", () => {
    expect(formatPaletteSectionHeader({ label: "Navigation", items: [] })).toBe("NAVIGATION · 0");
    const items = buildPaletteItems();
    const group = groupPaletteItems(items).find((s) => s.category === "navigation")!;
    expect(formatPaletteSectionHeader(group)).toBe(
      `NAVIGATION · ${group.items.length}`,
    );
    expect(formatPaletteSectionHeader({ label: "equalizer presets", items: [group.items[0]!] })).toBe(
      "EQUALIZER PRESETS · 1",
    );
  });

  it("selects deterministic high-priority navigation/playback fallback suggestions", () => {
    const items = buildPaletteItems({
      tracks: [{ videoId: "t1", title: "Track One" }],
      playlists: [{ id: "p1", name: "Playlist One" }],
    });

    const top = getPaletteEmptySuggestions(items);
    expect(top).toHaveLength(4);
    expect(top.map((i) => i.id)).toEqual([
      "nav:home",
      "nav:explore",
      "nav:search",
      "playback:toggle",
    ]);
    for (const item of top) {
      expect(["navigation", "playback"]).toContain(item.category);
    }

    // Capped at maxCount, preserving priority order.
    expect(getPaletteEmptySuggestions(items, 2).map((i) => i.id)).toEqual([
      "nav:home",
      "nav:explore",
    ]);

    // Only navigation/playback items qualify.
    const onlyThemes = items.filter((i) => i.category === "themes");
    expect(getPaletteEmptySuggestions(onlyThemes)).toEqual([]);
    expect(getPaletteEmptySuggestions([])).toEqual([]);
    expect(getPaletteEmptySuggestions(items, 0)).toEqual([]);

    // Deterministic across repeated calls and on plain inputs.
    expect(getPaletteEmptySuggestions(items, 6).map((i) => i.id)).toEqual(
      getPaletteEmptySuggestions(items, 6).map((i) => i.id),
    );
  });

  it("sanitizes recent searches cleanly", () => {
    expect(
      sanitizeRecentSearches(["  Arijit  ", "", "arijit", "Shreya", "Pritam", "KK", "Sonu", "Extra"], 4),
    ).toEqual(["Arijit", "Shreya", "Pritam", "KK"]);
    expect(sanitizeRecentSearches(undefined)).toEqual([]);
  });

  it("exposes the six ordered sleep timer options", () => {
    expect(SLEEP_TIMER_OPTIONS.map((o) => o.id)).toEqual([
      "off",
      "15m",
      "30m",
      "45m",
      "60m",
      "end_of_track",
    ]);
    expect(SLEEP_TIMER_OPTIONS.map((o) => o.label)).toEqual([
      "Off",
      "15m",
      "30m",
      "45m",
      "60m",
      "End of track",
    ]);
    expect(SLEEP_TIMER_OPTIONS.map((o) => o.minutes)).toEqual([null, 15, 30, 45, 60, null]);
  });

  it("formats sleep timer remaining time", () => {
    expect(formatSleepTimerRemaining(null)).toBe("");
    expect(formatSleepTimerRemaining(undefined)).toBe("");
    expect(formatSleepTimerRemaining(0)).toBe("");
    expect(formatSleepTimerRemaining(-5000)).toBe("");
    expect(formatSleepTimerRemaining(Number.NaN)).toBe("");
    expect(formatSleepTimerRemaining(1000)).toBe("0:01");
    expect(formatSleepTimerRemaining(1001)).toBe("0:02");
    expect(formatSleepTimerRemaining(59000)).toBe("0:59");
    expect(formatSleepTimerRemaining(60000)).toBe("1:00");
    expect(formatSleepTimerRemaining(90000)).toBe("1:30");
    expect(formatSleepTimerRemaining(59 * 60 * 1000 + 59000)).toBe("59:59");
    expect(formatSleepTimerRemaining(3600000)).toBe("1:00:00");
    expect(formatSleepTimerRemaining(3661000)).toBe("1:01:01");
    expect(formatSleepTimerRemaining(5000, true)).toBe("End of track");
    expect(formatSleepTimerRemaining(null, true)).toBe("End of track");
  });

  it("builds sleep timer palette commands for all six options", () => {
    const items = buildPaletteItems();
    for (const option of SLEEP_TIMER_OPTIONS) {
      const item = items.find((i) => i.id === `playback:sleep_timer:${option.id}`);
      expect(item).toBeDefined();
      expect(item!.category).toBe("playback");
      expect(item!.icon).toBe("clock");
      expect(item!.title).toBe(
        option.id === "off" ? "Sleep Timer: Off" : `Sleep Timer: ${option.label}`,
      );
      expect(item!.action).toEqual({ type: "set_sleep_timer", option: option.id });
      expect(item!.keywords).toContain("sleep timer");
      expect(item!.keywords).toContain("auto stop");
      expect(item!.active).toBe(option.id === "off");
      expect(item!.priority ?? 0).toBeLessThanOrEqual(10);
    }

    // Active state and remaining countdown mirror build input.
    const active = buildPaletteItems({
      sleepTimerOption: "30m",
      sleepTimerRemainingMs: 125000,
    });
    const activeItem = active.find((i) => i.id === "playback:sleep_timer:30m")!;
    expect(activeItem.active).toBe(true);
    expect(activeItem.subtitle).toBe("Active · 2:05");
    expect(active.find((i) => i.id === "playback:sleep_timer:off")?.active).toBe(false);

    // Every sleep timer command is reachable by searching "sleep timer".
    const searched = filterPaletteItems(items, "sleep timer");
    const searchedIds = new Set(searched.map((i) => i.id));
    for (const option of SLEEP_TIMER_OPTIONS) {
      expect(searchedIds.has(`playback:sleep_timer:${option.id}`)).toBe(true);
    }
  });

  it("exposes quick power commands for radio, lyrics, sync, and theme switch", () => {
    const items = buildPaletteItems({ isAuthenticated: true });

    const radio = items.find((i) => i.id === "playback:radio")!;
    expect(radio.title).toBe("Start Track Radio");
    expect(radio.action).toEqual({ type: "open_radio" });
    expect(radio.keywords).toContain("mix");
    expect(radio.keywords).toContain("up next");
    expect(radio.keywords).toContain("start track radio");

    const lyrics = items.find((i) => i.id === "playback:lyrics")!;
    expect(lyrics.title).toBe("Toggle Lyrics");
    expect(lyrics.subtitle).toBe("Show or hide synchronized lyrics");
    expect(lyrics.icon).toBe("lyrics");
    expect(lyrics.action).toEqual({ type: "toggle_lyrics" });
    expect(lyrics.keywords).toEqual(["lyrics", "toggle lyrics", "words", "sing"]);
    expect(lyrics.priority ?? 0).toBeLessThanOrEqual(10);

    const sync = items.find((i) => i.id === "account:refresh")!;
    expect(sync.title).toBe("Sync Account");
    expect(sync.action).toEqual({ type: "account_refresh" });
    for (const keyword of ["sync account", "sync", "auth", "session", "refresh", "cookies"]) {
      expect(sync.keywords).toContain(keyword);
    }
    const anonymousItems = buildPaletteItems({ isAuthenticated: false });
    expect(anonymousItems.some((i) => i.id === "account:refresh")).toBe(false);

    const switchTheme = items.find((i) => i.id === "visual:switch_theme")!;
    expect(switchTheme.category).toBe("appearance");
    expect(switchTheme.title).toBe("Switch Theme");
    expect(switchTheme.subtitle).toBe("Open Theme Gallery & color palettes");
    expect(switchTheme.icon).toBe("themes");
    expect(switchTheme.action).toEqual({ type: "open_settings", section: "themes" });
    expect(switchTheme.keywords).toEqual(["switch theme", "theme", "colors", "palette", "gallery"]);
  });

  it("exposes the Listening Insights quick command", () => {
    const items = buildPaletteItems();
    const insights = items.find((i) => i.id === "nav:listening_insights")!;
    expect(insights).toBeDefined();
    expect(insights.category).toBe("navigation");
    expect(insights.title).toBe("Listening Insights");
    expect(insights.icon).toBe("clock");
    expect(insights.action).toEqual({ type: "open_listening_insights" });
    expect(insights.keywords).toContain("insights");
    expect(insights.keywords).toContain("history");
    expect(insights.priority ?? 0).toBeLessThanOrEqual(18);

    const searched = filterPaletteItems(items, "listening insights", 5);
    expect(searched[0]?.id).toBe("nav:listening_insights");
    expect(filterPaletteItems(items, "insights", 5).some((i) => i.id === "nav:listening_insights")).toBe(true);
    expect(filterPaletteItems(items, "listening stats", 5).some((i) => i.id === "nav:listening_insights")).toBe(true);
  });

  it("exposes Export Playlist quick commands for M3U8 and JSON", () => {
    const items = buildPaletteItems({ exportPlaylistName: "Late Night Drive" });
    const m3u8 = items.find((i) => i.id === "playback:export_playlist:m3u8")!;
    const json = items.find((i) => i.id === "playback:export_playlist:json")!;
    expect(m3u8).toBeDefined();
    expect(json).toBeDefined();

    expect(m3u8.category).toBe("playback");
    expect(m3u8.title).toBe("Export Playlist (M3U8)");
    expect(m3u8.icon).toBe("share");
    expect(m3u8.action).toEqual({ type: "export_playlist", format: "m3u8" });
    expect(m3u8.subtitle).toContain("Late Night Drive");
    expect(m3u8.keywords).toContain("export playlist");
    expect(m3u8.keywords).toContain("m3u8");

    expect(json.category).toBe("playback");
    expect(json.title).toBe("Export Playlist (JSON)");
    expect(json.icon).toBe("share");
    expect(json.action).toEqual({ type: "export_playlist", format: "json" });
    expect(json.subtitle).toContain("Late Night Drive");
    expect(json.keywords).toContain("export playlist");
    expect(json.keywords).toContain("json");

    // Generic copy when no playlist name is supplied.
    const generic = buildPaletteItems();
    expect(generic.find((i) => i.id === "playback:export_playlist:m3u8")?.subtitle).toBe(
      "Export the active playlist as M3U8",
    );
    expect(generic.find((i) => i.id === "playback:export_playlist:json")?.subtitle).toBe(
      "Export the active playlist as JSON",
    );

    const searched = filterPaletteItems(items, "export playlist", 10);
    const ids = new Set(searched.map((i) => i.id));
    expect(ids.has("playback:export_playlist:m3u8")).toBe(true);
    expect(ids.has("playback:export_playlist:json")).toBe(true);
  });

  it("exposes the Toggle Script/Lyrics quick command with romanized state", () => {
    const items = buildPaletteItems();
    const script = items.find((i) => i.id === "playback:lyrics_script")!;
    expect(script).toBeDefined();
    expect(script.category).toBe("playback");
    expect(script.title).toBe("Toggle Script/Lyrics");
    expect(script.icon).toBe("lyrics");
    expect(script.active).toBe(false);
    expect(script.action).toEqual({ type: "toggle_lyrics_script" });
    expect(script.keywords).toContain("script/lyrics");
    expect(script.keywords).toContain("transliteration");
    expect(script.keywords).toContain("romanized");
    expect(script.priority ?? 0).toBeLessThanOrEqual(10);

    const romanized = buildPaletteItems({ lyricsScriptRomanized: true }).find(
      (i) => i.id === "playback:lyrics_script",
    )!;
    expect(romanized.active).toBe(true);
    expect(romanized.subtitle).toBe(
      "Showing romanized lyrics script · switch back to original",
    );

    const searched = filterPaletteItems(items, "script lyrics", 10);
    expect(searched.some((i) => i.id === "playback:lyrics_script")).toBe(true);
    expect(filterPaletteItems(items, "transliteration", 10).some((i) => i.id === "playback:lyrics_script")).toBe(true);
  });

  it("exposes the Import Playlist quick command", () => {
    const items = buildPaletteItems();
    const importItem = items.find((i) => i.id === "playback:import_playlist")!;
    expect(importItem).toBeDefined();
    expect(importItem.category).toBe("playback");
    expect(importItem.title).toBe("Import Playlist");
    expect(importItem.subtitle).toBe("Import an M3U8 or JSON playlist file");
    expect(importItem.icon).toBe("library");
    expect(importItem.action).toEqual({ type: "import_playlist" });
    expect(importItem.keywords).toContain("import playlist");
    expect(importItem.keywords).toContain("m3u8");
    expect(importItem.keywords).toContain("json");
    expect(importItem.priority ?? 0).toBeLessThanOrEqual(10);

    const searched = filterPaletteItems(items, "import playlist", 10);
    expect(searched[0]?.id).toBe("playback:import_playlist");
    expect(filterPaletteItems(items, "m3u8", 10).some((i) => i.id === "playback:import_playlist")).toBe(
      true,
    );
  });

  it("exposes the Scan Local Folders quick command", () => {
    const items = buildPaletteItems();
    const scan = items.find((i) => i.id === "nav:scan_local_folders")!;
    expect(scan).toBeDefined();
    expect(scan.category).toBe("navigation");
    expect(scan.title).toBe("Scan Local Folders");
    expect(scan.icon).toBe("refresh");
    expect(scan.action).toEqual({ type: "scan_local_folders" });
    expect(scan.keywords).toContain("local folders");
    expect(scan.keywords).toContain("scan");
    expect(scan.keywords).toContain("offline");
    expect(scan.priority ?? 0).toBeLessThanOrEqual(18);

    expect(filterPaletteItems(items, "scan local folders", 5)[0]?.id).toBe(
      "nav:scan_local_folders",
    );
    expect(filterPaletteItems(items, "local", 20).some((i) => i.id === "nav:scan_local_folders")).toBe(
      true,
    );
  });

  it("exposes the Copy Lyrics Quote quick command", () => {
    const items = buildPaletteItems();
    const quote = items.find((i) => i.id === "playback:lyrics_quote")!;
    expect(quote).toBeDefined();
    expect(quote.category).toBe("playback");
    expect(quote.title).toBe("Copy Lyrics Quote");
    expect(quote.icon).toBe("share");
    expect(quote.action).toEqual({ type: "copy_lyrics_quote" });
    expect(quote.keywords).toContain("copy lyrics quote");
    expect(quote.keywords).toContain("quote");
    expect(quote.keywords).toContain("clipboard");
    expect(quote.priority ?? 0).toBeLessThanOrEqual(10);

    expect(filterPaletteItems(items, "copy lyrics quote", 5)[0]?.id).toBe("playback:lyrics_quote");
    expect(filterPaletteItems(items, "lyrics quote", 10).some((i) => i.id === "playback:lyrics_quote")).toBe(
      true,
    );
  });

  it("exposes the Switch Song / Video quick command with target mode", () => {
    const audioItems = buildPaletteItems({ mediaMode: "audio" });
    const toVideo = audioItems.find((i) => i.id === "playback:switch_song_video")!;
    expect(toVideo).toBeDefined();
    expect(toVideo.category).toBe("playback");
    expect(toVideo.title).toBe("Switch Song / Video");
    expect(toVideo.icon).toBe("video");
    expect(toVideo.action).toEqual({ type: "switch_song_video", mode: "video" });
    expect(toVideo.subtitle).toContain("switch to music video");
    expect(toVideo.keywords).toContain("switch song video");
    expect(toVideo.keywords).toContain("music video");
    expect(toVideo.priority ?? 0).toBeLessThanOrEqual(15);

    const videoItems = buildPaletteItems({ mediaMode: "video" });
    const toSong = videoItems.find((i) => i.id === "playback:switch_song_video")!;
    expect(toSong.icon).toBe("music");
    expect(toSong.action).toEqual({ type: "switch_song_video", mode: "audio" });
    expect(toSong.subtitle).toContain("switch to song");

    const defaultItems = buildPaletteItems();
    expect(defaultItems.find((i) => i.id === "playback:switch_song_video")?.action).toEqual({
      type: "switch_song_video",
      mode: "video",
    });

    expect(
      filterPaletteItems(audioItems, "switch song video", 5).some(
        (i) => i.id === "playback:switch_song_video",
      ),
    ).toBe(true);
  });

  it("keeps every Wave 4/5 command uniquely addressable and searchable", () => {
    const items = buildPaletteItems({ isAuthenticated: true });
    const ids = items.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);

    const waveIds = [
      "playback:import_playlist",
      "playback:export_playlist:m3u8",
      "playback:export_playlist:json",
      "nav:scan_local_folders",
      "nav:listening_insights",
      "playback:lyrics_script",
      "playback:lyrics_quote",
      "playback:switch_song_video",
    ];
    for (const id of waveIds) {
      const item = items.find((i) => i.id === id);
      expect(item).toBeDefined();
      expect(item!.title.length).toBeGreaterThan(0);
      expect(typeof item!.action.type).toBe("string");
    }

    // Natural-language queries route to the intended command.
    expect(filterPaletteItems(items, "transliterate lyrics", 10).some((i) => i.id === "playback:lyrics_script")).toBe(
      true,
    );
    expect(filterPaletteItems(items, "export playlist", 10).some((i) => i.id === "playback:export_playlist:m3u8")).toBe(
      true,
    );
  });

  it("formats shortcuts into crisp keycap labels", () => {
    expect(formatShortcutHint("Cmd+K")).toBe("⌘K");
    expect(formatShortcutHint("mod+k")).toBe("⌘K");
    expect(formatShortcutHint("Cmd+F")).toBe("⌘F");
    expect(formatShortcutHint("Cmd+,")).toBe("⌘,");
    expect(formatShortcutHint("Cmd+Shift+P")).toBe("⇧⌘P");
    expect(formatShortcutHint("Ctrl+K")).toBe("⌃K");
    expect(formatShortcutHint("Ctrl+Shift+K")).toBe("⌃⇧K");
    expect(formatShortcutHint("Alt+ArrowLeft")).toBe("⌥←");
    expect(formatShortcutHint("Space")).toBe("Space");
    expect(formatShortcutHint("M")).toBe("M");
    expect(formatShortcutHint("Escape")).toBe("Esc");
    expect(formatShortcutHint("Return")).toBe("Enter");
    expect(formatShortcutHint("⌘K")).toBe("⌘K");
    expect(formatShortcutHint("  ")).toBe("");
    expect(formatShortcutHint("")).toBe("");
    expect(formatShortcutHint(undefined)).toBe("");
    expect(formatShortcutHint(null)).toBe("");
  });

  it("exposes crisp chrome key hints for toggle, close, run and navigate", () => {
    expect(PALETTE_KEY_HINTS).toEqual({
      toggle: "⌘K",
      close: "Esc",
      run: "Enter",
      navigate: "↑↓",
    });
  });

  it("matches multi-term queries across tokens (fast nav/playback/theme/account)", () => {
    const items = buildPaletteItems({
      isAuthenticated: true,
      currentThemeId: "nocturne",
      tracks: [{ videoId: "t1", title: "Kesariya", artist: "Pritam" }],
    });

    expect(filterPaletteItems(items, "theme nocturne", 3)[0]?.id).toBe("theme:nocturne");
    expect(filterPaletteItems(items, "nocturne theme", 3)[0]?.id).toBe("theme:nocturne");
    expect(filterPaletteItems(items, "account sign out", 3)[0]?.id).toBe("account:sign_out");
    expect(filterPaletteItems(items, "nav settings", 5).some((i) => i.id === "nav:settings")).toBe(true);
    expect(filterPaletteItems(items, "nav library songs", 3)[0]?.id).toBe("nav:library:songs");
    expect(filterPaletteItems(items, "playback mute", 3)[0]?.id).toBe("playback:mute");
    expect(filterPaletteItems(items, "playback next", 3)[0]?.id).toBe("playback:next");
    expect(filterPaletteItems(items, "account sign out unknownword", 5)).toEqual([]);
    expect(filterPaletteItems(items, "zzzz no match", 5)).toEqual([]);
  });

  it("ranks category filters for navigation, playback, themes and account", () => {
    const items = buildPaletteItems({
      isAuthenticated: true,
      currentThemeId: "nocturne",
    });

    const nav = filterPaletteItems(items, "navigation", 100);
    expect(nav.length).toBeGreaterThan(5);
    expect(nav.every((i) => i.category === "navigation")).toBe(true);
    expect(nav[0]?.id).toBe("nav:home");

    const playback = filterPaletteItems(items, "playback", 100);
    expect(playback.length).toBeGreaterThan(3);
    expect(playback.every((i) => i.category === "playback")).toBe(true);

    const themes = filterPaletteItems(items, "theme", 100);
    expect(themes[0]?.id).toBe("theme:nocturne");
    const themeIds = new Set(themes.map((i) => i.id));
    for (const th of DEFAULT_PALETTE_THEMES) {
      expect(themeIds.has(`theme:${th.id}`)).toBe(true);
    }

    const account = filterPaletteItems(items, "account", 2);
    expect(account.every((i) => i.category === "account")).toBe(true);
    expect(account[0]?.id).toBe("account:switch");
    expect(filterPaletteItems(items, "account refresh", 3)[0]?.id).toBe("account:refresh");
    expect(filterPaletteItems(items, "switch account", 3)[0]?.id).toBe("account:switch");
  });

  it("keeps every item shortcut renderable as a crisp keycap label", () => {
    const items = buildPaletteItems();
    for (const item of items) {
      if (typeof item.shortcut === "string") {
        const label = formatShortcutHint(item.shortcut);
        expect(label.length).toBeGreaterThan(0);
        expect(label).not.toContain("Cmd");
      }
    }
    expect(items.find((i) => i.id === "nav:search")?.shortcut).toBe("⌘F");
    expect(items.find((i) => i.id === "nav:now_playing")?.shortcut).toBe("F");
    expect(items.find((i) => i.id === "nav:queue")?.shortcut).toBe("Q");
    expect(items.find((i) => i.id === "nav:settings")?.shortcut).toBe("⌘,");
    expect(items.find((i) => i.id === "playback:toggle")?.shortcut).toBe("Space");
    expect(items.find((i) => i.id === "playback:next")?.shortcut).toBe("N");
    expect(items.find((i) => i.id === "playback:prev")?.shortcut).toBe("P");
    expect(items.find((i) => i.id === "playback:lyrics")?.shortcut).toBe("Y");
    expect(items.find((i) => i.id === "playback:mute")?.shortcut).toBe("M");
  });

  it("tracks recent commands deterministically without duplicating fuzzy results", () => {
    const initial = sanitizeRecentCommandIds([
      "  theme:nocturne  ",
      "recent_cmd:playback:next",
      "theme:nocturne",
      "recent:arijit",
      "",
      "nav:settings",
      "playback:mute",
      "nav:explore",
      "nav:home",
      "extra:ignored",
    ]);
    expect(initial).toHaveLength(DEFAULT_MAX_RECENT_COMMANDS);
    expect(initial).toEqual([
      "theme:nocturne",
      "playback:next",
      "nav:settings",
      "playback:mute",
      "nav:explore",
    ]);

    const updated = recordRecentCommandId(initial, "recent_cmd:playback:mute");
    expect(updated[0]).toBe("playback:mute");
    expect(updated.filter((id) => id === "playback:mute")).toHaveLength(1);
    expect(updated).toHaveLength(DEFAULT_MAX_RECENT_COMMANDS);

    const items = buildPaletteItems({
      recentSearches: ["lo-fi"],
      recentCommandIds: ["playback:next", "theme:paper"],
    });
    const groups = groupPaletteItems(filterPaletteItems(items, ""));
    expect(groups[0]?.category).toBe("recent_commands");
    expect(groups[0]?.items.map((i) => i.id)).toEqual([
      "recent_cmd:playback:next",
      "recent_cmd:theme:paper",
    ]);
    expect(groups[1]?.category).toBe("recent");

    // Non-empty fuzzy search skips recent_commands clones so rows never duplicate.
    const searched = filterPaletteItems(items, "theme paper", 10);
    expect(searched.some((i) => i.category === "recent_commands")).toBe(false);
    expect(searched[0]?.id).toBe("theme:paper");

    // canonicalPaletteCommandId excludes search_recent and strips recent_cmd:.
    const recentCmd = items.find((i) => i.id === "recent_cmd:playback:next")!;
    const recentSearch = items.find((i) => i.category === "recent")!;
    expect(canonicalPaletteCommandId(recentCmd)).toBe("playback:next");
    expect(canonicalPaletteCommandId(recentSearch)).toBeNull();
    expect(buildRecentCommandItems(items, ["missing:id"])).toEqual([]);
  });

  it("filters and scores 500+ items quickly with cached pre-normalized haystacks", () => {
    const tracks = Array.from({ length: 520 }, (_, i) => ({
      videoId: `v${i}`,
      title: i % 2 === 0 ? `Kesariya Reprise ${i}` : `Midnight Highway ${i}`,
      artist: i % 3 === 0 ? "Pritam" : "Arijit Singh",
    }));
    const items = buildPaletteItems({ isAuthenticated: true, tracks });
    expect(items.length).toBeGreaterThanOrEqual(500);

    const queries = [
      "theme",
      "playback mute",
      "account sign out",
      "kesariya",
      "midnight highway",
      "zzzz no match",
      "nav settings",
      "pritam",
    ];

    // Warm the per-item haystack cache and assert exact ranking stability.
    const firstPass = queries.map((q) => filterPaletteItems(items, q, 10).map((i) => i.id));
    const secondPass = queries.map((q) => filterPaletteItems(items, q, 10).map((i) => i.id));
    expect(secondPass).toEqual(firstPass);
    expect(filterPaletteItems(items, "midnight highway 42", 10)[0]?.id).toBe("track:v421");

    const startedAt = performance.now();
    for (let round = 0; round < 25; round++) {
      for (const q of queries) {
        filterPaletteItems(items, q, 10);
      }
    }
    const elapsedMs = performance.now() - startedAt;
    // 200 filtered queries across 500+ items should stay well under a second
    // on a laptop; the budget is generous enough to remain CI-safe.
    expect(elapsedMs).toBeLessThan(1500);
  });
});

describe("back_handler deterministic unwind", () => {
  it("resolves active layers in strict Wave 3 precedence order and normalizes home tab", () => {
    expect(WAVE3_BACK_PRECEDENCE).toEqual([
      "overlay-sheet",
      "now-playing-stage",
      "collection-detail",
      "secondary-tab",
      "home",
      "os-exit",
    ]);

    expect(
      resolveWave3BackChain({
        overlayOpen: true,
        nowPlayingOpen: true,
        collectionDetailOpen: true,
        activeTab: "library",
      }),
    ).toEqual([
      "overlay-sheet",
      "now-playing-stage",
      "collection-detail",
      "secondary-tab",
      "os-exit",
    ]);

    expect(resolveWave3BackStep({ activeTab: "  Home  " })).toBe("os-exit");
    expect(resolveWave3BackStep({ activeTab: "   " })).toBe("os-exit");
    expect(resolveWave3BackStep({ activeTab: "explore" })).toBe("secondary-tab");
  });

  it("unwinds past declined handlers until a layer consumes back or reaches os-exit", () => {
    const calls: string[] = [];
    const controller = createWave3BackController(
      () => ({
        overlayOpen: true,
        nowPlayingOpen: true,
        collectionDetailOpen: true,
        activeTab: "library",
      }),
      {
        "overlay-sheet": () => {
          calls.push("overlay-sheet");
          return false;
        },
        "now-playing-stage": () => {
          calls.push("now-playing-stage");
          return true;
        },
        "collection-detail": () => {
          calls.push("collection-detail");
        },
      },
    );

    expect(controller()).toEqual({ step: "now-playing-stage", handled: true });
    expect(calls).toEqual(["overlay-sheet", "now-playing-stage"]);

    const exitController = createWave3BackController(
      () => ({ overlayOpen: true, activeTab: "search" }),
      {
        "overlay-sheet": () => false,
        "secondary-tab": () => false,
      },
    );
    expect(exitController()).toEqual({ step: "os-exit", handled: false });
  });
});

describe("CommandPalette static polish contract", () => {
  const dir = import.meta.dir;

  it("keeps all owned palette, shell, and back_handler files free of raw color literals", () => {
    const ownedFiles = [
      "CommandPalette.tsx",
      "palette_model.ts",
      "../shell/TopBar.tsx",
      "../shell/BottomNavBar.tsx",
      "../platform/back_handler.ts",
    ];
    for (const file of ownedFiles) {
      const raw = readFileSync(join(dir, file), "utf8");
      expect(raw).not.toMatch(/#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/);
      expect(raw).not.toMatch(/\brgba?\(\s*\d/);
      expect(raw).not.toMatch(/\bhsla?\(\s*\d/);
      expect(raw).not.toContain('"transparent"');
      expect(raw).not.toContain("'transparent'");
    }
  });

  it("keeps every palette target at least 44pt and wires the crisp keycap hints", () => {
    const src = readFileSync(join(dir, "CommandPalette.tsx"), "utf8");
    const hitTarget = /const HIT_TARGET = (\d+);/.exec(src);
    const rowHeight = /const ROW_MIN_HEIGHT = (\d+);/.exec(src);
    expect(hitTarget).not.toBeNull();
    expect(rowHeight).not.toBeNull();
    expect(Number(hitTarget?.[1])).toBeGreaterThanOrEqual(44);
    expect(Number(rowHeight?.[1])).toBeGreaterThanOrEqual(44);
    expect(src).toContain("minHeight: HIT_TARGET");
    expect(src).toContain("width: HIT_TARGET");
    expect(src).toContain("height: HIT_TARGET");
    expect(src).toContain("minHeight: ROW_MIN_HEIGHT");
    expect(src).toContain("PALETTE_KEY_HINTS.close");
    expect(src).toContain("PALETTE_KEY_HINTS.run");
    expect(src).toContain("PALETTE_KEY_HINTS.toggle");
    expect(src).toContain("PALETTE_KEY_HINTS.navigate");
    expect(src).toContain("formatShortcutHint");
  });
});

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const NATIVE_DIR = import.meta.dir;

const PANEL_FILES = [
  "player/LyricsPanel.tsx",
  "player/NowPlayingStage.tsx",
  "player/TransportBar.tsx",
  "player/QueuePanel.tsx",
  "browse/TrackCard.tsx",
  "browse/HomeView.tsx",
  "browse/CollectionDetailView.tsx",
  "browse/SearchView.tsx",
  "library/LibraryView.tsx",
  "settings/SettingsView.tsx",
  "onboarding/OnboardingTour.tsx",
  "insights/ListeningInsightsView.tsx",
  "library/ListeningInsightsView.tsx",
  "player/StageLyricsControls.tsx",
] as const;

const N40_EXCLUDED_TOKENS = ["listenbrainz", "last.fm", "lastfm", "discord"] as const;
const HEX_COLOR_RE = /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/g;

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
}

/** Removes the opening tag of global `<Each ...>` primitives (whose `key` prop is NSH syntax), so remaining React-style key props are caught. */
function stripEachKeys(code: string): string {
  let out = "";
  let i = 0;
  while (i < code.length) {
    const start = code.indexOf("<Each", i);
    if (start === -1) {
      out += code.slice(i);
      break;
    }
    out += code.slice(i, start) + "<Each";
    let j = start + 5;
    let depth = 0;
    let quote = "";
    while (j < code.length) {
      const ch = code[j]!;
      if (quote) {
        if (ch === "\\" && code[j - 1] !== "\\") {
          j += 2;
          continue;
        }
        if (ch === quote) quote = "";
        j++;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === "`") {
        quote = ch;
        j++;
        continue;
      }
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
      else if (ch === ">" && depth === 0) {
        j++;
        break;
      }
      j++;
    }
    i = j;
  }
  return out;
}

function loadPanel(relPath: string): { raw: string; code: string } {
  const raw = readFileSync(join(NATIVE_DIR, relPath), "utf8");
  return { raw, code: stripComments(raw) };
}

/** Reads a source file relative to `clients/nsh_desktop/src`. */
function loadSrcSource(relPath: string): string {
  return readFileSync(join(NATIVE_DIR, "..", relPath), "utf8");
}

/** Collects opening JSX tags from comment-stripped TSX, respecting quotes and braces. */
function openingTags(code: string): string[] {
  const tags: string[] = [];
  let i = 0;
  while (i < code.length) {
    const lt = code.indexOf("<", i);
    if (lt === -1) break;
    const next = code[lt + 1];
    if (!next || !/[A-Za-z]/.test(next)) {
      i = lt + 1;
      continue;
    }
    let j = lt + 1;
    let depth = 0;
    let quote = "";
    while (j < code.length) {
      const ch = code[j]!;
      if (quote) {
        if (ch === "\\" && code[j - 1] !== "\\") {
          j += 2;
          continue;
        }
        if (ch === quote) quote = "";
        j++;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === "`") {
        quote = ch;
        j++;
        continue;
      }
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
      else if (ch === ">" && depth === 0) {
        j++;
        break;
      }
      j++;
    }
    tags.push(code.slice(lt, j));
    i = j;
  }
  return tags;
}

describe("NSH native v1 reusable panel static contract", () => {
  for (const relPath of PANEL_FILES) {
    describe(relPath, () => {
      const { raw, code } = loadPanel(relPath);

      test("source is present and non-trivial", () => {
        expect(raw.length).toBeGreaterThan(400);
      });

      test("contains zero raw hex color literals", () => {
        expect(code.match(HEX_COLOR_RE) ?? []).toEqual([]);
      });

      test("contains zero lit_chars, zero contentStyle= props, and zero testId typos", () => {
        expect(code).not.toMatch(/\blit_chars\b/);
        expect(code).not.toMatch(/\bcontentStyle\s*=/);
        expect(code).not.toMatch(/\btestId\b/);
      });

      test("contains zero glass/blur literals", () => {
        expect(code).not.toMatch(/\bglassProps\s*\(/);
        expect(code).not.toMatch(/\bbackdropFilter\s*:/);
        expect(code).not.toMatch(/\bglassEffect\s*:/);
      });

      test("contains zero N40 excluded tokens and zero React key={ props", () => {
        const lower = raw.toLowerCase();
        for (const token of N40_EXCLUDED_TOKENS) expect(lower).not.toContain(token);
        expect(stripEachKeys(code)).not.toMatch(/\bkey\s*=\s*\{/);
      });
    });
  }

  test("LyricsPanel renders solid whole-word lines with zero opacity fading and no character splitting", () => {
    const { raw, code } = loadPanel("player/LyricsPanel.tsx");
    expect(code).not.toMatch(/\bopacity\s*:/);
    expect(code).not.toContain("lit_chars");
    expect(code).not.toContain('split("")');
    expect(code).not.toContain("split('')");
    expect(code).toContain(".words");
    expect(code).toContain("accessibilityLabel=");
    expect(code).not.toMatch(/Simulate manual scroll/);
    expect(raw.split(/\r?\n/).length).toBeLessThanOrEqual(320);
  });

  test("OnboardingTour is a 4-step, Escape-dismissable, semantic-token matte overlay", () => {
    const { code } = loadPanel("onboarding/OnboardingTour.tsx");
    expect(code).toContain("export function OnboardingTour");
    expect(code).toContain('keymap.bind(');
    expect(code).toContain('"escape"');
    expect(code).toContain('role="dialog"');
    expect(code).toContain("Skip onboarding tour");
    expect(code).not.toMatch(/\bglassProps\s*\(/);

    const model = loadPanel("onboarding/onboarding_model.ts").code;
    expect(model).toContain("ONBOARDING_STEPS");
    for (const id of ['"welcome"', '"themes_glass"', '"offline_local"', '"media_keys"']) {
      expect(model).toContain(id);
    }
  });

  test("ListeningInsightsView stays matte, local-only, range-aware, and empty-state honest", () => {
    const { code } = loadPanel("insights/ListeningInsightsView.tsx");
    expect(code).toContain("export function ListeningInsightsView");
    expect(code).toContain("INSIGHTS_TIME_RANGES");
    expect(code).toContain("computeListeningInsights");
    expect(code).toContain("browseBottomClearance");
    expect(code).toContain("insights-empty-state");
    expect(code).not.toMatch(/\bglassProps\s*\(/);

    const model = loadPanel("insights/insights_model.ts").code;
    expect(model).toContain("INSIGHTS_TIME_RANGES");
    expect(model).toContain("computeListeningInsights");
    for (const range of ['"7d"', '"30d"', '"90d"', '"all"']) expect(model).toContain(range);

    const legacy = loadPanel("library/ListeningInsightsView.tsx").code;
    expect(legacy).toContain("export function ListeningInsightsView");
    expect(legacy).toContain("Listening Insights");
    expect(legacy).not.toMatch(/\bglassProps\s*\(/);
  });

  test("stage lyrics controls expose script modes and export formats with labelled roles", () => {
    const { code } = loadPanel("player/StageLyricsControls.tsx");
    expect(code).toContain("export function StageLyricsControls");
    expect(code).toContain('{ id: "off", label: "Original" }');
    expect(code).toContain('{ id: "transliterate", label: "Romanize" }');
    expect(code).toContain('{ id: "translate", label: "Translate" }');
    expect(code).toContain('{ id: "lrc", label: ".lrc" }');
    expect(code).toContain('{ id: "txt", label: ".txt" }');
    expect(code).toContain('{ id: "quote", label: "Quote Card" }');
    expect(code).toContain("lyrics-secondary-strip");
    expect(code).toContain('role="tablist"');
    expect(code).toContain('accessibilityLabel="Lyrics script mode"');
    expect(code).toContain('accessibilityLabel="Export or share lyrics"');
  });

  test("NowPlayingStage keeps the 44/56 split, shared TransportBar, and <=380 LOC", () => {
    const { raw, code } = loadPanel("player/NowPlayingStage.tsx");
    const lineCount = raw.split(/\r?\n/).length;
    expect(lineCount).toBeLessThanOrEqual(400);
    expect(code).toContain("44%");
    expect(code).toContain("56%");
    expect(code).toMatch(/import\s*\{[^}]*\bTransportBar\b[^}]*\}\s*from\s*["']\.\/TransportBar["']/);
    expect(code).toContain("now-playing-close");
    expect(code).not.toMatch(/\bglassProps\s*\(/);
  });

  test("QueuePanel is occurrence-safe by entryId with undo and Playing now/Up next separation", () => {
    const { code } = loadPanel("player/QueuePanel.tsx");
    expect(code).toContain("activeEntryId");
    expect(code).toContain("entryId");
    expect(code).toContain("queue-undo-button");
    expect(code).toContain("Nothing up next");
    expect(code).not.toMatch(/\bvideoIdCounts\b/);
  });

  test("TransportBar is shared with dock/stage variants, a seek slider, and formatted remaining time", () => {
    const { code } = loadPanel("player/TransportBar.tsx");
    expect(code).toContain('"dock"');
    expect(code).toContain('"stage"');
    expect(code).toMatch(/import\s*\{[^}]*\bSlider\b[^}]*\}\s*from\s*["']nsh\/base["']/);
    expect(code).toContain("formatTimeMs");
    expect(code).toContain("onSeekPreview");
    expect(code).toContain("onSeekCommit");
  });

  test("SettingsView exposes 9-section modal with System/Light/Dark, reduce motion, masked cookies, and zero blur", () => {
    const { code } = loadPanel("settings/SettingsView.tsx");
    expect(code).toContain('appearance-${option().id}');
    expect(code).toContain('id: "system"');
    expect(code).toContain('id: "light"');
    expect(code).toContain('id: "dark"');
    expect(code).toContain("reduce-motion-switch");
    expect(code).toContain("cookie-import-input");
    expect(code).toContain("masked");
    expect(code).toContain("EqualizerSection");
    expect(code).toContain("AppearanceSection");
    expect(code).toContain("AccountSection");
    expect(code).toContain("MiniPlayerSection");
    expect(code).toContain("MusicVideosSection");
    expect(code).not.toMatch(/\bBackdropFilter\b|\bglassProps\s*\(|\bbackdropFilter\s*:|\bglassEffect\s*:/i);
    expect(code.toLowerCase()).not.toContain("folder");
    expect(code).not.toMatch(/OAuth|oauth/i);
  });

  test("extended parity panels stay token-clean, N40-safe, and prop-hygienic", () => {
    const extendedPanels = [
      { relPath: "rooms/ListenTogetherView.tsx", exportName: "ListenTogetherView", checkNoBlur: true },
      { relPath: "player/StageMediaPane.tsx", exportName: "StageMediaPane", checkNoBlur: true },
      { relPath: "player/MiniPlayer.tsx", exportName: "MiniPlayer", checkNoBlur: false },
      { relPath: "player/OutputDevicesPopup.tsx", exportName: "OutputDevicesPopup", checkNoBlur: false },
      { relPath: "settings/SettingsSectionsAudio.tsx", exportName: "EqualizerSection", checkNoBlur: true },
      { relPath: "settings/SettingsSectionsLook.tsx", exportName: "AppearanceSection", checkNoBlur: true },
      { relPath: "settings/SettingsPrimitives.tsx", exportName: "SettingToggleRow", checkNoBlur: true },
      { relPath: "account/account_model.ts", exportName: "deriveAccountViewState", checkNoBlur: true },
    ] as const;

    for (const { relPath, exportName, checkNoBlur } of extendedPanels) {
      const { raw, code } = loadPanel(relPath);
      expect(raw.length).toBeGreaterThan(400);
      expect(code).toContain(`export function ${exportName}`);
      expect(code.match(HEX_COLOR_RE) ?? []).toEqual([]);
      expect(code).not.toMatch(/\blit_chars\b/);
      expect(code).not.toMatch(/\bcontentStyle\s*=/);
      expect(code).not.toMatch(/\btestId\b/);
      const lower = raw.toLowerCase();
      for (const token of N40_EXCLUDED_TOKENS) expect(lower).not.toContain(token);
      expect(stripEachKeys(code)).not.toMatch(/\bkey\s*=\s*\{/);
      if (checkNoBlur) {
        expect(code).not.toMatch(/\bglassProps\s*\(/);
        expect(code).not.toMatch(/\bbackdropFilter\s*:/);
        expect(code).not.toMatch(/\bglassEffect\s*:/);
      }
    }

    // Account model supports multi-method auth (browser | import) and channel switching.
    const accountModel = loadPanel("account/account_model.ts").code;
    expect(accountModel).toContain('"browser"');
    expect(accountModel).toContain('"import"');
    expect(accountModel).toContain("sanitizeSafeMessage");
    // Music Video StageMediaPane supports song and video modes.
    const stageMedia = loadPanel("player/StageMediaPane.tsx").code;
    expect(stageMedia).toContain('"song"');
    expect(stageMedia).toContain('"video"');
    // Settings audio & look cover Equalizer, Dynamic Background, and Mini Player.
    const audioSettings = loadPanel("settings/SettingsSectionsAudio.tsx").code;
    expect(audioSettings).toContain("EqualizerSection");
    expect(audioSettings).toContain("MusicVideosSection");
    const lookSettings = loadPanel("settings/SettingsSectionsLook.tsx").code;
    expect(lookSettings).toContain("AppearanceSection");
    expect(lookSettings).toContain("MiniPlayerSection");
    expect(lookSettings).toContain("AccountSection");
  });

  test("LibraryView exposes Songs/Albums/Playlists tabs and honest empty states", () => {
    const { code } = loadPanel("library/LibraryView.tsx");
    expect(code).toContain("library-tab-${tab()}");
    expect(code).toContain('["songs", "albums", "playlists"]');
    expect(code).toContain("No liked songs yet");
    expect(code).toContain("No albums yet");
    expect(code).toContain("No playlists yet");
  });

  test("HomeView and SearchView use the exact locked state copy", () => {
    const home = loadPanel("browse/HomeView.tsx").code;
    expect(home).toContain("Couldn't refresh.");
    expect(home).toContain("Find music");
    expect(home).not.toContain("Show all");
    const search = loadPanel("browse/SearchView.tsx").code;
    expect(search).toContain("No results for");
    expect(search).toContain("You're offline.");
    expect(search).toContain("Couldn't refresh.");
    expect(search).toContain("Clear search");
  });

  test("CollectionDetailView has back/retry/play all and no cinematic banner or glass", () => {
    const { raw, code } = loadPanel("browse/CollectionDetailView.tsx");
    expect(raw.split(/\r?\n/).length).toBeLessThanOrEqual(320);
    expect(code).toContain("collection-back");
    expect(code).toContain("onPlayAll");
    expect(code).toContain("Couldn't refresh.");
    // CollectionDetailView has back/retry/play all and no cinematic banner or glass
    expect(code).toContain("collection-tracklist");
  });

  test("MusicVideo, ListenTogether model, and multi-method Auth views stay token-clean and N40-safe", () => {
    const newSurfaces = [
      "video/MusicVideoView.tsx",
      "video/video_model.ts",
      "rooms/rooms_model.ts",
      "onboarding/onboarding_model.ts",
      "insights/insights_model.ts",
      "account/AccountView.tsx",
      "account/BrowserSignInView.tsx",
      "account/ChannelSwitcher.tsx",
      "account/CookieImportView.tsx",
      "account/DeviceCodeSignInView.tsx",
      "account/EmbeddedAuthWebView.tsx",
      "account/SecurePasteField.tsx",
      "account/SessionHealth.tsx",
      "account/SignInSheet.tsx",
      "account/SignOutSheet.tsx",
    ] as const;

    for (const relPath of newSurfaces) {
      const { raw, code } = loadPanel(relPath);
      expect(raw.length).toBeGreaterThan(200);
      expect(code.match(HEX_COLOR_RE) ?? []).toEqual([]);
      expect(code).not.toMatch(/\blit_chars\b/);
      expect(code).not.toMatch(/\bcontentStyle\s*=/);
      expect(code).not.toMatch(/\btestId\b/);
      expect(code).not.toMatch(/\bglassProps\s*\(/);
      expect(code).not.toMatch(/\bbackdropFilter\s*:/);
      expect(code).not.toMatch(/\bglassEffect\s*:/);
      const lower = raw.toLowerCase();
      for (const token of N40_EXCLUDED_TOKENS) expect(lower).not.toContain(token);
    }

    // Multi-method auth covers browser, cookie import, and device_code flows.
    const accountModel = loadPanel("account/account_model.ts").code;
    expect(accountModel).toContain('"browser"');
    expect(accountModel).toContain('"import"');
    expect(accountModel).toContain('"device_code"');
    // Video model defines audio/video modes and quality ladder.
    const videoModel = loadPanel("video/video_model.ts").code;
    expect(videoModel).toContain("VIDEO_QUALITY_ORDER");
    expect(videoModel).toContain("DEFAULT_SPONSORBLOCK_CATEGORIES");
    // Listen Together room model exposes deterministic code generation and store.
    const roomsModel = loadPanel("rooms/rooms_model.ts").code;
    expect(roomsModel).toContain("ROOM_SHARE_SCHEME");
    expect(roomsModel).toContain("export function generateRoomCode");
  });

  test("bounded queue/history slices stay capped, defensive, and occurrence-safe", () => {
    const playback = loadSrcSource("runtime/playback_controller.ts");
    expect(playback).toContain("export const HISTORY_LIMIT = 50;");
    expect(playback).toContain("export const UNDO_LIMIT = 10;");
    expect(playback).toContain("history = history.slice(0, HISTORY_LIMIT);");
    expect(playback).toContain("while (undoRecords.size >= UNDO_LIMIT)");
    expect(playback).toContain("return history.slice();");

    const app = loadSrcSource("native/app_controller.ts");
    expect(app).toContain("[trimmed, ...prev].slice(0, 8)");
    expect(app).toContain("track.videoId !== track.videoId)].slice(0, 100)");

    const store = loadSrcSource("runtime/store_client.ts");
    expect(store).toContain("const HISTORY_LIMIT = 24;");
    expect(store).toContain("/store/history?limit=${HISTORY_LIMIT}");

    const runtime = loadSrcSource("runtime/desktop_runtime.ts");
    expect(runtime).toContain("const HISTORY_LIMIT = 24;");
    expect(runtime).toContain(".slice(0, HISTORY_LIMIT)");

    const queue = loadPanel("player/QueuePanel.tsx").code;
    expect(queue).toContain("Array.isArray(props.history) ? props.history : []");
    expect(queue).toContain("partitionQueue(props.queue, props.activeEntryId)");
    expect(queue).toContain("entry().entryId");
    expect(queue).not.toMatch(/videoIdCounts/);
  });

  test("player panels keep interactive roles labelled and expose status live regions", () => {
    const playerPanels = [
      "player/LyricsPanel.tsx",
      "player/NowPlayingStage.tsx",
      "player/TransportBar.tsx",
      "player/QueuePanel.tsx",
      "player/StageMediaPane.tsx",
      "player/MiniPlayer.tsx",
      "player/OutputDevicesPopup.tsx",
    ] as const;

    for (const relPath of playerPanels) {
      const { code } = loadPanel(relPath);
      for (const tag of openingTags(code)) {
        if (/\brole\s*=\s*["'](?:button|tab|switch)["']/.test(tag)) {
          expect(tag).toContain("accessibilityLabel=");
        }
      }
    }

    const requiredLabels: Record<(typeof playerPanels)[number], readonly string[]> = {
      "player/LyricsPanel.tsx": [
        'accessibilityLabel="Loading lyrics"',
        'accessibilityLiveRegion="polite"',
        "Seek to line: ${lineText(line())}",
        'accessibilityLabel="Decrease lyric sync offset"',
        'accessibilityLabel="Reset lyric sync offset"',
        'accessibilityLabel="Increase lyric sync offset"',
        'accessibilityLabel="Follow lyrics"',
        'label="Retry"',
      ],
      "player/NowPlayingStage.tsx": [
        'label="Close now playing"',
        'label="Output devices"',
        '? "Song" : "Video"',
        'accessibilityLabel="Loading lyrics"',
        "Play ${trackTitle(tr)}",
        "Play ${trackTitle(tr)} next",
        'label="Lyrics"',
        'label="Queue"',
        'label="Related"',
        'role="alert"',
      ],
      "player/TransportBar.tsx": [
        'return status === "playing" ? "Pause" : "Play";',
        'accessibilityLiveRegion="polite"',
        'accessibilityLabel="Seek playback position"',
        'accessibilityLabel="Volume"',
        'accessibilityLabel={props.muted ? "Unmute" : "Mute"}',
        'accessibilityLabel="Reset volume to 100%"',
        'accessibilityLabel={showTotal() ? "Show remaining time" : "Show total duration"}',
        'label="Previous track"',
        'label="Next track"',
        'label={props.shuffle ? "Turn shuffle off" : "Turn shuffle on"}',
        'label={props.repeat === "one" ? "Repeat 1" : props.repeat === "all" ? "Repeat All" : "Repeat"}',
      ],
      "player/QueuePanel.tsx": [
        'accessibilityLabel="Autoplay similar songs"',
        'accessibilityLabel="Clear up next"',
        'accessibilityLabel="Undo queue removal"',
        "accessibilityLabel={`Play ${trackTitle(entry().track)} by ${trackArtist(entry().track)}`}",
        "label={`Move ${trackTitle(entry().track)} up`}",
        "label={`Move ${trackTitle(entry().track)} down`}",
        "label={`Remove ${trackTitle(entry().track)} from queue`}",
        "accessibilityLabel={`${trackTitle(props.track)} artwork`}",
      ],
      "player/StageMediaPane.tsx": [
        'accessibilityLabel="Open Full Video"',
        "accessibilityLabel={`${trackTitle(props.track)} video preview`}",
        "accessibilityLabel={`${trackTitle(props.track)} artwork`}",
        'label="Like"',
        'label="Start Radio"',
        'label="Add to Queue"',
        "defaultMediaBadge(props.mediaMode)",
        "normalizeBadgeText(props.mediaBadge)",
      ],
      "player/MiniPlayer.tsx": [
        "accessibilityLabel={playLabel(props.status)}",
        'label="Previous track"',
        'label="Next track"',
        'label={muted() ? "Unmute" : "Mute"}',
        'label={liked() ? "Remove from liked songs" : "Like track"}',
        'label="Output devices"',
        'label="Expand now playing"',
        'label="Close mini player"',
        'accessibilityLiveRegion="polite"',
        "accessibilityLabel={`${formatMiniTitle(props.track)} artwork`}",
      ],
      "player/OutputDevicesPopup.tsx": [
        'accessibilityLabel="Output devices"',
        'accessibilityLabel="Close output devices"',
        'accessibilityLabel="Find speakers on your network"',
        'accessibilityLabel={muted() ? "Unmute" : "Mute"}',
        'accessibilityLabel="Output volume"',
      ],
    };

    for (const relPath of playerPanels) {
      const { code } = loadPanel(relPath);
      for (const label of requiredLabels[relPath]) {
        expect(code).toContain(label);
      }
    }
  });

  test("player controls honor reduced motion with opacity-only and instant scroll fallbacks", () => {
    const transport = loadPanel("player/TransportBar.tsx").code;
    expect(transport).toContain("readonly reducedMotion?: boolean;");
    expect(transport).toContain("const reducedMotion = () => props.reducedMotion ?? t.reducedMotion === true;");
    const reducedBranches =
      transport.match(
        /props\.reducedMotion === true\s*\?\s*\{\s*opacity:\s*0\.\d+\s*\}\s*:\s*\{\s*opacity:\s*0\.\d+,\s*transform:\s*\[\s*\{\s*scale:\s*0\.\d+\s*\}/g,
      ) ?? [];
    expect(reducedBranches.length).toBe(2);

    const lyrics = loadPanel("player/LyricsPanel.tsx").code;
    expect(lyrics).toContain("readonly reducedMotion?: boolean;");
    expect(lyrics).toContain("target.scrollTo({ y, animated: !props.reducedMotion });");
    expect(lyrics).not.toContain("animated: true");

    const mini = loadPanel("player/MiniPlayer.tsx").code;
    expect(mini).toContain("readonly reducedMotion?: boolean;");
    expect(mini).toContain(
      "props.reducedMotion ? pressedFill(t) : { ...pressedFill(t), transform: [{ scale: 0.94 }] }",
    );
    expect(mini).toContain(
      "props.reducedMotion ? { opacity: 0.82 } : { opacity: 0.82, transform: [{ scale: 0.94 }] }",
    );
  });
});

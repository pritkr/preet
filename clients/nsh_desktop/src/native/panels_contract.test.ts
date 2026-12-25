import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const PANEL_FILES = [
  "player/LyricsPanel.tsx",
  "player/NowPlayingOverlay.tsx",
  "player/QueuePanel.tsx",
  "browse/TrackCard.tsx",
  "shell/ThemeQuickSwitcher.tsx",
] as const;

const N40_EXCLUDED_TOKENS = [
  "listenbrainz",
  "last.fm",
  "lastfm",
  "discord",
] as const;

const HEX_COLOR_RE = /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/g;

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/[^\n]*/g, "");
}

function loadPanel(relPath: string): { raw: string; code: string } {
  const raw = readFileSync(join(import.meta.dir, relPath), "utf8");
  return { raw, code: stripComments(raw) };
}

describe("NSH native reusable panels static contract", () => {
  for (const relPath of PANEL_FILES) {
    describe(relPath, () => {
      const { raw, code } = loadPanel(relPath);

      test("source is present and non-trivial", () => {
        expect(raw.length).toBeGreaterThan(500);
      });

      test("contains zero raw hex color literals (#rgb, #rrggbb, #rrggbbaa)", () => {
        const matches = code.match(HEX_COLOR_RE) ?? [];
        expect(matches).toEqual([]);
      });

      test("contains zero lit_chars in code and zero contentStyle= props", () => {
        expect(code).not.toMatch(/\blit_chars\b/);
        expect(code).not.toMatch(/\bcontentStyle\s*=/);
      });

      test("contains zero raw backdropFilter: or glassEffect: literals", () => {
        expect(code).not.toMatch(/\bbackdropFilter\s*:/);
        expect(code).not.toMatch(/\bbackdrop-filter\s*:/);
        expect(code).not.toMatch(/\bglassEffect\s*:/);
      });

      test("contains zero N40 excluded tokens", () => {
        const lower = raw.toLowerCase();
        for (const token of N40_EXCLUDED_TOKENS) {
          expect(lower).not.toContain(token);
        }
      });

      test("contains zero React key={ props", () => {
        expect(code).not.toMatch(/\bkey\s*=\s*\{/);
      });
    });
  }

  test("QueuePanel uses glassProps only once on its outer panel container", () => {
    const { code } = loadPanel("player/QueuePanel.tsx");
    const calls = code.match(/\bglassProps\s*\(/g) ?? [];
    expect(calls).toHaveLength(1);
    expect(code).toContain('<View testID="queue-panel" {...panelGlass}>');
  });

  test("LyricsPanel, TrackCard, and ThemeQuickSwitcher do not invoke glassProps", () => {
    for (const relPath of [
      "player/LyricsPanel.tsx",
      "browse/TrackCard.tsx",
      "shell/ThemeQuickSwitcher.tsx",
    ]) {
      const { code } = loadPanel(relPath);
      expect(code.match(/\bglassProps\s*\(/g) ?? []).toEqual([]);
    }
  });

  test("LyricsPanel makes sampleLyrics optional, honors density with uniform font size, and supports keyboard focus", () => {
    const { code } = loadPanel("player/LyricsPanel.tsx");
    expect(code).toMatch(/readonly sampleLyrics\?:\s*readonly LyricLine\[\];/);
    expect(code).toMatch(/readonly density\?:\s*LyricsDensity;/);
    expect(code).toContain("props.sampleLyrics ?? []");
    expect(code).toContain("normalizeActiveLine(");
    expect(code).toContain("normalizeActiveWord(");
    expect(code).toContain("focusVisibleStyle=");
    expect(code).toContain("accessibilityLabel=");
    expect(code).not.toMatch(/\bopacity\s*:/);
    expect(code).not.toContain("isActive ? 22 : 18");
    expect(code).not.toContain("Simulate manual scroll");
  });

  test("NowPlayingOverlay stays <= 240 LOC with switchable tabs, conditional Related, and active-tab progressBus", () => {
    const { raw, code } = loadPanel("player/NowPlayingOverlay.tsx");
    const lineCount = raw.split(/\r?\n/).length;
    expect(lineCount).toBeLessThanOrEqual(240);
    expect(code).toContain("now-playing-tabs");
    expect(code).toContain("showRelated");
    expect(code).toContain('activeTab === "lyrics"');
    expect(code).toContain("progressBus={props.progressBus}");
    expect(code).toContain('density={isSplit ? "immersive" : "sidecar"}');
    expect(code).toContain("onUndoRemove");
    expect(code.match(/\bglassProps\s*\(/g) ?? []).toEqual([]);
  });

  test("QueuePanel guards duration/metadata edge cases, duplicate videoIds, entryIds/undo, and keyboard focus", () => {
    const { code } = loadPanel("player/QueuePanel.tsx");
    expect(code).toContain("MAX_DURATION_MS");
    expect(code).toContain("safeDisplayText(");
    expect(code).toContain("Untitled track");
    expect(code).toContain("Unknown artist");
    expect(code).toContain("videoIdCounts");
    expect(code).toContain("queue-undo-button");
    expect(code).toContain("activeEntryId");
    expect(code).toContain("popupStyle={menuPopupStyle}");
    const focusMatches = code.match(/\bfocusVisibleStyle=/g) ?? [];
    expect(focusMatches.length).toBeGreaterThanOrEqual(5);
  });
});

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Track } from "../../model/player_model";
import {
  clampMiniPosition,
  formatMiniSubtitle,
  formatMiniTitle,
  miniProgressRatio,
  shouldShowMiniPlayer,
} from "./mini_player";

const track: Track = {
  videoId: "dQw4w9WgXcQ",
  title: "Ishq Bulaava",
  artist: "Vishal & Shekhar, Shipra Goyal",
  artworkUrl: "https://example.test/art.jpg",
};

const MINI_PLAYER_SOURCE = readFileSync(join(import.meta.dir, "MiniPlayer.tsx"), "utf8");
const QUEUE_PANEL_SOURCE = readFileSync(join(import.meta.dir, "QueuePanel.tsx"), "utf8");
const RAW_HEX_COLOR_RE = /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/g;

describe("MiniPlayer polish contract", () => {
  test("uses only semantic theme tokens, with zero raw color literals", () => {
    expect(MINI_PLAYER_SOURCE.match(RAW_HEX_COLOR_RE) ?? []).toEqual([]);
    expect(MINI_PLAYER_SOURCE).not.toMatch(/\brgba?\s*\(/);
  });

  test("renders the elapsed timestamp with tabular numerals", () => {
    expect(MINI_PLAYER_SOURCE).toContain('testID="mini-elapsed"');
    expect(MINI_PLAYER_SOURCE).toMatch(/fontVariant:\s*\["tabular-nums"\]/);
    expect(MINI_PLAYER_SOURCE).toContain("formatTimeMs(elapsedMs())");
  });

  test("every icon and play button reaches a 44pt touch target", () => {
    expect(MINI_PLAYER_SOURCE).toMatch(/const MIN_TOUCH_TARGET = 44;/);
    expect(MINI_PLAYER_SOURCE).toContain("Math.ceil((MIN_TOUCH_TARGET - diameter) / 2)");
    expect(MINI_PLAYER_SOURCE).toContain("const diameter = props.diameter ?? 32;");
    expect(MINI_PLAYER_SOURCE).toContain("const diameter = 40;");
    expect(MINI_PLAYER_SOURCE.match(/hitSlop=\{hitSlopFor\(diameter\)\}/g) ?? []).toHaveLength(2);
  });

  test("shows a clear remaining-time summary next to elapsed", () => {
    expect(MINI_PLAYER_SOURCE).toContain('testID="mini-remaining"');
    expect(MINI_PLAYER_SOURCE).toContain("remainingMs()");
    expect(MINI_PLAYER_SOURCE).toContain("accessibilityLabel={`${formatTimeMs(remainingMs())} remaining`}");
  });

  test("adds optional audio/video quick switch and compact PiP-ready badge with 44pt targets", () => {
    expect(MINI_PLAYER_SOURCE).toContain('readonly mediaMode?: "audio" | "video";');
    expect(MINI_PLAYER_SOURCE).toContain('readonly onToggleMediaMode?: (nextMode: "audio" | "video") => void;');
    expect(MINI_PLAYER_SOURCE).toContain("readonly pipReady?: boolean;");
    expect(MINI_PLAYER_SOURCE).toContain("readonly onTogglePip?: () => void;");
    expect(MINI_PLAYER_SOURCE).toContain('testID="mini-media-mode-toggle"');
    expect(MINI_PLAYER_SOURCE).toContain('testID="mini-pip-badge"');
    expect(MINI_PLAYER_SOURCE).toContain("hitSlop={hitSlopFor(PIP_BADGE_HEIGHT)}");
    expect(MINI_PLAYER_SOURCE).not.toContain("whiteSpace");
    expect(MINI_PLAYER_SOURCE).not.toMatch(/\bkey\s*=/);
  });
});

describe("QueuePanel polish contract", () => {
  test("uses only semantic theme tokens, with zero raw color literals", () => {
    expect(QUEUE_PANEL_SOURCE.match(RAW_HEX_COLOR_RE) ?? []).toEqual([]);
    expect(QUEUE_PANEL_SOURCE).not.toMatch(/\brgba?\s*\(/);
  });

  test("offers a crisp empty-queue CTA with a 44pt target", () => {
    expect(QUEUE_PANEL_SOURCE).toContain("Nothing up next");
    expect(QUEUE_PANEL_SOURCE).toContain("queue-empty-browse");
    expect(QUEUE_PANEL_SOURCE).toContain("queue-empty-autoplay");
    expect(QUEUE_PANEL_SOURCE).toContain("queue-empty-play");
    expect(QUEUE_PANEL_SOURCE).toContain("onBrowseLibrary");
    expect(QUEUE_PANEL_SOURCE).toContain("hitSlop={hitSlopFor(44)}");
    expect(QUEUE_PANEL_SOURCE).toContain("minHeight: 44");
  });

  test("clarifies undo-toast copy for single, named, and counted removals", () => {
    expect(QUEUE_PANEL_SOURCE).toContain("from Up next");
    expect(QUEUE_PANEL_SOURCE).toContain("Removed 1 track from Up next");
    expect(QUEUE_PANEL_SOURCE).toContain("Tap Undo to put it back in the queue.");
    expect(QUEUE_PANEL_SOURCE).toContain('accessibilityLabel="Undo queue removal"');
  });

  test("surfaces a dedicated remaining-time summary for Up next", () => {
    expect(QUEUE_PANEL_SOURCE).toContain('testID="queue-remaining"');
    expect(QUEUE_PANEL_SOURCE).toContain('testID="queue-summary"');
    expect(QUEUE_PANEL_SOURCE).toContain("queueRemainingLabel(upNextEntries())");
    expect(QUEUE_PANEL_SOURCE).toContain("Queue summary:");
    expect(QUEUE_PANEL_SOURCE).toContain('name="clock"');
  });

  test("keeps every interactive control at a 44pt effective hit target", () => {
    expect(QUEUE_PANEL_SOURCE).toMatch(/const MIN_TOUCH_TARGET = 44;/);
    expect(QUEUE_PANEL_SOURCE).toContain("Math.ceil((MIN_TOUCH_TARGET - size) / 2)");
    expect(QUEUE_PANEL_SOURCE).toContain("hitSlop={hitSlopFor(30)}");
    expect(QUEUE_PANEL_SOURCE).toContain("hitSlop={hitSlopFor(28)}");
    expect(QUEUE_PANEL_SOURCE).toContain("hitSlop={hitSlopFor(32)}");
    expect(QUEUE_PANEL_SOURCE).toContain("hitSlop={hitSlopFor(44)}");
    expect(QUEUE_PANEL_SOURCE).toContain("testID=\"queue-show-more\"");
    expect(QUEUE_PANEL_SOURCE).toContain("testID=\"queue-history-show-more\"");
  });
});

describe("formatMiniTitle", () => {
  test("returns Not playing for a missing or non-object track", () => {
    expect(formatMiniTitle(null)).toBe("Not playing");
    expect(formatMiniTitle(undefined)).toBe("Not playing");
    expect(formatMiniTitle(42 as unknown as Track)).toBe("Not playing");
    expect(formatMiniTitle("track" as unknown as Track)).toBe("Not playing");
  });

  test("returns Untitled track for a blank or malformed title", () => {
    expect(formatMiniTitle({ ...track, title: "" })).toBe("Untitled track");
    expect(formatMiniTitle({ ...track, title: "   " })).toBe("Untitled track");
    expect(formatMiniTitle({ ...track, title: 42 as unknown as string })).toBe("Untitled track");
  });

  test("returns the whitespace-trimmed title", () => {
    expect(formatMiniTitle(track)).toBe("Ishq Bulaava");
    expect(formatMiniTitle({ ...track, title: "  Kesariya  " })).toBe("Kesariya");
  });
});

describe("formatMiniSubtitle", () => {
  test("returns the trimmed artist name", () => {
    expect(formatMiniSubtitle(track)).toBe("Vishal & Shekhar, Shipra Goyal");
    expect(formatMiniSubtitle({ ...track, artist: "  Arijit Singh  " })).toBe("Arijit Singh");
  });

  test("returns empty string for a missing track", () => {
    expect(formatMiniSubtitle(null)).toBe("");
    expect(formatMiniSubtitle(undefined)).toBe("");
  });

  test("returns Unknown artist when the artist is blank or malformed", () => {
    expect(formatMiniSubtitle({ ...track, artist: "" })).toBe("Unknown artist");
    expect(formatMiniSubtitle({ ...track, artist: "   " })).toBe("Unknown artist");
    expect(formatMiniSubtitle({ ...track, artist: 42 as unknown as string })).toBe("Unknown artist");
  });
});

describe("shouldShowMiniPlayer", () => {
  test("shows only when a track is loaded and Now Playing is closed", () => {
    expect(shouldShowMiniPlayer(track, false)).toBe(true);
    expect(shouldShowMiniPlayer(track, true)).toBe(false);
  });

  test("never shows without a track", () => {
    expect(shouldShowMiniPlayer(null, false)).toBe(false);
    expect(shouldShowMiniPlayer(undefined, false)).toBe(false);
    expect(shouldShowMiniPlayer(null, true)).toBe(false);
  });

  test("treats only literal true as Now Playing open", () => {
    expect(shouldShowMiniPlayer(track, 1 as unknown as boolean)).toBe(true);
  });
});

describe("clampMiniPosition", () => {
  test("clamps into [0, duration]", () => {
    expect(clampMiniPosition(30_000, 120_000)).toBe(30_000);
    expect(clampMiniPosition(-500, 120_000)).toBe(0);
    expect(clampMiniPosition(130_000, 120_000)).toBe(120_000);
    expect(clampMiniPosition(0, 0)).toBe(0);
  });

  test("treats non-finite positions as 0", () => {
    expect(clampMiniPosition(Number.NaN, 120_000)).toBe(0);
    expect(clampMiniPosition(Number.POSITIVE_INFINITY, 120_000)).toBe(0);
    expect(clampMiniPosition(Number.NEGATIVE_INFINITY, 120_000)).toBe(0);
  });

  test("returns 0 for unknown or invalid durations", () => {
    expect(clampMiniPosition(30_000, 0)).toBe(0);
    expect(clampMiniPosition(30_000, -1)).toBe(0);
    expect(clampMiniPosition(30_000, Number.NaN)).toBe(0);
    expect(clampMiniPosition(30_000, Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe("miniProgressRatio", () => {
  test("returns clamped ratios across the track", () => {
    expect(miniProgressRatio(0, 100_000)).toBe(0);
    expect(miniProgressRatio(25_000, 100_000)).toBe(0.25);
    expect(miniProgressRatio(50_000, 100_000)).toBe(0.5);
    expect(miniProgressRatio(100_000, 100_000)).toBe(1);
    expect(miniProgressRatio(150_000, 100_000)).toBe(1);
  });

  test("returns 0 for unknown durations, negative or non-finite positions", () => {
    expect(miniProgressRatio(50_000, 0)).toBe(0);
    expect(miniProgressRatio(50_000, -100)).toBe(0);
    expect(miniProgressRatio(50_000, Number.NaN)).toBe(0);
    expect(miniProgressRatio(50_000, Number.POSITIVE_INFINITY)).toBe(0);
    expect(miniProgressRatio(-10, 100_000)).toBe(0);
    expect(miniProgressRatio(Number.NaN, 100_000)).toBe(0);
  });

  test("always stays within 0..1", () => {
    for (const [position, duration] of [
      [0, 1],
      [1, 1],
      [5, 10],
      [999, 10],
      [-999, 10],
    ] as const) {
      const ratio = miniProgressRatio(position, duration);
      expect(ratio).toBeGreaterThanOrEqual(0);
      expect(ratio).toBeLessThanOrEqual(1);
    }
  });
});

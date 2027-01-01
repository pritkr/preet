import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  clampVolumePercent,
  defaultMediaBadge,
  formatVolumeReadout,
  isVolumeBoosted,
  normalizeBadgeText,
} from "./stage_media";

describe("defaultMediaBadge", () => {
  test("maps song to AUDIO and video to VIDEO", () => {
    expect(defaultMediaBadge("song")).toBe("AUDIO");
    expect(defaultMediaBadge("video")).toBe("VIDEO");
  });

  test("falls back to AUDIO for unexpected modes", () => {
    expect(defaultMediaBadge("podcast" as unknown as "song")).toBe("AUDIO");
  });
});

describe("normalizeBadgeText", () => {
  test("trims surrounding whitespace", () => {
    expect(normalizeBadgeText("  142 kbps  ")).toBe("142 kbps");
    expect(normalizeBadgeText("FLAC")).toBe("FLAC");
  });

  test("returns empty string for missing or blank input", () => {
    expect(normalizeBadgeText(undefined)).toBe("");
    expect(normalizeBadgeText("")).toBe("");
    expect(normalizeBadgeText("   ")).toBe("");
    expect(normalizeBadgeText("\t\n")).toBe("");
  });

  test("returns empty string for malformed non-string input", () => {
    expect(normalizeBadgeText(42 as unknown as string)).toBe("");
    expect(normalizeBadgeText(null as unknown as string)).toBe("");
  });
});

describe("clampVolumePercent", () => {
  test("clamps into 0..200 and rounds whole percentages", () => {
    expect(clampVolumePercent(0)).toBe(0);
    expect(clampVolumePercent(55)).toBe(55);
    expect(clampVolumePercent(100)).toBe(100);
    expect(clampVolumePercent(200)).toBe(200);
    expect(clampVolumePercent(54.6)).toBe(55);
  });

  test("clamps out-of-range values", () => {
    expect(clampVolumePercent(-20)).toBe(0);
    expect(clampVolumePercent(250)).toBe(200);
  });

  test("treats non-finite values as 100", () => {
    expect(clampVolumePercent(Number.NaN)).toBe(100);
    expect(clampVolumePercent(Number.POSITIVE_INFINITY)).toBe(100);
    expect(clampVolumePercent(Number.NEGATIVE_INFINITY)).toBe(100);
  });
});

describe("formatVolumeReadout", () => {
  test("returns Muted whenever muted, regardless of volume", () => {
    expect(formatVolumeReadout(0, true)).toBe("Muted");
    expect(formatVolumeReadout(140, true)).toBe("Muted");
  });

  test("returns a clamped percentage readout when unmuted", () => {
    expect(formatVolumeReadout(0, false)).toBe("0%");
    expect(formatVolumeReadout(65, false)).toBe("65%");
    expect(formatVolumeReadout(200, false)).toBe("200%");
    expect(formatVolumeReadout(310, false)).toBe("200%");
    expect(formatVolumeReadout(-5, false)).toBe("0%");
    expect(formatVolumeReadout(Number.NaN, false)).toBe("100%");
  });
});

describe("isVolumeBoosted", () => {
  test("is true only when unmuted and strictly above 100", () => {
    expect(isVolumeBoosted(101, false)).toBe(true);
    expect(isVolumeBoosted(200, false)).toBe(true);
  });

  test("is false at or below 100, when muted, or for malformed input", () => {
    expect(isVolumeBoosted(100, false)).toBe(false);
    expect(isVolumeBoosted(80, false)).toBe(false);
    expect(isVolumeBoosted(150, true)).toBe(false);
    expect(isVolumeBoosted(Number.NaN, false)).toBe(false);
    expect(isVolumeBoosted(Number.POSITIVE_INFINITY, false)).toBe(false);
    expect(isVolumeBoosted("150" as unknown as number, false)).toBe(false);
  });
});

describe("stage_media module contracts", () => {
  test("stays headless: no nsh imports, no raw colors, no glass/blur, no lit_chars", () => {
    const src = readFileSync(join(import.meta.dir, "stage_media.ts"), "utf8");
    expect(src).not.toMatch(/from\s*["']nsh/);
    expect(src).not.toContain("lit_chars");
    expect(src).not.toMatch(/\bglassProps\s*\(/);
    expect(src).not.toContain("backdropFilter:");
    expect(src).not.toContain("glassEffect:");
    expect(src.match(/#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/g) ?? []).toEqual([]);
  });

  test("media badges are non-empty uppercase labels for every mode", () => {
    for (const mode of ["song", "video"] as const) {
      const badge = defaultMediaBadge(mode);
      expect(badge.length).toBeGreaterThan(0);
      expect(badge).toBe(badge.toUpperCase());
    }
    expect(defaultMediaBadge("song")).not.toBe(defaultMediaBadge("video"));
  });

  test("normalizeBadgeText keeps internal spacing and rejects control-only whitespace", () => {
    expect(normalizeBadgeText("  142   kbps ")).toBe("142   kbps");
    expect(normalizeBadgeText("\r\n\t")).toBe("");
    expect(normalizeBadgeText("  FLAC  ")).not.toBe("");
  });

  test("clampVolumePercent rounds at the bounds and treats malformed input as unity", () => {
    expect(clampVolumePercent(199.5)).toBe(200);
    expect(clampVolumePercent(200.4)).toBe(200);
    expect(clampVolumePercent(-0.4)).toBe(0);
    expect(clampVolumePercent("150" as unknown as number)).toBe(100);
    expect(clampVolumePercent(undefined as unknown as number)).toBe(100);
  });

  test("formatVolumeReadout is muted-first and clamps malformed percentages", () => {
    expect(formatVolumeReadout(Number.NaN, true)).toBe("Muted");
    expect(formatVolumeReadout(Number.NaN, false)).toBe("100%");
    expect(formatVolumeReadout("150" as unknown as number, false)).toBe("100%");
    expect(formatVolumeReadout(Number.POSITIVE_INFINITY, false)).toBe("100%");
  });

  test("isVolumeBoosted never throws for malformed inputs", () => {
    expect(isVolumeBoosted(null as unknown as number, false)).toBe(false);
    expect(isVolumeBoosted(undefined as unknown as number, false)).toBe(false);
    expect(isVolumeBoosted(200.1, false)).toBe(true);
  });
});

describe("Wave 7 Lane 3 stage, media badge, and queue polish contracts", () => {
  test("NowPlayingStage enforces >=44pt touch targets, stable tabs, and zero whiteSpace", () => {
    const src = readFileSync(join(import.meta.dir, "NowPlayingStage.tsx"), "utf8");
    expect(src).toContain('testID="now-playing-tab-lyrics"');
    expect(src).toContain('testID="now-playing-tab-queue"');
    expect(src).toContain('testID="now-playing-tab-related"');
    expect(src).toContain("minHeight: 44, minWidth: 72");
    expect(src).toContain("flexShrink: 0");
    expect(src).toContain("width: 44, height: 44, borderRadius: 22");
    expect(src).not.toContain("whiteSpace");
    expect(src).not.toMatch(/#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/);
  });

  test("StageMediaPane renders live-stream and video-mode badges with >=44pt controls", () => {
    const src = readFileSync(join(import.meta.dir, "StageMediaPane.tsx"), "utf8");
    expect(src).toContain("readonly isLive?: boolean;");
    expect(src).toContain('testID="stage-live-badge"');
    expect(src).toContain('testID="stage-video-mode-badge"');
    expect(src).toContain('label="LIVE"');
    expect(src).toContain("width: 44,\n            height: 44,");
    expect(src).not.toContain("whiteSpace");
    expect(src).not.toContain("backdropFilter:");
    expect(src).not.toContain("glassEffect:");
  });

  test("QueuePanel exposes tabular numbering, empty/loading states, and zero blur", () => {
    const src = readFileSync(join(import.meta.dir, "QueuePanel.tsx"), "utf8");
    expect(src).toContain("readonly loading?: boolean;");
    expect(src).toContain('testID="queue-empty-state"');
    expect(src).toContain('testID="queue-loading-state"');
    expect(src).toContain('fontVariant: ["tabular-nums"]');
    expect(src).toContain("width: 26");
    expect(src).toContain("queue-move-up-");
    expect(src).toContain("queue-move-down-");
    expect(src).toContain("queue-remove-");
    expect(src).not.toContain("whiteSpace");
    expect(src).not.toContain("backdropFilter:");
    expect(src).not.toContain("glassEffect:");
    expect(src).not.toMatch(/\bglassProps\s*\(/);
  });
});


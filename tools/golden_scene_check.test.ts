import { describe, expect, test } from "bun:test";
import {
  checkDesktopViewportBounds,
  checkInkRampContrast,
  runGoldenSceneCheck,
  scanForLitChars,
  scanForRawHex,
} from "./golden_scene_check";

describe("golden_scene_check", () => {
  test("passes full repository themes, palettes, screens, and desktop viewports", async () => {
    const report = await runGoldenSceneCheck(".");
    expect(report.ok).toBe(true);
    expect(report.mode).toContain("static/contract");
    expect(report.canonical_themes_checked).toBe(4);
    expect(report.community_themes_checked).toBe(6);
    expect(report.editorial_palettes_checked).toBe(6);
    expect(report.viewports_checked).toBe(3);
    expect(report.violations).toEqual([]);
  });

  test("rejects low-contrast InkRamp colors below 4.5:1", () => {
    const bad = checkInkRampContrast(
      "bad-theme",
      "dark",
      {
        active: "#FFF9F1",
        near: "#E3DED7",
        middle: "#CBC7C2",
        distant: "#555555",
      },
      0.06,
    );
    expect(bad.length).toBeGreaterThan(0);
    expect(bad[0]).toContain("ink.distant");
  });

  test("rejects lit_chars identifier and raw hex literals", () => {
    const litViolations = scanForLitChars("let x = line.lit_chars;", "mock_lyrics.blood");
    expect(litViolations.length).toBe(1);
    expect(scanForLitChars("// no lit_chars allowed", "mock_lyrics.blood")).toEqual([]);

    const hexViolations = scanForRawHex('let bg = "#121315";', "mock_screen.blood");
    expect(hexViolations.length).toBe(1);
  });

  test("rejects overflowing viewport geometry", () => {
    const bad = checkDesktopViewportBounds(
      { name: "tiny", width: 400, height: 300 },
      { sidebar_width_dp: 232, sidebar_rail_width_dp: 72, top_bar_height_dp: 64, dock_height_dp: 84 },
    );
    expect(bad.length).toBe(2);
  });
});

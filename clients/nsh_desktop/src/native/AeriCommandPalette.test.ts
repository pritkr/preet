import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const source = readFileSync(
  join(import.meta.dir, "AeriCommandPalette.tsx"),
  "utf8",
);

describe("AeriCommandPalette static contract", () => {
  test("source is present and non-trivial", () => {
    expect(source.length).toBeGreaterThan(1000);
    expect(source).toContain("export function AeriCommandPalette");
    expect(source).toContain("CommandEntry");
  });

  test("uses testID (never testId typo)", () => {
    expect(source).not.toMatch(/\btestId\b/);
    expect(source).not.toMatch(/\btestid\b/);
    expect(source).not.toMatch(/\btest_id\b/);
    const ids = source.match(/\btestID=/g) ?? [];
    expect(ids.length).toBeGreaterThanOrEqual(2);
    expect(source).toContain('testID="aeri-command-palette-backdrop"');
    expect(source).toContain('testID="aeri-command-palette-card"');
  });

  test("uses <Command placeholder= (never searchPlaceholder=)", () => {
    expect(source).not.toMatch(/\bsearchPlaceholder\s*=/);
    expect(source).toMatch(/<Command\b/);
    const commandBlock = source.slice(source.indexOf("<Command"));
    expect(commandBlock).toMatch(/\bplaceholder\s*=\s*"/);
    expect(commandBlock).toContain('placeholder="Jump to screen, theme, background, or action..."');
  });

  test("contains zero raw hex color literals", () => {
    const hex = source.match(/#(?:[0-9a-fA-F]{3,8})\b/g) ?? [];
    expect(hex).toEqual([]);
  });

  test("contains zero backdropFilter or blur( usage", () => {
    expect(source).not.toMatch(/\bbackdropFilter\b/);
    expect(source).not.toMatch(/\bbackdrop-filter\b/);
    expect(source).not.toMatch(/\bblur\s*\(/);
  });

  test("contains zero N40 excluded tokens", () => {
    for (const token of ["listenbrainz", "last.fm", "lastfm", "discord"]) {
      expect(source.toLowerCase()).not.toContain(token);
    }
  });

  test("contains zero lit_chars", () => {
    expect(source).not.toContain("lit_chars");
  });
});

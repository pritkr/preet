import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const CHROME_COMPONENTS = [
  { relPath: "shell/SidebarNav.tsx", name: "SidebarNav" },
  { relPath: "shell/TopBar.tsx", name: "TopBar" },
  { relPath: "shell/FloatingDock.tsx", name: "FloatingDock" },
  { relPath: "browse/SearchView.tsx", name: "SearchView" },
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

function loadComponent(relPath: string): { raw: string; code: string } {
  const raw = readFileSync(join(import.meta.dir, relPath), "utf8");
  return { raw, code: stripComments(raw) };
}

describe("NSH native shell/browse chrome static contract", () => {
  for (const { relPath, name } of CHROME_COMPONENTS) {
    describe(relPath, () => {
      const { raw, code } = loadComponent(relPath);

      test("source is present and non-trivial", () => {
        expect(raw.length).toBeGreaterThan(500);
      });

      test(`exports ${name}Props interface and ${name} component`, () => {
        expect(code).toMatch(new RegExp(`\\bexport\\s+interface\\s+${name}Props\\b`));
        expect(code).toMatch(new RegExp(`\\bexport\\s+function\\s+${name}\\s*\\(`));
      });

      test("contains zero raw hex color literals (#rgb, #rrggbb, #rrggbbaa)", () => {
        const matches = code.match(HEX_COLOR_RE) ?? [];
        expect(matches).toEqual([]);
      });

      test("contains zero N40 excluded tokens", () => {
        const lower = raw.toLowerCase();
        for (const token of N40_EXCLUDED_TOKENS) {
          expect(lower).not.toContain(token);
        }
      });

      test("contains zero React key={ props, zero alt= props, and zero contentStyle= props", () => {
        expect(code).not.toMatch(/\bkey\s*=\s*\{/);
        expect(code).not.toMatch(/\balt\s*=/);
        expect(code).not.toMatch(/\bcontentStyle\s*=/);
      });

      test("uses numberOfLines only inside style objects (never as a JSX prop)", () => {
        expect(code).not.toMatch(/\bnumberOfLines\s*=/);
      });
    });
  }

  test("SidebarNav declares desktop windowDrag true/false zones", () => {
    const { code } = loadComponent("shell/SidebarNav.tsx");
    expect(code).toContain("desktop={{ windowDrag: true }}");
    expect(code).toContain("desktop={{ windowDrag: false }}");
  });

  test("TopBar declares desktop windowDrag true/false zones and reserves update slot dimensions", () => {
    const { code } = loadComponent("shell/TopBar.tsx");
    expect(code).toContain("desktop={{ windowDrag: true }}");
    expect(code).toContain("desktop={{ windowDrag: false }}");
    expect(code).toContain("PREET_LAYOUT_METRICS.updateSlotWidthDp");
    expect(code).toContain("PREET_LAYOUT_METRICS.updateSlotHeightDp");
  });

  test("FloatingDock uses glassProps once with Dock surface and radius 22", () => {
    const { code } = loadComponent("shell/FloatingDock.tsx");
    const calls = code.match(/\bglassProps\s*\(/g) ?? [];
    expect(calls).toHaveLength(1);
    expect(code).toContain("const t = props.theme;");
    expect(code).toMatch(/glassProps\(\s*(?:theme|t)\s*,\s*"Dock"\s*,\s*22\b/);
  });

  test("SearchView uses zero blur/glass in rows and cards", () => {
    const { code } = loadComponent("browse/SearchView.tsx");
    expect(code.match(/\bglassProps\s*\(/g) ?? []).toEqual([]);
    expect(code).not.toMatch(/\bbackdropFilter\s*:/);
    expect(code).not.toMatch(/\bbackdrop-filter\s*:/);
    expect(code).not.toMatch(/\bglassEffect\s*:/);
  });
});

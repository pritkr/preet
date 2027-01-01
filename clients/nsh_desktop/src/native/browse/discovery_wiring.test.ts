import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  SEARCH_FILTERS,
  SEARCH_SORTS,
  TRENDING_CATEGORIES,
  TRENDING_REGIONS,
} from "../../api/discovery";

const VIEWS = [
  { name: "SearchView.tsx", file: "SearchView.tsx" },
  { name: "BrowseExploreView.tsx", file: "BrowseExploreView.tsx" },
  { name: "ShortsView.tsx", file: "ShortsView.tsx" },
] as const;

function readView(file: string): string {
  return readFileSync(join(import.meta.dir, file), "utf8");
}

function nonEachKeyProps(source: string): string[] {
  const matches: string[] = [];
  for (const line of source.split("\n")) {
    if (!/\bkey\s*=/.test(line)) continue;
    // NSH uses `<Each of={...} key={...}>`; React element `key=` props are forbidden.
    if (line.includes("<Each")) continue;
    // Also allow multiline `<Each\n ...\n key={...}>`.
    matches.push(line.trim());
  }
  return matches;
}

describe("Wave 4 Lane 6 discovery wiring contracts", () => {
  for (const view of VIEWS) {
    const source = readView(view.file);

    test(`${view.name} imports from api/discovery`, () => {
      expect(source).toContain('from "../../api/discovery"');
    });

    test(`${view.name} has zero raw hex color literals`, () => {
      expect(source).not.toMatch(/['"]#[0-9a-fA-F]{3,8}['"]/);
      expect(source).not.toMatch(/parseColorToRgba\(\s*['"]#/);
    });

    test(`${view.name} has zero blur styles`, () => {
      expect(source).not.toMatch(/\b(?:backdropBlur|blurRadius|blurDp)\s*[:=]/);
      expect(source).not.toMatch(/\bblur\s*:/);
    });

    test(`${view.name} has zero React key props on JSX elements`, () => {
      // Check every tag containing `key=` is an `<Each` tag.
      const tagMatches = source.match(/<[A-Za-z][A-Za-z0-9_]*[^>]*\bkey=/g) ?? [];
      for (const tag of tagMatches) {
        expect(tag.startsWith("<Each")).toBe(true);
      }
      // Sanity check the helper line scanner only encounters `<Each` multiline props.
      const suspicious = nonEachKeyProps(source).filter((line) => line.startsWith("<"));
      expect(suspicious).toEqual([]);
    });
  }

  test("SearchView wires 8x4 filter/sort chips, encodeSearchParams, live badges, and >=44pt targets", () => {
    const source = readView("SearchView.tsx");
    expect(SEARCH_FILTERS).toHaveLength(8);
    expect(SEARCH_SORTS).toHaveLength(4);
    expect(source).toContain("SEARCH_FILTERS");
    expect(source).toContain("SEARCH_SORTS");
    expect(source).toContain("encodeSearchParams");
    expect(source).toContain("normalizeSearchFilter");
    expect(source).toContain("normalizeSearchSort");
    expect(source).toContain("onSearchParamsChange");
    expect(source).toContain("resolveLiveStreamStatus");
    expect(source).toContain("LIVE · ");
    expect(source).toContain("UPCOMING");
    expect(source).not.toContain("width: 36,");
  });

  test("BrowseExploreView wires 12-region GL selector, 7 categories, prefs persistence, and live badges", () => {
    const source = readView("BrowseExploreView.tsx");
    expect(TRENDING_REGIONS.length).toBeGreaterThanOrEqual(12);
    expect(TRENDING_CATEGORIES).toHaveLength(7);
    expect(source).toContain("TRENDING_REGIONS");
    expect(source).toContain("TRENDING_CATEGORIES");
    expect(source).toContain("loadTrendingPreferences");
    expect(source).toContain("saveTrendingPreferences");
    expect(source).toContain("normalizeRegionCode");
    expect(source).toContain("normalizeTrendingCategory");
    expect(source).toContain("trendingStorage");
    expect(source).toContain("resolveLiveStreamStatus");
    expect(source).toContain("LIVE · ");
    expect(source).toContain("UPCOMING");
    expect(source).toContain('testID="explore-open-shorts"');
  });

  test("ShortsView wires parseShortsResponse, live viewer badge, and opt-in toggle", () => {
    const source = readView("ShortsView.tsx");
    expect(source).toContain("parseShortsResponse");
    expect(source).toContain("shortsItemsFromPayload");
    expect(source).toContain("shortsItemsFromDiscovery");
    expect(source).toContain('testID="shorts-opt-in"');
    expect(source).toContain('testID="shorts-hide-toggle"');
    expect(source).toContain('testID="shorts-live-badge"');
    expect(source).toContain("LIVE · ${views}");
  });
});

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const NATIVE_DIR = import.meta.dir;

type CoreView = {
  readonly relPath: string;
  readonly surface: "shell" | "browse" | "library" | "player" | "palette";
  /** Module supplying the focus-ring token chain when the view itself delegates focus styles. */
  readonly focusTokenSource?: string;
};

const CORE_VIEWS: readonly CoreView[] = [
  { relPath: "shell/SidebarNav.tsx", surface: "shell" },
  { relPath: "shell/TopBar.tsx", surface: "shell" },
  { relPath: "shell/FloatingDock.tsx", surface: "shell" },
  { relPath: "shell/BottomNavBar.tsx", surface: "shell" },
  { relPath: "browse/HomeView.tsx", surface: "browse" },
  { relPath: "browse/SearchView.tsx", surface: "browse" },
  { relPath: "browse/CollectionDetailView.tsx", surface: "browse" },
  { relPath: "browse/TrackCard.tsx", surface: "browse" },
  { relPath: "browse/BrowseExploreView.tsx", surface: "browse" },
  { relPath: "browse/BrowsePrimitives.tsx", surface: "browse" },
  {
    relPath: "library/LibraryView.tsx",
    surface: "library",
    focusTokenSource: "browse/BrowsePrimitives.tsx",
  },
  { relPath: "player/TransportBar.tsx", surface: "player" },
  {
    relPath: "player/NowPlayingStage.tsx",
    surface: "player",
    focusTokenSource: "player/StageLyricsControls.tsx",
  },
  { relPath: "player/LyricsPanel.tsx", surface: "player" },
  { relPath: "player/QueuePanel.tsx", surface: "player" },
  { relPath: "player/MiniPlayer.tsx", surface: "player" },
  { relPath: "player/StageMediaPane.tsx", surface: "player" },
  { relPath: "player/OutputDevicesPopup.tsx", surface: "player" },
  { relPath: "player/StageLyricsControls.tsx", surface: "player" },
  { relPath: "palette/CommandPalette.tsx", surface: "palette" },
] as const;

const INTERACTIVE_ROLES = ["button", "tab", "switch", "menuitem"] as const;
const INTERACTIVE_ROLE_TAG_RE = /\brole\s*=\s*["'](button|tab|switch|menuitem)["']/;

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
}

function loadView(relPath: string): { raw: string; code: string } {
  const raw = readFileSync(join(NATIVE_DIR, relPath), "utf8");
  return { raw, code: stripComments(raw) };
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

function hasFocusToken(relPath: string): boolean {
  const { code } = loadView(relPath);
  return code.includes("tokens.focus");
}

function hasAccessibilityLabelProp(tag: string): boolean {
  const match = tag.match(/\baccessibilityLabel\s*=\s*("([^"]*)"|\{([^}]*)\})/);
  if (!match) return false;
  const literal = match[2];
  if (literal !== undefined) return literal.trim().length > 0;
  const expression = (match[3] ?? "").trim();
  return expression.length > 0;
}

describe("Preet desktop static accessibility contract", () => {
  for (const view of CORE_VIEWS) {
    describe(view.relPath, () => {
      const { raw, code } = loadView(view.relPath);

      test("source is present and non-trivial", () => {
        expect(raw.length).toBeGreaterThan(400);
      });

      test("declares accessibilityLabel for assistive technology", () => {
        expect(code).toMatch(/\baccessibilityLabel\s*=/);
        expect(code).toMatch(/\baccessibilityLabel\s*=\s*(?:"[^"\n]+"|\{[^}\n]+\})/);
        expect(code).not.toMatch(/\baccessibilityLabel\s*=\s*""/);
      });

      test("declares focusVisibleStyle for keyboard focus visibility", () => {
        expect(code).toMatch(/\bfocusVisibleStyle\s*[:=]/);
        expect(code).toMatch(/\bfocusVisibleStyle\s*[:=]\s*\{?/);
      });

      test("reachable focus ring resolves to the semantic focus token", () => {
        const source = view.focusTokenSource ?? view.relPath;
        expect(hasFocusToken(source)).toBe(true);
      });

      test("contains zero lit_chars lyric splitting", () => {
        expect(code).not.toMatch(/\blit_chars\b/);
      });

      test("every interactive role tag carries a non-empty accessibilityLabel", () => {
        const tags = openingTags(code);
        expect(tags.length).toBeGreaterThan(0);
        for (const tag of tags) {
          if (!INTERACTIVE_ROLE_TAG_RE.test(tag)) continue;
          expect(hasAccessibilityLabelProp(tag)).toBe(true);
        }
      });
    });
  }

  test("core shell, browse, library, player, and palette surfaces are all covered", () => {
    const surfaces = new Set(CORE_VIEWS.map((view) => view.surface));
    for (const surface of ["shell", "browse", "library", "player", "palette"] as const) {
      expect(surfaces.has(surface)).toBe(true);
    }
    for (const relPath of CORE_VIEWS.map((view) => view.relPath)) {
      expect(relPath.endsWith(".tsx")).toBe(true);
      const { code } = loadView(relPath);
      expect(INTERACTIVE_ROLES.some((role) => code.includes(`role="${role}"`))).toBe(true);
    }
  });

  test("interactive tags across all core views include no unlabelled controls and no lit_chars props", () => {
    let interactiveTagCount = 0;
    for (const view of CORE_VIEWS) {
      const { code } = loadView(view.relPath);
      expect(code).not.toMatch(/\blit_chars\b/);
      for (const tag of openingTags(code)) {
        if (!INTERACTIVE_ROLE_TAG_RE.test(tag)) continue;
        interactiveTagCount++;
        expect(hasAccessibilityLabelProp(tag)).toBe(true);
      }
    }
    expect(interactiveTagCount).toBeGreaterThan(CORE_VIEWS.length);
  });
});

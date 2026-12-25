#!/usr/bin/env bun
import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  NATIVE_UI_DIR,
  RAW_HEX_FILES,
  listNativeUiFiles,
  scanNoRawHex,
  scanRepo,
  stripComments,
  stripTestSections,
} from "./check_no_raw_hex";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function tempRepo(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "raw-hex-"));
  roots.push(root);
  for (const [name, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, name)), { recursive: true });
    await writeFile(join(root, name), content);
  }
  return root;
}

describe("raw hex color guard", () => {
  test("accepts semantic tokens and non-color syntax", () => {
    const rust = [
      'pub const TOKEN_ROW_BG: &str = "surface";',
      "#[derive(Clone, Copy, Debug, PartialEq)]",
      "pub struct Row { pub bg: Rgb, pub ink: Rgb }",
      "let color = palette.ink.active;",
    ].join("\n");
    expect(scanNoRawHex(rust, "ui_shell.rs")).toEqual([]);
    const blood = [
      "namespace preet_blood_ui;",
      "pub fn build() -> TrackRowModel {",
      "  TrackRowModel { title_color: palette.ink.active, accent_color: palette.accent_vivid }",
      "}",
    ].join("\n");
    expect(scanNoRawHex(blood, "components.blood")).toEqual([]);
  });

  test("detects #RGB, #RRGGBB and #RRGGBBAA literals with line numbers", () => {
    const text = [
      'let a = "#fff";',
      'let b = "#1a2b3c"; // trailing',
      'let c = "#112233aa";',
      'let d = ("#FFF", "#A1b2C3")',
    ].join("\n");
    const hits = scanNoRawHex(text, "x.rs");
    expect(hits).toEqual([
      { file: "x.rs", line: 1, literal: "#fff" },
      { file: "x.rs", line: 2, literal: "#1a2b3c" },
      { file: "x.rs", line: 3, literal: "#112233aa" },
      { file: "x.rs", line: 4, literal: "#FFF" },
      { file: "x.rs", line: 4, literal: "#A1b2C3" },
    ]);
  });

  test("ignores hex-like text in line, doc, and block comments while preserving lines", () => {
    const text = [
      "// #fff",
      "/// #1a2b3c",
      "//! #112233aa",
      "/* #fff",
      "   #1a2b3c */",
      'let clean = "surface"; // #abcdef',
      "/* outer /* nested #fff */ still #123456 */",
      'let raw = "#00ff00";',
    ].join("\n");
    expect(scanNoRawHex(text, "x.rs")).toEqual([
      { file: "x.rs", line: 8, literal: "#00ff00" },
    ]);
    expect(stripComments(text).split("\n")).toHaveLength(8);
  });

  test("ignores hex-like runs inside non-color identifiers and malformed lengths", () => {
    const text = [
      "#define COLOR 1",
      "#fade",
      "#12345",
      "#1234567",
      "#fffZ",
      "prefix#fff",
      "#ggg",
      'url = "page#add"',
    ].join("\n");
    expect(scanNoRawHex(text, "x.blood")).toEqual([]);
  });

  test("skips Rust cfg(test) and mod tests sections only", () => {
    const text = [
      'pub const TOKEN: &str = "surface";',
      "#[cfg(test)]",
      "mod tests {",
      "    #[test]",
      "    fn raw() {",
      '        assert_eq!("#fff", "#1a2b3c");',
      "    }",
      "}",
      'mod tests { fn nested() { let _ = "#112233aa"; } }',
      'pub fn after() { let bad = "#abc"; }',
    ].join("\n");
    expect(scanNoRawHex(text, "ui_shell.rs")).toEqual([
      { file: "ui_shell.rs", line: 10, literal: "#abc" },
    ]);
    // Non-Rust files must not have test-section skipping applied.
    expect(scanNoRawHex(text, "ui.blood")).toHaveLength(4);
    expect(stripTestSections('#[cfg(test)]\nmod tests {\n let _ = "#fff";\n}', "x.rs")).not.toContain("#fff");
  });

  test("scanRepo reports clean real repo UI files", async () => {
    const repoRoot = join(import.meta.dir, "..");
    expect(RAW_HEX_FILES).toHaveLength(4);
    expect(await scanRepo(repoRoot)).toEqual([]);
  });

  test("scanRepo reports violations in owned UI files under a root", async () => {
    const root = await tempRepo({
      [RAW_HEX_FILES[0]]: 'pub const TOKEN: &str = "surface";\nlet raw = "#fff";\n',
      [RAW_HEX_FILES[1]]: "// clean\npub const X: u8 = 1;\n",
      [RAW_HEX_FILES[2]]: "namespace preet_blood_ui;\n// #1a2b3c\n",
      [RAW_HEX_FILES[3]]: 'let raw = "#112233aa";\n',
    });
    expect(await scanRepo(root)).toEqual([
      { file: join(root, RAW_HEX_FILES[0]), line: 2, literal: "#fff" },
      { file: join(root, RAW_HEX_FILES[3]), line: 1, literal: "#112233aa" },
    ]);
  });

  test("native dir discovery scans .ts/.tsx files and skips .nsh/ and *.test.*", async () => {
    const root = await tempRepo({
      [RAW_HEX_FILES[0]]: "// clean\n",
      [RAW_HEX_FILES[1]]: "// clean\n",
      [RAW_HEX_FILES[2]]: "// clean\n",
      [RAW_HEX_FILES[3]]: "// clean\n",
      [`${NATIVE_UI_DIR}/library/LibraryView.tsx`]: 'export const c = "#112233";\n',
      [`${NATIVE_UI_DIR}/icons/PreetIcons.tsx`]: 'export const ok = "token.ink";\n',
      [`${NATIVE_UI_DIR}/shell/helpers.ts`]: 'export const h = "#abc";\n',
      [`${NATIVE_UI_DIR}/shell/.nsh/types/os.d.ts`]: 'export const ignored = "#fff";\n',
      [`${NATIVE_UI_DIR}/shell/helpers.test.ts`]: 'export const ignored = "#deadbe";\n',
      [`${NATIVE_UI_DIR}/library/LibraryView.test.tsx`]: 'export const ignored = "#000000ff";\n',
      [`${NATIVE_UI_DIR}/notes.md`]: "#fff\n",
    });
    expect(await listNativeUiFiles(root)).toEqual([
      join(NATIVE_UI_DIR, "icons/PreetIcons.tsx"),
      join(NATIVE_UI_DIR, "library/LibraryView.tsx"),
      join(NATIVE_UI_DIR, "shell/helpers.ts"),
    ]);
    expect(await scanRepo(root)).toEqual([
      { file: join(root, NATIVE_UI_DIR, "library/LibraryView.tsx"), line: 1, literal: "#112233" },
      { file: join(root, NATIVE_UI_DIR, "shell/helpers.ts"), line: 1, literal: "#abc" },
    ]);
  });
});

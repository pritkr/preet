#!/usr/bin/env bun
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  checkNshDesktop,
  EXCLUDED_TOKENS,
  LEGACY_MODULES,
  NATIVE_APP_MAX_LOC,
  stripComments,
} from "./check_nsh_desktop";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const CLEAN_TSCONFIG = JSON.stringify(
  {
    extends: "./.nsh/tsconfig.json",
    compilerOptions: { strict: true, noEmit: true },
    include: ["NativeApp.tsx", "src/native/**/*.ts", "src/native/**/*.tsx"],
  },
  null,
  2,
);

const CLEAN_NATIVE_APP = [
  'import { View } from "nsh";',
  'import { ContextMenu } from "nsh/base";',
  "export function NativeApp() {",
  "  return (",
  "    <View",
  '      testID="root"',
  "      desktop={{ windowDrag: true }}",
  "      style={{ backgroundColor: theme.tokens.foundation }}",
  "    >",
  '      <ContextMenu testID="menu" />',
  "    </View>",
  "  );",
  "}",
].join("\n");

const CLEAN_PALETTE = [
  'import { Command } from "nsh/base";',
  "export function AeriCommandPalette() {",
  '  return <Command placeholder="Search Preet" testID="palette" />;',
  "}",
].join("\n");

const CLEAN_TEST_FILE = [
  'expect(source).not.toMatch(/\\btestId\\b/);',
  'expect(source).not.toMatch(/\\bsearchPlaceholder\\s*=/);',
  'const forbidden = ["listenbrainz", "last.fm", "lastfm", "discord_rpc"];',
  'const hex = "#ff00aa";',
  'const chars = "lit_chars";',
].join("\n");

const CLEAN_NATIVE_APP_LINES = CLEAN_NATIVE_APP.split("\n").length;

/** Pads the clean NativeApp fixture with comment lines to an exact line count. */
function nativeAppWithLines(total: number): string {
  const padding = total - CLEAN_NATIVE_APP_LINES;
  if (padding <= 0) return CLEAN_NATIVE_APP;
  return [CLEAN_NATIVE_APP, ...Array.from({ length: padding }, () => "// padding")].join("\n");
}

async function tempRepo(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "nsh-desktop-"));
  roots.push(root);
  for (const [name, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, name)), { recursive: true });
    await writeFile(join(root, name), content);
  }
  return root;
}

function cleanRepo(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    "clients/nsh_desktop/tsconfig.json": CLEAN_TSCONFIG,
    "clients/nsh_desktop/NativeApp.tsx": CLEAN_NATIVE_APP,
    "clients/nsh_desktop/src/native/AeriCommandPalette.tsx": CLEAN_PALETTE,
    "clients/nsh_desktop/src/native/AeriCommandPalette.test.ts": CLEAN_TEST_FILE,
    ...overrides,
  };
}

describe("stripComments", () => {
  test("blanks comments but preserves strings and line numbers", () => {
    const text = 'const a = "te//st"; // comment\n/* block */ const b = "#fff";';
    const out = stripComments(text);
    expect(out.split("\n")).toHaveLength(2);
    expect(out).toContain('"te//st"');
    expect(out).toContain('"#fff"');
    expect(out).not.toContain("comment");
    expect(out).not.toContain("block");
  });
});

describe("checkNshDesktop — clean fixtures", () => {
  test("passes a clean desktop tree", async () => {
    const root = await tempRepo(cleanRepo());
    const result = await checkNshDesktop(root);
    expect(result).toEqual({ ok: true, errors: [] });
  });

  test("ignores forbidden patterns in *.test.ts* files", async () => {
    const root = await tempRepo(cleanRepo());
    expect((await checkNshDesktop(root)).ok).toBe(true);
  });

  test("ignores forbidden patterns inside comments", async () => {
    const root = await tempRepo(
      cleanRepo({
        "clients/nsh_desktop/NativeApp.tsx": [
          "// macos={{ windowDrag: true }} testId= #ff00aa lit_chars listenbrainz",
          "/* <ContextMenu contentStyle={{}} /> <Command searchPlaceholder=\"x\" /> */",
          CLEAN_NATIVE_APP,
        ].join("\n"),
      }),
    );
    expect((await checkNshDesktop(root)).ok).toBe(true);
  });
});

describe("checkNshDesktop — failing fixtures", () => {
  test("1. tsconfig not extending ./.nsh/tsconfig.json", async () => {
    const root = await tempRepo(
      cleanRepo({
        "clients/nsh_desktop/tsconfig.json": JSON.stringify({ extends: "./tsconfig.base.json" }),
      }),
    );
    const result = await checkNshDesktop(root);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes("tsconfig.json") && e.includes("./.nsh/tsconfig.json"))).toBe(true);
  });

  test("1b. missing tsconfig.json", async () => {
    const files = cleanRepo();
    delete files["clients/nsh_desktop/tsconfig.json"];
    const root = await tempRepo(files);
    const result = await checkNshDesktop(root);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes("tsconfig.json"))).toBe(true);
  });

  test("2. macos={{ windowDrag }} is rejected, in NativeApp and src/native", async () => {
    const root = await tempRepo(
      cleanRepo({
        "clients/nsh_desktop/NativeApp.tsx": CLEAN_NATIVE_APP.replace(
          "desktop={{ windowDrag: true }}",
          "macos={{ windowDrag: true }}",
        ),
        "clients/nsh_desktop/src/native/Chrome.tsx": "export const x = <View macos={{ ...windowDrag }} />;\n",
      }),
    );
    const result = await checkNshDesktop(root);
    expect(result.ok).toBe(false);
    expect(result.errors).toHaveLength(2);
    expect(result.errors[0]).toContain("NativeApp.tsx");
    expect(result.errors[0]).toContain("desktop={{");
    expect(result.errors[1]).toContain("src/native/Chrome.tsx");
  });

  test("3a. contentStyle= on <ContextMenu> is rejected", async () => {
    const root = await tempRepo(
      cleanRepo({
        "clients/nsh_desktop/src/native/Menu.tsx": [
          "export const x = (",
          '  <ContextMenu contentStyle={{ padding: 4 }} testID="menu" />',
          ");",
        ].join("\n"),
      }),
    );
    const result = await checkNshDesktop(root);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes("ContextMenu") && e.includes("contentStyle"))).toBe(true);
  });

  test("3b. searchPlaceholder= on <Command> is rejected", async () => {
    const root = await tempRepo(
      cleanRepo({
        "clients/nsh_desktop/src/native/AeriCommandPalette.tsx": CLEAN_PALETTE.replace(
          'placeholder="Search Preet"',
          'searchPlaceholder="Search Preet"',
        ),
      }),
    );
    const result = await checkNshDesktop(root);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes("Command") && e.includes("searchPlaceholder"))).toBe(true);
  });

  test("3c. testId= typo is rejected", async () => {
    const root = await tempRepo(
      cleanRepo({
        "clients/nsh_desktop/NativeApp.tsx": CLEAN_NATIVE_APP.replace('testID="root"', 'testId="root"'),
      }),
    );
    const result = await checkNshDesktop(root);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes("testId"))).toBe(true);
  });

  test("4. raw hex color literals are rejected", async () => {
    const root = await tempRepo(
      cleanRepo({
        "clients/nsh_desktop/NativeApp.tsx": CLEAN_NATIVE_APP.replace(
          "theme.tokens.foundation",
          '"#1a2b3c"',
        ),
        "clients/nsh_desktop/src/native/Chrome.tsx": 'export const a = "#fff";\nexport const b = "#112233aa";\n',
      }),
    );
    const result = await checkNshDesktop(root);
    expect(result.ok).toBe(false);
    const hexErrors = result.errors.filter((e) => e.includes("raw hex"));
    expect(hexErrors).toHaveLength(3);
    expect(hexErrors.some((e) => e.includes("#1a2b3c"))).toBe(true);
    expect(hexErrors.some((e) => e.includes("#fff"))).toBe(true);
    expect(hexErrors.some((e) => e.includes("#112233aa"))).toBe(true);
  });

  test("5. lit_chars and N40 excluded tokens are rejected", async () => {
    const root = await tempRepo(
      cleanRepo({
        "clients/nsh_desktop/NativeApp.tsx": CLEAN_NATIVE_APP.replace(
          'testID="root"',
          'testID="root"\n      data-word="lit_chars"',
        ),
        "clients/nsh_desktop/src/native/Chrome.tsx": [
          'export const a = "ListenBrainz";',
          'export const b = "last.fm";',
          'export const c = "lastfm";',
          'export const d = "discord_rpc";',
          'export const e = "discord-rpc";',
        ].join("\n"),
      }),
    );
    const result = await checkNshDesktop(root);
    expect(result.ok).toBe(false);
    const tokenErrors = result.errors.filter((e) => e.includes("forbidden token"));
    expect(tokenErrors).toHaveLength(6);
    expect(tokenErrors.some((e) => e.includes("lit_chars"))).toBe(true);
    expect(tokenErrors.some((e) => e.includes("listenbrainz"))).toBe(true);
    expect(tokenErrors.some((e) => e.includes("last.fm"))).toBe(true);
    expect(tokenErrors.some((e) => e.includes("lastfm"))).toBe(true);
    expect(tokenErrors.some((e) => e.includes("discord_rpc"))).toBe(true);
    expect(tokenErrors.some((e) => e.includes("discord-rpc"))).toBe(true);
  });
});

describe("checkNshDesktop — NativeApp.tsx LOC budget", () => {
  test("6a. NativeApp.tsx at exactly 300 lines passes (trailing newline excluded)", async () => {
    const root = await tempRepo(
      cleanRepo({
        "clients/nsh_desktop/NativeApp.tsx": `${nativeAppWithLines(NATIVE_APP_MAX_LOC)}\n`,
      }),
    );
    expect(await checkNshDesktop(root)).toEqual({ ok: true, errors: [] });
  });

  test("6b. NativeApp.tsx over 300 lines is rejected", async () => {
    const root = await tempRepo(
      cleanRepo({
        "clients/nsh_desktop/NativeApp.tsx": nativeAppWithLines(NATIVE_APP_MAX_LOC + 1),
      }),
    );
    const result = await checkNshDesktop(root);
    expect(result.ok).toBe(false);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain("NativeApp.tsx");
    expect(result.errors[0]).toContain("301 lines");
    expect(result.errors[0]).toContain("300-line");
  });

  test("6c. the LOC budget applies only to NativeApp.tsx, not other src/native files", async () => {
    const root = await tempRepo(
      cleanRepo({
        "clients/nsh_desktop/src/native/shell/BigView.tsx": Array.from(
          { length: NATIVE_APP_MAX_LOC + 50 },
          () => "export const padding = 1;",
        ).join("\n"),
      }),
    );
    expect(await checkNshDesktop(root)).toEqual({ ok: true, errors: [] });
  });
});

describe("checkNshDesktop — deleted legacy module imports", () => {
  test("7a. importing any deleted legacy module is rejected", async () => {
    const overrides: Record<string, string> = {};
    LEGACY_MODULES.forEach((module, index) => {
      overrides[`clients/nsh_desktop/src/native/legacy_import_${index}.tsx`] = [
        `import { value as legacy${index} } from "../${module}";`,
        `export const legacyValue${index} = legacy${index};`,
      ].join("\n");
    });
    const root = await tempRepo(cleanRepo(overrides));
    const result = await checkNshDesktop(root);
    expect(result.ok).toBe(false);
    const legacyErrors = result.errors.filter((e) => e.includes("deleted legacy module"));
    expect(legacyErrors).toHaveLength(LEGACY_MODULES.length);
    for (const module of LEGACY_MODULES) {
      expect(legacyErrors.some((e) => e.includes(`"../${module}"`))).toBe(true);
    }
  });

  test("7b. NativeApp.tsx importing a deleted legacy module is rejected", async () => {
    const root = await tempRepo(
      cleanRepo({
        "clients/nsh_desktop/NativeApp.tsx": [
          'import { appState } from "./src/state";',
          CLEAN_NATIVE_APP,
        ].join("\n"),
      }),
    );
    const result = await checkNshDesktop(root);
    expect(result.ok).toBe(false);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain("clients/nsh_desktop/NativeApp.tsx:1:");
    expect(result.errors[0]).toContain('deleted legacy module "./src/state"');
  });

  test("7c. type-only, side-effect, dynamic import, require, export-from, and extensionful imports are detected", async () => {
    const snippets = [
      'import type { AppState } from "../state";',
      'import "../fixtures";',
      'const loaded = await import("../../ipc");',
      'const primitives = require("../primitives");',
      'export * from "../live_media";',
      'export { theme } from "../../model/theme_model.ts";',
      'import { switcher } from "./shell/ThemeQuickSwitcher";',
      'import { view } from "../browse/ExploreView.tsx";',
    ];
    const root = await tempRepo(
      cleanRepo({
        "clients/nsh_desktop/src/native/shell/legacy_forms.ts": snippets.join("\n"),
      }),
    );
    const result = await checkNshDesktop(root);
    expect(result.ok).toBe(false);
    const legacyErrors = result.errors.filter((e) => e.includes("deleted legacy module"));
    expect(legacyErrors).toHaveLength(snippets.length);
  });

  test("7d. current native modules and substring lookalikes are not flagged", async () => {
    const root = await tempRepo(
      cleanRepo({
        "clients/nsh_desktop/src/native/browse/Safe.tsx": [
          'import { View } from "nsh";',
          'import { BrowsePrimitives } from "./BrowsePrimitives";',
          'import { TransportBar } from "../player/TransportBar";',
          'import { createAppController } from "../app_controller";',
          'import type { HomeViewProps } from "../v1_props";',
          "export const state = 1;",
          "export const transport = 2;",
          "export const componentState = 3;",
        ].join("\n"),
      }),
    );
    expect(await checkNshDesktop(root)).toEqual({ ok: true, errors: [] });
  });

  test("7e. deleted legacy module imports inside comments are ignored", async () => {
    const root = await tempRepo(
      cleanRepo({
        "clients/nsh_desktop/src/native/shell/Comment.tsx": [
          '// import { state } from "../../state";',
          '/* import { ipc } from "../../ipc"; */',
          "export const value = 1;",
        ].join("\n"),
      }),
    );
    expect(await checkNshDesktop(root)).toEqual({ ok: true, errors: [] });
  });

  test("7f. deleted legacy module imports in native test files are also rejected", async () => {
    const root = await tempRepo(
      cleanRepo({
        "clients/nsh_desktop/src/native/shell/legacy.test.ts": [
          'import { state } from "../../state";',
          "export const value = state;",
        ].join("\n"),
      }),
    );
    const result = await checkNshDesktop(root);
    expect(result.ok).toBe(false);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain("clients/nsh_desktop/src/native/shell/legacy.test.ts:1:");
    expect(result.errors[0]).toContain("deleted legacy module");
  });
});

describe("stripComments — lexer edge cases (documents current behavior)", () => {
  test("apostrophe in JSX text opens a phantom string and leaves later comments unstripped", () => {
    const out = stripComments("<Text>Don't</Text>\n// testId= #ff00aa");
    expect(out).toContain("// testId= #ff00aa");
  });

  test("// inside JSX text (a bare URL) blanks the rest of the line", () => {
    const out = stripComments("<Text>https://listenbrainz.org</Text>");
    expect(out).not.toContain("listenbrainz");
  });

  test("apostrophe in a regex literal leaves later comments unstripped", () => {
    const out = stripComments("const r = /'/g;\n// testId");
    expect(out).toContain("// testId");
  });

  test("comments inside template ${} expressions are preserved, comments after the backtick are stripped", () => {
    const out = stripComments("const t = `a${ fn() /* x */ }b`;\n// c");
    expect(out).toContain("/* x */");
    expect(out).not.toContain("// c");
  });
});

describe("checkNshDesktop — edge cases (documents current behavior)", () => {
  test("HTML numeric entity &#123; is flagged as a raw hex literal", async () => {
    const root = await tempRepo(
      cleanRepo({ "clients/nsh_desktop/NativeApp.tsx": "export const x = <Text>&#123;</Text>;\n" }),
    );
    const result = await checkNshDesktop(root);
    expect(result.errors.some((e) => e.includes("raw hex") && e.includes("#123"))).toBe(true);
  });

  test("macos = {{ ... }} with spaces around = is not detected", async () => {
    const root = await tempRepo(
      cleanRepo({
        "clients/nsh_desktop/NativeApp.tsx": "export const x = <View macos = {{ windowDrag: true }} />;\n",
      }),
    );
    expect((await checkNshDesktop(root)).ok).toBe(true);
  });

  test("macos={{ ... }} spanning lines is detected", async () => {
    const root = await tempRepo(
      cleanRepo({
        "clients/nsh_desktop/NativeApp.tsx": "export const x = <View macos={{\n  windowDrag: true,\n}} />;\n",
      }),
    );
    const result = await checkNshDesktop(root);
    expect(result.errors.some((e) => e.includes("windowDrag"))).toBe(true);
  });

  test("macos={{ ... }} inside a string literal is flagged", async () => {
    const root = await tempRepo(
      cleanRepo({
        "clients/nsh_desktop/NativeApp.tsx": 'export const doc = "macos={{ windowDrag: true }}";\n',
      }),
    );
    const result = await checkNshDesktop(root);
    expect(result.errors.some((e) => e.includes("windowDrag"))).toBe(true);
  });

  test("string values containing }} inside macos={{ ... }} end the body scan early (missed windowDrag)", async () => {
    const root = await tempRepo(
      cleanRepo({
        "clients/nsh_desktop/NativeApp.tsx":
          'export const x = <View macos={{ label: "}}", windowDrag: true }} />;\n',
      }),
    );
    expect((await checkNshDesktop(root)).ok).toBe(true);
  });

  test("spread form {...{ contentStyle }} on ContextMenu is not detected", async () => {
    const root = await tempRepo(
      cleanRepo({
        "clients/nsh_desktop/NativeApp.tsx":
          "export const x = <ContextMenu {...{ contentStyle: { padding: 4 } }} />;\n",
      }),
    );
    expect((await checkNshDesktop(root)).ok).toBe(true);
  });

  test("JSX-looking text inside a string literal is flagged", async () => {
    const root = await tempRepo(
      cleanRepo({
        "clients/nsh_desktop/NativeApp.tsx": 'export const doc = "<ContextMenu contentStyle={{}} />";\n',
      }),
    );
    const result = await checkNshDesktop(root);
    expect(result.errors.some((e) => e.includes("contentStyle"))).toBe(true);
  });

  test("multiline Command tag with nested JSX prop, > inside attribute, and searchPlaceholder is detected", async () => {
    const root = await tempRepo(
      cleanRepo({
        "clients/nsh_desktop/NativeApp.tsx": [
          "export const x = (",
          "  <Command",
          '    icon={<Icon name="x" />}',
          '    title="a > b"',
          '    searchPlaceholder="Find"',
          "  />",
          ");",
          "",
        ].join("\n"),
      }),
    );
    const result = await checkNshDesktop(root);
    expect(result.errors.some((e) => e.includes("<Command>") && e.includes("searchPlaceholder"))).toBe(true);
  });

  test("member tag <ContextMenu.Item> is not treated as <ContextMenu>", async () => {
    const root = await tempRepo(
      cleanRepo({
        "clients/nsh_desktop/NativeApp.tsx": "export const x = <ContextMenu.Item contentStyle={{}} />;\n",
      }),
    );
    expect((await checkNshDesktop(root)).ok).toBe(true);
  });

  test("4-digit hex (#abcd) is not detected", async () => {
    const root = await tempRepo(
      cleanRepo({ "clients/nsh_desktop/NativeApp.tsx": 'export const a = "#abcd";\n' }),
    );
    expect((await checkNshDesktop(root)).ok).toBe(true);
  });

  test("testID / data-testid / myTestId are not flagged, but testId inside any string is", async () => {
    const root = await tempRepo(
      cleanRepo({
        "clients/nsh_desktop/NativeApp.tsx":
          'export const a = "data-testid"; export const b = "myTestId"; export const c = "testID"; export const d = "use testID, not testId";\n',
      }),
    );
    const result = await checkNshDesktop(root);
    expect(result.errors.filter((e) => e.includes("testId"))).toHaveLength(1);
  });

  test("nested src/native/ files are scanned recursively, but src/ files outside src/native are not", async () => {
    const root = await tempRepo(
      cleanRepo({
        "clients/nsh_desktop/src/native/deep/nested/Chrome.tsx": 'export const a = "#fff";\n',
        "clients/nsh_desktop/src/Chrome.tsx": 'export const a = "#111";\n',
      }),
    );
    const result = await checkNshDesktop(root);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain("src/native/deep/nested/Chrome.tsx");
  });

  test("https:// URL in JSX text blanks the line and hides a forbidden token on it", async () => {
    const root = await tempRepo(
      cleanRepo({
        "clients/nsh_desktop/NativeApp.tsx": "export const x = <Text>https://listenbrainz.org</Text>;\n",
      }),
    );
    expect((await checkNshDesktop(root)).ok).toBe(true);
  });

  test("runNshCheck executes nsh check via Bun.spawnSync with a stub binary", async () => {
    const root = await tempRepo(cleanRepo());
    const stubDir = await mkdtemp(join(tmpdir(), "nsh-stub-"));
    roots.push(stubDir);
    const goodStub = join(stubDir, "nsh-ok");
    await writeFile(goodStub, "#!/bin/sh\nexit 0\n");
    await chmod(goodStub, 0o755);
    expect(await checkNshDesktop(root, { runNshCheck: true, nshBin: goodStub })).toEqual({
      ok: true,
      errors: [],
    });

    const badStub = join(stubDir, "nsh-bad");
    await writeFile(badStub, "#!/bin/sh\necho 'NativeApp.tsx:1: synthetic nsh failure' >&2\nexit 3\n");
    await chmod(badStub, 0o755);
    const failed = await checkNshDesktop(root, { runNshCheck: true, nshBin: badStub });
    expect(failed.ok).toBe(false);
    expect(failed.errors.some((e) => e.includes("nsh check") && e.includes("exit 3"))).toBe(true);
    expect(failed.errors.some((e) => e.includes("synthetic nsh failure"))).toBe(true);
  });

  test("runNshCheck fails loudly when nsh is missing", async () => {
    const root = await tempRepo(cleanRepo());
    const missing = await checkNshDesktop(root, {
      runNshCheck: true,
      nshBin: "preet-missing-nsh-binary-for-test",
    });
    expect(missing.ok).toBe(false);
    expect(missing.errors.some((e) => e.includes("nsh") && e.includes("not found") || e.includes("failed to spawn"))).toBe(true);
  });

  test("apostrophe in JSX text causes a trailing comment with forbidden patterns to be flagged", async () => {
    const root = await tempRepo(
      cleanRepo({
        "clients/nsh_desktop/NativeApp.tsx": "export const x = <Text>Don't</Text>;\n// testId= #ff00aa\n",
      }),
    );
    const result = await checkNshDesktop(root);
    expect(result.ok).toBe(false);
    expect(result.errors.every((e) => e.startsWith("clients/nsh_desktop/NativeApp.tsx:2:"))).toBe(true);
  });
});

const NATIVE_REL = "clients/nsh_desktop/src/native";

const WAVE2_ROW_VIEW_FILES = [
  "shell/BottomNavBar.tsx",
  "browse/BrowseExploreView.tsx",
  "video/MusicVideoView.tsx",
  "rooms/ListenTogetherView.tsx",
  "palette/CommandPalette.tsx",
  "player/NowPlayingStage.tsx",
  "player/StageMediaPane.tsx",
  "player/MiniPlayer.tsx",
  "player/TransportBar.tsx",
  "player/OutputDevicesPopup.tsx",
  "settings/SettingsPrimitives.tsx",
  "settings/SettingsSectionsLook.tsx",
  "settings/SettingsSectionsAudio.tsx",
  "account/DeviceCodeSignInView.tsx",
  "account/EmbeddedAuthWebView.tsx",
] as const;

const WAVE2_ZERO_BLUR_FILES = [
  "browse/BrowseExploreView.tsx",
  "video/MusicVideoView.tsx",
  "rooms/ListenTogetherView.tsx",
  "player/NowPlayingStage.tsx",
  "player/StageMediaPane.tsx",
  "player/TransportBar.tsx",
  "settings/SettingsPrimitives.tsx",
  "settings/SettingsSectionsLook.tsx",
  "settings/SettingsSectionsAudio.tsx",
  "account/DeviceCodeSignInView.tsx",
  "account/EmbeddedAuthWebView.tsx",
] as const;

const BLUR_LITERAL = /\b(?:backdropFilter|glassEffect|blurPx)\b|glassProps\s*\(|\bblur\s*\(/;

/** Extracts every `<Each ...>...</Each>` list iteration block (including nested blocks). */
function eachBlocks(code: string): string[] {
  const blocks: string[] = [];
  let cursor = 0;
  while (cursor < code.length) {
    const start = code.indexOf("<Each", cursor);
    if (start === -1) break;
    let depth = 0;
    let i = start;
    let end = code.length;
    while (i < code.length) {
      if (code.startsWith("<Each", i)) {
        depth++;
        i += 5;
        continue;
      }
      if (code.startsWith("</Each>", i)) {
        depth--;
        i += 7;
        if (depth === 0) {
          end = i;
          break;
        }
        continue;
      }
      i++;
    }
    blocks.push(code.slice(start, end));
    cursor = end;
  }
  return blocks;
}

function stripTs(source: string): string {
  return stripComments(source);
}

describe("Wave 2 views — static anti-slop coverage", () => {
  const repoRoot = join(import.meta.dir, "..");

  test("real repo including BottomNavBar and Wave 2 views passes all nsh desktop checks", async () => {
    expect(await checkNshDesktop(repoRoot)).toEqual({ ok: true, errors: [] });
  });

  test("Wave 2 native view paths are scanned for raw hex, lit_chars, testId, and excluded tokens", async () => {
    const root = await tempRepo(
      cleanRepo({
        "clients/nsh_desktop/src/native/shell/BottomNavBar.tsx": 'export const raw = "#112233";\n',
        "clients/nsh_desktop/src/native/video/MusicVideoView.tsx": 'export const word = "lit_chars";\n',
        "clients/nsh_desktop/src/native/rooms/ListenTogetherView.tsx": 'export const id = "testId";\n',
        "clients/nsh_desktop/src/native/palette/CommandPalette.tsx": 'export const token = "discord-rpc";\n',
      }),
    );
    const result = await checkNshDesktop(root);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes("BottomNavBar.tsx") && e.includes("raw hex"))).toBe(true);
    expect(result.errors.some((e) => e.includes("MusicVideoView.tsx") && e.includes("lit_chars"))).toBe(true);
    expect(result.errors.some((e) => e.includes("ListenTogetherView.tsx") && e.includes("testId"))).toBe(true);
    expect(result.errors.some((e) => e.includes("CommandPalette.tsx") && e.includes("discord-rpc"))).toBe(true);
  });

  test("all Wave 2 view files exist in src/native so they are in the static scan scope", () => {
    for (const rel of WAVE2_ROW_VIEW_FILES) {
      const raw = readFileSync(join(repoRoot, NATIVE_REL, rel), "utf8");
      expect(raw.length).toBeGreaterThan(200);
    }
  });

  test("Wave 2 list views keep entire render surfaces and row blocks blur-free", () => {
    for (const rel of WAVE2_ZERO_BLUR_FILES) {
      const code = stripTs(readFileSync(join(repoRoot, NATIVE_REL, rel), "utf8"));
      expect(code).not.toMatch(BLUR_LITERAL);
    }
    for (const rel of WAVE2_ROW_VIEW_FILES) {
      const code = stripTs(readFileSync(join(repoRoot, NATIVE_REL, rel), "utf8"));
      for (const block of eachBlocks(code)) {
        expect(block).not.toMatch(BLUR_LITERAL);
      }
    }
  });

  test("CommandPalette keeps popover glass on the shell and result rows blur-free", () => {
    const code = stripTs(readFileSync(join(repoRoot, NATIVE_REL, "palette/CommandPalette.tsx"), "utf8"));
    expect(code).not.toMatch(/\b(?:backdropFilter|glassEffect|blurPx)\b|\bblur\s*\(/);
    expect(code.match(/glassProps\s*\(/g) ?? []).toHaveLength(1);
  });
});

const WAVE3_WAVE4_ROW_VIEW_FILES = [
  "app_overlays.tsx",
  "browse/BrowsePrimitives.tsx",
  "browse/CollectionDetailView.tsx",
  "browse/HomeView.tsx",
  "browse/SearchView.tsx",
  "browse/TrackCard.tsx",
  "library/LibraryView.tsx",
  "materials/DynamicBackground.tsx",
  "player/DynamicBackground.tsx",
  "player/LyricsPanel.tsx",
  "player/QueuePanel.tsx",
  "settings/SettingsView.tsx",
  "shell/SidebarNav.tsx",
] as const;

const WAVE3_WAVE4_ZERO_BLUR_FILES = [
  "browse/BrowsePrimitives.tsx",
  "browse/CollectionDetailView.tsx",
  "browse/HomeView.tsx",
  "browse/SearchView.tsx",
  "browse/TrackCard.tsx",
  "library/LibraryView.tsx",
  "player/LyricsPanel.tsx",
  "player/QueuePanel.tsx",
  "settings/SettingsView.tsx",
] as const;

describe("Wave 3/4 views — static anti-slop coverage", () => {
  const repoRoot = join(import.meta.dir, "..");

  test("all Wave 3/4 view files exist in src/native so they are in the static scan scope", () => {
    for (const rel of WAVE3_WAVE4_ROW_VIEW_FILES) {
      const raw = readFileSync(join(repoRoot, NATIVE_REL, rel), "utf8");
      expect(raw.length).toBeGreaterThan(200);
    }
  });

  test("Wave 3/4 list views keep entire render surfaces and row blocks blur-free", () => {
    for (const rel of WAVE3_WAVE4_ZERO_BLUR_FILES) {
      const code = stripTs(readFileSync(join(repoRoot, NATIVE_REL, rel), "utf8"));
      expect(code).not.toMatch(BLUR_LITERAL);
    }
    for (const rel of WAVE3_WAVE4_ROW_VIEW_FILES) {
      const code = stripTs(readFileSync(join(repoRoot, NATIVE_REL, rel), "utf8"));
      for (const block of eachBlocks(code)) {
        expect(block).not.toMatch(BLUR_LITERAL);
      }
    }
  });

  test("Wave 3/4 native view paths are scanned for raw hex, lit_chars, testId, and excluded tokens", async () => {
    const root = await tempRepo(
      cleanRepo({
        "clients/nsh_desktop/src/native/app_overlays.tsx": 'export const raw = "#112233";\n',
        "clients/nsh_desktop/src/native/materials/DynamicBackground.tsx": 'export const word = "lit_chars";\n',
        "clients/nsh_desktop/src/native/player/DynamicBackground.tsx": 'export const id = "testId";\n',
        "clients/nsh_desktop/src/native/library/LibraryView.tsx": 'export const token = "discord-rpc";\n',
      }),
    );
    const result = await checkNshDesktop(root);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes("app_overlays.tsx") && e.includes("raw hex"))).toBe(true);
    expect(result.errors.some((e) => e.includes("DynamicBackground.tsx") && e.includes("lit_chars"))).toBe(true);
    expect(result.errors.some((e) => e.includes("player/DynamicBackground.tsx") && e.includes("testId"))).toBe(true);
    expect(result.errors.some((e) => e.includes("LibraryView.tsx") && e.includes("discord-rpc"))).toBe(true);
  });
});

const WAVE45_ROW_VIEW_FILES = [
  "insights/ListeningInsightsView.tsx",
  "library/ListeningInsightsView.tsx",
  "player/StageLyricsControls.tsx",
  "player/NowPlayingStage.tsx",
  "player/StageMediaPane.tsx",
  "video/MusicVideoView.tsx",
  "library/LibraryView.tsx",
  "browse/CollectionDetailView.tsx",
  "browse/SearchView.tsx",
  "rooms/ListenTogetherView.tsx",
  "palette/CommandPalette.tsx",
  "player/LyricsPanel.tsx",
  "settings/SettingsSectionsAudio.tsx",
  "settings/SettingsSectionsLook.tsx",
  "settings/SettingsView.tsx",
] as const;

const WAVE45_ZERO_BLUR_FILES = [
  "insights/ListeningInsightsView.tsx",
  "library/ListeningInsightsView.tsx",
  "player/StageLyricsControls.tsx",
  "library/LibraryView.tsx",
  "browse/CollectionDetailView.tsx",
  "browse/SearchView.tsx",
  "rooms/ListenTogetherView.tsx",
  "player/NowPlayingStage.tsx",
  "player/StageMediaPane.tsx",
  "video/MusicVideoView.tsx",
  "player/LyricsPanel.tsx",
  "settings/SettingsSectionsAudio.tsx",
  "settings/SettingsSectionsLook.tsx",
  "settings/SettingsView.tsx",
] as const;

const WAVE45_STATIC_MODULES = [
  "insights/index.ts",
  "insights/insights_model.ts",
  "library/library_model.ts",
  "library/playlist_io.ts",
  "platform/media_session.ts",
  "player/lyrics_export.ts",
  "settings/settings_model.ts",
  "v1_props.ts",
] as const;

const WAVE45_POLICY_SOURCES = [
  "clients/nsh_desktop/src/api/lyrics.ts",
  "clients/nsh_desktop/src/api/lyrics_export.ts",
  "clients/nsh_desktop/src/api/lyrics_translit.ts",
  "clients/nsh_desktop/src/api/sponsorblock_ryd.ts",
  "clients/nsh_desktop/src/model/listening_insights.ts",
  "clients/nsh_desktop/src/model/local_track.ts",
  "clients/nsh_desktop/src/model/smart_radio.ts",
  "clients/nsh_desktop/src/runtime/local_library_client.ts",
  "clients/nsh_desktop/src/runtime/radio_engine.ts",
  "tools/bridge/local_folder_scanner.ts",
  "tools/bridge/local_library.ts",
  "tools/bridge/media_keys.ts",
  "tools/bridge/os_media_session.ts",
] as const;

const RAW_HEX_LITERAL = /(?<![0-9A-Za-z_])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})(?![0-9A-Za-z_])/;

describe("Wave 4/5 views — static anti-slop coverage", () => {
  const repoRoot = join(import.meta.dir, "..");

  test("all Wave 4/5 view and module files exist in src/native so they are in the static scan scope", () => {
    for (const rel of [...WAVE45_ROW_VIEW_FILES, ...WAVE45_STATIC_MODULES]) {
      const raw = readFileSync(join(repoRoot, NATIVE_REL, rel), "utf8");
      expect(raw.length).toBeGreaterThan(200);
    }
  });

  test("Wave 4/5 list views keep entire render surfaces and row blocks blur-free", () => {
    for (const rel of WAVE45_ZERO_BLUR_FILES) {
      const code = stripTs(readFileSync(join(repoRoot, NATIVE_REL, rel), "utf8"));
      expect(code).not.toMatch(BLUR_LITERAL);
    }
    for (const rel of WAVE45_ROW_VIEW_FILES) {
      const code = stripTs(readFileSync(join(repoRoot, NATIVE_REL, rel), "utf8"));
      for (const block of eachBlocks(code)) {
        expect(block).not.toMatch(BLUR_LITERAL);
      }
    }
  });

  test("Wave 4/5 native paths are scanned for raw hex, lit_chars, testId, and excluded tokens", async () => {
    const root = await tempRepo(
      cleanRepo({
        "clients/nsh_desktop/src/native/library/ListeningInsightsView.tsx": 'export const raw = "#112233";\n',
        "clients/nsh_desktop/src/native/player/lyrics_export.ts": 'export const word = "lit_chars";\n',
        "clients/nsh_desktop/src/native/platform/media_session.ts": 'export const id = "testId";\n',
        "clients/nsh_desktop/src/native/insights/insights_model.ts": 'export const token = "last.fm";\n',
      }),
    );
    const result = await checkNshDesktop(root);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes("ListeningInsightsView.tsx") && e.includes("raw hex"))).toBe(true);
    expect(result.errors.some((e) => e.includes("lyrics_export.ts") && e.includes("lit_chars"))).toBe(true);
    expect(result.errors.some((e) => e.includes("media_session.ts") && e.includes("testId"))).toBe(true);
    expect(result.errors.some((e) => e.includes("insights_model.ts") && e.includes("last.fm"))).toBe(true);
  });

  test("Wave 4/5 policy sources stay free of raw hex and lit_chars outside comments", () => {
    for (const rel of WAVE45_POLICY_SOURCES) {
      const code = stripTs(readFileSync(join(repoRoot, rel), "utf8"));
      expect(code).not.toMatch(/\blit_chars\b/);
      expect(code).not.toMatch(RAW_HEX_LITERAL);
    }
  });
});

describe("Wave 6 views — static anti-slop coverage across all Wave 1–6 files", () => {
  const repoRoot = join(import.meta.dir, "..");

  test("every discovered Wave 1–6 native UI file keeps every <Each> list block blur-free", async () => {
    const { listNativeUiFiles } = await import("./check_no_raw_hex");
    const files = await listNativeUiFiles(repoRoot);
    expect(files.length).toBeGreaterThan(60);
    for (const rel of files) {
      const code = stripTs(readFileSync(join(repoRoot, rel), "utf8"));
      for (const block of eachBlocks(code)) {
        expect(block).not.toMatch(BLUR_LITERAL);
      }
    }
  });

  test("real repo passes all nsh desktop checks with Wave 6 files present", async () => {
    expect(await checkNshDesktop(repoRoot)).toEqual({ ok: true, errors: [] });
  });

const WAVE10_MODIFIED_FILES = [
  "account/AccountView.tsx",
  "account/SignInSheet.tsx",
  "account/SignOutSheet.tsx",
  "app_overlays.tsx",
  "browse/BrowseExploreView.tsx",
  "browse/CollectionDetailView.tsx",
  "browse/HomeView.tsx",
  "browse/SearchView.tsx",
  "browse/TrackCard.tsx",
  "library/LibraryView.tsx",
  "palette/CommandPalette.tsx",
  "palette/palette_model.ts",
  "platform/back_handler.ts",
  "player/MiniPlayer.tsx",
  "player/QueuePanel.tsx",
  "settings/SettingsSectionsAudio.tsx",
  "settings/SettingsSectionsLook.tsx",
  "shell/BottomNavBar.tsx",
  "shell/TopBar.tsx",
] as const;

const WAVE10_ZERO_BLUR_FILES = [
  "account/AccountView.tsx",
  "browse/BrowseExploreView.tsx",
  "browse/CollectionDetailView.tsx",
  "browse/HomeView.tsx",
  "browse/SearchView.tsx",
  "browse/TrackCard.tsx",
  "library/LibraryView.tsx",
  "player/QueuePanel.tsx",
  "settings/SettingsSectionsAudio.tsx",
  "settings/SettingsSectionsLook.tsx",
] as const;

describe("Wave 10 performance views — zero blur-in-virtual-list and zero N40 regressions", () => {
  const repoRoot = join(import.meta.dir, "..");

  test("all Wave 10 modified files exist in src/native so they are in the static scan scope", () => {
    for (const rel of WAVE10_MODIFIED_FILES) {
      const raw = readFileSync(join(repoRoot, NATIVE_REL, rel), "utf8");
      expect(raw.length).toBeGreaterThan(200);
    }
  });

  test("Wave 10 modified files keep every <Each> virtual-list row block blur-free", () => {
    for (const rel of WAVE10_MODIFIED_FILES) {
      const code = stripTs(readFileSync(join(repoRoot, NATIVE_REL, rel), "utf8"));
      for (const block of eachBlocks(code)) {
        expect(block).not.toMatch(BLUR_LITERAL);
      }
    }
    for (const rel of WAVE10_ZERO_BLUR_FILES) {
      const code = stripTs(readFileSync(join(repoRoot, NATIVE_REL, rel), "utf8"));
      expect(code).not.toMatch(BLUR_LITERAL);
    }
  });

  test("Wave 10 modified files and every native UI file stay free of N40 excluded tokens", async () => {
    const { listNativeUiFiles } = await import("./check_no_raw_hex");
    const files = new Set<string>([
      ...WAVE10_MODIFIED_FILES.map((rel) => `${NATIVE_REL}/${rel}`),
      ...(await listNativeUiFiles(repoRoot)),
    ]);
    for (const rel of files) {
      const code = stripTs(readFileSync(join(repoRoot, rel), "utf8")).toLowerCase();
      for (const token of EXCLUDED_TOKENS) {
        expect(code.includes(token)).toBe(false);
      }
    }
  });

  test("N40 and blur regressions in Wave 10-shaped fixtures are rejected", async () => {
    const root = await tempRepo(
      cleanRepo({
        "clients/nsh_desktop/src/native/browse/SearchView.tsx": [
          "export function SearchView() {",
          "  return (",
          "    <Each items={rows}>",
          '      {(row) => <View style={{ backdropFilter: "blur(8px)" }} />}',
          "    </Each>",
          "  );",
          "}",
        ].join("\n"),
        "clients/nsh_desktop/src/native/library/LibraryView.tsx": [
          'const token = "ListenBrainz";',
          'const word = "lit_chars";',
          "export const library = [token, word];",
        ].join("\n"),
      }),
    );
    const result = await checkNshDesktop(root);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes("SearchView.tsx") && e.includes("forbidden token"))).toBe(false);
    expect(result.errors.some((e) => e.includes("LibraryView.tsx") && e.includes("listenbrainz"))).toBe(true);
    expect(result.errors.some((e) => e.includes("LibraryView.tsx") && e.includes("lit_chars"))).toBe(true);
    const searchCode = stripTs(readFileSync(join(root, NATIVE_REL, "browse/SearchView.tsx"), "utf8"));
    for (const block of eachBlocks(searchCode)) {
      expect(block).toMatch(BLUR_LITERAL);
    }
  });
});

  test("Wave 6 native paths are scanned for raw hex, lit_chars, testId, and excluded tokens", async () => {
    const root = await tempRepo(
      cleanRepo({
        "clients/nsh_desktop/src/native/insights/ListeningInsightsView.tsx": 'export const raw = "#112233";\n',
        "clients/nsh_desktop/src/native/player/StageLyricsControls.tsx": 'export const word = "lit_chars";\n',
        "clients/nsh_desktop/src/native/app_controller.ts": 'export const id = "testId";\n',
        "clients/nsh_desktop/src/native/app_overlays.tsx": 'export const token = "discord_rpc";\n',
      }),
    );
    const result = await checkNshDesktop(root);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes("ListeningInsightsView.tsx") && e.includes("raw hex"))).toBe(true);
    expect(result.errors.some((e) => e.includes("StageLyricsControls.tsx") && e.includes("lit_chars"))).toBe(true);
    expect(result.errors.some((e) => e.includes("app_controller.ts") && e.includes("testId"))).toBe(true);
    expect(result.errors.some((e) => e.includes("app_overlays.tsx") && e.includes("discord_rpc"))).toBe(true);
  });
});

const WAVE2_5_AUDIT_NATIVE_FILES = [
  "app_routes.tsx",
  "browse/ShortsView.tsx",
  "browse/shorts_helpers.ts",
  "library/LibraryDownloadsTab.tsx",
  "settings/SettingsSectionsPrivacy.tsx",
  "subscriptions/ChannelView.tsx",
  "subscriptions/FeedGroupsBar.tsx",
  "subscriptions/SubscriptionsView.tsx",
  "subscriptions/opml_io.ts",
  "subscriptions/subscriptions_controller.ts",
  "video/ChaptersBar.tsx",
  "video/CommentsPanel.tsx",
  "video/DescriptionSheet.tsx",
  "video/MusicVideoView.tsx",
  "video/index.ts",
  "video/sponsorblock_loop.ts",
  "video/video_model.ts",
] as const;

const WAVE2_5_AUDIT_ZERO_BLUR_VIEWS = [
  "browse/ShortsView.tsx",
  "library/LibraryDownloadsTab.tsx",
  "settings/SettingsSectionsPrivacy.tsx",
  "subscriptions/ChannelView.tsx",
  "subscriptions/FeedGroupsBar.tsx",
  "subscriptions/SubscriptionsView.tsx",
  "video/ChaptersBar.tsx",
  "video/CommentsPanel.tsx",
  "video/DescriptionSheet.tsx",
  "video/MusicVideoView.tsx",
] as const;

const WAVE2_5_AUDIT_RUNTIME_CLIENTS = [
  "clients/nsh_desktop/src/runtime/auth_client.ts",
  "clients/nsh_desktop/src/runtime/downloads_client.ts",
  "clients/nsh_desktop/src/runtime/local_library_client.ts",
  "clients/nsh_desktop/src/runtime/store_client.ts",
  "clients/nsh_desktop/src/runtime/subscriptions_client.ts",
  "clients/nsh_desktop/src/runtime/watch_client.ts",
] as const;

describe("Wave 2–5 audit — zero raw hex, zero non-Each key, zero whiteSpace, zero blur-in-lists", () => {
  const repoRoot = join(import.meta.dir, "..");
  const nonEachKeyTag = /<(?!Each\b)[A-Za-z][A-Za-z0-9.]*\b(?:[^>{]|\{(?:[^{}]|\{[^{}]*\})*\})*\skey\s*=/;

  test("all Wave 2–5 native views stay blur-free and free of whiteSpace and non-Each JSX key=", () => {
    for (const rel of WAVE2_5_AUDIT_NATIVE_FILES) {
      const code = stripTs(readFileSync(join(repoRoot, NATIVE_REL, rel), "utf8"));
      expect(code, rel).not.toMatch(RAW_HEX_LITERAL);
      expect(code, rel).not.toMatch(/\bwhiteSpace\b/);
      expect(code, rel).not.toMatch(/\blit_chars\b/);
      expect(code, rel).not.toMatch(nonEachKeyTag);
      for (const block of eachBlocks(code)) {
        expect(block, rel).not.toMatch(BLUR_LITERAL);
      }
    }
    for (const rel of WAVE2_5_AUDIT_ZERO_BLUR_VIEWS) {
      const code = stripTs(readFileSync(join(repoRoot, NATIVE_REL, rel), "utf8"));
      expect(code, rel).not.toMatch(BLUR_LITERAL);
    }
  });

  test("all Wave 2–5 runtime *_client.ts modules stay clean of raw hex, whiteSpace, and excluded tokens", () => {
    for (const rel of WAVE2_5_AUDIT_RUNTIME_CLIENTS) {
      const code = stripTs(readFileSync(join(repoRoot, rel), "utf8"));
      expect(code, rel).not.toMatch(RAW_HEX_LITERAL);
      expect(code, rel).not.toMatch(/\bwhiteSpace\b/);
      const lower = code.toLowerCase();
      for (const token of EXCLUDED_TOKENS) {
        expect(lower.includes(token), `${rel}:${token}`).toBe(false);
      }
    }
  });

  test("Wave 2–5 native paths are rejected by checkNshDesktop on raw hex, lit_chars, or testId regressions", async () => {
    const root = await tempRepo(
      cleanRepo({
        "clients/nsh_desktop/src/native/subscriptions/FeedGroupsBar.tsx": 'export const a = "#123456";\n',
        "clients/nsh_desktop/src/native/video/DescriptionSheet.tsx": 'export const b = "lit_chars";\n',
        "clients/nsh_desktop/src/native/library/LibraryDownloadsTab.tsx": 'export const c = "testId";\n',
        "clients/nsh_desktop/src/native/settings/SettingsSectionsPrivacy.tsx": 'export const d = "lastfm";\n',
        "clients/nsh_desktop/src/native/browse/ShortsView.tsx": 'export const e = "#abc";\n',
        "clients/nsh_desktop/src/native/app_routes.tsx": 'export const f = "discord-rpc";\n',
      }),
    );
    const result = await checkNshDesktop(root);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes("FeedGroupsBar.tsx") && e.includes("raw hex"))).toBe(true);
    expect(result.errors.some((e) => e.includes("DescriptionSheet.tsx") && e.includes("lit_chars"))).toBe(true);
    expect(result.errors.some((e) => e.includes("LibraryDownloadsTab.tsx") && e.includes("testId"))).toBe(true);
    expect(result.errors.some((e) => e.includes("SettingsSectionsPrivacy.tsx") && e.includes("lastfm"))).toBe(true);
    expect(result.errors.some((e) => e.includes("ShortsView.tsx") && e.includes("raw hex"))).toBe(true);
    expect(result.errors.some((e) => e.includes("app_routes.tsx") && e.includes("discord-rpc"))).toBe(true);
  });
});

const TRANSPARENT_PAGE_ROOT_VIEWS = [
  { rel: "browse/HomeView.tsx", testId: '"home-view"' },
  { rel: "browse/BrowseExploreView.tsx", testId: '"explore-view"' },
  { rel: "browse/SearchView.tsx", testId: '"search-view"' },
  { rel: "browse/CollectionDetailView.tsx", testId: '"collection-view"' },
  { rel: "browse/ShortsView.tsx", testId: '{props.testID ?? "shorts-view"}' },
  { rel: "library/LibraryView.tsx", testId: '"library-view"' },
  { rel: "subscriptions/SubscriptionsView.tsx", testId: '"subscriptions-view"' },
  { rel: "subscriptions/ChannelView.tsx", testId: '"channel-view"' },
  { rel: "rooms/ListenTogetherView.tsx", testId: '"listen-together-view"' },
  { rel: "account/AccountView.tsx", testId: "{props.testID}" },
] as const;

describe("Kawarp transparent page roots — zero opaque page walls", () => {
  const repoRoot = join(import.meta.dir, "..");

  test('all 10 page roots use backgroundColor: "transparent" so the Kawarp wash shines through', () => {
    for (const { rel, testId } of TRANSPARENT_PAGE_ROOT_VIEWS) {
      const code = stripTs(readFileSync(join(repoRoot, NATIVE_REL, rel), "utf8"));
      const escapedTestId = testId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const rootTag = code.match(
        new RegExp(`<(?:Scroll|View)\\b[^>]*testID=${escapedTestId}[^>]*style=\\{\\{([\\s\\S]*?)\\}\\}`),
      );
      expect(rootTag, `${rel} root tag`).not.toBeNull();
      expect(rootTag![1], `${rel} root style`).toMatch(/backgroundColor:\s*["']transparent["']/);
    }
  });
});

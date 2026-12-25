#!/usr/bin/env bun
import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { checkNshDesktop, stripComments } from "./check_nsh_desktop";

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
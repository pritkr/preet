#!/usr/bin/env bun
import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  FORBIDDEN_DEP_EXEMPTIONS,
  RAW_HEX_EXEMPT_FILES,
  WAVE6_CONTRACTS,
  WAVE_MODULES,
  WAVE_AUDIT_FILES,
  auditWave6Wiring,
  checkContracts,
  checkOrphans,
  checkPolicy,
  discoverWaveAuditFiles,
  formatAuditResult,
  scanLitChars,
  scanRawHex,
  stripCodeComments,
} from "./check_wave6_wiring";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function tempRepo(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "wave6-wiring-"));
  roots.push(root);
  for (const [name, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, name)), { recursive: true });
    await writeFile(join(root, name), content);
  }
  return root;
}

async function cleanRepo(): Promise<string> {
  const files: Record<string, string> = {};
  for (const spec of WAVE_MODULES) {
    files[spec.modulePath] = spec.exportedSymbols
      .map((symbol) => `export function ${symbol}() { return true; }`)
      .join("\n");
    for (const consumer of spec.consumerPaths) {
      const existing = files[consumer] ?? "";
      files[consumer] = `${existing}\nexport const wiredRef_${spec.id} = ${spec.exportedSymbols[0]};\n`;
    }
  }
  for (const contract of WAVE6_CONTRACTS) {
    for (const requirement of contract.requirements) {
      const existing = files[requirement.file] ?? "";
      files[requirement.file] = `${existing}\n${requirement.markers.join("\n")}\n`;
    }
  }
  for (const file of WAVE_AUDIT_FILES) {
    files[file] = files[file] ?? "export const ok = true;\n";
  }
  files["package.json"] = JSON.stringify({ name: "preet-fixture" });
  return tempRepo(files);
}

describe("stripCodeComments", () => {
  test("strips line and block comments while preserving line numbers and strings", () => {
    const source = [
      "#!/usr/bin/env bun",
      "/**",
      " * Delegates to `tools/bridge/*`.",
      " */",
      'const url = "http://example.test/*";',
      "// raw #fff",
      "const a = 1; /* hidden",
      "   #123456 */ const b = 2;",
    ].join("\n");
    const out = stripCodeComments(source);
    expect(out.split("\n")).toHaveLength(8);
    expect(out).toContain('const url = "http://example.test/*";');
    expect(out).toContain("const a = 1;");
    expect(out).toContain("const b = 2;");
    expect(out).not.toContain("#fff");
    expect(out).not.toContain("#123456");
  });
});

describe("scanRawHex", () => {
  test("detects #RGB, #RRGGBB and #RRGGBBAA literals with line numbers", () => {
    const text = [
      'let a = "#fff";',
      'let b = "#1a2b3c";',
      'let c = "#112233aa";',
      'let d = ("#FFF", "#A1b2C3")',
    ].join("\n");
    expect(scanRawHex(text, "x.ts")).toEqual([
      { file: "x.ts", line: 1, literal: "#fff" },
      { file: "x.ts", line: 2, literal: "#1a2b3c" },
      { file: "x.ts", line: 3, literal: "#112233aa" },
      { file: "x.ts", line: 4, literal: "#FFF" },
      { file: "x.ts", line: 4, literal: "#A1b2C3" },
    ]);
  });

  test("ignores hex-like text in comments and non-color tokens", () => {
    const text = [
      "// #fff in a comment",
      "/* #1a2b3c */",
      "const tag = '#define COLOR 1';",
      "const id = 'issue#add';",
      'const surface = "surface";',
    ].join("\n");
    expect(scanRawHex(text, "x.ts")).toEqual([]);
  });
});

describe("scanLitChars", () => {
  test("flags lit_chars identifiers in code but ignores comments", () => {
    const text = [
      "// lit_chars is forbidden",
      "const state = { active_word: 0 };",
      "const bad = line.lit_chars;",
      'const alsoBad = "lit_chars";',
    ].join("\n");
    expect(scanLitChars(text, "lyrics.ts")).toEqual([
      { file: "lyrics.ts", line: 3 },
      { file: "lyrics.ts", line: 4 },
    ]);
  });
});

describe("checkOrphans", () => {
  const spec = {
    id: "demo_module",
    modulePath: "src/demo_module.ts",
    exportedSymbols: ["createDemo"],
    consumerPaths: ["src/consumer.ts"],
  };

  test("accepts a module imported by its production consumer", async () => {
    const root = await tempRepo({
      "src/demo_module.ts": "export function createDemo() { return 1; }\n",
      "src/consumer.ts": 'import { createDemo } from "./demo_module";\nexport const x = createDemo();\n',
    });
    const result = await checkOrphans(root, [spec]);
    expect(result.findings).toEqual([]);
  });

  test("accepts a consumer that references an exported symbol without basename", async () => {
    const root = await tempRepo({
      "src/demo_module.ts": "export function createDemo() { return 1; }\n",
      "src/consumer.ts": "const fn = createDemo;\n",
    });
    const result = await checkOrphans(root, [spec]);
    expect(result.findings).toEqual([]);
  });

  test("flags a module file that is missing", async () => {
    const root = await tempRepo({ "src/consumer.ts": "export {};\n" });
    const result = await checkOrphans(root, [spec]);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0].reason).toContain("module file missing");
  });

  test("flags a module whose expected export is absent", async () => {
    const root = await tempRepo({
      "src/demo_module.ts": "export const other = 1;\n",
      "src/consumer.ts": 'import { createDemo } from "./demo_module";\n',
    });
    const result = await checkOrphans(root, [spec]);
    expect(result.findings.some((f) => f.reason.includes("missing expected export"))).toBe(true);
  });

  test("flags an orphan module not referenced by any consumer", async () => {
    const root = await tempRepo({
      "src/demo_module.ts": "export function createDemo() { return 1; }\n",
      "src/consumer.ts": "export const unrelated = true;\n",
    });
    const result = await checkOrphans(root, [spec]);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0].reason).toContain("orphan");
  });

  test("flags when no production consumer file exists", async () => {
    const root = await tempRepo({
      "src/demo_module.ts": "export function createDemo() { return 1; }\n",
    });
    const result = await checkOrphans(root, [spec]);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0].reason).toContain("no production consumer file exists");
  });

  test("does not falsely match a module basename as a substring of another identifier", async () => {
    const root = await tempRepo({
      "src/media_session.ts": "export function createMediaSession() { return 1; }\n",
      "src/consumer.ts": 'import { os_media_session } from "./os_media_session";\nexport const x = os_media_session;\n',
    });
    const result = await checkOrphans(root, [
      {
        id: "media_session",
        modulePath: "src/media_session.ts",
        exportedSymbols: ["createMediaSession"],
        consumerPaths: ["src/consumer.ts"],
      },
    ]);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0].reason).toContain("orphan");
  });
});

describe("checkContracts", () => {
  const contract = {
    id: "C9",
    title: "Fixture contract",
    requirements: [{ file: "src/contract.ts", markers: ["alpha", "beta"] }],
  };

  test("passes when all contract markers are present", async () => {
    const root = await tempRepo({ "src/contract.ts": "const alpha = 1;\nconst beta = 2;\n" });
    const result = await checkContracts(root, [contract]);
    expect(result.violations).toEqual([]);
  });

  test("reports missing markers and missing files", async () => {
    const root = await tempRepo({ "src/contract.ts": "const alpha = 1;\n" });
    const missingMarker = await checkContracts(root, [contract]);
    expect(missingMarker.violations).toEqual([
      { contractId: "C9", file: "src/contract.ts", missing: "beta" },
    ]);

    const missingFile = await checkContracts(root, [
      { ...contract, requirements: [{ file: "src/absent.ts", markers: ["alpha"] }] },
    ]);
    expect(missingFile.violations).toEqual([
      { contractId: "C9", file: "src/absent.ts", missing: "(file missing)" },
    ]);
  });

  test("does not count markers that only appear in comments", async () => {
    const root = await tempRepo({ "src/contract.ts": "// alpha beta\nexport {};\n" });
    const result = await checkContracts(root, [contract]);
    expect(result.violations.map((v) => v.missing)).toEqual(["alpha", "beta"]);
  });
});

describe("checkPolicy", () => {
  test("reports raw hex, lit_chars, and forbidden dependencies", async () => {
    const root = await tempRepo({
      "src/a.ts": 'const color = "#abc";\nconst token = line.lit_chars;\n',
      "package.json": JSON.stringify({ dependencies: { "yt-dlp": "1.0.0" } }),
    });
    const result = await checkPolicy(root, ["src/a.ts"]);
    expect(result.rawHex).toEqual([{ file: "src/a.ts", line: 1, literal: "#abc" }]);
    expect(result.litChars).toEqual([{ file: "src/a.ts", line: 2 }]);
    expect(result.forbiddenDeps).toContainEqual({ file: "package.json", dependency: "yt-dlp" });
  });

  test("ignores comments in audited sources", async () => {
    const root = await tempRepo({
      "src/a.ts": "// #fff lit_chars yt-dlp\nexport const ok = true;\n",
    });
    const result = await checkPolicy(root, ["src/a.ts"]);
    expect(result.rawHex).toEqual([]);
    expect(result.litChars).toEqual([]);
    expect(result.forbiddenDeps).toEqual([]);
  });

  test("applies narrow exemptions for themes.ts raw hex and allows zero yt-dlp exemptions", async () => {
    const themesFile = "clients/nsh_desktop/src/themes.ts";
    const mpvFile = "tools/bridge/mpv_engine.ts";
    const offlineFile = "tools/bridge/offline_downloads.ts";
    expect(RAW_HEX_EXEMPT_FILES.has(themesFile)).toBe(true);
    expect(FORBIDDEN_DEP_EXEMPTIONS[mpvFile]).toBeUndefined();
    expect(FORBIDDEN_DEP_EXEMPTIONS[offlineFile]).toBeUndefined();
    for (const exemptions of Object.values(FORBIDDEN_DEP_EXEMPTIONS)) {
      expect(exemptions).not.toContain("yt-dlp");
    }

    const root = await tempRepo({
      [themesFile]: 'export const accent = "#112233";\nconst bad = line.lit_chars;\n',
      [mpvFile]: 'const bin = "yt-dlp";\nconst banned = "rustypipe";\n',
      [offlineFile]: 'const bin = "yt-dlp";\n',
      "tools/bridge/other.ts": 'const bin = "yt-dlp";\n',
      "package.json": JSON.stringify({ dependencies: { "yt-dlp": "1.0.0" } }),
    });
    const result = await checkPolicy(root, [themesFile, mpvFile, offlineFile, "tools/bridge/other.ts"]);
    expect(result.rawHex).toEqual([]);
    expect(result.litChars).toEqual([{ file: themesFile, line: 2 }]);
    expect(result.forbiddenDeps).toContainEqual({ file: mpvFile, dependency: "rustypipe" });
    expect(result.forbiddenDeps).toContainEqual({ file: mpvFile, dependency: "yt-dlp" });
    expect(result.forbiddenDeps).toContainEqual({ file: offlineFile, dependency: "yt-dlp" });
    expect(result.forbiddenDeps).toContainEqual({
      file: "tools/bridge/other.ts",
      dependency: "yt-dlp",
    });
    expect(result.forbiddenDeps).toContainEqual({ file: "package.json", dependency: "yt-dlp" });
  });
});

describe("discoverWaveAuditFiles", () => {
  test("discovers non-test ts/tsx sources across Wave 1-19 roots and skips ignored dirs", async () => {
    const root = await tempRepo({
      "tools/bridge/a.ts": "export const a = 1;\n",
      "tools/bridge/a.test.ts": "export const t = 1;\n",
      "clients/nsh_desktop/src/model/m.ts": "export const m = 1;\n",
      "clients/nsh_desktop/src/native/View.tsx": "export const v = 1;\n",
      "clients/nsh_desktop/src/native/.nsh/types/foo.d.ts": "export {};\n",
      "clients/nsh_desktop/src/native/View.test.tsx": "export {};\n",
      "clients/nsh_desktop/src/runtime/r.ts": "export const r = 1;\n",
      "clients/nsh_desktop/src/runtime/types.d.ts": "export type T = number;\n",
    });
    expect(await discoverWaveAuditFiles(root)).toEqual([
      "clients/nsh_desktop/src/model/m.ts",
      "clients/nsh_desktop/src/native/View.tsx",
      "clients/nsh_desktop/src/runtime/r.ts",
      "tools/bridge/a.ts",
    ]);
  });
});

describe("auditWave6Wiring", () => {
  test("returns ok on a fully wired synthetic repository", async () => {
    const root = await cleanRepo();
    const result = await auditWave6Wiring(root);
    expect(formatAuditResult(result)).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.orphans).toEqual([]);
    expect(result.contractViolations).toEqual([]);
    expect(result.rawHex).toEqual([]);
    expect(result.litChars).toEqual([]);
    expect(result.forbiddenDeps).toEqual([]);
    expect(result.filesScanned.length).toBeGreaterThan(10);
  });

  test("fails when an audited file contains raw hex or lit_chars", async () => {
    const root = await cleanRepo();
    const target = WAVE_AUDIT_FILES[0];
    const path = join(root, target);
    const fs = await import("node:fs/promises");
    await fs.appendFile(path, '\nconst bad = "#ff00aa";\nconst w = line.lit_chars;\n');
    const result = await auditWave6Wiring(root);
    expect(result.ok).toBe(false);
    expect(result.rawHex.some((v) => v.file === target && v.literal === "#ff00aa")).toBe(true);
    expect(result.litChars.some((v) => v.file === target)).toBe(true);
    const lines = formatAuditResult(result);
    expect(lines.some((line) => line.startsWith("raw-hex:"))).toBe(true);
    expect(lines.some((line) => line.startsWith("lit_chars:"))).toBe(true);
  });

  test("fails when a wave module becomes an orphan", async () => {
    const root = await cleanRepo();
    const spec = WAVE_MODULES.find((item) => item.id === "radio_engine");
    if (!spec) throw new Error("radio_engine spec missing");
    const fs = await import("node:fs/promises");
    for (const consumer of spec.consumerPaths) {
      await fs.writeFile(join(root, consumer), "export const unrelated = true;\n");
    }
    const result = await auditWave6Wiring(root);
    expect(result.ok).toBe(false);
    expect(result.orphans.some((f) => f.moduleId === "radio_engine")).toBe(true);
  });
});

describe("real repository audit", () => {
  const repoRoot = join(import.meta.dir, "..");

  test("all discovered Wave 1-19 sources have zero raw hex, zero lit_chars, and zero forbidden deps", async () => {
    const result = await auditWave6Wiring(repoRoot);
    expect(result.filesScanned.length).toBeGreaterThan(100);
    expect(result.rawHex).toEqual([]);
    expect(result.litChars).toEqual([]);
    expect(result.forbiddenDeps).toEqual([]);
    // Modules that are genuinely wired must never regress into false positives.
    const orphanIds = result.orphans.map((f) => f.moduleId);
    expect(orphanIds).not.toContain("os_media_session");
    expect(orphanIds).not.toContain("local_folder_scanner");
    expect(orphanIds).not.toContain("media_session");
    expect(orphanIds).not.toContain("insights_model");
  });
});

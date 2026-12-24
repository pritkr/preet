import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { scanRepo, scanSecrets } from "./check_secrets_guard";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });

async function tempRepo(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "secrets-guard-"));
  roots.push(root);
  for (const [name, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, name)), { recursive: true });
    await writeFile(join(root, name), content);
  }
  return root;
}

// Synthetic patterns are assembled at runtime so this test file itself stays clean.
const BEGIN = "-----BEGIN ";
const END = "-----";
const KEY = "PRIVATE KEY";
const RSA_PRIV = BEGIN + "RSA " + KEY + END;
const EC_PRIV = BEGIN + "EC " + KEY + END;
const OPENSSH_PRIV = BEGIN + "OPENSSH " + KEY + END;
const GENERIC_PRIV = BEGIN + KEY + END;
const GOOG_API = "AIza" + "A".repeat(35);
const GH_TOKEN = "ghp_" + "b".repeat(36);
const GH_OAUTH = "gho_" + "C".repeat(36);

describe("secrets guard", () => {
  test("scanSecrets flags all supported patterns by line", () => {
    const text = ["clean line", RSA_PRIV, EC_PRIV, OPENSSH_PRIV, GENERIC_PRIV, GOOG_API, GH_TOKEN, GH_OAUTH, "short AIza123", "ghp_tooshort"].join("\n");
    const hits = scanSecrets(text, "x.ts");
    expect(hits).toEqual([
      { file: "x.ts", line: 2, kind: "private_key" },
      { file: "x.ts", line: 3, kind: "private_key" },
      { file: "x.ts", line: 4, kind: "private_key" },
      { file: "x.ts", line: 5, kind: "private_key" },
      { file: "x.ts", line: 6, kind: "google_api_key" },
      { file: "x.ts", line: 7, kind: "github_token" },
      { file: "x.ts", line: 8, kind: "github_token" },
    ]);
  });

  test("scanSecrets returns nothing for clean text", () => {
    expect(scanSecrets("const key = process.env.API_KEY;\n// no secrets here", "x.blood")).toEqual([]);
  });

  test("scanRepo walks allowed roots/extensions and skips ignored dirs", async () => {
    const root = await tempRepo({
      "apps/preet/src/main.blood": "clean",
      "clients/tui/src/clean.ts": "clean",
      "packages/core/data/config.json": '{"k": "ok"}',
      "platform/android/preet-core/src/host.h": "#define CLEAN 1",
      "config/appearance/theme.json": '{"accent": "blue"}',
      "packages/core/target/gen.rs": GH_TOKEN,
      "packages/core/.git/config.ts": GOOG_API,
      "packages/core/node_modules/x.json": RSA_PRIV,
      "packages/core/.blood/cache.ts": RSA_PRIV,
      "packages/core/notes.txt": GH_TOKEN,
      "packages/core/readme.md": GOOG_API,
      "other/src/skip.ts": GH_TOKEN,
    });
    expect(await scanRepo(root)).toEqual([]);
  });

  test("scanRepo reports hits with file and line", async () => {
    const root = await tempRepo({
      "apps/preet/src/main.blood": "line one\n" + RSA_PRIV,
      "clients/cli/src/run.ts": "const token = \"" + GH_TOKEN + "\";",
      "config/solver_manifest.json": '{ "apiKey": "' + GOOG_API + '" }',
      "platform/android/preet-core/src/host.c": "#include <stdio.h>",
    });
    expect(await scanRepo(root)).toEqual([
      { file: join(root, "apps/preet/src/main.blood"), line: 2, kind: "private_key" },
      { file: join(root, "clients/cli/src/run.ts"), line: 1, kind: "github_token" },
      { file: join(root, "config/solver_manifest.json"), line: 1, kind: "google_api_key" },
    ]);
  });
});

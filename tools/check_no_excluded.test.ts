import { afterEach, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, extname, join } from "node:path";
import { EXCLUDED_TOKENS, scanRepo, scanTextForExcluded } from "./check_no_excluded";

const REPO_ROOT = join(import.meta.dir, "..");
const WAVE_EXTENSIONS = new Set([".ts", ".tsx", ".blood", ".rs", ".kt", ".c", ".h", ".json"]);
const SKIP_DIRS = new Set(["target", ".git", "node_modules", ".blood", ".nsh", ".wrangler"]);

function walkWaveFiles(rootDir: string, out: string[] = []): string[] {
  let entries;
  try {
    entries = readdirSync(rootDir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = join(rootDir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walkWaveFiles(full, out);
    } else if (
      entry.isFile() &&
      WAVE_EXTENSIONS.has(extname(entry.name)) &&
      !entry.name.includes(".test.")
    ) {
      out.push(full);
    }
  }
  return out;
}

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });

async function tempRepo(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "n40-"));
  roots.push(root);
  for (const [name, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, name)), { recursive: true });
    await writeFile(join(root, name), content);
  }
  return root;
}

describe("N40 excluded integration guard", () => {
  test("EXCLUDED_TOKENS locks the N40 exclusion list", () => {
    expect(EXCLUDED_TOKENS).toEqual([
      "listenbrainz",
      "last.fm",
      "lastfm",
      "discord_rpc",
      "discord-rpc",
    ]);
  });

  test("scanTextForExcluded detects tokens case-insensitively by line", () => {
    expect(scanTextForExcluded("const theme = 'studio';\n// clean", "x.blood")).toEqual([]);
    const text = "ListenBrainz\nLAST.FM\nlastfm\nDISCORD_RPC\nDiscord-RPC\nunrelated";
    const hits = scanTextForExcluded(text, "x.blood");
    expect(hits.map((hit) => [hit.line, hit.token])).toEqual([
      [1, "listenbrainz"], [2, "last.fm"], [3, "lastfm"], [4, "discord_rpc"], [5, "discord-rpc"],
    ]);
    // CRLF line endings preserve line numbers.
    const crlf = "ok\r\nListenBrainz\r\nok\r\nlast.fm";
    expect(scanTextForExcluded(crlf, "x.rs").map((hit) => [hit.line, hit.token])).toEqual([
      [2, "listenbrainz"],
      [4, "last.fm"],
    ]);
  });

  test("scanRepo tolerates empty root and scans all source roots and extensions", async () => {
    const emptyRoot = await tempRepo({});
    expect(await scanRepo(emptyRoot)).toEqual([]);

    const root = await tempRepo({
      "apps/a/main.blood": "ListenBrainz",
      "clients/b/ui.rs": "last.fm",
      "packages/c/mod.kt": "lastfm",
      "packages/c/nested/target/ignored.kt": "lastfm",
      "platform/d/host.c": "discord_rpc",
      "platform/d/host.h": "discord-rpc",
      "platform/d/notes.md": "listenbrainz lastfm discord_rpc",
    });
    const hits = await scanRepo(root);
    expect(hits.map((hit) => [hit.file.slice(root.length + 1), hit.line, hit.token]).sort()).toEqual([
      ["apps/a/main.blood", 1, "listenbrainz"],
      ["clients/b/ui.rs", 1, "last.fm"],
      ["packages/c/mod.kt", 1, "lastfm"],
      ["platform/d/host.c", 1, "discord_rpc"],
      ["platform/d/host.h", 1, "discord-rpc"],
    ]);
  });

  test("scanRepo skips clean, non-source and ignored trees", async () => {
    const root = await tempRepo({
      "workspace.blood": 'Workspace { members: ["packages/core/queue"] }',
      "apps/preet/src/main.blood": "// clean source",
      "packages/core/queue/target/gen.rs": "listenbrainz",
      "packages/core/queue/.git/config.c": "lastfm",
      "packages/core/queue/node_modules/x.kt": "discord_rpc",
      "packages/core/queue/notes.txt": "discord-rpc last.fm",
      "platform/android/preet-core/src/host.h": "#define CLEAN 1",
    });
    expect(await scanRepo(root)).toEqual([]);
  });

  test("scanRepo reports workspace and source hits with file and line", async () => {
    const root = await tempRepo({
      "workspace.blood": "// Last.fm exclusion",
      "clients/tui/src/tui.blood": "line one\nconst service = 'ListenBrainz';",
      "platform/android/preet-core/src/host.c": "DISCORD-RPC",
      "clients/tui/target/ignored.blood": "listenbrainz",
      "packages/core/queue/readme.md": "lastfm",
    });
    expect(await scanRepo(root)).toEqual([
      { file: join(root, "workspace.blood"), line: 1, token: "last.fm" },
      { file: join(root, "clients/tui/src/tui.blood"), line: 2, token: "listenbrainz" },
      { file: join(root, "platform/android/preet-core/src/host.c"), line: 1, token: "discord-rpc" },
    ]);
  });
});

describe("Wave 1–15 N40 real-repo coverage", () => {
  test("real repo scanRepo stays clean across workspace and native sources", async () => {
    expect(await scanRepo(REPO_ROOT)).toEqual([]);
  });

  test("Wave 1–15 TypeScript, TSX, bridge, and packaging modules contain no excluded integration tokens", () => {
    const rootsToScan = [
      join(REPO_ROOT, "clients/nsh_desktop/src"),
      join(REPO_ROOT, "tools/bridge"),
      join(REPO_ROOT, "packaging"),
    ];
    const files: string[] = [];
    for (const dir of rootsToScan) walkWaveFiles(dir, files);
    files.sort();
    expect(files.length).toBeGreaterThan(50);

    for (const file of files) {
      const content = readFileSync(file, "utf8");
      expect(scanTextForExcluded(content, file)).toEqual([]);
    }
  });
});

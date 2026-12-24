import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { scanRepo, scanTextForExcluded } from "./check_no_excluded";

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
  test("scanTextForExcluded detects tokens case-insensitively by line", () => {
    expect(scanTextForExcluded("const theme = 'studio';\n// clean", "x.blood")).toEqual([]);
    const text = "ListenBrainz\nLAST.FM\nlastfm\nDISCORD_RPC\nDiscord-RPC\nunrelated";
    const hits = scanTextForExcluded(text, "x.blood");
    expect(hits.map((hit) => [hit.line, hit.token])).toEqual([
      [1, "listenbrainz"], [2, "last.fm"], [3, "lastfm"], [4, "discord_rpc"], [5, "discord-rpc"],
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

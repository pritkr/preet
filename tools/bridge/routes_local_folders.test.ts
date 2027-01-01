import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  computeOpaqueId,
  type EmbeddedArtwork,
  type LocalFolderRecord,
  type ScannedAudioFile,
} from "./local_folder_scanner";
import {
  createLocalFolderRegistry,
  handleLocalFolderRoute,
  parseByteRange,
  type LocalFolderRegistry,
  type LocalFolderRouteHelpers,
} from "./routes_local_folders";

// ---------------------------------------------------------------------------
// Synthetic fixture + temp dirs
// ---------------------------------------------------------------------------

function concat(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const part of parts) total += part.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function ascii(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 0xff;
  return out;
}

function synchsafe(value: number): Uint8Array {
  return new Uint8Array([
    (value >> 21) & 0x7f,
    (value >> 14) & 0x7f,
    (value >> 7) & 0x7f,
    value & 0x7f,
  ]);
}

function u32be(value: number): Uint8Array {
  return new Uint8Array([(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff]);
}

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02, 0x03]);

function buildMp3WithPngArt(title = "Preet Song"): Uint8Array {
  const id3Frame = (id: string, payload: Uint8Array): Uint8Array =>
    concat([ascii(id), synchsafe(payload.length), new Uint8Array([0, 0]), payload]);
  const apic = concat([
    new Uint8Array([0]),
    ascii("image/png"),
    new Uint8Array([0]),
    new Uint8Array([3]),
    ascii("cover"),
    new Uint8Array([0]),
    PNG_BYTES,
  ]);
  const titleText = concat([new Uint8Array([3]), new TextEncoder().encode(title)]);
  const body = concat([id3Frame("TIT2", titleText), id3Frame("APIC", apic)]);
  return concat([ascii("ID3"), new Uint8Array([4, 0, 0]), synchsafe(body.length), body, new Uint8Array([0xff, 0xfb, 0x90, 0x00])]);
}

const cleanupDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanupDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of cleanupDirs.splice(0)) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // best-effort cleanup
    }
  }
});

function makeLibraryTree() {
  const base = makeTempDir("preet-local-routes-");
  const root = join(base, "library");
  const outside = join(base, "outside");
  mkdirSync(root);
  mkdirSync(join(root, "sub"));
  mkdirSync(outside);

  const mp3Bytes = buildMp3WithPngArt();
  writeFileSync(join(root, "a.mp3"), mp3Bytes);
  writeFileSync(join(root, "Artist - Song.mp3"), ascii("plain audio payload with no tag"));
  writeFileSync(join(root, "sub", "b.flac"), concat([ascii("fLaC"), new Uint8Array([0x80, 0, 0, 0])]));
  writeFileSync(join(root, ".hidden.mp3"), mp3Bytes);
  writeFileSync(join(root, "notes.txt"), ascii("notes"));
  writeFileSync(join(outside, "evil.mp3"), mp3Bytes);
  symlinkSync(join(outside, "evil.mp3"), join(root, "escape.mp3"));

  return { base, root, rootReal: realpathSync(root), outside, mp3Bytes };
}

// ---------------------------------------------------------------------------
// Route test harness mirroring dev_media_bridge helpers
// ---------------------------------------------------------------------------

type JsonBody = Record<string, unknown>;

function makeHelpers(overrides: Partial<LocalFolderRouteHelpers> = {}): LocalFolderRouteHelpers {
  return {
    json(req: Request, status: number, body: unknown): Response {
      void req;
      return new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json; charset=utf-8" },
      });
    },
    async readJson(req: Request, maxBytes = 16 * 1024) {
      const lenHeader = req.headers.get("content-length");
      if (lenHeader && Number.isFinite(Number(lenHeader)) && Number(lenHeader) > maxBytes) {
        return { ok: false, error: "request body too large" };
      }
      if (!req.body) return { ok: true, data: {} };
      const text = await req.text();
      if (new TextEncoder().encode(text).byteLength > maxBytes) {
        return { ok: false, error: "request body too large" };
      }
      if (text.trim().length === 0) return { ok: true, data: {} };
      try {
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          return { ok: false, error: "json body must be an object" };
        }
        return { ok: true, data: parsed as JsonBody };
      } catch {
        return { ok: false, error: "invalid json body" };
      }
    },
    maxBodyBytes: 16 * 1024,
    ...overrides,
  };
}

interface SendOptions {
  body?: unknown;
  rawBody?: string;
  headers?: Record<string, string>;
  registry?: LocalFolderRegistry;
  helpers?: LocalFolderRouteHelpers;
}

function createTestBridge() {
  const registry = createLocalFolderRegistry();
  const helpers = makeHelpers();

  const send = async (
    method: string,
    pathWithQuery: string,
    options: SendOptions = {},
  ): Promise<{ res: Response | null; data: JsonBody | null }> => {
    const url = `http://127.0.0.1:18923${pathWithQuery}`;
    const path = pathWithQuery.split("?")[0]!;
    let rawBody: string | undefined;
    if (options.body !== undefined) rawBody = JSON.stringify(options.body);
    else if (options.rawBody !== undefined) rawBody = options.rawBody;
    const headers: Record<string, string> = { ...(options.headers ?? {}) };
    if (rawBody !== undefined && headers["content-type"] === undefined && headers["Content-Type"] === undefined) {
      headers["Content-Type"] = "application/json";
    }
    const req = new Request(url, {
      method,
      headers,
      ...(rawBody !== undefined ? { body: rawBody } : {}),
    });
    const res = await handleLocalFolderRoute(
      req,
      path,
      options.helpers ?? helpers,
      options.registry ?? registry,
    );
    let data: JsonBody | null = null;
    if (res && res.status !== 204) {
      const text = await res.clone().text();
      if (text.length > 0) {
        try {
          data = JSON.parse(text) as JsonBody;
        } catch {
          data = null;
        }
      }
    }
    return { res, data };
  };

  return { registry, helpers, send };
}

async function registerRoot(send: ReturnType<typeof createTestBridge>["send"], root: string) {
  const { res, data } = await send("POST", "/local/folders", { body: { path: root } });
  expect(res?.status).toBe(201);
  expect(data?.ok).toBe(true);
  return data as JsonBody;
}

// ---------------------------------------------------------------------------
// parseByteRange
// ---------------------------------------------------------------------------

describe("parseByteRange", () => {
  test("returns none for missing, empty or whitespace headers", () => {
    expect(parseByteRange(null, 100)).toEqual({ kind: "none" });
    expect(parseByteRange("", 100)).toEqual({ kind: "none" });
    expect(parseByteRange("   ", 100)).toEqual({ kind: "none" });
  });

  test("parses start-end, open-ended and suffix ranges (case-insensitive)", () => {
    expect(parseByteRange("bytes=0-9", 100)).toEqual({ kind: "range", start: 0, end: 9 });
    expect(parseByteRange("bytes=10-", 100)).toEqual({ kind: "range", start: 10, end: 99 });
    expect(parseByteRange("bytes=-10", 100)).toEqual({ kind: "range", start: 90, end: 99 });
    expect(parseByteRange("bytes=-500", 100)).toEqual({ kind: "range", start: 0, end: 99 });
    expect(parseByteRange("bytes=0-999", 100)).toEqual({ kind: "range", start: 0, end: 99 });
    expect(parseByteRange("BYTES=90-99", 100)).toEqual({ kind: "range", start: 90, end: 99 });
    expect(parseByteRange("  bytes=5-5  ", 100)).toEqual({ kind: "range", start: 5, end: 5 });
  });

  test("rejects malformed, multi-range and unsatisfiable values", () => {
    const bad = [
      "bytes=",
      "bytes=-",
      "items=0-1",
      "bytes=abc-def",
      "bytes=1-2-3",
      "bytes=--5",
      "bytes=-0",
      "bytes=100-120",
      "bytes=20-10",
      "bytes=0-1,5-6",
      "bytes= 0-1",
    ];
    for (const header of bad) {
      expect(parseByteRange(header, 100)).toEqual({ kind: "unsatisfiable" });
    }
    expect(parseByteRange("bytes=0-0", 0)).toEqual({ kind: "unsatisfiable" });
    expect(parseByteRange("bytes=0-0", -5)).toEqual({ kind: "unsatisfiable" });
  });
});

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

describe("createLocalFolderRegistry", () => {
  test("registers deterministic ids, dedupes and lists folders", async () => {
    const tree = makeLibraryTree();
    const registry = createLocalFolderRegistry();
    expect(registry.listFolders()).toEqual([]);

    const record = registry.registerFolder(tree.rootReal, "library");
    expect(record.id).toBe(computeOpaqueId(tree.rootReal));
    expect(record.path).toBe(tree.rootReal);
    expect(record.label).toBe("library");
    expect(record.trackCount).toBe(0);
    expect(registry.getFolder(record.id)).toEqual(record);

    const again = registry.registerFolder(tree.rootReal, "other label");
    expect(again).toBe(record);
    expect(registry.listFolders()).toHaveLength(1);
  });

  test("rescans, filters tracks by folder and aggregates counters", async () => {
    const treeA = makeLibraryTree();
    const treeB = makeLibraryTree();
    const registry = createLocalFolderRegistry();
    const a = registry.registerFolder(treeA.rootReal, "A");
    const b = registry.registerFolder(treeB.rootReal, "B");

    expect(registry.listTracks()).toEqual([]);
    expect(registry.listTracks("missing")).toEqual([]);
    expect(await registry.rescanFolder("missing")).toBeNull();

    const scanA = await registry.rescanFolder(a.id);
    expect(scanA).toEqual({ scanned: 3, added: 3, updated: 0, removed: 0 });
    expect(registry.getFolder(a.id)?.trackCount).toBe(3);
    expect(registry.getFolder(a.id)?.lastScannedAtMs).toBeGreaterThan(0);
    expect(registry.listTracks(a.id)).toHaveLength(3);
    expect(registry.listTracks(b.id)).toEqual([]);
    expect(registry.listTracks()).toHaveLength(3);

    const all = await registry.rescanAll();
    expect(all).toEqual({ scanned: 6, added: 3, updated: 0, removed: 0 });
    expect(registry.listTracks()).toHaveLength(6);

    for (const track of registry.listTracks()) {
      expect(registry.getTrack(track.id)).toBeDefined();
      expect("absPath" in track).toBe(false);
      expect("relPath" in track).toBe(false);
      expect(track.streamUrl).toBe(`/local/tracks/${track.id}/stream`);
    }
  });

  test("removeFolder drops metadata only and never deletes files on disk", async () => {
    const tree = makeLibraryTree();
    const registry = createLocalFolderRegistry();
    const folder = registry.registerFolder(tree.rootReal, "library");
    await registry.rescanFolder(folder.id);
    const tracks = registry.listTracks();
    expect(tracks).toHaveLength(3);

    expect(registry.removeFolder("missing")).toBe(false);
    expect(registry.removeFolder(folder.id)).toBe(true);
    expect(registry.removeFolder(folder.id)).toBe(false);
    expect(registry.getFolder(folder.id)).toBeUndefined();
    expect(registry.listFolders()).toEqual([]);
    expect(registry.listTracks()).toEqual([]);
    expect(registry.getTrack(tracks[0]!.id)).toBeUndefined();
    expect(existsSync(join(tree.root, "a.mp3"))).toBe(true);
    expect(existsSync(join(tree.root, "Artist - Song.mp3"))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

describe("handleLocalFolderRoute routing", () => {
  test("returns null for non-/local paths and 404 for unknown /local routes", async () => {
    const { send } = createTestBridge();
    for (const path of ["/auth/session", "/store/state", "/health", "/local", "/localx", ""]) {
      const { res } = await send("GET", path);
      expect(res).toBeNull();
    }

    for (const route of [
      "GET /local/unknown",
      "GET /local/folders-extra",
      "GET /local/tracks/abc",
      "GET /local/tracks/abc/stream/extra",
      "GET /local/tracks/abc/art/extra",
      "GET /local/tracks/abc/unknown",
      "GET /local/other",
    ]) {
      const [method, path] = route.split(" ") as [string, string];
      const { res, data } = await send(method, path);
      expect(res?.status).toBe(404);
      expect(data?.ok).toBe(false);
    }
  });

  test("rejects wrong methods with 405", async () => {
    const { send } = createTestBridge();
    const cases: Array<[string, string]> = [
      ["PUT", "/local/folders"],
      ["DELETE", "/local/folders"],
      ["GET", "/local/scan"],
      ["POST", "/local/tracks"],
      ["POST", "/local/tracks/abcdef123456/stream"],
      ["DELETE", "/local/tracks/abcdef123456/stream"],
      ["PUT", "/local/tracks/abcdef123456/art"],
      ["POST", "/local/folders/abcdef123456"],
      ["GET", "/local/folders/abcdef123456"],
    ];
    for (const [method, path] of cases) {
      const { res, data } = await send(method, path);
      expect(res?.status).toBe(405);
      expect(data).toEqual({ ok: false, error: "method not allowed" });
    }
  });
});

// ---------------------------------------------------------------------------
// /local/folders
// ---------------------------------------------------------------------------

describe("/local/folders routes", () => {
  test("GET returns an empty list initially and POST registers + scans a folder", async () => {
    const tree = makeLibraryTree();
    const { send } = createTestBridge();

    const initial = await send("GET", "/local/folders");
    expect(initial.res?.status).toBe(200);
    expect(initial.data).toEqual({ ok: true, folders: [] });

    const created = await send("POST", "/local/folders", { body: { path: tree.root } });
    expect(created.res?.status).toBe(201);
    expect(created.data?.ok).toBe(true);
    expect(created.data?.scan).toEqual({ scanned: 3, added: 3, updated: 0, removed: 0 });
    const folder = created.data?.folder as LocalFolderRecord;
    expect(folder).toMatchObject({
      id: computeOpaqueId(tree.rootReal),
      path: tree.rootReal,
      label: "library",
      trackCount: 3,
    });
    expect(folder.lastScannedAtMs).toBeGreaterThan(0);

    const listed = await send("GET", "/local/folders");
    expect(listed.data?.folders).toEqual([folder]);
  });

  test("POST resolves a symlinked folder root to its canonical realpath", async () => {
    const tree = makeLibraryTree();
    const link = join(tree.base, "library-link");
    symlinkSync(tree.root, link);
    const { send } = createTestBridge();

    const { res, data } = await send("POST", "/local/folders", { body: { path: link } });
    expect(res?.status).toBe(201);
    const folder = data?.folder as LocalFolderRecord;
    expect(folder.path).toBe(tree.rootReal);
    expect(folder.id).toBe(computeOpaqueId(tree.rootReal));
    expect(folder.label).toBe("library");
  });

  test("POST of an already-registered folder triggers an incremental rescan and returns 200", async () => {
    const tree = makeLibraryTree();
    const { send } = createTestBridge();
    const first = await registerRoot(send, tree.root);
    const folder = first.folder as LocalFolderRecord;

    const second = await send("POST", "/local/folders", { body: { path: tree.rootReal } });
    expect(second.res?.status).toBe(200);
    expect(second.data?.ok).toBe(true);
    expect((second.data?.folder as LocalFolderRecord).id).toBe(folder.id);
    expect(second.data?.scan).toEqual({ scanned: 3, added: 0, updated: 0, removed: 0 });
  });

  test("POST rejects invalid, control, missing, non-directory and filesystem-root paths", async () => {
    const tree = makeLibraryTree();
    const file = join(tree.root, "notes.txt");
    const missing = join(tree.base, "missing");
    const { send } = createTestBridge();

    const cases: Array<[unknown, number, string]> = [
      [undefined, 400, "path must be a non-empty string"],
      [123, 400, "path must be a non-empty string"],
      ["", 400, "path must be a non-empty string"],
      ["   ", 400, "path must be a non-empty string"],
      [`${tree.base}/bad\u0000path`, 400, "invalid folder path"],
      [`${tree.base}/bad\u0007path`, 400, "invalid folder path"],
      [missing, 400, "folder path does not exist or is not accessible"],
      [file, 400, "path is not a directory"],
      ["/", 403, "filesystem root cannot be scanned"],
    ];
    for (const [path, status, error] of cases) {
      const { res, data } = await send("POST", "/local/folders", { body: { path } });
      expect(res?.status).toBe(status);
      expect(data).toEqual({ ok: false, error });
    }
  });

  test("POST surfaces malformed JSON and oversized bodies as 400", async () => {
    const { send } = createTestBridge();
    const invalidJson = await send("POST", "/local/folders", { rawBody: "{not json" });
    expect(invalidJson.res?.status).toBe(400);
    expect(invalidJson.data).toEqual({ ok: false, error: "invalid json body" });

    const arrayBody = await send("POST", "/local/folders", { rawBody: "[]" });
    expect(arrayBody.res?.status).toBe(400);
    expect(arrayBody.data).toEqual({ ok: false, error: "json body must be an object" });

    const smallHelpers = makeHelpers({ maxBodyBytes: 8 });
    const oversized = await send("POST", "/local/folders", {
      body: { path: "/tmp/definitely-too-long" },
      helpers: smallHelpers,
    });
    expect(oversized.res?.status).toBe(400);
    expect(oversized.data).toEqual({ ok: false, error: "request body too large" });

    const empty = await send("POST", "/local/folders", { rawBody: "" });
    expect(empty.res?.status).toBe(400);
    expect(empty.data).toEqual({ ok: false, error: "path must be a non-empty string" });
  });

  test("DELETE removes metadata only and validates ids", async () => {
    const tree = makeLibraryTree();
    const { send } = createTestBridge();
    const created = await registerRoot(send, tree.root);
    const folder = created.folder as LocalFolderRecord;
    const tracks = (await send("GET", "/local/tracks")).data?.tracks as Array<{ id: string }>;

    const badId = await send("DELETE", "/local/folders/not-hex!");
    expect(badId.res?.status).toBe(400);
    expect(badId.data).toEqual({ ok: false, error: "invalid folder id" });

    const emptyId = await send("DELETE", "/local/folders/");
    expect(emptyId.res?.status).toBe(400);
    expect(emptyId.data).toEqual({ ok: false, error: "invalid folder id" });

    const tooLong = await send("DELETE", `/local/folders/${"a".repeat(65)}`);
    expect(tooLong.res?.status).toBe(400);

    const unknown = await send("DELETE", "/local/folders/deadbeef");
    expect(unknown.res?.status).toBe(404);
    expect(unknown.data).toEqual({ ok: false, error: "folder not found" });

    const removed = await send("DELETE", `/local/folders/${folder.id}`);
    expect(removed.res?.status).toBe(200);
    expect(removed.data).toEqual({ ok: true, removedId: folder.id });

    // Audio files on disk are never deleted.
    expect(existsSync(join(tree.root, "a.mp3"))).toBe(true);
    expect(existsSync(join(tree.root, "Artist - Song.mp3"))).toBe(true);
    expect(existsSync(join(tree.root, "sub", "b.flac"))).toBe(true);

    const again = await send("DELETE", `/local/folders/${folder.id}`);
    expect(again.res?.status).toBe(404);

    expect((await send("GET", "/local/folders")).data?.folders).toEqual([]);
    expect((await send("GET", "/local/tracks")).data?.tracks).toEqual([]);

    const streamAfterDelete = await send("GET", `/local/tracks/${tracks[0]!.id}/stream`);
    expect(streamAfterDelete.res?.status).toBe(404);
    expect(streamAfterDelete.data).toEqual({ ok: false, error: "track not found" });
  });
});

// ---------------------------------------------------------------------------
// /local/tracks + /local/scan
// ---------------------------------------------------------------------------

describe("/local/tracks and /local/scan routes", () => {
  test("GET /local/tracks returns opaque public tracks, filterable by folderId", async () => {
    const treeA = makeLibraryTree();
    const treeB = makeLibraryTree();
    const { send } = createTestBridge();
    const folderA = (await registerRoot(send, treeA.root)).folder as LocalFolderRecord;
    const folderB = (await registerRoot(send, treeB.root)).folder as LocalFolderRecord;

    const all = await send("GET", "/local/tracks");
    expect(all.res?.status).toBe(200);
    const tracks = all.data?.tracks as Array<Record<string, unknown>>;
    expect(tracks).toHaveLength(6);
    for (const track of tracks) {
      expect(track.source).toBe("local");
      expect(String(track.id)).toMatch(/^[0-9a-f]{24}$/);
      expect(track.streamUrl).toBe(`/local/tracks/${track.id}/stream`);
      expect("absPath" in track).toBe(false);
      expect("relPath" in track).toBe(false);
    }
    const serialized = JSON.stringify(all.data);
    expect(serialized.includes(treeA.rootReal)).toBe(false);
    expect(serialized.includes(treeB.rootReal)).toBe(false);
    expect(serialized.includes("a.mp3")).toBe(false);

    const filtered = await send("GET", `/local/tracks?folderId=${folderA.id}`);
    expect(filtered.res?.status).toBe(200);
    const filteredTracks = filtered.data?.tracks as Array<Record<string, unknown>>;
    expect(filteredTracks).toHaveLength(3);
    for (const track of filteredTracks) expect(track.folderId).toBe(folderA.id);

    const unknownFolder = await send("GET", `/local/tracks?folderId=${"f".repeat(24)}`);
    expect(unknownFolder.res?.status).toBe(200);
    expect(unknownFolder.data?.tracks).toEqual([]);

    const blankFilter = await send("GET", "/local/tracks?folderId=%20%20");
    expect(blankFilter.res?.status).toBe(200);
    expect(blankFilter.data?.tracks).toHaveLength(6);

    const badFilter = await send("GET", "/local/tracks?folderId=not-hex!");
    expect(badFilter.res?.status).toBe(400);
    expect(badFilter.data).toEqual({ ok: false, error: "invalid folderId" });

    // Every returned track id resolves in the registry.
    void folderB;
  });

  test("POST /local/scan reports incremental added/removed counters and updates trackCount", async () => {
    const tree = makeLibraryTree();
    const { send } = createTestBridge();
    const { folder: initialFolder } = await registerRoot(send, tree.root);
    const folder = initialFolder as LocalFolderRecord;

    const baseline = await send("POST", "/local/scan");
    expect(baseline.res?.status).toBe(200);
    expect(baseline.data).toEqual({ ok: true, scanned: 3, added: 0, updated: 0, removed: 0 });

    writeFileSync(join(tree.root, "new-track.mp3"), buildMp3WithPngArt("New Track"));
    const afterAdd = await send("POST", "/local/scan");
    expect(afterAdd.res?.status).toBe(200);
    expect(afterAdd.data).toEqual({ ok: true, scanned: 4, added: 1, updated: 0, removed: 0 });
    expect((await send("GET", "/local/folders")).data?.folders).toEqual([
      expect.objectContaining({ id: folder.id, trackCount: 4 }),
    ]);

    unlinkSync(join(tree.root, "new-track.mp3"));
    const afterRemove = await send("POST", "/local/scan");
    expect(afterRemove.data).toEqual({ ok: true, scanned: 3, added: 0, updated: 0, removed: 1 });
    expect((await send("GET", "/local/folders")).data?.folders).toEqual([
      expect.objectContaining({ id: folder.id, trackCount: 3 }),
    ]);
  });

  test("POST /local/scan with no folders registered returns zero counters", async () => {
    const { send } = createTestBridge();
    const { res, data } = await send("POST", "/local/scan");
    expect(res?.status).toBe(200);
    expect(data).toEqual({ ok: true, scanned: 0, added: 0, updated: 0, removed: 0 });
  });
});

// ---------------------------------------------------------------------------
// Streaming
// ---------------------------------------------------------------------------

describe("GET/HEAD /local/tracks/:id/stream", () => {
  test("serves full file, byte ranges (206), HEAD and 416 unsatisfiable ranges", async () => {
    const tree = makeLibraryTree();
    const { send } = createTestBridge();
    await registerRoot(send, tree.root);
    const tracks = (await send("GET", "/local/tracks")).data?.tracks as Array<Record<string, unknown>>;
    const artTrack = tracks.find((t) => t.title === "Preet Song")!;
    const id = String(artTrack.id);
    const total = tree.mp3Bytes.length;

    const full = await send("GET", `/local/tracks/${id}/stream`);
    expect(full.res?.status).toBe(200);
    expect(full.res?.headers.get("content-type")).toBe("audio/mpeg");
    expect(full.res?.headers.get("accept-ranges")).toBe("bytes");
    expect(full.res?.headers.get("content-length")).toBe(String(total));
    expect(full.res?.headers.get("cache-control")).toBe("private, max-age=0");
    expect(full.res?.headers.get("x-content-type-options")).toBe("nosniff");
    expect(full.res?.headers.get("content-range")).toBeNull();
    const fullBytes = new Uint8Array(await full.res!.arrayBuffer());
    expect(Array.from(fullBytes)).toEqual(Array.from(tree.mp3Bytes));

    const ranged = await send("GET", `/local/tracks/${id}/stream`, { headers: { Range: "bytes=0-9" } });
    expect(ranged.res?.status).toBe(206);
    expect(ranged.res?.headers.get("content-range")).toBe(`bytes 0-9/${total}`);
    expect(ranged.res?.headers.get("content-length")).toBe("10");
    expect(Array.from(new Uint8Array(await ranged.res!.arrayBuffer()))).toEqual(
      Array.from(tree.mp3Bytes.slice(0, 10)),
    );

    const openEnded = await send("GET", `/local/tracks/${id}/stream`, { headers: { Range: "bytes=10-" } });
    expect(openEnded.res?.status).toBe(206);
    expect(openEnded.res?.headers.get("content-range")).toBe(`bytes 10-${total - 1}/${total}`);
    expect(Array.from(new Uint8Array(await openEnded.res!.arrayBuffer()))).toEqual(
      Array.from(tree.mp3Bytes.slice(10)),
    );

    const suffix = await send("GET", `/local/tracks/${id}/stream`, { headers: { Range: "bytes=-4" } });
    expect(suffix.res?.status).toBe(206);
    expect(suffix.res?.headers.get("content-range")).toBe(`bytes ${total - 4}-${total - 1}/${total}`);
    expect(Array.from(new Uint8Array(await suffix.res!.arrayBuffer()))).toEqual(
      Array.from(tree.mp3Bytes.slice(total - 4)),
    );

    const clamped = await send("GET", `/local/tracks/${id}/stream`, { headers: { Range: `bytes=0-${total + 500}` } });
    expect(clamped.res?.status).toBe(206);
    expect(clamped.res?.headers.get("content-range")).toBe(`bytes 0-${total - 1}/${total}`);

    const unsat = await send("GET", `/local/tracks/${id}/stream`, { headers: { Range: `bytes=${total}-` } });
    expect(unsat.res?.status).toBe(416);
    expect(unsat.res?.headers.get("content-range")).toBe(`bytes */${total}`);
    expect(unsat.res?.headers.get("accept-ranges")).toBe("bytes");
    expect(unsat.data).toEqual({ ok: false, error: "range not satisfiable" });

    const malformedRange = await send("GET", `/local/tracks/${id}/stream`, { headers: { Range: "bytes=abc-def" } });
    expect(malformedRange.res?.status).toBe(416);

    const headFull = await send("HEAD", `/local/tracks/${id}/stream`);
    expect(headFull.res?.status).toBe(200);
    expect(headFull.res?.headers.get("content-length")).toBe(String(total));
    expect(headFull.res?.headers.get("content-type")).toBe("audio/mpeg");
    expect(headFull.res?.body).toBeNull();

    const headRange = await send("HEAD", `/local/tracks/${id}/stream`, { headers: { Range: "bytes=0-3" } });
    expect(headRange.res?.status).toBe(206);
    expect(headRange.res?.headers.get("content-range")).toBe(`bytes 0-3/${total}`);
    expect(headRange.res?.headers.get("content-length")).toBe("4");
    expect(headRange.res?.body).toBeNull();

    const headUnsat = await send("HEAD", `/local/tracks/${id}/stream`, { headers: { Range: `bytes=${total}-` } });
    expect(headUnsat.res?.status).toBe(416);
    expect(headUnsat.res?.headers.get("content-range")).toBe(`bytes */${total}`);
    expect(headUnsat.res?.body).toBeNull();
  });

  test("validates ids and reports 404 for unknown, deleted, escaped or missing files", async () => {
    const tree = makeLibraryTree();
    const { send } = createTestBridge();
    await registerRoot(send, tree.root);
    const tracks = (await send("GET", "/local/tracks")).data?.tracks as Array<Record<string, unknown>>;
    const artTrack = tracks.find((t) => t.title === "Preet Song")!;
    const id = String(artTrack.id);

    const badId = await send("GET", "/local/tracks/zzzz/stream");
    expect(badId.res?.status).toBe(400);
    expect(badId.data).toEqual({ ok: false, error: "invalid track id" });

    const badIdWithDash = await send("GET", "/local/tracks/not-hex/stream");
    expect(badIdWithDash.res?.status).toBe(400);

    const unknown = await send("GET", `/local/tracks/${"a".repeat(24)}/stream`);
    expect(unknown.res?.status).toBe(404);
    expect(unknown.data).toEqual({ ok: false, error: "track not found" });

    // Replace the indexed file with a symlink escaping the root -> 403.
    unlinkSync(join(tree.root, "a.mp3"));
    symlinkSync(join(tree.outside, "evil.mp3"), join(tree.root, "a.mp3"));
    const escaped = await send("GET", `/local/tracks/${id}/stream`);
    expect(escaped.res?.status).toBe(403);
    expect(escaped.data).toEqual({ ok: false, error: "track path escapes folder root" });

    // Restore a real file then delete it -> 404.
    unlinkSync(join(tree.root, "a.mp3"));
    writeFileSync(join(tree.root, "a.mp3"), tree.mp3Bytes);
    unlinkSync(join(tree.root, "a.mp3"));
    const deletedFile = await send("GET", `/local/tracks/${id}/stream`);
    expect(deletedFile.res?.status).toBe(404);
    expect(deletedFile.data).toEqual({ ok: false, error: "track file not found" });

    // Remove the whole folder root -> 404 folder no longer exists.
    writeFileSync(join(tree.root, "a.mp3"), tree.mp3Bytes);
    rmSync(tree.root, { recursive: true, force: true });
    const deletedRoot = await send("GET", `/local/tracks/${id}/stream`);
    expect(deletedRoot.res?.status).toBe(404);
    expect(deletedRoot.data).toEqual({ ok: false, error: "folder no longer exists" });
  });
});

// ---------------------------------------------------------------------------
// Artwork
// ---------------------------------------------------------------------------

describe("GET/HEAD /local/tracks/:id/art", () => {
  test("serves embedded PNG artwork with caching headers and supports HEAD", async () => {
    const tree = makeLibraryTree();
    const { send } = createTestBridge();
    await registerRoot(send, tree.root);
    const tracks = (await send("GET", "/local/tracks")).data?.tracks as Array<Record<string, unknown>>;
    const artTrack = tracks.find((t) => t.title === "Preet Song")!;
    const plainTrack = tracks.find((t) => t.title === "Song")!;
    const id = String(artTrack.id);

    expect(artTrack.hasArtwork).toBe(true);
    expect(artTrack.artworkUrl).toBe(`/local/tracks/${id}/art`);

    const art = await send("GET", `/local/tracks/${id}/art`);
    expect(art.res?.status).toBe(200);
    expect(art.res?.headers.get("content-type")).toBe("image/png");
    expect(art.res?.headers.get("content-length")).toBe(String(PNG_BYTES.length));
    expect(art.res?.headers.get("cache-control")).toBe("private, max-age=86400");
    expect(art.res?.headers.get("x-content-type-options")).toBe("nosniff");
    expect(Array.from(new Uint8Array(await art.res!.arrayBuffer()))).toEqual(Array.from(PNG_BYTES));

    const head = await send("HEAD", `/local/tracks/${id}/art`);
    expect(head.res?.status).toBe(200);
    expect(head.res?.headers.get("content-type")).toBe("image/png");
    expect(head.res?.headers.get("content-length")).toBe(String(PNG_BYTES.length));
    expect(head.res?.headers.get("cache-control")).toBe("private, max-age=86400");
    expect(head.res?.body).toBeNull();

    const plain = await send("GET", `/local/tracks/${String(plainTrack.id)}/art`);
    expect(plain.res?.status).toBe(404);
    expect(plain.data).toEqual({ ok: false, error: "artwork not found" });

    const badId = await send("GET", "/local/tracks/zzzz/art");
    expect(badId.res?.status).toBe(400);
    expect(badId.data).toEqual({ ok: false, error: "invalid track id" });

    const unknown = await send("GET", `/local/tracks/${"b".repeat(24)}/art`);
    expect(unknown.res?.status).toBe(404);
    expect(unknown.data).toEqual({ ok: false, error: "track not found" });
  });

  test("re-extracts artwork from disk when cached tags lack valid art and rejects malformed art", async () => {
    const tree = makeLibraryTree();
    const { send } = createTestBridge();
    const rootReal = tree.rootReal;
    const trackId = computeOpaqueId(join(rootReal, "a.mp3"));

    const makeFakeRegistry = (folder: LocalFolderRecord, track: ScannedAudioFile): LocalFolderRegistry => ({
      listFolders: () => [folder],
      getFolder: (id) => (id === folder.id ? folder : undefined),
      getTrack: (id) => (id === track.id ? track : undefined),
      listTracks: () => [],
      registerFolder: () => folder,
      removeFolder: () => false,
      rescanFolder: async () => null,
      rescanAll: async () => ({ scanned: 0, added: 0, updated: 0, removed: 0 }),
    });

    const folder: LocalFolderRecord = {
      id: "feedface",
      path: rootReal,
      label: "library",
      addedAtMs: 1,
      lastScannedAtMs: 2,
      trackCount: 1,
    };
    const baseTrack: ScannedAudioFile = {
      id: trackId,
      folderId: folder.id,
      absPath: join(rootReal, "a.mp3"),
      relPath: "a.mp3",
      ext: ".mp3",
      sizeBytes: tree.mp3Bytes.length,
      mtimeMs: 123,
      mimeType: "audio/mpeg",
      tags: {},
    };

    // Empty tags -> artwork is re-extracted from the file on disk.
    const fallbackRegistry = makeFakeRegistry(folder, baseTrack);
    const fallback = await send("GET", `/local/tracks/${trackId}/art`, {
      registry: fallbackRegistry,
    });
    expect(fallback.res?.status).toBe(200);
    expect(fallback.res?.headers.get("content-type")).toBe("image/png");
    expect(Array.from(new Uint8Array(await fallback.res!.arrayBuffer()))).toEqual(Array.from(PNG_BYTES));

    // A malformed cached artwork MIME is ignored, then disk fallback finds nothing on a plain file.
    const plainTrackId = computeOpaqueId(join(rootReal, "Artist - Song.mp3"));
    const plainTrack: ScannedAudioFile = {
      ...baseTrack,
      id: plainTrackId,
      absPath: join(rootReal, "Artist - Song.mp3"),
      relPath: "Artist - Song.mp3",
      tags: {
        artwork: { mimeType: "image/gif", data: PNG_BYTES } as unknown as EmbeddedArtwork,
      },
    };
    const malformedRegistry = makeFakeRegistry(folder, plainTrack);
    const malformed = await send("GET", `/local/tracks/${plainTrackId}/art`, {
      registry: malformedRegistry,
    });
    expect(malformed.res?.status).toBe(404);
    expect(malformed.data).toEqual({ ok: false, error: "artwork not found" });

    // Non-Uint8Array / empty artwork data is also rejected.
    const emptyArtTrack: ScannedAudioFile = {
      ...plainTrack,
      id: computeOpaqueId(join(rootReal, "Artist - Song.mp3")),
      tags: {
        artwork: { mimeType: "image/png", data: "not-bytes" } as unknown as EmbeddedArtwork,
      },
    };
    const emptyArtRegistry = makeFakeRegistry(folder, emptyArtTrack);
    const emptyArt = await send("GET", `/local/tracks/${plainTrackId}/art`, {
      registry: emptyArtRegistry,
    });
    expect(emptyArt.res?.status).toBe(404);
    expect(emptyArt.data).toEqual({ ok: false, error: "artwork not found" });

    // Missing folder / non-directory folder / symlink escape produce 404 or 403.
    const missingFolderRegistry = makeFakeRegistry({ ...folder, id: "other" }, baseTrack);
    const atMissingFolder = await send("GET", `/local/tracks/${trackId}/art`, {
      registry: missingFolderRegistry,
    });
    expect(atMissingFolder.res?.status).toBe(404);
    expect(atMissingFolder.data).toEqual({ ok: false, error: "folder not found" });

    const notDirRegistry = makeFakeRegistry({ ...folder, path: join(rootReal, "notes.txt") }, baseTrack);
    const atNotDir = await send("GET", `/local/tracks/${trackId}/art`, {
      registry: notDirRegistry,
    });
    expect(atNotDir.res?.status).toBe(404);
    expect(atNotDir.data).toEqual({ ok: false, error: "folder no longer exists" });

    const escapedTrack: ScannedAudioFile = {
      ...baseTrack,
      id: computeOpaqueId(join(tree.outside, "evil.mp3")),
      absPath: join(tree.outside, "evil.mp3"),
      relPath: "evil.mp3",
    };
    const escapedRegistry = makeFakeRegistry(folder, escapedTrack);
    const atEscape = await send("GET", `/local/tracks/${escapedTrack.id}/art`, {
      registry: escapedRegistry,
    });
    expect(atEscape.res?.status).toBe(403);
    expect(atEscape.data).toEqual({ ok: false, error: "track path escapes folder root" });

    void u32be;
  });
});
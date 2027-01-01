import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  MAX_LOCAL_ART_BYTES,
  createLocalLibraryRouter,
  parseByteRange,
  type LocalRouteHelpers,
} from "./routes_local";
import { evaluateRequestGate } from "./security";

const TOKEN = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

const tempDirs: string[] = [];
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of tempDirs) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  }
});

function synchsafe(value: number): Uint8Array {
  return new Uint8Array([
    (value >>> 21) & 0x7f,
    (value >>> 14) & 0x7f,
    (value >>> 7) & 0x7f,
    value & 0x7f,
  ]);
}

function u32be(value: number): Uint8Array {
  return new Uint8Array([
    (value >>> 24) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff,
  ]);
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((acc, p) => acc + p.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.byteLength;
  }
  return out;
}

function id3Frame(id: string, body: Uint8Array): Uint8Array {
  const idBytes = new TextEncoder().encode(id);
  return concatBytes(idBytes, synchsafe(body.byteLength), new Uint8Array([0, 0]), body);
}

function textFrame(id: string, text: string): Uint8Array {
  const payload = concatBytes(new Uint8Array([3]), new TextEncoder().encode(text));
  return id3Frame(id, payload);
}

function apicFrame(mime: string, imageBytes: Uint8Array): Uint8Array {
  const payload = concatBytes(
    new Uint8Array([0]), // latin1
    new TextEncoder().encode(mime),
    new Uint8Array([0]), // NUL
    new Uint8Array([3]), // front cover
    new Uint8Array([0]), // empty description NUL
    imageBytes,
  );
  return id3Frame("APIC", payload);
}

function buildMp3WithId3(opts: {
  title: string;
  artist: string;
  album?: string;
  artMime?: string;
  artBytes?: Uint8Array;
  audioTailSize?: number;
}): Uint8Array {
  const frames: Uint8Array[] = [textFrame("TIT2", opts.title), textFrame("TPE1", opts.artist)];
  if (opts.album) frames.push(textFrame("TALB", opts.album));
  if (opts.artMime && opts.artBytes) frames.push(apicFrame(opts.artMime, opts.artBytes));
  const body = concatBytes(...frames);
  const header = concatBytes(
    new TextEncoder().encode("ID3"),
    new Uint8Array([4, 0, 0]),
    synchsafe(body.byteLength),
  );
  const tail = new Uint8Array(opts.audioTailSize ?? 2048);
  for (let i = 0; i < tail.length; i++) tail[i] = i & 0xff;
  return concatBytes(header, body, tail);
}

function makeHelpers(): LocalRouteHelpers {
  return {
    json: (_req, status, body, extraHeaders = {}) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json; charset=utf-8", ...extraHeaders },
      }),
    readJson: async (req) => {
      if (!req.body) return { ok: true, data: {} };
      const text = await req.text();
      if (!text.trim()) return { ok: true, data: {} };
      try {
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          return { ok: false, error: "json body must be an object" };
        }
        return { ok: true, data: parsed as Record<string, unknown> };
      } catch {
        return { ok: false, error: "invalid json body" };
      }
    },
    corsHeaders: () => ({ Vary: "Origin", "Cache-Control": "no-store" }),
  };
}

function makeReq(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Request {
  return new Request(`http://127.0.0.1:18923${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      Host: "127.0.0.1:18923",
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

type LocalScanBody = {
  ok: true;
  scanned: number;
  tracks: Array<{
    id: string;
    folderId: string;
    title: string;
    artist: string;
    hasArtwork: boolean;
    artworkUrl?: string;
    streamUrl: string;
  }>;
};

type LocalTrackListBody = { ok: true; tracks: LocalScanBody["tracks"] };

describe("parseByteRange", () => {
  test("parses standard, open-ended, and suffix ranges", () => {
    expect(parseByteRange("bytes=0-1023", 4096)).toEqual({ start: 0, end: 1023 });
    expect(parseByteRange("bytes=100-", 500)).toEqual({ start: 100, end: 499 });
    expect(parseByteRange("bytes=-256", 1000)).toEqual({ start: 744, end: 999 });
    expect(parseByteRange("bytes=-5000", 1000)).toEqual({ start: 0, end: 999 });
    expect(parseByteRange("bytes=10-99999", 50)).toEqual({ start: 10, end: 49 });
  });

  test("rejects malformed, inverted, multi-range, and out-of-bounds headers", () => {
    expect(parseByteRange("bytes=-", 100)).toBeNull();
    expect(parseByteRange("bytes=100-200", 100)).toBeNull();
    expect(parseByteRange("bytes=50-10", 100)).toBeNull();
    expect(parseByteRange("bytes=0-10, 20-30", 100)).toBeNull();
    expect(parseByteRange("items=0-10", 100)).toBeNull();
    expect(parseByteRange("bytes=0-0", 0)).toBeNull();
    expect(parseByteRange("bytes=-0", 100)).toBeNull();
    expect(parseByteRange(`bytes=0-${"9".repeat(200)}`, 100)).toBeNull();
  });
});

describe("routes_local security & end-to-end", () => {
  test("bearer auth gate rejects unauthenticated /local/* requests", () => {
    for (const pathname of [
      "/local/folders",
      "/local/scan",
      "/local/tracks",
      "/local/art/abc123",
      "/local/stream/abc123",
    ]) {
      const decision = evaluateRequestGate(
        { method: "GET", pathname, origin: null, authorization: null, host: "127.0.0.1:18923" },
        TOKEN,
      );
      expect(decision.ok).toBe(false);
      if (!decision.ok) {
        expect(decision.status).toBe(401);
        expect(decision.wwwAuthenticate).toBe("Bearer");
      }
    }
  });

  test("registers folder, scans tracks, lists folders/tracks, serves art & 206 Range stream", async () => {
    const musicRoot = makeTempDir("preet-local-music-");
    const subDir = join(musicRoot, "Album");
    mkdirSync(subDir, { recursive: true });

    const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
    const mp3WithArt = buildMp3WithId3({
      title: "Midnight Raga",
      artist: "Preet Artist",
      album: "Test Sessions",
      artMime: "image/jpeg",
      artBytes: jpegBytes,
      audioTailSize: 4096,
    });
    const mp3Path = join(subDir, "01 - Midnight Raga.mp3");
    writeFileSync(mp3Path, mp3WithArt);

    const mp3NoArtPath = join(musicRoot, "Plain Artist - Plain Song.mp3");
    writeFileSync(mp3NoArtPath, buildMp3WithId3({ title: "Plain Song", artist: "Plain Artist", audioTailSize: 512 }));

    const router = createLocalLibraryRouter({ allowedRoots: [musicRoot] });
    const helpers = makeHelpers();

    // Initially empty
    const emptyFoldersRes = await router.handleLocalRoute(makeReq("GET", "/local/folders"), "/local/folders", helpers);
    expect(emptyFoldersRes?.status).toBe(200);
    expect(await emptyFoldersRes?.json()).toEqual({ ok: true, folders: [] });

    // Add folder
    const addRes = await router.handleLocalRoute(
      makeReq("POST", "/local/folders", { path: musicRoot }),
      "/local/folders",
      helpers,
    );
    expect(addRes?.status).toBe(201);
    const addedBody = (await addRes?.json()) as { ok: true; folder: { id: string; trackCount: number } };
    expect(addedBody.ok).toBe(true);
    const folderId = addedBody.folder.id;

    // Duplicate add returns 200 idempotently
    const dupRes = await router.handleLocalRoute(
      makeReq("POST", "/local/folders", { path: musicRoot }),
      "/local/folders",
      helpers,
    );
    expect(dupRes?.status).toBe(200);

    // Scan folder
    const scanRes = await router.handleLocalRoute(
      makeReq("POST", "/local/scan", { folderId }),
      "/local/scan",
      helpers,
    );
    expect(scanRes?.status).toBe(200);
    const scanBody = (await scanRes?.json()) as {
      ok: true;
      scanned: number;
      tracks: Array<{
        id: string;
        title: string;
        artist: string;
        hasArtwork: boolean;
        artworkUrl?: string;
        streamUrl: string;
        mimeType: string;
        sizeBytes: number;
      }>;
    };
    expect(scanBody.ok).toBe(true);
    expect(scanBody.scanned).toBe(2);
    expect(scanBody.tracks.length).toBe(2);

    // Never leak filesystem paths
    expect(JSON.stringify(scanBody)).not.toContain(musicRoot);

    const artTrack = scanBody.tracks.find((t) => t.title === "Midnight Raga")!;
    const plainTrack = scanBody.tracks.find((t) => t.title === "Plain Song")!;
    expect(artTrack.hasArtwork).toBe(true);
    expect(artTrack.artworkUrl).toBe(`/local/art/${artTrack.id}`);
    expect(artTrack.streamUrl).toBe(`/local/stream/${artTrack.id}`);
    expect(plainTrack.hasArtwork).toBe(false);

    // GET /local/tracks
    const tracksRes = await router.handleLocalRoute(makeReq("GET", "/local/tracks"), "/local/tracks", helpers);
    expect(tracksRes?.status).toBe(200);
    const tracksBody = (await tracksRes?.json()) as { ok: true; tracks: typeof scanBody.tracks };
    expect(tracksBody.tracks.length).toBe(2);

    // GET /local/art/:trackId -> jpeg
    const artRes = await router.handleLocalRoute(
      makeReq("GET", `/local/art/${artTrack.id}`),
      `/local/art/${artTrack.id}`,
      helpers,
    );
    expect(artRes?.status).toBe(200);
    expect(artRes?.headers.get("content-type")).toBe("image/jpeg");
    expect(artRes?.headers.get("x-content-type-options")).toBe("nosniff");
    const artPayload = new Uint8Array(await artRes!.arrayBuffer());
    expect(artPayload).toEqual(jpegBytes);

    // Missing artwork -> 404
    const noArtRes = await router.handleLocalRoute(
      makeReq("GET", `/local/art/${plainTrack.id}`),
      `/local/art/${plainTrack.id}`,
      helpers,
    );
    expect(noArtRes?.status).toBe(404);

    // GET /local/stream/:trackId full response -> 200
    const fullStreamRes = await router.handleLocalRoute(
      makeReq("GET", `/local/stream/${artTrack.id}`),
      `/local/stream/${artTrack.id}`,
      helpers,
    );
    expect(fullStreamRes?.status).toBe(200);
    expect(fullStreamRes?.headers.get("accept-ranges")).toBe("bytes");
    expect(fullStreamRes?.headers.get("content-type")).toBe("audio/mpeg");
    expect(fullStreamRes?.headers.get("x-preet-source")).toBe("local");
    const fullBytes = new Uint8Array(await fullStreamRes!.arrayBuffer());
    expect(fullBytes.byteLength).toBe(mp3WithArt.byteLength);

    // GET /local/stream/:trackId with Range -> 206 Partial Content
    const rangeRes = await router.handleLocalRoute(
      makeReq("GET", `/local/stream/${artTrack.id}`, undefined, { Range: "bytes=0-1023" }),
      `/local/stream/${artTrack.id}`,
      helpers,
    );
    expect(rangeRes?.status).toBe(206);
    expect(rangeRes?.headers.get("content-range")).toBe(`bytes 0-1023/${mp3WithArt.byteLength}`);
    expect(rangeRes?.headers.get("content-length")).toBe("1024");
    const partialBytes = new Uint8Array(await rangeRes!.arrayBuffer());
    expect(partialBytes.byteLength).toBe(1024);
    expect(partialBytes).toEqual(mp3WithArt.subarray(0, 1024));

    // HEAD /local/stream/:trackId -> 206 empty body
    const headRangeRes = await router.handleLocalRoute(
      makeReq("HEAD", `/local/stream/${artTrack.id}`, undefined, { Range: "bytes=100-199" }),
      `/local/stream/${artTrack.id}`,
      helpers,
    );
    expect(headRangeRes?.status).toBe(206);
    expect(headRangeRes?.headers.get("content-length")).toBe("100");
    expect(await headRangeRes?.text()).toBe("");

    // Unsatisfiable range -> 416
    const badRangeRes = await router.handleLocalRoute(
      makeReq("GET", `/local/stream/${artTrack.id}`, undefined, { Range: "bytes=9999999-10000000" }),
      `/local/stream/${artTrack.id}`,
      helpers,
    );
    expect(badRangeRes?.status).toBe(416);
    expect(badRangeRes?.headers.get("content-range")).toBe(`bytes */${mp3WithArt.byteLength}`);
  });

  test("rejects traversal, outside allowedRoots, symlink escapes, and oversized artwork", async () => {
    const allowedRoot = makeTempDir("preet-allowed-");
    const outsideRoot = makeTempDir("preet-outside-");
    const secretFile = join(outsideRoot, "secret.mp3");
    writeFileSync(secretFile, buildMp3WithId3({ title: "Secret", artist: "Outside", audioTailSize: 128 }));

    const router = createLocalLibraryRouter({ allowedRoots: [allowedRoot] });
    const helpers = makeHelpers();

    // Traversal in POST /local/folders -> 400
    const traversalFolder = await router.handleLocalRoute(
      makeReq("POST", "/local/folders", { path: `${allowedRoot}/../outside` }),
      "/local/folders",
      helpers,
    );
    expect(traversalFolder?.status).toBe(400);

    // Outside allowedRoots -> 403
    const outsideFolder = await router.handleLocalRoute(
      makeReq("POST", "/local/folders", { path: outsideRoot }),
      "/local/folders",
      helpers,
    );
    expect(outsideFolder?.status).toBe(403);

    // Traversal in trackId -> 400
    for (const badPath of [
      "/local/art/..%2F..%2Fetc%2Fpasswd",
      "/local/stream/..%2Fsecret",
      "/local/art/bad!id",
      "/local/stream/a/b",
    ]) {
      const res = await router.handleLocalRoute(makeReq("GET", badPath), badPath, helpers);
      expect(res?.status).toBe(400);
    }

    // Symlink inside allowedRoot escaping to outsideRoot is skipped during scan
    const linkPath = join(allowedRoot, "escape.mp3");
    symlinkSync(secretFile, linkPath);
    const addRes = await router.handleLocalRoute(
      makeReq("POST", "/local/folders", { path: allowedRoot }),
      "/local/folders",
      helpers,
    );
    expect(addRes?.status).toBe(201);
    const scanRes = await router.handleLocalRoute(makeReq("POST", "/local/scan", {}), "/local/scan", helpers);
    const scanBody = (await scanRes?.json()) as { ok: true; scanned: number };
    expect(scanBody.scanned).toBe(0);

    // Oversized embedded artwork (>4 MiB) is never served
    const bigArtBytes = new Uint8Array(MAX_LOCAL_ART_BYTES + 1024);
    const hugeFlac = concatBytes(
      new TextEncoder().encode("fLaC"),
      new Uint8Array([0x86]), // last + PICTURE block type 6
      u32be(0).subarray(1), // placeholder
      bigArtBytes,
    );
    const hugeTrackPath = join(allowedRoot, "huge.flac");
    writeFileSync(hugeTrackPath, hugeFlac);
    const scanHuge = await router.handleLocalRoute(makeReq("POST", "/local/scan", {}), "/local/scan", helpers);
    const hugeBody = (await scanHuge?.json()) as { ok: true; tracks: Array<{ id: string }> };
    if (hugeBody.tracks.length > 0) {
      const artRes = await router.handleLocalRoute(
        makeReq("GET", `/local/art/${hugeBody.tracks[0]!.id}`),
        `/local/art/${hugeBody.tracks[0]!.id}`,
        helpers,
      );
      expect(artRes === null || artRes.status === 404 || artRes.status === 413).toBe(true);
    }

    // Post-scan symlink replacement escape is blocked with 403
    const validPath = join(allowedRoot, "valid.mp3");
    writeFileSync(validPath, buildMp3WithId3({ title: "Valid", artist: "Local", audioTailSize: 256 }));
    const scanValid = await router.handleLocalRoute(makeReq("POST", "/local/scan", {}), "/local/scan", helpers);
    const validBody = (await scanValid?.json()) as { ok: true; tracks: Array<{ id: string; title: string }> };
    const validTrack = validBody.tracks.find((t) => t.title === "Valid")!;
    rmSync(validPath);
    symlinkSync(secretFile, validPath);
    const escapedStream = await router.handleLocalRoute(
      makeReq("GET", `/local/stream/${validTrack.id}`),
      `/local/stream/${validTrack.id}`,
      helpers,
    );
    expect(escapedStream?.status).toBe(403);

    // Post-scan folder-root symlink replacement escaping allowedRoots is blocked with 403
    const swapParent = makeTempDir("preet-swap-parent-");
    const swapAllowed = join(swapParent, "allowed");
    const swapFolder = join(swapAllowed, "sub");
    const swapOutside = join(swapParent, "outside");
    mkdirSync(swapFolder, { recursive: true });
    mkdirSync(swapOutside, { recursive: true });
    const swapTrack = join(swapFolder, "track.mp3");
    const outsideTrack = join(swapOutside, "track.mp3");
    const swapBytes = buildMp3WithId3({ title: "Swap", artist: "Local", audioTailSize: 128 });
    writeFileSync(swapTrack, swapBytes);
    writeFileSync(outsideTrack, swapBytes);
    const swapRouter = createLocalLibraryRouter({ allowedRoots: [swapAllowed] });
    const swapAdd = await swapRouter.handleLocalRoute(
      makeReq("POST", "/local/folders", { path: swapFolder }),
      "/local/folders",
      helpers,
    );
    expect(swapAdd?.status).toBe(201);
    const swapScan = await swapRouter.handleLocalRoute(makeReq("POST", "/local/scan", {}), "/local/scan", helpers);
    const swapBody = (await swapScan?.json()) as { ok: true; tracks: Array<{ id: string }> };
    expect(swapBody.tracks.length).toBe(1);
    rmSync(swapFolder, { recursive: true, force: true });
    symlinkSync(swapOutside, swapFolder);
    const swapStream = await swapRouter.handleLocalRoute(
      makeReq("GET", `/local/stream/${swapBody.tracks[0]!.id}`),
      `/local/stream/${swapBody.tracks[0]!.id}`,
      helpers,
    );
    expect(swapStream?.status).toBe(403);
  });

  test("streams 206 ranges for open-ended, suffix, clamped, and single-byte requests", async () => {
    const root = makeTempDir("preet-ranges-");
    const mp3 = buildMp3WithId3({ title: "Range Song", artist: "Range Artist", audioTailSize: 3000 });
    writeFileSync(join(root, "range.mp3"), mp3);
    const total = mp3.byteLength;

    const router = createLocalLibraryRouter({ allowedRoots: [root] });
    const helpers = makeHelpers();
    const addRes = await router.handleLocalRoute(
      makeReq("POST", "/local/folders", { path: root }),
      "/local/folders",
      helpers,
    );
    expect(addRes?.status).toBe(201);
    const scanRes = await router.handleLocalRoute(makeReq("POST", "/local/scan", {}), "/local/scan", helpers);
    const scanBody = (await scanRes?.json()) as LocalScanBody;
    const streamPath = `/local/stream/${scanBody.tracks[0]!.id}`;

    // Open-ended range -> tail bytes
    const openEnded = await router.handleLocalRoute(
      makeReq("GET", streamPath, undefined, { Range: `bytes=${total - 100}-` }),
      streamPath,
      helpers,
    );
    expect(openEnded?.status).toBe(206);
    expect(openEnded?.headers.get("content-range")).toBe(`bytes ${total - 100}-${total - 1}/${total}`);
    expect(openEnded?.headers.get("content-length")).toBe("100");
    expect(new Uint8Array(await openEnded!.arrayBuffer())).toEqual(mp3.subarray(total - 100));

    // Suffix range -> last 128 bytes
    const suffix = await router.handleLocalRoute(
      makeReq("GET", streamPath, undefined, { Range: "bytes=-128" }),
      streamPath,
      helpers,
    );
    expect(suffix?.status).toBe(206);
    expect(suffix?.headers.get("content-range")).toBe(`bytes ${total - 128}-${total - 1}/${total}`);
    expect(suffix?.headers.get("content-length")).toBe("128");
    expect(suffix?.headers.get("accept-ranges")).toBe("bytes");
    expect(suffix?.headers.get("x-preet-source")).toBe("local");
    expect(new Uint8Array(await suffix!.arrayBuffer())).toEqual(mp3.subarray(total - 128));

    // End clamped to file size
    const clamped = await router.handleLocalRoute(
      makeReq("GET", streamPath, undefined, { Range: `bytes=10-${total + 5000}` }),
      streamPath,
      helpers,
    );
    expect(clamped?.status).toBe(206);
    expect(clamped?.headers.get("content-range")).toBe(`bytes 10-${total - 1}/${total}`);
    expect(clamped?.headers.get("content-length")).toBe(String(total - 10));
    expect(new Uint8Array(await clamped!.arrayBuffer())).toEqual(mp3.subarray(10));

    // Single-byte ranges at both edges
    const lastByte = await router.handleLocalRoute(
      makeReq("GET", streamPath, undefined, { Range: `bytes=${total - 1}-${total - 1}` }),
      streamPath,
      helpers,
    );
    expect(lastByte?.status).toBe(206);
    expect(lastByte?.headers.get("content-range")).toBe(`bytes ${total - 1}-${total - 1}/${total}`);
    expect(lastByte?.headers.get("content-length")).toBe("1");
    expect(new Uint8Array(await lastByte!.arrayBuffer())).toEqual(mp3.subarray(total - 1));

    const firstByte = await router.handleLocalRoute(
      makeReq("GET", streamPath, undefined, { Range: "bytes=0-0" }),
      streamPath,
      helpers,
    );
    expect(firstByte?.status).toBe(206);
    expect(firstByte?.headers.get("content-range")).toBe(`bytes 0-0/${total}`);
    expect(firstByte?.headers.get("content-length")).toBe("1");
    expect(new Uint8Array(await firstByte!.arrayBuffer())).toEqual(mp3.subarray(0, 1));

    // Blank Range header is ignored and serves the full 200 body
    const blankRange = await router.handleLocalRoute(
      makeReq("GET", streamPath, undefined, { Range: "   " }),
      streamPath,
      helpers,
    );
    expect(blankRange?.status).toBe(200);
    expect(blankRange?.headers.get("content-range")).toBeNull();
    expect(blankRange?.headers.get("content-length")).toBe(String(total));
    expect(new Uint8Array(await blankRange!.arrayBuffer())).toEqual(mp3);

    // HEAD without Range -> 200 metadata only
    const headFull = await router.handleLocalRoute(makeReq("HEAD", streamPath), streamPath, helpers);
    expect(headFull?.status).toBe(200);
    expect(headFull?.headers.get("content-range")).toBeNull();
    expect(headFull?.headers.get("content-length")).toBe(String(total));
    expect(headFull?.headers.get("accept-ranges")).toBe("bytes");
    expect(await headFull?.text()).toBe("");

    // HEAD with Range -> 206 metadata only
    const headRange = await router.handleLocalRoute(
      makeReq("HEAD", streamPath, undefined, { Range: "bytes=50-149" }),
      streamPath,
      helpers,
    );
    expect(headRange?.status).toBe(206);
    expect(headRange?.headers.get("content-range")).toBe(`bytes 50-149/${total}`);
    expect(headRange?.headers.get("content-length")).toBe("100");
    expect(await headRange?.text()).toBe("");

    // Malformed, multi-range, inverted, and out-of-bounds ranges -> 416
    for (const range of [
      "bytes=0-10, 20-30",
      "items=0-10",
      "bytes=50-10",
      `bytes=${total}-`,
      "bytes=-0",
      "bytes=-",
    ]) {
      const res = await router.handleLocalRoute(
        makeReq("GET", streamPath, undefined, { Range: range }),
        streamPath,
        helpers,
      );
      expect(res?.status).toBe(416);
      expect(res?.headers.get("content-range")).toBe(`bytes */${total}`);
      expect(res?.headers.get("content-length")).toBe("0");
      expect(res?.headers.get("accept-ranges")).toBe("bytes");
      expect(await res?.text()).toBe("");
    }
  });

  test("returns 404 for missing, unknown, deleted, and art-less tracks", async () => {
    const root = makeTempDir("preet-art-404-");
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
    writeFileSync(join(root, "plain.mp3"), buildMp3WithId3({ title: "Plain", artist: "P", audioTailSize: 64 }));
    writeFileSync(
      join(root, "art.mp3"),
      buildMp3WithId3({ title: "Art", artist: "A", artMime: "image/jpeg", artBytes: jpeg, audioTailSize: 64 }),
    );
    writeFileSync(join(root, "corrupt.mp3"), new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]));
    const deletedPath = join(root, "deleted.mp3");
    writeFileSync(
      deletedPath,
      buildMp3WithId3({ title: "Deleted", artist: "D", artMime: "image/jpeg", artBytes: jpeg, audioTailSize: 64 }),
    );

    const router = createLocalLibraryRouter({ allowedRoots: [root] });
    const helpers = makeHelpers();
    const addRes = await router.handleLocalRoute(
      makeReq("POST", "/local/folders", { path: root }),
      "/local/folders",
      helpers,
    );
    expect(addRes?.status).toBe(201);
    const scanRes = await router.handleLocalRoute(makeReq("POST", "/local/scan", {}), "/local/scan", helpers);
    const scanBody = (await scanRes?.json()) as LocalScanBody;
    expect(scanBody.tracks.length).toBe(4);

    const byTitle = (title: string) => scanBody.tracks.find((t) => t.title === title)!;
    const plain = byTitle("Plain");
    const art = byTitle("Art");
    const deleted = byTitle("Deleted");
    const corrupt = scanBody.tracks.find((t) => t.title.toLowerCase() === "corrupt")!;
    expect(plain.hasArtwork).toBe(false);
    expect(art.hasArtwork).toBe(true);
    expect(deleted.hasArtwork).toBe(true);
    expect(corrupt.hasArtwork).toBe(false);

    const expectMissing = async (path: string, method = "GET") => {
      const res = await router.handleLocalRoute(makeReq(method, path), path, helpers);
      expect(res?.status).toBe(404);
      expect(res?.headers.get("content-type")).toContain("application/json");
      const body = (await res!.json()) as { ok: false; error: string };
      expect(body.ok).toBe(false);
      expect(JSON.stringify(body)).not.toContain(root);
      return res;
    };

    // Track exists but has no embedded artwork
    await expectMissing(`/local/art/${plain.id}`);
    await expectMissing(`/local/art/${plain.id}`, "HEAD");
    await expectMissing(`/local/art/${corrupt.id}`);

    // Unknown opaque track id
    await expectMissing("/local/art/deadbeefdeadbeefdeadbeef");
    await expectMissing("/local/art/deadbeefdeadbeefdeadbeef", "HEAD");
    await expectMissing("/local/stream/deadbeefdeadbeefdeadbeef");

    // File removed after scan
    rmSync(deletedPath);
    await expectMissing(`/local/art/${deleted.id}`);
    await expectMissing(`/local/art/${deleted.id}`, "HEAD");

    // Existing artwork still serves GET/HEAD correctly
    const artHead = await router.handleLocalRoute(makeReq("HEAD", `/local/art/${art.id}`), `/local/art/${art.id}`, helpers);
    expect(artHead?.status).toBe(200);
    expect(artHead?.headers.get("content-type")).toBe("image/jpeg");
    expect(artHead?.headers.get("content-length")).toBe(String(jpeg.byteLength));
    expect(artHead?.headers.get("x-content-type-options")).toBe("nosniff");
    expect(artHead?.headers.get("cache-control")).toBe("no-store");
    expect(await artHead?.text()).toBe("");

    const artGet = await router.handleLocalRoute(makeReq("GET", `/local/art/${art.id}`), `/local/art/${art.id}`, helpers);
    expect(artGet?.status).toBe(200);
    expect(new Uint8Array(await artGet!.arrayBuffer())).toEqual(jpeg);

    // Empty id segments -> 400
    for (const emptyPath of ["/local/art/", "/local/stream/"]) {
      const res = await router.handleLocalRoute(makeReq("GET", emptyPath), emptyPath, helpers);
      expect(res?.status).toBe(400);
    }

    // Art and stream reject mutating methods with 405
    for (const mutatingPath of ["/local/art/abc", "/local/stream/abc"]) {
      const res = await router.handleLocalRoute(makeReq("POST", mutatingPath, {}), mutatingPath, helpers);
      expect(res?.status).toBe(405);
      expect(res?.headers.get("allow")).toBe("GET, HEAD");
    }
  });

  test("rescan refreshes tracks per folder, drops deleted files, and validates scan inputs", async () => {
    const rootA = makeTempDir("preet-rescan-a-");
    const rootB = makeTempDir("preet-rescan-b-");
    const aPath = join(rootA, "a.mp3");
    const bPath = join(rootA, "b.mp3");
    writeFileSync(aPath, buildMp3WithId3({ title: "Alpha", artist: "Artist A", audioTailSize: 128 }));
    writeFileSync(bPath, buildMp3WithId3({ title: "Beta", artist: "Artist B", audioTailSize: 128 }));
    writeFileSync(join(rootB, "c.mp3"), buildMp3WithId3({ title: "Gamma", artist: "Artist C", audioTailSize: 64 }));

    const router = createLocalLibraryRouter({ allowedRoots: [rootA, rootB] });
    const helpers = makeHelpers();
    const postScan = (body?: unknown) =>
      router.handleLocalRoute(makeReq("POST", "/local/scan", body), "/local/scan", helpers);
    const parseScan = async (res: Response | null): Promise<LocalScanBody> => (await res!.json()) as LocalScanBody;

    const addA = await router.handleLocalRoute(makeReq("POST", "/local/folders", { path: rootA }), "/local/folders", helpers);
    expect(addA?.status).toBe(201);
    const folderA = ((await addA!.json()) as { folder: { id: string } }).folder.id;
    const addB = await router.handleLocalRoute(makeReq("POST", "/local/folders", { path: rootB }), "/local/folders", helpers);
    expect(addB?.status).toBe(201);
    const folderB = ((await addB!.json()) as { folder: { id: string } }).folder.id;

    const folderCounts = async (): Promise<Record<string, number>> => {
      const res = await router.handleLocalRoute(makeReq("GET", "/local/folders"), "/local/folders", helpers);
      const body = (await res!.json()) as { ok: true; folders: Array<{ id: string; trackCount: number }> };
      return Object.fromEntries(body.folders.map((f) => [f.id, f.trackCount]));
    };

    // Targeted scan only scans the requested folder
    const scanA = await postScan({ folderId: folderA });
    expect(scanA?.status).toBe(200);
    const scanABody = await parseScan(scanA);
    expect(scanABody.scanned).toBe(2);
    expect(scanABody.tracks.every((t) => t.folderId === folderA)).toBe(true);
    expect(scanABody.tracks.map((t) => t.title).sort()).toEqual(["Alpha", "Beta"]);
    expect(await folderCounts()).toEqual({ [folderA]: 2, [folderB]: 0 });

    const afterA = await router.handleLocalRoute(makeReq("GET", "/local/tracks"), "/local/tracks", helpers);
    expect(((await afterA!.json()) as LocalTrackListBody).tracks.length).toBe(2);

    const scanB = await postScan({ folderId: folderB });
    expect(scanB?.status).toBe(200);
    const scanBBody = await parseScan(scanB);
    expect(scanBBody.scanned).toBe(1);
    expect(scanBBody.tracks[0]!.title).toBe("Gamma");
    expect(await folderCounts()).toEqual({ [folderA]: 2, [folderB]: 1 });

    // GET /local/tracks?folderId= filters to one folder
    const filtered = await router.handleLocalRoute(
      makeReq("GET", `/local/tracks?folderId=${folderA}`),
      "/local/tracks",
      helpers,
    );
    expect(filtered?.status).toBe(200);
    const filteredBody = (await filtered!.json()) as LocalTrackListBody;
    expect(filteredBody.tracks.map((t) => t.title).sort()).toEqual(["Alpha", "Beta"]);

    // Rescan-all (empty body) is idempotent and preserves track ids
    const scanAll = await postScan();
    expect(scanAll?.status).toBe(200);
    const scanAllBody = await parseScan(scanAll);
    expect(scanAllBody.scanned).toBe(3);
    const alpha = scanABody.tracks.find((t) => t.title === "Alpha")!;
    const beta = scanABody.tracks.find((t) => t.title === "Beta")!;
    expect(scanAllBody.tracks.find((t) => t.title === "Alpha")!.id).toBe(alpha.id);
    expect(scanAllBody.tracks.find((t) => t.title === "Beta")!.id).toBe(beta.id);

    // New file and changed metadata are picked up with stable ids for the modified path
    writeFileSync(join(rootA, "d.mp3"), buildMp3WithId3({ title: "Delta", artist: "Artist D", audioTailSize: 64 }));
    writeFileSync(aPath, buildMp3WithId3({ title: "Alpha Renamed", artist: "Artist A", audioTailSize: 512 }));
    const rescanA = await postScan({ folderId: folderA });
    expect(rescanA?.status).toBe(200);
    const rescanABody = await parseScan(rescanA);
    expect(rescanABody.scanned).toBe(3);
    expect(rescanABody.tracks.map((t) => t.title).sort()).toEqual(["Alpha Renamed", "Beta", "Delta"]);
    expect(rescanABody.tracks.find((t) => t.title === "Alpha Renamed")!.id).toBe(alpha.id);
    expect(rescanABody.tracks.find((t) => t.title === "Beta")!.id).toBe(beta.id);
    expect(await folderCounts()).toEqual({ [folderA]: 3, [folderB]: 1 });

    // Deleted file is dropped on rescan and its routes return 404
    rmSync(bPath);
    const afterDelete = await postScan({ folderId: folderA });
    expect(afterDelete?.status).toBe(200);
    const afterDeleteBody = await parseScan(afterDelete);
    expect(afterDeleteBody.scanned).toBe(2);
    expect(afterDeleteBody.tracks.some((t) => t.id === beta.id)).toBe(false);
    expect(await folderCounts()).toEqual({ [folderA]: 2, [folderB]: 1 });

    const listAfterDelete = await router.handleLocalRoute(makeReq("GET", "/local/tracks"), "/local/tracks", helpers);
    const listAfterDeleteBody = (await listAfterDelete!.json()) as LocalTrackListBody;
    expect(listAfterDeleteBody.tracks.length).toBe(3);
    expect(listAfterDeleteBody.tracks.some((t) => t.id === beta.id)).toBe(false);

    const staleStream = await router.handleLocalRoute(
      makeReq("GET", `/local/stream/${beta.id}`),
      `/local/stream/${beta.id}`,
      helpers,
    );
    expect(staleStream?.status).toBe(404);
    const staleArt = await router.handleLocalRoute(
      makeReq("GET", `/local/art/${beta.id}`),
      `/local/art/${beta.id}`,
      helpers,
    );
    expect(staleArt?.status).toBe(404);

    // Invalid scan bodies / ids
    const badFolderId = await postScan({ folderId: "bad!id" });
    expect(badFolderId?.status).toBe(400);
    const unknownFolderId = await postScan({ folderId: "deadbeefdeadbeefdeadbeef" });
    expect(unknownFolderId?.status).toBe(404);
    const nonObjectBody = await postScan("not an object");
    expect(nonObjectBody?.status).toBe(400);

    // Empty folderId scans all folders again
    const emptyFolderIdScan = await postScan({ folderId: "" });
    expect(emptyFolderIdScan?.status).toBe(200);
    expect((await parseScan(emptyFolderIdScan)).scanned).toBe(3);

    // Invalid / unknown folderId query filter
    const badFilter = await router.handleLocalRoute(
      makeReq("GET", "/local/tracks?folderId=bad!id"),
      "/local/tracks",
      helpers,
    );
    expect(badFilter?.status).toBe(400);
    const unknownFilter = await router.handleLocalRoute(
      makeReq("GET", "/local/tracks?folderId=deadbeefdeadbeefdeadbeef"),
      "/local/tracks",
      helpers,
    );
    expect(unknownFilter?.status).toBe(200);
    expect(((await unknownFilter!.json()) as LocalTrackListBody).tracks).toEqual([]);
  });

  test("rejects unsupported HTTP methods with 405", async () => {
    const router = createLocalLibraryRouter();
    const helpers = makeHelpers();

    const delFolders = await router.handleLocalRoute(makeReq("DELETE", "/local/folders"), "/local/folders", helpers);
    expect(delFolders?.status).toBe(405);

    const getScan = await router.handleLocalRoute(makeReq("GET", "/local/scan"), "/local/scan", helpers);
    expect(getScan?.status).toBe(405);

    const postTracks = await router.handleLocalRoute(makeReq("POST", "/local/tracks", {}), "/local/tracks", helpers);
    expect(postTracks?.status).toBe(405);

    const unknown = await router.handleLocalRoute(makeReq("GET", "/other/path"), "/other/path", helpers);
    expect(unknown).toBeNull();
  });
});

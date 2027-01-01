import { describe, expect, it } from "bun:test";
import {
  createLocalLibraryClient,
  localTrackToTrack,
  mapLocalAudioTrack,
  mapLocalFolderRecord,
  type LocalAudioTrack,
} from "./local_library_client";

const BASE_URL = "http://127.0.0.1:18923";

interface RecordedCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

type Handler = (call: RecordedCall) => Response | Promise<Response>;

function makeFetch(handler: Handler) {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: unknown, init?: RequestInit) => {
    const headers: Record<string, string> = {};
    const rawHeaders = (init?.headers ?? {}) as Record<string, string>;
    for (const key of Object.keys(rawHeaders)) headers[key] = String(rawHeaders[key]);
    let body: unknown = undefined;
    if (typeof init?.body === "string") {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    const call: RecordedCall = {
      url: String(input),
      method: init?.method ?? "GET",
      headers,
      body,
    };
    calls.push(call);
    return handler(call);
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function plainText(body: string, status = 200): Response {
  return new Response(body, { status, headers: { "Content-Type": "text/plain" } });
}

async function captureError(run: () => Promise<unknown>): Promise<Error> {
  try {
    await run();
  } catch (err) {
    return err as Error;
  }
  throw new Error("expected rejection");
}

const VALID_FOLDER_WIRE = {
  id: "folder-1",
  path: "/Users/me/Music",
  label: "Music",
  addedAtMs: 1700000000000,
  lastScannedAtMs: 1700000001000,
  trackCount: 12,
};

const VALID_TRACK_WIRE = {
  id: "track-1",
  folderId: "folder-1",
  source: "local",
  title: "Tum Hi Ho",
  artist: "Arijit Singh",
  album: "Aashiqui 2",
  durationSec: 261.5,
  ext: "mp3",
  sizeBytes: 5242880,
  mtimeMs: 1699999999000,
  mimeType: "audio/mpeg",
  hasArtwork: true,
  artworkUrl: "/local/tracks/track-1/art",
  streamUrl: "/local/tracks/track-1/stream",
};

describe("local_library_client listFolders", () => {
  it("maps valid folders, skips malformed entries, and sends bearer auth", async () => {
    const { fetchImpl, calls } = makeFetch(() =>
      json({
        ok: true,
        folders: [
          VALID_FOLDER_WIRE,
          { id: "folder-2", path: "/Users/me/Audio" },
          { path: "/missing-id" },
          { id: "missing-path" },
          { id: "", path: "/blank-id" },
          null,
          "garbage",
          42,
          ["nested"],
          { id: "folder-3", path: "/tmp/x", trackCount: "abc", addedAtMs: -5, lastScannedAtMs: "nan" },
        ],
      }),
    );
    const client = createLocalLibraryClient({ baseUrl: BASE_URL, token: "secret-token", fetchImpl });

    const folders = await client.listFolders();

    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({
      url: "http://127.0.0.1:18923/local/folders",
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: "Bearer secret-token",
      },
      body: undefined,
    });
    expect(folders).toEqual([
      {
        id: "folder-1",
        path: "/Users/me/Music",
        label: "Music",
        addedAtMs: 1700000000000,
        lastScannedAtMs: 1700000001000,
        trackCount: 12,
      },
      {
        id: "folder-2",
        path: "/Users/me/Audio",
        label: "/Users/me/Audio",
        addedAtMs: 0,
        trackCount: 0,
      },
      {
        id: "folder-3",
        path: "/tmp/x",
        label: "/tmp/x",
        addedAtMs: 0,
        trackCount: 0,
      },
    ]);
  });

  it("returns an empty list for non-array, malformed, or ok:false payloads", async () => {
    const responses: Response[] = [
      json({ ok: true, folders: "nope" }),
      json({ ok: true }),
      json({ ok: false, error: "store unavailable" }),
      plainText("not json at all"),
      new Response("", { status: 200 }),
    ];
    const { fetchImpl } = makeFetch(() => responses.shift() ?? json({ ok: true, folders: [] }));
    const client = createLocalLibraryClient({ baseUrl: BASE_URL, token: "t", fetchImpl });

    for (let i = 0; i < 5; i++) {
      expect(await client.listFolders()).toEqual([]);
    }
  });

  it("accepts a bare array payload and empty/missing items safely", async () => {
    const { fetchImpl } = makeFetch(() => json([{ id: "f1", path: "/music" }, { id: "broken" }, null]));
    const client = createLocalLibraryClient({ baseUrl: BASE_URL, fetchImpl });
    expect(await client.listFolders()).toEqual([
      { id: "f1", path: "/music", label: "/music", addedAtMs: 0, trackCount: 0 },
    ]);
  });

  it("normalizes trailing slashes in baseUrl and omits Authorization for blank token", async () => {
    const { fetchImpl, calls } = makeFetch(() => json({ ok: true, folders: [] }));
    const client = createLocalLibraryClient({
      baseUrl: "http://127.0.0.1:18923///",
      token: "   ",
      fetchImpl,
    });
    await client.listFolders();
    expect(calls[0]?.url).toBe("http://127.0.0.1:18923/local/folders");
    expect(calls[0]?.headers.Authorization).toBeUndefined();
  });
});

describe("local_library_client addFolder / removeFolder / scanFolders", () => {
  it("addFolder POSTs a trimmed JSON body with bearer auth and maps folder + scan", async () => {
    const { fetchImpl, calls } = makeFetch(() =>
      json({
        ok: true,
        folder: VALID_FOLDER_WIRE,
        scan: { scanned: 5, added: 4, updated: 1, removed: 0 },
      }),
    );
    const client = createLocalLibraryClient({ baseUrl: BASE_URL, token: "tok", fetchImpl });

    const result = await client.addFolder("  /Users/me/Music  ");

    expect(calls[0]).toEqual({
      url: "http://127.0.0.1:18923/local/folders",
      method: "POST",
      headers: {
        Accept: "application/json",
        Authorization: "Bearer tok",
        "Content-Type": "application/json",
      },
      body: { path: "/Users/me/Music" },
    });
    expect(result.folder).toEqual({
      id: "folder-1",
      path: "/Users/me/Music",
      label: "Music",
      addedAtMs: 1700000000000,
      lastScannedAtMs: 1700000001000,
      trackCount: 12,
    });
    expect(result.scan).toEqual({ scanned: 5, added: 4, updated: 1, removed: 0 });
  });

  it("addFolder omits scan when the bridge returns no scan summary and rejects malformed folder payloads", async () => {
    const responses: Response[] = [
      json({ ok: true, folder: { id: "f1", path: "/tmp/music" } }),
      json({ ok: true, folder: { path: "/no-id" } }),
      json({ ok: false, error: "path escapes root" }),
    ];
    const { fetchImpl } = makeFetch(() => responses.shift() ?? json({ ok: true }));
    const client = createLocalLibraryClient({ baseUrl: BASE_URL, fetchImpl });

    const result = await client.addFolder("/tmp/music");
    expect(result.scan).toBeUndefined();
    expect("scan" in result).toBe(false);
    expect(result.folder.id).toBe("f1");

    await expect(client.addFolder("/no-id")).rejects.toThrow("Malformed folder response.");
    let caught: Error | null = null;
    try {
      await client.addFolder("/etc");
    } catch (err) {
      caught = err as Error;
    }
    expect(caught?.message).toContain("path escapes root");
  });

  it("addFolder rejects non-object payloads and ok:false without a detail message", async () => {
    const responses: Response[] = [
      json({ ok: true, folder: null }),
      json([{ id: "f1", path: "/tmp/music" }]),
      plainText("not json"),
      new Response("", { status: 200 }),
      json({ ok: false }),
      json({ ok: false, error: "   " }),
      json({ ok: false, error: 42 }),
      json({ ok: true }),
    ];
    const { fetchImpl } = makeFetch(() => responses.shift() ?? json({ ok: true }));
    const client = createLocalLibraryClient({ baseUrl: BASE_URL, fetchImpl });

    for (let i = 0; i < 4; i++) {
      await expect(client.addFolder("/tmp/music")).rejects.toThrow("Malformed folder response.");
    }
    for (let i = 0; i < 3; i++) {
      await expect(client.addFolder("/tmp/music")).rejects.toThrow("Couldn't add folder.");
    }
    await expect(client.addFolder("/tmp/music")).rejects.toThrow("Malformed folder response.");
  });

  it("addFolder accepts top-level folder fields and treats malformed/empty scan payloads as absent or zeroed", async () => {
    const responses: Response[] = [
      json({ id: "f-top", path: "/tmp/top", scan: { scanned: 0, added: 0, updated: 0, removed: 0 } }),
      json({ ok: true, folder: { id: "f-null-scan", path: "/tmp/n" }, scan: null }),
      json({ ok: true, folder: { id: "f-bad-scan", path: "/tmp/b" }, scan: "nope" }),
      json({ ok: true, folder: { id: "f-array-scan", path: "/tmp/a" }, scan: [] }),
    ];
    const { fetchImpl } = makeFetch(() => responses.shift() ?? json({ ok: true }));
    const client = createLocalLibraryClient({ baseUrl: BASE_URL, fetchImpl });

    const top = await client.addFolder("/tmp/top");
    expect(top.folder.id).toBe("f-top");
    expect(top.scan).toEqual({ scanned: 0, added: 0, updated: 0, removed: 0 });

    for (const id of ["f-null-scan", "f-bad-scan", "f-array-scan"]) {
      const result = await client.addFolder("/tmp/x");
      expect(result.folder.id).toBe(id);
      expect(result.scan).toBeUndefined();
      expect("scan" in result).toBe(false);
    }
  });

  it("removeFolder DELETEs the URL-encoded id and returns void", async () => {
    const { fetchImpl, calls } = makeFetch(() => json({ ok: true, removedId: "folder/one two" }));
    const client = createLocalLibraryClient({ baseUrl: BASE_URL, token: "tok", fetchImpl });

    const result = await client.removeFolder("folder/one two");

    expect(result).toBeUndefined();
    expect(calls[0]).toEqual({
      url: "http://127.0.0.1:18923/local/folders/folder%2Fone%20two",
      method: "DELETE",
      headers: { Accept: "application/json", Authorization: "Bearer tok" },
      body: undefined,
    });
  });

  it("removeFolder surfaces ok:false errors from a 2xx response", async () => {
    const { fetchImpl } = makeFetch(() => json({ ok: false, error: "folder not found" }));
    const client = createLocalLibraryClient({ baseUrl: BASE_URL, fetchImpl });
    const err = await captureError(() => client.removeFolder("f-missing"));
    expect(err.message).toContain("folder not found");
  });

  it("removeFolder reports a generic error for ok:false without detail and resolves on non-object bodies", async () => {
    const responses: Response[] = [
      json({ ok: false }),
      json({ ok: false, error: "  " }),
      json({ ok: true }),
      json({ removedId: "f1" }),
      new Response("", { status: 200 }),
      plainText("ok"),
      json([{ ok: false }]),
    ];
    const { fetchImpl } = makeFetch(() => responses.shift() ?? json({ ok: true }));
    const client = createLocalLibraryClient({ baseUrl: BASE_URL, fetchImpl });

    await expect(client.removeFolder("f1")).rejects.toThrow("Couldn't remove folder.");
    await expect(client.removeFolder("f1")).rejects.toThrow("Couldn't remove folder.");
    for (let i = 0; i < 5; i++) {
      await expect(client.removeFolder("f1")).resolves.toBeUndefined();
    }
  });

  it("scanFolders POSTs /local/scan and maps summary counters defensively", async () => {
    const responses: Response[] = [
      json({ ok: true, scanned: "9", added: 3, updated: -2, removed: 1.6 }),
      json({ ok: true, scanned: 1 }),
      plainText("broken"),
    ];
    const { fetchImpl, calls } = makeFetch(() => responses.shift() ?? json({ ok: true }));
    const client = createLocalLibraryClient({ baseUrl: BASE_URL, token: "tok", fetchImpl });

    expect(await client.scanFolders()).toEqual({ scanned: 9, added: 3, updated: 0, removed: 2 });
    expect(await client.scanFolders()).toEqual({ scanned: 1, added: 0, updated: 0, removed: 0 });
    expect(await client.scanFolders()).toEqual({ scanned: 0, added: 0, updated: 0, removed: 0 });
    expect(calls[0]).toEqual({
      url: "http://127.0.0.1:18923/local/scan",
      method: "POST",
      headers: { Accept: "application/json", Authorization: "Bearer tok" },
      body: undefined,
    });
  });

  it("scanFolders throws a clear error when ok:false", async () => {
    const { fetchImpl } = makeFetch(() => json({ ok: false, error: "scan already running" }));
    const client = createLocalLibraryClient({ baseUrl: BASE_URL, fetchImpl });
    const err = await captureError(() => client.scanFolders());
    expect(err.message).toContain("scan already running");
  });

  it("scanFolders falls back to a generic message when ok:false has no detail", async () => {
    for (const body of [{ ok: false }, { ok: false, error: "   " }, { ok: false, error: 42 }]) {
      const { fetchImpl } = makeFetch(() => json(body));
      const client = createLocalLibraryClient({ baseUrl: BASE_URL, fetchImpl });
      await expect(client.scanFolders()).rejects.toThrow("Local scan failed.");
    }
  });

  it("scanFolders returns an all-zero summary for empty or non-object payloads", async () => {
    const zero = { scanned: 0, added: 0, updated: 0, removed: 0 };
    const responses: Response[] = [
      json(null),
      json([]),
      json("just-a-string"),
      json(123),
      plainText("broken"),
      new Response("", { status: 200 }),
      json({ ok: true }),
    ];
    const { fetchImpl } = makeFetch(() => responses.shift() ?? json({ ok: true }));
    const client = createLocalLibraryClient({ baseUrl: BASE_URL, fetchImpl });

    for (let i = 0; i < 7; i++) {
      expect(await client.scanFolders()).toEqual(zero);
    }
  });
});

describe("local_library_client empty-state handling", () => {
  it("returns empty folder/track lists for ok:true empty payloads without throwing", async () => {
    const responses: Response[] = [
      json({ ok: true, folders: [] }),
      json({ ok: true, tracks: [] }),
      json([]),
      json({ ok: true, tracks: [] }),
    ];
    const { fetchImpl, calls } = makeFetch(() => responses.shift() ?? json({ ok: true }));
    const client = createLocalLibraryClient({ baseUrl: BASE_URL, token: "tok", fetchImpl });

    expect(await client.listFolders()).toEqual([]);
    expect(await client.listTracks()).toEqual([]);
    expect(await client.listFolders()).toEqual([]);
    expect(await client.listTracks("folder-empty")).toEqual([]);
    expect(calls).toHaveLength(4);
    expect(calls[3]?.url).toBe("http://127.0.0.1:18923/local/tracks?folderId=folder-empty");
  });
});

describe("local_library_client listTracks", () => {
  it("GETs /local/tracks without a query param and /local/tracks?folderId=... with one", async () => {
    const { fetchImpl, calls } = makeFetch(() => json({ ok: true, tracks: [VALID_TRACK_WIRE] }));
    const client = createLocalLibraryClient({ baseUrl: BASE_URL, fetchImpl });

    await client.listTracks();
    await client.listTracks("folder-1");
    await client.listTracks("  folder/1 two  ");
    await client.listTracks("   ");

    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      "GET http://127.0.0.1:18923/local/tracks",
      "GET http://127.0.0.1:18923/local/tracks?folderId=folder-1",
      "GET http://127.0.0.1:18923/local/tracks?folderId=folder%2F1%20two",
      "GET http://127.0.0.1:18923/local/tracks",
    ]);
    expect(calls[0]?.body).toBeUndefined();
  });

  it("maps complete tracks and skips malformed entries without throwing", async () => {
    const { fetchImpl } = makeFetch(() =>
      json({
        ok: true,
        tracks: [
          VALID_TRACK_WIRE,
          { id: "track-2", folderId: "folder-1" },
          { id: "no-folder" },
          { folderId: "no-id" },
          null,
          "garbage",
          7,
          ["array"],
          { id: "track-bad-nums", folderId: "f", durationSec: "abc", sizeBytes: -5, mtimeMs: "bad" },
          {
            id: "track-bad-url",
            folderId: "f",
            artworkUrl: "javascript:alert(1)",
            streamUrl: "ftp://evil.example/stream",
            hasArtwork: "yes",
          },
          {
            id: "track-proto-relative",
            folderId: "f",
            artworkUrl: "//evil.example/art.png",
            hasArtwork: false,
          },
        ],
      }),
    );
    const client = createLocalLibraryClient({ baseUrl: BASE_URL, fetchImpl });

    const tracks = await client.listTracks();

    expect(tracks).toHaveLength(5);
    expect(tracks[0]).toEqual({
      id: "track-1",
      folderId: "folder-1",
      source: "local",
      title: "Tum Hi Ho",
      artist: "Arijit Singh",
      album: "Aashiqui 2",
      durationSec: 261.5,
      ext: "mp3",
      sizeBytes: 5242880,
      mtimeMs: 1699999999000,
      mimeType: "audio/mpeg",
      hasArtwork: true,
      artworkUrl: "/local/tracks/track-1/art",
      streamUrl: "/local/tracks/track-1/stream",
    });
    expect(tracks[1]).toEqual({
      id: "track-2",
      folderId: "folder-1",
      source: "local",
      title: "Untitled",
      artist: "Unknown Artist",
      ext: "",
      sizeBytes: 0,
      mtimeMs: 0,
      mimeType: "application/octet-stream",
      hasArtwork: false,
      streamUrl: "/local/tracks/track-2/stream",
    });
    expect("album" in (tracks[1] as LocalAudioTrack)).toBe(false);
    expect("durationSec" in (tracks[1] as LocalAudioTrack)).toBe(false);
    expect("artworkUrl" in (tracks[1] as LocalAudioTrack)).toBe(false);

    const badNums = tracks[2] as LocalAudioTrack;
    expect(badNums.id).toBe("track-bad-nums");
    expect(badNums.durationSec).toBeUndefined();
    expect(badNums.sizeBytes).toBe(0);
    expect(badNums.mtimeMs).toBe(0);

    const badUrls = tracks[3] as LocalAudioTrack;
    expect(badUrls.artworkUrl).toBeUndefined();
    expect(badUrls.hasArtwork).toBe(false);
    expect(badUrls.streamUrl).toBe("/local/tracks/track-bad-url/stream");

    const protoRelative = tracks[4] as LocalAudioTrack;
    expect(protoRelative.artworkUrl).toBeUndefined();
    expect(protoRelative.hasArtwork).toBe(false);
  });

  it("returns [] for non-array, ok:false, or malformed track payloads", async () => {
    const responses: Response[] = [
      json({ ok: true, tracks: "not-an-array" }),
      json({ ok: false, error: "unavailable" }),
      plainText("garbage"),
      json({ ok: true, tracks: {} }),
    ];
    const { fetchImpl } = makeFetch(() => responses.shift() ?? json({ ok: true, tracks: [] }));
    const client = createLocalLibraryClient({ baseUrl: BASE_URL, fetchImpl });

    for (let i = 0; i < 4; i++) {
      expect(await client.listTracks()).toEqual([]);
    }
  });
});

describe("local_library_client HTTP error propagation", () => {
  it("extracts JSON error messages for 400/403/404/500", async () => {
    for (const status of [400, 403, 404, 500]) {
      const { fetchImpl } = makeFetch(() => json({ ok: false, error: "nope-" + status }, status));
      const client = createLocalLibraryClient({ baseUrl: BASE_URL, token: "tok", fetchImpl });
      const err = await captureError(() => client.listFolders());
      expect(err).toBeInstanceOf(Error);
      expect(err.message).toBe("Local library request failed (" + status + "): nope-" + status);
    }
  });

  it("propagates HTTP errors from addFolder/removeFolder/scanFolders/listTracks", async () => {
    const cases: Array<{
      status: number;
      run: (client: ReturnType<typeof createLocalLibraryClient>) => Promise<unknown>;
    }> = [
      { status: 400, run: (client) => client.addFolder("/music") },
      { status: 404, run: (client) => client.removeFolder("missing") },
      { status: 403, run: (client) => client.scanFolders() },
      { status: 500, run: (client) => client.listTracks() },
    ];
    for (const entry of cases) {
      const { fetchImpl } = makeFetch(() => json({ ok: false, error: "bridge-error" }, entry.status));
      const client = createLocalLibraryClient({ baseUrl: BASE_URL, token: "tok", fetchImpl });
      const err = await captureError(() => entry.run(client));
      expect(err.message).toBe("Local library request failed (" + entry.status + "): bridge-error");
    }
  });

  it("falls back to a status-only message when the error body is not JSON or has no error field", async () => {
    const plain = makeFetch(() => plainText("Internal Server Error", 500));
    const clientA = createLocalLibraryClient({ baseUrl: BASE_URL, fetchImpl: plain.fetchImpl });
    const errA = await captureError(() => clientA.listFolders());
    expect(errA.message).toBe("Local library request failed (500)");

    const noField = makeFetch(() => json({ ok: false, message: "ignored" }, 404));
    const clientB = createLocalLibraryClient({ baseUrl: BASE_URL, fetchImpl: noField.fetchImpl });
    const errB = await captureError(() => clientB.listFolders());
    expect(errB.message).toBe("Local library request failed (404)");

    const empty = makeFetch(() => new Response("", { status: 403 }));
    const clientC = createLocalLibraryClient({ baseUrl: BASE_URL, fetchImpl: empty.fetchImpl });
    const errC = await captureError(() => clientC.listFolders());
    expect(errC.message).toBe("Local library request failed (403)");
  });
});

describe("local_library_client client-side validation", () => {
  it("rejects blank path/folderId before hitting the network", async () => {
    const { fetchImpl, calls } = makeFetch(() => json({ ok: true }));
    const client = createLocalLibraryClient({ baseUrl: BASE_URL, fetchImpl });

    await expect(client.addFolder("")).rejects.toThrow("Folder path is required.");
    await expect(client.addFolder("   \t\n ")).rejects.toThrow("Folder path is required.");
    await expect(client.removeFolder("")).rejects.toThrow("Folder identifier is required.");
    await expect(client.removeFolder("  ")).rejects.toThrow("Folder identifier is required.");
    expect(calls).toHaveLength(0);
  });
});

describe("local_library_client URL helpers", () => {
  it("getStreamUrl/getArtworkUrl encode the track id and normalize baseUrl", async () => {
    const { fetchImpl, calls } = makeFetch(() => json({ ok: true }));
    const client = createLocalLibraryClient({
      baseUrl: "http://127.0.0.1:18923///",
      fetchImpl,
    });

    expect(client.getStreamUrl("track 1/a?b")).toBe(
      "http://127.0.0.1:18923/local/tracks/track%201%2Fa%3Fb/stream",
    );
    expect(client.getArtworkUrl("track 1/a?b")).toBe(
      "http://127.0.0.1:18923/local/tracks/track%201%2Fa%3Fb/art",
    );
    expect(client.getArtworkUrl("caf\u00e9")).toBe(
      "http://127.0.0.1:18923/local/tracks/caf%C3%A9/art",
    );
    expect(calls).toHaveLength(0);
  });
});

describe("local_library_client localTrackToTrack", () => {
  const baseLocal: LocalAudioTrack = {
    id: "track-1",
    folderId: "folder-1",
    source: "local",
    title: "Tum Hi Ho",
    artist: "Arijit Singh",
    album: "Aashiqui 2",
    durationSec: 261.5,
    ext: "mp3",
    sizeBytes: 5242880,
    mtimeMs: 1699999999000,
    mimeType: "audio/mpeg",
    hasArtwork: false,
    streamUrl: "/local/tracks/track-1/stream",
  };

  it("maps to a non-colliding Track id and preserves metadata", () => {
    const track = localTrackToTrack(baseLocal);
    expect(track).toEqual({
      videoId: "local:track-1",
      title: "Tum Hi Ho",
      artist: "Arijit Singh",
      album: "Aashiqui 2",
      durationSec: 261.5,
    });
    expect(track.videoId.startsWith("local:")).toBe(true);
    expect(track.videoId.length).toBeGreaterThan(11);
    expect("artworkUrl" in track).toBe(false);
  });

  it("omits optional fields when absent", () => {
    const minimal: LocalAudioTrack = {
      ...baseLocal,
      album: undefined,
      durationSec: undefined,
    };
    const track = localTrackToTrack(minimal);
    expect(track).toEqual({
      videoId: "local:track-1",
      title: "Tum Hi Ho",
      artist: "Arijit Singh",
    });
    expect("album" in track).toBe(false);
    expect("durationSec" in track).toBe(false);
    expect("artworkUrl" in track).toBe(false);
  });

  it("derives artwork from hasArtwork, resolves relative paths against baseUrl, and leaves absolute URLs alone", () => {
    const withArt: LocalAudioTrack = { ...baseLocal, id: "track 1/a", hasArtwork: true };

    expect(localTrackToTrack(withArt).artworkUrl).toBe("/local/tracks/track%201%2Fa/art");
    expect(localTrackToTrack(withArt, "http://127.0.0.1:18923/").artworkUrl).toBe(
      "http://127.0.0.1:18923/local/tracks/track%201%2Fa/art",
    );
    expect(localTrackToTrack(withArt, "http://127.0.0.1:18923///").artworkUrl).toBe(
      "http://127.0.0.1:18923/local/tracks/track%201%2Fa/art",
    );

    const explicitRelative: LocalAudioTrack = {
      ...baseLocal,
      id: "abc",
      hasArtwork: false,
      artworkUrl: "/local/tracks/abc/art",
    };
    expect(localTrackToTrack(explicitRelative, BASE_URL).artworkUrl).toBe(
      "http://127.0.0.1:18923/local/tracks/abc/art",
    );

    const absolute: LocalAudioTrack = {
      ...baseLocal,
      id: "abc",
      hasArtwork: true,
      artworkUrl: "https://cdn.example/art.jpg",
    };
    expect(localTrackToTrack(absolute, BASE_URL).artworkUrl).toBe("https://cdn.example/art.jpg");
  });
});

describe("local_library_client pure mappers", () => {
  it("mapLocalFolderRecord returns null for malformed shapes", () => {
    expect(mapLocalFolderRecord(null)).toBeNull();
    expect(mapLocalFolderRecord("x")).toBeNull();
    expect(mapLocalFolderRecord([])).toBeNull();
    expect(mapLocalFolderRecord({ id: "only-id" })).toBeNull();
    expect(mapLocalFolderRecord({ path: "/only-path" })).toBeNull();
    expect(mapLocalFolderRecord({ id: 123, path: "/x" })).toBeNull();
  });

  it("mapLocalAudioTrack returns null for malformed shapes and coerces odd numbers", () => {
    expect(mapLocalAudioTrack(null)).toBeNull();
    expect(mapLocalAudioTrack([])).toBeNull();
    expect(mapLocalAudioTrack({ id: "only-id" })).toBeNull();
    expect(mapLocalAudioTrack({ folderId: "only-folder" })).toBeNull();
    expect(mapLocalAudioTrack({ id: 5, folderId: "f" })).toBeNull();

    const mapped = mapLocalAudioTrack({
      id: "t",
      folderId: "f",
      durationSec: "123.4567",
      sizeBytes: "4096.4",
      mtimeMs: 55.6,
      hasArtwork: "yes",
    });
    expect(mapped).toEqual({
      id: "t",
      folderId: "f",
      source: "local",
      title: "Untitled",
      artist: "Unknown Artist",
      durationSec: 123.46,
      ext: "",
      sizeBytes: 4096,
      mtimeMs: 56,
      mimeType: "application/octet-stream",
      hasArtwork: false,
      streamUrl: "/local/tracks/t/stream",
    });
  });
});
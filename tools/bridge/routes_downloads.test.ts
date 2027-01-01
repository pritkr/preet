import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { createLocalStore, type LocalStore, type TrackInput } from "../local_store";
import {
  createOfflineDownloadManager,
  writeSubtitleSidecar,
  type OfflineDownloadFn,
  type OfflineDownloadManager,
} from "./offline_downloads";
import {
  createDownloadsRouter,
  type DownloadsRouteHelpers,
  type DownloadsRouter,
} from "./routes_downloads";

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    try {
      await cleanup();
    } catch {
      // best-effort test cleanup
    }
  }
});

function vid(n: number): string {
  return `vid${String(n).padStart(8, "0")}`;
}

function makeTrack(videoId: string, extra: Partial<TrackInput> = {}): TrackInput {
  return {
    videoId,
    title: `Title ${videoId}`,
    artist: "Test Artist",
    album: "Test Album",
    thumbnailUrl: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hq.jpg",
    durationMs: 215_000,
    ...extra,
  };
}

function abortError(): Error {
  const err = new Error("aborted");
  err.name = "AbortError";
  return err;
}

async function waitFor(cond: () => boolean, timeoutMs = 3000): Promise<void> {
  const started = Date.now();
  while (!cond()) {
    if (Date.now() - started > timeoutMs) throw new Error("timed out waiting for condition");
    await new Promise((r) => setTimeout(r, 5));
  }
}

function makeHelpers(): DownloadsRouteHelpers {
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

function makeReq(
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Request {
  return new Request(`http://127.0.0.1:18923${path}`, {
    method,
    headers: {
      Host: "127.0.0.1:18923",
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

function createHarness(options: {
  downloadFn?: OfflineDownloadFn;
  maxBytes?: number;
  maxConcurrent?: number;
} = {}) {
  const root = mkdtempSync(join(tmpdir(), "preet-routes-downloads-"));
  const dir = join(root, "downloads");
  const store = createLocalStore(":memory:");
  const logs: string[] = [];
  const manager = createOfflineDownloadManager({
    store,
    downloadsDir: dir,
    onLog: (msg) => logs.push(msg),
    ...(options.downloadFn ? { downloadFn: options.downloadFn } : {}),
    ...(options.maxBytes !== undefined ? { maxBytes: options.maxBytes } : {}),
    ...(options.maxConcurrent !== undefined ? { maxConcurrent: options.maxConcurrent } : {}),
  });
  const router = createDownloadsRouter({ manager, onLog: (msg) => logs.push(msg) });
  cleanups.push(async () => {
    await manager.shutdown();
    store.close();
    rmSync(root, { recursive: true, force: true });
  });
  return { root, dir, store, manager, router, logs };
}

async function call(
  router: DownloadsRouter,
  req: Request,
  path: string,
  helpers: DownloadsRouteHelpers = makeHelpers(),
): Promise<Response | null> {
  return router.handleDownloadsRoute(req, path, helpers);
}

const okDownloadFn: OfflineDownloadFn = async ({ partPath, onProgress }) => {
  writeFileSync(partPath, "payload-bytes");
  onProgress(13, 13);
  return { totalBytes: 13 };
};

describe("routes_downloads routing & listing", () => {
  test("returns null for non-/downloads paths without touching the manager", async () => {
    const { router } = createHarness();
    for (const path of ["/", "/local/tracks", "/downloadsfoo", "/download", "/prefetch", "/api/downloads"]) {
      const res = await call(router, makeReq("GET", path), path);
      expect(res).toBeNull();
    }
  });

  test("GET /downloads returns empty list and quota summary", async () => {
    const { router } = createHarness({ maxBytes: 1000 });
    const res = await call(router, makeReq("GET", "/downloads"), "/downloads");
    expect(res).not.toBeNull();
    expect(res?.status).toBe(200);
    expect(res?.headers.get("content-type") ?? "").toContain("application/json");
    expect(await res?.json()).toEqual({
      ok: true,
      downloads: [],
      quota: {
        usedBytes: 0,
        maxBytes: 1000,
        remainingBytes: 1000,
        activeCount: 0,
        pausedCount: 0,
        failedCount: 0,
        completedCount: 0,
      },
    });
  });

  test("POST /downloads queues a download and GET /downloads summarises it", async () => {
    const { router, manager, dir, root } = createHarness({ downloadFn: okDownloadFn });
    const id = vid(1);
    const post = await call(
      router,
      makeReq("POST", "/downloads", {
        videoId: id,
        title: "My Song",
        artist: "My Artist",
        album: "My Album",
        artworkUrl: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hq.jpg",
        durationMs: 123_456,
        quality: "high",
      }),
      "/downloads",
    );
    expect(post?.status).toBe(202);
    const body = (await post?.json()) as { ok: true; record: { videoId: string; status: string; track: { title: string; artist: string } } };
    expect(body.ok).toBe(true);
    expect(body.record.videoId).toBe(id);
    expect(body.record.track.title).toBe("My Song");
    expect(body.record.track.artist).toBe("My Artist");

    await manager.waitForIdle();
    const list = await call(router, makeReq("GET", "/downloads"), "/downloads");
    expect(list?.status).toBe(200);
    const listBody = (await list?.json()) as {
      ok: true;
      downloads: Array<{ videoId: string; status: string; mediaKind: string }>;
      quota: { usedBytes: number; maxBytes: number; remainingBytes: number; completedCount: number };
    };
    expect(listBody.ok).toBe(true);
    expect(listBody.downloads).toHaveLength(1);
    expect(listBody.downloads[0]?.videoId).toBe(id);
    expect(listBody.downloads[0]?.status).toBe("completed");
    expect(listBody.downloads[0]?.mediaKind).toBe("audio");
    expect(listBody.quota.usedBytes).toBe(13);
    expect(listBody.quota.completedCount).toBe(1);
    expect(listBody.quota.remainingBytes).toBe(manager.maxBytes - 13);

    // Never leak filesystem paths or internal file fields.
    const serialized = JSON.stringify(listBody);
    expect(serialized).not.toContain(root);
    expect(serialized).not.toContain(dir);
    expect(serialized).not.toContain("localPath");
    expect(serialized).not.toContain(join(dir, `${id}.m4a`));
  });

  test("POST /downloads rejects bad bodies and invalid fields with 400", async () => {
    const { router, manager } = createHarness({ downloadFn: okDownloadFn });
    const badBodies: Array<[Record<string, unknown>, string]> = [
      [{}, "invalid videoId"],
      [{ videoId: "../escape" }, "invalid videoId"],
      [{ videoId: "short" }, "invalid videoId"],
      [{ videoId: vid(1), quality: "ultra" }, "quality must be low, medium, high, or opus"],
      [{ videoId: vid(1), mediaKind: "podcast" }, "mediaKind must be audio or video"],
      [{ videoId: vid(1), mediaKind: "video", videoQuality: "999p" }, "videoQuality must be 360p, 480p, 720p, 1080p, 1440p, or 2160p"],
      [{ videoId: vid(1), subtitleLangs: "en" }, "invalid subtitleLangs"],
      [{ videoId: vid(1), subtitleLangs: ["en", "../bad"] }, "invalid subtitleLangs"],
      [{ videoId: vid(1), subtitleFormat: "ass" }, "subtitleFormat must be vtt or srt"],
      [{ videoId: vid(1), streamUrl: "https://evil.example.com/audio.m4a" }, "streamUrl"],
      [{ videoId: vid(1), title: 42 }, "title must be a string"],
      [{ videoId: vid(1), artist: { bad: true } }, "artist must be a string"],
      [{ videoId: vid(1), album: ["x"] }, "album must be a string"],
      [{ videoId: vid(1), artworkUrl: "javascript:alert(1)" }, "invalid artworkUrl"],
      [{ videoId: vid(1), thumbnailUrl: "not a url" }, "invalid thumbnailUrl"],
      [{ videoId: vid(1), durationMs: -5 }, "invalid durationMs"],
      [{ videoId: vid(1), durationMs: "123" }, "invalid durationMs"],
      [{ videoId: vid(1), title: "bad\u0000title" }, "invalid title"],
    ];
    for (const [payload, expectedError] of badBodies) {
      const res = await call(router, makeReq("POST", "/downloads", payload), "/downloads");
      expect(res?.status).toBe(400);
      const body = (await res?.json()) as { ok: false; error: string };
      expect(body.ok).toBe(false);
      expect(body.error).toContain(expectedError);
    }
    // Invalid raw JSON body
    const badJson = await router.handleDownloadsRoute(
      new Request("http://127.0.0.1:18923/downloads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{not-json",
      }),
      "/downloads",
      makeHelpers(),
    );
    expect(badJson?.status).toBe(400);
    expect(await badJson?.json()).toEqual({ ok: false, error: "invalid json body" });

    // None of the rejected requests enqueued anything.
    expect(manager.listDownloads()).toEqual([]);
  });

  test("POST /downloads supports video + multi-subtitle options", async () => {
    let seen: { mediaKind?: string; videoQuality?: string; subtitleLangs?: readonly string[]; subtitleFormat?: string } = {};
    const { router, manager } = createHarness({
      downloadFn: async (params) => {
        seen = {
          mediaKind: params.mediaKind,
          ...(params.videoQuality ? { videoQuality: params.videoQuality } : {}),
          ...(params.subtitleLangs ? { subtitleLangs: params.subtitleLangs } : {}),
          ...(params.subtitleFormat ? { subtitleFormat: params.subtitleFormat } : {}),
        };
        writeFileSync(params.partPath, "video-bytes");
        params.onProgress(11, 11);
        return { totalBytes: 11 };
      },
    });
    const id = vid(2);
    const res = await call(
      router,
      makeReq("POST", "/downloads", {
        videoId: id,
        title: "Video Song",
        artist: "Artist",
        mediaKind: "video",
        videoQuality: "1080p",
        subtitleLangs: ["en", "hi", "en"],
        subtitleFormat: "srt",
      }),
      "/downloads",
    );
    expect(res?.status).toBe(202);
    const body = (await res?.json()) as { ok: true; record: { mediaKind: string; videoQuality: string; subtitleLangs: string[]; subtitleFormat: string } };
    expect(body.record.mediaKind).toBe("video");
    expect(body.record.videoQuality).toBe("1080p");
    expect(body.record.subtitleLangs).toEqual(["en", "hi"]);
    expect(body.record.subtitleFormat).toBe("srt");
    await manager.waitForIdle();
    expect(seen.mediaKind).toBe("video");
    expect(seen.videoQuality).toBe("1080p");
    expect(seen.subtitleLangs).toEqual(["en", "hi"]);
    expect(seen.subtitleFormat).toBe("srt");
    expect(manager.getCompletedFilePath(id)?.endsWith(`${id}.mp4`)).toBe(true);
  });

  test("streamUrl secrets never appear in responses or logs", async () => {
    const { router, manager, logs } = createHarness({
      downloadFn: async ({ partPath }) => {
        writeFileSync(partPath, "x");
        throw new Error(
          "upstream failed https://rr1.googlevideo.com/videoplayback?id=1&sig=TOPSECRETSIG&n=NONCESECRET",
        );
      },
    });
    const id = vid(3);
    const res = await call(
      router,
      makeReq("POST", "/downloads", {
        videoId: id,
        streamUrl: "https://rr1.googlevideo.com/videoplayback?id=1&sig=TOPSECRETSIG&n=NONCESECRET",
        quality: "high",
      }),
      "/downloads",
    );
    expect(res?.status).toBe(202);
    const postText = await res?.text();
    expect(postText ?? "").not.toContain("TOPSECRETSIG");
    expect(postText ?? "").not.toContain("NONCESECRET");
    expect(postText ?? "").not.toContain("googlevideo");
    await manager.waitForIdle();
    const list = await call(router, makeReq("GET", "/downloads"), "/downloads");
    const listText = await list?.text();
    expect(listText ?? "").not.toContain("TOPSECRETSIG");
    expect(listText ?? "").not.toContain("NONCESECRET");
    expect(listText ?? "").not.toContain("googlevideo");
    expect(logs.join("\n")).not.toContain("TOPSECRETSIG");
    // queue_state.json sidecar never persists signed stream URLs.
    const stateText = readFileSync(join(manager.downloadsDir, "queue_state.json"), "utf8");
    expect(stateText).not.toContain("TOPSECRETSIG");
    expect(stateText).not.toContain("googlevideo");
  });

  test("wrong methods return 405 with Allow headers", async () => {
    const { router } = createHarness();
    expect((await call(router, makeReq("PUT", "/downloads", {}), "/downloads"))?.status).toBe(405);
    expect((await call(router, makeReq("DELETE", "/downloads"), "/downloads"))?.status).toBe(405);
    expect((await call(router, makeReq("GET", `/downloads/${vid(1)}/stream`), `/downloads/${vid(1)}/stream`))?.status).toBe(404);
    expect((await call(router, makeReq("GET", "/downloads/short/stream"), "/downloads/short/stream"))?.status).toBe(400);
    const streamPost = await call(router, makeReq("POST", `/downloads/${vid(1)}/stream`), `/downloads/${vid(1)}/stream`);
    expect(streamPost?.status).toBe(405);
    expect(streamPost?.headers.get("allow")).toContain("GET");
    const pauseGet = await call(router, makeReq("GET", `/downloads/${vid(1)}/pause`), `/downloads/${vid(1)}/pause`);
    expect(pauseGet?.status).toBe(405);
    const purgeGet = await call(router, makeReq("GET", "/downloads/purge"), "/downloads/purge");
    expect(purgeGet?.status).toBe(404);
    const subPost = await call(
      router,
      makeReq("POST", `/downloads/${vid(1)}/subtitles/en`),
      `/downloads/${vid(1)}/subtitles/en`,
    );
    expect(subPost?.status).toBe(405);
  });
});

describe("routes_downloads lifecycle routes", () => {
  test("pause, resume, retry and DELETE status codes", async () => {
    const id = vid(1);
    let release: (() => void) | null = null;
    let startedResolve: (() => void) | null = null;
    const started = new Promise<void>((r) => {
      startedResolve = r;
    });
    let attempts = 0;
    const downloadFn: OfflineDownloadFn = async ({ partPath, signal, onProgress }) => {
      attempts++;
      if (attempts === 1) {
        writeFileSync(partPath, "partial");
        onProgress(7, 30);
        startedResolve?.();
        await new Promise<void>((resolveWait, rejectWait) => {
          release = resolveWait;
          signal.addEventListener("abort", () => rejectWait(abortError()), { once: true });
        });
        return { totalBytes: 30 };
      }
      if (attempts === 2) {
        throw new Error("boom");
      }
      writeFileSync(partPath, "final-route-payload");
      onProgress(20, 20);
      return { totalBytes: 20 };
    };
    const { router, manager } = createHarness({ downloadFn });
    const create = await call(router, makeReq("POST", "/downloads", { videoId: id, title: "T" }), "/downloads");
    expect(create?.status).toBe(202);
    await started;

    const paused = await call(router, makeReq("POST", `/downloads/${id}/pause`), `/downloads/${id}/pause`);
    expect(paused?.status).toBe(200);
    const pausedBody = (await paused?.json()) as { ok: true; record: { status: string; bytesDownloaded: number } };
    expect(pausedBody.record.status).toBe("paused");
    expect(pausedBody.record.bytesDownloaded).toBe("partial".length);

    release?.();
    await manager.waitForIdle();

    const pausedAgain = await call(router, makeReq("POST", `/downloads/${id}/pause`), `/downloads/${id}/pause`);
    expect(pausedAgain?.status).toBe(200);

    const resumed = await call(router, makeReq("POST", `/downloads/${id}/resume`), `/downloads/${id}/resume`);
    expect(resumed?.status).toBe(200);
    await manager.waitForIdle();
    expect(manager.getDownload(id)?.status).toBe("failed");

    const retried = await call(router, makeReq("POST", `/downloads/${id}/retry`), `/downloads/${id}/retry`);
    expect(retried?.status).toBe(200);
    await manager.waitForIdle();
    expect(manager.getDownload(id)?.status).toBe("completed");

    // Errors
    expect((await call(router, makeReq("POST", `/downloads/${id}/pause`), `/downloads/${id}/pause`))?.status).toBe(409);
    expect((await call(router, makeReq("POST", `/downloads/${id}/resume`), `/downloads/${id}/resume`))?.status).toBe(409);
    expect((await call(router, makeReq("POST", `/downloads/${id}/retry`), `/downloads/${id}/retry`))?.status).toBe(409);
    expect((await call(router, makeReq("POST", "/downloads/../evil/pause"), "/downloads/../evil/pause"))?.status).toBe(400);
    const missingId = vid(9);
    expect((await call(router, makeReq("POST", `/downloads/${missingId}/pause`), `/downloads/${missingId}/pause`))?.status).toBe(404);
    expect((await call(router, makeReq("POST", `/downloads/${missingId}/resume`), `/downloads/${missingId}/resume`))?.status).toBe(404);
    expect((await call(router, makeReq("POST", `/downloads/${missingId}/retry`), `/downloads/${missingId}/retry`))?.status).toBe(404);

    const invalidPause = await call(router, makeReq("POST", "/downloads/short/pause"), "/downloads/short/pause");
    expect(invalidPause?.status).toBe(400);

    const deleted = await call(router, makeReq("DELETE", `/downloads/${id}`), `/downloads/${id}`);
    expect(deleted?.status).toBe(200);
    expect(await deleted?.json()).toEqual({ ok: true, deleted: true });
    const deletedAgain = await call(router, makeReq("DELETE", `/downloads/${id}`), `/downloads/${id}`);
    expect(await deletedAgain?.json()).toEqual({ ok: true, deleted: false });
    const invalidDelete = await call(router, makeReq("DELETE", "/downloads/short"), "/downloads/short");
    expect(invalidDelete?.status).toBe(400);
  });

  test("POST /downloads/purge validates booleans and returns counts without leaking paths", async () => {
    const { router, manager, dir, root, store } = createHarness({ downloadFn: okDownloadFn });
    // One completed via manager, one failed seeded row with a stray part.
    const doneId = vid(1);
    const failId = vid(2);
    await call(router, makeReq("POST", "/downloads", { videoId: doneId, title: "Done" }), "/downloads");
    await manager.waitForIdle();
    store.upsertDownload({ videoId: failId, title: "Fail", status: "failed", error: "boom" });
    writeFileSync(join(dir, `${failId}.m4a.part`), "failed-part");
    writeFileSync(join(dir, "stray.part"), "stray-data");

    const bad = await call(router, makeReq("POST", "/downloads/purge", { failed: "yes" }), "/downloads/purge");
    expect(bad?.status).toBe(400);

    const purgeFailed = await call(
      router,
      makeReq("POST", "/downloads/purge", { failed: true, staleParts: false, completed: false }),
      "/downloads/purge",
    );
    expect(purgeFailed?.status).toBe(200);
    const purgeBody = (await purgeFailed?.json()) as {
      ok: true;
      removedRecords: number;
      removedFiles: number;
      reclaimedBytes: number;
    };
    expect(purgeBody.ok).toBe(true);
    expect(purgeBody.removedRecords).toBe(1);
    expect(purgeBody.removedFiles).toBe(1);
    expect(purgeBody.reclaimedBytes).toBe("failed-part".length);
    expect(existsSync(join(dir, `${failId}.m4a.part`))).toBe(false);
    expect(manager.getDownload(failId)).toBeNull();
    expect(manager.getDownload(doneId)?.status).toBe("completed");
    const text = JSON.stringify(purgeBody);
    expect(text).not.toContain(root);
    expect(text).not.toContain(dir);

    const purgeAll = await call(
      router,
      makeReq("POST", "/downloads/purge", { failed: true, staleParts: true, completed: true }),
      "/downloads/purge",
    );
    expect(purgeAll?.status).toBe(200);
    const allBody = (await purgeAll?.json()) as {
      ok: true;
      removedRecords: number;
      removedFiles: number;
      reclaimedBytes: number;
    };
    expect(allBody.removedRecords).toBe(1);
    expect(allBody.removedFiles).toBe(2);
    expect(allBody.reclaimedBytes).toBe("payload-bytes".length + "stray-data".length);
    expect(manager.listDownloads()).toEqual([]);
    expect(existsSync(join(dir, `${doneId}.m4a`))).toBe(false);
    expect(existsSync(join(dir, "stray.part"))).toBe(false);
  });

  test("purge without fields cleans failed and stale parts but keeps completed downloads", async () => {
    const { router, manager, dir, store } = createHarness({ downloadFn: okDownloadFn });
    const doneId = vid(1);
    await call(router, makeReq("POST", "/downloads", { videoId: doneId, title: "Done" }), "/downloads");
    await manager.waitForIdle();
    const failId = vid(2);
    store.upsertDownload({ videoId: failId, status: "failed", error: "boom" });
    writeFileSync(join(dir, "leftover.part"), "leftover");

    const res = await call(router, makeReq("POST", "/downloads/purge"), "/downloads/purge");
    expect(res?.status).toBe(200);
    const body = (await res?.json()) as { ok: true; removedRecords: number; removedFiles: number };
    expect(body.removedRecords).toBe(1);
    expect(body.removedFiles).toBe(1);
    expect(manager.getDownload(doneId)?.status).toBe("completed");
    expect(manager.getDownload(failId)).toBeNull();
    expect(existsSync(join(dir, `${doneId}.m4a`))).toBe(true);
  });
});

describe("routes_downloads media and subtitle serving", () => {
  test("GET/HEAD /downloads/:videoId/stream serves completed audio with ranges", async () => {
    const id = "dQw4w9WgXcQ";
    const { router, manager } = createHarness({ downloadFn: okDownloadFn });
    await call(router, makeReq("POST", "/downloads", { videoId: id, title: "Stream Me" }), "/downloads");
    await manager.waitForIdle();

    const full = await call(router, makeReq("GET", `/downloads/${id}/stream`), `/downloads/${id}/stream`);
    expect(full?.status).toBe(200);
    expect(full?.headers.get("content-type")).toBe("audio/mp4");
    expect(full?.headers.get("cache-control")).toBe("no-store");
    expect(full?.headers.get("x-preet-source")).toBe("offline");
    expect(full?.headers.get("accept-ranges")).toBe("bytes");
    expect(await full?.text()).toBe("payload-bytes");

    const ranged = await call(
      router,
      makeReq("GET", `/downloads/${id}/stream`, undefined, { Range: "bytes=0-3" }),
      `/downloads/${id}/stream`,
    );
    expect(ranged?.status).toBe(206);
    expect(ranged?.headers.get("content-range")).toBe("bytes 0-3/13");
    expect(await ranged?.text()).toBe("payl");

    const head = await call(
      router,
      makeReq("HEAD", `/downloads/${id}/stream`),
      `/downloads/${id}/stream`,
    );
    expect(head?.status).toBe(200);
    expect(head?.body).toBeNull();
    expect(head?.headers.get("content-length")).toBe("13");

    const badRange = await call(
      router,
      makeReq("GET", `/downloads/${id}/stream`, undefined, { Range: "bytes=999-" }),
      `/downloads/${id}/stream`,
    );
    expect(badRange?.status).toBe(416);

    const badId = await call(
      router,
      makeReq("GET", "/downloads/short/stream"),
      "/downloads/short/stream",
    );
    expect(badId?.status).toBe(400);

    const missing = await call(
      router,
      makeReq("GET", `/downloads/${vid(9)}/stream`),
      `/downloads/${vid(9)}/stream`,
    );
    expect(missing?.status).toBe(404);
    expect(await missing?.json()).toEqual({ ok: false, error: "download not found" });
  });

  test("GET/HEAD /downloads/:videoId/subtitles/:lang serves subtitles and validates inputs", async () => {
    const id = "dQw4w9WgXcQ";
    const { router, manager, dir, root } = createHarness();
    const vttPath = writeSubtitleSidecar(manager.downloadsDir, id, "en", "vtt", "WEBVTT\n\nhi\n");
    expect(vttPath).toBe(resolve(dir, `${id}.en.vtt`));
    expect(statSync(vttPath!).mode & 0o777).toBe(0o600);
    const srtPath = writeSubtitleSidecar(manager.downloadsDir, id, "hi", "srt", "1\n00:00:00,000 --> 00:00:01,000\nnamaste\n");
    expect(srtPath).toBe(resolve(dir, `${id}.hi.srt`));

    const vtt = await call(
      router,
      makeReq("GET", `/downloads/${id}/subtitles/en`),
      `/downloads/${id}/subtitles/en`,
    );
    expect(vtt?.status).toBe(200);
    expect(vtt?.headers.get("content-type")).toBe("text/vtt; charset=utf-8");
    expect(vtt?.headers.get("cache-control")).toBe("no-store");
    expect(vtt?.headers.get("x-preet-source")).toBe("offline");
    expect(vtt?.headers.get("content-type")).not.toContain("text/html");
    expect(await vtt?.text()).toBe("WEBVTT\n\nhi\n");

    const srt = await call(
      router,
      makeReq("GET", `/downloads/${id}/subtitles/hi`),
      `/downloads/${id}/subtitles/hi`,
    );
    expect(srt?.status).toBe(200);
    expect(srt?.headers.get("content-type")).toBe("application/x-subrip; charset=utf-8");
    expect(await srt?.text()).toContain("namaste");

    const head = await call(
      router,
      makeReq("HEAD", `/downloads/${id}/subtitles/en`),
      `/downloads/${id}/subtitles/en`,
    );
    expect(head?.status).toBe(200);
    expect(head?.body).toBeNull();
    expect(head?.headers.get("content-length")).toBe(String("WEBVTT\n\nhi\n".length));

    const badId = await call(router, makeReq("GET", "/downloads/short/subtitles/en"), "/downloads/short/subtitles/en");
    expect(badId?.status).toBe(400);
    for (const badLang of ["e", "english", "en_US", "..", "en%2F..", "123"]) {
      const res = await call(
        router,
        makeReq("GET", `/downloads/${id}/subtitles/${badLang}`),
        `/downloads/${id}/subtitles/${badLang}`,
      );
      expect([400, 404]).toContain(res?.status ?? 0);
    }
    const missing = await call(
      router,
      makeReq("GET", `/downloads/${id}/subtitles/fr`),
      `/downloads/${id}/subtitles/fr`,
    );
    expect(missing?.status).toBe(404);

    // Symlink inside downloadsDir pointing outside must never be served.
    const outside = join(root, "outside.vtt");
    const symlinkId = "symlink1111";
    mkdirSync(dir, { recursive: true });
    writeFileSync(outside, "OUTSIDE SECRET SUBTITLE");
    const { symlinkSync } = await import("node:fs");
    symlinkSync(outside, join(dir, `${symlinkId}.en.vtt`));
    const symlinkRes = await call(
      router,
      makeReq("GET", `/downloads/${symlinkId}/subtitles/en`),
      `/downloads/${symlinkId}/subtitles/en`,
    );
    expect(symlinkRes?.status).toBe(404);
    const symlinkText = await symlinkRes?.text();
    expect(symlinkText ?? "").not.toContain("OUTSIDE SECRET SUBTITLE");

    // Response bodies never leak filesystem paths.
    const vttBody = await call(router, makeReq("GET", `/downloads/${id}/subtitles/en`), `/downloads/${id}/subtitles/en`);
    const headersDump = JSON.stringify(Object.fromEntries(vttBody?.headers.entries() ?? []));
    expect(headersDump).not.toContain(root);
    expect(headersDump).not.toContain(dir);
  });

  test("traversal paths under /downloads never reach disk", async () => {
    const { router, root, dir, store } = createHarness();
    const outside = join(root, "secret.txt");
    writeFileSync(outside, "outside-secret");
    for (const path of [
      "/downloads/%2e%2e/secret.txt",
      "/downloads/..%2Fsecret.txt/stream",
      "/downloads/dQw4w9WgXcQ/stream/..%2Fsecret.txt",
      "/downloads/dQw4w9WgXcQ/subtitles/..%2Fsecret",
      "/downloads/a/b/c/d",
    ]) {
      const res = await call(router, makeReq("GET", path), path);
      expect(res).not.toBeNull();
      expect([400, 404]).toContain(res?.status ?? 0);
      const text = await res?.text();
      expect(text ?? "").not.toContain("outside-secret");
    }
    expect(readFileSync(outside, "utf8")).toBe("outside-secret");
    expect(store.listDownloads()).toEqual([]);
    expect(readdirSync(dir).filter((n) => n !== "queue_state.json")).toEqual([]);
  });
});

describe("routes_downloads quota summary", () => {
  test("reports used/remaining bytes and status counts accurately", async () => {
    const { router, manager, dir, store } = createHarness({ maxBytes: 100 });
    // completed row + media file + subtitle sidecar
    const doneId = vid(1);
    store.upsertDownload({ videoId: doneId, status: "completed", progressPct: 100 });
    writeFileSync(join(dir, `${doneId}.m4a`), "1234567890"); // 10
    writeFileSync(join(dir, `${doneId}.en.vtt`), "12345"); // 5
    // paused row + part file (part not counted in usedBytes)
    const pausedId = vid(2);
    store.upsertDownload({ videoId: pausedId, status: "paused", progressPct: 10 });
    writeFileSync(join(dir, `${pausedId}.m4a.part`), "part-ignored");
    // failed row
    store.upsertDownload({ videoId: vid(3), status: "failed", error: "boom" });
    // active (queued) row
    store.upsertDownload({ videoId: vid(4), status: "queued" });
    // downloading row
    store.upsertDownload({ videoId: vid(5), status: "downloading" });

    const res = await call(router, makeReq("GET", "/downloads"), "/downloads");
    expect(res?.status).toBe(200);
    const body = (await res?.json()) as {
      ok: true;
      downloads: unknown[];
      quota: {
        usedBytes: number;
        maxBytes: number;
        remainingBytes: number;
        activeCount: number;
        pausedCount: number;
        failedCount: number;
        completedCount: number;
      };
    };
    expect(body.downloads).toHaveLength(5);
    expect(body.quota).toEqual({
      usedBytes: 15,
      maxBytes: 100,
      remainingBytes: 85,
      activeCount: 2,
      pausedCount: 1,
      failedCount: 1,
      completedCount: 1,
    });
    expect(manager.getTotalUsedBytes()).toBe(15);
  });
});
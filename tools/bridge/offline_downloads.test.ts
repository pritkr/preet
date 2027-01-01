import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { createLocalStore, type DownloadRecord, type LocalStore, type TrackInput } from "../local_store";
import {
  DEFAULT_MAX_CONCURRENT,
  DEFAULT_OFFLINE_DIR,
  DEFAULT_OFFLINE_MAX_BYTES,
  OFFLINE_QUOTA_ERROR,
  OFFLINE_QUEUE_STATE_FILENAME,
  PROGRESS_THROTTLE_MS,
  VIDEO_ID_RE,
  createOfflineDownloadManager,
  isValidDownloadMediaKind,
  isValidOfflineVideoId,
  isValidSubtitleFormat,
  isValidSubtitleLang,
  isValidVideoQuality,
  sanitizeSubtitleContent,
  subtitleFileName,
  toStoredDownloadRecord,
  writeSubtitleSidecar,
  type OfflineDownloadFn,
  type OfflineDownloadManager,
  type OfflineDownloadManagerOptions,
  type StoredDownloadRecord,
} from "./offline_downloads";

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

function createHarness(options: Partial<OfflineDownloadManagerOptions> = {}) {
  const root = mkdtempSync(join(tmpdir(), "preet-offline-"));
  const dir = join(root, "downloads");
  const store = createLocalStore(":memory:");
  const manager = createOfflineDownloadManager({ store, downloadsDir: dir, ...options });
  cleanups.push(async () => {
    await manager.shutdown();
    store.close();
    rmSync(root, { recursive: true, force: true });
  });
  return { root, dir, store, manager };
}

function createManagerWithOptions(options: Omit<OfflineDownloadManagerOptions, "store">) {
  const root = mkdtempSync(join(tmpdir(), "preet-offline-opts-"));
  const store = createLocalStore(":memory:");
  const manager = createOfflineDownloadManager({ store, ...options });
  cleanups.push(async () => {
    await manager.shutdown();
    store.close();
    rmSync(root, { recursive: true, force: true });
  });
  return { root, store, manager };
}

function makeRecord(overrides: Partial<DownloadRecord> = {}): DownloadRecord {
  return {
    videoId: "dQw4w9WgXcQ",
    title: "Title",
    artist: "Artist",
    album: null,
    thumbnailUrl: null,
    durationMs: null,
    status: "queued",
    progressPct: 0,
    bytesDownloaded: null,
    totalBytes: null,
    localPath: null,
    error: null,
    addedAtMs: 1000,
    updatedAtMs: 2000,
    ...overrides,
  };
}

function seedCompleted(
  store: LocalStore,
  dir: string,
  videoId: string,
  bytes: Uint8Array | string,
  extra: Partial<DownloadRecord> = {},
): string {
  mkdirSync(dir, { recursive: true });
  const filePath = join(dir, `${videoId}.m4a`);
  writeFileSync(filePath, bytes);
  store.upsertDownload({
    videoId,
    title: `Title ${videoId}`,
    artist: "Artist",
    status: "completed",
    progressPct: 100,
    bytesDownloaded: typeof bytes === "string" ? bytes.length : bytes.byteLength,
    totalBytes: typeof bytes === "string" ? bytes.length : bytes.byteLength,
    localPath: filePath,
    ...extra,
  });
  return filePath;
}

describe("constants and validation", () => {
  test("exports expected defaults", () => {
    expect(DEFAULT_OFFLINE_MAX_BYTES).toBe(2 * 1024 * 1024 * 1024);
    expect(DEFAULT_MAX_CONCURRENT).toBe(2);
    expect(DEFAULT_OFFLINE_DIR.endsWith(join(".local", "share", "preet", "downloads"))).toBe(true);
    expect(VIDEO_ID_RE.test("dQw4w9WgXcQ")).toBe(true);
    expect(PROGRESS_THROTTLE_MS).toBe(100);
    expect(OFFLINE_QUOTA_ERROR).toBe("offline storage quota exceeded");
  });

  test("isValidOfflineVideoId accepts strict 11-char ids", () => {
    for (const valid of ["dQw4w9WgXcQ", "abcdefghijk", "a_b-c_D-123", "vid00000001", "-----------"]) {
      expect(isValidOfflineVideoId(valid)).toBe(true);
    }
  });

  test("isValidOfflineVideoId rejects traversal, control chars and non-strings", () => {
    const invalid: unknown[] = [
      "",
      "short",
      "abcdefghijkl",
      "abcdefghijk\n",
      "../abcdefgh",
      "..abcdefghi",
      "abcdefghij/",
      "abcdefghij ",
      "abcdefghij\t",
      "abcdefghijé",
      "abcdefghij.",
      "abcdefghij\u0000",
      "dQw4w9WgXcQ/../../etc",
      null,
      undefined,
      123,
      {},
      ["dQw4w9WgXcQ"],
    ];
    for (const bad of invalid) {
      expect(isValidOfflineVideoId(bad)).toBe(false);
    }
  });

  test("toStoredDownloadRecord maps full row with track fields", () => {
    const row = makeRecord({
      album: "Album",
      thumbnailUrl: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hq.jpg",
      durationMs: 123_456,
      status: "downloading",
      progressPct: 42.5,
      bytesDownloaded: 425,
      totalBytes: 1000,
    });
    expect(toStoredDownloadRecord(row)).toEqual({
      videoId: "dQw4w9WgXcQ",
      track: {
        videoId: "dQw4w9WgXcQ",
        title: "Title",
        artist: "Artist",
        album: "Album",
        artworkUrl: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hq.jpg",
        durationSec: 123.46,
      },
      status: "downloading",
      progressPct: 42.5,
      bytesDownloaded: 425,
      totalBytes: 1000,
      addedAtMs: 1000,
      updatedAtMs: 2000,
    });
  });

  test("toStoredDownloadRecord omits empty optional fields and error when null", () => {
    const record = toStoredDownloadRecord(
      makeRecord({ status: "completed", progressPct: 100, bytesDownloaded: 5, totalBytes: 5, durationMs: 0 }),
    );
    expect(record.track).toEqual({ videoId: "dQw4w9WgXcQ", title: "Title", artist: "Artist" });
    expect("album" in record.track).toBe(false);
    expect("artworkUrl" in record.track).toBe(false);
    expect("durationSec" in record.track).toBe(false);
    expect("error" in record).toBe(false);
    expect(record.bytesDownloaded).toBe(5);
  });

  test("toStoredDownloadRecord includes error and null byte fields are omitted", () => {
    const record = toStoredDownloadRecord(
      makeRecord({ status: "failed", error: "boom", bytesDownloaded: null, totalBytes: null }),
    );
    expect(record.error).toBe("boom");
    expect("bytesDownloaded" in record).toBe(false);
    expect("totalBytes" in record).toBe(false);
    expect(record.status).toBe("failed");
  });
});

describe("construction and directory hygiene", () => {
  test("creates downloadsDir recursively with 0700 mode", () => {
    const root = mkdtempSync(join(tmpdir(), "preet-offline-dir-"));
    const dir = join(root, "nested", "downloads");
    const store = createLocalStore(":memory:");
    const manager = createOfflineDownloadManager({ store, downloadsDir: dir });
    cleanups.push(async () => {
      await manager.shutdown();
      store.close();
      rmSync(root, { recursive: true, force: true });
    });
    expect(existsSync(dir)).toBe(true);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(manager.downloadsDir).toBe(resolve(dir));
  });

  test("removes stale .part files on construction but leaves other files and nested dirs", () => {
    const root = mkdtempSync(join(tmpdir(), "preet-offline-stale-"));
    const dir = join(root, "downloads");
    mkdirSync(join(dir, "sub"), { recursive: true });
    writeFileSync(join(dir, `${vid(1)}.m4a.part`), "stale");
    writeFileSync(join(dir, "random.part"), "stale");
    writeFileSync(join(dir, `${vid(2)}.m4a`), "complete");
    writeFileSync(join(dir, "notes.txt"), "keep");
    writeFileSync(join(dir, "sub", "nested.part"), "keep-nested");
    const outside = join(root, "outside.part");
    writeFileSync(outside, "outside");
    symlinkSync(outside, join(dir, "link.part"));

    const store = createLocalStore(":memory:");
    const manager = createOfflineDownloadManager({ store, downloadsDir: dir });
    cleanups.push(async () => {
      await manager.shutdown();
      store.close();
      rmSync(root, { recursive: true, force: true });
    });

    expect(existsSync(join(dir, `${vid(1)}.m4a.part`))).toBe(false);
    expect(existsSync(join(dir, "random.part"))).toBe(false);
    expect(readFileSync(join(dir, `${vid(2)}.m4a`), "utf8")).toBe("complete");
    expect(readFileSync(join(dir, "notes.txt"), "utf8")).toBe("keep");
    expect(readFileSync(join(dir, "sub", "nested.part"), "utf8")).toBe("keep-nested");
    expect(readFileSync(outside, "utf8")).toBe("outside");
  });

  test("option defaults and env parsing", () => {
    const oldDir = process.env.PREET_OFFLINE_DIR;
    const oldMax = process.env.PREET_OFFLINE_MAX_BYTES;
    try {
      const root = mkdtempSync(join(tmpdir(), "preet-offline-env-"));
      const envDir = join(root, "env-downloads");
      process.env.PREET_OFFLINE_DIR = `  ${envDir}  `;
      process.env.PREET_OFFLINE_MAX_BYTES = "1234";
      const store = createLocalStore(":memory:");
      const manager = createOfflineDownloadManager({ store });
      cleanups.push(async () => {
        await manager.shutdown();
        store.close();
        rmSync(root, { recursive: true, force: true });
      });
      expect(manager.downloadsDir).toBe(resolve(envDir));
      expect(manager.maxBytes).toBe(1234);
      expect(manager.maxConcurrent).toBe(DEFAULT_MAX_CONCURRENT);

      process.env.PREET_OFFLINE_MAX_BYTES = "not-a-number";
      expect(createManagerWithOptions({ downloadsDir: join(root, "d2") }).manager.maxBytes).toBe(
        DEFAULT_OFFLINE_MAX_BYTES,
      );
      process.env.PREET_OFFLINE_MAX_BYTES = "0";
      expect(createManagerWithOptions({ downloadsDir: join(root, "d3") }).manager.maxBytes).toBe(
        DEFAULT_OFFLINE_MAX_BYTES,
      );
      process.env.PREET_OFFLINE_MAX_BYTES = "-5";
      expect(createManagerWithOptions({ downloadsDir: join(root, "d4") }).manager.maxBytes).toBe(
        DEFAULT_OFFLINE_MAX_BYTES,
      );
    } finally {
      if (oldDir === undefined) delete process.env.PREET_OFFLINE_DIR;
      else process.env.PREET_OFFLINE_DIR = oldDir;
      if (oldMax === undefined) delete process.env.PREET_OFFLINE_MAX_BYTES;
      else process.env.PREET_OFFLINE_MAX_BYTES = oldMax;
    }
  });

  test("maxConcurrent is clamped to at least 1 and explicit maxBytes wins", () => {
    const root = mkdtempSync(join(tmpdir(), "preet-offline-clamp-"));
    const zero = createManagerWithOptions({ downloadsDir: join(root, "a"), maxConcurrent: 0, maxBytes: 999 });
    expect(zero.manager.maxConcurrent).toBe(1);
    expect(zero.manager.maxBytes).toBe(999);
    const huge = createManagerWithOptions({ downloadsDir: join(root, "b"), maxConcurrent: 9 });
    expect(huge.manager.maxConcurrent).toBe(9);
  });
});

describe("download lifecycle", () => {
  test("rejects invalid videoId with 400 and writes nothing", () => {
    const { manager, store } = createHarness({
      downloadFn: async () => ({ totalBytes: 1 }),
    });
    const badIds = ["../escape", "short", "abcdefghijk\n", "", "dQw4w9WgXcQ/../x"];
    for (const bad of badIds) {
      const res = manager.startDownload({ videoId: bad, title: "x" });
      expect(res).toEqual({ ok: false, status: 400, error: "invalid videoId" });
    }
    expect(manager.listDownloads()).toEqual([]);
    expect(store.listDownloads()).toEqual([]);
  });

  test("completes a download atomically with 0600 permissions and zero .part leftovers", async () => {
    const payload = "offline-audio-payload-1234567890";
    let seenPartPath = "";
    let seenFinalDuring = false;
    const downloadFn: OfflineDownloadFn = async ({ videoId, quality, partPath, signal, onProgress }) => {
      seenPartPath = partPath;
      expect(quality).toBe("opus");
      expect(partPath).toBe(join(manager.downloadsDir, `${videoId}.m4a.part`));
      expect(signal.aborted).toBe(false);
      seenFinalDuring = existsSync(join(manager.downloadsDir, `${videoId}.m4a`));
      writeFileSync(partPath, Buffer.from(payload));
      onProgress(10, payload.length);
      onProgress(payload.length, payload.length);
      return { totalBytes: payload.length };
    };
    const { manager, dir, store } = createHarness({ downloadFn });
    const id = vid(1);
    const start = manager.startDownload(makeTrack(id), { quality: "opus" });
    expect(start.ok).toBe(true);
    if (start.ok) {
      expect(start.record.videoId).toBe(id);
      expect(start.record.track.title).toBe(`Title ${id}`);
      expect(start.record.status).toBe("queued");
      expect(start.record.progressPct).toBe(0);
    }
    await manager.waitForIdle();

    expect(seenPartPath).toBe(join(dir, `${id}.m4a.part`));
    expect(seenFinalDuring).toBe(false);
    const record = manager.getDownload(id);
    expect(record).not.toBeNull();
    expect(record?.status).toBe("completed");
    expect(record?.progressPct).toBe(100);
    expect(record?.bytesDownloaded).toBe(payload.length);
    expect(record?.totalBytes).toBe(payload.length);
    expect(record?.error).toBeUndefined();

    const finalPath = join(dir, `${id}.m4a`);
    expect(readFileSync(finalPath, "utf8")).toBe(payload);
    expect(statSync(finalPath).mode & 0o777).toBe(0o600);
    expect(existsSync(`${finalPath}.part`)).toBe(false);
    expect(manager.getCompletedFilePath(id)).toBe(resolve(finalPath));
    expect(manager.getTotalUsedBytes()).toBe(payload.length);
    expect(manager.listDownloads()).toHaveLength(1);
    const row = store.getDownload(id);
    expect(row?.localPath).toBe(finalPath);
    expect(row?.status).toBe("completed");
    expect(row?.error).toBeNull();
  });

  test("deduplicates already completed and in-flight downloads", async () => {
    let calls = 0;
    let releaseFirst: (() => void) | null = null;
    let startedFirst: (() => void) | null = null;
    const firstStarted = new Promise<void>((r) => {
      startedFirst = r;
    });
    const downloadFn: OfflineDownloadFn = async ({ partPath, onProgress, videoId }) => {
      calls++;
      if (calls === 1) {
        writeFileSync(partPath, "done-bytes");
        onProgress(10, 10);
        return { totalBytes: 10 };
      }
      writeFileSync(partPath, "pending");
      onProgress(3, 10);
      startedFirst?.();
      await new Promise<void>((resolveRelease) => {
        releaseFirst = resolveRelease;
      });
      if (videoId) {
        // no-op
      }
      return { totalBytes: 7 };
    };
    const { manager } = createHarness({ downloadFn });
    const completedId = vid(1);
    manager.startDownload(makeTrack(completedId));
    await manager.waitForIdle();
    expect(calls).toBe(1);

    const again = manager.startDownload(makeTrack(completedId));
    expect(again.ok).toBe(true);
    if (again.ok) expect(again.record.status).toBe("completed");
    await manager.waitForIdle();
    expect(calls).toBe(1);

    const flightId = vid(2);
    const first = manager.startDownload(makeTrack(flightId));
    expect(first.ok).toBe(true);
    await firstStarted;
    const duplicate = manager.startDownload(makeTrack(flightId));
    expect(duplicate.ok).toBe(true);
    if (duplicate.ok) {
      expect(["queued", "downloading"]).toContain(duplicate.record.status);
    }
    releaseFirst?.();
    await manager.waitForIdle();
    expect(calls).toBe(2);
    expect(manager.getDownload(flightId)?.status).toBe("completed");
  });

  test("bounded concurrency runs at most maxConcurrent jobs at once", async () => {
    let running = 0;
    let peak = 0;
    const started: string[] = [];
    const releases: Array<() => void> = [];
    const downloadFn: OfflineDownloadFn = async ({ videoId, partPath, onProgress }) => {
      running++;
      peak = Math.max(peak, running);
      writeFileSync(partPath, Buffer.from(`data-${videoId}`));
      onProgress(15, 15);
      started.push(videoId);
      await new Promise<void>((resolveRelease) => releases.push(resolveRelease));
      running--;
      return { totalBytes: 15 };
    };
    const { manager, dir } = createHarness({ downloadFn, maxConcurrent: 2 });
    const ids = [vid(1), vid(2), vid(3), vid(4)];
    for (const id of ids) {
      expect(manager.startDownload(makeTrack(id)).ok).toBe(true);
    }
    await waitFor(() => started.length === 2);
    expect(peak).toBe(2);
    expect(running).toBe(2);
    expect(existsSync(join(dir, `${ids[2]}.m4a.part`))).toBe(false);

    releases.shift()?.();
    await waitFor(() => started.length === 3);
    releases.shift()?.();
    await waitFor(() => started.length === 4);
    expect(peak).toBe(2);

    while (releases.length > 0) releases.shift()?.();
    await manager.waitForIdle();
    expect(peak).toBe(2);
    for (const id of ids) {
      expect(manager.getDownload(id)?.status).toBe("completed");
      expect(existsSync(join(dir, `${id}.m4a`))).toBe(true);
      expect(existsSync(join(dir, `${id}.m4a.part`))).toBe(false);
    }
  });

  test("progress updates are throttled to one write per window and completion is final", async () => {
    const updates: Array<{ videoId: string; status?: string; progressPct?: number | null }> = [];
    const root = mkdtempSync(join(tmpdir(), "preet-offline-throttle-"));
    const dir = join(root, "downloads");
    const store = createLocalStore(":memory:");
    const wrapped: LocalStore = {
      ...store,
      updateDownloadStatus(videoId, update) {
        updates.push({ videoId, status: update.status, progressPct: update.progressPct });
        return store.updateDownloadStatus(videoId, update);
      },
    };
    const downloadFn: OfflineDownloadFn = async ({ partPath, onProgress }) => {
      writeFileSync(partPath, "0123456789abcdefghij");
      for (let i = 1; i <= 20; i++) {
        onProgress(i, 20);
      }
      return { totalBytes: 20 };
    };
    const manager = createOfflineDownloadManager({ store: wrapped, downloadsDir: dir, downloadFn });
    cleanups.push(async () => {
      await manager.shutdown();
      store.close();
      rmSync(root, { recursive: true, force: true });
    });
    const id = vid(1);
    manager.startDownload(makeTrack(id));
    await manager.waitForIdle();
    const downloading = updates.filter(
      (u) => u.videoId === id && u.status === "downloading" && (u.progressPct ?? 0) > 0,
    );
    // first progress (1,20) flushes immediately, rapid synchronous updates share one ms bucket,
    // and hitting total triggers the final pre-completion flush
    expect(downloading.length).toBeGreaterThanOrEqual(1);
    expect(downloading.length).toBeLessThanOrEqual(2);
    const completed = updates.filter((u) => u.videoId === id && u.status === "completed");
    expect(completed).toHaveLength(1);
    expect(completed[0]?.progressPct).toBe(100);
    expect(manager.getDownload(id)?.status).toBe("completed");
    expect(manager.getDownload(id)?.progressPct).toBe(100);
  });

  test("failure redacts secrets and URLs, removes .part, and allows retry", async () => {
    let attempt = 0;
    const downloadFn: OfflineDownloadFn = async ({ partPath }) => {
      attempt++;
      writeFileSync(partPath, "partial");
      if (attempt === 1) {
        throw new Error(
          "failed https://rr1.googlevideo.com/videoplayback?sig=TOPSECRET&n=abc cookie=SAPISID=SECRETVALUE token=abc123456789012345678901234567890123",
        );
      }
      return { totalBytes: 7 };
    };
    const { manager, dir, store } = createHarness({ downloadFn });
    const id = vid(1);
    manager.startDownload(makeTrack(id));
    await manager.waitForIdle();
    const failed = manager.getDownload(id);
    expect(failed?.status).toBe("failed");
    expect(failed?.error).toBeDefined();
    expect(failed?.error ?? "").not.toContain("TOPSECRET");
    expect(failed?.error ?? "").not.toContain("SECRETVALUE");
    expect(failed?.error ?? "").not.toContain("abc123456789012345678901234567890123");
    expect(failed?.error ?? "").not.toContain("googlevideo");
    expect(existsSync(join(dir, `${id}.m4a.part`))).toBe(false);
    expect(existsSync(join(dir, `${id}.m4a`))).toBe(false);
    expect(manager.getCompletedFilePath(id)).toBeNull();

    manager.startDownload(makeTrack(id));
    await manager.waitForIdle();
    expect(attempt).toBe(2);
    expect(manager.getDownload(id)?.status).toBe("completed");
    expect(store.getDownload(id)?.error).toBeNull();
  });

  test("failure redacts signed URLs, auth headers and query secrets from errors, rows and logs", async () => {
    const logs: string[] = [];
    const failures = [
      "upstream fetch failed: https://rr1---sn-abc.googlevideo.com/videoplayback?expire=1799999999&ei=EISECRETVALUE&ip=203.0.113.9&id=o-IDSECRET123&itag=140&n=NTHROTTLESECRET&sparams=expire,ei,ip,id&sig=SIGSECRETVALUE",
      "upstream fetch failed: https://rr1.googlevideo.com/videoplayback?lsig=LSIGSECRETVALUE&pot=POTSECRETVALUE&c=WEB",
      "Authorization: Bearer BEARERSECRET1234567890; cookie=SAPISID=SAPISIDSECRETVALUE; HSID=HSIDSECRETVALUE",
      "apikey=AIzaSyA1234567890123456789012345678901234 leaked",
    ];
    let attempt = 0;
    const { manager, dir } = createHarness({
      onLog: (msg) => logs.push(msg),
      downloadFn: async ({ partPath }) => {
        writeFileSync(partPath, "partial");
        throw new Error(failures[attempt++] ?? "boom");
      },
    });
    const secretTokens = [
      "EISECRETVALUE",
      "IDSECRET123",
      "NTHROTTLESECRET",
      "SIGSECRETVALUE",
      "LSIGSECRETVALUE",
      "POTSECRETVALUE",
      "BEARERSECRET1234567890",
      "SAPISIDSECRETVALUE",
      "HSIDSECRETVALUE",
      "AIzaSyA1234567890123456789012345678901234",
      "googlevideo",
      "http://",
      "https://",
    ];
    for (let i = 0; i < failures.length; i++) {
      const id = vid(i + 1);
      manager.startDownload(makeTrack(id));
      await manager.waitForIdle();
      const record = manager.getDownload(id);
      expect(record?.status).toBe("failed");
      expect(record?.error).toBeTruthy();
      for (const secret of secretTokens) {
        expect(record?.error ?? "").not.toContain(secret);
      }
      expect(existsSync(join(dir, `${id}.m4a.part`))).toBe(false);
    }
    const logText = logs.join("\n");
    for (const secret of secretTokens) {
      expect(logText).not.toContain(secret);
    }
  });

  test("retry after finish has no lingering active job and returns completed file", async () => {
    const { manager, dir } = createHarness({
      downloadFn: async ({ partPath, onProgress }) => {
        writeFileSync(partPath, "abcdef");
        onProgress(6, 6);
        return { totalBytes: 6 };
      },
    });
    const id = vid(1);
    manager.startDownload(makeTrack(id));
    await manager.waitForIdle();
    const first = manager.getCompletedFilePath(id);
    expect(first).toBe(join(dir, `${id}.m4a`));
    const res = manager.startDownload(makeTrack(id));
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.record.status).toBe("completed");
  });

  test("missing or empty .part is treated as failure, cleaned up, and retryable", async () => {
    let attempt = 0;
    const downloadFn: OfflineDownloadFn = async ({ partPath, onProgress }) => {
      attempt++;
      if (attempt === 1) return { totalBytes: 0 };
      if (attempt === 2) {
        writeFileSync(partPath, "");
        return { totalBytes: 0 };
      }
      writeFileSync(partPath, "final-payload");
      onProgress(13, 13);
      return { totalBytes: 13 };
    };
    const { manager, dir } = createHarness({ downloadFn });
    const id = vid(1);

    manager.startDownload(makeTrack(id));
    await manager.waitForIdle();
    expect(manager.getDownload(id)?.status).toBe("failed");
    expect(manager.getDownload(id)?.error).toBe("download did not produce a file");
    expect(existsSync(join(dir, `${id}.m4a.part`))).toBe(false);
    expect(existsSync(join(dir, `${id}.m4a`))).toBe(false);

    manager.startDownload(makeTrack(id));
    await manager.waitForIdle();
    expect(manager.getDownload(id)?.status).toBe("failed");
    expect(manager.getDownload(id)?.error).toBe("download produced an empty file");
    expect(existsSync(join(dir, `${id}.m4a.part`))).toBe(false);
    expect(existsSync(join(dir, `${id}.m4a`))).toBe(false);

    manager.startDownload(makeTrack(id));
    await manager.waitForIdle();
    expect(attempt).toBe(3);
    expect(manager.getDownload(id)?.status).toBe("completed");
    expect(readFileSync(join(dir, `${id}.m4a`), "utf8")).toBe("final-payload");
    expect(existsSync(join(dir, `${id}.m4a.part`))).toBe(false);
  });
});

describe("quota enforcement", () => {
  test("fails with quota error when progress exceeds maxBytes and deletes .part", async () => {
    const downloadFn: OfflineDownloadFn = async ({ partPath, onProgress }) => {
      writeFileSync(partPath, Buffer.alloc(30, 1));
      onProgress(30, 30);
      return { totalBytes: 30 };
    };
    const { manager, dir } = createHarness({ downloadFn, maxBytes: 20 });
    const id = vid(1);
    const start = manager.startDownload(makeTrack(id));
    expect(start.ok).toBe(true);
    await manager.waitForIdle();
    const record = manager.getDownload(id);
    expect(record?.status).toBe("failed");
    expect(record?.error).toBe(OFFLINE_QUOTA_ERROR);
    expect(existsSync(join(dir, `${id}.m4a.part`))).toBe(false);
    expect(existsSync(join(dir, `${id}.m4a`))).toBe(false);
    expect(manager.getTotalUsedBytes()).toBe(0);
  });

  test("fails with quota error when completed part exceeds maxBytes without progress", async () => {
    const downloadFn: OfflineDownloadFn = async ({ partPath }) => {
      writeFileSync(partPath, Buffer.alloc(30, 2));
      return { totalBytes: 30 };
    };
    const { manager, dir } = createHarness({ downloadFn, maxBytes: 20 });
    const id = vid(1);
    manager.startDownload(makeTrack(id));
    await manager.waitForIdle();
    expect(manager.getDownload(id)?.status).toBe("failed");
    expect(manager.getDownload(id)?.error).toBe(OFFLINE_QUOTA_ERROR);
    expect(existsSync(join(dir, `${id}.m4a`))).toBe(false);
    expect(existsSync(join(dir, `${id}.m4a.part`))).toBe(false);
  });

  test("counts existing completed .m4a files against quota during progress", async () => {
    const downloadFn: OfflineDownloadFn = async ({ partPath, onProgress }) => {
      writeFileSync(partPath, Buffer.alloc(10, 3));
      onProgress(10, 10);
      return { totalBytes: 10 };
    };
    const { manager, dir, store } = createHarness({ downloadFn, maxBytes: 20 });
    const id1 = vid(1);
    manager.startDownload(makeTrack(id1));
    await manager.waitForIdle();
    expect(manager.getDownload(id1)?.status).toBe("completed");
    // First file is 10 bytes (<= 20). Second 10-byte file would bring total to 20 (ok),
    // so pre-seed an extra 5-byte completed file to push it over.
    seedCompleted(store, dir, vid(9), "12345");
    expect(manager.getTotalUsedBytes()).toBe(15);
    const id2 = vid(2);
    const res = manager.startDownload(makeTrack(id2));
    expect(res.ok).toBe(true);
    await manager.waitForIdle();
    expect(manager.getDownload(id2)?.status).toBe("failed");
    expect(manager.getDownload(id2)?.error).toBe(OFFLINE_QUOTA_ERROR);
    expect(existsSync(join(dir, `${id2}.m4a`))).toBe(false);
  });

  test("returns 507 when quota is already exhausted at startDownload", async () => {
    const downloadFn: OfflineDownloadFn = async ({ partPath, onProgress }) => {
      writeFileSync(partPath, "123456789012");
      onProgress(12, 12);
      return { totalBytes: 12 };
    };
    const { manager, dir } = createHarness({ downloadFn, maxBytes: 12 });
    const id1 = vid(1);
    manager.startDownload(makeTrack(id1));
    await manager.waitForIdle();
    expect(manager.getDownload(id1)?.status).toBe("completed");
    expect(manager.getTotalUsedBytes()).toBe(12);
    const id2 = vid(2);
    const res = manager.startDownload(makeTrack(id2));
    expect(res).toEqual({ ok: false, status: 507, error: OFFLINE_QUOTA_ERROR });
    expect(manager.getDownload(id2)).toBeNull();
    expect(existsSync(join(dir, `${id2}.m4a.part`))).toBe(false);
  });

  test("allows a download exactly at maxBytes", async () => {
    const downloadFn: OfflineDownloadFn = async ({ partPath, onProgress }) => {
      writeFileSync(partPath, "12345");
      onProgress(5, 5);
      return { totalBytes: 5 };
    };
    const { manager } = createHarness({ downloadFn, maxBytes: 5 });
    const id = vid(1);
    manager.startDownload(makeTrack(id));
    await manager.waitForIdle();
    expect(manager.getDownload(id)?.status).toBe("completed");
    expect(manager.getTotalUsedBytes()).toBe(5);
  });
});

describe("cancellation and deletion", () => {
  test("cancelAndRemove aborts active job, removes row, .part and final file", async () => {
    let observedAbort = false;
    let signalStarted: (() => void) | null = null;
    const started = new Promise<void>((r) => {
      signalStarted = r;
    });
    const downloadFn: OfflineDownloadFn = async ({ partPath, signal, onProgress }) => {
      writeFileSync(partPath, Buffer.from("partial-data"));
      onProgress(6, 20);
      signalStarted?.();
      await new Promise<void>((_resolve, reject) => {
        if (signal.aborted) {
          observedAbort = true;
          reject(abortError());
          return;
        }
        signal.addEventListener(
          "abort",
          () => {
            observedAbort = true;
            reject(abortError());
          },
          { once: true },
        );
      });
      return { totalBytes: 20 };
    };
    const { manager, dir, store } = createHarness({ downloadFn });
    const id = vid(1);
    expect(manager.startDownload(makeTrack(id)).ok).toBe(true);
    await started;
    expect(manager.getDownload(id)?.status).toBe("downloading");
    expect(existsSync(join(dir, `${id}.m4a.part`))).toBe(true);

    const result = await manager.cancelAndRemove(id);
    expect(result).toEqual({ ok: true, deleted: true });
    expect(observedAbort).toBe(true);
    expect(manager.getDownload(id)).toBeNull();
    expect(store.getDownload(id)).toBeNull();
    expect(existsSync(join(dir, `${id}.m4a.part`))).toBe(false);
    expect(existsSync(join(dir, `${id}.m4a`))).toBe(false);
    await manager.waitForIdle();
    expect(existsSync(join(dir, `${id}.m4a.part`))).toBe(false);
    expect(existsSync(join(dir, `${id}.m4a`))).toBe(false);
  });

  test("cancelAndRemove removes queued pending job without starting it", async () => {
    let releaseFirst: (() => void) | null = null;
    let firstStarted: (() => void) | null = null;
    const startedFirst = new Promise<void>((r) => {
      firstStarted = r;
    });
    const calledIds: string[] = [];
    const downloadFn: OfflineDownloadFn = async ({ videoId, partPath, onProgress }) => {
      calledIds.push(videoId);
      writeFileSync(partPath, "x".repeat(5));
      onProgress(5, 5);
      if (calledIds.length === 1) {
        firstStarted?.();
        await new Promise<void>((resolveRelease) => {
          releaseFirst = resolveRelease;
        });
      }
      return { totalBytes: 5 };
    };
    const { manager, dir, store } = createHarness({ downloadFn, maxConcurrent: 1 });
    const firstId = vid(1);
    const queuedId = vid(2);
    manager.startDownload(makeTrack(firstId));
    manager.startDownload(makeTrack(queuedId));
    await startedFirst;
    expect(manager.getDownload(queuedId)?.status).toBe("queued");
    expect(calledIds).toEqual([firstId]);

    const result = await manager.cancelAndRemove(queuedId);
    expect(result).toEqual({ ok: true, deleted: true });
    expect(manager.getDownload(queuedId)).toBeNull();
    expect(store.getDownload(queuedId)).toBeNull();

    releaseFirst?.();
    await manager.waitForIdle();
    expect(calledIds).toEqual([firstId]);
    expect(existsSync(join(dir, `${queuedId}.m4a.part`))).toBe(false);
    expect(existsSync(join(dir, `${queuedId}.m4a`))).toBe(false);
    expect(manager.getDownload(firstId)?.status).toBe("completed");
  });

  test("cancelAndRemove returns 400 for invalid videoId", async () => {
    const { manager } = createHarness({ downloadFn: async () => ({ totalBytes: 1 }) });
    for (const bad of ["../evil", "", "short", "dQw4w9WgXcQ/../../x"]) {
      expect(await manager.cancelAndRemove(bad)).toEqual({
        ok: false,
        status: 400,
        error: "invalid videoId",
      });
    }
    expect(await manager.cancelAndRemove("dQw4w9WgXcQ")).toEqual({ ok: true, deleted: false });
  });

  test("cancelAndRemove on completed download deletes final file and row", async () => {
    const downloadFn: OfflineDownloadFn = async ({ partPath, onProgress }) => {
      writeFileSync(partPath, "complete-data");
      onProgress(13, 13);
      return { totalBytes: 13 };
    };
    const { manager, dir, store } = createHarness({ downloadFn });
    const id = vid(3);
    manager.startDownload(makeTrack(id));
    await manager.waitForIdle();
    expect(existsSync(join(dir, `${id}.m4a`))).toBe(true);
    const result = await manager.cancelAndRemove(id);
    expect(result).toEqual({ ok: true, deleted: true });
    expect(existsSync(join(dir, `${id}.m4a`))).toBe(false);
    expect(manager.getDownload(id)).toBeNull();
    expect(store.getDownload(id)).toBeNull();
    expect(manager.getTotalUsedBytes()).toBe(0);
  });

  test("cancelAndRemove cleans orphan files with no DB row", async () => {
    const { manager, dir } = createHarness({ downloadFn: async () => ({ totalBytes: 1 }) });
    mkdirSync(dir, { recursive: true });
    const id = vid(4);
    writeFileSync(join(dir, `${id}.m4a`), "orphan");
    writeFileSync(join(dir, `${id}.m4a.part`), "orphan-part");
    const result = await manager.cancelAndRemove(id);
    expect(result).toEqual({ ok: true, deleted: true });
    expect(existsSync(join(dir, `${id}.m4a`))).toBe(false);
    expect(existsSync(join(dir, `${id}.m4a.part`))).toBe(false);
  });

  test("job that resolves after cancellation does not rename or resurrect row", async () => {
    let release: (() => void) | null = null;
    let startedResolve: (() => void) | null = null;
    const started = new Promise<void>((r) => {
      startedResolve = r;
    });
    // Pathological downloadFn that ignores AbortSignal and later resolves successfully.
    const downloadFn: OfflineDownloadFn = async ({ partPath, onProgress }) => {
      writeFileSync(partPath, "late-bytes");
      onProgress(10, 10);
      startedResolve?.();
      await new Promise<void>((resolveLate) => {
        release = resolveLate;
      });
      return { totalBytes: 10 };
    };
    const { manager, dir, store } = createHarness({ downloadFn });
    const id = vid(5);
    manager.startDownload(makeTrack(id));
    await started;
    const cancelPromise = manager.cancelAndRemove(id);
    release?.();
    const result = await cancelPromise;
    expect(result.ok).toBe(true);
    await manager.waitForIdle();
    expect(manager.getDownload(id)).toBeNull();
    expect(store.getDownload(id)).toBeNull();
    expect(existsSync(join(dir, `${id}.m4a`))).toBe(false);
    expect(existsSync(join(dir, `${id}.m4a.part`))).toBe(false);
  });
});

describe("completed file lookup", () => {
  test("returns null for invalid ids, non-completed rows, and missing/empty files", () => {
    const { manager, dir, store } = createHarness({ downloadFn: async () => ({ totalBytes: 1 }) });
    for (const bad of ["../etc/passwd", "short", "", "dQw4w9WgXcQ/../x"]) {
      expect(manager.getCompletedFilePath(bad)).toBeNull();
    }
    const walrus = "dQw4w9WgXcQ";
    store.upsertDownload({ videoId: walrus, status: "queued" });
    writeFileSync(join(dir, `${walrus}.m4a`), "present");
    expect(manager.getCompletedFilePath(walrus)).toBeNull();

    const missing = "aaaaaaaaaaa";
    store.upsertDownload({ videoId: missing, status: "completed" });
    expect(manager.getCompletedFilePath(missing)).toBeNull();

    const empty = "bbbbbbbbbbb";
    writeFileSync(join(dir, `${empty}.m4a`), "");
    store.upsertDownload({ videoId: empty, status: "completed", localPath: join(dir, `${empty}.m4a`) });
    expect(manager.getCompletedFilePath(empty)).toBeNull();
  });

  test("ignores forged localPath pointing outside downloadsDir", () => {
    const { root, manager, dir, store } = createHarness({
      downloadFn: async () => ({ totalBytes: 1 }),
    });
    const id = "ccccccccccc";
    const outside = join(root, "outside.m4a");
    writeFileSync(outside, "outside-data");
    store.upsertDownload({ videoId: id, status: "completed", localPath: outside });
    expect(manager.getCompletedFilePath(id)).toBeNull();

    const inside = join(dir, `${id}.m4a`);
    writeFileSync(inside, "inside-data");
    store.upsertDownload({ videoId: id, status: "completed", localPath: outside });
    expect(manager.getCompletedFilePath(id)).toBe(resolve(inside));
  });

  test("getDownload rejects invalid ids and returns null for missing rows", () => {
    const { manager, store } = createHarness({ downloadFn: async () => ({ totalBytes: 1 }) });
    expect(manager.getDownload("../bad")).toBeNull();
    expect(manager.getDownload("dQw4w9WgXcQ")).toBeNull();
    store.upsertDownload({
      videoId: "dQw4w9WgXcQ",
      title: "Song",
      artist: "Person",
      status: "queued",
      progressPct: 10,
    });
    const record = manager.getDownload("dQw4w9WgXcQ");
    expect(record?.videoId).toBe("dQw4w9WgXcQ");
    expect(record?.status).toBe("queued");
  });
});

describe("serveDownloadStream", () => {
  const streamId = "dQw4w9WgXcQ";
  const bodyText = "0123456789";
  const streamUrl = "http://127.0.0.1:18923/downloads/dQw4w9WgXcQ/stream";

  function streamRequest(init: { method?: string; range?: string } = {}): Request {
    const headers: Record<string, string> = {};
    if (init.range !== undefined) headers.Range = init.range;
    return new Request(streamUrl, { method: init.method ?? "GET", headers });
  }

  test("serves full file with offline headers on GET", async () => {
    const { manager, dir, store } = createHarness({ downloadFn: async () => ({ totalBytes: 1 }) });
    seedCompleted(store, dir, streamId, bodyText);
    const res = manager.serveDownloadStream(streamRequest(), streamId);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-length")).toBe("10");
    expect(res.headers.get("accept-ranges")).toBe("bytes");
    expect(res.headers.get("content-type")).toBe("audio/mp4");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-preet-source")).toBe("offline");
    expect(res.headers.get("content-range")).toBeNull();
    expect(await res.text()).toBe(bodyText);
  });

  test("supports closed, open-ended, suffix and clamped Ranges with 206", async () => {
    const { manager, dir, store } = createHarness({ downloadFn: async () => ({ totalBytes: 1 }) });
    seedCompleted(store, dir, streamId, bodyText);

    const cases: Array<{ range: string; text: string; contentRange: string; length: string }> = [
      { range: "bytes=0-3", text: "0123", contentRange: "bytes 0-3/10", length: "4" },
      { range: "bytes=4-", text: "456789", contentRange: "bytes 4-9/10", length: "6" },
      { range: "bytes=-3", text: "789", contentRange: "bytes 7-9/10", length: "3" },
      { range: "bytes=-20", text: bodyText, contentRange: "bytes 0-9/10", length: "10" },
      { range: "bytes=8-99", text: "89", contentRange: "bytes 8-9/10", length: "2" },
      { range: "BYTES=2-2", text: "2", contentRange: "bytes 2-2/10", length: "1" },
    ];
    for (const c of cases) {
      const res = manager.serveDownloadStream(streamRequest({ range: c.range }), streamId);
      expect(res.status).toBe(206);
      expect(res.headers.get("content-range")).toBe(c.contentRange);
      expect(res.headers.get("content-length")).toBe(c.length);
      expect(res.headers.get("accept-ranges")).toBe("bytes");
      expect(res.headers.get("content-type")).toBe("audio/mp4");
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("x-preet-source")).toBe("offline");
      expect(await res.text()).toBe(c.text);
    }
  });

  test("returns 416 with Content-Range for malformed or out-of-range Ranges", async () => {
    const { manager, dir, store } = createHarness({ downloadFn: async () => ({ totalBytes: 1 }) });
    seedCompleted(store, dir, streamId, bodyText);
    const badRanges = [
      "bytes=10-",
      "bytes=10-12",
      "bytes=5-2",
      "bytes=abc",
      "bytes=abc-def",
      "bytes=-",
      "bytes=0-1,4-5",
      "items=0-1",
      "bytes=-0",
      "bytes=0",
    ];
    for (const range of badRanges) {
      const res = manager.serveDownloadStream(streamRequest({ range }), streamId);
      expect(res.status).toBe(416);
      expect(res.headers.get("content-range")).toBe("bytes */10");
    }
  });

  test("HEAD returns headers with null body for full and ranged requests", async () => {
    const { manager, dir, store } = createHarness({ downloadFn: async () => ({ totalBytes: 1 }) });
    seedCompleted(store, dir, streamId, bodyText);
    const full = manager.serveDownloadStream(streamRequest({ method: "HEAD" }), streamId);
    expect(full.status).toBe(200);
    expect(full.body).toBeNull();
    expect(full.headers.get("content-length")).toBe("10");
    expect(full.headers.get("accept-ranges")).toBe("bytes");
    expect(full.headers.get("x-preet-source")).toBe("offline");

    const ranged = manager.serveDownloadStream(
      streamRequest({ method: "HEAD", range: "bytes=2-4" }),
      streamId,
    );
    expect(ranged.status).toBe(206);
    expect(ranged.body).toBeNull();
    expect(ranged.headers.get("content-range")).toBe("bytes 2-4/10");
    expect(ranged.headers.get("content-length")).toBe("3");
  });

  test("returns 400 JSON for invalid videoId and 404 for missing downloads", async () => {
    const { manager, dir, store } = createHarness({ downloadFn: async () => ({ totalBytes: 1 }) });
    const bad = manager.serveDownloadStream(
      new Request("http://127.0.0.1/x"),
      "../etc/passwd",
    );
    expect(bad.status).toBe(400);
    expect(bad.headers.get("content-type") ?? "").toContain("application/json");
    expect(await bad.json()).toEqual({ ok: false, error: "invalid videoId" });

    const missing = manager.serveDownloadStream(
      new Request("http://127.0.0.1/x"),
      "dQw4w9WgXcQ",
    );
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ ok: false, error: "download not found" });

    // queued row with an existing file must still 404
    const queuedId = "zzzzzzzzzzz";
    writeFileSync(join(dir, `${queuedId}.m4a`), "partial");
    store.upsertDownload({ videoId: queuedId, status: "queued" });
    const queued = manager.serveDownloadStream(
      new Request("http://127.0.0.1/x"),
      queuedId,
    );
    expect(queued.status).toBe(404);

    // completed row with file removed must 404
    const completedId = "yyyyyyyyyyy";
    const filePath = seedCompleted(store, dir, completedId, "hello");
    rmSync(filePath);
    const deletedFile = manager.serveDownloadStream(
      new Request("http://127.0.0.1/x"),
      completedId,
    );
    expect(deletedFile.status).toBe(404);
  });
});

describe("usage accounting, shutdown and default downloadFn", () => {
  test("getTotalUsedBytes sums only .m4a files directly in downloadsDir", () => {
    const { manager, dir } = createHarness({ downloadFn: async () => ({ totalBytes: 1 }) });
    writeFileSync(join(dir, "aaaaaaaaaaa.m4a"), "12345");
    writeFileSync(join(dir, "bbbbbbbbbbb.m4a"), "1234567");
    writeFileSync(join(dir, "ccccccccccc.m4a.part"), "ignored");
    writeFileSync(join(dir, "notes.txt"), "ignored");
    mkdirSync(join(dir, "sub.m4a"), { recursive: true });
    writeFileSync(join(dir, "sub.m4a", "nested.m4a"), "ignored");
    expect(manager.getTotalUsedBytes()).toBe(12);
  });

  test("shutdown aborts active jobs, clears queue, and removes .part files", async () => {
    const abortedIds = new Set<string>();
    const startedIds = new Set<string>();
    const downloadFn: OfflineDownloadFn = async ({ videoId, partPath, signal, onProgress }) => {
      writeFileSync(partPath, Buffer.from("pending-part"));
      onProgress(6, 30);
      startedIds.add(videoId);
      await new Promise<void>((_resolve, reject) => {
        if (signal.aborted) {
          abortedIds.add(videoId);
          reject(abortError());
          return;
        }
        signal.addEventListener(
          "abort",
          () => {
            abortedIds.add(videoId);
            reject(abortError());
          },
          { once: true },
        );
      });
      return { totalBytes: 30 };
    };
    const { manager, dir, store } = createHarness({ downloadFn, maxConcurrent: 2 });
    const ids = [vid(1), vid(2), vid(3)];
    for (const id of ids) manager.startDownload(makeTrack(id));
    await waitFor(() => startedIds.size === 2);
    expect(manager.getDownload(ids[2])?.status).toBe("queued");

    await manager.shutdown();
    expect(abortedIds.size).toBe(2);
    const leftoverParts = readdirSync(dir).filter((name) => name.endsWith(".part"));
    expect(leftoverParts).toEqual([]);
    expect(manager.getDownload(ids[0])?.status).toBe("failed");
    expect(manager.getDownload(ids[1])?.status).toBe("failed");
    expect(manager.getDownload(ids[2])?.status).toBe("failed");
    expect(store.listDownloads().filter((row) => row.status === "downloading")).toEqual([]);

    await manager.waitForIdle();
    expect(manager.startDownload(makeTrack(vid(4)))).toEqual({
      ok: false,
      status: 409,
      error: "download manager is shut down",
    });
  });

  test("default downloadFn rejects non-allowlisted stream URLs without network access", async () => {
    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls++;
      throw new Error("network should not be reached");
    }) as unknown as typeof fetch;
    const root = mkdtempSync(join(tmpdir(), "preet-offline-default-"));
    const dir = join(root, "downloads");
    const store = createLocalStore(":memory:");
    const manager = createOfflineDownloadManager({ store, downloadsDir: dir });
    const cleanup = async () => {
      await manager.shutdown();
      store.close();
      rmSync(root, { recursive: true, force: true });
      globalThis.fetch = originalFetch;
    };
    try {
      const urls = [
        "http://rr1.googlevideo.com/videoplayback?id=1",
        "https://evil.example.com/audio.m4a",
        "https://127.0.0.1/audio.m4a",
        "https://rr1.googlevideo.com:8443/videoplayback",
        "https://user:pass@rr1.googlevideo.com/videoplayback",
      ];
      let n = 1;
      for (const url of urls) {
        const id = vid(n++);
        const res = manager.startDownload(makeTrack(id), { streamUrl: url });
        expect(res.ok).toBe(true);
        await manager.waitForIdle();
        const record = manager.getDownload(id);
        expect(record?.status).toBe("failed");
        expect(record?.error ?? "").toContain("stream url rejected");
        expect(record?.error ?? "").not.toContain("evil.example.com");
        expect(existsSync(join(dir, `${id}.m4a.part`))).toBe(false);
      }
      expect(fetchCalls).toBe(0);
    } finally {
      await cleanup();
    }
  });

  test("default downloadFn streams a validated streamUrl in chunks into .part", async () => {
    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;
    let seenUrl = "";
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      fetchCalls++;
      seenUrl = String(input);
      expect(init?.redirect).toBe("manual");
      const chunks = [new Uint8Array([1, 2, 3]), new Uint8Array([4, 5])];
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          for (const chunk of chunks) controller.enqueue(chunk);
          controller.close();
        },
      });
      return new Response(body, {
        status: 200,
        headers: { "Content-Length": "5", "Content-Type": "audio/mp4" },
      });
    }) as unknown as typeof fetch;
    const root = mkdtempSync(join(tmpdir(), "preet-offline-stream-"));
    const dir = join(root, "downloads");
    const store = createLocalStore(":memory:");
    const manager = createOfflineDownloadManager({ store, downloadsDir: dir });
    const cleanup = async () => {
      await manager.shutdown();
      store.close();
      rmSync(root, { recursive: true, force: true });
      globalThis.fetch = originalFetch;
    };
    try {
      const id = vid(1);
      const res = manager.startDownload(makeTrack(id), {
        streamUrl: "https://rr1.googlevideo.com/videoplayback?id=1&itag=140",
        quality: "high",
      });
      expect(res.ok).toBe(true);
      await manager.waitForIdle();
      const record = manager.getDownload(id);
      expect(record?.status).toBe("completed");
      expect(record?.bytesDownloaded).toBe(5);
      expect(record?.totalBytes).toBe(5);
      expect(fetchCalls).toBe(1);
      expect(seenUrl).toBe("https://rr1.googlevideo.com/videoplayback?id=1&itag=140");
      const finalPath = join(dir, `${id}.m4a`);
      expect(Array.from(readFileSync(finalPath))).toEqual([1, 2, 3, 4, 5]);
      expect(statSync(finalPath).mode & 0o777).toBe(0o600);
      expect(existsSync(`${finalPath}.part`)).toBe(false);
    } finally {
      await cleanup();
    }
  });

  test("default downloadFn creates .part with 0600 permissions while streaming and final 0600", async () => {
    const originalFetch = globalThis.fetch;
    const root = mkdtempSync(join(tmpdir(), "preet-offline-part-mode-"));
    const dir = join(root, "downloads");
    const store = createLocalStore(":memory:");
    const id = vid(1);
    let partExistsDuringStream = false;
    let partModeDuring = -1;
    let pulls = 0;
    globalThis.fetch = (async () => {
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          pulls++;
          if (pulls === 1) {
            controller.enqueue(new Uint8Array([1]));
            return;
          }
          const partFile = join(dir, `${id}.m4a.part`);
          if (existsSync(partFile)) {
            partExistsDuringStream = true;
            partModeDuring = statSync(partFile).mode & 0o777;
          }
          controller.enqueue(new Uint8Array([2, 3]));
          controller.close();
        },
      });
      return new Response(body, {
        status: 200,
        headers: { "Content-Length": "3", "Content-Type": "audio/mp4" },
      });
    }) as unknown as typeof fetch;
    const manager = createOfflineDownloadManager({ store, downloadsDir: dir });
    const cleanup = async () => {
      await manager.shutdown();
      store.close();
      rmSync(root, { recursive: true, force: true });
      globalThis.fetch = originalFetch;
    };
    try {
      manager.startDownload(makeTrack(id), {
        streamUrl: "https://rr1.googlevideo.com/videoplayback?id=1&itag=140",
      });
      await manager.waitForIdle();
      expect(partExistsDuringStream).toBe(true);
      expect(partModeDuring).toBe(0o600);
      const finalPath = join(dir, `${id}.m4a`);
      expect(manager.getDownload(id)?.status).toBe("completed");
      expect(statSync(finalPath).mode & 0o777).toBe(0o600);
      expect(statSync(dir).mode & 0o777).toBe(0o700);
    } finally {
      await cleanup();
    }
  });

  test("default downloadFn reports HTTP failures as redacted errors", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response("nope", { status: 503, headers: { "Content-Type": "text/plain" } })) as unknown as typeof fetch;
    const root = mkdtempSync(join(tmpdir(), "preet-offline-500-"));
    const dir = join(root, "downloads");
    const store = createLocalStore(":memory:");
    const manager = createOfflineDownloadManager({ store, downloadsDir: dir });
    const cleanup = async () => {
      await manager.shutdown();
      store.close();
      rmSync(root, { recursive: true, force: true });
      globalThis.fetch = originalFetch;
    };
    try {
      const id = vid(1);
      manager.startDownload(makeTrack(id), {
        streamUrl: "https://rr1.googlevideo.com/videoplayback?id=1",
      });
      await manager.waitForIdle();
      expect(manager.getDownload(id)?.status).toBe("failed");
      expect(manager.getDownload(id)?.error).toContain("HTTP 503");
      expect(existsSync(join(dir, `${id}.m4a.part`))).toBe(false);
    } finally {
      await cleanup();
    }
  });

  test("default downloadFn fetches nothing when streamUrl redirect is attempted", async () => {
    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls++;
      return new Response(null, { status: 302, headers: { Location: "https://evil.example.com/x" } });
    }) as unknown as typeof fetch;
    const root = mkdtempSync(join(tmpdir(), "preet-offline-redirect-"));
    const dir = join(root, "downloads");
    const store = createLocalStore(":memory:");
    const manager = createOfflineDownloadManager({ store, downloadsDir: dir });
    const cleanup = async () => {
      await manager.shutdown();
      store.close();
      rmSync(root, { recursive: true, force: true });
      globalThis.fetch = originalFetch;
    };
    try {
      const id = vid(1);
      manager.startDownload(makeTrack(id), {
        streamUrl: "https://rr1.googlevideo.com/videoplayback?id=1",
      });
      await manager.waitForIdle();
      expect(fetchCalls).toBe(1);
      expect(manager.getDownload(id)?.status).toBe("failed");
      expect(manager.getDownload(id)?.error).toContain("HTTP 302");
    } finally {
      await cleanup();
    }
  });
});

describe("quota edge cases", () => {
  test("rejects a queued job when an earlier completion consumes the remaining quota", async () => {
    let releaseFirst: (() => void) | null = null;
    let firstStartedResolve: (() => void) | null = null;
    const firstStarted = new Promise<void>((r) => {
      firstStartedResolve = r;
    });
    const called: string[] = [];
    const firstId = vid(1);
    const queuedId = vid(2);
    const downloadFn: OfflineDownloadFn = async ({ videoId, partPath, onProgress }) => {
      called.push(videoId);
      writeFileSync(partPath, "0123456789");
      if (videoId === firstId) {
        onProgress(5, 10);
        firstStartedResolve?.();
        await new Promise<void>((resolveRelease) => {
          releaseFirst = resolveRelease;
        });
        onProgress(10, 10);
      } else {
        onProgress(10, 10);
      }
      return { totalBytes: 10 };
    };
    const { manager, dir } = createHarness({ downloadFn, maxBytes: 10, maxConcurrent: 1 });
    expect(manager.startDownload(makeTrack(firstId)).ok).toBe(true);
    await firstStarted;
    expect(manager.startDownload(makeTrack(queuedId)).ok).toBe(true);
    expect(manager.getDownload(queuedId)?.status).toBe("queued");

    releaseFirst?.();
    await manager.waitForIdle();

    expect(manager.getDownload(firstId)?.status).toBe("completed");
    const rejected = manager.getDownload(queuedId);
    expect(rejected?.status).toBe("failed");
    expect(rejected?.error).toBe(OFFLINE_QUOTA_ERROR);
    expect(called).toEqual([firstId]);
    expect(existsSync(join(dir, `${queuedId}.m4a.part`))).toBe(false);
    expect(existsSync(join(dir, `${queuedId}.m4a`))).toBe(false);
    expect(manager.getTotalUsedBytes()).toBe(10);
  });

  test("counts in-flight bytes from concurrent jobs toward the quota", async () => {
    let releaseFirst: (() => void) | null = null;
    let firstProgressResolve: (() => void) | null = null;
    const firstProgress = new Promise<void>((r) => {
      firstProgressResolve = r;
    });
    const firstId = vid(1);
    const secondId = vid(2);
    const downloadFn: OfflineDownloadFn = async ({ videoId, partPath, onProgress }) => {
      writeFileSync(partPath, "123456");
      if (videoId === firstId) {
        onProgress(6, 6);
        firstProgressResolve?.();
        await new Promise<void>((resolveRelease) => {
          releaseFirst = resolveRelease;
        });
        return { totalBytes: 6 };
      }
      onProgress(6, 6);
      return { totalBytes: 6 };
    };
    const { manager, dir } = createHarness({ downloadFn, maxBytes: 10, maxConcurrent: 2 });
    expect(manager.startDownload(makeTrack(firstId)).ok).toBe(true);
    await firstProgress;
    expect(manager.startDownload(makeTrack(secondId)).ok).toBe(true);

    await waitFor(() => manager.getDownload(secondId)?.status === "failed");
    expect(manager.getDownload(secondId)?.error).toBe(OFFLINE_QUOTA_ERROR);
    expect(existsSync(join(dir, `${secondId}.m4a.part`))).toBe(false);

    releaseFirst?.();
    await manager.waitForIdle();
    expect(manager.getDownload(firstId)?.status).toBe("completed");
    expect(manager.getDownload(secondId)?.status).toBe("failed");
    expect(manager.getTotalUsedBytes()).toBe(6);
    expect(existsSync(join(dir, `${firstId}.m4a`))).toBe(true);
    expect(existsSync(join(dir, `${secondId}.m4a`))).toBe(false);
  });

  test("deletes a freshly renamed file when existing files push total usage over quota without progress", async () => {
    const existingId = vid(9);
    const id = vid(1);
    const downloadFn: OfflineDownloadFn = async ({ partPath }) => {
      writeFileSync(partPath, "12345");
      return { totalBytes: 5 };
    };
    const { manager, dir, store } = createHarness({ downloadFn, maxBytes: 10 });
    const existingPath = seedCompleted(store, dir, existingId, "12345678");
    expect(manager.getTotalUsedBytes()).toBe(8);

    expect(manager.startDownload(makeTrack(id)).ok).toBe(true);
    await manager.waitForIdle();

    const record = manager.getDownload(id);
    expect(record?.status).toBe("failed");
    expect(record?.error).toBe(OFFLINE_QUOTA_ERROR);
    expect(existsSync(join(dir, `${id}.m4a`))).toBe(false);
    expect(existsSync(join(dir, `${id}.m4a.part`))).toBe(false);
    expect(readFileSync(existingPath, "utf8")).toBe("12345678");
    expect(manager.getTotalUsedBytes()).toBe(8);
  });

  test("releases in-flight quota bytes after a quota failure so a smaller retry succeeds", async () => {
    let attempt = 0;
    const id = vid(1);
    const downloadFn: OfflineDownloadFn = async ({ partPath, onProgress }) => {
      attempt++;
      if (attempt === 1) {
        writeFileSync(partPath, Buffer.alloc(11, 1));
        onProgress(11, 11);
        return { totalBytes: 11 };
      }
      writeFileSync(partPath, "0123456789");
      onProgress(10, 10);
      return { totalBytes: 10 };
    };
    const { manager, dir } = createHarness({ downloadFn, maxBytes: 10 });
    manager.startDownload(makeTrack(id));
    await manager.waitForIdle();
    expect(manager.getDownload(id)?.status).toBe("failed");
    expect(manager.getDownload(id)?.error).toBe(OFFLINE_QUOTA_ERROR);

    const retry = manager.startDownload(makeTrack(id));
    expect(retry.ok).toBe(true);
    await manager.waitForIdle();

    expect(attempt).toBe(2);
    expect(manager.getDownload(id)?.status).toBe("completed");
    expect(manager.getTotalUsedBytes()).toBe(10);
    expect(manager.getCompletedFilePath(id)).toBe(resolve(join(dir, `${id}.m4a`)));
    expect(existsSync(join(dir, `${id}.m4a.part`))).toBe(false);
  });
});

describe("duplicate start edge cases", () => {
  test("deduplicates repeated queued starts and executes the queued job once", async () => {
    const blockerId = vid(1);
    const queuedId = vid(2);
    let releaseBlocker: (() => void) | null = null;
    let blockerStartedResolve: (() => void) | null = null;
    const blockerStarted = new Promise<void>((r) => {
      blockerStartedResolve = r;
    });
    const calls: string[] = [];
    const downloadFn: OfflineDownloadFn = async ({ videoId, partPath, onProgress }) => {
      calls.push(videoId);
      writeFileSync(partPath, videoId === queuedId ? "queued-once" : "blocker");
      onProgress(10, 10);
      if (videoId === blockerId) {
        blockerStartedResolve?.();
        await new Promise<void>((resolveRelease) => {
          releaseBlocker = resolveRelease;
        });
      }
      return { totalBytes: 10 };
    };
    const { manager, dir } = createHarness({ downloadFn, maxConcurrent: 1 });
    manager.startDownload(makeTrack(blockerId));
    await blockerStarted;

    const first = manager.startDownload(makeTrack(queuedId), { quality: "low" });
    const second = manager.startDownload(makeTrack(queuedId), { quality: "high" });
    const third = manager.startDownload(makeTrack(queuedId), { quality: "opus" });
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(third.ok).toBe(true);
    if (first.ok && second.ok) {
      expect(second.record.addedAtMs).toBe(first.record.addedAtMs);
    }
    expect(manager.getDownload(queuedId)?.status).toBe("queued");
    expect(manager.listDownloads().filter((row) => row.videoId === queuedId)).toHaveLength(1);

    releaseBlocker?.();
    await manager.waitForIdle();

    expect(calls.filter((videoId) => videoId === queuedId)).toEqual([queuedId]);
    expect(manager.getDownload(queuedId)?.status).toBe("completed");
    expect(readFileSync(join(dir, `${queuedId}.m4a`), "utf8")).toBe("queued-once");
    expect(existsSync(join(dir, `${queuedId}.m4a.part`))).toBe(false);
  });

  test("duplicate start while active preserves the original job and its options", async () => {
    const id = vid(3);
    let calls = 0;
    let release: (() => void) | null = null;
    let startedResolve: (() => void) | null = null;
    const started = new Promise<void>((r) => {
      startedResolve = r;
    });
    const downloadFn: OfflineDownloadFn = async ({ quality, partPath, onProgress }) => {
      calls++;
      expect(quality).toBe("low");
      writeFileSync(partPath, "active-bytes");
      onProgress(5, 12);
      startedResolve?.();
      await new Promise<void>((resolveRelease) => {
        release = resolveRelease;
      });
      return { totalBytes: 12 };
    };
    const { manager } = createHarness({ downloadFn });
    const first = manager.startDownload(makeTrack(id), {
      quality: "low",
      streamUrl: "https://rr1.googlevideo.com/videoplayback?id=1",
    });
    expect(first.ok).toBe(true);
    await started;

    const duplicate = manager.startDownload(
      makeTrack(id, { title: "Overwritten Title", artist: "Overwritten Artist" }),
      { quality: "opus", streamUrl: "https://evil.example.com/audio.m4a" },
    );
    expect(duplicate.ok).toBe(true);
    if (duplicate.ok) {
      expect(duplicate.record.videoId).toBe(id);
      expect(["queued", "downloading"]).toContain(duplicate.record.status);
      expect(duplicate.record.track.title).toBe(`Title ${id}`);
      expect(duplicate.record.track.artist).toBe("Test Artist");
    }

    release?.();
    await manager.waitForIdle();
    expect(calls).toBe(1);
    expect(manager.getDownload(id)?.status).toBe("completed");
    expect(manager.listDownloads().filter((row) => row.videoId === id)).toHaveLength(1);
  });

  test("restarts a completed download when its final file disappeared", async () => {
    const id = vid(4);
    let calls = 0;
    let payload = "first-run";
    const downloadFn: OfflineDownloadFn = async ({ partPath, onProgress }) => {
      calls++;
      writeFileSync(partPath, payload);
      onProgress(payload.length, payload.length);
      return { totalBytes: payload.length };
    };
    const { manager, dir } = createHarness({ downloadFn });
    manager.startDownload(makeTrack(id));
    await manager.waitForIdle();
    expect(calls).toBe(1);
    const finalPath = join(dir, `${id}.m4a`);
    rmSync(finalPath);
    expect(manager.getCompletedFilePath(id)).toBeNull();

    payload = "second-run";
    const restart = manager.startDownload(makeTrack(id));
    expect(restart.ok).toBe(true);
    if (restart.ok) expect(restart.record.status).toBe("queued");
    await manager.waitForIdle();

    expect(calls).toBe(2);
    expect(manager.getDownload(id)?.status).toBe("completed");
    expect(readFileSync(finalPath, "utf8")).toBe("second-run");
    expect(manager.getCompletedFilePath(id)).toBe(resolve(finalPath));
  });
});

describe("cancellation cleanup edge cases", () => {
  test("cancelling one mid-download job leaves a concurrent sibling download intact", async () => {
    const firstId = vid(1);
    const secondId = vid(2);
    let abortObserved = false;
    let releaseSecond: (() => void) | null = null;
    let firstStartedResolve: (() => void) | null = null;
    let secondReadyResolve: (() => void) | null = null;
    const firstStarted = new Promise<void>((r) => {
      firstStartedResolve = r;
    });
    const secondReady = new Promise<void>((r) => {
      secondReadyResolve = r;
    });
    const downloadFn: OfflineDownloadFn = async ({ videoId, partPath, signal, onProgress }) => {
      writeFileSync(partPath, videoId === firstId ? "first-part" : "second-part");
      onProgress(5, 10);
      if (videoId === firstId) {
        firstStartedResolve?.();
        await new Promise<void>((_resolve, reject) => {
          if (signal.aborted) {
            abortObserved = true;
            reject(abortError());
            return;
          }
          signal.addEventListener(
            "abort",
            () => {
              abortObserved = true;
              reject(abortError());
            },
            { once: true },
          );
        });
        return { totalBytes: 5 };
      }
      secondReadyResolve?.();
      await new Promise<void>((resolveRelease) => {
        releaseSecond = resolveRelease;
      });
      return { totalBytes: 5 };
    };
    const { manager, dir } = createHarness({ downloadFn, maxConcurrent: 2 });
    manager.startDownload(makeTrack(firstId));
    manager.startDownload(makeTrack(secondId));
    await Promise.all([firstStarted, secondReady]);

    const canceled = await manager.cancelAndRemove(firstId);
    expect(canceled).toEqual({ ok: true, deleted: true });
    expect(abortObserved).toBe(true);
    expect(manager.getDownload(firstId)).toBeNull();
    expect(existsSync(join(dir, `${firstId}.m4a.part`))).toBe(false);
    expect(existsSync(join(dir, `${firstId}.m4a`))).toBe(false);
    expect(manager.getDownload(secondId)?.status).toBe("downloading");
    expect(existsSync(join(dir, `${secondId}.m4a.part`))).toBe(true);

    releaseSecond?.();
    await manager.waitForIdle();
    expect(manager.getDownload(secondId)?.status).toBe("completed");
    expect(readFileSync(join(dir, `${secondId}.m4a`), "utf8")).toBe("second-part");
    expect(existsSync(join(dir, `${secondId}.m4a.part`))).toBe(false);
    expect(manager.getTotalUsedBytes()).toBe(11);
  });

  test("cancelling a queued job does not block the job queued behind it", async () => {
    const firstId = vid(1);
    const middleId = vid(2);
    const tailId = vid(3);
    let releaseFirst: (() => void) | null = null;
    let firstStartedResolve: (() => void) | null = null;
    const firstStarted = new Promise<void>((r) => {
      firstStartedResolve = r;
    });
    const called: string[] = [];
    const downloadFn: OfflineDownloadFn = async ({ videoId, partPath, onProgress }) => {
      called.push(videoId);
      writeFileSync(partPath, "ok");
      onProgress(2, 2);
      if (videoId === firstId) {
        firstStartedResolve?.();
        await new Promise<void>((resolveRelease) => {
          releaseFirst = resolveRelease;
        });
      }
      return { totalBytes: 2 };
    };
    const { manager, dir } = createHarness({ downloadFn, maxConcurrent: 1 });
    manager.startDownload(makeTrack(firstId));
    await firstStarted;
    manager.startDownload(makeTrack(middleId));
    manager.startDownload(makeTrack(tailId));
    expect(manager.getDownload(middleId)?.status).toBe("queued");
    expect(manager.getDownload(tailId)?.status).toBe("queued");

    const canceled = await manager.cancelAndRemove(middleId);
    expect(canceled).toEqual({ ok: true, deleted: true });
    expect(manager.getDownload(middleId)).toBeNull();

    releaseFirst?.();
    await manager.waitForIdle();
    expect(called).toEqual([firstId, tailId]);
    expect(manager.getDownload(firstId)?.status).toBe("completed");
    expect(manager.getDownload(tailId)?.status).toBe("completed");
    expect(existsSync(join(dir, `${middleId}.m4a`))).toBe(false);
    expect(existsSync(join(dir, `${middleId}.m4a.part`))).toBe(false);
  });

  test("a videoId cancelled mid-download can be started again and completes cleanly", async () => {
    const id = vid(4);
    let attempt = 0;
    let startedResolve: (() => void) | null = null;
    const started = new Promise<void>((r) => {
      startedResolve = r;
    });
    const downloadFn: OfflineDownloadFn = async ({ partPath, signal, onProgress }) => {
      attempt++;
      if (attempt === 1) {
        writeFileSync(partPath, "stale-partial");
        onProgress(13, 40);
        startedResolve?.();
        await new Promise<void>((_resolve, reject) => {
          if (signal.aborted) {
            reject(abortError());
            return;
          }
          signal.addEventListener("abort", () => reject(abortError()), { once: true });
        });
        return { totalBytes: 40 };
      }
      writeFileSync(partPath, "fresh-complete");
      onProgress(14, 14);
      return { totalBytes: 14 };
    };
    const { manager, dir, store } = createHarness({ downloadFn });
    manager.startDownload(makeTrack(id));
    await started;

    const canceled = await manager.cancelAndRemove(id);
    expect(canceled).toEqual({ ok: true, deleted: true });
    expect(manager.getDownload(id)).toBeNull();
    expect(existsSync(join(dir, `${id}.m4a.part`))).toBe(false);

    const restart = manager.startDownload(makeTrack(id));
    expect(restart.ok).toBe(true);
    if (restart.ok) expect(restart.record.status).toBe("queued");
    await manager.waitForIdle();

    expect(attempt).toBe(2);
    expect(manager.getDownload(id)?.status).toBe("completed");
    expect(store.getDownload(id)?.status).toBe("completed");
    expect(readFileSync(join(dir, `${id}.m4a`), "utf8")).toBe("fresh-complete");
    expect(existsSync(join(dir, `${id}.m4a.part`))).toBe(false);
  });
});

describe("path-traversal edge cases", () => {
  test("rejects non-string videoIds with 400 and never touches disk", async () => {
    const nonStringIds: unknown[] = [null, undefined, 0, 123, true, {}, ["dQw4w9WgXcQ"], new String("dQw4w9WgXcQ")];
    const { manager, dir, store } = createHarness({
      downloadFn: async () => ({ totalBytes: 1 }),
    });
    for (const badId of nonStringIds) {
      expect(manager.startDownload({ videoId: badId as string, title: "x" })).toEqual({
        ok: false,
        status: 400,
        error: "invalid videoId",
      });
      expect(await manager.cancelAndRemove(badId as string)).toEqual({
        ok: false,
        status: 400,
        error: "invalid videoId",
      });
      expect(manager.getDownload(badId as string)).toBeNull();
      expect(manager.getCompletedFilePath(badId as string)).toBeNull();
      for (const method of ["GET", "HEAD"] as const) {
        const res = manager.serveDownloadStream(
          new Request("http://127.0.0.1/x", { method, headers: { Range: "bytes=0-1" } }),
          badId as string,
        );
        expect(res.status).toBe(400);
        expect(await res.json()).toEqual({ ok: false, error: "invalid videoId" });
      }
    }
    expect(readdirSync(dir)).toEqual([]);
    expect(store.listDownloads()).toEqual([]);
  });

  test("rejects traversal and encoded traversal ids across every public entrypoint", async () => {
    const traversalIds = [
      "",
      "short",
      "../escape",
      "../../etc/passwd",
      "..\\..\\escape",
      "%2e%2e%2fetc",
      "..%2F..%2Fetc",
      "..%5C..%5Cetc",
      "....//....//",
      "dQw4w9WgXcQ/../x",
      "dQw4w9WgXcQ\\..\\x",
      "abcdefghij.",
      "abcdefghij/",
      "abcdefghij\\",
      "abcdefghij\u0000",
      "abcdefghij\n",
      " dQw4w9WgXcQ",
      "dQw4w9WgXcQ ",
      "..%2f..%2fa",
      "..%2F..%2F..",
    ];
    let downloadCalls = 0;
    const { root, manager, dir, store } = createHarness({
      downloadFn: async () => {
        downloadCalls++;
        return { totalBytes: 1 };
      },
    });
    const outsideFiles = [
      join(root, "escape.m4a"),
      join(root, "escape.m4a.part"),
      join(root, "passwd"),
    ];
    for (const path of outsideFiles) writeFileSync(path, "outside-untouched");

    for (const badId of traversalIds) {
      expect(manager.startDownload(makeTrack(badId))).toEqual({
        ok: false,
        status: 400,
        error: "invalid videoId",
      });
      expect(await manager.cancelAndRemove(badId)).toEqual({
        ok: false,
        status: 400,
        error: "invalid videoId",
      });
      expect(manager.getDownload(badId)).toBeNull();
      expect(manager.getCompletedFilePath(badId)).toBeNull();
      const res = manager.serveDownloadStream(new Request("http://127.0.0.1/x"), badId);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ ok: false, error: "invalid videoId" });
    }

    expect(downloadCalls).toBe(0);
    expect(readdirSync(dir)).toEqual([]);
    expect(store.listDownloads()).toEqual([]);
    for (const path of outsideFiles) {
      expect(readFileSync(path, "utf8")).toBe("outside-untouched");
    }
  });

  test("ignores forged localPath in a prefix-confusable sibling directory", async () => {
    const id = "aaaaaaaaaaa";
    const { root, manager, dir, store } = createHarness({
      downloadFn: async () => ({ totalBytes: 1 }),
    });
    const siblingDir = join(root, "downloads-evil");
    mkdirSync(siblingDir, { recursive: true });
    const forgedPath = join(siblingDir, `${id}.m4a`);
    writeFileSync(forgedPath, "evil-outside");
    store.upsertDownload({
      videoId: id,
      status: "completed",
      progressPct: 100,
      bytesDownloaded: 12,
      totalBytes: 12,
      localPath: forgedPath,
    });

    expect(manager.getCompletedFilePath(id)).toBeNull();
    const blocked = manager.serveDownloadStream(new Request("http://127.0.0.1/x"), id);
    expect(blocked.status).toBe(404);

    const insidePath = join(dir, `${id}.m4a`);
    writeFileSync(insidePath, "safe-inside");
    store.upsertDownload({
      videoId: id,
      status: "completed",
      progressPct: 100,
      bytesDownloaded: 11,
      totalBytes: 11,
      localPath: forgedPath,
    });
    expect(manager.getCompletedFilePath(id)).toBe(resolve(insidePath));
    const served = manager.serveDownloadStream(new Request("http://127.0.0.1/x"), id);
    expect(served.status).toBe(200);
    expect(await served.text()).toBe("safe-inside");
  });
});

describe("stale .part and sidecar cleanup", () => {
  test("removes .part and .m4a.part.* sidecars on startup while sparing other files, nested dirs, and symlinks", () => {
    const root = mkdtempSync(join(tmpdir(), "preet-offline-sidecar-"));
    const dir = join(root, "downloads");
    mkdirSync(join(dir, "nested"), { recursive: true });
    writeFileSync(join(dir, `${vid(1)}.m4a.part`), "stale-part");
    writeFileSync(join(dir, `${vid(1)}.m4a.part.f140`), "stale-ytdlp-sidecar");
    writeFileSync(join(dir, `${vid(2)}.m4a.part.webm`), "stale-webm-sidecar");
    writeFileSync(join(dir, `${vid(3)}.m4a`), "completed-audio");
    writeFileSync(join(dir, "notes.txt"), "keep");
    writeFileSync(join(dir, "nested", `${vid(4)}.m4a.part.f251`), "keep-nested");
    const outside = join(root, "outside.m4a.part.f140");
    writeFileSync(outside, "outside-untouched");
    symlinkSync(outside, join(dir, `${vid(5)}.m4a.part.f140`));

    const store = createLocalStore(":memory:");
    const manager = createOfflineDownloadManager({ store, downloadsDir: dir });
    cleanups.push(async () => {
      await manager.shutdown();
      store.close();
      rmSync(root, { recursive: true, force: true });
    });

    expect(existsSync(join(dir, `${vid(1)}.m4a.part`))).toBe(false);
    expect(existsSync(join(dir, `${vid(1)}.m4a.part.f140`))).toBe(false);
    expect(existsSync(join(dir, `${vid(2)}.m4a.part.webm`))).toBe(false);
    expect(readFileSync(join(dir, `${vid(3)}.m4a`), "utf8")).toBe("completed-audio");
    expect(readFileSync(join(dir, "notes.txt"), "utf8")).toBe("keep");
    expect(readFileSync(join(dir, "nested", `${vid(4)}.m4a.part.f251`), "utf8")).toBe("keep-nested");
    expect(readFileSync(outside, "utf8")).toBe("outside-untouched");
  });

  test("failed download removes both .part and .m4a.part.* sidecars without touching sibling downloads", async () => {
    const idFail = vid(1);
    const idSibling = vid(2);
    const downloadFn: OfflineDownloadFn = async ({ videoId, partPath }) => {
      writeFileSync(partPath, "partial");
      writeFileSync(`${partPath}.f140`, "sidecar-frag");
      writeFileSync(`${partPath}.webm`, "sidecar-webm");
      if (videoId === idFail) {
        throw new Error("boom");
      }
      return { totalBytes: 7 };
    };
    const { manager, dir } = createHarness({ downloadFn, maxConcurrent: 1 });
    // Pre-place an unrelated sibling .part file to verify targeted cleanup
    const siblingPart = join(dir, `${idSibling}.m4a.part`);
    writeFileSync(siblingPart, "sibling-active");

    manager.startDownload(makeTrack(idFail));
    await manager.waitForIdle();

    expect(manager.getDownload(idFail)?.status).toBe("failed");
    expect(existsSync(join(dir, `${idFail}.m4a.part`))).toBe(false);
    expect(existsSync(join(dir, `${idFail}.m4a.part.f140`))).toBe(false);
    expect(existsSync(join(dir, `${idFail}.m4a.part.webm`))).toBe(false);
    expect(readFileSync(siblingPart, "utf8")).toBe("sibling-active");
  });

  test("cancelAndRemove cleans up orphan .m4a.part.* sidecars", async () => {
    const id = vid(9);
    const { manager, dir } = createHarness({ downloadFn: async () => ({ totalBytes: 1 }) });
    writeFileSync(join(dir, `${id}.m4a.part`), "orphan-part");
    writeFileSync(join(dir, `${id}.m4a.part.f140`), "orphan-sidecar");

    const res = await manager.cancelAndRemove(id);
    expect(res).toEqual({ ok: true, deleted: true });
    expect(existsSync(join(dir, `${id}.m4a.part`))).toBe(false);
    expect(existsSync(join(dir, `${id}.m4a.part.f140`))).toBe(false);
  });
});


describe("quota eviction edge cases", () => {
  test("counts orphan .m4a files without DB rows toward quota and unblocks after removal", async () => {
    const id = vid(1);
    const orphanId = vid(9);
    const downloadFn: OfflineDownloadFn = async ({ partPath, onProgress }) => {
      writeFileSync(partPath, "12345");
      onProgress(5, 5);
      return { totalBytes: 5 };
    };
    const { manager, dir } = createHarness({ downloadFn, maxBytes: 10 });
    const orphanPath = join(dir, `${orphanId}.m4a`);
    writeFileSync(orphanPath, "0123456789");

    expect(manager.getDownload(orphanId)).toBeNull();
    expect(manager.getTotalUsedBytes()).toBe(10);
    expect(manager.startDownload(makeTrack(id))).toEqual({
      ok: false,
      status: 507,
      error: OFFLINE_QUOTA_ERROR,
    });
    expect(manager.getDownload(id)).toBeNull();
    expect(existsSync(join(dir, `${id}.m4a.part`))).toBe(false);

    rmSync(orphanPath);
    expect(manager.getTotalUsedBytes()).toBe(0);
    expect(manager.startDownload(makeTrack(id)).ok).toBe(true);
    await manager.waitForIdle();
    expect(manager.getDownload(id)?.status).toBe("completed");
    expect(manager.getTotalUsedBytes()).toBe(5);
  });

  test("mid-progress quota failure aborts the job, evicts its part and sidecars, and preserves completed files", async () => {
    const existingId = vid(9);
    const id = vid(1);
    let abortedSeen = false;
    const downloadFn: OfflineDownloadFn = async ({ partPath, signal, onProgress }) => {
      writeFileSync(partPath, "12345");
      writeFileSync(`${partPath}.f140`, "sidecar");
      signal.addEventListener(
        "abort",
        () => {
          abortedSeen = true;
        },
        { once: true },
      );
      onProgress(5, 5);
      return { totalBytes: 5 };
    };
    const { manager, dir, store } = createHarness({ downloadFn, maxBytes: 10 });
    const existingPath = seedCompleted(store, dir, existingId, "12345678");
    expect(manager.getTotalUsedBytes()).toBe(8);

    expect(manager.startDownload(makeTrack(id)).ok).toBe(true);
    await manager.waitForIdle();

    const record = manager.getDownload(id);
    expect(record?.status).toBe("failed");
    expect(record?.error).toBe(OFFLINE_QUOTA_ERROR);
    expect(abortedSeen).toBe(true);
    expect(existsSync(join(dir, `${id}.m4a.part`))).toBe(false);
    expect(existsSync(join(dir, `${id}.m4a.part.f140`))).toBe(false);
    expect(existsSync(join(dir, `${id}.m4a`))).toBe(false);
    expect(readFileSync(existingPath, "utf8")).toBe("12345678");
    expect(manager.getDownload(existingId)?.status).toBe("completed");
    expect(manager.getTotalUsedBytes()).toBe(8);
  });

  test("returns 507 without enqueueing when an active job's in-flight bytes exhaust the quota", async () => {
    let releaseActive: (() => void) | null = null;
    let activeProgressResolve: (() => void) | null = null;
    const activeProgress = new Promise<void>((r) => {
      activeProgressResolve = r;
    });
    const activeId = vid(1);
    const blockedId = vid(2);
    const calls: string[] = [];
    const downloadFn: OfflineDownloadFn = async ({ videoId, partPath, onProgress }) => {
      calls.push(videoId);
      writeFileSync(partPath, "1234567890");
      if (videoId === activeId) {
        onProgress(10, 10);
        activeProgressResolve?.();
        await new Promise<void>((resolveRelease) => {
          releaseActive = resolveRelease;
        });
      }
      return { totalBytes: 10 };
    };
    const { manager, dir } = createHarness({ downloadFn, maxBytes: 10, maxConcurrent: 1 });
    expect(manager.startDownload(makeTrack(activeId)).ok).toBe(true);
    await activeProgress;

    expect(manager.startDownload(makeTrack(blockedId))).toEqual({
      ok: false,
      status: 507,
      error: OFFLINE_QUOTA_ERROR,
    });
    expect(manager.getDownload(blockedId)).toBeNull();

    releaseActive?.();
    await manager.waitForIdle();
    expect(manager.getDownload(activeId)?.status).toBe("completed");
    expect(calls).toEqual([activeId]);
    expect(manager.getTotalUsedBytes()).toBe(10);
    expect(existsSync(join(dir, `${blockedId}.m4a`))).toBe(false);
    expect(existsSync(join(dir, `${blockedId}.m4a.part`))).toBe(false);
  });
});

describe("duplicate enqueue edge cases", () => {
  test("repeated starts after a failure enqueue a single retry and clear the previous error", async () => {
    const id = vid(1);
    let calls = 0;
    const downloadFn: OfflineDownloadFn = async ({ partPath, onProgress }) => {
      calls++;
      if (calls === 1) {
        writeFileSync(partPath, "x");
        throw new Error("network boom");
      }
      writeFileSync(partPath, "recovered");
      onProgress(9, 9);
      return { totalBytes: 9 };
    };
    const { manager } = createHarness({ downloadFn });
    manager.startDownload(makeTrack(id));
    await manager.waitForIdle();
    expect(manager.getDownload(id)?.status).toBe("failed");
    expect(manager.getDownload(id)?.error).toBe("network boom");

    const first = manager.startDownload(makeTrack(id));
    const second = manager.startDownload(makeTrack(id));
    const third = manager.startDownload(makeTrack(id));
    expect(first.ok && second.ok && third.ok).toBe(true);
    await manager.waitForIdle();

    expect(calls).toBe(2);
    expect(manager.getDownload(id)?.status).toBe("completed");
    expect(manager.getDownload(id)?.error).toBeUndefined();
    expect(manager.listDownloads().filter((row) => row.videoId === id)).toHaveLength(1);
  });

  test("duplicate starts after a completed file disappears schedule a single re-download", async () => {
    const id = vid(2);
    let calls = 0;
    const downloadFn: OfflineDownloadFn = async ({ partPath, onProgress }) => {
      calls++;
      writeFileSync(partPath, "payload");
      onProgress(7, 7);
      return { totalBytes: 7 };
    };
    const { manager, dir } = createHarness({ downloadFn });
    manager.startDownload(makeTrack(id));
    await manager.waitForIdle();
    expect(calls).toBe(1);
    rmSync(join(dir, `${id}.m4a`));

    const first = manager.startDownload(makeTrack(id));
    const second = manager.startDownload(makeTrack(id));
    const third = manager.startDownload(makeTrack(id));
    expect(first.ok && second.ok && third.ok).toBe(true);
    await manager.waitForIdle();

    expect(calls).toBe(2);
    expect(readFileSync(join(dir, `${id}.m4a`), "utf8")).toBe("payload");
    expect(manager.getDownload(id)?.status).toBe("completed");
    expect(manager.listDownloads().filter((row) => row.videoId === id)).toHaveLength(1);
  });

  test("duplicate queued starts do not occupy extra concurrency slots ahead of another track", async () => {
    const blockerId = vid(1);
    const dupId = vid(2);
    const otherId = vid(3);
    let releaseBlocker: (() => void) | null = null;
    let blockerStartedResolve: (() => void) | null = null;
    const blockerStarted = new Promise<void>((r) => {
      blockerStartedResolve = r;
    });
    const calls: string[] = [];
    const downloadFn: OfflineDownloadFn = async ({ videoId, partPath, onProgress }) => {
      calls.push(videoId);
      writeFileSync(partPath, `payload-${videoId}`);
      onProgress(19, 19);
      if (videoId === blockerId) {
        blockerStartedResolve?.();
        await new Promise<void>((resolveRelease) => {
          releaseBlocker = resolveRelease;
        });
      }
      return { totalBytes: 19 };
    };
    const { manager, dir } = createHarness({ downloadFn, maxConcurrent: 1 });
    manager.startDownload(makeTrack(blockerId));
    await blockerStarted;

    expect(manager.startDownload(makeTrack(dupId)).ok).toBe(true);
    expect(manager.startDownload(makeTrack(dupId)).ok).toBe(true);
    expect(manager.startDownload(makeTrack(dupId)).ok).toBe(true);
    expect(manager.startDownload(makeTrack(otherId)).ok).toBe(true);

    releaseBlocker?.();
    await manager.waitForIdle();

    expect(calls).toEqual([blockerId, dupId, otherId]);
    expect(manager.getDownload(dupId)?.status).toBe("completed");
    expect(manager.getDownload(otherId)?.status).toBe("completed");
    expect(readFileSync(join(dir, `${otherId}.m4a`), "utf8")).toBe(`payload-${otherId}`);
    expect(existsSync(join(dir, `${dupId}.m4a.part`))).toBe(false);
  });
});

describe("restart recovery", () => {
  test("recovers completed downloads, stale part leftovers, and quota accounting across restarts", async () => {
    const root = mkdtempSync(join(tmpdir(), "preet-offline-restart-"));
    const dir = join(root, "downloads");
    const dbPath = join(root, "preet.db");
    const doneId = vid(1);
    const staleId = vid(2);
    const blockedId = vid(3);
    let downloadCalls = 0;
    const downloadFn: OfflineDownloadFn = async ({ partPath, onProgress }) => {
      downloadCalls++;
      writeFileSync(partPath, "restart-payload");
      onProgress(15, 15);
      return { totalBytes: 15 };
    };

    const store1 = createLocalStore(dbPath);
    const manager1 = createOfflineDownloadManager({
      store: store1,
      downloadsDir: dir,
      downloadFn,
      maxBytes: 15,
    });
    expect(manager1.startDownload(makeTrack(doneId)).ok).toBe(true);
    await manager1.waitForIdle();
    expect(manager1.getDownload(doneId)?.status).toBe("completed");
    await manager1.shutdown();
    store1.close();

    writeFileSync(join(dir, `${staleId}.m4a.part`), "stale-part");
    writeFileSync(join(dir, `${staleId}.m4a.part.f140`), "stale-sidecar");

    const store2 = createLocalStore(dbPath);
    const manager2 = createOfflineDownloadManager({
      store: store2,
      downloadsDir: dir,
      downloadFn,
      maxBytes: 15,
    });
    cleanups.push(async () => {
      await manager2.shutdown();
      store2.close();
      rmSync(root, { recursive: true, force: true });
    });

    expect(existsSync(join(dir, `${staleId}.m4a.part`))).toBe(false);
    expect(existsSync(join(dir, `${staleId}.m4a.part.f140`))).toBe(false);
    expect(existsSync(join(dir, `${doneId}.m4a`))).toBe(true);
    expect(manager2.getTotalUsedBytes()).toBe(15);
    expect(manager2.listDownloads().map((row) => row.videoId)).toEqual([doneId]);
    expect(manager2.getDownload(doneId)?.status).toBe("completed");
    expect(manager2.getCompletedFilePath(doneId)).toBe(resolve(join(dir, `${doneId}.m4a`)));

    const duplicate = manager2.startDownload(makeTrack(doneId));
    expect(duplicate.ok).toBe(true);
    expect(downloadCalls).toBe(1);
    expect(manager2.startDownload(makeTrack(blockedId))).toEqual({
      ok: false,
      status: 507,
      error: OFFLINE_QUOTA_ERROR,
    });

    const response = manager2.serveDownloadStream(
      new Request(`http://preet.local/downloads/${doneId}`),
      doneId,
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("restart-payload");
  });

  test("recovers a shutdown-interrupted download after restart and retries it to completion", async () => {
    const root = mkdtempSync(join(tmpdir(), "preet-offline-restart-interrupted-"));
    const dir = join(root, "downloads");
    const dbPath = join(root, "preet.db");
    const id = vid(1);
    let startedResolve: (() => void) | null = null;
    const started = new Promise<void>((r) => {
      startedResolve = r;
    });
    const blockingFn: OfflineDownloadFn = async ({ partPath, signal, onProgress }) => {
      writeFileSync(partPath, "partial-before-restart");
      writeFileSync(`${partPath}.f140`, "sidecar");
      onProgress(10, 30);
      startedResolve?.();
      await new Promise<void>((_resolve, reject) => {
        if (signal.aborted) {
          reject(abortError());
          return;
        }
        signal.addEventListener("abort", () => reject(abortError()), { once: true });
      });
      return { totalBytes: 30 };
    };

    const store1 = createLocalStore(dbPath);
    const manager1 = createOfflineDownloadManager({
      store: store1,
      downloadsDir: dir,
      downloadFn: blockingFn,
    });
    expect(manager1.startDownload(makeTrack(id)).ok).toBe(true);
    await started;
    await manager1.shutdown();
    expect(manager1.getDownload(id)?.status).toBe("failed");
    expect(manager1.getDownload(id)?.error).toBe("download aborted");
    store1.close();
    expect(readdirSync(dir).filter((name) => name.includes(".part"))).toEqual([]);

    let retryCalls = 0;
    const retryFn: OfflineDownloadFn = async ({ partPath, onProgress }) => {
      retryCalls++;
      writeFileSync(partPath, "recovered-audio");
      onProgress(15, 15);
      return { totalBytes: 15 };
    };
    const store2 = createLocalStore(dbPath);
    const manager2 = createOfflineDownloadManager({
      store: store2,
      downloadsDir: dir,
      downloadFn: retryFn,
    });
    cleanups.push(async () => {
      await manager2.shutdown();
      store2.close();
      rmSync(root, { recursive: true, force: true });
    });

    expect(manager2.getDownload(id)?.status).toBe("failed");
    expect(manager2.getDownload(id)?.error).toBe("download aborted");
    expect(manager2.getCompletedFilePath(id)).toBeNull();
    expect(manager2.startDownload(makeTrack(id)).ok).toBe(true);
    await manager2.waitForIdle();

    expect(retryCalls).toBe(1);
    expect(manager2.getDownload(id)?.status).toBe("completed");
    expect(manager2.getDownload(id)?.error).toBeUndefined();
    expect(readFileSync(join(dir, `${id}.m4a`), "utf8")).toBe("recovered-audio");
    expect(existsSync(join(dir, `${id}.m4a.part`))).toBe(false);
    expect(manager2.listDownloads().filter((row) => row.videoId === id)).toHaveLength(1);
  });

  test("restarts a completed record whose file was deleted between restarts", async () => {
    const root = mkdtempSync(join(tmpdir(), "preet-offline-restart-missing-"));
    const dir = join(root, "downloads");
    const dbPath = join(root, "preet.db");
    const id = vid(1);
    let payload = "before-restart";
    const downloadFn: OfflineDownloadFn = async ({ partPath, onProgress }) => {
      writeFileSync(partPath, payload);
      onProgress(payload.length, payload.length);
      return { totalBytes: payload.length };
    };

    const store1 = createLocalStore(dbPath);
    const manager1 = createOfflineDownloadManager({
      store: store1,
      downloadsDir: dir,
      downloadFn,
    });
    expect(manager1.startDownload(makeTrack(id)).ok).toBe(true);
    await manager1.waitForIdle();
    expect(manager1.getDownload(id)?.status).toBe("completed");
    await manager1.shutdown();
    store1.close();
    rmSync(join(dir, `${id}.m4a`));

    payload = "after-restart";
    const store2 = createLocalStore(dbPath);
    const manager2 = createOfflineDownloadManager({
      store: store2,
      downloadsDir: dir,
      downloadFn,
    });
    cleanups.push(async () => {
      await manager2.shutdown();
      store2.close();
      rmSync(root, { recursive: true, force: true });
    });

    expect(manager2.getDownload(id)?.status).toBe("completed");
    expect(manager2.getCompletedFilePath(id)).toBeNull();
    const restart = manager2.startDownload(makeTrack(id));
    expect(restart.ok).toBe(true);
    if (restart.ok) expect(restart.record.status).toBe("queued");
    await manager2.waitForIdle();

    expect(manager2.getDownload(id)?.status).toBe("completed");
    expect(readFileSync(join(dir, `${id}.m4a`), "utf8")).toBe("after-restart");
    expect(manager2.getTotalUsedBytes()).toBe("after-restart".length);
  });

  test("removes stale .part file even when downloadFn resolves normally after cancellation", async () => {
    const root = mkdtempSync(join(tmpdir(), "preet-offline-cancel-resolve-"));
    const dir = join(root, "downloads");
    const dbPath = join(root, "preet.db");
    const id = vid(9);
    const store = createLocalStore(dbPath);
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const manager = createOfflineDownloadManager({
      store,
      downloadsDir: dir,
      downloadFn: async ({ partPath }) => {
        await gate;
        writeFileSync(partPath, "late-part-bytes");
        return { totalBytes: "late-part-bytes".length };
      },
    });
    cleanups.push(async () => {
      release();
      await manager.shutdown();
      store.close();
      rmSync(root, { recursive: true, force: true });
    });

    expect(manager.startDownload(makeTrack(id)).ok).toBe(true);
    const cancelPromise = manager.cancelAndRemove(id);
    await Bun.sleep(10);
    release();
    const cancelRes = await cancelPromise;
    expect(cancelRes.ok).toBe(true);
    expect(existsSync(join(dir, `${id}.m4a.part`))).toBe(false);
    expect(existsSync(join(dir, `${id}.m4a`))).toBe(false);
  });
});

describe("multi-stream downloads, subtitles and queue state", () => {
  test("isValidSubtitleLang accepts BCP-47-like tags and rejects traversal", () => {
    for (const valid of ["en", "hi", "eng", "zh-Hans", "pt-BR", "es-419", "EN-us"]) {
      expect(isValidSubtitleLang(valid)).toBe(true);
    }
    const invalid: unknown[] = [
      "",
      "e",
      "english",
      "en_US",
      "en/../",
      "../en",
      "en-US-x",
      " en",
      "en ",
      "en%2F",
      "123",
      "a-b",
      "en-",
      "-en",
      "abcdefghijklmnopq",
      null,
      undefined,
      42,
      {},
      ["en"],
    ];
    for (const bad of invalid) {
      expect(isValidSubtitleLang(bad)).toBe(false);
    }
  });

  test("media kind, video quality and subtitle format guards", () => {
    expect(isValidDownloadMediaKind("audio")).toBe(true);
    expect(isValidDownloadMediaKind("video")).toBe(true);
    for (const bad of ["", "both", "AUDIO", null, undefined, 1]) {
      expect(isValidDownloadMediaKind(bad)).toBe(false);
    }
    for (const quality of ["360p", "480p", "720p", "1080p", "1440p", "2160p"]) {
      expect(isValidVideoQuality(quality)).toBe(true);
    }
    for (const bad of ["240p", "4k", "720", "", null, undefined]) {
      expect(isValidVideoQuality(bad)).toBe(false);
    }
    expect(isValidSubtitleFormat("vtt")).toBe(true);
    expect(isValidSubtitleFormat("srt")).toBe(true);
    for (const bad of ["ass", "txt", "", null, undefined]) {
      expect(isValidSubtitleFormat(bad)).toBe(false);
    }
  });

  test("writeSubtitleSidecar writes 0600 atomic sidecars and rejects invalid inputs", () => {
    const root = mkdtempSync(join(tmpdir(), "preet-offline-subs-"));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const id = "dQw4w9WgXcQ";
    expect(subtitleFileName(id, "en", "vtt")).toBe(`${id}.en.vtt`);
    expect(subtitleFileName(id, "en", "srt")).toBe(`${id}.en.srt`);
    expect(subtitleFileName("../evil", "en", "vtt")).toBeNull();
    expect(subtitleFileName(id, "../en", "vtt")).toBeNull();
    expect(subtitleFileName(id, "en", "ass" as unknown as "vtt")).toBeNull();

    const vttPath = writeSubtitleSidecar(root, id, "en", "vtt", "WEBVTT\n");
    expect(vttPath).toBe(resolve(root, `${id}.en.vtt`));
    expect(statSync(vttPath!).mode & 0o777).toBe(0o600);
    expect(readdirSync(root).filter((name) => name.includes(".part"))).toEqual([]);

    writeSubtitleSidecar(root, id, "en", "vtt", "WEBVTT\n\nupdated\n");
    expect(readFileSync(vttPath!, "utf8")).toContain("updated");
    expect(readdirSync(root).filter((name) => name.includes(".part"))).toEqual([]);

    expect(writeSubtitleSidecar(root, id, "..", "vtt", "x")).toBeNull();
    expect(writeSubtitleSidecar(root, "../evil", "en", "vtt", "x")).toBeNull();
    expect(writeSubtitleSidecar(root, id, "en", "ass" as unknown as "vtt", "x")).toBeNull();
  });

  test("video download with subtitles writes .mp4 + sidecars with metadata and quota", async () => {
    const payload = "video-payload";
    const enSub = "1\n00:00:00,000 --> 00:00:01,000\nhi\n";
    const hiSub = "1\n00:00:00,000 --> 00:00:01,000\nnamaste\n";
    const seen: Array<{
      mediaKind?: string;
      videoQuality?: string;
      subtitleLangs?: readonly string[];
      subtitleFormat?: string;
    }> = [];
    const { dir, manager } = createHarness({
      downloadFn: async (params) => {
        const outDir = dirname(params.partPath);
        seen.push({
          ...(params.mediaKind ? { mediaKind: params.mediaKind } : {}),
          ...(params.videoQuality ? { videoQuality: params.videoQuality } : {}),
          ...(params.subtitleLangs ? { subtitleLangs: params.subtitleLangs } : {}),
          ...(params.subtitleFormat ? { subtitleFormat: params.subtitleFormat } : {}),
        });
        writeFileSync(params.partPath, payload);
        writeSubtitleSidecar(outDir, params.videoId, "en", "srt", enSub);
        writeSubtitleSidecar(outDir, params.videoId, "hi", "srt", hiSub);
        params.onProgress(payload.length, payload.length);
        return { totalBytes: payload.length };
      },
    });
    const id = vid(1);
    const res = manager.startDownload(makeTrack(id), {
      mediaKind: "video",
      videoQuality: "1080p",
      subtitleLangs: ["en", "hi", "en", "../bad", "english"],
      subtitleFormat: "srt",
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.record.mediaKind).toBe("video");
      expect(res.record.videoQuality).toBe("1080p");
      expect(res.record.subtitleLangs).toEqual(["en", "hi"]);
      expect(res.record.subtitleFormat).toBe("srt");
    }
    await manager.waitForIdle();

    expect(seen[0]?.mediaKind).toBe("video");
    expect(seen[0]?.videoQuality).toBe("1080p");
    expect(seen[0]?.subtitleLangs).toEqual(["en", "hi"]);
    expect(seen[0]?.subtitleFormat).toBe("srt");
    expect(existsSync(join(dir, `${id}.mp4`))).toBe(true);
    expect(existsSync(join(dir, `${id}.m4a`))).toBe(false);
    expect(existsSync(join(dir, `${id}.mp4.part`))).toBe(false);
    expect(manager.getCompletedFilePath(id)).toBe(resolve(dir, `${id}.mp4`));

    const record = manager.getDownload(id);
    expect(record?.status).toBe("completed");
    expect(record?.mediaKind).toBe("video");
    expect(record?.videoQuality).toBe("1080p");
    expect(record?.subtitleLangs).toEqual(["en", "hi"]);
    expect(record?.subtitleFormat).toBe("srt");
    expect(record?.subtitlesReady).toBe(true);
    expect(manager.listSubtitleLangs(id)).toEqual(["en", "hi"]);
    expect(manager.listSubtitleLangs("../bad")).toEqual([]);
    expect(manager.getTotalUsedBytes()).toBe(
      payload.length + enSub.length + hiSub.length,
    );

    const stream = manager.serveDownloadStream(
      new Request("http://127.0.0.1/downloads/x/stream"),
      id,
    );
    expect(stream.status).toBe(200);
    expect(stream.headers.get("content-type")).toBe("video/mp4");
    expect(await stream.text()).toBe(payload);
  });

  test("queue_state.json persists job metadata 0600 and restores it on restart", async () => {
    const root = mkdtempSync(join(tmpdir(), "preet-offline-state-"));
    const dir = join(root, "downloads");
    const dbPath = join(root, "preet.db");
    const id = "dQw4w9WgXcQ";
    const store1 = createLocalStore(dbPath);
    const manager1 = createOfflineDownloadManager({
      store: store1,
      downloadsDir: dir,
      downloadFn: async ({ partPath, onProgress, videoId }) => {
        writeFileSync(partPath, "video-bytes");
        writeSubtitleSidecar(dirname(partPath), videoId, "en", "vtt", "WEBVTT\n");
        onProgress(11, 11);
        return { totalBytes: 11 };
      },
    });
    const started = manager1.startDownload(makeTrack(id), {
      mediaKind: "video",
      videoQuality: "720p",
      subtitleLangs: ["en"],
      subtitleFormat: "vtt",
      streamUrl: "https://rr1.googlevideo.com/videoplayback?id=1&sig=SUPERSECRETSIG1234567890",
    });
    expect(started.ok).toBe(true);
    if (started.ok) {
      expect(started.record.mediaKind).toBe("video");
      expect(started.record.videoQuality).toBe("720p");
      expect(started.record.subtitleLangs).toEqual(["en"]);
    }
    await manager1.waitForIdle();

    const statePath = join(dir, OFFLINE_QUEUE_STATE_FILENAME);
    expect(existsSync(statePath)).toBe(true);
    expect(statSync(statePath).mode & 0o777).toBe(0o600);
    const stateText = readFileSync(statePath, "utf8");
    expect(stateText).not.toContain("SUPERSECRETSIG");
    expect(stateText).not.toContain("googlevideo");
    expect(stateText).not.toContain("streamUrl");
    const parsed = JSON.parse(stateText) as { version: number; jobs: Array<Record<string, unknown>> };
    expect(parsed.version).toBe(1);
    expect(parsed.jobs).toEqual([
      {
        videoId: id,
        quality: "high",
        mediaKind: "video",
        videoQuality: "720p",
        subtitleLangs: ["en"],
        subtitleFormat: "vtt",
      },
    ]);

    await manager1.shutdown();
    store1.close();

    const store2 = createLocalStore(dbPath);
    const manager2 = createOfflineDownloadManager({ store: store2, downloadsDir: dir });
    cleanups.push(async () => {
      await manager2.shutdown();
      store2.close();
      rmSync(root, { recursive: true, force: true });
    });

    const restored = manager2.getDownload(id);
    expect(restored?.status).toBe("completed");
    expect(restored?.mediaKind).toBe("video");
    expect(restored?.videoQuality).toBe("720p");
    expect(restored?.subtitleLangs).toEqual(["en"]);
    expect(restored?.subtitleFormat).toBe("vtt");
    expect(restored?.subtitlesReady).toBe(true);
    expect(manager2.getCompletedFilePath(id)).toBe(resolve(dir, `${id}.mp4`));
  });

  test("corrupt queue_state.json is ignored and removed without breaking downloads", async () => {
    const root = mkdtempSync(join(tmpdir(), "preet-offline-badstate-"));
    const dir = join(root, "downloads");
    mkdirSync(dir, { recursive: true });
    const statePath = join(dir, OFFLINE_QUEUE_STATE_FILENAME);
    const corruptPayloads = [
      "{not-json",
      JSON.stringify({ version: 99, jobs: [] }),
      JSON.stringify({ version: 1, jobs: "nope" }),
      JSON.stringify(["nope"]),
      "null",
    ];
    for (const bad of corruptPayloads) {
      writeFileSync(statePath, bad);
      const store = createLocalStore(":memory:");
      const manager = createOfflineDownloadManager({ store, downloadsDir: dir });
      expect(existsSync(statePath)).toBe(false);
      expect(manager.listDownloads()).toEqual([]);
      await manager.shutdown();
      store.close();
    }
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  });

  test("invalid job entries in queue_state.json are filtered and defaults applied", async () => {
    const root = mkdtempSync(join(tmpdir(), "preet-offline-filterstate-"));
    const dir = join(root, "downloads");
    mkdirSync(dir, { recursive: true });
    const store = createLocalStore(":memory:");
    const id = "dQw4w9WgXcQ";
    store.upsertDownload({ videoId: id, title: "T", status: "completed", progressPct: 100 });
    writeFileSync(
      join(dir, OFFLINE_QUEUE_STATE_FILENAME),
      JSON.stringify({
        version: 1,
        jobs: [
          { videoId: "../evil", quality: "high", mediaKind: "audio" },
          "junk",
          {
            videoId: id,
            quality: "bogus",
            mediaKind: "video",
            videoQuality: "8k",
            subtitleLangs: ["en", "../bad", "en", 7],
            subtitleFormat: "ass",
          },
        ],
      }),
    );
    const manager = createOfflineDownloadManager({ store, downloadsDir: dir });
    cleanups.push(async () => {
      await manager.shutdown();
      store.close();
      rmSync(root, { recursive: true, force: true });
    });
    const record = manager.getDownload(id);
    expect(record?.mediaKind).toBe("video");
    expect(record?.videoQuality).toBeUndefined();
    expect(record?.subtitleLangs).toEqual(["en"]);
    expect(record?.subtitleFormat).toBe("vtt");
  });
});
describe("pause, resume, retry, purge and Range resume", () => {
  test("pauseDownload keeps .part and resumeDownload continues with resumeFromBytes", async () => {
    const id = vid(1);
    let attempts = 0;
    let resumeSeen: number | undefined;
    let started!: () => void;
    const startedPromise = new Promise<void>((r) => {
      started = r;
    });
    const { dir, manager, store } = createHarness({
      downloadFn: async ({ partPath, signal, onProgress, resumeFromBytes }) => {
        attempts++;
        if (attempts === 1) {
          writeFileSync(partPath, "hello");
          onProgress(5, 10);
          started();
          await new Promise<void>((_resolve, reject) => {
            signal.addEventListener("abort", () => reject(abortError()), { once: true });
          });
          return { totalBytes: 10 };
        }
        resumeSeen = resumeFromBytes;
        const prior = existsSync(partPath) ? readFileSync(partPath, "utf8") : "";
        writeFileSync(partPath, prior + "world");
        onProgress(prior.length + 5, 10);
        return { totalBytes: 10 };
      },
    });
    const start = manager.startDownload(makeTrack(id), { quality: "medium" });
    expect(start.ok).toBe(true);
    await startedPromise;

    const paused = await manager.pauseDownload(id);
    expect(paused.ok).toBe(true);
    if (paused.ok) {
      expect(paused.record.status).toBe("paused");
      expect(paused.record.bytesDownloaded).toBe(5);
    }
    await manager.waitForIdle();
    expect(existsSync(join(dir, `${id}.m4a.part`))).toBe(true);
    expect(readFileSync(join(dir, `${id}.m4a.part`), "utf8")).toBe("hello");
    expect(store.getDownload(id)?.status).toBe("paused");
    expect(store.getDownload(id)?.bytesDownloaded).toBe(5);

    const pausedAgain = await manager.pauseDownload(id);
    expect(pausedAgain.ok).toBe(true);
    if (pausedAgain.ok) expect(pausedAgain.record.status).toBe("paused");

    const resumed = manager.resumeDownload(id);
    expect(resumed.ok).toBe(true);
    if (resumed.ok) expect(resumed.record.status).toBe("queued");
    await manager.waitForIdle();
    expect(resumeSeen).toBe(5);
    expect(existsSync(join(dir, `${id}.m4a.part`))).toBe(false);
    expect(readFileSync(join(dir, `${id}.m4a`), "utf8")).toBe("helloworld");
    expect(manager.getDownload(id)?.status).toBe("completed");
    expect(attempts).toBe(2);
    const state = JSON.parse(readFileSync(join(dir, OFFLINE_QUEUE_STATE_FILENAME), "utf8")) as {
      jobs: Array<{ quality: string }>;
    };
    expect(state.jobs[0]?.quality).toBe("medium");
  });

  test("pauseDownload on a queued job keeps it paused without touching files", async () => {
    const id1 = vid(1);
    const id2 = vid(2);
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let started!: () => void;
    const startedPromise = new Promise<void>((r) => {
      started = r;
    });
    let attempts = 0;
    const { dir, manager } = createHarness({
      maxConcurrent: 1,
      downloadFn: async ({ partPath, onProgress }) => {
        attempts++;
        if (attempts === 1) {
          started();
          await gate;
        }
        writeFileSync(partPath, `data-${attempts}`);
        onProgress(6, 6);
        return { totalBytes: 6 };
      },
    });
    expect(manager.startDownload(makeTrack(id1)).ok).toBe(true);
    expect(manager.startDownload(makeTrack(id2)).ok).toBe(true);
    await startedPromise;
    const paused = await manager.pauseDownload(id2);
    expect(paused.ok).toBe(true);
    if (paused.ok) expect(paused.record.status).toBe("paused");
    expect(existsSync(join(dir, `${id2}.m4a.part`))).toBe(false);
    release();
    await manager.waitForIdle();
    expect(manager.getDownload(id1)?.status).toBe("completed");
    expect(manager.getDownload(id2)?.status).toBe("paused");
    expect(attempts).toBe(1);

    const resumed = manager.resumeDownload(id2);
    expect(resumed.ok).toBe(true);
    await manager.waitForIdle();
    expect(manager.getDownload(id2)?.status).toBe("completed");
    expect(attempts).toBe(2);
    expect(readFileSync(join(dir, `${id2}.m4a`), "utf8")).toBe("data-2");
  });

  test("retryDownload clears stale parts and lifecycle errors are typed", async () => {
    const id = vid(1);
    let attempts = 0;
    let resumeSeen: number | undefined = -1;
    const { dir, manager } = createHarness({
      downloadFn: async ({ partPath, onProgress, resumeFromBytes }) => {
        attempts++;
        resumeSeen = resumeFromBytes;
        if (attempts === 1) {
          writeFileSync(partPath, "partial");
          throw new Error("boom");
        }
        writeFileSync(partPath, "fresh-complete");
        onProgress(14, 14);
        return { totalBytes: 14 };
      },
    });

    expect(await manager.pauseDownload("../bad")).toEqual({
      ok: false,
      status: 400,
      error: "invalid videoId",
    });
    expect(manager.resumeDownload("../bad")).toEqual({
      ok: false,
      status: 400,
      error: "invalid videoId",
    });
    expect(manager.retryDownload("../bad")).toEqual({
      ok: false,
      status: 400,
      error: "invalid videoId",
    });
    const missingId = vid(9);
    expect(await manager.pauseDownload(missingId)).toEqual({
      ok: false,
      status: 404,
      error: "download not found",
    });
    expect(manager.resumeDownload(missingId)).toEqual({
      ok: false,
      status: 404,
      error: "download not found",
    });
    expect(manager.retryDownload(missingId)).toEqual({
      ok: false,
      status: 404,
      error: "download not found",
    });

    expect(manager.startDownload(makeTrack(id)).ok).toBe(true);
    await manager.waitForIdle();
    expect(manager.getDownload(id)?.status).toBe("failed");
    expect(existsSync(join(dir, `${id}.m4a.part`))).toBe(false);

    // Simulate a leftover part from an earlier attempt.
    writeFileSync(join(dir, `${id}.m4a.part`), "stale-part-bytes");
    expect(manager.resumeDownload(id)).toEqual({
      ok: false,
      status: 409,
      error: "download is not paused",
    });
    expect(await manager.pauseDownload(id)).toEqual({
      ok: false,
      status: 409,
      error: "download has failed",
    });

    const retried = manager.retryDownload(id);
    expect(retried.ok).toBe(true);
    if (retried.ok) expect(retried.record.status).toBe("queued");
    await manager.waitForIdle();
    expect(attempts).toBe(2);
    expect(resumeSeen).toBeUndefined();
    expect(manager.getDownload(id)?.status).toBe("completed");
    expect(readFileSync(join(dir, `${id}.m4a`), "utf8")).toBe("fresh-complete");
    expect(existsSync(join(dir, `${id}.m4a.part`))).toBe(false);

    expect(manager.retryDownload(id)).toEqual({
      ok: false,
      status: 409,
      error: "download is not failed or paused",
    });
    expect(manager.resumeDownload(id)).toEqual({
      ok: false,
      status: 409,
      error: "download is not paused",
    });
    expect(await manager.pauseDownload(id)).toEqual({
      ok: false,
      status: 409,
      error: "download already completed",
    });
  });

  test("resume and retry enforce quota with 507", () => {
    const root = mkdtempSync(join(tmpdir(), "preet-offline-quota-lifecycle-"));
    const dir = join(root, "downloads");
    const store = createLocalStore(":memory:");
    seedCompleted(store, dir, vid(1), "0123456789"); // 10 bytes fills a 10-byte quota
    store.upsertDownload({ videoId: vid(2), status: "paused" });
    writeFileSync(join(dir, `${vid(2)}.m4a.part`), "p");
    store.upsertDownload({ videoId: vid(3), status: "failed", error: "x" });
    const manager = createOfflineDownloadManager({ store, downloadsDir: dir, maxBytes: 10 });
    cleanups.push(async () => {
      await manager.shutdown();
      store.close();
      rmSync(root, { recursive: true, force: true });
    });
    expect(manager.startDownload(makeTrack(vid(4)))).toEqual({
      ok: false,
      status: 507,
      error: OFFLINE_QUOTA_ERROR,
    });
    expect(manager.resumeDownload(vid(2))).toEqual({
      ok: false,
      status: 507,
      error: OFFLINE_QUOTA_ERROR,
    });
    expect(manager.retryDownload(vid(3))).toEqual({
      ok: false,
      status: 507,
      error: OFFLINE_QUOTA_ERROR,
    });
  });

  test("purgeDownloads removes failed/stale/completed selectively and protects paused parts", () => {
    const { dir, manager, store, root } = createHarness();
    const failedId = vid(1);
    const pausedId = vid(2);
    const completedId = vid(3);
    store.upsertDownload({ videoId: failedId, status: "failed", error: "boom" });
    writeFileSync(join(dir, `${failedId}.m4a.part`), "failed-part");
    writeFileSync(join(dir, `${failedId}.m4a`), "failed-final");
    writeFileSync(join(dir, `${failedId}.en.vtt`), "failed-sub");
    store.upsertDownload({ videoId: pausedId, status: "paused" });
    writeFileSync(join(dir, `${pausedId}.m4a.part`), "paused-part");
    const completedFile = seedCompleted(store, dir, completedId, "completed-payload");
    writeFileSync(join(dir, "orphan.part"), "orphan");
    writeFileSync(join(dir, "notes.txt"), "keep-me");
    const outside = join(root, "outside-target.bin");
    writeFileSync(outside, "outside-target");
    symlinkSync(outside, join(dir, "link.part"));
    mkdirSync(join(dir, `${vid(4)}.m4a.part`));

    const first = manager.purgeDownloads();
    expect(first.removedRecords).toBe(1);
    // failed: part + final + subtitle = 3; stray orphan.part = 1
    expect(first.removedFiles).toBe(4);
    expect(first.reclaimedBytes).toBe(
      "failed-part".length + "failed-final".length + "failed-sub".length + "orphan".length,
    );
    expect(manager.getDownload(failedId)).toBeNull();
    expect(existsSync(join(dir, `${failedId}.m4a.part`))).toBe(false);
    expect(existsSync(join(dir, `${failedId}.m4a`))).toBe(false);
    expect(existsSync(join(dir, `${failedId}.en.vtt`))).toBe(false);
    expect(existsSync(join(dir, `${pausedId}.m4a.part`))).toBe(true);
    expect(manager.getDownload(pausedId)?.status).toBe("paused");
    expect(manager.getDownload(completedId)?.status).toBe("completed");
    expect(existsSync(completedFile)).toBe(true);
    expect(existsSync(join(dir, "notes.txt"))).toBe(true);
    expect(existsSync(join(dir, "link.part"))).toBe(true);
    expect(readFileSync(outside, "utf8")).toBe("outside-target");
    expect(statSync(join(dir, `${vid(4)}.m4a.part`)).isDirectory()).toBe(true);

    const second = manager.purgeDownloads({ failed: false, staleParts: false, completed: true });
    expect(second.removedRecords).toBe(1);
    expect(second.removedFiles).toBe(1);
    expect(second.reclaimedBytes).toBe("completed-payload".length);
    expect(manager.getDownload(completedId)).toBeNull();
    expect(existsSync(completedFile)).toBe(false);
    expect(manager.getDownload(pausedId)?.status).toBe("paused");
    expect(existsSync(join(dir, `${pausedId}.m4a.part`))).toBe(true);
  });

  test("construction keeps .part files only for paused rows and removes other stale parts", () => {
    const root = mkdtempSync(join(tmpdir(), "preet-offline-paused-parts-"));
    const dir = join(root, "downloads");
    const store = createLocalStore(":memory:");
    const pausedId = vid(1);
    const queuedId = vid(2);
    mkdirSync(dir, { recursive: true });
    store.upsertDownload({ videoId: pausedId, status: "paused" });
    store.upsertDownload({ videoId: queuedId, status: "queued" });
    writeFileSync(join(dir, `${pausedId}.m4a.part`), "paused");
    writeFileSync(join(dir, `${pausedId}.en.srt.part`), "paused-sub-part");
    writeFileSync(join(dir, `${queuedId}.m4a.part`), "queued");
    writeFileSync(join(dir, "stale.part"), "stale");
    const manager = createOfflineDownloadManager({ store, downloadsDir: dir });
    cleanups.push(async () => {
      await manager.shutdown();
      store.close();
      rmSync(root, { recursive: true, force: true });
    });
    expect(existsSync(join(dir, `${pausedId}.m4a.part`))).toBe(true);
    expect(existsSync(join(dir, `${pausedId}.en.srt.part`))).toBe(true);
    expect(existsSync(join(dir, `${queuedId}.m4a.part`))).toBe(false);
    expect(existsSync(join(dir, "stale.part"))).toBe(false);
  });

  test("serveSubtitleFile serves vtt/srt with strict validation and no path leaks", async () => {
    const { dir, manager, root } = createHarness();
    const id = "dQw4w9WgXcQ";
    const vtt = "WEBVTT\n\nhello\n";
    const srt = "1\n00:00:00,000 --> 00:00:01,000\nnamaste\n";
    const vttPath = writeSubtitleSidecar(manager.downloadsDir, id, "en", "vtt", vtt);
    const srtPath = writeSubtitleSidecar(manager.downloadsDir, id, "hi", "srt", srt);
    expect(vttPath).toBe(resolve(dir, `${id}.en.vtt`));
    expect(srtPath).toBe(resolve(dir, `${id}.hi.srt`));
    expect(manager.listSubtitleLangs(id)).toEqual(["en", "hi"]);

    const vttRes = manager.serveSubtitleFile(new Request("http://127.0.0.1/x"), id, "en");
    expect(vttRes.status).toBe(200);
    expect(vttRes.headers.get("content-type")).toBe("text/vtt; charset=utf-8");
    expect(vttRes.headers.get("cache-control")).toBe("no-store");
    expect(vttRes.headers.get("x-preet-source")).toBe("offline");
    expect(await vttRes.text()).toBe(vtt);

    const srtRes = manager.serveSubtitleFile(new Request("http://127.0.0.1/x"), id, "hi");
    expect(srtRes.status).toBe(200);
    expect(srtRes.headers.get("content-type")).toBe("application/x-subrip; charset=utf-8");
    expect(await srtRes.text()).toBe(srt);

    const head = manager.serveSubtitleFile(
      new Request("http://127.0.0.1/x", { method: "HEAD" }),
      id,
      "en",
    );
    expect(head.status).toBe(200);
    expect(head.body).toBeNull();
    expect(head.headers.get("content-length")).toBe(String(vtt.length));

    const badMethod = manager.serveSubtitleFile(
      new Request("http://127.0.0.1/x", { method: "POST" }),
      id,
      "en",
    );
    expect(badMethod.status).toBe(405);
    expect(badMethod.headers.get("allow")).toBe("GET, HEAD");

    expect(manager.serveSubtitleFile(new Request("http://127.0.0.1/x"), "../bad", "en").status).toBe(400);
    expect(manager.serveSubtitleFile(new Request("http://127.0.0.1/x"), id, "../en").status).toBe(400);
    expect(manager.serveSubtitleFile(new Request("http://127.0.0.1/x"), id, "fr").status).toBe(404);

    const outside = join(root, "outside.vtt");
    writeFileSync(outside, "OUTSIDE SECRET");
    symlinkSync(outside, join(dir, `${id}.de.vtt`));
    const symlinkRes = manager.serveSubtitleFile(new Request("http://127.0.0.1/x"), id, "de");
    expect(symlinkRes.status).toBe(404);
    expect(await symlinkRes.text()).not.toContain("OUTSIDE SECRET");
    expect(manager.listSubtitleLangs(id)).toEqual(["en", "hi"]);

    const headersDump = JSON.stringify(Object.fromEntries(vttRes.headers.entries()));
    expect(headersDump).not.toContain(dir);
    expect(headersDump).not.toContain(root);
  });

  test("default downloadFn resumes from .part with Range and appends on 206", async () => {
    const originalFetch = globalThis.fetch;
    const ranges: Array<string | null> = [];
    let calls = 0;
    globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      calls++;
      const headers = new Headers(init?.headers as HeadersInit);
      ranges.push(headers.get("range"));
      if (calls === 1) {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array([1, 2, 3]));
            init?.signal?.addEventListener("abort", () => {
              try {
                controller.error(abortError());
              } catch {
                // already closed
              }
            });
          },
        });
        return new Response(body, {
          status: 200,
          headers: { "Content-Length": "6", "Content-Type": "audio/mp4" },
        });
      }
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array([4, 5, 6]));
          controller.close();
        },
      });
      return new Response(body, {
        status: 206,
        headers: {
          "Content-Range": "bytes 3-5/6",
          "Content-Length": "3",
          "Content-Type": "audio/mp4",
        },
      });
    }) as unknown as typeof fetch;

    const root = mkdtempSync(join(tmpdir(), "preet-offline-range206-"));
    const dir = join(root, "downloads");
    const store = createLocalStore(":memory:");
    const manager = createOfflineDownloadManager({ store, downloadsDir: dir });
    try {
      const id = vid(1);
      const partPath = join(dir, `${id}.m4a.part`);
      expect(
        manager.startDownload(makeTrack(id), {
          streamUrl: "https://rr1.googlevideo.com/videoplayback?id=1",
        }).ok,
      ).toBe(true);
      await waitFor(() => existsSync(partPath) && statSync(partPath).size === 3);
      const paused = await manager.pauseDownload(id);
      expect(paused.ok).toBe(true);
      if (paused.ok) expect(paused.record.bytesDownloaded).toBe(3);
      await manager.waitForIdle();
      expect(existsSync(partPath)).toBe(true);
      expect(Array.from(readFileSync(partPath))).toEqual([1, 2, 3]);

      const resumed = manager.resumeDownload(id);
      expect(resumed.ok).toBe(true);
      await manager.waitForIdle();
      expect(ranges).toEqual([null, "bytes=3-"]);
      const finalPath = join(dir, `${id}.m4a`);
      expect(Array.from(readFileSync(finalPath))).toEqual([1, 2, 3, 4, 5, 6]);
      expect(existsSync(partPath)).toBe(false);
      expect(manager.getDownload(id)?.status).toBe("completed");
      expect(manager.getDownload(id)?.bytesDownloaded).toBe(6);
    } finally {
      await manager.shutdown();
      store.close();
      rmSync(root, { recursive: true, force: true });
      globalThis.fetch = originalFetch;
    }
  });

  test("default downloadFn restarts from zero when a Range request receives 200", async () => {
    const originalFetch = globalThis.fetch;
    const ranges: Array<string | null> = [];
    let calls = 0;
    globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      calls++;
      const headers = new Headers(init?.headers as HeadersInit);
      ranges.push(headers.get("range"));
      if (calls === 1) {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array([1, 2, 3]));
            init?.signal?.addEventListener("abort", () => {
              try {
                controller.error(abortError());
              } catch {
                // already closed
              }
            });
          },
        });
        return new Response(body, {
          status: 200,
          headers: { "Content-Length": "6", "Content-Type": "audio/mp4" },
        });
      }
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array([7, 8]));
          controller.close();
        },
      });
      return new Response(body, {
        status: 200,
        headers: { "Content-Length": "2", "Content-Type": "audio/mp4" },
      });
    }) as unknown as typeof fetch;

    const root = mkdtempSync(join(tmpdir(), "preet-offline-range200-"));
    const dir = join(root, "downloads");
    const store = createLocalStore(":memory:");
    const manager = createOfflineDownloadManager({ store, downloadsDir: dir });
    try {
      const id = vid(1);
      const partPath = join(dir, `${id}.m4a.part`);
      expect(
        manager.startDownload(makeTrack(id), {
          streamUrl: "https://rr1.googlevideo.com/videoplayback?id=1",
        }).ok,
      ).toBe(true);
      await waitFor(() => existsSync(partPath) && statSync(partPath).size === 3);
      const paused = await manager.pauseDownload(id);
      expect(paused.ok).toBe(true);
      await manager.waitForIdle();

      const resumed = manager.resumeDownload(id);
      expect(resumed.ok).toBe(true);
      await manager.waitForIdle();
      expect(ranges).toEqual([null, "bytes=3-"]);
      const finalPath = join(dir, `${id}.m4a`);
      expect(Array.from(readFileSync(finalPath))).toEqual([7, 8]);
      expect(existsSync(partPath)).toBe(false);
      expect(manager.getDownload(id)?.status).toBe("completed");
      expect(manager.getDownload(id)?.bytesDownloaded).toBe(2);
    } finally {
      await manager.shutdown();
      store.close();
      rmSync(root, { recursive: true, force: true });
      globalThis.fetch = originalFetch;
    }
  });

  test("pause -> resume -> fail -> retry -> complete transitions preserve invariants and free slots", async () => {
    const id1 = vid(1);
    const id2 = vid(2);
    let attempts1 = 0;
    let id1Started!: () => void;
    const id1StartedP = new Promise<void>((r) => {
      id1Started = r;
    });
    let id2Started!: () => void;
    const id2StartedP = new Promise<void>((r) => {
      id2Started = r;
    });
    let releaseId2!: () => void;
    const id2Gate = new Promise<void>((r) => {
      releaseId2 = r;
    });

    const { dir, manager, store } = createHarness({
      maxConcurrent: 1,
      downloadFn: async ({ videoId, partPath, signal, onProgress, resumeFromBytes }) => {
        if (videoId === id2) {
          id2Started();
          await id2Gate;
          writeFileSync(partPath, "track2");
          onProgress(6, 6);
          return { totalBytes: 6 };
        }
        attempts1++;
        if (attempts1 === 1) {
          writeFileSync(partPath, "part1");
          onProgress(5, 15);
          id1Started();
          await new Promise<void>((_resolve, reject) => {
            signal.addEventListener("abort", () => reject(abortError()), { once: true });
          });
          return { totalBytes: 15 };
        }
        if (attempts1 === 2) {
          expect(resumeFromBytes).toBe(5);
          throw new Error("transient upstream 503");
        }
        expect(resumeFromBytes).toBeUndefined();
        writeFileSync(partPath, "complete-track1");
        onProgress(15, 15);
        return { totalBytes: 15 };
      },
    });

    expect(manager.startDownload(makeTrack(id1)).ok).toBe(true);
    expect(manager.startDownload(makeTrack(id2)).ok).toBe(true);
    await id1StartedP;

    // Pausing id1 frees the single concurrency slot so queued id2 starts.
    const paused = await manager.pauseDownload(id1);
    expect(paused.ok).toBe(true);
    if (paused.ok) expect(paused.record.status).toBe("paused");
    await id2StartedP;
    releaseId2();
    await manager.waitForIdle();
    expect(manager.getDownload(id2)?.status).toBe("completed");
    expect(manager.getDownload(id1)?.status).toBe("paused");

    // Resuming id1 hits the transient failure, clears .part and records error.
    const resumed = manager.resumeDownload(id1);
    expect(resumed.ok).toBe(true);
    await manager.waitForIdle();
    expect(manager.getDownload(id1)?.status).toBe("failed");
    expect(manager.getDownload(id1)?.error).toContain("503");
    expect(existsSync(join(dir, `${id1}.m4a.part`))).toBe(false);

    // Retrying id1 clears error and completes from zero.
    const retried = manager.retryDownload(id1);
    expect(retried.ok).toBe(true);
    if (retried.ok) {
      expect(retried.record.status).toBe("queued");
      expect(retried.record.error).toBeUndefined();
    }
    await manager.waitForIdle();
    expect(manager.getDownload(id1)?.status).toBe("completed");
    expect(store.getDownload(id1)?.error).toBeNull();
    expect(readFileSync(join(dir, `${id1}.m4a`), "utf8")).toBe("complete-track1");
    expect(existsSync(join(dir, `${id1}.m4a.part`))).toBe(false);
  });

  test("subtitle sidecar sanitization strips NULs/scripts, normalizes CRLF and cleans .part atomically", () => {
    const root = mkdtempSync(join(tmpdir(), "preet-offline-sub-sanitize-"));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const id = "dQw4w9WgXcQ";

    const dirtyVtt =
      "\uFEFF00:00:00.000 --> 00:00:02.000\r\n" +
      "Hello\u0000 <script>alert(1)</script>world\r" +
      "<script src=\"evil.js\"></script>नमस्ते\r\n";
    const cleanVtt = sanitizeSubtitleContent(dirtyVtt, "vtt");
    expect(cleanVtt.startsWith("WEBVTT\n\n")).toBe(true);
    expect(cleanVtt).not.toContain("\u0000");
    expect(cleanVtt).not.toContain("\r");
    expect(cleanVtt.toLowerCase()).not.toContain("<script");
    expect(cleanVtt).toContain("नमस्ते");

    const dirtySrt =
      "1\r\n00:00:00,000 --> 00:00:01,500\r\n" +
      "गाना\u0000 <script>bad()</script>OK\r\n";
    const cleanSrt = sanitizeSubtitleContent(dirtySrt, "srt");
    expect(cleanSrt.startsWith("1\n00:00:00,000 --> 00:00:01,500\n")).toBe(true);
    expect(cleanSrt).not.toContain("\u0000");
    expect(cleanSrt).not.toContain("\r");
    expect(cleanSrt.toLowerCase()).not.toContain("<script");
    expect(cleanSrt).toContain("गाना OK");

    // Pre-existing symlink .part must be unlinked and replaced atomically without touching target.
    const outsideTarget = join(root, "outside-secret.txt");
    writeFileSync(outsideTarget, "DO_NOT_OVERWRITE");
    const sidecarDir = join(root, "subs");
    mkdirSync(sidecarDir, { recursive: true });
    symlinkSync(outsideTarget, join(sidecarDir, `${id}.en.vtt.part`));

    const written = writeSubtitleSidecar(sidecarDir, id, "en", "vtt", dirtyVtt);
    expect(written).toBe(resolve(sidecarDir, `${id}.en.vtt`));
    expect(readFileSync(outsideTarget, "utf8")).toBe("DO_NOT_OVERWRITE");
    expect(readFileSync(written!, "utf8")).toBe(cleanVtt);
    expect(statSync(written!).mode & 0o777).toBe(0o600);
    expect(readdirSync(sidecarDir).filter((name) => name.includes(".part"))).toEqual([]);

    const srtWritten = writeSubtitleSidecar(
      sidecarDir,
      id,
      "hi",
      "srt",
      new TextEncoder().encode(dirtySrt),
    );
    expect(srtWritten).toBe(resolve(sidecarDir, `${id}.hi.srt`));
    expect(readFileSync(srtWritten!, "utf8")).toBe(cleanSrt);
    expect(statSync(srtWritten!).mode & 0o777).toBe(0o600);
    expect(readdirSync(sidecarDir).filter((name) => name.includes(".part"))).toEqual([]);

    // Cleanup on atomic rename failure (finalPath occupied by a directory).
    const conflictPath = join(sidecarDir, `${id}.fr.vtt`);
    mkdirSync(conflictPath);
    expect(writeSubtitleSidecar(sidecarDir, id, "fr", "vtt", "WEBVTT\n")).toBeNull();
    expect(existsSync(`${conflictPath}.part`)).toBe(false);
  });

  test("quota rolls back completely when a resumed download fails or exceeds quota", async () => {
    const idA = vid(41);
    const idB = vid(42);
    let attemptA = 0;
    let releasePause: (() => void) | null = null;
    let startedPauseResolve: (() => void) | null = null;
    const startedPause = new Promise<void>((r) => {
      startedPauseResolve = r;
    });

    const { manager, dir } = createHarness({
      maxBytes: 100,
      downloadFn: async ({ videoId, partPath, signal, onProgress, resumeFromBytes }) => {
        if (videoId === idA) {
          attemptA++;
          if (attemptA === 1) {
            writeFileSync(partPath, Buffer.alloc(40, 1));
            onProgress(40, 80);
            startedPauseResolve?.();
            await new Promise<void>((resolveWait, rejectWait) => {
              releasePause = resolveWait;
              signal.addEventListener("abort", () => rejectWait(abortError()), { once: true });
            });
            return { totalBytes: 80 };
          }
          // Resume attempt fails mid-flight after reporting in-flight bytes.
          expect(resumeFromBytes).toBe(40);
          onProgress(70, 80);
          throw new Error("resume upstream reset");
        }
        writeFileSync(partPath, Buffer.alloc(90, 2));
        onProgress(90, 90);
        return { totalBytes: 90 };
      },
    });

    expect(manager.startDownload(makeTrack(idA)).ok).toBe(true);
    await startedPause;
    const paused = await manager.pauseDownload(idA);
    expect(paused.ok).toBe(true);
    releasePause?.();
    await manager.waitForIdle();
    expect(existsSync(join(dir, `${idA}.m4a.part`))).toBe(true);

    // Resume fails -> .part removed and active in-flight quota rolled back to 0.
    const resumed = manager.resumeDownload(idA);
    expect(resumed.ok).toBe(true);
    await manager.waitForIdle();
    expect(manager.getDownload(idA)?.status).toBe("failed");
    expect(existsSync(join(dir, `${idA}.m4a.part`))).toBe(false);
    expect(existsSync(join(dir, `${idA}.m4a`))).toBe(false);
    expect(manager.getTotalUsedBytes()).toBe(0);

    // Because quota was rolled back, a 90-byte download (<= 100 maxBytes) succeeds cleanly.
    const startB = manager.startDownload(makeTrack(idB));
    expect(startB.ok).toBe(true);
    await manager.waitForIdle();
    expect(manager.getDownload(idB)?.status).toBe("completed");
    expect(manager.getTotalUsedBytes()).toBe(90);
  });

  test("getCompletedFilePath rejects symlinks pointing outside downloadsDir", () => {
    const id = vid(51);
    const { manager, dir, root, store } = createHarness();
    const outside = join(root, "outside-audio.m4a");
    writeFileSync(outside, "SECRET-OUTSIDE-AUDIO");
    symlinkSync(outside, join(dir, `${id}.m4a`));
    store.upsertDownload({
      videoId: id,
      title: "Symlinked",
      status: "completed",
      progressPct: 100,
      bytesDownloaded: 20,
      totalBytes: 20,
    });
    expect(manager.getCompletedFilePath(id)).toBeNull();
    const res = manager.serveDownloadStream(new Request(`http://127.0.0.1/downloads/${id}/stream`), id);
    expect(res.status).toBe(404);
  });
});
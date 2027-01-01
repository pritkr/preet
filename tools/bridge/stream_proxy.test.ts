import { afterEach, describe, expect, test } from "bun:test";
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { state, type StreamMeta } from "./playback_state";
import {
  CHUNK_BYTES,
  handleLocalStreamRequest,
  isTransientStatus,
  normalizeAudioContentType,
  sleepAbortable,
} from "./stream_proxy";

const originalFetch = globalThis.fetch;
let tempDirs: string[] = [];

function makeTempFile(name: string, initial: string): string {
  const dir = mkdtempSync(join(tmpdir(), "preet-stream-proxy-"));
  tempDirs.push(dir);
  const filePath = join(dir, name);
  writeFileSync(filePath, initial);
  return filePath;
}

function progressiveMeta(overrides: Partial<StreamMeta> & { filePath: string }): StreamMeta {
  return {
    url: "",
    token: "tok-progressive",
    totalSize: null,
    contentType: "audio/mp4",
    supportsRange: true,
    userAgent: "ua",
    anonymousOnly: true,
    ...overrides,
  };
}

afterEach(() => {
  globalThis.fetch = originalFetch;
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
  tempDirs = [];
  state.stream = null;
  state.streams.clear();
  state.streamAbort = null;
  state.lastError = null;
  state.hlsManifestUrl = null;
  state.isHls = false;
  state.hlsFallbackAttempted = false;
});

describe("stream_proxy helpers", () => {
  test("classifies transient HTTP statuses and normalizes audio content-type", () => {
    expect(isTransientStatus(429)).toBe(true);
    expect(isTransientStatus(500)).toBe(true);
    expect(isTransientStatus(503)).toBe(true);
    expect(isTransientStatus(403)).toBe(false);
    expect(isTransientStatus(200)).toBe(false);

    expect(normalizeAudioContentType('audio/webm; codecs="opus"')).toBe("audio/webm");
    expect(normalizeAudioContentType("  AUDIO/MP4  ")).toBe("audio/mp4");
    expect(normalizeAudioContentType(null)).toBe("audio/mp4");
    expect(normalizeAudioContentType("audio/mp4\r\nX-Bad: 1")).toBe("audio/mp4");
  });

  test("sleepAbortable exits promptly when aborted", async () => {
    const ac = new AbortController();
    const p = sleepAbortable(5000, ac.signal);
    ac.abort();
    expect(await p).toBe(false);
  });
});

describe("stream_proxy HEAD, Range, and 403 refresh", () => {
  test("supports HEAD requests with Range and nosniff headers without calling upstream", async () => {
    let fetchCalled = false;
    globalThis.fetch = (async () => {
      fetchCalled = true;
      return new Response("never");
    }) as unknown as typeof fetch;

    state.stream = {
      url: "https://rr1.googlevideo.com/videoplayback",
      token: "tok-head",
      totalSize: 1000,
      contentType: 'audio/webm; codecs="opus"',
      supportsRange: true,
      userAgent: "ua",
      anonymousOnly: true,
    };

    const res = handleLocalStreamRequest(
      new Request("http://127.0.0.1:18923/_stream/tok-head", {
        method: "HEAD",
        headers: { Range: "bytes=100-199" },
      }),
      "tok-head",
      () => {},
    );
    expect(fetchCalled).toBe(false);
    expect(res.status).toBe(206);
    expect(res.headers.get("content-type")).toBe("audio/webm");
    expect(res.headers.get("content-length")).toBe("100");
    expect(res.headers.get("content-range")).toBe("bytes 100-199/1000");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("accept-ranges")).toBe("bytes");
  });

  test("refreshes expired stream URL once on HTTP 403 and streams audio bytes", async () => {
    const payload = new Uint8Array([10, 20, 30, 40, 50]);
    let calls = 0;
    let refreshed = false;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      calls += 1;
      const url = String(input);
      if (url.includes("expired=1")) {
        return new Response("forbidden", { status: 403 });
      }
      return new Response(payload, {
        status: 206,
        headers: { "Content-Range": "bytes 0-4/5" },
      });
    }) as unknown as typeof fetch;

    state.stream = {
      url: "https://rr1.googlevideo.com/videoplayback?expired=1",
      token: "tok-refresh",
      totalSize: 5,
      contentType: "audio/mp4",
      supportsRange: true,
      userAgent: "ua",
      anonymousOnly: true,
    };

    const res = handleLocalStreamRequest(
      new Request("http://127.0.0.1:18923/_stream/tok-refresh"),
      "tok-refresh",
      () => {},
      {
        onRefreshStream: async ({ expiredUrl, cursor }) => {
          refreshed = true;
          expect(expiredUrl).toContain("expired=1");
          expect(cursor).toBe(0);
          return "https://rr2.googlevideo.com/videoplayback?fresh=1";
        },
      },
    );

    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(refreshed).toBe(true);
    expect(calls).toBe(2);
    expect(Array.from(bytes)).toEqual([10, 20, 30, 40, 50]);
    expect(state.stream?.url).toBe("https://rr2.googlevideo.com/videoplayback?fresh=1");
  });

  test("invokes HLS fallback on 403 when refresh is unavailable", async () => {
    let fallbackSeen: string | null = null;
    globalThis.fetch = (async () => new Response("forbidden", { status: 403 })) as unknown as typeof fetch;

    state.stream = {
      url: "https://rr1.googlevideo.com/videoplayback",
      token: "tok-hls",
      totalSize: 100,
      contentType: "audio/mp4",
      supportsRange: true,
      userAgent: "ua",
      anonymousOnly: false,
    };
    state.hlsManifestUrl = "https://manifest.googlevideo.com/hls.m3u8";
    state.isHls = false;
    state.hlsFallbackAttempted = false;

    const res = handleLocalStreamRequest(
      new Request("http://127.0.0.1:18923/_stream/tok-hls"),
      "tok-hls",
      (params) => {
        fallbackSeen = params.fallbackUrl;
      },
    );
    await res.arrayBuffer();
    expect(fallbackSeen).toBe("https://manifest.googlevideo.com/hls.m3u8");
    expect(state.hlsFallbackAttempted).toBe(true);
  });
});

describe("stream_proxy progressive local file", () => {
  test("GET with Range waits for asynchronously appended bytes while fileDone is false", async () => {
    const filePath = makeTempFile("growing.m4a", "hello");
    const meta = progressiveMeta({
      token: "tok-grow",
      filePath,
      fileDone: false,
    });
    state.stream = meta;

    const res = handleLocalStreamRequest(
      new Request("http://127.0.0.1:18923/_stream/tok-grow", {
        headers: { Range: "bytes=5-" },
      }),
      "tok-grow",
      () => {},
      { progressiveWaitMs: 2_000, progressivePollMs: 10 },
    );
    expect(res.status).toBe(206);
    expect(res.headers.get("accept-ranges")).toBe("bytes");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("cache-control")).toBe("no-store");

    const t0 = Date.now();
    setTimeout(() => appendFileSync(filePath, " world"), 25);
    setTimeout(() => {
      meta.fileDone = true;
    }, 75);

    expect(await res.text()).toBe(" world");
    expect(Date.now() - t0).toBeLessThan(1_000);
  });

  test("waits cleanly when bufferFilePath does not exist yet or is 0 bytes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "preet-stream-missing-"));
    tempDirs.push(dir);
    const delayedPath = join(dir, "delayed.m4a");
    const meta = progressiveMeta({
      token: "tok-delayed-create",
      filePath: delayedPath,
      fileDone: false,
      fileFailed: false,
    });
    state.stream = meta;

    const res = handleLocalStreamRequest(
      new Request("http://127.0.0.1:18923/_stream/tok-delayed-create"),
      "tok-delayed-create",
      () => {},
      { progressiveWaitMs: 1_500, progressivePollMs: 10 },
    );
    expect(res.status).toBe(200);
    setTimeout(() => writeFileSync(delayedPath, ""), 20);
    setTimeout(() => appendFileSync(delayedPath, "delayed-audio"), 45);
    setTimeout(() => {
      meta.fileDone = true;
    }, 75);
    expect(await res.text()).toBe("delayed-audio");
  });

  test("returns 502 instead of empty 200 when progressive buffer failed with 0 bytes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "preet-stream-failed-"));
    tempDirs.push(dir);
    const missingPath = join(dir, "missing.m4a");
    state.stream = progressiveMeta({
      token: "tok-failed-empty",
      filePath: missingPath,
      fileDone: true,
      fileFailed: true,
    });

    const res = handleLocalStreamRequest(
      new Request("http://127.0.0.1:18923/_stream/tok-failed-empty"),
      "tok-failed-empty",
      () => {},
    );
    expect(res.status).toBe(502);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
  });

  test("aborts promptly while waiting for first bytes of a missing buffer file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "preet-stream-abort-"));
    tempDirs.push(dir);
    const missingPath = join(dir, "never-created.m4a");
    const fileAbort = new AbortController();
    state.stream = progressiveMeta({
      token: "tok-abort-wait",
      filePath: missingPath,
      fileDone: false,
      fileFailed: false,
      fileAbort,
    });

    const res = handleLocalStreamRequest(
      new Request("http://127.0.0.1:18923/_stream/tok-abort-wait"),
      "tok-abort-wait",
      () => {},
      { progressiveWaitMs: 5_000, progressivePollMs: 10 },
    );
    expect(res.status).toBe(200);
    const t0 = Date.now();
    setTimeout(() => fileAbort.abort(), 30);
    expect(await res.text()).toBe("");
    expect(Date.now() - t0).toBeLessThan(1_000);
  });

  test("HEAD returns Accept-Ranges and 200/206 with progressive metadata", () => {
    const filePath = makeTempFile("head.m4a", "abcdef");
    state.stream = progressiveMeta({
      token: "tok-head-prog",
      filePath,
      fileDone: true,
      totalSize: 6,
    });

    const headFull = handleLocalStreamRequest(
      new Request("http://127.0.0.1:18923/_stream/tok-head-prog", { method: "HEAD" }),
      "tok-head-prog",
      () => {},
    );
    expect(headFull.status).toBe(200);
    expect(headFull.headers.get("accept-ranges")).toBe("bytes");
    expect(headFull.headers.get("content-type")).toBe("audio/mp4");
    expect(headFull.headers.get("content-length")).toBe("6");

    const headRange = handleLocalStreamRequest(
      new Request("http://127.0.0.1:18923/_stream/tok-head-prog", {
        method: "HEAD",
        headers: { Range: "bytes=1-3" },
      }),
      "tok-head-prog",
      () => {},
    );
    expect(headRange.status).toBe(206);
    expect(headRange.headers.get("content-range")).toBe("bytes 1-3/6");
    expect(headRange.headers.get("content-length")).toBe("3");
    expect(headRange.headers.get("accept-ranges")).toBe("bytes");
  });

  test("returns 416 when fileDone and range start is past the final size", async () => {
    const filePath = makeTempFile("done.m4a", "abc");
    state.stream = progressiveMeta({
      token: "tok-done",
      filePath,
      fileDone: true,
      totalSize: 3,
    });

    const pastEnd = handleLocalStreamRequest(
      new Request("http://127.0.0.1:18923/_stream/tok-done", {
        headers: { Range: "bytes=5-" },
      }),
      "tok-done",
      () => {},
    );
    expect(pastEnd.status).toBe(416);
    expect(pastEnd.headers.get("content-range")).toBe("bytes */3");

    const inverted = handleLocalStreamRequest(
      new Request("http://127.0.0.1:18923/_stream/tok-done", {
        headers: { Range: "bytes=2-1" },
      }),
      "tok-done",
      () => {},
    );
    expect(inverted.status).toBe(416);
    expect(inverted.headers.get("content-range")).toBe("bytes */3");
    await inverted.arrayBuffer();
  });

  test("looks up a secondary token from state.streams during gapless handoff", async () => {
    const secondaryFile = makeTempFile("secondary.m4a", "secondary-bytes");
    state.stream = {
      url: "https://rr1.googlevideo.com/videoplayback?active=1",
      token: "tok-active",
      totalSize: 100,
      contentType: "audio/mp4",
      supportsRange: true,
      userAgent: "ua",
      anonymousOnly: true,
    };
    state.streams.set(
      "tok-secondary",
      progressiveMeta({
        token: "tok-secondary",
        filePath: secondaryFile,
        fileDone: true,
        contentType: "audio/webm",
      }),
    );

    const res = handleLocalStreamRequest(
      new Request("http://127.0.0.1:18923/_stream/tok-secondary"),
      "tok-secondary",
      () => {},
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("audio/webm");
    expect(await res.text()).toBe("secondary-bytes");
  });
});

describe("stream_proxy 206 range edge cases", () => {
  const payload = Uint8Array.from([10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
  const payloadList = Array.from(payload);

  function installRangeFetch(): string[] {
    const seenRanges: string[] = [];
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      const range = headers.get("range") ?? "";
      seenRanges.push(range);
      const match = /^bytes=(\d+)-(\d+)$/.exec(range);
      if (!match) {
        return new Response(payload, {
          status: 200,
          headers: { "Content-Length": String(payload.byteLength) },
        });
      }
      const start = Number(match[1]);
      const end = Math.min(Number(match[2]), payload.byteLength - 1);
      if (start > end) {
        return new Response("range", {
          status: 416,
          headers: { "Content-Range": `bytes */${payload.byteLength}` },
        });
      }
      const slice = payload.slice(start, end + 1);
      return new Response(slice, {
        status: 206,
        headers: {
          "Content-Range": `bytes ${start}-${end}/${payload.byteLength}`,
          "Content-Length": String(slice.byteLength),
        },
      });
    }) as unknown as typeof fetch;
    return seenRanges;
  }

  function upstreamMeta(token: string): StreamMeta {
    return {
      url: "https://rr1.googlevideo.com/videoplayback",
      token,
      totalSize: 10,
      contentType: "audio/mp4",
      supportsRange: true,
      userAgent: "ua",
      anonymousOnly: true,
    };
  }

  test("upstream 206 clamps, expands suffix, and handles single-byte/open-ended ranges", async () => {
    const seenRanges = installRangeFetch();
    state.stream = upstreamMeta("tok-range-upstream");

    const cases = [
      { range: "bytes=4-999", contentRange: "bytes 4-9/10", length: 6, body: [14, 15, 16, 17, 18, 19], upstream: "bytes=4-9" },
      { range: "bytes=-4", contentRange: "bytes 6-9/10", length: 4, body: [16, 17, 18, 19], upstream: "bytes=6-9" },
      { range: "bytes=-25", contentRange: "bytes 0-9/10", length: 10, body: payloadList, upstream: "bytes=0-9" },
      { range: "bytes=0-0", contentRange: "bytes 0-0/10", length: 1, body: [10], upstream: "bytes=0-0" },
      { range: "bytes=9-9", contentRange: "bytes 9-9/10", length: 1, body: [19], upstream: "bytes=9-9" },
      { range: "bytes=7-", contentRange: "bytes 7-9/10", length: 3, body: [17, 18, 19], upstream: "bytes=7-9" },
    ] as const;

    for (const c of cases) {
      seenRanges.length = 0;
      const res = handleLocalStreamRequest(
        new Request("http://127.0.0.1:18923/_stream/tok-range-upstream", {
          headers: { Range: c.range },
        }),
        "tok-range-upstream",
        () => {},
      );
      expect(res.status).toBe(206);
      expect(res.headers.get("content-range")).toBe(c.contentRange);
      expect(res.headers.get("content-length")).toBe(String(c.length));
      expect(res.headers.get("accept-ranges")).toBe("bytes");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("cache-control")).toBe("no-store");
      const bytes = Array.from(new Uint8Array(await res.arrayBuffer()));
      expect(bytes).toEqual([...c.body]);
      expect(seenRanges).toEqual([c.upstream]);
    }
  });

  test("upstream ignores malformed, multipart, empty, and zero-length suffix ranges", async () => {
    const seenRanges = installRangeFetch();
    state.stream = upstreamMeta("tok-range-ignore");

    const ignoredRanges = ["bytes=abc", "bytes=-0", "bytes=", "bytes=--2", "bytes=0-1, 4-5"];
    for (const range of ignoredRanges) {
      seenRanges.length = 0;
      const res = handleLocalStreamRequest(
        new Request("http://127.0.0.1:18923/_stream/tok-range-ignore", {
          headers: { Range: range },
        }),
        "tok-range-ignore",
        () => {},
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("content-range")).toBeNull();
      expect(res.headers.get("content-length")).toBe("10");
      const bytes = Array.from(new Uint8Array(await res.arrayBuffer()));
      expect(bytes).toEqual(payloadList);
      expect(seenRanges).toEqual(["bytes=0-9"]);
    }

    // No Range header at all also returns a full 200 without Content-Range.
    seenRanges.length = 0;
    const full = handleLocalStreamRequest(
      new Request("http://127.0.0.1:18923/_stream/tok-range-ignore"),
      "tok-range-ignore",
      () => {},
    );
    expect(full.status).toBe(200);
    expect(full.headers.get("content-range")).toBeNull();
    expect(Array.from(new Uint8Array(await full.arrayBuffer()))).toEqual(payloadList);
    expect(seenRanges).toEqual(["bytes=0-9"]);
  });

  test("upstream returns 416 for out-of-range and inverted ranges without fetching", async () => {
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      return new Response("unexpected", { status: 500 });
    }) as unknown as typeof fetch;
    state.stream = upstreamMeta("tok-range-416");

    for (const range of ["bytes=10-", "bytes=99-100", "bytes=3-2"]) {
      const res = handleLocalStreamRequest(
        new Request("http://127.0.0.1:18923/_stream/tok-range-416", {
          headers: { Range: range },
        }),
        "tok-range-416",
        () => {},
      );
      expect(res.status).toBe(416);
      expect(res.headers.get("content-range")).toBe("bytes */10");
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.text()).toBe("");
    }

    const headOut = handleLocalStreamRequest(
      new Request("http://127.0.0.1:18923/_stream/tok-range-416", {
        method: "HEAD",
        headers: { Range: "bytes=10-" },
      }),
      "tok-range-416",
      () => {},
    );
    expect(headOut.status).toBe(416);
    expect(headOut.headers.get("content-range")).toBe("bytes */10");
    expect(fetchCalls).toBe(0);
  });

  test("progressive file serves 206 for suffix, clamped, single-byte, and open-ended ranges", async () => {
    const filePath = makeTempFile("ranges.m4a", "0123456789");
    // Stale meta.totalSize must be replaced by the actual stat size once fileDone is true.
    state.stream = progressiveMeta({
      token: "tok-range-prog",
      filePath,
      fileDone: true,
      totalSize: 3,
    });

    const cases = [
      { range: "bytes=7-", contentRange: "bytes 7-9/10", length: 3, body: "789" },
      { range: "bytes=-3", contentRange: "bytes 7-9/10", length: 3, body: "789" },
      { range: "bytes=-50", contentRange: "bytes 0-9/10", length: 10, body: "0123456789" },
      { range: "bytes=4-999", contentRange: "bytes 4-9/10", length: 6, body: "456789" },
      { range: "bytes=0-0", contentRange: "bytes 0-0/10", length: 1, body: "0" },
      { range: "bytes=9-9", contentRange: "bytes 9-9/10", length: 1, body: "9" },
    ] as const;

    for (const c of cases) {
      const res = handleLocalStreamRequest(
        new Request("http://127.0.0.1:18923/_stream/tok-range-prog", {
          headers: { Range: c.range },
        }),
        "tok-range-prog",
        () => {},
      );
      expect(res.status).toBe(206);
      expect(res.headers.get("content-range")).toBe(c.contentRange);
      expect(res.headers.get("content-length")).toBe(String(c.length));
      expect(res.headers.get("accept-ranges")).toBe("bytes");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.text()).toBe(c.body);
    }

    const headSuffix = handleLocalStreamRequest(
      new Request("http://127.0.0.1:18923/_stream/tok-range-prog", {
        method: "HEAD",
        headers: { Range: "bytes=-2" },
      }),
      "tok-range-prog",
      () => {},
    );
    expect(headSuffix.status).toBe(206);
    expect(headSuffix.headers.get("content-range")).toBe("bytes 8-9/10");
    expect(headSuffix.headers.get("content-length")).toBe("2");

    const headPastEnd = handleLocalStreamRequest(
      new Request("http://127.0.0.1:18923/_stream/tok-range-prog", {
        method: "HEAD",
        headers: { Range: "bytes=10-" },
      }),
      "tok-range-prog",
      () => {},
    );
    expect(headPastEnd.status).toBe(416);
    expect(headPastEnd.headers.get("content-range")).toBe("bytes */10");
  });

  test("progressive file ignores malformed/multipart/zero-suffix ranges and rejects empty-file ranges", async () => {
    const filePath = makeTempFile("ignore-prog.m4a", "0123456789");
    state.stream = progressiveMeta({
      token: "tok-range-ignore-prog",
      filePath,
      fileDone: true,
      totalSize: null,
    });

    for (const range of ["bytes=abc", "bytes=-0", "bytes=", "bytes=0-1, 4-5"]) {
      const res = handleLocalStreamRequest(
        new Request("http://127.0.0.1:18923/_stream/tok-range-ignore-prog", {
          headers: { Range: range },
        }),
        "tok-range-ignore-prog",
        () => {},
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("content-range")).toBeNull();
      expect(res.headers.get("content-length")).toBe("10");
      expect(await res.text()).toBe("0123456789");
    }

    const emptyPath = makeTempFile("empty-prog.m4a", "");
    state.stream = progressiveMeta({
      token: "tok-range-empty-prog",
      filePath: emptyPath,
      fileDone: true,
      totalSize: 0,
    });

    const full = handleLocalStreamRequest(
      new Request("http://127.0.0.1:18923/_stream/tok-range-empty-prog"),
      "tok-range-empty-prog",
      () => {},
    );
    expect(full.status).toBe(200);
    expect(full.headers.get("content-length")).toBe("0");
    expect(await full.text()).toBe("");

    const suffixOnEmpty = handleLocalStreamRequest(
      new Request("http://127.0.0.1:18923/_stream/tok-range-empty-prog", {
        headers: { Range: "bytes=-1" },
      }),
      "tok-range-empty-prog",
      () => {},
    );
    expect(suffixOnEmpty.status).toBe(200);
    expect(suffixOnEmpty.headers.get("content-range")).toBeNull();
    expect(suffixOnEmpty.headers.get("content-length")).toBe("0");
    expect(await suffixOnEmpty.text()).toBe("");

    for (const range of ["bytes=0-", "bytes=0-0"]) {
      const unsatisfiable = handleLocalStreamRequest(
        new Request("http://127.0.0.1:18923/_stream/tok-range-empty-prog", {
          headers: { Range: range },
        }),
        "tok-range-empty-prog",
        () => {},
      );
      expect(unsatisfiable.status).toBe(416);
      expect(unsatisfiable.headers.get("content-range")).toBe("bytes */0");
      expect(await unsatisfiable.text()).toBe("");
    }
  });

  test("progressive file with unknown total size emits open-ended Content-Range and rejects inverted ranges", async () => {
    const filePath = makeTempFile("unknown-total.m4a", "0123456789");
    state.stream = progressiveMeta({
      token: "tok-range-unknown-prog",
      filePath,
      fileDone: false,
      totalSize: null,
    });

    const ranged = handleLocalStreamRequest(
      new Request("http://127.0.0.1:18923/_stream/tok-range-unknown-prog", {
        headers: { Range: "bytes=5-8" },
      }),
      "tok-range-unknown-prog",
      () => {},
      { progressiveWaitMs: 50, progressivePollMs: 5 },
    );
    expect(ranged.status).toBe(206);
    expect(ranged.headers.get("content-range")).toBe("bytes 5-8/*");
    expect(ranged.headers.get("content-length")).toBe("4");
    expect(await ranged.text()).toBe("5678");

    const suffix = handleLocalStreamRequest(
      new Request("http://127.0.0.1:18923/_stream/tok-range-unknown-prog", {
        headers: { Range: "bytes=-3" },
      }),
      "tok-range-unknown-prog",
      () => {},
      { progressiveWaitMs: 50, progressivePollMs: 5 },
    );
    expect(suffix.status).toBe(206);
    expect(suffix.headers.get("content-range")).toBe("bytes 7-9/*");
    expect(suffix.headers.get("content-length")).toBe("3");
    expect(await suffix.text()).toBe("789");

    const inverted = handleLocalStreamRequest(
      new Request("http://127.0.0.1:18923/_stream/tok-range-unknown-prog", {
        headers: { Range: "bytes=3-2" },
      }),
      "tok-range-unknown-prog",
      () => {},
      { progressiveWaitMs: 50, progressivePollMs: 5 },
    );
    expect(inverted.status).toBe(416);
    expect(inverted.headers.get("content-range")).toBeNull();
    expect(await inverted.text()).toBe("");
  });
});

describe("stream_proxy upstream timeout, mid-stream failures, and invalid Range headers", () => {
  function upstreamMeta(token: string, totalSize: number | null = null): StreamMeta {
    return {
      url: "https://rr1.googlevideo.com/videoplayback",
      token,
      totalSize,
      contentType: "audio/mp4",
      supportsRange: true,
      userAgent: "ua",
      anonymousOnly: true,
    };
  }

  test("aborts a hung upstream fetch via chunk timeout and retries before surfacing an error", async () => {
    let attempts = 0;
    globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) => {
      attempts += 1;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("upstream timed out")));
      });
    }) as unknown as typeof fetch;
    state.stream = upstreamMeta("tok-timeout", 100);

    const res = handleLocalStreamRequest(
      new Request("http://127.0.0.1:18923/_stream/tok-timeout"),
      "tok-timeout",
      () => {},
      { chunkTimeoutMs: 250 },
    );
    expect(res.status).toBe(200);
    let readError: unknown = null;
    try {
      await res.arrayBuffer();
    } catch (err) {
      readError = err;
    }
    expect(readError).toBeInstanceOf(Error);
    expect(attempts).toBe(3);
    expect(state.lastError ?? "").toContain("Stream read error");
  });

  test("retries a transient mid-stream 500 and resumes serving the remaining bytes", async () => {
    const chunk = new Uint8Array(CHUNK_BYTES);
    chunk.fill(7);
    const tail = new Uint8Array([1, 2, 3]);
    const total = CHUNK_BYTES + tail.byteLength;
    let calls = 0;
    const seenRanges: string[] = [];

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      calls += 1;
      const headers = new Headers(init?.headers);
      const range = headers.get("range") ?? "";
      seenRanges.push(range);
      if (calls === 2) return new Response("unavailable", { status: 500 });
      if (range.startsWith("bytes=0-")) {
        return new Response(chunk, {
          status: 206,
          headers: { "Content-Range": `bytes 0-${CHUNK_BYTES - 1}/${total}` },
        });
      }
      return new Response(tail, {
        status: 206,
        headers: { "Content-Range": `bytes ${CHUNK_BYTES}-${total - 1}/${total}` },
      });
    }) as unknown as typeof fetch;
    state.stream = upstreamMeta("tok-midstream-500", total);

    const res = handleLocalStreamRequest(
      new Request("http://127.0.0.1:18923/_stream/tok-midstream-500"),
      "tok-midstream-500",
      () => {},
      { chunkTimeoutMs: 1_000 },
    );
    expect(res.status).toBe(200);
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(bytes.byteLength).toBe(total);
    expect(bytes[0]).toBe(7);
    expect(Array.from(bytes.slice(CHUNK_BYTES))).toEqual([1, 2, 3]);
    expect(calls).toBe(3);
    expect(seenRanges[0]).toBe(`bytes=0-${CHUNK_BYTES - 1}`);
    expect(seenRanges[1]).toBe(`bytes=${CHUNK_BYTES}-${total - 1}`);
    expect(seenRanges[2]).toBe(`bytes=${CHUNK_BYTES}-${total - 1}`);
    expect(state.lastError).toBeNull();
  });

  test("records lastError and closes after exhausted mid-stream 500 retries without HLS fallback", async () => {
    const chunk = new Uint8Array(CHUNK_BYTES);
    chunk.fill(9);
    let calls = 0;
    let fallbackCalled = false;

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      calls += 1;
      if (calls === 1) {
        return new Response(chunk, {
          status: 206,
          headers: { "Content-Range": `bytes 0-${CHUNK_BYTES - 1}/999999` },
        });
      }
      expect(new Headers(init?.headers).get("range")).toBe(`bytes=${CHUNK_BYTES}-${999_998}`);
      return new Response("server error", { status: 500, statusText: "Internal Server Error" });
    }) as unknown as typeof fetch;
    state.stream = upstreamMeta("tok-midstream-500-exhausted", 999_999);
    state.hlsManifestUrl = "https://manifest.googlevideo.com/hls.m3u8";
    state.hlsFallbackAttempted = false;

    const res = handleLocalStreamRequest(
      new Request("http://127.0.0.1:18923/_stream/tok-midstream-500-exhausted"),
      "tok-midstream-500-exhausted",
      () => {
        fallbackCalled = true;
      },
      { chunkTimeoutMs: 1_000 },
    );
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(bytes.byteLength).toBe(CHUNK_BYTES);
    expect(calls).toBe(4);
    expect(fallbackCalled).toBe(false);
    expect(state.hlsFallbackAttempted).toBe(false);
    expect(state.lastError).toContain("Upstream HTTP 500");
    expect(state.lastError).toContain(`at ${CHUNK_BYTES} bytes`);
  });

  test("refreshes a mid-stream 403 at the current cursor exactly once and continues", async () => {
    const chunk = new Uint8Array(CHUNK_BYTES);
    chunk.fill(3);
    const tail = new Uint8Array([42, 43]);
    const total = CHUNK_BYTES + tail.byteLength;
    const seenUrls: string[] = [];
    const refreshCalls: Array<{ expiredUrl: string; cursor: number }> = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      seenUrls.push(url);
      const range = new Headers(init?.headers).get("range") ?? "";
      if (url.includes("expired=1")) {
        if (range.startsWith("bytes=0-")) {
          return new Response(chunk, {
            status: 206,
            headers: { "Content-Range": `bytes 0-${CHUNK_BYTES - 1}/${total}` },
          });
        }
        return new Response("forbidden", { status: 403 });
      }
      expect(url).toBe("https://rr2.googlevideo.com/videoplayback?fresh=1");
      expect(range).toBe(`bytes=${CHUNK_BYTES}-${total - 1}`);
      return new Response(tail, {
        status: 206,
        headers: { "Content-Range": `bytes ${CHUNK_BYTES}-${total - 1}/${total}` },
      });
    }) as unknown as typeof fetch;
    state.stream = {
      ...upstreamMeta("tok-midstream-403", total),
      url: "https://rr1.googlevideo.com/videoplayback?expired=1",
    };

    const res = handleLocalStreamRequest(
      new Request("http://127.0.0.1:18923/_stream/tok-midstream-403"),
      "tok-midstream-403",
      () => {},
      {
        chunkTimeoutMs: 1_000,
        onRefreshStream: async ({ expiredUrl, cursor }) => {
          refreshCalls.push({ expiredUrl, cursor });
          return "https://rr2.googlevideo.com/videoplayback?fresh=1";
        },
      },
    );
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(bytes.byteLength).toBe(total);
    expect(Array.from(bytes.slice(CHUNK_BYTES))).toEqual([42, 43]);
    expect(refreshCalls).toEqual([
      { expiredUrl: "https://rr1.googlevideo.com/videoplayback?expired=1", cursor: CHUNK_BYTES },
    ]);
    expect(seenUrls).toEqual([
      "https://rr1.googlevideo.com/videoplayback?expired=1",
      "https://rr1.googlevideo.com/videoplayback?expired=1",
      "https://rr2.googlevideo.com/videoplayback?fresh=1",
    ]);
    expect(state.stream?.url).toBe("https://rr2.googlevideo.com/videoplayback?fresh=1");
  });

  test("repeated mid-stream 403 after refresh falls back to HLS at the advanced cursor", async () => {
    const chunk = new Uint8Array(CHUNK_BYTES);
    let refreshCalls = 0;
    let fallbackPos: number | null = null;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const range = new Headers(init?.headers).get("range") ?? "";
      if (String(input).includes("expired=1") && range.startsWith("bytes=0-")) {
        return new Response(chunk, {
          status: 206,
          headers: { "Content-Range": `bytes 0-${CHUNK_BYTES - 1}/999999` },
        });
      }
      return new Response("forbidden", { status: 403 });
    }) as unknown as typeof fetch;
    state.stream = {
      ...upstreamMeta("tok-midstream-403-hls", 999_999),
      url: "https://rr1.googlevideo.com/videoplayback?expired=1",
    };
    state.hlsManifestUrl = "https://manifest.googlevideo.com/hls.m3u8";
    state.hlsFallbackAttempted = false;

    const res = handleLocalStreamRequest(
      new Request("http://127.0.0.1:18923/_stream/tok-midstream-403-hls"),
      "tok-midstream-403-hls",
      (params) => {
        fallbackPos = params.positionMs;
        expect(params.fallbackUrl).toBe("https://manifest.googlevideo.com/hls.m3u8");
      },
      {
        onRefreshStream: async () => {
          refreshCalls += 1;
          return "https://rr2.googlevideo.com/videoplayback?fresh=1";
        },
      },
    );
    await res.arrayBuffer();
    expect(refreshCalls).toBe(1);
    expect(state.hlsFallbackAttempted).toBe(true);
    expect(fallbackPos).not.toBeNull();
  });

  test("upstream ignores unusual non-bytes, extra-hyphen, and empty Range headers", async () => {
    const payload = Uint8Array.from([1, 2, 3, 4]);
    const seenRanges: string[] = [];
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const range = new Headers(init?.headers).get("range") ?? "";
      seenRanges.push(range);
      return new Response(payload, { status: 200, headers: { "Content-Length": "4" } });
    }) as unknown as typeof fetch;
    state.stream = upstreamMeta("tok-range-bad", 4);

    const invalidRanges = [
      "items=0-1",
      "bytes=0-1-2",
      "bytes=-",
      "bytes =0-1",
      "bytes= 0-1",
      "bytes=1 - 2",
      "bytes=-0",
      "bytes=0-1,2-3",
      "bytes=abc-def",
      "bytes=+0-1",
    ];
    for (const range of invalidRanges) {
      seenRanges.length = 0;
      const res = handleLocalStreamRequest(
        new Request("http://127.0.0.1:18923/_stream/tok-range-bad", { headers: { Range: range } }),
        "tok-range-bad",
        () => {},
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("content-range")).toBeNull();
      expect(res.headers.get("content-length")).toBe("4");
      expect(Array.from(new Uint8Array(await res.arrayBuffer()))).toEqual([1, 2, 3, 4]);
      expect(seenRanges).toEqual(["bytes=0-3"]);
    }

    // Case-insensitive + surrounding whitespace is accepted and clamped.
    seenRanges.length = 0;
    const accepted = handleLocalStreamRequest(
      new Request("http://127.0.0.1:18923/_stream/tok-range-bad", {
        headers: { Range: "  BYTES=1-2  " },
      }),
      "tok-range-bad",
      () => {},
    );
    expect(accepted.status).toBe(206);
    expect(seenRanges).toEqual(["bytes=1-2"]);
    await accepted.arrayBuffer();
  });

  test("progressive file ignores unusual invalid Range headers and clamps huge starts once done", async () => {
    const filePath = makeTempFile("bad-ranges.m4a", "abcdefghij");
    state.stream = progressiveMeta({ token: "tok-range-bad-prog", filePath, fileDone: true, totalSize: null });

    for (const range of ["items=0-1", "bytes=0-1-2", "bytes=-", "bytes=-0", "bytes =0-1", "bytes=0-1,3-4"]) {
      const res = handleLocalStreamRequest(
        new Request("http://127.0.0.1:18923/_stream/tok-range-bad-prog", { headers: { Range: range } }),
        "tok-range-bad-prog",
        () => {},
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("content-range")).toBeNull();
      expect(res.headers.get("content-length")).toBe("10");
      expect(await res.text()).toBe("abcdefghij");
    }

    const hugeStart = handleLocalStreamRequest(
      new Request("http://127.0.0.1:18923/_stream/tok-range-bad-prog", {
        headers: { Range: "bytes=999999999999999999999-" },
      }),
      "tok-range-bad-prog",
      () => {},
    );
    expect(hugeStart.status).toBe(416);
    expect(hugeStart.headers.get("content-range")).toBe("bytes */10");
    await hugeStart.arrayBuffer();
  });

  test("rejects unsafe-integer Range offsets (> MAX_SAFE_INTEGER) with 416 to prevent float-precision loops", async () => {
    const filePath = makeTempFile("unsafe-range.m4a", "abcdefghij");
    state.stream = progressiveMeta({ token: "tok-unsafe-prog", filePath, fileDone: false, totalSize: null });
    const progRes = handleLocalStreamRequest(
      new Request("http://127.0.0.1:18923/_stream/tok-unsafe-prog", {
        headers: { Range: "bytes=9007199254740999-" },
      }),
      "tok-unsafe-prog",
      () => {},
    );
    expect(progRes.status).toBe(416);

    state.stream = {
      url: "https://rr1.googlevideo.com/videoplayback?id=unsafe",
      token: "tok-unsafe-remote",
      totalSize: null,
      contentType: "audio/mp4",
      supportsRange: true,
      userAgent: "TestUA",
      anonymousOnly: true,
    };
    const remoteRes = handleLocalStreamRequest(
      new Request("http://127.0.0.1:18923/_stream/tok-unsafe-remote", {
        headers: { Range: "bytes=9007199254740999-" },
      }),
      "tok-unsafe-remote",
      () => {},
    );
    expect(remoteRes.status).toBe(416);
  });

  test("handles mid-stream HTTP 410 with at most one refresh retry and never loops forever", async () => {
    let upstreamCalls = 0;
    let refreshCalls = 0;
    globalThis.fetch = (async () => {
      upstreamCalls += 1;
      return new Response("gone", { status: 410, statusText: "Gone" });
    }) as typeof fetch;

    state.stream = {
      url: "https://rr1.googlevideo.com/videoplayback?id=gone1",
      token: "tok-410-once",
      totalSize: 1024,
      contentType: "audio/mp4",
      supportsRange: true,
      userAgent: "TestUA",
      anonymousOnly: true,
    };

    const res = handleLocalStreamRequest(
      new Request("http://127.0.0.1:18923/_stream/tok-410-once"),
      "tok-410-once",
      () => {},
      {
        onRefreshStream: async () => {
          refreshCalls += 1;
          return "https://rr2.googlevideo.com/videoplayback?id=gone2";
        },
      },
    );
    await res.arrayBuffer();
    expect(refreshCalls).toBe(1);
    expect(upstreamCalls).toBe(2);
    expect(state.lastError).toContain("410");
  });

  test("cancelling upstream stream cancels active body reader immediately", async () => {
    let readerCancelled = false;
    let firstReadIssued: (() => void) | null = null;
    const readStarted = new Promise<void>((resolve) => {
      firstReadIssued = resolve;
    });

    globalThis.fetch = (async () => {
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.enqueue(new Uint8Array([1, 2, 3, 4]));
          firstReadIssued?.();
          firstReadIssued = null;
        },
        cancel() {
          readerCancelled = true;
        },
      });
      return new Response(body, {
        status: 206,
        headers: { "Content-Range": "bytes 0-524287/1048576" },
      });
    }) as unknown as typeof fetch;

    state.stream = {
      url: "https://rr1.googlevideo.com/videoplayback?id=cancel-reader",
      token: "tok-cancel-reader",
      totalSize: 1_048_576,
      contentType: "audio/mp4",
      supportsRange: true,
      userAgent: "TestUA",
      anonymousOnly: true,
    };

    const res = handleLocalStreamRequest(
      new Request("http://127.0.0.1:18923/_stream/tok-cancel-reader"),
      "tok-cancel-reader",
      () => {},
    );
    await readStarted;
    await res.body?.cancel();
    await Bun.sleep(10);
    expect(readerCancelled).toBe(true);
  });

  test("cancelling a waiting progressive stream exits promptly without waiting for progressiveWaitMs", async () => {
    const dir = mkdtempSync(join(tmpdir(), "preet-stream-cancel-prog-"));
    tempDirs.push(dir);
    const missingPath = join(dir, "never.m4a");
    state.stream = progressiveMeta({
      token: "tok-cancel-prog",
      filePath: missingPath,
      fileDone: false,
      fileFailed: false,
    });

    const res = handleLocalStreamRequest(
      new Request("http://127.0.0.1:18923/_stream/tok-cancel-prog"),
      "tok-cancel-prog",
      () => {},
      { progressiveWaitMs: 5_000, progressivePollMs: 500 },
    );
    const t0 = Date.now();
    await res.body?.cancel();
    expect(Date.now() - t0).toBeLessThan(250);
  });
});

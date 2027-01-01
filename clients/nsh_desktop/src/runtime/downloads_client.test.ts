import { describe, expect, it } from "bun:test";
import {
  DownloadsClientError,
  createDownloadsClient,
  isQuotaExceededError,
  mapDownloadQuotaSummary,
  mapDownloadRecord,
} from "./downloads_client";

const BASE_URL = "http://127.0.0.1:18923";
const VID = "dQw4w9WgXcQ";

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

async function captureError(run: () => Promise<unknown>): Promise<Error> {
  try {
    await run();
  } catch (err) {
    return err as Error;
  }
  throw new Error("expected rejection");
}

function makeWireRecord(overrides: Record<string, unknown> = {}) {
  return {
    videoId: VID,
    track: {
      videoId: VID,
      title: "Tum Hi Ho",
      artist: "Arijit Singh",
      album: "Aashiqui 2",
      durationSec: 262,
      artworkUrl: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
    },
    status: "queued",
    progressPct: 0,
    bytesDownloaded: 0,
    totalBytes: 4_000_000,
    addedAtMs: 1700000000000,
    updatedAtMs: 1700000001000,
    mediaKind: "audio",
    ...overrides,
  };
}

describe("downloads_client mappers", () => {
  it("maps valid records and clamps progress", () => {
    const rec = mapDownloadRecord(
      makeWireRecord({
        status: "downloading",
        progressPct: 145,
        bytesDownloaded: 1234.9,
        totalBytes: 5000,
        subtitleLangs: ["en", "en", "hi-IN", "bad lang!"],
        subtitleFormat: "vtt",
        subtitlesReady: true,
        videoQuality: "1080p",
        mediaKind: "video",
      }),
    );
    expect(rec).not.toBeNull();
    expect(rec?.progressPct).toBe(100);
    expect(rec?.bytesDownloaded).toBe(1234);
    expect(rec?.subtitleLangs).toEqual(["en", "hi-IN"]);
    expect(rec?.subtitleFormat).toBe("vtt");
    expect(rec?.subtitlesReady).toBe(true);
    expect(rec?.videoQuality).toBe("1080p");
    expect(rec?.mediaKind).toBe("video");
  });

  it("drops malformed records and redacts secrets in error fields", () => {
    expect(mapDownloadRecord(null)).toBeNull();
    expect(mapDownloadRecord({ status: "queued" })).toBeNull();
    expect(mapDownloadRecord({ videoId: VID, status: "bogus" })).toBeNull();

    const rec = mapDownloadRecord(
      makeWireRecord({
        status: "failed",
        error: "fetch failed https://rr1.googlevideo.com/videoplayback?sig=secret Bearer tok123",
      }),
    );
    expect(rec?.error).toContain("[url]");
    expect(rec?.error).toContain("[redacted]");
    expect(rec?.error).not.toContain("sig=secret");
    expect(rec?.error).not.toContain("tok123");
  });

  it("computes remaining bytes when omitted from quota summary", () => {
    expect(
      mapDownloadQuotaSummary({
        usedBytes: 300,
        maxBytes: 1000,
        activeCount: 1,
        pausedCount: 2,
        failedCount: 3,
        completedCount: 4,
      }),
    ).toEqual({
      usedBytes: 300,
      maxBytes: 1000,
      remainingBytes: 700,
      activeCount: 1,
      pausedCount: 2,
      failedCount: 3,
      completedCount: 4,
    });
  });
});

describe("downloads_client routes", () => {
  it("lists downloads and quota with bearer auth", async () => {
    const { fetchImpl, calls } = makeFetch(() =>
      json({
        ok: true,
        downloads: [makeWireRecord(), { videoId: VID, status: "invalid" }],
        quota: {
          usedBytes: 1024,
          maxBytes: 4096,
          remainingBytes: 3072,
          activeCount: 1,
          pausedCount: 0,
          failedCount: 0,
          completedCount: 0,
        },
      }),
    );
    const client = createDownloadsClient({
      baseUrl: `${BASE_URL}/`,
      token: "dev-secret",
      fetchImpl,
    });
    const res = await client.list();
    expect(res.downloads).toHaveLength(1);
    expect(res.downloads[0]?.videoId).toBe(VID);
    expect(res.quota.remainingBytes).toBe(3072);
    expect(calls[0]?.url).toBe(`${BASE_URL}/downloads`);
    expect(calls[0]?.method).toBe("GET");
    expect(calls[0]?.headers.Authorization).toBe("Bearer dev-secret");
  });

  it("enqueues audio/video downloads with subtitles and handles 202", async () => {
    const { fetchImpl, calls } = makeFetch(() =>
      json(
        {
          ok: true,
          record: makeWireRecord({
            mediaKind: "video",
            videoQuality: "720p",
            subtitleLangs: ["en", "hi"],
            subtitleFormat: "srt",
          }),
        },
        202,
      ),
    );
    const client = createDownloadsClient({ baseUrl: BASE_URL, fetchImpl });
    const record = await client.enqueue({
      videoId: VID,
      title: "Tum Hi Ho",
      artist: "Arijit Singh",
      quality: "opus",
      mediaKind: "video",
      videoQuality: "720p",
      subtitleLangs: ["en", "hi"],
      subtitleFormat: "srt",
    });
    expect(record.mediaKind).toBe("video");
    expect(record.videoQuality).toBe("720p");
    expect(record.subtitleLangs).toEqual(["en", "hi"]);
    expect(record.subtitleFormat).toBe("srt");
    expect(calls[0]?.url).toBe(`${BASE_URL}/downloads`);
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.body).toEqual({
      videoId: VID,
      title: "Tum Hi Ho",
      artist: "Arijit Singh",
      quality: "opus",
      mediaKind: "video",
      videoQuality: "720p",
      subtitleLangs: ["en", "hi"],
      subtitleFormat: "srt",
    });
  });

  it("surfaces HTTP 507 quota exceeded as DownloadsClientError", async () => {
    const { fetchImpl } = makeFetch(() =>
      json({ ok: false, error: "offline storage quota exceeded" }, 507),
    );
    const client = createDownloadsClient({ baseUrl: BASE_URL, fetchImpl });

    const enqueueErr = await captureError(() => client.enqueue({ videoId: VID }));
    expect(enqueueErr).toBeInstanceOf(DownloadsClientError);
    expect(isQuotaExceededError(enqueueErr)).toBe(true);
    expect((enqueueErr as DownloadsClientError).status).toBe(507);
    expect((enqueueErr as DownloadsClientError).code).toBe("quota_exceeded");
    expect(enqueueErr.message).toContain("quota exceeded");

    const resumeErr = await captureError(() => client.resume(VID));
    expect(isQuotaExceededError(resumeErr)).toBe(true);

    const retryErr = await captureError(() => client.retry(VID));
    expect(isQuotaExceededError(retryErr)).toBe(true);
  });

  it("handles pause, resume, retry, remove, and purge", async () => {
    const { fetchImpl, calls } = makeFetch((call) => {
      if (call.url.endsWith("/pause")) {
        return json({ ok: true, record: makeWireRecord({ status: "paused" }) });
      }
      if (call.url.endsWith("/resume")) {
        return json({ ok: true, record: makeWireRecord({ status: "queued" }) });
      }
      if (call.url.endsWith("/retry")) {
        return json({ ok: true, record: makeWireRecord({ status: "queued" }) });
      }
      if (call.method === "DELETE") {
        return json({ ok: true, deleted: true });
      }
      if (call.url.endsWith("/purge")) {
        return json({ ok: true, removedRecords: 2, removedFiles: 3, reclaimedBytes: 8192 });
      }
      return json({ ok: false, error: "not found" }, 404);
    });
    const client = createDownloadsClient({ baseUrl: BASE_URL, fetchImpl });

    expect((await client.pause(VID)).status).toBe("paused");
    expect((await client.resume(VID)).status).toBe("queued");
    expect((await client.retry(VID)).status).toBe("queued");
    expect(await client.remove(VID)).toBe(true);
    expect(await client.purge({ failed: true, staleParts: true, completed: false })).toEqual({
      removedRecords: 2,
      removedFiles: 3,
      reclaimedBytes: 8192,
    });

    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `POST ${BASE_URL}/downloads/${VID}/pause`,
      `POST ${BASE_URL}/downloads/${VID}/resume`,
      `POST ${BASE_URL}/downloads/${VID}/retry`,
      `DELETE ${BASE_URL}/downloads/${VID}`,
      `POST ${BASE_URL}/downloads/purge`,
    ]);
    expect(calls[4]?.body).toEqual({ failed: true, staleParts: true, completed: false });
  });

  it("maps 404 and 409 status codes accurately", async () => {
    const { fetchImpl } = makeFetch((call) => {
      if (call.url.endsWith("/pause")) {
        return json({ ok: false, error: "download not found" }, 404);
      }
      return json({ ok: false, error: "already completed" }, 409);
    });
    const client = createDownloadsClient({ baseUrl: BASE_URL, fetchImpl });

    const notFound = (await captureError(() => client.pause(VID))) as DownloadsClientError;
    expect(notFound.status).toBe(404);
    expect(notFound.code).toBe("not_found");
    expect(notFound.isQuotaExceeded).toBe(false);

    const conflict = (await captureError(() => client.resume(VID))) as DownloadsClientError;
    expect(conflict.status).toBe(409);
    expect(conflict.code).toBe("conflict");
  });

  it("fetches subtitles and builds stream/subtitle URLs", async () => {
    const vtt = "WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nHello\n";
    const { fetchImpl, calls } = makeFetch((call) => {
      if (call.url.endsWith("/subtitles/hi-IN")) {
        return new Response(vtt, {
          status: 200,
          headers: { "Content-Type": "text/vtt; charset=utf-8" },
        });
      }
      return json({ ok: false, error: "subtitle not found" }, 404);
    });
    const client = createDownloadsClient({ baseUrl: `${BASE_URL}/`, fetchImpl });

    expect(client.getStreamUrl(VID)).toBe(`${BASE_URL}/downloads/${VID}/stream`);
    expect(client.getSubtitleUrl(VID, "hi-IN")).toBe(
      `${BASE_URL}/downloads/${VID}/subtitles/hi-IN`,
    );

    const sub = await client.fetchSubtitle(VID, "hi-IN");
    expect(sub.content).toBe(vtt);
    expect(sub.contentType).toContain("text/vtt");
    expect(calls[0]?.url).toBe(`${BASE_URL}/downloads/${VID}/subtitles/hi-IN`);

    const missing = (await captureError(() =>
      client.fetchSubtitle(VID, "fr"),
    )) as DownloadsClientError;
    expect(missing.status).toBe(404);
    expect(missing.code).toBe("not_found");

    const invalidLang = (await captureError(() =>
      client.fetchSubtitle(VID, "../en"),
    )) as DownloadsClientError;
    expect(invalidLang.code).toBe("validation");
  });

  it("rejects traversal and empty identifiers before hitting the network", async () => {
    const { fetchImpl, calls } = makeFetch(() => json({ ok: true }));
    const client = createDownloadsClient({ baseUrl: BASE_URL, fetchImpl });

    await captureError(() => client.enqueue({ videoId: "" }));
    await captureError(() => client.pause("a/b"));
    await captureError(() => client.resume("a\\b"));
    await captureError(() => client.retry("bad\nid"));
    await captureError(() => client.remove(" "));
    expect(calls).toHaveLength(0);
  });

  it("redacts sensitive values from HTTP error bodies", async () => {
    const { fetchImpl } = makeFetch(() =>
      json(
        {
          ok: false,
          error: "upstream SAPISID=abc123 cookie=sid=xyz https://example.com/p?sig=topsecret",
        },
        502,
      ),
    );
    const client = createDownloadsClient({ baseUrl: BASE_URL, fetchImpl });
    const err = await captureError(() => client.enqueue({ videoId: VID }));
    expect(err.message).not.toContain("abc123");
    expect(err.message).not.toContain("sid=xyz");
    expect(err.message).not.toContain("topsecret");
    expect(err.message).toContain("[redacted]");
    expect(err.message).toContain("[url]");
  });

  it("rejects invalid timeout and subtitle cache config", () => {
    expect(() => createDownloadsClient({ baseUrl: BASE_URL, timeoutMs: 0 })).toThrow(DownloadsClientError);
    expect(() => createDownloadsClient({ baseUrl: BASE_URL, timeoutMs: -10 })).toThrow(DownloadsClientError);
    expect(() => createDownloadsClient({ baseUrl: BASE_URL, subtitleCacheMaxEntries: -1 })).toThrow(DownloadsClientError);
    expect(() => createDownloadsClient({ baseUrl: BASE_URL, subtitleCacheMaxEntries: 1.5 })).toThrow(DownloadsClientError);
    expect(() => createDownloadsClient({ baseUrl: BASE_URL, subtitleCacheTtlMs: 0 })).toThrow(DownloadsClientError);
  });

  it("bounds subtitle cache with LRU + TTL and invalidates on remove/purge/clearCache", async () => {
    let clock = 2_000;
    const { fetchImpl, calls } = makeFetch((call) => {
      if (call.method === "DELETE") return json({ ok: true, deleted: true });
      if (call.url.endsWith("/purge")) {
        return json({ ok: true, removedRecords: 1, removedFiles: 1, reclaimedBytes: 100 });
      }
      return new Response(`WEBVTT ${call.url}`, {
        status: 200,
        headers: { "Content-Type": "text/vtt" },
      });
    });

    const client = createDownloadsClient({
      baseUrl: BASE_URL,
      fetchImpl,
      subtitleCacheMaxEntries: 2,
      subtitleCacheTtlMs: 100,
      now: () => clock,
    });

    await client.fetchSubtitle("vidA", "en");
    await client.fetchSubtitle("vidB", "en");
    expect(calls).toHaveLength(2);

    // Touch vidA so vidB is LRU.
    await client.fetchSubtitle("vidA", "en");
    expect(calls).toHaveLength(2);

    // Inserting vidC evicts vidB.
    await client.fetchSubtitle("vidC", "en");
    expect(calls).toHaveLength(3);

    await client.fetchSubtitle("vidA", "en");
    expect(calls).toHaveLength(3);

    await client.fetchSubtitle("vidB", "en");
    expect(calls).toHaveLength(4);

    // TTL expiration.
    clock += 101;
    await client.fetchSubtitle("vidB", "en");
    expect(calls).toHaveLength(5);

    // remove() invalidates removed video's subtitles.
    await client.remove("vidB");
    await client.fetchSubtitle("vidB", "en");
    expect(calls).toHaveLength(7);

    // purge() clears subtitle cache.
    await client.purge({ completed: true });
    await client.fetchSubtitle("vidB", "en");
    expect(calls).toHaveLength(9);

    client.clearCache();
    await client.fetchSubtitle("vidB", "en");
    expect(calls).toHaveLength(10);
  });

  it("enforces timeout, caller AbortSignal, and clean dispose() with zero listener leaks", async () => {
    let added = 0;
    let removed = 0;
    const callerController = new AbortController();
    const origAdd = callerController.signal.addEventListener.bind(callerController.signal);
    const origRemove = callerController.signal.removeEventListener.bind(callerController.signal);
    callerController.signal.addEventListener = ((...args: Parameters<AbortSignal["addEventListener"]>) => {
      added += 1;
      return origAdd(...args);
    }) as AbortSignal["addEventListener"];
    callerController.signal.removeEventListener = ((...args: Parameters<AbortSignal["removeEventListener"]>) => {
      removed += 1;
      return origRemove(...args);
    }) as AbortSignal["removeEventListener"];

    let abortedCount = 0;
    const slowFetch = (async (_input: unknown, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          "abort",
          () => {
            abortedCount += 1;
            reject(new DOMException("aborted", "AbortError"));
          },
          { once: true },
        );
      });
    }) as unknown as typeof fetch;

    const timeoutClient = createDownloadsClient({
      baseUrl: BASE_URL,
      fetchImpl: slowFetch,
      timeoutMs: 25,
    });
    const timeoutErr = (await captureError(() => timeoutClient.list())) as DownloadsClientError;
    expect(timeoutErr.code).toBe("timeout");
    timeoutClient.dispose();

    const disposeClient = createDownloadsClient({
      baseUrl: BASE_URL,
      fetchImpl: slowFetch,
      timeoutMs: 30_000,
    });
    const pendingList = disposeClient.list(callerController.signal);
    const pendingSub = disposeClient.fetchSubtitle(VID, "en");
    expect(added).toBe(1);

    disposeClient.dispose();
    disposeClient.dispose();

    expect(removed).toBe(1);
    expect(abortedCount).toBe(3);
    expect(((await captureError(() => pendingList)) as DownloadsClientError).code).toBe("aborted");
    expect(((await captureError(() => pendingSub)) as DownloadsClientError).code).toBe("aborted");
    expect(((await captureError(() => disposeClient.list())) as DownloadsClientError).code).toBe("aborted");
    expect(((await captureError(() => disposeClient.fetchSubtitle(VID, "en"))) as DownloadsClientError).code).toBe("aborted");
  });
});

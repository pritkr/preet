import { describe, expect, test } from "bun:test";

import {
  createWatchClient,
  WatchClientError,
} from "./watch_client";

const TEST_TOKEN = "secret-watch-token-9f8e7d6c5b4a";
const BASE_URL = "http://127.0.0.1:18923";

function mockJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function captureFetch(handler: (url: string, init: RequestInit | undefined) => Promise<Response> | Response) {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, init });
    return handler(url, init);
  }) as typeof fetch;
  return { calls, fetchImpl };
}

describe("watch_client", () => {
  test("rejects invalid config (non-loopback host, credentials, bad scheme, blank/whitespace token, bad timeout)", () => {
    expect(() => createWatchClient({ baseUrl: "http://example.com:18923", token: TEST_TOKEN })).toThrow(WatchClientError);
    expect(() => createWatchClient({ baseUrl: "https://127.0.0.1:18923", token: TEST_TOKEN })).toThrow(WatchClientError);
    expect(() => createWatchClient({ baseUrl: "http://user:pass@127.0.0.1:18923", token: TEST_TOKEN })).toThrow(WatchClientError);
    expect(() => createWatchClient({ baseUrl: "http://127.0.0.1:18923?x=1", token: TEST_TOKEN })).toThrow(WatchClientError);
    expect(() => createWatchClient({ baseUrl: BASE_URL, token: "" })).toThrow(WatchClientError);
    expect(() => createWatchClient({ baseUrl: BASE_URL, token: "   " })).toThrow(WatchClientError);
    expect(() => createWatchClient({ baseUrl: BASE_URL, token: "bad token" })).toThrow(WatchClientError);
    expect(() => createWatchClient({ baseUrl: BASE_URL, token: "bad\ntoken" })).toThrow(WatchClientError);
    expect(() => createWatchClient({ baseUrl: BASE_URL, token: TEST_TOKEN, timeoutMs: 0 })).toThrow(WatchClientError);
    expect(() => createWatchClient({ baseUrl: BASE_URL, token: TEST_TOKEN, timeoutMs: -5 })).toThrow(WatchClientError);
  });

  test("sends strict Bearer token header on all /watch/* routes and parses responses", async () => {
    const { calls, fetchImpl } = captureFetch((url) => {
      if (url.includes("/watch/comments")) {
        return mockJson({
          comments: [
            {
              id: "c1",
              author: { name: "Alice", channelId: "UC1234", isCreator: true },
              text: "Great track!",
              publishedText: "2 hours ago",
              likeCount: 12,
              likeLabel: "12",
              isPinned: true,
              isCreatorHearted: false,
              replyCount: 1,
              replyContinuation: "rep_tok_1",
            },
          ],
          totalCount: 42,
          continuation: "next_tok",
          sortTokens: { top: "top_tok", newest: "new_tok" },
        });
      }
      if (url.includes("/watch/replies")) {
        return mockJson({
          comments: [
            {
              id: "r1",
              author: { name: "Bob" },
              text: "Agreed",
              publishedText: "1 hour ago",
              likeCount: 3,
              likeLabel: "3",
              isPinned: false,
              isCreatorHearted: true,
              replyCount: 0,
            },
          ],
        });
      }
      if (url.includes("/watch/chapters")) {
        return mockJson({
          chapters: [
            { title: "Intro", startMs: 0, endMs: 30000, thumbnailUrl: "https://i.ytimg.com/vi/abc/0.jpg" },
            { title: "Drop", startMs: 30000 },
          ],
        });
      }
      if (url.includes("/watch/ryd")) {
        return mockJson({ stats: { likes: 100, dislikes: 5, rating: 4.8 } });
      }
      if (url.includes("/watch/sponsorblock")) {
        return mockJson({
          segments: [
            { startMs: 0, endMs: 12000, category: "intro", uuid: "u1" },
          ],
        });
      }
      return mockJson({ ok: false, error: "not found" }, 404);
    });

    const client = createWatchClient({ baseUrl: `${BASE_URL}/`, token: TEST_TOKEN, fetchImpl });

    const comments = await client.getComments({ videoId: "dQw4w9WgXcQ", sort: "newest", continuation: "tok_a" });
    expect(comments.comments.length).toBe(1);
    expect(comments.comments[0]?.author.name).toBe("Alice");
    expect(comments.totalCount).toBe(42);
    expect(comments.continuation).toBe("next_tok");
    expect(comments.sortTokens?.newest).toBe("new_tok");

    const replies = await client.getReplies("rep_tok_1");
    expect(replies.comments.length).toBe(1);
    expect(replies.comments[0]?.id).toBe("r1");

    const chapters = await client.getChapters("dQw4w9WgXcQ");
    expect(chapters).toEqual([
      { title: "Intro", startMs: 0, endMs: 30000, thumbnailUrl: "https://i.ytimg.com/vi/abc/0.jpg" },
      { title: "Drop", startMs: 30000 },
    ]);

    const ryd = await client.getRydStats("dQw4w9WgXcQ");
    expect(ryd).toEqual({ likes: 100, dislikes: 5, rating: 4.8 });

    const segments = await client.getSponsorBlockSegments("dQw4w9WgXcQ", ["intro", "intro", "sponsor"]);
    expect(segments).toEqual([{ startMs: 0, endMs: 12000, category: "intro", uuid: "u1" }]);

    expect(calls.length).toBe(5);
    for (const call of calls) {
      const headers = call.init?.headers as Record<string, string>;
      expect(headers.Authorization).toBe(`Bearer ${TEST_TOKEN}`);
      expect(headers.Accept).toBe("application/json");
    }
    expect(calls[0]?.url).toBe(`${BASE_URL}/watch/comments?videoId=dQw4w9WgXcQ&sort=newest&continuation=tok_a`);
    expect(calls[4]?.url).toBe(`${BASE_URL}/watch/sponsorblock?videoId=dQw4w9WgXcQ&categories=intro%2Csponsor`);
  });

  test("handles null RYD stats", async () => {
    const { fetchImpl } = captureFetch(() => mockJson({ stats: null }));
    const client = createWatchClient({ baseUrl: BASE_URL, token: TEST_TOKEN, fetchImpl });
    expect(await client.getRydStats("dQw4w9WgXcQ")).toBeNull();
  });

  test("rejects invalid inputs before calling fetch", async () => {
    const { calls, fetchImpl } = captureFetch(() => mockJson({}));
    const client = createWatchClient({ baseUrl: BASE_URL, token: TEST_TOKEN, fetchImpl });

    await expect(client.getComments({ videoId: "../bad" })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(client.getComments({ videoId: "dQw4w9WgXcQ", sort: "oldest" as "top" })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(client.getReplies("")).rejects.toMatchObject({ code: "invalid_input" });
    await expect(client.getSponsorBlockSegments("dQw4w9WgXcQ", [])).rejects.toMatchObject({ code: "invalid_input" });
    await expect(client.getSponsorBlockSegments("dQw4w9WgXcQ", ["bogus" as "intro"])).rejects.toMatchObject({ code: "invalid_input" });
    expect(calls.length).toBe(0);
  });

  test("rejects malformed JSON and invalid response shapes", async () => {
    const payloads = [
      new Response("", { status: 200 }),
      new Response("{not-json", { status: 200 }),
      mockJson([1, 2, 3]),
      mockJson("hello"),
    ];
    for (const res of payloads) {
      const { fetchImpl } = captureFetch(() => res.clone());
      const client = createWatchClient({ baseUrl: BASE_URL, token: TEST_TOKEN, fetchImpl });
      await expect(client.getChapters("dQw4w9WgXcQ")).rejects.toMatchObject({ code: "malformed_json" });
    }

    const { fetchImpl } = captureFetch(() => mockJson({ chapters: "nope" }));
    const client = createWatchClient({ baseUrl: BASE_URL, token: TEST_TOKEN, fetchImpl });
    await expect(client.getChapters("dQw4w9WgXcQ")).rejects.toMatchObject({ code: "invalid_response" });

    const { fetchImpl: rydBad } = captureFetch(() => mockJson({}));
    const rydClient = createWatchClient({ baseUrl: BASE_URL, token: TEST_TOKEN, fetchImpl: rydBad });
    await expect(rydClient.getRydStats("dQw4w9WgXcQ")).rejects.toMatchObject({ code: "invalid_response" });
  });

  test("enforces timeout and caller AbortSignal", async () => {
    const { fetchImpl: slowFetch } = captureFetch(async (_url, init) => {
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, 250);
        init?.signal?.addEventListener("abort", () => {
          clearTimeout(t);
          reject(new DOMException("aborted", "AbortError"));
        });
      });
      return mockJson({ chapters: [] });
    });

    const client = createWatchClient({ baseUrl: BASE_URL, token: TEST_TOKEN, fetchImpl: slowFetch, timeoutMs: 25 });
    await expect(client.getChapters("dQw4w9WgXcQ")).rejects.toMatchObject({ code: "timeout" });

    const preAborted = new AbortController();
    preAborted.abort();
    await expect(client.getChapters("dQw4w9WgXcQ", { signal: preAborted.signal })).rejects.toMatchObject({ code: "aborted" });

    const inFlight = new AbortController();
    const promise = client.getChapters("dQw4w9WgXcQ", { signal: inFlight.signal, timeoutMs: 1000 });
    setTimeout(() => inFlight.abort(), 15);
    await expect(promise).rejects.toMatchObject({ code: "aborted" });
  });

  test("redacts auth token and secrets from HTTP and network errors", async () => {
    const { fetchImpl: httpErrFetch } = captureFetch(() =>
      mockJson(
        { ok: false, error: `bad Bearer ${TEST_TOKEN} SAPISID=abc123 https://secret.example/x` },
        401,
      ),
    );
    const httpClient = createWatchClient({ baseUrl: BASE_URL, token: TEST_TOKEN, fetchImpl: httpErrFetch });
    try {
      await httpClient.getChapters("dQw4w9WgXcQ");
      throw new Error("expected failure");
    } catch (err) {
      expect(err).toBeInstanceOf(WatchClientError);
      const msg = (err as Error).message;
      expect(msg).not.toContain(TEST_TOKEN);
      expect(msg).not.toContain("abc123");
      expect(msg).not.toContain("secret.example");
      expect((err as WatchClientError).status).toBe(401);
    }

    const { fetchImpl: netErrFetch } = captureFetch(() => {
      throw new Error(`fetch failed with token=${TEST_TOKEN} cookie="SID=xyz"`);
    });
    const netClient = createWatchClient({ baseUrl: BASE_URL, token: TEST_TOKEN, fetchImpl: netErrFetch });
    try {
      await netClient.getChapters("dQw4w9WgXcQ");
      throw new Error("expected failure");
    } catch (err) {
      expect(err).toBeInstanceOf(WatchClientError);
      const msg = (err as Error).message;
      expect(msg).not.toContain(TEST_TOKEN);
      expect(msg).not.toContain("SID=xyz");
    }
  });

  test("rejects invalid cache config", () => {
    expect(() => createWatchClient({ baseUrl: BASE_URL, token: TEST_TOKEN, cacheMaxEntries: -1 })).toThrow(WatchClientError);
    expect(() => createWatchClient({ baseUrl: BASE_URL, token: TEST_TOKEN, cacheMaxEntries: 1.5 })).toThrow(WatchClientError);
    expect(() => createWatchClient({ baseUrl: BASE_URL, token: TEST_TOKEN, cacheTtlMs: 0 })).toThrow(WatchClientError);
    expect(() => createWatchClient({ baseUrl: BASE_URL, token: TEST_TOKEN, cacheTtlMs: -10 })).toThrow(WatchClientError);
  });

  test("enforces LRU max size, TTL expiration, and clearCache()", async () => {
    let clock = 1_000;
    const { calls, fetchImpl } = captureFetch((url) => {
      const id = new URL(url).searchParams.get("videoId") ?? "v";
      return mockJson({ chapters: [{ title: id, startMs: 0 }] });
    });
    const client = createWatchClient({
      baseUrl: BASE_URL,
      token: TEST_TOKEN,
      fetchImpl,
      cacheMaxEntries: 2,
      cacheTtlMs: 100,
      now: () => clock,
    });

    await client.getChapters("vidA");
    await client.getChapters("vidB");
    expect(calls.length).toBe(2);

    // Touch vidA so vidB becomes least-recently-used.
    await client.getChapters("vidA");
    expect(calls.length).toBe(2);

    // Adding vidC evicts vidB, keeps vidA and vidC.
    await client.getChapters("vidC");
    expect(calls.length).toBe(3);

    await client.getChapters("vidA");
    expect(calls.length).toBe(3);

    await client.getChapters("vidB");
    expect(calls.length).toBe(4);

    // Advance past TTL -> forces refetch.
    clock += 101;
    await client.getChapters("vidB");
    expect(calls.length).toBe(5);

    client.clearCache();
    await client.getChapters("vidB");
    expect(calls.length).toBe(6);
  });

  test("supports cacheMaxEntries: 0 and never caches errors", async () => {
    let fail = true;
    const { calls, fetchImpl } = captureFetch(() =>
      fail ? mockJson({ ok: false, error: "boom" }, 500) : mockJson({ chapters: [] }),
    );
    const noCache = createWatchClient({
      baseUrl: BASE_URL,
      token: TEST_TOKEN,
      fetchImpl,
      cacheMaxEntries: 0,
    });
    fail = false;
    await noCache.getChapters("vidA");
    await noCache.getChapters("vidA");
    expect(calls.length).toBe(2);

    const errClient = createWatchClient({
      baseUrl: BASE_URL,
      token: TEST_TOKEN,
      fetchImpl,
      cacheMaxEntries: 4,
    });
    fail = true;
    await expect(errClient.getChapters("vidE")).rejects.toMatchObject({ code: "http_error" });
    fail = false;
    expect(await errClient.getChapters("vidE")).toEqual([]);
    expect(calls.length).toBe(4);
  });

  test("aborts superseded in-flight queries and skips caching stale results", async () => {
    const aborts: string[] = [];
    const { fetchImpl } = captureFetch(async (url, init) => {
      const id = new URL(url).searchParams.get("videoId") ?? "";
      return new Promise<Response>((resolve, reject) => {
        const delay = id === "vidOld" ? 120 : 10;
        const t = setTimeout(() => resolve(mockJson({ chapters: [{ title: id, startMs: 0 }] })), delay);
        init?.signal?.addEventListener("abort", () => {
          aborts.push(id);
          clearTimeout(t);
          reject(new DOMException("aborted", "AbortError"));
        }, { once: true });
      });
    });

    const client = createWatchClient({ baseUrl: BASE_URL, token: TEST_TOKEN, fetchImpl });
    const oldReq = client.getChapters("vidOld", { supersedeKey: "chapters" });
    const newReq = client.getChapters("vidNew", { supersedeKey: "chapters" });

    await expect(oldReq).rejects.toMatchObject({ code: "aborted" });
    expect(await newReq).toEqual([{ title: "vidNew", startMs: 0 }]);
    expect(aborts).toEqual(["vidOld"]);
  });

  test("dispose() aborts in-flight requests, detaches caller abort listeners, and rejects future calls", async () => {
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

    let abortedByDispose = false;
    const { fetchImpl } = captureFetch(async (_url, init) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          abortedByDispose = true;
          reject(new DOMException("aborted", "AbortError"));
        }, { once: true });
      });
    });

    const client = createWatchClient({
      baseUrl: BASE_URL,
      token: TEST_TOKEN,
      fetchImpl,
      timeoutMs: 30_000,
    });
    const pending = client.getChapters("vidHang", { signal: callerController.signal });
    expect(added).toBe(1);

    client.dispose();
    client.dispose(); // idempotent

    expect(abortedByDispose).toBe(true);
    expect(removed).toBe(1);
    await expect(pending).rejects.toMatchObject({ code: "aborted" });
    await expect(client.getChapters("vidHang")).rejects.toMatchObject({ code: "aborted" });
  });
});

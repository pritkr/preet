import { describe, expect, test } from "bun:test";

import {
  createSubscriptionsClient,
  SubscriptionsClientError,
} from "./subscriptions_client";

const TEST_TOKEN = "secret-subs-token-1a2b3c4d5e6f";
const BASE_URL = "http://127.0.0.1:18923";
const CHANNEL_ID = "UC_x5XG1OV2P6uZZ5FSM9Ttw";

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

describe("subscriptions_client", () => {
  test("rejects invalid config (non-loopback host, credentials, bad scheme, blank/whitespace token)", () => {
    expect(() => createSubscriptionsClient({ baseUrl: "http://evil.example:18923", token: TEST_TOKEN })).toThrow(SubscriptionsClientError);
    expect(() => createSubscriptionsClient({ baseUrl: "https://localhost:18923", token: TEST_TOKEN })).toThrow(SubscriptionsClientError);
    expect(() => createSubscriptionsClient({ baseUrl: "http://a:b@127.0.0.1:18923", token: TEST_TOKEN })).toThrow(SubscriptionsClientError);
    expect(() => createSubscriptionsClient({ baseUrl: BASE_URL, token: "" })).toThrow(SubscriptionsClientError);
    expect(() => createSubscriptionsClient({ baseUrl: BASE_URL, token: "has space" })).toThrow(SubscriptionsClientError);
    expect(() => createSubscriptionsClient({ baseUrl: BASE_URL, token: "has\ttab" })).toThrow(SubscriptionsClientError);
    expect(() => createSubscriptionsClient({ baseUrl: BASE_URL, token: TEST_TOKEN, timeoutMs: -1 })).toThrow(SubscriptionsClientError);
  });

  test("sends strict Bearer token header across /subscriptions/* routes and parses typed payloads", async () => {
    const { calls, fetchImpl } = captureFetch((url, init) => {
      const method = init?.method ?? "GET";
      if (url.includes("/subscriptions/feed")) {
        return mockJson({
          ok: true,
          source: "innertube",
          authenticated: true,
          items: [
            {
              videoId: "dQw4w9WgXcQ",
              title: "Release Track",
              kind: "video",
              url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
              channelId: CHANNEL_ID,
              channelTitle: "Google for Developers",
              seen: false,
            },
          ],
          continuation: "feed_next",
          unreadCount: 1,
          groupUnreadCounts: { grp_1: 1 },
        });
      }
      if (url.endsWith("/subscriptions/subscribe") && method === "POST") {
        return mockJson({ ok: true, channelId: CHANNEL_ID, subscribed: true, syncedRemote: false });
      }
      if (url.endsWith("/subscriptions/unsubscribe") && method === "POST") {
        return mockJson({ ok: true, channelId: CHANNEL_ID, subscribed: false, syncedRemote: false });
      }
      if (url.endsWith("/subscriptions/list") && method === "GET") {
        return mockJson({
          ok: true,
          channels: [{ channelId: CHANNEL_ID, title: "Google for Developers", addedAtMs: 1000 }],
          count: 1,
        });
      }
      if (url.endsWith("/subscriptions/groups") && method === "GET") {
        return mockJson({
          ok: true,
          groups: [{
            id: "grp_1",
            name: "Music",
            channelIds: [CHANNEL_ID],
            notifyEnabled: true,
            sortOrder: 0,
            createdAtMs: 100,
            updatedAtMs: 100,
          }],
          count: 1,
        });
      }
      if (url.endsWith("/subscriptions/groups") && method === "POST") {
        return mockJson({
          ok: true,
          group: {
            id: "grp_2",
            name: "Live",
            channelIds: [],
            notifyEnabled: false,
            sortOrder: 1,
            createdAtMs: 200,
            updatedAtMs: 200,
          },
        }, 201);
      }
      if (url.includes("/subscriptions/groups/grp_2") && method === "PATCH") {
        return mockJson({
          ok: true,
          group: {
            id: "grp_2",
            name: "Live Sets",
            channelIds: [CHANNEL_ID],
            notifyEnabled: true,
            sortOrder: 1,
            createdAtMs: 200,
            updatedAtMs: 300,
          },
        });
      }
      if (url.includes("/subscriptions/groups/grp_2") && method === "DELETE") {
        return mockJson({ ok: true, deleted: true, id: "grp_2" });
      }
      if (url.endsWith("/subscriptions/seen") && method === "POST") {
        return mockJson({ ok: true, marked: 1, seenCount: 1 });
      }
      if (url.includes(`/subscriptions/channel/${CHANNEL_ID}`)) {
        return mockJson({
          ok: true,
          channelId: CHANNEL_ID,
          tab: "videos",
          authenticated: false,
          header: { channelId: CHANNEL_ID, title: "Google for Developers" },
          items: [{ kind: "video", videoId: "dQw4w9WgXcQ", title: "Demo", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" }],
        });
      }
      if (url.endsWith("/subscriptions/export?format=json")) {
        return mockJson({
          ok: true,
          format: "json",
          version: 1,
          exportedAtMs: 500,
          channels: [{ channelId: CHANNEL_ID, addedAtMs: 100 }],
          groups: [],
        });
      }
      if (url.endsWith("/subscriptions/export?format=newpipe")) {
        return mockJson({
          ok: true,
          format: "newpipe",
          app_version: "0.27.0",
          app_version_int: 1003,
          subscriptions: [{ service_id: 0, url: `https://www.youtube.com/channel/${CHANNEL_ID}`, name: "Dev" }],
        });
      }
      if (url.endsWith("/subscriptions/export?format=opml")) {
        return new Response('<?xml version="1.0"?><opml version="2.0"><body></body></opml>', {
          status: 200,
          headers: { "Content-Type": "application/xml" },
        });
      }
      if (url.endsWith("/subscriptions/import") && method === "POST") {
        return mockJson({ ok: true, imported: 1, skipped: 0, duplicates: 0, total: 1 });
      }
      return mockJson({ ok: false, error: "not found" }, 404);
    });

    const client = createSubscriptionsClient({ baseUrl: BASE_URL, token: TEST_TOKEN, fetchImpl });

    const feed = await client.getFeed({ groupId: "grp_1", channelIds: [CHANNEL_ID], unreadOnly: true, maxItems: 20 });
    expect(feed.source).toBe("innertube");
    expect(feed.items.length).toBe(1);
    expect(feed.unreadCount).toBe(1);
    expect(feed.groupUnreadCounts.grp_1).toBe(1);

    const sub = await client.subscribe({ channelId: CHANNEL_ID, title: "Google for Developers" });
    expect(sub.subscribed).toBe(true);
    const unsub = await client.unsubscribe(CHANNEL_ID);
    expect(unsub.subscribed).toBe(false);

    const list = await client.listSubscriptions();
    expect(list.count).toBe(1);

    const groups = await client.listGroups();
    expect(groups.groups[0]?.id).toBe("grp_1");

    const created = await client.createGroup({ name: "Live" });
    expect(created.group.id).toBe("grp_2");

    const updated = await client.updateGroup("grp_2", { name: "Live Sets", addChannelId: CHANNEL_ID, notifyEnabled: true });
    expect(updated.group.name).toBe("Live Sets");

    const deleted = await client.deleteGroup("grp_2");
    expect(deleted.deleted).toBe(true);

    const seen = await client.markSeen({ videoIds: ["dQw4w9WgXcQ"] });
    expect(seen.marked).toBe(1);

    const channel = await client.browseChannel({ channelId: CHANNEL_ID, tab: "videos" });
    expect(channel.header.title).toBe("Google for Developers");
    expect(channel.items.length).toBe(1);

    const jsonExport = await client.exportJson();
    expect(jsonExport.format).toBe("json");
    const newpipeExport = await client.exportNewPipe();
    expect(newpipeExport.format).toBe("newpipe");
    const opml = await client.exportOpml();
    expect(opml).toContain("<opml");

    const imported = await client.importSubscriptions({ content: opml, format: "opml" });
    expect(imported.imported).toBe(1);

    for (const call of calls) {
      const headers = call.init?.headers as Record<string, string>;
      expect(headers.Authorization).toBe(`Bearer ${TEST_TOKEN}`);
    }
  });

  test("rejects invalid inputs before calling fetch", async () => {
    const { calls, fetchImpl } = captureFetch(() => mockJson({}));
    const client = createSubscriptionsClient({ baseUrl: BASE_URL, token: TEST_TOKEN, fetchImpl });

    await expect(client.subscribe({ channelId: "x" })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(client.getFeed({ maxItems: 500 })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(client.createGroup({ name: "   " })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(client.markSeen({})).rejects.toMatchObject({ code: "invalid_input" });
    await expect(client.browseChannel({ channelId: CHANNEL_ID, tab: "bogus" as "videos" })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(client.importSubscriptions({ content: "" })).rejects.toMatchObject({ code: "invalid_input" });
    expect(calls.length).toBe(0);
  });

  test("rejects malformed JSON and invalid response shapes", async () => {
    const badBodies = [
      new Response("", { status: 200 }),
      new Response("not-json", { status: 200 }),
      mockJson([]),
      mockJson(123),
    ];
    for (const res of badBodies) {
      const { fetchImpl } = captureFetch(() => res.clone());
      const client = createSubscriptionsClient({ baseUrl: BASE_URL, token: TEST_TOKEN, fetchImpl });
      await expect(client.listSubscriptions()).rejects.toMatchObject({ code: "malformed_json" });
    }

    const { fetchImpl: badOpml } = captureFetch(() => new Response("<html></html>", { status: 200 }));
    const opmlClient = createSubscriptionsClient({ baseUrl: BASE_URL, token: TEST_TOKEN, fetchImpl: badOpml });
    await expect(opmlClient.exportOpml()).rejects.toMatchObject({ code: "invalid_response" });

    const { fetchImpl: badFeed } = captureFetch(() => mockJson({ ok: true, source: "bogus", items: [] }));
    const feedClient = createSubscriptionsClient({ baseUrl: BASE_URL, token: TEST_TOKEN, fetchImpl: badFeed });
    await expect(feedClient.getFeed()).rejects.toMatchObject({ code: "invalid_response" });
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
      return mockJson({ ok: true, channels: [], count: 0 });
    });

    const client = createSubscriptionsClient({ baseUrl: BASE_URL, token: TEST_TOKEN, fetchImpl: slowFetch, timeoutMs: 25 });
    await expect(client.listSubscriptions()).rejects.toMatchObject({ code: "timeout" });

    const preAborted = new AbortController();
    preAborted.abort();
    await expect(client.listSubscriptions({ signal: preAborted.signal })).rejects.toMatchObject({ code: "aborted" });

    const inFlight = new AbortController();
    const pending = client.listSubscriptions({ signal: inFlight.signal, timeoutMs: 1000 });
    setTimeout(() => inFlight.abort(), 15);
    await expect(pending).rejects.toMatchObject({ code: "aborted" });
  });

  test("redacts auth token and secrets from HTTP and network errors", async () => {
    const { fetchImpl: httpErrFetch } = captureFetch(() =>
      mockJson(
        { ok: false, error: `denied Bearer ${TEST_TOKEN} cookie=SAPISID=xyz987 https://internal.example/a` },
        401,
      ),
    );
    const httpClient = createSubscriptionsClient({ baseUrl: BASE_URL, token: TEST_TOKEN, fetchImpl: httpErrFetch });
    try {
      await httpClient.listSubscriptions();
      throw new Error("expected failure");
    } catch (err) {
      expect(err).toBeInstanceOf(SubscriptionsClientError);
      const msg = (err as Error).message;
      expect(msg).not.toContain(TEST_TOKEN);
      expect(msg).not.toContain("xyz987");
      expect(msg).not.toContain("internal.example");
      expect((err as SubscriptionsClientError).status).toBe(401);
    }

    const { fetchImpl: netErrFetch } = captureFetch(() => {
      throw new Error(`boom authorization: Bearer ${TEST_TOKEN} token=${TEST_TOKEN}`);
    });
    const netClient = createSubscriptionsClient({ baseUrl: BASE_URL, token: TEST_TOKEN, fetchImpl: netErrFetch });
    try {
      await netClient.listSubscriptions();
      throw new Error("expected failure");
    } catch (err) {
      expect(err).toBeInstanceOf(SubscriptionsClientError);
      const msg = (err as Error).message;
      expect(msg).not.toContain(TEST_TOKEN);
    }
  });

  test("rejects invalid cache config", () => {
    expect(() => createSubscriptionsClient({ baseUrl: BASE_URL, token: TEST_TOKEN, cacheMaxEntries: -1 })).toThrow(SubscriptionsClientError);
    expect(() => createSubscriptionsClient({ baseUrl: BASE_URL, token: TEST_TOKEN, cacheMaxEntries: 2.5 })).toThrow(SubscriptionsClientError);
    expect(() => createSubscriptionsClient({ baseUrl: BASE_URL, token: TEST_TOKEN, cacheTtlMs: 0 })).toThrow(SubscriptionsClientError);
    expect(() => createSubscriptionsClient({ baseUrl: BASE_URL, token: TEST_TOKEN, cacheTtlMs: -5 })).toThrow(SubscriptionsClientError);
  });

  test("enforces LRU max size, TTL expiration, and invalidates cache on mutations", async () => {
    let clock = 5_000;
    const { calls, fetchImpl } = captureFetch((url, init) => {
      if (url.endsWith("/subscriptions/subscribe") && init?.method === "POST") {
        return mockJson({ ok: true, channelId: CHANNEL_ID, subscribed: true, syncedRemote: false });
      }
      if (url.includes("/subscriptions/feed")) {
        return mockJson({
          ok: true,
          source: "innertube",
          authenticated: true,
          items: [],
          unreadCount: 0,
          groupUnreadCounts: {},
        });
      }
      return mockJson({ ok: true, channels: [], count: 0 });
    });

    const client = createSubscriptionsClient({
      baseUrl: BASE_URL,
      token: TEST_TOKEN,
      fetchImpl,
      cacheMaxEntries: 2,
      cacheTtlMs: 100,
      now: () => clock,
    });

    await client.getFeed({ groupId: "g1" });
    await client.getFeed({ groupId: "g2" });
    expect(calls.length).toBe(2);

    // Touch g1 so g2 is evicted when g3 is inserted.
    await client.getFeed({ groupId: "g1" });
    expect(calls.length).toBe(2);

    await client.getFeed({ groupId: "g3" });
    expect(calls.length).toBe(3);

    await client.getFeed({ groupId: "g1" });
    expect(calls.length).toBe(3);

    await client.getFeed({ groupId: "g2" });
    expect(calls.length).toBe(4);

    // TTL expiration.
    clock += 101;
    await client.getFeed({ groupId: "g2" });
    expect(calls.length).toBe(5);

    // Mutation clears cache.
    await client.subscribe({ channelId: CHANNEL_ID });
    await client.getFeed({ groupId: "g2" });
    expect(calls.length).toBe(7);

    client.clearCache();
    await client.getFeed({ groupId: "g2" });
    expect(calls.length).toBe(8);
  });

  test("aborts superseded in-flight queries cleanly", async () => {
    const aborts: string[] = [];
    const { fetchImpl } = captureFetch(async (url, init) => {
      const groupId = new URL(url).searchParams.get("groupId") ?? "";
      return new Promise<Response>((resolve, reject) => {
        const delay = groupId === "old" ? 120 : 10;
        const t = setTimeout(
          () =>
            resolve(
              mockJson({
                ok: true,
                source: "innertube",
                authenticated: true,
                items: [],
                unreadCount: groupId === "new" ? 3 : 0,
                groupUnreadCounts: {},
              }),
            ),
          delay,
        );
        init?.signal?.addEventListener(
          "abort",
          () => {
            aborts.push(groupId);
            clearTimeout(t);
            reject(new DOMException("aborted", "AbortError"));
          },
          { once: true },
        );
      });
    });

    const client = createSubscriptionsClient({ baseUrl: BASE_URL, token: TEST_TOKEN, fetchImpl });
    const oldReq = client.getFeed({ groupId: "old" }, { supersedeKey: "feed" });
    const newReq = client.getFeed({ groupId: "new" }, { supersedeKey: "feed" });

    await expect(oldReq).rejects.toMatchObject({ code: "aborted" });
    const fresh = await newReq;
    expect(fresh.unreadCount).toBe(3);
    expect(aborts).toEqual(["old"]);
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

    let aborted = false;
    const { fetchImpl } = captureFetch(async (_url, init) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          "abort",
          () => {
            aborted = true;
            reject(new DOMException("aborted", "AbortError"));
          },
          { once: true },
        );
      });
    });

    const client = createSubscriptionsClient({
      baseUrl: BASE_URL,
      token: TEST_TOKEN,
      fetchImpl,
      timeoutMs: 30_000,
    });
    const pending = client.listSubscriptions({ signal: callerController.signal });
    expect(added).toBe(1);

    client.dispose();
    client.dispose();

    expect(aborted).toBe(true);
    expect(removed).toBe(1);
    await expect(pending).rejects.toMatchObject({ code: "aborted" });
    await expect(client.listSubscriptions()).rejects.toMatchObject({ code: "aborted" });
  });
});

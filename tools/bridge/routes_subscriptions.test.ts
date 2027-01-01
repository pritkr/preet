import { describe, expect, test } from "bun:test";

import {
  createSubscriptionsRouter,
  type SubscriptionRouteHelpers,
  type SubscriptionsRouter,
} from "./routes_subscriptions";
import type { InnertubeRequestOptions } from "./innertube_resolver";

const CH_A = "UC" + "a".repeat(22);
const CH_B = "UC" + "b".repeat(22);
const CH_C = "UC" + "c".repeat(22);
const VID_1 = "vid00000001";
const VID_2 = "vid00000002";
const VID_3 = "vid00000003";
const VID_4 = "vid00000004";
const VID_SHARED = "vid00000099";

function makeHelpers(): SubscriptionRouteHelpers {
  return {
    json: (_req, status, body) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json; charset=utf-8" },
      }),
    readJson: async (req, maxBytes = 512 * 1024) => {
      if (!req.body) return { ok: true, data: {} };
      const text = await req.text();
      if (new TextEncoder().encode(text).byteLength > maxBytes) {
        return { ok: false, error: "request body too large" };
      }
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
  };
}

async function callRoute(
  router: SubscriptionsRouter,
  method: string,
  fullPath: string,
  options: {
    body?: unknown;
    rawBody?: string;
    headers?: Record<string, string>;
    helpers?: SubscriptionRouteHelpers;
  } = {},
): Promise<Response | null> {
  const helpers = options.helpers ?? makeHelpers();
  const queryIndex = fullPath.indexOf("?");
  const pathname = queryIndex >= 0 ? fullPath.slice(0, queryIndex) : fullPath;
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  const init: RequestInit = { method, headers };
  if (options.rawBody !== undefined) {
    init.body = options.rawBody;
    if (!headers["Content-Type"]) headers["Content-Type"] = "application/xml";
  } else if (options.body !== undefined) {
    init.body = JSON.stringify(options.body);
    if (!headers["Content-Type"]) headers["Content-Type"] = "application/json";
  }
  const req = new Request(`http://127.0.0.1:18923${fullPath}`, init);
  return router.handleSubscriptionsRoute(req, pathname, helpers);
}

async function jsonBody(res: Response | null): Promise<any> {
  expect(res).not.toBeNull();
  return await res!.json();
}

type ProxyResult = { status: number; body: Record<string, unknown> };
type ProxyFn = (
  endpoint: string,
  payload: Record<string, unknown>,
  anonymousOnly: boolean,
  options?: InnertubeRequestOptions,
) => Promise<ProxyResult>;

function makeProxy(
  handler: (
    endpoint: string,
    payload: Record<string, unknown>,
    anonymousOnly: boolean,
  ) => ProxyResult | Promise<ProxyResult>,
): { fn: ProxyFn; calls: Array<{ endpoint: string; payload: Record<string, unknown>; anonymousOnly: boolean }> } {
  const calls: Array<{ endpoint: string; payload: Record<string, unknown>; anonymousOnly: boolean }> = [];
  const fn: ProxyFn = async (endpoint, payload, anonymousOnly) => {
    calls.push({ endpoint, payload, anonymousOnly });
    return handler(endpoint, payload, anonymousOnly);
  };
  return { fn, calls };
}

function makeFetchMock(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
): { fn: typeof fetch; calls: Array<{ url: string; init?: RequestInit }> } {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, init });
    return handler(url, init);
  }) as unknown as typeof fetch;
  return { fn, calls };
}

function feedFixture(options: {
  items: Array<{ videoId: string; title: string; channelId?: string; publishedText?: string }>;
  continuation?: string;
}): Record<string, unknown> {
  const contents: unknown[] = options.items.map((item) => ({
    richItemRenderer: {
      content: {
        videoRenderer: {
          videoId: item.videoId,
          title: { runs: [{ text: item.title }] },
          ...(item.channelId
            ? {
                shortBylineText: {
                  runs: [
                    {
                      text: `Channel ${item.channelId}`,
                      navigationEndpoint: { browseEndpoint: { browseId: item.channelId } },
                    },
                  ],
                },
              }
            : {}),
          ...(item.publishedText ? { publishedTimeText: { simpleText: item.publishedText } } : {}),
          lengthText: { simpleText: "3:21" },
          viewCountText: { simpleText: "1.2K views" },
          thumbnail: {
            thumbnails: [{ url: "https://i.ytimg.com/vi/x/hqdefault.jpg", width: 480, height: 360 }],
          },
        },
      },
    },
  }));
  if (options.continuation) {
    contents.push({
      continuationItemRenderer: {
        continuationEndpoint: { continuationCommand: { token: options.continuation } },
      },
    });
  }
  return {
    contents: {
      twoColumnBrowseResultsRenderer: {
        tabs: [{ tabRenderer: { content: { sectionListRenderer: { contents } } } }],
      },
    },
  };
}

function rssXml(
  channelId: string,
  entries: Array<{
    videoId: string;
    title: string;
    published?: string;
    channelTitle?: string;
  }>,
): string {
  const body = entries
    .map(
      (entry) => `<entry>
    <id>yt:video:${entry.videoId}</id>
    <yt:videoId>${entry.videoId}</yt:videoId>
    <yt:channelId>${channelId}</yt:channelId>
    <title>${entry.title}</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=${entry.videoId}"/>
    <author><name>${entry.channelTitle ?? "Channel"}</name><uri>https://www.youtube.com/channel/${channelId}</uri></author>
    <published>${entry.published ?? "2026-01-01T10:00:00+00:00"}</published>
    <updated>${entry.published ?? "2026-01-01T10:00:00+00:00"}</updated>
  </entry>`,
    )
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?><feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns="http://www.w3.org/2005/Atom"><title>Channel</title>${body}</feed>`;
}

function channelBrowseFixture(): Record<string, unknown> {
  return {
    metadata: {
      channelMetadataRenderer: {
        title: "Channel A",
        description: "All about A",
        avatar: { thumbnails: [{ url: "https://yt3.googleusercontent.com/avatar.jpg" }] },
        vanityChannelUrl: "https://www.youtube.com/@channelA",
      },
    },
    header: {
      c4TabbedHeaderRenderer: {
        title: "Channel A",
        subscriberCountText: { simpleText: "1.2M subscribers" },
      },
    },
    contents: {
      twoColumnBrowseResultsRenderer: {
        tabs: [
          {
            tabRenderer: {
              content: {
                sectionListRenderer: {
                  contents: [
                    {
                      itemSectionRenderer: {
                        contents: [
                          {
                            videoRenderer: {
                              videoId: VID_1,
                              title: { simpleText: "Tab video" },
                              viewCountText: { simpleText: "10K views" },
                              lengthText: { simpleText: "4:00" },
                            },
                          },
                        ],
                      },
                    },
                    {
                      gridPlaylistRenderer: {
                        playlistId: "PL1234567890",
                        title: { runs: [{ text: "Playlist one" }] },
                        videoCountText: { runs: [{ text: "12 videos" }] },
                      },
                    },
                    {
                      backstagePostRenderer: {
                        postId: "UgkxPost1234",
                        contentText: { runs: [{ text: "Community post text" }] },
                        publishedTimeText: { simpleText: "1 day ago" },
                      },
                    },
                    {
                      reelItemRenderer: {
                        videoId: VID_2,
                        headline: { simpleText: "A short" },
                      },
                    },
                    {
                      continuationItemRenderer: {
                        continuationEndpoint: { continuationCommand: { token: "tab-next" } },
                      },
                    },
                  ],
                },
              },
            },
          },
        ],
      },
    },
  };
}

describe("subscriptions routing basics", () => {
  test("returns null for non-/subscriptions paths", async () => {
    const router = createSubscriptionsRouter({ isAuthenticated: () => false });
    const localRes = await router.handleSubscriptionsRoute(
      new Request("http://127.0.0.1:18923/local/folders"),
      "/local/folders",
      makeHelpers(),
    );
    expect(localRes).toBeNull();
    const prefixedRes = await router.handleSubscriptionsRoute(
      new Request("http://127.0.0.1:18923/subscriptions-extra"),
      "/subscriptions-extra",
      makeHelpers(),
    );
    expect(prefixedRes).toBeNull();
  });

  test("unknown /subscriptions path is 404 and wrong methods are 405", async () => {
    const router = createSubscriptionsRouter({ isAuthenticated: () => false });
    expect((await callRoute(router, "GET", "/subscriptions/unknown"))!.status).toBe(404);
    expect((await callRoute(router, "GET", "/subscriptions"))!.status).toBe(404);
    expect((await callRoute(router, "POST", "/subscriptions/feed", { body: {} }))!.status).toBe(405);
    expect((await callRoute(router, "GET", "/subscriptions/subscribe"))!.status).toBe(405);
    expect((await callRoute(router, "GET", "/subscriptions/unsubscribe"))!.status).toBe(405);
    expect((await callRoute(router, "POST", "/subscriptions/list", { body: {} }))!.status).toBe(405);
    expect((await callRoute(router, "GET", "/subscriptions/seen"))!.status).toBe(405);
    expect((await callRoute(router, "POST", "/subscriptions/export", { body: {} }))!.status).toBe(405);
    expect((await callRoute(router, "GET", "/subscriptions/import"))!.status).toBe(405);
  });
});

describe("authenticated InnerTube feed", () => {
  test("parses FEsubscriptions items, continuation, group filtering and seen badges", async () => {
    const proxy = makeProxy(() => ({
      status: 200,
      body: feedFixture({
        items: [
          { videoId: VID_1, title: "First video", channelId: CH_A, publishedText: "2 days ago" },
          { videoId: VID_2, title: "Second video", channelId: CH_A },
          { videoId: VID_3, title: "Other channel video", channelId: CH_B },
        ],
        continuation: "next-token",
      }),
    }));
    const router = createSubscriptionsRouter({
      isAuthenticated: () => true,
      proxyInnertube: proxy.fn,
      nowMs: () => 1000,
    });

    const group = (await jsonBody(
      await callRoute(router, "POST", "/subscriptions/groups", {
        body: { name: "A group", channelIds: [CH_A] },
      }),
    )).group;

    const res = await callRoute(router, "GET", "/subscriptions/feed");
    expect(res!.status).toBe(200);
    const body = await jsonBody(res);
    expect(body.ok).toBe(true);
    expect(body.source).toBe("innertube");
    expect(body.authenticated).toBe(true);
    expect(body.continuation).toBe("next-token");
    expect(body.items.length).toBe(3);
    expect(body.items[0].seen).toBe(false);
    expect(body.items[0].title).toBe("First video");
    expect(body.items[0].channelId).toBe(CH_A);
    expect(body.items[0].url).toBe(`https://www.youtube.com/watch?v=${VID_1}`);
    expect(body.items[0].thumbnailUrl).toBe("https://i.ytimg.com/vi/x/hqdefault.jpg");
    expect(body.unreadCount).toBe(3);
    expect(body.groupUnreadCounts[group.id]).toBe(2);
    expect(proxy.calls.length).toBe(1);
    expect(proxy.calls[0].endpoint).toBe("browse");
    expect(proxy.calls[0].payload).toEqual({ browseId: "FEsubscriptions" });
    expect(proxy.calls[0].anonymousOnly).toBe(false);

    await callRoute(router, "GET", "/subscriptions/feed?continuation=next-token");
    expect(proxy.calls[1].payload).toEqual({
      browseId: "FEsubscriptions",
      continuation: "next-token",
    });

    const filtered = await jsonBody(
      await callRoute(router, "GET", `/subscriptions/feed?groupId=${group.id}`),
    );
    expect(filtered.items.length).toBe(2);
    expect(filtered.items.every((item: any) => item.channelId === CH_A)).toBe(true);
    expect(filtered.unreadCount).toBe(2);

    const seenRes = await callRoute(router, "POST", "/subscriptions/seen", {
      body: { videoIds: [VID_1] },
    });
    expect(await jsonBody(seenRes)).toEqual({ ok: true, marked: 1, seenCount: 1 });

    const afterSeen = await jsonBody(await callRoute(router, "GET", "/subscriptions/feed"));
    expect(afterSeen.items.find((item: any) => item.videoId === VID_1).seen).toBe(true);
    expect(afterSeen.items.find((item: any) => item.videoId === VID_2).seen).toBe(false);
    expect(afterSeen.unreadCount).toBe(2);
    expect(afterSeen.groupUnreadCounts[group.id]).toBe(1);

    const unread = await jsonBody(await callRoute(router, "GET", "/subscriptions/feed?unreadOnly=true"));
    expect(unread.items.length).toBe(2);
    expect(unread.items.some((item: any) => item.videoId === VID_1)).toBe(false);

    const limited = await jsonBody(await callRoute(router, "GET", "/subscriptions/feed?maxItems=1"));
    expect(limited.items.length).toBe(1);

    expect((await callRoute(router, "GET", "/subscriptions/feed?groupId=bad%2Fid"))!.status).toBe(400);
    expect((await callRoute(router, "GET", "/subscriptions/feed?groupId=missing"))!.status).toBe(404);
    expect((await callRoute(router, "GET", "/subscriptions/feed?channelIds=../evil"))!.status).toBe(400);
    expect((await callRoute(router, "GET", "/subscriptions/feed?maxItems=0"))!.status).toBe(400);
    expect((await callRoute(router, "GET", "/subscriptions/feed?maxItems=999"))!.status).toBe(400);
    expect((await callRoute(router, "GET", "/subscriptions/feed?maxItems=abc"))!.status).toBe(400);
    expect(
      (await callRoute(router, "GET", `/subscriptions/feed?continuation=${"x".repeat(600)}`))!.status,
    ).toBe(400);
  });

  test("parses all supported feed video renderer variants", async () => {
    const root = {
      contents: {
        twoColumnBrowseResultsRenderer: {
          tabs: [
            {
              tabRenderer: {
                content: {
                  sectionListRenderer: {
                    contents: [
                      {
                        richItemRenderer: {
                          content: {
                            gridVideoRenderer: { videoId: VID_1, title: { simpleText: "Grid video" } },
                          },
                        },
                      },
                      {
                        richItemRenderer: {
                          content: {
                            compactVideoRenderer: {
                              videoId: VID_2,
                              title: { simpleText: "Compact video" },
                            },
                          },
                        },
                      },
                      {
                        richItemRenderer: {
                          content: {
                            reelItemRenderer: {
                              videoId: VID_3,
                              headline: { simpleText: "Reel short" },
                            },
                          },
                        },
                      },
                      {
                        musicResponsiveListItemRenderer: {
                          playlistItemData: { videoId: VID_4 },
                          flexColumns: [
                            {
                              musicResponsiveListItemFlexColumnRenderer: {
                                text: { runs: [{ text: "Music item" }] },
                              },
                            },
                            {
                              musicResponsiveListItemFlexColumnRenderer: {
                                text: {
                                  runs: [
                                    {
                                      text: "Artist",
                                      navigationEndpoint: { browseEndpoint: { browseId: CH_B } },
                                    },
                                  ],
                                },
                              },
                            },
                          ],
                        },
                      },
                    ],
                  },
                },
              },
            },
          ],
        },
      },
    };
    const proxy = makeProxy(() => ({ status: 200, body: root }));
    const router = createSubscriptionsRouter({
      isAuthenticated: () => true,
      proxyInnertube: proxy.fn,
    });
    const body = await jsonBody(await callRoute(router, "GET", "/subscriptions/feed"));
    expect(body.items.length).toBe(4);
    const byId = Object.fromEntries(body.items.map((item: any) => [item.videoId, item]));
    expect(byId[VID_1].title).toBe("Grid video");
    expect(byId[VID_1].kind).toBe("video");
    expect(byId[VID_2].title).toBe("Compact video");
    expect(byId[VID_3].title).toBe("Reel short");
    expect(byId[VID_3].kind).toBe("short");
    expect(byId[VID_4].title).toBe("Music item");
    expect(byId[VID_4].channelId).toBe(CH_B);
  });

  test("authenticated InnerTube failure falls back to RSS when local channels exist; 502 when none", async () => {
    const proxy = makeProxy(() => ({
      status: 403,
      body: { ok: false, error: "upstream secret: SAPISID=abc123" },
    }));
    const fetchMock = makeFetchMock(
      () =>
        new Response(rssXml(CH_A, [{ videoId: VID_1, title: "RSS Video" }]), { status: 200 }),
    );
    const router = createSubscriptionsRouter({
      isAuthenticated: () => true,
      proxyInnertube: proxy.fn,
      fetchImpl: fetchMock.fn,
    });

    const emptyRes = await callRoute(router, "GET", "/subscriptions/feed");
    expect(emptyRes!.status).toBe(502);
    const emptyBody = await jsonBody(emptyRes);
    expect(emptyBody.ok).toBe(false);
    expect(JSON.stringify(emptyBody)).not.toContain("SAPISID");
    expect(JSON.stringify(emptyBody)).not.toContain("abc123");

    await callRoute(router, "POST", "/subscriptions/subscribe", { body: { channelId: CH_A } });
    const res = await callRoute(router, "GET", "/subscriptions/feed");
    expect(res!.status).toBe(200);
    const body = await jsonBody(res);
    expect(body.ok).toBe(true);
    expect(body.source).toBe("rss");
    expect(body.authenticated).toBe(false);
    expect(body.items.length).toBe(1);
    expect(body.items[0].videoId).toBe(VID_1);
  });
});

describe("anonymous RSS feed", () => {
  test("fetches fixed https YouTube Atom feeds with manual redirect and merges chronologically", async () => {
    const fetchMock = makeFetchMock((url) => {
      if (url.includes(CH_A)) {
        return new Response(
          rssXml(CH_A, [
            {
              videoId: VID_1,
              title: "A &amp; B &lt;script&gt;alert(1)&lt;/script&gt;",
              published: "2026-01-01T10:00:00Z",
              channelTitle: "Channel A",
            },
            { videoId: VID_SHARED, title: "Shared video", published: "2026-01-01T09:00:00Z" },
          ]),
          { status: 200 },
        );
      }
      return new Response(
        rssXml(CH_B, [
          { videoId: VID_SHARED, title: "Shared video duplicate", published: "2026-01-01T09:00:00Z" },
          { videoId: VID_2, title: "B newest", published: "2026-01-02T10:00:00Z" },
        ]),
        { status: 200 },
      );
    });
    const router = createSubscriptionsRouter({
      isAuthenticated: () => false,
      fetchImpl: fetchMock.fn,
      nowMs: () => 1234,
    });
    await callRoute(router, "POST", "/subscriptions/subscribe", {
      body: { channelId: CH_A, title: "Channel A" },
    });
    await callRoute(router, "POST", "/subscriptions/subscribe", {
      body: { channelId: CH_B, title: "Channel B" },
    });

    const res = await callRoute(router, "GET", "/subscriptions/feed");
    expect(res!.status).toBe(200);
    const body = await jsonBody(res);
    expect(body.ok).toBe(true);
    expect(body.source).toBe("rss");
    expect(body.authenticated).toBe(false);
    expect(body.items.length).toBe(3);
    expect(body.items.map((item: any) => item.videoId)).toEqual([VID_2, VID_1, VID_SHARED]);
    const first = body.items.find((item: any) => item.videoId === VID_1);
    expect(first.title).toBe("A & B <script>alert(1)</script>");
    expect(first.channelId).toBe(CH_A);
    expect(first.channelTitle).toBe("Channel A");
    expect(first.thumbnailUrl).toBe(`https://i.ytimg.com/vi/${VID_1}/hqdefault.jpg`);
    expect(first.url).toBe(`https://www.youtube.com/watch?v=${VID_1}`);
    expect(first.seen).toBe(false);
    expect(typeof first.publishedAtMs).toBe("number");
    expect(body.unreadCount).toBe(3);

    expect(fetchMock.calls.length).toBe(2);
    const urls = fetchMock.calls.map((call) => call.url).sort();
    expect(urls).toEqual(
      [
        `https://www.youtube.com/feeds/videos.xml?channel_id=${CH_A}`,
        `https://www.youtube.com/feeds/videos.xml?channel_id=${CH_B}`,
      ].sort(),
    );
    for (const call of fetchMock.calls) {
      expect(call.init?.redirect).toBe("manual");
      expect(call.init?.method).toBe("GET");
    }
  });

  test("rejects XXE, entity declarations, redirects, HTTP errors and invalid channelIds", async () => {
    const xxeXml = `<?xml version="1.0"?><!DOCTYPE feed [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><feed><entry><yt:videoId>${VID_1}</yt:videoId><title>&xxe;</title></entry></feed>`;
    const xxeFetch = makeFetchMock(() => new Response(xxeXml, { status: 200 }));
    const xxeRouter = createSubscriptionsRouter({
      isAuthenticated: () => false,
      fetchImpl: xxeFetch.fn,
    });
    await callRoute(xxeRouter, "POST", "/subscriptions/subscribe", { body: { channelId: CH_A } });
    const xxeBody = await jsonBody(await callRoute(xxeRouter, "GET", "/subscriptions/feed"));
    expect(xxeBody.source).toBe("empty");
    expect(xxeBody.items).toEqual([]);
    expect(JSON.stringify(xxeBody)).not.toContain("root:");

    const entityXml = `<feed><!ENTITY xxe SYSTEM "file:///etc/passwd"><entry><yt:videoId>${VID_1}</yt:videoId><title>Hello</title></entry></feed>`;
    const entityFetch = makeFetchMock(() => new Response(entityXml, { status: 200 }));
    const entityRouter = createSubscriptionsRouter({
      isAuthenticated: () => false,
      fetchImpl: entityFetch.fn,
    });
    await callRoute(entityRouter, "POST", "/subscriptions/subscribe", { body: { channelId: CH_A } });
    const entityBody = await jsonBody(await callRoute(entityRouter, "GET", "/subscriptions/feed"));
    expect(entityBody.source).toBe("empty");
    expect(entityBody.items).toEqual([]);

    const redirectFetch = makeFetchMock(
      () => new Response(null, { status: 302, headers: { Location: "https://evil.example/feed.xml" } }),
    );
    const redirectRouter = createSubscriptionsRouter({
      isAuthenticated: () => false,
      fetchImpl: redirectFetch.fn,
    });
    await callRoute(redirectRouter, "POST", "/subscriptions/subscribe", { body: { channelId: CH_A } });
    const redirectBody = await jsonBody(await callRoute(redirectRouter, "GET", "/subscriptions/feed"));
    expect(redirectBody.source).toBe("empty");
    expect(redirectBody.items).toEqual([]);
    expect(redirectFetch.calls[0].init?.redirect).toBe("manual");
    expect(redirectFetch.calls[0].url).toBe(
      `https://www.youtube.com/feeds/videos.xml?channel_id=${CH_A}`,
    );

    const errorFetch = makeFetchMock(() => new Response("nope", { status: 500 }));
    const errorRouter = createSubscriptionsRouter({
      isAuthenticated: () => false,
      fetchImpl: errorFetch.fn,
    });
    await callRoute(errorRouter, "POST", "/subscriptions/subscribe", { body: { channelId: CH_A } });
    const errorBody = await jsonBody(await callRoute(errorRouter, "GET", "/subscriptions/feed"));
    expect(errorBody.source).toBe("empty");
    expect(errorBody.items).toEqual([]);

    const invalidRes = await callRoute(redirectRouter, "GET", "/subscriptions/feed?channelIds=bad%2Fid");
    expect(invalidRes!.status).toBe(400);
    expect((await callRoute(redirectRouter, "GET", "/subscriptions/feed?channelIds=bad"))!.status).toBe(400);
    expect(
      (await callRoute(redirectRouter, "GET", "/subscriptions/feed?channelIds=https://evil.example/feed"))!
        .status,
    ).toBe(400);

    const noChannelsFetch = makeFetchMock(() => new Response(rssXml(CH_A, []), { status: 200 }));
    const noChannelsRouter = createSubscriptionsRouter({
      isAuthenticated: () => false,
      fetchImpl: noChannelsFetch.fn,
    });
    const noChannelsBody = await jsonBody(await callRoute(noChannelsRouter, "GET", "/subscriptions/feed"));
    expect(noChannelsBody.source).toBe("empty");
    expect(noChannelsBody.items).toEqual([]);
    expect(noChannelsFetch.calls.length).toBe(0);
  });

  test("honors channelIds query override, channel cap, group filter and timeout", async () => {
    const overrideFetch = makeFetchMock(
      () => new Response(rssXml(CH_B, [{ videoId: VID_2, title: "B" }]), { status: 200 }),
    );
    const overrideRouter = createSubscriptionsRouter({
      isAuthenticated: () => false,
      fetchImpl: overrideFetch.fn,
    });
    const overrideBody = await jsonBody(
      await callRoute(overrideRouter, "GET", `/subscriptions/feed?channelIds=${CH_B}`),
    );
    expect(overrideBody.source).toBe("rss");
    expect(overrideBody.items[0].videoId).toBe(VID_2);
    expect(overrideFetch.calls.length).toBe(1);
    expect(overrideFetch.calls[0].url).toContain(`channel_id=${CH_B}`);

    const capFetch = makeFetchMock(() => new Response("<feed></feed>", { status: 200 }));
    const capRouter = createSubscriptionsRouter({
      isAuthenticated: () => false,
      fetchImpl: capFetch.fn,
      maxRssChannels: 2,
    });
    for (const channelId of [CH_A, CH_B, CH_C]) {
      await callRoute(capRouter, "POST", "/subscriptions/subscribe", { body: { channelId } });
    }
    const capBody = await jsonBody(await callRoute(capRouter, "GET", "/subscriptions/feed"));
    expect(capBody.source).toBe("rss");
    expect(capFetch.calls.length).toBe(2);

    const timeoutFetch = makeFetchMock(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );
    const timeoutRouter = createSubscriptionsRouter({
      isAuthenticated: () => false,
      fetchImpl: timeoutFetch.fn,
      rssTimeoutMs: 20,
    });
    await callRoute(timeoutRouter, "POST", "/subscriptions/subscribe", { body: { channelId: CH_A } });
    const started = Date.now();
    const timeoutBody = await jsonBody(await callRoute(timeoutRouter, "GET", "/subscriptions/feed"));
    expect(timeoutBody.source).toBe("empty");
    expect(timeoutBody.items).toEqual([]);
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

describe("subscribe / unsubscribe", () => {
  test("anonymous subscribe and unsubscribe validate input and update local state", async () => {
    const proxy = makeProxy(() => ({ status: 200, body: {} }));
    const router = createSubscriptionsRouter({
      isAuthenticated: () => false,
      proxyInnertube: proxy.fn,
      nowMs: () => 5000,
    });
    const channelUrl = `https://www.youtube.com/channel/${CH_A}`;
    const sub = await callRoute(router, "POST", "/subscriptions/subscribe", {
      body: { channelId: CH_A, title: "Channel A", url: channelUrl },
    });
    expect(sub!.status).toBe(200);
    expect(await jsonBody(sub)).toEqual({
      ok: true,
      channelId: CH_A,
      subscribed: true,
      syncedRemote: false,
    });
    expect(proxy.calls.length).toBe(0);
    expect(router.getState().channels).toEqual([
      { channelId: CH_A, title: "Channel A", url: channelUrl, addedAtMs: 5000 },
    ]);

    await callRoute(router, "POST", "/subscriptions/subscribe", {
      body: { channelId: CH_A, title: "Renamed" },
    });
    expect(router.getState().channels[0].title).toBe("Renamed");
    expect(router.getState().channels.length).toBe(1);

    const badBodies: unknown[] = [
      {},
      { channelId: "abc" },
      { channelId: `../${CH_A}` },
      { channelId: `${CH_A}/extra` },
      { channelId: `${CH_A}\u0000` },
      { channelId: "a".repeat(65) },
      { channelId: CH_A, title: 123 },
      { channelId: CH_A, title: "bad\ntitle" },
      { channelId: CH_A, url: `http://www.youtube.com/channel/${CH_A}` },
      { channelId: CH_A, url: `https://evil.example/channel/${CH_A}` },
      { channelId: CH_A, url: `https://user:pass@www.youtube.com/channel/${CH_A}` },
    ];
    for (const bad of badBodies) {
      const res = await callRoute(router, "POST", "/subscriptions/subscribe", { body: bad });
      expect(res!.status).toBe(400);
    }

    const unsub = await callRoute(router, "POST", "/subscriptions/unsubscribe", {
      body: { channelId: CH_A },
    });
    expect(await jsonBody(unsub)).toEqual({
      ok: true,
      channelId: CH_A,
      subscribed: false,
      syncedRemote: false,
    });
    expect(router.getState().channels).toEqual([]);
    const unsub2 = await callRoute(router, "POST", "/subscriptions/unsubscribe", {
      body: { channelId: CH_A },
    });
    expect((await jsonBody(unsub2)).subscribed).toBe(false);
  });

  test("authenticated subscribe/unsubscribe syncs remotely and redacts upstream errors", async () => {
    let mode: "ok" | "fail" | "expired" = "ok";
    const proxy = makeProxy(() => {
      if (mode === "ok") return { status: 200, body: {} };
      if (mode === "expired") {
        return { status: 401, body: { ok: false, error: "SAPISID=supersecret expired" } };
      }
      return {
        status: 500,
        body: {
          ok: false,
          error: "SENSITIVE upstream stack: Cookie=SAPISID=supersecret",
          code: "upstream_error",
        },
      };
    });
    const router = createSubscriptionsRouter({
      isAuthenticated: () => true,
      proxyInnertube: proxy.fn,
    });

    const okRes = await callRoute(router, "POST", "/subscriptions/subscribe", {
      body: { channelId: CH_A },
    });
    expect(await jsonBody(okRes)).toEqual({
      ok: true,
      channelId: CH_A,
      subscribed: true,
      syncedRemote: true,
    });
    expect(proxy.calls[0]).toEqual({
      endpoint: "subscription/subscribe",
      payload: { channelIds: [CH_A] },
      anonymousOnly: false,
    });

    mode = "fail";
    const failBody = await jsonBody(
      await callRoute(router, "POST", "/subscriptions/subscribe", { body: { channelId: CH_B } }),
    );
    expect(failBody.ok).toBe(true);
    expect(failBody.subscribed).toBe(true);
    expect(failBody.syncedRemote).toBe(false);
    expect(typeof failBody.warning).toBe("string");
    const serialized = JSON.stringify(failBody);
    expect(serialized).not.toContain("SENSITIVE");
    expect(serialized).not.toContain("SAPISID");
    expect(serialized).not.toContain("supersecret");

    mode = "expired";
    const expiredBody = await jsonBody(
      await callRoute(router, "POST", "/subscriptions/unsubscribe", { body: { channelId: CH_B } }),
    );
    expect(expiredBody.subscribed).toBe(false);
    expect(expiredBody.syncedRemote).toBe(false);
    expect(expiredBody.warning).toContain("expired");
    expect(JSON.stringify(expiredBody)).not.toContain("supersecret");

    mode = "ok";
    const unsubRes = await callRoute(router, "POST", "/subscriptions/unsubscribe", {
      body: { channelId: CH_A },
    });
    expect(await jsonBody(unsubRes)).toEqual({
      ok: true,
      channelId: CH_A,
      subscribed: false,
      syncedRemote: true,
    });
    expect(proxy.calls[proxy.calls.length - 1]).toEqual({
      endpoint: "subscription/unsubscribe",
      payload: { channelIds: [CH_A] },
      anonymousOnly: false,
    });
  });

  test("list returns sorted local subscriptions", async () => {
    const router = createSubscriptionsRouter({ isAuthenticated: () => false });
    await callRoute(router, "POST", "/subscriptions/subscribe", {
      body: { channelId: CH_B, title: "B" },
    });
    await callRoute(router, "POST", "/subscriptions/subscribe", {
      body: { channelId: CH_A, title: "A" },
    });
    const body = await jsonBody(await callRoute(router, "GET", "/subscriptions/list"));
    expect(body.ok).toBe(true);
    expect(body.count).toBe(2);
    expect(body.channels.map((channel: any) => channel.channelId)).toEqual([CH_A, CH_B]);
  });
});

describe("channel groups", () => {
  test("CRUD, dedupe, sorting, validation and 404s", async () => {
    let now = 1000;
    const router = createSubscriptionsRouter({
      isAuthenticated: () => false,
      nowMs: () => now,
    });
    const empty = await jsonBody(await callRoute(router, "GET", "/subscriptions/groups"));
    expect(empty).toEqual({ ok: true, groups: [], count: 0 });

    const badCreates: unknown[] = [
      {},
      { name: "" },
      { name: "   " },
      { name: 42 },
      { name: "bad\nname" },
      { name: "Good", icon: 5 },
      { name: "Good", icon: "x".repeat(65) },
      { name: "Good", notifyEnabled: "yes" },
      { name: "Good", channelIds: "not-array" },
      { name: "Good", channelIds: [CH_A, "../bad"] },
      { name: "Good", channelIds: [CH_A, "bad"] },
    ];
    for (const bad of badCreates) {
      const res = await callRoute(router, "POST", "/subscriptions/groups", { body: bad });
      expect(res!.status).toBe(400);
    }

    const createRes = await callRoute(router, "POST", "/subscriptions/groups", {
      body: {
        name: "  Favorites  ",
        icon: "star",
        channelIds: [CH_A, CH_A, CH_B],
        notifyEnabled: true,
      },
    });
    expect(createRes!.status).toBe(201);
    const created = await jsonBody(createRes);
    expect(created.ok).toBe(true);
    const group = created.group;
    expect(group.name).toBe("Favorites");
    expect(group.icon).toBe("star");
    expect(group.channelIds).toEqual([CH_A, CH_B]);
    expect(group.notifyEnabled).toBe(true);
    expect(group.sortOrder).toBe(0);
    expect(group.createdAtMs).toBe(1000);
    expect(group.updatedAtMs).toBe(1000);
    expect(group.id).toMatch(/^grp_[0-9a-f]{16}$/);

    now = 2000;
    const created2 = await jsonBody(
      await callRoute(router, "POST", "/subscriptions/groups", {
        body: { name: "Second", channelIds: [CH_B] },
      }),
    );
    expect(created2.group.sortOrder).toBe(1);
    expect(created2.group.notifyEnabled).toBe(false);

    now = 3000;
    const patchRes = await callRoute(router, "PATCH", `/subscriptions/groups/${group.id}`, {
      body: {
        name: "Updated",
        icon: null,
        addChannelId: CH_C,
        removeChannelId: CH_A,
        notifyEnabled: false,
        sortOrder: 5,
      },
    });
    expect(patchRes!.status).toBe(200);
    const patched = await jsonBody(patchRes);
    expect(patched.group.name).toBe("Updated");
    expect(patched.group.icon).toBeUndefined();
    expect(patched.group.channelIds).toEqual([CH_B, CH_C]);
    expect(patched.group.notifyEnabled).toBe(false);
    expect(patched.group.sortOrder).toBe(5);
    expect(patched.group.createdAtMs).toBe(1000);
    expect(patched.group.updatedAtMs).toBe(3000);

    const patch2 = await jsonBody(
      await callRoute(router, "PATCH", `/subscriptions/groups/${group.id}`, {
        body: { addChannelId: CH_B },
      }),
    );
    expect(patch2.group.channelIds).toEqual([CH_B, CH_C]);
    const patch3 = await jsonBody(
      await callRoute(router, "PATCH", `/subscriptions/groups/${group.id}`, {
        body: { channelIds: [CH_C, CH_C] },
      }),
    );
    expect(patch3.group.channelIds).toEqual([CH_C]);
    const patch4 = await jsonBody(
      await callRoute(router, "PATCH", `/subscriptions/groups/${group.id}`, {
        body: { removeChannelId: CH_A },
      }),
    );
    expect(patch4.group.channelIds).toEqual([CH_C]);

    expect(
      (await callRoute(router, "PATCH", `/subscriptions/groups/${group.id}`, { body: { name: "" } }))!
        .status,
    ).toBe(400);
    expect(
      (await callRoute(router, "PATCH", `/subscriptions/groups/${group.id}`, { body: { notifyEnabled: 1 } }))!
        .status,
    ).toBe(400);
    expect(
      (await callRoute(router, "PATCH", `/subscriptions/groups/${group.id}`, { body: { sortOrder: 1.5 } }))!
        .status,
    ).toBe(400);
    expect(
      (await callRoute(router, "PATCH", `/subscriptions/groups/${group.id}`, { body: { channelIds: [CH_A, "bad"] } }))!
        .status,
    ).toBe(400);
    expect(
      (await callRoute(router, "PATCH", `/subscriptions/groups/${group.id}`, { body: { addChannelId: "bad" } }))!
        .status,
    ).toBe(400);
    expect(
      (await callRoute(router, "PATCH", `/subscriptions/groups/${group.id}`, { body: { removeChannelId: "bad" } }))!
        .status,
    ).toBe(400);
    expect(
      (await callRoute(router, "PATCH", `/subscriptions/groups/${group.id}`, { body: { icon: 12 } }))!
        .status,
    ).toBe(400);
    expect(
      (await callRoute(router, "PATCH", "/subscriptions/groups/missing", { body: { name: "x" } }))!
        .status,
    ).toBe(404);
    expect(
      (await callRoute(router, "PATCH", "/subscriptions/groups/bad%2Fid", { body: { name: "x" } }))!
        .status,
    ).toBe(400);
    expect(
      (await callRoute(router, "PUT", `/subscriptions/groups/${group.id}`, { body: {} }))!.status,
    ).toBe(405);

    const listed = await jsonBody(await callRoute(router, "GET", "/subscriptions/groups"));
    expect(listed.count).toBe(2);
    expect(listed.groups.map((entry: any) => entry.id)).toEqual([created2.group.id, group.id]);

    const del = await callRoute(router, "DELETE", `/subscriptions/groups/${group.id}`);
    expect(del!.status).toBe(200);
    expect(await jsonBody(del)).toEqual({ ok: true, deleted: true, id: group.id });
    expect((await callRoute(router, "DELETE", `/subscriptions/groups/${group.id}`))!.status).toBe(404);
    expect((await callRoute(router, "DELETE", "/subscriptions/groups/bad%2Fid"))!.status).toBe(400);
    expect(router.getState().groups.map((entry) => entry.id)).toEqual([created2.group.id]);
  });
});

describe("channel tabs", () => {
  test("browse calls carry tab params, parse header and items, and validate input", async () => {
    const proxy = makeProxy(() => ({ status: 200, body: channelBrowseFixture() }));
    const anonRouter = createSubscriptionsRouter({
      isAuthenticated: () => false,
      proxyInnertube: proxy.fn,
    });

    const res = await callRoute(
      anonRouter,
      "GET",
      `/subscriptions/channel/${CH_A}?tab=videos&continuation=prev`,
    );
    expect(res!.status).toBe(200);
    const body = await jsonBody(res);
    expect(body.ok).toBe(true);
    expect(body.channelId).toBe(CH_A);
    expect(body.tab).toBe("videos");
    expect(body.authenticated).toBe(false);
    expect(body.continuation).toBe("tab-next");
    expect(body.header.title).toBe("Channel A");
    expect(body.header.description).toBe("All about A");
    expect(body.header.avatarUrl).toBe("https://yt3.googleusercontent.com/avatar.jpg");
    expect(body.header.subscriberCountText).toBe("1.2M subscribers");
    expect(body.header.handle).toBe("@channelA");
    expect(body.items.length).toBe(4);

    const videoItem = body.items.find((item: any) => item.videoId === VID_1);
    expect(videoItem.kind).toBe("video");
    expect(videoItem.title).toBe("Tab video");
    expect(videoItem.channelId).toBe(CH_A);
    expect(videoItem.channelTitle).toBe("Channel A");
    expect(videoItem.url).toBe(`https://www.youtube.com/watch?v=${VID_1}`);
    expect(videoItem.viewCountText).toBe("10K views");
    expect(videoItem.durationText).toBe("4:00");

    const playlistItem = body.items.find((item: any) => item.kind === "playlist");
    expect(playlistItem.playlistId).toBe("PL1234567890");
    expect(playlistItem.title).toBe("Playlist one");
    expect(playlistItem.videoCountText).toBe("12 videos");
    expect(playlistItem.url).toBe("https://www.youtube.com/playlist?list=PL1234567890");

    const postItem = body.items.find((item: any) => item.kind === "post");
    expect(postItem.postId).toBe("UgkxPost1234");
    expect(postItem.text).toBe("Community post text");
    expect(postItem.publishedText).toBe("1 day ago");

    const shortItem = body.items.find((item: any) => item.videoId === VID_2);
    expect(shortItem.kind).toBe("short");
    expect(shortItem.title).toBe("A short");

    expect(proxy.calls[0].endpoint).toBe("browse");
    expect(proxy.calls[0].payload.browseId).toBe(CH_A);
    expect(proxy.calls[0].payload.params).toBe("EgZ2aWRlb3PyBgQKAjoA");
    expect(proxy.calls[0].payload.continuation).toBe("prev");
    expect(proxy.calls[0].anonymousOnly).toBe(true);

    const expectedParams: Record<string, string> = {
      videos: "EgZ2aWRlb3PyBgQKAjoA",
      shorts: "EgZzaG9ydHPyBgUKA5oBAA==",
      live: "EgdzdHJlYW1z8gYECgJ6AA==",
      playlists: "EglwbGF5bGlzdHPyBgQKAkIA",
      community: "Eg9jb21tdW5pdHlUYWJz",
    };
    for (const [tab, params] of Object.entries(expectedParams)) {
      const tabRes = await callRoute(anonRouter, "GET", `/subscriptions/channel/${CH_A}?tab=${tab}`);
      expect(tabRes!.status).toBe(200);
      const tabBody = await jsonBody(tabRes);
      expect(tabBody.tab).toBe(tab);
      expect(proxy.calls[proxy.calls.length - 1].payload.params).toBe(params);
      expect(proxy.calls[proxy.calls.length - 1].anonymousOnly).toBe(true);
    }
    const defaultTab = await jsonBody(
      await callRoute(anonRouter, "GET", `/subscriptions/channel/${CH_A}`),
    );
    expect(defaultTab.tab).toBe("videos");

    const authRouter = createSubscriptionsRouter({
      isAuthenticated: () => true,
      proxyInnertube: proxy.fn,
    });
    await callRoute(authRouter, "GET", `/subscriptions/channel/${CH_A}?tab=shorts`);
    const lastAuthCall = proxy.calls[proxy.calls.length - 1];
    expect(lastAuthCall.anonymousOnly).toBe(false);
    expect(lastAuthCall.payload.params).toBe(expectedParams.shorts);

    expect(
      (await callRoute(anonRouter, "GET", `/subscriptions/channel/${CH_A}?tab=about`))!.status,
    ).toBe(400);
    expect(
      (await callRoute(anonRouter, "GET", `/subscriptions/channel/${CH_A}?tab=../x`))!.status,
    ).toBe(400);
    expect((await callRoute(anonRouter, "GET", "/subscriptions/channel/bad"))!.status).toBe(400);
    expect(
      (await callRoute(anonRouter, "GET", "/subscriptions/channel/bad%2F..%2Fid"))!.status,
    ).toBe(400);
    expect(
      (await callRoute(anonRouter, "GET", `/subscriptions/channel/${CH_A}?continuation=${"x".repeat(600)}`))!
        .status,
    ).toBe(400);
    expect((await callRoute(anonRouter, "POST", `/subscriptions/channel/${CH_A}`))!.status).toBe(405);
  });

  test("shorts lockup view model is parsed on the shorts tab", async () => {
    const root = {
      contents: {
        twoColumnBrowseResultsRenderer: {
          tabs: [
            {
              tabRenderer: {
                content: {
                  richGridRenderer: {
                    contents: [
                      {
                        richItemRenderer: {
                          content: {
                            shortsLockupViewModel: {
                              entityId: `shorts-shelf-item-${VID_1}`,
                              overlayMetadata: {
                                primaryText: { content: "Short title" },
                                secondaryText: { content: "5K views" },
                              },
                            },
                          },
                        },
                      },
                    ],
                  },
                },
              },
            },
          ],
        },
      },
    };
    const proxy = makeProxy(() => ({ status: 200, body: root }));
    const router = createSubscriptionsRouter({
      isAuthenticated: () => false,
      proxyInnertube: proxy.fn,
    });
    const body = await jsonBody(
      await callRoute(router, "GET", `/subscriptions/channel/${CH_A}?tab=shorts`),
    );
    expect(body.items.length).toBe(1);
    expect(body.items[0]).toMatchObject({
      kind: "short",
      videoId: VID_1,
      title: "Short title",
      viewCountText: "5K views",
    });
  });

  test("channel browse failure returns generic 502 without leaking upstream error", async () => {
    const proxy = makeProxy(() => ({
      status: 500,
      body: { ok: false, error: "upstream stack Cookie=SAPISID=secret" },
    }));
    const router = createSubscriptionsRouter({
      isAuthenticated: () => true,
      proxyInnertube: proxy.fn,
    });
    const res = await callRoute(router, "GET", `/subscriptions/channel/${CH_A}`);
    expect(res!.status).toBe(502);
    const body = await jsonBody(res);
    expect(body.ok).toBe(false);
    expect(body.error).toBe("channel browse failed");
    expect(JSON.stringify(body)).not.toContain("SAPISID");
  });
});

describe("seen tracking", () => {
  test("marks seen by videoIds, channelId and all, recalculates unread and enforces FIFO cap", async () => {
    const proxy = makeProxy(() => ({
      status: 200,
      body: feedFixture({
        items: [
          { videoId: VID_1, title: "A1", channelId: CH_A },
          { videoId: VID_2, title: "A2", channelId: CH_A },
          { videoId: VID_3, title: "B1", channelId: CH_B },
        ],
      }),
    }));
    const router = createSubscriptionsRouter({
      isAuthenticated: () => true,
      proxyInnertube: proxy.fn,
    });
    await callRoute(router, "GET", "/subscriptions/feed");

    const chRes = await callRoute(router, "POST", "/subscriptions/seen", {
      body: { channelId: CH_A },
    });
    expect(await jsonBody(chRes)).toEqual({ ok: true, marked: 2, seenCount: 2 });

    const feedAfterCh = await jsonBody(await callRoute(router, "GET", "/subscriptions/feed"));
    expect(feedAfterCh.unreadCount).toBe(1);
    expect(feedAfterCh.items.find((item: any) => item.videoId === VID_3).seen).toBe(false);
    expect(feedAfterCh.items.find((item: any) => item.videoId === VID_1).seen).toBe(true);

    const allRes = await callRoute(router, "POST", "/subscriptions/seen", { body: { all: true } });
    expect(await jsonBody(allRes)).toEqual({ ok: true, marked: 1, seenCount: 3 });

    const feedAfterAll = await jsonBody(await callRoute(router, "GET", "/subscriptions/feed"));
    expect(feedAfterAll.unreadCount).toBe(0);
    expect(feedAfterAll.items.every((item: any) => item.seen === true)).toBe(true);

    const dupRes = await callRoute(router, "POST", "/subscriptions/seen", {
      body: { videoIds: [VID_1] },
    });
    expect(await jsonBody(dupRes)).toEqual({ ok: true, marked: 0, seenCount: 3 });

    expect((await callRoute(router, "POST", "/subscriptions/seen", { body: {} }))!.status).toBe(400);
    expect(
      (await callRoute(router, "POST", "/subscriptions/seen", { body: { videoIds: "nope" } }))!.status,
    ).toBe(400);
    expect(
      (await callRoute(router, "POST", "/subscriptions/seen", { body: { videoIds: ["../bad"] } }))!.status,
    ).toBe(400);
    expect(
      (await callRoute(router, "POST", "/subscriptions/seen", { body: { channelId: "bad" } }))!.status,
    ).toBe(400);
    expect(
      (await callRoute(router, "POST", "/subscriptions/seen", { body: { all: "yes" } }))!.status,
    ).toBe(400);
    expect(
      (await callRoute(router, "POST", "/subscriptions/seen", {
        body: { videoIds: Array.from({ length: 1001 }, (_, i) => `vid${i}`.padEnd(8, "0")) },
      }))!.status,
    ).toBe(400);

    const capRouter = createSubscriptionsRouter({ isAuthenticated: () => false });
    const makeIds = (start: number, count: number) =>
      Array.from({ length: count }, (_, i) => `v${(start + i).toString().padStart(9, "0")}`);
    for (let batch = 0; batch < 5; batch++) {
      const res = await callRoute(capRouter, "POST", "/subscriptions/seen", {
        body: { videoIds: makeIds(batch * 1000, 1000) },
      });
      expect((await jsonBody(res)).ok).toBe(true);
    }
    const lastId = makeIds(5000, 1)[0];
    const lastRes = await callRoute(capRouter, "POST", "/subscriptions/seen", {
      body: { videoIds: [lastId] },
    });
    expect((await jsonBody(lastRes)).seenCount).toBe(5000);
    const state = capRouter.getState();
    expect(state.seenCount).toBe(5000);
    expect(state.seenVideoIds.length).toBe(5000);
    expect(state.seenVideoIds[0]).toBe("v000000001");
    expect(state.seenVideoIds[state.seenVideoIds.length - 1]).toBe(lastId);
    expect(state.seenVideoIds.includes("v000000000")).toBe(false);
  });
});

describe("export / import", () => {
  async function seed(router: SubscriptionsRouter, withGroups = true): Promise<void> {
    await callRoute(router, "POST", "/subscriptions/subscribe", {
      body: { channelId: CH_A, title: `Rock & Roll <script>alert(1)</script> "quoted" 'single'` },
    });
    await callRoute(router, "POST", "/subscriptions/subscribe", {
      body: { channelId: CH_B, title: "Channel B" },
    });
    if (withGroups) {
      await callRoute(router, "POST", "/subscriptions/groups", {
        body: { name: "Favorites & <b>", icon: "star", channelIds: [CH_A], notifyEnabled: true },
      });
    }
  }

  test("OPML export escapes XML and JSON/NewPipe exports are well-formed", async () => {
    const router = createSubscriptionsRouter({
      isAuthenticated: () => false,
      nowMs: () => Date.parse("2026-02-03T04:05:06.000Z"),
    });
    await seed(router);

    const opmlRes = await callRoute(router, "GET", "/subscriptions/export?format=opml");
    expect(opmlRes!.status).toBe(200);
    expect(opmlRes!.headers.get("content-type")).toContain("application/xml");
    expect(opmlRes!.headers.get("content-disposition")).toContain("preet-subscriptions.opml");
    const xml = await opmlRes!.text();
    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(xml).toContain(`channel_id=${CH_A}`);
    expect(xml).toContain(`channel_id=${CH_B}`);
    expect(xml).toContain(
      "Rock &amp; Roll &lt;script&gt;alert(1)&lt;/script&gt; &quot;quoted&quot; &apos;single&apos;",
    );
    expect(xml).toContain("Favorites &amp; &lt;b&gt;");
    expect(xml).not.toContain("<script>alert(1)</script>");
    expect(xml).not.toContain("<b>");
    expect(xml).toContain("<dateCreated>2026-02-03T04:05:06.000Z</dateCreated>");

    const jsonRes = await callRoute(router, "GET", "/subscriptions/export");
    expect(jsonRes!.status).toBe(200);
    expect(jsonRes!.headers.get("content-type")).toContain("application/json");
    expect(jsonRes!.headers.get("content-disposition")).toContain("preet-subscriptions.json");
    const jsonExport = await jsonBody(jsonRes);
    expect(jsonExport.ok).toBe(true);
    expect(jsonExport.format).toBe("json");
    expect(jsonExport.channels.length).toBe(2);
    expect(jsonExport.groups.length).toBe(1);
    expect(jsonExport.groups[0].name).toBe("Favorites & <b>");

    const newpipeRes = await callRoute(router, "GET", "/subscriptions/export?format=newpipe");
    const newpipe = await jsonBody(newpipeRes);
    expect(newpipe.ok).toBe(true);
    expect(newpipe.format).toBe("newpipe");
    expect(newpipe.subscriptions).toEqual([
      {
        service_id: 0,
        url: `https://www.youtube.com/channel/${CH_A}`,
        name: `Rock & Roll <script>alert(1)</script> "quoted" 'single'`,
      },
      {
        service_id: 0,
        url: `https://www.youtube.com/channel/${CH_B}`,
        name: "Channel B",
      },
    ]);

    expect((await callRoute(router, "GET", "/subscriptions/export?format=xml"))!.status).toBe(400);
  });

  test("OPML and JSON import round-trip, duplicate-safe merge and NewPipe support", async () => {
    const source = createSubscriptionsRouter({ isAuthenticated: () => false });
    await seed(source);
    const opmlXml = await (await callRoute(source, "GET", "/subscriptions/export?format=opml"))!.text();
    const jsonExport = await jsonBody(await callRoute(source, "GET", "/subscriptions/export?format=json"));

    const router = createSubscriptionsRouter({
      isAuthenticated: () => false,
      nowMs: () => 42,
    });
    const importRes = await callRoute(router, "POST", "/subscriptions/import", {
      body: { format: "auto", content: opmlXml },
    });
    expect(importRes!.status).toBe(200);
    expect(await jsonBody(importRes)).toEqual({
      ok: true,
      imported: 2,
      skipped: 0,
      duplicates: 1,
      total: 2,
    });
    const state = router.getState();
    expect(state.channels.map((channel) => channel.channelId)).toEqual([CH_A, CH_B]);
    expect(state.channels[0].title).toBe(`Rock & Roll <script>alert(1)</script> "quoted" 'single'`);
    expect(state.channels[1].title).toBe("Channel B");
    expect(state.channels[0].addedAtMs).toBe(42);

    const dupRes = await callRoute(router, "POST", "/subscriptions/import", {
      body: { format: "auto", content: opmlXml },
    });
    expect(await jsonBody(dupRes)).toEqual({
      ok: true,
      imported: 0,
      skipped: 0,
      duplicates: 3,
      total: 2,
    });

    const jsonRouter = createSubscriptionsRouter({ isAuthenticated: () => false });
    const jsonImport = await callRoute(jsonRouter, "POST", "/subscriptions/import", {
      body: { format: "json", content: JSON.stringify(jsonExport) },
    });
    expect(await jsonBody(jsonImport)).toEqual({
      ok: true,
      imported: 2,
      skipped: 0,
      duplicates: 0,
      total: 2,
    });
    expect(jsonRouter.getState().channels.map((channel) => channel.channelId)).toEqual([CH_A, CH_B]);

    const rawRouter = createSubscriptionsRouter({ isAuthenticated: () => false });
    const rawRes = await callRoute(rawRouter, "POST", "/subscriptions/import", {
      rawBody: opmlXml,
      headers: { "Content-Type": "application/xml" },
    });
    expect(await jsonBody(rawRes)).toEqual({
      ok: true,
      imported: 2,
      skipped: 0,
      duplicates: 1,
      total: 2,
    });

    const newpipeRouter = createSubscriptionsRouter({ isAuthenticated: () => false });
    const newpipePayload = JSON.stringify({
      app_version: "0.27.0",
      subscriptions: [
        { service_id: 0, url: `https://www.youtube.com/channel/${CH_C}`, name: "Channel C" },
        { service_id: 0, url: "https://www.youtube.com/channel/x", name: "Bad" },
      ],
    });
    const newpipeImport = await callRoute(newpipeRouter, "POST", "/subscriptions/import", {
      rawBody: newpipePayload,
      headers: { "Content-Type": "application/json" },
    });
    expect(await jsonBody(newpipeImport)).toEqual({
      ok: true,
      imported: 1,
      skipped: 1,
      duplicates: 0,
      total: 1,
    });
    expect(newpipeRouter.getState().channels[0]).toMatchObject({
      channelId: CH_C,
      title: "Channel C",
    });
  });

  test("OPML import skips invalid subscription outlines and ignores folder outlines", async () => {
    const opml = `<?xml version="1.0"?><opml version="2.0"><body><outline text="Folder"><outline type="rss" text="Good" xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=${CH_A}"/><outline type="rss" text="Bad" xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=x"/></outline></body></opml>`;
    const router = createSubscriptionsRouter({ isAuthenticated: () => false });
    const res = await callRoute(router, "POST", "/subscriptions/import", {
      body: { format: "opml", content: opml },
    });
    expect(await jsonBody(res)).toEqual({
      ok: true,
      imported: 1,
      skipped: 1,
      duplicates: 0,
      total: 1,
    });
  });

  test("import rejects XXE, prototype pollution, invalid formats and oversized content", async () => {
    const router = createSubscriptionsRouter({
      isAuthenticated: () => false,
      maxBodyBytes: 256,
    });
    const xxe = `<?xml version="1.0"?><!DOCTYPE opml [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><opml><body><outline xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=${CH_A}"/></body></opml>`;
    const xxeRes = await callRoute(router, "POST", "/subscriptions/import", {
      body: { format: "opml", content: xxe },
    });
    expect(xxeRes!.status).toBe(400);
    expect((await jsonBody(xxeRes)).ok).toBe(false);
    expect(router.getState().channels).toEqual([]);

    const polluted = `{"__proto__":{"polluted":true},"channels":[{"channelId":"${CH_A}"}]}`;
    const pollutedRes = await callRoute(router, "POST", "/subscriptions/import", {
      rawBody: polluted,
      headers: { "Content-Type": "application/json" },
    });
    expect(pollutedRes!.status).toBe(400);
    expect(({} as any).polluted).toBeUndefined();
    const pollutedWrapper = await callRoute(router, "POST", "/subscriptions/import", {
      body: { format: "json", content: polluted },
    });
    expect(pollutedWrapper!.status).toBe(400);

    expect(
      (await callRoute(router, "POST", "/subscriptions/import", {
        body: { format: "bogus", content: "{}" },
      }))!.status,
    ).toBe(400);
    expect(
      (await callRoute(router, "POST", "/subscriptions/import", {
        body: { format: "json", content: "not json" },
      }))!.status,
    ).toBe(400);
    expect(
      (await callRoute(router, "POST", "/subscriptions/import", {
        body: { format: "auto", content: "plain text" },
      }))!.status,
    ).toBe(400);
    expect(
      (await callRoute(router, "POST", "/subscriptions/import", {
        rawBody: "",
        headers: { "Content-Type": "application/xml" },
      }))!.status,
    ).toBe(400);
    expect(
      (await callRoute(router, "POST", "/subscriptions/import", {
        body: { format: "auto", content: "x".repeat(300) },
      }))!.status,
    ).toBe(413);
    expect(
      (await callRoute(router, "POST", "/subscriptions/import", {
        rawBody: "y".repeat(300),
        headers: { "Content-Type": "text/plain" },
      }))!.status,
    ).toBe(413);
  });
});

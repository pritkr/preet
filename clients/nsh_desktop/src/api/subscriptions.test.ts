import { afterEach, describe, expect, it } from "bun:test";
import {
  fetchChannelRssFeed,
  fetchChannelTab,
  fetchSubscriptionsFeed,
  parseChannelRssXml,
  parseRelativeOrIsoTimestampMs,
  parseSubscriptionsFeedResponse,
  subscribeChannel,
  unsubscribeChannel,
} from "./subscriptions";
import { setInnerTubeTransport } from "../ytmusic_live";

type FetchMock = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

function mockFetch(handler: FetchMock): typeof fetch {
  return handler as unknown as typeof fetch;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function xmlResponse(xml: string, status = 200): Response {
  return new Response(xml, {
    status,
    headers: { "Content-Type": "application/xml" },
  });
}

const NOW_MS = Date.UTC(2026, 11, 31, 12, 0, 0);

const V1 = "dQw4w9WgXcQ";
const V2 = "abcdefghijk";
const V3 = "12345678901";
const V4 = "ZyXwVuTsRqP";
const V5 = "MnOpQrStUvW";
const CH_A = "UC_alpha12345";
const CH_B = "UC_beta67890";

function videoRenderer(videoId: string, title: string, opts: {
  channelId?: string;
  channelTitle?: string;
  published?: string;
  duration?: string;
  views?: string;
  thumb?: string;
  live?: boolean;
} = {}) {
  return {
    videoRenderer: {
      videoId,
      title: { runs: [{ text: title }] },
      ownerText: {
        runs: [
          {
            text: opts.channelTitle ?? "Alpha Channel",
            navigationEndpoint: { browseEndpoint: { browseId: opts.channelId ?? CH_A } },
          },
        ],
      },
      publishedTimeText: { simpleText: opts.published ?? "" },
      lengthText: opts.duration ? { simpleText: opts.duration } : undefined,
      viewCountText: opts.views ? { simpleText: opts.views } : undefined,
      thumbnail: opts.thumb
        ? { thumbnails: [{ url: opts.thumb, width: 360, height: 202 }] }
        : undefined,
      badges: opts.live
        ? [{ metadataBadgeRenderer: { style: "BADGE_STYLE_TYPE_LIVE_NOW", label: "LIVE" } }]
        : [],
    },
  };
}

function richItem(renderer: unknown) {
  return { richItemRenderer: { content: renderer } };
}

function rssEntry(videoId: string, title: string, published: string, opts: {
  channelId?: string;
  author?: string;
  thumb?: string;
  views?: string;
} = {}) {
  return `<entry>
    <yt:videoId>${videoId}</yt:videoId>
    <yt:channelId>${opts.channelId ?? CH_A}</yt:channelId>
    <title>${title}</title>
    <author><name>${opts.author ?? "Alpha Channel"}</name></author>
    <published>${published}</published>
    <media:thumbnail url="${opts.thumb ?? "https://i.ytimg.com/vi/" + videoId + "/hqdefault.jpg"}" />
    ${opts.views ? `<media:statistics views="${opts.views}" />` : ""}
  </entry>`;
}

afterEach(() => {
  setInnerTubeTransport(null);
});

describe("subscriptions: parseRelativeOrIsoTimestampMs", () => {
  it("parses ISO timestamps", () => {
    expect(parseRelativeOrIsoTimestampMs("2026-12-31T11:00:00+00:00", NOW_MS)).toBe(
      Date.UTC(2026, 11, 31, 11, 0, 0),
    );
    expect(parseRelativeOrIsoTimestampMs("2024-01-02T03:04:05Z", NOW_MS)).toBe(
      Date.UTC(2024, 0, 2, 3, 4, 5),
    );
  });

  it("parses YouTube relative time strings", () => {
    expect(parseRelativeOrIsoTimestampMs("just now", NOW_MS)).toBe(NOW_MS);
    expect(parseRelativeOrIsoTimestampMs("2 hours ago", NOW_MS)).toBe(NOW_MS - 2 * 3600_000);
    expect(parseRelativeOrIsoTimestampMs("3 days ago", NOW_MS)).toBe(NOW_MS - 3 * 86400_000);
    expect(parseRelativeOrIsoTimestampMs("1 week ago", NOW_MS)).toBe(NOW_MS - 7 * 86400_000);
    expect(parseRelativeOrIsoTimestampMs("Streamed 5 hours ago", NOW_MS)).toBe(NOW_MS - 5 * 3600_000);
    expect(parseRelativeOrIsoTimestampMs("Premiered 2 days ago", NOW_MS)).toBe(NOW_MS - 2 * 86400_000);
    expect(parseRelativeOrIsoTimestampMs("1 month ago", NOW_MS)).toBe(NOW_MS - 30 * 86400_000);
    expect(parseRelativeOrIsoTimestampMs("1 year ago", NOW_MS)).toBe(NOW_MS - 365 * 86400_000);
    expect(parseRelativeOrIsoTimestampMs("an hour ago", NOW_MS)).toBe(NOW_MS - 3600_000);
    expect(parseRelativeOrIsoTimestampMs("45 minutes ago", NOW_MS)).toBe(NOW_MS - 45 * 60_000);
  });

  it("returns 0 for empty, malformed, or unknown text", () => {
    expect(parseRelativeOrIsoTimestampMs("", NOW_MS)).toBe(0);
    expect(parseRelativeOrIsoTimestampMs("not a date", NOW_MS)).toBe(0);
    expect(parseRelativeOrIsoTimestampMs(null as unknown as string, NOW_MS)).toBe(0);
    expect(parseRelativeOrIsoTimestampMs("soon", NOW_MS)).toBe(0);
  });
});

describe("subscriptions: parseSubscriptionsFeedResponse", () => {
  it("parses richItemRenderer videoRenderer items, dedupes, and sorts newest-first", () => {
    const json = {
      onResponseReceivedActions: [
        {
          appendContinuationItemsAction: {
            continuationItems: [
              richItem(videoRenderer(V1, "Older", { published: "2 days ago", duration: "3:45", views: "1,234 views" })),
              richItem(videoRenderer(V2, "Newest", { published: "2 hours ago", channelId: CH_B, channelTitle: "Beta", thumb: "https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg" })),
              richItem(videoRenderer(V1, "Duplicate Older", { published: "1 hour ago" })),
              {
                continuationItemRenderer: {
                  continuationEndpoint: { continuationCommand: { token: "CONT_TOKEN_1" } },
                },
              },
            ],
          },
        },
      ],
    };
    const parsed = parseSubscriptionsFeedResponse(json, NOW_MS);
    expect(parsed.continuation).toBe("CONT_TOKEN_1");
    expect(parsed.items.map((i) => i.videoId)).toEqual([V2, V1]);
    expect(parsed.items[0]).toEqual({
      videoId: V2,
      channelId: CH_B,
      channelTitle: "Beta",
      title: "Newest",
      publishedAtMs: NOW_MS - 2 * 3600_000,
      thumbnailUrl: "https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg",
    });
    expect(parsed.items[1]).toEqual({
      videoId: V1,
      channelId: CH_A,
      channelTitle: "Alpha Channel",
      title: "Older",
      publishedAtMs: NOW_MS - 2 * 86400_000,
      durationText: "3:45",
      durationMs: 225_000,
      viewCountText: "1,234 views",
    });
  });

  it("parses grid, compact, reel/shorts, and music list renderers", () => {
    const json = {
      contents: {
        gridRenderer: {
          items: [
            {
              gridVideoRenderer: {
                videoId: V3,
                title: { simpleText: "Grid Item" },
                shortBylineText: {
                  runs: [{ text: "Alpha", navigationEndpoint: { browseEndpoint: { browseId: CH_A } } }],
                },
                publishedTimeText: { simpleText: "3 days ago" },
                viewCountText: { simpleText: "10 views" },
              },
            },
            {
              compactVideoRenderer: {
                videoId: V4,
                title: { simpleText: "Compact Item" },
                shortBylineText: { simpleText: "Beta" },
                longBylineText: {
                  runs: [{ text: "Beta", navigationEndpoint: { browseEndpoint: { browseId: CH_B } } }],
                },
                publishedTimeText: { simpleText: "1 week ago" },
                lengthText: { simpleText: "1:02:03" },
              },
            },
            {
              reelItemRenderer: {
                videoId: V5,
                headline: { simpleText: "Reel Item" },
                viewCountText: { simpleText: "5K views" },
                navigationEndpoint: {
                  reelWatchEndpoint: { videoId: V5, channelId: CH_A },
                },
              },
            },
            {
              shortsLockupViewModel: {
                entityId: "shorts-shelf-item-" + V1,
                overlayMetadata: {
                  primaryText: { content: "Short Item" },
                  secondaryText: { content: "2K views" },
                },
                onTap: { innertubeCommand: { reelWatchEndpoint: { videoId: V1, channelId: CH_B } } },
              },
            },
            {
              musicResponsiveListItemRenderer: {
                playlistItemData: { videoId: V2 },
                flexColumns: [
                  { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: "Music Row" }] } } },
                  {
                    musicResponsiveListItemFlexColumnRenderer: {
                      text: {
                        runs: [
                          { text: "Alpha", navigationEndpoint: { browseEndpoint: { browseId: CH_A } } },
                          { text: " • Album" },
                        ],
                      },
                    },
                  },
                  { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: "99 views" }] } } },
                ],
                fixedColumns: [
                  { musicResponsiveListItemFixedColumnRenderer: { text: { runs: [{ text: "4:05" }] } } },
                ],
              },
            },
          ],
        },
      },
    };
    const parsed = parseSubscriptionsFeedResponse(json, NOW_MS);
    const byId = new Map(parsed.items.map((item) => [item.videoId, item]));
    expect(byId.size).toBe(5);
    expect(byId.get(V3)?.title).toBe("Grid Item");
    expect(byId.get(V4)?.durationMs).toBe(3_723_000);
    expect(byId.get(V4)?.channelId).toBe(CH_B);
    expect(byId.get(V5)?.isShort).toBe(true);
    expect(byId.get(V5)?.isLive).toBeUndefined();
    expect(byId.get(V1)?.isShort).toBe(true);
    expect(byId.get(V1)?.title).toBe("Short Item");
    expect(byId.get(V2)?.channelTitle).toBe("Alpha");
    expect(byId.get(V2)?.durationMs).toBe(245_000);
    expect(byId.get(V2)?.viewCountText).toBe("99 views");
    // Newest-first: V3 (3 days) > V4 (1 week old) > V5/V1/V2 (epoch 0)
    expect(parsed.items[0].videoId).toBe(V3);
    expect(parsed.items[1].videoId).toBe(V4);
    expect(parsed.items.slice(2).map((i) => i.videoId)).toEqual([V5, V1, V2]);
  });

  it("marks live items and handles malformed/non-object JSON", () => {
    const json = { items: [richItem(videoRenderer(V1, "Live Now", { live: true }))] };
    const parsed = parseSubscriptionsFeedResponse(json, NOW_MS);
    expect(parsed.items[0].isLive).toBe(true);
    expect(parseSubscriptionsFeedResponse(null, NOW_MS).items).toEqual([]);
    expect(parseSubscriptionsFeedResponse("nope", NOW_MS).items).toEqual([]);
  });
});

describe("subscriptions: parseChannelRssXml", () => {
  it("parses Atom entries with entities, thumbnails, views, and newest-first order", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/">
        <title>Alpha Channel</title>
        ${rssEntry(V1, "Older &amp; <strong>Bold</strong>", "2026-12-29T12:00:00+00:00", { views: "1234" })}
        ${rssEntry(V2, "Newest Video", "2026-12-31T10:00:00+00:00", { channelId: CH_B, author: "Beta Channel", views: "1500000" })}
        ${rssEntry(V1, "Duplicate", "2026-12-30T12:00:00+00:00")}
      </feed>`;
    const items = parseChannelRssXml(xml);
    expect(items.map((i) => i.videoId)).toEqual([V2, V1]);
    expect(items[0]).toEqual({
      videoId: V2,
      channelId: CH_B,
      channelTitle: "Beta Channel",
      title: "Newest Video",
      publishedAtMs: Date.UTC(2026, 11, 31, 10, 0, 0),
      viewCountText: "1.5M views",
      thumbnailUrl: `https://i.ytimg.com/vi/${V2}/hqdefault.jpg`,
    });
    expect(items[1].title).toBe("Older & Bold");
    expect(items[1].viewCountText).toBe("1.2K views");
  });

  it("uses fallbackChannelId when yt:channelId is missing", () => {
    const xml = `<feed>${rssEntry(V1, "No Channel", "2026-12-31T10:00:00+00:00", { channelId: "" })}</feed>`;
    const items = parseChannelRssXml(xml, CH_A);
    expect(items).toHaveLength(1);
    expect(items[0].channelId).toBe(CH_A);
    expect(items[0].channelTitle).toBe("Alpha Channel");
  });

  it("rejects DTD/entity declarations and malformed input without throwing", () => {
    const doctype = `<!DOCTYPE feed [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>${rssEntry(V1, "Evil", "2026-12-31T10:00:00+00:00")}`;
    expect(parseChannelRssXml(doctype)).toEqual([]);
    expect(parseChannelRssXml(`<feed><!ENTITY x "y">${rssEntry(V1, "Evil", "2026-12-31T10:00:00+00:00")}</feed>`)).toEqual([]);
    expect(parseChannelRssXml("")).toEqual([]);
    expect(parseChannelRssXml("<feed></feed>")).toEqual([]);
    expect(parseChannelRssXml(null as unknown as string)).toEqual([]);
  });
});

describe("subscriptions: fetchSubscriptionsFeed / fetchChannelRssFeed", () => {
  it("fetches InnerTube FEsubscriptions with direct fetch and parses items", async () => {
    let seenUrl = "";
    let seenBody: Record<string, unknown> = {};
    const fetchImpl = mockFetch(async (input, init) => {
      seenUrl = String(input);
      seenBody = JSON.parse(String(init?.body ?? "{}"));
      return jsonResponse({
        contents: {
          items: [
            richItem(videoRenderer(V1, "Feed Video", { published: "2 hours ago" })),
            richItem(videoRenderer(V2, "Feed Video 2", { published: "3 hours ago" })),
          ],
        },
        continuationCommand: { token: "NEXT_TOKEN" },
      });
    });
    const res = await fetchSubscriptionsFeed({ fetchImpl, nowMs: NOW_MS, maxItems: 1 });
    expect(seenUrl).toBe("https://www.youtube.com/youtubei/v1/browse");
    expect(seenBody.browseId).toBe("FEsubscriptions");
    expect(res.ok).toBe(true);
    expect(res.source).toBe("innertube");
    expect(res.authenticated).toBe(false);
    expect(res.items.map((i) => i.videoId)).toEqual([V1]);
    expect(res.continuation).toBe("NEXT_TOKEN");
  });

  it("uses the registered InnerTube transport when no fetchImpl is given", async () => {
    let endpoint = "";
    let body: Record<string, unknown> = {};
    setInnerTubeTransport(async (ep, payload) => {
      endpoint = ep;
      body = payload;
      return {
        contents: {
          items: [richItem(videoRenderer(V1, "Transport Video", { published: "1 hour ago" }))],
        },
      };
    });
    const res = await fetchSubscriptionsFeed({ nowMs: NOW_MS });
    expect(endpoint).toBe("browse");
    expect(body.browseId).toBe("FEsubscriptions");
    expect(res.ok).toBe(true);
    expect(res.source).toBe("innertube");
    expect(res.authenticated).toBe(true);
    expect(res.items).toHaveLength(1);
    expect(res.items[0].title).toBe("Transport Video");
  });

  it("aggregates RSS feeds in anonymousOnly mode and passes strict HTTPS URLs", async () => {
    const urls: string[] = [];
    const fetchImpl = mockFetch(async (input) => {
      const url = String(input);
      urls.push(url);
      const xml = `<feed>${rssEntry(V1, "Rss Alpha", "2026-12-31T11:00:00+00:00")}${rssEntry(V2, "Rss Alpha 2", "2026-12-30T11:00:00+00:00")}</feed>`;
      return xmlResponse(xml);
    });
    const res = await fetchSubscriptionsFeed({
      anonymousOnly: true,
      channelIds: [CH_A, CH_A, "bad id/../x"],
      fetchImpl,
      maxItems: 5,
      nowMs: NOW_MS,
    });
    expect(urls).toEqual([
      `https://www.youtube.com/feeds/videos.xml?channel_id=${CH_A}`,
    ]);
    expect(res.ok).toBe(true);
    expect(res.source).toBe("rss");
    expect(res.authenticated).toBe(false);
    expect(res.items.map((i) => i.videoId)).toEqual([V1, V2]);
  });

  it("falls back to RSS when InnerTube fails and channelIds are provided", async () => {
    const fetchImpl = mockFetch(async (input) => {
      const url = String(input);
      if (url.includes("youtubei")) return jsonResponse({ error: "boom" }, 403);
      return xmlResponse(`<feed>${rssEntry(V3, "Fallback Video", "2026-12-31T11:00:00+00:00")}</feed>`);
    });
    const res = await fetchSubscriptionsFeed({
      channelIds: [CH_A],
      fetchImpl,
      nowMs: NOW_MS,
    });
    expect(res.ok).toBe(true);
    expect(res.source).toBe("rss");
    expect(res.items.map((i) => i.videoId)).toEqual([V3]);
  });

  it("returns a sanitized failure when no source is available", async () => {
    const fetchImpl = mockFetch(async () =>
      jsonResponse({ error: "denied" }, 500),
    );
    const res = await fetchSubscriptionsFeed({ fetchImpl, nowMs: NOW_MS });
    expect(res.ok).toBe(false);
    expect(res.source).toBe("empty");
    expect(res.items).toEqual([]);
    expect(res.error).toContain("HTTP 500");
    expect(res.error).not.toMatch(/cookie|sapisid/i);

    const aborted = new AbortController();
    aborted.abort();
    const abortedRes = await fetchSubscriptionsFeed({ fetchImpl, signal: aborted.signal });
    expect(abortedRes.ok).toBe(false);
    expect(abortedRes.error).toBe("Request aborted");
  });

  it("fetchChannelRssFeed caps per channel, dedupes, and fails gracefully", async () => {
    const fetchImpl = mockFetch(async (input) => {
      const url = String(input);
      const isBeta = url.includes(CH_B);
      const xml = isBeta
        ? `<feed>${rssEntry(V2, "Beta New", "2026-12-31T11:00:00+00:00", { channelId: CH_B })}</feed>`
        : `<feed>${rssEntry(V1, "Alpha 1", "2026-12-31T11:00:00+00:00")}${rssEntry(V3, "Alpha 2", "2026-12-30T11:00:00+00:00")}</feed>`;
      return xmlResponse(xml);
    });
    const res = await fetchChannelRssFeed([CH_A, CH_B], { fetchImpl, maxPerChannel: 1 });
    expect(res.ok).toBe(true);
    expect(res.source).toBe("rss");
    expect(res.items.map((i) => i.videoId)).toEqual([V1, V2]);

    const failing = mockFetch(async () => new Response("nope", { status: 503 }));
    const failed = await fetchChannelRssFeed([CH_A], { fetchImpl: failing });
    expect(failed.ok).toBe(false);
    expect(failed.error).toContain("HTTP 503");

    const invalid = await fetchChannelRssFeed(["bad id", ""]);
    expect(invalid.ok).toBe(false);
    expect(invalid.source).toBe("empty");
  });
});

describe("subscriptions: fetchChannelTab", () => {
  const headerJson = {
    header: {
      pageHeaderViewModel: {
        title: { runs: [{ text: "Alpha Channel" }] },
        metadata: {
          contentMetadataViewModel: {
            metadataRows: [
              { metadataParts: [{ text: { content: "@alphaMusic" } }, { text: { content: "1.2M subscribers" } }] },
            ],
          },
        },
        avatar: {
          image: { thumbnails: [{ url: "https://yt3.googleusercontent.com/avatar.jpg" }] },
        },
      },
    },
    metadata: {
      channelMetadataRenderer: {
        externalId: CH_A,
        title: "Alpha Channel",
        description: "Channel description",
        vanityChannelUrl: "https://www.youtube.com/@alphaMusic",
        avatar: { thumbnails: [{ url: "https://yt3.googleusercontent.com/avatar.jpg" }] },
        banner: { thumbnails: [{ url: "https://yt3.googleusercontent.com/banner.jpg" }] },
      },
    },
  };

  it("parses channel videos tab header and items", async () => {
    let seenBody: Record<string, unknown> = {};
    const fetchImpl = mockFetch(async (_input, init) => {
      seenBody = JSON.parse(String(init?.body ?? "{}"));
      return jsonResponse({
        ...headerJson,
        contents: {
          items: [richItem(videoRenderer(V1, "Tab Video", { published: "2 hours ago" }))],
        },
      });
    });
    const res = await fetchChannelTab(CH_A, "videos", { fetchImpl, nowMs: NOW_MS });
    expect(seenBody.browseId).toBe(CH_A);
    expect(seenBody.params).toBe("EgZ2aWRlb3PyBgQKAjoA");
    expect(res.ok).toBe(true);
    expect(res.tab).toBe("videos");
    expect(res.channelId).toBe(CH_A);
    expect(res.header).toEqual({
      channelId: CH_A,
      title: "Alpha Channel",
      handle: "@alphaMusic",
      subscriberCountText: "1.2M subscribers",
      description: "Channel description",
      avatarUrl: "https://yt3.googleusercontent.com/avatar.jpg",
      bannerUrl: "https://yt3.googleusercontent.com/banner.jpg",
    });
    expect(res.items.map((i) => i.videoId)).toEqual([V1]);
  });

  it("marks shorts tab items as shorts and supports live tab", async () => {
    const fetchImpl = mockFetch(async (input, init) => {
      const body = JSON.parse(String(init?.body ?? "{}"));
      if (body.params === "EgdzdHJlYW1z8gYECgJ6AA%3D%3D") {
        return jsonResponse({
          contents: { items: [richItem(videoRenderer(V2, "Live Stream", { live: true }))] },
        });
      }
      return jsonResponse({
        contents: { items: [richItem(videoRenderer(V3, "Short One"))] },
      });
    });
    const shorts = await fetchChannelTab(CH_A, "shorts", { fetchImpl, nowMs: NOW_MS });
    expect(shorts.ok).toBe(true);
    expect(shorts.tab).toBe("shorts");
    expect(shorts.items[0].isShort).toBe(true);
    const live = await fetchChannelTab(CH_A, "live", { fetchImpl, nowMs: NOW_MS });
    expect(live.ok).toBe(true);
    expect(live.tab).toBe("live");
    expect(live.items[0].isLive).toBe(true);
  });

  it("parses playlists tab grid and lockup playlists", async () => {
    const fetchImpl = mockFetch(async () =>
      jsonResponse({
        contents: {
          items: [
            {
              gridPlaylistRenderer: {
                playlistId: "PL1111111111",
                title: { simpleText: "Grid Playlist" },
                videoCountText: { simpleText: "12 videos" },
                thumbnail: { thumbnails: [{ url: "https://i.ytimg.com/vi/PL1111111111/hqdefault.jpg" }] },
              },
            },
            {
              lockupViewModel: {
                contentId: "PL2222222222",
                contentType: "LOCKUP_CONTENT_TYPE_PLAYLIST",
                metadata: {
                  lockupMetadataViewModel: {
                    title: { content: "Lockup Playlist" },
                    metadata: [
                      {
                        contentMetadataViewModel: {
                          metadataRows: [
                            { metadataParts: [{ text: { content: "7 videos" } }] },
                          ],
                        },
                      },
                    ],
                  },
                },
                contentImage: {
                  thumbnailViewModel: {
                    thumbnailViewModel: {
                      image: { sources: [{ url: "https://i.ytimg.com/vi/PL2222222222/hqdefault.jpg" }] },
                    },
                  },
                },
              },
            },
          ],
          continuation: undefined,
        },
      }),
    );
    const res = await fetchChannelTab(CH_A, "playlists", { fetchImpl });
    expect(res.ok).toBe(true);
    expect(res.playlists).toEqual([
      {
        playlistId: "PL1111111111",
        title: "Grid Playlist",
        videoCountText: "12 videos",
        thumbnailUrl: "https://i.ytimg.com/vi/PL1111111111/hqdefault.jpg",
      },
      {
        playlistId: "PL2222222222",
        title: "Lockup Playlist",
        videoCountText: "7 videos",
        thumbnailUrl: "https://i.ytimg.com/vi/PL2222222222/hqdefault.jpg",
      },
    ]);
    expect(res.items).toEqual([]);
  });

  it("parses community tab posts", async () => {
    const fetchImpl = mockFetch(async () =>
      jsonResponse({
        contents: {
          items: [
            {
              backstagePostRenderer: {
                postId: "UgkxPost1",
                authorText: { simpleText: "Alpha Channel" },
                publishedTimeText: { simpleText: "2 days ago" },
                contentText: { runs: [{ text: "Hello community!" }] },
                voteCount: { simpleText: "42" },
                replyCount: { simpleText: "3" },
              },
            },
          ],
          continuationCommand: { token: "POSTS_TOKEN" },
        },
      }),
    );
    const res = await fetchChannelTab(CH_A, "community", { fetchImpl });
    expect(res.ok).toBe(true);
    expect(res.tab).toBe("community");
    expect(res.communityPosts).toEqual([
      {
        postId: "UgkxPost1",
        authorName: "Alpha Channel",
        publishedText: "2 days ago",
        contentText: "Hello community!",
        voteCountText: "42",
        replyCountText: "3",
      },
    ]);
    expect(res.continuation).toBe("POSTS_TOKEN");
  });

  it("validates inputs, uses transport, and sanitizes errors", async () => {
    const fetchImpl = mockFetch(async () => jsonResponse({}));
    const badChannel = await fetchChannelTab("bad id/../x", "videos", { fetchImpl });
    expect(badChannel.ok).toBe(false);
    expect(badChannel.error).toBe("Invalid channel id");
    const badTab = await fetchChannelTab(CH_A, "bogus" as unknown as "videos", { fetchImpl });
    expect(badTab.ok).toBe(false);
    expect(badTab.error).toBe("Unsupported channel tab");

    let endpoint = "";
    setInnerTubeTransport(async (ep) => {
      endpoint = ep;
      return {
        header: { c4TabbedHeaderRenderer: { channelId: CH_A, title: "Transport Title" } },
        contents: { items: [richItem(videoRenderer(V4, "Transport Tab Video"))] },
      };
    });
    const viaTransport = await fetchChannelTab(CH_A, "videos", { nowMs: NOW_MS });
    expect(endpoint).toBe("browse");
    expect(viaTransport.ok).toBe(true);
    expect(viaTransport.header?.title).toBe("Transport Title");
    expect(viaTransport.items[0].videoId).toBe(V4);

    setInnerTubeTransport(async () => {
      throw new Error("request to https://www.youtube.com/x?token=SECRET123 failed cookie=SAPISID");
    });
    const failed = await fetchChannelTab(CH_A, "videos");
    expect(failed.ok).toBe(false);
    expect(failed.error).not.toContain("SECRET123");
    expect(failed.error).not.toContain("SAPISID");
    expect(failed.items).toEqual([]);
  });
});

describe("subscriptions: subscribeChannel / unsubscribeChannel", () => {
  it("posts subscribe/unsubscribe and returns subscribed state", async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchImpl = mockFetch(async (input, init) => {
      calls.push({ url: String(input), body: JSON.parse(String(init?.body ?? "{}")) });
      return jsonResponse({ responseContext: {} });
    });
    const sub = await subscribeChannel(CH_A, { fetchImpl });
    expect(sub).toEqual({ ok: true, subscribed: true });
    const unsub = await unsubscribeChannel(CH_A, { fetchImpl });
    expect(unsub).toEqual({ ok: true, subscribed: false });
    expect(calls[0].url).toBe("https://www.youtube.com/youtubei/v1/subscription/subscribe");
    expect(calls[0].body.channelIds).toEqual([CH_A]);
    expect(calls[1].url).toBe("https://www.youtube.com/youtubei/v1/subscription/unsubscribe");
  });

  it("validates channel ids, reports HTTP failures, and redacts secrets", async () => {
    const invalidSub = await subscribeChannel("bad id");
    expect(invalidSub.ok).toBe(false);
    expect(invalidSub.subscribed).toBe(false);
    expect(invalidSub.error).toBe("Invalid channel id");
    const invalidUnsub = await unsubscribeChannel("", { fetchImpl: mockFetch(async () => jsonResponse({})) });
    expect(invalidUnsub.ok).toBe(false);
    expect(invalidUnsub.subscribed).toBe(true);

    const failing = mockFetch(async () => new Response("denied", { status: 403 }));
    const failedSub = await subscribeChannel(CH_A, { fetchImpl: failing });
    expect(failedSub.ok).toBe(false);
    expect(failedSub.subscribed).toBe(false);
    expect(failedSub.error).toContain("HTTP 403");
    const failedUnsub = await unsubscribeChannel(CH_A, { fetchImpl: failing });
    expect(failedUnsub.ok).toBe(false);
    expect(failedUnsub.subscribed).toBe(true);

    const leaky = mockFetch(async () => {
      throw new Error("failed https://www.youtube.com/feed?po_token=SECRET&api_key=KEY");
    });
    const redacted = await subscribeChannel(CH_A, { fetchImpl: leaky });
    expect(redacted.ok).toBe(false);
    expect(redacted.error).not.toContain("SECRET");
    expect(redacted.error).not.toContain("KEY");
  });

  it("uses the registered transport for mutations when no fetchImpl is passed", async () => {
    const seen: string[] = [];
    setInnerTubeTransport(async (endpoint, body) => {
      seen.push(endpoint);
      expect(body.channelIds).toEqual([CH_B]);
      return { responseContext: {} };
    });
    const sub = await subscribeChannel(CH_B);
    expect(sub).toEqual({ ok: true, subscribed: true });
    const unsub = await unsubscribeChannel(CH_B);
    expect(unsub).toEqual({ ok: true, subscribed: false });
    expect(seen).toEqual(["subscription/subscribe", "subscription/unsubscribe"]);
  });
});

describe("subscriptions: adversarial RSS fallback, 429 rate-limit & empty feed", () => {
  it("falls back to anonymous RSS when InnerTube returns an empty feed and channelIds exist", async () => {
    const urls: string[] = [];
    const fetchImpl = mockFetch(async (input) => {
      const url = String(input);
      urls.push(url);
      if (url.includes("/youtubei/v1/browse")) {
        return jsonResponse({ contents: { items: [] } });
      }
      return new Response(
        `<feed>${rssEntry(V1, "Fallback Upload", "2026-12-31T08:00:00+00:00", { channelId: CH_A })}</feed>`,
        { status: 200, headers: { "Content-Type": "application/atom+xml" } },
      );
    });
    const res = await fetchSubscriptionsFeed({
      fetchImpl,
      channelIds: [CH_A],
      nowMs: NOW_MS,
    });
    expect(urls.some((u) => u.includes("/youtubei/v1/browse"))).toBe(true);
    expect(urls.some((u) => u.includes(`channel_id=${CH_A}`))).toBe(true);
    expect(res.ok).toBe(true);
    expect(res.source).toBe("rss");
    expect(res.authenticated).toBe(false);
    expect(res.items.map((i) => i.videoId)).toEqual([V1]);
  });

  it("handles HTTP 429 rate-limit gracefully with fallback to RSS and partial RSS failure", async () => {
    const fetchImpl429WithRss = mockFetch(async (input) => {
      const url = String(input);
      if (url.includes("/youtubei/v1/browse")) {
        return new Response("Too Many Requests", {
          status: 429,
          headers: { "Retry-After": "30" },
        });
      }
      if (url.includes(CH_A)) {
        return new Response("Rate limited", { status: 429 });
      }
      return new Response(
        `<feed>${rssEntry(V2, "Surviving Channel", "2026-12-31T09:00:00+00:00", { channelId: CH_B })}</feed>`,
        { status: 200, headers: { "Content-Type": "application/atom+xml" } },
      );
    });
    const partial = await fetchSubscriptionsFeed({
      fetchImpl: fetchImpl429WithRss,
      channelIds: [CH_A, CH_B],
      nowMs: NOW_MS,
    });
    expect(partial.ok).toBe(true);
    expect(partial.source).toBe("rss");
    expect(partial.items.map((i) => i.videoId)).toEqual([V2]);

    const fetchImplAll429 = mockFetch(async () => new Response("Too Many Requests", { status: 429 }));
    const failed = await fetchSubscriptionsFeed({
      fetchImpl: fetchImplAll429,
      channelIds: [CH_A],
      nowMs: NOW_MS,
    });
    expect(failed.ok).toBe(false);
    expect(failed.source).toBe("rss");
    expect(failed.items).toEqual([]);
    expect(failed.error).toContain("429");
  });

  it("returns ok empty feed when InnerTube succeeds with zero items and no channelIds", async () => {
    const fetchImpl = mockFetch(async () => jsonResponse({ contents: { items: [] } }));
    const res = await fetchSubscriptionsFeed({ fetchImpl, nowMs: NOW_MS });
    expect(res.ok).toBe(true);
    expect(res.source).toBe("innertube");
    expect(res.items).toEqual([]);
  });

  it("returns ok empty RSS feed when channel Atom feed has zero entries", async () => {
    const fetchImpl = mockFetch(
      async () =>
        new Response(`<?xml version="1.0"?><feed><title>Empty Channel</title></feed>`, {
          status: 200,
          headers: { "Content-Type": "application/atom+xml" },
        }),
    );
    const res = await fetchChannelRssFeed([CH_A], { fetchImpl });
    expect(res.ok).toBe(true);
    expect(res.source).toBe("rss");
    expect(res.items).toEqual([]);
  });

  it("respects aborted AbortSignal without calling fetch", async () => {
    let called = false;
    const controller = new AbortController();
    controller.abort();
    const fetchImpl = mockFetch(async () => {
      called = true;
      return jsonResponse({});
    });
    const res = await fetchSubscriptionsFeed({
      fetchImpl,
      signal: controller.signal,
      channelIds: [CH_A],
    });
    expect(called).toBe(false);
    expect(res.ok).toBe(false);
    expect(res.error).toContain("aborted");
  });
});

describe("subscriptions performance & large-list stress tests", () => {
  it("parses and sorts a 1,500-item mixed InnerTube feed with zero NaN timestamps", () => {
    const count = 1500;
    const relativeTimes = [
      "just now",
      "12 minutes ago",
      "2 hours ago",
      "1 day ago",
      "3 days ago",
      "1 week ago",
      "2 months ago",
      "bad timestamp",
      "",
    ];
    const items = Array.from({ length: count }, (_, i) => {
      const id = `vid_${String(i).padStart(5, "0")}`;
      const published = relativeTimes[i % relativeTimes.length];
      if (i % 3 === 0) {
        return richItem(
          videoRenderer(id, `Video ${i}`, {
            channelId: `UC_CH_${i % 40}`,
            channelTitle: `Channel ${i % 40}`,
            published,
            duration: "4:15",
            views: `${i} views`,
          }),
        );
      }
      if (i % 3 === 1) {
        return {
          gridVideoRenderer: {
            videoId: id,
            title: { simpleText: `Grid ${i}` },
            shortBylineText: {
              runs: [
                {
                  text: `Channel ${i % 40}`,
                  navigationEndpoint: { browseEndpoint: { browseId: `UC_CH_${i % 40}` } },
                },
              ],
            },
            publishedTimeText: { simpleText: published },
          },
        };
      }
      return {
        reelItemRenderer: {
          videoId: id,
          headline: { simpleText: `Short ${i}` },
          viewCountText: { simpleText: `${i} views` },
          navigationEndpoint: {
            reelWatchEndpoint: { videoId: id, channelId: `UC_CH_${i % 40}` },
          },
        },
      };
    });

    items.push({
      continuationItemRenderer: {
        continuationEndpoint: { continuationCommand: { token: "SUBS_PERF_CONT" } },
      },
    } as never);

    const payload = {
      onResponseReceivedActions: [
        { appendContinuationItemsAction: { continuationItems: items } },
      ],
    };

    const start = performance.now();
    const parsed = parseSubscriptionsFeedResponse(payload, NOW_MS);
    const elapsedMs = performance.now() - start;

    expect(parsed.items).toHaveLength(count);
    expect(parsed.continuation).toBe("SUBS_PERF_CONT");
    for (let i = 0; i < parsed.items.length; i++) {
      const ts = parsed.items[i].publishedAtMs;
      expect(Number.isFinite(ts)).toBe(true);
      expect(Number.isNaN(ts)).toBe(false);
      expect(ts).toBeGreaterThanOrEqual(0);
      if (i > 0) {
        expect(parsed.items[i - 1].publishedAtMs).toBeGreaterThanOrEqual(ts);
      }
    }
    expect(elapsedMs).toBeLessThan(5000);
  });

  it("deduplicates 2,000 feed items (4x duplicates) keeping first-seen titles in O(n log n)", () => {
    const uniqueCount = 500;
    const total = uniqueCount * 4;
    const items = Array.from({ length: total }, (_, i) => {
      const idIndex = i % uniqueCount;
      const round = Math.floor(i / uniqueCount);
      const id = `dup_${String(idIndex).padStart(4, "0")}`;
      const hoursAgo = (idIndex % 24) + 1;
      return richItem(
        videoRenderer(id, `round-${round}-item-${idIndex}`, {
          published: `${hoursAgo} hours ago`,
        }),
      );
    });

    const start = performance.now();
    const parsed = parseSubscriptionsFeedResponse(
      { contents: { items } },
      NOW_MS,
    );
    const elapsedMs = performance.now() - start;

    expect(parsed.items).toHaveLength(uniqueCount);
    for (let i = 0; i < parsed.items.length; i++) {
      expect(parsed.items[i].title.startsWith("round-0-")).toBe(true);
      if (i > 0) {
        expect(parsed.items[i - 1].publishedAtMs).toBeGreaterThanOrEqual(
          parsed.items[i].publishedAtMs,
        );
      }
    }
    expect(elapsedMs).toBeLessThan(5000);
  });

  it("parses and dedupes a 1,200-entry RSS Atom feed under the 2MB limit", () => {
    const uniqueCount = 1000;
    const entries: string[] = [];
    for (let i = 0; i < 1200; i++) {
      const idIndex = i % uniqueCount;
      const id = `rss_${String(idIndex).padStart(5, "0")}`;
      const day = String((idIndex % 28) + 1).padStart(2, "0");
      const hour = String(idIndex % 24).padStart(2, "0");
      entries.push(
        `<entry><yt:videoId>${id}</yt:videoId><yt:channelId>${CH_A}</yt:channelId><title>RSS ${i}</title><published>2026-12-${day}T${hour}:00:00Z</published></entry>`,
      );
    }
    const xml = `<feed>${entries.join("")}</feed>`;
    expect(xml.length).toBeLessThan(2 * 1024 * 1024);

    const start = performance.now();
    const parsed = parseChannelRssXml(xml);
    const elapsedMs = performance.now() - start;

    expect(parsed).toHaveLength(uniqueCount);
    for (let i = 0; i < parsed.length; i++) {
      expect(Number.isFinite(parsed[i].publishedAtMs)).toBe(true);
      expect(parsed[i].publishedAtMs).toBeGreaterThanOrEqual(0);
      if (i > 0) {
        expect(parsed[i - 1].publishedAtMs).toBeGreaterThanOrEqual(parsed[i].publishedAtMs);
      }
    }
    expect(elapsedMs).toBeLessThan(5000);
  });

  it("never produces NaN from parseRelativeOrIsoTimestampMs across 1,000+ adversarial inputs", () => {
    const inputs = [
      "",
      "   ",
      "not a date",
      "NaN hours ago",
      "Infinity days ago",
      "-5 minutes ago",
      "99999999999999999 years ago",
      "2026-99-99T99:99:99Z",
      "2026-12-31T10:00:00+00:00",
      "Streamed 3 hours ago",
      "just now",
    ];
    for (let i = 0; i < 1000; i++) {
      const sample = inputs[i % inputs.length];
      const now = i % 5 === 0 ? Number.NaN : i % 7 === 0 ? -100 : NOW_MS;
      const ms = parseRelativeOrIsoTimestampMs(sample, now);
      expect(Number.isFinite(ms)).toBe(true);
      expect(Number.isNaN(ms)).toBe(false);
      expect(ms).toBeGreaterThanOrEqual(0);
    }
  });
});

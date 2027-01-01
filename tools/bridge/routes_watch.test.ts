import { beforeEach, describe, expect, it } from "bun:test";

import {
  CACHE_TTL_MS,
  clearSponsorBlockRydCaches,
  DEFAULT_SPONSOR_CATEGORIES,
  RYD_API_BASE,
  SPONSORBLOCK_API_BASE,
} from "../../clients/nsh_desktop/src/api/sponsorblock_ryd";
import {
  INNERTUBE_NEXT_URL,
  INNERTUBE_TIMEOUT_MAX_MS,
  MAX_CONTINUATION_LENGTH,
  SPONSORBLOCK_TIMEOUT_MAX_MS,
  createWatchRouter,
  type WatchRouteHelpers,
} from "./routes_watch";

interface RecordedCall {
  readonly url: string;
  readonly init: RequestInit | undefined;
}

type FetchHandler = (
  url: string,
  init: RequestInit | undefined,
) => Response | Promise<Response>;

function makeFetch(handler: FetchHandler): {
  fetchImpl: typeof fetch;
  calls: RecordedCall[];
} {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: unknown, init?: RequestInit) => {
    let url = "";
    if (typeof input === "string") url = input;
    else if (input instanceof URL) url = input.toString();
    else if (input !== null && typeof input === "object" && "url" in input) {
      url = String((input as { url: unknown }).url);
    }
    calls.push({ url, init });
    return handler(url, init);
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeHelpers(overrides: Partial<WatchRouteHelpers> = {}): WatchRouteHelpers {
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
    ...overrides,
  };
}

function makeReq(method: string, path: string): Request {
  return new Request(`http://127.0.0.1:18923${path}`, { method });
}

async function readBody(res: Response): Promise<Record<string, any>> {
  return (await res.json()) as Record<string, any>;
}

function parseBody(init: RequestInit | undefined): Record<string, any> {
  const raw = init?.body;
  if (typeof raw !== "string") return {};
  return JSON.parse(raw) as Record<string, any>;
}

function commentsNextPayload(options: {
  commentId: string;
  text: string;
  newestToken?: string;
  topToken?: string;
  nextToken?: string;
}) {
  return {
    engagementPanels: [
      {
        engagementPanelSectionListRenderer: {
          panelIdentifier: "comment-section-renderer-pwa",
          content: {
            sectionListRenderer: {
              header: {
                commentsHeaderRenderer: {
                  countText: { runs: [{ text: "2" }, { text: " Comments" }] },
                },
                sortFilterSubMenuRenderer: {
                  subMenuItems: [
                    {
                      title: { simpleText: "Top comments" },
                      continuation: {
                        reloadContinuationData: {
                          continuation: options.topToken ?? "TOP_TOKEN",
                        },
                      },
                    },
                    {
                      title: { simpleText: "Newest first" },
                      continuation: {
                        reloadContinuationData: {
                          continuation: options.newestToken ?? "NEWEST_TOKEN",
                        },
                      },
                    },
                  ],
                },
              },
              contents: [
                {
                  itemSectionRenderer: {
                    contents: [
                      {
                        commentThreadRenderer: {
                          comment: {
                            commentRenderer: {
                              commentId: options.commentId,
                              authorText: { simpleText: "Author" },
                              contentText: { runs: [{ text: options.text }] },
                              publishedTimeText: { runs: [{ text: "1 day ago" }] },
                              voteCount: { simpleText: "7" },
                            },
                          },
                        },
                      },
                      ...(options.nextToken
                        ? [
                            {
                              continuationItemRenderer: {
                                continuationEndpoint: {
                                  continuationCommand: { token: options.nextToken },
                                },
                              },
                            },
                          ]
                        : []),
                    ],
                  },
                },
              ],
            },
          },
        },
      },
    ],
  };
}

beforeEach(() => {
  clearSponsorBlockRydCaches();
});

describe("watch router routing and methods", () => {
  it("returns null for non-/watch/ paths without calling fetch", async () => {
    const { fetchImpl, calls } = makeFetch(() => jsonResponse({}));
    const router = createWatchRouter({ fetchImpl });
    const helpers = makeHelpers();
    expect(await router.handleWatchRoute(makeReq("GET", "/local/tracks"), "/local/tracks", helpers)).toBeNull();
    expect(await router.handleWatchRoute(makeReq("GET", "/watch"), "/watch", helpers)).toBeNull();
    expect(await router.handleWatchRoute(makeReq("GET", "/health"), "/health", helpers)).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it("returns 404 for unknown /watch/ paths", async () => {
    const { fetchImpl, calls } = makeFetch(() => jsonResponse({}));
    const router = createWatchRouter({ fetchImpl });
    const res = await router.handleWatchRoute(makeReq("GET", "/watch/nope"), "/watch/nope", makeHelpers());
    expect(res?.status).toBe(404);
    expect(await readBody(res as Response)).toEqual({ ok: false, error: "not found" });
    expect(calls).toHaveLength(0);
  });

  it("rejects unsupported methods with 405 and Allow: GET", async () => {
    const { fetchImpl, calls } = makeFetch(() => jsonResponse({}));
    const router = createWatchRouter({ fetchImpl });
    const helpers = makeHelpers();
    for (const path of [
      "/watch/comments?videoId=dQw4w9WgXcQ",
      "/watch/replies?continuation=TOKEN",
      "/watch/chapters?videoId=dQw4w9WgXcQ",
      "/watch/ryd?videoId=dQw4w9WgXcQ",
      "/watch/sponsorblock?videoId=dQw4w9WgXcQ",
    ]) {
      for (const method of ["POST", "PUT", "DELETE", "HEAD"]) {
        const res = await router.handleWatchRoute(makeReq(method, path), path.split("?")[0], helpers);
        expect(res?.status).toBe(405);
        expect(res?.headers.get("Allow")).toBe("GET");
        const body = await readBody(res as Response);
        expect(body.ok).toBe(false);
      }
    }
    expect(calls).toHaveLength(0);
  });

  it("propagates CORS headers from helpers on success and error responses", async () => {
    const { fetchImpl } = makeFetch(() =>
      jsonResponse({
        engagementPanels: [
          {
            engagementPanelSectionListRenderer: {
              panelIdentifier: "comment-section-renderer-pwa",
              content: {
                sectionListRenderer: {
                  contents: [
                    {
                      itemSectionRenderer: {
                        contents: [
                          {
                            commentThreadRenderer: {
                              comment: {
                                commentRenderer: {
                                  commentId: "c1",
                                  authorText: { simpleText: "A" },
                                  contentText: { simpleText: "hi" },
                                },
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
      }),
    );
    const router = createWatchRouter({ fetchImpl });
    const helpers = makeHelpers();
    const ok = await router.handleWatchRoute(
      makeReq("GET", "/watch/comments?videoId=dQw4w9WgXcQ"),
      "/watch/comments",
      helpers,
    );
    expect(ok?.status).toBe(200);
    expect(ok?.headers.get("Cache-Control")).toBe("no-store");
    expect(ok?.headers.get("Vary")).toBe("Origin");
    const bad = await router.handleWatchRoute(
      makeReq("GET", "/watch/comments?videoId=bad%20id"),
      "/watch/comments",
      helpers,
    );
    expect(bad?.status).toBe(400);
    expect(bad?.headers.get("Cache-Control")).toBe("no-store");
  });
});

describe("GET /watch/comments", () => {
  it("fetches InnerTube next and returns the parsed CommentsPage", async () => {
    const { fetchImpl, calls } = makeFetch(() =>
      jsonResponse(
        commentsNextPayload({
          commentId: "c1",
          text: "Top comment",
          nextToken: "NEXT_PAGE",
        }),
      ),
    );
    const router = createWatchRouter({ fetchImpl });
    const res = await router.handleWatchRoute(
      makeReq("GET", "/watch/comments?videoId=dQw4w9WgXcQ"),
      "/watch/comments",
      makeHelpers(),
    );
    expect(res?.status).toBe(200);
    const body = await readBody(res as Response);
    expect(body.totalCount).toBe(2);
    expect(body.continuation).toBe("NEXT_PAGE");
    expect(body.sortTokens).toEqual({ top: "TOP_TOKEN", newest: "NEWEST_TOKEN" });
    expect(body.comments).toHaveLength(1);
    expect(body.comments[0].id).toBe("c1");
    expect(body.comments[0].text).toBe("Top comment");
    expect(body.comments[0].likeCount).toBe(7);

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(INNERTUBE_NEXT_URL);
    expect(calls[0].init?.method).toBe("POST");
    const headers = calls[0].init?.headers as Record<string, string>;
    expect(headers["Content-Type"]).toBe("application/json");
    expect(headers.Cookie).toBeUndefined();
    expect(headers.Authorization).toBeUndefined();
    expect(headers["X-Youtube-Client-Name"]).toBe("1");
    const sent = parseBody(calls[0].init);
    expect(sent.videoId).toBe("dQw4w9WgXcQ");
    expect(sent.continuation).toBeUndefined();
    expect(sent.context.client.clientName).toBe("WEB");
  });

  it("follows the newest sort token with a second InnerTube request", async () => {
    const { fetchImpl, calls } = makeFetch((_url, init) => {
      const sent = parseBody(init);
      if (sent.continuation === "NEWEST_TOKEN") {
        return jsonResponse(
          commentsNextPayload({ commentId: "c-new", text: "Newest comment" }),
        );
      }
      return jsonResponse(
        commentsNextPayload({
          commentId: "c-top",
          text: "Top comment",
          newestToken: "NEWEST_TOKEN",
        }),
      );
    });
    const router = createWatchRouter({ fetchImpl });
    const res = await router.handleWatchRoute(
      makeReq("GET", "/watch/comments?videoId=dQw4w9WgXcQ&sort=newest"),
      "/watch/comments",
      makeHelpers(),
    );
    expect(res?.status).toBe(200);
    const body = await readBody(res as Response);
    expect(body.comments).toHaveLength(1);
    expect(body.comments[0].id).toBe("c-new");
    expect(body.comments[0].text).toBe("Newest comment");
    expect(calls).toHaveLength(2);
    expect(parseBody(calls[0].init).videoId).toBe("dQw4w9WgXcQ");
    expect(parseBody(calls[1].init).continuation).toBe("NEWEST_TOKEN");
  });

  it("returns the initial page for sort=newest when no newest token exists", async () => {
    const payload = commentsNextPayload({ commentId: "c-only", text: "Only" });
    delete (payload as any).engagementPanels[0].engagementPanelSectionListRenderer.content.sectionListRenderer.header.sortFilterSubMenuRenderer;
    const { fetchImpl, calls } = makeFetch(() => jsonResponse(payload));
    const router = createWatchRouter({ fetchImpl });
    const res = await router.handleWatchRoute(
      makeReq("GET", "/watch/comments?videoId=dQw4w9WgXcQ&sort=newest"),
      "/watch/comments",
      makeHelpers(),
    );
    expect(res?.status).toBe(200);
    expect((await readBody(res as Response)).comments[0].id).toBe("c-only");
    expect(calls).toHaveLength(1);
  });

  it("uses the continuation parameter for paging requests", async () => {
    const { fetchImpl, calls } = makeFetch(() =>
      jsonResponse(commentsNextPayload({ commentId: "c-page2", text: "Second page" })),
    );
    const router = createWatchRouter({ fetchImpl });
    const res = await router.handleWatchRoute(
      makeReq("GET", "/watch/comments?videoId=dQw4w9WgXcQ&continuation=PAGE_2_TOKEN"),
      "/watch/comments",
      makeHelpers(),
    );
    expect(res?.status).toBe(200);
    expect((await readBody(res as Response)).comments[0].id).toBe("c-page2");
    expect(calls).toHaveLength(1);
    const sent = parseBody(calls[0].init);
    expect(sent.continuation).toBe("PAGE_2_TOKEN");
  });

  it("rejects invalid videoId, sort, and continuation with 400 and no fetch", async () => {
    const { fetchImpl, calls } = makeFetch(() => jsonResponse({}));
    const router = createWatchRouter({ fetchImpl });
    const helpers = makeHelpers();
    const invalidQueries = [
      "/watch/comments",
      "/watch/comments?videoId=",
      "/watch/comments?videoId=%20%20",
      "/watch/comments?videoId=bad%20id",
      "/watch/comments?videoId=abc%2Fdef",
      "/watch/comments?videoId=" + "a".repeat(129),
      "/watch/comments?videoId=dQw4w9WgXcQ&sort=oldest",
      "/watch/comments?videoId=dQw4w9WgXcQ&sort=",
      "/watch/comments?videoId=dQw4w9WgXcQ&continuation=",
      "/watch/comments?videoId=dQw4w9WgXcQ&continuation=" + "a".repeat(MAX_CONTINUATION_LENGTH + 1),
      "/watch/comments?videoId=dQw4w9WgXcQ&continuation=bad%00token",
      "/watch/comments?videoId=dQw4w9WgXcQ&continuation=bad%0Atoken",
    ];
    for (const query of invalidQueries) {
      const res = await router.handleWatchRoute(makeReq("GET", query), "/watch/comments", helpers);
      expect(res?.status).toBe(400);
      const body = await readBody(res as Response);
      expect(body.ok).toBe(false);
    }
    expect(calls).toHaveLength(0);
  });

  it("returns 502 when InnerTube fails, times out, or returns malformed JSON", async () => {
    let mode: "500" | "badjson" | "throw" = "500";
    const { fetchImpl } = makeFetch(() => {
      if (mode === "500") return jsonResponse({ error: "nope" }, 500);
      if (mode === "badjson") return new Response("{not json", { status: 200 });
      throw new Error("network down");
    });
    const router = createWatchRouter({ fetchImpl });
    const helpers = makeHelpers();
    for (const nextMode of ["500", "badjson", "throw"] as const) {
      mode = nextMode;
      const res = await router.handleWatchRoute(
        makeReq("GET", "/watch/comments?videoId=dQw4w9WgXcQ"),
        "/watch/comments",
        helpers,
      );
      expect(res?.status).toBe(502);
      const body = await readBody(res as Response);
      expect(body.ok).toBe(false);
    }
  });

  it("aborts upstream requests that exceed timeoutMs", async () => {
    let signalSeen: AbortSignal | undefined;
    const { fetchImpl } = makeFetch((_url, init) => {
      signalSeen = init?.signal ?? undefined;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      });
    });
    const router = createWatchRouter({ fetchImpl, timeoutMs: 20 });
    const started = Date.now();
    const res = await router.handleWatchRoute(
      makeReq("GET", "/watch/comments?videoId=dQw4w9WgXcQ"),
      "/watch/comments",
      makeHelpers(),
    );
    expect(res?.status).toBe(502);
    expect(Date.now() - started).toBeLessThan(1500);
    expect(signalSeen?.aborted).toBe(true);
  });
});

describe("GET /watch/replies", () => {
  it("returns parsed replies plus next continuation", async () => {
    const { fetchImpl, calls } = makeFetch(() =>
      jsonResponse({
        onResponseReceivedEndpoints: [
          {
            appendContinuationItemsAction: {
              continuationItems: [
                {
                  commentRenderer: {
                    commentId: "r1",
                    authorText: { simpleText: "Replier" },
                    contentText: { simpleText: "Reply body" },
                    voteCount: { simpleText: "3" },
                  },
                },
                {
                  continuationItemRenderer: {
                    continuationEndpoint: { continuationCommand: { token: "NEXT_REPLIES" } },
                  },
                },
              ],
            },
          },
        ],
      }),
    );
    const router = createWatchRouter({ fetchImpl });
    const res = await router.handleWatchRoute(
      makeReq("GET", "/watch/replies?continuation=REPLY_TOKEN_1"),
      "/watch/replies",
      makeHelpers(),
    );
    expect(res?.status).toBe(200);
    const body = await readBody(res as Response);
    expect(body.replies).toHaveLength(1);
    expect(body.replies[0].id).toBe("r1");
    expect(body.replies[0].text).toBe("Reply body");
    expect(body.continuation).toBe("NEXT_REPLIES");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(INNERTUBE_NEXT_URL);
    expect(parseBody(calls[0].init).continuation).toBe("REPLY_TOKEN_1");
  });

  it("omits continuation when there is no next page", async () => {
    const { fetchImpl } = makeFetch(() => jsonResponse({}));
    const router = createWatchRouter({ fetchImpl });
    const res = await router.handleWatchRoute(
      makeReq("GET", "/watch/replies?continuation=ONLY_PAGE"),
      "/watch/replies",
      makeHelpers(),
    );
    expect(res?.status).toBe(200);
    const body = await readBody(res as Response);
    expect(body).toEqual({ replies: [] });
  });

  it("rejects invalid continuation tokens with 400", async () => {
    const { fetchImpl, calls } = makeFetch(() => jsonResponse({}));
    const router = createWatchRouter({ fetchImpl });
    const helpers = makeHelpers();
    for (const query of [
      "/watch/replies",
      "/watch/replies?continuation=",
      "/watch/replies?continuation=%20",
      "/watch/replies?continuation=" + "x".repeat(MAX_CONTINUATION_LENGTH + 1),
      "/watch/replies?continuation=tok%00en",
      "/watch/replies?continuation=tok%09en",
    ]) {
      const res = await router.handleWatchRoute(makeReq("GET", query), "/watch/replies", helpers);
      expect(res?.status).toBe(400);
    }
    expect(calls).toHaveLength(0);
  });

  it("returns 502 when the upstream request fails", async () => {
    const { fetchImpl } = makeFetch(() => jsonResponse({}, 503));
    const router = createWatchRouter({ fetchImpl });
    const res = await router.handleWatchRoute(
      makeReq("GET", "/watch/replies?continuation=TOKEN"),
      "/watch/replies",
      makeHelpers(),
    );
    expect(res?.status).toBe(502);
  });
});

describe("GET /watch/chapters", () => {
  it("returns parsed chapters from next playerOverlays and engagement panels", async () => {
    const { fetchImpl, calls } = makeFetch(() =>
      jsonResponse({
        playerOverlays: {
          playerOverlayRenderer: {
            decoratedPlayerBarRenderer: {
              decoratedPlayerBarRenderer: {
                playerBar: {
                  multiMarkersPlayerBarRenderer: {
                    markersMap: [
                      {
                        value: {
                          chapters: [
                            {
                              chapterRenderer: {
                                title: { simpleText: "Intro" },
                                timeRangeStartMillis: 0,
                                thumbnail: {
                                  thumbnails: [{ url: "https://i.ytimg.com/vi/x/hq.jpg" }],
                                },
                              },
                            },
                            {
                              chapterRenderer: {
                                title: { simpleText: "Next" },
                                timeRangeStartMillis: 45000,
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
          },
        },
      }),
    );
    const router = createWatchRouter({ fetchImpl });
    const res = await router.handleWatchRoute(
      makeReq("GET", "/watch/chapters?videoId=dQw4w9WgXcQ"),
      "/watch/chapters",
      makeHelpers(),
    );
    expect(res?.status).toBe(200);
    const body = await readBody(res as Response);
    expect(body.chapters).toEqual([
      {
        title: "Intro",
        startMs: 0,
        endMs: 45000,
        thumbnailUrl: "https://i.ytimg.com/vi/x/hq.jpg",
      },
      { title: "Next", startMs: 45000 },
    ]);
    expect(calls).toHaveLength(1);
    expect(parseBody(calls[0].init).videoId).toBe("dQw4w9WgXcQ");
  });

  it("rejects invalid videoId and upstream failures", async () => {
    const bad = makeFetch(() => jsonResponse({}));
    const routerBad = createWatchRouter({ fetchImpl: bad.fetchImpl });
    const resBad = await routerBad.handleWatchRoute(
      makeReq("GET", "/watch/chapters?videoId=bad%20id"),
      "/watch/chapters",
      makeHelpers(),
    );
    expect(resBad?.status).toBe(400);
    expect(bad.calls).toHaveLength(0);

    const fail = makeFetch(() => jsonResponse({}, 500));
    const routerFail = createWatchRouter({ fetchImpl: fail.fetchImpl });
    const resFail = await routerFail.handleWatchRoute(
      makeReq("GET", "/watch/chapters?videoId=dQw4w9WgXcQ"),
      "/watch/chapters",
      makeHelpers(),
    );
    expect(resFail?.status).toBe(502);
  });
});

describe("GET /watch/ryd", () => {
  it("returns RYD stats", async () => {
    const { fetchImpl, calls } = makeFetch(() =>
      jsonResponse({ likes: 100, dislikes: 10, rating: 4.5 }),
    );
    const router = createWatchRouter({ fetchImpl });
    const res = await router.handleWatchRoute(
      makeReq("GET", "/watch/ryd?videoId=dQw4w9WgXcQ"),
      "/watch/ryd",
      makeHelpers(),
    );
    expect(res?.status).toBe(200);
    expect(await readBody(res as Response)).toEqual({
      stats: { likes: 100, dislikes: 10, rating: 4.5 },
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${RYD_API_BASE}?videoId=dQw4w9WgXcQ`);
  });

  it("returns stats null on upstream error, timeout, or invalid payload", async () => {
    const { fetchImpl } = makeFetch(() => jsonResponse({ error: "down" }, 500));
    const router = createWatchRouter({ fetchImpl });
    const res = await router.handleWatchRoute(
      makeReq("GET", "/watch/ryd?videoId=rydErrorId"),
      "/watch/ryd",
      makeHelpers(),
    );
    expect(res?.status).toBe(200);
    expect(await readBody(res as Response)).toEqual({ stats: null });

    const invalidFetch = makeFetch(() => jsonResponse({ likes: "bad" }));
    const invalidRouter = createWatchRouter({ fetchImpl: invalidFetch.fetchImpl });
    const invalidRes = await invalidRouter.handleWatchRoute(
      makeReq("GET", "/watch/ryd?videoId=rydInvalidId"),
      "/watch/ryd",
      makeHelpers(),
    );
    expect(await readBody(invalidRes as Response)).toEqual({ stats: null });

    const slowFetch = makeFetch(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );
    const slowRouter = createWatchRouter({ fetchImpl: slowFetch.fetchImpl, timeoutMs: 20 });
    const slowRes = await slowRouter.handleWatchRoute(
      makeReq("GET", "/watch/ryd?videoId=rydSlowId"),
      "/watch/ryd",
      makeHelpers(),
    );
    expect(slowRes?.status).toBe(200);
    expect(await readBody(slowRes as Response)).toEqual({ stats: null });
  });

  it("rejects invalid videoId with 400 and no fetch", async () => {
    const { fetchImpl, calls } = makeFetch(() => jsonResponse({}));
    const router = createWatchRouter({ fetchImpl });
    const res = await router.handleWatchRoute(
      makeReq("GET", "/watch/ryd?videoId=bad%2Fid"),
      "/watch/ryd",
      makeHelpers(),
    );
    expect(res?.status).toBe(400);
    expect(calls).toHaveLength(0);
  });
});

describe("GET /watch/sponsorblock", () => {
  it("uses k-anonymity URL and validates categories", async () => {
    const videoId = "dQw4w9WgXcQ";
    const { fetchImpl, calls } = makeFetch(() =>
      jsonResponse([
        {
          videoID: videoId,
          segments: [
            { category: "sponsor", segment: [10, 25] },
            { category: "intro", segment: [0, 5] },
          ],
        },
      ]),
    );
    const router = createWatchRouter({ fetchImpl });
    const res = await router.handleWatchRoute(
      makeReq("GET", `/watch/sponsorblock?videoId=${videoId}&categories=sponsor,intro`),
      "/watch/sponsorblock",
      makeHelpers(),
    );
    expect(res?.status).toBe(200);
    const body = await readBody(res as Response);
    expect(body.segments).toEqual([
      { startMs: 0, endMs: 5000, category: "intro", uuid: "intro:0-5000" },
      { startMs: 10000, endMs: 25000, category: "sponsor", uuid: "sponsor:10000-25000" },
    ]);
    expect(calls).toHaveLength(1);
    const url = calls[0].url;
    expect(url.startsWith(`${SPONSORBLOCK_API_BASE}/5f6b?`)).toBe(true);
    expect(url).not.toContain(videoId);
    const parsedUrl = new URL(url);
    expect(JSON.parse(parsedUrl.searchParams.get("categories") ?? "[]")).toEqual([
      "sponsor",
      "intro",
    ]);
  });

  it("defaults to DEFAULT_SPONSOR_CATEGORIES when categories is absent", async () => {
    const { fetchImpl, calls } = makeFetch(() => jsonResponse([]));
    const router = createWatchRouter({ fetchImpl });
    const res = await router.handleWatchRoute(
      makeReq("GET", "/watch/sponsorblock?videoId=defaultCatsId"),
      "/watch/sponsorblock",
      makeHelpers(),
    );
    expect(res?.status).toBe(200);
    expect(await readBody(res as Response)).toEqual({ segments: [] });
    expect(calls).toHaveLength(1);
    const parsedUrl = new URL(calls[0].url);
    expect(JSON.parse(parsedUrl.searchParams.get("categories") ?? "[]")).toEqual([
      ...DEFAULT_SPONSOR_CATEGORIES,
    ]);
  });

  it("dedupes valid categories and permits interaction/selfpromo", async () => {
    const { fetchImpl, calls } = makeFetch(() => jsonResponse([]));
    const router = createWatchRouter({ fetchImpl });
    const res = await router.handleWatchRoute(
      makeReq(
        "GET",
        "/watch/sponsorblock?videoId=dedupeCatsId&categories=interaction,selfpromo,interaction",
      ),
      "/watch/sponsorblock",
      makeHelpers(),
    );
    expect(res?.status).toBe(200);
    const parsedUrl = new URL(calls[0].url);
    expect(JSON.parse(parsedUrl.searchParams.get("categories") ?? "[]")).toEqual([
      "interaction",
      "selfpromo",
    ]);
  });

  it("rejects invalid videoId and categories with 400 and no fetch", async () => {
    const { fetchImpl, calls } = makeFetch(() => jsonResponse([]));
    const router = createWatchRouter({ fetchImpl });
    const helpers = makeHelpers();
    for (const query of [
      "/watch/sponsorblock",
      "/watch/sponsorblock?videoId=bad%20id",
      "/watch/sponsorblock?videoId=dQw4w9WgXcQ&categories=",
      "/watch/sponsorblock?videoId=dQw4w9WgXcQ&categories=sponsor,bogus",
      "/watch/sponsorblock?videoId=dQw4w9WgXcQ&categories=sponsor,,intro",
      "/watch/sponsorblock?videoId=dQw4w9WgXcQ&categories=sponsor,space%20category",
      "/watch/sponsorblock?videoId=dQw4w9WgXcQ&categories=" + "sponsor,".repeat(80),
    ]) {
      const res = await router.handleWatchRoute(
        makeReq("GET", query),
        "/watch/sponsorblock",
        helpers,
      );
      expect(res?.status).toBe(400);
    }
    expect(calls).toHaveLength(0);
  });

  it("returns empty segments on upstream failure and timeout", async () => {
    const fail = makeFetch(() => jsonResponse({}, 500));
    const router = createWatchRouter({ fetchImpl: fail.fetchImpl });
    const res = await router.handleWatchRoute(
      makeReq("GET", "/watch/sponsorblock?videoId=sbFailId"),
      "/watch/sponsorblock",
      makeHelpers(),
    );
    expect(res?.status).toBe(200);
    expect(await readBody(res as Response)).toEqual({ segments: [] });

    const slow = makeFetch(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );
    const slowRouter = createWatchRouter({ fetchImpl: slow.fetchImpl, timeoutMs: 20 });
    const slowRes = await slowRouter.handleWatchRoute(
      makeReq("GET", "/watch/sponsorblock?videoId=sbSlowId"),
      "/watch/sponsorblock",
      makeHelpers(),
    );
    expect(slowRes?.status).toBe(200);
    expect(await readBody(slowRes as Response)).toEqual({ segments: [] });
  });

  it("keeps timeout caps at the frozen limits", () => {
    expect(INNERTUBE_TIMEOUT_MAX_MS).toBe(5000);
    expect(SPONSORBLOCK_TIMEOUT_MAX_MS).toBe(1500);
  });
});

describe("watch router edge cases", () => {
  it("rejects malformed videoId variants across all videoId-scoped routes without calling fetch", async () => {
    const { fetchImpl, calls } = makeFetch(() => jsonResponse({}));
    const router = createWatchRouter({ fetchImpl });
    const helpers = makeHelpers();
    const routes = [
      "/watch/comments",
      "/watch/chapters",
      "/watch/ryd",
      "/watch/sponsorblock",
    ];
    const malformedIds = [
      "",
      "%20%20",
      "../etc/passwd",
      "abc%3Ffoo%3Dbar",
      "abc%26x%3D1",
      "abc%00def",
      "abc%0Adef",
      "emoji%F0%9F%8E%B5",
      "x".repeat(129),
    ];

    for (const route of routes) {
      for (const badId of malformedIds) {
        const res = await router.handleWatchRoute(
          makeReq("GET", `${route}?videoId=${badId}`),
          route,
          helpers,
        );
        expect(res?.status).toBe(400);
        expect(await readBody(res as Response)).toMatchObject({ ok: false });
      }
    }
    expect(calls).toHaveLength(0);
  });

  it("enforces exact MAX_CONTINUATION_LENGTH boundary on comments and replies", async () => {
    const { fetchImpl, calls } = makeFetch(() => jsonResponse({}));
    const router = createWatchRouter({ fetchImpl });
    const helpers = makeHelpers();
    const exactLimitToken = "t".repeat(MAX_CONTINUATION_LENGTH);
    const overflowToken = "t".repeat(MAX_CONTINUATION_LENGTH + 1);

    const commentsOverflow = await router.handleWatchRoute(
      makeReq("GET", `/watch/comments?videoId=dQw4w9WgXcQ&continuation=${overflowToken}`),
      "/watch/comments",
      helpers,
    );
    expect(commentsOverflow?.status).toBe(400);

    const repliesOverflow = await router.handleWatchRoute(
      makeReq("GET", `/watch/replies?continuation=${overflowToken}`),
      "/watch/replies",
      helpers,
    );
    expect(repliesOverflow?.status).toBe(400);
    expect(calls).toHaveLength(0);

    const commentsExact = await router.handleWatchRoute(
      makeReq("GET", `/watch/comments?videoId=dQw4w9WgXcQ&continuation=${exactLimitToken}`),
      "/watch/comments",
      helpers,
    );
    expect(commentsExact?.status).toBe(200);

    const repliesExact = await router.handleWatchRoute(
      makeReq("GET", `/watch/replies?continuation=${exactLimitToken}`),
      "/watch/replies",
      helpers,
    );
    expect(repliesExact?.status).toBe(200);
    expect(calls).toHaveLength(2);
    expect(parseBody(calls[0].init).continuation).toBe(exactLimitToken);
    expect(parseBody(calls[1].init).continuation).toBe(exactLimitToken);
  });

  it("falls back to empty SponsorBlock segments on timeout without poisoning subsequent calls", async () => {
    let attempt = 0;
    let firstSignal: AbortSignal | undefined;
    const videoId = "sbTimeoutRecover";
    const { fetchImpl, calls } = makeFetch((_url, init) => {
      attempt += 1;
      if (attempt === 1) {
        firstSignal = init?.signal ?? undefined;
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        });
      }
      return jsonResponse([
        {
          videoID: videoId,
          segments: [{ category: "sponsor", segment: [12, 22] }],
        },
      ]);
    });
    const router = createWatchRouter({ fetchImpl, timeoutMs: 25 });
    const helpers = makeHelpers();

    const started = Date.now();
    const timedOut = await router.handleWatchRoute(
      makeReq("GET", `/watch/sponsorblock?videoId=${videoId}&categories=sponsor`),
      "/watch/sponsorblock",
      helpers,
    );
    expect(timedOut?.status).toBe(200);
    expect(await readBody(timedOut as Response)).toEqual({ segments: [] });
    expect(firstSignal?.aborted).toBe(true);
    expect(Date.now() - started).toBeLessThan(1500);

    const recovered = await router.handleWatchRoute(
      makeReq("GET", `/watch/sponsorblock?videoId=${videoId}&categories=sponsor`),
      "/watch/sponsorblock",
      helpers,
    );
    expect(recovered?.status).toBe(200);
    expect(await readBody(recovered as Response)).toEqual({
      segments: [{ startMs: 12000, endMs: 22000, category: "sponsor", uuid: "sponsor:12000-22000" }],
    });
    expect(calls).toHaveLength(2);
  });

  it("serves RYD stats from cache until CACHE_TTL_MS and refetches after expiration", async () => {
    const realDateNow = Date.now;
    let nowMs = 1_700_000_000_000;
    let fetchCount = 0;
    const { fetchImpl, calls } = makeFetch(() => {
      fetchCount += 1;
      if (fetchCount === 1) {
        return jsonResponse({ likes: 100, dislikes: 10, rating: 4.5 });
      }
      return jsonResponse({ likes: 250, dislikes: 5, rating: 4.9 });
    });
    Date.now = () => nowMs;
    try {
      const router = createWatchRouter({ fetchImpl });
      const helpers = makeHelpers();
      const path = "/watch/ryd?videoId=rydCacheTtlId";

      const first = await router.handleWatchRoute(makeReq("GET", path), "/watch/ryd", helpers);
      expect(first?.status).toBe(200);
      expect(await readBody(first as Response)).toEqual({
        stats: { likes: 100, dislikes: 10, rating: 4.5 },
      });
      expect(calls).toHaveLength(1);

      // 1 ms before TTL expires -> cache hit
      nowMs += CACHE_TTL_MS - 1;
      const cached = await router.handleWatchRoute(makeReq("GET", path), "/watch/ryd", helpers);
      expect(cached?.status).toBe(200);
      expect(await readBody(cached as Response)).toEqual({
        stats: { likes: 100, dislikes: 10, rating: 4.5 },
      });
      expect(calls).toHaveLength(1);

      // At exact TTL boundary -> cache expired, refetches upstream
      nowMs += 1;
      const refreshed = await router.handleWatchRoute(makeReq("GET", path), "/watch/ryd", helpers);
      expect(refreshed?.status).toBe(200);
      expect(await readBody(refreshed as Response)).toEqual({
        stats: { likes: 250, dislikes: 5, rating: 4.9 },
      });
      expect(calls).toHaveLength(2);
    } finally {
      Date.now = realDateNow;
    }
  });
});

import { describe, expect, it } from "bun:test";

import {
  extractCommentSortTokens,
  parseChaptersFromNextResponse,
  parseCommentsFromNextResponse,
  parseDescriptionChapters,
  parseRepliesContinuation,
  parseTimestampToMs,
  sanitizeExternalHttpsUrl,
  tokenizeDescription,
} from "./comments";

describe("parseTimestampToMs", () => {
  it("parses m:ss, mm:ss, h:mm:ss, and hh:mm:ss", () => {
    expect(parseTimestampToMs("0:00")).toBe(0);
    expect(parseTimestampToMs("0:07")).toBe(7000);
    expect(parseTimestampToMs("1:23")).toBe(83000);
    expect(parseTimestampToMs("59:59")).toBe(3599000);
    expect(parseTimestampToMs("1:02:03")).toBe(3723000);
    expect(parseTimestampToMs("01:02:03")).toBe(3723000);
    expect(parseTimestampToMs("0:00:00")).toBe(0);
    expect(parseTimestampToMs("99:59:59")).toBe(359999000);
    expect(parseTimestampToMs("123:45")).toBe(7425000);
    expect(parseTimestampToMs(" 2:30 ")).toBe(150000);
  });

  it("rejects out-of-range and malformed timestamps", () => {
    expect(parseTimestampToMs("")).toBeNull();
    expect(parseTimestampToMs("   ")).toBeNull();
    expect(parseTimestampToMs("1:60")).toBeNull();
    expect(parseTimestampToMs("1:00:60")).toBeNull();
    expect(parseTimestampToMs("1:60:00")).toBeNull();
    expect(parseTimestampToMs("60:00")).toBe(3600000);
    expect(parseTimestampToMs("1:5")).toBeNull();
    expect(parseTimestampToMs("1:005")).toBeNull();
    expect(parseTimestampToMs("1")).toBeNull();
    expect(parseTimestampToMs("1:2:3")).toBeNull();
    expect(parseTimestampToMs("1:23:45:00")).toBeNull();
    expect(parseTimestampToMs("a:00")).toBeNull();
    expect(parseTimestampToMs("-1:00")).toBeNull();
    expect(parseTimestampToMs("1000:00")).toBeNull();
    expect(parseTimestampToMs(123 as unknown as string)).toBeNull();
  });
});

describe("sanitizeExternalHttpsUrl", () => {
  it("accepts and normalizes strict https URLs", () => {
    expect(sanitizeExternalHttpsUrl("https://example.com/path?q=1")).toBe(
      "https://example.com/path?q=1",
    );
    expect(sanitizeExternalHttpsUrl("  https://example.com  ")).toBe("https://example.com/");
    expect(sanitizeExternalHttpsUrl("HTTPS://EXAMPLE.COM/Path")).toBe(
      "https://example.com/Path",
    );
    expect(sanitizeExternalHttpsUrl("https://localhost:8443/x")).toBe(
      "https://localhost:8443/x",
    );
    expect(sanitizeExternalHttpsUrl("https://youtu.be/abc?t=1")).toBe(
      "https://youtu.be/abc?t=1",
    );
  });

  it("rejects unsafe schemes, credentials, control chars, and empty hosts", () => {
    expect(sanitizeExternalHttpsUrl("http://example.com")).toBeNull();
    expect(sanitizeExternalHttpsUrl("javascript:alert(1)")).toBeNull();
    expect(sanitizeExternalHttpsUrl("JaVaScRiPt:alert(1)")).toBeNull();
    expect(sanitizeExternalHttpsUrl("data:text/html,<b>x</b>")).toBeNull();
    expect(sanitizeExternalHttpsUrl("file:///etc/passwd")).toBeNull();
    expect(sanitizeExternalHttpsUrl("vbscript:msgbox(1)")).toBeNull();
    expect(sanitizeExternalHttpsUrl("ftp://example.com/x")).toBeNull();
    expect(sanitizeExternalHttpsUrl("https://user:pass@example.com/")).toBeNull();
    expect(sanitizeExternalHttpsUrl("https://user@example.com/")).toBeNull();
    expect(sanitizeExternalHttpsUrl("https://example.com/\npath")).toBeNull();
    expect(sanitizeExternalHttpsUrl("https://example.com/\u0001")).toBeNull();
    expect(sanitizeExternalHttpsUrl("https://")).toBeNull();
    expect(sanitizeExternalHttpsUrl("//example.com")).toBeNull();
    expect(sanitizeExternalHttpsUrl("https:\\\\example.com")).toBeNull();
    expect(sanitizeExternalHttpsUrl("")).toBeNull();
    expect(sanitizeExternalHttpsUrl(123 as unknown as string)).toBeNull();
  });
});

describe("tokenizeDescription", () => {
  it("returns plain text for descriptions without tokens", () => {
    expect(tokenizeDescription("Just a normal description.")).toEqual([
      { kind: "text", text: "Just a normal description." },
    ]);
    expect(tokenizeDescription("")).toEqual([]);
    expect(tokenizeDescription(42 as unknown as string)).toEqual([]);
  });

  it("splits timestamps into chips while preserving surrounding text", () => {
    const segments = tokenizeDescription("Intro 0:00 then 1:02:03 Outro");
    expect(segments).toEqual([
      { kind: "text", text: "Intro " },
      { kind: "timestamp", label: "0:00", ms: 0 },
      { kind: "text", text: " then " },
      { kind: "timestamp", label: "1:02:03", ms: 3723000 },
      { kind: "text", text: " Outro" },
    ]);
  });

  it("emits sanitized https links and keeps trailing punctuation as text", () => {
    expect(tokenizeDescription("Watch https://example.com/watch?v=1 now")).toEqual([
      { kind: "text", text: "Watch " },
      {
        kind: "link",
        label: "https://example.com/watch?v=1",
        url: "https://example.com/watch?v=1",
      },
      { kind: "text", text: " now" },
    ]);
    expect(tokenizeDescription("See https://example.com/foo. Thanks")).toEqual([
      { kind: "text", text: "See " },
      { kind: "link", label: "https://example.com/foo", url: "https://example.com/foo" },
      { kind: "text", text: ". Thanks" },
    ]);
    expect(tokenizeDescription("(https://example.com/a_(b))")).toEqual([
      { kind: "text", text: "(" },
      {
        kind: "link",
        label: "https://example.com/a_(b)",
        url: "https://example.com/a_(b)",
      },
      { kind: "text", text: ")" },
    ]);
  });

  it("keeps unsafe URL-like tokens as plain text", () => {
    for (const raw of [
      "http://example.com/x",
      "javascript:alert(1)",
      "data:text/html,<b>x</b>",
      "file:///etc/passwd",
      "vbscript:msgbox(1)",
      "ftp://example.com/x",
      "https://user:pass@example.com/x",
    ]) {
      expect(tokenizeDescription(raw)).toEqual([{ kind: "text", text: raw }]);
    }
  });

  it("does not split timestamps inside URLs or alphanumeric tokens", () => {
    expect(tokenizeDescription("https://youtu.be/x?t=1:23")).toEqual([
      {
        kind: "link",
        label: "https://youtu.be/x?t=1:23",
        url: "https://youtu.be/x?t=1:23",
      },
    ]);
    expect(tokenizeDescription("version1:23")).toEqual([
      { kind: "text", text: "version1:23" },
    ]);
    expect(tokenizeDescription("at 1:23.")).toEqual([
      { kind: "text", text: "at " },
      { kind: "timestamp", label: "1:23", ms: 83000 },
      { kind: "text", text: "." },
    ]);
  });
});

describe("extractCommentSortTokens", () => {
  it("extracts top and newest continuation tokens from sortFilterSubMenuRenderer", () => {
    const payload = {
      engagementPanels: [
        {
          engagementPanelSectionListRenderer: {
            content: {
              sectionListRenderer: {
                header: {
                  sortFilterSubMenuRenderer: {
                    subMenuItems: [
                      {
                        title: { simpleText: "Top comments" },
                        selected: true,
                        continuation: {
                          reloadContinuationData: { continuation: "TOP_TOKEN" },
                        },
                      },
                      {
                        title: { runs: [{ text: "Newest first" }] },
                        serviceEndpoint: {
                          reloadContinuationData: { continuation: "NEWEST_TOKEN" },
                        },
                      },
                    ],
                  },
                },
              },
            },
          },
        },
      ],
    };
    expect(extractCommentSortTokens(payload)).toEqual({
      top: "TOP_TOKEN",
      newest: "NEWEST_TOKEN",
    });
  });

  it("supports continuationCommand tokens and ignores unrelated items", () => {
    const payload = {
      sortFilterSubMenuRenderer: {
        subMenuItems: [
          { title: { simpleText: "Newest first" }, serviceEndpoint: { continuationCommand: { token: "N1" } } },
          { title: { simpleText: "Top comments" }, continuation: { continuationCommand: { token: "T1" } } },
          { title: { simpleText: "Other" }, continuation: { continuationCommand: { token: "X" } } },
        ],
      },
    };
    expect(extractCommentSortTokens(payload)).toEqual({ top: "T1", newest: "N1" });
  });

  it("never throws on malformed input", () => {
    expect(extractCommentSortTokens(null)).toEqual({});
    expect(extractCommentSortTokens(undefined)).toEqual({});
    expect(extractCommentSortTokens("nope")).toEqual({});
    expect(extractCommentSortTokens({ sortFilterSubMenuRenderer: { subMenuItems: "bad" } })).toEqual(
      {},
    );
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(extractCommentSortTokens(cyclic)).toEqual({});
  });
});

function legacyThread(renderer: Record<string, unknown>) {
  return { commentThreadRenderer: { comment: { commentRenderer: renderer } } };
}

function sampleCommentsPayload() {
  const entityPayload = {
    key: "c2",
    properties: {
      commentId: "c2",
      content: { content: "Entity comment body" },
      publishedTime: "1 hour ago",
      replyLevel: 0,
    },
    author: {
      channelId: "UC999",
      displayName: "Entity Author",
      avatarThumbnailUrl: "https://yt3.ggpht.com/entity=s48",
      isCreator: true,
      isVerified: true,
    },
    toolbar: {
      likeCountNotliked: "12K",
      likeCountA11y: "12,345 likes",
      replyCount: "5",
    },
  };

  return {
    engagementPanels: [
      {
        engagementPanelSectionListRenderer: {
          panelIdentifier: "comment-section-renderer-pwa",
          content: {
            sectionListRenderer: {
              header: {
                commentsHeaderRenderer: {
                  countText: { runs: [{ text: "1,234" }, { text: " Comments" }] },
                },
                sortFilterSubMenuRenderer: {
                  subMenuItems: [
                    {
                      title: { simpleText: "Top comments" },
                      continuation: { reloadContinuationData: { continuation: "TOP" } },
                    },
                    {
                      title: { simpleText: "Newest first" },
                      continuation: { reloadContinuationData: { continuation: "NEWEST" } },
                    },
                  ],
                },
              },
              contents: [
                {
                  itemSectionRenderer: {
                    contents: [
                      legacyThread({
                        commentId: "c1",
                        authorText: { simpleText: "Pinned Author" },
                        authorThumbnail: {
                          thumbnails: [
                            { url: "https://yt3.ggpht.com/pinned=s48", width: 48, height: 48 },
                          ],
                        },
                        authorEndpoint: { browseEndpoint: { browseId: "UC123" } },
                        authorBadges: [
                          {
                            metadataBadgeRenderer: {
                              style: "BADGE_STYLE_TYPE_VERIFIED",
                              tooltip: "Verified",
                            },
                          },
                        ],
                        authorIsChannelOwner: false,
                        pinnedCommentBadge: {
                          pinnedCommentBadgeRenderer: { label: { simpleText: "Pinned by Creator" } },
                        },
                        creatorHeart: {
                          creatorHeartRenderer: { heartedTooltip: "❤ by Creator" },
                        },
                        contentText: { runs: [{ text: "First line " }, { text: "second line" }] },
                        publishedTimeText: { runs: [{ text: "2 days ago" }] },
                        voteCount: { simpleText: "1.2K" },
                        replies: {
                          commentRepliesRenderer: {
                            viewReplies: {
                              buttonRenderer: { text: { simpleText: "3 replies" } },
                            },
                            continuations: [
                              { nextContinuationData: { continuation: "REPLY_C1" } },
                            ],
                          },
                        },
                      }),
                      {
                        commentThreadRenderer: {
                          commentViewModel: {
                            commentId: "c2",
                            pinnedText: "Pinned by Creator",
                            creatorThumbnailUrl: "https://yt3.ggpht.com/creator=s48",
                            toolbar: { likeCountNotliked: "12K", replyCount: "5" },
                          },
                          replies: {
                            commentRepliesRenderer: {
                              continuations: [{ continuationCommand: { token: "REPLY_C2" } }],
                            },
                          },
                        },
                      },
                      legacyThread({
                        commentId: "c3",
                        authorText: { runs: [{ text: "Inline Parent" }] },
                        authorIsChannelOwner: true,
                        contentText: { simpleText: "Has inline replies" },
                        voteCount: { simpleText: "4" },
                        replies: {
                          commentRepliesRenderer: {
                            viewReplies: {
                              buttonRenderer: { text: { runs: [{ text: "View 2 replies" }] } },
                            },
                            contents: [
                              {
                                commentRenderer: {
                                  commentId: "c3r",
                                  authorText: { simpleText: "Replier" },
                                  contentText: { simpleText: "A reply" },
                                  voteCount: { simpleText: "1" },
                                  publishedTimeText: { simpleText: "1 day ago" },
                                },
                              },
                            ],
                            continuations: [
                              { nextContinuationData: { continuation: "REPLY_C3" } },
                            ],
                          },
                        },
                      }),
                      {
                        continuationItemRenderer: {
                          continuationEndpoint: {
                            continuationCommand: { token: "NEXT_PAGE_TOKEN" },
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
    contents: {
      twoColumnWatchNextResults: {
        secondaryResults: {
          secondaryResults: {
            results: [
              {
                continuationItemRenderer: {
                  continuationEndpoint: {
                    continuationCommand: { token: "RELATED_TOKEN" },
                  },
                },
              },
            ],
          },
        },
      },
    },
    frameworkUpdates: {
      entityBatchUpdate: {
        mutations: [{ payload: { commentEntityPayload: entityPayload } }],
      },
    },
  };
}

describe("parseCommentsFromNextResponse", () => {
  it("parses legacy and entity-based threads with badges, hearts, replies, and paging", () => {
    const page = parseCommentsFromNextResponse(sampleCommentsPayload());
    expect(page.totalCount).toBe(1234);
    expect(page.continuation).toBe("NEXT_PAGE_TOKEN");
    expect(page.sortTokens).toEqual({ top: "TOP", newest: "NEWEST" });
    expect(page.comments.map((c) => c.id)).toEqual(["c1", "c2", "c3"]);

    const [c1, c2, c3] = page.comments;
    expect(c1.author).toEqual({
      name: "Pinned Author",
      channelId: "UC123",
      avatarUrl: "https://yt3.ggpht.com/pinned=s48",
      isVerified: true,
    });
    expect(c1.text).toBe("First line second line");
    expect(c1.publishedText).toBe("2 days ago");
    expect(c1.likeLabel).toBe("1.2K");
    expect(c1.likeCount).toBe(1200);
    expect(c1.isPinned).toBe(true);
    expect(c1.isCreatorHearted).toBe(true);
    expect(c1.replyCount).toBe(3);
    expect(c1.replyContinuation).toBe("REPLY_C1");
    expect(c1.replies).toBeUndefined();

    expect(c2.author).toEqual({
      name: "Entity Author",
      channelId: "UC999",
      avatarUrl: "https://yt3.ggpht.com/entity=s48",
      isVerified: true,
      isCreator: true,
    });
    expect(c2.text).toBe("Entity comment body");
    expect(c2.publishedText).toBe("1 hour ago");
    expect(c2.likeLabel).toBe("12K");
    expect(c2.likeCount).toBe(12345);
    expect(c2.isPinned).toBe(true);
    expect(c2.isCreatorHearted).toBe(true);
    expect(c2.replyCount).toBe(5);
    expect(c2.replyContinuation).toBe("REPLY_C2");

    expect(c3.author.name).toBe("Inline Parent");
    expect(c3.author.isCreator).toBe(true);
    expect(c3.author.isVerified).toBeUndefined();
    expect(c3.isPinned).toBe(false);
    expect(c3.isCreatorHearted).toBe(false);
    expect(c3.likeCount).toBe(4);
    expect(c3.replyCount).toBe(2);
    expect(c3.replyContinuation).toBe("REPLY_C3");
    expect(c3.replies).toHaveLength(1);
    expect(c3.replies?.[0].id).toBe("c3r");
    expect(c3.replies?.[0].text).toBe("A reply");
    expect(c3.replies?.[0].author.name).toBe("Replier");
  });

  it("parses comments from onResponseReceivedEndpoints continuation actions", () => {
    const payload = {
      onResponseReceivedEndpoints: [
        {
          reloadContinuationItemsCommand: {
            continuationItems: [
              legacyThread({
                commentId: "c4",
                authorText: { simpleText: "Fresh" },
                contentText: { runs: [{ text: "Loaded via reload" }] },
                publishedTimeText: { simpleText: "just now" },
                voteCount: { simpleText: "9" },
              }),
              {
                continuationItemRenderer: {
                  continuationEndpoint: { continuationCommand: { token: "NEXT_4" } },
                },
              },
            ],
          },
        },
      ],
    };
    const page = parseCommentsFromNextResponse(payload);
    expect(page.comments).toHaveLength(1);
    expect(page.comments[0].id).toBe("c4");
    expect(page.comments[0].text).toBe("Loaded via reload");
    expect(page.comments[0].likeCount).toBe(9);
    expect(page.continuation).toBe("NEXT_4");
    expect(page.sortTokens).toEqual({});
  });

  it("falls back to commentEntityPayload entries when no comment items exist", () => {
    const payload = {
      frameworkUpdates: {
        entityBatchUpdate: {
          mutations: [
            {
              payload: {
                commentEntityPayload: {
                  properties: {
                    commentId: "e1",
                    content: { content: "Top entity" },
                    publishedTime: "3 days ago",
                    replyLevel: 0,
                  },
                  author: { channelId: "UC1", displayName: "Top Author" },
                  toolbar: { likeCountNotliked: "7", replyCount: "2" },
                },
              },
            },
            {
              payload: {
                commentEntityPayload: {
                  properties: {
                    commentId: "e2",
                    content: { content: "A reply entity" },
                    replyLevel: 1,
                  },
                  author: { displayName: "Reply Author" },
                },
              },
            },
          ],
        },
      },
    };
    const page = parseCommentsFromNextResponse(payload);
    expect(page.comments).toHaveLength(1);
    expect(page.comments[0].id).toBe("e1");
    expect(page.comments[0].author.name).toBe("Top Author");
    expect(page.comments[0].text).toBe("Top entity");
    expect(page.comments[0].publishedText).toBe("3 days ago");
    expect(page.comments[0].likeCount).toBe(7);
    expect(page.comments[0].replyCount).toBe(2);
  });

  it("dedupes repeated comment ids and skips malformed items", () => {
    const payload = {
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
                        legacyThread({ commentId: "dup", contentText: { simpleText: "one" } }),
                        legacyThread({ commentId: "dup", contentText: { simpleText: "two" } }),
                        { commentThreadRenderer: { comment: { commentRenderer: { contentText: { simpleText: "no id" } } } } },
                        "not an object",
                        null,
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
    const page = parseCommentsFromNextResponse(payload);
    expect(page.comments).toHaveLength(1);
    expect(page.comments[0].id).toBe("dup");
    expect(page.comments[0].text).toBe("one");
  });

  it("never throws on malformed or cyclic input", () => {
    for (const input of [null, undefined, 1, "x", [], {}, { engagementPanels: "bad" }]) {
      const page = parseCommentsFromNextResponse(input);
      expect(page.comments).toEqual([]);
    }
    const cyclic: Record<string, unknown> = { engagementPanels: [] };
    cyclic.self = cyclic;
    expect(parseCommentsFromNextResponse(cyclic).comments).toEqual([]);
  });
});

describe("parseRepliesContinuation", () => {
  it("parses reply commentRenderer items and the next continuation", () => {
    const payload = {
      onResponseReceivedEndpoints: [
        {
          appendContinuationItemsAction: {
            continuationItems: [
              {
                commentRenderer: {
                  commentId: "r1",
                  authorText: { simpleText: "Replier One" },
                  contentText: { runs: [{ text: "First reply" }] },
                  publishedTimeText: { simpleText: "1 day ago" },
                  voteCount: { simpleText: "5" },
                },
              },
              {
                commentRenderer: {
                  commentId: "r2",
                  authorText: { simpleText: "Replier Two" },
                  contentText: { simpleText: "Second reply" },
                  voteCount: { simpleText: "0" },
                },
              },
              {
                continuationItemRenderer: {
                  button: {
                    buttonRenderer: {
                      command: {
                        commandExecutorCommand: {
                          commands: [
                            {
                              continuationCommand: {
                                token: "MORE_REPLIES",
                              },
                            },
                          ],
                        },
                      },
                    },
                  },
                },
              },
            ],
          },
        },
      ],
    };
    const result = parseRepliesContinuation(payload);
    expect(result.replies.map((r) => r.id)).toEqual(["r1", "r2"]);
    expect(result.replies[0].author.name).toBe("Replier One");
    expect(result.replies[0].text).toBe("First reply");
    expect(result.replies[0].likeCount).toBe(5);
    expect(result.replies[1].text).toBe("Second reply");
    expect(result.replies[1].likeCount).toBe(0);
    expect(result.continuation).toBe("MORE_REPLIES");
  });

  it("parses entity-based reply continuation items", () => {
    const payload = {
      onResponseReceivedEndpoints: [
        {
          appendContinuationItemsAction: {
            continuationItems: [
              { commentViewModel: { commentId: "r3", replyLevel: 1 } },
              { commentViewModel: { commentId: "r4", replyLevel: 1 } },
            ],
          },
        },
      ],
      frameworkUpdates: {
        entityBatchUpdate: {
          mutations: [
            {
              payload: {
                commentEntityPayload: {
                  properties: { commentId: "r3", content: { content: "Entity reply 3" }, replyLevel: 1 },
                  author: { displayName: "Entity Replier" },
                },
              },
            },
            {
              payload: {
                commentEntityPayload: {
                  properties: { commentId: "r4", content: { content: "Entity reply 4" }, replyLevel: 1 },
                  author: { displayName: "Entity Replier 2" },
                },
              },
            },
          ],
        },
      },
    };
    const result = parseRepliesContinuation(payload);
    expect(result.replies.map((r) => r.id)).toEqual(["r3", "r4"]);
    expect(result.replies[0].text).toBe("Entity reply 3");
    expect(result.replies[1].author.name).toBe("Entity Replier 2");
    expect(result.continuation).toBeUndefined();
  });

  it("never throws on malformed input", () => {
    expect(parseRepliesContinuation(null)).toEqual({ replies: [] });
    expect(parseRepliesContinuation([])).toEqual({ replies: [] });
    expect(parseRepliesContinuation({ onResponseReceivedEndpoints: [{ appendContinuationItemsAction: { continuationItems: [null, 1] } }] })).toEqual({ replies: [] });
  });
});

describe("parseChaptersFromNextResponse", () => {
  it("parses chapterRenderer and macroMarkersListItemRenderer, sorts, dedupes, and fills endMs", () => {
    const payload = {
      engagementPanels: [
        {
          engagementPanelSectionListRenderer: {
            panelIdentifier: "engagement-panel-macro-markers-description-chapters",
            content: {
              macroMarkersListRenderer: {
                contents: [
                  {
                    macroMarkersListItemRenderer: {
                      title: { simpleText: "Intro" },
                      timeDescription: { simpleText: "0:00" },
                    },
                  },
                  {
                    macroMarkersListItemRenderer: {
                      title: { simpleText: "Midpoint" },
                      timeDescription: { simpleText: "1:30" },
                      thumbnail: {
                        thumbnails: [{ url: "https://i.ytimg.com/vi/x/hq2.jpg" }],
                      },
                    },
                  },
                ],
              },
            },
          },
        },
      ],
      playerOverlays: {
        playerOverlayRenderer: {
          decoratedPlayerBarRenderer: {
            decoratedPlayerBarRenderer: {
              playerBar: {
                multiMarkersPlayerBarRenderer: {
                  markersMap: [
                    {
                      key: "chapters",
                      value: {
                        chapters: [
                          {
                            chapterRenderer: {
                              title: { simpleText: "Intro" },
                              timeRangeStartMillis: 0,
                              thumbnail: {
                                thumbnails: [{ url: "https://i.ytimg.com/vi/x/hq1.jpg" }],
                              },
                            },
                          },
                          {
                            chapterRenderer: {
                              title: { runs: [{ text: "Middle" }] },
                              timeRangeStartMillis: 60000,
                            },
                          },
                          {
                            chapterRenderer: {
                              title: { simpleText: "End" },
                              timeRangeStartMillis: 120000,
                              thumbnail: {
                                thumbnails: [{ url: "http://insecure.example/thumb.jpg" }],
                              },
                            },
                          },
                          {
                            chapterRenderer: { title: { simpleText: "Bad start" } },
                          },
                          {
                            chapterRenderer: { title: { simpleText: "Bad range" }, timeRangeStartMillis: -5 },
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
    };

    const chapters = parseChaptersFromNextResponse(payload, 180000);
    expect(chapters).toEqual([
      {
        title: "Intro",
        startMs: 0,
        endMs: 60000,
        thumbnailUrl: "https://i.ytimg.com/vi/x/hq1.jpg",
      },
      { title: "Middle", startMs: 60000, endMs: 90000 },
      {
        title: "Midpoint",
        startMs: 90000,
        endMs: 120000,
        thumbnailUrl: "https://i.ytimg.com/vi/x/hq2.jpg",
      },
      { title: "End", startMs: 120000, endMs: 180000 },
    ]);

    const noDuration = parseChaptersFromNextResponse(payload);
    expect(noDuration[noDuration.length - 1].endMs).toBeUndefined();
  });

  it("uses watchEndpoint startTimeSeconds when no timestamp text exists", () => {
    const payload = {
      engagementPanels: [
        {
          macroMarkersListRenderer: {
            contents: [
              {
                macroMarkersListItemRenderer: {
                  title: { simpleText: "One" },
                  onTap: { innertubeCommand: { watchEndpoint: { startTimeSeconds: 15 } } },
                },
              },
              {
                macroMarkersListItemRenderer: {
                  title: { simpleText: "Two" },
                  timeDescription: { simpleText: "0:45" },
                },
              },
            ],
          },
        },
      ],
    };
    expect(parseChaptersFromNextResponse(payload)).toEqual([
      { title: "One", startMs: 15000, endMs: 45000 },
      { title: "Two", startMs: 45000 },
    ]);
  });

  it("never throws on malformed input", () => {
    expect(parseChaptersFromNextResponse(null)).toEqual([]);
    expect(parseChaptersFromNextResponse("x")).toEqual([]);
    expect(parseChaptersFromNextResponse({ playerOverlays: "bad" })).toEqual([]);
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(parseChaptersFromNextResponse(cyclic)).toEqual([]);
  });
});

describe("parseDescriptionChapters", () => {
  it("parses leading timestamp lines, sorts, dedupes, and fills endMs", () => {
    const description = [
      "Check out the album:",
      "0:00 Intro",
      "1:23 - First Song",
      "00:02:00 | Interlude",
      "• 1:00:00 Outro",
      "Not a chapter line",
      "1:60 Bad timestamp",
    ].join("\n");
    expect(parseDescriptionChapters(description, 4000000)).toEqual([
      { title: "Intro", startMs: 0, endMs: 83000 },
      { title: "First Song", startMs: 83000, endMs: 120000 },
      { title: "Interlude", startMs: 120000, endMs: 3600000 },
      { title: "Outro", startMs: 3600000, endMs: 4000000 },
    ]);
  });

  it("requires at least two chapters", () => {
    expect(parseDescriptionChapters("0:00 Only One")).toEqual([]);
    expect(parseDescriptionChapters("")).toEqual([]);
    expect(parseDescriptionChapters(123 as unknown as string)).toEqual([]);
  });

  it("handles duplicate start times and optional duration", () => {
    const description = "0:00 Intro\n0:00 Intro Again\n2:30 Part Two - With Dash";
    expect(parseDescriptionChapters(description)).toEqual([
      { title: "Intro", startMs: 0, endMs: 150000 },
      { title: "Part Two - With Dash", startMs: 150000 },
    ]);
    expect(parseDescriptionChapters(description, 100000)).toEqual([
      { title: "Intro", startMs: 0, endMs: 150000 },
      { title: "Part Two - With Dash", startMs: 150000 },
    ]);
  });

  it("supports three-digit minute timestamps and ignores URL lines", () => {
    const description = "https://example.com/0:00\n123:45 Long Form\n125:00 Next";
    expect(parseDescriptionChapters(description, 126000 * 1000)).toEqual([
      { title: "Long Form", startMs: 7425000, endMs: 7500000 },
      { title: "Next", startMs: 7500000, endMs: 126000000 },
    ]);
  });
});

describe("comments adversarial edge cases", () => {
  it("handles deeply nested continuations without throwing or overflowing the stack", () => {
    // Build a 600-level deep nested object ending in a continuationCommand token
    let node: Record<string, unknown> = {
      continuationCommand: { token: "deep-token-600" },
    };
    for (let i = 0; i < 600; i++) {
      node = { nested: { items: [node] } };
    }
    const payload = {
      onResponseReceivedEndpoints: [
        {
          appendContinuationItemsAction: {
            continuationItems: [
              {
                commentThreadRenderer: {
                  comment: {
                    commentRenderer: {
                      commentId: "deep-c1",
                      authorText: { simpleText: "Deep Listener" },
                      contentText: { simpleText: "Still works at depth 600" },
                      publishedTimeText: { runs: [{ text: "1d ago" }] },
                    },
                  },
                },
              },
              node,
            ],
          },
        },
      ],
    };
    const page = parseCommentsFromNextResponse(payload);
    expect(page.comments).toHaveLength(1);
    expect(page.comments[0].id).toBe("deep-c1");
    // Unwrapped arbitrary nesting is safely ignored without overflowing the stack
    expect(page.continuation).toBeUndefined();

    // Deeply nested replies continuation also stays stack-safe
    const repliesPage = parseRepliesContinuation({
      onResponseReceivedEndpoints: [
        {
          appendContinuationItemsAction: {
            continuationItems: [
              node,
              {
                continuationItemRenderer: {
                  continuationEndpoint: {
                    continuationCommand: { token: "reply-token-ok" },
                  },
                },
              },
            ],
          },
        },
      ],
    });
    expect(repliesPage.replies).toEqual([]);
    expect(repliesPage.continuation).toBe("reply-token-ok");
  });

  it("survives missing author, missing avatar, and unsafe avatar schemes", () => {
    const payload = {
      contents: [
        {
          commentThreadRenderer: {
            comment: {
              commentRenderer: {
                commentId: "anon-1",
                contentText: { simpleText: "No author metadata here" },
              },
            },
          },
        },
        {
          commentThreadRenderer: {
            comment: {
              commentRenderer: {
                commentId: "anon-2",
                authorText: { simpleText: "   " },
                authorThumbnail: {
                  thumbnails: [
                    { url: "javascript:alert(1)" },
                    { url: "http://insecure.example/avatar.png" },
                  ],
                },
                contentText: { simpleText: "Unsafe avatar URLs must be dropped" },
              },
            },
          },
        },
      ],
    };
    const page = parseCommentsFromNextResponse(payload);
    expect(page.comments).toHaveLength(2);
    expect(page.comments[0].author.name.length).toBeGreaterThan(0);
    expect(page.comments[0].author.avatarUrl).toBeUndefined();
    expect(page.comments[1].author.avatarUrl).toBeUndefined();
  });

  it("preserves Devanagari text, combining marks, and emoji sequences verbatim", () => {
    const devanagariText = "वाह क्या गाना है! 🙏🎶 दिल को छू गया ❤️🔥";
    const devanagariAuthor = "आरव शर्मा 🎧";
    const payload = {
      contents: [
        {
          commentThreadRenderer: {
            comment: {
              commentRenderer: {
                commentId: "indic-1",
                authorText: { simpleText: devanagariAuthor },
                contentText: { simpleText: devanagariText },
                publishedTimeText: { simpleText: "2 घंटे पहले" },
                voteCount: { simpleText: "1.2K" },
              },
            },
          },
        },
      ],
    };
    const page = parseCommentsFromNextResponse(payload);
    expect(page.comments).toHaveLength(1);
    expect(page.comments[0].author.name).toBe(devanagariAuthor);
    expect(page.comments[0].text).toBe(devanagariText);
    expect(page.comments[0].likeCount).toBe(1200);
  });

  it("sanitizes XSS-like links in descriptions while preserving safe HTTPS and timestamp spans", () => {
    const desc = [
      "Bad: javascript:alert(1)",
      "Upper: JAVASCRIPT:confirm(document.cookie)",
      "Data: data:text/html,<script>alert(1)</script>",
      "VB: vbscript:msgbox(1)",
      "File: file:///etc/passwd",
      "HTTP: http://insecure.example/track",
      "Creds: https://user:pass@evil.example/steal",
      "Backslash: https://evil.example\\@trusted.example",
      "Ctrl: https://evil.example/\u0007bell",
      "Safe: https://preet.example/watch?v=abc123&t=45",
      "Jump to 1:23 or 01:02:03 for the chorus",
    ].join("\n");

    const segments = tokenizeDescription(desc);
    const links = segments.filter((s) => s.kind === "link");
    const timestamps = segments.filter((s) => s.kind === "timestamp");

    // Only the single safe HTTPS URL becomes a clickable link
    expect(links).toHaveLength(1);
    expect(links[0].url).toBe("https://preet.example/watch?v=abc123&t=45");

    // Timestamps inside the safe sentence are preserved cleanly
    expect(timestamps).toEqual([
      { kind: "timestamp", label: "1:23", ms: 83_000 },
      { kind: "timestamp", label: "01:02:03", ms: 3_723_000 },
    ]);

    // Verify sanitizeExternalHttpsUrl directly on every attack vector
    expect(sanitizeExternalHttpsUrl("javascript:alert(1)")).toBeNull();
    expect(sanitizeExternalHttpsUrl("JAVASCRIPT:alert(1)")).toBeNull();
    expect(sanitizeExternalHttpsUrl("data:text/html;base64,PHNjcmlwdD4=")).toBeNull();
    expect(sanitizeExternalHttpsUrl("vbscript:msgbox(1)")).toBeNull();
    expect(sanitizeExternalHttpsUrl("file:///etc/passwd")).toBeNull();
    expect(sanitizeExternalHttpsUrl("http://example.com")).toBeNull();
    expect(sanitizeExternalHttpsUrl("https://user:pass@example.com")).toBeNull();
    expect(sanitizeExternalHttpsUrl("https://example.com\\path")).toBeNull();
    expect(sanitizeExternalHttpsUrl("https://example.com/\nfoo")).toBeNull();
    expect(sanitizeExternalHttpsUrl("https://example.com/ok")).toBe("https://example.com/ok");
  });
});

describe("comments performance & large-list stress tests", () => {
  it("parses 1,200+ comment threads within a generous time budget", () => {
    const count = 1200;
    const items = Array.from({ length: count }, (_, i) =>
      legacyThread({
        commentId: `perf-c-${i}`,
        authorText: { simpleText: `Listener ${i % 50}` },
        authorThumbnail: {
          thumbnails: [{ url: `https://yt3.ggpht.com/a${i % 20}=s48`, width: 48, height: 48 }],
        },
        contentText: { runs: [{ text: `Comment body ${i}` }] },
        publishedTimeText: { simpleText: `${(i % 23) + 1} hours ago` },
        voteCount: { simpleText: String(i % 500) },
      }),
    );
    items.push({
      continuationItemRenderer: {
        continuationEndpoint: { continuationCommand: { token: "PERF_CONT_TOKEN" } },
      },
    } as never);

    const payload = {
      onResponseReceivedEndpoints: [
        { appendContinuationItemsAction: { continuationItems: items } },
      ],
    };

    const start = performance.now();
    const page = parseCommentsFromNextResponse(payload);
    const elapsedMs = performance.now() - start;

    expect(page.comments).toHaveLength(count);
    expect(page.comments[0].id).toBe("perf-c-0");
    expect(page.comments[count - 1].id).toBe(`perf-c-${count - 1}`);
    expect(page.continuation).toBe("PERF_CONT_TOKEN");
    expect(elapsedMs).toBeLessThan(5000);
  });

  it("deduplicates 1,500 comments with 6x repeated IDs preserving first-seen entries", () => {
    const uniqueCount = 250;
    const total = uniqueCount * 6;
    const items = Array.from({ length: total }, (_, i) => {
      const id = i % uniqueCount;
      const round = Math.floor(i / uniqueCount);
      return legacyThread({
        commentId: `dup-${id}`,
        authorText: { simpleText: `Author ${id}` },
        contentText: { simpleText: `round-${round}-id-${id}` },
        voteCount: { simpleText: String(round) },
      });
    });

    const payload = {
      onResponseReceivedEndpoints: [
        { reloadContinuationItemsCommand: { continuationItems: items } },
      ],
    };

    const start = performance.now();
    const page = parseCommentsFromNextResponse(payload);
    const elapsedMs = performance.now() - start;

    expect(page.comments).toHaveLength(uniqueCount);
    for (let id = 0; id < uniqueCount; id++) {
      expect(page.comments[id].id).toBe(`dup-${id}`);
      expect(page.comments[id].text).toBe(`round-0-id-${id}`);
    }
    expect(elapsedMs).toBeLessThan(5000);
  });

  it("handles 1,500-level deeply nested comment and reply continuations without stack overflow", () => {
    let deep: Record<string, unknown> = {
      continuationCommand: { token: "deep-leaf-1500" },
    };
    for (let i = 0; i < 1500; i++) {
      deep = { wrapped: { list: [deep] } };
    }

    const commentsPayload = {
      onResponseReceivedEndpoints: [
        {
          appendContinuationItemsAction: {
            continuationItems: [
              legacyThread({
                commentId: "root-ok",
                authorText: { simpleText: "Root" },
                contentText: { simpleText: "Survived depth 1500" },
              }),
              deep,
              {
                continuationItemRenderer: {
                  continuationEndpoint: { continuationCommand: { token: "sibling-token-ok" } },
                },
              },
            ],
          },
        },
      ],
    };

    const commentsPage = parseCommentsFromNextResponse(commentsPayload);
    expect(commentsPage.comments).toHaveLength(1);
    expect(commentsPage.comments[0].id).toBe("root-ok");
    expect(commentsPage.continuation).toBe("sibling-token-ok");

    const repliesPayload = {
      onResponseReceivedEndpoints: [
        {
          appendContinuationItemsAction: {
            continuationItems: [
              deep,
              {
                commentRenderer: {
                  commentId: "reply-ok",
                  authorText: { simpleText: "Replier" },
                  contentText: { simpleText: "Deep reply safe" },
                },
              },
              {
                continuationItemRenderer: {
                  continuationEndpoint: { continuationCommand: { token: "reply-cont-ok" } },
                },
              },
            ],
          },
        },
      ],
    };

    const repliesPage = parseRepliesContinuation(repliesPayload);
    expect(repliesPage.replies.map((r) => r.id)).toEqual(["reply-ok"]);
    expect(repliesPage.continuation).toBe("reply-cont-ok");
  });

  it("handles 1,000+ entity-based comment view models with matching entity payloads", () => {
    const count = 1000;
    const continuationItems = Array.from({ length: count }, (_, i) => ({
      commentThreadRenderer: {
        commentViewModel: { commentId: `ent-${i}`, replyLevel: 0 },
      },
    }));
    const mutations = Array.from({ length: count }, (_, i) => ({
      payload: {
        commentEntityPayload: {
          properties: {
            commentId: `ent-${i}`,
            content: { content: `Entity text ${i}` },
            publishedTime: "1 day ago",
            replyLevel: 0,
          },
          author: {
            displayName: `Entity Author ${i % 25}`,
            channelId: `UC_ENT_${i % 25}`,
          },
          toolbar: {
            likeCountNotliked: String(i * 2),
            replyCount: String(i % 5),
          },
        },
      },
    }));

    const payload = {
      onResponseReceivedEndpoints: [
        { appendContinuationItemsAction: { continuationItems } },
      ],
      frameworkUpdates: { entityBatchUpdate: { mutations } },
    };

    const start = performance.now();
    const page = parseCommentsFromNextResponse(payload);
    const elapsedMs = performance.now() - start;

    expect(page.comments).toHaveLength(count);
    expect(page.comments[0].text).toBe("Entity text 0");
    expect(page.comments[count - 1].id).toBe(`ent-${count - 1}`);
    expect(elapsedMs).toBeLessThan(5000);
  });
});

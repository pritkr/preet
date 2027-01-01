import { describe, expect, it } from "bun:test";
import {
  DEFAULT_TRENDING_PREFERENCES,
  EXPLORE_TRENDING_CATEGORIES,
  TRENDING_CATEGORIES,
  TRENDING_PREFS_STORAGE_KEY,
  TRENDING_REGIONS,
  SEARCH_FILTER_IDS,
  SEARCH_FILTERS,
  SEARCH_SORT_IDS,
  SEARCH_SORTS,
  decodeSearchParams,
  detectLiveBadge,
  encodeSearchParams,
  excludeShorts,
  extractLiveBadge,
  filterShortsItems,
  formatViewerCountLabel,
  getTrendingCategory,
  getTrendingRegion,
  isShortItem,
  isShortRenderer,
  loadTrendingPreferences,
  normalizeRegionCode,
  normalizeSearchFilter,
  normalizeSearchSort,
  normalizeTrendingCategory,
  onlyShorts,
  parseLiveChatStub,
  parseShortsResponse,
  parseTrendingPreferences,
  parseTrendingResponse,
  resolveTrendingClientContext,
  saveTrendingPreferences,
  serializeTrendingPreferences,
  type SearchFilterId,
  type SearchSortId,
  type TrendingPrefsStorage,
} from "./discovery";

function expectNoTrap(fn: () => unknown): unknown {
  try {
    return fn();
  } catch (err) {
    throw new Error(`unexpected trap: ${String(err)}`);
  }
}

describe("search filter & sort params", () => {
  it("exposes all 8 filters and 4 sorts with metadata", () => {
    expect([...SEARCH_FILTER_IDS]).toEqual([
      "all",
      "videos",
      "channels",
      "playlists",
      "songs",
      "albums",
      "live",
      "shorts",
    ]);
    expect([...SEARCH_SORT_IDS]).toEqual([
      "relevance",
      "upload_date",
      "view_count",
      "rating",
    ]);
    expect(SEARCH_FILTERS.map((f) => f.id)).toEqual([...SEARCH_FILTER_IDS]);
    expect(SEARCH_SORTS.map((s) => s.id)).toEqual([...SEARCH_SORT_IDS]);
    for (const filter of SEARCH_FILTERS) expect(filter.label.length).toBeGreaterThan(0);
    for (const sort of SEARCH_SORTS) expect(sort.label.length).toBeGreaterThan(0);
  });

  it("encodes all 32 combinations deterministically, URL-safely and distinctly", () => {
    const seen = new Map<string, string>();
    for (const filter of SEARCH_FILTER_IDS as readonly SearchFilterId[]) {
      for (const sort of SEARCH_SORT_IDS as readonly SearchSortId[]) {
        const encoded = encodeSearchParams(filter, sort);
        const key = `${filter}:${sort}`;
        expect(typeof encoded).toBe("string");
        expect(/^[A-Za-z0-9_-]*$/.test(encoded)).toBe(true);
        expect(encoded).not.toContain("+");
        expect(encoded).not.toContain("/");
        expect(encoded).not.toContain("=");
        expect(encodeSearchParams(filter, sort)).toBe(encoded);

        if (filter === "all" && sort === "relevance") {
          expect(encoded).toBe("");
        } else {
          expect(encoded.length).toBeGreaterThan(0);
        }

        const previous = seen.get(encoded);
        expect(previous).toBeUndefined();
        seen.set(encoded, key);

        const decoded = decodeSearchParams(encoded);
        expect(decoded).toEqual({ filter, sort });
      }
    }
    expect(seen.size).toBe(32);
  });

  it("decodes standard base64 and padded forms", () => {
    const encoded = encodeSearchParams("videos", "relevance");
    // Standard base64 alphabet variant with padding still round-trips.
    const standard = encoded.replace(/-/g, "+").replace(/_/g, "/") + "==";
    expect(decodeSearchParams(standard)).toEqual({
      filter: "videos",
      sort: "relevance",
    });
  });

  it("rejects malformed params safely", () => {
    expect(decodeSearchParams("")).toEqual({ filter: "all", sort: "relevance" });
    expect(decodeSearchParams("   ")).toEqual({ filter: "all", sort: "relevance" });
    expect(decodeSearchParams("!!!")).toBeNull();
    expect(decodeSearchParams("A")).toBeNull(); // invalid base64 length
    expect(decodeSearchParams(undefined as unknown as string)).toBeNull();
    expect(decodeSearchParams(42 as unknown as string)).toBeNull();
    // 08 09 -> sort code 9 is unknown
    expect(decodeSearchParams("CAk")).toBeNull();
    // 12 01 ff -> unknown filter submessage
    expect(decodeSearchParams("EgH_")).toBeNull();
    // truncated length-delimited field
    expect(decodeSearchParams("EgQIAQ")).toBeNull();
  });

  it("normalizes filter and sort inputs", () => {
    expect(normalizeSearchFilter("videos")).toBe("videos");
    expect(normalizeSearchFilter("  LIVE ")).toBe("live");
    expect(normalizeSearchFilter("artists")).toBe("channels");
    expect(normalizeSearchFilter("ARTIST")).toBe("channels");
    expect(normalizeSearchFilter("album")).toBe("albums");
    expect(normalizeSearchFilter("something-unknown")).toBe("all");
    expect(normalizeSearchFilter(null)).toBe("all");
    expect(normalizeSearchFilter(123)).toBe("all");

    expect(normalizeSearchSort("relevance")).toBe("relevance");
    expect(normalizeSearchSort("upload_date")).toBe("upload_date");
    expect(normalizeSearchSort("Upload Date")).toBe("upload_date");
    expect(normalizeSearchSort("view-count")).toBe("view_count");
    expect(normalizeSearchSort("rating")).toBe("rating");
    expect(normalizeSearchSort("nonsense")).toBe("relevance");
    expect(normalizeSearchSort(undefined)).toBe("relevance");
  });

  it("round-trips the full 8x4 filter/sort matrix through standard base64, padding, and whitespace", () => {
    expect(SEARCH_FILTER_IDS.length).toBe(8);
    expect(SEARCH_SORT_IDS.length).toBe(4);
    const matrix: Array<{ filter: SearchFilterId; sort: SearchSortId; token: string }> = [];
    for (const filter of SEARCH_FILTER_IDS as readonly SearchFilterId[]) {
      for (const sort of SEARCH_SORT_IDS as readonly SearchSortId[]) {
        const token = encodeSearchParams(filter, sort);
        matrix.push({ filter, sort, token });
        // Re-encode with whitespace/case variants normalized.
        expect(encodeSearchParams(`  ${filter.toUpperCase()} ` as SearchFilterId, ` ${sort.toUpperCase()} ` as SearchSortId)).toBe(token);
        // Round-trip directly, with whitespace, and as padded standard base64.
        expect(decodeSearchParams(token)).toEqual({ filter, sort });
        expect(decodeSearchParams(`  ${token}\n`)).toEqual({ filter, sort });
        if (token.length > 0) {
          const padLen = (4 - (token.length % 4)) % 4;
          const std = token.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat(padLen);
          expect(decodeSearchParams(std)).toEqual({ filter, sort });
        }
      }
    }
    expect(matrix.length).toBe(32);
    expect(new Set(matrix.map((m) => m.token)).size).toBe(32);
  });
});

describe("trending preferences persistence", () => {
  function createMemoryStorage(): TrendingPrefsStorage & { store: Map<string, string> } {
    const store = new Map<string, string>();
    return {
      store,
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => {
        store.set(key, value);
      },
    };
  }

  it("round-trips valid region (GL) and category preferences", () => {
    const storage = createMemoryStorage();
    const saved = saveTrendingPreferences(storage, { region: "jp", category: "gaming" });
    expect(saved).toEqual({ region: "JP", category: "gaming" });
    expect(storage.store.has(TRENDING_PREFS_STORAGE_KEY)).toBe(true);
    expect(loadTrendingPreferences(storage)).toEqual({ region: "JP", category: "gaming" });
  });

  it("persists normalized defaults for invalid region or category values", () => {
    const storage = createMemoryStorage();
    const saved = saveTrendingPreferences(storage, {
      region: "ZZ",
      category: "invalid" as never,
    });
    expect(saved).toEqual(DEFAULT_TRENDING_PREFERENCES);
    expect(loadTrendingPreferences(storage)).toEqual({ region: "IN", category: "now" });
  });

  it("supports custom storage keys and serializer/parser round-trips", () => {
    const storage = createMemoryStorage();
    const key = "preet.trending.custom";
    saveTrendingPreferences(storage, { region: "US", category: "music" }, key);
    expect(loadTrendingPreferences(storage)).toEqual(DEFAULT_TRENDING_PREFERENCES);
    expect(loadTrendingPreferences(storage, key)).toEqual({ region: "US", category: "music" });

    const serialized = serializeTrendingPreferences({ region: " kr ", category: "sports" });
    expect(parseTrendingPreferences(serialized)).toEqual({ region: "KR", category: "sports" });
  });

  it("handles missing, malformed, and throwing storage safely without trapping", () => {
    expect(parseTrendingPreferences(null)).toEqual(DEFAULT_TRENDING_PREFERENCES);
    expect(parseTrendingPreferences("")).toEqual(DEFAULT_TRENDING_PREFERENCES);
    expect(parseTrendingPreferences("{bad json")).toEqual(DEFAULT_TRENDING_PREFERENCES);
    expect(parseTrendingPreferences("[]")).toEqual(DEFAULT_TRENDING_PREFERENCES);
    expect(parseTrendingPreferences(JSON.stringify({ region: 42, category: null }))).toEqual(
      DEFAULT_TRENDING_PREFERENCES,
    );
    expect(loadTrendingPreferences(null)).toEqual(DEFAULT_TRENDING_PREFERENCES);
    expect(loadTrendingPreferences(undefined)).toEqual(DEFAULT_TRENDING_PREFERENCES);
    expect(saveTrendingPreferences(null, { region: "DE", category: "news" })).toEqual({
      region: "DE",
      category: "news",
    });

    const throwing: TrendingPrefsStorage = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("quota");
      },
    };
    expect(expectNoTrap(() => loadTrendingPreferences(throwing))).toEqual(
      DEFAULT_TRENDING_PREFERENCES,
    );
    expect(
      expectNoTrap(() => saveTrendingPreferences(throwing, { region: "BR", category: "movies" })),
    ).toEqual({ region: "BR", category: "movies" });
  });
});

describe("trending regions & categories", () => {
  it("covers the required regions and categories", () => {
    expect(TRENDING_REGIONS.length).toBeGreaterThanOrEqual(12);
    const codes = TRENDING_REGIONS.map((r) => r.code);
    for (const code of ["IN", "US", "GB", "JP", "KR", "DE", "FR", "BR", "CA", "AU", "ID", "MX"]) {
      expect(codes).toContain(code);
    }
    for (const region of TRENDING_REGIONS) {
      expect(region.label.length).toBeGreaterThan(0);
      expect(region.hl.length).toBeGreaterThan(0);
    }
    const ids = TRENDING_CATEGORIES.map((c) => c.id);
    expect(ids).toEqual([
      "now",
      "music",
      "gaming",
      "movies",
      "news",
      "sports",
      "podcasts",
    ]);
    for (const cat of TRENDING_CATEGORIES) expect(cat.label.length).toBeGreaterThan(0);
  });

  it("normalizes region codes and categories safely", () => {
    expect(normalizeRegionCode("us")).toBe("US");
    expect(normalizeRegionCode(" jp ")).toBe("JP");
    expect(normalizeRegionCode("ZZ")).toBe("IN");
    expect(normalizeRegionCode("USA")).toBe("IN");
    expect(normalizeRegionCode("")).toBe("IN");
    expect(normalizeRegionCode(null)).toBe("IN");
    expect(normalizeRegionCode(12)).toBe("IN");

    expect(normalizeTrendingCategory("gaming")).toBe("gaming");
    expect(normalizeTrendingCategory(" MOVIES ")).toBe("movies");
    expect(normalizeTrendingCategory("bogus")).toBe("now");
    expect(normalizeTrendingCategory(undefined)).toBe("now");
  });
});

describe("detectLiveBadge", () => {
  it("detects LIVE_NOW badges and viewer counts", () => {
    const info = detectLiveBadge({
      badges: [
        { metadataBadgeRenderer: { style: "BADGE_STYLE_TYPE_LIVE_NOW", label: "LIVE" } },
      ],
      viewCountText: { simpleText: "12K watching now" },
    });
    expect(info.isLive).toBe(true);
    expect(info.label).toBe("LIVE");
    expect(info.viewerCountText).toBe("12K watching now");
  });

  it("detects upcoming badges", () => {
    const info = detectLiveBadge({
      badges: [
        { metadataBadgeRenderer: { style: "BADGE_STYLE_TYPE_UPCOMING", label: "UPCOMING" } },
      ],
    });
    expect(info.isLive).toBe(false);
    expect(info.isUpcoming).toBe(true);
    expect(info.label).toBe("UPCOMING");
  });

  it("detects live overlays and live length text", () => {
    const overlay = detectLiveBadge({
      thumbnailOverlays: [
        {
          thumbnailOverlayTimeStatusRenderer: {
            style: "LIVE",
            text: { simpleText: "LIVE" },
          },
        },
      ],
    });
    expect(overlay.isLive).toBe(true);
    expect(overlay.label).toBe("LIVE");

    const length = detectLiveBadge({ lengthText: { simpleText: "LIVE" } });
    expect(length.isLive).toBe(true);
  });

  it("detects viewer count text without an explicit badge", () => {
    const info = detectLiveBadge({
      viewCountText: { runs: [{ text: "1,234 watching now" }] },
    });
    expect(info.isLive).toBe(true);
    expect(info.viewerCountText).toBe("1,234 watching now");
  });

  it("returns not-live for normal videos and malformed input", () => {
    expect(
      detectLiveBadge({
        lengthText: { simpleText: "3:45" },
        viewCountText: { simpleText: "1.2M views" },
        badges: [{ metadataBadgeRenderer: { style: "BADGE_STYLE_TYPE_SIMPLE", label: "4K" } }],
      })
    ).toEqual({ isLive: false });
    expect(detectLiveBadge(null)).toEqual({ isLive: false });
    expect(detectLiveBadge("nope")).toEqual({ isLive: false });
    expect(detectLiveBadge([])).toEqual({ isLive: false });
  });
});

const VID = {
  one: "vid00000001",
  two: "vid00000002",
  three: "vid00000003",
  four: "vid00000004",
  five: "vid00000005",
  six: "vid00000006",
  seven: "vid00000007",
};

function videoRenderer(overrides: Record<string, unknown> = {}) {
  return {
    videoRenderer: {
      videoId: VID.one,
      title: { runs: [{ text: "First Video" }] },
      ownerText: {
        runs: [
          {
            text: "Channel One",
            navigationEndpoint: { browseEndpoint: { browseId: "UC1234567890" } },
          },
        ],
      },
      thumbnail: {
        thumbnails: [
          { url: "https://i.ytimg.com/vi/vid00000001/hq.jpg", width: 480, height: 360 },
        ],
      },
      lengthText: { simpleText: "3:45" },
      viewCountText: { simpleText: "1.2M views" },
      publishedTimeText: { simpleText: "2 days ago" },
      ...overrides,
    },
  };
}

describe("parseTrendingResponse", () => {
  it("parses mixed renderers, skips malformed and non-HTTPS entries", () => {
    const payload = {
      contents: {
        singleColumnBrowseResultsRenderer: {
          tabs: [
            {
              tabRenderer: {
                content: {
                  sectionListRenderer: {
                    contents: [
                      null,
                      "junk",
                      42,
                      { musicCarouselShelfRenderer: {} },
                      {
                        itemSectionRenderer: {
                          contents: [
                            videoRenderer(),
                            // duplicate id -> deduped
                            videoRenderer({ title: { simpleText: "Duplicate" } }),
                            // non-HTTPS thumbnail -> skipped
                            videoRenderer({
                              videoId: VID.two,
                              thumbnail: {
                                thumbnails: [{ url: "http://insecure.example/thumb.jpg" }],
                              },
                            }),
                            // missing videoId -> skipped
                            videoRenderer({ videoId: "" }),
                            // malformed videoRenderer value
                            { videoRenderer: "not-a-renderer" },
                            // live video
                            videoRenderer({
                              videoId: VID.three,
                              title: { simpleText: "Live Stream" },
                              lengthText: { simpleText: "LIVE" },
                              badges: [
                                {
                                  metadataBadgeRenderer: {
                                    style: "BADGE_STYLE_TYPE_LIVE_NOW",
                                    label: "LIVE",
                                  },
                                },
                              ],
                              viewCountText: { simpleText: "4.5K watching now" },
                            }),
                            {
                              reelItemRenderer: {
                                videoId: VID.four,
                                headline: { simpleText: "A Short" },
                                thumbnail: {
                                  thumbnails: [
                                    {
                                      url: "https://i.ytimg.com/vi/vid00000004/hq.jpg",
                                      width: 360,
                                      height: 640,
                                    },
                                  ],
                                },
                                viewCountText: { simpleText: "50K views" },
                              },
                            },
                            {
                              shortsLockupViewModel: {
                                entityId: VID.five,
                                onTap: {
                                  innertubeCommand: {
                                    reelWatchEndpoint: { videoId: VID.five },
                                  },
                                },
                                overlayMetadata: {
                                  primaryText: { simpleText: "Lockup Short" },
                                  secondaryText: { simpleText: "12K views" },
                                },
                                thumbnail: {
                                  thumbnails: [
                                    { url: "https://i.ytimg.com/vi/vid00000005/hq.jpg" },
                                  ],
                                },
                              },
                            },
                            {
                              musicResponsiveListItemRenderer: {
                                playlistItemData: { videoId: VID.six },
                                flexColumns: [
                                  {
                                    musicResponsiveListItemFlexColumnRenderer: {
                                      text: { runs: [{ text: "A Song" }] },
                                    },
                                  },
                                  {
                                    musicResponsiveListItemFlexColumnRenderer: {
                                      text: {
                                        runs: [
                                          { text: "Song" },
                                          { text: " · " },
                                          {
                                            text: "Artist Name",
                                            navigationEndpoint: {
                                              browseEndpoint: { browseId: "UCabcdefghij" },
                                            },
                                          },
                                        ],
                                      },
                                    },
                                  },
                                ],
                                fixedColumns: [
                                  {
                                    musicResponsiveListItemFixedColumnRenderer: {
                                      text: { simpleText: "2:31" },
                                    },
                                  },
                                ],
                                thumbnailRenderer: {
                                  musicThumbnailRenderer: {
                                    thumbnail: {
                                      thumbnails: [
                                        { url: "https://lh3.googleusercontent.com/abc" },
                                      ],
                                    },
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
        },
      },
    };

    const feed = parseTrendingResponse(payload, { region: "us", category: "music" });
    expect(feed.region).toBe("US");
    expect(feed.category).toBe("music");
    expect(feed.items.map((i) => i.videoId)).toEqual([
      VID.one,
      VID.three,
      VID.four,
      VID.five,
      VID.six,
    ]);

    const first = feed.items[0];
    expect(first.title).toBe("First Video");
    expect(first.channelName).toBe("Channel One");
    expect(first.channelBrowseId).toBe("UC1234567890");
    expect(first.thumbnailUrl).toContain("https://");
    expect(first.durationText).toBe("3:45");
    expect(first.viewCountText).toBe("1.2M views");
    expect(first.publishedText).toBe("2 days ago");
    expect(first.kind).toBe("video");
    expect(first.live.isLive).toBe(false);
    expect(first.subtitle).toContain("Channel One");

    const liveItem = feed.items[1];
    expect(liveItem.kind).toBe("live");
    expect(liveItem.live.isLive).toBe(true);
    expect(liveItem.live.viewerCountText).toBe("4.5K watching now");

    const reel = feed.items[2];
    expect(reel.kind).toBe("short");
    expect(reel.title).toBe("A Short");

    const lockup = feed.items[3];
    expect(lockup.kind).toBe("short");
    expect(lockup.title).toBe("Lockup Short");

    const song = feed.items[4];
    expect(song.kind).toBe("song");
    expect(song.title).toBe("A Song");
    expect(song.channelName).toBe("Artist Name");
    expect(song.channelBrowseId).toBe("UCabcdefghij");
    expect(song.durationText).toBe("2:31");
    expect(song.subtitle).toContain("Artist Name");
  });

  it("handles empty, null, primitive and cyclic-ish payloads safely", () => {
    for (const payload of [null, undefined, 0, "text", true, [], {}, { contents: null }]) {
      const feed = expectNoTrap(() => parseTrendingResponse(payload)) as ReturnType<
        typeof parseTrendingResponse
      >;
      expect(feed.region).toBe("IN");
      expect(feed.category).toBe("now");
      expect(feed.items).toEqual([]);
    }
    const deep: Record<string, unknown> = {};
    let cursor = deep;
    for (let i = 0; i < 80; i++) {
      const next: Record<string, unknown> = {};
      cursor.child = next;
      cursor = next;
    }
    const feed = parseTrendingResponse(deep);
    expect(feed.items).toEqual([]);
  });

  it("skips renderers with protocol-relative or missing thumbnails normalized safely", () => {
    const payload = {
      itemSectionRenderer: {
        contents: [
          videoRenderer({
            videoId: VID.seven,
            thumbnail: {
              thumbnails: [
                { url: "//i.ytimg.com/vi/vid00000007/hq.jpg", width: 480, height: 360 },
              ],
            },
          }),
          videoRenderer({
            videoId: VID.two,
            thumbnail: { thumbnails: [{ url: "javascript:alert(1)" }] },
          }),
        ],
      },
    };
    const feed = parseTrendingResponse(payload);
    expect(feed.items.map((i) => i.videoId)).toEqual([VID.seven]);
    expect(feed.items[0].thumbnailUrl.startsWith("https://")).toBe(true);
  });
});

describe("parseShortsResponse", () => {
  it("extracts shorts, dedupes by videoId and skips malformed entries", () => {
    const payload = {
      reelWatchResults: {
        contents: [
          {
            reelItemRenderer: {
              videoId: VID.one,
              headline: { simpleText: "Short One" },
              thumbnail: {
                thumbnails: [{ url: "https://i.ytimg.com/vi/vid00000001/hq.jpg" }],
              },
              navigationEndpoint: { reelWatchEndpoint: { videoId: VID.one } },
            },
          },
          {
            reelItemRenderer: {
              videoId: VID.one,
              headline: { simpleText: "Short One Duplicate" },
              thumbnail: {
                thumbnails: [{ url: "https://i.ytimg.com/vi/vid00000001/hq.jpg" }],
              },
            },
          },
          {
            reelItemRenderer: {
              videoId: VID.two,
              headline: { simpleText: "No Thumb" },
              thumbnail: { thumbnails: [] },
            },
          },
          {
            reelItemRenderer: {
              videoId: VID.three,
              headline: { simpleText: "HTTP Thumb" },
              thumbnail: {
                thumbnails: [{ url: "http://i.ytimg.com/vi/vid00000003/hq.jpg" }],
              },
            },
          },
          {
            shortsLockupViewModel: {
              onTap: {
                innertubeCommand: {
                  reelWatchEndpoint: { videoId: VID.four },
                },
              },
              overlayMetadata: { primaryText: { simpleText: "Lockup Short" } },
              thumbnail: {
                thumbnails: [{ url: "https://i.ytimg.com/vi/vid00000004/hq.jpg" }],
              },
            },
          },
          null,
          "bad",
          { reelItemRenderer: { videoId: "bad id", thumbnail: null } },
          {
            reelItemRenderer: {
              videoId: VID.five,
              thumbnail: {
                thumbnails: [{ url: "https://i.ytimg.com/vi/vid00000005/hq.jpg" }],
              },
              lengthText: { simpleText: "0:30" },
              viewCountText: { simpleText: "10K views" },
            },
          },
        ],
      },
    };

    const items = parseShortsResponse(payload);
    expect(items.map((i) => i.videoId)).toEqual([VID.one, VID.four, VID.five]);
    for (const item of items) expect(item.kind).toBe("short");
    expect(items[0].title).toBe("Short One");
    expect(items[1].title).toBe("Lockup Short");
    expect(items[2].durationText).toBe("0:30");
  });

  it("returns empty list on malformed payloads", () => {
    for (const payload of [null, undefined, 7, "x", {}, [], { contents: "nope" }]) {
      expect(expectNoTrap(() => parseShortsResponse(payload))).toEqual([]);
    }
  });
});

describe("parseLiveChatStub", () => {
  it("extracts continuation and viewer count from a nested liveChatRenderer", () => {
    const payload = {
      contents: {
        singleColumnWatchNextResults: {
          conversationBar: {
            liveChatRenderer: {
              continuations: [
                { reloadContinuationData: { continuation: "TOKEN_ABC_123" } },
              ],
              header: {
                liveChatHeaderRenderer: {
                  viewerCountText: {
                    runs: [{ text: "1,234 watching now" }],
                  },
                },
              },
            },
          },
        },
      },
    };
    const stub = parseLiveChatStub(VID.one, payload);
    expect(stub).toEqual({
      videoId: VID.one,
      available: true,
      continuation: "TOKEN_ABC_123",
      messageCountText: "1,234 watching now",
    });
  });

  it("supports a direct renderer root and invalidation continuations", () => {
    const stub = parseLiveChatStub(VID.two, {
      continuations: [
        { invalidationContinuationData: { continuation: "TOKEN_DEF" } },
      ],
      messageCountText: { simpleText: "42 messages" },
    });
    expect(stub.videoId).toBe(VID.two);
    expect(stub.available).toBe(true);
    expect(stub.continuation).toBe("TOKEN_DEF");
    expect(stub.messageCountText).toBe("42 messages");
  });

  it("reports unavailable chat for missing/malformed payloads", () => {
    for (const payload of [null, undefined, {}, [], "bad", { liveChatRenderer: {} }]) {
      const stub = parseLiveChatStub(VID.three, payload);
      expect(stub.videoId).toBe(VID.three);
      expect(stub.available).toBe(false);
      expect(stub.continuation).toBeUndefined();
    }
    const badId = parseLiveChatStub("not a valid id", null);
    expect(badId.videoId).toBe("");
    expect(badId.available).toBe(false);
  });
});

describe("Wave 7 GL regions, Explore categories, live viewerCountLabel & Shorts helpers", () => {
  it("supports IN, US, GB, JP, KR, DE, FR, BR, GLOBAL and resolves client context", () => {
    const codes = TRENDING_REGIONS.map((r) => r.code);
    for (const code of ["IN", "US", "GB", "JP", "KR", "DE", "FR", "BR", "GLOBAL"]) {
      expect(codes).toContain(code);
      expect(normalizeRegionCode(code.toLowerCase())).toBe(code);
      expect(getTrendingRegion(code).code).toBe(code);
    }
    expect(normalizeRegionCode(" global ")).toBe("GLOBAL");
    expect(resolveTrendingClientContext("GLOBAL")).toEqual({ region: "GLOBAL", hl: "en" });
    expect("gl" in resolveTrendingClientContext("GLOBAL")).toBe(false);
    expect(resolveTrendingClientContext("jp")).toEqual({ region: "JP", hl: "ja", gl: "JP" });
    expect(resolveTrendingClientContext("INVALID")).toEqual({ region: "IN", hl: "en", gl: "IN" });
  });

  it("exposes Explore categories Music, Gaming, News, Movies, Podcasts, Live and filters live category", () => {
    expect(EXPLORE_TRENDING_CATEGORIES.map((c) => c.label)).toEqual([
      "Music",
      "Gaming",
      "News",
      "Movies",
      "Podcasts",
      "Live",
    ]);
    expect(normalizeTrendingCategory("Live")).toBe("live");
    expect(getTrendingCategory("LIVE").id).toBe("live");
    expect(getTrendingCategory("music").params).toBeDefined();
    expect(getTrendingCategory("unknown").id).toBe("now");

    const payload = {
      itemSectionRenderer: {
        contents: [
          videoRenderer({ videoId: VID.one, title: { simpleText: "Normal Video" } }),
          videoRenderer({
            videoId: VID.two,
            title: { simpleText: "Live Concert" },
            badges: [
              { metadataBadgeRenderer: { style: "BADGE_STYLE_TYPE_LIVE_NOW", label: "LIVE" } },
            ],
            viewCountText: { simpleText: "8.2K watching now" },
          }),
          videoRenderer({
            videoId: VID.three,
            title: { simpleText: "Upcoming Premiere" },
            upcomingEventData: { startTime: "1735689600" },
          }),
        ],
      },
    };
    const liveFeed = parseTrendingResponse(payload, { region: "GLOBAL", category: "Live" });
    expect(liveFeed.region).toBe("GLOBAL");
    expect(liveFeed.category).toBe("live");
    expect(liveFeed.items.map((i) => i.videoId)).toEqual([VID.two, VID.three]);
    expect(liveFeed.items[0].live.viewerCountLabel).toBe("8.2K watching now");
    expect(liveFeed.items[1].live.isUpcoming).toBe(true);
  });

  it("extracts isLive, isUpcoming, viewerCountLabel cleanly and survives malformed fields", () => {
    const live = extractLiveBadge({
      badges: [{ metadataBadgeRenderer: { style: "BADGE_STYLE_TYPE_LIVE_NOW", label: "LIVE" } }],
      viewCountText: { runs: [{ text: "15K " }, { text: "  watching now  " }] },
    });
    expect(live.isLive).toBe(true);
    expect(live.isUpcoming).toBeUndefined();
    expect(live.viewerCountLabel).toBe("15K watching now");
    expect(live.viewerCountText).toBe("15K   watching now");

    const upcoming = extractLiveBadge({
      upcomingEventData: { startTime: "1700000000" },
    });
    expect(upcoming.isLive).toBe(false);
    expect(upcoming.isUpcoming).toBe(true);
    expect(upcoming.viewerCountLabel).toBeUndefined();

    expect(formatViewerCountLabel("  3,421   watching  ")).toBe("3,421 watching");
    expect(formatViewerCountLabel(null)).toBeUndefined();
    expect(formatViewerCountLabel(42)).toBeUndefined();

    const malformedInputs: unknown[] = [
      { badges: "bad", thumbnailOverlays: 123, viewCountText: { runs: [null, { text: 7 }] } },
      { badges: [null, { metadataBadgeRenderer: { style: 99, label: [] } }] },
      { thumbnailOverlays: [{ thumbnailOverlayTimeStatusRenderer: null }] },
      { upcomingEventData: {} },
      { liveBroadcastDetails: { isLiveNow: "yes" } },
      { isLive: "true" },
    ];
    for (const input of malformedInputs) {
      const info = expectNoTrap(() => extractLiveBadge(input)) as ReturnType<
        typeof extractLiveBadge
      >;
      expect(info.isLive).toBe(false);
    }
  });

  it("detects and filters Shorts across renderers, items, and parseTrendingResponse", () => {
    expect(isShortRenderer({ reelItemRenderer: { videoId: VID.one } })).toBe(true);
    expect(isShortRenderer({ shortsLockupViewModel: { entityId: VID.two } })).toBe(true);
    expect(isShortRenderer({ navigationEndpoint: { reelWatchEndpoint: { videoId: VID.three } } })).toBe(true);
    expect(isShortRenderer({ url: "https://www.youtube.com/shorts/abc123DEF45" })).toBe(true);
    expect(isShortRenderer({ title: { simpleText: "Quick riff #shorts" } })).toBe(true);
    expect(isShortRenderer({ badges: [{ metadataBadgeRenderer: { label: "SHORT" } }] })).toBe(true);
    expect(isShortRenderer({ title: { simpleText: "Full album review" } })).toBe(false);
    expect(isShortRenderer(null)).toBe(false);
    expect(isShortRenderer({ badges: "bad", url: 123 })).toBe(false);

    const payload = {
      itemSectionRenderer: {
        contents: [
          videoRenderer({ videoId: VID.one, title: { simpleText: "Full Track" } }),
          videoRenderer({ videoId: VID.two, title: { simpleText: "Studio Snippet #Shorts" } }),
          {
            reelItemRenderer: {
              videoId: VID.three,
              headline: { simpleText: "Reel Short" },
              thumbnail: { thumbnails: [{ url: "https://i.ytimg.com/vi/vid00000003/hq.jpg" }] },
            },
          },
          videoRenderer({
            videoId: VID.four,
            title: { simpleText: "URL Short" },
            navigationEndpoint: {
              commandMetadata: { webCommandMetadata: { url: "/shorts/vid00000004" } },
            },
          }),
        ],
      },
    };

    const all = parseTrendingResponse(payload, { region: "IN", category: "music" });
    expect(all.items.map((i) => i.videoId)).toEqual([VID.one, VID.two, VID.three, VID.four]);
    expect(isShortItem(all.items[0])).toBe(false);
    expect(isShortItem(all.items[1])).toBe(true);
    expect(isShortItem(all.items[2])).toBe(true);
    expect(isShortItem(all.items[3])).toBe(true);

    expect(excludeShorts(all.items).map((i) => i.videoId)).toEqual([VID.one]);
    expect(onlyShorts(all.items).map((i) => i.videoId)).toEqual([VID.two, VID.three, VID.four]);
    expect(filterShortsItems(null, "exclude")).toEqual([]);
    expect(filterShortsItems(undefined, "only")).toEqual([]);
    expect(filterShortsItems([null, undefined, all.items[0], all.items[1]], "exclude").map((i) => i.videoId)).toEqual([VID.one]);

    const noShorts = parseTrendingResponse(payload, { region: "IN", excludeShorts: true });
    expect(noShorts.items.map((i) => i.videoId)).toEqual([VID.one]);
  });
});

import { describe, expect, it, mock } from "bun:test";
import {
  BROWSE_CACHE_TTL_MS,
  TRENDING_BROWSE_ID,
  buildTrendingBrowsePayload,
  clearBrowseCache,
  fetchCollectionDetail,
  fetchTrendingBrowse,
  inferCollectionKind,
  parseCollectionBrowse,
  type CollectionDetail,
} from "./browse";
import { SwrCache } from "./swr_cache";

function textRuns(...parts: Array<string | { text: string; browseId?: string; videoId?: string }>) {
  return {
    runs: parts.map((p) => {
      if (typeof p === "string") return { text: p };
      if (p.videoId) {
        return {
          text: p.text,
          navigationEndpoint: { watchEndpoint: { videoId: p.videoId } },
        };
      }
      if (p.browseId) {
        return {
          text: p.text,
          navigationEndpoint: { browseEndpoint: { browseId: p.browseId } },
        };
      }
      return { text: p.text };
    }),
  };
}

function thumb(url: string, width: number, height: number) {
  return {
    musicThumbnailRenderer: {
      thumbnail: {
        thumbnails: [{ url, width, height }],
      },
    },
  };
}

function makeTrackRow(opts: {
  videoId: string;
  title: string;
  artist?: string;
  artistBrowseId?: string;
  album?: string;
  albumBrowseId?: string;
  duration?: string;
  thumbUrl?: string;
}) {
  return {
    musicResponsiveListItemRenderer: {
      playlistItemData: { videoId: opts.videoId },
      thumbnail: opts.thumbUrl ? thumb(opts.thumbUrl, 120, 120) : undefined,
      flexColumns: [
        {
          musicResponsiveListItemFlexColumnRenderer: {
            text: textRuns({ text: opts.title, videoId: opts.videoId }),
          },
        },
        {
          musicResponsiveListItemFlexColumnRenderer: {
            text: textRuns(
              ...(opts.artist
                ? [{ text: opts.artist, browseId: opts.artistBrowseId }]
                : []),
              ...(opts.artist && opts.album ? [" • "] : []),
              ...(opts.album
                ? [{ text: opts.album, browseId: opts.albumBrowseId }]
                : [])
            ),
          },
        },
      ],
      fixedColumns: opts.duration
        ? [
            {
              musicResponsiveListItemFixedColumnRenderer: {
                text: { runs: [{ text: opts.duration }] },
              },
            },
          ]
        : [],
    },
  };
}

function makeRelatedCard(opts: {
  browseId: string;
  title: string;
  subtitle: string;
  thumbUrl: string;
}) {
  return {
    musicTwoRowItemRenderer: {
      title: textRuns({ text: opts.title, browseId: opts.browseId }),
      subtitle: { runs: [{ text: opts.subtitle }] },
      navigationEndpoint: { browseEndpoint: { browseId: opts.browseId } },
      thumbnailRenderer: thumb(opts.thumbUrl, 544, 544),
    },
  };
}

describe("inferCollectionKind", () => {
  it("classifies album, artist, and playlist browseIds", () => {
    expect(inferCollectionKind("MPREb_abc123")).toBe("album");
    expect(inferCollectionKind("OLAK5uy_xyz789")).toBe("album");
    expect(inferCollectionKind("UC1234567890abcdef")).toBe("artist");
    expect(inferCollectionKind("VLPL12345")).toBe("playlist");
    expect(inferCollectionKind("PL12345")).toBe("playlist");
    expect(inferCollectionKind("RDCLAK5uy_curated")).toBe("playlist");
    expect(inferCollectionKind("LM")).toBe("playlist");
  });

  it("returns null for unknown or empty ids", () => {
    expect(inferCollectionKind("")).toBeNull();
    expect(inferCollectionKind("   ")).toBeNull();
    expect(inferCollectionKind("FEmusic_home")).toBeNull();
    expect(inferCollectionKind("random_id")).toBeNull();
  });
});

describe("parseCollectionBrowse", () => {
  it("parses an album with musicResponsiveHeaderRenderer and musicShelfRenderer", () => {
    const albumFixture = {
      contents: {
        twoColumnBrowseResultsRenderer: {
          tabs: [
            {
              tabRenderer: {
                content: {
                  sectionListRenderer: {
                    contents: [
                      {
                        musicResponsiveHeaderRenderer: {
                          title: { runs: [{ text: "Raat Ki Baat" }] },
                          straplineTextOne: textRuns({
                            text: "Arijit Singh",
                            browseId: "UCartist00001",
                          }),
                          subtitle: { runs: [{ text: "Album • 2024" }] },
                          secondSubtitle: { runs: [{ text: "3 songs • 11 minutes" }] },
                          description: {
                            musicDescriptionShelfRenderer: {
                              description: { runs: [{ text: "Late-night acoustic album." }] },
                            },
                          },
                          thumbnail: {
                            musicThumbnailRenderer: {
                              thumbnail: {
                                thumbnails: [
                                  { url: "//lh3.googleusercontent.com/small", width: 226, height: 226 },
                                  { url: "https://lh3.googleusercontent.com/large", width: 544, height: 544 },
                                ],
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
          secondaryContents: {
            sectionListRenderer: {
              contents: [
                {
                  musicShelfRenderer: {
                    contents: [
                      makeTrackRow({
                        videoId: "dQw4w9WgXcQ",
                        title: "Chandni",
                        duration: "3:45",
                      }),
                      // Duplicate videoId should be dropped
                      makeTrackRow({
                        videoId: "dQw4w9WgXcQ",
                        title: "Chandni (dup)",
                        duration: "3:45",
                      }),
                      makeTrackRow({
                        videoId: "abc123DEF45",
                        title: "Savera",
                        artist: "Arijit Singh",
                        artistBrowseId: "UCartist00001",
                        duration: "4:10",
                        thumbUrl: "https://lh3.googleusercontent.com/track2",
                      }),
                    ],
                  },
                },
                {
                  musicCarouselShelfRenderer: {
                    contents: [
                      makeRelatedCard({
                        browseId: "MPREb_other01",
                        title: "Subah",
                        subtitle: "Album • 2023",
                        thumbUrl: "https://lh3.googleusercontent.com/rel1",
                      }),
                      makeRelatedCard({
                        browseId: "FEmusic_ignore",
                        title: "Ignored",
                        subtitle: "Mood",
                        thumbUrl: "https://lh3.googleusercontent.com/rel_ign",
                      }),
                    ],
                  },
                },
              ],
            },
          },
        },
      },
    };

    const parsed = parseCollectionBrowse("MPREb_album01", albumFixture);
    expect(parsed).not.toBeNull();
    expect(parsed?.kind).toBe("album");
    expect(parsed?.browseId).toBe("MPREb_album01");
    expect(parsed?.title).toBe("Raat Ki Baat");
    expect(parsed?.year).toBe("2024");
    expect(parsed?.trackCountLabel).toBe("3 songs");
    expect(parsed?.description).toBe("Late-night acoustic album.");
    expect(parsed?.thumbnailUrl).toBe("https://lh3.googleusercontent.com/large");
    expect(parsed?.artistBrowseId).toBe("UCartist00001");

    expect(parsed?.tracks).toHaveLength(2);
    expect(parsed?.tracks[0]).toEqual({
      videoId: "dQw4w9WgXcQ",
      title: "Chandni",
      artist: "Arijit Singh",
      album: "Raat Ki Baat",
      thumbnailUrl: "https://lh3.googleusercontent.com/large",
      durationText: "3:45",
      durationMs: 225000,
      index: 0,
      artistBrowseId: "UCartist00001",
      albumBrowseId: "MPREb_album01",
    });
    expect(parsed?.tracks[1].index).toBe(1);
    expect(parsed?.tracks[1].thumbnailUrl).toBe("https://lh3.googleusercontent.com/track2");

    expect(parsed?.related).toEqual([
      {
        browseId: "MPREb_other01",
        kind: "album",
        title: "Subah",
        subtitle: "Album • 2023",
        thumbnailUrl: "https://lh3.googleusercontent.com/rel1",
      },
    ]);
  });

  it("parses an artist with musicImmersiveHeaderRenderer, top songs, and albums carousel", () => {
    const artistFixture = {
      header: {
        musicImmersiveHeaderRenderer: {
          title: { runs: [{ text: "Prateek Kuhad" }] },
          description: { runs: [{ text: "Indian singer-songwriter." }] },
          subscriptionButton: {
            subscribeButtonRenderer: {
              subscriberCountText: { runs: [{ text: "1.2M subscribers" }] },
            },
          },
          thumbnail: thumb("https://lh3.googleusercontent.com/artist_hero", 1080, 1080),
        },
      },
      contents: {
        singleColumnBrowseResultsRenderer: {
          tabs: [
            {
              tabRenderer: {
                content: {
                  sectionListRenderer: {
                    contents: [
                      {
                        musicShelfRenderer: {
                          contents: [
                            makeTrackRow({
                              videoId: "vid_1234567",
                              title: "Cold/Mess",
                              album: "Cold/Mess EP",
                              albumBrowseId: "MPREb_coldmess",
                              duration: "4:29",
                            }),
                          ],
                        },
                      },
                      {
                        musicCarouselShelfRenderer: {
                          contents: [
                            makeRelatedCard({
                              browseId: "MPREb_coldmess",
                              title: "Cold/Mess EP",
                              subtitle: "EP • 2018",
                              thumbUrl: "https://lh3.googleusercontent.com/ep",
                            }),
                            makeRelatedCard({
                              browseId: "UCsimilar0001",
                              title: "Anuv Jain",
                              subtitle: "Artist",
                              thumbUrl: "https://lh3.googleusercontent.com/sim",
                            }),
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

    const parsed = parseCollectionBrowse("UCprateek0001", artistFixture);
    expect(parsed).not.toBeNull();
    expect(parsed?.kind).toBe("artist");
    expect(parsed?.title).toBe("Prateek Kuhad");
    expect(parsed?.subtitle).toBe("1.2M subscribers");
    expect(parsed?.description).toBe("Indian singer-songwriter.");
    expect(parsed?.artistBrowseId).toBe("UCprateek0001");
    expect(parsed?.tracks).toHaveLength(1);
    expect(parsed?.tracks[0].artist).toBe("Prateek Kuhad");
    expect(parsed?.tracks[0].albumBrowseId).toBe("MPREb_coldmess");
    expect(parsed?.related).toHaveLength(2);
    expect(parsed?.related[0].kind).toBe("album");
    expect(parsed?.related[1].kind).toBe("artist");
  });

  it("parses a playlist with musicDetailHeaderRenderer and musicPlaylistShelfRenderer", () => {
    const playlistFixture = {
      header: {
        musicDetailHeaderRenderer: {
          title: { simpleText: "Monsoon Chai" },
          subtitle: textRuns(
            "Playlist",
            " • ",
            { text: "Preet Curated", browseId: "UCcurator0001" },
            " • ",
            "2025"
          ),
          secondSubtitle: { simpleText: "2 songs • 8 minutes" },
          description: { simpleText: "Rainy evening essentials." },
          thumbnail: {
            croppedSquareThumbnailRenderer: {
              thumbnail: {
                thumbnails: [
                  { url: "//lh3.googleusercontent.com/pl_cover", width: 544, height: 544 },
                ],
              },
            },
          },
        },
      },
      contents: {
        singleColumnBrowseResultsRenderer: {
          tabs: [
            {
              tabRenderer: {
                content: {
                  sectionListRenderer: {
                    contents: [
                      {
                        musicPlaylistShelfRenderer: {
                          contents: [
                            makeTrackRow({
                              videoId: "pl_track_01",
                              title: "Rimjhim",
                              artist: "Shreya Ghoshal",
                              artistBrowseId: "UCshreya00001",
                              album: "Barish",
                              albumBrowseId: "MPREb_barish",
                              duration: "3:58",
                              thumbUrl: "https://lh3.googleusercontent.com/t1",
                            }),
                            makeTrackRow({
                              videoId: "pl_track_02",
                              title: "Baarishein",
                              artist: "Anuv Jain",
                              duration: "3:27",
                              thumbUrl: "https://lh3.googleusercontent.com/t2",
                            }),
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

    const parsed = parseCollectionBrowse("PLmonsoon123", playlistFixture);
    expect(parsed).not.toBeNull();
    expect(parsed?.kind).toBe("playlist");
    expect(parsed?.title).toBe("Monsoon Chai");
    expect(parsed?.year).toBe("2025");
    expect(parsed?.trackCountLabel).toBe("2 songs");
    expect(parsed?.thumbnailUrl).toBe("https://lh3.googleusercontent.com/pl_cover");
    expect(parsed?.tracks).toHaveLength(2);
    expect(parsed?.tracks[0].durationMs).toBe(238000);
    expect(parsed?.tracks[1].durationMs).toBe(207000);
  });

  it("handles malformed, empty, and unknown browse inputs safely", () => {
    expect(parseCollectionBrowse("MPREb_empty", null)).toBeNull();
    expect(parseCollectionBrowse("MPREb_empty", undefined)).toBeNull();
    expect(parseCollectionBrowse("MPREb_empty", {})).toBeNull();
    expect(parseCollectionBrowse("MPREb_empty", "not-json")).toBeNull();
    expect(parseCollectionBrowse("MPREb_empty", [])).toBeNull();
    expect(parseCollectionBrowse("unknown_id", { header: { musicDetailHeaderRenderer: { title: { simpleText: "X" } } } })).toBeNull();
    expect(
      parseCollectionBrowse("VLpl_weird", {
        contents: {
          musicPlaylistShelfRenderer: {
            contents: [null, 42, { musicResponsiveListItemRenderer: { flexColumns: "bad" } }],
          },
        },
      })
    ).toBeNull();
  });

  it("survives malformed JSON-shaped trees, cycles, and prototype-polluting keys", () => {
    const cyclic: Record<string, unknown> = { contents: {} };
    (cyclic.contents as Record<string, unknown>).contents = cyclic;
    expect(() => parseCollectionBrowse("MPREb_cycle", cyclic)).not.toThrow();
    expect(parseCollectionBrowse("MPREb_cycle", cyclic)).toBeNull();

    const polluted = JSON.parse(
      '{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}},"header":{"musicDetailHeaderRenderer":{"title":{"simpleText":"Safe"}}}}'
    ) as unknown;
    const parsed = parseCollectionBrowse("MPREb_polluted", polluted);
    expect(parsed?.title).toBe("Safe");
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();

    const weirdShapes: unknown[] = [
      true,
      123,
      "not-json",
      [],
      { header: "bad" },
      { contents: { singleColumnBrowseResultsRenderer: { tabs: "nope" } } },
      {
        header: { musicDetailHeaderRenderer: { title: { simpleText: 42 }, subtitle: [] } },
        contents: {
          musicPlaylistShelfRenderer: {
            contents: [
              null,
              "string",
              { musicResponsiveListItemRenderer: { playlistItemData: "bad", flexColumns: 7 } },
              { musicResponsiveListItemRenderer: { playlistItemData: { videoId: "bad id" } } },
            ],
          },
        },
      },
    ];
    for (const shape of weirdShapes) {
      expect(() => parseCollectionBrowse("PLweird01", shape)).not.toThrow();
      expect(parseCollectionBrowse("PLweird01", shape)).toBeNull();
    }

    const deeplyNested = {
      contents: { contents: { contents: { contents: { musicShelfRenderer: { contents: "bad" } } } } },
    };
    expect(parseCollectionBrowse("PLdeep001", deeplyNested)).toBeNull();
  });

  it("does not leak multi-artist credits into the album field", () => {
    const playlistFixture = {
      header: {
        musicDetailHeaderRenderer: {
          title: { simpleText: "Duets" },
          subtitle: { simpleText: "Playlist" },
        },
      },
      contents: {
        musicPlaylistShelfRenderer: {
          contents: [
            {
              musicResponsiveListItemRenderer: {
                playlistItemData: { videoId: "duet_vid_01" },
                flexColumns: [
                  {
                    musicResponsiveListItemFlexColumnRenderer: {
                      text: textRuns({ text: "Tum Hi Ho", videoId: "duet_vid_01" }),
                    },
                  },
                  {
                    musicResponsiveListItemFlexColumnRenderer: {
                      text: textRuns(
                        { text: "Arijit Singh", browseId: "UCarijit00001" },
                        " & ",
                        { text: "Shreya Ghoshal", browseId: "UCshreya00001" },
                        " • ",
                        "4:22"
                      ),
                    },
                  },
                ],
              },
            },
          ],
        },
      },
    };

    const parsed = parseCollectionBrowse("PLduets01", playlistFixture);
    expect(parsed?.tracks).toHaveLength(1);
    expect(parsed?.tracks[0].artist).toBe("Arijit Singh");
    expect(parsed?.tracks[0].album).toBeUndefined();
    expect(parsed?.tracks[0].durationText).toBe("4:22");
    expect(parsed?.tracks[0].durationMs).toBe(262000);
  });

  it("parses duration edge cases and skips invalid durations", () => {
    const fixture = {
      header: {
        musicDetailHeaderRenderer: {
          title: { simpleText: "Timing" },
        },
      },
      contents: {
        musicPlaylistShelfRenderer: {
          contents: [
            makeTrackRow({ videoId: "dur_vid_001", title: "Zero", duration: "0:00" }),
            makeTrackRow({ videoId: "dur_vid_002", title: "Long", duration: "1:02:03" }),
            makeTrackRow({ videoId: "dur_vid_003", title: "BadSec", duration: "3:60" }),
            makeTrackRow({ videoId: "dur_vid_004", title: "BadMin", duration: "1:60:00" }),
          ],
        },
      },
    };

    const parsed = parseCollectionBrowse("PLtiming01", fixture);
    expect(parsed?.tracks).toHaveLength(4);
    expect(parsed?.tracks[0].durationText).toBe("0:00");
    expect(parsed?.tracks[0].durationMs).toBe(0);
    expect(parsed?.tracks[1].durationText).toBe("1:02:03");
    expect(parsed?.tracks[1].durationMs).toBe(3723000);
    expect(parsed?.tracks[2].durationText).toBe("");
    expect(parsed?.tracks[2].durationMs).toBe(0);
    expect(parsed?.tracks[3].durationText).toBe("");
    expect(parsed?.tracks[3].durationMs).toBe(0);
  });

  it("rejects out-of-range minutes in M:SS durations as well", () => {
    const fixture = {
      header: { musicDetailHeaderRenderer: { title: { simpleText: "Minutes" } } },
      contents: {
        musicPlaylistShelfRenderer: {
          contents: [
            makeTrackRow({ videoId: "min_vid_001", title: "BadMin", duration: "99:59" }),
            makeTrackRow({ videoId: "min_vid_002", title: "Boundary", duration: "59:59" }),
          ],
        },
      },
    };
    const parsed = parseCollectionBrowse("PLminutes01", fixture);
    expect(parsed?.tracks).toHaveLength(2);
    expect(parsed?.tracks[0].durationText).toBe("");
    expect(parsed?.tracks[0].durationMs).toBe(0);
    expect(parsed?.tracks[1].durationText).toBe("59:59");
    expect(parsed?.tracks[1].durationMs).toBe(3_599_000);
  });
});

describe("fetchCollectionDetail", () => {
  it("normalizes LM and RDCLAK playlist IDs with VL prefix and passes an abort signal", async () => {
    const originalFetch = globalThis.fetch;
    const capturedIds: string[] = [];
    const sawSignal: boolean[] = [];

    globalThis.fetch = mock(async (_input: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      capturedIds.push(String(body.browseId ?? ""));
      sawSignal.push(init?.signal !== undefined);
      return new Response(
        JSON.stringify({
          header: {
            musicDetailHeaderRenderer: {
              title: { simpleText: "Curated" },
            },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch;

    try {
      const lm = await fetchCollectionDetail("LM");
      const rd = await fetchCollectionDetail("RDCLAK5uy_curated");
      expect(lm?.browseId).toBe("LM");
      expect(rd?.browseId).toBe("RDCLAK5uy_curated");
      expect(capturedIds).toEqual(["VLLM", "VLRDCLAK5uy_curated"]);
      expect(sawSignal).toEqual([true, true]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
  it("POSTs WEB_REMIX context to /youtubei/v1/browse and normalizes bare playlist IDs", async () => {
    const originalFetch = globalThis.fetch;
    let capturedUrl = "";
    let capturedBody: Record<string, unknown> | undefined;

    globalThis.fetch = mock(async (input: string | URL | Request, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          header: {
            musicDetailHeaderRenderer: {
              title: { simpleText: "Liked Music" },
              subtitle: { simpleText: "Playlist" },
            },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch;

    try {
      const detail = await fetchCollectionDetail("PLmyplaylist");
      expect(capturedUrl).toBe("https://music.youtube.com/youtubei/v1/browse");
      expect(capturedBody?.browseId).toBe("VLPLmyplaylist");
      expect((capturedBody?.context as Record<string, unknown>)?.client).toMatchObject({
        clientName: "WEB_REMIX",
      });
      expect(detail?.browseId).toBe("PLmyplaylist");
      expect(detail?.kind).toBe("playlist");
      expect(detail?.title).toBe("Liked Music");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("returns null on HTTP errors, network failures, or invalid browseId", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mock(async () => new Response("nope", { status: 500 })) as typeof fetch;
    try {
      expect(await fetchCollectionDetail("invalid_id")).toBeNull();
      expect(await fetchCollectionDetail("MPREb_fail")).toBeNull();
    } finally {
      globalThis.fetch = originalFetch;
    }

    globalThis.fetch = mock(async () => {
      throw new Error("offline");
    }) as typeof fetch;
    try {
      expect(await fetchCollectionDetail("UCfail")).toBeNull();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("routes the browse request through an explicit InnerTube transport without calling globalThis.fetch", async () => {
    const originalFetch = globalThis.fetch;
    let fetchCalled = false;
    const transportCalls: Array<{
      endpoint: string;
      body: Record<string, unknown>;
      hasSignal: boolean;
    }> = [];

    globalThis.fetch = mock(async () => {
      fetchCalled = true;
      return new Response("should not be called", { status: 500 });
    }) as typeof fetch;

    const transport = mock(
      async (
        endpoint: string,
        body: Record<string, unknown>,
        signal?: AbortSignal
      ): Promise<Record<string, unknown>> => {
        transportCalls.push({ endpoint, body, hasSignal: signal !== undefined });
        return {
          header: {
            musicDetailHeaderRenderer: {
              title: { simpleText: "Transport Album" },
              subtitle: { simpleText: "Album • 2024" },
            },
          },
        };
      }
    );

    try {
      const detail = await fetchCollectionDetail("MPREb_transport01", undefined, {
        innerTubeTransport: transport,
      });
      expect(fetchCalled).toBe(false);
      expect(detail?.kind).toBe("album");
      expect(detail?.browseId).toBe("MPREb_transport01");
      expect(detail?.title).toBe("Transport Album");
      expect(transportCalls).toHaveLength(1);
      expect(transportCalls[0].endpoint).toBe("browse");
      expect(transportCalls[0].body.browseId).toBe("MPREb_transport01");
      expect((transportCalls[0].body.context as Record<string, unknown>)?.client).toMatchObject({
        clientName: "WEB_REMIX",
      });
      expect(transportCalls[0].hasSignal).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("falls back to anonymous fetch when the transport fails with 401/expired auth", async () => {
    const originalFetch = globalThis.fetch;
    let fetchCalled = false;
    let capturedBody: Record<string, unknown> | undefined;

    globalThis.fetch = mock(async (_input: string | URL | Request, init?: RequestInit) => {
      fetchCalled = true;
      capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          header: {
            musicDetailHeaderRenderer: {
              title: { simpleText: "Anonymous Album" },
            },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch;

    const transport = mock(async (): Promise<Record<string, unknown>> => {
      throw new Error("401 Unauthorized: token expired");
    });

    try {
      const detail = await fetchCollectionDetail("MPREb_fallback01", undefined, {
        innerTubeTransport: transport,
      });
      expect(fetchCalled).toBe(true);
      expect(capturedBody?.browseId).toBe("MPREb_fallback01");
      expect(detail?.kind).toBe("album");
      expect(detail?.title).toBe("Anonymous Album");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("returns null on malformed JSON bodies and garbage InnerTube transport payloads", async () => {
    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = mock(
        async () =>
          new Response('{"header": ', {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
      ) as typeof fetch;
      expect(await fetchCollectionDetail("MPREb_badjson")).toBeNull();

      globalThis.fetch = mock(async () => new Response("<html>not json</html>", { status: 200 })) as typeof fetch;
      expect(await fetchCollectionDetail("UCbadjson")).toBeNull();

      globalThis.fetch = mock(
        async () => new Response('{"contents": null, "header": "bad"}', { status: 200 })
      ) as typeof fetch;
      expect(await fetchCollectionDetail("PLbadjson")).toBeNull();
    } finally {
      globalThis.fetch = originalFetch;
    }

    const garbageTransport = mock(async () => "{not-an-object" as unknown as Record<string, unknown>);
    expect(
      await fetchCollectionDetail("MPREb_transportbad", undefined, { innerTubeTransport: garbageTransport })
    ).toBeNull();

    const nullTransport = mock(async () => null as unknown as Record<string, unknown>);
    expect(
      await fetchCollectionDetail("MPREb_transportnull", undefined, { innerTubeTransport: nullTransport })
    ).toBeNull();

    const syntaxTransport = mock(async (): Promise<Record<string, unknown>> => {
      throw new SyntaxError("Unexpected token < in JSON at position 0");
    });
    expect(
      await fetchCollectionDetail("MPREb_transportsyntax", undefined, { innerTubeTransport: syntaxTransport })
    ).toBeNull();
  });

  it("returns null without falling back to anonymous fetch on non-auth transport errors", async () => {
    const originalFetch = globalThis.fetch;
    let fetchCalled = false;

    globalThis.fetch = mock(async () => {
      fetchCalled = true;
      return new Response("{}", { status: 200 });
    }) as typeof fetch;

    const transport = mock(async (): Promise<Record<string, unknown>> => {
      throw new Error("network unreachable");
    });

    try {
      const detail = await fetchCollectionDetail("MPREb_broken01", undefined, {
        innerTubeTransport: transport,
      });
      expect(detail).toBeNull();
      expect(fetchCalled).toBe(false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});


describe("fetchCollectionDetail SWR cache", () => {
  function albumResponse(title: string): Response {
    return new Response(
      JSON.stringify({
        header: {
          musicDetailHeaderRenderer: {
            title: { simpleText: title },
            subtitle: { simpleText: "Album • 2024" },
          },
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  }

  it("caches successful details and dedupes concurrent in-flight requests", async () => {
    const originalFetch = globalThis.fetch;
    clearBrowseCache();
    let fetchCalls = 0;
    let release!: (response: Response) => void;
    const gate = new Promise<Response>((resolve) => {
      release = resolve;
    });
    globalThis.fetch = mock(async () => {
      fetchCalls += 1;
      return gate;
    }) as typeof fetch;
    try {
      const p1 = fetchCollectionDetail("MPREb_swr01");
      const p2 = fetchCollectionDetail("MPREb_swr01");
      expect(fetchCalls).toBe(1);
      release(albumResponse("Cached Album"));
      const [d1, d2] = await Promise.all([p1, p2]);
      expect(d1?.title).toBe("Cached Album");
      expect(d1?.browseId).toBe("MPREb_swr01");
      expect(d2?.title).toBe("Cached Album");
      expect(fetchCalls).toBe(1);

      // Fresh cache hit within the 10 minute collection TTL.
      const d3 = await fetchCollectionDetail("MPREb_swr01");
      expect(d3?.title).toBe("Cached Album");
      expect(fetchCalls).toBe(1);
    } finally {
      globalThis.fetch = originalFetch;
      clearBrowseCache();
    }
  });

  it("expires at 10 minutes, serves stale on offline refresh, and isolates account keys", async () => {
    const originalFetch = globalThis.fetch;
    let now = 0;
    const cache = new SwrCache({ maxEntries: 8, now: () => now });
    let fetchCalls = 0;
    let mode: "a" | "b" | "offline" = "a";
    globalThis.fetch = mock(async () => {
      fetchCalls += 1;
      if (mode === "offline") throw new Error("offline");
      return albumResponse(mode === "a" ? "Album A" : "Album B");
    }) as typeof fetch;
    try {
      expect(BROWSE_CACHE_TTL_MS).toBe(10 * 60 * 1000);
      const id = "MPREb_swr02";
      const accountA = "SAPISID=COOKIE_SECRET_ONE";
      const accountB = "SAPISID=COOKIE_SECRET_TWO";

      const a1 = await fetchCollectionDetail(id, undefined, { cache, accountKey: accountA });
      expect(a1?.title).toBe("Album A");
      expect(fetchCalls).toBe(1);
      const a2 = await fetchCollectionDetail(id, undefined, { cache, accountKey: accountA });
      expect(a2?.title).toBe("Album A");
      expect(fetchCalls).toBe(1);

      // Different account scope must not reuse account A's entry.
      mode = "b";
      const b1 = await fetchCollectionDetail(id, undefined, { cache, accountKey: accountB });
      expect(b1?.title).toBe("Album B");
      expect(fetchCalls).toBe(2);

      now = BROWSE_CACHE_TTL_MS - 1;
      mode = "offline";
      expect((await fetchCollectionDetail(id, undefined, { cache, accountKey: accountA }))?.title).toBe(
        "Album A"
      );
      expect(fetchCalls).toBe(2);

      // At the exact TTL boundary a failed refresh falls back to each account's stale copy.
      now = BROWSE_CACHE_TTL_MS;
      expect((await fetchCollectionDetail(id, undefined, { cache, accountKey: accountA }))?.title).toBe(
        "Album A"
      );
      expect(fetchCalls).toBe(3);
      expect((await fetchCollectionDetail(id, undefined, { cache, accountKey: accountB }))?.title).toBe(
        "Album B"
      );
      expect(fetchCalls).toBe(4);

      const keys = cache.keys();
      expect(keys).toHaveLength(2);
      for (const key of keys) {
        expect(key).toMatch(/^swr:collection:[0-9a-f]{16}$/);
        expect(key.includes("SAPISID")).toBe(false);
        expect(key.includes("COOKIE_SECRET")).toBe(false);
        expect(key.includes("MPREb_swr02")).toBe(false);
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("does not serve stale or cache a result when the caller aborts", async () => {
    const originalFetch = globalThis.fetch;
    let now = 0;
    const cache = new SwrCache({ now: () => now });
    let fetchCalls = 0;
    globalThis.fetch = mock(async () => {
      fetchCalls += 1;
      return albumResponse(`Abort Album ${fetchCalls}`);
    }) as typeof fetch;
    try {
      const id = "MPREb_swr03";
      expect((await fetchCollectionDetail(id, undefined, { cache }))?.title).toBe("Abort Album 1");
      expect(fetchCalls).toBe(1);

      now = BROWSE_CACHE_TTL_MS;
      const controller = new AbortController();
      controller.abort();
      expect(await fetchCollectionDetail(id, controller.signal, { cache })).toBeNull();
      expect(fetchCalls).toBe(1);

      const refreshed = await fetchCollectionDetail(id, undefined, { cache });
      expect(refreshed?.title).toBe("Abort Album 2");
      expect(fetchCalls).toBe(2);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("keeps a shared in-flight load alive for other callers when one caller aborts", async () => {
    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;
    let release!: (response: Response) => void;
    const gate = new Promise<Response>((resolve) => {
      release = resolve;
    });
    globalThis.fetch = mock(async () => {
      fetchCalls += 1;
      return gate;
    }) as typeof fetch;
    try {
      const id = "MPREb_swr_race01";
      const firstAbort = new AbortController();
      const secondAbort = new AbortController();
      const first = fetchCollectionDetail(id, firstAbort.signal, { bypassCache: true });
      const second = fetchCollectionDetail(id, secondAbort.signal, { bypassCache: true });
      await Promise.resolve();
      expect(fetchCalls).toBe(1);
      firstAbort.abort();
      release(albumResponse("Shared Album"));
      const [firstResult, secondResult] = await Promise.all([first, second]);
      expect(firstResult).toBeNull();
      expect(secondResult?.title).toBe("Shared Album");
      expect(fetchCalls).toBe(1);
    } finally {
      globalThis.fetch = originalFetch;
      clearBrowseCache();
    }
  });
});

function seededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function mutateJsonLike(value: unknown, rng: () => number, depth = 0): unknown {
  const replacements: unknown[] = [null, undefined, "", 0, -1, "bad", [], {}];
  if (depth > 0 && rng() < 0.18) {
    return replacements[Math.floor(rng() * replacements.length)];
  }
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    const ratio = 0.25 + rng() * 0.9;
    const keep = Math.min(value.length, Math.max(0, Math.ceil(value.length * ratio)));
    for (let i = 0; i < keep; i += 1) {
      out.push(mutateJsonLike(value[i], rng, depth + 1));
    }
    if (rng() < 0.25) out.push(null);
    return out;
  }
  if (value !== null && typeof value === "object") {
    const rec = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(rec)) {
      if (rng() < 0.18) continue;
      out[key] = mutateJsonLike(rec[key], rng, depth + 1);
    }
    return out;
  }
  return value;
}

function fuzzSeedPayload() {
  return {
    header: {
      musicResponsiveHeaderRenderer: {
        title: textRuns({ text: "Fuzz Mix" }),
        straplineTextOne: textRuns({ text: "Seed Artist", browseId: "UCfuzzartist01" }),
        subtitle: textRuns("Playlist • 2024"),
        secondSubtitle: textRuns("3 songs"),
        description: {
          musicDescriptionShelfRenderer: {
            description: textRuns("Partial description"),
          },
        },
        thumbnail: thumb("https://lh3.googleusercontent.com/fuzz", 544, 544),
      },
    },
    contents: {
      singleColumnBrowseResultsRenderer: {
        tabs: [
          {
            tabRenderer: {
              content: {
                sectionListRenderer: {
                  contents: [
                    {
                      musicShelfRenderer: {
                        contents: [
                          makeTrackRow({
                            videoId: "fuzz_vid_01",
                            title: "Track One",
                            artist: "Seed Artist",
                            artistBrowseId: "UCfuzzartist01",
                            album: "Seed Album",
                            albumBrowseId: "MPREb_seedalbum",
                            duration: "3:21",
                            thumbUrl: "https://lh3.googleusercontent.com/t1",
                          }),
                          null,
                          { musicResponsiveListItemRenderer: {} },
                        ],
                      },
                    },
                    {
                      musicCarouselShelfRenderer: {
                        contents: [
                          makeRelatedCard({
                            browseId: "MPREb_related",
                            title: "Related Album",
                            subtitle: "Album • 2023",
                            thumbUrl: "https://lh3.googleusercontent.com/r1",
                          }),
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
    responseContext: { visitorData: "redacted" },
  };
}

function assertSafeDetail(parsed: CollectionDetail | null): void {
  if (parsed === null) return;
  expect(typeof parsed.browseId).toBe("string");
  expect(typeof parsed.title).toBe("string");
  expect(Array.isArray(parsed.tracks)).toBe(true);
  expect(Array.isArray(parsed.related)).toBe(true);
  for (const track of parsed.tracks) {
    expect(typeof track.videoId).toBe("string");
    expect(track.videoId.length).toBeGreaterThan(0);
    expect(typeof track.title).toBe("string");
    expect(typeof track.artist).toBe("string");
    expect(typeof track.durationText).toBe("string");
    expect(Number.isFinite(track.durationMs)).toBe(true);
    expect(track.durationMs).toBeGreaterThanOrEqual(0);
    expect(typeof track.index).toBe("number");
  }
  if (parsed.totalDurationSec !== undefined) {
    expect(Number.isFinite(parsed.totalDurationSec)).toBe(true);
  }
}

describe("partial and nested-null InnerTube fuzz", () => {
  it("survives truncated, partial, and nested-null browse trees without throwing", () => {
    const nestedNullPayloads: unknown[] = [
      {
        header: {
          musicDetailHeaderRenderer: {
            title: null,
            subtitle: null,
            secondSubtitle: null,
            description: null,
            thumbnail: { thumbnails: [null, { url: null }] },
          },
        },
        contents: { musicShelfRenderer: { contents: null } },
      },
      {
        header: null,
        contents: {
          musicPlaylistShelfRenderer: { contents: null },
          musicCarouselShelfRenderer: { contents: [null] },
        },
      },
      {
        header: {
          musicDetailHeaderRenderer: {
            title: { simpleText: "Partial Album" },
            subtitle: { runs: [null, { text: null }] },
            secondSubtitle: { runs: "not-an-array" },
            thumbnail: {
              thumbnails: [
                null,
                { url: null },
                { url: "javascript:alert(1)" },
                { url: "https://lh3.googleusercontent.com/x", width: null, height: null },
              ],
            },
          },
        },
        contents: {
          musicShelfRenderer: {
            contents: [null, { musicResponsiveListItemRenderer: { playlistItemData: null, flexColumns: null } }],
          },
          musicCarouselShelfRenderer: {
            contents: [
              null,
              {
                musicTwoRowItemRenderer: {
                  title: null,
                  navigationEndpoint: null,
                  thumbnailRenderer: { musicThumbnailRenderer: { thumbnail: { thumbnails: null } } },
                },
              },
            ],
          },
        },
      },
      {
        header: {
          musicDetailHeaderRenderer: {
            title: { simpleText: "Partial Track" },
          },
        },
        contents: {
          musicPlaylistShelfRenderer: {
            contents: [
              {
                musicResponsiveListItemRenderer: {
                  playlistItemData: { videoId: "partialvid1" },
                  flexColumns: [
                    {
                      musicResponsiveListItemFlexColumnRenderer: {
                        text: { runs: [null, { text: "Nested Track" }, { text: null }] },
                      },
                    },
                    {
                      musicResponsiveListItemFlexColumnRenderer: {
                        text: {
                          runs: [
                            null,
                            {
                              text: "Nested Artist",
                              navigationEndpoint: { browseEndpoint: { browseId: null } },
                            },
                            { text: " • " },
                            { text: "4:02" },
                          ],
                        },
                      },
                    },
                    null,
                  ],
                  fixedColumns: [null, { musicResponsiveListItemFixedColumnRenderer: { text: null } }],
                  thumbnail: { musicThumbnailRenderer: { thumbnail: { thumbnails: [null, { url: null }] } } },
                  overlay: {
                    musicItemThumbnailOverlayRenderer: {
                      content: {
                        musicPlayButtonRenderer: {
                          playNavigationEndpoint: { watchEndpoint: { videoId: null } },
                        },
                      },
                    },
                  },
                },
              },
            ],
          },
        },
      },
      {},
      { header: "truncated", contents: "{" },
      { contents: { musicShelfRenderer: { contents: "not-an-array" } } },
      [null, { header: null }, [{ contents: null }]],
    ];

    for (const payload of nestedNullPayloads) {
      const parsed = parseCollectionBrowse("MPREb_nested01", payload);
      assertSafeDetail(parsed);
    }

    const partialAlbum = parseCollectionBrowse("MPREb_nested01", nestedNullPayloads[2]);
    expect(partialAlbum?.title).toBe("Partial Album");
    expect(partialAlbum?.tracks).toEqual([]);
    expect(partialAlbum?.related).toEqual([]);
    expect(partialAlbum?.thumbnailUrl).toBe("https://lh3.googleusercontent.com/x");

    const partialTrack = parseCollectionBrowse("PLnestedtracks01", nestedNullPayloads[3]);
    expect(partialTrack?.tracks).toHaveLength(1);
    expect(partialTrack?.tracks[0].videoId).toBe("partialvid1");
    expect(partialTrack?.tracks[0].title).toBe("Nested Track");
    expect(partialTrack?.tracks[0].artist).toBe("Nested Artist");
    expect(partialTrack?.tracks[0].durationMs).toBe(242000);

    // Deeply nested arrays hit the traversal depth guard without recursing forever.
    let deep: unknown = {
      header: { musicDetailHeaderRenderer: { title: { simpleText: "Deep" } } },
      contents: { musicShelfRenderer: null },
    };
    for (let i = 0; i < 40; i += 1) deep = [deep];
    expect(() => parseCollectionBrowse("PLdeepfuzz", deep)).not.toThrow();
    expect(parseCollectionBrowse("PLdeepfuzz", deep)).toBeNull();
  });

  it("fuzzes 80 seeded partial/nested-null mutations with zero uncaught throws", () => {
    const rng = seededRng(0x5eed11);
    const ids = ["MPREb_fuzz01", "UCfuzzartist01", "PLfuzzplaylist01"];
    for (let i = 0; i < 80; i += 1) {
      const id = ids[i % ids.length];
      const payload = mutateJsonLike(fuzzSeedPayload(), rng);
      const parsed = parseCollectionBrowse(id, payload);
      assertSafeDetail(parsed);
    }
  });

  it("returns null or safe details for truncated JSON and nested-null transport payloads", async () => {
    const originalFetch = globalThis.fetch;
    let body = "";
    globalThis.fetch = mock(
      async () => new Response(body, { status: 200, headers: { "Content-Type": "application/json" } })
    ) as typeof fetch;
    try {
      const full = JSON.stringify(fuzzSeedPayload());
      const step = Math.max(1, Math.floor(full.length / 70));
      const cutPoints = new Set<number>();
      for (let i = 0; i < full.length; i += step) cutPoints.add(i);
      for (const offset of [1, 2, 3, full.length - 1, full.length - 2, full.length - 10]) {
        if (offset > 0 && offset < full.length) cutPoints.add(offset);
      }
      let index = 0;
      for (const cut of [...cutPoints].sort((a, b) => a - b)) {
        body = full.slice(0, cut);
        const id = `MPREb_trunc${String(index++).padStart(2, "0")}`;
        const parsed = await fetchCollectionDetail(id);
        expect(parsed).toBeNull();
      }
    } finally {
      globalThis.fetch = originalFetch;
    }

    const transportPayloads: unknown[] = [
      null,
      undefined,
      42,
      "truncated {",
      "{\"header\":",
      [],
      [null, {}, []],
      { header: null, contents: null },
      { header: { musicDetailHeaderRenderer: { title: null, thumbnail: null } }, contents: {} },
      {
        header: { musicDetailHeaderRenderer: { title: { simpleText: "Transport Partial" } } },
        contents: {
          musicShelfRenderer: {
            contents: [
              null,
              {
                musicResponsiveListItemRenderer: {
                  playlistItemData: { videoId: "partialvid1" },
                  flexColumns: [
                    {
                      musicResponsiveListItemFlexColumnRenderer: {
                        text: { runs: [{ text: "Track With Nulls" }] },
                      },
                    },
                  ],
                  fixedColumns: null,
                  thumbnail: null,
                },
              },
            ],
          },
        },
      },
    ];
    let transportIndex = 0;
    for (const payload of transportPayloads) {
      const transport = mock(async () => payload as unknown as Record<string, unknown>);
      const parsed = await fetchCollectionDetail(
        `MPREb_tp${String(transportIndex++).padStart(2, "0")}`,
        undefined,
        { innerTubeTransport: transport }
      );
      assertSafeDetail(parsed);
    }
  });
});

describe("trending browse GL region switching & fallback", () => {
  function makeTrendingPayload(videoId: string, title: string, extra: Record<string, unknown> = {}) {
    return {
      contents: {
        singleColumnBrowseResultsRenderer: {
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
                                videoId,
                                title: { simpleText: title },
                                thumbnail: {
                                  thumbnails: [
                                    { url: `https://i.ytimg.com/vi/${videoId}/hq.jpg`, width: 480, height: 360 },
                                  ],
                                },
                                ...extra,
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
  }

  it("builds trending payloads with GL/HL per region and omits GL for GLOBAL", () => {
    for (const code of ["IN", "US", "GB", "JP", "KR", "DE", "FR", "BR"]) {
      const payload = buildTrendingBrowsePayload({ region: code, category: "music" });
      expect(payload.browseId).toBe(TRENDING_BROWSE_ID);
      expect(payload.params).toBeDefined();
      const client = (payload.context as Record<string, unknown>).client as Record<string, unknown>;
      expect(client.gl).toBe(code);
      expect(typeof client.hl).toBe("string");
    }

    const globalPayload = buildTrendingBrowsePayload({ region: "GLOBAL", category: "gaming" });
    const globalClient = (globalPayload.context as Record<string, unknown>).client as Record<string, unknown>;
    expect(globalClient.gl).toBeUndefined();
    expect(globalClient.hl).toBe("en");
    expect(globalPayload.params).toBeDefined();
  });

  it("switches regions and falls back safely to GLOBAL when regional response is empty or errors", async () => {
    const cache = new SwrCache({ maxEntries: 16 });
    const seenRegions: Array<string | undefined> = [];

    const transport = mock(async (_endpoint: string, body: Record<string, unknown>) => {
      const client = (body.context as Record<string, unknown>).client as Record<string, unknown>;
      const gl = typeof client.gl === "string" ? client.gl : undefined;
      seenRegions.push(gl);
      if (gl === "JP") {
        return { contents: {} };
      }
      if (gl === "FR") {
        throw new Error("500 upstream error");
      }
      return makeTrendingPayload("globalvid01", "Global Hit", {
        badges: [{ metadataBadgeRenderer: { style: "BADGE_STYLE_TYPE_LIVE_NOW", label: "LIVE" } }],
        viewCountText: { simpleText: "2.1K watching now" },
      });
    });

    const jp = await fetchTrendingBrowse({
      region: "JP",
      category: "Music",
      cache,
      innerTubeTransport: transport,
      bypassCache: true,
    });
    expect(jp.region).toBe("JP");
    expect(jp.resolvedRegion).toBe("GLOBAL");
    expect(jp.fallbackUsed).toBe(true);
    expect(jp.items).toHaveLength(1);
    expect(jp.items[0].live.isLive).toBe(true);
    expect(jp.items[0].live.viewerCountLabel).toBe("2.1K watching now");

    const fr = await fetchTrendingBrowse({
      region: "FR",
      category: "Live",
      cache,
      innerTubeTransport: transport,
      bypassCache: true,
    });
    expect(fr.region).toBe("FR");
    expect(fr.category).toBe("live");
    expect(fr.resolvedRegion).toBe("GLOBAL");
    expect(fr.fallbackUsed).toBe(true);
    expect(fr.items).toHaveLength(1);
    expect(seenRegions).toEqual(["JP", undefined, "FR", undefined]);
  });

  it("filters Shorts when excludeShorts is set and returns empty safely when both fail", async () => {
    const cache = new SwrCache({ maxEntries: 16 });
    const mixedTransport = mock(async () => ({
      itemSectionRenderer: {
        contents: [
          makeTrendingPayload("keepvid0001", "Long Session").contents.singleColumnBrowseResultsRenderer
            .tabs[0].tabRenderer.content.sectionListRenderer.contents[0].itemSectionRenderer.contents[0],
          {
            reelItemRenderer: {
              videoId: "shortvid001",
              headline: { simpleText: "Vertical Short" },
              thumbnail: { thumbnails: [{ url: "https://i.ytimg.com/vi/shortvid001/hq.jpg" }] },
            },
          },
        ],
      },
    }));

    const filtered = await fetchTrendingBrowse({
      region: "US",
      category: "movies",
      excludeShorts: true,
      cache,
      innerTubeTransport: mixedTransport,
    });
    expect(filtered.items.map((i) => i.videoId)).toEqual(["keepvid0001"]);
    expect(filtered.fallbackUsed).toBe(false);

    const failTransport = mock(async () => {
      throw new Error("network down");
    });
    const failed = await fetchTrendingBrowse({
      region: "DE",
      category: "podcasts",
      cache,
      innerTubeTransport: failTransport,
      bypassCache: true,
    });
    expect(failed.region).toBe("DE");
    expect(failed.resolvedRegion).toBe("GLOBAL");
    expect(failed.fallbackUsed).toBe(true);
    expect(failed.items).toEqual([]);
    expect(failed.error).toBeDefined();

    const noFallback = await fetchTrendingBrowse({
      region: "BR",
      category: "news",
      fallbackOnEmpty: false,
      cache,
      innerTubeTransport: failTransport,
      bypassCache: true,
    });
    expect(noFallback.region).toBe("BR");
    expect(noFallback.resolvedRegion).toBe("BR");
    expect(noFallback.fallbackUsed).toBe(false);
    expect(noFallback.items).toEqual([]);
  });

  it("handles aborted signal and forwards optional region on fetchCollectionDetail", async () => {
    const controller = new AbortController();
    controller.abort();
    const aborted = await fetchTrendingBrowse({ region: "GB", category: "music" }, controller.signal);
    expect(aborted.items).toEqual([]);
    expect(aborted.region).toBe("GB");

    let capturedGl: unknown;
    const transport = mock(async (_endpoint: string, body: Record<string, unknown>) => {
      capturedGl = ((body.context as Record<string, unknown>).client as Record<string, unknown>).gl;
      return {
        header: { musicDetailHeaderRenderer: { title: { simpleText: "Regional Album" } } },
      };
    });
    const detail = await fetchCollectionDetail("MPREb_region01", undefined, {
      region: "KR",
      innerTubeTransport: transport,
      bypassCache: true,
    });
    expect(detail?.title).toBe("Regional Album");
    expect(capturedGl).toBe("KR");
  });
});

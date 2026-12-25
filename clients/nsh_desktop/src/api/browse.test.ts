import { describe, expect, it, mock } from "bun:test";
import {
  fetchCollectionDetail,
  inferCollectionKind,
  parseCollectionBrowse,
} from "./browse";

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
});

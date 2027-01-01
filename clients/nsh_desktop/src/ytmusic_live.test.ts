import { afterEach, describe, expect, test } from "bun:test";
import {
  ONE_MIB_BYTES,
  PERSONALIZED_FEED_BROWSE_IDS,
  authGatedMessage,
  clearPersonalizedCaches,
  fetchExploreYouTubeMusic,
  fetchLibraryPlaylistsRaw,
  fetchLikedSongsRaw,
  fetchPersonalizedHome,
  fetchSearchSuggestions,
  fetchStreamInfo,
  fetchSubscriptionsFeed,
  fetchSyncedLyrics,
  fetchUpNextQueue,
  fetchWatchHistory,
  fetchWatchLater,
  getActiveOnBehalfOfUser,
  getInnerTubeTransport,
  getPersonalizedFeedCache,
  getPersonalizedFeedStatus,
  isOneMibGateError,
  mergeExploreSectionsWithLocal,
  mergePlaylistsWithLocal,
  mergeTracksWithLocal,
  parseLrcToLines,
  redactSensitive,
  searchYouTubeMusic,
  setActiveOnBehalfOfUser,
  setInnerTubeTransport,
  setRemoteLikeStatus,
  syncPersonalizedFeeds,
} from "./ytmusic_live";
import type { InnerTubeTransport } from "./ytmusic_live";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  setInnerTubeTransport(null);
  setActiveOnBehalfOfUser(null);
  clearPersonalizedCaches();
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("1 MiB anonymous playback gate helpers", () => {
  test("ONE_MIB_BYTES equals 1,048,576", () => {
    expect(ONE_MIB_BYTES).toBe(1_048_576);
  });

  test("isOneMibGateError returns true only for 403/Forbidden past ~20s", () => {
    expect(isOneMibGateError("HTTP 403 Forbidden", 20_000)).toBe(true);
    expect(isOneMibGateError("upstream returned 403", 62_000)).toBe(true);
    expect(isOneMibGateError("Forbidden", 25_000)).toBe(true);

    expect(isOneMibGateError("HTTP 403 Forbidden", 0)).toBe(false);
    expect(isOneMibGateError("HTTP 403 Forbidden", 19_999)).toBe(false);
    expect(isOneMibGateError("HTTP 403 Forbidden", Number.NaN)).toBe(false);
    expect(isOneMibGateError("HTTP 404 Not Found", 60_000)).toBe(false);
    expect(isOneMibGateError("Error 4030", 60_000)).toBe(false);
    expect(isOneMibGateError("", 60_000)).toBe(false);
  });

  test("authGatedMessage returns calm sign-in copy without env vars", () => {
    expect(authGatedMessage()).toBe("YouTube stopped anonymous playback. Sign in to continue.");
  });
});

describe("redactSensitive", () => {
  test("strips query strings from URLs and sensitive key=value tokens", () => {
    const input =
      "Failed https://rr1.googlevideo.com/videoplayback?sig=SECRET123&pot=POT_ABC with po_token=XYZ999";
    const out = redactSensitive(input);
    expect(out).not.toContain("SECRET123");
    expect(out).not.toContain("POT_ABC");
    expect(out).not.toContain("XYZ999");
    expect(out).toContain("https://rr1.googlevideo.com/videoplayback?[redacted]");
    expect(out).toContain("po_token=[redacted]");
  });
});

describe("searchYouTubeMusic", () => {
  test("returns empty array for blank query without calling fetch", async () => {
    let called = false;
    globalThis.fetch = (async () => {
      called = true;
      return jsonResponse({});
    }) as typeof fetch;

    expect(await searchYouTubeMusic("   ")).toEqual([]);
    expect(called).toBe(false);
  });

  test("parses song and card results, prefers largest square thumbnail, and deduplicates", async () => {
    globalThis.fetch = (async (input, init) => {
      expect(String(input)).toBe("https://music.youtube.com/youtubei/v1/search");
      const payload = JSON.parse(String(init?.body ?? "{}")) as {
        context?: { client?: { clientName?: string; gl?: string } };
        query?: string;
      };
      expect(payload.context?.client?.clientName).toBe("WEB_REMIX");
      expect(payload.context?.client?.gl).toBe("IN");
      expect(payload.query).toBe("Kesariya");

      return jsonResponse({
        contents: {
          tabbedSearchResultsRenderer: {
            tabs: [
              {
                tabRenderer: {
                  content: {
                    sectionListRenderer: {
                      contents: [
                        {
                          musicCardShelfRenderer: {
                            title: {
                              runs: [
                                {
                                  text: "Kesariya",
                                  navigationEndpoint: { watchEndpoint: { videoId: "BddP6PYo2gs" } },
                                },
                              ],
                            },
                            subtitle: { runs: [{ text: "Song • Pritam, Arijit Singh • 4:28" }] },
                            thumbnail: {
                              musicThumbnailRenderer: {
                                thumbnail: {
                                  thumbnails: [
                                    { url: "https://img/wide.jpg", width: 1280, height: 720 },
                                    { url: "https://img/sq60.jpg", width: 60, height: 60 },
                                    { url: "https://img/sq544.jpg", width: 544, height: 544 },
                                  ],
                                },
                              },
                            },
                          },
                        },
                        {
                          musicShelfRenderer: {
                            contents: [
                              {
                                musicResponsiveListItemRenderer: {
                                  playlistItemData: { videoId: "BddP6PYo2gs" },
                                  flexColumns: [
                                    {
                                      musicResponsiveListItemFlexColumnRenderer: {
                                        text: { runs: [{ text: "Kesariya Duplicate" }] },
                                      },
                                    },
                                  ],
                                },
                              },
                              {
                                musicResponsiveListItemRenderer: {
                                  playlistItemData: { videoId: "NJAv_7lHUIU" },
                                  flexColumns: [
                                    {
                                      musicResponsiveListItemFlexColumnRenderer: {
                                        text: { runs: [{ text: "Kesariya (Dance Mix)" }] },
                                      },
                                    },
                                    {
                                      musicResponsiveListItemFlexColumnRenderer: {
                                        text: {
                                          runs: [
                                            { text: "Song • Arijit Singh • Brahmastra • 3:12" },
                                          ],
                                        },
                                      },
                                    },
                                  ],
                                  thumbnail: {
                                    musicThumbnailRenderer: {
                                      thumbnail: {
                                        thumbnails: [
                                          { url: "//lh3/sq226.jpg", width: 226, height: 226 },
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
      });
    }) as typeof fetch;

    const results = await searchYouTubeMusic("Kesariya");
    expect(results).toHaveLength(2);
    expect(results[0]).toEqual({
      videoId: "BddP6PYo2gs",
      title: "Kesariya",
      artist: "Pritam, Arijit Singh",
      album: "",
      durationText: "4:28",
      durationMs: 268000,
      thumbnailUrl: "https://img/sq544.jpg",
    });
    expect(results[1]).toEqual({
      videoId: "NJAv_7lHUIU",
      title: "Kesariya (Dance Mix)",
      artist: "Arijit Singh",
      album: "Brahmastra",
      durationText: "3:12",
      durationMs: 192000,
      thumbnailUrl: "https://lh3/sq226.jpg",
    });
  });

  test("throws clean error on HTTP failure and malformed JSON", async () => {
    globalThis.fetch = (async () => jsonResponse({}, 503)) as typeof fetch;
    await expect(searchYouTubeMusic("test")).rejects.toThrow("HTTP 503");

    globalThis.fetch = (async () => jsonResponse(["not", "an", "object"])) as typeof fetch;
    await expect(searchYouTubeMusic("test")).rejects.toThrow("non-object JSON");
  });
});

describe("fetchExploreYouTubeMusic", () => {
  test("falls back from FEmusic_home to FEmusic_explore when home is empty", async () => {
    const browseIds: string[] = [];
    globalThis.fetch = (async (_input, init) => {
      const payload = JSON.parse(String(init?.body ?? "{}")) as { browseId?: string };
      const id = payload.browseId ?? "";
      browseIds.push(id);
      if (id === "FEmusic_home") {
        return jsonResponse({ contents: {} });
      }
      return jsonResponse({
        contents: {
          singleColumnBrowseResultsRenderer: {
            tabs: [
              {
                tabRenderer: {
                  content: {
                    sectionListRenderer: {
                      contents: [
                        {
                          musicCarouselShelfRenderer: {
                            header: {
                              musicCarouselShelfBasicHeaderRenderer: {
                                title: { runs: [{ text: "Trending" }] },
                              },
                            },
                            contents: [
                              {
                                musicTwoRowItemRenderer: {
                                  title: { runs: [{ text: "New Album" }] },
                                  subtitle: { runs: [{ text: "Album • Artist" }] },
                                  navigationEndpoint: {
                                    browseEndpoint: { browseId: "MPREb_12345" },
                                  },
                                  thumbnailRenderer: {
                                    musicThumbnailRenderer: {
                                      thumbnail: {
                                        thumbnails: [
                                          { url: "https://img/album.jpg", width: 544, height: 544 },
                                        ],
                                      },
                                    },
                                  },
                                },
                              },
                              {
                                musicTwoRowItemRenderer: {
                                  title: { runs: [{ text: "Top Song" }] },
                                  subtitle: { runs: [{ text: "Song • Singer" }] },
                                  navigationEndpoint: {
                                    watchEndpoint: { videoId: "BddP6PYo2gs" },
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
      });
    }) as typeof fetch;

    const result = await fetchExploreYouTubeMusic();
    expect(browseIds).toEqual(["FEmusic_home", "FEmusic_explore"]);
    expect(result.sections).toHaveLength(1);
    expect(result.sections[0].title).toBe("Trending");
    expect(result.sections[0].items[0].kind).toBe("album");
    expect(result.sections[0].items[0].browseId).toBe("MPREb_12345");
    expect(result.sections[0].items[1].kind).toBe("song");
    expect(result.sections[0].items[1].videoId).toBe("BddP6PYo2gs");
  });
});

describe("fetchStreamInfo", () => {
  test("rejects invalid videoId without calling fetch", async () => {
    let called = false;
    globalThis.fetch = (async () => {
      called = true;
      return jsonResponse({});
    }) as typeof fetch;

    const res = await fetchStreamInfo("bad id!");
    expect(res.ok).toBe(false);
    expect(res.error).toBe("Invalid videoId");
    expect(called).toBe(false);
  });

  test("selects direct audio/mp4 format and populates metadata", async () => {
    globalThis.fetch = (async () =>
      jsonResponse({
        playabilityStatus: { status: "OK" },
        videoDetails: {
          title: "Kesariya",
          author: "Sony Music India",
          lengthSeconds: "172",
          thumbnail: {
            thumbnails: [{ url: "https://img/thumb.jpg", width: 480, height: 480 }],
          },
        },
        streamingData: {
          adaptiveFormats: [
            {
              url: "https://rr1.googlevideo.com/opus",
              mimeType: 'audio/webm; codecs="opus"',
              bitrate: 160000,
              approxDurationMs: "172221",
            },
            {
              url: "https://rr1.googlevideo.com/m4a",
              mimeType: 'audio/mp4; codecs="mp4a.40.2"',
              bitrate: 130636,
              approxDurationMs: "172268",
            },
          ],
        },
      })) as typeof fetch;

    const res = await fetchStreamInfo("BddP6PYo2gs");
    expect(res).toEqual({
      ok: true,
      videoId: "BddP6PYo2gs",
      title: "Kesariya",
      artist: "Sony Music India",
      thumbnailUrl: "https://img/thumb.jpg",
      durationMs: 172000,
      audioUrl: "https://rr1.googlevideo.com/m4a",
      mimeType: 'audio/mp4; codecs="mp4a.40.2"',
      bitrate: 130636,
      clientName: "IOS",
      userAgent: "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X)",
    });
  });

  test("falls back across clients and redacts tokens in final error", async () => {
    const clients: string[] = [];
    globalThis.fetch = (async (_input, init) => {
      const payload = JSON.parse(String(init?.body ?? "{}")) as {
        context?: { client?: { clientName?: string } };
      };
      const name = payload.context?.client?.clientName ?? "";
      clients.push(name);
      return jsonResponse({
        playabilityStatus: {
          status: "LOGIN_REQUIRED",
          reason:
            "Sign in https://music.youtube.com/auth?token=SECRET_TOK&pot=PO_VAL",
        },
        streamingData: {},
      });
    }) as typeof fetch;

    const res = await fetchStreamInfo("BddP6PYo2gs");
    expect(res.ok).toBe(false);
    expect(clients).toEqual(["IOS", "ANDROID_VR", "VISIONOS"]);
    expect(res.error).not.toContain("SECRET_TOK");
    expect(res.error).not.toContain("PO_VAL");
    expect(res.error).toContain("?[redacted]");
  });

  test("populates hlsManifestUrl alongside direct audio format", async () => {
    const hlsUrl = "https://manifest.googlevideo.com/api/manifest/hls_variant/example.m3u8";
    globalThis.fetch = (async () =>
      jsonResponse({
        playabilityStatus: { status: "OK" },
        videoDetails: {
          title: "Track With HLS",
          author: "Artist",
          lengthSeconds: "212",
        },
        streamingData: {
          hlsManifestUrl: hlsUrl,
          adaptiveFormats: [
            {
              url: "https://rr1.googlevideo.com/m4a",
              mimeType: 'audio/mp4; codecs="mp4a.40.2"',
              bitrate: 130636,
              approxDurationMs: "212000",
            },
          ],
        },
      })) as typeof fetch;

    const res = await fetchStreamInfo("dQw4w9WgXcQ");
    expect(res.ok).toBe(true);
    expect(res.audioUrl).toBe("https://rr1.googlevideo.com/m4a");
    expect(res.hlsManifestUrl).toBe(hlsUrl);
  });

  test("falls back to VISIONOS and accepts HLS-only OK response", async () => {
    const seen: Array<{ clientName?: string; clientVersion?: string }> = [];
    const hlsUrl = "https://manifest.googlevideo.com/api/manifest/hls_variant/visionos.m3u8";

    globalThis.fetch = (async (_input, init) => {
      const payload = JSON.parse(String(init?.body ?? "{}")) as {
        context?: { client?: { clientName?: string; clientVersion?: string } };
      };
      const client = payload.context?.client ?? {};
      seen.push({ clientName: client.clientName, clientVersion: client.clientVersion });

      if (client.clientName === "IOS") {
        // Non-OK playability must be skipped even if streamingData has a URL.
        return jsonResponse({
          playabilityStatus: { status: "LOGIN_REQUIRED", reason: "Sign in" },
          streamingData: {
            adaptiveFormats: [
              {
                url: "https://rr1.googlevideo.com/blocked",
                mimeType: 'audio/mp4; codecs="mp4a.40.2"',
                bitrate: 128000,
              },
            ],
          },
        });
      }
      if (client.clientName === "ANDROID_VR") {
        return jsonResponse({
          playabilityStatus: { status: "OK" },
          streamingData: { adaptiveFormats: [] },
        });
      }
      return jsonResponse({
        playabilityStatus: { status: "OK" },
        videoDetails: {
          title: "VisionOS HLS",
          author: "Artist",
          lengthSeconds: "180",
        },
        streamingData: {
          hlsManifestUrl: hlsUrl,
        },
      });
    }) as typeof fetch;

    const res = await fetchStreamInfo("dQw4w9WgXcQ");
    expect(seen).toEqual([
      { clientName: "IOS", clientVersion: "20.10.4" },
      { clientName: "ANDROID_VR", clientVersion: "1.60.19" },
      { clientName: "VISIONOS", clientVersion: "1.02" },
    ]);
    expect(res.ok).toBe(true);
    expect(res.audioUrl).toBe("");
    expect(res.hlsManifestUrl).toBe(hlsUrl);
    expect(res.durationMs).toBe(180000);
    expect(res.clientName).toBe("VISIONOS");
    expect(res.userAgent).toBe(
      "com.google.ios.youtube/1.02 (RealityDevice14,1; U; CPU visionOS 2_0 like Mac OS X)"
    );
  });

  test("skips excluded clients via options.excludeClients", async () => {
    const seen: string[] = [];
    globalThis.fetch = (async (_input, init) => {
      const payload = JSON.parse(String(init?.body ?? "{}")) as {
        context?: { client?: { clientName?: string } };
      };
      const name = payload.context?.client?.clientName ?? "";
      seen.push(name);
      return jsonResponse({
        playabilityStatus: { status: "OK" },
        videoDetails: { title: "Fallback", author: "Artist", lengthSeconds: "120" },
        streamingData: {
          adaptiveFormats: [
            {
              url: "https://rr1.googlevideo.com/vr-m4a",
              mimeType: 'audio/mp4; codecs="mp4a.40.2"',
              bitrate: 128000,
            },
          ],
        },
      });
    }) as typeof fetch;

    const res = await fetchStreamInfo("dQw4w9WgXcQ", undefined, {
      excludeClients: ["IOS"],
    });
    expect(seen).toEqual(["ANDROID_VR"]);
    expect(res.ok).toBe(true);
    expect(res.clientName).toBe("ANDROID_VR");
    expect(res.userAgent).toContain("youtube.vr.oculus/1.60.19");
  });

  test("prefers HLS manifest when options.preferHls is true and falls back to direct audio", async () => {
    const hlsUrl = "https://manifest.googlevideo.com/api/manifest/hls_variant/pref.m3u8";
    const seen: string[] = [];
    globalThis.fetch = (async (_input, init) => {
      const payload = JSON.parse(String(init?.body ?? "{}")) as {
        context?: { client?: { clientName?: string } };
      };
      const name = payload.context?.client?.clientName ?? "";
      seen.push(name);
      if (name === "IOS") {
        return jsonResponse({
          playabilityStatus: { status: "OK" },
          videoDetails: { title: "Direct", author: "Artist", lengthSeconds: "100" },
          streamingData: {
            adaptiveFormats: [
              {
                url: "https://rr1.googlevideo.com/ios-m4a",
                mimeType: 'audio/mp4; codecs="mp4a.40.2"',
                bitrate: 128000,
              },
            ],
          },
        });
      }
      return jsonResponse({
        playabilityStatus: { status: "OK" },
        videoDetails: { title: "HLS", author: "Artist", lengthSeconds: "100" },
        streamingData: { hlsManifestUrl: hlsUrl },
      });
    }) as typeof fetch;

    const hlsRes = await fetchStreamInfo("dQw4w9WgXcQ", undefined, { preferHls: true });
    expect(seen).toEqual(["IOS", "ANDROID_VR"]);
    expect(hlsRes.ok).toBe(true);
    expect(hlsRes.clientName).toBe("ANDROID_VR");
    expect(hlsRes.hlsManifestUrl).toBe(hlsUrl);

    // Fallback when no client returns HLS
    seen.length = 0;
    globalThis.fetch = (async (_input, init) => {
      const payload = JSON.parse(String(init?.body ?? "{}")) as {
        context?: { client?: { clientName?: string } };
      };
      const name = payload.context?.client?.clientName ?? "";
      seen.push(name);
      return jsonResponse({
        playabilityStatus: { status: "OK" },
        videoDetails: { title: "DirectOnly", author: "Artist", lengthSeconds: "100" },
        streamingData: {
          adaptiveFormats: [
            {
              url: "https://rr1.googlevideo.com/direct-m4a",
              mimeType: 'audio/mp4; codecs="mp4a.40.2"',
              bitrate: 128000,
            },
          ],
        },
      });
    }) as typeof fetch;

    const fallbackRes = await fetchStreamInfo("dQw4w9WgXcQ", undefined, { preferHls: true });
    expect(seen).toEqual(["IOS", "ANDROID_VR", "VISIONOS"]);
    expect(fallbackRes.ok).toBe(true);
    expect(fallbackRes.clientName).toBe("IOS");
    expect(fallbackRes.audioUrl).toBe("https://rr1.googlevideo.com/direct-m4a");
  });
});

describe("fetchUpNextQueue", () => {
  test("returns empty array for invalid videoId without calling fetch", async () => {
    let called = false;
    globalThis.fetch = (async () => {
      called = true;
      return jsonResponse({});
    }) as typeof fetch;

    expect(await fetchUpNextQueue("not-valid")).toEqual([]);
    expect(called).toBe(false);
  });

  test("posts WEB_REMIX next payload, parses panel & automix items, deduplicates, and caps at 25", async () => {
    const extraItems = Array.from({ length: 30 }, (_, idx) => {
      const id = `TRACK_${String(idx).padStart(5, "0")}`;
      return {
        playlistPanelVideoRenderer: {
          videoId: id,
          title: { runs: [{ text: `Track ${idx}` }] },
          shortBylineText: { runs: [{ text: `Artist ${idx}` }] },
          lengthText: { runs: [{ text: "3:05" }] },
        },
      };
    });

    globalThis.fetch = (async (input, init) => {
      expect(String(input)).toBe("https://music.youtube.com/youtubei/v1/next");
      const payload = JSON.parse(String(init?.body ?? "{}")) as {
        videoId?: string;
        playlistId?: string;
        isAudioOnly?: boolean;
        context?: { client?: { clientName?: string; clientVersion?: string; hl?: string; gl?: string } };
      };
      expect(payload.videoId).toBe("K3B8-klo5xc");
      expect(payload.playlistId).toBe("RDAMVMK3B8-klo5xc");
      expect(payload.isAudioOnly).toBe(true);
      expect(payload.context?.client).toEqual({
        clientName: "WEB_REMIX",
        clientVersion: "1.20250101.01.00",
        hl: "en",
        gl: "IN",
      });

      return jsonResponse({
        contents: {
          singleColumnMusicWatchNextResultsRenderer: {
            tabbedRenderer: {
              watchNextTabbedResultsRenderer: {
                tabs: [
                  {
                    tabRenderer: {
                      content: {
                        musicQueueRenderer: {
                          content: {
                            playlistPanelRenderer: {
                              contents: [
                                {
                                  playlistPanelVideoRenderer: {
                                    videoId: "K3B8-klo5xc",
                                    title: { runs: [{ text: "Seed Song" }] },
                                    longBylineText: {
                                      runs: [
                                        { text: "Pritam" },
                                        { text: " • " },
                                        { text: "Brahmastra" },
                                        { text: " • " },
                                        { text: "2022" },
                                      ],
                                    },
                                    lengthText: { runs: [{ text: "4:28" }] },
                                    thumbnail: {
                                      thumbnails: [
                                        { url: "https://img/wide.jpg", width: 1280, height: 720 },
                                        { url: "https://img/sq120.jpg", width: 120, height: 120 },
                                        { url: "//lh3/sq544.jpg", width: 544, height: 544 },
                                      ],
                                    },
                                  },
                                },
                                {
                                  playlistPanelVideoRenderer: {
                                    videoId: "K3B8-klo5xc",
                                    title: { runs: [{ text: "Duplicate Seed" }] },
                                  },
                                },
                                {
                                  automixPreviewVideoRenderer: {
                                    playlistPanelVideoRenderer: {
                                      videoId: "BddP6PYo2gs",
                                      title: { runs: [{ text: "Automix Song" }] },
                                      shortBylineText: { runs: [{ text: "Arijit Singh" }] },
                                      lengthText: { runs: [{ text: "3:45" }] },
                                      thumbnail: {
                                        thumbnails: [
                                          { url: "https://img/auto226.jpg", width: 226, height: 226 },
                                        ],
                                      },
                                    },
                                  },
                                },
                                ...extraItems,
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
          },
        },
      });
    }) as typeof fetch;

    const queue = await fetchUpNextQueue("K3B8-klo5xc");
    expect(queue).toHaveLength(25);
    expect(queue[0]).toEqual({
      videoId: "K3B8-klo5xc",
      title: "Seed Song",
      artist: "Pritam",
      album: "Brahmastra",
      durationText: "4:28",
      durationMs: 268000,
      thumbnailUrl: "https://lh3/sq544.jpg",
    });
    expect(queue[1]).toEqual({
      videoId: "BddP6PYo2gs",
      title: "Automix Song",
      artist: "Arijit Singh",
      album: "",
      durationText: "3:45",
      durationMs: 225000,
      thumbnailUrl: "https://img/auto226.jpg",
    });
    expect(queue[2].videoId).toBe("TRACK_00000");
  });
});

describe("parseLrcToLines", () => {
  test("parses 2-digit centiseconds, 3-digit ms, 1-digit ds, and whole seconds monotonically", () => {
    const lrc = [
      "[ti:Sample Song]",
      "[ar:Sample Artist]",
      "[00:01.5] First line",
      "[00:02] Second line",
      "[00:12.34] Third line",
      "[01:05.678] Fourth line",
      "",
      "[00:20.00]   ",
      "[00:99.00] Invalid seconds",
      "No timestamp here",
    ].join("\n");

    const lines = parseLrcToLines(lrc, 90_000);
    expect(lines).toEqual([
      { startMs: 1500, endMs: 2000, text: "First line", words: ["First", "line"] },
      { startMs: 2000, endMs: 12340, text: "Second line", words: ["Second", "line"] },
      { startMs: 12340, endMs: 65678, text: "Third line", words: ["Third", "line"] },
      { startMs: 65678, endMs: 90000, text: "Fourth line", words: ["Fourth", "line"] },
    ]);
  });

  test("expands multi-tag lines and sorts them chronologically", () => {
    const lrc = [
      "[00:10.00][01:00.50]Chorus line",
      "[00:30.00]Verse line",
    ].join("\n");

    const lines = parseLrcToLines(lrc);
    expect(lines).toEqual([
      { startMs: 10000, endMs: 30000, text: "Chorus line", words: ["Chorus", "line"] },
      { startMs: 30000, endMs: 60500, text: "Verse line", words: ["Verse", "line"] },
      { startMs: 60500, endMs: 64500, text: "Chorus line", words: ["Chorus", "line"] },
    ]);
  });

  test("preserves whole Devanagari words without slicing characters", () => {
    const lrc = "[00:15.20] हम तेरे बिन अब रह नहीं सकते\n[00:19.80] तेरे बिना क्या वजूद मेरा";
    const lines = parseLrcToLines(lrc, 25_000);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toEqual({
      startMs: 15200,
      endMs: 19800,
      text: "हम तेरे बिन अब रह नहीं सकते",
      words: ["हम", "तेरे", "बिन", "अब", "रह", "नहीं", "सकते"],
    });
    expect(lines[1].words).toEqual(["तेरे", "बिना", "क्या", "वजूद", "मेरा"]);
    expect(lines[1].endMs).toBe(25000);
  });

  test("returns empty array for blank or malformed input", () => {
    expect(parseLrcToLines("")).toEqual([]);
    expect(parseLrcToLines("[ti:Only Metadata]\nplain line")).toEqual([]);
  });
});

describe("fetchSyncedLyrics", () => {
  test("returns source none for blank title without calling fetch", async () => {
    let called = false;
    globalThis.fetch = (async () => {
      called = true;
      return jsonResponse({});
    }) as typeof fetch;

    expect(await fetchSyncedLyrics({ title: "   " })).toEqual({
      source: "none",
      synced: false,
      lines: [],
      plainText: "",
    });
    expect(called).toBe(false);
  });

  test("prefers LRCLIB synced lyrics when available", async () => {
    const calls: string[] = [];
    globalThis.fetch = (async (input) => {
      const url = String(input);
      calls.push(url);
      expect(url).toContain("https://lrclib.net/api/get?");
      expect(url).toContain("track_name=Blinding+Lights");
      expect(url).toContain("artist_name=The+Weeknd");
      expect(url).toContain("duration=200");
      return jsonResponse({
        syncedLyrics: "[00:13.45] I been tryna call\n[00:16.80] I been on my own for long enough",
        plainLyrics: "I been tryna call\nI been on my own for long enough",
      });
    }) as typeof fetch;

    const result = await fetchSyncedLyrics({
      videoId: "fHI8X4OXluQ",
      title: "Blinding Lights",
      artist: "The Weeknd",
      durationMs: 200_000,
    });

    expect(calls).toHaveLength(1);
    expect(result.source).toBe("lrclib");
    expect(result.synced).toBe(true);
    expect(result.lines).toHaveLength(2);
    expect(result.lines[0].startMs).toBe(13450);
    expect(result.lines[0].endMs).toBe(16800);
    expect(result.lines[0].words).toEqual(["I", "been", "tryna", "call"]);
    expect(result.plainText).toContain("I been tryna call");
  });

  test("falls back to YouTube Music MPLYt_ browse lyrics when LRCLIB misses", async () => {
    const urls: string[] = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      urls.push(url);
      if (url.startsWith("https://lrclib.net/api/get")) {
        return jsonResponse({ message: "Not Found" }, 404);
      }
      if (url === "https://music.youtube.com/youtubei/v1/next") {
        return jsonResponse({
          contents: {
            singleColumnMusicWatchNextResultsRenderer: {
              tabbedRenderer: {
                watchNextTabbedResultsRenderer: {
                  tabs: [
                    {
                      tabRenderer: {
                        title: "Lyrics",
                        endpoint: {
                          browseEndpoint: { browseId: "MPLYt_ABC123" },
                        },
                      },
                    },
                  ],
                },
              },
            },
          },
        });
      }
      if (url === "https://music.youtube.com/youtubei/v1/browse") {
        const body = JSON.parse(String(init?.body ?? "{}")) as { browseId?: string };
        expect(body.browseId).toBe("MPLYt_ABC123");
        return jsonResponse({
          contents: {
            sectionListRenderer: {
              contents: [
                {
                  musicDescriptionShelfRenderer: {
                    description: {
                      runs: [{ text: "Line one\nLine two" }],
                    },
                  },
                },
              ],
            },
          },
        });
      }
      return jsonResponse({}, 500);
    }) as typeof fetch;

    const result = await fetchSyncedLyrics({
      videoId: "fHI8X4OXluQ",
      title: "Blinding Lights",
      artist: "The Weeknd",
      durationMs: 20_000,
    });

    expect(urls).toHaveLength(3);
    expect(result.source).toBe("ytmusic");
    expect(result.synced).toBe(false);
    expect(result.plainText).toBe("Line one\nLine two");
    expect(result.lines).toEqual([
      { startMs: 0, endMs: 10000, text: "Line one", words: ["Line", "one"] },
      { startMs: 10000, endMs: 20000, text: "Line two", words: ["Line", "two"] },
    ]);
  });

  test("returns LRCLIB plainLyrics when YTMusic fails and returns none when both fail", async () => {
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.startsWith("https://lrclib.net/api/get")) {
        return jsonResponse({
          syncedLyrics: null,
          plainLyrics: "Unsynced line A\nUnsynced line B",
        });
      }
      throw new Error("network down");
    }) as typeof fetch;

    const plainRes = await fetchSyncedLyrics({
      videoId: "fHI8X4OXluQ",
      title: "Some Track",
      durationMs: 12_000,
    });
    expect(plainRes.source).toBe("lrclib");
    expect(plainRes.synced).toBe(false);
    expect(plainRes.lines).toHaveLength(2);

    globalThis.fetch = (async () => {
      throw new Error("offline");
    }) as typeof fetch;

    const emptyRes = await fetchSyncedLyrics({
      videoId: "fHI8X4OXluQ",
      title: "Offline Track",
    });
    expect(emptyRes).toEqual({
      source: "none",
      synced: false,
      lines: [],
      plainText: "",
    });
  });
});

// --- DS-8 audit: regression tests for fixed edge cases -----------------------
describe("DS-8 audit regressions", () => {
  test("redacts camelCase/snake API keys, PSID cookies, header/JSON/colon forms", () => {
    expect(redactSensitive("apiKey=AIzaSECRET")).toBe("apiKey=[redacted]");
    expect(redactSensitive("api_key=AIzaSECRET")).toBe("api_key=[redacted]");
    expect(redactSensitive("__Secure-3PAPISID=COOKIESECRET")).toBe(
      "__Secure-3PAPISID=[redacted]"
    );
    expect(redactSensitive("Authorization: Bearer TOPSECRET")).toBe(
      "Authorization: [redacted]"
    );
    expect(redactSensitive('{"signature":"SIGSECRET"}')).toBe('{"signature":"[redacted]"}');
    expect(redactSensitive("authorization=Bearer TOPSECRET")).toBe(
      "authorization=[redacted]"
    );
    // Trailing prose punctuation after a URL query is preserved.
    expect(redactSensitive("see https://x.example/y?sig=1).")).toBe(
      "see https://x.example/y?[redacted])."
    );
    // poToken camelCase still matched via the token suffix.
    expect(redactSensitive("poToken=JSONTOKEN")).toBe("poToken=[redacted]");
  });

  test("dual-script lines sharing a timestamp stay visible until the next distinct timestamp", () => {
    const lrc = [
      "[00:15.20] हम तेरे बिन अब रह नहीं सकते",
      "[00:15.20] hum tere bin ab reh nahi sakte",
      "[00:19.20] next line",
    ].join("\n");
    const lines = parseLrcToLines(lrc, 60_000);
    expect(lines[0].startMs).toBe(15_200);
    expect(lines[0].endMs).toBe(19_200);
    expect(lines[1].startMs).toBe(15_200);
    expect(lines[1].endMs).toBe(19_200);
    expect(lines[2].endMs).toBe(60_000);
    expect(lines[0].words).toEqual(["हम", "तेरे", "बिन", "अब", "रह", "नहीं", "सकते"]);
  });

  test("enhanced LRC inline <mm:ss.xx> tags are stripped from text/words", () => {
    const lines = parseLrcToLines("[00:12.00] <00:12.50>हम <00:13.00>तेरे बिन", 60_000);
    expect(lines).toHaveLength(1);
    expect(lines[0].text).toBe("हम तेरे बिन");
    expect(lines[0].words).toEqual(["हम", "तेरे", "बिन"]);
  });

  test("4-digit millisecond fractions parse instead of dropping the line", () => {
    const lines = parseLrcToLines("[00:12.1234] line", 60_000);
    expect(lines).toHaveLength(1);
    expect(lines[0].startMs).toBe(12_123);
    expect(lines[0].text).toBe("line");
  });

  test("Devanagari danda and zero-width joiners stay attached to words", () => {
    const lines = parseLrcToLines("[00:05.00] क्‍या हाल है।", 60_000);
    expect(lines[0].words).toEqual(["क्‍या", "हाल", "है।"]);
  });

  test("non-string videoId returns a typed error instead of throwing", async () => {
    const fromUndefined = await fetchStreamInfo(undefined as unknown as string);
    expect(fromUndefined.ok).toBe(false);
    expect(fromUndefined.error).toBe("Invalid videoId");
    expect(fromUndefined.videoId).toBe("");

    const fromNumber = await fetchStreamInfo(123 as unknown as string);
    expect(fromNumber.ok).toBe(false);
    expect(fromNumber.error).toBe("Invalid videoId");
    expect(fromNumber.videoId).toBe("");
  });

  test("invalid videoId returns typed error and echoes the trimmed input", async () => {
    const res = await fetchStreamInfo("  not-valid  ");
    expect(res.ok).toBe(false);
    expect(res.error).toBe("Invalid videoId");
    expect(res.videoId).toBe("not-valid");
  });

  test("earlier specific playability reason is not overwritten by later generic failures", async () => {
    let call = 0;
    globalThis.fetch = (async () => {
      call += 1;
      if (call === 1) {
        return jsonResponse({
          playabilityStatus: { status: "UNPLAYABLE", reason: "Video unavailable" },
          streamingData: {},
        });
      }
      return jsonResponse({ playabilityStatus: { status: "OK" }, streamingData: {} });
    }) as typeof fetch;

    const res = await fetchStreamInfo("dQw4w9WgXcQ");
    expect(res.ok).toBe(false);
    expect(res.error).toContain("IOS: UNPLAYABLE");
    expect(res.error).toContain("Video unavailable");
    expect(res.error).not.toContain("VISIONOS: no playable audio URL");
  });
});

describe("injectable InnerTube transport", () => {
  const likedSongsFixture = {
    contents: {
      twoColumnBrowseResultsRenderer: {
        tabs: [
          {
            tabRenderer: {
              content: {
                sectionListRenderer: {
                  contents: [
                    {
                      musicShelfRenderer: {
                        contents: [
                          {
                            musicResponsiveListItemRenderer: {
                              playlistItemData: { videoId: "BddP6PYo2gs" },
                              flexColumns: [
                                {
                                  musicResponsiveListItemFlexColumnRenderer: {
                                    text: { runs: [{ text: "Kesariya" }] },
                                  },
                                },
                                {
                                  musicResponsiveListItemFlexColumnRenderer: {
                                    text: { runs: [{ text: "Arijit Singh • 4:28" }] },
                                  },
                                },
                              ],
                              thumbnail: {
                                thumbnails: [
                                  { url: "https://img/60.jpg", width: 60, height: 60 },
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

  const playlistsFixture = {
    contents: {
      twoColumnBrowseResultsRenderer: {
        tabs: [
          {
            tabRenderer: {
              content: {
                sectionListRenderer: {
                  contents: [
                    {
                      musicShelfRenderer: {
                        contents: [
                          {
                            musicTwoRowItemRenderer: {
                              title: { runs: [{ text: "Road Trip" }] },
                              subtitle: { runs: [{ text: "Playlist" }] },
                              navigationEndpoint: {
                                browseEndpoint: { browseId: "VLPL1234567890" },
                              },
                              thumbnailRenderer: {
                                musicThumbnailRenderer: {
                                  thumbnail: {
                                    thumbnails: [
                                      { url: "https://img/pl.jpg", width: 544, height: 544 },
                                    ],
                                  },
                                },
                              },
                            },
                          },
                          {
                            musicTwoRowItemRenderer: {
                              title: { runs: [{ text: "Pritam" }] },
                              subtitle: { runs: [{ text: "Artist" }] },
                              navigationEndpoint: {
                                browseEndpoint: { browseId: "UCabcdefghijklmnopqrstuv" },
                              },
                              thumbnailRenderer: {
                                musicThumbnailRenderer: {
                                  thumbnail: {
                                    thumbnails: [
                                      { url: "https://img/ar.jpg", width: 544, height: 544 },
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

  test("routes read and write endpoints through the injected transport", async () => {
    const calls: Array<{ endpoint: string; body: Record<string, unknown> }> = [];
    setInnerTubeTransport(async (endpoint, body) => {
      calls.push({ endpoint, body });
      return {};
    });
    expect(getInnerTubeTransport()).not.toBeNull();

    await fetchLikedSongsRaw();
    await searchYouTubeMusic("Kesariya");
    await fetchUpNextQueue("dQw4w9WgXcQ");
    await fetchSearchSuggestions("kes");
    await setRemoteLikeStatus("dQw4w9WgXcQ", true);
    await setRemoteLikeStatus("dQw4w9WgXcQ", false);

    expect(calls.map((c) => c.endpoint)).toEqual([
      "browse",
      "search",
      "next",
      "music/get_search_suggestions",
      "like/like",
      "like/removelike",
    ]);
    expect(calls[0].body.browseId).toBe("FEmusic_liked_videos");
    expect(calls[1].body.query).toBe("Kesariya");
    expect(calls[2].body.videoId).toBe("dQw4w9WgXcQ");
    expect(calls[3].body.input).toBe("kes");
    expect(calls[4].body.target).toEqual({ videoId: "dQw4w9WgXcQ" });
    expect(calls[5].body.target).toEqual({ videoId: "dQw4w9WgXcQ" });
  });

  test("falls back to anonymous fetch for 401/expired read endpoints", async () => {
    const anonymousCalls: string[] = [];
    globalThis.fetch = (async (input) => {
      anonymousCalls.push(String(input));
      return jsonResponse({
        contents: {
          sectionListRenderer: {
            contents: [
              {
                musicShelfRenderer: {
                  contents: [
                    {
                      musicResponsiveListItemRenderer: {
                        playlistItemData: { videoId: "BddP6PYo2gs" },
                        flexColumns: [
                          {
                            musicResponsiveListItemFlexColumnRenderer: {
                              text: { runs: [{ text: "Kesariya" }] },
                            },
                          },
                          {
                            musicResponsiveListItemFlexColumnRenderer: {
                              text: { runs: [{ text: "Arijit Singh • 4:28" }] },
                            },
                          },
                        ],
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
      });
    }) as typeof fetch;

    for (const message of ["InnerTube browse failed: HTTP 401", "token expired"]) {
      anonymousCalls.length = 0;
      setInnerTubeTransport(async () => {
        throw new Error(message);
      });

      const browseSongs = await fetchLikedSongsRaw();
      expect(browseSongs.map((t) => t.videoId)).toEqual(["BddP6PYo2gs"]);
      expect(anonymousCalls).toEqual(["https://music.youtube.com/youtubei/v1/browse"]);

      const searchSongs = await searchYouTubeMusic("Kesariya");
      expect(searchSongs.map((t) => t.videoId)).toEqual(["BddP6PYo2gs"]);
      expect(anonymousCalls).toEqual([
        "https://music.youtube.com/youtubei/v1/browse",
        "https://music.youtube.com/youtubei/v1/search",
      ]);
    }
  });

  test("rethrows sanitized non-auth errors on read endpoints without anonymous fallback", async () => {
    let fetchCalled = false;
    globalThis.fetch = (async () => {
      fetchCalled = true;
      return jsonResponse({});
    }) as typeof fetch;
    setInnerTubeTransport(async () => {
      throw new Error("upstream broke po_token=SECRET123");
    });

    let caught: unknown;
    try {
      await searchYouTubeMusic("Kesariya");
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).not.toContain("SECRET123");
    expect(fetchCalled).toBe(false);
  });

  test("never falls back to anonymous fetch for like/like on 401", async () => {
    let fetchCalled = false;
    globalThis.fetch = (async () => {
      fetchCalled = true;
      return jsonResponse({});
    }) as typeof fetch;
    setInnerTubeTransport(async () => {
      throw new Error("InnerTube like/like failed: HTTP 401");
    });

    let caught: unknown;
    try {
      await setRemoteLikeStatus("dQw4w9WgXcQ", true);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toContain("HTTP 401");
    expect(fetchCalled).toBe(false);
  });

  test("fetchSearchSuggestions parses, deduplicates case-insensitively, caps at 10, and falls back to []", async () => {
    setInnerTubeTransport(async () => {
      throw new Error("InnerTube music/get_search_suggestions returned non-object JSON");
    });
    expect(await fetchSearchSuggestions("kes")).toEqual([]);

    let called = false;
    globalThis.fetch = (async () => {
      called = true;
      return jsonResponse({});
    }) as typeof fetch;
    expect(await fetchSearchSuggestions("   ")).toEqual([]);
    expect(called).toBe(false);

    setInnerTubeTransport(async (endpoint, body) => {
      expect(endpoint).toBe("music/get_search_suggestions");
      expect(body.input).toBe("kes");
      const suggestions = Array.from({ length: 12 }, (_, i) => ({
        searchSuggestionRenderer: {
          suggestion: { runs: [{ text: `kesariya ${i + 1}` }] },
        },
      }));
      suggestions.push({
        searchSuggestionRenderer: { suggestion: { runs: [{ text: "KESARIYA 1" }] } },
      } as (typeof suggestions)[number]);
      return {
        contents: [
          { searchSuggestionsSectionRenderer: { contents: suggestions } },
          {
            searchSuggestionsSectionRenderer: {
              contents: [
                {
                  historySuggestionRenderer: {
                    suggestion: { runs: [{ text: "kesariya history" }] },
                  },
                },
              ],
            },
          },
        ],
      };
    });

    const result = await fetchSearchSuggestions("  kes  ");
    expect(result).toHaveLength(10);
    expect(result[0]).toBe("kesariya 1");
    expect(result).toContain("kesariya 10");
  });

  test("fetchLikedSongsRaw and fetchLibraryPlaylistsRaw parse browse responses", async () => {
    setInnerTubeTransport(async (endpoint, body) => {
      if (endpoint !== "browse") throw new Error("unexpected endpoint");
      return body.browseId === "FEmusic_liked_videos" ? likedSongsFixture : playlistsFixture;
    });

    const songs = await fetchLikedSongsRaw();
    expect(songs).toHaveLength(1);
    expect(songs[0]).toMatchObject({
      videoId: "BddP6PYo2gs",
      title: "Kesariya",
      artist: "Arijit Singh",
      durationText: "4:28",
      durationMs: 268_000,
    });

    const playlists = await fetchLibraryPlaylistsRaw();
    expect(playlists).toEqual([
      {
        browseId: "VLPL1234567890",
        kind: "playlist",
        title: "Road Trip",
        subtitle: "Playlist",
        artworkUrl: "https://img/pl.jpg",
      },
    ]);
  });

  test("setRemoteLikeStatus is disabled without a transport and rejects invalid ids", async () => {
    let fetchCalled = false;
    globalThis.fetch = (async () => {
      fetchCalled = true;
      return jsonResponse({});
    }) as typeof fetch;

    expect(await setRemoteLikeStatus("dQw4w9WgXcQ", true)).toBe(false);
    expect(fetchCalled).toBe(false);

    let transportCalled = false;
    setInnerTubeTransport(async () => {
      transportCalled = true;
      return {};
    });
    expect(await setRemoteLikeStatus("not-valid", true)).toBe(false);
    expect(await setRemoteLikeStatus("", true)).toBe(false);
    expect(transportCalled).toBe(false);
    expect(await setRemoteLikeStatus("dQw4w9WgXcQ", true)).toBe(true);
    expect(transportCalled).toBe(true);
  });
});

describe("Wave 2 lane 4: brand account propagation and shelf fetchers", () => {
  const responsiveSong = (videoId: string, title: string, byline: string) => ({
    musicResponsiveListItemRenderer: {
      playlistItemData: { videoId },
      flexColumns: [
        { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: title }] } } },
        { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: byline }] } } },
      ],
      thumbnail: { thumbnails: [{ url: `https://img/${videoId}.jpg`, width: 60, height: 60 }] },
    },
  });

  const videoItem = (videoId: string, title: string, channel: string, length: string) => ({
    videoRenderer: {
      videoId,
      title: { runs: [{ text: title }] },
      ownerText: { runs: [{ text: channel }] },
      lengthText: { simpleText: length },
      thumbnail: {
        thumbnails: [{ url: `https://img/${videoId}.jpg`, width: 336, height: 188 }],
      },
    },
  });

  const twoRowItem = (browseId: string, title: string, subtitle: string) => ({
    musicTwoRowItemRenderer: {
      title: { runs: [{ text: title }] },
      subtitle: { runs: [{ text: subtitle }] },
      navigationEndpoint: { browseEndpoint: { browseId } },
      thumbnailRenderer: {
        musicThumbnailRenderer: {
          thumbnail: { thumbnails: [{ url: "https://img/pl.jpg", width: 544, height: 544 }] },
        },
      },
    },
  });

  test("fetchPersonalizedHome browses FEmusic_home and collects explore sections", async () => {
    const browseIds: string[] = [];
    setInnerTubeTransport(async (endpoint, body) => {
      expect(endpoint).toBe("browse");
      browseIds.push(String(body.browseId));
      return {
        contents: {
          sectionListRenderer: {
            contents: [
              {
                musicCarouselShelfRenderer: {
                  header: {
                    musicCarouselShelfBasicHeaderRenderer: {
                      title: { runs: [{ text: "Quick picks" }] },
                    },
                  },
                  contents: [twoRowItem("VLPL1234567890", "Road Trip", "Playlist")],
                },
              },
            ],
          },
        },
      };
    });

    const sections = await fetchPersonalizedHome();
    expect(browseIds).toEqual(["FEmusic_home"]);
    expect(sections).toHaveLength(1);
    expect(sections[0].title).toBe("Quick picks");
    expect(sections[0].items).toEqual([
      {
        id: "VLPL1234567890",
        browseId: "VLPL1234567890",
        videoId: undefined,
        title: "Road Trip",
        subtitle: "Playlist",
        thumbnailUrl: "https://img/pl.jpg",
        kind: "playlist",
      },
    ]);
  });

  test("fetchWatchHistory browses FEhistory, tolerates both renderers, and dedupes by videoId", async () => {
    const browseIds: string[] = [];
    setInnerTubeTransport(async (endpoint, body) => {
      expect(endpoint).toBe("browse");
      browseIds.push(String(body.browseId));
      return {
        contents: {
          sectionListRenderer: {
            contents: [
              {
                musicShelfRenderer: {
                  contents: [
                    responsiveSong("BddP6PYo2gs", "Kesariya", "Arijit Singh • 4:28"),
                    videoItem("dQw4w9WgXcQ", "Never Gonna", "Rick Astley", "3:33"),
                    videoItem("dQw4w9WgXcQ", "Never Gonna duplicate", "Rick Astley", "3:33"),
                    responsiveSong("BddP6PYo2gs", "Kesariya duplicate", "Arijit Singh • 4:28"),
                  ],
                },
              },
            ],
          },
        },
      };
    });

    const tracks = await fetchWatchHistory();
    expect(browseIds).toEqual(["FEhistory"]);
    expect(tracks).toHaveLength(2);
    expect(tracks[0]).toMatchObject({
      videoId: "BddP6PYo2gs",
      title: "Kesariya",
      artist: "Arijit Singh",
      durationText: "4:28",
      durationMs: 268_000,
    });
    expect(tracks[1]).toEqual({
      videoId: "dQw4w9WgXcQ",
      title: "Never Gonna",
      artist: "Rick Astley",
      album: "",
      durationText: "3:33",
      durationMs: 213_000,
      thumbnailUrl: "https://img/dQw4w9WgXcQ.jpg",
    });
  });

  test("fetchSubscriptionsFeed browses FEsubscriptions and tolerates carousel/grid/itemSection/richGrid/videoRenderer", async () => {
    const browseIds: string[] = [];
    setInnerTubeTransport(async (endpoint, body) => {
      expect(endpoint).toBe("browse");
      browseIds.push(String(body.browseId));
      return {
        contents: {
          sectionListRenderer: {
            contents: [
              {
                musicCarouselShelfRenderer: {
                  header: {
                    musicCarouselShelfBasicHeaderRenderer: {
                      title: { runs: [{ text: "Subscriptions" }] },
                    },
                  },
                  contents: [videoItem("aaaaaaaaaaa", "A", "Chan A", "2:00")],
                },
              },
              {
                gridRenderer: {
                  header: {
                    gridHeaderRenderer: { title: { runs: [{ text: "Latest" }] } },
                  },
                  items: [videoItem("bbbbbbbbbbb", "B", "Chan B", "1:00")],
                },
              },
              {
                itemSectionRenderer: {
                  header: {
                    itemSectionHeaderRenderer: { title: { runs: [{ text: "Wrapped" }] } },
                  },
                  contents: [videoItem("ccccccccccc", "C", "Chan C", "4:00")],
                },
              },
              {
                richGridRenderer: {
                  header: {
                    richGridHeaderRenderer: { title: { runs: [{ text: "Rich" }] } },
                  },
                  contents: [
                    {
                      richItemRenderer: {
                        content: videoItem("ddddddddddd", "D", "Chan D", "5:00"),
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
      };
    });

    const sections = await fetchSubscriptionsFeed();
    expect(browseIds).toEqual(["FEsubscriptions"]);
    expect(sections.map((s) => s.title)).toEqual(["Subscriptions", "Latest", "Wrapped", "Rich"]);
    expect(sections.map((s) => s.items.length)).toEqual([1, 1, 1, 1]);
    expect(sections[0].items[0]).toEqual({
      id: "aaaaaaaaaaa",
      videoId: "aaaaaaaaaaa",
      title: "A",
      subtitle: "Chan A • 2:00",
      thumbnailUrl: "https://img/aaaaaaaaaaa.jpg",
      kind: "video",
    });
    expect(sections[3].items[0].id).toBe("ddddddddddd");
  });

  test("fetchWatchLater browses VLWL and collects tracks", async () => {
    const browseIds: string[] = [];
    setInnerTubeTransport(async (endpoint, body) => {
      expect(endpoint).toBe("browse");
      browseIds.push(String(body.browseId));
      return {
        contents: {
          sectionListRenderer: {
            contents: [
              {
                musicShelfRenderer: {
                  contents: [
                    responsiveSong("BddP6PYo2gs", "Kesariya", "Arijit Singh • 4:28"),
                  ],
                },
              },
            ],
          },
        },
      };
    });

    const tracks = await fetchWatchLater();
    expect(browseIds).toEqual(["VLWL"]);
    expect(tracks).toHaveLength(1);
    expect(tracks[0]).toMatchObject({
      videoId: "BddP6PYo2gs",
      title: "Kesariya",
      artist: "Arijit Singh",
      durationText: "4:28",
      durationMs: 268_000,
    });
  });

  test("fetchLikedSongsRaw and fetchLibraryPlaylistsRaw keep their FEmusic browse IDs intact", async () => {
    const browseIds: string[] = [];
    setInnerTubeTransport(async (endpoint, body) => {
      expect(endpoint).toBe("browse");
      const browseId = String(body.browseId);
      browseIds.push(browseId);
      if (browseId === "FEmusic_liked_videos") {
        return {
          contents: {
            sectionListRenderer: {
              contents: [
                {
                  musicShelfRenderer: {
                    contents: [
                      responsiveSong("BddP6PYo2gs", "Kesariya", "Arijit Singh • 4:28"),
                    ],
                  },
                },
              ],
            },
          },
        };
      }
      if (browseId === "FEmusic_liked_playlists") {
        return {
          contents: {
            sectionListRenderer: {
              contents: [
                {
                  musicShelfRenderer: {
                    contents: [twoRowItem("VLPL1234567890", "Road Trip", "Playlist")],
                  },
                },
              ],
            },
          },
        };
      }
      throw new Error("unexpected browseId");
    });

    const songs = await fetchLikedSongsRaw();
    const playlists = await fetchLibraryPlaylistsRaw();
    expect(browseIds).toEqual(["FEmusic_liked_videos", "FEmusic_liked_playlists"]);
    expect(songs).toHaveLength(1);
    expect(songs[0].videoId).toBe("BddP6PYo2gs");
    expect(playlists).toEqual([
      {
        browseId: "VLPL1234567890",
        kind: "playlist",
        title: "Road Trip",
        subtitle: "Playlist",
        artworkUrl: "https://img/pl.jpg",
      },
    ]);
  });

  test("setActiveOnBehalfOfUser trims, rejects control chars/overlong/secrets, and resets to null", () => {
    expect(getActiveOnBehalfOfUser()).toBeNull();

    setActiveOnBehalfOfUser("  brand-page-123  ");
    expect(getActiveOnBehalfOfUser()).toBe("brand-page-123");

    setActiveOnBehalfOfUser("bad\nvalue");
    expect(getActiveOnBehalfOfUser()).toBeNull();

    setActiveOnBehalfOfUser("bad\u0000value");
    expect(getActiveOnBehalfOfUser()).toBeNull();

    setActiveOnBehalfOfUser("bad\u007fvalue");
    expect(getActiveOnBehalfOfUser()).toBeNull();

    setActiveOnBehalfOfUser("   ");
    expect(getActiveOnBehalfOfUser()).toBeNull();

    setActiveOnBehalfOfUser("x".repeat(256));
    expect(getActiveOnBehalfOfUser()).toBe("x".repeat(256));

    setActiveOnBehalfOfUser("x".repeat(257));
    expect(getActiveOnBehalfOfUser()).toBeNull();

    setActiveOnBehalfOfUser("SAPISID=RAW_COOKIE_SECRET");
    expect(getActiveOnBehalfOfUser()).toBeNull();

    setActiveOnBehalfOfUser("Cookie: __Secure-3PAPISID=SECRET");
    expect(getActiveOnBehalfOfUser()).toBeNull();

    setActiveOnBehalfOfUser("brand-page-123");
    setActiveOnBehalfOfUser(null);
    expect(getActiveOnBehalfOfUser()).toBeNull();
  });

  test("active brand account injects context.user.onBehalfOfUser and X-Goog-PageId on auth-routed calls", async () => {
    const calls: Array<{
      endpoint: string;
      body: Record<string, unknown>;
      headers?: Record<string, string>;
    }> = [];
    setInnerTubeTransport(async (endpoint, body, _signal, headers) => {
      calls.push({ endpoint, body, headers });
      return {};
    });
    setActiveOnBehalfOfUser("brand-page-123");

    await fetchLikedSongsRaw();
    await setRemoteLikeStatus("dQw4w9WgXcQ", true);

    expect(calls.map((c) => c.endpoint)).toEqual(["browse", "like/like"]);
    for (const call of calls) {
      const context = call.body.context as {
        client: { clientName: string };
        user?: { onBehalfOfUser?: string };
      };
      expect(context.client.clientName).toBe("WEB_REMIX");
      expect(context.user?.onBehalfOfUser).toBe("brand-page-123");
      expect(call.headers?.["X-Goog-PageId"]).toBe("brand-page-123");
      const pageIdKeys = Object.keys(call.headers ?? {}).filter(
        (key) => key.toLowerCase() === "x-goog-pageid"
      );
      expect(pageIdKeys).toEqual(["X-Goog-PageId"]);
    }

    calls.length = 0;
    setActiveOnBehalfOfUser(null);
    await fetchLikedSongsRaw();
    expect(calls[0].body.context).toEqual({
      client: expect.objectContaining({ clientName: "WEB_REMIX" }),
    });
    expect(calls[0].headers).toBeUndefined();
  });

  test("anonymous fallback fetch never receives onBehalfOfUser or X-Goog-PageId", async () => {
    const anonymousCalls: Array<{ url: string; init?: RequestInit }> = [];
    globalThis.fetch = (async (input, init) => {
      anonymousCalls.push({ url: String(input), init });
      return jsonResponse({});
    }) as typeof fetch;

    let transportBody: Record<string, unknown> | undefined;
    setInnerTubeTransport(async (_endpoint, body) => {
      transportBody = body;
      throw new Error("InnerTube browse failed: HTTP 401");
    });
    setActiveOnBehalfOfUser("brand-page-123");

    await fetchLikedSongsRaw();

    const transportContext = transportBody?.context as
      | { user?: { onBehalfOfUser?: string } }
      | undefined;
    expect(transportContext?.user?.onBehalfOfUser).toBe("brand-page-123");

    expect(anonymousCalls).toHaveLength(1);
    expect(anonymousCalls[0].url).toBe("https://music.youtube.com/youtubei/v1/browse");
    const rawBody = String(anonymousCalls[0].init?.body ?? "{}");
    expect(rawBody).not.toContain("brand-page-123");
    expect(rawBody).not.toContain("onBehalfOfUser");
    const body = JSON.parse(rawBody) as { context: { user?: unknown } };
    expect(body.context.user).toBeUndefined();
    const headers = (anonymousCalls[0].init?.headers ?? {}) as Record<string, string>;
    expect(
      Object.keys(headers).some((key) => key.toLowerCase() === "x-goog-pageid")
    ).toBe(false);
    expect(JSON.stringify(headers)).not.toContain("brand-page-123");
  });

  test("transport errors on auth-routed writes are sanitized while brand account is active", async () => {
    let fetchCalled = false;
    globalThis.fetch = (async () => {
      fetchCalled = true;
      return jsonResponse({});
    }) as typeof fetch;
    setInnerTubeTransport(async () => {
      throw new Error("upstream failed SAPISID=RAWSECRET Cookie: __Secure-3PAPISID=COOKIESECRET");
    });
    setActiveOnBehalfOfUser("brand-page-123");

    let caught: unknown;
    try {
      await setRemoteLikeStatus("dQw4w9WgXcQ", true);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(Error);
    const message = (caught as Error).message;
    expect(message).not.toContain("RAWSECRET");
    expect(message).not.toContain("COOKIESECRET");
    expect(fetchCalled).toBe(false);
  });
});

describe("Wave 3 lane 4: personalized merge, dedup, and channel-scoped caches", () => {
  const responsiveSong = (videoId: string, title: string, meta: string) => ({
    musicResponsiveListItemRenderer: {
      playlistItemData: { videoId },
      flexColumns: [
        {
          musicResponsiveListItemFlexColumnRenderer: {
            text: { runs: [{ text: title }] },
          },
        },
        {
          musicResponsiveListItemFlexColumnRenderer: {
            text: { runs: [{ text: meta }] },
          },
        },
      ],
    },
  });

  const twoRowItem = (browseId: string, title: string, subtitle: string) => ({
    musicTwoRowItemRenderer: {
      title: { runs: [{ text: title }] },
      subtitle: { runs: [{ text: subtitle }] },
      navigationEndpoint: { browseEndpoint: { browseId } },
      thumbnailRenderer: {
        musicThumbnailRenderer: {
          thumbnail: {
            thumbnails: [{ url: "https://img/pl.jpg", width: 544, height: 544 }],
          },
        },
      },
    },
  });

  test("mergeTracksWithLocal tags source youtube|local, dedupes by videoId, and backfills missing metadata", () => {
    const merged = mergeTracksWithLocal(
      [
        {
          videoId: "BddP6PYo2gs",
          title: "Kesariya",
          artist: "",
          album: "",
          durationText: "",
          durationMs: 0,
          thumbnailUrl: "",
        },
        {
          videoId: "BddP6PYo2gs",
          title: "Duplicate remote",
          artist: "Other",
          album: "",
          durationText: "4:00",
          durationMs: 240_000,
          thumbnailUrl: "",
        },
      ],
      [
        {
          videoId: "BddP6PYo2gs",
          title: "Kesariya Local",
          artist: "Arijit Singh",
          album: "Brahmastra",
          durationText: "4:28",
          durationMs: 268_000,
          thumbnailUrl: "https://img/local.jpg",
        },
        {
          videoId: "NJAv_7lHUIU",
          title: "Local Only",
          artist: "Artist B",
          album: "",
          durationText: "3:12",
          durationMs: 192_000,
          thumbnailUrl: "",
        },
        {
          videoId: "NJAv_7lHUIU",
          title: "Local Duplicate",
          artist: "Artist B",
          album: "",
          durationText: "3:12",
          durationMs: 192_000,
          thumbnailUrl: "",
        },
      ]
    );

    expect(merged).toEqual([
      {
        videoId: "BddP6PYo2gs",
        title: "Kesariya",
        artist: "Arijit Singh",
        album: "Brahmastra",
        durationText: "4:28",
        durationMs: 268_000,
        thumbnailUrl: "https://img/local.jpg",
        source: "youtube",
      },
      {
        videoId: "NJAv_7lHUIU",
        title: "Local Only",
        artist: "Artist B",
        album: "",
        durationText: "3:12",
        durationMs: 192_000,
        thumbnailUrl: "",
        source: "local",
      },
    ]);
  });

  test("mergePlaylistsWithLocal normalizes VL prefix and dedupes by playlistId", () => {
    const merged = mergePlaylistsWithLocal(
      [
        {
          browseId: "VLPL1234567890",
          kind: "playlist",
          title: "Road Trip",
          subtitle: "",
          artworkUrl: "",
        },
      ],
      [
        {
          browseId: "PL1234567890",
          playlistId: "PL1234567890",
          kind: "playlist",
          title: "Road Trip Local",
          subtitle: "Saved locally",
          artworkUrl: "https://img/road.jpg",
        },
        {
          browseId: "PLLOCAL00001",
          kind: "playlist",
          title: "Offline Mix",
          subtitle: "Local playlist",
          artworkUrl: "",
        },
      ]
    );

    expect(merged).toEqual([
      {
        browseId: "VLPL1234567890",
        playlistId: "PL1234567890",
        kind: "playlist",
        title: "Road Trip",
        subtitle: "Saved locally",
        artworkUrl: "https://img/road.jpg",
        source: "youtube",
      },
      {
        browseId: "PLLOCAL00001",
        playlistId: "PLLOCAL00001",
        kind: "playlist",
        title: "Offline Mix",
        subtitle: "Local playlist",
        artworkUrl: "",
        source: "local",
      },
    ]);
  });

  test("mergeExploreSectionsWithLocal merges matching titles case-insensitively and preserves local items", () => {
    const merged = mergeExploreSectionsWithLocal(
      [
        {
          title: "Quick Picks",
          items: [
            {
              id: "BddP6PYo2gs",
              videoId: "BddP6PYo2gs",
              title: "Kesariya",
              subtitle: "",
              thumbnailUrl: "",
              kind: "song",
            },
          ],
        },
      ],
      [
        {
          title: "quick picks",
          items: [
            {
              id: "BddP6PYo2gs",
              videoId: "BddP6PYo2gs",
              title: "Kesariya Local",
              subtitle: "Arijit Singh",
              thumbnailUrl: "https://img/k.jpg",
              kind: "song",
            },
            {
              id: "NJAv_7lHUIU",
              videoId: "NJAv_7lHUIU",
              title: "Local Pick",
              subtitle: "Singer",
              thumbnailUrl: "",
              kind: "song",
            },
          ],
        },
        {
          title: "Offline Vault",
          items: [
            {
              id: "PLLOCAL999",
              browseId: "PLLOCAL999",
              title: "Local Vault",
              subtitle: "Playlist",
              thumbnailUrl: "",
              kind: "playlist",
            },
          ],
        },
      ]
    );

    expect(merged).toEqual([
      {
        title: "Quick Picks",
        items: [
          {
            id: "BddP6PYo2gs",
            videoId: "BddP6PYo2gs",
            title: "Kesariya",
            subtitle: "Arijit Singh",
            thumbnailUrl: "https://img/k.jpg",
            kind: "song",
            source: "youtube",
          },
          {
            id: "NJAv_7lHUIU",
            videoId: "NJAv_7lHUIU",
            title: "Local Pick",
            subtitle: "Singer",
            thumbnailUrl: "",
            kind: "song",
            source: "local",
          },
        ],
      },
      {
        title: "Offline Vault",
        items: [
          {
            id: "PLLOCAL999",
            browseId: "PLLOCAL999",
            title: "Local Vault",
            subtitle: "Playlist",
            thumbnailUrl: "",
            kind: "playlist",
            source: "local",
          },
        ],
      },
    ]);
  });

  test("syncPersonalizedFeeds fetches all 6 browse IDs, merges with local SQLite rows, and redacts partial errors", async () => {
    const browseIds: string[] = [];
    setActiveOnBehalfOfUser("brand-alpha");
    setInnerTubeTransport(async (endpoint, body) => {
      expect(endpoint).toBe("browse");
      const browseId = String(body.browseId);
      browseIds.push(browseId);

      if (browseId === PERSONALIZED_FEED_BROWSE_IDS.home) {
        return {
          contents: {
            sectionListRenderer: {
              contents: [
                {
                  musicCarouselShelfRenderer: {
                    header: {
                      musicCarouselShelfBasicHeaderRenderer: {
                        title: { runs: [{ text: "Listen again" }] },
                      },
                    },
                    contents: [twoRowItem("VLPLHOME1", "Home Mix", "Playlist")],
                  },
                },
              ],
            },
          },
        };
      }
      if (browseId === PERSONALIZED_FEED_BROWSE_IDS.subscriptions) {
        throw new Error("subs failed SAPISID=SUPERSECRET Cookie: __Secure-3PAPISID=LEAKED");
      }
      if (browseId === PERSONALIZED_FEED_BROWSE_IDS.history) {
        return {
          contents: {
            sectionListRenderer: {
              contents: [
                {
                  musicShelfRenderer: {
                    contents: [responsiveSong("BddP6PYo2gs", "Kesariya", "Arijit Singh • 4:28")],
                  },
                },
              ],
            },
          },
        };
      }
      if (browseId === PERSONALIZED_FEED_BROWSE_IDS.likes) {
        return {
          contents: {
            sectionListRenderer: {
              contents: [
                {
                  musicShelfRenderer: {
                    contents: [responsiveSong("dQw4w9WgXcQ", "Never Gonna", "Rick Astley • 3:33")],
                  },
                },
              ],
            },
          },
        };
      }
      if (browseId === PERSONALIZED_FEED_BROWSE_IDS.watch_later) {
        return {
          contents: {
            sectionListRenderer: {
              contents: [
                {
                  musicShelfRenderer: {
                    contents: [responsiveSong("NJAv_7lHUIU", "Watch Later Song", "Artist • 3:12")],
                  },
                },
              ],
            },
          },
        };
      }
      if (browseId === PERSONALIZED_FEED_BROWSE_IDS.playlists) {
        return {
          contents: {
            sectionListRenderer: {
              contents: [
                {
                  musicShelfRenderer: {
                    contents: [twoRowItem("VLPL1234567890", "Road Trip", "Playlist")],
                  },
                },
              ],
            },
          },
        };
      }
      return {};
    });

    const bundle = await syncPersonalizedFeeds({
      local: {
        home: [
          {
            title: "Listen again",
            items: [
              {
                id: "PLHOME1",
                browseId: "PLHOME1",
                title: "Home Mix Local",
                subtitle: "Local",
                thumbnailUrl: "",
                kind: "playlist",
              },
              {
                id: "PLLOCALHOME",
                browseId: "PLLOCALHOME",
                title: "Local Home Item",
                subtitle: "Local",
                thumbnailUrl: "",
                kind: "playlist",
              },
            ],
          },
        ],
        history: [
          {
            videoId: "BddP6PYo2gs",
            title: "Kesariya Local",
            artist: "Arijit Singh",
            album: "Brahmastra",
            durationText: "4:28",
            durationMs: 268_000,
            thumbnailUrl: "",
          },
          {
            videoId: "LOCALHIST01",
            title: "Local History",
            artist: "Local Artist",
            album: "",
            durationText: "2:00",
            durationMs: 120_000,
            thumbnailUrl: "",
          },
        ],
        playlists: [
          {
            browseId: "PL1234567890",
            kind: "playlist",
            title: "Road Trip Dup",
            subtitle: "",
            artworkUrl: "",
          },
          {
            browseId: "PLLOCAL99",
            kind: "playlist",
            title: "Local Saved",
            subtitle: "Offline",
            artworkUrl: "",
          },
        ],
      },
    });

    expect(browseIds).toEqual([
      "FEmusic_home",
      "FEsubscriptions",
      "FEhistory",
      "FEmusic_liked_videos",
      "VLWL",
      "FEmusic_liked_playlists",
    ]);
    expect(bundle.home[0].items.map((i) => i.source)).toEqual(["youtube", "local"]);
    expect(bundle.history.map((t) => [t.videoId, t.source])).toEqual([
      ["BddP6PYo2gs", "youtube"],
      ["LOCALHIST01", "local"],
    ]);
    expect(bundle.likes.map((t) => [t.videoId, t.source])).toEqual([["dQw4w9WgXcQ", "youtube"]]);
    expect(bundle.watch_later.map((t) => [t.videoId, t.source])).toEqual([["NJAv_7lHUIU", "youtube"]]);
    expect(bundle.playlists.map((p) => [p.playlistId, p.source])).toEqual([
      ["PL1234567890", "youtube"],
      ["PLLOCAL99", "local"],
    ]);

    expect(bundle.status.channelId).toBe("brand-alpha");
    expect(bundle.status.feeds.home.live).toBe(true);
    expect(bundle.status.feeds.history.live).toBe(true);
    expect(bundle.status.feeds.likes.live).toBe(true);
    expect(bundle.status.feeds.watch_later.live).toBe(true);
    expect(bundle.status.feeds.playlists.live).toBe(true);
    expect(bundle.status.feeds.subscriptions.live).toBe(false);
    expect(bundle.status.feeds.subscriptions.error).toBeDefined();
    expect(bundle.status.feeds.subscriptions.error).not.toContain("SUPERSECRET");
    expect(bundle.status.feeds.subscriptions.error).not.toContain("LEAKED");
  });

  test("switching Brand Account clears stale personalized caches and ignores in-flight stale responses", async () => {
    let resolveAlpha!: (value: Record<string, unknown>) => void;
    setActiveOnBehalfOfUser("brand-alpha");
    setInnerTubeTransport(async () => ({
      contents: {
        sectionListRenderer: {
          contents: [
            {
              musicShelfRenderer: {
                contents: [responsiveSong("BddP6PYo2gs", "Alpha Like", "Artist • 3:00")],
              },
            },
          ],
        },
      },
    }));

    await fetchLikedSongsRaw();
    expect(getPersonalizedFeedCache("likes")).toHaveLength(1);
    expect(getPersonalizedFeedStatus().feeds.likes.live).toBe(true);

    // Switching Brand Account A -> B wipes caches immediately.
    setActiveOnBehalfOfUser("brand-beta");
    expect(getPersonalizedFeedCache("likes")).toBeUndefined();
    expect(getPersonalizedFeedStatus().channelId).toBe("brand-beta");
    expect(getPersonalizedFeedStatus().lastSyncMs).toBeNull();
    expect(getPersonalizedFeedStatus().feeds.likes).toEqual({
      key: "likes",
      live: false,
      lastSyncMs: null,
      itemCount: 0,
    });

    // Simulate in-flight request from brand-beta that resolves after switching to brand-gamma.
    setInnerTubeTransport(
      async () =>
        new Promise<Record<string, unknown>>((resolve) => {
          resolveAlpha = resolve;
        })
    );
    const stalePromise = fetchWatchLater();
    setActiveOnBehalfOfUser("brand-gamma");
    resolveAlpha({
      contents: {
        sectionListRenderer: {
          contents: [
            {
              musicShelfRenderer: {
                contents: [responsiveSong("dQw4w9WgXcQ", "Stale Beta", "Artist • 3:33")],
              },
            },
          ],
        },
      },
    });
    await stalePromise;

    expect(getPersonalizedFeedCache("watch_later")).toBeUndefined();
    expect(getPersonalizedFeedStatus().feeds.watch_later.live).toBe(false);
    expect(getPersonalizedFeedStatus().channelId).toBe("brand-gamma");
  });
});

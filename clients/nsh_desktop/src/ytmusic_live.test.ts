import { afterEach, describe, expect, test } from "bun:test";
import {
  ONE_MIB_BYTES,
  authGatedMessage,
  fetchExploreYouTubeMusic,
  fetchStreamInfo,
  fetchSyncedLyrics,
  fetchUpNextQueue,
  isOneMibGateError,
  parseLrcToLines,
  redactSensitive,
  searchYouTubeMusic,
} from "./ytmusic_live";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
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

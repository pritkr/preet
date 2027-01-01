import { describe, expect, it, mock } from "bun:test";
import type { CollectionRef, Track } from "../model/player_model";
import {
  CATALOG_CACHE_MAX_ENTRIES,
  CatalogError,
  COLLECTION_CACHE_TTL_MS,
  createCatalogApi,
  HOME_CACHE_TTL_MS,
  SEARCH_CACHE_TTL_MS,
} from "./catalog";
import { SwrCache } from "./swr_cache";
import {
  clearBrowseCache,
  fetchCollectionDetail,
  inferCollectionKind,
  isPodcastBrowseId,
  parseCollectionBrowse,
  type CollectionDetail,
} from "./browse";
import type {
  YtMusicCollectionMatch,
  YtMusicSearchBundle,
  YtMusicStreamInfo,
  YtMusicTrack,
} from "../ytmusic_live";

const sampleTrack = (videoId: string): Track => ({
  videoId,
  title: "Title " + videoId,
  artist: "Artist",
  durationSec: 180,
});

async function captureCatalogError(run: () => Promise<unknown>): Promise<CatalogError> {
  try {
    await run();
  } catch (err) {
    expect(err).toBeInstanceOf(CatalogError);
    return err as CatalogError;
  }
  throw new Error("expected rejection");
}

describe("catalog_api", () => {
  it("fetchHome maps homogeneous sections to tracks or album collections", async () => {
    const seenSignals: Array<AbortSignal | undefined> = [];
    const catalog = createCatalogApi({
      fetchHomeRaw: async (signal?: AbortSignal) => {
        seenSignals.push(signal);
        return {
          sections: [
            {
              title: "Quick picks",
              items: [
                {
                  id: "s1",
                  videoId: "vid1",
                  title: "Song One",
                  subtitle: "Artist One",
                  thumbnailUrl: "https://img.example/1.jpg",
                  kind: "song",
                },
                {
                  id: "s2",
                  browseId: "MPREb_1",
                  title: "Album One",
                  subtitle: "Artist",
                  thumbnailUrl: "https://img.example/a.jpg",
                  kind: "album",
                },
              ],
            },
            {
              title: "Albums",
              items: [
                {
                  id: "a1",
                  browseId: "MPREb_2",
                  title: "Album Two",
                  subtitle: "Sub",
                  thumbnailUrl: "https://img.example/2.jpg",
                  kind: "album",
                },
                {
                  id: "m1",
                  browseId: "FEmusic_moods",
                  title: "Mood",
                  subtitle: "",
                  thumbnailUrl: "",
                  kind: "mood",
                },
              ],
            },
            {
              title: "",
              items: [
                {
                  id: "s3",
                  videoId: "vid3",
                  title: "Song Three",
                  subtitle: "",
                  thumbnailUrl: "not-a-url",
                  kind: "video",
                },
              ],
            },
          ],
        };
      },
    });
    const controller = new AbortController();
    const sections = await catalog.fetchHome(controller.signal);
    expect(seenSignals).toEqual([controller.signal]);
    expect(sections).toHaveLength(4);
    expect(sections[0]).toMatchObject({ id: "home-0-tracks", title: "Quick picks", kind: "tracks" });
    expect(sections[0]?.items).toEqual([
      {
        videoId: "vid1",
        title: "Song One",
        artist: "Artist One",
        artworkUrl: "https://img.example/1.jpg",
      },
    ]);
    // Mixed section: collections are split out with a disambiguated heading.
    expect(sections[1]).toEqual({
      id: "home-1-albums",
      title: "Quick picks · Collections",
      kind: "albums",
      items: [
        {
          browseId: "MPREb_1",
          kind: "album",
          title: "Album One",
          subtitle: "Artist",
          artworkUrl: "https://img.example/a.jpg",
        },
      ],
    });
    expect(sections[2]).toEqual({
      id: "home-2-albums",
      title: "Albums",
      kind: "albums",
      items: [
        {
          browseId: "MPREb_2",
          kind: "album",
          title: "Album Two",
          subtitle: "Sub",
          artworkUrl: "https://img.example/2.jpg",
        },
      ],
    });
    expect(sections[3]).toEqual({
      id: "home-3-tracks",
      title: "Featured",
      kind: "tracks",
      items: [{ videoId: "vid3", title: "Song Three", artist: "Unknown Artist" }],
    });
    expect(new Set(sections.map((section) => section.id)).size).toBe(sections.length);
    expect(new Set(sections.map((section) => section.title)).size).toBe(sections.length);
  });

  it("fetchHome keeps podcast shows as playlist collections even when mixed with tracks", async () => {
    const catalog = createCatalogApi({
      fetchHomeRaw: async () => ({
        sections: [
          {
            title: "Shows",
            items: [
              {
                id: "MPSPPshow1",
                browseId: "MPSPPshow1",
                title: "Podcast Show",
                subtitle: "Podcast",
                thumbnailUrl: "https://img.example/show.jpg",
                kind: "artist",
              },
              {
                id: "s1",
                videoId: "vid1",
                title: "Song One",
                subtitle: "Artist One",
                thumbnailUrl: "https://img.example/1.jpg",
                kind: "song",
              },
            ],
          },
        ],
      }),
    });
    const sections = await catalog.fetchHome();
    expect(sections).toHaveLength(2);
    expect(sections[0]).toEqual({
      id: "home-0-tracks",
      title: "Shows",
      kind: "tracks",
      items: [
        {
          videoId: "vid1",
          title: "Song One",
          artist: "Artist One",
          artworkUrl: "https://img.example/1.jpg",
        },
      ],
    });
    expect(sections[1]).toEqual({
      id: "home-1-albums",
      title: "Shows · Collections",
      kind: "albums",
      items: [
        {
          browseId: "MPSPPshow1",
          kind: "playlist",
          title: "Podcast Show",
          subtitle: "Podcast",
          artworkUrl: "https://img.example/show.jpg",
        },
      ],
    });
  });

  it("search maps songs/albums/artists, forwards signals, and maps abort/offline errors", async () => {
    const calls: Array<{ query: string; signal?: AbortSignal }> = [];
    const catalog = createCatalogApi({
      searchRaw: async (query: string, signal?: AbortSignal) => {
        calls.push({ query, signal });
        return {
          tracks: [
            {
              videoId: "sv1",
              title: "Found",
              artist: "Art",
              album: "Alb",
              durationText: "3:00",
              durationMs: 180000,
              thumbnailUrl: "https://img.example/f.jpg",
            },
          ],
          albums: [
            {
              browseId: "MPREb_9",
              kind: "album" as const,
              title: "Alb9",
              subtitle: "Sub",
              artworkUrl: "https://img.example/9.jpg",
            },
          ],
          artists: [
            { browseId: "UC123", kind: "artist" as const, title: "Artist9", subtitle: "Sub", artworkUrl: "" },
          ],
        };
      },
    });
    const controller = new AbortController();
    const results = await catalog.search("  query  ", controller.signal);
    expect(calls).toEqual([{ query: "query", signal: controller.signal }]);
    expect(results).toEqual({
      query: "query",
      songs: [
        {
          videoId: "sv1",
          title: "Found",
          artist: "Art",
          album: "Alb",
          durationSec: 180,
          artworkUrl: "https://img.example/f.jpg",
        },
      ],
      albums: [
        {
          browseId: "MPREb_9",
          kind: "album",
          title: "Alb9",
          subtitle: "Sub",
          artworkUrl: "https://img.example/9.jpg",
        },
      ],
      artists: [{ browseId: "UC123", kind: "artist", title: "Artist9", subtitle: "Sub" }],
    });

    const empty = await catalog.search("   ");
    expect(empty).toEqual({ query: "", songs: [], albums: [], artists: [] });
    expect(calls).toHaveLength(1);

    const aborted = createCatalogApi({
      searchRaw: async () => {
        const err = new Error("cancelled");
        err.name = "AbortError";
        throw err;
      },
    });
    expect((await captureCatalogError(() => aborted.search("x"))).code).toBe("aborted");

    const offline = createCatalogApi({
      searchRaw: async () => {
        throw new Error("fetch failed");
      },
    });
    const offlineErr = await captureCatalogError(() => offline.search("x"));
    expect(offlineErr.code).toBe("offline");
    expect(offlineErr.message).toBe("You're offline. Check your connection.");
  });

  it("fetchCollection maps browse details, ref metadata, and failure modes", async () => {
    const calls: Array<{ browseId: string; signal?: AbortSignal }> = [];
    const catalog = createCatalogApi({
      fetchCollectionRaw: async (browseId: string, signal?: AbortSignal) => {
        calls.push({ browseId, signal });
        return {
          browseId,
          kind: "playlist" as const,
          title: "My Mix",
          subtitle: "Mix Sub",
          description: "A description",
          thumbnailUrl: "https://img.example/mix.jpg",
          tracks: [
            {
              videoId: "c1",
              title: "Track 1",
              artist: "A1",
              album: "Al",
              thumbnailUrl: "https://img.example/c1.jpg",
              durationMs: 61000,
              durationText: "1:01",
              index: 0,
              artistBrowseId: "UC1",
              albumBrowseId: "MPREb_1",
            },
          ],
          related: [],
        };
      },
    });
    const controller = new AbortController();
    const ref: CollectionRef = {
      browseId: " VLPL123 ",
      kind: "playlist",
      title: "Fallback",
      artworkUrl: "https://img.example/f.jpg",
    };
    const detail = await catalog.fetchCollection(ref, controller.signal);
    expect(calls).toEqual([{ browseId: "VLPL123", signal: controller.signal }]);
    expect(detail.ref).toEqual({
      browseId: "VLPL123",
      kind: "playlist",
      title: "My Mix",
      subtitle: "Mix Sub",
      artworkUrl: "https://img.example/mix.jpg",
    });
    expect(detail.description).toBe("A description");
    expect(detail.tracks).toEqual([
      {
        videoId: "c1",
        title: "Track 1",
        artist: "A1",
        album: "Al",
        durationSec: 61,
        artworkUrl: "https://img.example/c1.jpg",
        artistId: "UC1",
        albumId: "MPREb_1",
      },
    ]);

    const nullCatalog = createCatalogApi({
      fetchCollectionRaw: async () => null,
    });
    const nullErr = await captureCatalogError(() =>
      nullCatalog.fetchCollection({ browseId: "MPREb_x", kind: "album", title: "X" })
    );
    expect(nullErr.code).toBe("collection_failed");
    expect(nullErr.message).toBe("Couldn't load this collection.");

    await expect(
      catalog.fetchCollection({ browseId: "   ", kind: "album", title: "X" })
    ).rejects.toBeInstanceOf(CatalogError);

    const abortedController = new AbortController();
    abortedController.abort();
    const abortedErr = await captureCatalogError(() =>
      catalog.fetchCollection({ browseId: "MPREb_x", kind: "album", title: "X" }, abortedController.signal)
    );
    expect(abortedErr.code).toBe("aborted");
  });

  it("classifies podcast browseIds and fetches podcast episodes without VL prefix", async () => {
    expect(isPodcastBrowseId("MPSPabc123")).toBe(true);
    expect(isPodcastBrowseId("MPSPPshow1")).toBe(true);
    expect(isPodcastBrowseId("MPSP")).toBe(false);
    expect(isPodcastBrowseId("MPREb_album01")).toBe(false);
    expect(isPodcastBrowseId("PL12345")).toBe(false);
    expect(inferCollectionKind("MPSPabc123")).toBe("playlist");
    expect(inferCollectionKind("MPSPPshow1")).toBe("playlist");

    const episodeRow = (
      videoId: string,
      title: string,
      artist: string,
      artistBrowseId: string,
      album: string,
      albumBrowseId: string,
      duration: string
    ) => ({
      musicResponsiveListItemRenderer: {
        playlistItemData: { videoId },
        flexColumns: [
          {
            musicResponsiveListItemFlexColumnRenderer: {
              text: {
                runs: [
                  {
                    text: title,
                    navigationEndpoint: { watchEndpoint: { videoId } },
                  },
                ],
              },
            },
          },
          {
            musicResponsiveListItemFlexColumnRenderer: {
              text: {
                runs: [
                  {
                    text: artist,
                    navigationEndpoint: { browseEndpoint: { browseId: artistBrowseId } },
                  },
                  { text: " • " },
                  {
                    text: album,
                    navigationEndpoint: { browseEndpoint: { browseId: albumBrowseId } },
                  },
                  { text: " • " },
                  { text: duration },
                ],
              },
            },
          },
        ],
      },
    });

    const podcastFixture = {
      header: {
        musicDetailHeaderRenderer: {
          title: { simpleText: "The Geet Podcast" },
          subtitle: { simpleText: "Podcast" },
          secondSubtitle: { simpleText: "2 episodes • 51 minutes" },
          description: { simpleText: "Conversations about Indian music." },
          thumbnail: {
            musicThumbnailRenderer: {
              thumbnail: {
                thumbnails: [
                  { url: "https://img.example/show.jpg", width: 544, height: 544 },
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
                            episodeRow(
                              "episode0001",
                              "Episode 1: Beginnings",
                              "The Geet Podcast",
                              "UCshow000001",
                              "Season 1",
                              "MPREb_season1",
                              "42:10"
                            ),
                            episodeRow(
                              "episode0002",
                              "Episode 2: Ragas",
                              "The Geet Podcast",
                              "UCshow000001",
                              "Season 1",
                              "MPREb_season1",
                              "1:02:03"
                            ),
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

    const parsed = parseCollectionBrowse("MPSPPshow1", podcastFixture);
    expect(parsed?.kind).toBe("playlist");
    expect(parsed?.isPodcast).toBe(true);
    expect(parsed?.trackCountLabel).toBe("2 episodes");
    expect(parsed?.totalDurationSec).toBe(2530 + 3723);
    expect(parsed?.tracks).toHaveLength(2);
    expect(parseCollectionBrowse("PLpodcast01", podcastFixture)?.isPodcast).toBe(true);

    const catalog = createCatalogApi({
      fetchCollectionRaw: async (browseId: string) => parseCollectionBrowse(browseId, podcastFixture),
    });
    const detail = await catalog.fetchCollection({
      browseId: "MPSPPshow1",
      kind: "playlist",
      title: "Fallback",
    });
    expect(detail.ref).toEqual({
      browseId: "MPSPPshow1",
      kind: "playlist",
      title: "The Geet Podcast",
      subtitle: "Podcast",
      artworkUrl: "https://img.example/show.jpg",
    });
    expect(detail.description).toBe("Conversations about Indian music.");
    expect(detail.tracks).toEqual([
      {
        videoId: "episode0001",
        title: "Episode 1: Beginnings",
        artist: "The Geet Podcast",
        album: "Season 1",
        durationSec: 2530,
        artworkUrl: "https://img.example/show.jpg",
        artistId: "UCshow000001",
        albumId: "MPREb_season1",
      },
      {
        videoId: "episode0002",
        title: "Episode 2: Ragas",
        artist: "The Geet Podcast",
        album: "Season 1",
        durationSec: 3723,
        artworkUrl: "https://img.example/show.jpg",
        artistId: "UCshow000001",
        albumId: "MPREb_season1",
      },
    ]);

    // Podcast browse requests must not receive a VL prefix.
    const originalFetch = globalThis.fetch;
    let capturedBrowseId = "";
    globalThis.fetch = mock(async (_input: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      capturedBrowseId = String(body.browseId ?? "");
      return new Response(JSON.stringify(podcastFixture), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;
    try {
      const fetched = await fetchCollectionDetail("MPSPPshow1");
      expect(capturedBrowseId).toBe("MPSPPshow1");
      expect(fetched?.isPodcast).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("fetchUpNext maps tracks and degrades to an empty list on failure", async () => {
    const calls: Array<{ videoId: string; signal?: AbortSignal }> = [];
    const catalog = createCatalogApi({
      fetchUpNextRaw: async (videoId: string, signal?: AbortSignal) => {
        calls.push({ videoId, signal });
        return [
          {
            videoId: "u1",
            title: "Up Next",
            artist: "Artist",
            album: "Album",
            durationText: "2:03",
            durationMs: 123000,
            thumbnailUrl: "https://img.example/u1.jpg",
          },
        ];
      },
    });
    const controller = new AbortController();
    const upNext = await catalog.fetchUpNext("vid0", controller.signal);
    expect(calls).toEqual([{ videoId: "vid0", signal: controller.signal }]);
    expect(upNext).toEqual([
      {
        videoId: "u1",
        title: "Up Next",
        artist: "Artist",
        album: "Album",
        durationSec: 123,
        artworkUrl: "https://img.example/u1.jpg",
      },
    ]);

    const failing = createCatalogApi({
      fetchUpNextRaw: async () => {
        throw new Error("offline");
      },
    });
    expect(await failing.fetchUpNext("vid0")).toEqual([]);
  });

  it("resolveStream prefers direct audio, falls back to HLS, and sanitizes failures", async () => {
    const directInfo = {
      ok: true,
      videoId: "vid1",
      title: "T",
      artist: "A",
      thumbnailUrl: "",
      durationMs: 245000,
      audioUrl: "https://rr1.googlevideo.com/a?x=1",
      mimeType: "audio/webm",
      bitrate: 128000,
      hlsManifestUrl: "",
      clientName: "WEB",
      userAgent: "UA/1.0",
      extraSecret: "nope",
    };
    const direct = createCatalogApi({
      resolveStreamRaw: async () => directInfo,
    });
    const directResolution = await direct.resolveStream("vid1");
    expect(directResolution).toEqual({
      streamUrl: "https://rr1.googlevideo.com/a?x=1",
      durationSec: 245,
      mimeType: "audio/webm",
      headers: { "User-Agent": "UA/1.0" },
    });

    const hlsOnly = createCatalogApi({
      resolveStreamRaw: async () => ({
        ...directInfo,
        audioUrl: "",
        hlsManifestUrl: "https://rr1.googlevideo.com/hls.m3u8",
        mimeType: "",
        durationMs: 0,
        userAgent: "",
      }),
    });
    expect(await hlsOnly.resolveStream("vid1")).toEqual({
      streamUrl: "https://rr1.googlevideo.com/hls.m3u8",
      hlsManifestUrl: "https://rr1.googlevideo.com/hls.m3u8",
      mimeType: "application/vnd.apple.mpegurl",
    });

    const authFail = createCatalogApi({
      resolveStreamRaw: async () => ({ ...directInfo, ok: false, error: "Sign in to confirm you are not a bot" }),
    });
    const authErr = await captureCatalogError(() => authFail.resolveStream("vid1"));
    expect(authErr.code).toBe("auth_required");
    expect(authErr.message).toBe("Sign in to play this track.");

    const genericFail = createCatalogApi({
      resolveStreamRaw: async () => ({
        ...directInfo,
        ok: false,
        error: "Playback failed for https://rr1.googlevideo.com/?sig=TOPSECRET",
      }),
    });
    const genericErr = await captureCatalogError(() => genericFail.resolveStream("vid1"));
    expect(genericErr.code).toBe("stream_failed");
    expect(genericErr.message).toBe("Couldn't play this track.");
    expect(genericErr.message).not.toContain("TOPSECRET");
    expect(genericErr.message).not.toContain("googlevideo");

    const noUrl = createCatalogApi({
      resolveStreamRaw: async () => ({ ...directInfo, audioUrl: "", hlsManifestUrl: "" }),
    });
    expect((await captureCatalogError(() => noUrl.resolveStream("vid1"))).code).toBe("stream_failed");

    const offline = createCatalogApi({
      resolveStreamRaw: async () => {
        throw new Error("fetch failed");
      },
    });
    const offlineErr = await captureCatalogError(() => offline.resolveStream("vid1"));
    expect(offlineErr.code).toBe("offline");
    expect(offlineErr.message).toBe("You're offline. Check your connection.");

    const aborted = createCatalogApi({
      resolveStreamRaw: async () => {
        const err = new Error("aborted");
        err.name = "AbortError";
        throw err;
      },
    });
    expect((await captureCatalogError(() => aborted.resolveStream("vid1"))).code).toBe("aborted");
  });

  it("fetchSearchSuggestions trims input and suggestions, and degrades to [] on blank/error/abort", async () => {
    const calls: Array<{ query: string; signal: AbortSignal | undefined }> = [];
    const catalog = createCatalogApi({
      fetchSearchSuggestionsRaw: async (query: string, signal?: AbortSignal) => {
        calls.push({ query, signal });
        return ["  Kesariya  ", "   ", "Arijit Singh"];
      },
    });
    const controller = new AbortController();
    const suggestions = await catalog.fetchSearchSuggestions("  kes  ", controller.signal);
    expect(calls).toEqual([{ query: "kes", signal: controller.signal }]);
    expect(suggestions).toEqual(["Kesariya", "Arijit Singh"]);

    expect(await catalog.fetchSearchSuggestions("   ")).toEqual([]);
    expect(calls).toHaveLength(1);

    const failing = createCatalogApi({
      fetchSearchSuggestionsRaw: async () => {
        throw new Error("network down");
      },
    });
    expect(await failing.fetchSearchSuggestions("kes")).toEqual([]);

    const abortedController = new AbortController();
    abortedController.abort();
    const aborted = createCatalogApi({
      fetchSearchSuggestionsRaw: async () => {
        throw new Error("should not be called");
      },
    });
    expect(await aborted.fetchSearchSuggestions("kes", abortedController.signal)).toEqual([]);
    expect(await catalog.fetchSearchSuggestions("kes", abortedController.signal)).toEqual([]);
    expect(calls).toHaveLength(1);

    const aborting = createCatalogApi({
      fetchSearchSuggestionsRaw: async () => {
        const err = new Error("cancelled");
        err.name = "AbortError";
        throw err;
      },
    });
    expect(await aborting.fetchSearchSuggestions("kes")).toEqual([]);
  });

  it("fetchLikedSongs maps tracks and degrades cleanly on failure", async () => {
    const calls: Array<AbortSignal | undefined> = [];
    const catalog = createCatalogApi({
      fetchLikedSongsRaw: async (signal?: AbortSignal) => {
        calls.push(signal);
        return [
          {
            videoId: " lk1 ",
            title: "Liked One",
            artist: "Artist One",
            album: "Album One",
            durationText: "3:00",
            durationMs: 180000,
            thumbnailUrl: "https://img.example/lk1.jpg",
          },
          {
            videoId: "   ",
            title: "Invalid",
            artist: "A",
            album: "",
            durationText: "",
            durationMs: 0,
            thumbnailUrl: "",
          },
        ];
      },
    });
    const controller = new AbortController();
    const tracks = await catalog.fetchLikedSongs(controller.signal);
    expect(calls).toEqual([controller.signal]);
    expect(tracks).toEqual([
      {
        videoId: "lk1",
        title: "Liked One",
        artist: "Artist One",
        album: "Album One",
        durationSec: 180,
        artworkUrl: "https://img.example/lk1.jpg",
      },
    ]);

    const failing = createCatalogApi({
      fetchLikedSongsRaw: async () => {
        throw new Error("fetch failed");
      },
    });
    expect(await failing.fetchLikedSongs()).toEqual([]);

    const aborting = createCatalogApi({
      fetchLikedSongsRaw: async () => {
        const err = new Error("cancelled");
        err.name = "AbortError";
        throw err;
      },
    });
    expect(await aborting.fetchLikedSongs()).toEqual([]);

    const abortedController = new AbortController();
    abortedController.abort();
    expect(await catalog.fetchLikedSongs(abortedController.signal)).toEqual([]);
    expect(calls).toHaveLength(1);
  });

  it("fetchLibraryPlaylists maps playlist collections tagged as youtube", async () => {
    const calls: Array<AbortSignal | undefined> = [];
    const catalog = createCatalogApi({
      fetchLibraryPlaylistsRaw: async (signal?: AbortSignal) => {
        calls.push(signal);
        return [
          {
            browseId: " VLPL1 ",
            kind: "playlist" as const,
            title: " Late Night ",
            subtitle: " 12 songs ",
            artworkUrl: "https://img.example/vl1.jpg",
          },
          {
            browseId: "MPREb_album",
            kind: "album" as const,
            title: "Album",
            subtitle: "Artist",
            artworkUrl: "https://img.example/album.jpg",
          },
          {
            browseId: "VLPL2",
            kind: "playlist" as const,
            title: "No Art",
            subtitle: "",
            artworkUrl: "not-a-url",
          },
          {
            browseId: "   ",
            kind: "playlist" as const,
            title: "Missing Id",
            subtitle: "",
            artworkUrl: "",
          },
        ];
      },
    });
    const controller = new AbortController();
    const playlists = await catalog.fetchLibraryPlaylists(controller.signal);
    expect(calls).toEqual([controller.signal]);
    expect(playlists).toEqual([
      {
        id: "VLPL1",
        name: "Late Night",
        artworkUrl: "https://img.example/vl1.jpg",
        subtitle: "12 songs",
        source: "youtube",
      },
      { id: "VLPL2", name: "No Art", source: "youtube" },
    ]);

    const failing = createCatalogApi({
      fetchLibraryPlaylistsRaw: async () => {
        throw new Error("fetch failed");
      },
    });
    expect(await failing.fetchLibraryPlaylists()).toEqual([]);
  });

  it("syncLike forwards sanitized writes and throws sanitized CatalogError on failure", async () => {
    const calls: Array<{ videoId: string; liked: boolean; signal: AbortSignal | undefined }> = [];
    const catalog = createCatalogApi({
      setRemoteLikeRaw: async (videoId: string, liked: boolean, signal?: AbortSignal) => {
        calls.push({ videoId, liked, signal });
        return true;
      },
    });
    const controller = new AbortController();
    expect(await catalog.syncLike("  dQw4w9WgXcQ  ", true, controller.signal)).toBe(true);
    expect(await catalog.syncLike("dQw4w9WgXcQ", false)).toBe(true);
    expect(calls).toEqual([
      { videoId: "dQw4w9WgXcQ", liked: true, signal: controller.signal },
      { videoId: "dQw4w9WgXcQ", liked: false, signal: undefined },
    ]);

    expect(await catalog.syncLike("   ", true)).toBe(false);
    const abortedController = new AbortController();
    abortedController.abort();
    expect(await catalog.syncLike("dQw4w9WgXcQ", true, abortedController.signal)).toBe(false);
    expect(calls).toHaveLength(2);

    const declines = createCatalogApi({
      setRemoteLikeRaw: async () => false,
    });
    expect(await declines.syncLike("dQw4w9WgXcQ", true)).toBe(false);

    const authFail = createCatalogApi({
      setRemoteLikeRaw: async () => {
        throw new Error("HTTP 403 Forbidden for SAPISID=SUPERSECRET");
      },
    });
    const authErr = await captureCatalogError(() => authFail.syncLike("dQw4w9WgXcQ", true));
    expect(authErr.code).toBe("auth_required");
    expect(authErr.message).toBe("Sign in to update your library.");
    expect(authErr.message).not.toContain("SUPERSECRET");

    const transportFail = createCatalogApi({
      setRemoteLikeRaw: async () => {
        throw new Error("socket hang up for https://rr1.googlevideo.com/?sig=TOPSECRET");
      },
    });
    const transportErr = await captureCatalogError(() => transportFail.syncLike("dQw4w9WgXcQ", true));
    expect(transportErr.code).toBe("stream_failed");
    expect(transportErr.message).toBe("Couldn't update your library.");
    expect(transportErr.message).not.toContain("TOPSECRET");

    const aborting = createCatalogApi({
      setRemoteLikeRaw: async () => {
        const err = new Error("aborted");
        err.name = "AbortError";
        throw err;
      },
    });
    expect(await aborting.syncLike("dQw4w9WgXcQ", true)).toBe(false);
  });

  it("malformed JSON and structurally invalid payloads degrade to typed errors or safe defaults", async () => {
    const malformedHome = createCatalogApi({
      fetchHomeRaw: async () => ({ sections: "not-an-array" }) as never,
    });
    const homeErr = await captureCatalogError(() => malformedHome.fetchHome());
    expect(homeErr.code).toBe("collection_failed");

    const syntaxHome = createCatalogApi({
      fetchHomeRaw: async () => {
        throw new SyntaxError("Unexpected token < in JSON at position 0");
      },
    });
    const syntaxHomeErr = await captureCatalogError(() => syntaxHome.fetchHome());
    expect(syntaxHomeErr.code).toBe("collection_failed");
    expect(syntaxHomeErr).toBeInstanceOf(CatalogError);

    const malformedSearch = createCatalogApi({
      searchRaw: async () => ({ tracks: null, albums: [], artists: [] }) as unknown as YtMusicSearchBundle,
    });
    const searchErr = await captureCatalogError(() => malformedSearch.search("x"));
    expect(searchErr.code).toBe("collection_failed");

    const syntaxSearch = createCatalogApi({
      searchRaw: async () => {
        throw new SyntaxError("Unexpected end of JSON input");
      },
    });
    expect((await captureCatalogError(() => syntaxSearch.search("x"))).code).toBe("collection_failed");

    const partialSearch = createCatalogApi({
      searchRaw: async () =>
        ({
          tracks: [
            { videoId: 42, title: "Bad id" },
            { videoId: "goodid1234", title: "" },
            {
              videoId: " ok1 ",
              title: " Good ",
              artist: 7,
              thumbnailUrl: "javascript:alert(1)",
              durationMs: -3,
            },
          ],
          albums: [{ browseId: "MPREb_1", kind: "mood", title: "Bad kind" }],
          artists: [{ browseId: "", kind: "artist", title: "No id" }],
        }) as unknown as YtMusicSearchBundle,
    });
    const partial = await partialSearch.search("x");
    expect(partial.songs).toEqual([
      { videoId: "ok1", title: "Good", artist: "Unknown Artist" },
    ]);
    expect(partial.albums).toEqual([]);
    expect(partial.artists).toEqual([]);

    const malformedSuggestions = createCatalogApi({
      fetchSearchSuggestionsRaw: async () => null as unknown as string[],
    });
    expect(await malformedSuggestions.fetchSearchSuggestions("kes")).toEqual([]);
    const syntaxSuggestions = createCatalogApi({
      fetchSearchSuggestionsRaw: async () => {
        throw new SyntaxError("Unexpected token < in JSON");
      },
    });
    expect(await syntaxSuggestions.fetchSearchSuggestions("kes")).toEqual([]);

    const malformedLiked = createCatalogApi({
      fetchLikedSongsRaw: async () =>
        [
          "not-a-track",
          { videoId: 123, title: "X" },
          {
            videoId: " ok1 ",
            title: " Good ",
            artist: 7,
            thumbnailUrl: "javascript:alert(1)",
            durationMs: -5,
          },
          { videoId: "ok2", title: "T", durationMs: Number.NaN },
        ] as unknown as YtMusicTrack[],
    });
    expect(await malformedLiked.fetchLikedSongs()).toEqual([
      { videoId: "ok1", title: "Good", artist: "Unknown Artist" },
      { videoId: "ok2", title: "T", artist: "Unknown Artist" },
    ]);
    const nonArrayLiked = createCatalogApi({
      fetchLikedSongsRaw: async () => ({ 0: { videoId: "x" } }) as unknown as YtMusicTrack[],
    });
    expect(await nonArrayLiked.fetchLikedSongs()).toEqual([]);
    const syntaxLiked = createCatalogApi({
      fetchLikedSongsRaw: async () => {
        throw new SyntaxError("Unexpected end of JSON input");
      },
    });
    expect(await syntaxLiked.fetchLikedSongs()).toEqual([]);

    const malformedPlaylists = createCatalogApi({
      fetchLibraryPlaylistsRaw: async () =>
        [
          null,
          { browseId: "MPREb_album", kind: "album", title: "Album", subtitle: "", artworkUrl: "" },
          { browseId: "VLPL1", kind: "playlist", title: "One", subtitle: "", artworkUrl: "javascript:alert(1)" },
          { browseId: "VLPL1", kind: "playlist", title: "Dup", subtitle: "", artworkUrl: "" },
          { browseId: "VLPL2", kind: "playlist", title: "No Art", subtitle: "", artworkUrl: "" },
        ] as unknown as YtMusicCollectionMatch[],
    });
    expect(await malformedPlaylists.fetchLibraryPlaylists()).toEqual([
      { id: "VLPL1", name: "One", source: "youtube" },
      { id: "VLPL2", name: "No Art", source: "youtube" },
    ]);
    const nonArrayPlaylists = createCatalogApi({
      fetchLibraryPlaylistsRaw: async () => "not-json" as unknown as YtMusicCollectionMatch[],
    });
    expect(await nonArrayPlaylists.fetchLibraryPlaylists()).toEqual([]);

    const malformedCollection = createCatalogApi({
      fetchCollectionRaw: async () =>
        ({
          browseId: "MPREb_bad",
          kind: "album",
          title: "Bad",
          tracks: null,
          related: [],
        }) as unknown as CollectionDetail,
    });
    const collectionErr = await captureCatalogError(() =>
      malformedCollection.fetchCollection({ browseId: "MPREb_bad", kind: "album", title: "Bad" })
    );
    expect(collectionErr.code).toBe("collection_failed");
    expect(collectionErr.message).toBe("Couldn't load this collection.");

    const originalFetch = globalThis.fetch;
    globalThis.fetch = mock(
      async () =>
        new Response('{"header": ', {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
    ) as typeof fetch;
    try {
      const malformedJsonCatalog = createCatalogApi({ fetchCollectionRaw: fetchCollectionDetail });
      const jsonErr = await captureCatalogError(() =>
        malformedJsonCatalog.fetchCollection({
          browseId: "MPREb_badjson",
          kind: "album",
          title: "Bad JSON",
        })
      );
      expect(jsonErr.code).toBe("collection_failed");
      expect(jsonErr.message).toBe("Couldn't load this collection.");
    } finally {
      globalThis.fetch = originalFetch;
    }

    const malformedUpNext = createCatalogApi({
      fetchUpNextRaw: async () => null as unknown as YtMusicTrack[],
    });
    expect(await malformedUpNext.fetchUpNext("vid0")).toEqual([]);

    const nullStream = createCatalogApi({
      resolveStreamRaw: async () => null as unknown as YtMusicStreamInfo,
    });
    const nullStreamErr = await captureCatalogError(() => nullStream.resolveStream("vid1"));
    expect(nullStreamErr.code).toBe("stream_failed");

    const badUrlStream = createCatalogApi({
      resolveStreamRaw: async () =>
        ({
          ok: true,
          videoId: "vid1",
          title: "T",
          artist: "A",
          thumbnailUrl: "",
          durationMs: Number.NaN,
          audioUrl: 42,
          hlsManifestUrl: "http://insecure.example/hls.m3u8",
          mimeType: "",
          bitrate: 0,
          clientName: "WEB",
          userAgent: 7,
        }) as unknown as YtMusicStreamInfo,
    });
    const badUrlErr = await captureCatalogError(() => badUrlStream.resolveStream("vid1"));
    expect(badUrlErr.code).toBe("stream_failed");
    expect(badUrlErr.message).toBe("Couldn't play this track.");
    expect(badUrlErr.message).not.toContain("insecure");
  });
});


describe("catalog SWR cache", () => {
  function homeFixture(title: string) {
    return {
      sections: [
        {
          title,
          items: [
            {
              id: "s1",
              videoId: "vid1",
              title: "Song One",
              subtitle: "Artist One",
              thumbnailUrl: "",
              kind: "song",
            },
          ],
        },
      ],
    };
  }

  function searchFixture(title: string) {
    return {
      tracks: [
        {
          videoId: "sv1",
          title,
          artist: "Art",
          album: "",
          durationText: "",
          durationMs: 0,
          thumbnailUrl: "",
        },
      ],
      albums: [],
      artists: [],
    };
  }

  function collectionFixture(browseId: string, title: string) {
    return {
      browseId,
      kind: "album" as const,
      title,
      subtitle: "",
      thumbnailUrl: "",
      tracks: [],
      related: [],
    };
  }

  it("uses Home 5m, Search 2m, and Collection 10m TTLs with bounded LRU storage", async () => {
    expect(HOME_CACHE_TTL_MS).toBe(5 * 60 * 1000);
    expect(SEARCH_CACHE_TTL_MS).toBe(2 * 60 * 1000);
    expect(COLLECTION_CACHE_TTL_MS).toBe(10 * 60 * 1000);
    expect(CATALOG_CACHE_MAX_ENTRIES).toBe(256);

    let now = 0;
    let homeCalls = 0;
    let searchCalls = 0;
    let collectionCalls = 0;
    const cache = new SwrCache({ maxEntries: 16, now: () => now });
    const catalog = createCatalogApi({
      cache,
      now: () => now,
      fetchHomeRaw: async () => {
        homeCalls += 1;
        return homeFixture(`home-${homeCalls}`);
      },
      searchRaw: async (query: string) => {
        searchCalls += 1;
        return searchFixture(`${query}-${searchCalls}`);
      },
      fetchCollectionRaw: async (browseId: string) => {
        collectionCalls += 1;
        return collectionFixture(browseId, `collection-${collectionCalls}`);
      },
    });

    const home1 = await catalog.fetchHome();
    expect(home1[0]?.title).toBe("home-1");
    expect((await catalog.fetchHome())[0]?.title).toBe("home-1");
    expect(homeCalls).toBe(1);

    const search1 = await catalog.search("  Hello  ");
    expect(search1.query).toBe("Hello");
    expect(search1.songs[0]?.title).toBe("Hello-1");
    expect((await catalog.search("Hello")).songs[0]?.title).toBe("Hello-1");
    expect(searchCalls).toBe(1);

    const ref = { browseId: "MPREb_ttl1", kind: "album" as const, title: "Fallback" };
    const collection1 = await catalog.fetchCollection(ref);
    expect(collection1.ref.title).toBe("collection-1");
    expect((await catalog.fetchCollection(ref)).ref.title).toBe("collection-1");
    expect(collectionCalls).toBe(1);
    expect(cache.size).toBe(3);

    now = SEARCH_CACHE_TTL_MS - 1;
    expect((await catalog.search("Hello")).songs[0]?.title).toBe("Hello-1");
    expect(searchCalls).toBe(1);
    expect(homeCalls).toBe(1);

    now = SEARCH_CACHE_TTL_MS;
    expect((await catalog.search("Hello")).songs[0]?.title).toBe("Hello-2");
    expect(searchCalls).toBe(2);
    expect(homeCalls).toBe(1);
    expect(collectionCalls).toBe(1);

    now = HOME_CACHE_TTL_MS;
    expect((await catalog.fetchHome())[0]?.title).toBe("home-2");
    expect(homeCalls).toBe(2);
    expect(collectionCalls).toBe(1);

    now = COLLECTION_CACHE_TTL_MS - 1;
    expect((await catalog.fetchCollection(ref)).ref.title).toBe("collection-1");
    expect(collectionCalls).toBe(1);

    now = COLLECTION_CACHE_TTL_MS;
    expect((await catalog.fetchCollection(ref)).ref.title).toBe("collection-2");
    expect(collectionCalls).toBe(2);
  });

  it("dedupes concurrent Home requests, isolates accounts, and keeps keys secret-free", async () => {
    let account = "SAPISID=COOKIE_SECRET_ALPHA";
    let homeCalls = 0;
    const makeGate = () => {
      let resolve!: (value: ReturnType<typeof homeFixture>) => void;
      const promise = new Promise<ReturnType<typeof homeFixture>>((res) => {
        resolve = res;
      });
      return { promise, resolve };
    };
    let pending = makeGate();
    const cache = new SwrCache();
    const catalog = createCatalogApi({
      cache,
      accountKey: () => account,
      fetchHomeRaw: async () => {
        homeCalls += 1;
        return pending.promise;
      },
    });

    const p1 = catalog.fetchHome();
    const p2 = catalog.fetchHome();
    expect(homeCalls).toBe(1);
    pending.resolve(homeFixture("alpha-home"));
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1[0]?.title).toBe("alpha-home");
    expect(r2[0]?.title).toBe("alpha-home");
    expect(homeCalls).toBe(1);

    // Switching accounts must miss the first account's entry.
    account = "SAPISID=COOKIE_SECRET_BETA";
    pending = makeGate();
    const betaPromise = catalog.fetchHome();
    expect(homeCalls).toBe(2);
    pending.resolve(homeFixture("beta-home"));
    expect((await betaPromise)[0]?.title).toBe("beta-home");

    // Returning to the first account reuses its own entry without another fetch.
    account = "SAPISID=COOKIE_SECRET_ALPHA";
    expect((await catalog.fetchHome())[0]?.title).toBe("alpha-home");
    expect(homeCalls).toBe(2);

    const keys = cache.keys();
    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(2);
    for (const key of keys) {
      expect(key).toMatch(/^swr:catalog-home:[0-9a-f]{16}$/);
      expect(key.includes("SAPISID")).toBe(false);
      expect(key.includes("COOKIE_SECRET")).toBe(false);
      expect(key.includes("alpha")).toBe(false);
      expect(key.includes("beta")).toBe(false);
    }
  });

  it("serves stale data when offline or revalidation fails, but throws offline without cache and abort with an aborted signal", async () => {
    let now = 0;
    let failHome = false;
    let failCollection = false;
    let failSearch = false;
    let homeCalls = 0;
    let collectionCalls = 0;
    let searchCalls = 0;
    const cache = new SwrCache({ now: () => now });
    const catalog = createCatalogApi({
      cache,
      now: () => now,
      fetchHomeRaw: async () => {
        homeCalls += 1;
        if (failHome) throw new Error("fetch failed");
        return homeFixture("cached-home");
      },
      searchRaw: async () => {
        searchCalls += 1;
        if (failSearch) throw new Error("network down");
        return searchFixture("cached-search");
      },
      fetchCollectionRaw: async (browseId: string) => {
        collectionCalls += 1;
        if (failCollection) throw new Error("fetch failed");
        return collectionFixture(browseId, "cached-collection");
      },
    });
    const ref = { browseId: "MPREb_stale1", kind: "album" as const, title: "Ref" };

    expect((await catalog.fetchHome())[0]?.title).toBe("cached-home");
    expect((await catalog.search("q")).songs[0]?.title).toBe("cached-search");
    expect((await catalog.fetchCollection(ref)).ref.title).toBe("cached-collection");

    failHome = true;
    failSearch = true;
    failCollection = true;
    now = HOME_CACHE_TTL_MS;
    expect((await catalog.fetchHome())[0]?.title).toBe("cached-home");
    expect(homeCalls).toBe(2);
    now = SEARCH_CACHE_TTL_MS;
    expect((await catalog.search("q")).songs[0]?.title).toBe("cached-search");
    expect(searchCalls).toBe(2);
    now = COLLECTION_CACHE_TTL_MS;
    expect((await catalog.fetchCollection(ref)).ref.title).toBe("cached-collection");
    expect(collectionCalls).toBe(2);

    const controller = new AbortController();
    controller.abort();
    const abortErr = await captureCatalogError(() => catalog.fetchHome(controller.signal));
    expect(abortErr.code).toBe("aborted");

    const offlineCatalog = createCatalogApi({
      fetchHomeRaw: async () => {
        throw new Error("fetch failed");
      },
      searchRaw: async () => {
        throw new Error("fetch failed");
      },
      fetchCollectionRaw: async () => {
        throw new Error("fetch failed");
      },
    });
    const offlineHome = await captureCatalogError(() => offlineCatalog.fetchHome());
    expect(offlineHome.code).toBe("offline");
    expect(offlineHome.message).toBe("You're offline. Check your connection.");
    const offlineSearch = await captureCatalogError(() => offlineCatalog.search("fresh"));
    expect(offlineSearch.code).toBe("offline");
    const offlineCollection = await captureCatalogError(() =>
      offlineCatalog.fetchCollection({ browseId: "MPREb_offline1", kind: "album", title: "X" })
    );
    expect(offlineCollection.code).toBe("offline");
  });

  it("keeps raw search text and account identifiers out of cache keys", async () => {
    const cache = new SwrCache();
    const catalog = createCatalogApi({
      cache,
      accountKey: "SAPISID=SUPER_SECRET_COOKIE",
      searchRaw: async () => searchFixture("private-query-result"),
      fetchHomeRaw: async () => homeFixture("home"),
    });
    await catalog.search("private query text");
    await catalog.fetchHome();
    const keys = cache.keys();
    expect(keys).toHaveLength(2);
    const joined = keys.join("|");
    for (const secret of ["SAPISID", "SUPER_SECRET_COOKIE", "private", "query", "text"]) {
      expect(joined.includes(secret)).toBe(false);
    }
  });
});

function fuzzRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function mutateInnerTubePayload(value: unknown, rng: () => number, depth = 0): unknown {
  const replacements: unknown[] = [null, undefined, "", 0, -1, "bad", [], {}];
  if (depth > 0 && rng() < 0.18) {
    return replacements[Math.floor(rng() * replacements.length)];
  }
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    const ratio = 0.25 + rng() * 0.9;
    const keep = Math.min(value.length, Math.max(0, Math.ceil(value.length * ratio)));
    for (let i = 0; i < keep; i += 1) {
      out.push(mutateInnerTubePayload(value[i], rng, depth + 1));
    }
    if (rng() < 0.25) out.push(null);
    return out;
  }
  if (value !== null && typeof value === "object") {
    const rec = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(rec)) {
      if (rng() < 0.18) continue;
      out[key] = mutateInnerTubePayload(rec[key], rng, depth + 1);
    }
    return out;
  }
  return value;
}

type CatalogOutcome<T> = { ok: true; value: T } | { ok: false; code: CatalogError["code"] };

async function settleCatalog<T>(run: () => Promise<T>): Promise<CatalogOutcome<T>> {
  try {
    return { ok: true, value: await run() };
  } catch (err) {
    expect(err).toBeInstanceOf(CatalogError);
    return { ok: false, code: (err as CatalogError).code };
  }
}

const CATALOG_CODES = [
  "auth_required",
  "offline",
  "stream_failed",
  "collection_failed",
  "aborted",
];

function assertSafeTrackList(tracks: unknown): void {
  expect(Array.isArray(tracks)).toBe(true);
  for (const raw of tracks as unknown[]) {
    const track = raw as Track;
    expect(typeof track.videoId).toBe("string");
    expect(track.videoId.length).toBeGreaterThan(0);
    expect(typeof track.title).toBe("string");
    expect(track.title.length).toBeGreaterThan(0);
    expect(typeof track.artist).toBe("string");
    expect(track.artist.length).toBeGreaterThan(0);
    if (track.durationSec !== undefined) {
      expect(Number.isFinite(track.durationSec)).toBe(true);
      expect(track.durationSec).toBeGreaterThan(0);
    }
    if (track.artworkUrl !== undefined) {
      expect(/^https?:\/\//i.test(track.artworkUrl)).toBe(true);
    }
  }
}

function homeRawFixture() {
  return {
    sections: [
      {
        title: "Quick picks",
        items: [
          {
            id: "s1",
            videoId: "fuzz_vid_01",
            title: "Song One",
            subtitle: "Artist One",
            thumbnailUrl: "https://img.example/1.jpg",
            kind: "song",
          },
          {
            id: "s2",
            browseId: "MPREb_fuzz",
            title: "Album One",
            subtitle: "Artist One",
            thumbnailUrl: "https://img.example/2.jpg",
            kind: "album",
          },
          {
            id: "s3",
            browseId: "MPSP12345",
            title: "Podcast One",
            subtitle: "Show",
            thumbnailUrl: "",
            kind: "playlist",
          },
        ],
      },
      {
        title: "Moods",
        items: [
          {
            id: "m1",
            browseId: "MPSP12345",
            title: "Mood",
            subtitle: "",
            thumbnailUrl: "",
            kind: "mood",
          },
        ],
      },
    ],
  };
}

function searchRawFixture() {
  return {
    tracks: [
      {
        videoId: "fuzz_vid_01",
        title: "Song",
        artist: "Artist",
        album: "Album",
        durationText: "3:00",
        durationMs: 180000,
        thumbnailUrl: "https://img.example/t.jpg",
      },
    ],
    albums: [
      {
        browseId: "MPREb_fuzz",
        kind: "album",
        title: "Album",
        subtitle: "Artist",
        artworkUrl: "https://img.example/al.jpg",
      },
    ],
    artists: [
      {
        browseId: "UCfuzzartist01",
        kind: "artist",
        title: "Artist",
        subtitle: "1M subscribers",
        artworkUrl: "https://img.example/ar.jpg",
      },
    ],
  };
}

function collectionDetailFixture(): CollectionDetail {
  return {
    browseId: "MPREb_fuzz",
    kind: "album",
    title: "Fuzz Album",
    subtitle: "Album • 2024",
    description: "Description",
    thumbnailUrl: "https://img.example/c.jpg",
    tracks: [
      {
        videoId: "fuzz_vid_01",
        title: "Track One",
        artist: "Artist One",
        album: "Fuzz Album",
        thumbnailUrl: "https://img.example/t1.jpg",
        durationMs: 180000,
        durationText: "3:00",
        index: 0,
        artistBrowseId: "UCfuzzartist01",
        albumBrowseId: "MPREb_fuzz",
      },
    ],
    related: [
      {
        browseId: "MPREb_related",
        kind: "album",
        title: "Related Album",
        subtitle: "Album • 2023",
        thumbnailUrl: "https://img.example/r.jpg",
      },
    ],
  };
}

function likedRawFixture() {
  return [
    {
      videoId: "fuzz_vid_01",
      title: "Liked Track",
      artist: "Artist One",
      album: "Album",
      durationText: "2:00",
      durationMs: 120000,
      thumbnailUrl: "https://img.example/l.jpg",
    },
  ];
}

function libraryPlaylistsRawFixture() {
  return [
    {
      browseId: "VLPLfuzz",
      kind: "playlist",
      title: "Fuzz List",
      subtitle: "Playlist",
      artworkUrl: "https://img.example/p.jpg",
    },
  ];
}

function streamInfoFixture() {
  return {
    ok: true,
    videoId: "fuzz_vid_01",
    title: "Stream",
    artist: "Artist",
    thumbnailUrl: "https://img.example/s.jpg",
    durationMs: 180000,
    audioUrl: "https://example.com/audio",
    hlsManifestUrl: null,
    mimeType: "audio/mp4",
    bitrate: 128000,
    clientName: "WEB",
    userAgent: "PreetTest/1.0",
  };
}

function assertCatalogOutcomeValue(method: string, outcome: CatalogOutcome<unknown>): void {
  if (!outcome.ok) {
    expect(CATALOG_CODES).toContain(outcome.code);
    return;
  }
  const value = outcome.value;
  if (method === "home") {
    expect(Array.isArray(value)).toBe(true);
    for (const raw of value as Array<Record<string, unknown>>) {
      expect(typeof raw.id).toBe("string");
      expect((raw.id as string).length).toBeGreaterThan(0);
      expect(typeof raw.title).toBe("string");
      expect(raw.kind === "tracks" || raw.kind === "albums").toBe(true);
      expect(Array.isArray(raw.items)).toBe(true);
      if (raw.kind === "tracks") {
        assertSafeTrackList(raw.items);
      } else {
        for (const item of raw.items as Array<Record<string, unknown>>) {
          expect(typeof item.browseId).toBe("string");
          expect(typeof item.title).toBe("string");
          expect(["album", "artist", "playlist"]).toContain(item.kind);
        }
      }
    }
  } else if (method === "search") {
    const res = value as { query: string; songs: unknown; albums: unknown; artists: unknown };
    expect(typeof res.query).toBe("string");
    assertSafeTrackList(res.songs);
    expect(Array.isArray(res.albums)).toBe(true);
    expect(Array.isArray(res.artists)).toBe(true);
    for (const raw of [...(res.albums as unknown[]), ...(res.artists as unknown[])]) {
      const item = raw as Record<string, unknown>;
      expect(typeof item.browseId).toBe("string");
      expect(typeof item.title).toBe("string");
      expect(["album", "artist", "playlist"]).toContain(item.kind);
    }
  } else if (method === "collection") {
    const detail = value as { ref: Record<string, unknown>; tracks: unknown };
    expect(typeof detail.ref).toBe("object");
    expect(typeof detail.ref.browseId).toBe("string");
    assertSafeTrackList(detail.tracks);
  } else if (method === "upNext" || method === "liked") {
    assertSafeTrackList(value);
  } else if (method === "suggestions") {
    expect(Array.isArray(value)).toBe(true);
    for (const item of value as unknown[]) {
      expect(typeof item).toBe("string");
      expect((item as string).length).toBeGreaterThan(0);
      expect(item).toBe((item as string).trim());
    }
  } else if (method === "playlists") {
    expect(Array.isArray(value)).toBe(true);
    for (const raw of value as Array<Record<string, unknown>>) {
      expect(typeof raw.id).toBe("string");
      expect((raw.id as string).length).toBeGreaterThan(0);
      expect(typeof raw.name).toBe("string");
      expect((raw.name as string).length).toBeGreaterThan(0);
      expect(raw.source).toBe("youtube");
    }
  } else if (method === "stream") {
    const res = value as { streamUrl: string; hlsManifestUrl?: unknown; durationSec?: unknown };
    expect(typeof res.streamUrl).toBe("string");
    expect(/^https:\/\//i.test(res.streamUrl)).toBe(true);
    if (res.hlsManifestUrl !== undefined) {
      expect(typeof res.hlsManifestUrl).toBe("string");
      expect(/^https:\/\//i.test(res.hlsManifestUrl as string)).toBe(true);
    }
    if (res.durationSec !== undefined) {
      expect(Number.isFinite(res.durationSec)).toBe(true);
      expect(res.durationSec as number).toBeGreaterThan(0);
    }
  } else if (method === "syncLike") {
    expect(typeof value).toBe("boolean");
  }
}

describe("partial, truncated, and nested-null InnerTube fuzz", () => {
  it("fuzzes seeded partial/nested-null responses across all catalog methods with zero uncaught throws", async () => {
    const rng = fuzzRng(0x5eed22);
    for (let i = 0; i < 25; i += 1) {
      const home = mutateInnerTubePayload(homeRawFixture(), rng);
      const homeOutcome = await settleCatalog(() =>
        createCatalogApi({ fetchHomeRaw: async () => home as never }).fetchHome()
      );
      assertCatalogOutcomeValue("home", homeOutcome);

      const search = mutateInnerTubePayload(searchRawFixture(), rng);
      const searchOutcome = await settleCatalog(() =>
        createCatalogApi({ searchRaw: async () => search as never }).search("fuzz query")
      );
      assertCatalogOutcomeValue("search", searchOutcome);

      const collection = mutateInnerTubePayload(collectionDetailFixture(), rng);
      const collectionOutcome = await settleCatalog(() =>
        createCatalogApi({ fetchCollectionRaw: async () => collection as never }).fetchCollection({
          browseId: "MPREb_fuzz",
          kind: "album",
          title: "Fuzz Album",
        })
      );
      assertCatalogOutcomeValue("collection", collectionOutcome);

      const suggestions = mutateInnerTubePayload(["seed", "second query"], rng);
      const suggestionsOutcome = await settleCatalog(() =>
        createCatalogApi({
          fetchSearchSuggestionsRaw: async () => suggestions as never,
        }).fetchSearchSuggestions("fuzz")
      );
      assertCatalogOutcomeValue("suggestions", suggestionsOutcome);

      const liked = mutateInnerTubePayload(likedRawFixture(), rng);
      const likedOutcome = await settleCatalog(() =>
        createCatalogApi({ fetchLikedSongsRaw: async () => liked as never }).fetchLikedSongs()
      );
      assertCatalogOutcomeValue("liked", likedOutcome);

      const playlists = mutateInnerTubePayload(libraryPlaylistsRawFixture(), rng);
      const playlistsOutcome = await settleCatalog(() =>
        createCatalogApi({
          fetchLibraryPlaylistsRaw: async () => playlists as never,
        }).fetchLibraryPlaylists()
      );
      assertCatalogOutcomeValue("playlists", playlistsOutcome);

      const upNext = mutateInnerTubePayload(likedRawFixture(), rng);
      const upNextOutcome = await settleCatalog(() =>
        createCatalogApi({ fetchUpNextRaw: async () => upNext as never }).fetchUpNext("fuzz_vid_01")
      );
      assertCatalogOutcomeValue("upNext", upNextOutcome);

      const stream = mutateInnerTubePayload(streamInfoFixture(), rng);
      const streamOutcome = await settleCatalog(() =>
        createCatalogApi({ resolveStreamRaw: async () => stream as never }).resolveStream(
          "fuzz_vid_01"
        )
      );
      assertCatalogOutcomeValue("stream", streamOutcome);

      const likeResults: unknown[] = [true, false, null, undefined, 0, 1, "yes", {}, []];
      const likeResult = likeResults[i % likeResults.length];
      const likeOutcome = await settleCatalog(() =>
        createCatalogApi({ setRemoteLikeRaw: async () => likeResult as never }).syncLike(
          "fuzz_vid_01",
          true
        )
      );
      assertCatalogOutcomeValue("syncLike", likeOutcome);
    }
  });

  it("keeps partial valid InnerTube tracks while rejecting truncated payloads as typed errors", async () => {
    const originalFetch = globalThis.fetch;
    clearBrowseCache();
    const partialPayload = {
      header: {
        musicResponsiveHeaderRenderer: {
          title: { runs: [{ text: "Partial InnerTube" }] },
          subtitle: { runs: [null, { text: "Album" }, { text: " • " }, { text: "2025" }] },
          thumbnail: { thumbnails: [null, { url: null }] },
        },
      },
      contents: {
        musicPlaylistShelfRenderer: {
          contents: [
            null,
            {
              musicResponsiveListItemRenderer: {
                playlistItemData: { videoId: "partialvid1" },
                flexColumns: [
                  {
                    musicResponsiveListItemFlexColumnRenderer: {
                      text: { runs: [null, { text: "Partial Track" }] },
                    },
                  },
                ],
                fixedColumns: null,
                thumbnail: { thumbnails: null },
              },
            },
          ],
        },
      },
    };
    let currentBody = JSON.stringify(partialPayload);
    globalThis.fetch = mock(
      async () =>
        new Response(currentBody, { status: 200, headers: { "Content-Type": "application/json" } })
    ) as typeof fetch;
    try {
      const partialCatalog = createCatalogApi({ fetchCollectionRaw: fetchCollectionDetail });
      const partial = await partialCatalog.fetchCollection({
        browseId: "MPREb_partial01",
        kind: "album",
        title: "Partial",
      });
      expect(partial.ref.title).toBe("Partial InnerTube");
      expect(partial.tracks).toHaveLength(1);
      expect(partial.tracks[0].videoId).toBe("partialvid1");
      expect(partial.tracks[0].title).toBe("Partial Track");

      const nestedNullsOnly = JSON.stringify({
        header: {
          musicDetailHeaderRenderer: {
            title: null,
            subtitle: null,
            thumbnail: { thumbnails: [null, { url: null }] },
          },
        },
        contents: { musicShelfRenderer: { contents: [null] } },
      });
      const full = JSON.stringify(partialPayload);
      const cuts = new Set<number>([
        0,
        1,
        5,
        20,
        Math.floor(full.length / 2),
        full.length - 12,
        full.length - 2,
        full.length - 1,
      ]);
      let index = 0;
      for (const cut of [...cuts].sort((a, b) => a - b)) {
        currentBody = full.slice(0, cut);
        const catalog = createCatalogApi({ fetchCollectionRaw: fetchCollectionDetail });
        const err = await captureCatalogError(() =>
          catalog.fetchCollection({
            browseId: `MPREb_trunc${String(index++).padStart(2, "0")}`,
            kind: "album",
            title: "Truncated",
          })
        );
        expect(err.code).toBe("collection_failed");
      }

      currentBody = nestedNullsOnly;
      const nestedCatalog = createCatalogApi({ fetchCollectionRaw: fetchCollectionDetail });
      const nestedErr = await captureCatalogError(() =>
        nestedCatalog.fetchCollection({
          browseId: "MPREb_nestedonly1",
          kind: "album",
          title: "Nested Nulls",
        })
      );
      expect(nestedErr.code).toBe("collection_failed");
      expect(nestedErr.message).toBe("Couldn't load this collection.");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe("catalog adversarial payload elements", () => {
  it("skips null and malformed search entries instead of failing the whole search", async () => {
    const catalog = createCatalogApi({
      searchRaw: async () =>
        ({
          tracks: [null, 42, "bad", { videoId: "v1", title: "Song", artist: "Artist" }],
          albums: [
            null,
            { browseId: "MPREb_1", kind: "album", title: "Album" },
            { browseId: "MPREb_2", title: "Missing kind" },
          ],
          artists: [null, 7, { browseId: "UC1", kind: "artist", title: "Artist" }],
        }) as never,
    });
    const results = await catalog.search("q");
    expect(results.songs.map((song) => song.videoId)).toEqual(["v1"]);
    expect(results.albums.map((album) => album.browseId)).toEqual(["MPREb_1"]);
    expect(results.artists.map((artist) => artist.browseId)).toEqual(["UC1"]);
  });

  it("skips null sections/items and non-array section items without failing home", async () => {
    const catalog = createCatalogApi({
      fetchHomeRaw: async () =>
        ({
          sections: [
            null,
            { title: 42, items: null },
            {
              title: "Mix",
              items: [
                null,
                5,
                { videoId: "v1", title: "Song", subtitle: "Artist", kind: "song" },
                { browseId: "MPREb_1", title: "Album", kind: "album" },
              ],
            },
          ],
        }) as never,
    });
    const sections = await catalog.fetchHome();
    expect(sections).toHaveLength(2);
    expect(sections[0]).toMatchObject({ title: "Mix", kind: "tracks" });
    expect(sections[0]?.items).toHaveLength(1);
    expect(sections[1]).toMatchObject({ title: "Mix · Collections", kind: "albums" });
    expect(sections[1]?.items).toHaveLength(1);
  });

  it("serves a shared catalog load to surviving callers when one caller aborts", async () => {
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const catalog = createCatalogApi({
      fetchHomeRaw: async (signal?: AbortSignal) => {
        calls += 1;
        await new Promise<void>((resolve, reject) => {
          if (signal?.aborted) {
            reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
            return;
          }
          signal?.addEventListener(
            "abort",
            () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })),
            { once: true }
          );
          gate.then(resolve);
        });
        return {
          sections: [
            {
              title: "Shared",
              items: [{ videoId: "v1", title: "Song", subtitle: "Artist", kind: "song" }],
            },
          ],
        };
      },
    });
    const firstAbort = new AbortController();
    const secondAbort = new AbortController();
    const first = catalog.fetchHome(firstAbort.signal);
    const second = catalog.fetchHome(secondAbort.signal);
    firstAbort.abort();
    release();
    const [firstResult, secondResult] = await Promise.allSettled([first, second]);
    expect(firstResult.status).toBe("rejected");
    if (firstResult.status === "rejected") {
      expect(firstResult.reason).toMatchObject({ code: "aborted" });
    }
    expect(secondResult.status).toBe("fulfilled");
    if (secondResult.status === "fulfilled") {
      expect(secondResult.value).toHaveLength(1);
      expect(secondResult.value[0]?.items).toHaveLength(1);
    }
    expect(calls).toBe(2);
  });

  it("clearCache wipes cached catalog entries and blocks stale in-flight writes", async () => {
    const cache = new SwrCache({ maxEntries: 8 });
    let release!: () => void;
    const gate = new Promise<void>((res) => {
      release = res;
    });
    let calls = 0;
    const catalog = createCatalogApi({
      cache,
      fetchHomeRaw: async () => {
        calls += 1;
        const call = calls;
        if (call === 2) await gate;
        return {
          sections: [
            {
              title: `Home-${call}`,
              items: [{ videoId: "v1", title: "Song", subtitle: "Artist", kind: "song" }],
            },
          ],
        };
      },
    });

    expect((await catalog.fetchHome())[0]?.title).toBe("Home-1");
    expect(cache.size).toBe(1);
    catalog.clearCache();
    expect(cache.size).toBe(0);

    const staleInFlight = catalog.fetchHome();
    catalog.clearCache();
    release();
    expect((await staleInFlight)[0]?.title).toBe("Home-2");
    expect(cache.size).toBe(0);

    expect((await catalog.fetchHome())[0]?.title).toBe("Home-3");
    expect(cache.size).toBe(1);
  });
});

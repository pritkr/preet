import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { createLocalStore, type TrackInput } from "../../../../tools/local_store";
import {
  addTrackToPlaylist,
  createPlaylist,
  deletePlaylist,
  fetchHistory,
  fetchLikes,
  fetchPlaylistDetail,
  fetchPlaylists,
  fetchQueueState,
  fetchSettings,
  recordHistoryPlay,
  removeTrackFromPlaylist,
  saveQueueState,
  saveSetting,
  toggleLikeTrack,
  type StoredPlaylistDetail,
  type StoredPlaylistSummary,
  type StoredQueueState,
  type StoredTrack,
} from "./store_client";

const BRIDGE_URL = "http://127.0.0.1:18923";
const originalFetch = globalThis.fetch;

interface RecordedCall {
  url: string;
  init?: RequestInit;
}

let calls: RecordedCall[] = [];

function mockFetch(impl: (url: string, init?: RequestInit) => Promise<Response> | Response): void {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, init });
    return await impl(url, init);
  }) as typeof fetch;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function malformedJsonResponse(status = 200): Response {
  return new Response("{not valid json", {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const trackA: StoredTrack = {
  videoId: "vid_a",
  title: "Kesariya",
  artist: "Arijit Singh",
  album: "Brahmastra",
  thumbnailUrl: "https://lh3.googleusercontent.com/a/thumb_a",
  durationMs: 268000,
};

const trackB: StoredTrack = {
  videoId: "vid_b",
  title: "Tum Hi Ho",
  artist: "Arijit Singh",
};

const summaryA: StoredPlaylistSummary = {
  id: "pl_1",
  name: "Favorites",
  description: "Top tracks",
  trackCount: 2,
  updatedAtMs: 1_700_000_000_000,
};

const detailA: StoredPlaylistDetail = {
  ...summaryA,
  tracks: [trackA, trackB],
};

beforeEach(() => {
  calls = [];
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("timeout and abort signal", () => {
  it("passes an AbortSignal on requests and aborts cleanly on timeout", async () => {
    let sawSignal = false;
    let aborted = false;

    mockFetch((_url, init) => {
      sawSignal = init?.signal instanceof AbortSignal;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          aborted = true;
          reject(new DOMException("Aborted", "AbortError"));
        });
      });
    });

    const result = await fetchLikes();
    expect(sawSignal).toBe(true);
    expect(aborted).toBe(true);
    expect(result).toEqual([]);
  }, 6000);
});

describe("likes", () => {
  it("fetchLikes parses wrapped or raw track arrays and drops invalid items", async () => {
    mockFetch(() =>
      jsonResponse({
        tracks: [
          trackA,
          { videoId: "", title: "Bad", artist: "Nobody" },
          { title: "MissingId", artist: "Nobody" },
          {
            ...trackB,
            thumbnailUrl: "javascript:alert(1)",
            durationMs: -50,
          },
        ],
      })
    );

    const likes = await fetchLikes();
    expect(calls[0]?.url).toBe(`${BRIDGE_URL}/store/likes`);
    expect(calls[0]?.init?.method).toBe("GET");
    expect(likes).toEqual([trackA, trackB]);
  });

  it("fetchLikes returns [] on offline bridge, non-OK HTTP, or malformed JSON", async () => {
    mockFetch(() => {
      throw new Error("ECONNREFUSED");
    });
    expect(await fetchLikes()).toEqual([]);

    mockFetch(() => jsonResponse({ error: "down" }, 503));
    expect(await fetchLikes()).toEqual([]);

    mockFetch(() => malformedJsonResponse(200));
    expect(await fetchLikes()).toEqual([]);
  });

  it("toggleLikeTrack wraps payload in { track } and handles failures safely", async () => {
    mockFetch(() => jsonResponse({ ok: true, liked: true, track: { ...trackA, likedAtMs: 123 } }));
    expect(await toggleLikeTrack(trackA)).toEqual({ ok: true, liked: true });
    expect(calls[0]?.url).toBe(`${BRIDGE_URL}/store/likes/toggle`);
    expect(calls[0]?.init?.method).toBe("POST");
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ track: trackA });

    mockFetch(() => jsonResponse({ ok: false, liked: false }, 200));
    expect(await toggleLikeTrack(trackA)).toEqual({ ok: false, liked: false });

    mockFetch(() => malformedJsonResponse(200));
    expect(await toggleLikeTrack(trackA)).toEqual({ ok: false, liked: false });

    mockFetch(() => {
      throw new Error("offline");
    });
    expect(await toggleLikeTrack(trackA)).toEqual({ ok: false, liked: false });

    const beforeInvalid = calls.length;
    expect(await toggleLikeTrack({ videoId: "", title: "X", artist: "Y" })).toEqual({
      ok: false,
      liked: false,
    });
    expect(calls.length).toBe(beforeInvalid);
  });
});

describe("playlists", () => {
  it("fetchPlaylists accepts itemCount (local_store shape) and trackCount fallback", async () => {
    mockFetch(() =>
      jsonResponse({
        ok: true,
        playlists: [
          {
            id: "pl_1",
            name: "Favorites",
            description: "Top tracks",
            artworkUrl: null,
            itemCount: 2,
            createdAtMs: 1_699_999_999_000,
            updatedAtMs: 1_700_000_000_000,
          },
          summaryA,
          { id: "missing_name" },
          { name: "missing_id" },
        ],
      })
    );

    const playlists = await fetchPlaylists();
    expect(calls[0]?.url).toBe(`${BRIDGE_URL}/store/playlists`);
    expect(playlists).toEqual([summaryA, summaryA]);
  });

  it("fetchPlaylistDetail accepts items (local_store shape) and tracks fallback", async () => {
    mockFetch(() =>
      jsonResponse({
        ok: true,
        playlist: {
          id: "pl_1",
          name: "Favorites",
          description: "Top tracks",
          artworkUrl: null,
          itemCount: 2,
          createdAtMs: 1_699_999_999_000,
          updatedAtMs: 1_700_000_000_000,
          items: [
            { playlistId: "pl_1", position: 0, ...trackA, addedAtMs: 1 },
            { playlistId: "pl_1", position: 1, ...trackB, thumbnailUrl: null, durationMs: null, addedAtMs: 2 },
          ],
        },
      })
    );

    const detail = await fetchPlaylistDetail("pl/1");
    expect(calls[0]?.url).toBe(`${BRIDGE_URL}/store/playlists/pl%2F1`);
    expect(detail).toEqual(detailA);

    mockFetch(() => jsonResponse({ ok: true, playlist: detailA }));
    expect(await fetchPlaylistDetail("pl_1")).toEqual(detailA);

    const beforeEmpty = calls.length;
    expect(await fetchPlaylistDetail("   ")).toBeNull();
    expect(calls.length).toBe(beforeEmpty);

    mockFetch(() => malformedJsonResponse(200));
    expect(await fetchPlaylistDetail("pl_1")).toBeNull();
  });

  it("createPlaylist posts name and optional description and returns summary", async () => {
    mockFetch(() => jsonResponse({ ok: true, playlist: summaryA }));

    const created = await createPlaylist("  Favorites  ", "  Top tracks  ");
    expect(calls[0]?.url).toBe(`${BRIDGE_URL}/store/playlists`);
    expect(calls[0]?.init?.method).toBe("POST");
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      name: "Favorites",
      description: "Top tracks",
    });
    expect(created).toEqual(summaryA);

    const beforeEmpty = calls.length;
    expect(await createPlaylist("  ")).toBeNull();
    expect(calls.length).toBe(beforeEmpty);

    mockFetch(() => jsonResponse({ ok: false }, 400));
    expect(await createPlaylist("Oops")).toBeNull();
  });

  it("deletePlaylist, addTrackToPlaylist, and removeTrackFromPlaylist round-trip", async () => {
    mockFetch(() => jsonResponse({ ok: true }));

    expect(await deletePlaylist("pl_1")).toBe(true);
    expect(calls[0]?.url).toBe(`${BRIDGE_URL}/store/playlists/pl_1`);
    expect(calls[0]?.init?.method).toBe("DELETE");

    expect(await addTrackToPlaylist("pl_1", trackA)).toBe(true);
    expect(calls[1]?.url).toBe(`${BRIDGE_URL}/store/playlists/pl_1/tracks`);
    expect(calls[1]?.init?.method).toBe("POST");
    expect(JSON.parse(String(calls[1]?.init?.body))).toEqual({ track: trackA });

    expect(await removeTrackFromPlaylist("pl_1", "vid a")).toBe(true);
    expect(calls[2]?.url).toBe(`${BRIDGE_URL}/store/playlists/pl_1/tracks/vid%20a`);
    expect(calls[2]?.init?.method).toBe("DELETE");

    mockFetch(() => jsonResponse({ ok: false }, 200));
    expect(await deletePlaylist("pl_1")).toBe(false);
    expect(await addTrackToPlaylist("pl_1", trackA)).toBe(false);
    expect(await removeTrackFromPlaylist("pl_1", "vid_a")).toBe(false);

    mockFetch(() => {
      throw new Error("offline");
    });
    expect(await deletePlaylist("pl_1")).toBe(false);
    expect(await addTrackToPlaylist("pl_1", trackA)).toBe(false);
    expect(await removeTrackFromPlaylist("pl_1", "vid_a")).toBe(false);

    const beforeInvalid = calls.length;
    expect(await deletePlaylist("")).toBe(false);
    expect(await addTrackToPlaylist("", trackA)).toBe(false);
    expect(await removeTrackFromPlaylist("pl_1", "")).toBe(false);
    expect(calls.length).toBe(beforeInvalid);
  });
});

describe("history", () => {
  it("fetchHistory sends optional limit and handles errors", async () => {
    mockFetch(() => jsonResponse({ history: [trackA, trackB] }));
    expect(await fetchHistory(25)).toEqual([trackA, trackB]);
    expect(calls[0]?.url).toBe(`${BRIDGE_URL}/store/history?limit=25`);

    mockFetch(() => jsonResponse([trackB]));
    expect(await fetchHistory()).toEqual([trackB]);
    expect(calls[1]?.url).toBe(`${BRIDGE_URL}/store/history`);

    mockFetch(() => malformedJsonResponse(200));
    expect(await fetchHistory(10)).toEqual([]);

    mockFetch(() => {
      throw new Error("offline");
    });
    expect(await fetchHistory(10)).toEqual([]);
  });

  it("recordHistoryPlay wraps payload in { track } and never throws when offline", async () => {
    mockFetch(() => jsonResponse({ ok: true, entry: { id: 1, ...trackA, playedAtMs: 123 } }, 201));
    await recordHistoryPlay(trackA);
    expect(calls[0]?.url).toBe(`${BRIDGE_URL}/store/history`);
    expect(calls[0]?.init?.method).toBe("POST");
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ track: trackA });

    mockFetch(() => {
      throw new Error("offline");
    });
    await expect(recordHistoryPlay(trackA)).resolves.toBeUndefined();
  });
});

describe("queue state", () => {
  it("fetchQueueState and saveQueueState use canonical activeVideoId and derive currentIndex", async () => {
    const queue: StoredQueueState = {
      activeVideoId: "vid_b",
      items: [trackA, trackB],
      positionMs: 42000,
      updatedAtMs: 1_700_000_001_000,
    };

    mockFetch(() => jsonResponse({ ok: true, queue }));
    expect(await fetchQueueState()).toEqual({
      ...queue,
      currentIndex: 1,
    });
    expect(calls[0]?.url).toBe(`${BRIDGE_URL}/store/queue`);
    expect(calls[0]?.init?.method).toBe("GET");

    // Reordered items still resolve to the matching track via activeVideoId.
    mockFetch(() =>
      jsonResponse({
        ok: true,
        queue: { activeVideoId: "vid_b", items: [trackB, trackA], positionMs: 1200 },
      })
    );
    expect(await fetchQueueState()).toEqual({
      activeVideoId: "vid_b",
      items: [trackB, trackA],
      currentIndex: 0,
      positionMs: 1200,
    });

    // Explicit activeVideoId: null stays null even if currentIndex is present.
    mockFetch(() =>
      jsonResponse({ activeVideoId: null, items: [trackA], currentIndex: 0, positionMs: -10 })
    );
    expect(await fetchQueueState()).toEqual({
      activeVideoId: null,
      items: [trackA],
      positionMs: 0,
    });

    // Legacy currentIndex fallback when activeVideoId is omitted.
    mockFetch(() =>
      jsonResponse({ items: [trackA], currentIndex: 99, positionMs: -10 })
    );
    expect(await fetchQueueState()).toEqual({
      activeVideoId: "vid_a",
      items: [trackA],
      currentIndex: 0,
      positionMs: 0,
    });

    mockFetch(() => jsonResponse({ ok: true }));
    await saveQueueState(queue);
    expect(calls[4]?.url).toBe(`${BRIDGE_URL}/store/queue`);
    expect(calls[4]?.init?.method).toBe("PUT");
    expect(JSON.parse(String(calls[4]?.init?.body))).toEqual({
      activeVideoId: "vid_b",
      positionMs: 42000,
      items: [trackA, trackB],
    });

    mockFetch(() => {
      throw new Error("offline");
    });
    expect(await fetchQueueState()).toBeNull();
    await expect(saveQueueState(queue)).resolves.toBeUndefined();

    mockFetch(() => malformedJsonResponse(200));
    expect(await fetchQueueState()).toBeNull();
  });

  it("round-trips duplicate-track occurrence identity (activeEntryId, activeIndex, entryId)", async () => {
    const a1: StoredTrack = { ...trackA, entryId: "e1" };
    const b1: StoredTrack = { ...trackB, entryId: "e2" };
    const a2: StoredTrack = { ...trackA, entryId: "e3" };

    const queue: StoredQueueState = {
      activeVideoId: a2.videoId,
      activeEntryId: "e3",
      activeIndex: 2,
      items: [a1, b1, a2],
      positionMs: 18_500,
    };

    mockFetch(() => jsonResponse({ ok: true, queue }));
    expect(await fetchQueueState()).toEqual({
      ...queue,
      currentIndex: 2,
    });

    mockFetch(() => jsonResponse({ ok: true }));
    await saveQueueState(queue);
    expect(JSON.parse(String(calls[1]?.init?.body))).toEqual({
      activeVideoId: a2.videoId,
      activeEntryId: "e3",
      activeIndex: 2,
      positionMs: 18_500,
      items: [a1, b1, a2],
    });
  });
});

describe("settings", () => {
  it("fetchSettings and saveSetting round-trip and handle malformed/offline", async () => {
    mockFetch(() => jsonResponse({ settings: { volume: 0.85, theme: "obsidian" } }));
    expect(await fetchSettings()).toEqual({ volume: 0.85, theme: "obsidian" });
    expect(calls[0]?.url).toBe(`${BRIDGE_URL}/store/settings`);
    expect(calls[0]?.init?.method).toBe("GET");

    mockFetch(() => jsonResponse({ ok: true }));
    expect(await saveSetting("volume", 0.5)).toBe(true);
    expect(calls[1]?.url).toBe(`${BRIDGE_URL}/store/settings/volume`);
    expect(calls[1]?.init?.method).toBe("PUT");
    expect(JSON.parse(String(calls[1]?.init?.body))).toEqual({ key: "volume", value: 0.5 });

    const beforeEmpty = calls.length;
    expect(await saveSetting("   ", true)).toBe(false);
    expect(await saveSetting("volume", undefined)).toBe(false);
    expect(calls.length).toBe(beforeEmpty);

    mockFetch(() => malformedJsonResponse(200));
    expect(await fetchSettings()).toBeNull();

    mockFetch(() => jsonResponse({ ok: false }, 500));
    expect(await saveSetting("theme", "light")).toBe(false);

    mockFetch(() => {
      throw new Error("offline");
    });
    expect(await fetchSettings()).toBeNull();
    expect(await saveSetting("theme", "light")).toBe(false);
  });
});

describe("integration with local_store shapes", () => {
  it("round-trips likes, playlists, history, queue, and settings through real local_store", async () => {
    const store = createLocalStore(":memory:");
    try {
      mockFetch((url, init) => {
        const parsedUrl = new URL(url);
        const path = parsedUrl.pathname;
        const method = init?.method ?? "GET";
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};

        if (method === "GET" && path === "/store/likes") {
          return jsonResponse({ ok: true, likes: store.listLikes() });
        }
        if (method === "POST" && path === "/store/likes/toggle") {
          if (!body.track || typeof body.track !== "object" || Array.isArray(body.track)) {
            return jsonResponse({ ok: false, error: "track must be an object" }, 400);
          }
          return jsonResponse({ ok: true, ...store.toggleLike(body.track as TrackInput) });
        }
        if (method === "GET" && path === "/store/playlists") {
          return jsonResponse({ ok: true, playlists: store.listPlaylists() });
        }
        if (method === "POST" && path === "/store/playlists") {
          const playlist = store.createPlaylist(
            String(body.name ?? ""),
            typeof body.description === "string" ? body.description : null
          );
          return jsonResponse({ ok: true, playlist }, 201);
        }
        if (path.startsWith("/store/playlists/")) {
          const parts = path.slice("/store/playlists/".length).split("/");
          if (parts.length === 1 && method === "GET") {
            const playlist = store.getPlaylist(decodeURIComponent(parts[0]));
            return playlist
              ? jsonResponse({ ok: true, playlist })
              : jsonResponse({ ok: false, error: "playlist not found" }, 404);
          }
          if (parts.length === 2 && parts[1] === "tracks" && method === "POST") {
            if (!body.track || typeof body.track !== "object" || Array.isArray(body.track)) {
              return jsonResponse({ ok: false, error: "track must be an object" }, 400);
            }
            const item = store.addTrackToPlaylist(decodeURIComponent(parts[0]), body.track as TrackInput);
            return item
              ? jsonResponse({ ok: true, item }, 201)
              : jsonResponse({ ok: false, error: "playlist not found" }, 404);
          }
          if (parts.length === 3 && parts[1] === "tracks" && method === "DELETE") {
            const deleted = store.removeTrackFromPlaylist(
              decodeURIComponent(parts[0]),
              decodeURIComponent(parts[2])
            );
            return deleted
              ? jsonResponse({ ok: true, deleted: true })
              : jsonResponse({ ok: false, error: "not found" }, 404);
          }
          if (parts.length === 1 && method === "DELETE") {
            const deleted = store.deletePlaylist(decodeURIComponent(parts[0]));
            return deleted
              ? jsonResponse({ ok: true, deleted: true })
              : jsonResponse({ ok: false, error: "not found" }, 404);
          }
        }
        if (method === "GET" && path === "/store/history") {
          return jsonResponse({ ok: true, history: store.listHistory(50) });
        }
        if (method === "POST" && path === "/store/history") {
          if (!body.track || typeof body.track !== "object" || Array.isArray(body.track)) {
            return jsonResponse({ ok: false, error: "track must be an object" }, 400);
          }
          return jsonResponse({ ok: true, entry: store.recordPlay(body.track as TrackInput) }, 201);
        }
        if (method === "GET" && path === "/store/queue") {
          return jsonResponse({ ok: true, queue: store.getQueueState() });
        }
        if (method === "PUT" && path === "/store/queue") {
          const queue = store.saveQueueState({
            activeVideoId: typeof body.activeVideoId === "string" ? body.activeVideoId : null,
            positionMs: typeof body.positionMs === "number" ? body.positionMs : 0,
            items: body.items as TrackInput[],
          });
          return jsonResponse({ ok: true, queue });
        }
        if (method === "GET" && path === "/store/settings") {
          return jsonResponse({ ok: true, settings: store.getAllSettings() });
        }
        if (method === "PUT" && path.startsWith("/store/settings/")) {
          const key = decodeURIComponent(path.slice("/store/settings/".length));
          store.setSetting(key, body.value);
          return jsonResponse({ ok: true, key, value: body.value });
        }
        return jsonResponse({ ok: false, error: "not found" }, 404);
      });

      expect(await toggleLikeTrack(trackA)).toEqual({ ok: true, liked: true });
      expect(await fetchLikes()).toEqual([trackA]);

      const created = await createPlaylist("Roadtrip", "Evening drive");
      expect(created).not.toBeNull();
      expect(created?.trackCount).toBe(0);
      expect(await addTrackToPlaylist(created!.id, trackA)).toBe(true);
      expect(await addTrackToPlaylist(created!.id, trackB)).toBe(true);

      const list = await fetchPlaylists();
      expect(list.length).toBe(1);
      expect(list[0]?.trackCount).toBe(2);

      const trackANoAlbum: StoredTrack = {
        videoId: trackA.videoId,
        title: trackA.title,
        artist: trackA.artist,
        thumbnailUrl: trackA.thumbnailUrl,
        durationMs: trackA.durationMs,
      };

      const detail = await fetchPlaylistDetail(created!.id);
      expect(detail?.trackCount).toBe(2);
      expect(detail?.tracks).toEqual([trackANoAlbum, trackB]);

      expect(await removeTrackFromPlaylist(created!.id, trackA.videoId)).toBe(true);
      const afterRemove = await fetchPlaylistDetail(created!.id);
      expect(afterRemove?.trackCount).toBe(1);
      expect(afterRemove?.tracks).toEqual([trackB]);

      await recordHistoryPlay(trackA);
      expect(await fetchHistory(10)).toEqual([trackANoAlbum]);

      await saveQueueState({ activeVideoId: trackB.videoId, items: [trackA, trackB], positionMs: 15000 });
      const restored = await fetchQueueState();
      expect(restored?.activeVideoId).toBe(trackB.videoId);
      expect(restored?.currentIndex).toBe(1);
      expect(restored?.positionMs).toBe(15000);
      expect(restored?.items).toEqual([trackA, trackB]);

      expect(await saveSetting("volume", 85)).toBe(true);
      expect(await fetchSettings()).toEqual({ volume: 85 });

      expect(await deletePlaylist(created!.id)).toBe(true);
      expect(await fetchPlaylists()).toEqual([]);
    } finally {
      store.close();
    }
  });
});

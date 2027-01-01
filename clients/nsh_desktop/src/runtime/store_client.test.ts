import { describe, expect, it } from "bun:test";
import type { Track } from "../model/player_model";
import type { MediaServiceClient, StoreClient, StoredQueueSnapshot } from "../model/v1_contracts";
import {
  createStoreClient,
  mapStoredDownloads,
  mapStoredQueueSnapshot,
  type ExtendedStoreClient,
  type StoredDownloadRecord,
  type StoredDownloadStatus,
} from "./store_client";

interface RequestCall {
  path: string;
  method: string;
  body: unknown;
}

type Handler = (path: string, method: string, body: unknown) => unknown;

function makeStoreClient(handler: Handler) {
  const calls: RequestCall[] = [];
  const request = async <T>(path: string, init?: RequestInit): Promise<T> => {
    const method = init?.method ?? "GET";
    let body: unknown = undefined;
    if (typeof init?.body === "string") {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    calls.push({ path, method, body });
    return (await handler(path, method, body)) as T;
  };
  const media = { request } as unknown as MediaServiceClient;
  return { client: createStoreClient(media), calls };
}

const sampleTrack: Track = {
  videoId: "vid_new",
  title: "New Song",
  artist: "Artist",
  album: "Album",
  durationSec: 180,
  artworkUrl: "https://img.example/2.jpg",
};

describe("store_client", () => {
  it("reads likes variants, maps stored tracks, and toggles likes idempotently", async () => {
    const likes = [
      {
        videoId: "vid1",
        title: "Liked",
        artist: "Art",
        album: "Alb",
        thumbnailUrl: "https://img.example/1.jpg",
        durationMs: 123456,
      },
    ];
    const { client, calls } = makeStoreClient((path, method) => {
      if (path === "/store/likes" && method === "GET") return { ok: true, likes };
      if (path === "/store/likes/toggle" && method === "POST") return { ok: true, liked: true };
      throw new Error("unexpected " + method + " " + path);
    });

    const mapped = await client.getLikes();
    expect(mapped).toEqual([
      {
        videoId: "vid1",
        title: "Liked",
        artist: "Art",
        album: "Alb",
        artworkUrl: "https://img.example/1.jpg",
        durationSec: 123.46,
      },
    ]);

    await client.like(mapped[0]!);
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(0);

    await client.like(sampleTrack);
    const postsAfterLike = calls.filter((call) => call.method === "POST" && call.path === "/store/likes/toggle");
    expect(postsAfterLike).toHaveLength(1);
    expect(postsAfterLike[0]?.body).toEqual({
      track: {
        videoId: "vid_new",
        title: "New Song",
        artist: "Artist",
        album: "Album",
        thumbnailUrl: "https://img.example/2.jpg",
        durationMs: 180000,
      },
    });

    await client.unlike("missing");
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(1);

    await client.unlike("vid1");
    const postsAfterUnlike = calls.filter((call) => call.method === "POST" && call.path === "/store/likes/toggle");
    expect(postsAfterUnlike).toHaveLength(2);
    expect((postsAfterUnlike[1]?.body as { track: { videoId: string } }).track.videoId).toBe("vid1");

    const variant = makeStoreClient((_path, _method, body) => {
      void body;
      return { ok: true, tracks: [{ videoId: "vid9", title: "Variant", artist: "A" }] };
    });
    expect((await variant.client.getLikes()).map((item) => item.videoId)).toEqual(["vid9"]);

    const failing = makeStoreClient(() => {
      throw new Error("offline");
    });
    expect(await failing.client.getLikes()).toEqual([]);
    await expect(failing.client.like(sampleTrack)).rejects.toThrow();
  });

  it("gets history with default limit and records history best-effort", async () => {
    const { client, calls } = makeStoreClient((path, method) => {
      if (path === "/store/history?limit=24" && method === "GET") {
        return { ok: true, history: [{ videoId: "h1", title: "Hist", artist: "A", durationMs: 64000 }] };
      }
      if (path === "/store/history" && method === "POST") return { ok: true };
      throw new Error("unexpected " + method + " " + path);
    });

    const history = await client.getHistory();
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ videoId: "h1", durationSec: 64 });
    expect(calls[0]?.path).toBe("/store/history?limit=24");

    await client.recordHistory(sampleTrack);
    const post = calls.find((call) => call.method === "POST");
    expect(post?.path).toBe("/store/history");
    expect((post?.body as { track: { videoId: string; durationMs: number } }).track).toMatchObject({
      videoId: "vid_new",
      durationMs: 180000,
    });

    const failing = makeStoreClient(() => {
      throw new Error("offline");
    });
    await expect(failing.client.recordHistory(sampleTrack)).resolves.toBeUndefined();
    expect(await failing.client.getHistory()).toEqual([]);
  });

  it("lists, creates, and updates playlists", async () => {
    const { client, calls } = makeStoreClient((path, method, body) => {
      if (path === "/store/playlists" && method === "GET") {
        return {
          ok: true,
          playlists: [{ id: "pl1", name: "Favorites", updatedAtMs: 1000.4 }],
        };
      }
      if (path === "/store/playlists/pl1" && method === "GET") {
        return {
          ok: true,
          playlist: {
            id: "pl1",
            name: "Favorites",
            items: [{ videoId: "vid1", title: "One", artist: "Artist", durationMs: 60000 }],
          },
        };
      }
      if (path === "/store/playlists" && method === "POST") {
        if ((body as { name?: string } | undefined)?.name === "New") return { ok: false };
        return { ok: true, playlist: { id: "pl2", name: "Road Trip", createdAtMs: 5000 } };
      }
      if (path === "/store/playlists/pl1/tracks" && method === "POST") return { ok: true };
      if (path === "/store/playlists/pl1" && method === "DELETE") return { ok: true };
      throw new Error("unexpected " + method + " " + path);
    });

    const playlists = await client.getPlaylists();
    expect(playlists).toEqual([
      {
        id: "pl1",
        name: "Favorites",
        updatedAtMs: 1000,
        tracks: [{ videoId: "vid1", title: "One", artist: "Artist", durationSec: 60 }],
      },
    ]);

    const created = await client.createPlaylist("Road Trip");
    expect(created).toEqual({ id: "pl2", name: "Road Trip", tracks: [], updatedAtMs: 5000 });
    expect(calls.find((call) => call.path === "/store/playlists" && call.method === "POST")?.body).toEqual({
      name: "Road Trip",
    });

    await client.addToPlaylist("pl1", sampleTrack);
    const addCall = calls.find((call) => call.path === "/store/playlists/pl1/tracks");
    expect(addCall?.method).toBe("POST");
    expect((addCall?.body as { track: { videoId: string } }).track.videoId).toBe("vid_new");

    await client.deletePlaylist("pl1");
    expect(calls.find((call) => call.path === "/store/playlists/pl1" && call.method === "DELETE")).toBeTruthy();

    await expect(client.createPlaylist("   ")).rejects.toThrow("Playlist name is required.");
    await expect(client.createPlaylist("New")).rejects.toThrow("Couldn't create playlist.");
    await expect(client.addToPlaylist("", sampleTrack)).rejects.toThrow("Invalid playlist.");
  });

  it("reads and updates the four settings keys safely", async () => {
    const { client, calls } = makeStoreClient((path, method) => {
      if (path === "/store/settings" && method === "GET") {
        return {
          ok: true,
          settings: { theme: "studio_dark", reduceMotion: true, boostEnabled: false, volume: "125" },
        };
      }
      if (path.startsWith("/store/settings/") && method === "PUT") return { ok: true };
      throw new Error("unexpected " + method + " " + path);
    });

    expect(await client.getSettings()).toEqual({
      theme: "studio_dark",
      reduceMotion: true,
      boostEnabled: false,
      volume: 125,
    });

    const saved = await client.saveSettings({ theme: "paper_light", volume: 180, boostEnabled: true });
    expect(saved).toEqual({
      theme: "paper_light",
      reduceMotion: true,
      boostEnabled: true,
      volume: 180,
    });
    const puts = calls.filter((call) => call.method === "PUT");
    expect(puts.map((call) => call.path)).toEqual([
      "/store/settings/theme",
      "/store/settings/reduceMotion",
      "/store/settings/boostEnabled",
      "/store/settings/volume",
    ]);
    expect(puts.map((call) => call.body)).toEqual([
      { key: "theme", value: "paper_light" },
      { key: "reduceMotion", value: true },
      { key: "boostEnabled", value: true },
      { key: "volume", value: 180 },
    ]);

    const offline = makeStoreClient(() => {
      throw new Error("offline");
    });
    expect(await offline.client.getSettings()).toEqual({
      theme: "system",
      reduceMotion: false,
      boostEnabled: false,
      volume: 100,
    });
  });

  it("reads and saves queue snapshots with revision metadata", async () => {
    const queueResponse = {
      ok: true,
      queue: {
        activeVideoId: "vid2",
        activeEntryId: "qe2",
        activeIndex: 1,
        positionMs: 4200.4,
        items: [
          { entryId: "qe1", videoId: "vid1", title: "One", artist: "A1" },
          { entryId: "qe2", videoId: "vid2", title: "Two", artist: "A2", durationMs: 90000 },
        ],
      },
      bridgeEpochId: "epoch-q",
      committedQueueRev: 2,
    };
    const snapshot: StoredQueueSnapshot = {
      entries: [
        { entryId: "qe1", track: { videoId: "vid1", title: "One", artist: "A1" }, source: "user" },
        {
          entryId: "qe2",
          track: { videoId: "vid2", title: "Two", artist: "A2", durationSec: 90 },
          source: "user",
        },
      ],
      activeEntryId: "qe2",
      activeIndex: 1,
      positionMs: 4300.9,
    };
    const { client, calls } = makeStoreClient((path, method) => {
      if (path === "/store/queue" && method === "GET") return queueResponse;
      if (path === "/store/queue" && method === "PUT") {
        return { ok: true, bridgeEpochId: "bridge-e", committedQueueRev: 7 };
      }
      throw new Error("unexpected " + method + " " + path);
    });

    const queue = await client.getQueue();
    expect(queue).toMatchObject({ activeEntryId: "qe2", activeIndex: 1, positionMs: 4200 });
    expect(queue?.entries.map((entry) => entry.entryId)).toEqual(["qe1", "qe2"]);
    expect(queue?.entries[1]?.track.durationSec).toBe(90);

    const saved = await client.saveQueue(snapshot);
    expect(saved).toEqual({ bridgeEpochId: "bridge-e", committedQueueRev: 7 });
    const put = calls.find((call) => call.method === "PUT");
    expect(put?.body).toEqual({
      activeVideoId: "vid2",
      activeEntryId: "qe2",
      activeIndex: 1,
      positionMs: 4301,
      items: [
        { videoId: "vid1", title: "One", artist: "A1", entryId: "qe1" },
        { videoId: "vid2", title: "Two", artist: "A2", durationMs: 90000, entryId: "qe2" },
      ],
    });

    const fallback = mapStoredQueueSnapshot({
      ok: true,
      queue: {
        activeEntryId: "missing",
        activeIndex: 1,
        positionMs: -5,
        items: [
          { entryId: "a", videoId: "v1", title: "V1", artist: "A" },
          { entryId: "b", videoId: "v2", title: "V2", artist: "A" },
        ],
      },
    });
    expect(fallback).toMatchObject({ activeEntryId: "b", activeIndex: 1, positionMs: 0 });

    const failing = makeStoreClient(() => {
      throw new Error("offline");
    });
    expect(await failing.client.getQueue()).toBeNull();
  });

  it("renames playlists with trimmed names, preserved tracks, and clean failures", async () => {
    const { client, calls } = makeStoreClient((path, method, body) => {
      if (path === "/store/playlists/pl%2F1%20a" && method === "PATCH") {
        return {
          ok: true,
          playlist: {
            id: "pl/1 a",
            name: (body as { name: string }).name,
            updatedAtMs: 2000.4,
            tracks: [{ videoId: "v1", title: "One", artist: "A", durationMs: 60000 }],
          },
        };
      }
      if (path === "/store/playlists/pl2" && method === "PATCH") {
        return { ok: true, playlist: { id: "pl2", name: "Renamed", createdAtMs: 1500 } };
      }
      if (path === "/store/playlists/pl3" && method === "PATCH") {
        return {
          ok: true,
          playlist: { id: "pl3", name: "Items", items: [{ videoId: "v3", title: "Three", artist: "B" }] },
        };
      }
      if (path === "/store/playlists/bad" && method === "PATCH") return { ok: false };
      if (path === "/store/playlists/garbled" && method === "PATCH") return "not-json";
      throw new Error("unexpected " + method + " " + path);
    });

    const renamed = await client.renamePlaylist("pl/1 a", "  Road Trip  ");
    expect(renamed).toEqual({
      id: "pl/1 a",
      name: "Road Trip",
      updatedAtMs: 2000,
      tracks: [{ videoId: "v1", title: "One", artist: "A", durationSec: 60 }],
    });
    const patch = calls.find((call) => call.method === "PATCH");
    expect(patch?.path).toBe("/store/playlists/pl%2F1%20a");
    expect(patch?.body).toEqual({ name: "Road Trip" });

    const noTracks = await client.renamePlaylist("pl2", "Renamed");
    expect(noTracks).toEqual({ id: "pl2", name: "Renamed", tracks: [], updatedAtMs: 1500 });

    const itemTracks = await client.renamePlaylist("pl3", "Items");
    expect(itemTracks.tracks.map((track) => track.videoId)).toEqual(["v3"]);

    await expect(client.renamePlaylist("", "Name")).rejects.toThrow("Invalid playlist.");
    await expect(client.renamePlaylist("pl1", "   ")).rejects.toThrow("Playlist name is required.");
    await expect(client.renamePlaylist("bad", "Name")).rejects.toThrow("Couldn't rename playlist.");
    await expect(client.renamePlaylist("garbled", "Name")).rejects.toThrow("Couldn't rename playlist.");

    const offline = makeStoreClient(() => {
      throw new Error("offline");
    });
    await expect(offline.client.renamePlaylist("pl1", "Name")).rejects.toThrow("Couldn't rename playlist.");
  });

  it("reorders playlists with encoded ids, sanitized order, mapped tracks, and clean failures", async () => {
    const { client, calls } = makeStoreClient((path, method, body) => {
      if (path === "/store/playlists/p%2F1%20a/order" && method === "PUT") {
        expect(body).toEqual({ orderedVideoIds: ["v2", "v3"] });
        return {
          ok: true,
          playlist: {
            id: "p/1 a",
            name: "Queue",
            updatedAtMs: 3000.6,
            tracks: [
              { videoId: "v2", title: "Two", artist: "A", durationMs: 90000 },
              { videoId: "v3", title: "Three", artist: "B" },
            ],
          },
        };
      }
      if (path === "/store/playlists/items/order" && method === "PUT") {
        return {
          ok: true,
          playlist: {
            id: "pl-items",
            name: "Items",
            createdAtMs: 1500,
            items: [{ videoId: "v4", title: "Four", artist: "C" }],
          },
        };
      }
      if (path === "/store/playlists/root/order" && method === "PUT") {
        return {
          ok: true,
          id: "pl-root",
          name: "Root",
          updatedAtMs: 2500,
          items: [{ videoId: "v5", title: "Five", artist: "D" }],
        };
      }
      if (path === "/store/playlists/bad/order" && method === "PUT") return { ok: false };
      if (path === "/store/playlists/garbled/order" && method === "PUT") return "not-json";
      throw new Error("unexpected " + method + " " + path);
    });

    const reordered = await client.reorderPlaylist("p/1 a", ["  v2 ", "", "   ", "v3", 42 as unknown as string]);
    const put = calls.find((call) => call.method === "PUT");
    expect(put?.path).toBe("/store/playlists/p%2F1%20a/order");
    expect(put?.body).toEqual({ orderedVideoIds: ["v2", "v3"] });
    expect(reordered).toEqual({
      id: "p/1 a",
      name: "Queue",
      updatedAtMs: 3001,
      tracks: [
        { videoId: "v2", title: "Two", artist: "A", durationSec: 90 },
        { videoId: "v3", title: "Three", artist: "B" },
      ],
    });

    const items = await client.reorderPlaylist("items", ["v4"]);
    expect(items).toEqual({
      id: "pl-items",
      name: "Items",
      updatedAtMs: 1500,
      tracks: [{ videoId: "v4", title: "Four", artist: "C" }],
    });

    const root = await client.reorderPlaylist("root", ["v5"]);
    expect(root).toEqual({
      id: "pl-root",
      name: "Root",
      updatedAtMs: 2500,
      tracks: [{ videoId: "v5", title: "Five", artist: "D" }],
    });

    await expect(client.reorderPlaylist("   ", ["v1"])).rejects.toThrow("Invalid playlist.");
    await expect(
      client.reorderPlaylist("pl1", "v1" as unknown as string[]),
    ).rejects.toThrow("Invalid track order.");
    await expect(client.reorderPlaylist("bad", ["v1"])).rejects.toThrow("Couldn't reorder playlist.");
    await expect(client.reorderPlaylist("garbled", ["v1"])).rejects.toThrow("Couldn't reorder playlist.");

    const offline = makeStoreClient(() => {
      throw new Error("offline");
    });
    await expect(offline.client.reorderPlaylist("pl1", ["v1"])).rejects.toThrow("Couldn't reorder playlist.");
  });

  it("removes tracks from playlists with encoded ids and clear failures", async () => {
    const { client, calls } = makeStoreClient((path, method) => {
      if (path === "/store/playlists/p%201/tracks/v%2F2%20x" && method === "DELETE") return { ok: true };
      if (path === "/store/playlists/plf/tracks/v" && method === "DELETE") return { ok: false };
      throw new Error("unexpected " + method + " " + path);
    });

    await client.removeFromPlaylist("p 1", "v/2 x");
    const del = calls.find((call) => call.method === "DELETE");
    expect(del?.path).toBe("/store/playlists/p%201/tracks/v%2F2%20x");

    await expect(client.removeFromPlaylist("", "v1")).rejects.toThrow("Invalid playlist.");
    await expect(client.removeFromPlaylist("pl1", "   ")).rejects.toThrow("Invalid track.");
    await expect(client.removeFromPlaylist("plf", "v")).rejects.toThrow(
      "Couldn't remove track from playlist.",
    );

    const offline = makeStoreClient(() => {
      throw new Error("offline");
    });
    await expect(offline.client.removeFromPlaylist("pl1", "v1")).rejects.toThrow(
      "Couldn't remove track from playlist.",
    );
  });

  it("clears history with DELETE and clean failures", async () => {
    const { client, calls } = makeStoreClient((path, method) => {
      if (path === "/store/history" && method === "DELETE") return { ok: true };
      throw new Error("unexpected " + method + " " + path);
    });
    await client.clearHistory();
    expect(calls.map((call) => ({ path: call.path, method: call.method }))).toEqual([
      { path: "/store/history", method: "DELETE" },
    ]);

    const rejected = makeStoreClient(() => ({ ok: false }));
    await expect(rejected.client.clearHistory()).rejects.toThrow("Couldn't clear history.");

    const offline = makeStoreClient(() => {
      throw new Error("offline");
    });
    await expect(offline.client.clearHistory()).rejects.toThrow("Couldn't clear history.");
  });

  it("maps stored downloads defensively and returns empty on failures", async () => {
    const mapped = mapStoredDownloads({
      ok: true,
      downloads: [
        {
          videoId: "v1",
          track: sampleTrack,
          status: "downloading",
          progressPct: 150,
          bytesDownloaded: 1024.6,
          totalBytes: -5,
          error: "  disk full  ",
          addedAtMs: 1000.4,
          updatedAtMs: 2500.6,
        },
        {
          videoId: "v2",
          title: "Flat Record",
          artist: "B",
          status: "mystery",
          progressPct: "42.5",
          createdAtMs: 3000,
        },
        { videoId: "v3", track: { videoId: "v3", title: "Neg", artist: "C" }, status: "paused", progressPct: -20 },
        null,
        "garbage",
        [],
        { title: "No Id" },
        { videoId: 123, title: "Numeric Id" },
        { videoId: "v4", track: { title: "No Track Id" } },
      ],
    });
    expect(mapped).toEqual([
      {
        videoId: "v1",
        track: sampleTrack,
        status: "downloading",
        progressPct: 100,
        bytesDownloaded: 1025,
        totalBytes: 0,
        error: "disk full",
        addedAtMs: 1000,
        updatedAtMs: 2501,
      },
      {
        videoId: "v2",
        track: { videoId: "v2", title: "Flat Record", artist: "B" },
        status: "queued",
        progressPct: 42.5,
        addedAtMs: 3000,
        updatedAtMs: 3000,
      },
      {
        videoId: "v3",
        track: { videoId: "v3", title: "Neg", artist: "C" },
        status: "paused",
        progressPct: 0,
        addedAtMs: 0,
        updatedAtMs: 0,
      },
    ]);

    expect(mapStoredDownloads([{ videoId: "v9", track: { videoId: "v9", title: "T", artist: "A" }, status: "completed", progressPct: 100 }])).toEqual([
      {
        videoId: "v9",
        track: { videoId: "v9", title: "T", artist: "A" },
        status: "completed",
        progressPct: 100,
        addedAtMs: 0,
        updatedAtMs: 0,
      },
    ]);
    expect(mapStoredDownloads(null)).toEqual([]);
    expect(mapStoredDownloads({ ok: true })).toEqual([]);

    const { client, calls } = makeStoreClient((path, method) => {
      if (path === "/store/downloads" && method === "GET") {
        return {
          ok: true,
          items: [{ videoId: "v1", track: sampleTrack, status: "completed", progressPct: 100, addedAtMs: 10 }],
        };
      }
      throw new Error("unexpected " + method + " " + path);
    });
    const downloads = await client.getDownloads();
    expect(calls[0]?.path).toBe("/store/downloads");
    expect(downloads).toHaveLength(1);
    expect(downloads[0]).toMatchObject({ videoId: "v1", status: "completed", progressPct: 100 });

    const blocked = makeStoreClient(() => ({ ok: false, downloads: [{ videoId: "v1" }] }));
    expect(await blocked.client.getDownloads()).toEqual([]);

    const garbage = makeStoreClient(() => "oops");
    expect(await garbage.client.getDownloads()).toEqual([]);

    const offline = makeStoreClient(() => {
      throw new Error("offline");
    });
    expect(await offline.client.getDownloads()).toEqual([]);
  });

  it("saves downloads with sanitized wire bodies and validates input", async () => {
    const baseRecord: StoredDownloadRecord = {
      videoId: "vid/1 x",
      track: sampleTrack,
      status: "downloading",
      progressPct: 140,
      bytesDownloaded: 524288,
      totalBytes: 1000000,
      error: "  retry  ",
      addedAtMs: 1000.4,
      updatedAtMs: 2500.6,
    };
    const { client, calls } = makeStoreClient((path, method) => {
      if (path === "/store/downloads/vid%2F1%20x" && method === "PUT") return { ok: true };
      if (path === "/store/downloads/vid_clamp" && method === "PUT") return { ok: true };
      if (path === "/store/downloads/rejected" && method === "PUT") return { ok: false };
      throw new Error("unexpected " + method + " " + path);
    });

    await client.saveDownload(baseRecord);
    const put = calls.find((call) => call.method === "PUT");
    expect(put?.path).toBe("/store/downloads/vid%2F1%20x");
    expect(put?.body).toEqual({
      track: {
        videoId: "vid_new",
        title: "New Song",
        artist: "Artist",
        album: "Album",
        thumbnailUrl: "https://img.example/2.jpg",
        durationMs: 180000,
      },
      status: "downloading",
      progressPct: 100,
      bytesDownloaded: 524288,
      totalBytes: 1000000,
      error: "retry",
      addedAtMs: 1000,
      updatedAtMs: 2501,
    });

    await client.saveDownload({
      videoId: "vid_clamp",
      track: sampleTrack,
      status: "queued",
      progressPct: -25,
      addedAtMs: 50,
      updatedAtMs: 75,
    });
    const clampCall = calls.find((call) => call.path === "/store/downloads/vid_clamp");
    expect(clampCall?.body).toEqual({
      track: {
        videoId: "vid_new",
        title: "New Song",
        artist: "Artist",
        album: "Album",
        thumbnailUrl: "https://img.example/2.jpg",
        durationMs: 180000,
      },
      status: "queued",
      progressPct: 0,
      addedAtMs: 50,
      updatedAtMs: 75,
    });

    await expect(
      client.saveDownload({ ...baseRecord, videoId: "   " }),
    ).rejects.toThrow("Invalid download.");
    await expect(
      client.saveDownload(null as unknown as StoredDownloadRecord),
    ).rejects.toThrow("Invalid download.");
    await expect(
      client.saveDownload({
        ...baseRecord,
        track: { title: "No Id", artist: "A" } as unknown as Track,
      }),
    ).rejects.toThrow("Invalid download track.");
    await expect(
      client.saveDownload({
        ...baseRecord,
        status: "bogus" as StoredDownloadStatus,
      }),
    ).rejects.toThrow("Invalid download status.");
    await expect(
      client.saveDownload({ ...baseRecord, videoId: "rejected" }),
    ).rejects.toThrow("Couldn't save download.");

    const offline = makeStoreClient(() => {
      throw new Error("offline");
    });
    await expect(offline.client.saveDownload(baseRecord)).rejects.toThrow("Couldn't save download.");
  });

  it("removes downloads with encoded ids and clean failures", async () => {
    const { client, calls } = makeStoreClient((path, method) => {
      if (path === "/store/downloads/vid%2F1%20x" && method === "DELETE") return { ok: true };
      if (path === "/store/downloads/rejected" && method === "DELETE") return { ok: false };
      throw new Error("unexpected " + method + " " + path);
    });

    await client.removeDownload("vid/1 x");
    const del = calls.find((call) => call.method === "DELETE");
    expect(del?.path).toBe("/store/downloads/vid%2F1%20x");

    await expect(client.removeDownload("   ")).rejects.toThrow("Invalid download.");
    await expect(client.removeDownload("rejected")).rejects.toThrow("Couldn't remove download.");

    const offline = makeStoreClient(() => {
      throw new Error("offline");
    });
    await expect(offline.client.removeDownload("vid1")).rejects.toThrow("Couldn't remove download.");
  });

  it("keeps the extended client assignable to StoreClient", () => {
    const { client } = makeStoreClient(() => ({ ok: true }));
    const extended: ExtendedStoreClient = client;
    const legacy: StoreClient = client;
    expect(typeof extended.renamePlaylist).toBe("function");
    expect(typeof legacy.getLikes).toBe("function");
  });
});

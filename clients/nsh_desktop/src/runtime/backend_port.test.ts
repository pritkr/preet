import { describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { scanTextForExcluded } from "../../../../tools/check_no_excluded";
import { scanNoRawHex } from "../../../../tools/check_no_raw_hex";
import {
  encodeCommandPayload,
  frameControlPayload,
  IPC_CMD,
  PreetdClient,
  sanitizeIpcText,
  unframeControlPayload,
} from "../ipc";
import {
  ALL_THEMES,
  GLASS_FALLBACK_MAX_ALPHA,
  GLASS_FALLBACK_MIN_ALPHA,
  resolveTheme,
  TYPOGRAPHY,
  verifySolidInkContrast,
} from "../themes";
import {
  createHttpBridgeAdapter,
  defaultHttpBridgeAdapter,
  type HttpBridgeDeps,
} from "./http_bridge_adapter";
import type { StoredTrack } from "./store_client";

const SAMPLE_TRACK: StoredTrack = {
  videoId: "K3B8-klo5xc",
  title: "Kesariya",
  artist: "Arijit Singh",
  durationMs: 268_000,
};

function makeStubDeps(): { deps: HttpBridgeDeps; calls: Array<[string, unknown[]]> } {
  const calls: Array<[string, unknown[]]> = [];
  const rec = <T extends (...args: any[]) => any>(name: string, impl: T): T =>
    mock((...args: Parameters<T>) => {
      calls.push([name, args]);
      return impl(...args);
    }) as unknown as T;

  const deps: HttpBridgeDeps = {
    checkMediaBridge: rec("checkMediaBridge", async () => ({ ok: true, backend: "mpv" as const })),
    playStreamLive: rec("playStreamLive", async () => ({ ok: true, backend: "mpv" })),
    pauseLive: rec("pauseLive", async () => ({ ok: true })),
    resumeLive: rec("resumeLive", async () => ({ ok: true })),
    stopLive: rec("stopLive", async () => undefined),
    setVolumeLive: rec("setVolumeLive", async () => ({ ok: true })),
    seekLive: rec("seekLive", async () => ({ ok: true })),
    getStatusLive: rec("getStatusLive", async () => ({
      playing: true,
      paused: false,
      positionMs: 12_500,
      volumePct: 100,
      backend: "mpv" as const,
      ended: false,
      lastError: null,
    })),
    searchYouTubeMusic: rec("searchYouTubeMusic", async () => []),
    fetchExploreYouTubeMusic: rec("fetchExploreYouTubeMusic", async () => []),
    fetchStreamInfo: rec("fetchStreamInfo", async (videoId: string) => ({
      ok: true,
      videoId,
      title: "Kesariya",
      artist: "Arijit Singh",
      thumbnailUrl: "",
      durationMs: 268_000,
      audioUrl: "https://example.invalid/audio",
      mimeType: "audio/mp4",
      bitrate: 128_000,
    })),
    fetchUpNextQueue: rec("fetchUpNextQueue", async () => []),
    fetchSyncedLyrics: rec("fetchSyncedLyrics", async () => null),
    fetchCollectionDetail: rec("fetchCollectionDetail", async () => null),
    fetchLikes: rec("fetchLikes", async () => [SAMPLE_TRACK]),
    toggleLikeTrack: rec("toggleLikeTrack", async () => ({ ok: true, liked: true })),
    fetchPlaylists: rec("fetchPlaylists", async () => [{ id: "pl-1", name: "Favs", trackCount: 1 }]),
    fetchPlaylistDetail: rec("fetchPlaylistDetail", async (id: string) => ({
      id,
      name: "Favs",
      trackCount: 1,
      tracks: [SAMPLE_TRACK],
    })),
    createPlaylist: rec("createPlaylist", async (name: string) => ({
      id: "pl-2",
      name,
      trackCount: 0,
    })),
    deletePlaylist: rec("deletePlaylist", async () => true),
    addTrackToPlaylist: rec("addTrackToPlaylist", async () => true),
    removeTrackFromPlaylist: rec("removeTrackFromPlaylist", async () => true),
    fetchHistory: rec("fetchHistory", async () => [SAMPLE_TRACK]),
    recordHistoryPlay: rec("recordHistoryPlay", async () => undefined),
    fetchQueueState: rec("fetchQueueState", async () => ({
      activeVideoId: SAMPLE_TRACK.videoId,
      items: [SAMPLE_TRACK],
      positionMs: 0,
    })),
    saveQueueState: rec("saveQueueState", async () => undefined),
    fetchSettings: rec("fetchSettings", async () => ({ themeId: "studio" })),
    saveSetting: rec("saveSetting", async () => true),
    fetchAuthStatus: rec("fetchAuthStatus", async () => ({
      mode: "anonymous" as const,
      health: "anonymous" as const,
      channels: [],
    })),
    importAuthCookies: rec("importAuthCookies", async () => ({
      ok: true as const,
      status: { mode: "authenticated" as const, health: "ok" as const, channels: [] },
    })),
    refreshAuthSession: rec("refreshAuthSession", async () => ({
      ok: true as const,
      status: { mode: "authenticated" as const, health: "ok" as const, channels: [] },
    })),
    switchAuthChannel: rec("switchAuthChannel", async () => ({
      ok: true as const,
      status: { mode: "authenticated" as const, health: "ok" as const, channels: [] },
    })),
    signOutAuth: rec("signOutAuth", async () => ({
      ok: true as const,
      status: { mode: "anonymous" as const, health: "anonymous" as const, channels: [] },
    })),
  };

  return { deps, calls };
}

describe("MediaBackendPort / HttpBridgeAdapter contract", () => {
  test("exposes kind http_bridge and all four frozen namespaces", () => {
    expect(defaultHttpBridgeAdapter.kind).toBe("http_bridge");
    expect(typeof defaultHttpBridgeAdapter.playback.play).toBe("function");
    expect(typeof defaultHttpBridgeAdapter.catalog.search).toBe("function");
    expect(typeof defaultHttpBridgeAdapter.store.saveQueue).toBe("function");
    expect(typeof defaultHttpBridgeAdapter.auth.fetchStatus).toBe("function");
  });

  test("playback methods delegate with exact arguments and results", async () => {
    const { deps, calls } = makeStubDeps();
    const adapter = createHttpBridgeAdapter(deps);

    expect(await adapter.playback.checkHealth()).toEqual({ ok: true, backend: "mpv" });
    expect(
      await adapter.playback.play({
        url: "http://127.0.0.1:18923/stream/abc",
        volumePct: 120,
        startMs: 5_000,
        hlsManifestUrl: "https://example.invalid/master.m3u8",
        userAgent: "PreetTest/1.0",
        anonymousOnly: true,
      }),
    ).toEqual({ ok: true, backend: "mpv" });
    expect(await adapter.playback.pause()).toEqual({ ok: true });
    expect(await adapter.playback.resume()).toEqual({ ok: true });
    await adapter.playback.stop();
    expect(await adapter.playback.setVolume(100)).toEqual({ ok: true });
    expect(await adapter.playback.seek(30_000)).toEqual({ ok: true });
    expect((await adapter.playback.getStatus())?.positionMs).toBe(12_500);

    expect(calls).toEqual([
      ["checkMediaBridge", []],
      [
        "playStreamLive",
        [
          "http://127.0.0.1:18923/stream/abc",
          120,
          5_000,
          "https://example.invalid/master.m3u8",
          "PreetTest/1.0",
          true,
        ],
      ],
      ["pauseLive", []],
      ["resumeLive", []],
      ["stopLive", []],
      ["setVolumeLive", [100]],
      ["seekLive", [30_000]],
      ["getStatusLive", []],
    ]);
  });

  test("catalog methods delegate cleanly", async () => {
    const { deps, calls } = makeStubDeps();
    const adapter = createHttpBridgeAdapter(deps);

    await adapter.catalog.search("kesariya");
    await adapter.catalog.fetchExplore();
    const stream = await adapter.catalog.fetchStreamInfo("K3B8-klo5xc", { preferHls: true });
    expect(stream.ok).toBe(true);
    await adapter.catalog.fetchUpNext("K3B8-klo5xc");
    await adapter.catalog.fetchLyrics({
      videoId: "K3B8-klo5xc",
      title: "Kesariya",
      artist: "Arijit Singh",
      durationMs: 268_000,
    });
    await adapter.catalog.fetchCollection("MPREb_test123");

    expect(calls.map(([name]) => name)).toEqual([
      "searchYouTubeMusic",
      "fetchExploreYouTubeMusic",
      "fetchStreamInfo",
      "fetchUpNextQueue",
      "fetchSyncedLyrics",
      "fetchCollectionDetail",
    ]);
    expect(calls[2]?.[1]).toEqual(["K3B8-klo5xc", undefined, { preferHls: true }]);
  });

  test("store methods delegate cleanly", async () => {
    const { deps, calls } = makeStubDeps();
    const adapter = createHttpBridgeAdapter(deps);

    expect(await adapter.store.fetchLikes()).toEqual([SAMPLE_TRACK]);
    expect(await adapter.store.toggleLike(SAMPLE_TRACK)).toEqual({ ok: true, liked: true });
    expect(await adapter.store.fetchPlaylists()).toEqual([{ id: "pl-1", name: "Favs", trackCount: 1 }]);
    expect((await adapter.store.fetchPlaylistDetail("pl-1"))?.tracks).toEqual([SAMPLE_TRACK]);
    expect((await adapter.store.createPlaylist("Road", "Long drive"))?.name).toBe("Road");
    expect(await adapter.store.deletePlaylist("pl-1")).toBe(true);
    expect(await adapter.store.addTrackToPlaylist("pl-1", SAMPLE_TRACK)).toBe(true);
    expect(await adapter.store.removeTrackFromPlaylist("pl-1", SAMPLE_TRACK.videoId)).toBe(true);
    expect(await adapter.store.fetchHistory(25)).toEqual([SAMPLE_TRACK]);
    await adapter.store.recordHistoryPlay(SAMPLE_TRACK);
    expect((await adapter.store.fetchQueue())?.activeVideoId).toBe(SAMPLE_TRACK.videoId);
    await adapter.store.saveQueue({ activeVideoId: SAMPLE_TRACK.videoId, items: [SAMPLE_TRACK], positionMs: 0 });
    expect(await adapter.store.fetchSettings()).toEqual({ themeId: "studio" });
    expect(await adapter.store.saveSetting("themeId", "paper")).toBe(true);

    expect(calls.map(([name]) => name)).toEqual([
      "fetchLikes",
      "toggleLikeTrack",
      "fetchPlaylists",
      "fetchPlaylistDetail",
      "createPlaylist",
      "deletePlaylist",
      "addTrackToPlaylist",
      "removeTrackFromPlaylist",
      "fetchHistory",
      "recordHistoryPlay",
      "fetchQueueState",
      "saveQueueState",
      "fetchSettings",
      "saveSetting",
    ]);
  });

  test("auth methods delegate cleanly", async () => {
    const { deps, calls } = makeStubDeps();
    const adapter = createHttpBridgeAdapter(deps);

    expect((await adapter.auth.fetchStatus())?.mode).toBe("anonymous");
    expect((await adapter.auth.importCookies("raw_cookie", "a=b")).ok).toBe(true);
    expect((await adapter.auth.refresh()).ok).toBe(true);
    expect((await adapter.auth.switchChannel("sync-1")).ok).toBe(true);
    expect((await adapter.auth.signOut()).ok).toBe(true);

    expect(calls.map(([name]) => name)).toEqual([
      "fetchAuthStatus",
      "importAuthCookies",
      "refreshAuthSession",
      "switchAuthChannel",
      "signOutAuth",
    ]);
  });
});

// Migrated exclusive assertions from removed legacy App.test.tsx.
describe("Migrated invariants (theme contrast, Paper matte, IPC, zero-slop)", () => {
  test("all 11 themes pass WCAG solid InkRamp contrast across dark and light polarities", () => {
    for (const def of ALL_THEMES) {
      for (const mode of ["dark", "light"] as const) {
        const resolved = resolveTheme({
          themeId: def.id,
          appearanceMode: mode,
          systemPolarity: mode,
          customizer: def.preset,
          artworkPaletteId: null,
          preferredRenderTier: "TierA:KawarpMesh",
          opaqueFallback: false,
          reducedMotion: false,
        });
        const check = verifySolidInkContrast(resolved.tokens);
        expect(check.ok).toBe(true);
        expect(check.distant).toBeGreaterThanOrEqual(4.5);
        expect(check.active).toBeGreaterThanOrEqual(9.0);
      }
    }
    expect(TYPOGRAPHY.lyricsDesktop.lineHeight / TYPOGRAPHY.lyricsDesktop.size).toBeGreaterThanOrEqual(
      TYPOGRAPHY.devanagariMinLineHeightRatio,
    );
  });

  test("Paper theme stays matte terracotta with zero dock blur and opaque alpha bounds", () => {
    const paperDef = ALL_THEMES.find((t) => t.id === "paper")!;
    const paper = resolveTheme({
      themeId: "paper",
      appearanceMode: "light",
      systemPolarity: "light",
      customizer: paperDef.preset,
      artworkPaletteId: "cobalt",
      preferredRenderTier: "TierA:KawarpMesh",
      opaqueFallback: false,
      reducedMotion: false,
    });
    expect(paper.paletteId).toBe("terracotta");
    expect(paper.glass.Dock.blurDp).toBe(0);
    expect(paper.glass.Dock.alpha).toBeGreaterThanOrEqual(GLASS_FALLBACK_MIN_ALPHA);
    expect(paper.glass.Dock.alpha).toBeLessThanOrEqual(GLASS_FALLBACK_MAX_ALPHA);
  });

  test("preetd IPC framing round-trip, secret redaction, and graceful offline handling", async () => {
    const payload = encodeCommandPayload({ code: IPC_CMD.THEME_SET, argStr: "studio" });
    const framed = frameControlPayload(payload);
    const unframed = unframeControlPayload(framed);
    expect(Array.from(unframed)).toEqual(Array.from(payload));

    expect(sanitizeIpcText("SAPISID=secret123")).toBe("[redacted]");
    expect(sanitizeIpcText("po_token=abc")).toBe("[redacted]");
    expect(sanitizeIpcText("ok:studio")).toBe("ok:studio");

    const client = new PreetdClient("/tmp/nonexistent-preetd-test.sock");
    const res = await client.sendCommand({ code: IPC_CMD.STATUS });
    expect(res.ok).toBe(false);
    expect(res.state.status).toBe("disconnected");
  });

  test("zero raw hex, zero forbidden lyric tokens, and zero excluded tokens in new port files", () => {
    const repoRoot = join(import.meta.dir, "../../../..");
    const forbiddenLyricToken = ["lit", "chars"].join("_");
    const files = [
      join(import.meta.dir, "backend_port.ts"),
      join(import.meta.dir, "http_bridge_adapter.ts"),
    ];
    for (const filePath of files) {
      const content = readFileSync(filePath, "utf8");
      const rel = filePath.slice(repoRoot.length + 1);
      expect(scanNoRawHex(content, rel)).toEqual([]);
      expect(content.includes(forbiddenLyricToken)).toBe(false);
      expect(scanTextForExcluded(content, rel)).toEqual([]);
      expect(/from\s+["']node:/.test(content)).toBe(false);
    }
  });
});

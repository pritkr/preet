import { describe, expect, it } from "bun:test";
import type { QueueEntry, Track } from "../model/player_model";
import type {
  BridgeStatus,
  CatalogApi,
  MediaServiceClient,
  PlayStreamRequest,
  StreamResolution,
} from "../model/v1_contracts";
import { createLyricsApi } from "../api/lyrics";
import { resolveShortcut } from "../native/shell/shortcuts";
import { createAuthClient } from "./auth_client";
import { createMediaService } from "./media_service";
import { createExtendedNavStore } from "./nav_store";
import { createPlaybackController } from "./playback_controller";
import { createProgressBus } from "./progress_bus";
import {
  computeEqPreampDb,
  createExtendedPrefsController,
  createMemoryExtendedPrefsStorage,
  EQ_BAND_COUNT,
} from "./session_prefs";

const track = (videoId: string, title = videoId): Track => ({
  videoId,
  title,
  artist: "Artist",
  durationSec: 180,
});

describe("Wave 1 runtime regressions", () => {
  it("media service injects bearer auth and maps wire volumePct to status.volume", async () => {
    const calls: Array<{ url: string; auth: string | null }> = [];
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({ url: String(input), auth: headers.Authorization ?? null });
      const body =
        String(input).endsWith("/health")
          ? { ok: true, backend: "mpv", bridgeEpochId: "epoch-1" }
          : {
              bridgeEpochId: "epoch-1",
              committedQueueRev: 4,
              playing: true,
              paused: false,
              ended: false,
              positionMs: 1200,
              durationMs: 180000,
              volumePct: 135,
              videoId: "abcdefghijk",
            };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;
    const media = createMediaService({
      baseUrl: "http://127.0.0.1:18923",
      token: "session-token-value",
      fetchImpl,
    });
    expect(media.hasToken).toBe(true);
    const health = await media.health();
    expect(health.backend).toBe("mpv");
    const status = await media.status();
    expect(status.volume).toBe(135);
    expect(status.bridgeEpochId).toBe("epoch-1");
    expect(calls[0]?.auth).toBe("Bearer session-token-value");
    await expect(media.request("/status", { method: "GET" })).resolves.toBeTruthy();
    await expect(media.request("https://evil.example/status")).rejects.toThrow();
    await expect(media.request("//evil.example/status")).rejects.toThrow();
  });

  it("playback controller removes and undoes duplicate tracks by occurrence entryId", async () => {
    const played: PlayStreamRequest[] = [];
    const status: BridgeStatus = {
      bridgeEpochId: "e1",
      committedQueueRev: 1,
      playing: true,
      paused: false,
      buffering: false,
      ended: false,
      positionMs: 0,
      durationMs: 180000,
      volume: 100,
      videoId: null,
    };
    const media: MediaServiceClient = {
      hasToken: true,
      async health() {
        return { ok: true as const, backend: "mpv" as const, bridgeEpochId: "e1" };
      },
      async status() {
        return status;
      },
      async play(req) {
        played.push(req);
        return { ...status, videoId: req.videoId };
      },
      async pause() {},
      async resume() {},
      async stop() {},
      async seek() {},
      async setVolume() {},
      async prefetch() {},
      async request<T>() {
        return {} as T;
      },
    };
    const catalog: CatalogApi = {
      async fetchHome() {
        return [];
      },
      async search(query) {
        return { query, songs: [], albums: [], artists: [] };
      },
      async fetchCollection(ref) {
        return { ref, tracks: [] };
      },
      async fetchUpNext() {
        return [];
      },
      async resolveStream(videoId): Promise<StreamResolution> {
        return { streamUrl: `https://rr1.googlevideo.com/videoplayback?id=${videoId}` };
      },
    };
    const progressBus = createProgressBus();
    const controller = createPlaybackController({ media, catalog, progressBus });
    const dup = track("abcdefghijk", "Duplicate");
    const other = track("zyxwvutsrqp", "Other");
    await controller.playNow(dup, [dup, dup, other], 0);
    expect(controller.getSnapshot().queue).toHaveLength(3);
    const entries = controller.getSnapshot().queue;
    const secondId = entries[1]!.entryId;
    const token = controller.removeEntry(secondId);
    expect(token).not.toBeNull();
    expect(controller.getSnapshot().queue.map((e: QueueEntry) => e.entryId)).toEqual([
      entries[0]!.entryId,
      entries[2]!.entryId,
    ]);
    expect(controller.undoRemove(token!)).toBe(true);
    expect(controller.getSnapshot().queue.map((e: QueueEntry) => e.entryId)).toEqual([
      entries[0]!.entryId,
      entries[1]!.entryId,
      entries[2]!.entryId,
    ]);
    expect(played.length).toBeGreaterThanOrEqual(1);
    controller.dispose();
  });

  it("lyrics API keeps whole-word Devanagari lines and maps provider source", async () => {
    const lyrics = createLyricsApi({
      async fetchSyncedRaw() {
        return {
          source: "ytmusic",
          synced: false,
          plainText: "प्रेम की धुन",
          lines: [
            {
              startMs: 1000,
              endMs: 2000,
              text: "  प्रेम की धुन  ",
              words: ["प्रेम", "की", "धुन"],
            },
          ],
        };
      },
    });
    const result = await lyrics.fetchLyrics(track("abcdefghijk"));
    expect(result.source).toBe("ytm");
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]?.words).toEqual(["प्रेम", "की", "धुन"]);
  });

  it("extended nav store supports explore, listen together rooms, video route, command palette, and account switcher", () => {
    const nav = createExtendedNavStore();
    nav.navigateExplore();
    expect(nav.getSnapshot().active.route).toBe("explore");

    nav.navigateListenTogether("ROOM42");
    expect(nav.getSnapshot().active.route).toBe("listen_together");
    expect(nav.getSnapshot().active.roomCode).toBe("ROOM42");

    nav.openVideo({ videoId: "abcdefghijk", title: "Track" });
    expect(nav.getSnapshot().active.route).toBe("video");

    nav.openPalette();
    expect(nav.getSnapshot().overlay).toBe("command_palette");

    nav.openAccountSwitcher();
    expect(nav.getSnapshot().overlay).toBe("account_switcher");
  });

  it("extended prefs controller supports 10-band EQ preamp, appearance dynamic bg, mini player, and music videos", async () => {
    const prefs = createExtendedPrefsController({ storage: createMemoryExtendedPrefsStorage() });
    const initial = prefs.get();
    expect(initial.equalizer.bandsDb).toHaveLength(EQ_BAND_COUNT);
    expect(typeof initial.appearance.animatedBackground).toBe("boolean");
    expect(typeof initial.miniPlayer.pillMode).toBe("boolean");
    expect(typeof initial.musicVideos.showMusicVideos).toBe("boolean");

    const updated = await prefs.update("equalizer", {
      enabled: true,
      bandsDb: [6, 3, 0, 0, 0, 0, 0, 0, 0, 0],
    });
    expect(updated.equalizer.enabled).toBe(true);
    expect(computeEqPreampDb(updated.equalizer)).toBeLessThanOrEqual(0);
  });

  it("auth client sanitizes brand-account status and switches channels without leaking secrets", async () => {
    const posted: Array<{ path: string; body: unknown }> = [];
    const media = {
      async request<T>(path: string, init?: RequestInit): Promise<T> {
        const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
        if (init?.method === "POST") posted.push({ path, body });
        const target = path === "/auth/switch-channel" ? body?.dataSyncId : "ds-personal";
        return {
          ok: true,
          mode: "authenticated",
          health: "ok",
          avatarUrl: "http://insecure.example/top.jpg",
          channels: [
            {
              name: "Personal",
              dataSyncId: "ds-personal",
              avatarUrl: "https://yt3.example/p.jpg",
              active: target === "ds-personal",
            },
            {
              name: "Brand",
              dataSyncId: "ds-brand",
              avatarUrl: "http://insecure.example/b.jpg",
              active: target === "ds-brand",
            },
          ],
          cookies: [{ name: "SAPISID", value: "secret-cookie" }],
        } as unknown as T;
      },
    } as unknown as MediaServiceClient;
    const auth = createAuthClient(media);

    const initial = await auth.getStatus();
    expect(initial.avatarUrl).toBeUndefined();
    expect(initial.activeChannel).toEqual({
      id: "ds-personal",
      name: "Personal",
      avatarUrl: "https://yt3.example/p.jpg",
    });
    expect(initial.channels[1]).toEqual({ id: "ds-brand", name: "Brand" });

    const switched = await auth.switchChannel(" ds-brand ");
    expect(posted).toEqual([{ path: "/auth/switch-channel", body: { dataSyncId: "ds-brand" } }]);
    expect(switched.activeChannel).toEqual({ id: "ds-brand", name: "Brand" });
    expect(switched.avatarUrl).toBeUndefined();
    const serialized = JSON.stringify([initial, switched]);
    expect(serialized).not.toContain("secret");
    expect(serialized).not.toContain("SAPISID");
  });

  it("shortcut resolver maps core desktop hotkeys deterministically", () => {
    expect(resolveShortcut({ key: "f", meta: true, isTextInputFocused: false })).toBe("focus_search");
    expect(resolveShortcut({ key: ",", ctrl: true, isTextInputFocused: false })).toBe("settings");
    expect(resolveShortcut({ key: " ", isTextInputFocused: false })).toBe("toggle_play");
    expect(resolveShortcut({ key: " ", isTextInputFocused: true })).toBeNull();
    expect(resolveShortcut({ key: "escape", isTextInputFocused: true })).toBe("dismiss_overlay");
  });
});

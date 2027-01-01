import { describe, expect, it } from "bun:test";
import {
  DEFAULT_MEDIA_SESSION_MIN_INTERVAL_MS,
  MAX_MEDIA_SESSION_TEXT_LEN,
  MAX_MEDIA_SESSION_URL_LEN,
  MAX_PLAYBACK_RATE,
  MIN_PLAYBACK_RATE,
  NOOP_MEDIA_SESSION_CONTROLLER,
  createMediaSessionController,
  sanitizeMediaSessionArtworkUrl,
  sanitizeMediaSessionText,
  serializeMediaSession,
  type MediaSessionAction,
  type MediaSessionHandlers,
  type MediaSessionHostLike,
  type SerializedNowPlayingState,
} from "./media_session";

const EMPTY_STATE: SerializedNowPlayingState = {
  title: "",
  artist: "",
  album: "",
  artworkUrl: null,
  positionMs: 0,
  durationMs: 0,
  playbackRate: 1,
  playbackState: "stopped",
};

function baseState(
  overrides: Partial<SerializedNowPlayingState> = {},
): SerializedNowPlayingState {
  return { ...EMPTY_STATE, title: "Track", artist: "Artist", album: "Album", ...overrides };
}

describe("constants", () => {
  it("exposes the frozen defaults", () => {
    expect(DEFAULT_MEDIA_SESSION_MIN_INTERVAL_MS).toBe(250);
    expect(MAX_MEDIA_SESSION_TEXT_LEN).toBe(256);
    expect(MAX_MEDIA_SESSION_URL_LEN).toBe(2048);
    expect(MIN_PLAYBACK_RATE).toBe(0);
    expect(MAX_PLAYBACK_RATE).toBe(4);
  });
});

describe("NOOP_MEDIA_SESSION_CONTROLLER", () => {
  it("is silent, non-throwing and reports no work", () => {
    expect(NOOP_MEDIA_SESSION_CONTROLLER.update({ title: "x" })).toBe(false);
    expect(NOOP_MEDIA_SESSION_CONTROLLER.update(undefined)).toBe(false);
    expect(NOOP_MEDIA_SESSION_CONTROLLER.flush()).toBe(false);
    expect(NOOP_MEDIA_SESSION_CONTROLLER.handleAction("play")).toBe(false);
    expect(NOOP_MEDIA_SESSION_CONTROLLER.handleAction("seek", { positionMs: 5 })).toBe(false);
    expect(() => NOOP_MEDIA_SESSION_CONTROLLER.clear()).not.toThrow();
    expect(() => NOOP_MEDIA_SESSION_CONTROLLER.dispose()).not.toThrow();
    expect(NOOP_MEDIA_SESSION_CONTROLLER.getSnapshot()).toBeNull();
  });
});

describe("sanitizeMediaSessionText", () => {
  it("returns empty string for non-strings", () => {
    expect(sanitizeMediaSessionText(undefined)).toBe("");
    expect(sanitizeMediaSessionText(null)).toBe("");
    expect(sanitizeMediaSessionText(42)).toBe("");
    expect(sanitizeMediaSessionText({})).toBe("");
    expect(sanitizeMediaSessionText(["a"])).toBe("");
  });

  it("strips control chars and normalizes whitespace", () => {
    expect(sanitizeMediaSessionText("  hello \n\t  world  ")).toBe("hello world");
    expect(sanitizeMediaSessionText("a\u0000b\u007fc")).toBe("a b c");
  });

  it("redacts Bearer tokens, cookie headers, authorization and SAPISID", () => {
    const bearer = sanitizeMediaSessionText("Bearer super.secret-token_123");
    expect(bearer).not.toContain("super.secret-token_123");
    expect(bearer).toContain("[redacted]");

    const cookie = sanitizeMediaSessionText("Cookie: SAPISID=secret-sapisid; SID=other-secret");
    expect(cookie).not.toContain("secret-sapisid");
    expect(cookie).not.toContain("other-secret");
    expect(cookie).toContain("[redacted]");

    const setCookie = sanitizeMediaSessionText("Set-Cookie: session=verysecret");
    expect(setCookie).not.toContain("verysecret");
    expect(setCookie).toContain("[redacted]");

    const auth = sanitizeMediaSessionText("Authorization: Basic dXNlcjpwYXNz");
    expect(auth).not.toContain("dXNlcjpwYXNz");
    expect(auth).toContain("[redacted]");

    const sapisid = sanitizeMediaSessionText("SAPISID=abc123def");
    expect(sapisid).not.toContain("abc123def");
    expect(sapisid).toContain("[redacted]");

    const sapisidhash = sanitizeMediaSessionText("SAPISIDHASH abc123def");
    expect(sapisidhash).not.toContain("abc123def");
    expect(sapisidhash).toContain("[redacted]");
  });

  it("redacts sensitive query-style tokens", () => {
    const tokens = [
      "token",
      "sig",
      "signature",
      "po_token",
      "api_key",
      "access_token",
      "auth",
      "key",
      "cookie",
      "sapisid",
    ];
    for (const key of tokens) {
      const out = sanitizeMediaSessionText(`prefix ${key}=topsecretvalue suffix`);
      expect(out).not.toContain("topsecretvalue");
      expect(out).toContain("[redacted]");
    }
  });

  it("truncates to maxLen and defaults or sanitizes invalid maxLen", () => {
    const long = "a".repeat(500);
    expect(sanitizeMediaSessionText(long).length).toBe(MAX_MEDIA_SESSION_TEXT_LEN);
    expect(sanitizeMediaSessionText(long, 10)).toBe("aaaaaaaaaa");
    expect(sanitizeMediaSessionText("abcdef", 0).length).toBe(6);
    expect(sanitizeMediaSessionText("abcdef", Number.NaN).length).toBe(6);
  });

  it("preserves unicode metadata intact for lock-screen, AirPods and Bluetooth displays", () => {
    const devanagari = sanitizeMediaSessionText("  सोनिया  •  अमित त्रिवेदी  ");
    expect(devanagari).toBe("सोनिया • अमित त्रिवेदी");

    const mixed = '"Rock & Roll" (Live) — Café ☕ 日本語 🎧';
    expect(sanitizeMediaSessionText(mixed)).toBe(mixed);

    // Line/paragraph separators and CRLF/tabs collapse to single spaces.
    expect(sanitizeMediaSessionText("Line1\r\n\tLine2\u2028Line3\u2029Line4")).toBe(
      "Line1 Line2 Line3 Line4",
    );

    // Whitespace-only metadata becomes empty so the host renders no blank labels.
    expect(sanitizeMediaSessionText("   \n\t  ")).toBe("");
  });

  it("keeps text of exactly maxLen unchanged and never appends an ellipsis", () => {
    const exact = "a".repeat(MAX_MEDIA_SESSION_TEXT_LEN);
    expect(sanitizeMediaSessionText(exact)).toBe(exact);
    const truncated = sanitizeMediaSessionText("b".repeat(MAX_MEDIA_SESSION_TEXT_LEN + 1));
    expect(truncated.length).toBe(MAX_MEDIA_SESSION_TEXT_LEN);
    expect(truncated).not.toContain("…");
  });
});

describe("sanitizeMediaSessionArtworkUrl", () => {
  it("accepts clean https urls and preserves non-sensitive query params", () => {
    expect(sanitizeMediaSessionArtworkUrl("https://cdn.example.com/art.jpg")).toBe(
      "https://cdn.example.com/art.jpg",
    );
    const withParams = sanitizeMediaSessionArtworkUrl(
      "https://cdn.example.com/art.jpg?size=large&token=secret&sig=abc&quality=90",
    );
    expect(withParams).not.toBeNull();
    expect(withParams!).not.toContain("secret");
    expect(withParams!).not.toContain("sig=");
    expect(withParams!).toContain("size=large");
    expect(withParams!).toContain("quality=90");
  });

  it("strips all sensitive query params case-insensitively", () => {
    const sensitive = [
      "token",
      "sig",
      "signature",
      "auth",
      "key",
      "api_key",
      "access_token",
      "po_token",
      "pot",
      "cookie",
      "sapisid",
      "lsig",
      "sparams",
      "id",
    ];
    const query = sensitive.map((key, index) => `${key.toUpperCase()}=secret${index}`).join("&");
    const out = sanitizeMediaSessionArtworkUrl(
      `https://cdn.example.com/art.jpg?keep=1&${query}`,
    );
    expect(out).not.toBeNull();
    expect(out!).toContain("keep=1");
    expect(out!).not.toContain("secret");
  });

  it("rejects non-strings, empty values and over-length urls", () => {
    expect(sanitizeMediaSessionArtworkUrl(undefined)).toBeNull();
    expect(sanitizeMediaSessionArtworkUrl(null)).toBeNull();
    expect(sanitizeMediaSessionArtworkUrl(123)).toBeNull();
    expect(sanitizeMediaSessionArtworkUrl({})).toBeNull();
    expect(sanitizeMediaSessionArtworkUrl("")).toBeNull();
    const tooLong = "https://cdn.example.com/" + "a".repeat(MAX_MEDIA_SESSION_URL_LEN);
    expect(sanitizeMediaSessionArtworkUrl(tooLong)).toBeNull();
  });

  it("rejects non-https protocols", () => {
    const rejected = [
      "http://cdn.example.com/art.jpg",
      "file:///etc/passwd",
      "data:image/png;base64,AAAA",
      "javascript:alert(1)",
      "ftp://cdn.example.com/art.jpg",
      "//cdn.example.com/art.jpg",
      "not a url",
    ];
    for (const url of rejected) {
      expect(sanitizeMediaSessionArtworkUrl(url)).toBeNull();
    }
  });

  it("rejects embedded credentials and non-default ports", () => {
    expect(sanitizeMediaSessionArtworkUrl("https://user:pass@cdn.example.com/a.jpg")).toBeNull();
    expect(sanitizeMediaSessionArtworkUrl("https://user@cdn.example.com/a.jpg")).toBeNull();
    expect(sanitizeMediaSessionArtworkUrl("https://cdn.example.com:8443/a.jpg")).toBeNull();
    expect(sanitizeMediaSessionArtworkUrl("https://cdn.example.com:443/a.jpg")).toBe(
      "https://cdn.example.com/a.jpg",
    );
  });

  it("rejects localhost, internal names, private IPv4 and IP encoding tricks", () => {
    const rejected = [
      "https://localhost/a.jpg",
      "https://foo.localhost/a.jpg",
      "https://localhost./a.jpg",
      "https://printer.local/a.jpg",
      "https://metadata.google.internal/a.jpg",
      "https://127.0.0.1/a.jpg",
      "https://127.1/a.jpg",
      "https://2130706433/a.jpg",
      "https://0x7f000001/a.jpg",
      "https://0177.0.0.1/a.jpg",
      "https://0.0.0.0/a.jpg",
      "https://0.1.2.3/a.jpg",
      "https://10.0.0.1/a.jpg",
      "https://169.254.169.254/a.jpg",
      "https://172.16.0.1/a.jpg",
      "https://172.31.255.255/a.jpg",
      "https://192.168.1.1/a.jpg",
      "https://100.64.0.1/a.jpg",
      "https://100.127.255.254/a.jpg",
    ];
    for (const url of rejected) {
      expect(sanitizeMediaSessionArtworkUrl(url)).toBeNull();
    }
    // Outside the private ranges, public addresses are allowed.
    expect(sanitizeMediaSessionArtworkUrl("https://172.32.0.1/a.jpg")).toBe(
      "https://172.32.0.1/a.jpg",
    );
    expect(sanitizeMediaSessionArtworkUrl("https://100.128.0.1/a.jpg")).toBe(
      "https://100.128.0.1/a.jpg",
    );
  });

  it("rejects private and internal IPv6 hosts", () => {
    const rejected = [
      "https://[::1]/a.jpg",
      "https://[::]/a.jpg",
      "https://[fc00::1]/a.jpg",
      "https://[fd12:3456::1]/a.jpg",
      "https://[fe80::1]/a.jpg",
      "https://[febf::1]/a.jpg",
      "https://[::ffff:127.0.0.1]/a.jpg",
      "https://[::ffff:10.0.0.1]/a.jpg",
    ];
    for (const url of rejected) {
      expect(sanitizeMediaSessionArtworkUrl(url)).toBeNull();
    }
    expect(sanitizeMediaSessionArtworkUrl("https://[2606:4700:4700::1111]/a.jpg")).toBe(
      "https://[2606:4700:4700::1111]/a.jpg",
    );
  });

  it("rejects control chars, whitespace and backslashes", () => {
    expect(sanitizeMediaSessionArtworkUrl("https://cdn.example.com/a.jpg\u0000")).toBeNull();
    expect(sanitizeMediaSessionArtworkUrl("https://cdn.example.com/a b.jpg")).toBeNull();
    expect(sanitizeMediaSessionArtworkUrl("https://cdn.example.com/a\tb.jpg")).toBeNull();
    expect(sanitizeMediaSessionArtworkUrl("https://cdn.example.com\\a.jpg")).toBeNull();
    expect(sanitizeMediaSessionArtworkUrl(" https://cdn.example.com/a.jpg")).toBeNull();
    expect(sanitizeMediaSessionArtworkUrl("https://cdn.example.com/a.jpg ")).toBeNull();
  });

  it("normalizes https scheme and host casing while preserving path case", () => {
    expect(sanitizeMediaSessionArtworkUrl("HTTPS://CDN.EXAMPLE.COM/Art.JPG")).toBe(
      "https://cdn.example.com/Art.JPG",
    );
  });

  it("removes every duplicate sensitive param and drops an empty query suffix", () => {
    expect(
      sanitizeMediaSessionArtworkUrl(
        "https://cdn.example.com/art.jpg?token=one&token=two&keep=1",
      ),
    ).toBe("https://cdn.example.com/art.jpg?keep=1");
    expect(
      sanitizeMediaSessionArtworkUrl("https://cdn.example.com/art.jpg?token=one&token=two"),
    ).toBe("https://cdn.example.com/art.jpg");
  });

  it("enforces the url length boundary and rejects unsafe IPv6 forms", () => {
    const prefix = "https://cdn.example.com/";
    const exact = prefix + "a".repeat(MAX_MEDIA_SESSION_URL_LEN - prefix.length);
    expect(exact.length).toBe(MAX_MEDIA_SESSION_URL_LEN);
    expect(sanitizeMediaSessionArtworkUrl(exact)).toBe(exact);
    expect(sanitizeMediaSessionArtworkUrl(prefix + "a".repeat(MAX_MEDIA_SESSION_URL_LEN))).toBeNull();

    expect(sanitizeMediaSessionArtworkUrl("https://cdn.example.com:80/a.jpg")).toBeNull();
    expect(sanitizeMediaSessionArtworkUrl("https://[::ffff:7f00:1]/a.jpg")).toBeNull();
    expect(sanitizeMediaSessionArtworkUrl("https://[fe80::1%25eth0]/a.jpg")).toBeNull();
  });
});

describe("serializeMediaSession", () => {
  it("never throws on malformed input and returns an empty stopped state", () => {
    const malformed: unknown[] = [null, undefined, 0, 42, "str", true, [], [1, 2], Symbol("s"), () => {}];
    for (const value of malformed) {
      expect(() => serializeMediaSession(value)).not.toThrow();
      expect(serializeMediaSession(value)).toEqual(EMPTY_STATE);
    }
  });

  it("maps a well-formed state", () => {
    const out = serializeMediaSession({
      title: "Song",
      artist: "Singer",
      album: "Record",
      artworkUrl: "https://cdn.example.com/art.jpg",
      positionMs: 1234,
      durationMs: 300000,
      playbackRate: 1.5,
      playbackState: "playing",
    });
    expect(out).toEqual({
      title: "Song",
      artist: "Singer",
      album: "Record",
      artworkUrl: "https://cdn.example.com/art.jpg",
      positionMs: 1234,
      durationMs: 300000,
      playbackRate: 1.5,
      playbackState: "playing",
    });
  });

  it("strictly allow-lists fields and drops secret-bearing keys", () => {
    const out = serializeMediaSession({
      title: "Song",
      artist: "Singer",
      album: "Record",
      cookie: "SAPISID=secret",
      authorization: "Bearer secret",
      sapisid: "secret",
      poToken: "secret",
      signedUrl: "https://example.com/?sig=secret",
      streamUrl: "https://example.com/stream",
      headers: { Cookie: "secret" },
      token: "secret",
    });
    expect(Object.keys(out).sort()).toEqual(
      [
        "album",
        "artist",
        "artworkUrl",
        "durationMs",
        "playbackRate",
        "playbackState",
        "positionMs",
        "title",
      ].sort(),
    );
    expect(JSON.stringify(out)).not.toContain("secret");
    expect("cookie" in out).toBe(false);
    expect("authorization" in out).toBe(false);
    expect("sapisid" in out).toBe(false);
    expect("poToken" in out).toBe(false);
    expect("signedUrl" in out).toBe(false);
    expect("streamUrl" in out).toBe(false);
    expect("headers" in out).toBe(false);
    expect("token" in out).toBe(false);
  });

  it("redacts secrets inside text fields, strips control chars and truncates", () => {
    const out = serializeMediaSession({
      title: "Cookie: SAPISID=secretcookie",
      artist: "Authorization: Bearer secrettoken",
      album: "x".repeat(500),
      playbackState: "playing",
    });
    expect(out.title).not.toContain("secretcookie");
    expect(out.title).toContain("[redacted]");
    expect(out.artist).not.toContain("secrettoken");
    expect(out.artist).toContain("[redacted]");
    expect(out.album.length).toBe(MAX_MEDIA_SESSION_TEXT_LEN);
  });

  it("clamps position, duration, playbackRate and invalid playbackState", () => {
    expect(
      serializeMediaSession({
        positionMs: 5000,
        durationMs: 1000,
        playbackRate: 99,
        playbackState: "bogus",
      }),
    ).toEqual({
      ...EMPTY_STATE,
      positionMs: 1000,
      durationMs: 1000,
      playbackRate: MAX_PLAYBACK_RATE,
      playbackState: "stopped",
    });

    expect(
      serializeMediaSession({
        positionMs: -50,
        durationMs: -10,
        playbackRate: -3,
      }),
    ).toEqual({ ...EMPTY_STATE, playbackRate: MIN_PLAYBACK_RATE });

    expect(
      serializeMediaSession({
        positionMs: Number.NaN,
        durationMs: Number.POSITIVE_INFINITY,
        playbackRate: Number.NaN,
      }),
    ).toEqual(EMPTY_STATE);

    expect(
      serializeMediaSession({
        positionMs: 200,
        durationMs: 0,
      }),
    ).toEqual({ ...EMPTY_STATE, positionMs: 200 });

    expect(
      serializeMediaSession({
        positionMs: 123.9,
        durationMs: 999.9,
        playbackRate: 0,
        playbackState: "paused",
      }),
    ).toEqual({
      ...EMPTY_STATE,
      positionMs: 123,
      durationMs: 999,
      playbackRate: 0,
      playbackState: "paused",
    });
  });

  it("sanitizes artwork url and rejects unsafe artwork", () => {
    expect(
      serializeMediaSession({ artworkUrl: "https://cdn.example.com/a.jpg?token=secret" })
        .artworkUrl,
    ).toBe("https://cdn.example.com/a.jpg");
    expect(serializeMediaSession({ artworkUrl: "http://cdn.example.com/a.jpg" }).artworkUrl).toBeNull();
    expect(serializeMediaSession({ artworkUrl: "https://127.0.0.1/a.jpg" }).artworkUrl).toBeNull();
    expect(serializeMediaSession({ artworkUrl: 42 }).artworkUrl).toBeNull();
  });

  it("formats an end-to-end lock-screen / AirPods now-playing snapshot", () => {
    const out = serializeMediaSession({
      title: "  सोनिया  ",
      artist: "अमित त्रिवेदी",
      album: "Album ☕",
      artworkUrl: "https://i.ytimg.com/vi/abc/hqdefault.jpg?token=secret&size=large",
      positionMs: 61500.7,
      durationMs: 241000.9,
      playbackRate: 1,
      playbackState: "playing",
    });
    expect(out).toEqual({
      title: "सोनिया",
      artist: "अमित त्रिवेदी",
      album: "Album ☕",
      artworkUrl: "https://i.ytimg.com/vi/abc/hqdefault.jpg?size=large",
      positionMs: 61500,
      durationMs: 241000,
      playbackRate: 1,
      playbackState: "playing",
    });
  });

  it("still delivers metadata when non-https artwork is rejected", () => {
    const out = serializeMediaSession({
      title: "Song",
      artist: "Artist",
      album: "Album",
      artworkUrl: "http://i.ytimg.com/vi/abc/hqdefault.jpg",
      playbackState: "paused",
    });
    expect(out.artworkUrl).toBeNull();
    expect(out.title).toBe("Song");
    expect(out.artist).toBe("Artist");
    expect(out.album).toBe("Album");
    expect(out.playbackState).toBe("paused");
  });
});

describe("createMediaSessionController", () => {
  it("does not throw with missing or null host", () => {
    const noHost = createMediaSessionController();
    const nullHost = createMediaSessionController({ host: null, minIntervalMs: 0 });
    for (const controller of [noHost, nullHost]) {
      expect(() => controller.update({ title: "x", playbackState: "playing" })).not.toThrow();
      expect(controller.update({ title: "x", playbackState: "playing" })).toBe(false);
      expect(controller.handleAction("play")).toBe(false);
      expect(() => controller.clear()).not.toThrow();
      expect(() => controller.dispose()).not.toThrow();
    }
  });

  it("emits updates even without a host and tracks snapshots", () => {
    const controller = createMediaSessionController({ minIntervalMs: 0 });
    expect(controller.getSnapshot()).toBeNull();
    expect(controller.update({ title: "Song", playbackState: "playing" })).toBe(true);
    expect(controller.getSnapshot()).toEqual({
      ...EMPTY_STATE,
      title: "Song",
      playbackState: "playing",
    });
  });

  it("registers wrapped action handlers on the host", () => {
    let registered: MediaSessionHandlers | undefined;
    const seen: string[] = [];
    const host: MediaSessionHostLike = {
      setActionHandlers: (handlers) => {
        registered = handlers;
      },
      setNowPlaying: () => {},
    };
    createMediaSessionController({
      host,
      handlers: {
        onPlay: () => seen.push("play"),
        onPause: () => seen.push("pause"),
        onNext: () => seen.push("next"),
        onPrev: () => seen.push("prev"),
        onSeek: (positionMs) => seen.push(`seek:${positionMs}`),
      },
    });
    expect(registered).toBeDefined();
    registered!.onPlay?.();
    registered!.onPause?.();
    registered!.onNext?.();
    registered!.onPrev?.();
    registered!.onSeek?.(42);
    expect(seen).toEqual(["play", "pause", "next", "prev", "seek:42"]);
  });

  it("swallows throwing setActionHandlers and wrapped handlers", () => {
    const host: MediaSessionHostLike = {
      setActionHandlers: () => {
        throw new Error("registration exploded");
      },
    };
    let controller: ReturnType<typeof createMediaSessionController>;
    expect(() => {
      controller = createMediaSessionController({
        host,
        handlers: {
          onPlay: () => {
            throw new Error("play exploded");
          },
        },
      });
    }).not.toThrow();
    expect(() => controller!.handleAction("play")).not.toThrow();
    expect(controller!.handleAction("play")).toBe(true);
  });

  it("swallows throwing setNowPlaying and clear", () => {
    let nowPlayingCalls = 0;
    let clearCalls = 0;
    const host: MediaSessionHostLike = {
      setNowPlaying: () => {
        nowPlayingCalls += 1;
        throw new Error("native setNowPlaying exploded");
      },
      clear: () => {
        clearCalls += 1;
        throw new Error("native clear exploded");
      },
    };
    const controller = createMediaSessionController({ host, minIntervalMs: 0 });
    expect(() => controller.update({ title: "A" })).not.toThrow();
    expect(nowPlayingCalls).toBe(1);
    expect(controller.getSnapshot()?.title).toBe("A");
    expect(() => controller.clear()).not.toThrow();
    expect(clearCalls).toBe(1);
    expect(controller.getSnapshot()).toBeNull();
  });

  it("delivers only https artwork and sanitized metadata to the native host", () => {
    const emitted: SerializedNowPlayingState[] = [];
    const controller = createMediaSessionController({
      host: { setNowPlaying: (state) => emitted.push(state) },
      minIntervalMs: 0,
    });
    expect(
      controller.update({
        title: "सोनिया",
        artist: "अमित त्रिवेदी",
        album: "Album",
        artworkUrl: "http://i.ytimg.com/vi/abc/hqdefault.jpg",
        playbackState: "playing",
      }),
    ).toBe(true);
    expect(emitted[0].artworkUrl).toBeNull();
    expect(emitted[0].title).toBe("सोनिया");

    expect(
      controller.update({
        title: "सोनिया",
        artist: "अमित त्रिवेदी",
        album: "Album",
        artworkUrl: "https://i.ytimg.com/vi/abc/hqdefault.jpg?key=secret&w=256",
        playbackState: "playing",
      }),
    ).toBe(true);
    expect(emitted[1].artworkUrl).toBe("https://i.ytimg.com/vi/abc/hqdefault.jpg?w=256");
    expect(JSON.stringify(emitted[1])).not.toContain("secret");
  });

  it("deduplicates identical snapshots", () => {
    const emitted: SerializedNowPlayingState[] = [];
    const controller = createMediaSessionController({
      host: { setNowPlaying: (state) => emitted.push(state) },
      minIntervalMs: 0,
    });
    const state = {
      title: "Song",
      artist: "Artist",
      album: "Album",
      positionMs: 100,
      durationMs: 1000,
      playbackRate: 1,
      playbackState: "playing",
    };
    expect(controller.update(state)).toBe(true);
    expect(controller.update({ ...state })).toBe(false);
    expect(emitted.length).toBe(1);
  });

  describe("rate limiting with a fake clock", () => {
    function harness(minIntervalMs?: number) {
      let time = 1000;
      const emitted: SerializedNowPlayingState[] = [];
      const controller = createMediaSessionController({
        host: { setNowPlaying: (state) => emitted.push(state) },
        minIntervalMs,
        now: () => time,
      });
      return {
        controller,
        emitted,
        advance(ms: number) {
          time += ms;
        },
        set time(value: number) {
          time = value;
        },
      };
    }

    const playing = (positionMs: number) => ({
      title: "Song",
      artist: "Artist",
      album: "Album",
      positionMs,
      durationMs: 10000,
      playbackRate: 1,
      playbackState: "playing" as const,
    });

    it("emits the first update immediately then throttles position updates", () => {
      const h = harness();
      expect(h.controller.update(playing(0))).toBe(true);
      expect(h.emitted.length).toBe(1);

      h.advance(50);
      expect(h.controller.update(playing(100))).toBe(false);
      h.advance(50);
      expect(h.controller.update(playing(200))).toBe(false);
      expect(h.emitted.length).toBe(1);
      expect(h.controller.getSnapshot()?.positionMs).toBe(0);

      h.advance(150); // total 250ms since first emit
      expect(h.controller.update(playing(300))).toBe(true);
      expect(h.emitted.length).toBe(2);
      expect(h.emitted[1].positionMs).toBe(300);
    });

    it("defaults invalid minIntervalMs safely", () => {
      const negative = harness(-100);
      expect(negative.controller.update(playing(0))).toBe(true);
      negative.advance(1);
      expect(negative.controller.update(playing(1))).toBe(true);

      const invalid = harness(Number.NaN);
      expect(invalid.controller.update(playing(0))).toBe(true);
      invalid.advance(DEFAULT_MEDIA_SESSION_MIN_INTERVAL_MS - 1);
      expect(invalid.controller.update(playing(1))).toBe(false);
      invalid.advance(1);
      expect(invalid.controller.update(playing(2))).toBe(true);
    });

    it("emits immediately on track identity change", () => {
      const h = harness();
      expect(h.controller.update(playing(0))).toBe(true);
      h.advance(10);
      expect(h.controller.update({ ...playing(0), title: "Next Song" })).toBe(true);
      h.advance(10);
      expect(h.controller.update({ ...playing(0), title: "Next Song", artist: "Other" })).toBe(true);
      h.advance(10);
      expect(h.controller.update({ ...playing(0), title: "Next Song", artist: "Other", album: "B" })).toBe(true);
      h.advance(10);
      expect(
        h.controller.update({
          ...playing(0),
          title: "Next Song",
          artist: "Other",
          album: "B",
          artworkUrl: "https://cdn.example.com/art.jpg",
        }),
      ).toBe(true);
      h.advance(10);
      expect(
        h.controller.update({
          ...playing(0),
          title: "Next Song",
          artist: "Other",
          album: "B",
          artworkUrl: "https://cdn.example.com/art.jpg",
          durationMs: 20000,
        }),
      ).toBe(true);
      expect(h.emitted.length).toBe(6);
    });

    it("emits immediately on playbackState change", () => {
      const h = harness();
      expect(h.controller.update(playing(0))).toBe(true);
      h.advance(10);
      expect(h.controller.update({ ...playing(0), playbackState: "paused" })).toBe(true);
      h.advance(10);
      expect(h.controller.update({ ...playing(0), playbackState: "stopped" })).toBe(true);
      expect(h.emitted.length).toBe(3);
    });

    it("coalesces suppressed updates into a pending snapshot and flushes it", () => {
      const h = harness();
      expect(h.controller.update(playing(0))).toBe(true);
      h.advance(50);
      expect(h.controller.update(playing(100))).toBe(false);
      h.advance(50);
      expect(h.controller.update(playing(200))).toBe(false);
      expect(h.controller.getSnapshot()?.positionMs).toBe(0);

      expect(h.controller.flush()).toBe(true);
      expect(h.emitted.length).toBe(2);
      expect(h.emitted[1].positionMs).toBe(200);
      expect(h.controller.getSnapshot()?.positionMs).toBe(200);
      expect(h.controller.flush()).toBe(false);
    });

    it("clears pending snapshot when an immediate emit happens", () => {
      const h = harness();
      expect(h.controller.update(playing(0))).toBe(true);
      h.advance(50);
      expect(h.controller.update(playing(100))).toBe(false);
      expect(h.controller.update({ ...playing(0), title: "New" })).toBe(true);
      expect(h.controller.flush()).toBe(false);
      expect(h.emitted[h.emitted.length - 1].title).toBe("New");
    });

    it("does not buffer duplicate pending snapshots", () => {
      const h = harness();
      expect(h.controller.update(playing(0))).toBe(true);
      h.advance(10);
      expect(h.controller.update(playing(100))).toBe(false);
      expect(h.controller.update(playing(100))).toBe(false);
      expect(h.controller.flush()).toBe(true);
      expect(h.controller.flush()).toBe(false);
    });
  });

  describe("handleAction", () => {
    it("invokes play/pause/next/prev handlers and reports missing handlers", () => {
      const calls: string[] = [];
      const controller = createMediaSessionController({
        handlers: {
          onPlay: () => calls.push("play"),
          onPause: () => calls.push("pause"),
          onNext: () => calls.push("next"),
          onPrev: () => calls.push("prev"),
        },
      });
      expect(controller.handleAction("play")).toBe(true);
      expect(controller.handleAction("pause")).toBe(true);
      expect(controller.handleAction("next")).toBe(true);
      expect(controller.handleAction("prev")).toBe(true);
      expect(calls).toEqual(["play", "pause", "next", "prev"]);

      const empty = createMediaSessionController();
      expect(empty.handleAction("play")).toBe(false);
      expect(empty.handleAction("pause")).toBe(false);
      expect(empty.handleAction("next")).toBe(false);
      expect(empty.handleAction("prev")).toBe(false);
      expect(empty.handleAction("seek", { positionMs: 10 })).toBe(false);
    });

    it("swallows throwing handlers", () => {
      const controller = createMediaSessionController({
        handlers: {
          onPlay: () => {
            throw new Error("boom");
          },
          onSeek: () => {
            throw new Error("boom");
          },
        },
      });
      expect(() => controller.handleAction("play")).not.toThrow();
      expect(controller.handleAction("play")).toBe(true);
      expect(() => controller.handleAction("seek", { positionMs: 1 })).not.toThrow();
      expect(controller.handleAction("seek", { positionMs: 1 })).toBe(true);
    });

    it("validates and clamps seek positions to the last snapshot duration", () => {
      const seeks: number[] = [];
      const controller = createMediaSessionController({
        handlers: { onSeek: (positionMs) => seeks.push(positionMs) },
        minIntervalMs: 0,
      });
      expect(controller.handleAction("seek", { positionMs: 50 })).toBe(true);
      expect(seeks).toEqual([50]);

      controller.update({ title: "Song", durationMs: 1000, positionMs: 10 });
      expect(controller.handleAction("seek", { positionMs: 5000 })).toBe(true);
      expect(seeks[seeks.length - 1]).toBe(1000);
      expect(controller.handleAction("seek", { positionMs: 0 })).toBe(true);
      expect(seeks[seeks.length - 1]).toBe(0);

      expect(controller.handleAction("seek")).toBe(false);
      expect(controller.handleAction("seek", {})).toBe(false);
      expect(controller.handleAction("seek", { positionMs: -1 })).toBe(false);
      expect(controller.handleAction("seek", { positionMs: Number.NaN })).toBe(false);
      expect(controller.handleAction("seek", { positionMs: Number.POSITIVE_INFINITY })).toBe(false);
      expect(
        controller.handleAction("seek", { positionMs: "100" as unknown as number }),
      ).toBe(false);
    });

    it("rejects unknown actions", () => {
      const controller = createMediaSessionController({
        handlers: { onPlay: () => {} },
      });
      expect(
        controller.handleAction("stop" as unknown as MediaSessionAction),
      ).toBe(false);
    });
  });

  describe("clear, getSnapshot and dispose", () => {
    it("clear resets snapshots, throttle timer and calls host.clear", () => {
      let time = 0;
      let clearCalls = 0;
      const emitted: SerializedNowPlayingState[] = [];
      const controller = createMediaSessionController({
        host: {
          setNowPlaying: (state) => emitted.push(state),
          clear: () => {
            clearCalls += 1;
          },
        },
        now: () => time,
      });

      controller.update({ title: "Song", positionMs: 0 });
      time = 10;
      expect(controller.update({ title: "Song", positionMs: 100 })).toBe(false);
      expect(controller.getSnapshot()?.title).toBe("Song");

      controller.clear();
      expect(clearCalls).toBe(1);
      expect(controller.getSnapshot()).toBeNull();
      expect(controller.flush()).toBe(false);

      time = 20;
      expect(controller.update({ title: "Song", positionMs: 0 })).toBe(true);
      expect(emitted.length).toBe(2);
    });

    it("dispose stops update, flush and handleAction and clears pending", () => {
      let time = 0;
      const emitted: SerializedNowPlayingState[] = [];
      let playCalls = 0;
      const controller = createMediaSessionController({
        host: { setNowPlaying: (state) => emitted.push(state) },
        handlers: { onPlay: () => (playCalls += 1) },
        now: () => time,
      });

      expect(controller.update({ title: "Song", playbackState: "playing" })).toBe(true);
      time = 10;
      expect(controller.update({ title: "Song", positionMs: 500, playbackState: "playing" })).toBe(
        false,
      );
      expect(emitted.length).toBe(1);

      controller.dispose();
      expect(controller.update({ title: "Other", playbackState: "playing" })).toBe(false);
      expect(controller.flush()).toBe(false);
      expect(controller.handleAction("play")).toBe(false);
      expect(playCalls).toBe(0);
      expect(emitted.length).toBe(1);
      expect(() => controller.dispose()).not.toThrow();
    });
  });
});

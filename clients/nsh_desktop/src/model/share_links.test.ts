import { describe, expect, it } from "bun:test";
import {
  MAX_SHARE_URL_LENGTH,
  MAX_TIMESTAMP_SEC,
  PREET_SHARE_SCHEME,
  PREET_WEB_SHARE_ORIGIN,
  ROOM_SHARE_SCHEME,
  buildAlbumShareUrl,
  buildPlaylistShareUrl,
  buildRoomInviteUrl,
  buildShareLink,
  buildShareUrl,
  buildShareUrlFromCollection,
  buildShareUrlFromTrack,
  buildTrackShareUrl,
  canonicalizeShareUrl,
  formatTimestampQuery,
  isBlockedParamName,
  isValidShareUrl,
  parseShareUrl,
  parseTimestampParam,
} from "./share_links";

describe("share_links constants", () => {
  it("matches canonical Preet and room share schemes", () => {
    expect(PREET_SHARE_SCHEME).toBe("preet://");
    expect(PREET_WEB_SHARE_ORIGIN).toBe("https://preet.music");
    expect(ROOM_SHARE_SCHEME).toBe("preet://jam/");
  });
});

describe("parseTimestampParam & formatTimestampQuery", () => {
  it("parses numeric, suffixed, colon, and compound durations", () => {
    expect(parseTimestampParam(0)).toBe(0);
    expect(parseTimestampParam(42)).toBe(42);
    expect(parseTimestampParam(42.9)).toBe(42);
    expect(parseTimestampParam("0")).toBe(0);
    expect(parseTimestampParam("90")).toBe(90);
    expect(parseTimestampParam("90s")).toBe(90);
    expect(parseTimestampParam("12.7s")).toBe(12);
    expect(parseTimestampParam("1m30s")).toBe(90);
    expect(parseTimestampParam("1h2m3s")).toBe(3723);
    expect(parseTimestampParam("2m")).toBe(120);
    expect(parseTimestampParam("1h")).toBe(3600);
    expect(parseTimestampParam("1:30")).toBe(90);
    expect(parseTimestampParam("01:02:03")).toBe(3723);
    expect(parseTimestampParam(MAX_TIMESTAMP_SEC)).toBe(MAX_TIMESTAMP_SEC);
  });

  it("rejects invalid, negative, non-finite, and out-of-range timestamps", () => {
    expect(parseTimestampParam(null)).toBeNull();
    expect(parseTimestampParam(undefined)).toBeNull();
    expect(parseTimestampParam("")).toBeNull();
    expect(parseTimestampParam("   ")).toBeNull();
    expect(parseTimestampParam("-5")).toBeNull();
    expect(parseTimestampParam(-1)).toBeNull();
    expect(parseTimestampParam(Number.NaN)).toBeNull();
    expect(parseTimestampParam(Number.POSITIVE_INFINITY)).toBeNull();
    expect(parseTimestampParam("abc")).toBeNull();
    expect(parseTimestampParam("1:99")).toBeNull();
    expect(parseTimestampParam(MAX_TIMESTAMP_SEC + 1)).toBeNull();
  });

  it("formats only positive timestamps as ?t=<seconds>", () => {
    expect(formatTimestampQuery(0)).toBe("");
    expect(formatTimestampQuery(-10)).toBe("");
    expect(formatTimestampQuery(null)).toBe("");
    expect(formatTimestampQuery(45)).toBe("?t=45");
    expect(formatTimestampQuery(45.8)).toBe("?t=45");
  });
});

describe("isBlockedParamName", () => {
  it("flags tracking, auth, cookie, session, and signed-URL params", () => {
    for (const key of [
      "si",
      "SI",
      "utm_source",
      "utm_medium",
      "utm_campaign",
      "fbclid",
      "gclid",
      "cookie",
      "Cookie",
      "set-cookie",
      "SAPISID",
      "SAPISIDHASH",
      "__Secure-1PSID",
      "__Host-GAPS",
      "authuser",
      "authorization",
      "access_token",
      "id_token",
      "refresh_token",
      "token",
      "session_id",
      "pot",
      "po_token",
      "visitorData",
      "signature",
      "sig",
      "lsig",
      "sparams",
      "expire",
      "_ga_XYZ",
    ]) {
      expect(isBlockedParamName(key)).toBe(true);
    }
  });

  it("does not block safe content params", () => {
    expect(isBlockedParamName("v")).toBe(false);
    expect(isBlockedParamName("t")).toBe(false);
    expect(isBlockedParamName("start")).toBe(false);
    expect(isBlockedParamName("list")).toBe(false);
  });
});

describe("builders", () => {
  it("builds canonical preet:// and https://preet.music URLs for all kinds", () => {
    expect(buildTrackShareUrl("dQw4w9WgXcQ")).toBe("preet://track/dQw4w9WgXcQ");
    expect(buildTrackShareUrl("dQw4w9WgXcQ", 0)).toBe("preet://track/dQw4w9WgXcQ");
    expect(buildTrackShareUrl("dQw4w9WgXcQ", 95)).toBe("preet://track/dQw4w9WgXcQ?t=95");
    expect(buildTrackShareUrl("dQw4w9WgXcQ", 95, { format: "web" })).toBe(
      "https://preet.music/track/dQw4w9WgXcQ?t=95",
    );

    expect(buildAlbumShareUrl("MPREb_abc123")).toBe("preet://album/MPREb_abc123");
    expect(buildAlbumShareUrl("MPREb_abc123", { format: "web" })).toBe(
      "https://preet.music/album/MPREb_abc123",
    );

    expect(buildPlaylistShareUrl("PL12345_abc")).toBe("preet://playlist/PL12345_abc");
    expect(buildPlaylistShareUrl("PL12345_abc", { format: "web" })).toBe(
      "https://preet.music/playlist/PL12345_abc",
    );

    expect(buildRoomInviteUrl("abc234")).toBe("preet://jam/ABC234");
    expect(buildRoomInviteUrl("ab-c234")).toBe("preet://jam/ABC234");
    expect(buildRoomInviteUrl("abc234", { format: "web" })).toBe(
      "https://preet.music/jam/ABC234",
    );
  });

  it("builds from Track and CollectionRef helpers", () => {
    expect(buildShareUrlFromTrack({ videoId: "vid-1" })).toBe("preet://track/vid-1");
    expect(buildShareUrlFromTrack({ videoId: "vid-1" }, 42_900)).toBe("preet://track/vid-1?t=42");
    expect(buildShareUrlFromTrack({ videoId: "vid-1" }, 500)).toBe("preet://track/vid-1");
    expect(buildShareUrlFromTrack({ videoId: "vid-1" }, -1000)).toBe("preet://track/vid-1");
    expect(buildShareUrlFromTrack(null, 5000)).toBe("");

    expect(buildShareUrlFromCollection({ browseId: "MPREb_1", kind: "album" })).toBe(
      "preet://album/MPREb_1",
    );
    expect(buildShareUrlFromCollection({ browseId: "PL_1", kind: "playlist" })).toBe(
      "preet://playlist/PL_1",
    );
    expect(buildShareUrlFromCollection({ browseId: "UC_1", kind: "artist" })).toBe("");
    expect(buildShareUrlFromCollection(undefined)).toBe("");
  });

  it("rejects invalid IDs, room codes, and timestamps without throwing", () => {
    expect(buildShareUrl({ kind: "track", id: "" })).toBe("");
    expect(buildShareUrl({ kind: "track", id: "../etc/passwd" })).toBe("");
    expect(buildShareUrl({ kind: "track", id: "abc?si=1" })).toBe("");
    expect(buildShareUrl({ kind: "album", id: "bad/id" })).toBe("");
    expect(buildShareUrl({ kind: "playlist", id: "bad id" })).toBe("");
    expect(buildShareUrl({ kind: "room", code: "AB" })).toBe("");
    expect(buildShareUrl({ kind: "room", code: "ABC2345" })).toBe("");

    const badTs = buildShareLink({ kind: "track", id: "vid-1", startSec: -5 });
    expect(badTs.ok).toBe(false);
    if (!badTs.ok) expect(badTs.error).toBe("invalid_timestamp");
  });
});

describe("parseShareUrl", () => {
  it("parses canonical preet:// links and preserves ID case", () => {
    const track = parseShareUrl("preet://track/dQw4w9WgXcQ?t=1m30s");
    expect(track).toEqual({
      ok: true,
      link: { kind: "track", id: "dQw4w9WgXcQ", startSec: 90 },
      canonicalUrl: "preet://track/dQw4w9WgXcQ?t=90",
      strippedParams: [],
      hadFragment: false,
    });

    const trackZero = parseShareUrl("preet://TRACK/AbC_123?t=0");
    expect(trackZero).toEqual({
      ok: true,
      link: { kind: "track", id: "AbC_123" },
      canonicalUrl: "preet://track/AbC_123",
      strippedParams: [],
      hadFragment: false,
    });

    const album = parseShareUrl("preet://album/MPREb_xyz/");
    expect(album.ok).toBe(true);
    if (album.ok) {
      expect(album.link).toEqual({ kind: "album", id: "MPREb_xyz" });
      expect(album.canonicalUrl).toBe("preet://album/MPREb_xyz");
    }

    const playlist = parseShareUrl("preet://playlist/PLabc_123");
    expect(playlist.ok).toBe(true);
    if (playlist.ok) {
      expect(playlist.link).toEqual({ kind: "playlist", id: "PLabc_123" });
      expect(playlist.canonicalUrl).toBe("preet://playlist/PLabc_123");
    }

    const room = parseShareUrl("preet://jam/abc234");
    expect(room).toEqual({
      ok: true,
      link: { kind: "room", code: "ABC234" },
      canonicalUrl: "preet://jam/ABC234",
      strippedParams: [],
      hadFragment: false,
    });

    const roomAlias = parseShareUrl("preet://room/zx9-qw2");
    expect(roomAlias.ok).toBe(true);
    if (roomAlias.ok) {
      expect(roomAlias.canonicalUrl).toBe("preet://jam/ZX9QW2");
    }
  });

  it("parses https://preet.music web share URLs", () => {
    expect(canonicalizeShareUrl("https://preet.music/track/vid-1?t=45")).toBe(
      "preet://track/vid-1?t=45",
    );
    expect(canonicalizeShareUrl("https://www.preet.music/album/MPREb_1")).toBe(
      "preet://album/MPREb_1",
    );
    expect(canonicalizeShareUrl("https://preet.music/playlist/PL_9")).toBe(
      "preet://playlist/PL_9",
    );
    expect(canonicalizeShareUrl("https://preet.music/jam/abc234")).toBe(
      "preet://jam/ABC234",
    );
    expect(
      canonicalizeShareUrl("preet://track/vid-1?t=45", { format: "web" }),
    ).toBe("https://preet.music/track/vid-1?t=45");
  });

  it("parses YouTube and YouTube Music URLs into canonical Preet links", () => {
    expect(
      canonicalizeShareUrl("https://music.youtube.com/watch?v=dQw4w9WgXcQ&t=42s"),
    ).toBe("preet://track/dQw4w9WgXcQ?t=42");

    expect(
      canonicalizeShareUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ&start=1:05"),
    ).toBe("preet://track/dQw4w9WgXcQ?t=65");

    expect(canonicalizeShareUrl("https://youtu.be/dQw4w9WgXcQ?t=12")).toBe(
      "preet://track/dQw4w9WgXcQ?t=12",
    );

    expect(canonicalizeShareUrl("https://music.youtube.com/browse/MPREb_abc123")).toBe(
      "preet://album/MPREb_abc123",
    );

    expect(canonicalizeShareUrl("https://music.youtube.com/browse/VLPLxyz789")).toBe(
      "preet://playlist/PLxyz789",
    );

    expect(canonicalizeShareUrl("https://music.youtube.com/playlist?list=PLxyz789")).toBe(
      "preet://playlist/PLxyz789",
    );
  });

  it("strictly strips tracking, auth, cookie, token, userinfo, unknown params, and fragments", () => {
    const dirty =
      "https://user:supersecret@music.youtube.com/watch?v=dQw4w9WgXcQ&t=42" +
      "&si=track_abc&utm_source=whatsapp&utm_campaign=launch&fbclid=fb1" +
      "&SAPISID=my_sapisid&cookie=SID=secret123&authorization=Bearer_xyz" +
      "&__Secure-1PSID=sec&pot=po_tok_val&visitorData=vd_val&sig=signed" +
      "&list=PLhidden&custom_extra=1#secret-fragment";

    const result = parseShareUrl(dirty);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.canonicalUrl).toBe("preet://track/dQw4w9WgXcQ?t=42");
    expect(result.hadFragment).toBe(true);
    expect(result.strippedParams).toContain("userinfo");
    expect(result.strippedParams).toContain("si");
    expect(result.strippedParams).toContain("utm_source");
    expect(result.strippedParams).toContain("utm_campaign");
    expect(result.strippedParams).toContain("fbclid");
    expect(result.strippedParams).toContain("sapisid");
    expect(result.strippedParams).toContain("cookie");
    expect(result.strippedParams).toContain("authorization");
    expect(result.strippedParams).toContain("__secure-1psid");
    expect(result.strippedParams).toContain("pot");
    expect(result.strippedParams).toContain("visitordata");
    expect(result.strippedParams).toContain("sig");
    expect(result.strippedParams).toContain("list");
    expect(result.strippedParams).toContain("custom_extra");
    expect(result.strippedParams).not.toContain("v");
    expect(result.strippedParams).not.toContain("t");

    // Ensure zero secret values ever appear anywhere in the result
    const serialized = JSON.stringify(result);
    for (const secret of [
      "supersecret",
      "track_abc",
      "my_sapisid",
      "secret123",
      "Bearer_xyz",
      "po_tok_val",
      "vd_val",
      "signed",
      "secret-fragment",
    ]) {
      expect(serialized).not.toContain(secret);
    }
  });

  it("strips control/zero-width characters and rejects unsafe schemes & traversal", () => {
    expect(canonicalizeShareUrl("  \u200Bpreet://jam/abc234\uFEFF  ")).toBe(
      "preet://jam/ABC234",
    );

    const js = parseShareUrl("javascript:alert(1)");
    expect(js.ok).toBe(false);
    if (!js.ok) expect(js.error).toBe("unsupported_scheme");

    const data = parseShareUrl("data:text/html,<h1>hi</h1>");
    expect(data.ok).toBe(false);
    if (!data.ok) expect(data.error).toBe("unsupported_scheme");

    const evilHost = parseShareUrl("https://evil.example/track/vid-1");
    expect(evilHost.ok).toBe(false);
    if (!evilHost.ok) expect(evilHost.error).toBe("unsupported_host");

    const traversal = parseShareUrl("preet://track/abc%2F..%2Fsecret");
    expect(traversal.ok).toBe(false);
    if (!traversal.ok) expect(traversal.error).toBe("invalid_id");

    const badTs = parseShareUrl("preet://track/vid-1?t=nope");
    expect(badTs.ok).toBe(false);
    if (!badTs.ok) expect(badTs.error).toBe("invalid_timestamp");

    const tooLong = parseShareUrl(`preet://track/${"a".repeat(MAX_SHARE_URL_LENGTH)}`);
    expect(tooLong.ok).toBe(false);
    if (!tooLong.ok) expect(tooLong.error).toBe("too_long");

    expect(isValidShareUrl("preet://track/vid-1")).toBe(true);
    expect(isValidShareUrl("not a url")).toBe(false);
    expect(isValidShareUrl("")).toBe(false);
  });

  it("round-trips every share link kind losslessly", () => {
    const urls = [
      buildTrackShareUrl("dQw4w9WgXcQ"),
      buildTrackShareUrl("dQw4w9WgXcQ", 137),
      buildAlbumShareUrl("MPREb_abc123"),
      buildPlaylistShareUrl("PL_xyz789"),
      buildRoomInviteUrl("ZX9QW2"),
    ];
    for (const url of urls) {
      const parsed = parseShareUrl(url);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) continue;
      expect(parsed.canonicalUrl).toBe(url);
      expect(buildShareUrl(parsed.link)).toBe(url);
      expect(parsed.strippedParams).toEqual([]);
      expect(parsed.hadFragment).toBe(false);
    }
  });
});

describe("share_links adversarial D2 regressions", () => {
  it("rejects malformed link objects without throwing", () => {
    expect(buildShareLink(null as unknown as Parameters<typeof buildShareLink>[0]).ok).toBe(false);
    const parsed = parseShareUrl("preet://track/abc\r\n?si=secret&t=5#frag");
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.canonicalUrl).toBe("preet://track/abc?t=5");
    expect(JSON.stringify(parsed)).not.toContain("secret");
    expect(parseShareUrl("preet://track/" + "a".repeat(5000)).ok).toBe(false);
    expect(parseShareUrl("javascript:alert(1)").ok).toBe(false);
    expect(parseShareUrl("https://evil.example/track/abc").ok).toBe(false);
    expect(buildShareUrl({ kind: "track", id: "ok", startSec: Number.NaN })).toBe("");
    expect(buildShareUrl({ kind: "track", id: "ok", startSec: -5 })).toBe("");
    expect(buildShareUrl({ kind: "track", id: "a".repeat(129) })).toBe("");
  });
});

import { describe, expect, it } from "bun:test";
import type { Track } from "../../model/player_model";
import type { PlaylistRecord } from "../../model/v1_contracts";
import {
  canMoveTrack,
  exportPlaylist,
  exportPlaylistJson,
  exportPlaylistM3U8,
  isSafePlaylistRef,
  moveTrackByIndex,
  moveTrackStep,
  parsePlaylistImport,
  parsePlaylistJson,
  parsePlaylistM3U8,
  parsePlaylistText,
  sanitizePlaylistFilename,
} from "./playlist_io";

function track(overrides: Partial<Track> & { videoId: string }): Track {
  return {
    title: "Untitled",
    artist: "Unknown Artist",
    ...overrides,
  };
}

function playlist(overrides: Partial<PlaylistRecord> = {}): PlaylistRecord {
  return {
    id: "pl-1",
    name: "My Playlist",
    tracks: [],
    updatedAtMs: 1_700_000_000_000,
    ...overrides,
  };
}

const DEV = track({
  videoId: "dQw4w9WgXcQ",
  title: "मेरा दिल, \"Live\" (2026)",
  artist: "अमित त्रिवेदी",
  durationSec: 240,
});

const FULL = track({
  videoId: "abc_123-XYZ",
  title: "Alpha & Beta",
  artist: "Aarav",
  artistId: "art-aarav",
  album: "First Light",
  albumId: "alb-1",
  durationSec: 200,
  artworkUrl: "https://i.ytimg.com/vi/abc/hq.jpg",
});

describe("isSafePlaylistRef", () => {
  it("accepts safe bare ids, preet refs, and http(s) youtube URLs", () => {
    expect(isSafePlaylistRef("dQw4w9WgXcQ")).toBe(true);
    expect(isSafePlaylistRef("abc_123-XYZ.4")).toBe(true);
    expect(isSafePlaylistRef("preet:track:abc_123")).toBe(true);
    expect(isSafePlaylistRef("https://music.youtube.com/watch?v=dQw4w9WgXcQ")).toBe(true);
    expect(isSafePlaylistRef("http://youtube.com/watch?v=abc")).toBe(true);
    expect(isSafePlaylistRef("https://youtu.be/abc123")).toBe(true);
  });

  it("rejects path traversal and filesystem paths", () => {
    for (const ref of [
      "../../etc/passwd",
      "%2e%2e%2fsecret",
      "%2E%2E%2Fsecret",
      "C:\\Windows\\system32",
      "C:/Windows/system32",
      "\\\\server\\share",
      "/etc/hosts",
      "..",
      "a..b",
      "foo/bar",
      "foo\\bar",
    ]) {
      expect(isSafePlaylistRef(ref)).toBe(false);
    }
  });

  it("rejects dangerous schemes", () => {
    for (const ref of [
      "file:///etc/passwd",
      "javascript:alert(1)",
      "JAVASCRIPT:alert(1)",
      "data:text/plain,hi",
      "vbscript:msgbox(1)",
      "blob:https://example.com/x",
      "ftp://example.com/file",
    ]) {
      expect(isSafePlaylistRef(ref)).toBe(false);
    }
  });

  it("rejects empty, oversized, whitespace, and control characters", () => {
    expect(isSafePlaylistRef("")).toBe(false);
    expect(isSafePlaylistRef("   ")).toBe(false);
    expect(isSafePlaylistRef("abc def")).toBe(false);
    expect(isSafePlaylistRef(" abc")).toBe(false);
    expect(isSafePlaylistRef("abc\n")).toBe(false);
    expect(isSafePlaylistRef("abc\r\n#EXTINF:0,evil")).toBe(false);
    expect(isSafePlaylistRef("abc\u0000def")).toBe(false);
    expect(isSafePlaylistRef("a".repeat(2049))).toBe(false);
    expect(isSafePlaylistRef("preet:track:")).toBe(false);
    expect(isSafePlaylistRef("preet:track:../x")).toBe(false);
  });

  it("rejects URLs carrying traversal", () => {
    expect(isSafePlaylistRef("https://music.youtube.com/watch?v=abc..def")).toBe(false);
    expect(isSafePlaylistRef("https://music.youtube.com/%2e%2e/secret")).toBe(false);
  });
});

describe("sanitizePlaylistFilename", () => {
  it("strips traversal and path separators", () => {
    const a = sanitizePlaylistFilename("../../etc/passwd", "m3u8");
    expect(a).not.toContain("..");
    expect(a).not.toContain("/");
    expect(a).not.toContain("\\");
    expect(a.endsWith(".m3u8")).toBe(true);
    expect(a).toBe("etc passwd.m3u8");

    const b = sanitizePlaylistFilename("C:\\Windows\\system32", "json");
    expect(b).not.toContain("\\");
    expect(b).not.toContain(":");
    expect(b.endsWith(".json")).toBe(true);
  });

  it("falls back to playlist and removes control chars", () => {
    expect(sanitizePlaylistFilename("..", "m3u8")).toBe("playlist.m3u8");
    expect(sanitizePlaylistFilename("   ", "json")).toBe("playlist.json");
    expect(sanitizePlaylistFilename("", "m3u8")).toBe("playlist.m3u8");
    expect(sanitizePlaylistFilename("\u0000evil\nname|<?>", "m3u8")).toBe("evil name.m3u8");
    expect(sanitizePlaylistFilename("a/b\\c", "json")).toBe("a b c.json");
  });

  it("limits length", () => {
    const long = sanitizePlaylistFilename("x".repeat(200), "m3u8");
    expect(long.length).toBeLessThanOrEqual(64 + ".m3u8".length);
    expect(long.endsWith(".m3u8")).toBe(true);
  });
});

describe("M3U8 export/parse round-trip", () => {
  it("exports and parses tracks including Devanagari, missing duration, and special chars", () => {
    const noDuration = track({ videoId: "noDur1", title: "No Duration", artist: "Nobody" });
    const out = exportPlaylistM3U8(playlist({ name: "प्रिय सूची", tracks: [DEV, noDuration, FULL] }));

    expect(out.ok).toBe(true);
    expect(out.format).toBe("m3u8");
    expect(out.trackCount).toBe(3);
    expect(out.filename).toBe("प्रिय सूची.m3u8");
    expect(out.content.startsWith("#EXTM3U\n")).toBe(true);
    expect(out.content).toContain("#PLAYLIST:प्रिय सूची");
    expect(out.content).toContain("#EXTINF:240,अमित त्रिवेदी - मेरा दिल, \"Live\" (2026)");
    expect(out.content).toContain("#EXTINF:-1,Nobody - No Duration");
    expect(out.content).toContain("https://music.youtube.com/watch?v=dQw4w9WgXcQ");
    expect(out.content).toContain("https://music.youtube.com/watch?v=abc_123-XYZ");

    const parsed = parsePlaylistM3U8(out.content);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.format).toBe("m3u8");
    expect(parsed.name).toBe("प्रिय सूची");
    expect(parsed.rejected).toEqual([]);
    expect(parsed.tracks).toEqual([
      { videoId: "dQw4w9WgXcQ", title: DEV.title, artist: DEV.artist, durationSec: 240 },
      { videoId: "noDur1", title: "No Duration", artist: "Nobody" },
      { videoId: "abc_123-XYZ", title: FULL.title, artist: FULL.artist, durationSec: 200 },
    ]);
  });

  it("extracts ids from youtube.com, youtu.be, preet refs, and bare ids", () => {
    const input = [
      "#EXTM3U",
      "# a comment",
      "#PLAYLIST:Imported",
      "#EXTINF:10,A - One",
      "https://music.youtube.com/watch?v=vidA",
      "#EXTINF:20,B - Two",
      "https://youtu.be/vidB",
      "#EXTINF:30,C - Three",
      "preet:track:vidC",
      "#EXTINF:40,D - Four",
      "vidD",
    ].join("\n");
    const parsed = parsePlaylistM3U8(input);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.name).toBe("Imported");
    expect(parsed.tracks.map((t) => t.videoId)).toEqual(["vidA", "vidB", "vidC", "vidD"]);
    expect(parsed.tracks[0]).toEqual({ videoId: "vidA", title: "One", artist: "A", durationSec: 10 });
    expect(parsed.rejected).toEqual([]);
  });

  it("uses fallback name when no #PLAYLIST header", () => {
    const parsed = parsePlaylistM3U8("#EXTM3U\nvidA\n", "Fallback Name");
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.name).toBe("Fallback Name");
      expect(parsed.tracks).toEqual([
        { videoId: "vidA", title: "Unknown Title", artist: "Unknown Artist" },
      ]);
    }
  });

  it("treats negative or NaN durations as unknown without rejecting the track", () => {
    const input = "#EXTINF:-1,A - Neg\nvidA\n#EXTINF:NaN,B - Bad\nvidB\n";
    const parsed = parsePlaylistM3U8(input);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.tracks.length).toBe(2);
    expect(parsed.tracks[0].durationSec).toBeUndefined();
    expect(parsed.tracks[1].durationSec).toBeUndefined();
  });
});

describe("M3U8 rejection and injection safety", () => {
  it("rejects unsafe refs and malformed entries into rejected", () => {
    const bad = [
      "../../etc/passwd",
      "%2e%2e%2fsecret",
      "C:\\Windows\\system32",
      "\\\\server\\share",
      "/etc/hosts",
      "file:///etc/passwd",
      "javascript:alert(1)",
      "data:text/plain,hi",
      "https://example.com/not-youtube",
      "https://music.youtube.com/watch?v=bad..id",
    ];
    for (const ref of bad) {
      const parsed = parsePlaylistM3U8("#EXTM3U\n" + ref + "\n");
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) {
        expect(parsed.format).toBe("m3u8");
        expect(parsed.rejected.length).toBe(1);
        expect(parsed.rejected[0].line).toBe(2);
        expect(parsed.rejected[0].raw).toBe(ref.slice(0, 120));
      }
    }
  });

  it("keeps valid tracks while reporting rejected lines", () => {
    const parsed = parsePlaylistM3U8(
      "#EXTM3U\n../../etc/passwd\n#EXTINF:5,A - Good\nvidGood\nfile:///etc/passwd\n",
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.tracks).toEqual([
      { videoId: "vidGood", title: "Good", artist: "A", durationSec: 5 },
    ]);
    expect(parsed.rejected.length).toBe(2);
    expect(parsed.rejected[0].line).toBe(2);
    expect(parsed.rejected[1].line).toBe(5);
  });

  it("sanitizes metadata so export cannot inject M3U8 directives", () => {
    const evil = track({
      videoId: "vid1",
      title: "Good\r\n#EXTINF:0,Injected\r\n#EXTM3U",
      artist: "Artist\n#PLAYLIST:Evil",
      durationSec: 12,
    });
    const out = exportPlaylistM3U8(
      playlist({ name: "Name\r\n#PLAYLIST:Evil", tracks: [evil] }),
    );
    expect(out.content).not.toContain("\r");
    const lines = out.content.split("\n").filter((l) => l.length > 0);
    expect(lines).toEqual([
      "#EXTM3U",
      "#PLAYLIST:Name #PLAYLIST:Evil",
      "#EXTINF:12,Artist #PLAYLIST:Evil - Good #EXTINF:0,Injected #EXTM3U",
      "https://music.youtube.com/watch?v=vid1",
    ]);
    const parsed = parsePlaylistM3U8(out.content);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.tracks.length).toBe(1);
    expect(parsed.tracks[0].title).not.toContain("\n");
    expect(parsed.tracks[0].artist).not.toContain("\n");
    expect(parsed.name).not.toContain("\n");
  });

  it("does not turn an injected CRLF directive in input into an extra track", () => {
    const parsed = parsePlaylistM3U8(
      "#EXTM3U\r\n#EXTINF:10,Artist - Title\r\n#EXTINF:0,evil\r\nhttps://music.youtube.com/watch?v=vid1\r\n",
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.tracks.length).toBe(1);
    expect(parsed.tracks[0].videoId).toBe("vid1");
    expect(parsed.tracks[0].title).toBe("evil");
    expect(parsed.tracks[0].title).not.toContain("\r");
    expect(parsed.tracks[0].title).not.toContain("\n");

    const header = parsePlaylistM3U8("#EXTM3U\n#PLAYLIST:Name\r\n#EXTINF:0,evil\n");
    expect(header.ok).toBe(true);
    if (!header.ok) return;
    expect(header.name).toBe("Name");
    expect(header.tracks).toEqual([]);
  });

  it("caps M3U8 tracks at 5000", () => {
    const lines = ["#EXTM3U"];
    for (let i = 0; i < 5001; i += 1) lines.push("t" + i);
    const parsed = parsePlaylistM3U8(lines.join("\n"));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.tracks.length).toBe(5000);
    expect(parsed.rejected.length).toBe(1);
    expect(parsed.rejected[0].reason).toContain("5000");
  });
});

describe("JSON export/parse round-trip", () => {
  it("exports envelope and round-trips through parse", () => {
    const out = exportPlaylistJson(playlist({ name: "JSON List", tracks: [DEV, FULL] }));
    expect(out.ok).toBe(true);
    expect(out.format).toBe("json");
    expect(out.filename).toBe("JSON List.json");
    expect(out.trackCount).toBe(2);
    expect(out.content).toContain("\n  \"version\": 1");
    const envelope = JSON.parse(out.content);
    expect(envelope.schema).toBe("preet.playlist.v1");
    expect(typeof envelope.exportedAtMs).toBe("number");
    expect(Number.isFinite(envelope.exportedAtMs)).toBe(true);
    expect(envelope.exportedAtMs).toBeGreaterThan(0);
    expect(envelope.version).toBe(1);
    expect(envelope.format).toBe("preet-playlist");
    expect(envelope.name).toBe("JSON List");
    expect(envelope.updatedAtMs).toBe(1_700_000_000_000);
    expect(Object.keys(envelope).sort()).toEqual(
      ["schema", "exportedAtMs", "format", "name", "tracks", "updatedAtMs", "version"].sort(),
    );

    const parsed = parsePlaylistJson(out.content);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.format).toBe("json");
    expect(parsed.name).toBe("JSON List");
    expect(parsed.rejected).toEqual([]);
    expect(parsed.tracks).toEqual([DEV, FULL]);
  });

  it("parses plain object and raw array", () => {
    const obj = parsePlaylistJson(
      JSON.stringify({ name: "Plain", tracks: [{ videoId: "v1", title: "T1", artist: "A1" }] }),
    );
    expect(obj.ok).toBe(true);
    if (obj.ok) {
      expect(obj.name).toBe("Plain");
      expect(obj.tracks).toEqual([{ videoId: "v1", title: "T1", artist: "A1" }]);
    }

    const arr = parsePlaylistJson(
      JSON.stringify([{ videoId: "v2", title: "T2", artist: "A2", durationSec: 0 }]),
      "Array Fallback",
    );
    expect(arr.ok).toBe(true);
    if (arr.ok) {
      expect(arr.name).toBe("Array Fallback");
      expect(arr.tracks).toEqual([
        { videoId: "v2", title: "T2", artist: "A2", durationSec: 0 },
      ]);
    }
  });

  it("exports only allowlisted fields and safe artwork URLs", () => {
    const sneaky = {
      ...FULL,
      videoId: "vidX",
      artworkUrl: "file:///etc/passwd",
      evil: "should-not-leak",
    } as unknown as Track;
    const out = exportPlaylistJson(playlist({ tracks: [sneaky] }));
    const envelope = JSON.parse(out.content);
    expect(envelope.tracks.length).toBe(1);
    const exportedTrack = envelope.tracks[0];
    expect(exportedTrack).toEqual({
      videoId: "vidX",
      title: FULL.title,
      artist: FULL.artist,
      artistId: FULL.artistId,
      album: FULL.album,
      albumId: FULL.albumId,
      durationSec: FULL.durationSec,
    });
    expect(exportedTrack.artworkUrl).toBeUndefined();
    expect(exportedTrack.evil).toBeUndefined();
    expect(Object.keys(exportedTrack).sort()).toEqual(
      ["album", "albumId", "artist", "artistId", "durationSec", "title", "videoId"].sort(),
    );
  });

  it("drops non-http artwork URLs on parse", () => {
    const parsed = parsePlaylistJson(
      JSON.stringify({
        tracks: [
          { videoId: "v1", title: "T", artist: "A", artworkUrl: "javascript:alert(1)" },
          { videoId: "v2", title: "T", artist: "A", artworkUrl: "https://ok.example/img.png" },
        ],
      }),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.tracks[0].artworkUrl).toBeUndefined();
    expect(parsed.tracks[1].artworkUrl).toBe("https://ok.example/img.png");
  });
});

describe("JSON rejection and hardening", () => {
  it("rejects malformed JSON, wrong roots, and missing tracks", () => {
    for (const input of ["{not json", "[", "42", "null", "\"str\"", "{\"name\":\"x\"}", "{\"tracks\":1}"]) {
      const parsed = parsePlaylistJson(input);
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) expect(parsed.format).toBe("json");
    }
  });

  it("rejects unsafe refs, non-string videoIds, and invalid durations", () => {
    const badTracks = [
      { videoId: "../../etc/passwd", title: "T", artist: "A" },
      { videoId: "javascript:alert(1)", title: "T", artist: "A" },
      { videoId: 123, title: "T", artist: "A" },
      { videoId: null, title: "T", artist: "A" },
      { videoId: "ok1", title: "T", artist: "A", durationSec: -5 },
      { videoId: "ok2", title: "T", artist: "A", durationSec: "NaN" },
      { videoId: "ok3", title: "T", artist: "A", durationSec: "10" },
      { videoId: "ok4", title: 42, artist: "A" },
      { videoId: "ok5", title: "T", artist: 42 },
      "not-an-object",
    ];
    const parsed = parsePlaylistJson(JSON.stringify({ tracks: badTracks }));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.format).toBe("json");
      expect(parsed.rejected.length).toBe(badTracks.length);
      expect(parsed.rejected[0].line).toBe(1);
    }

    const mixed = parsePlaylistJson(
      JSON.stringify({
        tracks: [
          { videoId: "../../etc/passwd" },
          { videoId: "good", title: "Good", artist: "Artist", durationSec: 10 },
          { videoId: 99 },
        ],
      }),
    );
    expect(mixed.ok).toBe(true);
    if (mixed.ok) {
      expect(mixed.tracks).toEqual([
        { videoId: "good", title: "Good", artist: "Artist", durationSec: 10 },
      ]);
      expect(mixed.rejected.length).toBe(2);
    }
  });

  it("does not pollute prototypes from __proto__/constructor keys", () => {
    const payload = JSON.stringify({
      name: "Proto",
      __proto__: { pollutedRoot: true },
      tracks: [
        {
          videoId: "v1",
          title: "T",
          artist: "A",
          __proto__: { polluted: true },
          constructor: { prototype: { polluted2: true } },
        },
      ],
    });
    const parsed = parsePlaylistJson(payload);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.tracks).toEqual([{ videoId: "v1", title: "T", artist: "A" }]);
    expect(Object.keys(parsed.tracks[0]).sort()).toEqual(["artist", "title", "videoId"]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).polluted2).toBeUndefined();
    expect(({} as Record<string, unknown>).pollutedRoot).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(parsed.tracks[0], "polluted")).toBe(false);

    const rootProto = parsePlaylistJson('{"__proto__":{"tracks":[{"videoId":"v1"}]}}');
    expect(rootProto.ok).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("caps JSON tracks at 5000", () => {
    const tracks = Array.from({ length: 5001 }, (_, i) => ({
      videoId: "v" + i,
      title: "T",
      artist: "A",
    }));
    const parsed = parsePlaylistJson(JSON.stringify({ name: "Many", tracks }));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.tracks.length).toBe(5000);
    expect(parsed.rejected.length).toBe(1);
    expect(parsed.rejected[0].reason).toContain("5000");
  });
});

describe("oversized and empty input", () => {
  const oversized = "a".repeat(2 * 1024 * 1024 + 1);

  it("rejects M3U8 and JSON payloads over 2 MB", () => {
    const m = parsePlaylistM3U8("#EXTM3U\n" + oversized);
    expect(m.ok).toBe(false);
    if (!m.ok) expect(m.format).toBe("m3u8");

    const j = parsePlaylistJson(oversized);
    expect(j.ok).toBe(false);
    if (!j.ok) expect(j.format).toBe("json");

    const t = parsePlaylistText(oversized);
    expect(t.ok).toBe(false);
    if (!t.ok) expect(t.format).toBe("unknown");
  });

  it("handles empty input cleanly", () => {
    for (const input of ["", "   ", "\n\t\n"]) {
      const parsed = parsePlaylistText(input);
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) {
        expect(parsed.format).toBe("unknown");
        expect(parsed.error.length).toBeGreaterThan(0);
        expect(parsed.rejected).toEqual([]);
      }
    }
    const nonString = parsePlaylistText(123 as unknown as string);
    expect(nonString.ok).toBe(false);
  });
});

describe("parsePlaylistText", () => {
  it("auto-detects JSON and M3U8", () => {
    const jsonOut = exportPlaylistJson(playlist({ name: "J", tracks: [FULL] }));
    const parsedJson = parsePlaylistText(jsonOut.content);
    expect(parsedJson.ok).toBe(true);
    if (parsedJson.ok) {
      expect(parsedJson.format).toBe("json");
      expect(parsedJson.tracks).toEqual([FULL]);
    }

    const m3uOut = exportPlaylistM3U8(playlist({ name: "M", tracks: [FULL] }));
    const parsedM3u = parsePlaylistText(m3uOut.content);
    expect(parsedM3u.ok).toBe(true);
    if (parsedM3u.ok) {
      expect(parsedM3u.format).toBe("m3u8");
      expect(parsedM3u.tracks.length).toBe(1);
    }

    const arrayJson = parsePlaylistText(
      JSON.stringify([{ videoId: "v1", title: "T", artist: "A" }]),
      "Arr",
    );
    expect(arrayJson.ok).toBe(true);
    if (arrayJson.ok) expect(arrayJson.format).toBe("json");

    const bomJson = parsePlaylistText('\ufeff{"name":"BOM","tracks":[]}');
    expect(bomJson.ok).toBe(true);
    if (bomJson.ok) expect(bomJson.name).toBe("BOM");
  });

  it("honors formatHint", () => {
    const asJson = parsePlaylistText("not json", "F", "json");
    expect(asJson.ok).toBe(false);
    if (!asJson.ok) expect(asJson.format).toBe("json");

    const asM3u = parsePlaylistText("#EXTM3U\nvid1\n", "F", "m3u8");
    expect(asM3u.ok).toBe(true);
    if (asM3u.ok) expect(asM3u.format).toBe("m3u8");
  });

  it("exportPlaylist dispatches by format", () => {
    const p = playlist({ tracks: [FULL] });
    const m = exportPlaylist(p, "m3u8");
    expect(m.format).toBe("m3u8");
    expect(m.filename.endsWith(".m3u8")).toBe(true);
    const j = exportPlaylist(p, "json");
    expect(j.format).toBe("json");
    expect(j.filename.endsWith(".json")).toBe(true);
  });
});

describe("track reorder helpers", () => {
  const A = track({ videoId: "a", title: "A" });
  const B = track({ videoId: "b", title: "B" });
  const C = track({ videoId: "c", title: "C" });
  const D = track({ videoId: "d", title: "D" });
  const list = [A, B, C, D];

  it("moveTrackByIndex moves without mutating the source", () => {
    const moved = moveTrackByIndex(list, 0, 2);
    expect(moved.map((t) => t.videoId)).toEqual(["b", "c", "a", "d"]);
    expect(list.map((t) => t.videoId)).toEqual(["a", "b", "c", "d"]);
    expect(moved).not.toBe(list);

    const toFront = moveTrackByIndex(list, 3, 0);
    expect(toFront.map((t) => t.videoId)).toEqual(["d", "a", "b", "c"]);
    expect(list.map((t) => t.videoId)).toEqual(["a", "b", "c", "d"]);

    const back = moveTrackByIndex(list, 1, 3);
    expect(back.map((t) => t.videoId)).toEqual(["a", "c", "d", "b"]);
    expect(list.map((t) => t.videoId)).toEqual(["a", "b", "c", "d"]);
  });

  it("moveTrackByIndex is a safe no-op on same, invalid, and empty inputs", () => {
    const same = moveTrackByIndex(list, 2, 2);
    expect(same.map((t) => t.videoId)).toEqual(["a", "b", "c", "d"]);
    expect(same).not.toBe(list);

    for (const [from, to] of [
      [-1, 0],
      [0, -1],
      [4, 0],
      [0, 4],
      [Number.NaN, 1],
      [1, Number.NaN],
      [1.5, 2],
      [1, Number.POSITIVE_INFINITY],
    ] as const) {
      const unchanged = moveTrackByIndex(list, from, to);
      expect(unchanged.map((t) => t.videoId)).toEqual(["a", "b", "c", "d"]);
      expect(list.map((t) => t.videoId)).toEqual(["a", "b", "c", "d"]);
    }

    expect(moveTrackByIndex([], 0, 0)).toEqual([]);
    const single = [A];
    expect(moveTrackByIndex(single, 0, 0).map((t) => t.videoId)).toEqual(["a"]);
    expect(moveTrackByIndex(single, 0, 1).map((t) => t.videoId)).toEqual(["a"]);
    expect(single.map((t) => t.videoId)).toEqual(["a"]);
  });

  it("moveTrackStep moves one position and respects boundaries", () => {
    expect(moveTrackStep(list, 1, "up").map((t) => t.videoId)).toEqual(["b", "a", "c", "d"]);
    expect(moveTrackStep(list, 2, "down").map((t) => t.videoId)).toEqual(["a", "b", "d", "c"]);
    expect(list.map((t) => t.videoId)).toEqual(["a", "b", "c", "d"]);

    expect(moveTrackStep(list, 0, "up").map((t) => t.videoId)).toEqual(["a", "b", "c", "d"]);
    expect(moveTrackStep(list, 3, "down").map((t) => t.videoId)).toEqual(["a", "b", "c", "d"]);
    for (const [index, dir] of [
      [-1, "up"],
      [4, "down"],
      [Number.NaN, "up"],
      [1.5, "down"],
    ] as const) {
      expect(moveTrackStep(list, index, dir).map((t) => t.videoId)).toEqual(["a", "b", "c", "d"]);
    }
    expect(moveTrackStep([], 0, "up")).toEqual([]);
    expect(moveTrackStep([A], 0, "down").map((t) => t.videoId)).toEqual(["a"]);
    expect(moveTrackStep(list, 1, "left" as unknown as "up" | "down").map((t) => t.videoId)).toEqual([
      "a",
      "b",
      "c",
      "d",
    ]);
  });

  it("canMoveTrack validates bounds, directions, and non-integers", () => {
    expect(canMoveTrack(0, 0, "up")).toBe(false);
    expect(canMoveTrack(0, 0, "down")).toBe(false);
    expect(canMoveTrack(0, 1, "up")).toBe(false);
    expect(canMoveTrack(0, 1, "down")).toBe(false);
    expect(canMoveTrack(0, 2, "up")).toBe(false);
    expect(canMoveTrack(0, 2, "down")).toBe(true);
    expect(canMoveTrack(1, 2, "up")).toBe(true);
    expect(canMoveTrack(1, 2, "down")).toBe(false);
    expect(canMoveTrack(1, 3, "up")).toBe(true);
    expect(canMoveTrack(1, 3, "down")).toBe(true);
    expect(canMoveTrack(-1, 3, "up")).toBe(false);
    expect(canMoveTrack(3, 3, "down")).toBe(false);
    expect(canMoveTrack(Number.NaN, 3, "up")).toBe(false);
    expect(canMoveTrack(1, Number.NaN, "up")).toBe(false);
    expect(canMoveTrack(1.5, 3, "up")).toBe(false);
    expect(canMoveTrack(1, 3, "left" as unknown as "up" | "down")).toBe(false);
  });
});


describe("parsePlaylistImport round-trips", () => {
  it("round-trips m3u8 export preserving order, titles, artists, ids, and durations", () => {
    const noDuration = track({ videoId: "noDur1", title: "No Duration", artist: "Nobody" });
    const out = exportPlaylistM3U8(
      playlist({ name: "प्रिय सूची", tracks: [DEV, noDuration, FULL] }),
    );
    const preview = parsePlaylistImport(out.content, [], "Fallback");
    expect(preview.name).toBe("प्रिय सूची");
    expect(preview.format).toBe("m3u8");
    expect(preview.duplicateCount).toBe(0);
    expect(preview.skippedLines).toBe(0);
    expect(preview.warnings).toEqual([]);
    expect(preview.tracks).toEqual([
      { videoId: "dQw4w9WgXcQ", title: DEV.title, artist: DEV.artist, durationSec: 240 },
      { videoId: "noDur1", title: "No Duration", artist: "Nobody" },
      { videoId: "abc_123-XYZ", title: FULL.title, artist: FULL.artist, durationSec: 200 },
    ]);
  });

  it("round-trips json export preserving fields and schema", () => {
    const out = exportPlaylistJson(playlist({ name: "JSON List", tracks: [DEV, FULL] }));
    const envelope = JSON.parse(out.content);
    expect(envelope.schema).toBe("preet.playlist.v1");

    const preview = parsePlaylistImport(out.content);
    expect(preview.name).toBe("JSON List");
    expect(preview.format).toBe("json");
    expect(preview.duplicateCount).toBe(0);
    expect(preview.skippedLines).toBe(0);
    expect(preview.warnings).toEqual([]);
    expect(preview.tracks).toEqual([DEV, FULL]);
    expect(preview.tracks[1]).toEqual({
      videoId: FULL.videoId,
      title: FULL.title,
      artist: FULL.artist,
      artistId: FULL.artistId,
      album: FULL.album,
      albumId: FULL.albumId,
      durationSec: FULL.durationSec,
      artworkUrl: FULL.artworkUrl,
    });
  });

  it("honors formatHint on ambiguous input", () => {
    const m3uText = "#EXTM3U\n#PLAYLIST:Hinted\n#EXTINF:5,A - B\nvidA\n";
    const hinted = parsePlaylistImport(m3uText, undefined, "Fallback", "m3u8");
    expect(hinted.format).toBe("m3u8");
    expect(hinted.name).toBe("Hinted");
    expect(hinted.tracks.map((t) => t.videoId)).toEqual(["vidA"]);

    const forcedJson = parsePlaylistImport("not json", undefined, "Fallback", "json");
    expect(forcedJson.format).toBe("json");
    expect(forcedJson.tracks).toEqual([]);
    expect(forcedJson.warnings.length).toBeGreaterThan(0);
  });

  it("extracts all supported URL forms and rejects unsafe refs via import", () => {
    const input = [
      "#EXTM3U",
      "https://youtube.com/watch?v=yt1",
      "https://music.youtube.com/watch?v=yt2",
      "https://youtu.be/yt3",
      "preet:track:yt4",
      "bareId5",
      "file:///etc/passwd",
      "javascript:alert(1)",
      "data:text/plain,hi",
      "../secret",
      "%2e%2e%2fsecret",
    ].join("\n");
    const preview = parsePlaylistImport(input, undefined, "Mixed");
    expect(preview.format).toBe("m3u8");
    expect(preview.name).toBe("Mixed");
    expect(preview.tracks.map((t) => t.videoId)).toEqual(["yt1", "yt2", "yt3", "yt4", "bareId5"]);
    expect(preview.skippedLines).toBe(5);
    expect(preview.warnings).toEqual(["Skipped 5 invalid line(s)"]);
  });

  it("sanitizes CRLF and control chars in name, artist, and title on m3u8 import", () => {
    const input =
      "#EXTM3U\r\n#PLAYLIST:Evil\u0000Name\r\n#EXTINF:10,Artist\u0000Name - Title\u0007X\r\nvid1\r\n#PLAYLIST:Injected\r\n#EXTINF:5,Fake - FakeTitle\r\n";
    const preview = parsePlaylistImport(input);
    expect(preview.format).toBe("m3u8");
    expect(preview.name).toBe("Evil Name");
    expect(preview.tracks.length).toBe(1);
    expect(preview.tracks[0].videoId).toBe("vid1");
    expect(preview.tracks[0].artist).toBe("Artist Name");
    expect(preview.tracks[0].title).toBe("Title X");
    for (const value of [preview.name, preview.tracks[0].artist, preview.tracks[0].title]) {
      expect(/[\u0000-\u001f\u007f]/.test(value)).toBe(false);
    }

    const jsonPreview = parsePlaylistImport(
      JSON.stringify({
        name: "Name\u0000\r\n#PLAYLIST:X",
        tracks: [{ videoId: "v1", title: "Title\r\nInjected", artist: "Artist\u0000Name" }],
      }),
    );
    expect(jsonPreview.format).toBe("json");
    expect(jsonPreview.name).toBe("Name #PLAYLIST:X");
    expect(jsonPreview.tracks[0]).toEqual({
      videoId: "v1",
      title: "Title Injected",
      artist: "Artist Name",
    });
  });
});

describe("parsePlaylistImport deduplication", () => {
  it("deduplicates within the batch and reports duplicateCount", () => {
    const input = "#EXTM3U\n#EXTINF:1,A - One\nvid1\n#EXTINF:2,B - Two\nvid2\nvid1\nvid2\nvid1\n";
    const preview = parsePlaylistImport(input);
    expect(preview.tracks.map((t) => t.videoId)).toEqual(["vid1", "vid2"]);
    expect(preview.tracks[0]).toEqual({ videoId: "vid1", title: "One", artist: "A", durationSec: 1 });
    expect(preview.duplicateCount).toBe(3);
    expect(preview.warnings).toEqual(["Removed 3 duplicate track(s)"]);
  });

  it("deduplicates against existingVideoIds passed as an array", () => {
    const input = "#EXTM3U\nvid1\nvid2\nvid3\n";
    const preview = parsePlaylistImport(input, ["vid2", "vid3"]);
    expect(preview.tracks.map((t) => t.videoId)).toEqual(["vid1"]);
    expect(preview.duplicateCount).toBe(2);
    expect(preview.warnings).toEqual(["Removed 2 duplicate track(s)"]);
  });

  it("deduplicates against existingVideoIds passed as a Set", () => {
    const input = "#EXTM3U\nvid1\nvid2\nvid3\nvid3\n";
    const preview = parsePlaylistImport(input, new Set(["vid1"]));
    expect(preview.tracks.map((t) => t.videoId)).toEqual(["vid2", "vid3"]);
    expect(preview.duplicateCount).toBe(2);
  });

  it("deduplicates json imports against existing ids", () => {
    const json = JSON.stringify({
      name: "Dup",
      tracks: [
        { videoId: "v1", title: "A", artist: "X" },
        { videoId: "v2", title: "B", artist: "Y" },
        { videoId: "v1", title: "A2", artist: "X" },
      ],
    });
    const preview = parsePlaylistImport(json, new Set(["v2"]));
    expect(preview.format).toBe("json");
    expect(preview.tracks.map((t) => t.videoId)).toEqual(["v1"]);
    expect(preview.duplicateCount).toBe(2);
  });
});

describe("parsePlaylistImport truncation and malformed input", () => {
  it("caps a >2000-track playlist at 2000 with a non-fatal warning", () => {
    const lines = ["#EXTM3U", "#PLAYLIST:Huge"];
    for (let i = 0; i < 2500; i += 1) lines.push("track" + i);
    const preview = parsePlaylistImport(lines.join("\n"));
    expect(preview.tracks.length).toBe(2000);
    expect(preview.tracks[0].videoId).toBe("track0");
    expect(preview.tracks[1999].videoId).toBe("track1999");
    expect(preview.warnings).toContain("Playlist truncated to 2000 tracks");
    expect(preview.name).toBe("Huge");
  });

  it("counts duplicates before applying the 2000 cap", () => {
    const lines = ["#EXTM3U"];
    for (let i = 0; i < 2100; i += 1) lines.push("track" + i);
    lines.push("track0", "track1");
    const preview = parsePlaylistImport(lines.join("\n"));
    expect(preview.tracks.length).toBe(2000);
    expect(preview.duplicateCount).toBe(2);
    expect(preview.warnings).toContain("Playlist truncated to 2000 tracks");
  });

  it("never throws on malformed json, empty, binary, and non-string casts", () => {
    const malformed = parsePlaylistImport("{not valid json");
    expect(malformed.tracks).toEqual([]);
    expect(malformed.format).toBe("json");
    expect(malformed.warnings.length).toBeGreaterThan(0);

    const malformedJsonHint = parsePlaylistImport("{not valid json", undefined, undefined, "json");
    expect(malformedJsonHint.tracks).toEqual([]);
    expect(malformedJsonHint.format).toBe("json");
    expect(malformedJsonHint.warnings[0]).toBe("Invalid JSON playlist");

    const empty = parsePlaylistImport("");
    expect(empty.name).toBe("Imported Playlist");
    expect(empty.tracks).toEqual([]);
    expect(empty.duplicateCount).toBe(0);
    expect(empty.skippedLines).toBe(0);
    expect(empty.warnings.length).toBeGreaterThan(0);

    const binary = parsePlaylistImport("\u0000\u0001\u0002\ufffd\uffffgarbage\u0000\r\n");
    expect(binary.tracks).toEqual([]);
    expect(binary.warnings.length).toBeGreaterThan(0);

    for (const bad of [undefined, null, 42, {}, [], () => {}] as unknown[]) {
      const preview = parsePlaylistImport(bad as string, undefined, "Fallback");
      expect(preview.name).toBe("Fallback");
      expect(preview.tracks).toEqual([]);
      expect(preview.warnings.length).toBeGreaterThan(0);
    }
  });

  it("uses fallback name and reports rejected lines on failed json parse", () => {
    const preview = parsePlaylistImport(
      JSON.stringify({ tracks: [{ videoId: "../x" }, { videoId: "javascript:alert(1)" }] }),
      undefined,
      "Fallback",
    );
    expect(preview.format).toBe("json");
    expect(preview.name).toBe("Fallback");
    expect(preview.tracks).toEqual([]);
    expect(preview.skippedLines).toBe(2);
    expect(preview.duplicateCount).toBe(0);
    expect(preview.warnings).toEqual(["No valid tracks found (2 rejected)", "Skipped 2 invalid line(s)"]);
  });
});

describe("parsePlaylistImport security hardening", () => {
  it("rejects CRLF header injection without smuggling headers or extra tracks", () => {
    const crlf = parsePlaylistImport(
      "#EXTM3U\r\n#PLAYLIST:Good\r\n#PLAYLIST:Injected\r\n#EXTM3U\r\n#EXTINF:5,A - B\r\nvid1\r\n",
      undefined,
      "Fallback",
    );
    expect(crlf.name).toBe("Good");
    expect(crlf.tracks.map((t) => t.videoId)).toEqual(["vid1"]);
    expect(crlf.name).not.toContain("\r");
    expect(crlf.name).not.toContain("\n");
    expect(crlf.warnings).toEqual([]);

    const loneCr = parsePlaylistImport(
      "#EXTM3U\r#PLAYLIST:Carriage\r#EXTINF:1,A - B\rvid2\r",
      undefined,
      "Fallback",
    );
    expect(loneCr.name).toBe("Carriage");
    expect(loneCr.tracks.map((t) => t.videoId)).toEqual(["vid2"]);

    const headerInjection = parsePlaylistImport(
      "#EXTM3U\n#PLAYLIST:Name\r\n#EXTINF:0,evil\r\n#EXTM3U\n",
    );
    expect(headerInjection.name).toBe("Name");
    expect(headerInjection.tracks).toEqual([]);
    expect(headerInjection.name).not.toMatch(/[\u0000-\u001f\u007f]/);

    const jsonInjection = parsePlaylistImport(
      JSON.stringify({
        name: "Json\r\n#PLAYLIST:Injected\u0000",
        tracks: [{ videoId: "vid3", title: "T\r\n#EXTINF:0,evil", artist: "A\n#PLAYLIST:X" }],
      }),
    );
    expect(jsonInjection.name).toBe("Json #PLAYLIST:Injected");
    expect(jsonInjection.tracks).toEqual([
      { videoId: "vid3", title: "T #EXTINF:0,evil", artist: "A #PLAYLIST:X" },
    ]);
    for (const value of [
      jsonInjection.name,
      jsonInjection.tracks[0].title,
      jsonInjection.tracks[0].artist,
    ]) {
      expect(/[\u0000-\u001f\u007f]/.test(value)).toBe(false);
    }
  });

  it("rejects control characters in track references and strips them from metadata", () => {
    const m3u = parsePlaylistImport(
      "#EXTM3U\n#PLAYLIST:\u0000Name\u0007\u007f\nvid1\u0000\nvid2\u0007\nvid3\u007f\nvalidId\n",
    );
    expect(m3u.name).toBe("Name");
    expect(m3u.tracks.map((t) => t.videoId)).toEqual(["validId"]);
    expect(m3u.skippedLines).toBe(3);
    expect(m3u.warnings).toContain("Skipped 3 invalid line(s)");
    expect(/[\u0000-\u001f\u007f]/.test(m3u.name)).toBe(false);

    const json = parsePlaylistImport(
      JSON.stringify({
        name: "\u0001Json\u001fName\u007f",
        tracks: [
          { videoId: "bad\u0000", title: "T", artist: "A" },
          { videoId: "bad\n", title: "T", artist: "A" },
          { videoId: "bad\t", title: "T", artist: "A" },
          { videoId: "bad\u007f", title: "T", artist: "A" },
          { videoId: "good", title: "T\u0002i\u0003tle", artist: "A\u0004rtist" },
        ],
      }),
    );
    expect(json.name).toBe("Json Name");
    expect(json.tracks).toEqual([{ videoId: "good", title: "T i tle", artist: "A rtist" }]);
    expect(json.skippedLines).toBe(4);
    expect(json.warnings).toContain("Skipped 4 invalid line(s)");
  });

  it("rejects oversized playlists above the 2000-track import cap", () => {
    const exactTracks = Array.from({ length: 2000 }, (_, i) => ({
      videoId: "v" + i,
      title: "T",
      artist: "A",
    }));
    const exact = parsePlaylistImport(JSON.stringify({ name: "Exact", tracks: exactTracks }));
    expect(exact.tracks.length).toBe(2000);
    expect(exact.warnings).toEqual([]);

    const overJsonTracks = Array.from({ length: 2001 }, (_, i) => ({
      videoId: "j" + i,
      title: "T",
      artist: "A",
    }));
    const overJson = parsePlaylistImport(JSON.stringify({ name: "Over", tracks: overJsonTracks }));
    expect(overJson.format).toBe("json");
    expect(overJson.tracks.length).toBe(2000);
    expect(overJson.tracks[0].videoId).toBe("j0");
    expect(overJson.tracks[1999].videoId).toBe("j1999");
    expect(overJson.warnings).toContain("Playlist truncated to 2000 tracks");

    const m3uLines = ["#EXTM3U"];
    for (let i = 0; i < 2001; i += 1) m3uLines.push("m" + i);
    const overM3u = parsePlaylistImport(m3uLines.join("\n"));
    expect(overM3u.format).toBe("m3u8");
    expect(overM3u.tracks.length).toBe(2000);
    expect(overM3u.tracks[0].videoId).toBe("m0");
    expect(overM3u.tracks[1999].videoId).toBe("m1999");
    expect(overM3u.warnings).toContain("Playlist truncated to 2000 tracks");

    const hugeLines = ["#EXTM3U"];
    for (let i = 0; i < 5001; i += 1) hugeLines.push("h" + i);
    const huge = parsePlaylistImport(hugeLines.join("\n"));
    expect(huge.tracks.length).toBe(2000);
    expect(huge.warnings).toContain("Playlist truncated to 2000 tracks");
    expect(huge.warnings).toContain("Skipped 1 invalid line(s)");
  });
});

describe("cross-app import round-trips", () => {
  it("re-imports its own M3U8 export and re-exports byte-identically", () => {
    const original = exportPlaylistM3U8(
      playlist({ name: "प्रिय सूची 🎵", tracks: [DEV, FULL] }),
    );
    const preview = parsePlaylistImport(original.content);
    expect(preview.name).toBe("प्रिय सूची 🎵");
    expect(preview.format).toBe("m3u8");
    expect(preview.warnings).toEqual([]);
    expect(preview.skippedLines).toBe(0);

    const again = exportPlaylistM3U8(
      playlist({ name: preview.name, tracks: [...preview.tracks] }),
    );
    expect(again.content).toBe(original.content);
    expect(again.filename).toBe(original.filename);
    expect(again.trackCount).toBe(original.trackCount);
  });

  it("preserves name and tracks across JSON -> M3U8 -> JSON conversions", () => {
    const jsonOut = exportPlaylistJson(playlist({ name: "Cross App", tracks: [DEV, FULL] }));
    const fromJson = parsePlaylistImport(jsonOut.content);
    expect(fromJson.format).toBe("json");
    expect(fromJson.name).toBe("Cross App");

    const m3uOut = exportPlaylistM3U8(
      playlist({ name: fromJson.name, tracks: [...fromJson.tracks] }),
    );
    const fromM3u = parsePlaylistImport(m3uOut.content);
    expect(fromM3u.format).toBe("m3u8");
    expect(fromM3u.name).toBe("Cross App");
    expect(fromM3u.tracks).toEqual([
      { videoId: DEV.videoId, title: DEV.title, artist: DEV.artist, durationSec: DEV.durationSec },
      { videoId: FULL.videoId, title: FULL.title, artist: FULL.artist, durationSec: FULL.durationSec },
    ]);

    const jsonAgain = exportPlaylistJson(
      playlist({ name: fromM3u.name, tracks: [...fromM3u.tracks] }),
    );
    const finalPreview = parsePlaylistImport(jsonAgain.content);
    expect(finalPreview.format).toBe("json");
    expect(finalPreview.name).toBe("Cross App");
    expect(finalPreview.tracks).toEqual(fromM3u.tracks);
  });

  it("imports foreign M3U8 exports (BOM, CRLF, tvg attributes, #EXTVLCOPT, youtu.be)", () => {
    const external = [
      "\ufeff#EXTM3U",
      '#EXTINF:-1 tvg-id="x" group-title="Music",External Artist - External Title',
      "https://www.youtube.com/watch?v=extA1234567",
      "#EXTVLCOPT:http-user-agent=Foo",
      "https://youtu.be/extB_7654321",
      "#EXTINF:215,Plain Title With No Artist",
      "preet:track:extC",
      "",
    ].join("\r\n");

    const preview = parsePlaylistImport(external, undefined, "Fallback");
    expect(preview.format).toBe("m3u8");
    expect(preview.name).toBe("Fallback");
    expect(preview.skippedLines).toBe(0);
    expect(preview.duplicateCount).toBe(0);
    expect(preview.warnings).toEqual([]);
    expect(preview.tracks).toEqual([
      { videoId: "extA1234567", title: "External Title", artist: "External Artist" },
      { videoId: "extB_7654321", title: "Unknown Title", artist: "Unknown Artist" },
      {
        videoId: "extC",
        title: "Plain Title With No Artist",
        artist: "Unknown Artist",
        durationSec: 215,
      },
    ]);

    const reExported = exportPlaylistM3U8(
      playlist({ name: preview.name, tracks: [...preview.tracks] }),
    );
    const reImported = parsePlaylistImport(reExported.content);
    expect(reImported.tracks).toEqual(preview.tracks);
    expect(reImported.name).toBe("Fallback");
    expect(reImported.warnings).toEqual([]);
  });

  it("round-trips JSON with foreign keys and an array root through import and export", () => {
    const foreignArray = JSON.stringify([
      { videoId: "fa1", title: "First & \"Best\"", artist: "आरव", album: "Album" },
      { videoId: "fa2", title: "Second", artist: "Aarav", durationSec: 10 },
    ]);
    const fromArray = parsePlaylistImport(foreignArray, undefined, "Foreign");
    expect(fromArray.format).toBe("json");
    expect(fromArray.name).toBe("Foreign");
    expect(fromArray.tracks.map((t) => t.videoId)).toEqual(["fa1", "fa2"]);

    const reExported = exportPlaylistJson(
      playlist({ name: fromArray.name, tracks: [...fromArray.tracks] }),
    );
    const envelope = JSON.parse(reExported.content);
    expect(envelope.name).toBe("Foreign");
    expect(envelope.tracks.map((t: { videoId: string }) => t.videoId)).toEqual(["fa1", "fa2"]);

    const finalPreview = parsePlaylistImport(reExported.content);
    expect(finalPreview.format).toBe("json");
    expect(finalPreview.tracks).toEqual(fromArray.tracks);
  });
});

describe("Unicode playlist names", () => {
  const UNICODE_NAME = "ਪੰਜਾਬੀ 🎵 मेरा प्लेलिस्ट — 音楽リスト";

  it("round-trips a punctuation-free Unicode name through M3U8 and JSON", () => {
    const p = playlist({ name: UNICODE_NAME, tracks: [DEV, FULL] });

    const m3u = exportPlaylistM3U8(p);
    expect(m3u.filename).toBe(UNICODE_NAME + ".m3u8");
    expect(m3u.content).toContain("#PLAYLIST:" + UNICODE_NAME);
    const fromM3u = parsePlaylistImport(m3u.content);
    expect(fromM3u.name).toBe(UNICODE_NAME);
    expect(fromM3u.tracks.map((t) => t.videoId)).toEqual([DEV.videoId, FULL.videoId]);

    const json = exportPlaylistJson(p);
    expect(json.filename).toBe(UNICODE_NAME + ".json");
    expect(JSON.parse(json.content).name).toBe(UNICODE_NAME);
    const fromJson = parsePlaylistImport(json.content);
    expect(fromJson.name).toBe(UNICODE_NAME);
    expect(fromJson.tracks).toEqual([DEV, FULL]);
  });

  it("keeps Unicode in filenames while stripping dangerous ASCII characters", () => {
    expect(sanitizePlaylistFilename(UNICODE_NAME, "m3u8")).toBe(UNICODE_NAME + ".m3u8");
    expect(sanitizePlaylistFilename(UNICODE_NAME, "json")).toBe(UNICODE_NAME + ".json");

    const cleaned = sanitizePlaylistFilename("मेरा/प्लेलिस्ट: vol.1?", "m3u8");
    expect(cleaned).toBe("मेरा प्लेलिस्ट vol.1.m3u8");
    expect(cleaned).not.toMatch(/[\/\\:?*<>|"]/);
  });

  it("preserves quotes, backslashes, and emoji in JSON names", () => {
    const name = 'Playlist "Quoted" \\ 🎧 मेरा';
    const out = exportPlaylistJson(playlist({ name, tracks: [DEV] }));
    const preview = parsePlaylistImport(out.content);
    expect(preview.name).toBe(name);
    expect(preview.tracks).toEqual([
      { videoId: DEV.videoId, title: DEV.title, artist: DEV.artist, durationSec: DEV.durationSec },
    ]);
  });

  it("truncates a >200-char Unicode name cleanly on both formats", () => {
    const longName = "प्रिय सूची 🎵 ".repeat(20);
    expect(longName.length).toBeGreaterThan(200);

    const m3u = exportPlaylistM3U8(playlist({ name: longName, tracks: [DEV] }));
    const fromM3u = parsePlaylistImport(m3u.content);
    expect(fromM3u.name.length).toBeLessThanOrEqual(200);
    expect(fromM3u.name.length).toBeGreaterThan(0);
    expect(fromM3u.name).not.toMatch(/[\u0000-\u001f\u007f]/);
    expect(fromM3u.tracks.length).toBe(1);

    const json = exportPlaylistJson(playlist({ name: longName, tracks: [DEV] }));
    const fromJson = parsePlaylistImport(json.content);
    expect(fromJson.name).toBe(fromM3u.name);
    expect(fromJson.tracks.length).toBe(1);
  });
});

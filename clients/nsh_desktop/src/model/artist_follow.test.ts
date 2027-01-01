import { describe, expect, it } from "bun:test";
import {
  ARTIST_FOLLOWS_SCHEMA,
  ARTIST_FOLLOWS_VERSION,
  MAX_ARTIST_FOLLOWS_PAYLOAD_BYTES,
  MAX_FOLLOWED_ARTISTS,
  artistFollowKey,
  buildFollowedArtistsFeed,
  dedupeArtistReleases,
  dedupeFollowedArtists,
  exportFollowedArtistsJson,
  followArtist,
  isArtistFollowed,
  normalizeArtistRelease,
  normalizeFollowedArtist,
  parseFollowedArtistsJson,
  restoreFollowedArtistsJson,
  toFollowedArtistFromChannel,
  unfollowArtist,
  type ArtistRelease,
  type ArtistReleaseInput,
  type FollowedArtist,
} from "./artist_follow";

const NOW_MS = Date.UTC(2026, 11, 31, 12, 0, 0);

function mkArtist(overrides: Partial<FollowedArtist> = {}): FollowedArtist {
  return {
    artistId: "UC-alpha",
    name: "Alpha",
    followedAtMs: NOW_MS,
    ...overrides,
  };
}

function mkRelease(overrides: Partial<ArtistReleaseInput> = {}): ArtistReleaseInput {
  return {
    releaseId: "MPREb-1",
    artistId: "UC-alpha",
    artistName: "Alpha",
    title: "Release One",
    kind: "album",
    publishedAtMs: NOW_MS,
    ...overrides,
  };
}

describe("artist_follow: follow / unfollow", () => {
  it("follows a new artist, normalizes fields, and never mutates the input", () => {
    const initial: readonly FollowedArtist[] = [];
    const next = followArtist(
      initial,
      {
        artistId: "  UC-alpha  ",
        name: "  Alpha\t\tBand  ",
        subtitle: "  Artist  ",
        thumbnailUrl: "https://i.ytimg.com/vi/abc/hq.jpg",
        followedAtMs: NOW_MS - 500,
      },
      NOW_MS,
    );

    expect(initial).toHaveLength(0);
    expect(next).toHaveLength(1);
    expect(next[0]).toEqual({
      artistId: "UC-alpha",
      name: "Alpha Band",
      subtitle: "Artist",
      thumbnailUrl: "https://i.ytimg.com/vi/abc/hq.jpg",
      followedAtMs: NOW_MS - 500,
    });
  });

  it("defaults followedAtMs to nowMs and name to the artistId when omitted", () => {
    const next = followArtist([], { artistId: "UC-solo" }, NOW_MS);
    expect(next).toHaveLength(1);
    expect(next[0].name).toBe("UC-solo");
    expect(next[0].followedAtMs).toBe(NOW_MS);
  });

  it("ignores malformed follow inputs and returns the canonical existing list", () => {
    const seeded = followArtist([], { artistId: "UC-alpha", name: "Alpha" }, NOW_MS);
    const unchangedIds = ["", "   ", "bad id with spaces", "UC-bad/<script>"];

    for (const artistId of unchangedIds) {
      const result = followArtist(seeded, { artistId, name: "Nope" }, NOW_MS + 1);
      expect(result).toEqual(seeded);
    }
    expect(followArtist(seeded, null as unknown as Parameters<typeof followArtist>[1], NOW_MS + 1)).toEqual(seeded);
    expect(followArtist(seeded, {} as Parameters<typeof followArtist>[1], NOW_MS + 1)).toEqual(seeded);
    expect(followArtist(null as unknown as readonly FollowedArtist[], { artistId: "UC-b" }, NOW_MS)).toHaveLength(1);
  });

  it("re-following refreshes metadata but preserves the original followedAtMs", () => {
    const t1 = NOW_MS - 10_000;
    const t2 = NOW_MS;
    const first = followArtist(
      [],
      { artistId: "UC-alpha", name: "Old Name", subtitle: "Old Sub", followedAtMs: t1 },
      t1,
    );
    const second = followArtist(
      first,
      {
        artistId: "uc-alpha",
        name: "New Name",
        thumbnailUrl: "https://i.ytimg.com/new.jpg",
        followedAtMs: t2,
      },
      t2,
    );

    expect(second).toHaveLength(1);
    expect(second[0]).toEqual({
      artistId: "UC-alpha",
      name: "New Name",
      subtitle: "Old Sub",
      thumbnailUrl: "https://i.ytimg.com/new.jpg",
      followedAtMs: t1,
    });

    const third = followArtist(second, { artistId: "UC-alpha", name: "   " }, t2 + 1000);
    expect(third).toHaveLength(1);
    expect(third[0].name).toBe("New Name");
    expect(third[0].subtitle).toBe("Old Sub");
    expect(third[0].followedAtMs).toBe(t1);
  });

  it("dedupes identities case-insensitively on artistId", () => {
    const first = followArtist([], { artistId: "UC-Alpha", name: "Alpha" }, 100);
    const second = followArtist(first, { artistId: "uc-alpha", name: "Alpha" }, 200);
    const third = followArtist(second, { artistId: "UC-ALPHA" }, 300);

    expect(third).toHaveLength(1);
    expect(third[0].artistId).toBe("UC-Alpha");
    expect(third[0].followedAtMs).toBe(100);
  });

  it("keeps newest-followed-first order and evicts the oldest artist at the cap", () => {
    let list: readonly FollowedArtist[] = [];
    list = followArtist(list, { artistId: "UC-a", name: "A" }, 100, 2);
    list = followArtist(list, { artistId: "UC-b", name: "B" }, 200, 2);
    expect(list.map((a) => a.artistId)).toEqual(["UC-b", "UC-a"]);

    list = followArtist(list, { artistId: "UC-c", name: "C" }, 300, 2);
    expect(list.map((a) => a.artistId)).toEqual(["UC-c", "UC-b"]);
    expect(followArtist(list, { artistId: "UC-d", name: "D" }, 400, 0)).toEqual([]);
  });

  it("unfollows by id (case-insensitive), name (normalized), or object target", () => {
    let list: readonly FollowedArtist[] = [];
    list = followArtist(list, { artistId: "UC-alpha", name: "Alpha" }, 100);
    list = followArtist(list, { artistId: "UC-beta", name: "Beta Band" }, 200);
    list = followArtist(list, { artistId: "UC-gamma", name: "Gamma" }, 300);
    const snapshot = JSON.parse(JSON.stringify(list));

    const withoutAlpha = unfollowArtist(list, "uc-alpha");
    expect(withoutAlpha.map((a) => a.artistId)).toEqual(["UC-gamma", "UC-beta"]);

    const withoutBeta = unfollowArtist(list, "  beta   band ");
    expect(withoutBeta.map((a) => a.artistId)).toEqual(["UC-gamma", "UC-alpha"]);

    const withoutGamma = unfollowArtist(list, { artistId: "uc-GAMMA" });
    expect(withoutGamma.map((a) => a.artistId)).toEqual(["UC-beta", "UC-alpha"]);

    const withoutByName = unfollowArtist(list, { name: " gamma " });
    expect(withoutByName.map((a) => a.artistId)).toEqual(["UC-beta", "UC-alpha"]);

    expect(unfollowArtist(list, "Nobody")).toEqual(list);
    expect(unfollowArtist(list, "")).toEqual(list);
    expect(unfollowArtist(list, null)).toEqual(list);
    expect(unfollowArtist(null as unknown as readonly FollowedArtist[], "UC-alpha")).toEqual([]);

    expect(list).toEqual(snapshot);
  });

  it("isArtistFollowed matches by id or name and stays safe on malformed input", () => {
    const list = followArtist([], { artistId: "UC-Alpha", name: "Alpha Band" }, NOW_MS);

    expect(isArtistFollowed(list, "uc-alpha")).toBe(true);
    expect(isArtistFollowed(list, "  alpha   band ")).toBe(true);
    expect(isArtistFollowed(list, { artistId: "UC-ALPHA" })).toBe(true);
    expect(isArtistFollowed(list, { name: "alpha band" })).toBe(true);
    expect(isArtistFollowed(list, "UC-other")).toBe(false);
    expect(isArtistFollowed(list, { artistId: "UC-other", name: "Alpha Band" })).toBe(false);
    expect(isArtistFollowed(list, "")).toBe(false);
    expect(isArtistFollowed(list, null)).toBe(false);
    expect(isArtistFollowed(list, "   ")).toBe(false);
    expect(isArtistFollowed(null as unknown as readonly FollowedArtist[], "alpha")).toBe(false);
    expect(isArtistFollowed(list, { artistId: "bad id" })).toBe(false);
  });

  it("artistFollowKey prefers artistId, falls back to name, and returns empty for malformed input", () => {
    expect(artistFollowKey({ artistId: "  UC-One ", name: "Name" })).toBe("id:uc-one");
    expect(artistFollowKey({ name: "  Alpha   Band " })).toBe("name:alpha band");
    expect(artistFollowKey("  Solo  ")).toBe("name:solo");
    expect(artistFollowKey({ artistId: "bad id", name: "Fallback Name" })).toBe("name:fallback name");
    expect(artistFollowKey(null)).toBe("");
    expect(artistFollowKey(undefined)).toBe("");
    expect(artistFollowKey({})).toBe("");
    expect(artistFollowKey("   ")).toBe("");
  });
});

describe("artist_follow: dedupe", () => {
  it("skips malformed rows, merges duplicates with newest metadata, and sorts newest-followed-first", () => {
    const raw = [
      { artistId: "UC-a", name: "A old", subtitle: "Legacy subtitle", followedAtMs: 100 },
      { artistId: "uc-a", name: "A new", thumbnailUrl: "https://i.ytimg.com/a.jpg", followedAtMs: 300 },
      { artistId: "UC-b", name: "B", followedAtMs: 300 },
      { artistId: "UC-c", name: "C", followedAtMs: 200 },
      null,
      undefined,
      42,
      "nope",
      {},
      { artistId: "" },
      { artistId: "bad id" },
      { name: "Missing Id" },
    ] as unknown as FollowedArtist[];

    const snapshot = structuredClone(raw);
    const deduped = dedupeFollowedArtists(raw);

    expect(deduped).toHaveLength(3);
    expect(deduped.map((a) => a.artistId)).toEqual(["uc-a", "UC-b", "UC-c"]);
    expect(deduped[0]).toEqual({
      artistId: "uc-a",
      name: "A new",
      subtitle: "Legacy subtitle",
      thumbnailUrl: "https://i.ytimg.com/a.jpg",
      followedAtMs: 300,
    });
    expect(deduped[1].followedAtMs).toBe(300);
    expect(deduped[2].followedAtMs).toBe(200);
    expect(raw).toEqual(snapshot);
  });

  it("normalizes names, strips control characters, and rejects unsafe thumbnail URLs", () => {
    const artist = normalizeFollowedArtist({
      artistId: "UC-alpha",
      name: "  Alpha\u0000\u001f  Band\n",
      subtitle: "  ",
      thumbnailUrl: "https://i.ytimg.com/a.jpg?token=secret",
      followedAtMs: 12.6,
    });
    expect(artist).toEqual({
      artistId: "UC-alpha",
      name: "Alpha Band",
      followedAtMs: 13,
    });

    expect(normalizeFollowedArtist({ artistId: "UC-a", thumbnailUrl: "javascript:alert(1)" })).not.toBeNull();
    expect(normalizeFollowedArtist({ artistId: "UC-a", thumbnailUrl: "javascript:alert(1)" })?.thumbnailUrl).toBeUndefined();
    expect(normalizeFollowedArtist({ artistId: "UC-a", thumbnailUrl: "https://user:pw@i.ytimg.com/a.jpg" })?.thumbnailUrl).toBeUndefined();
    expect(normalizeFollowedArtist({ artistId: "UC-a", thumbnailUrl: "https://i.ytimg.com/a.jpg#frag" })?.thumbnailUrl).toBeUndefined();
    expect(normalizeFollowedArtist({ artistId: "UC-a", thumbnailUrl: "http://i.ytimg.com/a.jpg" })?.thumbnailUrl).toBe("http://i.ytimg.com/a.jpg");
    expect(normalizeFollowedArtist({ artistId: "UC-a", thumbnailUrl: "ftp://i.ytimg.com/a.jpg" })?.thumbnailUrl).toBeUndefined();
    expect(normalizeFollowedArtist({ artistId: "bad id" })).toBeNull();
    expect(normalizeFollowedArtist(null)).toBeNull();
  });

  it("returns [] for empty/non-array/cap 0 and caps sorted output", () => {
    expect(dedupeFollowedArtists([])).toEqual([]);
    expect(dedupeFollowedArtists(null as unknown as readonly FollowedArtist[])).toEqual([]);
    expect(dedupeFollowedArtists([mkArtist()], 0)).toEqual([]);

    const list = [
      mkArtist({ artistId: "UC-a", name: "A", followedAtMs: 100 }),
      mkArtist({ artistId: "UC-b", name: "B", followedAtMs: 300 }),
      mkArtist({ artistId: "UC-c", name: "C", followedAtMs: 200 }),
    ];
    const capped = dedupeFollowedArtists(list, 2);
    expect(capped.map((a) => a.artistId)).toEqual(["UC-b", "UC-c"]);
    expect(dedupeFollowedArtists(list, Number.NaN).map((a) => a.artistId)).toEqual(["UC-b", "UC-c", "UC-a"]);
  });
});

describe("artist_follow: releases and new-release sort", () => {
  it("normalizes releases, kind aliases, browseId alias, and image URLs", () => {
    const album = normalizeArtistRelease({
      browseId: "MPREb-1",
      artistId: " UC-alpha ",
      artistName: " Alpha ",
      title: "  Debut   Album ",
      releaseType: "Album",
      releaseDateMs: 1_700_000_000_000.4,
      thumbnailUrl: "https://lh3.googleusercontent.com/abc",
    });
    expect(album).toEqual({
      releaseId: "MPREb-1",
      artistId: "UC-alpha",
      artistName: "Alpha",
      title: "Debut Album",
      kind: "album",
      publishedAtMs: 1_700_000_000_000,
      thumbnailUrl: "https://lh3.googleusercontent.com/abc",
    });

    expect(normalizeArtistRelease(mkRelease({ kind: "Single" }))?.kind).toBe("single");
    expect(normalizeArtistRelease(mkRelease({ kind: "EP" }))?.kind).toBe("ep");
    expect(normalizeArtistRelease(mkRelease({ kind: "extended play" }))?.kind).toBe("ep");
    expect(normalizeArtistRelease(mkRelease({ kind: "track" }))?.kind).toBe("song");
    expect(normalizeArtistRelease(mkRelease({ kind: "Music Video" }))?.kind).toBe("video");
    expect(normalizeArtistRelease(mkRelease({ kind: "mixtape" }))?.kind).toBe("other");
    expect(normalizeArtistRelease(mkRelease({ kind: undefined }))?.kind).toBe("other");

    const minimal = normalizeArtistRelease(mkRelease({ artistId: undefined, artistName: "", kind: undefined }));
    expect(minimal?.artistName).toBe("Unknown Artist");
    expect(minimal?.artistId).toBeUndefined();
    expect(minimal?.publishedAtMs).toBe(NOW_MS);

    expect(normalizeArtistRelease({ ...mkRelease(), releaseId: "" })).toBeNull();
    expect(normalizeArtistRelease({ ...mkRelease(), releaseId: "bad id" })).toBeNull();
    expect(normalizeArtistRelease({ ...mkRelease(), title: "   " })).toBeNull();
    expect(normalizeArtistRelease(null)).toBeNull();
    expect(normalizeArtistRelease("nope")).toBeNull();
    expect(normalizeArtistRelease({ ...mkRelease(), thumbnailUrl: "https://x/y.jpg?sig=1" })?.thumbnailUrl).toBeUndefined();
    expect(normalizeArtistRelease({ ...mkRelease(), publishedAtMs: Number.NaN })?.publishedAtMs).toBe(0);
  });

  it("dedupes by releaseId keeping the newest entry and sorts newest-first deterministically", () => {
    const releases: ArtistReleaseInput[] = [
      { releaseId: "r1", artistId: "UC-a", artistName: "A", title: "Old Title", publishedAtMs: 100 },
      { releaseId: "r1", artistId: "UC-a", artistName: "A", title: "New Title", publishedAtMs: 500 },
      { releaseId: "r2", artistId: "UC-b", artistName: "B", title: "Alpha", publishedAtMs: 500 },
      { releaseId: "r3", artistId: "UC-z", artistName: "Z", title: "Alpha", publishedAtMs: 500 },
      { releaseId: "r5", artistId: "UC-z", artistName: "Z", title: "Alpha", publishedAtMs: 500 },
      { releaseId: "r4", artistId: "UC-c", artistName: "C", title: "Older", publishedAtMs: 300 },
      { releaseId: "r0", artistId: "UC-c", artistName: "C", title: "Undated" },
    ];

    const sorted = dedupeArtistReleases(releases);
    expect(sorted.map((r) => r.releaseId)).toEqual(["r2", "r3", "r5", "r1", "r4", "r0"]);
    const r1 = sorted.find((r) => r.releaseId === "r1");
    expect(r1?.title).toBe("New Title");
    expect(r1?.publishedAtMs).toBe(500);
    expect(sorted[sorted.length - 1].publishedAtMs).toBe(0);
  });

  it("caps releases, filters malformed rows, and stays safe on empty or invalid input", () => {
    const releases = [
      mkRelease({ releaseId: "r1", publishedAtMs: 300 }),
      mkRelease({ releaseId: "r2", publishedAtMs: 200 }),
      mkRelease({ releaseId: "r3", publishedAtMs: 100 }),
      null,
      { releaseId: "", title: "No id" },
      { releaseId: "r4", title: "" },
    ] as unknown as readonly ArtistRelease[];
    const snapshot = JSON.parse(JSON.stringify(releases));

    expect(dedupeArtistReleases(releases, 2).map((r) => r.releaseId)).toEqual(["r1", "r2"]);
    expect(dedupeArtistReleases(releases, 0)).toEqual([]);
    expect(dedupeArtistReleases([])).toEqual([]);
    expect(dedupeArtistReleases(null as unknown as readonly ArtistRelease[])).toEqual([]);
    expect(releases).toEqual(snapshot);
  });

  it("builds the feed from followed artists by id, with name fallback only when artistId is absent", () => {
    const followed = [
      followArtist([], { artistId: "UC-alpha", name: "Alpha" }, 100),
    ].flat();
    const list = [
      ...followed,
      followArtist([], { artistId: "UC-beta", name: "Beta Band" }, 200)[0],
    ];

    const releases: ArtistReleaseInput[] = [
      mkRelease({ releaseId: "r-id-match", artistId: "uc-alpha", publishedAtMs: 400 }),
      mkRelease({ releaseId: "r-id-unfollowed-name-match", artistId: "UC-other", artistName: "Alpha", publishedAtMs: 500 }),
      mkRelease({ releaseId: "r-name-fallback", artistId: undefined, artistName: "  alpha ", publishedAtMs: 300 }),
      mkRelease({ releaseId: "r-name-unfollowed", artistId: undefined, artistName: "Zed", publishedAtMs: 600 }),
      mkRelease({ releaseId: "r-beta", artistId: "UC-beta", artistName: "Whatever", publishedAtMs: 200 }),
      mkRelease({ releaseId: "r-beta-no-id", artistId: undefined, artistName: "beta   band", publishedAtMs: 100 }),
    ];

    const feed = buildFollowedArtistsFeed(list, releases);
    expect(feed.map((r) => r.releaseId)).toEqual(["r-id-match", "r-name-fallback", "r-beta", "r-beta-no-id"]);
    expect(feed[0].artistId).toBe("uc-alpha");
  });

  it("applies sinceMs and limit, dedupes feed releases, and ignores malformed input", () => {
    const followed = [mkArtist({ artistId: "UC-alpha", name: "Alpha" })];
    const releases: ArtistReleaseInput[] = [
      mkRelease({ releaseId: "dup", publishedAtMs: 100, title: "Old" }),
      mkRelease({ releaseId: "dup", publishedAtMs: 900, title: "Fresh" }),
      mkRelease({ releaseId: "mid", publishedAtMs: 500 }),
      mkRelease({ releaseId: "older", publishedAtMs: 200 }),
      mkRelease({ releaseId: "newest", publishedAtMs: 1000 }),
      { releaseId: "bad id", title: "Bad" },
      { releaseId: "missing-title" },
      null as unknown as ArtistReleaseInput,
    ];
    const snapshot = JSON.parse(JSON.stringify(releases));

    expect(buildFollowedArtistsFeed(followed, releases, { sinceMs: 400 }).map((r) => r.releaseId)).toEqual([
      "newest",
      "dup",
      "mid",
    ]);
    expect(buildFollowedArtistsFeed(followed, releases, { limit: 2 }).map((r) => r.releaseId)).toEqual([
      "newest",
      "dup",
    ]);
    expect(buildFollowedArtistsFeed(followed, releases, { limit: 0 })).toEqual([]);
    expect(buildFollowedArtistsFeed(followed, releases, { sinceMs: 5000 })).toEqual([]);
    expect(buildFollowedArtistsFeed([], releases)).toEqual([]);
    expect(buildFollowedArtistsFeed(followed, null as unknown as readonly ArtistReleaseInput[])).toEqual([]);
    expect(buildFollowedArtistsFeed(followed, releases, undefined as unknown as Parameters<typeof buildFollowedArtistsFeed>[2])).toHaveLength(4);
    expect(buildFollowedArtistsFeed(followed, releases).find((r) => r.releaseId === "dup")?.title).toBe("Fresh");
    expect(releases).toEqual(snapshot);
  });

  it("never mutates the followed list or release inputs", () => {
    const followed: FollowedArtist[] = [
      mkArtist({ artistId: "UC-b", name: "B", followedAtMs: 100 }),
      mkArtist({ artistId: "UC-a", name: "A", followedAtMs: 200 }),
    ];
    const releases: ArtistReleaseInput[] = [
      mkRelease({ releaseId: "r1", artistId: "UC-a", publishedAtMs: 50 }),
      mkRelease({ releaseId: "r2", artistId: "UC-b", publishedAtMs: 30 }),
    ];
    const followedSnapshot = JSON.parse(JSON.stringify(followed));
    const releasesSnapshot = JSON.parse(JSON.stringify(releases));

    buildFollowedArtistsFeed(followed, releases);
    dedupeArtistReleases(releases as unknown as readonly ArtistRelease[]);
    dedupeFollowedArtists(followed);

    expect(followed).toEqual(followedSnapshot);
    expect(releases).toEqual(releasesSnapshot);
  });
});

describe("artist_follow: backup / restore JSON", () => {
  it("round-trips canonical followed artists with a schema/version envelope", () => {
    const list = [
      mkArtist({ artistId: "UC-b", name: "Beta", followedAtMs: 200 }),
      mkArtist({ artistId: "UC-a", name: "Alpha", followedAtMs: 300 }),
      mkArtist({ artistId: "uc-b", name: "Beta Updated", followedAtMs: 100 }),
    ];

    const raw = exportFollowedArtistsJson(list, NOW_MS);
    const envelope = JSON.parse(raw) as Record<string, unknown>;
    expect(envelope.schema).toBe(ARTIST_FOLLOWS_SCHEMA);
    expect(envelope.version).toBe(ARTIST_FOLLOWS_VERSION);
    expect(envelope.exportedAtMs).toBe(NOW_MS);
    expect(Array.isArray(envelope.artists)).toBe(true);
    expect((envelope.artists as FollowedArtist[]).map((a) => a.artistId)).toEqual(["UC-a", "UC-b"]);
    expect((envelope.artists as FollowedArtist[])[1].name).toBe("Beta");

    const parsed = parseFollowedArtistsJson(raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.artists).toEqual(dedupeFollowedArtists(list));
    expect(parsed.skippedArtists).toBe(0);
    expect(parsed.duplicateArtists).toBe(0);
    expect(parsed.truncated).toBe(false);

    expect(restoreFollowedArtistsJson(raw)).toEqual(parsed.artists);
  });

  it("accepts a UTF-8 BOM and trims surrounding whitespace", () => {
    const raw = exportFollowedArtistsJson([mkArtist({ artistId: "UC-a", name: "A" })], NOW_MS);
    const parsed = parseFollowedArtistsJson(`\ufeff  ${raw}\n `);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.artists.map((a) => a.artistId)).toEqual(["UC-a"]);
  });

  it("returns typed failures for malformed payloads without throwing", () => {
    const base = JSON.parse(exportFollowedArtistsJson([], NOW_MS)) as Record<string, unknown>;
    const cases: unknown[] = [
      null,
      undefined,
      42,
      {},
      "",
      "   ",
      "{not json",
      "[]",
      JSON.stringify({ ...base, schema: "preet.other.v1" }),
      JSON.stringify({ ...base, version: 99 }),
      JSON.stringify({ schema: ARTIST_FOLLOWS_SCHEMA, version: ARTIST_FOLLOWS_VERSION }),
      JSON.stringify({ ...base, artists: {} }),
      "x".repeat(MAX_ARTIST_FOLLOWS_PAYLOAD_BYTES + 1),
    ];

    for (const payload of cases) {
      const parsed = parseFollowedArtistsJson(payload as string);
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) expect(parsed.error.length).toBeGreaterThan(0);
      expect(restoreFollowedArtistsJson(payload as string)).toEqual([]);
    }
  });

  it("skips malformed artist rows, merges duplicates, and reports counters", () => {
    const raw = JSON.stringify({
      schema: ARTIST_FOLLOWS_SCHEMA,
      version: ARTIST_FOLLOWS_VERSION,
      exportedAtMs: NOW_MS,
      artists: [
        { artistId: "UC-a", name: "A older", subtitle: "Kept subtitle", followedAtMs: 100 },
        { artistId: "uc-a", name: "A newer", thumbnailUrl: "https://i.ytimg.com/a.jpg", followedAtMs: 400 },
        { artistId: "UC-b", name: "B", followedAtMs: "not-a-number" },
        null,
        { artistId: "" },
        { artistId: "bad id" },
        { name: "No Id" },
        "junk",
      ],
    });

    const parsed = parseFollowedArtistsJson(raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.artists.map((a) => a.artistId)).toEqual(["uc-a", "UC-b"]);
    expect(parsed.artists[0]).toEqual({
      artistId: "uc-a",
      name: "A newer",
      subtitle: "Kept subtitle",
      thumbnailUrl: "https://i.ytimg.com/a.jpg",
      followedAtMs: 400,
    });
    expect(parsed.artists[1].followedAtMs).toBe(0);
    expect(parsed.skippedArtists).toBe(5);
    expect(parsed.duplicateArtists).toBe(1);
    expect(parsed.truncated).toBe(false);
  });

  it("caps oversized backups at MAX_FOLLOWED_ARTISTS and flags truncation", () => {
    const artists = [];
    for (let i = 0; i < MAX_FOLLOWED_ARTISTS + 5; i += 1) {
      artists.push({ artistId: `UC-${i}`, name: `Artist ${i}`, followedAtMs: i });
    }
    const raw = JSON.stringify({
      schema: ARTIST_FOLLOWS_SCHEMA,
      version: ARTIST_FOLLOWS_VERSION,
      exportedAtMs: NOW_MS,
      artists,
    });

    const parsed = parseFollowedArtistsJson(raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.artists).toHaveLength(MAX_FOLLOWED_ARTISTS);
    expect(parsed.truncated).toBe(true);
    expect(parsed.artists[0].artistId).toBe(`UC-${MAX_FOLLOWED_ARTISTS + 4}`);
    expect(parsed.skippedArtists).toBe(0);
  });

  it("never writes secrets, extra fields, or signed image URLs into backups", () => {
    const followedWithSecrets = [
      {
        artistId: "UC-a",
        name: "A",
        followedAtMs: 100,
        thumbnailUrl: "https://i.ytimg.com/a.jpg?token=secret-token",
        sapisid: "secret-cookie",
        accessToken: "ya29.secret",
      },
      {
        artistId: "UC-b",
        name: "B",
        followedAtMs: 200,
        thumbnailUrl: "https://i.ytimg.com/b.jpg",
        extra: "drop-me",
      },
    ] as unknown as readonly FollowedArtist[];

    const raw = exportFollowedArtistsJson(followedWithSecrets, NOW_MS);
    expect(raw).not.toContain("secret-token");
    expect(raw).not.toContain("secret-cookie");
    expect(raw).not.toContain("ya29.secret");
    expect(raw).not.toContain("drop-me");
    expect(raw).not.toContain("sapisid");

    const parsed = parseFollowedArtistsJson(raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const a = parsed.artists.find((artist) => artist.artistId === "UC-a");
    const b = parsed.artists.find((artist) => artist.artistId === "UC-b");
    expect(a?.thumbnailUrl).toBeUndefined();
    expect(b?.thumbnailUrl).toBe("https://i.ytimg.com/b.jpg");
    expect(Object.keys(a ?? {}).sort()).toEqual(["artistId", "followedAtMs", "name"]);
  });

  it("handles hostile prototype-ish JSON without prototype pollution or throwing", () => {
    const raw = `{"schema":"${ARTIST_FOLLOWS_SCHEMA}","version":${ARTIST_FOLLOWS_VERSION},"exportedAtMs":1,"artists":[{"__proto__":{"polluted":true},"artistId":"UC-a","name":"A","followedAtMs":5}],"extra":{"__proto__":{"polluted":true}}}`;
    const parsed = parseFollowedArtistsJson(raw);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.artists).toHaveLength(1);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe("artist_follow: follow/unfollow backup & dedupe integration", () => {
  it("round-trips a full follow/unfollow lifecycle through export and import", () => {
    let list: readonly FollowedArtist[] = [];
    list = followArtist(list, { artistId: "UC-alpha", name: "Alpha", subtitle: "Band" }, 100);
    list = followArtist(list, { artistId: "UC-beta", name: "Beta", thumbnailUrl: "https://i.ytimg.com/b.jpg" }, 200);
    list = followArtist(list, { artistId: "UC-gamma", name: "Gamma" }, 300);
    list = unfollowArtist(list, "UC-beta");
    expect(list.map((a) => a.artistId)).toEqual(["UC-gamma", "UC-alpha"]);

    const raw = exportFollowedArtistsJson(list, NOW_MS);
    const parsed = parseFollowedArtistsJson(raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.artists).toEqual(list);
    expect(parsed.skippedArtists).toBe(0);
    expect(parsed.duplicateArtists).toBe(0);
    expect(parsed.truncated).toBe(false);

    const restored = restoreFollowedArtistsJson(raw);
    expect(restored).toEqual(list);
    expect(isArtistFollowed(restored, "uc-gamma")).toBe(true);
    expect(isArtistFollowed(restored, "  alpha ")).toBe(true);
    expect(isArtistFollowed(restored, "UC-beta")).toBe(false);

    const afterRestoreUnfollow = unfollowArtist(restored, { artistId: "uc-alpha" });
    expect(afterRestoreUnfollow.map((a) => a.artistId)).toEqual(["UC-gamma"]);
  });

  it("exports duplicates collapsed with newest metadata, deterministic order, and capped count", () => {
    const duplicates = [
      mkArtist({ artistId: "UC-a", name: "Old Alpha", subtitle: "Legacy", followedAtMs: 100 }),
      mkArtist({ artistId: "uc-a", name: "New Alpha", thumbnailUrl: "https://i.ytimg.com/a.jpg", followedAtMs: 500 }),
      mkArtist({ artistId: "UC-A", name: "Newest Alpha", followedAtMs: 300 }),
      mkArtist({ artistId: "UC-b", name: "Beta", followedAtMs: 300 }),
      mkArtist({ artistId: "UC-c", name: "Gamma", followedAtMs: 200 }),
    ];

    const raw = exportFollowedArtistsJson(duplicates, NOW_MS);
    const envelope = JSON.parse(raw) as { artists: FollowedArtist[] };
    expect(envelope.artists.map((a) => a.artistId)).toEqual(["uc-a", "UC-b", "UC-c"]);
    expect(envelope.artists[0]).toEqual({
      artistId: "uc-a",
      name: "New Alpha",
      subtitle: "Legacy",
      thumbnailUrl: "https://i.ytimg.com/a.jpg",
      followedAtMs: 500,
    });

    const parsed = parseFollowedArtistsJson(raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.artists).toEqual(dedupeFollowedArtists(duplicates));
    expect(parsed.duplicateArtists).toBe(0);

    const cappedRaw = exportFollowedArtistsJson(duplicates, NOW_MS, 2);
    const cappedEnvelope = JSON.parse(cappedRaw) as { artists: FollowedArtist[] };
    expect(cappedEnvelope.artists.map((a) => a.artistId)).toEqual(["uc-a", "UC-b"]);
    const cappedParsed = parseFollowedArtistsJson(cappedRaw);
    expect(cappedParsed.ok).toBe(true);
    if (cappedParsed.ok) expect(cappedParsed.truncated).toBe(false);

    expect(JSON.parse(exportFollowedArtistsJson(duplicates, NOW_MS, 0)).artists).toEqual([]);
  });

  it("imports merged duplicates with counters and keeps follow/unfollow state consistent", () => {
    const raw = JSON.stringify({
      schema: ARTIST_FOLLOWS_SCHEMA,
      version: ARTIST_FOLLOWS_VERSION,
      exportedAtMs: NOW_MS,
      artists: [
        { artistId: "UC-alpha", name: "Alpha Old", followedAtMs: 100 },
        { artistId: "uc-alpha", name: "Alpha New", thumbnailUrl: "https://i.ytimg.com/a.jpg", followedAtMs: 400 },
        { artistId: " UC-beta ", name: "  Beta  ", followedAtMs: 200 },
        { artistId: "UC-alpha", name: "Alpha Newest", followedAtMs: 350 },
        { artistId: "bad id", name: "Bad" },
      ],
    });

    const parsed = parseFollowedArtistsJson(raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.duplicateArtists).toBe(2);
    expect(parsed.skippedArtists).toBe(1);
    expect(parsed.artists.map((a) => a.artistId)).toEqual(["uc-alpha", "UC-beta"]);
    expect(parsed.artists[0].name).toBe("Alpha New");
    expect(parsed.artists[0].followedAtMs).toBe(400);
    expect(parsed.artists[0].thumbnailUrl).toBe("https://i.ytimg.com/a.jpg");

    const restored = restoreFollowedArtistsJson(raw);
    const refollowed = followArtist(restored, { artistId: "uc-alpha", name: "Alpha Reloaded" }, NOW_MS);
    expect(refollowed).toHaveLength(2);
    expect(refollowed[0].artistId).toBe("uc-alpha");
    expect(refollowed[0].name).toBe("Alpha Reloaded");
    expect(refollowed[0].thumbnailUrl).toBe("https://i.ytimg.com/a.jpg");
    expect(refollowed[0].followedAtMs).toBe(400);

    const unfollowed = unfollowArtist(refollowed, " Beta ");
    expect(unfollowed.map((a) => a.artistId)).toEqual(["uc-alpha"]);
  });

  it("re-exports imported data idempotently without growth or ordering drift", () => {
    let list: readonly FollowedArtist[] = [];
    list = followArtist(list, { artistId: "UC-z", name: "Zed" }, 100);
    list = followArtist(list, { artistId: "UC-a", name: "Aye", subtitle: "Sub" }, 200);
    list = followArtist(list, { artistId: "UC-m", name: "Em", thumbnailUrl: "https://i.ytimg.com/m.jpg" }, 300);

    const firstExport = exportFollowedArtistsJson(list, NOW_MS);
    const restored = restoreFollowedArtistsJson(firstExport);
    const secondExport = exportFollowedArtistsJson(restored, NOW_MS);
    expect(secondExport).toBe(firstExport);

    const reparsed = parseFollowedArtistsJson(secondExport);
    expect(reparsed.ok).toBe(true);
    if (!reparsed.ok) return;
    expect(reparsed.artists).toEqual(restored);
    expect(reparsed.duplicateArtists).toBe(0);
    expect(reparsed.skippedArtists).toBe(0);
  });

  it("rejects invalid backups without leaking previously restored follows or mutating them", () => {
    const existing = followArtist([], { artistId: "UC-keep", name: "Keep" }, 100);
    const snapshot = structuredClone(existing);

    const invalid = parseFollowedArtistsJson('{"schema":"wrong","version":1,"artists":[]}');
    expect(invalid.ok).toBe(false);
    expect(restoreFollowedArtistsJson("not json")).toEqual([]);
    expect(existing).toEqual(snapshot);

    const raw = JSON.stringify({
      schema: ARTIST_FOLLOWS_SCHEMA,
      version: ARTIST_FOLLOWS_VERSION,
      exportedAtMs: Number.NaN,
      artists: [{ artistId: "UC-new", name: "New", followedAtMs: -5 }],
    });
    const parsed = parseFollowedArtistsJson(raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.artists).toEqual([{ artistId: "UC-new", name: "New", followedAtMs: 0 }]);
    expect(restoreFollowedArtistsJson(exportFollowedArtistsJson(parsed.artists, Number.NaN))).toEqual(parsed.artists);
  });
});

describe("artist_follow adversarial alias regressions", () => {
  it("falls back to alias fields when primary fields are blank or invalid", () => {
    const release = normalizeArtistRelease({
      releaseId: "",
      browseId: "MPREb-1",
      title: "Title",
      artistName: "Artist",
      kind: "",
      releaseType: "album",
      publishedAtMs: Number.NaN,
      releaseDateMs: 12345,
    });
    expect(release).toEqual({
      releaseId: "MPREb-1",
      artistName: "Artist",
      title: "Title",
      kind: "album",
      publishedAtMs: 12345,
    });

    const invalidPrimary = normalizeArtistRelease({
      releaseId: "bad id",
      browseId: "MPREb-2",
      title: "Title",
      artistName: "Artist",
      kind: "mixtape",
      releaseType: "single",
      publishedAtMs: -1,
      releaseDateMs: 999,
    });
    expect(invalidPrimary?.releaseId).toBe("MPREb-2");
    expect(invalidPrimary?.kind).toBe("single");
    expect(invalidPrimary?.publishedAtMs).toBe(999);
    expect(normalizeArtistRelease({ ...mkRelease(), releaseId: "" })).toBeNull();
  });
});


describe("artist_follow: toFollowedArtistFromChannel", () => {
  it("maps channel header fields to a followed artist", () => {
    const artist = toFollowedArtistFromChannel(
      {
        channelId: "UC-alpha",
        title: "  Alpha   Channel ",
        handle: "@alpha",
        avatarUrl: "https://yt3.googleusercontent.com/avatar.jpg",
      },
      NOW_MS,
    );
    expect(artist).toEqual({
      artistId: "UC-alpha",
      name: "Alpha Channel",
      subtitle: "@alpha",
      thumbnailUrl: "https://yt3.googleusercontent.com/avatar.jpg",
      followedAtMs: NOW_MS,
    });
  });

  it("supports channelTitle/thumbnailUrl aliases and rejects missing ids", () => {
    const artist = toFollowedArtistFromChannel(
      {
        channelId: "UC-beta",
        channelTitle: "Beta",
        thumbnailUrl: "https://i.ytimg.com/vi/abc/hq.jpg",
        followedAtMs: NOW_MS - 500,
      },
      NOW_MS,
    );
    expect(artist).toEqual({
      artistId: "UC-beta",
      name: "Beta",
      thumbnailUrl: "https://i.ytimg.com/vi/abc/hq.jpg",
      followedAtMs: NOW_MS - 500,
    });
    expect(toFollowedArtistFromChannel({ title: "No Id" }, NOW_MS)).toBeNull();
    expect(toFollowedArtistFromChannel(null, NOW_MS)).toBeNull();
  });
});

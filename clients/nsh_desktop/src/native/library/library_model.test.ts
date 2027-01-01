import { describe, expect, it } from "bun:test";
import type { Track } from "../../model/player_model";
import type { PlaylistRecord } from "../../model/v1_contracts";
import type { LibraryAlbum } from "../v1_props";
import {
  EXTENDED_LIBRARY_TABS,
  EXTENDED_TAB_LABELS,
  LIBRARY_SOURCE_FILTERS,
  buildLikedAutoPlaylist,
  clearCompletedDownloads,
  deriveAlbums,
  deriveArtists,
  downloadItemsToOfflineQueue,
  enqueueDownload,
  filterAlbums,
  filterArtists,
  filterDownloads,
  filterHistory,
  filterPlaylists,
  filterPlaylistsBySource,
  filterTracks,
  filterTracksBySource,
  formatBytes,
  formatHonestDownloadStatus,
  formatPlaylistMeta,
  groupHistoryByDate,
  inferPlaylistSource,
  inferTrackSource,
  isTrackLiked,
  normalizeHistoryEntries,
  removeDownload,
  reorderPlaylistTracks,
  retryDownload,
  setDownloadStatus,
  sortAlbums,
  sortArtists,
  sortDownloads,
  sortOptionsForTab,
  sortPlaylists,
  sortTracks,
  toggleSelectionId,
  updateDownloadProgress,
  validatePlaylistName,
  type DownloadItem,
  type HistoryEntry,
  type LibraryArtist,
  type LibraryItemSource,
  type LibrarySourceFilter,
} from "./library_model";
import { exportPlaylistJson, exportPlaylistM3U8, parsePlaylistImport } from "./playlist_io";

function track(overrides: Partial<Track> & { videoId: string }): Track {
  return {
    title: "Untitled",
    artist: "Unknown Artist",
    ...overrides,
  };
}

const A = track({
  videoId: "a",
  title: "Alpha",
  artist: "Aarav",
  artistId: "art-aarav",
  album: "First Light",
  albumId: "alb-1",
  durationSec: 200,
  artworkUrl: "https://example.invalid/a.png",
});
const B = track({
  videoId: "b",
  title: "Beta",
  artist: "Bhavna",
  album: "Second Wind",
  durationSec: 120,
});
const C = track({
  videoId: "c",
  title: "Gamma",
  artist: "Aarav",
  artistId: "art-aarav",
  album: "First Light",
  albumId: "alb-1",
  durationSec: 180,
});
const DEVANAGARI = track({
  videoId: "dev",
  title: "मेरा दिल",
  artist: "अमित त्रिवेदी",
  album: "आशिकी",
  durationSec: 240,
});

function playlist(overrides: Partial<PlaylistRecord> & { id: string; name: string }): PlaylistRecord {
  return {
    tracks: [],
    updatedAtMs: 0,
    ...overrides,
  };
}

function download(overrides: Partial<DownloadItem> & { videoId: string }): DownloadItem {
  return {
    track: track({ videoId: overrides.videoId, title: overrides.videoId }),
    status: "queued",
    progressPct: 0,
    addedAtMs: 1_000,
    updatedAtMs: 1_000,
    ...overrides,
  };
}

describe("tab constants", () => {
  it("lists extended tabs in order with labels", () => {
    expect(EXTENDED_LIBRARY_TABS).toEqual([
      "playlists",
      "songs",
      "albums",
      "artists",
      "history",
      "downloads",
    ]);
    expect(EXTENDED_TAB_LABELS).toEqual({
      playlists: "Playlists",
      songs: "Songs",
      albums: "Albums",
      artists: "Artists",
      history: "History",
      downloads: "Downloads",
    });
  });

  it("returns sort options per tab", () => {
    expect(sortOptionsForTab("playlists")).toEqual(["recent", "name", "track_count"]);
    expect(sortOptionsForTab("songs")).toEqual([
      "recent",
      "title",
      "artist",
      "album",
      "duration",
    ]);
    expect(sortOptionsForTab("albums")).toEqual(["recent", "title", "artist", "track_count"]);
    expect(sortOptionsForTab("artists")).toEqual(["name", "track_count"]);
    expect(sortOptionsForTab("history")).toEqual(["recent", "title", "artist"]);
    expect(sortOptionsForTab("downloads")).toEqual(["recent", "title", "artist", "duration"]);
    expect(sortOptionsForTab("unknown" as never)).toEqual(sortOptionsForTab("songs"));
  });
});

describe("deriveAlbums", () => {
  it("groups tracks by albumId and preserves insertion order", () => {
    const albums = deriveAlbums([A, B, C]);
    expect(albums.map((album) => album.key)).toEqual(["album:alb-1", "album:second wind::bhavna"]);
    expect(albums[0]).toEqual({
      key: "album:alb-1",
      title: "First Light",
      artist: "Aarav",
      artworkUrl: "https://example.invalid/a.png",
      tracks: [A, C],
    });
    expect(albums[1]).toEqual({
      key: "album:second wind::bhavna",
      title: "Second Wind",
      artist: "Bhavna",
      tracks: [B],
    });
  });

  it("skips tracks without album metadata and handles empty input", () => {
    const noAlbum = track({ videoId: "na", title: "No Album", artist: "Someone" });
    expect(deriveAlbums([noAlbum])).toEqual([]);
    expect(deriveAlbums([])).toEqual([]);
  });

  it("backfills artwork and handles missing album title with albumId", () => {
    const first = track({ videoId: "x", album: "Moon", artist: "Kiran" });
    const second = track({
      videoId: "y",
      album: "Moon",
      artist: "Kiran",
      artworkUrl: "https://example.invalid/moon.png",
    });
    const untitled = track({ videoId: "z", albumId: "alb-9", album: "   ", artist: "" });
    const albums = deriveAlbums([first, second, untitled]);
    expect(albums[0].artworkUrl).toBe("https://example.invalid/moon.png");
    expect(albums[0].tracks).toEqual([first, second]);
    expect(albums[1].title).toBe("Untitled album");
    expect(albums[1].artist).toBe("Unknown artist");
  });

  it("groups Devanagari album titles", () => {
    const albums = deriveAlbums([DEVANAGARI]);
    expect(albums).toHaveLength(1);
    expect(albums[0].title).toBe("आशिकी");
    expect(albums[0].artist).toBe("अमित त्रिवेदी");
  });
});

describe("deriveArtists", () => {
  it("groups by artistId or name and counts unique albums", () => {
    const artists = deriveArtists([A, B, C]);
    expect(artists).toHaveLength(2);
    expect(artists[0]).toEqual({
      key: "artist:art-aarav",
      name: "Aarav",
      artistId: "art-aarav",
      artworkUrl: "https://example.invalid/a.png",
      trackCount: 2,
      albumCount: 1,
      tracks: [A, C],
    });
    expect(artists[1]).toEqual({
      key: "artist:bhavna",
      name: "Bhavna",
      trackCount: 1,
      albumCount: 1,
      tracks: [B],
    });
  });

  it("skips blank artists and empty input", () => {
    const blank = track({ videoId: "blank", artist: "  " });
    expect(deriveArtists([blank])).toEqual([]);
    expect(deriveArtists([])).toEqual([]);
  });

  it("counts albums by id or normalized title and backfills artwork", () => {
    const one = track({ videoId: "1", artist: "Meera", album: "Sky" });
    const two = track({ videoId: "2", artist: "Meera", album: " sky ", artworkUrl: "https://example.invalid/art.png" });
    const three = track({ videoId: "3", artist: "Meera", albumId: "alb-2", album: "Rain" });
    const artists = deriveArtists([one, two, three]);
    expect(artists[0].key).toBe("artist:meera");
    expect(artists[0].trackCount).toBe(3);
    expect(artists[0].albumCount).toBe(2);
    expect(artists[0].artworkUrl).toBe("https://example.invalid/art.png");
  });

  it("groups Devanagari artist names", () => {
    const artists = deriveArtists([DEVANAGARI]);
    expect(artists).toHaveLength(1);
    expect(artists[0].name).toBe("अमित त्रिवेदी");
    expect(artists[0].key).toBe("artist:अमित त्रिवेदी");
  });
});

describe("buildLikedAutoPlaylist", () => {
  it("builds the fixed liked auto playlist with a copy of likes", () => {
    const likes = [A, B];
    const before = Date.now();
    const built = buildLikedAutoPlaylist(likes, "Prit Kumar");
    expect(built.id).toBe("liked_music");
    expect(built.name).toBe("Liked Music");
    expect(built.tracks).toEqual([A, B]);
    expect(built.tracks).not.toBe(likes);
    expect(built.updatedAtMs).toBeGreaterThanOrEqual(before);
    expect(built.updatedAtMs).toBeLessThanOrEqual(Date.now());
  });

  it("handles empty likes", () => {
    const built = buildLikedAutoPlaylist([]);
    expect(built.tracks).toEqual([]);
    expect(built.id).toBe("liked_music");
  });
});

describe("filters", () => {
  it("filterTracks matches title, artist, album case-insensitively", () => {
    expect(filterTracks([A, B, C], "ALPHA")).toEqual([A]);
    expect(filterTracks([A, B, C], "aarav")).toEqual([A, C]);
    expect(filterTracks([A, B, C], "second wind")).toEqual([B]);
    expect(filterTracks([A, B, C], "first aarav")).toEqual([A, C]);
    expect(filterTracks([A, B, C], "zzz")).toEqual([]);
  });

  it("filterTracks treats empty query as copy and matches Devanagari", () => {
    const list = [A, B];
    const all = filterTracks(list, "   ");
    expect(all).toEqual([A, B]);
    expect(all).not.toBe(list);
    expect(filterTracks([DEVANAGARI], "मेरा")).toEqual([DEVANAGARI]);
    expect(filterTracks([], "x")).toEqual([]);
  });

  it("filterPlaylists matches playlist name", () => {
    const playlists = [playlist({ id: "p1", name: "Road Trip" }), playlist({ id: "p2", name: "Focus" })];
    expect(filterPlaylists(playlists, "road")).toEqual([playlists[0]]);
    expect(filterPlaylists(playlists, "")).toEqual(playlists);
    expect(filterPlaylists(playlists, "nap")).toEqual([]);
  });

  it("filterAlbums matches title and artist", () => {
    const albums: LibraryAlbum[] = [
      { key: "k1", title: "First Light", artist: "Aarav", tracks: [A] },
      { key: "k2", title: "Second Wind", artist: "Bhavna", tracks: [B] },
    ];
    expect(filterAlbums(albums, "light")).toEqual([albums[0]]);
    expect(filterAlbums(albums, "bhavna")).toEqual([albums[1]]);
    expect(filterAlbums(albums, "first aarav")).toEqual([albums[0]]);
  });

  it("filterArtists matches name", () => {
    const artists: LibraryArtist[] = [
      { key: "k1", name: "Aarav", trackCount: 2, albumCount: 1, tracks: [A, C] },
      { key: "k2", name: "Bhavna", trackCount: 1, albumCount: 1, tracks: [B] },
    ];
    expect(filterArtists(artists, "AAR")).toEqual([artists[0]]);
    expect(filterArtists(artists, "zzz")).toEqual([]);
  });

  it("filterHistory matches track fields and tolerates missing tracks", () => {
    const entries: HistoryEntry[] = [
      { track: A, playedAtMs: 1, playCount: 1 },
      { track: DEVANAGARI, playedAtMs: 2, playCount: 1 },
      { track: null as unknown as Track, playedAtMs: 3, playCount: 1 },
    ];
    expect(filterHistory(entries, "first")).toEqual([entries[0]]);
    expect(filterHistory(entries, "आशिकी")).toEqual([entries[1]]);
    expect(filterHistory(entries, "beta")).toEqual([]);
  });

  it("filterDownloads matches track fields or videoId", () => {
    const items: DownloadItem[] = [
      download({ videoId: "vid-abc", track: track({ videoId: "vid-abc", title: "Song One", artist: "Aarav" }) }),
      download({ videoId: "vid-xyz", track: track({ videoId: "vid-xyz", title: "Song Two", artist: "Bhavna" }) }),
    ];
    expect(filterDownloads(items, "one")).toEqual([items[0]]);
    expect(filterDownloads(items, "vid-xyz")).toEqual([items[1]]);
    expect(filterDownloads(items, "nope")).toEqual([]);
    expect(filterDownloads([], "x")).toEqual([]);
  });
});

describe("source filters", () => {
  function withSource<T extends object>(item: T, source: unknown): T {
    return { ...item, source } as T;
  }

  it("exposes the All / YouTube Music / Local filter list", () => {
    expect(LIBRARY_SOURCE_FILTERS).toEqual([
      { id: "all", label: "All" },
      { id: "youtube", label: "YouTube Music" },
      { id: "local", label: "Local" },
    ]);
  });

  it("infers track source from optional source, defaulting to youtube", () => {
    const expectSource = (trackValue: Track | null | undefined, expected: LibraryItemSource) => {
      expect(inferTrackSource(trackValue)).toBe(expected);
    };
    expectSource(A, "youtube");
    expectSource(withSource(A, "local"), "local");
    expectSource(withSource(A, "  LOCAL  "), "local");
    expectSource(withSource(A, "youtube"), "youtube");
    expectSource(withSource(A, "ytm"), "youtube");
    expectSource(withSource(A, "unknown"), "youtube");
    expectSource(withSource(A, 42), "youtube");
    expectSource(null, "youtube");
    expectSource(undefined, "youtube");
  });

  it("infers playlist source from optional source, id prefixes and defaults to local", () => {
    const expectSource = (
      playlistValue: PlaylistRecord | null | undefined,
      expected: LibraryItemSource,
    ) => {
      expect(inferPlaylistSource(playlistValue)).toBe(expected);
    };
    const liked = playlist({ id: "liked_music", name: "Liked Music" });
    const vl = playlist({ id: "VLPL123", name: "YouTube Mix" });
    const local = playlist({ id: "local-1", name: "Local Mix" });
    expectSource(liked, "youtube");
    expectSource(vl, "youtube");
    expectSource(local, "local");
    expectSource(withSource(local, "ytm"), "youtube");
    expectSource(withSource(local, "youtube"), "youtube");
    expectSource(withSource(vl, "local"), "local");
    expectSource(withSource(liked, "local"), "local");
    expectSource(withSource(local, "unknown"), "local");
    expectSource(null, "local");
    expectSource(undefined, "local");
  });

  it("filters tracks by source without mutating input", () => {
    const localTrack = withSource(track({ videoId: "local-1", title: "Offline" }), "local");
    const ytmTrack = withSource(track({ videoId: "ytm-1", title: "Stream" }), "ytm");
    const tracks = [A, localTrack, ytmTrack];
    const all: Track[] = filterTracksBySource(tracks, "all");
    expect(all).toEqual([A, localTrack, ytmTrack]);
    expect(all).not.toBe(tracks);
    expect(filterTracksBySource(tracks, "local")).toEqual([localTrack]);
    expect(filterTracksBySource(tracks, "youtube")).toEqual([A, ytmTrack]);
    expect(tracks).toHaveLength(3);
    expect(filterTracksBySource([], "local")).toEqual([]);
  });

  it("filters playlists by source without mutating input", () => {
    const liked = playlist({ id: "liked_music", name: "Liked Music" });
    const vl = playlist({ id: "VLPL123", name: "YouTube Mix" });
    const local = playlist({ id: "local-1", name: "Local Mix" });
    const playlists = [liked, vl, local];
    const all: PlaylistRecord[] = filterPlaylistsBySource(playlists, "all");
    expect(all).toEqual([liked, vl, local]);
    expect(all).not.toBe(playlists);
    expect(filterPlaylistsBySource(playlists, "youtube")).toEqual([liked, vl]);
    expect(filterPlaylistsBySource(playlists, "local")).toEqual([local]);
    expect(playlists).toHaveLength(3);
    expect(filterPlaylistsBySource([], "youtube")).toEqual([]);
  });

  it("honestly formats download status including daemon-unavailable queued items", () => {
    expect(formatHonestDownloadStatus(download({ videoId: "d1", status: "completed" }))).toEqual({
      label: "Downloaded",
      tone: "accent",
    });
    expect(formatHonestDownloadStatus(download({ videoId: "d2", status: "downloading" }))).toEqual({
      label: "Downloading",
      tone: "accent",
    });
    expect(formatHonestDownloadStatus(download({ videoId: "d3", status: "paused" }))).toEqual({
      label: "Paused",
      tone: "neutral",
    });
    expect(
      formatHonestDownloadStatus(
        download({ videoId: "d4", status: "failed", error: "  Network lost  " }),
      ),
    ).toEqual({ label: "Failed", detail: "Network lost", tone: "danger" });
    expect(formatHonestDownloadStatus(download({ videoId: "d5", status: "failed" }))).toEqual({
      label: "Failed",
      detail: "Download failed",
      tone: "danger",
    });
    expect(
      formatHonestDownloadStatus(download({ videoId: "d6", status: "failed", error: "   " })),
    ).toEqual({ label: "Failed", detail: "Download failed", tone: "danger" });
    expect(
      formatHonestDownloadStatus(
        download({ videoId: "d7", status: "queued", error: "preetd is not running" }),
      ),
    ).toEqual({
      label: "Unavailable offline",
      detail: "Background downloader not running",
      tone: "neutral",
    });
    expect(
      formatHonestDownloadStatus(
        download({ videoId: "d8", status: "queued", error: "DAEMON unavailable" }),
      ),
    ).toEqual({
      label: "Unavailable offline",
      detail: "Background downloader not running",
      tone: "neutral",
    });
    expect(formatHonestDownloadStatus(download({ videoId: "d9", status: "queued" }))).toEqual({
      label: "Queued",
      detail: "Waiting for offline download worker",
      tone: "neutral",
    });
  });
});

describe("sortTracks", () => {
  it("sorts by title ascending by default", () => {
    const result = sortTracks([C, A, B], "title");
    expect(result.map((t) => t.videoId)).toEqual(["a", "b", "c"]);
  });

  it("keeps input order for recent with default desc and reverses for asc", () => {
    expect(sortTracks([C, A, B], "recent").map((t) => t.videoId)).toEqual(["c", "a", "b"]);
    expect(sortTracks([C, A, B], "recent", "asc").map((t) => t.videoId)).toEqual(["b", "a", "c"]);
  });

  it("sorts by artist, album and duration", () => {
    expect(sortTracks([A, B, C], "artist").map((t) => t.videoId)).toEqual(["a", "c", "b"]);
    expect(sortTracks([B, A, C], "album").map((t) => t.videoId)).toEqual([ "a", "c", "b" ]);
    expect(sortTracks([B, C, A], "duration", "desc").map((t) => t.videoId)).toEqual(["a", "c", "b"]);
  });

  it("treats missing duration as zero and is stable and non-mutating", () => {
    const noDuration = track({ videoId: "d", title: "Delta" });
    const input = [A, noDuration, B];
    const result = sortTracks(input, "duration");
    expect(result.map((t) => t.videoId)).toEqual(["d", "b", "a"]);
    expect(input).toEqual([A, noDuration, B]);
    expect(result).not.toBe(input);
  });
});

describe("sortPlaylists", () => {
  const playlists = [
    playlist({ id: "p1", name: "Zeta", tracks: [A, B], updatedAtMs: 300 }),
    playlist({ id: "p2", name: "Alpha", tracks: [A], updatedAtMs: 100 }),
    playlist({ id: "p3", name: "Beta", tracks: [A, B, C], updatedAtMs: 200 }),
  ];

  it("sorts recent by updatedAtMs descending by default", () => {
    expect(sortPlaylists(playlists, "recent").map((p) => p.id)).toEqual(["p1", "p3", "p2"]);
    expect(sortPlaylists(playlists, "recent", "asc").map((p) => p.id)).toEqual(["p2", "p3", "p1"]);
  });

  it("sorts by name and track count", () => {
    expect(sortPlaylists(playlists, "name").map((p) => p.id)).toEqual(["p2", "p3", "p1"]);
    expect(sortPlaylists(playlists, "track_count").map((p) => p.id)).toEqual(["p2", "p1", "p3"]);
    expect(sortPlaylists(playlists, "track_count", "desc").map((p) => p.id)).toEqual(["p3", "p1", "p2"]);
  });
});

describe("sortAlbums and sortArtists", () => {
  const albums: LibraryAlbum[] = [
    { key: "k1", title: "Zebra", artist: "Bhavna", tracks: [A, B] },
    { key: "k2", title: "Apple", artist: "Aarav", tracks: [C] },
    { key: "k3", title: "Moon", artist: "Chetan", tracks: [A, B, C] },
  ];
  const artists: LibraryArtist[] = [
    { key: "a1", name: "Zara", trackCount: 2, albumCount: 1, tracks: [A, B] },
    { key: "a2", name: "Amit", trackCount: 1, albumCount: 1, tracks: [C] },
    { key: "a3", name: "Meera", trackCount: 3, albumCount: 2, tracks: [A, B, C] },
  ];

  it("sorts albums by title, artist, track_count and duration", () => {
    expect(sortAlbums(albums, "title").map((a) => a.key)).toEqual(["k2", "k3", "k1"]);
    expect(sortAlbums(albums, "artist").map((a) => a.key)).toEqual(["k2", "k1", "k3"]);
    expect(sortAlbums(albums, "track_count", "desc").map((a) => a.key)).toEqual(["k3", "k1", "k2"]);
    expect(sortAlbums(albums, "duration", "desc").map((a) => a.key)).toEqual(["k3", "k1", "k2"]);
  });

  it("preserves input order for recent albums", () => {
    expect(sortAlbums(albums, "recent").map((a) => a.key)).toEqual(["k1", "k2", "k3"]);
  });

  it("sorts artists by name and track count", () => {
    expect(sortArtists(artists, "name").map((a) => a.key)).toEqual(["a2", "a3", "a1"]);
    expect(sortArtists(artists, "track_count", "desc").map((a) => a.key)).toEqual(["a3", "a1", "a2"]);
    expect(sortArtists(artists, "duration").map((a) => a.key)).toEqual(["a2", "a1", "a3"]);
  });
});

describe("sortDownloads", () => {
  const items: DownloadItem[] = [
    download({ videoId: "d1", addedAtMs: 100, track: track({ videoId: "d1", title: "Charlie", artist: "C", durationSec: 90 }) }),
    download({ videoId: "d2", addedAtMs: 300, track: track({ videoId: "d2", title: "Alpha", artist: "A", durationSec: 200 }) }),
    download({ videoId: "d3", addedAtMs: 200, track: track({ videoId: "d3", title: "Bravo", artist: "B" }) }),
  ];

  it("sorts recent by addedAtMs descending by default", () => {
    expect(sortDownloads(items, "recent").map((d) => d.videoId)).toEqual(["d2", "d3", "d1"]);
    expect(sortDownloads(items, "recent", "asc").map((d) => d.videoId)).toEqual(["d1", "d3", "d2"]);
  });

  it("sorts by title, artist and duration", () => {
    expect(sortDownloads(items, "title").map((d) => d.videoId)).toEqual(["d2", "d3", "d1"]);
    expect(sortDownloads(items, "artist").map((d) => d.videoId)).toEqual(["d2", "d3", "d1"]);
    expect(sortDownloads(items, "duration", "desc").map((d) => d.videoId)).toEqual(["d2", "d1", "d3"]);
  });
});

describe("normalizeHistoryEntries", () => {
  it("deduplicates repeats into playCount while preserving first-seen order", () => {
    const result = normalizeHistoryEntries([A, B, A, A, C], [], 10_000);
    expect(result.map((e) => e.track.videoId)).toEqual(["a", "b", "c"]);
    expect(result.map((e) => e.playCount)).toEqual([3, 1, 1]);
    expect(result.map((e) => e.playedAtMs)).toEqual([10_000, 9_999, 9_998]);
  });

  it("preserves prior timestamps and is idempotent with existing entries", () => {
    const existing: HistoryEntry[] = [
      { track: A, playedAtMs: 500, playCount: 4 },
      { track: B, playedAtMs: 400, playCount: 1 },
    ];
    const result = normalizeHistoryEntries([A, B, A], existing, 10_000);
    expect(result[0]).toEqual({ track: A, playedAtMs: 500, playCount: 4 });
    expect(result[1]).toEqual({ track: B, playedAtMs: 400, playCount: 1 });
    const again = normalizeHistoryEntries([A, B, A], result, 10_000);
    expect(again).toEqual(result);
  });

  it("skips blank videoIds and handles empty input", () => {
    const bad = track({ videoId: "   " });
    expect(normalizeHistoryEntries([bad, A], [], 100).map((e) => e.track.videoId)).toEqual(["a"]);
    expect(normalizeHistoryEntries([], [], 100)).toEqual([]);
  });
});

describe("groupHistoryByDate", () => {
  const now = new Date(2026, 11, 30, 12, 0, 0).getTime();
  const at = (year: number, month: number, day: number, hour = 10) =>
    new Date(year, month, day, hour, 0, 0).getTime();

  function entry(videoId: string, playedAtMs: number): HistoryEntry {
    return { track: track({ videoId }), playedAtMs, playCount: 1 };
  }

  it("buckets entries into Today, Yesterday, This week and Earlier", () => {
    const entries = [
      entry("today", at(2026, 11, 30, 9)),
      entry("today-late", at(2026, 11, 30, 11)),
      entry("yesterday", at(2026, 11, 29, 23)),
      entry("week", at(2026, 11, 26, 8)),
      entry("earlier", at(2026, 11, 20, 8)),
    ];
    const buckets = groupHistoryByDate(entries, now);
    expect(buckets.map((b) => b.label)).toEqual(["Today", "Yesterday", "This week", "Earlier"]);
    expect(buckets[0].entries.map((e) => e.track.videoId)).toEqual(["today", "today-late"]);
    expect(buckets[1].entries.map((e) => e.track.videoId)).toEqual(["yesterday"]);
    expect(buckets[2].entries.map((e) => e.track.videoId)).toEqual(["week"]);
    expect(buckets[3].entries.map((e) => e.track.videoId)).toEqual(["earlier"]);
  });

  it("omits empty buckets and puts invalid timestamps in Earlier", () => {
    const buckets = groupHistoryByDate(
      [entry("today", at(2026, 11, 30, 9)), entry("bad", Number.NaN)],
      now,
    );
    expect(buckets.map((b) => b.label)).toEqual(["Today", "Earlier"]);
    expect(buckets[1].entries.map((e) => e.track.videoId)).toEqual(["bad"]);
    expect(groupHistoryByDate([], now)).toEqual([]);
  });

  it("treats future timestamps as Today", () => {
    const buckets = groupHistoryByDate([entry("future", now + 60_000)], now);
    expect(buckets).toHaveLength(1);
    expect(buckets[0].label).toBe("Today");
  });
});

describe("formatBytes", () => {
  it("formats units and guards invalid input", () => {
    expect(formatBytes(undefined)).toBe("0 B");
    expect(formatBytes(-5)).toBe("0 B");
    expect(formatBytes(Number.NaN)).toBe("0 B");
    expect(formatBytes(Number.POSITIVE_INFINITY)).toBe("0 B");
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1024)).toBe("1 KB");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(1048576)).toBe("1 MB");
    expect(formatBytes(1024 * 1024 * 1024 * 1.25)).toBe("1.3 GB");
    expect(formatBytes(1024 ** 4 * 2)).toBe("2 TB");
  });
});

describe("formatPlaylistMeta", () => {
  it("formats auto, owned, and unowned playlists", () => {
    const auto = buildLikedAutoPlaylist([A, B]);
    expect(formatPlaylistMeta(auto, "Prit Kumar")).toBe("Auto playlist");
    expect(
      formatPlaylistMeta(playlist({ id: "p1", name: "Mix", tracks: [A, B, C] }), "Prit Kumar"),
    ).toBe("Prit Kumar • 3 tracks");
    expect(formatPlaylistMeta(playlist({ id: "p2", name: "Solo", tracks: [A] }))).toBe("1 track");
    expect(formatPlaylistMeta(playlist({ id: "p3", name: "Empty" }), "  ")).toBe("0 tracks");
  });
});

describe("download state helpers", () => {
  it("enqueueDownload appends a queued item and ignores duplicates or blank ids", () => {
    const added = enqueueDownload([], A, 5_000);
    expect(added).toEqual([
      {
        videoId: "a",
        track: A,
        status: "queued",
        progressPct: 0,
        addedAtMs: 5_000,
        updatedAtMs: 5_000,
      },
    ]);

    const dup = enqueueDownload(added, A, 9_000);
    expect(dup).toEqual(added);
    expect(dup).not.toBe(added);

    const blank = enqueueDownload(added, track({ videoId: "  " }), 9_000);
    expect(blank).toEqual(added);
    expect(blank).not.toBe(added);
    expect(enqueueDownload(added, B, 9_000)).toHaveLength(2);
  });

  it("updateDownloadProgress clamps percentages and marks downloading/completed", () => {
    const base = enqueueDownload([], A, 1_000);
    const mid = updateDownloadProgress(base, "a", 42.5, 425, 1_000, 2_000);
    expect(mid[0]).toEqual({
      videoId: "a",
      track: A,
      status: "downloading",
      progressPct: 42.5,
      bytesDownloaded: 425,
      totalBytes: 1_000,
      addedAtMs: 1_000,
      updatedAtMs: 2_000,
    });
    expect(base[0].status).toBe("queued");

    expect(updateDownloadProgress(base, "a", 150, undefined, undefined, 2_000)[0]).toMatchObject({
      status: "completed",
      progressPct: 100,
    });
    expect(updateDownloadProgress(base, "a", -20, undefined, undefined, 2_000)[0]).toMatchObject({
      status: "downloading",
      progressPct: 0,
    });
    expect(updateDownloadProgress(base, "a", Number.NaN)[0].progressPct).toBe(0);

    const done = updateDownloadProgress(mid, "a", 100, undefined, 2_000, 3_000);
    expect(done[0]).toMatchObject({
      status: "completed",
      progressPct: 100,
      bytesDownloaded: 2_000,
      totalBytes: 2_000,
    });
    expect(done[0].error).toBeUndefined();

    const unknown = updateDownloadProgress(base, "missing", 50, undefined, undefined, 3_000);
    expect(unknown).toEqual(base);
    expect(unknown).not.toBe(base);
  });

  it("setDownloadStatus updates status, errors, and progress", () => {
    const base = updateDownloadProgress(enqueueDownload([], A, 1_000), "a", 30, 300, 1_000, 1_500);

    const failed = setDownloadStatus(base, "a", "failed", "  Network lost  ", 2_000);
    expect(failed[0]).toMatchObject({
      status: "failed",
      progressPct: 30,
      error: "Network lost",
      updatedAtMs: 2_000,
    });

    const failedDefault = setDownloadStatus(base, "a", "failed", "   ", 2_000);
    expect(failedDefault[0].error).toBe("Download failed");

    const paused = setDownloadStatus(failed, "a", "paused", undefined, 2_500);
    expect(paused[0].status).toBe("paused");
    expect(paused[0].progressPct).toBe(30);
    expect(paused[0].error).toBeUndefined();

    const completed = setDownloadStatus(base, "a", "completed", undefined, 3_000);
    expect(completed[0]).toMatchObject({
      status: "completed",
      progressPct: 100,
      bytesDownloaded: 1_000,
      totalBytes: 1_000,
    });
    expect(completed[0].error).toBeUndefined();

    const queued = setDownloadStatus(base, "a", "queued", undefined, 3_500);
    expect(queued[0]).toMatchObject({ status: "queued", progressPct: 0 });

    const unknown = setDownloadStatus(base, "missing", "failed", "x", 4_000);
    expect(unknown).toEqual(base);
  });

  it("retryDownload resets failed and paused items only", () => {
    const base = updateDownloadProgress(enqueueDownload([], A, 1_000), "a", 30, 300, 1_000, 1_500);
    const failed = setDownloadStatus(base, "a", "failed", "boom", 2_000);
    const retried = retryDownload(failed, "a", 3_000);
    expect(retried[0]).toEqual({
      videoId: "a",
      track: A,
      status: "queued",
      progressPct: 0,
      totalBytes: 1_000,
      addedAtMs: 1_000,
      updatedAtMs: 3_000,
    });
    expect(retried[0].error).toBeUndefined();
    expect(retried[0].bytesDownloaded).toBeUndefined();
    expect(failed[0].status).toBe("failed");

    const paused = setDownloadStatus(base, "a", "paused", undefined, 2_000);
    expect(retryDownload(paused, "a", 3_000)[0].status).toBe("queued");

    const downloading = retryDownload(base, "a", 3_000);
    expect(downloading).toEqual(base);
    const completed = setDownloadStatus(base, "a", "completed", undefined, 2_000);
    expect(retryDownload(completed, "a", 3_000)[0]).toEqual(completed[0]);
    expect(retryDownload(base, "missing", 3_000)).toEqual(base);
  });

  it("removeDownload and clearCompletedDownloads filter immutably", () => {
    const items: DownloadItem[] = [
      download({ videoId: "a", status: "completed" }),
      download({ videoId: "b", status: "downloading" }),
      download({ videoId: "c", status: "queued" }),
    ];
    const removed = removeDownload(items, "b");
    expect(removed.map((i) => i.videoId)).toEqual(["a", "c"]);
    expect(items).toHaveLength(3);
    expect(removeDownload(items, "missing").map((i) => i.videoId)).toEqual(["a", "b", "c"]);

    const cleared = clearCompletedDownloads(items);
    expect(cleared.map((i) => i.videoId)).toEqual(["b", "c"]);
    expect(cleared).not.toBe(items);
    expect(clearCompletedDownloads([])).toEqual([]);
  });
});

describe("playlist CRUD helpers", () => {
  it("validates playlist names", () => {
    expect(validatePlaylistName("  Road Trip  ")).toEqual({ ok: true, value: "Road Trip" });
    expect(validatePlaylistName("")).toEqual({ ok: false, error: "Playlist name can't be empty." });
    expect(validatePlaylistName("   ")).toEqual({ ok: false, error: "Playlist name can't be empty." });
    expect(validatePlaylistName("x".repeat(80))).toEqual({ ok: true, value: "x".repeat(80) });
    expect(validatePlaylistName("x".repeat(81))).toEqual({
      ok: false,
      error: "Playlist name must be 80 characters or fewer.",
    });
    expect(validatePlaylistName("मेरा संगीत")).toEqual({ ok: true, value: "मेरा संगीत" });
  });

  it("toggles selection ids without mutating input", () => {
    const selected = ["a", "b"];
    const added = toggleSelectionId(selected, "c");
    expect(added).toEqual(["a", "b", "c"]);
    expect(selected).toEqual(["a", "b"]);

    const removed = toggleSelectionId(selected, "a");
    expect(removed).toEqual(["b"]);
    expect(toggleSelectionId(selected, "missing")).toEqual(["a", "b", "missing"]);
    expect(toggleSelectionId(selected, "")).toEqual(["a", "b"]);
    expect(toggleSelectionId(["a", "a"], "a")).toEqual([]);
  });

  it("handles inline rename validation edge cases", () => {
    expect(validatePlaylistName("  Focus Mix  ")).toEqual({ ok: true, value: "Focus Mix" });
    expect(validatePlaylistName("\t\n ")).toEqual({
      ok: false,
      error: "Playlist name can't be empty.",
    });
    expect(validatePlaylistName(`  ${"x".repeat(80)}  `)).toEqual({
      ok: true,
      value: "x".repeat(80),
    });
    expect(validatePlaylistName(` ${"x".repeat(81)} `)).toEqual({
      ok: false,
      error: "Playlist name must be 80 characters or fewer.",
    });
  });

  it("handles playlist delete confirmation filtering edge cases", () => {
    const playlists = [
      playlist({ id: "p1", name: "Keep" }),
      playlist({ id: "p2", name: "Remove" }),
    ];
    const afterDelete = playlists.filter((entry) => entry.id !== "p2");
    expect(afterDelete.map((entry) => entry.id)).toEqual(["p1"]);
    expect(playlists).toHaveLength(2);
    expect(playlists.filter((entry) => entry.id !== "missing")).toEqual(playlists);
  });

  it("checks liked track ids", () => {
    expect(isTrackLiked(["a", "b"], "a")).toBe(true);
    expect(isTrackLiked(["a", "b"], "c")).toBe(false);
    expect(isTrackLiked([], "a")).toBe(false);
    expect(isTrackLiked(null as unknown as string[], "a")).toBe(false);
  });
});


describe("reorderPlaylistTracks boundary clamping", () => {
  const ids = (tracks: readonly Track[]) => tracks.map((entry) => entry.videoId);

  it("moves tracks forward and backward without mutating the source", () => {
    const list = [A, B, C];
    const forward = reorderPlaylistTracks(list, 0, 2);
    expect(ids(forward)).toEqual(["b", "c", "a"]);
    expect(forward).not.toBe(list);
    expect(ids(list)).toEqual(["a", "b", "c"]);

    const backward = reorderPlaylistTracks(list, 2, 0);
    expect(ids(backward)).toEqual(["c", "a", "b"]);
    expect(ids(list)).toEqual(["a", "b", "c"]);
  });

  it("clamps out-of-range targets to the first and last positions", () => {
    const list = [A, B, C];
    expect(ids(reorderPlaylistTracks(list, 0, -1))).toEqual(["a", "b", "c"]);
    expect(ids(reorderPlaylistTracks(list, 0, -999))).toEqual(["a", "b", "c"]);
    expect(ids(reorderPlaylistTracks(list, 0, 3))).toEqual(["b", "c", "a"]);
    expect(ids(reorderPlaylistTracks(list, 0, 999))).toEqual(["b", "c", "a"]);
    expect(ids(reorderPlaylistTracks(list, 2, 999))).toEqual(["a", "b", "c"]);
    expect(ids(reorderPlaylistTracks(list, 2, -999))).toEqual(["c", "a", "b"]);
    expect(ids(reorderPlaylistTracks(list, -999, 999))).toEqual(["b", "c", "a"]);
    expect(ids(reorderPlaylistTracks(list, 999, -999))).toEqual(["c", "a", "b"]);
    expect(ids(reorderPlaylistTracks(list, 999, 0))).toEqual(["c", "a", "b"]);
    expect(ids(reorderPlaylistTracks(list, -999, 1))).toEqual(["b", "a", "c"]);
    expect(ids(list)).toEqual(["a", "b", "c"]);
  });

  it("returns a fresh copy when clamping collapses the move to a no-op", () => {
    const list = [A, B, C];
    const same = reorderPlaylistTracks(list, 1, 1);
    expect(ids(same)).toEqual(["a", "b", "c"]);
    expect(same).not.toBe(list);

    const clampedSame = reorderPlaylistTracks(list, -5, 0);
    expect(ids(clampedSame)).toEqual(["a", "b", "c"]);
    expect(clampedSame).not.toBe(list);

    const clampedEnd = reorderPlaylistTracks(list, 2, 50);
    expect(ids(clampedEnd)).toEqual(["a", "b", "c"]);
    expect(clampedEnd).not.toBe(list);
  });

  it("rejects non-finite indices but truncates finite fractional ones", () => {
    const list = [A, B, C];
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const result = reorderPlaylistTracks(list, bad, 1);
      expect(ids(result)).toEqual(["a", "b", "c"]);
      expect(result).not.toBe(list);
      const swapped = reorderPlaylistTracks(list, 0, bad);
      expect(ids(swapped)).toEqual(["a", "b", "c"]);
      expect(swapped).not.toBe(list);
    }
    expect(ids(reorderPlaylistTracks(list, 1.9, 2.9))).toEqual(["a", "c", "b"]);
    expect(ids(reorderPlaylistTracks(list, -0.5, 1.2))).toEqual(["b", "a", "c"]);
    expect(ids(list)).toEqual(["a", "b", "c"]);
  });

  it("handles empty, single and malformed inputs safely", () => {
    expect(reorderPlaylistTracks([], 0, 1)).toEqual([]);
    const single = [A];
    const unchanged = reorderPlaylistTracks(single, 0, 5);
    expect(unchanged).toEqual([A]);
    expect(unchanged).not.toBe(single);
    expect(single[0]).toBe(A);

    expect(reorderPlaylistTracks(undefined as unknown as Track[], 0, 1)).toEqual([]);
    expect(reorderPlaylistTracks(null as unknown as Track[], 0, 1)).toEqual([]);
    expect(reorderPlaylistTracks({} as unknown as Track[], 0, 1)).toEqual([]);
  });

  it("keeps duplicate entries intact and works on generic lists", () => {
    const list = ["x", "y", "x", "z"];
    expect(reorderPlaylistTracks(list, 0, 3)).toEqual(["y", "x", "z", "x"]);
    expect(reorderPlaylistTracks(list, 3, 0)).toEqual(["z", "x", "y", "x"]);
    expect(reorderPlaylistTracks(list, 0, 100)).toEqual(["y", "x", "z", "x"]);
    expect(list).toEqual(["x", "y", "x", "z"]);
  });
});

describe("playlist import dedupe (M3U8 / JSON)", () => {
  const m3u = [
    "#EXTM3U",
    "#PLAYLIST:Road Trip",
    "#EXTINF:200,Aarav - Alpha",
    "https://music.youtube.com/watch?v=aaaa1111111",
    "#EXTINF:120,Bhavna - Beta",
    "https://youtu.be/bbbb2222222",
    "#EXTINF:200,Aarav - Alpha (duplicate)",
    "https://music.youtube.com/watch?v=aaaa1111111",
    "#EXTINF:180,Aarav - Gamma",
    "preet:track:cccc3333333",
    "#EXTINF:120,Bhavna - Beta (duplicate)",
    "bbbb2222222",
  ].join("\n");

  it("dedupes M3U8 entries by videoId and keeps the first occurrence", () => {
    const preview = parsePlaylistImport(m3u);
    expect(preview.format).toBe("m3u8");
    expect(preview.name).toBe("Road Trip");
    expect(preview.tracks.map((entry) => entry.videoId)).toEqual([
      "aaaa1111111",
      "bbbb2222222",
      "cccc3333333",
    ]);
    expect(preview.tracks.map((entry) => entry.title)).toEqual(["Alpha", "Beta", "Gamma"]);
    expect(preview.duplicateCount).toBe(2);
    expect(preview.skippedLines).toBe(0);
    expect(preview.warnings).toContain("Removed 2 duplicate track(s)");
  });

  it("dedupes M3U8 entries against existing ids from an array or a Set", () => {
    const fromArray = parsePlaylistImport(m3u, ["aaaa1111111"]);
    expect(fromArray.tracks.map((entry) => entry.videoId)).toEqual(["bbbb2222222", "cccc3333333"]);
    expect(fromArray.duplicateCount).toBe(3);

    const fromSet = parsePlaylistImport(m3u, new Set(["bbbb2222222", "cccc3333333"]));
    expect(fromSet.tracks.map((entry) => entry.videoId)).toEqual(["aaaa1111111"]);
    expect(fromSet.duplicateCount).toBe(4);

    const allExisting = parsePlaylistImport(m3u, [
      "aaaa1111111",
      "bbbb2222222",
      "cccc3333333",
    ]);
    expect(allExisting.tracks).toEqual([]);
    expect(allExisting.duplicateCount).toBe(5);
    expect(allExisting.warnings).toContain("Removed 5 duplicate track(s)");
  });

  it("dedupes JSON entries by videoId and keeps the first occurrence", () => {
    const json = JSON.stringify({
      name: "JSON Mix",
      tracks: [
        { videoId: "dup1", title: "First", artist: "Aarav", durationSec: 100 },
        { videoId: "keep2", title: "Second", artist: "Bhavna" },
        { videoId: "dup1", title: "First Again", artist: "Aarav" },
        { videoId: "keep2", title: "Second Again", artist: "Bhavna" },
        { videoId: "dup1", title: "First Third", artist: "Aarav" },
      ],
    });
    const preview = parsePlaylistImport(json);
    expect(preview.format).toBe("json");
    expect(preview.name).toBe("JSON Mix");
    expect(preview.tracks.map((entry) => entry.videoId)).toEqual(["dup1", "keep2"]);
    expect(preview.tracks[0]).toEqual({
      videoId: "dup1",
      title: "First",
      artist: "Aarav",
      durationSec: 100,
    });
    expect(preview.tracks[1]).toEqual({ videoId: "keep2", title: "Second", artist: "Bhavna" });
    expect(preview.duplicateCount).toBe(3);
    expect(preview.warnings).toContain("Removed 3 duplicate track(s)");
  });

  it("dedupes JSON entries against existing ids", () => {
    const json = JSON.stringify({
      name: "Mixed",
      tracks: [
        { videoId: "n1", title: "New One" },
        { videoId: "e1", title: "Existing One" },
        { videoId: "n1", title: "New One Again" },
        { videoId: "n2", title: "New Two" },
      ],
    });
    const preview = parsePlaylistImport(json, new Set(["e1"]));
    expect(preview.tracks.map((entry) => entry.videoId)).toEqual(["n1", "n2"]);
    expect(preview.duplicateCount).toBe(2);
    expect(preview.name).toBe("Mixed");
  });

  it("round-trips exported M3U8 and JSON without introducing duplicates", () => {
    const source: PlaylistRecord = {
      id: "p1",
      name: "Road Trip",
      tracks: [A, B, C],
      updatedAtMs: 123,
    };
    const m3uPreview = parsePlaylistImport(exportPlaylistM3U8(source).content);
    expect(m3uPreview.format).toBe("m3u8");
    expect(m3uPreview.tracks.map((entry) => entry.videoId)).toEqual(["a", "b", "c"]);
    expect(m3uPreview.tracks.map((entry) => entry.title)).toEqual(["Alpha", "Beta", "Gamma"]);
    expect(m3uPreview.duplicateCount).toBe(0);
    expect(m3uPreview.warnings).toEqual([]);

    const jsonPreview = parsePlaylistImport(exportPlaylistJson(source).content);
    expect(jsonPreview.format).toBe("json");
    expect(jsonPreview.tracks.map((entry) => entry.videoId)).toEqual(["a", "b", "c"]);
    expect(jsonPreview.tracks.map((entry) => entry.artist)).toEqual([
      "Aarav",
      "Bhavna",
      "Aarav",
    ]);
    expect(jsonPreview.duplicateCount).toBe(0);
    expect(jsonPreview.warnings).toEqual([]);

    const reimportedM3u = parsePlaylistImport(exportPlaylistM3U8(source).content, ["a", "b", "c"]);
    expect(reimportedM3u.tracks).toEqual([]);
    expect(reimportedM3u.duplicateCount).toBe(3);
    const reimportedJson = parsePlaylistImport(exportPlaylistJson(source).content, ["a", "b", "c"]);
    expect(reimportedJson.tracks).toEqual([]);
    expect(reimportedJson.duplicateCount).toBe(3);
  });
});

describe("local and YouTube source filter mixing", () => {
  function withSource<T extends object>(item: T, source: unknown): T {
    return { ...item, source } as T;
  }

  it("partitions interleaved local and YouTube tracks and preserves order", () => {
    const localOne = withSource(track({ videoId: "local-1", title: "Offline One" }), "local");
    const ytOne = withSource(track({ videoId: "yt-1", title: "Stream One" }), "youtube");
    const localTwo = withSource(track({ videoId: "local-2", title: "Offline Two" }), "LOCAL");
    const ytDefault = track({ videoId: "yt-2", title: "Stream Two" });
    const ytYtm = withSource(track({ videoId: "yt-3", title: "Stream Three" }), "ytm");
    const mixed = [localOne, ytOne, localTwo, ytDefault, ytYtm];

    const all = filterTracksBySource(mixed, "all");
    expect(all).toEqual(mixed);
    expect(all).not.toBe(mixed);

    const local = filterTracksBySource(mixed, "local");
    const youtube = filterTracksBySource(mixed, "youtube");
    expect(local).toEqual([localOne, localTwo]);
    expect(youtube).toEqual([ytOne, ytDefault, ytYtm]);
    expect(local.map((entry) => entry.videoId)).toEqual(["local-1", "local-2"]);
    expect(youtube.map((entry) => entry.videoId)).toEqual(["yt-1", "yt-2", "yt-3"]);
    expect([...local, ...youtube]).not.toEqual(mixed);
    expect(new Set([...local, ...youtube].map((entry) => entry.videoId))).toEqual(
      new Set(mixed.map((entry) => entry.videoId)),
    );
    expect(mixed).toHaveLength(5);
  });

  it("composes text search with source filtering across mixed tracks", () => {
    const localMatch = withSource(
      track({ videoId: "local-1", title: "Alpha Live", artist: "Aarav" }),
      "local",
    );
    const ytMatch = track({ videoId: "yt-1", title: "Alpha Studio", artist: "Aarav" });
    const localOther = withSource(
      track({ videoId: "local-2", title: "Beta Live", artist: "Bhavna" }),
      "local",
    );
    const tracks = [localMatch, ytMatch, localOther];

    const searched = filterTracks(tracks, "alpha");
    expect(searched.map((entry) => entry.videoId)).toEqual(["local-1", "yt-1"]);
    expect(filterTracksBySource(searched, "local").map((entry) => entry.videoId)).toEqual([
      "local-1",
    ]);
    expect(filterTracksBySource(searched, "youtube").map((entry) => entry.videoId)).toEqual([
      "yt-1",
    ]);
    expect(filterTracks(tracks, "live").map((entry) => entry.videoId)).toEqual([
      "local-1",
      "local-2",
    ]);
    expect(filterTracksBySource(filterTracks(tracks, "beta"), "local")).toHaveLength(1);
    expect(filterTracksBySource(filterTracks(tracks, "beta"), "youtube")).toEqual([]);
  });

  it("mixes local and YouTube playlists under each source filter", () => {
    const localExplicit = withSource(playlist({ id: "mix-1", name: "Local Mix" }), "local");
    const youtubeExplicit = withSource(playlist({ id: "mix-2", name: "YT Mix" }), "youtube");
    const youtubeByPrefix = playlist({ id: "VLPL999", name: "VL Mix" });
    const localDefault = playlist({ id: "local-raw", name: "Raw Mix" });
    const liked = playlist({ id: "liked_music", name: "Liked Music" });
    const mixed = [localExplicit, youtubeExplicit, youtubeByPrefix, localDefault, liked];

    const all = filterPlaylistsBySource(mixed, "all");
    expect(all).toEqual(mixed);
    expect(all).not.toBe(mixed);
    expect(filterPlaylistsBySource(mixed, "local").map((entry) => entry.id)).toEqual([
      "mix-1",
      "local-raw",
    ]);
    expect(filterPlaylistsBySource(mixed, "youtube").map((entry) => entry.id)).toEqual([
      "mix-2",
      "VLPL999",
      "liked_music",
    ]);
    expect(
      filterPlaylistsBySource(filterPlaylists(mixed, "mix"), "youtube").map((entry) => entry.id),
    ).toEqual(["mix-2", "VLPL999"]);
    expect(mixed).toHaveLength(5);
  });

  it("ignores malformed rows during source partitioning", () => {
    const localTrack = withSource(track({ videoId: "local-1", title: "Offline" }), "local");
    const messy = [null, localTrack, undefined, A] as unknown as Track[];
    expect(filterTracksBySource(messy, "local")).toEqual([localTrack]);
    expect(filterTracksBySource(messy, "youtube")).toEqual([A]);

    const messyPlaylists = [null, playlist({ id: "VL1", name: "YT" }), undefined] as unknown as PlaylistRecord[];
    expect(filterPlaylistsBySource(messyPlaylists, "youtube").map((entry) => entry.id)).toEqual([
      "VL1",
    ]);
  });
});

describe("offline-only local source filter", () => {
  function withSource<T extends object>(item: T, source: unknown): T {
    return { ...item, source } as T;
  }

  it("returns only local tracks and drops every YouTube-flavored row", () => {
    const localA = withSource(
      track({ videoId: "local-a", title: "Alpha Offline", artist: "Aarav", album: "First Light", durationSec: 200 }),
      "local",
    );
    const localB = withSource(
      track({ videoId: "local-b", title: "Beta Offline", artist: "Bhavna", album: "Second Wind", durationSec: 120 }),
      "  LOCAL  ",
    );
    const localDevanagari = withSource(
      track({ videoId: "local-dev", title: "मेरा दिल", artist: "अमित त्रिवेदी", album: "आशिकी", durationSec: 240 }),
      "Local",
    );
    const ytDefault = track({ videoId: "yt-default", title: "Alpha Stream" });
    const ytExplicit = withSource(track({ videoId: "yt-explicit", title: "Beta Stream" }), "youtube");
    const ytAlias = withSource(track({ videoId: "yt-alias", title: "Gamma Stream" }), "YTM");
    const ytWeird = withSource(track({ videoId: "yt-weird", title: "Delta Stream" }), "remote");
    const mixed = [
      ytDefault,
      localA,
      ytExplicit,
      localB,
      ytAlias,
      localDevanagari,
      ytWeird,
    ];

    const offline = filterTracksBySource(mixed, "local");
    expect(offline.map((entry) => entry.videoId)).toEqual(["local-a", "local-b", "local-dev"]);
    expect(offline).toEqual([localA, localB, localDevanagari]);
    expect(offline).not.toBe(mixed);
    expect(filterTracksBySource(mixed, "youtube").map((entry) => entry.videoId)).toEqual([
      "yt-default",
      "yt-explicit",
      "yt-alias",
      "yt-weird",
    ]);
    expect(filterTracksBySource(mixed, "all")).toEqual(mixed);
    expect(mixed).toHaveLength(7);
  });

  it("is idempotent, preserves order and returns empty when nothing is offline", () => {
    const localA = withSource(track({ videoId: "local-a", title: "Offline Alpha" }), "local");
    const localB = withSource(track({ videoId: "local-b", title: "Offline Beta" }), "local");
    const stream = track({ videoId: "stream-1", title: "Stream Only" });
    const mixed = [stream, localB, localA];

    const once = filterTracksBySource(mixed, "local");
    const twice = filterTracksBySource(once, "local");
    expect(once.map((entry) => entry.videoId)).toEqual(["local-b", "local-a"]);
    expect(twice).toEqual(once);
    expect(twice).not.toBe(once);
    expect(twice[0]).toBe(localB);
    expect(twice[1]).toBe(localA);

    const streamingOnly = [
      stream,
      withSource(track({ videoId: "stream-2", title: "Stream Two" }), "youtube"),
      withSource(track({ videoId: "stream-3", title: "Stream Three" }), "ytm"),
    ];
    const noOffline = filterTracksBySource(streamingOnly, "local");
    expect(noOffline).toEqual([]);
    expect(noOffline).not.toBe(streamingOnly);

    const localOnly = [localA, localB];
    expect(filterTracksBySource(localOnly, "youtube")).toEqual([]);
    expect(filterTracksBySource([], "local")).toEqual([]);
  });

  it("filters offline playlists by local source and excludes YouTube defaults", () => {
    const explicitLocal = withSource(
      playlist({ id: "local-1", name: "Offline Favorites", tracks: [A] }),
      "local",
    );
    const spacedLocal = withSource(
      playlist({ id: "spaced-local", name: "Downloaded", tracks: [A, B] }),
      "  LOCAL ",
    );
    const plainLocal = playlist({ id: "local-plain", name: "On Device", tracks: [] });
    const ytLiked = playlist({ id: "liked_music", name: "Liked Music", tracks: [A] });
    const ytVl = playlist({ id: "VLPL123", name: "YouTube Mix", tracks: [B] });
    const ytExplicit = withSource(
      playlist({ id: "local-looking", name: "Streamed", tracks: [C] }),
      "ytm",
    );
    const mixed = [explicitLocal, ytLiked, spacedLocal, ytVl, plainLocal, ytExplicit];

    const offline = filterPlaylistsBySource(mixed, "local");
    expect(offline.map((entry) => entry.id)).toEqual(["local-1", "spaced-local", "local-plain"]);
    expect(offline).not.toBe(mixed);
    expect(filterPlaylistsBySource(mixed, "youtube").map((entry) => entry.id)).toEqual([
      "liked_music",
      "VLPL123",
      "local-looking",
    ]);
    expect(filterPlaylistsBySource(mixed, "all")).toEqual(mixed);
    expect(mixed).toHaveLength(6);
  });

  it("feeds offline-only tracks into albums and artists without stream entries", () => {
    const localAlpha = withSource(
      track({
        videoId: "local-alpha",
        title: "Offline Alpha",
        artist: "Aarav",
        artistId: "art-aarav",
        album: "First Light",
        albumId: "alb-1",
        durationSec: 200,
      }),
      "local",
    );
    const localGamma = withSource(
      track({
        videoId: "local-gamma",
        title: "Offline Gamma",
        artist: "Aarav",
        artistId: "art-aarav",
        album: "First Light",
        albumId: "alb-1",
        durationSec: 180,
      }),
      "local",
    );
    const stream = track({
      videoId: "stream-beta",
      title: "Stream Beta",
      artist: "Bhavna",
      album: "Second Wind",
      durationSec: 120,
    });

    const offline = filterTracksBySource([localAlpha, stream, localGamma], "local");
    const albums = deriveAlbums(offline);
    expect(albums).toHaveLength(1);
    expect(albums[0].key).toBe("album:alb-1");
    expect(albums[0].tracks).toEqual([localAlpha, localGamma]);

    const artists = deriveArtists(offline);
    expect(artists).toHaveLength(1);
    expect(artists[0].key).toBe("artist:art-aarav");
    expect(artists[0].trackCount).toBe(2);
    expect(artists[0].tracks).toEqual([localAlpha, localGamma]);
  });
});

describe("mixed local and YouTube sorting", () => {
  function withSource<T extends object>(item: T, source: unknown): T {
    return { ...item, source } as T;
  }

  it("sorts local and streamed tracks together by title without grouping by source", () => {
    const localZ = withSource(track({ videoId: "local-z", title: "Zebra Offline" }), "local");
    const streamA = track({ videoId: "stream-a", title: "Alpha Stream" });
    const localM = withSource(track({ videoId: "local-m", title: "Middle Offline" }), "local");
    const streamB = withSource(track({ videoId: "stream-b", title: "Beta Stream" }), "youtube");
    const localA = withSource(track({ videoId: "local-a", title: "Aardvark Offline" }), "local");
    const mixed = [localZ, streamA, localM, streamB, localA];

    const sorted = sortTracks(mixed, "title");
    expect(sorted.map((entry) => entry.videoId)).toEqual([
      "local-a",
      "stream-a",
      "stream-b",
      "local-m",
      "local-z",
    ]);
    expect(
      sorted.map((entry) => (entry as Track & { source?: unknown }).source),
    ).toEqual(["local", undefined, "youtube", "local", "local"]);
    expect(sorted).not.toBe(mixed);
    expect(mixed.map((entry) => entry.videoId)).toEqual([
      "local-z",
      "stream-a",
      "local-m",
      "stream-b",
      "local-a",
    ]);
    expect(sortTracks(mixed, "title", "desc").map((entry) => entry.videoId)).toEqual([
      "local-z",
      "local-m",
      "stream-b",
      "stream-a",
      "local-a",
    ]);
  });

  it("applies artist, album, duration and recent sorts across both sources", () => {
    const localOne = withSource(
      track({ videoId: "local-1", title: "Zulu", artist: "Aarav", album: "Beta", durationSec: 300 }),
      "local",
    );
    const streamOne = track({
      videoId: "stream-1",
      title: "Alpha",
      artist: "Bhavna",
      album: "Alpha",
      durationSec: 100,
    });
    const localTwo = withSource(
      track({ videoId: "local-2", title: "Mike", artist: "Aarav", album: "Alpha", durationSec: 50 }),
      "local",
    );
    const streamTwo = withSource(
      track({ videoId: "stream-2", title: "Alpha", artist: "Chetan", album: "Gamma", durationSec: 200 }),
      "youtube",
    );
    const mixed = [localOne, streamOne, localTwo, streamTwo];

    expect(sortTracks(mixed, "artist").map((entry) => entry.videoId)).toEqual([
      "local-1",
      "local-2",
      "stream-1",
      "stream-2",
    ]);
    expect(sortTracks(mixed, "album").map((entry) => entry.videoId)).toEqual([
      "stream-1",
      "local-2",
      "local-1",
      "stream-2",
    ]);
    expect(sortTracks(mixed, "duration").map((entry) => entry.videoId)).toEqual([
      "local-2",
      "stream-1",
      "stream-2",
      "local-1",
    ]);
    expect(sortTracks(mixed, "duration", "desc").map((entry) => entry.videoId)).toEqual([
      "local-1",
      "stream-2",
      "stream-1",
      "local-2",
    ]);
    expect(sortTracks(mixed, "recent").map((entry) => entry.videoId)).toEqual([
      "local-1",
      "stream-1",
      "local-2",
      "stream-2",
    ]);
    expect(sortTracks(mixed, "recent", "asc").map((entry) => entry.videoId)).toEqual([
      "stream-2",
      "local-2",
      "stream-1",
      "local-1",
    ]);
    expect(sortTracks(mixed, "title").map((entry) => entry.videoId)).toEqual([
      "stream-1",
      "stream-2",
      "local-2",
      "local-1",
    ]);
    expect(mixed.map((entry) => entry.videoId)).toEqual([
      "local-1",
      "stream-1",
      "local-2",
      "stream-2",
    ]);
  });

  it("breaks ties by input order regardless of source and composes with source filters", () => {
    const localTie = withSource(track({ videoId: "local-tie", title: "Same", artist: "Aarav" }), "local");
    const streamTie = track({ videoId: "stream-tie", title: "Same", artist: "Aarav" });
    const localOther = withSource(
      track({ videoId: "local-other", title: "Alpha", artist: "Aarav" }),
      "local",
    );
    const mixed = [localTie, streamTie, localOther];

    expect(sortTracks(mixed, "title").map((entry) => entry.videoId)).toEqual([
      "local-other",
      "local-tie",
      "stream-tie",
    ]);
    expect(sortTracks(mixed, "title", "desc").map((entry) => entry.videoId)).toEqual([
      "local-tie",
      "stream-tie",
      "local-other",
    ]);
    expect(sortTracks(mixed, "artist").map((entry) => entry.videoId)).toEqual([
      "local-tie",
      "stream-tie",
      "local-other",
    ]);

    const filteredThenSorted = sortTracks(filterTracksBySource(mixed, "local"), "title");
    const sortedThenFiltered = filterTracksBySource(sortTracks(mixed, "title"), "local");
    expect(filteredThenSorted.map((entry) => entry.videoId)).toEqual(["local-other", "local-tie"]);
    expect(sortedThenFiltered.map((entry) => entry.videoId)).toEqual(["local-other", "local-tie"]);
  });

  it("sorts mixed local and YouTube playlists by recent and name", () => {
    const localOld = withSource(
      playlist({ id: "local-old", name: "Zeta Local", updatedAtMs: 100 }),
      "local",
    );
    const ytNew = playlist({ id: "VLNEW", name: "Alpha Stream", updatedAtMs: 300 });
    const localNew = withSource(
      playlist({ id: "local-new", name: "Beta Local", updatedAtMs: 300 }),
      "local",
    );
    const ytOld = playlist({ id: "liked_music", name: "Liked Music", updatedAtMs: 200 });
    const mixed = [localOld, ytNew, localNew, ytOld];

    expect(sortPlaylists(mixed, "recent").map((entry) => entry.id)).toEqual([
      "VLNEW",
      "local-new",
      "liked_music",
      "local-old",
    ]);
    expect(sortPlaylists(mixed, "recent", "asc").map((entry) => entry.id)).toEqual([
      "local-old",
      "liked_music",
      "VLNEW",
      "local-new",
    ]);
    expect(sortPlaylists(mixed, "name").map((entry) => entry.id)).toEqual([
      "VLNEW",
      "local-new",
      "liked_music",
      "local-old",
    ]);
    expect(mixed.map((entry) => entry.id)).toEqual([
      "local-old",
      "VLNEW",
      "local-new",
      "liked_music",
    ]);
  });

  it("sorts albums and artists derived from mixed local and streamed tracks", () => {
    const localTrack = withSource(
      track({
        videoId: "l1",
        title: "Local Song",
        artist: "Aarav",
        album: "Local Album",
        albumId: "alb-local",
        durationSec: 100,
      }),
      "local",
    );
    const streamTrack = track({
      videoId: "s1",
      title: "Stream Song",
      artist: "Bhavna",
      album: "Stream Album",
      durationSec: 200,
    });
    const streamSameAlbum = track({
      videoId: "s2",
      title: "Stream Song Two",
      artist: "Aarav",
      album: "Local Album",
      albumId: "alb-local",
      durationSec: 50,
    });
    const mixed = [localTrack, streamTrack, streamSameAlbum];

    const albums = deriveAlbums(mixed);
    expect(albums.map((entry) => entry.key)).toEqual([
      "album:alb-local",
      "album:stream album::bhavna",
    ]);
    expect(albums[0].tracks.map((entry) => entry.videoId)).toEqual(["l1", "s2"]);
    expect(sortAlbums(albums, "title").map((entry) => entry.key)).toEqual([
      "album:alb-local",
      "album:stream album::bhavna",
    ]);
    expect(sortAlbums(albums, "track_count", "desc").map((entry) => entry.key)).toEqual([
      "album:alb-local",
      "album:stream album::bhavna",
    ]);
    expect(sortAlbums(albums, "title", "desc").map((entry) => entry.key)).toEqual([
      "album:stream album::bhavna",
      "album:alb-local",
    ]);

    const artists = sortArtists(deriveArtists(mixed), "name");
    expect(artists.map((entry) => entry.name)).toEqual(["Aarav", "Bhavna"]);
    expect(artists[0].trackCount).toBe(2);
    expect(artists[0].tracks.map((entry) => entry.videoId)).toEqual(["l1", "s2"]);
    expect(artists[1].trackCount).toBe(1);
    expect(sortArtists(artists, "track_count", "desc").map((entry) => entry.name)).toEqual([
      "Aarav",
      "Bhavna",
    ]);
  });
});

describe("empty library safety", () => {
  it("returns fresh empty arrays for every derived view and filter", () => {
    const emptyTracks: Track[] = [];
    const emptyPlaylists: PlaylistRecord[] = [];

    const filteredTracks = filterTracks(emptyTracks, "anything");
    expect(filteredTracks).toEqual([]);
    expect(filteredTracks).not.toBe(emptyTracks);
    expect(filterTracks(emptyTracks, "")).toEqual([]);
    expect(filterPlaylists(emptyPlaylists, "x")).toEqual([]);
    expect(filterAlbums([], "x")).toEqual([]);
    expect(filterArtists([], "x")).toEqual([]);
    expect(filterHistory([], "x")).toEqual([]);
    expect(filterDownloads([], "x")).toEqual([]);
    expect(deriveAlbums([])).toEqual([]);
    expect(deriveArtists([])).toEqual([]);

    const sourceFilters: LibrarySourceFilter[] = ["all", "youtube", "local"];
    for (const source of sourceFilters) {
      const filtered = filterTracksBySource(emptyTracks, source);
      expect(filtered).toEqual([]);
      expect(filtered).not.toBe(emptyTracks);
      const filteredPlaylists = filterPlaylistsBySource(emptyPlaylists, source);
      expect(filteredPlaylists).toEqual([]);
      expect(filteredPlaylists).not.toBe(emptyPlaylists);
    }
  });

  it("sorts empty collections into fresh empty arrays for every key and direction", () => {
    const emptyTracks: Track[] = [];
    const keys = ["recent", "title", "artist", "album", "duration", "track_count", "name"] as const;
    const directions = ["asc", "desc"] as const;

    for (const key of keys) {
      for (const dir of directions) {
        const sortedTracks = sortTracks(emptyTracks, key, dir);
        expect(sortedTracks).toEqual([]);
        expect(sortedTracks).not.toBe(emptyTracks);

        const sortedPlaylists = sortPlaylists([], key, dir);
        expect(sortedPlaylists).toEqual([]);

        const sortedAlbums = sortAlbums([], key, dir);
        expect(sortedAlbums).toEqual([]);

        const sortedArtists = sortArtists([], key, dir);
        expect(sortedArtists).toEqual([]);

        const sortedDownloads = sortDownloads([], key, dir);
        expect(sortedDownloads).toEqual([]);
      }
    }

    expect(sortTracks(emptyTracks, "title")).toEqual([]);
    expect(sortPlaylists([], "recent")).toEqual([]);
    expect(sortAlbums([], "title")).toEqual([]);
    expect(sortArtists([], "name")).toEqual([]);
    expect(sortDownloads([], "recent")).toEqual([]);
  });

  it("formats and updates empty library state safely", () => {
    expect(normalizeHistoryEntries([], [])).toEqual([]);
    expect(groupHistoryByDate([], Date.now())).toEqual([]);
    expect(buildLikedAutoPlaylist([]).tracks).toEqual([]);
    expect(enqueueDownload([], track({ videoId: "   " }), 1_000)).toEqual([]);
    expect(updateDownloadProgress([], "a", 50)).toEqual([]);
    expect(setDownloadStatus([], "a", "failed")).toEqual([]);
    expect(retryDownload([], "a")).toEqual([]);
    expect(removeDownload([], "a")).toEqual([]);
    expect(clearCompletedDownloads([])).toEqual([]);
    expect(reorderPlaylistTracks([], 0, 1)).toEqual([]);
    expect(toggleSelectionId([], "a")).toEqual(["a"]);
    expect(isTrackLiked([], "a")).toBe(false);
    expect(formatPlaylistMeta(playlist({ id: "p-empty", name: "Empty" }), "Prit Kumar")).toBe(
      "Prit Kumar • 0 tracks",
    );
    expect(formatPlaylistMeta(playlist({ id: "p-empty", name: "Empty" }))).toBe("0 tracks");

    expect(filterTracksBySource(undefined as unknown as Track[], "local")).toEqual([]);
    expect(filterPlaylistsBySource(undefined as unknown as PlaylistRecord[], "youtube")).toEqual(
      [],
    );
  });
});

describe("downloadItemsToOfflineQueue", () => {
  it("maps DownloadItem rows to OfflineQueueState safely for LibraryDownloadsTab fallback", () => {
    const queue = downloadItemsToOfflineQueue(
      [
        download({
          videoId: "done-1",
          track: track({ videoId: "done-1", title: "Ready Track", artist: "Aarav" }),
          status: "completed",
          progressPct: 100,
          bytesDownloaded: 2048,
          totalBytes: 2048,
          addedAtMs: 1_000,
          updatedAtMs: 2_000,
        }),
        download({
          videoId: "fail-1",
          track: track({ videoId: "fail-1", title: "Broken Track", artist: "" }),
          status: "failed",
          progressPct: 25,
          error: "  Network reset  ",
          addedAtMs: 1_500,
          updatedAtMs: 3_000,
        }),
        download({
          videoId: "   ",
          status: "queued",
        }),
      ],
      { pausedAll: true },
    );
    expect(queue.pausedAll).toBe(true);
    expect(queue.items).toHaveLength(2);
    expect(queue.items[0]).toMatchObject({
      id: "done-1",
      trackId: "done-1",
      title: "Ready Track",
      artist: "Aarav",
      status: "completed",
      bytesDownloaded: 2048,
      totalBytes: 2048,
      attempt: 0,
      lastError: null,
      completedAtMs: 2_000,
    });
    expect(queue.items[1]).toMatchObject({
      id: "fail-1",
      trackId: "fail-1",
      title: "Broken Track",
      status: "failed",
      bytesDownloaded: 0,
      totalBytes: 0,
      attempt: 1,
      lastError: "Network reset",
      completedAtMs: null,
    });
    expect(queue.items[1]?.artist).toBeUndefined();
  });

  it("returns an empty queue for empty or malformed inputs", () => {
    const empty = downloadItemsToOfflineQueue([]);
    expect(empty.items).toEqual([]);
    expect(empty.pausedAll).toBe(false);
    expect(downloadItemsToOfflineQueue(undefined as unknown as DownloadItem[]).items).toEqual([]);
  });
});

describe("large mixed library performance & sorting edge cases", () => {
  function withSource<T extends object>(item: T, source: unknown): T {
    return { ...item, source } as T;
  }

  it("deterministically sorts and filters 2,000+ mixed YouTube and local tracks", () => {
    const count = 2000;
    const durations: Array<number | undefined> = [
      180,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -15,
      undefined,
      0,
      240,
      120,
    ];
    const mixed: Track[] = Array.from({ length: count }, (_, i) => {
      const base = track({
        videoId: `mix-${i}`,
        title: i % 10 === 0 ? `गीत ${count - i}` : `Track ${String(i % 200).padStart(3, "0")}`,
        artist: `Artist ${i % 50}`,
        artistId: i % 2 === 0 ? `art-${i % 50}` : undefined,
        album: `Album ${i % 80}`,
        albumId: i % 3 === 0 ? `alb-${i % 80}` : undefined,
        durationSec: durations[i % durations.length],
      });
      if (i % 3 === 0) return withSource(base, "local");
      if (i % 3 === 1) return withSource(base, "ytm");
      return base;
    });
    const originalIds = mixed.map((t) => t.videoId);

    const start = performance.now();
    const byTitleAsc = sortTracks(mixed, "title", "asc");
    const byTitleDesc = sortTracks(mixed, "title", "desc");
    const byDurationAsc = sortTracks(mixed, "duration", "asc");
    const byDurationDesc = sortTracks(mixed, "duration", "desc");
    const byArtist = sortTracks(mixed, "artist", "asc");
    const byRecent = sortTracks(mixed, "recent", "desc");
    const localAfterSort = filterTracksBySource(byTitleAsc, "local");
    const sortAfterLocal = sortTracks(filterTracksBySource(mixed, "local"), "title", "asc");
    const albums = deriveAlbums(mixed);
    const artists = deriveArtists(mixed);
    const elapsedMs = performance.now() - start;

    // Non-mutating and deterministic
    expect(mixed.map((t) => t.videoId)).toEqual(originalIds);
    expect(byRecent.map((t) => t.videoId)).toEqual(originalIds);
    expect(byTitleAsc).toHaveLength(count);
    expect(byTitleDesc).toHaveLength(count);
    expect(byArtist).toHaveLength(count);
    expect(sortTracks(mixed, "title", "asc").map((t) => t.videoId)).toEqual(
      byTitleAsc.map((t) => t.videoId),
    );
    expect(localAfterSort.map((t) => t.videoId)).toEqual(
      sortAfterLocal.map((t) => t.videoId),
    );

    // Duration ordering treats NaN/Infinity/negative/missing as 0 with zero crashes
    const normalizedDuration = (t: Track): number =>
      typeof t.durationSec === "number" && Number.isFinite(t.durationSec) && t.durationSec > 0
        ? t.durationSec
        : 0;
    for (let i = 1; i < byDurationAsc.length; i++) {
      expect(normalizedDuration(byDurationAsc[i - 1])).toBeLessThanOrEqual(
        normalizedDuration(byDurationAsc[i]),
      );
      expect(normalizedDuration(byDurationDesc[i - 1])).toBeGreaterThanOrEqual(
        normalizedDuration(byDurationDesc[i]),
      );
    }

    // Derived collections stay valid and non-empty
    expect(albums.length).toBeGreaterThan(0);
    expect(artists.length).toBe(50);
    expect(elapsedMs).toBeLessThan(5000);
  });

  it("sorts 1,500+ mixed playlists safely with NaN, Infinity, and tied updatedAtMs", () => {
    const count = 1500;
    const timestamps: number[] = [
      1000,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -500,
      0,
      1000,
      5000,
    ];
    const mixed: PlaylistRecord[] = Array.from({ length: count }, (_, i) => {
      const id = i % 3 === 0 ? `VLPL_${i}` : i === 1 ? "liked_music" : `local-${i}`;
      const record = playlist({
        id,
        name: `Playlist ${String(i % 150).padStart(3, "0")}`,
        tracks: i % 5 === 0 ? [A, B] : i % 5 === 1 ? [A] : [],
        updatedAtMs: timestamps[i % timestamps.length],
      });
      return i % 3 === 2 ? withSource(record, "local") : record;
    });

    const start = performance.now();
    const byRecentDesc = sortPlaylists(mixed, "recent", "desc");
    const byRecentAsc = sortPlaylists(mixed, "recent", "asc");
    const byName = sortPlaylists(mixed, "name", "asc");
    const byCount = sortPlaylists(mixed, "track_count", "desc");
    const elapsedMs = performance.now() - start;

    expect(byRecentDesc).toHaveLength(count);
    expect(byRecentAsc).toHaveLength(count);
    expect(byName).toHaveLength(count);
    expect(byCount).toHaveLength(count);

    const safeTs = (p: PlaylistRecord): number =>
      typeof p.updatedAtMs === "number" && Number.isFinite(p.updatedAtMs) ? p.updatedAtMs : 0;
    for (let i = 1; i < byRecentDesc.length; i++) {
      expect(safeTs(byRecentDesc[i - 1])).toBeGreaterThanOrEqual(safeTs(byRecentDesc[i]));
      expect(safeTs(byRecentAsc[i - 1])).toBeLessThanOrEqual(safeTs(byRecentAsc[i]));
      expect(byCount[i - 1].tracks.length).toBeGreaterThanOrEqual(byCount[i].tracks.length);
    }

    // Re-running yields identical order (determinism + stability)
    expect(sortPlaylists(mixed, "recent", "desc").map((p) => p.id)).toEqual(
      byRecentDesc.map((p) => p.id),
    );
    expect(elapsedMs).toBeLessThan(5000);
  });

  it("normalizes and buckets 1,500+ history entries with duplicates and invalid timestamps", () => {
    const now = new Date(2026, 11, 31, 12, 0, 0).getTime();
    const uniqueCount = 500;
    const rawTracks = Array.from({ length: uniqueCount * 3 }, (_, i) =>
      track({
        videoId: `hist-${i % uniqueCount}`,
        title: `History Track ${i % uniqueCount}`,
        artist: `Artist ${i % 25}`,
      }),
    );

    const start = performance.now();
    const normalized = normalizeHistoryEntries(rawTracks, [], now);
    // Inject invalid timestamps into a subset before grouping
    const withInvalidTs: HistoryEntry[] = normalized.map((entry, i) => ({
      ...entry,
      playedAtMs:
        i % 10 === 0
          ? Number.NaN
          : i % 10 === 1
            ? Number.POSITIVE_INFINITY
            : now - i * 3600_000,
    }));
    const buckets = groupHistoryByDate(withInvalidTs, now);
    const elapsedMs = performance.now() - start;

    expect(normalized).toHaveLength(uniqueCount);
    for (const entry of normalized) {
      expect(entry.playCount).toBe(3);
      expect(Number.isFinite(entry.playedAtMs)).toBe(true);
      expect(Number.isNaN(entry.playedAtMs)).toBe(false);
    }

    const totalBucketed = buckets.reduce((sum, bucket) => sum + bucket.entries.length, 0);
    expect(totalBucketed).toBe(uniqueCount);
    const earlier = buckets.find((b) => b.label === "Earlier");
    expect(earlier).toBeDefined();
    expect(earlier!.entries.some((e) => e.track.videoId === "hist-0")).toBe(true);
    expect(elapsedMs).toBeLessThan(5000);
  });

  it("sorts 1,500+ downloads deterministically with NaN addedAtMs and missing durations", () => {
    const count = 1500;
    const items: DownloadItem[] = Array.from({ length: count }, (_, i) =>
      download({
        videoId: `dl-${i}`,
        addedAtMs: i % 7 === 0 ? Number.NaN : i % 11 === 0 ? Number.POSITIVE_INFINITY : 1000 + (i % 50),
        track: track({
          videoId: `dl-${i}`,
          title: `Download ${String(i % 100).padStart(3, "0")}`,
          artist: `Artist ${i % 30}`,
          durationSec: i % 4 === 0 ? Number.NaN : i % 4 === 1 ? undefined : (i % 300) + 30,
        }),
      }),
    );

    const start = performance.now();
    const byRecent = sortDownloads(items, "recent", "desc");
    const byDuration = sortDownloads(items, "duration", "desc");
    const elapsedMs = performance.now() - start;

    expect(byRecent).toHaveLength(count);
    expect(byDuration).toHaveLength(count);
    expect(sortDownloads(items, "recent", "desc").map((d) => d.videoId)).toEqual(
      byRecent.map((d) => d.videoId),
    );
    expect(elapsedMs).toBeLessThan(5000);
  });
});

import { describe, expect, it, afterEach } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  ROOT_FOLDER_KEY,
  SUPPORTED_LOCAL_AUDIO_EXTENSIONS,
  UNKNOWN_ALBUM,
  UNKNOWN_ARTIST,
  UNTITLED_TITLE,
  VARIOUS_ARTISTS,
  computeLocalTrackId,
  diffLocalLibraryScans,
  groupTracksByAlbum,
  groupTracksByArtist,
  groupTracksByFolder,
  isPathWithinRoot,
  normalizeAndValidateRoot,
  parseId3v1Tag,
  parseMp4Atoms,
  readAudioMetadata,
  resolveTrackAlbum,
  resolveTrackArtist,
  resolveTrackTitle,
  scanLocalLibrary,
  type LocalTrack,
} from "./local_library";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "preet-local-lib-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup.
    }
  }
});

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return value !== null && typeof value === "object";
}

function pick(value: unknown, keys: readonly string[]): unknown {
  if (!isRecord(value)) return undefined;
  for (const key of keys) {
    const candidate = value[key];
    if (candidate !== undefined && candidate !== null) return candidate;
  }
  return undefined;
}

function fieldText(value: unknown, ...keys: string[]): string {
  const direct = pick(value, keys);
  if (direct !== undefined && !isRecord(direct) && !Array.isArray(direct)) {
    return String(direct);
  }
  const metadata = pick(value, ["metadata", "tags", "tag"]);
  const nested = pick(metadata, keys);
  return nested === undefined || nested === null ? "" : String(nested);
}

function supportedExtensions(): string[] {
  const raw: unknown = SUPPORTED_LOCAL_AUDIO_EXTENSIONS;
  let values: unknown[];
  if (Array.isArray(raw)) {
    values = raw;
  } else if (raw instanceof Set) {
    values = Array.from(raw);
  } else if (isRecord(raw)) {
    values = Object.keys(raw);
  } else {
    values = [];
  }
  return values.map((value) => {
    const text = String(value).toLowerCase();
    return text.startsWith(".") ? text : `.${text}`;
  });
}

function scanTracks(result: unknown): unknown[] {
  const raw = pick(result, ["tracks", "entries"]);
  return Array.isArray(raw) ? raw : [];
}

function scanSkipped(result: unknown): unknown[] {
  const raw = pick(result, ["skipped", "skips", "ignoredEntries", "ignored"]);
  return Array.isArray(raw) ? raw : [];
}

function allSkipReasons(result: unknown): string[] {
  return scanSkipped(result).map((entry) => fieldText(entry, "reason", "code"));
}

function skipReasonsFor(result: unknown, fragment: string): string[] {
  return scanSkipped(result)
    .filter((entry) =>
      fieldText(entry, "path", "filePath", "entryPath", "file", "relativePath").includes(fragment),
    )
    .map((entry) => fieldText(entry, "reason", "code"));
}

function trackPath(track: unknown): string {
  return fieldText(track, "path", "filePath", "absolutePath", "file");
}

function findTrack(result: unknown, fragment: string): unknown {
  const track = scanTracks(result).find((candidate) => trackPath(candidate).includes(fragment));
  expect(track).toBeDefined();
  return track;
}

function resultTruncated(result: unknown): boolean {
  return pick(result, ["truncated"]) === true;
}

interface Id3v1Fields {
  title?: string;
  artist?: string;
  album?: string;
  year?: string;
  comment?: string;
  trackNumber?: number;
  genre?: number;
}

function buildId3v1Tag(fields: Id3v1Fields = {}): Buffer {
  const tag = Buffer.alloc(128, 0);
  tag.write("TAG", 0, "ascii");
  const writeField = (offset: number, length: number, value: string | undefined) => {
    if (!value) return;
    Buffer.from(value, "latin1").subarray(0, length).copy(tag, offset);
  };
  writeField(3, 30, fields.title);
  writeField(33, 30, fields.artist);
  writeField(63, 30, fields.album);
  writeField(93, 4, fields.year);
  writeField(97, 28, fields.comment);
  tag[125] = 0;
  tag[126] = fields.trackNumber ?? 0;
  tag[127] = fields.genre ?? 255;
  return tag;
}

function writeMp3File(filePath: string, fields: Id3v1Fields = {}): void {
  writeFileSync(filePath, Buffer.concat([Buffer.alloc(32, 0), buildId3v1Tag(fields)]));
}

function mp4Atom(type: string | Uint8Array, ...payload: Buffer[]): Buffer {
  const typeBytes = typeof type === "string" ? Buffer.from(type, "ascii") : Buffer.from(type);
  if (typeBytes.length !== 4) throw new Error("MP4 atom type must be four bytes");
  const body = Buffer.concat(payload);
  const header = Buffer.alloc(8);
  header.writeUInt32BE(8 + body.length, 0);
  typeBytes.copy(header, 4);
  return Buffer.concat([header, body]);
}

function copyrightAtomType(rest: string): Buffer {
  const suffix = Buffer.from(rest, "ascii");
  if (suffix.length !== 3) throw new Error("copyright atom suffix must be three bytes");
  return Buffer.concat([Buffer.from([0xa9]), suffix]);
}

function mp4TextData(text: string): Buffer {
  const prefix = Buffer.alloc(8, 0);
  prefix.writeUInt32BE(1, 0); // UTF-8 data type.
  return mp4Atom("data", prefix, Buffer.from(text, "utf8"));
}

function mp4TrknData(trackNumber: number, totalTracks: number): Buffer {
  const prefix = Buffer.alloc(8, 0); // Binary data type, locale 0.
  const value = Buffer.alloc(8, 0);
  value.writeUInt16BE(0, 0);
  value.writeUInt16BE(trackNumber, 2);
  value.writeUInt16BE(totalTracks, 4);
  value.writeUInt16BE(0, 6);
  return mp4Atom("data", prefix, value);
}

interface Mp4Fields {
  title?: string;
  artist?: string;
  album?: string;
  year?: string;
  trackNumber?: number;
  totalTracks?: number;
}

function buildMp4Tags(fields: Mp4Fields): Buffer {
  const items: Buffer[] = [];
  if (fields.title !== undefined) {
    items.push(mp4Atom(copyrightAtomType("nam"), mp4TextData(fields.title)));
  }
  if (fields.artist !== undefined) {
    items.push(mp4Atom(copyrightAtomType("ART"), mp4TextData(fields.artist)));
  }
  if (fields.album !== undefined) {
    items.push(mp4Atom(copyrightAtomType("alb"), mp4TextData(fields.album)));
  }
  if (fields.year !== undefined) {
    items.push(mp4Atom(copyrightAtomType("day"), mp4TextData(fields.year)));
  }
  if (fields.trackNumber !== undefined) {
    items.push(mp4Atom("trkn", mp4TrknData(fields.trackNumber, fields.totalTracks ?? 0)));
  }
  const ilst = mp4Atom("ilst", ...items);
  const meta = mp4Atom("meta", Buffer.alloc(4, 0), ilst);
  const udta = mp4Atom("udta", meta);
  return mp4Atom("moov", udta);
}

describe("SUPPORTED_LOCAL_AUDIO_EXTENSIONS", () => {
  it("covers all six supported audio extensions", () => {
    const extensions = supportedExtensions();
    for (const expected of [".mp3", ".m4a", ".flac", ".ogg", ".wav", ".opus"]) {
      expect(extensions).toContain(expected);
    }
  });
});

describe("computeLocalTrackId", () => {
  it("is deterministic and prefixed with local_", () => {
    const filePath = "/tmp/music/Album/Song.mp3";
    const first = computeLocalTrackId(filePath);
    const second = computeLocalTrackId(filePath);

    expect(first).toBe(second);
    expect(first.startsWith("local_")).toBe(true);
    expect(first).not.toContain("/");
    expect(first).not.toContain("\\");
    expect(computeLocalTrackId("/tmp/music/Album/Other.mp3")).not.toBe(first);
  });

  it("normalizes backslashes and forward slashes identically", () => {
    expect(computeLocalTrackId("C:\\Music\\Album\\Song.mp3")).toBe(
      computeLocalTrackId("C:/Music/Album/Song.mp3"),
    );
    expect(computeLocalTrackId("/tmp/music/Album\\Song.mp3")).toBe(
      computeLocalTrackId("/tmp/music/Album/Song.mp3"),
    );
  });
});

describe("isPathWithinRoot", () => {
  it("accepts the exact root and nested children", () => {
    expect(isPathWithinRoot("/tmp/music", "/tmp/music")).toBe(true);
    expect(isPathWithinRoot("/tmp/music/song.mp3", "/tmp/music")).toBe(true);
    expect(isPathWithinRoot("/tmp/music/album/song.mp3", "/tmp/music")).toBe(true);
    expect(isPathWithinRoot("/tmp/music/song.mp3", "/tmp/music/")).toBe(true);
  });

  it("rejects sibling prefix tricks and parent traversal", () => {
    expect(isPathWithinRoot("/tmp/music-evil/song.mp3", "/tmp/music")).toBe(false);
    expect(isPathWithinRoot("/tmp/music-evil", "/tmp/music")).toBe(false);
    expect(isPathWithinRoot("/tmp/music/../music-evil/song.mp3", "/tmp/music")).toBe(false);
    expect(isPathWithinRoot("/tmp", "/tmp/music")).toBe(false);
    expect(isPathWithinRoot("/tmp/other/song.mp3", "/tmp/music")).toBe(false);
    expect(isPathWithinRoot("/tmp/music/sub/../../outside", "/tmp/music")).toBe(false);
    expect(isPathWithinRoot("/tmp/music/sub/../song.mp3", "/tmp/music")).toBe(true);
  });
});

describe("normalizeAndValidateRoot", () => {
  it("returns the normalized realpath for a valid directory", () => {
    const root = makeTempDir();
    expect(normalizeAndValidateRoot(root)).toBe(realpathSync(root));

    const child = join(root, "Sub Folder");
    mkdirSync(child);
    expect(normalizeAndValidateRoot(join(child, ".."))).toBe(realpathSync(root));
  });

  it("throws for missing paths and regular files", () => {
    const root = makeTempDir();
    expect(() => normalizeAndValidateRoot(join(root, "missing"))).toThrow();

    const filePath = join(root, "not-a-directory.mp3");
    writeFileSync(filePath, Buffer.alloc(0));
    expect(() => normalizeAndValidateRoot(filePath)).toThrow();
  });
});

describe("parseId3v1Tag", () => {
  it("parses a valid ID3v1.1 tag with title, artist, album, year, and trackNumber", () => {
    const raw = buildId3v1Tag({
      title: "ID3v1 Title",
      artist: "ID3v1 Artist",
      album: "ID3v1 Album",
      year: "2024",
      comment: "Tagged comment",
      trackNumber: 7,
      genre: 13,
    });
    const tag = parseId3v1Tag(raw);

    expect(tag).not.toBeNull();
    expect(fieldText(tag, "title")).toBe("ID3v1 Title");
    expect(fieldText(tag, "artist")).toBe("ID3v1 Artist");
    expect(fieldText(tag, "album")).toBe("ID3v1 Album");
    expect(fieldText(tag, "year")).toBe("2024");
    expect(Number(fieldText(tag, "trackNumber", "track"))).toBe(7);
  });

  it("reads a trailing tag from the end of a larger file buffer", () => {
    const tagBytes = buildId3v1Tag({
      title: "Trailing Title",
      artist: "Trailing Artist",
      album: "Trailing Album",
      year: "2020",
      trackNumber: 2,
    });
    const fileBuffer = Buffer.concat([Buffer.alloc(512, 0xaa), tagBytes]);
    const tag = parseId3v1Tag(fileBuffer);

    expect(tag).not.toBeNull();
    expect(fieldText(tag, "title")).toBe("Trailing Title");
    expect(fieldText(tag, "artist")).toBe("Trailing Artist");
    expect(Number(fieldText(tag, "trackNumber", "track"))).toBe(2);
  });

  it("returns null for short buffers and missing TAG headers", () => {
    expect(parseId3v1Tag(Buffer.alloc(0))).toBeNull();
    expect(parseId3v1Tag(Buffer.alloc(127, 0x41))).toBeNull();

    const noHeader = Buffer.alloc(128, 0x41);
    expect(parseId3v1Tag(noHeader)).toBeNull();

    const wrongHeader = Buffer.alloc(128, 0);
    wrongHeader.write("BAD", 0, "ascii");
    expect(parseId3v1Tag(wrongHeader)).toBeNull();
  });

  it("returns null when all tag fields are empty", () => {
    expect(parseId3v1Tag(buildId3v1Tag({}))).toBeNull();

    const spacesOnly = Buffer.alloc(128, 0x20);
    spacesOnly.write("TAG", 0, "ascii");
    expect(parseId3v1Tag(spacesOnly)).toBeNull();
  });

  it("strips trailing NULs and spaces safely", () => {
    const raw = Buffer.alloc(128, 0);
    raw.write("TAG", 0, "ascii");
    raw.write("  Padded Title  \u0000\u0000", 3, "latin1");
    raw.write("Artist Name\u0000\u0000   ", 33, "latin1");
    raw.write("Album\u0000\u0000   ", 63, "latin1");
    raw.write("2023", 93, "ascii");
    raw.write("note", 97, "ascii");
    raw[125] = 0;
    raw[126] = 4;
    raw[127] = 255;

    const tag = parseId3v1Tag(raw);
    expect(tag).not.toBeNull();
    expect(fieldText(tag, "title")).toBe("Padded Title");
    expect(fieldText(tag, "artist")).toBe("Artist Name");
    expect(fieldText(tag, "album")).toBe("Album");
    expect(fieldText(tag, "year")).toBe("2023");
    expect(Number(fieldText(tag, "trackNumber", "track"))).toBe(4);
  });
});

describe("parseMp4Atoms", () => {
  it("parses ilst text and trkn atoms under moov -> udta -> meta", () => {
    const buffer = buildMp4Tags({
      title: "MP4 Title",
      artist: "MP4 Artist",
      album: "MP4 Album",
      year: "2022",
      trackNumber: 5,
      totalTracks: 12,
    });
    const tags = parseMp4Atoms(buffer);

    expect(tags).not.toBeNull();
    expect(fieldText(tags, "title")).toBe("MP4 Title");
    expect(fieldText(tags, "artist")).toBe("MP4 Artist");
    expect(fieldText(tags, "album")).toBe("MP4 Album");
    expect(fieldText(tags, "year")).toBe("2022");
    expect(Number(fieldText(tags, "trackNumber", "track"))).toBe(5);
  });

  it("gracefully handles truncated and corrupt box sizes", () => {
    const zeroSize = Buffer.concat([
      Buffer.from([0, 0, 0, 0]),
      Buffer.from("moov", "ascii"),
      Buffer.from("garbage-garbage", "ascii"),
    ]);

    const hugeSize = Buffer.alloc(16, 0);
    hugeSize.writeUInt32BE(0xffffffff, 0);
    hugeSize.write("moov", 4, "ascii");

    const tooSmall = Buffer.alloc(16, 0);
    tooSmall.writeUInt32BE(4, 0);
    tooSmall.write("moov", 4, "ascii");

    const justUnderHeader = Buffer.alloc(16, 0);
    justUnderHeader.writeUInt32BE(7, 0);
    justUnderHeader.write("moov", 4, "ascii");

    const truncated = Buffer.alloc(10, 0);
    truncated.writeUInt32BE(100, 0);
    truncated.write("moov", 4, "ascii");

    for (const corrupt of [
      Buffer.alloc(0),
      zeroSize,
      hugeSize,
      tooSmall,
      justUnderHeader,
      truncated,
    ]) {
      expect(() => parseMp4Atoms(corrupt)).not.toThrow();
      expect(parseMp4Atoms(corrupt)).toBeNull();
    }
  });
});

describe("scanLocalLibrary", () => {
  it("recursively scans all six supported extensions and skips unsupported and hidden entries", async () => {
    const root = makeTempDir();
    mkdirSync(join(root, "nested", "deep"), { recursive: true });
    mkdirSync(join(root, ".git"), { recursive: true });
    mkdirSync(join(root, ".hidden-dir"), { recursive: true });

    writeMp3File(join(root, "root.mp3"), { title: "Root MP3", artist: "Artist" });
    writeFileSync(
      join(root, "nested", "album.m4a"),
      buildMp4Tags({ title: "Album M4A", artist: "Artist", trackNumber: 1 }),
    );
    writeFileSync(join(root, "nested", "deep", "track.flac"), Buffer.from("flac payload"));
    writeFileSync(join(root, "nested", "deep", "song.ogg"), Buffer.from("ogg payload"));
    writeFileSync(join(root, "nested", "beat.wav"), Buffer.from("wav payload"));
    writeFileSync(join(root, "nested", "voice.opus"), Buffer.from("opus payload"));

    writeFileSync(join(root, "notes.txt"), "not audio");
    writeFileSync(join(root, "cover.jpg"), Buffer.from([0xff, 0xd8, 0xff]));
    writeMp3File(join(root, ".hidden.mp3"), { title: "Hidden", artist: "Artist" });
    writeMp3File(join(root, ".git", "ignored.mp3"), { title: "Git", artist: "Artist" });
    writeFileSync(join(root, ".hidden-dir", "ignored.wav"), Buffer.from("wav payload"));

    const result = await scanLocalLibrary(root, { followSymlinks: false });
    const tracks = scanTracks(result);
    expect(tracks).toHaveLength(6);

    const paths = tracks.map(trackPath);
    for (const name of [
      "root.mp3",
      "album.m4a",
      "track.flac",
      "song.ogg",
      "beat.wav",
      "voice.opus",
    ]) {
      expect(paths.some((path) => path.endsWith(name))).toBe(true);
    }
    expect(
      paths.some(
        (path) =>
          path.includes(".hidden") ||
          path.includes(".git") ||
          path.endsWith(".txt") ||
          path.endsWith(".jpg"),
      ),
    ).toBe(false);
    expect(resultTruncated(result)).toBe(false);
  });

  it("extracts ID3v1 metadata from a real mp3 temp file", async () => {
    const root = makeTempDir();
    writeMp3File(join(root, "tagged-id3.mp3"), {
      title: "Tagged ID3 Title",
      artist: "Tagged ID3 Artist",
      album: "Tagged ID3 Album",
      year: "2021",
      trackNumber: 7,
    });

    const result = await scanLocalLibrary(root, { followSymlinks: false });
    const track = findTrack(result, "tagged-id3.mp3");

    expect(fieldText(track, "title")).toBe("Tagged ID3 Title");
    expect(fieldText(track, "artist")).toBe("Tagged ID3 Artist");
    expect(fieldText(track, "album")).toBe("Tagged ID3 Album");
    expect(fieldText(track, "year")).toBe("2021");
    expect(Number(fieldText(track, "trackNumber", "track"))).toBe(7);
  });

  it("extracts MP4 atom metadata from a real m4a temp file", async () => {
    const root = makeTempDir();
    writeFileSync(
      join(root, "tagged-mp4.m4a"),
      buildMp4Tags({
        title: "Tagged MP4 Title",
        artist: "Tagged MP4 Artist",
        album: "Tagged MP4 Album",
        year: "2022",
        trackNumber: 3,
        totalTracks: 10,
      }),
    );

    const result = await scanLocalLibrary(root, { followSymlinks: false });
    const track = findTrack(result, "tagged-mp4.m4a");

    expect(fieldText(track, "title")).toBe("Tagged MP4 Title");
    expect(fieldText(track, "artist")).toBe("Tagged MP4 Artist");
    expect(fieldText(track, "album")).toBe("Tagged MP4 Album");
    expect(fieldText(track, "year")).toBe("2022");
    expect(Number(fieldText(track, "trackNumber", "track"))).toBe(3);
  });

  it("falls back to filename metadata for flac and opus files without tags", async () => {
    const root = makeTempDir();
    writeFileSync(
      join(root, "Filename Artist - Filename Title.flac"),
      Buffer.from("flac-without-tags"),
    );
    writeFileSync(
      join(root, "Opus Artist - Opus Title.opus"),
      Buffer.from("opus-without-tags"),
    );

    const result = await scanLocalLibrary(root, { followSymlinks: false });
    const flac = findTrack(result, "Filename Artist - Filename Title.flac");
    const opus = findTrack(result, "Opus Artist - Opus Title.opus");

    expect(fieldText(flac, "title")).toContain("Filename Title");
    expect(`${fieldText(flac, "title")} ${fieldText(flac, "artist")}`).toContain(
      "Filename Artist",
    );
    expect(fieldText(opus, "title")).toContain("Opus Title");
    expect(`${fieldText(opus, "title")} ${fieldText(opus, "artist")}`).toContain("Opus Artist");
  });

  it("skips symlink escapes with symlink_escape in both follow modes", async () => {
    const base = makeTempDir();
    const root = join(base, "root");
    const outside = join(base, "outside");
    mkdirSync(root);
    mkdirSync(outside);
    writeMp3File(join(root, "keep.mp3"), { title: "Keep", artist: "Artist" });
    writeMp3File(join(outside, "escaped.mp3"), { title: "Escaped", artist: "Artist" });
    symlinkSync(outside, join(root, "escape-dir"), "dir");

    for (const followSymlinks of [false, true]) {
      const result = await scanLocalLibrary(root, { followSymlinks });
      expect(allSkipReasons(result)).toContain("symlink_escape");
      expect(skipReasonsFor(result, "escape")).toContain("symlink_escape");

      const tracks = scanTracks(result);
      expect(tracks.some((track) => trackPath(track).endsWith("keep.mp3"))).toBe(true);
      expect(tracks.some((track) => trackPath(track).includes("escape"))).toBe(false);
    }
  });

  it("handles in-root symlinks according to followSymlinks", async () => {
    const root = makeTempDir();
    mkdirSync(join(root, "real"));
    writeMp3File(join(root, "real", "inside.mp3"), { title: "Inside", artist: "Artist" });
    symlinkSync(join(root, "real", "inside.mp3"), join(root, "link-to-inside.mp3"));

    const ignored = await scanLocalLibrary(root, { followSymlinks: false });
    expect(skipReasonsFor(ignored, "link-to-inside.mp3")).toContain("symlink_ignored");
    expect(
      scanTracks(ignored).some((track) => trackPath(track).endsWith("inside.mp3")),
    ).toBe(true);
    expect(
      scanTracks(ignored).some((track) => trackPath(track).endsWith("link-to-inside.mp3")),
    ).toBe(false);

    const followed = await scanLocalLibrary(root, { followSymlinks: true });
    expect(skipReasonsFor(followed, "link-to-inside.mp3")).not.toContain("symlink_ignored");
    expect(scanTracks(followed).length).toBeGreaterThanOrEqual(1);
    expect(
      scanTracks(followed).some((track) =>
        trackPath(track).endsWith("inside.mp3") ||
        trackPath(track).endsWith("link-to-inside.mp3"),
      ),
    ).toBe(true);
  });

  it("guards against directory symlink cycles when following symlinks", async () => {
    const root = makeTempDir();
    writeMp3File(join(root, "song.mp3"), { title: "Cycle Safe", artist: "Artist" });
    symlinkSync(root, join(root, "loop"), "dir");

    const result = await scanLocalLibrary(root, { followSymlinks: true });
    expect(scanTracks(result).some((track) => trackPath(track).endsWith("song.mp3"))).toBe(true);
  });

  it("skips broken symlinks with symlink_broken", async () => {
    const root = makeTempDir();
    writeMp3File(join(root, "healthy.mp3"), { title: "Healthy", artist: "Artist" });
    symlinkSync(join(root, "missing-target.mp3"), join(root, "broken-link.mp3"));

    const result = await scanLocalLibrary(root, { followSymlinks: false });
    expect(skipReasonsFor(result, "broken-link.mp3")).toContain("symlink_broken");
    expect(scanTracks(result).some((track) => trackPath(track).endsWith("healthy.mp3"))).toBe(true);
    expect(scanTracks(result).some((track) => trackPath(track).includes("broken-link"))).toBe(false);
  });

  it("honors maxDepth", async () => {
    const root = makeTempDir();
    writeMp3File(join(root, "top.mp3"), { title: "Top", artist: "Artist" });
    mkdirSync(join(root, "one", "two", "three"), { recursive: true });
    writeMp3File(join(root, "one", "two", "three", "deep.mp3"), {
      title: "Deep",
      artist: "Artist",
    });

    const shallow = await scanLocalLibrary(root, { followSymlinks: false, maxDepth: 1 });
    const paths = scanTracks(shallow).map(trackPath);
    expect(paths.some((path) => path.endsWith("top.mp3"))).toBe(true);
    expect(paths.some((path) => path.endsWith("deep.mp3"))).toBe(false);
  });

  it("bounds results with maxFiles and marks truncated", async () => {
    const root = makeTempDir();
    for (let index = 0; index < 5; index++) {
      writeMp3File(join(root, `track-${index}.mp3`), {
        title: `Track ${index}`,
        artist: "Artist",
      });
    }

    const limited = await scanLocalLibrary(root, { followSymlinks: false, maxFiles: 2 });
    expect(scanTracks(limited)).toHaveLength(2);
    expect(resultTruncated(limited)).toBe(true);

    const complete = await scanLocalLibrary(root, { followSymlinks: false, maxFiles: 10 });
    expect(scanTracks(complete)).toHaveLength(5);
    expect(resultTruncated(complete)).toBe(false);
  });
});

function makeTrack(overrides: Partial<LocalTrack> & { id: string; path: string }): LocalTrack {
  return {
    extension: ".mp3",
    title: "Song",
    artist: "Artist",
    sizeBytes: 1000,
    mtimeMs: 1_700_000_000_000,
    metadataSource: "id3v1",
    ...overrides,
  };
}

describe("empty and missing tag fallbacks", () => {
  it("resolves blank, whitespace, and NUL-only values to clean fallback labels", () => {
    expect(resolveTrackTitle(undefined)).toBe(UNTITLED_TITLE);
    expect(resolveTrackTitle("   \u0000  ")).toBe(UNTITLED_TITLE);
    expect(resolveTrackTitle("  Real Title  ")).toBe("Real Title");

    expect(resolveTrackArtist(undefined)).toBe(UNKNOWN_ARTIST);
    expect(resolveTrackArtist("\t  ")).toBe(UNKNOWN_ARTIST);
    expect(resolveTrackArtist("  Real Artist ")).toBe("Real Artist");

    expect(resolveTrackAlbum(undefined)).toBe(UNKNOWN_ALBUM);
    expect(resolveTrackAlbum(" \u0000 ")).toBe(UNKNOWN_ALBUM);
    expect(resolveTrackAlbum("  Real Album ")).toBe("Real Album");
  });

  it("falls back to filename metadata and filename source when an mp3 has only blank tags", () => {
    const root = makeTempDir();
    const filePath = join(root, "Fallback Artist - Fallback Title.mp3");
    const blankTag = Buffer.alloc(128, 0x20);
    blankTag.write("TAG", 0, "ascii");
    writeFileSync(filePath, Buffer.concat([Buffer.alloc(16, 0), blankTag]));

    const metadata = readAudioMetadata(filePath, ".mp3");
    expect(metadata.title).toBe("Fallback Title");
    expect(metadata.artist).toBe("Fallback Artist");
    expect(metadata.album).toBeUndefined();
    expect(metadata.metadataSource).toBe("filename");
  });

  it("keeps metadataSource as filename when an mp3 has no tag header", () => {
    const root = makeTempDir();
    const filePath = join(root, "Plain Track.mp3");
    writeFileSync(filePath, Buffer.alloc(64, 0));

    const metadata = readAudioMetadata(filePath, ".mp3");
    expect(metadata.title).toBe("Plain Track");
    expect(metadata.artist).toBe(UNKNOWN_ARTIST);
    expect(metadata.metadataSource).toBe("filename");
  });
});

describe("library grouping helpers", () => {
  it("groups tracks by artist case-insensitively and places Unknown Artist last", () => {
    const tracks: LocalTrack[] = [
      makeTrack({ id: "t1", path: "/music/a.mp3", artist: "   ", title: "Mystery", sizeBytes: 100 }),
      makeTrack({ id: "t2", path: "/music/b.mp3", artist: "Daft Punk", title: "One", sizeBytes: 250 }),
      makeTrack({ id: "t3", path: "/music/c.mp3", artist: "daft punk", title: "Two", sizeBytes: 350 }),
      makeTrack({ id: "t4", path: "/music/d.mp3", artist: "AIR", title: "Sexy Boy", sizeBytes: 400 }),
    ];

    const groups = groupTracksByArtist(tracks);
    expect(groups.map((g) => g.label)).toEqual(["AIR", "Daft Punk", UNKNOWN_ARTIST]);
    expect(groups[0]).toMatchObject({ key: "air", trackCount: 1, totalBytes: 400 });
    expect(groups[1]).toMatchObject({ key: "daft punk", trackCount: 2, totalBytes: 600 });
    expect(groups[1].tracks.map((t) => t.title)).toEqual(["One", "Two"]);
    expect(groups[2]).toMatchObject({ key: UNKNOWN_ARTIST.toLowerCase(), trackCount: 1, totalBytes: 100 });
  });

  it("groups tracks by album, marks compilations as Various Artists, sorts by trackNumber, and places Unknown Album last", () => {
    const tracks: LocalTrack[] = [
      makeTrack({ id: "a1", path: "/m/1.mp3", album: undefined, artist: "Solo", title: "Loose", sizeBytes: 50 }),
      makeTrack({
        id: "a2",
        path: "/m/2.mp3",
        album: "Discovery",
        artist: "Daft Punk",
        title: "Aerodynamic",
        trackNumber: 2,
        year: 2001,
        sizeBytes: 200,
      }),
      makeTrack({
        id: "a3",
        path: "/m/3.mp3",
        album: "discovery",
        artist: "Daft Punk",
        title: "One More Time",
        trackNumber: 1,
        year: 2002,
        sizeBytes: 300,
      }),
      makeTrack({
        id: "a4",
        path: "/m/4.mp3",
        album: "Mixtape",
        artist: "Alice",
        title: "Intro",
        trackNumber: 1,
        sizeBytes: 120,
      }),
      makeTrack({
        id: "a5",
        path: "/m/5.mp3",
        album: "Mixtape",
        artist: "Bob",
        title: "Outro",
        trackNumber: 2,
        year: 1800, // invalid year ignored
        sizeBytes: 180,
      }),
    ];

    const groups = groupTracksByAlbum(tracks);
    expect(groups.map((g) => g.label)).toEqual(["Discovery", "Mixtape", UNKNOWN_ALBUM]);

    expect(groups[0]).toMatchObject({
      key: "discovery",
      artist: "Daft Punk",
      year: 2001,
      trackCount: 2,
      totalBytes: 500,
    });
    expect(groups[0].tracks.map((t) => t.title)).toEqual(["One More Time", "Aerodynamic"]);

    expect(groups[1]).toMatchObject({
      key: "mixtape",
      artist: VARIOUS_ARTISTS,
      trackCount: 2,
      totalBytes: 300,
    });
    expect(groups[1].year).toBeUndefined();

    expect(groups[2]).toMatchObject({
      key: UNKNOWN_ALBUM.toLowerCase(),
      artist: "Solo",
      trackCount: 1,
      totalBytes: 50,
    });
  });

  it("groups tracks by folder relative to rootPath with root folder first", () => {
    const tracks: LocalTrack[] = [
      makeTrack({ id: "f1", path: "/music/rock/classic/01.mp3", sizeBytes: 100 }),
      makeTrack({ id: "f2", path: "/music/root.mp3", sizeBytes: 200 }),
      makeTrack({ id: "f3", path: "/music/ambient/01.mp3", sizeBytes: 300 }),
      makeTrack({ id: "f4", path: "/music/rock/classic/02.mp3", sizeBytes: 400 }),
    ];

    const relativeGroups = groupTracksByFolder(tracks, "/music");
    expect(relativeGroups.map((g) => g.key)).toEqual([
      ROOT_FOLDER_KEY,
      "ambient",
      "rock/classic",
    ]);
    expect(relativeGroups[0]).toMatchObject({ trackCount: 1, totalBytes: 200 });
    expect(relativeGroups[2]).toMatchObject({ trackCount: 2, totalBytes: 500 });

    const absoluteGroups = groupTracksByFolder(tracks);
    expect(absoluteGroups.map((g) => g.key)).toEqual([
      "/music",
      "/music/ambient",
      "/music/rock/classic",
    ]);
  });

  it("normalizes Windows-style backslashes when grouping by folder", () => {
    const tracks: LocalTrack[] = [
      makeTrack({ id: "w1", path: "C:\\Music\\root.mp3", sizeBytes: 100 }),
      makeTrack({ id: "w2", path: "C:\\Music\\Indie\\song.mp3", sizeBytes: 250 }),
    ];

    const groups = groupTracksByFolder(tracks, "C:/Music/");
    expect(groups.map((g) => g.key)).toEqual([ROOT_FOLDER_KEY, "Indie"]);
  });
});

describe("diffLocalLibraryScans", () => {
  it("reports no changes for identical snapshots", () => {
    const t1 = makeTrack({ id: "id1", path: "/music/a.mp3", title: "A" });
    const t2 = makeTrack({ id: "id2", path: "/music/b.mp3", title: "B" });

    const diff = diffLocalLibraryScans([t1, t2], [t1, t2]);
    expect(diff.hasChanges).toBe(false);
    expect(diff.added).toEqual([]);
    expect(diff.removed).toEqual([]);
    expect(diff.modified).toEqual([]);
    expect(diff.unchangedCount).toBe(2);
    expect(diff.previousCount).toBe(2);
    expect(diff.currentCount).toBe(2);
  });

  it("classifies added, removed, modified, and unchanged tracks deterministically", () => {
    const unchanged = makeTrack({ id: "u", path: "/music/u.mp3", title: "Unchanged" });
    const removed = makeTrack({ id: "r", path: "/music/r.mp3", title: "Removed" });
    const oldMod = makeTrack({ id: "m", path: "/music/m.mp3", title: "Old Title", mtimeMs: 100 });
    const newMod = makeTrack({ id: "m", path: "/music/m.mp3", title: "New Title", mtimeMs: 200 });
    const added = makeTrack({ id: "a", path: "/music/a.mp3", title: "Added" });

    const diff = diffLocalLibraryScans([unchanged, removed, oldMod], [unchanged, newMod, added]);
    expect(diff.hasChanges).toBe(true);
    expect(diff.unchangedCount).toBe(1);
    expect(diff.previousCount).toBe(3);
    expect(diff.currentCount).toBe(3);
    expect(diff.added.map((t) => t.id)).toEqual(["a"]);
    expect(diff.removed.map((t) => t.id)).toEqual(["r"]);
    expect(diff.modified.map((t) => t.title)).toEqual(["New Title"]);
  });

  it("produces an accurate incremental diff across two real directory scans", () => {
    const root = makeTempDir();
    writeMp3File(join(root, "keep.mp3"), { title: "Keep", artist: "Artist" });
    writeMp3File(join(root, "remove.mp3"), { title: "Remove", artist: "Artist" });
    writeMp3File(join(root, "edit.mp3"), { title: "Before", artist: "Artist" });

    const first = scanLocalLibrary(root);

    rmSync(join(root, "remove.mp3"));
    writeMp3File(join(root, "edit.mp3"), { title: "After", artist: "Artist" });
    writeMp3File(join(root, "add.mp3"), { title: "Added", artist: "Artist" });

    const second = scanLocalLibrary(root);
    const diff = diffLocalLibraryScans(first.tracks, second.tracks);

    expect(diff.hasChanges).toBe(true);
    expect(diff.unchangedCount).toBe(1);
    expect(diff.added.map((t) => t.title)).toEqual(["Added"]);
    expect(diff.removed.map((t) => t.title)).toEqual(["Remove"]);
    expect(diff.modified.map((t) => t.title)).toEqual(["After"]);
  });

  it("normalizes NaN, Infinity, and negative scan limits instead of disabling bounds", () => {
    const root = makeTempDir();
    writeMp3File(join(root, "a.mp3"), { title: "A", artist: "Artist" });
    writeMp3File(join(root, "b.mp3"), { title: "B", artist: "Artist" });
    mkdirSync(join(root, "sub"), { recursive: true });
    writeMp3File(join(root, "sub", "c.mp3"), { title: "C", artist: "Artist" });

    const nanResult = scanLocalLibrary(root, { maxDepth: Number.NaN, maxFiles: Number.NaN });
    expect(nanResult.tracks.length).toBe(3);

    const negResult = scanLocalLibrary(root, { maxDepth: -1, maxFiles: -5 });
    expect(negResult.tracks.length).toBe(0);
    expect(negResult.truncated).toBe(true);
  });
});

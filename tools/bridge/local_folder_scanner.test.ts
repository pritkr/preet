import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  MAX_HEADER_ART_BYTES,
  MAX_SCAN_DEPTH,
  MAX_SCAN_FILES,
  SUPPORTED_AUDIO_EXTENSIONS,
  audioMimeTypeForExt,
  computeOpaqueId,
  extractEmbeddedArtwork,
  isPathInsideRoot,
  isSupportedAudioExt,
  parseAudioMetadata,
  parseFilenameFallback,
  parseFlacTags,
  parseId3v2Tags,
  parseMp4Tags,
  scanLocalFolder,
  toLocalAudioTrack,
  validateFolderRoot,
  type EmbeddedArtwork,
  type ParsedAudioTags,
  type ScannedAudioFile,
} from "./local_folder_scanner";
import { isPathWithinRoot } from "./local_library";

// ---------------------------------------------------------------------------
// Synthetic binary fixture builders
// ---------------------------------------------------------------------------

function concat(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const part of parts) total += part.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function ascii(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 0xff;
  return out;
}

function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function utf16le(text: string, withBom = true): Uint8Array {
  const out: number[] = [];
  if (withBom) out.push(0xff, 0xfe);
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    out.push(code & 0xff, (code >> 8) & 0xff);
  }
  return new Uint8Array(out);
}

function u16be(value: number): Uint8Array {
  return new Uint8Array([(value >> 8) & 0xff, value & 0xff]);
}

function u24be(value: number): Uint8Array {
  return new Uint8Array([(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff]);
}

function u32be(value: number): Uint8Array {
  return new Uint8Array([(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff]);
}

function u32le(value: number): Uint8Array {
  return new Uint8Array([value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff]);
}

function u64be(value: bigint): Uint8Array {
  const out = new Uint8Array(8);
  let remaining = value;
  for (let i = 7; i >= 0; i--) {
    out[i] = Number(remaining & 0xffn);
    remaining >>= 8n;
  }
  return out;
}

function synchsafe(value: number): Uint8Array {
  return new Uint8Array([
    (value >> 21) & 0x7f,
    (value >> 14) & 0x7f,
    (value >> 7) & 0x7f,
    value & 0x7f,
  ]);
}

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02, 0x03]);
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);

// ----- ID3v2 -----

function id3Frame(version: 3 | 4, id: string, payload: Uint8Array): Uint8Array {
  const sizeBytes = version === 4 ? synchsafe(payload.length) : u32be(payload.length);
  return concat([ascii(id), sizeBytes, new Uint8Array([0, 0]), payload]);
}

function id3Tag(version: 3 | 4, frames: Uint8Array[], flags = 0): Uint8Array {
  const body = concat(frames);
  return concat([ascii("ID3"), new Uint8Array([version, 0, flags]), synchsafe(body.length), body]);
}

function id3TextUtf8(text: string): Uint8Array {
  return concat([new Uint8Array([3]), utf8(text)]);
}

function id3TextLatin1(text: string): Uint8Array {
  return concat([new Uint8Array([0]), ascii(text)]);
}

function id3TextUtf16LeBom(text: string): Uint8Array {
  return concat([new Uint8Array([1]), utf16le(text, true)]);
}

function id3ApicLatin1(mime: string, description: string, image: Uint8Array): Uint8Array {
  return concat([
    new Uint8Array([0]),
    ascii(mime),
    new Uint8Array([0]),
    new Uint8Array([3]), // front cover
    ascii(description),
    new Uint8Array([0]),
    image,
  ]);
}

function id3ApicUtf16(mime: string, description: string, image: Uint8Array): Uint8Array {
  return concat([
    new Uint8Array([1]),
    ascii(mime),
    new Uint8Array([0]),
    new Uint8Array([3]),
    utf16le(description, true),
    new Uint8Array([0, 0]),
    image,
  ]);
}

function buildId3v24Mp3(): Uint8Array {
  const frames = [
    id3Frame(4, "TIT2", id3TextUtf8("Preet Song")),
    id3Frame(4, "TPE1", id3TextUtf8("Test Artist")),
    id3Frame(4, "TALB", id3TextUtf8("Test Album")),
    id3Frame(4, "TLEN", id3TextUtf8("215000")),
    id3Frame(4, "APIC", id3ApicLatin1("image/png", "cover", PNG_BYTES)),
  ];
  // A few trailing audio bytes so the tag is not the whole file.
  return concat([id3Tag(4, frames), new Uint8Array([0xff, 0xfb, 0x90, 0x00])]);
}

function buildId3v23Mp3(): Uint8Array {
  const frames = [
    id3Frame(3, "TIT2", id3TextUtf16LeBom("Naïve Track")),
    id3Frame(3, "TPE1", id3TextUtf16LeBom("कलाकार")),
    id3Frame(3, "TALB", id3TextLatin1("Old Album")),
    id3Frame(3, "TLEN", id3TextLatin1("180500")),
    id3Frame(3, "APIC", id3ApicUtf16("image/jpg", "front", JPEG_BYTES)),
  ];
  return concat([id3Tag(3, frames), new Uint8Array([0xff, 0xfb, 0x90, 0x00])]);
}

// ----- FLAC -----

function flacBlock(type: number, data: Uint8Array, isLast: boolean): Uint8Array {
  return concat([new Uint8Array([(isLast ? 0x80 : 0) | type]), u24be(data.length), data]);
}

function flacStreamInfo(sampleRate: number, totalSamples: number, channels = 2, bitsPerSample = 16): Uint8Array {
  const data = new Uint8Array(34);
  const packed =
    (BigInt(sampleRate) << 44n) |
    (BigInt(channels - 1) << 41n) |
    (BigInt(bitsPerSample - 1) << 36n) |
    BigInt(totalSamples);
  data.set(u64be(packed), 10);
  return flacBlock(0, data, false);
}

function flacVorbisComment(entries: string[]): Uint8Array {
  const vendor = utf8("preet-test");
  const parts: Uint8Array[] = [u32le(vendor.length), vendor, u32le(entries.length)];
  for (const entry of entries) {
    const bytes = utf8(entry);
    parts.push(u32le(bytes.length), bytes);
  }
  return flacBlock(4, concat(parts), false);
}

function flacPicture(mime: string, image: Uint8Array): Uint8Array {
  const mimeBytes = ascii(mime);
  const payload = concat([
    u32be(3), // front cover
    u32be(mimeBytes.length),
    mimeBytes,
    u32be(0), // empty description
    u32be(1),
    u32be(1),
    u32be(24),
    u32be(0),
    u32be(image.length),
    image,
  ]);
  return flacBlock(6, payload, true);
}

function buildFlac(): Uint8Array {
  return concat([
    ascii("fLaC"),
    flacStreamInfo(44100, 44100 * 180),
    flacVorbisComment(["TITLE=Flac Song", "artist=Flac Artist", "ALBUM=Flac Album"]),
    flacPicture("image/png", PNG_BYTES),
  ]);
}

// ----- MP4 / M4A -----

function box(type: string, payload: Uint8Array): Uint8Array {
  return concat([u32be(8 + payload.length), ascii(type), payload]);
}

function rawBox(typeBytes: Uint8Array, payload: Uint8Array): Uint8Array {
  return concat([u32be(8 + payload.length), typeBytes, payload]);
}

function extendedSizeBox(type: string, payload: Uint8Array): Uint8Array {
  const total = 16 + payload.length;
  return concat([u32be(1), ascii(type), u64be(BigInt(total)), payload]);
}

function zeroSizeBox(type: string, payload: Uint8Array): Uint8Array {
  return concat([u32be(0), ascii(type), payload]);
}

function mp4MvhdV0(timescale: number, duration: number): Uint8Array {
  return box(
    "mvhd",
    concat([
      new Uint8Array([0, 0, 0, 0]),
      u32be(0),
      u32be(0),
      u32be(timescale),
      u32be(duration),
    ]),
  );
}

function mp4MvhdV1(timescale: number, duration: bigint): Uint8Array {
  return box(
    "mvhd",
    concat([
      new Uint8Array([1, 0, 0, 0]),
      u64be(0n),
      u64be(0n),
      u32be(timescale),
      u64be(duration),
    ]),
  );
}

const COPYRIGHT = new Uint8Array([0xa9]);

function mp4Item(name: string, kind: number, value: Uint8Array): Uint8Array {
  const typeBytes = name === "covr" ? ascii("covr") : concat([COPYRIGHT, ascii(name)]);
  const data = box("data", concat([u32be(kind), u32be(0), value]));
  return rawBox(typeBytes, data);
}

function buildM4a(): Uint8Array {
  const ilst = box(
    "ilst",
    concat([
      mp4Item("nam", 1, utf8("M4A Song")),
      mp4Item("ART", 1, utf8("M4A Artist")),
      mp4Item("alb", 1, utf8("M4A Album")),
      mp4Item("covr", 13, JPEG_BYTES),
    ]),
  );
  const meta = box("meta", concat([new Uint8Array([0, 0, 0, 0]), ilst]));
  const udta = box("udta", meta);
  const moov = box("moov", concat([mp4MvhdV0(1000, 123456), udta]));
  const ftyp = box("ftyp", concat([ascii("M4A "), u32be(0), ascii("M4A ")]));
  return concat([ftyp, moov]);
}

// ---------------------------------------------------------------------------
// Temp dir cleanup
// ---------------------------------------------------------------------------

const cleanupDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanupDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of cleanupDirs.splice(0)) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // best-effort cleanup
    }
  }
});

// ---------------------------------------------------------------------------
// Constants & types
// ---------------------------------------------------------------------------

describe("constants", () => {
  test("exports the locked limits", () => {
    expect(SUPPORTED_AUDIO_EXTENSIONS).toEqual([".flac", ".mp3", ".m4a", ".ogg", ".opus", ".wav"]);
    expect(MAX_SCAN_DEPTH).toBe(8);
    expect(MAX_SCAN_FILES).toBe(10_000);
    expect(MAX_HEADER_ART_BYTES).toBe(4 * 1024 * 1024);
  });
});

// ---------------------------------------------------------------------------
// ID3v2 parsers
// ---------------------------------------------------------------------------

describe("parseId3v2Tags", () => {
  test("parses ID3v2.4 UTF-8 text, synchsafe sizes, TLEN and PNG APIC", () => {
    const tags = parseId3v2Tags(buildId3v24Mp3());
    expect(tags.title).toBe("Preet Song");
    expect(tags.artist).toBe("Test Artist");
    expect(tags.album).toBe("Test Album");
    expect(tags.durationSec).toBeCloseTo(215, 5);
    expect(tags.artwork?.mimeType).toBe("image/png");
    expect(Array.from(tags.artwork?.data ?? [])).toEqual(Array.from(PNG_BYTES));
  });

  test("parses ID3v2.3 UTF-16LE BOM text, BE uint32 sizes, TLEN and JPEG APIC", () => {
    const tags = parseId3v2Tags(buildId3v23Mp3());
    expect(tags.title).toBe("Naïve Track");
    expect(tags.artist).toBe("कलाकार");
    expect(tags.album).toBe("Old Album");
    expect(tags.durationSec).toBeCloseTo(180.5, 5);
    expect(tags.artwork?.mimeType).toBe("image/jpeg");
    expect(Array.from(tags.artwork?.data ?? [])).toEqual(Array.from(JPEG_BYTES));
  });

  test("normalizes image/jpg to image/jpeg", () => {
    const tag = id3Tag(3, [id3Frame(3, "APIC", id3ApicLatin1("image/jpg", "", JPEG_BYTES))]);
    const tags = parseId3v2Tags(tag);
    expect(tags.artwork?.mimeType).toBe("image/jpeg");
  });

  test("rejects unsupported APIC mime types", () => {
    const tag = id3Tag(4, [id3Frame(4, "APIC", id3ApicLatin1("image/gif", "", PNG_BYTES))]);
    const tags = parseId3v2Tags(tag);
    expect(tags.artwork).toBeUndefined();
  });

  test("skips extended header when flag bit 0x40 is set (v2.4 and v2.3)", () => {
    // v2.4 extended header: synchsafe size includes its own 4 bytes (minimum 6).
    const v24Body = concat([
      synchsafe(6),
      new Uint8Array([0x01, 0x00]), // flag bytes + flags
      id3Frame(4, "TIT2", id3TextUtf8("Ext V24")),
    ]);
    const v24 = concat([ascii("ID3"), new Uint8Array([4, 0, 0x40]), synchsafe(v24Body.length), v24Body]);
    expect(parseId3v2Tags(v24).title).toBe("Ext V24");

    // v2.3 extended header: uint32 size excludes the 4-byte size field itself.
    const v23Body = concat([
      u32be(6),
      new Uint8Array([0, 0, 0, 0, 0, 0]),
      id3Frame(3, "TIT2", id3TextLatin1("Ext V23")),
    ]);
    const v23 = concat([ascii("ID3"), new Uint8Array([3, 0, 0x40]), synchsafe(v23Body.length), v23Body]);
    expect(parseId3v2Tags(v23).title).toBe("Ext V23");
  });

  test("ignores unsupported ID3v2.2 and missing magic", () => {
    const v22 = concat([ascii("ID3"), new Uint8Array([2, 0, 0]), synchsafe(0)]);
    expect(parseId3v2Tags(v22)).toEqual({});
    expect(parseId3v2Tags(ascii("not an id3 tag"))).toEqual({});
  });
});

// ---------------------------------------------------------------------------
// FLAC parser
// ---------------------------------------------------------------------------

describe("parseFlacTags", () => {
  test("parses STREAMINFO duration, VORBIS_COMMENT (case-insensitive) and PICTURE", () => {
    const tags = parseFlacTags(buildFlac());
    expect(tags.title).toBe("Flac Song");
    expect(tags.artist).toBe("Flac Artist");
    expect(tags.album).toBe("Flac Album");
    expect(tags.durationSec).toBeCloseTo(180, 5);
    expect(tags.artwork?.mimeType).toBe("image/png");
    expect(Array.from(tags.artwork?.data ?? [])).toEqual(Array.from(PNG_BYTES));
  });

  test("rejects bad magic and unsupported picture mime", () => {
    expect(parseFlacTags(ascii("not flac"))).toEqual({});
    const file = concat([
      ascii("fLaC"),
      flacStreamInfo(48000, 48000 * 10),
      flacBlock(4, concat([u32le(0), u32le(1), u32le(10), utf8("TITLE=Only")]), false),
      flacPicture("image/webp", PNG_BYTES),
    ]);
    const tags = parseFlacTags(file);
    expect(tags.title).toBe("Only");
    expect(tags.durationSec).toBeCloseTo(10, 5);
    expect(tags.artwork).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// MP4 / M4A parser
// ---------------------------------------------------------------------------

describe("parseMp4Tags", () => {
  test("parses moov->mvhd and moov->udta->meta->ilst (©nam/©ART/©alb/covr JPEG)", () => {
    const tags = parseMp4Tags(buildM4a());
    expect(tags.title).toBe("M4A Song");
    expect(tags.artist).toBe("M4A Artist");
    expect(tags.album).toBe("M4A Album");
    expect(tags.durationSec).toBeCloseTo(123.456, 5);
    expect(tags.artwork?.mimeType).toBe("image/jpeg");
    expect(Array.from(tags.artwork?.data ?? [])).toEqual(Array.from(JPEG_BYTES));
  });

  test("parses PNG covr and mvhd v1 64-bit duration", () => {
    const ilst = box("ilst", concat([mp4Item("nam", 1, utf8("V1 Song")), mp4Item("covr", 14, PNG_BYTES)]));
    const meta = box("meta", concat([new Uint8Array([0, 0, 0, 0]), ilst]));
    const udta = box("udta", meta);
    const moov = box("moov", concat([mp4MvhdV1(48000, 48000n * 300n), udta]));
    const ftyp = box("ftyp", concat([ascii("isom"), u32be(0)]));
    const tags = parseMp4Tags(concat([ftyp, moov]));
    expect(tags.title).toBe("V1 Song");
    expect(tags.durationSec).toBeCloseTo(300, 5);
    expect(tags.artwork?.mimeType).toBe("image/png");
  });

  test("handles 64-bit extended-size moov and size=0 last box safely", () => {
    const extended = concat([
      box("ftyp", concat([ascii("isom"), u32be(0)])),
      extendedSizeBox("moov", mp4MvhdV0(1000, 5000)),
    ]);
    expect(parseMp4Tags(extended).durationSec).toBeCloseTo(5, 5);

    const zeroSized = concat([
      box("ftyp", concat([ascii("isom"), u32be(0)])),
      zeroSizeBox("moov", mp4MvhdV0(100, 7500)),
    ]);
    expect(parseMp4Tags(zeroSized).durationSec).toBeCloseTo(75, 5);
  });

  test("ignores bogus nested sizes without throwing", () => {
    const bad = concat([
      box("ftyp", concat([ascii("M4A "), u32be(0)])),
      box("moov", concat([u32be(0), ascii("mvhd"), u32be(0xffffffff)])),
      ascii("garbage"),
    ]);
    expect(() => parseMp4Tags(bad)).not.toThrow();
    expect(parseMp4Tags(bad).durationSec).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Truncation / corruption fuzzing
// ---------------------------------------------------------------------------

describe("corrupt and truncated inputs never throw", () => {
  const fixtures: Array<{ name: string; bytes: Uint8Array; parse: (b: Uint8Array) => ParsedAudioTags }> = [
    { name: "id3v2.4", bytes: buildId3v24Mp3(), parse: parseId3v2Tags },
    { name: "id3v2.3", bytes: buildId3v23Mp3(), parse: parseId3v2Tags },
    { name: "flac", bytes: buildFlac(), parse: parseFlacTags },
    { name: "m4a", bytes: buildM4a(), parse: parseMp4Tags },
  ];

  for (const fixture of fixtures) {
    test(`every truncation of ${fixture.name} returns without throwing`, () => {
      for (let len = 0; len <= fixture.bytes.length; len++) {
        const slice = fixture.bytes.slice(0, len);
        let result: ParsedAudioTags | undefined;
        expect(() => {
          result = fixture.parse(slice);
        }).not.toThrow();
        expect(result).toBeDefined();
        expect(typeof result).toBe("object");
      }
    });
  }

  test("empty / zero-byte / garbage / huge declared sizes", () => {
    const garbage = new Uint8Array(512);
    for (let i = 0; i < garbage.length; i++) garbage[i] = (i * 37 + 11) & 0xff;

    const id3Huge = concat([ascii("ID3"), new Uint8Array([4, 0, 0]), synchsafe(0x0fffffff), ascii("TIT2")]);
    const id3HugeFrame = concat([
      ascii("ID3"),
      new Uint8Array([4, 0, 0]),
      synchsafe(20),
      ascii("TIT2"),
      synchsafe(0x0fffffff),
      new Uint8Array([0, 0]),
      utf8("short"),
    ]);
    const flacHuge = concat([ascii("fLaC"), new Uint8Array([0x80]), u24be(0xffffff), ascii("x")]);
    const flacTruncVorbis = concat([
      ascii("fLaC"),
      new Uint8Array([0x84]),
      u24be(10),
      u32le(999),
      ascii("junk"),
    ]);
    const mp4Huge = concat([
      box("ftyp", ascii("M4A ")),
      concat([u32be(0xfffffff0), ascii("moov"), ascii("junk")]),
    ]);
    const mp4ExtendedShort = concat([u32be(1), ascii("moov"), new Uint8Array([0, 0])]);

    const inputs = [
      new Uint8Array(0),
      new Uint8Array(1),
      new Uint8Array([0x49, 0x44]),
      garbage,
      ascii("ID3"),
      id3Huge,
      id3HugeFrame,
      ascii("fLaC"),
      flacHuge,
      flacTruncVorbis,
      ascii("ftyp"),
      mp4Huge,
      mp4ExtendedShort,
    ];
    for (const input of inputs) {
      expect(() => parseId3v2Tags(input)).not.toThrow();
      expect(() => parseFlacTags(input)).not.toThrow();
      expect(() => parseMp4Tags(input)).not.toThrow();
      expect(() => parseAudioMetadata(input, ".mp3")).not.toThrow();
      expect(() => parseAudioMetadata(input, ".flac")).not.toThrow();
      expect(() => parseAudioMetadata(input, ".m4a")).not.toThrow();
    }
  });

  test("parseAudioMetadata dispatches by magic and returns {} for unsupported", () => {
    expect(parseAudioMetadata(buildId3v24Mp3(), ".mp3").title).toBe("Preet Song");
    expect(parseAudioMetadata(buildFlac(), ".flac").title).toBe("Flac Song");
    expect(parseAudioMetadata(buildM4a(), ".m4a").title).toBe("M4A Song");
    expect(parseAudioMetadata(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), ".mp3")).toEqual({});
    expect(parseAudioMetadata(buildId3v24Mp3(), ".wav").title).toBe("Preet Song");
    expect(parseAudioMetadata(buildFlac(), ".ogg").title).toBe("Flac Song");
  });
});

// ---------------------------------------------------------------------------
// Targeted corrupt buffers per format
// ---------------------------------------------------------------------------

describe("corrupt buffers for ID3v2 / FLAC / MP4 parsers", () => {
  test("ID3v2 corrupt headers, frames and APIC payloads never throw", () => {
    const corruptId3Inputs: Uint8Array[] = [
      new Uint8Array(0),
      ascii("ID"),
      ascii("ID3"),
      concat([ascii("ID3"), new Uint8Array([4, 0])]),
      // Declared tag size larger than the buffer still parses available frames.
      concat([ascii("ID3"), new Uint8Array([4, 0, 0]), synchsafe(0x0fffffff), id3Frame(4, "TIT2", id3TextUtf8("Truncated"))]),
      // Zero body size.
      concat([ascii("ID3"), new Uint8Array([4, 0, 0]), synchsafe(0)]),
      // Invalid extended header sizes (zero, too small, far beyond buffer).
      concat([ascii("ID3"), new Uint8Array([4, 0, 0x40]), synchsafe(10), synchsafe(0), new Uint8Array([0, 0])]),
      concat([ascii("ID3"), new Uint8Array([4, 0, 0x40]), synchsafe(10), synchsafe(3), new Uint8Array([0, 0])]),
      concat([ascii("ID3"), new Uint8Array([3, 0, 0x40]), synchsafe(8), u32be(0xfffffff0), new Uint8Array([0, 0])]),
      // Frame with zero size, invalid frame id and oversized declared frame.
      id3Tag(4, [concat([ascii("TIT2"), synchsafe(0), new Uint8Array([0, 0])])]),
      id3Tag(4, [concat([ascii("bad!"), synchsafe(4), new Uint8Array([0, 0]), new Uint8Array([0, 0x41])])]),
      id3Tag(4, [concat([ascii("TIT2"), synchsafe(0x0fffffff), new Uint8Array([0, 0]), utf8("short")])]),
      // Unknown text encoding and non-numeric / zero / negative TLEN.
      id3Tag(4, [id3Frame(4, "TIT2", concat([new Uint8Array([9]), utf8("bad encoding")]))]),
      id3Tag(4, [id3Frame(4, "TLEN", id3TextUtf8("not-a-number"))]),
      id3Tag(4, [id3Frame(4, "TLEN", id3TextUtf8("0"))]),
      id3Tag(4, [id3Frame(4, "TLEN", id3TextUtf8("-1000"))]),
      // Odd-length UTF-16 payload.
      id3Tag(4, [id3Frame(4, "TIT2", concat([new Uint8Array([1]), new Uint8Array([0xff, 0xfe, 0x41])]))]),
      // Truncated APIC variants: no mime NUL, no picture type, no description NUL, no image bytes.
      id3Tag(4, [id3Frame(4, "APIC", new Uint8Array([0]))]),
      id3Tag(4, [id3Frame(4, "APIC", concat([new Uint8Array([0]), ascii("image/png")]))]),
      id3Tag(4, [id3Frame(4, "APIC", concat([new Uint8Array([0]), ascii("image/png"), new Uint8Array([0])]))]),
      id3Tag(4, [id3Frame(4, "APIC", concat([new Uint8Array([0]), ascii("image/png"), new Uint8Array([0, 3])]))]),
      id3Tag(4, [id3Frame(4, "APIC", concat([new Uint8Array([0]), ascii("image/png"), new Uint8Array([0, 3, 0])]))]),
      // UTF-16 APIC description without its 00 00 terminator.
      id3Tag(4, [id3Frame(4, "APIC", concat([new Uint8Array([1]), ascii("image/png"), new Uint8Array([0, 3]), utf16le("desc", true)]))]),
      // Synchsafe size bytes with high bits set.
      concat([ascii("ID3"), new Uint8Array([4, 0, 0]), new Uint8Array([0x80, 0x80, 0x80, 0x80])]),
    ];

    for (const input of corruptId3Inputs) {
      expect(() => parseId3v2Tags(input)).not.toThrow();
      const tags = parseId3v2Tags(input);
      expect(typeof tags).toBe("object");
      if (tags.artwork) {
        expect(tags.artwork.mimeType === "image/png" || tags.artwork.mimeType === "image/jpeg").toBe(true);
        expect(tags.artwork.data.length).toBeGreaterThan(0);
      }
      for (const value of [tags.title, tags.artist, tags.album]) {
        if (value !== undefined) expect(typeof value).toBe("string");
      }
      if (tags.durationSec !== undefined) {
        expect(Number.isFinite(tags.durationSec)).toBe(true);
      }
    }

    // Declared-size overflow should still recover the frame that fits.
    expect(
      parseId3v2Tags(
        concat([ascii("ID3"), new Uint8Array([4, 0, 0]), synchsafe(0x0fffffff), id3Frame(4, "TIT2", id3TextUtf8("Truncated"))]),
      ).title,
    ).toBe("Truncated");
    // Unknown encoding and bad TLEN produce no fields, not garbage.
    expect(parseId3v2Tags(id3Tag(4, [id3Frame(4, "TIT2", concat([new Uint8Array([9]), utf8("bad")]))]))).toEqual({});
    expect(parseId3v2Tags(id3Tag(4, [id3Frame(4, "TLEN", id3TextUtf8("-1000"))]))).toEqual({});
  });

  test("FLAC corrupt metadata blocks and PICTURE payloads never throw", () => {
    const corruptFlacInputs: Uint8Array[] = [
      new Uint8Array(0),
      ascii("fLa"),
      ascii("fLaC"),
      concat([ascii("fLaC"), new Uint8Array([0])]),
      concat([ascii("fLaC"), new Uint8Array([0x80])]),
      // Block length beyond the buffer.
      concat([ascii("fLaC"), new Uint8Array([0x00]), u24be(0xffffff), new Uint8Array([0, 0])]),
      // STREAMINFO too short, all-zero STREAMINFO.
      concat([ascii("fLaC"), flacBlock(0, new Uint8Array(10), true)]),
      concat([ascii("fLaC"), flacBlock(0, new Uint8Array(34), true)]),
      // VORBIS_COMMENT huge vendor length, huge count, huge entry length.
      concat([ascii("fLaC"), new Uint8Array([0x84]), u24be(8), u32le(0xffffffff), ascii("junk")]),
      concat([ascii("fLaC"), new Uint8Array([0x84]), u24be(12), u32le(0), u32le(0xffffffff), ascii("TITLE")]),
      concat([ascii("fLaC"), new Uint8Array([0x84]), u24be(20), u32le(0), u32le(2), u32le(0xffffff), ascii("TITLE=x")]),
      // Entries with empty key / missing "=" / invalid UTF-8.
      concat([ascii("fLaC"), new Uint8Array([0x84]), u24be(25), u32le(0), u32le(2), u32le(4), ascii("=bad"), u32le(5), ascii("NOEQX")]),
      concat([ascii("fLaC"), new Uint8Array([0x84]), u24be(17), u32le(0), u32le(1), u32le(6), ascii("TITLE="), new Uint8Array([0xff, 0xfe, 0xfd])]),
      // Truncated PICTURE fields.
      concat([ascii("fLaC"), new Uint8Array([0x86]), u24be(2), new Uint8Array([0, 0])]),
      concat([ascii("fLaC"), new Uint8Array([0x86]), u24be(8), u32be(3), u32be(0xffffffff)]),
      concat([ascii("fLaC"), flacBlock(6, concat([u32be(3), u32be(9), ascii("image/png")]), true)]),
      concat([ascii("fLaC"), flacBlock(6, concat([u32be(3), u32be(9), ascii("image/png"), u32be(0xffffff)]), true)]),
      concat([ascii("fLaC"), flacBlock(6, concat([u32be(3), u32be(9), ascii("image/png"), u32be(0), u32be(0)]), true)]),
      concat([ascii("fLaC"), flacBlock(6, concat([u32be(3), u32be(9), ascii("image/png"), u32be(0), u32be(1), u32be(1), u32be(24), u32be(0)]), true)]),
      concat([ascii("fLaC"), flacBlock(6, concat([u32be(3), u32be(9), ascii("image/png"), u32be(0), u32be(1), u32be(1), u32be(24), u32be(0), u32be(0), PNG_BYTES]), true)]),
      // Declared picture data length far larger than the remaining block.
      concat([ascii("fLaC"), flacBlock(6, concat([u32be(3), u32be(9), ascii("image/png"), u32be(0), u32be(1), u32be(1), u32be(24), u32be(0), u32be(0xffffff), PNG_BYTES]), true)]),
      // Unknown block type followed by a valid comment; last-block flag stops early.
      concat([ascii("fLaC"), flacBlock(127, ascii("junk"), false), flacBlock(4, concat([u32le(0), u32le(1), u32le(11), utf8("TITLE=After")]), true)]),
      concat([ascii("fLaC"), flacBlock(2, ascii("last"), true), flacVorbisComment(["TITLE=Ignored"])]),
    ];

    for (const input of corruptFlacInputs) {
      expect(() => parseFlacTags(input)).not.toThrow();
      const tags = parseFlacTags(input);
      expect(typeof tags).toBe("object");
      if (tags.artwork) {
        expect(tags.artwork.mimeType === "image/png" || tags.artwork.mimeType === "image/jpeg").toBe(true);
        expect(tags.artwork.data.length).toBeGreaterThan(0);
        expect(tags.artwork.data.length).toBeLessThanOrEqual(PNG_BYTES.length);
      }
      if (tags.durationSec !== undefined) expect(Number.isFinite(tags.durationSec)).toBe(true);
    }

    // Last-block flag prevents later metadata blocks from being parsed.
    expect(
      parseFlacTags(concat([ascii("fLaC"), flacBlock(2, ascii("last"), true), flacVorbisComment(["TITLE=Ignored"])])),
    ).toEqual({});
  });

  test("MP4 corrupt boxes, box sizes and metadata atoms never throw", () => {
    const malformedIlst = box(
      "ilst",
      concat([
        // covr with kind 0 (ignored), empty data (ignored), truncated data box.
        rawBox(ascii("covr"), box("data", concat([u32be(0), u32be(0), PNG_BYTES]))),
        rawBox(ascii("covr"), box("data", concat([u32be(13), u32be(0)]))),
        rawBox(ascii("covr"), concat([u32be(4), ascii("data")])),
        // Text items with wrong kind, empty value and invalid UTF-8.
        mp4Item("nam", 0, utf8("Ignored kind")),
        mp4Item("nam", 1, new Uint8Array(0)),
        rawBox(concat([COPYRIGHT, ascii("ART")]), box("data", concat([u32be(1), u32be(0), new Uint8Array([0xff, 0xfe, 0xfd])]))),
        // Unknown 4-char item type.
        rawBox(ascii("junk"), new Uint8Array()),
      ]),
    );
    const malformedMoov = box(
      "moov",
      concat([
        mp4MvhdV0(1000, 1234),
        box("udta", box("meta", concat([new Uint8Array(4), malformedIlst]))),
      ]),
    );

    const corruptMp4Inputs: Uint8Array[] = [
      new Uint8Array(0),
      ascii("ftyp"),
      concat([ascii("ftyp"), new Uint8Array([0, 0])]),
      box("ftyp", ascii("M4A ")),
      // Box size smaller than its header.
      concat([u32be(4), ascii("moov"), new Uint8Array([0, 0])]),
      concat([u32be(7), ascii("moov")]),
      // Extended size truncated or smaller than 16.
      concat([u32be(1), ascii("moov"), new Uint8Array([0, 0])]),
      concat([u32be(1), ascii("moov"), u64be(8n), new Uint8Array([0, 0])]),
      // Size 0 consumes the remainder safely.
      concat([u32be(0), ascii("moov"), ascii("junk")]),
      // Huge box size is clamped to the buffer.
      concat([u32be(0xffffffff), ascii("moov"), mp4MvhdV0(1000, 5000)]),
      // Truncated mvhd variants, unsupported version, zero timescale/duration.
      concat([box("moov", concat([u32be(0), ascii("mvhd"), u32be(0)])), ascii("garbage")]),
      box("moov", box("mvhd", new Uint8Array(8))),
      box("moov", box("mvhd", concat([new Uint8Array([2, 0, 0, 0]), new Uint8Array(40)]))),
      box("moov", box("mvhd", concat([new Uint8Array([0, 0, 0, 0]), u32be(0), u32be(0), u32be(0), u32be(100)]))),
      box("moov", box("mvhd", concat([new Uint8Array([0, 0, 0, 0]), u32be(0), u32be(0), u32be(1000), u32be(0)]))),
      box("moov", box("mvhd", concat([new Uint8Array([1, 0, 0, 0]), u64be(0n), u64be(0n), u32be(1000)]))),
      box("moov", box("mvhd", concat([new Uint8Array([1, 0, 0, 0]), u64be(0n), u64be(0n), u32be(0), u64be(500n)]))),
      // 64-bit duration beyond Number.MAX_SAFE_INTEGER.
      box("moov", box("mvhd", concat([new Uint8Array([1, 0, 0, 0]), u64be(0n), u64be(0n), u32be(1000), u64be((1n << 56n) + 5n)]))),
      // Malformed meta / ilst / data atoms.
      box("moov", box("meta", new Uint8Array([0, 0]))),
      box("moov", box("meta", concat([new Uint8Array(4), u32be(4), ascii("ilst")]))),
      box("moov", box("ilst", new Uint8Array(0))),
      malformedMoov,
    ];

    for (const input of corruptMp4Inputs) {
      expect(() => parseMp4Tags(input)).not.toThrow();
      const tags = parseMp4Tags(input);
      expect(typeof tags).toBe("object");
      expect(() => parseAudioMetadata(input, ".m4a")).not.toThrow();
      if (tags.artwork) {
        expect(tags.artwork.mimeType === "image/png" || tags.artwork.mimeType === "image/jpeg").toBe(true);
        expect(tags.artwork.data.length).toBeGreaterThan(0);
      }
      if (tags.durationSec !== undefined) expect(Number.isFinite(tags.durationSec)).toBe(true);
    }

    // Malformed ilst items must not leak bogus tags or artwork.
    const parsed = parseMp4Tags(malformedMoov);
    expect(parsed.artwork).toBeUndefined();
    expect(parsed.title).toBeUndefined();
    expect(parsed.artist).not.toBe("Ignored kind");
    expect(parsed.durationSec).toBeCloseTo(1.234, 5);
  });

  test("deterministic byte-mutation fuzzing never throws for any parser", () => {
    const fixtures = [
      { bytes: buildId3v24Mp3(), parse: parseId3v2Tags },
      { bytes: buildId3v23Mp3(), parse: parseId3v2Tags },
      { bytes: buildFlac(), parse: parseFlacTags },
      { bytes: buildM4a(), parse: parseMp4Tags },
    ];
    let seed = 0x12345678;
    const nextByte = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed >>> 24;
    };

    for (const fixture of fixtures) {
      for (let iteration = 0; iteration < 150; iteration++) {
        const mutated = fixture.bytes.slice();
        const flips = 1 + (nextByte() % 6);
        for (let f = 0; f < flips; f++) {
          const index = nextByte() % mutated.length;
          mutated[index] = (mutated[index]! ^ (1 + (nextByte() % 255))) & 0xff;
        }
        expect(() => fixture.parse(mutated)).not.toThrow();
        expect(typeof fixture.parse(mutated)).toBe("object");
      }
    }

    for (let len = 0; len <= 64; len++) {
      const random = new Uint8Array(len);
      for (let i = 0; i < len; i++) random[i] = nextByte();
      expect(() => parseId3v2Tags(random)).not.toThrow();
      expect(() => parseFlacTags(random)).not.toThrow();
      expect(() => parseMp4Tags(random)).not.toThrow();
      expect(() => parseAudioMetadata(random, ".mp3")).not.toThrow();
    }
  });

  test("parseAudioMetadata tolerates odd extension values", () => {
    expect(parseAudioMetadata(buildM4a(), ".mp4").title).toBe("M4A Song");
    expect(parseAudioMetadata(new Uint8Array([1, 2, 3]), "  .MP3  ")).toEqual({});
    expect(parseAudioMetadata(new Uint8Array([1, 2, 3]), "")).toEqual({});
    expect(parseAudioMetadata(new Uint8Array([1, 2, 3]), null as unknown as string)).toEqual({});
    expect(parseAudioMetadata(null as unknown as Uint8Array, ".mp3")).toEqual({});
  });
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

describe("computeOpaqueId", () => {
  test("returns 24 lowercase hex chars, deterministic and path-sensitive", () => {
    const a = computeOpaqueId("/music/a.mp3");
    const b = computeOpaqueId("/music/a.mp3");
    const c = computeOpaqueId("/music/b.mp3");
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toMatch(/^[0-9a-f]{24}$/);
  });
});

describe("audioMimeTypeForExt", () => {
  test("maps supported extensions to audio mime types", () => {
    expect(audioMimeTypeForExt(".mp3")).toBe("audio/mpeg");
    expect(audioMimeTypeForExt("flac")).toBe("audio/flac");
    expect(audioMimeTypeForExt(".M4A")).toBe("audio/mp4");
    expect(audioMimeTypeForExt(".ogg")).toBe("audio/ogg");
    expect(audioMimeTypeForExt(".opus")).toBe("audio/ogg");
    expect(audioMimeTypeForExt(".wav")).toBe("audio/wav");
    expect(audioMimeTypeForExt(".xyz")).toBe("application/octet-stream");
  });
});

describe("isSupportedAudioExt", () => {
  test("accepts supported extensions case-insensitively", () => {
    expect(isSupportedAudioExt("song.mp3")).toBe(true);
    expect(isSupportedAudioExt("SONG.FLAC")).toBe(true);
    expect(isSupportedAudioExt("dir/sub/Track.M4a")).toBe(true);
    expect(isSupportedAudioExt("dir\\sub\\Track.opus")).toBe(true);
    expect(isSupportedAudioExt("./dir/track.wav")).toBe(true);
    for (const ext of SUPPORTED_AUDIO_EXTENSIONS) {
      expect(isSupportedAudioExt(`track${ext}`)).toBe(true);
    }
  });

  test("rejects hidden files/dirs, dot segments, NUL bytes, empty stems and other ext", () => {
    expect(isSupportedAudioExt(".mp3")).toBe(false);
    expect(isSupportedAudioExt(".hidden.mp3")).toBe(false);
    expect(isSupportedAudioExt("dir/.hidden/a.mp3")).toBe(false);
    expect(isSupportedAudioExt("dir/../a.mp3")).toBe(false);
    expect(isSupportedAudioExt("../a.mp3")).toBe(false);
    expect(isSupportedAudioExt("a\u0000.mp3")).toBe(false);
    expect(isSupportedAudioExt("song.txt")).toBe(false);
    expect(isSupportedAudioExt("song.mp3/")).toBe(false);
    expect(isSupportedAudioExt("")).toBe(false);
    expect(isSupportedAudioExt("mp3")).toBe(false);
  });
});

describe("parseFilenameFallback", () => {
  test("splits Artist - Title.ext on the first \" - \"", () => {
    expect(parseFilenameFallback("/music/Artist - Title.mp3")).toEqual({ artist: "Artist", title: "Title" });
    expect(parseFilenameFallback("Artist - Title - Remix.flac")).toEqual({
      artist: "Artist",
      title: "Title - Remix",
    });
    expect(parseFilenameFallback("dir/sub/A - B.m4a")).toEqual({ artist: "A", title: "B" });
  });

  test("falls back to Unknown Artist and filename stem", () => {
    expect(parseFilenameFallback("Solo.flac")).toEqual({ artist: "Unknown Artist", title: "Solo" });
    expect(parseFilenameFallback("/music/No Separator.mp3")).toEqual({
      artist: "Unknown Artist",
      title: "No Separator",
    });
    expect(parseFilenameFallback(" - Weird.mp3")).toEqual({ artist: "Unknown Artist", title: "- Weird" });
  });
});

describe("isPathInsideRoot", () => {
  test("requires a separator boundary at the root prefix", () => {
    expect(isPathInsideRoot("/music/a.mp3", "/music")).toBe(true);
    expect(isPathInsideRoot("/music/sub/a.mp3", "/music")).toBe(true);
    expect(isPathInsideRoot("/music", "/music")).toBe(true);
    expect(isPathInsideRoot("/music/a.mp3", "/music/")).toBe(true);
  });

  test("rejects sibling prefixes and unrelated paths", () => {
    expect(isPathInsideRoot("/music-evil/a.mp3", "/music")).toBe(false);
    expect(isPathInsideRoot("/music2/a.mp3", "/music")).toBe(false);
    expect(isPathInsideRoot("/other/a.mp3", "/music")).toBe(false);
    expect(isPathInsideRoot("/music", "/music/sub")).toBe(false);
    expect(isPathInsideRoot("", "/music")).toBe(false);
    expect(isPathInsideRoot("/music/a\u0000.mp3", "/music")).toBe(false);
  });

  test("normalizes dot segments and rejects traversal escapes", () => {
    expect(isPathInsideRoot("/music/./a.mp3", "/music")).toBe(true);
    expect(isPathInsideRoot("/music/sub/../a.mp3", "/music")).toBe(true);
    expect(isPathInsideRoot("/music/../music/a.mp3", "/music")).toBe(true);
    expect(isPathInsideRoot("/music/../music-evil/a.mp3", "/music")).toBe(false);
    expect(isPathInsideRoot("/music/sub/../../etc/passwd", "/music")).toBe(false);
    expect(isPathInsideRoot("/music/..", "/music")).toBe(false);
    expect(isPathInsideRoot("/music/sub/a.mp3", "/music/sub")).toBe(true);
    expect(isPathInsideRoot("/music", "/")).toBe(true);
  });

  test("filesystem root contains absolute paths", () => {
    expect(isPathInsideRoot("/anything/a.mp3", "/")).toBe(true);
    expect(isPathInsideRoot("/", "/")).toBe(true);
  });
});

describe("isPathWithinRoot (local_library)", () => {
  test("accepts exact root and nested children", () => {
    expect(isPathWithinRoot("/tmp/music", "/tmp/music")).toBe(true);
    expect(isPathWithinRoot("/tmp/music/song.mp3", "/tmp/music")).toBe(true);
    expect(isPathWithinRoot("/tmp/music/album/song.mp3", "/tmp/music")).toBe(true);
    expect(isPathWithinRoot("/tmp/music/song.mp3", "/tmp/music/")).toBe(true);
  });

  test("rejects sibling prefix attacks", () => {
    expect(isPathWithinRoot("/tmp/music-evil/song.mp3", "/tmp/music")).toBe(false);
    expect(isPathWithinRoot("/tmp/music-evil", "/tmp/music")).toBe(false);
    expect(isPathWithinRoot("/tmp/music2/song.mp3", "/tmp/music")).toBe(false);
    expect(isPathWithinRoot("/tmp/music.mp3", "/tmp/music")).toBe(false);
    expect(isPathWithinRoot("/tmp/musicsong.mp3", "/tmp/music")).toBe(false);
    expect(isPathWithinRoot("/tmp/other/song.mp3", "/tmp/music")).toBe(false);
    expect(isPathWithinRoot("/tmp", "/tmp/music")).toBe(false);
    expect(isPathWithinRoot("/tmp/music/song.mp3", "/tmp/music/sub")).toBe(false);
  });

  test("rejects .. traversal escapes and normalizes safe dot segments", () => {
    expect(isPathWithinRoot("/tmp/music/../music-evil/song.mp3", "/tmp/music")).toBe(false);
    expect(isPathWithinRoot("/tmp/music/sub/../../outside", "/tmp/music")).toBe(false);
    expect(isPathWithinRoot("/tmp/music/../../etc/passwd", "/tmp/music")).toBe(false);
    expect(isPathWithinRoot("/tmp/music/..", "/tmp/music")).toBe(false);
    expect(isPathWithinRoot("/tmp/music/sub/../song.mp3", "/tmp/music")).toBe(true);
    expect(isPathWithinRoot("/tmp/music/./song.mp3", "/tmp/music")).toBe(true);
  });
});

describe("validateFolderRoot", () => {
  test("accepts an existing directory and returns realpath + label", async () => {
    const dir = makeTempDir("preet-root-");
    const nested = join(dir, "Music Library");
    mkdirSync(nested);
    const result = await validateFolderRoot(nested);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.label).toBe("Music Library");
      expect(result.realPath.endsWith("Music Library")).toBe(true);
    }
  });

  test("rejects empty, control, NUL, missing, non-directory and filesystem root", async () => {
    const dir = makeTempDir("preet-root-");
    const file = join(dir, "file.mp3");
    writeFileSync(file, new Uint8Array([1, 2, 3]));

    const cases: Array<[string, 400 | 403]> = [
      ["", 400],
      ["   ", 400],
      ["/tmp/bad\u0000path", 400],
      ["/tmp/bad\u0007path", 400],
      [join(dir, "missing"), 400],
      [file, 400],
      ["/", 403],
    ];
    for (const [input, status] of cases) {
      const result = await validateFolderRoot(input);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.status).toBe(status);
    }
  });
});

// ---------------------------------------------------------------------------
// Real temp folder scan
// ---------------------------------------------------------------------------

function buildScanTree(): { root: string; outside: string; m4aBytes: Uint8Array; flacBytes: Uint8Array } {
  const base = makeTempDir("preet-scan-");
  const root = join(base, "library");
  const outside = join(base, "outside");
  mkdirSync(root);
  mkdirSync(outside);
  mkdirSync(join(root, "sub"));
  mkdirSync(join(root, "sub", "deep"));
  mkdirSync(join(root, ".hiddenDir"));

  const id3Bytes = buildId3v24Mp3();
  const flacBytes = buildFlac();
  const m4aBytes = buildM4a();

  writeFileSync(join(root, "a.mp3"), id3Bytes);
  writeFileSync(join(root, "sub", "b.flac"), flacBytes);
  writeFileSync(join(root, "sub", "deep", "c.m4a"), m4aBytes);
  writeFileSync(join(root, "Artist - Song.mp3"), id3Bytes);
  writeFileSync(join(root, ".hidden.mp3"), id3Bytes);
  writeFileSync(join(root, ".hiddenDir", "hidden.mp3"), id3Bytes);
  writeFileSync(join(root, "notes.txt"), ascii("not audio"));

  // Symlink escaping the root (file and directory) must be ignored.
  writeFileSync(join(outside, "evil.mp3"), id3Bytes);
  mkdirSync(join(outside, "evil-dir"));
  writeFileSync(join(outside, "evil-dir", "evil2.mp3"), id3Bytes);
  symlinkSync(join(outside, "evil.mp3"), join(root, "link-escape.mp3"));
  symlinkSync(join(outside, "evil-dir"), join(root, "escape-dir"));
  // Symlink inside root pointing at an existing track: deduped by canonical id.
  symlinkSync(join(root, "a.mp3"), join(root, "link-inside.mp3"));
  // Symlink cycle back to root must not loop.
  symlinkSync(root, join(root, "sub", "loop"));

  return { root, outside, m4aBytes, flacBytes };
}

describe("scanLocalFolder", () => {
  test("scans nested dirs, skips hidden entries and rejects symlink escapes/cycles", async () => {
    const { root } = buildScanTree();
    const result = await scanLocalFolder("folder-1", root);

    expect(result.scanned).toBe(4);
    expect(result.added).toBe(4);
    expect(result.updated).toBe(0);
    expect(result.removed).toBe(0);

    const relPaths = result.tracks.map((t) => t.relPath).sort();
    expect(relPaths).toEqual(["Artist - Song.mp3", "a.mp3", "sub/b.flac", "sub/deep/c.m4a"]);

    const rootReal = realpathSync(root);
    for (const track of result.tracks) {
      expect(track.folderId).toBe("folder-1");
      expect(track.id).toMatch(/^[0-9a-f]{24}$/);
      expect(track.absPath.startsWith(rootReal)).toBe(true);
      expect(track.relPath.includes(".hidden")).toBe(false);
      expect(track.relPath.includes("evil")).toBe(false);
    }

    const mp3 = result.tracks.find((t) => t.relPath === "a.mp3")!;
    expect(mp3.ext).toBe(".mp3");
    expect(mp3.mimeType).toBe("audio/mpeg");
    expect(mp3.sizeBytes).toBeGreaterThan(0);
    expect(mp3.tags.title).toBe("Preet Song");
    expect(mp3.tags.artwork?.mimeType).toBe("image/png");

    const flac = result.tracks.find((t) => t.relPath === "sub/b.flac")!;
    expect(flac.mimeType).toBe("audio/flac");
    expect(flac.tags.title).toBe("Flac Song");
    expect(flac.tags.durationSec).toBeCloseTo(180, 5);

    const m4a = result.tracks.find((t) => t.relPath === "sub/deep/c.m4a")!;
    expect(m4a.mimeType).toBe("audio/mp4");
    expect(m4a.tags.title).toBe("M4A Song");

    const fallback = result.tracks.find((t) => t.relPath === "Artist - Song.mp3")!;
    expect(fallback.tags.title).toBe("Preet Song");
  });

  test("respects maxDepth and maxFiles options", async () => {
    const { root } = buildScanTree();

    const shallow = await scanLocalFolder("folder-1", root, undefined, { maxDepth: 1 });
    expect(shallow.tracks.map((t) => t.relPath).sort()).toEqual([
      "Artist - Song.mp3",
      "a.mp3",
      "sub/b.flac",
    ]);

    const limited = await scanLocalFolder("folder-1", root, undefined, { maxFiles: 2 });
    expect(limited.scanned).toBe(2);
    expect(limited.tracks.length).toBe(2);

    const zero = await scanLocalFolder("folder-1", root, undefined, { maxFiles: 0 });
    expect(zero.scanned).toBe(0);
  });

  test("incremental rescan reuses tags, reports added/updated/removed accurately", async () => {
    const { root } = buildScanTree();
    const first = await scanLocalFolder("folder-1", root);
    const previous = new Map<string, ScannedAudioFile>();
    for (const track of first.tracks) previous.set(track.absPath, track);

    // Unchanged rescan: nothing re-read, tags object identity preserved.
    const second = await scanLocalFolder("folder-1", root, previous);
    expect(second.scanned).toBe(4);
    expect(second.added).toBe(0);
    expect(second.updated).toBe(0);
    expect(second.removed).toBe(0);
    for (const track of second.tracks) {
      const before = previous.get(track.absPath)!;
      expect(track.tags).toBe(before.tags);
    }

    // Modify b.flac (new content/size/mtime), delete c.m4a, add d.mp3.
    writeFileSync(
      join(root, "sub", "b.flac"),
      concat([
        ascii("fLaC"),
        flacStreamInfo(44100, 44100 * 60),
        flacVorbisComment(["TITLE=Updated Flac"]),
      ]),
    );
    const future = new Date(Date.now() + 60_000);
    utimesSync(join(root, "sub", "b.flac"), future, future);
    unlinkSync(join(root, "sub", "deep", "c.m4a"));
    writeFileSync(join(root, "d.mp3"), buildId3v24Mp3());

    const third = await scanLocalFolder("folder-1", root, previous);
    expect(third.scanned).toBe(4);
    expect(third.added).toBe(1);
    expect(third.updated).toBe(1);
    expect(third.removed).toBe(1);
    expect(third.tracks.map((t) => t.relPath).sort()).toEqual([
      "Artist - Song.mp3",
      "a.mp3",
      "d.mp3",
      "sub/b.flac",
    ]);
    const updatedFlac = third.tracks.find((t) => t.relPath === "sub/b.flac")!;
    expect(updatedFlac.tags.title).toBe("Updated Flac");
    expect(updatedFlac.tags.durationSec).toBeCloseTo(60, 5);
    expect(updatedFlac.tags.artwork).toBeUndefined();

    // Reuse updated map for a fourth unchanged scan.
    const next = new Map<string, ScannedAudioFile>();
    for (const track of third.tracks) next.set(track.absPath, track);
    const fourth = await scanLocalFolder("folder-1", root, next);
    expect(fourth.added).toBe(0);
    expect(fourth.updated).toBe(0);
    expect(fourth.removed).toBe(0);
    expect(fourth.scanned).toBe(4);
  });

  test("invalid root resolves to an empty result rather than throwing", async () => {
    const result = await scanLocalFolder("folder-x", "/definitely/not/a/real/path/for/preet");
    expect(result.scanned).toBe(0);
    expect(result.added).toBe(0);
    expect(result.updated).toBe(0);
    expect(result.removed).toBe(0);
    expect(result.tracks).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Artwork extraction & public track projection
// ---------------------------------------------------------------------------

describe("extractEmbeddedArtwork", () => {
  test("returns embedded art for files inside root and null otherwise", async () => {
    const { root, outside } = buildScanTree();
    const art: EmbeddedArtwork | null = await extractEmbeddedArtwork(join(root, "a.mp3"), root);
    expect(art).not.toBeNull();
    expect(art?.mimeType).toBe("image/png");
    expect(Array.from(art?.data ?? [])).toEqual(Array.from(PNG_BYTES));

    // Escaping symlink resolves outside root -> null.
    expect(await extractEmbeddedArtwork(join(root, "link-escape.mp3"), root)).toBeNull();
    // Outside file with a path outside root -> null.
    expect(await extractEmbeddedArtwork(join(outside, "evil.mp3"), root)).toBeNull();
    // Missing file -> null.
    expect(await extractEmbeddedArtwork(join(root, "missing.mp3"), root)).toBeNull();
    // No artwork -> null.
    writeFileSync(join(root, "plain.mp3"), ascii("not really audio"));
    expect(await extractEmbeddedArtwork(join(root, "plain.mp3"), root)).toBeNull();
  });
});

describe("toLocalAudioTrack", () => {
  test("never exposes absPath or relPath and builds stream/art URLs", () => {
    const id = computeOpaqueId("/library/a.mp3");
    const file: ScannedAudioFile = {
      id,
      folderId: "folder-1",
      absPath: "/library/a.mp3",
      relPath: "a.mp3",
      ext: ".mp3",
      sizeBytes: 1234,
      mtimeMs: 5678,
      mimeType: "audio/mpeg",
      tags: {
        title: "Tag Title",
        artist: "Tag Artist",
        album: "Tag Album",
        durationSec: 200,
        artwork: { mimeType: "image/png", data: PNG_BYTES },
      },
    };
    const track = toLocalAudioTrack(file);
    expect(track.id).toBe(id);
    expect(track.folderId).toBe("folder-1");
    expect(track.source).toBe("local");
    expect(track.title).toBe("Tag Title");
    expect(track.artist).toBe("Tag Artist");
    expect(track.album).toBe("Tag Album");
    expect(track.durationSec).toBe(200);
    expect(track.ext).toBe(".mp3");
    expect(track.sizeBytes).toBe(1234);
    expect(track.mtimeMs).toBe(5678);
    expect(track.mimeType).toBe("audio/mpeg");
    expect(track.hasArtwork).toBe(true);
    expect(track.artworkUrl).toBe(`/local/tracks/${id}/art`);
    expect(track.streamUrl).toBe(`/local/tracks/${id}/stream`);
    expect("absPath" in track).toBe(false);
    expect("relPath" in track).toBe(false);
    const serialized = JSON.stringify(track);
    expect(serialized.includes("/library")).toBe(false);
    expect(serialized.includes("a.mp3")).toBe(false);
  });

  test("uses filename fallback for missing tags and omits artworkUrl when no art", () => {
    const file: ScannedAudioFile = {
      id: "abcabcabcabcabcabcabcabc",
      folderId: "folder-2",
      absPath: "/library/sub/Artist - Song.flac",
      relPath: "sub/Artist - Song.flac",
      ext: ".flac",
      sizeBytes: 10,
      mtimeMs: 20,
      mimeType: "audio/flac",
      tags: {},
    };
    const track = toLocalAudioTrack(file);
    expect(track.title).toBe("Song");
    expect(track.artist).toBe("Artist");
    expect(track.album).toBeUndefined();
    expect(track.durationSec).toBeUndefined();
    expect(track.hasArtwork).toBe(false);
    expect(track.artworkUrl).toBeUndefined();
    expect(track.streamUrl).toBe("/local/tracks/abcabcabcabcabcabcabcabc/stream");
  });
});

// ---------------------------------------------------------------------------
// Security hardening: symlink escapes, .. traversal and NUL-byte paths
// ---------------------------------------------------------------------------

describe("symlink and traversal path security", () => {
  test("symlink chains and escaping directory symlinks are never scanned or read", async () => {
    const base = makeTempDir("preet-symlink-");
    const root = join(base, "library");
    const outside = join(base, "outside");
    mkdirSync(root);
    mkdirSync(join(outside, "nested"), { recursive: true });
    mkdirSync(join(root, "sub"));
    writeFileSync(join(outside, "secret.mp3"), buildId3v24Mp3());
    writeFileSync(join(outside, "nested", "deep.mp3"), buildId3v24Mp3());
    writeFileSync(join(root, "real.mp3"), buildId3v24Mp3());
    writeFileSync(join(root, "sub", "inside.mp3"), buildId3v24Mp3());

    // Direct file escape, chained file escape and dangling symlink.
    symlinkSync(join(outside, "secret.mp3"), join(root, "escape.mp3"));
    symlinkSync(join(root, "escape.mp3"), join(root, "escape-chain.mp3"));
    symlinkSync(join(root, "sub", "escape.mp3"), join(root, "escape-via-sub.mp3"));
    symlinkSync(join(outside, "missing.mp3"), join(root, "dangling.mp3"));
    // Directory escape directly and via an intermediate symlink, plus parent escape.
    symlinkSync(join(outside, "nested"), join(root, "escape-dir"));
    symlinkSync(join(root, "escape-dir"), join(root, "chain-dir"));
    symlinkSync(base, join(root, "parent-dir"));
    symlinkSync(join(root, "sub"), join(root, "sub-alias"));

    const result = await scanLocalFolder("folder-sec", root);
    expect(result.tracks.map((t) => t.relPath).sort()).toEqual([
      "real.mp3",
      "sub/inside.mp3",
    ]);
    const ids = new Set(result.tracks.map((t) => t.id));
    expect(ids.size).toBe(2);
    for (const track of result.tracks) {
      expect(track.relPath.includes("escape")).toBe(false);
      expect(track.relPath.includes("dangling")).toBe(false);
      expect(track.relPath.includes("parent-dir")).toBe(false);
      expect(track.absPath.startsWith(realpathSync(root))).toBe(true);
    }

    // Artwork extraction resolves real paths and refuses every escaping link.
    expect(await extractEmbeddedArtwork(join(root, "escape.mp3"), root)).toBeNull();
    expect(await extractEmbeddedArtwork(join(root, "escape-chain.mp3"), root)).toBeNull();
    expect(await extractEmbeddedArtwork(join(root, "escape-via-sub.mp3"), root)).toBeNull();
    expect(await extractEmbeddedArtwork(join(root, "escape-dir", "deep.mp3"), root)).toBeNull();
    expect(await extractEmbeddedArtwork(join(root, "chain-dir", "deep.mp3"), root)).toBeNull();
    expect(await extractEmbeddedArtwork(join(root, "parent-dir", "outside", "secret.mp3"), root)).toBeNull();
    expect(await extractEmbeddedArtwork(join(root, "nested-link.mp3"), root)).toBeNull();
    // A symlink whose real target stays inside the root is still readable.
    symlinkSync(join(root, "real.mp3"), join(root, "inside-link.mp3"));
    expect(await extractEmbeddedArtwork(join(root, "inside-link.mp3"), root)).not.toBeNull();
  });

  test(".. traversal in root paths is normalized and never widens the scan", async () => {
    const base = makeTempDir("preet-traversal-");
    const root = join(base, "library");
    const outside = join(base, "outside");
    mkdirSync(join(root, "sub"), { recursive: true });
    mkdirSync(outside);
    writeFileSync(join(root, "ok.mp3"), buildId3v24Mp3());
    writeFileSync(join(outside, "evil.mp3"), buildId3v24Mp3());
    // A directory symlink inside the root that uses a traversal target.
    symlinkSync(join(root, "sub", "..", "..", "outside"), join(root, "escape-rel"));

    const viaDotDot = join(root, "sub", "..");
    const scanned = await scanLocalFolder("folder-trav", viaDotDot);
    expect(scanned.tracks.map((t) => t.relPath)).toEqual(["ok.mp3"]);
    expect(scanned.tracks[0]!.absPath.startsWith(realpathSync(root))).toBe(true);
    expect(await extractEmbeddedArtwork(join(root, "escape-rel", "evil.mp3"), root)).toBeNull();
    expect(await extractEmbeddedArtwork(join(root, "sub", "..", "ok.mp3"), root)).not.toBeNull();

    const validated = await validateFolderRoot(viaDotDot);
    expect(validated.ok).toBe(true);
    if (validated.ok) {
      expect(validated.realPath).toBe(realpathSync(root));
      expect(validated.label).toBe("library");
    }
    // Traversal that resolves up to the filesystem root is still forbidden.
    expect((await validateFolderRoot("/..")).ok).toBe(false);
    expect((await validateFolderRoot("/./..")).ok).toBe(false);
    const rootParent = await validateFolderRoot("/..");
    if (!rootParent.ok) expect(rootParent.status).toBe(403);

    // Parent traversal outside a root prefix never matches containment.
    expect(isPathInsideRoot("/music/sub/../../outside/a.mp3", "/music")).toBe(false);
    expect(isPathInsideRoot("/music/../music/a.mp3", "/music")).toBe(true);
    expect(isPathInsideRoot("/music/..\\evil.mp3", "/music")).toBe(false);
    expect(isPathInsideRoot("../outside/a.mp3", "/music")).toBe(false);
    expect(isPathWithinRoot("/tmp/music/../music-evil/a.mp3", "/tmp/music")).toBe(false);
  });

  test("NUL bytes in paths are rejected or return safe empty/null results", async () => {
    const base = makeTempDir("preet-nul-");
    const root = join(base, "library");
    mkdirSync(root);
    writeFileSync(join(root, "a.mp3"), buildId3v24Mp3());

    // Root validation refuses embedded, trailing and lone NUL bytes with 400.
    for (const bad of [`${root}\u0000`, `${root}\u0000/sub`, "\u0000", `${root}/a.mp3\u0000.mp3`]) {
      const result = await validateFolderRoot(bad);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.status).toBe(400);
    }

    // Scanning a NUL-tainted root yields an empty result instead of throwing.
    const nulScan = await scanLocalFolder("folder-nul", `${root}\u0000`);
    expect(nulScan.scanned).toBe(0);
    expect(nulScan.tracks).toEqual([]);

    // Artwork extraction refuses NUL bytes on either argument.
    expect(await extractEmbeddedArtwork(`${root}/a.mp3\u0000`, root)).toBeNull();
    expect(await extractEmbeddedArtwork(join(root, "a.mp3"), `${root}\u0000`)).toBeNull();
    expect(await extractEmbeddedArtwork("\u0000", "\u0000")).toBeNull();
    expect(await extractEmbeddedArtwork(join(root, "a.mp3"), root)).not.toBeNull();

    // Containment checks reject NUL bytes on both sides.
    expect(isPathInsideRoot("/music/a\u0000.mp3", "/music")).toBe(false);
    expect(isPathInsideRoot("/music/a.mp3", "/music\u0000")).toBe(false);
    expect(isPathInsideRoot("\u0000", "/music")).toBe(false);
    expect(isPathInsideRoot("/music/a.mp3", "\u0000")).toBe(false);
    expect(isSupportedAudioExt("dir\u0000/a.mp3")).toBe(false);
    expect(isSupportedAudioExt("a.mp3\u0000")).toBe(false);
  });
});

describe("extended corrupt ID3/FLAC/MP4 fuzz", () => {
  test("seeded random and structured corrupt buffers never throw and keep tag types valid", () => {
    let seed = 0x9e3779b9;
    const nextByte = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed >>> 24;
    };
    const randomBytes = (maxLen: number): Uint8Array => {
      const length = nextByte() % (maxLen + 1);
      const out = new Uint8Array(length);
      for (let i = 0; i < length; i++) out[i] = nextByte();
      return out;
    };
    const assertValidTags = (tags: ParsedAudioTags): void => {
      expect(typeof tags).toBe("object");
      for (const value of [tags.title, tags.artist, tags.album]) {
        if (value !== undefined) expect(typeof value).toBe("string");
      }
      if (tags.durationSec !== undefined) {
        expect(Number.isFinite(tags.durationSec)).toBe(true);
        expect(tags.durationSec).toBeGreaterThanOrEqual(0);
      }
      if (tags.artwork !== undefined) {
        expect(tags.artwork.mimeType === "image/png" || tags.artwork.mimeType === "image/jpeg").toBe(true);
        expect(tags.artwork.data.length).toBeGreaterThan(0);
      }
    };

    const parsers: Array<{ name: string; parse: (b: Uint8Array) => ParsedAudioTags }> = [
      { name: "id3", parse: parseId3v2Tags },
      { name: "flac", parse: parseFlacTags },
      { name: "mp4", parse: parseMp4Tags },
    ];
    const magics: Record<string, Uint8Array[]> = {
      id3: [ascii("ID3"), concat([ascii("ID3"), new Uint8Array([4, 0, 0]), synchsafe(64)])],
      flac: [ascii("fLaC"), concat([ascii("fLaC"), new Uint8Array([0x84]), u24be(32)])],
      mp4: [ascii("ftyp"), concat([u32be(24), ascii("ftyp"), ascii("M4A "), u32be(0), ascii("moov")])],
    };

    for (const { name, parse } of parsers) {
      for (const magic of magics[name]!) {
        for (let iteration = 0; iteration < 200; iteration++) {
          const tail = randomBytes(256);
          const input = concat([magic, tail]);
          // Random single-byte corruption on top of the structured prefix.
          if (input.length > 0) {
            const mutateCount = 1 + (nextByte() % 4);
            for (let m = 0; m < mutateCount; m++) {
              const index = nextByte() % input.length;
              input[index] = nextByte();
            }
          }
          let result: ParsedAudioTags | undefined;
          expect(() => {
            result = parse(input);
          }).not.toThrow();
          assertValidTags(result!);
        }
      }
    }

    // Truncation and byte flips of every valid fixture remain total functions.
    const fixtures = [buildId3v24Mp3(), buildId3v23Mp3(), buildFlac(), buildM4a()];
    for (const fixture of fixtures) {
      for (let len = 0; len <= fixture.length; len += Math.max(1, Math.floor(fixture.length / 64))) {
        const slice = fixture.slice(0, len);
        for (const { parse } of parsers) {
          expect(() => assertValidTags(parse(slice))).not.toThrow();
        }
      }
      for (let iteration = 0; iteration < 100; iteration++) {
        const mutated = fixture.slice();
        const flips = 1 + (nextByte() % 8);
        for (let f = 0; f < flips; f++) {
          const index = nextByte() % mutated.length;
          mutated[index] = (mutated[index]! ^ (1 + (nextByte() % 255))) & 0xff;
        }
        for (const { parse } of parsers) {
          expect(() => assertValidTags(parse(mutated))).not.toThrow();
        }
      }
    }
  });
});

// Keep linter honest about unused fixture helper.
void readFileSync;
void u16be;
void existsSync;

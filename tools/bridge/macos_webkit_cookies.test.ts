import { afterEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  findMacOsWebKitCookieStores,
  parseBinaryCookiesBuffer,
  readMacOsWebKitYouTubeCookies,
} from "./macos_webkit_cookies";

const MAGIC_COOK = 0x636f6f6b;
const APPLE_EPOCH_OFFSET_SEC = 978307200;
const COOKIE_HEADER_BYTES = 48;
const encoder = new TextEncoder();

type CookieStringKey = "domain" | "name" | "path" | "value";

interface SyntheticCookie {
  domain: string;
  name: string;
  value: string;
  path?: string;
  flags?: number;
  expiresApple?: number;
  /** Test-only overrides for malformed-buffer coverage. */
  offsets?: Partial<Record<CookieStringKey, number>>;
}

type SyntheticPage = readonly SyntheticCookie[];

function buildCookieRecord(cookie: SyntheticCookie): Uint8Array {
  const domainBytes = encoder.encode(cookie.domain);
  const nameBytes = encoder.encode(cookie.name);
  const pathBytes = encoder.encode(cookie.path ?? "/");
  const valueBytes = encoder.encode(cookie.value);

  const naturalDomainOffset = COOKIE_HEADER_BYTES;
  const naturalNameOffset = naturalDomainOffset + domainBytes.length + 1;
  const naturalPathOffset = naturalNameOffset + nameBytes.length + 1;
  const naturalValueOffset = naturalPathOffset + pathBytes.length + 1;

  const stringsLength =
    domainBytes.length + 1 + nameBytes.length + 1 + pathBytes.length + 1 + valueBytes.length + 1;
  const record = new Uint8Array(COOKIE_HEADER_BYTES + stringsLength);

  let cursor = COOKIE_HEADER_BYTES;
  for (const bytes of [domainBytes, nameBytes, pathBytes, valueBytes]) {
    record.set(bytes, cursor);
    cursor += bytes.length;
    record[cursor] = 0;
    cursor += 1;
  }

  const view = new DataView(record.buffer);
  view.setUint32(0, record.length, true);
  view.setUint32(8, cookie.flags ?? 0, true);
  view.setUint32(16, cookie.offsets?.domain ?? naturalDomainOffset, true);
  view.setUint32(20, cookie.offsets?.name ?? naturalNameOffset, true);
  view.setUint32(24, cookie.offsets?.path ?? naturalPathOffset, true);
  view.setUint32(28, cookie.offsets?.value ?? naturalValueOffset, true);
  view.setFloat64(40, cookie.expiresApple ?? 0, true);
  return record;
}

function buildPage(cookies: SyntheticPage): Uint8Array {
  const records = cookies.map((cookie) => buildCookieRecord(cookie));
  let totalLength = 8 + cookies.length * 4;
  for (const record of records) totalLength += record.length;

  const page = new Uint8Array(totalLength);
  const view = new DataView(page.buffer);
  view.setUint32(0, 0x00000100, false);
  view.setUint32(4, cookies.length, true);

  let cursor = 8 + cookies.length * 4;
  for (let i = 0; i < records.length; i += 1) {
    const record = records[i]!;
    view.setUint32(8 + i * 4, cursor, true);
    page.set(record, cursor);
    cursor += record.length;
  }
  return page;
}

function frameCookiePages(pages: readonly Uint8Array[]): Uint8Array {
  let totalLength = 8 + pages.length * 4;
  for (const page of pages) totalLength += page.length;

  const buffer = new Uint8Array(totalLength);
  const view = new DataView(buffer.buffer);
  view.setUint32(0, MAGIC_COOK, false);
  view.setUint32(4, pages.length, false);

  let cursor = 8 + pages.length * 4;
  for (let i = 0; i < pages.length; i += 1) {
    const page = pages[i]!;
    view.setUint32(8 + i * 4, page.length, false);
    buffer.set(page, cursor);
    cursor += page.length;
  }
  return buffer;
}

function buildSyntheticBinaryCookies(pages: readonly SyntheticPage[]): Uint8Array {
  return frameCookiePages(pages.map((page) => buildPage(page)));
}

function expectControlledError(run: () => unknown): void {
  try {
    run();
  } catch (error) {
    expect(error instanceof Error).toBe(true);
    expect(error instanceof RangeError).toBe(false);
    return;
  }
  throw new Error("expected parser to throw a controlled Error");
}

describe("parseBinaryCookiesBuffer", () => {
  it("parses big-endian page tables, little-endian records across pages, and CoreFoundation expiry", () => {
    const buffer = buildSyntheticBinaryCookies([
      [
        {
          domain: "youtube.com",
          name: "SAPISID",
          value: "synthetic-sapisid",
          path: "/",
          flags: (1 << 0) | (1 << 2),
          expiresApple: 1234.9,
        },
        {
          domain: ".music.youtube.com",
          name: "SID",
          value: "synthetic-sid",
          path: "/music",
          flags: 0,
          expiresApple: 0,
        },
      ],
      [
        {
          domain: "accounts.google.com",
          name: "__Secure-3PSID",
          value: "synthetic-psid",
          path: "/",
          flags: 1 << 0,
          expiresApple: -10,
        },
      ],
    ]);

    const cookies = parseBinaryCookiesBuffer(buffer);
    expect(cookies).toHaveLength(3);
    expect(cookies[0]).toMatchObject({
      domain: ".youtube.com",
      path: "/",
      name: "SAPISID",
      value: "synthetic-sapisid",
      secure: true,
      httpOnly: true,
      expires: 1234 + APPLE_EPOCH_OFFSET_SEC,
    });
    expect(cookies[1]).toMatchObject({
      domain: ".music.youtube.com",
      path: "/music",
      name: "SID",
      value: "synthetic-sid",
      secure: false,
      httpOnly: false,
    });
    expect("expires" in cookies[1]!).toBe(false);
    expect(cookies[2]).toMatchObject({
      domain: ".accounts.google.com",
      path: "/",
      name: "__Secure-3PSID",
      value: "synthetic-psid",
      secure: true,
      httpOnly: false,
    });
    expect("expires" in cookies[2]!).toBe(false);
  });

  it("omits expires for zero, negative, and NaN CoreFoundation expiries", () => {
    const buffer = buildSyntheticBinaryCookies([
      [
        { domain: "youtube.com", name: "ZERO", value: "v-zero", expiresApple: 0 },
        { domain: "youtube.com", name: "NEGATIVE", value: "v-negative", expiresApple: -1 },
        { domain: "youtube.com", name: "NAN", value: "v-nan", expiresApple: Number.NaN },
        { domain: "youtube.com", name: "POSITIVE", value: "v-positive", expiresApple: 2000.9 },
      ],
    ]);

    const cookies = parseBinaryCookiesBuffer(buffer);
    expect(cookies).toHaveLength(4);
    const byName = new Map(cookies.map((cookie) => [cookie.name, cookie]));
    for (const name of ["ZERO", "NEGATIVE", "NAN"]) {
      const cookie = byName.get(name);
      expect(cookie).toBeDefined();
      expect(cookie!.expires).toBeUndefined();
      expect("expires" in cookie!).toBe(false);
    }
    expect(byName.get("POSITIVE")!.expires).toBe(2000 + APPLE_EPOCH_OFFSET_SEC);
  });

  it("extracts Secure and HttpOnly flags", () => {
    const buffer = buildSyntheticBinaryCookies([
      [
        { domain: "youtube.com", name: "NONE", value: "v", flags: 0 },
        { domain: "youtube.com", name: "SECURE", value: "v", flags: 1 << 0 },
        { domain: "youtube.com", name: "HTTPONLY", value: "v", flags: 1 << 2 },
        { domain: "youtube.com", name: "BOTH", value: "v", flags: (1 << 0) | (1 << 2) },
      ],
    ]);

    const cookies = parseBinaryCookiesBuffer(buffer);
    expect(cookies).toHaveLength(4);
    const byName = new Map(cookies.map((cookie) => [cookie.name, cookie]));

    expect(byName.get("NONE")).toMatchObject({ secure: false, httpOnly: false });
    expect(byName.get("SECURE")).toMatchObject({ secure: true, httpOnly: false });
    expect(byName.get("HTTPONLY")).toMatchObject({ secure: false, httpOnly: true });
    expect(byName.get("BOTH")).toMatchObject({ secure: true, httpOnly: true });
  });

  it("accepts only allowlisted domains and normalizes them with a leading dot", () => {
    const accepted = [
      "youtube.com",
      ".music.youtube.com",
      "google.com",
      "accounts.google.com",
      "googleusercontent.com",
      "ggpht.com",
    ];
    const rejected = ["evil.com", "notyoutube.com", "youtube.com.evil.com", ""];

    const buffer = buildSyntheticBinaryCookies([
      [
        ...accepted.map((domain, index) => ({
          domain,
          name: `ACCEPT_${index}`,
          value: `value-${index}`,
        })),
        ...rejected.map((domain, index) => ({
          domain,
          name: `REJECT_${index}`,
          value: `value-${index}`,
        })),
      ],
    ]);

    const cookies = parseBinaryCookiesBuffer(buffer);
    expect(cookies.map((cookie) => cookie.name)).toEqual(accepted.map((_, index) => `ACCEPT_${index}`));
    expect(cookies.map((cookie) => cookie.domain)).toEqual([
      ".youtube.com",
      ".music.youtube.com",
      ".google.com",
      ".accounts.google.com",
      ".googleusercontent.com",
      ".ggpht.com",
    ]);
  });

  it("deduplicates normalized domain+path+name while keeping distinct paths or names", () => {
    const buffer = buildSyntheticBinaryCookies([
      [
        { domain: "youtube.com", name: "DUP", value: "first", path: "/" },
        { domain: ".youtube.com", name: "DUP", value: "second", path: "/" },
        { domain: "youtube.com", name: "DUP", value: "third", path: "/music" },
        { domain: "youtube.com", name: "OTHER", value: "fourth", path: "/" },
      ],
      [{ domain: ".YOUTUBE.COM", name: "DUP", value: "fifth", path: "/" }],
    ]);

    const cookies = parseBinaryCookiesBuffer(buffer);
    expect(cookies).toHaveLength(3);
    expect(cookies[0]).toMatchObject({
      domain: ".youtube.com",
      path: "/",
      name: "DUP",
      value: "first",
    });
    expect(cookies[1]).toMatchObject({
      domain: ".youtube.com",
      path: "/music",
      name: "DUP",
      value: "third",
    });
    expect(cookies[2]).toMatchObject({
      domain: ".youtube.com",
      path: "/",
      name: "OTHER",
      value: "fourth",
    });
  });

  it("returns [] for an empty buffer or a truncated header (<8 bytes)", () => {
    expect(parseBinaryCookiesBuffer(new Uint8Array(0))).toEqual([]);
    expect(parseBinaryCookiesBuffer(new Uint8Array([0x63, 0x6f, 0x6f]))).toEqual([]);
    expect(parseBinaryCookiesBuffer(new Uint8Array(7))).toEqual([]);
  });

  it("throws a controlled Error for invalid magic", () => {
    const buffer = new Uint8Array(8);
    const view = new DataView(buffer.buffer);
    view.setUint32(0, 0xdeadbeef, false);
    view.setUint32(4, 0, false);
    expectControlledError(() => parseBinaryCookiesBuffer(buffer));
  });

  it("throws a controlled Error for a truncated page table", () => {
    const buffer = new Uint8Array(12);
    const view = new DataView(buffer.buffer);
    view.setUint32(0, MAGIC_COOK, false);
    view.setUint32(4, 2, false);
    view.setUint32(8, 8, false);
    expectControlledError(() => parseBinaryCookiesBuffer(buffer));
  });

  it("throws a controlled Error for an oversized page count", () => {
    const pageCount = 10_001;
    const buffer = new Uint8Array(8 + pageCount * 4);
    const view = new DataView(buffer.buffer);
    view.setUint32(0, MAGIC_COOK, false);
    view.setUint32(4, pageCount, false);
    expectControlledError(() => parseBinaryCookiesBuffer(buffer));
  });

  it("skips pages with an oversized cookie count", () => {
    const page = new Uint8Array(8);
    const pageView = new DataView(page.buffer);
    pageView.setUint32(0, 0x00000100, false);
    pageView.setUint32(4, 100_001, true);
    expect(parseBinaryCookiesBuffer(frameCookiePages([page]))).toEqual([]);
  });

  it("skips truncated cookie records and out-of-page record offsets", () => {
    const truncatedPage = new Uint8Array(16);
    const truncatedView = new DataView(truncatedPage.buffer);
    truncatedView.setUint32(0, 0x00000100, false);
    truncatedView.setUint32(4, 1, true);
    truncatedView.setUint32(8, 12, true);
    expect(parseBinaryCookiesBuffer(frameCookiePages([truncatedPage]))).toEqual([]);

    const wildOffsetPage = new Uint8Array(12);
    const wildView = new DataView(wildOffsetPage.buffer);
    wildView.setUint32(0, 0x00000100, false);
    wildView.setUint32(4, 1, true);
    wildView.setUint32(8, 9_999, true);
    expect(parseBinaryCookiesBuffer(frameCookiePages([wildOffsetPage]))).toEqual([]);
  });

  it("returns [] for out-of-bounds string offsets without throwing", () => {
    const buffer = buildSyntheticBinaryCookies([
      [
        { domain: "youtube.com", name: "BAD_DOMAIN", value: "v", offsets: { domain: 9000 } },
        { domain: "youtube.com", name: "BAD_NAME", value: "v", offsets: { name: 9000 } },
        { domain: "youtube.com", name: "BAD_PATH", value: "v", offsets: { path: 9000 } },
        { domain: "youtube.com", name: "BAD_VALUE", value: "v", offsets: { value: 9000 } },
      ],
    ]);
    expect(() => parseBinaryCookiesBuffer(buffer)).not.toThrow(RangeError);
    expect(parseBinaryCookiesBuffer(buffer)).toEqual([]);
  });

  it("safely handles a pageStart past the end of the buffer", () => {
    const buffer = new Uint8Array(20);
    const view = new DataView(buffer.buffer);
    view.setUint32(0, MAGIC_COOK, false);
    view.setUint32(4, 2, false);
    view.setUint32(8, 1000, false);
    view.setUint32(12, 8, false);
    expect(parseBinaryCookiesBuffer(buffer)).toEqual([]);
  });

  it("skips records with an empty name or empty value", () => {
    const buffer = buildSyntheticBinaryCookies([
      [
        { domain: "youtube.com", name: "", value: "value-without-name" },
        { domain: "youtube.com", name: "NAME_WITHOUT_VALUE", value: "" },
        { domain: "youtube.com", name: "GOOD", value: "kept" },
      ],
    ]);
    const cookies = parseBinaryCookiesBuffer(buffer);
    expect(cookies).toHaveLength(1);
    expect(cookies[0]).toMatchObject({ domain: ".youtube.com", name: "GOOD", value: "kept" });
  });
});

const tempHomes: string[] = [];
afterEach(() => {
  for (const dir of tempHomes.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeTempHome(): string {
  const home = mkdtempSync(join(tmpdir(), "preet-binarycookies-"));
  tempHomes.push(home);
  return home;
}

function writeStore(home: string, filename: string, bytes: Uint8Array, mtimeSec: number): string {
  const dir = join(home, "Library", "HTTPStorages");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, filename);
  writeFileSync(path, bytes);
  utimesSync(path, mtimeSec, mtimeSec);
  return path;
}

function youtubeAuthStore(value: string): Uint8Array {
  return buildSyntheticBinaryCookies([
    [
      { domain: "youtube.com", name: "SAPISID", value: `${value}-sapisid`, flags: 1 << 0 },
      { domain: "youtube.com", name: "SID", value: `${value}-sid`, flags: (1 << 0) | (1 << 2) },
    ],
  ]);
}

describe("macOS WebKit cookie store safety", () => {
  it("returns no candidates for a missing Library/HTTPStorages directory", () => {
    const home = makeTempHome();
    expect(findMacOsWebKitCookieStores(home)).toEqual([]);
  });

  it("discovers only Preet/NSH binarycookies, ignores unrelated files, and sorts newest first", () => {
    if (process.platform !== "darwin") {
      expect(findMacOsWebKitCookieStores(makeTempHome())).toEqual([]);
      return;
    }
    const home = makeTempHome();
    const oldest = writeStore(home, "dev.preet.music.binarycookies", new Uint8Array([1]), 1_000);
    const middle = writeStore(home, "com.example.preet.binarycookies", new Uint8Array([2]), 2_000);
    const newest = writeStore(home, "nsh-cookies.binarycookies", new Uint8Array([3]), 4_000);
    const nshHost = writeStore(home, "nsh-macos-host.binarycookies", new Uint8Array([4]), 3_000);
    writeStore(home, "unrelated.binarycookies", new Uint8Array([5]), 9_000);
    writeStore(home, "preet-empty.binarycookies", new Uint8Array(0), 8_000);
    writeStore(home, "other.binarycookies", new Uint8Array([6]), 7_000);
    mkdirSync(join(home, "Library", "HTTPStorages", "preet-dir.binarycookies"), { recursive: true });

    const candidates = findMacOsWebKitCookieStores(home);
    expect(candidates.map((candidate) => candidate.path)).toEqual([newest, nshHost, middle, oldest]);
    for (const candidate of candidates) {
      expect(candidate.path.startsWith(join(home, "Library", "HTTPStorages"))).toBe(true);
      expect(candidate.path.endsWith(".binarycookies")).toBe(true);
      expect(candidate.size).toBeGreaterThan(0);
    }
  });

  it("skips malformed and auth-incomplete stores and returns the first complete valid store", () => {
    if (process.platform !== "darwin") {
      expect(readMacOsWebKitYouTubeCookies(makeTempHome())).toEqual({ sourcePath: null, cookies: [] });
      return;
    }
    const home = makeTempHome();
    writeStore(home, "dev.preet.music.binarycookies", new Uint8Array([0xde, 0xad, 0xbe, 0xef]), 5_000);
    writeStore(
      home,
      "nsh-partial.binarycookies",
      buildSyntheticBinaryCookies([
        [{ domain: "youtube.com", name: "SAPISID", value: "only-sapisid" }],
      ]),
      4_000,
    );
    const valid = writeStore(home, "nsh-macos-host.binarycookies", youtubeAuthStore("valid"), 3_000);
    writeStore(home, "nsh-older.binarycookies", youtubeAuthStore("older"), 1_000);

    const found = readMacOsWebKitYouTubeCookies(home);
    expect(found.sourcePath).toBe(valid);
    expect(found.cookies.map((cookie) => cookie.name)).toEqual(["SAPISID", "SID"]);
    expect(found.cookies.every((cookie) => cookie.domain === ".youtube.com")).toBe(true);
  });

  it("returns an empty result without throwing when every candidate is malformed or missing auth", () => {
    if (process.platform !== "darwin") {
      expect(readMacOsWebKitYouTubeCookies(makeTempHome())).toEqual({ sourcePath: null, cookies: [] });
      return;
    }
    const home = makeTempHome();
    writeStore(home, "dev.preet.music.binarycookies", new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), 3_000);
    writeStore(
      home,
      "nsh-macos-host.binarycookies",
      buildSyntheticBinaryCookies([
        [{ domain: "evil.com", name: "SAPISID", value: "not-allowed" }],
      ]),
      2_000,
    );

    expect(() => readMacOsWebKitYouTubeCookies(home)).not.toThrow();
    expect(readMacOsWebKitYouTubeCookies(home)).toEqual({ sourcePath: null, cookies: [] });
  });

  it("never writes raw cookie values to console output", () => {
    const home = makeTempHome();
    const secret = "synthetic-super-secret-sapisid-value";
    if (process.platform === "darwin") {
      writeStore(home, "dev.preet.music.binarycookies", youtubeAuthStore(secret), 2_000);
    }

    const calls: string[] = [];
    const capture = (...args: unknown[]) => {
      calls.push(args.map((value) => String(value)).join(" "));
    };
    const original = {
      log: console.log,
      info: console.info,
      warn: console.warn,
      error: console.error,
      debug: console.debug,
    };
    console.log = capture as typeof console.log;
    console.info = capture as typeof console.info;
    console.warn = capture as typeof console.warn;
    console.error = capture as typeof console.error;
    console.debug = capture as typeof console.debug;
    try {
      readMacOsWebKitYouTubeCookies(home);
      readMacOsWebKitYouTubeCookies(home);
    } finally {
      Object.assign(console, original);
    }

    expect(calls.join("\n")).not.toContain(secret);
    expect(calls.join("\n")).not.toContain("sapisid");
  });

  it("skips cookie records containing CR/LF/control characters or pointing into the page header table", () => {
    const withControlChars = buildSyntheticBinaryCookies([
      [
        { domain: "youtube.com", name: "BAD_DOMAIN\r\n", value: "v" },
        { domain: "\tyoutube.com", name: "TAB_DOMAIN", value: "v" },
        { domain: "youtube.com", name: "BAD\r\nNAME", value: "v" },
        { domain: "youtube.com", name: "BAD_VALUE", value: "a\nb" },
        { domain: "youtube.com", name: "BAD_PATH", value: "v", path: "/a\tb" },
        { domain: "youtube.com", name: "VALID", value: "kept", path: "/" },
      ],
    ]);
    const parsed = parseBinaryCookiesBuffer(withControlChars);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({ domain: ".youtube.com", name: "VALID", value: "kept" });

    // Record offset pointing inside the 12-byte page header/offset table (relOffset = 4 < 12).
    const page = new Uint8Array(64);
    const pageView = new DataView(page.buffer);
    pageView.setUint32(0, 0x00000100, false);
    pageView.setUint32(4, 1, true);
    pageView.setUint32(8, 4, true);
    expect(parseBinaryCookiesBuffer(frameCookiePages([page]))).toEqual([]);
  });

  it("ignores symlinked .binarycookies files during store discovery", () => {
    if (process.platform !== "darwin") {
      expect(findMacOsWebKitCookieStores(makeTempHome())).toEqual([]);
      return;
    }
    const home = makeTempHome();
    const realTarget = join(home, "outside.binarycookies");
    writeFileSync(realTarget, youtubeAuthStore("symlink-target"));
    const httpDir = join(home, "Library", "HTTPStorages");
    mkdirSync(httpDir, { recursive: true });
    symlinkSync(realTarget, join(httpDir, "dev.preet.music.binarycookies"));

    expect(findMacOsWebKitCookieStores(home)).toEqual([]);
    expect(readMacOsWebKitYouTubeCookies(home)).toEqual({ sourcePath: null, cookies: [] });
  });

  it("omits astronomical non-safe-integer expiry timestamps and safely handles non-Uint8Array input", () => {
    const buf = buildSyntheticBinaryCookies([
      [{ domain: "youtube.com", name: "HUGE_EXP", value: "abc", expirySec: 1e300 }],
    ]);
    const parsed = parseBinaryCookiesBuffer(buf);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.expires).toBeUndefined();
    expect(parseBinaryCookiesBuffer(null as unknown as Uint8Array)).toEqual([]);
  });
});

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createCipheriv, createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildCookieHeader,
  buildPersonalizedAuthContext,
  buildSapisidHashHeader,
  DEFAULT_ORIGIN,
  extractBrowserSessionCookies,
  isAllowedCookieDomain,
  isOAuthTokenExpired,
  loadVault,
  MAX_PAYLOAD_BYTES,
  parseCookies,
  pollDeviceCodeToken,
  redactAuthError,
  refreshOAuthToken,
  REPO_ROOT,
  requestDeviceCode,
  saveVault,
  verifyAccountMenu,
  wipeVault,
  type AuthVaultData,
  type CookieKind,
  type StoredCookie,
} from "./auth_vault";

const NOW = 1_760_000_000;
const FUTURE = NOW + 86_400;
const PAST = NOW - 60;

let tempDir: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), "preet-auth-vault-test-"));
});

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe("parseCookies", () => {
  test("parses Netscape cookie text including #HttpOnly_ and ignores expired", () => {
    const netscape = [
      "# Netscape HTTP Cookie File",
      "",
      `.youtube.com\tTRUE\t/\tTRUE\t${FUTURE}\t__Secure-3PAPISID\tsapisid-live-value`,
      `#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t${FUTURE}\t__Secure-3PSID\tpsid-live-value`,
      `.google.com\tTRUE\t/\tTRUE\t0\tSID\tsession-sid-value`,
      `.youtube.com\tTRUE\t/\tTRUE\t${PAST}\tSTALE\tstale-value`,
    ].join("\n");

    const cookies = parseCookies("netscape_file", netscape, { nowSec: NOW });
    expect(cookies.length).toBe(3);
    expect(cookies.find((c) => c.name === "__Secure-3PAPISID")?.value).toBe("sapisid-live-value");
    expect(cookies.find((c) => c.name === "__Secure-3PSID")?.value).toBe("psid-live-value");
    expect(cookies.find((c) => c.name === "SID")?.expires).toBeUndefined();
    expect(cookies.find((c) => c.name === "STALE")).toBeUndefined();
  });

  test("reads Netscape cookie file outside repo and rejects symlink & in-repo paths", () => {
    const filePath = join(tempDir, "cookies.txt");
    writeFileSync(
      filePath,
      `.youtube.com\tTRUE\t/\tTRUE\t${FUTURE}\tSAPISID\tfile-sapisid-123\n`,
      "utf8",
    );

    const cookies = parseCookies("netscape_file", filePath, { nowSec: NOW });
    expect(cookies.length).toBe(1);
    expect(cookies[0].value).toBe("file-sapisid-123");

    const symlinkPath = join(tempDir, "cookies-link.txt");
    symlinkSync(filePath, symlinkPath);
    expect(() => parseCookies("netscape_file", symlinkPath, { nowSec: NOW })).toThrow(/symlink/i);

    const inRepoPath = join(REPO_ROOT, "cookies.txt");
    expect(() => parseCookies("netscape_file", inRepoPath, { nowSec: NOW })).toThrow(
      /repository root/i,
    );
  });

  test("parses raw Cookie header and rejects CRLF/control characters", () => {
    const cookies = parseCookies("raw_cookie", "Cookie: SAPISID=abc123; HSID=xyz789;", {
      nowSec: NOW,
    });
    expect(cookies.length).toBe(2);
    expect(cookies[0].domain).toBe("youtube.com");
    expect(cookies[0].includeSubdomains).toBe(true);
    expect(cookies[0].secure).toBe(true);

    expect(() => parseCookies("raw_cookie", "SAPISID=abc\r\nX-Injected: 1")).toThrow(
      /control characters/i,
    );
    expect(() => parseCookies("raw_cookie", "BAD NAME=value")).toThrow(/invalid cookie name/i);
  });

  test("parses browser JSON export and ignores expired cookies", () => {
    const json = JSON.stringify([
      {
        domain: ".youtube.com",
        name: "__Secure-3PAPISID",
        value: "json-api-sid",
        expirationDate: FUTURE,
      },
      {
        domain: "music.youtube.com",
        hostOnly: true,
        path: "/youtubei",
        secure: true,
        expires: FUTURE,
        name: "PREF",
        value: "f1=50000000",
      },
      {
        domain: ".googlevideo.com",
        name: "EXPIRED",
        value: "nope",
        expirationDate: PAST,
      },
    ]);

    const cookies = parseCookies("json", json, { nowSec: NOW });
    expect(cookies.length).toBe(2);
    const pref = cookies.find((c) => c.name === "PREF");
    expect(pref?.includeSubdomains).toBe(false);
    expect(pref?.path).toBe("/youtubei");
    expect(cookies.find((c) => c.name === "EXPIRED")).toBeUndefined();
  });

  test("rejects disallowed domains and oversized payloads (> 1 MiB)", () => {
    expect(() =>
      parseCookies(
        "json",
        JSON.stringify([{ domain: "evil.example.com", name: "SID", value: "x" }]),
        { nowSec: NOW },
      ),
    ).toThrow(/disallowed/i);

    expect(() =>
      parseCookies(
        "netscape_file",
        `notyoutube.com\tTRUE\t/\tTRUE\t${FUTURE}\tSID\tx`,
        { nowSec: NOW },
      ),
    ).toThrow(/disallowed/i);

    expect(() =>
      parseCookies(
        "netscape_file",
        `youtube.com.evil.com\tTRUE\t/\tTRUE\t${FUTURE}\tSID\tx`,
        { nowSec: NOW },
      ),
    ).toThrow(/disallowed/i);

    const huge = `SAPISID=${"a".repeat(MAX_PAYLOAD_BYTES + 1)}`;
    expect(() => parseCookies("raw_cookie", huge)).toThrow(/1 MiB/i);
  });

  test("regression: Netscape empty value, strict expiry, negative JSON expiry, and domain control chars", () => {
    const emptyVal = `.youtube.com\tTRUE\t/\tTRUE\t${FUTURE}\tEMPTY\t`;
    const parsedEmpty = parseCookies("netscape_file", emptyVal, { nowSec: NOW });
    expect(parsedEmpty.length).toBe(1);
    expect(parsedEmpty[0].name).toBe("EMPTY");
    expect(parsedEmpty[0].value).toBe("");

    expect(() =>
      parseCookies("netscape_file", `.youtube.com\tTRUE\t/\tTRUE\t\tSID\tx`, { nowSec: NOW }),
    ).toThrow(/expiration/i);
    expect(() =>
      parseCookies("netscape_file", `.youtube.com\tTRUE\t/\tTRUE\t0x10\tSID\tx`, { nowSec: NOW }),
    ).toThrow(/expiration/i);

    const negExpJson = JSON.stringify([
      {
        domain: ".youtube.com",
        name: "OLD_SID",
        value: "should-expire",
        expirationDate: -1,
      },
      {
        domain: ".youtube.com",
        name: "LIVE_SID",
        value: "ok",
        expirationDate: FUTURE,
      },
    ]);
    const parsedNeg = parseCookies("json", negExpJson, { nowSec: NOW });
    expect(parsedNeg.map((c) => c.name)).toEqual(["LIVE_SID"]);

    expect(() =>
      parseCookies(
        "json",
        JSON.stringify([{ domain: "\tyoutube.com\r\n", name: "SID", value: "x" }]),
        { nowSec: NOW },
      ),
    ).toThrow(/disallowed/i);
  });
});

describe("buildCookieHeader (RFC 6265)", () => {
  const cookies: StoredCookie[] = [
    {
      domain: "youtube.com",
      includeSubdomains: true,
      path: "/",
      secure: true,
      expires: FUTURE,
      name: "SAPISID",
      value: "secret-sapisid",
    },
    {
      domain: "music.youtube.com",
      includeSubdomains: false,
      path: "/youtubei",
      secure: true,
      expires: FUTURE,
      name: "API_ONLY",
      value: "v1",
    },
    {
      domain: "youtube.com",
      includeSubdomains: true,
      path: "/",
      secure: false,
      expires: FUTURE,
      name: "INSECURE_OK",
      value: "yes",
    },
    {
      domain: "youtube.com",
      includeSubdomains: true,
      path: "/",
      secure: true,
      expires: PAST,
      name: "EXPIRED",
      value: "old",
    },
  ];

  test("never leaks cookies to third-party hosts", () => {
    expect(buildCookieHeader(cookies, "https://lrclib.net/api/get?track_name=test", NOW)).toBe("");
    expect(buildCookieHeader(cookies, "https://sponsor.ajay.app/api/skipSegments", NOW)).toBe("");
    expect(buildCookieHeader(cookies, "https://returnyoutubedislikeapi.com/votes", NOW)).toBe("");
    expect(buildCookieHeader(cookies, "https://youtube.com.evil.com/steal", NOW)).toBe("");
  });

  test("enforces subdomain, path boundary, secure flag, and expiry", () => {
    expect(buildCookieHeader(cookies, "https://music.youtube.com/youtubei/v1/browse", NOW)).toBe(
      "API_ONLY=v1; INSECURE_OK=yes; SAPISID=secret-sapisid",
    );
    expect(buildCookieHeader(cookies, "https://music.youtube.com/youtubei2/v1/browse", NOW)).toBe(
      "INSECURE_OK=yes; SAPISID=secret-sapisid",
    );
    expect(buildCookieHeader(cookies, "https://www.youtube.com/youtubei/v1/browse", NOW)).toBe(
      "INSECURE_OK=yes; SAPISID=secret-sapisid",
    );
    expect(buildCookieHeader(cookies, "http://music.youtube.com/", NOW)).toBe("INSECURE_OK=yes");
  });

  test("regression: negative expiry, __Secure-/__Host- prefixes, and non-rooted path", () => {
    const edgeCookies: StoredCookie[] = [
      {
        domain: "youtube.com",
        includeSubdomains: true,
        path: "/",
        secure: false,
        expires: -10,
        name: "NEG_EXP",
        value: "gone",
      },
      {
        domain: "youtube.com",
        includeSubdomains: true,
        path: "/",
        secure: false,
        expires: FUTURE,
        name: "__Secure-FAKE",
        value: "secret",
      },
      {
        domain: "music.youtube.com",
        includeSubdomains: true,
        path: "/",
        secure: true,
        expires: FUTURE,
        name: "__Host-BAD_SUB",
        value: "secret",
      },
      {
        domain: "music.youtube.com",
        includeSubdomains: false,
        path: "/api",
        secure: true,
        expires: FUTURE,
        name: "__Host-BAD_PATH",
        value: "secret",
      },
      {
        domain: "music.youtube.com",
        includeSubdomains: false,
        path: "/",
        secure: true,
        expires: FUTURE,
        name: "__Host-GOOD",
        value: "ok",
      },
      {
        domain: "music.youtube.com",
        includeSubdomains: false,
        path: "relative",
        secure: true,
        expires: FUTURE,
        name: "BAD_PATH",
        value: "no",
      },
    ];

    expect(buildCookieHeader(edgeCookies, "http://music.youtube.com/", NOW)).toBe("");
    expect(buildCookieHeader(edgeCookies, "https://music.youtube.com/", NOW)).toBe(
      "__Host-GOOD=ok; __Secure-FAKE=secret",
    );
  });
});

describe("buildSapisidHashHeader", () => {
  test("matches SHA-1 golden vector and respects cookie precedence", () => {
    const ts = 1_700_000_000;
    const sapisid = "golden-3papisid-value";
    const origin = DEFAULT_ORIGIN;
    const expectedDigest = createHash("sha1")
      .update(`${ts} ${sapisid} ${origin}`, "utf8")
      .digest("hex");

    const header = buildSapisidHashHeader(
      [
        {
          domain: "youtube.com",
          includeSubdomains: true,
          path: "/",
          secure: true,
          name: "SAPISID",
          value: "fallback-sapisid",
        },
        {
          domain: "youtube.com",
          includeSubdomains: true,
          path: "/",
          secure: true,
          name: "__Secure-3PAPISID",
          value: sapisid,
        },
      ],
      origin,
      ts,
    );

    expect(header).toEqual({ Authorization: `SAPISIDHASH ${ts}_${expectedDigest}` });
  });

  test("falls back to SAPISID then __Secure-1PAPISID, returns null when absent", () => {
    const ts = 1_700_000_000;
    const oneP = buildSapisidHashHeader(
      [
        {
          domain: "youtube.com",
          includeSubdomains: true,
          path: "/",
          secure: true,
          name: "__Secure-1PAPISID",
          value: "only-1p",
        },
      ],
      DEFAULT_ORIGIN,
      ts,
    );
    expect(oneP?.Authorization).toStartWith(`SAPISIDHASH ${ts}_`);

    expect(
      buildSapisidHashHeader(
        [
          {
            domain: "youtube.com",
            includeSubdomains: true,
            path: "/",
            secure: true,
            name: "HSID",
            value: "not-sapisid",
          },
        ],
        DEFAULT_ORIGIN,
        ts,
      ),
    ).toBeNull();
  });

  test("regression: scopes SAPISIDHASH to origin and validates origin/timestamp", () => {
    const ts = 1_700_000_000;
    const wrongDomain = buildSapisidHashHeader(
      [
        {
          domain: "google.com",
          includeSubdomains: true,
          path: "/",
          secure: true,
          name: "__Secure-3PAPISID",
          value: "wrong-domain-sid",
        },
        {
          domain: "youtube.com",
          includeSubdomains: true,
          path: "/other",
          secure: true,
          name: "SAPISID",
          value: "wrong-path-sid",
        },
      ],
      "https://music.youtube.com",
      ts,
    );
    expect(wrongDomain).toBeNull();

    expect(
      buildSapisidHashHeader(
        [
          {
            domain: "youtube.com",
            includeSubdomains: true,
            path: "/",
            secure: true,
            name: "__Secure-3PAPISID",
            value: "https-only",
          },
        ],
        "http://music.youtube.com",
        ts,
      ),
    ).toBeNull();

    expect(() => buildSapisidHashHeader([], "not-a-url", ts)).toThrow(/origin/i);
    expect(() => buildSapisidHashHeader([], DEFAULT_ORIGIN, Number.NaN)).toThrow(/timestamp/i);
    expect(() => buildSapisidHashHeader([], DEFAULT_ORIGIN, -1)).toThrow(/timestamp/i);
  });
});

describe("vault persistence", () => {
  test("saves atomically with 0600 mode, loads, and wipes cleanly", () => {
    const vaultPath = join(tempDir, "nested", "auth.vault");
    const sample: AuthVaultData = {
      version: 1,
      cookies: [
        {
          domain: "youtube.com",
          includeSubdomains: true,
          path: "/",
          secure: true,
          expires: FUTURE,
          name: "__Secure-3PAPISID",
          value: "vault-secret-xyz",
        },
      ],
      activeDataSyncId: "1234567890",
      status: {
        mode: "authenticated",
        health: "ok",
        accountName: "Test Listener",
        handle: "@testlistener",
        lastVerifiedMs: Date.now(),
        channels: [
          {
            name: "Test Listener",
            handle: "@testlistener",
            dataSyncId: "1234567890",
            active: true,
          },
        ],
      },
      updatedAtMs: Date.now(),
    };

    const writtenPath = saveVault(sample, vaultPath);
    expect(writtenPath).toBe(vaultPath);
    const mode = statSync(vaultPath).mode & 0o777;
    expect(mode).toBe(0o600);

    const loaded = loadVault(vaultPath);
    expect(loaded).toEqual(sample);
    const onDisk = JSON.parse(readFileSync(vaultPath, "utf8")) as { version: number; cipher: string };
    expect(onDisk.version).toBe(2);
    expect(onDisk.cipher).toBe("aes-256-gcm");

    wipeVault(vaultPath);
    expect(loadVault(vaultPath)).toBeNull();
    // Idempotent wipe never throws
    expect(() => wipeVault(vaultPath)).not.toThrow();
  });

  test("refuses vault paths inside REPO_ROOT and symlink pointing into REPO_ROOT", () => {
    const insidePath = join(REPO_ROOT, "tools", "should-never-exist.vault");
    const emptyVault: AuthVaultData = {
      version: 1,
      cookies: [],
      status: { mode: "anonymous", health: "anonymous", channels: [] },
      updatedAtMs: Date.now(),
    };
    expect(() => saveVault(emptyVault, insidePath)).toThrow(/repository root/i);
    expect(() => loadVault(insidePath)).toThrow(/repository root/i);

    const symlinkToRepo = join(tempDir, "repo-link.vault");
    symlinkSync(insidePath, symlinkToRepo);
    expect(() => saveVault(emptyVault, symlinkToRepo)).toThrow(/symlink|repository root/i);

    const danglingDirLink = join(tempDir, "dangling-repo-dir");
    symlinkSync(join(REPO_ROOT, "nonexistent-vault-dir"), danglingDirLink);
    expect(() => saveVault(emptyVault, join(danglingDirLink, "auth.vault"))).toThrow(
      /repository root/i,
    );

    expect(() => saveVault(emptyVault, "   ")).toThrow(/invalid auth vault path/i);

    const badStatusVault = join(tempDir, "bad-status.vault");
    writeFileSync(
      badStatusVault,
      JSON.stringify({ version: 1, cookies: [], status: [], updatedAtMs: 0 }),
      "utf8",
    );
    expect(loadVault(badStatusVault)).toBeNull();
  });
});

describe("verifyAccountMenu & redaction", () => {
  const liveFuture = Math.floor(Date.now() / 1000) + 86_400;
  const authCookies: StoredCookie[] = [
    {
      domain: "youtube.com",
      includeSubdomains: true,
      path: "/",
      secure: true,
      expires: liveFuture,
      name: "__Secure-3PAPISID",
      value: "SUPER_SECRET_SAPISID_9999",
    },
    {
      domain: "youtube.com",
      includeSubdomains: true,
      path: "/",
      secure: true,
      expires: liveFuture,
      name: "__Secure-3PSID",
      value: "SUPER_SECRET_PSID_8888",
    },
  ];

  test("parses account profile & Brand Account channels and sends required headers", async () => {
    let seenUrl = "";
    let seenHeaders: Record<string, string> = {};
    let seenBody = "";

    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seenUrl = String(input);
      seenHeaders = (init?.headers ?? {}) as Record<string, string>;
      seenBody = String(init?.body ?? "");
      return new Response(
        JSON.stringify({
          actions: [
            {
              openPopupAction: {
                popup: {
                  multiPageMenuRenderer: {
                    header: {
                      activeAccountHeaderRenderer: {
                        accountName: { simpleText: "Preet User" },
                        channelHandle: { simpleText: "@preetuser" },
                        accountPhoto: {
                          thumbnails: [
                            { url: "https://lh3.googleusercontent.com/small.jpg" },
                            { url: "https://lh3.googleusercontent.com/large.jpg" },
                          ],
                        },
                      },
                    },
                    sections: [
                      {
                        multiPageMenuSectionRenderer: {
                          items: [
                            {
                              accountItem: {
                                accountName: { simpleText: "Preet User" },
                                channelHandle: { simpleText: "@preetuser" },
                                isSelected: true,
                                serviceEndpoint: {
                                  selectActiveIdentityEndpoint: {
                                    supportedTokens: [
                                      { datasyncIdToken: { datasyncIdToken: "ds-primary" } },
                                    ],
                                  },
                                },
                              },
                            },
                            {
                              accountItem: {
                                accountName: { runs: [{ text: "Brand Channel" }] },
                                channelHandle: { simpleText: "@brandpreet" },
                                isSelected: false,
                                serviceEndpoint: {
                                  selectActiveIdentityEndpoint: {
                                    supportedTokens: [
                                      { datasyncIdToken: { datasyncIdToken: "ds-brand-2" } },
                                    ],
                                  },
                                },
                              },
                            },
                          ],
                        },
                      },
                    ],
                  },
                },
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    const status = await verifyAccountMenu(authCookies, "ds-brand-2", {
      fetchImpl: mockFetch,
      timestampSec: 1_700_000_000,
    });

    expect(seenUrl).toBe("https://music.youtube.com/youtubei/v1/account/account_menu");
    expect(seenHeaders.Origin).toBe("https://music.youtube.com");
    expect(seenHeaders["X-Goog-PageId"]).toBe("ds-brand-2");
    expect(seenHeaders.Authorization).toStartWith("SAPISIDHASH 1700000000_");
    expect(seenHeaders.Cookie).toContain("__Secure-3PAPISID=SUPER_SECRET_SAPISID_9999");
    expect(JSON.parse(seenBody).context.client.clientName).toBe("WEB_REMIX");

    expect(status.mode).toBe("authenticated");
    expect(status.health).toBe("ok");
    expect(status.accountName).toBe("Preet User");
    expect(status.handle).toBe("@preetuser");
    expect(status.avatarUrl).toBe("https://lh3.googleusercontent.com/large.jpg");
    expect(status.channels).toEqual([
      {
        name: "Preet User",
        handle: "@preetuser",
        dataSyncId: "ds-primary",
        active: false,
      },
      {
        name: "Brand Channel",
        handle: "@brandpreet",
        dataSyncId: "ds-brand-2",
        active: true,
      },
    ]);

    const statusStr = JSON.stringify(status);
    expect(statusStr).not.toContain("SUPER_SECRET_SAPISID_9999");
    expect(statusStr).not.toContain("SUPER_SECRET_PSID_8888");
    expect(statusStr).not.toContain("SAPISIDHASH");
  });

  test("handles 401/403 as expired and redacts secrets on HTTP 500/network errors", async () => {
    const expiredFetch = (async () => new Response("Unauthorized", { status: 401 })) as typeof fetch;
    const expired = await verifyAccountMenu(authCookies, undefined, { fetchImpl: expiredFetch });
    expect(expired.health).toBe("expired");
    expect(expired.mode).toBe("authenticated");

    const leakyFetch = (async () =>
      new Response(
        "err __Secure-3PAPISID=SUPER_SECRET_SAPISID_9999 SAPISIDHASH 1700000000_0123456789abcdef0123456789abcdef01234567",
        { status: 500 },
      )) as typeof fetch;

    let thrownMsg = "";
    try {
      await verifyAccountMenu(authCookies, undefined, { fetchImpl: leakyFetch });
    } catch (err) {
      thrownMsg = err instanceof Error ? err.message : String(err);
    }
    expect(thrownMsg).toContain("HTTP 500");
    expect(thrownMsg).not.toContain("SUPER_SECRET_SAPISID_9999");
    expect(thrownMsg).not.toContain("0123456789abcdef0123456789abcdef01234567");
  });

  test("returns anonymous status when cookies or SAPISID are missing", async () => {
    const status = await verifyAccountMenu([], undefined);
    expect(status).toEqual({ mode: "anonymous", health: "anonymous", channels: [] });
  });

  test("redactAuthError strips cookies, SAPISIDHASH, signed query params, and API keys", () => {
    const raw =
      "Cookie: SID=abc123; SAPISID=zzz999 | Authorization: SAPISIDHASH 123_abcdef0123456789abcdef | https://rr1.googlevideo.com/videoplayback?sig=mysecret&pot=tok123&key=AIzaSyDummyKeyValue1234567890123456789";
    const redacted = redactAuthError(raw);
    expect(redacted).not.toContain("abc123");
    expect(redacted).not.toContain("zzz999");
    expect(redacted).not.toContain("abcdef0123456789abcdef");
    expect(redacted).not.toContain("mysecret");
    expect(redacted).not.toContain("tok123");
    expect(redacted).not.toContain("AIzaSyDummyKeyValue1234567890123456789");

    // Longer composite secret must be redacted before shorter substrings
    const partialRisk = "Error: SAPISIDHASH 1700000000_abcd1234ef567890abcd";
    const fullHeader = "SAPISIDHASH 1700000000_abcd1234ef567890abcd";
    const redactedOrdered = redactAuthError(partialRisk, ["abcd", fullHeader]);
    expect(redactedOrdered).not.toContain("1700000000");
    expect(redactedOrdered).not.toContain("ef567890");

    const rtsRedacted = redactAuthError(
      "__Secure-3PSIDRTS=rts-secret; __Host-3PLSID=lsid-secret",
    );
    expect(rtsRedacted).not.toContain("rts-secret");
    expect(rtsRedacted).not.toContain("lsid-secret");
  });

  test("regression: verifyAccountMenu uses manual redirects and treats 3xx as expired", async () => {
    let seenRedirect: RequestRedirect | undefined;
    const redirectFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      seenRedirect = init?.redirect;
      return new Response("", {
        status: 302,
        headers: { Location: "https://accounts.google.com/ServiceLogin" },
      });
    }) as typeof fetch;

    const status = await verifyAccountMenu(authCookies, undefined, { fetchImpl: redirectFetch });
    expect(seenRedirect).toBe("manual");
    expect(status.mode).toBe("authenticated");
    expect(status.health).toBe("expired");
    expect(status.channels).toEqual([]);
  });
});


describe("encrypted vault v2, browser cookies, OAuth device code & personalization", () => {
  test("encrypts vault on disk with AES-256-GCM and wipes both vault and keyfile", () => {
    const vaultPath = join(tempDir, "auth.vault");
    const secretCookieVal = "super_secret_sapisid_998877";
    const secretRefresh = "refresh_tok_xyz_123456";
    const data: AuthVaultData = {
      version: 1,
      cookies: [
        {
          domain: "youtube.com",
          includeSubdomains: true,
          path: "/",
          secure: true,
          name: "SAPISID",
          value: secretCookieVal,
        },
      ],
      oauth: {
        accessToken: "access_tok_abc_123",
        refreshToken: secretRefresh,
        tokenType: "Bearer",
        expiresAtMs: Date.now() + 3_600_000,
      },
      authMethod: "browser",
      activeDataSyncId: "1234567890",
      region: "IN",
      language: "en",
      status: {
        mode: "authenticated",
        health: "ok",
        accountName: "Test User",
        channels: [{ name: "Test User", dataSyncId: "1234567890", active: true }],
      },
      updatedAtMs: Date.now(),
    };

    saveVault(data, vaultPath);
    const onDisk = readFileSync(vaultPath, "utf8");
    expect(onDisk).toContain('"cipher": "aes-256-gcm"');
    expect(onDisk).not.toContain(secretCookieVal);
    expect(onDisk).not.toContain(secretRefresh);
    expect(existsSync(`${vaultPath}.key`)).toBe(true);

    const loaded = loadVault(vaultPath);
    expect(loaded).not.toBeNull();
    expect(loaded?.cookies[0]?.value).toBe(secretCookieVal);
    expect(loaded?.oauth?.refreshToken).toBe(secretRefresh);
    expect(loaded?.authMethod).toBe("browser");
    expect(loaded?.region).toBe("IN");

    // Tampering fails closed
    const parsed = JSON.parse(onDisk) as { ciphertext: string };
    parsed.ciphertext = Buffer.from("tampered").toString("base64");
    writeFileSync(vaultPath, JSON.stringify(parsed));
    expect(loadVault(vaultPath)).toBeNull();

    wipeVault(vaultPath);
    expect(existsSync(vaultPath)).toBe(false);
    expect(existsSync(`${vaultPath}.key`)).toBe(false);
  });

  test("loadVault still reads legacy v1 plaintext vaults", () => {
    const vaultPath = join(tempDir, "legacy.vault");
    const legacy: AuthVaultData = {
      version: 1,
      cookies: [],
      status: { mode: "anonymous", health: "anonymous", channels: [] },
      updatedAtMs: Date.now(),
    };
    writeFileSync(vaultPath, JSON.stringify(legacy), "utf8");
    expect(loadVault(vaultPath)?.version).toBe(1);
  });

  test("extractBrowserSessionCookies checks SAPISID & SID presence without leaking values", () => {
    const full = extractBrowserSessionCookies(
      JSON.stringify([
        { domain: ".youtube.com", name: "__Secure-3PAPISID", value: "sec3_val", path: "/", secure: true },
        { domain: ".youtube.com", name: "SID", value: "sid_val", path: "/", secure: true },
      ]),
    );
    expect(full.hasSapisid).toBe(true);
    expect(full.hasSid).toBe(true);
    expect(full.sapisidSource).toBe("__Secure-3PAPISID");
    expect(full.missingRequired).toEqual([]);

    const missing = extractBrowserSessionCookies(
      JSON.stringify([{ domain: ".youtube.com", name: "PREF", value: "f1=123", path: "/", secure: true }]),
    );
    expect(missing.hasSapisid).toBe(false);
    expect(missing.hasSid).toBe(false);
    expect(missing.missingRequired).toEqual(["SAPISID", "SID"]);
  });

  test("OAuth device code request, polling states, expiry check & refresh", async () => {
    const nowMs = 1_700_000_000_000;
    const challenge = await requestDeviceCode({
      nowMs,
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            device_code: "dev-code-123",
            user_code: "ABCD-EFGH",
            verification_url: "https://www.google.com/device",
            expires_in: 600,
            interval: 5,
          }),
          { status: 200 },
        )) as typeof fetch,
    });
    expect(challenge.userCode).toBe("ABCD-EFGH");
    expect(challenge.verificationUrl).toBe("https://www.google.com/device");
    expect(challenge.expiresAtMs).toBe(nowMs + 600_000);

    const pending = await pollDeviceCodeToken("dev-code-123", {
      fetchImpl: (async () => new Response(JSON.stringify({ error: "authorization_pending" }), { status: 400 })) as typeof fetch,
    });
    expect(pending.status).toBe("pending");

    const slowDown = await pollDeviceCodeToken("dev-code-123", {
      currentIntervalSec: 5,
      fetchImpl: (async () => new Response(JSON.stringify({ error: "slow_down" }), { status: 400 })) as typeof fetch,
    });
    expect(slowDown).toEqual({ status: "slow_down", intervalSec: 10 });

    const expired = await pollDeviceCodeToken("dev-code-123", {
      fetchImpl: (async () => new Response(JSON.stringify({ error: "expired_token" }), { status: 400 })) as typeof fetch,
    });
    expect(expired.status).toBe("expired");

    const denied = await pollDeviceCodeToken("dev-code-123", {
      fetchImpl: (async () => new Response(JSON.stringify({ error: "access_denied" }), { status: 400 })) as typeof fetch,
    });
    expect(denied.status).toBe("denied");

    const authorized = await pollDeviceCodeToken("dev-code-123", {
      nowMs,
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            access_token: "acc-1",
            refresh_token: "ref-1",
            token_type: "Bearer",
            expires_in: 3600,
          }),
          { status: 200 },
        )) as typeof fetch,
    });
    expect(authorized.status).toBe("authorized");
    if (authorized.status === "authorized") {
      expect(isOAuthTokenExpired(authorized.tokens, nowMs)).toBe(false);
      expect(isOAuthTokenExpired(authorized.tokens, nowMs + 3_600_000)).toBe(true);

      const refreshed = await refreshOAuthToken(authorized.tokens, {
        nowMs: nowMs + 3_600_000,
        fetchImpl: (async () =>
          new Response(JSON.stringify({ access_token: "acc-2", expires_in: 3600 }), { status: 200 })) as typeof fetch,
      });
      expect(refreshed.accessToken).toBe("acc-2");
      expect(refreshed.refreshToken).toBe("ref-1");
    }
  });

  test("buildPersonalizedAuthContext strips secrets by default and includes them when trusted", () => {
    const cookies: StoredCookie[] = [
      { domain: "youtube.com", includeSubdomains: true, path: "/", secure: true, name: "SAPISID", value: "top_secret_sap" },
    ];
    const vault = {
      cookies,
      authMethod: "browser" as const,
      activeDataSyncId: "ch-brand-1",
      region: "IN",
      language: "hi",
      status: {
        mode: "authenticated" as const,
        health: "ok" as const,
        accountName: "Aashish",
        channels: [{ name: "Aashish Music", dataSyncId: "ch-brand-1", active: true }],
      },
    };

    const safeCtx = buildPersonalizedAuthContext(vault, { includeSecretHeaders: false });
    expect(safeCtx.authenticated).toBe(true);
    expect(safeCtx.onBehalfOfUser).toBe("ch-brand-1");
    expect(safeCtx.pageId).toBe("ch-brand-1");
    expect(safeCtx.gl).toBe("IN");
    expect(safeCtx.hl).toBe("hi");
    expect(safeCtx.scopes).toEqual([
      "home",
      "library",
      "likes",
      "playlists",
      "history",
      "subscriptions",
      "mixes",
    ]);
    expect(safeCtx.headers.Cookie).toBeUndefined();
    expect(safeCtx.headers.Authorization).toBeUndefined();

    const serverCtx = buildPersonalizedAuthContext(vault, { includeSecretHeaders: true, timestampSec: 1700000000 });
    expect(serverCtx.headers.Cookie).toContain("SAPISID=top_secret_sap");
    expect(serverCtx.headers.Authorization).toMatch(/^SAPISIDHASH 1700000000_/);
    expect(serverCtx.headers["X-Goog-PageId"]).toBe("ch-brand-1");
  });
});

describe("malformed cookie/header fuzz", () => {
  test("allowed cookie domains reject lookalikes, IPs, and control chars", () => {
    for (const ok of [
      "youtube.com",
      "music.youtube.com",
      ".youtube.com",
      "googlevideo.com",
      "rr1.googlevideo.com",
      "google.com",
      "accounts.google.com",
    ]) {
      expect(isAllowedCookieDomain(ok)).toBe(true);
    }
    for (const bad of [
      "",
      "   ",
      "evilyoutube.com",
      "youtube.com.evil.com",
      "youtube.com.",
      "..youtube.com",
      "youtube.com:443",
      "127.0.0.1",
      "youtube.com/path",
      "youtube\u0000.com",
      ".",
      "a".repeat(300) + ".youtube.com",
    ]) {
      expect(isAllowedCookieDomain(bad)).toBe(false);
    }
  });

  test("raw cookie parser rejects control chars, malformed pairs, and bad names", () => {
    for (const bad of [
      "SAPISID=abc\r\nX-Injected: 1",
      "SAPISID=abc\nX-Injected: 1",
      "SAPISID=abc\rX",
      "SAPISID=abc\x00def",
      "SAPISID=abc\x7fdef",
      "SAPISID=abc\tdef",
      "NOVALUE",
      "=novalue",
      "  =novalue",
      "BAD NAME=value",
      "BAD\tNAME=value",
      "SAPISID=abc; BAD NAME=value",
      "Cookie: SAPISID=a; =b",
      "SAPISID=a; b",
      "SAPISID",
    ]) {
      expect(() => parseCookies("raw_cookie", bad, { nowSec: NOW })).toThrow();
    }

    const dup = parseCookies("raw_cookie", "SAPISID=one; SAPISID=two; ; ;", { nowSec: NOW });
    expect(dup).toHaveLength(1);
    expect(dup[0].value).toBe("two");
    expect(dup[0].domain).toBe("youtube.com");
    expect(dup[0].secure).toBe(true);

    expect(parseCookies("raw_cookie", "Cookie:   ", { nowSec: NOW })).toEqual([]);
    expect(parseCookies("raw_cookie", "  ", { nowSec: NOW })).toEqual([]);

    const equalsValue = parseCookies("raw_cookie", "PREF=a=b=c", { nowSec: NOW });
    expect(equalsValue[0]?.name).toBe("PREF");
    expect(equalsValue[0]?.value).toBe("a=b=c");

    const emptyValue = parseCookies("raw_cookie", "SAPISID=; HSID=x", { nowSec: NOW });
    expect(emptyValue.find((c) => c.name === "SAPISID")?.value).toBe("");
  });

  test("JSON cookie parser rejects non-arrays, bad entries, bad types, and control chars", () => {
    for (const bad of ["", "{", "not json", "{}", "null", "123", '"str"']) {
      expect(() => parseCookies("json", bad, { nowSec: NOW })).toThrow(
        /invalid json|must be an array/i,
      );
    }

    for (const bad of [[null], [[]], ["x"], [123]]) {
      expect(() => parseCookies("json", JSON.stringify(bad), { nowSec: NOW })).toThrow(
        /Invalid cookie entry/i,
      );
    }

    for (const badEntry of [
      { domain: ".youtube.com", name: "SID" },
      { domain: ".youtube.com", value: "x" },
      { name: "SID", value: "x" },
      { domain: 123, name: "SID", value: "x" },
      { domain: ".youtube.com", name: "SID", value: 42 },
      { domain: "evil.example", name: "SID", value: "x" },
      { domain: ".youtube.com", name: "BAD NAME", value: "x" },
      { domain: ".youtube.com", name: "SID", value: "a;b" },
      { domain: ".youtube.com", name: "SID", value: "a\r\nb" },
      { domain: ".youtube.com", name: "SID", value: "x", expirationDate: "soon" },
      { domain: ".youtube.com", name: "SID", value: "x", path: 123 },
      { domain: ".youtube.com", name: "SID", value: "x", path: "relative" },
      { domain: ".youtube.com", name: "SID", value: "x", secure: "yes" },
      { domain: "\tyoutube.com\r\n", name: "SID", value: "x" },
    ]) {
      expect(() => parseCookies("json", JSON.stringify([badEntry]), { nowSec: NOW })).toThrow();
    }

    expect(() =>
      parseCookies("json", '[{"domain":".youtube.com","name":"SID","value":"x"}]\u0000', {
        nowSec: NOW,
      }),
    ).toThrow(/control characters/i);

    const zeroExpiry = parseCookies(
      "json",
      JSON.stringify([
        { domain: ".youtube.com", name: "SESSION", value: "keep", expirationDate: 0 },
        { domain: ".youtube.com", name: "NULL_EXP", value: "keep", expires: null },
        { domain: ".youtube.com", name: "NEG", value: "drop", expirationDate: -5 },
      ]),
      { nowSec: NOW },
    );
    expect(zeroExpiry.map((c) => c.name).sort()).toEqual(["NULL_EXP", "SESSION"]);
    expect(zeroExpiry.every((c) => c.expires === undefined)).toBe(true);
  });

  test("Netscape cookie parser rejects malformed lines, bad fields, and control chars", () => {
    const line = (parts: string[]) => parts.join("\t");
    for (const bad of [
      line([".youtube.com", "TRUE", "/"]),
      line([".youtube.com", "TRUE", "/", "TRUE", `${FUTURE}`, "SID", "x", "extra"]),
      line([".youtube.com", "TRUE", "/", "TRUE", "-1", "SID", "x"]),
      line([".youtube.com", "TRUE", "/", "TRUE", "abc", "SID", "x"]),
      line([".youtube.com", "TRUE", "/", "TRUE", "", "SID", "x"]),
      line([".youtube.com", "TRUE", "relative", "TRUE", `${FUTURE}`, "SID", "x"]),
      line([".youtube.com", "TRUE", "/", "TRUE", `${FUTURE}`, "BAD NAME", "x"]),
      line([".youtube.com", "TRUE", "/", "TRUE", `${FUTURE}`, "SID", "a;b"]),
      line(["evil.example", "TRUE", "/", "TRUE", `${FUTURE}`, "SID", "x"]),
      `${line([".youtube.com", "TRUE", "/", "TRUE", `${FUTURE}`, "SID", "x"])}\x01`,
      `${line([".youtube.com", "TRUE", "/", "TRUE", `${FUTURE}`, "SID", "x"])}\x7f`,
    ]) {
      expect(() => parseCookies("netscape_file", bad, { nowSec: NOW })).toThrow();
    }

    const ok = parseCookies(
      "netscape_file",
      [
        "# Netscape HTTP Cookie File",
        "",
        `.youtube.com\tTRUE\t/\tFALSE\t0\tSESSION\tv1`,
        `.youtube.com\tTRUE\t/\tFALSE\t0\tSESSION\tv2`,
        `.youtube.com\tTRUE\t/\tTRUE\t${FUTURE + 1.9}\tDECIMAL\td`,
        `#HttpOnly_.youtube.com\tFALSE\t/\tTRUE\t${FUTURE}\tHSID\th`,
      ].join("\n"),
      { nowSec: NOW },
    );
    expect(ok.map((c) => c.name).sort()).toEqual(["DECIMAL", "HSID", "SESSION"]);
    expect(ok.find((c) => c.name === "SESSION")?.value).toBe("v2");
    expect(ok.find((c) => c.name === "SESSION")?.expires).toBeUndefined();
    expect(ok.find((c) => c.name === "DECIMAL")?.expires).toBe(Math.floor(FUTURE + 1.9));
    expect(ok.find((c) => c.name === "HSID")?.includeSubdomains).toBe(true);
  });

  test("parseCookies rejects unsupported kinds and non-string payloads", () => {
    expect(() => parseCookies("bogus" as CookieKind, "SID=x")).toThrow(/Unsupported cookie kind/i);
    expect(() => parseCookies("raw_cookie", 123 as unknown as string)).toThrow(
      /must be a string/i,
    );
    expect(() => parseCookies("json", null as unknown as string)).toThrow(/must be a string/i);
  });

  test("buildCookieHeader ignores malformed URLs and drops invalid cookie objects", () => {
    for (const url of [
      "",
      " ",
      "not-a-url",
      "ftp://youtube.com/",
      "file:///youtube.com/",
      "https://youtube.com.evil.com/",
      "https://evil.com/",
      "https://.youtube.com/",
      "https://youtube..com/",
    ]) {
      expect(buildCookieHeader([], url, NOW)).toBe("");
    }

    const base: StoredCookie = {
      domain: "youtube.com",
      includeSubdomains: true,
      path: "/",
      secure: true,
      expires: FUTURE,
      name: "SID",
      value: "valid",
    };
    const invalid: StoredCookie[] = [
      { ...base, name: "", value: "x" },
      { ...base, name: "BAD NAME", value: "x" },
      { ...base, name: "SID\r\nX: y", value: "x" },
      { ...base, name: "SAPISID", value: "a\r\nb" },
      { ...base, name: "SAPISID", value: "a;b" },
      { ...base, name: "SAPISID", value: "a\x00b" },
      { ...base, name: "SAPISID", value: "x", path: "relative" },
      { ...base, name: "SAPISID", value: "x", path: "/ok\x00" },
      { ...base, name: "SAPISID", value: "x", domain: "evil.com" },
      { ...base, name: "SAPISID", value: "x", domain: "." },
    ];
    expect(buildCookieHeader(invalid, "https://music.youtube.com/", NOW)).toBe("");
    expect(buildCookieHeader([...invalid, base], "https://music.youtube.com/", NOW)).toBe(
      "SID=valid",
    );
    expect(buildCookieHeader([base], "https://youtube.com./", NOW)).toBe("SID=valid");
  });

  test("buildSapisidHashHeader rejects malformed origins and invalid/expired cookie material", () => {
    const cookie: StoredCookie = {
      domain: "youtube.com",
      includeSubdomains: true,
      path: "/",
      secure: true,
      name: "SAPISID",
      value: "ok-value",
    };

    for (const badOrigin of [
      "",
      "not-a-url",
      "ftp://youtube.com",
      "javascript:alert(1)",
      "https://music.youtube.com\r\nX: y",
      "https://music.youtube.com\x00",
      "http://[not-valid]/",
    ]) {
      expect(() => buildSapisidHashHeader([cookie], badOrigin, 1_700_000_000)).toThrow(/origin/i);
    }

    expect(buildSapisidHashHeader([cookie], DEFAULT_ORIGIN, 1_700_000_000)?.Authorization).toStartWith(
      "SAPISIDHASH 1700000000_",
    );
    // Fractional timestamps are truncated, never interpolated raw.
    expect(
      buildSapisidHashHeader([cookie], DEFAULT_ORIGIN, 1_700_000_000.9)?.Authorization,
    ).toStartWith("SAPISIDHASH 1700000000_");

    for (const badCookie of [
      { ...cookie, value: "" },
      { ...cookie, value: "a\r\nb" },
      { ...cookie, value: "a;b" },
      { ...cookie, name: "BAD NAME" },
      { ...cookie, name: "HSID" },
      { ...cookie, expires: PAST },
      { ...cookie, domain: "evil.com" },
      { ...cookie, path: "relative" },
      { ...cookie, path: "/other" },
    ]) {
      expect(buildSapisidHashHeader([badCookie], DEFAULT_ORIGIN, 1_700_000_000)).toBeNull();
    }
    expect(buildSapisidHashHeader([cookie], "http://music.youtube.com", 1_700_000_000)).toBeNull();
    expect(buildSapisidHashHeader([], DEFAULT_ORIGIN, 1_700_000_000)).toBeNull();
  });

  test("redactAuthError handles non-string inputs and malformed secret lists without throwing", () => {
    expect(redactAuthError(null)).toBe("");
    expect(redactAuthError(undefined)).toBe("");
    expect(redactAuthError(42)).toBe("42");
    expect(redactAuthError({ toString: () => "Authorization: Bearer abcdef123456" })).not.toContain(
      "abcdef123456",
    );
    expect(
      redactAuthError("token=supersecret secret=abc", [
        "",
        "abc",
        null as unknown as string,
        123 as unknown as string,
        "supersecret",
      ]),
    ).not.toContain("supersecret");

    const headerFuzz = [
      "Authorization: Bearer 1234567890abcdef",
      "authorization=sapisidhash 1700000000_deadbeefdeadbeef",
      "Cookie: SID=aaa; HSID=bbb; SSID=ccc; APISID=ddd; SAPISID=eee",
      "Set-Cookie: __Secure-3PSID=zzz; Path=/; Secure",
      "x-goog-pageid: brand-secret",
      "https://rr1.googlevideo.com/videoplayback?lsig=deadbeef&sparams=ip&pot=xyz",
      "GET /token/abcdef1234567890/?sig=abc",
      "{\"cookie\":\"SID=leak\",\"access_token\":\"tok-123\"}",
    ];
    for (const raw of headerFuzz) {
      const out = redactAuthError(raw);
      for (const leak of [
        "1234567890abcdef",
        "1700000000_deadbeefdeadbeef",
        "SID=aaa",
        "HSID=bbb",
        "SSID=ccc",
        "APISID=ddd",
        "SAPISID=eee",
        "__Secure-3PSID=zzz",
        "brand-secret",
        "deadbeef",
        "abcdef1234567890",
        "SID=leak",
        "tok-123",
      ]) {
        expect(out).not.toContain(leak);
      }
    }
  });
});


describe("corrupt vault, wrong key, and truncated JSON fail closed", () => {
  const sampleVault = (): AuthVaultData => ({
    version: 1,
    cookies: [
      {
        domain: "youtube.com",
        includeSubdomains: true,
        path: "/",
        secure: true,
        expires: FUTURE,
        name: "SAPISID",
        value: "sample-vault-secret",
      },
    ],
    status: { mode: "anonymous", health: "anonymous", channels: [] },
    updatedAtMs: 1_760_000_000_000,
  });

  test("loadVault returns null for truncated or malformed legacy JSON", () => {
    const vaultPath = join(tempDir, "truncated-legacy.vault");
    const valid = JSON.stringify(sampleVault());
    for (const raw of [
      valid.slice(0, Math.floor(valid.length / 2)),
      valid.slice(0, valid.length - 1),
      '{"version":1,"cookies":[',
      "{",
      "",
      "null",
      "[]",
      "42",
      '"text"',
      JSON.stringify({ version: 2, cookies: [], status: {}, updatedAtMs: 0 }),
      JSON.stringify({ version: 1, cookies: "not-array", status: {}, updatedAtMs: 0 }),
      JSON.stringify({ version: 1, cookies: [], status: null, updatedAtMs: 0 }),
      JSON.stringify({ version: 1, cookies: [], status: [], updatedAtMs: 0 }),
    ]) {
      writeFileSync(vaultPath, raw, "utf8");
      expect(loadVault(vaultPath)).toBeNull();
    }
  });

  test("loadVault returns null for truncated or corrupted encrypted envelopes", () => {
    const vaultPath = join(tempDir, "corrupt-envelope.vault");
    saveVault(sampleVault(), vaultPath);
    const good = readFileSync(vaultPath, "utf8");

    for (const cut of [1, Math.floor(good.length / 2), good.length - 1]) {
      writeFileSync(vaultPath, good.slice(0, cut), "utf8");
      expect(loadVault(vaultPath)).toBeNull();
    }

    const env = JSON.parse(good) as Record<string, unknown>;
    const mutations: Array<Record<string, unknown>> = [
      { ...env, ciphertext: "" },
      { ...env, ciphertext: "!!!not-base64!!!" },
      { ...env, ciphertext: Buffer.from("tampered").toString("base64") },
      { ...env, iv: "" },
      { ...env, iv: Buffer.alloc(8).toString("base64") },
      { ...env, tag: "" },
      { ...env, tag: Buffer.alloc(4).toString("base64") },
      { ...env, version: 3 },
      { ...env, cipher: "aes-256-cbc" },
      { version: 2, cipher: "aes-256-gcm" },
    ];
    for (const mutated of mutations) {
      writeFileSync(vaultPath, JSON.stringify(mutated), "utf8");
      expect(loadVault(vaultPath)).toBeNull();
    }
  });

  test("authenticated envelope with corrupted plaintext shape is rejected", () => {
    const vaultPath = join(tempDir, "bad-plaintext.vault");
    saveVault(sampleVault(), vaultPath);
    const key = Buffer.from(readFileSync(`${vaultPath}.key`, "utf8").trim(), "hex");
    const writeEncrypted = (plaintext: string): void => {
      const iv = Buffer.alloc(12, 7);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      const ct = Buffer.concat([cipher.update(Buffer.from(plaintext, "utf8")), cipher.final()]);
      writeFileSync(
        vaultPath,
        JSON.stringify({
          version: 2,
          cipher: "aes-256-gcm",
          iv: iv.toString("base64"),
          tag: cipher.getAuthTag().toString("base64"),
          ciphertext: ct.toString("base64"),
          updatedAtMs: 0,
        }),
        "utf8",
      );
    };

    for (const plain of [
      "",
      "{",
      '{"version":1,"cookies":',
      "[]",
      "null",
      "123",
      JSON.stringify({ version: 2, cookies: [], status: {}, updatedAtMs: 0 }),
      JSON.stringify({ version: 1, cookies: "x", status: {}, updatedAtMs: 0 }),
      JSON.stringify({ version: 1, cookies: [], status: [], updatedAtMs: 0 }),
    ]) {
      writeEncrypted(plain);
      expect(loadVault(vaultPath)).toBeNull();
    }

    writeEncrypted(JSON.stringify(sampleVault()));
    expect(loadVault(vaultPath)?.cookies[0]?.value).toBe("sample-vault-secret");
  });

  test("wrong or malformed key material fails closed", () => {
    const vaultPath = join(tempDir, "wrong-key.vault");
    saveVault(sampleVault(), vaultPath);
    const keyPath = `${vaultPath}.key`;
    const originalKey = readFileSync(keyPath, "utf8");

    writeFileSync(keyPath, "ab".repeat(32), "utf8");
    expect(loadVault(vaultPath)).toBeNull();

    for (const badKey of ["abcd", "", "zz".repeat(32), "a".repeat(63)]) {
      writeFileSync(keyPath, badKey, "utf8");
      expect(loadVault(vaultPath)).toBeNull();
    }

    rmSync(keyPath);
    expect(loadVault(vaultPath)).toBeNull();

    const symlinkKeyTarget = join(tempDir, "other.key");
    writeFileSync(symlinkKeyTarget, originalKey, "utf8");
    symlinkSync(symlinkKeyTarget, keyPath);
    expect(loadVault(vaultPath)).toBeNull();

    rmSync(keyPath);
    mkdirSync(keyPath);
    expect(loadVault(vaultPath)).toBeNull();

    rmSync(keyPath, { recursive: true });
    writeFileSync(keyPath, originalKey, "utf8");
    expect(loadVault(vaultPath)?.cookies[0]?.value).toBe("sample-vault-secret");
  });

  test("PREET_AUTH_VAULT_KEY mismatch fails closed without writing a keyfile", () => {
    const vaultPath = join(tempDir, "env-key.vault");
    const prior = process.env.PREET_AUTH_VAULT_KEY;
    try {
      process.env.PREET_AUTH_VAULT_KEY = "first-passphrase-value";
      saveVault(sampleVault(), vaultPath);
      expect(existsSync(`${vaultPath}.key`)).toBe(false);
      expect(loadVault(vaultPath)?.version).toBe(1);

      process.env.PREET_AUTH_VAULT_KEY = "second-passphrase-value";
      expect(loadVault(vaultPath)).toBeNull();
    } finally {
      if (prior === undefined) delete process.env.PREET_AUTH_VAULT_KEY;
      else process.env.PREET_AUTH_VAULT_KEY = prior;
    }
  });

  test("rejects oversized, non-regular, and symlinked vault files", () => {
    const bigPath = join(tempDir, "oversized.vault");
    writeFileSync(bigPath, Buffer.alloc(MAX_PAYLOAD_BYTES * 4 + 1, 0x61));
    expect(() => loadVault(bigPath)).toThrow(/exceeds maximum allowed size/i);

    const dirPath = join(tempDir, "vault-dir");
    mkdirSync(dirPath);
    expect(() => loadVault(dirPath)).toThrow(/non-regular/i);

    const target = join(tempDir, "target.vault");
    writeFileSync(target, "{}", "utf8");
    const linkPath = join(tempDir, "link.vault");
    symlinkSync(target, linkPath);
    expect(() => loadVault(linkPath)).toThrow(/symlink/i);
  });
});

describe("expired cookies fail closed", () => {
  const expiredCookies: StoredCookie[] = [
    {
      domain: "youtube.com",
      includeSubdomains: true,
      path: "/",
      secure: true,
      expires: PAST,
      name: "__Secure-3PAPISID",
      value: "expired-sapisid-secret",
    },
    {
      domain: "youtube.com",
      includeSubdomains: true,
      path: "/",
      secure: true,
      expires: PAST,
      name: "__Secure-3PSID",
      value: "expired-psid-secret",
    },
  ];

  test("cookie expiry boundary is exclusive at exact nowSec", () => {
    const boundary: StoredCookie[] = [
      {
        domain: "youtube.com",
        includeSubdomains: true,
        path: "/",
        secure: true,
        expires: NOW,
        name: "SAPISID",
        value: "boundary",
      },
    ];
    expect(buildCookieHeader(boundary, "https://music.youtube.com/", NOW)).toBe("");
    expect(buildCookieHeader(boundary, "https://music.youtube.com/", NOW - 1)).toBe(
      "SAPISID=boundary",
    );

    expect(buildSapisidHashHeader(expiredCookies, DEFAULT_ORIGIN, 1_700_000_000)).toBeNull();
    const live = expiredCookies.map((c) => ({
      ...c,
      expires: Math.floor(Date.now() / 1000) + 3_600,
    }));
    expect(buildSapisidHashHeader(live, DEFAULT_ORIGIN, 1_700_000_000)?.Authorization).toStartWith(
      "SAPISIDHASH 1700000000_",
    );
  });

  test("parseCookies drops cookies that expire at or before nowSec", () => {
    const netscape = parseCookies(
      "netscape_file",
      [
        `.youtube.com\tTRUE\t/\tTRUE\t${NOW}\tAT_NOW\tx`,
        `.youtube.com\tTRUE\t/\tTRUE\t${NOW - 1}\tBEFORE\tx`,
        `.youtube.com\tTRUE\t/\tTRUE\t${NOW + 1}\tAFTER\tx`,
      ].join("\n"),
      { nowSec: NOW },
    );
    expect(netscape.map((c) => c.name)).toEqual(["AFTER"]);

    const json = parseCookies(
      "json",
      JSON.stringify([
        { domain: ".youtube.com", name: "AT_NOW", value: "x", expirationDate: NOW },
        { domain: ".youtube.com", name: "BEFORE", value: "x", expires: NOW - 1 },
        { domain: ".youtube.com", name: "AFTER", value: "x", expires: NOW + 1 },
      ]),
      { nowSec: NOW },
    );
    expect(json.map((c) => c.name)).toEqual(["AFTER"]);
  });

  test("verifyAccountMenu returns anonymous without fetching when cookies expired", async () => {
    let fetchCalled = false;
    const status = await verifyAccountMenu(expiredCookies, undefined, {
      fetchImpl: (async () => {
        fetchCalled = true;
        return new Response("{}", { status: 200 });
      }) as typeof fetch,
    });
    expect(fetchCalled).toBe(false);
    expect(status).toEqual({ mode: "anonymous", health: "anonymous", channels: [] });
  });

  test("extractBrowserSessionCookies ignores expired tokens", () => {
    const exported = JSON.stringify([
      {
        domain: ".youtube.com",
        name: "__Secure-3PAPISID",
        value: "expired-sapisid-secret",
        path: "/",
        secure: true,
        expirationDate: PAST,
      },
      {
        domain: ".youtube.com",
        name: "SID",
        value: "expired-sid-secret",
        path: "/",
        secure: true,
        expires: PAST,
      },
    ]);
    const result = extractBrowserSessionCookies(exported, { nowSec: NOW });
    expect(result.cookies).toEqual([]);
    expect(result.hasSapisid).toBe(false);
    expect(result.hasSid).toBe(false);
    expect(result.sapisidSource).toBeUndefined();
    expect(result.missingRequired).toEqual(["SAPISID", "SID"]);
  });

  test("buildPersonalizedAuthContext treats expired cookies as anonymous", () => {
    const ctx = buildPersonalizedAuthContext(
      {
        cookies: expiredCookies,
        authMethod: "browser",
        activeDataSyncId: "brand-1",
        status: {
          mode: "authenticated",
          health: "ok",
          accountName: "Expired User",
          channels: [{ name: "Expired User", dataSyncId: "brand-1", active: true }],
        },
      },
      { includeSecretHeaders: true, timestampSec: 1_700_000_000 },
    );
    expect(ctx.authenticated).toBe(false);
    expect(ctx.authMode).toBe("anonymous");
    expect(ctx.headers.Cookie).toBeUndefined();
    expect(ctx.headers.Authorization).toBeUndefined();
    expect(ctx.headers["X-Goog-PageId"]).toBeUndefined();
    expect(ctx.onBehalfOfUser).toBeUndefined();
    expect(ctx.pageId).toBeUndefined();
    expect(ctx.scopes).toEqual([]);
    expect(ctx.health).toBe("anonymous");
  });
});

describe("secret redaction hardening", () => {
  test("redacts URI-encoded, case-variant, and regex-special secrets", () => {
    const secret = "Super Secret/Value+1";
    const encoded = encodeURIComponent(secret);
    const out = redactAuthError(`leak ${encoded} and ${secret.toUpperCase()}`, [secret]);
    expect(out).not.toContain(encoded);
    expect(out).not.toContain(secret.toUpperCase());
    expect(out).toContain("[REDACTED]");

    const special = "a.b*c?$[x]";
    const specialOut = redactAuthError(`boom ${special} ended`, [special]);
    expect(specialOut).not.toContain(special);
    expect(specialOut).toContain("boom");
    expect(specialOut).toContain("ended");
  });

  test("redacts longer secrets before shorter substrings and preserves benign text", () => {
    const raw = "failed HTTP 503 token=abcdef1234567890 sid=abcdef1234567890";
    const out = redactAuthError(raw, ["abcdef1234567890", "abcdef", "abcdef1234567890"]);
    expect(out).toContain("failed HTTP 503");
    expect(out).not.toContain("abcdef");
    expect(out).not.toContain("abcdef1234567890");
  });

  test("handles throwing toString and non-string inputs without throwing", () => {
    expect(
      redactAuthError({
        toString() {
          throw new Error("nope");
        },
      }),
    ).toBe("[REDACTED]");
    expect(redactAuthError(Symbol("sym"))).toContain("Symbol");
    expect(redactAuthError("x", ["abcd", "abcd", "abc"] as string[])).toBe("x");
    expect(redactAuthError(new Error("Bearer abcdef1234567890"))).not.toContain("abcdef1234567890");
  });

  test("verifyAccountMenu redacts secrets in network and JSON error bodies", async () => {
    const cookies: StoredCookie[] = [
      {
        domain: "youtube.com",
        includeSubdomains: true,
        path: "/",
        secure: true,
        expires: Math.floor(Date.now() / 1000) + 86_400,
        name: "__Secure-3PAPISID",
        value: "NET_SECRET_7777",
      },
    ];

    let networkMsg = "";
    try {
      await verifyAccountMenu(cookies, undefined, {
        fetchImpl: (async () => {
          throw new Error(
            "connect fail Cookie: __Secure-3PAPISID=NET_SECRET_7777 Authorization: SAPISIDHASH 1700000000_aaaaaaaabbbbbbbbccccccccdddddddd",
          );
        }) as typeof fetch,
      });
    } catch (err) {
      networkMsg = err instanceof Error ? err.message : String(err);
    }
    expect(networkMsg).toContain("connect fail");
    expect(networkMsg).not.toContain("NET_SECRET_7777");
    expect(networkMsg).not.toContain("aaaaaaaabbbbbbbbccccccccdddddddd");

    let bodyMsg = "";
    try {
      await verifyAccountMenu(cookies, undefined, {
        fetchImpl: (async () =>
          new Response(
            JSON.stringify({
              error: "denied",
              cookie: "__Secure-3PAPISID=NET_SECRET_7777",
              token: "oauth-access-secret-99",
              nested: { refresh_token: "refresh-body-secret-42" },
            }),
            { status: 500 },
          )) as typeof fetch,
      });
    } catch (err) {
      bodyMsg = err instanceof Error ? err.message : String(err);
    }
    expect(bodyMsg).toContain("HTTP 500");
    expect(bodyMsg).not.toContain("NET_SECRET_7777");
    expect(bodyMsg).not.toContain("oauth-access-secret-99");
    expect(bodyMsg).not.toContain("refresh-body-secret-42");
  });

  test("refreshOAuthToken redacts secrets from HTTP errors and rejects malformed refresh tokens", async () => {
    const tokens = {
      accessToken: "access-secret-123456",
      refreshToken: "refresh-secret-654321",
      tokenType: "Bearer",
      expiresAtMs: 0,
    };

    let thrown = "";
    try {
      await refreshOAuthToken(tokens, {
        fetchImpl: (async () =>
          new Response("refresh_token=refresh-secret-654321 access_token=access-secret-123456", {
            status: 400,
          })) as typeof fetch,
      });
    } catch (err) {
      thrown = err instanceof Error ? err.message : String(err);
    }
    expect(thrown).toContain("HTTP 400");
    expect(thrown).not.toContain("refresh-secret-654321");
    expect(thrown).not.toContain("access-secret-123456");

    await expect(
      refreshOAuthToken({ ...tokens, refreshToken: "bad\r\ntoken" }),
    ).rejects.toThrow(/missing or invalid/i);
    await expect(refreshOAuthToken({ ...tokens, refreshToken: "   " })).rejects.toThrow(
      /missing or invalid/i,
    );
  });
});

describe("AES-256-GCM vault integrity & zero-logging audit", () => {
  const secretVault = (): AuthVaultData => ({
    version: 1,
    cookies: [
      {
        domain: "youtube.com",
        includeSubdomains: true,
        path: "/",
        secure: true,
        expires: FUTURE,
        name: "__Secure-3PAPISID",
        value: "AUDIT_SAPISID_SECRET_9991",
      },
      {
        domain: "youtube.com",
        includeSubdomains: true,
        path: "/",
        secure: true,
        expires: FUTURE,
        name: "__Secure-3PSID",
        value: "AUDIT_PSID_SECRET_8882",
      },
    ],
    oauth: {
      accessToken: "AUDIT_OAUTH_ACCESS_7773",
      refreshToken: "AUDIT_OAUTH_REFRESH_6664",
      tokenType: "Bearer",
      expiresAtMs: Date.now() + 3_600_000,
    },
    activeDataSyncId: "AUDIT_SYNC_ID_5555",
    status: {
      mode: "authenticated",
      health: "ok",
      accountName: "Audit Listener",
      handle: "@auditlistener",
      channels: [{ name: "Audit Listener", dataSyncId: "AUDIT_SYNC_ID_5555", active: true }],
    },
    updatedAtMs: 1_760_000_000_000,
  });

  function flipOneBitBase64(value: string): string {
    const buf = Buffer.from(value, "base64");
    buf[0] = (buf[0] ?? 0) ^ 0x01;
    return buf.toString("base64");
  }

  test("keyfile has 0600 mode and encrypted vault hides all cookies, OAuth tokens, and account metadata", () => {
    const vaultPath = join(tempDir, "audit.vault");
    saveVault(secretVault(), vaultPath);

    const vaultMode = statSync(vaultPath).mode & 0o777;
    const keyMode = statSync(`${vaultPath}.key`).mode & 0o777;
    expect(vaultMode).toBe(0o600);
    expect(keyMode).toBe(0o600);

    const onDisk = readFileSync(vaultPath, "utf8");
    for (const sensitive of [
      "AUDIT_SAPISID_SECRET_9991",
      "AUDIT_PSID_SECRET_8882",
      "AUDIT_OAUTH_ACCESS_7773",
      "AUDIT_OAUTH_REFRESH_6664",
      "AUDIT_SYNC_ID_5555",
      "Audit Listener",
      "@auditlistener",
      "__Secure-3PAPISID",
      "__Secure-3PSID",
    ]) {
      expect(onDisk).not.toContain(sensitive);
    }
  });

  test("consecutive saves produce unique random IVs and distinct ciphertexts", () => {
    const vaultA = join(tempDir, "iv-a.vault");
    const vaultB = join(tempDir, "iv-b.vault");
    const data = secretVault();
    saveVault(data, vaultA);
    saveVault(data, vaultB);

    const envA = JSON.parse(readFileSync(vaultA, "utf8")) as { iv: string; ciphertext: string; tag: string };
    const envB = JSON.parse(readFileSync(vaultB, "utf8")) as { iv: string; ciphertext: string; tag: string };
    expect(envA.iv).not.toBe(envB.iv);
    expect(envA.ciphertext).not.toBe(envB.ciphertext);
    expect(envA.tag).not.toBe(envB.tag);
  });

  test("single-bit flip in iv, tag, or ciphertext fails closed", () => {
    const vaultPath = join(tempDir, "bitflip.vault");
    saveVault(secretVault(), vaultPath);
    const env = JSON.parse(readFileSync(vaultPath, "utf8")) as {
      version: number;
      cipher: string;
      iv: string;
      tag: string;
      ciphertext: string;
      updatedAtMs: number;
    };

    for (const field of ["iv", "tag", "ciphertext"] as const) {
      const tampered = { ...env, [field]: flipOneBitBase64(env[field]) };
      writeFileSync(vaultPath, JSON.stringify(tampered), "utf8");
      expect(loadVault(vaultPath)).toBeNull();
    }

    // Restoring the exact original envelope succeeds again.
    writeFileSync(vaultPath, JSON.stringify(env), "utf8");
    expect(loadVault(vaultPath)?.cookies[0]?.value).toBe("AUDIT_SAPISID_SECRET_9991");
  });

  test("splicing tag or ciphertext between two envelopes under the same key fails closed", () => {
    const vaultPath = join(tempDir, "splice.vault");
    const prior = process.env.PREET_AUTH_VAULT_KEY;
    try {
      process.env.PREET_AUTH_VAULT_KEY = "shared-test-key-for-splice-check";
      const dataA = secretVault();
      const dataB: AuthVaultData = { ...secretVault(), updatedAtMs: 1_760_000_123_456 };
      saveVault(dataA, vaultPath);
      const envA = JSON.parse(readFileSync(vaultPath, "utf8")) as Record<string, unknown>;
      saveVault(dataB, vaultPath);
      const envB = JSON.parse(readFileSync(vaultPath, "utf8")) as Record<string, unknown>;

      writeFileSync(vaultPath, JSON.stringify({ ...envA, tag: envB.tag }), "utf8");
      expect(loadVault(vaultPath)).toBeNull();

      writeFileSync(vaultPath, JSON.stringify({ ...envA, ciphertext: envB.ciphertext }), "utf8");
      expect(loadVault(vaultPath)).toBeNull();
    } finally {
      if (prior === undefined) delete process.env.PREET_AUTH_VAULT_KEY;
      else process.env.PREET_AUTH_VAULT_KEY = prior;
    }
  });

  test("vault save/load/wipe and verifyAccountMenu emit zero raw secrets to console", async () => {
    const calls: string[] = [];
    const capture = (...args: unknown[]) => {
      calls.push(args.map((v) => String(v)).join(" "));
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
      const vaultPath = join(tempDir, "silent.vault");
      const data = secretVault();
      saveVault(data, vaultPath);
      loadVault(vaultPath);
      await verifyAccountMenu(data.cookies, data.activeDataSyncId, {
        fetchImpl: (async () =>
          new Response(
            "upstream boom __Secure-3PAPISID=AUDIT_SAPISID_SECRET_9991 __Secure-3PSID=AUDIT_PSID_SECRET_8882",
            { status: 500 },
          )) as typeof fetch,
      }).catch(() => undefined);
      wipeVault(vaultPath);
    } finally {
      Object.assign(console, original);
    }

    const output = calls.join("\n");
    for (const secret of [
      "AUDIT_SAPISID_SECRET_9991",
      "AUDIT_PSID_SECRET_8882",
      "AUDIT_OAUTH_ACCESS_7773",
      "AUDIT_OAUTH_REFRESH_6664",
    ]) {
      expect(output).not.toContain(secret);
    }
  });
});

describe("D4 deep QA vault and cookie hardening", () => {
  const buildVault = (): AuthVaultData => ({
    version: 1,
    cookies: [
      {
        domain: "youtube.com",
        includeSubdomains: true,
        path: "/",
        secure: true,
        expires: FUTURE,
        name: "SAPISID",
        value: "d4-vault-secret-cookie",
      },
    ],
    status: { mode: "authenticated", health: "ok", channels: [] },
    updatedAtMs: 1_760_000_000_000,
  });

  test("saveVault fails closed instead of rotating a truncated or malformed keyfile", () => {
    const vaultPath = join(tempDir, "corrupt-key-save.vault");
    saveVault(buildVault(), vaultPath);
    const keyPath = `${vaultPath}.key`;
    const originalKey = readFileSync(keyPath, "utf8");
    const originalVault = readFileSync(vaultPath, "utf8");

    for (const badKey of [
      "abcd",
      "",
      "zz".repeat(32),
      originalKey.slice(0, 63),
      `${originalKey.trim()}\nnot-hex`,
    ]) {
      writeFileSync(keyPath, badKey, "utf8");
      expect(() => saveVault(buildVault(), vaultPath)).toThrow(/key file/i);
      expect(readFileSync(keyPath, "utf8")).toBe(badKey);
      expect(readFileSync(vaultPath, "utf8")).toBe(originalVault);
    }
    expect(loadVault(vaultPath)).toBeNull();

    // A well-formed but wrong key is never rotated: save encrypts under it as-is.
    const wrongKey = "ab".repeat(32);
    writeFileSync(keyPath, wrongKey, "utf8");
    expect(loadVault(vaultPath)).toBeNull();
    saveVault(buildVault(), vaultPath);
    expect(readFileSync(keyPath, "utf8")).toBe(wrongKey);
    expect(loadVault(vaultPath)?.cookies[0]?.value).toBe("d4-vault-secret-cookie");
  });

  test("extractBrowserSessionCookies drops expired and malformed array input", () => {
    const expired: StoredCookie[] = [
      {
        domain: "youtube.com",
        includeSubdomains: true,
        path: "/",
        secure: true,
        expires: PAST,
        name: "__Secure-3PAPISID",
        value: "expired-sapisid",
      },
      {
        domain: "youtube.com",
        includeSubdomains: true,
        path: "/",
        secure: true,
        expires: PAST,
        name: "SID",
        value: "expired-sid",
      },
    ];
    const expiredResult = extractBrowserSessionCookies(expired, { nowSec: NOW });
    expect(expiredResult.cookies).toEqual([]);
    expect(expiredResult.hasSapisid).toBe(false);
    expect(expiredResult.hasSid).toBe(false);
    expect(expiredResult.missingRequired).toEqual(["SAPISID", "SID"]);

    const malformed = [
      { domain: "evil.com", includeSubdomains: true, path: "/", secure: true, name: "SAPISID", value: "x" },
      {
        domain: "youtube.com",
        includeSubdomains: true,
        path: "/",
        secure: true,
        expires: Number.NaN,
        name: "SAPISID",
        value: "x",
      },
      {
        domain: "youtube.com",
        includeSubdomains: true,
        path: "/",
        secure: true,
        expires: -1,
        name: "SID",
        value: "negative-expiry",
      },
      { domain: "youtube.com", includeSubdomains: true, path: "/", secure: true, name: "SID", value: "bad\r\nvalue" },
    ] as unknown as StoredCookie[];
    const malformedResult = extractBrowserSessionCookies(malformed, { nowSec: NOW });
    expect(malformedResult.cookies).toEqual([]);
    expect(malformedResult.hasSapisid).toBe(false);
    expect(malformedResult.hasSid).toBe(false);

    const live = extractBrowserSessionCookies(
      [
        {
          domain: "youtube.com",
          includeSubdomains: true,
          path: "/",
          secure: true,
          expires: FUTURE,
          name: "SAPISID",
          value: "live-sapisid",
        },
        {
          domain: "youtube.com",
          includeSubdomains: true,
          path: "/",
          secure: true,
          expires: FUTURE,
          name: "SID",
          value: "live-sid",
        },
      ],
      { nowSec: NOW },
    );
    expect(live.hasSapisid).toBe(true);
    expect(live.hasSid).toBe(true);
    expect(live.missingRequired).toEqual([]);
  });

  test("buildCookieHeader and buildSapisidHashHeader drop malformed cookie expiry values", () => {
    const base: StoredCookie = {
      domain: "youtube.com",
      includeSubdomains: true,
      path: "/",
      secure: true,
      expires: FUTURE,
      name: "SAPISID",
      value: "malformed-expiry-secret",
    };
    const malformed = [
      { ...base, expires: Number.NaN },
      { ...base, expires: Number.POSITIVE_INFINITY },
      { ...base, expires: Number.NEGATIVE_INFINITY },
      { ...base, expires: "0" as unknown as number },
    ];
    expect(buildCookieHeader(malformed, "https://music.youtube.com/", NOW)).toBe("");
    for (const cookie of malformed) {
      expect(buildSapisidHashHeader([cookie], DEFAULT_ORIGIN, 1_700_000_000)).toBeNull();
    }

    const junk = [
      null,
      { ...base, path: 123 },
      { ...base, domain: 42 },
      { ...base, name: 7 },
      { ...base, value: null },
    ] as unknown as StoredCookie[];
    expect(buildCookieHeader(junk, "https://music.youtube.com/", NOW)).toBe("");
    expect(buildSapisidHashHeader(junk, DEFAULT_ORIGIN, 1_700_000_000)).toBeNull();
    const junkCtx = buildPersonalizedAuthContext(
      {
        cookies: junk,
        status: { mode: "authenticated", health: "ok", channels: [] },
      },
      { includeSecretHeaders: true, nowMs: NOW * 1000, timestampSec: NOW },
    );
    expect(junkCtx.authenticated).toBe(false);
    expect(junkCtx.headers.Cookie).toBeUndefined();
  });

  test("buildPersonalizedAuthContext drops a SAPISID expired at injected nowMs even when another cookie is fresh", () => {
    const realNow = Math.floor(Date.now() / 1000);
    const laterNowMs = (realNow + 3600) * 1000;
    const cookies: StoredCookie[] = [
      {
        domain: "youtube.com",
        includeSubdomains: true,
        path: "/",
        secure: true,
        expires: realNow + 1800,
        name: "SAPISID",
        value: "expires-before-injected-now",
      },
      {
        domain: "youtube.com",
        includeSubdomains: true,
        path: "/",
        secure: true,
        expires: realNow + 7200,
        name: "PREF",
        value: "still-fresh",
      },
    ];
    const ctx = buildPersonalizedAuthContext(
      {
        cookies,
        authMethod: "browser",
        status: { mode: "authenticated", health: "ok", channels: [] },
      },
      { includeSecretHeaders: true, nowMs: laterNowMs, timestampSec: realNow + 3600 },
    );
    expect(ctx.authenticated).toBe(false);
    expect(ctx.authMode).toBe("anonymous");
    expect(ctx.headers.Cookie).toBeUndefined();
    expect(ctx.headers.Authorization).toBeUndefined();
  });

  test("redactAuthError redacts form-encoded and JSON-escaped secret variants", () => {
    const secret = 'top secret"value/1';
    const formEncoded = encodeURIComponent(secret).replace(/%20/g, "+");
    const jsonEscaped = JSON.stringify(secret).slice(1, -1);
    expect(formEncoded).not.toBe(secret);
    expect(jsonEscaped).not.toBe(secret);
    const out = redactAuthError(`form=${formEncoded} json=${jsonEscaped}`, [secret]);
    expect(out).not.toContain(formEncoded);
    expect(out).not.toContain(jsonEscaped);
    expect(out).not.toContain(secret);
    expect(out).toContain("[REDACTED]");
  });
});

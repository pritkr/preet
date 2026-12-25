import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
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
  buildSapisidHashHeader,
  DEFAULT_ORIGIN,
  loadVault,
  MAX_PAYLOAD_BYTES,
  parseCookies,
  redactAuthError,
  REPO_ROOT,
  saveVault,
  verifyAccountMenu,
  wipeVault,
  type AuthVaultData,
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
    expect(JSON.parse(readFileSync(vaultPath, "utf8")).version).toBe(1);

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

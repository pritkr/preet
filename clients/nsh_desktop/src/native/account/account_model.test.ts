import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  EXPIRING_AFTER_MS,
  applyChannelSwitchFailure,
  applyChannelSwitchSuccess,
  applyImportFailure,
  applyImportSuccess,
  applySignOut,
  beginChannelSwitch,
  beginImportVerification,
  canSubmitAction,
  deriveAccountViewState,
  derivePersonalizedAuthContext,
  detectCookiePayloadKind,
  formatAuthMethodLabel,
  formatDeviceCodeExpiry,
  formatImportErrorMessage,
  formatLastVerified,
  getInitials,
  humanizeAuthError,
  initialAccountSnapshot,
  initialDeviceCodeState,
  maskSecretForPreview,
  sanitizeDisplayHandle,
  validateCookiePayload,
  type AccountChannel,
  type AccountSnapshot,
  type ImportErrorKind,
} from "./account_model";

const NOW = 1_700_000_000_000;

function sampleChannels(): AccountChannel[] {
  return [
    {
      name: "Primary",
      handle: "@primary",
      dataSyncId: "sync-primary",
      active: true,
    },
    {
      name: "Studio Brand",
      handle: "@studio",
      dataSyncId: "sync-studio",
      active: false,
    },
  ];
}

function validSession(): AccountSnapshot {
  return applyImportSuccess(initialAccountSnapshot(), {
    mode: "authenticated",
    health: "ok",
    accountName: "Aarav",
    handle: "@aarav",
    avatarUrl: "https://example.invalid/avatar.png",
    lastVerifiedMs: NOW - 5 * 60_000,
    channels: sampleChannels(),
  });
}

describe("account_model initial and view state derivation", () => {
  it("starts in a clean anonymous state", () => {
    const snap = initialAccountSnapshot();
    expect(snap).toEqual({
      mode: "anonymous",
      health: "anonymous",
      channels: [],
      pendingChannelId: null,
      busy: false,
      errorKind: "none",
      errorMessage: null,
    });
    expect(deriveAccountViewState(snap)).toBe("anonymous");
    expect(canSubmitAction(snap)).toBe(true);
  });

  it("derives verifying, valid, expiring, and expired states", () => {
    const valid = validSession();
    expect(deriveAccountViewState(valid)).toBe("valid");
    expect(deriveAccountViewState(valid, NOW)).toBe("valid");

    const verifying = beginImportVerification(valid);
    expect(deriveAccountViewState(verifying, NOW)).toBe("verifying");

    const expiring: AccountSnapshot = {
      ...valid,
      lastVerifiedMs: NOW - EXPIRING_AFTER_MS - 1_000,
    };
    expect(deriveAccountViewState(expiring, NOW)).toBe("expiring");
    expect(deriveAccountViewState(expiring)).toBe("valid");

    const expired: AccountSnapshot = { ...valid, health: "expired" };
    expect(deriveAccountViewState(expired, NOW)).toBe("expired");
  });
});

describe("import verification lifecycle", () => {
  it("preserves previous valid session while verifying a replacement import", () => {
    const previous = validSession();
    const withOldError = applyImportFailure(previous, "network");
    const verifying = beginImportVerification(withOldError);

    expect(verifying.busy).toBe(true);
    expect(verifying.errorKind).toBe("none");
    expect(verifying.errorMessage).toBeNull();
    expect(verifying.mode).toBe("authenticated");
    expect(verifying.health).toBe("ok");
    expect(verifying.accountName).toBe("Aarav");
    expect(verifying.channels).toEqual(previous.channels);
    expect(canSubmitAction(verifying)).toBe(false);
  });

  it("preserves previous valid session when replacement import fails", () => {
    const previous = validSession();
    const verifying = beginImportVerification(previous);
    const failed = applyImportFailure(
      verifying,
      "malformed",
      "SAPISID=secret1234567890; SID=abcdef",
    );

    expect(failed.busy).toBe(false);
    expect(failed.mode).toBe("authenticated");
    expect(failed.health).toBe("ok");
    expect(failed.accountName).toBe("Aarav");
    expect(failed.handle).toBe("@aarav");
    expect(failed.channels).toEqual(previous.channels);
    expect(failed.errorKind).toBe("malformed");
    expect(failed.errorMessage).toBeTruthy();
    expect(failed.errorMessage).not.toContain("SAPISID");
    expect(failed.errorMessage).not.toContain("secret1234567890");
    expect(canSubmitAction(failed)).toBe(true);
  });

  it("replaces session cleanly on import success and clones channels", () => {
    const inputChannels = sampleChannels();
    const next = applyImportSuccess(initialAccountSnapshot(), {
      mode: "authenticated",
      health: "ok",
      accountName: "Meera",
      handle: "@meera",
      lastVerifiedMs: NOW,
      channels: inputChannels,
    });

    inputChannels[0]!.active = false;
    expect(next.channels[0]!.active).toBe(true);
    expect(next.busy).toBe(false);
    expect(next.pendingChannelId).toBeNull();
    expect(next.errorKind).toBe("none");
    expect(next.errorMessage).toBeNull();
    expect(deriveAccountViewState(next, NOW)).toBe("valid");
  });

  it("treats anonymous status payload in applyImportSuccess as clean sign-out", () => {
    const next = applyImportSuccess(validSession(), {
      mode: "anonymous",
      health: "anonymous",
    });
    expect(next).toEqual(initialAccountSnapshot());
  });
});

describe("channel switching and atomic rollback", () => {
  it("tracks pendingChannelId while keeping previous channel active until confirmed", () => {
    const session = validSession();
    const pending = beginChannelSwitch(session, "sync-studio");

    expect(pending.pendingChannelId).toBe("sync-studio");
    expect(pending.channels.find((c) => c.active)?.dataSyncId).toBe(
      "sync-primary",
    );
    expect(canSubmitAction(pending)).toBe(false);
  });

  it("guards against duplicate channel switch or switching during import", () => {
    const session = validSession();
    const pending = beginChannelSwitch(session, "sync-studio");
    expect(beginChannelSwitch(pending, "sync-primary")).toBe(pending);

    const verifying = beginImportVerification(session);
    expect(beginChannelSwitch(verifying, "sync-studio")).toBe(verifying);

    expect(beginChannelSwitch(session, "sync-primary")).toBe(session);
    expect(beginChannelSwitch(session, "non-existent")).toBe(session);
    expect(beginChannelSwitch(session, "   ")).toBe(session);
  });

  it("applies channel switch success and updates active channel", () => {
    const pending = beginChannelSwitch(validSession(), "sync-studio");
    const updated = applyChannelSwitchSuccess(pending, {
      accountName: "Studio Brand",
      handle: "@studio",
      lastVerifiedMs: NOW,
    });

    expect(updated.pendingChannelId).toBeNull();
    expect(updated.busy).toBe(false);
    expect(updated.accountName).toBe("Studio Brand");
    expect(updated.handle).toBe("@studio");
    expect(updated.channels.find((c) => c.active)?.dataSyncId).toBe(
      "sync-studio",
    );
    expect(canSubmitAction(updated)).toBe(true);
  });

  it("rolls back atomically on channel switch failure", () => {
    const session = validSession();
    const pending = beginChannelSwitch(session, "sync-studio");
    const rolledBack = applyChannelSwitchFailure(
      pending,
      "Cookie: SAPISID=topsecretvalue; SID=othersecret",
    );

    expect(rolledBack.pendingChannelId).toBeNull();
    expect(rolledBack.busy).toBe(false);
    expect(rolledBack.channels).toEqual(session.channels);
    expect(rolledBack.channels.find((c) => c.active)?.dataSyncId).toBe(
      "sync-primary",
    );
    expect(rolledBack.errorMessage).not.toContain("SAPISID");
    expect(rolledBack.errorMessage).not.toContain("topsecretvalue");
    expect(canSubmitAction(rolledBack)).toBe(true);
  });

  it("preserves safe short channel switch error messages", () => {
    const pending = beginChannelSwitch(validSession(), "sync-studio");
    const rolledBack = applyChannelSwitchFailure(
      pending,
      "Switch timed out. Please try again.",
    );
    expect(rolledBack.errorMessage).toBe("Switch timed out. Please try again.");
  });
});

describe("sign out and formatting helpers", () => {
  it("returns clean anonymous snapshot on sign out", () => {
    expect(applySignOut()).toEqual(initialAccountSnapshot());
  });

  it("formats last verified timestamps", () => {
    expect(formatLastVerified(undefined, NOW)).toBe("Never");
    expect(formatLastVerified(0, NOW)).toBe("Never");
    expect(formatLastVerified(Number.NaN, NOW)).toBe("Never");
    expect(formatLastVerified(NOW, NOW)).toBe("Just now");
    expect(formatLastVerified(NOW - 30_000, NOW)).toBe("Just now");
    expect(formatLastVerified(NOW + 10_000, NOW)).toBe("Just now");
    expect(formatLastVerified(NOW - 5 * 60_000, NOW)).toBe("5m ago");
    expect(formatLastVerified(NOW - 2 * 3_600_000, NOW)).toBe("2h ago");
    expect(formatLastVerified(NOW - 3 * 86_400_000, NOW)).toBe("3d ago");
  });

  it("returns calm non-secret error messages for every ImportErrorKind", () => {
    const kinds: ImportErrorKind[] = [
      "malformed",
      "expired",
      "missing_cookies",
      "network",
      "offline",
    ];
    const leakedSecret =
      "Authorization: SAPISIDHASH 1700000000_abcdef0123456789abcdef0123456789 https://music.youtube.com/secret?po_token=xyz";

    for (const kind of kinds) {
      const msg = formatImportErrorMessage(kind, leakedSecret);
      expect(msg.length).toBeGreaterThan(10);
      expect(msg).not.toContain("SAPISID");
      expect(msg).not.toContain("po_token");
      expect(msg).not.toContain("https://");
      expect(msg).not.toContain("Authorization");
    }
    expect(formatImportErrorMessage("none", leakedSecret)).toBe("");
  });

  it("sanitizes display handles and blocks secret-like strings", () => {
    expect(sanitizeDisplayHandle(undefined)).toBe("");
    expect(sanitizeDisplayHandle("   ")).toBe("");
    expect(sanitizeDisplayHandle("aarav")).toBe("@aarav");
    expect(sanitizeDisplayHandle("@@aarav\u0007")).toBe("@aarav");
    expect(sanitizeDisplayHandle("SAPISID=abc123")).toBe("");
    expect(sanitizeDisplayHandle("Bearer tok123")).toBe("");
    expect(sanitizeDisplayHandle("https://example.invalid/me")).toBe("");
    expect(sanitizeDisplayHandle(`@${"a".repeat(80)}`).length).toBe(64);
  });
});


describe("device code, cookie format detection & personalization helpers", () => {
  test("detects cookie payload formats accurately", () => {
    expect(detectCookiePayloadKind("# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t0\tSID\tabc")).toBe("netscape_file");
    expect(detectCookiePayloadKind('[{"domain":".youtube.com","name":"SID","value":"abc"}]')).toBe("json");
    expect(detectCookiePayloadKind("Cookie: SAPISID=abc; SID=xyz")).toBe("raw_cookie");
    expect(detectCookiePayloadKind("not cookies at all")).toBeNull();
  });

  test("maskSecretForPreview never echoes raw credential values", () => {
    const secret = "TOP_SECRET_SAPISID_VALUE_99999";
    const preview = maskSecretForPreview(`SAPISID=${secret}; SID=another_secret`);
    expect(preview).toContain("masked");
    expect(preview).not.toContain(secret);
    expect(preview).not.toContain("another_secret");
  });

  test("initialDeviceCodeState and formatDeviceCodeExpiry", () => {
    const s = initialDeviceCodeState();
    expect(s.phase).toBe("idle");
    expect(s.intervalSec).toBe(5);
    expect(formatDeviceCodeExpiry(1_000_000 + 125_000, 1_000_000)).toBe("2:05");
    expect(formatDeviceCodeExpiry(1_000_000, 1_000_000)).toBe("Expired");
  });

  test("derivePersonalizedAuthContext reflects active channel and anonymous fallback", () => {
    const anon = derivePersonalizedAuthContext(initialAccountSnapshot());
    expect(anon.authenticated).toBe(false);
    expect(anon.scopes).toEqual([]);

    const signedIn = applyImportSuccess(initialAccountSnapshot(), {
      mode: "authenticated",
      health: "ok",
      accountName: "Preet Listener",
      channels: [
        { name: "Main", dataSyncId: "ch-1", active: false },
        { name: "Studio", dataSyncId: "ch-2", active: true },
      ],
    });
    const ctx = derivePersonalizedAuthContext(signedIn, { region: "in", language: "hi", authMethod: "device_code" });
    expect(ctx.authenticated).toBe(true);
    expect(ctx.authMethod).toBe("device_code");
    expect(ctx.onBehalfOfUser).toBe("ch-2");
    expect(ctx.region).toBe("IN");
    expect(ctx.language).toBe("hi");
    expect(ctx.scopes).toContain("mixes");
    expect(ctx.scopes).toContain("subscriptions");
  });

  test("validateCookiePayload checks format, size, and required auth cookies without leaking values", () => {
    expect(validateCookiePayload("").code).toBe("empty");
    expect(validateCookiePayload("   ").ok).toBe(false);
    expect(validateCookiePayload("x".repeat(256_001)).code).toBe("oversized");
    expect(validateCookiePayload("not cookies").code).toBe("unrecognized_format");

    const rawValid = validateCookiePayload("SAPISID=secret123; SID=secret456");
    expect(rawValid).toEqual({ ok: true, kind: "raw_cookie" });

    const rawMissing = validateCookiePayload("PREF=f1=50000000; YSC=abc");
    expect(rawMissing.ok).toBe(false);
    expect(rawMissing.code).toBe("missing_auth_cookies");
    expect(rawMissing.message).not.toContain("50000000");

    const netscapeValid = validateCookiePayload(
      "# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t0\tSAPISID\tsecretval",
    );
    expect(netscapeValid).toEqual({ ok: true, kind: "netscape_file" });

    const jsonBad = validateCookiePayload("[{bad json secret_token_xyz}]");
    expect(jsonBad.ok).toBe(false);
    expect(jsonBad.code).toBe("malformed_json");
    expect(jsonBad.message).not.toContain("secret_token_xyz");

    const jsonValid = validateCookiePayload(
      JSON.stringify([{ name: "__Secure-3PAPISID", value: "tok" }]),
    );
    expect(jsonValid).toEqual({ ok: true, kind: "json" });
  });

  test("humanizeAuthError strips stack traces, JSON blobs, and secrets", () => {
    expect(humanizeAuthError("Error: request failed\n  at foo (file.ts:1:1)")).toBe(
      "Something went wrong while verifying your account. Please try again.",
    );
    expect(humanizeAuthError('{"error":"SAPISID=secret"}')).not.toContain("secret");
    expect(humanizeAuthError("NetworkError: fetch failed")).toContain("offline");
    expect(humanizeAuthError("HTTP 429 too many requests")).toContain("Too many attempts");
    expect(humanizeAuthError("Request timed out after 10s")).toContain("timed out");
    expect(humanizeAuthError("401 unauthorized")).toContain("expired");
    expect(humanizeAuthError("User cancelled login")).toContain("canceled");
    expect(humanizeAuthError("Invalid JSON syntax")).toContain("couldn't be read");
  });

  test("getInitials and formatAuthMethodLabel return clean display labels", () => {
    expect(getInitials("Aarav Sharma")).toBe("AS");
    expect(getInitials("Preet")).toBe("PR");
    expect(getInitials(undefined, "@studio_brand")).toBe("SB");
    expect(getInitials("", "")).toBe("?");
    expect(formatAuthMethodLabel("browser")).toBe("Browser");
    expect(formatAuthMethodLabel("import")).toBe("Cookies");
    expect(formatAuthMethodLabel("device_code")).toBe("Device Code");
    expect(formatAuthMethodLabel(undefined)).toBe("");
  });
});

describe("anonymous -> signed-in transition locks", () => {
  it("moves from clean anonymous through failed and verifying states into a valid signed-in snapshot", () => {
    const anonymous = initialAccountSnapshot();
    const failed = applyImportFailure(anonymous, "network");
    expect(failed.mode).toBe("anonymous");
    expect(failed.health).toBe("anonymous");
    expect(failed.errorKind).toBe("network");
    expect(failed.errorMessage).toBeTruthy();
    expect(deriveAccountViewState(failed)).toBe("anonymous");
    expect(canSubmitAction(failed)).toBe(true);

    const verifying = beginImportVerification(failed);
    expect(verifying.busy).toBe(true);
    expect(verifying.errorKind).toBe("none");
    expect(verifying.errorMessage).toBeNull();
    expect(verifying.mode).toBe("anonymous");
    expect(deriveAccountViewState(verifying)).toBe("verifying");
    expect(canSubmitAction(verifying)).toBe(false);

    const signedIn = applyImportSuccess(verifying, {
      mode: "authenticated",
      health: "ok",
      accountName: "Aarav",
      handle: "@aarav",
      lastVerifiedMs: NOW,
      channels: sampleChannels(),
    });
    expect(signedIn.mode).toBe("authenticated");
    expect(signedIn.health).toBe("ok");
    expect(signedIn.busy).toBe(false);
    expect(signedIn.errorKind).toBe("none");
    expect(signedIn.errorMessage).toBeNull();
    expect(signedIn.pendingChannelId).toBeNull();
    expect(deriveAccountViewState(signedIn, NOW)).toBe("valid");
    expect(canSubmitAction(signedIn)).toBe(true);

    const ctx = derivePersonalizedAuthContext(signedIn, { region: "in", language: "hi" });
    expect(ctx.authenticated).toBe(true);
    expect(ctx.authMode).toBe("authenticated");
    expect(ctx.health).toBe("ok");
    expect(ctx.onBehalfOfUser).toBe("sync-primary");
    expect(ctx.pageId).toBe("sync-primary");
    expect(ctx.scopes).toContain("home");
    expect(ctx.scopes).toContain("library");
    expect(ctx.accountName).toBe("Aarav");
  });

  it("clears a prior import error on direct anonymous -> signed-in success and restores anonymous on sign out", () => {
    const failed = applyImportFailure(initialAccountSnapshot(), "expired");
    expect(failed.errorKind).toBe("expired");

    const signedIn = applyImportSuccess(failed, {
      mode: "authenticated",
      health: "ok",
      accountName: "Meera",
      channels: sampleChannels(),
    });
    expect(signedIn.errorKind).toBe("none");
    expect(signedIn.errorMessage).toBeNull();
    expect(deriveAccountViewState(signedIn)).toBe("valid");

    const signedOut = applySignOut();
    expect(signedOut).toEqual(initialAccountSnapshot());
    const ctx = derivePersonalizedAuthContext(signedOut);
    expect(ctx.authenticated).toBe(false);
    expect(ctx.authMode).toBe("anonymous");
    expect(ctx.scopes).toEqual([]);
    expect(ctx.onBehalfOfUser).toBeUndefined();
    expect(ctx.pageId).toBeUndefined();
  });

  it("keeps expired sign-ins non-personalized and anonymous health resets to clean anonymous", () => {
    const expired = applyImportSuccess(initialAccountSnapshot(), {
      mode: "authenticated",
      health: "expired",
      accountName: "Aarav",
      channels: sampleChannels(),
    });
    expect(expired.mode).toBe("authenticated");
    expect(expired.health).toBe("expired");
    expect(deriveAccountViewState(expired, NOW)).toBe("expired");

    const expiredCtx = derivePersonalizedAuthContext(expired, { authMethod: "import" });
    expect(expiredCtx.authenticated).toBe(false);
    expect(expiredCtx.authMode).toBe("anonymous");
    expect(expiredCtx.health).toBe("expired");
    expect(expiredCtx.scopes).toEqual([]);
    expect(expiredCtx.onBehalfOfUser).toBeUndefined();

    const anonymousHealth = applyImportSuccess(validSession(), {
      mode: "authenticated",
      health: "anonymous",
      accountName: "Aarav",
      channels: sampleChannels(),
    });
    expect(anonymousHealth).toEqual(initialAccountSnapshot());
  });
});

describe("Brand Account switch reset locks", () => {
  it("switches active brand account and resets pending/busy/error state with fresh personalization", () => {
    const session = validSession();
    const pending = beginChannelSwitch(session, "sync-studio");
    expect(pending.pendingChannelId).toBe("sync-studio");

    const switched = applyChannelSwitchSuccess(pending, {
      accountName: "Studio Brand",
      handle: "@studio",
      lastVerifiedMs: NOW,
    });

    expect(switched.pendingChannelId).toBeNull();
    expect(switched.busy).toBe(false);
    expect(switched.errorKind).toBe("none");
    expect(switched.errorMessage).toBeNull();
    expect(switched.mode).toBe("authenticated");
    expect(switched.health).toBe("ok");
    expect(canSubmitAction(switched)).toBe(true);
    expect(deriveAccountViewState(switched, NOW)).toBe("valid");

    expect(switched.channels).toHaveLength(2);
    expect(switched.channels.filter((c) => c.active).map((c) => c.dataSyncId)).toEqual([
      "sync-studio",
    ]);
    expect(switched.channels.find((c) => c.dataSyncId === "sync-primary")?.active).toBe(false);
    expect(switched.accountName).toBe("Studio Brand");
    expect(switched.handle).toBe("@studio");
    expect(switched.lastVerifiedMs).toBe(NOW);

    const ctx = derivePersonalizedAuthContext(switched);
    expect(ctx.authenticated).toBe(true);
    expect(ctx.onBehalfOfUser).toBe("sync-studio");
    expect(ctx.pageId).toBe("sync-studio");
    expect(ctx.accountName).toBe("Studio Brand");
    expect(ctx.handle).toBe("@studio");

    // Previous snapshots and channel arrays are never mutated in place.
    expect(session.channels.find((c) => c.active)?.dataSyncId).toBe("sync-primary");
    expect(pending.channels.find((c) => c.active)?.dataSyncId).toBe("sync-primary");
    expect(switched.channels).not.toBe(pending.channels);
    expect(switched.channels[0]).not.toBe(pending.channels[0]);
  });

  it("preserves identity fields when switch success omits status metadata", () => {
    const session = validSession();
    const pending = beginChannelSwitch(session, "sync-studio");
    const switched = applyChannelSwitchSuccess(pending, {});

    expect(switched.pendingChannelId).toBeNull();
    expect(switched.accountName).toBe("Aarav");
    expect(switched.handle).toBe("@aarav");
    expect(switched.lastVerifiedMs).toBe(session.lastVerifiedMs);
    expect(switched.channels.find((c) => c.active)?.dataSyncId).toBe("sync-studio");
    expect(switched.channels.find((c) => c.dataSyncId === "sync-primary")?.active).toBe(false);
    expect(derivePersonalizedAuthContext(switched).onBehalfOfUser).toBe("sync-studio");
  });

  it("resets to clean anonymous when a channel switch resolves to anonymous status", () => {
    const pending = beginChannelSwitch(validSession(), "sync-studio");
    expect(applyChannelSwitchSuccess(pending, { mode: "anonymous" })).toEqual(
      initialAccountSnapshot(),
    );
    expect(applyChannelSwitchSuccess(pending, { health: "anonymous" })).toEqual(
      initialAccountSnapshot(),
    );
  });

  it("clears stale switch errors when retrying, rolling back, or switching back to the previous account", () => {
    const session = validSession();
    const firstPending = beginChannelSwitch(session, "sync-studio");
    const failed = applyChannelSwitchFailure(firstPending, "Switch timed out.");
    expect(failed.pendingChannelId).toBeNull();
    expect(failed.busy).toBe(false);
    expect(failed.errorKind).toBe("network");
    expect(failed.errorMessage).toBe("Switch timed out.");
    expect(failed.channels.find((c) => c.active)?.dataSyncId).toBe("sync-primary");
    expect(failed.channels).toEqual(session.channels);
    expect(failed.channels).not.toBe(firstPending.channels);
    expect(failed.channels[0]).not.toBe(firstPending.channels[0]);
    expect(derivePersonalizedAuthContext(failed).onBehalfOfUser).toBe("sync-primary");

    const retryPending = beginChannelSwitch(failed, "sync-studio");
    expect(retryPending.pendingChannelId).toBe("sync-studio");
    expect(retryPending.errorKind).toBe("none");
    expect(retryPending.errorMessage).toBeNull();
    expect(retryPending.channels.find((c) => c.active)?.dataSyncId).toBe("sync-primary");

    const switched = applyChannelSwitchSuccess(retryPending, {});
    expect(switched.errorKind).toBe("none");
    expect(switched.errorMessage).toBeNull();
    expect(switched.pendingChannelId).toBeNull();
    expect(derivePersonalizedAuthContext(switched).onBehalfOfUser).toBe("sync-studio");

    const backPending = beginChannelSwitch(switched, "sync-primary");
    const back = applyChannelSwitchSuccess(backPending, {});
    expect(back.channels.filter((c) => c.active).map((c) => c.dataSyncId)).toEqual([
      "sync-primary",
    ]);
    expect(derivePersonalizedAuthContext(back).onBehalfOfUser).toBe("sync-primary");
    expect(deriveAccountViewState(back, NOW)).toBe("valid");
  });

  it("rolls back with a safe default error message when switch failure has no message", () => {
    const pending = beginChannelSwitch(validSession(), "sync-studio");
    const rolledBack = applyChannelSwitchFailure(pending);
    expect(rolledBack.errorKind).toBe("network");
    expect(rolledBack.errorMessage).toBe(
      "Couldn't switch channel. Your previous channel is still active.",
    );
    expect(rolledBack.pendingChannelId).toBeNull();
    expect(rolledBack.channels.find((c) => c.active)?.dataSyncId).toBe("sync-primary");
  });
});


import {
  EMBEDDED_AUTH_ALLOWED_HOSTS,
  GOOGLE_YTM_SIGN_IN_URL,
  HTTP_ONLY_SESSION_COOKIE_NAMES,
  buildBrowserCookieJsonPayload,
  buildWebViewClearSessionScript,
  buildWebViewCookieExtractorScript,
  classifyAuthUrl,
  computeSapisidHash,
  extractBrowserSessionCookies,
  formatEmbeddedAuthPhaseLabel,
  formatHttpOnlyGapMessage,
  getSafeHostLabel,
  initialEmbeddedAuthState,
  isAllowedAuthHost,
  parseCookieHeaderToEntries,
  reduceAuthCancel,
  reduceAuthError,
  reduceAuthNavigation,
  reduceAuthRetry,
  reduceCookieExtraction,
} from "./account_model";

describe("embedded WebView Google -> YTM auth URL classification", () => {
  it("keeps Google login, account chooser, 2FA, passkey, consent, and intermediate hops non-terminal", () => {
    expect(classifyAuthUrl(GOOGLE_YTM_SIGN_IN_URL).kind).toBe("google_login");
    expect(
      classifyAuthUrl("https://accounts.google.com/v3/signin/accountchooser?service=youtube").kind,
    ).toBe("google_account_chooser");
    expect(
      classifyAuthUrl("https://accounts.google.com/SelectAccount?continue=https://music.youtube.com/").kind,
    ).toBe("google_account_chooser");
    expect(
      classifyAuthUrl("https://accounts.google.com/v3/signin/challenge/totp?TL=abc").kind,
    ).toBe("google_2fa");
    expect(
      classifyAuthUrl("https://accounts.google.com/signin/challenge/sk/presend?auth=1").kind,
    ).toBe("google_2fa");
    expect(
      classifyAuthUrl("https://accounts.google.com/v3/signin/challenge/passkey").kind,
    ).toBe("google_2fa");
    expect(
      classifyAuthUrl("https://consent.youtube.com/m?continue=https://music.youtube.com/").kind,
    ).toBe("consent");
    expect(
      classifyAuthUrl("https://consent.google.com/save?bl=boq").kind,
    ).toBe("consent");
    expect(
      classifyAuthUrl("https://www.youtube.com/CheckCookie?continue=https://music.youtube.com/").kind,
    ).toBe("youtube_intermediate");
    expect(
      classifyAuthUrl("https://music.youtube.com/signin?action_handle_signin=true").kind,
    ).toBe("youtube_intermediate");
    // Regional Google ccTLD SetSID / consent redirects (live macOS catch: accounts.google.co.in)
    expect(
      classifyAuthUrl(
        "https://accounts.google.co.in/accounts/SetSID?ssdc=1&sidt=abc&continue=https://music.youtube.com/&tcc=1",
      ),
    ).toEqual({
      kind: "youtube_intermediate",
      host: "accounts.google.co.in",
      pathname: "/accounts/SetSID",
      allowed: true,
    });
    expect(
      classifyAuthUrl("https://accounts.google.co.uk/accounts/SetSID").kind,
    ).toBe("youtube_intermediate");
    expect(
      classifyAuthUrl("https://accounts.google.de/ServiceLogin?service=youtube").kind,
    ).toBe("google_login");
    expect(
      classifyAuthUrl("https://accounts.google.com.br/accounts/SetSID").kind,
    ).toBe("youtube_intermediate");
    expect(
      classifyAuthUrl("https://consent.google.co.in/m?continue=https://music.youtube.com/").kind,
    ).toBe("consent");
    expect(
      classifyAuthUrl("https://accounts.youtube.com/accounts/SetSID").kind,
    ).toBe("youtube_intermediate");
    // Must reject spoofed regional-looking domains
    expect(isAllowedAuthHost("accounts.google.co.in.evil.com")).toBe(false);
    expect(isAllowedAuthHost("evil.accounts.google.co.in")).toBe(false);
    expect(isAllowedAuthHost("accounts.google.evil")).toBe(false);
  });

  it("recognizes music.youtube.com app arrival and blocks untrusted hosts or non-https", () => {
    const ok = classifyAuthUrl("https://music.youtube.com/");
    expect(ok).toEqual({
      kind: "ytm_app",
      host: "music.youtube.com",
      pathname: "/",
      allowed: true,
    });
    expect(classifyAuthUrl("https://music.youtube.com/explore").kind).toBe("ytm_app");
    expect(classifyAuthUrl("https://evil.example.com/music.youtube.com")).toEqual({
      kind: "blocked_host",
      host: "evil.example.com",
      pathname: "/music.youtube.com",
      allowed: false,
    });
    expect(classifyAuthUrl("https://music.youtube.com@evil.example.com/").allowed).toBe(false);
    expect(classifyAuthUrl("http://music.youtube.com/").kind).toBe("invalid");
    expect(classifyAuthUrl("javascript:alert(1)").allowed).toBe(false);
    expect(classifyAuthUrl("about:blank").kind).toBe("blank");
    expect(getSafeHostLabel("https://accounts.google.com/ServiceLogin?SAPISID=secret")).toBe(
      "accounts.google.com",
    );
    expect(getSafeHostLabel("http://insecure.example.com/")).toBe("");
    for (const host of EMBEDDED_AUTH_ALLOWED_HOSTS) {
      expect(isAllowedAuthHost(host)).toBe(true);
    }
    expect(isAllowedAuthHost("evil.com")).toBe(false);
  });
});

describe("embedded WebView redirect state machine and recovery", () => {
  it("walks login -> chooser -> 2FA -> consent -> intermediate -> ytm_app without premature success", () => {
    let s = initialEmbeddedAuthState();
    expect(s.phase).toBe("loading");

    s = reduceAuthNavigation(s, { url: GOOGLE_YTM_SIGN_IN_URL, loading: false });
    expect(s.phase).toBe("sign_in");

    s = reduceAuthNavigation(s, {
      url: "https://accounts.google.com/v3/signin/accountchooser",
      loading: false,
      canGoBack: true,
    });
    expect(s.phase).toBe("account_chooser");
    expect(s.canGoBack).toBe(true);

    s = reduceAuthNavigation(s, {
      url: "https://accounts.google.com/v3/signin/challenge/totp",
      loading: false,
    });
    expect(s.phase).toBe("challenge_2fa");

    s = reduceAuthNavigation(s, {
      url: "https://consent.youtube.com/m",
      loading: false,
    });
    expect(s.phase).toBe("consent");

    s = reduceAuthNavigation(s, {
      url: "https://www.youtube.com/SetSID",
      loading: true,
    });
    expect(s.phase).toBe("redirecting");

    s = reduceAuthNavigation(s, { url: "https://music.youtube.com/", loading: true });
    expect(s.phase).toBe("redirecting");

    s = reduceAuthNavigation(s, { url: "https://music.youtube.com/", loading: false });
    expect(s.phase).toBe("capturing");
    expect(s.currentHost).toBe("music.youtube.com");
  });

  it("blocks untrusted redirects and handles platform/process/retry/cancel errors cleanly", () => {
    let s = initialEmbeddedAuthState(2);
    const blocked = reduceAuthNavigation(s, {
      url: "https://phishing.example.com/login",
      loading: false,
    });
    expect(blocked.phase).toBe("error");
    expect(blocked.errorCode).toBe("ERR_ACCESS_DENIED");

    const unavailable = reduceAuthError(s, {
      code: "ERR_FEATURE_UNAVAILABLE_ON_PLATFORM",
      message: "No WebView",
    });
    expect(unavailable.phase).toBe("unavailable");

    const terminated = reduceAuthError(s, {
      code: "ERR_NSH_WEBVIEW_TERMINATED",
      message: "Process ended",
    });
    expect(terminated.phase).toBe("error");
    expect(terminated.errorMessage).toContain("Reload");

    s = reduceAuthRetry(terminated);
    expect(s.retryCount).toBe(1);
    expect(s.phase).toBe("loading");
    s = reduceAuthRetry(s);
    expect(s.retryCount).toBe(2);
    const maxed = reduceAuthRetry(s);
    expect(maxed.errorCode).toBe("MAX_RETRIES");

    const canceled = reduceAuthCancel(maxed);
    expect(canceled.phase).toBe("canceled");
    expect(canceled.capturedCookieNames).toEqual([]);
    expect(canceled.missingHttpOnlyCookies).toEqual([]);
    expect(canceled.sapisidHashReady).toBe(false);
  });

  it("never leaks raw cookie values in errors, state, or phase labels", () => {
    const err = reduceAuthError(initialEmbeddedAuthState(), {
      message: "Failed: SAPISID=SUPER_SECRET_12345; SID=SECRET_SID_99999",
    });
    expect(err.errorMessage).not.toContain("SUPER_SECRET_12345");
    expect(err.errorMessage).not.toContain("SECRET_SID_99999");
    expect(formatEmbeddedAuthPhaseLabel("partial_cookies")).toContain("HttpOnly");
    expect(formatHttpOnlyGapMessage(HTTP_ONLY_SESSION_COOKIE_NAMES)).toContain("HttpOnly");
    expect(formatHttpOnlyGapMessage(HTTP_ONLY_SESSION_COOKIE_NAMES)).toContain("SID");
  });
});

describe("cookie extraction, HttpOnly gap detection, SAPISIDHASH, and WebView scripts", () => {
  it("parses cookie headers and rejects empty or partial cookies without SAPISID", () => {
    expect(parseCookieHeaderToEntries("")).toEqual([]);
    expect(extractBrowserSessionCookies("", { loggedInHint: false }).reason).toBe("not_signed_in");
    expect(extractBrowserSessionCookies("PREF=f1=50000000; YSC=abc").reason).toBe("empty");

    const partialNoSapisid = extractBrowserSessionCookies("SID=sidval_secret; HSID=hsidval");
    expect(partialNoSapisid.ok).toBe(false);
    expect(partialNoSapisid.reason).toBe("missing_sapisid");
    expect(partialNoSapisid.message).not.toContain("sidval_secret");
  });

  it("detects HttpOnly gap honestly when only document.cookie SAPISID is available", () => {
    const jsOnly = extractBrowserSessionCookies(
      "SAPISID=sapi_secret_abc; __Secure-3PAPISID=3papi_secret_xyz; APISID=api_val",
      { loggedInHint: true },
    );
    expect(jsOnly.ok).toBe(true);
    expect(jsOnly.reason).toBe("missing_http_only");
    expect(jsOnly.hasSapisid).toBe(true);
    expect(jsOnly.missingHttpOnlyCookies).toContain("SID");
    expect(jsOnly.missingHttpOnlyCookies).toContain("__Secure-3PSID");
    expect(jsOnly.message).toContain("nsh 0.12.0");
    expect(jsOnly.message).not.toContain("sapi_secret_abc");
    expect(jsOnly.payloadJson).toBeTruthy();

    const next = reduceCookieExtraction(initialEmbeddedAuthState(), jsOnly, true, true);
    expect(next.phase).toBe("partial_cookies");
    expect(next.sapisidHashReady).toBe(true);
    expect(next.errorCode).toBe("HTTP_ONLY_UNAVAILABLE");
    // Captured cookie names only — never values in state!
    expect(next.capturedCookieNames).toEqual(["SAPISID", "__Secure-3PAPISID", "APISID"]);
    expect(JSON.stringify(next)).not.toContain("sapi_secret_abc");
  });

  it("succeeds completely when native cookie store supplies HttpOnly cookies alongside SAPISID", () => {
    const entries = [
      { name: "SAPISID", value: "sapi_1", domain: ".youtube.com", httpOnly: false },
      { name: "SID", value: "sid_1", domain: ".youtube.com", httpOnly: true },
      { name: "__Secure-1PSID", value: "psid1", domain: ".youtube.com", httpOnly: true },
      { name: "__Secure-3PSID", value: "psid3", domain: ".youtube.com", httpOnly: true },
      { name: "LOGIN_INFO", value: "login_1", domain: ".youtube.com", httpOnly: true },
    ];
    const res = extractBrowserSessionCookies(entries, { loggedInHint: true });
    expect(res.ok).toBe(true);
    expect(res.reason).toBe("complete");
    expect(res.payloadJson).toBe(buildBrowserCookieJsonPayload(entries));
    const next = reduceCookieExtraction(initialEmbeddedAuthState(), res, true, true);
    expect(next.phase).toBe("verifying");
    expect(next.errorMessage).toBeNull();
  });

  it("accepts __Secure-3PAPISID when bare SAPISID is absent", () => {
    const res = extractBrowserSessionCookies("__Secure-3PAPISID=tok3p; __Secure-3PSID=psid3");
    expect(res.ok).toBe(true);
    expect(res.reason).toBe("complete");
    expect(res.hasSapisid).toBe(true);
  });

  it("computes real SAPISIDHASH via WebCrypto SHA-1 and fails safely on empty input", async () => {
    expect(await computeSapisidHash("")).toBeNull();
    const hash = await computeSapisidHash("test_sapisid_value", "https://music.youtube.com", 1700000000);
    expect(hash).toMatch(/^SAPISIDHASH 1700000000_[0-9a-f]{40}$/);
    expect(hash).not.toContain("test_sapisid_value");
  });

  it("builds safe extractor and session-clear scripts without console logging", () => {
    const extractScript = buildWebViewCookieExtractorScript();
    expect(extractScript).toContain("music.youtube.com");
    expect(extractScript).toContain("preet_auth_probe");
    expect(extractScript).toContain("window.nsh.postMessage");
    expect(extractScript).not.toContain("console.log");

    const clearScript = buildWebViewClearSessionScript();
    expect(clearScript).toContain("localStorage.clear");
    expect(clearScript).toContain("sessionStorage.clear");
    expect(clearScript).toContain("Max-Age=0");
  });
});

const ACCOUNT_DIR = import.meta.dir;

function readAccountSource(name: string): string {
  return readFileSync(join(ACCOUNT_DIR, name), "utf8");
}

function stripAccountComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
}

/** Collects opening JSX tags from comment-stripped TSX, respecting quotes and braces. */
function accountOpeningTags(code: string): string[] {
  const tags: string[] = [];
  let i = 0;
  while (i < code.length) {
    const lt = code.indexOf("<", i);
    if (lt === -1) break;
    const next = code[lt + 1];
    if (!next || !/[A-Za-z]/.test(next)) {
      i = lt + 1;
      continue;
    }
    let j = lt + 1;
    let depth = 0;
    let quote = "";
    while (j < code.length) {
      const ch = code[j]!;
      if (quote) {
        if (ch === "\\" && code[j - 1] !== "\\") {
          j += 2;
          continue;
        }
        if (ch === quote) quote = "";
        j++;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === "`") {
        quote = ch;
        j++;
        continue;
      }
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
      else if (ch === ">" && depth === 0) {
        j++;
        break;
      }
      j++;
    }
    tags.push(code.slice(lt, j));
    i = j;
  }
  return tags;
}

describe("AccountView and ChannelSwitcher visual contracts", () => {
  const accountRaw = readAccountSource("AccountView.tsx");
  const channelRaw = readAccountSource("ChannelSwitcher.tsx");
  const accountCode = stripAccountComments(accountRaw);
  const channelCode = stripAccountComments(channelRaw);

  it("guards avatarUrl to http(s) and falls back crisply on missing or failed images", () => {
    for (const raw of [accountRaw, channelRaw]) {
      expect(raw).toMatch(/function isHttpAvatarUrl\(value: string\): boolean/);
      expect(raw).toContain("/^https?:\\/\\//i.test(value.trim())");
      expect(raw).toContain("avatarVisible");
      expect(raw).toContain("avatar-fallback");
      expect(raw).toContain('overflow: "hidden"');
      expect(raw).toContain('objectFit: "cover"');
      expect(raw).toContain('name="user"');
    }
    for (const code of [accountCode, channelCode]) {
      expect(code).toContain("onError=");
      expect(code).toContain("avatarVisible");
      expect(code).toContain("avatar-fallback");
      expect(code).toContain('overflow: "hidden"');
      expect(code).toContain('objectFit: "cover"');
      expect(code).toContain('name="user"');
    }
    expect(accountCode).toContain("avatarFailedUrl");
    expect(accountCode).toContain("avatarFailedUrl.set(avatarUrl)");
    expect(channelCode).toContain("avatarFailedUrl");
    expect(channelCode).toContain("avatarFailedUrl.set(avatarUrl)");
  });

  it("renders the session source as a clear, labelled badge", () => {
    expect(accountCode).toContain("-session-source");
    expect(accountCode).toContain("Session source: ${sessionSourceLabel}");
    expect(accountCode).toContain('accessibilityLiveRegion="polite"');
    expect(accountCode).toContain('name="shield"');
    expect(accountCode).toContain("macOS WebKit Auto-Sync");
    expect(accountCode).toContain("Cookie Import");
    expect(accountCode).toContain("OAuth Device Code");
    const badgeStart = accountCode.indexOf("-session-source");
    const badgeBlock = accountCode.slice(badgeStart, badgeStart + 1200);
    expect(badgeBlock).toContain("fontSize: 11");
    expect(badgeBlock).toContain("color: t.tokens.ink_active");
    expect(badgeBlock).not.toContain("color: t.tokens.ink_distant");
  });

  it("keeps every account press target at least 44pt", () => {
    const accountButtons = accountOpeningTags(accountCode).filter((tag) => /\brole="button"/.test(tag));
    const channelButtons = accountOpeningTags(channelCode).filter((tag) => /\brole="button"/.test(tag));
    expect(accountButtons.length).toBeGreaterThanOrEqual(5);
    expect(channelButtons.length).toBeGreaterThanOrEqual(1);
    for (const tag of [...accountButtons, ...channelButtons]) {
      const minWidth = tag.match(/\bminWidth:\s*(\d+)/);
      const minHeight = tag.match(/\bminHeight:\s*(\d+)/);
      expect(minWidth).not.toBeNull();
      expect(minHeight).not.toBeNull();
      expect(Number(minWidth![1])).toBeGreaterThanOrEqual(44);
      expect(Number(minHeight![1])).toBeGreaterThanOrEqual(44);
      expect(tag).toContain("accessibilityLabel=");
    }
  });

  it("keeps at least 180pt of bottom scroll clearance so sheets clear the bottom chrome", () => {
    const bottoms = Array.from(accountCode.matchAll(/paddingBottom:\s*(\d+)/g)).map((m) => Number(m[1]));
    expect(bottoms.length).toBeGreaterThan(0);
    expect(Math.max(...bottoms)).toBeGreaterThanOrEqual(180);
    expect(accountCode).toContain("paddingBottom: 192");
  });
});

describe("SessionHealth and AccountView sanitized session diagnostics", () => {
  const accountCode = stripAccountComments(readAccountSource("AccountView.tsx"));
  const sessionCode = stripAccountComments(readAccountSource("SessionHealth.tsx"));
  const channelCode = stripAccountComments(readAccountSource("ChannelSwitcher.tsx"));

  it("accepts optional cookieCount, hasOAuth, and quotaStatus props and renders sanitized metadata", () => {
    expect(sessionCode).toMatch(/readonly cookieCount\?: number;/);
    expect(sessionCode).toMatch(/readonly hasOAuth\?: boolean;/);
    expect(sessionCode).toMatch(/readonly quotaStatus\?: "ok" \| "rate_limited" \| "unknown";/);
    expect(accountCode).toMatch(/readonly cookieCount\?: number;/);
    expect(accountCode).toMatch(/readonly hasOAuth\?: boolean;/);
    expect(accountCode).toMatch(/readonly quotaStatus\?: "ok" \| "rate_limited" \| "unknown";/);

    expect(accountCode).toContain("cookieCount={props.cookieCount}");
    expect(accountCode).toContain("hasOAuth={props.hasOAuth}");
    expect(accountCode).toContain("quotaStatus={props.quotaStatus}");

    expect(sessionCode).toContain("-diagnostics");
    expect(sessionCode).toContain('fontVariant: ["tabular-nums"]');
    expect(sessionCode).toContain("borderTopWidth: 1");
    expect(sessionCode).toContain("paddingTop: 8");
    expect(sessionCode).toContain("cookies stored");
    expect(sessionCode).toContain("No cookies");
    expect(sessionCode).toContain("OAuth active");
    expect(sessionCode).toContain("Quota OK");
    expect(sessionCode).toContain("Rate limited");
    expect(sessionCode).toContain("t.tokens.status_ok");
    expect(sessionCode).toContain("t.tokens.status_warning");
    expect(sessionCode).toContain('viewState !== "anonymous"');
    expect(sessionCode).toContain("Number.isFinite(props.cookieCount)");
    expect(sessionCode).toContain("parseColorToRgba(cookieColor, 0.14)");
  });

  it("never logs raw cookie or bearer credential material in account views", () => {
    for (const code of [accountCode, sessionCode, channelCode]) {
      expect(code).not.toMatch(/\bconsole\.(log|debug|info|warn|error|trace)\s*\(/);
      expect(code).not.toMatch(/\bSAPISID\b/);
      expect(code).not.toMatch(/\b(Authorization|access_token|refresh_token)\b/);
      expect(code).not.toMatch(/\bBearer\s/);
    }
  });

  it("uses only semantic theme tokens and parseColorToRgba in account views", () => {
    for (const code of [accountCode, sessionCode, channelCode]) {
      expect(code).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(code).not.toMatch(/\brgba?\s*\(/);
      expect(code).not.toMatch(/\bhsla?\s*\(/);
      expect(code).toContain("parseColorToRgba");
      expect(code).toContain(".tokens.");
    }
  });
});

describe("PersonalizationStatusCard contracts", () => {
  const cardCode = stripAccountComments(readAccountSource("PersonalizationStatusCard.tsx"));
  const accountCode = stripAccountComments(readAccountSource("AccountView.tsx"));

  it("displays all 6 personalized feeds, last-sync timestamp, and one-tap refresh", () => {
    for (const label of ["Home", "Subscriptions", "History", "Likes", "Watch Later", "Playlists"]) {
      expect(cardCode).toContain(`label: "${label}"`);
    }
    expect(cardCode).toContain("Last synced");
    expect(cardCode).toContain('fontVariant: ["tabular-nums"]');
    expect(cardCode).toContain("onRefresh");
    expect(cardCode).toContain("formatLastVerified");
    expect(accountCode).toContain("<PersonalizationStatusCard");
    expect(accountCode).toContain("personalizationSync");
    expect(accountCode).toContain("onRefreshPersonalizedFeeds");
  });

  it("enforces zero raw hex, zero blur, zero secret logging, and >=44pt hit targets", () => {
    expect(cardCode).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(cardCode).not.toMatch(/\brgba?\s*\(/);
    expect(cardCode).not.toMatch(/\bhsla?\s*\(/);
    expect(cardCode).not.toMatch(/backdropFilter|filter:\s*"blur|\bblur\(/i);
    expect(cardCode).not.toMatch(/\bconsole\.(log|debug|info|warn|error|trace)\s*\(/);
    expect(cardCode).not.toMatch(/\bSAPISID\b/);
    expect(cardCode).not.toMatch(/\b(Authorization|access_token|refresh_token)\b/);
    expect(cardCode).not.toMatch(/\bBearer\s/);

    const buttons = accountOpeningTags(cardCode).filter((tag) => /\brole="button"/.test(tag));
    expect(buttons.length).toBeGreaterThanOrEqual(1);
    for (const tag of buttons) {
      const minWidth = tag.match(/\bminWidth:\s*(\d+)/);
      const minHeight = tag.match(/\bminHeight:\s*(\d+)/);
      expect(minWidth).not.toBeNull();
      expect(minHeight).not.toBeNull();
      expect(Number(minWidth![1])).toBeGreaterThanOrEqual(44);
      expect(Number(minHeight![1])).toBeGreaterThanOrEqual(44);
      expect(tag).toContain("accessibilityLabel=");
    }
  });

  it("resets stale personalization status during Brand Account switches and rejects invalid timestamps", () => {
    expect(accountCode).toContain("syncSnapshot={s.pendingChannelId !== null ? undefined : props.personalizationSync}");
    expect(accountCode).toContain("busy={s.busy || s.pendingChannelId !== null}");
    expect(accountCode).toContain('label: "Switching"');
    expect(accountCode).toContain("props.onRefreshPersonalization");
    expect(cardCode).toContain("Number.isFinite(snapshot.lastSyncMs)");
    expect(cardCode).toContain("snapshot.lastSyncMs > 0");
    expect(cardCode).toContain('hasValidLastSync ? `Last synced ${lastSyncLabel}` : "Not synced yet"');

    // Verify switching channel resets pending state cleanly and hides stale personalization when expired/anon.
    const signedIn = validSession();
    const pending = beginChannelSwitch(signedIn, "sync-studio");
    expect(pending.pendingChannelId).toBe("sync-studio");
    expect(pending.channels.find((ch) => ch.active)?.dataSyncId).toBe("sync-primary");

    const switched = applyChannelSwitchSuccess(pending, {
      accountName: "Studio Brand",
      handle: "@studio",
      lastVerifiedMs: NOW + 1_000,
    });
    expect(switched.pendingChannelId).toBeNull();
    expect(derivePersonalizedAuthContext(switched).onBehalfOfUser).toBe("sync-studio");

    // Expired or anonymous sessions must never report authenticated/personalized.
    for (const bad of [
      initialAccountSnapshot(),
      { ...switched, health: "expired" as const },
      { ...switched, mode: "anonymous" as const, health: "anonymous" as const },
      { ...switched, mode: "authenticated" as const, health: "anonymous" as const },
    ]) {
      const ctx = derivePersonalizedAuthContext(bad, { authMethod: "browser" });
      expect(ctx.authenticated).toBe(false);
      expect(ctx.authMode).toBe("anonymous");
      expect(ctx.scopes).toEqual([]);
      expect(ctx.onBehalfOfUser).toBeUndefined();
    }
  });
});

describe("app_overlays personalized auth vault and bottom-chrome contracts", () => {
  const overlaysRaw = readFileSync(join(ACCOUNT_DIR, "../app_overlays.tsx"), "utf8");
  const overlaysCode = stripAccountComments(overlaysRaw);

  it("threads onRefreshPersonalization, live avatarUrl, and session health to AccountView and SettingsView", () => {
    expect(overlaysCode).toContain("function resolveOverlayAuthStatus");
    expect(overlaysCode).toContain("function resolvePersonalizationSync");
    expect(overlaysCode).toContain("raw.mode !== \"authenticated\" || raw.health !== \"ok\"");
    expect(overlaysCode).toContain("snap.pendingChannelId !== null");
    expect(overlaysCode).toContain("personalizationSync={resolvePersonalizationSync(c)}");
    expect(overlaysCode).toContain("onRefreshPersonalizedFeeds={onRefreshPersonalization}");
    expect(overlaysCode).toContain("onRefreshPersonalization={onRefreshPersonalization}");
    expect(overlaysCode).toContain("authStatus={resolveOverlayAuthStatus(c)}");
    expect(overlaysCode).toContain("onRefreshPersonalization();");
  });

  it("clears BottomNavBar and FloatingDock with zero overlap, zero raw hex, zero key props, and >=44pt buttons", () => {
    expect(overlaysCode).toContain("paddingBottom: Math.max(24, chrome().overlayBottom)");
    expect(overlaysCode).toContain("zIndex: chrome().zIndex.popup + 1");
    expect(overlaysCode).toContain("zIndex: chrome().zIndex.popup");
    expect(overlaysCode).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(overlaysCode).not.toMatch(/\brgba?\s*\(/);
    expect(overlaysCode).not.toMatch(/\bhsla?\s*\(/);
    expect(overlaysCode).not.toMatch(/\bkey\s*=\s*\{/);
    expect(overlaysCode).not.toMatch(/backdropFilter|filter:\s*"blur|\bblur\(/i);

    const buttons = accountOpeningTags(overlaysCode).filter((tag) => /\brole="button"/.test(tag));
    expect(buttons.length).toBeGreaterThanOrEqual(4);
    for (const tag of buttons) {
      const minWidth = tag.match(/\bminWidth:\s*(\d+)/);
      const minHeight = tag.match(/\bminHeight:\s*(\d+)/);
      expect(minWidth).not.toBeNull();
      expect(minHeight).not.toBeNull();
      expect(Number(minWidth![1])).toBeGreaterThanOrEqual(44);
      expect(Number(minHeight![1])).toBeGreaterThanOrEqual(44);
    }
  });
});
import { describe, expect, it } from "bun:test";
import {
  GOOGLE_YTM_SIGN_IN_URL,
  applyImportSuccess,
  applySignOut,
  computeSapisidHash,
  deriveAccountViewState,
  derivePersonalizedAuthContext,
  extractBrowserSessionCookies,
  initialAccountSnapshot,
  initialEmbeddedAuthState,
  reduceAuthCancel,
  reduceAuthError,
  reduceAuthNavigation,
  reduceAuthRetry,
  reduceCookieExtraction,
  type EmbeddedAuthState,
} from "./account_model";

function driveToYtmCapture(): EmbeddedAuthState {
  let s = initialEmbeddedAuthState();
  s = reduceAuthNavigation(s, { url: GOOGLE_YTM_SIGN_IN_URL, loading: false });
  s = reduceAuthNavigation(s, {
    url: "https://accounts.google.com/v3/signin/accountchooser",
    loading: false,
  });
  s = reduceAuthNavigation(s, {
    url: "https://accounts.google.com/v3/signin/challenge/totp",
    loading: false,
  });
  s = reduceAuthNavigation(s, {
    url: "https://consent.youtube.com/m",
    loading: false,
  });
  s = reduceAuthNavigation(s, { url: "https://www.youtube.com/SetSID", loading: false });
  s = reduceAuthNavigation(s, { url: "https://music.youtube.com/", loading: false });
  return s;
}

describe("browser sign-in model: anonymous -> signed-in transition", () => {
  it("stays anonymous through the entire WebView flow until account commit succeeds", async () => {
    const anonymous = initialAccountSnapshot();
    expect(deriveAccountViewState(anonymous)).toBe("anonymous");
    expect(derivePersonalizedAuthContext(anonymous).authenticated).toBe(false);

    let s = initialEmbeddedAuthState();
    expect(s.phase).toBe("loading");
    s = reduceAuthNavigation(s, { url: GOOGLE_YTM_SIGN_IN_URL, loading: false });
    expect(s.phase).toBe("sign_in");

    const arriving = driveToYtmCapture();
    expect(arriving.phase).toBe("capturing");
    expect(arriving.currentHost).toBe("music.youtube.com");
    expect(arriving.phase).not.toBe("verified");
    // The auth state machine never mutates the account snapshot by itself.
    expect(deriveAccountViewState(anonymous)).toBe("anonymous");

    const capture = extractBrowserSessionCookies(
      [
        { name: "SAPISID", value: "sapi_secret_value", domain: ".youtube.com", httpOnly: false },
        { name: "SID", value: "sid_secret_value", domain: ".youtube.com", httpOnly: true },
        { name: "__Secure-3PSID", value: "psid3_secret_value", domain: ".youtube.com", httpOnly: true },
        { name: "LOGIN_INFO", value: "login_info_secret", domain: ".youtube.com", httpOnly: true },
      ],
      { loggedInHint: true },
    );
    expect(capture.ok).toBe(true);
    expect(capture.reason).toBe("complete");
    expect(capture.hasSapisid).toBe(true);

    const hash = await computeSapisidHash(capture.sapisidValue ?? "", "https://music.youtube.com", 1_700_000_000);
    expect(hash).toMatch(/^SAPISIDHASH 1700000000_[0-9a-f]{40}$/);

    s = reduceCookieExtraction(arriving, capture, true, true);
    expect(s.phase).toBe("verifying");
    expect(s.errorCode).toBeNull();
    expect(s.errorMessage).toBeNull();
    expect(s.sapisidHashReady).toBe(true);
    expect(s.loggedInHint).toBe(true);
    expect(s.capturedCookieNames).toEqual(["SAPISID", "SID", "__Secure-3PSID", "LOGIN_INFO"]);
    expect(JSON.stringify(s)).not.toContain("sapi_secret_value");
    expect(JSON.stringify(s)).not.toContain("sid_secret_value");
    // Still requires the explicit account commit step to become signed-in.
    expect(deriveAccountViewState(anonymous)).toBe("anonymous");

    const signedIn = applyImportSuccess(initialAccountSnapshot(), {
      mode: "authenticated",
      health: "ok",
      accountName: "Browser User",
      handle: "@browser",
      lastVerifiedMs: 1_700_000_000_000,
      channels: [
        { name: "Main", handle: "@browser", dataSyncId: "ch-main", active: true },
        { name: "Brand", handle: "@brand", dataSyncId: "ch-brand", active: false },
      ],
    });
    expect(deriveAccountViewState(signedIn, 1_700_000_000_000)).toBe("valid");
    const ctx = derivePersonalizedAuthContext(signedIn, { authMethod: "browser" });
    expect(ctx.authenticated).toBe(true);
    expect(ctx.authMethod).toBe("browser");
    expect(ctx.onBehalfOfUser).toBe("ch-main");
    expect(ctx.scopes).toContain("home");

    const signedOut = applySignOut();
    expect(signedOut).toEqual(initialAccountSnapshot());
    expect(derivePersonalizedAuthContext(signedOut).authenticated).toBe(false);
    expect(derivePersonalizedAuthContext(signedOut).scopes).toEqual([]);
  });
});

describe("browser sign-in model: cancel, retry, and terminal locks", () => {
  it("cancel clears captured cookie names, missing lists, and hash readiness", () => {
    const arriving = driveToYtmCapture();
    const capture = extractBrowserSessionCookies(
      "SAPISID=sapi_only_secret; SID=sid_secret; __Secure-3PSID=psid3_secret",
      { loggedInHint: true },
    );
    const verifying = reduceCookieExtraction(arriving, capture, true, true);
    expect(verifying.phase).toBe("verifying");
    expect(verifying.capturedCookieNames.length).toBeGreaterThan(0);
    expect(verifying.sapisidHashReady).toBe(true);

    const canceled = reduceAuthCancel(verifying);
    expect(canceled.phase).toBe("canceled");
    expect(canceled.loading).toBe(false);
    expect(canceled.capturedCookieNames).toEqual([]);
    expect(canceled.missingHttpOnlyCookies).toEqual([]);
    expect(canceled.sapisidHashReady).toBe(false);
    expect(canceled.loggedInHint).toBe(false);
    expect(canceled.errorCode).toBeNull();
    expect(canceled.errorMessage).toBeNull();

    // Canceled is terminal: later navigation/errors cannot revive the flow.
    expect(reduceAuthNavigation(canceled, { url: "https://music.youtube.com/", loading: false })).toBe(
      canceled,
    );
    expect(reduceAuthError(canceled, { message: "late error" })).toBe(canceled);
    expect(reduceAuthRetry(canceled).phase).toBe("loading");
    // Retry is still bounded and never exceeds maxRetries.
    let retried = canceled;
    for (let i = 0; i < 5; i++) retried = reduceAuthRetry(retried);
    expect(retried.retryCount).toBe(3);
  });

  it("bounds retries at maxRetries and surfaces a safe terminal error", () => {
    const initial = initialEmbeddedAuthState(2);
    const errored = reduceAuthError(initial, {
      code: "ERR_NSH_WEBVIEW_TERMINATED",
      message: "Process ended",
    });
    expect(errored.phase).toBe("error");
    expect(errored.errorCode).toBe("ERR_NSH_WEBVIEW_TERMINATED");

    const first = reduceAuthRetry(errored);
    expect(first.phase).toBe("loading");
    expect(first.retryCount).toBe(1);
    expect(first.errorCode).toBeNull();
    expect(first.errorMessage).toBeNull();

    const second = reduceAuthRetry(first);
    expect(second.phase).toBe("loading");
    expect(second.retryCount).toBe(2);

    const exhausted = reduceAuthRetry(second);
    expect(exhausted.phase).toBe("error");
    expect(exhausted.errorCode).toBe("MAX_RETRIES");
    expect(exhausted.retryCount).toBe(2);
    expect(reduceAuthRetry(exhausted).errorCode).toBe("MAX_RETRIES");
  });

  it("treats unavailable and verified as terminal for navigation", () => {
    const unavailable = reduceAuthError(initialEmbeddedAuthState(), {
      code: "ERR_FEATURE_UNAVAILABLE_ON_PLATFORM",
    });
    expect(unavailable.phase).toBe("unavailable");
    expect(reduceAuthNavigation(unavailable, { url: "https://music.youtube.com/", loading: false })).toBe(
      unavailable,
    );

    const verified: EmbeddedAuthState = {
      ...initialEmbeddedAuthState(),
      phase: "verified",
      loading: false,
    };
    expect(reduceAuthNavigation(verified, { url: "https://accounts.google.com/", loading: false })).toBe(
      verified,
    );
    expect(reduceAuthError(verified, { message: "late" })).toBe(verified);
  });
});

describe("browser sign-in model: capture gating invariants", () => {
  it("never upgrades an unsigned-in or partial capture to verifying", () => {
    const initial = initialEmbeddedAuthState();

    const noCookies = extractBrowserSessionCookies("", { loggedInHint: false });
    expect(noCookies.ok).toBe(false);
    expect(noCookies.reason).toBe("not_signed_in");
    const notSignedInState = reduceCookieExtraction(initial, noCookies, false, false);
    expect(notSignedInState.phase).toBe("sign_in");
    expect(notSignedInState.errorCode).toBe("not_signed_in");
    expect(notSignedInState.sapisidHashReady).toBe(false);

    const partialNoSapisid = extractBrowserSessionCookies("SID=secret_sid_value; HSID=secret_hsid", {
      loggedInHint: true,
    });
    expect(partialNoSapisid.ok).toBe(false);
    expect(partialNoSapisid.reason).toBe("missing_sapisid");
    expect(partialNoSapisid.sapisidValue).toBeNull();
    expect(partialNoSapisid.message).not.toContain("secret_sid_value");
    const missingSapisidState = reduceCookieExtraction(initial, partialNoSapisid, true, true);
    expect(missingSapisidState.phase).toBe("partial_cookies");
    expect(missingSapisidState.errorCode).toBe("missing_sapisid");
    expect(missingSapisidState.sapisidHashReady).toBe(false);

    const jsOnly = extractBrowserSessionCookies("SAPISID=js_only_sapisid; SID=js_sid_secret; __Secure-3PSID=psid3_secret", {
      loggedInHint: true,
    });
    // SID supplied via JS capture still counts as complete only if present; ensure
    // JS-only capture without any HttpOnly session cookies is surfaced honestly.
    const documentCookieOnly = extractBrowserSessionCookies(
      "SAPISID=document_cookie_sapisid; __Secure-3PAPISID=document_cookie_3papi",
      { loggedInHint: true },
    );
    expect(jsOnly.ok).toBe(true);
    expect(documentCookieOnly.ok).toBe(true);
    expect(documentCookieOnly.reason).toBe("missing_http_only");
    expect(documentCookieOnly.missingHttpOnlyCookies).toContain("SID");
    expect(documentCookieOnly.message).not.toContain("document_cookie_sapisid");
    const partialState = reduceCookieExtraction(initial, documentCookieOnly, true, true);
    expect(partialState.phase).toBe("partial_cookies");
    expect(partialState.errorCode).toBe("HTTP_ONLY_UNAVAILABLE");
    expect(partialState.sapisidHashReady).toBe(true);
    expect(JSON.stringify(partialState)).not.toContain("document_cookie_sapisid");
  });

  it("records hash readiness honestly even when complete cookies are captured", () => {
    const capture = extractBrowserSessionCookies(
      [
        { name: "SAPISID", value: "sapi_val", domain: ".youtube.com", httpOnly: false },
        { name: "SID", value: "sid_val", domain: ".youtube.com", httpOnly: true },
        { name: "__Secure-3PSID", value: "psid3_val", domain: ".youtube.com", httpOnly: true },
      ],
      { loggedInHint: true },
    );
    expect(capture.ok).toBe(true);
    expect(capture.reason).toBe("complete");

    const notReady = reduceCookieExtraction(initialEmbeddedAuthState(), capture, false, true);
    expect(notReady.phase).toBe("verifying");
    expect(notReady.sapisidHashReady).toBe(false);
    expect(notReady.errorCode).toBeNull();
    expect(JSON.stringify(notReady)).not.toContain("sapi_val");
  });
});

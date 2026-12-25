import { describe, expect, it } from "bun:test";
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
  formatImportErrorMessage,
  formatLastVerified,
  initialAccountSnapshot,
  sanitizeDisplayHandle,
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

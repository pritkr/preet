/**
 * Cookie import view for Preet account sign-in.
 *
 * Supports:
 * - Native file picker ("Choose cookies.txt") via `Picker.pickFiles` from "nsh"
 * - Embedded write-only `SecurePasteField` below a subtle "Or paste cookies" divider
 * - Calm inline verification status and typed inline error messages
 *
 * Security invariants:
 * - Never displays, logs, or copies raw cookie contents into visible text,
 *   accessibility labels, or error messages.
 * - Guards against duplicate submission while busy.
 *
 * Zero raw hex literals, zero blur, zero N40 tokens.
 */

import { Picker, Text, View, signal } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import { sanitizeSafeMessage } from "./account_model";
import { SecurePasteField, type CookiePasteKind } from "./SecurePasteField";

export type CookieImportKind = "netscape_file" | CookiePasteKind;

export type CookieImportErrorCode =
  | "malformed_file"
  | "expired_session"
  | "missing_cookies"
  | "network_offline";

export interface CookieImportViewProps {
  readonly theme: ResolvedTheme;
  readonly busy?: boolean;
  readonly statusText?: string;
  readonly errorCode?: CookieImportErrorCode | null;
  readonly errorMessage?: string | null;
  readonly onImport: (kind: CookieImportKind, payload: string) => void | Promise<void>;
  readonly onCancel?: () => void;
}

const MAX_COOKIE_FILE_BYTES = 2 * 1024 * 1024;

function resolveErrorCopy(
  errorCode: CookieImportErrorCode | null | undefined,
  localError: CookieImportErrorCode | null,
  customMessage: string | null | undefined,
): string | null {
  const code = localError ?? errorCode ?? null;
  if (!code && !customMessage) return null;

  switch (code) {
    case "malformed_file":
      return "That file could not be read as a valid cookies.txt export. Check the file format and try again.";
    case "expired_session":
      return "This session has expired. Export fresh cookies while signed in and import them again.";
    case "missing_cookies":
      return "Required authentication cookies are missing from that import. Include a complete signed-in export.";
    case "network_offline":
      return "Could not verify the session because you appear to be offline. Check your connection and retry.";
    default:
      return sanitizeSafeMessage(
        customMessage ?? undefined,
        "Could not import cookies. Check the input and try again.",
      );
  }
}

export function CookieImportView(props: CookieImportViewProps) {
  const picking = signal(false);
  const submitting = signal(false);
  const pickerHovered = signal(false);
  const localError = signal<CookieImportErrorCode | null>(null);

  const isBusy = () => Boolean(props.busy || picking() || submitting());

  const runImport = async (kind: CookieImportKind, payload: string) => {
    submitting.set(true);
    try {
      await props.onImport(kind, payload);
    } catch {
      // Avoid mislabeling importer/network failures as malformed_file.
    } finally {
      submitting.set(false);
    }
  };

  const handlePickFile = async () => {
    if (isBusy()) return;
    localError.set(null);
    picking.set(true);

    let content: string;
    try {
      const files = await Picker.pickFiles({
        multiple: false,
        maxSize: MAX_COOKIE_FILE_BYTES,
        filters: [{ name: "Cookie files", extensions: ["txt", "cookies", "json"] }],
      });

      if (files.length === 0) return;

      const picked = files[0];
      if (!picked || picked.status === "tooLarge" || !picked.file) {
        localError.set("malformed_file");
        return;
      }

      content = await picked.file.text();
      if (content.trim().length === 0) {
        localError.set("malformed_file");
        return;
      }
    } catch {
      localError.set("malformed_file");
      return;
    } finally {
      picking.set(false);
    }

    // Pass raw file content directly to the importer without storing or displaying it.
    await runImport("netscape_file", content);
  };

  const t = props.theme;
  const isDark = t.polarity === "dark";
  const surfaceBg = parseColorToRgba(t.tokens.elevated, isDark ? 0.94 : 0.96);
  const dividerColor = parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.08);
  const statusBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.04);
  const errorBg = parseColorToRgba(t.tokens.destructive, isDark ? 0.14 : 0.1);
  const errorBorder = parseColorToRgba(t.tokens.destructive, isDark ? 0.42 : 0.34);

  const errorText = () =>
    resolveErrorCopy(props.errorCode, localError(), props.errorMessage);

  return (
    <View
      testID="cookie-import-view"
      accessibilityLabel="Import YouTube Music cookies"
      style={{
        borderRadius: 18,
        borderWidth: 1,
        borderColor: t.tokens.border,
        backgroundColor: surfaceBg,
        padding: 20,
        gap: 16,
      }}
    >
      <View style={{ gap: 6 }}>
        <Text
          style={{
            fontSize: 16,
            fontWeight: "700",
            color: t.tokens.ink_active,
          }}
        >
          Import cookies
        </Text>
        <Text
          style={{
            fontSize: 13,
            lineHeight: 19,
            color: t.tokens.ink_middle,
          }}
        >
          Select a Netscape cookies.txt file exported from your browser, or paste your cookies directly below.
        </Text>
      </View>

      <View
        testID="cookie-import-pick-button"
        accessibilityLabel="Choose cookies.txt file"
        role="button"
        style={{
          height: 44,
          borderRadius: 12,
          backgroundColor: t.tokens.accent_vivid,
          alignItems: "center",
          justifyContent: "center",
          paddingLeft: 16,
          paddingRight: 16,
          opacity: isBusy() ? 0.55 : pickerHovered() ? 0.9 : 1,
        }}
        onMouseEnter={() => pickerHovered.set(true)}
        onMouseLeave={() => pickerHovered.set(false)}
        onPress={() => {
          void handlePickFile();
        }}
      >
        <Text
          style={{
            fontSize: 13,
            fontWeight: "700",
            color: t.tokens.on_accent,
          }}
        >
          Choose cookies.txt
        </Text>
      </View>

      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
        }}
      >
        <View
          style={{
            flex: 1,
            height: 1,
            backgroundColor: dividerColor,
          }}
        />
        <Text
          style={{
            fontSize: 11,
            fontWeight: "600",
            color: t.tokens.ink_distant,
          }}
        >
          Or paste cookies
        </Text>
        <View
          style={{
            flex: 1,
            height: 1,
            backgroundColor: dividerColor,
          }}
        />
      </View>

      <SecurePasteField
        theme={t}
        busy={isBusy()}
        onClear={() => {
          localError.set(null);
        }}
        onSubmitPayload={(kind, payload) => {
          if (isBusy()) return;
          localError.set(null);
          void runImport(kind, payload);
        }}
      />

      {isBusy() ? (
        <View
          testID="cookie-import-status"
          accessibilityLabel={props.statusText ?? "Verifying session"}
          style={{
            borderRadius: 12,
            borderWidth: 1,
            borderColor: t.tokens.border,
            backgroundColor: statusBg,
            paddingLeft: 12,
            paddingRight: 12,
            paddingTop: 9,
            paddingBottom: 9,
          }}
        >
          <Text
            style={{
              fontSize: 12,
              fontWeight: "600",
              color: t.tokens.ink_near,
            }}
          >
            {props.statusText ?? "Verifying session…"}
          </Text>
        </View>
      ) : null}

      {errorText() ? (
        <View
          testID="cookie-import-error"
          accessibilityLabel={errorText() ?? "Cookie import error"}
          style={{
            borderRadius: 12,
            borderWidth: 1,
            borderColor: errorBorder,
            backgroundColor: errorBg,
            paddingLeft: 12,
            paddingRight: 12,
            paddingTop: 9,
            paddingBottom: 9,
          }}
        >
          <Text
            style={{
              fontSize: 12,
              lineHeight: 17,
              color: t.tokens.destructive,
            }}
          >
            {errorText()}
          </Text>
        </View>
      ) : null}

      {props.onCancel ? (
        <View style={{ flexDirection: "row", justifyContent: "flex-end" }}>
          <View
            testID="cookie-import-cancel-button"
            accessibilityLabel="Cancel cookie import"
            role="button"
            style={{
              borderRadius: 10,
              borderWidth: 1,
              borderColor: t.tokens.border,
              paddingLeft: 12,
              paddingRight: 12,
              paddingTop: 7,
              paddingBottom: 7,
              opacity: isBusy() ? 0.55 : 1,
            }}
            onPress={() => {
              if (!isBusy()) props.onCancel?.();
            }}
          >
            <Text
              style={{
                fontSize: 12,
                fontWeight: "600",
                color: t.tokens.ink_middle,
              }}
            >
              Cancel
            </Text>
          </View>
        </View>
      ) : null}
    </View>
  );
}

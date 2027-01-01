// Secure paste field for sensitive cookie headers / Netscape cookies.txt / JSON exports.
// Never echoes raw credential values outside the input buffer and provides masked preview metadata.
import { Clipboard, Text, View, effect, signal } from "nsh";
import { Input } from "nsh/base";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import { PreetIcon } from "../icons/PreetIcons";
import {
  humanizeAuthError,
  maskSecretForPreview,
  validateCookiePayload,
} from "./account_model";

export interface SecurePasteFieldProps {
  readonly theme: ResolvedTheme;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onSubmit?: () => void;
  readonly placeholder?: string;
  readonly disabled?: boolean;
  readonly error?: string | null;
  readonly testID?: string;
}

type PasteFeedback = "idle" | "pasted" | "hint";

interface NavigatorClipboardLike {
  readonly readText?: () => Promise<string>;
}

function navigatorClipboard(): NavigatorClipboardLike | null {
  const nav = (globalThis as unknown as { navigator?: { clipboard?: NavigatorClipboardLike } }).navigator;
  return nav?.clipboard ?? null;
}

// Reads the clipboard on demand only — never cached in module scope.
async function readClipboardText(): Promise<string | null> {
  const navClip = navigatorClipboard();
  if (typeof navClip?.readText === "function") {
    try {
      const text = await navClip.readText();
      if (typeof text === "string") return text;
    } catch {
      // Web clipboard permission refused — fall through to the native clipboard module.
    }
  }
  try {
    if (typeof Clipboard?.readText === "function") {
      const text = await Clipboard.readText();
      if (typeof text === "string") return text;
    }
  } catch {
    // Clipboard unavailable or rejected.
  }
  return null;
}

export function SecurePasteField(props: SecurePasteFieldProps) {
  const revealed = signal(false);
  const pasteFeedback = signal<PasteFeedback>("idle");
  const t = props.theme;
  const hasValue = props.value.trim().length > 0;
  const preview = hasValue ? maskSecretForPreview(props.value) : "";
  const validation = hasValue ? validateCookiePayload(props.value) : null;
  const ready = validation?.ok === true;
  const errorText = props.error ? humanizeAuthError(props.error) : null;
  const validationHint =
    hasValue && validation && !validation.ok && !errorText
      ? humanizeAuthError(validation.message, "Check the pasted cookies before importing.")
      : null;

  let pasteResetTimer: number | undefined;
  const stopPasteTimer = () => {
    if (pasteResetTimer !== undefined) {
      clearTimeout(pasteResetTimer);
      pasteResetTimer = undefined;
    }
  };
  const resetPasteFeedbackLater = (delayMs: number) => {
    stopPasteTimer();
    pasteResetTimer = setTimeout(() => {
      pasteResetTimer = undefined;
      pasteFeedback.set("idle");
    }, delayMs);
  };
  effect(() => {
    return () => {
      stopPasteTimer();
    };
  });

  const handleChange = (next: string) => {
    if (pasteFeedback() === "hint") pasteFeedback.set("idle");
    props.onChange(next);
  };

  const handlePasteFromClipboard = async () => {
    if (props.disabled) return;
    stopPasteTimer();
    const text = await readClipboardText();
    if (typeof text === "string" && text.trim().length > 0) {
      props.onChange(text.trim());
      revealed.set(false);
      pasteFeedback.set("pasted");
      resetPasteFeedbackLater(2200);
      return;
    }
    pasteFeedback.set("hint");
    resetPasteFeedbackLater(4200);
  };

  const pasted = pasteFeedback() === "pasted";
  const borderColor = errorText
    ? t.tokens.destructive
    : ready
      ? parseColorToRgba(t.tokens.status_ok, 0.75)
      : hasValue
        ? parseColorToRgba(t.tokens.status_warning, 0.55)
        : t.tokens.border;
  const focusBorderColor = errorText
    ? t.tokens.destructive
    : ready
      ? t.tokens.status_ok
      : t.tokens.focus;

  return (
    <View testID={props.testID} style={{ gap: 8 }}>
      <View
        focusWithinStyle={{ borderColor: focusBorderColor }}
        style={{
          borderRadius: 12,
          borderWidth: 1,
          borderColor,
          backgroundColor: t.tokens.surface,
          paddingLeft: 12,
          paddingRight: 10,
          paddingTop: 10,
          paddingBottom: 10,
          gap: 8,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1 }}>
            <PreetIcon name="shield" size={14} color={t.tokens.accent_vivid} />
            <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_middle }}>
              Encrypted locally at rest
            </Text>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end", flexWrap: "wrap", gap: 6 }}>
            <View
              testID={props.testID ? `${props.testID}-paste` : undefined}
              role="button"
              disabled={props.disabled}
              accessibilityLabel="Paste from clipboard"
              onPress={() => {
                void handlePasteFromClipboard();
              }}
              hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.accent_vivid, 0.14) }}
              activeStyle={{ opacity: 0.8 }}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
                paddingLeft: 8,
                paddingRight: 8,
                paddingTop: 4,
                paddingBottom: 4,
                borderRadius: 6,
                borderWidth: 1,
                borderColor: pasted ? parseColorToRgba(t.tokens.status_ok, 0.6) : t.tokens.border,
                backgroundColor: pasted ? parseColorToRgba(t.tokens.status_ok, 0.14) : t.tokens.surface,
                opacity: props.disabled ? 0.5 : 1,
              }}
            >
              <PreetIcon
                name={pasted ? "check" : "corner_down_left"}
                size={12}
                color={pasted ? t.tokens.status_ok : t.tokens.accent_vivid}
              />
              <Text style={{ fontSize: 11, fontWeight: "600", color: pasted ? t.tokens.status_ok : t.tokens.ink_active }}>
                {pasted ? "Pasted ✓" : "Paste"}
              </Text>
            </View>
            {hasValue ? (
              <View
                testID={props.testID ? `${props.testID}-toggle-reveal` : undefined}
                role="button"
                accessibilityLabel={revealed() ? "Hide pasted value" : "Reveal pasted value"}
                onPress={() => revealed.set(!revealed())}
                hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.accent_vivid, 0.14) }}
                activeStyle={{ opacity: 0.8 }}
                style={{
                  paddingLeft: 8,
                  paddingRight: 8,
                  paddingTop: 4,
                  paddingBottom: 4,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor: t.tokens.border,
                }}
              >
                <Text style={{ fontSize: 11, fontWeight: "600", color: t.tokens.ink_active }}>
                  {revealed() ? "Mask" : "Show"}
                </Text>
              </View>
            ) : null}
            {hasValue ? (
              <View
                testID={props.testID ? `${props.testID}-clear` : undefined}
                role="button"
                accessibilityLabel="Clear pasted credentials"
                onPress={() => {
                  props.onChange("");
                  revealed.set(false);
                }}
                hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.destructive, 0.14) }}
                activeStyle={{ opacity: 0.8 }}
                style={{
                  paddingLeft: 8,
                  paddingRight: 8,
                  paddingTop: 4,
                  paddingBottom: 4,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor: t.tokens.border,
                }}
              >
                <Text style={{ fontSize: 11, fontWeight: "600", color: t.tokens.destructive }}>
                  Clear
                </Text>
              </View>
            ) : null}
          </View>
        </View>

        <Input
          testID={props.testID ? `${props.testID}-input` : undefined}
          value={props.value}
          disabled={props.disabled}
          masked={!revealed()}
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          placeholder={
            props.placeholder ?? "Paste Cookie header, Netscape cookies.txt, or JSON export"
          }
          accessibilityLabel="Sensitive cookie credential input"
          onChange={(e) => handleChange(e.value)}
          onSubmit={() => props.onSubmit?.()}
          style={{
            minHeight: 40,
            fontSize: 13,
            color: t.tokens.ink_active,
            placeholderColor: t.tokens.ink_distant,
            backgroundColor: t.tokens.surface,
          }}
        />
      </View>

      {pasteFeedback() === "hint" ? (
        <Text
          testID={props.testID ? `${props.testID}-paste-hint` : undefined}
          style={{ fontSize: 11, color: t.tokens.ink_distant }}
        >
          Press ⌘V to paste
        </Text>
      ) : null}

      {hasValue ? (
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <Text
            testID={props.testID ? `${props.testID}-preview` : undefined}
            style={{ fontSize: 11, color: t.tokens.ink_distant, flex: 1 }}
          >
            {preview}
          </Text>
          <View
            testID={props.testID ? `${props.testID}-readiness` : undefined}
            accessibilityLabel={ready ? "Pasted cookies look ready to import" : "Pasted cookies need attention"}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
              paddingLeft: 7,
              paddingRight: 7,
              paddingTop: 3,
              paddingBottom: 3,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: ready
                ? parseColorToRgba(t.tokens.status_ok, 0.6)
                : parseColorToRgba(t.tokens.status_warning, 0.6),
              backgroundColor: ready
                ? parseColorToRgba(t.tokens.status_ok, 0.14)
                : parseColorToRgba(t.tokens.status_warning, 0.14),
            }}
          >
            <PreetIcon
              name={ready ? "check" : "alert_circle"}
              size={11}
              color={ready ? t.tokens.status_ok : t.tokens.status_warning}
            />
            <Text
              style={{
                fontSize: 10,
                fontWeight: "700",
                color: ready ? t.tokens.status_ok : t.tokens.status_warning,
              }}
            >
              {ready ? "Ready" : "Needs attention"}
            </Text>
          </View>
        </View>
      ) : null}

      {validationHint ? (
        <Text
          testID={props.testID ? `${props.testID}-validation` : undefined}
          style={{ fontSize: 11, color: t.tokens.ink_middle }}
        >
          {validationHint}
        </Text>
      ) : null}

      {errorText ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <PreetIcon name="alert_circle" size={14} color={t.tokens.destructive} />
          <Text style={{ fontSize: 12, color: t.tokens.destructive, flex: 1 }}>
            {errorText}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

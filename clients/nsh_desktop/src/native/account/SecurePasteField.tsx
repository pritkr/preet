/**
 * Write-only masked cookie paste field for Preet account import.
 *
 * Security invariants:
 * - Raw cookie payloads are never displayed in visible text, tooltips,
 *   accessibility labels, error messages, or logs.
 * - Uses NSH `<Input masked={true} pasteBehavior="report">` so pasted cookies
 *   bypass visible rendering entirely; only a neutral "Cookies received" chip
 *   and Clear button are shown after input.
 * - Immediately clears the input buffer on submit or clear.
 *
 * Zero raw hex literals, zero blur, zero N40 tokens.
 */

import { Text, View, signal } from "nsh";
import { Input } from "nsh/base";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";

export type CookiePasteKind = "raw_cookie" | "json";

export interface SecurePasteFieldProps {
  readonly theme: ResolvedTheme;
  readonly busy?: boolean;
  readonly disabled?: boolean;
  readonly onSubmitPayload: (kind: CookiePasteKind, payload: string) => void;
  readonly onClear?: () => void;
}

function detectPayloadKind(payload: string): CookiePasteKind {
  const trimmed = payload.trimStart();
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    return "json";
  }
  return "raw_cookie";
}

export function SecurePasteField(props: SecurePasteFieldProps) {
  // Keep raw payload outside reactive UI signals so it is never rendered.
  let pendingPayload = "";
  let payloadFromPaste = false;
  const hasPayload = signal(false);
  const inputValue = signal("");
  const clearHovered = signal(false);
  const submitHovered = signal(false);

  const isDisabled = () => Boolean(props.busy || props.disabled);

  const clearBuffer = () => {
    pendingPayload = "";
    payloadFromPaste = false;
    hasPayload.set(false);
    inputValue.set("");
  };

  const handleClear = () => {
    clearBuffer();
    props.onClear?.();
  };

  const handleSubmit = () => {
    if (isDisabled()) return;
    const payload = pendingPayload;
    if (payload.trim().length === 0) return;

    const kind = detectPayloadKind(payload);
    // Clear local buffer immediately before handing payload to the importer.
    clearBuffer();
    props.onSubmitPayload(kind, payload);
  };

  const t = props.theme;
  const isDark = t.polarity === "dark";
  const inputBg = parseColorToRgba(t.tokens.foundation, isDark ? 0.56 : 0.72);
  const inputBorder = t.tokens.border;
  const chipBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.06);
  const chipBorder = parseColorToRgba(t.tokens.ink_active, isDark ? 0.16 : 0.14);
  const clearBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.04);
  const clearHoverBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.09);

  return (
    <View
      testID="secure-paste-field"
      style={{
        gap: 10,
      }}
    >
      <Input
        testID="secure-paste-input"
        value={inputValue()}
        masked={true}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        pasteBehavior="report"
        returnKeyType="done"
        submitBehavior="blurAndSubmit"
        placeholder="Paste Cookie header or JSON export"
        accessibilityLabel="Write-only masked cookie input"
        style={{
          height: 44,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: inputBorder,
          backgroundColor: inputBg,
          paddingLeft: 14,
          paddingRight: 14,
          fontSize: 13,
          color: t.tokens.ink_active,
        }}
        onPaste={(e) => {
          if (isDisabled()) return;
          const pasted = e.text;
          if (pasted.trim().length === 0) return;
          pendingPayload = pasted;
          payloadFromPaste = true;
          hasPayload.set(true);
          // Never mirror pasted cookies into the visible input value.
          inputValue.set("");
        }}
        onChange={(e) => {
          if (isDisabled()) return;
          const next = e.value;
          if (next.length === 0) {
            if (!payloadFromPaste) {
              pendingPayload = "";
              hasPayload.set(false);
            }
            inputValue.set("");
            return;
          }
          pendingPayload = next;
          payloadFromPaste = false;
          hasPayload.set(next.trim().length > 0);
          inputValue.set(next);
        }}
        onSubmit={() => {
          handleSubmit();
        }}
      />

      {hasPayload() ? (
        <View
          testID="secure-paste-received-row"
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
          }}
        >
          <View
            testID="secure-paste-received-chip"
            accessibilityLabel="Cookies received"
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: chipBorder,
              backgroundColor: chipBg,
              paddingLeft: 10,
              paddingRight: 10,
              paddingTop: 5,
              paddingBottom: 5,
            }}
          >
            <View
              style={{
                width: 6,
                height: 6,
                borderRadius: 999,
                backgroundColor: t.tokens.status_ok,
              }}
            />
            <Text
              style={{
                fontSize: 12,
                fontWeight: "600",
                color: t.tokens.ink_near,
                numberOfLines: 1,
              }}
            >
              Cookies received
            </Text>
          </View>

          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
            }}
          >
            <View
              testID="secure-paste-clear-button"
              accessibilityLabel="Clear pasted cookies"
              role="button"
              style={{
                borderRadius: 10,
                borderWidth: 1,
                borderColor: t.tokens.border,
                backgroundColor: clearHovered() ? clearHoverBg : clearBg,
                paddingLeft: 12,
                paddingRight: 12,
                paddingTop: 7,
                paddingBottom: 7,
                opacity: isDisabled() ? 0.55 : 1,
              }}
              onMouseEnter={() => clearHovered.set(true)}
              onMouseLeave={() => clearHovered.set(false)}
              onPress={() => {
                if (!isDisabled()) handleClear();
              }}
            >
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: "600",
                  color: t.tokens.ink_near,
                }}
              >
                Clear
              </Text>
            </View>

            <View
              testID="secure-paste-submit-button"
              accessibilityLabel="Import pasted cookies"
              role="button"
              style={{
                borderRadius: 10,
                backgroundColor: t.tokens.accent_vivid,
                paddingLeft: 14,
                paddingRight: 14,
                paddingTop: 7,
                paddingBottom: 7,
                opacity: isDisabled() ? 0.55 : submitHovered() ? 0.9 : 1,
              }}
              onMouseEnter={() => submitHovered.set(true)}
              onMouseLeave={() => submitHovered.set(false)}
              onPress={handleSubmit}
            >
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: "700",
                  color: t.tokens.on_accent,
                }}
              >
                {props.busy ? "Verifying…" : "Import cookies"}
              </Text>
            </View>
          </View>
        </View>
      ) : (
        <Text
          style={{
            fontSize: 12,
            lineHeight: 17,
            color: t.tokens.ink_distant,
          }}
        >
          Input is masked and write-only. Pasted cookies are never displayed.
        </Text>
      )}
    </View>
  );
}

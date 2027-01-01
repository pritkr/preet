// Cookie header / Netscape cookies.txt / JSON import view with strict format detection.
import { Text, View, signal } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import { PreetIcon } from "../icons/PreetIcons";
import {
  type CookieInputKind,
  detectCookiePayloadKind,
  humanizeAuthError,
  validateCookiePayload,
} from "./account_model";
import { SecurePasteField } from "./SecurePasteField";

export interface CookieImportViewProps {
  readonly theme: ResolvedTheme;
  readonly busy?: boolean;
  readonly error?: string | null;
  readonly onImport: (kind: CookieInputKind, payload: string) => void;
  readonly testID?: string;
}

const FORMAT_OPTIONS: readonly { readonly id: CookieInputKind; readonly label: string }[] = [
  { id: "raw_cookie", label: "Cookie Header" },
  { id: "netscape_file", label: "Netscape cookies.txt" },
  { id: "json", label: "JSON Export" },
];

interface StepLabelProps {
  readonly theme: ResolvedTheme;
  readonly index: number;
  readonly label: string;
  readonly testID?: string;
}

function StepLabel(props: StepLabelProps) {
  const t = props.theme;
  return (
    <View testID={props.testID} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <View
        style={{
          width: 18,
          height: 18,
          borderRadius: 999,
          alignItems: "center",
          justifyContent: "center",
          borderWidth: 1,
          borderColor: parseColorToRgba(t.tokens.accent_vivid, 0.45),
          backgroundColor: parseColorToRgba(t.tokens.accent_vivid, 0.14),
        }}
      >
        <Text
          style={{
            fontSize: 10,
            fontWeight: "700",
            color: t.tokens.accent_vivid,
            fontVariant: ["tabular-nums"],
          }}
        >
          {props.index}
        </Text>
      </View>
      <Text style={{ fontSize: 11, fontWeight: "600", color: t.tokens.ink_middle }}>
        {props.label}
      </Text>
    </View>
  );
}

export function CookieImportView(props: CookieImportViewProps) {
  const payload = signal("");
  const selectedKind = signal<CookieInputKind>("raw_cookie");
  const localError = signal<string | null>(null);
  const t = props.theme;

  const detected = detectCookiePayloadKind(payload());
  const effectiveKind = detected ?? selectedKind();
  const validation = validateCookiePayload(payload());
  const canSubmit = validation.ok && !props.busy;
  const humanError = props.error ? humanizeAuthError(props.error) : null;
  const fieldError = localError() ?? humanError;

  const submit = () => {
    if (props.busy) return;
    const clean = payload().trim();
    const check = validateCookiePayload(clean);
    if (!check.ok) {
      localError.set(check.message ?? "Check the pasted cookies before importing.");
      return;
    }
    localError.set(null);
    props.onImport(check.kind ?? effectiveKind, clean);
  };

  return (
    <View testID={props.testID} style={{ gap: 14 }}>
      <View
        style={{
          borderRadius: 14,
          borderWidth: 1,
          borderColor: t.tokens.border,
          backgroundColor: t.tokens.elevated,
          padding: 16,
          gap: 12,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <View
            style={{
              width: 36,
              height: 36,
              borderRadius: 999,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: parseColorToRgba(t.tokens.accent_vivid, 0.16),
            }}
          >
            <PreetIcon name="shield" size={18} color={t.tokens.accent_vivid} />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ fontSize: 15, fontWeight: "700", color: t.tokens.ink_active }}>
              Import cookies
            </Text>
            <Text style={{ fontSize: 12, color: t.tokens.ink_distant }}>
              Paste a Cookie header, Netscape cookies.txt content, or browser JSON export.
            </Text>
          </View>
          {detected ? (
            <View
              testID={props.testID ? `${props.testID}-autodetected` : undefined}
              accessibilityLabel="Cookie format auto-detected"
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
                paddingLeft: 8,
                paddingRight: 8,
                paddingTop: 4,
                paddingBottom: 4,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: parseColorToRgba(t.tokens.status_ok, 0.55),
                backgroundColor: parseColorToRgba(t.tokens.status_ok, 0.14),
              }}
            >
              <PreetIcon name="sparkles" size={11} color={t.tokens.status_ok} />
              <Text style={{ fontSize: 10, fontWeight: "700", color: t.tokens.status_ok }}>
                Auto-detected
              </Text>
            </View>
          ) : null}
        </View>

        <StepLabel
          theme={t}
          index={1}
          label="Choose or auto-detect format"
          testID={props.testID ? `${props.testID}-step-1` : undefined}
        />

        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          <Each of={FORMAT_OPTIONS} key={(opt) => opt.id}>
            {(opt) => {
              const option = opt();
              const active = effectiveKind === option.id;
              return (
                <View
                  testID={props.testID ? `${props.testID}-kind-${option.id}` : undefined}
                  role="button"
                  accessibilityLabel={`Select ${option.label} format`}
                  accessibilityState={{ selected: active }}
                  onPress={() => selectedKind.set(option.id)}
                  hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.accent_vivid, 0.14) }}
                  activeStyle={{ opacity: 0.85 }}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 4,
                    paddingLeft: 10,
                    paddingRight: 10,
                    paddingTop: 5,
                    paddingBottom: 5,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: active ? t.tokens.accent_vivid : t.tokens.border,
                    backgroundColor: active
                      ? parseColorToRgba(t.tokens.accent_vivid, 0.16)
                      : t.tokens.surface,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: active ? "700" : "600",
                      color: active ? t.tokens.accent_vivid : t.tokens.ink_middle,
                    }}
                  >
                    {option.label}
                  </Text>
                  {active && detected === option.id ? (
                    <PreetIcon name="check" size={11} color={t.tokens.accent_vivid} />
                  ) : null}
                </View>
              );
            }}
          </Each>
        </View>

        <StepLabel
          theme={t}
          index={2}
          label="Paste securely"
          testID={props.testID ? `${props.testID}-step-2` : undefined}
        />

        <SecurePasteField
          theme={t}
          value={payload()}
          onChange={(val) => {
            payload.set(val);
            if (localError()) localError.set(null);
          }}
          onSubmit={submit}
          disabled={props.busy}
          error={fieldError}
          testID={props.testID ? `${props.testID}-field` : undefined}
        />

        <StepLabel
          theme={t}
          index={3}
          label="Verify & import"
          testID={props.testID ? `${props.testID}-step-3` : undefined}
        />

        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          <Text style={{ fontSize: 11, color: t.tokens.ink_distant, flex: 1 }}>
            Required: SAPISID (or __Secure-3PAPISID). Never logged or sent off-device.
          </Text>
          <View
            testID={props.testID ? `${props.testID}-submit` : undefined}
            role="button"
            disabled={!canSubmit}
            accessibilityLabel="Verify and import cookies"
            accessibilityState={{ disabled: !canSubmit }}
            onPress={() => {
              if (canSubmit) submit();
            }}
            hoverStyle={{ opacity: 0.92 }}
            activeStyle={{ opacity: 0.8 }}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              paddingLeft: 16,
              paddingRight: 16,
              paddingTop: 9,
              paddingBottom: 9,
              borderRadius: 10,
              backgroundColor: t.tokens.accent_vivid,
              opacity: canSubmit ? 1 : 0.5,
            }}
          >
            <PreetIcon name="log_in" size={14} color={t.tokens.on_accent} />
            <Text style={{ fontSize: 13, fontWeight: "700", color: t.tokens.on_accent }}>
              {props.busy ? "Verifying…" : "Verify & Import"}
            </Text>
          </View>
        </View>
      </View>
    </View>
  );
}

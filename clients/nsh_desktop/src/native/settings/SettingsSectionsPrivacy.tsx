// Preet desktop v1 Privacy settings: privacy proxy, k-anonymous community
// lookups, watch history pacing, and local-only history mode.
// Semantic tokens only; zero raw color literals; no backdrop effects; 44pt targets.
import { Text, View } from "nsh";
import { Input } from "nsh/base";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import {
  PRIVACY_PROXY_KIND_OPTIONS,
  isValidPrivacyInstanceUrl,
  type PrivacyPreferences,
  type PrivacyPreferencesPatch,
} from "./settings_model";
import {
  SettingCard,
  SettingRow,
  SettingToggleRow,
  settingRowFrame,
} from "./SettingsPrimitives";

const hoverTint = (t: ResolvedTheme, isDark: boolean): string =>
  parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.14 : 0.1);

export interface PrivacyProxyTestState {
  readonly status: "idle" | "testing" | "reachable" | "unreachable";
  readonly latencyMs?: number | null;
  readonly message?: string;
}

export interface SettingsPrivacySectionProps {
  readonly theme: ResolvedTheme;
  readonly value: PrivacyPreferences;
  readonly onChange: (patch: PrivacyPreferencesPatch) => void;
  readonly onTestProxy?: () => void;
  readonly proxyTest?: PrivacyProxyTestState;
  readonly disabled?: boolean;
}

const rowTextStyles = (t: ResolvedTheme) => ({
  title: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: "600",
    color: t.tokens.ink_active,
    numberOfLines: 1,
    textOverflow: "ellipsis",
  } as const,
  description: {
    fontSize: 12,
    lineHeight: 17,
    color: t.tokens.ink_distant,
  } as const,
});

export function SettingsPrivacySection(props: SettingsPrivacySectionProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const text = rowTextStyles(t);
  const v = () => props.value;
  const trimmedUrl = () => v().privacyProxyInstanceUrl.trim();
  const urlEmpty = () => trimmedUrl().length === 0;
  const urlValid = () => isValidPrivacyInstanceUrl(trimmedUrl());

  const kindLabel = () =>
    PRIVACY_PROXY_KIND_OPTIONS.find((option) => option.value === v().privacyProxyKind)?.label ??
    "Off";

  const urlStatusText = () => {
    if (urlEmpty()) {
      return "HTTPS origin only. Loopback, private, and local hosts are blocked.";
    }
    if (urlValid()) {
      return "Valid public HTTPS origin.";
    }
    return "Use a public HTTPS origin with no path, query, credentials, extra port, or local address.";
  };
  const urlStatusColor = () => {
    if (urlEmpty()) return t.tokens.ink_distant;
    return urlValid() ? t.tokens.status_ok : t.tokens.destructive;
  };

  const proxyTest = () => props.proxyTest;
  const testing = () => proxyTest()?.status === "testing";
  const testDisabled = () => !urlValid() || testing() || !props.onTestProxy;
  const testStatusText = () => {
    const state = proxyTest();
    if (!state) return "";
    if (state.status === "testing") return "Testing connection…";
    if (state.status === "reachable") {
      const ms =
        typeof state.latencyMs === "number" && Number.isFinite(state.latencyMs)
          ? `${Math.max(0, Math.round(state.latencyMs))} ms`
          : "";
      const base = ms.length > 0 ? `Reachable · ${ms}` : "Reachable";
      return state.message ? `${base} · ${state.message}` : base;
    }
    if (state.status === "unreachable") {
      return state.message && state.message.length > 0 ? state.message : "Unreachable";
    }
    return state.message ?? "";
  };
  const testStatusColor = () => {
    const state = proxyTest();
    if (!state) return t.tokens.ink_distant;
    if (state.status === "reachable") return t.tokens.status_ok;
    if (state.status === "unreachable") return t.tokens.destructive;
    return t.tokens.ink_distant;
  };

  return (
    <View testID="settings-section-privacy" style={{ gap: 16 }}>
      <SettingCard
        theme={t}
        testID="settings-privacy-proxy-card"
        icon="shield"
        title="Privacy Proxy"
        subtitle="Route catalog and media requests through a third-party public frontend instead of YouTube directly. The proxy operator can still see your IP address and requests."
      >
        <SettingToggleRow
          theme={t}
          testID="pref-privacy-proxy-enabled"
          title="Use privacy proxy"
          description="Send catalog and media requests through the selected public frontend instead of contacting YouTube directly. Pick a provider and valid HTTPS origin below."
          checked={v().privacyProxyEnabled}
          disabled={props.disabled}
          onChange={(privacyProxyEnabled) => props.onChange({ privacyProxyEnabled })}
        />
        <SettingRow
          theme={t}
          title="Proxy provider"
          description="Piped and Invidious are community-run public frontends."
          disabled={props.disabled}
          testID="pref-privacy-proxy-kind"
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 3,
              padding: 3,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.08),
              backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.04),
            }}
          >
            <Each of={PRIVACY_PROXY_KIND_OPTIONS} key={(option) => option.value}>
              {(option) => {
                const selected = () => v().privacyProxyKind === option().value;
                return (
                  <View
                    role="button"
                    testID={`pref-privacy-proxy-kind-${option().value}`}
                    accessibilityLabel={option().label}
                    accessibilityState={{ selected: selected(), disabled: !!props.disabled }}
                    disabled={props.disabled}
                    onPress={() => {
                      if (props.disabled) return;
                      if (!selected()) props.onChange({ privacyProxyKind: option().value });
                    }}
                    hoverStyle={
                      selected()
                        ? { opacity: 0.94 }
                        : {
                            backgroundColor: hoverTint(t, isDark),
                          }
                    }
                    activeStyle={{ opacity: 0.86 }}
                    focusVisibleStyle={{ borderWidth: 1, borderColor: t.tokens.focus }}
                    hitSlop={4}
                    style={{
                      alignItems: "center",
                      justifyContent: "center",
                      borderRadius: 9,
                      borderWidth: 1,
                      borderColor: selected() ? t.tokens.accent_vivid : "transparent",
                      backgroundColor: selected() ? t.tokens.accent_vivid : "transparent",
                      minHeight: 44,
                      minWidth: 44,
                      paddingLeft: 12,
                      paddingRight: 12,
                      paddingTop: 6,
                      paddingBottom: 6,
                      opacity: props.disabled ? 0.55 : 1,
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 12,
                        lineHeight: 16,
                        fontWeight: "600",
                        color: selected() ? t.tokens.on_accent : t.tokens.ink_near,
                      }}
                    >
                      {option().label}
                    </Text>
                  </View>
                );
              }}
            </Each>
          </View>
        </SettingRow>
        <View
          testID="pref-privacy-proxy-url-row"
          style={{
            ...settingRowFrame(t, { last: true, disabled: props.disabled }),
            marginLeft: 20,
            marginRight: 20,
            borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.07),
            gap: 10,
          }}
        >
          <View style={{ gap: 2 }}>
            <Text style={text.title}>Instance URL</Text>
            <Text style={text.description}>
              {kindLabel() === "Off"
                ? "Pick Piped or Invidious, then enter its public HTTPS origin."
                : `Public HTTPS origin for the ${kindLabel()} API.`}
            </Text>
          </View>
          <Input
            testID="pref-privacy-proxy-url"
            value={v().privacyProxyInstanceUrl}
            placeholder="https://pipedapi.kavin.rocks"
            accessibilityLabel="Privacy proxy instance URL"
            autoCapitalize="none"
            autoCorrect={false}
            onChange={(event) => {
              if (props.disabled) return;
              props.onChange({ privacyProxyInstanceUrl: event.value });
            }}
            style={{
              width: "100%",
              height: 44,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: urlValid() ? t.tokens.status_ok : t.tokens.border,
              backgroundColor: t.tokens.popover,
              color: t.tokens.ink_active,
              placeholderColor: t.tokens.ink_distant,
              paddingLeft: 12,
              paddingRight: 12,
              fontSize: 13,
              opacity: props.disabled ? 0.55 : 1,
            }}
          />
          <Text
            testID="pref-privacy-proxy-url-status"
            accessibilityLabel={urlStatusText()}
            style={{
              fontSize: 12,
              lineHeight: 17,
              color: urlStatusColor(),
            }}
          >
            {urlStatusText()}
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
            <If when={props.onTestProxy !== undefined}>
              <View
                role="button"
                testID="pref-privacy-proxy-test"
                accessibilityLabel="Test connection"
                accessibilityState={{ disabled: testDisabled(), busy: testing() }}
                disabled={testDisabled()}
                onPress={() => {
                  if (testDisabled()) return;
                  props.onTestProxy?.();
                }}
                hitSlop={4}
                hoverStyle={{
                  backgroundColor: hoverTint(t, isDark),
                  borderColor: t.tokens.accent_vivid,
                }}
                activeStyle={{ opacity: 0.86 }}
                focusVisibleStyle={{ borderWidth: 1, borderColor: t.tokens.focus }}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 6,
                  minHeight: 44,
                  minWidth: 44,
                  height: 44,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.14 : 0.12),
                  backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.05),
                  paddingLeft: 16,
                  paddingRight: 16,
                  opacity: testDisabled() ? 0.55 : 1,
                }}
              >
                <Text
                  style={{
                    fontSize: 12,
                    lineHeight: 16,
                    fontWeight: "600",
                    color: t.tokens.ink_active,
                  }}
                >
                  {testing() ? "Testing…" : "Test connection"}
                </Text>
              </View>
            </If>
            <If when={testStatusText().length > 0}>
              <Text
                testID="pref-privacy-proxy-test-status"
                accessibilityLabel={testStatusText()}
                style={{
                  fontSize: 12,
                  lineHeight: 17,
                  fontWeight: "600",
                  color: testStatusColor(),
                }}
              >
                {testStatusText()}
              </Text>
            </If>
          </View>
        </View>
      </SettingCard>

      <SettingCard
        theme={t}
        testID="settings-privacy-community-card"
        icon="users"
        title="Community & K-Anonymous"
        subtitle="Optional community lookups send only a short hash prefix—never your account identity or full video ID."
      >
        <SettingToggleRow
          theme={t}
          testID="pref-sponsorblock"
          title="SponsorBlock"
          description="Skip crowd-sourced sponsor segments using k-anonymous lookups: only a 4-character SHA-256 prefix of the video ID is sent. Your full video ID never leaves this device."
          checked={v().sponsorBlockEnabled}
          disabled={props.disabled}
          onChange={(sponsorBlockEnabled) => props.onChange({ sponsorBlockEnabled })}
        />
        <SettingToggleRow
          theme={t}
          testID="pref-dearrow"
          title="DeArrow titles & thumbnails"
          description="Replace clickbait titles and thumbnails with community submissions using k-anonymous lookups: only a 4-character SHA-256 prefix of the video ID is sent. Your full video ID never leaves this device."
          checked={v().deArrowEnabled}
          disabled={props.disabled}
          last={true}
          onChange={(deArrowEnabled) => props.onChange({ deArrowEnabled })}
        />
      </SettingCard>

      <SettingCard
        theme={t}
        testID="settings-privacy-history-card"
        icon="clock"
        title="Watch History & Local Mode"
        subtitle="Control what Preet records locally. Play counts, timestamps, and listening history stay in your database on this device."
      >
        <SettingToggleRow
          theme={t}
          testID="pref-watch-history-paused"
          title="Pause watch history"
          description="Stop adding newly played tracks and videos to local history while enabled. Existing history stays until you clear it."
          checked={v().watchHistoryPaused}
          disabled={props.disabled}
          onChange={(watchHistoryPaused) => props.onChange({ watchHistoryPaused })}
        />
        <SettingToggleRow
          theme={t}
          testID="pref-local-only-history"
          title="Local-only history mode"
          description="Keep listening history strictly on this device. Play activity is never uploaded or synced to YouTube or Google accounts."
          checked={v().localOnlyHistoryMode}
          disabled={props.disabled}
          last={true}
          onChange={(localOnlyHistoryMode) => props.onChange({ localOnlyHistoryMode })}
        />
      </SettingCard>
    </View>
  );
}

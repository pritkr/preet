/**
 * NSH 0.10.0 Settings view for Preet preferences.
 *
 * Uses semantic tokens from `ResolvedTheme` only:
 * - Zero raw hex literals
 * - Zero blur inside individual rows or option tiles
 * - Zero external scrobbler integrations
 * - No React `key` props; `numberOfLines` inside `style`; `accessibilityLabel` on controls
 */

import { Scroll, Text, View } from "nsh";
import { Switch } from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import { BG_MODE_OPTIONS, type BgMode } from "../command_palette";

export type SettingsAuthMode = "AnonymousOnly" | "Authenticated";
export type SettingsUpdatePolicy = "Manual" | "Notify" | "AutoStage";
export type SettingsTransportBackend = "preetd_uds" | "dev_media_bridge";
export type SettingsImportStage = "idle" | "preview_ready" | "applied";

export interface SettingsViewProps {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;

  // 1. Appearance & Materials
  readonly bgMode: BgMode;
  readonly reducedMotion: boolean;
  readonly opaqueFallback: boolean;
  readonly onSelectBgMode: (mode: BgMode) => void;
  readonly onToggleReducedMotion: (checked: boolean) => void;
  readonly onToggleOpaqueFallback: (checked: boolean) => void;
  readonly onTogglePolarity: () => void;

  // 2. Playback & Audio Safety
  readonly limiterActive?: boolean;
  readonly volumePct: number;
  readonly activeOutputDevice?: string;
  readonly deviceSwitchNotice?: string | null;
  readonly sponsorBlockEnabled: boolean;
  readonly onSimulateDeviceSwitch: () => void;
  readonly onToggleSponsorBlock: (checked: boolean) => void;

  // 3. Privacy & Account
  readonly authMode: SettingsAuthMode;
  readonly brandAccountStatus?: string;
  readonly onSelectAuthMode: (mode: SettingsAuthMode) => void;

  // 4. Library Import (OPML / NewPipe N33)
  readonly importStage?: SettingsImportStage;
  readonly importSummary?: string | null;
  readonly onPreviewImport: () => void;
  readonly onApplyImport: () => void;

  // 5. Smooth Updates
  readonly updatePolicy: SettingsUpdatePolicy;
  readonly updatePillVisible: boolean;
  readonly rollbackStatus?: string;
  readonly onSelectUpdatePolicy: (policy: SettingsUpdatePolicy) => void;
  readonly onToggleUpdatePill: () => void;

  // 6. Transport / Backend
  readonly activeBackend: SettingsTransportBackend;
  readonly preetdUdsStatus?: string;
  readonly devMediaBridgeStatus?: string;
}

const UPDATE_POLICIES: readonly SettingsUpdatePolicy[] = [
  "Manual",
  "Notify",
  "AutoStage",
];

const UPDATE_POLICY_LABELS: Record<SettingsUpdatePolicy, string> = {
  Manual: "Manual",
  Notify: "Notify me",
  AutoStage: "Download automatically",
};

const AUTH_MODES: readonly {
  readonly id: SettingsAuthMode;
  readonly label: string;
}[] = [
  { id: "AnonymousOnly", label: "Private browsing" },
  { id: "Authenticated", label: "Signed in" },
];

type BadgeTone = "ok" | "warning" | "accent" | "neutral";

function StatusBadge(props: {
  readonly theme: ResolvedTheme;
  readonly label: string;
  readonly tone: BadgeTone;
}) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const baseColor =
    props.tone === "ok"
      ? t.tokens.status_ok
      : props.tone === "warning"
        ? t.tokens.status_warning
        : props.tone === "accent"
          ? t.tokens.accent_vivid
          : t.tokens.ink_middle;
  const bg = parseColorToRgba(baseColor, isDark ? 0.16 : 0.12);
  const border = parseColorToRgba(baseColor, isDark ? 0.48 : 0.38);

  return (
    <View
      style={{
        borderRadius: 999,
        borderWidth: 1,
        borderColor: border,
        backgroundColor: bg,
        paddingLeft: 10,
        paddingRight: 10,
        paddingTop: 3,
        paddingBottom: 3,
      }}
    >
      <Text
        style={{
          fontSize: 11,
          fontWeight: "600",
          color: baseColor,
        }}
      >
        {props.label}
      </Text>
    </View>
  );
}

function SectionCard(props: {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly testID: string;
  readonly title: string;
  readonly subtitle: string;
  readonly badge?: { readonly label: string; readonly tone: BadgeTone };
  readonly children?: JSX.Element | JSX.Element[];
}) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const useFrost = props.allowAmbient && t.renderTier !== "TierE:SolidFoundation";
  const cardBg = parseColorToRgba(
    t.tokens.elevated,
    useFrost ? (isDark ? 0.46 : 0.72) : 0.96,
  );
  const cardBorder = parseColorToRgba(t.tokens.border, isDark ? 0.85 : 0.92);
  const topHighlight = parseColorToRgba(
    t.tokens.hairline_top,
    isDark ? 0.18 : 0.65,
  );

  return (
    <View
      testID={props.testID}
      accessibilityLabel={props.title}
      style={{
        borderRadius: 18,
        borderWidth: 1,
        borderColor: cardBorder,
        borderTopColor: topHighlight,
        backgroundColor: cardBg,
        padding: 20,
        gap: 14,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "flex-start",
          justifyContent: "space-between",
          gap: 12,
        }}
      >
        <View style={{ flex: 1, gap: 3 }}>
          <Text
            style={{
              fontSize: 16,
              fontWeight: "700",
              color: t.tokens.ink_active,
            }}
          >
            {props.title}
          </Text>
          <Text
            style={{
              fontSize: 12,
              lineHeight: 17,
              color: t.tokens.ink_middle,
            }}
          >
            {props.subtitle}
          </Text>
        </View>
        {props.badge && (
          <StatusBadge
            theme={t}
            label={props.badge.label}
            tone={props.badge.tone}
          />
        )}
      </View>
      {props.children}
    </View>
  );
}

function SettingRow(props: {
  readonly theme: ResolvedTheme;
  readonly label: string;
  readonly description?: string;
  readonly divider?: boolean;
  readonly trailing: JSX.Element;
}) {
  const t = props.theme;
  const dividerColor = parseColorToRgba(t.tokens.border, 0.55);

  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 16,
        paddingTop: props.divider ? 12 : 2,
        borderTopWidth: props.divider ? 1 : 0,
        borderTopColor: dividerColor,
      }}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text
          style={{
            fontSize: 13,
            fontWeight: "600",
            color: t.tokens.ink_near,
          }}
        >
          {props.label}
        </Text>
        {props.description && (
          <Text
            style={{
              fontSize: 12,
              lineHeight: 16,
              color: t.tokens.ink_distant,
            }}
          >
            {props.description}
          </Text>
        )}
      </View>
      {props.trailing}
    </View>
  );
}

function SettingSwitch(props: {
  readonly theme: ResolvedTheme;
  readonly checked: boolean;
  readonly accessibilityLabel: string;
  readonly testID: string;
  readonly onChange: (checked: boolean) => void;
}) {
  const t = props.theme;
  return (
    <Switch
      testID={props.testID}
      checked={props.checked}
      onChange={(e: { checked: boolean }) => props.onChange(e.checked)}
      accessibilityLabel={props.accessibilityLabel}
      trackStyle={{
        width: 40,
        height: 22,
        borderRadius: 999,
        backgroundColor: props.checked
          ? t.tokens.accent_vivid
          : t.tokens.border,
        padding: 2,
        justifyContent: "center",
      }}
      thumbStyle={{
        width: 18,
        height: 18,
        borderRadius: 999,
        backgroundColor: t.tokens.on_accent,
        transform: props.checked ? "translateX(18px)" : "translateX(0px)",
      }}
    />
  );
}

function OptionChip(props: {
  readonly theme: ResolvedTheme;
  readonly label: string;
  readonly active: boolean;
  readonly disabled?: boolean;
  readonly testID?: string;
  readonly accessibilityLabel?: string;
  readonly onPress: () => void;
}) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const inactiveBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.04);
  const inactiveBorder = parseColorToRgba(t.tokens.border, isDark ? 0.72 : 0.85);

  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityState={{
        selected: props.active,
        disabled: Boolean(props.disabled),
      }}
      onPress={() => {
        if (!props.disabled) props.onPress();
      }}
      style={{
        borderRadius: 10,
        borderWidth: 1,
        borderColor: props.active ? t.tokens.accent_vivid : inactiveBorder,
        backgroundColor: props.active ? t.tokens.accent_vivid : inactiveBg,
        paddingLeft: 12,
        paddingRight: 12,
        paddingTop: 7,
        paddingBottom: 7,
        opacity: props.disabled ? 0.45 : 1,
      }}
    >
      <Text
        style={{
          fontSize: 12,
          fontWeight: "600",
          color: props.active ? t.tokens.on_accent : t.tokens.ink_active,
        }}
      >
        {props.label}
      </Text>
    </View>
  );
}

function ReadoutNote(props: {
  readonly theme: ResolvedTheme;
  readonly text: string;
  readonly tone?: BadgeTone;
}) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const tintBase =
    props.tone === "ok"
      ? t.tokens.status_ok
      : props.tone === "warning"
        ? t.tokens.status_warning
        : t.tokens.ink_active;
  const bg = parseColorToRgba(
    tintBase,
    props.tone === "ok" || props.tone === "warning"
      ? isDark
        ? 0.14
        : 0.1
      : isDark
        ? 0.05
        : 0.035,
  );
  const border = parseColorToRgba(
    props.tone === "ok" || props.tone === "warning"
      ? tintBase
      : t.tokens.border,
    props.tone === "ok" || props.tone === "warning" ? 0.4 : 0.65,
  );
  const textColor =
    props.tone === "ok"
      ? t.tokens.status_ok
      : props.tone === "warning"
        ? t.tokens.status_warning
        : t.tokens.ink_middle;

  return (
    <View
      style={{
        borderRadius: 10,
        borderWidth: 1,
        borderColor: border,
        backgroundColor: bg,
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
          color: textColor,
        }}
      >
        {props.text}
      </Text>
    </View>
  );
}

export function SettingsView(props: SettingsViewProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const limiterActive = props.limiterActive ?? true;
  const importStage = props.importStage ?? "idle";
  const safeVolume = Number.isFinite(props.volumePct)
    ? Math.max(0, Math.min(200, Math.round(props.volumePct)))
    : 100;
  const boostActive = safeVolume > 100;

  return (
    <Scroll
      testID="settings-view"
      accessibilityLabel="Preet Settings"
      style={{ flex: 1 }}
    >
      <View
        style={{
          paddingLeft: 28,
          paddingRight: 28,
          paddingTop: 22,
          paddingBottom: 112,
          gap: 16,
        }}
      >
      {/* Header */}
      <View style={{ gap: 4, paddingBottom: 4 }}>
        <Text
          style={{
            fontSize: 28,
            fontWeight: "700",
            color: t.tokens.ink_active,
          }}
        >
          Settings
        </Text>
        <Text
          style={{
            fontSize: 13,
            color: t.tokens.ink_middle,
          }}
        >
          Appearance, playback, privacy, library, and updates.
        </Text>
      </View>

      {/* 1. Appearance */}
      <SectionCard
        theme={t}
        allowAmbient={props.allowAmbient}
        testID="settings-section-appearance"
        title="Appearance"
        subtitle="Choose how Preet looks and responds to motion."
        badge={{ label: isDark ? "Dark" : "Light", tone: "accent" }}
      >
        <View style={{ gap: 8 }}>
          <Text
            style={{
              fontSize: 12,
              fontWeight: "600",
              color: t.tokens.ink_near,
            }}
          >
            Background
          </Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {BG_MODE_OPTIONS.map((opt) => (
              <OptionChip
                theme={t}
                testID={`settings-bg-${opt.id}`}
                label={opt.label}
                accessibilityLabel={`Background mode ${opt.label}: ${opt.description}`}
                active={props.bgMode === opt.id}
                onPress={() => props.onSelectBgMode(opt.id)}
              />
            ))}
          </View>
        </View>

        <SettingRow
          theme={t}
          divider
          label="Color theme"
          description="Switch between light and dark appearance."
          trailing={
            <OptionChip
              theme={t}
              testID="settings-polarity-toggle"
              label={isDark ? "Switch to Light" : "Switch to Dark"}
              active={false}
              onPress={props.onTogglePolarity}
            />
          }
        />

        <SettingRow
          theme={t}
          divider
          label="Reduce motion"
          description="Soften background movement and transitions."
          trailing={
            <SettingSwitch
              theme={t}
              testID="settings-reduced-motion"
              checked={props.reducedMotion}
              accessibilityLabel="Reduce motion"
              onChange={props.onToggleReducedMotion}
            />
          }
        />

        <SettingRow
          theme={t}
          divider
          label="Reduce transparency"
          description="Use solid backgrounds for stronger contrast."
          trailing={
            <SettingSwitch
              theme={t}
              testID="settings-opaque-fallback"
              checked={props.opaqueFallback}
              accessibilityLabel="Reduce transparency"
              onChange={props.onToggleOpaqueFallback}
            />
          }
        />
      </SectionCard>

      {/* 2. Playback */}
      <SectionCard
        theme={t}
        allowAmbient={props.allowAmbient}
        testID="settings-section-audio"
        title="Playback"
        subtitle="Audio boost protection, safe output switching, and skipping."
        badge={{
          label: limiterActive ? "Protection on" : "Standby",
          tone: limiterActive ? "ok" : "warning",
        }}
      >
        <SettingRow
          theme={t}
          label="Audio boost protection"
          description="Keeps volume clean and prevents distortion above 100%."
          trailing={
            <StatusBadge
              theme={t}
              label={`Volume ${safeVolume}%`}
              tone={boostActive ? "warning" : "neutral"}
            />
          }
        />

        <SettingRow
          theme={t}
          divider
          label="Output device"
          description={`${props.activeOutputDevice ?? "System default"} · Resets volume boost to 100% when switching.`}
          trailing={
            <OptionChip
              theme={t}
              testID="settings-simulate-device-switch"
              label="Switch output"
              accessibilityLabel="Switch audio output device and reset volume boost to 100 percent"
              active={false}
              onPress={props.onSimulateDeviceSwitch}
            />
          }
        />

        {props.deviceSwitchNotice ? (
          <ReadoutNote
            theme={t}
            tone="warning"
            text={props.deviceSwitchNotice}
          />
        ) : null}

        <SettingRow
          theme={t}
          divider
          label="Skip non-music sections"
          description="Automatically skip intros, outros, and sponsor segments."
          trailing={
            <SettingSwitch
              theme={t}
              testID="settings-sponsorblock-toggle"
              checked={props.sponsorBlockEnabled}
              accessibilityLabel="Skip non-music sections"
              onChange={props.onToggleSponsorBlock}
            />
          }
        />
      </SectionCard>

      {/* 3. Privacy */}
      <SectionCard
        theme={t}
        allowAmbient={props.allowAmbient}
        testID="settings-section-privacy"
        title="Privacy"
        subtitle="Control how you listen and keep your history on this device."
        badge={{
          label: props.authMode === "AnonymousOnly" ? "Private" : "Signed in",
          tone: props.authMode === "AnonymousOnly" ? "ok" : "accent",
        }}
      >
        <View style={{ gap: 8 }}>
          <Text
            style={{
              fontSize: 12,
              fontWeight: "600",
              color: t.tokens.ink_near,
            }}
          >
            Listening mode
          </Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {AUTH_MODES.map((mode) => (
              <OptionChip
                theme={t}
                testID={`settings-auth-${mode.id}`}
                label={mode.label}
                accessibilityLabel={`Set listening mode to ${mode.label}`}
                active={props.authMode === mode.id}
                onPress={() => props.onSelectAuthMode(mode.id)}
              />
            ))}
          </View>
        </View>

        <SettingRow
          theme={t}
          divider
          label="Account profile"
          description="Keeps each profile separate."
          trailing={
            <StatusBadge
              theme={t}
              label={
                props.brandAccountStatus ??
                (props.authMode === "AnonymousOnly" ? "Off" : "Primary")
              }
              tone="neutral"
            />
          }
        />

        <ReadoutNote
          theme={t}
          tone="ok"
          text="Your listening history stays on this device. No tracking or third-party sharing."
        />
      </SectionCard>

      {/* 4. Import Playlists */}
      <SectionCard
        theme={t}
        allowAmbient={props.allowAmbient}
        testID="settings-section-import"
        title="Import Playlists"
        subtitle="Bring playlists and subscriptions over from another app."
        badge={{
          label:
            importStage === "applied"
              ? "Imported"
              : importStage === "preview_ready"
                ? "Ready"
                : "No import",
          tone:
            importStage === "applied"
              ? "ok"
              : importStage === "preview_ready"
                ? "accent"
                : "neutral",
        }}
      >
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <OptionChip
            theme={t}
            testID="settings-import-preview"
            label="Preview import"
            accessibilityLabel="Preview playlists to import"
            active={importStage === "preview_ready"}
            onPress={props.onPreviewImport}
          />
          <OptionChip
            theme={t}
            testID="settings-import-apply"
            label={importStage === "applied" ? "Imported" : "Import now"}
            accessibilityLabel="Apply previewed playlist import"
            active={false}
            disabled={importStage !== "preview_ready"}
            onPress={props.onApplyImport}
          />
        </View>
        <ReadoutNote
          theme={t}
          text={
            props.importSummary ??
            "Nothing waiting to import. Preview lets you review items before adding them."
          }
        />
      </SectionCard>

      {/* 5. Updates */}
      <SectionCard
        theme={t}
        allowAmbient={props.allowAmbient}
        testID="settings-section-updates"
        title="Updates"
        subtitle="Verified updates with automatic recovery if something goes wrong."
        badge={{ label: UPDATE_POLICY_LABELS[props.updatePolicy], tone: "neutral" }}
      >
        <View style={{ gap: 8 }}>
          <Text
            style={{
              fontSize: 12,
              fontWeight: "600",
              color: t.tokens.ink_near,
            }}
          >
            Check for updates
          </Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {UPDATE_POLICIES.map((policy) => (
              <OptionChip
                theme={t}
                testID={`settings-update-policy-${policy}`}
                label={UPDATE_POLICY_LABELS[policy]}
                accessibilityLabel={`Set update policy to ${UPDATE_POLICY_LABELS[policy]}`}
                active={props.updatePolicy === policy}
                onPress={() => props.onSelectUpdatePolicy(policy)}
              />
            ))}
          </View>
        </View>

        <SettingRow
          theme={t}
          divider
          label="Update indicator"
          description="Show or hide the update notice at the top of the app."
          trailing={
            <OptionChip
              theme={t}
              testID="settings-update-pill-preview"
              label={props.updatePillVisible ? "Hide notice" : "Show notice"}
              active={props.updatePillVisible}
              onPress={props.onToggleUpdatePill}
            />
          }
        />

        <ReadoutNote
          theme={t}
          tone="ok"
          text={
            props.rollbackStatus ??
            "Up to date. Previous version kept safe for recovery."
          }
        />
      </SectionCard>

      {/* 6. Connection */}
      <SectionCard
        theme={t}
        allowAmbient={props.allowAmbient}
        testID="settings-section-transport"
        title="Connection"
        subtitle="Status of your playback service."
        badge={{
          label: props.activeBackend === "preetd_uds" ? "Connected" : "Local playback",
          tone: "accent",
        }}
      >
        <SettingRow
          theme={t}
          label="Background service"
          description="Keeps music playing smoothly across windows."
          trailing={
            <StatusBadge
              theme={t}
              label={props.preetdUdsStatus ?? (props.activeBackend === "preetd_uds" ? "Connected" : "Standby")}
              tone={props.activeBackend === "preetd_uds" ? "ok" : "neutral"}
            />
          }
        />

        <SettingRow
          theme={t}
          divider
          label="Direct playback"
          description="Plays audio directly inside the app."
          trailing={
            <StatusBadge
              theme={t}
              label={
                props.devMediaBridgeStatus ??
                (props.activeBackend === "dev_media_bridge" ? "Active" : "Standby")
              }
              tone={props.activeBackend === "dev_media_bridge" ? "ok" : "neutral"}
            />
          }
        />
      </SectionCard>
      </View>
    </Scroll>
  );
}

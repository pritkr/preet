// Preet desktop — output devices popup ("This computer" / "On your network").
// Semantic card tokens only: zero raw hex colors, crisp 44pt controls.
import { effect, keymap, Text, View } from "nsh";
import { Slider } from "nsh/base";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import { PreetIcon } from "../icons/PreetIcons";
import {
  SYSTEM_DEFAULT_DEVICE,
  clampOutputVolume,
  formatOutputVolume,
  partitionOutputDevices,
  type AudioOutputDevice,
} from "./output_devices";

export interface OutputDevicesPopupProps {
  readonly theme: ResolvedTheme;
  readonly devices: readonly AudioOutputDevice[];
  readonly activeDeviceId: string;
  readonly scanningNetwork: boolean;
  readonly scanError: string | null;
  readonly onSelectDevice: (deviceId: string) => void;
  readonly onToggleNetworkScan: (enabled: boolean) => void;
  readonly onRefreshDevices?: () => void;
  readonly onClose?: () => void;
  readonly testID?: string;
  readonly volume?: number;
  readonly muted?: boolean;
  readonly onSetVolume?: (volume: number) => void;
  readonly onToggleMute?: () => void;
}

/** Minimum touch target edge for every pressable control in the popup. */
const MIN_TOUCH_TARGET = 44;

function sliderNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function focusRing(t: ResolvedTheme) {
  return { outlineWidth: 2, outlineColor: t.tokens.focus, outlineStyle: "solid" as const, outlineOffset: 2 };
}

function hoverFill(t: ResolvedTheme) {
  return { backgroundColor: parseColorToRgba(t.tokens.ink_active, t.polarity === "dark" ? 0.08 : 0.06) };
}

function cleanError(value: string | null | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

interface DeviceRowProps {
  readonly theme: ResolvedTheme;
  readonly device: AudioOutputDevice;
  readonly active: boolean;
  readonly onPress: () => void;
}

function DeviceRow(props: DeviceRowProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const active = () => props.active === true;
  const label = () => `${props.device.name}${active() ? ", selected" : ""}`;
  return (
    <View
      testID={`output-device-${props.device.id}`}
      role="button"
      accessibilityLabel={label()}
      accessibilityState={{ selected: active() }}
      onPress={props.onPress}
      hoverStyle={hoverFill(t)}
      activeStyle={{ opacity: 0.86 }}
      focusVisibleStyle={focusRing(t)}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: active() ? parseColorToRgba(t.tokens.ink_active, isDark ? 0.14 : 0.1) : "transparent",
        backgroundColor: active() ? parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.07) : "transparent",
        minHeight: MIN_TOUCH_TARGET,
        paddingLeft: 10,
        paddingRight: 12,
        paddingTop: 8,
        paddingBottom: 8,
      }}
    >
      <View style={{ width: 18, alignItems: "center", justifyContent: "center" }}>
        <PreetIcon name="volume" size={16} color={active() ? t.tokens.ink_active : t.tokens.ink_middle} filled={active()} />
      </View>
      <Text
        style={{
          flex: 1,
          minWidth: 0,
          fontSize: 13,
          lineHeight: 18,
          fontWeight: active() ? "600" : "500",
          color: active() ? t.tokens.ink_active : t.tokens.ink_near,
          numberOfLines: 1,
          textOverflow: "ellipsis",
        }}
      >
        {props.device.name}
      </Text>
      <If when={active()}>
        <View
          testID={`output-device-check-${props.device.id}`}
          style={{
            width: 20,
            height: 20,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <PreetIcon name="check" size={16} strokeWidth={2.4} color={t.tokens.accent_vivid} />
        </View>
      </If>
    </View>
  );
}

export function OutputDevicesPopup(props: OutputDevicesPopupProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const localDevices = () => partitionOutputDevices(props.devices).local;
  const networkDevices = () => partitionOutputDevices(props.devices).network;
  const activeId = () =>
    typeof props.activeDeviceId === "string" && props.activeDeviceId.length > 0
      ? props.activeDeviceId
      : SYSTEM_DEFAULT_DEVICE.id;
  const scanErrorText = () => cleanError(props.scanError);
  const scanning = () => props.scanningNetwork === true;
  const hasClose = () => typeof props.onClose === "function";
  const hasVolume = () => typeof props.onSetVolume === "function";
  const hasMute = () => typeof props.onToggleMute === "function";
  const muted = () => props.muted === true;
  const boosted = () => !muted() && clampOutputVolume(props.volume) > 100;

  const dismiss = () => {
    const close = props.onClose;
    if (close) close();
  };

  // Escape dismisses the popup, matching the footer hint.
  effect(() => {
    if (!hasClose()) return;
    return keymap.bind("escape", dismiss, { when: "always", repeat: false });
  });

  const refreshDevices = () => {
    const refresh = props.onRefreshDevices;
    if (refresh) {
      refresh();
      return;
    }
    const toggle = props.onToggleNetworkScan;
    if (!toggle) return;
    if (scanning()) {
      toggle(false);
      toggle(true);
      return;
    }
    toggle(true);
  };

  const hairlineColor = parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.08);
  const sectionLabel = {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: "700" as const,
    letterSpacing: 0.9,
    color: t.tokens.ink_distant,
  };

  return (
    <View
      testID={props.testID ?? "output-devices-popup"}
      role="dialog"
      accessibilityLabel="Output devices"
      style={{
        position: "relative",
        width: 340,
        maxWidth: "100%",
        backgroundColor: parseColorToRgba(
          t.tokens.surface,
          t.theme.id === "paper" || t.theme.id === "daylight-paper" ? 0.96 : isDark ? 0.72 : 0.82,
        ),
        ...(t.theme.id === "paper" || t.theme.id === "daylight-paper"
          ? {}
          : { backdropFilter: "blur(28px) saturate(1.4)" }),
        borderWidth: 1,
        borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.14 : 0.12),
        borderRadius: 18,
        padding: 12,
        gap: 10,
        transitionProperty: "opacity, transform",
        transitionDuration: 220,
      }}
    >
      <If when={hasClose()}>
        <View
          testID="output-devices-close"
          role="button"
          accessibilityLabel="Close output devices"
          onPress={dismiss}
          hoverStyle={hoverFill(t)}
          activeStyle={{ opacity: 0.86 }}
          focusVisibleStyle={focusRing(t)}
          style={{
            position: "absolute",
            top: 4,
            right: 4,
            zIndex: 1,
            width: MIN_TOUCH_TARGET,
            height: MIN_TOUCH_TARGET,
            borderRadius: MIN_TOUCH_TARGET / 2,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.04),
            borderWidth: 1,
            borderColor: hairlineColor,
          }}
        >
          <PreetIcon name="close" size={16} color={t.tokens.ink_middle} />
        </View>
      </If>

      <View style={{ gap: 4, paddingTop: 2 }}>
        <Text style={[sectionLabel, { paddingLeft: 10, paddingRight: hasClose() ? 48 : 10, paddingBottom: 2 }]}>
          THIS COMPUTER
        </Text>
        <Each of={localDevices()} key={(device) => device.id}>
          {(device) => (
            <DeviceRow
              theme={t}
              device={device()}
              active={device().id === activeId()}
              onPress={() => props.onSelectDevice(device().id)}
            />
          )}
        </Each>
      </View>

      <View style={{ height: 1, backgroundColor: hairlineColor, marginLeft: 8, marginRight: 8 }} />

      <View style={{ gap: 4 }}>
        <Text style={[sectionLabel, { paddingLeft: 10, paddingRight: 10, paddingBottom: 2 }]}>
          ON YOUR NETWORK
        </Text>

        <View
          testID="output-network-scan-switch"
          role="switch"
          accessibilityLabel="Find speakers on your network"
          accessibilityState={{ checked: scanning() }}
          onPress={() => props.onToggleNetworkScan(!scanning())}
          hoverStyle={hoverFill(t)}
          activeStyle={{ opacity: 0.86 }}
          focusVisibleStyle={focusRing(t)}
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            minHeight: MIN_TOUCH_TARGET,
            borderRadius: 10,
            paddingLeft: 10,
            paddingRight: 10,
            paddingTop: 8,
            paddingBottom: 8,
          }}
        >
          <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 10 }}>
            <View style={{ width: 18, alignItems: "center", justifyContent: "center" }}>
              <PreetIcon name="volume" size={16} color={t.tokens.ink_middle} />
            </View>
            <Text
              style={{
                flex: 1,
                minWidth: 0,
                fontSize: 13,
                lineHeight: 18,
                fontWeight: "500",
                color: t.tokens.ink_near,
                numberOfLines: 1,
                textOverflow: "ellipsis",
              }}
            >
              Find speakers on your network
            </Text>
          </View>
          <View
            style={{
              width: 40,
              height: 24,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: scanning() ? t.tokens.accent_vivid : parseColorToRgba(t.tokens.ink_active, isDark ? 0.16 : 0.14),
              backgroundColor: scanning() ? t.tokens.accent_vivid : parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.06),
              padding: 3,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: scanning() ? "flex-end" : "flex-start",
            }}
          >
            <View
              style={{
                width: 16,
                height: 16,
                borderRadius: 8,
                backgroundColor: scanning() ? t.tokens.on_accent : t.tokens.ink_middle,
              }}
            />
          </View>
        </View>

        <Each of={networkDevices()} key={(device) => device.id}>
          {(device) => (
            <DeviceRow
              theme={t}
              device={device()}
              active={device().id === activeId()}
              onPress={() => props.onSelectDevice(device().id)}
            />
          )}
        </Each>

        <If when={scanning()}>
          <View
            testID="output-scan-status"
            accessibilityLiveRegion="polite"
            style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: 10, paddingRight: 10, paddingTop: 2, paddingBottom: 2 }}
          >
            <View style={{ width: 18, alignItems: "center", justifyContent: "center" }}>
              <PreetIcon name="search" size={14} color={t.tokens.ink_middle} />
            </View>
            <Text style={{ flex: 1, minWidth: 0, fontSize: 12, lineHeight: 16, color: t.tokens.ink_middle }}>Looking for speakers...</Text>
          </View>
        </If>

        <If when={!scanning() && scanErrorText().length > 0}>
          <View
            testID="output-scan-error"
            accessibilityLiveRegion="polite"
            style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: 10, paddingRight: 10, paddingTop: 2, paddingBottom: 2 }}
          >
            <View style={{ width: 18, alignItems: "center", justifyContent: "center" }}>
              <PreetIcon name="close" size={14} color={t.tokens.destructive} />
            </View>
            <Text style={{ flex: 1, minWidth: 0, fontSize: 12, lineHeight: 16, color: t.tokens.destructive }}>{scanErrorText()}</Text>
          </View>
        </If>

        <If when={!scanning() && scanErrorText().length === 0 && networkDevices().length === 0}>
          <Text
            testID="output-network-empty"
            style={{ fontSize: 12, lineHeight: 16, color: t.tokens.ink_distant, paddingLeft: 10, paddingRight: 10, paddingTop: 2, paddingBottom: 2 }}
          >
            Turn this on to find speakers on your network.
          </Text>
        </If>
      </View>

      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          borderTopWidth: 1,
          borderTopColor: hairlineColor,
          marginLeft: 8,
          marginRight: 8,
          paddingTop: 6,
        }}
      >
        <View
          testID="output-devices-refresh"
          role="button"
          accessibilityLabel={scanning() ? "Restart device scan" : "Refresh output devices"}
          onPress={refreshDevices}
          hoverStyle={hoverFill(t)}
          activeStyle={{ opacity: 0.86 }}
          focusVisibleStyle={focusRing(t)}
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: 6,
            minHeight: MIN_TOUCH_TARGET,
            minWidth: MIN_TOUCH_TARGET,
            paddingLeft: 8,
            paddingRight: 10,
            borderRadius: 10,
          }}
        >
          <PreetIcon name="refresh" size={14} strokeWidth={2} color={t.tokens.ink_middle} />
          <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: "600", color: t.tokens.ink_near }}>
            {scanning() ? "Scanning..." : "Refresh"}
          </Text>
        </View>

        <If when={hasClose()}>
          <View
            testID="output-devices-dismiss-hint"
            style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingRight: 6 }}
          >
            <View
              style={{
                minWidth: 24,
                height: 22,
                paddingLeft: 7,
                paddingRight: 7,
                borderRadius: 6,
                borderWidth: 1,
                borderBottomWidth: 2,
                borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.16 : 0.14),
                backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.07 : 0.05),
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              <Text style={{ fontSize: 11, lineHeight: 14, fontWeight: "700", color: t.tokens.ink_middle }}>Esc</Text>
            </View>
            <Text style={{ fontSize: 12, lineHeight: 16, color: t.tokens.ink_distant }}>or tap outside to close</Text>
          </View>
        </If>
      </View>

      <If when={hasVolume()}>
        <View style={{ gap: 8 }}>
          <View style={{ height: 1, backgroundColor: hairlineColor, marginLeft: 8, marginRight: 8 }} />
          <View
            testID="output-volume-strip"
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              minHeight: MIN_TOUCH_TARGET,
              paddingLeft: 10,
              paddingRight: 10,
              paddingTop: 0,
              paddingBottom: 0,
            }}
          >
            <View
              testID="output-volume-mute"
              role="button"
              accessibilityLabel={muted() ? "Unmute" : "Mute"}
              accessibilityState={{ selected: muted(), disabled: !hasMute() }}
              onPress={() => {
                const toggle = props.onToggleMute;
                if (hasMute() && toggle) toggle();
              }}
              hoverStyle={hasMute() ? hoverFill(t) : undefined}
              activeStyle={hasMute() ? { opacity: 0.86 } : undefined}
              focusVisibleStyle={focusRing(t)}
              style={{
                width: MIN_TOUCH_TARGET,
                height: MIN_TOUCH_TARGET,
                borderRadius: MIN_TOUCH_TARGET / 2,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: muted() ? parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.06) : "transparent",
                opacity: hasMute() ? 1 : 0.5,
              }}
            >
              <PreetIcon
                name={muted() ? "volume_muted" : "volume"}
                size={18}
                color={muted() ? t.tokens.ink_distant : t.tokens.ink_active}
              />
            </View>
            <Slider
              testID="output-volume-slider"
              min={0}
              max={200}
              step={5}
              value={clampOutputVolume(props.volume)}
              accessibilityLabel="Output volume"
              onChange={(event) => {
                const next = sliderNumber(event.value);
                const set = props.onSetVolume;
                if (set && next !== null) set(clampOutputVolume(next));
              }}
              style={{ flex: 1, minWidth: 0, borderRadius: 8 }}
              focusVisibleStyle={focusRing(t)}
              trackStyle={{ height: MIN_TOUCH_TARGET, justifyContent: "center" }}
              indicatorStyle={{ height: 4, borderRadius: 2, backgroundColor: t.tokens.border }}
              rangeStyle={{ height: 4, borderRadius: 2, backgroundColor: muted() ? t.tokens.ink_distant : t.tokens.accent_vivid }}
              thumbStyle={{
                width: 14,
                height: 14,
                borderRadius: 7,
                backgroundColor: muted() ? t.tokens.ink_middle : t.tokens.accent_vivid,
                borderWidth: 2,
                borderColor: t.tokens.foundation,
              }}
            />
            <Text
              testID="output-volume-label"
              style={{
                minWidth: 44,
                textAlign: "right",
                fontSize: 12,
                lineHeight: 16,
                fontWeight: "600",
                fontVariant: ["tabular-nums"],
                color: boosted() ? t.tokens.accent_vivid : t.tokens.ink_middle,
              }}
            >
              {formatOutputVolume(props.volume, props.muted)}
            </Text>
          </View>
        </View>
      </If>
    </View>
  );
}

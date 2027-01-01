import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  SYSTEM_DEFAULT_DEVICE,
  clampOutputVolume,
  createInitialOutputDeviceState,
  formatOutputVolume,
  partitionOutputDevices,
  selectOutputDevice,
  setNetworkScanning,
  type AudioOutputDevice,
  type OutputDeviceState,
} from "./output_devices";

const POPUP_SOURCE = readFileSync(join(import.meta.dir, "OutputDevicesPopup.tsx"), "utf8");
const PROTO_SOURCE = readFileSync(join(import.meta.dir, "../../../../../proto/preet_ipc.proto"), "utf8");
const AUDIO_POLICY_SOURCE = readFileSync(
  join(import.meta.dir, "../../../../../packages/core/audio_policy/src/policy.blood"),
  "utf8",
);
const MINIAUDIO_OUT_SOURCE = readFileSync(
  join(import.meta.dir, "../../../../../packages/audio_rt/miniaudio_out.c"),
  "utf8",
);
const RAW_HEX_COLOR_RE = /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/g;

function protoMessage(name: string): string {
  const start = PROTO_SOURCE.indexOf(`message ${name} {`);
  if (start < 0) return "";
  return PROTO_SOURCE.slice(start, PROTO_SOURCE.indexOf("}", start));
}

describe("OutputDevicesPopup polish contract", () => {
  test("uses only semantic theme tokens, with zero raw color literals", () => {
    expect(POPUP_SOURCE.match(RAW_HEX_COLOR_RE) ?? []).toEqual([]);
    expect(POPUP_SOURCE).not.toMatch(/\brgba?\s*\(/);
  });

  test("renders the volume level with tabular numerals", () => {
    expect(POPUP_SOURCE).toContain('testID="output-volume-label"');
    expect(POPUP_SOURCE).toMatch(/fontVariant:\s*\["tabular-nums"\]/);
  });

  test("every pressable control reaches a 44pt touch target", () => {
    expect(POPUP_SOURCE).toMatch(/const MIN_TOUCH_TARGET = 44;/);
    expect(POPUP_SOURCE.match(/minHeight: MIN_TOUCH_TARGET/g) ?? []).toHaveLength(4);
    expect(POPUP_SOURCE).toContain("trackStyle={{ height: MIN_TOUCH_TARGET, justifyContent: \"center\" }}");
    for (const testID of ["output-devices-close", "output-volume-mute"]) {
      const start = POPUP_SOURCE.indexOf(`testID="${testID}"`);
      expect(start).toBeGreaterThan(-1);
      const block = POPUP_SOURCE.slice(start, POPUP_SOURCE.indexOf("</View>", start));
      expect(block).toContain("width: MIN_TOUCH_TARGET");
      expect(block).toContain("height: MIN_TOUCH_TARGET");
    }
    expect(POPUP_SOURCE).toContain("minHeight: MIN_TOUCH_TARGET,\n            minWidth: MIN_TOUCH_TARGET");
  });

  test("active device renders a clear checkmark and selected state", () => {
    expect(POPUP_SOURCE).toContain("accessibilityState={{ selected: active() }}");
    expect(POPUP_SOURCE).toContain('active() ? ", selected" : ""');
    expect(POPUP_SOURCE).toContain("testID={`output-device-check-${props.device.id}`}");
    expect(POPUP_SOURCE).toContain('<PreetIcon name="check" size={16} strokeWidth={2.4} color={t.tokens.accent_vivid} />');
    expect(POPUP_SOURCE).toContain("<If when={active()}>");
  });

  test("exposes a refresh button with a wired fallback scan restart", () => {
    expect(POPUP_SOURCE).toContain("readonly onRefreshDevices?: () => void;");
    expect(POPUP_SOURCE).toContain('testID="output-devices-refresh"');
    expect(POPUP_SOURCE).toContain('accessibilityLabel={scanning() ? "Restart device scan" : "Refresh output devices"}');
    expect(POPUP_SOURCE).toContain('name="refresh"');
    expect(POPUP_SOURCE).toContain("const refresh = props.onRefreshDevices;");
    expect(POPUP_SOURCE).toContain("const toggle = props.onToggleNetworkScan;");
    expect(POPUP_SOURCE).toContain("toggle(false);\n      toggle(true);");
  });

  test("shows an Escape/outside-tap hint and binds Escape to close", () => {
    expect(POPUP_SOURCE).toContain('testID="output-devices-dismiss-hint"');
    expect(POPUP_SOURCE).toContain(">Esc</Text>");
    expect(POPUP_SOURCE).toContain("or tap outside to close");
    expect(POPUP_SOURCE).toContain('keymap.bind("escape", dismiss, { when: "always", repeat: false })');
    expect(POPUP_SOURCE).toContain("if (!hasClose()) return;");
  });
});

const macSpeakers: AudioOutputDevice = {
  id: "coreaudio-builtin-speakers",
  name: "MacBook Air Speakers",
  kind: "local",
};

const airpods: AudioOutputDevice = {
  id: "bluetooth-airpods",
  name: "AirPods Pro",
  kind: "local",
};

const livingRoom: AudioOutputDevice = {
  id: "cast-living-room",
  name: "Living Room speaker",
  kind: "network",
};

const bluetoothSpeaker: AudioOutputDevice = {
  id: "bluetooth-jbl-flip",
  name: "JBL Flip 6",
  kind: "local",
};

describe("output device fallback contract", () => {
  test("popup falls back to System default when activeDeviceId is missing or blank", () => {
    expect(POPUP_SOURCE).toContain("typeof props.activeDeviceId === \"string\" && props.activeDeviceId.length > 0");
    expect(POPUP_SOURCE).toContain("? props.activeDeviceId");
    expect(POPUP_SOURCE).toContain(": SYSTEM_DEFAULT_DEVICE.id");
  });

  test("volume slider spans 0-200% with a 5% step and clamped value", () => {
    expect(POPUP_SOURCE).toContain("min={0}");
    expect(POPUP_SOURCE).toContain("max={200}");
    expect(POPUP_SOURCE).toContain("step={5}");
    expect(POPUP_SOURCE).toContain("value={clampOutputVolume(props.volume)}");
    expect(POPUP_SOURCE).toContain("set(clampOutputVolume(next))");
  });

  test("malformed device lists still resolve to System default state", () => {
    const state = createInitialOutputDeviceState(
      [null, { id: "", kind: "local" }, { id: "x", kind: "bogus" }] as unknown as AudioOutputDevice[],
    );
    expect(state.devices).toEqual([SYSTEM_DEFAULT_DEVICE]);
    expect(state.activeDeviceId).toBe(SYSTEM_DEFAULT_DEVICE.id);
  });

  test("selecting an unknown device never clears the current active device", () => {
    const base = createInitialOutputDeviceState([macSpeakers]);
    const next = selectOutputDevice(base, "unplugged-device");
    expect(next).toBe(base);
    expect(next.activeDeviceId).toBe(SYSTEM_DEFAULT_DEVICE.id);
  });
});

describe("Bluetooth and AirPods output routing", () => {
  test("groups AirPods and Bluetooth speakers under This computer ahead of network speakers", () => {
    const result = partitionOutputDevices([livingRoom, airpods, bluetoothSpeaker]);
    expect(result.local.map((device) => device.id)).toEqual([
      SYSTEM_DEFAULT_DEVICE.id,
      airpods.id,
      bluetoothSpeaker.id,
    ]);
    expect(result.network.map((device) => device.id)).toEqual([livingRoom.id]);
  });

  test("trims padded Bluetooth ids and names and keeps the first duplicate", () => {
    const result = partitionOutputDevices([
      { id: "  bluetooth-airpods  ", name: "  AirPods Pro  ", kind: "local" },
      { id: "bluetooth-airpods", name: "AirPods Pro Copy", kind: "local" },
      { id: " bluetooth-jbl-flip ", name: "  JBL Flip 6  ", kind: "local" },
    ]);
    expect(result.local.map((device) => ({ id: device.id, name: device.name }))).toEqual([
      { id: SYSTEM_DEFAULT_DEVICE.id, name: "System default" },
      { id: airpods.id, name: "AirPods Pro" },
      { id: bluetoothSpeaker.id, name: "JBL Flip 6" },
    ]);
  });

  test("allows switching from speakers to AirPods and back", () => {
    const base = createInitialOutputDeviceState([macSpeakers, airpods, livingRoom]);
    const onAirPods = selectOutputDevice(base, airpods.id);
    expect(onAirPods.activeDeviceId).toBe(airpods.id);
    expect(onAirPods.devices).toBe(base.devices);
    const back = selectOutputDevice(onAirPods, macSpeakers.id);
    expect(back.activeDeviceId).toBe(macSpeakers.id);
    expect(back.devices).toBe(base.devices);
  });

  test("keeps an explicitly defaulted local Bluetooth device active", () => {
    const state = createInitialOutputDeviceState([
      { ...airpods, isDefault: true },
      bluetoothSpeaker,
      livingRoom,
    ]);
    expect(state.activeDeviceId).toBe(airpods.id);
    expect(state.devices[0]).toEqual(SYSTEM_DEFAULT_DEVICE);
  });

  test("keeps the presentation-latency data needed for a Bluetooth latency hint", () => {
    expect(MINIAUDIO_OUT_SOURCE).toContain(
      "uint32_t preet_audio_presentation_latency_ms(const PreetBoostLimiter *lim)",
    );
    expect(MINIAUDIO_OUT_SOURCE).toContain("preet_limiter_latency_frames(lim)");
    expect(MINIAUDIO_OUT_SOURCE).toContain("(double)lim->sample_rate");
    const caps = protoMessage("AudioCaps");
    expect(caps).toContain("uint32 presentation_latency_ms = 5;");
    expect(caps).toContain("uint32 sample_rate_hz = 4;");
  });

  test.todo("renders a Bluetooth/AirPods latency hint when the active output is wireless");
});

describe("unplugged output device fallback", () => {
  test("returns to System default when an active device disappears after refresh", () => {
    const connecting = createInitialOutputDeviceState([macSpeakers, airpods]);
    const onAirPods = selectOutputDevice(connecting, airpods.id);
    expect(onAirPods.activeDeviceId).toBe(airpods.id);
    const refreshed = createInitialOutputDeviceState([macSpeakers]);
    expect(refreshed.activeDeviceId).toBe(SYSTEM_DEFAULT_DEVICE.id);
    expect(refreshed.devices.some((device) => device.id === airpods.id)).toBe(false);
  });

  test("keeps a stale active id unchanged when selecting an unplugged device", () => {
    const base: OutputDeviceState = {
      ...createInitialOutputDeviceState([macSpeakers]),
      activeDeviceId: airpods.id,
    };
    expect(selectOutputDevice(base, airpods.id)).toBe(base);
    expect(selectOutputDevice(base, "unplugged-device")).toBe(base);
    expect(base.activeDeviceId).toBe(airpods.id);
  });

  test("recovers from a stale active id by selecting a still-present local device", () => {
    const stale: OutputDeviceState = {
      ...createInitialOutputDeviceState([macSpeakers]),
      activeDeviceId: airpods.id,
    };
    const recovered = selectOutputDevice(stale, macSpeakers.id);
    expect(recovered.activeDeviceId).toBe(macSpeakers.id);
    expect(recovered.devices).toBe(stale.devices);
  });

  test("returns to System default once every attached device is gone", () => {
    const state = createInitialOutputDeviceState([macSpeakers, airpods]);
    const playing = selectOutputDevice(state, airpods.id);
    const unplugged = selectOutputDevice(
      { ...playing, devices: partitionOutputDevices([]).local },
      SYSTEM_DEFAULT_DEVICE.id,
    );
    expect(unplugged.devices).toEqual([SYSTEM_DEFAULT_DEVICE]);
    expect(unplugged.activeDeviceId).toBe(SYSTEM_DEFAULT_DEVICE.id);
  });

  test("never marks a malformed device as the fallback default", () => {
    const state = createInitialOutputDeviceState([
      { id: "bluetooth-airpods", name: " ", kind: "spaceship", isDefault: true },
      { id: " ", name: "Ghost", kind: "local", isDefault: true },
    ] as unknown as AudioOutputDevice[]);
    expect(state.devices).toEqual([SYSTEM_DEFAULT_DEVICE]);
    expect(state.activeDeviceId).toBe(SYSTEM_DEFAULT_DEVICE.id);
  });

  test("popup always falls back to the canonical System default id", () => {
    expect(POPUP_SOURCE).toContain("const activeId = () =>");
    expect(POPUP_SOURCE).toContain("typeof props.activeDeviceId === \"string\" && props.activeDeviceId.length > 0");
    expect(POPUP_SOURCE).toContain(": SYSTEM_DEFAULT_DEVICE.id;");
    expect(POPUP_SOURCE).toContain("active={device().id === activeId()}");
  });
});

describe("sample-rate display contract", () => {
  test("defaults to 48 kHz and accepts the canonical PCM display rates", () => {
    expect(AUDIO_POLICY_SOURCE).toContain("pub const DEFAULT_SAMPLE_RATE_HZ: u32 = 48_000");
    const start = AUDIO_POLICY_SOURCE.indexOf("pub fn is_supported_sample_rate");
    expect(start).toBeGreaterThan(-1);
    const block = AUDIO_POLICY_SOURCE.slice(start, AUDIO_POLICY_SOURCE.indexOf("\n}", start));
    for (const hz of ["44_100", "48_000", "88_200", "96_000", "192_000"]) {
      expect(block).toContain(hz);
    }
  });

  test("AudioCaps exposes sample rate and latency fields for output display", () => {
    const caps = protoMessage("AudioCaps");
    expect(caps).toContain("uint32 sample_rate_hz = 4;");
    expect(caps).toContain("uint32 presentation_latency_ms = 5;");
    expect(PROTO_SOURCE).toContain("uint32 presentation_latency_ms = 7;");
  });

  test.todo("renders the active output sample rate (e.g. 48 kHz) in the devices popup");
});

describe("clampOutputVolume", () => {
  test("defaults undefined and non-finite input to 100", () => {
    expect(clampOutputVolume(undefined)).toBe(100);
    expect(clampOutputVolume(Number.NaN)).toBe(100);
    expect(clampOutputVolume(Number.POSITIVE_INFINITY)).toBe(100);
    expect(clampOutputVolume(Number.NEGATIVE_INFINITY)).toBe(100);
  });

  test("clamps negatives to 0 and values above 200 to 200", () => {
    expect(clampOutputVolume(-1)).toBe(0);
    expect(clampOutputVolume(-50)).toBe(0);
    expect(clampOutputVolume(0)).toBe(0);
    expect(clampOutputVolume(250)).toBe(200);
    expect(clampOutputVolume(1000)).toBe(200);
  });

  test("keeps in-range values and rounds to an integer", () => {
    expect(clampOutputVolume(100)).toBe(100);
    expect(clampOutputVolume(150)).toBe(150);
    expect(clampOutputVolume(200)).toBe(200);
    expect(clampOutputVolume(57.4)).toBe(57);
    expect(clampOutputVolume(57.6)).toBe(58);
  });
});

describe("formatOutputVolume", () => {
  test("formats the clamped percentage", () => {
    expect(formatOutputVolume(undefined)).toBe("100%");
    expect(formatOutputVolume(Number.NaN)).toBe("100%");
    expect(formatOutputVolume(-5)).toBe("0%");
    expect(formatOutputVolume(0)).toBe("0%");
    expect(formatOutputVolume(100)).toBe("100%");
    expect(formatOutputVolume(150)).toBe("150%");
    expect(formatOutputVolume(250)).toBe("200%");
  });

  test("reports Muted when muted regardless of volume", () => {
    expect(formatOutputVolume(100, true)).toBe("Muted");
    expect(formatOutputVolume(undefined, true)).toBe("Muted");
    expect(formatOutputVolume(150, true)).toBe("Muted");
    expect(formatOutputVolume(0, true)).toBe("Muted");
    expect(formatOutputVolume(150, false)).toBe("150%");
  });
});

describe("SYSTEM_DEFAULT_DEVICE", () => {
  test("is the canonical system default entry", () => {
    expect(SYSTEM_DEFAULT_DEVICE.id).toBe("system-default");
    expect(SYSTEM_DEFAULT_DEVICE.name).toBe("System default");
    expect(SYSTEM_DEFAULT_DEVICE.kind).toBe("system");
    expect(SYSTEM_DEFAULT_DEVICE.isDefault).toBe(true);
  });
});

describe("partitionOutputDevices", () => {
  test("returns only System default for empty or missing input", () => {
    expect(partitionOutputDevices([])).toEqual({ local: [SYSTEM_DEFAULT_DEVICE], network: [] });
    expect(partitionOutputDevices(null)).toEqual({ local: [SYSTEM_DEFAULT_DEVICE], network: [] });
    expect(partitionOutputDevices(undefined)).toEqual({ local: [SYSTEM_DEFAULT_DEVICE], network: [] });
  });

  test("keeps System default first and splits local from network", () => {
    const result = partitionOutputDevices([macSpeakers, livingRoom, airpods]);
    expect(result.local.map((device) => device.id)).toEqual([SYSTEM_DEFAULT_DEVICE.id, macSpeakers.id, airpods.id]);
    expect(result.network.map((device) => device.id)).toEqual([livingRoom.id]);
  });

  test("does not duplicate a provided system-default device", () => {
    const result = partitionOutputDevices([
      { id: "system-default", name: "Duplicate", kind: "local" },
      macSpeakers,
    ]);
    expect(result.local).toHaveLength(2);
    expect(result.local[0]).toEqual(SYSTEM_DEFAULT_DEVICE);
    expect(result.local[1].id).toBe(macSpeakers.id);
  });

  test("drops malformed entries and duplicate ids", () => {
    const dirty = [
      null,
      undefined,
      { id: "", name: "No id", kind: "local" },
      { id: "  ", name: "Blank id", kind: "local" },
      { id: "bad-kind", name: "Bad kind", kind: "spaceship" },
      { id: "no-name", name: "  ", kind: "local" },
      macSpeakers,
      { id: macSpeakers.id, name: "Duplicate speakers", kind: "local" },
    ] as unknown as AudioOutputDevice[];
    const result = partitionOutputDevices(dirty);
    expect(result.local.map((device) => device.id)).toEqual([SYSTEM_DEFAULT_DEVICE.id, "no-name", macSpeakers.id]);
    expect(result.local[1].name).toBe("no-name");
    expect(result.network).toEqual([]);
  });

  test("treats system and local kinds as local and trims names", () => {
    const result = partitionOutputDevices([
      { id: "hdmi", name: "  Monitor  ", kind: "system" },
      { id: "usb", name: " USB DAC ", kind: "local", isDefault: true },
    ]);
    expect(result.local.map((device) => device.name)).toEqual(["System default", "Monitor", "USB DAC"]);
    expect(result.local[2].isDefault).toBe(true);
    expect(result.network).toEqual([]);
  });
});

describe("createInitialOutputDeviceState", () => {
  test("starts with System default active, idle scanning and no error", () => {
    const state = createInitialOutputDeviceState([macSpeakers, livingRoom]);
    expect(state.activeDeviceId).toBe(SYSTEM_DEFAULT_DEVICE.id);
    expect(state.scanningNetwork).toBe(false);
    expect(state.scanError).toBeNull();
    expect(state.devices.map((device) => device.id)).toEqual([
      SYSTEM_DEFAULT_DEVICE.id,
      macSpeakers.id,
      livingRoom.id,
    ]);
  });

  test("prefers a provided non-system local default", () => {
    const state = createInitialOutputDeviceState([
      { id: "usb-dac", name: "USB DAC", kind: "local", isDefault: true },
    ]);
    expect(state.activeDeviceId).toBe("usb-dac");
  });

  test("ignores a network device marked default", () => {
    const state = createInitialOutputDeviceState([
      { id: "cast", name: "Cast", kind: "network", isDefault: true },
    ]);
    expect(state.activeDeviceId).toBe(SYSTEM_DEFAULT_DEVICE.id);
  });

  test("works with no devices argument", () => {
    const state = createInitialOutputDeviceState();
    expect(state.devices).toEqual([SYSTEM_DEFAULT_DEVICE]);
    expect(state.activeDeviceId).toBe(SYSTEM_DEFAULT_DEVICE.id);
  });
});

describe("selectOutputDevice", () => {
  const base: OutputDeviceState = createInitialOutputDeviceState([macSpeakers, livingRoom]);

  test("selects an existing device", () => {
    const next = selectOutputDevice(base, macSpeakers.id);
    expect(next.activeDeviceId).toBe(macSpeakers.id);
    expect(next.devices).toBe(base.devices);
    expect(next.scanningNetwork).toBe(base.scanningNetwork);
    expect(next.scanError).toBe(base.scanError);
  });

  test("returns the same state when the device is unknown or the id is invalid", () => {
    expect(selectOutputDevice(base, "missing")).toBe(base);
    expect(selectOutputDevice(base, "")).toBe(base);
    expect(selectOutputDevice(base, "   ")).toBe(base);
  });

  test("returns the same state when the device is already active", () => {
    expect(selectOutputDevice(base, base.activeDeviceId)).toBe(base);
    const selected = selectOutputDevice(base, livingRoom.id);
    expect(selectOutputDevice(selected, livingRoom.id)).toBe(selected);
  });

  test("does not mutate the input state", () => {
    const snapshot = { ...base };
    selectOutputDevice(base, macSpeakers.id);
    expect(base.activeDeviceId).toBe(snapshot.activeDeviceId);
    expect(base.devices).toBe(snapshot.devices);
  });
});

describe("setNetworkScanning", () => {
  const base: OutputDeviceState = createInitialOutputDeviceState([livingRoom]);

  test("enabling scanning clears a stale scan error", () => {
    const failed: OutputDeviceState = { ...base, scanError: "No speakers found." };
    const next = setNetworkScanning(failed, true);
    expect(next.scanningNetwork).toBe(true);
    expect(next.scanError).toBeNull();
    expect(next.devices).toBe(failed.devices);
    expect(next.activeDeviceId).toBe(failed.activeDeviceId);
  });

  test("disabling scanning preserves the last error", () => {
    const failed: OutputDeviceState = { ...base, scanError: "No speakers found." };
    const next = setNetworkScanning(failed, false);
    expect(next.scanningNetwork).toBe(false);
    expect(next.scanError).toBe("No speakers found.");
  });

  test("returns the same state when nothing changes", () => {
    expect(setNetworkScanning(base, false)).toBe(base);
    const scanning = setNetworkScanning(base, true);
    expect(setNetworkScanning(scanning, true)).toBe(scanning);
  });

  test("coerces non-true values to false", () => {
    const scanning = setNetworkScanning(base, true);
    const next = setNetworkScanning(scanning, 1 as unknown as boolean);
    expect(next.scanningNetwork).toBe(false);
  });
});

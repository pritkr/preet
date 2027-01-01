// Preet desktop — audio output device model and pure state helpers.
// Pure TypeScript: zero "nsh" imports, zero "node:*" imports, zero raw color literals.

export type AudioOutputKind = "system" | "local" | "network";

export interface AudioOutputDevice {
  readonly id: string;
  readonly name: string;
  readonly kind: AudioOutputKind;
  readonly isDefault?: boolean;
}

export interface OutputDeviceState {
  readonly devices: readonly AudioOutputDevice[];
  readonly activeDeviceId: string;
  readonly scanningNetwork: boolean;
  readonly scanError: string | null;
}

export interface OutputDevicePartition {
  readonly local: readonly AudioOutputDevice[];
  readonly network: readonly AudioOutputDevice[];
}

export const SYSTEM_DEFAULT_DEVICE: AudioOutputDevice = {
  id: "system-default",
  name: "System default",
  kind: "system",
  isDefault: true,
};

function isAudioOutputKind(value: unknown): value is AudioOutputKind {
  return value === "system" || value === "local" || value === "network";
}

function sanitizeId(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function sanitizeName(value: unknown, fallback: string): string {
  const name = typeof value === "string" ? value.trim() : "";
  return name.length > 0 ? name : fallback;
}

/**
 * Splits devices into "This computer" and "On your network" groups.
 * Tolerates malformed runtime input: entries without a non-empty id or a
 * known kind are dropped, duplicate ids keep the first occurrence, and
 * SYSTEM_DEFAULT_DEVICE is always present as the first local device.
 */
export function partitionOutputDevices(
  devices: readonly AudioOutputDevice[] | null | undefined,
): OutputDevicePartition {
  const list = Array.isArray(devices) ? devices : [];
  const local: AudioOutputDevice[] = [SYSTEM_DEFAULT_DEVICE];
  const network: AudioOutputDevice[] = [];
  const seen = new Set<string>([SYSTEM_DEFAULT_DEVICE.id]);

  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const id = sanitizeId(raw.id);
    if (id.length === 0 || seen.has(id)) continue;
    if (!isAudioOutputKind(raw.kind)) continue;
    const name = sanitizeName(raw.name, id);
    const device: AudioOutputDevice =
      raw.isDefault === true
        ? { id, name, kind: raw.kind, isDefault: true }
        : { id, name, kind: raw.kind };
    seen.add(id);
    if (device.kind === "network") network.push(device);
    else local.push(device);
  }

  return { local, network };
}

/**
 * Builds the initial popup state. The active device is the provided
 * non-system local default when present, otherwise System default.
 */
export function createInitialOutputDeviceState(
  devices?: readonly AudioOutputDevice[],
): OutputDeviceState {
  const partition = partitionOutputDevices(devices);
  const devicesList = [...partition.local, ...partition.network];
  let preferredDefault = SYSTEM_DEFAULT_DEVICE.id;
  for (const device of partition.local) {
    if (device.id !== SYSTEM_DEFAULT_DEVICE.id && device.isDefault === true) {
      preferredDefault = device.id;
      break;
    }
  }
  return {
    devices: devicesList,
    activeDeviceId: preferredDefault,
    scanningNetwork: false,
    scanError: null,
  };
}

/**
 * Selects a device already present in the state. If the id is missing from
 * the device list, or is already active, the previous state is returned
 * unchanged by reference.
 */
export function selectOutputDevice(
  state: OutputDeviceState,
  deviceId: string,
): OutputDeviceState {
  if (!state || typeof deviceId !== "string" || deviceId.length === 0) return state;
  if (state.activeDeviceId === deviceId) return state;
  const list = Array.isArray(state.devices) ? state.devices : [];
  const exists = list.some((device) => device != null && device.id === deviceId);
  if (!exists) return state;
  return { ...state, activeDeviceId: deviceId };
}

/**
 * Clamps an output volume to the supported 0..200% range as an integer.
 * Missing or non-finite input falls back to 100%.
 */
export function clampOutputVolume(volume: number | undefined): number {
  if (typeof volume !== "number" || !Number.isFinite(volume)) return 100;
  return Math.max(0, Math.min(200, Math.round(volume)));
}

/**
 * Formats the current output volume for display: "Muted" while muted,
 * otherwise the clamped percentage (e.g. "100%", "150%").
 */
export function formatOutputVolume(volume: number | undefined, muted?: boolean): string {
  if (muted === true) return "Muted";
  return `${clampOutputVolume(volume)}%`;
}

/**
 * Enables or disables network scanning. Turning scanning on clears any stale
 * scan error; turning it off leaves the last error in place for inspection.
 */
export function setNetworkScanning(
  state: OutputDeviceState,
  enabled: boolean,
): OutputDeviceState {
  const scanningNetwork = enabled === true;
  if (state.scanningNetwork === scanningNetwork && (!scanningNetwork || state.scanError === null)) {
    return state;
  }
  return {
    ...state,
    scanningNetwork,
    scanError: scanningNetwork ? null : state.scanError,
  };
}

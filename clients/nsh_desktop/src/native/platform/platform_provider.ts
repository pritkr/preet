/**
 * Cross-platform snapshot provider, version parsing and capability detection.
 * Zero top-level nsh imports so this module runs directly under bun test.
 */

import type {
  ColorScheme,
  DeviceIdiom,
  Edges,
  KeyboardFrame,
  PlatformCapabilities,
  PlatformProvider,
  PlatformSnapshot,
  TargetOs,
  ViewportSize,
} from "./platform_types";

const DEFAULT_VIEWPORT: ViewportSize = { width: 1280, height: 800 };
const ZERO_EDGES: Edges = { top: 0, right: 0, bottom: 0, left: 0 };
const ZERO_KEYBOARD: KeyboardFrame = { height: 0, duration: 0 };

export const DEFAULT_PLATFORM_SNAPSHOT: PlatformSnapshot = {
  os: "web",
  version: "0",
  idiom: "desktop",
  desktop: true,
  catalyst: false,
  viewport: DEFAULT_VIEWPORT,
  safeArea: ZERO_EDGES,
  keyboard: ZERO_KEYBOARD,
  colorScheme: "dark",
  fontScale: 1,
  pixelRatio: 1,
  reducedMotion: false,
  reducedTransparency: false,
  tabBarAvailable: false,
};

const VALID_OS: readonly TargetOs[] = ["ios", "android", "macos", "windows", "linux", "web"];
const VALID_IDIOM: readonly DeviceIdiom[] = ["phone", "pad", "mac", "tv", "desktop", "terminal"];
const VALID_SCHEME: readonly ColorScheme[] = ["light", "dark"];

let configuredProvider: PlatformProvider | null = null;

export function configurePlatformProvider(provider: PlatformProvider | null): void {
  configuredProvider = provider;
}

function isTargetOs(value: unknown): value is TargetOs {
  return typeof value === "string" && (VALID_OS as readonly string[]).includes(value);
}

function isDeviceIdiom(value: unknown): value is DeviceIdiom {
  return typeof value === "string" && (VALID_IDIOM as readonly string[]).includes(value);
}

function positiveOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}

function nonNegativeOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : fallback;
}

function normalizeViewport(raw: unknown): ViewportSize {
  if (raw === null || typeof raw !== "object") return DEFAULT_VIEWPORT;
  const source = raw as { width?: unknown; height?: unknown };
  return {
    width: positiveOr(source.width, DEFAULT_VIEWPORT.width),
    height: positiveOr(source.height, DEFAULT_VIEWPORT.height),
  };
}

function normalizeEdges(raw: unknown): Edges {
  if (raw === null || typeof raw !== "object") return ZERO_EDGES;
  const source = raw as { top?: unknown; right?: unknown; bottom?: unknown; left?: unknown };
  return {
    top: nonNegativeOr(source.top, 0),
    right: nonNegativeOr(source.right, 0),
    bottom: nonNegativeOr(source.bottom, 0),
    left: nonNegativeOr(source.left, 0),
  };
}

function normalizeKeyboard(raw: unknown): KeyboardFrame {
  if (raw === null || typeof raw !== "object") return ZERO_KEYBOARD;
  const source = raw as { height?: unknown; duration?: unknown };
  return {
    height: nonNegativeOr(source.height, 0),
    duration: nonNegativeOr(source.duration, 0),
  };
}

function normalizeSnapshot(raw: Partial<PlatformSnapshot> | null | undefined): PlatformSnapshot {
  if (raw === null || raw === undefined || typeof raw !== "object") {
    return DEFAULT_PLATFORM_SNAPSHOT;
  }
  const os: TargetOs = isTargetOs(raw.os) ? raw.os : "web";
  const fallbackIdiom: DeviceIdiom =
    os === "ios" || os === "android" ? "phone" : "desktop";
  const idiom: DeviceIdiom = isDeviceIdiom(raw.idiom) ? raw.idiom : fallbackIdiom;
  const scheme: ColorScheme =
    typeof raw.colorScheme === "string" && (VALID_SCHEME as readonly string[]).includes(raw.colorScheme)
      ? raw.colorScheme
      : DEFAULT_PLATFORM_SNAPSHOT.colorScheme;
  const catalyst = raw.catalyst === true;
  const fallbackDesktop =
    catalyst || (os !== "ios" && os !== "android" && idiom !== "phone" && idiom !== "pad");
  const desktop = typeof raw.desktop === "boolean" ? raw.desktop : fallbackDesktop;
  return {
    os,
    version: typeof raw.version === "string" ? raw.version : DEFAULT_PLATFORM_SNAPSHOT.version,
    idiom,
    desktop,
    catalyst,
    viewport: normalizeViewport(raw.viewport),
    safeArea: normalizeEdges(raw.safeArea),
    keyboard: normalizeKeyboard(raw.keyboard),
    colorScheme: scheme,
    fontScale: positiveOr(raw.fontScale, 1),
    pixelRatio: positiveOr(raw.pixelRatio, 1),
    reducedMotion: raw.reducedMotion === true,
    reducedTransparency: raw.reducedTransparency === true,
    tabBarAvailable: raw.tabBarAvailable === true,
  };
}

interface NshGlobal {
  readonly platform?: Partial<PlatformSnapshot>;
}

function readGlobalSource(): Partial<PlatformSnapshot> | undefined {
  const scope = globalThis as unknown as {
    __PREET_PLATFORM__?: Partial<PlatformSnapshot>;
    nsh?: NshGlobal;
  };
  if (scope.__PREET_PLATFORM__ !== undefined) return scope.__PREET_PLATFORM__;
  return scope.nsh?.platform;
}

export function getPlatformSnapshot(): PlatformSnapshot {
  const configured = configuredProvider?.();
  if (configured !== undefined && configured !== null) return normalizeSnapshot(configured);
  const globalSource = readGlobalSource();
  if (globalSource !== undefined && globalSource !== null) {
    return normalizeSnapshot(globalSource);
  }
  return DEFAULT_PLATFORM_SNAPSHOT;
}

export interface ParsedOsVersion {
  readonly major: number;
  readonly minor: number;
  readonly build: number;
}

const ZERO_VERSION: ParsedOsVersion = { major: 0, minor: 0, build: 0 };

function parsePart(part: string | undefined): number {
  if (part === undefined) return 0;
  const parsed = Number.parseInt(part, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

export function parseOsVersion(version: string): ParsedOsVersion {
  if (typeof version !== "string" || version.trim().length === 0) return ZERO_VERSION;
  const parts = version.trim().split(".");
  const major = parsePart(parts[0]);
  const minor = parsePart(parts[1]);
  const build = parsePart(parts[2]);
  if (major === 0 && minor === 0 && build === 0) return ZERO_VERSION;
  return { major, minor, build };
}

export function isWindows11(os: TargetOs, version: string): boolean {
  if (os !== "windows") return false;
  const { major, build } = parseOsVersion(version);
  return major >= 11 || (major === 10 && build >= 22000);
}

export function detectPlatformCapabilities(snapshot: PlatformSnapshot): PlatformCapabilities {
  const isWeb = snapshot.os === "web";
  const isMobile =
    !snapshot.desktop &&
    (snapshot.idiom === "phone" ||
      snapshot.idiom === "pad" ||
      snapshot.os === "ios" ||
      snapshot.os === "android");
  const isDesktop =
    snapshot.desktop ||
    snapshot.catalyst ||
    snapshot.os === "macos" ||
    snapshot.os === "windows" ||
    snapshot.os === "linux";
  return {
    isMobile,
    isDesktop,
    isWeb,
    hasNativeBack: snapshot.os === "android",
    hasNativeTabBar:
      snapshot.tabBarAvailable && (snapshot.os === "ios" || snapshot.os === "android"),
    hasWindowControls: isDesktop && !isWeb,
    hasTrafficLights: snapshot.os === "macos" && !snapshot.catalyst,
  };
}

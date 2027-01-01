/**
 * Cross-platform readiness contracts for Preet (nsh 0.12.0).
 * Pure types only; zero runtime imports, zero nsh/* imports.
 */

export type TargetOs = "ios" | "android" | "macos" | "windows" | "linux" | "web";
export type DeviceIdiom = "phone" | "pad" | "mac" | "tv" | "desktop" | "terminal";
export type ColorScheme = "light" | "dark";

/** Safe-area insets, measured in logical px/dp (device-independent pixels). */
export interface Edges {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

/** Viewport dimensions in logical px/dp (device-independent pixels). */
export interface ViewportSize {
  readonly width: number;
  readonly height: number;
}

/**
 * On-screen keyboard state. `height` is in logical px/dp; `duration`
 * is in seconds, matching `computeKeyboardAvoidance`.
 */
export interface KeyboardFrame {
  /** Keyboard height in logical px/dp. */
  readonly height: number;
  /** Transition/animation duration in seconds. */
  readonly duration: number;
}

export interface PlatformSnapshot {
  readonly os: TargetOs;
  readonly version: string;
  readonly idiom: DeviceIdiom;
  readonly desktop: boolean;
  readonly catalyst: boolean;
  readonly viewport: ViewportSize;
  readonly safeArea: Edges;
  readonly keyboard: KeyboardFrame;
  readonly colorScheme: ColorScheme;
  readonly fontScale: number;
  readonly pixelRatio: number;
  readonly reducedMotion: boolean;
  readonly reducedTransparency: boolean;
  readonly tabBarAvailable: boolean;
}

export interface PlatformCapabilities {
  readonly isMobile: boolean;
  readonly isDesktop: boolean;
  readonly isWeb: boolean;
  readonly hasNativeBack: boolean;
  readonly hasNativeTabBar: boolean;
  readonly hasWindowControls: boolean;
  readonly hasTrafficLights: boolean;
}

export type PlatformProvider = () => Partial<PlatformSnapshot>;

// Pure Preet desktop first-run onboarding tour model.
// Zero "nsh" imports, zero raw color literals, deterministic, never throws on malformed input.

export type OnboardingStepId = "welcome" | "themes_glass" | "offline_local" | "media_keys";

/** Subset of PreetIconName used by onboarding step rows. */
export type OnboardingIconId =
  | "sparkles"
  | "user"
  | "log_in"
  | "themes"
  | "bookmark"
  | "library"
  | "volume"
  | "command"
  | "play"
  | "sliders"
  | "shield"
  | "music"
  | "clock"
  | "search";

export interface OnboardingPoint {
  readonly icon: OnboardingIconId;
  readonly title: string;
  readonly detail: string;
}

export interface OnboardingStep {
  readonly id: OnboardingStepId;
  readonly icon: OnboardingIconId;
  readonly eyebrow: string;
  readonly title: string;
  readonly body: string;
  readonly points: readonly OnboardingPoint[];
  readonly primaryLabel: string;
  /** Optional secondary call-to-action rendered on the Welcome step. */
  readonly secondaryLabel: string | null;
  readonly secondaryIcon: OnboardingIconId | null;
}

export interface OnboardingState {
  readonly stepIndex: number;
}

export type OnboardingAction =
  | { readonly type: "next" }
  | { readonly type: "back" }
  | { readonly type: "skip" }
  | { readonly type: "go_to"; readonly stepIndex: number };

export type OnboardingTransitionKind = "stay" | "complete" | "dismiss";

export interface OnboardingTransition {
  readonly kind: OnboardingTransitionKind;
  readonly state: OnboardingState;
}

export interface OnboardingDot {
  readonly index: number;
  readonly active: boolean;
  readonly label: string;
}

export interface OnboardingKeyModifiers {
  readonly meta?: boolean;
  readonly ctrl?: boolean;
  readonly alt?: boolean;
}

export const ONBOARDING_STEPS: readonly OnboardingStep[] = Object.freeze([
  Object.freeze({
    id: "welcome",
    icon: "user",
    eyebrow: "Welcome",
    title: "Welcome to Preet",
    body: "A calm, fast home for YouTube Music and your local library. You can start right away — no account needed.",
    points: Object.freeze([
      Object.freeze({
        icon: "user",
        title: "Listen without an account",
        detail: "Browse, search, and play immediately. Anonymous mode keeps your listening local to this device.",
      }),
      Object.freeze({
        icon: "log_in",
        title: "Sign in when you want",
        detail: "Add YouTube Music for likes, playlists, and history. Session cookies stay private and are never logged.",
      }),
      Object.freeze({
        icon: "shield",
        title: "You stay in control",
        detail: "Skip this tour anytime with Esc or the Skip button — everything here lives in Settings later.",
      }),
    ]),
    primaryLabel: "Continue anonymously",
    secondaryLabel: "Sign in",
    secondaryIcon: "log_in",
  }),
  Object.freeze({
    id: "themes_glass",
    icon: "themes",
    eyebrow: "Make it yours",
    title: "Themes, Kawarp & Glass",
    body: "Preet paints every screen with semantic tokens and layers a soft, artwork-reactive Kawarp mesh behind it.",
    points: Object.freeze([
      Object.freeze({
        icon: "themes",
        title: "Themes & palettes",
        detail: "Pick System, Dark, or Light appearance and choose from curated themes in Settings → Themes.",
      }),
      Object.freeze({
        icon: "sparkles",
        title: "Kawarp dynamic background",
        detail: "A GPU-rendered mesh follows album art color; matte themes fall back to clean solid foundations.",
      }),
      Object.freeze({
        icon: "sliders",
        title: "Frosted glass",
        detail: "Glass blurs the dock, popovers, and queue while text stays solid and readable at 4.5:1 or better.",
      }),
    ]),
    primaryLabel: "Next",
    secondaryLabel: null,
    secondaryIcon: null,
  }),
  Object.freeze({
    id: "offline_local",
    icon: "bookmark",
    eyebrow: "Your library, everywhere",
    title: "Offline & Local Folders",
    body: "Keep music close when the network drops — save tracks for offline and add folders from your own drive.",
    points: Object.freeze([
      Object.freeze({
        icon: "bookmark",
        title: "Offline downloads",
        detail: "Downloaded tracks play from local storage when a stream expires or you lose connectivity.",
      }),
      Object.freeze({
        icon: "library",
        title: "Local folders",
        detail: "Point Preet at folders on this computer; it scans and plays them alongside your library.",
      }),
      Object.freeze({
        icon: "shield",
        title: "Local-only by default",
        detail: "Folder paths never leave your device, and scans stay inside the folders you approve.",
      }),
    ]),
    primaryLabel: "Next",
    secondaryLabel: null,
    secondaryIcon: null,
  }),
  Object.freeze({
    id: "media_keys",
    icon: "volume",
    eyebrow: "Stay in flow",
    title: "Media Keys & Shortcuts",
    body: "Hardware media keys and a compact keyboard map keep you in control without leaving the music.",
    points: Object.freeze([
      Object.freeze({
        icon: "volume",
        title: "Hardware media keys",
        detail: "Play, pause, next, previous, and volume keys work from anywhere on the desktop.",
      }),
      Object.freeze({
        icon: "command",
        title: "Essentials",
        detail: "Space play/pause · J/L seek · M mute · Q queue · / or ⌘F search · ⌘K command palette.",
      }),
      Object.freeze({
        icon: "play",
        title: "Find anything fast",
        detail: "Open the command palette to jump to routes, tracks, playlists, themes, and settings.",
      }),
    ]),
    primaryLabel: "Start listening",
    secondaryLabel: null,
    secondaryIcon: null,
  }),
]);

export const ONBOARDING_STEP_COUNT = ONBOARDING_STEPS.length;
export const ONBOARDING_SKIP_LABEL = "Skip tour";
export const ONBOARDING_BACK_LABEL = "Back";

/** Clamps any untrusted index into the valid step range (0..count-1). */
export function clampOnboardingStep(index: unknown): number {
  if (typeof index !== "number" || !Number.isFinite(index)) return 0;
  const floored = Math.floor(index);
  if (floored < 0) return 0;
  if (floored >= ONBOARDING_STEP_COUNT) return ONBOARDING_STEP_COUNT - 1;
  return floored;
}

export function createOnboardingState(stepIndex: unknown = 0): OnboardingState {
  return { stepIndex: clampOnboardingStep(stepIndex) };
}

/** Always returns a valid step definition, even for malformed indexes. */
export function getOnboardingStep(stepIndex: unknown): OnboardingStep {
  return ONBOARDING_STEPS[clampOnboardingStep(stepIndex)]!;
}

export function isFinalOnboardingStep(stepIndex: unknown): boolean {
  return clampOnboardingStep(stepIndex) === ONBOARDING_STEP_COUNT - 1;
}

export function onboardingProgressLabel(stepIndex: unknown): string {
  return `Step ${clampOnboardingStep(stepIndex) + 1} of ${ONBOARDING_STEP_COUNT}`;
}

export function onboardingDots(stepIndex: unknown): OnboardingDot[] {
  const active = clampOnboardingStep(stepIndex);
  const dots: OnboardingDot[] = [];
  for (let i = 0; i < ONBOARDING_STEP_COUNT; i++) {
    dots.push({
      index: i,
      active: i === active,
      label: ONBOARDING_STEPS[i]!.eyebrow,
    });
  }
  return dots;
}

function stay(state: OnboardingState): OnboardingTransition {
  return { kind: "stay", state };
}

export function nextOnboarding(state: OnboardingState): OnboardingTransition {
  const current = clampOnboardingStep(state?.stepIndex);
  if (current >= ONBOARDING_STEP_COUNT - 1) {
    return { kind: "complete", state: { stepIndex: current } };
  }
  return { kind: "stay", state: { stepIndex: current + 1 } };
}

export function previousOnboarding(state: OnboardingState): OnboardingTransition {
  const current = clampOnboardingStep(state?.stepIndex);
  if (current <= 0) return stay({ stepIndex: 0 });
  return { kind: "stay", state: { stepIndex: current - 1 } };
}

export function skipOnboarding(state: OnboardingState): OnboardingTransition {
  return { kind: "dismiss", state: { stepIndex: clampOnboardingStep(state?.stepIndex) } };
}

export function goToOnboardingStep(state: OnboardingState, stepIndex: unknown): OnboardingTransition {
  const next = clampOnboardingStep(stepIndex);
  const current = clampOnboardingStep(state?.stepIndex);
  return stay({ stepIndex: next === current ? current : next });
}

export function reduceOnboarding(
  state: OnboardingState,
  action: OnboardingAction,
): OnboardingTransition {
  if (!action || typeof action !== "object") return stay(createOnboardingState(state?.stepIndex));
  switch (action.type) {
    case "next":
      return nextOnboarding(state);
    case "back":
      return previousOnboarding(state);
    case "skip":
      return skipOnboarding(state);
    case "go_to":
      return goToOnboardingStep(state, action.stepIndex);
    default:
      return stay(createOnboardingState(state?.stepIndex));
  }
}

/**
 * Keyboard handling for the tour:
 * Escape dismisses (never completes), ArrowRight advances/completes, ArrowLeft goes back.
 * Modifier chords are ignored so global shortcuts keep working.
 */
export function handleOnboardingKey(
  state: OnboardingState,
  key: string,
  modifiers?: OnboardingKeyModifiers,
): OnboardingTransition {
  const safe = createOnboardingState(state?.stepIndex);
  if (typeof key !== "string" || key.length === 0) return stay(safe);
  const lowered = key.trim().toLowerCase();
  if (lowered === "escape" || lowered === "esc") {
    return skipOnboarding(safe);
  }
  if (modifiers?.meta === true || modifiers?.ctrl === true || modifiers?.alt === true) {
    return stay(safe);
  }
  if (lowered === "arrowright" || lowered === "right" || lowered === "enter" || lowered === "return") {
    return nextOnboarding(safe);
  }
  if (lowered === "arrowleft" || lowered === "left") {
    return previousOnboarding(safe);
  }
  return stay(safe);
}

export function onboardingActionFromTransition(
  transition: OnboardingTransition,
): "continue" | "complete" | "dismiss" | "none" {
  if (!transition || typeof transition !== "object") return "none";
  if (transition.kind === "complete") return "complete";
  if (transition.kind === "dismiss") return "dismiss";
  const prev = transition.state?.stepIndex;
  return typeof prev === "number" ? "continue" : "none";
}

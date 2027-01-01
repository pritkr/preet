// Preet desktop — 4-step first-run onboarding tour overlay.
// Editorial card rhythm: chapter header, hero, feature panel, crisp step dots,
// hairline footer. Solid semantic surfaces and solid 100%-opacity ink (>=4.5:1),
// zero raw hex literals, Escape dismisses, and every step is skippable.

import { effect, keymap, signal, Text, View } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import { PreetIcon } from "../icons/PreetIcons";
import {
  createOnboardingState,
  getOnboardingStep,
  goToOnboardingStep,
  handleOnboardingKey,
  isFinalOnboardingStep,
  ONBOARDING_BACK_LABEL,
  ONBOARDING_SKIP_LABEL,
  onboardingDots,
  onboardingProgressLabel,
  previousOnboarding,
  nextOnboarding,
  type OnboardingPoint,
  type OnboardingTransition,
} from "./onboarding_model";

export interface OnboardingTourProps {
  readonly theme: ResolvedTheme;
  readonly open: boolean;
  /** Step index shown the next time the tour opens. */
  readonly initialStepIndex?: number;
  /**
   * Called when the tour closes. `completed` is true only after the last step's
   * primary action finishes; Skip and Escape pass false.
   */
  readonly onDismiss: (completed: boolean) => void;
  /** Optional Sign-In handoff from the Welcome step. */
  readonly onSignIn?: () => void;
  /** Overrides the resolved theme's reduced-motion flag for press feedback. */
  readonly reducedMotion?: boolean;
  readonly testID?: string;
}

const MIN_TOUCH_TARGET = 44;
const CARD_PADDING = 24;

function focusRing(t: ResolvedTheme) {
  return {
    outlineWidth: 2,
    outlineColor: t.tokens.focus,
    outlineStyle: "solid" as const,
    outlineOffset: 2,
  };
}

function subtleHover(t: ResolvedTheme) {
  return { backgroundColor: parseColorToRgba(t.tokens.ink_active, t.polarity === "dark" ? 0.1 : 0.07) };
}

function subtlePressed(t: ResolvedTheme, reducedMotion: boolean) {
  const backgroundColor = parseColorToRgba(t.tokens.ink_active, t.polarity === "dark" ? 0.16 : 0.12);
  return reducedMotion ? { backgroundColor } : { backgroundColor, transform: [{ scale: 0.97 }] };
}

function accentHover() {
  return { opacity: 0.92 };
}

function accentPressed(reducedMotion: boolean) {
  return reducedMotion ? { opacity: 0.82 } : { opacity: 0.82, transform: [{ scale: 0.97 }] };
}

function Keycap(props: { readonly theme: ResolvedTheme; readonly label: string }) {
  const t = props.theme;
  return (
    <View
      style={{
        minWidth: 26,
        height: 22,
        paddingLeft: 7,
        paddingRight: 7,
        borderRadius: 6,
        borderWidth: 1,
        borderBottomWidth: 2,
        borderColor: t.tokens.border,
        backgroundColor: t.tokens.elevated,
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
      }}
    >
      <Text
        style={{
          fontSize: 11,
          lineHeight: 14,
          fontWeight: "700",
          letterSpacing: 0.1,
          color: t.tokens.ink_middle,
          fontVariant: ["tabular-nums"],
        }}
      >
        {props.label}
      </Text>
    </View>
  );
}

function PointRow(props: { readonly theme: ResolvedTheme; readonly point: OnboardingPoint; readonly last: boolean }) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "flex-start",
        gap: 12,
        paddingTop: 12,
        paddingBottom: 12,
        borderBottomWidth: props.last ? 0 : 1,
        borderBottomColor: t.tokens.border,
      }}
    >
      <View
        style={{
          width: 32,
          height: 32,
          borderRadius: 10,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.16 : 0.1),
          flexShrink: 0,
        }}
      >
        <PreetIcon name={props.point.icon} size={16} color={t.tokens.accent_vivid} />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 2, paddingTop: 1 }}>
        <Text
          style={{
            fontSize: 14,
            lineHeight: 20,
            fontWeight: "600",
            color: t.tokens.ink_active,
          }}
        >
          {props.point.title}
        </Text>
        <Text
          style={{
            fontSize: 13,
            lineHeight: 19,
            fontWeight: "400",
            color: t.tokens.ink_near,
          }}
        >
          {props.point.detail}
        </Text>
      </View>
    </View>
  );
}

export function OnboardingTour(props: OnboardingTourProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const reducedMotion = props.reducedMotion ?? t.reducedMotion === true;
  const base = typeof props.testID === "string" && props.testID.length > 0 ? props.testID : "onboarding-tour";
  const stepIndex = signal(0);
  let wasOpen = false;

  const step = () => getOnboardingStep(stepIndex());
  const finalStep = () => isFinalOnboardingStep(stepIndex());

  const apply = (transition: OnboardingTransition) => {
    if (transition.kind === "dismiss") {
      props.onDismiss(false);
      return;
    }
    if (transition.kind === "complete") {
      props.onDismiss(true);
      return;
    }
    stepIndex.set(transition.state.stepIndex);
  };

  // Reset to the requested entry step each time the tour opens.
  effect(() => {
    const isOpen = props.open === true;
    if (isOpen && !wasOpen) {
      stepIndex.set(createOnboardingState(props.initialStepIndex ?? 0).stepIndex);
    }
    wasOpen = isOpen;
  });

  // Escape dismisses; Left/Right walk the steps while the tour is open.
  effect(() => {
    const isOpen = props.open === true;
    if (!isOpen) return;
    const options = { when: "always" as const };
    const unbind = [
      keymap.bind(
        "escape",
        () => apply(handleOnboardingKey(createOnboardingState(stepIndex()), "escape")),
        options,
      ),
      keymap.bind(
        "left",
        () => apply(handleOnboardingKey(createOnboardingState(stepIndex()), "arrowleft")),
        options,
      ),
      keymap.bind(
        "right",
        () => apply(handleOnboardingKey(createOnboardingState(stepIndex()), "arrowright")),
        options,
      ),
    ];
    return () => {
      for (let i = 0; i < unbind.length; i++) unbind[i]();
    };
  });

  const goNext = () => {
    apply(nextOnboarding(createOnboardingState(stepIndex())));
  };

  const goBack = () => {
    apply(previousOnboarding(createOnboardingState(stepIndex())));
  };

  const skip = () => {
    props.onDismiss(false);
  };

  const signIn = () => {
    if (props.onSignIn) props.onSignIn();
    props.onDismiss(false);
  };

  return (
    <If when={props.open === true}>
      <View
        testID={`${base}-backdrop`}
        style={{
          position: "absolute",
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
          zIndex: 80,
          alignItems: "center",
          justifyContent: "center",
          paddingLeft: 20,
          paddingRight: 20,
          paddingTop: 20,
          paddingBottom: 20,
          backgroundColor: parseColorToRgba(t.tokens.foundation, isDark ? 0.72 : 0.52),
        }}
      >
        <View
          testID={`${base}-dialog`}
          role="dialog"
          accessibilityLabel={`Onboarding tour: ${step().title}`}
          style={{
            width: 540,
            maxWidth: "100%",
            maxHeight: "100%",
            borderRadius: 24,
            borderWidth: 1,
            borderColor: t.tokens.border,
            backgroundColor: t.tokens.surface,
            paddingLeft: CARD_PADDING + 4,
            paddingRight: CARD_PADDING + 4,
            paddingTop: CARD_PADDING,
            paddingBottom: 18,
            gap: 0,
          }}
        >
          {/* Chapter header: icon tile, eyebrow + progress, Escape keycap */}
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <View
              style={{
                width: 46,
                height: 46,
                borderRadius: 15,
                borderWidth: 1,
                borderColor: parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.34 : 0.26),
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.18 : 0.12),
                flexShrink: 0,
              }}
            >
              <PreetIcon name={step().icon} size={22} color={t.tokens.accent_vivid} />
            </View>
            <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
              <Text
                testID={`${base}-eyebrow`}
                style={{
                  fontSize: 11,
                  lineHeight: 14,
                  fontWeight: "700",
                  letterSpacing: 0.9,
                  color: t.tokens.accent_vivid,
                }}
              >
                {step().eyebrow}
              </Text>
              <Text
                testID={`${base}-progress`}
                accessibilityLabel={`Onboarding progress: ${onboardingProgressLabel(stepIndex())}`}
                accessibilityLiveRegion="polite"
                style={{
                  fontSize: 12,
                  lineHeight: 16,
                  fontWeight: "600",
                  color: t.tokens.ink_distant,
                  fontVariant: ["tabular-nums"],
                }}
              >
                {onboardingProgressLabel(stepIndex())}
              </Text>
            </View>
            <Keycap theme={t} label="Esc" />
          </View>

          {/* Hero: title + body */}
          <View testID={`${base}-step-${step().id}`} style={{ gap: 8, marginTop: 20 }}>
            <Text
              role="header"
              style={{
                fontSize: 28,
                lineHeight: 34,
                fontWeight: "700",
                letterSpacing: -0.3,
                color: t.tokens.ink_active,
              }}
            >
              {step().title}
            </Text>
            <Text
              style={{
                fontSize: 15,
                lineHeight: 22,
                fontWeight: "400",
                color: t.tokens.ink_near,
              }}
            >
              {step().body}
            </Text>
          </View>

          {/* Feature panel: hairline-separated rows on a quiet elevated inset */}
          <View
            testID={`${base}-points`}
            style={{
              marginTop: 18,
              paddingLeft: 14,
              paddingRight: 14,
              borderRadius: 16,
              borderWidth: 1,
              borderColor: t.tokens.border,
              backgroundColor: t.tokens.elevated,
            }}
          >
            <Each of={step().points} key={(point) => point.title}>
              {(point, index) => {
                const item = point();
                return (
                  <PointRow
                    theme={t}
                    point={item}
                    last={index() === step().points.length - 1}
                  />
                );
              }}
            </Each>
          </View>

          {/* Crisp step dots — each dot is a real, focusable target */}
          <View
            testID={`${base}-dots`}
            accessibilityLabel={onboardingProgressLabel(stepIndex())}
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              marginTop: 10,
            }}
          >
            <Each of={onboardingDots(stepIndex())} key={(dot) => String(dot.index)}>
              {(dot) => {
                const d = dot();
                return (
                  <View
                    role="button"
                    testID={`${base}-dot-${d.index}`}
                    accessibilityLabel={`Go to ${d.label}`}
                    accessibilityState={{ selected: d.active }}
                    onPress={() =>
                      apply(goToOnboardingStep(createOnboardingState(stepIndex()), d.index))
                    }
                    hoverStyle={subtleHover(t)}
                    activeStyle={subtlePressed(t, reducedMotion)}
                    focusVisibleStyle={focusRing(t)}
                    style={{
                      minWidth: 30,
                      height: 34,
                      paddingLeft: 5,
                      paddingRight: 5,
                      alignItems: "center",
                      justifyContent: "center",
                      borderRadius: 999,
                    }}
                  >
                    <View
                      style={{
                        width: d.active ? 22 : 6,
                        height: 6,
                        borderRadius: 999,
                        backgroundColor: d.active
                          ? t.tokens.accent_vivid
                          : parseColorToRgba(t.tokens.ink_middle, isDark ? 0.42 : 0.36),
                      }}
                    />
                  </View>
                );
              }}
            </Each>
          </View>

          {/* Footer: hairline separator, Skip on the left, actions on the right */}
          <View
            style={{
              marginTop: 8,
              paddingTop: 14,
              borderTopWidth: 1,
              borderTopColor: t.tokens.border,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              flexWrap: "wrap",
            }}
          >
            <View
              testID={`${base}-skip`}
              role="button"
              accessibilityLabel="Skip onboarding tour"
              onPress={skip}
              hoverStyle={subtleHover(t)}
              activeStyle={subtlePressed(t, reducedMotion)}
              focusVisibleStyle={focusRing(t)}
              style={{
                minHeight: MIN_TOUCH_TARGET,
                paddingLeft: 12,
                paddingRight: 12,
                borderRadius: 12,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text
                style={{
                  fontSize: 13,
                  lineHeight: 18,
                  fontWeight: "600",
                  color: t.tokens.ink_middle,
                }}
              >
                {ONBOARDING_SKIP_LABEL}
              </Text>
            </View>

            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "flex-end",
                gap: 10,
                flexWrap: "wrap",
              }}
            >
              <If when={!finalStep()}>
                <If when={step().secondaryLabel !== null && props.onSignIn !== undefined}>
                  <View
                    testID={`${base}-sign-in`}
                    role="button"
                    accessibilityLabel={step().secondaryLabel ?? "Sign in"}
                    onPress={signIn}
                    hoverStyle={subtleHover(t)}
                    activeStyle={subtlePressed(t, reducedMotion)}
                    focusVisibleStyle={focusRing(t)}
                    style={{
                      minHeight: MIN_TOUCH_TARGET,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 7,
                      paddingLeft: 14,
                      paddingRight: 16,
                      borderRadius: 12,
                      borderWidth: 1,
                      borderColor: t.tokens.border,
                      backgroundColor: t.tokens.elevated,
                    }}
                  >
                    <PreetIcon
                      name={step().secondaryIcon ?? "log_in"}
                      size={16}
                      color={t.tokens.ink_near}
                    />
                    <Text
                      style={{
                        fontSize: 13,
                        lineHeight: 18,
                        fontWeight: "600",
                        color: t.tokens.ink_near,
                      }}
                    >
                      {step().secondaryLabel}
                    </Text>
                  </View>
                </If>
              </If>

              <If when={stepIndex() > 0}>
                <View
                  testID={`${base}-back`}
                  role="button"
                  accessibilityLabel="Previous onboarding step"
                  onPress={goBack}
                  hoverStyle={subtleHover(t)}
                  activeStyle={subtlePressed(t, reducedMotion)}
                  focusVisibleStyle={focusRing(t)}
                  style={{
                    minHeight: MIN_TOUCH_TARGET,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                    paddingLeft: 12,
                    paddingRight: 16,
                    borderRadius: 12,
                    borderWidth: 1,
                    borderColor: t.tokens.border,
                    backgroundColor: t.tokens.elevated,
                  }}
                >
                  <PreetIcon name="arrow_left" size={15} color={t.tokens.ink_near} />
                  <Text
                    style={{
                      fontSize: 13,
                      lineHeight: 18,
                      fontWeight: "600",
                      color: t.tokens.ink_near,
                    }}
                  >
                    {ONBOARDING_BACK_LABEL}
                  </Text>
                </View>
              </If>

              <View
                testID={`${base}-primary`}
                role="button"
                accessibilityLabel={step().primaryLabel}
                onPress={goNext}
                hoverStyle={accentHover()}
                activeStyle={accentPressed(reducedMotion)}
                focusVisibleStyle={focusRing(t)}
                style={{
                  minHeight: MIN_TOUCH_TARGET,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 7,
                  paddingLeft: 18,
                  paddingRight: 16,
                  borderRadius: 12,
                  backgroundColor: t.tokens.accent_vivid,
                }}
              >
                <Text
                  style={{
                    fontSize: 13,
                    lineHeight: 18,
                    fontWeight: "700",
                    color: t.tokens.on_accent,
                  }}
                >
                  {step().primaryLabel}
                </Text>
                <PreetIcon
                  name={finalStep() ? "play" : "arrow_right"}
                  size={finalStep() ? 12 : 15}
                  color={t.tokens.on_accent}
                  filled={finalStep()}
                />
              </View>
            </View>
          </View>
        </View>
      </View>
    </If>
  );
}

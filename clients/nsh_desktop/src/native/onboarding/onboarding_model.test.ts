import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  clampOnboardingStep,
  createOnboardingState,
  getOnboardingStep,
  goToOnboardingStep,
  handleOnboardingKey,
  isFinalOnboardingStep,
  nextOnboarding,
  ONBOARDING_BACK_LABEL,
  ONBOARDING_SKIP_LABEL,
  ONBOARDING_STEP_COUNT,
  ONBOARDING_STEPS,
  onboardingActionFromTransition,
  onboardingDots,
  onboardingProgressLabel,
  previousOnboarding,
  reduceOnboarding,
  skipOnboarding,
  type OnboardingAction,
} from "./onboarding_model";

const DIR = import.meta.dir;

describe("onboarding steps catalog", () => {
  test("defines the 4 expected steps in order", () => {
    expect(ONBOARDING_STEP_COUNT).toBe(4);
    expect(ONBOARDING_STEPS.map((s) => s.id)).toEqual([
      "welcome",
      "themes_glass",
      "offline_local",
      "media_keys",
    ]);
    expect(ONBOARDING_SKIP_LABEL.length).toBeGreaterThan(0);
    expect(ONBOARDING_BACK_LABEL.length).toBeGreaterThan(0);
  });

  test("each step has non-empty copy, points, and primary label", () => {
    for (const step of ONBOARDING_STEPS) {
      expect(step.eyebrow.trim().length).toBeGreaterThan(0);
      expect(step.title.trim().length).toBeGreaterThan(0);
      expect(step.body.trim().length).toBeGreaterThan(0);
      expect(step.primaryLabel.trim().length).toBeGreaterThan(0);
      expect(step.points.length).toBeGreaterThanOrEqual(2);
      for (const point of step.points) {
        expect(point.title.trim().length).toBeGreaterThan(0);
        expect(point.detail.trim().length).toBeGreaterThan(0);
      }
    }
    expect(ONBOARDING_STEPS[0]!.secondaryLabel).toBe("Sign in");
    expect(ONBOARDING_STEPS[1]!.secondaryLabel).toBeNull();
    expect(ONBOARDING_STEPS[2]!.secondaryLabel).toBeNull();
    expect(ONBOARDING_STEPS[3]!.secondaryLabel).toBeNull();
  });
});

describe("clamping and selectors", () => {
  test("clampOnboardingStep handles malformed and out-of-range inputs", () => {
    expect(clampOnboardingStep(-10)).toBe(0);
    expect(clampOnboardingStep(-1)).toBe(0);
    expect(clampOnboardingStep(0)).toBe(0);
    expect(clampOnboardingStep(1.9)).toBe(1);
    expect(clampOnboardingStep(3)).toBe(3);
    expect(clampOnboardingStep(99)).toBe(3);
    expect(clampOnboardingStep(Number.NaN)).toBe(0);
    expect(clampOnboardingStep(Number.POSITIVE_INFINITY)).toBe(0);
    expect(clampOnboardingStep(Number.NEGATIVE_INFINITY)).toBe(0);
    expect(clampOnboardingStep("2")).toBe(0);
    expect(clampOnboardingStep(null)).toBe(0);
    expect(clampOnboardingStep(undefined)).toBe(0);
  });

  test("createOnboardingState and getOnboardingStep always return valid values", () => {
    expect(createOnboardingState()).toEqual({ stepIndex: 0 });
    expect(createOnboardingState(99)).toEqual({ stepIndex: 3 });
    expect(getOnboardingStep(-5).id).toBe("welcome");
    expect(getOnboardingStep(1).id).toBe("themes_glass");
    expect(getOnboardingStep(2).id).toBe("offline_local");
    expect(getOnboardingStep(99).id).toBe("media_keys");
  });

  test("isFinalOnboardingStep, onboardingProgressLabel, and onboardingDots", () => {
    expect(isFinalOnboardingStep(0)).toBe(false);
    expect(isFinalOnboardingStep(2)).toBe(false);
    expect(isFinalOnboardingStep(3)).toBe(true);
    expect(isFinalOnboardingStep(42)).toBe(true);

    expect(onboardingProgressLabel(0)).toBe("Step 1 of 4");
    expect(onboardingProgressLabel(1)).toBe("Step 2 of 4");
    expect(onboardingProgressLabel(3)).toBe("Step 4 of 4");
    expect(onboardingProgressLabel(-1)).toBe("Step 1 of 4");
    expect(onboardingProgressLabel(99)).toBe("Step 4 of 4");

    const dots = onboardingDots(2);
    expect(dots).toHaveLength(4);
    expect(dots.map((d) => d.active)).toEqual([false, false, true, false]);
    expect(dots.map((d) => d.index)).toEqual([0, 1, 2, 3]);
    expect(dots[2]!.label).toBe(ONBOARDING_STEPS[2]!.eyebrow);
  });
});

describe("state transitions", () => {
  test("nextOnboarding advances through all steps and completes on the last", () => {
    expect(nextOnboarding({ stepIndex: 0 })).toEqual({ kind: "stay", state: { stepIndex: 1 } });
    expect(nextOnboarding({ stepIndex: 1 })).toEqual({ kind: "stay", state: { stepIndex: 2 } });
    expect(nextOnboarding({ stepIndex: 2 })).toEqual({ kind: "stay", state: { stepIndex: 3 } });
    expect(nextOnboarding({ stepIndex: 3 })).toEqual({ kind: "complete", state: { stepIndex: 3 } });
  });

  test("previousOnboarding steps back and clamps at 0", () => {
    expect(previousOnboarding({ stepIndex: 3 })).toEqual({ kind: "stay", state: { stepIndex: 2 } });
    expect(previousOnboarding({ stepIndex: 1 })).toEqual({ kind: "stay", state: { stepIndex: 0 } });
    expect(previousOnboarding({ stepIndex: 0 })).toEqual({ kind: "stay", state: { stepIndex: 0 } });
  });

  test("skipOnboarding always dismisses with clamped step index", () => {
    expect(skipOnboarding({ stepIndex: 1 })).toEqual({ kind: "dismiss", state: { stepIndex: 1 } });
    expect(skipOnboarding({ stepIndex: 99 })).toEqual({ kind: "dismiss", state: { stepIndex: 3 } });
  });

  test("goToOnboardingStep clamps target index", () => {
    expect(goToOnboardingStep({ stepIndex: 0 }, 2)).toEqual({ kind: "stay", state: { stepIndex: 2 } });
    expect(goToOnboardingStep({ stepIndex: 2 }, -5)).toEqual({ kind: "stay", state: { stepIndex: 0 } });
    expect(goToOnboardingStep({ stepIndex: 1 }, 99)).toEqual({ kind: "stay", state: { stepIndex: 3 } });
    expect(goToOnboardingStep({ stepIndex: 1 }, 1)).toEqual({ kind: "stay", state: { stepIndex: 1 } });
  });

  test("reduceOnboarding dispatches valid actions and ignores malformed ones", () => {
    expect(reduceOnboarding({ stepIndex: 0 }, { type: "next" })).toEqual({
      kind: "stay",
      state: { stepIndex: 1 },
    });
    expect(reduceOnboarding({ stepIndex: 2 }, { type: "back" })).toEqual({
      kind: "stay",
      state: { stepIndex: 1 },
    });
    expect(reduceOnboarding({ stepIndex: 1 }, { type: "skip" })).toEqual({
      kind: "dismiss",
      state: { stepIndex: 1 },
    });
    expect(reduceOnboarding({ stepIndex: 0 }, { type: "go_to", stepIndex: 3 })).toEqual({
      kind: "stay",
      state: { stepIndex: 3 },
    });
    expect(
      reduceOnboarding({ stepIndex: 2 }, { type: "unknown" } as unknown as OnboardingAction),
    ).toEqual({
      kind: "stay",
      state: { stepIndex: 2 },
    });
    expect(reduceOnboarding({ stepIndex: 1 }, null as unknown as OnboardingAction)).toEqual({
      kind: "stay",
      state: { stepIndex: 1 },
    });
  });

  test("onboardingActionFromTransition maps transition kinds safely", () => {
    expect(onboardingActionFromTransition({ kind: "stay", state: { stepIndex: 1 } })).toBe("continue");
    expect(onboardingActionFromTransition({ kind: "complete", state: { stepIndex: 3 } })).toBe("complete");
    expect(onboardingActionFromTransition({ kind: "dismiss", state: { stepIndex: 0 } })).toBe("dismiss");
    expect(onboardingActionFromTransition(null as unknown as ReturnType<typeof skipOnboarding>)).toBe("none");
  });
});

describe("keyboard handling", () => {
  test("Escape dismisses from any step even with modifiers", () => {
    expect(handleOnboardingKey({ stepIndex: 0 }, "Escape")).toEqual({
      kind: "dismiss",
      state: { stepIndex: 0 },
    });
    expect(handleOnboardingKey({ stepIndex: 2 }, " esc ")).toEqual({
      kind: "dismiss",
      state: { stepIndex: 2 },
    });
    expect(handleOnboardingKey({ stepIndex: 3 }, "escape", { meta: true })).toEqual({
      kind: "dismiss",
      state: { stepIndex: 3 },
    });
  });

  test("ArrowRight and Enter advance and complete on the final step", () => {
    expect(handleOnboardingKey({ stepIndex: 0 }, "ArrowRight")).toEqual({
      kind: "stay",
      state: { stepIndex: 1 },
    });
    expect(handleOnboardingKey({ stepIndex: 1 }, "right")).toEqual({
      kind: "stay",
      state: { stepIndex: 2 },
    });
    expect(handleOnboardingKey({ stepIndex: 2 }, "Enter")).toEqual({
      kind: "stay",
      state: { stepIndex: 3 },
    });
    expect(handleOnboardingKey({ stepIndex: 3 }, "return")).toEqual({
      kind: "complete",
      state: { stepIndex: 3 },
    });
  });

  test("ArrowLeft goes back and clamps at 0", () => {
    expect(handleOnboardingKey({ stepIndex: 2 }, "ArrowLeft")).toEqual({
      kind: "stay",
      state: { stepIndex: 1 },
    });
    expect(handleOnboardingKey({ stepIndex: 0 }, "left")).toEqual({
      kind: "stay",
      state: { stepIndex: 0 },
    });
  });

  test("ignores modifier chords and unrelated keys", () => {
    expect(handleOnboardingKey({ stepIndex: 1 }, "ArrowRight", { meta: true })).toEqual({
      kind: "stay",
      state: { stepIndex: 1 },
    });
    expect(handleOnboardingKey({ stepIndex: 1 }, "ArrowLeft", { ctrl: true })).toEqual({
      kind: "stay",
      state: { stepIndex: 1 },
    });
    expect(handleOnboardingKey({ stepIndex: 1 }, "Enter", { alt: true })).toEqual({
      kind: "stay",
      state: { stepIndex: 1 },
    });
    expect(handleOnboardingKey({ stepIndex: 1 }, "x")).toEqual({
      kind: "stay",
      state: { stepIndex: 1 },
    });
    expect(handleOnboardingKey({ stepIndex: 1 }, "")).toEqual({
      kind: "stay",
      state: { stepIndex: 1 },
    });
  });
});

describe("static hygiene contracts", () => {
  test("zero raw color literals across onboarding module", () => {
    for (const file of ["index.ts", "onboarding_model.ts", "OnboardingTour.tsx"]) {
      const src = readFileSync(join(DIR, file), "utf8");
      expect(src).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(src).not.toMatch(/\b(?:rgba?|hsla?)\s*\(/);
    }
  });

  test("onboarding_model.ts has no nsh imports", () => {
    const src = readFileSync(join(DIR, "onboarding_model.ts"), "utf8");
    expect(src).not.toMatch(/from\s+["']nsh/);
  });

  test("OnboardingTour.tsx keeps >=44pt buttons, Escape dismiss, and progress UI", () => {
    const src = readFileSync(join(DIR, "OnboardingTour.tsx"), "utf8");
    expect(src).toContain("const MIN_TOUCH_TARGET = 44;");
    expect(src).toContain('keymap.bind(\n        "escape"');
    expect(src).toContain("onboardingProgressLabel");
    expect(src).toContain("onboardingDots");
    expect(src).toContain("testID={`${base}-skip`}");
    expect(src).toContain("testID={`${base}-back`}");
    expect(src).toContain("testID={`${base}-primary`}");
  });

  test("OnboardingTour exposes labelled step progress, focus rings, Escape, and reduced-motion feedback", () => {
    const src = readFileSync(join(DIR, "OnboardingTour.tsx"), "utf8");

    // Step progress is announced with an explicit accessible label and live region.
    expect(src).toContain(
      "accessibilityLabel={`Onboarding progress: ${onboardingProgressLabel(stepIndex())}`}",
    );
    expect(src).toContain('accessibilityLiveRegion="polite"');

    // Every interactive role has a visible keyboard focus ring.
    const buttons = src.match(/role="button"/g)?.length ?? 0;
    const rings = src.match(/focusVisibleStyle=\{focusRing\(t\)\}/g)?.length ?? 0;
    expect(buttons).toBeGreaterThan(0);
    expect(rings).toBe(buttons);

    // Escape dismisses through the model's escape handler while the tour is open.
    expect(src).toContain('keymap.bind(\n        "escape"');
    expect(src).toContain('handleOnboardingKey(createOnboardingState(stepIndex()), "escape")');

    // Reduced motion comes from the theme unless explicitly overridden, and drops scale transforms.
    expect(src).toContain("const reducedMotion = props.reducedMotion ?? t.reducedMotion === true;");
    expect(src).toContain("reducedMotion ? { backgroundColor } : { backgroundColor, transform: [{ scale: 0.97 }] }");
    expect(src).toContain("reducedMotion ? { opacity: 0.82 } : { opacity: 0.82, transform: [{ scale: 0.97 }] }");
    expect(src).not.toContain("subtlePressed(t)}");
    expect(src).not.toContain("accentPressed()}");
  });
});

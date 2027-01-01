// Aeri-parity Listening settings sections: Playback, Sound, Equalizer, Lyrics, Music videos.
// Semantic tokens only; zero raw hex literals.
import { Text, View, signal } from "nsh";
import { Input, Slider, Switch } from "nsh/base";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import type { LocalFolderRecord } from "../../runtime/local_library_client";
import {
  DEFAULT_EXTENDED_PREFERENCES,
  EQ_BAND_LABELS,
  applyEqPreset,
  computeEqPreampDb,
  isGaplessEffective,
  resetEqualizer,
  setEqBandDb,
  type EqualizerPreferences,
  type LyricsPreferences,
  type MusicVideosPreferences,
  type PlaybackPreferences,
  type SoundPreferences,
} from "../../runtime/session_prefs";
import { PreetIcon, type PreetIconName } from "../icons/PreetIcons";
import {
  SLEEP_TIMER_OPTIONS,
  formatSleepTimerRemaining,
  type SleepTimerOption,
} from "../palette/palette_model";
import {
  CROSSFADE_CURVE_OPTIONS,
  CROSSFEED_OPTIONS,
  DONT_TRANSLATE_OPTIONS,
  EQ_PRESET_OPTIONS,
  LYRICS_FONT_OPTIONS,
  LYRICS_STYLE_OPTIONS,
  LYRICS_WEIGHT_OPTIONS,
  NORMALIZATION_OPTIONS,
  SETTINGS_BOUNDS,
  TRANSLATE_LANGUAGE_OPTIONS,
  VIDEO_QUALITY_OPTIONS,
  VOLUME_STEP_OPTIONS,
  formatBalanceLabel,
  formatDbLabel,
  type CrossfadeCurveOption,
} from "./settings_model";
import {
  SettingCard,
  SettingRow,
  SettingSelectRow,
  SettingSliderRow,
  settingRowFrame,
} from "./SettingsPrimitives";

const SECTION_ICONS = {
  playback: "play",
  sound: "volume",
  equalizer: "sliders",
  lyrics: "lyrics",
  musicVideos: "video",
  localFolders: "library",
} as const satisfies Record<string, PreetIconName>;

export const sectionDiffersFromDefaults = <T extends object>(value: T, defaults: T): boolean => {
  for (const key of Object.keys(defaults) as Array<keyof T>) {
    const a = value[key];
    const b = defaults[key];
    if (Array.isArray(a) && Array.isArray(b)) {
      if (a.length !== b.length || a.some((item, index) => item !== b[index])) return true;
    } else if (a !== b) {
      return true;
    }
  }
  return false;
};

export const aeriRowFrame = (
  t: ResolvedTheme,
  options: { readonly last?: boolean; readonly disabled?: boolean; readonly paddingY?: number } = {},
) => {
  const isDark = t.polarity === "dark";
  return {
    marginLeft: 20,
    marginRight: 20,
    paddingTop: options.paddingY ?? 15,
    paddingBottom: options.paddingY ?? 15,
    borderBottomWidth: options.last ? 0 : 1,
    borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.07),
    opacity: options.disabled ? 0.55 : 1,
  };
};

export interface SettingToggleFeedbackRowProps {
  readonly theme: ResolvedTheme;
  readonly title: string;
  readonly description?: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly disabled?: boolean;
  readonly last?: boolean;
  readonly testID?: string;
}

// Toggle row matching Aeri 19_settings_appearance.png: soft hairline separator,
// crisp pill track/thumb, and subtle On/Off feedback label next to the switch.
export function SettingToggleFeedbackRow(props: SettingToggleFeedbackRowProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const stateLabel = () => (props.checked ? "On" : "Off");
  return (
    <View
      testID={props.testID}
      disabled={props.disabled}
      style={aeriRowFrame(t, { last: props.last, disabled: props.disabled })}
    >
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 16 }}>
        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
          <Text
            style={{
              fontSize: 14,
              lineHeight: 20,
              fontWeight: "600",
              color: t.tokens.ink_active,
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            {props.title}
          </Text>
          {props.description ? (
            <Text style={{ fontSize: 12, lineHeight: 17, color: t.tokens.ink_distant }}>
              {props.description}
            </Text>
          ) : null}
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flexShrink: 0 }}>
          <Text
            testID={props.testID ? `${props.testID}-state` : undefined}
            accessibilityLabel={`${props.title}: ${stateLabel()}`}
            style={{
              fontSize: 11,
              lineHeight: 14,
              fontWeight: "600",
              minWidth: 22,
              textAlign: "right",
              color: props.disabled
                ? t.tokens.ink_distant
                : props.checked
                  ? t.tokens.accent_vivid
                  : t.tokens.ink_distant,
              numberOfLines: 1,
            }}
          >
            {stateLabel()}
          </Text>
          <Switch
            testID={props.testID ? `${props.testID}-switch` : undefined}
            checked={props.checked}
            disabled={props.disabled}
            accessibilityLabel={`${props.title} (${stateLabel()})`}
            onChange={(event) => {
              if (props.disabled) return;
              props.onChange(event.checked);
            }}
            hitSlop={9}
            style={{ width: 46, height: 26, alignItems: "center", justifyContent: "center" }}
            trackStyle={{
              width: 46,
              height: 26,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: props.checked
                ? t.tokens.accent_vivid
                : parseColorToRgba(t.tokens.ink_active, isDark ? 0.16 : 0.14),
              backgroundColor: props.checked
                ? t.tokens.accent_vivid
                : parseColorToRgba(t.tokens.ink_active, isDark ? 0.14 : 0.1),
              padding: 2,
              justifyContent: "center",
            }}
            thumbStyle={{
              width: 20,
              height: 20,
              borderRadius: 999,
              backgroundColor: props.checked ? t.tokens.on_accent : t.tokens.ink_active,
              transform: props.checked ? "translateX(20px)" : "translateX(0px)",
            }}
            checkedStyle={{ opacity: 1 }}
          />
        </View>
      </View>
    </View>
  );
}

export interface AeriStepperRowProps {
  readonly theme: ResolvedTheme;
  readonly title: string;
  readonly description?: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly format?: (v: number) => string;
  readonly onChange: (v: number) => void;
  readonly disabled?: boolean;
  readonly last?: boolean;
  readonly testID?: string;
}

// Sleek - 100% + stepper matching Aeri 19_settings_appearance.png: compact circular
// translucent buttons with hitSlop widened to >=44pt and tabular percentage readout.
export function AeriStepperRow(props: AeriStepperRowProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const lo = Math.min(props.min, props.max);
  const hi = Math.max(props.min, props.max);
  const stepSize = Number.isFinite(props.step) && props.step > 0 ? props.step : 1;
  const current = Number.isFinite(props.value) ? Math.min(hi, Math.max(lo, props.value)) : lo;
  const atMin = current <= lo || stepSize <= 0;
  const atMax = current >= hi;
  const format = (v: number): string => {
    if (props.format) return props.format(v);
    const rounded = Math.round(v * 100) / 100;
    return `${rounded}%`;
  };
  const commit = (delta: number) => {
    if (props.disabled) return;
    const raw = current + delta * stepSize;
    const snapped = Math.round(raw / stepSize) * stepSize;
    const safe = Number.isFinite(snapped) ? Number(snapped.toFixed(6)) : raw;
    const next = Math.min(hi, Math.max(lo, safe));
    if (next !== props.value) props.onChange(next);
  };
  const stepBtn = (inactive: boolean) => ({
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.08),
    backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.06),
    alignItems: "center" as const,
    justifyContent: "center" as const,
    opacity: inactive ? 0.38 : 1,
  });
  const stepStates = {
    hoverStyle: {
      backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.14 : 0.1),
      borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.18 : 0.14),
    },
    activeStyle: { opacity: 0.78 },
    focusVisibleStyle: { borderWidth: 1, borderColor: t.tokens.focus },
  };
  return (
    <View
      testID={props.testID}
      disabled={props.disabled}
      style={aeriRowFrame(t, { last: props.last, disabled: props.disabled })}
    >
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 16 }}>
        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
          <Text
            style={{
              fontSize: 14,
              lineHeight: 20,
              fontWeight: "600",
              color: t.tokens.ink_active,
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            {props.title}
          </Text>
          {props.description ? (
            <Text style={{ fontSize: 12, lineHeight: 17, color: t.tokens.ink_distant }}>
              {props.description}
            </Text>
          ) : null}
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 0 }}>
          <View
            role="button"
            testID={props.testID ? `${props.testID}-decrease` : undefined}
            accessibilityLabel={`Decrease ${props.title}`}
            accessibilityState={{ disabled: !!props.disabled || atMin }}
            disabled={!!props.disabled || atMin}
            onPress={() => commit(-1)}
            hitSlop={5}
            {...stepStates}
            style={stepBtn(!!props.disabled || atMin)}
          >
            <PreetIcon
              name="minus"
              size={14}
              strokeWidth={2.2}
              color={!!props.disabled || atMin ? t.tokens.ink_distant : t.tokens.ink_active}
            />
          </View>
          <Text
            testID={props.testID ? `${props.testID}-value` : undefined}
            style={{
              minWidth: 50,
              textAlign: "center",
              fontSize: 13,
              lineHeight: 18,
              fontWeight: "700",
              fontVariant: ["tabular-nums"],
              color: props.disabled ? t.tokens.ink_distant : t.tokens.ink_active,
              numberOfLines: 1,
            }}
          >
            {format(current)}
          </Text>
          <View
            role="button"
            testID={props.testID ? `${props.testID}-increase` : undefined}
            accessibilityLabel={`Increase ${props.title}`}
            accessibilityState={{ disabled: !!props.disabled || atMax }}
            disabled={!!props.disabled || atMax}
            onPress={() => commit(1)}
            hitSlop={5}
            {...stepStates}
            style={stepBtn(!!props.disabled || atMax)}
          >
            <PreetIcon
              name="plus"
              size={14}
              strokeWidth={2.2}
              color={!!props.disabled || atMax ? t.tokens.ink_distant : t.tokens.ink_active}
            />
          </View>
        </View>
      </View>
    </View>
  );
}

interface ResetActionProps {
  readonly theme: ResolvedTheme;
  readonly testID: string;
  readonly onPress: () => void;
}

// Ghost pill reset shown only when a section differs from its defaults.
// First press asks for an explicit confirmation before defaults are applied.
export function ResetAction(props: ResetActionProps) {
  const t = props.theme;
  const confirming = signal(false);
  const hoverBg = parseColorToRgba(t.tokens.accent_vivid, t.polarity === "dark" ? 0.14 : 0.1);
  const pillStyle = (emphasis: boolean) => ({
    flexDirection: "row" as const,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    height: 28,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: emphasis ? t.tokens.accent_vivid : t.tokens.border,
    backgroundColor: emphasis
      ? parseColorToRgba(t.tokens.accent_vivid, t.polarity === "dark" ? 0.18 : 0.12)
      : t.tokens.popover,
    paddingLeft: 10,
    paddingRight: 10,
    flexShrink: 0,
  });
  const triggerStates = {
    hoverStyle: { backgroundColor: hoverBg, borderColor: t.tokens.accent_vivid },
    activeStyle: { opacity: 0.86 },
    focusVisibleStyle: { borderWidth: 1, borderColor: t.tokens.focus },
  };
  return (
    <If
      when={confirming()}
      else={
        <View
          role="button"
          testID={props.testID}
          accessibilityLabel="Reset section to defaults"
          onPress={() => confirming.set(true)}
          hitSlop={8}
          {...triggerStates}
          style={pillStyle(false)}
        >
          <PreetIcon name="refresh" size={12} strokeWidth={2} color={t.tokens.ink_middle} />
          <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: "600", color: t.tokens.ink_near, marginLeft: 5 }}>
            Reset
          </Text>
        </View>
      }
    >
      <View
        testID={`${props.testID}-confirm-row`}
        style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 0 }}
      >
        <Text style={{ fontSize: 11, lineHeight: 14, fontWeight: "600", color: t.tokens.ink_middle }}>
          Reset to defaults?
        </Text>
        <View
          role="button"
          testID={`${props.testID}-cancel`}
          accessibilityLabel="Cancel reset"
          onPress={() => confirming.set(false)}
          hitSlop={8}
          hoverStyle={{ backgroundColor: hoverBg }}
          activeStyle={{ opacity: 0.86 }}
          focusVisibleStyle={{ borderWidth: 1, borderColor: t.tokens.focus }}
          style={pillStyle(false)}
        >
          <Text style={{ fontSize: 11, lineHeight: 14, fontWeight: "600", color: t.tokens.ink_near }}>
            Cancel
          </Text>
        </View>
        <View
          role="button"
          testID={`${props.testID}-confirm`}
          accessibilityLabel="Confirm reset to defaults"
          onPress={() => {
            confirming.set(false);
            props.onPress();
          }}
          hitSlop={8}
          hoverStyle={{
            backgroundColor: parseColorToRgba(t.tokens.accent_vivid, t.polarity === "dark" ? 0.26 : 0.16),
          }}
          activeStyle={{ opacity: 0.86 }}
          focusVisibleStyle={{ borderWidth: 1, borderColor: t.tokens.focus }}
          style={pillStyle(true)}
        >
          <Text style={{ fontSize: 11, lineHeight: 14, fontWeight: "700", color: t.tokens.accent_vivid }}>
            Confirm
          </Text>
        </View>
      </View>
    </If>
  );
}

export interface PlaybackSectionProps {
  readonly theme: ResolvedTheme;
  readonly value: PlaybackPreferences;
  readonly onChange: (patch: Partial<PlaybackPreferences>) => void;
  readonly sleepTimer?: SleepTimerOption;
  readonly sleepTimerRemainingMs?: number | null;
  readonly onSleepTimerChange?: (option: SleepTimerOption) => void;
}

interface SleepTimerRowProps {
  readonly theme: ResolvedTheme;
  readonly activeOption: SleepTimerOption;
  readonly remainingMs?: number | null;
  readonly onSelect: (option: SleepTimerOption) => void;
}

// Sleep timer pills inside Playback settings. Keeps a local selection so the
// control stays interactive even when no playback host wires the callback.
function SleepTimerRow(props: SleepTimerRowProps) {
  const t = props.theme;
  const chipStates = {
    hoverStyle: { opacity: 0.9 },
    activeStyle: { opacity: 0.84 },
    focusVisibleStyle: { borderWidth: 1, borderColor: t.tokens.focus },
  };
  const countdownLabel = () => {
    const option = props.activeOption;
    if (option === "off") return "";
    const formatted = formatSleepTimerRemaining(
      props.remainingMs ?? null,
      option === "end_of_track",
    );
    if (formatted.length > 0) return formatted;
    const choice = SLEEP_TIMER_OPTIONS.find((candidate) => candidate.id === option);
    return choice ? choice.label : "";
  };
  return (
    <View
      testID="sleep-timer-row"
      style={{ ...settingRowFrame(t, { last: true }), gap: 10 }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
        }}
      >
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text
            style={{
              fontSize: 14,
              lineHeight: 20,
              fontWeight: "600",
              color: t.tokens.ink_active,
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            Sleep Timer
          </Text>
          <Text style={{ fontSize: 12, lineHeight: 17, color: t.tokens.ink_distant }}>
            Stop playback automatically after a set time.
          </Text>
        </View>
        <If when={countdownLabel().length > 0}>
          <View
            testID="sleep-timer-countdown"
            accessibilityLabel="Sleep timer remaining"
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 5,
              height: 28,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: parseColorToRgba(t.tokens.accent_vivid, 0.46),
              backgroundColor: parseColorToRgba(
                t.tokens.accent_vivid,
                t.polarity === "dark" ? 0.18 : 0.1,
              ),
              paddingLeft: 10,
              paddingRight: 12,
              flexShrink: 0,
            }}
          >
            <PreetIcon name="clock" size={12} color={t.tokens.accent_vivid} />
            <Text
              style={{
                fontSize: 12,
                lineHeight: 16,
                fontWeight: "700",
                color: t.tokens.accent_vivid,
                fontVariant: ["tabular-nums"],
              }}
            >
              {countdownLabel()}
            </Text>
          </View>
        </If>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <Each of={SLEEP_TIMER_OPTIONS} key={(option) => option.id}>
          {(option) => {
            const selected = () => props.activeOption === option().id;
            return (
              <View
                role="button"
                testID={`sleep-timer-${option().id}`}
                accessibilityLabel={`Sleep timer ${option().label}`}
                accessibilityState={{ selected: selected() }}
                onPress={() => props.onSelect(option().id)}
                {...chipStates}
                style={{
                  minHeight: 44,
                  minWidth: 44,
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: selected() ? t.tokens.accent_vivid : t.tokens.border,
                  backgroundColor: selected() ? t.tokens.accent_vivid : t.tokens.elevated,
                  paddingLeft: 14,
                  paddingRight: 14,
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
    </View>
  );
}

interface CrossfadeCurveSelectorProps {
  readonly theme: ResolvedTheme;
  readonly value: CrossfadeCurveOption;
  readonly disabled?: boolean;
  readonly onChange: (curve: CrossfadeCurveOption) => void;
}

// Equal-power / S-curve / linear crossfade curve selector. Every option is a
// 44pt+ touch target with semantic tokens only.
function CrossfadeCurveSelector(props: CrossfadeCurveSelectorProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  return (
    <SettingRow
      theme={t}
      title="Crossfade curve"
      description="How outgoing and incoming songs overlap."
      disabled={props.disabled}
      testID="pref-crossfade-curve"
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "flex-end",
          flexWrap: "wrap",
          gap: 6,
        }}
      >
        <Each of={CROSSFADE_CURVE_OPTIONS} key={(option) => option.value}>
          {(option) => {
            const selected = () => props.value === option().value;
            return (
              <View
                role="button"
                testID={`pref-crossfade-curve-${option().value}`}
                accessibilityLabel={`Crossfade curve ${option().label}`}
                accessibilityState={{ selected: selected(), disabled: !!props.disabled }}
                disabled={!!props.disabled}
                onPress={() => {
                  if (props.disabled || selected()) return;
                  props.onChange(option().value);
                }}
                hoverStyle={
                  props.disabled
                    ? undefined
                    : selected()
                      ? { opacity: 0.94 }
                      : {
                          backgroundColor: parseColorToRgba(
                            t.tokens.accent_vivid,
                            isDark ? 0.14 : 0.1,
                          ),
                        }
                }
                activeStyle={{ opacity: 0.86 }}
                focusVisibleStyle={{ borderWidth: 1, borderColor: t.tokens.focus }}
                style={{
                  minHeight: 44,
                  minWidth: 44,
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: selected() ? t.tokens.accent_vivid : t.tokens.border,
                  backgroundColor: selected() ? t.tokens.accent_vivid : t.tokens.elevated,
                  paddingLeft: 14,
                  paddingRight: 14,
                  opacity: props.disabled ? 0.5 : 1,
                }}
              >
                <Text
                  style={{
                    fontSize: 12,
                    lineHeight: 16,
                    fontWeight: "600",
                    color: selected() ? t.tokens.on_accent : t.tokens.ink_near,
                    numberOfLines: 1,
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
  );
}

export function PlaybackSection(props: PlaybackSectionProps) {
  const v = () => props.value;
  const gaplessActive = () => isGaplessEffective(v());
  const localSleepTimer = signal<SleepTimerOption>("off");
  const activeSleepTimer = () => props.sleepTimer ?? localSleepTimer();
  const selectSleepTimer = (option: SleepTimerOption) => {
    if (props.onSleepTimerChange) {
      props.onSleepTimerChange(option);
    } else {
      localSleepTimer.set(option);
    }
  };
  return (
    <SettingCard
      theme={props.theme}
      testID="settings-section-playback"
      icon={SECTION_ICONS.playback}
      title="Playback"
      subtitle="Queue flow, gapless transitions, and crossfade."
      headerRight={
        sectionDiffersFromDefaults(v(), DEFAULT_EXTENDED_PREFERENCES.playback) ? (
          <ResetAction
            theme={props.theme}
            testID="settings-reset-playback"
            onPress={() => props.onChange({ ...DEFAULT_EXTENDED_PREFERENCES.playback })}
          />
        ) : null
      }
    >
      <SettingToggleFeedbackRow
        theme={props.theme}
        testID="pref-autoplay"
        title="Autoplay"
        description="Keep playing similar songs when the queue ends."
        checked={v().autoplay}
        onChange={(autoplay) => props.onChange({ autoplay })}
      />
      <SettingToggleFeedbackRow
        theme={props.theme}
        testID="pref-pickup-queue"
        title="Pick up the queue from other devices"
        description="When nothing is playing here, bring in the queue you last played elsewhere."
        checked={v().pickUpQueueFromOtherDevices}
        onChange={(pickUpQueueFromOtherDevices) =>
          props.onChange({ pickUpQueueFromOtherDevices })
        }
      />
      <SettingToggleFeedbackRow
        theme={props.theme}
        testID="pref-resume-on-open"
        title="Resume playback when the app opens"
        description="Play the last song from where you left it when Preet starts."
        checked={v().resumeOnOpen}
        onChange={(resumeOnOpen) => props.onChange({ resumeOnOpen })}
      />
      <SettingToggleFeedbackRow
        theme={props.theme}
        testID="pref-shuffle-unplayed"
        title="Shuffle only unplayed album tracks"
        description="When shuffling an album, queue only tracks that haven't started playing."
        checked={v().shuffleOnlyUnplayedAlbumTracks}
        onChange={(shuffleOnlyUnplayedAlbumTracks) =>
          props.onChange({ shuffleOnlyUnplayedAlbumTracks })
        }
      />
      <SettingToggleFeedbackRow
        theme={props.theme}
        testID="pref-smart-shuffle"
        title="Smart shuffle"
        description="Mix in similar songs after every third track while shuffling."
        checked={v().smartShuffle}
        onChange={(smartShuffle) => props.onChange({ smartShuffle })}
      />
      <SettingToggleFeedbackRow
        theme={props.theme}
        testID="pref-gapless"
        title="Gapless playback"
        description={
          v().crossfadeEnabled
            ? "Paused while Crossfade songs is enabled."
            : "Play consecutive songs without a pause between them."
        }
        checked={gaplessActive()}
        disabled={v().crossfadeEnabled}
        onChange={(gaplessPlayback) => props.onChange({ gaplessPlayback })}
      />
      <SettingToggleFeedbackRow
        theme={props.theme}
        testID="pref-crossfade-enabled"
        title="Crossfade songs"
        description="Blend the end of each song into the start of the next."
        checked={v().crossfadeEnabled}
        onChange={(crossfadeEnabled) => props.onChange({ crossfadeEnabled })}
      />
      <SettingSliderRow
        theme={props.theme}
        testID="pref-crossfade-length"
        title="Crossfade length"
        value={v().crossfadeLengthSec}
        min={SETTINGS_BOUNDS.crossfadeLengthSec.min}
        max={SETTINGS_BOUNDS.crossfadeLengthSec.max}
        step={SETTINGS_BOUNDS.crossfadeLengthSec.step}
        minLabel="1 s"
        maxLabel="12 s"
        valueLabel={`${Math.round(v().crossfadeLengthSec)} s`}
        disabled={!v().crossfadeEnabled}
        onReset={
          v().crossfadeEnabled &&
          v().crossfadeLengthSec !== DEFAULT_EXTENDED_PREFERENCES.playback.crossfadeLengthSec
            ? () =>
                props.onChange({
                  crossfadeLengthSec: DEFAULT_EXTENDED_PREFERENCES.playback.crossfadeLengthSec,
                })
            : undefined
        }
        onChange={(crossfadeLengthSec) => props.onChange({ crossfadeLengthSec })}
      />
      <CrossfadeCurveSelector
        theme={props.theme}
        value={v().crossfadeCurve}
        disabled={!v().crossfadeEnabled}
        onChange={(crossfadeCurve) => props.onChange({ crossfadeCurve })}
      />
      <SleepTimerRow
        theme={props.theme}
        activeOption={activeSleepTimer()}
        remainingMs={props.sleepTimerRemainingMs}
        onSelect={selectSleepTimer}
      />
    </SettingCard>
  );
}

export interface SoundSectionProps {
  readonly theme: ResolvedTheme;
  readonly value: SoundPreferences;
  readonly onChange: (patch: Partial<SoundPreferences>) => void;
  /** Optional host hint: true on PCM limiter-backed paths, false on capped non-PCM paths. */
  readonly limiterAvailable?: boolean;
  /** Optional live positive attenuation in dB reported by the true-peak limiter. */
  readonly limiterGainReductionDb?: number;
}

type AudioQualityTierId = "data_saver" | "balanced" | "high" | "best";

interface AudioQualityTier {
  readonly id: AudioQualityTierId;
  readonly label: string;
  readonly spec: string;
  readonly detail: string;
}

const AUDIO_QUALITY_TIERS: readonly AudioQualityTier[] = [
  {
    id: "data_saver",
    label: "Data Saver",
    spec: "48–64 kbps Opus",
    detail: "Lowest data use for metered networks",
  },
  {
    id: "balanced",
    label: "Balanced",
    spec: "128 kbps AAC / Opus",
    detail: "Clear everyday streaming with quick start",
  },
  {
    id: "high",
    label: "High",
    spec: "160–256 kbps Opus / AAC",
    detail: "Fuller stereo detail and dynamics",
  },
  {
    id: "best",
    label: "Best",
    spec: "Peak stream / lossless local",
    detail: "Highest available source with zero re-encode",
  },
];

const NORMALIZATION_DESCRIPTIONS: Record<SoundPreferences["normalization"], string> = {
  off: "ReplayGain / LUFS off — play every track at its original mastered loudness.",
  quiet: "Target -18 LUFS — preserves wider dynamics for quiet listening.",
  normal: "Target -14 LUFS — consistent ReplayGain level across albums and singles.",
  loud: "Target -11 LUFS — fuller perceived loudness for noisy environments.",
};

function AudioQualityTiersRow(props: {
  readonly theme: ResolvedTheme;
  readonly highQualityAudio: boolean;
}) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const activeTierId = (): AudioQualityTierId => (props.highQualityAudio ? "high" : "balanced");
  return (
    <View
      testID="pref-audio-quality-tiers"
      style={{ ...settingRowFrame(t, { paddingY: 12 }), gap: 8 }}
    >
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <Each of={AUDIO_QUALITY_TIERS} key={(tier) => tier.id}>
          {(tier) => {
            const isPreferred = () => tier().id === activeTierId();
            return (
              <View
                testID={`pref-audio-quality-tier-${tier().id}`}
                accessibilityLabel={`${tier().label}: ${tier().spec}. ${tier().detail}`}
                style={{
                  flex: 1,
                  minWidth: 168,
                  minHeight: 44,
                  gap: 2,
                  borderRadius: 12,
                  borderWidth: 1,
                  borderColor: isPreferred()
                    ? parseColorToRgba(t.tokens.accent_vivid, 0.48)
                    : t.tokens.border,
                  backgroundColor: isPreferred()
                    ? parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.14 : 0.08)
                    : t.tokens.popover,
                  paddingLeft: 12,
                  paddingRight: 12,
                  paddingTop: 8,
                  paddingBottom: 8,
                }}
              >
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 6,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 12,
                      lineHeight: 16,
                      fontWeight: "700",
                      color: isPreferred() ? t.tokens.accent_vivid : t.tokens.ink_active,
                      numberOfLines: 1,
                    }}
                  >
                    {tier().label}
                  </Text>
                  <Text
                    style={{
                      fontSize: 11,
                      lineHeight: 14,
                      fontWeight: "600",
                      color: isPreferred() ? t.tokens.ink_near : t.tokens.ink_middle,
                      fontVariant: ["tabular-nums"],
                      numberOfLines: 1,
                    }}
                  >
                    {isPreferred() ? "Preferred" : tier().spec}
                  </Text>
                </View>
                <Text
                  style={{
                    fontSize: 11,
                    lineHeight: 15,
                    color: isPreferred() ? t.tokens.ink_near : t.tokens.ink_distant,
                  }}
                >
                  {isPreferred() ? `${tier().spec} · ${tier().detail}` : tier().detail}
                </Text>
              </View>
            );
          }}
        </Each>
      </View>
    </View>
  );
}

function HeadroomLimiterStatusRow(props: {
  readonly theme: ResolvedTheme;
  readonly limiterAvailable: boolean;
  readonly limiterGainReductionDb?: number;
}) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const grDb = () => {
    const raw = props.limiterGainReductionDb;
    return typeof raw === "number" && Number.isFinite(raw) && raw > 0.05 ? raw : 0;
  };
  const statusLabel = () => {
    if (!props.limiterAvailable) return "Capped · 100%";
    return grDb() > 0 ? `Active · -${grDb().toFixed(1)} dB GR` : "Active · -1.0 dBTP";
  };
  return (
    <SettingRow
      theme={t}
      testID="pref-headroom-limiter-status"
      title="-1.0 dBTP headroom limiter"
      description={
        props.limiterAvailable
          ? "4× oversampled true-peak ceiling with 5 ms lookahead protects normalization, EQ boost, and >100% volume from clipping."
          : "Limiter unavailable on this output path. Volume is capped at 100% to prevent digital clipping."
      }
    >
      <View
        testID="pref-headroom-limiter-pill"
        accessibilityLabel={`Headroom limiter status: ${statusLabel()}`}
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          minHeight: 28,
          borderRadius: 999,
          borderWidth: 1,
          borderColor: props.limiterAvailable
            ? parseColorToRgba(t.tokens.accent_vivid, 0.48)
            : t.tokens.border,
          backgroundColor: props.limiterAvailable
            ? parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.16 : 0.1)
            : t.tokens.popover,
          paddingLeft: 10,
          paddingRight: 12,
          flexShrink: 0,
        }}
      >
        <View
          style={{
            width: 6,
            height: 6,
            borderRadius: 999,
            backgroundColor: props.limiterAvailable
              ? t.tokens.accent_vivid
              : t.tokens.ink_middle,
          }}
        />
        <Text
          style={{
            fontSize: 11,
            lineHeight: 14,
            fontWeight: "700",
            color: props.limiterAvailable ? t.tokens.accent_vivid : t.tokens.ink_middle,
            fontVariant: ["tabular-nums"],
            numberOfLines: 1,
          }}
        >
          {statusLabel()}
        </Text>
      </View>
    </SettingRow>
  );
}

export function SoundSection(props: SoundSectionProps) {
  const v = () => props.value;
  const limiterAvailable = () => props.limiterAvailable ?? true;
  return (
    <SettingCard
      theme={props.theme}
      testID="settings-section-sound"
      icon={SECTION_ICONS.sound}
      title="Sound"
      subtitle="ReplayGain / LUFS loudness, stream quality, -1.0 dBTP limiter, and balance."
      headerRight={
        sectionDiffersFromDefaults(v(), DEFAULT_EXTENDED_PREFERENCES.sound) ? (
          <ResetAction
            theme={props.theme}
            testID="settings-reset-sound"
            onPress={() => props.onChange({ ...DEFAULT_EXTENDED_PREFERENCES.sound })}
          />
        ) : null
      }
    >
      <SettingSelectRow
        theme={props.theme}
        testID="pref-normalization"
        title="Volume normalization"
        description={NORMALIZATION_DESCRIPTIONS[v().normalization]}
        value={v().normalization}
        options={NORMALIZATION_OPTIONS}
        onChange={(normalization) => props.onChange({ normalization })}
      />
      <HeadroomLimiterStatusRow
        theme={props.theme}
        limiterAvailable={limiterAvailable()}
        limiterGainReductionDb={props.limiterGainReductionDb}
      />
      <SettingToggleFeedbackRow
        theme={props.theme}
        testID="pref-log-volume"
        title="Logarithmic volume"
        description="Space the volume slider the way ears hear loudness."
        checked={v().logarithmicVolume}
        onChange={(logarithmicVolume) => props.onChange({ logarithmicVolume })}
      />
      <SettingSelectRow
        theme={props.theme}
        testID="pref-volume-step"
        title="Volume step"
        description="How far each scroll notch or volume key moves the level."
        value={v().volumeStepPct}
        options={VOLUME_STEP_OPTIONS}
        onChange={(volumeStepPct) => props.onChange({ volumeStepPct })}
      />
      <SettingToggleFeedbackRow
        theme={props.theme}
        testID="pref-fade-pause"
        title="Fade when pausing"
        description="Gently ramp volume down on pause and back up on resume."
        checked={v().fadeWhenPausing}
        onChange={(fadeWhenPausing) => props.onChange({ fadeWhenPausing })}
      />
      <SettingToggleFeedbackRow
        theme={props.theme}
        testID="pref-high-quality-audio"
        title="High quality audio"
        description="Prefer High (160–256 kbps Opus/AAC) over Balanced (128 kbps) streams when available."
        checked={v().highQualityAudio}
        onChange={(highQualityAudio) => props.onChange({ highQualityAudio })}
      />
      <AudioQualityTiersRow
        theme={props.theme}
        highQualityAudio={v().highQualityAudio}
      />
      <SettingSelectRow
        theme={props.theme}
        testID="pref-crossfeed"
        title="Headphone crossfeed"
        description="Blend a touch of each channel into the opposite ear."
        value={v().headphoneCrossfeed}
        options={CROSSFEED_OPTIONS}
        onChange={(headphoneCrossfeed) => props.onChange({ headphoneCrossfeed })}
      />
      <SettingToggleFeedbackRow
        theme={props.theme}
        testID="pref-mono-audio"
        title="Mono audio"
        description="Play both channels in each ear."
        checked={v().monoAudio}
        onChange={(monoAudio) => props.onChange({ monoAudio })}
      />
      <SettingSliderRow
        theme={props.theme}
        testID="pref-balance"
        title="Balance"
        description="Shift sound toward the left or right ear."
        value={v().balance}
        min={SETTINGS_BOUNDS.balance.min}
        max={SETTINGS_BOUNDS.balance.max}
        step={SETTINGS_BOUNDS.balance.step}
        minLabel="L 100"
        maxLabel="R 100"
        valueLabel={formatBalanceLabel(v().balance)}
        last={true}
        onReset={v().balance !== 0 ? () => props.onChange({ balance: 0 }) : undefined}
        onChange={(balance) => props.onChange({ balance })}
      />
    </SettingCard>
  );
}

export interface EqualizerSectionProps {
  readonly theme: ResolvedTheme;
  readonly value: EqualizerPreferences;
  readonly onChange: (next: EqualizerPreferences) => void;
}

export function EqualizerSection(props: EqualizerSectionProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const eq = () => props.value;
  const preampDb = () => computeEqPreampDb(eq());
  const bandIndexes = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

  return (
    <SettingCard
      theme={t}
      testID="settings-section-equalizer"
      icon={SECTION_ICONS.equalizer}
      title="Equalizer"
      subtitle="10-band local curve with auto preamp and -1.0 dBTP clipping protection."
      headerRight={
        sectionDiffersFromDefaults(eq(), DEFAULT_EXTENDED_PREFERENCES.equalizer) ? (
          <ResetAction
            theme={t}
            testID="eq-reset-button"
            onPress={() => props.onChange(resetEqualizer(eq()))}
          />
        ) : null
      }
    >
      <SettingToggleFeedbackRow
        theme={t}
        testID="eq-enabled-switch"
        title="Equalizer"
        description="Shape the sound from deep bass to treble. Only affects local playback."
        checked={eq().enabled}
        onChange={(enabled) => props.onChange({ ...eq(), enabled })}
      />

      <SettingRow
        theme={t}
        testID="eq-preset-row"
        title="Preset"
        description={
          eq().enabled && preampDb() < 0
            ? `Auto preamp ${formatDbLabel(preampDb())} active`
            : eq().preset === "custom"
              ? "Custom curve — pick a preset or drag any band below."
              : "Pick a curve or drag any band below."
        }
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <View
            testID="eq-preset-chip"
            style={{
              height: 28,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: eq().preset === "custom" ? t.tokens.accent_vivid : t.tokens.border,
              backgroundColor:
                eq().preset === "custom"
                  ? parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.18 : 0.12)
                  : t.tokens.popover,
              paddingLeft: 12,
              paddingRight: 12,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text
              style={{
                fontSize: 12,
                fontWeight: "600",
                color: eq().preset === "custom" ? t.tokens.accent_vivid : t.tokens.ink_middle,
              }}
            >
              {EQ_PRESET_OPTIONS.find((option) => option.value === eq().preset)?.label ?? "Custom"}
            </Text>
          </View>
        </View>
      </SettingRow>

      <SettingSelectRow
        theme={t}
        testID="eq-preset-select"
        title="Curve"
        value={eq().preset}
        options={EQ_PRESET_OPTIONS}
        disabled={!eq().enabled}
        onChange={(preset) => props.onChange(applyEqPreset(eq(), preset))}
      />

      <View
        testID="eq-bands-grid"
        style={{
          ...settingRowFrame(t, { paddingY: 14 }),
          gap: 10,
          opacity: eq().enabled ? 1 : 0.45,
        }}
      >
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <Text style={{ fontSize: 11, lineHeight: 14, fontWeight: "600", color: t.tokens.ink_distant, fontVariant: ["tabular-nums"] }}>+12 dB</Text>
          <Text style={{ fontSize: 11, lineHeight: 14, fontWeight: "600", color: t.tokens.ink_middle }}>10-band gain</Text>
          <Text style={{ fontSize: 11, lineHeight: 14, fontWeight: "600", color: t.tokens.ink_distant, fontVariant: ["tabular-nums"] }}>-12 dB</Text>
        </View>
        <View style={{ gap: 8 }}>
          <Each of={bandIndexes} key={(idx) => `${idx}`}>
            {(idx) => {
              const label = EQ_BAND_LABELS[idx()] ?? "";
              const val = () => eq().bandsDb[idx()] ?? 0;
              const tweaked = () => Math.abs(val()) > 0.001;
              return (
                <View
                  testID={`eq-band-${label}`}
                  style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44 }}
                >
                  <View style={{ width: 38, flexDirection: "row", alignItems: "center", gap: 4 }}>
                    <View
                      testID={`eq-band-${label}-modified`}
                      style={{
                        width: 4,
                        height: 4,
                        borderRadius: 999,
                        backgroundColor: tweaked() ? t.tokens.accent_vivid : "transparent",
                      }}
                    />
                    <Text
                      style={{
                        fontSize: 11,
                        fontWeight: "600",
                        color: tweaked() ? t.tokens.accent_vivid : t.tokens.ink_middle,
                        fontVariant: ["tabular-nums"],
                      }}
                    >
                      {label}
                    </Text>
                  </View>
                  <Slider
                    testID={`eq-slider-${label}`}
                    value={val()}
                    min={SETTINGS_BOUNDS.eqDb.min}
                    max={SETTINGS_BOUNDS.eqDb.max}
                    step={SETTINGS_BOUNDS.eqDb.step}
                    disabled={!eq().enabled}
                    accessibilityLabel={`${label} Hz band`}
                    onChange={(e) => {
                      if (!eq().enabled) return;
                      const raw = typeof e.value === "number" ? e.value : e.value[0];
                      if (typeof raw === "number") {
                        props.onChange(setEqBandDb(eq(), idx(), raw));
                      }
                    }}
                    style={{ flex: 1, minWidth: 72, height: 44, justifyContent: "center" }}
                    focusVisibleStyle={{ borderWidth: 1, borderColor: t.tokens.focus }}
                    trackStyle={{ height: 20, justifyContent: "center" }}
                    indicatorStyle={{
                      height: 4,
                      borderRadius: 999,
                      backgroundColor: parseColorToRgba(t.tokens.ink_distant, 0.24),
                    }}
                    rangeStyle={{
                      height: 4,
                      borderRadius: 999,
                      backgroundColor: t.tokens.accent_vivid,
                    }}
                    thumbStyle={{
                      width: 16,
                      height: 16,
                      borderRadius: 999,
                      backgroundColor: t.tokens.accent_vivid,
                      borderWidth: 2,
                      borderColor: t.tokens.foundation,
                    }}
                  />
                  <Text
                    style={{
                      width: 48,
                      fontSize: 11,
                      fontWeight: "600",
                      color: tweaked() ? t.tokens.ink_active : t.tokens.ink_distant,
                      textAlign: "right",
                      fontVariant: ["tabular-nums"],
                    }}
                  >
                    {formatDbLabel(val())}
                  </Text>
                </View>
              );
            }}
          </Each>
        </View>
      </View>

      <SettingToggleFeedbackRow
        theme={t}
        testID="eq-prevent-clipping"
        title="Prevent clipping"
        description="Apply negative preamp matching your highest band boost before the -1.0 dBTP headroom limiter."
        checked={eq().preventClipping}
        disabled={!eq().enabled}
        last={true}
        onChange={(preventClipping) => props.onChange({ ...eq(), preventClipping })}
      />
    </SettingCard>
  );
}

export interface LyricsSectionProps {
  readonly theme: ResolvedTheme;
  readonly value: LyricsPreferences;
  readonly onChange: (patch: Partial<LyricsPreferences>) => void;
}

export function LyricsSection(props: LyricsSectionProps) {
  const v = () => props.value;
  const skippedPrimary = () => v().dontTranslateLanguages[0] ?? "None";
  return (
    <SettingCard
      theme={props.theme}
      testID="settings-section-lyrics"
      icon={SECTION_ICONS.lyrics}
      title="Lyrics"
      subtitle="Translation, romanization, typography, and reading style."
      headerRight={
        sectionDiffersFromDefaults(v(), DEFAULT_EXTENDED_PREFERENCES.lyrics) ? (
          <ResetAction
            theme={props.theme}
            testID="settings-reset-lyrics"
            onPress={() =>
              props.onChange({
                ...DEFAULT_EXTENDED_PREFERENCES.lyrics,
                dontTranslateLanguages: [...DEFAULT_EXTENDED_PREFERENCES.lyrics.dontTranslateLanguages],
              })
            }
          />
        ) : null
      }
    >
      <SettingToggleFeedbackRow
        theme={props.theme}
        testID="pref-lyrics-romanization"
        title="Romanization"
        description="Show non-Latin scripts in Latin letters when available."
        checked={v().romanization}
        onChange={(romanization) => props.onChange({ romanization })}
      />
      <SettingToggleFeedbackRow
        theme={props.theme}
        testID="pref-lyrics-translation"
        title="Translation"
        description="Show translated lines alongside the original lyrics."
        checked={v().translation}
        onChange={(translation) => props.onChange({ translation })}
      />
      <SettingToggleFeedbackRow
        theme={props.theme}
        testID="pref-lyrics-fallback"
        title="Lyrics fallback"
        description="Try other lyric sources when the first one has no match."
        checked={v().lyricsFallbackEnabled}
        onChange={(lyricsFallbackEnabled) => props.onChange({ lyricsFallbackEnabled })}
      />
      <SettingSelectRow
        theme={props.theme}
        testID="pref-lyrics-translate-into"
        title="Translate into"
        value={v().translateInto}
        options={TRANSLATE_LANGUAGE_OPTIONS}
        onChange={(translateInto) => props.onChange({ translateInto })}
      />
      <SettingSelectRow
        theme={props.theme}
        testID="pref-lyrics-dont-translate"
        title="Don't translate these languages"
        description="Keep the original lyrics when identified as this language."
        value={skippedPrimary()}
        options={DONT_TRANSLATE_OPTIONS}
        onChange={(lang) =>
          props.onChange({ dontTranslateLanguages: lang === "None" ? [] : [lang] })
        }
      />
      <SettingSelectRow
        theme={props.theme}
        testID="pref-lyrics-style"
        title="Lyrics style"
        description="Visual reading style for synchronized lyrics."
        value={v().style}
        options={LYRICS_STYLE_OPTIONS}
        onChange={(style) => props.onChange({ style })}
      />
      <AeriStepperRow
        theme={props.theme}
        testID="pref-lyrics-text-size"
        title="Text size"
        description="Scale lyrics larger or smaller."
        value={v().textSizePct}
        min={SETTINGS_BOUNDS.lyricsTextSizePct.min}
        max={SETTINGS_BOUNDS.lyricsTextSizePct.max}
        step={SETTINGS_BOUNDS.lyricsTextSizePct.step}
        onChange={(textSizePct) => props.onChange({ textSizePct })}
      />
      <SettingSelectRow
        theme={props.theme}
        testID="pref-lyrics-line-weight"
        title="Line weight"
        value={v().lineWeight}
        options={LYRICS_WEIGHT_OPTIONS}
        onChange={(lineWeight) => props.onChange({ lineWeight })}
      />
      <SettingSelectRow
        theme={props.theme}
        testID="pref-lyrics-font"
        title="Lyrics font"
        description="For lyric lines only. Romanization and translation keep the app font."
        value={v().font}
        options={LYRICS_FONT_OPTIONS}
        onChange={(font) => props.onChange({ font })}
      />
      <AeriStepperRow
        theme={props.theme}
        testID="pref-lyrics-translation-size"
        title="Translation size"
        value={v().translationSizePct}
        min={SETTINGS_BOUNDS.translationSizePct.min}
        max={SETTINGS_BOUNDS.translationSizePct.max}
        step={SETTINGS_BOUNDS.translationSizePct.step}
        last={true}
        onChange={(translationSizePct) => props.onChange({ translationSizePct })}
      />
    </SettingCard>
  );
}

export interface MusicVideosSectionProps {
  readonly theme: ResolvedTheme;
  readonly value: MusicVideosPreferences;
  readonly onChange: (patch: Partial<MusicVideosPreferences>) => void;
}

export function MusicVideosSection(props: MusicVideosSectionProps) {
  const v = () => props.value;
  return (
    <SettingCard
      theme={props.theme}
      testID="settings-section-music-videos"
      icon={SECTION_ICONS.musicVideos}
      title="Music videos"
      subtitle="Video playback, ambient glow, and Home shelves."
      headerRight={
        sectionDiffersFromDefaults(v(), DEFAULT_EXTENDED_PREFERENCES.musicVideos) ? (
          <ResetAction
            theme={props.theme}
            testID="settings-reset-music-videos"
            onPress={() => props.onChange({ ...DEFAULT_EXTENDED_PREFERENCES.musicVideos })}
          />
        ) : null
      }
    >
      <SettingToggleFeedbackRow
        theme={props.theme}
        testID="pref-play-songs-not-videos"
        title="Play songs, not music videos"
        description="Play the album recording when YouTube Music has one."
        checked={v().playSongsNotVideos}
        onChange={(playSongsNotVideos) => props.onChange({ playSongsNotVideos })}
      />
      <SettingToggleFeedbackRow
        theme={props.theme}
        testID="pref-show-music-videos"
        title="Show music videos"
        description="Play moving video when available instead of audio-only artwork."
        checked={v().showMusicVideos}
        onChange={(showMusicVideos) => props.onChange({ showMusicVideos })}
      />
      <SettingSelectRow
        theme={props.theme}
        testID="pref-video-quality"
        title="Video quality"
        description="Maximum target resolution when playing music videos."
        value={v().videoQuality}
        options={VIDEO_QUALITY_OPTIONS}
        onChange={(videoQuality) => props.onChange({ videoQuality })}
      />
      <SettingToggleFeedbackRow
        theme={props.theme}
        testID="pref-ambient-light"
        title="Ambient light"
        description="Now playing softly glows with the video colors around it."
        checked={v().ambientLight}
        onChange={(ambientLight) => props.onChange({ ambientLight })}
      />
      <SettingToggleFeedbackRow
        theme={props.theme}
        testID="pref-animated-covers"
        title="Animated covers"
        description="Show moving cover clips in Now playing when available."
        checked={v().animatedCovers}
        onChange={(animatedCovers) => props.onChange({ animatedCovers })}
      />
      <SettingToggleFeedbackRow
        theme={props.theme}
        testID="pref-hide-videos-in-search"
        title="Hide videos in search"
        description="Only show songs, albums, artists, and playlists in search results."
        checked={v().hideVideosInSearch}
        onChange={(hideVideosInSearch) => props.onChange({ hideVideosInSearch })}
      />
      <SettingToggleFeedbackRow
        theme={props.theme}
        testID="pref-show-videos-on-home"
        title="Show music videos on Home"
        description="Include music video shelves in your Home feed."
        checked={v().showVideosOnHome}
        onChange={(showVideosOnHome) => props.onChange({ showVideosOnHome })}
      />
      <SettingToggleFeedbackRow
        theme={props.theme}
        testID="pref-widescreen-thumbnails"
        title="Widescreen thumbnails on Home"
        description="Show music videos on Home in 16:9 widescreen instead of square crops."
        checked={v().widescreenThumbnailsOnHome}
        disabled={!v().showVideosOnHome}
        last={true}
        onChange={(widescreenThumbnailsOnHome) =>
          props.onChange({ widescreenThumbnailsOnHome })
        }
      />
    </SettingCard>
  );
}

export interface LocalMusicFoldersSectionProps {
  readonly theme: ResolvedTheme;
  readonly folders: readonly LocalFolderRecord[];
  readonly scanning?: boolean;
  readonly error?: string | null;
  readonly onAddFolder: (path: string) => void;
  readonly onRescan: () => void;
  readonly onRemoveFolder: (folderId: string) => void;
}

export function LocalMusicFoldersSection(props: LocalMusicFoldersSectionProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const pathInput = signal("");
  const localError = signal<string | null>(null);
  const canSubmit = () => pathInput().trim().length > 0 && !props.scanning;
  const displayError = () => props.error ?? localError();
  const totalTracks = () =>
    props.folders.reduce((sum, folder) => sum + Math.max(0, folder.trackCount), 0);

  const submitFolder = () => {
    const trimmed = pathInput().trim();
    if (!trimmed) {
      localError.set("Enter a folder path to index local audio files.");
      return;
    }
    localError.set(null);
    props.onAddFolder(trimmed);
    pathInput.set("");
  };

  return (
    <SettingCard
      theme={t}
      testID="settings-section-local-folders"
      icon={SECTION_ICONS.localFolders}
      title="Local Music Folders"
      subtitle="Index offline MP3, FLAC, M4A, Ogg, Opus, and WAV files. Removing a folder never deletes files on disk."
      headerRight={
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 0 }}>
          <View
            testID="local-folders-total-badge"
            style={{
              height: 28,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: t.tokens.border,
              backgroundColor: t.tokens.popover,
              paddingLeft: 10,
              paddingRight: 10,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text
              style={{
                fontSize: 11,
                lineHeight: 14,
                fontWeight: "600",
                color: t.tokens.ink_middle,
                fontVariant: ["tabular-nums"],
              }}
            >
              {totalTracks()} {totalTracks() === 1 ? "track" : "tracks"}
            </Text>
          </View>
          <View
            role="button"
            testID="local-folders-rescan-button"
            accessibilityLabel="Rescan local music folders"
            accessibilityState={{ disabled: Boolean(props.scanning) || props.folders.length === 0 }}
            hitSlop={8}
            onPress={() => {
              if (!props.scanning && props.folders.length > 0) props.onRescan();
            }}
            hoverStyle={{
              backgroundColor: parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.14 : 0.1),
              borderColor: t.tokens.accent_vivid,
            }}
            activeStyle={{ opacity: 0.86 }}
            focusVisibleStyle={{ borderWidth: 1, borderColor: t.tokens.focus }}
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 5,
              height: 28,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: t.tokens.border,
              backgroundColor: t.tokens.popover,
              paddingLeft: 10,
              paddingRight: 12,
              opacity: props.scanning || props.folders.length === 0 ? 0.55 : 1,
            }}
          >
            <PreetIcon name="refresh" size={12} strokeWidth={2} color={t.tokens.ink_middle} />
            <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: "600", color: t.tokens.ink_near }}>
              {props.scanning ? "Scanning…" : "Rescan"}
            </Text>
          </View>
        </View>
      }
    >
      <View
        style={{
          ...settingRowFrame(t, { last: props.folders.length === 0 }),
          gap: 10,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Input
            testID="local-folders-path-input"
            value={pathInput()}
            placeholder="/path/to/music"
            accessibilityLabel="Local music folder path"
            autoCapitalize="none"
            autoCorrect={false}
            onChange={(e) => {
              pathInput.set(e.value);
              if (localError()) localError.set(null);
            }}
            style={{
              flex: 1,
              height: 44,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: t.tokens.border,
              backgroundColor: t.tokens.popover,
              color: t.tokens.ink_active,
              placeholderColor: t.tokens.ink_distant,
              paddingLeft: 12,
              paddingRight: 12,
              fontSize: 13,
            }}
          />
          <View
            role="button"
            testID="local-folders-add-button"
            accessibilityLabel="Add local music folder"
            accessibilityState={{ disabled: !canSubmit() }}
            hitSlop={8}
            onPress={() => {
              if (!props.scanning) submitFolder();
            }}
            hoverStyle={{ opacity: 0.92 }}
            activeStyle={{ opacity: 0.84 }}
            focusVisibleStyle={{ borderWidth: 1, borderColor: t.tokens.focus }}
            style={{
              height: 44,
              borderRadius: 12,
              backgroundColor: t.tokens.accent_vivid,
              paddingLeft: 16,
              paddingRight: 16,
              alignItems: "center",
              justifyContent: "center",
              opacity: canSubmit() ? 1 : 0.55,
            }}
          >
            <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: "600", color: t.tokens.on_accent }}>
              Add folder
            </Text>
          </View>
        </View>
        <If when={Boolean(displayError())}>
          <Text
            testID="local-folders-error"
            style={{ fontSize: 12, lineHeight: 16, color: t.tokens.ink_active }}
          >
            {displayError()}
          </Text>
        </If>
      </View>

      <If when={props.folders.length === 0}>
        <View
          testID="local-folders-empty"
          style={settingRowFrame(t, { last: true })}
        >
          <Text style={{ fontSize: 12, lineHeight: 17, color: t.tokens.ink_distant }}>
            No folders added yet. Add a folder above to show offline tracks under Library → Local.
          </Text>
        </View>
      </If>

      <Each of={props.folders} key={(folder) => folder.id}>
        {(folder, index) => {
          const isLast = () => index() === props.folders.length - 1;
          return (
            <View
              testID={`local-folder-row-${folder().id}`}
              style={{
                ...settingRowFrame(t, { last: isLast() }),
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
              }}
            >
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text
                  style={{
                    fontSize: 14,
                    lineHeight: 20,
                    fontWeight: "600",
                    color: t.tokens.ink_active,
                    numberOfLines: 1,
                    textOverflow: "ellipsis",
                  }}
                >
                  {folder().label}
                </Text>
                <Text
                  style={{
                    fontSize: 12,
                    lineHeight: 16,
                    color: t.tokens.ink_distant,
                    numberOfLines: 1,
                    textOverflow: "ellipsis",
                  }}
                >
                  {folder().path}
                </Text>
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 0 }}>
                <View
                  testID={`local-folder-count-${folder().id}`}
                  style={{
                    height: 28,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: t.tokens.border,
                    backgroundColor: t.tokens.popover,
                    paddingLeft: 9,
                    paddingRight: 9,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: "600",
                      color: t.tokens.ink_middle,
                      fontVariant: ["tabular-nums"],
                    }}
                  >
                    {folder().trackCount} {folder().trackCount === 1 ? "track" : "tracks"}
                  </Text>
                </View>
                <View
                  role="button"
                  testID={`local-folder-remove-${folder().id}`}
                  accessibilityLabel={`Remove ${folder().label} from library`}
                  hitSlop={8}
                  onPress={() => props.onRemoveFolder(folder().id)}
                  hoverStyle={{
                    backgroundColor: parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.14 : 0.1),
                    borderColor: t.tokens.accent_vivid,
                  }}
                  activeStyle={{ opacity: 0.86 }}
                  focusVisibleStyle={{ borderWidth: 1, borderColor: t.tokens.focus }}
                  style={{
                    height: 28,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: t.tokens.border,
                    backgroundColor: t.tokens.popover,
                    paddingLeft: 10,
                    paddingRight: 10,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: "600", color: t.tokens.ink_near }}>
                    Remove
                  </Text>
                </View>
              </View>
            </View>
          );
        }}
      </Each>
    </SettingCard>
  );
}

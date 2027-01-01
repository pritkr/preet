// Preet desktop v1 settings primitives: semantic tokens only, grouped surface cards and tactile rows.
import { Text, View, signal } from "nsh";
import { Slider, Switch } from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import { PreetIcon, type PreetIconName } from "../icons/PreetIcons";

const clampNumber = (value: number, min: number, max: number): number => {
  const lo = Number.isFinite(min) ? min : 0;
  const hi = Number.isFinite(max) ? max : lo;
  const safeMin = Math.min(lo, hi);
  const safeMax = Math.max(lo, hi);
  if (!Number.isFinite(value)) return safeMin;
  return Math.min(safeMax, Math.max(safeMin, value));
};

const subId = (id: string | undefined, suffix: string): string | undefined => (id ? `${id}-${suffix}` : undefined);

const hoverTint = (t: ResolvedTheme): { readonly backgroundColor: string } => ({
  backgroundColor: parseColorToRgba(t.tokens.accent_vivid, t.polarity === "dark" ? 0.14 : 0.1),
});

const interactiveStates = (t: ResolvedTheme) => ({
  hoverStyle: hoverTint(t),
  activeStyle: { opacity: 0.86 },
  focusVisibleStyle: { borderWidth: 1, borderColor: t.tokens.focus },
});

const rowTextStyles = (t: ResolvedTheme) => ({
  title: { fontSize: 14, lineHeight: 20, fontWeight: "600", color: t.tokens.ink_active, numberOfLines: 1, textOverflow: "ellipsis" } as const,
  description: { fontSize: 12, lineHeight: 17, color: t.tokens.ink_distant } as const,
});

export const SETTINGS_CARD_INSET = 16;
export const SETTINGS_ROW_PADDING_Y = 14;

export interface SettingRowFrameOptions {
  readonly last?: boolean;
  readonly disabled?: boolean;
  readonly paddingY?: number;
}

// One shared rhythm for every settings row so cards and custom rows keep the
// same inset, vertical padding, and hairline divider.
export const settingRowFrame = (
  t: ResolvedTheme,
  options: SettingRowFrameOptions = {},
) => ({
  marginLeft: SETTINGS_CARD_INSET,
  marginRight: SETTINGS_CARD_INSET,
  paddingTop: options.paddingY ?? SETTINGS_ROW_PADDING_Y,
  paddingBottom: options.paddingY ?? SETTINGS_ROW_PADDING_Y,
  borderBottomWidth: options.last ? 0 : 1,
  borderColor: t.tokens.border,
  opacity: options.disabled ? 0.55 : 1,
});

export interface SettingSectionHeaderProps {
  readonly theme: ResolvedTheme;
  readonly title: string;
  readonly subtitle?: string;
  readonly icon?: PreetIconName;
  readonly right?: unknown;
}

export function SettingSectionHeader(props: SettingSectionHeaderProps) {
  const t = props.theme;
  const hasRight = props.right !== undefined && props.right !== null && props.right !== false;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, paddingLeft: 4, paddingRight: 4 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flex: 1, minWidth: 0 }}>
        {props.icon ? (
          <View
            style={{
              width: 28,
              height: 28,
              borderRadius: 9,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: parseColorToRgba(t.tokens.accent_vivid, t.polarity === "dark" ? 0.16 : 0.1),
            }}
          >
            <PreetIcon name={props.icon} size={15} color={t.tokens.accent_vivid} />
          </View>
        ) : null}
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text role="header" style={{ fontSize: 15, lineHeight: 20, fontWeight: "700", color: t.tokens.ink_active, numberOfLines: 1, textOverflow: "ellipsis" }}>
            {props.title}
          </Text>
          {props.subtitle ? (
            <Text style={{ fontSize: 12, lineHeight: 16, color: t.tokens.ink_distant }}>{props.subtitle}</Text>
          ) : null}
        </View>
      </View>
      {hasRight ? (props.right as JSX.Element) : null}
    </View>
  );
}

export interface SettingCardProps {
  readonly theme: ResolvedTheme;
  readonly title?: string;
  readonly subtitle?: string;
  readonly icon?: PreetIconName;
  readonly headerRight?: unknown;
  readonly testID?: string;
  readonly children: unknown;
}

export function SettingCard(props: SettingCardProps) {
  const t = props.theme;
  const hasHeader = !!(props.title || props.subtitle || props.headerRight);
  return (
    <View testID={props.testID} style={{ gap: 10 }}>
      {hasHeader ? (
        <SettingSectionHeader
          theme={t}
          title={props.title ?? ""}
          subtitle={props.subtitle}
          icon={props.icon}
          right={props.headerRight}
        />
      ) : null}
      <View
        style={{
          borderRadius: 16,
          borderWidth: 1,
          borderColor: t.tokens.border,
          backgroundColor: t.tokens.elevated,
          overflow: "hidden",
        }}
      >
        {props.children as JSX.Element}
      </View>
    </View>
  );
}

export interface SettingRowProps {
  readonly theme: ResolvedTheme;
  readonly title: string;
  readonly description?: string;
  readonly last?: boolean;
  readonly disabled?: boolean;
  readonly testID?: string;
  readonly children: unknown;
}

export function SettingRow(props: SettingRowProps) {
  const t = props.theme;
  const text = rowTextStyles(t);
  return (
    <View
      testID={props.testID}
      disabled={props.disabled}
      style={settingRowFrame(t, { last: props.last, disabled: props.disabled })}
    >
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={text.title}>{props.title}</Text>
          {props.description ? <Text style={text.description}>{props.description}</Text> : null}
        </View>
        {props.children as JSX.Element}
      </View>
    </View>
  );
}

export interface SettingToggleRowProps {
  readonly theme: ResolvedTheme;
  readonly title: string;
  readonly description?: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly disabled?: boolean;
  readonly last?: boolean;
  readonly testID?: string;
}

export function SettingToggleRow(props: SettingToggleRowProps) {
  const t = props.theme;
  const states = interactiveStates(t);
  return (
    <SettingRow
      theme={t}
      title={props.title}
      description={props.description}
      last={props.last}
      disabled={props.disabled}
      testID={props.testID}
    >
      <Switch
        testID={subId(props.testID, "switch")}
        checked={props.checked}
        disabled={props.disabled}
        accessibilityLabel={props.title}
        onChange={(event) => {
          if (props.disabled) return;
          props.onChange(event.checked);
        }}
        hitSlop={9}
        focusVisibleStyle={states.focusVisibleStyle}
        hoverStyle={props.disabled ? undefined : states.hoverStyle}
        activeStyle={states.activeStyle}
        style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: 999 }}
        trackStyle={{
          width: 44,
          height: 26,
          borderRadius: 999,
          borderWidth: 1,
          borderColor: props.checked ? t.tokens.accent_vivid : t.tokens.border,
          backgroundColor: props.checked ? t.tokens.accent_vivid : t.tokens.popover,
          padding: 2,
          justifyContent: "center",
        }}
        thumbStyle={{
          width: 20,
          height: 20,
          borderRadius: 999,
          backgroundColor: props.checked ? t.tokens.on_accent : t.tokens.ink_middle,
          transform: props.checked ? "translateX(18px)" : "translateX(0px)",
        }}
        checkedStyle={{ opacity: 1 }}
      />
    </SettingRow>
  );
}

export interface SettingStepperRowProps {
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

export function SettingStepperRow(props: SettingStepperRowProps) {
  const t = props.theme;
  const states = interactiveStates(t);
  const stepSize = Number.isFinite(props.step) && props.step > 0 ? props.step : 1;
  const current = clampNumber(props.value, props.min, props.max);
  const atMin = current <= Math.min(props.min, props.max) || stepSize <= 0;
  const atMax = current >= Math.max(props.min, props.max);
  const format = (v: number): string => {
    if (props.format) return props.format(v);
    const rounded = Math.round(v * 100) / 100;
    return `${rounded}%`;
  };
  const commit = (delta: number) => {
    if (props.disabled) return;
    const raw = current + delta * stepSize;
    const snapped = Math.round(raw / stepSize) * stepSize;
    const next = clampNumber(Number.isFinite(snapped) ? Number(snapped.toFixed(6)) : raw, props.min, props.max);
    if (next !== props.value) props.onChange(next);
  };
  const stepButtonStyle = (inactive: boolean) =>
    ({
      width: 44,
      height: 44,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: t.tokens.border,
      backgroundColor: t.tokens.popover,
      alignItems: "center",
      justifyContent: "center",
      opacity: inactive ? 0.4 : 1,
    }) as const;

  return (
    <SettingRow
      theme={t}
      title={props.title}
      description={props.description}
      last={props.last}
      disabled={props.disabled}
      testID={props.testID}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <View
          role="button"
          testID={subId(props.testID, "decrease")}
          accessibilityLabel={`Decrease ${props.title}`}
          accessibilityState={{ disabled: !!props.disabled || atMin }}
          disabled={!!props.disabled || atMin}
          onPress={() => commit(-1)}
          hitSlop={4}
          {...states}
          style={stepButtonStyle(!!props.disabled || atMin)}
        >
          <PreetIcon name="minus" size={14} strokeWidth={2.2} color={!!props.disabled || atMin ? t.tokens.ink_distant : t.tokens.ink_active} />
        </View>
        <Text
          testID={subId(props.testID, "value")}
          style={{
            minWidth: 56,
            textAlign: "center",
            fontSize: 13,
            lineHeight: 18,
            fontWeight: "600",
            fontVariant: ["tabular-nums"],
            color: props.disabled ? t.tokens.ink_distant : t.tokens.ink_active,
            numberOfLines: 1,
          }}
        >
          {format(current)}
        </Text>
        <View
          role="button"
          testID={subId(props.testID, "increase")}
          accessibilityLabel={`Increase ${props.title}`}
          accessibilityState={{ disabled: !!props.disabled || atMax }}
          disabled={!!props.disabled || atMax}
          onPress={() => commit(1)}
          hitSlop={4}
          {...states}
          style={stepButtonStyle(!!props.disabled || atMax)}
        >
          <PreetIcon name="plus" size={14} strokeWidth={2.2} color={!!props.disabled || atMax ? t.tokens.ink_distant : t.tokens.ink_active} />
        </View>
      </View>
    </SettingRow>
  );
}

export interface SettingSliderRowProps {
  readonly theme: ResolvedTheme;
  readonly title: string;
  readonly description?: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step?: number;
  readonly minLabel?: string;
  readonly maxLabel?: string;
  readonly valueLabel: string;
  readonly onReset?: () => void;
  readonly onChange: (v: number) => void;
  readonly disabled?: boolean;
  readonly last?: boolean;
  readonly testID?: string;
}

export function SettingSliderRow(props: SettingSliderRowProps) {
  const t = props.theme;
  const current = clampNumber(props.value, props.min, props.max);
  const safeMax = Math.max(props.min, props.max);
  const showReset = !!props.onReset;
  return (
    <SettingRow
      theme={t}
      title={props.title}
      description={props.description}
      last={props.last}
      disabled={props.disabled}
      testID={props.testID}
    >
      <View style={{ width: 212, gap: 4 }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 8 }}>
          {showReset ? (
            <View
              role="button"
              testID={subId(props.testID, "reset")}
              accessibilityLabel={`Reset ${props.title}`}
              accessibilityState={{ disabled: !!props.disabled }}
              disabled={!!props.disabled}
              onPress={() => {
                if (props.disabled) return;
                props.onReset?.();
              }}
              hitSlop={10}
              hoverStyle={props.disabled ? undefined : hoverTint(t)}
              activeStyle={{ opacity: 0.86 }}
              focusVisibleStyle={{ borderWidth: 1, borderColor: t.tokens.focus }}
              style={{
                height: 24,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: t.tokens.border,
                backgroundColor: t.tokens.popover,
                paddingLeft: 9,
                paddingRight: 9,
                alignItems: "center",
                justifyContent: "center",
                opacity: props.disabled ? 0.5 : 1,
              }}
            >
              <Text style={{ fontSize: 11, lineHeight: 14, fontWeight: "600", color: props.disabled ? t.tokens.ink_distant : t.tokens.ink_middle, numberOfLines: 1 }}>
                Reset
              </Text>
            </View>
          ) : null}
          <Text
            testID={subId(props.testID, "value")}
            style={{ fontSize: 12, lineHeight: 16, fontWeight: "600", fontVariant: ["tabular-nums"], color: props.disabled ? t.tokens.ink_distant : t.tokens.ink_near, numberOfLines: 1 }}
          >
            {props.valueLabel}
          </Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          {props.minLabel ? (
            <Text style={{ fontSize: 11, lineHeight: 14, fontVariant: ["tabular-nums"], color: t.tokens.ink_distant }}>{props.minLabel}</Text>
          ) : null}
          <Slider
            testID={subId(props.testID, "slider")}
            min={props.min}
            max={safeMax}
            step={props.step ?? 1}
            value={current}
            disabled={props.disabled}
            accessibilityLabel={props.title}
            accessibilityValue={{ min: props.min, max: safeMax, now: current, text: props.valueLabel }}
            onChange={(event) => {
              if (props.disabled) return;
              const raw = typeof event.value === "number" ? event.value : event.value[0];
              const next = clampNumber(typeof raw === "number" ? raw : props.value, props.min, props.max);
              if (next !== props.value) props.onChange(next);
            }}
            style={{ flex: 1, minWidth: 72, height: 44, justifyContent: "center", borderRadius: 8 }}
            focusVisibleStyle={{ borderWidth: 1, borderColor: t.tokens.focus }}
            disabledStyle={{ opacity: 0.5 }}
            trackStyle={{ height: 20, justifyContent: "center" }}
            indicatorStyle={{
              height: 4,
              borderRadius: 999,
              backgroundColor: parseColorToRgba(t.tokens.ink_distant, 0.24),
            }}
            rangeStyle={{ height: 4, borderRadius: 999, backgroundColor: props.disabled ? t.tokens.ink_distant : t.tokens.accent_vivid }}
            thumbStyle={{
              width: 16,
              height: 16,
              borderRadius: 999,
              backgroundColor: props.disabled ? t.tokens.ink_middle : t.tokens.accent_vivid,
              borderWidth: 2,
              borderColor: t.tokens.foundation,
            }}
          />
          {props.maxLabel ? (
            <Text style={{ fontSize: 11, lineHeight: 14, fontVariant: ["tabular-nums"], color: t.tokens.ink_distant }}>{props.maxLabel}</Text>
          ) : null}
        </View>
      </View>
    </SettingRow>
  );
}

export interface SettingSelectOption<T extends string | number> {
  readonly value: T;
  readonly label: string;
}

export interface SettingSelectRowProps<T extends string | number> {
  readonly theme: ResolvedTheme;
  readonly title: string;
  readonly description?: string;
  readonly value: T;
  readonly options: readonly SettingSelectOption<T>[];
  readonly onChange: (v: T) => void;
  readonly disabled?: boolean;
  readonly last?: boolean;
  readonly testID?: string;
}

export function SettingSelectRow<T extends string | number>(props: SettingSelectRowProps<T>) {
  const t = props.theme;
  const states = interactiveStates(t);
  const open = signal(false);
  const isDark = t.polarity === "dark";
  const selectedOption = props.options.find((option) => option.value === props.value);
  const selectedLabel = selectedOption ? selectedOption.label : "";
  const toggle = () => {
    if (props.disabled) return;
    open.set(!open());
  };
  const choose = (value: T) => {
    if (props.disabled) return;
    open.set(false);
    if (value !== props.value) props.onChange(value);
  };

  return (
    <View testID={props.testID}>
      <SettingRow
        theme={t}
        title={props.title}
        description={props.description}
        last={props.last || open()}
        disabled={props.disabled}
      >
        <View
          role="button"
          testID={subId(props.testID, "trigger")}
          accessibilityLabel={props.title}
          accessibilityState={{ expanded: open(), disabled: !!props.disabled }}
          accessibilityValue={{ text: selectedLabel }}
          disabled={props.disabled}
          onPress={toggle}
          hitSlop={4}
          {...states}
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            minWidth: 108,
            height: 44,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: t.tokens.border,
            backgroundColor: t.tokens.popover,
            paddingLeft: 12,
            paddingRight: 10,
          }}
        >
          <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: "600", color: props.disabled ? t.tokens.ink_distant : t.tokens.ink_active, numberOfLines: 1 }}>
            {selectedLabel}
          </Text>
          <PreetIcon name="chevron_down" size={14} color={t.tokens.ink_middle} />
        </View>
      </SettingRow>
      <If when={open() && !props.disabled}>
        <View style={{ marginLeft: 16, marginRight: 16, paddingBottom: 14, borderBottomWidth: props.last ? 0 : 1, borderColor: t.tokens.border }}>
          <View
            style={{
              gap: 2,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: t.tokens.border,
              backgroundColor: t.tokens.popover,
              padding: 5,
            }}
          >
            <Each of={props.options} key={(option) => String(option.value)}>
              {(option) => {
                const selected = option().value === props.value;
                return (
                  <View
                    role="button"
                    testID={subId(props.testID, `option-${String(option().value)}`)}
                    accessibilityLabel={option().label}
                    accessibilityState={{ selected }}
                    onPress={() => choose(option().value)}
                    hitSlop={2}
                    hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.16 : 0.1) }}
                    activeStyle={{ opacity: 0.86 }}
                    focusVisibleStyle={{ borderWidth: 1, borderColor: t.tokens.focus }}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                      minHeight: 44,
                      borderRadius: 9,
                      borderWidth: 1,
                      borderColor: selected ? t.tokens.accent_vivid : "transparent",
                      backgroundColor: selected ? parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.18 : 0.12) : "transparent",
                      paddingLeft: 10,
                      paddingRight: 10,
                      paddingTop: 8,
                      paddingBottom: 8,
                    }}
                  >
                    <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: selected ? "700" : "500", color: selected ? t.tokens.accent_vivid : t.tokens.ink_near }}>
                      {option().label}
                    </Text>
                    {selected ? <PreetIcon name="check" size={14} color={t.tokens.accent_vivid} /> : null}
                  </View>
                );
              }}
            </Each>
          </View>
        </View>
      </If>
    </View>
  );
}

export interface SettingSegmentOption<T extends string> {
  readonly value: T;
  readonly label: string;
}

export interface SettingSegmentedRowProps<T extends string> {
  readonly theme: ResolvedTheme;
  readonly title: string;
  readonly description?: string;
  readonly value: T;
  readonly options: readonly SettingSegmentOption<T>[];
  readonly onChange: (v: T) => void;
  readonly last?: boolean;
  readonly testIDPrefix?: string;
}

export function SettingSegmentedRow<T extends string>(props: SettingSegmentedRowProps<T>) {
  const t = props.theme;
  const tint = hoverTint(t);
  return (
    <SettingRow
      theme={t}
      title={props.title}
      description={props.description}
      last={props.last}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 3,
          padding: 3,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: t.tokens.border,
          backgroundColor: t.tokens.popover,
        }}
      >
        <Each of={props.options} key={(option) => option.value}>
          {(option) => {
            const selected = option().value === props.value;
            return (
              <View
                role="button"
                testID={props.testIDPrefix ? `${props.testIDPrefix}-${option().value}` : undefined}
                accessibilityLabel={option().label}
                accessibilityState={{ selected }}
                onPress={() => {
                  if (!selected) props.onChange(option().value);
                }}
                hoverStyle={selected ? { opacity: 0.94 } : tint}
                activeStyle={{ opacity: 0.86 }}
                focusVisibleStyle={{ borderWidth: 1, borderColor: t.tokens.focus }}
                hitSlop={4}
                style={{
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: 9,
                  borderWidth: 1,
                  borderColor: selected ? t.tokens.accent_vivid : "transparent",
                  backgroundColor: selected ? t.tokens.accent_vivid : "transparent",
                  minHeight: 44,
                  paddingLeft: 12,
                  paddingRight: 12,
                  paddingTop: 6,
                  paddingBottom: 6,
                }}
              >
                <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: "600", color: selected ? t.tokens.on_accent : t.tokens.ink_near }}>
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

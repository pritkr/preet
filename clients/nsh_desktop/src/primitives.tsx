/** @jsxImportSource ./jsx */
/**
 * Zero-raw-hex NSH native UI primitives for Preet.
 * Every color, border, hairline, blur radius, and typography metric comes
 * strictly from ResolvedTheme semantic tokens.
 */

import type { JSXChild, StyleObject } from "./jsx/jsx-runtime";
import {
  EDITORIAL_PALETTES,
  LAYOUT,
  TYPOGRAPHY,
  UI_FONT_STACK,
  type EditorialPaletteId,
  type GlassLayer,
  type ResolvedTheme,
} from "./themes";

export interface BoxProps {
  style?: StyleObject;
  testId?: string;
  role?: string;
  ariaLabel?: string;
  children?: JSXChild;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  [key: string]: unknown;
}

export function Box(props: BoxProps) {
  const { style, children, ...rest } = props;
  return (
    <view
      {...rest}
      style={{
        display: "flex",
        flexDirection: "column",
        boxSizing: "border-box",
        ...style,
      }}
    >
      {children}
    </view>
  );
}

export function VStack(props: BoxProps & { gap?: number }) {
  return (
    <Box
      testId={props.testId}
      role={props.role}
      ariaLabel={props.ariaLabel}
      onMouseEnter={props.onMouseEnter}
      onMouseLeave={props.onMouseLeave}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: props.gap ?? 0,
        ...props.style,
      }}
    >
      {props.children}
    </Box>
  );
}

export function HStack(props: BoxProps & { gap?: number }) {
  return (
    <Box
      testId={props.testId}
      role={props.role}
      ariaLabel={props.ariaLabel}
      onMouseEnter={props.onMouseEnter}
      onMouseLeave={props.onMouseLeave}
      style={{
        display: "flex",
        flexDirection: "row",
        alignItems: "center",
        gap: props.gap ?? 0,
        ...props.style,
      }}
    >
      {props.children}
    </Box>
  );
}

export type InkRole =
  | "active"
  | "near"
  | "middle"
  | "distant"
  | "accent"
  | "on_accent"
  | "destructive"
  | "ok"
  | "warning";

export function pickInk(theme: ResolvedTheme, role: InkRole = "active"): string {
  const t = theme.tokens;
  switch (role) {
    case "active":
      return t.ink_active;
    case "near":
      return t.ink_near;
    case "middle":
      return t.ink_middle;
    case "distant":
      return t.ink_distant;
    case "accent":
      return t.accent_vivid;
    case "on_accent":
      return t.on_accent;
    case "destructive":
      return t.destructive;
    case "ok":
      return t.status_ok;
    case "warning":
      return t.status_warning;
  }
}

export function Text(props: {
  theme: ResolvedTheme;
  role?: InkRole;
  size?: number;
  lineHeight?: number | string;
  weight?: number | string;
  mono?: boolean;
  style?: StyleObject;
  testId?: string;
  children?: JSXChild;
}) {
  return (
    <text
      testId={props.testId}
      style={{
        color: pickInk(props.theme, props.role ?? "active"),
        fontFamily: props.mono ? "ui-monospace, SFMono-Regular, Menlo, monospace" : UI_FONT_STACK,
        fontSize: props.size ?? TYPOGRAPHY.bodyDesktop.size,
        lineHeight: props.lineHeight ?? TYPOGRAPHY.bodyDesktop.lineHeight,
        fontWeight: props.weight ?? 400,
        opacity: 1,
        blurDp: 0,
        ...props.style,
      }}
    >
      {props.children}
    </text>
  );
}

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "subtle";

export function Button(props: {
  theme: ResolvedTheme;
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  active?: boolean;
  disabled?: boolean;
  mobileTouch?: boolean;
  testId?: string;
  ariaLabel?: string;
  style?: StyleObject;
}) {
  const t = props.theme.tokens;
  const variant = props.variant ?? "secondary";
  let backgroundColor = t.elevated;
  let color = t.ink_active;
  let borderColor = t.border;

  if (variant === "primary" || props.active) {
    backgroundColor = t.accent_vivid;
    color = t.on_accent;
    borderColor = t.accent_vivid;
  } else if (variant === "ghost") {
    backgroundColor = t.foundation;
    color = t.ink_near;
    borderColor = t.border;
  } else if (variant === "danger") {
    backgroundColor = t.surface;
    color = t.destructive;
    borderColor = t.destructive;
  } else if (variant === "subtle") {
    backgroundColor = t.surface;
    color = t.ink_near;
    borderColor = t.border;
  }

  const minTarget = props.mobileTouch ? LAYOUT.touchTargetMinDp : 34;

  return (
    <button
      testId={props.testId}
      ariaLabel={props.ariaLabel ?? props.label}
      disabled={props.disabled}
      onPress={props.disabled ? undefined : props.onPress}
      onClick={props.disabled ? undefined : props.onPress}
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor,
        color,
        borderColor,
        borderWidth: 1,
        borderStyle: "solid",
        borderRadius: 10,
        paddingTop: 6,
        paddingBottom: 6,
        paddingLeft: 12,
        paddingRight: 12,
        minHeight: minTarget,
        minWidth: props.mobileTouch ? LAYOUT.touchTargetMinDp : 40,
        fontFamily: UI_FONT_STACK,
        fontSize: 13,
        fontWeight: variant === "primary" || props.active ? 600 : 500,
        cursor: props.disabled ? "default" : "pointer",
        opacity: 1,
        ...props.style,
      }}
    >
      {props.label}
    </button>
  );
}

export function TextInput(props: {
  theme: ResolvedTheme;
  value: string;
  placeholder: string;
  onChangeText: (value: string) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  testId?: string;
  ariaLabel?: string;
  style?: StyleObject;
}) {
  const t = props.theme.tokens;
  return (
    <input
      testId={props.testId}
      ariaLabel={props.ariaLabel ?? props.placeholder}
      value={props.value}
      placeholder={props.placeholder}
      onChangeText={props.onChangeText}
      onFocus={props.onFocus}
      onBlur={props.onBlur}
      style={{
        backgroundColor: t.surface,
        color: t.ink_active,
        borderColor: t.input,
        borderWidth: 1,
        borderStyle: "solid",
        borderRadius: 12,
        paddingTop: 10,
        paddingBottom: 10,
        paddingLeft: 14,
        paddingRight: 14,
        minHeight: 42,
        fontFamily: UI_FONT_STACK,
        fontSize: 14,
        outlineColor: t.focus,
        ...props.style,
      }}
    />
  );
}

export function ScrollView(props: BoxProps & { testId?: string }) {
  return (
    <scroll
      testId={props.testId}
      role={props.role}
      ariaLabel={props.ariaLabel}
      style={{
        display: "flex",
        flexDirection: "column",
        overflowY: "auto",
        ...props.style,
      }}
    >
      {props.children}
    </scroll>
  );
}

/**
 * Semantic frosted-glass / opaque-fallback container.
 * Automatically disables blur and switches to 90-98% opaque surface in Paper,
 * reduced-transparency, or battery-saver fallback modes.
 */
export function GlassPanel(props: {
  theme: ResolvedTheme;
  layer: GlassLayer;
  testId?: string;
  role?: string;
  ariaLabel?: string;
  style?: StyleObject;
  children?: JSXChild;
}) {
  const mat = props.theme.glass[props.layer];
  return (
    <view
      testId={props.testId}
      role={props.role}
      ariaLabel={props.ariaLabel}
      data-glass-layer={props.layer}
      data-frost-active={mat.frostActive ? "true" : "false"}
      data-opaque-fallback={mat.opaqueFallback ? "true" : "false"}
      data-glass-alpha={String(mat.alpha)}
      style={{
        display: "flex",
        flexDirection: "column",
        boxSizing: "border-box",
        backgroundColor: mat.backgroundColor,
        backdropBlurDp: mat.blurDp,
        borderColor: props.theme.tokens.border,
        borderTopColor: mat.hairlineColor,
        borderWidth: 1,
        borderTopWidth: mat.hairlineWidthDp,
        borderStyle: "solid",
        borderRadius: mat.radiusDp,
        ...props.style,
      }}
    >
      {props.children}
    </view>
  );
}

export function Badge(props: {
  theme: ResolvedTheme;
  label: string;
  tone?: "accent" | "neutral" | "ok" | "warning" | "danger";
  testId?: string;
}) {
  const t = props.theme.tokens;
  const tone = props.tone ?? "neutral";
  const fg =
    tone === "accent"
      ? t.accent_vivid
      : tone === "ok"
        ? t.status_ok
        : tone === "warning"
          ? t.status_warning
          : tone === "danger"
            ? t.destructive
            : t.ink_near;

  return (
    <view
      testId={props.testId}
      style={{
        display: "inline-flex",
        alignItems: "center",
        backgroundColor: t.elevated,
        borderColor: t.border,
        borderWidth: 1,
        borderStyle: "solid",
        borderRadius: 8,
        paddingTop: 3,
        paddingBottom: 3,
        paddingLeft: 8,
        paddingRight: 8,
      }}
    >
      <text
        style={{
          color: fg,
          fontFamily: UI_FONT_STACK,
          fontSize: 12,
          lineHeight: 16,
          fontWeight: 600,
        }}
      >
        {props.label}
      </text>
    </view>
  );
}

export function ProgressBar(props: {
  theme: ResolvedTheme;
  ratio: number;
  tone?: "accent" | "warning" | "danger" | "ok";
  heightDp?: number;
  testId?: string;
}) {
  const t = props.theme.tokens;
  const clamped = Math.max(0, Math.min(1, props.ratio));
  const fill =
    props.tone === "warning"
      ? t.status_warning
      : props.tone === "danger"
        ? t.destructive
        : props.tone === "ok"
          ? t.status_ok
          : t.accent_vivid;

  return (
    <view
      testId={props.testId}
      style={{
        width: "100%",
        height: props.heightDp ?? 6,
        backgroundColor: t.border,
        borderRadius: 999,
        overflow: "hidden",
      }}
    >
      <view
        style={{
          width: `${Math.round(clamped * 100)}%`,
          height: "100%",
          backgroundColor: fill,
          borderRadius: 999,
        }}
      />
    </view>
  );
}

/**
 * Editorial sleeve artwork swatch — uses semantic editorial palette tokens
 * (zero raw hex literals, strictly blurDp: 0).
 */
export function ArtworkSwatch(props: {
  theme: ResolvedTheme;
  paletteId: EditorialPaletteId;
  glyph: string;
  sizeDp: number;
  radiusDp?: number;
  testId?: string;
}) {
  const scheme = EDITORIAL_PALETTES[props.paletteId][props.theme.polarity];
  return (
    <view
      testId={props.testId}
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        width: props.sizeDp,
        height: props.sizeDp,
        minWidth: props.sizeDp,
        minHeight: props.sizeDp,
        borderRadius: props.radiusDp ?? LAYOUT.artworkRadiusDp,
        backgroundColor: scheme.ambient_primary,
        background: `linear-gradient(135deg, ${scheme.ambient_primary} 0%, ${scheme.ambient_secondary} 62%, ${scheme.foundation} 100%)`,
        borderColor: props.theme.tokens.border,
        borderWidth: 1,
        borderStyle: "solid",
        backdropBlurDp: 0,
        blurDp: 0,
      }}
    >
      <text
        style={{
          color: scheme.active_ink,
          fontFamily: UI_FONT_STACK,
          fontSize: Math.max(14, Math.round(props.sizeDp * 0.28)),
          fontWeight: 700,
        }}
      >
        {props.glyph}
      </text>
    </view>
  );
}

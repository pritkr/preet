/**
 * Centered 440pt frosted-glass Brand Account / Channel Switcher sheet.
 *
 * - 56pt opaque rows (zero blur inside rows)
 * - 36pt avatar / initial circle, channel name, @handle, and active check icon
 * - Pending target row shows "Switching…" while keeping the previous check
 *   on the currently active channel until atomic confirmation
 * - Inline rollback error + Retry button if a switch fails
 * - Safe Escape and backdrop dismiss
 *
 * Zero raw hex literals, zero React key={}, zero alt=, zero N40 tokens.
 */

import { Image, Text, View, signal } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import { PreetIcon } from "../icons/PreetIcons";
import { glassProps } from "../materials/glass_policy";
import {
  sanitizeDisplayHandle,
  sanitizeSafeMessage,
  type AccountChannel,
} from "./account_model";

export interface ChannelSwitcherProps {
  readonly open: boolean;
  readonly theme: ResolvedTheme;
  readonly channels: readonly AccountChannel[];
  readonly pendingChannelId?: string | null;
  readonly errorMessage?: string | null;
  readonly onSelectChannel: (dataSyncId: string) => void | Promise<void>;
  readonly onRetry?: () => void | Promise<void>;
  readonly onClose: () => void;
}

function channelInitial(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length === 0) return "?";
  return trimmed.slice(0, 1).toUpperCase();
}

export function ChannelSwitcher(props: ChannelSwitcherProps) {
  const closeHovered = signal(false);
  const hoveredId = signal<string | null>(null);
  const retryHovered = signal(false);

  if (!props.open) return null;

  const t = props.theme;
  const isDark = t.polarity === "dark";
  const pendingId = props.pendingChannelId ?? null;
  const hasPending = pendingId !== null;
  const safeErrorMessage = props.errorMessage
    ? sanitizeSafeMessage(
        props.errorMessage,
        "Couldn't switch channel. Your previous channel is still active.",
      )
    : null;

  const scrimColor = parseColorToRgba(t.tokens.foundation, isDark ? 0.56 : 0.42);
  const closeBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.04);
  const closeHoverBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.09);
  const avatarBg = parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.20 : 0.14);
  const errorBg = parseColorToRgba(t.tokens.destructive, isDark ? 0.14 : 0.10);
  const errorBorder = parseColorToRgba(t.tokens.destructive, isDark ? 0.40 : 0.32);
  const retryBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.06);
  const retryHoverBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.14 : 0.10);

  return (
    <View
      testID="channel-switcher-backdrop"
      focusable={false}
      onPress={props.onClose}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          props.onClose();
        }
      }}
      style={{
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        zIndex: 85,
        backgroundColor: scrimColor,
        alignItems: "center",
        justifyContent: "center",
        padding: 20,
      }}
    >
      <View
        testID="channel-switcher"
        accessibilityLabel="Switch channel"
        onPress={() => {
          // Absorb presses inside the sheet so backdrop onPress does not fire.
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            props.onClose();
          }
        }}
        {...glassProps(t, "Sheet", 22, {
          width: 440,
          maxWidth: "100%",
          padding: 20,
          gap: 14,
        })}
      >
        {/* Header */}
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
                fontSize: 18,
                fontWeight: "700",
                color: t.tokens.ink_active,
                numberOfLines: 1,
                textOverflow: "ellipsis",
              }}
            >
              Switch channel
            </Text>
            <Text
              style={{
                fontSize: 12,
                color: t.tokens.ink_middle,
                numberOfLines: 1,
              }}
            >
              Choose which YouTube Music channel is active.
            </Text>
          </View>

          <View
            testID="channel-switcher-close"
            role="button"
            accessibilityLabel="Close channel switcher"
            onPress={props.onClose}
            onMouseEnter={() => closeHovered.set(true)}
            onMouseLeave={() => closeHovered.set(false)}
            focusVisibleStyle={{
              borderWidth: 1,
              borderColor: t.tokens.focus,
            }}
            style={{
              width: 32,
              height: 32,
              borderRadius: 16,
              backgroundColor: closeHovered() ? closeHoverBg : closeBg,
              borderWidth: 1,
              borderColor: t.tokens.border,
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}
          >
            <PreetIcon
              name="close"
              size={14}
              color={closeHovered() ? t.tokens.ink_active : t.tokens.ink_middle}
            />
          </View>
        </View>

        {/* Inline rollback error + retry */}
        {safeErrorMessage ? (
          <View
            testID="channel-switcher-error"
            role="alert"
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: errorBorder,
              backgroundColor: errorBg,
              paddingLeft: 12,
              paddingRight: 10,
              paddingTop: 9,
              paddingBottom: 9,
            }}
          >
            <Text
              style={{
                flex: 1,
                minWidth: 0,
                fontSize: 12,
                lineHeight: 17,
                color: t.tokens.destructive,
              }}
            >
              {safeErrorMessage}
            </Text>

            {props.onRetry ? (
              <View
                testID="channel-switcher-retry"
                role="button"
                accessibilityLabel="Retry channel switch"
                accessibilityState={{ disabled: hasPending }}
                onPress={() => {
                  if (!hasPending) void props.onRetry?.();
                }}
                onMouseEnter={() => retryHovered.set(true)}
                onMouseLeave={() => retryHovered.set(false)}
                focusVisibleStyle={{
                  borderWidth: 1,
                  borderColor: t.tokens.focus,
                }}
                style={{
                  borderRadius: 8,
                  borderWidth: 1,
                  borderColor: errorBorder,
                  backgroundColor: retryHovered() ? retryHoverBg : retryBg,
                  paddingLeft: 10,
                  paddingRight: 10,
                  paddingTop: 5,
                  paddingBottom: 5,
                  opacity: hasPending ? 0.55 : 1,
                  flexShrink: 0,
                }}
              >
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: "600",
                    color: t.tokens.ink_active,
                    numberOfLines: 1,
                  }}
                >
                  Retry
                </Text>
              </View>
            ) : null}
          </View>
        ) : null}

        {/* 56pt opaque channel rows — ZERO blur inside rows */}
        <View style={{ gap: 6 }}>
          {props.channels.length === 0 ? (
            <View
              style={{
                height: 56,
                borderRadius: 14,
                backgroundColor: t.tokens.surface,
                borderWidth: 1,
                borderColor: t.tokens.border,
                alignItems: "center",
                justifyContent: "center",
                paddingLeft: 14,
                paddingRight: 14,
              }}
            >
              <Text
                style={{
                  fontSize: 13,
                  color: t.tokens.ink_distant,
                  numberOfLines: 1,
                }}
              >
                No channels available
              </Text>
            </View>
          ) : (
            props.channels.map((ch) => {
              const isSwitching = pendingId === ch.dataSyncId;
              const isActive = ch.active;
              const isHovered = hoveredId() === ch.dataSyncId;
              const safeHandle = sanitizeDisplayHandle(ch.handle);
              const disabled = hasPending && !isSwitching;

              const rowBg = isActive || isHovered ? t.tokens.elevated : t.tokens.surface;
              const rowBorder = isSwitching
                ? t.tokens.accent_vivid
                : isActive
                  ? parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.42 : 0.34)
                  : t.tokens.border;

              return (
                <View
                  testID={`channel-row-${ch.dataSyncId}`}
                  role="button"
                  accessibilityLabel={
                    isSwitching
                      ? `Switching to ${ch.name}`
                      : isActive
                        ? `${ch.name}, active channel`
                        : `Switch to ${ch.name}`
                  }
                  accessibilityState={{
                    selected: isActive,
                    busy: isSwitching,
                    disabled: hasPending,
                  }}
                  onPress={() => {
                    if (hasPending || isActive) return;
                    props.onSelectChannel(ch.dataSyncId);
                  }}
                  onMouseEnter={() => hoveredId.set(ch.dataSyncId)}
                  onMouseLeave={() => {
                    if (hoveredId() === ch.dataSyncId) hoveredId.set(null);
                  }}
                  focusVisibleStyle={{
                    borderWidth: 1,
                    borderColor: t.tokens.focus,
                  }}
                  style={{
                    height: 56,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 12,
                    borderRadius: 14,
                    borderWidth: 1,
                    borderColor: rowBorder,
                    backgroundColor: rowBg,
                    paddingLeft: 12,
                    paddingRight: 14,
                    opacity: disabled ? 0.65 : 1,
                  }}
                >
                  {/* 36pt avatar / initial circle */}
                  <View
                    style={{
                      width: 36,
                      height: 36,
                      borderRadius: 18,
                      backgroundColor: avatarBg,
                      alignItems: "center",
                      justifyContent: "center",
                      overflow: "hidden",
                      flexShrink: 0,
                    }}
                  >
                    {ch.avatarUrl ? (
                      <Image
                        src={ch.avatarUrl}
                        style={{
                          width: 36,
                          height: 36,
                          borderRadius: 18,
                        }}
                      />
                    ) : (
                      <Text
                        style={{
                          fontSize: 14,
                          fontWeight: "700",
                          color: t.tokens.accent_vivid,
                        }}
                      >
                        {channelInitial(ch.name)}
                      </Text>
                    )}
                  </View>

                  {/* Name & @handle */}
                  <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                    <Text
                      style={{
                        fontSize: 14,
                        fontWeight: isActive ? "600" : "500",
                        color: t.tokens.ink_active,
                        numberOfLines: 1,
                        textOverflow: "ellipsis",
                      }}
                    >
                      {ch.name}
                    </Text>
                    {safeHandle ? (
                      <Text
                        style={{
                          fontSize: 12,
                          color: t.tokens.ink_distant,
                          numberOfLines: 1,
                          textOverflow: "ellipsis",
                        }}
                      >
                        {safeHandle}
                      </Text>
                    ) : null}
                  </View>

                  {/* Keep previous check icon until atomic confirmation; target shows "Switching…" */}
                  {isSwitching ? (
                    <Text
                      testID="channel-row-switching"
                      style={{
                        fontSize: 12,
                        fontWeight: "600",
                        color: t.tokens.accent_vivid,
                        numberOfLines: 1,
                        flexShrink: 0,
                      }}
                    >
                      Switching…
                    </Text>
                  ) : isActive ? (
                    <View
                      testID="channel-row-check"
                      style={{
                        width: 24,
                        height: 24,
                        borderRadius: 12,
                        backgroundColor: avatarBg,
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
                      }}
                    >
                      <PreetIcon
                        name="check"
                        size={13}
                        color={t.tokens.accent_vivid}
                        strokeWidth={2.2}
                      />
                    </View>
                  ) : null}
                </View>
              );
            })
          )}
        </View>
      </View>
    </View>
  );
}

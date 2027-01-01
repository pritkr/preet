// Brand Account / Channel switcher with atomic pending indicator and zero blur in rows.
import { Image, Text, View, signal } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import { PreetIcon } from "../icons/PreetIcons";
import {
  type AccountChannel,
  getInitials,
  sanitizeDisplayHandle,
} from "./account_model";

const AVATAR_SIZE = 34;
const AVATAR_RING_SIZE = AVATAR_SIZE + 6;

export interface ChannelSwitcherProps {
  readonly theme: ResolvedTheme;
  readonly channels: readonly AccountChannel[];
  readonly pendingChannelId: string | null;
  readonly disabled?: boolean;
  readonly onSelectChannel: (dataSyncId: string) => void;
  readonly testID?: string;
}

function isHttpAvatarUrl(value: string): boolean {
  return /^https?:\/\//i.test(value.trim());
}

interface ChannelRowProps {
  readonly t: ResolvedTheme;
  readonly channel: AccountChannel;
  readonly isPending: boolean;
  readonly isLast: boolean;
  readonly disabled: boolean;
  readonly testID?: string;
  readonly onSelect: (dataSyncId: string) => void;
}

function ChannelRow(props: ChannelRowProps) {
  const t = props.t;
  const channel = props.channel;
  const isPending = props.isPending;
  const isLast = props.isLast;
  const handle = sanitizeDisplayHandle(channel.handle);
  const avatarUrl = (channel.avatarUrl ?? "").trim();
  const avatarFailedUrl = signal<string | null>(null);
  const avatarVisible = (): boolean =>
    avatarUrl.length > 0 && isHttpAvatarUrl(avatarUrl) && avatarFailedUrl() !== avatarUrl;
  const initials = getInitials(channel.name, channel.handle);
  const hasInitials = initials.length > 0 && initials !== "?";
  const rowDisabled = Boolean(props.disabled || isPending || channel.active);
  const label = channel.active
    ? `${channel.name}, active channel`
    : isPending
      ? `Switching to channel ${channel.name}`
      : `Switch to channel ${channel.name}`;

  return (
    <View
      testID={props.testID}
      role="button"
      disabled={rowDisabled}
      accessibilityLabel={label}
      accessibilityState={{ selected: channel.active, disabled: rowDisabled, busy: isPending }}
      onPress={() => {
        if (!rowDisabled) props.onSelect(channel.dataSyncId);
      }}
      hoverStyle={
        rowDisabled
          ? undefined
          : { backgroundColor: parseColorToRgba(t.tokens.accent_vivid, 0.12) }
      }
      activeStyle={rowDisabled ? undefined : { opacity: 0.85 }}
      focusVisibleStyle={{
        outlineWidth: 2,
        outlineColor: t.tokens.focus,
        outlineStyle: "solid",
        outlineOffset: -2,
      }}
      style={{
        flexDirection: "row",
        alignItems: "stretch",
        minWidth: 44,
        minHeight: 44,
        borderBottomWidth: isLast ? 0 : 1,
        borderColor: t.tokens.border,
        backgroundColor: channel.active
          ? parseColorToRgba(t.tokens.accent_vivid, 0.08)
          : t.tokens.elevated,
      }}
    >
      <View
        style={{
          width: 3,
          backgroundColor: channel.active
            ? t.tokens.accent_vivid
            : parseColorToRgba(t.tokens.accent_vivid, 0),
        }}
      />
      <View
        style={{
          flex: 1,
          minWidth: 0,
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          paddingLeft: 11,
          paddingRight: 14,
          paddingTop: 12,
          paddingBottom: 12,
        }}
      >
        <View
          style={{
            width: AVATAR_RING_SIZE,
            height: AVATAR_RING_SIZE,
            borderRadius: 999,
            flexShrink: 0,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: parseColorToRgba(t.tokens.accent_vivid, channel.active ? 0.18 : 0.1),
            borderWidth: 1,
            borderColor: parseColorToRgba(t.tokens.accent_vivid, channel.active ? 0.5 : 0.28),
          }}
        >
          <If
            when={avatarVisible()}
            else={
              <View
                testID={props.testID ? `${props.testID}-avatar-fallback` : undefined}
                role="image"
                accessibilityLabel={`${channel.name} profile picture`}
                style={{
                  width: AVATAR_SIZE,
                  height: AVATAR_SIZE,
                  borderRadius: 999,
                  overflow: "hidden",
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: parseColorToRgba(t.tokens.accent_vivid, channel.active ? 0.24 : 0.16),
                  borderWidth: 2,
                  borderColor: t.tokens.elevated,
                }}
              >
                <If
                  when={hasInitials}
                  else={<PreetIcon name="user" size={15} color={t.tokens.accent_vivid} />}
                >
                  <Text style={{ fontSize: 12, fontWeight: "700", color: t.tokens.accent_vivid }}>
                    {initials}
                  </Text>
                </If>
              </View>
            }
          >
            <Image
              testID={props.testID ? `${props.testID}-avatar` : undefined}
              src={avatarUrl}
              role="image"
              accessibilityLabel={`${channel.name} profile picture`}
              onError={() => avatarFailedUrl.set(avatarUrl)}
              style={{
                width: AVATAR_SIZE,
                height: AVATAR_SIZE,
                borderRadius: 999,
                objectFit: "cover",
                overflow: "hidden",
                borderWidth: 2,
                borderColor: t.tokens.elevated,
                backgroundColor: parseColorToRgba(t.tokens.accent_vivid, 0.14),
              }}
            />
          </If>
        </View>

        <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
          <Text
            style={{
              fontSize: 14,
              lineHeight: 18,
              fontWeight: channel.active ? "700" : "600",
              color: t.tokens.ink_active,
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            {channel.name}
          </Text>
          {handle ? (
            <Text
              style={{
                fontSize: 12,
                lineHeight: 16,
                fontWeight: "600",
                color: t.tokens.ink_middle,
                numberOfLines: 1,
                textOverflow: "ellipsis",
              }}
            >
              {handle}
            </Text>
          ) : null}
        </View>

        {isPending ? (
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
              flexShrink: 0,
              paddingLeft: 9,
              paddingRight: 9,
              paddingTop: 4,
              paddingBottom: 4,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: parseColorToRgba(t.tokens.accent_vivid, 0.28),
              backgroundColor: parseColorToRgba(t.tokens.accent_vivid, 0.14),
            }}
          >
            <PreetIcon name="refresh" size={12} color={t.tokens.accent_vivid} />
            <Text style={{ fontSize: 11, fontWeight: "600", color: t.tokens.accent_vivid }}>
              Switching…
            </Text>
          </View>
        ) : channel.active ? (
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
              flexShrink: 0,
              paddingLeft: 9,
              paddingRight: 9,
              paddingTop: 4,
              paddingBottom: 4,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: parseColorToRgba(t.tokens.accent_vivid, 0.35),
              backgroundColor: parseColorToRgba(t.tokens.accent_vivid, 0.18),
            }}
          >
            <PreetIcon name="check" size={12} color={t.tokens.accent_vivid} />
            <Text style={{ fontSize: 11, fontWeight: "700", color: t.tokens.accent_vivid }}>
              Active
            </Text>
          </View>
        ) : (
          <View
            style={{
              flexShrink: 0,
              paddingLeft: 10,
              paddingRight: 10,
              paddingTop: 4,
              paddingBottom: 4,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: t.tokens.border,
              backgroundColor: t.tokens.surface,
            }}
          >
            <Text style={{ fontSize: 11, fontWeight: "600", color: t.tokens.ink_near }}>
              Switch
            </Text>
          </View>
        )}
      </View>
    </View>
  );
}

export function ChannelSwitcher(props: ChannelSwitcherProps) {
  const t = props.theme;

  if (props.channels.length === 0) {
    return null;
  }

  return (
    <View testID={props.testID} style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingLeft: 2 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <PreetIcon name="users" size={14} color={t.tokens.ink_middle} />
          <Text style={{ fontSize: 13, fontWeight: "700", color: t.tokens.ink_active }}>
            Brand Accounts &amp; Channels
          </Text>
        </View>
        <Text style={{ fontSize: 11, color: t.tokens.ink_distant, fontVariant: ["tabular-nums"] }}>
          {props.channels.length} available
        </Text>
      </View>

      <View
        style={{
          borderRadius: 14,
          borderWidth: 1,
          borderColor: t.tokens.border,
          backgroundColor: t.tokens.elevated,
          overflow: "hidden",
        }}
      >
        {props.channels.map((channel, index) => (
          <ChannelRow
            t={t}
            channel={channel}
            isPending={props.pendingChannelId === channel.dataSyncId}
            isLast={index === props.channels.length - 1}
            disabled={Boolean(props.disabled || props.pendingChannelId !== null)}
            testID={props.testID ? `${props.testID}-item-${channel.dataSyncId}` : undefined}
            onSelect={props.onSelectChannel}
          />
        ))}
      </View>
    </View>
  );
}

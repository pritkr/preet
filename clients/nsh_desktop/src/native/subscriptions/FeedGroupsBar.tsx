// Preet desktop v1 — Subscription channel groups bar (NewPipe-style feed groups).
// Aeri airy translucent pills with semantic tokens only; no raw hex, >=44pt hit targets.

import { Scroll, Text, View, type KeyEvent } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import type { SubscriptionGroup } from "../../model/subscription_groups";
import { PreetIcon } from "../icons/PreetIcons";
import { getUnseenSummary, type SubscriptionsControllerState } from "./subscriptions_controller";

export interface FeedGroupsBarProps {
  readonly theme: ResolvedTheme;
  readonly groups?: readonly SubscriptionGroup[];
  readonly activeGroupId?: string | null;
  readonly unreadCounts?: Readonly<Record<string, number>>;
  readonly totalUnseen?: number;
  readonly controllerState?: SubscriptionsControllerState;
  readonly onSelectGroup: (groupId: string | null) => void;
  readonly onCreateGroup?: () => void;
  readonly onEditGroup?: (group: SubscriptionGroup) => void;
}

type Loose = Record<string, unknown>;

function asRecord(value: unknown): Loose {
  return value !== null && typeof value === "object" ? (value as Loose) : {};
}

function pickString(source: unknown, keys: readonly string[]): string {
  const rec = asRecord(source);
  for (const key of keys) {
    const value = rec[key];
    if (typeof value === "string" && value.trim().length > 0) return value.trim();
  }
  return "";
}

function pickNumber(source: unknown, keys: readonly string[]): number | null {
  const rec = asRecord(source);
  for (const key of keys) {
    const value = rec[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim().length > 0) {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return null;
}

function focusRing(t: ResolvedTheme) {
  return {
    outlineWidth: 2,
    outlineColor: t.tokens.focus,
    outlineStyle: "solid" as const,
    outlineOffset: 2,
  };
}

function onActivateKey(event: KeyEvent | undefined, action: () => void): void {
  const modifiers = event?.modifiers;
  if (modifiers?.control || modifiers?.alt || modifiers?.platform) return;
  const key = typeof event?.key === "string" ? event.key : "";
  if (key === "Enter" || key === " " || key === "Spacebar") action();
}

const singleLine = { numberOfLines: 1, textOverflow: "ellipsis" as const };

function normalizeCount(value: number | null | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

export function groupIdOf(group: SubscriptionGroup, index = 0): string {
  const id = pickString(group, ["id", "groupId", "group_id"]);
  return id.length > 0 ? id : `group-${index}`;
}

export function groupNameOf(group: SubscriptionGroup): string {
  return pickString(group, ["name", "title", "label"]) || "Group";
}

function groupUnread(group: SubscriptionGroup, unreadCounts?: Readonly<Record<string, number>>): number {
  const id = pickString(group, ["id", "groupId", "group_id"]);
  if (unreadCounts && id.length > 0) {
    const fromMap = unreadCounts[id];
    if (typeof fromMap === "number") return normalizeCount(fromMap);
  }
  if (unreadCounts === undefined) {
    return normalizeCount(pickNumber(group, ["unreadCount", "unseenCount", "unread"]));
  }
  return 0;
}

function totalUnread(groups: readonly SubscriptionGroup[], unreadCounts?: Readonly<Record<string, number>>): number {
  if (unreadCounts) {
    const explicit = unreadCounts["all"] ?? unreadCounts["__all__"] ?? unreadCounts["*"];
    if (typeof explicit === "number") return normalizeCount(explicit);
    let sum = 0;
    for (const [key, value] of Object.entries(unreadCounts)) {
      if (key === "all" || key === "__all__" || key === "*") continue;
      sum += normalizeCount(value);
    }
    return sum;
  }
  let sum = 0;
  for (const group of groups) sum += groupUnread(group);
  return sum;
}

function unreadBadgeText(count: number): string {
  return count > 99 ? "99+" : String(count);
}

interface GroupPillProps {
  readonly theme: ResolvedTheme;
  readonly testID: string;
  readonly label: string;
  readonly accessibilityLabel: string;
  readonly selected: boolean;
  readonly unread: number;
  readonly showDot: boolean;
  readonly onPress: () => void;
}

function GroupPill(props: GroupPillProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const selected = props.selected;
  const controlBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.05);
  const controlBorder = parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.09);
  const hoverBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.11 : 0.08);
  const pillStates = {
    hoverStyle: selected ? { opacity: 0.94 } : { backgroundColor: hoverBg },
    activeStyle: { opacity: 0.82 },
    focusVisibleStyle: focusRing(t),
  };
  return (
    <View
      role="button"
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ selected }}
      onPress={props.onPress}
      onKeyDown={(event) => onActivateKey(event, props.onPress)}
      {...pillStates}
      style={{
        minWidth: 44,
        minHeight: 44,
        paddingLeft: 14,
        paddingRight: 14,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: selected ? t.tokens.accent_vivid : controlBorder,
        backgroundColor: selected ? t.tokens.accent_vivid : controlBg,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 8,
        flexShrink: 0,
      }}
    >
      <If when={props.showDot}>
        <View
          style={{
            width: 8,
            height: 8,
            borderRadius: 999,
            backgroundColor: selected ? t.tokens.on_accent : t.tokens.accent_vivid,
            flexShrink: 0,
          }}
        />
      </If>
      <Text
        style={{
          fontSize: 14,
          lineHeight: 18,
          fontWeight: selected ? "700" : "600",
          color: selected ? t.tokens.on_accent : t.tokens.ink_near,
          ...singleLine,
        }}
      >
        {props.label}
      </Text>
      <If when={props.unread > 0}>
        <View
          style={{
            minWidth: 22,
            height: 22,
            paddingLeft: 6,
            paddingRight: 6,
            borderRadius: 999,
            backgroundColor: selected ? t.tokens.on_accent : t.tokens.accent_vivid,
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
          }}
        >
          <Text
            style={{
              fontSize: 12,
              lineHeight: 16,
              fontWeight: "700",
              color: selected ? t.tokens.accent_vivid : t.tokens.on_accent,
              fontVariant: ["tabular-nums"],
              ...singleLine,
            }}
          >
            {unreadBadgeText(props.unread)}
          </Text>
        </View>
      </If>
    </View>
  );
}

export function FeedGroupsBar(props: FeedGroupsBarProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const actionBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.05 : 0.04);
  const actionBorder = parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.09);
  const actionHoverBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.11 : 0.08);
  const controllerState = props.controllerState;
  const controllerUnseen = controllerState ? getUnseenSummary(controllerState) : null;
  const groups = Array.isArray(props.groups)
    ? props.groups
    : controllerState
      ? controllerState.groupsStore.groups
      : [];
  const rawActiveId =
    props.activeGroupId !== undefined ? props.activeGroupId : controllerState?.activeGroupId ?? null;
  const activeId = typeof rawActiveId === "string" ? rawActiveId : null;
  const allActive = activeId === null || activeId === "" || activeId === "all";
  const unreadCounts = props.unreadCounts ?? controllerUnseen?.byGroup;
  const allUnread =
    typeof props.totalUnseen === "number"
      ? normalizeCount(props.totalUnseen)
      : totalUnread(groups, unreadCounts);
  const activeGroupEntry = !allActive
    ? groups.find((group, index) => groupIdOf(group, index) === activeId) ?? null
    : null;

  const allAction = () => props.onSelectGroup(null);
  const newAction = () => props.onCreateGroup?.();

  return (
    <Scroll
      horizontal
      scrollbar={false}
      testID="feed-groups-bar"
      style={{ flexGrow: 0, flexShrink: 0, backgroundColor: "transparent" }}
    >
      <View
        role="toolbar"
        accessibilityLabel="Channel groups"
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingTop: 2,
          paddingBottom: 2,
          paddingRight: 4,
        }}
      >
        <GroupPill
          theme={t}
          testID="feed-group-all"
          label="All"
          accessibilityLabel={
            allUnread > 0 ? `All channels, ${allUnread} unread` : "All channels"
          }
          selected={allActive}
          unread={allUnread}
          showDot={allUnread > 0}
          onPress={allAction}
        />
        <Each of={groups} key={(group, index) => groupIdOf(group, index)}>
          {(group, index) => {
            const source = group();
            const id = groupIdOf(source, index());
            const name = groupNameOf(source);
            const unread = groupUnread(source, unreadCounts);
            const selected = !allActive && activeId === id;
            const select = () => props.onSelectGroup(id);
            return (
              <GroupPill
                theme={t}
                testID={`feed-group-${id}`}
                label={name}
                accessibilityLabel={unread > 0 ? `${name}, ${unread} unread` : name}
                selected={selected}
                unread={unread}
                showDot={unread > 0}
                onPress={select}
              />
            );
          }}
        </Each>
        <If when={Boolean(props.onCreateGroup)}>
          <View
            role="button"
            testID="feed-group-new"
            accessibilityLabel="New group"
            onPress={newAction}
            onKeyDown={(event) => onActivateKey(event, newAction)}
            hoverStyle={{ backgroundColor: actionHoverBg }}
            activeStyle={{ opacity: 0.82 }}
            focusVisibleStyle={focusRing(t)}
            style={{
              minWidth: 44,
              minHeight: 44,
              paddingLeft: 14,
              paddingRight: 14,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: actionBorder,
              backgroundColor: actionBg,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              flexShrink: 0,
            }}
          >
            <Text
              style={{
                fontSize: 14,
                lineHeight: 18,
                fontWeight: "700",
                color: t.tokens.accent_vivid,
                ...singleLine,
              }}
            >
              + New Group
            </Text>
          </View>
        </If>
        <If when={Boolean(activeGroupEntry && props.onEditGroup)}>
          <View
            role="button"
            testID="feed-group-edit-active"
            accessibilityLabel={`Edit ${activeGroupEntry ? groupNameOf(activeGroupEntry) : "group"}`}
            onPress={() => {
              if (activeGroupEntry) props.onEditGroup?.(activeGroupEntry);
            }}
            onKeyDown={(event) =>
              onActivateKey(event, () => {
                if (activeGroupEntry) props.onEditGroup?.(activeGroupEntry);
              })
            }
            hoverStyle={{ backgroundColor: actionHoverBg }}
            activeStyle={{ opacity: 0.82 }}
            focusVisibleStyle={focusRing(t)}
            style={{
              minWidth: 44,
              minHeight: 44,
              paddingLeft: 14,
              paddingRight: 14,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: actionBorder,
              backgroundColor: actionBg,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              flexShrink: 0,
            }}
          >
            <PreetIcon name="sliders" size={14} color={t.tokens.ink_near} />
            <Text
              style={{
                fontSize: 14,
                lineHeight: 18,
                fontWeight: "600",
                color: t.tokens.ink_near,
                ...singleLine,
              }}
            >
              Edit group
            </Text>
          </View>
        </If>
      </View>
    </Scroll>
  );
}

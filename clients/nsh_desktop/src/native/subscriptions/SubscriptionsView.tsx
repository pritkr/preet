// Preet desktop v1 — Subscriptions chronological feed with channel group filter bar.
// Solid semantic-token surfaces only; no raw color literals, no frosted materials, >=44pt interactive targets.

import { Image, Scroll, Text, View, computed, signal, type KeyEvent } from "nsh";
import { Input } from "nsh/base";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import type { SubscriptionFeedItem, SubscriptionGroup } from "../../model/subscription_groups";
import { PreetIcon, type PreetIconName } from "../icons/PreetIcons";
import { FeedGroupsBar } from "./FeedGroupsBar";
import {
  exportNewPipeSubscriptionsJson,
  exportSubscriptionsJson,
  exportSubscriptionsOpml,
  type SubscriptionEntry,
  type SubscriptionFormat,
} from "./opml_io";
import {
  applySubscriptionsImport,
  getUnseenSummary,
  getVisibleFeedItems,
  markAllRead,
  markGroupRead,
  markVideoRead,
  previewSubscriptionsImport,
  selectActiveGroup,
  type ImportMergePreview,
  type SubscriptionsControllerState,
} from "./subscriptions_controller";

export type SubscriptionExportFormat = "opml" | "preet_json" | "newpipe_json";

export interface SubscriptionsViewProps {
  readonly theme: ResolvedTheme;
  readonly items?: readonly SubscriptionFeedItem[];
  readonly groups?: readonly SubscriptionGroup[];
  readonly activeGroupId?: string | null;
  readonly unreadCounts?: Readonly<Record<string, number>>;
  readonly unseenCount?: number;
  readonly subscriptions?: readonly SubscriptionEntry[];
  readonly controllerState?: SubscriptionsControllerState;
  readonly onControllerStateChange?: (next: SubscriptionsControllerState) => void;
  readonly loading?: boolean;
  readonly error?: string | null;
  readonly source?: "innertube" | "rss" | "empty";
  readonly authenticated?: boolean;
  readonly offline?: boolean;
  readonly onSignIn?: () => void;
  readonly importPreview?: ImportMergePreview | null;
  readonly importPreviewText?: string;
  readonly importPreviewOpen?: boolean;
  readonly exportPreviewFormat?: SubscriptionExportFormat | null;
  readonly onSelectGroup: (groupId: string | null) => void;
  readonly onRefresh?: () => void;
  readonly onMarkAllSeen?: () => void;
  readonly onMarkItemSeen?: (videoId: string) => void;
  readonly onOpenItem: (item: SubscriptionFeedItem) => void;
  readonly onOpenChannel?: (channelId: string, channelTitle: string) => void;
  readonly onCreateGroup?: () => void;
  readonly onEditGroup?: (group: SubscriptionGroup) => void;
  readonly onImportOpml?: () => void;
  readonly onExportOpml?: () => void;
  readonly onApplyImport?: (
    next: SubscriptionsControllerState,
    preview: Extract<ImportMergePreview, { readonly ok: true }>,
  ) => void;
  readonly onCancelImportPreview?: () => void;
  readonly onCloseExportPreview?: () => void;
  readonly onLoadMore?: () => void;
  readonly hasMore?: boolean;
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

function pickBoolean(source: unknown, keys: readonly string[]): boolean | null {
  const rec = asRecord(source);
  for (const key of keys) {
    const value = rec[key];
    if (typeof value === "boolean") return value;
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

function glassSurface(t: ResolvedTheme) {
  const isDark = t.polarity === "dark";
  return {
    bg: parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.05),
    hoverBg: parseColorToRgba(t.tokens.ink_active, isDark ? 0.11 : 0.08),
    subtleBg: parseColorToRgba(t.tokens.ink_active, isDark ? 0.04 : 0.03),
    border: parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.08),
  };
}

function onActivateKey(event: KeyEvent | undefined, action: () => void): void {
  const modifiers = event?.modifiers;
  if (modifiers?.control || modifiers?.alt || modifiers?.platform) return;
  const key = typeof event?.key === "string" ? event.key : "";
  if (key === "Enter" || key === " " || key === "Spacebar") action();
}

const singleLine = { numberOfLines: 1, textOverflow: "ellipsis" as const };
const twoLine = { numberOfLines: 2, textOverflow: "ellipsis" as const };
const SKELETON_ROWS: readonly number[] = [0, 1, 2, 3, 4];

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "";
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, "0");
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${ss}`;
  return `${m}:${ss}`;
}

function compactNumber(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "";
  const trim = (n: number): string => (n >= 100 ? String(Math.round(n)) : String(Math.round(n * 10) / 10));
  if (value < 1000) return String(Math.floor(value));
  if (value < 1_000_000) return `${trim(value / 1000)}K`;
  if (value < 1_000_000_000) return `${trim(value / 1_000_000)}M`;
  return `${trim(value / 1_000_000_000)}B`;
}

function relativeTimeFrom(value: unknown): string {
  let ms = 0;
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    ms = value < 1e12 ? value * 1000 : value;
  } else if (typeof value === "string" && value.trim().length > 0) {
    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric > 0) {
      ms = numeric < 1e12 ? numeric * 1000 : numeric;
    } else {
      ms = Date.parse(value);
    }
  }
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return "just now";
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.floor(hr / 24);
  if (day < 7) return `${day}d ago`;
  if (day < 30) return `${Math.floor(day / 7)}w ago`;
  if (day < 365) return `${Math.floor(day / 30)}mo ago`;
  return `${Math.floor(day / 365)}y ago`;
}

interface FeedRowModel {
  readonly id: string;
  readonly source: SubscriptionFeedItem;
  readonly title: string;
  readonly channelId: string;
  readonly channelTitle: string;
  readonly thumbnailUrl: string;
  readonly badge: string;
  readonly badgeKind: "live" | "short" | "duration" | "none";
  readonly metaText: string;
  readonly seen: boolean;
}

function normalizeFeedItem(item: SubscriptionFeedItem, index: number): FeedRowModel {
  const rec = asRecord(item);
  const nestedChannel = asRecord(rec["channel"]);
  const rawId = pickString(item, ["videoId", "video_id", "videoID", "id"]);
  const title = pickString(item, ["title", "name"]) || "Untitled";
  const channelId =
    pickString(item, ["channelId", "channel_id", "channelID", "authorId"]) ||
    pickString(nestedChannel, ["channelId", "channel_id", "id"]);
  const channelTitle =
    pickString(item, ["channelTitle", "channelName", "channel_title", "authorTitle", "author"]) ||
    pickString(nestedChannel, ["title", "name", "channelTitle"]);
  const thumbnailUrl = pickString(item, [
    "thumbnailUrl",
    "thumbnail_url",
    "thumbnail",
    "thumbUrl",
    "thumb",
    "imageUrl",
  ]);
  const kindText = pickString(item, ["kind", "type", "videoKind", "mediaKind"]).toLowerCase();
  const badgeText = pickString(item, ["badgeText", "badge"]).toUpperCase();
  const isLive =
    kindText === "live" ||
    kindText === "livestream" ||
    kindText === "stream" ||
    pickBoolean(item, ["isLive", "live"]) === true ||
    badgeText.includes("LIVE");
  const isShort =
    !isLive &&
    (kindText === "short" ||
      kindText === "shorts" ||
      pickBoolean(item, ["isShort", "short"]) === true ||
      badgeText === "SHORT" ||
      badgeText === "SHORTS");
  const durationLabel = pickString(item, ["durationText", "duration_text", "durationLabel", "lengthText"]);
  const durationMs = pickNumber(item, ["durationMs", "duration_ms"]);
  const durationSeconds =
    durationMs !== null
      ? durationMs / 1000
      : pickNumber(item, [
          "durationSeconds",
          "duration_seconds",
          "durationSec",
          "duration",
          "lengthSeconds",
          "length",
        ]);
  const duration = durationLabel || formatDuration(durationSeconds ?? 0);

  let badge = "";
  let badgeKind: FeedRowModel["badgeKind"] = "none";
  if (isLive) {
    badge = "LIVE";
    badgeKind = "live";
  } else if (isShort) {
    badge = "SHORT";
    badgeKind = "short";
  } else if (duration.length > 0) {
    badge = duration;
    badgeKind = "duration";
  }

  const dateText =
    pickString(item, [
      "publishedText",
      "publishedTimeText",
      "published_time_text",
      "relativeTimeText",
      "relativeTime",
      "uploadDateText",
      "dateText",
    ]) ||
    relativeTimeFrom(
      rec["publishedAtMs"] ??
        rec["publishedAt"] ??
        rec["published_at"] ??
        rec["timestamp"] ??
        rec["date"] ??
        rec["published"],
    );
  const viewsText =
    pickString(item, ["viewCountText", "view_count_text", "viewsText", "viewCountLabel"]) ||
    compactNumber(pickNumber(item, ["viewCount", "view_count", "views"]) ?? 0);
  const metaText = [dateText, viewsText].filter((part) => part.length > 0).join(" · ");
  const seen = pickBoolean(item, ["seen", "isSeen", "watched", "isWatched"]) === true;

  return {
    id: rawId.length > 0 ? rawId : `feed-item-${index}`,
    source: item,
    title,
    channelId,
    channelTitle,
    thumbnailUrl,
    badge,
    badgeKind,
    metaText,
    seen,
  };
}

function ActionButton(props: {
  readonly theme: ResolvedTheme;
  readonly testID: string;
  readonly label: string;
  readonly icon: PreetIconName;
  readonly primary?: boolean;
  readonly onPress: () => void;
}) {
  const t = props.theme;
  const g = glassSurface(t);
  const fg = props.primary ? t.tokens.on_accent : t.tokens.ink_near;
  return (
    <View
      role="button"
      testID={props.testID}
      accessibilityLabel={props.label}
      onPress={props.onPress}
      onKeyDown={(event) => onActivateKey(event, props.onPress)}
      hoverStyle={props.primary ? { opacity: 0.92 } : { backgroundColor: g.hoverBg }}
      activeStyle={{ opacity: 0.82 }}
      focusVisibleStyle={focusRing(t)}
      style={{
        minWidth: 44,
        minHeight: 44,
        paddingLeft: 14,
        paddingRight: 14,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: props.primary ? t.tokens.accent_vivid : g.border,
        backgroundColor: props.primary ? t.tokens.accent_vivid : g.bg,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        flexShrink: 0,
      }}
    >
      <PreetIcon name={props.icon} size={14} color={fg} />
      <Text
        style={{
          fontSize: 13,
          lineHeight: 18,
          fontWeight: "700",
          color: fg,
          ...singleLine,
        }}
      >
        {props.label}
      </Text>
    </View>
  );
}

function FeedSkeleton(props: { readonly theme: ResolvedTheme }) {
  const t = props.theme;
  const g = glassSurface(t);
  return (
    <View
      role="status"
      testID="subscriptions-skeleton"
      accessibilityLabel="Loading subscriptions"
      style={{ gap: 10 }}
    >
      <Each of={SKELETON_ROWS} key={(n) => String(n)}>
        {(n) => (
          <View
            style={{
              gap: 8,
              padding: 10,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: g.border,
              backgroundColor: g.bg,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 12 }}>
              <View
                style={{
                  width: 160,
                  height: 90,
                  borderRadius: 10,
                  backgroundColor: g.hoverBg,
                  flexShrink: 0,
                }}
              />
              <View style={{ flex: 1, minWidth: 0, gap: 8, paddingTop: 4 }}>
                <View style={{ height: 15, borderRadius: 4, backgroundColor: g.hoverBg, width: "88%" }} />
                <View style={{ height: 14, borderRadius: 4, backgroundColor: g.hoverBg, width: "62%" }} />
                <View style={{ height: 11, borderRadius: 4, backgroundColor: g.hoverBg, width: "42%" }} />
              </View>
            </View>
            <View
              style={{
                height: 32,
                width: 112,
                borderRadius: 999,
                backgroundColor: g.hoverBg,
              }}
            />
          </View>
        )}
      </Each>
    </View>
  );
}

function FeedRow(props: {
  readonly theme: ResolvedTheme;
  readonly item: FeedRowModel;
  readonly onOpen: () => void;
  readonly onOpenChannel?: () => void;
}) {
  const t = props.theme;
  const g = glassSurface(t);
  const item = props.item;
  const titleColor = item.seen ? t.tokens.ink_near : t.tokens.ink_active;
  const titleWeight = item.seen ? "500" : "700";
  const badgeBg =
    item.badgeKind === "live"
      ? t.tokens.accent_vivid
      : item.badgeKind === "short"
        ? g.hoverBg
        : parseColorToRgba(t.tokens.foundation, 0.78);
  const badgeFg = item.badgeKind === "live" ? t.tokens.on_accent : t.tokens.ink_active;
  const channelChipStyle = {
    minHeight: 44,
    paddingLeft: 12,
    paddingRight: 12,
    paddingTop: 6,
    paddingBottom: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: g.border,
    backgroundColor: g.bg,
    flexDirection: "row" as const,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    gap: 6,
  };

  return (
    <View
      testID={`feed-row-${item.id}`}
      style={{
        borderRadius: 12,
        borderWidth: 1,
        borderColor: g.border,
        backgroundColor: g.bg,
        padding: 10,
        gap: 8,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 12 }}>
        <View
          role="button"
          testID={`feed-thumb-${item.id}`}
          accessibilityLabel={`Open ${item.title}`}
          onPress={props.onOpen}
          onKeyDown={(event) => onActivateKey(event, props.onOpen)}
          hoverStyle={{ opacity: 0.94 }}
          activeStyle={{ opacity: 0.84 }}
          focusVisibleStyle={focusRing(t)}
          style={{
            width: 160,
            height: 90,
            borderRadius: 10,
            backgroundColor: g.subtleBg,
            overflow: "hidden",
            flexShrink: 0,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <If
            when={item.thumbnailUrl.length > 0}
            else={<PreetIcon name="video" size={22} color={t.tokens.ink_distant} />}
          >
            <Image
              src={item.thumbnailUrl}
              accessibilityLabel={item.title}
              style={{ width: "100%", height: "100%", objectFit: "cover" }}
            />
          </If>
          <If when={item.badge.length > 0}>
            <View
              style={{
                position: "absolute",
                right: 6,
                bottom: 6,
                paddingLeft: 6,
                paddingRight: 6,
                paddingTop: 2,
                paddingBottom: 2,
                borderRadius: 5,
                borderWidth: item.badgeKind === "live" ? 0 : 1,
                borderColor: t.tokens.border,
                backgroundColor: badgeBg,
              }}
            >
              <Text
                style={{
                  fontSize: 11,
                  lineHeight: 14,
                  fontWeight: "700",
                  letterSpacing: 0.4,
                  color: badgeFg,
                  ...singleLine,
                }}
              >
                {item.badge}
              </Text>
            </View>
          </If>
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
          <View
            role="button"
            testID={`feed-open-${item.id}`}
            accessibilityLabel={item.seen ? `Open ${item.title}` : `Open ${item.title}, unseen`}
            onPress={props.onOpen}
            onKeyDown={(event) => onActivateKey(event, props.onOpen)}
            hoverStyle={{ opacity: 0.9 }}
            activeStyle={{ opacity: 0.8 }}
            focusVisibleStyle={focusRing(t)}
            style={{
              minHeight: 44,
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
            }}
          >
            <If when={!item.seen}>
              <View
                testID={`feed-unseen-${item.id}`}
                accessibilityLabel="Unseen upload"
                style={{
                  minHeight: 18,
                  paddingLeft: 6,
                  paddingRight: 6,
                  borderRadius: 999,
                  backgroundColor: t.tokens.accent_vivid,
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <Text
                  style={{
                    fontSize: 10,
                    lineHeight: 13,
                    fontWeight: "700",
                    letterSpacing: 0.4,
                    color: t.tokens.on_accent,
                    ...singleLine,
                  }}
                >
                  NEW
                </Text>
              </View>
            </If>
            <Text
              style={{
                flex: 1,
                minWidth: 0,
                fontSize: 15,
                lineHeight: 20,
                fontWeight: titleWeight,
                color: titleColor,
                ...twoLine,
              }}
            >
              {item.title}
            </Text>
          </View>
          <If when={item.metaText.length > 0}>
            <Text
              style={{
                fontSize: 12,
                lineHeight: 16,
                fontWeight: "500",
                color: t.tokens.ink_distant,
                fontVariant: ["tabular-nums"],
                ...singleLine,
              }}
            >
              {item.metaText}
            </Text>
          </If>
        </View>
      </View>
      <If when={item.channelTitle.length > 0}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <If
            when={Boolean(props.onOpenChannel)}
            else={
              <View style={channelChipStyle}>
                <Text
                  style={{
                    fontSize: 12,
                    lineHeight: 16,
                    fontWeight: "600",
                    color: t.tokens.ink_near,
                    ...singleLine,
                  }}
                >
                  {item.channelTitle}
                </Text>
              </View>
            }
          >
            <View
              role="button"
              testID={`feed-channel-${item.id}`}
              accessibilityLabel={`Open channel ${item.channelTitle}`}
              hitSlop={8}
              onPress={() => props.onOpenChannel?.()}
              onKeyDown={(event) => onActivateKey(event, () => props.onOpenChannel?.())}
              hoverStyle={{ opacity: 0.9 }}
              activeStyle={{ opacity: 0.8 }}
              focusVisibleStyle={focusRing(t)}
              style={channelChipStyle}
            >
              <Text
                style={{
                  fontSize: 12,
                  lineHeight: 16,
                  fontWeight: "600",
                  color: t.tokens.ink_near,
                  ...singleLine,
                }}
              >
                {item.channelTitle}
              </Text>
            </View>
          </If>
        </View>
      </If>
    </View>
  );
}

const FORMAT_LABELS: Readonly<Record<SubscriptionFormat, string>> = {
  opml: "OPML",
  newpipe_json: "NewPipe JSON",
  takeout_json: "Takeout JSON",
  preet_json: "Preet JSON",
};

const EXPORT_FORMATS: readonly { readonly id: SubscriptionExportFormat; readonly label: string }[] = [
  { id: "opml", label: "OPML" },
  { id: "preet_json", label: "Preet JSON" },
  { id: "newpipe_json", label: "NewPipe JSON" },
];

function buildExportPreview(
  subscriptions: readonly SubscriptionEntry[],
  format: SubscriptionExportFormat,
): string {
  if (format === "preet_json") return exportSubscriptionsJson(subscriptions);
  if (format === "newpipe_json") return exportNewPipeSubscriptionsJson(subscriptions);
  return exportSubscriptionsOpml(subscriptions);
}

function previewDetailText(preview: Extract<ImportMergePreview, { readonly ok: true }>): string {
  const parts = [FORMAT_LABELS[preview.format], preview.summary];
  if (preview.duplicates > 0) {
    parts.push(`${preview.duplicates} duplicate${preview.duplicates === 1 ? "" : "s"}`);
  }
  if (preview.skipped > 0) {
    parts.push(`${preview.skipped} skipped`);
  }
  if (preview.truncated) {
    parts.push("truncated to limit");
  }
  return parts.join(" · ");
}

export function SubscriptionsView(props: SubscriptionsViewProps) {
  const t = props.theme;
  const g = glassSurface(t);
  const controllerState = props.controllerState;
  const unseenSummary = controllerState ? getUnseenSummary(controllerState) : null;
  const items = controllerState
    ? getVisibleFeedItems(controllerState)
    : Array.isArray(props.items)
      ? props.items
      : [];
  const groups = controllerState
    ? controllerState.groupsStore.groups
    : Array.isArray(props.groups)
      ? props.groups
      : [];
  const activeGroupId = controllerState
    ? controllerState.activeGroupId
    : props.activeGroupId ?? null;
  const unreadCounts = props.unreadCounts ?? unseenSummary?.byGroup;
  const subscriptions = props.subscriptions ?? controllerState?.subscriptions ?? [];
  const rows = items.map((item, index) => normalizeFeedItem(item, index));
  const hasItems = rows.length > 0;
  const totalUnseen =
    typeof props.unseenCount === "number" && Number.isFinite(props.unseenCount)
      ? Math.max(0, Math.floor(props.unseenCount))
      : unseenSummary
        ? unseenSummary.totalUnseen
        : rows.filter((row) => !row.seen).length;
  const activeUnseen = unseenSummary ? unseenSummary.activeGroupUnseen : totalUnseen;
  const unseenBadgeText = totalUnseen > 99 ? "99+" : String(totalUnseen);
  const loading = props.loading === true;
  const offline = props.offline === true;
  const signedOut = props.authenticated === false;
  const canImportOpml = Boolean(
    props.onImportOpml || props.onApplyImport || props.onControllerStateChange,
  );
  const errorText = typeof props.error === "string" && props.error.trim().length > 0 ? props.error.trim() : null;
  const sourceLabel =
    props.source === "innertube" ? "Synced" : props.source === "rss" ? "RSS Feed" : null;
  const activeGroup = Boolean(activeGroupId && activeGroupId !== "all");

  const emptyTitle = activeGroup
    ? "No uploads in this group"
    : offline
      ? "You're offline"
      : signedOut
        ? "Sign in or import OPML"
        : "No subscriptions yet";
  const emptyBody = activeGroup
    ? "Try another channel group or refresh your feed."
    : offline
      ? "Reconnect to sync new uploads, or import an OPML backup to browse channels locally."
      : signedOut
        ? "Sign in to sync your YouTube subscriptions, or import an OPML, NewPipe, or Takeout backup."
        : "New uploads from your channels will appear here. Import an OPML backup to get started right away.";

  const localImportOpen = signal(false);
  const localImportDraft = signal(props.importPreviewText ?? "");
  const localExportFormat = signal<SubscriptionExportFormat | null>(null);

  const importOpen = computed<boolean>(() => props.importPreviewOpen ?? localImportOpen());
  const importDraft = computed<string>(() =>
    props.importPreviewText !== undefined && !localImportOpen()
      ? props.importPreviewText
      : localImportDraft(),
  );
  const computedImportPreview = computed<ImportMergePreview | null>(() => {
    if (props.importPreview !== undefined) return props.importPreview;
    const text = importDraft().trim();
    if (text.length === 0) return null;
    return previewSubscriptionsImport(subscriptions, text);
  });
  const importErrorText = computed<string>(() => {
    const p = computedImportPreview();
    return p && !p.ok ? p.error : "";
  });
  const importSummaryText = computed<string>(() => {
    const p = computedImportPreview();
    return p && p.ok ? previewDetailText(p) : "";
  });
  const canApplyImport = computed<boolean>(() => {
    const p = computedImportPreview();
    return Boolean(p && p.ok && p.added.length > 0);
  });

  const activeExportFormat = computed<SubscriptionExportFormat | null>(
    () => props.exportPreviewFormat ?? localExportFormat(),
  );
  const exportPreviewText = computed<string>(() => {
    const fmt = activeExportFormat();
    if (!fmt) return "";
    return buildExportPreview(subscriptions, fmt);
  });

  const refresh = () => props.onRefresh?.();
  const selectGroup = (groupId: string | null) => {
    if (controllerState && props.onControllerStateChange) {
      props.onControllerStateChange(selectActiveGroup(controllerState, groupId));
    }
    props.onSelectGroup(groupId);
  };
  const markAllSeen = () => {
    if (controllerState && props.onControllerStateChange) {
      const next = activeGroup
        ? markGroupRead(controllerState, activeGroupId)
        : markAllRead(controllerState);
      props.onControllerStateChange(next);
    }
    props.onMarkAllSeen?.();
  };
  const openItem = (row: FeedRowModel) => {
    const rawId = pickString(row.source, ["videoId", "video_id", "videoID", "id"]);
    if (rawId.length > 0) {
      if (controllerState && props.onControllerStateChange) {
        props.onControllerStateChange(markVideoRead(controllerState, rawId));
      }
      props.onMarkItemSeen?.(rawId);
    }
    props.onOpenItem(row.source);
  };
  const toggleImportPreview = () => {
    localExportFormat.set(null);
    const nextOpen = !importOpen();
    localImportOpen.set(nextOpen);
    props.onImportOpml?.();
  };
  const cancelImportPreview = () => {
    localImportOpen.set(false);
    localImportDraft.set("");
    props.onCancelImportPreview?.();
  };
  const applyImport = () => {
    const preview = computedImportPreview();
    if (!preview || !preview.ok) return;
    if (controllerState) {
      const applied = applySubscriptionsImport(controllerState, importDraft());
      if (applied.ok) {
        props.onControllerStateChange?.(applied.state);
        props.onApplyImport?.(applied.state, applied.preview);
      }
    }
    localImportOpen.set(false);
    localImportDraft.set("");
  };
  const toggleExportPreview = () => {
    localImportOpen.set(false);
    const current = localExportFormat();
    localExportFormat.set(current ? null : "opml");
    props.onExportOpml?.();
  };
  const closeExportPreview = () => {
    localExportFormat.set(null);
    props.onCloseExportPreview?.();
  };
  const loadMore = () => props.onLoadMore?.();

  return (
    <Scroll testID="subscriptions-view" style={{ flex: 1, backgroundColor: "transparent" }}>
      <View
        style={{
          paddingLeft: 20,
          paddingRight: 20,
          paddingTop: 16,
          paddingBottom: 188,
          gap: 14,
        }}
      >
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
          <Text
            role="header"
            style={{
              fontSize: 32,
              lineHeight: 38,
              fontWeight: "800",
              letterSpacing: -0.6,
              color: t.tokens.ink_active,
            }}
          >
            Subscriptions
          </Text>
          <If when={totalUnseen > 0}>
            <View
              testID="subscriptions-unseen-badge"
              accessibilityLabel={`${totalUnseen} unseen upload${totalUnseen === 1 ? "" : "s"}`}
              style={{
                minHeight: 24,
                paddingLeft: 10,
                paddingRight: 10,
                borderRadius: 999,
                backgroundColor: t.tokens.accent_vivid,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: 6,
                flexShrink: 0,
              }}
            >
              <View
                accessible={false}
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: 999,
                  backgroundColor: t.tokens.on_accent,
                }}
              />
              <Text
                style={{
                  fontSize: 12,
                  lineHeight: 16,
                  fontWeight: "700",
                  color: t.tokens.on_accent,
                  fontVariant: ["tabular-nums"],
                  ...singleLine,
                }}
              >
                {`${unseenBadgeText} unseen`}
              </Text>
            </View>
          </If>
          <If when={sourceLabel !== null}>
            <View
              testID="subscriptions-source-badge"
              style={{
                minHeight: 24,
                paddingLeft: 10,
                paddingRight: 10,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: g.border,
                backgroundColor: g.bg,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: 6,
              }}
            >
              <View
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: 999,
                  backgroundColor:
                    props.source === "innertube" ? t.tokens.status_ok : t.tokens.accent_vivid,
                }}
              />
              <Text
                style={{
                  fontSize: 12,
                  lineHeight: 16,
                  fontWeight: "700",
                  color: t.tokens.ink_near,
                  ...singleLine,
                }}
              >
                {sourceLabel ?? ""}
              </Text>
            </View>
          </If>
        </View>

        <If
          when={Boolean(
            props.onRefresh ||
              props.onMarkAllSeen ||
              props.onControllerStateChange ||
              props.onImportOpml ||
              props.onExportOpml,
          )}
        >
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <If when={Boolean(props.onRefresh)}>
              <ActionButton
                theme={t}
                testID="subscriptions-refresh"
                label="Refresh"
                icon="refresh"
                primary
                onPress={refresh}
              />
            </If>
            <If when={Boolean(props.onMarkAllSeen || props.onControllerStateChange)}>
              <ActionButton
                theme={t}
                testID="subscriptions-mark-all-seen"
                label={
                  activeGroup && activeUnseen > 0
                    ? `Mark group read (${activeUnseen})`
                    : totalUnseen > 0
                      ? `Mark all read (${totalUnseen})`
                      : "Mark all read"
                }
                icon="check"
                onPress={markAllSeen}
              />
            </If>
            <If when={Boolean(props.onImportOpml || props.onApplyImport || props.onControllerStateChange)}>
              <ActionButton
                theme={t}
                testID="subscriptions-import-opml"
                label="Import OPML"
                icon="corner_down_left"
                onPress={toggleImportPreview}
              />
            </If>
            <If when={Boolean(props.onExportOpml || subscriptions.length > 0)}>
              <ActionButton
                theme={t}
                testID="subscriptions-export-opml"
                label="Export OPML"
                icon="share"
                onPress={toggleExportPreview}
              />
            </If>
          </View>
        </If>

        <If when={importOpen()}>
          <View
            testID="subscriptions-import-preview"
            style={{
              gap: 10,
              padding: 12,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: g.border,
              backgroundColor: g.bg,
            }}
          >
            <Text
              role="header"
              style={{
                fontSize: 15,
                lineHeight: 20,
                fontWeight: "700",
                color: t.tokens.ink_active,
              }}
            >
              Import subscriptions preview
            </Text>
            <Input
              testID="subscriptions-import-input"
              value={importDraft()}
              placeholder="Paste OPML, NewPipe JSON, Takeout JSON, or Preet JSON..."
              accessibilityLabel="Paste OPML or JSON subscriptions"
              onChange={(event) => localImportDraft.set(event.value)}
              style={{
                minHeight: 44,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: g.border,
                backgroundColor: g.subtleBg,
                color: t.tokens.ink_active,
                placeholderColor: t.tokens.ink_distant,
                paddingLeft: 12,
                paddingRight: 12,
                fontSize: 13,
              }}
            />
            <If when={importErrorText().length > 0}>
              <Text
                role="alert"
                testID="subscriptions-import-error"
                style={{
                  fontSize: 13,
                  lineHeight: 18,
                  fontWeight: "600",
                  color: t.tokens.destructive,
                }}
              >
                {importErrorText()}
              </Text>
            </If>
            <If when={importSummaryText().length > 0}>
              <Text
                role="status"
                testID="subscriptions-import-summary"
                style={{
                  fontSize: 13,
                  lineHeight: 18,
                  fontWeight: "600",
                  color: t.tokens.ink_near,
                  fontVariant: ["tabular-nums"],
                }}
              >
                {importSummaryText()}
              </Text>
            </If>
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
              <If when={canApplyImport()}>
                <ActionButton
                  theme={t}
                  testID="subscriptions-import-apply"
                  label="Apply import"
                  icon="check"
                  primary
                  onPress={applyImport}
                />
              </If>
              <ActionButton
                theme={t}
                testID="subscriptions-import-cancel"
                label="Cancel"
                icon="close"
                onPress={cancelImportPreview}
              />
            </View>
          </View>
        </If>

        <If when={activeExportFormat() !== null}>
          <View
            testID="subscriptions-export-preview"
            style={{
              gap: 10,
              padding: 12,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: g.border,
              backgroundColor: g.bg,
            }}
          >
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
              <Text
                role="header"
                style={{
                  fontSize: 15,
                  lineHeight: 20,
                  fontWeight: "700",
                  color: t.tokens.ink_active,
                }}
              >
                Export preview
              </Text>
              <Text
                style={{
                  fontSize: 12,
                  lineHeight: 16,
                  fontWeight: "600",
                  color: t.tokens.ink_distant,
                  fontVariant: ["tabular-nums"],
                }}
              >
                {`${subscriptions.length} channel${subscriptions.length === 1 ? "" : "s"}`}
              </Text>
            </View>
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
              <Each of={EXPORT_FORMATS} key={(fmt) => fmt.id}>
                {(fmt) => {
                  const selected = (): boolean => activeExportFormat() === fmt().id;
                  return (
                    <View
                      role="button"
                      testID={`subscriptions-export-format-${fmt().id}`}
                      accessibilityLabel={`Preview export as ${fmt().label}`}
                      accessibilityState={{ selected: selected() }}
                      onPress={() => localExportFormat.set(fmt().id)}
                      onKeyDown={(event) => onActivateKey(event, () => localExportFormat.set(fmt().id))}
                      hoverStyle={{ opacity: 0.92 }}
                      activeStyle={{ opacity: 0.82 }}
                      focusVisibleStyle={focusRing(t)}
                      style={{
                        minHeight: 44,
                        paddingLeft: 14,
                        paddingRight: 14,
                        borderRadius: 999,
                        borderWidth: 1,
                        borderColor: selected() ? t.tokens.accent_vivid : g.border,
                        backgroundColor: selected() ? t.tokens.accent_vivid : g.bg,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 13,
                          lineHeight: 18,
                          fontWeight: "700",
                          color: selected() ? t.tokens.on_accent : t.tokens.ink_near,
                          ...singleLine,
                        }}
                      >
                        {fmt().label}
                      </Text>
                    </View>
                  );
                }}
              </Each>
            </View>
            <View
              style={{
                maxHeight: 160,
                padding: 10,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: g.border,
                backgroundColor: g.subtleBg,
                overflow: "hidden",
              }}
            >
              <Text
                testID="subscriptions-export-output"
                style={{
                  fontSize: 12,
                  lineHeight: 17,
                  fontWeight: "500",
                  color: t.tokens.ink_near,
                  numberOfLines: 8,
                  textOverflow: "ellipsis",
                }}
              >
                {exportPreviewText()}
              </Text>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <ActionButton
                theme={t}
                testID="subscriptions-export-close"
                label="Close preview"
                icon="close"
                onPress={closeExportPreview}
              />
            </View>
          </View>
        </If>

        <FeedGroupsBar
          theme={t}
          groups={groups}
          activeGroupId={activeGroupId}
          unreadCounts={unreadCounts}
          totalUnseen={totalUnseen}
          controllerState={controllerState}
          onSelectGroup={selectGroup}
          onCreateGroup={props.onCreateGroup}
          onEditGroup={props.onEditGroup}
        />

        <If when={offline}>
          <View
            role="status"
            testID="subscriptions-offline-banner"
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              alignItems: "center",
              gap: 12,
              padding: 12,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: g.border,
              backgroundColor: g.bg,
            }}
          >
            <PreetIcon name="alert_circle" size={18} color={t.tokens.accent_vivid} />
            <Text
              style={{
                flex: 1,
                minWidth: 180,
                fontSize: 13,
                lineHeight: 18,
                fontWeight: "600",
                color: t.tokens.ink_near,
              }}
            >
              Offline mode — showing saved subscriptions and cached uploads.
            </Text>
            <If when={Boolean(props.onRefresh)}>
              <ActionButton
                theme={t}
                testID="subscriptions-offline-retry"
                label="Retry"
                icon="refresh"
                onPress={refresh}
              />
            </If>
          </View>
        </If>

        <If when={signedOut && hasItems}>
          <View
            role="status"
            testID="subscriptions-signed-out-banner"
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              alignItems: "center",
              gap: 12,
              padding: 12,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: g.border,
              backgroundColor: g.bg,
            }}
          >
            <PreetIcon name="user" size={18} color={t.tokens.accent_vivid} />
            <Text
              style={{
                flex: 1,
                minWidth: 180,
                fontSize: 13,
                lineHeight: 18,
                fontWeight: "600",
                color: t.tokens.ink_near,
              }}
            >
              Signed out — showing local subscriptions. Sign in to sync with YouTube.
            </Text>
            <If when={Boolean(props.onSignIn)}>
              <ActionButton
                theme={t}
                testID="subscriptions-banner-sign-in"
                label="Sign in"
                icon="log_in"
                primary
                onPress={() => props.onSignIn?.()}
              />
            </If>
          </View>
        </If>

        <If when={errorText !== null}>
          <View
            role="alert"
            testID="subscriptions-error"
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 12,
              padding: 12,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: t.tokens.destructive,
              backgroundColor: g.bg,
            }}
          >
            <PreetIcon name="alert_circle" size={18} color={t.tokens.destructive} />
            <Text
              style={{
                flex: 1,
                minWidth: 0,
                fontSize: 13,
                lineHeight: 18,
                fontWeight: "600",
                color: t.tokens.ink_active,
              }}
            >
              {errorText ?? ""}
            </Text>
            <If when={Boolean(props.onRefresh)}>
              <View
                role="button"
                testID="subscriptions-retry"
                accessibilityLabel="Retry loading subscriptions"
                onPress={refresh}
                onKeyDown={(event) => onActivateKey(event, refresh)}
                hoverStyle={{ opacity: 0.92 }}
                activeStyle={{ opacity: 0.82 }}
                focusVisibleStyle={focusRing(t)}
                style={{
                  minHeight: 44,
                  paddingLeft: 14,
                  paddingRight: 14,
                  borderRadius: 999,
                  backgroundColor: t.tokens.accent_vivid,
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <Text
                  style={{
                    fontSize: 13,
                    lineHeight: 18,
                    fontWeight: "700",
                    color: t.tokens.on_accent,
                    ...singleLine,
                  }}
                >
                  Retry
                </Text>
              </View>
            </If>
          </View>
        </If>

        <If when={loading && !hasItems}>
          <FeedSkeleton theme={t} />
        </If>

        <If when={loading && hasItems}>
          <Text
            role="status"
            style={{
              fontSize: 12,
              lineHeight: 16,
              fontWeight: "600",
              color: t.tokens.ink_distant,
            }}
          >
            Updating feed...
          </Text>
        </If>

        <If when={!loading && !hasItems && errorText === null}>
          <View
            testID="subscriptions-empty"
            style={{
              alignItems: "center",
              gap: 10,
              paddingTop: 36,
              paddingBottom: 28,
              paddingLeft: 16,
              paddingRight: 16,
              borderRadius: 16,
              borderWidth: 1,
              borderColor: g.border,
              backgroundColor: g.bg,
            }}
          >
            <PreetIcon name="users" size={26} color={t.tokens.ink_distant} />
            <Text
              role="header"
              style={{
                fontSize: 17,
                lineHeight: 22,
                fontWeight: "700",
                color: t.tokens.ink_active,
                textAlign: "center",
              }}
            >
              {emptyTitle}
            </Text>
            <Text
              style={{
                fontSize: 13,
                lineHeight: 18,
                fontWeight: "500",
                color: t.tokens.ink_distant,
                textAlign: "center",
              }}
            >
              {emptyBody}
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 8, marginTop: 6 }}>
              <If when={signedOut && Boolean(props.onSignIn)}>
                <ActionButton
                  theme={t}
                  testID="subscriptions-empty-sign-in"
                  label="Sign in"
                  icon="log_in"
                  primary
                  onPress={() => props.onSignIn?.()}
                />
              </If>
              <If when={canImportOpml}>
                <ActionButton
                  theme={t}
                  testID="subscriptions-empty-import"
                  label="Import OPML"
                  icon="corner_down_left"
                  primary={!(signedOut && Boolean(props.onSignIn))}
                  onPress={toggleImportPreview}
                />
              </If>
              <If when={offline && Boolean(props.onRefresh)}>
                <ActionButton
                  theme={t}
                  testID="subscriptions-empty-retry"
                  label="Retry"
                  icon="refresh"
                  onPress={refresh}
                />
              </If>
            </View>
          </View>
        </If>

        <If when={hasItems}>
          <View testID="subscriptions-feed" style={{ gap: 10 }}>
            <Each of={rows} key={(row) => row.id}>
              {(row) => {
                const current = row();
                const openChannel =
                  props.onOpenChannel && current.channelId.length > 0
                    ? () => props.onOpenChannel?.(current.channelId, current.channelTitle)
                    : undefined;
                return (
                  <FeedRow
                    theme={t}
                    item={current}
                    onOpen={() => openItem(current)}
                    onOpenChannel={openChannel}
                  />
                );
              }}
            </Each>
          </View>
        </If>

        <If when={Boolean(props.hasMore) && Boolean(props.onLoadMore)}>
          <View style={{ alignItems: "center", paddingTop: 4 }}>
            <View
              role="button"
              testID="subscriptions-load-more"
              accessibilityLabel="Load more subscriptions"
              onPress={loadMore}
              onKeyDown={(event) => onActivateKey(event, loadMore)}
              hoverStyle={{ backgroundColor: g.hoverBg }}
              activeStyle={{ opacity: 0.82 }}
              focusVisibleStyle={focusRing(t)}
              style={{
                minHeight: 44,
                paddingLeft: 18,
                paddingRight: 18,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: g.border,
                backgroundColor: g.bg,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text
                style={{
                  fontSize: 13,
                  lineHeight: 18,
                  fontWeight: "700",
                  color: t.tokens.ink_near,
                  ...singleLine,
                }}
              >
                Load more
              </Text>
            </View>
          </View>
        </If>
      </View>
    </Scroll>
  );
}

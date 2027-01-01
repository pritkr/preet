// Preet desktop v1 — Channel view with header, five tabs and solid tokenized content.
// Semantic tokens only; no raw color literals, no frosted materials, >=44pt targets.

import { Image, Scroll, Text, View, type KeyEvent } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import type {
  ChannelCommunityPost,
  ChannelHeaderInfo,
  ChannelPlaylistItem,
  ChannelTabId,
} from "../../api/subscriptions";
import type { SubscriptionFeedItem, SubscriptionGroup } from "../../model/subscription_groups";
import { PreetIcon, type PreetIconName } from "../icons/PreetIcons";
import {
  getGroupsForChannel,
  getUnseenSummary,
  markChannelRead,
  markVideoRead,
  type SubscriptionsControllerState,
} from "./subscriptions_controller";

export interface ChannelViewProps {
  readonly theme: ResolvedTheme;
  readonly header: ChannelHeaderInfo;
  readonly activeTab: ChannelTabId;
  readonly items: readonly SubscriptionFeedItem[];
  readonly playlists?: readonly ChannelPlaylistItem[];
  readonly communityPosts?: readonly ChannelCommunityPost[];
  readonly loading?: boolean;
  readonly offline?: boolean;
  readonly authenticated?: boolean;
  readonly error?: string | null;
  readonly onSignIn?: () => void;
  readonly onImportOpml?: () => void;
  readonly subscribed?: boolean;
  readonly notifyEnabled?: boolean;
  readonly memberGroups?: readonly SubscriptionGroup[];
  readonly unseenCount?: number;
  readonly controllerState?: SubscriptionsControllerState;
  readonly onControllerStateChange?: (next: SubscriptionsControllerState) => void;
  readonly onMarkChannelRead?: (channelId: string) => void;
  readonly onMarkItemSeen?: (videoId: string) => void;
  readonly onBack?: () => void;
  readonly onSelectTab: (tab: ChannelTabId) => void;
  readonly onToggleSubscribe?: (channelId: string, nextSubscribed: boolean) => void;
  readonly onToggleNotify?: (channelId: string, nextEnabled: boolean) => void;
  readonly onManageGroups?: (channelId: string) => void;
  readonly onOpenItem: (item: SubscriptionFeedItem) => void;
  readonly onOpenPlaylist?: (playlist: ChannelPlaylistItem) => void;
  readonly onRetry?: () => void;
}

export interface ChannelTabDefinition {
  readonly id: ChannelTabId;
  readonly label: string;
}

export const CHANNEL_TABS: readonly ChannelTabDefinition[] = [
  { id: "videos", label: "Videos" },
  { id: "shorts", label: "Shorts" },
  { id: "live", label: "Live" },
  { id: "playlists", label: "Playlists" },
  { id: "community", label: "Community" },
];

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
const SKELETON_ROWS: readonly number[] = [0, 1, 2, 3];
const EMPTY_COPY: Readonly<Record<string, string>> = {
  videos: "No videos yet",
  shorts: "No Shorts yet",
  live: "No live streams yet",
  playlists: "No playlists yet",
  community: "No community posts yet",
};

function compactNumber(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "";
  const trim = (n: number): string => (n >= 100 ? String(Math.round(n)) : String(Math.round(n * 10) / 10));
  if (value < 1000) return String(Math.floor(value));
  if (value < 1_000_000) return `${trim(value / 1000)}K`;
  if (value < 1_000_000_000) return `${trim(value / 1_000_000)}M`;
  return `${trim(value / 1_000_000_000)}B`;
}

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

function initialsOf(value: string): string {
  const words = value
    .split(/\s+/)
    .map((word) => word.trim())
    .filter((word) => word.length > 0);
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

function isItemTab(tab: ChannelTabId): boolean {
  return tab === "videos" || tab === "shorts" || tab === "live";
}

interface HeaderModel {
  readonly channelId: string;
  readonly title: string;
  readonly handle: string;
  readonly meta: string;
  readonly description: string;
  readonly avatarUrl: string;
  readonly initials: string;
}

function normalizeHeader(header: ChannelHeaderInfo): HeaderModel {
  const rec = asRecord(header);
  const title = pickString(header, ["title", "name", "channelTitle"]) || "Channel";
  const rawHandle = pickString(header, ["handle", "customUrl", "vanity"]);
  const handle = rawHandle.length === 0 ? "" : rawHandle.startsWith("@") ? rawHandle : `@${rawHandle}`;
  const subscriberLabel = pickString(header, [
    "subscriberCountText",
    "subscribersText",
    "subscriberText",
    "subscriberCountLabel",
  ]);
  const subscriberNumber = pickNumber(header, ["subscriberCount", "subscribers", "subscriber_count"]);
  const subscriberText =
    subscriberLabel ||
    (subscriberNumber !== null && subscriberNumber > 0
      ? `${compactNumber(subscriberNumber)} subscribers`
      : "");
  const description =
    pickString(header, ["description", "descriptionSnippet", "descriptionText", "tagline"]) ||
    pickString(rec["about"], ["description", "text"]);
  return {
    channelId:
      pickString(header, ["channelId", "channel_id", "channelID", "id"]) ||
      pickString(rec["channel"], ["channelId", "id"]),
    title,
    handle,
    meta: [handle, subscriberText].filter((part) => part.length > 0).join(" · "),
    description,
    avatarUrl: pickString(header, ["avatarUrl", "avatar_url", "avatar", "thumbnailUrl", "thumb"]),
    initials: initialsOf(title),
  };
}

interface ItemModel {
  readonly id: string;
  readonly source: SubscriptionFeedItem;
  readonly title: string;
  readonly channelTitle: string;
  readonly thumbnailUrl: string;
  readonly badge: string;
  readonly badgeKind: "live" | "short" | "duration" | "none";
  readonly metaText: string;
  readonly seen: boolean;
}

function normalizeItem(item: SubscriptionFeedItem, index: number): ItemModel {
  const rec = asRecord(item);
  const nestedChannel = asRecord(rec["channel"]);
  const rawId = pickString(item, ["videoId", "video_id", "videoID", "id"]);
  const channelTitle =
    pickString(item, ["channelTitle", "channelName", "channel_title", "authorTitle", "author"]) ||
    pickString(nestedChannel, ["title", "name", "channelTitle"]);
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
  let badgeKind: ItemModel["badgeKind"] = "none";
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
  return {
    id: rawId.length > 0 ? rawId : `channel-item-${index}`,
    source: item,
    title: pickString(item, ["title", "name"]) || "Untitled",
    channelTitle,
    thumbnailUrl: pickString(item, [
      "thumbnailUrl",
      "thumbnail_url",
      "thumbnail",
      "thumbUrl",
      "thumb",
      "imageUrl",
    ]),
    badge,
    badgeKind,
    metaText: [dateText, viewsText].filter((part) => part.length > 0).join(" · "),
    seen: pickBoolean(item, ["seen", "isSeen", "watched", "isWatched"]) === true,
  };
}

interface PlaylistModel {
  readonly id: string;
  readonly source: ChannelPlaylistItem;
  readonly title: string;
  readonly meta: string;
  readonly thumbnailUrl: string;
}

function normalizePlaylist(playlist: ChannelPlaylistItem, index: number): PlaylistModel {
  const rawId = pickString(playlist, ["playlistId", "playlist_id", "id"]);
  const title = pickString(playlist, ["title", "name"]) || "Untitled playlist";
  const count = pickNumber(playlist, ["videoCount", "video_count", "itemCount", "count", "trackCount"]);
  const countText = pickString(playlist, ["videoCountText", "countText", "itemCountText"]);
  const meta =
    countText ||
    (count !== null && count > 0
      ? `${count} ${count === 1 ? "video" : "videos"}`
      : "Playlist");
  return {
    id: rawId.length > 0 ? rawId : `playlist-${index}`,
    source: playlist,
    title,
    meta,
    thumbnailUrl: pickString(playlist, [
      "thumbnailUrl",
      "thumbnail_url",
      "thumbnail",
      "thumbUrl",
      "thumb",
      "coverUrl",
    ]),
  };
}

interface PostModel {
  readonly id: string;
  readonly author: string;
  readonly timeText: string;
  readonly content: string;
  readonly statsText: string;
}

function normalizePost(post: ChannelCommunityPost, index: number, fallbackAuthor: string): PostModel {
  const rec = asRecord(post);
  const author =
    pickString(post, ["author", "authorTitle", "authorName", "channelTitle", "channelName"]) || fallbackAuthor;
  const timeText =
    pickString(post, [
      "publishedText",
      "publishedTimeText",
      "relativeTimeText",
      "relativeTime",
      "timeText",
      "dateText",
      "timestampText",
    ]) ||
    relativeTimeFrom(rec["publishedAt"] ?? rec["published_at"] ?? rec["timestamp"] ?? rec["date"]);
  const content =
    pickString(post, ["content", "text", "message", "body", "contentText"]) ||
    pickString(rec["contentText"], ["simpleText", "text"]);
  const rawId = pickString(post, ["postId", "post_id", "id"]);
  const voteText =
    pickString(post, ["voteCountText", "likeCountText", "likesText", "votesText"]) ||
    (() => {
      const votes = pickNumber(post, ["voteCount", "likeCount", "likes", "votes"]);
      if (votes === null || votes < 0) return "";
      return `${compactNumber(votes)} ${votes === 1 ? "like" : "likes"}`;
    })();
  const replyText =
    pickString(post, ["replyCountText", "commentsCountText", "repliesText"]) ||
    (() => {
      const replies = pickNumber(post, ["replyCount", "commentCount", "comments", "replies"]);
      if (replies === null || replies < 0) return "";
      return `${compactNumber(replies)} ${replies === 1 ? "reply" : "replies"}`;
    })();
  return {
    id: rawId.length > 0 ? rawId : `post-${index}`,
    author,
    timeText,
    content: content || "No text",
    statsText: [voteText, replyText].filter((part) => part.length > 0).join(" · "),
  };
}

function HeaderAction(props: {
  readonly theme: ResolvedTheme;
  readonly testID: string;
  readonly label: string;
  readonly accessibilityLabel: string;
  readonly selected?: boolean;
  readonly filled?: boolean;
  readonly icon: PreetIconName;
  readonly onPress: () => void;
  readonly showDot?: boolean;
}) {
  const t = props.theme;
  const g = glassSurface(t);
  const filled = props.filled === true;
  const selected = props.selected === true;
  const fg = filled ? t.tokens.on_accent : t.tokens.ink_active;
  return (
    <View
      role="button"
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ pressed: selected }}
      onPress={props.onPress}
      onKeyDown={(event) => onActivateKey(event, props.onPress)}
      hoverStyle={filled ? { opacity: 0.92 } : { backgroundColor: g.hoverBg }}
      activeStyle={{ opacity: 0.82 }}
      focusVisibleStyle={focusRing(t)}
      style={{
        minWidth: 44,
        minHeight: 44,
        paddingLeft: 16,
        paddingRight: 16,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: filled || selected ? t.tokens.accent_vivid : g.border,
        backgroundColor: filled ? t.tokens.accent_vivid : g.bg,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 8,
        flexShrink: 0,
      }}
    >
      <If when={Boolean(props.showDot)} else={<PreetIcon name={props.icon} size={14} color={fg} />}>
        <View
          style={{
            width: 8,
            height: 8,
            borderRadius: 999,
            backgroundColor: selected ? t.tokens.accent_vivid : t.tokens.ink_distant,
            flexShrink: 0,
          }}
        />
      </If>
      <Text
        style={{
          fontSize: 13,
          lineHeight: 18,
          fontWeight: "700",
          color: filled ? t.tokens.on_accent : selected ? t.tokens.accent_vivid : t.tokens.ink_near,
          ...singleLine,
        }}
      >
        {props.label}
      </Text>
    </View>
  );
}

function ContentSkeleton(props: { readonly theme: ResolvedTheme; readonly tab?: ChannelTabId }) {
  const t = props.theme;
  const g = glassSurface(t);
  const tab = props.tab ?? "videos";
  return (
    <View
      role="status"
      testID="channel-skeleton"
      accessibilityLabel="Loading channel content"
      style={{ gap: 10 }}
    >
      <Each of={SKELETON_ROWS} key={(n) => String(n)}>
        {(n) => (
          <View
            style={{
              flexDirection: tab === "community" ? "column" : "row",
              alignItems: tab === "community" ? "stretch" : "center",
              gap: 12,
              padding: 10,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: g.border,
              backgroundColor: g.bg,
            }}
          >
            <If when={tab === "community"}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                <View style={{ width: 32, height: 32, borderRadius: 999, backgroundColor: g.hoverBg }} />
                <View style={{ gap: 6, flex: 1 }}>
                  <View style={{ height: 12, borderRadius: 4, backgroundColor: g.hoverBg, width: "38%" }} />
                  <View style={{ height: 10, borderRadius: 4, backgroundColor: g.hoverBg, width: "22%" }} />
                </View>
              </View>
              <View style={{ height: 12, borderRadius: 4, backgroundColor: g.hoverBg, width: "92%" }} />
              <View style={{ height: 12, borderRadius: 4, backgroundColor: g.hoverBg, width: "68%" }} />
            </If>
            <If when={tab !== "community"}>
              <View
                style={{
                  width: tab === "playlists" ? 120 : 140,
                  height: tab === "playlists" ? 68 : 79,
                  borderRadius: 10,
                  backgroundColor: g.hoverBg,
                  flexShrink: 0,
                }}
              />
              <View style={{ flex: 1, minWidth: 0, gap: 8 }}>
                <View style={{ height: 14, borderRadius: 4, backgroundColor: g.hoverBg, width: "84%" }} />
                <View style={{ height: 10, borderRadius: 4, backgroundColor: g.hoverBg, width: "52%" }} />
                <View style={{ height: 10, borderRadius: 4, backgroundColor: g.hoverBg, width: "38%" }} />
              </View>
            </If>
          </View>
        )}
      </Each>
    </View>
  );
}

function ItemRow(props: {
  readonly theme: ResolvedTheme;
  readonly item: ItemModel;
  readonly onOpen: () => void;
}) {
  const t = props.theme;
  const g = glassSurface(t);
  const item = props.item;
  const badgeBg =
    item.badgeKind === "live"
      ? t.tokens.accent_vivid
      : item.badgeKind === "short"
        ? g.hoverBg
        : parseColorToRgba(t.tokens.foundation, 0.78);
  const badgeFg = item.badgeKind === "live" ? t.tokens.on_accent : t.tokens.ink_active;
  return (
    <View
      role="button"
      testID={`channel-item-${item.id}`}
      accessibilityLabel={item.seen ? `Open ${item.title}` : `Open ${item.title}, unseen`}
      onPress={props.onOpen}
      onKeyDown={(event) => onActivateKey(event, props.onOpen)}
      hoverStyle={{ backgroundColor: g.hoverBg }}
      activeStyle={{ opacity: 0.86 }}
      focusVisibleStyle={focusRing(t)}
      style={{
        flexDirection: "row",
        alignItems: "flex-start",
        gap: 12,
        padding: 10,
        minHeight: 44,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: g.border,
        backgroundColor: g.bg,
      }}
    >
      <View
        style={{
          width: 140,
          height: 79,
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
          else={<PreetIcon name="video" size={20} color={t.tokens.ink_distant} />}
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
      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <If when={!item.seen}>
            <View
              testID={`channel-item-unseen-${item.id}`}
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
              fontSize: 14,
              lineHeight: 19,
              fontWeight: item.seen ? "600" : "700",
              color: item.seen ? t.tokens.ink_near : t.tokens.ink_active,
              ...twoLine,
            }}
          >
            {item.title}
          </Text>
        </View>
        <If when={item.channelTitle.length > 0}>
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
        </If>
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
  );
}

function PlaylistRow(props: {
  readonly theme: ResolvedTheme;
  readonly playlist: PlaylistModel;
  readonly onOpen?: () => void;
}) {
  const t = props.theme;
  const g = glassSurface(t);
  const playlist = props.playlist;
  return (
    <View
      role={props.onOpen ? "button" : undefined}
      testID={`channel-playlist-${playlist.id}`}
      accessibilityLabel={props.onOpen ? `Open playlist ${playlist.title}` : playlist.title}
      onPress={props.onOpen ? () => props.onOpen?.() : undefined}
      onKeyDown={props.onOpen ? (event) => onActivateKey(event, () => props.onOpen?.()) : undefined}
      hoverStyle={props.onOpen ? { backgroundColor: g.hoverBg } : undefined}
      activeStyle={props.onOpen ? { opacity: 0.86 } : undefined}
      focusVisibleStyle={props.onOpen ? focusRing(t) : undefined}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        padding: 10,
        minHeight: 44,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: g.border,
        backgroundColor: g.bg,
      }}
    >
      <View
        style={{
          width: 120,
          height: 68,
          borderRadius: 10,
          backgroundColor: g.subtleBg,
          overflow: "hidden",
          flexShrink: 0,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <If
          when={playlist.thumbnailUrl.length > 0}
          else={<PreetIcon name="queue" size={20} color={t.tokens.ink_distant} />}
        >
          <Image
            src={playlist.thumbnailUrl}
            accessibilityLabel={playlist.title}
            style={{ width: "100%", height: "100%", objectFit: "cover" }}
          />
        </If>
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <Text
          style={{
            fontSize: 14,
            lineHeight: 19,
            fontWeight: "700",
            color: t.tokens.ink_active,
            ...twoLine,
          }}
        >
          {playlist.title}
        </Text>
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
          {playlist.meta}
        </Text>
      </View>
    </View>
  );
}

function CommunityCard(props: { readonly theme: ResolvedTheme; readonly post: PostModel }) {
  const t = props.theme;
  const g = glassSurface(t);
  const post = props.post;
  return (
    <View
      testID={`channel-post-${post.id}`}
      style={{
        padding: 12,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: g.border,
        backgroundColor: g.bg,
        gap: 8,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <View
          style={{
            width: 32,
            height: 32,
            borderRadius: 999,
            backgroundColor: g.hoverBg,
            borderWidth: 1,
            borderColor: g.border,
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
              color: t.tokens.ink_near,
              ...singleLine,
            }}
          >
            {initialsOf(post.author)}
          </Text>
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text
            style={{
              fontSize: 13,
              lineHeight: 18,
              fontWeight: "700",
              color: t.tokens.ink_active,
              ...singleLine,
            }}
          >
            {post.author}
          </Text>
          <If when={post.timeText.length > 0}>
            <Text
              style={{
                fontSize: 11,
                lineHeight: 15,
                fontWeight: "500",
                color: t.tokens.ink_distant,
                ...singleLine,
              }}
            >
              {post.timeText}
            </Text>
          </If>
        </View>
      </View>
      <Text
        style={{
          fontSize: 14,
          lineHeight: 20,
          fontWeight: "500",
          color: t.tokens.ink_near,
        }}
      >
        {post.content}
      </Text>
      <If when={post.statsText.length > 0}>
        <Text
          style={{
            fontSize: 12,
            lineHeight: 16,
            fontWeight: "600",
            color: t.tokens.ink_distant,
            fontVariant: ["tabular-nums"],
            ...singleLine,
          }}
        >
          {post.statsText}
        </Text>
      </If>
    </View>
  );
}

export function ChannelView(props: ChannelViewProps) {
  const t = props.theme;
  const g = glassSurface(t);
  const header = normalizeHeader(props.header);
  const controllerState = props.controllerState;
  const unseenSummary = controllerState ? getUnseenSummary(controllerState) : null;
  const seenSet = controllerState ? new Set(controllerState.groupsStore.seenVideoIds) : null;
  const items = (Array.isArray(props.items) ? props.items : []).map((item, index) => {
    const normalized = normalizeItem(item, index);
    if (seenSet && normalized.id.length > 0 && seenSet.has(normalized.id) && !normalized.seen) {
      return { ...normalized, seen: true };
    }
    return normalized;
  });
  const playlists = (Array.isArray(props.playlists) ? props.playlists : []).map((playlist, index) =>
    normalizePlaylist(playlist, index),
  );
  const posts = (Array.isArray(props.communityPosts) ? props.communityPosts : []).map((post, index) =>
    normalizePost(post, index, header.title),
  );
  const resolvedGroups = Array.isArray(props.memberGroups)
    ? props.memberGroups
    : controllerState && header.channelId.length > 0
      ? getGroupsForChannel(controllerState, header.channelId)
      : [];
  const members = resolvedGroups.map((group, index) => ({
    id: pickString(group, ["id", "groupId", "group_id"]) || `member-${index}`,
    name: pickString(group, ["name", "title", "label"]) || "Group",
  }));
  const channelUnseen =
    typeof props.unseenCount === "number" && Number.isFinite(props.unseenCount)
      ? Math.max(0, Math.floor(props.unseenCount))
      : unseenSummary && header.channelId.length > 0
        ? unseenSummary.byChannel[header.channelId] ?? 0
        : items.filter((item) => !item.seen).length;
  const channelUnseenLabel = channelUnseen > 99 ? "99+" : String(channelUnseen);
  const loading = props.loading === true;
  const offline = props.offline === true;
  const signedOut = props.authenticated === false;
  const errorText =
    typeof props.error === "string" && props.error.trim().length > 0 ? props.error.trim() : null;
  const subscribed = props.subscribed === true;
  const notifyEnabled = props.notifyEnabled === true;

  const tab = props.activeTab;
  const itemTab = isItemTab(tab);
  const contentCount = itemTab
    ? items.length
    : tab === "playlists"
      ? playlists.length
      : tab === "community"
        ? posts.length
        : 0;
  const hasContent = contentCount > 0;
  const emptyText = offline
    ? "You're offline"
    : signedOut
      ? "Sign in to load this channel"
      : (EMPTY_COPY[tab] ?? "Nothing here yet");
  const emptySubtext = offline
    ? "Reconnect and retry to load fresh uploads from this channel."
    : signedOut
      ? "Sign in to sync channel feeds, or import an OPML backup to follow channels locally."
      : "";

  const toggleSubscribe = () => props.onToggleSubscribe?.(header.channelId, !subscribed);
  const toggleNotify = () => props.onToggleNotify?.(header.channelId, !notifyEnabled);
  const manageGroups = () => props.onManageGroups?.(header.channelId);
  const markRead = () => {
    if (controllerState && props.onControllerStateChange && header.channelId.length > 0) {
      props.onControllerStateChange(markChannelRead(controllerState, header.channelId));
    }
    props.onMarkChannelRead?.(header.channelId);
  };
  const openItem = (item: ItemModel) => {
    const rawId = pickString(item.source, ["videoId", "video_id", "videoID", "id"]);
    if (rawId.length > 0) {
      if (controllerState && props.onControllerStateChange) {
        props.onControllerStateChange(markVideoRead(controllerState, rawId));
      }
      props.onMarkItemSeen?.(rawId);
    }
    props.onOpenItem(item.source);
  };
  const retry = () => props.onRetry?.();
  const back = () => props.onBack?.();

  return (
    <Scroll testID="channel-view" style={{ flex: 1, backgroundColor: "transparent" }}>
      <View
        style={{
          paddingLeft: 20,
          paddingRight: 20,
          paddingTop: 16,
          paddingBottom: 188,
          gap: 14,
        }}
      >
        <View testID="channel-header" style={{ gap: 12 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <If when={Boolean(props.onBack)}>
              <View
                role="button"
                testID="channel-back"
                accessibilityLabel="Back"
                onPress={back}
                onKeyDown={(event) => onActivateKey(event, back)}
                hoverStyle={{ backgroundColor: g.hoverBg }}
                activeStyle={{ opacity: 0.82 }}
                focusVisibleStyle={focusRing(t)}
                style={{
                  width: 44,
                  height: 44,
                  minWidth: 44,
                  minHeight: 44,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: g.border,
                  backgroundColor: g.bg,
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <PreetIcon name="arrow_left" size={16} color={t.tokens.ink_active} />
              </View>
            </If>
            <View
              style={{
                width: 64,
                height: 64,
                borderRadius: 999,
                backgroundColor: g.bg,
                borderWidth: 1,
                borderColor: g.border,
                overflow: "hidden",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              <If
                when={header.avatarUrl.length > 0}
                else={
                  <Text
                    style={{
                      fontSize: 20,
                      lineHeight: 24,
                      fontWeight: "700",
                      color: t.tokens.ink_active,
                      ...singleLine,
                    }}
                  >
                    {header.initials}
                  </Text>
                }
              >
                <Image
                  src={header.avatarUrl}
                  accessibilityLabel={header.title}
                  style={{ width: "100%", height: "100%", objectFit: "cover" }}
                />
              </If>
            </View>
            <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
              <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                <Text
                  role="header"
                  style={{
                    fontSize: 28,
                    lineHeight: 34,
                    fontWeight: "800",
                    letterSpacing: -0.5,
                    color: t.tokens.ink_active,
                    ...twoLine,
                  }}
                >
                  {header.title}
                </Text>
                <If when={channelUnseen > 0}>
                  <View
                    testID="channel-unseen-badge"
                    accessibilityLabel={`${channelUnseen} unseen upload${channelUnseen === 1 ? "" : "s"}`}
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
                      {`${channelUnseenLabel} unseen`}
                    </Text>
                  </View>
                </If>
              </View>
              <If when={header.meta.length > 0}>
                <Text
                  style={{
                    fontSize: 13,
                    lineHeight: 18,
                    fontWeight: "500",
                    color: t.tokens.ink_distant,
                    ...singleLine,
                  }}
                >
                  {header.meta}
                </Text>
              </If>
            </View>
          </View>

          <If when={header.description.length > 0}>
            <Text
              style={{
                fontSize: 13,
                lineHeight: 18,
                fontWeight: "500",
                color: t.tokens.ink_near,
                ...twoLine,
              }}
            >
              {header.description}
            </Text>
          </If>

          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <If when={Boolean(props.onToggleSubscribe)}>
              <HeaderAction
                theme={t}
                testID="channel-subscribe-toggle"
                label={subscribed ? "Subscribed" : "Subscribe"}
                accessibilityLabel={
                  subscribed ? `Unsubscribe from ${header.title}` : `Subscribe to ${header.title}`
                }
                selected={subscribed}
                filled={!subscribed}
                icon={subscribed ? "check" : "plus"}
                onPress={toggleSubscribe}
              />
            </If>
            <If when={Boolean(props.onToggleNotify)}>
              <HeaderAction
                theme={t}
                testID="channel-notify-toggle"
                label={notifyEnabled ? "Notifications on" : "Notify me"}
                accessibilityLabel={
                  notifyEnabled ? "Turn off channel notifications" : "Turn on channel notifications"
                }
                selected={notifyEnabled}
                icon="podcast"
                showDot
                onPress={toggleNotify}
              />
            </If>
            <If when={Boolean(props.onManageGroups)}>
              <HeaderAction
                theme={t}
                testID="channel-manage-groups"
                label="Groups"
                accessibilityLabel="Manage channel groups"
                icon="users"
                onPress={manageGroups}
              />
            </If>
            <If when={channelUnseen > 0 && Boolean(props.onMarkChannelRead || props.onControllerStateChange)}>
              <HeaderAction
                theme={t}
                testID="channel-mark-read"
                label="Mark read"
                accessibilityLabel={`Mark all uploads from ${header.title} as read`}
                icon="check"
                onPress={markRead}
              />
            </If>
          </View>

          <If when={members.length > 0}>
            <View
              testID="channel-group-chips"
              style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}
            >
              <Each of={members} key={(member) => member.id}>
                {(member) => (
                  <View
                    style={{
                      minHeight: 28,
                      paddingLeft: 10,
                      paddingRight: 10,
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
                        fontSize: 12,
                        lineHeight: 16,
                        fontWeight: "600",
                        color: t.tokens.ink_near,
                        ...singleLine,
                      }}
                    >
                      {member().name}
                    </Text>
                  </View>
                )}
              </Each>
            </View>
          </If>
        </View>

        <Scroll horizontal scrollbar={false} style={{ flexGrow: 0, flexShrink: 0 }}>
          <View
            role="tablist"
            accessibilityLabel="Channel tabs"
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
              borderBottomWidth: 1,
              borderBottomColor: g.border,
            }}
          >
            <Each of={CHANNEL_TABS} key={(entry) => entry.id}>
              {(entry) => {
                const active = (): boolean => props.activeTab === entry().id;
                const select = () => props.onSelectTab(entry().id);
                return (
                  <View
                    role="tab"
                    testID={`channel-tab-${entry().id}`}
                    accessibilityLabel={entry().label}
                    accessibilityState={{ selected: active() }}
                    onPress={select}
                    onKeyDown={(event) => onActivateKey(event, select)}
                    hoverStyle={{ backgroundColor: g.hoverBg }}
                    activeStyle={{ opacity: 0.82 }}
                    focusVisibleStyle={focusRing(t)}
                    style={{
                      minHeight: 44,
                      paddingLeft: 14,
                      paddingRight: 14,
                      borderRadius: 9,
                      borderBottomWidth: 2,
                      borderBottomColor: active() ? t.tokens.accent_vivid : parseColorToRgba(t.tokens.foundation, 0),
                      backgroundColor: active() ? g.bg : "transparent",
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0,
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 14,
                        lineHeight: 18,
                        fontWeight: active() ? "700" : "600",
                        color: active() ? t.tokens.ink_active : t.tokens.ink_near,
                        ...singleLine,
                      }}
                    >
                      {entry().label}
                    </Text>
                  </View>
                );
              }}
            </Each>
          </View>
        </Scroll>

        <If when={offline}>
          <View
            role="status"
            testID="channel-offline-banner"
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
              Offline mode — showing saved channel items.
            </Text>
            <If when={Boolean(props.onRetry)}>
              <HeaderAction
                theme={t}
                testID="channel-offline-retry"
                label="Retry"
                accessibilityLabel="Retry loading channel"
                icon="refresh"
                onPress={retry}
              />
            </If>
          </View>
        </If>

        <If when={errorText !== null}>
          <View
            role="alert"
            testID="channel-error"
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
            <If when={Boolean(props.onRetry)}>
              <View
                role="button"
                testID="channel-retry"
                accessibilityLabel="Retry loading channel"
                onPress={retry}
                onKeyDown={(event) => onActivateKey(event, retry)}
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

        <If when={loading && !hasContent}>
          <ContentSkeleton theme={t} tab={tab} />
        </If>

        <If when={!loading && !hasContent && errorText === null}>
          <View
            testID="channel-empty"
            style={{
              alignItems: "center",
              gap: 10,
              paddingTop: 32,
              paddingBottom: 28,
              paddingLeft: 16,
              paddingRight: 16,
              borderRadius: 16,
              borderWidth: 1,
              borderColor: g.border,
              backgroundColor: g.bg,
            }}
          >
            <PreetIcon
              name={offline ? "alert_circle" : signedOut ? "user" : "video"}
              size={24}
              color={t.tokens.ink_distant}
            />
            <Text
              role="header"
              style={{
                fontSize: 16,
                lineHeight: 21,
                fontWeight: "700",
                color: t.tokens.ink_active,
                textAlign: "center",
              }}
            >
              {emptyText}
            </Text>
            <If when={emptySubtext.length > 0}>
              <Text
                style={{
                  fontSize: 13,
                  lineHeight: 18,
                  fontWeight: "500",
                  color: t.tokens.ink_distant,
                  textAlign: "center",
                  maxWidth: 380,
                }}
              >
                {emptySubtext}
              </Text>
            </If>
            <If when={Boolean(props.onSignIn && signedOut) || Boolean(props.onImportOpml && signedOut) || Boolean(props.onRetry && offline)}>
              <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 8, marginTop: 4 }}>
                <If when={signedOut && Boolean(props.onSignIn)}>
                  <HeaderAction
                    theme={t}
                    testID="channel-empty-sign-in"
                    label="Sign in"
                    accessibilityLabel="Sign in to sync channel"
                    filled
                    icon="log_in"
                    onPress={() => props.onSignIn?.()}
                  />
                </If>
                <If when={signedOut && Boolean(props.onImportOpml)}>
                  <HeaderAction
                    theme={t}
                    testID="channel-empty-import"
                    label="Import OPML"
                    accessibilityLabel="Import OPML subscriptions"
                    icon="corner_down_left"
                    onPress={() => props.onImportOpml?.()}
                  />
                </If>
                <If when={offline && Boolean(props.onRetry)}>
                  <HeaderAction
                    theme={t}
                    testID="channel-empty-retry"
                    label="Retry"
                    accessibilityLabel="Retry loading channel"
                    icon="refresh"
                    onPress={retry}
                  />
                </If>
              </View>
            </If>
          </View>
        </If>

        <If when={hasContent && itemTab}>
          <View testID="channel-items" style={{ gap: 10 }}>
            <Each of={items} key={(item) => item.id}>
              {(item) => (
                <ItemRow
                  theme={t}
                  item={item()}
                  onOpen={() => openItem(item())}
                />
              )}
            </Each>
          </View>
        </If>

        <If when={hasContent && tab === "playlists"}>
          <View testID="channel-playlists" style={{ gap: 10 }}>
            <Each of={playlists} key={(playlist) => playlist.id}>
              {(playlist) => (
                <PlaylistRow
                  theme={t}
                  playlist={playlist()}
                  onOpen={
                    props.onOpenPlaylist
                      ? () => props.onOpenPlaylist?.(playlist().source)
                      : undefined
                  }
                />
              )}
            </Each>
          </View>
        </If>

        <If when={hasContent && tab === "community"}>
          <View testID="channel-community" style={{ gap: 10 }}>
            <Each of={posts} key={(post) => post.id}>
              {(post) => <CommunityCard theme={t} post={post()} />}
            </Each>
          </View>
        </If>
      </View>
    </Scroll>
  );
}
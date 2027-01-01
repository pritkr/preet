// Compact PersonalizationStatusCard showing live sync status for each personalized
// YouTube Music feed, last-sync timestamp, and a one-tap refresh control.
import { Text, View } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import type { PersonalizedFeedKey, PersonalizedSyncSnapshot } from "../../ytmusic_live";
import { PreetIcon } from "../icons/PreetIcons";
import { formatLastVerified } from "./account_model";

export interface PersonalizationStatusCardProps {
  readonly theme: ResolvedTheme;
  readonly syncSnapshot?: PersonalizedSyncSnapshot;
  readonly busy?: boolean;
  readonly nowMs?: number;
  readonly onRefresh: () => void;
  readonly testID?: string;
}

const PERSONALIZED_FEED_LABELS: ReadonlyArray<{
  readonly key: PersonalizedFeedKey;
  readonly label: string;
}> = [
  { key: "home", label: "Home" },
  { key: "subscriptions", label: "Subscriptions" },
  { key: "history", label: "History" },
  { key: "likes", label: "Likes" },
  { key: "watch_later", label: "Watch Later" },
  { key: "playlists", label: "Playlists" },
];

export function PersonalizationStatusCard(props: PersonalizationStatusCardProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const cardBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.055 : 0.045);
  const cardBorder = parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.08);
  const controlBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.07 : 0.05);
  const controlBorder = parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.09);
  const hoverBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.11 : 0.08);
  const snapshot = props.syncSnapshot;
  const isBusy = Boolean(props.busy);

  const liveCount = snapshot
    ? PERSONALIZED_FEED_LABELS.filter((item) => snapshot.feeds[item.key]?.live).length
    : 0;
  const hasValidLastSync =
    typeof snapshot?.lastSyncMs === "number" &&
    Number.isFinite(snapshot.lastSyncMs) &&
    snapshot.lastSyncMs > 0;
  const lastSyncLabel = hasValidLastSync
    ? formatLastVerified(snapshot.lastSyncMs ?? undefined, props.nowMs)
    : "Never";

  return (
    <View
      testID={props.testID}
      style={{
        borderRadius: 14,
        borderWidth: 1,
        borderColor: cardBorder,
        backgroundColor: cardBg,
        padding: 14,
        gap: 10,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
        }}
      >
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <Text style={{ fontSize: 13, fontWeight: "700", color: t.tokens.ink_active }}>
              Personalized feeds
            </Text>
            <View
              testID={props.testID ? `${props.testID}-summary` : undefined}
              style={{
                paddingLeft: 8,
                paddingRight: 8,
                paddingTop: 2,
                paddingBottom: 2,
                borderRadius: 999,
                backgroundColor: parseColorToRgba(
                  liveCount > 0 ? t.tokens.status_ok : t.tokens.ink_distant,
                  0.14,
                ),
              }}
            >
              <Text
                style={{
                  fontSize: 10,
                  fontWeight: "700",
                  color: liveCount > 0 ? t.tokens.status_ok : t.tokens.ink_middle,
                  fontVariant: ["tabular-nums"],
                }}
              >
                {`${liveCount}/${PERSONALIZED_FEED_LABELS.length} live`}
              </Text>
            </View>
          </View>
          <Text
            testID={props.testID ? `${props.testID}-last-sync` : undefined}
            style={{
              fontSize: 11,
              color: t.tokens.ink_middle,
              fontVariant: ["tabular-nums"],
            }}
          >
            {hasValidLastSync ? `Last synced ${lastSyncLabel}` : "Not synced yet"}
          </Text>
        </View>

        <View
          testID={props.testID ? `${props.testID}-refresh` : undefined}
          role="button"
          disabled={isBusy}
          accessibilityLabel="Refresh personalized feeds"
          accessibilityState={{ disabled: isBusy, busy: isBusy }}
          onPress={() => {
            if (!isBusy) props.onRefresh();
          }}
          hoverStyle={isBusy ? undefined : { backgroundColor: hoverBg }}
          activeStyle={isBusy ? undefined : { opacity: 0.8 }}
          focusVisibleStyle={{
            outlineWidth: 2,
            outlineColor: t.tokens.focus,
            outlineStyle: "solid" as const,
            outlineOffset: 2,
          }}
          style={{
            minWidth: 44,
            minHeight: 44,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: 6,
            paddingLeft: 12,
            paddingRight: 12,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: controlBorder,
            backgroundColor: controlBg,
            opacity: isBusy ? 0.55 : 1,
          }}
        >
          <PreetIcon name="refresh" size={14} color={t.tokens.ink_active} />
          <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_active }}>
            Refresh
          </Text>
        </View>
      </View>

      <View
        testID={props.testID ? `${props.testID}-feeds` : undefined}
        style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}
      >
        {PERSONALIZED_FEED_LABELS.map((item) => {
          const feed = snapshot?.feeds[item.key];
          const isLive = Boolean(feed?.live);
          const dotColor = isLive ? t.tokens.status_ok : t.tokens.ink_distant;
          const badgeBg = isLive
            ? parseColorToRgba(t.tokens.status_ok, 0.14)
            : parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.05);

          return (
            <View
              testID={props.testID ? `${props.testID}-feed-${item.key}` : undefined}
              accessibilityLabel={`${item.label}: ${isLive ? "Live" : "Local"}`}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                paddingLeft: 10,
                paddingRight: 10,
                paddingTop: 6,
                paddingBottom: 6,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: isLive
                  ? parseColorToRgba(t.tokens.status_ok, 0.3)
                  : cardBorder,
                backgroundColor: badgeBg,
              }}
            >
              <View
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: 999,
                  backgroundColor: dotColor,
                }}
              />
              <Text
                style={{
                  fontSize: 11,
                  fontWeight: "600",
                  color: isLive ? t.tokens.ink_active : t.tokens.ink_middle,
                }}
              >
                {item.label}
              </Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

// Preet desktop v1 — Music Video comments panel.
// Sort pills, pinned / creator / creator-hearted badges and inline reply expansion.
// Translucent ink_active tints & subtle hairlines over Kawarp backdrop; zero raw hex, zero blur in rows.

import { Image, Text, View, type KeyEvent } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import { PreetIcon } from "../icons/PreetIcons";

export type CommentSortMode = "top" | "newest";

export interface CommentsPanelComment {
  readonly id: string;
  readonly author: {
    readonly name: string;
    readonly avatarUrl?: string;
    readonly isVerified?: boolean;
    readonly isCreator?: boolean;
  };
  readonly text: string;
  readonly publishedText: string;
  readonly likeCount: number;
  readonly likeLabel: string;
  readonly isPinned: boolean;
  readonly isCreatorHearted: boolean;
  readonly replyCount: number;
  readonly replyContinuation?: string;
  readonly replies?: readonly CommentsPanelComment[];
}

export interface CommentsPanelProps {
  readonly theme: ResolvedTheme;
  readonly comments: readonly CommentsPanelComment[];
  readonly sortMode: CommentSortMode;
  readonly loading?: boolean;
  readonly loadingMore?: boolean;
  readonly error?: string | null;
  readonly hasMore?: boolean;
  readonly totalCount?: number;
  readonly expandedReplyIds?: readonly string[];
  readonly loadingReplyIds?: readonly string[];
  readonly onSortChange: (sort: CommentSortMode) => void;
  readonly onLoadMore?: () => void;
  readonly onToggleReplies?: (commentId: string, continuation?: string) => void;
  readonly onRetry?: () => void;
}

const SORT_OPTIONS: readonly { readonly value: CommentSortMode; readonly label: string }[] = [
  { value: "top", label: "Top" },
  { value: "newest", label: "Newest" },
];

const singleLine = { numberOfLines: 1, textOverflow: "ellipsis" as const };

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

function safeCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

function safeLabel(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function replyNoun(count: number): string {
  return count === 1 ? "reply" : "replies";
}

function commentCountLabel(total: number): string {
  if (total > 999_999) return `${(total / 1_000_000).toFixed(1).replace(/\.0$/, "")}M comments`;
  if (total > 999) return `${(total / 1_000).toFixed(1).replace(/\.0$/, "")}K comments`;
  return `${total} ${total === 1 ? "comment" : "comments"}`;
}

export function CommentsPanel(props: CommentsPanelProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const comments: readonly CommentsPanelComment[] = Array.isArray(props.comments) ? props.comments : [];
  const expandedIds: readonly string[] = Array.isArray(props.expandedReplyIds)
    ? props.expandedReplyIds
    : [];
  const loadingIds: readonly string[] = Array.isArray(props.loadingReplyIds)
    ? props.loadingReplyIds
    : [];
  const loading = props.loading === true;
  const loadingMore = props.loadingMore === true;
  const errorText = typeof props.error === "string" && props.error.trim().length > 0 ? props.error.trim() : null;
  const hasMore = props.hasMore === true;
  const totalCount =
    typeof props.totalCount === "number" && Number.isFinite(props.totalCount) && props.totalCount >= 0
      ? Math.floor(props.totalCount)
      : null;

  const tintBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.05);
  const tintSubtleBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.04 : 0.03);
  const tintHoverBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.11 : 0.08);
  const tintActiveBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.16 : 0.12);
  const hairline = parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.08);
  const accentBg = parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.2 : 0.14);
  const accentHoverBg = parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.26 : 0.18);
  const accentActiveBg = parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.32 : 0.24);
  const accentBorder = parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.42 : 0.34);
  const destructiveBg = parseColorToRgba(t.tokens.destructive, isDark ? 0.12 : 0.08);
  const destructiveBorder = parseColorToRgba(t.tokens.destructive, isDark ? 0.42 : 0.34);

  const pillHover = { backgroundColor: tintHoverBg };
  const pillActive = { backgroundColor: tintActiveBg };
  const accentPillHover = { backgroundColor: accentHoverBg };
  const accentPillActive = { backgroundColor: accentActiveBg };
  const primaryHover = { opacity: 0.92 };
  const primaryActive = { opacity: 0.82 };

  const sortPillStyle = (active: boolean) => ({
    flexDirection: "row" as const,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    minHeight: 44,
    minWidth: 44,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: active ? accentBorder : hairline,
    backgroundColor: active ? accentBg : tintBg,
    paddingLeft: 14,
    paddingRight: 14,
    paddingTop: 8,
    paddingBottom: 8,
  });

  const badgeStyle = {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: 4,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: hairline,
    backgroundColor: tintSubtleBg,
    paddingLeft: 8,
    paddingRight: 8,
    paddingTop: 3,
    paddingBottom: 3,
  };

  const actionButtonStyle = (primary: boolean) => ({
    flexDirection: "row" as const,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    gap: 6,
    minHeight: 44,
    minWidth: 44,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: primary ? accentBorder : hairline,
    backgroundColor: primary ? t.tokens.accent_vivid : tintBg,
    paddingLeft: 14,
    paddingRight: 14,
    paddingTop: 8,
    paddingBottom: 8,
  });

  const renderCommentCard = (comment: CommentsPanelComment, isReply: boolean) => {
    const author = comment.author ?? { name: "" };
    const authorName = safeLabel(author.name) || "Unknown";
    const avatarUrl = safeLabel(author.avatarUrl);
    const isCreator = author.isCreator === true;
    const isVerified = author.isVerified === true;
    const isPinned = comment.isPinned === true && !isReply;
    const isCreatorHearted = comment.isCreatorHearted === true;
    const replyCount = safeCount(comment.replyCount);
    const isExpanded = expandedIds.includes(comment.id);
    const isReplyLoading = loadingIds.includes(comment.id);
    const likeLabel = safeLabel(comment.likeLabel);
    const likeCount = safeCount(comment.likeCount);
    const likesText = likeLabel.length > 0 ? likeLabel : String(likeCount);
    const published = safeLabel(comment.publishedText);
    const replies: readonly CommentsPanelComment[] = Array.isArray(comment.replies)
      ? comment.replies
      : [];
    const canToggleReplies =
      !isReply && replyCount > 0 && typeof props.onToggleReplies === "function";
    const toggleReplies = () => {
      if (!canToggleReplies) return;
      props.onToggleReplies?.(comment.id, comment.replyContinuation);
    };

    return (
      <View
        testID={isReply ? `comment-reply-${comment.id}` : `comment-${comment.id}`}
        style={{
          gap: 8,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: hairline,
          backgroundColor: isReply ? tintSubtleBg : tintBg,
          padding: 12,
          marginLeft: isReply ? 12 : 0,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 10 }}>
          {avatarUrl.length > 0 ? (
            <Image
              src={avatarUrl}
              accessibilityLabel={`${authorName} avatar`}
              style={{
                width: 36,
                height: 36,
                borderRadius: 18,
                flexShrink: 0,
                objectFit: "cover",
                backgroundColor: tintBg,
              }}
            />
          ) : (
            <View
              accessibilityLabel={`${authorName} avatar`}
              style={{
                width: 36,
                height: 36,
                borderRadius: 18,
                flexShrink: 0,
                alignItems: "center",
                justifyContent: "center",
                borderWidth: 1,
                borderColor: hairline,
                backgroundColor: tintBg,
              }}
            >
              <PreetIcon name="user" size={16} color={t.tokens.ink_middle} />
            </View>
          )}

          <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <Text
                style={{
                  fontSize: 13,
                  lineHeight: 18,
                  fontWeight: "700",
                  color: t.tokens.ink_active,
                  ...singleLine,
                }}
              >
                {authorName}
              </Text>
              {isVerified ? (
                <View
                  accessibilityLabel="Verified"
                  style={{ flexDirection: "row", alignItems: "center", gap: 2 }}
                >
                  <PreetIcon name="check" size={11} color={t.tokens.ink_middle} />
                </View>
              ) : null}
              {isCreator ? (
                <View accessibilityLabel="Creator" style={badgeStyle}>
                  <PreetIcon name="check" size={11} color={t.tokens.accent_vivid} />
                  <Text style={{ fontSize: 10, fontWeight: "700", color: t.tokens.accent_vivid }}>
                    Creator
                  </Text>
                </View>
              ) : null}
              {isPinned ? (
                <View accessibilityLabel="Pinned comment" style={badgeStyle}>
                  <PreetIcon name="bookmark" size={11} color={t.tokens.accent_vivid} filled={true} />
                  <Text style={{ fontSize: 10, fontWeight: "700", color: t.tokens.accent_vivid }}>
                    Pinned
                  </Text>
                </View>
              ) : null}
              {published.length > 0 ? (
                <Text style={{ fontSize: 11, color: t.tokens.ink_distant }}>{published}</Text>
              ) : null}
            </View>

            <Text
              style={{
                fontSize: 13,
                lineHeight: 19,
                color: t.tokens.ink_near,
              }}
            >
              {typeof comment.text === "string" ? comment.text : ""}
            </Text>
          </View>
        </View>

        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            flexWrap: "wrap",
            paddingLeft: 46,
          }}
        >
          <View
            accessibilityLabel={`${likesText} likes`}
            style={{ flexDirection: "row", alignItems: "center", gap: 5 }}
          >
            <PreetIcon name="heart" size={12} color={t.tokens.ink_distant} />
            <Text
              style={{
                fontSize: 11,
                lineHeight: 15,
                fontWeight: "600",
                color: t.tokens.ink_middle,
                fontVariant: ["tabular-nums"],
              }}
            >
              {likesText}
            </Text>
          </View>

          {isCreatorHearted ? (
            <View
              accessibilityLabel="Hearted by creator"
              style={{ flexDirection: "row", alignItems: "center", gap: 4 }}
            >
              <PreetIcon name="heart" size={12} color={t.tokens.accent_vivid} filled={true} />
              <Text
                style={{ fontSize: 11, lineHeight: 15, fontWeight: "700", color: t.tokens.accent_vivid }}
              >
                Hearted
              </Text>
            </View>
          ) : null}

          {canToggleReplies ? (
            <View
              testID={`comment-replies-toggle-${comment.id}`}
              role="button"
              accessibilityLabel={
                isExpanded
                  ? `Hide ${replyCount} ${replyNoun(replyCount)}`
                  : `Show ${replyCount} ${replyNoun(replyCount)}`
              }
              accessibilityState={{ expanded: isExpanded, busy: isReplyLoading }}
              onPress={toggleReplies}
              onKeyDown={(event) => onActivateKey(event, toggleReplies)}
              hoverStyle={isExpanded ? accentPillHover : pillHover}
              activeStyle={isExpanded ? accentPillActive : pillActive}
              focusVisibleStyle={focusRing(t)}
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: 5,
                minHeight: 44,
                minWidth: 44,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: isExpanded ? accentBorder : hairline,
                backgroundColor: isExpanded ? accentBg : tintBg,
                paddingLeft: 12,
                paddingRight: 12,
                paddingTop: 8,
                paddingBottom: 8,
              }}
            >
              <PreetIcon
                name={isExpanded ? "chevron_up" : "chevron_down"}
                size={12}
                color={t.tokens.accent_vivid}
              />
              <Text
                style={{
                  fontSize: 11,
                  lineHeight: 15,
                  fontWeight: "700",
                  color: t.tokens.accent_vivid,
                  fontVariant: ["tabular-nums"],
                }}
              >
                {isExpanded ? "Hide replies" : `${replyCount} ${replyNoun(replyCount)}`}
              </Text>
            </View>
          ) : null}
        </View>

        {canToggleReplies && isExpanded ? (
          <View style={{ gap: 8, paddingLeft: 46 }}>
            {isReplyLoading ? (
              <Text
                role="status"
                accessibilityLiveRegion="polite"
                style={{ fontSize: 11, lineHeight: 16, color: t.tokens.ink_middle }}
              >
                Loading replies…
              </Text>
            ) : null}
            {!isReplyLoading && replies.length === 0 ? (
              <Text style={{ fontSize: 11, lineHeight: 16, color: t.tokens.ink_distant }}>
                No replies to show yet.
              </Text>
            ) : null}
            <Each of={replies} key={(reply) => reply.id}>
              {(reply) => renderCommentCard(reply(), true)}
            </Each>
            {!isReplyLoading && replyCount > replies.length ? (
              <View
                testID={`comment-load-more-replies-${comment.id}`}
                role="button"
                accessibilityLabel="Load more replies"
                onPress={() => props.onToggleReplies?.(comment.id, comment.replyContinuation)}
                onKeyDown={(event) =>
                  onActivateKey(event, () => props.onToggleReplies?.(comment.id, comment.replyContinuation))
                }
                hoverStyle={pillHover}
                activeStyle={pillActive}
                focusVisibleStyle={focusRing(t)}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  minHeight: 44,
                  minWidth: 44,
                  borderRadius: 12,
                  borderWidth: 1,
                  borderColor: hairline,
                  backgroundColor: tintBg,
                  paddingLeft: 12,
                  paddingRight: 12,
                  paddingTop: 8,
                  paddingBottom: 8,
                  alignSelf: "flex-start",
                }}
              >
                <Text style={{ fontSize: 11, lineHeight: 15, fontWeight: "700", color: t.tokens.accent_vivid }}>
                  Load more replies
                </Text>
              </View>
            ) : null}
          </View>
        ) : null}
      </View>
    );
  };

  return (
    <View testID="comments-panel" style={{ gap: 12 }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          flexWrap: "wrap",
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1, minWidth: 0 }}>
          <PreetIcon name="lyrics" size={16} color={t.tokens.accent_vivid} />
          <Text
            role="header"
            style={{
              fontSize: 15,
              lineHeight: 20,
              fontWeight: "700",
              color: t.tokens.ink_active,
              ...singleLine,
            }}
          >
            Comments
          </Text>
          {totalCount !== null ? (
            <Text
              style={{
                fontSize: 12,
                lineHeight: 16,
                fontWeight: "600",
                color: t.tokens.ink_distant,
                fontVariant: ["tabular-nums"],
              }}
            >
              {commentCountLabel(totalCount)}
            </Text>
          ) : null}
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Each of={SORT_OPTIONS} key={(option) => option.value}>
            {(option) => {
              const active = props.sortMode === option().value;
              const selectSort = () => props.onSortChange(option().value);
              return (
                <View
                  testID={`comments-sort-${option().value}`}
                  role="button"
                  accessibilityLabel={`Sort comments by ${option().label}`}
                  accessibilityState={{ selected: active }}
                  onPress={selectSort}
                  onKeyDown={(event) => onActivateKey(event, selectSort)}
                  hoverStyle={active ? accentPillHover : pillHover}
                  activeStyle={active ? accentPillActive : pillActive}
                  focusVisibleStyle={focusRing(t)}
                  style={sortPillStyle(active)}
                >
                  <Text
                    style={{
                      fontSize: 12,
                      lineHeight: 16,
                      fontWeight: "700",
                      color: active ? t.tokens.accent_vivid : t.tokens.ink_near,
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

      {errorText !== null ? (
        <View
          role="alert"
          testID="comments-error"
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 10,
            flexWrap: "wrap",
            borderRadius: 12,
            borderWidth: 1,
            borderColor: destructiveBorder,
            backgroundColor: destructiveBg,
            paddingLeft: 12,
            paddingRight: 12,
            paddingTop: 10,
            paddingBottom: 10,
          }}
        >
          <PreetIcon name="alert_circle" size={16} color={t.tokens.destructive} />
          <Text
            style={{
              flex: 1,
              minWidth: 120,
              fontSize: 12,
              lineHeight: 17,
              fontWeight: "600",
              color: t.tokens.ink_active,
            }}
          >
            {errorText}
          </Text>
          {typeof props.onRetry === "function" ? (
            <View
              testID="comments-retry"
              role="button"
              accessibilityLabel="Retry loading comments"
              onPress={() => props.onRetry?.()}
              onKeyDown={(event) => onActivateKey(event, () => props.onRetry?.())}
              hoverStyle={primaryHover}
              activeStyle={primaryActive}
              focusVisibleStyle={focusRing(t)}
              style={actionButtonStyle(true)}
            >
              <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: "700", color: t.tokens.on_accent }}>
                Retry
              </Text>
            </View>
          ) : null}
        </View>
      ) : null}

      {loading && comments.length === 0 ? (
        <View
          testID="comments-loading"
          role="status"
          accessibilityLiveRegion="polite"
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: hairline,
            backgroundColor: tintBg,
            padding: 16,
          }}
        >
          <PreetIcon name="lyrics" size={15} color={t.tokens.ink_distant} />
          <Text style={{ fontSize: 12, lineHeight: 17, fontWeight: "600", color: t.tokens.ink_middle }}>
            Loading comments…
          </Text>
        </View>
      ) : null}

      {!loading && errorText === null && comments.length === 0 ? (
        <View
          testID="comments-empty"
          style={{
            alignItems: "center",
            gap: 6,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: hairline,
            backgroundColor: tintSubtleBg,
            padding: 20,
          }}
        >
          <PreetIcon name="lyrics" size={18} color={t.tokens.ink_distant} />
          <Text style={{ fontSize: 12, lineHeight: 17, fontWeight: "600", color: t.tokens.ink_middle }}>
            No comments yet
          </Text>
          <Text style={{ fontSize: 11, lineHeight: 15, color: t.tokens.ink_distant, textAlign: "center" }}>
            Comments from this video will show up here.
          </Text>
        </View>
      ) : null}

      {comments.length > 0 ? (
        <View testID="comments-list" style={{ gap: 8 }}>
          <Each of={comments} key={(comment) => comment.id}>
            {(comment) => renderCommentCard(comment(), false)}
          </Each>
        </View>
      ) : null}

      {hasMore && typeof props.onLoadMore === "function" ? (
        <View
          testID="comments-load-more"
          role="button"
          accessibilityLabel="Load more comments"
          accessibilityState={{ busy: loadingMore }}
          onPress={() => {
            if (loadingMore) return;
            props.onLoadMore?.();
          }}
          onKeyDown={(event) =>
            onActivateKey(event, () => {
              if (loadingMore) return;
              props.onLoadMore?.();
            })
          }
          hoverStyle={pillHover}
          activeStyle={pillActive}
          focusVisibleStyle={focusRing(t)}
          style={actionButtonStyle(false)}
        >
          <PreetIcon name="chevron_down" size={12} color={t.tokens.accent_vivid} />
          <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: "700", color: t.tokens.accent_vivid }}>
            {loadingMore ? "Loading more…" : "Load more comments"}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

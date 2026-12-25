import { Text, View } from "nsh";
import type { YtMusicExploreItem, YtMusicExploreSection, YtMusicTrack } from "../../live_media";
import type { ResolvedTheme } from "../../themes";
import { exploreItemToTrack, selectBrowseViewState } from "./browse_helpers";
import {
  ArtworkGrid,
  BrowseSkeleton,
  BrowseState,
  createBrowseStyles,
  SectionHeader,
} from "./BrowsePrimitives";
import { TrackCard } from "./TrackCard";

export interface ExploreViewProps {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly sections: readonly YtMusicExploreSection[];
  readonly loading: boolean;
  readonly error?: string | null;
  readonly activeTrackId?: string | null;
  readonly onRetry?: () => void;
  readonly onRefresh?: () => void;
  readonly onPlayTrack: (track: YtMusicTrack) => void;
  readonly onQueueNext?: (track: YtMusicTrack) => void;
  readonly onAddToQueue?: (track: YtMusicTrack) => void;
  readonly onOpenLyrics?: (track: YtMusicTrack) => void;
  readonly onOpenCollection: (browseId: string, title: string) => void;
  readonly onShowAllSection?: (section: YtMusicExploreSection) => void;
}

export function ExploreView(props: ExploreViewProps) {
  const {
    theme: t,
    allowAmbient,
    sections,
    loading,
    error,
    onRetry,
    onRefresh,
    onPlayTrack,
    onQueueNext,
    onAddToQueue,
    onOpenLyrics,
    onOpenCollection,
    onShowAllSection,
  } = props;

  const s = createBrowseStyles(t, allowAmbient);
  const viewState = selectBrowseViewState({ loading, error, count: sections.length });
  const singleLine = { numberOfLines: 1, textOverflow: "ellipsis" as const };

  const handleOpenItem = (item: YtMusicExploreItem, sectionTitle: string) => {
    const track = exploreItemToTrack(item, sectionTitle);
    if (track) {
      onPlayTrack(track);
      return;
    }
    const browseId = (item.browseId ?? "").trim();
    if (browseId) onOpenCollection(browseId, item.title);
  };

  return (
    <View testID="explore-view" style={{ gap: 24 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={{ fontSize: 26, fontWeight: "700", color: t.tokens.ink_active }}>Explore</Text>
          <Text style={{ fontSize: 13, color: t.tokens.ink_distant }}>
            New releases, moods, genres, and trending shelves
          </Text>
        </View>
        {onRefresh ? (
          <View
            role="button"
            testID="explore-refresh-button"
            onPress={onRefresh}
            {...s.interactiveStates}
            style={{
              borderRadius: 10,
              borderWidth: 1,
              borderColor: t.tokens.border,
              backgroundColor: s.elevatedBg,
              paddingLeft: 14,
              paddingRight: 14,
              paddingTop: 7,
              paddingBottom: 7,
            }}
          >
            <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_near }}>
              {loading ? "Refreshing…" : "Refresh"}
            </Text>
          </View>
        ) : null}
      </View>

      {error && sections.length > 0 ? (
        <BrowseState
          theme={t}
          allowAmbient={allowAmbient}
          kind="error"
          title="Could not refresh Explore"
          message={error}
          actionLabel={onRetry ? "Retry" : undefined}
          onAction={onRetry}
          testID="explore-refresh-error"
        />
      ) : null}

      {viewState === "loading" ? (
        <BrowseSkeleton theme={t} allowAmbient={allowAmbient} cards={6} rows={0} testID="explore-skeleton" />
      ) : null}

      {viewState === "error" ? (
        <BrowseState
          theme={t}
          allowAmbient={allowAmbient}
          kind="error"
          title="Couldn't load Explore"
          message={error ?? "Check your connection and try again."}
          actionLabel={onRetry ? "Retry" : undefined}
          onAction={onRetry}
          testID="explore-error-state"
        />
      ) : null}

      {viewState === "empty" ? (
        <BrowseState
          theme={t}
          allowAmbient={allowAmbient}
          kind="empty"
          title="No Explore shelves available"
          message="Try refreshing in a moment."
          actionLabel={onRetry ?? onRefresh ? "Refresh" : undefined}
          onAction={onRetry ?? onRefresh}
          testID="explore-empty-state"
        />
      ) : null}

      {viewState === "ready"
        ? sections.map((section) => (
            <View testID={`explore-section-${section.title}`} style={{ gap: 12 }}>
              <SectionHeader
                theme={t}
                allowAmbient={allowAmbient}
                title={section.title}
                onShowAll={onShowAllSection ? () => onShowAllSection(section) : undefined}
              />
              <ArtworkGrid>
                {section.items.map((item) => {
                  if (item.kind === "mood" && item.browseId && !item.videoId) {
                    const browseId = item.browseId;
                    return (
                      <View
                        role="button"
                        accessibilityLabel={item.title}
                        onPress={() => onOpenCollection(browseId, item.title)}
                        {...s.interactiveStates}
                        style={{
                          minWidth: 148,
                          borderRadius: 12,
                          borderWidth: 1,
                          borderColor: t.tokens.border,
                          backgroundColor: s.surfaceBg,
                          paddingLeft: 16,
                          paddingRight: 16,
                          paddingTop: 12,
                          paddingBottom: 12,
                          gap: 2,
                        }}
                      >
                        <Text style={{ fontSize: 13, fontWeight: "600", color: t.tokens.ink_active, ...singleLine }}>
                          {item.title}
                        </Text>
                        {item.subtitle ? (
                          <Text style={{ fontSize: 11, color: t.tokens.ink_distant, ...singleLine }}>
                            {item.subtitle}
                          </Text>
                        ) : null}
                      </View>
                    );
                  }
                  return (
                    <TrackCard
                      theme={t}
                      allowAmbient={allowAmbient}
                      title={item.title}
                      subtitle={item.subtitle}
                      thumbnailUrl={item.thumbnailUrl}
                      track={exploreItemToTrack(item, section.title)}
                      onPress={() => handleOpenItem(item, section.title)}
                      onPlayNow={onPlayTrack}
                      onPlayNext={onQueueNext}
                      onAddToQueue={onAddToQueue}
                      onOpenLyrics={onOpenLyrics}
                    />
                  );
                })}
              </ArtworkGrid>
            </View>
          ))
        : null}
    </View>
  );
}

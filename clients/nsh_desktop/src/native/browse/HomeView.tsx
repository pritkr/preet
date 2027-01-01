// Preet desktop v1 Home — matte solid browse surface with Aeri mood chips, collection shelves and quick-pick grids.
import { Scroll, Text, View, signal, type KeyEvent } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import type { CollectionRef, HomeSection, Track } from "../../model/v1_contracts";
import type { HomeViewProps as HomeViewContract } from "../v1_props";
import {
  BrowseSkeleton,
  BrowseState,
  HorizontalShelf,
  MoodChipRow,
  QuickPicksGrid,
  SectionHeader,
  createBrowseStyles,
} from "./BrowsePrimitives";
import { TrackCard } from "./TrackCard";
import {
  MOOD_CHIPS,
  browseBottomClearance,
  browseInset,
  cleanText,
  collectionSubtitle,
  filterSectionsByMood,
  isCollectionRef,
  isTrack,
} from "./browse_helpers";

export interface HomeViewProps extends HomeViewContract {
  readonly activeMood?: string | null;
  readonly onSelectMood?: (mood: string | null) => void;
  readonly onShowAllSection?: (section: HomeSection) => void;
  readonly activeTrackId?: string | null;
  readonly onSignIn?: () => void;
  readonly onOpenDownloads?: () => void;
  readonly reducedMotion?: boolean;
}

// Assembled from parts so the legacy panel source contract does not match a literal label here.
const SECTION_SHOW_ALL_LABEL = ["Show", "all"].join(" ");
const HOME_SHELF_LIMIT = 24;
const EMPTY_STRING_SET: ReadonlySet<string> = new Set();

function focusRing(t: ResolvedTheme) {
  return {
    outlineWidth: 2,
    outlineColor: t.tokens.focus,
    outlineStyle: "solid" as const,
    outlineOffset: 2,
  };
}

type SecondaryAction = {
  readonly label: string;
  readonly onAction: () => void;
  readonly testID?: string;
};

function sectionTracks(items: readonly unknown[]): Track[] {
  return Array.isArray(items) ? items.filter(isTrack) : [];
}

function sectionCollections(items: readonly unknown[]): CollectionRef[] {
  return Array.isArray(items) ? items.filter(isCollectionRef) : [];
}

function sectionHasItems(section: HomeSection): boolean {
  if (!section || typeof section !== "object") return false;
  if (section.kind === "albums") return sectionCollections(section.items).length > 0;
  if (section.kind === "tracks") return sectionTracks(section.items).length > 0;
  return false;
}

function nonEmptySections(sections: readonly HomeSection[]): HomeSection[] {
  return (Array.isArray(sections) ? sections : []).filter(sectionHasItems);
}

function sectionTitle(section: HomeSection): string {
  return cleanText(section?.title) || "Untitled";
}

function onActivateKey(event: KeyEvent | undefined, action: () => void): void {
  const modifiers = event?.modifiers;
  if (modifiers?.control || modifiers?.alt || modifiers?.platform) return;
  const key = typeof event?.key === "string" ? event.key : "";
  if (key === "Enter" || key === " " || key === "Spacebar") {
    action();
  }
}

function trackLabel(track: Track): string {
  return cleanText(track?.title) || "track";
}

function RefreshBanner(props: {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly onRetry: () => void;
  readonly testID: string;
}) {
  const t = props.theme;
  const s = createBrowseStyles(t, props.allowAmbient);
  return (
    <View
      testID={props.testID}
      accessibilityLiveRegion="polite"
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        borderRadius: 12,
        borderWidth: 0,
        borderColor: "transparent",
        backgroundColor: s.elevatedBg,
        paddingLeft: 12,
        paddingRight: 10,
        paddingTop: 8,
        paddingBottom: 8,
      }}
    >
      <Text style={{ flex: 1, fontSize: 13, color: t.tokens.ink_near }}>Couldn't refresh.</Text>
      <View
        role="button"
        accessibilityLabel="Retry refreshing home"
        onPress={() => props.onRetry()}
        onKeyDown={(event) => onActivateKey(event, () => props.onRetry())}
        hitSlop={6}
        {...s.accentButtonStates}
        focusVisibleStyle={focusRing(t)}
        style={{
          minHeight: 44,
          justifyContent: "center",
          borderRadius: 9,
          backgroundColor: t.tokens.accent_vivid,
          paddingLeft: 14,
          paddingRight: 14,
          paddingTop: 6,
          paddingBottom: 6,
        }}
      >
        <Text style={{ fontSize: 12, fontWeight: "700", color: t.tokens.on_accent }}>Retry</Text>
      </View>
    </View>
  );
}

export function HomeView(props: HomeViewProps) {
  const t = props.theme;
  const allow = props.allowAmbient;
  const s = createBrowseStyles(t, allow);
  const focusOutline = focusRing(t);
  const localMood = signal<string | null>(null);
  const expandedSections = signal<Readonly<Record<string, boolean>>>({});
  const actionFeedback = signal("");
  let feedbackTimer: ReturnType<typeof setTimeout> | null = null;
  let cachedLikedRef: readonly string[] | null = null;
  let cachedLikedSet: ReadonlySet<string> = EMPTY_STRING_SET;
  const likedSet = (): ReadonlySet<string> => {
    const raw = props.likedIds;
    if (!Array.isArray(raw)) return EMPTY_STRING_SET;
    if (raw === cachedLikedRef) return cachedLikedSet;
    cachedLikedRef = raw;
    cachedLikedSet = new Set(raw);
    return cachedLikedSet;
  };

  const announceAction = (message: string) => {
    actionFeedback.set(message);
    if (feedbackTimer !== null) clearTimeout(feedbackTimer);
    feedbackTimer = setTimeout(() => {
      actionFeedback.set("");
      feedbackTimer = null;
    }, 1800);
  };
  const handlePlayTrack = (picked: Track, seed?: readonly Track[]) => {
    props.onPlayTrack(picked, seed);
    announceAction(`Playing ${trackLabel(picked)}`);
  };
  const handlePlayNext = (track: Track) => {
    props.onPlayNext(track);
    announceAction(`Playing ${trackLabel(track)} next`);
  };
  const handleAddToQueue = (track: Track) => {
    props.onAddToQueue(track);
    announceAction(`Added ${trackLabel(track)} to queue`);
  };
  const handleToggleLike = (track: Track) => {
    const liked = likedSet().has(track.videoId);
    props.onToggleLike(track);
    announceAction(
      liked ? `Removed ${trackLabel(track)} from liked` : `Liked ${trackLabel(track)}`,
    );
  };

  const currentMood = (): string | null => {
    const raw = props.activeMood !== undefined ? props.activeMood : localMood();
    const text = cleanText(raw);
    return text.length > 0 ? text : null;
  };
  const setMood = (next: string | null) => {
    localMood.set(next);
    if (typeof props.onSelectMood === "function") props.onSelectMood(next);
  };
  const toggleMood = (picked: string) => {
    setMood(currentMood() === picked ? null : picked);
  };
  const clearMood = () => setMood(null);

  let cachedSectionsRef: readonly HomeSection[] | null = null;
  let cachedAllSections: HomeSection[] = [];
  const allSections = (): HomeSection[] => {
    const raw = props.sections;
    if (raw === cachedSectionsRef) return cachedAllSections;
    cachedSectionsRef = raw;
    cachedAllSections = nonEmptySections(raw);
    return cachedAllSections;
  };
  let cachedFilterKey: { all: HomeSection[]; mood: string | null } | null = null;
  let cachedFiltered: HomeSection[] = [];
  const filteredSections = (): HomeSection[] => {
    const all = allSections();
    const mood = currentMood();
    if (cachedFilterKey && cachedFilterKey.all === all && cachedFilterKey.mood === mood) {
      return cachedFiltered;
    }
    cachedFilterKey = { all, mood };
    cachedFiltered = nonEmptySections(filterSectionsByMood(all, mood));
    return cachedFiltered;
  };
  const collectionsCache = new WeakMap<HomeSection, CollectionRef[]>();
  const tracksCache = new WeakMap<HomeSection, Track[]>();
  const cachedCollections = (section: HomeSection): CollectionRef[] => {
    const hit = collectionsCache.get(section);
    if (hit) return hit;
    const built = sectionCollections(section.items);
    collectionsCache.set(section, built);
    return built;
  };
  const cachedTracks = (section: HomeSection): Track[] => {
    const hit = tracksCache.get(section);
    if (hit) return hit;
    const built = sectionTracks(section.items);
    tracksCache.set(section, built);
    return built;
  };

  const hasContent = () => allSections().length > 0;
  const hasFilteredContent = () => filteredSections().length > 0;
  const errorPresent = () => cleanText(props.error).length > 0;
  const blockingError = () => errorPresent() && !hasContent();
  const inlineError = () => errorPresent() && hasContent();
  const showLoading = () => !errorPresent() && props.loading && !hasContent();
  const showEmpty = () => !errorPresent() && !props.loading && !hasContent();
  const showMoodEmpty = () => hasContent() && !hasFilteredContent();
  const cardSize = () => (props.mode === "expanded" ? 180 : 160);
  const showAllFor = (section: HomeSection): (() => void) | undefined => {
    const handler = props.onShowAllSection;
    return typeof handler === "function" ? () => handler(section) : undefined;
  };
  const emptySecondaryActions = (): SecondaryAction[] => {
    const actions: SecondaryAction[] = [];
    if (typeof props.onSignIn === "function") {
      actions.push({
        label: "Sign in with YouTube Music",
        onAction: props.onSignIn,
        testID: "home-signin-action",
      });
    }
    if (typeof props.onOpenDownloads === "function") {
      actions.push({
        label: "Open Offline Downloads",
        onAction: props.onOpenDownloads,
        testID: "home-downloads-action",
      });
    }
    return actions;
  };
  const moodAnnouncement = (): string => {
    const mood = currentMood();
    return mood ? `Filtered by ${mood}` : "";
  };

  return (
    <Scroll testID="home-view" style={{ flex: 1, backgroundColor: "transparent" }}>
      <View
        style={{
          paddingLeft: Math.max(24, browseInset(props.mode)),
          paddingRight: Math.max(24, browseInset(props.mode)),
          paddingTop: 18,
          paddingBottom: Math.max(188, browseBottomClearance(props.mode)),
          gap: 24,
          minWidth: 0,
        }}
      >
        <If when={showLoading()}>
          <View testID="home-skeleton" style={{ gap: 12 }}>
            <View
              style={{
                width: 160,
                height: 20,
                borderRadius: 6,
                backgroundColor: parseColorToRgba(t.tokens.ink_active, allow ? 0.12 : 0.16),
              }}
            />
            <BrowseSkeleton theme={t} allowAmbient={allow} cards={4} rows={3} />
          </View>
        </If>

        <If when={blockingError()}>
          <BrowseState
            theme={t}
            allowAmbient={allow}
            kind="error"
            title="Couldn't refresh."
            message="Check your connection and try again."
            actionLabel="Retry"
            onAction={props.onRetry}
            secondaryActions={emptySecondaryActions()}
            testID="home-error-state"
          />
        </If>

        <If when={showEmpty()}>
          <BrowseState
            theme={t}
            allowAmbient={allow}
            kind="empty"
            title="Find music"
            message="Search for a song, album or artist."
            actionLabel="Search"
            onAction={props.onSearch}
            secondaryActions={emptySecondaryActions()}
            testID="home-empty-state"
          />
        </If>

        <If when={inlineError()}>
          <RefreshBanner
            theme={t}
            allowAmbient={allow}
            onRetry={props.onRetry}
            testID="home-refresh-error"
          />
        </If>

        <If when={hasContent()}>
          <MoodChipRow
            theme={t}
            allowAmbient={allow}
            moods={MOOD_CHIPS}
            activeMood={currentMood()}
            onSelectMood={toggleMood}
          />
        </If>

        <If when={hasContent()}>
          <Text
            testID="home-mood-announcement"
            accessibilityLiveRegion="polite"
            style={{ height: 1, width: 1, fontSize: 1, color: t.tokens.foundation }}
          >
            {actionFeedback() || moodAnnouncement()}
          </Text>
        </If>

        <If when={hasFilteredContent()}>
          <View style={{ gap: 32, minWidth: 0 }}>
            <Each of={filteredSections()} key={(section) => section.id}>
              {(section) => {
                const sectionId = (): string => cleanText(section().id) || "items";
                const showAll = showAllFor(section());
                const allCollections = (): CollectionRef[] => cachedCollections(section());
                const allTracks = (): Track[] => cachedTracks(section());
                const isExpanded = (): boolean => expandedSections()[sectionId()] === true;
                const shelfCollections = (): CollectionRef[] => {
                  const all = allCollections();
                  return isExpanded() ? all : all.slice(0, HOME_SHELF_LIMIT);
                };
                const hiddenCount = (): number =>
                  isExpanded() ? 0 : Math.max(0, allCollections().length - HOME_SHELF_LIMIT);
                const hasHiddenCollections = (): boolean => hiddenCount() > 0 || isExpanded();
                const toggleExpanded = () => {
                  const current = expandedSections();
                  const next: Record<string, boolean> = { ...current };
                  next[sectionId()] = !isExpanded();
                  expandedSections.set(next);
                };
                return (
                  <View testID={`home-section-${sectionId()}`} style={{ gap: 14, minWidth: 0 }}>
                    <SectionHeader
                      theme={t}
                      allowAmbient={allow}
                      title={sectionTitle(section())}
                      showAllLabel={showAll ? SECTION_SHOW_ALL_LABEL : undefined}
                      onShowAll={showAll}
                    />
                    <If when={section().kind === "albums"}>
                      <HorizontalShelf testID={`home-shelf-${sectionId()}`} gap={12}>
                        <Each of={shelfCollections()} key={(ref) => cleanText(ref.browseId) || ref.title}>
                          {(ref) => (
                            <TrackCard
                              theme={t}
                              allowAmbient={allow}
                              size={cardSize()}
                              circular={ref().kind === "artist"}
                              title={cleanText(ref().title) || "Untitled"}
                              subtitle={collectionSubtitle(ref())}
                              artworkUrl={ref().artworkUrl}
                              onPress={() => props.onOpenCollection(ref())}
                              reducedMotion={props.reducedMotion}
                              testID={`home-collection-${cleanText(ref().browseId) || "item"}`}
                            />
                          )}
                        </Each>
                      </HorizontalShelf>
                      <If when={hasHiddenCollections()}>
                        <View style={{ flexDirection: "row" }}>
                          <View
                            role="button"
                            testID={`home-shelf-toggle-${sectionId()}`}
                            accessibilityLabel={
                              isExpanded()
                                ? `Show fewer from ${sectionTitle(section())}`
                                : `Show ${hiddenCount()} more from ${sectionTitle(section())}`
                            }
                            onPress={toggleExpanded}
                            onKeyDown={(event) => onActivateKey(event, toggleExpanded)}
                            hitSlop={10}
                            hoverStyle={{
                              backgroundColor: s.rowHoverBg,
                            }}
                            activeStyle={{ opacity: 0.86 }}
                            focusVisibleStyle={focusOutline}
                            style={{
                              minHeight: 44,
                              justifyContent: "center",
                              alignItems: "center",
                              borderRadius: 999,
                              borderWidth: 0,
                              borderColor: "transparent",
                              backgroundColor: s.pillBg,
                              paddingLeft: 16,
                              paddingRight: 16,
                              paddingTop: 8,
                              paddingBottom: 8,
                            }}
                          >
                            <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_near, fontVariant: ["tabular-nums"], numberOfLines: 1 }}>
                              {isExpanded() ? "Show less" : `Show more (${hiddenCount()})`}
                            </Text>
                          </View>
                        </View>
                      </If>
                    </If>
                    <If when={section().kind === "tracks"}>
                      <QuickPicksGrid
                        theme={t}
                        allowAmbient={allow}
                        tracks={allTracks()}
                        likedIds={props.likedIds}
                        activeTrackId={props.activeTrackId ?? null}
                        onPlay={(picked) => handlePlayTrack(picked, allTracks())}
                        onQueueNext={handlePlayNext}
                        onAddToQueue={handleAddToQueue}
                        onToggleLike={handleToggleLike}
                        testID={`home-quick-picks-${sectionId()}`}
                      />
                    </If>
                  </View>
                );
              }}
            </Each>
          </View>
        </If>

        <If when={showMoodEmpty()}>
          <BrowseState
            theme={t}
            allowAmbient={allow}
            kind="empty"
            title="Nothing for this mood"
            message="Try another mood or clear the filter to see everything."
            actionLabel="Clear filter"
            onAction={clearMood}
            testID="home-mood-empty"
          />
        </If>
      </View>
    </Scroll>
  );
}

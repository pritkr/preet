// Preet desktop v1 Explore — new releases carousel, charts, remaining shelves, and moods & genres grid.
import { Scroll, Text, View, signal, type KeyEvent, type ViewRef } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import type { CollectionRef, HomeSection, Track } from "../../model/v1_contracts";
import type { LayoutMode } from "../v1_props";
import {
  ArtworkGrid,
  BrowseSkeleton,
  BrowseState,
  HorizontalShelf,
  QuickPicksGrid,
  SectionHeader,
  createBrowseStyles,
} from "./BrowsePrimitives";
import { TrackCard } from "./TrackCard";
import {
  TRENDING_CATEGORIES,
  TRENDING_REGIONS,
  loadTrendingPreferences,
  normalizeRegionCode,
  normalizeTrendingCategory,
  saveTrendingPreferences,
  type TrendingCategoryId,
  type TrendingPrefsStorage,
} from "../../api/discovery";
import {
  MOOD_CHIPS,
  browseBottomClearance,
  browseInset,
  cleanText,
  collectionSubtitle,
  formatLiveBadgeA11y,
  formatLiveBadgeLabel,
  isCollectionRef,
  isOfflineError,
  isTrack,
  resolveLiveStreamStatus,
  type LiveStreamStatus,
} from "./browse_helpers";

export interface BrowseExploreViewProps {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly mode: LayoutMode;
  readonly sections: readonly HomeSection[];
  readonly loading: boolean;
  readonly error: string | null;
  readonly onRetry: () => void;
  readonly onPlayTrack: (track: Track, seed?: readonly Track[]) => void;
  readonly onPlayNext: (track: Track) => void;
  readonly onAddToQueue: (track: Track) => void;
  readonly onOpenCollection: (ref: CollectionRef) => void;
  readonly likedIds: readonly string[];
  readonly onToggleLike: (track: Track) => void;
  readonly onSelectMood?: (mood: string) => void;
  readonly onSearch?: () => void;
  readonly onSignIn?: () => void;
  readonly onOpenDownloads?: () => void;
  readonly reducedMotion?: boolean;
  readonly activeTrackId?: string | null;
  readonly activeRegion?: string;
  readonly onRegionChange?: (regionCode: string) => void;
  readonly activeCategory?: string;
  readonly onCategoryChange?: (categoryId: TrendingCategoryId) => void;
  readonly trendingStorage?: TrendingPrefsStorage | null;
  readonly onOpenShorts?: () => void;
}

export type ExploreViewProps = BrowseExploreViewProps;

/** Shared keyboard focus ring across every interactive surface in Explore. */
function focusRing(t: ResolvedTheme) {
  return {
    outlineWidth: 2,
    outlineColor: t.tokens.focus,
    outlineStyle: "solid" as const,
    outlineOffset: 2,
  };
}

const MOOD_LIST: readonly string[] = MOOD_CHIPS;
const EXPLORE_SHELF_LIMIT = 24;
const EMPTY_STRING_SET: ReadonlySet<string> = new Set();

function sectionBuckets(section: HomeSection): { readonly refs: CollectionRef[]; readonly tracks: Track[] } {
  const items = section && Array.isArray(section.items) ? section.items : [];
  const refs: CollectionRef[] = [];
  const tracks: Track[] = [];
  for (const item of items) {
    if (isCollectionRef(item)) refs.push(item);
    else if (isTrack(item)) tracks.push(item);
  }
  return { refs, tracks };
}

function createSectionBucketCache() {
  const cache = new WeakMap<HomeSection, { readonly refs: CollectionRef[]; readonly tracks: Track[] }>();
  return (section: HomeSection) => {
    const cached = cache.get(section);
    if (cached) return cached;
    const built = sectionBuckets(section);
    cache.set(section, built);
    return built;
  };
}

function onActivateKey(event: KeyEvent | undefined, action: () => void): void {
  const modifiers = event?.modifiers;
  if (modifiers?.control || modifiers?.alt || modifiers?.platform) return;
  const key = typeof event?.key === "string" ? event.key : "";
  if (key === "Enter" || key === " " || key === "Spacebar") {
    action();
  }
}

/** Maps an arrow/Home/End key to the next chip index (wrapping), or null for other keys. */
function navigationTarget(event: KeyEvent, current: number, count: number): number | null {
  if (count <= 0) return null;
  const modifiers = event?.modifiers;
  if (modifiers?.control || modifiers?.alt || modifiers?.platform) return null;
  const key = typeof event?.key === "string" ? event.key : "";
  if (key === "ArrowRight" || key === "ArrowDown") return (current + 1) % count;
  if (key === "ArrowLeft" || key === "ArrowUp") return (current - 1 + count) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}

function trackLabel(track: Track): string {
  return cleanText(track?.title) || "track";
}

function sectionRefs(section: HomeSection): CollectionRef[] {
  const items = section && Array.isArray(section.items) ? section.items : [];
  return items.filter(isCollectionRef);
}

function sectionTracks(section: HomeSection): Track[] {
  const items = section && Array.isArray(section.items) ? section.items : [];
  return items.filter(isTrack);
}

function sectionHasItems(section: HomeSection): boolean {
  if (!section || typeof section !== "object") return false;
  return sectionRefs(section).length > 0 || sectionTracks(section).length > 0;
}

function sectionText(section: HomeSection): string {
  return `${cleanText(section?.id)} ${cleanText(section?.title)}`.toLowerCase();
}

function matchesNewReleases(section: HomeSection): boolean {
  const text = sectionText(section);
  return text.includes("release") || /\bnew\b/.test(text) || text.includes("latest");
}

function matchesCharts(section: HomeSection): boolean {
  const text = sectionText(section);
  return text.includes("chart") || text.includes("top ");
}

/** Visible, non-empty sections in source order. */
function visibleSections(sections: readonly HomeSection[]): HomeSection[] {
  return (Array.isArray(sections) ? sections : []).filter(sectionHasItems);
}

/** Collection-style sections (those carrying CollectionRefs) in source order. */
function collectionSections(sections: readonly HomeSection[]): HomeSection[] {
  return visibleSections(sections).filter((section) => sectionRefs(section).length > 0);
}

function pickNewSection(sections: readonly HomeSection[]): HomeSection | null {
  const collections = collectionSections(sections);
  return collections.find(matchesNewReleases) ?? collections[0] ?? null;
}

function pickChartSection(sections: readonly HomeSection[]): HomeSection | null {
  const collections = collectionSections(sections);
  const newSection = pickNewSection(sections);
  const matched = collections.find((section) => section !== newSection && matchesCharts(section));
  if (matched) return matched;
  return collections.find((section) => section !== newSection) ?? null;
}

function cardSizeFor(mode: LayoutMode): number {
  return mode === "expanded" ? 172 : 152;
}

function moodSlug(mood: string): string {
  return cleanText(mood).toLowerCase().replace(/\s+/g, "-");
}

/** Theme-derived accent palette for mood chip left rules; semantic tokens only. */
function moodAccentPalette(t: ResolvedTheme): readonly string[] {
  return [
    parseColorToRgba(t.tokens.accent_vivid, 0.92),
    parseColorToRgba(t.tokens.ambient_primary, 0.92),
    parseColorToRgba(t.tokens.ambient_secondary, 0.92),
    parseColorToRgba(t.tokens.status_ok, 0.92),
    parseColorToRgba(t.tokens.status_warning, 0.92),
    parseColorToRgba(t.tokens.destructive, 0.92),
  ];
}

/** Compact solid Live / Upcoming pill; semantic tokens only, zero blur. */
function LiveBadge(props: {
  readonly theme: ResolvedTheme;
  readonly status?: LiveStreamStatus;
  readonly testID?: string;
}) {
  const t = props.theme;
  const isUpcoming = props.status?.isUpcoming === true && props.status?.isLive !== true;
  const viewerCount = cleanText(props.status?.viewerCountLabel);
  const label =
    formatLiveBadgeLabel(props.status) ||
    (isUpcoming ? "UPCOMING" : viewerCount.length > 0 ? `LIVE · ${viewerCount}` : "LIVE");
  const a11y = formatLiveBadgeA11y(props.status) || (isUpcoming ? "Upcoming" : "Live");
  return (
    <View
      testID={props.testID ?? "live-badge"}
      accessibilityLabel={a11y}
      style={{
        minHeight: 22,
        flexShrink: 0,
        alignSelf: "center",
        justifyContent: "center",
        borderRadius: 999,
        backgroundColor: isUpcoming ? t.tokens.status_warning : t.tokens.destructive,
        paddingLeft: 8,
        paddingRight: 8,
        paddingTop: 3,
        paddingBottom: 3,
      }}
    >
      <Text
        style={{
          fontSize: 10,
          fontWeight: "800",
          letterSpacing: 0.9,
          color: t.tokens.on_accent,
          fontVariant: ["tabular-nums"],
          numberOfLines: 1,
        }}
      >
        {label}
      </Text>
    </View>
  );
}

/** Pills for the Explore region (GL) and category switcher bar. */
function SwitcherChip(props: {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly label: string;
  readonly accessibilityLabel: string;
  readonly selected: boolean;
  readonly testID: string;
  readonly onPress: () => void;
  readonly onKeyDown?: (event: KeyEvent) => void;
  readonly setRef?: (node: ViewRef) => void;
}) {
  const t = props.theme;
  const s = createBrowseStyles(t, props.allowAmbient);
  return (
    <View
      ref={props.setRef}
      role="button"
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ selected: props.selected }}
      onPress={() => props.onPress()}
      onKeyDown={(event) => {
        if (props.onKeyDown) props.onKeyDown(event);
        onActivateKey(event, () => props.onPress());
      }}
      hoverStyle={{
        backgroundColor: props.selected
          ? t.tokens.ink_active
          : parseColorToRgba(t.tokens.ink_active, s.isDark ? 0.16 : 0.10),
      }}
      activeStyle={{ opacity: 0.86 }}
      focusVisibleStyle={focusRing(t)}
      style={{
        minHeight: 44,
        minWidth: 44,
        flexShrink: 0,
        justifyContent: "center",
        borderRadius: 999,
        borderWidth: 0,
        borderColor: "transparent",
        backgroundColor: props.selected ? t.tokens.ink_active : s.chipBg,
        paddingLeft: 14,
        paddingRight: 14,
        paddingTop: 8,
        paddingBottom: 8,
      }}
    >
      <Text
        style={{
          fontSize: 12,
          fontWeight: props.selected ? "700" : "600",
          color: props.selected ? t.tokens.foundation : t.tokens.ink_active,
          numberOfLines: 1,
        }}
      >
        {props.label}
      </Text>
    </View>
  );
}

function ExploreSwitcher(props: {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly activeRegion: string;
  readonly activeCategory: string;
  readonly onSelectRegion: (regionCode: string) => void;
  readonly onSelectCategory: (categoryId: string) => void;
  readonly onOpenShorts?: () => void;
}) {
  const t = props.theme;
  const s = createBrowseStyles(t, props.allowAmbient);
  const canOpenShorts = typeof props.onOpenShorts === "function";
  const regionRefs: Array<ViewRef | null> = [];
  const categoryRefs: Array<ViewRef | null> = [];
  const categoryCount = TRENDING_CATEGORIES.length + (canOpenShorts ? 1 : 0);
  const activeRegionLabel = () => {
    const found = TRENDING_REGIONS.find((region) => region.code === props.activeRegion);
    return found ? `${found.label} (${found.code})` : props.activeRegion;
  };
  const activeCategoryLabel = () => {
    const found = TRENDING_CATEGORIES.find((cat) => cat.id === props.activeCategory);
    return found ? found.label : props.activeCategory;
  };
  const moveRegionFocus = (target: number) => {
    const entry = TRENDING_REGIONS[target];
    if (!entry) return;
    props.onSelectRegion(entry.code);
    regionRefs[target]?.focus();
  };
  const moveCategoryFocus = (target: number) => {
    if (target < TRENDING_CATEGORIES.length) {
      const entry = TRENDING_CATEGORIES[target];
      if (!entry) return;
      props.onSelectCategory(entry.id);
      categoryRefs[target]?.focus();
      return;
    }
    if (canOpenShorts && target === TRENDING_CATEGORIES.length) {
      categoryRefs[target]?.focus();
    }
  };
  return (
    <View
      testID="explore-switcher"
      style={{
        gap: 10,
      }}
    >
      <View style={{ gap: 6 }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <Text
            style={{
              fontSize: 10,
              fontWeight: "700",
              letterSpacing: 1.1,
              color: t.tokens.ink_distant,
              numberOfLines: 1,
            }}
          >
            {`REGION · GL · ${props.activeRegion}`}
          </Text>
          <Text
            style={{
              fontSize: 11,
              fontWeight: "600",
              color: t.tokens.ink_middle,
              numberOfLines: 1,
            }}
          >
            {activeRegionLabel()}
          </Text>
        </View>
        <Scroll
          horizontal
          scrollbar={false}
          testID="explore-region-bar"
          style={{ minHeight: 48, flexGrow: 0, flexShrink: 0 }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 2, paddingBottom: 2 }}>
            <Each of={TRENDING_REGIONS} key={(region) => region.code}>
              {(region, index) => (
                <SwitcherChip
                  theme={props.theme}
                  allowAmbient={props.allowAmbient}
                  label={region().label}
                  accessibilityLabel={`Browse ${region().label} (${region().code}) Explore`}
                  selected={props.activeRegion === region().code}
                  testID={`explore-region-${region().code}`}
                  onPress={() => props.onSelectRegion(region().code)}
                  setRef={(node) => {
                    regionRefs[index()] = node;
                  }}
                  onKeyDown={(event) => {
                    const target = navigationTarget(event, index(), TRENDING_REGIONS.length);
                    if (target !== null) moveRegionFocus(target);
                  }}
                />
              )}
            </Each>
          </View>
        </Scroll>
      </View>
      <View style={{ gap: 6 }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <Text
            style={{
              fontSize: 10,
              fontWeight: "700",
              letterSpacing: 1.1,
              color: t.tokens.ink_distant,
              numberOfLines: 1,
            }}
          >
            CATEGORY
          </Text>
          <Text
            style={{
              fontSize: 11,
              fontWeight: "600",
              color: t.tokens.ink_middle,
              numberOfLines: 1,
            }}
          >
            {activeCategoryLabel()}
          </Text>
        </View>
        <Scroll
          horizontal
          scrollbar={false}
          testID="explore-category-bar"
          style={{ minHeight: 48, flexGrow: 0, flexShrink: 0 }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 2, paddingBottom: 2 }}>
            <Each of={TRENDING_CATEGORIES} key={(category) => category.id}>
              {(category, index) => (
                <SwitcherChip
                  theme={props.theme}
                  allowAmbient={props.allowAmbient}
                  label={category().label}
                  accessibilityLabel={`Browse ${category().label} category`}
                  selected={props.activeCategory === category().id}
                  testID={`explore-category-${category().id}`}
                  onPress={() => props.onSelectCategory(category().id)}
                  setRef={(node) => {
                    categoryRefs[index()] = node;
                  }}
                  onKeyDown={(event) => {
                    const target = navigationTarget(event, index(), categoryCount);
                    if (target !== null) moveCategoryFocus(target);
                  }}
                />
              )}
            </Each>
            <If when={canOpenShorts}>
              <SwitcherChip
                theme={props.theme}
                allowAmbient={props.allowAmbient}
                label="Shorts"
                accessibilityLabel="Open Shorts feed"
                selected={false}
                testID="explore-open-shorts"
                onPress={() => props.onOpenShorts?.()}
                setRef={(node) => {
                  categoryRefs[TRENDING_CATEGORIES.length] = node;
                }}
                onKeyDown={(event) => {
                  const target = navigationTarget(event, TRENDING_CATEGORIES.length, categoryCount);
                  if (target !== null) moveCategoryFocus(target);
                }}
              />
            </If>
          </View>
        </Scroll>
      </View>
    </View>
  );
}

/** Small per-track Live badges shown above a QuickPicks grid when any track is live. */
function LiveTrackBadges(props: {
  readonly theme: ResolvedTheme;
  readonly tracks: readonly Track[];
}) {
  const t = props.theme;
  const liveTracks = () => {
    const list: readonly Track[] = Array.isArray(props.tracks) ? props.tracks : [];
    return list.filter((track) => {
      const status = resolveLiveStreamStatus(track);
      return status.isLive || status.isUpcoming;
    });
  };
  return (
    <If when={liveTracks().length > 0}>
      <View
        testID="explore-live-tracks"
        style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}
      >
        <Each
          of={liveTracks()}
          key={(track) => cleanText(track.videoId) || cleanText(track.title) || "live"}
        >
          {(track) => {
            const status = resolveLiveStreamStatus(track());
            const borderTone = status.isUpcoming && !status.isLive
              ? t.tokens.status_warning
              : t.tokens.destructive;
            return (
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  maxWidth: 280,
                  flexShrink: 1,
                  minHeight: 26,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: parseColorToRgba(borderTone, 0.45),
                  backgroundColor: parseColorToRgba(borderTone, 0.12),
                  paddingLeft: 6,
                  paddingRight: 10,
                  paddingTop: 3,
                  paddingBottom: 3,
                }}
              >
                <LiveBadge
                  theme={t}
                  status={status}
                  testID={`live-badge-${cleanText(track().videoId) || "track"}`}
                />
                <Text
                  style={{
                    flexShrink: 1,
                    minWidth: 0,
                    fontSize: 12,
                    fontWeight: "600",
                    color: t.tokens.ink_active,
                    numberOfLines: 1,
                    textOverflow: "ellipsis",
                  }}
                >
                  {cleanText(track().title) || "Live"}
                </Text>
              </View>
            );
          }}
        </Each>
      </View>
    </If>
  );
}

function RefreshBanner(props: {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly message: string;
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
      <Text style={{ flex: 1, fontSize: 13, color: t.tokens.ink_near }}>{props.message}</Text>
      <View
        role="button"
        accessibilityLabel="Retry loading Explore"
        onPress={() => props.onRetry()}
        onKeyDown={(event) => onActivateKey(event, () => props.onRetry())}
        hitSlop={6}
        {...s.accentButtonStates}
        focusVisibleStyle={focusRing(t)}
        style={{
          minWidth: 44,
          minHeight: 44,
          alignItems: "center",
          justifyContent: "center",
          borderRadius: 9,
          backgroundColor: t.tokens.accent_vivid,
          paddingLeft: 12,
          paddingRight: 12,
          paddingTop: 6,
          paddingBottom: 6,
        }}
      >
        <Text style={{ fontSize: 12, fontWeight: "700", color: t.tokens.on_accent }}>Retry</Text>
      </View>
    </View>
  );
}

function ShelfToggle(props: {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly label: string;
  readonly accessibilityLabel?: string;
  readonly onPress: () => void;
  readonly testID: string;
}) {
  const t = props.theme;
  const s = createBrowseStyles(t, props.allowAmbient);
  const focusOutline = focusRing(t);
  return (
    <View
      role="button"
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      onPress={() => props.onPress()}
      onKeyDown={(event) => onActivateKey(event, () => props.onPress())}
      hitSlop={6}
      hoverStyle={{
        backgroundColor: parseColorToRgba(t.tokens.ink_active, s.isDark ? 0.16 : 0.10),
      }}
      activeStyle={{ opacity: 0.86 }}
      focusVisibleStyle={focusOutline}
      style={{
        alignSelf: "flex-start",
        minWidth: 44,
        minHeight: 44,
        justifyContent: "center",
        borderRadius: 999,
        borderWidth: 0,
        borderColor: "transparent",
        backgroundColor: s.pillBg,
        paddingLeft: 14,
        paddingRight: 14,
        paddingTop: 7,
        paddingBottom: 7,
      }}
    >
      <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_near, fontVariant: ["tabular-nums"], numberOfLines: 1 }}>
        {props.label}
      </Text>
    </View>
  );
}

function MoodsGenresGrid(props: {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly reducedMotion?: boolean;
  readonly onSelectMood: (mood: string) => void;
}) {
  const t = props.theme;
  const s = createBrowseStyles(t, props.allowAmbient);
  const focusOutline = focusRing(t);
  const accents = moodAccentPalette(t);
  const hoverBg = parseColorToRgba(t.tokens.ink_active, s.isDark ? 0.12 : 0.09);
  const chipHover = props.reducedMotion
    ? { backgroundColor: hoverBg }
    : { backgroundColor: hoverBg, transform: [{ translateY: -1 }] };
  const chipActive = props.reducedMotion
    ? { opacity: 0.86 }
    : { opacity: 0.86, transform: [{ scale: 0.97 }] };
  return (
    <View testID="explore-for-you" style={{ gap: 14 }}>
      <SectionHeader
        theme={t}
        allowAmbient={props.allowAmbient}
        title="For you"
      />
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start", gap: 12 }}>
        <Each of={MOOD_LIST} key={(mood) => mood}>
          {(mood, index) => (
            <View
              role="button"
              testID={`explore-mood-${moodSlug(mood())}`}
              accessibilityLabel={`Browse ${mood()}`}
              onPress={() => props.onSelectMood(mood())}
              onKeyDown={(event) => onActivateKey(event, () => props.onSelectMood(mood()))}
              hoverStyle={chipHover}
              activeStyle={chipActive}
              focusVisibleStyle={focusOutline}
              style={{
                flexBasis: "21%",
                flexGrow: 1,
                minWidth: 0,
                height: 50,
                flexDirection: "row",
                alignItems: "center",
                borderRadius: 12,
                borderWidth: 0,
                borderColor: "transparent",
                backgroundColor: parseColorToRgba(t.tokens.ink_active, s.isDark ? 0.09 : 0.06),
                borderLeftWidth: 4,
                borderLeftColor: accents[index() % accents.length] ?? t.tokens.accent_vivid,
                paddingLeft: 14,
                paddingRight: 12,
              }}
            >
              <Text
                style={{
                  flex: 1,
                  minWidth: 0,
                  fontSize: 13,
                  fontWeight: "600",
                  color: t.tokens.ink_active,
                  numberOfLines: 1,
                  textOverflow: "ellipsis",
                }}
              >
                {mood()}
              </Text>
            </View>
          )}
        </Each>
      </View>
    </View>
  );
}

export function BrowseExploreView(props: BrowseExploreViewProps) {
  const t = props.theme;
  const allow = props.allowAmbient;
  const showAll = signal(false);
  const expandedSections = signal<readonly string[]>([]);
  const initialPrefs = loadTrendingPreferences(props.trendingStorage);
  const localRegion = signal(initialPrefs.region);
  const localCategory = signal<TrendingCategoryId>(initialPrefs.category);
  const actionFeedback = signal("");
  let feedbackTimer: ReturnType<typeof setTimeout> | null = null;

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
  const handleToggleLike = (track: Track) => {
    const liked = likedSet().has(track.videoId);
    props.onToggleLike(track);
    announceAction(
      liked ? `Removed ${trackLabel(track)} from liked` : `Liked ${trackLabel(track)}`,
    );
  };

  const getBuckets = createSectionBucketCache();
  let cachedSectionsRef: readonly HomeSection[] | null = null;
  let cachedLayout: {
    readonly visible: HomeSection[];
    readonly newRefs: CollectionRef[];
    readonly chartRefs: CollectionRef[];
    readonly remaining: HomeSection[];
  } = { visible: [], newRefs: [], chartRefs: [], remaining: [] };
  const layout = () => {
    const raw = props.sections;
    if (raw === cachedSectionsRef) return cachedLayout;
    const list = Array.isArray(raw) ? raw : [];
    const vis = list.filter((section) => {
      if (!section || typeof section !== "object") return false;
      const b = getBuckets(section);
      return b.refs.length > 0 || b.tracks.length > 0;
    });
    const collections = vis.filter((section) => getBuckets(section).refs.length > 0);
    const newSection = collections.find(matchesNewReleases) ?? collections[0] ?? null;
    const chartSection =
      collections.find((section) => section !== newSection && matchesCharts(section)) ??
      collections.find((section) => section !== newSection) ??
      null;
    cachedSectionsRef = raw;
    cachedLayout = {
      visible: vis,
      newRefs: newSection ? getBuckets(newSection).refs : [],
      chartRefs: chartSection ? getBuckets(chartSection).refs : [],
      remaining: vis.filter((section) => section !== newSection && section !== chartSection),
    };
    return cachedLayout;
  };

  const hasContent = () => layout().visible.length > 0;
  const errorPresent = () => cleanText(props.error).length > 0;
  const offline = () => isOfflineError(props.error);
  const showLoading = () => !errorPresent() && props.loading && !hasContent();
  const blockingError = () => errorPresent() && !hasContent();
  const inlineError = () => errorPresent() && hasContent();
  const showEmpty = () => !errorPresent() && !props.loading && !hasContent();
  const showReady = () => !blockingError() && !showEmpty() && hasContent();
  const canShowMoods = () => typeof props.onSelectMood === "function";

  const activeRegion = (): string => normalizeRegionCode(props.activeRegion ?? localRegion());
  const activeCategory = (): TrendingCategoryId =>
    normalizeTrendingCategory(props.activeCategory ?? localCategory());
  const selectRegion = (regionCode: string) => {
    const safe = normalizeRegionCode(regionCode);
    localRegion.set(safe);
    saveTrendingPreferences(props.trendingStorage, {
      region: safe,
      category: activeCategory(),
    });
    if (typeof props.onRegionChange === "function") props.onRegionChange(safe);
  };
  const selectCategory = (categoryId: string) => {
    const safe = normalizeTrendingCategory(categoryId);
    localCategory.set(safe);
    saveTrendingPreferences(props.trendingStorage, {
      region: activeRegion(),
      category: safe,
    });
    if (typeof props.onCategoryChange === "function") props.onCategoryChange(safe);
  };

  const newRefs = () => layout().newRefs;
  const chartRefs = () => layout().chartRefs;
  const remainingSections = () => layout().remaining;
  const sectionRefs = (section: HomeSection) => getBuckets(section).refs;
  const sectionTracks = (section: HomeSection) => getBuckets(section).tracks;
  const cardSize = () => cardSizeFor(props.mode);
  const searchActionLabel = () => (typeof props.onSearch === "function" ? "Search" : undefined);
  const secondaryStateActions = () => {
    const actions: { readonly label: string; readonly onAction: () => void; readonly testID?: string }[] = [];
    if (typeof props.onSignIn === "function") {
      actions.push({
        label: "Sign in with YouTube Music",
        onAction: props.onSignIn,
        testID: "explore-signin-action",
      });
    }
    if (typeof props.onOpenDownloads === "function") {
      actions.push({
        label: "Open Offline Downloads",
        onAction: props.onOpenDownloads,
        testID: "explore-downloads-action",
      });
    }
    return actions;
  };
  const sectionToggleKey = (section: HomeSection) => `section:${cleanText(section.id) || "items"}`;
  const isSectionExpanded = (key: string) => expandedSections().includes(key);
  const toggleSectionExpanded = (key: string) => {
    const current = expandedSections();
    expandedSections.set(
      current.includes(key) ? current.filter((entry) => entry !== key) : [...current, key],
    );
  };
  const boundedRefs = (items: readonly CollectionRef[], key: string) =>
    isSectionExpanded(key) ? items : items.slice(0, EXPLORE_SHELF_LIMIT);

  return (
    <Scroll testID="explore-view" style={{ flex: 1, backgroundColor: "transparent" }}>
      <View
        style={{
          paddingLeft: Math.max(24, browseInset(props.mode)),
          paddingRight: Math.max(24, browseInset(props.mode)),
          paddingTop: 20,
          paddingBottom: Math.max(188, browseBottomClearance(props.mode)),
          gap: 24,
          minWidth: 0,
        }}
      >
        <View
          style={{
            gap: 4,
            paddingBottom: 4,
          }}
        >
          <Text
            style={{
              fontSize: 32,
              lineHeight: 38,
              fontWeight: "700",
              letterSpacing: -0.6,
              color: t.tokens.ink_active,
              numberOfLines: 1,
            }}
          >
            Explore
          </Text>
        </View>

        <ExploreSwitcher
          theme={t}
          allowAmbient={allow}
          activeRegion={activeRegion()}
          activeCategory={activeCategory()}
          onSelectRegion={selectRegion}
          onSelectCategory={selectCategory}
          onOpenShorts={typeof props.onOpenShorts === "function" ? props.onOpenShorts : undefined}
        />

        <If when={showLoading()}>
          <View testID="explore-skeleton" style={{ gap: 20 }}>
            <View
              style={{
                width: 168,
                height: 28,
                borderRadius: 8,
                backgroundColor: parseColorToRgba(t.tokens.ink_active, allow ? 0.1 : 0.14),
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
            title={offline() ? "You're offline." : "Couldn't load Explore."}
            message={
              offline()
                ? "Reconnect to refresh Explore, or open Offline Downloads."
                : "Check your connection and try again."
            }
            actionLabel="Retry"
            onAction={props.onRetry}
            secondaryActions={secondaryStateActions()}
            testID="explore-error-state"
          />
        </If>

        <If when={showEmpty()}>
          <BrowseState
            theme={t}
            allowAmbient={allow}
            kind="empty"
            title="Nothing to explore yet."
            message="Search for a song, album or artist to get started."
            actionLabel={searchActionLabel()}
            onAction={props.onSearch}
            secondaryActions={secondaryStateActions()}
            testID="explore-empty-state"
          />
        </If>

        <If when={inlineError()}>
          <RefreshBanner
            theme={t}
            allowAmbient={allow}
            message={offline() ? "You're offline." : "Couldn't refresh."}
            onRetry={props.onRetry}
            testID="explore-refresh-error"
          />
        </If>

        <If when={showReady()}>
          <View style={{ gap: 32 }}>
            <Text
              testID="explore-action-announcement"
              accessibilityLiveRegion="polite"
              style={{ height: 1, width: 1, fontSize: 1, color: t.tokens.foundation }}
            >
              {actionFeedback()}
            </Text>
            <If when={newRefs().length > 0}>
              <View testID="explore-new-releases" style={{ gap: 14 }}>
                <SectionHeader
                  theme={t}
                  allowAmbient={allow}
                  title="New releases for you"
                  showAllLabel={showAll() ? "Show less" : "Show all"}
                  onShowAll={() => showAll.set(!showAll())}
                />
                <If
                  when={showAll()}
                  else={
                    <HorizontalShelf testID="explore-new-releases-shelf">
                      <Each
                        of={newRefs().slice(0, EXPLORE_SHELF_LIMIT)}
                        key={(ref) => cleanText(ref.browseId) || ref.title}
                      >
                        {(ref, index) => (
                          <TrackCard
                            theme={t}
                            allowAmbient={allow}
                            size={cardSize()}
                            title={cleanText(ref().title) || "Untitled"}
                            subtitle={collectionSubtitle(ref())}
                            artworkUrl={cleanText(ref().artworkUrl) || undefined}
                            reducedMotion={props.reducedMotion}
                            onPress={() => props.onOpenCollection(ref())}
                            testID={`explore-release-${cleanText(ref().browseId) || index()}`}
                          />
                        )}
                      </Each>
                    </HorizontalShelf>
                  }
                >
                  <ArtworkGrid theme={t} allowAmbient={allow}>
                    <Each of={newRefs()} key={(ref) => cleanText(ref.browseId) || ref.title}>
                      {(ref, index) => (
                        <TrackCard
                          theme={t}
                          allowAmbient={allow}
                          size={cardSize()}
                          title={cleanText(ref().title) || "Untitled"}
                          subtitle={collectionSubtitle(ref())}
                          artworkUrl={cleanText(ref().artworkUrl) || undefined}
                          reducedMotion={props.reducedMotion}
                          onPress={() => props.onOpenCollection(ref())}
                          testID={`explore-release-${cleanText(ref().browseId) || index()}`}
                        />
                      )}
                    </Each>
                  </ArtworkGrid>
                </If>
              </View>
            </If>

            <If when={chartRefs().length > 0}>
              <View testID="explore-charts" style={{ gap: 14 }}>
                <SectionHeader
                  theme={t}
                  allowAmbient={allow}
                  title="Charts"
                />
                <HorizontalShelf testID="explore-charts-shelf">
                  <Each of={boundedRefs(chartRefs(), "charts")} key={(ref) => cleanText(ref.browseId) || ref.title}>
                    {(ref, index) => (
                      <TrackCard
                        theme={t}
                        allowAmbient={allow}
                        size={cardSize()}
                        title={cleanText(ref().title) || "Untitled"}
                        subtitle={collectionSubtitle(ref())}
                        artworkUrl={cleanText(ref().artworkUrl) || undefined}
                        reducedMotion={props.reducedMotion}
                        onPress={() => props.onOpenCollection(ref())}
                        testID={`explore-chart-${cleanText(ref().browseId) || index()}`}
                      />
                    )}
                  </Each>
                </HorizontalShelf>
                <If when={chartRefs().length > EXPLORE_SHELF_LIMIT}>
                  <ShelfToggle
                    theme={t}
                    allowAmbient={allow}
                    label={
                      isSectionExpanded("charts")
                        ? "Show less"
                        : `Show more (${chartRefs().length - EXPLORE_SHELF_LIMIT})`
                    }
                    accessibilityLabel={
                      isSectionExpanded("charts")
                        ? "Show fewer charts"
                        : `Show ${chartRefs().length - EXPLORE_SHELF_LIMIT} more charts`
                    }
                    onPress={() => toggleSectionExpanded("charts")}
                    testID="explore-charts-toggle"
                  />
                </If>
              </View>
            </If>

            <Each of={remainingSections()} key={(section) => section.id}>
              {(section) => (
                <View
                  testID={`explore-section-${cleanText(section().id) || "items"}`}
                  style={{ gap: 12 }}
                >
                  <SectionHeader
                    theme={t}
                    allowAmbient={allow}
                    title={cleanText(section().title) || "Untitled"}
                  />
                  <If
                    when={
                      (section().kind === "tracks" || sectionRefs(section()).length === 0) &&
                      sectionTracks(section()).length > 0
                    }
                    else={
                      <HorizontalShelf testID={`explore-shelf-${cleanText(section().id) || "items"}`}>
                        <Each
                          of={boundedRefs(sectionRefs(section()), sectionToggleKey(section()))}
                          key={(ref) => cleanText(ref.browseId) || ref.title}
                        >
                          {(ref, index) => (
                            <TrackCard
                              theme={t}
                              allowAmbient={allow}
                              size={cardSize()}
                              title={cleanText(ref().title) || "Untitled"}
                              subtitle={collectionSubtitle(ref())}
                              artworkUrl={cleanText(ref().artworkUrl) || undefined}
                              reducedMotion={props.reducedMotion}
                              onPress={() => props.onOpenCollection(ref())}
                              testID={`explore-collection-${cleanText(ref().browseId) || index()}`}
                            />
                          )}
                        </Each>
                      </HorizontalShelf>
                    }
                  >
                    <View style={{ gap: 8 }}>
                      <LiveTrackBadges theme={t} tracks={sectionTracks(section())} />
                      <QuickPicksGrid
                        theme={t}
                        allowAmbient={allow}
                        tracks={sectionTracks(section())}
                        likedIds={props.likedIds}
                        activeTrackId={props.activeTrackId ?? null}
                        onPlay={(picked) => handlePlayTrack(picked, sectionTracks(section()))}
                        onQueueNext={handlePlayNext}
                        onAddToQueue={handleAddToQueue}
                        onToggleLike={handleToggleLike}
                        testID={`explore-quick-picks-${cleanText(section().id) || "items"}`}
                      />
                    </View>
                  </If>
                  <If when={sectionRefs(section()).length > EXPLORE_SHELF_LIMIT}>
                    <ShelfToggle
                      theme={t}
                      allowAmbient={allow}
                      label={
                        isSectionExpanded(sectionToggleKey(section()))
                          ? "Show less"
                          : `Show more (${sectionRefs(section()).length - EXPLORE_SHELF_LIMIT})`
                      }
                      accessibilityLabel={
                        isSectionExpanded(sectionToggleKey(section()))
                          ? `Show fewer from ${cleanText(section().title) || "Untitled"}`
                          : `Show ${sectionRefs(section()).length - EXPLORE_SHELF_LIMIT} more from ${cleanText(section().title) || "Untitled"}`
                      }
                      onPress={() => toggleSectionExpanded(sectionToggleKey(section()))}
                      testID={`explore-section-toggle-${cleanText(section().id) || "items"}`}
                    />
                  </If>
                </View>
              )}
            </Each>

            <If when={canShowMoods()}>
              <MoodsGenresGrid
                theme={t}
                allowAmbient={allow}
                reducedMotion={props.reducedMotion}
                onSelectMood={(mood) => props.onSelectMood?.(mood)}
              />
            </If>
          </View>
        </If>
      </View>
    </Scroll>
  );
}

export const ExploreView = BrowseExploreView;

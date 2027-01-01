// Preet desktop v1 Search — Aeri translucent results surface over live Kawarp backdrop; top result + songs split, then artist and album shelves.
import { Image, Scroll, Text, View, effect, signal, type KeyEvent, type ViewRef } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import type { CollectionRef, SearchResults, Track } from "../../model/v1_contracts";
import type { SearchViewProps as SearchViewContract } from "../v1_props";
import {
  ActionPill,
  ArtworkGrid,
  BrowseIcon,
  BrowseSkeleton,
  BrowseState,
  HorizontalShelf,
  SectionHeader,
  TrackRow,
  createBrowseStyles,
} from "./BrowsePrimitives";
import { TrackCard } from "./TrackCard";
import {
  SEARCH_FILTERS,
  SEARCH_SORTS,
  encodeSearchParams,
  normalizeSearchFilter,
  normalizeSearchSort,
  type SearchFilterId,
  type SearchSortId,
} from "../../api/discovery";
import {
  browseBottomClearance,
  browseInset,
  cleanText,
  collectionSubtitle,
  filterSearchSuggestions,
  formatLiveBadgeA11y,
  formatLiveBadgeLabel,
  isCollectionRef,
  isLiveTrack,
  isOfflineError,
  isTrack,
  pickTopResult,
  resolveLiveStreamStatus,
  resolveSearchSurfaceState,
  sanitizeSearchQueryList,
  type LiveStreamStatus,
  type SearchFilterChipId,
  type SearchSortOption,
  type TopResultCandidate,
} from "./browse_helpers";

type SearchScope = "ytm" | "library" | "uploads";

export type SearchCategory = SearchFilterChipId | "artists";

export interface SearchViewProps extends SearchViewContract {
  readonly activeScope?: "ytm" | "library" | "uploads";
  readonly onScopeChange?: (scope: "ytm" | "library" | "uploads") => void;
  readonly activeTrackId?: string | null;
  readonly suggestions?: readonly string[];
  readonly recentSearches?: readonly string[];
  readonly onSelectSuggestion?: (query: string) => void;
  readonly onRemoveRecentSearch?: (query: string) => void;
  readonly onClearRecentSearches?: () => void;
  readonly activeCategory?: SearchCategory;
  readonly onCategoryChange?: (category: SearchCategory) => void;
  readonly activeSort?: SearchSortOption;
  readonly onSortChange?: (sort: SearchSortOption) => void;
  readonly onSearchParamsChange?: (
    params: string,
    filter: SearchFilterId,
    sort: SearchSortId,
  ) => void;
}

const SEARCH_SCOPES: readonly { readonly id: SearchScope; readonly label: string }[] = [
  { id: "ytm", label: "YT Music" },
  { id: "library", label: "Library" },
  { id: "uploads", label: "Uploads" },
];

const SONGS_PREVIEW = 4;
const ARTISTS_PREVIEW = 6;
const ALBUMS_PREVIEW = 6;
const SUGGESTIONS_LIMIT = 12;
const RECENTS_LIMIT = 12;
const VIDEOS_LIMIT = 24;
const PLAYLISTS_LIMIT = 24;
const EMPTY_STRING_SET: ReadonlySet<string> = new Set();

function songsOf(results: SearchResults | null): Track[] {
  if (!results || !Array.isArray(results.songs)) return [];
  return results.songs.filter(isTrack);
}

const albumsOf = (results: SearchResults | null): CollectionRef[] =>
  collectionList(results?.albums);

const artistsOf = (results: SearchResults | null): CollectionRef[] =>
  collectionList(results?.artists);

function collectionList(refs: readonly CollectionRef[] | undefined): CollectionRef[] {
  if (!Array.isArray(refs)) return [];
  return refs.filter(isCollectionRef);
}

/** Optional videos bucket read defensively from the runtime search result record. */
function videosOf(results: SearchResults | null): Track[] {
  if (!results || typeof results !== "object") return [];
  const record = results as unknown as Record<string, unknown>;
  const raw = record.videos;
  if (!Array.isArray(raw)) return [];
  return raw.filter(isTrack);
}

/** Optional playlists bucket read defensively from the runtime search result record. */
function playlistsOf(results: SearchResults | null): CollectionRef[] {
  if (!results || typeof results !== "object") return [];
  const record = results as unknown as Record<string, unknown>;
  const raw = record.playlists;
  if (!Array.isArray(raw)) return [];
  return raw.filter(isCollectionRef);
}

/** Optional track bucket read defensively from the runtime search result record. */
function optionalTrackBucket(results: SearchResults | null, key: string): Track[] {
  if (!results || typeof results !== "object") return [];
  const record = results as unknown as Record<string, unknown>;
  const raw = record[key];
  if (!Array.isArray(raw)) return [];
  return raw.filter(isTrack);
}

/** Optional shorts bucket read defensively from the runtime search result record. */
function shortsOf(results: SearchResults | null): Track[] {
  return optionalTrackBucket(results, "shorts");
}

/** Live tracks drawn from the live bucket plus any live-flagged songs/videos. */
function liveTracksOf(results: SearchResults | null): Track[] {
  const out: Track[] = [];
  const seen = new Set<string>();
  const candidates = [
    ...optionalTrackBucket(results, "live"),
    ...songsOf(results).filter((track) => isLiveTrack(track)),
    ...videosOf(results).filter((track) => isLiveTrack(track)),
  ];
  for (const track of candidates) {
    const id = cleanText(track.videoId) || `${cleanText(track.title)}\u0000${cleanText(track.artist)}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(track);
  }
  return out;
}

function resultCount(results: SearchResults | null): number {
  return (
    songsOf(results).length +
    videosOf(results).length +
    albumsOf(results).length +
    artistsOf(results).length +
    playlistsOf(results).length +
    shortsOf(results).length +
    optionalTrackBucket(results, "live").length
  );
}

function normalizeCategory(value: unknown): SearchFilterId {
  return normalizeSearchFilter(value);
}

function normalizeSort(value: unknown): SearchSortId {
  return normalizeSearchSort(value);
}

function categoryLabel(category: SearchCategory): string {
  const safe = normalizeSearchFilter(category);
  for (const entry of SEARCH_FILTERS) {
    if (entry.id === safe) return entry.label.toLowerCase();
  }
  return "results";
}

/** Maps an arrow/Home/End key to the next tab index (wrapping), or null for other keys and modified presses. */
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

/** Trims, drops empty entries and de-duplicates while keeping display order. */
function cleanStringList(values: readonly string[] | undefined | null): string[] {
  if (!Array.isArray(values)) return [];
  const out: string[] = [];
  for (const value of values) {
    const text = cleanText(value);
    if (text.length > 0 && !out.includes(text)) out.push(text);
  }
  return out;
}

function trimmedQuery(query: string): string {
  return cleanText(query);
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

/** Shared keyboard focus ring across every interactive surface in Search. */
function focusRing(t: ResolvedTheme) {
  return {
    outlineWidth: 2,
    outlineColor: t.tokens.focus,
    outlineStyle: "solid" as const,
    outlineOffset: 2,
  };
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
          numberOfLines: 1,
        }}
      >
        {label}
      </Text>
    </View>
  );
}

/** Track row with a compact Live badge prepended when the track is live. */
function SearchTrackRow(props: {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly track: Track;
  readonly isCurrent: boolean;
  readonly isLiked: boolean;
  readonly forceLive?: boolean;
  readonly onPlay: (track: Track) => void;
  readonly onQueueNext: (track: Track) => void;
  readonly onAddToQueue: (track: Track) => void;
  readonly onToggleLike: (track: Track) => void;
}) {
  const status = resolveLiveStreamStatus(props.track);
  const badgeStatus: LiveStreamStatus = props.forceLive === true
    ? { ...status, isLive: true, isUpcoming: false }
    : status;
  const showBadge = badgeStatus.isLive || badgeStatus.isUpcoming;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <If when={showBadge}>
        <LiveBadge
          theme={props.theme}
          status={badgeStatus}
          testID={`live-badge-${cleanText(props.track.videoId) || "track"}`}
        />
      </If>
      <View style={{ flex: 1, minWidth: 0 }}>
        <TrackRow
          theme={props.theme}
          allowAmbient={props.allowAmbient}
          track={props.track}
          isCurrent={props.isCurrent}
          isLiked={props.isLiked}
          onPlay={props.onPlay}
          onQueueNext={props.onQueueNext}
          onAddToQueue={props.onAddToQueue}
          onToggleLike={props.onToggleLike}
        />
      </View>
    </View>
  );
}

function isLiked(likedIds: readonly string[], videoId: string): boolean {
  return Array.isArray(likedIds) && likedIds.includes(videoId);
}

function topResultMeta(candidate: TopResultCandidate | null): string {
  if (!candidate) return "";
  if (candidate.kind === "artist") return "Artist";
  if (candidate.kind === "song") {
    const artist = cleanText(candidate.track?.artist);
    return artist ? `Song • ${artist}` : "Song";
  }
  const artist = cleanText(candidate.ref?.subtitle);
  return artist ? `Album • ${artist}` : "Album";
}

function ScopeChips(props: {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly activeScope: SearchScope;
  readonly onScopeChange: (scope: SearchScope) => void;
}) {
  const t = props.theme;
  const s = createBrowseStyles(t, props.allowAmbient);
  const focusOutline = focusRing(t);
  const chipRefs: Array<ViewRef | null> = [];
  const selectScope = (target: number) => {
    const entry = SEARCH_SCOPES[target];
    if (!entry) return;
    props.onScopeChange(entry.id);
    chipRefs[target]?.focus();
  };
  return (
    <View
      testID="search-scope-chips"
      style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}
    >
      <Each of={SEARCH_SCOPES} key={(scope) => scope.id}>
        {(scope, index) => (
          <View
            ref={(node) => {
              chipRefs[index()] = node;
            }}
            role="button"
            testID={`search-scope-${scope().id}`}
            accessibilityLabel={`Filter by ${scope().label}`}
            accessibilityState={{ selected: props.activeScope === scope().id }}
            onPress={() => props.onScopeChange(scope().id)}
            onKeyDown={(event) => {
              const target = navigationTarget(event, index(), SEARCH_SCOPES.length);
              if (target !== null) {
                selectScope(target);
                return;
              }
              onActivateKey(event, () => props.onScopeChange(scope().id));
            }}
            hoverStyle={{
              backgroundColor:
                props.activeScope === scope().id
                  ? t.tokens.ink_active
                  : parseColorToRgba(t.tokens.ink_active, s.isDark ? 0.16 : 0.10),
            }}
            activeStyle={{ opacity: 0.86 }}
            focusVisibleStyle={focusOutline}
            style={{
              minHeight: 44,
              justifyContent: "center",
              borderRadius: 999,
              borderWidth: 0,
              borderColor: "transparent",
              paddingLeft: 16,
              paddingRight: 16,
              paddingTop: 8,
              paddingBottom: 8,
              backgroundColor: props.activeScope === scope().id ? t.tokens.ink_active : s.chipBg,
            }}
          >
            <Text
              style={{
                fontSize: 13,
                fontWeight: props.activeScope === scope().id ? "700" : "600",
                color: props.activeScope === scope().id ? t.tokens.foundation : t.tokens.ink_near,
                numberOfLines: 1,
              }}
            >
              {scope().label}
            </Text>
          </View>
        )}
      </Each>
    </View>
  );
}

function SuggestionChip(props: {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly label: string;
  readonly accessibilityLabel?: string;
  readonly testID: string;
  readonly selected?: boolean;
  readonly onPress: () => void;
  readonly onKeyDown?: (event: KeyEvent) => void;
  readonly setRef?: (node: ViewRef) => void;
}) {
  const t = props.theme;
  const s = createBrowseStyles(t, props.allowAmbient);
  const selected = props.selected === true;
  return (
    <View
      ref={props.setRef}
      role="button"
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityState={{ selected }}
      onPress={() => props.onPress()}
      onKeyDown={(event) => {
        if (props.onKeyDown) props.onKeyDown(event);
        onActivateKey(event, () => props.onPress());
      }}
      hoverStyle={{
        backgroundColor: selected
          ? t.tokens.ink_active
          : parseColorToRgba(t.tokens.ink_active, s.isDark ? 0.16 : 0.10),
      }}
      activeStyle={{ opacity: 0.86 }}
      focusVisibleStyle={focusRing(t)}
      style={{
        minHeight: 44,
        minWidth: 44,
        flexShrink: 0,
        maxWidth: 320,
        justifyContent: "center",
        borderRadius: 999,
        borderWidth: 0,
        borderColor: "transparent",
        backgroundColor: selected ? t.tokens.ink_active : s.chipBg,
        paddingLeft: 16,
        paddingRight: 16,
        paddingTop: 8,
        paddingBottom: 8,
      }}
    >
      <Text
        style={{
          fontSize: 13,
          fontWeight: selected ? "700" : "600",
          color: selected ? t.tokens.foundation : t.tokens.ink_near,
          numberOfLines: 1,
          textOverflow: "ellipsis",
        }}
      >
        {props.label}
      </Text>
    </View>
  );
}

function SuggestionRow(props: {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly suggestions: readonly string[];
  readonly onSelect: (text: string) => void;
}) {
  return (
    <Scroll
      horizontal
      scrollbar={false}
      testID="search-suggestions"
      style={{ minHeight: 48, flexGrow: 0, flexShrink: 0 }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 2, paddingBottom: 2 }}>
        <Each of={props.suggestions} key={(text) => text}>
          {(text, index) => (
            <SuggestionChip
              theme={props.theme}
              allowAmbient={props.allowAmbient}
              label={text()}
              accessibilityLabel={`Search for ${text()}`}
              testID={`search-suggestion-${index()}`}
              onPress={() => props.onSelect(text())}
            />
          )}
        </Each>
      </View>
    </Scroll>
  );
}

function RecentChip(props: {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly label: string;
  readonly testID: string;
  readonly onSelect: () => void;
  readonly onRemove: () => void;
}) {
  const t = props.theme;
  const s = createBrowseStyles(t, props.allowAmbient);
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        flexShrink: 0,
        maxWidth: 320,
        minHeight: 44,
        borderRadius: 999,
        borderWidth: 0,
        borderColor: "transparent",
        backgroundColor: s.chipBg,
        overflow: "hidden",
      }}
    >
      <View
        role="button"
        testID={props.testID}
        accessibilityLabel={`Search ${props.label}`}
        onPress={() => props.onSelect()}
        onKeyDown={(event) => onActivateKey(event, () => props.onSelect())}
        hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, s.isDark ? 0.16 : 0.1) }}
        activeStyle={{ opacity: 0.86 }}
        focusVisibleStyle={focusRing(t)}
        style={{
          flexShrink: 1,
          minWidth: 0,
          minHeight: 44,
          justifyContent: "center",
          paddingLeft: 16,
          paddingRight: 8,
          paddingTop: 8,
          paddingBottom: 8,
        }}
      >
        <Text
          style={{
            fontSize: 13,
            fontWeight: "600",
            color: t.tokens.ink_near,
            numberOfLines: 1,
            textOverflow: "ellipsis",
          }}
        >
          {props.label}
        </Text>
      </View>
      <View
        role="button"
        testID={`${props.testID}-remove`}
        accessibilityLabel={`Remove ${props.label} from recent searches`}
        onPress={() => props.onRemove()}
        onKeyDown={(event) => onActivateKey(event, () => props.onRemove())}
        hoverStyle={{
          backgroundColor: parseColorToRgba(t.tokens.destructive, s.isDark ? 0.22 : 0.14),
        }}
        activeStyle={{ opacity: 0.82 }}
        focusVisibleStyle={focusRing(t)}
        style={{
          minWidth: 44,
          minHeight: 44,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <BrowseIcon name="close" size={13} color={t.tokens.ink_middle} />
      </View>
    </View>
  );
}

function RecentSearches(props: {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly recents: readonly string[];
  readonly onSelect: (text: string) => void;
  readonly onRemove: (text: string) => void;
  readonly onClear: () => void;
}) {
  const t = props.theme;
  return (
    <View testID="search-recent" style={{ gap: 10 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <Text
          style={{
            flex: 1,
            fontSize: 15,
            fontWeight: "700",
            color: t.tokens.ink_active,
            numberOfLines: 1,
          }}
        >
          Recent searches
        </Text>
        <SuggestionChip
          theme={props.theme}
          allowAmbient={props.allowAmbient}
          label="Clear"
          accessibilityLabel="Clear recent searches"
          testID="search-recent-clear"
          onPress={() => props.onClear()}
        />
      </View>
      <Scroll
        horizontal
        scrollbar={false}
        style={{ minHeight: 48, flexGrow: 0, flexShrink: 0 }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 2, paddingBottom: 2 }}>
          <Each of={props.recents} key={(text) => text}>
            {(text, index) => (
              <RecentChip
                theme={props.theme}
                allowAmbient={props.allowAmbient}
                label={text()}
                testID={`search-recent-${index()}`}
                onSelect={() => props.onSelect(text())}
                onRemove={() => props.onRemove(text())}
              />
            )}
          </Each>
        </View>
      </Scroll>
    </View>
  );
}

function CategoryPills(props: {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly activeCategory: SearchCategory;
  readonly onSelect: (category: SearchFilterId) => void;
}) {
  const chipRefs: Array<ViewRef | null> = [];
  const active = normalizeSearchFilter(props.activeCategory);
  const selectCategoryAt = (target: number) => {
    const entry = SEARCH_FILTERS[target];
    if (!entry) return;
    props.onSelect(entry.id);
    chipRefs[target]?.focus();
  };
  return (
    <Scroll
      horizontal
      scrollbar={false}
      testID="search-category-pills"
      style={{ minHeight: 48, flexGrow: 0, flexShrink: 0 }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 2, paddingBottom: 2 }}>
        <Each of={SEARCH_FILTERS} key={(category) => category.id}>
          {(category, index) => (
            <SuggestionChip
              theme={props.theme}
              allowAmbient={props.allowAmbient}
              label={category().label}
              accessibilityLabel={`Show ${category().label.toLowerCase()} results`}
              testID={`search-category-${category().id}`}
              selected={active === category().id}
              onPress={() => props.onSelect(category().id)}
              setRef={(node) => {
                chipRefs[index()] = node;
              }}
              onKeyDown={(event) => {
                const target = navigationTarget(event, index(), SEARCH_FILTERS.length);
                if (target !== null) selectCategoryAt(target);
              }}
            />
          )}
        </Each>
      </View>
    </Scroll>
  );
}

function SortPills(props: {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly activeSort: SearchSortOption;
  readonly onSelect: (sort: SearchSortId) => void;
}) {
  const t = props.theme;
  const chipRefs: Array<ViewRef | null> = [];
  const active = normalizeSearchSort(props.activeSort);
  const selectSortAt = (target: number) => {
    const entry = SEARCH_SORTS[target];
    if (!entry) return;
    props.onSelect(entry.id);
    chipRefs[target]?.focus();
  };
  return (
    <Scroll
      horizontal
      scrollbar={false}
      testID="search-sort-pills"
      style={{ minHeight: 48, flexGrow: 0, flexShrink: 0 }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 2, paddingBottom: 2 }}>
        <Text
          style={{
            flexShrink: 0,
            fontSize: 10,
            fontWeight: "700",
            letterSpacing: 1.1,
            color: t.tokens.ink_distant,
            numberOfLines: 1,
          }}
        >
          SORT
        </Text>
        <Each of={SEARCH_SORTS} key={(option) => option.id}>
          {(option, index) => (
            <SuggestionChip
              theme={props.theme}
              allowAmbient={props.allowAmbient}
              label={option().label}
              accessibilityLabel={`Sort results by ${option().label.toLowerCase()}`}
              testID={`search-sort-${option().id}`}
              selected={active === option().id}
              onPress={() => props.onSelect(option().id)}
              setRef={(node) => {
                chipRefs[index()] = node;
              }}
              onKeyDown={(event) => {
                const target = navigationTarget(event, index(), SEARCH_SORTS.length);
                if (target !== null) selectSortAt(target);
              }}
            />
          )}
        </Each>
      </View>
    </Scroll>
  );
}

function CategoryEmptyHint(props: {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly category: SearchCategory;
  readonly query: string;
  readonly onShowAll: () => void;
}) {
  const t = props.theme;
  const s = createBrowseStyles(t, props.allowAmbient);
  return (
    <View
      testID="search-category-empty"
      style={{
        flexDirection: "row",
        alignItems: "center",
        flexWrap: "wrap",
        gap: 12,
        borderRadius: 12,
        borderWidth: 0,
        borderColor: "transparent",
        backgroundColor: s.elevatedBg,
        paddingLeft: 14,
        paddingRight: 14,
        paddingTop: 10,
        paddingBottom: 10,
      }}
    >
      <Text
        style={{
          flex: 1,
          minWidth: 160,
          fontSize: 13,
          color: t.tokens.ink_near,
          numberOfLines: 2,
        }}
      >
        {`No ${categoryLabel(props.category)} match '${props.query}'`}
      </Text>
      <SuggestionChip
        theme={props.theme}
        allowAmbient={props.allowAmbient}
        label="Show all"
        accessibilityLabel="Show all result categories"
        testID="search-category-show-all"
        onPress={() => props.onShowAll()}
      />
    </View>
  );
}

function TopResultCard(props: {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly candidate: TopResultCandidate | null;
  readonly isCurrent?: boolean;
  readonly isLive?: boolean;
  readonly onOpen: () => void;
  readonly onPlay: () => void;
}) {
  const t = props.theme;
  const s = createBrowseStyles(t, props.allowAmbient);
  const candidate = props.candidate;
  const isArtist = candidate?.kind === "artist";
  const isSong = candidate?.kind === "song";
  const isCurrent = props.isCurrent === true;
  const liveStatus = isSong ? resolveLiveStreamStatus(candidate?.track) : { isLive: false, isUpcoming: false, viewerCountLabel: "" };
  const effectiveLiveStatus: LiveStreamStatus = props.isLive === true
    ? { ...liveStatus, isLive: true, isUpcoming: false }
    : liveStatus;
  const showLiveBadge = effectiveLiveStatus.isLive || effectiveLiveStatus.isUpcoming;
  const title = (isSong ? cleanText(candidate?.track?.title) : cleanText(candidate?.ref?.title)) || "Untitled";
  const artwork = cleanText(isSong ? candidate?.track?.artworkUrl : candidate?.ref?.artworkUrl);
  const meta = topResultMeta(candidate);
  const artRadius = isArtist ? 48 : 12;
  return (
    <View
      role="button"
      testID="search-top-result"
      accessibilityLabel={
        isCurrent
          ? `Open top result ${title}${meta ? `, ${meta}` : ""}, currently playing`
          : `Open top result ${title}${meta ? `, ${meta}` : ""}`
      }
      accessibilityState={{ selected: isCurrent }}
      onPress={() => props.onOpen()}
      onKeyDown={(event) => onActivateKey(event, () => props.onOpen())}
      hoverStyle={{
        backgroundColor: parseColorToRgba(t.tokens.ink_active, s.isDark ? 0.11 : 0.07),
        transform: [{ translateY: -2 }],
      }}
      activeStyle={s.interactiveStates.activeStyle}
      focusVisibleStyle={focusRing(t)}
      style={{
        gap: 16,
        borderRadius: 20,
        borderWidth: isCurrent ? 2 : 0,
        borderColor: isCurrent ? t.tokens.accent_vivid : "transparent",
        backgroundColor: isCurrent ? s.rowCurrentBg : s.elevatedBg,
        padding: 20,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 12 }}>
        <If
          when={artwork.length > 0}
          else={
            <View
              style={{
                width: 96,
                height: 96,
                borderRadius: artRadius,
                borderWidth: isCurrent ? 2 : 1,
                borderColor: isCurrent ? t.tokens.accent_vivid : s.artBorder,
                backgroundColor: s.elevatedBg,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <BrowseIcon name="search" size={28} color={isCurrent ? t.tokens.accent_vivid : t.tokens.ink_distant} />
            </View>
          }
        >
          <Image
            src={artwork}
            accessibilityLabel={title}
            style={{
              width: 96,
              height: 96,
              borderRadius: artRadius,
              borderWidth: isCurrent ? 2 : 1,
              borderColor: isCurrent ? t.tokens.accent_vivid : s.artBorder,
              objectFit: "cover",
              backgroundColor: s.elevatedBg,
            }}
          />
        </If>
        <View
          style={{
            borderRadius: 999,
            backgroundColor: isCurrent
              ? parseColorToRgba(t.tokens.accent_vivid, s.isDark ? 0.2 : 0.14)
              : s.pillBg,
            paddingLeft: 10,
            paddingRight: 10,
            paddingTop: 5,
            paddingBottom: 5,
          }}
        >
          <Text
            style={{
              fontSize: 10,
              fontWeight: "700",
              letterSpacing: 1.1,
              color: isCurrent ? t.tokens.accent_vivid : t.tokens.ink_near,
              numberOfLines: 1,
            }}
          >
            {isCurrent ? "NOW PLAYING" : candidate ? candidate.kind.toUpperCase() : "TOP RESULT"}
          </Text>
        </View>
        <If when={showLiveBadge}>
          <LiveBadge theme={t} status={effectiveLiveStatus} testID="search-top-result-live" />
        </If>
      </View>
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 12 }}>
        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
          <Text
            style={{
              fontSize: 24,
              lineHeight: 30,
              fontWeight: "700",
              letterSpacing: -0.35,
              color: isCurrent ? t.tokens.accent_vivid : t.tokens.ink_active,
              numberOfLines: 2,
              textOverflow: "ellipsis",
            }}
          >
            {title}
          </Text>
          <If when={meta.length > 0}>
            <Text
              style={{
                fontSize: 13,
                color: t.tokens.ink_middle,
                numberOfLines: 1,
                textOverflow: "ellipsis",
              }}
            >
              {meta}
            </Text>
          </If>
        </View>
        <View
          role="button"
          testID="search-top-result-play"
          accessibilityLabel={meta ? `Play ${title}, ${meta}` : `Play ${title}`}
          onPress={() => props.onPlay()}
          onKeyDown={(event) => onActivateKey(event, () => props.onPlay())}
          hoverStyle={{ opacity: 0.92 }}
          activeStyle={{ opacity: 0.82 }}
          focusVisibleStyle={focusRing(t)}
          style={{
            width: 44,
            height: 44,
            borderRadius: 22,
            backgroundColor: t.tokens.accent_vivid,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <BrowseIcon name="play" size={18} color={t.tokens.on_accent} />
        </View>
      </View>
    </View>
  );
}

function TopHitHeroCard(props: {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly track: Track;
  readonly isCurrent?: boolean;
  readonly isLiked?: boolean;
  readonly isLive?: boolean;
  readonly onPlay: () => void;
  readonly onPlayNext: () => void;
  readonly onToggleLike?: () => void;
}) {
  const t = props.theme;
  const s = createBrowseStyles(t, props.allowAmbient);
  const isCurrent = props.isCurrent === true;
  const isLiked = props.isLiked === true;
  const liveStatus = resolveLiveStreamStatus(props.track);
  const effectiveLiveStatus: LiveStreamStatus = props.isLive === true
    ? { ...liveStatus, isLive: true, isUpcoming: false }
    : liveStatus;
  const showLiveBadge = effectiveLiveStatus.isLive || effectiveLiveStatus.isUpcoming;
  const title = cleanText(props.track.title) || "Untitled";
  const artist = cleanText(props.track.artist);
  const album = cleanText(props.track.album);
  const subtitle = artist && album ? `${artist} • ${album}` : artist || album;
  const artwork = cleanText(props.track.artworkUrl);
  const artBorder = isCurrent ? t.tokens.accent_vivid : s.artBorder;
  const focusOutline = focusRing(t);
  return (
    <View
      testID="search-top-hit"
      hoverStyle={{
        backgroundColor: parseColorToRgba(t.tokens.ink_active, s.isDark ? 0.11 : 0.07),
      }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 14,
        borderRadius: 16,
        borderWidth: 0,
        borderLeftWidth: isCurrent ? 3 : 0,
        borderColor: isCurrent ? t.tokens.accent_vivid : "transparent",
        backgroundColor: isCurrent ? s.rowCurrentBg : s.elevatedBg,
        padding: 12,
      }}
    >
      <View
        role="button"
        testID="search-top-hit-row"
        accessibilityLabel={
          isCurrent
            ? `Play ${title}${subtitle ? `, ${subtitle}` : ""}, currently playing`
            : `Play ${title}${subtitle ? `, ${subtitle}` : ""}`
        }
        onPress={() => props.onPlay()}
        onKeyDown={(event) => onActivateKey(event, () => props.onPlay())}
        activeStyle={{ opacity: 0.86 }}
        focusVisibleStyle={focusOutline}
        style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 14, borderRadius: 10 }}
      >
        <If
          when={artwork.length > 0}
          else={
            <View
              style={{
                width: 56,
                height: 56,
                borderRadius: 10,
                borderWidth: isCurrent ? 2 : 1,
                borderColor: artBorder,
                backgroundColor: s.elevatedBg,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <BrowseIcon name="search" size={20} color={isCurrent ? t.tokens.accent_vivid : t.tokens.ink_distant} />
            </View>
          }
        >
          <Image
            src={artwork}
            accessibilityLabel={title}
            style={{
              width: 56,
              height: 56,
              borderRadius: 10,
              borderWidth: isCurrent ? 2 : 1,
              borderColor: artBorder,
              objectFit: "cover",
              backgroundColor: s.elevatedBg,
            }}
          />
        </If>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Text
              style={{
                fontSize: 10,
                fontWeight: "700",
                letterSpacing: 1.1,
                color: t.tokens.accent_vivid,
                numberOfLines: 1,
              }}
            >
              {isCurrent ? "NOW PLAYING" : "TOP HIT"}
            </Text>
            <If when={showLiveBadge}>
              <LiveBadge theme={t} status={effectiveLiveStatus} testID="search-top-hit-live" />
            </If>
          </View>
          <Text
            style={{
              fontSize: 16,
              fontWeight: "700",
              color: isCurrent ? t.tokens.accent_vivid : t.tokens.ink_active,
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            {title}
          </Text>
          <If when={subtitle.length > 0}>
            <Text
              style={{
                fontSize: 13,
                color: t.tokens.ink_middle,
                numberOfLines: 1,
                textOverflow: "ellipsis",
              }}
            >
              {subtitle}
            </Text>
          </If>
        </View>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <If when={typeof props.onToggleLike === "function"}>
          <View
            role="button"
            testID="search-top-hit-like"
            accessibilityLabel={isLiked ? `Unlike ${title}` : `Like ${title}`}
            accessibilityState={{ selected: isLiked }}
            onPress={() => props.onToggleLike?.()}
            onKeyDown={(event) => onActivateKey(event, () => props.onToggleLike?.())}
            hoverStyle={{
              backgroundColor: parseColorToRgba(t.tokens.ink_active, s.isDark ? 0.18 : 0.12),
            }}
            activeStyle={{ opacity: 0.82 }}
            focusVisibleStyle={focusOutline}
            style={{
              width: 44,
              height: 44,
              borderRadius: 22,
              borderWidth: 0,
              borderColor: "transparent",
              backgroundColor: s.pillBg,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <BrowseIcon
              name={isLiked ? "heart_filled" : "heart"}
              size={16}
              color={isLiked ? t.tokens.accent_vivid : t.tokens.ink_active}
            />
          </View>
        </If>
        <View
          role="button"
          testID="search-top-hit-play-next"
          accessibilityLabel={`Play ${title} next`}
          onPress={() => props.onPlayNext()}
          onKeyDown={(event) => onActivateKey(event, () => props.onPlayNext())}
          hoverStyle={{
            backgroundColor: parseColorToRgba(t.tokens.ink_active, s.isDark ? 0.18 : 0.12),
          }}
          activeStyle={{ opacity: 0.82 }}
          focusVisibleStyle={focusOutline}
          style={{
            width: 44,
            height: 44,
            borderRadius: 22,
            borderWidth: 0,
            borderColor: "transparent",
            backgroundColor: s.pillBg,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <BrowseIcon name="queue" size={16} color={t.tokens.ink_active} />
        </View>
        <View
          role="button"
          testID="search-top-hit-play"
          accessibilityLabel={subtitle ? `Play ${title}, ${subtitle}` : `Play ${title}`}
          onPress={() => props.onPlay()}
          onKeyDown={(event) => onActivateKey(event, () => props.onPlay())}
          hoverStyle={{ opacity: 0.92 }}
          activeStyle={{ opacity: 0.82 }}
          focusVisibleStyle={focusOutline}
          style={{
            width: 44,
            height: 44,
            borderRadius: 22,
            backgroundColor: t.tokens.accent_vivid,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <BrowseIcon name="play" size={18} color={t.tokens.on_accent} />
        </View>
      </View>
    </View>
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
        accessibilityLabel="Retry search"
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

export function SearchView(props: SearchViewProps) {
  const t = props.theme;
  const allow = props.allowAmbient;

  const showAllSongs = signal(false);
  const showAllArtists = signal(false);
  const showAllAlbums = signal(false);
  const localCategory = signal<SearchCategory>("all");
  const localSort = signal<SearchSortOption>("relevance");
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
    announceAction(liked ? `Removed ${trackLabel(track)} from liked` : `Liked ${trackLabel(track)}`);
  };
  let lastQuery = trimmedQuery(props.query);
  effect(() => {
    const nextQuery = trimmedQuery(props.query);
    if (nextQuery === lastQuery) return;
    lastQuery = nextQuery;
    showAllSongs.set(false);
    showAllArtists.set(false);
    showAllAlbums.set(false);
    localCategory.set("all");
  });

  const dismissedRecents = signal<readonly string[]>([]);
  let lastRecentsKey = "";
  effect(() => {
    const key = cleanStringList(props.recentSearches).join("\u0000");
    if (key === lastRecentsKey) return;
    lastRecentsKey = key;
    dismissedRecents.set([]);
  });

  const expanded = () => props.mode === "expanded";
  const activeScope = (): SearchScope => props.activeScope ?? "ytm";
  const showScopes = () => typeof props.onScopeChange === "function";

  let cachedResultsRef: SearchResults | null | undefined;
  let cachedBuckets = {
    songs: [] as Track[],
    artists: [] as CollectionRef[],
    albums: [] as CollectionRef[],
    videos: [] as Track[],
    playlists: [] as CollectionRef[],
    shorts: [] as Track[],
    live: [] as Track[],
    count: 0,
  };
  const buckets = () => {
    const raw = props.results;
    if (raw === cachedResultsRef) return cachedBuckets;
    const s = songsOf(raw);
    const ar = artistsOf(raw);
    const al = albumsOf(raw);
    const v = videosOf(raw);
    const p = playlistsOf(raw);
    const sh = shortsOf(raw);
    const lv = liveTracksOf(raw);
    cachedResultsRef = raw;
    cachedBuckets = {
      songs: s,
      artists: ar,
      albums: al,
      videos: v,
      playlists: p,
      shorts: sh,
      live: lv,
      count: s.length + ar.length + al.length + v.length + p.length + sh.length + optionalTrackBucket(raw, "live").length,
    };
    return cachedBuckets;
  };

  const queryEmpty = () => trimmedQuery(props.query).length === 0;
  const hasResults = () => buckets().count > 0;
  const errorPresent = () => cleanText(props.error).length > 0;
  const offline = () => isOfflineError(props.error);
  const surfaceState = () =>
    resolveSearchSurfaceState({
      query: props.query,
      loading: props.loading,
      error: props.error,
      hasResults: hasResults(),
      hasReceivedResults: props.results !== null,
    });
  const showLoading = () => surfaceState() === "loading";
  const blockingError = () => surfaceState() === "error";
  const inlineError = () => errorPresent() && hasResults();
  const showNoResults = () => surfaceState() === "no_results";

  const songs = () => buckets().songs;
  const artists = () => buckets().artists;
  const albums = () => buckets().albums;
  const videos = () => buckets().videos;
  const playlists = () => buckets().playlists;
  const shorts = () => buckets().shorts;
  const liveTracks = () => buckets().live;

  const category = (): SearchFilterId => normalizeCategory(props.activeCategory ?? localCategory());
  const sortBy = (): SearchSortId => normalizeSort(props.activeSort ?? localSort());
  const selectCategory = (next: SearchCategory) => {
    const safe = normalizeCategory(next);
    if (typeof props.onCategoryChange === "function") props.onCategoryChange(safe);
    else localCategory.set(safe);
    const activeSort = sortBy();
    props.onSearchParamsChange?.(encodeSearchParams(safe, activeSort), safe, activeSort);
  };
  const selectSort = (next: SearchSortOption) => {
    const safe = normalizeSort(next);
    localSort.set(safe);
    if (typeof props.onSortChange === "function") props.onSortChange(safe);
    const activeFilter = category();
    props.onSearchParamsChange?.(encodeSearchParams(activeFilter, safe), activeFilter, safe);
  };
  const showBucket = (id: SearchCategory): boolean => category() === "all" || category() === id;
  const bucketCount = (): number => {
    const b = buckets();
    if (category() === "songs") return b.songs.length;
    if (category() === "videos") return b.videos.length;
    if (category() === "albums") return b.albums.length;
    if (category() === "channels") return b.artists.length;
    if (category() === "playlists") return b.playlists.length;
    if (category() === "live") return b.live.length;
    if (category() === "shorts") return b.shorts.length;
    return b.count;
  };
  const categoryEmpty = () =>
    hasResults() && !queryEmpty() && category() !== "all" && bucketCount() === 0;
  const resultCountAnnouncement = (): string => {
    const q = trimmedQuery(props.query);
    if (!q || props.loading || errorPresent()) return "";
    if (showNoResults()) return `No results for '${q}'`;
    if (!hasResults()) return "";
    const activeCat = category();
    const count = bucketCount();
    if (activeCat === "all") {
      return count === 1 ? `1 result for '${q}'` : `${count} results for '${q}'`;
    }
    const label = categoryLabel(activeCat);
    if (count === 0) return `No ${label} match '${q}'`;
    return `${count} ${label} for '${q}'`;
  };

  let cachedSugRef: readonly string[] | undefined | null;
  let cachedSugQuery = "";
  let cachedSug: string[] = [];
  const suggestions = (): string[] => {
    const raw = props.suggestions;
    const q = trimmedQuery(props.query);
    if (raw === cachedSugRef && q === cachedSugQuery) return cachedSug;
    cachedSugRef = raw;
    cachedSugQuery = q;
    cachedSug = filterSearchSuggestions(raw, q, SUGGESTIONS_LIMIT);
    return cachedSug;
  };
  const showSuggestions = () => !queryEmpty() && suggestions().length > 0;
  let cachedRecRef: readonly string[] | undefined | null;
  let cachedRecAll: string[] = [];
  const recents = (): string[] => {
    const raw = props.recentSearches;
    if (raw !== cachedRecRef) {
      cachedRecRef = raw;
      cachedRecAll = sanitizeSearchQueryList(raw, RECENTS_LIMIT);
    }
    const hidden = dismissedRecents();
    return hidden.length === 0 ? cachedRecAll : cachedRecAll.filter((item) => !hidden.includes(item));
  };
  const removeRecent = (text: string) => {
    if (typeof props.onRemoveRecentSearch === "function") {
      props.onRemoveRecentSearch(text);
      return;
    }
    const current = recents();
    const remaining = current.filter((item) => item !== text);
    if (remaining.length === 0) {
      dismissedRecents.set(current);
      props.onClearRecentSearches?.();
      return;
    }
    dismissedRecents.set([...dismissedRecents(), text]);
  };
  const showRecents = () => queryEmpty() && recents().length > 0;
  const showSearchHint = () =>
    (queryEmpty() && !showRecents()) ||
    (!props.loading && !errorPresent() && props.results === null && !showRecents());
  const showTopHit = () => !queryEmpty() && songs().length > 0;
  const topHitSong = (): Track | null => (showTopHit() ? songs()[0] ?? null : null);
  const remainingSongs = () => {
    const rest = showTopHit() ? songs().slice(1) : songs();
    const limit = showTopHit() ? Math.max(0, SONGS_PREVIEW - 1) : SONGS_PREVIEW;
    return showAllSongs() ? rest : rest.slice(0, limit);
  };
  const visibleArtists = () => {
    const all = artists();
    return showAllArtists() ? all : all.slice(0, ARTISTS_PREVIEW);
  };
  const visibleAlbums = () => {
    const all = albums();
    return showAllAlbums() ? all : all.slice(0, ALBUMS_PREVIEW);
  };
  const topCandidate = (): TopResultCandidate | null =>
    pickTopResult(props.results, props.query);

  const openCandidate = (candidate: TopResultCandidate | null) => {
    if (!candidate) return;
    if (candidate.kind === "song") {
      if (candidate.track) handlePlayTrack(candidate.track, songs());
      return;
    }
    if (candidate.ref) props.onOpenCollection(candidate.ref);
  };
  const isCandidateCurrent = (candidate: TopResultCandidate | null): boolean =>
    Boolean(candidate && candidate.kind === "song" && candidate.track && props.activeTrackId === candidate.track.videoId);
  const isCandidateLive = (candidate: TopResultCandidate | null): boolean =>
    Boolean(candidate && candidate.kind === "song" && candidate.track && isLiveTrack(candidate.track));

  const topColumnStyle = expanded()
    ? { flex: 1, minWidth: 280, maxWidth: 420 }
    : { minWidth: 0 };
  const splitStyle = expanded()
    ? { flexDirection: "row" as const, alignItems: "flex-start" as const, gap: 24 }
    : { flexDirection: "column" as const, alignItems: "stretch" as const, gap: 20 };

  return (
    <Scroll testID="search-view" style={{ flex: 1, backgroundColor: "transparent" }}>
      <View
        style={{
          paddingLeft: Math.max(24, browseInset(props.mode)),
          paddingRight: Math.max(24, browseInset(props.mode)),
          paddingTop: 20,
          paddingBottom: Math.max(browseBottomClearance(props.mode), props.mode === "compact" ? 216 : 188),
          gap: 20,
          minWidth: 0,
        }}
      >
        <Text
          testID="search-result-count-announcement"
          accessibilityLiveRegion="polite"
          style={{ height: 1, width: 1, fontSize: 1, color: t.tokens.foundation }}
        >
          {resultCountAnnouncement()}
        </Text>

        <If when={showScopes()}>
          <ScopeChips
            theme={t}
            allowAmbient={allow}
            activeScope={activeScope()}
            onScopeChange={(scope) => props.onScopeChange?.(scope)}
          />
        </If>

        <If when={showSuggestions()}>
          <SuggestionRow
            theme={t}
            allowAmbient={allow}
            suggestions={suggestions()}
            onSelect={(text) => props.onSelectSuggestion?.(text)}
          />
        </If>

        <If when={showRecents()}>
          <RecentSearches
            theme={t}
            allowAmbient={allow}
            recents={recents()}
            onSelect={(text) => props.onSelectSuggestion?.(text)}
            onRemove={(text) => removeRecent(text)}
            onClear={() => props.onClearRecentSearches?.()}
          />
        </If>

        <If when={showSearchHint()}>
          <BrowseState
            theme={t}
            allowAmbient={allow}
            kind="empty"
            title="Search music"
            message="Type in the search bar above."
            testID="search-empty-state"
          />
        </If>

        <If when={!queryEmpty()}>
          <View testID="search-controls" style={{ gap: 8, minHeight: 104 }}>
            <CategoryPills
              theme={t}
              allowAmbient={allow}
              activeCategory={category()}
              onSelect={(next) => selectCategory(next)}
            />
            <SortPills
              theme={t}
              allowAmbient={allow}
              activeSort={sortBy()}
              onSelect={(next) => selectSort(next)}
            />
          </View>
        </If>

        <If when={showLoading()}>
          <View testID="search-loading" style={{ gap: 16 }}>
            <BrowseSkeleton theme={t} allowAmbient={allow} rows={5} />
          </View>
        </If>

        <If when={blockingError()}>
          <BrowseState
            theme={t}
            allowAmbient={allow}
            kind="error"
            title={offline() ? "You're offline." : "Couldn't refresh."}
            message="Check your connection and try again."
            actionLabel="Retry"
            onAction={props.onRetry}
            testID="search-error-state"
          />
        </If>

        <If when={inlineError()}>
          <RefreshBanner
            theme={t}
            allowAmbient={allow}
            message={offline() ? "You're offline." : "Couldn't refresh."}
            onRetry={props.onRetry}
            testID="search-refresh-error"
          />
        </If>

        <If when={showNoResults()}>
          <BrowseState
            theme={t}
            allowAmbient={allow}
            kind="empty"
            title={`No results for '${trimmedQuery(props.query)}'`}
            message="Check the spelling or try a different search."
            actionLabel="Clear search"
            onAction={props.onClear}
            testID="search-no-results"
          />
        </If>

        <If when={hasResults() && !queryEmpty()}>
          <View testID="search-results" style={{ gap: 28 }}>
            <Text
              testID="search-action-announcement"
              accessibilityLiveRegion="polite"
              style={{ height: 1, width: 1, fontSize: 1, color: t.tokens.foundation }}
            >
              {actionFeedback()}
            </Text>
            <If
              when={
                (category() === "all" && topCandidate() !== null) ||
                (showBucket("songs") && songs().length > 0)
              }
            >
              <View testID="search-top-split" style={splitStyle}>
                <If when={category() === "all" && topCandidate() !== null}>
                  <View testID="search-top-result-column" style={topColumnStyle}>
                    <View style={{ gap: 14 }}>
                      <SectionHeader
                        theme={t}
                        allowAmbient={allow}
                        eyebrow="BEST MATCH"
                        title="Top result"
                        testID="search-top-result-header"
                      />
                      <TopResultCard
                        theme={t}
                        allowAmbient={allow}
                        candidate={topCandidate()}
                        isCurrent={isCandidateCurrent(topCandidate())}
                        isLive={isCandidateLive(topCandidate())}
                        onOpen={() => openCandidate(topCandidate())}
                        onPlay={() => openCandidate(topCandidate())}
                      />
                    </View>
                  </View>
                </If>

                <If when={showBucket("songs") && songs().length > 0}>
                <View
                  testID="search-songs"
                  style={
                    expanded()
                      ? { flex: 1.5, minWidth: 0, gap: 10 }
                      : { minWidth: 0, gap: 10 }
                  }
                >
                  <SectionHeader
                    theme={t}
                    allowAmbient={allow}
                    title="Songs"
                    testID="search-songs-header"
                    inlineAction={
                      <ActionPill
                        theme={t}
                        allowAmbient={allow}
                        label="Play"
                        icon="play"
                        variant="primary"
                        testID="search-songs-play"
                        accessibilityLabel="Play songs"
                        onPress={() => {
                          const list = songs();
                          const first = list[0];
                          if (first) handlePlayTrack(first, list);
                        }}
                      />
                    }
                    showAllLabel={
                      songs().length > SONGS_PREVIEW
                        ? showAllSongs()
                          ? "Show less"
                          : "Show all"
                        : undefined
                    }
                    onShowAll={
                      songs().length > SONGS_PREVIEW
                        ? () => showAllSongs.set(!showAllSongs())
                        : undefined
                    }
                  />
                  <If when={topHitSong() !== null}>
                    <TopHitHeroCard
                      theme={t}
                      allowAmbient={allow}
                      track={topHitSong()!}
                      isCurrent={props.activeTrackId === topHitSong()!.videoId}
                      isLiked={likedSet().has(topHitSong()!.videoId)}
                      isLive={isLiveTrack(topHitSong())}
                      onPlay={() => {
                        const hit = topHitSong();
                        if (hit) handlePlayTrack(hit, songs());
                      }}
                      onPlayNext={() => {
                        const hit = topHitSong();
                        if (hit) handlePlayNext(hit);
                      }}
                      onToggleLike={() => {
                        const hit = topHitSong();
                        if (hit) handleToggleLike(hit);
                      }}
                    />
                  </If>
                  <View style={{ gap: 6 }}>
                    <Each of={remainingSongs()} key={(track) => cleanText(track.videoId) || track.title}>
                      {(track) => (
                        <SearchTrackRow
                          theme={t}
                          allowAmbient={allow}
                          track={track()}
                          isCurrent={props.activeTrackId === track().videoId}
                          isLiked={likedSet().has(track().videoId)}
                          onPlay={(picked) => handlePlayTrack(picked, songs())}
                          onQueueNext={handlePlayNext}
                          onAddToQueue={handleAddToQueue}
                          onToggleLike={handleToggleLike}
                        />
                      )}
                    </Each>
                  </View>
                </View>
                </If>
              </View>
            </If>

            <If when={categoryEmpty()}>
              <CategoryEmptyHint
                theme={t}
                allowAmbient={allow}
                category={category()}
                query={trimmedQuery(props.query)}
                onShowAll={() => selectCategory("all")}
              />
            </If>

            <If when={(showBucket("live") || category() === "live") && liveTracks().length > 0}>
              <View testID="search-live" style={{ gap: 10 }}>
                <SectionHeader
                  theme={t}
                  allowAmbient={allow}
                  title="Live"
                  testID="search-live-header"
                />
                <View style={{ gap: 6 }}>
                  <Each
                    of={liveTracks().slice(0, VIDEOS_LIMIT)}
                    key={(track) => cleanText(track.videoId) || track.title}
                  >
                    {(track) => (
                      <SearchTrackRow
                        theme={t}
                        allowAmbient={allow}
                        track={track()}
                        forceLive={true}
                        isCurrent={props.activeTrackId === track().videoId}
                        isLiked={likedSet().has(track().videoId)}
                        onPlay={(picked) => handlePlayTrack(picked, liveTracks())}
                        onQueueNext={handlePlayNext}
                        onAddToQueue={handleAddToQueue}
                        onToggleLike={handleToggleLike}
                      />
                    )}
                  </Each>
                </View>
              </View>
            </If>

            <If when={showBucket("channels") && artists().length > 0}>
              <View testID="search-artists" style={{ gap: 14 }}>
                <SectionHeader
                  theme={t}
                  allowAmbient={allow}
                  title="Artists"
                  testID="search-artists-header"
                  showAllLabel={
                    artists().length > ARTISTS_PREVIEW
                      ? showAllArtists()
                        ? "Show less"
                        : "Show all"
                      : undefined
                  }
                  onShowAll={
                    artists().length > ARTISTS_PREVIEW
                      ? () => showAllArtists.set(!showAllArtists())
                      : undefined
                  }
                />
                <If
                  when={showAllArtists()}
                  else={
                    <HorizontalShelf testID="search-artists-shelf">
                      <Each of={visibleArtists()} key={(ref) => cleanText(ref.browseId) || ref.title}>
                        {(ref) => (
                          <TrackCard
                            theme={t}
                            allowAmbient={allow}
                            title={cleanText(ref().title) || "Untitled"}
                            subtitle={collectionSubtitle(ref())}
                            artworkUrl={ref().artworkUrl}
                            circular={true}
                            size={160}
                            onPress={() => props.onOpenCollection(ref())}
                            testID={`search-artist-${cleanText(ref().browseId) || "item"}`}
                          />
                        )}
                      </Each>
                    </HorizontalShelf>
                  }
                >
                  <ArtworkGrid theme={t} allowAmbient={allow}>
                    <Each of={artists()} key={(ref) => cleanText(ref.browseId) || ref.title}>
                      {(ref) => (
                        <TrackCard
                          theme={t}
                          allowAmbient={allow}
                          title={cleanText(ref().title) || "Untitled"}
                          subtitle={collectionSubtitle(ref())}
                          artworkUrl={ref().artworkUrl}
                          circular={true}
                          size={160}
                          onPress={() => props.onOpenCollection(ref())}
                          testID={`search-artist-${cleanText(ref().browseId) || "item"}`}
                        />
                      )}
                    </Each>
                  </ArtworkGrid>
                </If>
              </View>
            </If>

            <If when={showBucket("albums") && albums().length > 0}>
              <View testID="search-albums" style={{ gap: 14 }}>
                <SectionHeader
                  theme={t}
                  allowAmbient={allow}
                  title="Albums"
                  testID="search-albums-header"
                  showAllLabel={
                    albums().length > ALBUMS_PREVIEW
                      ? showAllAlbums()
                        ? "Show less"
                        : "Show all"
                      : undefined
                  }
                  onShowAll={
                    albums().length > ALBUMS_PREVIEW
                      ? () => showAllAlbums.set(!showAllAlbums())
                      : undefined
                  }
                />
                <If
                  when={showAllAlbums()}
                  else={
                    <HorizontalShelf testID="search-albums-shelf">
                      <Each of={visibleAlbums()} key={(ref) => cleanText(ref.browseId) || ref.title}>
                        {(ref) => (
                          <TrackCard
                            theme={t}
                            allowAmbient={allow}
                            title={cleanText(ref().title) || "Untitled"}
                            subtitle={collectionSubtitle(ref())}
                            artworkUrl={ref().artworkUrl}
                            size={160}
                            onPress={() => props.onOpenCollection(ref())}
                            testID={`search-album-${cleanText(ref().browseId) || "item"}`}
                          />
                        )}
                      </Each>
                    </HorizontalShelf>
                  }
                >
                  <ArtworkGrid theme={t} allowAmbient={allow}>
                    <Each of={albums()} key={(ref) => cleanText(ref.browseId) || ref.title}>
                      {(ref) => (
                        <TrackCard
                          theme={t}
                          allowAmbient={allow}
                          title={cleanText(ref().title) || "Untitled"}
                          subtitle={collectionSubtitle(ref())}
                          artworkUrl={ref().artworkUrl}
                          size={160}
                          onPress={() => props.onOpenCollection(ref())}
                          testID={`search-album-${cleanText(ref().browseId) || "item"}`}
                        />
                      )}
                    </Each>
                  </ArtworkGrid>
                </If>
              </View>
            </If>

            <If when={showBucket("videos") && videos().length > 0}>
              <View testID="search-videos" style={{ gap: 10 }}>
                <SectionHeader
                  theme={t}
                  allowAmbient={allow}
                  title="Videos"
                  testID="search-videos-header"
                />
                <View style={{ gap: 6 }}>
                  <Each of={videos().slice(0, VIDEOS_LIMIT)} key={(track) => cleanText(track.videoId) || track.title}>
                    {(track) => (
                      <SearchTrackRow
                        theme={t}
                        allowAmbient={allow}
                        track={track()}
                        isCurrent={props.activeTrackId === track().videoId}
                        isLiked={likedSet().has(track().videoId)}
                        onPlay={(picked) => handlePlayTrack(picked, videos())}
                        onQueueNext={handlePlayNext}
                        onAddToQueue={handleAddToQueue}
                        onToggleLike={handleToggleLike}
                      />
                    )}
                  </Each>
                </View>
              </View>
            </If>

            <If when={showBucket("playlists") && playlists().length > 0}>
              <View testID="search-playlists" style={{ gap: 12 }}>
                <SectionHeader
                  theme={t}
                  allowAmbient={allow}
                  title="Playlists"
                  testID="search-playlists-header"
                />
                <HorizontalShelf testID="search-playlists-shelf">
                  <Each of={playlists().slice(0, PLAYLISTS_LIMIT)} key={(ref) => cleanText(ref.browseId) || ref.title}>
                    {(ref) => (
                      <TrackCard
                        theme={t}
                        allowAmbient={allow}
                        title={cleanText(ref().title) || "Untitled"}
                        subtitle={collectionSubtitle(ref())}
                        artworkUrl={ref().artworkUrl}
                        size={160}
                        onPress={() => props.onOpenCollection(ref())}
                        testID={`search-playlist-${cleanText(ref().browseId) || "item"}`}
                      />
                    )}
                  </Each>
                </HorizontalShelf>
              </View>
            </If>

            <If when={showBucket("shorts") && shorts().length > 0}>
              <View testID="search-shorts" style={{ gap: 10 }}>
                <SectionHeader
                  theme={t}
                  allowAmbient={allow}
                  title="Shorts"
                  testID="search-shorts-header"
                />
                <View style={{ gap: 6 }}>
                  <Each
                    of={shorts().slice(0, VIDEOS_LIMIT)}
                    key={(track) => cleanText(track.videoId) || track.title}
                  >
                    {(track) => (
                      <SearchTrackRow
                        theme={t}
                        allowAmbient={allow}
                        track={track()}
                        isCurrent={props.activeTrackId === track().videoId}
                        isLiked={likedSet().has(track().videoId)}
                        onPlay={(picked) => handlePlayTrack(picked, shorts())}
                        onQueueNext={handlePlayNext}
                        onAddToQueue={handleAddToQueue}
                        onToggleLike={handleToggleLike}
                      />
                    )}
                  </Each>
                </View>
              </View>
            </If>
          </View>
        </If>
      </View>
    </Scroll>
  );
}

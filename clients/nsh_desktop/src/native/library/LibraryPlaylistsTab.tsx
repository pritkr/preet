// Preet desktop v1 — extracted Library Playlists tab with memoized card windowing.
// Semantic tokens only; zero raw hex colors, zero blur in cards/rows.

import { Image, Text, View, computed, signal } from "nsh";
import { Input } from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";
import { parseColorToRgba } from "../../kawarp_shader";
import type { PlaylistRecord, Track } from "../../model/v1_contracts";
import type { ResolvedTheme } from "../../themes";
import { ArtworkGrid, BrowseSkeleton, EmptyHint, TrackRow, type createBrowseStyles } from "../browse/BrowsePrimitives";
import { PreetIcon } from "../icons/PreetIcons";
import type { LibraryViewProps } from "../v1_props";
import { LibraryImportSheet } from "./LibraryImportSheet";
import { formatPlaylistMeta, validatePlaylistName, type LibrarySourceFilter } from "./library_model";
import {
  CARD_LIMIT_STEP,
  EMPTY_IDS,
  EMPTY_PLAYLISTS,
  EMPTY_TRACKS,
  INITIAL_CARD_LIMIT,
  INITIAL_ROW_LIMIT,
  ROW_LIMIT_STEP,
  clean,
  isValidPlaylist,
  isValidTrack,
  playlistArtworks,
  safeExportPlaylist,
  singleLine,
  sliceWithMore,
} from "./library_shared";
import { canMoveTrack, type PlaylistFormat } from "./playlist_io";

export interface LibraryPlaylistsTabProps {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly styles: ReturnType<typeof createBrowseStyles>;
  readonly mode: LibraryViewProps["mode"];
  readonly touchMin?: number;
  readonly loading: boolean;
  readonly showSkeleton: boolean;
  readonly ownerName?: string;
  readonly emptyText: string;
  readonly visiblePlaylists: () => readonly PlaylistRecord[];
  readonly totalPlaylistsCount: () => number;
  readonly filterQuery: () => string;
  readonly sourceFilter: () => LibrarySourceFilter;
  readonly likedIds: () => readonly string[];
  readonly isActiveTrack: (videoId: string) => boolean;
  readonly searchAndSortControls: () => JSX.Element;
  readonly sourceFilterChips: () => JSX.Element;
  readonly clearFilterBlock: (message: string, testID?: string) => JSX.Element;
  readonly onCreatePlaylist: (name: string) => void;
  readonly onDeletePlaylist: (id: string) => void;
  readonly onPlayPlaylist: (playlist: PlaylistRecord) => void;
  readonly onPlayTrack: (track: Track, seed?: readonly Track[]) => void;
  readonly onPlayNext: (track: Track) => void;
  readonly onAddToQueue: (track: Track) => void;
  readonly onToggleLike: (track: Track) => void;
  readonly onRenamePlaylist?: (id: string, name: string) => void;
  readonly onRemoveFromPlaylist?: (playlistId: string, videoId: string) => void;
  readonly onReorderPlaylistTrack?: (playlistId: string, fromIndex: number, toIndex: number) => void;
  readonly onImportPlaylist?: (name: string, tracks: readonly Track[], format: PlaylistFormat) => void;
  readonly onExportPlaylist?: (playlist: PlaylistRecord, format: PlaylistFormat, content: string, filename: string) => void;
  readonly onExploreTrending?: () => void;
  readonly onExploreAction: () => void;
  readonly onSignIn?: () => void;
  readonly exportError: () => string | null;
  readonly onExportError: (message: string | null) => void;
}

export function LibraryPlaylistsTab(props: LibraryPlaylistsTabProps) {
  const t = props.theme;
  const s = props.styles;
  const isDark = t.polarity === "dark";
  const touchMin = props.touchMin;

  const showNewPlaylist = signal(false);
  const showImportSheet = signal(false);
  const importDraft = signal("");
  const newName = signal("");
  const playlistNameError = signal<string | null>(null);
  const expandedId = signal<string | null>(null);
  const confirmDeleteId = signal<string | null>(null);
  const renamingId = signal<string | null>(null);
  const renameDraft = signal("");
  const cardLimit = signal(INITIAL_CARD_LIMIT);
  const expandedTrackLimit = signal(INITIAL_ROW_LIMIT);

  const safeVisiblePlaylists = computed<readonly PlaylistRecord[]>(() => {
    const raw = props.visiblePlaylists();
    return Array.isArray(raw) ? raw.filter(isValidPlaylist) : EMPTY_PLAYLISTS;
  });
  const safeLikedIds = computed<readonly string[]>(() => {
    const raw = props.likedIds();
    return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === "string" && id.length > 0) : EMPTY_IDS;
  });
  const windowedPlaylists = computed(() => sliceWithMore(safeVisiblePlaylists(), cardLimit()));

  const submitCreatePlaylist = () => {
    const check = validatePlaylistName(newName());
    if (!check.ok) {
      playlistNameError.set(check.error);
      return;
    }
    playlistNameError.set(null);
    props.onCreatePlaylist(check.value);
    newName.set("");
    showNewPlaylist.set(false);
  };

  const handleImportConfirm = (name: string, tracks: readonly Track[], format: PlaylistFormat) => {
    if (props.onImportPlaylist) props.onImportPlaylist(name, tracks, format);
    else props.onCreatePlaylist(name);
    importDraft.set("");
    showImportSheet.set(false);
  };

  const handleExportPlaylist = (pl: PlaylistRecord, format: PlaylistFormat) => {
    const result = safeExportPlaylist(pl, format);
    if (!result.ok) {
      props.onExportError(result.error);
      return;
    }
    props.onExportError(null);
    props.onExportPlaylist?.(pl, result.format, result.content, result.filename);
  };

  const submitRename = (id: string) => {
    if (!id) return;
    const check = validatePlaylistName(renameDraft());
    if (!check.ok) {
      playlistNameError.set(check.error);
      return;
    }
    playlistNameError.set(null);
    props.onRenamePlaylist?.(id, check.value);
    renamingId.set(null);
    renameDraft.set("");
  };

  const movePlaylistTrack = (pl: PlaylistRecord, fromIndex: number, direction: "up" | "down") => {
    if (!isValidPlaylist(pl)) return;
    const tracks = Array.isArray(pl.tracks) ? pl.tracks.filter(isValidTrack) : EMPTY_TRACKS;
    if (!canMoveTrack(fromIndex, tracks.length, direction)) return;
    const toIndex = direction === "up" ? fromIndex - 1 : fromIndex + 1;
    props.onReorderPlaylistTrack?.(pl.id, fromIndex, toIndex);
  };

  const pillSurface = {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: t.tokens.border,
    backgroundColor: t.tokens.elevated,
    paddingLeft: 14,
    paddingRight: 14,
    paddingTop: 7,
    paddingBottom: 7,
    flexDirection: "row" as const,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    minHeight: touchMin,
    gap: 6,
  };

  const fieldStyle = {
    flex: 1,
    height: touchMin ?? 38,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: t.tokens.border,
    backgroundColor: t.tokens.elevated,
    color: t.tokens.ink_active,
    placeholderColor: t.tokens.ink_distant,
    paddingLeft: 12,
    paddingRight: 12,
    fontSize: 13,
  };

  return (
    <View style={{ gap: 14 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <View
            role="button"
            testID="library-new-playlist-toggle"
            accessibilityLabel="New playlist"
            onPress={() => {
              showNewPlaylist.set(!showNewPlaylist());
              playlistNameError.set(null);
            }}
            {...s.interactiveStates}
            style={pillSurface}
          >
            <PreetIcon name={showNewPlaylist() ? "close" : "plus"} size={13} color={t.tokens.ink_active} />
            <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_active }}>
              {showNewPlaylist() ? "Cancel" : "New playlist"}
            </Text>
          </View>
          <View
            role="button"
            testID="library-import-playlist-toggle"
            accessibilityLabel="Import playlist"
            accessibilityState={{ selected: showImportSheet() }}
            onPress={() => {
              showImportSheet.set(!showImportSheet());
              importDraft.set("");
            }}
            {...s.interactiveStates}
            style={{
              ...pillSurface,
              borderColor: showImportSheet() ? t.tokens.accent_vivid : t.tokens.border,
            }}
          >
            <PreetIcon name={showImportSheet() ? "close" : "plus"} size={13} color={t.tokens.ink_active} />
            <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_active }}>
              {showImportSheet() ? "Cancel" : "Import playlist"}
            </Text>
          </View>
        </View>
        {props.searchAndSortControls()}
      </View>

      <If when={showNewPlaylist()}>
        <View style={{ gap: 6 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Input
              testID="playlist-name-input"
              value={newName()}
              placeholder="Playlist name"
              accessibilityLabel="New playlist name"
              onChange={(e) => {
                newName.set(typeof e?.value === "string" ? e.value : "");
                if (playlistNameError()) playlistNameError.set(null);
              }}
              style={fieldStyle}
            />
            <View
              role="button"
              testID="playlist-create-button"
              accessibilityLabel="Create playlist"
              accessibilityState={{ disabled: newName().trim().length === 0 }}
              onPress={submitCreatePlaylist}
              {...s.accentButtonStates}
              style={{
                height: touchMin ?? 38,
                borderRadius: 999,
                backgroundColor: newName().trim().length > 0 ? t.tokens.accent_vivid : t.tokens.elevated,
                borderWidth: 1,
                borderColor: newName().trim().length > 0 ? t.tokens.accent_vivid : t.tokens.border,
                paddingLeft: 18,
                paddingRight: 18,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: "700", color: newName().trim().length > 0 ? t.tokens.on_accent : t.tokens.ink_distant }}>
                Create
              </Text>
            </View>
          </View>
          <If when={playlistNameError() !== null}>
            <Text style={{ fontSize: 12, color: t.tokens.destructive }}>{playlistNameError() ?? ""}</Text>
          </If>
        </View>
      </If>

      <If when={showImportSheet()}>
        <LibraryImportSheet
          theme={t}
          styles={s}
          touchMin={touchMin}
          draft={importDraft}
          onDraftChange={(value) => importDraft.set(value)}
          onCancel={() => {
            importDraft.set("");
            showImportSheet.set(false);
          }}
          onConfirm={handleImportConfirm}
        />
      </If>

      {props.sourceFilterChips()}

      <If when={props.exportError() !== null}>
        <View
          testID="library-export-error"
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: parseColorToRgba(t.tokens.destructive, isDark ? 0.45 : 0.3),
            backgroundColor: t.tokens.elevated,
            paddingLeft: 12,
            paddingRight: 12,
            paddingTop: 8,
            paddingBottom: 8,
          }}
        >
          <Text style={{ fontSize: 12, fontWeight: "500", color: t.tokens.destructive }}>
            {props.exportError() ?? ""}
          </Text>
          <View
            role="button"
            accessibilityLabel="Dismiss export error"
            onPress={() => props.onExportError(null)}
            {...s.interactiveStates}
            style={{ width: 24, height: 24, borderRadius: 999, alignItems: "center", justifyContent: "center" }}
          >
            <PreetIcon name="close" size={12} color={t.tokens.ink_middle} />
          </View>
        </View>
      </If>

      <If when={props.showSkeleton}>
        <BrowseSkeleton theme={t} allowAmbient={props.allowAmbient} cards={4} rows={0} testID="library-skeleton" />
      </If>
      <If when={!props.loading && safeVisiblePlaylists().length === 0 && props.totalPlaylistsCount() === 0}>
        <View
          testID="library-playlists-empty"
          style={{
            gap: 10,
            borderRadius: 14,
            borderWidth: 1,
            borderColor: t.tokens.border,
            backgroundColor: s.elevatedBg,
            padding: 16,
          }}
        >
          <EmptyHint theme={t} text={props.emptyText} />
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <View
              role="button"
              testID="library-playlists-empty-import"
              accessibilityLabel="Import Playlist"
              onPress={() => {
                showImportSheet.set(true);
                importDraft.set("");
              }}
              {...s.accentButtonStates}
              style={{ ...pillSurface, backgroundColor: t.tokens.accent_vivid, borderColor: t.tokens.accent_vivid }}
            >
              <Text style={{ fontSize: 12, fontWeight: "700", color: t.tokens.on_accent }}>
                Import Playlist
              </Text>
            </View>
            <If when={Boolean(props.onExploreTrending)}>
              <View
                role="button"
                testID="library-playlists-empty-explore"
                accessibilityLabel="Explore Trending"
                onPress={props.onExploreAction}
                {...s.interactiveStates}
                style={pillSurface}
              >
                <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_active }}>
                  Explore Trending
                </Text>
              </View>
            </If>
            <If when={Boolean(props.onSignIn)}>
              <View
                role="button"
                testID="library-playlists-empty-signin"
                accessibilityLabel="Sign In"
                onPress={() => props.onSignIn?.()}
                {...s.interactiveStates}
                style={pillSurface}
              >
                <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_active }}>
                  Sign In
                </Text>
              </View>
            </If>
          </View>
        </View>
      </If>
      <If
        when={
          !props.loading &&
          safeVisiblePlaylists().length === 0 &&
          props.totalPlaylistsCount() > 0 &&
          (props.filterQuery().length > 0 || props.sourceFilter() !== "all")
        }
      >
        {props.clearFilterBlock("No playlists match your filter.", "library-playlists-filter-empty")}
      </If>

      <If when={windowedPlaylists().total > 0}>
        <View style={{ gap: 12 }}>
          <ArtworkGrid theme={t} allowAmbient={props.allowAmbient}>
            <Each of={windowedPlaylists().items} key={(pl, idx) => pl?.id || `playlist-${idx}`}>
              {(pl) => {
                const isAuto = (): boolean => pl().id === "liked_music";
                const artworks = (): string[] => playlistArtworks(pl());
                const expanded = (): boolean => expandedId() === pl().id;
                const confirming = (): boolean => confirmDeleteId() === pl().id;
                const renaming = (): boolean => renamingId() === pl().id;
                const name = (): string => clean(pl().name) || "Untitled playlist";
                const meta = (): string => formatPlaylistMeta(pl(), props.ownerName);
                const tracks = (): readonly Track[] =>
                  Array.isArray(pl().tracks) ? pl().tracks.filter(isValidTrack) : EMPTY_TRACKS;
                const windowedTracks = computed(() => sliceWithMore(tracks(), expandedTrackLimit()));

                return (
                  <View
                    testID={`playlist-card-${pl().id}`}
                    style={{
                      width: props.mode === "compact" ? 176 : 208,
                      borderRadius: 16,
                      borderWidth: 1,
                      borderColor: expanded() ? t.tokens.accent_vivid : t.tokens.border,
                      backgroundColor: s.elevatedBg,
                      padding: 10,
                      gap: 10,
                    }}
                  >
                    <View
                      role="button"
                      testID={`playlist-play-${pl().id}`}
                      accessibilityLabel={`Open playlist ${name()}`}
                      onPress={() => {
                        const next = expanded() ? null : pl().id;
                        expandedId.set(next);
                        expandedTrackLimit.set(INITIAL_ROW_LIMIT);
                        confirmDeleteId.set(null);
                      }}
                      hoverStyle={{ opacity: 0.94, borderColor: t.tokens.accent_vivid }}
                      activeStyle={{ opacity: 0.86, transform: [{ scale: 0.985 }] }}
                      focusVisibleStyle={s.interactiveStates.focusVisibleStyle}
                      style={{
                        width: props.mode === "compact" ? 154 : 186,
                        height: props.mode === "compact" ? 154 : 186,
                        borderRadius: 12,
                        borderWidth: 1,
                        borderColor: expanded()
                          ? t.tokens.accent_vivid
                          : parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.07),
                        backgroundColor: isAuto() ? t.tokens.accent_vivid : t.tokens.foundation,
                        overflow: "hidden",
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <If when={isAuto()}>
                        <PreetIcon name="check" size={44} color={t.tokens.on_accent} strokeWidth={2.5} />
                      </If>
                      <If when={!isAuto() && artworks().length >= 4}>
                        <View style={{ width: "100%", height: "100%", flexDirection: "row", flexWrap: "wrap" }}>
                          <Image src={artworks()[0]!} accessibilityLabel={name()} style={{ width: "50%", height: "50%", objectFit: "cover" }} />
                          <Image src={artworks()[1]!} accessibilityLabel={name()} style={{ width: "50%", height: "50%", objectFit: "cover" }} />
                          <Image src={artworks()[2]!} accessibilityLabel={name()} style={{ width: "50%", height: "50%", objectFit: "cover" }} />
                          <Image src={artworks()[3]!} accessibilityLabel={name()} style={{ width: "50%", height: "50%", objectFit: "cover" }} />
                        </View>
                      </If>
                      <If when={!isAuto() && artworks().length > 0 && artworks().length < 4}>
                        <Image src={artworks()[0]!} accessibilityLabel={name()} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                      </If>
                      <If when={!isAuto() && artworks().length === 0}>
                        <PreetIcon name="library" size={32} color={t.tokens.ink_distant} />
                      </If>
                    </View>

                    <View style={{ gap: 2 }}>
                      <Text style={{ fontSize: 14, lineHeight: 19, fontWeight: "600", color: t.tokens.ink_active, ...singleLine }}>
                        {name()}
                      </Text>
                      <Text style={{ fontSize: 12, lineHeight: 16, color: t.tokens.ink_distant, fontVariant: ["tabular-nums"], ...singleLine }}>
                        {meta()}
                      </Text>
                    </View>

                    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                      <View
                        role="button"
                        accessibilityLabel={`Play ${name()}`}
                        onPress={() => props.onPlayPlaylist(pl())}
                        {...s.accentButtonStates}
                        style={{ borderRadius: 8, backgroundColor: t.tokens.elevated, borderWidth: 1, borderColor: t.tokens.border, paddingLeft: 10, paddingRight: 10, paddingTop: 4, paddingBottom: 4, minHeight: touchMin ?? 44, minWidth: touchMin ?? 44, alignItems: "center", justifyContent: "center" }}
                      >
                        <Text style={{ fontSize: 11, fontWeight: "600", color: t.tokens.ink_active }}>Play</Text>
                      </View>
                      <If when={!isAuto() && Boolean(props.onRenamePlaylist)}>
                        <View
                          role="button"
                          testID={`playlist-rename-${pl().id}`}
                          accessibilityLabel={`Rename ${name()}`}
                          onPress={() => {
                            renamingId.set(renaming() ? null : pl().id);
                            renameDraft.set(name());
                            playlistNameError.set(null);
                          }}
                          {...s.interactiveStates}
                          style={{ borderRadius: 8, borderWidth: 1, borderColor: t.tokens.border, paddingLeft: 8, paddingRight: 8, paddingTop: 4, paddingBottom: 4, minHeight: touchMin ?? 44, minWidth: touchMin ?? 44, alignItems: "center", justifyContent: "center" }}
                        >
                          <Text style={{ fontSize: 11, fontWeight: "500", color: t.tokens.ink_middle }}>Rename</Text>
                        </View>
                      </If>
                      <If when={!isAuto() && Boolean(props.onExportPlaylist)}>
                        <View
                          role="button"
                          testID={`playlist-export-m3u8-${pl().id}`}
                          accessibilityLabel={`Export ${name()} as M3U8`}
                          onPress={() => handleExportPlaylist(pl(), "m3u8")}
                          {...s.interactiveStates}
                          style={{ borderRadius: 8, borderWidth: 1, borderColor: t.tokens.border, paddingLeft: 8, paddingRight: 8, paddingTop: 4, paddingBottom: 4, minHeight: touchMin ?? 44, minWidth: touchMin ?? 44, alignItems: "center", justifyContent: "center" }}
                        >
                          <Text style={{ fontSize: 11, fontWeight: "500", color: t.tokens.ink_middle }}>M3U8</Text>
                        </View>
                        <View
                          role="button"
                          testID={`playlist-export-json-${pl().id}`}
                          accessibilityLabel={`Export ${name()} as JSON`}
                          onPress={() => handleExportPlaylist(pl(), "json")}
                          {...s.interactiveStates}
                          style={{ borderRadius: 8, borderWidth: 1, borderColor: t.tokens.border, paddingLeft: 8, paddingRight: 8, paddingTop: 4, paddingBottom: 4, minHeight: touchMin ?? 44, minWidth: touchMin ?? 44, alignItems: "center", justifyContent: "center" }}
                        >
                          <Text style={{ fontSize: 11, fontWeight: "500", color: t.tokens.ink_middle }}>JSON</Text>
                        </View>
                      </If>
                      <If when={!isAuto() && !confirming()}>
                        <View
                          role="button"
                          testID={`playlist-delete-${pl().id}`}
                          accessibilityLabel={`Delete ${name()}`}
                          onPress={() => confirmDeleteId.set(pl().id)}
                          {...s.dangerButtonStates}
                          style={{ borderRadius: 8, borderWidth: 1, borderColor: t.tokens.destructive, backgroundColor: t.tokens.elevated, paddingLeft: 8, paddingRight: 8, paddingTop: 4, paddingBottom: 4, minHeight: touchMin, minWidth: touchMin, alignItems: "center", justifyContent: "center" }}
                        >
                          <Text style={{ fontSize: 11, fontWeight: "600", color: t.tokens.destructive }}>Delete</Text>
                        </View>
                      </If>
                      <If when={!isAuto() && confirming()}>
                        <View
                          role="button"
                          testID={`playlist-delete-${pl().id}`}
                          accessibilityLabel={`Confirm delete ${name()}`}
                          onPress={() => {
                            props.onDeletePlaylist(pl().id);
                            confirmDeleteId.set(null);
                            if (expanded()) expandedId.set(null);
                          }}
                          {...s.dangerButtonStates}
                          style={{ borderRadius: 8, borderWidth: 1, borderColor: t.tokens.destructive, backgroundColor: parseColorToRgba(t.tokens.destructive, isDark ? 0.22 : 0.14), paddingLeft: 8, paddingRight: 8, paddingTop: 4, paddingBottom: 4, minHeight: touchMin, minWidth: touchMin, alignItems: "center", justifyContent: "center" }}
                        >
                          <Text style={{ fontSize: 11, fontWeight: "600", color: t.tokens.destructive }}>Confirm</Text>
                        </View>
                        <View
                          role="button"
                          testID={`playlist-delete-cancel-${pl().id}`}
                          accessibilityLabel={`Cancel delete ${name()}`}
                          onPress={() => confirmDeleteId.set(null)}
                          {...s.interactiveStates}
                          style={{ borderRadius: 8, borderWidth: 1, borderColor: t.tokens.border, paddingLeft: 8, paddingRight: 8, paddingTop: 4, paddingBottom: 4, minHeight: touchMin, minWidth: touchMin, alignItems: "center", justifyContent: "center" }}
                        >
                          <Text style={{ fontSize: 11, fontWeight: "500", color: t.tokens.ink_middle }}>Cancel</Text>
                        </View>
                      </If>
                    </View>

                    <If when={renaming()}>
                      <View style={{ gap: 4 }}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                          <Input
                            testID={`playlist-rename-input-${pl().id}`}
                            value={renameDraft()}
                            placeholder="New name"
                            accessibilityLabel="Rename playlist"
                            onChange={(e) => {
                              renameDraft.set(typeof e?.value === "string" ? e.value : "");
                              if (playlistNameError()) playlistNameError.set(null);
                            }}
                            style={{ flex: 1, height: touchMin ?? 32, borderRadius: 8, borderWidth: 1, borderColor: t.tokens.border, backgroundColor: t.tokens.elevated, color: t.tokens.ink_active, paddingLeft: 8, paddingRight: 8, fontSize: 12 }}
                          />
                          <View
                            role="button"
                            testID={`playlist-rename-save-${pl().id}`}
                            accessibilityLabel="Save playlist name"
                            onPress={() => submitRename(pl().id)}
                            {...s.accentButtonStates}
                            style={{ height: touchMin ?? 32, borderRadius: 8, backgroundColor: t.tokens.accent_vivid, paddingLeft: 10, paddingRight: 10, alignItems: "center", justifyContent: "center", minWidth: touchMin }}
                          >
                            <Text style={{ fontSize: 11, fontWeight: "700", color: t.tokens.on_accent }}>Save</Text>
                          </View>
                          <View
                            role="button"
                            testID={`playlist-rename-cancel-${pl().id}`}
                            accessibilityLabel="Cancel rename"
                            onPress={() => {
                              renamingId.set(null);
                              renameDraft.set("");
                              playlistNameError.set(null);
                            }}
                            {...s.interactiveStates}
                            style={{ height: touchMin ?? 32, borderRadius: 8, borderWidth: 1, borderColor: t.tokens.border, paddingLeft: 10, paddingRight: 10, alignItems: "center", justifyContent: "center", minWidth: touchMin }}
                          >
                            <Text style={{ fontSize: 11, fontWeight: "500", color: t.tokens.ink_middle }}>Cancel</Text>
                          </View>
                        </View>
                        <If when={playlistNameError() !== null}>
                          <Text style={{ fontSize: 11, color: t.tokens.destructive }}>{playlistNameError() ?? ""}</Text>
                        </If>
                      </View>
                    </If>

                    <If when={expanded()}>
                      <View
                        style={{
                          gap: 6,
                          marginTop: 4,
                          borderRadius: 12,
                          borderWidth: 1,
                          borderColor: parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.28 : 0.2),
                          backgroundColor: s.surfaceBg,
                          padding: 8,
                        }}
                      >
                        <If when={tracks().length === 0}>
                          <EmptyHint theme={t} text="No tracks in this playlist yet." />
                        </If>
                        <Each of={windowedTracks().items} key={(tr, idx) => `${pl().id}-${tr?.videoId ?? "unknown"}-${idx}`}>
                          {(tr, idx) => {
                            const trackTitle = (): string => clean(tr().title) || "Untitled track";
                            return (
                            <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                              <View style={{ flex: 1, minWidth: 0 }}>
                                <TrackRow
                                  theme={t}
                                  allowAmbient={props.allowAmbient}
                                  track={tr()}
                                  isCurrent={props.isActiveTrack(tr().videoId)}
                                  isLiked={safeLikedIds().includes(tr().videoId)}
                                  onPlay={(track) => props.onPlayTrack(track, tracks())}
                                  onQueueNext={(track) => props.onPlayNext(track)}
                                  onAddToQueue={(track) => props.onAddToQueue(track)}
                                  onToggleLike={(track) => props.onToggleLike(track)}
                                />
                              </View>
                              <If when={!isAuto() && Boolean(props.onReorderPlaylistTrack)}>
                                <View
                                  role="button"
                                  testID={`playlist-move-up-${pl().id}-${tr().videoId}`}
                                  accessibilityLabel={`Move ${trackTitle()} up`}
                                  accessibilityState={{ disabled: !canMoveTrack(idx(), tracks().length, "up") }}
                                  onPress={() => movePlaylistTrack(pl(), idx(), "up")}
                                  {...s.interactiveStates}
                                  style={{ width: touchMin ?? 44, height: touchMin ?? 44, borderRadius: 8, borderWidth: 1, borderColor: t.tokens.border, alignItems: "center", justifyContent: "center", opacity: canMoveTrack(idx(), tracks().length, "up") ? 1 : 0.35 }}
                                >
                                  <PreetIcon name="chevron_up" size={14} color={t.tokens.ink_middle} />
                                </View>
                                <View
                                  role="button"
                                  testID={`playlist-move-down-${pl().id}-${tr().videoId}`}
                                  accessibilityLabel={`Move ${trackTitle()} down`}
                                  accessibilityState={{ disabled: !canMoveTrack(idx(), tracks().length, "down") }}
                                  onPress={() => movePlaylistTrack(pl(), idx(), "down")}
                                  {...s.interactiveStates}
                                  style={{ width: touchMin ?? 44, height: touchMin ?? 44, borderRadius: 8, borderWidth: 1, borderColor: t.tokens.border, alignItems: "center", justifyContent: "center", opacity: canMoveTrack(idx(), tracks().length, "down") ? 1 : 0.35 }}
                                >
                                  <PreetIcon name="chevron_down" size={14} color={t.tokens.ink_middle} />
                                </View>
                              </If>
                              <If when={!isAuto() && Boolean(props.onRemoveFromPlaylist)}>
                                <View
                                  role="button"
                                  accessibilityLabel={`Remove ${trackTitle()} from ${name()}`}
                                  onPress={() => props.onRemoveFromPlaylist?.(pl().id, tr().videoId)}
                                  {...s.dangerButtonStates}
                                  style={{ width: touchMin ?? 44, height: touchMin ?? 44, borderRadius: 8, borderWidth: 1, borderColor: t.tokens.border, alignItems: "center", justifyContent: "center" }}
                                >
                                  <PreetIcon name="close" size={12} color={t.tokens.destructive} />
                                </View>
                              </If>
                            </View>
                            );
                          }}
                        </Each>
                        <If when={windowedTracks().hasMore}>
                          <View
                            role="button"
                            testID={`playlist-tracks-more-${pl().id}`}
                            accessibilityLabel={`Show more tracks in ${name()}`}
                            onPress={() => expandedTrackLimit.set(expandedTrackLimit() + ROW_LIMIT_STEP)}
                            {...s.interactiveStates}
                            style={{ ...pillSurface, alignSelf: "center", marginTop: 4 }}
                          >
                            <Text style={{ fontSize: 11, fontWeight: "600", color: t.tokens.ink_active, fontVariant: ["tabular-nums"] }}>
                              {`Show ${Math.min(ROW_LIMIT_STEP, windowedTracks().remaining)} more (${windowedTracks().remaining} left)`}
                            </Text>
                          </View>
                        </If>
                      </View>
                    </If>
                  </View>
                );
              }}
            </Each>
          </ArtworkGrid>
          <If when={windowedPlaylists().hasMore}>
            <View
              role="button"
              testID="library-playlists-show-more"
              accessibilityLabel="Show more playlists"
              onPress={() => cardLimit.set(cardLimit() + CARD_LIMIT_STEP)}
              {...s.interactiveStates}
              style={{ ...pillSurface, alignSelf: "center" }}
            >
              <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_active, fontVariant: ["tabular-nums"] }}>
                {`Show ${Math.min(CARD_LIMIT_STEP, windowedPlaylists().remaining)} more playlists (${windowedPlaylists().remaining} left)`}
              </Text>
            </View>
          </If>
        </View>
      </If>
    </View>
  );
}

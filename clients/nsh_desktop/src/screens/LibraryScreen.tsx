/** @jsxImportSource ../jsx */
/**
 * Library & Local Folders Screen:
 * - Exact Empty Library state ("Your library is empty" + sole CTA "Add music folder")
 * - Populated adaptive grid (Albums / Artists / Tracks / Playlists / Folders)
 * - Folder add/remove confirmation, sibling .lrc sidecar indicator, SAF revocation/regrant
 */

import { deriveSidecarLrcPath } from "../fixtures";
import {
  ArtworkSwatch,
  Badge,
  Box,
  Button,
  HStack,
  Text,
  VStack,
} from "../primitives";
import {
  formatTimeMs,
  type AppAction,
  type AppState,
  type LibraryTab,
  type ViewportMetrics,
} from "../state";
import { TYPOGRAPHY, type ResolvedTheme } from "../themes";

const TABS: LibraryTab[] = ["albums", "artists", "tracks", "playlists", "folders"];

export function LibraryScreen(props: {
  state: AppState;
  theme: ResolvedTheme;
  metrics: ViewportMetrics;
  dispatch: (action: AppAction) => void;
}) {
  const { state, theme, metrics, dispatch } = props;
  const t = theme.tokens;

  return (
    <VStack gap={20} testId="screen-library">
      <HStack style={{ justifyContent: "space-between", flexWrap: "wrap" }} gap={10}>
        <VStack gap={2}>
          <Text theme={theme} role="active" size={TYPOGRAPHY.page.size} weight={700}>
            Library
          </Text>
          <Text theme={theme} role="middle" size={13}>
            Local folders, synced .lrc sidecars, albums, artists, and playlists
          </Text>
        </VStack>
        <Button
          theme={theme}
          label={state.emptyLibraryMode ? "Restore Sample Library" : "Inspect Empty Library"}
          variant="subtle"
          testId="toggle-empty-library-mode"
          onPress={() =>
            dispatch({ type: "SET_EMPTY_LIBRARY_MODE", empty: !state.emptyLibraryMode })
          }
        />
      </HStack>

      {/* Exact Empty Library State per Astra's Visual QA Checklist */}
      {state.emptyLibraryMode ? (
        <Box
          testId="empty-library-state"
          style={{
            backgroundColor: t.surface,
            borderColor: t.border,
            borderWidth: 1,
            borderStyle: "solid",
            borderRadius: 20,
            padding: 40,
            alignItems: "center",
            justifyContent: "center",
            gap: 14,
          }}
        >
          <Text theme={theme} role="active" size={24} weight={700} testId="empty-library-heading">
            Your library is empty
          </Text>
          <Text theme={theme} role="middle" size={14} style={{ textAlign: "center", maxWidth: 420 }}>
            Add a local folder to index FLAC, Opus, MP3, playlists, and sibling .lrc lyrics.
          </Text>
          <Button
            theme={theme}
            label="Add music folder"
            variant="primary"
            mobileTouch={metrics.isMobile}
            testId="empty-library-add-folder-cta"
            onPress={() =>
              dispatch({
                type: "ADD_LOCAL_FOLDER",
                displayName: "Acoustic Masters",
                location: "/Music/AcousticMasters",
              })
            }
          />
        </Box>
      ) : (
        <>
          <HStack gap={6} style={{ flexWrap: "wrap" }}>
            {TABS.map((tab) => (
              <Button
                key={tab}
                theme={theme}
                label={tab[0].toUpperCase() + tab.slice(1)}
                variant={state.libraryTab === tab ? "primary" : "subtle"}
                active={state.libraryTab === tab}
                testId={`library-tab-${tab}`}
                onPress={() => dispatch({ type: "SET_LIBRARY_TAB", tab })}
              />
            ))}
          </HStack>

          {(state.libraryTab === "albums" || state.libraryTab === "playlists") && (
            <Box
              testId="library-adaptive-grid"
              style={{
                display: "grid",
                gridTemplateColumns: `repeat(${metrics.gridColumns}, minmax(0, 1fr))`,
                gap: 16,
              }}
            >
              {state.collections
                .filter((c) =>
                  state.libraryTab === "albums" ? c.kind === "album" : c.kind === "playlist",
                )
                .map((col) => (
                  <Box
                    key={col.id}
                    testId={`library-col-${col.id}`}
                    style={{
                      backgroundColor: t.surface,
                      borderColor: t.border,
                      borderWidth: 1,
                      borderStyle: "solid",
                      borderRadius: 14,
                      padding: 14,
                      gap: 10,
                      backdropBlurDp: 0,
                      blurDp: 0,
                    }}
                  >
                    <ArtworkSwatch
                      theme={theme}
                      paletteId={col.paletteId}
                      glyph={col.title.slice(0, 2).toUpperCase()}
                      sizeDp={metrics.isMobile ? 92 : 118}
                      radiusDp={14}
                    />
                    <Text theme={theme} role="active" size={15} weight={600}>
                      {col.title}
                    </Text>
                    <Text theme={theme} role="middle" size={12}>
                      {col.subtitle}
                    </Text>
                    <Button
                      theme={theme}
                      label="Open"
                      variant="secondary"
                      onPress={() => dispatch({ type: "OPEN_COLLECTION", collectionId: col.id })}
                    />
                  </Box>
                ))}
            </Box>
          )}

          {state.libraryTab === "artists" && (
            <VStack gap={10} testId="library-artists-list">
              {Array.from(new Set(state.tracks.map((tItem) => tItem.artist))).map((artist) => {
                const artistTracks = state.tracks.filter((x) => x.artist === artist);
                return (
                  <Box
                    key={artist}
                    style={{
                      backgroundColor: t.surface,
                      borderColor: t.border,
                      borderWidth: 1,
                      borderStyle: "solid",
                      borderRadius: 12,
                      padding: 14,
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                    }}
                  >
                    <VStack gap={2}>
                      <Text theme={theme} role="active" size={15} weight={600}>
                        {artist}
                      </Text>
                      <Text theme={theme} role="middle" size={12}>
                        {artistTracks.length} local track(s)
                      </Text>
                    </VStack>
                    <Button
                      theme={theme}
                      label="Play Top Track"
                      variant="primary"
                      onPress={() => dispatch({ type: "PLAY_TRACK", trackId: artistTracks[0].id })}
                    />
                  </Box>
                );
              })}
            </VStack>
          )}

          {state.libraryTab === "tracks" && (
            <VStack gap={8} testId="library-tracks-list">
              {state.tracks.map((trk) => (
                <Box
                  key={trk.id}
                  style={{
                    backgroundColor: t.surface,
                    borderColor: t.border,
                    borderWidth: 1,
                    borderStyle: "solid",
                    borderRadius: 10,
                    padding: 10,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    backdropBlurDp: 0,
                    blurDp: 0,
                  }}
                >
                  <VStack gap={2}>
                    <Text theme={theme} role="active" size={14} weight={600}>
                      {trk.title}
                    </Text>
                    <Text theme={theme} role="middle" size={12}>
                      {trk.artist} · {formatTimeMs(trk.durationMs)} ·{" "}
                      {trk.hasSidecarLrc
                        ? `Sidecar: ${deriveSidecarLrcPath(trk.filePath)}`
                        : "No .lrc sidecar"}
                    </Text>
                  </VStack>
                  <HStack gap={6}>
                    {trk.hasSidecarLrc && <Badge theme={theme} label=".lrc" tone="ok" />}
                    <Button
                      theme={theme}
                      label="Play"
                      variant="primary"
                      onPress={() => dispatch({ type: "PLAY_TRACK", trackId: trk.id })}
                    />
                    <Button
                      theme={theme}
                      label="⋯"
                      variant="ghost"
                      onPress={() =>
                        dispatch({
                          type: "OPEN_CONTEXT_MENU",
                          menu: { trackId: trk.id, anchorLabel: trk.title },
                        })
                      }
                    />
                  </HStack>
                </Box>
              ))}
            </VStack>
          )}

          {state.libraryTab === "folders" && (
            <VStack gap={12} testId="library-folders-list">
              <HStack style={{ justifyContent: "space-between" }}>
                <Text theme={theme} role="near" size={15} weight={600}>
                  Indexed Local Folders ({state.folders.length})
                </Text>
                <Button
                  theme={theme}
                  label="Add music folder"
                  variant="primary"
                  testId="folders-add-button"
                  onPress={() =>
                    dispatch({
                      type: "ADD_LOCAL_FOLDER",
                      displayName: `Studio Vault ${state.folders.length + 1}`,
                      location: `/Music/Vault${state.folders.length + 1}`,
                    })
                  }
                />
              </HStack>

              {state.folders.map((folder) => (
                <Box
                  key={folder.id}
                  testId={`folder-row-${folder.id}`}
                  style={{
                    backgroundColor: t.surface,
                    borderColor:
                      folder.state === "PermissionRevoked" ? t.status_warning : t.border,
                    borderWidth: 1,
                    borderStyle: "solid",
                    borderRadius: 12,
                    padding: 14,
                    gap: 8,
                  }}
                >
                  <HStack style={{ justifyContent: "space-between", flexWrap: "wrap" }} gap={8}>
                    <VStack gap={2}>
                      <Text theme={theme} role="active" size={15} weight={600}>
                        {folder.displayName}
                      </Text>
                      <Text theme={theme} role="middle" size={12} mono>
                        {folder.location} · {folder.trackCount} tracks · {folder.lrcCount} sibling .lrc
                      </Text>
                    </VStack>
                    <HStack gap={6}>
                      <Badge
                        theme={theme}
                        label={`${folder.state} · SAF ${folder.safStatus}`}
                        tone={folder.state === "Ready" ? "ok" : "warning"}
                      />
                      {folder.safStatus === "Revoked" ? (
                        <Button
                          theme={theme}
                          label="Regrant SAF"
                          variant="primary"
                          testId={`folder-regrant-${folder.id}`}
                          onPress={() =>
                            dispatch({ type: "REGRANT_SAF_FOLDER", folderId: folder.id })
                          }
                        />
                      ) : (
                        <Button
                          theme={theme}
                          label="Simulate SAF Revoke"
                          variant="ghost"
                          testId={`folder-revoke-${folder.id}`}
                          onPress={() =>
                            dispatch({ type: "SIMULATE_SAF_REVOKE", folderId: folder.id })
                          }
                        />
                      )}
                      <Button
                        theme={theme}
                        label="Remove"
                        variant="danger"
                        testId={`folder-remove-${folder.id}`}
                        onPress={() =>
                          dispatch({ type: "PROMPT_REMOVE_FOLDER", folderId: folder.id })
                        }
                      />
                    </HStack>
                  </HStack>
                  {folder.safStatus === "Revoked" && (
                    <Text theme={theme} role="warning" size={12}>
                      Android SAF grant revoked — indexed tracks and playlists are preserved in DB
                      until you regrant access.
                    </Text>
                  )}
                </Box>
              ))}
            </VStack>
          )}
        </>
      )}
    </VStack>
  );
}

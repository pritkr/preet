/** @jsxImportSource ../jsx */
/**
 * Search Screen — live instant filter across tracks, albums, artists, and lyrics
 * with IME composition safety, clear button, scope filters, and empty/loading/error states.
 */

import {
  ArtworkSwatch,
  Badge,
  Box,
  Button,
  HStack,
  Text,
  TextInput,
  VStack,
} from "../primitives";
import {
  type AppAction,
  type AppState,
  type SearchScope,
  type ViewportMetrics,
} from "../state";
import { TYPOGRAPHY, type ResolvedTheme } from "../themes";

const SCOPES: SearchScope[] = ["all", "tracks", "albums", "artists", "lyrics"];

export function SearchScreen(props: {
  state: AppState;
  theme: ResolvedTheme;
  metrics: ViewportMetrics;
  dispatch: (action: AppAction) => void;
}) {
  const { state, theme, metrics, dispatch } = props;
  const t = theme.tokens;
  const query = state.searchQuery.trim().toLowerCase();

  const matchedTracks = query
    ? state.tracks.filter((trk) => {
        const inTitle = trk.title.toLowerCase().includes(query);
        const inArtist = trk.artist.toLowerCase().includes(query);
        const inAlbum = trk.albumTitle.toLowerCase().includes(query);
        const inLyrics = trk.lyrics.some(
          (l) =>
            l.text.toLowerCase().includes(query) ||
            (l.translation ?? "").toLowerCase().includes(query),
        );
        if (state.searchScope === "tracks") return inTitle;
        if (state.searchScope === "artists") return inArtist;
        if (state.searchScope === "albums") return inAlbum;
        if (state.searchScope === "lyrics") return inLyrics;
        return inTitle || inArtist || inAlbum || inLyrics;
      })
    : [];

  const matchedCollections = query
    ? state.collections.filter(
        (c) =>
          c.title.toLowerCase().includes(query) ||
          c.subtitle.toLowerCase().includes(query),
      )
    : [];

  return (
    <VStack gap={18} testId="screen-search">
      <VStack gap={4}>
        <Text theme={theme} role="active" size={TYPOGRAPHY.page.size} weight={700}>
          Search
        </Text>
        <Text theme={theme} role="middle" size={13}>
          Instant search across local tracks, albums, artists, and Devanagari/English lyrics
        </Text>
      </VStack>

      <HStack gap={10}>
        <Box style={{ flex: 1 }}>
          <TextInput
            theme={theme}
            value={state.searchQuery}
            placeholder="Search tracks, ragas, artists, or lyrics (e.g. प्रभात, Yaman)…"
            testId="search-input"
            onChangeText={(value) => dispatch({ type: "SET_SEARCH_QUERY", query: value })}
          />
        </Box>
        {state.searchQuery.length > 0 && (
          <Button
            theme={theme}
            label="Clear"
            variant="subtle"
            mobileTouch={metrics.isMobile}
            testId="search-clear"
            onPress={() => dispatch({ type: "SET_SEARCH_QUERY", query: "" })}
          />
        )}
      </HStack>

      <HStack gap={6} style={{ flexWrap: "wrap" }}>
        {SCOPES.map((scope) => (
          <Button
            key={scope}
            theme={theme}
            label={scope}
            variant={state.searchScope === scope ? "primary" : "subtle"}
            active={state.searchScope === scope}
            testId={`search-scope-${scope}`}
            onPress={() => dispatch({ type: "SET_SEARCH_SCOPE", scope })}
          />
        ))}
        <Button
          theme={theme}
          label={state.searchComposing ? "IME Composing: ON" : "IME Safe"}
          variant={state.searchComposing ? "primary" : "ghost"}
          testId="search-ime-toggle"
          onPress={() =>
            dispatch({ type: "SET_SEARCH_COMPOSING", composing: !state.searchComposing })
          }
        />
        <Button
          theme={theme}
          label="Simulate Error"
          variant="ghost"
          testId="search-simulate-error"
          onPress={() =>
            dispatch({
              type: "SET_SEARCH_STATUS",
              status: state.searchStatus === "error" ? "idle" : "error",
            })
          }
        />
      </HStack>

      {/* State views: Error, Loading, Empty prompt, No results, or Populated matches */}
      {state.searchStatus === "error" ? (
        <Box
          testId="search-error-state"
          style={{
            backgroundColor: t.surface,
            borderColor: t.destructive,
            borderWidth: 1,
            borderStyle: "solid",
            borderRadius: 14,
            padding: 18,
            gap: 8,
          }}
        >
          <Text theme={theme} role="destructive" size={16} weight={700}>
            Search index temporarily unavailable
          </Text>
          <Text theme={theme} role="near" size={13}>
            Retry local catalog lookup or reconnect preetd.
          </Text>
          <Button
            theme={theme}
            label="Retry Search"
            variant="primary"
            testId="search-retry"
            onPress={() =>
              dispatch({
                type: "SET_SEARCH_STATUS",
                status: query ? "loaded" : "idle",
              })
            }
          />
        </Box>
      ) : !query ? (
        <Box
          testId="search-idle-state"
          style={{
            backgroundColor: t.surface,
            borderColor: t.border,
            borderWidth: 1,
            borderStyle: "solid",
            borderRadius: 14,
            padding: 20,
            gap: 10,
          }}
        >
          <Text theme={theme} role="active" size={16} weight={600}>
            Try a quick query
          </Text>
          <HStack gap={8} style={{ flexWrap: "wrap" }}>
            {["प्रभात", "Yaman", "Monsoon", "tanpura", "Garnet"].map((sample) => (
              <Button
                key={sample}
                theme={theme}
                label={sample}
                variant="subtle"
                testId={`search-suggestion-${sample}`}
                onPress={() => dispatch({ type: "SET_SEARCH_QUERY", query: sample })}
              />
            ))}
          </HStack>
        </Box>
      ) : matchedTracks.length === 0 && matchedCollections.length === 0 ? (
        <Box
          testId="search-no-results"
          style={{
            backgroundColor: t.surface,
            borderColor: t.border,
            borderWidth: 1,
            borderStyle: "solid",
            borderRadius: 14,
            padding: 20,
            gap: 6,
          }}
        >
          <Text theme={theme} role="active" size={16} weight={600}>
            No matches for “{state.searchQuery}”
          </Text>
          <Text theme={theme} role="middle" size={13}>
            Try another artist, track title, or Devanagari lyric phrase.
          </Text>
        </Box>
      ) : (
        <VStack gap={16} testId="search-results">
          {matchedTracks.length > 0 && (
            <VStack gap={8}>
              <Text theme={theme} role="near" size={15} weight={700}>
                Tracks ({matchedTracks.length})
              </Text>
              {matchedTracks.map((trk) => (
                <Box
                  key={trk.id}
                  testId={`search-hit-${trk.id}`}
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
                  <HStack gap={10}>
                    <ArtworkSwatch
                      theme={theme}
                      paletteId={trk.paletteId}
                      glyph={trk.artworkGlyph}
                      sizeDp={38}
                      radiusDp={8}
                    />
                    <VStack gap={2}>
                      <Text theme={theme} role="active" size={14} weight={600}>
                        {trk.title}
                      </Text>
                      <Text theme={theme} role="middle" size={12}>
                        {trk.artist} · {trk.albumTitle}
                      </Text>
                    </VStack>
                  </HStack>
                  <HStack gap={6}>
                    <Button
                      theme={theme}
                      label="Play"
                      variant="primary"
                      testId={`search-play-${trk.id}`}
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

          {matchedCollections.length > 0 && (
            <VStack gap={8}>
              <Text theme={theme} role="near" size={15} weight={700}>
                Albums & Playlists ({matchedCollections.length})
              </Text>
              <HStack gap={10} style={{ flexWrap: "wrap" }}>
                {matchedCollections.map((col) => (
                  <Button
                    key={col.id}
                    theme={theme}
                    label={`${col.title} (${col.kind})`}
                    variant="secondary"
                    testId={`search-col-${col.id}`}
                    onPress={() => dispatch({ type: "OPEN_COLLECTION", collectionId: col.id })}
                  />
                ))}
              </HStack>
            </VStack>
          )}
        </VStack>
      )}
    </VStack>
  );
}

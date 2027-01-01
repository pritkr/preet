# Neon Wave 4 / 22 Architecture Audit & 14-Lane Execution Plan (Preet Only)

**Author:** Neon (Principal Architect)  
**Scope:** **100% Preet** (`/Users/aashishpandey/Desktop/coding/Geet`) — all 6 Helium ACP lanes + all 8 DeepSeek leaf swarm tasks.  
**Prerequisite:** Wave 3 integrated (real offline `.part` downloads + resume positions, glitch-free live `mpv` DSP + RT-safe 10-band biquad EQ in C/Blood/Android, cross-platform haptics + mobile gesture-back, keyboard a11y + bounded rendering, QuickJS-NG sandbox + Blood transport/auth/daemon hardening).  
**Constraint:** **100% disjoint file ownership** across all **6 Helium ACP lanes** (`helium9`, `helium8`, `helium7`, `helium5`, `helium1`, `helium3`) + **8 DeepSeek leaf swarm tasks** (`D1`–`D8`). Zero app source edits during planning; zero `AGENTS.md` invariant regressions.

---

## 1. Targeted Architecture Audit — Wave 4 High-Leverage Preet Gaps

Every gap below is verified directly against files on disk in `/Users/aashishpandey/Desktop/coding/Geet` and targets real-world features & polish not covered in Waves 1–3:

### G1. Local Folder Audio Playback (Binary Tags + Embedded Album Art) Missing on Desktop Bridge (P0)
- **Where:** `clients/nsh_desktop/src/native/library/library_model.ts` (already defines `LibrarySourceFilter = "all" | "youtube" | "local"`), `packages/core/local_folders/src/scanner.blood`, `tools/bridge/`, `clients/nsh_desktop/src/native/settings/SettingsSectionsAudio.tsx`
- **Verified gap:** The UI exposes a `"Local"` source filter and Blood core has `packages/core/local_folders`, but the desktop bridge has **no local folder scanner, no ID3v2/MP4/FLAC metadata + embedded album art extractor, and no local file range-stream endpoint**.

### G2. Playlist Drag-and-Drop Reordering & Portable M3U8/JSON Import/Export Missing (P0)
- **Where:** `clients/nsh_desktop/src/native/library/{library_model.ts,LibraryView.tsx}`, `clients/nsh_desktop/src/native/browse/CollectionDetailView.tsx`, `clients/nsh_desktop/src/runtime/store_client.ts`
- **Verified gap:** Users can create, rename, and remove tracks from playlists, but cannot reorder tracks (drag-and-drop or keyboard `Alt+ArrowUp/Down`), export playlists to `.m3u8` / JSON, or import existing M3U/JSON playlists with preview & deduplication.

### G3. Lyrics Export/Sharing & Devanagari Transliteration + Translation Toggle Missing (P1)
- **Where:** `clients/nsh_desktop/src/api/lyrics.ts`, `clients/nsh_desktop/src/native/player/NowPlayingStage.tsx`
- **Verified gap:** `lyrics.ts` safely produces grapheme-weighted whole-word `LyricLine`s (zero `lit_chars`), but lacks `.lrc`/`.txt`/quote-card export and lacks a secondary line toggle for Devanagari romanization or translated lines while preserving solid 100%-opacity `InkRamp` (>= 4.5:1) and zero-blur invariants.

### G4. Smart Radio Diversity & Local-Only "Listening Insights" History Stats Missing (P1)
- **Where:** `clients/nsh_desktop/src/native/player/player_helpers.ts`, `clients/nsh_desktop/src/native/library/library_model.ts` (`HistoryEntry` already exists)
- **Verified gap:** Autoplay/radio queues lack artist/album cooldowns and exploration weighting, and local listening history (`HistoryEntry[]`) is only shown as a flat chronological list with no local-only "Listening Insights" summary (top artists, top tracks, minutes listened, 24h listening clock, streak).

### G5. OS Media-Key / Now Playing Integration & Automated Bundle/Startup Perf Budget Missing (P0)
- **Where:** `clients/nsh_desktop/src/native/shell/shortcuts.ts`, `clients/nsh_desktop/src/runtime/desktop_runtime.ts`, `tools/release_package.ts`
- **Verified gap:** `shortcuts.ts` handles app-focused keys (`Space`, `j/l`, `n/p`, `Cmd+K`) but ignores hardware media keys (`MediaPlayPause`, `MediaTrackNext`, `MediaTrackPrevious`, `AudioVolume*`) and does not publish track metadata/state to macOS Now Playing or Linux MPRIS2. There is also no automated CI budget gate for bundle size and bridge cold-start latency.

### G6. Seamless Song <-> Music Video Switching + SponsorBlock / RYD Live Wiring Missing (P0)
- **Where:** `clients/nsh_desktop/src/native/video/{video_model.ts,MusicVideoView.tsx}`, `clients/nsh_desktop/src/native/player/StageMediaPane.tsx`, `packages/core/features/src/{sponsorblock,ryd}.blood`
- **Verified gap:** Blood core already models SponsorBlock & RYD (`packages/core/features`), and `MusicVideoView.tsx` / `StageMediaPane.tsx` exist, but the desktop client lacks privacy-preserving k-anonymity SponsorBlock segment skipping (non-music intro/outro/sponsor segments), Return YouTube Dislike ratio display, and timestamp-preserving Song <-> Video mode switching.

---

## 2. Frozen Cross-Worker Interface Contracts (Wave 4)

All 14 lanes implement or consume these exact contracts to guarantee zero merge conflicts:

1. **Local Folder Bridge Contract (`helium9` — `tools/bridge/routes_local_folders.ts`):**
   - `GET /local/folders` -> `{ ok: true, folders: LocalFolderRecord[] }`
   - `POST /local/folders` body `{ path: string }` -> validates canonical realpath (rejects symlink escapes), registers folder, triggers scan
   - `DELETE /local/folders/:id` -> unregisters folder & indexed tracks (never deletes user audio files on disk)
   - `POST /local/scan` -> incremental mtime/size rescan; returns `{ ok: true, scanned, added, updated, removed }`
   - `GET /local/tracks` -> `{ ok: true, tracks: LocalAudioTrack[] }` (`source: "local"`, `artworkUrl: "/local/tracks/<id>/art"`)
   - `GET /local/tracks/:id/stream` -> `Accept-Ranges: bytes` / `206 Partial Content`
   - `GET /local/tracks/:id/art` -> `image/jpeg` or `image/png` with `Cache-Control: private, max-age=86400`

2. **Playlist Import/Export & Reorder Contract (`helium8` — `playlist_io.ts` & `store_client.ts`):**
   ```ts
   export type PlaylistExportFormat = "m3u8" | "json";
   export interface PlaylistImportPreview {
     readonly name: string;
     readonly format: PlaylistExportFormat;
     readonly tracks: readonly Track[];
     readonly duplicateCount: number;
     readonly skippedLines: number;
     readonly warnings: readonly string[];
   }
   reorderPlaylist(playlistId: string, orderedVideoIds: readonly string[]): Promise<PlaylistRecord>;
   ```

3. **Lyrics Transliteration & Export Contract (`helium7` — `lyrics_export.ts` & `lyrics_translit.ts`):**
   ```ts
   export type LyricsExportFormat = "lrc" | "txt" | "quote";
   export type LyricsSecondaryMode = "off" | "transliterate" | "translate";
   // Whole-line optional fields only (ZERO lit_chars; Indic/Devanagari shaping safe):
   export interface EnrichedLyricLine extends LyricLine {
     readonly romanizedText?: string;
     readonly translatedText?: string;
   }
   ```

4. **SponsorBlock & RYD Privacy Contract (`helium3` — `clients/nsh_desktop/src/api/sponsorblock_ryd.ts`):**
   ```ts
   export type SponsorCategory = "sponsor" | "music_offtopic" | "intro" | "outro" | "interaction" | "selfpromo";
   export interface SkipSegment { readonly startMs: number; readonly endMs: number; readonly category: SponsorCategory; }
   export interface RydStats { readonly likes: number; readonly dislikes: number; readonly rating: number; }
   // Uses 4-hex-char SHA-256 prefix k-anonymity for SponsorBlock; fails gracefully to empty/null on timeout (<= 1500ms).
   ```

---

## 3. Wave 4 — 6 Disjoint Helium ACP Workers (100% Preet)

> **Strict rule:** Edit ONLY the files listed under your worker. Never touch files owned by another Helium lane or DeepSeek leaf.

---

### Worker 1 (`helium9`) — P0: Local Folder Audio Playback (ID3v2/MP4/FLAC Tags + Album Art + Range Streamer)

**Why high-leverage:** Unlocks real offline local-file playback (MP3, M4A/AAC, FLAC, Ogg/Opus) with zero external binaries, wiring directly into Preet's existing `"Local"` library filter.

**Owned Files (100% Disjoint):**
- `tools/bridge/local_folder_scanner.ts` *(new)*
- `tools/bridge/local_folder_scanner.test.ts` *(new)*
- `tools/bridge/routes_local_folders.ts` *(new)*
- `tools/bridge/routes_local_folders.test.ts` *(new)*
- `clients/nsh_desktop/src/runtime/local_library_client.ts` *(new)*
- `clients/nsh_desktop/src/runtime/local_library_client.test.ts` *(new)*
- `clients/nsh_desktop/src/native/settings/SettingsSectionsAudio.tsx`

**Concrete Deliverables:**
1. **Pure Binary Audio Tag & Album Art Reader (`local_folder_scanner.ts`):**
   - Parse title, artist, album, duration estimate, and embedded cover art from:
     - **ID3v2.3 / v2.4** (`TIT2`, `TPE1`, `TALB`, `APIC` JPEG/PNG; UTF-8/UTF-16/Latin-1 safe, synchsafe integer decoding)
     - **FLAC** (`STREAMINFO`, `VORBIS_COMMENT`, `PICTURE`)
     - **MP4/M4A** (`moov -> udta -> meta -> ilst`: `©nam`, `©ART`, `©alb`, `covr`)
   - Graceful fallback to filename parsing (`Artist - Title.ext`) when tags are absent; strict read cap (max 4 MiB header/art scan per file) so malformed/corrupt files never OOM or trap.
   - Safe recursive walk: reject symlink escapes outside registered folder roots, ignore hidden/system files, bounded max depth (8) and file count (10,000).
2. **Local Folder HTTP Routes (`routes_local_folders.ts`):**
   - Implement `GET/POST/DELETE /local/folders`, `POST /local/scan`, `GET /local/tracks`, `GET /local/tracks/:id/stream` (`206 Partial Content` byte ranges), and `GET /local/tracks/:id/art`.
   - Use opaque deterministic track IDs (SHA-256 prefix of canonical path) so raw filesystem paths are never exposed in URLs or logs.
3. **Client & Settings UI (`local_library_client.ts`, `SettingsSectionsAudio.tsx`):**
   - Typed HTTP client with defensive validation + `Local Music Folders` section in `SettingsSectionsAudio.tsx` (Add folder, Rescan, Remove folder, track count badge; semantic tokens only, zero raw hex).

**Acceptance Criteria:**
- Synthetic binary fixtures for MP3 (ID3v2.4 + APIC), FLAC (VorbisComment + PICTURE), M4A (`ilst`), and truncated/corrupt files all pass in `local_folder_scanner.test.ts` with zero uncaught exceptions.
- Path traversal & symlink-escape attempts return `400/403` and never read outside registered folder roots.
- `DELETE /local/folders/:id` unregisters metadata only and never unlinks user audio files.

**Verification Commands:**
```bash
cd /Users/aashishpandey/Desktop/coding/Geet && bun test tools/bridge/local_folder_scanner.test.ts tools/bridge/routes_local_folders.test.ts
cd /Users/aashishpandey/Desktop/coding/Geet/clients/nsh_desktop && bun test src/runtime/local_library_client.test.ts
```

---

### Worker 2 (`helium8`) — P0: Playlists Drag-and-Drop Reorder + M3U8 & JSON Import/Export

**Why high-leverage:** Makes Preet playlists genuinely portable (import from Spotify/VLC/NewPipe M3U8 exports, back up as JSON) and effortless to curate via drag-and-drop or keyboard reordering.

**Owned Files (100% Disjoint):**
- `clients/nsh_desktop/src/native/library/playlist_io.ts` *(new)*
- `clients/nsh_desktop/src/native/library/playlist_io.test.ts` *(new)*
- `clients/nsh_desktop/src/native/library/library_model.ts`
- `clients/nsh_desktop/src/native/library/LibraryView.tsx`
- `clients/nsh_desktop/src/native/browse/CollectionDetailView.tsx`
- `clients/nsh_desktop/src/runtime/store_client.ts`
- `clients/nsh_desktop/src/runtime/store_client.test.ts`

**Concrete Deliverables:**
1. **Defensive M3U/M3U8 & Preet JSON Parser/Serializer (`playlist_io.ts`):**
   - `exportPlaylist(playlist, format)`: emits RFC-clean `#EXTM3U` / `#EXTINF:<secs>,<artist> - <title>` (stripping CR/LF/control chars to prevent header injection) or versioned `{ schema: "preet.playlist.v1", name, exportedAtMs, tracks }`.
   - `parsePlaylistImport(rawText, existingVideoIds?)`: auto-detects JSON vs M3U/M3U8, extracts YouTube `videoId` from `youtube.com/watch?v=`, `music.youtube.com/watch?v=`, `youtu.be/`, or local file URIs, caps at 2,000 tracks, deduplicates cleanly, and returns `PlaylistImportPreview` with non-fatal `warnings`.
2. **Drag-and-Drop + Keyboard Reordering (`library_model.ts`, `CollectionDetailView.tsx`, `store_client.ts`):**
   - Pure `reorderPlaylistTracks(tracks, fromIndex, toIndex)` with bounds clamping and no-op stability.
   - Drag handle on playlist rows in `CollectionDetailView.tsx` PLUS keyboard `Alt+ArrowUp` / `Alt+ArrowDown` reorder and polite screen-reader announcement (`"Moved <title> to position N"`), persisting via `store_client.reorderPlaylist()`.
3. **Import / Export UI (`LibraryView.tsx`, `CollectionDetailView.tsx`):**
   - Add `Import Playlist` sheet in `LibraryView.tsx` (paste/file preview showing new vs duplicate count before confirming) and `Export M3U8` / `Export JSON` menu actions in `CollectionDetailView.tsx`.

**Acceptance Criteria:**
- Round-trip `exportPlaylist -> parsePlaylistImport` preserves track order, titles, artists, and IDs for both `m3u8` and `json`.
- Malformed JSON, binary garbage, CRLF-injected titles, and >2,000-line playlists never throw or trap.
- Zero raw hex colors and zero blur inside playlist track rows.

**Verification Commands:**
```bash
cd /Users/aashishpandey/Desktop/coding/Geet/clients/nsh_desktop && bun test src/native/library/playlist_io.test.ts src/runtime/store_client.test.ts
cd /Users/aashishpandey/Desktop/coding/Geet && bun test tools/check_no_raw_hex.test.ts
```

---

### Worker 3 (`helium7`) — P1: Lyrics Export/Sharing (`.lrc`/`.txt`/Quote Card) + Devanagari Transliteration & Translation Toggle

**Why high-leverage:** Delivers one of the most-loved features for Hindi/Indian & international YouTube Music listeners (instant Devanagari romanization + translation toggle + shareable lyric quotes) without violating any Indic shaping or anti-slop rules.

**Owned Files (100% Disjoint):**
- `clients/nsh_desktop/src/api/lyrics_export.ts` *(new)*
- `clients/nsh_desktop/src/api/lyrics_export.test.ts` *(new)*
- `clients/nsh_desktop/src/api/lyrics_translit.ts` *(new)*
- `clients/nsh_desktop/src/api/lyrics_translit.test.ts` *(new)*
- `clients/nsh_desktop/src/api/lyrics.ts`
- `clients/nsh_desktop/src/api/lyrics.test.ts`
- `clients/nsh_desktop/src/native/player/NowPlayingStage.tsx`

**Concrete Deliverables:**
1. **Whole-Word Devanagari Transliteration & Translation Alignment (`lyrics_translit.ts`, `lyrics.ts`):**
   - Implement deterministic, zero-dependency Devanagari (`U+0900–U+097F`) -> readable Latin romanization (handles consonants + word-final schwa deletion, matras, halant/virama conjuncts, anusvara/chandrabindu, nukta) operating strictly on whole words/lines (**zero `lit_chars`**, zero character slicing of active Devanagari spans).
   - Align optional provider-supplied translated lines cleanly onto `EnrichedLyricLine.translatedText`, falling back gracefully when unavailable.
2. **Lyrics Export & Quote Card Formatter (`lyrics_export.ts`):**
   - `formatLyricsLrc(track, lines)`: valid `[ti:...]`, `[ar:...]`, `[mm:ss.xx]` LRC format.
   - `formatLyricsPlain(track, lines, secondaryMode)`: clean plain text with optional inline romanization/translation.
   - `formatLyricQuoteCard(track, selectedLines)`: 1–4 selected lines formatted as clean copyable text + theme-token SVG card payload (sanitized XML escaping, zero raw hex literals).
3. **Stage Controls (`NowPlayingStage.tsx`):**
   - Add compact segmented toggle (`Original` / `Romanize` / `Translate`) and `Export / Share` trigger in the lyrics header, rendering secondary lines at 100%-opacity semantic secondary ink (`>= 4.5:1` contrast, zero opacity fade, zero blur).

**Acceptance Criteria:**
- `lyrics_translit.test.ts` verifies accurate romanization of real Hindi/Devanagari conjunct words (e.g. `प्रेम`, `दिल`, `ज़िन्दगी`, `संगीत`) and passthrough of Latin text untouched.
- `lyrics_export.test.ts` verifies LRC timestamp precision, XML escaping in quote cards, and 4-line cap.
- Zero `lit_chars`, zero opacity-faded lyrics, zero raw hex in `NowPlayingStage.tsx`.

**Verification Commands:**
```bash
cd /Users/aashishpandey/Desktop/coding/Geet/clients/nsh_desktop && bun test src/api/lyrics.test.ts src/api/lyrics_export.test.ts src/api/lyrics_translit.test.ts
cd /Users/aashishpandey/Desktop/coding/Geet && bun test tools/check_no_raw_hex.test.ts tools/check_nsh_desktop.test.ts
```

---

### Worker 4 (`helium5`) — P1: Smart Radio/Autoplay Diversity Engine + "Listening Insights" History Stats

**Why high-leverage:** Fixes repetitive autoplay queues with a deterministic diversity scorer and turns local listening history into a zero-telemetry, editorial "Listening Insights" view.

**Owned Files (100% Disjoint):**
- `clients/nsh_desktop/src/model/smart_radio.ts` *(new)*
- `clients/nsh_desktop/src/model/smart_radio.test.ts` *(new)*
- `clients/nsh_desktop/src/model/listening_insights.ts` *(new)*
- `clients/nsh_desktop/src/model/listening_insights.test.ts` *(new)*
- `clients/nsh_desktop/src/native/library/ListeningInsightsView.tsx` *(new)*
- `clients/nsh_desktop/src/native/player/player_helpers.ts`
- `clients/nsh_desktop/src/native/player/player_helpers.test.ts`

**Concrete Deliverables:**
1. **Smart Radio Diversity Ranker (`smart_radio.ts`, `player_helpers.ts`):**
   - Pure `rankSmartRadioCandidates(candidates, recentHistory, opts)`:
     - Enforces **artist cooldown** (penalizes same primary artist within last 3 tracks) and **exact-track suppression** (never repeats a track played in the last 15 tracks unless pool exhausted).
     - Applies configurable `exploration` knob (`0.0` familiar -> `1.0` discovery) balancing affinity vs novel artists, plus duration sanity guard (avoids 2-hour live sets during normal 3–5 min song radio unless seed is long-form).
   - Wire `selectNextSmartRadioTrack` into `player_helpers.ts`.
2. **Local-Only Listening Insights Aggregator (`listening_insights.ts`):**
   - Pure `computeListeningInsights(history, window: "7d" | "30d" | "all", nowMs)`:
     - Total minutes listened, unique tracks & artists, discovery ratio (% new artists in window), top 5 artists (play count + minutes), top 5 tracks, 24-hour listening clock distribution (normalized `0..1`), and active day streak.
     - Zero network calls, zero telemetry; handles empty history gracefully.
3. **Editorial Insights View (`ListeningInsightsView.tsx`):**
   - Clean, dense, zero-tagline layout with semantic tokens only, tabular numbers, 24h horizontal bar strip, and direct play triggers on top tracks/artists. Zero blur, instant snap under `reducedMotion`.

**Acceptance Criteria:**
- `smart_radio.test.ts` proves zero back-to-back same-artist picks when >= 2 artists exist and deterministic ranking under fixed seed.
- `listening_insights.test.ts` proves accurate 7d/30d/all windowing, timezone-safe hour bucketing, streak calculation, and empty-history safety.
- `ListeningInsightsView.tsx` passes `check_no_raw_hex.test.ts` with zero violations.

**Verification Commands:**
```bash
cd /Users/aashishpandey/Desktop/coding/Geet/clients/nsh_desktop && bun test src/model/smart_radio.test.ts src/model/listening_insights.test.ts src/native/player/player_helpers.test.ts
cd /Users/aashishpandey/Desktop/coding/Geet && bun test tools/check_no_raw_hex.test.ts
```

---

### Worker 5 (`helium1`) — P0: OS Media-Key / Now Playing Integration (macOS & Linux MPRIS2) + Bundle Size & Startup Latency Audit

**Why high-leverage:** Gives Preet first-class OS citizenship (AirPods/Bluetooth/keyboard hardware media keys, macOS Control Center / Linux MPRIS2 Now Playing) AND locks in measurable bundle-size & cold-start latency budgets so Preet stays genuinely slim.

**Owned Files (100% Disjoint):**
- `tools/bridge/os_media_session.ts` *(new)*
- `tools/bridge/os_media_session.test.ts` *(new)*
- `clients/nsh_desktop/src/native/shell/shortcuts.ts`
- `clients/nsh_desktop/src/native/shell/shortcuts.test.ts`
- `clients/nsh_desktop/src/runtime/desktop_runtime.ts`
- `clients/nsh_desktop/src/runtime/desktop_runtime.test.ts`
- `tools/perf_budget_audit.ts` *(new)*
- `tools/perf_budget_audit.test.ts` *(new)*

**Concrete Deliverables:**
1. **OS Media Session Publisher (`tools/bridge/os_media_session.ts`):**
   - Clean platform-agnostic `OsMediaSessionAdapter` interface (`publishMetadata`, `publishPlaybackState`, `onRemoteCommand`, `dispose`) with:
     - **macOS adapter** (publishes Now Playing metadata/state via injected native hook or non-blocking bridge event stream; never shells out unsanitized strings).
     - **Linux MPRIS2 adapter** (`org.mpris.MediaPlayer2.preet` payload builder & D-Bus property map formatter for `Metadata`, `PlaybackStatus`, `Position`, `CanGoNext`, `CanGoPrevious`, `CanSeek`).
     - **No-op fallback** when headless/CI or disabled in settings.
   - Strict sanitization: strips control characters and never passes signed stream URLs or auth tokens into OS metadata.
2. **Hardware Media Keys & Reorder Shortcuts (`shortcuts.ts`, `desktop_runtime.ts`):**
   - Add hardware media key bindings (`MediaPlayPause`, `MediaTrackNext`, `MediaTrackPrevious`, `MediaStop`, `AudioVolumeUp`, `AudioVolumeDown`, `AudioVolumeMute`) that fire even when a text input is focused.
   - Add `Alt+ArrowUp` / `Alt+ArrowDown` playlist reorder actions and emit structured startup timing marks (`bootStartMs`, `firstPaintMs`, `bridgeReadyMs`) in `desktop_runtime.ts`.
3. **Bundle Size & Startup Latency Audit Harness (`tools/perf_budget_audit.ts`):**
   - CLI + importable module that measures `clients/nsh_desktop` bundled JS size (via in-memory `Bun.build` dry-run), top-10 heaviest modules, and bridge cold-start import/init latency (`ms`).
   - Enforces explicit budgets (bundled desktop JS <= 1.2 MiB uncompressed / <= 350 KiB gzipped; bridge module init <= 250 ms) and prints a concise JSON/table report.

**Acceptance Criteria:**
- `shortcuts.test.ts` verifies hardware media keys fire even with `isTextInputFocused: true`, while normal letter shortcuts (`Space`, `j`, `l`) remain suppressed while typing.
- `os_media_session.test.ts` verifies MPRIS2 property formatting, control-char stripping, and zero secret/signed-URL leakage.
- `bun run tools/perf_budget_audit.ts` exits `0` with real measured numbers and `perf_budget_audit.test.ts` validates budget-failure exit behavior.

**Verification Commands:**
```bash
cd /Users/aashishpandey/Desktop/coding/Geet && bun test tools/bridge/os_media_session.test.ts tools/perf_budget_audit.test.ts
cd /Users/aashishpandey/Desktop/coding/Geet/clients/nsh_desktop && bun test src/native/shell/shortcuts.test.ts src/runtime/desktop_runtime.test.ts
```

---

### Worker 6 (`helium3`) — P0: Seamless Song <-> Music Video Switching + SponsorBlock Auto-Skip & RYD Integration

**Why high-leverage:** Delivers one of YouTube Music's signature advantages over Spotify — instant, timestamp-preserving Song <-> Music Video switching — paired with privacy-preserving k-anonymity SponsorBlock non-music skipping and Return YouTube Dislike stats.

**Owned Files (100% Disjoint):**
- `clients/nsh_desktop/src/api/sponsorblock_ryd.ts` *(new)*
- `clients/nsh_desktop/src/api/sponsorblock_ryd.test.ts` *(new)*
- `clients/nsh_desktop/src/native/video/video_model.ts`
- `clients/nsh_desktop/src/native/video/video_model.test.ts`
- `clients/nsh_desktop/src/native/video/MusicVideoView.tsx`
- `clients/nsh_desktop/src/native/player/StageMediaPane.tsx`

**Concrete Deliverables:**
1. **Privacy-Preserving SponsorBlock & RYD Client (`sponsorblock_ryd.ts`):**
   - Query SponsorBlock using **4-hex-char SHA-256 prefix k-anonymity** (`/api/skipSegments/<prefix>`), filtering locally for `videoId`, merging overlapping intervals, and bounding cache size (max 256 entries, 30-min TTL).
   - Fetch Return YouTube Dislike counts with strict 1,500 ms timeout and non-fatal fallback (`null` on network/rate-limit error; zero runtime traps on malformed JSON).
   - Pure `findActiveSkipSegment(positionMs, segments, skippedIds)` helper preventing infinite skip loops on manual seek-back.
2. **Timestamp-Preserving Song <-> Video Mode (`video_model.ts`, `MusicVideoView.tsx`, `StageMediaPane.tsx`):**
   - Pure state machine in `video_model.ts` for switching between `"audio"` and `"video"` modes while carrying exact `positionMs`, preserving playback state, and falling back cleanly to audio-only when a track has no video stream.
   - Render segmented `Song | Video` pill in `StageMediaPane.tsx`, non-intrusive `Skipped non-music intro (Undo)` pill when SponsorBlock triggers, and compact like/dislike ratio pill when RYD is enabled — semantic tokens only, zero raw hex, zero blur on controls.

**Acceptance Criteria:**
- `sponsorblock_ryd.test.ts` verifies SHA-256 4-char prefix hashing (full `videoId` never sent in SponsorBlock URL), interval overlap merging, seek-back anti-loop guard, and malformed JSON resilience.
- `video_model.test.ts` verifies timestamp preservation across Song <-> Video switches and graceful fallback on audio-only tracks.
- Zero raw hex literals and zero blur inside `StageMediaPane.tsx` / `MusicVideoView.tsx`.

**Verification Commands:**
```bash
cd /Users/aashishpandey/Desktop/coding/Geet/clients/nsh_desktop && bun test src/api/sponsorblock_ryd.test.ts src/native/video/video_model.test.ts
cd /Users/aashishpandey/Desktop/coding/Geet && bun test tools/check_no_raw_hex.test.ts tools/check_nsh_desktop.test.ts
```

---

## 4. Wave 4 — 8 Disjoint DeepSeek Leaf Swarm Tasks (100% Preet, `opencode/deepseek-v4.1-flash-free#high`)

Run all 8 isolated leaf workers in parallel alongside the 6 Helium ACP lanes via native Code Mode `agent()`. **Zero file overlap** with any Helium lane or with each other.

| Leaf | Owned Files (100% Disjoint) | Concrete Deliverables | Verification Command |
|---|---|---|---|
| **D1 — Listen Together Rooms Sync & UI Polish** | `clients/nsh_desktop/src/native/rooms/rooms_model.ts`, `rooms_model.test.ts`, `ListenTogetherView.tsx` | Harden clock-skew/drift clamping (ignore jitter < 350ms, snap > 1200ms), room-code sanitization, participant count caps, and a11y focus rings in `ListenTogetherView.tsx`. | `cd /Users/aashishpandey/Desktop/coding/Geet/clients/nsh_desktop && bun test src/native/rooms/` |
| **D2 — Search View Polish & Browse/Catalog API Tests** | `clients/nsh_desktop/src/native/browse/SearchView.tsx`, `clients/nsh_desktop/src/api/browse.test.ts`, `catalog.test.ts` | Add clearable recent-search chips, keyboard arrow navigation between filter tabs in `SearchView.tsx` (zero raw hex, zero blur), and expand malformed-JSON resilience tests in `browse.test.ts` & `catalog.test.ts`. | `cd /Users/aashishpandey/Desktop/coding/Geet/clients/nsh_desktop && bun test src/api/browse.test.ts src/api/catalog.test.ts` |
| **D3 — Kawarp Shader, Dynamic Background & Look Settings Tests** | `clients/nsh_desktop/src/kawarp_shader.test.ts`, `src/native/materials/dynamic_background_model.test.ts`, `themes_catalog.test.ts`, `src/native/settings/SettingsSectionsLook.tsx` | Add reduced-motion/tier-fallback assertions for Kawarp & DynamicBackground, WCAG >= 4.5:1 contrast checks across all themes in `themes_catalog.test.ts`, and polish motion/material toggles in `SettingsSectionsLook.tsx`. | `cd /Users/aashishpandey/Desktop/coding/Geet/clients/nsh_desktop && bun test src/kawarp_shader.test.ts src/native/materials/dynamic_background_model.test.ts src/native/materials/themes_catalog.test.ts` |
| **D4 — Command Palette Wave 4 Actions** | `clients/nsh_desktop/src/native/palette/palette_model.ts`, `palette_model.test.ts`, `CommandPalette.tsx` | Register Wave 4 commands (`Import Playlist`, `Export Playlist (M3U8/JSON)`, `Scan Local Folders`, `Listening Insights`, `Toggle Lyrics Transliteration`, `Copy Lyrics Quote`, `Switch Song / Video`) with shortcut hints & unit tests. | `cd /Users/aashishpandey/Desktop/coding/Geet/clients/nsh_desktop && bun test src/native/palette/` |
| **D5 — Library & Browse Edge-Case Tests** | `clients/nsh_desktop/src/native/library/library_model.test.ts`, `clients/nsh_desktop/src/native/browse/browse_helpers.test.ts` | Add unit tests for playlist reorder boundary clamping, M3U/JSON import deduplication, `"local"` source filter mixed with YouTube tracks, and bounded collection slicing. | `cd /Users/aashishpandey/Desktop/coding/Geet/clients/nsh_desktop && bun test src/native/library/library_model.test.ts src/native/browse/browse_helpers.test.ts` |
| **D6 — Wave 4 Session Prefs & Settings Model** | `clients/nsh_desktop/src/runtime/session_prefs.ts`, `session_prefs.test.ts`, `clients/nsh_desktop/src/native/settings/settings_model.ts`, `settings_model.test.ts` | Add validated persisted prefs for `smartRadioExploration` (`0..1`), `lyricsSecondaryMode` (`"off" \| "transliterate" \| "translate"`), `osMediaSessionEnabled`, `sponsorBlockEnabled`, and `rydEnabled` with safe migration defaults. | `cd /Users/aashishpandey/Desktop/coding/Geet/clients/nsh_desktop && bun test src/runtime/session_prefs.test.ts src/native/settings/settings_model.test.ts` |
| **D7 — Blood Core Local Folders, Playlist Ops, Features & Services Tests** | `packages/core/local_folders/src/local_folders_tests.blood`, `packages/core/playlist_ops/src/playlist_tests.blood`, `packages/core/features/src/features_tests.blood`, `packages/services/src/services_tests.blood` | Expand Blood unit tests for local folder traversal/extension filtering, playlist reorder/dedupe invariants, SponsorBlock/RYD/OPML edge cases, and secret-free error formatting. | `cd /Users/aashishpandey/Desktop/coding/Geet && blood test packages/core/local_folders packages/core/playlist_ops packages/core/features packages/services` |
| **D8 — Static Policy Guards & Release Budget Tests** | `tools/check_no_raw_hex.test.ts`, `tools/check_secrets_guard.test.ts`, `tools/release_package.test.ts`, `tools/check_nsh_desktop.test.ts` | Extend automated policy guards to cover all new Wave 4 files (`ListeningInsightsView.tsx`, `local_folder_scanner.ts`, `os_media_session.ts`, `playlist_io.ts`, `sponsorblock_ryd.ts`) for zero raw hex, zero `lit_chars`, zero blur in lists, and zero secret leaks. | `cd /Users/aashishpandey/Desktop/coding/Geet && bun test tools/check_no_raw_hex.test.ts tools/check_secrets_guard.test.ts tools/release_package.test.ts tools/check_nsh_desktop.test.ts` |

---

## 5. Orchestrator Integration & Final Wave 4 Verification Gate

After all 14 lanes complete, the **Helium orchestrator** performs the thin glue wire-up (keeping all 14 lanes conflict-free during parallel execution):

1. **Glue wire-up (Orchestrator only):**
   - Mount `routes_local_folders.ts` and `os_media_session.ts` in `tools/dev_media_bridge.ts`.
   - Wire `ListeningInsightsView`, `sponsorblock_ryd.ts` settings toggles, and Wave 4 Command Palette callbacks in `clients/nsh_desktop/NativeApp.tsx` & `clients/nsh_desktop/src/native/app_controller.ts`.
   - Add `sponsor.ajay.app` and `returnyoutubedislikeapi.com` to `clients/nsh_desktop/nsh.json` network allowlist if SponsorBlock/RYD runs directly from NSH (or route through the local bridge to keep the NSH allowlist minimal).
2. **Full Verification Matrix:**
   ```bash
   # Preet NSH desktop + bridge + perf budget + policy guards
   cd /Users/aashishpandey/Desktop/coding/Geet/clients/nsh_desktop && bun test
   cd /Users/aashishpandey/Desktop/coding/Geet && bun test tools/bridge/ tools/perf_budget_audit.test.ts tools/check_no_raw_hex.test.ts tools/check_secrets_guard.test.ts tools/check_nsh_desktop.test.ts tools/release_package.test.ts
   cd /Users/aashishpandey/Desktop/coding/Geet && bun run tools/perf_budget_audit.ts

   # Preet Blood core tests
   cd /Users/aashishpandey/Desktop/coding/Geet && blood test packages/core/local_folders packages/core/playlist_ops packages/core/features packages/services
   ```
3. **Adversarial & Anti-Slop Final Check:**
   - Zero raw hex literals, zero `lit_chars`, zero opacity-faded lyrics, zero blur inside lists/tiles.
   - Zero symlink escapes or file deletions in `local_folder_scanner.ts` / `routes_local_folders.ts`.
   - Zero signed URLs, cookies, or tokens in OS Now Playing metadata or SponsorBlock/RYD requests (strict 4-char SHA-256 prefix k-anonymity).
   - `perf_budget_audit.ts` passes within bundle-size and cold-start latency budgets.

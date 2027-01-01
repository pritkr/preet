# Preet Desktop v1 — Manual Acceptance Route (5 minutes)

> **Status: NOTHING IN THIS DOCUMENT HAS BEEN HUMAN VISUAL/AUDIO VERIFIED YET.**
> Automated unit tests and static guards pass on this working tree (see [preet_v1_build_status.md](preet_v1_build_status.md)), but they do not render the NSH UI or play audio. Every "Human" box below starts unchecked. Do not treat any row as passed until a person has observed it in a freshly launched app.

**Branch:** `feat/preet-v1-build` · **Scope:** signed-out browse/search/play, lyrics, occurrence-safe queue + undo, Library tabs, Settings/appearance/reduce motion, account, error states, responsive layout.
**Not in this route (deferred for v1, not present in the UI):** local folder scanner / "Add folder", offline `.part` downloads, OPML/NewPipe import, SponsorBlock/RYD, custom theme editor/gallery.

## Launch (one command)

From the repo root, with `nsh 0.10.0` on `PATH` and `bun` installed:

```bash
bun tools/launch_preet_desktop.ts
```

The launcher generates a per-session bridge token (never logged), starts `tools/dev_media_bridge.ts` on a free loopback port, checks `/health`, then runs `nsh run clients/nsh_desktop/NativeApp.tsx` with `PREET_BRIDGE_TOKEN` and `PREET_BRIDGE_PORT`. Expect launcher lines similar to:

```
[launch_preet_desktop] starting dev_media_bridge on 127.0.0.1:<port>
[launch_preet_desktop] dev_media_bridge is healthy
[launch_preet_desktop] starting nsh run clients/nsh_desktop/NativeApp.tsx (bridge port <port>)
```

A native Preet window opens. Quit with `Ctrl+C` in the terminal (the launcher stops its children). Stop here and mark **blocked** if the window does not open, the bridge is unhealthy, or the launcher exits early.

**Session state:** the route below starts **signed out**. If the current local store has a saved session, either sign out first (`auth-signout`) or launch against an isolated store with `PREET_DB_PATH=/tmp/preet-accept.sqlite bun tools/launch_preet_desktop.ts` (the launcher forwards the env to the bridge). An isolated store starts with empty likes/playlists, which is useful for the Library empty-state checks; persistence checks in Step 11 need the same store across both launches.
**Secrets:** never paste a real cookie header into notes, chat, or screenshots. The cookie field is masked (`masked={true}`).

---

## Step-by-step route (~5 min core; optional account/error checks add ~2 min)

### 0. Shell, signed-out Home — 1280×800 (~20 s)
- [ ] Sidebar `shell-sidebar` shows the "Preet" wordmark and **exactly two** nav buttons: `sidebar-nav-home` ("Home") and `sidebar-nav-library` ("Library"). Foot has `sidebar-foot-settings` ("Settings") and `sidebar-foot-user` ("Sign in" when anonymous — the label falls back to "Sign in" unless authenticated and healthy).
- [ ] Top bar `shell-top-bar` has back/forward (`top-bar-back` "Back", `top-bar-forward` "Forward") and the persistent search field `top-bar-search` with placeholder "Search songs, albums, artists". `top-bar-clear-search` is absent while the query is empty.
- [ ] Home (`home-view`) shows one of: real sections (at most two, `home-section-<id>`) with track rows `track-row-<videoId>` and/or collection cards `home-collection-<browseId>`; or `home-skeleton` while loading; or `home-empty-state` — title "Find music", message "Search for a song, album or artist.", action "Search"; or blocking `home-error-state` — "Couldn't refresh." / "Check your connection and try again." + "Retry".
- [ ] Negative check: no Explore, Video, theme gallery, command palette, demo/simulation controls, or disabled "coming soon" teasers. Queue and Lyrics are not navigation destinations.

### 1. Resize sweep — 1000×760, 800×600, back to 1280×800 (~30 s)
Breakpoints come from `windowSize().width`: **expanded ≥1200**, **rail 960–1199**, **compact <960**.
- [ ] At 1280×800 (expanded): sidebar 232 dp with "Home"/"Library" labels; search field ~440 dp wide; browse inset 32 dp.
- [ ] At 1000×760 (rail): sidebar becomes a 72 dp icon rail with a "P" badge (labels hidden); search field ~400 dp wide.
- [ ] At 800×600 (compact): sidebar becomes a 52 dp top row ("Preet" + icon buttons); search stretches across the top bar; when a track is active, the dock hides `dock-volume-slider` but keeps `dock-mute-button`, `dock-lyrics-button`, `dock-queue-button`; Now Playing switches to the compact header (64 dp art + title), tabs, one pane, and `transport-bar` at the bottom.
- [ ] At every size: no clipped labels, no overlapping text, no horizontal scrolling; `transport-play` and `transport-seek` are always visible when a track is active; `floating-dock` sits fully inside the window with a 16 dp inset; `settings-view` still fits (width 560, maxWidth 100%).

### 2. Signed-out search — rapid queries and no-results (~30 s)
- [ ] Press **Cmd/Ctrl+F** (or **/** with focus outside an input) → focus moves into `top-bar-search` and the route switches to `search-view`.
- [ ] Type a song/artist. While loading: `search-loading` (skeleton). Then `search-results` with `search-songs` (rows `track-row-<videoId>`), plus `search-albums` (`search-album-<browseId>`) and `search-artists` (`search-artist-<browseId>`) when those results exist.
- [ ] **Latest query wins:** type query A, wait for its rows, then immediately replace it with query B. When loading settles, the list must contain only results matching B — no stale A rows flashing back. (Code aborts the previous request and sequence-checks responses: 240 ms debounce + `searchSeq`/`AbortController` in `app_controller.ts`.)
- [ ] Type a query with no matches → `search-no-results`: title `No results for '<query>'`, body "Check the spelling or try a different search.", action "Clear search". Clicking "Clear search" empties the field and results without leaving the search surface.
- [ ] With a non-empty query, `top-bar-clear-search` appears; clicking it clears the query and results.
- [ ] Back/forward: navigate Search → Home (sidebar) → `top-bar-back` returns to Search with the previous query still in the field; `top-bar-forward` goes forward again. `top-bar-back` is disabled-looking on the first entry (`accessibilityState.disabled`).

### 3. Play, shared transport, keyboard (~45 s)
- [ ] Click a track row's title area (aria-label "Play <title> by <artist>") from Home, Search, Library, or a collection. Real audio starts. `floating-dock` appears only once a track is active (no dock, no fake metadata before the first track).
- [ ] `dock-track-info` shows 52 dp artwork (or placeholder icon), title, artist; its aria-label is "Open Now Playing for <title>".
- [ ] Transport: `transport-play` toggles Play/Pause (shows a ring + "Loading"/"Buffering" aria while loading or buffering); `transport-prev`; `transport-next`; `transport-seek` slider with elapsed time on the left and `-m:ss` remaining on the right (tabular numerals); geometry of play/pause/seek does not shift between states. `transport-shuffle` and `transport-repeat` exist only on the Now Playing stage, not the dock.
- [ ] Volume/mute: drag `dock-volume-slider` (0–200); click `dock-mute-button` (aria "Mute"/"Unmute") and confirm audio mutes/unmutes and the icon changes.
- [ ] Keyboard, with focus **outside** an input: **Space** play/pause, **j** seek −10 s, **l** seek +10 s, **m** mute, **q** toggle queue. Confirm the elapsed/remaining times and the actual audio follow each action.
- [ ] While focus is inside `top-bar-search` (or the cookie input): typing `/`, space, j, l, m, q, 1, 2 must **not** trigger shortcuts. **Cmd/Ctrl+F** and **Cmd/Ctrl+,** still work while typing (bound "always").

### 4. Now Playing + resizing (~30 s)
- [ ] Open with `dock-track-info` (or `dock-lyrics-button`, which opens on the Lyrics tab). `now-playing-stage` covers the window; single close control `now-playing-close`; **Escape** also closes it.
- [ ] Closing restores the originating browse view with the same query and position, and audio keeps playing at the same position (verify, do not assume).
- [ ] At 1280×800 and 1000×760: left **44%** holds square artwork (up to 520 dp, or placeholder), title (26/32) and `artist · album`, plus the stage `transport-bar` (`transport-shuffle`, `transport-prev`, `transport-play`, `transport-next`, `transport-repeat`, `transport-seek`, `transport-mute`, `transport-volume`). Right **56%** holds tabs `now-playing-tab-lyrics` ("Lyrics") and `now-playing-tab-queue` ("Queue").
- [ ] At 800×600: compact header (64 dp art + title/subtitle), tabs, one pane, `transport-bar` at the bottom; nothing is clipped.
- [ ] Ambient: in Dark with Reduce motion OFF, two tinted bands appear behind the stage (`ambient_primary` / `ambient_secondary`); in Light, or with Reduce motion ON, the stage is flat `foundation`.

### 5. Lyrics (~45 s)
- [ ] On the Lyrics tab with lyrics available: `lyrics-panel` shows whole-word lines (words are joined with single spaces, never split per character). Active line uses solid `ink_active` at weight 700 with a 3 dp accent left bar and `surface` row; nearby lines use `ink_middle`; distant lines `ink_distant`. **No opacity fading, no blur on any lyric text.**
- [ ] **Known v1 behaviour:** highlighting is **per line**, not per word — there is no karaoke word-progress fill. Check the active line is unmistakable and contrast is readable in both Dark and Light.
- [ ] With a Devanagari or mixed-script track: conjuncts/matras render connected (spot-check a track by searching a Devanagari title).
- [ ] Click a timed lyric line (aria-label "Seek to line: <text>") → playback seeks to that line's start. Untimed lyrics render as static readable text and are not clickable.
- [ ] Manually scroll the lyrics → auto-follow suspends and `lyrics-follow-button` ("Follow lyrics") appears at bottom-right. Clicking it resumes follow. If you stop scrolling and leave it, follow resumes on its own after ~5 s (hysteresis 5000 ms) — confirm both.
- [ ] Missing lyrics: `now-playing-lyrics-empty` shows the centered placeholder + track title/artist, text "No lyrics available", and button `now-playing-view-queue` ("View queue"). There is no large unavailable panel and no sample/fake lyrics.
- [ ] Loading: `now-playing-lyrics-loading`. Failure: `now-playing-lyrics-error` — "Couldn't load lyrics." + "Retry" (`now-playing-lyrics-retry`).

### 6. Queue — occurrence-safe remove + undo (~60 s)
- [ ] Build a queue with duplicates: play a track from a search or collection (seeds the surrounding list), then use the row queue button (aria-label "Add <title> to queue"; it inserts **next** via `enqueueNext`) on the same row twice. Duplicates become distinct occurrences with distinct `entryId`s.
- [ ] Open the queue with `dock-queue-button` or **q** → right-side drawer `queue-overlay` (380 dp, header "Queue", Close button aria "Close queue"), containing `queue-overlay-panel`. Inside Now Playing, `now-playing-tab-queue` shows the same panel inline (`queue-panel`), not as an overlay. **Q** on the Now Playing stage toggles the tab.
- [ ] "Playing now" shows the active occurrence exactly once (`queue-playing-<entryId>`, with "Playing" or "Paused"). "Up next" lists `queue-entry-<entryId>` rows numbered from 1, with title, artist, optional album, duration. The active occurrence is **not** repeated in Up next; duplicates appear as separate rows.
- [ ] Reorder: `queue-move-up-<entryId>` is disabled on the first Up next row; `queue-move-down-<entryId>` is disabled on the last. Move an item, close the queue, then press `transport-next` repeatedly and confirm playback advances in the edited order.
- [ ] Remove: click `queue-remove-<entryId>` (aria-label "Remove <title> from queue") on **one** of the two duplicate occurrences. Only that occurrence disappears; the other duplicate remains. `queue-undo` appears with text `Removed <title>` and `queue-undo-button` ("Undo").
- [ ] Undo: click **Undo** immediately → the removed occurrence returns to its exact original position. **Note:** the undo token lives 10 s (`UNDO_TTL_MS = 10_000`) and any intervening queue edit invalidates it (`queueGen` bump), so do not reorder/remove before clicking Undo. Removing again after expiry should not resurrect the entry.
- [ ] Remove every Up next row → text "Nothing up next" appears; the active "Playing now" row stays. No unrelated recommendations are appended.
- [ ] Clicking an Up next row title (aria-label "Play <title> by <artist>") makes that occurrence active.
- [ ] Removing the active occurrence advances to the next entry (or stops and hides the dock when the queue becomes empty).

### 7. Library tabs (~40 s)
- [ ] `sidebar-nav-library` → `library-view`, heading "Library", tabs `library-tab-songs` ("Songs"), `library-tab-albums` ("Albums"), `library-tab-playlists` ("Playlists"); the selected tab has the accent underline.
- [ ] Songs: click the like button on a row (aria-label "Like <title>" / "Unlike <title>"; icon changes plus → check). The track appears in Songs; unliking removes it. Empty state `library-songs-empty`: "No liked songs yet" / "Like a track and it will show up here." + "Search music".
- [ ] Albums: from liked tracks that have an album field, cards `album-card-<key>` appear with "N track(s)" and a 148 dp cover; clicking a card plays the album (first track, album as queue). Empty state `library-albums-empty`: "No albums yet" / "Albums appear from music you like." + "Search music".
- [ ] Playlists: type in `playlist-name-input` (placeholder "Playlist name") and click `playlist-create-button` ("Create"). A row `playlist-row-<id>` appears with the name and "0 tracks"; buttons are `playlist-play-<id>` ("Play"), `playlist-expand-<id>` (chevron), `playlist-delete-<id>` ("Delete" → first click becomes "Confirm delete", second click deletes). Expanding an empty playlist shows "No tracks in this playlist yet."; with no playlists the tab shows "No playlists yet."
- [ ] Refresh failure with existing content: inline `library-refresh-error` ("Couldn't refresh." + `library-refresh-retry` "Retry"). Blocking failure: `library-error-state` ("Couldn't refresh." / "Check your connection and try again." + "Retry").
- [ ] Negative: there is no "Add folder" or source filter control in v1.

### 8. Settings, appearance, reduce motion (~45 s)
- [ ] Open via `sidebar-foot-settings`, `sidebar-foot-user`, or **Cmd/Ctrl+,** → centered `settings-view` dialog (560 dp max width, opaque `popover` surface, 24 dp radius) over a dimmed backdrop. Title "Settings"; close with `settings-close` or **Escape**.
- [ ] Appearance offers **only** `appearance-system` ("System"), `appearance-light` ("Light"), `appearance-dark` ("Dark"); the selected one is filled with the accent. Click each:
  - **Dark** → Studio dark (graphite). **Light** → Paper light (parchment). **System** → follows the OS scheme (`colorScheme()`); switch macOS appearance while System is selected and confirm the app follows.
  - Check in both light and dark: all text legible, Lyrics remain solid and high-contrast, browse surfaces matte, Now Playing ambient bands only in dark.
  - With focus outside inputs, keyboard **1** selects Dark and **2** selects Light (no hotkey for System). Selection is saved via `/store/settings`.
- [ ] Reduce motion: `reduce-motion-switch` shows "Reduce motion" with copy "Skip transitions and keep artwork still." Toggle ON → Now Playing ambient bands disappear (`allowAmbient()` requires dark **and** motion allowed); toggle OFF → tint returns in dark. Check the switch state persists after closing/reopening Settings.
- [ ] No theme gallery, no custom theme editor, no OAuth/Google sign-in button, no folder controls in this sheet.

### 9. Account — signed out by default; signed-in optional (~20–40 s)
- [ ] Signed out: `auth-status` reads "Not signed in. Sign in to access your saved music." The sheet shows "Sign in with cookies", the masked input `cookie-import-input` (placeholder "Paste cookie header"), and `cookie-sign-in` ("Sign in"). Submitting an empty input does nothing. Footer `sidebar-foot-user` reads "Sign in".
- [ ] **Only if you have your own valid cookie header** (do not record or screenshot it): paste and click "Sign in". While pending, `auth-loading` shows "Signing in…". On success, `auth-status` shows the channel name (or "Signed in"), `auth-handle` shows the handle, the footer button changes to the channel name, the sign-in form hides, and `auth-refresh` ("Refresh session") + `auth-signout` ("Sign out") appear. With 2+ channels, `channel-list` shows `channel-row-<id>` and `channel-switch-<id>` ("Switch"); the active channel has a check + "Active".
- [ ] Bad/malformed header → `auth-error` shows "Couldn't sign in. Check the cookie header and try again."; the app stays usable signed out.
- [ ] **Sign out** returns to the signed-out status; local likes/playlists stay usable and must not be lost.
- [ ] Expired/error copy (only if drivable): "Sign in again to access your saved music." (health `expired`) or "Couldn't restore your session. Sign in again." (health `error`), while anonymous/local routes stay available.
- [ ] If you cannot test with real cookies, mark every signed-in line **"not exercised"** — do not mark it passed.

### 10. Error states — optional, whenever observable (~30 s)
- [ ] **Offline search (new query):** turn Wi-Fi off and search a fresh query → `search-error-state` with title "You're offline." when the failure maps to offline (otherwise "Couldn't refresh."), body "Check your connection and try again.", action "Retry". With existing results on screen, the inline `search-refresh-error` banner shows the same title + "Retry" instead. Restore network → "Retry" recovers.
- [ ] **Home:** with content present, a failed refresh shows `home-refresh-error` ("Couldn't refresh." + "Retry"); with no content, `home-error-state` ("Couldn't refresh." / "Check your connection and try again." + "Retry").
- [ ] **Collection:** blocking `collection-error-state` ("Couldn't refresh." + "Retry"); inline `collection-refresh-error`; missing detail `collection-empty-state` ("Nothing here yet" / "Go back and choose a collection to open." + "Back").
- [ ] **Playback failure:** outside Now Playing, `playback-error-banner` shows the error message or default "Couldn't play this track." with "Retry" (aria "Retry playback") and "Next" (aria "Play next track"). Inside Now Playing, `now-playing-error` shows "Retry" (`now-playing-retry-play`) and "Next" (`now-playing-next-from-error`). Trigger honestly (e.g. cut the network mid-play or use a track the resolver rejects); no raw payloads, stack traces, or tokens in the text. If it cannot be reproduced, mark "not exercised".
- [ ] **Bridge offline:** stop `dev_media_bridge` while the app runs; within the 20 s health poll `bridge-offline` appears in Settings with text "Audio service unavailable." Restart via the launcher to recover.
- [ ] **Toast:** force a store failure (e.g. bridge offline while liking) → `app-toast` shows "Couldn't update your library." and the like reverts.

### 11. Restart persistence (~30 s)
- [ ] Quit (Ctrl+C in the launcher) and relaunch `bun tools/launch_preet_desktop.ts` against the **same** store. Verify after relaunch: appearance choice (System/Light/Dark), Reduce motion state, volume, queue (entries/order/active if persisted), likes, and playlists survive.
- [ ] Record anything that does not survive as a defect — do not assume persistence.

---

## Keyboard reference (as bound in `NativeApp.tsx`)

| Shortcut | Action | Condition |
|---|---|---|
| Cmd/Ctrl+F | Focus search | always |
| `/` | Focus search | not while typing |
| Cmd/Ctrl+, | Open Settings | always |
| Space | Play/pause | not while typing |
| `j` / `l` | Seek −10 s / +10 s | not while typing |
| `m` | Toggle mute | not while typing |
| `q` | Toggle Queue overlay (toggles the tab inside Now Playing) | not while typing |
| `1` / `2` | Appearance Dark / Light | not while typing |
| Escape | Close top overlay (queue / settings / now playing) | always |

Not implemented in v1: arrow-key list navigation and Enter-to-play; Cmd/Ctrl+K command palette; a hotkey for System appearance.

---

## Acceptance checklist

Automated evidence is **unit/static only** unless stated otherwise; it does not replace human observation. **All "Human visual/audio verified" cells are unchecked — NOTHING has been human verified yet.**

| # | Check (step) | Real testIDs / copy | Automated evidence (unit/static only) | Human visual/audio verified |
|---|---|---|---|---|
| 1 | Two-item shell, Settings/account foot, persistent search (0) | `shell-sidebar`, `sidebar-nav-home`, `sidebar-nav-library`, `sidebar-foot-settings`, `sidebar-foot-user`, `shell-top-bar`, `top-bar-search` | `chrome_contract.test.ts` static contract; `check_nsh_desktop.ts`; no render test | ☐ No — not yet verified |
| 2 | Responsive expanded / rail / compact sweep (1) | 1200/960 thresholds; 232 / 72 / 52 dp sidebar; `dock-volume-slider` hidden compact | `shell_helpers.test.ts` `computeSidebarMode`; static only for rendered layout | ☐ No — not yet verified |
| 3 | Search results, rapid-query latest-wins, no-results & clear (2) | `search-view`, `search-loading`, `search-results`, `search-songs`, `search-no-results` ("No results for '<query>'"), "Clear search" | `catalog.test.ts`, `browse_helpers.test.ts`; controller abort/seq logic has no UI test | ☐ No — not yet verified |
| 4 | Signed-out play produces real audio; dock appears only with a track (3) | `floating-dock`, `dock-track-info`, `transport-play` | `playback_controller.test.ts`, `media_service.test.ts`, `wave1_runtime.test.ts` (mocked media; no live audio) | ☐ No — not yet verified |
| 5 | Shared transport: play/pause, prev/next, seek, elapsed/-remaining, volume 0–200, mute (3) | `transport-bar`, `transport-play`, `transport-prev`, `transport-next`, `transport-seek`, `dock-volume-slider`, `dock-mute-button` | `player_helpers.test.ts` (titles/seek clamp); `panels_contract.test.ts` static | ☐ No — not yet verified |
| 6 | Keyboard shortcuts & suppression while typing (3, 8) | Space, j, l, m, q, 1, 2, `/`, Cmd/Ctrl+F, Cmd/Ctrl+, Escape | `shortcuts.test.ts` tests the pure resolver, not live keymap wiring | ☐ No — not yet verified |
| 7 | Now Playing 44/56 stage, close/Escape restores browse without stopping audio (4) | `now-playing-stage`, `now-playing-close`, `now-playing-tab-lyrics`, `now-playing-tab-queue`, `transport-volume`, `transport-shuffle`, `transport-repeat` | `panels_contract.test.ts` static (44/56 split, shared TransportBar) | ☐ No — not yet verified |
| 8 | Lyrics solid whole-word lines, no opacity/blur, active line highlight, Devanagari shaping (5) | `lyrics-panel`, active line accent bar | `player_helpers.test.ts` (`lineText`, `activeLyricIndex`, Devanagari); `panels_contract.test.ts` static (no opacity, no character split) | ☐ No — not yet verified |
| 9 | Lyrics click-to-seek, manual scroll suspend, "Follow lyrics", 5 s resume (5) | `lyrics-follow-button`, aria "Seek to line: <text>" | `player_helpers.test.ts` (pure index helpers); scroll/seek wiring not UI-tested | ☐ No — not yet verified |
| 10 | Lyrics loading / "No lyrics available" / "Couldn't load lyrics." + Retry (5) | `now-playing-lyrics-loading`, `now-playing-lyrics-empty`, `now-playing-view-queue`, `now-playing-lyrics-error`, `now-playing-lyrics-retry` | `panels_contract.test.ts` static copy checks; no render test | ☐ No — not yet verified |
| 11 | Queue "Playing now"/"Up next", duplicate occurrences distinct, reorder (6) | `queue-overlay`, `queue-overlay-panel`, `queue-playing-<entryId>`, `queue-entry-<entryId>`, `queue-move-up-<entryId>`, `queue-move-down-<entryId>`, "Nothing up next" | `player_helpers.test.ts` `partitionQueue` duplicates; `playback_controller.test.ts` entryId move; `panels_contract.test.ts` static | ☐ No — not yet verified |
| 12 | Remove one duplicate occurrence + Undo restores at exact index; Undo expires at 10 s / invalidates after edits (6) | `queue-remove-<entryId>`, `queue-undo`, `queue-undo-button`, "Removed <title>" | `playback_controller.test.ts` duplicate remove/undo/expiry; `wave1_runtime.test.ts` duplicate undo | ☐ No — not yet verified |
| 13 | Library tabs Songs/Albums/Playlists, like toggle, playlist create/expand/two-step delete, empty copy (7) | `library-view`, `library-tab-songs`, `library-tab-albums`, `library-tab-playlists`, `library-songs-empty`, `library-albums-empty`, `playlist-name-input`, `playlist-create-button`, `playlist-row-<id>`, `playlist-delete-<id>` ("Delete" → "Confirm delete") | `panels_contract.test.ts` static; `browse_helpers.test.ts`; no render test | ☐ No — not yet verified |
| 14 | Settings sheet: System/Light/Dark, Reduce motion suppresses ambient, persistence (8) | `settings-view`, `settings-close`, `appearance-system`, `appearance-light`, `appearance-dark`, `reduce-motion-switch`, "Skip transitions and keep artwork still." | `panels_contract.test.ts` static; `session_prefs.test.ts`, `desktop_runtime.test.ts` hydration; no visual test | ☐ No — not yet verified |
| 15 | Account: signed-out copy, masked cookie import, errors, signed-in controls/channel switch/sign out (9) | `auth-status`, `cookie-import-input`, `cookie-sign-in`, `auth-error`, `auth-refresh`, `auth-signout`, `channel-list`, `channel-switch-<id>` | `auth_client.test.ts`, `tools/bridge_security.test.ts`, auth-vault tests; no live/UI test | ☐ No — not yet verified |
| 16 | Error states preserve content and offer recovery (10) | `search-error-state` ("You're offline."), `search-refresh-error`, `home-error-state`, `home-refresh-error`, `library-error-state`, `collection-error-state`, `playback-error-banner`, `now-playing-error`, `bridge-offline` ("Audio service unavailable.") | `panels_contract.test.ts` copy checks; fault-injection paths not UI-tested | ☐ No — not yet verified |
| 17 | Launch via `bun tools/launch_preet_desktop.ts` opens the window with a healthy bearer-authenticated bridge (Launch) | launcher log lines | `tools/bridge_security.test.ts` (token/origin/allowlist/health), `tools/dev_media_bridge` tests; launcher NOT run in this pass | ☐ No — not yet verified |
| 18 | Restart persistence: appearance, reduce motion, volume, queue, likes, playlists (11) | — | `session_prefs.test.ts`, `local_store.test.ts`, `desktop_runtime.test.ts` (hydrate); restart not observed | ☐ No — not yet verified |
| 19 | No demo controls / fabricated content / theme gallery / command palette / disabled teasers (0, 8) | — | `chrome_contract.test.ts`, `panels_contract.test.ts` static scans (no "Simulate", no sample lyrics, no palette/theme hotkeys) | ☐ No — not yet verified |
| 20 | No raw hex colors, matte surfaces, glass only on the dock (visual audit) | — | `check_no_raw_hex.ts` pass; `check_shared_tokens.ts` 8/8 MATCH; `chrome_contract.test.ts` glass/matte static checks | ☐ No — not yet verified |

---

## Sign-off (leave blank until actually performed)

| Field | Value |
|---|---|
| Tester / date | |
| Commit + working-tree state | |
| Launcher command + `nsh --version` | `bun tools/launch_preet_desktop.ts` / |
| Store used (default or `PREET_DB_PATH`) | |
| Display size(s) tested | 1280×800 ☐ · 1000×760 ☐ · 800×600 ☐ |
| Audio backend observed (mpv / ffplay / none) | |
| Checks passed / failed / not exercised | |
| Blocking defects | |

**Reminder:** until this table is filled in by a human on a fresh launch, the v1 desktop build is **implemented and unit/static-checked only**, not human visual/audio accepted.

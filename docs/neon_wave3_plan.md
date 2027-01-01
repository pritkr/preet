# Neon Wave 3 / 22 Execution Plan — Preet & Vajra

**Author:** Neon (Principal Architect)  
**Scope:** Preet (`/Users/aashishpandey/Desktop/coding/Geet`) & Vajra (`/Users/aashishpandey/vajra`)  
**Mode:** Read-only architecture audit & disjoint 14-worker dispatch blueprint (6 Helium ACP + 8 DeepSeek high leaves).

---

## 0. Live Baseline & Gate-0 Regression Audit (Close FIRST)

Audit verified directly against the current workspace after Wave 2:

| Suite / Gate | Observed Status | Findings |
|---|---|---|
| Preet `bun test` (59 files) | **1,532 pass, 1 fail** (1,533 total; up from 1,034 pass / 4 fail baseline) | **Live fail:** `tools/bridge/mpv_engine.test.ts:81` (`buildYtdlpArgs` format selector drift: expected `"bestaudio[ext=m4a]/bestaudio"`, received `"bestaudio[ext=m4a][abr>=200]/bestaudio[ext=m4a]/bestaudio/best"`). |
| Preet static guards | `check_no_raw_hex`, `check_secrets_guard`, `check_nsh_desktop`, `check_no_excluded`, `check_shared_tokens` all exit `0` | **Hygiene bug:** stray `1.2 MiB` `clients/nsh_desktop/src/native/shell/.nsh/` generated dir inside `src/`; `bunx tsc -p clients/nsh_desktop/tsconfig.bun.json --noEmit` fails `TS2688` (missing `bun-types`). |
| Preet `nsh check NativeApp.tsx` | **PASS** (`✓ No type errors in .`) | Note: `nsh check` without explicit entry fails because `NativeApp.tsx` is not named `App.tsx`. |
| Vajra `bunx tsc --noEmit` | **PASS** (0 errors, ~670 ms) | Clean TypeScript surface. |
| Vajra `cargo gc test --workspace` | **PASS** (all Rust unit/integration/prop tests green) | `vajra-core`, `vajra-native`, `vajra-sync` all green. |
| Vajra `nsh test` (34 UI tests) | **33 pass, 1 FAIL** | **Live P0 fail:** `App.test.tsx › devices, backup import/export, and settings tabs work end-to-end` — `<Toaster />` renders `"Vault created"` occluding the `"Cancel"` button in `SyncDevices.tsx`. |

### Gate-0 Regressions to Lock & Verify FIRST (Mandatory Before Wave 3 Merge)

1. **`clients/nsh_desktop/src/native/chrome_contract.test.ts`** (`helium9`): Verify and lock `shell chrome uses glassProps for Sidebar, TopBar, and Dock (radius 22)` across `SidebarNav.tsx` (`"Sidebar", 0`), `TopBar.tsx` (`"TopBar", 0`), `FloatingDock.tsx` (`"Dock", 22`), and `BottomNavBar.tsx` (`"BottomNav"`), plus zero overlap between bottom chrome, overlays, and browse clearance.
2. **`tools/bridge/security.test.ts`** (`helium1`): Harden and lock `parseBridgePort` & `evaluateRequestGate` fuzz invariants (boundary ports `0`, `-1`, `65536`, `NaN`, whitespace/trailing junk, IPv6/non-loopback hosts, missing/mismatched auth header, CRLF/header-injection, case-variant HTTP methods).
3. **`tools/check_secrets_guard.test.ts`** (`helium1`): Lock `scanRepo covers new nsh_desktop views and api modules` so every directory under `clients/nsh_desktop/src/native/**` and `clients/nsh_desktop/src/api/**` is explicitly asserted in the scan coverage matrix and fails closed on synthetic `SAPISID` / `Cookie` / PO-token fixtures.
4. **Live Wave-2 fallout regressions discovered during audit:**
   - **Preet `tools/bridge/mpv_engine.test.ts:81`** (`helium8`): Reconcile `buildYtdlpArgs` default quality format selector vs test expectation and lock all `AudioQuality` tiers (`auto`, `low`, `medium`, `high`, `lossless`).
   - **Vajra `App.test.tsx` (`nsh test`)** (`helium3`): Fix `<Toaster />` occlusion over `SyncDevices.tsx` `Cancel` button (non-blocking placement/offset/dismiss + pointer-events hygiene) so `nsh test` hits **34/34 pass**.

---

## 1. Highest-Leverage Architectural Gaps Audited for Wave 3

1. **Orphaned Cross-Platform Layer (`clients/nsh_desktop/src/native/platform/`):** Full `breakpoints.ts`, `insets_and_targets.ts`, `material_policy.ts`, `back_stack.ts`, and `platform_provider.ts` exist and pass unit tests, yet **zero views import anything except `haptics`**. Wiring this layer unlocks responsive mobile/tablet/desktop shells, safe-area insets, 48 dp touch targets, adaptive glass tier downgrade, and unified Esc/Android back navigation.
2. **Offline Downloads Are Still a UI Stub:** `tools/local_store.ts` has full SQLite `downloads` CRUD and `stream_proxy.ts` supports HTTP 206 byte-range local streaming, **but `app_controller.ts:1039` `downloadTrack()` only pushes an in-memory row and toasts `"requires preetd daemon"`**. There is no atomic `.part` download engine, pause/resume/cancel, LRU disk quota evictor, or offline-first playback fallback.
3. **Audio DSP & Crossfade Half-Wired:** `setCrossfadeMs()` in `mpv_engine.ts:817` stores state and emits an event with **zero actual audio crossfade envelope**. `settings_model.ts` defines `mono`, `balance` (`-100..+100`), and `silenceSkip`, but `buildCurrentAudioFilter()` only builds EQ + `alimiter` + `normalize`.
4. **Aeri / ArchiveTune / YTM Parity Gaps:**
   - `LyricsPanel` lacks per-track sync offset nudge (`±50 ms`) and whole-word Devanagari-safe romanization/translation sub-lines (settings keys already exist in `settings_model.ts`).
   - `QueuePanel` lacks Move Up / Move Down reorder, Save Queue as Playlist, and Auto-Radio / Up-Next infinite continuation toggle.
   - Browse/Collection views lack consistent track quick-action affordances (Download Offline, Play Next, Start Radio) and Mood/Genre/Chart filter chips.
5. **Accessibility & Keyboard Gaps (Measured via Static Scan):**
   - `LibraryView.tsx`: **0** keyboard/focus handlers.
   - All 10 files under `native/account/*.tsx`: **0** keyboard/focus handlers.
   - `ListenTogetherView.tsx`: **0** keyboard/focus handlers.
   - Shell chrome (`TopBar`, `SidebarNav`, `FloatingDock`, `BottomNavBar`): only 1 key/focus hook each; no roving arrow-key navigation or `?` keyboard shortcut cheat-sheet.
6. **Bundle, Monolith & Repo Hygiene:**
   - Stray `1.2 MiB` `clients/nsh_desktop/src/native/shell/.nsh/` directory inside `src/`.
   - `clients/nsh_desktop/tsconfig.bun.json` fails `tsc --noEmit` (`TS2688`).
   - `app_controller.ts` (1,811 LOC) and Vajra `App.tsx` (2,260 LOC) need bounded extraction without touching frozen contracts.

---

## 2. Frozen Cross-Worker Interface Contracts (Do NOT Break)

All 14 workers run in parallel against these additive, backwards-compatible contracts. **Do NOT edit `clients/nsh_desktop/src/model/v1_contracts.ts` or `clients/nsh_desktop/src/native/v1_props.ts` during Wave 3** — extend via optional props / additive bridge routes only.

### 2.1 Bridge DSP Endpoint (`helium8` produces, `helium5` + `DS-3` consume)
- `POST /api/playback/dsp` JSON body (all fields optional):
  ```ts
  interface PlaybackDspPatch {
    eqBands?: number[];       // 10 bands, clamped [-12, +12] dB
    normalize?: boolean;      // ReplayGain / EBU R128 loudnorm
    crossfadeMs?: number;     // 0..12000 ms (0 = pure gapless)
    mono?: boolean;           // pan=mono|c0=0.5*c0+0.5*c1
    balance?: number;         // -100..+100 (left..right stereotools)
    silenceSkip?: boolean;    // silenceremove trim
  }
  ```
- `alimiter=limit=-1.0dB` (`LIMITER_FILTER`) MUST remain engaged whenever `volumePct > 100`, any `eqBands[i] > 0`, or `normalize === true`.

### 2.2 Bridge Offline Downloads & Cache Endpoints (`helium7` produces, `helium5` + `DS-1` + `DS-3` consume)
- `GET /api/downloads` → `{ items: DownloadRecord[]; cache: CacheStats }`
- `POST /api/downloads` body `{ track: Track; quality?: AudioQuality }` → `202 { item: DownloadRecord }`
- `POST /api/downloads/:videoId/pause` | `/resume` | `/retry` → `200 { item: DownloadRecord }`
- `DELETE /api/downloads/:videoId` → `200 { removed: boolean }`
- `GET /api/cache/stats` → `{ usedBytes: number; quotaBytes: number; offlineBytes: number; tempBytes: number; trackCount: number }`
- `POST /api/cache/prune` body `{ maxBytes?: number; clearTempOnly?: boolean }` → `200 { evictedCount: number; freedBytes: number; cache: CacheStats }`
- Atomic file invariant: downloads stream to `<downloadsDir>/<videoId>.part`, verify size > 0, and `rename()` atomically to `<downloadsDir>/<videoId>.<ext>`. `stream_proxy.ts` checks verified offline files FIRST before hitting network.

### 2.3 Platform & A11y UI Invariants (All UI Workers)
- **Zero raw hex literals** in screens/controls (`bun tools/check_no_raw_hex.ts`).
- **Zero blur / `glassProps`** inside virtual lists, track rows, or album tiles.
- **Zero `lit_chars`** or opacity-faded/blurred lyrics; solid 100%-opacity `InkRamp` (≥4.5:1) and whole-word / Devanagari-safe tokens only.
- **Zero secrets** on wire or logs (`bun tools/check_secrets_guard.ts`).

---

## 3. Wave 3 — 6 Disjoint Helium ACP Workers

Every file below belongs to **exactly one** worker across the entire 14-worker matrix.

### Worker 1 (`helium9`) — Gate-0 Chrome Contract + Cross-Platform Mobile/Desktop Layout Wiring
- **Goal:** Close Regression #1 and wire the orphaned `native/platform/` layer (`breakpoints`, `insets_and_targets`, `material_policy`, `back_stack`, `platform_provider`) into the live Preet shell so desktop, tablet, and compact/mobile viewports share one coherent responsive layout.
- **Owned Files (Disjoint):**
  - `clients/nsh_desktop/NativeApp.tsx`
  - `clients/nsh_desktop/src/native/app_overlays.tsx`
  - `clients/nsh_desktop/src/native/shell/SidebarNav.tsx`
  - `clients/nsh_desktop/src/native/shell/TopBar.tsx`
  - `clients/nsh_desktop/src/native/shell/FloatingDock.tsx`
  - `clients/nsh_desktop/src/native/shell/BottomNavBar.tsx`
  - `clients/nsh_desktop/src/native/shell/shell_helpers.ts`
  - `clients/nsh_desktop/src/native/chrome_contract.test.ts`
- **Deliverables:**
  1. Lock `chrome_contract.test.ts` (`Sidebar` radius 0, `TopBar` radius 0, `Dock` radius 22, `BottomNav` glassProps, zero bottom-chrome/overlay collision across compact & expanded breakpoints).
  2. Wire `resolveBreakpoint()`, `computeSafeAreaPadding()`, `resolveMaterialTier()`, and `createBackStack()` into `NativeApp.tsx` and `app_overlays.tsx` (compact hides sidebar → shows `BottomNavBar` + compact `MiniPlayer`; tablet uses icon rail; desktop uses expanded sidebar + `FloatingDock`).
  3. Enforce ≥48 dp touch targets on compact/touch layouts in `TopBar`, `BottomNavBar`, and `FloatingDock`, plus roving `ArrowLeft`/`ArrowRight`/`ArrowUp`/`ArrowDown` keyboard focus across shell nav items.
- **Acceptance & Verification:**
  - `bun test clients/nsh_desktop/src/native/chrome_contract.test.ts clients/nsh_desktop/src/native/shell/shell_helpers.test.ts`
  - `bun tools/check_no_raw_hex.ts && bun tools/check_shared_tokens.ts`
  - `cd clients/nsh_desktop && nsh check NativeApp.tsx`

### Worker 2 (`helium8`) — Gate-0 `mpv_engine` Fix + Audio DSP (`mono`, `balance`, `silenceSkip`) & True Crossfade
- **Goal:** Fix live `mpv_engine.test.ts` failure, implement real crossfade volume-ramp transitions, and wire full DSP controls through `mpv` IPC + `playback_controller.ts`.
- **Owned Files (Disjoint):**
  - `tools/bridge/mpv_engine.ts`
  - `tools/bridge/mpv_engine.test.ts`
  - `tools/bridge/playback_state.ts`
  - `tools/bridge/playback_state.test.ts`
  - `tools/dev_media_bridge.ts`
  - `clients/nsh_desktop/src/runtime/playback_controller.ts`
  - `clients/nsh_desktop/src/runtime/playback_controller.test.ts`
- **Deliverables:**
  1. Reconcile `buildYtdlpArgs` default quality format selector & lock unit tests for all `AudioQuality` tiers (`auto`, `low`, `medium`, `high`, `lossless`).
  2. Extend `buildCurrentAudioFilter()` with `mono` (`pan=mono|c0=0.5*c0+0.5*c1`), `balance` (`-100..+100` via `stereotools`), and `silenceSkip` (`silenceremove=stop_periods=-1:stop_duration=0.45:stop_threshold=-42dB`), keeping `LIMITER_FILTER` (`−1.0 dBTP`) active whenever gain > 0 dB or normalize is enabled.
  3. Implement real crossfade when `crossfadeMs > 0`: scheduled equal-power fade-out ramp before EOF + pre-buffered next track fade-in handoff; preserve exact zero-gap `--gapless-audio=yes` when `crossfadeMs === 0`.
  4. Expose `POST /api/playback/dsp` in `tools/dev_media_bridge.ts` and `applyDspPatch()` in `playback_controller.ts` with live hot-reload over `mpv` IPC (no track restart).
- **Acceptance & Verification:**
  - `bun test tools/bridge/mpv_engine.test.ts tools/bridge/playback_state.test.ts clients/nsh_desktop/src/runtime/playback_controller.test.ts`

### Worker 3 (`helium7`) — Offline Downloads & LRU Disk Cache Engine
- **Goal:** Build the real crash-safe offline download manager, bounded LRU cache evictor, and offline-first range proxy so Preet works reliably on airplanes / flaky networks.
- **Owned Files (Disjoint):**
  - `tools/bridge/download_manager.ts` (new)
  - `tools/bridge/download_manager.test.ts` (new)
  - `tools/bridge/routes_store_auth.ts`
  - `tools/bridge/stream_proxy.ts`
  - `tools/bridge/stream_proxy.test.ts`
  - `tools/local_store.ts`
  - `tools/local_store.test.ts`
  - `clients/nsh_desktop/src/runtime/store_client.ts`
  - `clients/nsh_desktop/src/runtime/store_client.test.ts`
- **Deliverables:**
  1. Implement `DownloadManager` (`tools/bridge/download_manager.ts`): max-2 concurrent queue, atomic `.part` write → byte-size verification → atomic `rename()`, pause/resume/cancel/retry, orphan `.part` cleanup on boot, progress throttling (≤4 updates/sec), and strict secret redaction on error persistence.
  2. Implement bounded LRU cache quota in `local_store.ts` + `download_manager.ts` (`getCacheStats`, `pruneCache`) that evicts temporary buffers first and **never** deletes completed user-pinned offline tracks unless explicitly cleared.
  3. Wire offline-first resolution in `stream_proxy.ts`: if `local_store.getDownload(videoId)` is `completed` and file exists on disk, serve directly via `handleLocalStreamRequest` with HTTP 206 byte-range seeking (zero network calls).
  4. Mount `/api/downloads/*` and `/api/cache/*` in `routes_store_auth.ts` and add typed methods in `store_client.ts`.
- **Acceptance & Verification:**
  - `bun test tools/bridge/download_manager.test.ts tools/bridge/stream_proxy.test.ts tools/local_store.test.ts clients/nsh_desktop/src/runtime/store_client.test.ts`

### Worker 4 (`helium5`) — Aeri / ArchiveTune / YTM Parity: Sync-Offset Devanagari Lyrics, Queue Reorder/Auto-Radio & Controller Wiring
- **Goal:** Connect the real Offline Download & DSP clients in `app_controller.ts` and close top user-facing parity gaps in `NowPlayingStage`, `LyricsPanel`, and `QueuePanel`.
- **Owned Files (Disjoint):**
  - `clients/nsh_desktop/src/native/app_controller.ts`
  - `clients/nsh_desktop/src/api/lyrics.ts`
  - `clients/nsh_desktop/src/api/lyrics.test.ts`
  - `clients/nsh_desktop/src/native/player/LyricsPanel.tsx`
  - `clients/nsh_desktop/src/native/player/QueuePanel.tsx`
  - `clients/nsh_desktop/src/native/player/NowPlayingStage.tsx`
  - `clients/nsh_desktop/src/native/player/StageMediaPane.tsx`
  - `clients/nsh_desktop/src/native/player/TransportBar.tsx`
  - `clients/nsh_desktop/src/native/player/player_helpers.ts`
  - `clients/nsh_desktop/src/native/player/player_helpers.test.ts`
- **Deliverables:**
  1. Replace the `downloadTrack` UI stub in `app_controller.ts:1039` with real `store_client` calls (queue/pause/resume/retry/remove + live progress hydration) and forward `mono`, `balance`, `crossfadeMs`, `silenceSkip`, `normalize`, and `eqBands` changes to `playback_controller.applyDspPatch()`.
  2. `LyricsPanel.tsx` + `api/lyrics.ts`: add per-track sync offset control (`-50 ms` / `Reset` / `+50 ms`), render optional romanized/translated secondary line strictly with whole-word tokens and 100%-opacity `InkRamp` (ZERO `lit_chars`, ZERO blur/opacity fade), and add in-memory + bounded LRU lyrics cache.
  3. `QueuePanel.tsx` + `NowPlayingStage.tsx`: add Move Up / Move Down queue reorder buttons (keyboard + pointer), "Save Queue as Playlist" action, and Auto-Radio / Up-Next infinite continuation toggle.
- **Acceptance & Verification:**
  - `bun test clients/nsh_desktop/src/api/lyrics.test.ts clients/nsh_desktop/src/native/player/player_helpers.test.ts clients/nsh_desktop/src/native/panels_contract.test.ts`
  - `bun tools/check_no_raw_hex.ts`

### Worker 5 (`helium1`) — Gate-0 Security & Secrets Regressions + Bundle / CI / `tsconfig` Hygiene
- **Goal:** Close Regressions #2 & #3 permanently, delete the stray 1.2 MiB `shell/.nsh/` artifact, fix `tsconfig.bun.json` (`TS2688`), and lock CI guardrails so regressions cannot silently slip back in.
- **Owned Files (Disjoint):**
  - `tools/bridge/security.ts`
  - `tools/bridge/security.test.ts`
  - `tools/check_secrets_guard.ts`
  - `tools/check_secrets_guard.test.ts`
  - `tools/check_nsh_desktop.ts`
  - `tools/check_nsh_desktop.test.ts`
  - `clients/nsh_desktop/tsconfig.bun.json`
  - `.github/workflows/ci.yml`
  - Delete stray directory: `clients/nsh_desktop/src/native/shell/.nsh/`
- **Deliverables:**
  1. Harden `parseBridgePort` & `evaluateRequestGate` in `tools/bridge/security.ts` + deterministic fuzz suite in `tools/bridge/security.test.ts` (0 flake across 500+ seeded fuzz cases).
  2. Update `tools/check_secrets_guard.ts` & `tools/check_secrets_guard.test.ts` to explicitly enumerate and test coverage of `clients/nsh_desktop/src/native/**` and `clients/nsh_desktop/src/api/**`.
  3. Delete `clients/nsh_desktop/src/native/shell/.nsh/`, add a static guard in `tools/check_nsh_desktop.ts` failing if any nested `.nsh/` directory exists under `src/` or if JS bundle size exceeds budget, fix `clients/nsh_desktop/tsconfig.bun.json` so `bunx tsc -p clients/nsh_desktop/tsconfig.bun.json --noEmit` exits `0`, and align `.github/workflows/ci.yml` to run all guards + `bun test`.
- **Acceptance & Verification:**
  - `bun test tools/bridge/security.test.ts tools/check_secrets_guard.test.ts tools/check_nsh_desktop.test.ts`
  - `bun tools/check_secrets_guard.ts && bun tools/check_nsh_desktop.ts`
  - `bunx tsc -p clients/nsh_desktop/tsconfig.bun.json --noEmit`

### Worker 6 (`helium3`) — Vajra Wave 3: Fix P0 Toast Occlusion (`nsh test` 34/34), Modularize `App.tsx` & Keyboard/Group Flows
- **Goal:** Bring Vajra `nsh test` from **33/34 → 34/34 green**, break down the 2,260-line `App.tsx` monolith, and polish daily-driver vault UX (group filters, keyboard shortcuts, Wave 2+3 E2E coverage).
- **Owned Files (Disjoint — `/Users/aashishpandey/vajra`):**
  - `/Users/aashishpandey/vajra/App.tsx`
  - `/Users/aashishpandey/vajra/App.test.tsx`
  - `/Users/aashishpandey/vajra/VaultFlows.test.tsx`
  - `/Users/aashishpandey/vajra/src/screens/SyncDevices.tsx`
  - `/Users/aashishpandey/vajra/src/screens/AccountEditorSheet.tsx` (new)
  - `/Users/aashishpandey/vajra/src/components/VaultToolbar.tsx` (new)
- **Deliverables:**
  1. **Fix P0 occlusion bug:** Position/configure `<Toaster />` (and/or add safe bottom clearance + non-blocking dismissal on tab switch in `App.tsx` & `SyncDevices.tsx`) so transient toasts like `"Vault created"` NEVER cover `Cancel` or primary action buttons.
  2. Extract `AccountEditorSheet.tsx` (in-place edit + per-account QR export trigger) and `VaultToolbar.tsx` (group/folder filter pills, sort picker, search focus) from `App.tsx`, reducing `App.tsx` by ≥450 lines while keeping `bunx tsc --noEmit` <1 s.
  3. Add keyboard shortcuts in `App.tsx`: `/` focuses search, `Cmd/Ctrl+L` locks vault immediately, `Esc` closes active modal/sheet.
  4. Expand `App.test.tsx` & `VaultFlows.test.tsx` with E2E tests for in-place edit persistence, per-account QR export modal, undoable delete recovery, group filter + sort persistence, and non-occluding toasts.
- **Acceptance & Verification:**
  - `cd /Users/aashishpandey/vajra && bunx tsc --noEmit && nsh test` (must report **0 failed**).

---

## 4. Wave 3 — 8 Disjoint DeepSeek Leaf Swarm Tasks (`opencode/deepseek-v4.1-flash-free#high`)

Every DeepSeek leaf has **strictly disjoint files** from all 6 Helium workers and all other leaves. Launch in parallel (bounded pool ≤8).

| ID | Focus | Owned Files (100% Disjoint) | Concrete Deliverables & Acceptance Command |
|---|---|---|---|
| **DS-1** | **A11y, Keyboard Nav & Downloads UI in Library** | `clients/nsh_desktop/src/native/library/LibraryView.tsx`, `library_model.ts`, `library_model.test.ts` | Fix **0 key/focus** gap: add `focusVisibleStyle` (`t.tokens.focus`), roving `ArrowUp`/`ArrowDown`/`Enter` across tabs & track rows, plus download progress bars + Pause/Resume/Retry/Remove buttons in the Downloads tab. **Verify:** `bun test clients/nsh_desktop/src/native/library/library_model.test.ts && bun tools/check_no_raw_hex.ts` |
| **DS-2** | **A11y & Keyboard Nav across All 10 Account Views** | `clients/nsh_desktop/src/native/account/{AccountView,BrowserSignInView,ChannelSwitcher,CookieImportView,DeviceCodeSignInView,EmbeddedAuthWebView,SecurePasteField,SessionHealth,SignInSheet,SignOutSheet}.tsx`, `account_model.test.ts` | Fix **0 key/focus** gap across all 10 files: add `focusVisibleStyle`, `Enter` submit & `Escape` dismiss sheet handlers, complete `role`/`accessibilityLabel` on buttons/inputs, and unit-test sheet focus/keyboard state transitions. **Verify:** `bun test clients/nsh_desktop/src/native/account/account_model.test.ts && bun tools/check_no_raw_hex.ts` |
| **DS-3** | **Audio DSP & Offline Cache Quota Settings UI** | `clients/nsh_desktop/src/native/settings/{SettingsSectionsAudio.tsx,SettingsView.tsx,settings_model.ts,settings_model.test.ts}` | Add interactive controls for `mono`, `balance` (`-100..+100`), `crossfadeMs` (`0..12s`), `silenceSkip`, `normalize`, 10-band EQ preset + Reset, and an **Offline & Cache Quota** card (quota selector, usage meter, Clear Temp Cache). **Verify:** `bun test clients/nsh_desktop/src/native/settings/settings_model.test.ts && bun tools/check_no_raw_hex.ts` |
| **DS-4** | **Browse / Explore / Collection Parity & Mobile Grid Polish** | `clients/nsh_desktop/src/native/browse/{HomeView,BrowseExploreView,CollectionDetailView,SearchView,TrackCard,BrowsePrimitives}.tsx`, `browse_helpers.ts`, `browse_helpers.test.ts` | Responsive grid columns & ≥48 dp compact touch targets via pure `browse_helpers.ts`, Mood/Genre/Charts filter chips in `BrowseExploreView`, quick-actions (Download, Play Next, Start Radio) on `TrackCard` & `CollectionDetailView`. Zero blur in rows/tiles. **Verify:** `bun test clients/nsh_desktop/src/native/browse/browse_helpers.test.ts && bun tools/check_no_raw_hex.ts` |
| **DS-5** | **Global Shortcuts Map & Command Palette Power Actions** | `clients/nsh_desktop/src/native/shell/{shortcuts.ts,shortcuts.test.ts}`, `clients/nsh_desktop/src/native/palette/{CommandPalette.tsx,palette_model.ts,palette_model.test.ts}` | Extend `shortcuts.ts` (`?` help, `[`/`]` lyrics offset `±50 ms`, `e` EQ, `d` download, `r` radio, `1..5` tabs) with strict editable-input guard; add EQ presets, Crossfade, Sleep Timer, Download Current, Prune Cache & Shortcut Cheat-Sheet commands to `CommandPalette`. **Verify:** `bun test clients/nsh_desktop/src/native/shell/shortcuts.test.ts clients/nsh_desktop/src/native/palette/palette_model.test.ts` |
| **DS-6** | **`ListenTogetherView` & `MusicVideoView` A11y + Compact Polish** | `clients/nsh_desktop/src/native/rooms/{ListenTogetherView.tsx,rooms_model.ts,rooms_model.test.ts}`, `clients/nsh_desktop/src/native/video/{MusicVideoView.tsx,video_model.ts,video_model.test.ts}` | Fix **0 key/focus** gap in `ListenTogetherView.tsx`, add compact stacked mobile layout for room queue/chat, and add keyboard seek/mute/fullscreen shortcuts + compact aspect-ratio framing in `MusicVideoView.tsx`. **Verify:** `bun test clients/nsh_desktop/src/native/rooms/rooms_model.test.ts clients/nsh_desktop/src/native/video/video_model.test.ts` |
| **DS-7** | **`platform/` Edge Tests & `DynamicBackground` Idle/Reduced-Motion Perf** | `clients/nsh_desktop/src/native/platform/{platform_core,material_and_insets,back_and_adapter}.test.ts`, `clients/nsh_desktop/src/native/materials/{DynamicBackground.tsx,dynamic_background_model.ts,dynamic_background_model.test.ts}` | Add foldable/Dynamic-Island/tablet-split/low-power tier tests in `platform/`; ensure `DynamicBackground.tsx` drops GPU shader frame ticks to `0` when `!isPlaying`, `!windowFocused`, `flatBackground`, or reduced-motion is active. **Verify:** `bun test clients/nsh_desktop/src/native/platform/ clients/nsh_desktop/src/native/materials/` |
| **DS-8** | **Vajra Secondary Screens A11y & Rust Core/CRDT Edge Tests** | `/Users/aashishpandey/vajra/src/screens/{Settings,ImportExport,LockScreen}.tsx`, `/Users/aashishpandey/vajra/crates/vajra-core/tests/interop.rs`, `/Users/aashishpandey/vajra/crates/vajra-sync/tests/crdt_props.rs` | Add accessible labels, keyboard submit/error live-region in `LockScreen.tsx`, malformed-import error hygiene in `ImportExport.tsx`, preset keyboard focus in `Settings.tsx`, plus Rust tests for SHA-256/512 8-digit TOTP, Steam edge cases & out-of-order CRDT tombstones. **Verify:** `cd /Users/aashishpandey/vajra && cargo gc test --workspace && bunx tsc --noEmit` |

---

## 5. Integration Sequence & Final Wave 3 Verification Gate

### Dispatch Order
1. **Batch A (Gate-0 + Core Foundations — launch in parallel):** `helium1`, `helium8`, `helium9`, `helium7`, `helium3`, plus `DS-1`–`DS-8`.
2. **Batch B (Controller Wiring — parallel or immediately after checking frozen 2.1/2.2 types):** `helium5` (wires `store_client` downloads + `playback_controller` DSP + Lyrics/Queue parity).
3. **Orchestrator Integration Pass (Neon / main thread):** Inspect all 14 diffs, confirm zero unintended edits to `v1_contracts.ts` / `v1_props.ts`, resolve any minor prop glue between `NativeApp.tsx` (`helium9`) and `app_controller.ts` (`helium5`), then run the full gate below.

### Mandatory Final Verification Commands (All Must Exit `0`)

```bash
# 1. Preet — Full Bun test suite (0 fail)
cd /Users/aashishpandey/Desktop/coding/Geet
bun test

# 2. Preet — All static architecture, security, token, and NSH guards
bun tools/check_no_raw_hex.ts
bun tools/check_secrets_guard.ts
bun tools/check_no_excluded.ts
bun tools/check_shared_tokens.ts
bun tools/check_nsh_desktop.ts
bunx tsc -p clients/nsh_desktop/tsconfig.bun.json --noEmit
(cd clients/nsh_desktop && nsh check NativeApp.tsx)

# 3. Preet — Confirm stray nested .nsh directory is gone
test ! -d clients/nsh_desktop/src/native/shell/.nsh

# 4. Vajra — Typecheck, Rust workspace tests, and full NSH UI suite (34+/34+ pass, 0 fail)
cd /Users/aashishpandey/vajra
bunx tsc --noEmit
cargo gc test --workspace
nsh test
```

### Definition of Done for Wave 3 / 22
- **0 failing tests** across Preet `bun test`, Vajra `cargo gc test --workspace`, and Vajra `nsh test`.
- **0 TypeScript errors** in both `clients/nsh_desktop/tsconfig.bun.json`, `nsh check NativeApp.tsx`, and `vajra/tsconfig.json`.
- **All 5 Preet static guards green** (no raw hex, no secrets, no excluded deps, token alignment, no nested `src/**/.nsh`).
- Offline downloads stream atomically to `.part` files, persist across restart, obey LRU cache quota, and play offline via byte-range proxy.
- Audio DSP (`mono`, `balance`, `silenceSkip`, `normalize`, 10-band EQ, brickwall `−1.0 dBTP` limiter) and true crossfade work live without breaking zero-gap playback.
- Zero keyboard/focus dead zones in `LibraryView`, `account/*`, `ListenTogetherView`, and shell chrome.

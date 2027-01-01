# Neon Wave 2 Architecture Audit & 6-Agent Execution Plan (Preet & Vajra)

**Author:** Neon (Principal Architect)  
**Scope:** Preet (`/Users/aashishpandey/Desktop/coding/Geet`) & Vajra (`/Users/aashishpandey/vajra`)  
**Baseline:** Live audio via `yt-dlp-pipe -> mpv`, macOS WebKit `HttpOnly` cookie auto-sync verified against `account_menu` (`Prit Kumar`, `@pritkmr`, real `avatarUrl`), Wave 1 in flight (BottomNavBar, Neon UX #1–#15, bottom clearance, `mpv_engine.ts` hardening).

---

## 1. Live Architectural Audit — Critical Bugs & Risks Found

Every finding below is verified directly against current source files:

### R1. Piped `yt-dlp` Stream Breaks Seeking, Gapless Playback, Quality & Auth (P0)
- **Where:** `tools/bridge/mpv_engine.ts:281-322`, `446-450`, `520-558`
- **What fails:**
  1. `yt-dlp -f "bestaudio[ext=m4a]/bestaudio" -o -` pipes a **non-seekable stdin stream** into `mpv -`. Backward seeks only work inside the 32 MiB demuxer back-cache; **forward seeks past downloaded bytes fail or stall**, and `--start=${startSec}` on stdin stalls while downloading linearly from byte 0.
  2. **Gapless & Crossfade are no-ops:** `queueNextUrl` (`mpv_engine.ts:540`) only stores `state.nextQueuedUrl`. On track end (`code === 0`, line 385), it tears down `mpv`, emits `queue_next`, and cold-spawns a brand-new `yt-dlp` + `mpv` pair (1–3s gap). `state.crossfadeMs` (line 529) is never applied.
  3. **Audio quality is ignored:** `state.audioQuality` (line 535) never reaches `-f` format selection.
  4. **Unauthenticated playback + `AGENTS.md` debt:** `yt-dlp` runs without cookies (so YouTube Music Premium 256kbps `itag 141` and age-gated tracks fail/degrade). Per `AGENTS.md`, `yt-dlp` is strictly a temporary dev-bridge escape hatch and must remain isolated behind `stream_proxy.ts` / `innertube_resolver.ts` with a feature-flagged path back to native InnerTube range/SABR playback.

### R2. `BottomNavBar` + `FloatingDock` + Overlay Stacking & Clearance Collisions (P0)
- **Where:** `clients/nsh_desktop/src/native/app_overlays.tsx:35,107,136,175`, `clients/nsh_desktop/src/native/browse/browse_helpers.ts:117-120`, `clients/nsh_desktop/src/native/materials/glass_policy.ts:84-122`, `clients/nsh_desktop/src/native/settings/SettingsView.tsx:188`, `clients/nsh_desktop/src/native/account/AccountView.tsx`
- **What fails:**
  1. `app_overlays.tsx` hardcodes `bottom: 116` (playback error banner, `app-toast` at `zIndex: 45`) and `bottom: 104` (`MiniPlayer` at `zIndex: 22`, `OutputDevicesPopup` at `zIndex: 28`). With `BottomNavBar` (~64pt + bottom safe-area inset) + `FloatingDock` (76pt + 8pt gap = **~156–164pt** total bottom chrome), **toasts, error banners, MiniPlayer, and OutputDevicesPopup collide directly on top of `FloatingDock`**.
  2. `browseBottomClearance("expanded" | "rail")` returns `144` (`browse_helpers.ts:118`) — **16–28pt too short** once `BottomNavBar` lives at the bottom on desktop too, clipping the last row/card in Home, Search, Explore, Library, and CollectionDetail.
  3. `SettingsView.tsx` and `AccountView.tsx` scroll containers use `paddingBottom: 8–14` and were outside Wave 1's clearance pass.
  4. **Double-glass seam hazard:** `glass_policy.ts` has no `"BottomNav"` layer (`TopBar | Sidebar | Dock | Sheet | Queue | Popover`). Stacking two separate frosted-glass surfaces without a unified layout helper and tuned `BottomNav` tint/elevation causes a muddy seam and violates the max-2-glass-surfaces budget.

### R3. Personalization Is Disconnected End-to-End (P0)
- **Where:** `clients/nsh_desktop/src/ytmusic_live.ts:566-589`, `clients/nsh_desktop/src/api/browse.ts:750`, `clients/nsh_desktop/src/runtime/desktop_runtime.ts:184`, `clients/nsh_desktop/src/native/app_controller.ts:764-819`
- **What fails:**
  1. Even though `POST /auth/innertube` (`routes_store_auth.ts:307`) and `proxyInnertubeRequest` (`innertube_resolver.ts`) **already exist** with `Cookie` + `SAPISIDHASH` + `X-Goog-PageId` injection, `ytmusic_live.ts:572` and `browse.ts:750` still `fetch("https://music.youtube.com/youtubei/v1/...")` **anonymously**. After signing in as `Prit Kumar (@pritkmr)`, Home (`FEmusic_home`), Search, Up Next Radio (`next`), and Private Playlists (`VL...`) remain 100% unauthenticated!
  2. `loadLibrary()` never pulls YouTube Music Liked Songs (`FEmusic_liked_videos`) or Library Playlists (`FEmusic_liked_playlists`), and `toggleLike` only writes to local SQLite instead of syncing `like/like` & `like/removelike`.
  3. **Silent data loss on reload:** `renamePlaylist`, `removeFromPlaylist`, and `clearHistory` (`app_controller.ts:799-819`) only mutate in-memory Solid signals — never calling `runtime.store.renamePlaylist` / `removeFromPlaylist` / `clearHistory` (which already exist in `store_client.ts:504-553`!).

### R4. Signed-In `avatarUrl` Missing From Persistent Shell Chrome (P1)
- **Where:** `clients/nsh_desktop/src/native/shell/TopBar.tsx`, `BottomNavBar.tsx`, `SettingsSectionsLook.tsx`
- **What fails:** `avatarUrl` is only rendered in `AccountView.tsx` and `ChannelSwitcher.tsx`. Neither `TopBar` nor `BottomNavBar` nor Settings' Account summary card renders the live `avatarUrl` (`Prit Kumar`, `@pritkmr`).

### R5. Dynamic Background Artwork Pipeline Half-Wired + Duplicate Shader Component (P1)
- **Where:** `clients/nsh_desktop/NativeApp.tsx:63-73`, `clients/nsh_desktop/src/native/player/DynamicBackground.tsx`, `clients/nsh_desktop/src/native/materials/DynamicBackground.tsx`, `SettingsSectionsLook.tsx`
- **What fails:**
  1. `NativeApp.tsx:63-73` renders `materials/DynamicBackground.tsx` without passing `preset`, `artworkSeeds`, or `artworkBlendPct`, leaving 633 lines of `dynamic_background_model.ts` (presets + `extractArtworkSeedsFromRgb`) unused!
  2. `src/native/player/DynamicBackground.tsx` is a diverging duplicate using `KAWARP_WGSL` instead of delegating to `materials/DynamicBackground.tsx`.
  3. `SettingsSectionsLook.tsx` exposes intensity/speed/brightness/flat toggles, but no **Background Preset picker** or **Artwork Color Reactive** toggle.

### R6. Aeri / ArchiveTune / YouTube Music Parity Gaps & Hygiene (P1)
- **Search:** `music/get_search_suggestions` is allowlisted in `innertube_resolver.ts:40` but unused in `SearchView.tsx` (no live autocomplete suggestions or category filter pills).
- **Now Playing Stage:** Only has `Lyrics | Queue` tabs (missing `Related` / discovery tab); `VideoStage` (`StageMediaPane.tsx:152-175`) is a static thumbnail placeholder with no quick action to jump to `MusicVideoView`; no **Sleep Timer** anywhere.
- **Downloads stub:** `downloadTrack` (`app_controller.ts:821-839`) queues forever in memory with `"(requires preetd daemon)"`.
- **Repo hygiene:** Stray generated types directory `clients/nsh_desktop/src/native/browse/.nsh/` is sitting inside `src/`.

---

## 2. Frozen Cross-Worker Interface Contracts (Read Before Starting Wave 2)

To guarantee zero merge conflicts across all 6 parallel workers, honor these exact signatures:

1. **Bottom Chrome Layout Contract** (defined by **Worker 2** in `clients/nsh_desktop/src/native/shell/shell_helpers.ts`):
   ```ts
   export interface BottomChromeMetrics {
     readonly navHeight: number;       // 64 desktop floating pill / 60 compact + safeAreaBottom
     readonly navBottom: number;       // 12 desktop floating / 0 mobile edge-to-edge
     readonly dockHeight: number;      // 76 when activeTrack != null, else 0
     readonly dockBottom: number;      // navBottom + navHeight + 8 (clear gap above BottomNavBar)
     readonly overlayBottom: number;   // (hasActiveTrack ? dockBottom + dockHeight : navBottom + navHeight) + 12
     readonly scrollClearance: number; // overlayBottom + 16
     readonly zIndex: { readonly nav: number; readonly dock: number; readonly popup: number; readonly toast: number };
   }
   export function computeBottomChromeMetrics(input: {
     mode: string | null | undefined;
     hasActiveTrack: boolean;
     bottomInset?: number;
   }): BottomChromeMetrics;
   ```
2. **Glass Layer Contract** (extended by **Worker 2** in `clients/nsh_desktop/src/native/materials/glass_policy.ts`):
   - Add `"BottomNav"` to `GlassLayer` with subtle lower-opacity tint than `"Dock"` so stacked bottom chrome reads as one cohesive hierarchy (and respects matte/opaque fallback = zero blur).
3. **Artwork Palette Endpoint Contract** (defined by **Worker 3** in `tools/dev_media_bridge.ts`):
   - `GET /artwork/palette?url=<encoded>` -> `200 { ok: true, seeds: KawarpSeeds }` (SSRF-allowlisted to `lh3.googleusercontent.com`, `i.ytimg.com`, `*.ggpht.com`, `yt3.googleusercontent.com`; cached by URL; never blocks playback).
4. **Appearance Prefs Extension** (defined by **Worker 4** in `clients/nsh_desktop/src/native/settings/settings_model.ts`):
   - Optional fields with safe defaults: `backgroundPreset?: AnimatedBackgroundPreset` (`"aurora"`), `artworkColorReactive?: boolean` (`true`), `artworkBlendPct?: number` (`65`).

---

## 3. Wave 2 — 6 Parallel Helium Worker Plan (Ranked by User Impact)

All 6 workers own **100% disjoint files**. Do NOT touch files outside your worker's list. Respect all `AGENTS.md` invariants (zero raw hex literals, zero blur inside lists/rows, solid 100%-opacity `InkRamp` lyrics, zero `lit_chars`, zero secrets in logs/URLs, `bun` only).

---

### Worker 1 (`helium1`) — Impact #1 (P0): Authenticated Personalization, Remote Library/Like Sync & Live Search Suggestions

**Why first:** Signing in as `Prit Kumar (@pritkmr)` currently still serves anonymous Home shelves, never loads YouTube Music Liked Songs/Playlists, never syncs likes remotely, and loses playlist renames/removals on reload.

**Owned Files (Disjoint):**
- `tools/bridge/routes_store_auth.ts`
- `clients/nsh_desktop/src/ytmusic_live.ts`
- `clients/nsh_desktop/src/ytmusic_live.test.ts`
- `clients/nsh_desktop/src/api/browse.ts`
- `clients/nsh_desktop/src/api/browse.test.ts`
- `clients/nsh_desktop/src/api/catalog.ts`
- `clients/nsh_desktop/src/api/catalog.test.ts`
- `clients/nsh_desktop/src/runtime/desktop_runtime.ts`
- `clients/nsh_desktop/src/runtime/desktop_runtime.test.ts`
- `clients/nsh_desktop/src/runtime/store_client.ts`
- `clients/nsh_desktop/src/runtime/store_client.test.ts`
- `clients/nsh_desktop/src/native/app_controller.ts`

**Concrete Deliverables:**
1. **Route InnerTube through `POST /auth/innertube` when signed in:** Add an optional `innerTubeTransport` injection to `ytmusic_live.ts` (`postInnerTube`) and `api/browse.ts` (`fetchCollectionDetail`). Wire `desktop_runtime.ts` so whenever `auth.status().mode === "authenticated"`, `browse`, `next`, `search`, `music/get_search_suggestions`, and `like/*` proxy via `POST /auth/innertube` (falling back gracefully to anonymous fetch on anonymous mode or 401 expiry).
2. **Real Personalized Home & Library Sync:**
   - Fetch `FEmusic_home` with authenticated context so Quick Picks, Listen Again, and Mixed For You reflect Prit's real YouTube Music account (refresh automatically on account switch or session capture).
   - Add `fetchLikedSongs()` (`FEmusic_liked_videos`) and `fetchLibraryPlaylists()` (`FEmusic_liked_playlists`) to `catalog.ts` and merge with local SQLite records in `app_controller.ts` (tagged with `source: "youtube" | "local"`).
   - Sync `toggleLike` remotely via `like/like` / `like/removelike` when signed in (optimistic UI + rollback on failure, keeping local SQLite in sync).
3. **Fix Silent State Loss in `app_controller.ts`:** Wire `renamePlaylist`, `removeFromPlaylist`, and `clearHistory` to `runtime.store.renamePlaylist` / `removeFromPlaylist` / `clearHistory` with optimistic rollback + error toast.
4. **Live Search Suggestions & Artwork Palette Signal:** Expose `fetchSearchSuggestions(query)` (debounced 180ms via `music/get_search_suggestions`) and `artworkSeeds` signal (fetched from `GET /artwork/palette?url=...` on track change, cached in-memory by `artworkUrl`, fallback to `null`) on `AppController`.

**Acceptance Criteria:**
- Signed-in `fetchHome` calls `POST /auth/innertube` with `endpoint: "browse"`, `body: { browseId: "FEmusic_home" }`; anonymous mode never hits `/auth/innertube`.
- `renamePlaylist`, `removeFromPlaylist`, and `clearHistory` persist across simulated reload in unit tests.
- Zero cookies, `SAPISID`, or auth headers ever leak into client logs or thrown errors.

**Verification Commands:**
```bash
cd /Users/aashishpandey/Desktop/coding/Geet/clients/nsh_desktop && bun test src/ytmusic_live.test.ts src/api/browse.test.ts src/api/catalog.test.ts src/runtime/desktop_runtime.test.ts src/runtime/store_client.test.ts
cd /Users/aashishpandey/Desktop/coding/Geet && bun test tools/check_secrets_guard.test.ts
```

---

### Worker 2 (`helium9`) — Impact #2 (P0): Unified Bottom Chrome Ergonomics (`BottomNavBar` + `FloatingDock` + Overlay Stacking + Live Avatar)

**Why second:** Moving navigation to the bottom on desktop + mobile is the #1 user-requested layout change, and right now `app_overlays.tsx`, `FloatingDock.tsx`, and `browseBottomClearance` collide visually and lack the user's real `avatarUrl`.

**Owned Files (Disjoint):**
- `clients/nsh_desktop/src/native/shell/shell_helpers.ts`
- `clients/nsh_desktop/src/native/shell/shell_helpers.test.ts`
- `clients/nsh_desktop/src/native/materials/glass_policy.ts`
- `clients/nsh_desktop/src/native/materials/glass_policy.test.ts`
- `clients/nsh_desktop/src/native/shell/BottomNavBar.tsx`
- `clients/nsh_desktop/src/native/shell/TopBar.tsx`
- `clients/nsh_desktop/src/native/shell/FloatingDock.tsx`
- `clients/nsh_desktop/src/native/app_overlays.tsx`
- `clients/nsh_desktop/src/native/browse/browse_helpers.ts`
- `clients/nsh_desktop/src/native/browse/browse_helpers.test.ts`
- `clients/nsh_desktop/src/native/chrome_contract.test.ts`
- `clients/nsh_desktop/NativeApp.tsx`
- *(Delete stray generated directory)* `clients/nsh_desktop/src/native/browse/.nsh/`

**Concrete Deliverables:**
1. **Single-Source Bottom Chrome Geometry:** Implement `computeBottomChromeMetrics` in `shell_helpers.ts` and wire it into `BottomNavBar.tsx`, `FloatingDock.tsx`, `app_overlays.tsx`, and `browseBottomClearance` (`browse_helpers.ts`).
   - Guarantee strict vertical stacking: `BottomNavBar` (z=35) at bottom -> 8pt breathing gap -> `FloatingDock` (z=30) above it -> 12pt gap -> `MiniPlayer` / `OutputDevicesPopup` (z=38) / error banner / `app-toast` (z=45).
   - Desktop (`expanded`/`rail`): centered floating pill `BottomNavBar` (`maxWidth: 560`, radius `24`, `bottom: 12`); Compact/mobile: edge-to-edge bottom tab bar respecting `safeArea.bottom` inset with 44pt+ touch targets.
2. **Cohesive Frosted Glass without Double-Seam Mud:** Add `"BottomNav"` layer to `glass_policy.ts` with crisp 1px top/perimeter hairline border and slightly higher foundation opacity than `Dock`, honoring matte/opaque fallback (`frostActive === false` -> zero blur).
3. **Live `avatarUrl` in Shell Chrome:** Add a 32×32 circular avatar button (44×44 hit target) to `TopBar.tsx` (and optional compact indicator in `BottomNavBar.tsx`) displaying the signed-in `avatarUrl` with clean initials fallback + signed-in dot; tapping opens `AccountView`.
4. **Wire `NativeApp.tsx`:** Pass `avatarUrl` / `accountLabel` to `TopBar` & `BottomNavBar`, pass `bottomChrome` metrics to `FloatingDock` & `AppOverlays`, and forward `preset`, `artworkSeeds`, and `artworkBlendPct` into `<DynamicBackground>`. Remove stray `src/native/browse/.nsh/`.

**Acceptance Criteria:**
- Zero vertical overlap between `BottomNavBar`, `FloatingDock`, `MiniPlayer`, `OutputDevicesPopup`, error banner, and `app-toast` across `compact`, `rail`, and `expanded` widths (verified by unit assertions in `shell_helpers.test.ts` & `chrome_contract.test.ts`).
- `browseBottomClearance` >= `computeBottomChromeMetrics({ mode, hasActiveTrack: true }).scrollClearance` for all layout modes.
- `TopBar` renders `<Image src={avatarUrl}>` when authenticated and falls back cleanly to initials when anonymous or image fails.
- Zero raw hex colors (`check_no_raw_hex.test.ts` passes).

**Verification Commands:**
```bash
cd /Users/aashishpandey/Desktop/coding/Geet/clients/nsh_desktop && bun test src/native/shell/shell_helpers.test.ts src/native/materials/glass_policy.test.ts src/native/browse/browse_helpers.test.ts src/native/chrome_contract.test.ts
cd /Users/aashishpandey/Desktop/coding/Geet && bun test tools/check_no_raw_hex.test.ts tools/check_nsh_desktop.test.ts
```

---

### Worker 3 (`helium8`) — Impact #3 (P0): Instant Seeking, True Gapless `mpv`, Quality/Cookie Wiring & Artwork Palette Endpoint

**Why third:** Right now scrubbing forward in a `yt-dlp-pipe` track stalls/fails, tracks have a 1–3s silence gap between songs, quality settings are ignored, and artwork color extraction has no backend pixel sampler.

**Owned Files (Disjoint):**
- `tools/bridge/mpv_engine.ts`
- `tools/bridge/mpv_engine.test.ts`
- `tools/bridge/stream_proxy.ts`
- `tools/bridge/stream_proxy.test.ts`
- `tools/bridge/innertube_resolver.ts`
- `tools/bridge/innertube_resolver.test.ts`
- `tools/bridge/playback_state.ts`
- `tools/bridge/playback_state.test.ts`
- `tools/dev_media_bridge.ts`

**Concrete Deliverables:**
1. **Seekable Progressive Buffer (Fix Stalled Forward/Backward Scrubbing):**
   - Replace unseekable `yt-dlp -o - | mpv -` with a bounded seekable temp buffer (`preet-buf-<videoId>-<gen>.part` in `tmpdir()`, cleaned up on track stop/exit/SIGINT) served through `stream_proxy.ts` with `Accept-Ranges: bytes` + growing-file `206 Partial Content` wait-on-EOF while download is in progress, OR immediate seek-restart fallback when seeking past buffered bytes.
   - Verify `seekToPosition` works cleanly both backward AND forward while playing and while paused, and updates `time-pos` accurately.
2. **True Gapless Playback + Real Quality Selection:**
   - Prebuffer the next queued track (when `queueNextUrl` / `nextVideoId` is set) and send `["loadfile", localNextUrl, "append-play"]` to the existing warm `mpv` IPC socket instead of cold-spawning `mpv` per track. Keep cold-spawn fallback only if `mpv` exited.
   - Map `state.audioQuality` (`low` / `medium` / `high` / `lossless`) to concrete format selectors (and InnerTube `itag` preference order) instead of hardcoding `bestaudio[ext=m4a]/bestaudio`.
   - Respect `anonymousOnly` strictly; when authenticated and not `anonymousOnly`, pass a short-lived ephemeral Netscape cookie file (mode `0600`, unlinked immediately after exit) or native InnerTube headers so Premium 256kbps & age-gated tracks work without leaking secrets to argv/logs.
3. **SSRF-Safe Artwork Palette Endpoint (`GET /artwork/palette?url=...`) in `dev_media_bridge.ts`:**
   - Allowlist only YouTube/Google artwork hosts (`lh3.googleusercontent.com`, `i.ytimg.com`, `*.ggpht.com`, `yt3.googleusercontent.com`), cap response size (2 MiB), downsample pixels (e.g., via `ffmpeg` single-frame `rawvideo rgb24 32x32` or pure PNG/JPEG fast sampler), compute 4 vibrant hue-quadrant `KawarpSeeds`, and LRU-cache up to 128 URLs.
4. **Native-Path Flag (`PREET_STREAM_MODE=native|ytdlp-buffer`):** Isolate the `yt-dlp` buffer path cleanly behind a strategy switch so removing `yt-dlp` once QuickJS-NG n-sig/PO-token lands in `innertube_resolver.ts` is a 1-line flip.

**Acceptance Criteria:**
- Forward and backward `seekToPosition` succeed in `mpv_engine.test.ts` without stalling or leaking orphan child processes/temp `.part` files.
- `/artwork/palette` rejects non-allowlisted hosts (`400`) and private IPs (SSRF test), returns valid `KawarpSeeds` hex/RGB tuples on valid artwork, and caches hits.
- Zero cookie values or signed URLs appear in `mpv_engine` / `dev_media_bridge` logs or argv.

**Verification Commands:**
```bash
cd /Users/aashishpandey/Desktop/coding/Geet && bun test tools/bridge/mpv_engine.test.ts tools/bridge/stream_proxy.test.ts tools/bridge/innertube_resolver.test.ts tools/bridge/playback_state.test.ts tools/bridge/security.test.ts tools/bridge_security.test.ts
```

---

### Worker 4 (`helium7`) — Impact #4 (P1): Artwork-Reactive Dynamic Background, Unified Kawarp Shader & Now Playing Stage Parity

**Why fourth:** Preet's visual signature is its ultra-polished frosted glass over a calm, artwork-reactive `Kawarp` ambient background. Unifying the duplicate `DynamicBackground` components and exposing presets + artwork color reactivity turns Preet from static-themed into an Aeri/Apple-Music-class visual experience.

**Owned Files (Disjoint):**
- `clients/nsh_desktop/src/native/materials/DynamicBackground.tsx`
- `clients/nsh_desktop/src/native/materials/dynamic_background_model.ts`
- `clients/nsh_desktop/src/native/materials/dynamic_background_model.test.ts`
- `clients/nsh_desktop/src/native/player/DynamicBackground.tsx`
- `clients/nsh_desktop/src/native/player/NowPlayingStage.tsx`
- `clients/nsh_desktop/src/native/player/StageMediaPane.tsx`
- `clients/nsh_desktop/src/native/settings/SettingsSectionsLook.tsx`
- `clients/nsh_desktop/src/native/settings/settings_model.ts`
- `clients/nsh_desktop/src/native/settings/settings_model.test.ts`
- `clients/nsh_desktop/src/native/settings/SettingsView.tsx`

**Concrete Deliverables:**
1. **Unify `DynamicBackground` + Smooth Artwork Color Transitions:**
   - Replace the duplicate shader implementation in `player/DynamicBackground.tsx` with a thin adapter delegating to `materials/DynamicBackground.tsx` (`surface="immersive"`), eliminating shader drift and double GPU work.
   - Add smooth seed interpolation (lerping current `KawarpSeeds` toward new `artworkSeeds` over ~600ms with reduced-motion instant snap) inside `dynamic_background_model.ts` / `DynamicBackground.tsx`, with automatic luminance clamping so text contrast over glass stays >= 4.5:1 across all themes.
2. **Expose Background Presets & Artwork Reactivity in Settings:**
   - Add `backgroundPreset` (`aurora`, `mesh`, `vinyl`, `pulse`, `static`), `artworkColorReactive`, and `artworkBlendPct` to `settings_model.ts` and add clean controls in `SettingsSectionsLook.tsx`.
   - Render real `avatarUrl` in the Settings Account summary card (`SettingsSectionsLook.tsx`).
   - Fix `SettingsView.tsx` bottom scroll clearance (use >= 180pt or `computeBottomChromeMetrics`) so the last setting card is never clipped behind `FloatingDock` + `BottomNavBar`.
3. **Now Playing Stage Aeri/YTM Parity:**
   - Add a third **`Related`** tab alongside `Lyrics` and `Queue` in `NowPlayingStage.tsx` (displaying related/similar tracks with 1-tap Play / Play Next; zero blur inside list rows).
   - Upgrade `StageMediaPane.tsx` `VideoStage` with a crisp 16:9 preview card + `Open Full Video` CTA jumping to `MusicVideoView`, plus a 44pt quick-action pill row (Like, Start Radio, Add to Queue) below track metadata.

**Acceptance Criteria:**
- Only ONE WGSL shader pipeline (`materials/DynamicBackground.tsx`) runs across Shell and Now Playing Stage; `player/DynamicBackground.tsx` has zero duplicate `<Shader>` code.
- Reduced-motion / matte themes / `flatBackground` disable shader animation cleanly (verified in `dynamic_background_model.test.ts`).
- Zero raw hex literals, zero opacity-faded lyrics, zero blur in Related/Queue rows.

**Verification Commands:**
```bash
cd /Users/aashishpandey/Desktop/coding/Geet/clients/nsh_desktop && bun test src/native/materials/dynamic_background_model.test.ts src/native/settings/settings_model.test.ts src/native/player/stage_media.test.ts src/native/panels_contract.test.ts
cd /Users/aashishpandey/Desktop/coding/Geet && bun test tools/check_no_raw_hex.test.ts
```

---

### Worker 5 (`helium5`) — Impact #5 (P1): Search Suggestions & Category Filters, Sleep Timer, Library/Account Polish & Command Palette Power Actions

**Why fifth:** High-frequency daily listening ergonomics — live search autocomplete, filtering search results by Songs/Albums/Artists/Playlists, Sleep Timer, honest Library/Account status, and bottom-bar clearance on remaining views.

**Owned Files (Disjoint):**
- `clients/nsh_desktop/src/native/browse/SearchView.tsx`
- `clients/nsh_desktop/src/native/browse/CollectionDetailView.tsx`
- `clients/nsh_desktop/src/native/library/LibraryView.tsx`
- `clients/nsh_desktop/src/native/library/library_model.ts`
- `clients/nsh_desktop/src/native/library/library_model.test.ts`
- `clients/nsh_desktop/src/native/account/AccountView.tsx`
- `clients/nsh_desktop/src/native/palette/CommandPalette.tsx`
- `clients/nsh_desktop/src/native/palette/palette_model.ts`
- `clients/nsh_desktop/src/native/palette/palette_model.test.ts`
- `clients/nsh_desktop/src/native/settings/SettingsSectionsAudio.tsx`

**Concrete Deliverables:**
1. **Search Suggestions + Category Filter Pills (`SearchView.tsx`):**
   - Render live autocomplete suggestion chips while typing (consuming optional `suggestions?: readonly string[]` prop from Worker 1, with keyboard/tap submit) and recent-search pills with one-tap clear.
   - Add `All | Songs | Videos | Albums | Artists | Playlists` filter pills above results (client-side instant filtering over returned buckets, zero layout shift, 44pt targets).
2. **Sleep Timer & Audio Quick Status (`SettingsSectionsAudio.tsx` + `CommandPalette.tsx`):**
   - Add a **Sleep Timer** control (`Off | 15m | 30m | 45m | 60m | End of track`) with live remaining countdown pill in `SettingsSectionsAudio.tsx` and quick commands in `palette_model.ts` / `CommandPalette.tsx` (`Sleep Timer`, `Start Track Radio`, `Toggle Lyrics`, `Sync Account`, `Switch Theme`).
3. **Library & Collection Polish (`LibraryView.tsx`, `CollectionDetailView.tsx`):**
   - Show subtle `YouTube Music` vs `Local` source filter chips in `LibraryView` (songs/playlists), add inline playlist rename/delete confirmation dialog, and replace the misleading fake-queued download message with an honest status badge + clear retry/remove actions.
   - Verify `CollectionDetailView.tsx` `Start Radio`, `Shuffle`, `Play All`, and multi-select batch bar clear the bottom chrome cleanly on both desktop and compact widths.
4. **Account View Polish (`AccountView.tsx`):**
   - Fix bottom scroll clearance (>= 180pt) so sign-out & channel switcher never clip behind `BottomNavBar` + `FloatingDock`.
   - Show active session source badge (e.g. `macOS WebKit Auto-Sync`, `Cookie Import`, `OAuth`) and a one-tap **`Re-sync Session`** button.

**Acceptance Criteria:**
- `SearchView` filters results cleanly by category without flicker or layout shift, and handles empty/error suggestions gracefully.
- `palette_model.test.ts` and `library_model.test.ts` cover Sleep Timer commands, source filtering, and playlist rename/delete edge cases.
- Zero raw hex literals and zero blur inside virtual lists / track rows.

**Verification Commands:**
```bash
cd /Users/aashishpandey/Desktop/coding/Geet/clients/nsh_desktop && bun test src/native/library/library_model.test.ts src/native/palette/palette_model.test.ts src/native/account/account_model.test.ts
cd /Users/aashishpandey/Desktop/coding/Geet && bun test tools/check_no_raw_hex.test.ts
```

---

### Worker 6 (`helium3`) — Impact #6 (P1): Vajra Wave 2 — In-Place Account Edit, Per-Account QR Export, Undoable Delete & Backup Hygiene

**Why sixth:** Following Wave 1's UX polish (#9–#15: copy-on-tap, keyboard nav, countdown urgency, group filter chips, biometrics), the biggest remaining real-world authenticator gaps in Vajra are editing an existing account without re-importing, safely exporting a single account via QR, protecting against accidental deletion, and knowing when your vault was last backed up.

**Owned Files (100% in `/Users/aashishpandey/vajra`, disjoint from Preet):**
- `/Users/aashishpandey/vajra/App.tsx`
- `/Users/aashishpandey/vajra/src/screens/ImportExport.tsx`
- `/Users/aashishpandey/vajra/src/screens/Settings.tsx`
- `/Users/aashishpandey/vajra/src/screens/SyncDevices.tsx`
- `/Users/aashishpandey/vajra/App.test.tsx`
- `/Users/aashishpandey/vajra/VaultFlows.test.tsx`

**Concrete Deliverables:**
1. **In-Place Account Edit Sheet (`App.tsx`):**
   - From the card `⋯` overflow menu (added in Wave 1 #12), open an `Edit Account` sheet allowing edits to `issuer`, `account` label, `group/tags`, and `pinned` state without exposing or mutating the raw TOTP/HOTP secret.
2. **Per-Account `otpauth://` QR Transfer Modal (`App.tsx`):**
   - From `⋯` -> `Show transfer QR`, require explicit confirmation (and toggle `bridge.privacy.setSecureScreen(true)` while open), render the single-account QR using `QrDisplay` + `VajraTools.qrSvg`, and clear from memory on dismiss.
3. **Undoable Delete (5s Grace Window) + Duplicate-Safe Import Preview (`App.tsx`, `ImportExport.tsx`):**
   - Deleting an account shows an `Undo` action toast for 5 seconds before permanent purge (or restores cleanly on click).
   - Before committing multi-account imports (Aegis/Ente/Bitwarden/2FAS/`otpauth-migration://`), display a concise summary (`N new · M duplicates skipped`) so users never accidentally double-import their vault.
4. **Vault Sort Order & Backup Hygiene (`App.tsx`, `Settings.tsx`, `ImportExport.tsx`):**
   - Add persisted sort order selector (`Pinned + A–Z`, `Recently Added`, `Issuer`).
   - Record `lastBackupAtMs` on successful encrypted export and show a quiet backup health badge in `Settings` & `ImportExport` (e.g. `Backed up 3d ago` vs `No encrypted backup yet`).
5. **Sync Pairing Polish (`SyncDevices.tsx`):**
   - Show explicit pairing QR expiry countdown and a sensitive-clipboard `Copy pairing link` action (auto-clearing per clipboard timer setting).

**Acceptance Criteria:**
- Editing issuer/label/tags preserves the exact underlying OTP code (verified in `VaultFlows.test.tsx`).
- Undo delete restores the account within the grace window; transfer QR enables secure screen and never logs secrets/URIs.
- Duplicate import detection skips already-present `(issuer, account, secret)` entries and reports accurate counts.

**Verification Commands:**
```bash
cd /Users/aashishpandey/vajra && bun test App.test.tsx VaultFlows.test.tsx
cd /Users/aashishpandey/vajra && cargo gc test --workspace
```

---

## 4. Parallel DeepSeek Leaf Swarm (`opencode/deepseek-v4.1-flash-free#high`, 8 Disjoint Leaf Tasks)

Run these 8 isolated leaf workers in parallel alongside the 6 Helium ACP lanes via native Code Mode `agent()`. **Zero file overlap** with any Helium lane; leaf workers own ONLY isolated tests, pure model edge-case coverage, and static guardrails (never shared contracts or core architecture).

| Leaf | Owned Files (100% Disjoint) | Concrete Deliverables | Verification Command |
|---|---|---|---|
| **D1 — Lyrics & Devanagari Safety** | `clients/nsh_desktop/src/api/lyrics.ts`, `clients/nsh_desktop/src/api/lyrics.test.ts` | Harden LRCLIB/BetterLyrics fallback, add Devanagari/Indic grapheme-safe whole-word (`active_word`/`lit_words`, zero `lit_chars`) & sync-offset clamp tests. | `cd clients/nsh_desktop && bun test src/api/lyrics.test.ts` |
| **D2 — Platform Insets & Breakpoints** | `clients/nsh_desktop/src/native/platform/material_and_insets.test.ts`, `platform_core.test.ts`, `back_and_adapter.test.ts` | Add bottom-nav safe-area (iOS/Android API 28+ gesture bar), keyboard avoidance, and desktop/compact breakpoint matrix tests. | `cd clients/nsh_desktop && bun test src/native/platform/` |
| **D3 — Shortcuts, MiniPlayer & Audio Helpers** | `clients/nsh_desktop/src/native/shell/shortcuts.test.ts`, `src/native/player/mini_player.test.ts`, `output_devices.test.ts`, `player_helpers.test.ts` | Lock Wave 1 global shortcut map (`⌘K`, lyrics, stage, like), `100%` unity detent / `0–200%` boost math, and output-device fallback tests. | `cd clients/nsh_desktop && bun test src/native/shell/shortcuts.test.ts src/native/player/mini_player.test.ts src/native/player/output_devices.test.ts src/native/player/player_helpers.test.ts` |
| **D4 — Theme Contrast & Kawarp Shader Contracts** | `clients/nsh_desktop/src/native/materials/themes_catalog.test.ts`, `src/kawarp_shader.test.ts` | Assert >= 4.5:1 solid 100%-opacity `InkRamp` worst-case contrast across every theme in `THEMES_CATALOG`, matte-theme zero-blur invariant, and WGSL uniform bounds. | `cd clients/nsh_desktop && bun test src/native/materials/themes_catalog.test.ts src/kawarp_shader.test.ts` |
| **D5 — Rooms & Music Video Models** | `clients/nsh_desktop/src/native/rooms/rooms_model.test.ts`, `src/native/video/video_model.test.ts` | Add edge-case coverage for SponsorBlock labels, video quality cycling, unavailable-stream fallbacks, and Listen Together room state transitions. | `cd clients/nsh_desktop && bun test src/native/rooms/rooms_model.test.ts src/native/video/video_model.test.ts` |
| **D6 — Auth Client, Session Prefs & Progress Bus** | `clients/nsh_desktop/src/runtime/auth_client.test.ts`, `session_prefs.test.ts`, `progress_bus.test.ts`, `wave1_runtime.test.ts` | Verify HTTPS-only `avatarUrl` sanitization, Brand Account channel switching, seek/progress throttling, and zero secret leakage in error paths. | `cd clients/nsh_desktop && bun test src/runtime/auth_client.test.ts src/runtime/session_prefs.test.ts src/runtime/progress_bus.test.ts src/runtime/wave1_runtime.test.ts` |
| **D7 — Bridge Security, Cookie Parser & Local Store** | `tools/bridge/security.test.ts`, `tools/local_store.test.ts`, `tools/auth_vault.test.ts` | Expand malformed cookie/header fuzz cases, strict `127.0.0.1`/origin rejection, and SQLite playlist/history/download persistence & migration idempotency tests. | `bun test tools/bridge/security.test.ts tools/local_store.test.ts tools/auth_vault.test.ts` |
| **D8 — Static Anti-Slop & Policy Scanners** | `tools/check_no_raw_hex.test.ts`, `tools/check_secrets_guard.test.ts`, `tools/check_shared_tokens.test.ts`, `tools/check_nsh_desktop.test.ts` | Ensure new `BottomNavBar.tsx` & Wave 2 views are covered by zero-raw-hex, zero-blur-in-virtual-lists, zero-`lit_chars`, and zero-secrets-on-wire static checks. | `bun test tools/check_no_raw_hex.test.ts tools/check_secrets_guard.test.ts tools/check_shared_tokens.test.ts tools/check_nsh_desktop.test.ts` |

---

## 5. Integration Sequence & Final Verification Gate (Orchestrator)

Once all 6 workers complete Wave 2:
1. **Integration check (Helium main thread):** Verify the 4 frozen contracts connect cleanly (`computeBottomChromeMetrics`, `"BottomNav"` glass layer, `/artwork/palette`, and `artworkSeeds` / `searchSuggestions` props in `NativeApp.tsx`).
2. **Full automated verification suite:**
   ```bash
   cd /Users/aashishpandey/Desktop/coding/Geet/clients/nsh_desktop && bun test
   cd /Users/aashishpandey/Desktop/coding/Geet && bun test tools/bridge/ tools/check_no_raw_hex.test.ts tools/check_secrets_guard.test.ts tools/check_nsh_desktop.test.ts
   cd /Users/aashishpandey/vajra && bun test App.test.tsx VaultFlows.test.tsx
   ```
3. **Live desktop smoke test:** Launch Preet with `bun tools/launch_preet_desktop.ts` and verify:
   - `BottomNavBar` at bottom (desktop floating pill + compact mobile edge-to-edge), `FloatingDock` cleanly stacked above with zero overlap on toasts/popups/last list item.
   - Real `Prit Kumar` (`@pritkmr`) avatar in `TopBar`, personalized `FEmusic_home` shelves loaded via `/auth/innertube`.
   - Scrubbing forward & backward mid-track is instant; transitioning to next track is gapless; dynamic background shifts smoothly to match track artwork.

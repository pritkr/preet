# Preet — Full YouTube + YouTube Music Client Execution Plan

**Author:** Neon (Chief Architect) · **Scope:** NewPipe + Tubular + Piped + YTM parity with 100% personalized logged-in features · **Budget:** 6 Helium lanes + 24 DeepSeek leaves = **30 concurrent agents max**.

---

## 1. Codebase Audit: What Exists vs. What's Missing

| Domain | Already Built (Verified) | Gaps / Bugs to Fix & Wire |
|---|---|---|
| **Playback & Media** | `tools/bridge/mpv_engine.ts` (ytdlp-buffer + mpv IPC + EQ/speed/gapless), `stream_proxy.ts` (512 KiB Range proxy), `StageMediaPane.tsx`, `MiniPlayer.tsx` | **Live P0 bug:** `mpv exited with code 2` in `ytdlp-buffer` mode (seek `startMs=18770`, `.part` ext breaking `ffmpeg` muxer on `--download-sections`, zero-byte startup race before first byte, cookie-file race). Missing video/audio stream switching, PiP, background audio handoff. |
| **Subscriptions & Feed** | `model/artist_follow.ts`, InnerTube allowlist includes `subscription/subscribe` & `unsubscribe` | No `FEsubscriptions` feed parser, no NewPipe-style Channel Groups, no OPML import/export, no channel tabs (`Videos | Shorts | Live | Playlists | Community`), no new-upload notifications. |
| **Watch & Community** | `api/sponsorblock_ryd.ts` (SHA-256 k-anon SB + RYD client), `native/video/video_model.ts` & `MusicVideoView.tsx` (mode switch, skip banner, quality cycle) | No real InnerTube comments/replies/pinned/creator-heart, no chapter markers on timeline, no live SB auto-skip loop wired to transport, no clickable description timestamps/links, no pitch control. |
| **Auth & Personalization** | `innertube_resolver.ts` (SAPISIDHASH, `onBehalfOfUser`, allowlist), `routes_store_auth.ts`, `macos_webkit_cookies.ts`, `native/account/*` (SignIn/Brand switcher/Health) | `FEmusic_home`/`FEhistory`/`FEsubscriptions`/`WL`/`FEmusic_liked_videos`/`FEmusic_liked_playlists` not fully wired end-to-end; missing remote playlist CRUD, comment/like mutations, live avatar & Brand Account propagation across all feeds. |
| **Downloads & Privacy** | `tools/bridge/offline_downloads.ts` (quota, throttle, cancel), `model/offline_queue_model.ts`, `storage_manager.ts` | Audio-only today; missing multi-stream downloader (audio + video + VTT/SRT captions + ffmpeg mux), pause/resume/retry queue UI, opt-in Piped/Invidious proxy selector, DeArrow k-anon titles/thumbs, local-only/paused watch history. |
| **Discovery & Nav** | `api/browse.ts`, `native/browse/*` (`HomeView`, `BrowseExploreView`, `SearchView`), `native/shell/*` (`SidebarNav`, `BottomNavBar`, `shortcuts.ts`) | Sidebar only exposes `home` & `library`; missing Trending/Explore region+category switcher, Shorts vertical feed, Live badges/chat stub, Search type filters + sort order, full keyboard shortcut map. |

> **Architectural Boundary:** Keep `yt-dlp` fallback and opt-in Piped/Invidious privacy-proxy strictly inside `tools/bridge/` (dev/desktop bridge), never in `packages/` Blood core, preserving `check_no_excluded.ts` and Blood core's direct-InnerTube invariant.

---

## 2. Live P0 Root Cause: `mpv failed code=2` in `ytdlp-buffer` Mode

In `tools/bridge/mpv_engine.ts`:
1. **`.part` + `--download-sections` muxer crash (L148, L207):** `buildProgressiveBufferPath` emits `preet-buf-<id>-<gen>.part`. On seek (`startMs=18770`), `buildYtdlpArgs` passes `--download-sections *18.770-inf`, invoking `ffmpeg`, which fails to infer a muxer format for `.part` and exits non-zero → `stream_proxy` closes with 0 bytes → `mpv` exits with `code=2`.
2. **Zero-byte startup race (L722–775):** `mpv` spawns immediately before `yt-dlp` writes initial header bytes (`moov`/EBML). If `yt-dlp` stalls or fails on auth cookies, `mpv` hits premature EOF (`code=2`).
3. **Fix:** Use container-typed extension (`.m4a`/`.webm`/`.mp4`), prefer `mpv --start=<sec>` over `--download-sections` when full-stream progressive buffering is active (or `--force-keyframes-at-cuts` + `-f matroska/mp4` only when section-downloading), **await first >=16 KiB or early `yt-dlp` exit** before spawning `mpv`, validate cookie file readability & retry anonymous on 403/auth-format miss, and fall back to `quality=medium`/direct Range proxy if `high` selector fails.

---

## 3. Disjoint-File Execution Lanes (6 Helium Workers + 24 DeepSeek Leaves)

### Shared Integration Files (Orchestrator-Only — NEVER edited by workers)
- `tools/dev_media_bridge.ts` (mount new route modules from Lanes 2, 3, 5)
- `clients/nsh_desktop/src/model/v1_contracts.ts` & `clients/nsh_desktop/src/native/v1_props.ts` (additive types)
- `clients/nsh_desktop/src/native/app_controller.ts` & `clients/nsh_desktop/src/native/NativeApp.tsx` (wire views/controllers)

---

### Lane 1 — `helium3`: Playback & Media Engine Bug Fix + Video/PiP (1 Helium + 4 DeepSeek)
- **Owned Files:** `tools/bridge/mpv_engine.ts`, `stream_proxy.ts`, `playback_state.ts` (+ tests); `clients/nsh_desktop/src/runtime/playback_controller.ts`, `media_service.ts` (+ tests); `clients/nsh_desktop/src/native/player/StageMediaPane.tsx`, `stage_media.ts`, `MiniPlayer.tsx`, `mini_player.ts`.
- **Helium Core:** Fix `mpv code=2` (container ext, wait-for-first-byte gate, seek without broken `ffmpeg .part`, cookie fallback, `quality=high` selector fallback), add video+audio stream switching (`mpv` window/embed or audio-only seamless handoff preserving `positionMs`), background audio continuation on minimize/close.
- **DeepSeek Leaves (4):**
  1. Unit/regression tests in `mpv_engine.test.ts` covering `startMs=18770`, zero-byte/early-exit, cookie fallback, `quality=high`.
  2. `stream_proxy.test.ts` progressive-file wait-for-first-byte & clean abort tests.
  3. Audio-only vs Video quality selector UI (`144p..2160p` + `Audio Only`) in `StageMediaPane.tsx` + `stage_media.ts`.
  4. PiP floating/mini-player video-to-audio toggle in `MiniPlayer.tsx` + `mini_player.ts`.

### Lane 2 — `helium9`: NewPipe/Tubular Subscriptions, Feed & Channel Groups (1 Helium + 4 DeepSeek)
- **Owned Files:** `tools/bridge/routes_subscriptions.ts` (+ test); `clients/nsh_desktop/src/api/subscriptions.ts` (+ test); `clients/nsh_desktop/src/model/subscription_groups.ts` (+ test), `artist_follow.ts` (+ test); `clients/nsh_desktop/src/native/subscriptions/*` (new).
- **Helium Core:** Authenticated `FEsubscriptions` chronological feed fetcher + local fallback aggregator (RSS/channel browse when anonymous), remote `subscribe/unsubscribe` sync, Channel Group store (NewPipe-style custom feed groups + unread badges/notifications).
- **DeepSeek Leaves (4):**
  1. `opml_io.ts` + tests: NewPipe/YouTube Takeout OPML & JSON subscription import/export.
  2. `ChannelView.tsx`: Channel header + tabs (`Videos | Shorts | Live | Playlists | Community`).
  3. `SubscriptionsView.tsx` + `FeedGroupsBar.tsx`: chronological feed, group filter pills, unseen indicator.
  4. `subscription_groups.test.ts` + `routes_subscriptions.test.ts` fixture tests.

### Lane 3 — `helium8`: Piped/NewPipe Watch Experience & Community (1 Helium + 4 DeepSeek)
- **Owned Files:** `tools/bridge/routes_watch.ts` (+ test); `clients/nsh_desktop/src/api/comments.ts` (+ test), `sponsorblock_ryd.ts` (+ test); `clients/nsh_desktop/src/native/video/*`; `clients/nsh_desktop/src/native/player/TransportBar.tsx`.
- **Helium Core:** InnerTube `next` continuation parser for comments (top/newest, pinned badge, creator heart, reply threads) & video chapters; wire live SponsorBlock auto-skip loop + undo toast + RYD live counts into watch state; playback speed (`0.25×–3.0×`) + pitch-preserve toggle.
- **DeepSeek Leaves (4):**
  1. `CommentsPanel.tsx` + reply expansion + pinned/creator-heart badges (semantic tokens only).
  2. `ChaptersBar.tsx` + chapter markers & SponsorBlock colored segment overlay on `TransportBar.tsx`.
  3. `DescriptionSheet.tsx`: clickable `mm:ss` timestamp seek + safe external link sanitization.
  4. `comments.test.ts` + `sponsorblock_ryd.test.ts` + `video_model.test.ts` (category toggles, chapter seek).

### Lane 4 — `helium7`: Personalized Logged-In YouTube & Account Sync (1 Helium + 4 DeepSeek)
- **Owned Files:** `tools/bridge/innertube_resolver.ts` (+ test), `routes_store_auth.ts`, `macos_webkit_cookies.ts` (+ test); `clients/nsh_desktop/src/ytmusic_live.ts` (+ test); `clients/nsh_desktop/src/runtime/auth_client.ts` (+ test); `clients/nsh_desktop/src/native/account/*`.
- **Helium Core:** Extend `ALLOWED_INNERTUBE_ENDPOINTS` (`comment/create_comment`, `comment/perform_comment_action`, `browse/edit_playlist`, `history`); wire authenticated `FEmusic_home`, `FEhistory`, `FEmusic_liked_videos`, `FEmusic_liked_playlists`, Watch Later (`WL`); Brand Account `onBehalfOfUser` propagation across every signed call; live avatar + session health probe.
- **DeepSeek Leaves (4):**
  1. Authenticated shelf & library parsers in `ytmusic_live.ts` (personalized home, history, WL, liked).
  2. Remote playlist CRUD + like/comment mutation helpers + optimistic rollback in `auth_client.ts`.
  3. `AccountView.tsx`, `ChannelSwitcher.tsx`, `SessionHealth.tsx` live avatar/quota/cookie-health polish.
  4. `innertube_resolver.test.ts` + `auth_client.test.ts` (Brand Account header isolation, secret redaction).

### Lane 5 — `helium5`: Offline Downloads, Queue & Privacy Features (1 Helium + 4 DeepSeek)
- **Owned Files:** `tools/bridge/offline_downloads.ts` (+ test), `routes_downloads.ts` (+ test), `privacy_proxy.ts` (+ test); `clients/nsh_desktop/src/model/offline_queue_model.ts`, `storage_manager.ts` (+ tests); `clients/nsh_desktop/src/native/library/LibraryDownloadsTab.tsx`; `clients/nsh_desktop/src/native/settings/SettingsSectionsPrivacy.tsx`, `settings_model.ts` (+ test).
- **Helium Core:** Multi-stream NewPipe-style downloader (audio + video + VTT/SRT subtitles, ffmpeg muxing, pause/resume/retry persistent queue, atomic `.part` rename); opt-in Piped/Invidious privacy-proxy instance selector with health check & SSRF guard; k-anon SponsorBlock/DeArrow + Watch History pause / local-only mode.
- **DeepSeek Leaves (4):**
  1. `privacy_proxy.ts` + tests (Piped/Invidious instance list, HTTPS-only validation, DeArrow k-anon fetch).
  2. `LibraryDownloadsTab.tsx`: active/paused/failed queue, format/subtitle picker, storage quota bar & purge.
  3. `SettingsSectionsPrivacy.tsx` + `settings_model.ts`: privacy-proxy toggle, SB/DeArrow toggles, local-only history.
  4. `offline_downloads.test.ts` + `routes_downloads.test.ts` (pause/resume, subtitle sidecar, quota enforcement).

### Lane 6 — `helium1`: Discovery, Trending, Shorts, Live & Nav Polish (1 Helium + 4 DeepSeek)
- **Owned Files:** `clients/nsh_desktop/src/api/browse.ts` (+ test), `api/discovery.ts` (+ test); `clients/nsh_desktop/src/native/browse/*`; `clients/nsh_desktop/src/native/shell/*`.
- **Helium Core:** Unified Discovery & Search API: Trending/Explore region (`GL`) & category switcher, Shorts vertical feed toggle, Live stream badge + live-chat panel adapter, Search type filters (`All | Videos | Channels | Playlists | Songs | Albums | Live | Shorts`) + sort order (`Relevance | Upload date | View count | Rating`).
- **DeepSeek Leaves (4):**
  1. `api/discovery.ts` + tests: InnerTube search `params` encoder for all 8 filters × 4 sort orders + Trending parser.
  2. `SearchView.tsx` & `BrowseExploreView.tsx`: filter chips, sort dropdown, region/category picker, Live badges.
  3. `ShortsView.tsx`: vertical Shorts feed toggle (clean opt-in, zero blur in lists, keyboard `J/K` nav).
  4. `SidebarNav.tsx`, `BottomNavBar.tsx`, `shortcuts.ts`: add Subscriptions, Explore, Downloads, History routes + full shortcut map (`/`, `Space`, `J/K/L`, `M`, `F`, `C`, `<`/`>`).

---

## 4. Orchestrator Integration & Verification Gates

1. **Gate 0 (Lane 1 Fast-Track):** Merge & verify `mpv code=2` fix first with live smoke (`bun test tools/bridge/mpv_engine.test.ts tools/bridge/stream_proxy.test.ts`) so all other lanes test against working audio/video playback.
2. **Gate 1 (Parallel Build):** Run Lanes 2–6 concurrently (strictly disjoint files, zero edits to shared files).
3. **Gate 2 (Orchestrator Wiring):** Wire new routes into `tools/dev_media_bridge.ts`, extend `v1_contracts.ts`/`v1_props.ts`, connect controllers/tabs in `app_controller.ts` + `NativeApp.tsx`.
4. **Gate 3 (Full Verification):**
   - `bun test tools/bridge/ clients/nsh_desktop/src/`
   - `bun test tools/check_no_raw_hex.test.ts tools/check_secrets_guard.test.ts tools/check_no_excluded.test.ts`
   - Manual/live check: seek `startMs=18770` in `ytdlp-buffer`, logged-in `FEmusic_home` + `FEsubscriptions`, Brand Account switch, SB auto-skip, multi-stream download + subtitle mux, Search filter+sort.

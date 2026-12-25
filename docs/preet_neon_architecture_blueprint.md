# Preet Desktop — Neon Architecture Opening Position (Gate Draft)

> **Scope:** Read-only architectural blueprint for the next Preet macOS desktop release (`clients/nsh_desktop` + `tools/dev_media_bridge.ts` + `tools/bridge/*`). Prepared as Neon's opening position for the single-pass Astra × Neon consensus debate. Snapshot 2026-12-25. Line numbers/defects reflect the pre-bug-fix snapshot and must be re-verified at Wave 0.

## 1. Ground Truth: Top 10 Architecture & Reliability Defects

1. **Broken entrypoint hidden behind green unit tests (`clients/nsh_desktop/NativeApp.tsx`, 2,687 LOC).** `nsh check clients/nsh_desktop/NativeApp.tsx` failed with ~30 TS errors (stale `LibraryFolder` import, stale `"collection"` literal against `RouteId` in `src/model/player_model.ts`, missing `SAMPLE_LYRICS`/menu symbols, style/child mismatches in `NowPlayingOverlay`). `bun test` passes 431 tests on isolated modules, and `tools/check_nsh_desktop.ts` only runs regex/string checks — it never invokes `nsh check` or `nsh build`.
2. **16 unwired or dead modules (~7,000+ LOC) coexist with the monolith.** `NativeApp.tsx` did not import `src/runtime/{playback_controller,nav_store,progress_bus,session_prefs,transport,backend_port,http_bridge_adapter}.ts`, `HomeView`, `ExploreView`, `NowPlayingOverlay`, `ThemeQuickSwitcher`, or legacy `src/state.ts` (1,694 LOC), `src/fixtures.ts` (479), `src/ipc.ts` (227), `src/primitives.tsx` (471), `src/components/Chrome.tsx` (868).
3. **Four overlapping backend/transport abstractions create split-brain wiring.** (a) direct fetch/bridge calls in `src/live_media.ts` + `src/ytmusic_live.ts` + `src/api/browse.ts` (the only path `NativeApp.tsx` uses); (b) `PlaybackTransport` in `src/runtime/transport.ts` with stub `createPreetdTransportSkeleton`; (c) `MediaBackendPort` / `HttpBridgeAdapter`; (d) `PreetdClient` in `src/ipc.ts`.
4. **Conflicting queue identity & route models.** `player_model.ts` deduplicated/removed tracks by `videoId`; `playback_controller.ts` uses occurrence-scoped `entryId`. `RouteId` disagrees with `NavRoute` in `nav_store.ts` and `NativeApp.tsx`.
5. **Localhost bridge CSRF / unauthenticated `Origin: null` vulnerability.** `tools/dev_media_bridge.ts` permitted `origin === "null"` and any `http(s)://localhost|127.0.0.1` origin with no session bearer token. Any sandboxed iframe (`Origin: null`) or local dev page could invoke `POST /auth/innertube` (using stored YouTube cookies), `POST /auth/import`, `POST /play`, or read `/store/history`, `/store/likes`, `/store/settings`.
6. **Overly permissive stream URL allowlist on `/play` and `/prefetch`.** `validateStreamUrl` blocked loopback hosts but allowed arbitrary public `https://` URLs (SSRF / non-YouTube proxy surface), even though `tools/bridge/innertube_resolver.ts` already defines `isYouTubeHttpsUrl`.
7. **Duplicate Now Playing & Browse views + bloated subviews.** `NowPlayingStage.tsx` (423 LOC) and `NowPlayingOverlay.tsx` (237) overlap; `HomeView`/`ExploreView` sit unused while `NativeApp` renders browse inline; `CollectionDetailView` (887), `SettingsView` (818), `ThemeGalleryView` (778), `QueuePanel` (760), `AccountView` (729) mix layout, state, and business logic.
8. **Stale build artifacts & repo litter.** `.nsh/preet_app.js` stale; stray `.nsh/` dirs under `src/native/browse/.nsh/` and `src/native/shell/.nsh/`; unrelated file `docs/lnmu-result-data-research-2026-12-24.md`; `clients/nsh_bridge/` vs `clients/nsh_desktop/` with no clear boundary.
9. **False-green documentation.** `docs/phase_status.md` declared P0–P5 complete and `v0.1.0-alpha` ready; `docs/nsh_desktop_parity_consensus_plan.md` described a `<=320 LOC` `NativeApp.tsx` shell that did not exist in the working tree.
10. **Unclear `preetd` vs bridge story for desktop v1.** Blood `preetd` passes UDS codec tests, but NSH 0.10 desktop TSX has no native UDS client wired (`PREETD_IPC_NOT_WIRED_ERROR`).

## 2. Target Architecture for Next Release (v1 Desktop)

### 2.1 Chosen Runtime Topology: NSH Desktop UI → Local Loopback Media Service
**Decision:** For desktop v1, make the Bun local media service (`127.0.0.1:18923`, `tools/dev_media_bridge.ts` + `tools/bridge/*`) the single authoritative local backend, launched and supervised by `tools/launch_preet_desktop.ts`. Do **not** wire `preetd` into desktop v1. Keep `packages/daemon` isolated until NSH exposes a native UDS transport or `preetd` speaks the same local IPC contract.

**Justification:** the Bun bridge already works end-to-end (mpv IPC with ffplay fallback, 512 KiB bounded Range chunk proxy, SQLite WAL persistence, encrypted cookie vault, `bridgeEpochId`/`committedQueueRev`). Deleting the 3 unused transport wrappers (`src/ipc.ts`, `src/runtime/transport.ts`, `src/runtime/backend_port.ts` + `http_bridge_adapter.ts`) removes ~840 LOC of dead abstraction and dual truth. A future `preetd` swap becomes one `MediaServiceClient` implementation because UI state flows through `PlaybackController` and `NavStore`, never raw `fetch`.

### 2.2 Public Contracts & State Ownership
| Domain | Authoritative Owner | Storage / Wire | Public Interface |
|---|---|---|---|
| Playback engine & position | `tools/bridge/mpv_engine.ts` + `playback_state.ts` | In-memory + mpv IPC socket | `POST /play`, `/pause`, `/resume`, `/stop`, `/seek`, `/volume`, `GET /status`, `POST /prefetch`, `GET /health` |
| Queue & active occurrence | `src/runtime/playback_controller.ts` mirrored to `tools/local_store.ts` | `GET/PUT /store/queue` (`bridgeEpochId`, `committedQueueRev`) | `playNow`, `enqueueNext`, `enqueueEnd`, `moveEntry`, `removeEntry` (returns `QueueUndoToken`), `undoRemove`, `selectEntry`, `next`, `prev`, `setRepeat`, `toggleShuffle` |
| Catalog (Home, Search, Collection, Up Next) | `src/api/catalog.ts` (merged from `ytmusic_live.ts` + `api/browse.ts`) | Direct HTTPS when anonymous; `POST /auth/innertube` when signed-in | `fetchHome()`, `search()`, `fetchCollection()`, `fetchUpNext()`, `resolveStream()` |
| Lyrics | `src/api/lyrics.ts` | LRCLIB + YTM fallback; max-25 in-memory LRU | `fetchLyrics(track, signal)` → `{ source, synced, lines: { startMs, endMs, words: string[] }[] }` (whole words only; zero `lit_chars`) |
| Library, History, Settings | `tools/local_store.ts` (SQLite WAL) | `/store/likes`, `/store/playlists`, `/store/history`, `/store/settings` | `store_client.ts` |
| Account & Cookies | `tools/auth_vault.ts` + `tools/bridge/innertube_resolver.ts` | Encrypted vault on disk; cookies never leave bridge | `auth_client.ts`: `/auth/status`, `/auth/import`, `/auth/refresh`, `/auth/switch-channel`, `/auth/signout` |
| Navigation & UI chrome | `src/runtime/nav_store.ts` + `src/runtime/session_prefs.ts` | In-memory stack (depth ≤50) + `/store/settings` | `NavStore`: `push`, `replace`, `back`, `forward`, `patchActive` |

### 2.3 Domain Invariants & State Machines
1. **Occurrence-scoped Queue Identity:** every queue item is `{ entryId, track }`; duplicate `videoId`s are distinct; `activeEntryId` (not `videoId`/raw index) identifies the playing occurrence. Remove `videoId`-keyed queue helpers from `player_model.ts`.
2. **Epoch & Revision Fencing:** fresh `bridgeEpochId` per bridge process; every queue mutation increments `committedQueueRev`. If `/status` returns a new `bridgeEpochId`, re-hydrate `/store/queue` or re-push local queue instead of applying stale polls.
3. **Serialized Playback Operations (`opSeq`):** `play`, `next`, `prev`, `seek`, `selectEntry` increment a monotonic `opSeq` and abort in-flight resolve/prefetch via `AbortController`; late responses with `reqSeq !== opSeq` are dropped.
4. **Scrub vs Poll Isolation:** while `scrubbing === true`, `/status` polls update `durationMs`/`playing` but never overwrite `displayPosMs`; release commits ONE `POST /seek` with a 400 ms settle window.
5. **Shuffle & Repeat State Machine:** `repeat: "off" | "all" | "one"`; on natural end (`ended === true` once per `opSeq`): `one` restarts active `entryId` at 0 ms; `off` advances or stops; `all` wraps. Shuffle keeps a deterministic permutation of `entryId`s with `activeEntryId` pinned at cursor 0; toggling off restores canonical order without interrupting playback.
6. **Optimistic Mutations with Undo:** `removeEntry` mutates immediately, returns a 5-second `QueueUndoToken`, schedules debounced `PUT /store/queue`. Like/unlike updates optimistically and reverts with a toast on bridge error.
7. **Anonymous 1 MiB Stream Gate & Auth Expiry:** on `isOneMibGateError` or 403/login-required, transition `playbackError` to typed `auth_required` (single non-blocking Sign In banner; no infinite retry). If signed-in cookies expire (`health === "expired"`), fail closed to `anonymous` and clear in-memory session cookies.
8. **Crash Recovery:** SQLite WAL; launcher kills stale mpv children and removes orphan IPC sockets on SIGINT/SIGTERM/startup.

### 2.4 Security & Trust Boundaries
1. **Per-session Loopback Bearer Token:** launcher generates a 32-byte CSPRNG hex token, passes via `PREET_BRIDGE_TOKEN` to bridge and `nsh run`; bridge requires `Authorization: Bearer <token>` on all mutating routes and all `/auth/*` and `/store/*` routes; only `GET /health` unauthenticated returning `{ ok, backend }`.
2. **Reject `Origin: null` and tighten CORS:** only requests with no `Origin` header (native NSH client) + valid Host in `LOOPBACK_HOSTS` + valid bearer token; cross-origin browser requests get 403.
3. **Strict Stream URL Allowlist:** `validateStreamUrl` limited to HTTPS + YouTube/googlevideo media hosts, blocking private IPs, credentials, control chars.
4. **Zero Secrets to Renderer/Logs:** cookies, `SAPISID`, Authorization headers, signed stream query params (`sig`, `s`, `n`, `pot`) never leave bridge; stripped before logging via `redactUrl`/`redactErrorText`/`redactAuthError`; never in `/auth/status` or UI state.
5. **Fail-Closed Auth:** never fall back to unverified cookies or silent plaintext storage if vault decryption fails; return `{ mode: "anonymous", health: "error" }` requiring explicit re-import.

### 2.5 Module Boundaries & File Targets
| Action | Files | Target |
|---|---|---|
| Shrink to thin shell | `NativeApp.tsx` (2,687 → ≤300 LOC) | Window setup, theme provider, controller/nav bindings, route switch, dock, modals/toasts; zero inline browse/queue/playback logic |
| Keep & wire | `src/runtime/{playback_controller,nav_store,progress_bus,session_prefs,store_client,auth_client}.ts` | Single runtime layer + one `MediaServiceClient` (`src/runtime/media_service.ts`) |
| Consolidate API | `src/live_media.ts` + `src/ytmusic_live.ts` + `src/api/browse.ts` → `src/runtime/media_service.ts` + `src/api/catalog.ts` + `src/api/lyrics.ts` | Eliminate 3-way split / duplicate `YtMusicTrack` conversions |
| Delete dead/duplicate | `src/state.ts`, `src/fixtures.ts`, `src/ipc.ts`, `src/primitives.tsx`, `src/components/Chrome.tsx`, `src/runtime/transport.ts`, `backend_port.ts`, `http_bridge_adapter.ts`, `NowPlayingOverlay.tsx` (folded into stage), stray `.nsh/`, `docs/lnmu-result-data-research-2026-12-24.md` | ~4,600+ LOC deleted |
| Unify & trim views | `CollectionDetailView` (887→≤350), `SettingsView` (818→≤350), `ThemeGalleryView` (778→≤300), `QueuePanel` (760→≤350), `AccountView` (729→≤350) | Pure props/callbacks; zero embedded state machines |
| Keep isolated | `packages/*` (`preetd`), `clients/nsh_bridge/` | No v1 desktop edits; mark archived/experimental |

## 3. Gated Execution Plan (6 Waves, Disjoint File Ownership)
**Testing discipline ("keep excessive testing low"):** every wave runs the same 3 mandatory gates: (1) `nsh check clients/nsh_desktop/NativeApp.tsx`, (2) `nsh build clients/nsh_desktop/NativeApp.tsx`, (3) one real app launch + 2-minute manual smoke via `bun tools/launch_preet_desktop.ts`. No new unit-test matrices. Keep only high-value behavioral tests (`playback_controller.test.ts`, `nav_store.test.ts`, `tools/bridge/playback_state.test.ts`, `tools/auth_vault.test.ts`, `tools/local_store.test.ts`) and prune tests for deleted legacy modules.

- **Wave 0 — Stop-Ship Typecheck, Guard Honesty & Bridge Security (hours 0–12).** Own: `tools/check_nsh_desktop.ts`, `tools/dev_media_bridge.ts`, `tools/launch_preet_desktop.ts`, `docs/phase_status.md`, `NativeApp.tsx` (compile fixes only). Delete stray `src/native/*/.nsh/` + unrelated docs file. Fix all `nsh check` errors; make `check_nsh_desktop.ts` actually run `nsh check`/fail on error; add `PREET_BRIDGE_TOKEN` bearer auth, reject `Origin: null`; restrict `validateStreamUrl`; mark phase status honestly. Exit: `nsh check` 0 errors, `nsh build` succeeds, unauthenticated/Origin-null requests rejected, app launches.
- **Wave 1 — Single Runtime Spine & Dead-Code Purge (hours 12–36).** Own: `src/runtime/*`, `src/model/player_model.ts`, `src/api/*`. Delete legacy modules listed above + their tests. Create `src/runtime/media_service.ts` with bearer header; unify `RouteId`; remove `videoId`-keyed queue helpers and `SAMPLE_LYRICS`; wire `PlaybackController` + `NavStore` + `ProgressBus`. Exit: `nsh check`, `nsh build`, kept runtime tests pass.
- **Wave 2 — Core Listening Loop & `NativeApp.tsx` Decomposition (≤300 LOC).** Own: `NativeApp.tsx`, `src/native/browse/*`, `src/native/shell/{SidebarNav,TopBar,FloatingDock}.tsx`. Replace monolith with thin shell wired to controller/nav; wire Home, Search, CollectionDetail, Sidebar, TopBar, Dock with skeletons/empty states/instant play. Exit: ≤300 LOC shell, gates pass, manual smoke launch → home → search → play → seek → next/prev.
- **Wave 3 — Now Playing Stage, Queue & Synced Lyrics Polish.** Own: `src/native/player/{NowPlayingStage,QueuePanel,LyricsPanel,VideoWatchView}.tsx`; delete `NowPlayingOverlay.tsx` (merged). Artwork-reactive ambient only on stage with matte/Paper fallback; scrub-safe seek; queue by `entryId` with reorder/remove + 5s undo; solid 100%-opacity whole-word lyrics (Devanagari-safe, zero `lit_chars`, zero blur). Exit gates + manual duplicate-tracks/scrub/lyrics/Paper smoke.
- **Wave 4 — Library, Persistence, Themes & Visual Cohesion.** Own: `LibraryView`, `ThemeGalleryView`, `ThemeQuickSwitcher`, `SettingsView`. Wire likes/playlists/history to store with optimistic like/unlike; trim Settings/ThemeGallery to target LOC; verify zero raw hex; persist theme, volume, queue, likes, history. Exit gates + restart persistence smoke across 2+ themes incl. Paper.
- **Wave 5 — Signed-In Account Flow, Command Palette & Release Polish.** Own: `src/native/account/*`, `AeriCommandPalette.tsx`, `BoostSafetyModal.tsx`. Cookie import, channel switch, refresh, sign-out end-to-end; expired session handling; keyboard shortcuts (`Space`, `Cmd+K`, `Cmd+F`, arrows) + boost safety modal; honest phase status. Exit gates + signed-out → sign-in → switch channel → sign-out + keyboard-only smoke.

## 4. First 48 Hours: Stop-Ship Checklist
| Priority | Item | Files | Acceptance |
|---|---|---|---|
| P0 | Fix all `nsh check` TS errors | `NativeApp.tsx`, `NowPlayingOverlay.tsx`, `player_model.ts` | `nsh check` exits 0 |
| P0 | Make `check_nsh_desktop.ts` run `nsh check` (or fail loudly if absent) | `tools/check_nsh_desktop.ts` | Deliberate TS error makes guard non-zero |
| P0 | Close bridge CSRF/SSRF: remove `Origin: null`, bearer token on `/auth/*`/`/store/*`/mutating playback, YouTube/googlevideo allowlist | `dev_media_bridge.ts`, `launch_preet_desktop.ts`, `live_media.ts`, `auth_client.ts`, `store_client.ts` | Unauth `curl` to `/auth/status` or `/store/likes` gets 401; `Origin: null` gets 403 |
| P1 | Delete dead legacy modules + stray `.nsh/` + unrelated docs file | `src/**`, `docs/` | gates pass with ~4,600 fewer LOC |
| P1 | Rebuild fresh `.nsh/preet_app.js`; verify launcher plays a real track end-to-end | launcher, `.nsh/` | live audio, pause/resume/seek, zero orphan mpv after shutdown |
| P2 | Replace false-green prose in `docs/phase_status.md` with timestamped gate table + exact command output | `docs/phase_status.md` | doc matches live repo with zero unverified claims |

## 5. Open Decisions for Astra × Neon Debate
1. **Desktop v1 backend: Bun media bridge vs Blood `preetd`?** Neon: bridge for v1, defer preetd IPC to v2. Flip if a verified native UDS client exists in NSH 0.10 TSX today without regression.
2. **Theme count: 4 canonical vs 10?** Neon: 4 canonical (Dark, Light, Matte Paper, Ambient/OLED), cut 6 community themes + editor from v1. Flip if community themes cost zero maintenance and materially improve first-impression delight.
3. **Now Playing: unified stage vs right rail + overlay?** Neon: one persistent FloatingDock + one full-bleed NowPlayingStage with Up Next/Lyrics/Related tabs; delete overlay + duplicate rail. Flip if Astra requires a wide-viewport (≥1280) queue rail using the exact same `QueuePanel` instance.
4. **Video Watch in v1?** Neon: defer/hide unless mpv window embedding is reliable in NSH 0.10; a broken Video tab makes the app feel like slop. Flip if verified working video surface exists today.
5. **Local folders & offline downloads in v1?** Neon: cut from v1; ship rock-solid streaming + SQLite likes/playlists/history first. Flip if user treats offline as a launch blocker over polish.
6. **Kawarp shader / glass investment?** Neon: keep existing `KAWARP_WGSL` only on NowPlayingStage with static-gradient fallback on Paper/reduced motion; zero blur/shader inside lists/cards; no new shader cycles until core UX is silky. Flip if Astra proposes a minimal single-pass visual fix backed by live screenshots.
7. **Account sign-in UX scope?** Neon: signed-out first-class (instant Home/Search/Radio/Lyrics/local Likes/Playlists/History); sign-in is a clean optional "Paste Cookies / Import" sheet with Brand Account switching; no embedded OAuth/WebView login flow in v1. Flip if NSH 0.10 ships turnkey native WebView cookie-capture.

## 6. Verdict, Explicit Non-Goals & Residual Risks
**Not building this pass:** `preetd` UDS integration in desktop; Android/Kotlin/TUI/CLI expansion; `clients/nsh_bridge` Rust shell work; local folder scanner, offline `.part` manager, OPML/NewPipe import, SponsorBlock/RYD, custom theme editor; new test frameworks/snapshot matrices.
**Top residual risks:** (1) YouTube anti-bot / 1 MiB anonymous throttle / PO-token churn — mitigated by `auth_required` gate + 512 KiB Range proxy, but signed-in cookies remain the reliable escape hatch; (2) concurrent bug-agent edits colliding with Wave 0–1 — Helium must audit diffs against `nsh check` and discard speculative abstractions before Wave 0; (3) NSH 0.10 runtime/layout quirks — every wave needs a human visual launch check; (4) bridge lifecycle when launched outside `launch_preet_desktop.ts` — app must detect unhealthy `/health` and show a clear recovery state.

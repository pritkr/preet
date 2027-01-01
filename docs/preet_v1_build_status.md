# Preet Desktop v1 — Build Status

**Snapshot:** 2026-12-25 · branch `feat/preet-v1-build` · HEAD `e7b5df0` (`feat(desktop): extend frozen runtime contracts for hydration`).
Wave 1–4 changes are present as **uncommitted working-tree changes** (plus new files); no commit, tag, or release was created in this pass. This document reports what is in the tree and what was actually run — no more.

> **Verification boundary:** automated tests and static guards are green. **No human has yet performed visual or audio acceptance on this build**, and no live GUI/audio launch or `nsh build` was run for this snapshot. See [preet_v1_manual_acceptance.md](preet_v1_manual_acceptance.md) for the outstanding 5-minute route.

## Verification run for this snapshot

Environment: Bun 1.5.0 · `nsh 0.10.0 (138a434)` on `PATH`.

| Command | Result | Output / notes |
|---|---|---|
| `bun test clients/nsh_desktop` | **PASS** (exit 0) | 397 pass / 0 fail, 3,317 `expect()` calls, 23 files (~1.1 s) |
| `bun test tools/` | **PASS** (exit 0) | 184 pass / 0 fail, 823 `expect()` calls, 18 files (~1.3 s); includes TLS negative-cert harness 12/12 |
| `bun run tools/check_no_raw_hex.ts` | **PASS** (exit 0) | `ok: no raw hex color literals in UI screens/controls` |
| `bun run tools/check_shared_tokens.ts` | **PASS** (exit 0) | 8/8 theme pairs exact match, 0 drift, 0 errors; shared layout metrics MATCH |
| `bun run tools/check_nsh_desktop.ts` | **PASS** (exit 0) | `ok: nsh desktop guard passed (static scans + nsh check)` — runs `nsh check clients/nsh_desktop/NativeApp.tsx` itself |
| `nsh build clients/nsh_desktop/NativeApp.tsx` | **NOT RUN** | CI workflow includes this step; no build artifact was produced or inspected for this snapshot |
| `bun tools/launch_preet_desktop.ts` | **NOT RUN** | Opens a native window and plays audio; no human visual/audio verification performed |

These commands cover unit logic, static source contracts, type-checking via `nsh check`, and token/hex guards. They do **not** render the UI or play audio.

## Wave status

| Wave | Scope | Implemented files (primary) | What is implemented | Verification already run |
|---|---|---|---|---|
| **1** | Bridge security, single runtime spine, launcher, CI/guards | `tools/bridge/security.ts` (+ `tools/bridge_security.test.ts`), `tools/dev_media_bridge.ts`, `tools/launch_preet_desktop.ts`, `tools/auth_vault.ts`, `tools/bridge/{innertube_resolver,playback_state,stream_proxy}.ts`, `tools/local_store.ts`, `tools/check_nsh_desktop.ts` (+ test), `.github/workflows/ci.yml`; `clients/nsh_desktop/src/runtime/{media_service,desktop_runtime,nav_store,playback_controller,progress_bus,session_prefs,store_client,auth_client}.ts` (+ tests, incl. `wave1_runtime.test.ts`); `src/api/{catalog,lyrics}.ts` (+ tests); `src/model/{v1_contracts,player_model}.ts`. | Per-session ≥32-char `PREET_BRIDGE_TOKEN` bearer gate (only `GET /health` is public), `Origin: null`/cross-origin rejection, loopback Host check, strict `https` YouTube/googlevideo stream allowlist, secret/URL redaction parity; launcher generates a CSPRNG token, reuses a bridge only when it demands and accepts that bearer, starts the bridge on a free loopback port, passes token/port by env (not logged), and terminates children on exit; `media_service` injects the bearer and sanitizes error text; `createDesktopRuntime` wires media/catalog/lyrics/store/auth/progressBus/nav/playback/prefs and hydrates queue/settings/volume; catalog + lyrics APIs with abort and typed error mapping; `check_nsh_desktop` now runs `nsh check`; CI installs pinned `nsh 0.10.0`, runs the guard and `nsh build`. | Both test suites above; `bridge_security.test.ts`, `wave1_runtime.test.ts`, `media_service.test.ts`, `desktop_runtime.test.ts`; `nsh check` via `check_nsh_desktop.ts`. Live launcher/bridge run not observed in this pass. |
| **2** | Thin shell, core browse, app controller | `NativeApp.tsx` (210 LOC), `src/native/{app_controller.ts,app_overlays.tsx,v1_props.ts}`, `shell/{SidebarNav,TopBar,FloatingDock}.tsx`, `shell/shell_helpers.ts` (+ test), `shell/shortcuts.ts` (+ test), `browse/{HomeView,SearchView,CollectionDetailView,BrowsePrimitives,TrackCard}.tsx`, `browse/browse_helpers.ts` (+ test). | 2-item sidebar (Home, Library) + Settings/account foot; persistent top-bar search (back/forward, 440/400 dp field, placeholder, conditional clear); keymap bindings (Cmd/Ctrl+F, Cmd/Ctrl+,, `/`, Space, j/l, m, q, 1/2, Escape); debounced (240 ms) search with latest-query-wins (abort + sequence check); Home capped at 2 sections; Search songs → albums → artists; Collection detail with 160 dp cover, Play / Play next and track rows; matte browse surfaces, skeleton/empty/error copy; FloatingDock appears only once a track is active; optimistic like with rollback toast; playback error banner; overlay/toast layer. | Both test suites above; `chrome_contract.test.ts`, `browse_helpers.test.ts`, `shortcuts.test.ts`, `tools/check_nsh_desktop.ts`, `check_no_raw_hex.ts`. No render or launch test. |
| **3** | Now Playing stage, shared transport, lyrics, occurrence-safe queue | `src/native/player/{NowPlayingStage,TransportBar,LyricsPanel,QueuePanel}.tsx`, `player/player_helpers.ts` (+ test); `runtime/playback_controller.ts` (+ test), `runtime/progress_bus.ts` (+ test); `model/v1_contracts.ts`. | Full-window stage with 44/56 split (art ≤520 dp, title + `artist · album`, stage transport); compact <960 header (64 dp art, tabs, one pane, transport at bottom); single shared `TransportBar` for dock/stage (prev/play-pause/next, seek slider with scrub preview + commit, tabular elapsed/`-remaining`, shuffle/repeat on stage, mute, 0–200 volume); Lyrics/Queue tabs; solid InkRamp whole-word lines (no opacity/blur, no character splitting), active line emphasized with solid ink + accent bar; manual scroll suspends follow, "Follow lyrics" resumes, 5 s hysteresis; timed line click seeks; loading/error/"No lyrics available" states; occurrence-safe queue by `entryId` (Playing now separated from Up next, active shown once), move up/down, remove with 10 s undo token invalidated by later queue edits (`queueGen`), "Nothing up next". | Both test suites above; `panels_contract.test.ts` (static 44/56, solid lyrics, entryId queue, shared transport), `player_helpers.test.ts` (whole-word `lineText` incl. Devanagari, `activeLyricIndex`, `partitionQueue` duplicates, seek clamping), `playback_controller.test.ts` (duplicate remove/undo/expiry, repeat/shuffle, persist/hydrate), `wave1_runtime.test.ts`. No live audio/lyrics check. |
| **4** | Library, Settings, appearance/motion, responsive cohesion | `src/native/library/LibraryView.tsx`, `settings/SettingsView.tsx`, `app_controller.ts` (library albums, appearance, reduce motion, layout mode), `app_overlays.tsx` (settings/queue overlays), `shell/{SidebarNav,TopBar,FloatingDock}.tsx`, `browse/*`; contracts `panels_contract.test.ts`, `chrome_contract.test.ts`. | Library with Songs · Albums · Playlists tabs; likes list; albums derived from liked tracks with album metadata (cards show track count, click plays album); playlist create/play/expand/two-step delete; honest empty copy; compact opaque Settings sheet (560 dp, popover surface) with Appearance System/Light/Dark mapped to `system` / `studio_dark` / `paper_light`, Reduce motion switch (suppresses Now Playing ambient via `allowAmbient() = dark && !reducedMotion`), account status, masked cookie sign-in, refresh, channel switch, sign out, bridge-offline notice; persisted theme/reduce motion via `/store/settings`; appearance hotkeys 1/2; layout thresholds expanded ≥1200 / rail 960–1199 / compact <960. | Both test suites above; `panels_contract.test.ts`, `chrome_contract.test.ts`, `check_no_raw_hex.ts`, `check_shared_tokens.ts`, `check_nsh_desktop.ts`, `session_prefs.test.ts`, `auth_client.test.ts`. Persistence across a real restart not observed. |

## Not done / deferred (OUT for v1)

- **Local folder scanner / "Add folder" picker / source filter** — not built; no folder UI exists in Library or Settings.
- **Offline `.part` downloads** — not built.
- **OPML / NewPipe import** — not built.
- **SponsorBlock / RYD (Return YouTube Dislike)** — not built.
- **Custom theme editor / theme gallery / community-editorial palette browsing** — removed from v1 UI; only Studio Dark, Paper Light, and System-follow appearance are exposed.
- **Human visual/audio verification** — none performed on this build. All 20 checklist rows in [preet_v1_manual_acceptance.md](preet_v1_manual_acceptance.md) are unverified: no observed launch/window, real audio output, lyric fetch/render, signed-in cookie import or Brand Account switch, responsive render, or restart persistence.
- **`nsh build` artifact check** — not run in this snapshot pass; CI workflow includes `nsh build`, but freshly built output was not inspected here.
- **Release tag / packaged release** — no tag or desktop release was created; the OUT items above remain deferred.

### Known gaps vs the design spec (not claimed as delivered)

- Lyrics highlight the **active line** with solid inks; per-word timed/karaoke highlighting is not implemented (lyric words are joined with single spaces to preserve shaping).
- Arrow-key list navigation and Enter-to-play are not explicitly bound in the NativeApp keymap; the optional Cmd/Ctrl+K action palette is not implemented.
- Undo for queue removal lasts 10 s (`UNDO_TTL_MS = 10_000`) and is invalidated by any subsequent queue mutation, not only by timeout.

## Suggested next step

1. Run `nsh build clients/nsh_desktop/NativeApp.tsx` and record the result.
2. Launch `bun tools/launch_preet_desktop.ts` on a clean session and execute every step in `docs/preet_v1_manual_acceptance.md` at 1280×800, 1000×760, and 800×600; fill the sign-off table.
3. Only after that passes: commit the working tree and tag a v1 release; file any failures against the step/testID where observed.

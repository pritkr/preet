# Preet — NSH Desktop Parity & Architecture Consensus Plan (Astra low × Neon low)

**Status:** **`JOINT_CONSENSUS: LOCKED`** — 3 adversarial rounds, **`DISPUTES_REMAINING: 0`** (2026-12-25)  
**Participants:** Astra low (`openai/gpt-6.3-astra#low`, design/UX/motion/a11y/product) × Neon low (`google-agy-acp/gemini-4-neon-low`, architecture/runtime/reliability/concurrency)  
**Orchestrator & Execution:** **Helium** (main thread + Helium subagents only; disjoint file ownership, wave-gated)  
**Parent OpenCode sessions:** `ses_d52bd7eaaffey1nlIpInkMbNJL` (Astra) × `ses_d52bd7e73ffekHNutM7rIXQOFT` (Neon)

Builds on the existing locked repo architecture ([architecture_and_build_plan.md](architecture_and_build_plan.md)) and P2–P4 plan ([p2_p3_p4_consensus_plan.md](p2_p3_p4_consensus_plan.md)).

---

## 1. Locked Architectural & Design Decisions

1. **One live application tree:** Delete `clients/nsh_desktop/App.tsx`, `App.test.tsx`, and `clients/nsh_desktop/src/screens/*` after migrating any exclusive behavioral assertions into live tests. Update `tools/check_nsh_desktop.ts` (+ test) atomically.
2. **Hard `NativeApp.tsx` cap: `<= 320 LOC`:** Pure shell composition root (runtime init/dispose, coarse nav state, shell layout, route switch, overlays, global shortcuts). Zero `fetch`, zero polling/interpolation timers, zero queue algorithms, zero provider parsing, zero persistence implementation, zero sample data.
3. **Preserve existing feature directories (no parallel `src/native/views/`):**
   - `src/native/browse/{HomeView,ExploreView,SearchView}.tsx` (`<= 260 / 220 / 240 LOC`) + existing `CollectionDetailView.tsx` & `TrackCard.tsx`
   - Shared browse primitives extracted into `src/native/browse/` only when genuinely reused (`SectionHeader`, `ArtworkGrid`, `TrackRow`, `BrowseState`, `BrowseSkeleton`).
   - `src/native/library/LibraryView.tsx` (`<= 220 LOC`)
   - `src/native/player/NowPlayingOverlay.tsx` (`<= 240 LOC`) + existing `LyricsPanel.tsx` (`density: "immersive" | "sidecar"`) & `QueuePanel.tsx`
4. **Switchable listening tabs at ALL widths (including `>= 1200px`):**
   - `>= 1200px`: `44/56` artwork/content split, 72 margins & gap; Lyrics / Up Next / Related tabs share the listening-content region.
   - `960–1199px`: `42/58` split, 40 margins, 36 gap.
   - `720–959px`: compact artwork header above full-width content.
   - `< 720px`: dedicated Art / Lyrics / Up Next surfaces with persistent transport.
   - Theater suppresses the browse sidecar and restores its prior visibility/width on exit. Only the active listening-content tab subscribes to `progress_bus`.
5. **Persistent inline non-modal `ANON_STREAM_GATE` banner above dock:**
   - 48dp height, 8dp gap above dock, 14dp radius, opaque elevated surface, no auto-dismiss while blocked, Escape/close dismisses.
   - `stream_proxy.ts` excludes deliberate cancel, seek, ordinary short media, and transient failures before classifying `ANON_STREAM_GATE` (ambiguous failures get Retry).
   - **Conditional auth resume:** auto-resume after sign-in **only** if the same `playAttemptId` remains active and the user has not paused, skipped, or changed context.
6. **Single committed queue revision authority:**
   - Bridge `playback_state.ts` owns `committedQueueRev` + `bridgeEpochId`.
   - `playback_controller.ts` tracks `pendingMutationIds` and re-syncs cleanly if `bridgeEpochId` changes on bridge restart.
7. **Queue occurrence identity:**
   - Extend queue persistence compatibly with `activeEntryId` and `activeIndex` alongside `activeVideoId` so duplicate entries (`A -> B -> A -> C`, playing second `A`, restart) restore the exact occurrence and Next advances to `C`.
8. **Single QuickJS-safe playback clock (`progress_bus.ts`):**
   - Guard `requestAnimationFrame` (fallback `16ms` `setInterval`) and `globalThis.performance?.now?.() ?? Date.now()`.
   - 60 Hz UI interpolation only while playing & visible; 0 Hz paused/hidden. Ambient capped at 30 Hz playing, 0 Hz paused/hidden/Paper/`reducedMotion`.
   - Zero root `NativeApp.tsx` re-renders on ticks. `seekSeq` suppresses stale ticks until ack or 1.5s timeout; paused seeking stays paused.
9. **Bridge modularization (`tools/bridge/*`, behavior-preserving in Wave 1):**
   - Split `tools/dev_media_bridge.ts` (`<= 280 LOC` thin router) into 5 modules: `mpv_engine.ts`, `stream_proxy.ts`, `innertube_resolver.ts`, `playback_state.ts`, `routes_store_auth.ts`.
   - Preserve chunked-`Range` proxy, `mpv` flags (`--no-ytdl --no-config --msg-level=all=error`), auth isolation, and secret redaction verbatim in Wave 1.
10. **Frozen backend seam:** `clients/nsh_desktop/src/runtime/backend_port.ts` (`MediaBackendPort`, `<= 120 LOC`) + `HttpBridgeAdapter` for future drop-in `preetd` cutover.
11. **Zero slop / zero demo controls:** No `SAMPLE_LYRICS` fallback, no `"Simulate manual scroll"`, no synthetic folders, no fake import/rescan/device-switch toasts, zero raw hex, zero blur in Paper/rows/lyrics, `ownership: "local" | "remote"` tagged on library items.
12. **Preserve Helium's completed work:** Keep the already-verified fixes in `store_client.ts`, `browse.ts`, `CollectionDetailView.tsx`, `TrackCard.tsx`, `LyricsPanel.tsx`, and `QueuePanel.tsx`, and extract `NativeApp.tsx`'s mid-edit helpers (`loadPersistedState`, `openCollection`, `persistQueueSoon`) cleanly during Wave 2.

---

## 2. Gated Wave Execution Plan (Helium Subagents Only)

### Wave 1 — Behavior-Preserving Bridge Split, Legacy Purge & Port Freeze
- **Subagent 1A (Bridge Extraction — Freeze Behavior):** Split `tools/dev_media_bridge.ts` → `tools/bridge/{mpv_engine,stream_proxy,innertube_resolver,playback_state,routes_store_auth}.ts` + thin `tools/dev_media_bridge.ts` (`<= 280 LOC`). Add `bridgeEpochId` + `committedQueueRev` to `playback_state.ts`. Preserve exact chunked-`Range` proxy, `mpv` flags, auth isolation, and secret redaction.
- **Subagent 1B (Legacy Purge & Port Freeze):** Inventory & migrate any exclusive assertions from `App.test.tsx` into live tests; delete `clients/nsh_desktop/App.tsx`, `App.test.tsx`, `src/screens/*`; update `tools/check_nsh_desktop.ts` (+ test) atomically; freeze `src/runtime/backend_port.ts` + `src/runtime/http_bridge_adapter.ts`.
- **Gate 1:** `bun test`, `check_nsh_desktop`, `check_no_excluded`, `check_secrets_guard`, and live `mpv` smoke (`play`/`pause`/`resume`/`seek`/`volume` on `K3B8-klo5xc` + `dQw4w9WgXcQ`) green; zero orphaned `mpv` processes.

### Wave 2 — Runtime Controllers, Occurrence Identity & State Invariants
- **Subagent 2A (Playback & Progress):** `src/runtime/playback_controller.ts` (`<= 380 LOC`) + `src/runtime/progress_bus.ts` (`<= 120 LOC`).
- **Subagent 2B (Navigation & Persistence):** `src/runtime/nav_store.ts` (`<= 160 LOC`) + `src/runtime/session_prefs.ts` (`<= 180 LOC`, extracting `NativeApp.tsx` mid-edit helpers + `activeEntryId`/`activeIndex` compatibility over `store_client.ts`).
- **Gate 2:** Unit tests for `committedQueueRev`/`bridgeEpochId`, `A -> B -> A -> C` duplicate occurrence persistence/Next, `seekSeq` suppression, optimistic like rollback, nav back/forward + abort, stale prefetch cancellation, and persistence round-trip green.

### Wave 3 — `NativeApp.tsx` Decomposition (`<= 320 LOC`), Wiring & Zero-Demo Purge
- **Subagent 3A (Browse & Library Views):** `src/native/browse/{HomeView,ExploreView,SearchView}.tsx`, `src/native/library/LibraryView.tsx`, shared primitives only where reused; strip all demo/simulation controls.
- **Subagent 3B (Now Playing & Collection):** `src/native/player/NowPlayingOverlay.tsx` (switchable tabs at all widths, 44/56 at `>= 1200px`, suppresses/restores browse sidecar) wiring `LyricsPanel.tsx` (`density: "immersive" | "sidecar"`) + `QueuePanel.tsx`; wire `CollectionDetailView.tsx` into `nav_store.ts`.
- **Subagent 3C (Shell Root):** Shrink `clients/nsh_desktop/NativeApp.tsx` to `<= 320 LOC` pure shell root + persistent inline `ANON_STREAM_GATE` banner above dock → `SignInSheet`.
- **Gate 3:** `wc -l clients/nsh_desktop/NativeApp.tsx <= 320`; `check_no_raw_hex`, `check_shared_tokens`, `check_nsh_desktop`, and `bun test` all green; zero dead buttons or demo controls.

### Wave 4 — Playback Hardening, Gapless & Daily-Driver Soak
- **Subagent 4A (Playback Hardening):** Single-flight next-track prefetch (`<= 25s` remaining, cancelled on queue change), `mpv` gapless `loadfile <proxyUrl> append` + immediate `playlist-clear` on `queueRev` change, `stream_proxy.ts` transient retry + mid-track 403 re-resolve, strict `ANON_STREAM_GATE` classification + conditional resume.
- **Subagent 4B (Soak & P0 Exit Verification):** Headless soak test (rapid skip ×20, paused seek, mid-track 403, `A -> B -> A -> C` restart, `ANON_STREAM_GATE` conditional resume), zero `mpv` zombies, zero secret leaks, zero blur in Paper/rows/lyrics.
- **Gate 4:** Full `bun test` + live desktop launch + P0 exit test (search artist → open album → play track 5 → save → queue → reorder → quit → reopen → resume).

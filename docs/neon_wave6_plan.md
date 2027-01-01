# Neon Wave 6 / 22 Architecture Audit & 14-Lane Execution Plan (100% Preet Only)

> **Scope:** 100% **Preet** (`/Users/aashishpandey/Desktop/coding/Geet`). **ZERO Vajra.**
> **Theme:** End-to-End Wiring of Waves 1–5 Orphan Seams + Resilience, Audio Crossfade Curve Parity, Multi-Provider Lyrics Fallback, SWR Caching, Onboarding/Insights Polish, and Android/iOS Packaging Readiness.
> **Hard Rules:** Blood `0.0.22` (`workspace.blood`, `package.blood`, `.blood`), Bun/`uv` only (zero npm/Node), zero forbidden deps (`yt-dlp`, `rustypipe`, `ytmapi-rs`, Piped/Invidious), zero raw hex in UI, solid 100%-opacity `InkRamp` lyrics (`active_word`/`lit_words`, zero `lit_chars`), zero blur inside virtual lists, 0-alloc/0-lock/0-log/0-IPC audio RT callback, zero secrets in logs/wire/cache keys.

---

## 1. Targeted Codebase Audit — Verified Wave 6 Gaps (G1–G6)

Read-only static import & route audit across `clients/nsh_desktop/`, `tools/`, `packages/`, and `platform/` surfaced **6 concrete, high-impact gaps** where Wave 1–5 capabilities are built in isolation or need production hardening:

### G1. Wave 4–5 Orphan Modules Not Wired into Desktop Shell & Runtime (P0)
- `clients/nsh_desktop/src/native/platform/back_handler.ts` (`createWave3BackController`) is **ORPHAN** — not wired into `NativeApp.tsx` or `app_controller.ts`.
- `clients/nsh_desktop/src/runtime/radio_engine.ts` (`rankRadioCandidates`, `pickNextAutoplayTrack`) is **ORPHAN** — not wired into `desktop_runtime.ts` autoplay refill.
- `clients/nsh_desktop/src/native/platform/media_session.ts` is **ORPHAN** — not bridged to `desktop_runtime.ts` playback state updates.
- `clients/nsh_desktop/src/native/insights/insights_model.ts` has **no UI view** mounted in `NativeApp.tsx` / `app_overlays.tsx`.
- First-run **Onboarding Tour** is missing for new desktop/mobile users.

### G2. Bridge Orphan Modules — OS Media Keys/MPRIS2 & Local Folder Routes Unmounted (P0)
- `tools/bridge/os_media_session.ts` and `tools/bridge/media_keys.ts` are **ORPHAN** — never instantiated or updated from `tools/dev_media_bridge.ts`.
- `tools/bridge/local_folder_scanner.ts` is **ORPHAN**, and `tools/bridge/local_library.ts` has **zero HTTP routes** mounted in `tools/dev_media_bridge.ts` (no `/local/folders`, `/local/scan`, `/local/tracks`, `/local/art/:id`, `/local/stream/:id`).

### G3. Stream 403/410 Error Recovery & Seamless Offline Fallback (P0)
- `clients/nsh_desktop/src/runtime/playback_controller.ts` maps HTTP `403` directly to `auth_required` without distinguishing expired `googlevideo.com` signed stream URLs (`403`/`410`/EOF stall) from Google account auth expiry.
- Missing bounded exponential-backoff stream re-resolve (max 2 attempts) and automatic fallback to local offline cache (`getOfflineStreamUrl`) when network drops.
- `PlaybackErrorBanner` in `app_overlays.tsx` lacks one-click recovery buttons (`Retry Now`, `Play Offline Copy`, `Sign In`).

### G4. Equal-Power & S-Curve Audio Crossfade Parity Missing Across C RT, Blood & `mpv` (P0)
- `tools/dev_media_bridge.ts` accepts `POST /crossfade`, but `tools/bridge/mpv_engine.ts` (`buildAudioFilter`) never applies a crossfade gain envelope on track handoff.
- `packages/audio_rt/` and `packages/core/audio_policy/src/policy.blood` lack the canonical RT-safe equal-power (`cos`/`sin`) and S-curve (`3t^2 - 2t^3`) crossfade evaluator (`0–12000 ms`) feeding prior to the `−1.0 dBTP` brickwall limiter.

### G5. Multi-Provider Lyrics Fallback Chain & SWR Catalog Caching Missing (P1)
- `clients/nsh_desktop/src/api/lyrics.ts` only chains `fetchSyncedLyrics` -> `fetchBetterLyricsRaw`. It lacks local `.lrc` sidecar loading for local tracks, YouTube timedtext/InnerTube caption fallback, bounded LRU TTL + negative caching, and canonical unification of duplicate `lyrics_export.ts` (`src/api/lyrics_export.ts` vs `src/native/player/lyrics_export.ts`).
- `clients/nsh_desktop/src/api/catalog.ts` and `browse.ts` lack stale-while-revalidate (SWR) TTL caching and in-flight request deduplication.

### G6. Android `arm64-v8a` & iOS Packaging Readiness Gap (P1)
- `platform/android/preet-core/` builds the AAR (`minSdk 28`, `arm64-v8a`), but lacks a frozen packaging contract test/validator, iOS `Info.plist` / `AVAudioSession` entitlements templates, and an automated mobile release-matrix preflight in `tools/release_package.ts`.

---

## 2. Frozen Cross-Worker Interface Contracts (Wave 6)

All 14 lanes code against these frozen contracts so parallel merges compile cleanly on the first pass:

### C1. Bridge Local Library Routes (`tools/bridge/routes_local.ts` <-> `tools/dev_media_bridge.ts`)
```ts
// All routes require PREET_BRIDGE_TOKEN bearer auth and canonical root confinement.
// GET  /local/folders            -> { ok: true, folders: LocalFolderRecord[] }
// POST /local/folders            -> body { path: string } -> { ok: true, folder: LocalFolderRecord }
// POST /local/scan               -> body { folderId?: string } -> { ok: true, scanned: number, tracks: LocalAudioTrack[] }
// GET  /local/tracks             -> { ok: true, tracks: LocalAudioTrack[] }
// GET  /local/art/:trackId       -> image/jpeg | image/png (max 4 MiB) | 404
// GET  /local/stream/:trackId    -> audio/* with HTTP Range (206 Partial Content) support
```

### C2. Playback Recovery Metadata (`playback_controller.ts` <-> `app_overlays.tsx` <-> `app_controller.ts`)
```ts
export interface PlaybackRecoveryHint {
  readonly retryable: boolean;
  readonly hasOfflineCopy: boolean;
  readonly requiresSignIn: boolean;
  readonly attemptsUsed: number;
  readonly maxAttempts: number;
}
// Attached as optional `recovery?: PlaybackRecoveryHint` on PlaybackErrorKind (backward-compatible).
```

### C3. Crossfade Curve Contract (C11 `audio_rt` <-> Blood `audio_policy` <-> `mpv_engine.ts` <-> `session_prefs.ts`)
```ts
export type CrossfadeCurve = "equal_power" | "s_curve" | "linear";
// Duration clamped to [0, 12000] ms.
// Normalized progress t in [0.0, 1.0]:
//   equal_power: out = cos(t * PI / 2), in = sin(t * PI / 2)
//   s_curve:     s = t * t * (3 - 2 * t); out = 1 - s, in = s
//   linear:      out = 1 - t, in = t
// Parity tolerance across C11, Blood, and TS: <= 1e-4.
```

### C4. Overlay & Onboarding Props (`OnboardingTour.tsx` & `InsightsView.tsx` <-> `app_overlays.tsx` <-> `app_controller.ts`)
```ts
// AppController exposes:
//   onboardingOpen(): boolean; dismissOnboarding(completed: boolean): void;
//   insightsOpen(): boolean; setInsightsOpen(open: boolean): void;
//   retryActiveTrack(): Promise<void>; playActiveOfflineFallback(): Promise<void>;
```

### C5. Multi-Provider Lyrics Waterfall Order (`lyrics_providers.ts` <-> `lyrics.ts` <-> `packages/core/lyrics/`)
```
Order: local_lrc (when track is local) -> lrclib_synced -> ytm_timedtext -> betterlyrics -> plain
Cache: Bounded LRU (max 256 entries), positive TTL = 6h, negative TTL = 10m, key = sha256/normalized(videoId|title|artist|durationBucket)
```

---

## 3. Wave 6 — 6 Disjoint Healthy Helium ACP Workers (100% Preet)

> Every worker owns **100% disjoint files**. Zero overlap with any other Helium worker or DeepSeek leaf.

### Worker 1 (`helium9`) — P0: Bridge End-to-End Wiring (OS Media Keys/MPRIS2 + Local Folder `/local/*` Routes)
- **Owned Files:**
  - `tools/dev_media_bridge.ts`
  - `tools/bridge/routes_local.ts` *(new)*
  - `tools/bridge/routes_local.test.ts` *(new)*
- **Responsibilities:**
  1. Instantiate `createOsMediaSession` (from `tools/bridge/os_media_session.ts`) inside `tools/dev_media_bridge.ts`, wiring remote commands (`play`, `pause`, `toggle`, `next`, `prev`, `seek`, `stop`) to bridge playback handlers and publishing metadata/state transitions on `/play`, `/pause`, `/resume`, `/stop`, `/seek`.
  2. Implement `tools/bridge/routes_local.ts` delegating to `tools/bridge/local_library.ts` and `tools/bridge/local_folder_scanner.ts`, enforcing canonical root path confinement (`isPathWithinRoot`), bearer-token auth, `206 Partial Content` byte-range streaming for `/local/stream/:trackId`, and `4 MiB` cap on `/local/art/:trackId`.
  3. Mount `handleLocalRoute` in `tools/dev_media_bridge.ts` before the 404 fallback; guarantee clean OS media session teardown on SIGINT/SIGTERM.
- **Acceptance Criteria:**
  - `GET /local/tracks`, `POST /local/scan`, `GET /local/art/:id`, and `GET /local/stream/:id` (with `Range: bytes=0-1023`) work end-to-end and reject path-traversal inputs (`../`) with `400`/`403`.
  - OS media session receives metadata + state updates on play/pause/seek/stop and never throws on headless CI hosts (`noop` fallback).
- **Verification:**
  ```bash
  bun test tools/bridge/routes_local.test.ts tools/bridge/os_media_session.test.ts tools/bridge/media_keys.test.ts tools/bridge_security.test.ts
  ```

---

### Worker 2 (`helium8`) — P0: Desktop Shell & Runtime Master Wiring (`NativeApp.tsx`, `app_controller.ts`, `desktop_runtime.ts`)
- **Owned Files:**
  - `clients/nsh_desktop/NativeApp.tsx`
  - `clients/nsh_desktop/src/native/app_controller.ts`
  - `clients/nsh_desktop/src/runtime/desktop_runtime.ts`
- **Responsibilities:**
  1. Wire `createWave3BackController` (`src/native/platform/back_handler.ts`) into `NativeApp.tsx` Escape/hardware-back keymap and `app_controller.ts` modal/drawer/navigation stack so back precedence is deterministic across overlays, search, now-playing, and tabs.
  2. Wire `rankRadioCandidates` / `pickNextAutoplayTrack` (`src/runtime/radio_engine.ts`) into `desktop_runtime.ts` & `app_controller.ts` when autoplay triggers near queue exhaustion (respecting `maxConsecutiveArtist: 2`).
  3. Wire `media_session.ts` into `desktop_runtime.ts` so track/state/position updates publish cleanly with 250ms throttle and sanitized metadata.
  4. Record local-only listening events into `listening_insights.ts` when a track crosses 30s or 50% duration; expose C4 signals (`onboardingOpen`, `dismissOnboarding`, `insightsOpen`, `setInsightsOpen`, `retryActiveTrack`, `playActiveOfflineFallback`) on `AppController`.
- **Acceptance Criteria:**
  - Zero orphan references for `back_handler`, `radio_engine`, `media_session`, and `listening_insights`.
  - Back gesture / Escape closes topmost overlay first (Onboarding -> CommandPalette -> OutputDevices -> Queue -> NowPlaying -> Route back).
  - Autoplay refills queue using `radio_engine` without repeating the same artist >2× consecutively.
- **Verification:**
  ```bash
  bun test clients/nsh_desktop/src/runtime/desktop_runtime.test.ts clients/nsh_desktop/src/native/chrome_contract.test.ts clients/nsh_desktop/src/native/panels_contract.test.ts
  ```

---

### Worker 3 (`helium7`) — P0: Playback Error Recovery, Stream 403/410 Auto-Refresh & Offline Auto-Fallback
- **Owned Files:**
  - `clients/nsh_desktop/src/runtime/playback_controller.ts`
  - `clients/nsh_desktop/src/runtime/playback_controller.test.ts`
  - `clients/nsh_desktop/src/runtime/media_service.ts`
  - `clients/nsh_desktop/src/runtime/media_service.test.ts`
- **Responsibilities:**
  1. Distinguish expired signed `googlevideo.com` stream URLs (`403`/`410`/premature EOF from stream fetch) from account-level auth errors (`/auth/innertube` `401`/`403`).
  2. On expired stream URL or transient bridge failure, execute bounded exponential-backoff re-resolve (max 2 retries: 300ms, 900ms, abort-safe on track switch or stop) before surfacing an error.
  3. On network/offline failure, automatically query `getOfflineStreamUrl(videoId)` and seamlessly switch to the verified local offline copy (`activeSource: "offline"`) without interrupting playback.
  4. Attach `PlaybackRecoveryHint` (C2) to surfaced errors and add `retryActive()` + `fallbackToOffline()` methods on `PlaybackController`; add `setCrossfadeCurve(curve)` plumbing in `media_service.ts`.
- **Acceptance Criteria:**
  - Simulated stream `403` triggers fresh URL resolution and resumes playback without prompting sign-in.
  - Simulated offline drop with cached download switches transparently to `activeSource: "offline"`.
  - Rapid track skipping aborts pending retry timers (zero ghost playback races).
- **Verification:**
  ```bash
  bun test clients/nsh_desktop/src/runtime/playback_controller.test.ts clients/nsh_desktop/src/runtime/media_service.test.ts
  ```

---

### Worker 4 (`helium3`) — P0: Equal-Power & S-Curve Audio Crossfade Parity (C11 `audio_rt` + Blood `audio_policy` + `mpv_engine`)
- **Owned Files:**
  - `packages/audio_rt/crossfade.h` *(new)*
  - `packages/audio_rt/crossfade.c` *(new)*
  - `packages/audio_rt/test_crossfade.c` *(new)*
  - `packages/core/audio_policy/src/policy.blood`
  - `packages/core/audio_policy/src/audio_policy_tests.blood`
  - `tools/bridge/mpv_engine.ts`
  - `tools/bridge/mpv_engine.test.ts`
- **Responsibilities:**
  1. Implement RT-safe C11 `preet_crossfade_eval(curve, t, &gain_out, &gain_in)` and block mixer in `packages/audio_rt/crossfade.{h,c}` (0 alloc, 0 lock, 0 log, 0 IPC; clamped `t in [0, 1]`, NaN-safe, feeds strictly *before* `boost_limiter` `−1.0 dBTP` ceiling).
  2. Implement matching pure Blood `0.0.22` `CrossfadeCurve` & `crossfade_gains(curve, progress)` in `packages/core/audio_policy/src/policy.blood` with unit tests verifying parity `<= 1e-4` against C11 reference values.
  3. Wire `crossfadeMs` + `crossfadeCurve` into `tools/bridge/mpv_engine.ts` (`buildAudioFilter` / `afade` / gapless handoff envelope) so desktop crossfade transitions apply the selected curve smoothly without clipping.
- **Acceptance Criteria:**
  - `test_crossfade.c` compiles cleanly with `cc -std=c11 -Wall -Wextra -Werror` and passes equal-power unity energy check (`gain_out^2 + gain_in^2 == 1.0 ± 1e-4`).
  - `tools/check_audio_rt.ts` passes with zero RT violations.
  - `mpv_engine.test.ts` verifies filter graph generation for `0ms` (bypass), `equal_power`, `s_curve`, and `linear` curves with limiter always last.
- **Verification:**
  ```bash
  cc -std=c11 -Wall -Wextra -Werror packages/audio_rt/crossfade.c packages/audio_rt/test_crossfade.c -lm -o /tmp/test_crossfade && /tmp/test_crossfade && rm -f /tmp/test_crossfade
  bun test tools/bridge/mpv_engine.test.ts tools/check_audio_rt.test.ts
  ```

---

### Worker 5 (`helium5`) — P1: Multi-Provider Lyrics Fallback Chain + Local `.lrc` Sidecar + LRU Cache
- **Owned Files:**
  - `clients/nsh_desktop/src/api/lyrics.ts`
  - `clients/nsh_desktop/src/api/lyrics.test.ts`
  - `clients/nsh_desktop/src/api/lyrics_providers.ts` *(new)*
  - `clients/nsh_desktop/src/api/lyrics_providers.test.ts` *(new)*
- **Responsibilities:**
  1. Build `lyrics_providers.ts` with:
     - Tolerant local `.lrc` sidecar parser (`[mm:ss.xx]` / `[mm:ss.xxx]`, multi-timestamp lines, offset tag, zero throws on malformed bytes).
     - YouTube Music / timedtext caption normalizer mapping word/segment cues into whole-word `LyricLine[]` (strictly Devanagari/grapheme-safe `active_word`/`lit_words`, zero `lit_chars`).
     - Bounded LRU cache (256 entries, 6h positive TTL, 10m negative TTL) with abort-safe deduplication.
  2. Upgrade `createLyricsApi` in `lyrics.ts` to execute the C5 waterfall (`local_lrc` -> `lrclib_synced` -> `ytm_timedtext` -> `betterlyrics` -> `plain`) with per-provider timeout caps (4s) and deterministic provider provenance tagging.
  3. Unify re-exports from `./lyrics_export` so callers have a single canonical import surface.
- **Acceptance Criteria:**
  - Fallback advances cleanly when any upstream provider times out, returns malformed JSON, or returns empty lines.
  - Devanagari conjuncts/matras (`नमस्ते`, `प्रेम`, `संगीत`) remain intact whole words across all providers.
  - Cache hits return in `<1ms` and respect TTL expiry without leaking track queries across sessions.
- **Verification:**
  ```bash
  bun test clients/nsh_desktop/src/api/lyrics.test.ts clients/nsh_desktop/src/api/lyrics_providers.test.ts clients/nsh_desktop/src/api/lyrics_translit.test.ts
  ```

---

### Worker 6 (`helium1`) — P1: Android `arm64-v8a` & iOS Packaging Readiness + Release Matrix Preflight
- **Owned Files:**
  - `platform/android/preet-core/build.gradle.kts`
  - `platform/android/preet-core/src/main/kotlin/dev/preet/music/core/PreetPackagingContract.kt` *(new)*
  - `platform/ios/README.md` *(new)*
  - `platform/ios/Info.plist.template` *(new)*
  - `platform/ios/Preet.entitlements.template` *(new)*
  - `packaging/mobile_release_matrix.json` *(new)*
  - `tools/release_package.ts`
  - `tools/release_package.test.ts`
- **Responsibilities:**
  1. Harden `platform/android/preet-core/build.gradle.kts` for deterministic release AAR builds (`minSdk = 28`, `arm64-v8a` only, `useLegacyPackaging = false`, reproducible metadata) and add `PreetPackagingContract.kt` documenting/verifying JNI symbol + Media3 foreground service + SAF contracts.
  2. Create iOS packaging templates under `platform/ios/`: `Info.plist.template` (`UIBackgroundModes: audio`, `dev.preet.music` bundle ID, ATS allowlist matching `nsh.json`), `Preet.entitlements.template`, and `README.md` build guide.
  3. Add `packaging/mobile_release_matrix.json` and `--verify-mobile-matrix` validator in `tools/release_package.ts` verifying cross-platform bundle ID parity (`dev.preet.music`), `nsh.json` capability alignment, Android `minSdk >= 28` / `arm64-v8a`, iOS background audio plist keys, and Ed25519 manifest integrity.
- **Acceptance Criteria:**
  - `bun run tools/release_package.ts --verify-mobile-matrix` passes with exit code `0`.
  - `tools/release_package.test.ts` catches drifted bundle IDs, missing `arm64-v8a` ABI filter, or missing iOS background audio mode.
- **Verification:**
  ```bash
  bun test tools/release_package.test.ts && bun run tools/release_package.ts --self-test --verify-mobile-matrix
  ```

---

## 4. Wave 6 — 8 Disjoint DeepSeek Leaf Swarm Tasks (`opencode/deepseek-v4.1-flash-free#high`)

> Disjoint leaf units for parallel Code Mode `agent()` fan-out. Each leaf is strictly isolated to its own files and must pass its acceptance command before integration.

| # | Label | Owned Files (Disjoint) | Behavior & Constraints | Acceptance Check |
|---|---|---|---|---|
| **L1** | `ds-swr-cache` | `clients/nsh_desktop/src/api/swr_cache.ts` *(new)*, `swr_cache.test.ts` *(new)*, `catalog.ts`, `catalog.test.ts`, `browse.ts`, `browse.test.ts` | Bounded LRU stale-while-revalidate cache (Home 5m, Search 2m, Collection 10m), in-flight promise deduplication, offline stale fallback, account-isolated cache keys (zero secrets/cookies in keys). | `bun test clients/nsh_desktop/src/api/swr_cache.test.ts clients/nsh_desktop/src/api/catalog.test.ts clients/nsh_desktop/src/api/browse.test.ts` |
| **L2** | `ds-onboarding-tour` | `clients/nsh_desktop/src/native/onboarding/onboarding_model.ts` *(new)*, `onboarding_model.test.ts` *(new)*, `OnboardingTour.tsx` *(new)*, `index.ts` *(new)* | 4-step skippable onboarding overlay (Welcome/Anon vs Sign-In, Kawarp Theme & Glass, Offline & Local Folders, Media Keys & Shortcuts). Semantic tokens only (zero raw hex), solid 100%-opacity text (≥4.5:1), Escape dismiss. | `bun test clients/nsh_desktop/src/native/onboarding/onboarding_model.test.ts && bun run tools/check_no_raw_hex.ts` |
| **L3** | `ds-insights-view` | `clients/nsh_desktop/src/native/insights/InsightsView.tsx` *(new)*, `insights_view.test.ts` *(new)* | Local-only Listening Insights UI consuming `insights_model.ts` (`7d`/`30d`/`90d`/`all` range pills, listening streak, top artists/tracks, 24h bar histogram). Zero raw hex, zero blur inside lists. | `bun test clients/nsh_desktop/src/native/insights/insights_view.test.ts clients/nsh_desktop/src/model/listening_insights.test.ts` |
| **L4** | `ds-error-recovery-ui` | `clients/nsh_desktop/src/native/app_overlays.tsx`, `clients/nsh_desktop/src/native/overlays_recovery.test.ts` *(new)* | Upgrade `PlaybackErrorBanner` with `Retry Now`, `Play Offline Copy`, and `Sign In` actions driven by C2 `PlaybackRecoveryHint`; mount `OnboardingTour` and `InsightsView` overlay slots cleanly via C4 controller props. | `bun test clients/nsh_desktop/src/native/overlays_recovery.test.ts clients/nsh_desktop/src/native/panels_contract.test.ts` |
| **L5** | `ds-crossfade-settings` | `clients/nsh_desktop/src/native/settings/SettingsSectionsAudio.tsx`, `settings_model.ts`, `settings_model.test.ts` | Add crossfade duration (`0–12s`) and curve selector (`Equal-Power`, `S-Curve`, `Linear`) plus local-folder rescan status controls in Audio Settings. Semantic tokens only, zero raw hex. | `bun test clients/nsh_desktop/src/native/settings/settings_model.test.ts && bun run tools/check_no_raw_hex.ts` |
| **L6** | `ds-session-prefs-v6` | `clients/nsh_desktop/src/runtime/session_prefs.ts`, `session_prefs.test.ts` | Backward-compatible schema extension for `onboardingCompleted: boolean`, `crossfadeCurve: CrossfadeCurve`, and `lyricsFallbackEnabled: boolean` with strict runtime validation & clamping. | `bun test clients/nsh_desktop/src/runtime/session_prefs.test.ts` |
| **L7** | `ds-blood-lyrics-parity` | `packages/core/lyrics/src/lyrics.blood`, `packages/core/lyrics/src/lyrics_tests.blood` *(new)* | Blood `0.0.22` parity for C5 provider priority order, tolerant `.lrc` timestamp parser (typed `fails` row, zero traps on malformed bytes), and whole-word Devanagari-safe cue validation (`active_word`/`lit_words`). | `blood test packages/core/lyrics` (or workspace Blood test runner) |
| **L8** | `ds-wave6-e2e-audit` | `clients/nsh_desktop/src/runtime/wave6_wiring.test.ts` *(new)*, `tools/check_wave6_wiring.ts` *(new)*, `tools/check_wave6_wiring.test.ts` *(new)* | Automated static + integration gate verifying zero orphaned Wave 1–5 modules (`os_media_session`, `local_folder_scanner`, `radio_engine`, `back_handler`, `media_session`, `insights_model`), zero raw hex, zero forbidden deps, and C1–C5 contract compliance. | `bun test tools/check_wave6_wiring.test.ts clients/nsh_desktop/src/runtime/wave6_wiring.test.ts` |

---

## 5. Orchestrator Integration & Final Wave 6 Verification Gate

After all 6 Helium workers and 8 DeepSeek leaves complete and diffs are reviewed:

1. **Disjointness & Clean Merge Check:** Verify `git status` shows zero unintended cross-file edits and zero changes outside `/Users/aashishpandey/Desktop/coding/Geet` (never touch `/Users/aashishpandey/Desktop/coding/Raag`).
2. **Full Static & Security Guards:**
   ```bash
   bun test tools/check_no_raw_hex.test.ts tools/check_no_excluded.test.ts tools/check_secrets_guard.test.ts tools/check_audio_rt.test.ts tools/check_shared_tokens.test.ts tools/check_wave6_wiring.test.ts
   ```
3. **Full Desktop & Bridge Test Suite:**
   ```bash
   bun test clients/nsh_desktop tools
   ```
4. **C11 RT Audio & Mobile Packaging Gate:**
   ```bash
   cc -std=c11 -Wall -Wextra -Werror packages/audio_rt/crossfade.c packages/audio_rt/test_crossfade.c -lm -o /tmp/preet_test_crossfade && /tmp/preet_test_crossfade && rm -f /tmp/preet_test_crossfade
   bun run tools/release_package.ts --self-test --verify-mobile-matrix
   ```
5. **TypeScript / NSH Desktop Typecheck:**
   ```bash
   bunx tsc -p clients/nsh_desktop/tsconfig.bun.json --noEmit
   ```
6. **Exit Criteria:** 0 orphaned Wave 1–5 modules, 0 raw hex violations, 0 forbidden deps, 0 RT violations, all Bun + C11 + Blood tests green, and mobile release matrix verified.

# Preet — Parallel DeepSeek Bug-Fix Pass Results (2026-12-25)

**Mode:** five `swarm-worker` agents on disjoint ownership, instructed by the user mid-pass to **fix only major/critical bugs** and return immediately if none exist. Below is the orchestrator-verified outcome, not worker self-report alone.

## Orchestrator verification (after integration)

| Gate | Result |
|---|---|
| `nsh check clients/nsh_desktop/NativeApp.tsx` | **exit 0 (pass)** |
| `nsh build clients/nsh_desktop/NativeApp.tsx` | **pass** — `Built clients/nsh_desktop/NativeApp.tsx into .nsh/out (498.2 KB js, 1.8 MB bytecode)` |
| `bun test clients/nsh_desktop/` | **436 pass / 0 fail** (24 files, 3851 expects) |
| `bun test tools/` | **167 pass / 0 fail** (17 files, 611 expects; TLS harness 12/12) |
| `bun run tools/check_nsh_desktop.ts` | `ok: nsh desktop guard passed` |
| `bun run tools/check_no_raw_hex.ts` | `ok: no raw hex color literals in UI screens/controls` |
| `bun run tools/check_shared_tokens.ts` | 8/8 MATCH, 0 drift, 0 error |
| Live launch smoke (`bun tools/launch_preet_desktop.ts`) | bridge healthy at `127.0.0.1:18923` (`backend:"mpv"`), `nsh run` built 570.9 KB js and logged `macOS (...) connected, build 1`; clean shutdown left zero stray bridge/nsh/mpv processes |

Orchestrator also fixed one regression exposed after integration: `redactSensitive` in `clients/nsh_desktop/src/ytmusic_live.ts` did not treat `/` or `\` as a key delimiter, so `createPreetdTransportSkeleton("/tmp/token=abc.sock")` leaked `abc.sock` in its error (`transport.test.ts` failure). Added path delimiters to `SENSITIVE_KV_RE`; full desktop suite now 436/436.

**Not verified:** human visual review/screenshots, audible live playback, queue/lyrics interactions in the window, real YouTube network playback. No claim is made for those.

## Major bugs fixed by worker scope

### 1. `NativeApp.tsx` (compile + core wiring) — `clients/nsh_desktop/NativeApp.tsx`
- Imported missing `ContextMenu`/`MenuItem`/`MenuSeparator` from `nsh/base`.
- Removed stale `SAMPLE_LYRICS` fallback blocks and the demo "Simulate manual scroll" control/state; honest empty lyrics state.
- Replaced invalid `"collection"` route usage with local collection state; wired `CollectionDetailView` from Explore/Search, including playlist/collection playback seeding.
- Replaced stale `LibraryFolder`/folderCount demo wiring with current `LibraryView` props (likes/history/playlists, tabs, creation/deletion/open, store-backed loading).
- Wired current `SearchView` props; added request sequencing/error handling for Explore/Search fetches.
- Fixed `BoostSafetyModal` confirm to persist volume via `applyVolume`.
- Fixed queue state bugs: replaying loaded seed no longer wipes autoplay radio; queue revision bumped on mutations; `video_watch` snapshot timing.
- **Verified result:** `nsh check` and `nsh build` pass.

### 2. Native UI components — `src/native/player/*`, `src/native/shell/*`
- `NowPlayingOverlay.tsx`: fixed both TS errors (typed `child: JSX.Element`; progress width typed as percentage template literal). Queue selection now resolves duplicate-`videoId` rows by object identity first.
- `shortcuts.ts`: own-property guard prevents prototype keys (`__proto__`, `constructor`) returning inherited values.
- `QueuePanel.tsx`/`player_helpers.ts`: move up/down disabled across pinned/autoplay-radio section boundaries; no invisible no-op swaps.
- **Verified:** no TS errors remain under `src/native/`; scoped tests 84/84. `NowPlayingOverlay` is still not imported by `NativeApp.tsx`.

### 3. Runtime controllers — `src/runtime/playback_controller.ts`, `http_bridge_adapter.ts`, `session_prefs.ts`
- Removing the active queue entry now stops/advances backend playback and progress consistently.
- Undo tokens bound to queue generation; stale undos can no longer corrupt a replaced/mutated queue or hijack selection.
- `pause()` invalidates in-flight start/sign-in resume via `playAttemptSeq`.
- Retired bridge epochs rejected as stale; old snapshots cannot roll back the queue.
- Progress bus updated on playing/duration snapshots lacking `positionMs`.
- `http_bridge_adapter.fetchStreamInfo` correctly passes `(videoId, undefined, options)` (previously passed options as signal).
- `session_prefs`: hydration queue snapshots no longer dropped, saves serialized, timer rejections handled.
- **Verified:** runtime tests pass (79/79 after redaction fix).

### 4. Media bridge — `tools/bridge/*`, `tools/dev_media_bridge.ts`
- `/store/queue` PUT/POST now validates and persists `activeEntryId`/`activeIndex` (duplicate-occurrence restore, `A → B → A → C`).
- Rejects `Origin: null` (no reflected `ACAO: null`), handles bracketed IPv6 loopback origin.
- `validateStreamUrl` blocks normalized loopback forms (`localhost.`, `*.localhost`, `127.0.0.0/8`, `0.0.0.0/8`, IPv4-mapped IPv6, `[::]`/`[::1]`).
- `probeStream` and stream proxy upstream fetch use `redirect: "error"` (fail-closed redirect bypass).
- mpv volume: runs at `--volume=100` with linear `volume=<clamped>` + `alimiter=limit=0.891:level=disabled` audio filter updated via `af`; 200% measured output peak `0.8910` (−1.00 dBFS), fixing cubic post-limiter boost.
- **Verified:** `bun test tools/bridge/` 3/3, `live_media.test.ts` 28/28, worker's temporary-port bridge smoke 27/27; port freed, no stray processes. Orchestrator's launch smoke confirmed healthy bridge.

### 5. Data/auth/guards — `src/ytmusic_live.ts`
- `redactSensitive`: suffix-based sensitive keys cover camelCase/snake (`apiKey`, `api_key`, `poToken`), PSID cookie names, header/colon and JSON forms; URL redaction preserves trailing prose punctuation. Orchestrator added `/` and `\` delimiters so socket paths like `/tmp/token=abc.sock` are redacted.
- Untrusted non-string `videoId` no longer throws TypeError in `fetchStreamInfo`; string guards added to search/up-next/lyrics calls.
- Lyrics parsing: dual-script duplicate timestamps end at next distinct timestamp; enhanced-LRC inline `<mm:ss.xx>` tags stripped; 4+ digit millisecond fractions parsed.
- Playability diagnostic: later generic failures no longer overwrite earlier specific `IOS: UNPLAYABLE - Video unavailable` reason.
- **Verified:** `ytmusic_live.test.ts` 33/33; all desktop tests 436/436.

## Major / structural items NOT fixed in this pass (honest remaining local gaps)

1. **Runtime controllers are still unwired in the live app.** `createPlaybackController`, `createNavStore`, `createSessionPrefs`, `createDevBridgeTransport` have zero non-test references; `NativeApp.tsx` still calls live API helpers directly. Contract-bug fixes in `src/runtime/` are verified only by tests, not by the running UI yet.
2. **`NativeApp.tsx` is still ~2,793 LOC** (not the ≤320 LOC shell in the docs); `HomeView`/`ExploreView`/`NowPlayingOverlay` are not mounted; `onSimulateDeviceSwitch` demo wiring still exists in `NativeApp.tsx`/`SettingsView.tsx`.
3. **Bridge bearer-token auth not implemented.** Neon recommended per-session `PREET_BRIDGE_TOKEN`; the bridge still has no bearer auth. The `Origin: null` + loopback URL + redirect failures were fixed, but arbitrary local processes can still call the loopback bridge (inherent without token).
4. **`tools/auth_vault.ts` `redactAuthError`** still has JSON-quoted/mixed-case key redaction gaps (identified by worker 5, not fixed under major-only priority).
5. **`tools/check_nsh_desktop.ts` does not run `nsh check`** (still static source scan, so it can print `ok` even on a type error). CI still does not run `nsh check` or `nsh build`.
6. **`clients/nsh_desktop/.nsh/preet_app.js` remains a stale ignored artifact** (now located at repo root `.nsh/out/bundle.js` for fresh build). Launcher uses `nsh run NativeApp.tsx` so it recompiles.
7. **Minor/medium bridge issues** left untouched: stream proxy unknown-total 416 EOF handling, non-JSON 401/403 ordering in `proxyInnertubeRequest`, launcher health-body validation.
8. **No human visual/audio/interaction verification** in this pass; launch smoke only confirms process start, bridge health, and macOS window connection.

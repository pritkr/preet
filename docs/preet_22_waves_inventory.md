# Preet Waves 1–20 Inventory

**Snapshot:** 2026-12-31 · branch `feat/preet-v1-build` · HEAD `e7b5df0` (plus uncommitted working-tree changes across Waves 1–20).
**Scope:** Factual catalog of Preet desktop, bridge, audio RT, Blood core, Rust bridge, mobile, and packaging modules present in the repository, with copy-pasteable Bun, Blood, Cargo, and C11 test commands. Waves 21–22 are not yet in this snapshot.

> **Verification honesty:** Every number below was measured directly from this working tree or is explicitly marked **NOT RUN** / **historical** (from [docs/phase_status.md](phase_status.md)). Automated tests and static guards do **not** establish human visual/audible acceptance (see [docs/preet_v1_manual_acceptance.md](preet_v1_manual_acceptance.md)).

---

## 1. Snapshot Summary & Measured Baseline

### Repository Counts (working tree, excluding `.git`, `node_modules`, `target`, `.blood`, `.nsh`, `build`, `dist`)

| Area | Count | Path |
|---|---|---|
| Blood workspace members | 36 | [workspace.blood](../workspace.blood) |
| Blood core/service/daemon/runtime `.blood` files | 120 | `packages/` |
| Blood C/H shim & test files | 52 (17 `*test*.c`) | `packages/` |
| Blood client `.blood` files | 14 | `clients/` |
| Blood app `.blood` files | 12 | `apps/` |
| NSH Rust bridge `.rs` files | 5 | `clients/nsh_bridge/src/` |
| NSH Desktop `.ts`/`.tsx` files | 211 (76 `.test.ts`) | `clients/nsh_desktop/src/` |
| Bridge & dev tooling `.ts` files | 69 (32 `.test.ts`) | `tools/` |
| Android host `.kt` / `.c` files | 7 `.kt`, 1 `.c` | `platform/android/preet-core/` |

### Toolchain Installed Locally

- **Bun:** `1.5.0`
- **Blood:** `0.0.28` (`/Users/aashishpandey/.local/bin/blood`, `blood 0.0.28 (#43475fb3, store vintage #b6a0044a)`) — note: [workspace.blood](../workspace.blood) pins `toolchain: "0.0.28"`, whereas [.github/workflows/ci.yml](../.github/workflows/ci.yml) still pins `BLOOD_VERSION: "0.0.22"`.
- **C compiler:** `clang version 23.1.7` (`cc`)

### Results Actually Run in This Snapshot

| Check | Result | Notes |
|---|---|---|
| `bun test clients/nsh_desktop` | **PASS** | `2657 pass`, `2 todo`, `0 fail`, `167044 expect()` calls, `2659` tests across `76` files (`2.52s`) |
| `bun test tools/` | **PASS** | `777 pass`, `0 fail`, `20316 expect()` calls, `777` tests across `32` files (`11.72s`) |
| `bun run tools/check_no_excluded.ts` | **PASS** | `N40 ok: no excluded integration tokens found` |
| `bun run tools/proto_check.ts` | **PASS** | `violations: 0` |
| `bun run tools/cli_contract_check.ts` | **PASS** | N35 exit codes `[0, 1, 2, 3, 4, 5]`, `"schema_version": 1` present |
| `bun run tools/check_anon_features.ts` | **PASS** | `N30 ok: no auth/cookie or excluded markers in anonymous feature sources` |
| `bun run tools/check_audio_rt.ts` | **PASS** | `audio_rt ok: RT sources contain no alloc/lock/log/IO/IPC violations` |
| `bun run tools/check_no_raw_hex.ts` | **PASS** | `ok: no raw hex color literals in UI screens/controls` |
| `bun run tools/check_secrets_guard.ts` | **PASS** | `secrets guard ok: no committed secrets found` |
| `bun run tools/check_shared_tokens.ts` | **PASS** | `8/8 pairs exact match, 0 drift(s), 0 error(s)` |
| `bun run tools/check_nsh_desktop.ts` | **PASS** (exit 0) | `ok: nsh desktop guard passed (static scans + nsh check)` |
| `bun run tools/perf_budget_audit.ts` | **PASS** | `Violations: none` |
| `bun run tools/golden_scene_check.ts` | **PASS** | `"ok": true, "violations": []` (static/contract only, not GPU capture) |
| `bun run tools/canary_check.ts` | **PASS** (exit 0) | Offline dry-run |
| `bun run tools/release_package.ts --self-test --verify-mobile-matrix` | **PASS** | `"ok": true` (Android/iOS metadata, ATS, background audio, Ed25519 manifest integrity) |
| `bun run tools/check_wave6_wiring.ts` | **FAIL** (exit 1) | 3 orphan refs (`radio_engine`, `back_handler`, `insights_model`) + 6 contract C4 missing members in `app_controller.ts` (see Section 8) |
| C11 `audio_rt` tests (`test_boost_limiter`, `test_audio_rt`, `test_crossfade`) | **PASS** | Compiled with `cc -O2 -Wall -Wextra -Werror -std=c11` |
| Mirrored C shims `cmp` | **PASS** | `6/6 IDENTICAL` (`uds_shim.{h,c}`, `uds_poll.{h,c}`, `sqlite_shim.{h,c}`) |
| `blood check` / `blood lint` / `blood test --all-reaching` | **NOT RUN** in this pass | Historical `0.0.22` results in [docs/phase_status.md](phase_status.md) (`435/435`) |
| `cargo test --manifest-path clients/nsh_bridge/Cargo.toml` | **NOT RUN** in this pass | Historical results in [docs/phase_status.md](phase_status.md) (`41 passed`) |
| Remaining 14 C11 shim tests | **NOT RUN** in this pass | Commands listed in Section 7 |

---

## 2. Preet Desktop (`clients/nsh_desktop/`)

Entry & config: `NativeApp.tsx`, `nsh.json`, `package.json`, `theme.json`, `tsconfig.json`, `tsconfig.bun.json`.
Top-level `src/`: `shared_tokens.ts`, `themes.ts`, `kawarp_shader.ts` (+ `.test.ts`), `ytmusic_live.ts` (+ `.test.ts`), `jsx/{jsx-runtime,jsx-dev-runtime}.ts`.

### Native UI Modules (`clients/nsh_desktop/src/native/`)

| Subsystem | Files | Tests |
|---|---|---|
| Root wiring | `app_controller.ts`, `app_overlays.tsx`, `v1_props.ts` | `a11y_contract.test.ts`, `chrome_contract.test.ts`, `panels_contract.test.ts` |
| **Shell** (`shell/`) | `SidebarNav.tsx`, `TopBar.tsx`, `FloatingDock.tsx`, `BottomNavBar.tsx`, `shell_helpers.ts`, `shortcuts.ts` | `shell_helpers.test.ts`, `shortcuts.test.ts` |
| **Browse** (`browse/`) | `HomeView.tsx`, `SearchView.tsx`, `BrowseExploreView.tsx`, `CollectionDetailView.tsx`, `BrowsePrimitives.tsx`, `TrackCard.tsx`, `browse_helpers.ts` | `browse_helpers.test.ts` |
| **Player & Stage** (`player/`) | `NowPlayingStage.tsx`, `TransportBar.tsx`, `LyricsPanel.tsx`, `QueuePanel.tsx`, `MiniPlayer.tsx`, `OutputDevicesPopup.tsx`, `StageLyricsControls.tsx`, `StageMediaPane.tsx`, `DynamicBackground.tsx`, `player_helpers.ts`, `mini_player.ts`, `output_devices.ts`, `stage_media.ts`, `lyrics_export.ts`, `index.ts` | `player_helpers.test.ts`, `mini_player.test.ts`, `output_devices.test.ts`, `stage_media.test.ts`, `lyrics_export.test.ts` |
| **Library** (`library/`) | `LibraryView.tsx`, `LibraryPlaylistsTab.tsx`, `LibraryImportSheet.tsx`, `ListeningInsightsView.tsx`, `library_model.ts`, `library_shared.ts`, `playlist_io.ts` | `library_model.test.ts`, `playlist_io.test.ts` |
| **Account** (`account/`) | `AccountView.tsx`, `BrowserSignInView.tsx`, `ChannelSwitcher.tsx`, `CookieImportView.tsx`, `DeviceCodeSignInView.tsx`, `EmbeddedAuthWebView.tsx`, `SecurePasteField.tsx`, `SessionHealth.tsx`, `SignInSheet.tsx`, `SignOutSheet.tsx`, `account_model.ts`, `index.ts` | `account_model.test.ts`, `browser_signin_model.test.ts` |
| **Settings** (`settings/`) | `SettingsView.tsx`, `SettingsPrimitives.tsx`, `SettingsSectionsAudio.tsx`, `SettingsSectionsLook.tsx`, `settings_model.ts`, `index.ts` | `settings_model.test.ts` |
| **Insights** (`insights/`) | `ListeningInsightsView.tsx`, `insights_model.ts`, `index.ts` | `insights_model.test.ts` |
| **Onboarding** (`onboarding/`) | `OnboardingTour.tsx`, `onboarding_model.ts`, `index.ts` | `onboarding_model.test.ts` |
| **Command Palette** (`palette/`) | `CommandPalette.tsx`, `palette_model.ts`, `index.ts` | `palette_model.test.ts` |
| **Listen Together** (`rooms/`) | `ListenTogetherView.tsx`, `rooms_model.ts`, `index.ts` | `rooms_model.test.ts` |
| **Music Video** (`video/`) | `MusicVideoView.tsx`, `video_model.ts`, `index.ts` | `video_model.test.ts` |
| **Materials & Themes** (`materials/`) | `DynamicBackground.tsx`, `dynamic_background_model.ts`, `glass_policy.ts`, `themes_catalog.ts` | `dynamic_background_model.test.ts`, `glass_policy.test.ts`, `themes_catalog.test.ts` |
| **Icons** (`icons/`) | `PreetIcons.tsx` | — |
| **Platform** (`platform/`) | `back_handler.ts`, `back_stack.ts`, `breakpoints.ts`, `haptics.ts`, `insets_and_targets.ts`, `material_policy.ts`, `media_session.ts`, `nsh_adapter.ts`, `platform_provider.ts`, `platform_types.ts`, `index.ts` | `back_and_adapter.test.ts`, `breakpoints.test.ts`, `haptics.test.ts`, `insets_and_targets.test.ts`, `material_and_insets.test.ts`, `media_session.test.ts`, `nsh_adapter.test.ts`, `platform_core.test.ts` |

### Runtime, API & Domain Models (`clients/nsh_desktop/src/{runtime,api,model}/`)

- **Runtime (`runtime/`):** `desktop_runtime.ts`, `media_service.ts`, `playback_controller.ts`, `progress_bus.ts`, `nav_store.ts`, `session_prefs.ts`, `store_client.ts`, `auth_client.ts`, `local_library_client.ts`, `radio_engine.ts` — each has a matching `*.test.ts`, plus `wave1_runtime.test.ts`.
- **API (`api/`):** `browse.ts`, `catalog.ts`, `lyrics.ts`, `lyrics_export.ts`, `lyrics_providers.ts`, `lyrics_translit.ts`, `sponsorblock_ryd.ts`, `swr_cache.ts` — each has a matching `*.test.ts`.
- **Models (`model/`):** `v1_contracts.ts`, `player_model.ts`, `ab_loop.ts`, `artist_follow.ts`, `buffer_tuner.ts`, `collab_playlist.ts`, `eq_presets.ts`, `i18n.ts`, `listening_insights.ts`, `listening_recap.ts`, `local_dedupe.ts`, `local_track.ts`, `lufs_normalize.ts`, `lyric_bookmarks.ts`, `mood_mix.ts`, `offline_queue_model.ts`, `queue_snapshot_io.ts`, `share_card_svg.ts`, `share_links.ts`, `sleep_timer_model.ts`, `smart_playlists.ts`, `smart_radio.ts`, `storage_manager.ts`, `waveform_scrubber.ts` — every module except `v1_contracts.ts` has a matching `*.test.ts`.

---

## 3. Media Bridge & Tooling (`tools/bridge/`, `tools/`)

- **Bridge server & launcher:** `tools/dev_media_bridge.ts`, `tools/launch_preet_desktop.ts`, `tools/local_store.ts` (+ `.test.ts`), `tools/auth_vault.ts` (+ `.test.ts`).
- **Bridge modules (`tools/bridge/`):** `security.ts`, `innertube_resolver.ts`, `mpv_engine.ts`, `stream_proxy.ts`, `playback_state.ts`, `local_folder_scanner.ts`, `local_library.ts`, `offline_downloads.ts`, `routes_local.ts`, `routes_local_folders.ts`, `routes_store_auth.ts`, `macos_webkit_cookies.ts`, `media_keys.ts`, `os_media_session.ts`. All except `routes_store_auth.ts` have matching `*.test.ts` (plus `tools/bridge_security.test.ts`).
- **TLS negative-cert harness (`tools/tls_harness/`):** `fixtures.ts`, `harness.ts`, `README.md`, `tls_harness.test.ts`.
- **Static & contract guards (`tools/`):** `check_no_excluded.ts`, `proto_check.ts`, `cli_contract_check.ts`, `check_anon_features.ts`, `check_audio_rt.ts`, `check_no_raw_hex.ts`, `check_secrets_guard.ts`, `check_shared_tokens.ts`, `check_nsh_desktop.ts`, `check_wave6_wiring.ts`, `perf_budget_audit.ts`, `golden_scene_check.ts` — each has a matching `*.test.ts`.
- **E2E, fuzz, canary & release (`tools/`):** `e2e_daemon_smoke.ts`, `fuzz_smoke.ts`, `canary_check.ts` (+ `.test.ts`), `release_package.ts` (+ `.test.ts`), `verify_preetd_live.ts` (+ `.test.ts`).

---

## 4. Audio RT & DSP (`packages/audio_rt/`, `packages/core/audio_policy/`)

- **C11 RT sources:** `packages/audio_rt/boost_limiter.{h,c}`, `crossfade.{h,c}`, `miniaudio_out.c`, `spsc_ring.h`.
- **Blood FFI & policy:** `packages/audio_rt/src/audio_ffi.blood` (+ `audio_ffi_tests.blood`), `packages/core/audio_policy/src/policy.blood` (+ `audio_policy_tests.blood`).
- **Verified C11 test output (this turn):**
  - `test_boost_limiter`: `la=240 frames (5.00 ms)`, `0dBFS 1kHz @ 200% -> sp=-1.000 dBFS, tp=-1.000 dBTP, GR=7.02 dB`, `Nyq/4 +3dBTP impulse @ 200% -> sp=-3.627 dBFS, tp=-1.000 dBTP`, `100%->200%->100% step -> max_delta=0.07831, steady_GR=0.0000 dB`.
  - `test_audio_rt`: SPSC wraparound, `5625 blocks @ 48kHz 200% -> peak=-1.000 dBFS, GR=7.02 dB, underruns=0, seq=5625`, underrun zero-fill & short-read `count=2`, clamp-before-unmute & non-finite guards.
  - `test_crossfade`: `crossfade tests passed`.
- **Static RT guard:** `tools/check_audio_rt.ts` → `audio_rt ok: RT sources contain no alloc/lock/log/IO/IPC violations`.

---

## 5. Blood Core Workspace (`workspace.blood` — 36 members)

| Group | Package Path | Key Source / Shim Files | Test File(s) |
|---|---|---|---|
| **Contract** | `packages/contract` | `src/{capabilities,commands,errors,events,media,playback,queue,visual}.blood` | — |
| **Services** | `packages/services` | `src/{audio,auth,cookies,extraction,storage,vault_ffi}.blood`, `vault_shim.{h,c}` | `auth_tests.blood`, `services_tests.blood`, `vault_ffi_tests.blood`, `tests/vault_shim_test.c` |
| **HTTP / TLS** | `packages/services/http` | `src/{cookies,http,platform_tls,redact}.blood`, `curl_tls_shim.{h,c}`, `TLS_NEGATIVE_CERT_MATRIX.md` | `platform_tls_tests.blood`, `tls_gate_tests.blood`, `tests/curl_tls_shim_test.c`, `tests/curl_tls_loopback_test.c` |
| **Updater** | `packages/services/updater` | `src/{updater,updater_ffi}.blood`, `ed25519_verify.{h,c}`, `updater_lock.{h,c}` | `updater_tests.blood`, `updater_ffi_tests.blood`, `tests/ed25519_verify_test.c`, `tests/updater_lock_test.c` |
| **Daemon** | `packages/daemon` | `src/{codec,proto_codec,server,session}.blood`, `uds_shim.{h,c}`, `uds_poll.{h,c}`, `win_pipe_shim.{h,c}` | `daemon_tests.blood`, `proto_codec_tests.blood`, `tests/uds_shim_test.c`, `tests/uds_poll_test.c`, `tests/win_pipe_shim_test.c` |
| **Daemon UDS FFI** | `packages/daemon_uds_ffi` | `src/uds_ffi.blood`, mirrored `uds_shim.{h,c}`, `uds_poll.{h,c}` | `uds_ffi_tests.blood` |
| **Daemon Host** | `packages/daemon_host` | `src/host.blood` | `host_tests.blood` |
| **Core: Appearance** | `packages/core/{palette,theme,theme_store}` | `palette.blood`, `theme.blood`, `registry.blood` | `theme_store_tests.blood` |
| **Core: Playback & Queue** | `packages/core/{queue,audio_policy,player}` | `queue.blood`, `policy.blood`, `coordinator.blood`, `video_lease.blood`, `video_watch.blood`, `mpv_adapter.{h,c}` | `audio_policy_tests.blood`, `player_tests.blood`, `video_lease_tests.blood`, `video_watch_tests.blood`, `tests/mpv_adapter_test.c` |
| **Core: Content** | `packages/core/{lyrics,features,local_folders,playlist_ops}` | `lyrics.blood`, `{offline,opml,ryd,sponsorblock}.blood`, `scanner.blood`, `playlist.blood` | `features_tests.blood`, `local_folders_tests.blood`, `playlist_tests.blood` |
| **Core: Storage & State** | `packages/core/{db_schema,storage_live,storage_sqlite_ffi,settings,sync_state}` | `{schema,migrations}.blood`, `store.blood`, `sqlite_shim.{h,c}` (mirrored), `sqlite_ffi.blood`, `settings.blood`, `sync.blood` | `db_schema_tests.blood`, `storage_live_tests.blood`, `sqlite_ffi_tests.blood`, `settings_tests.blood`, `sync_tests.blood`, `tests/{sqlite_shim,wal_stress,backup_migration}_test.c` |
| **InnerTube / PO / Transport** | `packages/{innertube,potoken,transport}` | `{browse,crawler,envelope,matrix,player}.blood`, `cache.blood`, `{direct_range,sabr_ump,stream_source}.blood` | `innertube_tests.blood`, `potoken_tests.blood`, `transport_tests.blood` |
| **Solver FFI** | `packages/solver_ffi` | `src/solver.blood`, `quickjs_shim.{h,c}` | `test_quickjs_shim.c` |
| **Runtime** | `packages/runtime` | `src/{android_exports,handle_table}.blood`, `preet_core_abi.h`, `preet_host_registry.{h,c}` | `runtime_tests.blood`, `tests/preet_host_registry_test.c` |
| **Audio RT** | `packages/audio_rt` | See Section 4 | See Section 4 |
| **E2E & Fuzz** | `packages/e2e_tests` | — | `e2e_tests.blood`, `fuzz_smoke_tests.blood` |
| **Blood UI** | `clients/blood_ui/{platform,ui}` | `capabilities.blood`, `CAPABILITY_MATRIX.md`, `{components,gallery,glass,p3_screens}.blood` | `ui_tests.blood` |
| **CLI / TUI** | `clients/{cli,tui}` | `cli.blood`, `tui.blood` | `cli_tests.blood`, `tui_tests.blood` |
| **Apps** | `apps/{preet,preetd,preet_ui}` | `apps/preet/src/main.blood`, `apps/preetd/src/{main,live,sqlite_settings}.blood`, `apps/preet_ui/src/main.blood` | `cli_app_tests.blood`, `daemon_app_tests.blood`, `sqlite_settings_tests.blood`, `ui_app_tests.blood` |

Protocol & config: [proto/preet_ipc.proto](../proto/preet_ipc.proto), `config/solver_manifest.json`, `config/appearance/{tokens,themes,community_themes,editorial_palettes}.json`.

---

## 6. NSH Rust Bridge & Mobile / Packaging

- **NSH Rust Bridge (`clients/nsh_bridge/`):** `Cargo.toml`, `nsh.json`, `theme.json`, `src/{main,p3_screens,themes_gallery,transport_uds,ui_shell}.rs`.
- **Android (`platform/android/preet-core/`):** `build.gradle.kts`, `settings.gradle.kts`, `consumer-rules.pro`, `src/main/AndroidManifest.xml`, `src/main/cpp/{CMakeLists.txt,preet_jni.c}`, Kotlin bridges under `src/main/kotlin/dev/preet/music/core/`:
  - `Media3LifecycleBridge.kt`, `MiniPlayerController.kt`, `PreetCoreBridge.kt`, `PreetDspAudioProcessor.kt`, `PreetPackagingContract.kt`, `SafFolderBridge.kt`, `VideoLeaseBridge.kt`.
  - Target matrix: `dev.preet.music` (`dev.preet.music.core`), `arm64-v8a` only, `minSdk 28`, `compileSdk 36`, `preet-core-release.aar`.
- **iOS (`platform/ios/`):** `Info.plist.template`, `Preet.entitlements.template`, `README.md` (`min_ios_version: 16.0`, `UIBackgroundModes: ["audio"]`, `NSAllowsArbitraryLoads: false`; templates only — no `.xcodeproj` or `.ipa` yet).
- **Packaging (`packaging/`):** `mobile_release_matrix.json`, `preet.desktop`, `preetd.service`.

---

## 7. Copy-Pasteable Test & Guard Commands

### Bun Tests & Static Guards

```bash
bun test clients/nsh_desktop
bun test tools/

# Standalone guards (all exit 0 except check_wave6_wiring.ts — see Section 8)
bun run tools/check_no_excluded.ts
bun run tools/proto_check.ts
bun run tools/cli_contract_check.ts
bun run tools/check_anon_features.ts
bun run tools/check_audio_rt.ts
bun run tools/check_no_raw_hex.ts
bun run tools/check_secrets_guard.ts
bun run tools/check_shared_tokens.ts
bun run tools/check_nsh_desktop.ts
bun run tools/perf_budget_audit.ts
bun run tools/golden_scene_check.ts
bun run tools/canary_check.ts
bun run tools/check_wave6_wiring.ts

# Mobile matrix & reproducible release self-test
bun run tools/release_package.ts --self-test --verify-mobile-matrix
```

### Blood Workspace & NSH Rust Bridge

```bash
blood check
blood lint
blood test --all-reaching
cargo test --manifest-path clients/nsh_bridge/Cargo.toml
```

### C11 Shims (bash & zsh safe — direct flags)

```bash
OUT=$(mktemp -d) && trap 'rm -rf "$OUT"' EXIT

# Verified PASS in this snapshot:
cc -O2 -Wall -Wextra -Werror -std=c11 packages/audio_rt/boost_limiter.c packages/audio_rt/test_boost_limiter.c -lm -o "$OUT/test_boost_limiter" && "$OUT/test_boost_limiter"
cc -O2 -Wall -Wextra -Werror -std=c11 packages/audio_rt/boost_limiter.c packages/audio_rt/miniaudio_out.c packages/audio_rt/test_audio_rt.c -lm -o "$OUT/test_audio_rt" && "$OUT/test_audio_rt"
cc -O2 -Wall -Wextra -Werror -std=c11 packages/audio_rt/crossfade.c packages/audio_rt/test_crossfade.c -lm -o "$OUT/test_crossfade" && "$OUT/test_crossfade"

# Remaining C11 shim tests (see .github/workflows/ci.yml):
cc -O2 -Wall -Wextra -Werror -std=c11 packages/daemon/uds_shim.c packages/daemon/tests/uds_shim_test.c -o "$OUT/uds_shim_test" && "$OUT/uds_shim_test"
cc -O2 -Wall -Wextra -Werror -std=c11 packages/daemon/uds_shim.c packages/daemon/uds_poll.c packages/daemon/tests/uds_poll_test.c -o "$OUT/uds_poll_test" && "$OUT/uds_poll_test"
cc -O2 -Wall -Wextra -Werror -std=c11 packages/daemon/win_pipe_shim.c packages/daemon/tests/win_pipe_shim_test.c -o "$OUT/win_pipe_shim_test" && "$OUT/win_pipe_shim_test"
cc -O2 -Wall -Wextra -Werror -std=c11 packages/services/vault_shim.c packages/services/tests/vault_shim_test.c -o "$OUT/vault_shim_test" && "$OUT/vault_shim_test"
cc -O2 -Wall -Wextra -Werror -std=c11 packages/services/updater/updater_lock.c packages/services/updater/tests/updater_lock_test.c -o "$OUT/updater_lock_test" && "$OUT/updater_lock_test"
cc -O2 -Wall -Wextra -Werror -std=c11 packages/services/updater/ed25519_verify.c packages/services/updater/tests/ed25519_verify_test.c -o "$OUT/ed25519_verify_test" && "$OUT/ed25519_verify_test"
cc -O2 -Wall -Wextra -Werror -std=c11 packages/core/player/mpv_adapter.c packages/core/player/tests/mpv_adapter_test.c -o "$OUT/mpv_adapter_test" && "$OUT/mpv_adapter_test"
cc -O2 -Wall -Wextra -Werror -std=c11 packages/solver_ffi/quickjs_shim.c packages/solver_ffi/test_quickjs_shim.c -o "$OUT/test_quickjs_shim" && "$OUT/test_quickjs_shim"
cc -O2 -Wall -Wextra -Werror -std=c11 -Ipackages/runtime packages/runtime/preet_host_registry.c packages/runtime/tests/preet_host_registry_test.c -o "$OUT/preet_host_registry_test" && "$OUT/preet_host_registry_test"
cc -O2 -Wall -Wextra -Werror -std=c11 packages/services/http/curl_tls_shim.c packages/services/http/tests/curl_tls_shim_test.c -o "$OUT/curl_tls_shim_test" && "$OUT/curl_tls_shim_test"
cc -O2 -Wall -Wextra -Werror -std=c11 -DPREET_HTTP_USE_LIBCURL packages/services/http/curl_tls_shim.c packages/services/http/tests/curl_tls_loopback_test.c -lcurl -o "$OUT/curl_tls_loopback_test" && "$OUT/curl_tls_loopback_test"
cc -O2 -Wall -Wextra -Werror -std=c11 -DPREET_USE_SQLITE3 packages/core/storage_live/sqlite_shim.c packages/core/storage_live/tests/sqlite_shim_test.c -lsqlite3 -o "$OUT/sqlite_shim_test" && "$OUT/sqlite_shim_test"
cc -O2 -Wall -Wextra -Werror -std=c11 -DPREET_USE_SQLITE3 packages/core/storage_live/sqlite_shim.c packages/core/storage_live/tests/wal_stress_test.c -lsqlite3 -lpthread -o "$OUT/wal_stress_test" && "$OUT/wal_stress_test"
cc -O2 -Wall -Wextra -Werror -std=c11 -DPREET_USE_SQLITE3 packages/core/storage_live/sqlite_shim.c packages/core/storage_live/tests/backup_migration_test.c -lsqlite3 -o "$OUT/backup_migration_test" && "$OUT/backup_migration_test"
```

### Mirrored C Shims Check

```bash
cmp packages/daemon/uds_shim.h packages/daemon_uds_ffi/uds_shim.h
cmp packages/daemon/uds_shim.c packages/daemon_uds_ffi/uds_shim.c
cmp packages/daemon/uds_poll.h packages/daemon_uds_ffi/uds_poll.h
cmp packages/daemon/uds_poll.c packages/daemon_uds_ffi/uds_poll.c
cmp packages/core/storage_live/sqlite_shim.h packages/core/storage_sqlite_ffi/sqlite_shim.h
cmp packages/core/storage_live/sqlite_shim.c packages/core/storage_sqlite_ffi/sqlite_shim.c
```

---

## 8. Known Gaps & Open Items (Honest Scope)

1. **`tools/check_wave6_wiring.ts` exits `1`** with:
   - 3 orphan refs: `radio_engine.ts`, `back_handler.ts`, `insights_model.ts`.
   - 6 contract C4 missing members in `clients/nsh_desktop/src/native/app_controller.ts`: `onboardingOpen`, `dismissOnboarding`, `insightsOpen`, `setInsightsOpen`, `retryActiveTrack`, `playActiveOfflineFallback`.
2. **2 `todo` tests in `clients/nsh_desktop/`:**
   - Bluetooth/AirPods wireless latency hint in devices popup.
   - Active output sample-rate display (e.g. `48 kHz`) in devices popup.
3. **Blood toolchain skew:** [workspace.blood](../workspace.blood) and local CLI use `0.0.28`, while [.github/workflows/ci.yml](../.github/workflows/ci.yml) still pins `BLOOD_VERSION: "0.0.22"`.
4. **Unverified in this snapshot:** human visual/audio acceptance ([docs/preet_v1_manual_acceptance.md](preet_v1_manual_acceptance.md)), Android `.aar` device soak, iOS `.xcodeproj`/`.ipa` build, Windows named-pipe/WinCred host execution, and live GPU screenshot capture.

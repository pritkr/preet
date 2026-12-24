# Blood UI Platform Capability & Per-OS Graduation Matrix

Status of `pkg/ui`, NSH bridge, and native platform capabilities for **Preet** on Blood `0.0.22`. Contract consumed:
`preet_contract.VisualCapabilities` / `RenderTier` / `BgMode` from `packages/contract/src/visual.blood`.

- **Verified**: stated in `docs/architecture_and_build_plan.md`, `docs/research_report.md`, or verified in the `0.0.22` API/test suite.
- **Verify on target**: framework/seam API exists, but requires a physical host / live OS daemon / GPU window runtime to verify end-to-end.

## Rendering & Input Capability Matrix

| Capability | macOS (15+ arm64) | Linux (x86-64-v3 / arm64) | Windows (x86-64) | Android (`arm64-v8a`, `minSdk 28+`) | Blood UI contract flag / notes |
| --- | --- | --- | --- | --- | --- |
| Text shaping | Host-backed `ui.engine.HostTextOps` / `HostText` (`measure_text`, `paint_text`, `FieldLine.shape`); bidi via `ui.bidi_offsets` + `ui.tokens.RichLayout` | Same API; **verify on target** | Same API; **verify on target** (experimental) | Android HarfBuzz / Compose `Text` with `Noto Sans Devanagari` fallback (`lineHeight >= 1.45×`) | `bidirectional_shaping = true`; `word_text_attributes = false` on Blood UI — split karaoke strictly by whole word (`active_word` / `lit_words`, zero `lit_chars`). |
| Image upload | `ui.WindowHost.upload_external` → `ui.ExternalSlot` → `v.image`; `CAP_EXTERNAL_TEX` in `CAP_MAC_ALL` | **Verify on target** (`CAP_EXTERNAL_TEX`); `pkg/image` decodes/resizes locally | **Verify on target** (experimental host) | Native GPU texture / `RuntimeShader` (API 33+) or Bitmap/GL texture (API 28–32) | `textured_background = true` only when external texture upload is available; otherwise tiers fall back to D/E. |
| IME composition | `CAP_IME` in `CAP_MAC_ALL`; `ui.TextField.commit_ime`, `InputKind.Composing` | **Verify on target** (`CAP_IME`) | **Verify on target** (experimental) | Native Android IME (`InputMethodManager`) | `ime_composition`: default probe `true`, clear when host lacks `CAP_IME`. |
| Pointer & touch | `Left/Right/Middle`, `Down/Move/Up/Wheel` (`dx`/`dy`), context menus | Same API; **verify on target** | Same API; **verify on target** | Touch-first (`>=48dp` targets), edge-to-edge gestures, mini-player swipe | Desktop uses adaptive grids + `Show all` (zero horizontal carousels). |
| `v.canvas` mesh | **128 tris / 256 strokes** hard cap (`CTX_TRIS = 128`, `CTX_STROKES = 256`) | Same | Same | Native Vulkan/GLES Kawarp 24×36 (1,728 tris) via Kotlin host / NSH Android | `custom_vertex_stage = false` in Blood UI `v.canvas` (cannot run 1,280-tri Tier A mesh directly). |
| Frost / glass | `CAP_GLASS` in `CAP_MAC_ALL` (`ui.Window.set_glass`, `QUAD_FROST`) | **No NativeFrost / SampledFrost** → opaque tint fallback (`0.90–0.98`) | **No NativeFrost / SampledFrost** → opaque tint fallback (`0.90–0.98`) | API 31+ `RenderEffect` blur on chrome only; API 28–30 opaque tint fallback (`0.90–0.98`) | Keep 1px specular hairline (dark top white 20%, light top white 76%) + subtle elevation shadow; **zero blur inside virtual lists / track rows / album tiles**. |
| Reduced motion | `ui.MotionPref.Full/Reduced/Instant`, `ui.canvas.Time.reduced` | Same | Same | `Settings.Global.ANIMATOR_DURATION_SCALE == 0` | When true, Kawarp resolves to static Tier C (`0 Hz` motion). |
| Reduced transparency | App calls `ui.GlassKnobs.off()` / opaque tint fallback | Same | Same | Opaque tint fallback (`0.90–0.98`) | Treat frost unavailable and clamp via `glass_tint_alpha(false, base)`. |
| Accessible text | `CAP_A11Y` in `CAP_MAC_ALL` (`ui.engine.A11yNode`) | **Verify on target** (`CAP_A11Y`) | **Verify on target** (experimental) | TalkBack / `semantics` nodes + `contentDescription` | Solid 100%-opacity `InkRamp` (`>=4.5:1` worst-case) on every OS. |

## Initial Rendering Tier Ladder

`select_render_tier(probe_default_capabilities(), .Kawarp) == .TierBFieldTexture` (when reduced motion is off).

- **Tier A — Native GPU Kawarp mesh:** 32×20 (1,280 tris) desktop / 24×36 (1,728 tris) Android; available via NSH / native GPU host, not Blood UI `v.canvas`.
- **Tier B — Prepared dynamic field texture (initial Blood UI target):** 96×54 landscape / 54×96 portrait, 16×12 CPU grid, `<=12 Hz` playing / `<=6 Hz` browse / `0 Hz` paused. Disabled under reduced motion → Tier C.
- **Tier C — Static filtered artwork:** `CoverStatic` / `CoverFullbleed` or Kawarp under reduced motion.
- **Tier D — Analytical gradient:** `AccentGradient` or fallback when `textured_background` is unavailable.
- **Tier E — Solid foundation:** `Solid` mode always.

## Per-OS Graduation Matrix (`macOS` / `Linux` / `Windows` / `Android`)

| Dimension | macOS (`arm64`, 15+) | Linux (`x86-64-v3` / `arm64`) | Windows (`x86-64`) | Android (`arm64-v8a`, `minSdk 28+`) |
| --- | --- | --- | --- | --- |
| **Default Shipping UI** | NSH desktop shell (`clients/nsh_bridge`) while `pkg/ui` matures; Blood UI target Tier B | NSH desktop shell + TUI (`clients/tui`) + CLI (`apps/preet`); Blood UI target Tier B | NSH desktop shell (Windows host experimental); Blood UI blocked on upstream Windows `pkg/ui` host | Thin Kotlin + Media3 host (`platform/android/preet-core`) + NSH Android |
| **IPC Transport** | POSIX UDS (`uds_shim` / `uds_poll`, `0600` dir) — **runtime verified on Linux**, verify on macOS host | POSIX UDS (`uds_shim` / `uds_poll`, `0600` dir) — **runtime verified** (`e2e_daemon_smoke.ts`) | Named pipe (`win_pipe_shim`, `PIPE_REJECT_REMOTE_CLIENTS`, owner-SID SDDL DACL, `u32_le` framing) — **contract-tested on Linux, unverified on Windows host** | In-process JNI (`preet_jni.c` / `PreetCoreBridge.kt`) — **blocked on Android SDK/NDK** |
| **Secret Vault** | macOS Keychain (`vault_shim.c -DPREET_VAULT_USE_KEYCHAIN`) — **unverified on macOS host** | Fail-closed (`vault_shim.c`); link `libsecret` on target desktop — **fail-closed verified** | Windows Credential Manager (`vault_shim.c -DPREET_VAULT_USE_WINCRED`, `CRED_TYPE_GENERIC`) — **target-format contract tested on Linux, unverified on Windows host** | Android Keystore (`EncryptedSharedPreferences`/Keystore) — **blocked on Android SDK** |
| **Audio Engine** | `miniaudio_out.c` + 4× oversampled `-1.0 dBTP` boost limiter — **compile & RT DSP verified**, verify hardware audio | `miniaudio_out.c` + 4× oversampled `-1.0 dBTP` limiter — **compile & RT DSP verified**, verify hardware audio | `miniaudio_out.c` WASAPI backend — **unverified on Windows host** | Media3 `PreetDspAudioProcessor` (JNI to `boost_limiter.c`) + `Media3LifecycleBridge` — **blocked on Android SDK** |
| **Video Watch (`VideoPresentationLease`)** | `mpv_adapter.c` (`-DPREET_USE_LIBMPV`, `ytdl=no`, `cookies=no`, `AnonymousOnly`) — **absent-backend fallback verified**, verify with `libmpv` | `mpv_adapter.c` (`-DPREET_USE_LIBMPV`) — **absent-backend fallback verified**, verify with `libmpv` | `mpv_adapter.c` (`-DPREET_USE_LIBMPV`) — **unverified on Windows host** | `VideoLeaseBridge.kt` + Media3 surface (`N25`/`N26`/`N27`, `AnonymousOnly`) — **blocked on Android SDK** |
| **Updater (`Ed25519` + `SHA-256`)** | `ed25519_verify.c` + `updater_lock.c` + `.prev` rollback + 5s offline probe — **unit/C11/Blood verified** | Same + `packaging/preet.desktop` & `preetd.service` — **unit/C11/Blood verified** | Same (atomic swap semantics to verify on Windows NTFS) — **unverified on Windows host** | Play/APK distribution (in-app binary swap disabled) |
| **Graduation Gate (Blood UI → Default)** | Must pass live `ui.WindowHost.capabilities()` (`ExternalTex`, `Glass`, `A11y`, `Ime`), 96-screenshot GPU QA, 60 fps scroll, Devanagari shaping | Must pass `wgpu-native` + Vulkan + opaque tint (`0.90–0.98`) QA, 96-screenshot GPU QA, keyboard/IME | Must wait for non-experimental upstream Blood Windows host + Windows CI green + live Win32 named-pipe/WinCred verification | Thin Kotlin + Media3 host remains primary; must pass `arm64-v8a` `.aar` build + 2-week physical device soak |

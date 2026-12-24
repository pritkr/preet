# Blood UI Platform Capability Matrix

Status of `pkg/ui` desktop capabilities for Preet's Blood UI. Contract consumed:
`preet_contract.VisualCapabilities` / `RenderTier` / `BgMode` from
`packages/contract/src/visual.blood`.

- **Verified**: stated in `docs/architecture_and_build_plan.md`,
  `docs/research_report.md`, or the shipped `v0.0.21` `pkg.sig` API surface.
- **Verify on target**: framework API exists, but the host backend must report
  the corresponding `ui.WindowHost.capabilities()` bit at runtime.

| Capability | macOS (15+ arm64) | Linux (x86-64-v3 / arm64) | Windows | Blood UI contract flag / notes |
| --- | --- | --- | --- | --- |
| Text shaping | Host-backed `ui.engine.HostTextOps` / `HostText` (`measure_text`, `paint_text`, field `FieldLine.shape`); bidi via `ui.bidi_offsets` + `ui.tokens.RichLayout` rtl lines | Same API; **verify on target** | Same API; **verify on target** (experimental) | `bidirectional_shaping = true`; `word_text_attributes = false` because `v.text` is single-style and `ui.tokens.RichDoc` spans/tags are not exposed as a `ui.View` leaf — split karaoke by word node or `paint_text` runs (no `lit_chars`). |
| Image upload | Yes: `ui.WindowHost.upload_external` (RGBA8/BGRA8 pixels) → `ui.ExternalSlot` → `ui.ImageId.external` → `v.image`; `CAP_EXTERNAL_TEX` (`HostCap.ExternalTex`) is in `CAP_MAC_ALL` | **Verify on target** (`CAP_EXTERNAL_TEX` bit); `pkg/image` decodes/resizes locally | **Verify on target** (experimental host) | `textured_background = true` only when external texture upload is available; otherwise runtime probe should clear it and tiers fall back to D/E. |
| IME composition | Yes: `CAP_IME` in `CAP_MAC_ALL`; `ui.TextField.commit_ime`, `InputKind.Composing`, `ui.WindowHost.set_ime_cursor/ime_preedit/ime_commit` | **Verify on target** (`CAP_IME`); framework path complete | **Verify on target** (experimental) | `ime_composition`: default probe `true`, clear when host lacks `CAP_IME`. |
| Pointer | `ui.Button.Left/Right/Middle`, `InputKind.Down/Move/Up/Wheel` (incl. `dx`/`dy`), `v.on_click`, `v.on_drag`, `v.on_input`; host delivers events | Same API; **verify on target** | Same API; **verify on target** | `secondary_pointer_button = true` (right-click context menus supported at framework level); `horizontal_scroll = true` (Wheel `dx` + scroll view), though desktop layouts use adaptive grids + `Show all`, not carousels. |
| `v.canvas` mesh | **128 tris / 256 strokes** hard cap: `ui.canvas.CTX_TRIS = 128`, `CTX_STROKES = 256` | Same | Same | `custom_vertex_stage = false`: Tier A Kawarp grid needs **1,280 tris** (32×20 desktop) / 1,728 tris (24×36 Android), so Blood UI cannot run Tier A on `v.canvas`. |
| Frost / glass | `CAP_GLASS` (`HostCap.Glass`) in `CAP_MAC_ALL`: `ui.Window.set_glass`, `ui.GlassKnobs`, `QUAD_FROST`, render-plan `Glass`/`Backdrop` passes | **No NativeFrost / SampledFrost** → opaque tint fallback | **No NativeFrost / SampledFrost** (experimental) → opaque tint fallback | `glass_tint_alpha(false, base)` clamps tint to **0.90–0.98**; keep 1px specular hairline (dark top white 20%, light top white 76%) + subtle elevation shadow; **zero blur inside virtual lists**. Default probe sets `native_frost = false`, `backdrop_sampling = false`; macOS may override from host probe. |
| Reduced motion | `ui.MotionPref.Full/Reduced/Instant`, `ui.canvas.Time.reduced`; `CAP_REDUCE_MOTION` bit is reserved in v0.0.21, so app/state sets preference | Same | Same | `reduced_motion` is an **active preference flag** (default `false`); when true, Kawarp resolves to static Tier C. |
| Reduced transparency | No host preference probe; app calls `ui.GlassKnobs.off()` / opaque tint fallback | Same | Same | `reduced_transparency` default `false`; when true, treat as frost unavailable and use `glass_tint_alpha(false, base)`. |
| Accessible text | `CAP_A11Y` in `CAP_MAC_ALL`; semantic tree (`ui.engine.A11yNode`, roles, labels/values), `WindowHost.a11y_update/a11y_announce` | **Verify on target** (`CAP_A11Y`) | **Verify on target** (experimental) | `accessible_text`: default probe `true`; UI keeps semantic tree regardless. |

## Initial Rendering Target

`select_render_tier(probe_default_capabilities(), .Kawarp) == .TierBFieldTexture`
(assuming no reduced-motion preference).

- **Tier A — Native GPU Kawarp mesh**: requires `custom_vertex_stage && textured_background` (32×20 = 1,280 tris desktop / 24×36 = 1,728 tris Android, vertex-shader warp). **Not reachable on Blood UI** while `v.canvas` caps at 128 tris.
- **Tier B — Prepared dynamic field texture** (**initial Blood UI target**): **96×54 landscape / 54×96 portrait**, 16×12 CPU grid, uploaded as an external texture (not a triangle mesh); refresh **≤12 Hz playing / ≤6 Hz browse / 0 Hz paused**. Disabled under reduced motion (falls to Tier C).
- **Tier C — Static filtered artwork**: cover modes (`CoverStatic`, `CoverFullbleed`) with texture support, or Kawarp under reduced motion; recomputed on track/theme/resize.
- **Tier D — Analytical gradient**: `AccentGradient` always, or any cover/Kawarp mode when `textured_background` is unavailable (uses `AmbientSeeds` `top_left/top_right/bottom_left/bottom_right`).
- **Tier E — Solid foundation**: `Solid` mode always.

## Platform Notes

- **macOS 15+ arm64**: full `pkg/ui` desktop host (`CAP_MAC_ALL = 0x7FFF` covers Tris, Icons, Glass, Haptics, Hotkeys, ExternalTex, ShaderReload, UiScale, PanelOrigin, LayerOverlay, ScreenSharePriv, DockIcon, HideToApp, A11y, Ime). This is the reference desktop target.
- **Linux**: Blood UI needs Clang 19 + `wgpu-native` v29 + Vulkan (research report); glass/frost falls back to opaque 0.90–0.98 tint. Check `ui.WindowHost.capabilities()` for ExternalTex/A11y/Ime before enabling those flags. No horizontal-carousel UI; adaptive grids only.
- **Windows**: host is **experimental** in Blood `v0.0.21` (docs/research). Expect frost unavailable (tinted 0.90–0.98 fallback); gate ExternalTex/A11y/Ime on the runtime capability bits. If external texture upload is missing, Kawarp/cover tiers fall through to Tier D (analytical gradient) and `Solid` to Tier E. No blur in virtual lists on any platform.
- `probe_default_capabilities()` is the conservative cross-platform baseline used when no host probe is wired yet. Runtime hosts should start from it and apply `ui.WindowHost.capabilities()` + user preference overrides.

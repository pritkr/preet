# Preet NSH bridge (`clients/nsh_bridge/`)

Thin reference shell for **Preet** (`dev.preet.music`) on NSH desktop and NSH Android.
It owns **zero business logic**: no auth, catalog, playback, queue, lyrics or palette
state. All state stays in `preetd` / `preet-core`, and `src/main.rs` only defines the
transport seam and the host visual-capability report.

## Files

| File | Purpose |
|---|---|
| `nsh.json` | NSH manifest: `Preet`, `dev.preet.music`, `0.1.0`, `minRuntime: "0.12.0"`, Studio theme. No iOS host. |
| `theme.json` | NSH theme tokens (`cssVars`) bridged from Astra's Studio editorial system (Graphite dark/light). |
| `Cargo.toml` | `preet-nsh-bridge` crate, zero dependencies. |
| `src/main.rs` | `BridgeTransport` seam, `TransportEndpoint`, `VisualCapabilityReport`, Tier A→E selector. |

## Transport seam

- **Desktop** connects to the per-user `preetd` daemon over a Unix domain socket
  (`0600`, peer credentials checked) or a Windows named pipe (user-SID DACL,
  `PIPE_REJECT_REMOTE_CLIENTS`). Frames are length-delimited Protobuf v3
  (`proto/preet_ipc.proto`, `u32` LE length + payload, 1 MiB cap). No cookies,
  `SAPISID`, PO tokens or signed URLs cross this boundary.
- **Android** loads the local `preet-core.aar` (`arm64-v8a`, `minSdk 28`+) in-process
  and calls its eight C ABI exports (`preet_abi_version`, `preet_create`, `preet_submit`,
  `preet_poll`, `preet_resource_read`, `preet_cancel`, `preet_shutdown`, `preet_destroy`).
  The Kotlin host adapts them behind the same `BridgeTransport` seam.

> `Cargo.toml`'s `[package.metadata.preet.android]` records this bridge's ABI/minSdk
> waiver (`arm64-v8a`, `min_sdk = 28`) for the Android host and packaging step;
> `nsh.json` keeps only strict NSH runtime keys (`name`, `id`, `version`, `build`,
> `minRuntime`, `appearance`, `theme`).

## Theme

`theme.json` is an NSH theme file (`{"cssVars": {"theme", "dark", "light"}}`):
shadcn base tokens plus Preet semantic tokens `foundation`, `ambient_primary`,
`ambient_secondary`, `active_ink`, `ink_active`/`ink_near`/`ink_middle`/`ink_distant`,
`accent_vivid`, `on_accent`, `focus`, `surface`, `elevated`. Every `InkRamp` value is
solid 100%-opacity (no alpha-faded or blurred lyrics), aligned with
`packages/contract/src/visual.blood` and Astra's editorial palette (dark active
`#FFF9F1`, light active `#181715`). Screens use semantic tokens only.

## Checks

```sh
cd clients/nsh_bridge
cargo test
cargo run
```

Current status: P0-08 foundation — compile/test green; live `preetd` socket and
`preet-core.aar` adapters are wired in the following integration phase.

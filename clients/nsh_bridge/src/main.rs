//! Thin NSH desktop/Android bridge for Preet (`dev.preet.music`).
//!
//! This crate is a transport and capability seam only. Playback, queue, auth,
//! catalog, lyrics and palette state belong to `preetd` / `preet-core`; the
//! bridge relays length-delimited Protobuf v3 frames from `proto/preet_ipc.proto`
//! and reports host visual capabilities for the UI render-tier ladder.

use std::fmt;
use std::path::PathBuf;

#[cfg_attr(not(test), allow(dead_code))]
mod p3_screens;
#[cfg_attr(not(test), allow(dead_code))]
mod themes_gallery;
#[cfg(unix)]
#[cfg_attr(not(test), allow(dead_code))]
mod transport_uds;
#[cfg_attr(not(test), allow(dead_code))]
mod ui_shell;

pub const APP_NAME: &str = "Preet";
pub const APP_ID: &str = "dev.preet.music";
pub const PROTOCOL_VERSION: u32 = 1;
/// Wire framing: `u32` little-endian length prefix + Protobuf payload, 1 MiB cap.
pub const MAX_CONTROL_FRAME: usize = 1_048_576;

/// Android target waiver: `arm64-v8a`, API 28+ only; there is no iOS host.
pub const ANDROID_ABI: &str = "arm64-v8a";
pub const ANDROID_MIN_SDK: u32 = 28;
pub const ANDROID_CORE_AAR: &str = "preet-core.aar";

/// The eight C ABI exports of `preet-core.aar` (`packages/runtime/android_exports.blood`).
/// The Android host adapts them to [`BridgeTransport`]; this crate never re-implements them.
pub const ANDROID_ABI_EXPORTS: [&str; 8] = [
    "preet_abi_version",
    "preet_create",
    "preet_submit",
    "preet_poll",
    "preet_resource_read",
    "preet_cancel",
    "preet_shutdown",
    "preet_destroy",
];

/// `HelloRequest.client_kind` value for this bridge.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ClientKind {
    NshDesktop,
    NshAndroid,
}

/// Where frames travel: the per-user `preetd` daemon on desktop, or the local
/// `preet-core.aar` C ABI on Android.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum TransportEndpoint {
    /// Desktop: Unix domain socket (`0600`, peer credentials required) or
    /// Windows named pipe (user-SID DACL, `PIPE_REJECT_REMOTE_CLIENTS`).
    Daemon { path: PathBuf },
    /// Android: local `preet-core.aar` loaded in-process (`arm64-v8a`, API 28+).
    AndroidAar { aar: &'static str },
}

impl TransportEndpoint {
    /// Host default endpoint. Desktop resolves `$XDG_RUNTIME_DIR/preetd.sock`,
    /// falling back to the user temp directory, or `\\.\pipe\preetd` on Windows.
    pub fn for_host() -> Self {
        if cfg!(target_os = "android") {
            Self::AndroidAar {
                aar: ANDROID_CORE_AAR,
            }
        } else if cfg!(windows) {
            Self::Daemon {
                path: PathBuf::from(r"\\.\pipe\preetd"),
            }
        } else {
            Self::Daemon {
                path: default_unix_socket_path(),
            }
        }
    }

    pub fn client_kind(&self) -> ClientKind {
        match self {
            Self::Daemon { .. } => ClientKind::NshDesktop,
            Self::AndroidAar { .. } => ClientKind::NshAndroid,
        }
    }
}

fn default_unix_socket_path() -> PathBuf {
    if let Some(dir) = std::env::var_os("XDG_RUNTIME_DIR") {
        if !dir.is_empty() {
            return PathBuf::from(dir).join("preetd.sock");
        }
    }
    std::env::temp_dir().join("preetd.sock")
}

/// Length-delimited framing guard for `proto/preet_ipc.proto`.
pub const fn frame_within_limit(len: usize) -> bool {
    len <= MAX_CONTROL_FRAME
}

/// Byte-frame seam shared by the desktop daemon client and the Android AAR host.
/// Implementations move `HelloRequest`, `CommandEnvelope`, `ReadyResponse` and
/// `EventEnvelope` frames verbatim and never inspect domain payloads.
pub trait BridgeTransport {
    type Error: fmt::Debug;

    /// Send `HelloRequest`, receive `ReadyResponse`.
    fn hello(&mut self, hello_frame: &[u8]) -> Result<Vec<u8>, Self::Error>;
    /// Forward one `CommandEnvelope` (e.g. `preet_submit`).
    fn submit(&mut self, command_frame: &[u8]) -> Result<(), Self::Error>;
    /// Pull the next `EventEnvelope` into `out`; returns bytes written (0 = none).
    fn poll(&mut self, out: &mut Vec<u8>) -> Result<usize, Self::Error>;
    /// Fetch artwork/lyrics blob bytes by revision (e.g. `preet_resource_read`).
    fn read_resource(
        &mut self,
        resource_revision: u64,
        offset: u64,
        dst: &mut [u8],
    ) -> Result<usize, Self::Error>;
    /// Cancel an in-flight request by `request_id` (e.g. `preet_cancel`).
    fn cancel(&mut self, request_id: u64) -> Result<(), Self::Error>;
    /// Stop the bridge session (e.g. `preet_shutdown`).
    fn shutdown(&mut self) -> Result<(), Self::Error>;
}

/// Host visual capabilities, mirroring `VisualCapabilities` in
/// `packages/contract/src/visual.blood`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct VisualCapabilities {
    pub textured_background: bool,
    pub custom_vertex_stage: bool,
    pub backdrop_sampling: bool,
    pub native_frost: bool,
    pub word_text_attributes: bool,
    pub bidirectional_shaping: bool,
    pub accessible_text: bool,
    pub secondary_pointer_button: bool,
    pub ime_composition: bool,
    pub horizontal_scroll: bool,
    pub reduced_motion: bool,
    pub reduced_transparency: bool,
}

impl VisualCapabilities {
    /// Conservative baseline: no capability claimed until the NSH host probe fills these in.
    pub const fn unprobed() -> Self {
        Self {
            textured_background: false,
            custom_vertex_stage: false,
            backdrop_sampling: false,
            native_frost: false,
            word_text_attributes: false,
            bidirectional_shaping: false,
            accessible_text: false,
            secondary_pointer_button: false,
            ime_composition: false,
            horizontal_scroll: false,
            reduced_motion: false,
            reduced_transparency: false,
        }
    }
}

/// Tier A→E rendering ladder (`RenderTier` in `packages/contract/src/visual.blood`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RenderTier {
    TierAKawarpMesh,
    TierBFieldTexture,
    TierCStaticArtwork,
    TierDAnalyticalGradient,
    TierESolidFoundation,
}

impl RenderTier {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::TierAKawarpMesh => "TierA:KawarpMesh",
            Self::TierBFieldTexture => "TierB:FieldTexture",
            Self::TierCStaticArtwork => "TierC:StaticArtwork",
            Self::TierDAnalyticalGradient => "TierD:AnalyticalGradient",
            Self::TierESolidFoundation => "TierE:SolidFoundation",
        }
    }
}

/// What the bridge reports to the UI layer. Holds no playback, queue or account state.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct VisualCapabilityReport {
    pub capabilities: VisualCapabilities,
    pub artwork_available: bool,
}

impl VisualCapabilityReport {
    /// Pure Tier A→E selection: Kawarp mesh → stretched field texture → static
    /// artwork → analytical gradient → solid foundation.
    pub const fn render_tier(&self) -> RenderTier {
        if self.capabilities.custom_vertex_stage && self.capabilities.textured_background {
            RenderTier::TierAKawarpMesh
        } else if self.capabilities.textured_background {
            RenderTier::TierBFieldTexture
        } else if self.artwork_available {
            RenderTier::TierCStaticArtwork
        } else if self.capabilities.backdrop_sampling {
            RenderTier::TierDAnalyticalGradient
        } else {
            RenderTier::TierESolidFoundation
        }
    }
}

fn main() {
    let endpoint = TransportEndpoint::for_host();
    let report = VisualCapabilityReport {
        capabilities: VisualCapabilities::unprobed(),
        artwork_available: false,
    };

    println!("{APP_NAME} NSH bridge (thin client)");
    println!("app_id: {APP_ID}");
    println!("protocol: v{PROTOCOL_VERSION}, max control frame {MAX_CONTROL_FRAME} bytes");
    println!("client_kind: {:?}", endpoint.client_kind());
    match &endpoint {
        TransportEndpoint::Daemon { path } => println!("transport: daemon {}", path.display()),
        TransportEndpoint::AndroidAar { aar } => {
            println!("transport: local {aar} ({ANDROID_ABI}, minSdk {ANDROID_MIN_SDK})");
        }
    }
    println!("render_tier (unprobed): {}", report.render_tier().as_str());
    println!("android_abi_exports: {}", ANDROID_ABI_EXPORTS.join(", "));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn manifest_constants_match_locked_contract() {
        assert_eq!(APP_NAME, "Preet");
        assert_eq!(APP_ID, "dev.preet.music");
        assert_eq!(PROTOCOL_VERSION, 1);
        assert_eq!(MAX_CONTROL_FRAME, 1_048_576);
        assert_eq!(ANDROID_ABI, "arm64-v8a");
        assert_eq!(ANDROID_MIN_SDK, 28);
        assert_eq!(ANDROID_ABI_EXPORTS.len(), 8);
        assert!(ANDROID_ABI_EXPORTS
            .iter()
            .all(|name| name.starts_with("preet_")));
    }

    #[test]
    fn control_frame_guard_enforces_one_mib_cap() {
        assert!(frame_within_limit(0));
        assert!(frame_within_limit(MAX_CONTROL_FRAME));
        assert!(!frame_within_limit(MAX_CONTROL_FRAME + 1));
    }

    #[test]
    fn render_tier_follows_ladder_and_falls_back_to_solid() {
        let mut caps = VisualCapabilities::unprobed();

        let solid = VisualCapabilityReport {
            capabilities: caps,
            artwork_available: false,
        };
        assert_eq!(solid.render_tier(), RenderTier::TierESolidFoundation);

        let static_art = VisualCapabilityReport {
            capabilities: caps,
            artwork_available: true,
        };
        assert_eq!(static_art.render_tier(), RenderTier::TierCStaticArtwork);

        caps.backdrop_sampling = true;
        let gradient = VisualCapabilityReport {
            capabilities: caps,
            artwork_available: false,
        };
        assert_eq!(gradient.render_tier(), RenderTier::TierDAnalyticalGradient);

        caps.textured_background = true;
        let field = VisualCapabilityReport {
            capabilities: caps,
            artwork_available: true,
        };
        assert_eq!(field.render_tier(), RenderTier::TierBFieldTexture);

        caps.custom_vertex_stage = true;
        let kawarp = VisualCapabilityReport {
            capabilities: caps,
            artwork_available: false,
        };
        assert_eq!(kawarp.render_tier(), RenderTier::TierAKawarpMesh);
    }

    #[test]
    fn endpoint_maps_client_kind() {
        let daemon = TransportEndpoint::Daemon {
            path: PathBuf::from("/run/user/1000/preetd.sock"),
        };
        assert_eq!(daemon.client_kind(), ClientKind::NshDesktop);

        let aar = TransportEndpoint::AndroidAar {
            aar: ANDROID_CORE_AAR,
        };
        assert_eq!(aar.client_kind(), ClientKind::NshAndroid);
    }
}

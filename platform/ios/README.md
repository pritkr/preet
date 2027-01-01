# Preet iOS Packaging Guide (`dev.preet.music`)

Thin iOS packaging templates for **Preet** (`dev.preet.music`), aligned with
[`clients/nsh_desktop/nsh.json`](../../clients/nsh_desktop/nsh.json) and
[`packaging/mobile_release_matrix.json`](../../packaging/mobile_release_matrix.json).

## Locked Identity & Constraints

| Setting | Value |
|---|---|
| Bundle Identifier | `dev.preet.music` |
| Display Name | `Preet` |
| Version / Build | `0.1.0` / `1` |
| Minimum iOS | `16.0` |
| Background Mode | `UIBackgroundModes: ["audio"]` |
| ATS Policy | `NSAllowsArbitraryLoads: false`, TLS 1.2+ with forward secrecy |
| Local Networking | `NSAllowsLocalNetworking: true` (loopback bridge/dev only) |
| Secret Hygiene | Zero cookies, `SAPISID`, PO tokens, or signed URLs in plists/logs |

## Templates

- `Info.plist.template`: Declares `dev.preet.music`, `UIBackgroundModes: ["audio"]`,
  and an explicit `NSAppTransportSecurity` allowlist mirroring `clients/nsh_desktop/nsh.json`.
- `Preet.entitlements.template`: Least-privilege release entitlements (`keychain-access-groups`,
  `get-task-allow: false`).

## Audio Session & Media Integration

When wiring the iOS host shell:
1. Configure `AVAudioSession.sharedInstance()` with category `.playback` and mode `.default`.
2. Activate the session prior to playback and handle `.interruptionNotification` /
   `.routeChangeNotification` (clamping volume-boost gain to `1.0` unity on unknown route changes).
3. Publish lock-screen metadata via `MPNowPlayingInfoCenter` and route remote commands
   through `MPRemoteCommandCenter`.

## Build Prerequisites & Current Blockers

Honest status — these templates establish packaging readiness only; **no `.ipa` has been built**:
1. No Xcode project (`.xcodeproj` / `.xcworkspace`) is checked into `platform/ios/`.
2. No `aarch64-apple-ios` native `libpreet_core` XCFramework is staged yet.
3. Release signing requires an Apple Developer Team ID, distribution certificate, and
   provisioning profile outside version control.

## Automated Verification

Verify bundle ID parity, background audio plist keys, ATS allowlist alignment, and
Ed25519 manifest integrity against the release matrix:

```bash
bun run tools/release_package.ts --self-test --verify-mobile-matrix
```

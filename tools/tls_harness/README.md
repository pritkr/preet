# Preet TLS Negative-Cert Harness (Gate G1)

Self-contained, ephemeral loopback X.509 harness built with **Bun** and **OpenSSL CLI**. Generates all private keys and certificates in a temporary directory (`os.tmpdir()/preet-tls-harness-*`) and removes them on exit — zero committed private keys.

## Usage

```sh
bun test tools/tls_harness/
bun run tools/tls_harness/harness.ts
```

## Fixture Matrix

| ID | Fixture | Expected |
|---|---|---|
| `#0` | Valid CA-signed `localhost` cert | `ACCEPT` (HTTP 200) |
| `#1` | Expired cert | `REJECT` (`0` bytes read) |
| `#2` | Not-yet-valid cert | `REJECT` (`0` bytes read) |
| `#3` | Wrong hostname (`evil.example.com`) | `REJECT` (`0` bytes read) |
| `#4` | Self-signed untrusted cert | `REJECT` (`0` bytes read) |
| `#5` | Wrong EKU (`clientAuth` only) | `REJECT` (`0` bytes read) |
| `#6` | Missing SAN (CN-only) | `REJECT` (`0` bytes read) |
| `#7` | Unknown intermediate CA chain | `REJECT` (`0` bytes read) |
| `#8` | Tampered signature (flipped DER byte) | `REJECT` (`0` bytes read) |
| `#10a` | TLS 1.2-only server | `ACCEPT` (`protocol === "TLSv1.2"`) |
| `#10b` | TLS 1.1-only server | `REJECT` (or skipped if disabled by OpenSSL) |
| `#10c` | TLS 1.0-only server | `REJECT` (or skipped if disabled by OpenSSL) |

> Note: Bun/Node's default `tls.checkServerIdentity` still falls back to `CN` when `subjectAltName` is absent. The harness enforces strict RFC 9525 SAN-required verification in `checkServerIdentity` (`ERR_TLS_CERT_MISSING_SAN`) so `#6` is rejected before any application bytes are sent or read.

# TLS Negative-Cert Verification Matrix (`preet_http`)

## Release Gate Rule (Fail-Closed)

- **0 `false_accept` allowed** across every fixture below.
- Until `BloodTls` passes **100%** of this matrix in CI against real TLS test servers, `TlsPolicy.blood_tls_verified` **MUST remain `false`**.
- While `blood_tls_verified == false`:
  - Cookie-bearing / authenticated requests are **hard-blocked** on `BloodTls`.
  - `select_tls_backend()` automatically promotes cookie-bearing traffic to `PlatformTls` FFI.
  - `validate_explicit_backend()` fails closed with `NetErrKind.TlsRejected`.
- **No "allow insecure certs" toggle** may ever exist in `preet_http`, `preetd`, or any client.

## Current Status

| Backend | `blood_tls_verified` | Cookie-Bearing Default | Negative-Cert Matrix |
| :--- | :---: | :---: | :--- |
| `BloodTls` | `false` | **BLOCKED** | Pending P0/P1 live fixture harness |
| `PlatformTls` | N/A (OS trust store) | **PROMOTED (active default)** | Uses OS platform verifier |

## Required Negative-Cert Fixtures

| # | Fixture | Expected Result | `false_accept` Tolerance | Status |
| :---: | :--- | :--- | :---: | :--- |
| 1 | Untrusted / self-signed root CA | `NetErr(NetErrKind.TlsRejected)` | **0** | Pending live harness |
| 2 | Expired leaf certificate (`notAfter < now`) | `NetErr(NetErrKind.TlsRejected)` | **0** | Pending live harness |
| 3 | Not-yet-valid leaf certificate (`notBefore > now`) | `NetErr(NetErrKind.TlsRejected)` | **0** | Pending live harness |
| 4 | Wrong hostname / SAN mismatch | `NetErr(NetErrKind.TlsRejected)` | **0** | Pending live harness |
| 5 | `CA:FALSE` intermediate signing leaf | `NetErr(NetErrKind.TlsRejected)` | **0** | Pending live harness |
| 6 | Broken / tampered certificate signature | `NetErr(NetErrKind.TlsRejected)` | **0** | Pending live harness |
| 7 | Unknown critical X.509 extension | `NetErr(NetErrKind.TlsRejected)` | **0** | Pending live harness |
| 8 | Malformed DER / truncated certificate chain | `NetErr(NetErrKind.TlsRejected)` | **0** | Pending live harness |
| 9 | Cross-origin redirect credential isolation (`Cookie`, `Authorization`, `Proxy-Authorization`, `X-Goog-AuthUser`, `X-Goog-PageId`) | Headers stripped before follow | **0** | Unit-tested in `tls_gate_tests.blood` |
| 10 | TLS 1.2-only server | `NetErr(NetErrKind.TlsUnsupported)` (no downgrade) | **0** | Unit-tested in `tls_gate_tests.blood` |

## Additional Security Invariants Covered

- `SETTINGS_MAX_HEADER_LIST_SIZE = 65536` (HTTP/2 >16 KiB YouTube Music headers).
- `AuthMode` narrow-only enforcement: `VisionOs`, `AndroidVr`, `Ios`, `TvSimply` are pinned to `AnonymousOnly`.
- RFC 6265 `CookieStore`: separate host-only scoping for `music.youtube.com` vs `www.youtube.com`, `Max-Age=0` immediate deletion, `Expires`, `Secure`, `HttpOnly`, `SameSite`, canonical `has_valid_session` (`SAPISID`-family + `SID`-family).
- Canonical single `SAPISIDHASH <ts>_<sha1>` / `SAPISID1PHASH <ts>_<sha1>` (never space-joined triples).
- Structured redactor: scrubs `SID=`, `SAPISID=`, `__Secure-*`, JSON `"Authorization":`, `Bearer <token>`, `po_token`, and signed query params (`sig=`, `n=`, `pot=`, `expire=`, `signature=`, `lsig=`) on any host.

#ifndef PREET_UPDATER_ED25519_VERIFY_H
#define PREET_UPDATER_ED25519_VERIFY_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define PREET_ED25519_OK 0
#define PREET_ED25519_ERR_INVALID_ARG -1
#define PREET_ED25519_ERR_BAD_HEX -2
#define PREET_ED25519_ERR_BAD_LEN -3
#define PREET_ED25519_ERR_BAD_SIG -4

/* Pure-C11 FIPS 180-4 SHA-256 over `msg` (len bytes) -> 32-byte digest. */
int preet_updater_sha256(
    const uint8_t *msg,
    size_t msg_len,
    uint8_t out_digest[32]);

/* Pure-C11 FIPS 180-4 SHA-256 -> lowercase NUL-terminated hex (out_hex_cap >= 65). */
int preet_updater_sha256_hex(
    const uint8_t *msg,
    size_t msg_len,
    char *out_hex,
    size_t out_hex_cap);

/*
 * Pure-C11 RFC 8032 Ed25519 signature verifier (zero OpenSSL dependency).
 * Enforces canonical public key (y < p, valid point, non-negative zero x)
 * and canonical signature scalar (S < L).
 * Returns PREET_ED25519_OK (0) iff valid, negative error code otherwise.
 */
int preet_updater_ed25519_verify(
    const uint8_t public_key[32],
    const uint8_t *msg,
    size_t msg_len,
    const uint8_t signature[64]);

/*
 * Convenience hex-encoded RFC 8032 Ed25519 verifier for Blood FFI.
 * Expects 64-char hex public key and 128-char hex signature.
 * Returns PREET_ED25519_OK (0) iff valid, negative error code otherwise.
 */
int preet_updater_ed25519_verify_hex(
    const char *public_key_hex,
    const uint8_t *msg,
    size_t msg_len,
    const char *signature_hex);

#ifdef __cplusplus
}
#endif

#endif /* PREET_UPDATER_ED25519_VERIFY_H */

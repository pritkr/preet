#ifndef PREET_VAULT_SHIM_H
#define PREET_VAULT_SHIM_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define PREET_VAULT_SERVICE_NAME "dev.preet.music.vault"
#define PREET_VAULT_WIN_TARGET_PREFIX "dev.preet.music.vault/"
#define PREET_VAULT_MAX_KEY_BYTES 128u
#define PREET_VAULT_MAX_VALUE_BYTES 65536u

enum {
    PREET_VAULT_OK = 0,
    PREET_VAULT_ERR_INVALID_ARG = -1,
    PREET_VAULT_ERR_NOT_FOUND = -2,
    PREET_VAULT_ERR_BUFFER_TOO_SMALL = -3,
    PREET_VAULT_ERR_UNAVAILABLE = -4,
    PREET_VAULT_ERR_OS = -5
};

/* Volatile byte wipe. Safe when buf is NULL or len is 0. */
void preet_vault_zeroize(void *buf, size_t len);

/* Validates key: non-NULL, 1..128 bytes, [A-Za-z0-9._:/-] only, no "..". */
int preet_vault_validate_key(const char *key);

/* Formats the Windows Credential Manager target name: "dev.preet.music.vault/<key>". */
int preet_vault_format_win_target(const char *key, char *out, size_t out_cap);

/* Returns true only when a compiled OS keychain/keystore/WinCred backend is active. */
bool preet_vault_backend_available(void);

/* Stores or replaces a secret value under key. Never falls back to plaintext. */
int preet_vault_put(const char *key, const uint8_t *val, size_t val_len);

/* Reads a secret value into out[0..out_cap) and writes required/actual size to *out_len. */
int preet_vault_get(const char *key, uint8_t *out, size_t out_cap, size_t *out_len);

/* Deletes a secret value by key. */
int preet_vault_delete(const char *key);

#ifdef __cplusplus
}
#endif

#endif /* PREET_VAULT_SHIM_H */

#include "../vault_shim.h"

#include <stdio.h>
#include <string.h>

static int g_failures = 0;

static void check_true(bool cond, const char *name) {
    if (!cond) {
        fprintf(stderr, "FAIL: %s\n", name);
        ++g_failures;
    }
}

static void check_eq_int(int got, int expected, const char *name) {
    if (got != expected) {
        fprintf(stderr, "FAIL: %s (got %d, expected %d)\n", name, got, expected);
        ++g_failures;
    }
}

static void test_service_name_and_limits(void) {
    check_true(
        strcmp(PREET_VAULT_SERVICE_NAME, "dev.preet.music.vault") == 0,
        "service name is dev.preet.music.vault"
    );
    check_true(PREET_VAULT_MAX_KEY_BYTES == 128u, "max key bytes is 128");
    check_true(PREET_VAULT_MAX_VALUE_BYTES == 65536u, "max value bytes is 65536");
}

static void test_validate_key(void) {
    char max_key[PREET_VAULT_MAX_KEY_BYTES + 1u];
    char too_long_key[PREET_VAULT_MAX_KEY_BYTES + 2u];

    memset(max_key, 'a', PREET_VAULT_MAX_KEY_BYTES);
    max_key[PREET_VAULT_MAX_KEY_BYTES] = '\0';

    memset(too_long_key, 'a', PREET_VAULT_MAX_KEY_BYTES + 1u);
    too_long_key[PREET_VAULT_MAX_KEY_BYTES + 1u] = '\0';

    check_eq_int(preet_vault_validate_key("auth.google.cookie"), PREET_VAULT_OK, "valid dotted key");
    check_eq_int(preet_vault_validate_key("brand:acct_01/session-2"), PREET_VAULT_OK, "valid allowed symbols");
    check_eq_int(preet_vault_validate_key(max_key), PREET_VAULT_OK, "valid 128-byte key");

    check_eq_int(preet_vault_validate_key(NULL), PREET_VAULT_ERR_INVALID_ARG, "null key rejected");
    check_eq_int(preet_vault_validate_key(""), PREET_VAULT_ERR_INVALID_ARG, "empty key rejected");
    check_eq_int(preet_vault_validate_key(too_long_key), PREET_VAULT_ERR_INVALID_ARG, "129-byte key rejected");
    check_eq_int(preet_vault_validate_key("has space"), PREET_VAULT_ERR_INVALID_ARG, "space rejected");
    check_eq_int(preet_vault_validate_key("has\ttab"), PREET_VAULT_ERR_INVALID_ARG, "tab rejected");
    check_eq_int(preet_vault_validate_key("has\nnewline"), PREET_VAULT_ERR_INVALID_ARG, "LF rejected");
    check_eq_int(preet_vault_validate_key("has\rcr"), PREET_VAULT_ERR_INVALID_ARG, "CR rejected");
    check_eq_int(preet_vault_validate_key(".."), PREET_VAULT_ERR_INVALID_ARG, "dotdot rejected");
    check_eq_int(preet_vault_validate_key("../secret"), PREET_VAULT_ERR_INVALID_ARG, "leading traversal rejected");
    check_eq_int(preet_vault_validate_key("a/../b"), PREET_VAULT_ERR_INVALID_ARG, "mid traversal rejected");
    check_eq_int(preet_vault_validate_key("a/.."), PREET_VAULT_ERR_INVALID_ARG, "trailing traversal rejected");
    check_eq_int(preet_vault_validate_key("bad\\slash"), PREET_VAULT_ERR_INVALID_ARG, "backslash rejected");
    check_eq_int(preet_vault_validate_key("non-ascii-\xC3\xA9"), PREET_VAULT_ERR_INVALID_ARG, "non-ASCII rejected");
}

static void test_zeroize(void) {
    uint8_t secret[32];
    for (size_t i = 0u; i < sizeof(secret); ++i) {
        secret[i] = (uint8_t)(0xA0u + i);
    }

    /* Safe no-ops */
    preet_vault_zeroize(NULL, 0u);
    preet_vault_zeroize(NULL, 16u);
    preet_vault_zeroize(secret, 0u);
    check_true(secret[0] == 0xA0u, "zero-length zeroize leaves bytes untouched");

    preet_vault_zeroize(secret, sizeof(secret));
    bool all_zero = true;
    for (size_t i = 0u; i < sizeof(secret); ++i) {
        if (secret[i] != 0u) {
            all_zero = false;
            break;
        }
    }
    check_true(all_zero, "zeroize clears all bytes");
}

static void test_arg_guards_and_fail_closed(void) {
    uint8_t small[8] = {1, 2, 3, 4, 5, 6, 7, 8};
    uint8_t out[16];
    size_t out_len = 99u;

    check_true(!preet_vault_backend_available(), "backend unavailable by default");

    /* Invalid args take precedence over unavailable */
    check_eq_int(
        preet_vault_put("ok.key", small, PREET_VAULT_MAX_VALUE_BYTES + 1u),
        PREET_VAULT_ERR_INVALID_ARG,
        "value over 64 KiB rejected"
    );
    check_eq_int(
        preet_vault_put("ok.key", NULL, 1u),
        PREET_VAULT_ERR_INVALID_ARG,
        "null value with nonzero length rejected"
    );
    check_eq_int(
        preet_vault_put("bad key", small, sizeof(small)),
        PREET_VAULT_ERR_INVALID_ARG,
        "put rejects invalid key"
    );

    check_eq_int(
        preet_vault_get("ok.key", out, sizeof(out), NULL),
        PREET_VAULT_ERR_INVALID_ARG,
        "get rejects null out_len"
    );
    check_eq_int(
        preet_vault_get("ok.key", NULL, sizeof(out), &out_len),
        PREET_VAULT_ERR_INVALID_ARG,
        "get rejects null out with nonzero cap"
    );
    check_eq_int(
        preet_vault_get("bad\nkey", out, sizeof(out), &out_len),
        PREET_VAULT_ERR_INVALID_ARG,
        "get rejects invalid key"
    );
    check_eq_int(
        preet_vault_delete("../bad"),
        PREET_VAULT_ERR_INVALID_ARG,
        "delete rejects traversal key"
    );

    /* Valid args fail closed when no OS backend is enabled */
    check_eq_int(
        preet_vault_put("auth.google.cookie", small, sizeof(small)),
        PREET_VAULT_ERR_UNAVAILABLE,
        "put fails closed with UNAVAILABLE"
    );
    check_eq_int(
        preet_vault_put("auth.google.cookie", NULL, 0u),
        PREET_VAULT_ERR_UNAVAILABLE,
        "put with null empty value fails closed with UNAVAILABLE"
    );
    check_eq_int(
        preet_vault_put("auth.google.cookie", small, PREET_VAULT_MAX_VALUE_BYTES),
        PREET_VAULT_ERR_UNAVAILABLE,
        "put at exact 64 KiB limit reaches backend and fails closed"
    );

    out_len = 42u;
    check_eq_int(
        preet_vault_get("auth.google.cookie", out, sizeof(out), &out_len),
        PREET_VAULT_ERR_UNAVAILABLE,
        "get fails closed with UNAVAILABLE"
    );
    check_true(out_len == 0u, "get zeroes out_len on unavailable");

    out_len = 42u;
    check_eq_int(
        preet_vault_get("auth.google.cookie", NULL, 0u, &out_len),
        PREET_VAULT_ERR_UNAVAILABLE,
        "get with null out and zero cap fails closed with UNAVAILABLE"
    );
    check_true(out_len == 0u, "get zeroes out_len for null/0 cap probe");

    check_eq_int(
        preet_vault_delete("auth.google.cookie"),
        PREET_VAULT_ERR_UNAVAILABLE,
        "delete fails closed with UNAVAILABLE"
    );
}

static void test_win_target_format(void) {
    char buf[256];
    char tiny[12];

    check_eq_int(
        preet_vault_format_win_target("auth.google.cookie", buf, sizeof(buf)),
        PREET_VAULT_OK,
        "win target formats valid key"
    );
    check_true(
        strcmp(buf, "dev.preet.music.vault/auth.google.cookie") == 0,
        "win target matches dev.preet.music.vault/<key>"
    );
    check_eq_int(
        preet_vault_format_win_target("auth.google.cookie", tiny, sizeof(tiny)),
        PREET_VAULT_ERR_BUFFER_TOO_SMALL,
        "win target rejects small buffer"
    );
    check_eq_int(
        preet_vault_format_win_target("../bad", buf, sizeof(buf)),
        PREET_VAULT_ERR_INVALID_ARG,
        "win target rejects traversal key"
    );
    check_eq_int(
        preet_vault_format_win_target("auth.google.cookie", NULL, sizeof(buf)),
        PREET_VAULT_ERR_INVALID_ARG,
        "win target rejects null out"
    );
}

int main(void) {
    test_service_name_and_limits();
    test_validate_key();
    test_zeroize();
    test_arg_guards_and_fail_closed();
    test_win_target_format();

    if (g_failures != 0) {
        fprintf(stderr, "vault_shim_test: %d failure(s)\n", g_failures);
        return 1;
    }

    printf("vault_shim_test: ok\n");
    return 0;
}

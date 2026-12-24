#include "../win_pipe_shim.h"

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

static void test_pipe_name_validation(void) {
    check_eq_int(
        preet_winpipe_validate_name("\\\\.\\pipe\\preet-daemon"),
        PREET_WINPIPE_OK,
        "valid standard pipe name"
    );
    check_eq_int(
        preet_winpipe_validate_name("\\\\.\\pipe\\preet-u1000_v1.sock"),
        PREET_WINPIPE_OK,
        "valid suffix with digits/underscore/dot"
    );

    check_eq_int(preet_winpipe_validate_name(NULL), PREET_WINPIPE_ERR_INVALID_ARG, "null rejected");
    check_eq_int(preet_winpipe_validate_name(""), PREET_WINPIPE_ERR_INVALID_ARG, "empty rejected");
    check_eq_int(
        preet_winpipe_validate_name("\\\\.\\pipe\\preet-"),
        PREET_WINPIPE_ERR_INVALID_ARG,
        "empty suffix rejected"
    );
    check_eq_int(
        preet_winpipe_validate_name("\\\\remote-host\\pipe\\preet-daemon"),
        PREET_WINPIPE_ERR_INVALID_ARG,
        "remote UNC pipe path rejected"
    );
    check_eq_int(
        preet_winpipe_validate_name("\\\\.\\pipe\\other-daemon"),
        PREET_WINPIPE_ERR_INVALID_ARG,
        "non-preet prefix rejected"
    );
    check_eq_int(
        preet_winpipe_validate_name("\\\\.\\pipe\\preet-bad..path"),
        PREET_WINPIPE_ERR_INVALID_ARG,
        "dotdot traversal rejected"
    );
    check_eq_int(
        preet_winpipe_validate_name("\\\\.\\pipe\\preet-bad/slash"),
        PREET_WINPIPE_ERR_INVALID_ARG,
        "slash rejected"
    );
    check_eq_int(
        preet_winpipe_validate_name("\\\\.\\pipe\\preet-has space"),
        PREET_WINPIPE_ERR_INVALID_ARG,
        "space rejected"
    );

    char too_long[PREET_WINPIPE_MAX_NAME_BYTES + 16u];
    memcpy(too_long, PREET_WINPIPE_NAME_PREFIX, strlen(PREET_WINPIPE_NAME_PREFIX));
    memset(
        too_long + strlen(PREET_WINPIPE_NAME_PREFIX),
        'a',
        sizeof(too_long) - strlen(PREET_WINPIPE_NAME_PREFIX) - 1u
    );
    too_long[sizeof(too_long) - 1u] = '\0';
    check_eq_int(
        preet_winpipe_validate_name(too_long),
        PREET_WINPIPE_ERR_INVALID_ARG,
        "overlong pipe name rejected"
    );
}

static void test_owner_sddl_builder(void) {
    char sddl[256];
    check_eq_int(
        preet_winpipe_build_owner_sddl("S-1-5-21-3623811015-3361044348-30300820-1013", sddl, sizeof(sddl)),
        PREET_WINPIPE_OK,
        "valid user SID builds protected DACL"
    );
    check_true(
        strcmp(sddl, "D:P(A;;GA;;;S-1-5-21-3623811015-3361044348-30300820-1013)") == 0,
        "SDDL matches protected owner-only GA format"
    );

    char tiny[16];
    check_eq_int(
        preet_winpipe_build_owner_sddl("S-1-5-18", tiny, sizeof(tiny)),
        PREET_WINPIPE_ERR_BUFFER_TOO_SMALL,
        "small buffer rejected"
    );
    check_eq_int(
        preet_winpipe_build_owner_sddl("WD", sddl, sizeof(sddl)),
        PREET_WINPIPE_ERR_INVALID_ARG,
        "Everyone alias (WD) rejected"
    );
    check_eq_int(
        preet_winpipe_build_owner_sddl("S-1-5-18)(A;;GA;;;WD", sddl, sizeof(sddl)),
        PREET_WINPIPE_ERR_INVALID_ARG,
        "SDDL injection rejected"
    );
    check_eq_int(
        preet_winpipe_build_owner_sddl("S-1-5--18", sddl, sizeof(sddl)),
        PREET_WINPIPE_ERR_INVALID_ARG,
        "double hyphen SID rejected"
    );
    check_eq_int(
        preet_winpipe_build_owner_sddl("S-1-5-", sddl, sizeof(sddl)),
        PREET_WINPIPE_ERR_INVALID_ARG,
        "trailing hyphen SID rejected"
    );
}

static void test_frame_header_codec(void) {
    uint8_t hdr[PREET_WINPIPE_HEADER_BYTES];
    uint32_t decoded = 0u;

    check_eq_int(preet_winpipe_encode_frame_header(0x010203u, hdr), PREET_WINPIPE_OK, "encode valid length");
    check_true(
        hdr[0] == 0x03u && hdr[1] == 0x02u && hdr[2] == 0x01u && hdr[3] == 0x00u,
        "little-endian framing matches uds_poll"
    );
    check_eq_int(preet_winpipe_decode_frame_header(hdr, &decoded), PREET_WINPIPE_OK, "decode valid length");
    check_true(decoded == 0x010203u, "decoded length matches original");

    check_eq_int(
        preet_winpipe_encode_frame_header(PREET_WINPIPE_MAX_FRAME_BYTES, hdr),
        PREET_WINPIPE_OK,
        "encode exact 1 MiB limit"
    );
    check_eq_int(
        preet_winpipe_decode_frame_header(hdr, &decoded),
        PREET_WINPIPE_OK,
        "decode exact 1 MiB limit"
    );
    check_true(decoded == PREET_WINPIPE_MAX_FRAME_BYTES, "exact 1 MiB decoded");

    check_eq_int(preet_winpipe_encode_frame_header(0u, hdr), PREET_WINPIPE_ERR_FRAME_TOO_LARGE, "zero length rejected");
    check_eq_int(
        preet_winpipe_encode_frame_header(PREET_WINPIPE_MAX_FRAME_BYTES + 1u, hdr),
        PREET_WINPIPE_ERR_FRAME_TOO_LARGE,
        "over-1MiB encode rejected"
    );

    uint8_t bad_hdr[4] = {0x01u, 0x00u, 0x10u, 0x00u}; /* 1 MiB + 1 */
    decoded = 99u;
    check_eq_int(
        preet_winpipe_decode_frame_header(bad_hdr, &decoded),
        PREET_WINPIPE_ERR_FRAME_TOO_LARGE,
        "over-1MiB decode rejected"
    );
    check_true(decoded == 0u, "decoded length zeroed on reject");
}

static void test_posix_fail_closed(void) {
#ifndef _WIN32
    preet_winpipe_handle_t h = {NULL, false};
    uint8_t payload[4] = {1, 2, 3, 4};
    uint8_t out[16];
    uint32_t out_len = 99u;

    check_true(!preet_winpipe_is_supported(), "winpipe unsupported on POSIX host");
    check_eq_int(
        preet_winpipe_server_create("\\\\.\\pipe\\bad", true, &h),
        PREET_WINPIPE_ERR_INVALID_ARG,
        "invalid name rejected before unsupported"
    );
    check_eq_int(
        preet_winpipe_server_create("\\\\.\\pipe\\preet-daemon", true, &h),
        PREET_WINPIPE_ERR_UNSUPPORTED,
        "server_create fails closed on POSIX"
    );
    check_eq_int(
        preet_winpipe_client_connect("\\\\.\\pipe\\preet-daemon", &h),
        PREET_WINPIPE_ERR_UNSUPPORTED,
        "client_connect fails closed on POSIX"
    );
    check_eq_int(
        preet_winpipe_write_frame(&h, payload, sizeof(payload)),
        PREET_WINPIPE_ERR_UNSUPPORTED,
        "write_frame fails closed on POSIX"
    );
    check_eq_int(
        preet_winpipe_read_frame(&h, out, sizeof(out), &out_len),
        PREET_WINPIPE_ERR_UNSUPPORTED,
        "read_frame fails closed on POSIX"
    );
    check_true(out_len == 0u, "read_frame zeroes out_len on fail-closed");
    preet_winpipe_close(&h);
#endif
}

int main(void) {
    test_pipe_name_validation();
    test_owner_sddl_builder();
    test_frame_header_codec();
    test_posix_fail_closed();

    if (g_failures != 0) {
        fprintf(stderr, "win_pipe_shim_test: %d failure(s)\n", g_failures);
        return 1;
    }

    printf("win_pipe_shim_test: ok\n");
    return 0;
}

#include "win_pipe_shim.h"

#include <stdio.h>
#include <string.h>

#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <sddl.h>
#endif

static bool is_safe_pipe_suffix_char(unsigned char c) {
    if (c >= 'A' && c <= 'Z') {
        return true;
    }
    if (c >= 'a' && c <= 'z') {
        return true;
    }
    if (c >= '0' && c <= '9') {
        return true;
    }
    return c == '.' || c == '_' || c == '-';
}

static bool is_valid_sid_string(const char *sid) {
    if (sid == NULL) {
        return false;
    }
    if (strncmp(sid, "S-1-", 4u) != 0) {
        return false;
    }
    size_t len = strlen(sid);
    if (len < 5u || len > PREET_WINPIPE_MAX_SID_BYTES) {
        return false;
    }
    bool prev_dash = true;
    for (size_t i = 4u; i < len; ++i) {
        unsigned char c = (unsigned char)sid[i];
        if (c >= '0' && c <= '9') {
            prev_dash = false;
        } else if (c == '-') {
            if (prev_dash) {
                return false;
            }
            prev_dash = true;
        } else {
            return false;
        }
    }
    return !prev_dash;
}

bool preet_winpipe_is_supported(void) {
#ifdef _WIN32
    return true;
#else
    return false;
#endif
}

int preet_winpipe_validate_name(const char *pipe_name) {
    if (pipe_name == NULL) {
        return PREET_WINPIPE_ERR_INVALID_ARG;
    }

    const size_t prefix_len = strlen(PREET_WINPIPE_NAME_PREFIX);
    size_t len = 0u;
    while (len <= PREET_WINPIPE_MAX_NAME_BYTES && pipe_name[len] != '\0') {
        ++len;
    }
    if (len <= prefix_len || len > PREET_WINPIPE_MAX_NAME_BYTES) {
        return PREET_WINPIPE_ERR_INVALID_ARG;
    }
    if (memcmp(pipe_name, PREET_WINPIPE_NAME_PREFIX, prefix_len) != 0) {
        return PREET_WINPIPE_ERR_INVALID_ARG;
    }

    for (size_t i = prefix_len; i < len; ++i) {
        unsigned char c = (unsigned char)pipe_name[i];
        if (!is_safe_pipe_suffix_char(c)) {
            return PREET_WINPIPE_ERR_INVALID_ARG;
        }
        if (i > prefix_len && pipe_name[i - 1u] == '.' && c == '.') {
            return PREET_WINPIPE_ERR_INVALID_ARG;
        }
    }

    return PREET_WINPIPE_OK;
}

int preet_winpipe_build_owner_sddl(const char *owner_sid, char *out, size_t out_cap) {
    if (!is_valid_sid_string(owner_sid) || out == NULL || out_cap == 0u) {
        return PREET_WINPIPE_ERR_INVALID_ARG;
    }
    /* Protected DACL (D:P): only the owning user SID gets Generic All (GA). */
    const char *prefix = "D:P(A;;GA;;;";
    const char *suffix = ")";
    size_t needed = strlen(prefix) + strlen(owner_sid) + strlen(suffix) + 1u;
    if (needed > out_cap) {
        return PREET_WINPIPE_ERR_BUFFER_TOO_SMALL;
    }
    int written = snprintf(out, out_cap, "%s%s%s", prefix, owner_sid, suffix);
    if (written < 0 || (size_t)written >= out_cap) {
        return PREET_WINPIPE_ERR_BUFFER_TOO_SMALL;
    }
    return PREET_WINPIPE_OK;
}

int preet_winpipe_encode_frame_header(uint32_t payload_len, uint8_t out_hdr[PREET_WINPIPE_HEADER_BYTES]) {
    if (out_hdr == NULL) {
        return PREET_WINPIPE_ERR_INVALID_ARG;
    }
    if (payload_len == 0u || payload_len > PREET_WINPIPE_MAX_FRAME_BYTES) {
        return PREET_WINPIPE_ERR_FRAME_TOO_LARGE;
    }
    out_hdr[0] = (uint8_t)(payload_len & 0xFFu);
    out_hdr[1] = (uint8_t)((payload_len >> 8u) & 0xFFu);
    out_hdr[2] = (uint8_t)((payload_len >> 16u) & 0xFFu);
    out_hdr[3] = (uint8_t)((payload_len >> 24u) & 0xFFu);
    return PREET_WINPIPE_OK;
}

int preet_winpipe_decode_frame_header(
    const uint8_t hdr[PREET_WINPIPE_HEADER_BYTES],
    uint32_t *out_payload_len
) {
    if (hdr == NULL || out_payload_len == NULL) {
        return PREET_WINPIPE_ERR_INVALID_ARG;
    }
    uint32_t len = ((uint32_t)hdr[0]) |
                   ((uint32_t)hdr[1] << 8u) |
                   ((uint32_t)hdr[2] << 16u) |
                   ((uint32_t)hdr[3] << 24u);
    if (len == 0u || len > PREET_WINPIPE_MAX_FRAME_BYTES) {
        *out_payload_len = 0u;
        return PREET_WINPIPE_ERR_FRAME_TOO_LARGE;
    }
    *out_payload_len = len;
    return PREET_WINPIPE_OK;
}

#ifdef _WIN32

static int winpipe_write_all(HANDLE handle, const uint8_t *buf, uint32_t len) {
    uint32_t off = 0u;
    while (off < len) {
        DWORD wrote = 0u;
        if (!WriteFile(handle, buf + off, (DWORD)(len - off), &wrote, NULL)) {
            return PREET_WINPIPE_ERR_IO;
        }
        if (wrote == 0u) {
            return PREET_WINPIPE_ERR_IO;
        }
        off += (uint32_t)wrote;
    }
    return PREET_WINPIPE_OK;
}

static int winpipe_read_exact(HANDLE handle, uint8_t *buf, uint32_t len) {
    uint32_t off = 0u;
    while (off < len) {
        DWORD got = 0u;
        if (!ReadFile(handle, buf + off, (DWORD)(len - off), &got, NULL)) {
            DWORD err = GetLastError();
            if (err == ERROR_BROKEN_PIPE || err == ERROR_PIPE_NOT_CONNECTED) {
                return PREET_WINPIPE_ERR_EOF;
            }
            return PREET_WINPIPE_ERR_IO;
        }
        if (got == 0u) {
            return PREET_WINPIPE_ERR_EOF;
        }
        off += (uint32_t)got;
    }
    return PREET_WINPIPE_OK;
}

static int winpipe_get_current_user_sddl(wchar_t *out_w, size_t out_w_cap) {
    HANDLE token = NULL;
    if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &token)) {
        return PREET_WINPIPE_ERR_SECURITY;
    }
    DWORD needed = 0u;
    GetTokenInformation(token, TokenUser, NULL, 0u, &needed);
    if (needed == 0u || needed > 4096u) {
        CloseHandle(token);
        return PREET_WINPIPE_ERR_SECURITY;
    }
    uint8_t stack_buf[4096];
    if (!GetTokenInformation(token, TokenUser, stack_buf, needed, &needed)) {
        CloseHandle(token);
        return PREET_WINPIPE_ERR_SECURITY;
    }
    CloseHandle(token);

    TOKEN_USER *tu = (TOKEN_USER *)stack_buf;
    LPSTR sid_str = NULL;
    if (!ConvertSidToStringSidA(tu->User.Sid, &sid_str) || sid_str == NULL) {
        return PREET_WINPIPE_ERR_SECURITY;
    }

    char sddl_utf8[256];
    int rc = preet_winpipe_build_owner_sddl(sid_str, sddl_utf8, sizeof(sddl_utf8));
    LocalFree(sid_str);
    if (rc != PREET_WINPIPE_OK) {
        return PREET_WINPIPE_ERR_SECURITY;
    }

    int wlen = MultiByteToWideChar(CP_UTF8, 0, sddl_utf8, -1, out_w, (int)out_w_cap);
    if (wlen <= 0) {
        return PREET_WINPIPE_ERR_SECURITY;
    }
    return PREET_WINPIPE_OK;
}

int preet_winpipe_server_create(const char *pipe_name, bool first_instance, preet_winpipe_handle_t *out) {
    if (out == NULL) {
        return PREET_WINPIPE_ERR_INVALID_ARG;
    }
    out->native_handle = NULL;
    out->is_server = false;

    int rc = preet_winpipe_validate_name(pipe_name);
    if (rc != PREET_WINPIPE_OK) {
        return rc;
    }

    wchar_t pipe_w[PREET_WINPIPE_MAX_NAME_BYTES + 1u];
    if (MultiByteToWideChar(CP_UTF8, 0, pipe_name, -1, pipe_w, (int)(PREET_WINPIPE_MAX_NAME_BYTES + 1u)) <= 0) {
        return PREET_WINPIPE_ERR_INVALID_ARG;
    }

    wchar_t sddl_w[256];
    rc = winpipe_get_current_user_sddl(sddl_w, sizeof(sddl_w) / sizeof(sddl_w[0]));
    if (rc != PREET_WINPIPE_OK) {
        return rc;
    }

    PSECURITY_DESCRIPTOR sd = NULL;
    if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl_w, SDDL_REVISION_1, &sd, NULL)) {
        return PREET_WINPIPE_ERR_SECURITY;
    }

    SECURITY_ATTRIBUTES sa;
    sa.nLength = sizeof(sa);
    sa.lpSecurityDescriptor = sd;
    sa.bInheritHandle = FALSE;

    DWORD open_mode = PIPE_ACCESS_DUPLEX;
    if (first_instance) {
        open_mode |= FILE_FLAG_FIRST_PIPE_INSTANCE;
    }
    DWORD pipe_mode = PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS;

    HANDLE h = CreateNamedPipeW(
        pipe_w,
        open_mode,
        pipe_mode,
        PIPE_UNLIMITED_INSTANCES,
        65536u,
        65536u,
        0u,
        &sa
    );
    LocalFree(sd);

    if (h == INVALID_HANDLE_VALUE) {
        return PREET_WINPIPE_ERR_IO;
    }
    out->native_handle = (void *)h;
    out->is_server = true;
    return PREET_WINPIPE_OK;
}

int preet_winpipe_server_accept(preet_winpipe_handle_t *server) {
    if (server == NULL || server->native_handle == NULL || !server->is_server) {
        return PREET_WINPIPE_ERR_INVALID_ARG;
    }
    HANDLE h = (HANDLE)server->native_handle;
    if (!ConnectNamedPipe(h, NULL)) {
        if (GetLastError() != ERROR_PIPE_CONNECTED) {
            return PREET_WINPIPE_ERR_IO;
        }
    }
    return PREET_WINPIPE_OK;
}

int preet_winpipe_client_connect(const char *pipe_name, preet_winpipe_handle_t *out) {
    if (out == NULL) {
        return PREET_WINPIPE_ERR_INVALID_ARG;
    }
    out->native_handle = NULL;
    out->is_server = false;

    int rc = preet_winpipe_validate_name(pipe_name);
    if (rc != PREET_WINPIPE_OK) {
        return rc;
    }

    wchar_t pipe_w[PREET_WINPIPE_MAX_NAME_BYTES + 1u];
    if (MultiByteToWideChar(CP_UTF8, 0, pipe_name, -1, pipe_w, (int)(PREET_WINPIPE_MAX_NAME_BYTES + 1u)) <= 0) {
        return PREET_WINPIPE_ERR_INVALID_ARG;
    }

    HANDLE h = CreateFileW(
        pipe_w,
        GENERIC_READ | GENERIC_WRITE,
        0u,
        NULL,
        OPEN_EXISTING,
        SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION,
        NULL
    );
    if (h == INVALID_HANDLE_VALUE) {
        return PREET_WINPIPE_ERR_IO;
    }
    out->native_handle = (void *)h;
    out->is_server = false;
    return PREET_WINPIPE_OK;
}

int preet_winpipe_write_frame(preet_winpipe_handle_t *h, const uint8_t *payload, uint32_t payload_len) {
    if (h == NULL || h->native_handle == NULL || payload == NULL) {
        return PREET_WINPIPE_ERR_INVALID_ARG;
    }
    uint8_t hdr[PREET_WINPIPE_HEADER_BYTES];
    int rc = preet_winpipe_encode_frame_header(payload_len, hdr);
    if (rc != PREET_WINPIPE_OK) {
        return rc;
    }
    HANDLE native = (HANDLE)h->native_handle;
    rc = winpipe_write_all(native, hdr, PREET_WINPIPE_HEADER_BYTES);
    if (rc != PREET_WINPIPE_OK) {
        return rc;
    }
    return winpipe_write_all(native, payload, payload_len);
}

int preet_winpipe_read_frame(
    preet_winpipe_handle_t *h,
    uint8_t *out_buf,
    uint32_t out_cap,
    uint32_t *out_len
) {
    if (h == NULL || h->native_handle == NULL || out_buf == NULL || out_len == NULL) {
        return PREET_WINPIPE_ERR_INVALID_ARG;
    }
    *out_len = 0u;
    uint8_t hdr[PREET_WINPIPE_HEADER_BYTES];
    HANDLE native = (HANDLE)h->native_handle;
    int rc = winpipe_read_exact(native, hdr, PREET_WINPIPE_HEADER_BYTES);
    if (rc != PREET_WINPIPE_OK) {
        return rc;
    }
    uint32_t frame_len = 0u;
    rc = preet_winpipe_decode_frame_header(hdr, &frame_len);
    if (rc != PREET_WINPIPE_OK) {
        return rc;
    }
    if (frame_len > out_cap) {
        return PREET_WINPIPE_ERR_BUFFER_TOO_SMALL;
    }
    rc = winpipe_read_exact(native, out_buf, frame_len);
    if (rc != PREET_WINPIPE_OK) {
        return rc;
    }
    *out_len = frame_len;
    return PREET_WINPIPE_OK;
}

void preet_winpipe_close(preet_winpipe_handle_t *h) {
    if (h == NULL || h->native_handle == NULL) {
        return;
    }
    HANDLE native = (HANDLE)h->native_handle;
    if (h->is_server) {
        DisconnectNamedPipe(native);
    }
    CloseHandle(native);
    h->native_handle = NULL;
    h->is_server = false;
}

#else /* POSIX host: strict fail-closed contract stub */

int preet_winpipe_server_create(const char *pipe_name, bool first_instance, preet_winpipe_handle_t *out) {
    (void)first_instance;
    if (out == NULL) {
        return PREET_WINPIPE_ERR_INVALID_ARG;
    }
    out->native_handle = NULL;
    out->is_server = false;
    int rc = preet_winpipe_validate_name(pipe_name);
    if (rc != PREET_WINPIPE_OK) {
        return rc;
    }
    return PREET_WINPIPE_ERR_UNSUPPORTED;
}

int preet_winpipe_server_accept(preet_winpipe_handle_t *server) {
    if (server == NULL) {
        return PREET_WINPIPE_ERR_INVALID_ARG;
    }
    return PREET_WINPIPE_ERR_UNSUPPORTED;
}

int preet_winpipe_client_connect(const char *pipe_name, preet_winpipe_handle_t *out) {
    if (out == NULL) {
        return PREET_WINPIPE_ERR_INVALID_ARG;
    }
    out->native_handle = NULL;
    out->is_server = false;
    int rc = preet_winpipe_validate_name(pipe_name);
    if (rc != PREET_WINPIPE_OK) {
        return rc;
    }
    return PREET_WINPIPE_ERR_UNSUPPORTED;
}

int preet_winpipe_write_frame(preet_winpipe_handle_t *h, const uint8_t *payload, uint32_t payload_len) {
    if (h == NULL || payload == NULL) {
        return PREET_WINPIPE_ERR_INVALID_ARG;
    }
    uint8_t hdr[PREET_WINPIPE_HEADER_BYTES];
    int rc = preet_winpipe_encode_frame_header(payload_len, hdr);
    if (rc != PREET_WINPIPE_OK) {
        return rc;
    }
    return PREET_WINPIPE_ERR_UNSUPPORTED;
}

int preet_winpipe_read_frame(
    preet_winpipe_handle_t *h,
    uint8_t *out_buf,
    uint32_t out_cap,
    uint32_t *out_len
) {
    if (h == NULL || out_buf == NULL || out_len == NULL || out_cap == 0u) {
        return PREET_WINPIPE_ERR_INVALID_ARG;
    }
    *out_len = 0u;
    return PREET_WINPIPE_ERR_UNSUPPORTED;
}

void preet_winpipe_close(preet_winpipe_handle_t *h) {
    if (h == NULL) {
        return;
    }
    h->native_handle = NULL;
    h->is_server = false;
}

#endif

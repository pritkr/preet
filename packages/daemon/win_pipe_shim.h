#ifndef PREET_WIN_PIPE_SHIM_H
#define PREET_WIN_PIPE_SHIM_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define PREET_WINPIPE_NAME_PREFIX "\\\\.\\pipe\\preet-"
#define PREET_WINPIPE_MAX_NAME_BYTES 128u
#define PREET_WINPIPE_HEADER_BYTES 4u
#define PREET_WINPIPE_MAX_FRAME_BYTES 1048576u /* 1 MiB, matches uds_poll */
#define PREET_WINPIPE_MAX_SID_BYTES 128u

enum {
    PREET_WINPIPE_OK = 0,
    PREET_WINPIPE_ERR_INVALID_ARG = -1,
    PREET_WINPIPE_ERR_FRAME_TOO_LARGE = -2,
    PREET_WINPIPE_ERR_BUFFER_TOO_SMALL = -3,
    PREET_WINPIPE_ERR_UNSUPPORTED = -4,
    PREET_WINPIPE_ERR_IO = -5,
    PREET_WINPIPE_ERR_EOF = -6,
    PREET_WINPIPE_ERR_SECURITY = -7
};

typedef struct preet_winpipe_handle {
    void *native_handle;
    bool is_server;
} preet_winpipe_handle_t;

/* Returns true only when compiled on Windows (_WIN32). */
bool preet_winpipe_is_supported(void);

/* Validates a Preet named-pipe path: "\\\\.\\pipe\\preet-<safe-suffix>", max 128 bytes. */
int preet_winpipe_validate_name(const char *pipe_name);

/* Validates an owner SID ("S-1-...") and builds a protected owner-only SDDL string:
 * "D:P(A;;GA;;;<owner_sid>)" (rejects Everyone/Network/remote access). */
int preet_winpipe_build_owner_sddl(const char *owner_sid, char *out, size_t out_cap);

/* Encodes a 4-byte little-endian frame length header (matching uds_poll framing). */
int preet_winpipe_encode_frame_header(uint32_t payload_len, uint8_t out_hdr[PREET_WINPIPE_HEADER_BYTES]);

/* Decodes a 4-byte little-endian frame length header and enforces 1 MiB max cap. */
int preet_winpipe_decode_frame_header(
    const uint8_t hdr[PREET_WINPIPE_HEADER_BYTES],
    uint32_t *out_payload_len
);

/* Creates a local-only, owner-SID-isolated named pipe server instance
 * (PIPE_REJECT_REMOTE_CLIENTS on Windows; fails closed with UNSUPPORTED on POSIX). */
int preet_winpipe_server_create(const char *pipe_name, bool first_instance, preet_winpipe_handle_t *out);

/* Waits for a client connection on a server pipe instance. */
int preet_winpipe_server_accept(preet_winpipe_handle_t *server);

/* Connects to a local Preet named pipe server. */
int preet_winpipe_client_connect(const char *pipe_name, preet_winpipe_handle_t *out);

/* Writes a length-prefixed [u32_le][payload] frame. */
int preet_winpipe_write_frame(preet_winpipe_handle_t *h, const uint8_t *payload, uint32_t payload_len);

/* Reads a length-prefixed [u32_le][payload] frame into out_buf[0..out_cap). */
int preet_winpipe_read_frame(
    preet_winpipe_handle_t *h,
    uint8_t *out_buf,
    uint32_t out_cap,
    uint32_t *out_len
);

/* Closes a server or client named pipe handle. Safe on NULL/closed handle. */
void preet_winpipe_close(preet_winpipe_handle_t *h);

#ifdef __cplusplus
}
#endif

#endif /* PREET_WIN_PIPE_SHIM_H */

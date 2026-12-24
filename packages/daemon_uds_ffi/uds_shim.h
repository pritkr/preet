#ifndef PREET_UDS_SHIM_H
#define PREET_UDS_SHIM_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* Wire protocol constants (aligned with codec.blood and transport_uds.rs). */
#define PREET_UDS_MAX_FRAME_BYTES 1048576u
#define PREET_UDS_HEADER_BYTES    4u

/* Typed error codes returned by preet_uds_* functions. */
typedef enum preet_uds_status {
    PREET_UDS_OK                   =  0,
    PREET_UDS_ERR_INVALID_ARG      = -1,
    PREET_UDS_ERR_PATH_TOO_LONG    = -2,
    PREET_UDS_ERR_SYS              = -3,
    PREET_UDS_ERR_PEER_AUTH        = -4,
    PREET_UDS_ERR_FRAME_EMPTY      = -5,
    PREET_UDS_ERR_FRAME_TOO_LARGE  = -6,
    PREET_UDS_ERR_BUFFER_TOO_SMALL = -7,
    PREET_UDS_ERR_EOF              = -8
} preet_uds_status_t;

/*
 * Verify that the peer on a connected AF_UNIX stream socket has the same UID
 * as geteuid(). Fails closed if the peer credential cannot be obtained or
 * does not match.
 */
int preet_uds_verify_peer_uid(int fd);

/*
 * Create, bind (with umask(077) and explicit chmod(path, 0600)), and listen on
 * a Unix domain stream socket at `path` with FD_CLOEXEC set. Never truncates
 * `path`. If bind fails with EADDRINUSE, probes the existing socket path and
 * unlinks/retries once only when connect fails with ECONNREFUSED (stale socket).
 *
 * Note: umask() is process-wide; bind listeners during single-threaded startup
 * or synchronize externally with other file-creating threads.
 */
int preet_uds_listen(const char *path, int backlog, int *out_fd);

/*
 * Accept one client connection on `listen_fd` (retrying EINTR), set FD_CLOEXEC,
 * configure default SO_RCVTIMEO/SO_SNDTIMEO timeouts, and verify the peer UID
 * matches geteuid(). On verification failure, closes the accepted descriptor
 * and returns PREET_UDS_ERR_PEER_AUTH.
 */
int preet_uds_accept(int listen_fd, int *out_fd);

/*
 * Connect to a Unix domain stream socket at `path` (never truncating `path`,
 * retrying EINTR), set FD_CLOEXEC, configure default SO_RCVTIMEO/SO_SNDTIMEO
 * timeouts, and verify the server peer UID matches geteuid(). On verification
 * failure, closes the descriptor and returns PREET_UDS_ERR_PEER_AUTH.
 */
int preet_uds_connect(const char *path, int *out_fd);

/*
 * Send one length-prefixed frame: 4-byte little-endian uint32 length prefix
 * followed by `len` payload bytes. Rejects empty and >1 MiB payloads before
 * writing any bytes. Zero dynamic allocation.
 */
int preet_uds_send_frame(int fd, const uint8_t *payload, size_t len);

/*
 * Receive one length-prefixed frame into caller-owned `out_buf` of capacity
 * `buf_cap`. Rejects zero-length, oversized (>1 MiB), buffer-too-small, and
 * truncated frames without allocating.
 */
int preet_uds_recv_frame(int fd, uint8_t *out_buf, size_t buf_cap, size_t *out_len);

/* Close a socket descriptor if `fd >= 0`. */
void preet_uds_close(int fd);

#ifdef __cplusplus
}
#endif

#endif /* PREET_UDS_SHIM_H */

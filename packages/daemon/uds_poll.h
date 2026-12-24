#ifndef PREET_UDS_POLL_H
#define PREET_UDS_POLL_H

#include "uds_shim.h"

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* Multi-client poll() server limits (locked p2_p3_p4_consensus_plan.md). */
#define PREET_POLL_MAX_CLIENTS        16u
#define PREET_POLL_OUTBOUND_CAP_BYTES 4194304u /* 4 MiB per client (N39) */
#define PREET_POLL_INBOUND_CAP        64u      /* Max queued inbound frames in pull mode */

/* Status codes extending preet_uds_status_t. */
typedef enum preet_poll_status {
    PREET_POLL_OK                  = PREET_UDS_OK,
    PREET_POLL_ERR_INVALID_ARG     = PREET_UDS_ERR_INVALID_ARG,
    PREET_POLL_ERR_SYS             = PREET_UDS_ERR_SYS,
    PREET_POLL_ERR_PEER_AUTH       = PREET_UDS_ERR_PEER_AUTH,
    PREET_POLL_ERR_FRAME_EMPTY     = PREET_UDS_ERR_FRAME_EMPTY,
    PREET_POLL_ERR_FRAME_TOO_LARGE = PREET_UDS_ERR_FRAME_TOO_LARGE,
    PREET_POLL_ERR_EOF             = PREET_UDS_ERR_EOF,
    PREET_POLL_ERR_FULL            = -10,
    PREET_POLL_ERR_NOT_FOUND       = -11,
    PREET_POLL_ERR_OVERFLOW        = -12,
    PREET_POLL_ERR_ALLOC           = -13,
    PREET_POLL_ERR_EMPTY           = -14
} preet_poll_status_t;

/* Callback invoked when a complete, validated frame is received from a client. */
typedef void (*preet_poll_on_frame_fn)(void *ctx,
                                       uint64_t conn_id,
                                       const uint8_t *payload,
                                       size_t len);

/*
 * Callback invoked synchronously inside preet_poll_step() (or send/disconnect)
 * when a client is disconnected due to EOF, error, invalid frame, or outbound
 * queue overflow (invariant N25).
 */
typedef void (*preet_poll_on_disconnect_fn)(void *ctx, uint64_t conn_id);

/* Opaque multi-client poll() UDS server handle. */
typedef struct preet_poll_server preet_poll_server_t;

/*
 * Create a multi-client poll() server over an already-bound, listening AF_UNIX
 * socket `listen_fd`. Sets O_NONBLOCK and FD_CLOEXEC on `listen_fd` and takes
 * ownership of it (closed by preet_poll_destroy()).
 */
int preet_poll_create(int listen_fd,
                      uint64_t daemon_epoch,
                      preet_poll_on_frame_fn on_frame,
                      preet_poll_on_disconnect_fn on_disconnect,
                      void *ctx,
                      preet_poll_server_t **out_srv);

/* Close all client sockets and the listen socket, free all queued buffers. */
void preet_poll_destroy(preet_poll_server_t *srv);

/*
 * Run one poll() iteration waiting up to `timeout_ms` milliseconds.
 * Accepts pending connections (enforcing same-UID auth via
 * preet_uds_verify_peer_uid()), reads/reassembles frames, flushes outbound
 * queues, and invokes on_frame / on_disconnect synchronously.
 */
int preet_poll_step(preet_poll_server_t *srv, int timeout_ms);

/*
 * Pop the next complete inbound frame queued in pull mode (when `on_frame == NULL`).
 * Returns PREET_POLL_OK on success, PREET_POLL_ERR_EMPTY when no frame is queued,
 * or PREET_UDS_ERR_BUFFER_TOO_SMALL (setting *out_len without dropping the frame)
 * if `out_cap` is smaller than the frame payload length.
 */
int preet_poll_pop_frame(preet_poll_server_t *srv,
                         uint64_t *out_conn_id,
                         uint8_t *out_buf,
                         size_t out_cap,
                         size_t *out_len);

/*
 * Enqueue a length-prefixed frame for `conn_id`.
 *
 * Coalescing (invariant N39):
 *   - event_kind == 0: semantic mutation/ack, strict FIFO order.
 *   - event_kind != 0: transient event. If an untouched (sent == 0) queued
 *     frame with the same (event_kind, generation_key) exists, its payload is
 *     replaced in place instead of appending.
 *
 * Overflow isolation (invariant N39):
 *   If queued bytes for `conn_id` would exceed PREET_POLL_OUTBOUND_CAP_BYTES,
 *   the stalled client is disconnected immediately (dropped_overflow++ and
 *   on_disconnect invoked) and PREET_POLL_ERR_OVERFLOW is returned.
 */
int preet_poll_send(preet_poll_server_t *srv,
                    uint64_t conn_id,
                    const uint8_t *payload,
                    size_t len,
                    uint32_t event_kind,
                    uint64_t generation_key);

/*
 * Broadcast a frame to all currently connected clients using the same
 * coalescing and per-client overflow-isolation rules as preet_poll_send().
 * Stalled clients that overflow are disconnected without blocking others.
 */
int preet_poll_broadcast(preet_poll_server_t *srv,
                         const uint8_t *payload,
                         size_t len,
                         uint32_t event_kind,
                         uint64_t generation_key);

/* Explicitly disconnect a client by `conn_id` and fire on_disconnect. */
int preet_poll_disconnect(preet_poll_server_t *srv, uint64_t conn_id);

/* Monotonic daemon_epoch / state_rev accessors (invariant N38). */
uint64_t preet_poll_daemon_epoch(const preet_poll_server_t *srv);
uint64_t preet_poll_state_rev(const preet_poll_server_t *srv);
uint64_t preet_poll_next_state_rev(preet_poll_server_t *srv);

/* Diagnostic counters. */
uint64_t preet_poll_dropped_overflow(const preet_poll_server_t *srv);
size_t preet_poll_client_count(const preet_poll_server_t *srv);

#ifdef __cplusplus
}
#endif

#endif /* PREET_UDS_POLL_H */

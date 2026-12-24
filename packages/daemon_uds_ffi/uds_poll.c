#if defined(__linux__) && !defined(_GNU_SOURCE)
#define _GNU_SOURCE
#elif defined(__APPLE__) && !defined(_DARWIN_C_SOURCE)
#define _DARWIN_C_SOURCE
#elif !defined(_POSIX_C_SOURCE)
#define _POSIX_C_SOURCE 200809L
#endif

#include "uds_poll.h"

#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/types.h>
#include <unistd.h>

typedef struct preet_out_frame {
    struct preet_out_frame *next;
    uint32_t event_kind;
    uint64_t generation_key;
    uint8_t *data; /* 4-byte LE header + payload */
    size_t len;    /* PREET_UDS_HEADER_BYTES + payload_len */
    size_t sent;   /* bytes already written to socket */
} preet_out_frame_t;

typedef struct preet_poll_client {
    int active;
    int fd;
    uint64_t conn_id;

    /* Inbound frame reassembly state. */
    uint8_t rx_header[PREET_UDS_HEADER_BYTES];
    size_t rx_header_pos;
    uint32_t rx_payload_len;
    uint8_t *rx_payload;
    size_t rx_payload_pos;

    /* Outbound coalescing queue. */
    preet_out_frame_t *tx_head;
    preet_out_frame_t *tx_tail;
    size_t tx_bytes;
} preet_poll_client_t;

typedef struct preet_in_frame {
    struct preet_in_frame *next;
    uint64_t conn_id;
    uint8_t *payload;
    size_t len;
} preet_in_frame_t;

struct preet_poll_server {
    int listen_fd;
    uint64_t daemon_epoch;
    uint64_t state_rev;
    uint64_t next_conn_id;
    uint64_t dropped_overflow;
    size_t client_count;

    preet_poll_on_frame_fn on_frame;
    preet_poll_on_disconnect_fn on_disconnect;
    void *ctx;

    /* Bounded FIFO for pull-mode inbound frames when on_frame == NULL. */
    preet_in_frame_t *rx_head;
    preet_in_frame_t *rx_tail;
    size_t rx_count;

    preet_poll_client_t clients[PREET_POLL_MAX_CLIENTS];
};

static int set_fd_flag(int fd, int get_cmd, int set_cmd, int flag) {
    int flags = fcntl(fd, get_cmd);
    if (flags < 0) {
        return PREET_POLL_ERR_SYS;
    }
    if ((flags & flag) != 0) {
        return PREET_POLL_OK;
    }
    if (fcntl(fd, set_cmd, flags | flag) != 0) {
        return PREET_POLL_ERR_SYS;
    }
    return PREET_POLL_OK;
}

static int configure_nonblock_cloexec(int fd) {
    int rc = set_fd_flag(fd, F_GETFD, F_SETFD, FD_CLOEXEC);
    if (rc != PREET_POLL_OK) {
        return rc;
    }
    return set_fd_flag(fd, F_GETFL, F_SETFL, O_NONBLOCK);
}

static int disable_sigpipe(int fd) {
#if defined(SO_NOSIGPIPE)
    int one = 1;
    if (setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &one, (socklen_t)sizeof(one)) != 0) {
        return PREET_POLL_ERR_SYS;
    }
#else
    (void)fd;
#endif
    return PREET_POLL_OK;
}

static void encode_le32(uint8_t out[PREET_UDS_HEADER_BYTES], uint32_t value) {
    out[0] = (uint8_t)(value & 0xFFu);
    out[1] = (uint8_t)((value >> 8) & 0xFFu);
    out[2] = (uint8_t)((value >> 16) & 0xFFu);
    out[3] = (uint8_t)((value >> 24) & 0xFFu);
}

static uint32_t decode_le32(const uint8_t in[PREET_UDS_HEADER_BYTES]) {
    return ((uint32_t)in[0]) |
           ((uint32_t)in[1] << 8) |
           ((uint32_t)in[2] << 16) |
           ((uint32_t)in[3] << 24);
}

static void free_tx_queue(preet_poll_client_t *c) {
    preet_out_frame_t *cur = c->tx_head;
    while (cur != NULL) {
        preet_out_frame_t *next = cur->next;
        free(cur->data);
        free(cur);
        cur = next;
    }
    c->tx_head = NULL;
    c->tx_tail = NULL;
    c->tx_bytes = 0;
}

static void reset_rx_state(preet_poll_client_t *c) {
    c->rx_header_pos = 0;
    c->rx_payload_len = 0;
    free(c->rx_payload);
    c->rx_payload = NULL;
    c->rx_payload_pos = 0;
}

static void disconnect_client(preet_poll_server_t *srv, size_t slot) {
    preet_poll_client_t *c = &srv->clients[slot];
    if (!c->active) {
        return;
    }

    uint64_t conn_id = c->conn_id;
    int fd = c->fd;

    c->active = 0;
    c->fd = -1;
    c->conn_id = 0;
    reset_rx_state(c);
    free_tx_queue(c);
    if (srv->client_count > 0) {
        srv->client_count--;
    }

    preet_uds_close(fd);

    if (srv->on_disconnect != NULL) {
        srv->on_disconnect(srv->ctx, conn_id);
    }
}

static int find_client_slot(const preet_poll_server_t *srv, uint64_t conn_id, size_t *out_slot) {
    for (size_t i = 0; i < PREET_POLL_MAX_CLIENTS; i++) {
        if (srv->clients[i].active && srv->clients[i].conn_id == conn_id) {
            *out_slot = i;
            return PREET_POLL_OK;
        }
    }
    return PREET_POLL_ERR_NOT_FOUND;
}

static int find_free_slot(const preet_poll_server_t *srv, size_t *out_slot) {
    for (size_t i = 0; i < PREET_POLL_MAX_CLIENTS; i++) {
        if (!srv->clients[i].active) {
            *out_slot = i;
            return PREET_POLL_OK;
        }
    }
    return PREET_POLL_ERR_FULL;
}

static uint8_t *alloc_framed_buffer(const uint8_t *payload, size_t len, size_t *out_total) {
    size_t total = PREET_UDS_HEADER_BYTES + len;
    uint8_t *buf = (uint8_t *)malloc(total);
    if (buf == NULL) {
        return NULL;
    }
    encode_le32(buf, (uint32_t)len);
    memcpy(buf + PREET_UDS_HEADER_BYTES, payload, len);
    *out_total = total;
    return buf;
}

static int enqueue_for_slot(preet_poll_server_t *srv,
                            size_t slot,
                            const uint8_t *payload,
                            size_t len,
                            uint32_t event_kind,
                            uint64_t generation_key) {
    preet_poll_client_t *c = &srv->clients[slot];
    if (!c->active) {
        return PREET_POLL_ERR_NOT_FOUND;
    }

    size_t frame_total = PREET_UDS_HEADER_BYTES + len;

    /* N39: Coalesce transient events (event_kind != 0) with matching key if untouched. */
    if (event_kind != 0) {
        for (preet_out_frame_t *f = c->tx_head; f != NULL; f = f->next) {
            if (f->sent == 0 &&
                f->event_kind == event_kind &&
                f->generation_key == generation_key) {
                size_t remaining_without = c->tx_bytes - f->len;
                if (frame_total > (size_t)PREET_POLL_OUTBOUND_CAP_BYTES - remaining_without) {
                    srv->dropped_overflow++;
                    disconnect_client(srv, slot);
                    return PREET_POLL_ERR_OVERFLOW;
                }

                size_t allocated_total = 0;
                uint8_t *new_data = alloc_framed_buffer(payload, len, &allocated_total);
                if (new_data == NULL) {
                    return PREET_POLL_ERR_ALLOC;
                }

                free(f->data);
                f->data = new_data;
                f->len = allocated_total;
                c->tx_bytes = remaining_without + allocated_total;
                return PREET_POLL_OK;
            }
        }
    }

    /* N39: Enforce 4 MiB per-client outbound cap. */
    if (c->tx_bytes > (size_t)PREET_POLL_OUTBOUND_CAP_BYTES ||
        frame_total > (size_t)PREET_POLL_OUTBOUND_CAP_BYTES - c->tx_bytes) {
        srv->dropped_overflow++;
        disconnect_client(srv, slot);
        return PREET_POLL_ERR_OVERFLOW;
    }

    preet_out_frame_t *node = (preet_out_frame_t *)malloc(sizeof(*node));
    if (node == NULL) {
        return PREET_POLL_ERR_ALLOC;
    }

    size_t allocated_total = 0;
    uint8_t *data = alloc_framed_buffer(payload, len, &allocated_total);
    if (data == NULL) {
        free(node);
        return PREET_POLL_ERR_ALLOC;
    }

    node->next = NULL;
    node->event_kind = event_kind;
    node->generation_key = generation_key;
    node->data = data;
    node->len = allocated_total;
    node->sent = 0;

    if (c->tx_tail != NULL) {
        c->tx_tail->next = node;
    } else {
        c->tx_head = node;
    }
    c->tx_tail = node;
    c->tx_bytes += allocated_total;
    return PREET_POLL_OK;
}

static void accept_pending(preet_poll_server_t *srv) {
    for (;;) {
        int client_fd;
#if defined(__linux__) && defined(SOCK_CLOEXEC) && defined(SOCK_NONBLOCK)
        client_fd = accept4(srv->listen_fd, NULL, NULL, SOCK_CLOEXEC | SOCK_NONBLOCK);
#else
        client_fd = accept(srv->listen_fd, NULL, NULL);
#endif
        if (client_fd < 0) {
            if (errno == EINTR) {
                continue;
            }
            /* EAGAIN/EWOULDBLOCK or transient accept error. */
            break;
        }

        size_t slot = 0;
        if (find_free_slot(srv, &slot) != PREET_POLL_OK) {
            preet_uds_close(client_fd);
            continue;
        }

        if (configure_nonblock_cloexec(client_fd) != PREET_POLL_OK) {
            preet_uds_close(client_fd);
            continue;
        }

        if (disable_sigpipe(client_fd) != PREET_POLL_OK) {
            preet_uds_close(client_fd);
            continue;
        }

        if (preet_uds_verify_peer_uid(client_fd) != PREET_UDS_OK) {
            preet_uds_close(client_fd);
            continue;
        }

        preet_poll_client_t *c = &srv->clients[slot];
        memset(c, 0, sizeof(*c));
        c->active = 1;
        c->fd = client_fd;
        c->conn_id = ++srv->next_conn_id;
        srv->client_count++;
    }
}

static void handle_client_read(preet_poll_server_t *srv, size_t slot) {
    preet_poll_client_t *c = &srv->clients[slot];
    uint64_t expected_conn_id = c->conn_id;

    for (;;) {
        if (!c->active || c->conn_id != expected_conn_id) {
            return;
        }

        if (c->rx_header_pos < PREET_UDS_HEADER_BYTES) {
            ssize_t n = read(c->fd,
                             c->rx_header + c->rx_header_pos,
                             PREET_UDS_HEADER_BYTES - c->rx_header_pos);
            if (n < 0) {
                if (errno == EINTR) {
                    continue;
                }
                if (errno == EAGAIN || errno == EWOULDBLOCK) {
                    return;
                }
                disconnect_client(srv, slot);
                return;
            }
            if (n == 0) {
                disconnect_client(srv, slot);
                return;
            }

            c->rx_header_pos += (size_t)n;
            if (c->rx_header_pos == PREET_UDS_HEADER_BYTES) {
                uint32_t declared = decode_le32(c->rx_header);
                if (declared == 0 || declared > PREET_UDS_MAX_FRAME_BYTES) {
                    disconnect_client(srv, slot);
                    return;
                }
                uint8_t *buf = (uint8_t *)malloc((size_t)declared);
                if (buf == NULL) {
                    disconnect_client(srv, slot);
                    return;
                }
                c->rx_payload_len = declared;
                c->rx_payload = buf;
                c->rx_payload_pos = 0;
            }
            continue;
        }

        size_t remaining = (size_t)c->rx_payload_len - c->rx_payload_pos;
        ssize_t n = read(c->fd, c->rx_payload + c->rx_payload_pos, remaining);
        if (n < 0) {
            if (errno == EINTR) {
                continue;
            }
            if (errno == EAGAIN || errno == EWOULDBLOCK) {
                return;
            }
            disconnect_client(srv, slot);
            return;
        }
        if (n == 0) {
            disconnect_client(srv, slot);
            return;
        }

        c->rx_payload_pos += (size_t)n;
        if (c->rx_payload_pos == (size_t)c->rx_payload_len) {
            uint8_t *payload = c->rx_payload;
            size_t payload_len = (size_t)c->rx_payload_len;
            uint64_t conn_id = c->conn_id;

            /* Detach buffer before invoking callback so re-entrant calls stay clean. */
            c->rx_header_pos = 0;
            c->rx_payload_len = 0;
            c->rx_payload = NULL;
            c->rx_payload_pos = 0;

            if (srv->on_frame != NULL) {
                srv->on_frame(srv->ctx, conn_id, payload, payload_len);
                free(payload);
            } else if (srv->rx_count < PREET_POLL_INBOUND_CAP) {
                preet_in_frame_t *node = (preet_in_frame_t *)malloc(sizeof(*node));
                if (node != NULL) {
                    node->next = NULL;
                    node->conn_id = conn_id;
                    node->payload = payload;
                    node->len = payload_len;
                    if (srv->rx_tail != NULL) {
                        srv->rx_tail->next = node;
                    } else {
                        srv->rx_head = node;
                    }
                    srv->rx_tail = node;
                    srv->rx_count++;
                } else {
                    free(payload);
                }
            } else {
                free(payload);
            }
        }
    }
}

static void handle_client_write(preet_poll_server_t *srv, size_t slot) {
    preet_poll_client_t *c = &srv->clients[slot];

    while (c->active && c->tx_head != NULL) {
        preet_out_frame_t *f = c->tx_head;
        size_t remaining = f->len - f->sent;
#if defined(MSG_NOSIGNAL)
        ssize_t n = send(c->fd, f->data + f->sent, remaining, MSG_NOSIGNAL);
#else
        ssize_t n = write(c->fd, f->data + f->sent, remaining);
#endif
        if (n < 0) {
            if (errno == EINTR) {
                continue;
            }
            if (errno == EAGAIN || errno == EWOULDBLOCK) {
                return;
            }
            disconnect_client(srv, slot);
            return;
        }
        if (n == 0) {
            disconnect_client(srv, slot);
            return;
        }

        f->sent += (size_t)n;
        c->tx_bytes -= (size_t)n;

        if (f->sent == f->len) {
            c->tx_head = f->next;
            if (c->tx_head == NULL) {
                c->tx_tail = NULL;
            }
            free(f->data);
            free(f);
        }
    }
}

int preet_poll_create(int listen_fd,
                      uint64_t daemon_epoch,
                      preet_poll_on_frame_fn on_frame,
                      preet_poll_on_disconnect_fn on_disconnect,
                      void *ctx,
                      preet_poll_server_t **out_srv) {
    if (listen_fd < 0 || out_srv == NULL) {
        return PREET_POLL_ERR_INVALID_ARG;
    }

    int rc = configure_nonblock_cloexec(listen_fd);
    if (rc != PREET_POLL_OK) {
        return rc;
    }

    preet_poll_server_t *srv = (preet_poll_server_t *)calloc(1, sizeof(*srv));
    if (srv == NULL) {
        return PREET_POLL_ERR_ALLOC;
    }

    srv->listen_fd = listen_fd;
    srv->daemon_epoch = daemon_epoch;
    srv->state_rev = 0;
    srv->next_conn_id = 0;
    srv->dropped_overflow = 0;
    srv->client_count = 0;
    srv->on_frame = on_frame;
    srv->on_disconnect = on_disconnect;
    srv->ctx = ctx;

    for (size_t i = 0; i < PREET_POLL_MAX_CLIENTS; i++) {
        srv->clients[i].fd = -1;
    }

    *out_srv = srv;
    return PREET_POLL_OK;
}

void preet_poll_destroy(preet_poll_server_t *srv) {
    if (srv == NULL) {
        return;
    }

    for (size_t i = 0; i < PREET_POLL_MAX_CLIENTS; i++) {
        preet_poll_client_t *c = &srv->clients[i];
        if (c->active) {
            int fd = c->fd;
            c->active = 0;
            c->fd = -1;
            reset_rx_state(c);
            free_tx_queue(c);
            preet_uds_close(fd);
        }
    }

    preet_in_frame_t *rx = srv->rx_head;
    while (rx != NULL) {
        preet_in_frame_t *next = rx->next;
        free(rx->payload);
        free(rx);
        rx = next;
    }
    srv->rx_head = NULL;
    srv->rx_tail = NULL;
    srv->rx_count = 0;

    preet_uds_close(srv->listen_fd);
    srv->listen_fd = -1;
    free(srv);
}

int preet_poll_step(preet_poll_server_t *srv, int timeout_ms) {
    if (srv == NULL) {
        return PREET_POLL_ERR_INVALID_ARG;
    }

    struct pollfd fds[1u + PREET_POLL_MAX_CLIENTS];
    size_t slots[PREET_POLL_MAX_CLIENTS];
    uint64_t conn_ids[PREET_POLL_MAX_CLIENTS];
    nfds_t nfds = 0;

    fds[nfds].fd = srv->listen_fd;
    fds[nfds].events = POLLIN;
    fds[nfds].revents = 0;
    nfds++;

    for (size_t i = 0; i < PREET_POLL_MAX_CLIENTS; i++) {
        preet_poll_client_t *c = &srv->clients[i];
        if (!c->active) {
            continue;
        }
        size_t idx = (size_t)(nfds - 1u);
        slots[idx] = i;
        conn_ids[idx] = c->conn_id;
        fds[nfds].fd = c->fd;
        fds[nfds].events = POLLIN | ((c->tx_head != NULL) ? POLLOUT : 0);
        fds[nfds].revents = 0;
        nfds++;
    }

    int ready;
    for (;;) {
        ready = poll(fds, nfds, timeout_ms);
        if (ready < 0 && errno == EINTR) {
            continue;
        }
        break;
    }
    if (ready < 0) {
        return PREET_POLL_ERR_SYS;
    }
    if (ready == 0) {
        return PREET_POLL_OK;
    }

    /* Process active clients first so newly accepted slots aren't confused. */
    for (nfds_t p = 1; p < nfds; p++) {
        short rev = fds[p].revents;
        if (rev == 0) {
            continue;
        }

        size_t idx = (size_t)(p - 1u);
        size_t slot = slots[idx];
        uint64_t expected_conn_id = conn_ids[idx];

        if ((rev & POLLIN) != 0) {
            if (srv->clients[slot].active && srv->clients[slot].conn_id == expected_conn_id) {
                handle_client_read(srv, slot);
            }
        }
        if ((rev & POLLOUT) != 0) {
            if (srv->clients[slot].active && srv->clients[slot].conn_id == expected_conn_id) {
                handle_client_write(srv, slot);
            }
        }
        if ((rev & (POLLERR | POLLHUP | POLLNVAL)) != 0) {
            if (srv->clients[slot].active && srv->clients[slot].conn_id == expected_conn_id) {
                disconnect_client(srv, slot);
            }
        }
    }

    if ((fds[0].revents & POLLIN) != 0) {
        accept_pending(srv);
    }

    return PREET_POLL_OK;
}

int preet_poll_pop_frame(preet_poll_server_t *srv,
                         uint64_t *out_conn_id,
                         uint8_t *out_buf,
                         size_t out_cap,
                         size_t *out_len) {
    if (srv == NULL || out_conn_id == NULL || out_buf == NULL || out_len == NULL) {
        return PREET_POLL_ERR_INVALID_ARG;
    }
    preet_in_frame_t *node = srv->rx_head;
    if (node == NULL) {
        *out_conn_id = 0;
        *out_len = 0;
        return PREET_POLL_ERR_EMPTY;
    }
    if (out_cap < node->len) {
        *out_conn_id = node->conn_id;
        *out_len = node->len;
        return PREET_UDS_ERR_BUFFER_TOO_SMALL;
    }

    memcpy(out_buf, node->payload, node->len);
    *out_conn_id = node->conn_id;
    *out_len = node->len;

    srv->rx_head = node->next;
    if (srv->rx_head == NULL) {
        srv->rx_tail = NULL;
    }
    if (srv->rx_count > 0) {
        srv->rx_count--;
    }
    free(node->payload);
    free(node);
    return PREET_POLL_OK;
}

int preet_poll_send(preet_poll_server_t *srv,
                    uint64_t conn_id,
                    const uint8_t *payload,
                    size_t len,
                    uint32_t event_kind,
                    uint64_t generation_key) {
    if (srv == NULL || payload == NULL || conn_id == 0) {
        return PREET_POLL_ERR_INVALID_ARG;
    }
    if (len == 0) {
        return PREET_POLL_ERR_FRAME_EMPTY;
    }
    if (len > PREET_UDS_MAX_FRAME_BYTES) {
        return PREET_POLL_ERR_FRAME_TOO_LARGE;
    }

    size_t slot = 0;
    int rc = find_client_slot(srv, conn_id, &slot);
    if (rc != PREET_POLL_OK) {
        return rc;
    }

    return enqueue_for_slot(srv, slot, payload, len, event_kind, generation_key);
}

int preet_poll_broadcast(preet_poll_server_t *srv,
                         const uint8_t *payload,
                         size_t len,
                         uint32_t event_kind,
                         uint64_t generation_key) {
    if (srv == NULL || payload == NULL) {
        return PREET_POLL_ERR_INVALID_ARG;
    }
    if (len == 0) {
        return PREET_POLL_ERR_FRAME_EMPTY;
    }
    if (len > PREET_UDS_MAX_FRAME_BYTES) {
        return PREET_POLL_ERR_FRAME_TOO_LARGE;
    }

    for (size_t i = 0; i < PREET_POLL_MAX_CLIENTS; i++) {
        if (srv->clients[i].active) {
            (void)enqueue_for_slot(srv, i, payload, len, event_kind, generation_key);
        }
    }
    return PREET_POLL_OK;
}

int preet_poll_disconnect(preet_poll_server_t *srv, uint64_t conn_id) {
    if (srv == NULL || conn_id == 0) {
        return PREET_POLL_ERR_INVALID_ARG;
    }
    size_t slot = 0;
    int rc = find_client_slot(srv, conn_id, &slot);
    if (rc != PREET_POLL_OK) {
        return rc;
    }
    disconnect_client(srv, slot);
    return PREET_POLL_OK;
}

uint64_t preet_poll_daemon_epoch(const preet_poll_server_t *srv) {
    return (srv != NULL) ? srv->daemon_epoch : 0;
}

uint64_t preet_poll_state_rev(const preet_poll_server_t *srv) {
    return (srv != NULL) ? srv->state_rev : 0;
}

uint64_t preet_poll_next_state_rev(preet_poll_server_t *srv) {
    if (srv == NULL) {
        return 0;
    }
    return ++srv->state_rev;
}

uint64_t preet_poll_dropped_overflow(const preet_poll_server_t *srv) {
    return (srv != NULL) ? srv->dropped_overflow : 0;
}

size_t preet_poll_client_count(const preet_poll_server_t *srv) {
    return (srv != NULL) ? srv->client_count : 0;
}

#if defined(__linux__) && !defined(_GNU_SOURCE)
#define _GNU_SOURCE
#elif defined(__APPLE__) && !defined(_DARWIN_C_SOURCE)
#define _DARWIN_C_SOURCE
#elif !defined(_POSIX_C_SOURCE)
#define _POSIX_C_SOURCE 200809L
#endif

#include "../uds_poll.h"

#include <assert.h>
#include <errno.h>
#include <poll.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <unistd.h>

#define MAX_EVENTS 64

typedef struct test_ctx {
    preet_poll_server_t *srv;
    int echo_on_frame;

    uint64_t rx_conn_ids[MAX_EVENTS];
    char rx_payloads[MAX_EVENTS][256];
    size_t rx_count;

    uint64_t disconnected_ids[MAX_EVENTS];
    size_t disconnect_count;
} test_ctx_t;

static void reset_ctx(test_ctx_t *ctx) {
    preet_poll_server_t *srv = ctx->srv;
    int echo = ctx->echo_on_frame;
    memset(ctx, 0, sizeof(*ctx));
    ctx->srv = srv;
    ctx->echo_on_frame = echo;
}

static void on_frame(void *raw_ctx, uint64_t conn_id, const uint8_t *payload, size_t len) {
    test_ctx_t *ctx = (test_ctx_t *)raw_ctx;
    if (ctx->rx_count < MAX_EVENTS && len < sizeof(ctx->rx_payloads[0])) {
        ctx->rx_conn_ids[ctx->rx_count] = conn_id;
        memcpy(ctx->rx_payloads[ctx->rx_count], payload, len);
        ctx->rx_payloads[ctx->rx_count][len] = '\0';
        ctx->rx_count++;
    }
    if (ctx->echo_on_frame && ctx->srv != NULL) {
        int rc = preet_poll_send(ctx->srv, conn_id, payload, len, 0, 0);
        assert(rc == PREET_POLL_OK);
    }
}

static void on_disconnect(void *raw_ctx, uint64_t conn_id) {
    test_ctx_t *ctx = (test_ctx_t *)raw_ctx;
    if (ctx->disconnect_count < MAX_EVENTS) {
        ctx->disconnected_ids[ctx->disconnect_count++] = conn_id;
    }
}

static void pump(preet_poll_server_t *srv, int iterations, int timeout_ms) {
    for (int i = 0; i < iterations; i++) {
        int rc = preet_poll_step(srv, timeout_ms);
        assert(rc == PREET_POLL_OK);
    }
}

static void send_bytes_exact(int fd, const uint8_t *buf, size_t len) {
    size_t off = 0;
    while (off < len) {
        ssize_t n = write(fd, buf + off, len - off);
        assert(n > 0);
        off += (size_t)n;
    }
}

static void encode_header(uint8_t out[4], uint32_t len) {
    out[0] = (uint8_t)(len & 0xFFu);
    out[1] = (uint8_t)((len >> 8) & 0xFFu);
    out[2] = (uint8_t)((len >> 16) & 0xFFu);
    out[3] = (uint8_t)((len >> 24) & 0xFFu);
}

static void make_temp_socket_path(char *dir_buf, size_t dir_cap, char *sock_buf, size_t sock_cap) {
    int n = snprintf(dir_buf, dir_cap, "/tmp/preet_poll_test_XXXXXX");
    assert(n > 0 && (size_t)n < dir_cap);
    char *created = mkdtemp(dir_buf);
    assert(created != NULL);
    n = snprintf(sock_buf, sock_cap, "%s/daemon.sock", dir_buf);
    assert(n > 0 && (size_t)n < sock_cap);
}

static void test_epoch_and_state_rev(void) {
    char dir[128], sock[192];
    make_temp_socket_path(dir, sizeof(dir), sock, sizeof(sock));

    int lfd = -1;
    assert(preet_uds_listen(sock, 8, &lfd) == PREET_UDS_OK);

    test_ctx_t ctx;
    memset(&ctx, 0, sizeof(ctx));
    preet_poll_server_t *srv = NULL;
    assert(preet_poll_create(lfd, 0xCAFEBABE12345678ULL, on_frame, on_disconnect, &ctx, &srv) == PREET_POLL_OK);

    assert(preet_poll_daemon_epoch(srv) == 0xCAFEBABE12345678ULL);
    assert(preet_poll_state_rev(srv) == 0);
    assert(preet_poll_next_state_rev(srv) == 1);
    assert(preet_poll_next_state_rev(srv) == 2);
    assert(preet_poll_next_state_rev(srv) == 3);
    assert(preet_poll_state_rev(srv) == 3);
    assert(preet_poll_daemon_epoch(srv) == 0xCAFEBABE12345678ULL);

    preet_poll_destroy(srv);
    (void)unlink(sock);
    (void)rmdir(dir);
    printf("[PASS] epoch & monotonic state_rev (N38)\n");
}

static void test_four_clients_utf8_and_disconnect(void) {
    char dir[128], sock[192];
    make_temp_socket_path(dir, sizeof(dir), sock, sizeof(sock));

    int lfd = -1;
    assert(preet_uds_listen(sock, 8, &lfd) == PREET_UDS_OK);

    test_ctx_t ctx;
    memset(&ctx, 0, sizeof(ctx));
    ctx.echo_on_frame = 1;
    preet_poll_server_t *srv = NULL;
    assert(preet_poll_create(lfd, 1, on_frame, on_disconnect, &ctx, &srv) == PREET_POLL_OK);
    ctx.srv = srv;

    int clients[4];
    const char *msgs[4] = {
        "hello world with spaces",
        "प्रीत संगीत सुनें — नमस्ते दुनिया",
        "track title: राग भैरवी (Live)",
        "client four ok"
    };

    for (int i = 0; i < 4; i++) {
        assert(preet_uds_connect(sock, &clients[i]) == PREET_UDS_OK);
    }
    pump(srv, 10, 5);
    assert(preet_poll_client_count(srv) == 4);

    for (int i = 0; i < 4; i++) {
        assert(preet_uds_send_frame(clients[i], (const uint8_t *)msgs[i], strlen(msgs[i])) == PREET_UDS_OK);
    }
    pump(srv, 15, 5);
    assert(ctx.rx_count == 4);

    for (int i = 0; i < 4; i++) {
        uint8_t buf[256];
        size_t got = 0;
        assert(preet_uds_recv_frame(clients[i], buf, sizeof(buf) - 1, &got) == PREET_UDS_OK);
        buf[got] = '\0';
        assert(got == strlen(msgs[i]));
        assert(memcmp(buf, msgs[i], got) == 0);
    }

    /* Verify exact conn_id fires on_disconnect (N25). */
    uint64_t expected_closed_id = ctx.rx_conn_ids[2];
    preet_uds_close(clients[2]);
    clients[2] = -1;
    pump(srv, 10, 5);

    assert(preet_poll_client_count(srv) == 3);
    assert(ctx.disconnect_count == 1);
    assert(ctx.disconnected_ids[0] == expected_closed_id);

    for (int i = 0; i < 4; i++) {
        preet_uds_close(clients[i]);
    }
    preet_poll_destroy(srv);
    (void)unlink(sock);
    (void)rmdir(dir);
    printf("[PASS] 4 concurrent clients (spaces + Devanagari UTF-8) & disconnect callback (N25)\n");
}

static void test_fragmented_writes(void) {
    char dir[128], sock[192];
    make_temp_socket_path(dir, sizeof(dir), sock, sizeof(sock));

    int lfd = -1;
    assert(preet_uds_listen(sock, 8, &lfd) == PREET_UDS_OK);

    test_ctx_t ctx;
    memset(&ctx, 0, sizeof(ctx));
    preet_poll_server_t *srv = NULL;
    assert(preet_poll_create(lfd, 2, on_frame, on_disconnect, &ctx, &srv) == PREET_POLL_OK);
    ctx.srv = srv;

    int cfd = -1;
    assert(preet_uds_connect(sock, &cfd) == PREET_UDS_OK);
    pump(srv, 5, 5);
    assert(preet_poll_client_count(srv) == 1);

    const char *msg = "fragmented प्रीत payload";
    size_t len = strlen(msg);
    uint8_t header[4];
    encode_header(header, (uint32_t)len);

    /* Send header and payload strictly one byte at a time across poll() ticks. */
    for (size_t i = 0; i < 4; i++) {
        send_bytes_exact(cfd, &header[i], 1);
        pump(srv, 2, 1);
        assert(ctx.rx_count == 0);
    }
    for (size_t i = 0; i < len; i++) {
        send_bytes_exact(cfd, (const uint8_t *)&msg[i], 1);
        pump(srv, 2, 1);
        if (i + 1 < len) {
            assert(ctx.rx_count == 0);
        }
    }

    assert(ctx.rx_count == 1);
    assert(strcmp(ctx.rx_payloads[0], msg) == 0);

    preet_uds_close(cfd);
    preet_poll_destroy(srv);
    (void)unlink(sock);
    (void)rmdir(dir);
    printf("[PASS] fragmented byte-by-byte header & payload reassembly\n");
}

static void test_coalescing_n39(void) {
    char dir[128], sock[192];
    make_temp_socket_path(dir, sizeof(dir), sock, sizeof(sock));

    int lfd = -1;
    assert(preet_uds_listen(sock, 8, &lfd) == PREET_UDS_OK);

    test_ctx_t ctx;
    memset(&ctx, 0, sizeof(ctx));
    preet_poll_server_t *srv = NULL;
    assert(preet_poll_create(lfd, 3, on_frame, on_disconnect, &ctx, &srv) == PREET_POLL_OK);
    ctx.srv = srv;

    int cfd = -1;
    assert(preet_uds_connect(sock, &cfd) == PREET_UDS_OK);
    pump(srv, 5, 5);
    assert(preet_poll_client_count(srv) == 1);

    /* Trigger one inbound frame to capture conn_id. */
    const char *hello = "hi";
    assert(preet_uds_send_frame(cfd, (const uint8_t *)hello, strlen(hello)) == PREET_UDS_OK);
    pump(srv, 5, 5);
    assert(ctx.rx_count == 1);
    uint64_t conn_id = ctx.rx_conn_ids[0];

    /* Queue: semantic "start", 5 transient updates with (event_kind=1, gen=7), semantic "end". */
    const char *s1 = "start";
    assert(preet_poll_send(srv, conn_id, (const uint8_t *)s1, strlen(s1), 0, 0) == PREET_POLL_OK);

    for (int i = 1; i <= 5; i++) {
        char tmp[32];
        int n = snprintf(tmp, sizeof(tmp), "anchor-%d", i);
        assert(n > 0);
        assert(preet_poll_send(srv, conn_id, (const uint8_t *)tmp, (size_t)n, 1u, 7ULL) == PREET_POLL_OK);
    }

    const char *s2 = "end";
    assert(preet_poll_send(srv, conn_id, (const uint8_t *)s2, strlen(s2), 0, 0) == PREET_POLL_OK);

    pump(srv, 10, 5);

    uint8_t buf[64];
    size_t got = 0;

    assert(preet_uds_recv_frame(cfd, buf, sizeof(buf) - 1, &got) == PREET_UDS_OK);
    buf[got] = '\0';
    assert(strcmp((char *)buf, "start") == 0);

    assert(preet_uds_recv_frame(cfd, buf, sizeof(buf) - 1, &got) == PREET_UDS_OK);
    buf[got] = '\0';
    assert(strcmp((char *)buf, "anchor-5") == 0);

    assert(preet_uds_recv_frame(cfd, buf, sizeof(buf) - 1, &got) == PREET_UDS_OK);
    buf[got] = '\0';
    assert(strcmp((char *)buf, "end") == 0);

    preet_uds_close(cfd);
    preet_poll_destroy(srv);
    (void)unlink(sock);
    (void)rmdir(dir);
    printf("[PASS] coalescing transient events keeps latest in order (N39)\n");
}

static void test_overflow_isolation_n39(void) {
    char dir[128], sock[192];
    make_temp_socket_path(dir, sizeof(dir), sock, sizeof(sock));

    int lfd = -1;
    assert(preet_uds_listen(sock, 8, &lfd) == PREET_UDS_OK);

    test_ctx_t ctx;
    memset(&ctx, 0, sizeof(ctx));
    preet_poll_server_t *srv = NULL;
    assert(preet_poll_create(lfd, 4, on_frame, on_disconnect, &ctx, &srv) == PREET_POLL_OK);
    ctx.srv = srv;

    int stalled_fd = -1;
    int healthy_fds[4];
    assert(preet_uds_connect(sock, &stalled_fd) == PREET_UDS_OK);
    for (int i = 0; i < 4; i++) {
        assert(preet_uds_connect(sock, &healthy_fds[i]) == PREET_UDS_OK);
    }

    /* Shrink stalled client's receive buffer so socket buffer fills quickly. */
    int small_rcvbuf = 4096;
    (void)setsockopt(stalled_fd, SOL_SOCKET, SO_RCVBUF, &small_rcvbuf, (socklen_t)sizeof(small_rcvbuf));

    pump(srv, 10, 5);
    assert(preet_poll_client_count(srv) == 5);

    /* Identify stalled conn_id via an initial frame from it. */
    const char *id_msg = "stalled";
    assert(preet_uds_send_frame(stalled_fd, (const uint8_t *)id_msg, strlen(id_msg)) == PREET_UDS_OK);
    pump(srv, 5, 5);
    assert(ctx.rx_count == 1);
    uint64_t stalled_conn_id = ctx.rx_conn_ids[0];
    reset_ctx(&ctx);

    /* Fill stalled client's outbound queue with 512 KiB semantic frames until overflow (>4 MiB). */
    size_t chunk_len = 512u * 1024u;
    uint8_t *chunk = (uint8_t *)calloc(1, chunk_len);
    assert(chunk != NULL);
    memset(chunk, 'X', chunk_len);

    int saw_overflow = 0;
    for (int i = 0; i < 20; i++) {
        int rc = preet_poll_send(srv, stalled_conn_id, chunk, chunk_len, 0, 0);
        if (rc == PREET_POLL_ERR_OVERFLOW) {
            saw_overflow = 1;
            break;
        }
        assert(rc == PREET_POLL_OK);
    }
    free(chunk);

    assert(saw_overflow == 1);
    assert(preet_poll_dropped_overflow(srv) == 1);
    assert(ctx.disconnect_count == 1);
    assert(ctx.disconnected_ids[0] == stalled_conn_id);
    assert(preet_poll_client_count(srv) == 4);

    /* Verify all 4 healthy clients still receive broadcasts uninterrupted. */
    const char *ok_msg = "healthy-broadcast";
    assert(preet_poll_broadcast(srv, (const uint8_t *)ok_msg, strlen(ok_msg), 0, 0) == PREET_POLL_OK);
    pump(srv, 10, 5);

    for (int i = 0; i < 4; i++) {
        uint8_t buf[64];
        size_t got = 0;
        assert(preet_uds_recv_frame(healthy_fds[i], buf, sizeof(buf) - 1, &got) == PREET_UDS_OK);
        buf[got] = '\0';
        assert(strcmp((char *)buf, ok_msg) == 0);
    }

    preet_uds_close(stalled_fd);
    for (int i = 0; i < 4; i++) {
        preet_uds_close(healthy_fds[i]);
    }
    preet_poll_destroy(srv);
    (void)unlink(sock);
    (void)rmdir(dir);
    printf("[PASS] overflow isolation disconnects stalled client without affecting 4 healthy clients (N39)\n");
}

static void test_pull_mode_pop_frame(void) {
    char dir[128], sock[192];
    make_temp_socket_path(dir, sizeof(dir), sock, sizeof(sock));

    int lfd = -1;
    assert(preet_uds_listen(sock, 8, &lfd) == PREET_UDS_OK);

    preet_poll_server_t *srv = NULL;
    assert(preet_poll_create(lfd, 9, NULL, NULL, NULL, &srv) == PREET_POLL_OK);

    int c1 = -1;
    int c2 = -1;
    assert(preet_uds_connect(sock, &c1) == PREET_UDS_OK);
    assert(preet_uds_connect(sock, &c2) == PREET_UDS_OK);
    pump(srv, 6, 5);
    assert(preet_poll_client_count(srv) == 2);

    uint64_t cid = 0;
    uint8_t small[2];
    uint8_t buf[64];
    size_t got = 0;
    assert(preet_poll_pop_frame(srv, &cid, buf, sizeof(buf), &got) == PREET_POLL_ERR_EMPTY);

    const char *m1 = "pull-one";
    const char *m2 = "pull-two";
    assert(preet_uds_send_frame(c1, (const uint8_t *)m1, strlen(m1)) == PREET_UDS_OK);
    assert(preet_uds_send_frame(c2, (const uint8_t *)m2, strlen(m2)) == PREET_UDS_OK);
    pump(srv, 6, 5);

    /* Small buffer does not drop frame. */
    assert(preet_poll_pop_frame(srv, &cid, small, sizeof(small), &got) == PREET_UDS_ERR_BUFFER_TOO_SMALL);
    assert(got == strlen(m1));

    assert(preet_poll_pop_frame(srv, &cid, buf, sizeof(buf) - 1, &got) == PREET_POLL_OK);
    buf[got] = '\0';
    assert(cid > 0);
    assert(strcmp((char *)buf, m1) == 0 || strcmp((char *)buf, m2) == 0);
    uint64_t first_cid = cid;

    assert(preet_poll_pop_frame(srv, &cid, buf, sizeof(buf) - 1, &got) == PREET_POLL_OK);
    buf[got] = '\0';
    assert(cid != first_cid);
    assert(strcmp((char *)buf, m1) == 0 || strcmp((char *)buf, m2) == 0);

    assert(preet_poll_pop_frame(srv, &cid, buf, sizeof(buf), &got) == PREET_POLL_ERR_EMPTY);

    preet_uds_close(c1);
    preet_uds_close(c2);
    preet_poll_destroy(srv);
    (void)unlink(sock);
    (void)rmdir(dir);
    printf("[PASS] pull-mode preet_poll_pop_frame queues & drains multi-client frames\n");
}

static void test_oversize_and_clean_disconnects(void) {
    char dir[128], sock[192];
    make_temp_socket_path(dir, sizeof(dir), sock, sizeof(sock));

    int lfd = -1;
    assert(preet_uds_listen(sock, 8, &lfd) == PREET_UDS_OK);

    test_ctx_t ctx;
    memset(&ctx, 0, sizeof(ctx));
    preet_poll_server_t *srv = NULL;
    assert(preet_poll_create(lfd, 10, on_frame, on_disconnect, &ctx, &srv) == PREET_POLL_OK);
    ctx.srv = srv;

    int c_oversize = -1, c_empty = -1, c_partial = -1, c_complete = -1;
    assert(preet_uds_connect(sock, &c_oversize) == PREET_UDS_OK);
    assert(preet_uds_connect(sock, &c_empty) == PREET_UDS_OK);
    assert(preet_uds_connect(sock, &c_partial) == PREET_UDS_OK);
    assert(preet_uds_connect(sock, &c_complete) == PREET_UDS_OK);
    pump(srv, 10, 5);
    assert(preet_poll_client_count(srv) == 4);

    /* 1. Oversize inbound header (1 MiB + 1) must drop only that client. */
    uint8_t header[4];
    encode_header(header, PREET_UDS_MAX_FRAME_BYTES + 1u);
    send_bytes_exact(c_oversize, header, 4);
    pump(srv, 6, 5);
    assert(ctx.rx_count == 0);
    assert(preet_poll_client_count(srv) == 3);
    assert(ctx.disconnect_count == 1);

    /* 2. Zero-length inbound header is rejected with a disconnect. */
    encode_header(header, 0u);
    send_bytes_exact(c_empty, header, 4);
    pump(srv, 6, 5);
    assert(ctx.rx_count == 0);
    assert(preet_poll_client_count(srv) == 2);
    assert(ctx.disconnect_count == 2);

    /* 3. Partial frame then clean close: no frame delivered, clean disconnect. */
    encode_header(header, 10u);
    send_bytes_exact(c_partial, header, 4);
    send_bytes_exact(c_partial, (const uint8_t *)"part", 4);
    preet_uds_close(c_partial);
    pump(srv, 6, 5);
    assert(ctx.rx_count == 0);
    assert(preet_poll_client_count(srv) == 1);
    assert(ctx.disconnect_count == 3);

    /* 4. Complete frame followed by clean close: frame delivered, then disconnect. */
    const char *last = "last-word";
    assert(preet_uds_send_frame(c_complete, (const uint8_t *)last, strlen(last)) == PREET_UDS_OK);
    preet_uds_close(c_complete);
    pump(srv, 8, 5);
    assert(ctx.rx_count == 1);
    assert(strcmp(ctx.rx_payloads[0], last) == 0);
    assert(preet_poll_client_count(srv) == 0);
    assert(ctx.disconnect_count == 4);
    assert(ctx.disconnected_ids[3] == ctx.rx_conn_ids[0]);

    /* 5. Server remains healthy for new clients after adversarial disconnects. */
    int healthy = -1;
    assert(preet_uds_connect(sock, &healthy) == PREET_UDS_OK);
    pump(srv, 6, 5);
    assert(preet_poll_client_count(srv) == 1);
    assert(preet_uds_send_frame(healthy, (const uint8_t *)"still-alive", 11) == PREET_UDS_OK);
    pump(srv, 6, 5);
    assert(ctx.rx_count == 2);
    assert(strcmp(ctx.rx_payloads[1], "still-alive") == 0);

    preet_uds_close(c_oversize);
    preet_uds_close(c_empty);
    preet_uds_close(healthy);
    preet_poll_destroy(srv);
    (void)unlink(sock);
    (void)rmdir(dir);
    printf("[PASS] oversize/empty/mid-frame disconnects isolate clients and keep server healthy\n");
}

static void test_partial_outbound_flush_recovery(void) {
    char dir[128], sock[192];
    make_temp_socket_path(dir, sizeof(dir), sock, sizeof(sock));

    int lfd = -1;
    assert(preet_uds_listen(sock, 8, &lfd) == PREET_UDS_OK);

    test_ctx_t ctx;
    memset(&ctx, 0, sizeof(ctx));
    preet_poll_server_t *srv = NULL;
    assert(preet_poll_create(lfd, 11, on_frame, on_disconnect, &ctx, &srv) == PREET_POLL_OK);
    ctx.srv = srv;

    int cfd = -1;
    assert(preet_uds_connect(sock, &cfd) == PREET_UDS_OK);
    pump(srv, 5, 5);
    assert(preet_poll_client_count(srv) == 1);

    /* Largest legal frame forces the nonblocking writer through partial sends. */
    const size_t payload_len = 262144u;
    uint8_t *payload = (uint8_t *)malloc(payload_len);
    uint8_t *wire = (uint8_t *)malloc(payload_len + 4u);
    assert(payload != NULL && wire != NULL);
    for (size_t i = 0; i < payload_len; i++) {
        payload[i] = (uint8_t)((i * 29u + 5u) & 0xFFu);
    }

    assert(preet_poll_broadcast(srv, payload, payload_len, 0, 0) == PREET_POLL_OK);

    /* Let the server attempt writes without draining the client socket. */
    pump(srv, 3, 1);
    assert(preet_poll_client_count(srv) == 1);
    assert(ctx.disconnect_count == 0);

    size_t want = payload_len + 4u;
    size_t have = 0;
    for (int iter = 0; iter < 2000 && have < want; iter++) {
        pump(srv, 1, 1);
        struct pollfd pfd;
        pfd.fd = cfd;
        pfd.events = POLLIN;
        pfd.revents = 0;
        int pr = poll(&pfd, 1, 2);
        if (pr > 0 && (pfd.revents & POLLIN) != 0) {
            uint8_t chunk[8192];
            size_t step = want - have;
            if (step > sizeof(chunk)) {
                step = sizeof(chunk);
            }
            ssize_t n = read(cfd, chunk, step);
            if (n < 0 && errno == EINTR) {
                continue;
            }
            assert(n > 0);
            memcpy(wire + have, chunk, (size_t)n);
            have += (size_t)n;
        }
    }
    assert(have == want);
    assert(preet_poll_client_count(srv) == 1);
    assert(ctx.disconnect_count == 0);

    uint32_t declared = (uint32_t)wire[0] | ((uint32_t)wire[1] << 8) |
                        ((uint32_t)wire[2] << 16) | ((uint32_t)wire[3] << 24);
    assert(declared == (uint32_t)payload_len);
    assert(memcmp(wire + 4, payload, payload_len) == 0);

    free(payload);
    free(wire);
    preet_uds_close(cfd);
    preet_poll_destroy(srv);
    (void)unlink(sock);
    (void)rmdir(dir);
    printf("[PASS] partial outbound flush resumes on POLLOUT and delivers frame intact\n");
}

int main(void) {
    test_epoch_and_state_rev();
    test_four_clients_utf8_and_disconnect();
    test_fragmented_writes();
    test_coalescing_n39();
    test_overflow_isolation_n39();
    test_pull_mode_pop_frame();
    test_oversize_and_clean_disconnects();
    test_partial_outbound_flush_recovery();
    printf("ALL uds_poll tests passed!\n");
    return 0;
}

#if defined(__linux__) && !defined(_GNU_SOURCE)
#define _GNU_SOURCE
#elif defined(__APPLE__) && !defined(_DARWIN_C_SOURCE)
#define _DARWIN_C_SOURCE
#elif !defined(_POSIX_C_SOURCE)
#define _POSIX_C_SOURCE 200809L
#endif

#include "../uds_shim.h"

#include <assert.h>
#include <errno.h>
#include <fcntl.h>
#include <pthread.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/time.h>
#include <sys/un.h>
#include <unistd.h>

#define LARGE_PAYLOAD_BYTES 65536u

typedef struct server_ctx {
    int listen_fd;
    int rc;
} server_ctx_t;

static void write_u32_le(uint8_t out[4], uint32_t v) {
    out[0] = (uint8_t)(v & 0xFFu);
    out[1] = (uint8_t)((v >> 8) & 0xFFu);
    out[2] = (uint8_t)((v >> 16) & 0xFFu);
    out[3] = (uint8_t)((v >> 24) & 0xFFu);
}

static void write_raw_all(int fd, const uint8_t *buf, size_t len) {
    size_t off = 0;
    while (off < len) {
        ssize_t n = write(fd, buf + off, len - off);
        if (n < 0 && errno == EINTR) {
            continue;
        }
        assert(n > 0);
        off += (size_t)n;
    }
}

static void *round_trip_server(void *arg) {
    server_ctx_t *ctx = (server_ctx_t *)arg;
    int conn_fd = -1;
    int rc = preet_uds_accept(ctx->listen_fd, &conn_fd);
    if (rc != PREET_UDS_OK) {
        ctx->rc = rc;
        return NULL;
    }

    uint8_t *buf = (uint8_t *)malloc(LARGE_PAYLOAD_BYTES);
    assert(buf != NULL);

    /* 1. Small frame echo. */
    size_t got = 0;
    rc = preet_uds_recv_frame(conn_fd, buf, LARGE_PAYLOAD_BYTES, &got);
    assert(rc == PREET_UDS_OK);
    assert(got == 5);
    assert(memcmp(buf, "hello", 5) == 0);
    rc = preet_uds_send_frame(conn_fd, buf, got);
    assert(rc == PREET_UDS_OK);

    /* 2. 64 KiB frame echo. */
    got = 0;
    rc = preet_uds_recv_frame(conn_fd, buf, LARGE_PAYLOAD_BYTES, &got);
    assert(rc == PREET_UDS_OK);
    assert(got == LARGE_PAYLOAD_BYTES);
    rc = preet_uds_send_frame(conn_fd, buf, got);
    assert(rc == PREET_UDS_OK);

    free(buf);
    preet_uds_close(conn_fd);
    ctx->rc = PREET_UDS_OK;
    return NULL;
}

static void *malformed_server(void *arg) {
    server_ctx_t *ctx = (server_ctx_t *)arg;
    uint8_t hdr[4];

    /* Conn 1: empty (len = 0) followed by oversized (len = 1048577). */
    int c1 = -1;
    assert(preet_uds_accept(ctx->listen_fd, &c1) == PREET_UDS_OK);
    write_u32_le(hdr, 0u);
    write_raw_all(c1, hdr, 4);
    write_u32_le(hdr, PREET_UDS_MAX_FRAME_BYTES + 1u);
    write_raw_all(c1, hdr, 4);
    preet_uds_close(c1);

    /* Conn 2: truncated header (2 bytes then EOF). */
    int c2 = -1;
    assert(preet_uds_accept(ctx->listen_fd, &c2) == PREET_UDS_OK);
    uint8_t short_hdr[2] = {0x05, 0x00};
    write_raw_all(c2, short_hdr, 2);
    preet_uds_close(c2);

    /* Conn 3: truncated payload (declared 10 bytes, sends 4 then EOF). */
    int c3 = -1;
    assert(preet_uds_accept(ctx->listen_fd, &c3) == PREET_UDS_OK);
    write_u32_le(hdr, 10u);
    write_raw_all(c3, hdr, 4);
    write_raw_all(c3, (const uint8_t *)"part", 4);
    preet_uds_close(c3);

    ctx->rc = PREET_UDS_OK;
    return NULL;
}

static void test_overlong_path(void) {
    struct sockaddr_un dummy;
    size_t max_len = sizeof(dummy.sun_path);
    char *long_path = (char *)malloc(max_len + 16);
    assert(long_path != NULL);
    memset(long_path, 'a', max_len + 8);
    long_path[0] = '/';
    long_path[max_len + 8] = '\0';

    int fd = -1;
    assert(preet_uds_listen(long_path, 4, &fd) == PREET_UDS_ERR_PATH_TOO_LONG);
    assert(fd == -1);
    assert(preet_uds_connect(long_path, &fd) == PREET_UDS_ERR_PATH_TOO_LONG);
    assert(fd == -1);

    free(long_path);
}

static void test_round_trip_and_mode(const char *sock_path) {
    int listen_fd = -1;
    assert(preet_uds_listen(sock_path, 4, &listen_fd) == PREET_UDS_OK);

    struct stat st;
    assert(stat(sock_path, &st) == 0);
    assert((st.st_mode & 0777) == 0600);

    server_ctx_t ctx = { .listen_fd = listen_fd, .rc = -999 };
    pthread_t th;
    assert(pthread_create(&th, NULL, round_trip_server, &ctx) == 0);

    int client_fd = -1;
    assert(preet_uds_connect(sock_path, &client_fd) == PREET_UDS_OK);
    assert(preet_uds_verify_peer_uid(client_fd) == PREET_UDS_OK);

    /* Reject invalid sends before writing anything on the wire. */
    uint8_t dummy = 1;
    assert(preet_uds_send_frame(client_fd, &dummy, 0) == PREET_UDS_ERR_FRAME_EMPTY);
    assert(preet_uds_send_frame(client_fd, &dummy, PREET_UDS_MAX_FRAME_BYTES + 1u) ==
           PREET_UDS_ERR_FRAME_TOO_LARGE);

    /* Small frame round-trip. */
    uint8_t small_rx[16];
    size_t rx_len = 0;
    assert(preet_uds_send_frame(client_fd, (const uint8_t *)"hello", 5) == PREET_UDS_OK);
    assert(preet_uds_recv_frame(client_fd, small_rx, sizeof(small_rx), &rx_len) == PREET_UDS_OK);
    assert(rx_len == 5);
    assert(memcmp(small_rx, "hello", 5) == 0);

    /* 64 KiB frame round-trip. */
    uint8_t *big_tx = (uint8_t *)malloc(LARGE_PAYLOAD_BYTES);
    uint8_t *big_rx = (uint8_t *)malloc(LARGE_PAYLOAD_BYTES);
    assert(big_tx != NULL && big_rx != NULL);
    for (size_t i = 0; i < LARGE_PAYLOAD_BYTES; i++) {
        big_tx[i] = (uint8_t)((i * 31u + 7u) & 0xFFu);
    }

    rx_len = 0;
    assert(preet_uds_send_frame(client_fd, big_tx, LARGE_PAYLOAD_BYTES) == PREET_UDS_OK);
    assert(preet_uds_recv_frame(client_fd, big_rx, LARGE_PAYLOAD_BYTES, &rx_len) == PREET_UDS_OK);
    assert(rx_len == LARGE_PAYLOAD_BYTES);
    assert(memcmp(big_tx, big_rx, LARGE_PAYLOAD_BYTES) == 0);

    free(big_tx);
    free(big_rx);
    preet_uds_close(client_fd);

    assert(pthread_join(th, NULL) == 0);
    assert(ctx.rc == PREET_UDS_OK);
    preet_uds_close(listen_fd);
    assert(unlink(sock_path) == 0);
}

static void test_malformed_frames(const char *sock_path) {
    int listen_fd = -1;
    assert(preet_uds_listen(sock_path, 4, &listen_fd) == PREET_UDS_OK);

    server_ctx_t ctx = { .listen_fd = listen_fd, .rc = -999 };
    pthread_t th;
    assert(pthread_create(&th, NULL, malformed_server, &ctx) == 0);

    uint8_t buf[64];
    size_t rx_len = 0;

    /* Conn 1: zero-length and oversized prefixes. */
    int c1 = -1;
    assert(preet_uds_connect(sock_path, &c1) == PREET_UDS_OK);
    assert(preet_uds_recv_frame(c1, buf, sizeof(buf), &rx_len) == PREET_UDS_ERR_FRAME_EMPTY);
    assert(preet_uds_recv_frame(c1, buf, sizeof(buf), &rx_len) == PREET_UDS_ERR_FRAME_TOO_LARGE);
    preet_uds_close(c1);

    /* Conn 2: truncated header. */
    int c2 = -1;
    assert(preet_uds_connect(sock_path, &c2) == PREET_UDS_OK);
    assert(preet_uds_recv_frame(c2, buf, sizeof(buf), &rx_len) == PREET_UDS_ERR_EOF);
    preet_uds_close(c2);

    /* Conn 3: truncated payload. */
    int c3 = -1;
    assert(preet_uds_connect(sock_path, &c3) == PREET_UDS_OK);
    assert(preet_uds_recv_frame(c3, buf, sizeof(buf), &rx_len) == PREET_UDS_ERR_EOF);
    preet_uds_close(c3);

    assert(pthread_join(th, NULL) == 0);
    assert(ctx.rc == PREET_UDS_OK);
    preet_uds_close(listen_fd);
    assert(unlink(sock_path) == 0);
}

static void *close_immediately_server(void *arg) {
    server_ctx_t *ctx = (server_ctx_t *)arg;
    int conn_fd = -1;
    int rc = preet_uds_accept(ctx->listen_fd, &conn_fd);
    if (rc != PREET_UDS_OK) {
        ctx->rc = rc;
        return NULL;
    }
    preet_uds_close(conn_fd);
    ctx->rc = PREET_UDS_OK;
    return NULL;
}

static void test_sigpipe_on_peer_disconnect(const char *sock_path) {
    int listen_fd = -1;
    assert(preet_uds_listen(sock_path, 4, &listen_fd) == PREET_UDS_OK);

    server_ctx_t ctx = { .listen_fd = listen_fd, .rc = -999 };
    pthread_t th;
    assert(pthread_create(&th, NULL, close_immediately_server, &ctx) == 0);

    int client_fd = -1;
    assert(preet_uds_connect(sock_path, &client_fd) == PREET_UDS_OK);

    assert(pthread_join(th, NULL) == 0);
    assert(ctx.rc == PREET_UDS_OK);

    const uint8_t msg[] = "ping";
    int saw_err_sys = 0;
    for (int i = 0; i < 8; i++) {
        int rc = preet_uds_send_frame(client_fd, msg, sizeof(msg) - 1);
        if (rc == PREET_UDS_ERR_SYS) {
            saw_err_sys = 1;
            break;
        }
        assert(rc == PREET_UDS_OK);
    }
    assert(saw_err_sys == 1);

    preet_uds_close(client_fd);
    preet_uds_close(listen_fd);
    assert(unlink(sock_path) == 0);
}

static void assert_fd_cloexec(int fd) {
    int flags = fcntl(fd, F_GETFD);
    assert(flags >= 0);
    assert((flags & FD_CLOEXEC) != 0);
}

static void assert_io_timeouts_set(int fd) {
    struct timeval tv;
    socklen_t len = (socklen_t)sizeof(tv);
    memset(&tv, 0, sizeof(tv));
    assert(getsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, &len) == 0);
    assert(tv.tv_sec == 5 && tv.tv_usec == 0);

    len = (socklen_t)sizeof(tv);
    memset(&tv, 0, sizeof(tv));
    assert(getsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &tv, &len) == 0);
    assert(tv.tv_sec == 5 && tv.tv_usec == 0);
}

static void *stale_socket_server(void *arg) {
    server_ctx_t *ctx = (server_ctx_t *)arg;

    /*
     * First connection is the EADDRINUSE probe (connect + immediate close),
     * which on macOS can cause setsockopt() in preet_uds_accept() to return
     * EINVAL or recv() to hit EOF. Loop until we serve the real client.
     */
    for (;;) {
        int conn_fd = -1;
        int rc = preet_uds_accept(ctx->listen_fd, &conn_fd);
        if (rc != PREET_UDS_OK) {
            assert(rc == PREET_UDS_ERR_SYS);
            continue;
        }
        assert_fd_cloexec(conn_fd);
        assert_io_timeouts_set(conn_fd);

        uint8_t buf[16];
        size_t got = 0;
        rc = preet_uds_recv_frame(conn_fd, buf, sizeof(buf), &got);
        if (rc == PREET_UDS_ERR_EOF) {
            preet_uds_close(conn_fd);
            continue;
        }
        assert(rc == PREET_UDS_OK);
        assert(got == 5 && memcmp(buf, "alive", 5) == 0);
        assert(preet_uds_send_frame(conn_fd, buf, got) == PREET_UDS_OK);
        preet_uds_close(conn_fd);
        break;
    }

    ctx->rc = PREET_UDS_OK;
    return NULL;
}

static void test_stale_socket_recovery_and_live_guard(const char *sock_path) {
    /* Create a listener and close it without unlinking to leave a stale socket. */
    int old_fd = -1;
    assert(preet_uds_listen(sock_path, 4, &old_fd) == PREET_UDS_OK);
    assert_fd_cloexec(old_fd);
    preet_uds_close(old_fd);

    struct stat st;
    assert(stat(sock_path, &st) == 0);

    /* Recovery: preet_uds_listen must unlink the stale socket and rebind cleanly. */
    int listen_fd = -1;
    assert(preet_uds_listen(sock_path, 4, &listen_fd) == PREET_UDS_OK);
    assert_fd_cloexec(listen_fd);
    assert(stat(sock_path, &st) == 0);
    assert((st.st_mode & 0777) == 0600);

    server_ctx_t ctx = { .listen_fd = listen_fd, .rc = -999 };
    pthread_t th;
    assert(pthread_create(&th, NULL, stale_socket_server, &ctx) == 0);

    /* Live guard: binding again must fail with EADDRINUSE and never unlink live socket. */
    int conflict_fd = -1;
    errno = 0;
    assert(preet_uds_listen(sock_path, 4, &conflict_fd) == PREET_UDS_ERR_SYS);
    assert(errno == EADDRINUSE);
    assert(conflict_fd == -1);

    /* Live listener must still be reachable and serve traffic. */
    int client_fd = -1;
    assert(preet_uds_connect(sock_path, &client_fd) == PREET_UDS_OK);
    assert_fd_cloexec(client_fd);
    assert_io_timeouts_set(client_fd);

    uint8_t rx[16];
    size_t rx_len = 0;
    assert(preet_uds_send_frame(client_fd, (const uint8_t *)"alive", 5) == PREET_UDS_OK);
    assert(preet_uds_recv_frame(client_fd, rx, sizeof(rx), &rx_len) == PREET_UDS_OK);
    assert(rx_len == 5 && memcmp(rx, "alive", 5) == 0);

    preet_uds_close(client_fd);
    assert(pthread_join(th, NULL) == 0);
    assert(ctx.rc == PREET_UDS_OK);
    preet_uds_close(listen_fd);
    assert(unlink(sock_path) == 0);
}

int main(void) {
    char dir_tmpl[] = "/tmp/preet_uds_XXXXXX";
    char *dir = mkdtemp(dir_tmpl);
    assert(dir != NULL);

    char sock_path[96];
    int n = snprintf(sock_path, sizeof(sock_path), "%s/s.sock", dir);
    assert(n > 0 && (size_t)n < sizeof(sock_path));

    test_overlong_path();
    test_round_trip_and_mode(sock_path);
    test_malformed_frames(sock_path);
    test_sigpipe_on_peer_disconnect(sock_path);
    test_stale_socket_recovery_and_live_guard(sock_path);

    /* Ensure temp socket and directory are fully removed. */
    struct stat st;
    assert(stat(sock_path, &st) != 0 && errno == ENOENT);
    assert(rmdir(dir) == 0);

    puts("uds_shim_test: ALL PASSED");
    return 0;
}

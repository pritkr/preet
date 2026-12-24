#if defined(__APPLE__)
#define _DARWIN_C_SOURCE
#else
#define _XOPEN_SOURCE 700
#define _POSIX_C_SOURCE 200809L
#endif

#include "../curl_tls_shim.h"

#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <netinet/in.h>
#include <signal.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

static int g_failures = 0;

#define CHECK(cond, msg)                                                                  \
    do {                                                                                  \
        if (!(cond)) {                                                                    \
            fprintf(stderr, "FAIL [%s:%d]: %s\n", __FILE__, __LINE__, (msg));             \
            ++g_failures;                                                                 \
        }                                                                                 \
    } while (0)

#define CHECK_STATUS(actual, expected, msg)                                               \
    do {                                                                                  \
        preet_http_status_t _a = (actual);                                                \
        preet_http_status_t _e = (expected);                                              \
        if (_a != _e) {                                                                   \
            fprintf(stderr, "FAIL [%s:%d]: %s (got %s, expected %s)\n",                   \
                    __FILE__, __LINE__, (msg),                                            \
                    preet_http_status_str(_a), preet_http_status_str(_e));                \
            ++g_failures;                                                                 \
        }                                                                                 \
    } while (0)

static void test_invalid_args(void) {
    uint8_t buf[64];
    preet_http_response_t resp;
    memset(&resp, 0, sizeof(resp));
    resp.body = buf;
    resp.body_cap = sizeof(buf);

    preet_http_request_t req;
    memset(&req, 0, sizeof(req));
    req.method = "GET";
    req.url = "https://example.com/health";
    req.max_redirects = 3;
    req.max_body_bytes = sizeof(buf);
    req.timeout_ms = 1000;

    CHECK_STATUS(preet_http_execute(NULL, &resp), PREET_HTTP_ERR_INVALID_ARG,
                 "NULL req must fail with INVALID_ARG");
    CHECK_STATUS(preet_http_execute(&req, NULL), PREET_HTTP_ERR_INVALID_ARG,
                 "NULL resp must fail with INVALID_ARG");

    req.url = NULL;
    CHECK_STATUS(preet_http_execute(&req, &resp), PREET_HTTP_ERR_INVALID_ARG,
                 "NULL url must fail with INVALID_ARG");

    req.url = "https://example.com/health";
    req.header_count = 1;
    req.headers = NULL;
    CHECK_STATUS(preet_http_execute(&req, &resp), PREET_HTTP_ERR_INVALID_ARG,
                 "header_count > 0 with NULL headers must fail with INVALID_ARG");

#ifdef PREET_HTTP_USE_LIBCURL
    /* Oversized URL exceeding PREET_HTTP_URL_MAX must fail closed. */
    char long_url[PREET_HTTP_URL_MAX + 64];
    const char *prefix = "https://example.com/";
    size_t plen = strlen(prefix);
    memcpy(long_url, prefix, plen);
    memset(long_url + plen, 'a', sizeof(long_url) - plen - 1);
    long_url[sizeof(long_url) - 1] = '\0';

    req.headers = NULL;
    req.header_count = 0;
    req.url = long_url;
    CHECK_STATUS(preet_http_execute(&req, &resp), PREET_HTTP_ERR_INVALID_ARG,
                 "oversized URL must fail with INVALID_ARG");
    CHECK(resp.body_len == 0, "oversized URL must return 0 body bytes");
#endif
}

static void test_non_https_rejected(void) {
    static const char *const k_urls[] = {
        "http://127.0.0.1:8080/test",
        "http://music.youtube.com/",
        "ftp://example.com/file",
        "file:///etc/passwd",
        "data:text/plain,hello"
    };
    uint8_t buf[64];

    for (size_t i = 0; i < sizeof(k_urls) / sizeof(k_urls[0]); ++i) {
        preet_http_response_t resp;
        memset(&resp, 0, sizeof(resp));
        resp.body = buf;
        resp.body_cap = sizeof(buf);

        preet_http_request_t req;
        memset(&req, 0, sizeof(req));
        req.method = "GET";
        req.url = k_urls[i];
        req.max_redirects = 3;
        req.max_body_bytes = sizeof(buf);
        req.timeout_ms = 1000;

        CHECK_STATUS(preet_http_execute(&req, &resp), PREET_HTTP_ERR_NON_HTTPS,
                     k_urls[i]);
        CHECK(resp.body_len == 0, "non-HTTPS request must return 0 body bytes");
    }
}

static void test_header_injection_rejected(void) {
    static const preet_http_header_t k_bad_headers[] = {
        { "X-Test", "ok\r\nX-Evil: 1" },
        { "X-Test", "ok\nX-Evil: 1" },
        { "X-Test", "ok\rX-Evil: 1" },
        { "X-Bad:Name", "value" },
        { "X Bad", "value" },
        { "X-Bad\r\n", "value" }
    };
    uint8_t buf[64];

    for (size_t i = 0; i < sizeof(k_bad_headers) / sizeof(k_bad_headers[0]); ++i) {
        preet_http_response_t resp;
        memset(&resp, 0, sizeof(resp));
        resp.body = buf;
        resp.body_cap = sizeof(buf);

        preet_http_request_t req;
        memset(&req, 0, sizeof(req));
        req.method = "GET";
        req.url = "https://example.com/health";
        req.headers = &k_bad_headers[i];
        req.header_count = 1;
        req.max_redirects = 3;
        req.max_body_bytes = sizeof(buf);
        req.timeout_ms = 1000;

        CHECK_STATUS(preet_http_execute(&req, &resp), PREET_HTTP_ERR_HEADER_INJECTION,
                     "CR/LF or invalid header must fail with HEADER_INJECTION");
        CHECK(resp.body_len == 0, "header injection rejection must return 0 body bytes");
    }
}

#ifdef PREET_HTTP_USE_LIBCURL
static void redirect_stdio_to_devnull(void) {
    int fd = open("/dev/null", O_RDWR);
    if (fd >= 0) {
        (void)dup2(fd, STDIN_FILENO);
        (void)dup2(fd, STDOUT_FILENO);
        (void)dup2(fd, STDERR_FILENO);
        if (fd > STDERR_FILENO) {
            close(fd);
        }
    }
}

static bool openssl_available(void) {
    pid_t pid = fork();
    if (pid < 0) {
        return false;
    }
    if (pid == 0) {
        redirect_stdio_to_devnull();
        char *argv[] = { "openssl", "version", NULL };
        execvp("openssl", argv);
        _exit(127);
    }
    int status = 0;
    while (waitpid(pid, &status, 0) < 0 && errno == EINTR) {
    }
    return WIFEXITED(status) && WEXITSTATUS(status) == 0;
}

static bool generate_self_signed_cert(const char *cert_path, const char *key_path) {
    pid_t pid = fork();
    if (pid < 0) {
        return false;
    }
    if (pid == 0) {
        redirect_stdio_to_devnull();
        char *argv[] = {
            "openssl", "req", "-x509",
            "-newkey", "rsa:2048",
            "-keyout", (char *)key_path,
            "-out", (char *)cert_path,
            "-days", "1",
            "-nodes",
            "-subj", "/CN=127.0.0.1",
            "-addext", "subjectAltName=IP:127.0.0.1",
            NULL
        };
        execvp("openssl", argv);
        _exit(127);
    }
    int status = 0;
    while (waitpid(pid, &status, 0) < 0 && errno == EINTR) {
    }
    return WIFEXITED(status) && WEXITSTATUS(status) == 0;
}

static uint16_t reserve_ephemeral_port(void) {
    int fd = socket(AF_INET, SOCK_STREAM, 0);
    if (fd < 0) {
        return 0;
    }
    struct sockaddr_in addr;
    memset(&addr, 0, sizeof(addr));
    addr.sin_family = AF_INET;
    if (inet_pton(AF_INET, "127.0.0.1", &addr.sin_addr) != 1) {
        close(fd);
        return 0;
    }
    addr.sin_port = 0;

    if (bind(fd, (struct sockaddr *)&addr, sizeof(addr)) != 0) {
        close(fd);
        return 0;
    }
    socklen_t len = sizeof(addr);
    if (getsockname(fd, (struct sockaddr *)&addr, &len) != 0) {
        close(fd);
        return 0;
    }
    uint16_t port = ntohs(addr.sin_port);
    close(fd);
    return port;
}

static void sleep_ms(long ms) {
    struct timespec ts;
    ts.tv_sec = ms / 1000;
    ts.tv_nsec = (ms % 1000) * 1000000L;
    nanosleep(&ts, NULL);
}

static void reap_child(pid_t pid) {
    if (pid <= 0) {
        return;
    }
    int status = 0;
    pid_t r = waitpid(pid, &status, WNOHANG);
    if (r == pid) {
        return;
    }
    (void)kill(pid, SIGTERM);
    for (int i = 0; i < 20; ++i) {
        r = waitpid(pid, &status, WNOHANG);
        if (r == pid) {
            return;
        }
        sleep_ms(25);
    }
    (void)kill(pid, SIGKILL);
    while (waitpid(pid, &status, 0) < 0 && errno == EINTR) {
    }
}

static void test_loopback_tls_rejects_self_signed(void) {
    if (!openssl_available()) {
        printf("SKIP: openssl not available; skipping live loopback TLS negative-cert test\n");
        return;
    }

    char tmpdir[] = "/tmp/preet_curl_tls_XXXXXX";
    if (mkdtemp(tmpdir) == NULL) {
        CHECK(false, "mkdtemp failed for /tmp/preet_curl_tls_XXXXXX");
        return;
    }

    char cert_path[256];
    char key_path[256];
    snprintf(cert_path, sizeof(cert_path), "%s/cert.pem", tmpdir);
    snprintf(key_path, sizeof(key_path), "%s/key.pem", tmpdir);

    pid_t server_pid = -1;

    if (!generate_self_signed_cert(cert_path, key_path)) {
        CHECK(false, "openssl failed to generate temporary self-signed cert");
        goto cleanup;
    }

    uint16_t port = reserve_ephemeral_port();
    if (port == 0) {
        CHECK(false, "failed to allocate ephemeral loopback port");
        goto cleanup;
    }

    char accept_arg[64];
    snprintf(accept_arg, sizeof(accept_arg), "127.0.0.1:%u", (unsigned)port);

    server_pid = fork();
    if (server_pid < 0) {
        CHECK(false, "fork failed for openssl s_server");
        goto cleanup;
    }
    if (server_pid == 0) {
        redirect_stdio_to_devnull();
        char *argv[] = {
            "openssl", "s_server",
            "-accept", accept_arg,
            "-www",
            "-cert", cert_path,
            "-key", key_path,
            "-naccept", "1",
            NULL
        };
        execvp("openssl", argv);
        _exit(127);
    }

    char url[512];
    snprintf(url, sizeof(url),
             "https://127.0.0.1:%u/stream?api_key=SECRET_KEY_12345&token=SUPER_SECRET_TOKEN#SECRET_FRAG",
             (unsigned)port);

    uint8_t body_buf[4096];
    preet_http_response_t resp;
    preet_http_request_t req;
    memset(&req, 0, sizeof(req));
    req.method = "GET";
    req.url = url;
    req.max_redirects = 0;
    req.max_body_bytes = sizeof(body_buf);
    req.timeout_ms = 2000;

    preet_http_status_t st = PREET_HTTP_ERR_UNAVAILABLE;
    for (int attempt = 0; attempt < 40; ++attempt) {
        memset(&resp, 0, sizeof(resp));
        resp.body = body_buf;
        resp.body_cap = sizeof(body_buf);
        st = preet_http_execute(&req, &resp);
        if (st != PREET_HTTP_ERR_UNAVAILABLE) {
            break;
        }
        int ws = 0;
        if (waitpid(server_pid, &ws, WNOHANG) == server_pid) {
            break;
        }
        sleep_ms(50);
    }

    CHECK_STATUS(st, PREET_HTTP_ERR_TLS_REJECTED,
                 "libcurl must reject untrusted self-signed loopback certificate");
    CHECK(st != PREET_HTTP_OK, "self-signed TLS handshake must never succeed");
    CHECK(resp.body_len == 0, "rejected TLS request must return 0 body bytes");
    CHECK(resp.final_url[0] == '\0', "rejected TLS request must leave final_url empty");
    CHECK(strstr(resp.error_url, "SECRET_KEY_12345") == NULL,
          "error_url must not leak api_key query parameter");
    CHECK(strstr(resp.error_url, "SUPER_SECRET_TOKEN") == NULL,
          "error_url must not leak token query parameter");
    CHECK(strstr(resp.error_url, "SECRET_FRAG") == NULL,
          "error_url must not leak URL fragment");
    CHECK(strchr(resp.error_url, '?') == NULL,
          "error_url must strip query string");
    CHECK(strchr(resp.error_url, '#') == NULL,
          "error_url must strip fragment");
    CHECK(strstr(preet_http_status_str(st), "SECRET") == NULL,
          "status string must not leak secrets");

    printf("INFO: loopback TLS test result: %s (error_url=%s, body_len=%zu)\n",
           preet_http_status_str(st), resp.error_url, resp.body_len);

cleanup:
    reap_child(server_pid);
    (void)unlink(cert_path);
    (void)unlink(key_path);
    (void)rmdir(tmpdir);
}
#endif

int main(void) {
    test_invalid_args();
    test_non_https_rejected();
    test_header_injection_rejected();

#ifdef PREET_HTTP_USE_LIBCURL
    test_loopback_tls_rejects_self_signed();
#else
    /* Verify fail-closed unavailable status when compiled without libcurl. */
    uint8_t buf[64];
    preet_http_response_t resp;
    memset(&resp, 0, sizeof(resp));
    resp.body = buf;
    resp.body_cap = sizeof(buf);

    preet_http_request_t req;
    memset(&req, 0, sizeof(req));
    req.method = "GET";
    req.url = "https://example.com/health";
    req.max_redirects = 0;
    req.max_body_bytes = sizeof(buf);
    req.timeout_ms = 1000;

    CHECK_STATUS(preet_http_execute(&req, &resp), PREET_HTTP_ERR_UNAVAILABLE,
                 "non-libcurl build must fail closed with UNAVAILABLE");
    CHECK(resp.body_len == 0, "non-libcurl build must return 0 body bytes");
    printf("SKIP: compiled without PREET_HTTP_USE_LIBCURL; live loopback test skipped\n");
#endif

    if (g_failures > 0) {
        fprintf(stderr, "FAILED: %d check(s) failed\n", g_failures);
        return 1;
    }
    printf("PASS: curl_tls_loopback_test\n");
    return 0;
}

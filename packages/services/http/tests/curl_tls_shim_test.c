#include "../curl_tls_shim.h"

#include <assert.h>
#include <stdio.h>
#include <string.h>

static void test_parse_origin(void) {
    char scheme[PREET_HTTP_SCHEME_MAX];
    char host[PREET_HTTP_HOST_MAX];
    uint16_t port = 0;

    /* Normal HTTPS */
    assert(preet_http_parse_origin(
        "https://Music.YouTube.com/watch?v=abc",
        scheme, sizeof(scheme), host, sizeof(host), &port) == PREET_HTTP_OK);
    assert(strcmp(scheme, "https") == 0);
    assert(strcmp(host, "music.youtube.com") == 0);
    assert(port == 443);

    /* Explicit port */
    assert(preet_http_parse_origin(
        "https://example.com:8443/api",
        scheme, sizeof(scheme), host, sizeof(host), &port) == PREET_HTTP_OK);
    assert(strcmp(scheme, "https") == 0);
    assert(strcmp(host, "example.com") == 0);
    assert(port == 8443);

    /* IPv6 default port */
    assert(preet_http_parse_origin(
        "https://[2001:DB8::1]/path",
        scheme, sizeof(scheme), host, sizeof(host), &port) == PREET_HTTP_OK);
    assert(strcmp(scheme, "https") == 0);
    assert(strcmp(host, "[2001:db8::1]") == 0);
    assert(port == 443);

    /* IPv6 explicit port */
    assert(preet_http_parse_origin(
        "http://[::1]:8080/health",
        scheme, sizeof(scheme), host, sizeof(host), &port) == PREET_HTTP_OK);
    assert(strcmp(scheme, "http") == 0);
    assert(strcmp(host, "[::1]") == 0);
    assert(port == 8080);

    /* Reject userinfo smuggling */
    assert(preet_http_parse_origin(
        "https://user:pass@example.com/path",
        scheme, sizeof(scheme), host, sizeof(host), &port) == PREET_HTTP_ERR_INVALID_ARG);
    assert(preet_http_parse_origin(
        "https://google.com@evil.example/path",
        scheme, sizeof(scheme), host, sizeof(host), &port) == PREET_HTTP_ERR_INVALID_ARG);

    /* Reject CR/LF/control chars */
    assert(preet_http_parse_origin(
        "https://example.com/\r\nInjected: 1",
        scheme, sizeof(scheme), host, sizeof(host), &port) == PREET_HTTP_ERR_INVALID_ARG);
    assert(preet_http_parse_origin(
        "https://example.com/\nfoo",
        scheme, sizeof(scheme), host, sizeof(host), &port) == PREET_HTTP_ERR_INVALID_ARG);
    assert(preet_http_parse_origin(
        "https://example.com/\x7f",
        scheme, sizeof(scheme), host, sizeof(host), &port) == PREET_HTTP_ERR_INVALID_ARG);

    /* Reject non-http(s) schemes and malformed ports/brackets */
    assert(preet_http_parse_origin(
        "file:///etc/passwd",
        scheme, sizeof(scheme), host, sizeof(host), &port) == PREET_HTTP_ERR_NON_HTTPS);
    assert(preet_http_parse_origin(
        "javascript:alert(1)",
        scheme, sizeof(scheme), host, sizeof(host), &port) == PREET_HTTP_ERR_NON_HTTPS);
    assert(preet_http_parse_origin(
        "https://example.com:99999/",
        scheme, sizeof(scheme), host, sizeof(host), &port) == PREET_HTTP_ERR_INVALID_ARG);
    assert(preet_http_parse_origin(
        "https://[::1/path",
        scheme, sizeof(scheme), host, sizeof(host), &port) == PREET_HTTP_ERR_INVALID_ARG);
}

static void test_same_origin(void) {
    assert(preet_http_same_origin(
        "https://MUSIC.youtube.com/a",
        "https://music.youtube.com:443/b") == true);
    assert(preet_http_same_origin(
        "https://[2001:DB8::1]/a",
        "https://[2001:db8::1]:443/b") == true);
    assert(preet_http_same_origin(
        "https://music.youtube.com/a",
        "http://music.youtube.com/a") == false);
    assert(preet_http_same_origin(
        "https://music.youtube.com:443/a",
        "https://music.youtube.com:8443/a") == false);
    assert(preet_http_same_origin(
        "https://music.youtube.com/a",
        "https://www.youtube.com/a") == false);
    assert(preet_http_same_origin(
        "https://user:pass@music.youtube.com/a",
        "https://music.youtube.com/a") == false);
}

static void test_validate_redirect(void) {
    bool strip = true;

    /* Same-origin HTTPS keeps credentials */
    assert(preet_http_validate_redirect(
        "https://music.youtube.com/a",
        "https://MUSIC.YOUTUBE.COM:443/b",
        0, 5, &strip) == PREET_HTTP_OK);
    assert(strip == false);

    /* Cross-origin HTTPS strips credentials */
    strip = false;
    assert(preet_http_validate_redirect(
        "https://music.youtube.com/a",
        "https://rr1.googlevideo.com/videoplayback",
        0, 5, &strip) == PREET_HTTP_OK);
    assert(strip == true);

    /* HTTPS -> HTTP downgrade rejected */
    strip = false;
    assert(preet_http_validate_redirect(
        "https://music.youtube.com/a",
        "http://music.youtube.com/a",
        0, 5, &strip) == PREET_HTTP_ERR_SCHEME_DOWNGRADE);
    assert(strip == true);

    /* file:// and javascript: rejected */
    strip = false;
    assert(preet_http_validate_redirect(
        "https://music.youtube.com/a",
        "file:///etc/passwd",
        0, 5, &strip) == PREET_HTTP_ERR_NON_HTTPS);
    assert(strip == true);

    strip = false;
    assert(preet_http_validate_redirect(
        "https://music.youtube.com/a",
        "javascript:alert(1)",
        0, 5, &strip) == PREET_HTTP_ERR_NON_HTTPS);
    assert(strip == true);

    /* Hop limit rejected */
    strip = false;
    assert(preet_http_validate_redirect(
        "https://music.youtube.com/a",
        "https://music.youtube.com/b",
        5, 5, &strip) == PREET_HTTP_ERR_REDIRECT_LIMIT);
    assert(strip == true);
}

static void test_headers(void) {
    assert(preet_http_header_safe("Authorization", "Bearer abc123") == true);
    assert(preet_http_header_safe("X-Goog-AuthUser", "0") == true);

    assert(preet_http_header_safe("X-Test", "val\r\nEvil: 1") == false);
    assert(preet_http_header_safe("X-Test", "val\nEvil: 1") == false);
    assert(preet_http_header_safe("X-Test", "val\rEvil: 1") == false);
    assert(preet_http_header_safe("X-Test\r\n", "val") == false);
    assert(preet_http_header_safe("Bad:Name", "val") == false);
    assert(preet_http_header_safe("", "val") == false);
    assert(preet_http_header_safe("X-Test", "a\x01b") == false);

    assert(preet_http_is_credential_header("Authorization") == true);
    assert(preet_http_is_credential_header("cookie") == true);
    assert(preet_http_is_credential_header("Proxy-Authorization") == true);
    assert(preet_http_is_credential_header("x-goog-authuser") == true);
    assert(preet_http_is_credential_header("X-GOOG-PAGEID") == true);
    assert(preet_http_is_credential_header("X-Goog-Visitor-Id") == true);
    assert(preet_http_is_credential_header("SAPISID") == true);
    assert(preet_http_is_credential_header("Content-Type") == false);
    assert(preet_http_is_credential_header("User-Agent") == false);
}

static void test_sanitize_error_url(void) {
    char out[PREET_HTTP_URL_MAX];

    assert(preet_http_sanitize_error_url(
        "https://user:secret@rr1.googlevideo.com/videoplayback?sig=TOPSECRET&token=XYZ#frag",
        out, sizeof(out)) == PREET_HTTP_OK);
    assert(strcmp(out, "https://rr1.googlevideo.com/videoplayback") == 0);

    assert(preet_http_sanitize_error_url(
        "https://music.youtube.com/api?k=1#sec",
        out, sizeof(out)) == PREET_HTTP_OK);
    assert(strcmp(out, "https://music.youtube.com/api") == 0);

    assert(preet_http_sanitize_error_url(
        "https://music.youtube.com/bad\r\n?x=1",
        out, sizeof(out)) == PREET_HTTP_ERR_INVALID_ARG);
    assert(out[0] == '\0');
}

static void test_execute_fail_closed(void) {
    uint8_t buf[128];
    preet_http_response_t resp;
    memset(&resp, 0, sizeof(resp));
    resp.body = buf;
    resp.body_cap = sizeof(buf);

    /* Non-HTTPS rejected before any network call */
    preet_http_request_t req_http;
    memset(&req_http, 0, sizeof(req_http));
    req_http.method = "GET";
    req_http.url = "http://music.youtube.com/watch?sig=SECRET";
    assert(preet_http_execute(&req_http, &resp) == PREET_HTTP_ERR_NON_HTTPS);
    assert(strcmp(resp.error_url, "http://music.youtube.com/watch") == 0);

    /* Header injection rejected before any network call */
    preet_http_header_t bad_hdrs[1] = {
        { "X-Test", "value\r\nEvil: injected" }
    };
    preet_http_request_t req_bad_hdr;
    memset(&req_bad_hdr, 0, sizeof(req_bad_hdr));
    req_bad_hdr.method = "GET";
    req_bad_hdr.url = "https://music.youtube.com/watch?token=SECRET";
    req_bad_hdr.headers = bad_hdrs;
    req_bad_hdr.header_count = 1;
    assert(preet_http_execute(&req_bad_hdr, &resp) == PREET_HTTP_ERR_HEADER_INJECTION);
    assert(strcmp(resp.error_url, "https://music.youtube.com/watch") == 0);

#ifndef PREET_HTTP_USE_LIBCURL
    /* When compiled without libcurl, execute fails closed with PREET_HTTP_ERR_UNAVAILABLE */
    preet_http_request_t req_ok;
    memset(&req_ok, 0, sizeof(req_ok));
    req_ok.method = "GET";
    req_ok.url = "https://music.youtube.com/watch?token=SECRET";
    assert(preet_http_execute(&req_ok, &resp) == PREET_HTTP_ERR_UNAVAILABLE);
    assert(strcmp(resp.error_url, "https://music.youtube.com/watch") == 0);
#endif
}

int main(void) {
    test_parse_origin();
    test_same_origin();
    test_validate_redirect();
    test_headers();
    test_sanitize_error_url();
    test_execute_fail_closed();
    printf("curl_tls_shim_test: ALL PASSED\n");
    return 0;
}

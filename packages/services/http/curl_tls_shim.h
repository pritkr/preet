#ifndef PREET_HTTP_CURL_TLS_SHIM_H
#define PREET_HTTP_CURL_TLS_SHIM_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define PREET_HTTP_SCHEME_MAX 16
#define PREET_HTTP_HOST_MAX 256
#define PREET_HTTP_URL_MAX 2048

typedef enum preet_http_status {
    PREET_HTTP_OK = 0,
    PREET_HTTP_ERR_INVALID_ARG = 1,
    PREET_HTTP_ERR_SCHEME_DOWNGRADE = 2,
    PREET_HTTP_ERR_NON_HTTPS = 3,
    PREET_HTTP_ERR_REDIRECT_LIMIT = 4,
    PREET_HTTP_ERR_TLS_REJECTED = 5,
    PREET_HTTP_ERR_UNAVAILABLE = 6,
    PREET_HTTP_ERR_HEADER_INJECTION = 7,
    PREET_HTTP_ERR_BODY_TOO_LARGE = 8
} preet_http_status_t;

typedef struct preet_http_header {
    const char *name;
    const char *value;
} preet_http_header_t;

typedef struct preet_http_request {
    const char *method;
    const char *url;
    const preet_http_header_t *headers;
    size_t header_count;
    const uint8_t *body;
    size_t body_len;
    uint32_t max_redirects;
    size_t max_body_bytes;
    uint32_t timeout_ms;
} preet_http_request_t;

typedef struct preet_http_response {
    long status_code;
    uint8_t *body;
    size_t body_cap;
    size_t body_len;
    char final_url[PREET_HTTP_URL_MAX];
    char error_url[PREET_HTTP_URL_MAX];
} preet_http_response_t;

const char *preet_http_status_str(preet_http_status_t status);

/* Strictly parses an http:// or https:// URL origin.
 * Outputs lowercase scheme and host (IPv6 literals retain enclosing brackets).
 * Rejects control characters, whitespace in authority, userinfo (user:pass@),
 * backslashes in authority, invalid/out-of-range ports, and non-http(s) schemes.
 */
preet_http_status_t preet_http_parse_origin(
    const char *url,
    char *scheme_out,
    size_t scheme_cap,
    char *host_out,
    size_t host_cap,
    uint16_t *port_out);

/* Returns true iff both URLs parse cleanly and share (scheme, lowercase host, effective port). */
bool preet_http_same_origin(const char *url_a, const char *url_b);

/* Validates a redirect hop from `from_url` to `to_url`.
 * Rejects hop >= max_hops, https->http downgrades, and any non-https target scheme.
 * Always initializes `*strip_credentials = true` (fail-closed) and only clears it
 * for verified same-origin redirects.
 */
preet_http_status_t preet_http_validate_redirect(
    const char *from_url,
    const char *to_url,
    uint32_t hop,
    uint32_t max_hops,
    bool *strip_credentials);

/* Returns true iff header name is a valid non-empty HTTP token and value has no CR/LF/NUL/control chars. */
bool preet_http_header_safe(const char *name, const char *value);

/* Case-insensitive check for credential-bearing headers that must be stripped on cross-origin redirects. */
bool preet_http_is_credential_header(const char *name);

/* Strips userinfo, query string, and fragment from `url` so secrets/tokens are never echoed in errors/logs. */
preet_http_status_t preet_http_sanitize_error_url(const char *url, char *out, size_t out_cap);

/* Executes an HTTPS-only request with fail-closed TLS verification and explicit redirect validation.
 * When compiled without PREET_HTTP_USE_LIBCURL, fails closed with PREET_HTTP_ERR_UNAVAILABLE
 * (after input/scheme/header validation).
 */
preet_http_status_t preet_http_execute(const preet_http_request_t *req, preet_http_response_t *resp);

/* Flat C ABI wrapper over preet_http_execute() for FFI callers (no C struct layout dependency).
 * Enforces the same HTTPS-only, fail-closed TLS, and bounded-response invariants.
 */
int preet_http_execute_simple(
    const char *method,
    const char *url,
    uint32_t max_redirects,
    uint32_t timeout_ms,
    int64_t *out_status_code,
    uint8_t *out_body,
    size_t out_body_cap,
    size_t *out_body_len);

#ifdef __cplusplus
}
#endif

#endif /* PREET_HTTP_CURL_TLS_SHIM_H */

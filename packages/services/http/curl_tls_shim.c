#include "curl_tls_shim.h"

#include <ctype.h>
#include <stdio.h>
#include <string.h>

#ifdef PREET_HTTP_USE_LIBCURL
#include <curl/curl.h>
#endif

static bool has_ctl_chars(const char *s) {
    if (s == NULL) {
        return true;
    }
    for (const unsigned char *p = (const unsigned char *)s; *p != '\0'; ++p) {
        if (*p < 0x20 || *p == 0x7f) {
            return true;
        }
    }
    return false;
}

static bool ascii_ieq(const char *a, const char *b) {
    if (a == NULL || b == NULL) {
        return false;
    }
    while (*a != '\0' && *b != '\0') {
        if (tolower((unsigned char)*a) != tolower((unsigned char)*b)) {
            return false;
        }
        ++a;
        ++b;
    }
    return *a == '\0' && *b == '\0';
}

static bool is_tchar(unsigned char c) {
    if ((c >= '0' && c <= '9') ||
        (c >= 'a' && c <= 'z') ||
        (c >= 'A' && c <= 'Z')) {
        return true;
    }
    switch (c) {
        case '!': case '#': case '$': case '%': case '&':
        case '\'': case '*': case '+': case '-': case '.':
        case '^': case '_': case '`': case '|': case '~':
            return true;
        default:
            return false;
    }
}

static bool looks_like_scheme_prefix(const char *s) {
    if (s == NULL || !isalpha((unsigned char)s[0])) {
        return false;
    }
    for (const char *p = s + 1; *p != '\0'; ++p) {
        unsigned char c = (unsigned char)*p;
        if (c == ':') {
            return true;
        }
        if (c == '/' || c == '?' || c == '#') {
            return false;
        }
        if (!isalnum(c) && c != '+' && c != '-' && c != '.') {
            return false;
        }
    }
    return false;
}

const char *preet_http_status_str(preet_http_status_t status) {
    switch (status) {
        case PREET_HTTP_OK:
            return "PREET_HTTP_OK";
        case PREET_HTTP_ERR_INVALID_ARG:
            return "PREET_HTTP_ERR_INVALID_ARG";
        case PREET_HTTP_ERR_SCHEME_DOWNGRADE:
            return "PREET_HTTP_ERR_SCHEME_DOWNGRADE";
        case PREET_HTTP_ERR_NON_HTTPS:
            return "PREET_HTTP_ERR_NON_HTTPS";
        case PREET_HTTP_ERR_REDIRECT_LIMIT:
            return "PREET_HTTP_ERR_REDIRECT_LIMIT";
        case PREET_HTTP_ERR_TLS_REJECTED:
            return "PREET_HTTP_ERR_TLS_REJECTED";
        case PREET_HTTP_ERR_UNAVAILABLE:
            return "PREET_HTTP_ERR_UNAVAILABLE";
        case PREET_HTTP_ERR_HEADER_INJECTION:
            return "PREET_HTTP_ERR_HEADER_INJECTION";
        case PREET_HTTP_ERR_BODY_TOO_LARGE:
            return "PREET_HTTP_ERR_BODY_TOO_LARGE";
        default:
            return "PREET_HTTP_ERR_UNKNOWN";
    }
}

preet_http_status_t preet_http_parse_origin(
    const char *url,
    char *scheme_out,
    size_t scheme_cap,
    char *host_out,
    size_t host_cap,
    uint16_t *port_out) {
    if (url == NULL || scheme_out == NULL || scheme_cap == 0 ||
        host_out == NULL || host_cap == 0 || port_out == NULL) {
        return PREET_HTTP_ERR_INVALID_ARG;
    }

    scheme_out[0] = '\0';
    host_out[0] = '\0';
    *port_out = 0;

    if (url[0] == '\0' || has_ctl_chars(url)) {
        return PREET_HTTP_ERR_INVALID_ARG;
    }

    const char *sep = strstr(url, "://");
    if (sep == NULL) {
        if (looks_like_scheme_prefix(url)) {
            return PREET_HTTP_ERR_NON_HTTPS;
        }
        return PREET_HTTP_ERR_INVALID_ARG;
    }

    size_t scheme_len = (size_t)(sep - url);
    if (scheme_len == 0 || scheme_len >= scheme_cap) {
        return PREET_HTTP_ERR_INVALID_ARG;
    }

    char scheme_buf[PREET_HTTP_SCHEME_MAX];
    if (scheme_len >= sizeof(scheme_buf)) {
        return PREET_HTTP_ERR_NON_HTTPS;
    }

    for (size_t i = 0; i < scheme_len; ++i) {
        unsigned char c = (unsigned char)url[i];
        if (!isalnum(c) && c != '+' && c != '-' && c != '.') {
            return PREET_HTTP_ERR_INVALID_ARG;
        }
        scheme_buf[i] = (char)tolower(c);
    }
    scheme_buf[scheme_len] = '\0';

    uint16_t default_port = 0;
    if (strcmp(scheme_buf, "https") == 0) {
        default_port = 443;
    } else if (strcmp(scheme_buf, "http") == 0) {
        default_port = 80;
    } else {
        return PREET_HTTP_ERR_NON_HTTPS;
    }

    const char *auth_start = sep + 3;
    const char *auth_end = auth_start;
    while (*auth_end != '\0' && *auth_end != '/' && *auth_end != '?' && *auth_end != '#') {
        unsigned char c = (unsigned char)*auth_end;
        if (isspace(c) || c == '\\' || c == '@') {
            return PREET_HTTP_ERR_INVALID_ARG;
        }
        ++auth_end;
    }

    if (auth_end == auth_start) {
        return PREET_HTTP_ERR_INVALID_ARG;
    }

    const char *host_start = auth_start;
    const char *host_end = NULL;
    const char *port_start = NULL;

    if (*auth_start == '[') {
        const char *close_bracket = memchr(auth_start + 1, ']', (size_t)(auth_end - (auth_start + 1)));
        if (close_bracket == NULL || close_bracket == auth_start + 1) {
            return PREET_HTTP_ERR_INVALID_ARG;
        }
        for (const char *p = auth_start + 1; p < close_bracket; ++p) {
            unsigned char c = (unsigned char)*p;
            if (!isxdigit(c) && c != ':' && c != '.') {
                return PREET_HTTP_ERR_INVALID_ARG;
            }
        }
        host_end = close_bracket + 1;
        if (host_end < auth_end) {
            if (*host_end != ':') {
                return PREET_HTTP_ERR_INVALID_ARG;
            }
            port_start = host_end + 1;
        }
    } else {
        const char *colon = memchr(auth_start, ':', (size_t)(auth_end - auth_start));
        if (colon != NULL) {
            host_end = colon;
            port_start = colon + 1;
        } else {
            host_end = auth_end;
        }
        if (host_end == host_start) {
            return PREET_HTTP_ERR_INVALID_ARG;
        }
        for (const char *p = host_start; p < host_end; ++p) {
            unsigned char c = (unsigned char)*p;
            if (c == '[' || c == ']' || c == ':') {
                return PREET_HTTP_ERR_INVALID_ARG;
            }
        }
    }

    size_t host_len = (size_t)(host_end - host_start);
    if (host_len == 0 || host_len >= host_cap) {
        return PREET_HTTP_ERR_INVALID_ARG;
    }

    uint16_t port = default_port;
    if (port_start != NULL) {
        if (port_start == auth_end || (size_t)(auth_end - port_start) > 5) {
            return PREET_HTTP_ERR_INVALID_ARG;
        }
        uint32_t parsed = 0;
        for (const char *p = port_start; p < auth_end; ++p) {
            if (*p < '0' || *p > '9') {
                return PREET_HTTP_ERR_INVALID_ARG;
            }
            parsed = parsed * 10u + (uint32_t)(*p - '0');
        }
        if (parsed == 0 || parsed > 65535u) {
            return PREET_HTTP_ERR_INVALID_ARG;
        }
        port = (uint16_t)parsed;
    }

    memcpy(scheme_out, scheme_buf, scheme_len + 1);
    for (size_t i = 0; i < host_len; ++i) {
        host_out[i] = (char)tolower((unsigned char)host_start[i]);
    }
    host_out[host_len] = '\0';
    *port_out = port;
    return PREET_HTTP_OK;
}

bool preet_http_same_origin(const char *url_a, const char *url_b) {
    char scheme_a[PREET_HTTP_SCHEME_MAX];
    char scheme_b[PREET_HTTP_SCHEME_MAX];
    char host_a[PREET_HTTP_HOST_MAX];
    char host_b[PREET_HTTP_HOST_MAX];
    uint16_t port_a = 0;
    uint16_t port_b = 0;

    if (preet_http_parse_origin(url_a, scheme_a, sizeof(scheme_a), host_a, sizeof(host_a), &port_a) != PREET_HTTP_OK) {
        return false;
    }
    if (preet_http_parse_origin(url_b, scheme_b, sizeof(scheme_b), host_b, sizeof(host_b), &port_b) != PREET_HTTP_OK) {
        return false;
    }

    return strcmp(scheme_a, scheme_b) == 0 &&
           strcmp(host_a, host_b) == 0 &&
           port_a == port_b;
}

preet_http_status_t preet_http_validate_redirect(
    const char *from_url,
    const char *to_url,
    uint32_t hop,
    uint32_t max_hops,
    bool *strip_credentials) {
    if (from_url == NULL || to_url == NULL || strip_credentials == NULL) {
        return PREET_HTTP_ERR_INVALID_ARG;
    }

    /* Fail-closed default: strip credentials unless proven same-origin HTTPS. */
    *strip_credentials = true;

    if (hop >= max_hops) {
        return PREET_HTTP_ERR_REDIRECT_LIMIT;
    }

    char from_scheme[PREET_HTTP_SCHEME_MAX];
    char from_host[PREET_HTTP_HOST_MAX];
    uint16_t from_port = 0;
    preet_http_status_t st = preet_http_parse_origin(
        from_url, from_scheme, sizeof(from_scheme), from_host, sizeof(from_host), &from_port);
    if (st != PREET_HTTP_OK) {
        return st;
    }

    char to_scheme[PREET_HTTP_SCHEME_MAX];
    char to_host[PREET_HTTP_HOST_MAX];
    uint16_t to_port = 0;
    st = preet_http_parse_origin(
        to_url, to_scheme, sizeof(to_scheme), to_host, sizeof(to_host), &to_port);
    if (st != PREET_HTTP_OK) {
        return st;
    }

    if (strcmp(from_scheme, "https") == 0 && strcmp(to_scheme, "http") == 0) {
        return PREET_HTTP_ERR_SCHEME_DOWNGRADE;
    }
    if (strcmp(to_scheme, "https") != 0) {
        return PREET_HTTP_ERR_NON_HTTPS;
    }

    *strip_credentials = !(strcmp(from_scheme, to_scheme) == 0 &&
                           strcmp(from_host, to_host) == 0 &&
                           from_port == to_port);
    return PREET_HTTP_OK;
}

bool preet_http_header_safe(const char *name, const char *value) {
    if (name == NULL || value == NULL || name[0] == '\0') {
        return false;
    }
    for (const unsigned char *p = (const unsigned char *)name; *p != '\0'; ++p) {
        if (!is_tchar(*p)) {
            return false;
        }
    }
    if (has_ctl_chars(value)) {
        return false;
    }
    return true;
}

bool preet_http_is_credential_header(const char *name) {
    if (name == NULL || name[0] == '\0') {
        return false;
    }
    static const char *const k_credential_headers[] = {
        "authorization",
        "cookie",
        "proxy-authorization",
        "x-goog-authuser",
        "x-goog-pageid",
        "x-goog-visitor-id",
        "sapisid"
    };
    const size_t count = sizeof(k_credential_headers) / sizeof(k_credential_headers[0]);
    for (size_t i = 0; i < count; ++i) {
        if (ascii_ieq(name, k_credential_headers[i])) {
            return true;
        }
    }
    return false;
}

preet_http_status_t preet_http_sanitize_error_url(const char *url, char *out, size_t out_cap) {
    if (url == NULL || out == NULL || out_cap == 0) {
        return PREET_HTTP_ERR_INVALID_ARG;
    }
    out[0] = '\0';

    if (has_ctl_chars(url)) {
        return PREET_HTTP_ERR_INVALID_ARG;
    }

    size_t pos = 0;
    const char *p = url;
    const char *sep = strstr(url, "://");
    if (sep != NULL) {
        size_t prefix_len = (size_t)((sep + 3) - url);
        if (prefix_len >= out_cap) {
            return PREET_HTTP_ERR_INVALID_ARG;
        }
        memcpy(out, url, prefix_len);
        pos = prefix_len;
        p = sep + 3;

        /* Find end of authority to strip any userinfo up to the last '@'. */
        const char *auth_end = p;
        while (*auth_end != '\0' && *auth_end != '/' && *auth_end != '?' && *auth_end != '#') {
            ++auth_end;
        }
        const char *last_at = NULL;
        for (const char *scan = p; scan < auth_end; ++scan) {
            if (*scan == '@') {
                last_at = scan;
            }
        }
        if (last_at != NULL) {
            p = last_at + 1;
        }
    }

    while (*p != '\0' && *p != '?' && *p != '#') {
        if (pos + 1 >= out_cap) {
            out[pos] = '\0';
            return PREET_HTTP_ERR_INVALID_ARG;
        }
        out[pos++] = *p++;
    }
    out[pos] = '\0';
    return PREET_HTTP_OK;
}

#ifdef PREET_HTTP_USE_LIBCURL
typedef struct preet_curl_write_ctx {
    uint8_t *buf;
    size_t cap;
    size_t len;
    size_t max_body_bytes;
    bool overflow;
} preet_curl_write_ctx_t;

typedef struct preet_curl_hdr_ctx {
    char location[PREET_HTTP_URL_MAX];
    bool has_location;
    bool unsafe_location;
} preet_curl_hdr_ctx_t;

static size_t preet_curl_write_cb(char *ptr, size_t size, size_t nmemb, void *userdata) {
    preet_curl_write_ctx_t *ctx = (preet_curl_write_ctx_t *)userdata;
    if (size != 0 && nmemb > SIZE_MAX / size) {
        ctx->overflow = true;
        return 0;
    }
    size_t total = size * nmemb;
    if (total == 0) {
        return 0;
    }
    if (total > ctx->max_body_bytes || ctx->len > ctx->max_body_bytes - total) {
        ctx->overflow = true;
        return 0;
    }
    if (ctx->buf != NULL) {
        if (total > ctx->cap || ctx->len > ctx->cap - total) {
            ctx->overflow = true;
            return 0;
        }
        memcpy(ctx->buf + ctx->len, ptr, total);
    }
    ctx->len += total;
    return total;
}

static size_t preet_curl_header_cb(char *buffer, size_t size, size_t nitems, void *userdata) {
    preet_curl_hdr_ctx_t *ctx = (preet_curl_hdr_ctx_t *)userdata;
    if (size != 0 && nitems > SIZE_MAX / size) {
        return 0;
    }
    size_t total = size * nitems;
    const char *prefix = "location:";
    const size_t prefix_len = 9;
    if (total >= prefix_len) {
        bool match = true;
        for (size_t i = 0; i < prefix_len; ++i) {
            if (tolower((unsigned char)buffer[i]) != prefix[i]) {
                match = false;
                break;
            }
        }
        if (match) {
            size_t start = prefix_len;
            while (start < total && (buffer[start] == ' ' || buffer[start] == '\t')) {
                ++start;
            }
            size_t end = total;
            while (end > start && (buffer[end - 1] == '\r' || buffer[end - 1] == '\n' ||
                                   buffer[end - 1] == ' ' || buffer[end - 1] == '\t')) {
                --end;
            }
            size_t val_len = end - start;
            if (val_len == 0 || val_len >= sizeof(ctx->location)) {
                ctx->unsafe_location = true;
                return total;
            }
            memcpy(ctx->location, buffer + start, val_len);
            ctx->location[val_len] = '\0';
            if (!preet_http_header_safe("Location", ctx->location)) {
                ctx->location[0] = '\0';
                ctx->unsafe_location = true;
                return total;
            }
            ctx->has_location = true;
        }
    }
    return total;
}

static bool is_tls_curl_error(CURLcode rc) {
    switch (rc) {
        case CURLE_SSL_CONNECT_ERROR:
        case CURLE_PEER_FAILED_VERIFICATION:
        case CURLE_SSL_CERTPROBLEM:
        case CURLE_SSL_CIPHER:
        case CURLE_SSL_ENGINE_NOTFOUND:
        case CURLE_SSL_ENGINE_SETFAILED:
        case CURLE_SSL_CACERT_BADFILE:
        case CURLE_SSL_SHUTDOWN_FAILED:
        case CURLE_SSL_CRL_BADFILE:
        case CURLE_SSL_ISSUER_ERROR:
        case CURLE_SSL_PINNEDPUBKEYNOTMATCH:
        case CURLE_SSL_INVALIDCERTSTATUS:
            return true;
        default:
            return false;
    }
}

static preet_http_status_t resolve_redirect_url(
    const char *base_url,
    const char *location,
    char *out,
    size_t out_cap) {
    if (location == NULL || location[0] == '\0' || out == NULL || out_cap == 0) {
        return PREET_HTTP_ERR_INVALID_ARG;
    }
    if (strstr(location, "://") != NULL || looks_like_scheme_prefix(location)) {
        size_t len = strlen(location);
        if (len >= out_cap) {
            return PREET_HTTP_ERR_INVALID_ARG;
        }
        memcpy(out, location, len + 1);
        return PREET_HTTP_OK;
    }
    if (location[0] == '/' && location[1] != '/') {
        char scheme[PREET_HTTP_SCHEME_MAX];
        char host[PREET_HTTP_HOST_MAX];
        uint16_t port = 0;
        preet_http_status_t st = preet_http_parse_origin(
            base_url, scheme, sizeof(scheme), host, sizeof(host), &port);
        if (st != PREET_HTTP_OK) {
            return st;
        }
        int written;
        if ((strcmp(scheme, "https") == 0 && port == 443) ||
            (strcmp(scheme, "http") == 0 && port == 80)) {
            written = snprintf(out, out_cap, "%s://%s%s", scheme, host, location);
        } else {
            written = snprintf(out, out_cap, "%s://%s:%u%s", scheme, host, (unsigned)port, location);
        }
        if (written < 0 || (size_t)written >= out_cap) {
            return PREET_HTTP_ERR_INVALID_ARG;
        }
        return PREET_HTTP_OK;
    }
    return PREET_HTTP_ERR_INVALID_ARG;
}
#endif

preet_http_status_t preet_http_execute(const preet_http_request_t *req, preet_http_response_t *resp) {
    if (req == NULL || resp == NULL || req->url == NULL) {
        return PREET_HTTP_ERR_INVALID_ARG;
    }

    resp->status_code = 0;
    resp->body_len = 0;
    resp->final_url[0] = '\0';
    resp->error_url[0] = '\0';

    (void)preet_http_sanitize_error_url(req->url, resp->error_url, sizeof(resp->error_url));

    char scheme[PREET_HTTP_SCHEME_MAX];
    char host[PREET_HTTP_HOST_MAX];
    uint16_t port = 0;
    preet_http_status_t st = preet_http_parse_origin(
        req->url, scheme, sizeof(scheme), host, sizeof(host), &port);
    if (st != PREET_HTTP_OK) {
        return st;
    }
    if (strcmp(scheme, "https") != 0) {
        return PREET_HTTP_ERR_NON_HTTPS;
    }

    if (req->header_count > 0 && req->headers == NULL) {
        return PREET_HTTP_ERR_INVALID_ARG;
    }
    for (size_t i = 0; i < req->header_count; ++i) {
        if (!preet_http_header_safe(req->headers[i].name, req->headers[i].value)) {
            return PREET_HTTP_ERR_HEADER_INJECTION;
        }
    }

#ifndef PREET_HTTP_USE_LIBCURL
    return PREET_HTTP_ERR_UNAVAILABLE;
#else
    char current_url[PREET_HTTP_URL_MAX];
    size_t url_len = strlen(req->url);
    if (url_len >= sizeof(current_url)) {
        return PREET_HTTP_ERR_INVALID_ARG;
    }
    memcpy(current_url, req->url, url_len + 1);

    const char *method = (req->method != NULL && req->method[0] != '\0') ? req->method : "GET";
    const uint8_t *body = req->body;
    size_t body_len = req->body_len;
    size_t max_body_bytes = req->max_body_bytes > 0 ? req->max_body_bytes : resp->body_cap;
    bool creds_stripped = false;
    uint32_t hop = 0;

    for (;;) {
        (void)preet_http_sanitize_error_url(current_url, resp->error_url, sizeof(resp->error_url));

        CURL *easy = curl_easy_init();
        if (easy == NULL) {
            return PREET_HTTP_ERR_UNAVAILABLE;
        }

        struct curl_slist *hdr_list = NULL;
        for (size_t i = 0; i < req->header_count; ++i) {
            if (creds_stripped && preet_http_is_credential_header(req->headers[i].name)) {
                continue;
            }
            size_t nlen = strlen(req->headers[i].name);
            size_t vlen = strlen(req->headers[i].value);
            if (nlen + vlen + 3 > 4096) {
                curl_slist_free_all(hdr_list);
                curl_easy_cleanup(easy);
                return PREET_HTTP_ERR_HEADER_INJECTION;
            }
            char line[4096];
            memcpy(line, req->headers[i].name, nlen);
            line[nlen] = ':';
            line[nlen + 1] = ' ';
            memcpy(line + nlen + 2, req->headers[i].value, vlen);
            line[nlen + vlen + 2] = '\0';
            hdr_list = curl_slist_append(hdr_list, line);
        }

        preet_curl_write_ctx_t wctx;
        memset(&wctx, 0, sizeof(wctx));
        wctx.buf = resp->body;
        wctx.cap = resp->body_cap;
        wctx.max_body_bytes = max_body_bytes;

        preet_curl_hdr_ctx_t hctx;
        memset(&hctx, 0, sizeof(hctx));

        curl_easy_setopt(easy, CURLOPT_URL, current_url);
        curl_easy_setopt(easy, CURLOPT_SSL_VERIFYPEER, 1L);
        curl_easy_setopt(easy, CURLOPT_SSL_VERIFYHOST, 2L);
        curl_easy_setopt(easy, CURLOPT_SSLVERSION, CURL_SSLVERSION_TLSv1_2);
        curl_easy_setopt(easy, CURLOPT_FOLLOWLOCATION, 0L);

#if defined(CURL_AT_LEAST_VERSION) && CURL_AT_LEAST_VERSION(7, 85, 0)
        curl_easy_setopt(easy, CURLOPT_PROTOCOLS_STR, "https");
        curl_easy_setopt(easy, CURLOPT_REDIR_PROTOCOLS_STR, "https");
#else
        curl_easy_setopt(easy, CURLOPT_PROTOCOLS, (long)CURLPROTO_HTTPS);
        curl_easy_setopt(easy, CURLOPT_REDIR_PROTOCOLS, (long)CURLPROTO_HTTPS);
#endif

        curl_easy_setopt(easy, CURLOPT_CUSTOMREQUEST, method);
        if (body != NULL && body_len > 0) {
            curl_easy_setopt(easy, CURLOPT_POSTFIELDS, body);
            curl_easy_setopt(easy, CURLOPT_POSTFIELDSIZE_LARGE, (curl_off_t)body_len);
        }
        if (hdr_list != NULL) {
            curl_easy_setopt(easy, CURLOPT_HTTPHEADER, hdr_list);
        }
        if (req->timeout_ms > 0) {
            curl_easy_setopt(easy, CURLOPT_TIMEOUT_MS, (long)req->timeout_ms);
        }
        curl_easy_setopt(easy, CURLOPT_WRITEFUNCTION, preet_curl_write_cb);
        curl_easy_setopt(easy, CURLOPT_WRITEDATA, &wctx);
        curl_easy_setopt(easy, CURLOPT_HEADERFUNCTION, preet_curl_header_cb);
        curl_easy_setopt(easy, CURLOPT_HEADERDATA, &hctx);

        CURLcode rc = curl_easy_perform(easy);
        long status_code = 0;
        curl_easy_getinfo(easy, CURLINFO_RESPONSE_CODE, &status_code);

        curl_slist_free_all(hdr_list);
        curl_easy_cleanup(easy);

        if (wctx.overflow) {
            resp->status_code = status_code;
            resp->body_len = 0;
            return PREET_HTTP_ERR_BODY_TOO_LARGE;
        }
        if (rc != CURLE_OK) {
            return is_tls_curl_error(rc) ? PREET_HTTP_ERR_TLS_REJECTED : PREET_HTTP_ERR_UNAVAILABLE;
        }
        if (hctx.unsafe_location) {
            return PREET_HTTP_ERR_HEADER_INJECTION;
        }

        bool is_redirect = (status_code == 301 || status_code == 302 ||
                            status_code == 303 || status_code == 307 ||
                            status_code == 308);
        if (!is_redirect || !hctx.has_location) {
            resp->status_code = status_code;
            resp->body_len = wctx.len;
            (void)preet_http_sanitize_error_url(current_url, resp->final_url, sizeof(resp->final_url));
            return PREET_HTTP_OK;
        }

        char next_url[PREET_HTTP_URL_MAX];
        st = resolve_redirect_url(current_url, hctx.location, next_url, sizeof(next_url));
        if (st != PREET_HTTP_OK) {
            return st;
        }

        bool strip_this_hop = true;
        st = preet_http_validate_redirect(
            current_url, next_url, hop, req->max_redirects, &strip_this_hop);
        if (st != PREET_HTTP_OK) {
            (void)preet_http_sanitize_error_url(next_url, resp->error_url, sizeof(resp->error_url));
            return st;
        }

        creds_stripped = creds_stripped || strip_this_hop;
        memcpy(current_url, next_url, strlen(next_url) + 1);
        ++hop;

        if (status_code == 303 ||
            ((status_code == 301 || status_code == 302) && ascii_ieq(method, "POST"))) {
            method = "GET";
            body = NULL;
            body_len = 0;
        }
    }
#endif
}

int preet_http_execute_simple(
    const char *method,
    const char *url,
    uint32_t max_redirects,
    uint32_t timeout_ms,
    int64_t *out_status_code,
    uint8_t *out_body,
    size_t out_body_cap,
    size_t *out_body_len) {
    if (out_status_code == NULL || out_body_len == NULL) {
        return (int)PREET_HTTP_ERR_INVALID_ARG;
    }
    *out_status_code = 0;
    *out_body_len = 0;

    preet_http_request_t req;
    memset(&req, 0, sizeof(req));
    req.method = method;
    req.url = url;
    req.max_redirects = max_redirects;
    req.max_body_bytes = out_body_cap;
    req.timeout_ms = timeout_ms;

    preet_http_response_t resp;
    memset(&resp, 0, sizeof(resp));
    resp.body = out_body;
    resp.body_cap = out_body_cap;

    preet_http_status_t st = preet_http_execute(&req, &resp);
    *out_status_code = (int64_t)resp.status_code;
    *out_body_len = resp.body_len;
    return (int)st;
}

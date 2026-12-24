#if defined(__linux__) && !defined(_GNU_SOURCE)
#define _GNU_SOURCE
#elif defined(__APPLE__) && !defined(_DARWIN_C_SOURCE)
#define _DARWIN_C_SOURCE
#elif !defined(_POSIX_C_SOURCE)
#define _POSIX_C_SOURCE 200809L
#endif

#include "uds_shim.h"

#include <errno.h>
#include <fcntl.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/time.h>
#include <sys/types.h>
#include <sys/un.h>
#include <unistd.h>

#define PREET_UDS_IO_TIMEOUT_SEC 5

#if !(defined(__linux__) && defined(SOCK_CLOEXEC))
static int set_cloexec(int fd) {
    int flags = fcntl(fd, F_GETFD);
    if (flags < 0) {
        return PREET_UDS_ERR_SYS;
    }
    if ((flags & FD_CLOEXEC) != 0) {
        return PREET_UDS_OK;
    }
    if (fcntl(fd, F_SETFD, flags | FD_CLOEXEC) != 0) {
        return PREET_UDS_ERR_SYS;
    }
    return PREET_UDS_OK;
}
#endif

static int open_unix_socket(void) {
#if defined(SOCK_CLOEXEC)
    return socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0);
#else
    int fd = socket(AF_UNIX, SOCK_STREAM, 0);
    if (fd < 0) {
        return -1;
    }
    if (set_cloexec(fd) != PREET_UDS_OK) {
        int saved_errno = errno;
        (void)close(fd);
        errno = saved_errno;
        return -1;
    }
    return fd;
#endif
}

static int set_io_timeouts(int fd) {
    struct timeval tv;
    tv.tv_sec = PREET_UDS_IO_TIMEOUT_SEC;
    tv.tv_usec = 0;
    if (setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, (socklen_t)sizeof(tv)) != 0) {
        return PREET_UDS_ERR_SYS;
    }
    if (setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &tv, (socklen_t)sizeof(tv)) != 0) {
        return PREET_UDS_ERR_SYS;
    }
    return PREET_UDS_OK;
}

static int probe_socket_is_stale(const struct sockaddr_un *addr) {
    int probe_fd = open_unix_socket();
    if (probe_fd < 0) {
        return 0;
    }

    int is_stale = 0;
    for (;;) {
        if (connect(probe_fd, (const struct sockaddr *)addr, (socklen_t)sizeof(*addr)) == 0) {
            /* A live daemon accepted our probe; never unlink. */
            is_stale = 0;
            break;
        }
        if (errno == EINTR) {
            continue;
        }
        if (errno == ECONNREFUSED) {
            is_stale = 1;
        }
        break;
    }

    (void)close(probe_fd);
    return is_stale;
}

static int fill_sun_addr(const char *path, struct sockaddr_un *addr) {
    if (path == NULL || addr == NULL) {
        return PREET_UDS_ERR_INVALID_ARG;
    }

    size_t len = strlen(path);
    if (len == 0) {
        return PREET_UDS_ERR_INVALID_ARG;
    }
    if (len >= sizeof(addr->sun_path)) {
        return PREET_UDS_ERR_PATH_TOO_LONG;
    }

    memset(addr, 0, sizeof(*addr));
    addr->sun_family = AF_UNIX;
    memcpy(addr->sun_path, path, len + 1);
    return PREET_UDS_OK;
}

static int disable_sigpipe(int fd) {
#if defined(SO_NOSIGPIPE)
    int one = 1;
    if (setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &one, (socklen_t)sizeof(one)) != 0) {
        return PREET_UDS_ERR_SYS;
    }
#else
    (void)fd;
#endif
    return PREET_UDS_OK;
}

static int write_all(int fd, const uint8_t *buf, size_t len) {
    size_t written = 0;
    while (written < len) {
#if defined(MSG_NOSIGNAL)
        ssize_t n = send(fd, buf + written, len - written, MSG_NOSIGNAL);
#else
        ssize_t n = write(fd, buf + written, len - written);
#endif
        if (n < 0) {
            if (errno == EINTR) {
                continue;
            }
            return PREET_UDS_ERR_SYS;
        }
        if (n == 0) {
            return PREET_UDS_ERR_EOF;
        }
        written += (size_t)n;
    }
    return PREET_UDS_OK;
}

static int read_exact(int fd, uint8_t *buf, size_t len) {
    size_t total = 0;
    while (total < len) {
        ssize_t n = read(fd, buf + total, len - total);
        if (n < 0) {
            if (errno == EINTR) {
                continue;
            }
            return PREET_UDS_ERR_SYS;
        }
        if (n == 0) {
            return PREET_UDS_ERR_EOF;
        }
        total += (size_t)n;
    }
    return PREET_UDS_OK;
}

int preet_uds_verify_peer_uid(int fd) {
    if (fd < 0) {
        return PREET_UDS_ERR_INVALID_ARG;
    }

    uid_t self_uid = geteuid();
    uid_t peer_uid = (uid_t)-1;

#if defined(__linux__)
    struct ucred cred;
    socklen_t cred_len = (socklen_t)sizeof(cred);
    memset(&cred, 0, sizeof(cred));
    if (getsockopt(fd, SOL_SOCKET, SO_PEERCRED, &cred, &cred_len) != 0) {
        return PREET_UDS_ERR_PEER_AUTH;
    }
    if (cred_len != (socklen_t)sizeof(cred)) {
        return PREET_UDS_ERR_PEER_AUTH;
    }
    peer_uid = cred.uid;
#elif defined(__APPLE__) || defined(__FreeBSD__) || defined(__OpenBSD__) || defined(__NetBSD__) || defined(__DragonFly__)
    gid_t peer_gid = (gid_t)-1;
    if (getpeereid(fd, &peer_uid, &peer_gid) != 0) {
        return PREET_UDS_ERR_PEER_AUTH;
    }
#else
    (void)self_uid;
    (void)peer_uid;
    return PREET_UDS_ERR_PEER_AUTH;
#endif

    if (peer_uid != self_uid) {
        return PREET_UDS_ERR_PEER_AUTH;
    }
    return PREET_UDS_OK;
}

int preet_uds_listen(const char *path, int backlog, int *out_fd) {
    if (path == NULL || out_fd == NULL || backlog <= 0) {
        return PREET_UDS_ERR_INVALID_ARG;
    }

    struct sockaddr_un addr;
    int rc = fill_sun_addr(path, &addr);
    if (rc != PREET_UDS_OK) {
        return rc;
    }

    int fd = open_unix_socket();
    if (fd < 0) {
        return PREET_UDS_ERR_SYS;
    }

    mode_t old_mask = umask(077);
    int bind_rc = bind(fd, (const struct sockaddr *)&addr, (socklen_t)sizeof(addr));
    if (bind_rc != 0 && errno == EADDRINUSE) {
        if (probe_socket_is_stale(&addr)) {
            if (unlink(path) == 0) {
                bind_rc = bind(fd, (const struct sockaddr *)&addr, (socklen_t)sizeof(addr));
            }
        } else {
            errno = EADDRINUSE;
        }
    }
    if (bind_rc != 0) {
        int saved_errno = errno;
        (void)umask(old_mask);
        (void)close(fd);
        errno = saved_errno;
        return PREET_UDS_ERR_SYS;
    }
    (void)umask(old_mask);

    if (chmod(path, 0600) != 0) {
        int saved_errno = errno;
        (void)close(fd);
        (void)unlink(path);
        errno = saved_errno;
        return PREET_UDS_ERR_SYS;
    }

    if (listen(fd, backlog) != 0) {
        int saved_errno = errno;
        (void)close(fd);
        (void)unlink(path);
        errno = saved_errno;
        return PREET_UDS_ERR_SYS;
    }

    *out_fd = fd;
    return PREET_UDS_OK;
}

int preet_uds_accept(int listen_fd, int *out_fd) {
    if (listen_fd < 0 || out_fd == NULL) {
        return PREET_UDS_ERR_INVALID_ARG;
    }

    int fd;
    for (;;) {
#if defined(__linux__) && defined(SOCK_CLOEXEC)
        fd = accept4(listen_fd, NULL, NULL, SOCK_CLOEXEC);
#else
        fd = accept(listen_fd, NULL, NULL);
#endif
        if (fd < 0) {
            if (errno == EINTR) {
                continue;
            }
            return PREET_UDS_ERR_SYS;
        }
        break;
    }

#if !(defined(__linux__) && defined(SOCK_CLOEXEC))
    int cloexec_rc = set_cloexec(fd);
    if (cloexec_rc != PREET_UDS_OK) {
        int saved_errno = errno;
        (void)close(fd);
        errno = saved_errno;
        return cloexec_rc;
    }
#endif

    int rc = preet_uds_verify_peer_uid(fd);
    if (rc != PREET_UDS_OK) {
        (void)close(fd);
        return rc;
    }

    rc = disable_sigpipe(fd);
    if (rc != PREET_UDS_OK) {
        int saved_errno = errno;
        (void)close(fd);
        errno = saved_errno;
        return rc;
    }

    rc = set_io_timeouts(fd);
    if (rc != PREET_UDS_OK) {
        int saved_errno = errno;
        (void)close(fd);
        errno = saved_errno;
        return rc;
    }

    *out_fd = fd;
    return PREET_UDS_OK;
}

int preet_uds_connect(const char *path, int *out_fd) {
    if (path == NULL || out_fd == NULL) {
        return PREET_UDS_ERR_INVALID_ARG;
    }

    struct sockaddr_un addr;
    int rc = fill_sun_addr(path, &addr);
    if (rc != PREET_UDS_OK) {
        return rc;
    }

    int fd = open_unix_socket();
    if (fd < 0) {
        return PREET_UDS_ERR_SYS;
    }

    for (;;) {
        if (connect(fd, (const struct sockaddr *)&addr, (socklen_t)sizeof(addr)) != 0) {
            if (errno == EINTR) {
                continue;
            }
            int saved_errno = errno;
            (void)close(fd);
            errno = saved_errno;
            return PREET_UDS_ERR_SYS;
        }
        break;
    }

    rc = preet_uds_verify_peer_uid(fd);
    if (rc != PREET_UDS_OK) {
        (void)close(fd);
        return rc;
    }

    rc = disable_sigpipe(fd);
    if (rc != PREET_UDS_OK) {
        int saved_errno = errno;
        (void)close(fd);
        errno = saved_errno;
        return rc;
    }

    rc = set_io_timeouts(fd);
    if (rc != PREET_UDS_OK) {
        int saved_errno = errno;
        (void)close(fd);
        errno = saved_errno;
        return rc;
    }

    *out_fd = fd;
    return PREET_UDS_OK;
}

int preet_uds_send_frame(int fd, const uint8_t *payload, size_t len) {
    if (fd < 0 || payload == NULL) {
        return PREET_UDS_ERR_INVALID_ARG;
    }
    if (len == 0) {
        return PREET_UDS_ERR_FRAME_EMPTY;
    }
    if (len > PREET_UDS_MAX_FRAME_BYTES) {
        return PREET_UDS_ERR_FRAME_TOO_LARGE;
    }

    uint32_t frame_len = (uint32_t)len;
    uint8_t header[PREET_UDS_HEADER_BYTES];
    header[0] = (uint8_t)(frame_len & 0xFFu);
    header[1] = (uint8_t)((frame_len >> 8) & 0xFFu);
    header[2] = (uint8_t)((frame_len >> 16) & 0xFFu);
    header[3] = (uint8_t)((frame_len >> 24) & 0xFFu);

    int rc = write_all(fd, header, PREET_UDS_HEADER_BYTES);
    if (rc != PREET_UDS_OK) {
        return rc;
    }
    return write_all(fd, payload, len);
}

int preet_uds_recv_frame(int fd, uint8_t *out_buf, size_t buf_cap, size_t *out_len) {
    if (fd < 0 || out_buf == NULL || out_len == NULL) {
        return PREET_UDS_ERR_INVALID_ARG;
    }

    uint8_t header[PREET_UDS_HEADER_BYTES];
    int rc = read_exact(fd, header, PREET_UDS_HEADER_BYTES);
    if (rc != PREET_UDS_OK) {
        return rc;
    }

    uint32_t declared =
        ((uint32_t)header[0]) |
        ((uint32_t)header[1] << 8) |
        ((uint32_t)header[2] << 16) |
        ((uint32_t)header[3] << 24);

    if (declared == 0) {
        return PREET_UDS_ERR_FRAME_EMPTY;
    }
    if (declared > PREET_UDS_MAX_FRAME_BYTES) {
        return PREET_UDS_ERR_FRAME_TOO_LARGE;
    }
    if ((size_t)declared > buf_cap) {
        return PREET_UDS_ERR_BUFFER_TOO_SMALL;
    }

    rc = read_exact(fd, out_buf, (size_t)declared);
    if (rc != PREET_UDS_OK) {
        return rc;
    }

    *out_len = (size_t)declared;
    return PREET_UDS_OK;
}

void preet_uds_close(int fd) {
    if (fd >= 0) {
        (void)close(fd);
    }
}

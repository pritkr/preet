#if defined(__APPLE__) && !defined(_DARWIN_C_SOURCE)
#define _DARWIN_C_SOURCE
#endif
#if !defined(_DEFAULT_SOURCE)
#define _DEFAULT_SOURCE
#endif
#if !defined(_POSIX_C_SOURCE)
#define _POSIX_C_SOURCE 200809L
#endif

#include "updater_lock.h"

#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/file.h>
#include <sys/stat.h>
#include <unistd.h>

static int is_valid_path(const char *path) {
    return path != NULL && path[0] != '\0';
}

static int fsync_fd_retry(int fd) {
    while (fsync(fd) != 0) {
        if (errno != EINTR) {
            return -1;
        }
    }
    return 0;
}

static int check_regular_nofollow(const char *path) {
    struct stat st;
    if (lstat(path, &st) != 0) {
        if (errno == ENOENT) {
            return PREET_UPD_ERR_MISSING;
        }
        return PREET_UPD_ERR_IO;
    }
    if (!S_ISREG(st.st_mode)) {
        return PREET_UPD_ERR_INVALID_ARG;
    }
    return PREET_UPD_OK;
}

static int fsync_regular_file(const char *path) {
    int fd;
    do {
        fd = open(path, O_RDONLY | O_CLOEXEC | O_NOFOLLOW);
    } while (fd < 0 && errno == EINTR);

    if (fd < 0) {
        if (errno == ENOENT) {
            return PREET_UPD_ERR_MISSING;
        }
        if (errno == ELOOP) {
            return PREET_UPD_ERR_INVALID_ARG;
        }
        return PREET_UPD_ERR_IO;
    }

    int rc = fsync_fd_retry(fd);
    int close_rc = close(fd);
    if (rc != 0 || close_rc != 0) {
        return PREET_UPD_ERR_IO;
    }
    return PREET_UPD_OK;
}

static int fsync_parent_dir(const char *path) {
    const char *slash = strrchr(path, '/');
    char *dir_buf = NULL;
    const char *dir_path;

    if (slash == NULL) {
        dir_path = ".";
    } else if (slash == path) {
        dir_path = "/";
    } else {
        size_t len = (size_t)(slash - path);
        dir_buf = (char *)malloc(len + 1);
        if (dir_buf == NULL) {
            return PREET_UPD_ERR_IO;
        }
        memcpy(dir_buf, path, len);
        dir_buf[len] = '\0';
        dir_path = dir_buf;
    }

    int dfd;
    do {
        dfd = open(dir_path, O_RDONLY | O_DIRECTORY | O_CLOEXEC);
    } while (dfd < 0 && errno == EINTR);

    free(dir_buf);

    if (dfd < 0) {
        return PREET_UPD_ERR_IO;
    }

    int rc = fsync_fd_retry(dfd);
    int close_rc = close(dfd);
    if (rc != 0 || close_rc != 0) {
        return PREET_UPD_ERR_IO;
    }
    return PREET_UPD_OK;
}

int preet_updater_lock_acquire(const char *lock_path, int *out_fd) {
    if (out_fd == NULL) {
        return PREET_UPD_ERR_INVALID_ARG;
    }
    *out_fd = -1;

    if (!is_valid_path(lock_path)) {
        return PREET_UPD_ERR_INVALID_ARG;
    }

    int fd;
    do {
        fd = open(lock_path, O_CREAT | O_RDWR | O_CLOEXEC, 0600);
    } while (fd < 0 && errno == EINTR);

    if (fd < 0) {
        return PREET_UPD_ERR_IO;
    }

    while (flock(fd, LOCK_EX | LOCK_NB) != 0) {
        if (errno == EINTR) {
            continue;
        }
        int saved_errno = errno;
        (void)close(fd);
        if (saved_errno == EWOULDBLOCK || saved_errno == EAGAIN) {
            return PREET_UPD_ERR_LOCKED;
        }
        return PREET_UPD_ERR_IO;
    }

    *out_fd = fd;
    return PREET_UPD_OK;
}

void preet_updater_lock_release(int fd) {
    if (fd < 0) {
        return;
    }
    while (flock(fd, LOCK_UN) != 0 && errno == EINTR) {
        /* retry on signal interruption */
    }
    (void)close(fd);
}

int preet_updater_atomic_swap(
    const char *staged_path,
    const char *target_path,
    const char *prev_path
) {
    if (!is_valid_path(staged_path) ||
        !is_valid_path(target_path) ||
        !is_valid_path(prev_path)) {
        return PREET_UPD_ERR_INVALID_ARG;
    }

    if (strcmp(staged_path, target_path) == 0 ||
        strcmp(staged_path, prev_path) == 0 ||
        strcmp(target_path, prev_path) == 0) {
        return PREET_UPD_ERR_INVALID_ARG;
    }

    int rc = check_regular_nofollow(staged_path);
    if (rc != PREET_UPD_OK) {
        return rc;
    }

    rc = fsync_regular_file(staged_path);
    if (rc != PREET_UPD_OK) {
        return rc;
    }

    struct stat target_st;
    int had_target = 0;
    if (lstat(target_path, &target_st) == 0) {
        had_target = 1;
    } else if (errno != ENOENT) {
        return PREET_UPD_ERR_IO;
    }

    if (had_target) {
        if (rename(target_path, prev_path) != 0) {
            return PREET_UPD_ERR_IO;
        }
    }

    if (rename(staged_path, target_path) != 0) {
        if (had_target) {
            (void)rename(prev_path, target_path);
        }
        return PREET_UPD_ERR_IO;
    }

    return fsync_parent_dir(target_path);
}

int preet_updater_rollback(const char *prev_path, const char *target_path) {
    if (!is_valid_path(prev_path) || !is_valid_path(target_path)) {
        return PREET_UPD_ERR_INVALID_ARG;
    }

    if (strcmp(prev_path, target_path) == 0) {
        return PREET_UPD_ERR_INVALID_ARG;
    }

    int rc = check_regular_nofollow(prev_path);
    if (rc != PREET_UPD_OK) {
        return rc;
    }

    if (rename(prev_path, target_path) != 0) {
        return PREET_UPD_ERR_IO;
    }

    return fsync_parent_dir(target_path);
}

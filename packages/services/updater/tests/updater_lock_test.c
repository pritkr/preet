#define _POSIX_C_SOURCE 200809L
#include "../updater_lock.h"

#include <assert.h>
#include <fcntl.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>

static void write_file_contents(const char *path, const char *content) {
    int fd = open(path, O_CREAT | O_TRUNC | O_WRONLY, 0600);
    assert(fd >= 0);
    size_t len = strlen(content);
    ssize_t written = write(fd, content, len);
    assert(written == (ssize_t)len);
    assert(close(fd) == 0);
}

static void assert_file_contents(const char *path, const char *expected) {
    char buf[128];
    int fd = open(path, O_RDONLY);
    assert(fd >= 0);
    ssize_t n = read(fd, buf, sizeof(buf) - 1);
    assert(n >= 0);
    buf[n] = '\0';
    assert(close(fd) == 0);
    assert(strcmp(buf, expected) == 0);
}

static void make_path(char *buf, size_t size, const char *name) {
    int n = snprintf(buf, size, "/tmp/preet_upd_%ld_%s", (long)getpid(), name);
    assert(n > 0 && (size_t)n < size);
}

static void test_lock_acquire_and_release(void) {
    char lock_path[128];
    make_path(lock_path, sizeof(lock_path), "test.lock");
    (void)unlink(lock_path);

    int fd1 = -1;
    int fd2 = -1;

    assert(preet_updater_lock_acquire(lock_path, &fd1) == PREET_UPD_OK);
    assert(fd1 >= 0);

    assert(preet_updater_lock_acquire(lock_path, &fd2) == PREET_UPD_ERR_LOCKED);
    assert(fd2 == -1);

    preet_updater_lock_release(fd1);
    preet_updater_lock_release(-1);

    assert(preet_updater_lock_acquire(lock_path, &fd2) == PREET_UPD_OK);
    assert(fd2 >= 0);
    preet_updater_lock_release(fd2);

    assert(unlink(lock_path) == 0);
    printf("PASS: lock acquire/contention/release\n");
}

static void test_atomic_swap_and_rollback(void) {
    char target_path[128];
    char staged_path[128];
    char prev_path[128];
    make_path(target_path, sizeof(target_path), "bin_target");
    make_path(staged_path, sizeof(staged_path), "bin_staged");
    make_path(prev_path, sizeof(prev_path), "bin_prev");
    (void)unlink(target_path);
    (void)unlink(staged_path);
    (void)unlink(prev_path);

    write_file_contents(target_path, "preet-v1");
    write_file_contents(staged_path, "preet-v2");

    assert(preet_updater_atomic_swap(staged_path, target_path, prev_path) == PREET_UPD_OK);
    assert_file_contents(target_path, "preet-v2");
    assert_file_contents(prev_path, "preet-v1");
    assert(access(staged_path, F_OK) != 0);

    assert(preet_updater_rollback(prev_path, target_path) == PREET_UPD_OK);
    assert_file_contents(target_path, "preet-v1");
    assert(access(prev_path, F_OK) != 0);

    /* Swap when target does not yet exist */
    assert(unlink(target_path) == 0);
    write_file_contents(staged_path, "preet-v3");
    assert(preet_updater_atomic_swap(staged_path, target_path, prev_path) == PREET_UPD_OK);
    assert_file_contents(target_path, "preet-v3");
    assert(access(prev_path, F_OK) != 0);

    assert(unlink(target_path) == 0);
    printf("PASS: atomic swap and rollback\n");
}

static void test_symlink_and_missing_rejection(void) {
    char real_path[128];
    char link_path[128];
    char target_path[128];
    char prev_path[128];
    char missing_path[128];
    make_path(real_path, sizeof(real_path), "real_file");
    make_path(link_path, sizeof(link_path), "symlink_file");
    make_path(target_path, sizeof(target_path), "sym_target");
    make_path(prev_path, sizeof(prev_path), "sym_prev");
    make_path(missing_path, sizeof(missing_path), "does_not_exist");
    (void)unlink(real_path);
    (void)unlink(link_path);
    (void)unlink(target_path);
    (void)unlink(prev_path);
    (void)unlink(missing_path);

    write_file_contents(real_path, "payload");
    write_file_contents(target_path, "orig");
    assert(symlink(real_path, link_path) == 0);

    assert(preet_updater_atomic_swap(link_path, target_path, prev_path) == PREET_UPD_ERR_INVALID_ARG);
    assert_file_contents(target_path, "orig");

    assert(preet_updater_rollback(link_path, target_path) == PREET_UPD_ERR_INVALID_ARG);
    assert_file_contents(target_path, "orig");

    assert(preet_updater_atomic_swap(missing_path, target_path, prev_path) == PREET_UPD_ERR_MISSING);
    assert(preet_updater_rollback(missing_path, target_path) == PREET_UPD_ERR_MISSING);

    assert(unlink(link_path) == 0);
    assert(unlink(real_path) == 0);
    assert(unlink(target_path) == 0);
    printf("PASS: symlink and missing rejection\n");
}

static void test_path_guards(void) {
    int fd = -1;
    assert(preet_updater_lock_acquire(NULL, &fd) == PREET_UPD_ERR_INVALID_ARG);
    assert(preet_updater_lock_acquire("", &fd) == PREET_UPD_ERR_INVALID_ARG);
    assert(preet_updater_lock_acquire("/tmp/preet_upd_unused.lock", NULL) == PREET_UPD_ERR_INVALID_ARG);

    assert(preet_updater_atomic_swap(NULL, "b", "c") == PREET_UPD_ERR_INVALID_ARG);
    assert(preet_updater_atomic_swap("a", NULL, "c") == PREET_UPD_ERR_INVALID_ARG);
    assert(preet_updater_atomic_swap("a", "b", NULL) == PREET_UPD_ERR_INVALID_ARG);
    assert(preet_updater_atomic_swap("", "b", "c") == PREET_UPD_ERR_INVALID_ARG);
    assert(preet_updater_atomic_swap("a", "", "c") == PREET_UPD_ERR_INVALID_ARG);
    assert(preet_updater_atomic_swap("a", "b", "") == PREET_UPD_ERR_INVALID_ARG);
    assert(preet_updater_atomic_swap("a", "a", "c") == PREET_UPD_ERR_INVALID_ARG);
    assert(preet_updater_atomic_swap("a", "b", "a") == PREET_UPD_ERR_INVALID_ARG);
    assert(preet_updater_atomic_swap("a", "b", "b") == PREET_UPD_ERR_INVALID_ARG);

    assert(preet_updater_rollback(NULL, "b") == PREET_UPD_ERR_INVALID_ARG);
    assert(preet_updater_rollback("a", NULL) == PREET_UPD_ERR_INVALID_ARG);
    assert(preet_updater_rollback("", "b") == PREET_UPD_ERR_INVALID_ARG);
    assert(preet_updater_rollback("a", "") == PREET_UPD_ERR_INVALID_ARG);
    assert(preet_updater_rollback("a", "a") == PREET_UPD_ERR_INVALID_ARG);

    printf("PASS: NULL/empty/identical path guards\n");
}

int main(void) {
    test_lock_acquire_and_release();
    test_atomic_swap_and_rollback();
    test_symlink_and_missing_rejection();
    test_path_guards();
    printf("ALL TESTS PASSED\n");
    return 0;
}

#ifndef PREET_UPDATER_LOCK_H
#define PREET_UPDATER_LOCK_H

#ifdef __cplusplus
extern "C" {
#endif

enum {
    PREET_UPD_OK = 0,
    PREET_UPD_ERR_INVALID_ARG = -1,
    PREET_UPD_ERR_LOCKED = -2,
    PREET_UPD_ERR_IO = -3,
    PREET_UPD_ERR_MISSING = -4
};

/*
 * Acquire an exclusive, non-blocking process lock on lock_path.
 * Opens/creates lock_path with O_CREAT | O_RDWR | O_CLOEXEC (mode 0600)
 * and acquires flock(fd, LOCK_EX | LOCK_NB).
 * Returns PREET_UPD_OK and stores the descriptor in *out_fd on success,
 * PREET_UPD_ERR_LOCKED if already held, or another negative error code.
 * Never logs paths or secrets.
 */
int preet_updater_lock_acquire(const char *lock_path, int *out_fd);

/*
 * Release the flock and close fd safely when fd >= 0.
 */
void preet_updater_lock_release(int fd);

/*
 * Atomically replace target_path with staged_path, saving any existing
 * target_path to prev_path.
 * - Rejects NULL, empty, or pairwise identical paths.
 * - Rejects missing or non-regular staged_path (including symlinks).
 * - fsyncs staged_path before swapping.
 * - Attempts immediate restore of prev_path -> target_path if final rename fails.
 * - fsyncs the parent directory of target_path after the swap.
 */
int preet_updater_atomic_swap(
    const char *staged_path,
    const char *target_path,
    const char *prev_path
);

/*
 * Atomically restore prev_path over target_path and fsync target_path's parent.
 * - Rejects NULL, empty, or identical paths.
 * - Rejects missing or non-regular prev_path (including symlinks).
 */
int preet_updater_rollback(const char *prev_path, const char *target_path);

#ifdef __cplusplus
}
#endif

#endif /* PREET_UPDATER_LOCK_H */

#ifndef PREET_SPSC_RING_H
#define PREET_SPSC_RING_H

#include <stdatomic.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <string.h>

#ifdef __cplusplus
extern "C" {
#endif

/*
 * Lock-free, zero-allocation C11 single-producer / single-consumer ring buffer
 * for interleaved stereo float32 frames (2 floats per frame).
 *
 * Capacity must be a power of two >= 2. Storage is caller-owned and must hold
 * at least `capacity_frames * 2` floats.
 */
typedef struct PreetSpscRing {
    float *storage;
    size_t capacity_frames;
    size_t mask;
    _Atomic size_t read_pos;
    _Atomic size_t write_pos;
} PreetSpscRing;

static inline bool preet_spsc_init(
    PreetSpscRing *ring,
    float *storage,
    size_t capacity_frames
) {
    if (!ring || !storage || capacity_frames < 2u) {
        return false;
    }
    if ((capacity_frames & (capacity_frames - 1u)) != 0u) {
        return false;
    }

    ring->storage = storage;
    ring->capacity_frames = capacity_frames;
    ring->mask = capacity_frames - 1u;
    atomic_init(&ring->read_pos, 0u);
    atomic_init(&ring->write_pos, 0u);
    return true;
}

static inline size_t preet_spsc_available_frames(const PreetSpscRing *ring) {
    if (!ring || !ring->storage || ring->capacity_frames == 0u) {
        return 0u;
    }
    /* Load read_pos before write_pos so write_pos is never observed behind read_pos. */
    const size_t r = atomic_load_explicit(&ring->read_pos, memory_order_acquire);
    const size_t w = atomic_load_explicit(&ring->write_pos, memory_order_acquire);
    const size_t avail = w - r;
    return (avail <= ring->capacity_frames) ? avail : 0u;
}

static inline size_t preet_spsc_write_frames(
    PreetSpscRing *ring,
    const float *interleaved_lr,
    size_t frames
) {
    if (!ring || !ring->storage || !interleaved_lr || frames == 0u) {
        return 0u;
    }

    const size_t w = atomic_load_explicit(&ring->write_pos, memory_order_relaxed);
    const size_t r = atomic_load_explicit(&ring->read_pos, memory_order_acquire);
    const size_t used = w - r;
    if (used >= ring->capacity_frames) {
        return 0u;
    }

    const size_t free_frames = ring->capacity_frames - used;
    const size_t to_write = (frames < free_frames) ? frames : free_frames;
    const size_t start = w & ring->mask;
    const size_t first_chunk = ring->capacity_frames - start;
    const size_t n1 = (to_write < first_chunk) ? to_write : first_chunk;
    const size_t n2 = to_write - n1;

    memcpy(ring->storage + start * 2u, interleaved_lr, n1 * 2u * sizeof(float));
    if (n2 > 0u) {
        memcpy(ring->storage, interleaved_lr + n1 * 2u, n2 * 2u * sizeof(float));
    }

    atomic_store_explicit(&ring->write_pos, w + to_write, memory_order_release);
    return to_write;
}

static inline size_t preet_spsc_read_frames(
    PreetSpscRing *ring,
    float *interleaved_lr,
    size_t frames
) {
    if (!ring || !ring->storage || !interleaved_lr || frames == 0u) {
        return 0u;
    }

    const size_t r = atomic_load_explicit(&ring->read_pos, memory_order_relaxed);
    const size_t w = atomic_load_explicit(&ring->write_pos, memory_order_acquire);
    const size_t avail = w - r;
    if (avail == 0u) {
        return 0u;
    }

    const size_t to_read = (frames < avail) ? frames : avail;
    const size_t start = r & ring->mask;
    const size_t first_chunk = ring->capacity_frames - start;
    const size_t n1 = (to_read < first_chunk) ? to_read : first_chunk;
    const size_t n2 = to_read - n1;

    memcpy(interleaved_lr, ring->storage + start * 2u, n1 * 2u * sizeof(float));
    if (n2 > 0u) {
        memcpy(interleaved_lr + n1 * 2u, ring->storage, n2 * 2u * sizeof(float));
    }

    atomic_store_explicit(&ring->read_pos, r + to_read, memory_order_release);
    return to_read;
}

/*
 * Reset ring indices to empty. Caller must ensure producer and consumer are
 * quiescent (e.g., stopped or synchronized across a device switch).
 */
static inline void preet_spsc_reset(PreetSpscRing *ring) {
    if (!ring) {
        return;
    }
    atomic_store_explicit(&ring->read_pos, 0u, memory_order_release);
    atomic_store_explicit(&ring->write_pos, 0u, memory_order_release);
}

#ifdef __cplusplus
}
#endif

#endif /* PREET_SPSC_RING_H */

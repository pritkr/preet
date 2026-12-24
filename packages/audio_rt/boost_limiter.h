#ifndef PREET_BOOST_LIMITER_H
#define PREET_BOOST_LIMITER_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* Matches preet_contract::MAX_VOLUME / UNITY_VOLUME / LIMITER_CEILING_*. */
#define PREET_LIMITER_MIN_BOOST          0.0f
#define PREET_LIMITER_UNITY_BOOST        1.0f
#define PREET_LIMITER_MAX_BOOST          2.0f
#define PREET_LIMITER_CEILING_DBTP       (-1.0f)
#define PREET_LIMITER_CEILING_LINEAR     0.89125094f

#define PREET_LIMITER_LOOKAHEAD_MS       5.0f
#define PREET_LIMITER_BOOST_SMOOTH_MS    30.0f
#define PREET_LIMITER_RELEASE_MS         150.0f

#define PREET_LIMITER_OVERSAMPLE         4
#define PREET_LIMITER_TAPS_PER_PHASE     8
#define PREET_LIMITER_MAX_LOOKAHEAD_FRAMES 1024u
#define PREET_LIMITER_DEQUE_CAP          1024u /* >= MAX_LOOKAHEAD_FRAMES, power of 2 */

typedef struct PreetDequeEntry {
    uint64_t index;
    float value;
} PreetDequeEntry;

/*
 * Real-time safe stereo boost + 4x oversampled true-peak lookahead limiter.
 * Fixed-size storage only: zero dynamic allocation, zero locks, zero I/O.
 */
typedef struct PreetBoostLimiter {
    uint32_t sample_rate;
    uint32_t lookahead_frames;
    float ceiling;
    float target_boost;
    float current_boost;
    float boost_smooth_coeff;
    float release_coeff;
    float gain;
    float last_gr_db;
    bool muted_clamp;

    /* 4-phase linear-phase windowed-sinc FIR taps, normalized to unity DC per phase. */
    float fir_taps[PREET_LIMITER_OVERSAMPLE][PREET_LIMITER_TAPS_PER_PHASE];
    /* Input history for FIR true-peak detector (newest at index 0 after shift, or ring). */
    float fir_hist_l[PREET_LIMITER_TAPS_PER_PHASE];
    float fir_hist_r[PREET_LIMITER_TAPS_PER_PHASE];
    uint32_t fir_pos;

    /* Stereo audio lookahead delay line (pre-gained samples). */
    float delay_l[PREET_LIMITER_MAX_LOOKAHEAD_FRAMES];
    float delay_r[PREET_LIMITER_MAX_LOOKAHEAD_FRAMES];
    uint32_t delay_pos;

    /* Monotonic decreasing deque for O(1) amortized sliding-window maximum. */
    PreetDequeEntry deque[PREET_LIMITER_DEQUE_CAP];
    uint32_t deque_head;
    uint32_t deque_count;

    uint64_t sample_index;
} PreetBoostLimiter;

/* Initialize limiter for the given sample rate. Returns false on invalid args. */
bool preet_limiter_init(PreetBoostLimiter *lim, uint32_t sample_rate);

/*
 * Device-switch / discontinuity reset: clears delay line, FIR history,
 * monotonic deque, and resets boost smoothing to unity (1.0f).
 */
void preet_limiter_reset(PreetBoostLimiter *lim);

/* Set desired pre-gain boost, clamped to [0.0, 2.0] (+6.02 dB max). */
void preet_limiter_set_boost(PreetBoostLimiter *lim, float boost);

/*
 * Clamp-before-unmute gate for device switches.
 * When muted is true: outputs silence and clamps boost to unity (1.0f).
 */
void preet_limiter_set_muted_clamp(PreetBoostLimiter *lim, bool muted);

/*
 * Process `frames` stereo interleaved float32 samples in-place.
 * Strictly RT-safe: 0 alloc, 0 lock, 0 log, 0 IPC.
 */
void preet_limiter_process_interleaved(
    PreetBoostLimiter *lim,
    float *interleaved_lr,
    size_t frames
);

/* Return lookahead latency in frames (5 ms rounded, clamped to [8, 1024]). */
uint32_t preet_limiter_latency_frames(const PreetBoostLimiter *lim);

/* Return last applied gain reduction in dB (>= 0.0f positive attenuation). */
float preet_limiter_last_gr_db(const PreetBoostLimiter *lim);

#ifdef __cplusplus
}
#endif

#endif /* PREET_BOOST_LIMITER_H */

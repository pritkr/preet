#ifndef PREET_CROSSFADE_H
#define PREET_CROSSFADE_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* Matches C3 crossfade contract across C11 audio_rt, Blood audio_policy, and TS. */
#define PREET_CROSSFADE_MIN_MS  0u
#define PREET_CROSSFADE_MAX_MS  12000u
#define PREET_CROSSFADE_HALF_PI 1.57079632679489661923

typedef enum PreetCrossfadeCurve {
    PREET_CROSSFADE_EQUAL_POWER = 0,
    PREET_CROSSFADE_S_CURVE = 1,
    PREET_CROSSFADE_LINEAR = 2,
} PreetCrossfadeCurve;

/* Clamp crossfade duration to [0, 12000] ms. */
uint32_t preet_crossfade_clamp_ms(uint32_t duration_ms);

/* Clamp normalized crossfade progress to [0.0f, 1.0f], mapping NaN to 0.0f. */
float preet_crossfade_clamp_t(float t);

/*
 * Evaluate crossfade gains for normalized progress `t` in [0.0, 1.0]:
 *   equal_power: out = cos(t * PI / 2), in = sin(t * PI / 2)
 *   s_curve:     s = t * t * (3 - 2 * t); out = 1 - s, in = s
 *   linear:      out = 1 - t, in = t
 * Unknown curve values fall back to PREET_CROSSFADE_EQUAL_POWER.
 * Strictly RT-safe: 0 alloc, 0 lock, 0 log, 0 IPC.
 */
void preet_crossfade_eval(
    PreetCrossfadeCurve curve,
    float t,
    float *gain_out,
    float *gain_in
);

/*
 * Mix `frames` stereo interleaved float32 samples from `outgoing_lr` and
 * `incoming_lr` into `output_lr` over a crossfade spanning `total_frames`.
 *
 * This stage runs STRICTLY BEFORE `preet_limiter_process_interleaved` so the
 * -1.0 dBTP brickwall limiter is always last in the signal chain.
 * NULL `outgoing_lr` / `incoming_lr` are treated as silence.
 * If `total_frames == 0`, copies `incoming_lr` (or silence if NULL).
 * Strictly RT-safe: 0 alloc, 0 lock, 0 log, 0 IPC.
 */
void preet_crossfade_mix_interleaved(
    PreetCrossfadeCurve curve,
    const float *outgoing_lr,
    const float *incoming_lr,
    float *output_lr,
    size_t frames,
    uint64_t start_frame,
    uint64_t total_frames
);

#ifdef __cplusplus
}
#endif

#endif /* PREET_CROSSFADE_H */

#ifndef PREET_PLAYER_MPV_ADAPTER_H
#define PREET_PLAYER_MPV_ADAPTER_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define PREET_MPV_OK 0
#define PREET_MPV_ERR_INVALID_ARG -1
#define PREET_MPV_ERR_UNAVAILABLE -2
#define PREET_MPV_ERR_UNSAFE_URL -3
#define PREET_MPV_ERR_NOT_READY -4
#define PREET_MPV_ERR_BACKEND -5

typedef struct preet_mpv_handle preet_mpv_handle;

typedef struct {
    int compiled_with_libmpv;
    int ready;
    int paused;
    int captions_enabled;
    int active_caption_sid;
    int active_chapter;
    int64_t position_ms;
} preet_mpv_status;

/* Returns 1 if compiled with -DPREET_USE_LIBMPV, 0 otherwise (clean fallback). */
int preet_mpv_is_compiled(void);

/*
 * Validates a video media URL before handing it to libmpv.
 * Accepts https:// or file:// only; rejects control chars, whitespace, and
 * shell/option-injection prefixes (`-`). Never logs or echoes the URL.
 */
int preet_mpv_validate_media_url(const char *url);

/*
 * Creates a desktop libmpv adapter handle.
 * When compiled without PREET_USE_LIBMPV, sets *out = NULL and returns
 * PREET_MPV_ERR_UNAVAILABLE cleanly.
 */
int preet_mpv_create(preet_mpv_handle **out);

/* Prepares media in paused state (N27: prepare backend before audio relinquish). */
int preet_mpv_prepare_url(preet_mpv_handle *h, const char *url);

/* Starts/resumes or pauses playback once prepared. */
int preet_mpv_set_paused(preet_mpv_handle *h, int paused);

/* Seeks to absolute position in milliseconds. */
int preet_mpv_seek_ms(preet_mpv_handle *h, int64_t pos_ms);

/* Selects caption track ID (`sid > 0`) or disables captions (`sid <= 0`). */
int preet_mpv_set_caption_sid(preet_mpv_handle *h, int sid);

/* Jumps to a 0-based chapter index. */
int preet_mpv_set_chapter(preet_mpv_handle *h, int chapter_index);

/* Stops playback and clears active media. */
int preet_mpv_stop(preet_mpv_handle *h);

/* Queries current status without touching any secrets. */
int preet_mpv_get_status(const preet_mpv_handle *h, preet_mpv_status *out);

/* Destroys the adapter handle cleanly (safe on NULL). */
void preet_mpv_destroy(preet_mpv_handle *h);

#ifdef __cplusplus
}
#endif

#endif /* PREET_PLAYER_MPV_ADAPTER_H */

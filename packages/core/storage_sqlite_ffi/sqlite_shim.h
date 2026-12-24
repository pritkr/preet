#ifndef PREET_STORAGE_LIVE_SQLITE_SHIM_H
#define PREET_STORAGE_LIVE_SQLITE_SHIM_H

#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct PreetDb PreetDb;

typedef enum PreetDbStatus {
    PREET_DB_OK = 0,
    PREET_DB_NOT_FOUND = 1,
    PREET_DB_ERR_INVALID_ARG = 2,
    PREET_DB_ERR_SECRET_REJECTED = 3,
    PREET_DB_ERR_BUFFER_TOO_SMALL = 4,
    PREET_DB_ERR_SQLITE = 5
} PreetDbStatus;

PreetDbStatus preet_db_open(const char *path, PreetDb **out);
void preet_db_close(PreetDb *db);
PreetDbStatus preet_db_user_version(PreetDb *db, int *out_version);

PreetDbStatus preet_db_set_setting(PreetDb *db, const char *key, const char *value);
PreetDbStatus preet_db_get_setting(
    PreetDb *db,
    const char *key,
    char *out_buf,
    size_t out_cap,
    size_t *out_len
);
PreetDbStatus preet_db_delete_setting(PreetDb *db, const char *key);

PreetDbStatus preet_db_set_theme_override(
    PreetDb *db,
    const char *theme_id,
    const char *json_blob
);
PreetDbStatus preet_db_get_theme_override(
    PreetDb *db,
    const char *theme_id,
    char *out_buf,
    size_t out_cap,
    size_t *out_len
);

PreetDbStatus preet_db_wal_checkpoint_truncate(PreetDb *db);
PreetDbStatus preet_db_backup_to(PreetDb *db, const char *dest_path);

#ifdef __cplusplus
}
#endif

#endif /* PREET_STORAGE_LIVE_SQLITE_SHIM_H */

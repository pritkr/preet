#define _POSIX_C_SOURCE 200809L

#include "../sqlite_shim.h"

#include <sqlite3.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

#define WRITE_COUNT 100

static void cleanup_file_and_sidecars(const char *path) {
    if (path == NULL || path[0] == '\0') {
        return;
    }
    char buf[512];
    (void)remove(path);
    snprintf(buf, sizeof(buf), "%s-wal", path);
    (void)remove(buf);
    snprintf(buf, sizeof(buf), "%s-shm", path);
    (void)remove(buf);
    snprintf(buf, sizeof(buf), "%s-journal", path);
    (void)remove(buf);
}

static bool exec_sql(sqlite3 *handle, const char *sql) {
    char *errmsg = NULL;
    int rc = sqlite3_exec(handle, sql, NULL, NULL, &errmsg);
    if (errmsg != NULL) {
        sqlite3_free(errmsg);
    }
    return rc == SQLITE_OK;
}

static bool pragma_text_equals(sqlite3 *handle, const char *sql, const char *expected) {
    sqlite3_stmt *stmt = NULL;
    if (sqlite3_prepare_v2(handle, sql, -1, &stmt, NULL) != SQLITE_OK) {
        return false;
    }
    bool ok = false;
    if (sqlite3_step(stmt) == SQLITE_ROW) {
        const unsigned char *text = sqlite3_column_text(stmt, 0);
        ok = text != NULL && strcmp((const char *)text, expected) == 0;
    }
    sqlite3_finalize(stmt);
    return ok;
}

int main(void) {
    char db_path[] = "/tmp/preet_wal_stress_XXXXXX";
    int fd = mkstemp(db_path);
    if (fd < 0) {
        fprintf(stderr, "FAIL: mkstemp(db_path) failed\n");
        return 1;
    }
    close(fd);
    cleanup_file_and_sidecars(db_path);

#define CHECK(expr)                                                                 \
    do {                                                                            \
        if (!(expr)) {                                                              \
            fprintf(stderr, "FAIL %s:%d: %s\n", __FILE__, __LINE__, #expr);        \
            cleanup_file_and_sidecars(db_path);                                     \
            return 1;                                                               \
        }                                                                           \
    } while (0)

    /* 1. Open the temp WAL database through the shim. */
    PreetDb *db = NULL;
    int version = 0;
    CHECK(preet_db_open(db_path, &db) == PREET_DB_OK);
    CHECK(db != NULL);
    CHECK(preet_db_user_version(db, &version) == PREET_DB_OK);
    CHECK(version == 1);

    sqlite3 *src = NULL;
    CHECK(sqlite3_open_v2(db_path, &src,
                          SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX,
                          NULL) == SQLITE_OK);
    CHECK(pragma_text_equals(src, "PRAGMA journal_mode;", "wal"));

    /* 2. Create the playback_snapshot table for snapshot inserts. */
    static const char *const kCreateSnapshotSql =
        "CREATE TABLE IF NOT EXISTS playback_snapshot ("
        "  track_id TEXT PRIMARY KEY,"
        "  position_ms INTEGER NOT NULL,"
        "  queue_rev INTEGER NOT NULL,"
        "  was_playing INTEGER NOT NULL CHECK (was_playing IN (0, 1)),"
        "  volume_pct INTEGER NOT NULL CHECK (volume_pct BETWEEN 0 AND 100)"
        ");";
    CHECK(exec_sql(src, kCreateSnapshotSql));

    /* 3. 100 rapid sequential writes: settings updates + snapshot inserts in WAL mode. */
    static const char *const kInsertSnapshotSql =
        "INSERT INTO playback_snapshot "
        "(track_id, position_ms, queue_rev, was_playing, volume_pct) "
        "VALUES (?1, ?2, ?3, ?4, ?5);";
    sqlite3_stmt *insert_stmt = NULL;
    CHECK(sqlite3_prepare_v2(src, kInsertSnapshotSql, -1, &insert_stmt, NULL) == SQLITE_OK);

    char expected_setting[64];
    snprintf(expected_setting, sizeof(expected_setting), "%s", "");
    for (int i = 0; i < WRITE_COUNT; ++i) {
        char value[64];
        snprintf(value, sizeof(value), "state-%03d", i);
        CHECK(preet_db_set_setting(db, "playback_state", value) == PREET_DB_OK);

        char track_id[64];
        snprintf(track_id, sizeof(track_id), "yt:track_%03d", i);
        CHECK(sqlite3_reset(insert_stmt) == SQLITE_OK);
        CHECK(sqlite3_clear_bindings(insert_stmt) == SQLITE_OK);
        CHECK(sqlite3_bind_text(insert_stmt, 1, track_id, -1, SQLITE_TRANSIENT) == SQLITE_OK);
        CHECK(sqlite3_bind_int64(insert_stmt, 2, (sqlite3_int64)i * 100) == SQLITE_OK);
        CHECK(sqlite3_bind_int64(insert_stmt, 3, (sqlite3_int64)i) == SQLITE_OK);
        CHECK(sqlite3_bind_int(insert_stmt, 4, i % 2) == SQLITE_OK);
        CHECK(sqlite3_bind_int(insert_stmt, 5, i % 101) == SQLITE_OK);
        CHECK(sqlite3_step(insert_stmt) == SQLITE_DONE);

        snprintf(expected_setting, sizeof(expected_setting), "%s", value);
    }
    CHECK(sqlite3_finalize(insert_stmt) == SQLITE_OK);
    insert_stmt = NULL;

    /* 4. Checkpoint TRUNCATE must leave the WAL file at 0 bytes. */
    sqlite3_stmt *ckpt = NULL;
    CHECK(sqlite3_prepare_v2(src, "PRAGMA wal_checkpoint(TRUNCATE);", -1, &ckpt, NULL) ==
          SQLITE_OK);
    CHECK(sqlite3_step(ckpt) == SQLITE_ROW);
    CHECK(sqlite3_column_int(ckpt, 0) == 0); /* busy = 0 */
    CHECK(sqlite3_finalize(ckpt) == SQLITE_OK);
    ckpt = NULL;

    char wal_path[512];
    snprintf(wal_path, sizeof(wal_path), "%s-wal", db_path);
    struct stat wal_stat;
    if (stat(wal_path, &wal_stat) == 0) {
        CHECK(wal_stat.st_size == 0);
    }

    /* 5. Close everything, reopen, and verify integrity and exact final values. */
    CHECK(sqlite3_close_v2(src) == SQLITE_OK);
    src = NULL;
    preet_db_close(db);
    db = NULL;

    CHECK(preet_db_open(db_path, &db) == PREET_DB_OK);
    CHECK(db != NULL);
    CHECK(preet_db_user_version(db, &version) == PREET_DB_OK);
    CHECK(version == 1);

    char value_buf[64];
    size_t value_len = 0;
    CHECK(preet_db_get_setting(db, "playback_state", value_buf, sizeof(value_buf),
                               &value_len) == PREET_DB_OK);
    CHECK(strcmp(value_buf, expected_setting) == 0);

    sqlite3 *reopened = NULL;
    CHECK(sqlite3_open_v2(db_path, &reopened,
                          SQLITE_OPEN_READWRITE | SQLITE_OPEN_FULLMUTEX,
                          NULL) == SQLITE_OK);
    CHECK(pragma_text_equals(reopened, "PRAGMA quick_check;", "ok"));

    sqlite3_stmt *select_stmt = NULL;
    static const char *const kSelectSql =
        "SELECT track_id, position_ms, queue_rev, was_playing, volume_pct "
        "FROM playback_snapshot ORDER BY track_id;";
    CHECK(sqlite3_prepare_v2(reopened, kSelectSql, -1, &select_stmt, NULL) == SQLITE_OK);
    int rows = 0;
    while (sqlite3_step(select_stmt) == SQLITE_ROW) {
        CHECK(rows < WRITE_COUNT);
        int i = rows;
        char expected_track[64];
        snprintf(expected_track, sizeof(expected_track), "yt:track_%03d", i);
        const unsigned char *track = sqlite3_column_text(select_stmt, 0);
        CHECK(track != NULL);
        CHECK(strcmp((const char *)track, expected_track) == 0);
        CHECK(sqlite3_column_int64(select_stmt, 1) == (sqlite3_int64)i * 100);
        CHECK(sqlite3_column_int64(select_stmt, 2) == (sqlite3_int64)i);
        CHECK(sqlite3_column_int(select_stmt, 3) == i % 2);
        CHECK(sqlite3_column_int(select_stmt, 4) == i % 101);
        ++rows;
    }
    CHECK(rows == WRITE_COUNT);
    CHECK(sqlite3_finalize(select_stmt) == SQLITE_OK);
    select_stmt = NULL;

    CHECK(sqlite3_close_v2(reopened) == SQLITE_OK);
    reopened = NULL;
    preet_db_close(db);
    db = NULL;

    /* 6. Clean up all /tmp/preet_wal_stress_* files including -wal/-shm. */
    cleanup_file_and_sidecars(db_path);
    struct stat leftover;
    CHECK(stat(db_path, &leftover) != 0);
    snprintf(wal_path, sizeof(wal_path), "%s-wal", db_path);
    CHECK(stat(wal_path, &leftover) != 0);
    char shm_path[512];
    snprintf(shm_path, sizeof(shm_path), "%s-shm", db_path);
    CHECK(stat(shm_path, &leftover) != 0);
#undef CHECK

    printf("wal_stress_test: PASS (%d writes, final setting=%s)\n", WRITE_COUNT,
           expected_setting);
    return 0;
}

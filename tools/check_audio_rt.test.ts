import { describe, expect, test } from "bun:test";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  AUDIO_RT_SOURCE_FILES,
  isAudioRtFunctionName,
  scanAudioRtRepo,
  scanAudioRtSource,
  stripCCommentsAndStrings,
  type AudioRtViolation,
} from "./check_audio_rt";

const RT_DIR = "packages/audio_rt";
const RT_FILE = `${RT_DIR}/boost_limiter.c`;

describe("audio_rt RT-safety scanner", () => {
  test("recognizes process and rt_callback function names", () => {
    expect(isAudioRtFunctionName("preet_limiter_process_interleaved")).toBe(true);
    expect(isAudioRtFunctionName("preet_audio_rt_callback")).toBe(true);
    expect(isAudioRtFunctionName("process")).toBe(true);
    expect(isAudioRtFunctionName("process_block")).toBe(true);
    expect(isAudioRtFunctionName("my_process")).toBe(true);
    expect(isAudioRtFunctionName("rt_callback")).toBe(true);
    expect(isAudioRtFunctionName("rt_callback_fn")).toBe(true);
    expect(isAudioRtFunctionName("preet_limiter_init")).toBe(false);
    expect(isAudioRtFunctionName("preet_limiter_reset")).toBe(false);
    expect(isAudioRtFunctionName("preprocess")).toBe(false);
    expect(isAudioRtFunctionName("processor")).toBe(false);
    expect(isAudioRtFunctionName("reprocess")).toBe(false);
    expect(isAudioRtFunctionName("my_rt_callbackx")).toBe(false);
    expect(isAudioRtFunctionName("preet_audio_mailbox_read_levels")).toBe(false);
  });

  test("clean RT function passes", () => {
    const source = `
      static float helper(float x) { return x * 0.5f; }

      void preet_limiter_process_interleaved(
          PreetBoostLimiter *lim,
          float *interleaved_lr,
          size_t frames
      ) {
          for (size_t i = 0u; i < frames; ++i) {
              interleaved_lr[i] = helper(interleaved_lr[i]);
          }
      }

      void preet_audio_rt_callback(PreetBoostLimiter *lim, float *lr, size_t frames) {
          preet_limiter_process_interleaved(lim, lr, frames);
      }
    `;
    expect(scanAudioRtSource(source, RT_FILE)).toEqual([]);
  });

  test.each([
    ["malloc(", "alloc", "malloc"],
    ["calloc(", "alloc", "calloc"],
    ["realloc(", "alloc", "realloc"],
    ["free(", "alloc", "free"],
    ["pthread_mutex_lock(", "lock", "pthread_mutex_lock"],
    ["pthread_rwlock_rdlock(", "lock", "pthread_rwlock_rdlock"],
    ["mtx_lock(", "lock", "mtx_lock"],
    ["printf(", "log", "printf"],
    ["fprintf(", "log", "fprintf"],
    ["puts(", "log", "puts"],
    ["syslog(", "log", "syslog"],
    ["send(", "ipc", "send"],
    ["recv(", "ipc", "recv"],
    ["fopen(", "io", "fopen"],
    ["open(", "io", "open"],
  ] as const)("flags %s inside RT process function body", (call, kind, token) => {
    const source = `
      static void preet_limiter_process_interleaved(PreetBoostLimiter *lim) {
          void *p = 0;
          p = ${call}0);
      }
    `;
    const violations = scanAudioRtSource(source, RT_FILE);
    expect(violations).toHaveLength(1);
    expect(violations[0]).toMatchObject({ file: RT_FILE, kind, token });
  });

  test("flags alloc, lock, log and IPC inside rt_callback body", () => {
    const source = `#include <stdlib.h>

void preet_audio_rt_callback(
    PreetBoostLimiter *lim,
    float *interleaved_lr,
    size_t frames
) {
    void *scratch = malloc(1024);
    pthread_mutex_lock(&g_lock);
    printf("tick\\n");
    send(g_fd, scratch, 16, 0);
    free(scratch);
}
`;
    const violations = scanAudioRtSource(source, RT_FILE);
    expect(violations.map((violation) => [violation.line, violation.token, violation.kind])).toEqual([
      [8, "malloc", "alloc"],
      [9, "pthread_mutex_lock", "lock"],
      [10, "printf", "log"],
      [11, "send", "ipc"],
      [12, "free", "alloc"],
    ]);
  });

  test("allocations in non-RT setup/teardown functions are allowed", () => {
    const source = `
      bool preet_limiter_create(PreetBoostLimiter **out, uint32_t sample_rate) {
          PreetBoostLimiter *lim = malloc(sizeof(*lim));
          if (!lim) return false;
          *out = lim;
          return preet_limiter_init(lim, sample_rate);
      }

      void preet_limiter_destroy(PreetBoostLimiter *lim) {
          free(lim);
      }

      static void *rt_scratch(void) {
          return calloc(1, 32);
      }
    `;
    expect(scanAudioRtSource(source, RT_FILE)).toEqual([]);
  });

  test("comments, string literals and char literals are stripped", () => {
    const source = `
      // malloc( printf( pthread_mutex_lock(
      /* free( send( fopen( mtx_lock( */
      void preet_limiter_process_interleaved(PreetBoostLimiter *lim) {
          const char *literal = "malloc( printf( send( open(";
          const char quote = '"';
          const char brace = '{';
          float clean = 1.0f;
      }
    `;
    expect(scanAudioRtSource(source, RT_FILE)).toEqual([]);
    const stripped = stripCCommentsAndStrings('a // x\nb /* y */ "c"');
    expect(stripped.length).toBe('a // x\nb /* y */ "c"'.length);
    expect(stripped).not.toContain("malloc");
  });

  test("lock, log and IO calls in helpers outside RT functions are still flagged", () => {
    const source = `
      static float fir_true_peak_4x(const PreetBoostLimiter *lim) {
          syslog(0, "bad");
          return 0.0f;
      }

      void preet_limiter_process_interleaved(PreetBoostLimiter *lim) {
          fir_true_peak_4x(lim);
      }
    `;
    expect(scanAudioRtSource(source, RT_FILE)).toEqual([
      { file: RT_FILE, line: 3, token: "syslog", kind: "log" },
    ]);
  });

  test("does not double-report fopen as open or fprintf as printf", () => {
    const source = `
      void preet_audio_rt_callback(void) {
          fopen("x", "r");
          fprintf((void *)0, "x");
      }
    `;
    expect(scanAudioRtSource(source, RT_FILE).map((violation) => violation.token)).toEqual([
      "fopen",
      "fprintf",
    ]);
  });

  test("handles whitespace before paren, escaped quotes/backslashes, and stray braces", () => {
    const source = `
      }
      void *preet_audio_rt_callback(
          void *ctx
      ) {
          const char *safe = "\\"malloc(1);\\"";
          const char *path = "dir\\\\";
          const char esc = '\\'';
          (void)safe; (void)path; (void)esc;
          void *p = malloc (64);
          pthread_mutex_trylock(&g_lock);
          pthread_rwlock_wrlock(&g_rw);
          mtx_lock (&g_mtx);
          printf ("x");
          return p;
      }
    `;
    expect(scanAudioRtSource(source, RT_FILE).map((v) => [v.line, v.token, v.kind])).toEqual([
      [10, "malloc", "alloc"],
      [11, "pthread_mutex_trylock", "lock"],
      [12, "pthread_rwlock_wrlock", "lock"],
      [13, "mtx_lock", "lock"],
      [14, "printf", "log"],
    ]);
  });

  test("CLI scan covers every non-test RT source/header including crossfade", () => {
    expect(AUDIO_RT_SOURCE_FILES).toEqual(
      expect.arrayContaining([
        "packages/audio_rt/boost_limiter.c",
        "packages/audio_rt/boost_limiter.h",
        "packages/audio_rt/crossfade.c",
        "packages/audio_rt/crossfade.h",
        "packages/audio_rt/miniaudio_out.c",
        "packages/audio_rt/spsc_ring.h",
      ])
    );
  });

  test("scanAudioRtRepo passes on the real repository", async () => {
    expect(await scanAudioRtRepo(join(import.meta.dir, ".."))).toEqual([]);
  });

  test("every C RT audio source and header in packages/audio_rt passes", async () => {
    const dir = join(import.meta.dir, "..", RT_DIR);
    const entries = (await readdir(dir))
      .filter((name) => /\.(?:c|h)$/.test(name) && !name.startsWith("test_"))
      .sort();

    expect(entries).toEqual(
      expect.arrayContaining([
        "boost_limiter.c",
        "boost_limiter.h",
        "crossfade.c",
        "crossfade.h",
        "miniaudio_out.c",
        "spsc_ring.h",
      ])
    );
    for (const relative of AUDIO_RT_SOURCE_FILES) {
      expect(entries).toContain(relative.slice(RT_DIR.length + 1));
    }

    const violations: AudioRtViolation[] = [];
    for (const name of entries) {
      const relative = `${RT_DIR}/${name}`;
      const source = await readFile(join(dir, name), "utf8");
      violations.push(...scanAudioRtSource(source, relative));
    }
    expect(violations).toEqual([]);
  });
});

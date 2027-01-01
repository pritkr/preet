#!/usr/bin/env bun
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export const AUDIO_RT_SOURCE_FILES = [
  "packages/audio_rt/boost_limiter.c",
  "packages/audio_rt/boost_limiter.h",
  "packages/audio_rt/crossfade.c",
  "packages/audio_rt/crossfade.h",
  "packages/audio_rt/miniaudio_out.c",
  "packages/audio_rt/spsc_ring.h",
] as const;

export type AudioRtViolationKind = "alloc" | "lock" | "log" | "io" | "ipc";

export interface AudioRtViolation {
  file: string;
  line: number;
  token: string;
  kind: AudioRtViolationKind;
}

interface SourceSpan {
  name: string;
  start: number;
  end: number;
}

const RT_FUNCTION_NAME = /(?:^|_)(?:process|rt_callback)(?:_|$)/;

export function isAudioRtFunctionName(name: string): boolean {
  return RT_FUNCTION_NAME.test(name);
}

/*
 * Replace comments, string literals and char literals with spaces while keeping
 * every newline (and therefore every byte offset / line number) intact.
 */
export function stripCCommentsAndStrings(text: string): string {
  const out = text.split("");
  let state: "code" | "line_comment" | "block_comment" | "string" | "char" = "code";
  let escaped = false;
  const blank = (index: number): void => {
    if (out[index] !== "\n") out[index] = " ";
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = i + 1 < text.length ? text[i + 1] : "";

    if (state === "code") {
      if (ch === "/" && next === "/") {
        blank(i);
        blank(i + 1);
        state = "line_comment";
        i++;
      } else if (ch === "/" && next === "*") {
        blank(i);
        blank(i + 1);
        state = "block_comment";
        i++;
      } else if (ch === '"') {
        blank(i);
        state = "string";
        escaped = false;
      } else if (ch === "'") {
        blank(i);
        state = "char";
        escaped = false;
      }
      continue;
    }

    if (state === "line_comment") {
      if (ch === "\n") {
        state = "code";
      } else {
        blank(i);
      }
      continue;
    }

    if (state === "block_comment") {
      if (ch === "*" && next === "/") {
        blank(i);
        blank(i + 1);
        state = "code";
        i++;
      } else {
        blank(i);
      }
      continue;
    }

    // string or char literal
    const quote = state === "string" ? '"' : "'";
    if (escaped) {
      blank(i);
      escaped = false;
    } else if (ch === "\\") {
      blank(i);
      escaped = true;
    } else if (ch === quote) {
      blank(i);
      state = "code";
    } else {
      blank(i);
    }
  }

  return out.join("");
}

function precedingFunctionName(code: string, braceIndex: number): string | null {
  let cursor = braceIndex - 1;
  while (cursor >= 0 && /\s/.test(code[cursor])) cursor--;
  if (cursor < 0 || code[cursor] !== ")") return null;

  let balance = 0;
  let parenStart = -1;
  for (let i = cursor; i >= 0; i--) {
    if (code[i] === ")") {
      balance++;
    } else if (code[i] === "(") {
      balance--;
      if (balance === 0) {
        parenStart = i;
        break;
      }
    }
  }
  if (parenStart < 0) return null;

  let end = parenStart - 1;
  while (end >= 0 && /\s/.test(code[end])) end--;
  let start = end;
  while (start >= 0 && /[A-Za-z0-9_]/.test(code[start])) start--;
  const name = code.slice(start + 1, end + 1);
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : null;
}

function findFunctionSpans(code: string): SourceSpan[] {
  const spans: SourceSpan[] = [];
  let depth = 0;
  let openIndex = -1;
  let openName = "";

  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    if (ch === "{") {
      if (depth === 0) {
        const name = precedingFunctionName(code, i);
        if (name) {
          openIndex = i;
          openName = name;
        } else {
          openIndex = -1;
          openName = "";
        }
      }
      depth++;
    } else if (ch === "}") {
      if (depth === 0) continue; // unbalanced stray brace, stay tolerant
      depth--;
      if (depth === 0 && openIndex >= 0) {
        spans.push({ name: openName, start: openIndex, end: i });
        openIndex = -1;
        openName = "";
      }
    }
  }

  return spans;
}

function lineNumberAt(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i++) {
    if (text[i] === "\n") line++;
  }
  return line;
}

interface Candidate {
  offset: number;
  token: string;
  kind: AudioRtViolationKind;
}

const ALLOC_CALL = /\b(malloc|calloc|realloc|free)\s*\(/g;
const LOG_CALL = /\b(printf|fprintf|puts|syslog)\s*\(/g;
const IPC_CALL = /\b(send|recv)\s*\(/g;
const IO_CALL = /\b(fopen|open)\s*\(/g;
const PTHREAD_LOCK = /\bpthread_(?:mutex|rwlock)_[A-Za-z0-9_]*/g;
const MTX_LOCK = /\bmtx_lock\s*\(/g;

/*
 * Scan a C source translation unit on the audio real-time path.
 *
 * - Allocations are flagged only inside RT function bodies (*_process* and
 *   *_rt_callback*), so setup/teardown helpers such as preet_limiter_create
 *   may allocate safely.
 * - Locking, logging, IO and IPC calls are flagged anywhere in the stripped
 *   source, because a helper invoked from the RT thread must stay lock/log/IO
 *   free too.
 */
export function scanAudioRtSource(text: string, filePath: string): AudioRtViolation[] {
  const code = stripCCommentsAndStrings(text);
  const spans = findFunctionSpans(code);
  const rtSpans = spans.filter((span) => isAudioRtFunctionName(span.name));
  const candidates: Candidate[] = [];

  const collect = (pattern: RegExp, kind: AudioRtViolationKind, onlyInRt: boolean): void => {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(code)) !== null) {
      const offset = match.index;
      if (onlyInRt && !rtSpans.some((span) => offset > span.start && offset < span.end)) {
        continue;
      }
      const token = (match[1] ?? match[0]).replace(/\s*\($/, "").trim();
      candidates.push({ offset, token, kind });
    }
  };

  collect(ALLOC_CALL, "alloc", true);
  collect(LOG_CALL, "log", false);
  collect(IPC_CALL, "ipc", false);
  collect(IO_CALL, "io", false);
  collect(PTHREAD_LOCK, "lock", false);
  collect(MTX_LOCK, "lock", false);

  candidates.sort((a, b) => a.offset - b.offset || a.token.localeCompare(b.token));
  return candidates.map((candidate) => ({
    file: filePath,
    line: lineNumberAt(text, candidate.offset),
    token: candidate.token,
    kind: candidate.kind,
  }));
}

export async function scanAudioRtRepo(rootDir: string): Promise<AudioRtViolation[]> {
  const violations: AudioRtViolation[] = [];
  for (const relative of AUDIO_RT_SOURCE_FILES) {
    const filePath = join(rootDir, relative);
    const text = await readFile(filePath, "utf8");
    violations.push(...scanAudioRtSource(text, relative));
  }
  return violations;
}

if (import.meta.main) {
  const violations = await scanAudioRtRepo(process.argv[2] ?? ".");
  if (violations.length === 0) {
    console.log("audio_rt ok: RT sources contain no alloc/lock/log/IO/IPC violations");
  } else {
    for (const violation of violations) {
      console.error(`${violation.file}:${violation.line}: ${violation.kind} violation "${violation.token}"`);
    }
    process.exit(1);
  }
}

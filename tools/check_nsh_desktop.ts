#!/usr/bin/env bun
import { readdir, readFile } from "node:fs/promises";
import { extname, join, relative } from "node:path";

/** N40-excluded integration tokens that must never appear in the NSH desktop surface. */
export const EXCLUDED_TOKENS = [
  "lit_chars",
  "listenbrainz",
  "last.fm",
  "lastfm",
  "discord_rpc",
  "discord-rpc",
] as const;

export interface NshDesktopCheckResult {
  readonly ok: boolean;
  readonly errors: string[];
}

const TSCONFIG_REL = "clients/nsh_desktop/tsconfig.json";
const EXPECTED_EXTENDS = "./.nsh/tsconfig.json";
const NATIVE_APP_REL = "clients/nsh_desktop/NativeApp.tsx";
const NATIVE_SRC_REL = "clients/nsh_desktop/src/native";

// #RGB / #RRGGBB / #RRGGBBAA only, not embedded in a longer identifier or hex run.
const RAW_HEX_SOURCE = String.raw`(?<![0-9A-Za-z_])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})(?![0-9A-Za-z_])`;

/** Blanks out \/\/ line comments and block comments while preserving line numbers and string contents. */
export function stripComments(text: string): string {
  const out = text.split("");
  let i = 0;
  let blockDepth = 0;
  let quote: string | null = null;
  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];
    if (blockDepth > 0) {
      if (ch === "/" && next === "*") {
        blockDepth++;
        out[i] = " ";
        out[i + 1] = " ";
        i += 2;
        continue;
      }
      if (ch === "*" && next === "/") {
        blockDepth--;
        out[i] = " ";
        out[i + 1] = " ";
        i += 2;
        continue;
      }
      if (ch !== "\n" && ch !== "\r") out[i] = " ";
      i++;
      continue;
    }
    if (quote !== null) {
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      i++;
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") {
        out[i] = " ";
        i++;
      }
      continue;
    }
    if (ch === "/" && next === "*") {
      blockDepth = 1;
      out[i] = " ";
      out[i + 1] = " ";
      i += 2;
      continue;
    }
    i++;
  }
  return out.join("");
}

function lineAt(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) {
    if (text[i] === "\n") line++;
  }
  return line;
}

/** Returns the index just past the balanced closing brace pair, or -1. */
function skipBalanced(text: string, openIndex: number, open: string, close: string): number {
  let depth = 0;
  for (let i = openIndex; i < text.length; i++) {
    const ch = text[i];
    if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

/** Scans from the end of a JSX tag name to its closing `>`, ignoring `>` inside {...} and strings. */
function tagEnd(text: string, start: number): number {
  let braceDepth = 0;
  let quote: string | null = null;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (quote !== null) {
      if (ch === "\\") {
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "{") braceDepth++;
    else if (ch === "}") braceDepth = Math.max(0, braceDepth - 1);
    else if (ch === ">" && braceDepth === 0) return i;
  }
  return -1;
}

/** Parses JSON with line/block comments and trailing commas tolerated (tsconfig style). */
function parseLooseJson(text: string): unknown {
  const noComments = stripComments(text);
  const noTrailing = noComments.replace(/,(?=\s*[}\]])/g, "");
  return JSON.parse(noTrailing);
}

function scanNshDesktopSource(relPath: string, raw: string, errors: string[]): void {
  const code = stripComments(raw);

  // 2. macos={{ ... windowDrag }} is wrong; must be desktop={{ windowDrag: ... }}
  const macosPattern = /macos=\{\{/g;
  for (const match of code.matchAll(macosPattern)) {
    const open = match.index ?? 0;
    const end = skipBalanced(code, open + "macos=".length, "{", "}");
    const body = end === -1 ? code.slice(open) : code.slice(open, end);
    if (/\bwindowDrag\b/.test(body)) {
      errors.push(`${relPath}:${lineAt(code, open)}: windowDrag must be set on desktop={{ ... }}, not macos={{ ... }}`);
    }
  }

  // 3. Component prop typos.
  const tagPattern = /<(ContextMenu|Command)(?=[\s/>])/g;
  for (const match of code.matchAll(tagPattern)) {
    const tagName = match[1];
    const start = (match.index ?? 0) + match[0].length;
    const end = tagEnd(code, start);
    const props = end === -1 ? code.slice(start) : code.slice(start, end);
    if (tagName === "ContextMenu" && /(?:^|[\s{])contentStyle\s*=/.test(props)) {
      errors.push(`${relPath}:${lineAt(code, match.index ?? 0)}: <ContextMenu> must not use contentStyle=`);
    }
    if (tagName === "Command" && /(?:^|[\s{])searchPlaceholder\s*=/.test(props)) {
      errors.push(`${relPath}:${lineAt(code, match.index ?? 0)}: <Command> must not use searchPlaceholder=`);
    }
  }
  for (const match of code.matchAll(/\btestId\b/g)) {
    errors.push(`${relPath}:${lineAt(code, match.index ?? 0)}: testId typo; use testID`);
  }

  // 4. Raw hex color literals.
  const hexPattern = new RegExp(RAW_HEX_SOURCE, "g");
  for (const match of code.matchAll(hexPattern)) {
    errors.push(`${relPath}:${lineAt(code, match.index ?? 0)}: raw hex color literal ${match[0]}`);
  }

  // 5. lit_chars / N40 excluded tokens.
  const lower = code.toLowerCase();
  for (const token of EXCLUDED_TOKENS) {
    let from = 0;
    for (;;) {
      const index = lower.indexOf(token, from);
      if (index === -1) break;
      errors.push(`${relPath}:${lineAt(code, index)}: forbidden token "${token}"`);
      from = index + token.length;
    }
  }
}

async function collectNativeFiles(rootDir: string): Promise<string[]> {
  const files: string[] = [];
  async function walk(dir: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(path);
        continue;
      }
      if (!entry.isFile()) continue;
      const ext = extname(entry.name);
      if (ext !== ".ts" && ext !== ".tsx") continue;
      if (/\.test\.tsx?$/.test(entry.name)) continue;
      files.push(path);
    }
  }
  await walk(join(rootDir, NATIVE_SRC_REL));
  files.sort();
  return files;
}

export async function checkNshDesktop(rootDir = "."): Promise<NshDesktopCheckResult> {
  const errors: string[] = [];

  // 1. tsconfig.json must extend ./.nsh/tsconfig.json
  try {
    const tsconfigPath = join(rootDir, TSCONFIG_REL);
    const parsed = parseLooseJson(await readFile(tsconfigPath, "utf8")) as { extends?: unknown };
    const extendsValue = parsed?.extends;
    const extendsOk =
      extendsValue === EXPECTED_EXTENDS ||
      (Array.isArray(extendsValue) && extendsValue.includes(EXPECTED_EXTENDS));
    if (!extendsOk) {
      errors.push(`${TSCONFIG_REL}: extends must be "${EXPECTED_EXTENDS}"`);
    }
  } catch (error) {
    errors.push(`${TSCONFIG_REL}: unable to read/parse (${error instanceof Error ? error.message : String(error)})`);
  }

  // Source scans: NativeApp.tsx + src/native/**/*.{ts,tsx} (excluding *.test.ts*).
  const sources: Array<{ rel: string; path: string }> = [
    { rel: NATIVE_APP_REL, path: join(rootDir, NATIVE_APP_REL) },
  ];
  for (const path of await collectNativeFiles(rootDir)) {
    sources.push({ rel: relative(rootDir, path).split("\\").join("/"), path });
  }
  for (const source of sources) {
    let raw: string;
    try {
      raw = await readFile(source.path, "utf8");
    } catch {
      errors.push(`${source.rel}: file not found`);
      continue;
    }
    scanNshDesktopSource(source.rel, raw, errors);
  }

  return { ok: errors.length === 0, errors };
}

if (import.meta.main) {
  const result = await checkNshDesktop(process.argv[2] ?? ".");
  if (result.ok) {
    console.log("ok: nsh desktop guard passed");
  } else {
    for (const error of result.errors) console.error(error);
    process.exit(1);
  }
}

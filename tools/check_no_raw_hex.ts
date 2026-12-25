#!/usr/bin/env bun
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

/** UI screens/controls that must reference semantic tokens only (zero raw color literals). */
export const RAW_HEX_FILES = [
  "clients/nsh_bridge/src/ui_shell.rs",
  "clients/nsh_bridge/src/p3_screens.rs",
  "clients/blood_ui/ui/src/components.blood",
  "clients/blood_ui/ui/src/p3_screens.blood",
] as const;

export const NATIVE_UI_DIR = "clients/nsh_desktop/src/native";

export interface RawHexViolation {
  file: string;
  line: number;
  literal: string;
}

// #RGB / #RRGGBB / #RRGGBBAA only, not embedded in a longer identifier or hex run.
const RAW_HEX_SOURCE = String.raw`(?<![0-9A-Za-z_])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})(?![0-9A-Za-z_])`;

/** Replaces line comments (`//`, `///`, `//!`) and nested block comments with spaces, preserving line numbers. */
export function stripComments(text: string): string {
  const out = text.split("");
  let i = 0;
  let blockDepth = 0;
  let inString = false;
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
    if (inString) {
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (ch === '"') inString = false;
      i++;
      continue;
    }
    if (ch === '"') {
      inString = true;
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

function findMatchingBrace(text: string, openIndex: number): number {
  let depth = 0;
  let inString = false;
  for (let i = openIndex; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === "\\") {
        i++;
        continue;
      }
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function blankRange(chars: string[], start: number, end: number): void {
  for (let i = start; i < end; i++) {
    if (chars[i] !== "\n" && chars[i] !== "\r") chars[i] = " ";
  }
}

/**
 * Blanks out Rust `#[cfg(test)] mod tests { ... }` / `mod tests { ... }` blocks.
 * Input is expected to be comment-stripped already; line numbers stay intact.
 */
export function stripTestSections(text: string, filePath: string): string {
  if (!filePath.endsWith(".rs")) return text;
  const chars = text.split("");
  const cfgTest = /#\[cfg\(test\)\]/g;
  let match: RegExpExecArray | null;
  while ((match = cfgTest.exec(text)) !== null) {
    const open = text.indexOf("{", match.index + match[0].length);
    if (open === -1) break;
    const between = text.slice(match.index + match[0].length, open);
    if (!/\bmod\s+[A-Za-z_][A-Za-z0-9_]*\s*$/.test(between)) continue;
    const close = findMatchingBrace(text, open);
    const end = close === -1 ? text.length : close + 1;
    blankRange(chars, match.index, end);
    cfgTest.lastIndex = end;
  }
  const modTests = /\bmod\s+tests\s*\{/g;
  while ((match = modTests.exec(text)) !== null) {
    const open = text.indexOf("{", match.index);
    if (open === -1) break;
    const close = findMatchingBrace(text, open);
    const end = close === -1 ? text.length : close + 1;
    blankRange(chars, match.index, end);
    modTests.lastIndex = end;
  }
  return chars.join("");
}

/**
 * Reports raw #RGB / #RRGGBB / #RRGGBBAA color literals in UI screens/controls.
 * Comments and Rust test modules are ignored.
 */
export function scanNoRawHex(text: string, filePath: string): RawHexViolation[] {
  const code = stripTestSections(stripComments(text), filePath);
  const pattern = new RegExp(RAW_HEX_SOURCE, "g");
  const violations: RawHexViolation[] = [];
  for (const [index, line] of code.split(/\r?\n/).entries()) {
    for (const match of line.matchAll(pattern)) {
      violations.push({ file: filePath, line: index + 1, literal: match[0] });
    }
  }
  return violations;
}

/** Discovers non-test `.ts`/`.tsx` files under `NATIVE_UI_DIR`, skipping `.nsh/` and `*.test.*`. */
export async function listNativeUiFiles(rootDir: string): Promise<string[]> {
  const results: string[] = [];
  async function walk(relativeDir: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(join(rootDir, relativeDir), { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT" && relativeDir === NATIVE_UI_DIR) {
        return;
      }
      throw error;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (entry.name === ".nsh") continue;
        await walk(join(relativeDir, entry.name));
      } else if (
        entry.isFile() &&
        (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) &&
        !entry.name.includes(".test.")
      ) {
        results.push(join(relativeDir, entry.name));
      }
    }
  }
  await walk(NATIVE_UI_DIR);
  results.sort();
  return results;
}

export async function scanRepo(rootDir: string): Promise<RawHexViolation[]> {
  const violations: RawHexViolation[] = [];
  const files = [...RAW_HEX_FILES, ...(await listNativeUiFiles(rootDir))];
  for (const relative of files) {
    const path = join(rootDir, relative);
    violations.push(...scanNoRawHex(await readFile(path, "utf8"), path));
  }
  return violations;
}

if (import.meta.main) {
  const rootDir = process.argv[2] ?? ".";
  try {
    const violations = await scanRepo(rootDir);
    if (violations.length === 0) {
      console.log("ok: no raw hex color literals in UI screens/controls");
    } else {
      for (const violation of violations) {
        console.error(`${violation.file}:${violation.line}: raw hex ${violation.literal}`);
      }
      process.exit(1);
    }
  } catch (error) {
    console.error(`raw hex check failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

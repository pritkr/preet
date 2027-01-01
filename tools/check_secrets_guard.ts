#!/usr/bin/env bun
import { readdir, readFile } from "node:fs/promises";
import { extname, join } from "node:path";

export const SECRET_KINDS = ["private_key", "google_api_key", "github_token"] as const;
export type SecretKind = (typeof SECRET_KINDS)[number];

export const SOURCE_EXTENSIONS = new Set([".blood", ".rs", ".kt", ".c", ".h", ".ts", ".tsx", ".json"]);
export const IGNORED_DIRS = new Set(["target", ".git", "node_modules", ".blood"]);
export const SOURCE_ROOTS = ["apps", "clients", "packages", "platform", "config"];

const PATTERNS: Record<SecretKind, RegExp> = {
  private_key: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  google_api_key: /AIza[0-9A-Za-z_-]{35}/,
  github_token: /gh[pousr]_[0-9A-Za-z]{36}/,
};

export interface SecretMatch { file: string; line: number; kind: SecretKind }

export function scanSecrets(text: string, filePath: string): SecretMatch[] {
  const matches: SecretMatch[] = [];
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    for (const kind of SECRET_KINDS) {
      if (PATTERNS[kind].test(line)) matches.push({ file: filePath, line: index + 1, kind });
    }
  }
  return matches;
}

async function walk(dir: string, files: string[]): Promise<void> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!IGNORED_DIRS.has(entry.name)) await walk(path, files);
    } else if (entry.isFile() && SOURCE_EXTENSIONS.has(extname(entry.name))) {
      files.push(path);
    }
  }
}

export async function scanRepo(rootDir: string): Promise<SecretMatch[]> {
  const matches: SecretMatch[] = [];
  const files: string[] = [];
  for (const root of SOURCE_ROOTS) await walk(join(rootDir, root), files);
  files.sort();
  for (const file of files) matches.push(...scanSecrets(await readFile(file, "utf8"), file));
  return matches;
}

if (import.meta.main) {
  const matches = await scanRepo(process.argv[2] ?? ".");
  if (matches.length === 0) {
    console.log("secrets guard ok: no committed secrets found");
  } else {
    for (const match of matches) console.error(`${match.file}:${match.line}: ${match.kind}`);
    process.exit(1);
  }
}

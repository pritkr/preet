#!/usr/bin/env bun
import { readdir, readFile } from "node:fs/promises";
import { extname, join } from "node:path";

export const EXCLUDED_TOKENS = ["listenbrainz", "last.fm", "lastfm", "discord_rpc", "discord-rpc"] as const;
const SOURCE_EXTENSIONS = new Set([".blood", ".rs", ".kt", ".c", ".h"]);
const IGNORED_DIRS = new Set(["target", ".git", "node_modules"]);
const SOURCE_ROOTS = ["apps", "clients", "packages", "platform"];
export interface ExcludedMatch { file: string; line: number; token: string }

export function scanTextForExcluded(text: string, filePath: string): ExcludedMatch[] {
  const matches: ExcludedMatch[] = [];
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    const lower = line.toLowerCase();
    const token = EXCLUDED_TOKENS.find((candidate) => lower.includes(candidate));
    if (token) matches.push({ file: filePath, line: index + 1, token });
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

export async function scanRepo(rootDir: string): Promise<ExcludedMatch[]> {
  const matches: ExcludedMatch[] = [];
  const workspace = join(rootDir, "workspace.blood");
  try {
    matches.push(...scanTextForExcluded(await readFile(workspace, "utf8"), workspace));
  } catch {}
  const files: string[] = [];
  for (const root of SOURCE_ROOTS) await walk(join(rootDir, root), files);
  for (const file of files) matches.push(...scanTextForExcluded(await readFile(file, "utf8"), file));
  return matches;
}

if (import.meta.main) {
  const matches = await scanRepo(process.argv[2] ?? ".");
  if (matches.length === 0) {
    console.log("N40 ok: no excluded integration tokens found");
  } else {
    for (const match of matches) console.error(`${match.file}:${match.line}: excluded token "${match.token}"`);
    process.exit(1);
  }
}

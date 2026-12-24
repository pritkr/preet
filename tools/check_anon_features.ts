#!/usr/bin/env bun
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export const ANON_FEATURE_FILES = [
  "packages/core/features/src/sponsorblock.blood",
  "packages/core/features/src/ryd.blood",
] as const;

export const AUTH_MARKERS = [
  "SAPISID",
  "SAPISIDHASH",
  "Authorization",
  "Cookie:",
  "X-Goog-AuthUser",
  "X-Goog-PageId",
  "Bearer ",
  "po_token",
] as const;

export const EXCLUDED_MARKERS = [
  "listenbrainz",
  "last.fm",
  "lastfm",
  "discord_rpc",
  "discord-rpc",
] as const;

export type AnonMarkerKind = "auth" | "excluded";

export interface AnonFeatureViolation {
  file: string;
  line: number;
  marker: string;
  kind: AnonMarkerKind;
}

interface MarkerSpec {
  text: string;
  needle: string;
  kind: AnonMarkerKind;
}

const MARKERS: readonly MarkerSpec[] = [
  ...AUTH_MARKERS.map((text) => ({ text, needle: text.toLowerCase(), kind: "auth" as const })),
  ...EXCLUDED_MARKERS.map((text) => ({ text, needle: text.toLowerCase(), kind: "excluded" as const })),
];

/**
 * Invariant N30: anonymous SponsorBlock/RYD feature sources must not reference
 * account auth, cookies, Po tokens, or N40 excluded integrations.
 */
export function scanAnonFeatureSource(text: string, filePath: string): AnonFeatureViolation[] {
  const violations: AnonFeatureViolation[] = [];
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    const lower = line.toLowerCase();
    for (const marker of MARKERS) {
      if (lower.includes(marker.needle)) {
        violations.push({ file: filePath, line: index + 1, marker: marker.text, kind: marker.kind });
      }
    }
  }
  return violations;
}

export async function scanAnonFeatureFiles(rootDir: string): Promise<AnonFeatureViolation[]> {
  const violations: AnonFeatureViolation[] = [];
  for (const relative of ANON_FEATURE_FILES) {
    const path = join(rootDir, relative);
    violations.push(...scanAnonFeatureSource(await readFile(path, "utf8"), path));
  }
  return violations;
}

if (import.meta.main) {
  const rootDir = process.argv[2] ?? ".";
  try {
    const violations = await scanAnonFeatureFiles(rootDir);
    if (violations.length === 0) {
      console.log("N30 ok: no auth/cookie or excluded markers in anonymous feature sources");
    } else {
      for (const violation of violations) {
        console.error(
          `${violation.file}:${violation.line}: ${violation.kind} marker "${violation.marker}"`,
        );
      }
      process.exit(1);
    }
  } catch (error) {
    console.error(`N30 check failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

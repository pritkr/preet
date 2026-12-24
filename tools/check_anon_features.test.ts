import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import {
  ANON_FEATURE_FILES,
  AUTH_MARKERS,
  EXCLUDED_MARKERS,
  scanAnonFeatureFiles,
  scanAnonFeatureSource,
} from "./check_anon_features";

const REPO_ROOT = resolve(import.meta.dir, "..");

describe("N30 anonymous feature source guard", () => {
  test("clean source has no violations", () => {
    const text = [
      "namespace preet_features;",
      "pub fn parse_ryd_json(payload: str) -> VoteEstimate {",
      "    // anonymous public endpoint only",
      "}",
    ].join("\n");
    expect(scanAnonFeatureSource(text, "packages/core/features/src/ryd.blood")).toEqual([]);
  });

  test("detects every auth/cookie marker case-insensitively with line numbers", () => {
    for (const marker of AUTH_MARKERS) {
      const text = `// clean line\nconst leak = "${marker.toUpperCase()}";`;
      const violations = scanAnonFeatureSource(text, "x.blood");
      expect(violations).toContainEqual({
        file: "x.blood",
        line: 2,
        marker,
        kind: "auth",
      });
    }
  });

  test("detects every N40 excluded token", () => {
    for (const marker of EXCLUDED_MARKERS) {
      const text = `// ${marker.toLowerCase()} integration`;
      const violations = scanAnonFeatureSource(text, "x.blood");
      expect(violations).toEqual([
        { file: "x.blood", line: 1, marker, kind: "excluded" },
      ]);
    }
  });

  test("markers match substrings within a line", () => {
    expect(scanAnonFeatureSource('header += "Cookie: SAPISID=redacted"', "x.blood")).toEqual([
      { file: "x.blood", line: 1, marker: "SAPISID", kind: "auth" },
      { file: "x.blood", line: 1, marker: "Cookie:", kind: "auth" },
    ]);
  });

  test("real repository anonymous feature sources pass N30", async () => {
    const violations = await scanAnonFeatureFiles(REPO_ROOT);
    expect(violations).toEqual([]);
    for (const relative of ANON_FEATURE_FILES) {
      expect(violations.some((violation) => violation.file.endsWith(relative))).toBe(false);
    }
  });
});

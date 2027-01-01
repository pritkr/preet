#!/usr/bin/env bun
/**
 * Shared Blood-to-NSH Token Alignment Checker.
 *
 * Builds `apps/preet_ui` once, then runs it with `--theme <t> --mode <m> --json`
 * for all 8 canonical theme × polarity pairs and compares against NSH Desktop's
 * `resolveTheme()` + `LAYOUT` metrics.
 *
 * Exits 0 when every pair is 100% aligned, or 1 when drift is detected.
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  CANONICAL_THEME_IDS,
  POLARITY_MODES,
  PREET_LAYOUT_METRICS,
  compareBloodAndNshTokens,
  parseBloodTokenSnapshot,
  type TokenDiff,
} from "../clients/nsh_desktop/src/shared_tokens";
import {
  LAYOUT,
  findThemeById,
  resolveTheme,
  type CanonicalThemeId,
  type ResolvedPolarity,
} from "../clients/nsh_desktop/src/themes";

const REPO_ROOT = resolve(import.meta.dir, "..");
const PREET_UI_BUILD_TIMEOUT_MS = 120_000;
const PREET_UI_RUN_TIMEOUT_MS = 15_000;

interface CheckRow {
  theme: CanonicalThemeId;
  mode: ResolvedPolarity;
  palette: string;
  diffs: TokenDiff[];
  error?: string;
}

interface CommandResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  timedOut: boolean;
}

function runCommand(cmd: string[], timeoutMs: number): CommandResult {
  const proc = Bun.spawnSync(cmd, {
    cwd: REPO_ROOT,
    timeout: timeoutMs,
  });
  return {
    stdout: new TextDecoder().decode(proc.stdout).trim(),
    stderr: new TextDecoder().decode(proc.stderr).trim(),
    exitCode: proc.exitCode ?? -1,
    timedOut: proc.signalCode !== null && proc.exitCode === null,
  };
}

function buildPreetUiBinary(outDir: string): {
  binPath: string;
  error?: string;
} {
  const binPath = join(
    outDir,
    process.platform === "win32" ? "preet_ui.exe" : "preet_ui",
  );
  const res = runCommand(
    ["blood", "build", "apps/preet_ui", "-o", binPath],
    PREET_UI_BUILD_TIMEOUT_MS,
  );
  if (res.timedOut) {
    return {
      binPath,
      error: `blood build timed out after ${PREET_UI_BUILD_TIMEOUT_MS}ms`,
    };
  }
  if (res.exitCode !== 0) {
    return {
      binPath,
      error: `blood build exit ${res.exitCode}: ${res.stderr || res.stdout}`,
    };
  }
  return { binPath };
}

function runBloodSnapshot(
  binPath: string,
  theme: CanonicalThemeId,
  mode: ResolvedPolarity,
): CommandResult {
  return runCommand(
    [binPath, "--theme", theme, "--mode", mode, "--json"],
    PREET_UI_RUN_TIMEOUT_MS,
  );
}

function checkLayoutConstants(): TokenDiff[] {
  const pairs: Array<[string, number, number]> = [
    ["LAYOUT.sidebarWidthDp", PREET_LAYOUT_METRICS.sidebarExpandedDp, LAYOUT.sidebarWidthDp],
    ["LAYOUT.sidebarRailWidthDp", PREET_LAYOUT_METRICS.sidebarRailDp, LAYOUT.sidebarRailWidthDp],
    ["LAYOUT.dockHeightDp", PREET_LAYOUT_METRICS.dockHeightDp, LAYOUT.dockHeightDp],
    ["LAYOUT.dockRadiusDp", PREET_LAYOUT_METRICS.dockRadiusDp, LAYOUT.dockRadiusDp],
    ["LAYOUT.updatePillWidthDp", PREET_LAYOUT_METRICS.updateSlotWidthDp, LAYOUT.updatePillWidthDp],
    ["LAYOUT.updatePillHeightDp", PREET_LAYOUT_METRICS.updateSlotHeightDp, LAYOUT.updatePillHeightDp],
    ["LAYOUT.nowPlayingArtworkPct", PREET_LAYOUT_METRICS.nowPlayingSplitLeft, LAYOUT.nowPlayingArtworkPct],
    ["LAYOUT.nowPlayingLyricsPct", PREET_LAYOUT_METRICS.nowPlayingSplitRight, LAYOUT.nowPlayingLyricsPct],
  ];
  const diffs: TokenDiff[] = [];
  for (const [field, shared, nsh] of pairs) {
    if (shared !== nsh) {
      diffs.push({ field, blood: String(shared), nsh: String(nsh) });
    }
  }
  return diffs;
}

function pad(str: string, width: number): string {
  return str.length >= width ? str : str + " ".repeat(width - str.length);
}

function main(): number {
  const rows: CheckRow[] = [];
  const tempDir = mkdtempSync(join(tmpdir(), "preet-shared-tokens-"));

  try {
    const build = buildPreetUiBinary(tempDir);
    if (build.error) {
      for (const themeId of CANONICAL_THEME_IDS) {
        for (const mode of POLARITY_MODES) {
          rows.push({
            theme: themeId,
            mode,
            palette: "?",
            diffs: [],
            error: build.error,
          });
        }
      }
    } else {
      for (const themeId of CANONICAL_THEME_IDS) {
        for (const mode of POLARITY_MODES) {
          const res = runBloodSnapshot(build.binPath, themeId, mode);
          if (res.timedOut) {
            rows.push({
              theme: themeId,
              mode,
              palette: "?",
              diffs: [],
              error: `apps/preet_ui timed out after ${PREET_UI_RUN_TIMEOUT_MS}ms`,
            });
            continue;
          }
          if (res.exitCode !== 0) {
            rows.push({
              theme: themeId,
              mode,
              palette: "?",
              diffs: [],
              error: `apps/preet_ui exit ${res.exitCode}: ${res.stderr || res.stdout}`,
            });
            continue;
          }
          const snapshot = parseBloodTokenSnapshot(res.stdout);
          if (!snapshot) {
            rows.push({
              theme: themeId,
              mode,
              palette: "?",
              diffs: [],
              error: `invalid JSON snapshot from apps/preet_ui`,
            });
            continue;
          }

          const def = findThemeById(themeId);
          const nsh = resolveTheme({
            themeId,
            appearanceMode: mode,
            systemPolarity: mode,
            customizer: def.preset,
            artworkPaletteId: null,
            preferredRenderTier: "TierA:KawarpMesh",
            opaqueFallback: false,
            reducedMotion: false,
          });

          const diffs = compareBloodAndNshTokens(snapshot, nsh);
          rows.push({ theme: themeId, mode, palette: snapshot.palette, diffs });
        }
      }
    }
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }

  const layoutDiffs = checkLayoutConstants();
  let totalDiffs = layoutDiffs.length;
  let totalErrors = 0;

  console.log("Preet Blood <-> NSH Token Alignment");
  console.log("=".repeat(78));
  console.log(
    `${pad("THEME", 10)} ${pad("MODE", 6)} ${pad("PALETTE", 12)} ${pad("STATUS", 8)} DETAILS`,
  );
  console.log("-".repeat(78));

  for (const row of rows) {
    if (row.error) {
      totalErrors += 1;
      console.log(
        `${pad(row.theme, 10)} ${pad(row.mode, 6)} ${pad(row.palette, 12)} ${pad("ERROR", 8)} ${row.error}`,
      );
      continue;
    }
    totalDiffs += row.diffs.length;
    if (row.diffs.length === 0) {
      console.log(
        `${pad(row.theme, 10)} ${pad(row.mode, 6)} ${pad(row.palette, 12)} ${pad("MATCH", 8)} all color/glass/layout tokens aligned`,
      );
    } else {
      const summary = row.diffs.map((d) => `${d.field}(${d.blood} != ${d.nsh})`).join(", ");
      console.log(
        `${pad(row.theme, 10)} ${pad(row.mode, 6)} ${pad(row.palette, 12)} ${pad("DRIFT", 8)} ${summary}`,
      );
    }
  }

  console.log("-".repeat(78));
  if (layoutDiffs.length === 0) {
    console.log("Shared layout metrics: MATCH (all 8 geometry constants aligned)");
  } else {
    console.log(
      `Shared layout metrics: DRIFT (${layoutDiffs.map((d) => `${d.field}(${d.blood} != ${d.nsh})`).join(", ")})`,
    );
  }
  console.log(
    `Summary: ${rows.length - rows.filter((r) => r.diffs.length > 0 || r.error).length}/${rows.length} pairs exact match, ${totalDiffs} drift(s), ${totalErrors} error(s).`,
  );

  return totalDiffs === 0 && totalErrors === 0 ? 0 : 1;
}

process.exit(main());

#!/usr/bin/env bun
/**
 * Shared Blood-to-NSH Token Alignment Checker.
 *
 * Runs `blood run apps/preet_ui -- --theme <t> --mode <m> --json` for all 8
 * canonical theme × polarity pairs and compares against NSH Desktop's
 * `resolveTheme()` + `LAYOUT` metrics.
 *
 * Exits 0 when every pair is 100% aligned, or 1 when drift is detected.
 */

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

interface CheckRow {
  theme: CanonicalThemeId;
  mode: ResolvedPolarity;
  palette: string;
  diffs: TokenDiff[];
  error?: string;
}

function runBloodSnapshot(theme: CanonicalThemeId, mode: ResolvedPolarity): {
  stdout: string;
  stderr: string;
  exitCode: number;
} {
  const proc = Bun.spawnSync([
    "blood",
    "run",
    "apps/preet_ui",
    "--",
    "--theme",
    theme,
    "--mode",
    mode,
    "--json",
  ]);
  return {
    stdout: new TextDecoder().decode(proc.stdout).trim(),
    stderr: new TextDecoder().decode(proc.stderr).trim(),
    exitCode: proc.exitCode,
  };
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

  for (const themeId of CANONICAL_THEME_IDS) {
    for (const mode of POLARITY_MODES) {
      const res = runBloodSnapshot(themeId, mode);
      if (res.exitCode !== 0) {
        rows.push({
          theme: themeId,
          mode,
          palette: "?",
          diffs: [],
          error: `blood exit ${res.exitCode}: ${res.stderr || res.stdout}`,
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

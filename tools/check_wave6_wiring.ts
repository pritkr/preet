#!/usr/bin/env bun
/**
 * Wave 1-19 wiring & contract audit for Preet.
 *
 * Static gate that verifies:
 *   - Wave 1-6 modules are wired into their production consumers (zero orphans).
 *   - All discovered Wave 1-19 sources contain zero raw hex color literals
 *     (excluding the semantic theme token definition file `themes.ts`).
 *   - All discovered Wave 1-19 sources never reference the forbidden `lit_chars` token.
 *   - Frozen Wave 6 contracts C1-C5 are present in the integrated sources.
 *   - Audited sources / package manifests do not depend on forbidden backends
 *     (zero `yt-dlp` exemptions anywhere).
 *
 * Pure static analysis: zero network, zero writes, deterministic output.
 */

import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
export interface RawHexViolation {
  readonly file: string;
  readonly line: number;
  readonly literal: string;
}

// #RGB / #RRGGBB / #RRGGBBAA only, not embedded in a longer identifier or hex run.
const RAW_HEX_SOURCE = String.raw`(?<![0-9A-Za-z_])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})(?![0-9A-Za-z_])`;

/**
 * Removes line and block comments while preserving line numbers and
 * string/template contents. Deliberately non-nested so documentation text
 * such as `tools/bridge/*` cannot swallow the rest of a file.
 */
export function stripCodeComments(text: string): string {
  const out = text.split("");
  let i = 0;
  let inBlock = false;
  let quote: string | null = null;
  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];
    if (inBlock) {
      if (ch === "*" && next === "/") {
        out[i] = " ";
        out[i + 1] = " ";
        inBlock = false;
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
      out[i] = " ";
      out[i + 1] = " ";
      inBlock = true;
      i += 2;
      continue;
    }
    i++;
  }
  return out.join("");
}

/** Reports raw hex color literals outside comments while preserving line numbers. */
export function scanRawHex(text: string, filePath: string): RawHexViolation[] {
  const code = stripCodeComments(text);
  const pattern = new RegExp(RAW_HEX_SOURCE, "g");
  const violations: RawHexViolation[] = [];
  for (const [index, line] of code.split(/\r?\n/).entries()) {
    for (const match of line.matchAll(pattern)) {
      violations.push({ file: filePath, line: index + 1, literal: match[0] });
    }
  }
  return violations;
}

export interface WaveModuleSpec {
  readonly id: string;
  readonly modulePath: string;
  readonly exportedSymbols: readonly string[];
  /** Production files that must reference the module or one of its symbols. */
  readonly consumerPaths: readonly string[];
}

/** Wave 1-6 modules that must never regress into orphans. */
export const WAVE_MODULES: readonly WaveModuleSpec[] = [
  {
    id: "os_media_session",
    modulePath: "tools/bridge/os_media_session.ts",
    exportedSymbols: ["createOsMediaSessionAdapter"],
    consumerPaths: ["tools/dev_media_bridge.ts"],
  },
  {
    id: "local_folder_scanner",
    modulePath: "tools/bridge/local_folder_scanner.ts",
    exportedSymbols: ["scanLocalFolder"],
    consumerPaths: [
      "tools/bridge/routes_local.ts",
      "tools/bridge/routes_local_folders.ts",
      "tools/dev_media_bridge.ts",
    ],
  },
  {
    id: "radio_engine",
    modulePath: "clients/nsh_desktop/src/runtime/radio_engine.ts",
    exportedSymbols: ["rankRadioCandidates", "pickNextAutoplayTrack"],
    consumerPaths: [
      "clients/nsh_desktop/src/runtime/desktop_runtime.ts",
      "clients/nsh_desktop/src/native/app_controller.ts",
    ],
  },
  {
    id: "back_handler",
    modulePath: "clients/nsh_desktop/src/native/platform/back_handler.ts",
    exportedSymbols: ["createWave3BackController"],
    consumerPaths: [
      "clients/nsh_desktop/NativeApp.tsx",
      "clients/nsh_desktop/src/native/app_controller.ts",
    ],
  },
  {
    id: "media_session",
    modulePath: "clients/nsh_desktop/src/native/platform/media_session.ts",
    exportedSymbols: ["createMediaSessionController"],
    consumerPaths: [
      "clients/nsh_desktop/src/native/app_controller.ts",
      "clients/nsh_desktop/src/runtime/desktop_runtime.ts",
    ],
  },
  {
    id: "insights_model",
    modulePath: "clients/nsh_desktop/src/native/insights/insights_model.ts",
    exportedSymbols: ["computeListeningInsights"],
    consumerPaths: [
      "clients/nsh_desktop/src/native/insights/index.ts",
      "clients/nsh_desktop/src/native/insights/ListeningInsightsView.tsx",
      "clients/nsh_desktop/NativeApp.tsx",
      "clients/nsh_desktop/src/native/app_controller.ts",
      "clients/nsh_desktop/src/native/app_overlays.tsx",
    ],
  },
] as const;

/** Files audited for raw hex, lit_chars, and forbidden dependency usage. */
export const WAVE_AUDIT_FILES: readonly string[] = [
  ...WAVE_MODULES.map((spec) => spec.modulePath),
  "clients/nsh_desktop/NativeApp.tsx",
  "clients/nsh_desktop/src/native/app_controller.ts",
  "clients/nsh_desktop/src/native/app_overlays.tsx",
  "clients/nsh_desktop/src/native/platform/back_stack.ts",
  "clients/nsh_desktop/src/native/insights/index.ts",
  "clients/nsh_desktop/src/native/insights/ListeningInsightsView.tsx",
  "clients/nsh_desktop/src/native/library/ListeningInsightsView.tsx",
  "clients/nsh_desktop/src/model/listening_insights.ts",
  "clients/nsh_desktop/src/runtime/desktop_runtime.ts",
  "clients/nsh_desktop/src/runtime/playback_controller.ts",
  "clients/nsh_desktop/src/runtime/media_service.ts",
  "clients/nsh_desktop/src/runtime/session_prefs.ts",
  "clients/nsh_desktop/src/api/lyrics.ts",
  "clients/nsh_desktop/src/api/lyrics_export.ts",
  "tools/dev_media_bridge.ts",
  "tools/bridge/routes_local.ts",
  "tools/bridge/local_library.ts",
  "tools/bridge/stream_proxy.ts",
  "tools/bridge/local_folder_scanner.ts",
  "tools/bridge/os_media_session.ts",
] as const;

export interface OrphanFinding {
  readonly moduleId: string;
  readonly modulePath: string;
  readonly reason: string;
}

export interface LitCharsFinding {
  readonly file: string;
  readonly line: number;
}

export interface ContractViolation {
  readonly contractId: string;
  readonly file: string;
  readonly missing: string;
}

export interface ForbiddenDepFinding {
  readonly file: string;
  readonly dependency: string;
}

export interface Wave6AuditResult {
  readonly ok: boolean;
  readonly orphans: OrphanFinding[];
  readonly rawHex: RawHexViolation[];
  readonly litChars: LitCharsFinding[];
  readonly contractViolations: ContractViolation[];
  readonly forbiddenDeps: ForbiddenDepFinding[];
  readonly filesScanned: string[];
}

interface ContractRequirement {
  readonly file: string;
  readonly markers: readonly string[];
}

interface ContractSpec {
  readonly id: string;
  readonly title: string;
  readonly requirements: readonly ContractRequirement[];
}

/** Frozen Wave 6 cross-worker contracts C1-C5 (see docs/neon_wave6_plan.md). */
export const WAVE6_CONTRACTS: readonly ContractSpec[] = [
  {
    id: "C1",
    title: "Bridge local library routes",
    requirements: [
      {
        file: "tools/bridge/routes_local.ts",
        markers: [
          "/local/folders",
          "/local/scan",
          "/local/tracks",
          "/local/art/",
          "/local/stream/",
          "isPathWithinRoot",
          "Content-Range",
          "206",
        ],
      },
      {
        file: "tools/dev_media_bridge.ts",
        markers: ["./bridge/routes_local", "localLibraryRouter"],
      },
    ],
  },
  {
    id: "C2",
    title: "Playback recovery metadata",
    requirements: [
      {
        file: "clients/nsh_desktop/src/runtime/playback_controller.ts",
        markers: [
          "PlaybackRecoveryHint",
          "retryable",
          "hasOfflineCopy",
          "requiresSignIn",
          "attemptsUsed",
          "maxAttempts",
          "recovery",
        ],
      },
    ],
  },
  {
    id: "C3",
    title: "Crossfade curve parity",
    requirements: [
      {
        file: "packages/audio_rt/crossfade.h",
        markers: [
          "PreetCrossfadeCurve",
          "PREET_CROSSFADE_EQUAL_POWER",
          "PREET_CROSSFADE_S_CURVE",
          "PREET_CROSSFADE_LINEAR",
          "PREET_CROSSFADE_MAX_MS",
          "preet_crossfade_eval",
        ],
      },
      {
        file: "packages/audio_rt/crossfade.c",
        markers: ["preet_crossfade_eval", "cos(", "sin(", "3.0 - 2.0"],
      },
      {
        file: "packages/core/audio_policy/src/policy.blood",
        markers: [
          "CrossfadeCurve",
          "EqualPower",
          "SCurve",
          "Linear",
          "MAX_CROSSFADE_MS",
          "12_000",
        ],
      },
      {
        file: "tools/bridge/mpv_engine.ts",
        markers: ["CrossfadeCurve", "equal_power", "s_curve", "linear"],
      },
      {
        file: "clients/nsh_desktop/src/runtime/media_service.ts",
        markers: ["CrossfadeCurve", "setCrossfadeCurve"],
      },
    ],
  },
  {
    id: "C4",
    title: "Overlay & onboarding controller signals",
    requirements: [
      {
        file: "clients/nsh_desktop/src/native/app_controller.ts",
        markers: [
          "onboardingOpen",
          "dismissOnboarding",
          "insightsOpen",
          "setInsightsOpen",
          "retryActiveTrack",
          "playActiveOfflineFallback",
        ],
      },
    ],
  },
  {
    id: "C5",
    title: "Multi-provider lyrics waterfall",
    requirements: [
      {
        file: "clients/nsh_desktop/src/api/lyrics.ts",
        markers: [
          "local_lrc",
          "lrclib",
          "ytm_timedtext",
          "betterlyrics",
          "plain",
        ],
      },
    ],
  },
] as const;

/** Forbidden third-party / proxy backends (Acquire: zero forbidden deps). */
export const FORBIDDEN_DEPS = [
  "yt-dlp",
  "rustypipe",
  "ytmapi-rs",
  "piped",
  "invidious",
] as const;

/** Directories scanned automatically so Wave 1-19 modules are covered without drift. */
export const WAVE_AUDIT_ROOTS: readonly string[] = [
  "tools/bridge",
  "clients/nsh_desktop/src",
] as const;

const IGNORED_SCAN_DIRS = new Set([".nsh", "node_modules", ".git", "target"]);

/** Semantic token definitions are allowed to declare raw hex color literals. */
export const RAW_HEX_EXEMPT_FILES: ReadonlySet<string> = new Set([
  "clients/nsh_desktop/src/themes.ts",
]);

/** Narrow per-file exemptions for opt-in privacy proxy only. Zero yt-dlp allowed anywhere. */
export const FORBIDDEN_DEP_EXEMPTIONS: Readonly<Record<string, readonly string[]>> = {
  "tools/bridge/privacy_proxy.ts": ["piped", "invidious"],
  "clients/nsh_desktop/src/model/v1_contracts.ts": ["piped", "invidious"],
  "clients/nsh_desktop/src/native/settings/settings_model.ts": ["piped", "invidious"],
  "clients/nsh_desktop/src/native/settings/SettingsSectionsPrivacy.tsx": ["piped", "invidious"],
};

/** Discovers all non-test, non-declaration `.ts`/`.tsx` files under `WAVE_AUDIT_ROOTS`. */
export async function discoverWaveAuditFiles(rootDir: string): Promise<string[]> {
  const found = new Set<string>();

  async function walk(relDir: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(join(rootDir, relDir), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (IGNORED_SCAN_DIRS.has(entry.name)) continue;
      const relPath = `${relDir}/${entry.name}`;
      if (entry.isDirectory()) {
        await walk(relPath);
      } else if (
        entry.isFile() &&
        /\.(?:ts|tsx)$/.test(entry.name) &&
        !/\.test\.(?:ts|tsx)$/.test(entry.name) &&
        !entry.name.endsWith(".d.ts")
      ) {
        found.add(relPath);
      }
    }
  }

  for (const dir of WAVE_AUDIT_ROOTS) {
    await walk(dir);
  }
  return Array.from(found).sort();
}

const MANIFEST_FILES = [
  "package.json",
  "clients/nsh_desktop/package.json",
  "clients/nsh_bridge/Cargo.toml",
] as const;

function hasWordToken(code: string, token: string): boolean {
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![0-9A-Za-z_])${escaped}(?![0-9A-Za-z_])`).test(code);
}

async function readOptional(rootDir: string, relativePath: string): Promise<string | null> {
  try {
    return await readFile(join(rootDir, relativePath), "utf8");
  } catch {
    return null;
  }
}

function lineAt(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) {
    if (text[i] === "\n") line++;
  }
  return line;
}

function declaresExport(code: string, symbol: string): boolean {
  const escaped = symbol.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const direct = new RegExp(
    `\\bexport\\s+(?:default\\s+)?(?:declare\\s+)?(?:async\\s+)?(?:function|const|let|var|class|interface|type|enum|struct|fn)\\s+${escaped}\\b`,
  );
  if (direct.test(code)) return true;
  const exportList = /\bexport\s*(?:type\s*)?\{([^}]*)\}/g;
  for (const match of code.matchAll(exportList)) {
    if (new RegExp(`\\b${escaped}\\b`).test(match[1] ?? "")) return true;
  }
  return false;
}

/** Detects Wave 1-6 modules that are missing, undeclared, or unreferenced by production consumers. */
export async function checkOrphans(
  rootDir: string,
  modules: readonly WaveModuleSpec[] = WAVE_MODULES,
): Promise<{ findings: OrphanFinding[]; scanned: string[] }> {
  const findings: OrphanFinding[] = [];
  const scanned: string[] = [];
  const codeCache = new Map<string, string | null>();

  async function codeOf(relativePath: string): Promise<string | null> {
    if (codeCache.has(relativePath)) return codeCache.get(relativePath) ?? null;
    const raw = await readOptional(rootDir, relativePath);
    const code = raw === null ? null : stripCodeComments(raw);
    codeCache.set(relativePath, code);
    return code;
  }

  for (const spec of modules) {
    scanned.push(spec.modulePath);
    const moduleCode = await codeOf(spec.modulePath);
    if (moduleCode === null) {
      findings.push({
        moduleId: spec.id,
        modulePath: spec.modulePath,
        reason: "module file missing",
      });
      continue;
    }

    const missingExports = spec.exportedSymbols.filter(
      (symbol) => !declaresExport(moduleCode, symbol),
    );
    if (missingExports.length > 0) {
      findings.push({
        moduleId: spec.id,
        modulePath: spec.modulePath,
        reason: `missing expected export(s): ${missingExports.join(", ")}`,
      });
    }

    const moduleBasename = spec.modulePath
      .slice(spec.modulePath.lastIndexOf("/") + 1)
      .replace(/\.(?:[cm]?[jt]sx?)$/, "");
    const markers = [moduleBasename, ...spec.exportedSymbols];
    let referenced = false;
    let anyConsumerExists = false;
    for (const consumerPath of spec.consumerPaths) {
      scanned.push(consumerPath);
      const consumerCode = await codeOf(consumerPath);
      if (consumerCode === null) continue;
      anyConsumerExists = true;
      if (markers.some((marker) => hasWordToken(consumerCode, marker))) {
        referenced = true;
        break;
      }
    }

    if (!anyConsumerExists) {
      findings.push({
        moduleId: spec.id,
        modulePath: spec.modulePath,
        reason: "no production consumer file exists",
      });
    } else if (!referenced) {
      findings.push({
        moduleId: spec.id,
        modulePath: spec.modulePath,
        reason: `orphan: not referenced by ${spec.consumerPaths.join(" or ")}`,
      });
    }
  }

  return { findings, scanned };
}

/** Reports any non-comment `lit_chars` reference in a source file. */
export function scanLitChars(text: string, filePath: string): LitCharsFinding[] {
  const code = stripCodeComments(text);
  const findings: LitCharsFinding[] = [];
  const pattern = /\blit_chars\b/g;
  for (const match of code.matchAll(pattern)) {
    findings.push({ file: filePath, line: lineAt(code, match.index ?? 0) });
  }
  return findings;
}

/** Checks the frozen C1-C5 contract markers against comment-stripped sources. */
export async function checkContracts(
  rootDir: string,
  contracts: readonly ContractSpec[] = WAVE6_CONTRACTS,
): Promise<{ violations: ContractViolation[]; scanned: string[] }> {
  const violations: ContractViolation[] = [];
  const scanned: string[] = [];
  const cache = new Map<string, string | null>();

  for (const contract of contracts) {
    for (const requirement of contract.requirements) {
      let raw = cache.get(requirement.file);
      if (raw === undefined) {
        raw = await readOptional(rootDir, requirement.file);
        cache.set(requirement.file, raw);
      }
      scanned.push(requirement.file);
      if (raw === null) {
        violations.push({
          contractId: contract.id,
          file: requirement.file,
          missing: "(file missing)",
        });
        continue;
      }
      const code = stripCodeComments(raw);
      for (const marker of requirement.markers) {
        if (!code.includes(marker)) {
          violations.push({
            contractId: contract.id,
            file: requirement.file,
            missing: marker,
          });
        }
      }
    }
  }

  return { violations, scanned };
}

/**
 * Scans Wave 1-19 audit files for zero raw hex, zero lit_chars, and forbidden deps.
 * When `auditFiles` is omitted, scans the union of `WAVE_AUDIT_FILES` and all files
 * discovered under `WAVE_AUDIT_ROOTS`.
 */
export async function checkPolicy(
  rootDir: string,
  auditFiles?: readonly string[],
): Promise<{
  rawHex: RawHexViolation[];
  litChars: LitCharsFinding[];
  forbiddenDeps: ForbiddenDepFinding[];
  scanned: string[];
}> {
  const rawHex: RawHexViolation[] = [];
  const litChars: LitCharsFinding[] = [];
  const forbiddenDeps: ForbiddenDepFinding[] = [];
  const scanned: string[] = [];

  const targetFiles =
    auditFiles !== undefined
      ? auditFiles
      : Array.from(
          new Set([...WAVE_AUDIT_FILES, ...(await discoverWaveAuditFiles(rootDir))]),
        ).sort();

  for (const relativePath of targetFiles) {
    const raw = await readOptional(rootDir, relativePath);
    if (raw === null) continue;
    scanned.push(relativePath);
    if (!RAW_HEX_EXEMPT_FILES.has(relativePath)) {
      rawHex.push(...scanRawHex(raw, relativePath));
    }
    litChars.push(...scanLitChars(raw, relativePath));

    const code = stripCodeComments(raw);
    const lower = code.toLowerCase();
    const exempt = FORBIDDEN_DEP_EXEMPTIONS[relativePath] ?? [];
    for (const dependency of FORBIDDEN_DEPS) {
      if (exempt.includes(dependency)) continue;
      if (lower.includes(dependency)) {
        forbiddenDeps.push({ file: relativePath, dependency });
      }
    }
  }

  for (const manifest of MANIFEST_FILES) {
    const raw = await readOptional(rootDir, manifest);
    if (raw === null) continue;
    scanned.push(manifest);
    const lower = raw.toLowerCase();
    for (const dependency of FORBIDDEN_DEPS) {
      if (lower.includes(dependency)) {
        forbiddenDeps.push({ file: manifest, dependency });
      }
    }
  }

  return { rawHex, litChars, forbiddenDeps, scanned };
}

/** Runs the complete Wave 6 wiring, contract, and policy audit. */
export async function auditWave6Wiring(rootDir = "."): Promise<Wave6AuditResult> {
  const orphans = await checkOrphans(rootDir);
  const contracts = await checkContracts(rootDir);
  const policy = await checkPolicy(rootDir);
  const filesScanned = Array.from(
    new Set([...orphans.scanned, ...contracts.scanned, ...policy.scanned]),
  ).sort();

  const ok =
    orphans.findings.length === 0 &&
    contracts.violations.length === 0 &&
    policy.rawHex.length === 0 &&
    policy.litChars.length === 0 &&
    policy.forbiddenDeps.length === 0;

  return {
    ok,
    orphans: orphans.findings,
    rawHex: policy.rawHex,
    litChars: policy.litChars,
    contractViolations: contracts.violations,
    forbiddenDeps: policy.forbiddenDeps,
    filesScanned,
  };
}

/** Formats audit findings as human-readable lines (empty when clean). */
export function formatAuditResult(result: Wave6AuditResult): string[] {
  const lines: string[] = [];
  for (const finding of result.orphans) {
    lines.push(`orphan [${finding.moduleId}]: ${finding.reason} (${finding.modulePath})`);
  }
  for (const violation of result.rawHex) {
    lines.push(`raw-hex: ${violation.file}:${violation.line}: ${violation.literal}`);
  }
  for (const finding of result.litChars) {
    lines.push(`lit_chars: ${finding.file}:${finding.line}`);
  }
  for (const violation of result.contractViolations) {
    lines.push(
      `contract ${violation.contractId}: ${violation.file}: missing ${violation.missing}`,
    );
  }
  for (const finding of result.forbiddenDeps) {
    lines.push(`forbidden-dep: ${finding.file}: ${finding.dependency}`);
  }
  return lines;
}

if (import.meta.main) {
  const rootDir = process.argv[2] ?? ".";
  try {
    const result = await auditWave6Wiring(rootDir);
    if (result.ok) {
      console.log(
        `ok: Wave 1-19 wiring audit clean (${result.filesScanned.length} files scanned)`,
      );
    } else {
      for (const line of formatAuditResult(result)) console.error(line);
      process.exit(1);
    }
  } catch (error) {
    console.error(
      `wave6 wiring check failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }
}

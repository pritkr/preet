#!/usr/bin/env bun
/**
 * Automated Bundle Size & Startup Latency Audit for Preet.
 *
 * Bundles the NSH desktop entrypoint in memory (no artifacts on disk), measures
 * uncompressed and gzip bytes, ranks the heaviest bundled modules, and probes
 * bridge cold-start import latency in a short Bun subprocess (no server/listener).
 *
 * Usage:
 *   bun run tools/perf_budget_audit.ts [--json]
 *     [--max-uncompressed-bytes <n>] [--max-gzip-bytes <n>] [--max-bridge-init-ms <n>]
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const DEFAULT_PERF_BUDGETS = {
  maxUncompressedBytes: 1.2 * 1024 * 1024, // 1.2 MiB
  maxGzippedBytes: 350 * 1024, // 350 KiB
  maxBridgeInitMs: 250, // 250 ms
} as const;

export interface PerfBudgets {
  maxUncompressedBytes: number;
  maxGzippedBytes: number;
  maxBridgeInitMs: number;
}

export interface ModuleSizeEntry {
  path: string;
  bytes: number;
}

export interface PerfMetrics {
  uncompressedBytes: number;
  gzippedBytes: number;
  bridgeInitMs: number;
  topModules: ModuleSizeEntry[];
}

export type PerfBudgetMetric = "uncompressedBytes" | "gzippedBytes" | "bridgeInitMs";

export interface PerfBudgetViolation {
  metric: PerfBudgetMetric;
  actual: number;
  budget: number;
  message: string;
}

export interface PerfAuditWarnings {
  nativeAppLoc: number;
  largeFiles: Array<{ path: string; loc: number }>;
  runtimeImportCycles: string[][];
  typeOnlyImportCycles: string[][];
  whiteSpaceFiles: string[];
  reactKeyFiles: string[];
}

export interface PerfBudgetReport {
  ok: boolean;
  metrics: PerfMetrics;
  budgets: PerfBudgets;
  violations: PerfBudgetViolation[];
  warnings?: PerfAuditWarnings;
}

export interface PerfAuditOptions {
  rootDir?: string;
  entryPoint?: string;
  budgets?: Partial<PerfBudgets>;
  bridgeModules?: readonly string[];
  topModulesLimit?: number;
  externals?: readonly string[];
}

const DEFAULT_ROOT_DIR = resolve(import.meta.dir, "..");
const DEFAULT_ENTRY_POINT = "clients/nsh_desktop/NativeApp.tsx";

/** Runtime packages provided by the NSH desktop host. */
export const DEFAULT_AUDIT_EXTERNALS: readonly string[] = [
  "nsh",
  "nsh/*",
  "react",
  "react/*",
  "react-dom",
  "react-dom/*",
];

const DEFAULT_CORE_BRIDGE_MODULES: readonly string[] = [
  "tools/bridge/media_keys.ts",
  "tools/bridge/playback_state.ts",
  "tools/bridge/security.ts",
];

const DEFAULT_BRIDGE_MODULES: readonly string[] = [
  ...DEFAULT_CORE_BRIDGE_MODULES,
  "tools/bridge/os_media_session.ts",
];

function normalizeSlashes(value: string): string {
  return value.replace(/\\/g, "/");
}

function stripHomePrefix(value: string): string {
  const home = normalizeSlashes(homedir()).replace(/\/+$/, "");
  if (home && (value === home || value.startsWith(home + "/"))) {
    return value.slice(home.length + 1);
  }
  const homeMatch = value.match(/^\/?(?:Users|home)\/[^/]+\/(.*)$/);
  if (homeMatch) return homeMatch[1];
  return value;
}

/**
 * Normalize a module path to a repo-relative POSIX path so reports never leak
 * absolute user-home directory prefixes.
 */
export function normalizeModulePath(rawPath: string, rootDir: string = DEFAULT_ROOT_DIR): string {
  let p = normalizeSlashes(rawPath);
  const root = normalizeSlashes(rootDir).replace(/\/+$/, "");
  if (p === root) return ".";
  if (p.startsWith(root + "/")) return p.slice(root.length + 1);

  const rootBase = root.slice(root.lastIndexOf("/") + 1);
  if (rootBase) {
    const marker = "/" + rootBase + "/";
    const idx = p.lastIndexOf(marker);
    if (idx >= 0) return p.slice(idx + marker.length);
  }

  p = stripHomePrefix(p);
  // Strip leading drive letters or redundant leading slashes/dot-segments.
  p = p.replace(/^[A-Za-z]:\//, "").replace(/^\.\//, "").replace(/^\/+/, "").replace(/^\/+/, "");
  return p;
}

export type ModuleSizeInput =
  | readonly ModuleSizeEntry[]
  | Readonly<Record<string, { bytes?: number }>>;

/**
 * Sort module inputs descending by bytes, normalize paths to repo-relative,
 * and return the top N entries.
 */
export function rankTopModules(
  inputs: ModuleSizeInput,
  limit: number = 10,
  rootDir: string = DEFAULT_ROOT_DIR,
): ModuleSizeEntry[] {
  const entries: ModuleSizeEntry[] = Array.isArray(inputs)
    ? inputs.map((entry) => ({ path: entry.path, bytes: entry.bytes }))
    : Object.entries(inputs as Readonly<Record<string, { bytes?: number }>>).map(([path, value]) => ({
        path,
        bytes: typeof value?.bytes === "number" ? value.bytes : 0,
      }));

  const capped = Math.max(0, Math.floor(limit));
  if (!Number.isFinite(capped) || capped === 0) return [];

  return entries
    .filter((entry) => Number.isFinite(entry.bytes) && entry.bytes >= 0)
    .map((entry) => ({
      path: normalizeModulePath(entry.path, rootDir),
      bytes: entry.bytes,
    }))
    .sort((a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path))
    .slice(0, capped);
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(2)} KiB`;
  return `${bytes} B`;
}

function formatMillis(ms: number): string {
  return `${ms.toFixed(2)} ms`;
}

export function evaluatePerfBudgets(
  metrics: Pick<PerfMetrics, "uncompressedBytes" | "gzippedBytes" | "bridgeInitMs">,
  budgets: PerfBudgets = DEFAULT_PERF_BUDGETS,
): { ok: boolean; violations: PerfBudgetViolation[] } {
  const violations: PerfBudgetViolation[] = [];

  if (metrics.uncompressedBytes > budgets.maxUncompressedBytes) {
    violations.push({
      metric: "uncompressedBytes",
      actual: metrics.uncompressedBytes,
      budget: budgets.maxUncompressedBytes,
      message: `uncompressed bundle ${metrics.uncompressedBytes} bytes exceeds budget ${budgets.maxUncompressedBytes} bytes`,
    });
  }
  if (metrics.gzippedBytes > budgets.maxGzippedBytes) {
    violations.push({
      metric: "gzippedBytes",
      actual: metrics.gzippedBytes,
      budget: budgets.maxGzippedBytes,
      message: `gzipped bundle ${metrics.gzippedBytes} bytes exceeds budget ${budgets.maxGzippedBytes} bytes`,
    });
  }
  if (metrics.bridgeInitMs > budgets.maxBridgeInitMs) {
    violations.push({
      metric: "bridgeInitMs",
      actual: metrics.bridgeInitMs,
      budget: budgets.maxBridgeInitMs,
      message: `bridge init ${metrics.bridgeInitMs} ms exceeds budget ${budgets.maxBridgeInitMs} ms`,
    });
  }

  return { ok: violations.length === 0, violations };
}

export function formatPerfReportTable(report: PerfBudgetReport): string {
  const { metrics, budgets, violations } = report;
  const lines: string[] = [];
  lines.push(`Preet Perf Budget Audit: ${report.ok ? "PASS" : "FAIL"}`);
  lines.push("");

  const uncompressedStatus = metrics.uncompressedBytes > budgets.maxUncompressedBytes ? "FAIL" : "PASS";
  const gzipStatus = metrics.gzippedBytes > budgets.maxGzippedBytes ? "FAIL" : "PASS";
  const bridgeStatus = metrics.bridgeInitMs > budgets.maxBridgeInitMs ? "FAIL" : "PASS";

  lines.push(
    `Uncompressed bundle: ${formatBytes(metrics.uncompressedBytes)} (${metrics.uncompressedBytes} bytes) / budget ${formatBytes(budgets.maxUncompressedBytes)} (${budgets.maxUncompressedBytes} bytes) [${uncompressedStatus}]`,
  );
  lines.push(
    `Gzipped bundle:      ${formatBytes(metrics.gzippedBytes)} (${metrics.gzippedBytes} bytes) / budget ${formatBytes(budgets.maxGzippedBytes)} (${budgets.maxGzippedBytes} bytes) [${gzipStatus}]`,
  );
  lines.push(
    `Bridge init:         ${formatMillis(metrics.bridgeInitMs)} / budget ${formatMillis(budgets.maxBridgeInitMs)} [${bridgeStatus}]`,
  );
  lines.push("");
  lines.push(`Top modules (${metrics.topModules.length}):`);
  if (metrics.topModules.length === 0) {
    lines.push("  (none)");
  } else {
    metrics.topModules.forEach((entry, index) => {
      lines.push(
        `  ${String(index + 1).padStart(2, " ")}. ${entry.path}  ${formatBytes(entry.bytes)} (${entry.bytes} bytes)`,
      );
    });
  }
  lines.push("");
  if (violations.length === 0) {
    lines.push("Violations: none");
  } else {
    lines.push(`Violations (${violations.length}):`);
    for (const violation of violations) {
      lines.push(`  - [${violation.metric}] ${violation.message}`);
    }
  }
  if (report.warnings) {
    const w = report.warnings;
    lines.push("");
    lines.push(`Static hygiene (clients/nsh_desktop):`);
    lines.push(`  NativeApp.tsx LOC:     ${w.nativeAppLoc} / 200${w.nativeAppLoc > 200 ? " [WARN]" : " [OK]"}`);
    lines.push(`  Runtime import cycles: ${w.runtimeImportCycles.length}${w.runtimeImportCycles.length > 0 ? " [WARN]" : " [OK]"}`);
    for (const cycle of w.runtimeImportCycles) {
      lines.push(`    - ${cycle.join(" -> ")}`);
    }
    if (w.typeOnlyImportCycles.length > 0) {
      lines.push(`  Type-only cycles:      ${w.typeOnlyImportCycles.length} [INFO]`);
      for (const cycle of w.typeOnlyImportCycles) {
        lines.push(`    - ${cycle.join(" -> ")}`);
      }
    }
    lines.push(`  whiteSpace hits:       ${w.whiteSpaceFiles.length}${w.whiteSpaceFiles.length > 0 ? " [WARN]" : " [OK]"}`);
    lines.push(`  React key hits:        ${w.reactKeyFiles.length}${w.reactKeyFiles.length > 0 ? " [WARN]" : " [OK]"}`);
    if (w.largeFiles.length > 0) {
      lines.push(`  Large files (>=1000 LOC): ${w.largeFiles.length}`);
      for (const entry of w.largeFiles.slice(0, 10)) {
        lines.push(`    - ${String(entry.loc).padStart(4, " ")} LOC  ${entry.path}`);
      }
    }
  }
  return lines.join("\n");
}

function sanitizeMessage(text: string, rootDir: string): string {
  let safe = normalizeSlashes(text);
  const root = normalizeSlashes(rootDir).replace(/\/+$/, "");
  if (root) safe = safe.split(root).join(".");
  const home = normalizeSlashes(homedir()).replace(/\/+$/, "");
  if (home) safe = safe.split(home).join("<home>");
  safe = safe.replace(/\/(?:Users|home)\/[^/\s"']+/g, "<home>");
  return safe;
}

function spawnBridgeTiming(modulePaths: readonly string[], cwd: string): number | null {
  const urls = modulePaths.map((modulePath) => pathToFileURL(modulePath).href);
  const script = `(async () => {
  const urls = ${JSON.stringify(urls)};
  const t0 = performance.now();
  await Promise.all(urls.map((url) => import(url)));
  process.stdout.write(String(performance.now() - t0));
})();`;
  const proc = Bun.spawnSync([process.execPath, "-e", script], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
    timeout: 15_000,
  });
  if (proc.exitCode !== 0) return null;
  const parsed = Number(proc.stdout.toString().trim());
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return Math.round(parsed * 1000) / 1000;
}

/**
 * Measure cold-start bridge import latency in an isolated Bun subprocess.
 * Pure bridge modules only: no server, listener, or process spawn occurs.
 */
export function measureBridgeInitMs(
  rootDir: string = DEFAULT_ROOT_DIR,
  bridgeModules?: readonly string[],
): number {
  const candidates = bridgeModules ?? DEFAULT_BRIDGE_MODULES;
  const existing = candidates
    .map((modulePath) => resolve(rootDir, modulePath))
    .filter((modulePath) => existsSync(modulePath));

  if (existing.length === 0) return 0;

  let measured = spawnBridgeTiming(existing, rootDir);
  if (measured === null && bridgeModules === undefined) {
    const coreOnly = DEFAULT_CORE_BRIDGE_MODULES
      .map((modulePath) => resolve(rootDir, modulePath))
      .filter((modulePath) => existsSync(modulePath));
    if (coreOnly.length > 0 && coreOnly.length !== existing.length) {
      measured = spawnBridgeTiming(coreOnly, rootDir);
    }
  }
  if (measured === null) {
    throw new Error("bridge init probe failed");
  }
  return measured;
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
}

function stripEachKeys(code: string): string {
  let out = "";
  let i = 0;
  while (i < code.length) {
    const start = code.indexOf("<Each", i);
    if (start === -1) {
      out += code.slice(i);
      break;
    }
    out += code.slice(i, start) + "<Each";
    let j = start + 5;
    let depth = 0;
    let quote = "";
    while (j < code.length) {
      const ch = code[j]!;
      if (quote) {
        if (ch === "\\" && code[j - 1] !== "\\") {
          j += 2;
          continue;
        }
        if (ch === quote) quote = "";
        j++;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === "`") {
        quote = ch;
        j++;
        continue;
      }
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
      else if (ch === ">" && depth === 0) {
        j++;
        break;
      }
      j++;
    }
    i = j;
  }
  return out;
}

function collectDesktopSourceFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (name === ".nsh" || name === "node_modules" || name === "dist" || name === ".git") continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      collectDesktopSourceFiles(full, out);
    } else if (
      /\.(ts|tsx)$/.test(name) &&
      !name.endsWith(".d.ts") &&
      !name.endsWith(".test.ts") &&
      !name.endsWith(".test.tsx")
    ) {
      out.push(resolve(full));
    }
  }
  return out;
}

function detectImportCycles(
  graph: ReadonlyMap<string, readonly string[]>,
  rootDir: string,
): string[][] {
  const state = new Map<string, number>();
  const stack: string[] = [];
  const cycles: string[][] = [];
  const seen = new Set<string>();

  const dfs = (node: string): void => {
    state.set(node, 1);
    stack.push(node);
    for (const next of graph.get(node) ?? []) {
      const s = state.get(next) ?? 0;
      if (s === 0) {
        dfs(next);
      } else if (s === 1) {
        const idx = stack.indexOf(next);
        const cycle = [...stack.slice(idx), next].map((p) => normalizeModulePath(p, rootDir));
        const key = [...cycle.slice(0, -1)].sort().join("|");
        if (!seen.has(key)) {
          seen.add(key);
          cycles.push(cycle);
        }
      }
    }
    stack.pop();
    state.set(node, 2);
  };

  for (const node of graph.keys()) {
    if ((state.get(node) ?? 0) === 0) dfs(node);
  }
  return cycles;
}

/**
 * Scan `clients/nsh_desktop` for LOC hotspots, import cycles (runtime vs type-only),
 * `whiteSpace` usage outside JSX type definitions, and React `key={...}` outside `<Each>`.
 */
export function scanDesktopAuditWarnings(
  rootDir: string = DEFAULT_ROOT_DIR,
  locThreshold: number = 1000,
): PerfAuditWarnings {
  const desktopDir = resolve(rootDir, "clients/nsh_desktop");
  const files = collectDesktopSourceFiles(desktopDir);
  const fileSet = new Set(files);
  const nativeAppPath = resolve(desktopDir, "NativeApp.tsx");

  const runtimeGraph = new Map<string, string[]>();
  const fullGraph = new Map<string, string[]>();
  const largeFiles: Array<{ path: string; loc: number }> = [];
  const whiteSpaceFiles: string[] = [];
  const reactKeyFiles: string[] = [];
  let nativeAppLoc = 0;

  const importRe = /(?:import|export)\s+(type\s+)?(?:[^"']*?from\s+)?["'](\.[^"']+)["']/g;

  for (const abs of files) {
    const raw = readFileSync(abs, "utf8");
    const code = stripComments(raw);
    const loc = raw.split(/\r?\n/).length;
    const rel = normalizeModulePath(abs, rootDir);

    if (abs === nativeAppPath) nativeAppLoc = loc;
    if (loc >= locThreshold) largeFiles.push({ path: rel, loc });
    if (!rel.endsWith("src/jsx/jsx-runtime.ts") && /\bwhiteSpace\b/.test(code)) {
      whiteSpaceFiles.push(rel);
    }
    if (/\bkey\s*=\s*\{/.test(stripEachKeys(code))) {
      reactKeyFiles.push(rel);
    }

    const runtimeTargets: string[] = [];
    const allTargets: string[] = [];
    let match: RegExpExecArray | null;
    importRe.lastIndex = 0;
    while ((match = importRe.exec(code)) !== null) {
      const isTypeOnly = Boolean(match[1]);
      const spec = match[2]!;
      const base = resolve(dirname(abs), spec);
      const hit = [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")].find(
        (candidate) => fileSet.has(candidate),
      );
      if (!hit) continue;
      allTargets.push(hit);
      if (!isTypeOnly) runtimeTargets.push(hit);
    }
    fullGraph.set(abs, allTargets);
    runtimeGraph.set(abs, runtimeTargets);
  }

  largeFiles.sort((a, b) => b.loc - a.loc || a.path.localeCompare(b.path));
  const runtimeImportCycles = detectImportCycles(runtimeGraph, rootDir);
  const runtimeKeys = new Set(runtimeImportCycles.map((c) => [...c.slice(0, -1)].sort().join("|")));
  const typeOnlyImportCycles = detectImportCycles(fullGraph, rootDir).filter(
    (c) => !runtimeKeys.has([...c.slice(0, -1)].sort().join("|")),
  );

  return {
    nativeAppLoc,
    largeFiles,
    runtimeImportCycles,
    typeOnlyImportCycles,
    whiteSpaceFiles,
    reactKeyFiles,
  };
}

export async function runPerfBudgetAudit(options: PerfAuditOptions = {}): Promise<PerfBudgetReport> {
  const rootDir = resolve(options.rootDir ?? DEFAULT_ROOT_DIR);
  const budgets: PerfBudgets = {
    maxUncompressedBytes: options.budgets?.maxUncompressedBytes ?? DEFAULT_PERF_BUDGETS.maxUncompressedBytes,
    maxGzippedBytes: options.budgets?.maxGzippedBytes ?? DEFAULT_PERF_BUDGETS.maxGzippedBytes,
    maxBridgeInitMs: options.budgets?.maxBridgeInitMs ?? DEFAULT_PERF_BUDGETS.maxBridgeInitMs,
  };
  const entryPoint = resolve(rootDir, options.entryPoint ?? DEFAULT_ENTRY_POINT);
  if (!existsSync(entryPoint)) {
    throw new Error(`entrypoint not found: ${normalizeModulePath(entryPoint, rootDir)}`);
  }

  let result: Awaited<ReturnType<typeof Bun.build>>;
  try {
    result = await Bun.build({
      entrypoints: [entryPoint],
      root: rootDir,
      write: false,
      target: "browser",
      minify: true,
      metafile: true,
      external: [...(options.externals ?? DEFAULT_AUDIT_EXTERNALS)],
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`bundle build failed: ${sanitizeMessage(message, rootDir)}`);
  }

  if (!result.success) {
    const logs = result.logs.map((log) => log.message ?? String(log)).join("; ");
    throw new Error(`bundle build failed: ${sanitizeMessage(logs, rootDir)}`);
  }
  if (result.outputs.length === 0) {
    throw new Error("bundle build produced no outputs");
  }

  const chunks = await Promise.all(
    result.outputs.map(async (output) => new Uint8Array(await output.arrayBuffer())),
  );
  const totalBytes = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const gzipped = Bun.gzipSync(combined);
  const topModules = rankTopModules(
    result.metafile?.inputs ?? {},
    options.topModulesLimit ?? 10,
    rootDir,
  );
  const bridgeInitMs = measureBridgeInitMs(rootDir, options.bridgeModules);

  const metrics: PerfMetrics = {
    uncompressedBytes: combined.byteLength,
    gzippedBytes: gzipped.byteLength,
    bridgeInitMs,
    topModules,
  };
  const { ok, violations } = evaluatePerfBudgets(metrics, budgets);
  const warnings = scanDesktopAuditWarnings(rootDir);

  return { ok, metrics, budgets, violations, warnings };
}

interface CliArgs {
  json: boolean;
  help: boolean;
  budgets: Partial<PerfBudgets>;
}

function parsePositiveNumber(flag: string, value: string | undefined): number {
  if (value === undefined) throw new Error(`missing value for ${flag}`);
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`invalid numeric value for ${flag}: ${value}`);
  }
  return parsed;
}

function parseCliArgs(argv: readonly string[]): CliArgs {
  const args: CliArgs = { json: false, help: false, budgets: {} };
  for (let i = 0; i < argv.length; i += 1) {
    const raw = argv[i];
    const [flag, inlineValue] = raw.includes("=") ? raw.split("=", 2) : [raw, undefined];
    switch (flag) {
      case "--json":
        args.json = true;
        break;
      case "--help":
      case "-h":
        args.help = true;
        break;
      case "--max-uncompressed-bytes":
        args.budgets.maxUncompressedBytes = parsePositiveNumber(
          flag,
          inlineValue ?? argv[++i],
        );
        break;
      case "--max-gzip-bytes":
        args.budgets.maxGzippedBytes = parsePositiveNumber(flag, inlineValue ?? argv[++i]);
        break;
      case "--max-bridge-init-ms":
        args.budgets.maxBridgeInitMs = parsePositiveNumber(flag, inlineValue ?? argv[++i]);
        break;
      default:
        throw new Error(`unknown option: ${raw}`);
    }
  }
  return args;
}

const USAGE = `Usage: bun run tools/perf_budget_audit.ts [options]
  --json                         Print JSON report
  --max-uncompressed-bytes <n>   Override uncompressed bundle budget (bytes)
  --max-gzip-bytes <n>           Override gzip bundle budget (bytes)
  --max-bridge-init-ms <n>       Override bridge cold-start budget (ms)`;

async function runCli(argv: readonly string[]): Promise<number> {
  let args: CliArgs;
  try {
    args = parseCliArgs(argv);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`perf_budget_audit: ${message}`);
    console.error(USAGE);
    return 1;
  }
  if (args.help) {
    console.log(USAGE);
    return 0;
  }

  try {
    const report = await runPerfBudgetAudit({ budgets: args.budgets });
    if (args.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(formatPerfReportTable(report));
    }
    return report.ok ? 0 : 1;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`perf_budget_audit failed: ${sanitizeMessage(message, DEFAULT_ROOT_DIR)}`);
    return 1;
  }
}

if (import.meta.main) {
  const code = await runCli(process.argv.slice(2));
  process.exit(code);
}

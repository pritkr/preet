import { describe, expect, test } from "bun:test";
import { homedir } from "node:os";
import { resolve } from "node:path";

import {
  DEFAULT_PERF_BUDGETS,
  evaluatePerfBudgets,
  formatPerfReportTable,
  rankTopModules,
  runPerfBudgetAudit,
  type PerfBudgetReport,
  type PerfMetrics,
} from "./perf_budget_audit";

const REPO_ROOT = resolve(import.meta.dir, "..");
const AUDIT_SCRIPT = resolve(import.meta.dir, "perf_budget_audit.ts");

const baseMetrics: PerfMetrics = {
  uncompressedBytes: 500_000,
  gzippedBytes: 150_000,
  bridgeInitMs: 42,
  topModules: [],
};

describe("evaluatePerfBudgets", () => {
  test("passes when all metrics are within budget", () => {
    const result = evaluatePerfBudgets(baseMetrics, DEFAULT_PERF_BUDGETS);
    expect(result.ok).toBe(true);
    expect(result.violations).toEqual([]);
  });

  test("fails on uncompressed bytes over budget", () => {
    const result = evaluatePerfBudgets(
      { ...baseMetrics, uncompressedBytes: DEFAULT_PERF_BUDGETS.maxUncompressedBytes + 1 },
      DEFAULT_PERF_BUDGETS,
    );
    expect(result.ok).toBe(false);
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0]?.metric).toBe("uncompressedBytes");
  });

  test("fails on gzipped bytes over budget", () => {
    const result = evaluatePerfBudgets(
      { ...baseMetrics, gzippedBytes: DEFAULT_PERF_BUDGETS.maxGzippedBytes + 1 },
      DEFAULT_PERF_BUDGETS,
    );
    expect(result.ok).toBe(false);
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0]?.metric).toBe("gzippedBytes");
  });

  test("fails on bridge init latency over budget", () => {
    const result = evaluatePerfBudgets(
      { ...baseMetrics, bridgeInitMs: DEFAULT_PERF_BUDGETS.maxBridgeInitMs + 1 },
      DEFAULT_PERF_BUDGETS,
    );
    expect(result.ok).toBe(false);
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0]?.metric).toBe("bridgeInitMs");
  });

  test("reports multiple violations", () => {
    const result = evaluatePerfBudgets(
      {
        uncompressedBytes: DEFAULT_PERF_BUDGETS.maxUncompressedBytes + 100,
        gzippedBytes: DEFAULT_PERF_BUDGETS.maxGzippedBytes + 100,
        bridgeInitMs: DEFAULT_PERF_BUDGETS.maxBridgeInitMs + 100,
      },
      DEFAULT_PERF_BUDGETS,
    );
    expect(result.ok).toBe(false);
    expect(result.violations.map((v) => v.metric)).toEqual([
      "uncompressedBytes",
      "gzippedBytes",
      "bridgeInitMs",
    ]);
  });
});

describe("rankTopModules", () => {
  test("sorts descending by bytes and respects limit", () => {
    const ranked = rankTopModules(
      [
        { path: "src/small.ts", bytes: 100 },
        { path: "src/large.ts", bytes: 900 },
        { path: "src/medium.ts", bytes: 400 },
      ],
      2,
    );
    expect(ranked).toEqual([
      { path: "src/large.ts", bytes: 900 },
      { path: "src/medium.ts", bytes: 400 },
    ]);
  });

  test("strips absolute repo and home directory prefixes", () => {
    const fromRepo = rankTopModules(
      [{ path: `${REPO_ROOT}/clients/nsh_desktop/NativeApp.tsx`, bytes: 10 }],
      10,
    );
    expect(fromRepo[0]?.path).toBe("clients/nsh_desktop/NativeApp.tsx");

    const fromOtherHome = rankTopModules(
      [{ path: "/Users/someone/checkout/Geet/clients/nsh_desktop/src/model/player_model.ts", bytes: 5 }],
      10,
    );
    expect(fromOtherHome[0]?.path).toBe("clients/nsh_desktop/src/model/player_model.ts");
    expect(fromOtherHome[0]?.path).not.toContain("Users");
    expect(fromOtherHome[0]?.path.startsWith("/")).toBe(false);
  });

  test("supports metafile-style records", () => {
    const ranked = rankTopModules(
      {
        "clients/a.ts": { bytes: 300 },
        "clients/b.ts": { bytes: 700 },
      },
      10,
    );
    expect(ranked[0]).toEqual({ path: "clients/b.ts", bytes: 700 });
  });
});

describe("formatPerfReportTable", () => {
  test("includes key metrics, top modules, and PASS status", () => {
    const metrics: PerfMetrics = {
      ...baseMetrics,
      topModules: [{ path: "clients/nsh_desktop/NativeApp.tsx", bytes: 12345 }],
    };
    const report: PerfBudgetReport = {
      ok: true,
      metrics,
      budgets: { ...DEFAULT_PERF_BUDGETS },
      violations: [],
    };
    const table = formatPerfReportTable(report);
    expect(table).toContain("PASS");
    expect(table).toContain("Uncompressed bundle");
    expect(table).toContain("Gzipped bundle");
    expect(table).toContain("Bridge init");
    expect(table).toContain("Top modules");
    expect(table).toContain("clients/nsh_desktop/NativeApp.tsx");
    expect(table).toContain("Violations: none");
  });

  test("prints FAIL and violation details", () => {
    const report: PerfBudgetReport = {
      ok: false,
      metrics: { ...baseMetrics, gzippedBytes: 400_000 },
      budgets: { ...DEFAULT_PERF_BUDGETS },
      violations: [
        {
          metric: "gzippedBytes",
          actual: 400_000,
          budget: DEFAULT_PERF_BUDGETS.maxGzippedBytes,
          message: "gzipped bundle 400000 bytes exceeds budget",
        },
      ],
    };
    const table = formatPerfReportTable(report);
    expect(table).toContain("FAIL");
    expect(table).toContain("[gzippedBytes]");
    expect(table).toContain("Violations (1)");
    expect(table).toContain("exceeds budget");
  });
});

describe("runPerfBudgetAudit", () => {
  test("measures real bundle and bridge numbers with no home-dir leakage", async () => {
    const report = await runPerfBudgetAudit();
    expect(report.ok).toBe(true);
    expect(report.metrics.uncompressedBytes).toBeGreaterThan(0);
    expect(report.metrics.gzippedBytes).toBeGreaterThan(0);
    expect(report.metrics.gzippedBytes).toBeLessThan(report.metrics.uncompressedBytes);
    expect(report.metrics.bridgeInitMs).toBeGreaterThanOrEqual(0);
    expect(report.metrics.topModules.length).toBeGreaterThan(0);
    expect(report.metrics.topModules.length).toBeLessThanOrEqual(10);
    for (const entry of report.metrics.topModules) {
      expect(entry.path.startsWith("/")).toBe(false);
      expect(entry.path).not.toContain(homedir());
    }
  }, 60_000);
});

describe("CLI", () => {
  function runCli(args: string[]) {
    return Bun.spawnSync([process.execPath, AUDIT_SCRIPT, ...args], {
      cwd: REPO_ROOT,
      stdout: "pipe",
      stderr: "pipe",
      timeout: 60_000,
    });
  }

  test("--json exits 0 when budgets pass", () => {
    const proc = runCli(["--json"]);
    expect(proc.exitCode).toBe(0);
    const stdout = proc.stdout.toString();
    expect(stdout).not.toContain(homedir());
    const report = JSON.parse(stdout) as PerfBudgetReport;
    expect(report.ok).toBe(true);
    expect(report.metrics.uncompressedBytes).toBeGreaterThan(0);
    expect(report.metrics.gzippedBytes).toBeGreaterThan(0);
    expect(report.metrics.bridgeInitMs).toBeGreaterThanOrEqual(0);
  });

  test("exits 1 when a tight budget is violated", () => {
    const proc = runCli(["--json", "--max-gzip-bytes", "1"]);
    expect(proc.exitCode).toBe(1);
    const report = JSON.parse(proc.stdout.toString()) as PerfBudgetReport;
    expect(report.ok).toBe(false);
    expect(report.violations.some((v) => v.metric === "gzippedBytes")).toBe(true);
  });
});

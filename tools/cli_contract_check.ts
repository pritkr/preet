#!/usr/bin/env bun
// Static contract checker for Preet CLI P3/P4 flags, secret redaction, N40 exclusions,
// and informational reporting of pending N35 frozen exit codes and schema_version.

export const REQUIRED_FLAGS = ["--show-source", "-i", "probe"] as const;
export const EXCLUDED_TOKENS = ["listenbrainz", "last.fm", "lastfm", "discord_rpc", "discord-rpc"] as const;
export const FROZEN_EXIT_CODES = [0, 1, 2, 3, 4, 5] as const;
export const REQUIRED_REDACTION_FNS = ["redact_secrets", "contains_secret_marker"] as const;

const CLI_REL_PATH = "clients/cli/src/cli.blood";
const MAIN_REL_PATH = "apps/preet/src/main.blood";

export interface ExcludedHit {
  file: string;
  line: number;
  token: string;
}

export interface PendingStatus {
  exitCodes: { present: number[]; missing: number[] };
  schemaVersion: boolean;
}

export interface ContractReport {
  ok: boolean;
  missingFlags: string[];
  missingRedaction: string[];
  excludedHits: ExcludedHit[];
  pending: PendingStatus;
  failures: string[];
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasMatchArm(source: string, token: string): boolean {
  return new RegExp(`"${escapeRegExp(token)}"\\s*=>`).test(source);
}

function hasFnDeclaration(source: string, name: string): boolean {
  return new RegExp(`\\bfn\\s+${escapeRegExp(name)}\\s*\\(`).test(source);
}

export function scanExcludedTokens(text: string, file: string): ExcludedHit[] {
  const hits: ExcludedHit[] = [];
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    const lower = line.toLowerCase();
    const token = EXCLUDED_TOKENS.find((candidate) => lower.includes(candidate));
    if (token) hits.push({ file, line: index + 1, token });
  }
  return hits;
}

function collectExitCodes(source: string): Set<number> {
  const codes = new Set<number>();
  const pattern = /\bconst\s+EXIT_[A-Z0-9_]+\s*:\s*u8\s*=\s*(\d+)/g;
  for (const match of source.matchAll(pattern)) {
    const code = Number(match[1]);
    if (Number.isInteger(code)) codes.add(code);
  }
  return codes;
}

function hasSchemaVersionMarker(sources: string[]): boolean {
  const pattern = /"schema_version"\s*:\s*1\b/;
  return sources.some((source) => pattern.test(source));
}

export interface ContractSources {
  cliSource: string;
  mainSource: string;
  cliFile?: string;
  mainFile?: string;
}

export function checkCliContract(input: ContractSources): ContractReport {
  const cliFile = input.cliFile ?? CLI_REL_PATH;
  const mainFile = input.mainFile ?? MAIN_REL_PATH;

  const missingFlags = REQUIRED_FLAGS.filter((flag) => !hasMatchArm(input.cliSource, flag));
  const missingRedaction = REQUIRED_REDACTION_FNS.filter((name) => !hasFnDeclaration(input.cliSource, name));
  const excludedHits = [
    ...scanExcludedTokens(input.cliSource, cliFile),
    ...scanExcludedTokens(input.mainSource, mainFile),
  ];

  const exitCodes = new Set<number>([
    ...collectExitCodes(input.cliSource),
    ...collectExitCodes(input.mainSource),
  ]);
  const presentCodes = FROZEN_EXIT_CODES.filter((code) => exitCodes.has(code));
  const missingCodes = FROZEN_EXIT_CODES.filter((code) => !exitCodes.has(code));
  const pending: PendingStatus = {
    exitCodes: { present: [...presentCodes], missing: [...missingCodes] },
    schemaVersion: hasSchemaVersionMarker([input.cliSource, input.mainSource]),
  };

  const failures: string[] = [];
  if (missingFlags.length > 0) {
    failures.push(`missing required CLI flags: ${missingFlags.join(", ")}`);
  }
  if (missingRedaction.length > 0) {
    failures.push(`missing secret redaction helpers: ${missingRedaction.join(", ")}`);
  }
  for (const hit of excludedHits) {
    failures.push(`${hit.file}:${hit.line}: excluded token "${hit.token}"`);
  }

  return {
    ok: failures.length === 0,
    missingFlags,
    missingRedaction,
    excludedHits,
    pending,
    failures,
  };
}

export async function checkRepo(rootDir: string): Promise<ContractReport> {
  const cliPath = `${rootDir}/${CLI_REL_PATH}`;
  const mainPath = `${rootDir}/${MAIN_REL_PATH}`;
  const cliFile = Bun.file(cliPath);
  const mainFile = Bun.file(mainPath);

  const [cliSource, mainSource] = await Promise.all([
    cliFile.exists().then(async (exists) => (exists ? cliFile.text() : "")),
    mainFile.exists().then(async (exists) => (exists ? mainFile.text() : "")),
  ]);

  const report = checkCliContract({ cliSource, mainSource });
  if (!(await cliFile.exists())) {
    report.failures.unshift(`missing file: ${CLI_REL_PATH}`);
    report.ok = false;
  }
  if (!(await mainFile.exists())) {
    report.failures.unshift(`missing file: ${MAIN_REL_PATH}`);
    report.ok = false;
  }
  return report;
}

export function formatReport(report: ContractReport): string {
  const lines: string[] = [];
  if (report.ok) {
    lines.push("CLI contract ok: required P3/P4 flags, secret redaction, and N40 exclusions verified");
  } else {
    lines.push("CLI contract FAILED:");
    for (const failure of report.failures) lines.push(`  - ${failure}`);
  }
  const { exitCodes, schemaVersion } = report.pending;
  lines.push(`N35 exit codes: present [${exitCodes.present.join(", ")}], pending [${exitCodes.missing.join(", ")}]`);
  lines.push(`N35 "schema_version": 1: ${schemaVersion ? "present" : "pending"}`);
  return lines.join("\n");
}

if (import.meta.main) {
  const report = await checkRepo(process.argv[2] ?? ".");
  const output = formatReport(report);
  if (report.ok) {
    console.log(output);
  } else {
    console.error(output);
    process.exit(1);
  }
}

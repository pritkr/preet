import { describe, expect, test } from "bun:test";
import {
  FROZEN_EXIT_CODES,
  REQUIRED_FLAGS,
  checkCliContract,
  checkRepo,
  formatReport,
  scanExcludedTokens,
} from "./cli_contract_check";

const PASSING_CLI = [
  "pub fn redact_secrets(input: str) -> str { input }",
  "pub fn contains_secret_marker(text: str) -> bool { text.is_empty() }",
  "pub fn parse_args(args: [str]) {",
  '    match args[0] {',
  '        "--show-source" => CliCommand.ShowSource,',
  '        "-i" => CliCommand.Replay,',
  '        "probe" => CliCommand.Probe,',
  "    }",
  "}",
].join("\n");

const PASSING_MAIN = [
  "pub const EXIT_OK: u8 = 0",
  "pub const EXIT_USAGE: u8 = 2",
  "pub const EXIT_IPC_ERROR: u8 = 3",
].join("\n");

describe("CLI contract checker", () => {
  test("passes on synthetic source with flags, redaction, no exclusions", () => {
    const report = checkCliContract({ cliSource: PASSING_CLI, mainSource: PASSING_MAIN });
    expect(report.ok).toBe(true);
    expect(report.failures).toEqual([]);
    expect(report.missingFlags).toEqual([]);
    expect(report.missingRedaction).toEqual([]);
    expect(report.excludedHits).toEqual([]);
  });

  test("reports missing required flags", () => {
    const cli = PASSING_CLI.replace('        "probe" => CliCommand.Probe,', "");
    const report = checkCliContract({ cliSource: cli, mainSource: PASSING_MAIN });
    expect(report.ok).toBe(false);
    expect(report.missingFlags).toEqual(["probe"]);
    expect(report.failures.some((failure) => failure.includes("missing required CLI flags"))).toBe(true);
  });

  test("requires match arms, not help text mentions", () => {
    const cli = PASSING_CLI.replace('"-i" => CliCommand.Replay,', "") + '\n// help: -i <json>';
    const report = checkCliContract({ cliSource: cli, mainSource: PASSING_MAIN });
    expect(report.ok).toBe(false);
    expect(report.missingFlags).toEqual(["-i"]);
  });

  test("reports missing secret redaction helpers", () => {
    const cli = PASSING_CLI.replace("pub fn contains_secret_marker", "pub fn other_helper");
    const report = checkCliContract({ cliSource: cli, mainSource: PASSING_MAIN });
    expect(report.ok).toBe(false);
    expect(report.missingRedaction).toEqual(["contains_secret_marker"]);
  });

  test("fails on N40 excluded tokens in CLI or main, case-insensitively by line", () => {
    const cli = PASSING_CLI + "\nconst x = 'ListenBrainz';";
    const main = PASSING_MAIN + "\n// Discord-RPC";
    const report = checkCliContract({ cliSource: cli, mainSource: main });
    expect(report.ok).toBe(false);
    expect(report.excludedHits).toEqual([
      { file: "clients/cli/src/cli.blood", line: 10, token: "listenbrainz" },
      { file: "apps/preet/src/main.blood", line: 4, token: "discord-rpc" },
    ]);
    expect(report.failures).toHaveLength(2);
  });

  test("scanExcludedTokens detects all five tokens", () => {
    const hits = scanExcludedTokens("last.fm\nlastfm\ndiscord_rpc\nlistenbrainz\nDISCORD-RPC", "x.blood");
    expect(hits.map((hit) => hit.token)).toEqual([
      "last.fm",
      "lastfm",
      "discord_rpc",
      "listenbrainz",
      "discord-rpc",
    ]);
  });

  test("reports pending N35 exit codes and schema_version without failing", () => {
    const report = checkCliContract({ cliSource: PASSING_CLI, mainSource: PASSING_MAIN });
    expect(report.ok).toBe(true);
    expect(report.pending.exitCodes.present).toEqual([0, 2, 3]);
    expect(report.pending.exitCodes.missing).toEqual([1, 4, 5]);
    expect(report.pending.schemaVersion).toBe(false);
  });

  test("detects schema_version marker and all frozen exit codes when present", () => {
    const main =
      PASSING_MAIN +
      "\n// exit 1,4,5 constants" +
      "\npub const EXIT_GENERIC: u8 = 1" +
      "\npub const EXIT_AUTH: u8 = 4" +
      "\npub const EXIT_RATE: u8 = 5" +
      '\nconst frame = { "schema_version": 1 };';
    const report = checkCliContract({ cliSource: PASSING_CLI, mainSource: main });
    expect(report.ok).toBe(true);
    expect(report.pending.exitCodes.present).toEqual([...FROZEN_EXIT_CODES]);
    expect(report.pending.exitCodes.missing).toEqual([]);
    expect(report.pending.schemaVersion).toBe(true);
  });

  test("formatReport prints ok status and pending informational lines", () => {
    const report = checkCliContract({ cliSource: PASSING_CLI, mainSource: PASSING_MAIN });
    const text = formatReport(report);
    expect(text).toContain("CLI contract ok");
    expect(text).toContain("N35 exit codes: present [0, 2, 3], pending [1, 4, 5]");
    expect(text).toContain('N35 "schema_version": 1: pending');
  });

  test("real repo files satisfy the CLI contract", async () => {
    const report = await checkRepo(`${import.meta.dir}/..`);
    expect(report.ok).toBe(true);
    expect(report.failures).toEqual([]);
    expect(report.missingFlags).toEqual([]);
    expect(report.missingRedaction).toEqual([]);
    expect(report.excludedHits).toEqual([]);
    for (const flag of REQUIRED_FLAGS) expect(report.missingFlags).not.toContain(flag);
    const { present, missing } = report.pending.exitCodes;
    expect([...present, ...missing].sort()).toEqual([...FROZEN_EXIT_CODES].sort());
    expect(typeof report.pending.schemaVersion).toBe("boolean");
    expect(formatReport(report)).toContain("N35 exit codes:");
  });
});

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type TlsFixtures, generateFixtures } from "./fixtures.ts";
import { type HarnessReport, formatReport, runHarness } from "./harness.ts";

describe("TLS negative-cert harness (Gate G1)", () => {
  let fixtures: TlsFixtures;
  let report: HarnessReport;

  beforeAll(async () => {
    fixtures = generateFixtures();
    report = await runHarness(fixtures);
    console.log("\n" + formatReport(report) + "\n");
  });

  afterAll(() => {
    fixtures?.cleanup();
  });

  test("positive control (#0) accepts valid CA-signed localhost cert", () => {
    expect(report.controlAccept).toBe(true);
    const control = report.results.find((r) => r.id === "#0");
    expect(control?.actual).toBe("ACCEPT");
    expect(control?.httpStatus).toBe(200);
    expect(control?.pass).toBe(true);
  });

  test("zero false accepts across all negative & legacy fixtures", () => {
    expect(report.falseAccept).toBe(0);
  });

  for (const [id, label] of [
    ["#1", "expired cert"],
    ["#2", "not-yet-valid cert"],
    ["#3", "wrong hostname"],
    ["#4", "self-signed untrusted cert"],
    ["#5", "wrong EKU (clientAuth only)"],
    ["#6", "missing SAN (CN-only)"],
    ["#7", "unknown intermediate CA"],
    ["#8", "tampered signature"],
  ] as const) {
    test(`${id} rejects ${label} with 0 bytes read`, () => {
      const row = report.results.find((r) => r.id === id);
      expect(row).toBeDefined();
      expect(row?.actual).toBe("REJECT");
      expect(row?.bytesRead).toBe(0);
      expect(row?.pass).toBe(true);
    });
  }

  test("#10a TLS 1.2-only server reports exact negotiated TLSv1.2", () => {
    const row = report.results.find((r) => r.id === "#10a");
    expect(row?.actual).toBe("ACCEPT");
    expect(row?.protocol).toBe("TLSv1.2");
    expect(row?.httpStatus).toBe(200);
    expect(row?.pass).toBe(true);
  });

  test("#10b/#10c TLS 1.1 and 1.0 are rejected (or disabled by OpenSSL)", () => {
    for (const id of ["#10b", "#10c"]) {
      const row = report.results.find((r) => r.id === id);
      expect(row).toBeDefined();
      expect(row?.actual === "REJECT" || row?.actual === "SKIPPED_BY_OPENSSL").toBe(true);
      expect(row?.bytesRead).toBe(0);
      expect(row?.pass).toBe(true);
    }
  });

  test("overall matrix passes completely", () => {
    expect(report.passed).toBe(report.total);
  });
});

import { readFileSync } from "node:fs";
import { join } from "node:path";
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

  test("matrix covers every required fixture exactly once in stable order", () => {
    expect(report.results.map((r) => r.id)).toEqual([
      "#0",
      "#1",
      "#2",
      "#3",
      "#4",
      "#5",
      "#6",
      "#7",
      "#8",
      "#10a",
      "#10b",
      "#10c",
    ]);
    expect(report.total).toBe(12);
    expect(report.total).toBe(report.results.length);
    expect(report.controlAccept).toBe(true);
    expect(report.falseAccept).toBe(0);
    for (const row of report.results) {
      expect(row.pass).toBe(true);
      expect(row.bytesRead).toBeGreaterThanOrEqual(0);
      expect(row.httpStatus === null || Number.isInteger(row.httpStatus)).toBe(true);
      expect(row.errorMessage === null || row.errorMessage.length > 0).toBe(true);
    }
  });

  test("accepted fixtures read HTTP bytes and report no TLS error", () => {
    for (const id of ["#0", "#10a"]) {
      const row = report.results.find((r) => r.id === id);
      expect(row?.actual).toBe("ACCEPT");
      expect(row?.httpStatus).toBe(200);
      expect(row?.errorCode).toBeNull();
      expect(row?.errorMessage).toBeNull();
      expect(row?.bytesRead).toBeGreaterThan(0);
    }
  });

  test("negative fixtures reject with explicit TLS error codes and no HTTP response", () => {
    const expectedCodes: Record<string, string> = {
      "#1": "CERT_HAS_EXPIRED",
      "#2": "CERT_NOT_YET_VALID",
      "#3": "ERR_TLS_CERT_ALTNAME_INVALID",
      "#4": "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
      "#5": "INVALID_PURPOSE",
      "#6": "ERR_TLS_CERT_MISSING_SAN",
      "#7": "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
      "#8": "CERT_SIGNATURE_FAILURE",
    };
    for (const [id, code] of Object.entries(expectedCodes)) {
      const row = report.results.find((r) => r.id === id);
      expect(row?.errorCode).toBe(code);
    }

    for (const id of ["#1", "#2", "#3", "#4", "#5", "#6", "#7", "#8"]) {
      const row = report.results.find((r) => r.id === id);
      expect(row?.expected).toBe("REJECT");
      expect(row?.actual).toBe("REJECT");
      expect(row?.pass).toBe(true);
      expect(row?.protocol).toBeNull();
      expect(row?.httpStatus).toBeNull();
      expect(row?.errorCode).toBeTruthy();
      expect(row?.errorMessage).toBeTruthy();
      expect(row?.bytesRead).toBe(0);
    }
  });

  test("legacy TLS 1.0/1.1 rows carry explicit expected/error metadata and zero bytes", () => {
    for (const id of ["#10b", "#10c"]) {
      const row = report.results.find((r) => r.id === id);
      expect(row?.expected).toBe("REJECT_LEGACY");
      expect(row?.pass).toBe(true);
      expect(row?.httpStatus).toBeNull();
      expect(row?.bytesRead).toBe(0);
      expect(row?.actual === "REJECT" || row?.actual === "SKIPPED_BY_OPENSSL").toBe(true);
      if (row?.actual === "REJECT") {
        expect(row.protocol).toBeNull();
        expect(row.errorCode).toBeTruthy();
      } else {
        expect(row?.errorCode).toBe("OPENSSL_UNSUPPORTED");
      }
    }
  });

  test("generated fixtures are distinct ephemeral PEM material", () => {
    expect(fixtures.dir.length).toBeGreaterThan(0);
    expect(fixtures.caCertPem).toContain("BEGIN CERTIFICATE");
    expect(fixtures.positive.certPem).toContain("BEGIN CERTIFICATE");
    expect(fixtures.positive.keyPem).toContain("PRIVATE KEY");
    expect(fixtures.tamperedSignature.certPem).not.toBe(fixtures.positive.certPem);
    expect(fixtures.missingSan.certPem).not.toBe(fixtures.positive.certPem);
    expect(fixtures.unknownIntermediate.certPem).not.toBe(fixtures.positive.certPem);
  });

  test("harness enforces strict verification with zero insecure bypass flags", () => {
    const harnessSrc = readFileSync(join(import.meta.dir, "harness.ts"), "utf8");
    const fixturesSrc = readFileSync(join(import.meta.dir, "fixtures.ts"), "utf8");
    const sources = [harnessSrc, fixturesSrc];

    // Must explicitly reject unauthorized certificates on every probe.
    expect(harnessSrc).toContain("rejectUnauthorized: true");
    for (const src of sources) {
      expect(src).not.toMatch(/rejectUnauthorized\s*:\s*false/);
      expect(src).not.toMatch(/NODE_TLS_REJECT_UNAUTHORIZED/);
      expect(src).not.toMatch(/--insecure\b/);
      expect(src).not.toMatch(/\.setDefaultCACertificates\s*\(/);
      expect(src).not.toMatch(/process\.env\.[A-Z_]*TLS[A-Z_]*\s*=/);
      expect(src).not.toMatch(/checkServerIdentity\s*:\s*(?:\(\s*\)\s*=>\s*(?:undefined|true)|\(\)\s*=>\s*undefined)/);
      expect(src).not.toMatch(/tls\.connect\([^)]*\brejectUnauthorized\s*:\s*false/s);
    }

    // The custom SAN gate only adds strictness: it returns an error before falling back to default identity checks.
    expect(harnessSrc).toContain("ERR_TLS_CERT_MISSING_SAN");
    expect(harnessSrc).toContain("return tls.checkServerIdentity(host, cert);");

    // No CLI invocation asks OpenSSL to ignore verification.
    expect(fixturesSrc).not.toMatch(/["']verify["']|["']-ign_eof["']/);
  });

  test("formats a report with every fixture row marked PASS and summary flags", () => {
    const text = formatReport(report);
    expect(text).toContain("Preet TLS Negative-Cert Harness (Gate G1)");
    expect(text).toContain(
      `Summary: ${report.passed}/${report.total} passed | control_accept=${report.controlAccept} | false_accept=${report.falseAccept}`,
    );
    const lines = text.split("\n");
    for (const row of report.results) {
      expect(
        lines.some((line) => line.startsWith(row.id.padEnd(5)) && line.includes("| PASS |")),
      ).toBe(true);
    }
    expect(lines.some((line) => line.includes("| FAIL |"))).toBe(false);
  });
});

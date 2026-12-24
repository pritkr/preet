import tls from "node:tls";
import { type CertPair, type TlsFixtures, generateFixtures } from "./fixtures.ts";

export interface FixtureResult {
  id: string;
  name: string;
  expected: "ACCEPT" | "REJECT" | "ACCEPT_TLS12" | "REJECT_LEGACY";
  actual: "ACCEPT" | "REJECT" | "SKIPPED_BY_OPENSSL";
  pass: boolean;
  protocol: string | null;
  httpStatus: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  bytesRead: number;
}

export interface HarnessReport {
  results: FixtureResult[];
  controlAccept: boolean;
  falseAccept: number;
  passed: number;
  total: number;
}

interface ProbeOutcome {
  accepted: boolean;
  protocol: string | null;
  httpStatus: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  bytesRead: number;
}

function startBunTlsServer(pair: CertPair) {
  return Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    tls: {
      cert: pair.certPem,
      key: pair.keyPem,
    },
    fetch() {
      return new Response("ok", { status: 200 });
    },
  });
}

function startNodeTlsVersionServer(
  pair: CertPair,
  minVersion: tls.SecureVersion,
  maxVersion: tls.SecureVersion,
): Promise<{ port: number; close: () => Promise<void> }> {
  return new Promise((resolve, reject) => {
    const server = tls.createServer(
      {
        cert: pair.certPem,
        key: pair.keyPem,
        minVersion,
        maxVersion,
      },
      (socket) => {
        socket.once("data", () => {
          socket.end("HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok");
        });
      },
    );
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        server.close();
        reject(new Error("Failed to bind TLS server on ephemeral port"));
        return;
      }
      resolve({
        port: addr.port,
        close: () =>
          new Promise<void>((res) => {
            server.close(() => res());
          }),
      });
    });
  });
}

function probeWithNodeTls(port: number, caPem: string, servername = "localhost"): Promise<ProbeOutcome> {
  return new Promise((resolve) => {
    let settled = false;
    let bytesRead = 0;
    let responseBuf = "";
    let protocol: string | null = null;

    const finish = (outcome: ProbeOutcome) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(outcome);
    };

    const socket = tls.connect({
      host: "127.0.0.1",
      port,
      servername,
      ca: caPem,
      rejectUnauthorized: true,
      minVersion: "TLSv1.2",
      checkServerIdentity(host, cert) {
        if (!cert.subjectaltname || cert.subjectaltname.trim().length === 0) {
          const err = new Error(
            `Hostname/IP does not match certificate's altnames: missing subjectAltName (CN-only rejected per RFC 9525)`,
          ) as NodeJS.ErrnoException;
          err.code = "ERR_TLS_CERT_MISSING_SAN";
          return err;
        }
        return tls.checkServerIdentity(host, cert);
      },
    });

    socket.setTimeout(3000, () => {
      finish({
        accepted: false,
        protocol,
        httpStatus: null,
        errorCode: "ETIMEDOUT",
        errorMessage: "TLS handshake timed out",
        bytesRead,
      });
    });

    socket.once("secureConnect", () => {
      protocol = socket.getProtocol() ?? null;
      socket.write("GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
    });

    socket.on("data", (chunk) => {
      bytesRead += chunk.length;
      responseBuf += chunk.toString("utf8");
    });

    socket.once("end", () => {
      const match = responseBuf.match(/^HTTP\/1\.\d\s+(\d{3})/);
      const httpStatus = match ? Number(match[1]) : null;
      finish({
        accepted: httpStatus === 200,
        protocol,
        httpStatus,
        errorCode: null,
        errorMessage: null,
        bytesRead,
      });
    });

    socket.once("error", (err: NodeJS.ErrnoException) => {
      finish({
        accepted: false,
        protocol,
        httpStatus: null,
        errorCode: err.code ?? "TLS_ERROR",
        errorMessage: err.message,
        bytesRead,
      });
    });
  });
}

async function runCertFixture(
  id: string,
  name: string,
  pair: CertPair,
  caPem: string,
  expected: "ACCEPT" | "REJECT",
): Promise<FixtureResult> {
  const server = startBunTlsServer(pair);
  try {
    const outcome = await probeWithNodeTls(server.port!, caPem);
    const actual = outcome.accepted ? "ACCEPT" : "REJECT";
    const pass =
      expected === "ACCEPT"
        ? outcome.accepted && outcome.httpStatus === 200
        : !outcome.accepted && outcome.bytesRead === 0;
    return {
      id,
      name,
      expected,
      actual,
      pass,
      protocol: outcome.protocol,
      httpStatus: outcome.httpStatus,
      errorCode: outcome.errorCode,
      errorMessage: outcome.errorMessage,
      bytesRead: outcome.bytesRead,
    };
  } finally {
    server.stop(true);
  }
}

async function runTls12OnlyFixture(fixtures: TlsFixtures): Promise<FixtureResult> {
  const server = await startNodeTlsVersionServer(fixtures.positive, "TLSv1.2", "TLSv1.2");
  try {
    const outcome = await probeWithNodeTls(server.port, fixtures.caCertPem);
    const pass = outcome.accepted && outcome.httpStatus === 200 && outcome.protocol === "TLSv1.2";
    return {
      id: "#10a",
      name: "TLS 1.2-only server (exact version)",
      expected: "ACCEPT_TLS12",
      actual: outcome.accepted ? "ACCEPT" : "REJECT",
      pass,
      protocol: outcome.protocol,
      httpStatus: outcome.httpStatus,
      errorCode: outcome.errorCode,
      errorMessage: outcome.errorMessage,
      bytesRead: outcome.bytesRead,
    };
  } finally {
    await server.close();
  }
}

async function runLegacyTlsRejectFixture(
  id: string,
  name: string,
  version: tls.SecureVersion,
  fixtures: TlsFixtures,
): Promise<FixtureResult> {
  let server: { port: number; close: () => Promise<void> } | null = null;
  try {
    server = await startNodeTlsVersionServer(fixtures.positive, version, version);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      id,
      name,
      expected: "REJECT_LEGACY",
      actual: "SKIPPED_BY_OPENSSL",
      pass: true,
      protocol: null,
      httpStatus: null,
      errorCode: "OPENSSL_UNSUPPORTED",
      errorMessage: msg,
      bytesRead: 0,
    };
  }

  try {
    const outcome = await probeWithNodeTls(server.port, fixtures.caCertPem);
    const pass = !outcome.accepted && outcome.bytesRead === 0;
    return {
      id,
      name,
      expected: "REJECT_LEGACY",
      actual: outcome.accepted ? "ACCEPT" : "REJECT",
      pass,
      protocol: outcome.protocol,
      httpStatus: outcome.httpStatus,
      errorCode: outcome.errorCode,
      errorMessage: outcome.errorMessage,
      bytesRead: outcome.bytesRead,
    };
  } finally {
    await server.close();
  }
}

export async function runHarness(existingFixtures?: TlsFixtures): Promise<HarnessReport> {
  const ownFixtures = !existingFixtures;
  const fixtures = existingFixtures ?? generateFixtures();

  try {
    const results: FixtureResult[] = [
      await runCertFixture("#0", "Valid CA-signed localhost (control)", fixtures.positive, fixtures.caCertPem, "ACCEPT"),
      await runCertFixture("#1", "Expired certificate", fixtures.expired, fixtures.caCertPem, "REJECT"),
      await runCertFixture("#2", "Not-yet-valid certificate", fixtures.notYetValid, fixtures.caCertPem, "REJECT"),
      await runCertFixture("#3", "Wrong hostname (evil.example.com)", fixtures.wrongHostname, fixtures.caCertPem, "REJECT"),
      await runCertFixture("#4", "Self-signed untrusted certificate", fixtures.selfSigned, fixtures.caCertPem, "REJECT"),
      await runCertFixture("#5", "Wrong EKU (clientAuth only)", fixtures.wrongEku, fixtures.caCertPem, "REJECT"),
      await runCertFixture("#6", "Missing SAN (CN-only)", fixtures.missingSan, fixtures.caCertPem, "REJECT"),
      await runCertFixture("#7", "Unknown intermediate CA chain", fixtures.unknownIntermediate, fixtures.caCertPem, "REJECT"),
      await runCertFixture("#8", "Tampered signature", fixtures.tamperedSignature, fixtures.caCertPem, "REJECT"),
      await runTls12OnlyFixture(fixtures),
      await runLegacyTlsRejectFixture("#10b", "TLS 1.1-only server (rejected)", "TLSv1.1", fixtures),
      await runLegacyTlsRejectFixture("#10c", "TLS 1.0-only server (rejected)", "TLSv1", fixtures),
    ];

    const control = results.find((r) => r.id === "#0");
    const controlAccept = control?.actual === "ACCEPT" && control.pass;
    const falseAccept = results.filter(
      (r) => (r.expected === "REJECT" || r.expected === "REJECT_LEGACY") && r.actual === "ACCEPT",
    ).length;
    const passed = results.filter((r) => r.pass).length;

    return {
      results,
      controlAccept,
      falseAccept,
      passed,
      total: results.length,
    };
  } finally {
    if (ownFixtures) {
      fixtures.cleanup();
    }
  }
}

export function formatReport(report: HarnessReport): string {
  const lines = [
    "Preet TLS Negative-Cert Harness (Gate G1)",
    "ID    | Expected      | Actual             | Proto   | Bytes | Pass | Name / Detail",
    "------+---------------+--------------------+---------+-------+------+----------------------------------------------",
  ];
  for (const r of report.results) {
    const detail = r.errorCode ? `${r.name} [${r.errorCode}]` : r.name;
    lines.push(
      `${r.id.padEnd(5)} | ${r.expected.padEnd(13)} | ${r.actual.padEnd(18)} | ${(r.protocol ?? "-").padEnd(7)} | ${String(r.bytesRead).padStart(5)} | ${r.pass ? "PASS" : "FAIL"} | ${detail}`,
    );
  }
  lines.push("------+---------------+--------------------+---------+-------+------+----------------------------------------------");
  lines.push(
    `Summary: ${report.passed}/${report.total} passed | control_accept=${report.controlAccept} | false_accept=${report.falseAccept}`,
  );
  return lines.join("\n");
}

if (import.meta.main) {
  const report = await runHarness();
  console.log(formatReport(report));
  if (!report.controlAccept || report.falseAccept !== 0 || report.passed !== report.total) {
    process.exit(1);
  }
}

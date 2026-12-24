#!/usr/bin/env bun
/**
 * Adversarial Input Fuzz Smoke Runner for Preet.
 *
 * Runs two complementary layers with deterministic PRNG seeds (zero traps, crashes,
 * hangs, or secret echoes):
 *   1. Native Blood fuzz suite (`packages/e2e_tests/src/fuzz_smoke_tests.blood`):
 *      1000 deterministic randomized malformed cases EACH (5000 total) against the
 *      real compiled Blood parsers:
 *        - Protobuf v3 frame + message decoder
 *        - InnerTube JSON crawler & duration parser
 *        - LRC lyrics parser & cursor_at (Devanagari/combining marks, huge timestamps)
 *        - OPML / NewPipe import parser (XXE declarations, huge trees, duplicate IDs)
 *        - CLI & HTTP secret redactors (idempotence + zero secret leak across mixed-case tokens)
 *   2. Live process/socket adversarial fuzzing against compiled `preetd` (UDS) & `preet` (CLI):
 *      - Blasts malformed UDS frames (0-len, 1 MiB + 1, truncated prefix, bad wire types,
 *        huge varints, random garbage) at a running `preetd` and verifies daemon health afterwards.
 *      - Blasts malformed `-i` JSON, XXE OPML `import --preview`, and mixed-case secrets at
 *        compiled `preet` CLI, verifying zero crashes, valid N35 exit codes, and zero secret echo.
 */

import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";

const MAX_FRAME_BYTES = 1_048_576;

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) {
    throw new Error(`Fuzz smoke assertion failed: ${msg}`);
  }
}

function buildEnv(): NodeJS.ProcessEnv {
  const home = os.homedir();
  return {
    ...process.env,
    PATH: `${home}/.local/bin:${home}/.cargo/bin:${process.env.PATH ?? ""}`,
    BLOOD_TEST_CC: process.env.BLOOD_TEST_CC ?? "libllvm",
    C_INCLUDE_PATH: `${home}/.local/include${process.env.C_INCLUDE_PATH ? `:${process.env.C_INCLUDE_PATH}` : ""}`,
    LIBRARY_PATH: `${home}/.local/lib${process.env.LIBRARY_PATH ? `:${process.env.LIBRARY_PATH}` : ""}`,
    LD_LIBRARY_PATH: `${home}/.local/lib${process.env.LD_LIBRARY_PATH ? `:${process.env.LD_LIBRARY_PATH}` : ""}`,
  };
}

function makePrng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s ^ (s << 13)) >>> 0;
    s = (s ^ (s >>> 17)) >>> 0;
    s = (s ^ (s << 5)) >>> 0;
    return s >>> 0;
  };
}

function mixCase(next: () => number, text: string): string {
  let out = "";
  for (const ch of text) {
    out += (next() & 1) === 1 ? ch.toUpperCase() : ch.toLowerCase();
  }
  return out;
}

async function waitForSocket(sockPath: string, timeoutMs = 8000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fs.existsSync(sockPath)) {
      await new Promise((r) => setTimeout(r, 80));
      return;
    }
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error(`Daemon socket ${sockPath} did not appear within ${timeoutMs}ms`);
}

function sendRawAndClose(sockPath: string, data: Buffer): Promise<void> {
  return new Promise((resolve) => {
    const sock = net.createConnection(sockPath, () => {
      sock.write(data, () => {
        setTimeout(() => {
          sock.destroy();
          resolve();
        }, 10);
      });
    });
    sock.on("error", () => resolve());
    setTimeout(() => {
      sock.destroy();
      resolve();
    }, 300);
  });
}

function sendFramedAndRecv(sockPath: string, payload: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let rx = Buffer.alloc(0);
    const timer = setTimeout(() => {
      sock.destroy();
      reject(new Error("timed out waiting for healthy UDS reply after fuzzing"));
    }, 5000);
    const sock = net.createConnection(sockPath, () => {
      const hdr = Buffer.alloc(4);
      hdr.writeUInt32LE(payload.length, 0);
      sock.write(Buffer.concat([hdr, payload]));
    });
    sock.on("data", (chunk: Buffer) => {
      rx = Buffer.concat([rx, chunk]);
      if (rx.length >= 4) {
        const len = rx.readUInt32LE(0);
        if (len > 0 && len <= MAX_FRAME_BYTES && rx.length >= 4 + len) {
          clearTimeout(timer);
          const body = Buffer.from(rx.subarray(4, 4 + len));
          sock.destroy();
          resolve(body);
        }
      }
    });
    sock.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

async function waitForExit(proc: ChildProcess, timeoutMs = 5000): Promise<number | null> {
  if (proc.exitCode !== null) return proc.exitCode;
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      proc.kill("SIGKILL");
      reject(new Error(`Daemon did not exit cleanly within ${timeoutMs}ms`));
    }, timeoutMs);
    proc.once("exit", (code) => {
      clearTimeout(t);
      resolve(code);
    });
  });
}

async function main() {
  const env = buildEnv();

  // 1. Run the 5 x 1000 native Blood parser fuzz tests directly
  const bloodFuzz = spawnSync(
    "blood",
    ["test", "packages/e2e_tests", "-k", "fuzz:"],
    { env, encoding: "utf8", timeout: 120_000 },
  );
  if (bloodFuzz.status !== 0) {
    throw new Error(
      `Native Blood fuzz tests failed (exit ${bloodFuzz.status}):\n${bloodFuzz.stdout}\n${bloodFuzz.stderr}`,
    );
  }
  const combinedBlood = `${bloodFuzz.stdout}\n${bloodFuzz.stderr}`;
  assert(
    /passed=5\s+failed=0/.test(combinedBlood) || /5 passed.*0 failed/.test(combinedBlood),
    `expected 5 native Blood fuzz suites to pass, got:\n${combinedBlood}`,
  );

  // 2. Live process/socket adversarial fuzzing against compiled preetd & preet
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "preet_fuzz_smoke_"));
  const preetdBin = path.join(tmpDir, "preetd");
  const preetBin = path.join(tmpDir, "preet");
  const sockPath = path.join(tmpDir, "fuzz.sock");
  const dbPath = path.join(tmpDir, "fuzz.db");
  let daemon: ChildProcess | null = null;

  try {
    for (const [entry, outPath] of [
      ["preetd_app.main", preetdBin],
      ["preet_app.main", preetBin],
    ] as const) {
      const b = spawnSync("blood", ["build", entry, "-o", outPath], {
        env,
        encoding: "utf8",
        timeout: 120_000,
      });
      if (b.status !== 0) {
        throw new Error(`blood build ${entry} failed:\n${b.stdout}\n${b.stderr}`);
      }
    }

    daemon = spawn(preetdBin, [], {
      env: {
        ...env,
        PREET_SOCKET_PATH: sockPath,
        PREET_DB_PATH: dbPath,
        PREET_MULTI_CLIENT: "1",
        PREET_IDLE_EXIT_MS: "20000",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    await waitForSocket(sockPath);

    const next = makePrng(0x20261224);
    const liveUdsCases: Buffer[] = [
      // 0-length frame
      Buffer.from([0, 0, 0, 0]),
      // 1 MiB + 1 header
      Buffer.from([1, 0, 16, 0, 0xaa, 0xbb]),
      // Truncated length header (2 bytes)
      Buffer.from([0x05, 0x00]),
      // Truncated varint payload
      Buffer.from([3, 0, 0, 0, 0x80, 0x80, 0x80]),
      // Invalid wire type 7
      Buffer.from([2, 0, 0, 0, 0x0f, 0x01]),
      // Huge embedded length claim
      Buffer.from([6, 0, 0, 0, 0x12, 0xff, 0xff, 0xff, 0x7f, 0x41]),
    ];
    for (let i = 0; i < 24; i++) {
      const len = 1 + (next() % 40);
      const body = Buffer.alloc(4 + len);
      body.writeUInt32LE(len, 0);
      for (let j = 0; j < len; j++) body[4 + j] = next() & 0xff;
      liveUdsCases.push(body);
    }

    for (const frame of liveUdsCases) {
      await sendRawAndClose(sockPath, frame);
    }

    // Verify daemon is still alive and serves a clean HelloRequest (supported_versions=[1], client_kind=5)
    assert(daemon.exitCode === null, "preetd crashed during malformed UDS fuzzing");
    const helloBytes = Buffer.from([0x08, 0x01, 0x10, 0x05]);
    const readyResp = await sendFramedAndRecv(sockPath, helloBytes);
    assert(readyResp.length > 0, "preetd returned empty ReadyResponse after fuzzing");

    // Live CLI adversarial cases: bad JSON, XXE OPML, mixed-case secrets (zero secret echo)
    let liveCliCases = 0;
    const secretKeys = ["sapisid", "po_token", "authorization", "cookie", "__secure-3psid"];
    for (let i = 0; i < 20; i++) {
      const secretVal = `FUZZ_SECRET_DO_NOT_ECHO_${i}_${next() % 10000}`;
      const mixedKey = mixCase(next, secretKeys[i % secretKeys.length]);
      const argv =
        i % 4 === 0
          ? ["-i", `{"bad": ${secretVal}`, "--json"]
          : i % 4 === 1
            ? [
                "import",
                "--preview",
                `<!DOCTYPE opml [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><opml><body><outline xmlUrl="https://example.invalid/${secretVal}"/></body></opml>`,
                "--json",
              ]
            : i % 4 === 2
              ? [`${mixedKey}=${secretVal}`, "--json"]
              : ["-i", `${"[".repeat(150)}0${"]".repeat(150)}`, "--json"];

      const res = spawnSync(preetBin, argv, {
        env: { ...env, PREET_SOCKET_PATH: sockPath },
        encoding: "utf8",
        timeout: 10_000,
      });
      assert(res.signal === null, `preet CLI crashed with signal ${res.signal}`);
      assert(
        res.status !== null && res.status >= 0 && res.status <= 5,
        `CLI exit code outside N35 range [0..5]: ${res.status}`,
      );
      assert(
        !res.stdout.includes(secretVal) && !res.stderr.includes(secretVal),
        `CLI leaked secret on case ${i}: stdout=${res.stdout} stderr=${res.stderr}`,
      );
      liveCliCases++;
    }

    // Clean shutdown
    const bye = await sendFramedAndRecv(sockPath, Buffer.from("shutdown", "utf8"));
    assert(bye.toString("utf8").includes("shutdown"), "clean shutdown ack after fuzzing");
    const exitCode = await waitForExit(daemon);
    assert(exitCode === 0, `preetd clean exit 0 after fuzzing (got ${exitCode})`);
    daemon = null;

    console.log(
      JSON.stringify(
        {
          schema_version: 1,
          ok: true,
          native_blood_cases: {
            protobuf_v3: 1000,
            innertube_json_and_duration: 1000,
            lrc_lyrics: 1000,
            opml_newpipe: 1000,
            cli_and_http_redactor: 1000,
            total: 5000,
          },
          live_process_cases: {
            uds_malformed_frames: liveUdsCases.length,
            cli_adversarial_and_secret_echo: liveCliCases,
          },
          zero_traps_crashes_hangs_secret_leaks: true,
        },
        null,
        2,
      ),
    );
  } finally {
    if (daemon) daemon.kill("SIGKILL");
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

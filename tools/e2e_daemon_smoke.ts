#!/usr/bin/env bun
/**
 * Two-client real Unix Domain Socket (UDS) E2E smoke test for `preetd` + `preet`.
 *
 * Verifies:
 * 1. Native compilation of `apps/preetd` and `apps/preet` via `blood build`.
 * 2. Live multi-client `preetd` over temp `PREET_SOCKET_PATH` + SQLite WAL `PREET_DB_PATH`.
 * 3. Two simultaneous UDS clients completing Protobuf v3 `HelloRequest` -> `ReadyResponse`.
 * 4. `enqueue`, `Play`, `SeekMs(42000)`, `SetVolume(2.0)`, and `Pause` commands broadcast
 *    to BOTH clients with monotonic N38 `epoch`/`seq`, 200% boost volume, and N39 `PlaybackAnchor`.
 * 5. Compiled `preet` CLI over live UDS: `--json` (`"schema_version": 1`), `--show-source`,
 *    `probe`, `-i <json>` zero secret echo, and N35 exit codes (`0`, `1`, `2`).
 * 6. Clean daemon shutdown + restart against the same `PREET_DB_PATH` recovering persisted
 *    200% volume and queue state cleanly.
 */

import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";

const MAX_FRAME_BYTES = 1_048_576;

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) {
    throw new Error(`E2E assertion failed: ${msg}`);
  }
}

// --- Minimal Protobuf v3 encoder/decoder matching proto/preet_ipc.proto ---

function encodeVarint(val: bigint | number): number[] {
  let v = typeof val === "bigint" ? val : BigInt(val >>> 0);
  if (v < 0n) v = BigInt.asUintN(64, v);
  const out: number[] = [];
  do {
    let byte = Number(v & 0x7fn);
    v >>= 7n;
    if (v !== 0n) byte |= 0x80;
    out.push(byte);
  } while (v !== 0n);
  return out;
}

function encodeTag(field: number, wireType: number): number[] {
  return encodeVarint((field << 3) | wireType);
}

function encodeVarintField(field: number, val: bigint | number): number[] {
  return [...encodeTag(field, 0), ...encodeVarint(val)];
}

function encodeFloatField(field: number, val: number): number[] {
  const buf = Buffer.alloc(4);
  buf.writeFloatLE(val, 0);
  return [...encodeTag(field, 5), ...buf];
}

function encodeHelloRequest(clientKind: number, knownEpoch = 0n, lastSeq = 0n): Buffer {
  const bytes = [
    ...encodeVarintField(1, 1), // supported_versions = [1]
    ...encodeVarintField(2, clientKind),
    ...(knownEpoch > 0n ? encodeVarintField(3, knownEpoch) : []),
    ...(lastSeq > 0n ? encodeVarintField(4, lastSeq) : []),
  ];
  return Buffer.from(bytes);
}

function encodeCommandEnvelope(
  requestId: number,
  cmd:
    | { kind: "play" }
    | { kind: "pause" }
    | { kind: "seek_ms"; posMs: number }
    | { kind: "set_volume"; level: number },
): Buffer {
  const bytes = [...encodeVarintField(1, requestId)];
  if (cmd.kind === "play") bytes.push(...encodeVarintField(10, 1));
  else if (cmd.kind === "pause") bytes.push(...encodeVarintField(11, 1));
  else if (cmd.kind === "seek_ms") bytes.push(...encodeVarintField(16, cmd.posMs));
  else if (cmd.kind === "set_volume") bytes.push(...encodeFloatField(17, cmd.level));
  return Buffer.from(bytes);
}

interface ProtoField {
  field: number;
  wireType: number;
  varint?: bigint;
  bytes?: Buffer;
  fixed32?: number;
}

function decodeProtoFields(buf: Buffer): ProtoField[] {
  const fields: ProtoField[] = [];
  let off = 0;
  const readVarint = (): bigint => {
    let shift = 0n;
    let out = 0n;
    while (off < buf.length) {
      const b = buf[off++];
      out |= BigInt(b & 0x7f) << shift;
      if ((b & 0x80) === 0) return out;
      shift += 7n;
    }
    throw new Error("truncated varint");
  };
  while (off < buf.length) {
    const tag = Number(readVarint());
    const field = tag >>> 3;
    const wireType = tag & 0x7;
    if (wireType === 0) {
      fields.push({ field, wireType, varint: readVarint() });
    } else if (wireType === 2) {
      const len = Number(readVarint());
      const slice = buf.subarray(off, off + len);
      off += len;
      fields.push({ field, wireType, bytes: slice });
    } else if (wireType === 5) {
      const u32 = buf.readUInt32LE(off);
      off += 4;
      fields.push({ field, wireType, fixed32: u32 });
    } else if (wireType === 1) {
      off += 8;
    } else {
      throw new Error(`unsupported wire type ${wireType}`);
    }
  }
  return fields;
}

function u32ToFloat(u32: number): number {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(u32 >>> 0, 0);
  return b.readFloatLE(0);
}

function decodePlayerState(buf: Buffer) {
  const fields = decodeProtoFields(buf);
  let status = 0;
  let currentTrackId = "";
  let requestedVolume = 0;
  for (const f of fields) {
    if (f.field === 1 && f.varint !== undefined) status = Number(f.varint);
    else if (f.field === 3 && f.bytes) currentTrackId = f.bytes.toString("utf8");
    else if (f.field === 6 && f.fixed32 !== undefined) requestedVolume = u32ToFloat(f.fixed32);
  }
  return { status, currentTrackId, requestedVolume };
}

function decodePlaybackAnchor(buf: Buffer) {
  const fields = decodeProtoFields(buf);
  let epoch = 0n;
  let sequence = 0n;
  let positionMs = 0n;
  let playing = false;
  for (const f of fields) {
    if (f.field === 1 && f.varint !== undefined) epoch = f.varint;
    else if (f.field === 2 && f.varint !== undefined) sequence = f.varint;
    else if (f.field === 5 && f.varint !== undefined) positionMs = f.varint;
    else if (f.field === 9 && f.varint !== undefined) playing = f.varint !== 0n;
  }
  return { epoch, sequence, positionMs, playing };
}

function decodeQueueSnapshot(buf: Buffer) {
  const fields = decodeProtoFields(buf);
  let queueRev = 0n;
  const trackIds: string[] = [];
  for (const f of fields) {
    if (f.field === 1 && f.varint !== undefined) queueRev = f.varint;
    else if (f.field === 4 && f.bytes) {
      for (const ef of decodeProtoFields(f.bytes)) {
        if (ef.field === 2 && ef.bytes) {
          for (const tf of decodeProtoFields(ef.bytes)) {
            if (tf.field === 1 && tf.bytes) trackIds.push(tf.bytes.toString("utf8"));
          }
        }
      }
    }
  }
  return { queueRev, trackIds };
}

function decodeReadyResponse(buf: Buffer) {
  const fields = decodeProtoFields(buf);
  let protocolVersion = 0;
  let epoch = 0n;
  let seq = 0n;
  let maxVolume = 0;
  let hasLimiter = false;
  let player = { status: 0, currentTrackId: "", requestedVolume: 0 };
  let queue = { queueRev: 0n, trackIds: [] as string[] };
  for (const f of fields) {
    if (f.field === 1 && f.varint !== undefined) protocolVersion = Number(f.varint);
    else if (f.field === 2 && f.varint !== undefined) epoch = f.varint;
    else if (f.field === 3 && f.varint !== undefined) seq = f.varint;
    else if (f.field === 4 && f.bytes) {
      for (const cf of decodeProtoFields(f.bytes)) {
        if (cf.field === 1 && cf.fixed32 !== undefined) maxVolume = u32ToFloat(cf.fixed32);
        else if (cf.field === 2 && cf.varint !== undefined) hasLimiter = cf.varint !== 0n;
      }
    } else if (f.field === 6 && f.bytes) {
      player = decodePlayerState(f.bytes);
    } else if (f.field === 7 && f.bytes) {
      queue = decodeQueueSnapshot(f.bytes);
    }
  }
  return { protocolVersion, epoch, seq, maxVolume, hasLimiter, player, queue };
}

function decodeEventEnvelope(buf: Buffer) {
  const fields = decodeProtoFields(buf);
  let epoch = 0n;
  let seq = 0n;
  let playerChanged: ReturnType<typeof decodePlayerState> | undefined;
  let playbackAnchor: ReturnType<typeof decodePlaybackAnchor> | undefined;
  let queueChanged: ReturnType<typeof decodeQueueSnapshot> | undefined;
  for (const f of fields) {
    if (f.field === 1 && f.varint !== undefined) epoch = f.varint;
    else if (f.field === 2 && f.varint !== undefined) seq = f.varint;
    else if (f.field === 10 && f.bytes) playerChanged = decodePlayerState(f.bytes);
    else if (f.field === 11 && f.bytes) playbackAnchor = decodePlaybackAnchor(f.bytes);
    else if (f.field === 12 && f.bytes) queueChanged = decodeQueueSnapshot(f.bytes);
  }
  return { epoch, seq, playerChanged, playbackAnchor, queueChanged };
}

// --- Length-delimited [u32_le][payload] UDS Client ---

class FramedUdsClient {
  private sock: net.Socket;
  private rxBuf = Buffer.alloc(0);
  private frames: Buffer[] = [];
  private waiters: Array<(buf: Buffer) => void> = [];

  private constructor(sock: net.Socket) {
    this.sock = sock;
    sock.on("data", (chunk: Buffer) => {
      this.rxBuf = Buffer.concat([this.rxBuf, chunk]);
      while (this.rxBuf.length >= 4) {
        const len = this.rxBuf.readUInt32LE(0);
        if (len === 0 || len > MAX_FRAME_BYTES) {
          throw new Error(`Invalid frame length from daemon: ${len}`);
        }
        if (this.rxBuf.length < 4 + len) break;
        const payload = Buffer.from(this.rxBuf.subarray(4, 4 + len));
        this.rxBuf = this.rxBuf.subarray(4 + len);
        const w = this.waiters.shift();
        if (w) w(payload);
        else this.frames.push(payload);
      }
    });
  }

  static connect(sockPath: string): Promise<FramedUdsClient> {
    return new Promise((resolve, reject) => {
      const sock = net.createConnection(sockPath, () => resolve(new FramedUdsClient(sock)));
      sock.once("error", reject);
    });
  }

  send(payload: Buffer | string): void {
    const raw = typeof payload === "string" ? Buffer.from(payload, "utf8") : payload;
    const hdr = Buffer.alloc(4);
    hdr.writeUInt32LE(raw.length, 0);
    this.sock.write(Buffer.concat([hdr, raw]));
  }

  nextFrame(timeoutMs = 5000): Promise<Buffer> {
    const queued = this.frames.shift();
    if (queued) return Promise.resolve(queued);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.indexOf(onFrame);
        if (idx >= 0) this.waiters.splice(idx, 1);
        reject(new Error(`Timed out after ${timeoutMs}ms waiting for UDS frame`));
      }, timeoutMs);
      const onFrame = (buf: Buffer) => {
        clearTimeout(timer);
        resolve(buf);
      };
      this.waiters.push(onFrame);
    });
  }

  async waitForEvent(
    pred: (ev: ReturnType<typeof decodeEventEnvelope>) => boolean,
    timeoutMs = 5000,
  ): Promise<ReturnType<typeof decodeEventEnvelope>> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const raw = await this.nextFrame(Math.max(100, deadline - Date.now()));
      const ev = decodeEventEnvelope(raw);
      if (pred(ev)) return ev;
    }
    throw new Error("Timed out waiting for matching EventEnvelope");
  }

  close(): void {
    this.sock.end();
    this.sock.destroy();
  }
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

function buildBinary(entry: string, outPath: string, env: NodeJS.ProcessEnv): void {
  const res = spawnSync("blood", ["build", entry, "-o", outPath], {
    env,
    encoding: "utf8",
  });
  if (res.status !== 0) {
    throw new Error(`blood build ${entry} failed (exit ${res.status}):\n${res.stdout}\n${res.stderr}`);
  }
}

function spawnDaemon(
  preetdBin: string,
  sockPath: string,
  dbPath: string,
  env: NodeJS.ProcessEnv,
): ChildProcess {
  return spawn(preetdBin, [], {
    env: {
      ...env,
      PREET_SOCKET_PATH: sockPath,
      PREET_DB_PATH: dbPath,
      PREET_MULTI_CLIENT: "1",
      PREET_IDLE_EXIT_MS: "20000",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

async function waitForExit(proc: ChildProcess, timeoutMs = 5000): Promise<number | null> {
  if (proc.exitCode !== null) return proc.exitCode;
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      proc.kill("SIGKILL");
      reject(new Error(`Process did not exit within ${timeoutMs}ms`));
    }, timeoutMs);
    proc.once("exit", (code) => {
      clearTimeout(t);
      resolve(code);
    });
  });
}

async function main() {
  const env = buildEnv();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "preet_e2e_smoke_"));
  const preetdBin = path.join(tmpDir, "preetd");
  const preetBin = path.join(tmpDir, "preet");
  const sock1 = path.join(tmpDir, "daemon1.sock");
  const sock2 = path.join(tmpDir, "daemon2.sock");
  const dbPath = path.join(tmpDir, "preet.db");

  let daemon1: ChildProcess | null = null;
  let daemon2: ChildProcess | null = null;

  try {
    console.log("[e2e] building native preetd and preet binaries...");
    buildBinary("preetd_app.main", preetdBin, env);
    buildBinary("preet_app.main", preetBin, env);

    console.log("[e2e] launching preetd (instance 1) with UDS + SQLite WAL...");
    daemon1 = spawnDaemon(preetdBin, sock1, dbPath, env);
    let d1Err = "";
    daemon1.stderr?.on("data", (d) => (d1Err += d.toString()));
    await waitForSocket(sock1);

    // Connect 2 simultaneous Protobuf v3 clients
    const c1 = await FramedUdsClient.connect(sock1);
    const c2 = await FramedUdsClient.connect(sock1);

    c1.send(encodeHelloRequest(1)); // BloodUi
    c2.send(encodeHelloRequest(2)); // NshDesktop
    const ready1 = decodeReadyResponse(await c1.nextFrame());
    const ready2 = decodeReadyResponse(await c2.nextFrame());

    assert(ready1.protocolVersion === 1, "c1 protocol_version == 1");
    assert(ready2.protocolVersion === 1, "c2 protocol_version == 1");
    assert(ready1.epoch >= 1n && ready1.epoch === ready2.epoch, "both clients share daemon epoch");
    assert(Math.abs(ready1.maxVolume - 2.0) < 0.001, `max_volume == 2.0 (got ${ready1.maxVolume})`);
    assert(ready1.hasLimiter === true, "limiter available == true");
    console.log(`[e2e] handshake ok for 2 simultaneous clients (epoch=${ready1.epoch}, max_vol=${ready1.maxVolume})`);

    // Enqueue a track via a 3rd control connection; verify both c1 and c2 receive QueueChanged
    const ctrl = await FramedUdsClient.connect(sock1);
    ctrl.send("enqueue trk_1 Raag_Yaman");
    const enqResp = (await ctrl.nextFrame()).toString("utf8");
    assert(enqResp.startsWith("ok: enqueued trk_1"), `enqueue response: ${enqResp}`);

    const [qEv1, qEv2] = await Promise.all([
      c1.waitForEvent((e) => e.queueChanged !== undefined && e.queueChanged.trackIds.includes("trk_1")),
      c2.waitForEvent((e) => e.queueChanged !== undefined && e.queueChanged.trackIds.includes("trk_1")),
    ]);
    assert(qEv1.epoch === ready1.epoch && qEv2.epoch === ready1.epoch, "queue event epoch matches");
    assert(qEv1.seq > ready1.seq && qEv2.seq === qEv1.seq, "monotonic N38 seq across both clients");

    // Send Play -> SeekMs(42000) -> SetVolume(2.0) -> Pause via Protobuf v3 CommandEnvelope
    c1.send(encodeCommandEnvelope(10, { kind: "play" }));
    const [play1, play2] = await Promise.all([
      c1.waitForEvent((e) => e.playerChanged !== undefined && e.playerChanged.status === 2),
      c2.waitForEvent((e) => e.playerChanged !== undefined && e.playerChanged.status === 2),
    ]);
    assert(play1.seq > qEv1.seq && play2.seq === play1.seq, "play event seq monotonic");

    c1.send(encodeCommandEnvelope(11, { kind: "seek_ms", posMs: 42000 }));
    const [seek1, seek2] = await Promise.all([
      c1.waitForEvent((e) => e.playbackAnchor !== undefined && e.playbackAnchor.positionMs === 42000n),
      c2.waitForEvent((e) => e.playbackAnchor !== undefined && e.playbackAnchor.positionMs === 42000n),
    ]);
    assert(seek1.seq >= play1.seq && seek2.seq === seek1.seq, "seek anchor delivered to both clients");

    c1.send(encodeCommandEnvelope(12, { kind: "set_volume", level: 2.0 }));
    const [vol1, vol2] = await Promise.all([
      c1.waitForEvent((e) => e.playerChanged !== undefined && Math.abs(e.playerChanged.requestedVolume - 2.0) < 0.01),
      c2.waitForEvent((e) => e.playerChanged !== undefined && Math.abs(e.playerChanged.requestedVolume - 2.0) < 0.01),
    ]);
    assert(vol1.seq > seek1.seq && vol2.seq === vol1.seq, "200% volume broadcast to both clients");

    c1.send(encodeCommandEnvelope(13, { kind: "pause" }));
    await Promise.all([
      c1.waitForEvent((e) => e.playerChanged !== undefined && e.playerChanged.status === 3),
      c2.waitForEvent((e) => e.playerChanged !== undefined && e.playerChanged.status === 3),
    ]);
    console.log("[e2e] 2-client protobuf play/seek/200%-boost/pause broadcast verified");

    // Verify compiled `preet` CLI against live daemon socket
    const runCli = (args: string[], sockOverride = sock1) =>
      spawnSync(preetBin, args, {
        env: { ...env, PREET_SOCKET_PATH: sockOverride },
        encoding: "utf8",
      });

    const statusRes = runCli(["status", "--json"]);
    assert(statusRes.status === 0, `preet status --json exit 0 (got ${statusRes.status}, err=${statusRes.stderr})`);
    const statusJson = JSON.parse(statusRes.stdout.trim());
    assert(statusJson.schema_version === 1 && statusJson.ok === true, "status JSON schema_version=1");
    assert(String(statusJson.message).includes("200%"), `status reports 200% volume: ${statusJson.message}`);

    const srcRes = runCli(["--show-source", "--json"]);
    assert(srcRes.status === 0, `preet --show-source exit 0`);
    assert(JSON.parse(srcRes.stdout.trim()).schema_version === 1, "--show-source schema_version=1");

    const probeRes = runCli(["probe", "--json"]);
    assert(probeRes.status === 0, `preet probe exit 0`);
    assert(JSON.parse(probeRes.stdout.trim()).schema_version === 1, "probe schema_version=1");

    const secretMarker = "SECRET_MUST_NOT_ECHO_999";
    const replayRes = runCli([
      "-i",
      `{"videoId":"dQw4w9WgXcQ","SAPISID":"${secretMarker}"}`,
      "--json",
    ]);
    assert(replayRes.status === 0, `preet -i replay exit 0 (got ${replayRes.status})`);
    assert(!replayRes.stdout.includes(secretMarker) && !replayRes.stderr.includes(secretMarker), "zero secret echo on -i");
    assert(!replayRes.stdout.includes("SAPISID"), "SAPISID never echoed on stdout");

    const usageRes = runCli(["bogus-unknown-cmd", "--json"]);
    assert(usageRes.status === 2, `invalid CLI arg returns N35 EXIT_USAGE=2 (got ${usageRes.status})`);

    const badSockRes = runCli(["status", "--json"], path.join(tmpDir, "missing.sock"));
    assert(badSockRes.status === 1, `bad socket returns N35 EXIT_RUNTIME=1 (got ${badSockRes.status})`);
    console.log("[e2e] compiled `preet` CLI --json, N35 exit codes, and zero-secret-echo verified");

    // Clean shutdown of daemon 1
    c1.close();
    c2.close();
    ctrl.send("shutdown");
    const bye = (await ctrl.nextFrame()).toString("utf8");
    assert(bye.includes("shutdown"), `shutdown ack: ${bye}`);
    ctrl.close();
    const exit1 = await waitForExit(daemon1);
    assert(exit1 === 0, `daemon 1 clean exit 0 (got ${exit1}, stderr=${d1Err})`);
    daemon1 = null;

    // Restart daemon 2 against the SAME SQLite WAL database & verify durable recovery
    console.log("[e2e] restarting preetd (instance 2) against same SQLite DB...");
    daemon2 = spawnDaemon(preetdBin, sock2, dbPath, env);
    await waitForSocket(sock2);

    const c3 = await FramedUdsClient.connect(sock2);
    c3.send(encodeHelloRequest(4)); // Tui
    const readyAfterRestart = decodeReadyResponse(await c3.nextFrame());
    assert(
      Math.abs(readyAfterRestart.player.requestedVolume - 2.0) < 0.01,
      `recovered volume == 2.0 after restart (got ${readyAfterRestart.player.requestedVolume})`,
    );
    assert(
      readyAfterRestart.queue.trackIds.includes("trk_1"),
      `recovered queue contains trk_1 (got ${JSON.stringify(readyAfterRestart.queue.trackIds)})`,
    );
    c3.send("shutdown");
    await c3.nextFrame();
    c3.close();
    const exit2 = await waitForExit(daemon2);
    assert(exit2 === 0, `daemon 2 clean exit 0 (got ${exit2})`);
    daemon2 = null;

    console.log("[e2e] PASS: 2-client UDS Protobuf v3 + CLI + SQLite WAL restart recovery verified!");
  } finally {
    if (daemon1) daemon1.kill("SIGKILL");
    if (daemon2) daemon2.kill("SIGKILL");
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

#!/usr/bin/env bun
/**
 * Independent `preetd` UDS connectivity & reconnect proof helper.
 *
 * Uses the `[u32_le length][protobuf v3 payload]` HelloRequest -> ReadyResponse
 * handshake matching `tools/e2e_daemon_smoke.ts`. Zero new deps, zero secret output.
 */

import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";

export const MAX_FRAME_BYTES = 1_048_576; // 1 MiB hard guard
const DEFAULT_TIMEOUT_MS = 1_500;

export type ProbeState = "online" | "offline" | "error";

export interface ProbeReport {
  ok: boolean;
  socketPath: string;
  state: ProbeState;
  protocolVersion?: number;
  epoch?: string;
  seq?: string;
  maxVolume?: number;
  hasLimiter?: boolean;
  error?: string;
}

export interface ReconnectHooks {
  disconnect?: () => Promise<void> | void;
  reconnect?: () => Promise<void> | void;
}

export interface ReconnectReport {
  ok: boolean;
  socketPath: string;
  state: ProbeState;
  initial: ProbeReport;
  disconnected: ProbeReport;
  reconnected: ProbeReport;
  error?: string;
}

// --- Minimal Protobuf v3 encoder/decoder matching tools/e2e_daemon_smoke.ts ---

export function encodeVarint(val: bigint | number): number[] {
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

function encodeVarintField(field: number, val: bigint | number): number[] {
  return [...encodeVarint((field << 3) | 0), ...encodeVarint(val)];
}

export function encodeHelloRequest(clientKind = 1, knownEpoch = 0n, lastSeq = 0n): Buffer {
  const bytes = [
    ...encodeVarintField(1, 1), // supported_versions = [1]
    ...encodeVarintField(2, clientKind),
    ...(knownEpoch > 0n ? encodeVarintField(3, knownEpoch) : []),
    ...(lastSeq > 0n ? encodeVarintField(4, lastSeq) : []),
  ];
  return Buffer.from(bytes);
}

export function framePayload(payload: Buffer): Buffer {
  const hdr = Buffer.alloc(4);
  hdr.writeUInt32LE(payload.length, 0);
  return Buffer.concat([hdr, payload]);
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
      if (len < 0 || off + len > buf.length) throw new Error("truncated length-delimited field");
      fields.push({ field, wireType, bytes: buf.subarray(off, off + len) });
      off += len;
    } else if (wireType === 5) {
      if (off + 4 > buf.length) throw new Error("truncated fixed32 field");
      fields.push({ field, wireType, fixed32: buf.readUInt32LE(off) });
      off += 4;
    } else if (wireType === 1) {
      if (off + 8 > buf.length) throw new Error("truncated fixed64 field");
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

export function decodeReadyResponse(buf: Buffer) {
  const fields = decodeProtoFields(buf);
  let protocolVersion = 0;
  let epoch = 0n;
  let seq = 0n;
  let maxVolume: number | undefined;
  let hasLimiter: boolean | undefined;
  for (const f of fields) {
    if (f.field === 1 && f.varint !== undefined) protocolVersion = Number(f.varint);
    else if (f.field === 2 && f.varint !== undefined) epoch = f.varint;
    else if (f.field === 3 && f.varint !== undefined) seq = f.varint;
    else if (f.field === 4 && f.bytes) {
      for (const cf of decodeProtoFields(f.bytes)) {
        if (cf.field === 1 && cf.fixed32 !== undefined) maxVolume = u32ToFloat(cf.fixed32);
        else if (cf.field === 2 && cf.varint !== undefined) hasLimiter = cf.varint !== 0n;
      }
    }
  }
  return { protocolVersion, epoch, seq, maxVolume, hasLimiter };
}

function sanitizeError(raw: unknown): string {
  const msg = raw instanceof Error ? raw.message : String(raw);
  return msg
    .replace(/https?:\/\/\S+/gi, "[url-redacted]")
    .replace(/(SAPISID|SID|HSID|SSID|APISID|__Secure-[^=;\s]+|cookie|authorization|poToken|po_token)\s*[:=]\s*\S+/gi, "$1=[redacted]")
    .slice(0, 240);
}

function isOfflineCode(code: string | undefined): boolean {
  return (
    code === "ENOENT" ||
    code === "ECONNREFUSED" ||
    code === "ENOTSOCK" ||
    code === "EACCES" ||
    code === "ECONNRESET"
  );
}

/**
 * Probe a `preetd` Unix Domain Socket using a single framed HelloRequest -> ReadyResponse handshake.
 * Never throws; returns a structured ProbeReport.
 */
export function probePreetdSocket(
  socketPath: string,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<ProbeReport> {
  if (!socketPath || socketPath.trim().length === 0) {
    return Promise.resolve({
      ok: false,
      socketPath,
      state: "offline",
      error: "socket path is empty",
    });
  }

  return new Promise<ProbeReport>((resolve) => {
    let settled = false;
    let rxBuf = Buffer.alloc(0);
    let sock: net.Socket | null = null;

    const finish = (report: ProbeReport) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (sock) {
        sock.removeAllListeners();
        sock.destroy();
        sock = null;
      }
      resolve(report);
    };

    const timer = setTimeout(() => {
      finish({
        ok: false,
        socketPath,
        state: "offline",
        error: `timed out after ${timeoutMs}ms`,
      });
    }, timeoutMs);

    try {
      sock = net.createConnection(socketPath);
    } catch (err) {
      finish({
        ok: false,
        socketPath,
        state: "offline",
        error: sanitizeError(err),
      });
      return;
    }

    sock.on("connect", () => {
      try {
        sock?.write(framePayload(encodeHelloRequest(1)));
      } catch (err) {
        finish({
          ok: false,
          socketPath,
          state: "error",
          error: sanitizeError(err),
        });
      }
    });

    sock.on("data", (chunk: Buffer) => {
      rxBuf = Buffer.concat([rxBuf, chunk]);
      if (rxBuf.length < 4) return;
      const len = rxBuf.readUInt32LE(0);
      if (len === 0 || len > MAX_FRAME_BYTES) {
        finish({
          ok: false,
          socketPath,
          state: "error",
          error: `invalid frame length: ${len} (max ${MAX_FRAME_BYTES})`,
        });
        return;
      }
      if (rxBuf.length < 4 + len) return;

      const payload = rxBuf.subarray(4, 4 + len);
      try {
        const ready = decodeReadyResponse(payload);
        if (ready.protocolVersion !== 1) {
          finish({
            ok: false,
            socketPath,
            state: "error",
            protocolVersion: ready.protocolVersion,
            error: `unexpected protocol version: ${ready.protocolVersion}`,
          });
          return;
        }
        finish({
          ok: true,
          socketPath,
          state: "online",
          protocolVersion: ready.protocolVersion,
          epoch: ready.epoch.toString(),
          seq: ready.seq.toString(),
          ...(ready.maxVolume !== undefined ? { maxVolume: ready.maxVolume } : {}),
          ...(ready.hasLimiter !== undefined ? { hasLimiter: ready.hasLimiter } : {}),
        });
      } catch (err) {
        finish({
          ok: false,
          socketPath,
          state: "error",
          error: sanitizeError(err),
        });
      }
    });

    sock.on("end", () => {
      finish({
        ok: false,
        socketPath,
        state: "offline",
        error: "socket closed before ReadyResponse",
      });
    });

    sock.on("error", (err: NodeJS.ErrnoException) => {
      finish({
        ok: false,
        socketPath,
        state: isOfflineCode(err.code) ? "offline" : "error",
        error: sanitizeError(err),
      });
    });
  });
}

/**
 * Verify initial online handshake, disconnect -> offline detection, and reconnect -> online recovery.
 */
export async function verifyDisconnectReconnect(
  socketPath: string,
  hooks: ReconnectHooks = {},
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<ReconnectReport> {
  const initial = await probePreetdSocket(socketPath, timeoutMs);
  if (!initial.ok) {
    const fallback: ProbeReport = {
      ok: false,
      socketPath,
      state: initial.state,
      error: "skipped: initial probe failed",
    };
    return {
      ok: false,
      socketPath,
      state: initial.state,
      initial,
      disconnected: fallback,
      reconnected: fallback,
      error: initial.error,
    };
  }

  if (hooks.disconnect) await hooks.disconnect();
  const disconnected = await probePreetdSocket(socketPath, timeoutMs);

  if (hooks.reconnect) await hooks.reconnect();
  const reconnected = await probePreetdSocket(socketPath, timeoutMs);

  const ok = initial.ok && !disconnected.ok && disconnected.state === "offline" && reconnected.ok;
  return {
    ok,
    socketPath,
    state: reconnected.state,
    initial,
    disconnected,
    reconnected,
    ...(ok
      ? {}
      : {
          error:
            !disconnected.ok && disconnected.state === "offline"
              ? reconnected.error ?? "reconnect probe failed"
              : "expected offline state after disconnect",
        }),
  };
}

function parseArgs(argv: string[]): { socketPath: string; timeoutMs: number } {
  let socketPath = process.env.PREET_SOCKET_PATH ?? path.join(os.tmpdir(), "preetd.sock");
  let timeoutMs = DEFAULT_TIMEOUT_MS;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if ((arg === "--socket" || arg === "-s") && argv[i + 1]) {
      socketPath = argv[++i];
    } else if (arg === "--timeout-ms" && argv[i + 1]) {
      const parsed = Number(argv[++i]);
      if (Number.isFinite(parsed) && parsed > 0) timeoutMs = parsed;
    }
  }
  return { socketPath, timeoutMs };
}

if (import.meta.main) {
  const { socketPath, timeoutMs } = parseArgs(process.argv.slice(2));
  const report = await probePreetdSocket(socketPath, timeoutMs);
  console.log(JSON.stringify(report));
  process.exit(report.ok ? 0 : 1);
}

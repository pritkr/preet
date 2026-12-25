import { afterEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import {
  MAX_FRAME_BYTES,
  encodeVarint,
  framePayload,
  probePreetdSocket,
  verifyDisconnectReconnect,
} from "./verify_preetd_live";

function encodeReadyResponse(opts: {
  protocolVersion?: number;
  epoch?: bigint;
  seq?: bigint;
  maxVolume?: number;
  hasLimiter?: boolean;
}): Buffer {
  const vf = (field: number, val: bigint | number) => [
    ...encodeVarint((field << 3) | 0),
    ...encodeVarint(val),
  ];
  const caps: number[] = [];
  if (opts.maxVolume !== undefined) {
    const f = Buffer.alloc(4);
    f.writeFloatLE(opts.maxVolume, 0);
    caps.push(...encodeVarint((1 << 3) | 5), ...f);
  }
  if (opts.hasLimiter !== undefined) {
    caps.push(...vf(2, opts.hasLimiter ? 1 : 0));
  }
  const bytes: number[] = [
    ...vf(1, opts.protocolVersion ?? 1),
    ...vf(2, opts.epoch ?? 1n),
    ...vf(3, opts.seq ?? 7n),
  ];
  if (caps.length > 0) {
    bytes.push(...encodeVarint((4 << 3) | 2), ...encodeVarint(caps.length), ...caps);
  }
  return Buffer.from(bytes);
}

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "preet_verify_live_"));
}

function startMockServer(
  sockPath: string,
  handler: (sock: net.Socket, payload: Buffer) => void,
): Promise<net.Server> {
  return new Promise((resolve, reject) => {
    const server = net.createServer((sock) => {
      let rx = Buffer.alloc(0);
      sock.on("data", (chunk: Buffer) => {
        rx = Buffer.concat([rx, chunk]);
        while (rx.length >= 4) {
          const len = rx.readUInt32LE(0);
          if (rx.length < 4 + len) break;
          const payload = rx.subarray(4, 4 + len);
          rx = rx.subarray(4 + len);
          handler(sock, payload);
        }
      });
    });
    server.once("error", reject);
    server.listen(sockPath, () => resolve(server));
  });
}

function closeServer(server: net.Server, sockPath: string): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => {
      fs.rmSync(sockPath, { force: true });
      resolve();
    });
  });
}

const cleanupDirs: string[] = [];

afterEach(() => {
  while (cleanupDirs.length > 0) {
    const d = cleanupDirs.pop()!;
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe("verify_preetd_live", () => {
  test("missing socket returns offline report cleanly without throwing", async () => {
    const dir = makeTempDir();
    cleanupDirs.push(dir);
    const missing = path.join(dir, "does_not_exist.sock");

    const report = await probePreetdSocket(missing, 500);
    expect(report.ok).toBe(false);
    expect(report.state).toBe("offline");
    expect(report.socketPath).toBe(missing);
    expect(typeof report.error).toBe("string");
  });

  test("oversized (>1 MiB) and zero-length frames reject cleanly", async () => {
    const dir = makeTempDir();
    cleanupDirs.push(dir);
    const oversizedSock = path.join(dir, "oversized.sock");
    const zeroSock = path.join(dir, "zero.sock");

    const oversizedServer = await startMockServer(oversizedSock, (sock) => {
      const hdr = Buffer.alloc(4);
      hdr.writeUInt32LE(MAX_FRAME_BYTES + 1, 0);
      sock.write(hdr);
    });
    const zeroServer = await startMockServer(zeroSock, (sock) => {
      const hdr = Buffer.alloc(4);
      hdr.writeUInt32LE(0, 0);
      sock.write(hdr);
    });

    try {
      const overReport = await probePreetdSocket(oversizedSock, 1000);
      expect(overReport.ok).toBe(false);
      expect(overReport.state).toBe("error");
      expect(overReport.error).toContain("invalid frame length");

      const zeroReport = await probePreetdSocket(zeroSock, 1000);
      expect(zeroReport.ok).toBe(false);
      expect(zeroReport.state).toBe("error");
      expect(zeroReport.error).toContain("invalid frame length");
    } finally {
      await closeServer(oversizedServer, oversizedSock);
      await closeServer(zeroServer, zeroSock);
    }
  });

  test("partial chunk delivery: split header and split payload still complete handshake", async () => {
    const dir = makeTempDir();
    cleanupDirs.push(dir);
    const sockPath = path.join(dir, "partial.sock");
    const frame = framePayload(
      encodeReadyResponse({ protocolVersion: 1, epoch: 3n, seq: 9n, maxVolume: 1.5, hasLimiter: true }),
    );
    const server = await startMockServer(sockPath, (sock) => {
      const cut = Math.floor(frame.length / 2);
      sock.write(frame.subarray(0, 2));
      setTimeout(() => sock.write(frame.subarray(2, 4)), 5);
      setTimeout(() => sock.write(frame.subarray(4, cut)), 10);
      setTimeout(() => sock.write(frame.subarray(cut)), 15);
    });
    try {
      const report = await probePreetdSocket(sockPath, 1000);
      expect(report.ok).toBe(true);
      expect(report.state).toBe("online");
      expect(report.epoch).toBe("3");
      expect(report.seq).toBe("9");
      expect(report.maxVolume).toBeCloseTo(1.5, 4);
      expect(report.hasLimiter).toBe(true);
    } finally {
      await closeServer(server, sockPath);
    }
  });

  test("frame of exactly MAX_FRAME_BYTES is accepted (boundary is inclusive)", async () => {
    const dir = makeTempDir();
    cleanupDirs.push(dir);
    const sockPath = path.join(dir, "boundary.sock");
    const base = encodeReadyResponse({ protocolVersion: 1, epoch: 4n, seq: 11n });
    const padField = Buffer.from([0x78, 0x00]); // field 15, varint 0 (ignored unknown field)
    const padCount = Math.floor((MAX_FRAME_BYTES - base.length) / padField.length);
    const payload = Buffer.concat([
      base,
      Buffer.alloc(padCount * padField.length),
    ]);
    // Fill padding with valid unknown-field bytes so decode succeeds.
    for (let i = 0; i < padCount; i++) padField.copy(payload, base.length + i * padField.length);
    expect(payload.length).toBe(MAX_FRAME_BYTES);
    const server = await startMockServer(sockPath, (sock) => {
      sock.write(framePayload(payload));
    });
    try {
      const report = await probePreetdSocket(sockPath, 2000);
      expect(report.ok).toBe(true);
      expect(report.state).toBe("online");
      expect(report.epoch).toBe("4");
      expect(report.seq).toBe("11");
    } finally {
      await closeServer(server, sockPath);
    }
  });

  test("loopback Unix socket mock handshake succeeds, detects disconnect, and detects reconnect", async () => {
    const dir = makeTempDir();
    cleanupDirs.push(dir);
    const sockPath = path.join(dir, "preetd.sock");

    let epoch = 1n;
    const makeHandler = (currentEpoch: bigint) => (sock: net.Socket) => {
      sock.write(
        framePayload(
          encodeReadyResponse({
            protocolVersion: 1,
            epoch: currentEpoch,
            seq: 42n,
            maxVolume: 2.0,
            hasLimiter: true,
          }),
        ),
      );
    };

    let server = await startMockServer(sockPath, makeHandler(epoch));
    try {
      const result = await verifyDisconnectReconnect(
        sockPath,
        {
          disconnect: async () => {
            await closeServer(server, sockPath);
          },
          reconnect: async () => {
            epoch = 2n;
            server = await startMockServer(sockPath, makeHandler(epoch));
          },
        },
        1000,
      );

      expect(result.ok).toBe(true);
      expect(result.state).toBe("online");

      expect(result.initial.ok).toBe(true);
      expect(result.initial.state).toBe("online");
      expect(result.initial.protocolVersion).toBe(1);
      expect(result.initial.epoch).toBe("1");
      expect(result.initial.seq).toBe("42");
      expect(result.initial.maxVolume).toBeCloseTo(2.0, 4);
      expect(result.initial.hasLimiter).toBe(true);

      expect(result.disconnected.ok).toBe(false);
      expect(result.disconnected.state).toBe("offline");

      expect(result.reconnected.ok).toBe(true);
      expect(result.reconnected.state).toBe("online");
      expect(result.reconnected.epoch).toBe("2");
    } finally {
      if (server.listening) {
        await closeServer(server, sockPath);
      }
    }
  });
});

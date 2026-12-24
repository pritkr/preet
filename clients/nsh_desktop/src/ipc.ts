/**
 * Clean preetd IPC connection layer for clients/nsh_desktop.
 *
 * Matches proto/preet_ipc.proto & packages/daemon/src/codec.blood wire framing:
 *   4-byte u32 little-endian payload length prefix + Protobuf payload (max 1 MiB).
 *
 * Never crashes when preetd is absent (gracefully transitions to local/disconnected mode),
 * and strictly redacts any accidental secret markers before returning/logging status.
 */

export const MAX_CONTROL_FRAME_BYTES = 1_048_576;

export type DaemonConnectionStatus = "connected" | "disconnected" | "connecting";

export interface DaemonTransportState {
  status: DaemonConnectionStatus;
  socketPath: string;
  lastResponse: string;
  lastError: string | null;
  lastCommandAtMs: number | null;
}

export interface DaemonCommand {
  code: number;
  argU64?: number;
  argStr?: string;
}

// Wire command codes matching apps/preet/src/main.blood
export const IPC_CMD = {
  PLAY: 1,
  PAUSE: 2,
  TOGGLE: 3,
  NEXT: 4,
  PREV: 5,
  SEEK_MS: 6,
  VOLUME: 7,
  STATUS: 8,
  QUEUE_LIST: 9,
  QUEUE_CLEAR: 10,
  THEME_LIST: 13,
  THEME_GET: 14,
  THEME_SET: 15,
  THEME_PALETTE: 16,
  UPDATE_STATUS: 22,
  UPDATE_CHANNEL: 23,
  UPDATE_POLICY: 24,
} as const;

const SECRET_MARKERS = [
  "sapisid",
  "__secure-3papisid",
  "cookie:",
  "authorization:",
  "po_token",
  "potoken",
  "signature=",
  "-----begin ",
] as const;

export function sanitizeIpcText(raw: string): string {
  const lower = raw.toLowerCase();
  for (const marker of SECRET_MARKERS) {
    if (lower.includes(marker)) {
      return "[redacted]";
    }
  }
  return raw;
}

export function resolveDefaultSocketPath(): string {
  const env = typeof process !== "undefined" ? process.env : undefined;
  const explicit = env?.PREET_SOCKET_PATH?.trim();
  if (explicit) return explicit;
  const xdg = env?.XDG_RUNTIME_DIR?.trim();
  if (xdg) return `${xdg}/preetd.sock`;
  return "/tmp/preetd.sock";
}

function encodeVarint(value: number): number[] {
  const out: number[] = [];
  let v = Math.max(0, Math.floor(value));
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v = Math.floor(v / 128);
  }
  out.push(v & 0x7f);
  return out;
}

/** Encodes a DaemonCommand using the same Protobuf field tags (1=code, 2=u64, 3=str) as apps/preet. */
export function encodeCommandPayload(cmd: DaemonCommand): Uint8Array {
  const bytes: number[] = [];
  // Field 1 (varint): tag = (1 << 3) | 0 = 0x08
  bytes.push(0x08, ...encodeVarint(cmd.code));
  if (typeof cmd.argU64 === "number") {
    // Field 2 (varint): tag = (2 << 3) | 0 = 0x10
    bytes.push(0x10, ...encodeVarint(cmd.argU64));
  }
  if (typeof cmd.argStr === "string") {
    const safeStr = sanitizeIpcText(cmd.argStr);
    const encoded = new TextEncoder().encode(safeStr);
    // Field 3 (length-delimited): tag = (3 << 3) | 2 = 0x1a
    bytes.push(0x1a, ...encodeVarint(encoded.length), ...encoded);
  }
  return new Uint8Array(bytes);
}

/** Wraps a payload with a 4-byte little-endian u32 length prefix. */
export function frameControlPayload(payload: Uint8Array): Uint8Array {
  if (payload.byteLength === 0 || payload.byteLength > MAX_CONTROL_FRAME_BYTES) {
    throw new Error("control frame payload out of 1..=1048576 byte bounds");
  }
  const framed = new Uint8Array(4 + payload.byteLength);
  const view = new DataView(framed.buffer);
  view.setUint32(0, payload.byteLength, true);
  framed.set(payload, 4);
  return framed;
}

/** Unframes a single length-delimited frame, rejecting empty/oversized/truncated buffers. */
export function unframeControlPayload(framed: Uint8Array): Uint8Array {
  if (framed.byteLength < 4) {
    throw new Error("truncated control frame header");
  }
  const view = new DataView(framed.buffer, framed.byteOffset, framed.byteLength);
  const len = view.getUint32(0, true);
  if (len === 0 || len > MAX_CONTROL_FRAME_BYTES) {
    throw new Error("invalid control frame length");
  }
  if (framed.byteLength < 4 + len) {
    throw new Error("truncated control frame payload");
  }
  return framed.slice(4, 4 + len);
}

export class PreetdClient {
  private state: DaemonTransportState;

  constructor(socketPath = resolveDefaultSocketPath()) {
    this.state = {
      status: "disconnected",
      socketPath,
      lastResponse: "Local playback mode (preetd not connected)",
      lastError: null,
      lastCommandAtMs: null,
    };
  }

  getState(): DaemonTransportState {
    return { ...this.state };
  }

  /**
   * Attempts a real POSIX Unix Domain Socket round-trip to `preetd` when running in
   * Bun/Node/NSH host environments with `node:net`. Never throws if `preetd` is offline.
   */
  async sendCommand(cmd: DaemonCommand): Promise<{ ok: boolean; response: string; state: DaemonTransportState }> {
    const payload = encodeCommandPayload(cmd);
    const framed = frameControlPayload(payload);
    this.state = { ...this.state, status: "connecting", lastCommandAtMs: Date.now() };

    try {
      const net = await import("node:net");
      const replyText = await new Promise<string>((resolve, reject) => {
        const socket = net.createConnection({ path: this.state.socketPath });
        const chunks: Uint8Array[] = [];
        let settled = false;
        const finish = (err?: Error, text?: string) => {
          if (settled) return;
          settled = true;
          socket.destroy();
          if (err) reject(err);
          else resolve(text ?? "ok");
        };

        const timer = setTimeout(() => {
          finish(new Error("preetd socket timeout"));
        }, 350);

        socket.on("connect", () => {
          socket.write(framed);
        });
        socket.on("data", (chunk: Buffer) => {
          chunks.push(new Uint8Array(chunk));
          const total = chunks.reduce((acc, c) => acc + c.byteLength, 0);
          if (total >= 4) {
            const combined = new Uint8Array(total);
            let offset = 0;
            for (const c of chunks) {
              combined.set(c, offset);
              offset += c.byteLength;
            }
            const declared = new DataView(combined.buffer).getUint32(0, true);
            if (declared > 0 && declared <= MAX_CONTROL_FRAME_BYTES && total >= 4 + declared) {
              clearTimeout(timer);
              const body = combined.slice(4, 4 + declared);
              finish(undefined, sanitizeIpcText(new TextDecoder().decode(body)));
            }
          }
        });
        socket.on("error", (err) => {
          clearTimeout(timer);
          finish(err instanceof Error ? err : new Error("preetd unavailable"));
        });
      });

      this.state = {
        ...this.state,
        status: "connected",
        lastResponse: sanitizeIpcText(replyText),
        lastError: null,
        lastCommandAtMs: Date.now(),
      };
      return { ok: true, response: this.state.lastResponse, state: this.getState() };
    } catch {
      this.state = {
        ...this.state,
        status: "disconnected",
        lastResponse: "Local playback mode (preetd offline)",
        lastError: "preetd socket unavailable; running with local state",
        lastCommandAtMs: Date.now(),
      };
      return { ok: false, response: this.state.lastResponse, state: this.getState() };
    }
  }
}

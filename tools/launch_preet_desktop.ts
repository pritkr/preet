#!/usr/bin/env bun
/**
 * One-command launcher for Preet desktop (NSH 0.10.0 + local dev media bridge).
 *
 * 1. Resolves a per-session bridge token (PREET_BRIDGE_TOKEN if supplied and
 *    valid, otherwise a CSPRNG 32-byte hex token). The token is never logged.
 * 2. Reuses a healthy bridge on PREET_BRIDGE_PORT only when GET /health carries
 *    a validated health body AND GET /status accepts this session's bearer
 *    token. Otherwise starts a fresh bridge on the configured port or the next
 *    free loopback port (never killing unrelated processes).
 * 3. Starts `nsh run clients/nsh_desktop/NativeApp.tsx` with
 *    PREET_BRIDGE_TOKEN + PREET_BRIDGE_PORT in its env, forwarding output.
 * 4. On SIGINT / SIGTERM / exit, cleanly terminates spawned child processes.
 */

import { randomBytes } from "node:crypto";
import net from "node:net";
import { join, resolve } from "node:path";

import {
  DEFAULT_BRIDGE_HOST,
  isHealthyBridgeBody,
  parseBridgePort,
  validateBridgeToken,
} from "./bridge/security";

const REPO_ROOT = resolve(import.meta.dir, "..");
const APP_DIR = join(REPO_ROOT, "clients", "nsh_desktop");
const NATIVE_ENTRY = join(APP_DIR, "NativeApp.tsx");
const BRIDGE_SCRIPT = join(REPO_ROOT, "tools", "dev_media_bridge.ts");
const MAX_PORT_SCAN = 50;

const spawned: Bun.Subprocess[] = [];
let shuttingDown = false;

function log(message: string): void {
  process.stdout.write(`[launch_preet_desktop] ${message}\n`);
}

function logError(message: string): void {
  process.stderr.write(`[launch_preet_desktop] ${message}\n`);
}

export function resolveSessionToken(
  envToken: string | undefined,
): { ok: true; token: string; reused: boolean } | { ok: false; error: string } {
  if (envToken !== undefined) {
    const checked = validateBridgeToken(envToken);
    return checked.ok
      ? { ok: true, token: checked.token, reused: true }
      : { ok: false, error: checked.error };
  }
  return { ok: true, token: randomBytes(32).toString("hex"), reused: false };
}

function bridgeBaseUrl(port: number): string {
  return `http://${DEFAULT_BRIDGE_HOST}:${port}`;
}

async function fetchJson(
  url: string,
  timeoutMs: number,
  init: RequestInit = {},
): Promise<{ status: number; body: unknown; headers: Headers } | null> {
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    return { status: res.status, body, headers: res.headers };
  } catch {
    return null;
  }
}

async function isBridgeHealthy(port: number, timeoutMs = 350): Promise<boolean> {
  const res = await fetchJson(`${bridgeBaseUrl(port)}/health`, timeoutMs, { method: "GET" });
  return res !== null && res.status === 200 && isHealthyBridgeBody(res.body);
}

async function bridgeAcceptsToken(port: number, token: string): Promise<boolean> {
  // Reject legacy/unauthenticated bridges: an unauthenticated /status must get
  // 401 with a Bearer challenge, and our session token must then get 200.
  const unauthorized = await fetchJson(`${bridgeBaseUrl(port)}/status`, 500, { method: "GET" });
  if (!unauthorized || unauthorized.status !== 401) return false;
  const challenge = unauthorized.headers.get("www-authenticate") ?? "";
  if (!/^Bearer(?:\s|$)/i.test(challenge)) return false;

  const authorized = await fetchJson(`${bridgeBaseUrl(port)}/status`, 500, {
    method: "GET",
    headers: { Authorization: `Bearer ${token}` },
  });
  return authorized !== null && authorized.status === 200;
}

function isLoopbackPortFree(port: number): Promise<boolean> {
  return new Promise((resolvePort) => {
    const socket = net.createConnection({ host: DEFAULT_BRIDGE_HOST, port });
    let settled = false;
    const finish = (free: boolean) => {
      if (settled) return;
      settled = true;
      socket.removeAllListeners();
      socket.destroy();
      resolvePort(free);
    };
    socket.setTimeout(350, () => finish(false));
    socket.once("connect", () => finish(false));
    socket.once("error", () => finish(true));
  });
}

async function findFreeLoopbackPort(startPort: number): Promise<number | null> {
  for (let offset = 0; offset <= MAX_PORT_SCAN; offset++) {
    const port = startPort + offset;
    if (port > 65535) break;
    if (await isLoopbackPortFree(port)) return port;
  }
  return null;
}

async function waitForBridgeHealth(
  port: number,
  maxWaitMs: number,
  child: Bun.Subprocess,
): Promise<boolean> {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) return false;
    if (await isBridgeHealthy(port, 300)) return true;
    await Bun.sleep(100);
  }
  return isBridgeHealthy(port, 300);
}

function trackChild(proc: Bun.Subprocess): Bun.Subprocess {
  spawned.push(proc);
  return proc;
}

function untrackChild(proc: Bun.Subprocess): void {
  const index = spawned.indexOf(proc);
  if (index >= 0) spawned.splice(index, 1);
}

async function terminateChild(proc: Bun.Subprocess, signal: NodeJS.Signals = "SIGTERM"): Promise<void> {
  if (proc.exitCode !== null) return;
  try {
    proc.kill(signal);
  } catch {
    return;
  }

  const exitedGracefully = await Promise.race([
    proc.exited.then(() => true),
    Bun.sleep(1500).then(() => false),
  ]);

  if (!exitedGracefully && proc.exitCode === null) {
    try {
      proc.kill("SIGKILL");
    } catch {
      // ignore already-exited race
    }
    await proc.exited.catch(() => undefined);
  }
}

async function cleanup(exitCode: number, reason: string): Promise<never> {
  if (shuttingDown) {
    process.exit(exitCode);
  }
  shuttingDown = true;

  if (spawned.length > 0) {
    log(`shutting down ${spawned.length} child process(es) (${reason})`);
    await Promise.all(spawned.map((proc) => terminateChild(proc, "SIGTERM")));
  }

  process.exit(exitCode);
}

function installExitHandlers(): void {
  process.on("SIGINT", () => {
    void cleanup(130, "SIGINT");
  });
  process.on("SIGTERM", () => {
    void cleanup(143, "SIGTERM");
  });
  process.on("exit", () => {
    for (const proc of spawned) {
      if (proc.exitCode === null) {
        try {
          proc.kill("SIGTERM");
        } catch {
          // ignore
        }
      }
    }
  });
}

async function ensureMediaBridge(token: string, basePort: number): Promise<number> {
  const baseHealthy = await isBridgeHealthy(basePort, 300);
  let startPort = basePort;

  if (baseHealthy) {
    if (await bridgeAcceptsToken(basePort, token)) {
      log(`reusing healthy dev media bridge at ${bridgeBaseUrl(basePort)}`);
      return basePort;
    }
    logError(
      `port ${basePort} has a healthy bridge that does not authenticate this session token; starting a fresh bridge on another loopback port`,
    );
    startPort = basePort + 1;
  } else if (!(await isLoopbackPortFree(basePort))) {
    logError(`port ${basePort} is occupied; starting a fresh bridge on another loopback port`);
    startPort = basePort + 1;
  }

  const bunBin = Bun.which("bun") ?? process.execPath;
  let candidateStart = startPort;
  for (let attempt = 0; attempt < 3; attempt++) {
    const port = await findFreeLoopbackPort(candidateStart);
    if (port === null) break;

    log(`starting dev_media_bridge on ${DEFAULT_BRIDGE_HOST}:${port}`);
    const bridge = trackChild(
      Bun.spawn([bunBin, BRIDGE_SCRIPT], {
        cwd: REPO_ROOT,
        stdin: "ignore",
        stdout: "inherit",
        stderr: "inherit",
        env: { ...process.env, PREET_BRIDGE_TOKEN: token, PREET_BRIDGE_PORT: String(port) },
      }),
    );

    const healthy = await waitForBridgeHealth(port, 3500, bridge);
    if (healthy) {
      log("dev_media_bridge is healthy");
      return port;
    }
    if (bridge.exitCode !== null) {
      untrackChild(bridge);
      logError(`dev_media_bridge exited early on port ${port} (code ${bridge.exitCode}); trying another loopback port`);
      candidateStart = port + 1;
      continue;
    }
    logError(`timed out waiting for a healthy dev_media_bridge on port ${port}; stopping it and trying another loopback port`);
    await terminateChild(bridge, "SIGTERM");
    untrackChild(bridge);
    candidateStart = port + 1;
  }

  logError("unable to start dev_media_bridge; continuing without audio bridge");
  return basePort;
}

async function main(): Promise<void> {
  installExitHandlers();

  const tokenResult = resolveSessionToken(process.env.PREET_BRIDGE_TOKEN);
  if (!tokenResult.ok) {
    logError(tokenResult.error);
    process.exit(1);
  }
  const token = tokenResult.token;

  const portResult = parseBridgePort(process.env.PREET_BRIDGE_PORT);
  if (!portResult.ok) {
    logError(portResult.error);
    process.exit(1);
  }

  const bridgePort = await ensureMediaBridge(token, portResult.port);

  const nshBin = Bun.which("nsh");
  if (!nshBin) {
    throw new Error("`nsh` CLI not found on PATH");
  }

  log(`starting nsh run clients/nsh_desktop/NativeApp.tsx (bridge port ${bridgePort})`);
  const nshProc = trackChild(
    Bun.spawn([nshBin, "run", NATIVE_ENTRY], {
      cwd: REPO_ROOT,
      stdin: "inherit",
      stdout: "inherit",
      stderr: "inherit",
      env: { ...process.env, PREET_BRIDGE_TOKEN: token, PREET_BRIDGE_PORT: String(bridgePort) },
    }),
  );

  const exitCode = await nshProc.exited;
  await cleanup(exitCode, `nsh exited with code ${exitCode}`);
}

if (import.meta.main) {
  main().catch(async (err) => {
    logError(err instanceof Error ? err.message : String(err));
    await cleanup(1, "error");
  });
}

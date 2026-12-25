#!/usr/bin/env bun
/**
 * One-command launcher for Preet desktop (NSH 0.10.0 + local dev media bridge).
 *
 * 1. Starts `bun tools/dev_media_bridge.ts` on `127.0.0.1:18923` (if not already
 *    healthy) and waits briefly for `/health`.
 * 2. Starts `nsh run clients/nsh_desktop/NativeApp.tsx` forwarding stdout/stderr.
 * 3. On SIGINT / SIGTERM / exit, cleanly terminates spawned child processes.
 */

import { join, resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dir, "..");
const APP_DIR = join(REPO_ROOT, "clients", "nsh_desktop");
const NATIVE_ENTRY = join(APP_DIR, "NativeApp.tsx");
const BRIDGE_SCRIPT = join(REPO_ROOT, "tools", "dev_media_bridge.ts");
const BRIDGE_HEALTH_URL = "http://127.0.0.1:18923/health";

const spawned: Bun.Subprocess[] = [];
let shuttingDown = false;

function log(message: string): void {
  process.stdout.write(`[launch_preet_desktop] ${message}\n`);
}

function logError(message: string): void {
  process.stderr.write(`[launch_preet_desktop] ${message}\n`);
}

async function isBridgeHealthy(timeoutMs = 350): Promise<boolean> {
  try {
    const res = await fetch(BRIDGE_HEALTH_URL, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function waitForBridgeHealth(maxWaitMs = 3000): Promise<boolean> {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    if (await isBridgeHealthy(300)) {
      return true;
    }
    await Bun.sleep(100);
  }
  return false;
}

function trackChild(proc: Bun.Subprocess): Bun.Subprocess {
  spawned.push(proc);
  return proc;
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

async function ensureMediaBridge(): Promise<void> {
  if (await isBridgeHealthy(250)) {
    log(`reusing healthy dev media bridge at ${BRIDGE_HEALTH_URL}`);
    return;
  }

  const bunBin = Bun.which("bun") ?? process.execPath;
  log("starting dev_media_bridge on 127.0.0.1:18923");
  const bridge = trackChild(
    Bun.spawn([bunBin, BRIDGE_SCRIPT], {
      cwd: REPO_ROOT,
      stdin: "ignore",
      stdout: "inherit",
      stderr: "inherit",
    }),
  );

  const healthy = await waitForBridgeHealth(3000);
  if (healthy) {
    log("dev_media_bridge is healthy");
  } else if (bridge.exitCode !== null) {
    logError(`dev_media_bridge exited early (code ${bridge.exitCode}); continuing without audio bridge`);
  } else {
    logError("timed out waiting for dev_media_bridge /health; continuing while it initializes");
  }
}

async function main(): Promise<void> {
  installExitHandlers();

  await ensureMediaBridge();

  const nshBin = Bun.which("nsh");
  if (!nshBin) {
    throw new Error("`nsh` CLI not found on PATH");
  }

  log("starting nsh run clients/nsh_desktop/NativeApp.tsx");
  const nshProc = trackChild(
    Bun.spawn([nshBin, "run", NATIVE_ENTRY], {
      cwd: REPO_ROOT,
      stdin: "inherit",
      stdout: "inherit",
      stderr: "inherit",
    }),
  );

  const exitCode = await nshProc.exited;
  await cleanup(exitCode, `nsh exited with code ${exitCode}`);
}

main().catch(async (err) => {
  logError(err instanceof Error ? err.message : String(err));
  await cleanup(1, "error");
});

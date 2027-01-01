import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BRIDGE_SCRIPT = join(import.meta.dir, "dev_media_bridge.ts");
const TOKEN = randomBytes(32).toString("hex");
const ALLOWED_ORIGIN = "http://localhost:5173";

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        server.close(() => reject(new Error("failed to allocate ephemeral port")));
        return;
      }
      const { port } = addr;
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function waitForHealth(baseUrl: string, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/health`);
      if (res.status === 200) return;
    } catch {
      // bridge still starting
    }
    await Bun.sleep(40);
  }
  throw new Error(`dev_media_bridge did not become healthy within ${timeoutMs}ms`);
}

let bridgeProc: Bun.Subprocess | null = null;
let baseUrl = "";
let tmpDir = "";

beforeAll(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), "preet-bridge-int-"));
  const port = await getFreePort();
  baseUrl = `http://127.0.0.1:${port}`;
  bridgeProc = Bun.spawn([process.execPath, BRIDGE_SCRIPT], {
    env: {
      ...process.env,
      PREET_BRIDGE_TOKEN: TOKEN,
      PREET_BRIDGE_PORT: String(port),
      PREET_DB_PATH: join(tmpDir, "preet.db"),
    },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  await waitForHealth(baseUrl);
});

afterAll(async () => {
  if (bridgeProc) {
    try {
      bridgeProc.kill("SIGTERM");
    } catch {
      // already exited
    }
    await Promise.race([bridgeProc.exited.catch(() => -1), Bun.sleep(1500)]);
    if (bridgeProc.exitCode === null && bridgeProc.signalCode === null) {
      try {
        bridgeProc.kill("SIGKILL");
      } catch {
        // ignore
      }
      await bridgeProc.exited.catch(() => -1);
    }
    bridgeProc = null;
  }
  if (tmpDir) {
    try {
      rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
    tmpDir = "";
  }
});

function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return {
    Authorization: `Bearer ${TOKEN}`,
    ...extra,
  };
}

describe("dev_media_bridge mounted route integration", () => {
  test("GET /health is public and rejects cross-origin Origin", async () => {
    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.ok).toBe(true);
    expect(["mpv", "ffplay", "none"]).toContain(String(body.backend));
    expect(typeof body.bridgeEpochId).toBe("string");

    const evilOrigin = await fetch(`${baseUrl}/health`, {
      headers: { Origin: "https://evil.example" },
    });
    expect(evilOrigin.status).toBe(403);
  });

  test("auth gating returns 401 with WWW-Authenticate on /subscriptions/*, /watch/*, /downloads*", async () => {
    const paths = [
      "/subscriptions/list",
      "/subscriptions/feed",
      "/subscriptions/groups",
      "/watch/comments?videoId=dQw4w9WgXcQ",
      "/watch/chapters?videoId=dQw4w9WgXcQ",
      "/watch/ryd?videoId=dQw4w9WgXcQ",
      "/watch/sponsorblock?videoId=dQw4w9WgXcQ",
      "/downloads",
      "/downloads/dQw4w9WgXcQ/stream",
      "/downloads/nonexistent",
      "/does-not-exist",
    ];
    for (const path of paths) {
      const noAuth = await fetch(`${baseUrl}${path}`);
      expect(noAuth.status).toBe(401);
      expect(noAuth.headers.get("www-authenticate")).toBe("Bearer");

      const badAuth = await fetch(`${baseUrl}${path}`, {
        headers: { Authorization: "Bearer wrong-token" },
      });
      expect(badAuth.status).toBe(401);
      const text = await badAuth.text();
      expect(text).not.toContain(TOKEN);
    }
  });

  test("cross-origin and null Origin are rejected with 403 even with valid bearer token", async () => {
    for (const path of ["/subscriptions/list", "/watch/comments?videoId=dQw4w9WgXcQ", "/downloads"]) {
      for (const origin of ["https://evil.example", "null"]) {
        const res = await fetch(`${baseUrl}${path}`, {
          headers: authHeaders({ Origin: origin }),
        });
        expect(res.status).toBe(403);
      }
    }
  });

  test("/subscriptions/* routes work end-to-end with CORS and clean 404/405", async () => {
    const listEmpty = await fetch(`${baseUrl}/subscriptions/list`, {
      headers: authHeaders({ Origin: ALLOWED_ORIGIN }),
    });
    expect(listEmpty.status).toBe(200);
    expect(listEmpty.headers.get("access-control-allow-origin")).toBe(ALLOWED_ORIGIN);
    expect(await listEmpty.json()).toEqual({ ok: true, channels: [], count: 0 });

    const sub = await fetch(`${baseUrl}/subscriptions/subscribe`, {
      method: "POST",
      headers: authHeaders({ "Content-Type": "application/json", Origin: ALLOWED_ORIGIN }),
      body: JSON.stringify({ channelId: "UC_x5XG1OV2P6uZZ5FSM9Ttw", title: "Google for Developers" }),
    });
    expect(sub.status).toBe(200);
    const subBody = (await sub.json()) as { ok: boolean; subscribed: boolean };
    expect(subBody.ok).toBe(true);
    expect(subBody.subscribed).toBe(true);

    const exportOpml = await fetch(`${baseUrl}/subscriptions/export?format=opml`, {
      headers: authHeaders({ Origin: ALLOWED_ORIGIN }),
    });
    expect(exportOpml.status).toBe(200);
    expect(exportOpml.headers.get("access-control-allow-origin")).toBe(ALLOWED_ORIGIN);
    expect(exportOpml.headers.get("content-type")).toContain("application/xml");
    const opml = await exportOpml.text();
    expect(opml).toContain("UC_x5XG1OV2P6uZZ5FSM9Ttw");

    const unsub = await fetch(`${baseUrl}/subscriptions/unsubscribe`, {
      method: "POST",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ channelId: "UC_x5XG1OV2P6uZZ5FSM9Ttw" }),
    });
    expect(unsub.status).toBe(200);

    const missing = await fetch(`${baseUrl}/subscriptions/unknown-route`, {
      headers: authHeaders(),
    });
    expect(missing.status).toBe(404);

    const wrongMethod = await fetch(`${baseUrl}/subscriptions/list`, {
      method: "POST",
      headers: authHeaders(),
    });
    expect(wrongMethod.status).toBe(405);
  });

  test("/watch/* routes validate input, preserve CORS, and return clean 404/405", async () => {
    for (const path of ["/watch/comments", "/watch/chapters", "/watch/ryd", "/watch/sponsorblock"]) {
      const res = await fetch(`${baseUrl}${path}`, {
        headers: authHeaders({ Origin: ALLOWED_ORIGIN }),
      });
      expect(res.status).toBe(400);
      expect(res.headers.get("access-control-allow-origin")).toBe(ALLOWED_ORIGIN);
    }

    const badCategories = await fetch(`${baseUrl}/watch/sponsorblock?videoId=dQw4w9WgXcQ&categories=not_real`, {
      headers: authHeaders(),
    });
    expect(badCategories.status).toBe(400);

    const missing = await fetch(`${baseUrl}/watch/unknown`, {
      headers: authHeaders(),
    });
    expect(missing.status).toBe(404);

    const wrongMethod = await fetch(`${baseUrl}/watch/comments?videoId=dQw4w9WgXcQ`, {
      method: "POST",
      headers: authHeaders(),
    });
    expect(wrongMethod.status).toBe(405);
  });

  test("/downloads and /downloads/* routes mount cleanly alongside /downloads/start", async () => {
    const list = await fetch(`${baseUrl}/downloads`, {
      headers: authHeaders({ Origin: ALLOWED_ORIGIN }),
    });
    expect(list.status).toBe(200);
    expect(list.headers.get("access-control-allow-origin")).toBe(ALLOWED_ORIGIN);
    const listBody = (await list.json()) as { ok: boolean; downloads: unknown[]; quota: Record<string, unknown> };
    expect(listBody.ok).toBe(true);
    expect(Array.isArray(listBody.downloads)).toBe(true);
    expect(typeof listBody.quota.maxBytes).toBe("number");

    const badStart = await fetch(`${baseUrl}/downloads/start`, {
      method: "POST",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ track: { videoId: "bad" } }),
    });
    expect(badStart.status).toBe(400);

    const traversal = await fetch(`${baseUrl}/downloads/..%2Fsecret`, {
      headers: authHeaders(),
    });
    expect(traversal.status).toBe(400);

    const missingAction = await fetch(`${baseUrl}/downloads/dQw4w9WgXcQ/unknown`, {
      headers: authHeaders(),
    });
    expect(missingAction.status).toBe(404);

    const missingRoute = await fetch(`${baseUrl}/completely-unknown-route`, {
      headers: authHeaders(),
    });
    expect(missingRoute.status).toBe(404);
  });

  test("malformed IDs return 400 JSON across /subscriptions/*, /watch/*, and /downloads/*", async () => {
    const subBadCases = [
      {
        path: "/subscriptions/subscribe",
        method: "POST",
        body: { channelId: "x!", title: "Bad" },
      },
      {
        path: "/subscriptions/unsubscribe",
        method: "POST",
        body: { channelId: "../evil" },
      },
      {
        path: "/subscriptions/export?format=invalid",
        method: "GET",
      },
    ];
    for (const tc of subBadCases) {
      const res = await fetch(`${baseUrl}${tc.path}`, {
        method: tc.method,
        headers: authHeaders(tc.body ? { "Content-Type": "application/json" } : {}),
        body: tc.body ? JSON.stringify(tc.body) : undefined,
      });
      expect(res.status).toBe(400);
      expect(res.headers.get("content-type")).toContain("application/json");
      const json = (await res.json()) as { ok: boolean; error?: string };
      expect(json.ok).toBe(false);
    }

    for (const badId of ["", "bad!char123", "..%2Fsecret", "a".repeat(129)]) {
      for (const route of ["/watch/comments", "/watch/chapters", "/watch/ryd", "/watch/sponsorblock"]) {
        const res = await fetch(`${baseUrl}${route}?videoId=${badId}`, {
          headers: authHeaders(),
        });
        expect(res.status).toBe(400);
        expect(res.headers.get("content-type")).toContain("application/json");
        const json = (await res.json()) as { ok: boolean };
        expect(json.ok).toBe(false);
      }
    }

    for (const dl of [
      { path: "/downloads/bad", method: "DELETE" },
      { path: "/downloads/short/stream", method: "GET" },
      { path: "/downloads/bad!id12345/pause", method: "POST" },
      { path: "/downloads/bad!id12345/resume", method: "POST" },
      { path: "/downloads/bad!id12345/retry", method: "POST" },
    ]) {
      const res = await fetch(`${baseUrl}${dl.path}`, {
        method: dl.method,
        headers: authHeaders(),
      });
      expect(res.status).toBe(400);
      expect(res.headers.get("content-type")).toContain("application/json");
      const json = (await res.json()) as { ok: boolean };
      expect(json.ok).toBe(false);
    }

    const missingStream = await fetch(`${baseUrl}/downloads/dQw4w9WgXcQ/stream`, {
      headers: authHeaders(),
    });
    expect(missingStream.status).toBe(404);
    expect(missingStream.headers.get("content-type")).toContain("application/json");
  });

  test("local-only and paused watch history modes never send history pings upstream", async () => {
    // Fail-closed default: upstream /auth/innertube history ping is blocked with 403
    const blockedDefault = await fetch(`${baseUrl}/auth/innertube`, {
      method: "POST",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ endpoint: "history", body: { videoId: "dQw4w9WgXcQ" } }),
    });
    expect(blockedDefault.status).toBe(403);
    const blockedBody = (await blockedDefault.json()) as { ok: boolean; code: string; mode: string };
    expect(blockedBody.ok).toBe(false);
    expect(blockedBody.code).toBe("watch_history_local_only");
    expect(blockedBody.mode).toBe("local_only");

    // Local store history still records locally in local_only mode
    const recordLocal = await fetch(`${baseUrl}/store/history`, {
      method: "POST",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        track: { videoId: "dQw4w9WgXcQ", title: "Local Track", artist: "Local Artist", durationMs: 180000 },
      }),
    });
    expect(recordLocal.status).toBe(201);
    const localBody = (await recordLocal.json()) as { ok: boolean; mode: string; entry: { videoId: string } | null };
    expect(localBody.ok).toBe(true);
    expect(localBody.mode).toBe("local_only");
    expect(localBody.entry?.videoId).toBe("dQw4w9WgXcQ");

    // Enable paused mode via /store/settings/watchHistoryPaused
    const pauseRes = await fetch(`${baseUrl}/store/settings/watchHistoryPaused`, {
      method: "PUT",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ value: true }),
    });
    expect(pauseRes.status).toBe(200);

    // Paused mode skips writing local history and keeps upstream ping blocked
    const recordPaused = await fetch(`${baseUrl}/store/history`, {
      method: "POST",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        track: { videoId: "M7lc1UVf-VE", title: "Paused Track", artist: "Local Artist", durationMs: 120000 },
      }),
    });
    expect(recordPaused.status).toBe(200);
    const pausedBody = (await recordPaused.json()) as { ok: boolean; paused: boolean; entry: unknown; mode: string };
    expect(pausedBody).toEqual({ ok: true, entry: null, paused: true, mode: "paused" });

    const historyList = await fetch(`${baseUrl}/store/history`, {
      headers: authHeaders(),
    });
    expect(historyList.status).toBe(200);
    const listJson = (await historyList.json()) as { ok: boolean; history: Array<{ videoId: string }> };
    expect(listJson.ok).toBe(true);
    expect(listJson.history.some((h) => h.videoId === "M7lc1UVf-VE")).toBe(false);

    const blockedPaused = await fetch(`${baseUrl}/auth/innertube`, {
      method: "POST",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ endpoint: "history", body: { videoId: "M7lc1UVf-VE" } }),
    });
    expect(blockedPaused.status).toBe(403);
    const blockedPausedBody = (await blockedPaused.json()) as { ok: boolean; code: string; mode: string };
    expect(blockedPausedBody.ok).toBe(false);
    expect(blockedPausedBody.code).toBe("watch_history_local_only");
    expect(blockedPausedBody.mode).toBe("paused");
  });

  test("/_stream rejects empty and invalid tokens with 404 JSON", async () => {
    for (const token of ["", "bad!token", "..%2Fsecret"]) {
      const res = await fetch(`${baseUrl}/_stream/${token}`, {
        headers: authHeaders(),
      });
      expect(res.status).toBe(404);
      expect(res.headers.get("content-type")).toContain("application/json");
      const json = (await res.json()) as { ok: boolean; error: string };
      expect(json.ok).toBe(false);
      expect(json.error).toBe("stream not found");
    }
  });
});

import { describe, expect, test } from "bun:test";
import {
  CANARY_TARGETS,
  isLiveOptIn,
  redactCanaryText,
  runCanary,
  validateCanaryTargets,
} from "./canary_check";

describe("canary_check", () => {
  test("opt-in is strictly false by default and activates on --live or PREET_CANARY_LIVE=1", () => {
    expect(isLiveOptIn([], {})).toBe(false);
    expect(isLiveOptIn(["--dry-run"], { PREET_CANARY_LIVE: "0" })).toBe(false);
    expect(isLiveOptIn(["--live"], {})).toBe(true);
    expect(isLiveOptIn([], { PREET_CANARY_LIVE: "1" })).toBe(true);
  });

  test("deterministic dry-run passes 3 canonical targets without invoking fetch", async () => {
    let fetchCalled = false;
    const fakeFetch = (async () => {
      fetchCalled = true;
      return new Response("{}");
    }) as unknown as typeof fetch;

    const r1 = await runCanary({ live: false, fetchImpl: fakeFetch });
    const r2 = await runCanary({ live: false, fetchImpl: fakeFetch });

    expect(fetchCalled).toBe(false);
    expect(r1).toEqual(r2);
    expect(r1.schema_version).toBe(1);
    expect(r1.mode).toBe("dry-run");
    expect(r1.cookies_used).toBe(false);
    expect(r1.n40_clean).toBe(true);
    expect(r1.passed).toBe(3);
    expect(r1.failed).toBe(0);
    expect(validateCanaryTargets(CANARY_TARGETS)).toEqual([]);
  });

  test("live mode uses injected fetch cleanly without cookies and handles failures", async () => {
    const calls: string[] = [];
    const mockFetch = (async (input: string | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("BddP6PYo2gs")) {
        return new Response("upstream error", { status: 503 });
      }
      return new Response(JSON.stringify({ title: "Sample Track" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as unknown as typeof fetch;

    const report = await runCanary({ live: true, fetchImpl: mockFetch });
    expect(calls.length).toBe(3);
    expect(report.mode).toBe("live");
    expect(report.cookies_used).toBe(false);
    expect(report.passed).toBe(2);
    expect(report.failed).toBe(1);
  });

  test("redactCanaryText strips cookies, Authorization, SAPISIDHASH, and poToken", () => {
    const raw =
      "Cookie: SAPISID=abc123; HSID=def456\nAuthorization: SAPISIDHASH 1700000000_deadbeef\npoToken=xyz789";
    const cleaned = redactCanaryText(raw);
    expect(cleaned).not.toContain("abc123");
    expect(cleaned).not.toContain("def456");
    expect(cleaned).not.toContain("deadbeef");
    expect(cleaned).not.toContain("xyz789");
    expect(cleaned).toContain("[REDACTED]");
  });
});

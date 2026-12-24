#!/usr/bin/env bun
/**
 * Nightly 3-video canary runner for Preet.
 *
 * Strictly opt-in for network requests:
 *   - Default mode is 100% offline deterministic `dry-run`.
 *   - Live public metadata probe runs ONLY when `--live` is passed OR `PREET_CANARY_LIVE=1`.
 *   - Zero hardcoded cookies, SAPISID, PO tokens, or API keys.
 *   - N40 excluded integrations are strictly absent.
 */

import { EXCLUDED_TOKENS } from "./check_no_excluded";

export interface CanaryTarget {
  readonly id: string;
  readonly category: "audio_track" | "official_video" | "indic_devanagari";
  readonly expected_auth_mode: "AnonymousOnly";
  readonly sample_url: string;
}

export const CANARY_TARGETS: readonly CanaryTarget[] = [
  {
    id: "dQw4w9WgXcQ",
    category: "audio_track",
    expected_auth_mode: "AnonymousOnly",
    sample_url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  },
  {
    id: "kJQP7kiw5Fk",
    category: "official_video",
    expected_auth_mode: "AnonymousOnly",
    sample_url: "https://www.youtube.com/watch?v=kJQP7kiw5Fk",
  },
  {
    id: "BddP6PYo2gs",
    category: "indic_devanagari",
    expected_auth_mode: "AnonymousOnly",
    sample_url: "https://www.youtube.com/watch?v=BddP6PYo2gs",
  },
] as const;

export interface CanaryTargetResult {
  id: string;
  category: CanaryTarget["category"];
  auth_mode: "AnonymousOnly";
  ok: boolean;
  detail: string;
}

export interface CanaryReport {
  schema_version: 1;
  mode: "dry-run" | "live";
  opt_in_required: true;
  cookies_used: false;
  n40_clean: boolean;
  passed: number;
  failed: number;
  results: CanaryTargetResult[];
}

const SECRET_PATTERN =
  /(SAPISIDHASH\s+[^\s;,"']+|(?:Cookie|Authorization|X-Goog-AuthUser)\s*:\s*[^\r\n]+|(?:SAPISID|HSID|SSID|APISID|SID|poToken)=[^\s;&"']+)/gi;

export function redactCanaryText(input: string): string {
  return input.replace(SECRET_PATTERN, "[REDACTED]");
}

export function isLiveOptIn(args: readonly string[], env: Record<string, string | undefined>): boolean {
  return args.includes("--live") || env.PREET_CANARY_LIVE === "1";
}

export function validateCanaryTargets(targets: readonly CanaryTarget[]): string[] {
  const errors: string[] = [];
  if (targets.length !== 3) {
    errors.push(`expected 3 canary targets, got ${targets.length}`);
  }
  const seen = new Set<string>();
  for (const t of targets) {
    if (!/^[A-Za-z0-9_-]{11}$/.test(t.id)) {
      errors.push(`invalid YouTube video id: ${t.id}`);
    }
    if (seen.has(t.id)) {
      errors.push(`duplicate canary id: ${t.id}`);
    }
    seen.add(t.id);
    if (t.expected_auth_mode !== "AnonymousOnly") {
      errors.push(`canary target ${t.id} must use AnonymousOnly`);
    }
    if (!t.sample_url.startsWith("https://www.youtube.com/watch?v=")) {
      errors.push(`unexpected sample URL scheme for ${t.id}`);
    }
    const lower = `${t.id} ${t.category} ${t.sample_url}`.toLowerCase();
    for (const tok of EXCLUDED_TOKENS) {
      if (lower.includes(tok)) {
        errors.push(`N40 excluded token "${tok}" found in target ${t.id}`);
      }
    }
  }
  return errors;
}

export async function runCanary(options: {
  live: boolean;
  targets?: readonly CanaryTarget[];
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<CanaryReport> {
  const targets = options.targets ?? CANARY_TARGETS;
  const validationErrors = validateCanaryTargets(targets);
  if (validationErrors.length > 0) {
    return {
      schema_version: 1,
      mode: options.live ? "live" : "dry-run",
      opt_in_required: true,
      cookies_used: false,
      n40_clean: !validationErrors.some((e) => e.includes("N40")),
      passed: 0,
      failed: validationErrors.length,
      results: validationErrors.map((err, idx) => ({
        id: targets[idx]?.id ?? "invalid",
        category: targets[idx]?.category ?? "audio_track",
        auth_mode: "AnonymousOnly",
        ok: false,
        detail: redactCanaryText(err),
      })),
    };
  }

  if (!options.live) {
    return {
      schema_version: 1,
      mode: "dry-run",
      opt_in_required: true,
      cookies_used: false,
      n40_clean: true,
      passed: targets.length,
      failed: 0,
      results: targets.map((t) => ({
        id: t.id,
        category: t.category,
        auth_mode: "AnonymousOnly",
        ok: true,
        detail: "dry-run ok (network skipped; pass --live or PREET_CANARY_LIVE=1 for live probe)",
      })),
    };
  }

  const doFetch = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 8000;
  const results: CanaryTargetResult[] = [];

  for (const t of targets) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(t.sample_url)}&format=json`;
      const resp = await doFetch(oembedUrl, {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });
      if (!resp.ok) {
        results.push({
          id: t.id,
          category: t.category,
          auth_mode: "AnonymousOnly",
          ok: false,
          detail: `HTTP ${resp.status}`,
        });
      } else {
        const body = (await resp.json()) as { title?: unknown };
        const hasTitle = typeof body.title === "string" && body.title.length > 0;
        results.push({
          id: t.id,
          category: t.category,
          auth_mode: "AnonymousOnly",
          ok: hasTitle,
          detail: hasTitle ? "live oembed ok (anonymous, zero cookies)" : "missing title in oembed payload",
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      results.push({
        id: t.id,
        category: t.category,
        auth_mode: "AnonymousOnly",
        ok: false,
        detail: redactCanaryText(msg),
      });
    } finally {
      clearTimeout(timer);
    }
  }

  const passed = results.filter((r) => r.ok).length;
  return {
    schema_version: 1,
    mode: "live",
    opt_in_required: true,
    cookies_used: false,
    n40_clean: true,
    passed,
    failed: results.length - passed,
    results,
  };
}

if (import.meta.main) {
  const live = isLiveOptIn(process.argv.slice(2), process.env);
  const report = await runCanary({ live });
  console.log(JSON.stringify(report, null, 2));
  if (report.failed > 0) {
    process.exit(1);
  }
}

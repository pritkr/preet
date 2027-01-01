/**
 * Pure TypeScript reader for macOS Apple BinaryCookies (`.binarycookies`) files
 * written by `WKWebView` / `NSHTTPCookieStorage` (e.g. `nsh-macos-host.binarycookies`).
 *
 * Only returns YouTube/Google cookies needed for YouTube Music authentication.
 * Never logs raw cookie values.
 */

import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import type { StoredCookie } from "../auth_vault";

const APPLE_EPOCH_OFFSET_SEC = 978307200; // Seconds between 1970-01-01 and 2001-01-01
const MAGIC_COOK = 0x636f6f6b; // "cook" in big-endian
const FLAG_SECURE = 1 << 0;
const FLAG_HTTP_ONLY = 1 << 2;
const MAX_BINARY_COOKIES_BYTES = 16 * 1024 * 1024;
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;

const ALLOWED_DOMAIN_SUFFIXES = ["youtube.com", "google.com", "googleusercontent.com", "ggpht.com"] as const;

export interface BinaryCookiesCandidate {
  path: string;
  mtimeMs: number;
  size: number;
}

function isRelevantDomain(rawDomain: string): boolean {
  const domain = rawDomain.trim().toLowerCase().replace(/^\./, "");
  if (!domain) return false;
  return ALLOWED_DOMAIN_SUFFIXES.some((suffix) => domain === suffix || domain.endsWith(`.${suffix}`));
}

function readCString(buf: Uint8Array, offset: number, limit: number): string {
  if (offset < 0 || offset >= limit) return "";
  let end = offset;
  while (end < limit && buf[end] !== 0) end++;
  return new TextDecoder("utf-8", { fatal: false }).decode(buf.subarray(offset, end));
}

export function parseBinaryCookiesBuffer(input: Uint8Array): StoredCookie[] {
  if (!(input instanceof Uint8Array) || input.byteLength < 8) return [];
  const view = new DataView(input.buffer, input.byteOffset, input.byteLength);
  if (view.getUint32(0, false) !== MAGIC_COOK) {
    throw new Error("invalid binarycookies header");
  }
  const numPages = view.getUint32(4, false);
  const headerEnd = 8 + numPages * 4;
  if (numPages > 10_000 || headerEnd > input.byteLength) {
    throw new Error("invalid binarycookies page table");
  }

  const pageSizes: number[] = [];
  for (let i = 0; i < numPages; i++) {
    pageSizes.push(view.getUint32(8 + i * 4, false));
  }

  const cookies: StoredCookie[] = [];
  const seen = new Set<string>();
  let pageStart = headerEnd;

  for (const pageSize of pageSizes) {
    if (pageStart >= input.byteLength) break;
    if (pageSize < 8 || pageStart + pageSize > input.byteLength) {
      pageStart += pageSize;
      continue;
    }
    const numCookies = view.getUint32(pageStart + 4, true);
    const tableLength = 8 + numCookies * 4;
    const tableEnd = pageStart + tableLength;
    if (numCookies > 100_000 || tableEnd > pageStart + pageSize) {
      pageStart += pageSize;
      continue;
    }
    for (let c = 0; c < numCookies; c++) {
      const relOffset = view.getUint32(pageStart + 8 + c * 4, true);
      if (relOffset < tableLength) continue;
      const offset = pageStart + relOffset;
      if (offset + 48 > pageStart + pageSize) continue;
      const cookieSize = view.getUint32(offset, true);
      if (cookieSize < 48 || offset + cookieSize > pageStart + pageSize) continue;

      const flags = view.getUint32(offset + 8, true);
      const domainOffset = view.getUint32(offset + 16, true);
      const nameOffset = view.getUint32(offset + 20, true);
      const pathOffset = view.getUint32(offset + 24, true);
      const valueOffset = view.getUint32(offset + 28, true);
      const expiryApple = view.getFloat64(offset + 40, true);

      const cookieEnd = offset + cookieSize;
      const isStringOffsetInBounds = (relOffset: number): boolean =>
        relOffset >= 48 && relOffset < cookieSize;
      if (
        !isStringOffsetInBounds(domainOffset) ||
        !isStringOffsetInBounds(nameOffset) ||
        !isStringOffsetInBounds(pathOffset) ||
        !isStringOffsetInBounds(valueOffset)
      ) {
        continue;
      }

      const domain = readCString(input, offset + domainOffset, cookieEnd);
      const name = readCString(input, offset + nameOffset, cookieEnd);
      const path = readCString(input, offset + pathOffset, cookieEnd) || "/";
      const value = readCString(input, offset + valueOffset, cookieEnd);

      if (
        !name ||
        !value ||
        CONTROL_CHAR_RE.test(domain) ||
        CONTROL_CHAR_RE.test(name) ||
        CONTROL_CHAR_RE.test(path) ||
        CONTROL_CHAR_RE.test(value) ||
        !isRelevantDomain(domain)
      ) {
        continue;
      }
      const lowerDomain = domain.toLowerCase();
      const normalizedDomain = lowerDomain.startsWith(".") ? lowerDomain : `.${lowerDomain}`;
      const key = `${normalizedDomain}\0${path}\0${name}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const rawExpiresAtSec =
        Number.isFinite(expiryApple) && expiryApple > 0
          ? Math.floor(expiryApple + APPLE_EPOCH_OFFSET_SEC)
          : undefined;
      const expiresAtSec =
        rawExpiresAtSec !== undefined && Number.isSafeInteger(rawExpiresAtSec) && rawExpiresAtSec > 0
          ? rawExpiresAtSec
          : undefined;

      cookies.push({
        domain: normalizedDomain,
        path,
        name,
        value,
        secure: (flags & FLAG_SECURE) !== 0,
        httpOnly: (flags & FLAG_HTTP_ONLY) !== 0,
        ...(expiresAtSec ? { expires: expiresAtSec } : {}),
      });
    }
    pageStart += pageSize;
  }

  return cookies;
}

export function findMacOsWebKitCookieStores(homeDir: string = homedir()): BinaryCookiesCandidate[] {
  if (process.platform !== "darwin") return [];
  const httpStoragesDir = join(homeDir, "Library", "HTTPStorages");
  const candidates: BinaryCookiesCandidate[] = [];
  const addIfExists = (filePath: string) => {
    try {
      if (!existsSync(filePath)) return;
      const st = lstatSync(filePath);
      if (!st.isSymbolicLink() && st.isFile() && st.size > 0 && st.size <= MAX_BINARY_COOKIES_BYTES) {
        candidates.push({ path: filePath, mtimeMs: st.mtimeMs, size: st.size });
      }
    } catch {
      // Ignore unreadable paths.
    }
  };

  addIfExists(join(httpStoragesDir, "dev.preet.music.binarycookies"));
  addIfExists(join(httpStoragesDir, "nsh-macos-host.binarycookies"));

  try {
    for (const entry of readdirSync(httpStoragesDir)) {
      if (!entry.endsWith(".binarycookies")) continue;
      if (entry.includes("preet") || entry.startsWith("nsh-")) {
        const full = join(httpStoragesDir, entry);
        if (!candidates.some((c) => c.path === full)) addIfExists(full);
      }
    }
  } catch {
    // Ignore missing/unreadable directory.
  }

  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return candidates;
}

export function readMacOsWebKitYouTubeCookies(homeDir: string = homedir()): {
  sourcePath: string | null;
  cookies: StoredCookie[];
} {
  const candidates = findMacOsWebKitCookieStores(homeDir);
  for (const candidate of candidates) {
    try {
      const buf = readFileSync(candidate.path);
      const cookies = parseBinaryCookiesBuffer(buf);
      const hasSapisid = cookies.some((c) => c.name === "SAPISID" || c.name === "__Secure-3PAPISID");
      const hasSid = cookies.some((c) => c.name === "SID" || c.name === "__Secure-3PSID" || c.name === "__Secure-1PSID");
      if (hasSapisid && hasSid) {
        return { sourcePath: candidate.path, cookies };
      }
    } catch {
      // Try next candidate.
    }
  }
  return { sourcePath: null, cookies: [] };
}

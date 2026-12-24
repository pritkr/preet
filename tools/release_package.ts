#!/usr/bin/env bun
/**
 * Reproducible release tarball builder, SHA256SUMS.txt generator, and
 * RFC 8032 Ed25519 updater manifest sign/verify helper for Preet.
 *
 * Security rule: NEVER commit real private keys. Ephemeral keys are generated
 * in memory ONLY inside `--self-test` / unit tests and discarded immediately.
 */

import {
  createHash,
  createPublicKey,
  generateKeyPairSync,
  sign as cryptoSign,
  verify as cryptoVerify,
  type KeyObject,
} from "node:crypto";
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { gzipSync } from "node:zlib";

export type UpdateChannel = "stable" | "nightly";

export interface UpdaterManifest {
  schema_version: 1;
  version: string;
  version_code: number;
  channel: UpdateChannel;
  platform: string;
  protocol_major: number;
  artifact_name: string;
  size_bytes: number;
  sha256: string;
  signature_ed25519: string;
}

export const ED25519_SPKI_DER_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export function sha256Hex(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

export function formatSha256Sums(entries: readonly { fileName: string; sha256: string }[]): string {
  const sorted = [...entries].sort((a, b) => a.fileName.localeCompare(b.fileName));
  return sorted.map((e) => `${e.sha256}  ${e.fileName}\n`).join("");
}

/**
 * Deterministic canonical payload signed by Ed25519 (excludes `signature_ed25519`).
 */
export function canonicalManifestPayload(manifest: Omit<UpdaterManifest, "signature_ed25519">): Uint8Array {
  const canonical = JSON.stringify({
    schema_version: manifest.schema_version,
    version: manifest.version,
    version_code: manifest.version_code,
    channel: manifest.channel,
    platform: manifest.platform,
    protocol_major: manifest.protocol_major,
    artifact_name: manifest.artifact_name,
    size_bytes: manifest.size_bytes,
    sha256: manifest.sha256,
  });
  return new TextEncoder().encode(canonical);
}

export function rawEd25519PublicKeyHex(publicKey: KeyObject): string {
  const der = publicKey.export({ type: "spki", format: "der" }) as Buffer;
  if (der.length !== ED25519_SPKI_DER_PREFIX.length + 32) {
    throw new Error("unexpected Ed25519 SPKI DER length");
  }
  return der.subarray(ED25519_SPKI_DER_PREFIX.length).toString("hex");
}

export function publicKeyFromRawHex(pubKeyHex: string): KeyObject {
  if (!/^[0-9a-fA-F]{64}$/.test(pubKeyHex)) {
    throw new Error("Ed25519 public key must be 64 hex chars (32 bytes)");
  }
  const der = Buffer.concat([ED25519_SPKI_DER_PREFIX, Buffer.from(pubKeyHex, "hex")]);
  return createPublicKey({ key: der, format: "der", type: "spki" });
}

export function signManifestEd25519(
  unsignedManifest: Omit<UpdaterManifest, "signature_ed25519">,
  privateKey: KeyObject,
): UpdaterManifest {
  const payload = canonicalManifestPayload(unsignedManifest);
  const sig = cryptoSign(null, payload, privateKey);
  return {
    ...unsignedManifest,
    signature_ed25519: sig.toString("hex"),
  };
}

export function verifyManifestEd25519(
  manifest: UpdaterManifest,
  pubKeyHex: string,
  opts?: { currentVersionCode?: number },
): { ok: boolean; reason: string } {
  if (manifest.schema_version !== 1) {
    return { ok: false, reason: "unsupported schema_version" };
  }
  if (manifest.channel !== "stable" && manifest.channel !== "nightly") {
    return { ok: false, reason: "invalid update channel" };
  }
  if (!Number.isInteger(manifest.version_code) || manifest.version_code <= 0) {
    return { ok: false, reason: "invalid version_code" };
  }
  if (opts?.currentVersionCode !== undefined && manifest.version_code <= opts.currentVersionCode) {
    return { ok: false, reason: "downgrade or same version_code rejected" };
  }
  if (!/^[0-9a-f]{64}$/.test(manifest.sha256)) {
    return { ok: false, reason: "invalid artifact sha256 hex" };
  }
  if (!/^[0-9a-fA-F]{128}$/.test(manifest.signature_ed25519)) {
    return { ok: false, reason: "invalid Ed25519 signature hex length" };
  }
  try {
    const pubKey = publicKeyFromRawHex(pubKeyHex);
    const { signature_ed25519: sigHex, ...unsignedPart } = manifest;
    const payload = canonicalManifestPayload(unsignedPart);
    const valid = cryptoVerify(null, payload, pubKey, Buffer.from(sigHex, "hex"));
    return valid
      ? { ok: true, reason: "valid Ed25519 signature" }
      : { ok: false, reason: "Ed25519 signature verification failed" };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }
}

const FIXED_MTIME_SEC = 1767225600; // 2026-01-01T00:00:00Z

async function collectSortedEntries(rootDir: string, relPrefix = ""): Promise<string[]> {
  const dirPath = relPrefix ? join(rootDir, relPrefix) : rootDir;
  const entries = (await readdir(dirPath)).sort();
  const out: string[] = [];
  for (const name of entries) {
    const rel = relPrefix ? `${relPrefix}/${name}` : name;
    const info = await stat(join(rootDir, rel));
    out.push(rel);
    if (info.isDirectory()) {
      out.push(...(await collectSortedEntries(rootDir, rel)));
    }
  }
  return out;
}

function writeOctal(buf: Uint8Array, offset: number, length: number, value: number): void {
  const str = value.toString(8).padStart(length - 1, "0");
  buf.set(Buffer.from(str, "ascii"), offset);
  buf[offset + length - 1] = 0;
}

function ustarHeader(name: string, size: number, isDir: boolean): Uint8Array {
  const header = new Uint8Array(512);
  const fullName = isDir ? `${name}/` : name;
  const nameBytes = Buffer.from(fullName, "utf8");
  if (nameBytes.byteLength > 100) {
    throw new Error(`tar entry path exceeds 100 bytes: ${fullName}`);
  }
  header.set(nameBytes, 0);
  writeOctal(header, 100, 8, isDir ? 0o755 : 0o644);
  writeOctal(header, 108, 8, 0); // uid
  writeOctal(header, 116, 8, 0); // gid
  writeOctal(header, 124, 12, isDir ? 0 : size);
  writeOctal(header, 136, 12, FIXED_MTIME_SEC);
  header.fill(0x20, 148, 156); // checksum placeholder spaces
  header[156] = isDir ? 0x35 : 0x30; // '5' dir, '0' file
  header.set(Buffer.from("ustar\0", "ascii"), 257);
  header.set(Buffer.from("00", "ascii"), 263);
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += header[i]!;
  const chk = sum.toString(8).padStart(6, "0");
  header.set(Buffer.from(chk, "ascii"), 148);
  header[154] = 0;
  header[155] = 0x20;
  return header;
}

/**
 * Builds a reproducible `.tar.gz` from `sourceDir` (sorted names, fixed UTC mtime,
 * numeric uid/gid 0, normalized gzip header) and returns its bytes & SHA-256.
 * Works identically on macOS, Linux, and Windows without relying on GNU `tar` flags.
 */
export async function buildReproducibleTarball(
  sourceDir: string,
  outTarGzPath: string,
): Promise<{ path: string; sizeBytes: number; sha256: string }> {
  const entries = await collectSortedEntries(sourceDir);
  const chunks: Uint8Array[] = [];
  for (const rel of entries) {
    const abs = join(sourceDir, rel);
    const info = await stat(abs);
    if (info.isDirectory()) {
      chunks.push(ustarHeader(rel, 0, true));
      continue;
    }
    const content = await readFile(abs);
    chunks.push(ustarHeader(rel, content.byteLength, false));
    chunks.push(content);
    const rem = content.byteLength % 512;
    if (rem !== 0) {
      chunks.push(new Uint8Array(512 - rem));
    }
  }
  chunks.push(new Uint8Array(1024)); // two EOF zero blocks
  const gz = new Uint8Array(gzipSync(Buffer.concat(chunks), { level: 9 }));
  // Zero gzip MTIME (bytes 4..7) and OS byte (byte 9) for cross-OS determinism.
  gz[4] = 0;
  gz[5] = 0;
  gz[6] = 0;
  gz[7] = 0;
  gz[9] = 0;
  await writeFile(outTarGzPath, gz);
  return {
    path: outTarGzPath,
    sizeBytes: gz.byteLength,
    sha256: sha256Hex(gz),
  };
}

export async function runReleasePackageSelfTest(): Promise<{
  ok: boolean;
  reproducible_sha256: string;
  manifest_verified: boolean;
  tampered_rejected: boolean;
  wrong_key_rejected: boolean;
  downgrade_rejected: boolean;
}> {
  const workDir = await mkdtemp(join(tmpdir(), "preet-release-selftest-"));
  try {
    const stageDir = join(workDir, "stage");
    await Bun.write(join(stageDir, "preet.desktop"), await readFile("packaging/preet.desktop"));
    await Bun.write(join(stageDir, "preetd.service"), await readFile("packaging/preetd.service"));

    const tarA = await buildReproducibleTarball(stageDir, join(workDir, "preet-0.1.0-linux-x86_64-a.tar.gz"));
    const tarB = await buildReproducibleTarball(stageDir, join(workDir, "preet-0.1.0-linux-x86_64-b.tar.gz"));
    if (tarA.sha256 !== tarB.sha256) {
      throw new Error(`non-reproducible tarball: ${tarA.sha256} != ${tarB.sha256}`);
    }

    const sums = formatSha256Sums([
      { fileName: basename(tarA.path), sha256: tarA.sha256 },
    ]);
    await writeFile(join(workDir, "SHA256SUMS.txt"), sums, "utf8");

    // Ephemeral Ed25519 keypairs in memory only — NEVER written to repository.
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const { publicKey: wrongPubKey } = generateKeyPairSync("ed25519");
    const pubHex = rawEd25519PublicKeyHex(publicKey);
    const wrongPubHex = rawEd25519PublicKeyHex(wrongPubKey);

    const manifest = signManifestEd25519(
      {
        schema_version: 1,
        version: "0.1.0",
        version_code: 101,
        channel: "stable",
        platform: "linux-x86_64",
        protocol_major: 1,
        artifact_name: basename(tarA.path),
        size_bytes: tarA.sizeBytes,
        sha256: tarA.sha256,
      },
      privateKey,
    );

    const validRes = verifyManifestEd25519(manifest, pubHex, { currentVersionCode: 100 });
    const tamperedRes = verifyManifestEd25519({ ...manifest, size_bytes: manifest.size_bytes + 1 }, pubHex);
    const wrongKeyRes = verifyManifestEd25519(manifest, wrongPubHex);
    const downgradeRes = verifyManifestEd25519(manifest, pubHex, { currentVersionCode: 101 });

    const ok =
      validRes.ok &&
      !tamperedRes.ok &&
      !wrongKeyRes.ok &&
      !downgradeRes.ok;

    return {
      ok,
      reproducible_sha256: tarA.sha256,
      manifest_verified: validRes.ok,
      tampered_rejected: !tamperedRes.ok,
      wrong_key_rejected: !wrongKeyRes.ok,
      downgrade_rejected: !downgradeRes.ok,
    };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args.includes("--self-test")) {
    const res = await runReleasePackageSelfTest();
    console.log(JSON.stringify({ schema_version: 1, mode: "self-test", ...res }, null, 2));
    if (!res.ok) {
      process.exit(1);
    }
  } else {
    console.log("Usage: bun run tools/release_package.ts --self-test");
  }
}

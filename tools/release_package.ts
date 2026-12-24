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
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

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

/**
 * Builds a reproducible `.tar.gz` from `sourceDir` (sorted names, fixed UTC mtime,
 * numeric uid/gid 0, gzip `-n` with no timestamp) and returns its bytes & SHA-256.
 */
export async function buildReproducibleTarball(
  sourceDir: string,
  outTarGzPath: string,
): Promise<{ path: string; sizeBytes: number; sha256: string }> {
  const proc = Bun.spawn(
    [
      "tar",
      "--sort=name",
      "--mtime=UTC 2026-01-01 00:00:00",
      "--owner=0",
      "--group=0",
      "--numeric-owner",
      "-czf",
      outTarGzPath,
      "-C",
      sourceDir,
      ".",
    ],
    {
      env: { ...process.env, GZIP: "-n", TZ: "UTC" },
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const exitCode = await proc.exited;
  if (exitCode !== 0) {
    const stderr = await new Response(proc.stderr).text();
    throw new Error(`tar failed (${exitCode}): ${stderr.trim()}`);
  }
  const bytes = await readFile(outTarGzPath);
  return {
    path: outTarGzPath,
    sizeBytes: bytes.byteLength,
    sha256: sha256Hex(bytes),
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

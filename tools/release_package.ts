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

export interface MobileReleaseMatrix {
  schema_version: 1;
  app_name: string;
  bundle_id: string;
  version: string;
  build: number;
  nsh_manifest_path: string;
  required_capabilities: string[];
  android: {
    enabled: boolean;
    namespace: string;
    gradle_path: string;
    manifest_path: string;
    packaging_contract_path: string;
    min_sdk: number;
    compile_sdk: number;
    abi_filters: string[];
    legacy_packaging: boolean;
    artifact_name: string;
    required_native_libs: string[];
  };
  ios: {
    enabled: boolean;
    bundle_id: string;
    info_plist_template: string;
    entitlements_template: string;
    readme_path: string;
    min_ios_version: string;
    required_background_modes: string[];
    allows_arbitrary_loads: boolean;
    required_ats_domains: string[];
  };
  signing: {
    algorithm: "ed25519";
    manifest_schema_version: 1;
    require_downgrade_protection: boolean;
  };
}

export interface MobileMatrixCheckResult {
  ok: boolean;
  bundle_id: string;
  errors: string[];
  checks: {
    bundle_id_parity: boolean;
    nsh_capabilities_aligned: boolean;
    android_min_sdk: boolean;
    android_arm64_only: boolean;
    android_reproducible_packaging: boolean;
    android_contract_present: boolean;
    ios_bundle_id: boolean;
    ios_background_audio: boolean;
    ios_ats_hardened: boolean;
    ios_templates_present: boolean;
    ed25519_manifest_integrity: boolean;
  };
}

const FORBIDDEN_ANDROID_ABIS = ["armeabi-v7a", "x86", "x86_64"] as const;

function parsePlistStringValue(xml: string, key: string): string | null {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = xml.match(new RegExp(`<key>${escaped}</key>\\s*<string>([^<]*)</string>`));
  return match ? match[1]!.trim() : null;
}

function parsePlistArrayStrings(xml: string, key: string): string[] {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = xml.match(new RegExp(`<key>${escaped}</key>\\s*<array>([\\s\\S]*?)</array>`));
  if (!match) return [];
  const items: string[] = [];
  for (const m of match[1]!.matchAll(/<string>([^<]*)<\/string>/g)) {
    items.push(m[1]!.trim());
  }
  return items;
}

function parsePlistBooleanValue(xml: string, key: string): boolean | null {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = xml.match(new RegExp(`<key>${escaped}</key>\\s*<(true|false)\\s*/>`));
  if (!match) return null;
  return match[1] === "true";
}

function parseGradleString(content: string, field: string): string | null {
  const match = content.match(new RegExp(`\\b${field}\\s*=\\s*"([^"]+)"`));
  return match ? match[1]! : null;
}

function parseGradleInt(content: string, field: string): number | null {
  const match = content.match(new RegExp(`\\b${field}\\s*=\\s*(\\d+)`));
  return match ? Number.parseInt(match[1]!, 10) : null;
}

async function readTextIfExists(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return null;
  }
}

export async function verifyMobileReleaseMatrix(opts?: {
  rootDir?: string;
  matrixPath?: string;
}): Promise<MobileMatrixCheckResult> {
  const rootDir = opts?.rootDir ?? process.cwd();
  const matrixPath = opts?.matrixPath ?? join(rootDir, "packaging/mobile_release_matrix.json");
  const errors: string[] = [];
  const checks: MobileMatrixCheckResult["checks"] = {
    bundle_id_parity: false,
    nsh_capabilities_aligned: false,
    android_min_sdk: false,
    android_arm64_only: false,
    android_reproducible_packaging: false,
    android_contract_present: false,
    ios_bundle_id: false,
    ios_background_audio: false,
    ios_ats_hardened: false,
    ios_templates_present: false,
    ed25519_manifest_integrity: false,
  };

  const matrixRaw = await readTextIfExists(matrixPath);
  if (matrixRaw === null) {
    return {
      ok: false,
      bundle_id: "",
      errors: [`missing mobile release matrix: ${matrixPath}`],
      checks,
    };
  }

  let matrix: MobileReleaseMatrix;
  try {
    matrix = JSON.parse(matrixRaw) as MobileReleaseMatrix;
  } catch (err) {
    return {
      ok: false,
      bundle_id: "",
      errors: [`invalid JSON in mobile release matrix: ${err instanceof Error ? err.message : String(err)}`],
      checks,
    };
  }

  if (matrix.schema_version !== 1) {
    errors.push(`unsupported matrix schema_version: ${String(matrix.schema_version)}`);
  }

  // 1. NSH manifest parity & capability alignment
  const nshRaw = await readTextIfExists(join(rootDir, matrix.nsh_manifest_path));
  if (nshRaw === null) {
    errors.push(`missing nsh manifest: ${matrix.nsh_manifest_path}`);
  } else {
    try {
      const nsh = JSON.parse(nshRaw) as {
        id?: string;
        version?: string;
        build?: number;
        capabilities?: Record<string, unknown>;
      };
      const bundleOk =
        Boolean(matrix.bundle_id) &&
        nsh.id === matrix.bundle_id &&
        matrix.ios.bundle_id === matrix.bundle_id &&
        nsh.version === matrix.version &&
        nsh.build === matrix.build;
      checks.bundle_id_parity = bundleOk;
      if (!bundleOk) {
        errors.push(
          `bundle/version parity mismatch: matrix=(${matrix.bundle_id}, ${matrix.version}, ${matrix.build}) nsh=(${String(nsh.id)}, ${String(nsh.version)}, ${String(nsh.build)}) ios=(${matrix.ios.bundle_id})`,
        );
      }

      const caps = nsh.capabilities ?? {};
      const missingCaps = matrix.required_capabilities.filter((cap) => {
        const val = caps[cap];
        return val === undefined || val === false || val === null;
      });
      checks.nsh_capabilities_aligned = missingCaps.length === 0;
      if (missingCaps.length > 0) {
        errors.push(`missing required nsh.json capabilities: ${missingCaps.join(", ")}`);
      }
    } catch (err) {
      errors.push(`invalid JSON in ${matrix.nsh_manifest_path}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // 2. Android Gradle, manifest, and packaging contract verification
  const gradleRaw = await readTextIfExists(join(rootDir, matrix.android.gradle_path));
  if (gradleRaw === null) {
    errors.push(`missing Android build.gradle.kts: ${matrix.android.gradle_path}`);
  } else {
    const namespace = parseGradleString(gradleRaw, "namespace");
    if (namespace !== matrix.android.namespace) {
      errors.push(`Android namespace mismatch: expected ${matrix.android.namespace}, got ${String(namespace)}`);
    }

    const minSdk = parseGradleInt(gradleRaw, "minSdk");
    const minSdkOk = minSdk !== null && minSdk >= 28 && minSdk === matrix.android.min_sdk;
    checks.android_min_sdk = minSdkOk;
    if (!minSdkOk) {
      errors.push(`Android minSdk must be >= 28 and match matrix (${matrix.android.min_sdk}), got ${String(minSdk)}`);
    }

    const abiFiltersMatches = [...gradleRaw.matchAll(/abiFilters\s*\+=\s*"([^"]+)"/g)].map((m) => m[1]!);
    const hasArm64 = abiFiltersMatches.includes("arm64-v8a");
    const forbiddenFound = FORBIDDEN_ANDROID_ABIS.filter((abi) => abiFiltersMatches.includes(abi));
    const arm64OnlyOk = hasArm64 && forbiddenFound.length === 0 && matrix.android.abi_filters.length === 1 && matrix.android.abi_filters[0] === "arm64-v8a";
    checks.android_arm64_only = arm64OnlyOk;
    if (!arm64OnlyOk) {
      errors.push(
        `Android ABI policy violation: found [${abiFiltersMatches.join(", ")}] (must include arm64-v8a only)`,
      );
    }

    const hasLegacyFalse = /useLegacyPackaging\s*=\s*false/.test(gradleRaw);
    const hasReproducibleOrder = /isReproducibleFileOrder\s*=\s*true/.test(gradleRaw);
    const hasNoTimestamps = /isPreserveFileTimestamps\s*=\s*false/.test(gradleRaw);
    const reproOk = hasLegacyFalse && hasReproducibleOrder && hasNoTimestamps && matrix.android.legacy_packaging === false;
    checks.android_reproducible_packaging = reproOk;
    if (!reproOk) {
      errors.push(
        "Android reproducible packaging missing required flags (useLegacyPackaging = false, isReproducibleFileOrder = true, isPreserveFileTimestamps = false)",
      );
    }
  }

  const androidManifestRaw = await readTextIfExists(join(rootDir, matrix.android.manifest_path));
  const androidContractRaw = await readTextIfExists(join(rootDir, matrix.android.packaging_contract_path));
  const androidContractOk =
    androidManifestRaw !== null &&
    androidContractRaw !== null &&
    androidContractRaw.includes(`"${matrix.bundle_id}"`) &&
    androidContractRaw.includes(`"arm64-v8a"`) &&
    androidContractRaw.includes("PreetCoreBridge") &&
    androidContractRaw.includes("PreetDspAudioProcessor");
  checks.android_contract_present = androidContractOk;
  if (!androidContractOk) {
    errors.push("missing or incomplete Android manifest / PreetPackagingContract.kt");
  }

  // 3. iOS plist, entitlements, and README verification
  const plistRaw = await readTextIfExists(join(rootDir, matrix.ios.info_plist_template));
  const entitlementsRaw = await readTextIfExists(join(rootDir, matrix.ios.entitlements_template));
  const iosReadmeRaw = await readTextIfExists(join(rootDir, matrix.ios.readme_path));

  if (plistRaw === null) {
    errors.push(`missing iOS Info.plist template: ${matrix.ios.info_plist_template}`);
  } else {
    const plistBundleId = parsePlistStringValue(plistRaw, "CFBundleIdentifier");
    const iosBundleOk = plistBundleId === matrix.bundle_id && plistBundleId === matrix.ios.bundle_id;
    checks.ios_bundle_id = iosBundleOk;
    if (!iosBundleOk) {
      errors.push(`iOS CFBundleIdentifier mismatch: expected ${matrix.bundle_id}, got ${String(plistBundleId)}`);
    }

    const bgModes = parsePlistArrayStrings(plistRaw, "UIBackgroundModes");
    const missingBgModes = matrix.ios.required_background_modes.filter((mode) => !bgModes.includes(mode));
    checks.ios_background_audio = missingBgModes.length === 0;
    if (missingBgModes.length > 0) {
      errors.push(`iOS Info.plist missing UIBackgroundModes: ${missingBgModes.join(", ")}`);
    }

    const allowsArbitrary = parsePlistBooleanValue(plistRaw, "NSAllowsArbitraryLoads");
    const missingDomains = matrix.ios.required_ats_domains.filter((domain) => !plistRaw.includes(`<key>${domain}</key>`));
    const atsOk = allowsArbitrary === false && matrix.ios.allows_arbitrary_loads === false && missingDomains.length === 0;
    checks.ios_ats_hardened = atsOk;
    if (!atsOk) {
      if (allowsArbitrary !== false) {
        errors.push(`iOS NSAllowsArbitraryLoads must be false, got ${String(allowsArbitrary)}`);
      }
      if (missingDomains.length > 0) {
        errors.push(`iOS NSExceptionDomains missing required domains: ${missingDomains.join(", ")}`);
      }
    }
  }

  const iosTemplatesOk =
    entitlementsRaw !== null &&
    entitlementsRaw.includes("keychain-access-groups") &&
    entitlementsRaw.includes(matrix.bundle_id) &&
    iosReadmeRaw !== null;
  checks.ios_templates_present = iosTemplatesOk;
  if (!iosTemplatesOk) {
    errors.push("missing or incomplete iOS entitlements template / README.md");
  }

  // 4. Ed25519 manifest integrity verification (ephemeral in-memory keypair only)
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const pubHex = rawEd25519PublicKeyHex(publicKey);
  const digest = sha256Hex(new TextEncoder().encode(matrixRaw));
  const signedManifest = signManifestEd25519(
    {
      schema_version: matrix.signing.manifest_schema_version,
      version: matrix.version,
      version_code: matrix.build,
      channel: "stable",
      platform: "android-arm64-v8a",
      protocol_major: 1,
      artifact_name: matrix.android.artifact_name,
      size_bytes: Buffer.byteLength(matrixRaw, "utf8"),
      sha256: digest,
    },
    privateKey,
  );
  const validSig = verifyManifestEd25519(signedManifest, pubHex, { currentVersionCode: 0 }).ok;
  const tamperedRejected = !verifyManifestEd25519({ ...signedManifest, sha256: "f".repeat(64) }, pubHex).ok;
  const downgradeRejected = !verifyManifestEd25519(signedManifest, pubHex, { currentVersionCode: matrix.build }).ok;
  const signingOk =
    matrix.signing.algorithm === "ed25519" &&
    matrix.signing.require_downgrade_protection === true &&
    validSig &&
    tamperedRejected &&
    downgradeRejected;
  checks.ed25519_manifest_integrity = signingOk;
  if (!signingOk) {
    errors.push("Ed25519 manifest integrity verification failed");
  }

  return {
    ok: errors.length === 0,
    bundle_id: matrix.bundle_id,
    errors,
    checks,
  };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const runSelfTest = args.includes("--self-test");
  const runMobileMatrix = args.includes("--verify-mobile-matrix");
  if (!runSelfTest && !runMobileMatrix) {
    console.log("Usage: bun run tools/release_package.ts [--self-test] [--verify-mobile-matrix]");
    process.exit(1);
  }

  let ok = true;
  const output: Record<string, unknown> = { schema_version: 1 };
  if (runSelfTest) {
    const res = await runReleasePackageSelfTest();
    output.self_test = res;
    ok = ok && res.ok;
  }
  if (runMobileMatrix) {
    const res = await verifyMobileReleaseMatrix();
    output.mobile_matrix = res;
    ok = ok && res.ok;
  }
  output.ok = ok;
  console.log(JSON.stringify(output, null, 2));
  if (!ok) {
    process.exit(1);
  }
}

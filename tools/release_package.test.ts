import { describe, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_PERF_BUDGETS,
  evaluatePerfBudgets,
  rankTopModules,
} from "./perf_budget_audit";
import {
  formatSha256Sums,
  rawEd25519PublicKeyHex,
  runReleasePackageSelfTest,
  signManifestEd25519,
  verifyManifestEd25519,
  verifyMobileReleaseMatrix,
} from "./release_package";

describe("release_package", () => {
  test("formatSha256Sums sorts entries deterministically", () => {
    const out = formatSha256Sums([
      { fileName: "preet-b.tar.gz", sha256: "b".repeat(64) },
      { fileName: "preet-a.tar.gz", sha256: "a".repeat(64) },
    ]);
    expect(out).toBe(`${"a".repeat(64)}  preet-a.tar.gz\n${"b".repeat(64)}  preet-b.tar.gz\n`);
  });

  test("Ed25519 manifest signing verifies positive and rejects tampered/wrong-key/truncated/downgrade", () => {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const { publicKey: otherPub } = generateKeyPairSync("ed25519");
    const pubHex = rawEd25519PublicKeyHex(publicKey);
    const otherHex = rawEd25519PublicKeyHex(otherPub);

    const manifest = signManifestEd25519(
      {
        schema_version: 1,
        version: "0.2.0",
        version_code: 200,
        channel: "nightly",
        platform: "linux-x86_64",
        protocol_major: 1,
        artifact_name: "preet-0.2.0-linux-x86_64.tar.gz",
        size_bytes: 123456,
        sha256: "0".repeat(64),
      },
      privateKey,
    );

    expect(verifyManifestEd25519(manifest, pubHex, { currentVersionCode: 199 }).ok).toBe(true);
    expect(verifyManifestEd25519(manifest, otherHex).ok).toBe(false);
    expect(verifyManifestEd25519({ ...manifest, channel: "stable" }, pubHex).ok).toBe(false);
    expect(verifyManifestEd25519({ ...manifest, signature_ed25519: manifest.signature_ed25519.slice(0, 64) }, pubHex).ok).toBe(false);
    expect(verifyManifestEd25519(manifest, pubHex, { currentVersionCode: 200 }).ok).toBe(false);
    expect(verifyManifestEd25519(manifest, pubHex, { currentVersionCode: 250 }).ok).toBe(false);
  });

  test("--self-test builds identical reproducible tarballs and cleans up temp dir", async () => {
    const result = await runReleasePackageSelfTest();
    expect(result.ok).toBe(true);
    expect(result.reproducible_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(result.manifest_verified).toBe(true);
    expect(result.tampered_rejected).toBe(true);
    expect(result.wrong_key_rejected).toBe(true);
    expect(result.downgrade_rejected).toBe(true);
  });
});

describe("mobile release matrix verification", () => {
  async function copyMobileFixture(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), "preet-mobile-matrix-"));
    const paths = [
      "packaging/mobile_release_matrix.json",
      "clients/nsh_desktop/nsh.json",
      "platform/android/preet-core/build.gradle.kts",
      "platform/android/preet-core/src/main/AndroidManifest.xml",
      "platform/android/preet-core/src/main/kotlin/dev/preet/music/core/PreetPackagingContract.kt",
      "platform/ios/Info.plist.template",
      "platform/ios/Preet.entitlements.template",
      "platform/ios/README.md",
    ];
    for (const rel of paths) {
      await cp(rel, join(dir, rel), { recursive: false });
    }
    return dir;
  }

  test("passes against repository mobile matrix and templates", async () => {
    const res = await verifyMobileReleaseMatrix();
    expect(res.ok).toBe(true);
    expect(res.bundle_id).toBe("dev.preet.music");
    expect(res.errors).toEqual([]);
    expect(Object.values(res.checks).every(Boolean)).toBe(true);
  });

  test("rejects drifted bundle ID", async () => {
    const dir = await copyMobileFixture();
    try {
      const plistPath = join(dir, "platform/ios/Info.plist.template");
      const plist = await readFile(plistPath, "utf8");
      await writeFile(plistPath, plist.replace("dev.preet.music", "dev.preet.wrong"), "utf8");

      const res = await verifyMobileReleaseMatrix({ rootDir: dir });
      expect(res.ok).toBe(false);
      expect(res.checks.ios_bundle_id).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("rejects drifted NSH bundle ID (bundle_id_parity)", async () => {
    const dir = await copyMobileFixture();
    try {
      const nshPath = join(dir, "clients/nsh_desktop/nsh.json");
      const nsh = await readFile(nshPath, "utf8");
      await writeFile(nshPath, nsh.replace('"id": "dev.preet.music"', '"id": "dev.preet.wrong"'), "utf8");

      const res = await verifyMobileReleaseMatrix({ rootDir: dir });
      expect(res.ok).toBe(false);
      expect(res.checks.bundle_id_parity).toBe(false);
      expect(res.checks.ios_bundle_id).toBe(true);
      expect(res.errors.some((error) => error.includes("bundle/version parity mismatch"))).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("rejects drifted Android packaging contract bundle ID", async () => {
    const dir = await copyMobileFixture();
    try {
      const contractPath = join(
        dir,
        "platform/android/preet-core/src/main/kotlin/dev/preet/music/core/PreetPackagingContract.kt",
      );
      const contract = await readFile(contractPath, "utf8");
      await writeFile(
        contractPath,
        contract.replace(
          'const val HOST_APP_ID: String = "dev.preet.music"',
          'const val HOST_APP_ID: String = "dev.preet.wrong"',
        ),
        "utf8",
      );

      const res = await verifyMobileReleaseMatrix({ rootDir: dir });
      expect(res.ok).toBe(false);
      expect(res.checks.android_contract_present).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("rejects Android minSdk below 28", async () => {
    const dir = await copyMobileFixture();
    try {
      const gradlePath = join(dir, "platform/android/preet-core/build.gradle.kts");
      const gradle = await readFile(gradlePath, "utf8");
      await writeFile(gradlePath, gradle.replace("minSdk = 28", "minSdk = 27"), "utf8");

      const res = await verifyMobileReleaseMatrix({ rootDir: dir });
      expect(res.ok).toBe(false);
      expect(res.checks.android_min_sdk).toBe(false);
      expect(res.errors.some((error) => error.includes("Android minSdk must be >= 28"))).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("rejects Android minSdk drift from the matrix", async () => {
    const dir = await copyMobileFixture();
    try {
      const gradlePath = join(dir, "platform/android/preet-core/build.gradle.kts");
      const gradle = await readFile(gradlePath, "utf8");
      await writeFile(gradlePath, gradle.replace("minSdk = 28", "minSdk = 29"), "utf8");

      const res = await verifyMobileReleaseMatrix({ rootDir: dir });
      expect(res.ok).toBe(false);
      expect(res.checks.android_min_sdk).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("rejects missing arm64-v8a ABI filter or forbidden ABI", async () => {
    const dir = await copyMobileFixture();
    try {
      const gradlePath = join(dir, "platform/android/preet-core/build.gradle.kts");
      const gradle = await readFile(gradlePath, "utf8");
      await writeFile(gradlePath, gradle.replaceAll('abiFilters += "arm64-v8a"', 'abiFilters += "x86_64"'), "utf8");

      const res = await verifyMobileReleaseMatrix({ rootDir: dir });
      expect(res.ok).toBe(false);
      expect(res.checks.android_arm64_only).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("rejects forbidden ABI alongside arm64-v8a", async () => {
    const dir = await copyMobileFixture();
    try {
      const gradlePath = join(dir, "platform/android/preet-core/build.gradle.kts");
      const gradle = await readFile(gradlePath, "utf8");
      await writeFile(
        gradlePath,
        gradle.replace(
          'abiFilters += "arm64-v8a"',
          'abiFilters += "arm64-v8a"\n            abiFilters += "x86_64"',
        ),
        "utf8",
      );

      const res = await verifyMobileReleaseMatrix({ rootDir: dir });
      expect(res.ok).toBe(false);
      expect(res.checks.android_arm64_only).toBe(false);
      expect(res.errors.some((error) => error.includes("Android ABI policy violation"))).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("rejects missing iOS background audio mode", async () => {
    const dir = await copyMobileFixture();
    try {
      const plistPath = join(dir, "platform/ios/Info.plist.template");
      const plist = await readFile(plistPath, "utf8");
      await writeFile(plistPath, plist.replace("<string>audio</string>", ""), "utf8");

      const res = await verifyMobileReleaseMatrix({ rootDir: dir });
      expect(res.ok).toBe(false);
      expect(res.checks.ios_background_audio).toBe(false);
      expect(res.errors.some((error) => error.includes("UIBackgroundModes: audio"))).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("release perf budget guard", () => {
  test("locks the documented release perf budget ceilings", () => {
    expect(DEFAULT_PERF_BUDGETS).toEqual({
      maxUncompressedBytes: 1.2 * 1024 * 1024,
      maxGzippedBytes: 350 * 1024,
      maxBridgeInitMs: 250,
    });
  });

  test("evaluatePerfBudgets passes at the ceiling and reports every over-budget metric", () => {
    const atLimit = evaluatePerfBudgets({
      uncompressedBytes: DEFAULT_PERF_BUDGETS.maxUncompressedBytes,
      gzippedBytes: DEFAULT_PERF_BUDGETS.maxGzippedBytes,
      bridgeInitMs: DEFAULT_PERF_BUDGETS.maxBridgeInitMs,
    });
    expect(atLimit).toEqual({ ok: true, violations: [] });

    const over = evaluatePerfBudgets({
      uncompressedBytes: DEFAULT_PERF_BUDGETS.maxUncompressedBytes + 1,
      gzippedBytes: DEFAULT_PERF_BUDGETS.maxGzippedBytes + 1,
      bridgeInitMs: DEFAULT_PERF_BUDGETS.maxBridgeInitMs + 1,
    });
    expect(over.ok).toBe(false);
    expect(over.violations.map((violation) => violation.metric)).toEqual([
      "uncompressedBytes",
      "gzippedBytes",
      "bridgeInitMs",
    ]);
  });

  test("rankTopModules sorts by size descending and caps the report list", () => {
    const ranked = rankTopModules(
      [
        { path: "clients/nsh_desktop/src/a.ts", bytes: 10 },
        { path: "clients/nsh_desktop/src/b.ts", bytes: 40 },
        { path: "clients/nsh_desktop/src/c.ts", bytes: 30 },
      ],
      2,
    );
    expect(ranked).toEqual([
      { path: "clients/nsh_desktop/src/b.ts", bytes: 40 },
      { path: "clients/nsh_desktop/src/c.ts", bytes: 30 },
    ]);
  });
});

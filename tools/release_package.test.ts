import { describe, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import {
  formatSha256Sums,
  rawEd25519PublicKeyHex,
  runReleasePackageSelfTest,
  signManifestEd25519,
  verifyManifestEd25519,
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

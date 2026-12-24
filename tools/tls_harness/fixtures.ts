import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface CertPair {
  certPath: string;
  keyPath: string;
  certPem: string;
  keyPem: string;
}

export interface TlsFixtures {
  dir: string;
  caCertPath: string;
  caCertPem: string;
  positive: CertPair; // #0 valid CA-signed localhost
  expired: CertPair; // #1 expired
  notYetValid: CertPair; // #2 not yet valid
  wrongHostname: CertPair; // #3 SAN=DNS:evil.example.com
  selfSigned: CertPair; // #4 self-signed untrusted
  wrongEku: CertPair; // #5 EKU=clientAuth only
  missingSan: CertPair; // #6 CN=localhost, no SAN
  unknownIntermediate: CertPair; // #7 unknown root -> intermediate -> leaf (fullchain)
  tamperedSignature: CertPair; // #8 valid cert with flipped signature byte
  cleanup: () => void;
}

function runOpenSsl(args: string[], cwd: string): void {
  const proc = Bun.spawnSync(["openssl", ...args], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  if (proc.exitCode !== 0) {
    const stderr = new TextDecoder().decode(proc.stderr).trim();
    throw new Error(`openssl ${args.join(" ")} failed (exit ${proc.exitCode}): ${stderr}`);
  }
}

function formatUtc(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    String(date.getUTCFullYear()) +
    pad(date.getUTCMonth() + 1) +
    pad(date.getUTCDate()) +
    pad(date.getUTCHours()) +
    pad(date.getUTCMinutes()) +
    pad(date.getUTCSeconds()) +
    "Z"
  );
}

function loadPair(certPath: string, keyPath: string): CertPair {
  return {
    certPath,
    keyPath,
    certPem: readFileSync(certPath, "utf8"),
    keyPem: readFileSync(keyPath, "utf8"),
  };
}

function generateEcKey(keyPath: string, cwd: string): void {
  runOpenSsl(
    ["ecparam", "-name", "prime256v1", "-genkey", "-noout", "-out", keyPath],
    cwd,
  );
}

function generateCsr(keyPath: string, csrPath: string, cn: string, cwd: string): void {
  runOpenSsl(
    ["req", "-new", "-key", keyPath, "-out", csrPath, "-subj", `/CN=${cn}`],
    cwd,
  );
}

interface SignOptions {
  caConfigPath: string;
  csrPath: string;
  certPath: string;
  extSection: string;
  startDate: Date;
  endDate: Date;
  cwd: string;
}

function signWithCa(opts: SignOptions): void {
  runOpenSsl(
    [
      "ca",
      "-batch",
      "-notext",
      "-config",
      opts.caConfigPath,
      "-extensions",
      opts.extSection,
      "-startdate",
      formatUtc(opts.startDate),
      "-enddate",
      formatUtc(opts.endDate),
      "-in",
      opts.csrPath,
      "-out",
      opts.certPath,
    ],
    opts.cwd,
  );
}

function writeCaConfig(
  cfgPath: string,
  dir: string,
  caCertPath: string,
  caKeyPath: string,
  indexPath: string,
  serialPath: string,
): void {
  const cfg = `
[ ca ]
default_ca = CA_default

[ CA_default ]
dir               = ${dir}
new_certs_dir     = ${dir}
database          = ${indexPath}
serial            = ${serialPath}
certificate       = ${caCertPath}
private_key       = ${caKeyPath}
default_md        = sha256
policy            = policy_loose
unique_subject    = no
copy_extensions   = none
rand_serial       = no

[ policy_loose ]
commonName        = supplied

[ v3_intermediate ]
basicConstraints       = critical,CA:TRUE,pathlen:0
keyUsage               = critical,keyCertSign,cRLSign
subjectKeyIdentifier   = hash
authorityKeyIdentifier = keyid:always,issuer

[ v3_localhost ]
basicConstraints       = CA:FALSE
keyUsage               = critical,digitalSignature
extendedKeyUsage       = serverAuth
subjectAltName         = DNS:localhost,IP:127.0.0.1
subjectKeyIdentifier   = hash
authorityKeyIdentifier = keyid,issuer

[ v3_wrong_host ]
basicConstraints       = CA:FALSE
keyUsage               = critical,digitalSignature
extendedKeyUsage       = serverAuth
subjectAltName         = DNS:evil.example.com
subjectKeyIdentifier   = hash
authorityKeyIdentifier = keyid,issuer

[ v3_wrong_eku ]
basicConstraints       = CA:FALSE
keyUsage               = critical,digitalSignature
extendedKeyUsage       = clientAuth
subjectAltName         = DNS:localhost,IP:127.0.0.1
subjectKeyIdentifier   = hash
authorityKeyIdentifier = keyid,issuer

[ v3_missing_san ]
basicConstraints       = CA:FALSE
keyUsage               = critical,digitalSignature
extendedKeyUsage       = serverAuth
subjectKeyIdentifier   = hash
authorityKeyIdentifier = keyid,issuer
`;
  writeFileSync(cfgPath, cfg);
}

function createCa(prefix: string, cn: string, dir: string) {
  const keyPath = join(dir, `${prefix}.key`);
  const certPath = join(dir, `${prefix}.crt`);
  const indexPath = join(dir, `${prefix}.index.txt`);
  const serialPath = join(dir, `${prefix}.serial`);
  const cfgPath = join(dir, `${prefix}.cnf`);

  writeFileSync(indexPath, "");
  writeFileSync(serialPath, "1000\n");

  generateEcKey(keyPath, dir);
  runOpenSsl(
    [
      "req",
      "-x509",
      "-new",
      "-key",
      keyPath,
      "-sha256",
      "-days",
      "365",
      "-out",
      certPath,
      "-subj",
      `/CN=${cn}`,
      "-addext",
      "basicConstraints=critical,CA:TRUE",
      "-addext",
      "keyUsage=critical,keyCertSign,cRLSign",
      "-addext",
      "subjectKeyIdentifier=hash",
    ],
    dir,
  );

  writeCaConfig(cfgPath, dir, certPath, keyPath, indexPath, serialPath);
  return { keyPath, certPath, cfgPath };
}

export function generateFixtures(): TlsFixtures {
  const dir = mkdtempSync(join(tmpdir(), "preet-tls-harness-"));
  const cleanup = () => {
    rmSync(dir, { recursive: true, force: true });
  };

  try {
    const now = Date.now();
    const day = 86_400_000;
    const validStart = new Date(now - 1 * day);
    const validEnd = new Date(now + 30 * day);

    // Primary trusted root CA
    const rootCa = createCa("root_ca", "Preet Harness Root CA", dir);

    const makeLeaf = (
      name: string,
      cn: string,
      extSection: string,
      startDate = validStart,
      endDate = validEnd,
      caCfg = rootCa.cfgPath,
    ): CertPair => {
      const keyPath = join(dir, `${name}.key`);
      const csrPath = join(dir, `${name}.csr`);
      const certPath = join(dir, `${name}.crt`);
      generateEcKey(keyPath, dir);
      generateCsr(keyPath, csrPath, cn, dir);
      signWithCa({ caConfigPath: caCfg, csrPath, certPath, extSection, startDate, endDate, cwd: dir });
      return loadPair(certPath, keyPath);
    };

    // #0 Positive control
    const positive = makeLeaf("00_positive", "localhost", "v3_localhost");

    // #1 Expired cert
    const expired = makeLeaf(
      "01_expired",
      "localhost",
      "v3_localhost",
      new Date(now - 30 * day),
      new Date(now - 1 * day),
    );

    // #2 Not-yet-valid cert
    const notYetValid = makeLeaf(
      "02_not_yet_valid",
      "localhost",
      "v3_localhost",
      new Date(now + 10 * day),
      new Date(now + 40 * day),
    );

    // #3 Wrong hostname
    const wrongHostname = makeLeaf("03_wrong_hostname", "evil.example.com", "v3_wrong_host");

    // #4 Self-signed untrusted cert
    const selfKeyPath = join(dir, "04_self_signed.key");
    const selfCertPath = join(dir, "04_self_signed.crt");
    generateEcKey(selfKeyPath, dir);
    runOpenSsl(
      [
        "req",
        "-x509",
        "-new",
        "-key",
        selfKeyPath,
        "-sha256",
        "-days",
        "30",
        "-out",
        selfCertPath,
        "-subj",
        "/CN=localhost",
        "-addext",
        "basicConstraints=CA:FALSE",
        "-addext",
        "keyUsage=critical,digitalSignature",
        "-addext",
        "extendedKeyUsage=serverAuth",
        "-addext",
        "subjectAltName=DNS:localhost,IP:127.0.0.1",
      ],
      dir,
    );
    const selfSigned = loadPair(selfCertPath, selfKeyPath);

    // #5 Wrong EKU (clientAuth only)
    const wrongEku = makeLeaf("05_wrong_eku", "localhost", "v3_wrong_eku");

    // #6 Missing SAN (CN-only)
    const missingSan = makeLeaf("06_missing_san", "localhost", "v3_missing_san");

    // #7 Unknown intermediate CA chain (untrusted root -> intermediate -> leaf)
    const untrustedRoot = createCa("07_untrusted_root", "Untrusted Root CA", dir);
    const interKeyPath = join(dir, "07_inter.key");
    const interCsrPath = join(dir, "07_inter.csr");
    const interCertPath = join(dir, "07_inter.crt");
    const interIndexPath = join(dir, "07_inter.index.txt");
    const interSerialPath = join(dir, "07_inter.serial");
    const interCfgPath = join(dir, "07_inter.cnf");
    writeFileSync(interIndexPath, "");
    writeFileSync(interSerialPath, "2000\n");
    generateEcKey(interKeyPath, dir);
    generateCsr(interKeyPath, interCsrPath, "Unknown Intermediate CA", dir);
    signWithCa({
      caConfigPath: untrustedRoot.cfgPath,
      csrPath: interCsrPath,
      certPath: interCertPath,
      extSection: "v3_intermediate",
      startDate: validStart,
      endDate: validEnd,
      cwd: dir,
    });
    writeCaConfig(interCfgPath, dir, interCertPath, interKeyPath, interIndexPath, interSerialPath);
    const interLeaf = makeLeaf("07_leaf", "localhost", "v3_localhost", validStart, validEnd, interCfgPath);
    const interChainPath = join(dir, "07_fullchain.crt");
    writeFileSync(interChainPath, interLeaf.certPem + "\n" + readFileSync(interCertPath, "utf8"));
    const unknownIntermediate = loadPair(interChainPath, interLeaf.keyPath);

    // #8 Tampered signature (flip last byte of positive leaf DER signature)
    const validDerPath = join(dir, "08_valid.der");
    const tamperedDerPath = join(dir, "08_tampered.der");
    const tamperedCertPath = join(dir, "08_tampered.crt");
    runOpenSsl(["x509", "-in", positive.certPath, "-outform", "DER", "-out", validDerPath], dir);
    const derBuf = Buffer.from(readFileSync(validDerPath));
    derBuf[derBuf.length - 1] = derBuf[derBuf.length - 1]! ^ 0xff;
    writeFileSync(tamperedDerPath, derBuf);
    runOpenSsl(["x509", "-inform", "DER", "-in", tamperedDerPath, "-outform", "PEM", "-out", tamperedCertPath], dir);
    const tamperedSignature = loadPair(tamperedCertPath, positive.keyPath);

    return {
      dir,
      caCertPath: rootCa.certPath,
      caCertPem: readFileSync(rootCa.certPath, "utf8"),
      positive,
      expired,
      notYetValid,
      wrongHostname,
      selfSigned,
      wrongEku,
      missingSan,
      unknownIntermediate,
      tamperedSignature,
      cleanup,
    };
  } catch (err) {
    cleanup();
    throw err;
  }
}

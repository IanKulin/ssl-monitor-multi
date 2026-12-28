// Generates TLS fixtures for the certificate-check tests with `openssl`.
// Usage: node scripts/make-fixtures.ts [outDir]   (default tests/fixtures/tls)
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

export const FIXTURE_DOMAIN = "test-fixture.example";

export interface FixtureSpec {
  name: string; // file stem and hostname label
  days: number; // validity; days_left is days - 1 just after generation
  signer: "ca" | "self";
  key: "rsa" | "ec";
  san?: string; // defaults to <name>.test-fixture.example
  serve?: boolean; // false: used by a stub (e.g. ntfy) rather than the fixture servers
}

export const FIXTURES: FixtureSpec[] = [
  { name: "short", days: 6, signer: "ca", key: "rsa" }, // ~5 days: critical
  { name: "warn", days: 21, signer: "ca", key: "rsa" }, // ~20 days: warning
  { name: "ok", days: 91, signer: "ca", key: "rsa" }, // ~90 days: normal
  { name: "self", days: 91, signer: "self", key: "rsa" },
  { name: "ec", days: 91, signer: "ca", key: "ec" },
  {
    name: "mismatch",
    days: 91,
    signer: "ca",
    key: "rsa",
    san: `other.${FIXTURE_DOMAIN}`,
  },
  { name: "ntfy", days: 91, signer: "ca", key: "rsa", serve: false },
];

export const hostFor = (name: string) => `${name}.${FIXTURE_DOMAIN}`;

function openssl(args: string[], cwd: string): void {
  execFileSync("openssl", args, { cwd, stdio: ["ignore", "ignore", "pipe"] });
}

export function checkOpenssl(): void {
  try {
    execFileSync("openssl", ["version"], { stdio: "ignore" });
  } catch {
    throw new Error(
      "openssl is required to generate the TLS test fixtures. Install it and make sure it is on PATH.",
    );
  }
}

export function makeFixtures(outDir: string): void {
  checkOpenssl();
  mkdirSync(outDir, { recursive: true });
  const genKey = (file: string, key: "rsa" | "ec") =>
    openssl(
      key === "rsa"
        ? [
            "genpkey",
            "-algorithm",
            "RSA",
            "-pkeyopt",
            "rsa_keygen_bits:2048",
            "-out",
            file,
          ]
        : [
            "genpkey",
            "-algorithm",
            "EC",
            "-pkeyopt",
            "ec_paramgen_curve:P-256",
            "-out",
            file,
          ],
      outDir,
    );

  genKey("ca.key", "rsa");
  writeFileSync(
    path.join(outDir, "ca.ext"),
    "basicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\nsubjectKeyIdentifier=hash\n",
  );
  openssl(
    [
      "req",
      "-new",
      "-key",
      "ca.key",
      "-subj",
      "/CN=SSL Monitor Test CA",
      "-out",
      "ca.csr",
    ],
    outDir,
  );
  openssl(
    [
      "x509",
      "-req",
      "-in",
      "ca.csr",
      "-signkey",
      "ca.key",
      "-days",
      "365",
      "-extfile",
      "ca.ext",
      "-out",
      "ca.crt",
    ],
    outDir,
  );

  for (const f of FIXTURES) {
    const san = f.san ?? hostFor(f.name);
    writeFileSync(
      path.join(outDir, `${f.name}.ext`),
      `basicConstraints=CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\n` +
        `extendedKeyUsage=serverAuth\nsubjectAltName=DNS:${san}\n`,
    );
    genKey(`${f.name}.key`, f.key);
    openssl(
      [
        "req",
        "-new",
        "-key",
        `${f.name}.key`,
        "-subj",
        `/CN=${san}`,
        "-out",
        `${f.name}.csr`,
      ],
      outDir,
    );
    const signer =
      f.signer === "ca"
        ? ["-CA", "ca.crt", "-CAkey", "ca.key", "-CAcreateserial"]
        : ["-signkey", `${f.name}.key`];
    openssl(
      [
        "x509",
        "-req",
        "-in",
        `${f.name}.csr`,
        ...signer,
        "-days",
        String(f.days),
        "-extfile",
        `${f.name}.ext`,
        "-out",
        `${f.name}.crt`,
      ],
      outDir,
    );
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    makeFixtures(process.argv[2] ?? path.join("tests", "fixtures", "tls"));
    console.log("TLS fixtures generated");
  } catch (err) {
    console.error((err as Error).message);
    process.exit(1);
  }
}

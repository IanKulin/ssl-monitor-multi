import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseTestHostMap } from "../../src/config.ts";
import {
  checkCertificate,
  daysLeft,
  type CheckOptions,
} from "../../src/scan/checkCertificate.ts";
import { hostFor } from "../../scripts/make-fixtures.ts";
import {
  BLACKHOLE_HOST,
  startTlsFixtures,
  type RunningFixtures,
} from "../helpers/tlsFixtures.ts";

let fx: RunningFixtures;
let dir: string;
let opts: CheckOptions;

before(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "sslmon-tls-"));
  fx = await startTlsFixtures(dir);
  opts = {
    safe: {
      allowPrivateTargets: true,
      testHostMap: parseTestHostMap(JSON.stringify(fx.hostMap)),
    },
    extraCa: [fx.ca],
    timeoutMs: 5000,
  };
});

after(async () => {
  await fx?.close();
  rmSync(dir, { recursive: true, force: true });
});

function ok(r: Awaited<ReturnType<typeof checkCertificate>>) {
  assert.ok(
    !("error" in r),
    `unexpected error: ${"error" in r ? r.error : ""}`,
  );
  return r;
}

describe("checkCertificate against local fixtures", () => {
  test("ok: valid chain, ~90 days, RSA 2048", async () => {
    const r = ok(await checkCertificate(hostFor("ok"), opts));
    assert.equal(r.chain_valid, 1);
    assert.equal(r.chain_error, null);
    assert.equal(r.days_left, 90);
    assert.equal(r.key_type, "RSA 2048");
    assert.match(r.expiry_date, /^\d{4}-\d{2}-\d{2}T/);
  });

  test("short and warn fixtures", async () => {
    assert.equal(
      ok(await checkCertificate(hostFor("short"), opts)).days_left,
      5,
    );
    assert.equal(
      ok(await checkCertificate(hostFor("warn"), opts)).days_left,
      20,
    );
  });

  test("self-signed: chain invalid with DEPTH_ZERO_SELF_SIGNED_CERT, expiry still filled", async () => {
    const r = ok(await checkCertificate(hostFor("self"), opts));
    assert.equal(r.chain_valid, 0);
    assert.equal(r.chain_error, "DEPTH_ZERO_SELF_SIGNED_CERT");
    assert.equal(r.days_left, 90);
  });

  test("hostname mismatch: ERR_TLS_CERT_ALTNAME_INVALID, expiry still filled", async () => {
    const r = ok(await checkCertificate(hostFor("mismatch"), opts));
    assert.equal(r.chain_valid, 0);
    assert.equal(r.chain_error, "ERR_TLS_CERT_ALTNAME_INVALID");
    assert.ok(r.expiry_date);
  });

  test("EC fixture gives EC 256", async () => {
    assert.equal(
      ok(await checkCertificate(hostFor("ec"), opts)).key_type,
      "EC 256",
    );
  });

  test("black hole times out and leaves no sockets open", async () => {
    const before = process
      .getActiveResourcesInfo()
      .filter((r) => r === "TCPSocketWrap").length;
    const t0 = Date.now();
    const r = await checkCertificate(BLACKHOLE_HOST, {
      ...opts,
      timeoutMs: 300,
    });
    assert.deepEqual(r, { error: "Timed out after 0.3s" });
    assert.ok(Date.now() - t0 < 2000);
    await new Promise((res) => setTimeout(res, 50));
    const afterCount = process
      .getActiveResourcesInfo()
      .filter((x) => x === "TCPSocketWrap").length;
    assert.ok(
      afterCount <= before,
      `sockets before=${before} after=${afterCount}`,
    );
  });

  test("ALLOW_PRIVATE_TARGETS=false: Destination not allowed", async () => {
    const r = await checkCertificate(hostFor("ok"), {
      ...opts,
      safe: { ...opts.safe, allowPrivateTargets: false },
    });
    assert.deepEqual(r, { error: "Destination not allowed" });
  });

  test("unresolvable host gives a DNS error", async () => {
    const r = await checkCertificate("nothing-here.example.invalid", opts);
    assert.ok("error" in r);
    assert.match(r.error, /DNS lookup failed/);
  });
});

test("days_left uses Math.floor: expired 1.5 days ago is -2", () => {
  const now = new Date("2026-06-10T12:00:00Z");
  assert.equal(daysLeft(new Date("2026-06-09T00:00:00Z"), now), -2);
  assert.equal(daysLeft(new Date("2026-06-11T11:59:59Z"), now), 0);
  assert.equal(daysLeft(new Date("2026-06-11T12:00:00Z"), now), 1);
});

test("make-fixtures without openssl on PATH exits with a clear message", () => {
  const out = mkdtempSync(path.join(tmpdir(), "sslmon-noopenssl-"));
  const r = spawnSync(process.execPath, ["scripts/make-fixtures.ts", out], {
    env: { PATH: "/nonexistent" },
    encoding: "utf8",
  });
  rmSync(out, { recursive: true, force: true });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /openssl/);
  assert.doesNotMatch(r.stderr, /\n\s+at /);
});

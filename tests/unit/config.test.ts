import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  ConfigError,
  loadConfig,
  DEFAULT_POSTMARK_API_URL,
} from "../../src/config.ts";
import { env } from "../helpers/env.ts";

function errorsFor(e: NodeJS.ProcessEnv): string[] {
  try {
    loadConfig(e);
  } catch (err) {
    assert.ok(err instanceof ConfigError);
    return err.errors;
  }
  assert.fail("expected loadConfig to throw");
}

describe("loadConfig", () => {
  test("a valid env loads with defaults", () => {
    const { config, warnings } = loadConfig(env());
    assert.deepEqual(warnings, []);
    assert.equal(config.port, 3000);
    assert.equal(config.dbDir, "data");
    assert.equal(config.nodeEnv, "production");
    assert.equal(config.secureCookie, true);
    assert.equal(config.systemPostmarkStream, "outbound");
    assert.equal(config.postmarkApiUrl, DEFAULT_POSTMARK_API_URL);
    assert.equal(config.scanIntervalHours, 24);
    assert.equal(config.scanConcurrency, 10);
    assert.equal(config.maxSitesPerUser, 25);
    assert.equal(config.registrationOpen, true);
    assert.equal(config.allowPrivateTargets, false);
    assert.equal(config.testHostMap.size, 0);
    assert.equal(config.encryptionKey.length, 32);
    assert.ok(Object.isFrozen(config));
  });

  test("an empty env throws one error naming every missing required variable", () => {
    let thrown: unknown;
    try {
      loadConfig({});
    } catch (err) {
      thrown = err;
    }
    assert.ok(thrown instanceof ConfigError);
    for (const name of [
      "TRUST_PROXY",
      "SESSION_SECRET",
      "COOKIE_SECRET",
      "CSRF_SECRET",
      "ENCRYPTION_KEY",
      "APP_BASE_URL",
      "SYSTEM_POSTMARK_TOKEN",
      "SYSTEM_POSTMARK_FROM",
    ]) {
      assert.match(
        thrown.message,
        new RegExp(name),
        `${name} missing from error`,
      );
    }
    assert.equal(thrown.errors.length, 8);
  });

  test("a short secret is rejected", () => {
    assert.match(
      errorsFor(env({ SESSION_SECRET: "x".repeat(31) }))[0],
      /SESSION_SECRET/,
    );
  });

  for (const key of ["zz".repeat(32), "ab".repeat(31), "ab".repeat(33)]) {
    test(`ENCRYPTION_KEY ${key.length} chars "${key.slice(0, 4)}…" is rejected`, () => {
      assert.match(
        errorsFor(env({ ENCRYPTION_KEY: key }))[0],
        /ENCRYPTION_KEY/,
      );
    });
  }

  for (const url of [
    "https://x.example.com/",
    "ftp://x.example.com",
    "x.example.com",
    "/rel",
  ]) {
    test(`APP_BASE_URL ${url} is rejected`, () => {
      assert.match(errorsFor(env({ APP_BASE_URL: url }))[0], /APP_BASE_URL/);
    });
  }

  test("http and https base URLs are accepted", () => {
    assert.equal(
      loadConfig(env({ APP_BASE_URL: "http://localhost:3000" })).config
        .appBaseUrl,
      "http://localhost:3000",
    );
  });

  const ranges: [string, string][] = [
    ["SCAN_INTERVAL_HOURS", "0"],
    ["SCAN_INTERVAL_HOURS", "169"],
    ["SCAN_INTERVAL_HOURS", "1.5"],
    ["SCAN_CONCURRENCY", "0"],
    ["SCAN_CONCURRENCY", "101"],
    ["MAX_SITES_PER_USER", "0"],
    ["MAX_SITES_PER_USER", "abc"],
  ];
  for (const [name, value] of ranges) {
    test(`${name}=${value} is rejected`, () => {
      assert.match(errorsFor(env({ [name]: value }))[0], new RegExp(name));
    });
  }

  test("integer bounds are inclusive", () => {
    const { config } = loadConfig(
      env({
        SCAN_INTERVAL_HOURS: "168",
        SCAN_CONCURRENCY: "1",
        MAX_SITES_PER_USER: "1",
      }),
    );
    assert.equal(config.scanIntervalHours, 168);
    assert.equal(config.scanConcurrency, 1);
    assert.equal(config.maxSitesPerUser, 1);
  });

  test("SECURE_COOKIE is only off for the exact string false", () => {
    assert.equal(
      loadConfig(env({ SECURE_COOKIE: "false" })).config.secureCookie,
      false,
    );
    assert.equal(
      loadConfig(env({ SECURE_COOKIE: "FALSE" })).config.secureCookie,
      true,
    );
    assert.equal(
      loadConfig(env({ SECURE_COOKIE: "0" })).config.secureCookie,
      true,
    );
    assert.equal(
      loadConfig(env({ SECURE_COOKIE: "" })).config.secureCookie,
      true,
    );
  });

  test("ADMIN_EMAILS is parsed to a lower-cased set", () => {
    const { config } = loadConfig(
      env({ ADMIN_EMAILS: " Admin@Example.com, ,b@x.io " }),
    );
    assert.deepEqual([...config.adminEmails], ["admin@example.com", "b@x.io"]);
  });

  test("TRUST_PROXY handling", () => {
    assert.equal(loadConfig(env({ TRUST_PROXY: "1" })).config.trustProxy, 1);
    assert.equal(
      loadConfig(env({ TRUST_PROXY: "true" })).config.trustProxy,
      true,
    );
    assert.equal(
      loadConfig(env({ TRUST_PROXY: "false" })).config.trustProxy,
      false,
    );
    assert.equal(
      loadConfig(env({ TRUST_PROXY: "loopback" })).config.trustProxy,
      "loopback",
    );
    assert.match(errorsFor(env({ TRUST_PROXY: "" }))[0], /TRUST_PROXY/);
    assert.match(errorsFor(env({ TRUST_PROXY: undefined }))[0], /TRUST_PROXY/);
  });

  test("POSTMARK_API_URL is honoured only with NODE_ENV=test", () => {
    const t = loadConfig(
      env({ NODE_ENV: "test", POSTMARK_API_URL: "http://127.0.0.1:4010" }),
    );
    assert.equal(t.config.postmarkApiUrl, "http://127.0.0.1:4010");
    assert.deepEqual(t.warnings, []);

    const p = loadConfig(env({ POSTMARK_API_URL: "http://127.0.0.1:4010" }));
    assert.equal(p.config.postmarkApiUrl, DEFAULT_POSTMARK_API_URL);
    assert.equal(p.warnings.length, 1);
    assert.match(p.warnings[0], /POSTMARK_API_URL/);
  });

  test("TEST_HOST_MAP is parsed with NODE_ENV=test", () => {
    const { config } = loadConfig(
      env({
        NODE_ENV: "test",
        TEST_HOST_MAP:
          '{"Short.test-fixture.example":"127.0.0.1:8443","v6.example":"[::1]:9000"}',
      }),
    );
    assert.deepEqual(config.testHostMap.get("short.test-fixture.example"), {
      ip: "127.0.0.1",
      port: 8443,
    });
    assert.deepEqual(config.testHostMap.get("v6.example"), {
      ip: "::1",
      port: 9000,
    });
  });

  for (const bad of [
    "{not json",
    "[]",
    '{"a.example":"127.0.0.1"}',
    '{"a.example":"x:1"}',
  ]) {
    test(`malformed TEST_HOST_MAP ${bad} is an error in test`, () => {
      assert.match(
        errorsFor(env({ NODE_ENV: "test", TEST_HOST_MAP: bad }))[0],
        /TEST_HOST_MAP/,
      );
    });
  }

  test("TEST_HOST_MAP is ignored with a warning outside test", () => {
    const { config, warnings } = loadConfig(
      env({ TEST_HOST_MAP: "{not json" }),
    );
    assert.equal(config.testHostMap.size, 0);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /TEST_HOST_MAP/);
  });

  test("ALLOW_PRIVATE_TARGETS=true gives a warning", () => {
    const { config, warnings } = loadConfig(
      env({ ALLOW_PRIVATE_TARGETS: "true" }),
    );
    assert.equal(config.allowPrivateTargets, true);
    assert.match(warnings[0], /ALLOW_PRIVATE_TARGETS/);
  });

  test("REGISTRATION_OPEN=false closes registration", () => {
    assert.equal(
      loadConfig(env({ REGISTRATION_OPEN: "false" })).config.registrationOpen,
      false,
    );
  });
});

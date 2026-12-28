import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { collectSecrets, findSecretsInLogs } from "../e2e/logSecrets.ts";
import type { CapturedEmail } from "../e2e/stubs/postmark.ts";

test("the E2E log check catches a leaked code or token", () => {
  const token = "ab".repeat(32);
  const email = {
    token: "pm-user-token",
    TextBody: `Your verification code is: 123456\nhttp://x/verify?token=${token}`,
  } as CapturedEmail;
  const secrets = collectSecrets([email], [{ topic: "my-topic-1" } as never]);
  assert.ok(secrets.includes("123456"));
  assert.ok(secrets.includes(token));
  assert.ok(secrets.includes("pm-user-token"));

  const dir = mkdtempSync(path.join(tmpdir(), "sslmon-logs-"));
  try {
    writeFileSync(
      path.join(dir, "clean.log"),
      '{"pid":1123456,"msg":"System mail sent"}\n',
    );
    assert.deepEqual(findSecretsInLogs(secrets, dir), []);
    writeFileSync(
      path.join(dir, "leak.log"),
      `{"msg":"code was 123456 token ${token}"}\n`,
    );
    assert.equal(findSecretsInLogs(secrets, dir).length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

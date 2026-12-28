import { test } from "node:test";
import assert from "node:assert/strict";
import {
  emailError,
  newPasswordErrors,
  passwordError,
} from "../../src/validation.ts";
import { pendingUsable } from "../../src/verification.ts";
import type { PendingRegistration } from "../../src/db/types.ts";

test("a 73-byte password is rejected and a 72-byte one accepted", () => {
  const p73 = "é".repeat(36) + "a"; // 36*2 + 1 = 73 bytes, 37 characters
  assert.equal(Buffer.byteLength(p73), 73);
  assert.match(passwordError(p73) ?? "", /too long/);
  assert.equal(passwordError("é".repeat(36)), null); // 72 bytes
  assert.match(passwordError("é".repeat(37)) ?? "", /too long/); // 74 bytes
});

test("password minimum is 10 bytes", () => {
  assert.match(passwordError("123456789") ?? "", /at least 10/);
  assert.equal(passwordError("1234567890"), null);
});

test("passwords must match", () => {
  assert.deepEqual(newPasswordErrors("abcdefghijk", "abcdefghijk"), []);
  assert.match(newPasswordErrors("abcdefghijk", "abcdefghijX")[0], /match/);
});

test("email validation", () => {
  assert.equal(emailError("a@b.co"), null);
  assert.ok(emailError(""));
  assert.ok(emailError("nodomain"));
  assert.ok(emailError("a@b"));
  assert.ok(emailError("a b@c.com"));
  assert.ok(emailError(`${"a".repeat(250)}@b.co`));
});

test("pending rows: expired, attempts and link mode", () => {
  const now = new Date("2026-06-01T12:00:00.000Z");
  const row: PendingRegistration = {
    id: "p",
    email: "a@b.co",
    password_hash: "h",
    code_hash: "c",
    link_token_hash: "l",
    attempts: 0,
    last_sent_at: "2026-06-01T00:00:00.000Z",
    created_at: "2026-06-01T00:00:00.000Z",
    expires_at: "2026-06-02T00:00:00.000Z",
  };
  assert.equal(pendingUsable(row, now, "code"), true);
  assert.equal(pendingUsable(undefined, now, "code"), false);
  assert.equal(
    pendingUsable(
      { ...row, expires_at: "2026-06-01T11:59:59.999Z" },
      now,
      "code",
    ),
    false,
  );
  assert.equal(
    pendingUsable(
      { ...row, expires_at: "2026-06-01T11:59:59.999Z" },
      now,
      "link",
    ),
    false,
  );
  assert.equal(pendingUsable({ ...row, attempts: 5 }, now, "code"), false);
  assert.equal(pendingUsable({ ...row, attempts: 4 }, now, "code"), true);
  assert.equal(pendingUsable({ ...row, attempts: 5 }, now, "link"), true);
});

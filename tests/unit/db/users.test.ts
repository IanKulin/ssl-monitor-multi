import { test } from "node:test";
import assert from "node:assert/strict";
import { makeUser, useTempDb } from "../../helpers/db.ts";
import { app } from "../../../src/db/connection.ts";
import {
  dbConfirmRegistration,
  dbCreateSite,
  dbDeleteSite,
  dbDeleteUser,
  dbGetPendingByEmail,
  dbGetSettings,
  dbGetUserByEmail,
  dbInsertNotificationLog,
  dbListDueUserIds,
  dbReplaceReset,
  dbUpsertNotificationState,
  dbUpsertPending,
  dbUpsertResult,
  isUniqueViolation,
} from "../../../src/db.ts";
import { generateId } from "../../../src/crypto.ts";

useTempDb();
const NOW = "2026-06-01T00:00:00.000Z";

function count(table: string, where = "1=1", ...args: unknown[]): number {
  return (
    app()
      .prepare(`SELECT count(*) AS n FROM ${table} WHERE ${where}`)
      .get(...args) as { n: number }
  ).n;
}

function addSite(userId: string, hostname = "example.com", name = "Example") {
  const id = generateId();
  dbCreateSite(userId, { id, name, hostname, now: NOW });
  return id;
}

test("emails are case-insensitive: UNIQUE and lookup", () => {
  makeUser("A@x.com");
  assert.throws(
    () => makeUser("a@x.com"),
    (err) => isUniqueViolation(err),
  );
  assert.equal(dbGetUserByEmail("a@X.COM")?.email, "A@x.com");
});

test("deleting a user cascades to everything they own", () => {
  const u = makeUser();
  const s = addSite(u);
  dbUpsertResult(u, s, {
    checked_at: NOW,
    expiry_date: NOW,
    days_left: 10,
    key_type: "RSA 2048",
    chain_valid: 1,
    chain_error: null,
    error: null,
  });
  dbUpsertNotificationState(u, s, "warning", NOW);
  dbInsertNotificationLog(u, {
    id: generateId(),
    siteId: s,
    siteName: "Example",
    channel: "email",
    status: "warning",
    ok: true,
    detail: "200",
    now: NOW,
  });
  dbReplaceReset(u, "hash", NOW, NOW);
  for (const t of [
    "user_settings",
    "sites",
    "scan_results",
    "notification_state",
    "notification_log",
    "password_resets",
  ]) {
    assert.equal(count(t), 1, `${t} before`);
  }
  dbDeleteUser(u);
  for (const t of [
    "users",
    "user_settings",
    "sites",
    "scan_results",
    "notification_state",
    "notification_log",
    "password_resets",
  ]) {
    assert.equal(count(t), 0, `${t} after`);
  }
});

test("deleting a site nulls notification_log.site_id and keeps site_name", () => {
  const u = makeUser();
  const s = addSite(u, "example.com", "My site");
  dbInsertNotificationLog(u, {
    id: generateId(),
    siteId: s,
    siteName: "My site",
    channel: "ntfy",
    status: "critical",
    ok: false,
    detail: "boom",
    now: NOW,
  });
  dbDeleteSite(u, s);
  const row = app()
    .prepare("SELECT site_id, site_name FROM notification_log")
    .get() as {
    site_id: string | null;
    site_name: string;
  };
  assert.equal(row.site_id, null);
  assert.equal(row.site_name, "My site");
});

test("a second password reset row for a user replaces the first", () => {
  const u = makeUser();
  dbReplaceReset(u, "first", NOW, NOW);
  dbReplaceReset(u, "second", NOW, NOW);
  assert.equal(count("password_resets"), 1);
  assert.equal(count("password_resets", "token_hash = ?", "second"), 1);
});

test("confirming a registration creates the user and settings and deletes the pending row", () => {
  dbUpsertPending({
    id: "p1",
    email: "New@x.com",
    passwordHash: "h",
    codeHash: "c",
    linkTokenHash: "l",
    now: NOW,
    expiresAt: NOW,
  });
  const pending = dbGetPendingByEmail("new@x.com")!;
  dbConfirmRegistration(pending, "u1", "tok", NOW);
  assert.equal(dbGetUserByEmail("new@x.com")?.id, "u1");
  assert.equal(dbGetSettings("u1")?.warning_days, 28);
  assert.equal(dbGetSettings("u1")?.critical_days, 7);
  assert.equal(count("pending_registrations"), 0);
});

test("confirming when the user already exists throws UNIQUE and rolls back", () => {
  makeUser("race@x.com");
  dbUpsertPending({
    id: "p1",
    email: "race@x.com",
    passwordHash: "h",
    codeHash: "c",
    linkTokenHash: "l",
    now: NOW,
    expiresAt: NOW,
  });
  const pending = dbGetPendingByEmail("race@x.com")!;
  assert.throws(
    () => dbConfirmRegistration(pending, "u2", "tok2", NOW),
    (err) => isUniqueViolation(err),
  );
  assert.equal(count("pending_registrations"), 1);
  assert.equal(count("user_settings", "user_id = ?", "u2"), 0);
});

test("re-registering the same email replaces the pending row", () => {
  const base = { passwordHash: "h", codeHash: "c", now: NOW, expiresAt: NOW };
  dbUpsertPending({ ...base, id: "p1", email: "a@x.com", linkTokenHash: "l1" });
  dbUpsertPending({ ...base, id: "p2", email: "A@X.com", linkTokenHash: "l2" });
  assert.equal(count("pending_registrations"), 1);
  assert.equal(dbGetPendingByEmail("a@x.com")?.id, "p2");
});

test("scheduler picks only due, enabled, non-disabled users with an enabled site", () => {
  const due = makeUser();
  addSite(due);
  const recent = makeUser();
  addSite(recent);
  app()
    .prepare("UPDATE users SET last_scan_at = ? WHERE id = ?")
    .run("2026-05-31T23:00:00.000Z", recent);
  const old = makeUser();
  addSite(old);
  app()
    .prepare("UPDATE users SET last_scan_at = ? WHERE id = ?")
    .run("2026-05-30T00:00:00.000Z", old);
  const disabled = makeUser();
  addSite(disabled);
  app()
    .prepare("UPDATE users SET disabled_at = ? WHERE id = ?")
    .run(NOW, disabled);
  const noSites = makeUser();
  void noSites;
  const onlyDisabledSite = makeUser();
  const ds = addSite(onlyDisabledSite);
  app().prepare("UPDATE sites SET enabled = 0 WHERE id = ?").run(ds);

  const cutoff = "2026-05-31T00:00:00.000Z";
  assert.deepEqual(new Set(dbListDueUserIds(cutoff)), new Set([due, old]));
});

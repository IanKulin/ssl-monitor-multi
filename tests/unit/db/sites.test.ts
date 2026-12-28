import { test } from "node:test";
import assert from "node:assert/strict";
import { makeUser, useTempDb } from "../../helpers/db.ts";
import {
  dbCreateSite,
  dbDeleteSite,
  dbGetNotificationStates,
  dbGetResult,
  dbGetSite,
  dbListResultsForUser,
  dbSetSiteEnabled,
  dbUpdateSite,
  dbUpsertNotificationState,
  dbUpsertResult,
  isUniqueViolation,
} from "../../../src/db.ts";
import { generateId } from "../../../src/crypto.ts";

useTempDb();
const NOW = "2026-06-01T00:00:00.000Z";
const RESULT = {
  checked_at: NOW,
  expiry_date: NOW,
  days_left: 10,
  key_type: "RSA 2048",
  chain_valid: 1,
  chain_error: null,
  error: null,
};

function addSite(userId: string, hostname = "example.com") {
  const id = generateId();
  dbCreateSite(userId, { id, name: "Example", hostname, now: NOW });
  return id;
}

test("tenant scoping: another user cannot read, update, toggle or delete", () => {
  const a = makeUser();
  const b = makeUser();
  const s = addSite(a);
  assert.equal(dbGetSite(b, s), undefined);
  assert.equal(
    dbUpdateSite(b, s, { name: "x", hostname: "evil.com" }).changes,
    0,
  );
  assert.equal(dbSetSiteEnabled(b, s, false), 0);
  assert.equal(dbDeleteSite(b, s), 0);
  assert.equal(dbUpsertResult(b, s, RESULT), 0);
  assert.equal(dbUpsertNotificationState(b, s, "critical", NOW), 0);
  const site = dbGetSite(a, s)!;
  assert.equal(site.hostname, "example.com");
  assert.equal(site.enabled, 1);
  assert.equal(dbGetResult(a, s), undefined);
  assert.equal(dbListResultsForUser(b).length, 0);
});

test("UNIQUE (user_id, hostname)", () => {
  const a = makeUser();
  const b = makeUser();
  addSite(a, "same.com");
  addSite(b, "same.com");
  assert.throws(
    () => addSite(a, "same.com"),
    (err) => isUniqueViolation(err),
  );
});

test("re-pointing deletes scan_results and notification_state; name-only edit keeps them", () => {
  const a = makeUser();
  const s = addSite(a);
  dbUpsertResult(a, s, RESULT);
  dbUpsertNotificationState(a, s, "warning", NOW);

  const nameOnly = dbUpdateSite(a, s, {
    name: "Renamed",
    hostname: "example.com",
  });
  assert.deepEqual(nameOnly, { changes: 1, repointed: false });
  assert.ok(dbGetResult(a, s));
  assert.equal(dbGetNotificationStates(a).get(s), "warning");

  const repoint = dbUpdateSite(a, s, {
    name: "Renamed",
    hostname: "other.com",
  });
  assert.deepEqual(repoint, { changes: 1, repointed: true });
  assert.equal(dbGetResult(a, s), undefined);
  assert.equal(dbGetNotificationStates(a).has(s), false);
  assert.equal(dbGetSite(a, s)?.hostname, "other.com");
});

test("results list includes enabled sites only, pending ones with null results", () => {
  const a = makeUser();
  const s1 = addSite(a, "one.com");
  const s2 = addSite(a, "two.com");
  const s3 = addSite(a, "three.com");
  dbUpsertResult(a, s1, RESULT);
  dbSetSiteEnabled(a, s3, false);
  const rows = dbListResultsForUser(a);
  assert.deepEqual(rows.map((r) => r.id).sort(), [s1, s2].sort());
  assert.equal(rows.find((r) => r.id === s2)?.checked_at, null);
});

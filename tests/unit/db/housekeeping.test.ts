import { test } from "node:test";
import assert from "node:assert/strict";
import { makeUser, useTempDb } from "../../helpers/db.ts";
import { app } from "../../../src/db/connection.ts";
import {
  dbInsertNotificationLog,
  dbReplaceReset,
  dbUpsertPending,
  runHousekeeping,
} from "../../../src/db.ts";

useTempDb();
const NOW = new Date("2026-06-01T12:00:00.000Z");
const PAST = "2026-06-01T11:59:59.000Z";
const FUTURE = "2026-06-01T12:00:01.000Z";

test("removes only expired pending rows and resets", () => {
  const base = { passwordHash: "h", codeHash: "c", now: PAST };
  dbUpsertPending({
    ...base,
    id: "old",
    email: "old@x.com",
    linkTokenHash: "l1",
    expiresAt: PAST,
  });
  dbUpsertPending({
    ...base,
    id: "new",
    email: "new@x.com",
    linkTokenHash: "l2",
    expiresAt: FUTURE,
  });
  dbReplaceReset(makeUser(), "r-old", PAST, PAST);
  dbReplaceReset(makeUser(), "r-new", PAST, FUTURE);

  const r = runHousekeeping(NOW);
  assert.equal(r.pending, 1);
  assert.equal(r.resets, 1);
  const ids = app().prepare("SELECT id FROM pending_registrations").all() as {
    id: string;
  }[];
  assert.deepEqual(ids, [{ id: "new" }]);
  const tokens = app().prepare("SELECT token_hash FROM password_resets").all();
  assert.deepEqual(tokens, [{ token_hash: "r-new" }]);
});

test("keeps exactly the newest 100 log rows per user", () => {
  const a = makeUser();
  const b = makeUser();
  for (let i = 0; i < 130; i++) {
    dbInsertNotificationLog(a, {
      id: `a${String(i).padStart(4, "0")}`,
      siteId: null,
      siteName: "x",
      channel: "email",
      status: "test",
      ok: true,
      detail: null,
      now: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
    });
  }
  for (let i = 0; i < 5; i++) {
    dbInsertNotificationLog(b, {
      id: `b${i}`,
      siteId: null,
      siteName: "x",
      channel: "ntfy",
      status: "test",
      ok: true,
      detail: null,
      now: NOW.toISOString(),
    });
  }
  const r = runHousekeeping(NOW);
  assert.equal(r.log, 30);
  const rowsA = app()
    .prepare(
      "SELECT id FROM notification_log WHERE user_id = ? ORDER BY created_at",
    )
    .all(a) as { id: string }[];
  assert.equal(rowsA.length, 100);
  assert.equal(rowsA[0].id, "a0030");
  assert.equal(rowsA[99].id, "a0129");
  const nB = app()
    .prepare("SELECT count(*) AS n FROM notification_log WHERE user_id = ?")
    .get(b);
  assert.deepEqual(nB, { n: 5 });
});

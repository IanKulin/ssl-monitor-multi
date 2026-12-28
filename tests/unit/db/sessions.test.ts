import { test } from "node:test";
import assert from "node:assert/strict";
import { useTempDb } from "../../helpers/db.ts";
import { sessions } from "../../../src/db/connection.ts";
import {
  SqliteSessionStore,
  dbDeleteSessionsForUser,
  dbPurgeExpiredSessions,
} from "../../../src/db.ts";
import type session from "express-session";

useTempDb();
const DAY = 24 * 3600 * 1000;

function sess(userId?: string, expires = new Date(Date.now() + DAY)) {
  return {
    cookie: { expires, originalMaxAge: DAY },
    userId,
  } as unknown as session.SessionData;
}

function promisify<T>(
  fn: (cb: (err: unknown, v?: T) => void) => void,
): Promise<T | undefined> {
  return new Promise((resolve, reject) =>
    fn((err, v) => (err ? reject(err) : resolve(v))),
  );
}

test("set() fills user_id and get() round-trips", async () => {
  const store = new SqliteSessionStore(30 * DAY);
  await promisify((cb) => store.set("s1", sess("u1"), cb));
  await promisify((cb) => store.set("s2", sess(), cb));
  const rows = sessions()
    .prepare("SELECT sid, user_id FROM sessions ORDER BY sid")
    .all();
  assert.deepEqual(rows, [
    { sid: "s1", user_id: "u1" },
    { sid: "s2", user_id: null },
  ]);
  const got = (await promisify<session.SessionData | null>((cb) =>
    store.get("s1", cb),
  )) as {
    userId?: string;
  };
  assert.equal(got.userId, "u1");
  store.close();
});

test("expired sessions are not returned and are purged", async () => {
  const store = new SqliteSessionStore(30 * DAY);
  await promisify((cb) =>
    store.set("old", sess("u1", new Date(Date.now() - 1000)), cb),
  );
  assert.equal(await promisify((cb) => store.get("old", cb)), null);
  assert.equal(dbPurgeExpiredSessions(Date.now()), 1);
  store.close();
});

test("destroy removes a session", async () => {
  const store = new SqliteSessionStore(30 * DAY);
  await promisify((cb) => store.set("s1", sess("u1"), cb));
  await promisify((cb) => store.destroy("s1", cb));
  assert.equal(await promisify((cb) => store.get("s1", cb)), null);
  store.close();
});

test("dbDeleteSessionsForUser keeps the excepted sid and other users", async () => {
  const store = new SqliteSessionStore(30 * DAY);
  for (const [sid, uid] of [
    ["a1", "ua"],
    ["a2", "ua"],
    ["a3", "ua"],
    ["b1", "ub"],
  ]) {
    await promisify((cb) => store.set(sid, sess(uid), cb));
  }
  assert.equal(dbDeleteSessionsForUser("ua", "a2"), 2);
  const left = sessions()
    .prepare("SELECT sid FROM sessions ORDER BY sid")
    .all();
  assert.deepEqual(left, [{ sid: "a2" }, { sid: "b1" }]);
  assert.equal(dbDeleteSessionsForUser("ua"), 1);
  store.close();
});

import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { makeUser, useTempDb } from "../helpers/db.ts";
import { WorkQueue } from "../../src/scan/queue.ts";
import { Scheduler } from "../../src/scan/scheduler.ts";
import type { CertCheckResult } from "../../src/scan/checkCertificate.ts";
import {
  dbCreateSite,
  dbDeleteSite,
  dbGetResult,
  dbGetUserById,
  dbSetSiteEnabled,
  dbSetUserDisabled,
  dbUpdateSite,
} from "../../src/db.ts";
import { generateId } from "../../src/crypto.ts";
import { app } from "../../src/db/connection.ts";

useTempDb();

const OK = (days: number): CertCheckResult => ({
  expiry_date: "2027-01-01T00:00:00.000Z",
  days_left: days,
  key_type: "RSA 2048",
  chain_valid: 1,
  chain_error: null,
});

// A checkFn whose calls are resolved by the test.
function controllable() {
  const calls: { hostname: string; resolve: (r: CertCheckResult) => void }[] =
    [];
  let concurrent = 0;
  let maxConcurrent = 0;
  return {
    calls,
    get maxConcurrent() {
      return maxConcurrent;
    },
    checkFn: (hostname: string) =>
      new Promise<CertCheckResult>((resolve) => {
        concurrent++;
        maxConcurrent = Math.max(maxConcurrent, concurrent);
        calls.push({
          hostname,
          resolve: (r) => {
            concurrent--;
            resolve(r);
          },
        });
      }),
  };
}

const tick = () => new Promise((r) => setImmediate(r));
async function settle() {
  for (let i = 0; i < 10; i++) await tick();
}

function addSite(userId: string, hostname: string) {
  const id = generateId();
  dbCreateSite(userId, {
    id,
    name: hostname,
    hostname,
    now: new Date().toISOString(),
  });
  return id;
}

let notified: string[];
beforeEach(() => {
  notified = [];
});

function makeQueue(
  checkFn: (h: string) => Promise<CertCheckResult>,
  concurrency = 1,
) {
  return new WorkQueue({
    checkFn,
    concurrency,
    processNotifications: (u) => {
      notified.push(u);
    },
  });
}

test("user-initiated checks run ahead of queued scheduled work", async () => {
  const c = controllable();
  const q = makeQueue(c.checkFn, 1);
  const u = makeUser();
  for (let i = 0; i < 5; i++) addSite(u, `s${i}.example.com`);
  const urgent = makeUser();
  const us = addSite(urgent, "urgent.example.com");
  q.enqueueFullScan(u, "scheduled");
  q.enqueueSiteCheck(urgent, us, "user");
  const order: string[] = [];
  while (order.length < 6) {
    await settle();
    const call = c.calls[order.length];
    order.push(call.hostname);
    call.resolve(OK(50));
  }
  assert.equal(order[1], "urgent.example.com");
});

test("a second full scan while one is pending is a no-op", async () => {
  const c = controllable();
  const q = makeQueue(c.checkFn, 1);
  const u = makeUser();
  addSite(u, "a.example.com");
  addSite(u, "b.example.com");
  q.enqueueFullScan(u, "user");
  const depth = q.depth();
  q.enqueueFullScan(u, "scheduled");
  assert.equal(q.depth(), depth);
  assert.equal(depth, 2);
});

test("stale single-site checks are discarded (deleted, disabled, re-pointed)", async () => {
  const c = controllable();
  const q = makeQueue(c.checkFn, 3);
  const u = makeUser();
  const del = addSite(u, "del.example.com");
  const dis = addSite(u, "dis.example.com");
  const rep = addSite(u, "rep.example.com");
  q.enqueueSiteCheck(u, del, "user");
  q.enqueueSiteCheck(u, dis, "user");
  q.enqueueSiteCheck(u, rep, "user");
  await settle();
  dbDeleteSite(u, del);
  dbSetSiteEnabled(u, dis, false);
  dbUpdateSite(u, rep, { name: "r", hostname: "other.example.com" });
  for (const call of c.calls) call.resolve(OK(30));
  await settle();
  assert.equal(dbGetResult(u, dis), undefined);
  assert.equal(dbGetResult(u, rep), undefined);
  assert.equal(notified.length, 0);
  assert.equal(q.isChecking(u), false);
});

test("a job for a user disabled after queueing is dropped", async () => {
  const c = controllable();
  const q = makeQueue(c.checkFn, 1);
  const blocker = makeUser();
  const bs = addSite(blocker, "blocker.example.com");
  const u = makeUser();
  addSite(u, "x.example.com");
  q.enqueueSiteCheck(blocker, bs, "user");
  q.enqueueFullScan(u, "scheduled");
  dbSetUserDisabled(u, new Date().toISOString());
  await settle();
  c.calls[0].resolve(OK(10));
  await settle();
  assert.equal(c.calls.length, 1); // x.example.com never checked
  assert.equal(dbGetUserById(u)?.last_scan_at, null);
  assert.equal(q.isChecking(u), false);
  assert.equal(q.hasPendingFullScan(u), false);
});

test("isChecking tracks queued + running; last_scan_at set only by full scans", async () => {
  const c = controllable();
  const q = makeQueue(c.checkFn, 1);
  const u = makeUser();
  const s1 = addSite(u, "one.example.com");
  addSite(u, "two.example.com");

  q.enqueueSiteCheck(u, s1, "user");
  assert.equal(q.isChecking(u), true);
  await settle();
  c.calls[0].resolve(OK(40));
  await settle();
  assert.equal(q.isChecking(u), false);
  assert.equal(dbGetUserById(u)?.last_scan_at, null);
  assert.deepEqual(notified, [u]);

  q.enqueueFullScan(u, "user");
  assert.equal(q.isChecking(u), true);
  await settle();
  c.calls[1].resolve(OK(40));
  await settle();
  assert.equal(q.isChecking(u), true);
  c.calls[2].resolve({ error: "Connection refused" });
  await settle();
  assert.equal(q.isChecking(u), false);
  assert.ok(dbGetUserById(u)?.last_scan_at);
  assert.deepEqual(notified, [u, u]);
  assert.equal(dbGetResult(u, s1)?.days_left, 40);
});

test("at most `concurrency` checks run at once", async () => {
  const c = controllable();
  const q = makeQueue(c.checkFn, 3);
  const u = makeUser();
  for (let i = 0; i < 10; i++) addSite(u, `c${i}.example.com`);
  q.enqueueFullScan(u, "user");
  let done = 0;
  while (done < 10) {
    await settle();
    const pending = c.calls.slice(done);
    assert.ok(pending.length <= 3);
    pending[0].resolve(OK(60));
    done++;
  }
  await settle();
  assert.equal(c.maxConcurrent, 3);
  assert.equal(q.depth(), 0);
});

test("stop() drops queued checks and lets running ones finish", async () => {
  const c = controllable();
  const q = makeQueue(c.checkFn, 1);
  const u = makeUser();
  const first = addSite(u, "first.example.com");
  addSite(u, "second.example.com");
  q.enqueueFullScan(u, "scheduled");
  await settle();
  q.stop();
  assert.equal(q.depth(), 1);
  const drained = q.drain(5000);
  c.calls[0].resolve(OK(70));
  await drained;
  assert.equal(c.calls.length, 1);
  assert.equal(dbGetResult(u, first)?.days_left, 70);
  assert.equal(dbGetUserById(u)?.last_scan_at, null); // unfinished full scan stays due
  assert.equal(q.isChecking(u), false);
  q.enqueueSiteCheck(u, first, "user");
  assert.equal(q.depth(), 0);
});

test("overlap: a full scan and a single-site check on the same site both run", async () => {
  const c = controllable();
  const q = makeQueue(c.checkFn, 2);
  const u = makeUser();
  const s = addSite(u, "overlap.example.com");
  q.enqueueFullScan(u, "scheduled");
  q.enqueueSiteCheck(u, s, "user");
  await settle();
  assert.equal(c.calls.length, 2);
  // Whichever check finishes last wins.
  const [startedFirst, startedSecond] = c.calls;
  startedSecond.resolve(OK(11));
  await settle();
  assert.equal(dbGetResult(u, s)?.days_left, 11);
  startedFirst.resolve(OK(22));
  await settle();
  assert.equal(dbGetResult(u, s)?.days_left, 22);
  assert.deepEqual(notified, [u, u]);
  assert.equal(q.isChecking(u), false);
});

test("scheduler queues only due, enabled users with an enabled site", () => {
  const queued: string[] = [];
  const now = new Date("2026-06-02T00:00:00.000Z");
  const s = new Scheduler({
    intervalHours: 24,
    now: () => now,
    queue: {
      enqueueFullScan: (u) => {
        queued.push(u);
      },
      enqueueSiteCheck() {},
      isChecking: () => false,
      depth: () => 0,
    },
  });
  const due = makeUser();
  addSite(due, "due.example.com");
  const fresh = makeUser();
  addSite(fresh, "fresh.example.com");
  app()
    .prepare("UPDATE users SET last_scan_at = ? WHERE id = ?")
    .run("2026-06-01T12:00:00.000Z", fresh);
  const stale = makeUser();
  addSite(stale, "stale.example.com");
  app()
    .prepare("UPDATE users SET last_scan_at = ? WHERE id = ?")
    .run("2026-05-31T23:59:59.000Z", stale);
  const disabled = makeUser();
  addSite(disabled, "disabled.example.com");
  dbSetUserDisabled(disabled, now.toISOString());
  makeUser(); // no sites

  s.tick();
  assert.deepEqual(new Set(queued), new Set([due, stale]));
  assert.equal(s.lastTickAt, now);
});

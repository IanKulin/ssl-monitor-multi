import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import Database from "better-sqlite3";
import { useTempDb } from "../../helpers/db.ts";
import { app } from "../../../src/db/connection.ts";

const dir = useTempDb();

test("foreign_keys is on for the app connection", () => {
  assert.equal(app().pragma("foreign_keys", { simple: true }), 1);
});

test("journal mode is WAL", () => {
  assert.equal(app().pragma("journal_mode", { simple: true }), "wal");
});

test("schema has every table, index, NOCASE collation and CHECK constraint", () => {
  const db = new Database(path.join(dir(), "app.db"), { readonly: true });
  const sql = (
    db
      .prepare("SELECT group_concat(sql, ';') AS s FROM sqlite_master")
      .get() as {
      s: string;
    }
  ).s;
  db.close();
  for (const t of [
    "users",
    "pending_registrations",
    "password_resets",
    "user_settings",
    "sites",
    "scan_results",
    "notification_state",
    "notification_log",
  ]) {
    assert.match(sql, new RegExp(`CREATE TABLE ${t} \\(`));
  }
  assert.match(sql, /email\s+TEXT NOT NULL UNIQUE COLLATE NOCASE/);
  assert.match(
    sql,
    /CHECK \(last_status IN \('normal','warning','critical'\)\)/,
  );
  assert.match(sql, /CHECK \(channel IN \('email','ntfy'\)\)/);
  assert.match(sql, /CHECK \(status IN \('warning','critical','test'\)\)/);
  assert.match(sql, /CREATE INDEX sites_user ON sites\(user_id\)/);
  assert.match(
    sql,
    /CREATE INDEX notification_log_user ON notification_log\(user_id, created_at\)/,
  );
});

test("sqlite3 CLI can read the schema", { skip: !hasSqlite3() }, () => {
  const out = execFileSync("sqlite3", [
    path.join(dir(), "app.db"),
    ".schema",
  ]).toString();
  assert.match(out, /CREATE TABLE users/);
});

function hasSqlite3(): boolean {
  try {
    execFileSync("sqlite3", ["-version"]);
    return true;
  } catch {
    return false;
  }
}

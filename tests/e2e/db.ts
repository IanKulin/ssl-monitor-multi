import Database from "better-sqlite3";
import path from "node:path";
import { TEST_DATA_DIR } from "./env.ts";

// Direct access to a test app's DB, for setting up and asserting state.
export function openTestDb(
  dbDir = path.join(TEST_DATA_DIR, "main"),
): Database.Database {
  const db = new Database(path.join(dbDir, "app.db"));
  db.pragma("busy_timeout = 5000");
  db.pragma("foreign_keys = ON");
  return db;
}

export function withTestDb<T>(
  fn: (db: Database.Database) => T,
  dbDir?: string,
): T {
  const db = openTestDb(dbDir);
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

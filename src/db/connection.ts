import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { APP_SCHEMA, SESSION_SCHEMA } from "./schema.ts";

type DB = Database.Database;

let appDb: DB | null = null;
let sessionDb: DB | null = null;

function open(file: string, schema: string): DB {
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("busy_timeout = 5000");
  db.pragma("foreign_keys = ON");
  db.exec(schema);
  return db;
}

export function openDbs(dir: string): void {
  if (appDb || sessionDb) throw new Error("Databases are already open");
  mkdirSync(dir, { recursive: true });
  appDb = open(path.join(dir, "app.db"), APP_SCHEMA);
  sessionDb = open(path.join(dir, "sessions.db"), SESSION_SCHEMA);
}

export function closeDbs(): void {
  const a = appDb;
  const s = sessionDb;
  appDb = null;
  sessionDb = null;
  a?.close();
  s?.close();
}

export function app(): DB {
  if (!appDb) throw new Error("app.db is not open");
  return appDb;
}

export function sessions(): DB {
  if (!sessionDb) throw new Error("sessions.db is not open");
  return sessionDb;
}

export function pingAppDb(): boolean {
  try {
    app().prepare("SELECT 1").get();
    return true;
  } catch {
    return false;
  }
}

export function pingSessionDb(): boolean {
  try {
    sessions().prepare("SELECT 1").get();
    return true;
  } catch {
    return false;
  }
}

export function isUniqueViolation(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  return (
    code === "SQLITE_CONSTRAINT_UNIQUE" ||
    code === "SQLITE_CONSTRAINT_PRIMARYKEY"
  );
}

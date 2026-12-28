import Database from "better-sqlite3";
import bcrypt from "bcryptjs";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { APP_SCHEMA } from "../../src/db/schema.ts";

export interface SeedUser {
  email: string;
  password: string;
  id?: string;
  disabled?: boolean;
  maxSites?: number;
  statusToken?: string;
}

export interface SeedPending {
  email: string;
  password: string;
  code: string;
  linkToken?: string;
}

export interface SeedFixtures {
  users?: SeedUser[];
  pending?: SeedPending[];
}

const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");
const id = () => Date.now().toString(16) + randomBytes(4).toString("hex");

// Seeds a DB directly (bypassing the app). Low bcrypt cost keeps setup fast;
// bcrypt.compare works with any cost.
export function seedDb(dir: string, fixtures: SeedFixtures): void {
  mkdirSync(dir, { recursive: true });
  const db = new Database(path.join(dir, "app.db"));
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(APP_SCHEMA);
  const now = new Date().toISOString();
  db.transaction(() => {
    for (const u of fixtures.users ?? []) {
      const uid = u.id ?? id();
      db.prepare(
        `INSERT INTO users (id, email, password_hash, created_at, disabled_at, max_sites, status_token)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        uid,
        u.email,
        bcrypt.hashSync(u.password, 4),
        now,
        u.disabled ? now : null,
        u.maxSites ?? null,
        u.statusToken ?? randomBytes(32).toString("hex"),
      );
      db.prepare("INSERT INTO user_settings (user_id) VALUES (?)").run(uid);
    }
    for (const p of fixtures.pending ?? []) {
      db.prepare(
        `INSERT INTO pending_registrations
           (id, email, password_hash, code_hash, link_token_hash, attempts, last_sent_at, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)`,
      ).run(
        id(),
        p.email,
        bcrypt.hashSync(p.password, 4),
        sha256(p.code),
        sha256(p.linkToken ?? randomBytes(32).toString("hex")),
        "2000-01-01T00:00:00.000Z",
        now,
        new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
      );
    }
  })();
  db.close();
}

import { app } from "./connection.ts";
import type { User } from "./types.ts";

export function dbGetUserById(id: string): User | undefined {
  return app().prepare("SELECT * FROM users WHERE id = ?").get(id) as
    User | undefined;
}

export function dbGetUserByEmail(email: string): User | undefined {
  return app()
    .prepare("SELECT * FROM users WHERE email = ?")
    .get(email.trim()) as User | undefined;
}

export function dbGetUserByStatusToken(token: string): User | undefined {
  return app()
    .prepare("SELECT * FROM users WHERE status_token = ?")
    .get(token) as User | undefined;
}

export interface NewUser {
  id: string;
  email: string;
  passwordHash: string;
  statusToken: string;
  now: string;
}

// Inserts the user and their default settings. Callers wrap it in a transaction.
export function dbInsertUser(u: NewUser): void {
  app()
    .prepare(
      "INSERT INTO users (id, email, password_hash, created_at, status_token) VALUES (?, ?, ?, ?, ?)",
    )
    .run(u.id, u.email, u.passwordHash, u.now, u.statusToken);
  app().prepare("INSERT INTO user_settings (user_id) VALUES (?)").run(u.id);
}

export function dbSetLastLogin(userId: string, now: string): void {
  app()
    .prepare("UPDATE users SET last_login_at = ? WHERE id = ?")
    .run(now, userId);
}

export function dbSetPasswordHash(userId: string, hash: string): void {
  app()
    .prepare("UPDATE users SET password_hash = ? WHERE id = ?")
    .run(hash, userId);
}

export function dbDeleteUser(userId: string): number {
  return app().prepare("DELETE FROM users WHERE id = ?").run(userId).changes;
}

export function dbSetUserDisabled(
  userId: string,
  disabledAt: string | null,
): number {
  return app()
    .prepare("UPDATE users SET disabled_at = ? WHERE id = ?")
    .run(disabledAt, userId).changes;
}

export function dbSetUserMaxSites(
  userId: string,
  maxSites: number | null,
): number {
  return app()
    .prepare("UPDATE users SET max_sites = ? WHERE id = ?")
    .run(maxSites, userId).changes;
}

export function dbSetLastScanAt(userId: string, now: string): void {
  app()
    .prepare("UPDATE users SET last_scan_at = ? WHERE id = ?")
    .run(now, userId);
}

export function dbSetLastManualScanAt(userId: string, now: string): void {
  app()
    .prepare("UPDATE users SET last_manual_scan_at = ? WHERE id = ?")
    .run(now, userId);
}

export function dbSetStatusToken(userId: string, token: string): void {
  app()
    .prepare("UPDATE users SET status_token = ? WHERE id = ?")
    .run(token, userId);
}

export function dbCountUsers(): number {
  return (
    app().prepare("SELECT count(*) AS n FROM users").get() as { n: number }
  ).n;
}

// Scheduler (§10): non-disabled users with an enabled site whose last full scan
// is missing or older than the cutoff.
export function dbListDueUserIds(cutoff: string): string[] {
  const rows = app()
    .prepare(
      `SELECT u.id FROM users u
       WHERE u.disabled_at IS NULL
         AND (u.last_scan_at IS NULL OR u.last_scan_at < ?)
         AND EXISTS (SELECT 1 FROM sites s WHERE s.user_id = u.id AND s.enabled = 1)
       ORDER BY u.last_scan_at IS NOT NULL, u.last_scan_at`,
    )
    .all(cutoff) as { id: string }[];
  return rows.map((r) => r.id);
}

export interface AdminUserRow {
  id: string;
  email: string;
  created_at: string;
  last_login_at: string | null;
  disabled_at: string | null;
  max_sites: number | null;
  last_scan_at: string | null;
  site_count: number;
  failed_deliveries: number;
}

// Admin list (§8.8), one aggregate query. Failed deliveries are ok=0 rows since `since`.
export function dbListUsersForAdmin(since: string): AdminUserRow[] {
  return app()
    .prepare(
      `SELECT u.id, u.email, u.created_at, u.last_login_at, u.disabled_at, u.max_sites,
              u.last_scan_at,
              (SELECT count(*) FROM sites s WHERE s.user_id = u.id) AS site_count,
              (SELECT count(*) FROM notification_log l
                 WHERE l.user_id = u.id AND l.ok = 0 AND l.created_at >= ?) AS failed_deliveries
       FROM users u
       ORDER BY u.created_at`,
    )
    .all(since) as AdminUserRow[];
}

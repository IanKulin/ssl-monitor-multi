import { app } from "./connection.ts";
import { dbInsertUser } from "./users.ts";
import type { PendingRegistration } from "./types.ts";

export interface PendingInput {
  id: string;
  email: string;
  passwordHash: string;
  codeHash: string;
  linkTokenHash: string;
  now: string;
  expiresAt: string;
}

// A new registration for the same email replaces any existing pending row (§5.1).
export function dbUpsertPending(p: PendingInput): void {
  app().transaction(() => {
    app()
      .prepare("DELETE FROM pending_registrations WHERE email = ?")
      .run(p.email);
    app()
      .prepare(
        `INSERT INTO pending_registrations
           (id, email, password_hash, code_hash, link_token_hash, attempts, last_sent_at, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)`,
      )
      .run(
        p.id,
        p.email,
        p.passwordHash,
        p.codeHash,
        p.linkTokenHash,
        p.now,
        p.now,
        p.expiresAt,
      );
  })();
}

export function dbGetPendingByEmail(
  email: string,
): PendingRegistration | undefined {
  return app()
    .prepare("SELECT * FROM pending_registrations WHERE email = ?")
    .get(email.trim()) as PendingRegistration | undefined;
}

export function dbGetPendingByLinkHash(
  hash: string,
): PendingRegistration | undefined {
  return app()
    .prepare("SELECT * FROM pending_registrations WHERE link_token_hash = ?")
    .get(hash) as PendingRegistration | undefined;
}

export function dbIncrementPendingAttempts(id: string): void {
  app()
    .prepare(
      "UPDATE pending_registrations SET attempts = attempts + 1 WHERE id = ?",
    )
    .run(id);
}

// Resend (§5.3): new code and link, attempts reset, cooldown restarted.
export function dbRefreshPending(
  id: string,
  codeHash: string,
  linkTokenHash: string,
  now: string,
): void {
  app()
    .prepare(
      `UPDATE pending_registrations
       SET code_hash = ?, link_token_hash = ?, attempts = 0, last_sent_at = ?
       WHERE id = ?`,
    )
    .run(codeHash, linkTokenHash, now, id);
}

export function dbDeletePending(id: string): void {
  app().prepare("DELETE FROM pending_registrations WHERE id = ?").run(id);
}

export function dbCountPending(): number {
  return (
    app().prepare("SELECT count(*) AS n FROM pending_registrations").get() as {
      n: number;
    }
  ).n;
}

// One transaction: create the user, default settings, delete the pending row (§5.2).
// Throws a UNIQUE violation if a user with the email appeared in the meantime.
export function dbConfirmRegistration(
  pending: PendingRegistration,
  userId: string,
  statusToken: string,
  now: string,
): void {
  app().transaction(() => {
    dbInsertUser({
      id: userId,
      email: pending.email,
      passwordHash: pending.password_hash,
      statusToken,
      now,
    });
    app()
      .prepare("DELETE FROM pending_registrations WHERE id = ?")
      .run(pending.id);
  })();
}

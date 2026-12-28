import { app } from "./connection.ts";
import type { PasswordReset } from "./types.ts";

// At most one live reset per user: a new request replaces the old one (§6.2).
export function dbReplaceReset(
  userId: string,
  tokenHash: string,
  now: string,
  expiresAt: string,
): void {
  app().transaction(() => {
    app().prepare("DELETE FROM password_resets WHERE user_id = ?").run(userId);
    app()
      .prepare(
        "INSERT INTO password_resets (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
      )
      .run(tokenHash, userId, now, expiresAt);
  })();
}

export function dbGetReset(tokenHash: string): PasswordReset | undefined {
  return app()
    .prepare("SELECT * FROM password_resets WHERE token_hash = ?")
    .get(tokenHash) as PasswordReset | undefined;
}

// One transaction: set the new hash and delete the reset row.
export function dbResetPassword(
  tokenHash: string,
  userId: string,
  newHash: string,
): void {
  app().transaction(() => {
    app()
      .prepare("UPDATE users SET password_hash = ? WHERE id = ?")
      .run(newHash, userId);
    app()
      .prepare(
        "DELETE FROM password_resets WHERE token_hash = ? AND user_id = ?",
      )
      .run(tokenHash, userId);
  })();
}

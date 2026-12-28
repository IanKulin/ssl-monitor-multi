import session from "express-session";
import { sessions } from "./connection.ts";

type SessionData = session.SessionData & { userId?: string };

// Hand-written SQLite session store (playbook) with a user_id column (§4.2).
export class SqliteSessionStore extends session.Store {
  private cleanup: NodeJS.Timeout;
  private defaultMaxAgeMs: number;

  constructor(defaultMaxAgeMs: number, cleanupMs = 15 * 60 * 1000) {
    super();
    this.defaultMaxAgeMs = defaultMaxAgeMs;
    this.cleanup = setInterval(() => {
      try {
        dbPurgeExpiredSessions(Date.now());
      } catch {
        // DB closed during shutdown; nothing to do.
      }
    }, cleanupMs).unref();
  }

  close(): void {
    clearInterval(this.cleanup);
  }

  private expiry(sess: session.SessionData): number {
    const exp = sess.cookie?.expires;
    if (exp) return new Date(exp).getTime();
    return Date.now() + (sess.cookie?.maxAge ?? this.defaultMaxAgeMs);
  }

  get(
    sid: string,
    cb: (err: unknown, session?: session.SessionData | null) => void,
  ): void {
    try {
      const row = sessions()
        .prepare("SELECT sess FROM sessions WHERE sid = ? AND expires_at > ?")
        .get(sid, Date.now()) as { sess: string } | undefined;
      cb(null, row ? JSON.parse(row.sess) : null);
    } catch (err) {
      cb(err);
    }
  }

  set(
    sid: string,
    sess: session.SessionData,
    cb?: (err?: unknown) => void,
  ): void {
    try {
      sessions()
        .prepare(
          `INSERT INTO sessions (sid, sess, expires_at, user_id) VALUES (?, ?, ?, ?)
           ON CONFLICT (sid) DO UPDATE SET sess = excluded.sess, expires_at = excluded.expires_at,
             user_id = excluded.user_id`,
        )
        .run(
          sid,
          JSON.stringify(sess),
          this.expiry(sess),
          (sess as SessionData).userId ?? null,
        );
      cb?.();
    } catch (err) {
      cb?.(err);
    }
  }

  touch(
    sid: string,
    sess: session.SessionData,
    cb?: (err?: unknown) => void,
  ): void {
    try {
      sessions()
        .prepare("UPDATE sessions SET expires_at = ?, sess = ? WHERE sid = ?")
        .run(this.expiry(sess), JSON.stringify(sess), sid);
      cb?.();
    } catch (err) {
      cb?.(err);
    }
  }

  destroy(sid: string, cb?: (err?: unknown) => void): void {
    try {
      sessions().prepare("DELETE FROM sessions WHERE sid = ?").run(sid);
      cb?.();
    } catch (err) {
      cb?.(err);
    }
  }
}

export function dbPurgeExpiredSessions(nowMs: number): number {
  return sessions()
    .prepare("DELETE FROM sessions WHERE expires_at < ?")
    .run(nowMs).changes;
}

// Sessions live in their own DB, so cascades don't reach them (§4.2).
export function dbDeleteSessionsForUser(
  userId: string,
  exceptSid?: string,
): number {
  if (exceptSid) {
    return sessions()
      .prepare("DELETE FROM sessions WHERE user_id = ? AND sid != ?")
      .run(userId, exceptSid).changes;
  }
  return sessions()
    .prepare("DELETE FROM sessions WHERE user_id = ?")
    .run(userId).changes;
}

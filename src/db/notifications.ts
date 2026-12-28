import { app } from "./connection.ts";
import type {
  Channel,
  LogStatus,
  NotificationLogRow,
  Status,
} from "./types.ts";

export function dbGetNotificationStates(userId: string): Map<string, Status> {
  const rows = app()
    .prepare(
      `SELECT n.site_id, n.last_status FROM notification_state n
       JOIN sites s ON s.id = n.site_id WHERE s.user_id = ?`,
    )
    .all(userId) as { site_id: string; last_status: Status }[];
  return new Map(rows.map((r) => [r.site_id, r.last_status]));
}

export function dbUpsertNotificationState(
  userId: string,
  siteId: string,
  status: Status,
  now: string,
): number {
  return app()
    .prepare(
      `INSERT INTO notification_state (site_id, last_status, updated_at)
       SELECT @site_id, @status, @now
       WHERE EXISTS (SELECT 1 FROM sites WHERE id = @site_id AND user_id = @user_id)
       ON CONFLICT (site_id) DO UPDATE SET last_status = excluded.last_status, updated_at = excluded.updated_at`,
    )
    .run({ site_id: siteId, status, now, user_id: userId }).changes;
}

export interface LogInput {
  id: string;
  siteId: string | null;
  siteName: string | null;
  channel: Channel;
  status: LogStatus;
  ok: boolean;
  detail: string | null;
  now: string;
}

export function dbInsertNotificationLog(userId: string, l: LogInput): void {
  app()
    .prepare(
      `INSERT INTO notification_log (id, user_id, site_id, site_name, channel, status, ok, detail, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      l.id,
      userId,
      l.siteId,
      l.siteName,
      l.channel,
      l.status,
      l.ok ? 1 : 0,
      l.detail,
      l.now,
    );
}

export function dbListRecentLog(
  userId: string,
  limit: number,
): NotificationLogRow[] {
  return app()
    .prepare(
      "SELECT * FROM notification_log WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT ?",
    )
    .all(userId, limit) as NotificationLogRow[];
}

// §8.6: the worst notification_state among the user's enabled sites.
export function dbGetWorstStatus(userId: string): Status {
  const rows = app()
    .prepare(
      `SELECT DISTINCT n.last_status FROM notification_state n
       JOIN sites s ON s.id = n.site_id
       WHERE s.user_id = ? AND s.enabled = 1`,
    )
    .all(userId) as { last_status: Status }[];
  const set = new Set(rows.map((r) => r.last_status));
  if (set.has("critical")) return "critical";
  if (set.has("warning")) return "warning";
  return "normal";
}

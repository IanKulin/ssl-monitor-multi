import { app } from "./connection.ts";
import { NOTIFICATION_LOG_KEEP } from "../constants.ts";

export interface HousekeepingResult {
  pending: number;
  resets: number;
  log: number;
}

export function runHousekeeping(now: Date): HousekeepingResult {
  const iso = now.toISOString();
  return app().transaction((): HousekeepingResult => {
    const pending = app()
      .prepare("DELETE FROM pending_registrations WHERE expires_at <= ?")
      .run(iso).changes;
    const resets = app()
      .prepare("DELETE FROM password_resets WHERE expires_at <= ?")
      .run(iso).changes;
    const log = app()
      .prepare(
        `DELETE FROM notification_log WHERE id IN (
           SELECT id FROM (
             SELECT id, row_number() OVER (
               PARTITION BY user_id ORDER BY created_at DESC, id DESC) AS rn
             FROM notification_log)
           WHERE rn > ?)`,
      )
      .run(NOTIFICATION_LOG_KEEP).changes;
    return { pending, resets, log };
  })();
}

import { app } from "./connection.ts";
import type { ScanResult, SiteWithResult } from "./types.ts";

export type ResultInput = Omit<ScanResult, "site_id">;

// Upsert the latest result, only if the site belongs to the user.
export function dbUpsertResult(
  userId: string,
  siteId: string,
  r: ResultInput,
): number {
  return app()
    .prepare(
      `INSERT INTO scan_results
         (site_id, checked_at, expiry_date, days_left, key_type, chain_valid, chain_error, error)
       SELECT @site_id, @checked_at, @expiry_date, @days_left, @key_type, @chain_valid, @chain_error, @error
       WHERE EXISTS (SELECT 1 FROM sites WHERE id = @site_id AND user_id = @user_id)
       ON CONFLICT (site_id) DO UPDATE SET
         checked_at = excluded.checked_at, expiry_date = excluded.expiry_date,
         days_left = excluded.days_left, key_type = excluded.key_type,
         chain_valid = excluded.chain_valid, chain_error = excluded.chain_error,
         error = excluded.error`,
    )
    .run({ ...r, site_id: siteId, user_id: userId }).changes;
}

export function dbGetResult(
  userId: string,
  siteId: string,
): ScanResult | undefined {
  return app()
    .prepare(
      `SELECT r.* FROM scan_results r JOIN sites s ON s.id = r.site_id
       WHERE r.site_id = ? AND s.user_id = ?`,
    )
    .get(siteId, userId) as ScanResult | undefined;
}

// All enabled sites with their result, if any (§8.2).
export function dbListResultsForUser(userId: string): SiteWithResult[] {
  return app()
    .prepare(
      `SELECT s.id, s.name, s.hostname, s.enabled,
              r.checked_at, r.expiry_date, r.days_left, r.key_type, r.chain_valid, r.chain_error, r.error
       FROM sites s LEFT JOIN scan_results r ON r.site_id = s.id
       WHERE s.user_id = ? AND s.enabled = 1`,
    )
    .all(userId) as SiteWithResult[];
}

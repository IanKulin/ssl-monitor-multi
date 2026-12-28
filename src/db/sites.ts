import { app } from "./connection.ts";
import type { Site } from "./types.ts";

export function dbListSites(userId: string): Site[] {
  return app()
    .prepare(
      "SELECT * FROM sites WHERE user_id = ? ORDER BY name COLLATE NOCASE, hostname",
    )
    .all(userId) as Site[];
}

export function dbListEnabledSites(userId: string): Site[] {
  return app()
    .prepare(
      "SELECT * FROM sites WHERE user_id = ? AND enabled = 1 ORDER BY created_at",
    )
    .all(userId) as Site[];
}

export function dbGetSite(userId: string, siteId: string): Site | undefined {
  return app()
    .prepare("SELECT * FROM sites WHERE id = ? AND user_id = ?")
    .get(siteId, userId) as Site | undefined;
}

export function dbCountSites(userId: string): number {
  return (
    app()
      .prepare("SELECT count(*) AS n FROM sites WHERE user_id = ?")
      .get(userId) as { n: number }
  ).n;
}

export function dbCountAllSites(): number {
  return (
    app().prepare("SELECT count(*) AS n FROM sites").get() as { n: number }
  ).n;
}

export function dbCreateSite(
  userId: string,
  site: { id: string; name: string; hostname: string; now: string },
): void {
  app()
    .prepare(
      "INSERT INTO sites (id, user_id, name, hostname, enabled, created_at) VALUES (?, ?, ?, ?, 1, ?)",
    )
    .run(site.id, userId, site.name, site.hostname, site.now);
}

export interface SiteUpdateResult {
  changes: number;
  repointed: boolean;
}

// Editing the hostname re-points the site: in one transaction, update it and
// delete its scan_results and notification_state (§8.4).
export function dbUpdateSite(
  userId: string,
  siteId: string,
  fields: { name: string; hostname: string },
): SiteUpdateResult {
  return app().transaction((): SiteUpdateResult => {
    const current = dbGetSite(userId, siteId);
    if (!current) return { changes: 0, repointed: false };
    const repointed = current.hostname !== fields.hostname;
    const changes = app()
      .prepare(
        "UPDATE sites SET name = ?, hostname = ? WHERE id = ? AND user_id = ?",
      )
      .run(fields.name, fields.hostname, siteId, userId).changes;
    if (repointed) {
      app().prepare("DELETE FROM scan_results WHERE site_id = ?").run(siteId);
      app()
        .prepare("DELETE FROM notification_state WHERE site_id = ?")
        .run(siteId);
    }
    return { changes, repointed };
  })();
}

export function dbSetSiteEnabled(
  userId: string,
  siteId: string,
  enabled: boolean,
): number {
  return app()
    .prepare("UPDATE sites SET enabled = ? WHERE id = ? AND user_id = ?")
    .run(enabled ? 1 : 0, siteId, userId).changes;
}

export function dbDeleteSite(userId: string, siteId: string): number {
  return app()
    .prepare("DELETE FROM sites WHERE id = ? AND user_id = ?")
    .run(siteId, userId).changes;
}

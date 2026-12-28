import { Router } from "express";
import type { RouteContext } from "../app.ts";
import { MANUAL_SCAN_COOLDOWN_MS } from "../constants.ts";
import {
  dbGetSettings,
  dbListResultsForUser,
  dbSetLastManualScanAt,
  type User,
} from "../db.ts";
import { requireUser } from "../middleware/requireUser.ts";
import { formatDateTime } from "../notify/templates.ts";
import { sortResults, statusColour } from "../scan/results.ts";
import { DEFAULT_CRITICAL_DAYS, DEFAULT_WARNING_DAYS } from "../constants.ts";

export function nextManualScanAt(user: User): Date | null {
  if (!user.last_manual_scan_at) return null;
  return new Date(
    new Date(user.last_manual_scan_at).getTime() + MANUAL_SCAN_COOLDOWN_MS,
  );
}

const fmt = (iso: string | null) => (iso ? `${formatDateTime(iso)} UTC` : null);

export function resultsRouter({ deps }: RouteContext): Router {
  const router = Router();

  router.get("/results", requireUser, (req, res) => {
    const user = req.user as User;
    const settings = dbGetSettings(user.id);
    const thresholds = {
      warning_days: settings?.warning_days ?? DEFAULT_WARNING_DAYS,
      critical_days: settings?.critical_days ?? DEFAULT_CRITICAL_DAYS,
    };
    const checking = deps.queue.isChecking(user.id);
    const next = nextManualScanAt(user);
    const cooldownUntil = next && next.getTime() > Date.now() ? next : null;
    const rows = sortResults(dbListResultsForUser(user.id)).map((r) => ({
      ...r,
      colour: statusColour(r, thresholds),
      expiry: r.expiry_date ? r.expiry_date.slice(0, 10) : null,
      checked: fmt(r.checked_at),
    }));
    res.render("results", {
      title: "Results",
      rows,
      thresholds,
      checking,
      // Auto-refresh only while checks are queued or running (§8.2).
      refreshSeconds: checking ? 5 : 0,
      lastScan: fmt(user.last_scan_at),
      cooldownUntil: cooldownUntil ? fmt(cooldownUntil.toISOString()) : null,
    });
  });

  router.post("/scan", requireUser, (req, res) => {
    const user = req.user as User;
    const next = nextManualScanAt(user);
    if (next && next.getTime() > Date.now()) {
      req.flash(
        "error",
        `You can scan again after ${fmt(next.toISOString())}.`,
      );
      return res.redirect("/results");
    }
    dbSetLastManualScanAt(user.id, new Date().toISOString());
    deps.queue.enqueueFullScan(user.id, "user");
    req.flash("success", "Scan queued.");
    res.redirect("/results");
  });

  return router;
}

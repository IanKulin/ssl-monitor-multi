import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from "express";
import type { RouteContext } from "../app.ts";
import { deleteAccount, disableAccount } from "../auth/accounts.ts";
import { DAY_MS } from "../constants.ts";
import {
  dbCountAllSites,
  dbCountPending,
  dbCountUsers,
  dbGetUserById,
  dbListUsersForAdmin,
  dbSetUserDisabled,
  dbSetUserMaxSites,
  type User,
} from "../db.ts";
import logger from "../logger.ts";
import { requireUser } from "../middleware/requireUser.ts";
import { requireAdmin } from "../middleware/requireAdmin.ts";
import { formatDateTime } from "../notify/templates.ts";
import { str } from "../validation.ts";

const fmt = (iso: string | null) => (iso ? `${formatDateTime(iso)} UTC` : "—");

export function adminRouter({ config, deps }: RouteContext): Router {
  const router = Router();
  router.use("/admin", requireUser, requireAdmin);

  function target(req: Request, res: Response, next: NextFunction) {
    const user = dbGetUserById(String(req.params.id));
    if (!user)
      return next(Object.assign(new Error("Not found"), { status: 404 }));
    res.locals.target = user;
    next();
  }

  // An admin can't disable or delete themselves here (use /account).
  function notSelf(req: Request, res: Response, next: NextFunction) {
    if ((res.locals.target as User).id === (req.user as User).id) {
      return res.status(400).render("error", {
        status: 400,
        message:
          "You can't disable or delete your own account from the admin page. Use the Account page.",
      });
    }
    next();
  }

  router.get("/admin", (req, res) => {
    const since = new Date(Date.now() - 7 * DAY_MS).toISOString();
    const lastTick = deps.scheduler.lastTickAt;
    res.render("admin", {
      title: "Admin",
      summary: {
        users: dbCountUsers(),
        pending: dbCountPending(),
        sites: dbCountAllSites(),
        lastTick: lastTick ? fmt(lastTick.toISOString()) : "not yet",
        queueDepth: deps.queue.depth(),
      },
      defaultMaxSites: config.maxSitesPerUser,
      selfId: (req.user as User).id,
      users: dbListUsersForAdmin(since).map((u) => ({
        ...u,
        created: fmt(u.created_at),
        lastLogin: fmt(u.last_login_at),
        lastScan: fmt(u.last_scan_at),
      })),
    });
  });

  router.post("/admin/users/:id/max-sites", target, (req, res) => {
    const t = res.locals.target as User;
    const raw = str(req.body.max_sites).trim();
    let value: number | null = null;
    if (raw !== "") {
      if (!/^\d+$/.test(raw) || Number(raw) < 1 || Number(raw) > 100_000) {
        req.flash(
          "error",
          "The site limit must be a whole number of at least 1, or blank for the default.",
        );
        return res.redirect("/admin");
      }
      value = Number(raw);
    }
    dbSetUserMaxSites(t.id, value);
    req.flash(
      "success",
      `Site limit for ${t.email} set to ${value ?? `the default (${config.maxSitesPerUser})`}.`,
    );
    res.redirect("/admin");
  });

  router.post("/admin/users/:id/disable", target, notSelf, (req, res) => {
    const t = res.locals.target as User;
    disableAccount(t.id, new Date().toISOString());
    logger.info(`Admin ${(req.user as User).id} disabled user ${t.id}`);
    req.flash("success", `Disabled ${t.email}.`);
    res.redirect("/admin");
  });

  router.post("/admin/users/:id/enable", target, (req, res) => {
    const t = res.locals.target as User;
    dbSetUserDisabled(t.id, null);
    logger.info(`Admin ${(req.user as User).id} enabled user ${t.id}`);
    req.flash("success", `Enabled ${t.email}.`);
    res.redirect("/admin");
  });

  router.get("/admin/users/:id/delete", target, notSelf, (_req, res) => {
    res.render("admin-delete", { title: "Delete user" });
  });

  router.post("/admin/users/:id/delete", target, notSelf, (req, res) => {
    const t = res.locals.target as User;
    deleteAccount(t.id); // same path as §6.4, but no email
    logger.info(`Admin ${(req.user as User).id} deleted user ${t.id}`);
    req.flash("success", `Deleted ${t.email} and all their data.`);
    res.redirect("/admin");
  });

  return router;
}

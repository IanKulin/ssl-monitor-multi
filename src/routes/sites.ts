import {
  Router,
  type Request,
  type Response,
  type NextFunction,
} from "express";
import type { RouteContext } from "../app.ts";
import { MINUTE_MS, SITE_NAME_MAX_LEN } from "../constants.ts";
import { generateId } from "../crypto.ts";
import {
  type Site,
  type User,
  dbCountSites,
  dbCreateSite,
  dbDeleteSite,
  dbGetSite,
  dbListSites,
  dbSetSiteEnabled,
  dbUpdateSite,
  isUniqueViolation,
} from "../db.ts";
import { requireUser } from "../middleware/requireUser.ts";
import { normaliseHostname } from "../scan/hostname.ts";
import { str } from "../validation.ts";
import { byUser } from "./rateLimit.ts";

const DUPLICATE = "You're already monitoring that hostname.";

function notFound(next: NextFunction) {
  next(Object.assign(new Error("Not found"), { status: 404 }));
}

function validateSite(body: Record<string, unknown>) {
  const name = str(body.name).trim();
  const errors: string[] = [];
  if (name.length < 1 || name.length > SITE_NAME_MAX_LEN) {
    errors.push(`Enter a name of 1 to ${SITE_NAME_MAX_LEN} characters.`);
  }
  const host = normaliseHostname(str(body.hostname));
  if (!host.ok) errors.push(host.error);
  return {
    name,
    hostname: host.ok ? host.hostname : str(body.hostname).trim(),
    errors,
  };
}

export function sitesRouter({ config, deps, limiter }: RouteContext): Router {
  const router = Router();
  const siteLimiter = limiter({
    windowMs: 10 * MINUTE_MS,
    limit: 60,
    keyGenerator: byUser,
  });
  const limitFor = (user: User) => user.max_sites ?? config.maxSitesPerUser;

  function renderList(
    req: Request,
    res: Response,
    opts: {
      errors?: string[];
      form?: { name: string; hostname: string };
      status?: number;
    } = {},
  ) {
    const user = req.user as User;
    res.status(opts.status ?? 200).render("sites", {
      title: "Sites",
      sites: dbListSites(user.id),
      used: dbCountSites(user.id),
      limit: limitFor(user),
      errors: opts.errors ?? [],
      form: opts.form ?? { name: "", hostname: "" },
    });
  }

  // Scoped lookup: another user's ID is a 404, never a 403 (§8.4).
  function loadSite(req: Request, res: Response, next: NextFunction) {
    const site = dbGetSite((req.user as User).id, String(req.params.id));
    if (!site) return notFound(next);
    res.locals.site = site;
    next();
  }

  router.get("/sites", requireUser, (req, res) => renderList(req, res));

  router.post("/sites", requireUser, siteLimiter, (req, res) => {
    const user = req.user as User;
    const { name, hostname, errors } = validateSite(req.body);
    if (errors.length === 0 && dbCountSites(user.id) >= limitFor(user)) {
      errors.push(`You've reached your limit of ${limitFor(user)} sites.`);
    }
    if (errors.length > 0) {
      return renderList(req, res, {
        errors,
        form: { name, hostname },
        status: 400,
      });
    }
    const id = generateId();
    try {
      dbCreateSite(user.id, {
        id,
        name,
        hostname,
        now: new Date().toISOString(),
      });
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      return renderList(req, res, {
        errors: [DUPLICATE],
        form: { name, hostname },
        status: 400,
      });
    }
    // Automatic check (§8.4).
    deps.queue.enqueueSiteCheck(user.id, id, "user");
    req.flash("success", `Added ${name}. Checking its certificate now.`);
    res.redirect("/sites");
  });

  router.get("/sites/:id/edit", requireUser, loadSite, (_req, res) => {
    const site = res.locals.site as Site;
    res.render("site-edit", {
      title: "Edit site",
      errors: [],
      form: { name: site.name, hostname: site.hostname },
    });
  });

  router.post("/sites/:id", requireUser, siteLimiter, loadSite, (req, res) => {
    const user = req.user as User;
    const site = res.locals.site as Site;
    const { name, hostname, errors } = validateSite(req.body);
    const renderEdit = (errs: string[]) =>
      res
        .status(400)
        .render("site-edit", {
          title: "Edit site",
          errors: errs,
          form: { name, hostname },
        });
    if (errors.length > 0) return renderEdit(errors);
    let repointed: boolean;
    try {
      repointed = dbUpdateSite(user.id, site.id, { name, hostname }).repointed;
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      return renderEdit([DUPLICATE]);
    }
    // Re-pointing is effectively a new target: check it straight away.
    if (repointed && site.enabled)
      deps.queue.enqueueSiteCheck(user.id, site.id, "user");
    req.flash("success", `Saved ${name}.`);
    res.redirect("/sites");
  });

  router.post(
    "/sites/:id/toggle",
    requireUser,
    siteLimiter,
    loadSite,
    (req, res) => {
      const user = req.user as User;
      const site = res.locals.site as Site;
      const enable = !site.enabled;
      dbSetSiteEnabled(user.id, site.id, enable);
      // Re-enabling queues a check (§8.4).
      if (enable) deps.queue.enqueueSiteCheck(user.id, site.id, "user");
      req.flash("success", `${enable ? "Enabled" : "Disabled"} ${site.name}.`);
      res.redirect("/sites");
    },
  );

  router.get("/sites/:id/delete", requireUser, loadSite, (_req, res) => {
    res.render("site-delete", { title: "Delete site" });
  });

  router.post(
    "/sites/:id/delete",
    requireUser,
    siteLimiter,
    loadSite,
    (req, res) => {
      const site = res.locals.site as Site;
      dbDeleteSite((req.user as User).id, site.id);
      req.flash("success", `Deleted ${site.name}.`);
      res.redirect("/sites");
    },
  );

  return router;
}

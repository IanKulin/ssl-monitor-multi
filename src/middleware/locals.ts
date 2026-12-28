import type { RequestHandler } from "express";
import type { Config } from "../config.ts";
import { dbGetUserById } from "../db.ts";
import logger from "../logger.ts";

// Safe defaults, registered early so the error page renders even when an
// error (e.g. a CSRF failure) happens before the full locals run.
export function baseLocals(config: Config): RequestHandler {
  return (req, res, next) => {
    res.locals.user = null;
    res.locals.isAdmin = false;
    res.locals.currentPath = req.path;
    res.locals.registrationOpen = config.registrationOpen;
    res.locals.csrfToken = null;
    res.locals.flash = [];
    next();
  };
}

// small-csrf defines req.csrfToken only on the routes it runs on. On non-GET
// requests it returns { token } rather than a string; per-session tokens are
// deterministic, so either form gives the session's token.
function currentCsrfToken(req: Parameters<RequestHandler>[0]): string | null {
  if (typeof req.csrfToken !== "function") return null;
  const t = req.csrfToken() as unknown;
  if (typeof t === "string") return t;
  return (t as { token?: string } | null)?.token ?? null;
}

// Loads the session's user on every request (§6.1) so a disabled or deleted
// account takes effect immediately, and sets the shared template locals.
export function locals(config: Config): RequestHandler {
  return (req, res, next) => {
    res.locals.csrfToken = currentCsrfToken(req);

    const userId = req.session?.userId;
    if (!userId) return next();
    const user = dbGetUserById(userId);
    if (!user || user.disabled_at) {
      logger.info(
        `Ending session for ${user ? "disabled" : "missing"} user ${userId}`,
      );
      return req.session.destroy(() => next());
    }
    req.user = user;
    res.locals.user = user;
    res.locals.isAdmin = config.adminEmails.has(user.email.toLowerCase());
    next();
  };
}

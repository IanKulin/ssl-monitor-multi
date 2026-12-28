import type { RequestHandler } from "express";
import type { Config } from "../config.ts";
import { dbGetUserById } from "../db.ts";
import logger from "../logger.ts";

// Loads the session's user on every request (§6.1) so a disabled or deleted
// account takes effect immediately, and sets the shared template locals.
export function locals(config: Config): RequestHandler {
  return (req, res, next) => {
    res.locals.user = null;
    res.locals.isAdmin = false;
    res.locals.currentPath = req.path;
    res.locals.registrationOpen = config.registrationOpen;
    // small-csrf defines req.csrfToken only on the routes it runs on.
    res.locals.csrfToken =
      typeof req.csrfToken === "function" ? req.csrfToken() : null;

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

import type { RequestHandler } from "express";

// Non-admins get a 404 so the admin area isn't advertised (§8.8).
export const requireAdmin: RequestHandler = (_req, res, next) => {
  if (!res.locals.isAdmin)
    return next(Object.assign(new Error("Not found"), { status: 404 }));
  next();
};

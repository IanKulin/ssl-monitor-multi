import type { RequestHandler } from "express";

// The user is loaded (and disabled/missing users are logged out) by the
// locals middleware on every request; this only enforces it.
export const requireUser: RequestHandler = (req, res, next) => {
  if (!req.user) return res.redirect("/login");
  next();
};

export const redirectIfLoggedIn: RequestHandler = (req, res, next) => {
  if (req.user) return res.redirect("/results");
  next();
};

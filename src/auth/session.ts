import type { Request, Response } from "express";

// Starts a fresh session for the user (prevents fixation) and drops the
// now-moot pre-auth CSRF cookie.
export function logIn(
  req: Request,
  res: Response,
  userId: string,
): Promise<void> {
  return new Promise((resolve, reject) => {
    req.session.regenerate((err) => {
      if (err) return reject(err);
      req.session.userId = userId;
      res.clearCookie("csrf_pre_token", { path: "/" });
      req.session.save((saveErr) => (saveErr ? reject(saveErr) : resolve()));
    });
  });
}

export function logOut(req: Request): Promise<void> {
  return new Promise((resolve) => req.session.destroy(() => resolve()));
}

import { Router, type Request, type Response } from "express";
import bcrypt from "bcryptjs";
import type { RouteContext } from "../app.ts";
import { deleteAccount } from "../auth/accounts.ts";
import { logIn } from "../auth/session.ts";
import { BCRYPT_COST, MINUTE_MS } from "../constants.ts";
import {
  dbDeleteSessionsForUser,
  dbSetPasswordHash,
  type User,
} from "../db.ts";
import logger from "../logger.ts";
import { requireUser } from "../middleware/requireUser.ts";
import { newPasswordErrors, str } from "../validation.ts";
import { byUser } from "./rateLimit.ts";

export function accountRouter({ deps, limiter }: RouteContext): Router {
  const router = Router();
  const accountLimiter = limiter({
    windowMs: 15 * MINUTE_MS,
    limit: 10,
    keyGenerator: byUser,
  });

  function render(
    res: Response,
    opts: {
      passwordErrors?: string[];
      deleteErrors?: string[];
      status?: number;
    } = {},
  ) {
    res.status(opts.status ?? 200).render("account", {
      title: "Account",
      passwordErrors: opts.passwordErrors ?? [],
      deleteErrors: opts.deleteErrors ?? [],
    });
  }

  router.get("/account", requireUser, (_req, res) => render(res));

  router.post(
    "/account/password",
    requireUser,
    accountLimiter,
    async (req: Request, res) => {
      const user = req.user as User;
      const currentOk = await bcrypt.compare(
        str(req.body.current_password),
        user.password_hash,
      );
      const password = str(req.body.password);
      const errors = currentOk
        ? newPasswordErrors(password, str(req.body.password_confirm))
        : ["Your current password is incorrect."];
      if (errors.length > 0)
        return render(res, { passwordErrors: errors, status: 400 });

      dbSetPasswordHash(user.id, await bcrypt.hash(password, BCRYPT_COST));
      await logIn(req, res, user.id);
      dbDeleteSessionsForUser(user.id, req.session.id);
      deps.mailer.queue("changed", user.email, {});
      logger.info(`Password changed for user ${user.id}`);
      req.flash(
        "success",
        "Your password has been changed. Other sessions have been logged out.",
      );
      res.redirect("/account");
    },
  );

  router.post(
    "/account/delete",
    requireUser,
    accountLimiter,
    async (req: Request, res) => {
      const user = req.user as User;
      const currentOk = await bcrypt.compare(
        str(req.body.current_password),
        user.password_hash,
      );
      const errors: string[] = [];
      if (!currentOk) errors.push("Your current password is incorrect.");
      if (str(req.body.confirm).trim() !== "DELETE")
        errors.push("Type DELETE to confirm.");
      if (errors.length > 0)
        return render(res, { deleteErrors: errors, status: 400 });

      deleteAccount(user.id);
      deps.mailer.queue("deleted", user.email, {});
      logger.info(`Account deleted by user ${user.id}`);
      // Fresh anonymous session just to carry the flash.
      await new Promise<void>((resolve, reject) =>
        req.session.regenerate((err) => (err ? reject(err) : resolve())),
      );
      req.flash("info", "Your account and all its data have been deleted.");
      res.redirect("/");
    },
  );

  return router;
}

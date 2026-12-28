import { Router, type Request, type Response } from "express";
import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import type { RouteContext } from "../app.ts";
import { logIn, logOut } from "../auth/session.ts";
import {
  BCRYPT_COST,
  HOUR_MS,
  MINUTE_MS,
  RESET_EXPIRY_MS,
} from "../constants.ts";
import { randomToken, sha256Hex } from "../crypto.ts";
import {
  dbDeleteSessionsForUser,
  dbGetReset,
  dbGetUserByEmail,
  dbGetUserById,
  dbReplaceReset,
  dbResetPassword,
  dbSetLastLogin,
} from "../db.ts";
import logger from "../logger.ts";
import { redirectIfLoggedIn } from "../middleware/requireUser.ts";
import { newPasswordErrors, normaliseEmail, str } from "../validation.ts";
import { isExpired } from "../verification.ts";
import { byEmail } from "./rateLimit.ts";

export const LOGIN_ERROR = "Invalid email or password.";
export const DISABLED_ERROR = "This account has been disabled.";
export const FORGOT_MESSAGE =
  "If an account exists for that email, we've emailed a reset link.";
export const RESET_INVALID = "This reset link is invalid or has expired.";

// Same cost as real hashes so the unknown-user path takes as long (playbook).
const DUMMY_HASH = bcrypt.hashSync(
  randomBytes(32).toString("hex"),
  BCRYPT_COST,
);

export function authRouter({
  config,
  deps,
  limiter,
  preAuthCsrf,
}: RouteContext): Router {
  const router = Router();

  function renderLogin(
    req: Request,
    res: Response,
    opts: {
      email?: string;
      error?: string;
      hint?: boolean;
      status?: number;
    } = {},
  ) {
    res.status(opts.status ?? 200).render("login", {
      title: "Log in",
      email: opts.email ?? "",
      error: opts.error ?? null,
      hint: opts.hint ?? false,
      csrfToken: req.preCsrfToken(),
    });
  }

  router.get("/login", redirectIfLoggedIn, preAuthCsrf, (req, res) =>
    renderLogin(req, res),
  );

  router.post(
    "/login",
    redirectIfLoggedIn,
    limiter({ windowMs: 15 * MINUTE_MS, limit: 10 }),
    preAuthCsrf,
    async (req, res) => {
      const email = normaliseEmail(req.body.email);
      const user = email ? dbGetUserByEmail(email) : undefined;
      // Compare first (unconditional cost), then require a user.
      const passwordOk = await bcrypt.compare(
        str(req.body.password),
        user?.password_hash ?? DUMMY_HASH,
      );
      if (!passwordOk || !user) {
        return renderLogin(req, res, {
          email,
          error: LOGIN_ERROR,
          hint: true,
          status: 401,
        });
      }
      // Only revealed after a correct password.
      if (user.disabled_at) {
        return renderLogin(req, res, {
          email,
          error: DISABLED_ERROR,
          hint: true,
          status: 403,
        });
      }
      dbSetLastLogin(user.id, new Date().toISOString());
      await logIn(req, res, user.id);
      res.redirect("/results");
    },
  );

  router.post("/logout", async (req, res) => {
    await logOut(req);
    res.clearCookie("sid", { path: "/" });
    res.redirect("/");
  });

  router.get(
    "/forgot-password",
    redirectIfLoggedIn,
    preAuthCsrf,
    (req, res) => {
      res.render("forgot-password", {
        title: "Forgot password",
        email: "",
        sent: false,
        csrfToken: req.preCsrfToken(),
      });
    },
  );

  router.post(
    "/forgot-password",
    redirectIfLoggedIn,
    limiter({ windowMs: HOUR_MS, limit: 5 }),
    limiter({ windowMs: HOUR_MS, limit: 3, keyGenerator: byEmail }),
    preAuthCsrf,
    (req, res) => {
      const email = normaliseEmail(req.body.email);
      const user = email ? dbGetUserByEmail(email) : undefined;
      if (user && !user.disabled_at) {
        const token = randomToken();
        const now = new Date();
        dbReplaceReset(
          user.id,
          sha256Hex(token),
          now.toISOString(),
          new Date(now.getTime() + RESET_EXPIRY_MS).toISOString(),
        );
        deps.mailer.queue("reset", user.email, {
          link: `${config.appBaseUrl}/reset-password?token=${token}`,
        });
      }
      res.render("forgot-password", {
        title: "Forgot password",
        email,
        sent: true,
        csrfToken: req.preCsrfToken(),
      });
    },
  );

  function validReset(token: string) {
    if (!/^[0-9a-f]{64}$/.test(token)) return undefined;
    const reset = dbGetReset(sha256Hex(token));
    if (!reset || isExpired(reset.expires_at, new Date())) return undefined;
    const user = dbGetUserById(reset.user_id);
    if (!user || user.disabled_at) return undefined;
    return { reset, user };
  }

  function renderReset(
    req: Request,
    res: Response,
    opts: { token: string; valid: boolean; errors?: string[]; status?: number },
  ) {
    res.status(opts.status ?? 200).render("reset-password", {
      title: "Choose a new password",
      token: opts.token,
      valid: opts.valid,
      invalidMessage: RESET_INVALID,
      errors: opts.errors ?? [],
      csrfToken: req.preCsrfToken(),
    });
  }

  router.get("/reset-password", redirectIfLoggedIn, preAuthCsrf, (req, res) => {
    const token = str(req.query.token);
    renderReset(req, res, { token, valid: !!validReset(token) });
  });

  router.post(
    "/reset-password",
    redirectIfLoggedIn,
    limiter({ windowMs: 15 * MINUTE_MS, limit: 10 }),
    preAuthCsrf,
    async (req, res) => {
      const token = str(req.body.token);
      const found = validReset(token);
      if (!found)
        return renderReset(req, res, { token: "", valid: false, status: 400 });
      const password = str(req.body.password);
      const errors = newPasswordErrors(
        password,
        str(req.body.password_confirm),
      );
      if (errors.length > 0) {
        return renderReset(req, res, {
          token,
          valid: true,
          errors,
          status: 400,
        });
      }
      const hash = await bcrypt.hash(password, BCRYPT_COST);
      dbResetPassword(found.reset.token_hash, found.user.id, hash);
      dbDeleteSessionsForUser(found.user.id);
      logger.info(`Password reset for user ${found.user.id}`);
      await logIn(req, res, found.user.id);
      deps.mailer.queue("changed", found.user.email, {});
      req.flash("success", "Your password has been changed.");
      res.redirect("/results");
    },
  );

  return router;
}

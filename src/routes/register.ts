import { Router, type RequestHandler } from "express";
import bcrypt from "bcryptjs";
import type { RouteContext } from "../app.ts";
import { BCRYPT_COST, HOUR_MS, PENDING_EXPIRY_MS } from "../constants.ts";
import { generateId, randomCode, randomToken, sha256Hex } from "../crypto.ts";
import { dbGetUserByEmail, dbUpsertPending } from "../db.ts";
import { redirectIfLoggedIn } from "../middleware/requireUser.ts";
import {
  emailError,
  newPasswordErrors,
  normaliseEmail,
  str,
} from "../validation.ts";
import { byEmail } from "./rateLimit.ts";

export function registerRouter({
  config,
  deps,
  limiter,
  preAuthCsrf,
}: RouteContext): Router {
  const router = Router();

  const registrationOpen: RequestHandler = (_req, _res, next) => {
    if (!config.registrationOpen) {
      return next(Object.assign(new Error("Not found"), { status: 404 }));
    }
    next();
  };

  router.get(
    "/register",
    registrationOpen,
    redirectIfLoggedIn,
    preAuthCsrf,
    (req, res) => {
      res.render("register", {
        title: "Register",
        email: "",
        errors: [],
        csrfToken: req.preCsrfToken(),
      });
    },
  );

  router.post(
    "/register",
    registrationOpen,
    redirectIfLoggedIn,
    limiter({ windowMs: HOUR_MS, limit: 5 }),
    limiter({ windowMs: HOUR_MS, limit: 3, keyGenerator: byEmail }),
    preAuthCsrf,
    async (req, res) => {
      const email = normaliseEmail(req.body.email);
      const password = str(req.body.password);
      const errors = [
        ...[emailError(email)].filter((e): e is string => e !== null),
        ...newPasswordErrors(password, str(req.body.password_confirm)),
      ];
      if (errors.length > 0) {
        return res.status(400).render("register", {
          title: "Register",
          email,
          errors,
          csrfToken: req.preCsrfToken(),
        });
      }

      // Always hash first, whichever branch follows, so both take the same time.
      const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
      const existing = dbGetUserByEmail(email);
      if (existing) {
        deps.mailer.queue("exists", existing.email, {});
      } else {
        const code = randomCode();
        const linkToken = randomToken();
        const now = new Date();
        dbUpsertPending({
          id: generateId(),
          email,
          passwordHash,
          codeHash: sha256Hex(code),
          linkTokenHash: sha256Hex(linkToken),
          now: now.toISOString(),
          expiresAt: new Date(now.getTime() + PENDING_EXPIRY_MS).toISOString(),
        });
        deps.mailer.queue("verification", email, {
          code,
          link: `${config.appBaseUrl}/verify?token=${linkToken}`,
        });
      }
      res.redirect(`/verify?email=${encodeURIComponent(email)}`);
    },
  );

  return router;
}

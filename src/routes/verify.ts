import { Router, type Request, type Response } from "express";
import type { RouteContext } from "../app.ts";
import { logIn } from "../auth/session.ts";
import { HOUR_MS, MINUTE_MS, RESEND_COOLDOWN_MS } from "../constants.ts";
import {
  generateId,
  randomCode,
  randomToken,
  safeEqualHex,
  sha256Hex,
} from "../crypto.ts";
import {
  type PendingRegistration,
  dbConfirmRegistration,
  dbDeletePending,
  dbGetPendingByEmail,
  dbGetPendingByLinkHash,
  dbIncrementPendingAttempts,
  dbRefreshPending,
  isUniqueViolation,
} from "../db.ts";
import logger from "../logger.ts";
import { redirectIfLoggedIn } from "../middleware/requireUser.ts";
import { normaliseEmail, str } from "../validation.ts";
import {
  GENERIC_VERIFY_ERROR,
  isExpired,
  pendingUsable,
} from "../verification.ts";

export const RESEND_MESSAGE =
  "If a registration is pending, we've sent a new code.";

export function verifyRouter({
  config,
  deps,
  limiter,
  preAuthCsrf,
}: RouteContext): Router {
  const router = Router();

  function renderCodeForm(
    req: Request,
    res: Response,
    opts: { email: string; error?: string; notice?: string; status?: number },
  ) {
    res.status(opts.status ?? 200).render("verify", {
      title: "Confirm your email",
      email: opts.email,
      error: opts.error ?? null,
      notice: opts.notice ?? null,
      csrfToken: req.preCsrfToken(),
    });
  }

  router.get("/verify", redirectIfLoggedIn, preAuthCsrf, (req, res) => {
    const token = str(req.query.token);
    if (token) {
      // Show a Confirm button: a GET (e.g. a link scanner) never consumes the token.
      const pending = dbGetPendingByLinkHash(sha256Hex(token));
      if (!pendingUsable(pending, new Date(), "link")) {
        return renderCodeForm(req, res, {
          email: "",
          error: GENERIC_VERIFY_ERROR,
        });
      }
      return res.render("verify-confirm", {
        title: "Confirm your email",
        token,
        email: pending.email,
        csrfToken: req.preCsrfToken(),
      });
    }
    renderCodeForm(req, res, {
      email: normaliseEmail(req.query.email),
      notice: req.query.resent ? RESEND_MESSAGE : undefined,
    });
  });

  router.post(
    "/verify",
    redirectIfLoggedIn,
    limiter({ windowMs: 15 * MINUTE_MS, limit: 20 }),
    preAuthCsrf,
    async (req, res) => {
      const now = new Date();
      const token = str(req.body.token);
      const email = normaliseEmail(req.body.email);
      let pending: PendingRegistration | undefined;

      if (token) {
        const row = dbGetPendingByLinkHash(sha256Hex(token));
        if (pendingUsable(row, now, "link")) pending = row;
      } else {
        const code = str(req.body.code).replace(/\s+/g, "");
        const row = dbGetPendingByEmail(email);
        if (pendingUsable(row, now, "code")) {
          if (
            /^\d{6}$/.test(code) &&
            safeEqualHex(sha256Hex(code), row.code_hash)
          ) {
            pending = row;
          } else {
            dbIncrementPendingAttempts(row.id);
          }
        }
      }

      if (!pending) {
        return renderCodeForm(req, res, {
          email,
          error: GENERIC_VERIFY_ERROR,
          status: 400,
        });
      }

      const userId = generateId();
      try {
        dbConfirmRegistration(
          pending,
          userId,
          randomToken(),
          now.toISOString(),
        );
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        // A user with this email appeared in the meantime.
        dbDeletePending(pending.id);
        return res.status(409).render("error", {
          status: 409,
          message: "An account with this email already exists. Please log in.",
        });
      }
      logger.info(`Registration confirmed for user ${userId}`);
      await logIn(req, res, userId);
      req.flash(
        "success",
        "Welcome to SSL Monitor! Add your first site to start monitoring.",
      );
      res.redirect("/sites");
    },
  );

  router.post(
    "/verify/resend",
    redirectIfLoggedIn,
    limiter({ windowMs: HOUR_MS, limit: 5 }),
    preAuthCsrf,
    (req, res) => {
      const email = normaliseEmail(req.body.email);
      const now = new Date();
      const pending = dbGetPendingByEmail(email);
      if (
        pending &&
        !isExpired(pending.expires_at, now) &&
        now.getTime() - new Date(pending.last_sent_at).getTime() >
          RESEND_COOLDOWN_MS
      ) {
        const code = randomCode();
        const linkToken = randomToken();
        dbRefreshPending(
          pending.id,
          sha256Hex(code),
          sha256Hex(linkToken),
          now.toISOString(),
        );
        deps.mailer.queue("verification", pending.email, {
          code,
          link: `${config.appBaseUrl}/verify?token=${linkToken}`,
        });
      }
      // Always the same response.
      res.redirect(`/verify?email=${encodeURIComponent(email)}&resent=1`);
    },
  );

  return router;
}

import { Router, type Request, type Response } from "express";
import type { RouteContext } from "../app.ts";
import { MINUTE_MS, RECENT_DELIVERIES } from "../constants.ts";
import { encrypt, generateId, randomToken } from "../crypto.ts";
import {
  dbGetSettings,
  dbInsertNotificationLog,
  dbListRecentLog,
  dbSetStatusToken,
  dbUpdateSettings,
  type User,
  type UserSettings,
} from "../db.ts";
import { requireUser } from "../middleware/requireUser.ts";
import { lastFour, readChannels } from "../notify/channels.ts";
import { ntfyUrlError, sendNtfy } from "../notify/ntfy.ts";
import { channelConfig } from "../notify/process.ts";
import { sendPostmark, type SendResult } from "../notify/postmark.ts";
import { formatDateTime, testEmail, testNtfy } from "../notify/templates.ts";
import { DestinationNotAllowed, resolveVetted } from "../scan/safeConnect.ts";
import { emailError, str } from "../validation.ts";
import { byUser } from "./rateLimit.ts";

export const NEED_TOKEN = "Email alerts need your own Postmark server token.";
export const NEED_NTFY = "ntfy alerts need a topic URL.";

const checked = (v: unknown) => (v === "on" || v === "1" ? 1 : 0);

function parseDays(raw: unknown): number | null {
  const s = str(raw).trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return n >= 1 && n <= 365 ? n : null;
}

export function settingsRouter({
  config,
  deps,
  limiter,
}: RouteContext): Router {
  const router = Router();
  const testLimiter = limiter({
    windowMs: 10 * MINUTE_MS,
    limit: 5,
    keyGenerator: byUser,
  });
  const key = config.encryptionKey;

  function load(req: Request): { user: User; settings: UserSettings } {
    const user = req.user as User;
    const settings = dbGetSettings(user.id);
    if (!settings) throw new Error(`No settings row for user ${user.id}`);
    return { user, settings };
  }

  function render(
    req: Request,
    res: Response,
    opts: { errors?: Record<string, string[]>; status?: number } = {},
  ) {
    const { user, settings } = load(req);
    const ch = readChannels(settings, key);
    res.status(opts.status ?? 200).render("settings", {
      title: "Settings",
      settings,
      postmark: {
        configured: !!ch.postmarkToken,
        suffix: ch.postmarkToken ? lastFour(ch.postmarkToken) : null,
        corrupt: ch.postmarkCorrupt,
      },
      ntfy: {
        configured: !!ch.ntfyUrl,
        suffix: ch.ntfyUrl ? lastFour(ch.ntfyUrl) : null,
        corrupt: ch.ntfyCorrupt,
      },
      deliveries: dbListRecentLog(user.id, RECENT_DELIVERIES).map((l) => ({
        ...l,
        when: `${formatDateTime(l.created_at)} UTC`,
      })),
      statusUrl: `${config.appBaseUrl}/status/${user.status_token}`,
      errors: { thresholds: [], email: [], ntfy: [], ...opts.errors },
    });
  }

  router.get("/settings", requireUser, (req, res) => render(req, res));

  router.post("/settings/thresholds", requireUser, async (req, res) => {
    const { user } = load(req);
    const warning = parseDays(req.body.warning_days);
    const critical = parseDays(req.body.critical_days);
    const errors: string[] = [];
    if (warning === null || critical === null) {
      errors.push("Thresholds must be whole numbers from 1 to 365.");
    } else if (critical >= warning) {
      errors.push("Critical days must be less than warning days.");
    }
    if (errors.length > 0)
      return render(req, res, { errors: { thresholds: errors }, status: 400 });
    dbUpdateSettings(user.id, {
      warning_days: warning!,
      critical_days: critical!,
    });
    // Reprocess against existing results, no re-scan (§7.4).
    await deps.notifier.process(user.id);
    req.flash("success", "Thresholds saved.");
    res.redirect("/settings");
  });

  router.post("/settings/email", requireUser, (req, res) => {
    const { user, settings } = load(req);
    const ch = readChannels(settings, key);
    const errors: string[] = [];
    const newToken = str(req.body.postmark_token).trim();
    const remove = checked(req.body.remove_token) === 1;
    let tokenEnc: string | null = ch.postmarkToken
      ? settings.postmark_token_enc
      : null;
    if (remove) tokenEnc = null;
    else if (newToken) tokenEnc = encrypt(newToken, key);
    const configured = tokenEnc !== null;

    const from = str(req.body.postmark_from).trim();
    const stream = str(req.body.postmark_stream).trim();
    if (from && emailError(from)) errors.push("Enter a valid From address.");
    if (stream && !/^[A-Za-z0-9_-]{1,100}$/.test(stream)) {
      errors.push(
        "The message stream may only contain letters, numbers, - and _.",
      );
    }

    let onWarning = checked(req.body.email_on_warning);
    let onCritical = checked(req.body.email_on_critical);
    if (!configured) {
      if ((onWarning || onCritical) && !remove) errors.push(NEED_TOKEN);
      onWarning = 0;
      onCritical = 0;
    } else if ((onWarning || onCritical) && !from) {
      errors.push("Enter the From address your Postmark server sends from.");
    }
    if (errors.length > 0)
      return render(req, res, { errors: { email: errors }, status: 400 });

    dbUpdateSettings(user.id, {
      postmark_token_enc: tokenEnc,
      postmark_from: from || null,
      postmark_stream: stream || null,
      email_on_warning: onWarning,
      email_on_critical: onCritical,
    });
    req.flash(
      "success",
      remove
        ? "Postmark token removed; email alerts are off."
        : "Email settings saved.",
    );
    res.redirect("/settings");
  });

  router.post("/settings/ntfy", requireUser, async (req, res) => {
    const { user, settings } = load(req);
    const ch = readChannels(settings, key);
    const errors: string[] = [];
    const newUrl = str(req.body.ntfy_url).trim();
    const remove = checked(req.body.remove_ntfy) === 1;
    let urlEnc: string | null = ch.ntfyUrl ? settings.ntfy_url_enc : null;

    if (remove) {
      urlEnc = null;
    } else if (newUrl) {
      const shapeError = ntfyUrlError(newUrl);
      if (shapeError) {
        errors.push(shapeError);
      } else {
        // Checked on save for a clear message, and again on every send.
        try {
          await resolveVetted(new URL(newUrl).hostname, config);
          urlEnc = encrypt(newUrl, key);
        } catch (err) {
          errors.push(
            err instanceof DestinationNotAllowed
              ? "Destination not allowed: that host resolves to a private or reserved address."
              : "Could not resolve the host in that URL.",
          );
        }
      }
    }
    const configured = urlEnc !== null;
    let onWarning = checked(req.body.ntfy_on_warning);
    let onCritical = checked(req.body.ntfy_on_critical);
    if (!configured) {
      if ((onWarning || onCritical) && !remove && errors.length === 0)
        errors.push(NEED_NTFY);
      onWarning = 0;
      onCritical = 0;
    }
    if (errors.length > 0)
      return render(req, res, { errors: { ntfy: errors }, status: 400 });

    dbUpdateSettings(user.id, {
      ntfy_url_enc: urlEnc,
      ntfy_on_warning: onWarning,
      ntfy_on_critical: onCritical,
    });
    req.flash(
      "success",
      remove
        ? "ntfy URL removed; ntfy alerts are off."
        : "ntfy settings saved.",
    );
    res.redirect("/settings");
  });

  function logTest(userId: string, channel: "email" | "ntfy", r: SendResult) {
    dbInsertNotificationLog(userId, {
      id: generateId(),
      siteId: null,
      siteName: null,
      channel,
      status: "test",
      ok: r.ok,
      detail: r.detail,
      now: new Date().toISOString(),
    });
  }

  router.post(
    "/settings/test-email",
    requireUser,
    testLimiter,
    async (req, res) => {
      const { user, settings } = load(req);
      const email = channelConfig(settings, key).email;
      if (!email) {
        req.flash("error", "Save a Postmark token and From address first.");
        return res.redirect("/settings");
      }
      const c = testEmail(config.appBaseUrl);
      const r = await sendPostmark({
        apiUrl: config.postmarkApiUrl,
        token: email.token,
        from: email.from,
        stream: email.stream,
        to: user.email,
        subject: c.subject,
        htmlBody: c.htmlBody,
        textBody: c.textBody,
      });
      logTest(user.id, "email", r);
      req.flash(
        r.ok ? "success" : "error",
        r.ok
          ? `Test email sent (${r.detail}).`
          : `Test email failed: ${r.detail}`,
      );
      res.redirect("/settings");
    },
  );

  router.post(
    "/settings/test-ntfy",
    requireUser,
    testLimiter,
    async (req, res) => {
      const { user, settings } = load(req);
      const url = channelConfig(settings, key).ntfyUrl;
      if (!url) {
        req.flash("error", "Save an ntfy topic URL first.");
        return res.redirect("/settings");
      }
      const r = await sendNtfy(url, testNtfy(), { safe: config });
      logTest(user.id, "ntfy", r);
      req.flash(
        r.ok ? "success" : "error",
        r.ok
          ? `Test notification sent (${r.detail}).`
          : `Test notification failed: ${r.detail}`,
      );
      res.redirect("/settings");
    },
  );

  router.post("/settings/status-token", requireUser, (req, res) => {
    dbSetStatusToken((req.user as User).id, randomToken());
    req.flash(
      "success",
      "Status URL regenerated. The old URL no longer works.",
    );
    res.redirect("/settings");
  });

  return router;
}

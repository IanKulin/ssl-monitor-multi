import type { Config } from "../config.ts";
import { generateId } from "../crypto.ts";
import {
  dbGetNotificationStates,
  dbGetSettings,
  dbGetUserById,
  dbInsertNotificationLog,
  dbListResultsForUser,
  dbUpsertNotificationState,
  type LogInput,
  type SiteWithResult,
  type Status,
  type User,
  type UserSettings,
} from "../db.ts";
import logger from "../logger.ts";
import { readChannels } from "./channels.ts";
import { sendNtfy } from "./ntfy.ts";
import { sendPostmark, type SendResult } from "./postmark.ts";
import { computeStatus } from "./status.ts";
import {
  emailAlert,
  ntfyAlert,
  type AlertSite,
  type AlertStatus,
} from "./templates.ts";

export { computeStatus };

export interface ChannelConfig {
  email: { token: string; from: string; stream: string } | null;
  ntfyUrl: string | null;
}

export interface NotifyDeps {
  getUser(userId: string): User | undefined;
  getSettings(userId: string): UserSettings | undefined;
  getChannels(settings: UserSettings): ChannelConfig;
  listResults(userId: string): SiteWithResult[];
  getStates(userId: string): Map<string, Status>;
  setState(userId: string, siteId: string, status: Status, now: string): void;
  log(userId: string, entry: LogInput): void;
  sendEmail(
    to: string,
    site: AlertSite,
    status: AlertStatus,
    ch: ChannelConfig["email"] & {},
  ): Promise<SendResult>;
  sendNtfy(
    url: string,
    site: AlertSite,
    status: AlertStatus,
  ): Promise<SendResult>;
  now(): Date;
}

// §7.4. For each enabled site with an error-free result: compute the status,
// notify on a change into warning/critical, then store the status whatever
// the send outcome.
export async function processNotificationsCore(
  userId: string,
  d: NotifyDeps,
): Promise<void> {
  const user = d.getUser(userId);
  const settings = d.getSettings(userId);
  if (!user || user.disabled_at || !settings) return;
  const states = d.getStates(userId);
  const channels = d.getChannels(settings);
  const now = d.now().toISOString();

  for (const r of d.listResults(userId)) {
    if (!r.enabled || r.checked_at === null || r.error || r.days_left === null)
      continue;
    const current = computeStatus(r, settings);
    const previous = states.get(r.id) ?? "normal";

    if (current !== previous && current !== "normal") {
      const site: AlertSite = {
        name: r.name,
        hostname: r.hostname,
        days_left: r.days_left,
        expiry_date: r.expiry_date ?? now,
        checked_at: r.checked_at,
        chain_valid: r.chain_valid ?? 1,
        chain_error: r.chain_error,
      };
      const wantEmail =
        current === "warning"
          ? settings.email_on_warning
          : settings.email_on_critical;
      const wantNtfy =
        current === "warning"
          ? settings.ntfy_on_warning
          : settings.ntfy_on_critical;

      const attempt = async (
        channel: "email" | "ntfy",
        send: () => Promise<SendResult>,
      ) => {
        let result: SendResult;
        try {
          result = await send();
        } catch (err) {
          result = { ok: false, detail: (err as Error).message };
        }
        d.log(userId, {
          id: generateId(),
          siteId: r.id,
          siteName: r.name,
          channel,
          status: current,
          ok: result.ok,
          detail: result.detail,
          now: d.now().toISOString(),
        });
        logger.info(
          `${channel} ${current} alert for site ${r.id} (user ${userId}): ${result.ok ? "sent" : `failed, ${result.detail}`}`,
        );
      };

      // One channel failing never blocks the other.
      if (wantEmail && channels.email) {
        const email = channels.email;
        await attempt("email", () =>
          d.sendEmail(user.email, site, current, email),
        );
      }
      if (wantNtfy && channels.ntfyUrl) {
        const url = channels.ntfyUrl;
        await attempt("ntfy", () => d.sendNtfy(url, site, current));
      }
    }

    if (current !== previous || !states.has(r.id))
      d.setState(userId, r.id, current, now);
  }
}

export interface Notifier {
  process(userId: string): Promise<void>;
}

type NotifierConfig = Pick<
  Config,
  | "appBaseUrl"
  | "postmarkApiUrl"
  | "encryptionKey"
  | "allowPrivateTargets"
  | "testHostMap"
>;

export function channelConfig(
  settings: UserSettings,
  key: Buffer,
): ChannelConfig {
  const ch = readChannels(settings, key);
  return {
    email:
      ch.postmarkToken && settings.postmark_from
        ? {
            token: ch.postmarkToken,
            from: settings.postmark_from,
            stream: settings.postmark_stream || "outbound",
          }
        : null,
    ntfyUrl: ch.ntfyUrl,
  };
}

export function createNotifier(config: NotifierConfig): Notifier {
  const deps: NotifyDeps = {
    getUser: dbGetUserById,
    getSettings: dbGetSettings,
    getChannels: (s) => channelConfig(s, config.encryptionKey),
    listResults: dbListResultsForUser,
    getStates: dbGetNotificationStates,
    setState: (u, s, st, now) => {
      dbUpsertNotificationState(u, s, st, now);
    },
    log: dbInsertNotificationLog,
    sendEmail: (to, site, status, ch) => {
      const c = emailAlert(site, status, config.appBaseUrl);
      return sendPostmark({
        apiUrl: config.postmarkApiUrl,
        token: ch.token,
        from: ch.from,
        stream: ch.stream,
        to,
        subject: c.subject,
        htmlBody: c.htmlBody,
        textBody: c.textBody,
      });
    },
    sendNtfy: (url, site, status) =>
      sendNtfy(url, ntfyAlert(site, status), { safe: config }),
    now: () => new Date(),
  };
  // Serialise per user so overlapping runs can't both see the old state.
  const chains = new Map<string, Promise<void>>();
  return {
    process(userId) {
      const prev = chains.get(userId) ?? Promise.resolve();
      const next = prev
        .catch(() => {})
        .then(() => processNotificationsCore(userId, deps))
        .finally(() => {
          if (chains.get(userId) === next) chains.delete(userId);
        });
      chains.set(userId, next);
      return next;
    },
  };
}

import type { Config } from "../config.ts";
import logger from "../logger.ts";
import {
  sendPostmark,
  type PostmarkMessage,
  type SendResult,
} from "../notify/postmark.ts";
import {
  renderSystemMail,
  type SystemMailData,
  type SystemMailKind,
} from "./templates/index.ts";

export type Sender = (m: PostmarkMessage) => Promise<SendResult>;

export interface SystemMailer {
  // Fire-and-forget: returns synchronously, never throws, never awaited by routes.
  queue<K extends SystemMailKind>(
    kind: K,
    to: string,
    data: SystemMailData[K],
  ): void;
  // Resolves once every queued send has settled (tests, shutdown).
  idle(): Promise<void>;
}

type MailConfig = Pick<
  Config,
  | "appBaseUrl"
  | "postmarkApiUrl"
  | "systemPostmarkToken"
  | "systemPostmarkFrom"
  | "systemPostmarkStream"
>;

export function createSystemMailer(
  config: MailConfig,
  send: Sender = sendPostmark,
): SystemMailer {
  const inFlight = new Set<Promise<void>>();

  return {
    queue(kind, to, data) {
      const p = Promise.resolve()
        .then(async () => {
          const mail = renderSystemMail(kind, config.appBaseUrl, data);
          const result = await send({
            apiUrl: config.postmarkApiUrl,
            token: config.systemPostmarkToken,
            from: config.systemPostmarkFrom,
            stream: config.systemPostmarkStream,
            to,
            subject: mail.subject,
            htmlBody: mail.html,
            textBody: mail.text,
          });
          if (result.ok) logger.info(`System mail "${kind}" sent`);
          else logger.error(`System mail "${kind}" failed: ${result.detail}`);
        })
        // Log the kind and error only: never the code, token or link.
        .catch((err: Error) =>
          logger.error(`System mail "${kind}" failed: ${err.name}`),
        )
        .finally(() => inFlight.delete(p));
      inFlight.add(p);
    },
    async idle() {
      while (inFlight.size > 0) await Promise.allSettled([...inFlight]);
    },
  };
}

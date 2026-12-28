import { APP_NAME } from "../../constants.ts";
import { escapeHtml } from "../../notify/templates.ts";
import { wrap, type SystemEmail } from "./common.ts";

export function resetEmail(baseUrl: string, d: { link: string }): SystemEmail {
  return wrap(
    baseUrl,
    `Reset your ${APP_NAME} password`,
    [
      `Someone asked to reset the password for your ${APP_NAME} account.`,
      "",
      "Choose a new password here (the link expires in 1 hour):",
      d.link,
    ],
    `<p>Someone asked to reset the password for your ${APP_NAME} account.</p>` +
      `<p><a href="${escapeHtml(d.link)}">Choose a new password</a>. The link expires in 1 hour.</p>`,
  );
}

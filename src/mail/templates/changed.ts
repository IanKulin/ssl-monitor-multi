import { APP_NAME } from "../../constants.ts";
import { escapeHtml } from "../../notify/templates.ts";
import { wrap, type SystemEmail } from "./common.ts";

export function changedEmail(baseUrl: string): SystemEmail {
  const reset = `${baseUrl}/forgot-password`;
  return wrap(
    baseUrl,
    `Your ${APP_NAME} password was changed`,
    [
      `The password for your ${APP_NAME} account was just changed, and other sessions were logged out.`,
      "",
      `If you didn't do this, reset your password now: ${reset}`,
    ],
    `<p>The password for your ${APP_NAME} account was just changed, and other sessions were logged out.</p>` +
      `<p>If you didn't do this, <a href="${escapeHtml(reset)}">reset your password now</a>.</p>`,
  );
}

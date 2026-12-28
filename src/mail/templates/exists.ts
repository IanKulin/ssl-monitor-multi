import { APP_NAME } from "../../constants.ts";
import { escapeHtml } from "../../notify/templates.ts";
import { wrap, type SystemEmail } from "./common.ts";

export function existsEmail(baseUrl: string): SystemEmail {
  const login = `${baseUrl}/login`;
  const reset = `${baseUrl}/forgot-password`;
  return wrap(
    baseUrl,
    `You already have a ${APP_NAME} account`,
    [
      `Someone tried to register a ${APP_NAME} account with this email address, but you already have one.`,
      "",
      `Log in: ${login}`,
      `Forgot your password? Reset it: ${reset}`,
    ],
    `<p>Someone tried to register a ${APP_NAME} account with this email address, but you already have one.</p>` +
      `<p><a href="${escapeHtml(login)}">Log in</a> or <a href="${escapeHtml(reset)}">reset your password</a>.</p>`,
  );
}

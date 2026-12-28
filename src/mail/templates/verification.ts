import { APP_NAME } from "../../constants.ts";
import { escapeHtml } from "../../notify/templates.ts";
import { wrap, type SystemEmail } from "./common.ts";

export function verificationEmail(
  baseUrl: string,
  d: { code: string; link: string },
): SystemEmail {
  return wrap(
    baseUrl,
    `Your ${APP_NAME} verification code: ${d.code}`,
    [
      `Welcome to ${APP_NAME}.`,
      "",
      `Your verification code is: ${d.code}`,
      "",
      "Or confirm your email address by opening this link:",
      d.link,
      "",
      "The code and link expire in 24 hours.",
    ],
    `<p>Welcome to ${APP_NAME}.</p>` +
      `<p>Your verification code is: <strong style="font-size:1.4em;letter-spacing:0.1em">${escapeHtml(d.code)}</strong></p>` +
      `<p>Or <a href="${escapeHtml(d.link)}">confirm your email address</a>.</p>` +
      `<p>The code and link expire in 24 hours.</p>`,
  );
}

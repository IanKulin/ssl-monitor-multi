import { APP_NAME } from "../../constants.ts";
import { escapeHtml } from "../../notify/templates.ts";

export interface SystemEmail {
  subject: string;
  text: string;
  html: string;
}

// Every system email names the app and APP_BASE_URL and carries the
// "if this wasn't you" line (§7.1).
export function wrap(
  baseUrl: string,
  subject: string,
  textLines: string[],
  htmlBody: string,
): SystemEmail {
  const footerText = `This email was sent by ${APP_NAME} (${baseUrl}). If this wasn't you, ignore this email.`;
  const text = `${textLines.join("\n")}\n\n--\n${footerText}\n`;
  const html =
    `<!doctype html><html><body style="font-family:system-ui,sans-serif;line-height:1.5">` +
    htmlBody +
    `<hr><p style="color:#6b7280;font-size:0.875em">This email was sent by ${APP_NAME} ` +
    `(<a href="${escapeHtml(baseUrl)}">${escapeHtml(baseUrl)}</a>). ` +
    `If this wasn't you, ignore this email.</p></body></html>`;
  return { subject, text, html };
}

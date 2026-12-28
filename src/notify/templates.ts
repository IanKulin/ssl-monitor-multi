// Alert message formats (§7.3), as pure functions.

export type AlertStatus = "warning" | "critical";

export interface AlertSite {
  name: string;
  hostname: string;
  days_left: number;
  expiry_date: string; // ISO
  checked_at: string; // ISO
  chain_valid: number;
  chain_error: string | null;
}

export interface EmailContent {
  subject: string;
  htmlBody: string;
  textBody: string;
}

export interface NtfyContent {
  title: string;
  message: string;
  priority: "high" | "urgent" | "default";
  tags: string;
}

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);
}

export function stripCrLf(s: string): string {
  return s.replace(/[\r\n]+/g, " ");
}

// RFC 2047 encoded-word for non-ASCII header values; ASCII passes through.
export function rfc2047(s: string): string {
  if (/^[\x20-\x7e]*$/.test(s)) return s;
  return `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`;
}

const pad = (n: number) => String(n).padStart(2, "0");

export function formatDate(iso: string): string {
  const d = new Date(iso);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  return `${formatDate(iso)} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

function footer(baseUrl: string): { html: string; text: string } {
  const results = `${baseUrl}/results`;
  const settings = `${baseUrl}/settings`;
  return {
    html:
      `<hr><p style="color:#6b7280;font-size:0.875em">View results: <a href="${escapeHtml(results)}">${escapeHtml(results)}</a><br>` +
      `Notification settings: <a href="${escapeHtml(settings)}">${escapeHtml(settings)}</a></p>`,
    text: `--\nView results: ${results}\nNotification settings: ${settings}`,
  };
}

export function isInvalidChain(site: Pick<AlertSite, "chain_valid">): boolean {
  return site.chain_valid === 0;
}

export function emailAlert(
  site: AlertSite,
  status: AlertStatus,
  baseUrl: string,
): EmailContent {
  const name = escapeHtml(site.name);
  const host = escapeHtml(site.hostname);
  const expiry = formatDate(site.expiry_date);
  const checked = `${formatDateTime(site.checked_at)} UTC`;
  const f = footer(baseUrl);
  const subject = stripCrLf(
    `SSL Certificate ${status === "critical" ? "Critical" : "Warning"}: ${site.name}`,
  );

  if (isInvalidChain(site)) {
    const reason = site.chain_error ?? "unknown error";
    const htmlBody =
      `<h2>🚨 SSL Certificate Critical Warning</h2>\n` +
      `<p>The SSL certificate for <strong>${name}</strong> (${host}) failed validation: <code>${escapeHtml(reason)}</code></p>\n` +
      `<ul>\n<li><strong>Expiry date:</strong> ${expiry}</li>\n` +
      `<li><strong>Days remaining:</strong> ${site.days_left}</li>\n` +
      `<li><strong>Checked:</strong> ${checked}</li>\n</ul>\n` +
      `<p><strong>Action required immediately</strong> to prevent service interruption.</p>\n` +
      f.html;
    const textBody =
      `SSL Certificate Critical Warning\n\n` +
      `The SSL certificate for ${site.name} (${site.hostname}) failed validation: ${reason}\n\n` +
      `Expiry date: ${expiry}\nDays remaining: ${site.days_left}\nChecked: ${checked}\n\n` +
      `Action required immediately to prevent service interruption.\n\n${f.text}\n`;
    return {
      subject: stripCrLf(`SSL Certificate Critical: ${site.name}`),
      htmlBody,
      textBody,
    };
  }

  const critical = status === "critical";
  const heading = critical
    ? "🚨 SSL Certificate Critical Warning"
    : "SSL Certificate Warning";
  const phrase = critical
    ? "is expiring very soon!"
    : "is approaching expiration.";
  const action = critical
    ? "<strong>Action required immediately</strong> to prevent service interruption."
    : "Please renew the certificate soon to avoid service interruption.";
  const actionText = critical
    ? "Action required immediately to prevent service interruption."
    : "Please renew the certificate soon to avoid service interruption.";

  const htmlBody =
    `<h2>${heading}</h2>\n` +
    `<p>The SSL certificate for <strong>${name}</strong> (${host}) ${phrase}</p>\n` +
    `<ul>\n<li><strong>Days remaining:</strong> ${site.days_left}</li>\n` +
    `<li><strong>Expiry date:</strong> ${expiry}</li>\n` +
    `<li><strong>Checked:</strong> ${checked}</li>\n</ul>\n` +
    `<p>${action}</p>\n` +
    f.html;
  const textBody =
    `${heading}\n\n` +
    `The SSL certificate for ${site.name} (${site.hostname}) ${phrase}\n\n` +
    `Days remaining: ${site.days_left}\nExpiry date: ${expiry}\nChecked: ${checked}\n\n` +
    `${actionText}\n\n${f.text}\n`;
  return { subject, htmlBody, textBody };
}

export function ntfyAlert(site: AlertSite, status: AlertStatus): NtfyContent {
  const expiry = formatDate(site.expiry_date);
  if (isInvalidChain(site)) {
    return {
      title: stripCrLf(`🚨 SSL Critical: ${site.name}`),
      message: `URGENT: Certificate for ${site.hostname} is invalid (${site.chain_error ?? "unknown error"}), expires ${expiry}`,
      priority: "urgent",
      tags: "warning,ssl-monitor,urgent",
    };
  }
  if (status === "critical") {
    return {
      title: stripCrLf(`🚨 SSL Critical: ${site.name}`),
      message: `URGENT: Certificate for ${site.hostname} expires in ${site.days_left} days (${expiry})!`,
      priority: "urgent",
      tags: "warning,ssl-monitor,urgent",
    };
  }
  return {
    title: stripCrLf(`SSL Warning: ${site.name}`),
    message: `Certificate for ${site.hostname} expires in ${site.days_left} days (${expiry})`,
    priority: "high",
    tags: "warning,ssl-monitor",
  };
}

export const TEST_TITLE = "SSL Monitor test";

export function testEmail(baseUrl: string): EmailContent {
  const f = footer(baseUrl);
  const line =
    "This is a test message from SSL Monitor. Your email alerts are working.";
  return {
    subject: TEST_TITLE,
    htmlBody: `<p>${line}</p>\n${f.html}`,
    textBody: `${line}\n\n${f.text}\n`,
  };
}

export function testNtfy(): NtfyContent {
  return {
    title: TEST_TITLE,
    message:
      "This is a test message from SSL Monitor. Your ntfy alerts are working.",
    priority: "default",
    tags: "ssl-monitor",
  };
}

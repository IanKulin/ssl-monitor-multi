import { expect, test, type Page } from "@playwright/test";
import { hostFor } from "../../scripts/make-fixtures.ts";
import { NTFY_BASE, NTFY_CONTROL_URL, POSTMARK_URL } from "./env.ts";
import { withTestDb } from "./db.ts";
import { PASSWORD, USERS } from "./fixtures.ts";
import {
  addSite,
  login,
  saveEmailSettings,
  saveNtfySettings,
  saveThresholds,
  withIp,
} from "./helpers.ts";
import { listEmails, waitForEmail } from "./stubs/postmark.ts";
import { listNtfy } from "./stubs/ntfy.ts";

test.beforeEach(async ({ context }) => {
  await withIp(context);
});

async function setUp(page: Page, email: string, topic: string) {
  await login(page, email, PASSWORD);
  await expect(page).toHaveURL(/\/results$/);
  await saveEmailSettings(page, {
    token: `pm-${topic}`,
    from: "alerts@example.com",
  });
  await saveEmailSettings(page, { warning: true, critical: true });
  await saveNtfySettings(page, { url: `${NTFY_BASE}/${topic}` });
  await saveNtfySettings(page, { warning: true, critical: true });
}

test("a self-signed site fires a critical alert on both channels", async ({
  page,
}) => {
  const email = USERS.alert1.email;
  const topic = `alert1-${Date.now()}`;
  await setUp(page, email, topic);
  await addSite(page, "Café <Self>", hostFor("self"));

  const mail = await waitForEmail(POSTMARK_URL, email, (m) =>
    m.Subject.startsWith("SSL Certificate"),
  );
  expect(mail.Subject).toBe("SSL Certificate Critical: Café <Self>");
  expect(mail.To).toBe(email);
  expect(mail.token).toBe(`pm-${topic}`);
  expect(mail.HtmlBody).toContain(
    "failed validation: <code>DEPTH_ZERO_SELF_SIGNED_CERT</code>",
  );
  expect(mail.HtmlBody).toContain("Café &lt;Self&gt;");
  expect(mail.TextBody).toContain(
    "failed validation: DEPTH_ZERO_SELF_SIGNED_CERT",
  );

  await expect
    .poll(async () => (await listNtfy(NTFY_CONTROL_URL, topic)).length)
    .toBe(1);
  const push = (await listNtfy(NTFY_CONTROL_URL, topic))[0];
  expect(push.priority).toBe("urgent");
  expect(push.tags).toBe("warning,ssl-monitor,urgent");
  expect(push.title).toMatch(/^=\?UTF-8\?B\?.+\?=$/);
  expect(Buffer.from(push.title.slice(10, -2), "base64").toString("utf8")).toBe(
    "🚨 SSL Critical: Café <Self>",
  );
  expect(push.body).toContain("is invalid (DEPTH_ZERO_SELF_SIGNED_CERT)");

  await page.goto("/settings");
  await expect(
    page.locator('tr.delivery[data-status="critical"][data-ok="1"]'),
  ).toHaveCount(2);
});

test("raising the warning threshold sends a warning without a re-scan", async ({
  page,
}) => {
  const email = USERS.alert2.email;
  const topic = `alert2-${Date.now()}`;
  await setUp(page, email, topic);
  await addSite(page, "Healthy", hostFor("ok"));
  const checkedAt = () =>
    withTestDb((db) => {
      const r = db
        .prepare(
          `SELECT r.checked_at FROM scan_results r JOIN sites s ON s.id = r.site_id
           JOIN users u ON u.id = s.user_id WHERE u.email = ?`,
        )
        .get(email) as { checked_at: string } | undefined;
      return r?.checked_at ?? null;
    });
  await expect.poll(checkedAt).not.toBeNull();
  const before = checkedAt();
  await page.waitForTimeout(300);
  expect(await listEmails(POSTMARK_URL, email)).toHaveLength(0);

  await saveThresholds(page, 100, 7);
  await expect(page.locator(".flash-success")).toHaveText("Thresholds saved.");
  const mail = await waitForEmail(POSTMARK_URL, email);
  expect(mail.Subject).toBe("SSL Certificate Warning: Healthy");
  expect(checkedAt()).toBe(before);
  await expect
    .poll(async () => (await listNtfy(NTFY_CONTROL_URL, topic)).length)
    .toBe(1);
  expect((await listNtfy(NTFY_CONTROL_URL, topic))[0].priority).toBe("high");
});

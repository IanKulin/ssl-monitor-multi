import { expect, test, type Page } from "@playwright/test";
import { NTFY_BASE, NTFY_CONTROL_URL, NTFY_HOST, POSTMARK_URL } from "./env.ts";
import { withTestDb } from "./db.ts";
import { PASSWORD, STORAGE, USERS } from "./fixtures.ts";
import {
  login,
  saveEmailSettings,
  saveNtfySettings,
  saveThresholds,
  startApp,
  uniqueEmail,
  withIp,
} from "./helpers.ts";
import { setPostmarkFailure } from "./stubs/postmark.ts";
import { listNtfy, setNtfyFailure } from "./stubs/ntfy.ts";

test.beforeEach(async ({ context }) => {
  await withIp(context);
});

async function loginAs(page: Page, email: string, baseURL = "") {
  await login(page, email, PASSWORD, baseURL);
  await expect(page).toHaveURL(/\/results$/);
}

const settingsRow = (email: string) =>
  withTestDb(
    (db) =>
      db
        .prepare(
          "SELECT s.* FROM user_settings s JOIN users u ON u.id = s.user_id WHERE u.email = ?",
        )
        .get(email) as Record<string, unknown>,
  );

test("thresholds: validation and saving", async ({ page }) => {
  await loginAs(page, USERS.set3.email);
  await saveThresholds(page, 10, 10);
  await expect(page.locator(".flash-error")).toContainText(
    "Critical days must be less than warning days",
  );
  await saveThresholds(page, 400, 7);
  await expect(page.locator(".flash-error")).toContainText("1 to 365");
  await saveThresholds(page, 60, 14);
  await expect(page.locator(".flash-success")).toHaveText("Thresholds saved.");
  expect(settingsRow(USERS.set3.email)).toMatchObject({
    warning_days: 60,
    critical_days: 14,
  });
});

test("email toggles need a token; the token is never shown; removing it turns toggles off", async ({
  page,
}) => {
  const email = USERS.set1.email;
  const token = "pm-secret-token-set1-wxyz";
  await loginAs(page, email);
  await page.goto("/settings");
  const form = page.locator("form.email-form");
  await expect(form.locator('input[name="email_on_warning"]')).toBeDisabled();
  await expect(form.locator('input[name="email_on_critical"]')).toBeDisabled();
  await expect(page.locator(".email-explainer")).toContainText(
    "need your own Postmark server token",
  );

  // A forged POST that turns a toggle on without a token is rejected.
  const csrf = await form.locator('input[name="_csrf"]').inputValue();
  const forged = await page.request.post("/settings/email", {
    form: {
      _csrf: csrf,
      email_on_critical: "on",
      postmark_from: "alerts@example.com",
    },
    maxRedirects: 0,
  });
  expect(forged.status()).toBe(400);
  expect(await forged.text()).toContain(
    "Email alerts need your own Postmark server token.",
  );
  expect(settingsRow(email).email_on_critical).toBe(0);

  await saveEmailSettings(page, { token, from: "alerts@example.com" });
  await expect(page.locator(".flash-success")).toHaveText(
    "Email settings saved.",
  );
  await saveEmailSettings(page, { warning: true, critical: true });
  await expect(page.locator(".token-status")).toContainText("ending …wxyz");
  const html = await page.content();
  expect(html).not.toContain(token);
  expect(html).not.toContain("pm-secret");
  const row = settingsRow(email);
  expect(row).toMatchObject({ email_on_warning: 1, email_on_critical: 1 });
  expect(String(row.postmark_token_enc)).not.toContain(token);
  expect(String(row.postmark_token_enc)).toMatch(
    /^[0-9a-f]+:[0-9a-f]+:[0-9a-f]+$/,
  );

  await saveEmailSettings(page, { remove: true });
  await expect(page.locator(".flash-success")).toContainText("removed");
  expect(settingsRow(email)).toMatchObject({
    postmark_token_enc: null,
    email_on_warning: 0,
    email_on_critical: 0,
  });
  await expect(
    page.locator('form.email-form input[name="email_on_warning"]'),
  ).toBeDisabled();
});

test("test buttons: success and failure flashes, logged as test deliveries", async ({
  page,
}) => {
  const email = USERS.set2.email;
  const token = `pm-token-${Date.now()}-good`;
  const topic = `set2-${Date.now()}`;
  await loginAs(page, email);
  await saveEmailSettings(page, { token, from: "alerts@example.com" });
  await saveNtfySettings(page, { url: `${NTFY_BASE}/${topic}` });
  await expect(page.locator(".flash-success")).toHaveText(
    "ntfy settings saved.",
  );

  await page.locator("form.test-email-form button").click();
  await expect(page.locator(".flash-success")).toContainText(
    "Test email sent (HTTP 200)",
  );
  await page.locator("form.test-ntfy-form button").click();
  await expect(page.locator(".flash-success")).toContainText(
    "Test notification sent (HTTP 200)",
  );
  expect((await listNtfy(NTFY_CONTROL_URL, topic))[0].title).toBe(
    "SSL Monitor test",
  );

  await setPostmarkFailure(POSTMARK_URL, token, 422);
  await setNtfyFailure(NTFY_CONTROL_URL, topic, 500);
  await page.locator("form.test-email-form button").click();
  await expect(page.locator(".flash-error")).toContainText(
    "Test email failed: HTTP 422",
  );
  await page.locator("form.test-ntfy-form button").click();
  await expect(page.locator(".flash-error")).toContainText(
    "Test notification failed: HTTP 500",
  );
  await setPostmarkFailure(POSTMARK_URL, token, 0);
  await setNtfyFailure(NTFY_CONTROL_URL, topic, 0);

  const rows = page.locator('tr.delivery[data-status="test"]');
  await expect(rows).toHaveCount(4);
  await expect(page.locator('tr.delivery[data-ok="0"]')).toHaveCount(2);
});

test('a corrupt saved token shows "please re-enter" and behaves as unconfigured', async ({
  page,
}) => {
  const email = uniqueEmail("corrupt");
  const app = await startApp({}, { users: [{ email, password: PASSWORD }] });
  try {
    await loginAs(page, email, app.baseURL);
    await page.goto(`${app.baseURL}/settings`);
    const f = page.locator("form.email-form");
    await f.locator('input[name="postmark_token"]').fill("pm-real-token");
    await f.locator('input[name="postmark_from"]').fill("a@example.com");
    await f.locator('button[type="submit"]').click();
    await expect(page.locator(".flash-success")).toHaveText(
      "Email settings saved.",
    );
    await f.locator('input[name="email_on_critical"]').check();
    await f.locator('button[type="submit"]').click();
    await expect(f.locator('input[name="email_on_critical"]')).toBeChecked();
    withTestDb(
      (db) =>
        db
          .prepare("UPDATE user_settings SET postmark_token_enc = 'aa:bb:cc'")
          .run(),
      app.dbDir,
    );
    await page.goto(`${app.baseURL}/settings`);
    await expect(page.locator(".reenter-token")).toContainText(
      "Please re-enter it",
    );
    await expect(
      page.locator('form.email-form input[name="email_on_critical"]'),
    ).toBeDisabled();
    await expect(page.locator("form.test-email-form button")).toBeDisabled();
  } finally {
    await app.stop();
  }
});

test("ntfy URL on save: http:// is rejected", async ({ page }) => {
  await loginAs(page, USERS.set3.email);
  await saveNtfySettings(page, { url: `http://${NTFY_HOST}/topic` });
  await expect(page.locator(".flash-error")).toContainText(
    "must start with https://",
  );
  expect(settingsRow(USERS.set3.email).ntfy_url_enc).toBeNull();
});

test("ntfy URL on save: a private address is rejected without ALLOW_PRIVATE_TARGETS", async ({
  page,
}) => {
  const email = uniqueEmail("private");
  const app = await startApp(
    { ALLOW_PRIVATE_TARGETS: "false" },
    { users: [{ email, password: PASSWORD }] },
  );
  try {
    await loginAs(page, email, app.baseURL);
    await page.goto(`${app.baseURL}/settings`);
    await page
      .locator('form.ntfy-form input[name="ntfy_url"]')
      .fill(`${NTFY_BASE}/private`);
    await page.locator('form.ntfy-form button[type="submit"]').click();
    await expect(page.locator(".flash-error")).toContainText(
      "Destination not allowed",
    );
    const row = withTestDb(
      (db) => db.prepare("SELECT ntfy_url_enc FROM user_settings").get(),
      app.dbDir,
    );
    expect(row).toEqual({ ntfy_url_enc: null });
  } finally {
    await app.stop();
  }
});

test("cross-tenant: user B cannot see user A’s deliveries", async ({
  browser,
}) => {
  const marker = `A-secret-site-${Date.now()}`;
  withTestDb((db) => {
    const { id } = db
      .prepare("SELECT id FROM users WHERE email = ?")
      .get(USERS.a.email) as {
      id: string;
    };
    db.prepare(
      `INSERT INTO notification_log (id, user_id, site_name, channel, status, ok, created_at)
       VALUES (?, ?, ?, 'email', 'warning', 1, ?)`,
    ).run(`log-${Date.now()}`, id, marker, new Date().toISOString());
  });
  const ctxA = await browser.newContext({ storageState: STORAGE.a });
  const pageA = await ctxA.newPage();
  await pageA.goto("/settings");
  await expect(pageA.locator(".deliveries-table")).toContainText(marker);
  const ctxB = await browser.newContext({ storageState: STORAGE.b });
  const pageB = await ctxB.newPage();
  await pageB.goto("/settings");
  await expect(pageB.locator("h1")).toHaveText("Settings");
  expect(await pageB.content()).not.toContain(marker);
  await ctxA.close();
  await ctxB.close();
});

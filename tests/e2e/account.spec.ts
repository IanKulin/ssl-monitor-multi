import { expect, test, type Browser, type Page } from "@playwright/test";
import { POSTMARK_URL } from "./env.ts";
import { withTestDb } from "./db.ts";
import { PASSWORD, USERS } from "./fixtures.ts";
import { login, withIp } from "./helpers.ts";
import { waitForEmail } from "./stubs/postmark.ts";

test.beforeEach(async ({ context }) => {
  await withIp(context);
});

async function newLoggedIn(
  browser: Browser,
  email: string,
  password = PASSWORD,
): Promise<Page> {
  const ctx = await browser.newContext();
  await withIp(ctx);
  const page = await ctx.newPage();
  await login(page, email, password);
  await expect(page).toHaveURL(/\/results$/);
  return page;
}

test("change password keeps this session and logs out the others", async ({
  browser,
}) => {
  const email = USERS.change.email;
  const current = await newLoggedIn(browser, email);
  const other = await newLoggedIn(browser, email);

  await current.goto("/account");
  await expect(current.locator(".account-email")).toHaveText(email);
  const form = current.locator("form.password-form");
  await form.getByLabel("Current password").fill("wrong-password");
  await form
    .getByLabel("New password", { exact: true })
    .fill("changed-password-1");
  await form.getByLabel("Confirm new password").fill("changed-password-1");
  await form.locator('button[type="submit"]').click();
  await expect(current.locator(".flash-error")).toContainText(
    "current password is incorrect",
  );

  await form.getByLabel("Current password").fill(PASSWORD);
  await form
    .getByLabel("New password", { exact: true })
    .fill("changed-password-1");
  await form.getByLabel("Confirm new password").fill("changed-password-1");
  await form.locator('button[type="submit"]').click();
  await expect(current.locator(".flash-success")).toContainText(
    "password has been changed",
  );

  await current.goto("/sites");
  await expect(current).toHaveURL(/\/sites$/);
  await other.goto("/sites");
  await expect(other).toHaveURL(/\/login$/);
  await waitForEmail(POSTMARK_URL, email, (m) =>
    m.Subject.includes("was changed"),
  );
});

test("deleting the account needs the password and DELETE, and removes everything", async ({
  page,
}) => {
  const email = USERS.deleteme.email;
  await login(page, email, PASSWORD);
  await expect(page).toHaveURL(/\/results$/);
  const userId = withTestDb((db) => {
    const { id } = db
      .prepare("SELECT id FROM users WHERE email = ?")
      .get(email) as { id: string };
    db.prepare(
      `INSERT INTO sites (id, user_id, name, hostname, created_at) VALUES ('del-site', ?, 'X', 'x.example.com', '2026-01-01')`,
    ).run(id);
    return id;
  });

  await page.goto("/account");
  const form = page.locator("form.delete-account-form");
  await form.getByLabel("Current password").fill(PASSWORD);
  await form.getByLabel("Type DELETE to confirm").fill("delete");
  await form.locator('button[type="submit"]').click();
  await expect(page.locator(".flash-error")).toContainText("Type DELETE");

  await form.getByLabel("Current password").fill("wrong-password");
  await form.getByLabel("Type DELETE to confirm").fill("DELETE");
  await form.locator('button[type="submit"]').click();
  await expect(page.locator(".flash-error")).toContainText(
    "current password is incorrect",
  );

  await form.getByLabel("Current password").fill(PASSWORD);
  await form.getByLabel("Type DELETE to confirm").fill("DELETE");
  await form.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator(".flash-info")).toContainText("deleted");

  await waitForEmail(POSTMARK_URL, email, (m) => m.Subject.includes("deleted"));
  const n = withTestDb(
    (db) =>
      (
        db
          .prepare("SELECT count(*) AS n FROM sites WHERE user_id = ?")
          .get(userId) as { n: number }
      ).n,
  );
  expect(n).toBe(0);

  await login(page, email, PASSWORD);
  await expect(page.locator(".flash-error")).toHaveText(
    "Invalid email or password.",
  );
});

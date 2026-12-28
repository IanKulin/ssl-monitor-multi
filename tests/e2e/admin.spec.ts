import { expect, test, type Browser, type Page } from "@playwright/test";
import { POSTMARK_URL } from "./env.ts";
import { withTestDb } from "./db.ts";
import { PASSWORD, STORAGE, USERS } from "./fixtures.ts";
import { addSite, login, startApp, uniqueHost, withIp } from "./helpers.ts";
import { listEmails } from "./stubs/postmark.ts";

test.beforeEach(async ({ context }) => {
  await withIp(context);
});

const userId = (email: string) =>
  withTestDb(
    (db) =>
      (
        db.prepare("SELECT id FROM users WHERE email = ?").get(email) as {
          id: string;
        }
      ).id,
  );

async function newPage(browser: Browser, storageState?: string): Promise<Page> {
  // Explicit empty state: contexts otherwise inherit the describe block's storageState.
  const ctx = await browser.newContext({
    storageState: storageState ?? { cookies: [], origins: [] },
  });
  await withIp(ctx);
  return ctx.newPage();
}

const adminRow = (page: Page, email: string) =>
  page.locator(`tr[data-email="${email}"]`);

test("non-admins get 404 on GET /admin and every POST /admin/*", async ({
  browser,
}) => {
  const page = await newPage(browser, STORAGE.a);
  await page.goto("/results");
  await expect(page.getByRole("link", { name: "Admin" })).toHaveCount(0);
  expect((await page.goto("/admin"))?.status()).toBe(404);
  const csrf = await page
    .locator('form.logout-form input[name="_csrf"]')
    .inputValue();
  const id = userId(USERS.b.email);
  for (const path of [
    `/admin/users/${id}/max-sites`,
    `/admin/users/${id}/disable`,
    `/admin/users/${id}/enable`,
    `/admin/users/${id}/delete`,
  ]) {
    const res = await page.request.post(path, {
      form: { _csrf: csrf, max_sites: "1" },
      maxRedirects: 0,
    });
    expect(res.status(), path).toBe(404);
  }
  expect((await page.goto(`/admin/users/${id}/delete`))?.status()).toBe(404);
  await page.context().close();
});

test("logged-out visitors to any /admin path are sent to /login", async ({
  request,
}) => {
  const id = userId(USERS.b.email);
  for (const path of ["/admin", `/admin/users/${id}/delete`]) {
    const res = await request.get(path, { maxRedirects: 0 });
    expect(res.status()).toBe(302);
    expect(res.headers().location).toBe("/login");
  }
  for (const path of [
    `/admin/users/${id}/disable`,
    `/admin/users/${id}/delete`,
  ]) {
    const res = await request.post(path, { maxRedirects: 0 });
    expect(res.status()).toBe(302);
    expect(res.headers().location).toBe("/login");
  }
});

test.describe("as admin", () => {
  test.use({ storageState: STORAGE.admin });

  test("the admin sees the Admin link and the user table", async ({ page }) => {
    await page.goto("/results");
    await page.getByRole("link", { name: "Admin" }).click();
    await expect(page.locator("h1")).toHaveText("Admin");
    await expect(adminRow(page, USERS.a.email)).toBeVisible();
    await expect(
      adminRow(page, USERS.admin.email).locator(".actions"),
    ).toHaveText("You");
  });

  test("disabling C ends their session and status URL; re-enabling restores access", async ({
    page,
    browser,
    request,
  }) => {
    const c = USERS.adminC1.email;
    const cPage = await newPage(browser);
    await login(cPage, c, PASSWORD);
    await expect(cPage).toHaveURL(/\/results$/);
    await addSite(cPage, "C site", uniqueHost("c1"));
    expect((await request.get(`/status/${"c".repeat(64)}`)).status()).toBe(200);

    await page.goto("/admin");
    await adminRow(page, c).locator("form.toggle-user-form button").click();
    await expect(page.locator(".flash-success")).toHaveText(`Disabled ${c}.`);
    await expect(adminRow(page, c).locator(".state")).toHaveText("Disabled");

    await cPage.goto("/sites");
    await expect(cPage).toHaveURL(/\/login$/);
    expect((await request.get(`/status/${"c".repeat(64)}`)).status()).toBe(404);
    // The scheduler query skips disabled users.
    const due = withTestDb((db) =>
      db
        .prepare(
          `SELECT count(*) AS n FROM users u WHERE u.email = ? AND u.disabled_at IS NULL`,
        )
        .get(c),
    );
    expect(due).toEqual({ n: 0 });

    await adminRow(page, c).locator("form.toggle-user-form button").click();
    await expect(adminRow(page, c).locator(".state")).toHaveText("Active");
    await login(cPage, c, PASSWORD);
    await expect(cPage).toHaveURL(/\/results$/);
    await cPage.goto("/sites");
    await expect(cPage.locator("td.site-name")).toHaveText("C site");
    await cPage.context().close();
  });

  test("lowering C’s limit keeps existing sites but blocks new ones; blank restores default", async ({
    page,
    browser,
  }) => {
    const c = USERS.adminC2.email;
    const cPage = await newPage(browser);
    await login(cPage, c, PASSWORD);
    await addSite(cPage, "C2 one", uniqueHost("c2"));
    await addSite(cPage, "C2 two", uniqueHost("c2"));

    await page.goto("/admin");
    const form = adminRow(page, c).locator("form.max-sites-form");
    await form.locator('input[name="max_sites"]').fill("1");
    await form.locator("button").click();
    await expect(page.locator(".flash-success")).toContainText("set to 1");

    await cPage.goto("/sites");
    await expect(cPage.locator(".site-usage")).toHaveText("2 of 1 sites used");
    await expect(cPage.locator("td.site-name")).toHaveCount(2);
    await addSite(cPage, "C2 three", uniqueHost("c2"));
    await expect(cPage.locator(".flash-error")).toContainText(
      "limit of 1 sites",
    );

    await page.goto("/admin");
    await adminRow(page, c)
      .locator('form.max-sites-form input[name="max_sites"]')
      .fill("");
    await adminRow(page, c).locator("form.max-sites-form button").click();
    await expect(page.locator(".flash-success")).toContainText(
      "the default (25)",
    );
    await addSite(cPage, "C2 three", uniqueHost("c2"));
    await expect(cPage.locator(".flash-success")).toContainText(
      "Added C2 three",
    );
    await cPage.context().close();
  });

  test("deleting C needs a confirm step, removes their data and sends no email", async ({
    page,
  }) => {
    const c = USERS.adminC3.email;
    const id = userId(c);
    withTestDb((db) =>
      db
        .prepare(
          `INSERT INTO sites (id, user_id, name, hostname, created_at) VALUES ('c3-site', ?, 'C3', 'c3.example.invalid', '2026-01-01')`,
        )
        .run(id),
    );
    const emailsBefore = (await listEmails(POSTMARK_URL, c)).length;

    await page.goto("/admin");
    await adminRow(page, c).getByRole("link", { name: "Delete" }).click();
    await expect(page.getByText(`Permanently delete ${c}`)).toBeVisible();
    expect(
      withTestDb((db) =>
        db.prepare("SELECT count(*) AS n FROM users WHERE id = ?").get(id),
      ),
    ).toEqual({ n: 1 });
    await page.locator("form.admin-delete-form button").click();
    await expect(page.locator(".flash-success")).toContainText(`Deleted ${c}`);
    await expect(adminRow(page, c)).toHaveCount(0);

    const counts = withTestDb((db) => ({
      users: (
        db.prepare("SELECT count(*) AS n FROM users WHERE id = ?").get(id) as {
          n: number;
        }
      ).n,
      sites: (
        db
          .prepare("SELECT count(*) AS n FROM sites WHERE user_id = ?")
          .get(id) as { n: number }
      ).n,
      settings: (
        db
          .prepare("SELECT count(*) AS n FROM user_settings WHERE user_id = ?")
          .get(id) as { n: number }
      ).n,
    }));
    expect(counts).toEqual({ users: 0, sites: 0, settings: 0 });
    await page.waitForTimeout(500);
    expect((await listEmails(POSTMARK_URL, c)).length).toBe(emailsBefore);
  });

  test("a forged POST to disable or delete themselves is rejected", async ({
    page,
  }) => {
    await page.goto("/admin");
    const csrf = await page
      .locator('form.logout-form input[name="_csrf"]')
      .inputValue();
    const self = userId(USERS.admin.email);
    for (const action of ["disable", "delete"]) {
      const res = await page.request.post(`/admin/users/${self}/${action}`, {
        form: { _csrf: csrf },
        maxRedirects: 0,
      });
      expect(res.status()).toBe(400);
    }
    expect((await page.goto(`/admin/users/${self}/delete`))?.status()).toBe(
      400,
    );
    const row = withTestDb((db) =>
      db.prepare("SELECT disabled_at FROM users WHERE id = ?").get(self),
    );
    expect(row).toEqual({ disabled_at: null });
  });
});

test("summary numbers match the database", async ({ page }) => {
  const admin = { email: "admin@example.test", password: PASSWORD };
  const app = await startApp(
    {},
    {
      users: [admin, { email: "one@example.test", password: PASSWORD }],
      pending: [
        { email: "pend@example.test", password: PASSWORD, code: "111111" },
      ],
    },
  );
  try {
    withTestDb((db) => {
      const { id } = db
        .prepare("SELECT id FROM users WHERE email = 'one@example.test'")
        .get() as { id: string };
      db.prepare(
        `INSERT INTO sites (id, user_id, name, hostname, enabled, created_at) VALUES ('s1', ?, 'S', 's1.example.invalid', 0, '2026-01-01')`,
      ).run(id);
    }, app.dbDir);
    await login(page, admin.email, PASSWORD, app.baseURL);
    await page.goto(`${app.baseURL}/admin`);
    const expected = withTestDb(
      (db) => ({
        users: (
          db.prepare("SELECT count(*) AS n FROM users").get() as { n: number }
        ).n,
        pending: (
          db
            .prepare("SELECT count(*) AS n FROM pending_registrations")
            .get() as { n: number }
        ).n,
        sites: (
          db.prepare("SELECT count(*) AS n FROM sites").get() as { n: number }
        ).n,
      }),
      app.dbDir,
    );
    expect(expected).toEqual({ users: 2, pending: 1, sites: 1 });
    for (const [k, v] of Object.entries(expected)) {
      await expect(page.locator(`[data-summary="${k}"]`)).toHaveText(String(v));
    }
    await expect(page.locator('[data-summary="queue"]')).toHaveText("0");
    await expect(page.locator('[data-summary="tick"]')).toContainText("UTC");
  } finally {
    await app.stop();
  }
});

test("admin status comes from config: ADMIN_EMAILS empty means no admin", async ({
  page,
}) => {
  const admin = { email: "admin@example.test", password: PASSWORD };
  const app = await startApp({ ADMIN_EMAILS: "" }, { users: [admin] });
  try {
    await login(page, admin.email, PASSWORD, app.baseURL);
    await expect(page).toHaveURL(/\/results$/);
    await expect(page.getByRole("link", { name: "Admin" })).toHaveCount(0);
    expect((await page.goto(`${app.baseURL}/admin`))?.status()).toBe(404);
  } finally {
    await app.stop();
  }
});

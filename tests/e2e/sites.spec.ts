import { expect, test } from "@playwright/test";
import { withTestDb } from "./db.ts";
import { PASSWORD, STORAGE, USERS } from "./fixtures.ts";
import { addSite, login, uniqueHost, withIp } from "./helpers.ts";

test.beforeEach(async ({ context }) => {
  await withIp(context);
});

function siteId(hostname: string): string {
  return withTestDb(
    (db) =>
      (
        db.prepare("SELECT id FROM sites WHERE hostname = ?").get(hostname) as {
          id: string;
        }
      ).id,
  );
}

test.describe("as user A", () => {
  test.use({ storageState: STORAGE.a });

  test("add, edit name, edit hostname, disable, enable and delete", async ({
    page,
  }) => {
    const host = uniqueHost("crud");
    await addSite(page, "CRUD site", `https://${host.toUpperCase()}/some/path`);
    await expect(page.locator(".flash-success")).toContainText(
      "Added CRUD site",
    );
    const row = () =>
      page
        .locator("tr", { has: page.locator("td.site-name") })
        .filter({ hasText: "CRUD" });
    await expect(row()).toContainText(host);
    await expect(row().locator(".site-state")).toHaveText("Enabled");

    await row().getByRole("link", { name: "Edit" }).click();
    await page
      .locator("form.edit-site-form")
      .getByLabel("Name", { exact: true })
      .fill("CRUD renamed");
    await page.locator('form.edit-site-form button[type="submit"]').click();
    await expect(row()).toContainText("CRUD renamed");

    const host2 = uniqueHost("crud2");
    await row().getByRole("link", { name: "Edit" }).click();
    await page
      .locator("form.edit-site-form")
      .getByLabel("Hostname")
      .fill(host2);
    await page.locator('form.edit-site-form button[type="submit"]').click();
    await expect(row()).toContainText(host2);

    await row().locator("form.toggle-form button").click();
    await expect(row().locator(".site-state")).toHaveText("Disabled");
    await row().locator("form.toggle-form button").click();
    await expect(row().locator(".site-state")).toHaveText("Enabled");

    await row().getByRole("link", { name: "Delete" }).click();
    await expect(
      page.getByText(`Delete CRUD renamed (${host2}) and its results?`),
    ).toBeVisible();
    await page.locator('form.delete-site-form button[type="submit"]').click();
    await expect(page.locator(".flash-success")).toContainText(
      "Deleted CRUD renamed",
    );
    await expect(row()).toHaveCount(0);
  });

  test("invalid hostnames and names are rejected with a message", async ({
    page,
  }) => {
    await addSite(page, "IP", "1.2.3.4");
    await expect(page.locator(".flash-error")).toContainText(
      "IP addresses aren't supported",
    );
    await addSite(page, "Port", "example.com:8443");
    await expect(page.locator(".flash-error")).toContainText("Only port 443");
    await addSite(page, "   ", uniqueHost());
    await expect(page.locator(".flash-error")).toContainText(
      "1 to 100 characters",
    );
    // maxlength stops the browser sending 101 characters, so POST directly.
    const csrf = await page
      .locator('form.add-site-form input[name="_csrf"]')
      .inputValue();
    const res = await page.request.post("/sites", {
      form: { _csrf: csrf, name: "x".repeat(101), hostname: uniqueHost() },
    });
    expect(res.status()).toBe(400);
    expect(await res.text()).toContain("1 to 100 characters");
  });

  test("a name containing HTML is shown escaped", async ({ page }) => {
    const host = uniqueHost("html");
    await addSite(page, "<b>bold</b>", host);
    await expect(
      page.locator(`tr[data-hostname="${host}"] td.site-name`),
    ).toHaveText("<b>bold</b>");
    expect(
      await page.locator(`tr[data-hostname="${host}"] td.site-name b`).count(),
    ).toBe(0);
  });

  test("a duplicate hostname is rejected; user B can add the same one", async ({
    page,
    browser,
  }) => {
    const host = uniqueHost("dup");
    await addSite(page, "Dup 1", host);
    await expect(page.locator(".flash-success")).toBeVisible();
    await addSite(page, "Dup 2", host);
    await expect(page.locator(".flash-error")).toContainText(
      "already monitoring",
    );

    const ctxB = await browser.newContext({ storageState: STORAGE.b });
    await withIp(ctxB);
    const pageB = await ctxB.newPage();
    await addSite(pageB, "Dup B", host);
    await expect(pageB.locator(".flash-success")).toContainText("Added Dup B");
    await ctxB.close();
  });
});

test("cross-tenant: user B gets 404 on every route for user A’s site", async ({
  browser,
}) => {
  const ctxA = await browser.newContext({ storageState: STORAGE.a });
  await withIp(ctxA);
  const pageA = await ctxA.newPage();
  const host = uniqueHost("tenant");
  await addSite(pageA, "Tenant A site", host);
  await expect(pageA.locator(".flash-success")).toBeVisible();
  const id = siteId(host);

  const ctxB = await browser.newContext({ storageState: STORAGE.b });
  await withIp(ctxB);
  const pageB = await ctxB.newPage();
  await pageB.goto("/sites");
  const csrf = await pageB
    .locator('form.add-site-form input[name="_csrf"]')
    .inputValue();

  expect((await pageB.goto(`/sites/${id}/edit`))?.status()).toBe(404);
  expect((await pageB.goto(`/sites/${id}/delete`))?.status()).toBe(404);
  for (const [path, form] of [
    [`/sites/${id}`, { name: "Hacked", hostname: uniqueHost("evil") }],
    [`/sites/${id}/toggle`, {}],
    [`/sites/${id}/delete`, {}],
  ] as const) {
    const res = await pageB.request.post(path, {
      form: { _csrf: csrf, ...form },
      maxRedirects: 0,
    });
    expect(res.status(), path).toBe(404);
  }

  const site = withTestDb((db) =>
    db
      .prepare("SELECT name, hostname, enabled FROM sites WHERE id = ?")
      .get(id),
  );
  expect(site).toEqual({ name: "Tenant A site", hostname: host, enabled: 1 });
  await ctxA.close();
  await ctxB.close();
});

test("site limit: disabled sites count and a third site is rejected", async ({
  page,
}) => {
  await login(page, USERS.limited.email, PASSWORD);
  await expect(page).toHaveURL(/\/results$/);
  await addSite(page, "Limit 1", uniqueHost("lim"));
  await addSite(page, "Limit 2", uniqueHost("lim"));
  await expect(page.locator(".site-usage")).toHaveText("2 of 2 sites used");
  await page
    .locator("tr", { hasText: "Limit 1" })
    .locator("form.toggle-form button")
    .click();
  await expect(
    page.locator("tr", { hasText: "Limit 1" }).locator(".site-state"),
  ).toHaveText("Disabled");
  await addSite(page, "Limit 3", uniqueHost("lim"));
  await expect(page.locator(".flash-error")).toContainText("limit of 2 sites");
  await expect(page.locator(".site-usage")).toHaveText("2 of 2 sites used");
});

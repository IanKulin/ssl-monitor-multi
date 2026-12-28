import { expect, test, type APIRequestContext } from "@playwright/test";
import { hostFor } from "../../scripts/make-fixtures.ts";
import { withTestDb } from "./db.ts";
import { PASSWORD, STORAGE, USERS } from "./fixtures.ts";
import { addSite, login, saveThresholds, withIp } from "./helpers.ts";

test.beforeEach(async ({ context }) => {
  await withIp(context);
});

async function status(request: APIRequestContext, url: string) {
  const res = await request.get(url);
  return {
    code: res.status(),
    body: await res.text(),
    type: res.headers()["content-type"],
    cache: res.headers()["cache-control"],
  };
}

test("status endpoint: okay, warning, critical; disabled sites ignored; regenerate", async ({
  page,
  request,
}) => {
  await login(page, USERS.status1.email, PASSWORD);
  await expect(page).toHaveURL(/\/results$/);
  await page.goto("/settings");
  const url = (await page.locator(".status-url").innerText()).trim();
  expect(url).toMatch(/\/status\/[0-9a-f]{64}$/);

  let s = await status(request, url);
  expect(s).toMatchObject({ code: 200, body: "okay", cache: "no-store" });
  expect(s.type).toMatch(/^text\/plain/);

  const state = () =>
    withTestDb((db) =>
      db
        .prepare(
          `SELECT s.hostname, n.last_status FROM notification_state n JOIN sites s ON s.id = n.site_id
           JOIN users u ON u.id = s.user_id WHERE u.email = ? ORDER BY s.hostname`,
        )
        .all(USERS.status1.email),
    );

  await addSite(page, "OK", hostFor("ok"));
  await expect
    .poll(state)
    .toEqual([{ hostname: hostFor("ok"), last_status: "normal" }]);
  expect((await status(request, url)).body).toBe("okay");

  await saveThresholds(page, 100, 7);
  s = await status(request, url);
  expect(s).toMatchObject({ code: 200, body: "warning" });

  await addSite(page, "Self", hostFor("self"));
  await expect
    .poll(async () => (await status(request, url)).body)
    .toBe("critical");
  s = await status(request, url);
  expect(s.code).toBe(200);
  expect(s.type).toMatch(/^text\/plain/);

  // Disabling the critical site: it no longer counts.
  await page.goto("/sites");
  await page
    .locator("tr", { hasText: hostFor("self") })
    .locator("form.toggle-form button")
    .click();
  expect((await status(request, url)).body).toBe("warning");

  await page.goto("/settings");
  await page.locator("form.status-token-form button").click();
  await expect(page.locator(".flash-success")).toContainText("regenerated");
  const newUrl = (await page.locator(".status-url").innerText()).trim();
  expect(newUrl).not.toBe(url);
  expect((await status(request, url)).code).toBe(404);
  expect((await status(request, newUrl)).body).toBe("warning");
});

test("a disabled user’s token and unknown tokens return 404", async ({
  request,
}) => {
  expect((await request.get(`/status/${"d".repeat(64)}`)).status()).toBe(404);
  expect((await request.get(`/status/${"0".repeat(64)}`)).status()).toBe(404);
  expect((await request.get("/status/not-a-token")).status()).toBe(404);
});

test("cross-tenant: user A’s token reports only user A", async ({
  browser,
  request,
}) => {
  const ctxA = await browser.newContext({ storageState: STORAGE.a });
  const pageA = await ctxA.newPage();
  await pageA.goto("/settings");
  const urlA = (await pageA.locator(".status-url").innerText()).trim();
  // Give user B a critical site state directly.
  withTestDb((db) => {
    const { id } = db
      .prepare("SELECT id FROM users WHERE email = ?")
      .get(USERS.b.email) as {
      id: string;
    };
    db.prepare(
      `INSERT INTO sites (id, user_id, name, hostname, created_at) VALUES ('b-crit', ?, 'B', 'b-crit.example.invalid', '2026-01-01')`,
    ).run(id);
    db.prepare(
      `INSERT INTO notification_state (site_id, last_status, updated_at) VALUES ('b-crit', 'critical', '2026-01-01')`,
    ).run();
  });
  const res = await request.get(urlA);
  expect(await res.text()).not.toBe("critical");
  await ctxA.close();
});

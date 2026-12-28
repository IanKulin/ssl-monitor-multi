import { expect, test, type Page } from "@playwright/test";
import { hostFor } from "../../scripts/make-fixtures.ts";
import { BLACKHOLE_HOST } from "../helpers/tlsFixtures.ts";
import { withTestDb } from "./db.ts";
import { PASSWORD, STORAGE, USERS } from "./fixtures.ts";
import { addSite, login, uniqueHost, withIp } from "./helpers.ts";

test.beforeEach(async ({ context }) => {
  await withIp(context);
});

const rowFor = (page: Page, host: string) =>
  page.locator(`tr[data-hostname="${host}"]`);

async function loginAs(page: Page, email: string) {
  await login(page, email, PASSWORD);
  await expect(page).toHaveURL(/\/results$/);
}

function checkedAt(email: string, host: string): string | null {
  return withTestDb((db) => {
    const r = db
      .prepare(
        `SELECT r.checked_at FROM scan_results r JOIN sites s ON s.id = r.site_id
         JOIN users u ON u.id = s.user_id WHERE u.email = ? AND s.hostname = ?`,
      )
      .get(email, host) as { checked_at: string } | undefined;
    return r?.checked_at ?? null;
  });
}

test("an added site is checked automatically: banner and refresh while checking, then red", async ({
  page,
}) => {
  test.setTimeout(45_000);
  await loginAs(page, USERS.res1.email);
  // The black hole keeps a check running for 10 s so the checking state is observable.
  await addSite(page, "Black hole", BLACKHOLE_HOST);
  await addSite(page, "Short", hostFor("short"));
  await page.goto("/results");
  await expect(page.locator(".checking-banner")).toBeVisible();
  await expect(page.locator('meta[http-equiv="refresh"]')).toHaveCount(1);
  await expect(page.locator("form.scan-form button")).toBeDisabled();

  const short = rowFor(page, hostFor("short"));
  await expect(short).toHaveAttribute("data-colour", "red");
  await expect(short.locator(".days-left")).toHaveText("5");

  // The page refreshes itself until the black hole times out.
  await expect(page.locator(".checking-banner")).toHaveCount(0, {
    timeout: 20_000,
  });
  await expect(page.locator('meta[http-equiv="refresh"]')).toHaveCount(0);
  await expect(rowFor(page, BLACKHOLE_HOST)).toHaveAttribute(
    "data-colour",
    "grey",
  );
  await expect(rowFor(page, BLACKHOLE_HOST).locator(".problem")).toContainText(
    "Timed out",
  );
});

test("a self-signed site shows red with a DEPTH_ZERO_SELF_SIGNED_CERT badge", async ({
  page,
}) => {
  await loginAs(page, USERS.res2.email);
  await addSite(page, "Self", hostFor("self"));
  await page.goto("/results");
  const row = rowFor(page, hostFor("self"));
  await expect(async () => {
    await page.reload();
    await expect(row).toHaveAttribute("data-colour", "red", { timeout: 500 });
  }).toPass({ timeout: 10_000 });
  await expect(row.locator(".badge")).toHaveText("DEPTH_ZERO_SELF_SIGNED_CERT");
});

test("Scan now queues a scan, then cooldown; sites added during cooldown still get checked", async ({
  page,
}) => {
  await loginAs(page, USERS.res3.email);
  await addSite(page, "OK", hostFor("ok"));
  await page.goto("/results");
  await expect(page.locator(".last-scan")).toHaveText(
    "Last full scan: never scanned",
  );
  await page.locator("form.scan-form button").click();
  await expect(page.locator(".flash-success")).toHaveText("Scan queued.");
  await expect(page.locator(".cooldown")).toContainText(
    "Next scan available after",
  );
  await expect(async () => {
    await page.reload();
    await expect(page.locator(".last-scan")).not.toContainText("never", {
      timeout: 500,
    });
  }).toPass({ timeout: 10_000 });

  const csrf = await page
    .locator('form.scan-form input[name="_csrf"]')
    .inputValue();
  const again = await page.request.post("/scan", {
    form: { _csrf: csrf },
    maxRedirects: 0,
  });
  expect(again.status()).toBe(302);
  await page.goto("/results");
  await expect(page.locator(".flash-error")).toContainText(
    "You can scan again after",
  );

  await addSite(page, "Warn", hostFor("warn"));
  await expect(async () => {
    await page.goto("/results");
    await expect(rowFor(page, hostFor("warn"))).toHaveAttribute(
      "data-colour",
      "yellow",
      {
        timeout: 500,
      },
    );
  }).toPass({ timeout: 10_000 });
});

test("re-pointing clears the old result and re-checks; a name-only edit does not", async ({
  page,
}) => {
  test.setTimeout(45_000);
  const email = USERS.res4.email;
  await loginAs(page, email);
  await addSite(page, "Moving", hostFor("ok"));
  await expect.poll(() => checkedAt(email, hostFor("ok"))).not.toBeNull();
  const first = checkedAt(email, hostFor("ok"));

  // Name-only edit: no new check.
  await page.goto("/sites");
  await page
    .locator("tr", { hasText: "Moving" })
    .getByRole("link", { name: "Edit" })
    .click();
  await page
    .locator("form.edit-site-form")
    .getByLabel("Name", { exact: true })
    .fill("Moved");
  await page.locator('form.edit-site-form button[type="submit"]').click();
  await page.waitForTimeout(1000);
  expect(checkedAt(email, hostFor("ok"))).toBe(first);

  // Re-point to the black hole: the old result is gone and the row is pending.
  await page
    .locator("tr", { hasText: "Moved" })
    .getByRole("link", { name: "Edit" })
    .click();
  await page
    .locator("form.edit-site-form")
    .getByLabel("Hostname")
    .fill(BLACKHOLE_HOST);
  await page.locator('form.edit-site-form button[type="submit"]').click();
  await page.goto("/results");
  await expect(rowFor(page, BLACKHOLE_HOST)).toHaveAttribute(
    "data-colour",
    "pending",
  );
  await expect(rowFor(page, BLACKHOLE_HOST)).toContainText(
    "pending first check",
  );
  await expect(page.locator(".checking-banner")).toBeVisible();
  await expect
    .poll(() => checkedAt(email, BLACKHOLE_HOST), { timeout: 15_000 })
    .not.toBeNull();
});

test("cross-tenant: user B’s results do not include user A’s sites", async ({
  browser,
}) => {
  const ctxA = await browser.newContext({ storageState: STORAGE.a });
  await withIp(ctxA);
  const pageA = await ctxA.newPage();
  const host = uniqueHost("a-only");
  await addSite(pageA, "A only", host);
  await pageA.goto("/results");
  await expect(rowFor(pageA, host)).toHaveCount(1);

  const ctxB = await browser.newContext({ storageState: STORAGE.b });
  await withIp(ctxB);
  const pageB = await ctxB.newPage();
  await pageB.goto("/results");
  await expect(pageB.locator("h1")).toHaveText("Results");
  await expect(rowFor(pageB, host)).toHaveCount(0);
  await ctxA.close();
  await ctxB.close();
});

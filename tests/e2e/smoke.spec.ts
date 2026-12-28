import { expect, test } from "@playwright/test";
import { withIp } from "./helpers.ts";

test.beforeEach(async ({ context }) => {
  await withIp(context);
});

test("landing page loads without console errors", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(err.message));
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "certificates",
  );
  await expect(
    page.locator("main").getByRole("link", { name: "Register" }),
  ).toBeVisible();
  await expect(
    page.locator("main").getByRole("link", { name: "Log in" }),
  ).toBeVisible();
  // The stylesheet loaded (immutable, hashed URL).
  const bg = await page.evaluate(
    () => getComputedStyle(document.body).fontFamily,
  );
  expect(bg).toContain("system-ui");
  expect(errors).toEqual([]);
});

test("/health returns 200 with both flags", async ({ request }) => {
  const res = await request.get("/health");
  expect(res.status()).toBe(200);
  expect(await res.json()).toEqual({ app_okay: true, database_okay: true });
});

test("security headers: CSP script-src self, no X-Powered-By", async ({
  request,
}) => {
  const res = await request.get("/");
  expect(res.headers()["content-security-policy"]).toContain(
    "script-src 'self'",
  );
  expect(res.headers()["x-powered-by"]).toBeUndefined();
});

test("stylesheet is served immutable", async ({ request }) => {
  const res = await request.get("/css/style.css?v=x");
  expect(res.headers()["cache-control"]).toContain("immutable");
});

test("unknown route renders the 404 page", async ({ page }) => {
  const res = await page.goto("/no-such-page");
  expect(res?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Not found" })).toBeVisible();
});

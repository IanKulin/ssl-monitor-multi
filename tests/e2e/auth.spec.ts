import { expect, test, type Browser, type Page } from "@playwright/test";
import { POSTMARK_URL } from "./env.ts";
import { withTestDb } from "./db.ts";
import { PASSWORD, STORAGE, USERS } from "./fixtures.ts";
import {
  extractLink,
  hiddenField,
  login,
  startApp,
  uniqueEmail,
  uniqueIp,
  withIp,
} from "./helpers.ts";
import { listEmails, waitForEmail } from "./stubs/postmark.ts";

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

test("login and logout; afterwards /results redirects to /login", async ({
  page,
}) => {
  await login(page, USERS.loginout.email, PASSWORD);
  await expect(page).toHaveURL(/\/results$/);
  await expect(page.getByRole("link", { name: "Sites" })).toBeVisible();
  await page.locator('form.logout-form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/$/);
  await page.goto("/results");
  await expect(page).toHaveURL(/\/login$/);
});

test("wrong password, unknown email and pending email give the identical message", async ({
  page,
}) => {
  const pendingEmail = uniqueEmail("pending");
  withTestDb((db) =>
    db
      .prepare(
        `INSERT INTO pending_registrations (id, email, password_hash, code_hash, link_token_hash, last_sent_at, created_at, expires_at)
         VALUES (?, ?, 'x', 'c', ?, ?, ?, ?)`,
      )
      .run(
        pendingEmail,
        pendingEmail,
        pendingEmail,
        "2026-01-01",
        "2026-01-01",
        "2999-01-01",
      ),
  );
  const texts: string[] = [];
  for (const [email, pw] of [
    [USERS.loginout.email, "wrong-password-x"],
    [uniqueEmail("nobody"), PASSWORD],
    [pendingEmail, PASSWORD],
  ]) {
    await login(page, email, pw);
    await expect(page.locator(".flash-error")).toHaveText(
      "Invalid email or password.",
    );
    await expect(page.locator(".login-hint")).toContainText(
      "Registered recently?",
    );
    texts.push(
      (await page.locator(".flash-error, .login-hint").allInnerTexts()).join(
        "|",
      ),
    );
  }
  expect(new Set(texts).size).toBe(1);
});

test("disabled user: correct password shows disabled, wrong password is generic", async ({
  page,
}) => {
  await login(page, USERS.disabled.email, PASSWORD);
  await expect(page.locator(".flash-error")).toHaveText(
    "This account has been disabled.",
  );
  await login(page, USERS.disabled.email, "not-the-password");
  await expect(page.locator(".flash-error")).toHaveText(
    "Invalid email or password.",
  );
});

test("forgot and reset logs out every other session", async ({
  browser,
  page,
}) => {
  const email = USERS.reset.email;
  const old1 = await newLoggedIn(browser, email);
  const old2 = await newLoggedIn(browser, email);

  await page.goto("/forgot-password");
  await page.locator("form.forgot-form").getByLabel("Email").fill(email);
  await page.locator('form.forgot-form button[type="submit"]').click();
  await expect(
    page.getByText(
      "If an account exists for that email, we've emailed a reset link.",
    ),
  ).toBeVisible();
  const mail = await waitForEmail(POSTMARK_URL, email, (m) =>
    m.Subject.includes("Reset"),
  );
  await page.goto(extractLink(mail.TextBody, "/reset-password"));
  const form = page.locator("form.reset-form");
  await form
    .getByLabel("New password", { exact: true })
    .fill("brand-new-password-1");
  await form.getByLabel("Confirm new password").fill("brand-new-password-1");
  await form.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/\/results$/);
  await expect(page.locator(".flash-success")).toContainText(
    "password has been changed",
  );

  for (const old of [old1, old2]) {
    await old.goto("/results");
    await expect(old).toHaveURL(/\/login$/);
  }
  await waitForEmail(POSTMARK_URL, email, (m) =>
    m.Subject.includes("was changed"),
  );

  const fresh = await newLoggedIn(browser, email, "brand-new-password-1");
  await expect(fresh.getByRole("link", { name: "Account" })).toBeVisible();
});

test("a second reset invalidates the first link; a used link is invalid", async ({
  page,
}) => {
  const email = USERS.reset2.email;
  const request = async () => {
    await page.goto("/forgot-password");
    await page.locator("form.forgot-form").getByLabel("Email").fill(email);
    await page.locator('form.forgot-form button[type="submit"]').click();
    await expect(page.locator(".flash-info")).toBeVisible();
  };
  await request();
  const first = extractLink(
    (
      await waitForEmail(POSTMARK_URL, email, (m) =>
        m.Subject.includes("Reset"),
      )
    ).TextBody,
    "/reset-password",
  );
  await request();
  await expect
    .poll(async () => (await listEmails(POSTMARK_URL, email)).length)
    .toBe(2);
  const second = extractLink(
    (await listEmails(POSTMARK_URL, email))[1].TextBody,
    "/reset-password",
  );

  await page.goto(first);
  await expect(page.locator(".flash-error")).toHaveText(
    "This reset link is invalid or has expired.",
  );

  await page.goto(second);
  const form = page.locator("form.reset-form");
  await form.getByLabel("New password", { exact: true }).fill(PASSWORD);
  await form.getByLabel("Confirm new password").fill(PASSWORD);
  await form.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/\/results$/);
  await page.locator('form.logout-form button[type="submit"]').click();

  await page.goto(second);
  await expect(page.locator(".flash-error")).toHaveText(
    "This reset link is invalid or has expired.",
  );
});

test("an expired reset link is invalid", async ({ page }) => {
  const email = uniqueEmail("expired");
  // Use the reset2 user's row shape directly: create a user and an expired reset.
  const token = "ab".repeat(32);
  const { createHash } = await import("node:crypto");
  withTestDb((db) => {
    db.prepare(
      `INSERT INTO users (id, email, password_hash, created_at, status_token) VALUES (?, ?, 'x', '2026-01-01', ?)`,
    ).run(email, email, email);
    db.prepare(
      "INSERT INTO password_resets (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
    ).run(
      createHash("sha256").update(token).digest("hex"),
      email,
      "2026-01-01",
      "2026-01-01T01:00:00.000Z",
    );
  });
  await page.goto(`/reset-password?token=${token}`);
  await expect(page.locator(".flash-error")).toHaveText(
    "This reset link is invalid or has expired.",
  );
});

test("forgot-password for an unknown email shows the same message and sends nothing", async ({
  page,
}) => {
  const email = uniqueEmail("ghost");
  await page.goto("/forgot-password");
  await page.locator("form.forgot-form").getByLabel("Email").fill(email);
  await page.locator('form.forgot-form button[type="submit"]').click();
  await expect(
    page.getByText(
      "If an account exists for that email, we've emailed a reset link.",
    ),
  ).toBeVisible();
  await page.waitForTimeout(500);
  expect(await listEmails(POSTMARK_URL, email)).toEqual([]);
});

test("disabling or deleting a user in the DB ends their live session", async ({
  browser,
}) => {
  const p1 = await newLoggedIn(browser, USERS.revoke1.email);
  const p2 = await newLoggedIn(browser, USERS.revoke2.email);
  withTestDb((db) => {
    db.prepare("UPDATE users SET disabled_at = ? WHERE email = ?").run(
      new Date().toISOString(),
      USERS.revoke1.email,
    );
    db.prepare("DELETE FROM users WHERE email = ?").run(USERS.revoke2.email);
  });
  for (const p of [p1, p2]) {
    await p.goto("/sites");
    await expect(p).toHaveURL(/\/login$/);
  }
});

test.describe("CSRF", () => {
  test.use({ storageState: STORAGE.a });

  test("POST /account/password without the token is 403", async ({ page }) => {
    await page.goto("/account");
    const res = await page.request.post("/account/password", {
      form: {
        current_password: PASSWORD,
        password: "x".repeat(12),
        password_confirm: "x".repeat(12),
      },
      maxRedirects: 0,
    });
    expect(res.status()).toBe(403);
  });
});

test("POST /login without the cookie-csrf token is 403", async ({
  request,
}) => {
  const res = await request.post("/login", {
    form: { email: USERS.loginout.email, password: PASSWORD },
    maxRedirects: 0,
  });
  expect(res.status()).toBe(403);
});

test("11th failed login from one IP within 15 minutes is 429", async ({
  playwright,
  baseURL,
}) => {
  const ctx = await playwright.request.newContext({
    baseURL,
    extraHTTPHeaders: { "X-Forwarded-For": uniqueIp() },
  });
  const statuses: number[] = [];
  for (let i = 0; i < 11; i++) {
    const token = hiddenField(
      await (await ctx.get("/login")).text(),
      "_csrf_pre",
    );
    const res = await ctx.post("/login", {
      form: {
        _csrf_pre: token,
        email: uniqueEmail("rl"),
        password: "wrong-password",
      },
      maxRedirects: 0,
    });
    statuses.push(res.status());
  }
  expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
  expect(statuses[10]).toBe(429);
  await ctx.dispose();
});

test("session cookie: HttpOnly, SameSite=Lax, Secure by default, ~30 days, rolling", async ({
  playwright,
}) => {
  const email = uniqueEmail("cookie");
  const app = await startApp(
    { SECURE_COOKIE: "true" },
    { users: [{ email, password: PASSWORD }] },
  );
  try {
    const ctx = await playwright.request.newContext({ baseURL: app.baseURL });
    const token = hiddenField(
      await (await ctx.get("/login")).text(),
      "_csrf_pre",
    );
    // The pre-auth cookie is Secure too, so send it by hand over plain HTTP.
    const loginRes = await ctx.post("/login", {
      form: { _csrf_pre: token, email, password: PASSWORD },
      // Secure cookies are only sent over (proxied) HTTPS.
      headers: {
        cookie: `csrf_pre_token=${token}`,
        "X-Forwarded-Proto": "https",
      },
      maxRedirects: 0,
    });
    expect(loginRes.status()).toBe(302);
    const setCookie = loginRes
      .headersArray()
      .filter((h) => h.name.toLowerCase() === "set-cookie")
      .map((h) => h.value)
      .find((v) => v.startsWith("sid="));
    expect(setCookie).toBeDefined();
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");
    expect(setCookie).toContain("Secure");
    const expires = new Date(/Expires=([^;]+)/.exec(setCookie!)![1]).getTime();
    const days = (expires - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThan(30.1);
    await ctx.dispose();
  } finally {
    await app.stop();
  }
});

test("session cookie is refreshed on each request and not Secure with SECURE_COOKIE=false", async ({
  page,
}) => {
  await login(page, USERS.loginout.email, PASSWORD);
  await expect(page).toHaveURL(/\/results$/);
  const res = await page.request.get("/sites");
  const sid = res
    .headersArray()
    .find(
      (h) =>
        h.name.toLowerCase() === "set-cookie" && h.value.startsWith("sid="),
    );
  expect(sid?.value).toBeDefined();
  expect(sid?.value).not.toContain("Secure");
});

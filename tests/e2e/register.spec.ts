import { expect, test, type Page } from "@playwright/test";
import { POSTMARK_URL } from "./env.ts";
import { withTestDb } from "./db.ts";
import { PASSWORD, USERS } from "./fixtures.ts";
import {
  extractCode,
  extractLink,
  hiddenField,
  startApp,
  uniqueEmail,
  uniqueIp,
  withIp,
} from "./helpers.ts";
import { listEmails, waitForEmail } from "./stubs/postmark.ts";

test.beforeEach(async ({ context }) => {
  await withIp(context);
});

async function register(page: Page, email: string, password = PASSWORD) {
  await page.goto("/register");
  const form = page.locator("form.register-form");
  await form.getByLabel("Email").fill(email);
  await form.getByLabel("Password", { exact: true }).fill(password);
  await form.getByLabel("Confirm password").fill(password);
  await form.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/\/verify\?email=/);
}

async function enterCode(page: Page, code: string) {
  const form = page.locator("form.verify-form");
  await form.getByLabel("Code").fill(code);
  await form.locator('button[type="submit"]').click();
}

const isVerification = (m: { Subject: string }) =>
  m.Subject.includes("verification code");

test("register, enter the code from the email, land on /sites with welcome", async ({
  page,
}) => {
  const email = uniqueEmail("reg-code");
  await register(page, email);
  await expect(
    page.getByText("if you already have an account, we've emailed you", {
      exact: false,
    }),
  ).toBeVisible();
  const mail = await waitForEmail(POSTMARK_URL, email, isVerification);
  await enterCode(page, extractCode(mail.TextBody));
  await expect(page).toHaveURL(/\/sites$/);
  await expect(page.locator(".flash-success")).toContainText("Welcome");
});

test("register, open the link, confirm; GET does not consume the token", async ({
  page,
}) => {
  const email = uniqueEmail("reg-link");
  await register(page, email);
  const mail = await waitForEmail(POSTMARK_URL, email, isVerification);
  const link = extractLink(mail.TextBody, "/verify");
  // A link scanner's GET...
  const scan = await page.request.get(link);
  expect(await scan.text()).toContain("Confirm the account for");
  await page.goto(link);
  await expect(page.getByText("Confirm the account for")).toBeVisible();
  await page.locator('form.confirm-form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/sites$/);
  await expect(page.locator(".flash-success")).toContainText("Welcome");
});

test("five wrong codes lock the row; resend after the cooldown sends a working code", async ({
  page,
}) => {
  const email = uniqueEmail("reg-lock");
  await register(page, email);
  const first = await waitForEmail(POSTMARK_URL, email, isVerification);
  const code = extractCode(first.TextBody);
  const oldLink = extractLink(first.TextBody, "/verify");
  const wrong = code === "000000" ? "111111" : "000000";
  for (let i = 0; i < 5; i++) {
    await enterCode(page, wrong);
    await expect(page.locator(".flash-error")).toContainText(
      "invalid or has expired",
    );
  }
  await enterCode(page, code);
  await expect(page.locator(".flash-error")).toContainText(
    "invalid or has expired",
  );

  // Resend within the cooldown sends nothing new.
  await page.locator('form.resend-form button[type="submit"]').click();
  await expect(
    page.getByText("If a registration is pending, we've sent a new code."),
  ).toBeVisible();
  expect((await listEmails(POSTMARK_URL, email)).length).toBe(1);

  // Move past the 60 s cooldown.
  withTestDb((db) =>
    db
      .prepare(
        "UPDATE pending_registrations SET last_sent_at = ? WHERE email = ?",
      )
      .run(new Date(Date.now() - 61_000).toISOString(), email),
  );
  await page.locator('form.resend-form button[type="submit"]').click();
  await expect(
    page.getByText("If a registration is pending, we've sent a new code."),
  ).toBeVisible();
  await expect
    .poll(async () => (await listEmails(POSTMARK_URL, email)).length)
    .toBe(2);
  const second = (await listEmails(POSTMARK_URL, email))[1];
  const newCode = extractCode(second.TextBody);

  // Old link no longer works.
  await page.goto(oldLink);
  await expect(page.locator(".flash-error")).toContainText(
    "invalid or has expired",
  );
  // Old code no longer works (unless it happens to equal the new one).
  await page.goto(`/verify?email=${encodeURIComponent(email)}`);
  if (newCode !== code) {
    await enterCode(page, code);
    await expect(page.locator(".flash-error")).toContainText(
      "invalid or has expired",
    );
  }
  await enterCode(page, newCode);
  await expect(page).toHaveURL(/\/sites$/);
});

test("re-registering replaces the pending row and the second password wins", async ({
  page,
  context,
}) => {
  const email = uniqueEmail("reg-again");
  await register(page, email, "first-password-1");
  const first = await waitForEmail(POSTMARK_URL, email, isVerification);
  await register(page, email, "second-password-2");
  await expect
    .poll(async () => (await listEmails(POSTMARK_URL, email)).length)
    .toBe(2);
  const second = (await listEmails(POSTMARK_URL, email))[1];
  const c1 = extractCode(first.TextBody);
  const c2 = extractCode(second.TextBody);
  if (c1 !== c2) {
    await enterCode(page, c1);
    await expect(page.locator(".flash-error")).toBeVisible();
  }
  await enterCode(page, c2);
  await expect(page).toHaveURL(/\/sites$/);

  // The second password is the account password.
  const hash = withTestDb(
    (db) =>
      (
        db
          .prepare("SELECT password_hash FROM users WHERE email = ?")
          .get(email) as {
          password_hash: string;
        }
      ).password_hash,
  );
  const bcrypt = (await import("bcryptjs")).default;
  expect(await bcrypt.compare("second-password-2", hash)).toBe(true);
  expect(await bcrypt.compare("first-password-1", hash)).toBe(false);
  await context.clearCookies();
});

test('registering an existing email looks identical and sends the "exists" email', async ({
  page,
}) => {
  const newEmail = uniqueEmail("reg-new");
  await register(page, newEmail);
  const newText = await page.locator("main").innerText();

  await register(page, USERS.a.email, "some-other-password");
  const existingText = await page.locator("main").innerText();
  expect(existingText.replace(USERS.a.email, "X")).toBe(
    newText.replace(newEmail, "X"),
  );

  const mail = await waitForEmail(POSTMARK_URL, USERS.a.email, (m) =>
    m.Subject.includes("already have"),
  );
  expect(mail.TextBody).toContain("/forgot-password");
  expect(mail.TextBody).not.toMatch(/verification code/);
});

test("the DB holds only hashes of the code and link token", async ({
  page,
}) => {
  const email = uniqueEmail("reg-hash");
  await register(page, email);
  const mail = await waitForEmail(POSTMARK_URL, email, isVerification);
  const code = extractCode(mail.TextBody);
  const token = extractLink(mail.TextBody, "/verify").split("token=")[1];
  const row = withTestDb((db) =>
    db
      .prepare("SELECT * FROM pending_registrations WHERE email = ?")
      .get(email),
  ) as Record<string, unknown>;
  const values = Object.values(row).map(String);
  expect(values).not.toContain(code);
  expect(values).not.toContain(token);
  expect(row.code_hash).toMatch(/^[0-9a-f]{64}$/);
  expect(row.link_token_hash).toMatch(/^[0-9a-f]{64}$/);
});

test("logged-in users visiting /register or /verify go to /results", async ({
  page,
}) => {
  const email = uniqueEmail("reg-redirect");
  await register(page, email);
  const mail = await waitForEmail(POSTMARK_URL, email, isVerification);
  await enterCode(page, extractCode(mail.TextBody));
  await expect(page).toHaveURL(/\/sites$/);
  await page.goto("/register");
  await expect(page).toHaveURL(/\/results$/);
  await page.goto("/verify");
  await expect(page).toHaveURL(/\/results$/);
});

test.describe("rate limits", () => {
  test("6th POST /register from one IP in an hour is 429", async ({
    playwright,
    baseURL,
  }) => {
    const ctx = await playwright.request.newContext({
      baseURL,
      extraHTTPHeaders: { "X-Forwarded-For": uniqueIp() },
    });
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const token = hiddenField(
        await (await ctx.get("/register")).text(),
        "_csrf_pre",
      );
      const res = await ctx.post("/register", {
        form: {
          _csrf_pre: token,
          email: uniqueEmail("rl-ip"),
          password: PASSWORD,
          password_confirm: PASSWORD,
        },
        maxRedirects: 0,
      });
      statuses.push(res.status());
    }
    expect(statuses).toEqual([302, 302, 302, 302, 302, 429]);
    await ctx.dispose();
  });

  test("4th POST /register for one email from different IPs is 429", async ({
    playwright,
    baseURL,
  }) => {
    const email = uniqueEmail("rl-email");
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) {
      const ctx = await playwright.request.newContext({
        baseURL,
        extraHTTPHeaders: { "X-Forwarded-For": uniqueIp() },
      });
      const token = hiddenField(
        await (await ctx.get("/register")).text(),
        "_csrf_pre",
      );
      const res = await ctx.post("/register", {
        form: {
          _csrf_pre: token,
          email: `  ${email.toUpperCase()} `,
          password: PASSWORD,
          password_confirm: PASSWORD,
        },
        maxRedirects: 0,
      });
      statuses.push(res.status());
      await ctx.dispose();
    }
    expect(statuses).toEqual([302, 302, 302, 429]);
  });
});

test("POST /register without the cookie-csrf token is rejected", async ({
  request,
}) => {
  const res = await request.post("/register", {
    form: {
      email: uniqueEmail("nocsrf"),
      password: PASSWORD,
      password_confirm: PASSWORD,
    },
    maxRedirects: 0,
  });
  expect(res.status()).toBe(403);
});

test("REGISTRATION_OPEN=false: 404 and no link, but a pending registration still verifies", async ({
  page,
}) => {
  const email = uniqueEmail("closed");
  const app = await startApp(
    { REGISTRATION_OPEN: "false" },
    { pending: [{ email, password: PASSWORD, code: "424242" }] },
  );
  try {
    expect((await page.request.get(`${app.baseURL}/register`)).status()).toBe(
      404,
    );
    await page.goto(`${app.baseURL}/`);
    await expect(page.getByRole("link", { name: "Register" })).toHaveCount(0);
    await page.goto(`${app.baseURL}/verify?email=${encodeURIComponent(email)}`);
    await enterCode(page, "424242");
    await expect(page).toHaveURL(/\/sites$/);
  } finally {
    await app.stop();
  }
});

import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import path from "node:path";
import type { BrowserContext } from "@playwright/test";
import { spawnApp, stopPid } from "./appProcess.ts";
import { TEST_DATA_DIR, testEnv } from "./env.ts";
import { seedDb, type SeedFixtures } from "./seed.ts";

// A random address in 10.0.0.0/8, unique enough per spec.
export function uniqueIp(): string {
  const b = randomBytes(3);
  return `10.${b[0]}.${b[1]}.${b[2] || 1}`;
}

// Per-spec X-Forwarded-For so each spec gets its own rate-limit budget
// (the test app runs with TRUST_PROXY=true).
export async function withIp(
  context: BrowserContext,
  ip = uniqueIp(),
): Promise<string> {
  await context.setExtraHTTPHeaders({ "X-Forwarded-For": ip });
  return ip;
}

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

// Starts an extra app instance with its own port and DB_DIR (for boot-env
// dependent behaviour). The child is registered for global teardown too.
export async function startApp(
  envOverrides: Record<string, string> = {},
  seed?: SeedFixtures,
): Promise<{ baseURL: string; dbDir: string; stop: () => Promise<void> }> {
  const port = await freePort();
  const name = `app-${port}-${randomBytes(3).toString("hex")}`;
  const dbDir = path.join(TEST_DATA_DIR, name);
  if (seed) seedDb(dbDir, seed);
  const { pid, baseURL } = await spawnApp(
    name,
    testEnv(port, dbDir, envOverrides),
  );
  return { baseURL, dbDir, stop: () => stopPid(pid) };
}

export function uniqueEmail(prefix = "user"): string {
  return `${prefix}-${randomBytes(4).toString("hex")}@example.test`;
}

export function extractCode(text: string): string {
  const m = /verification code is: (\d{6})/.exec(text);
  if (!m) throw new Error("No code in email");
  return m[1];
}

export function extractLink(text: string, pathPrefix: string): string {
  const m = new RegExp(
    `(https?://\\S+${pathPrefix.replace(/[?/]/g, "\\$&")}\\?token=[0-9a-f]+)`,
  ).exec(text);
  if (!m) throw new Error(`No ${pathPrefix} link in email`);
  return m[1];
}

// Pulls a hidden CSRF field out of a rendered page.
export function hiddenField(html: string, name: string): string {
  const m = new RegExp(`name="${name}" value="([^"]*)"`).exec(html);
  if (!m) throw new Error(`No ${name} field`);
  return m[1];
}

export async function login(
  page: import("@playwright/test").Page,
  email: string,
  password: string,
  baseURL = "",
): Promise<void> {
  await page.goto(`${baseURL}/login`);
  const form = page.locator("form.login-form");
  await form.getByLabel("Email").fill(email);
  await form.getByLabel("Password").fill(password);
  await form.locator('button[type="submit"]').click();
}

// A hostname that passes §9.1 but never resolves (RFC 6761 .invalid).
export function uniqueHost(prefix = "site"): string {
  return `${prefix}-${randomBytes(4).toString("hex")}.example.invalid`;
}

export async function addSite(
  page: import("@playwright/test").Page,
  name: string,
  hostname: string,
): Promise<void> {
  await page.goto("/sites");
  const form = page.locator("form.add-site-form");
  await form.getByLabel("Name", { exact: true }).fill(name);
  await form.getByLabel("Hostname").fill(hostname);
  await form.locator('button[type="submit"]').click();
}

export async function saveEmailSettings(
  page: import("@playwright/test").Page,
  o: {
    token?: string;
    from?: string;
    warning?: boolean;
    critical?: boolean;
    remove?: boolean;
  },
): Promise<void> {
  await page.goto("/settings");
  const f = page.locator("form.email-form");
  if (o.token !== undefined)
    await f.locator('input[name="postmark_token"]').fill(o.token);
  if (o.from !== undefined)
    await f.locator('input[name="postmark_from"]').fill(o.from);
  for (const [name, val] of [
    ["email_on_warning", o.warning],
    ["email_on_critical", o.critical],
  ] as const) {
    const box = f.locator(`input[name="${name}"]`);
    if (val !== undefined && (await box.isEnabled())) await box.setChecked(val);
  }
  if (o.remove) await f.locator('input[name="remove_token"]').check();
  await f.locator('button[type="submit"]').click();
}

export async function saveNtfySettings(
  page: import("@playwright/test").Page,
  o: { url?: string; warning?: boolean; critical?: boolean; remove?: boolean },
): Promise<void> {
  await page.goto("/settings");
  const f = page.locator("form.ntfy-form");
  if (o.url !== undefined)
    await f.locator('input[name="ntfy_url"]').fill(o.url);
  for (const [name, val] of [
    ["ntfy_on_warning", o.warning],
    ["ntfy_on_critical", o.critical],
  ] as const) {
    const box = f.locator(`input[name="${name}"]`);
    if (val !== undefined && (await box.isEnabled())) await box.setChecked(val);
  }
  if (o.remove) await f.locator('input[name="remove_ntfy"]').check();
  await f.locator('button[type="submit"]').click();
}

export async function saveThresholds(
  page: import("@playwright/test").Page,
  warning: number,
  critical: number,
): Promise<void> {
  await page.goto("/settings");
  const f = page.locator("form.thresholds-form");
  await f.locator('input[name="warning_days"]').fill(String(warning));
  await f.locator('input[name="critical_days"]').fill(String(critical));
  await f.locator('button[type="submit"]').click();
}

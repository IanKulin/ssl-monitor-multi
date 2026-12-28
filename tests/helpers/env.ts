// A complete, valid env for tests. Override individual keys as needed.
export const VALID_ENV: Record<string, string> = {
  TRUST_PROXY: "1",
  SESSION_SECRET: "s".repeat(32),
  COOKIE_SECRET: "c".repeat(32),
  CSRF_SECRET: "x".repeat(32),
  ENCRYPTION_KEY: "ab".repeat(32),
  APP_BASE_URL: "https://sslmonitor.example.com",
  SYSTEM_POSTMARK_TOKEN: "system-token",
  SYSTEM_POSTMARK_FROM: "noreply@example.com",
};

export function env(
  overrides: Record<string, string | undefined> = {},
): NodeJS.ProcessEnv {
  const e: Record<string, string | undefined> = { ...VALID_ENV, ...overrides };
  for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k];
  return e as NodeJS.ProcessEnv;
}

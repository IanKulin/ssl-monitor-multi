import path from "node:path";

export const ROOT = path.resolve(import.meta.dirname, "..", "..");
export const TEST_DATA_DIR = path.join(ROOT, "data", "test");
export const PID_FILE = path.join(TEST_DATA_DIR, "pids.txt");
export const LOG_DIR = path.join(TEST_DATA_DIR, "logs");
export const STATE_FILE = path.join(TEST_DATA_DIR, "state.json");

export const APP_PORT = 3100;
export const BASE_URL = `http://127.0.0.1:${APP_PORT}`;
export const POSTMARK_PORT = 3101;
export const POSTMARK_URL = `http://127.0.0.1:${POSTMARK_PORT}`;
export const NTFY_CONTROL_PORT = 3102;
export const NTFY_HTTPS_PORT = 3103;
export const NTFY_HOST = "ntfy.test-fixture.example";
export const NTFY_BASE = `https://${NTFY_HOST}:${NTFY_HTTPS_PORT}`;
export const NTFY_CONTROL_URL = `http://127.0.0.1:${NTFY_CONTROL_PORT}`;

// Fixed, test-only secrets.
export const TEST_SECRETS = {
  SESSION_SECRET: "test-session-secret-0123456789abcdef",
  COOKIE_SECRET: "test-cookie-secret-0123456789abcdefg",
  CSRF_SECRET: "test-csrf-secret-0123456789abcdefghi",
  ENCRYPTION_KEY: "0123456789abcdef".repeat(4),
  SYSTEM_POSTMARK_TOKEN: "system-postmark-test-token",
};

export function testEnv(
  port: number,
  dbDir: string,
  overrides: Record<string, string> = {},
): Record<string, string> {
  const base: Record<string, string> = {
    PATH: process.env.PATH ?? "",
    HOME: process.env.HOME ?? "",
    NODE_ENV: "test",
    PORT: String(port),
    DB_DIR: dbDir,
    TRUST_PROXY: "true",
    SECURE_COOKIE: "false",
    ALLOW_PRIVATE_TARGETS: "true",
    APP_BASE_URL: `http://127.0.0.1:${port}`,
    SYSTEM_POSTMARK_FROM: "noreply@sslmonitor.test",
    ADMIN_EMAILS: "admin@example.test",
    ...TEST_SECRETS,
  };
  // Values written by globalSetup (stub URLs, fixture map, CA path).
  for (const k of [
    "POSTMARK_API_URL",
    "TEST_HOST_MAP",
    "NODE_EXTRA_CA_CERTS",
  ]) {
    if (process.env[k]) base[k] = process.env[k]!;
  }
  return { ...base, ...overrides };
}

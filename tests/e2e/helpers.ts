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

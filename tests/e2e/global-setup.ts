import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { spawnApp } from "./appProcess.ts";
import {
  APP_PORT,
  POSTMARK_PORT,
  NTFY_CONTROL_PORT,
  NTFY_HOST,
  NTFY_HTTPS_PORT,
  ROOT,
  STATE_FILE,
  TEST_DATA_DIR,
  testEnv,
} from "./env.ts";
import { startPostmarkStub } from "./stubs/postmark.ts";
import { startTlsFixtures } from "../helpers/tlsFixtures.ts";
import { startNtfyStub } from "./stubs/ntfy.ts";
import { MAIN_SEED } from "./fixtures.ts";
import { seedDb } from "./seed.ts";

export default async function globalSetup(): Promise<void> {
  // 1. wipe data/test/
  rmSync(TEST_DATA_DIR, { recursive: true, force: true });
  mkdirSync(TEST_DATA_DIR, { recursive: true });

  // 2. start stub servers. They live in this (runner) process until it exits.
  const postmark = await startPostmarkStub(POSTMARK_PORT);
  process.env.POSTMARK_API_URL = postmark.url;
  const tlsFixtures = await startTlsFixtures(
    path.join(ROOT, "tests", "fixtures", "tls"),
  );
  const ntfy = await startNtfyStub(
    tlsFixtures.dir,
    NTFY_HTTPS_PORT,
    NTFY_CONTROL_PORT,
  );
  // Teardown runs in this same process and checks the logs against what the stubs captured.
  (globalThis as { __stubs?: unknown }).__stubs = { postmark, ntfy };
  process.env.TEST_HOST_MAP = JSON.stringify({
    ...tlsFixtures.hostMap,
    [NTFY_HOST]: `127.0.0.1:${NTFY_HTTPS_PORT}`,
  });
  process.env.NODE_EXTRA_CA_CERTS = tlsFixtures.caPath;

  // 3. seed
  const dbDir = path.join(TEST_DATA_DIR, "main");
  seedDb(dbDir, MAIN_SEED);

  // 4./5. spawn the app and wait for /health
  const { pid } = await spawnApp("main", testEnv(APP_PORT, dbDir));
  writeFileSync(STATE_FILE, JSON.stringify({ mainPid: pid }));
}

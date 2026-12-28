import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { spawnApp } from "./appProcess.ts";
import {
  APP_PORT,
  POSTMARK_PORT,
  ROOT,
  STATE_FILE,
  TEST_DATA_DIR,
  testEnv,
} from "./env.ts";
import { startPostmarkStub } from "./stubs/postmark.ts";
import { startTlsFixtures } from "../helpers/tlsFixtures.ts";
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
  process.env.TEST_HOST_MAP = JSON.stringify(tlsFixtures.hostMap);
  process.env.NODE_EXTRA_CA_CERTS = tlsFixtures.caPath;

  // 3. seed
  const dbDir = path.join(TEST_DATA_DIR, "main");
  seedDb(dbDir, MAIN_SEED);

  // 4./5. spawn the app and wait for /health
  const { pid } = await spawnApp("main", testEnv(APP_PORT, dbDir));
  writeFileSync(STATE_FILE, JSON.stringify({ mainPid: pid }));
}

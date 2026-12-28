import { after, beforeEach } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { closeDbs, openDbs } from "../../src/db.ts";
import { dbInsertUser } from "../../src/db/users.ts";
import { generateId, randomToken } from "../../src/crypto.ts";

// Gives each test a fresh temporary DB_DIR. Returns a getter for the current dir.
export function useTempDb(): () => string {
  let dir = "";
  beforeEach(() => {
    closeDbs();
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = mkdtempSync(path.join(tmpdir(), "sslmon-"));
    openDbs(dir);
  });
  after(() => {
    closeDbs();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });
  return () => dir;
}

export function makeUser(
  email = `${generateId()}@example.com`,
  now = new Date().toISOString(),
) {
  const id = generateId();
  dbInsertUser({
    id,
    email,
    passwordHash: "x",
    statusToken: randomToken(),
    now,
  });
  return id;
}

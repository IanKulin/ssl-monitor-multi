import path from "node:path";
import type { SeedFixtures, SeedUser } from "./seed.ts";
import { TEST_DATA_DIR } from "./env.ts";

// Seeded accounts shared by the E2E suite. Each spec that changes an account
// gets its own so specs stay independent.
export const PASSWORD = "correct-horse-battery";

const u = (local: string, extra: Partial<SeedUser> = {}): SeedUser => ({
  email: `${local}@example.test`,
  password: PASSWORD,
  ...extra,
});

export const USERS = {
  a: u("user-a"),
  b: u("user-b"),
  admin: u("admin"),
  loginout: u("loginout"),
  disabled: u("disabled", { disabled: true }),
  reset: u("reset"),
  reset2: u("reset2"),
  change: u("change"),
  deleteme: u("deleteme"),
  revoke1: u("revoke1"),
  revoke2: u("revoke2"),
  limited: u("limited", { maxSites: 2 }),
  res1: u("res1"),
  res2: u("res2"),
  res3: u("res3"),
  res4: u("res4"),
  alert1: u("alert1"),
  alert2: u("alert2"),
  set1: u("set1"),
  set2: u("set2"),
  set3: u("set3"),
  status1: u("status1"),
  adminC1: u("admin-c1", { statusToken: "c".repeat(64) }),
  adminC2: u("admin-c2"),
  adminC3: u("admin-c3"),
  statusOff: u("status-off", { disabled: true, statusToken: "d".repeat(64) }),
};

export const MAIN_SEED: SeedFixtures = {
  users: Object.values(USERS),
};

// storageState files written by the setup project.
export const STORAGE = {
  a: path.join(TEST_DATA_DIR, "storage", "user-a.json"),
  b: path.join(TEST_DATA_DIR, "storage", "user-b.json"),
  admin: path.join(TEST_DATA_DIR, "storage", "admin.json"),
};

import type { SeedFixtures } from "./seed.ts";

// Seeded accounts shared by the E2E suite. Each spec that changes an account
// gets its own so specs stay independent.
export const PASSWORD = "correct-horse-battery";

export const USERS = {
  a: { email: "user-a@example.test", password: PASSWORD },
  b: { email: "user-b@example.test", password: PASSWORD },
  admin: { email: "admin@example.test", password: PASSWORD },
};

export const MAIN_SEED: SeedFixtures = {
  users: [USERS.a, USERS.b, USERS.admin],
};

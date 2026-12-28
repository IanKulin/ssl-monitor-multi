import { expect, test as setup } from "@playwright/test";
import { STORAGE, USERS } from "./fixtures.ts";
import { login, withIp } from "./helpers.ts";

for (const key of ["a", "b", "admin"] as const) {
  setup(`log in ${key}`, async ({ page, context }) => {
    await withIp(context);
    await login(page, USERS[key].email, USERS[key].password);
    await expect(page).toHaveURL(/\/results$/);
    await context.storageState({ path: STORAGE[key] });
  });
}

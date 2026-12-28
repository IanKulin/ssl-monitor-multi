import { expect, test } from "@playwright/test";
import { startApp, uniqueIp } from "./helpers.ts";
import { BASE_URL } from "./env.ts";

test("startApp boots a second instance with its own port and DB_DIR", async ({
  request,
}) => {
  const extra = await startApp({});
  try {
    expect(extra.baseURL).not.toBe(BASE_URL);
    expect((await request.get(`${extra.baseURL}/health`)).status()).toBe(200);
    expect((await request.get(`${BASE_URL}/health`)).status()).toBe(200);
  } finally {
    await extra.stop();
  }
});

test("different X-Forwarded-For values get separate rate-limit budgets", async ({
  playwright,
}) => {
  const extra = await startApp({});
  try {
    const ipA = await playwright.request.newContext({
      extraHTTPHeaders: { "X-Forwarded-For": uniqueIp() },
    });
    const ipB = await playwright.request.newContext({
      extraHTTPHeaders: { "X-Forwarded-For": uniqueIp() },
    });
    // /health allows 60 per minute per IP.
    for (let i = 0; i < 60; i++) {
      expect((await ipA.get(`${extra.baseURL}/health`)).status()).toBe(200);
    }
    expect((await ipA.get(`${extra.baseURL}/health`)).status()).toBe(429);
    expect((await ipB.get(`${extra.baseURL}/health`)).status()).toBe(200);
    await ipA.dispose();
    await ipB.dispose();
  } finally {
    await extra.stop();
  }
});

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { sortResults, statusColour } from "../../src/scan/results.ts";
import { computeStatus } from "../../src/notify/status.ts";
import type { SiteWithResult } from "../../src/db/types.ts";

const base: SiteWithResult = {
  id: "x",
  name: "x",
  hostname: "x.example.com",
  enabled: 1,
  checked_at: "2026-06-01T00:00:00.000Z",
  expiry_date: "2026-07-01T00:00:00.000Z",
  days_left: 30,
  key_type: "RSA 2048",
  chain_valid: 1,
  chain_error: null,
  error: null,
};
const row = (o: Partial<SiteWithResult>): SiteWithResult => ({ ...base, ...o });
const T30 = { warning_days: 30, critical_days: 7 };
const T60 = { warning_days: 60, critical_days: 14 };

describe("statusColour (ported from results_test.go)", () => {
  const cases: [string, number, string][] = [
    ["below critical", 5, "red"],
    ["exactly at critical", 7, "yellow"],
    ["between", 15, "yellow"],
    ["exactly at warning", 30, "green"],
    ["above warning", 45, "green"],
    ["zero days", 0, "red"],
    ["negative days", -5, "red"],
  ];
  for (const [name, days, colour] of cases) {
    test(`${name} (${days})`, () =>
      assert.equal(statusColour(row({ days_left: days }), T30), colour));
  }
  test("different thresholds", () => {
    assert.equal(statusColour(row({ days_left: 10 }), T60), "red");
    assert.equal(statusColour(row({ days_left: 45 }), T60), "yellow");
    assert.equal(statusColour(row({ days_left: 90 }), T60), "green");
  });
  test("error is grey, invalid chain is red, no result is pending", () => {
    assert.equal(
      statusColour(row({ error: "Connection refused", days_left: null }), T30),
      "grey",
    );
    assert.equal(
      statusColour(row({ chain_valid: 0, days_left: 300 }), T30),
      "red",
    );
    assert.equal(
      statusColour(row({ checked_at: null, days_left: null }), T30),
      "pending",
    );
  });
});

test("computeStatus mirrors the colours", () => {
  assert.equal(
    computeStatus({ days_left: 6, chain_valid: 1 }, T30),
    "critical",
  );
  assert.equal(
    computeStatus({ days_left: 29, chain_valid: 1 }, T30),
    "warning",
  );
  assert.equal(
    computeStatus({ days_left: 300, chain_valid: 0 }, T30),
    "critical",
  );
});

test("sort order: errors by name, invalid chains by days, rest by days, pending last", () => {
  const rows = [
    row({ id: "p2", name: "Zed pending", checked_at: null, days_left: null }),
    row({ id: "ok90", name: "A ok", days_left: 90 }),
    row({ id: "eB", name: "beta err", error: "x", days_left: null }),
    row({ id: "chain50", name: "chain", chain_valid: 0, days_left: 50 }),
    row({ id: "ok5", name: "B soon", days_left: 5 }),
    row({ id: "eA", name: "Alpha err", error: "x", days_left: null }),
    row({ id: "chain-3", name: "expired", chain_valid: 0, days_left: -3 }),
    row({ id: "p1", name: "Apple pending", checked_at: null, days_left: null }),
    row({ id: "ok20", name: "C", days_left: 20 }),
  ];
  assert.deepEqual(
    sortResults(rows).map((r) => r.id),
    ["eA", "eB", "chain-3", "chain50", "ok5", "ok20", "ok90", "p1", "p2"],
  );
});

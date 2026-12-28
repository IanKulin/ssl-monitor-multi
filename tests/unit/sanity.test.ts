import { test } from "node:test";
import assert from "node:assert/strict";

test("sanity: the unit test runner picks up .ts files", () => {
  assert.equal(1 + 1, 2);
});

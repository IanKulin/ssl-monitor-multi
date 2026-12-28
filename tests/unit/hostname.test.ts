import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  HOSTNAME_ERRORS as E,
  normaliseHostname,
} from "../../src/scan/hostname.ts";

describe("accepted", () => {
  const cases: [string, string][] = [
    ["HTTPS://Example.COM/path?q#f", "example.com"],
    ["http://example.com", "example.com"],
    ["  example.com  ", "example.com"],
    ["example.com.", "example.com"],
    ["bücher.de", "xn--bcher-kva.de"],
    ["sub.domain-with-dash.co.uk", "sub.domain-with-dash.co.uk"],
    ["example.com?x=1", "example.com"],
    ["example.com#frag", "example.com"],
    [`${"a".repeat(63)}.com`, `${"a".repeat(63)}.com`],
  ];
  for (const [input, expected] of cases) {
    test(`${input} → ${expected}`, () => {
      assert.deepEqual(normaliseHostname(input), {
        ok: true,
        hostname: expected,
      });
    });
  }
});

describe("rejected", () => {
  const long =
    Array.from({ length: 5 }, () => "a".repeat(60)).join(".") + ".com"; // 308 chars
  const cases: [string, string][] = [
    ["1.2.3.4", E.ip],
    ["[::1]", E.ip],
    ["[2001:db8::1]:443", E.ip],
    ["::1", E.ip],
    ["1.2.3.4:443", E.ip],
    ["https://1.2.3.4/x", E.ip],
    ["1.2.3", E.ip],
    ["example.com:8443", E.port],
    ["example.com:443", E.port],
    ["localhost", E.local],
    ["LOCALHOST.", E.local],
    ["foo.local", E.local],
    ["x.internal", E.local],
    ["a.localhost", E.local],
    ["h.home.arpa", E.local],
    ["nodot", E.invalid],
    ["-bad.com", E.invalid],
    ["bad-.com", E.invalid],
    [`${"a".repeat(64)}.com`, E.invalid],
    [long, E.invalid],
    ["example.123", E.invalid],
    ["exa mple.com", E.invalid],
    ["under_score.com", E.invalid],
    ["a..b.com", E.invalid],
    ["", E.empty],
    ["   ", E.empty],
    ["https://", E.empty],
  ];
  for (const [input, error] of cases) {
    test(`${JSON.stringify(input.slice(0, 40))} → ${error}`, () => {
      assert.deepEqual(normaliseHostname(input), { ok: false, error });
    });
  }
});

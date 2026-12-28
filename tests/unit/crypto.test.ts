import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  decrypt,
  encrypt,
  generateId,
  randomCode,
  randomToken,
  safeEqualHex,
  sha256Hex,
} from "../../src/crypto.ts";

const KEY = Buffer.alloc(32, 7);
const OTHER_KEY = Buffer.alloc(32, 8);

function flipHexChar(hex: string, i: number): string {
  const c = hex[i] === "0" ? "1" : "0";
  return hex.slice(0, i) + c + hex.slice(i + 1);
}

describe("encryption", () => {
  test("round-trips", () => {
    assert.equal(decrypt(encrypt("pm-token-é🚨", KEY), KEY), "pm-token-é🚨");
  });

  test("two encryptions of the same value differ", () => {
    assert.notEqual(encrypt("same", KEY), encrypt("same", KEY));
  });

  test("a changed ciphertext byte makes decrypt throw", () => {
    const [iv, tag, ct] = encrypt("secret value", KEY).split(":");
    assert.throws(() => decrypt(`${iv}:${tag}:${flipHexChar(ct, 0)}`, KEY));
  });

  test("a changed tag byte makes decrypt throw", () => {
    const [iv, tag, ct] = encrypt("secret value", KEY).split(":");
    assert.throws(() => decrypt(`${iv}:${flipHexChar(tag, 3)}:${ct}`, KEY));
  });

  test("a wrong key makes decrypt throw", () => {
    assert.throws(() => decrypt(encrypt("secret value", KEY), OTHER_KEY));
  });

  test("malformed input throws", () => {
    assert.throws(() => decrypt("nope", KEY));
  });
});

describe("tokens", () => {
  test("generateId is time-prefixed hex and unique", () => {
    const a = generateId();
    const b = generateId();
    assert.match(a, /^[0-9a-f]+$/);
    assert.notEqual(a, b);
  });

  test("randomToken is 32 bytes of hex", () => {
    assert.match(randomToken(), /^[0-9a-f]{64}$/);
  });

  test("randomCode zero-pads to 6 digits", () => {
    assert.equal(
      randomCode(() => 42),
      "000042",
    );
    assert.equal(
      randomCode(() => 0),
      "000000",
    );
    assert.equal(
      randomCode(() => 999_999),
      "999999",
    );
    for (let i = 0; i < 200; i++) assert.match(randomCode(), /^\d{6}$/);
  });

  test("sha256Hex", () => {
    assert.equal(
      sha256Hex("abc"),
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  test("safeEqualHex", () => {
    assert.equal(safeEqualHex("abcd", "abcd"), true);
    assert.equal(safeEqualHex("abcd", "abce"), false);
    assert.equal(safeEqualHex("abcd", "abcdef"), false);
    assert.equal(safeEqualHex("", "a"), false);
  });
});

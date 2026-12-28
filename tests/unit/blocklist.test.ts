import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  DestinationNotAllowed,
  isBlockedAddress,
  resolveVetted,
  safeLookup,
} from "../../src/scan/safeConnect.ts";

describe("blocked addresses", () => {
  const blocked = [
    "127.0.0.1",
    "127.255.0.9",
    "0.0.0.0",
    "10.0.0.1",
    "10.255.255.255",
    "172.16.0.1",
    "172.31.255.254",
    "192.168.1.1",
    "100.64.0.1",
    "100.127.255.255",
    "169.254.169.254",
    "224.0.0.1",
    "239.255.255.250",
    "255.255.255.255",
    "192.0.2.10",
    "198.18.0.1",
    "198.19.255.255",
    "198.51.100.1",
    "203.0.113.5",
    "::1",
    "::",
    "fc00::1",
    "fd12::1",
    "fe80::1",
    "ff02::1",
    "2001:db8::1",
    "::ffff:10.0.0.1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::ffff:169.254.169.254",
    "64:ff9b::a00:1",
    "2002:a00:1::1",
    "not-an-ip",
  ];
  for (const ip of blocked) {
    test(ip, () => assert.equal(isBlockedAddress(ip), true));
  }
});

describe("allowed addresses", () => {
  for (const ip of [
    "1.1.1.1",
    "8.8.8.8",
    "172.32.0.1",
    "100.128.0.1",
    "2606:4700:4700::1111",
    "::ffff:1.1.1.1",
    "64:ff9b::808:808",
  ]) {
    test(ip, () => assert.equal(isBlockedAddress(ip), false));
  }
});

describe("resolveVetted", () => {
  const opts = (addrs: { address: string; family: number }[], extra = {}) => {
    let calls = 0;
    return {
      o: {
        allowPrivateTargets: false,
        testHostMap: new Map(),
        lookup: async () => {
          calls++;
          return addrs;
        },
        ...extra,
      },
      calls: () => calls,
    };
  };

  test("rejects when any address is private", async () => {
    const { o } = opts([
      { address: "93.184.216.34", family: 4 },
      { address: "10.0.0.5", family: 4 },
    ]);
    await assert.rejects(
      resolveVetted("mixed.example.com", o),
      DestinationNotAllowed,
    );
  });

  test("returns the first address when all are public", async () => {
    const { o } = opts([
      { address: "93.184.216.34", family: 4 },
      { address: "2606:4700::1", family: 6 },
    ]);
    assert.deepEqual(await resolveVetted("ok.example.com", o), {
      address: "93.184.216.34",
      family: 4,
    });
  });

  test("allowPrivateTargets bypasses the range check", async () => {
    const { o } = opts([{ address: "127.0.0.1", family: 4 }], {
      allowPrivateTargets: true,
    });
    assert.equal(
      (await resolveVetted("local.example.com", o)).address,
      "127.0.0.1",
    );
  });

  test("TEST_HOST_MAP resolves without calling lookup", async () => {
    const { o, calls } = opts([], {
      allowPrivateTargets: true,
      testHostMap: new Map([
        ["short.test-fixture.example", { ip: "127.0.0.1", port: 8443 }],
      ]),
    });
    assert.deepEqual(await resolveVetted("short.test-fixture.example", o), {
      address: "127.0.0.1",
      family: 4,
      port: 8443,
    });
    assert.equal(calls(), 0);
  });

  test("a mapped IP still goes through the range check", async () => {
    const { o } = opts([], {
      testHostMap: new Map([
        ["short.test-fixture.example", { ip: "127.0.0.1", port: 8443 }],
      ]),
    });
    await assert.rejects(
      resolveVetted("short.test-fixture.example", o),
      DestinationNotAllowed,
    );
  });

  test("with an empty map the same hostname goes through DNS", async () => {
    const { o, calls } = opts([{ address: "1.1.1.1", family: 4 }]);
    assert.equal(
      (await resolveVetted("short.test-fixture.example", o)).address,
      "1.1.1.1",
    );
    assert.equal(calls(), 1);
  });

  test("safeLookup reports blocked destinations as errors", async () => {
    const { o } = opts([{ address: "10.1.2.3", family: 4 }]);
    const lookup = safeLookup(o);
    const err = await new Promise((resolve) =>
      lookup("x.example.com", {}, (e) => resolve(e)),
    );
    assert.ok(err instanceof DestinationNotAllowed);
  });

  test("safeLookup returns the vetted address in both callback shapes", async () => {
    const { o } = opts([{ address: "1.1.1.1", family: 4 }]);
    const lookup = safeLookup(o);
    const single = await new Promise((resolve) =>
      lookup("x.example.com", {}, (_e, addr, fam) => resolve([addr, fam])),
    );
    assert.deepEqual(single, ["1.1.1.1", 4]);
    const all = await new Promise((resolve) =>
      lookup("x.example.com", { all: true }, (_e, addrs) => resolve(addrs)),
    );
    assert.deepEqual(all, [{ address: "1.1.1.1", family: 4 }]);
  });
});

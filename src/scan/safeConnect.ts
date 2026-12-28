import { BlockList, isIP, type LookupFunction } from "node:net";
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { promisify } from "node:util";
import type { HostMapEntry } from "../config.ts";

// SSRF protection (§9.2): every outbound connection to a user-supplied
// destination is resolved and vetted here, then made to the vetted IP.

export class DestinationNotAllowed extends Error {
  constructor() {
    super("Destination not allowed");
    this.name = "DestinationNotAllowed";
  }
}

const v4 = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8], // "this network", unspecified
  ["10.0.0.0", 8], // RFC 1918
  ["100.64.0.0", 10], // CGNAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local, incl. metadata 169.254.169.254
  ["172.16.0.0", 12], // RFC 1918
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.0.2.0", 24], // TEST-NET-1
  ["192.88.99.0", 24], // 6to4 relay anycast
  ["192.168.0.0", 16], // RFC 1918
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // TEST-NET-2
  ["203.0.113.0", 24], // TEST-NET-3
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved, incl. broadcast 255.255.255.255
] as const) {
  v4.addSubnet(net, prefix, "ipv4");
}

const v6 = new BlockList();
for (const [net, prefix] of [
  ["::", 96], // unspecified, loopback, IPv4-compatible
  ["64:ff9b:1::", 48], // local-use NAT64
  ["100::", 64], // discard-only
  ["2001::", 23], // IETF protocol assignments (incl. Teredo, benchmarking)
  ["2001:db8::", 32], // documentation
  ["fc00::", 7], // unique local
  ["fe80::", 10], // link-local
  ["fec0::", 10], // deprecated site-local
  ["ff00::", 8], // multicast
] as const) {
  v6.addSubnet(net, prefix, "ipv6");
}

// Expands an IPv6 address to 8 hextets (handles :: and a trailing dotted quad).
function hextets(ip: string): number[] | null {
  let s = ip.toLowerCase().split("%")[0];
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (dotted) {
    const p = dotted[1].split(".").map(Number);
    s =
      s.slice(0, -dotted[1].length) +
      `${((p[0] << 8) | p[1]).toString(16)}:${((p[2] << 8) | p[3]).toString(16)}`;
  }
  const [head, tail] = s.split("::");
  const h = head ? head.split(":") : [];
  const t = tail !== undefined ? (tail ? tail.split(":") : []) : [];
  const fill = s.includes("::") ? 8 - h.length - t.length : 0;
  const all = [...h, ...Array(fill).fill("0"), ...t].map((x) =>
    parseInt(x, 16),
  );
  return all.length === 8 && all.every((n) => n >= 0 && n <= 0xffff)
    ? all
    : null;
}

function embeddedV4(h: number[], hi: number, lo: number): string {
  return `${h[hi] >> 8}.${h[hi] & 0xff}.${h[lo] >> 8}.${h[lo] & 0xff}`;
}

export function isBlockedAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return v4.check(ip, "ipv4");
  if (family !== 6) return true; // not an IP: never connect to it
  const h = hextets(ip);
  if (!h) return true;
  // IPv4-mapped ::ffff:a.b.c.d — check the IPv4 address.
  if (h.slice(0, 5).every((x) => x === 0) && h[5] === 0xffff) {
    return v4.check(embeddedV4(h, 6, 7), "ipv4");
  }
  // NAT64 well-known prefix 64:ff9b::/96 and 6to4 2002::/16 embed an IPv4 address.
  if (h[0] === 0x64 && h[1] === 0xff9b && h.slice(2, 6).every((x) => x === 0)) {
    return v4.check(embeddedV4(h, 6, 7), "ipv4");
  }
  if (h[0] === 0x2002) return v4.check(embeddedV4(h, 1, 2), "ipv4");
  return v6.check(ip, "ipv6");
}

type Lookup = (
  hostname: string,
  opts: { all: true },
) => Promise<LookupAddress[]>;

export interface SafeConnectOptions {
  allowPrivateTargets: boolean;
  testHostMap: ReadonlyMap<string, HostMapEntry>;
  lookup?: Lookup;
}

export interface VettedAddress {
  address: string;
  family: 4 | 6;
  port?: number; // only for TEST_HOST_MAP entries
}

const defaultLookup = promisify(dnsLookup) as unknown as Lookup;

// Rejects if ANY resolved address is blocked, otherwise returns the first.
export async function resolveVetted(
  hostname: string,
  opts: SafeConnectOptions,
): Promise<VettedAddress> {
  const mapped = opts.testHostMap.get(hostname.toLowerCase());
  if (mapped) {
    if (!opts.allowPrivateTargets && isBlockedAddress(mapped.ip))
      throw new DestinationNotAllowed();
    return {
      address: mapped.ip,
      family: isIP(mapped.ip) === 6 ? 6 : 4,
      port: mapped.port,
    };
  }
  const addrs = await (opts.lookup ?? defaultLookup)(hostname, { all: true });
  if (addrs.length === 0)
    throw Object.assign(new Error("No addresses"), { code: "ENOTFOUND" });
  if (
    !opts.allowPrivateTargets &&
    addrs.some((a) => isBlockedAddress(a.address))
  ) {
    throw new DestinationNotAllowed();
  }
  return { address: addrs[0].address, family: addrs[0].family === 6 ? 6 : 4 };
}

// A `lookup` for http(s) agents (ntfy): connections only reach vetted IPs.
export function safeLookup(opts: SafeConnectOptions): LookupFunction {
  return (hostname, options, callback) => {
    resolveVetted(hostname, opts).then(
      (v) => {
        if ((options as { all?: boolean }).all) {
          (callback as unknown as (e: null, a: LookupAddress[]) => void)(null, [
            { address: v.address, family: v.family },
          ]);
        } else {
          callback(null, v.address, v.family);
        }
      },
      (err) => callback(err as NodeJS.ErrnoException, "", 0),
    );
  };
}

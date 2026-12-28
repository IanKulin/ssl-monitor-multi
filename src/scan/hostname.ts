import { isIP } from "node:net";
import { domainToASCII } from "node:url";

export type HostnameResult =
  { ok: true; hostname: string } | { ok: false; error: string };

export const HOSTNAME_ERRORS = {
  empty: "Enter a hostname, like example.com.",
  ip: "IP addresses aren't supported, enter a hostname.",
  port: "Only port 443 is supported, so leave out the :port.",
  invalid: "That isn't a valid hostname.",
  local: "Local and internal hostnames can't be monitored.",
} as const;

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const RESERVED_SUFFIXES = [".local", ".internal", ".localhost", ".home.arpa"];

const fail = (error: string): HostnameResult => ({ ok: false, error });

// §9.1, steps in order.
export function normaliseHostname(input: string): HostnameResult {
  // 1. trim, strip scheme
  let s = input.trim().replace(/^https?:\/\//i, "");
  // 2. strip path, query, fragment
  s = s.split(/[/?#]/, 1)[0];
  if (s === "") return fail(HOSTNAME_ERRORS.empty);

  // 3. IP literals, including bracketed IPv6 (optionally with a port)
  const bracketed = /^\[([^\]]*)\](?::\d*)?$/.exec(s);
  if (bracketed || isIP(s)) return fail(HOSTNAME_ERRORS.ip);
  const hostPart = s.includes(":") ? s.slice(0, s.lastIndexOf(":")) : s;
  if (isIP(hostPart)) return fail(HOSTNAME_ERRORS.ip);

  // 4. no ports in v1
  if (s.includes(":")) return fail(HOSTNAME_ERRORS.port);

  // 5. lower-case, strip one trailing dot
  s = s.toLowerCase();
  if (s.endsWith(".")) s = s.slice(0, -1);

  // 6. IDN to punycode
  const ascii = s === "" ? "" : domainToASCII(s);
  if (ascii === "") return fail(HOSTNAME_ERRORS.invalid);
  // The URL host parser turns things like "1.2.3" into IPv4 addresses.
  if (isIP(ascii)) return fail(HOSTNAME_ERRORS.ip);

  // localhost has no dot, so check it before step 7 to give the clearer message.
  if (ascii === "localhost") return fail(HOSTNAME_ERRORS.local);

  // 7. valid DNS name
  const labels = ascii.split(".");
  if (
    ascii.length > 253 ||
    labels.length < 2 ||
    !labels.every((l) => LABEL.test(l)) ||
    /^\d+$/.test(labels[labels.length - 1])
  ) {
    return fail(HOSTNAME_ERRORS.invalid);
  }

  // 8. local / internal names
  if (RESERVED_SUFFIXES.some((suf) => ascii.endsWith(suf))) {
    return fail(HOSTNAME_ERRORS.local);
  }

  return { ok: true, hostname: ascii };
}

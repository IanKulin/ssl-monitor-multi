// Prints the certificate check result for a real host.
// Usage: node scripts/check.ts <hostname>
import { checkCertificate } from "../src/scan/checkCertificate.ts";
import { normaliseHostname } from "../src/scan/hostname.ts";

const input = process.argv[2];
if (!input) {
  console.error("Usage: node scripts/check.ts <hostname>");
  process.exit(1);
}
const host = normaliseHostname(input);
if (!host.ok) {
  console.error(host.error);
  process.exit(1);
}
const result = await checkCertificate(host.hostname, {
  safe: { allowPrivateTargets: false, testHostMap: new Map() },
});
console.log(JSON.stringify({ hostname: host.hostname, ...result }, null, 2));

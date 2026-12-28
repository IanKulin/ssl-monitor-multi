import type { SiteWithResult } from "../db/types.ts";
import { computeStatus, type Thresholds } from "../notify/status.ts";

export type Colour = "grey" | "red" | "yellow" | "green" | "pending";

export function isPending(r: SiteWithResult): boolean {
  return r.checked_at === null;
}

// §8.2 colours: grey = error, red = critical (incl. invalid chain), yellow = warning, green = normal.
export function statusColour(r: SiteWithResult, t: Thresholds): Colour {
  if (isPending(r)) return "pending";
  if (r.error) return "grey";
  const s = computeStatus(r, t);
  return s === "critical" ? "red" : s === "warning" ? "yellow" : "green";
}

function group(r: SiteWithResult): number {
  if (isPending(r)) return 3;
  if (r.error) return 0;
  if (r.chain_valid === 0) return 1;
  return 2;
}

const byName = (a: SiteWithResult, b: SiteWithResult) =>
  a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) ||
  a.hostname.localeCompare(b.hostname);

// §8.2 order: errors (by name), invalid chains (by days left), the rest by
// days left, pending last.
export function sortResults(rows: SiteWithResult[]): SiteWithResult[] {
  return [...rows].sort((a, b) => {
    const g = group(a) - group(b);
    if (g !== 0) return g;
    if (group(a) === 1 || group(a) === 2) {
      const d = (a.days_left ?? 0) - (b.days_left ?? 0);
      if (d !== 0) return d;
    }
    return byName(a, b);
  });
}

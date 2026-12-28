import type { Status } from "../db/types.ts";

export interface Thresholds {
  warning_days: number;
  critical_days: number;
}

export interface StatusInput {
  days_left: number | null;
  chain_valid: number | null;
}

// §7.4: an invalid chain is critical; otherwise compare days_left with `<`.
export function computeStatus(r: StatusInput, t: Thresholds): Status {
  if (r.chain_valid === 0) return "critical";
  const days = r.days_left ?? 0;
  if (days < t.critical_days) return "critical";
  if (days < t.warning_days) return "warning";
  return "normal";
}

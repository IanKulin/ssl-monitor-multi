import { MAX_VERIFY_ATTEMPTS } from "./constants.ts";
import type { PendingRegistration } from "./db/types.ts";

export const GENERIC_VERIFY_ERROR = "That code is invalid or has expired.";

// §5.2: exists, not expired, and (code path only) under the attempt cap.
export function pendingUsable(
  row: PendingRegistration | undefined,
  now: Date,
  mode: "code" | "link",
): row is PendingRegistration {
  if (!row) return false;
  if (row.expires_at <= now.toISOString()) return false;
  if (mode === "code" && row.attempts >= MAX_VERIFY_ATTEMPTS) return false;
  return true;
}

export function isExpired(expiresAt: string, now: Date): boolean {
  return expiresAt <= now.toISOString();
}

import {
  dbDeleteSessionsForUser,
  dbDeleteUser,
  dbSetUserDisabled,
} from "../db.ts";

// Shared by self-service deletion (§6.4) and admin deletion (§8.8).
// Cascades through app.db; sessions live elsewhere so they go explicitly.
export function deleteAccount(userId: string): void {
  dbDeleteUser(userId);
  dbDeleteSessionsForUser(userId);
}

export function disableAccount(userId: string, now: string): void {
  dbSetUserDisabled(userId, now);
  dbDeleteSessionsForUser(userId);
}

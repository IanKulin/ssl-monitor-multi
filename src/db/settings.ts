import { app } from "./connection.ts";
import type { UserSettings } from "./types.ts";

export function dbGetSettings(userId: string): UserSettings | undefined {
  return app()
    .prepare("SELECT * FROM user_settings WHERE user_id = ?")
    .get(userId) as UserSettings | undefined;
}

type Editable = Omit<UserSettings, "user_id">;
const EDITABLE: ReadonlySet<string> = new Set<keyof Editable>([
  "warning_days",
  "critical_days",
  "email_on_warning",
  "email_on_critical",
  "postmark_token_enc",
  "postmark_from",
  "postmark_stream",
  "ntfy_on_warning",
  "ntfy_on_critical",
  "ntfy_url_enc",
]);

export function dbUpdateSettings(
  userId: string,
  fields: Partial<Editable>,
): number {
  const keys = Object.keys(fields).filter((k) => EDITABLE.has(k));
  if (keys.length === 0) return 0;
  const sets = keys.map((k) => `${k} = @${k}`).join(", ");
  return app()
    .prepare(`UPDATE user_settings SET ${sets} WHERE user_id = @user_id`)
    .run({
      ...Object.fromEntries(keys.map((k) => [k, fields[k as keyof Editable]])),
      user_id: userId,
    }).changes;
}

import type { SystemEmail } from "./common.ts";
import { verificationEmail } from "./verification.ts";
import { existsEmail } from "./exists.ts";
import { resetEmail } from "./reset.ts";
import { changedEmail } from "./changed.ts";
import { deletedEmail } from "./deleted.ts";

export type { SystemEmail };

export interface SystemMailData {
  verification: { code: string; link: string };
  exists: Record<string, never>;
  reset: { link: string };
  changed: Record<string, never>;
  deleted: Record<string, never>;
}

export type SystemMailKind = keyof SystemMailData;

export function renderSystemMail<K extends SystemMailKind>(
  kind: K,
  baseUrl: string,
  data: SystemMailData[K],
): SystemEmail {
  switch (kind) {
    case "verification":
      return verificationEmail(baseUrl, data as SystemMailData["verification"]);
    case "exists":
      return existsEmail(baseUrl);
    case "reset":
      return resetEmail(baseUrl, data as SystemMailData["reset"]);
    case "changed":
      return changedEmail(baseUrl);
    case "deleted":
      return deletedEmail(baseUrl);
    default:
      throw new Error(`Unknown system mail kind: ${String(kind)}`);
  }
}

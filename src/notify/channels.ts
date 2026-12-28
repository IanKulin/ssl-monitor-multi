import { decrypt } from "../crypto.ts";
import type { UserSettings } from "../db/types.ts";
import logger from "../logger.ts";

export interface Channels {
  postmarkToken: string | null;
  postmarkCorrupt: boolean;
  ntfyUrl: string | null;
  ntfyCorrupt: boolean;
}

// A value that fails to decrypt is treated as "not configured" (§4.3).
function tryDecrypt(
  enc: string | null,
  what: string,
  userId: string,
  key: Buffer,
) {
  if (!enc) return { value: null, corrupt: false };
  try {
    return { value: decrypt(enc, key), corrupt: false };
  } catch {
    logger.error(
      `Could not decrypt ${what} for user ${userId}; treating it as not configured`,
    );
    return { value: null, corrupt: true };
  }
}

export function readChannels(s: UserSettings, key: Buffer): Channels {
  const pm = tryDecrypt(s.postmark_token_enc, "Postmark token", s.user_id, key);
  const ntfy = tryDecrypt(s.ntfy_url_enc, "ntfy URL", s.user_id, key);
  return {
    postmarkToken: pm.value,
    postmarkCorrupt: pm.corrupt,
    ntfyUrl: ntfy.value,
    ntfyCorrupt: ntfy.corrupt,
  };
}

export function lastFour(value: string): string {
  return value.slice(-4);
}

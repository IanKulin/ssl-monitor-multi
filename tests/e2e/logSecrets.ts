import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { LOG_DIR, TEST_SECRETS } from "./env.ts";
import type { CapturedEmail } from "./stubs/postmark.ts";
import type { NtfyRequest } from "./stubs/ntfy.ts";

// Secrets that must never reach a log line: verification codes, link and
// reset tokens, Postmark tokens, ntfy topics, and the app's own secrets.
export function collectSecrets(
  emails: CapturedEmail[],
  ntfy: NtfyRequest[],
): string[] {
  const secrets = new Set<string>(Object.values(TEST_SECRETS));
  for (const m of emails) {
    secrets.add(m.token);
    for (const c of m.TextBody.matchAll(/verification code is: (\d{6})/g))
      secrets.add(c[1]);
    for (const t of m.TextBody.matchAll(/token=([0-9a-f]{64})/g))
      secrets.add(t[1]);
  }
  for (const r of ntfy) secrets.add(r.topic);
  return [...secrets].filter((s) => s.length >= 6);
}

export function findSecretsInLogs(secrets: string[], dir = LOG_DIR): string[] {
  if (!existsSync(dir)) return [];
  const hits: string[] = [];
  for (const file of readdirSync(dir)) {
    const text = readFileSync(path.join(dir, file), "utf8");
    for (const s of secrets) {
      const escaped = s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      // Digit-only secrets must not be part of a longer number (pids, times).
      const re = /^\d+$/.test(s)
        ? new RegExp(`(?<!\\d)${escaped}(?!\\d)`)
        : new RegExp(escaped);
      if (re.test(text)) hits.push(`${file}: ${s.slice(0, 4)}…`);
    }
  }
  return hits;
}

import { registeredPids, stopPid } from "./appProcess.ts";
import { collectSecrets, findSecretsInLogs } from "./logSecrets.ts";
import type { PostmarkStub } from "./stubs/postmark.ts";
import type { NtfyStub } from "./stubs/ntfy.ts";

export default async function globalTeardown(): Promise<void> {
  await Promise.all(registeredPids().map((pid) => stopPid(pid)));

  // §11: tokens, codes and secrets are never logged.
  const stubs = (
    globalThis as { __stubs?: { postmark: PostmarkStub; ntfy: NtfyStub } }
  ).__stubs;
  if (stubs) {
    const secrets = collectSecrets(
      stubs.postmark.messages,
      stubs.ntfy.requests,
    );
    const hits = findSecretsInLogs(secrets);
    if (hits.length > 0) {
      throw new Error(`Secrets found in app logs:\n  ${hits.join("\n  ")}`);
    }
    console.log(
      `Log check: ${secrets.length} captured secrets, none found in app logs.`,
    );
  }
}

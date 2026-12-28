import https from "node:https";
import { HTTP_SEND_TIMEOUT_MS, NTFY_MAX_BODY_BYTES } from "../constants.ts";
import {
  DestinationNotAllowed,
  safeLookup,
  type SafeConnectOptions,
} from "../scan/safeConnect.ts";
import type { SendResult } from "./postmark.ts";
import { rfc2047, stripCrLf, type NtfyContent } from "./templates.ts";

export interface NtfyOptions {
  safe: SafeConnectOptions;
  timeoutMs?: number;
  ca?: string[]; // test-only extra trust
}

export function ntfyUrlError(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return "Enter a valid ntfy topic URL, like https://ntfy.sh/your-topic.";
  }
  if (u.protocol !== "https:") return "The ntfy URL must start with https://.";
  if (u.username || u.password)
    return "The ntfy URL can't contain a username or password.";
  return null;
}

function describe(err: unknown): string {
  if (err instanceof DestinationNotAllowed) return "Destination not allowed";
  const e = err as NodeJS.ErrnoException;
  if (e?.name === "TimeoutError") return "Timed out";
  return e?.code ?? e?.message ?? String(err);
}

// https only, vetted IPs via safeLookup, no redirects, 10 s timeout, body read
// to 4 KB at most, any 2xx is success (§9.2). Never throws.
export function sendNtfy(
  url: string,
  content: NtfyContent,
  opts: NtfyOptions,
): Promise<SendResult> {
  const urlError = ntfyUrlError(url);
  if (urlError) return Promise.resolve({ ok: false, detail: urlError });
  const u = new URL(url);
  const body = Buffer.from(content.message, "utf8");

  return new Promise((resolve) => {
    let settled = false;
    const finish = (r: SendResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      agent.destroy();
      resolve(r);
    };
    const agent = new https.Agent({
      lookup: safeLookup(opts.safe),
      keepAlive: false,
    });
    const req = https.request(
      {
        protocol: "https:",
        hostname: u.hostname,
        port: u.port || 443,
        path: `${u.pathname}${u.search}`,
        method: "POST",
        agent,
        ca: opts.ca,
        headers: {
          Title: rfc2047(stripCrLf(content.title)),
          Priority: stripCrLf(content.priority),
          Tags: stripCrLf(content.tags),
          "Content-Type": "text/plain; charset=utf-8",
          "Content-Length": body.length,
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        let read = 0;
        res.on("data", (chunk: Buffer) => {
          read += chunk.length;
          if (read >= NTFY_MAX_BODY_BYTES) res.destroy();
        });
        const done = () =>
          finish(
            status >= 200 && status < 300
              ? { ok: true, detail: `HTTP ${status}` }
              : { ok: false, detail: `HTTP ${status}` },
          );
        res.on("end", done);
        res.on("close", done);
        res.on("error", done);
      },
    );
    const timer = setTimeout(() => {
      req.destroy(
        Object.assign(new Error("Timed out"), { name: "TimeoutError" }),
      );
    }, opts.timeoutMs ?? HTTP_SEND_TIMEOUT_MS);
    req.on("error", (err) => finish({ ok: false, detail: describe(err) }));
    req.end(body);
  });
}

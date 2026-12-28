import { HTTP_SEND_TIMEOUT_MS } from "../constants.ts";

export interface PostmarkMessage {
  apiUrl: string;
  token: string;
  from: string;
  stream: string;
  to: string;
  subject: string;
  htmlBody: string;
  textBody: string;
  timeoutMs?: number;
}

export interface SendResult {
  ok: boolean;
  detail: string;
}

// Shared by system mail and user alerts (§12). Never throws.
export async function sendPostmark(m: PostmarkMessage): Promise<SendResult> {
  try {
    const res = await fetch(`${m.apiUrl}/email`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-Postmark-Server-Token": m.token,
      },
      body: JSON.stringify({
        From: m.from,
        To: m.to,
        Subject: m.subject,
        HtmlBody: m.htmlBody,
        TextBody: m.textBody,
        MessageStream: m.stream,
      }),
      redirect: "error",
      signal: AbortSignal.timeout(m.timeoutMs ?? HTTP_SEND_TIMEOUT_MS),
    });
    const text = await res.text().catch(() => "");
    if (res.ok) return { ok: true, detail: `HTTP ${res.status}` };
    let message = "";
    try {
      message = (JSON.parse(text) as { Message?: string }).Message ?? "";
    } catch {
      message = text.slice(0, 200);
    }
    return {
      ok: false,
      detail: `HTTP ${res.status}${message ? `: ${message}` : ""}`,
    };
  } catch (err) {
    const e = err as Error;
    if (e.name === "TimeoutError" || e.name === "AbortError") {
      return { ok: false, detail: "Timed out" };
    }
    const cause = (e as Error & { cause?: { code?: string; message?: string } })
      .cause;
    return { ok: false, detail: cause?.code ?? cause?.message ?? e.message };
  }
}

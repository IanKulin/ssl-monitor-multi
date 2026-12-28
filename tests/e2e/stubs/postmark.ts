import { createServer, type IncomingMessage, type Server } from "node:http";

export interface CapturedEmail {
  token: string;
  From: string;
  To: string;
  Subject: string;
  HtmlBody: string;
  TextBody: string;
  MessageStream: string;
  receivedAt: string;
}

export interface PostmarkStub {
  url: string;
  port: number;
  messages: CapturedEmail[];
  close(): Promise<void>;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = "";
    req.setEncoding("utf8");
    req.on("data", (c) => (data += c));
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });
}

// Stands in for the Postmark API (POSTMARK_API_URL). Control endpoints:
//   GET  /__messages?to=addr   captured messages (all when `to` is omitted)
//   POST /__fail {token,status} make sends with that token fail (status 0 clears)
export function startPostmarkStub(port = 0): Promise<PostmarkStub> {
  const messages: CapturedEmail[] = [];
  const failures = new Map<string, number>();
  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://stub");
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    try {
      if (req.method === "POST" && url.pathname === "/email") {
        const token = String(req.headers["x-postmark-server-token"] ?? "");
        const body = JSON.parse(await readBody(req));
        const failStatus = failures.get(token);
        if (failStatus) {
          return json(failStatus, {
            ErrorCode: 10,
            Message: "Stub failure for this token",
          });
        }
        messages.push({ ...body, token, receivedAt: new Date().toISOString() });
        return json(200, {
          To: body.To,
          MessageID: String(messages.length),
          ErrorCode: 0,
        });
      }
      if (req.method === "GET" && url.pathname === "/__messages") {
        const to = url.searchParams.get("to")?.toLowerCase();
        return json(
          200,
          to ? messages.filter((m) => m.To.toLowerCase() === to) : messages,
        );
      }
      if (req.method === "POST" && url.pathname === "/__fail") {
        const { token, status } = JSON.parse(await readBody(req));
        if (status) failures.set(token, Number(status));
        else failures.delete(token);
        return json(200, { ok: true });
      }
      json(404, { Message: "not found" });
    } catch (err) {
      json(500, { Message: (err as Error).message });
    }
  });
  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => {
      const addr = server.address();
      const p = typeof addr === "object" && addr ? addr.port : port;
      resolve({
        url: `http://127.0.0.1:${p}`,
        port: p,
        messages,
        close: () =>
          new Promise((r) => {
            server.closeAllConnections();
            server.close(() => r());
          }),
      });
    });
  });
}

// Polls a running stub for a message to `to` that matches `predicate`.
export async function waitForEmail(
  stubUrl: string,
  to: string,
  predicate: (m: CapturedEmail) => boolean = () => true,
  timeoutMs = 10_000,
): Promise<CapturedEmail> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await fetch(
      `${stubUrl}/__messages?to=${encodeURIComponent(to)}`,
    );
    const list = (await res.json()) as CapturedEmail[];
    const hit = [...list].reverse().find(predicate);
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`No matching email to ${to} within ${timeoutMs} ms`);
}

export async function listEmails(
  stubUrl: string,
  to: string,
): Promise<CapturedEmail[]> {
  const res = await fetch(`${stubUrl}/__messages?to=${encodeURIComponent(to)}`);
  return (await res.json()) as CapturedEmail[];
}

export async function setPostmarkFailure(
  stubUrl: string,
  token: string,
  status: number,
) {
  await fetch(`${stubUrl}/__fail`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token, status }),
  });
}

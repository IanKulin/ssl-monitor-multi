import { readFileSync } from "node:fs";
import {
  createServer as createHttpServer,
  type IncomingMessage,
  type Server,
} from "node:http";
import https from "node:https";
import path from "node:path";

export interface NtfyRequest {
  topic: string;
  title: string;
  priority: string;
  tags: string;
  body: string;
  receivedAt: string;
}

export interface NtfyStub {
  httpsPort: number;
  controlUrl: string;
  requests: NtfyRequest[];
  close(): Promise<void>;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let d = "";
    req.setEncoding("utf8");
    req.on("data", (c) => (d += c));
    req.on("end", () => resolve(d));
  });
}

// HTTPS ntfy stand-in (signed by the test CA) plus a plain-HTTP control port:
//   GET  /__requests?topic=t   recorded publishes
//   POST /__fail {topic,status} make publishes to that topic fail (0 clears)
export async function startNtfyStub(
  fixtureDir: string,
  httpsPort = 0,
  controlPort = 0,
): Promise<NtfyStub> {
  const requests: NtfyRequest[] = [];
  const failures = new Map<string, number>();
  const tlsServer = https.createServer(
    {
      key: readFileSync(path.join(fixtureDir, "ntfy.key")),
      cert: readFileSync(path.join(fixtureDir, "ntfy.crt")),
    },
    async (req, res) => {
      const topic = (req.url ?? "/").replace(/^\//, "").split("?")[0];
      const body = await readBody(req);
      const fail = failures.get(topic);
      if (fail) {
        res.writeHead(fail);
        return res.end('{"error":"stub failure"}');
      }
      requests.push({
        topic,
        title: String(req.headers.title ?? ""),
        priority: String(req.headers.priority ?? ""),
        tags: String(req.headers.tags ?? ""),
        body,
        receivedAt: new Date().toISOString(),
      });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: String(requests.length), topic }));
    },
  );
  const control: Server = createHttpServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://stub");
    res.setHeader("Content-Type", "application/json");
    if (req.method === "GET" && url.pathname === "/__requests") {
      const topic = url.searchParams.get("topic");
      return res.end(
        JSON.stringify(
          topic ? requests.filter((r) => r.topic === topic) : requests,
        ),
      );
    }
    if (req.method === "POST" && url.pathname === "/__fail") {
      const { topic, status } = JSON.parse(await readBody(req));
      if (status) failures.set(topic, Number(status));
      else failures.delete(topic);
      return res.end('{"ok":true}');
    }
    res.statusCode = 404;
    res.end("{}");
  });
  const listen = (s: Server, port: number) =>
    new Promise<number>((resolve) =>
      s.listen(port, "127.0.0.1", () => {
        const a = s.address();
        resolve(typeof a === "object" && a ? a.port : port);
      }),
    );
  const hp = await listen(tlsServer, httpsPort);
  const cp = await listen(control, controlPort);
  return {
    httpsPort: hp,
    controlUrl: `http://127.0.0.1:${cp}`,
    requests,
    close: async () => {
      for (const s of [tlsServer, control]) {
        s.closeAllConnections();
        await new Promise((r) => s.close(r));
      }
    },
  };
}

export async function listNtfy(
  controlUrl: string,
  topic: string,
): Promise<NtfyRequest[]> {
  return (await (
    await fetch(`${controlUrl}/__requests?topic=${encodeURIComponent(topic)}`)
  ).json()) as NtfyRequest[];
}

export async function setNtfyFailure(
  controlUrl: string,
  topic: string,
  status: number,
) {
  await fetch(`${controlUrl}/__fail`, {
    method: "POST",
    body: JSON.stringify({ topic, status }),
  });
}

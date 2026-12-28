import { readFileSync } from "node:fs";
import {
  createServer as createNetServer,
  type Server,
  type Socket,
} from "node:net";
import path from "node:path";
import tls from "node:tls";
import {
  FIXTURES,
  hostFor,
  makeFixtures,
} from "../../scripts/make-fixtures.ts";

export const BLACKHOLE_HOST = hostFor("blackhole");

export interface RunningFixtures {
  dir: string;
  caPath: string;
  ca: string;
  // hostname -> "127.0.0.1:port", the TEST_HOST_MAP shape
  hostMap: Record<string, string>;
  close(): Promise<void>;
}

function listen(server: Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const a = server.address();
      resolve(typeof a === "object" && a ? a.port : 0);
    });
  });
}

// Generates the fixtures into `dir` and serves each on its own local port,
// plus a "black hole" that accepts TCP but never completes the handshake.
export async function startTlsFixtures(
  dir: string,
  generate = true,
): Promise<RunningFixtures> {
  if (generate) makeFixtures(dir);
  const servers: Server[] = [];
  const sockets = new Set<Socket>();
  const hostMap: Record<string, string> = {};
  for (const f of FIXTURES.filter((x) => x.serve !== false)) {
    const server = tls.createServer({
      key: readFileSync(path.join(dir, `${f.name}.key`)),
      cert: readFileSync(path.join(dir, `${f.name}.crt`)),
    });
    server.on("secureConnection", (s) => s.end());
    server.on("tlsClientError", () => {});
    hostMap[hostFor(f.name)] = `127.0.0.1:${await listen(server)}`;
    servers.push(server);
  }
  const hole = createNetServer((s) => {
    sockets.add(s);
    s.on("error", () => {});
    s.on("close", () => sockets.delete(s));
  });
  hostMap[BLACKHOLE_HOST] = `127.0.0.1:${await listen(hole)}`;
  servers.push(hole);

  const caPath = path.join(dir, "ca.crt");
  return {
    dir,
    caPath,
    ca: readFileSync(caPath, "utf8"),
    hostMap,
    async close() {
      for (const s of sockets) s.destroy();
      await Promise.all(servers.map((s) => new Promise((r) => s.close(r))));
    },
  };
}

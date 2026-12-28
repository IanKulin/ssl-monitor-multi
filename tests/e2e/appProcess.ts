import { spawn } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
} from "node:fs";
import path from "node:path";
import { LOG_DIR, PID_FILE, ROOT } from "./env.ts";

export async function waitForHealth(
  baseURL: string,
  timeoutMs = 15_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastErr: unknown;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseURL}/health`);
      if (res.ok) return;
      lastErr = new Error(`status ${res.status}`);
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(
    `App at ${baseURL} did not become healthy: ${String(lastErr)}`,
  );
}

export function registerPid(pid: number): void {
  mkdirSync(path.dirname(PID_FILE), { recursive: true });
  appendFileSync(PID_FILE, `${pid}\n`);
}

// Spawns `node src/server.ts` with its output going to a log file, registers
// the pid for teardown, and waits for /health.
export async function spawnApp(
  name: string,
  env: Record<string, string>,
): Promise<{ pid: number; baseURL: string; logFile: string }> {
  mkdirSync(LOG_DIR, { recursive: true });
  const logFile = path.join(LOG_DIR, `${name}.log`);
  const fd = openSync(logFile, "a");
  const child = spawn(process.execPath, ["src/server.ts"], {
    cwd: ROOT,
    env,
    stdio: ["ignore", fd, fd],
  });
  if (!child.pid) throw new Error("Failed to spawn app");
  registerPid(child.pid);
  child.unref();
  const baseURL = `http://127.0.0.1:${env.PORT}`;
  let exited: number | null = null;
  child.on("exit", (code) => {
    exited = code ?? -1;
  });
  try {
    await Promise.race([
      waitForHealth(baseURL),
      new Promise<never>((_, reject) => {
        const t = setInterval(() => {
          if (exited !== null) {
            clearInterval(t);
            reject(
              new Error(`App ${name} exited with ${exited}; see ${logFile}`),
            );
          }
        }, 50);
        t.unref();
      }),
    ]);
  } catch (err) {
    child.kill("SIGKILL");
    throw err;
  }
  return { pid: child.pid, baseURL, logFile };
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export async function stopPid(pid: number, timeoutMs = 10_000): Promise<void> {
  if (!alive(pid)) return;
  try {
    process.kill(pid, "SIGTERM");
  } catch {
    return;
  }
  const deadline = Date.now() + timeoutMs;
  while (alive(pid) && Date.now() < deadline)
    await new Promise((r) => setTimeout(r, 50));
  if (alive(pid)) process.kill(pid, "SIGKILL");
}

export function registeredPids(): number[] {
  if (!existsSync(PID_FILE)) return [];
  return readFileSync(PID_FILE, "utf8")
    .split("\n")
    .map((l) => Number(l.trim()))
    .filter((n) => Number.isInteger(n) && n > 0);
}

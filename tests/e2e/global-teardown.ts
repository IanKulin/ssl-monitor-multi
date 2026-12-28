import { registeredPids, stopPid } from "./appProcess.ts";

export default async function globalTeardown(): Promise<void> {
  await Promise.all(registeredPids().map((pid) => stopPid(pid)));
}

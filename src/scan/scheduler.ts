import { HOUR_MS, SCHEDULER_TICK_MS } from "../constants.ts";
import { dbListDueUserIds } from "../db.ts";
import logger from "../logger.ts";
import type { ScanQueue } from "./queue.ts";

export interface SchedulerDeps {
  queue: ScanQueue;
  intervalHours: number;
  now?: () => Date;
  tickMs?: number;
}

// Queues a full scan for each due user on boot and every 15 minutes (§10).
export class Scheduler {
  lastTickAt: Date | null = null;
  private timer: NodeJS.Timeout | null = null;
  private deps: SchedulerDeps;

  constructor(deps: SchedulerDeps) {
    this.deps = deps;
  }

  start(): void {
    this.tick();
    this.timer = setInterval(
      () => this.tick(),
      this.deps.tickMs ?? SCHEDULER_TICK_MS,
    );
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  tick(): string[] {
    const now = (this.deps.now ?? (() => new Date()))();
    const cutoff = new Date(
      now.getTime() - this.deps.intervalHours * HOUR_MS,
    ).toISOString();
    let due: string[] = [];
    try {
      due = dbListDueUserIds(cutoff);
      for (const id of due) this.deps.queue.enqueueFullScan(id, "scheduled");
      if (due.length > 0)
        logger.info(`Scheduler queued full scans for ${due.length} users`);
    } catch (err) {
      logger.error(`Scheduler tick failed: ${(err as Error).message}`);
    }
    this.lastTickAt = now;
    return due;
  }
}

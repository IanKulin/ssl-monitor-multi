import {
  dbGetSite,
  dbGetUserById,
  dbListEnabledSites,
  dbSetLastScanAt,
  dbUpsertResult,
  type ResultInput,
} from "../db.ts";
import logger from "../logger.ts";
import type { CertCheckResult } from "./checkCertificate.ts";

export type Priority = "user" | "scheduled";

export interface ScanQueue {
  enqueueSiteCheck(userId: string, siteId: string, priority: Priority): void;
  enqueueFullScan(userId: string, priority: Priority): void;
  isChecking(userId: string): boolean;
  depth(): number;
}

export const noopQueue: ScanQueue = {
  enqueueSiteCheck() {},
  enqueueFullScan() {},
  isChecking: () => false,
  depth: () => 0,
};

export interface QueueDeps {
  checkFn: (hostname: string) => Promise<CertCheckResult>;
  processNotifications: (userId: string) => Promise<void> | void;
  concurrency: number;
  now?: () => Date;
}

interface FullScan {
  remaining: number;
  errors: number;
  checked: number;
  aborted: boolean;
}

interface Job {
  userId: string;
  siteId: string;
  hostname: string; // recorded at queue time
  full?: FullScan;
}

export function toResultRow(
  r: CertCheckResult,
  checkedAt: string,
): ResultInput {
  if ("error" in r) {
    return {
      checked_at: checkedAt,
      expiry_date: null,
      days_left: null,
      key_type: null,
      chain_valid: null,
      chain_error: null,
      error: r.error,
    };
  }
  return { checked_at: checkedAt, ...r, error: null };
}

// Global work queue (§10): two priority FIFOs, bounded concurrency, and a
// per-user count of queued + running checks for the "checking" indicator.
export class WorkQueue implements ScanQueue {
  private userQ: Job[] = [];
  private schedQ: Job[] = [];
  private running = 0;
  private active = new Map<string, number>();
  private fullScans = new Map<string, FullScan>();
  private stopped = false;
  private idleWaiters: (() => void)[] = [];
  private deps: QueueDeps;
  private now: () => Date;

  constructor(deps: QueueDeps) {
    this.deps = deps;
    this.now = deps.now ?? (() => new Date());
  }

  isChecking(userId: string): boolean {
    return (this.active.get(userId) ?? 0) > 0;
  }

  depth(): number {
    return this.userQ.length + this.schedQ.length + this.running;
  }

  hasPendingFullScan(userId: string): boolean {
    return this.fullScans.has(userId);
  }

  enqueueFullScan(userId: string, priority: Priority): void {
    if (this.stopped || this.fullScans.has(userId)) return;
    const user = dbGetUserById(userId);
    if (!user || user.disabled_at) return;
    const sites = dbListEnabledSites(userId);
    const full: FullScan = {
      remaining: sites.length,
      errors: 0,
      checked: 0,
      aborted: false,
    };
    if (sites.length === 0) {
      dbSetLastScanAt(userId, this.now().toISOString());
      void this.notify(userId);
      return;
    }
    this.fullScans.set(userId, full);
    for (const s of sites) {
      this.push({ userId, siteId: s.id, hostname: s.hostname, full }, priority);
    }
    this.pump();
  }

  enqueueSiteCheck(userId: string, siteId: string, priority: Priority): void {
    if (this.stopped) return;
    const site = dbGetSite(userId, siteId);
    if (!site || !site.enabled) return;
    this.push({ userId, siteId, hostname: site.hostname }, priority);
    this.pump();
  }

  // Drops queued work; running checks finish (§10 shutdown).
  stop(): void {
    this.stopped = true;
    for (const job of [...this.userQ, ...this.schedQ]) {
      this.release(job.userId);
      if (job.full) {
        job.full.aborted = true;
        this.fullScans.delete(job.userId);
      }
    }
    this.userQ = [];
    this.schedQ = [];
    this.checkIdle();
  }

  // Resolves when no checks are running, or at the deadline.
  drain(deadlineMs: number): Promise<void> {
    if (this.running === 0) return Promise.resolve();
    return new Promise((resolve) => {
      const t = setTimeout(resolve, deadlineMs);
      t.unref();
      this.idleWaiters.push(() => {
        clearTimeout(t);
        resolve();
      });
    });
  }

  private push(job: Job, priority: Priority): void {
    (priority === "user" ? this.userQ : this.schedQ).push(job);
    this.active.set(job.userId, (this.active.get(job.userId) ?? 0) + 1);
  }

  private release(userId: string): void {
    const n = (this.active.get(userId) ?? 1) - 1;
    if (n <= 0) this.active.delete(userId);
    else this.active.set(userId, n);
  }

  private checkIdle(): void {
    if (
      this.running === 0 &&
      this.userQ.length === 0 &&
      this.schedQ.length === 0
    ) {
      const waiters = this.idleWaiters;
      this.idleWaiters = [];
      for (const w of waiters) w();
    }
  }

  private pump(): void {
    while (!this.stopped && this.running < this.deps.concurrency) {
      const job = this.userQ.shift() ?? this.schedQ.shift();
      if (!job) break;
      this.running++;
      this.run(job)
        .catch((err: Error) =>
          logger.error(`Scan job failed: ${err.stack ?? err.message}`),
        )
        .finally(() => {
          this.running--;
          this.release(job.userId);
          this.pump();
          this.checkIdle();
        });
    }
  }

  private async notify(userId: string): Promise<void> {
    try {
      await this.deps.processNotifications(userId);
    } catch (err) {
      logger.error(
        `processNotifications failed for ${userId}: ${(err as Error).message}`,
      );
    }
  }

  private async run(job: Job): Promise<void> {
    const user = dbGetUserById(job.userId);
    if (!user || user.disabled_at) {
      // Disabled or deleted since queueing: drop the job (and its full scan).
      if (job.full) job.full.aborted = true;
      await this.finishFull(job);
      return;
    }

    let result: CertCheckResult;
    try {
      result = await this.deps.checkFn(job.hostname);
    } catch (err) {
      result = { error: (err as Error).message };
    }
    logger.debug(
      `Checked ${job.hostname} for ${job.userId}: ${"error" in result ? result.error : `${result.days_left} days`}`,
    );

    // Discard if the site was deleted, disabled or re-pointed meanwhile.
    const site = dbGetSite(job.userId, job.siteId);
    const fresh = !!site && !!site.enabled && site.hostname === job.hostname;
    if (fresh) {
      dbUpsertResult(
        job.userId,
        job.siteId,
        toResultRow(result, this.now().toISOString()),
      );
      if (job.full) {
        job.full.checked++;
        if ("error" in result) job.full.errors++;
      }
    }

    if (job.full) {
      await this.finishFull(job);
    } else if (fresh) {
      await this.notify(job.userId);
    }
  }

  private async finishFull(job: Job): Promise<void> {
    const full = job.full;
    if (!full) return;
    full.remaining--;
    if (full.remaining > 0) return;
    this.fullScans.delete(job.userId);
    if (full.aborted) return;
    const user = dbGetUserById(job.userId);
    if (!user || user.disabled_at) return;
    dbSetLastScanAt(job.userId, this.now().toISOString());
    logger.info(
      `Full scan for user ${job.userId}: ${full.checked} sites checked, ${full.errors} errors`,
    );
    await this.notify(job.userId);
  }
}

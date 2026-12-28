import { ConfigError, loadConfig } from "./config.ts";
import {
  HOUSEKEEPING_INTERVAL_MS,
  SESSION_MAX_AGE_MS,
  SHUTDOWN_TIMEOUT_MS,
} from "./constants.ts";
import logger from "./logger.ts";
import {
  SqliteSessionStore,
  closeDbs,
  openDbs,
  runHousekeeping,
} from "./db.ts";
import { createApp } from "./app.ts";
import { createSystemMailer } from "./mail/system.ts";
import { WorkQueue } from "./scan/queue.ts";
import { Scheduler } from "./scan/scheduler.ts";
import { checkCertificate } from "./scan/checkCertificate.ts";
import { createNotifier } from "./notify/process.ts";

function closeDbsSafely(): void {
  try {
    closeDbs();
  } catch (err) {
    logger.error(
      `Failed to close databases on exit: ${(err as Error).message}`,
    );
  }
}

process.on("unhandledRejection", (reason) => {
  logger.error(
    `Unhandled rejection: ${reason instanceof Error ? reason.stack : reason}`,
  );
  closeDbsSafely();
  process.exit(1);
});

process.on("uncaughtException", (err) => {
  logger.error(`Uncaught exception: ${err.stack ?? err.message}`);
  closeDbsSafely();
  process.exit(1);
});

let loaded;
try {
  loaded = loadConfig(process.env);
} catch (err) {
  if (err instanceof ConfigError) {
    logger.error(err.message);
    process.exit(1);
  }
  throw err;
}
const { config, warnings } = loaded;
for (const w of warnings) logger.warn(w);

openDbs(config.dbDir);

function housekeeping(): void {
  try {
    const r = runHousekeeping(new Date());
    if (r.pending || r.resets || r.log) {
      logger.info(
        `Housekeeping: removed ${r.pending} pending, ${r.resets} resets, ${r.log} log rows`,
      );
    }
  } catch (err) {
    logger.error(`Housekeeping failed: ${(err as Error).message}`);
  }
}
housekeeping();
const housekeepingTimer = setInterval(
  housekeeping,
  HOUSEKEEPING_INTERVAL_MS,
).unref();

const sessionStore = new SqliteSessionStore(SESSION_MAX_AGE_MS);
const mailer = createSystemMailer(config);
const notifier = createNotifier(config);
const queue = new WorkQueue({
  concurrency: config.scanConcurrency,
  checkFn: (hostname) => checkCertificate(hostname, { safe: config }),
  processNotifications: (userId) => notifier.process(userId),
});
const scheduler = new Scheduler({
  queue,
  intervalHours: config.scanIntervalHours,
});
const app = createApp(config, {
  sessionStore,
  mailer,
  queue,
  notifier,
  scheduler,
});

const server = app.listen(config.port, () => {
  logger.info(`Listening on port ${config.port}`);
  scheduler.start();
});

server.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code === "EADDRINUSE") {
    logger.error(
      `Port ${config.port} is already in use. Is another instance running?`,
    );
    process.exit(1);
  }
  throw err;
});

let shuttingDown = false;

function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`${signal} received, shutting down`);

  clearInterval(housekeepingTimer);
  sessionStore.close();
  // Stop scheduling, drop queued checks, let running ones finish (§10).
  scheduler.stop();
  queue.stop();
  const drained = queue.drain(SHUTDOWN_TIMEOUT_MS - 1000);

  setTimeout(() => {
    logger.error("Shutdown timed out, forcing exit");
    closeDbsSafely();
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS).unref();

  server.close(async () => {
    await drained;
    await mailer.idle();
    closeDbs();
    logger.info("Shutdown complete");
    process.exit(0);
  });
  server.closeIdleConnections();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

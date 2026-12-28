import { Router } from "express";
import { pingAppDb, pingSessionDb } from "../db.ts";
import type { LimiterFactory } from "./rateLimit.ts";

export function healthRouter(limiter: LimiterFactory): Router {
  const router = Router();
  router.get(
    "/health",
    limiter({ windowMs: 60 * 1000, limit: 60 }),
    (_req, res) => {
      const database_okay = pingAppDb() && pingSessionDb();
      res
        .status(database_okay ? 200 : 503)
        .json({ app_okay: true, database_okay });
    },
  );
  return router;
}

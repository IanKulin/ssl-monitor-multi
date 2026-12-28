import { Router } from "express";
import type { RouteContext } from "../app.ts";
import { dbGetUserByStatusToken, dbGetWorstStatus } from "../db.ts";

// Plain-text status for external monitors (§8.6).
export function statusRouter({ limiter }: RouteContext): Router {
  const router = Router();
  router.get(
    "/status/:token",
    limiter({ windowMs: 60 * 1000, limit: 60 }),
    (req, res) => {
      res.set("Cache-Control", "no-store");
      res.type("text/plain");
      const token = String(req.params.token);
      const user = /^[0-9a-f]{64}$/.test(token)
        ? dbGetUserByStatusToken(token)
        : undefined;
      if (!user || user.disabled_at) return res.status(404).send("not found");
      const worst = dbGetWorstStatus(user.id);
      res.status(200).send(worst === "normal" ? "okay" : worst);
    },
  );
  return router;
}

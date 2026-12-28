import { Router } from "express";
import type { RouteContext } from "../app.ts";
import { requireUser } from "../middleware/requireUser.ts";

// Placeholder until Stage 7.
export function sitesRouter(_ctx: RouteContext): Router {
  const router = Router();
  router.get("/sites", requireUser, (_req, res) => {
    res.render("sites", { title: "Sites" });
  });
  return router;
}

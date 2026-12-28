import { Router } from "express";
import type { RouteContext } from "../app.ts";
import { requireUser } from "../middleware/requireUser.ts";

// Placeholder until Stage 9.
export function resultsRouter(_ctx: RouteContext): Router {
  const router = Router();
  router.get("/results", requireUser, (_req, res) => {
    res.render("results", { title: "Results" });
  });
  return router;
}

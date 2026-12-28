import { Router } from "express";

export function publicRouter(): Router {
  const router = Router();
  router.get("/", (req, res) => {
    if (req.user) return res.redirect("/results");
    res.render("index", { title: "Watch your TLS certificates" });
  });
  return router;
}

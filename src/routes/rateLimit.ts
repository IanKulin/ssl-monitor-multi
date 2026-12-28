import { ipKeyGenerator, rateLimit, type Options } from "express-rate-limit";
import type { Request } from "express";
import type { Config } from "../config.ts";

export type LimiterFactory = (
  opts: Partial<Options>,
) => ReturnType<typeof rateLimit>;

// Shared defaults: render our own 429 page. In tests TRUST_PROXY=true is used
// deliberately (per-spec X-Forwarded-For), so skip that validation warning.
export function makeLimiterFactory(config: Config): LimiterFactory {
  return (opts) =>
    rateLimit({
      standardHeaders: "draft-8",
      legacyHeaders: false,
      validate: config.nodeEnv === "test" ? { trustProxy: false } : true,
      handler: (_req, res, _next, options) => {
        res.status(options.statusCode).render("error", {
          status: options.statusCode,
          message: "Too many requests. Please wait a while and try again.",
        });
      },
      ...opts,
    });
}

export const byUser = (req: Request): string =>
  req.session?.userId
    ? `user:${req.session.userId}`
    : ipKeyGenerator(req.ip ?? "unknown");

export const byEmail = (req: Request): string =>
  `email:${String(req.body?.email ?? "")
    .trim()
    .toLowerCase()}`;

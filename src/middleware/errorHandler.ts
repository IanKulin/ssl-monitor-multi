import type { ErrorRequestHandler } from "express";
import type { Config } from "../config.ts";
import logger from "../logger.ts";

// Bottom-of-stack handler. Stack traces only with NODE_ENV=development.
export function errorHandler(
  config: Pick<Config, "nodeEnv">,
): ErrorRequestHandler {
  return (err: Error & { status?: number; code?: string }, req, res, _next) => {
    if (err.code === "EBADCSRFTOKEN") {
      logger.warn(`${req.method} ${req.path} — invalid CSRF token`);
      return res.status(403).render("error", {
        status: 403,
        message:
          "This form has expired. Please go back, reload the page and try again.",
      });
    }
    const status = err.status ?? 500;
    if (status >= 500)
      logger.error(`${req.method} ${req.path} — ${err.stack ?? err.message}`);
    const message =
      status === 404
        ? "Page not found."
        : config.nodeEnv === "development"
          ? (err.stack ?? err.message)
          : status >= 500
            ? "Something went wrong."
            : err.message;
    res.status(status).render("error", { status, message });
  };
}

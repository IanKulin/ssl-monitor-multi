import express from "express";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import session from "express-session";
import csrfProtection from "small-csrf";
import cookieCsrfProtection from "cookie-csrf";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Config } from "./config.ts";
import { SESSION_MAX_AGE_MS } from "./constants.ts";
import { flash } from "./middleware/flash.ts";
import { baseLocals, locals } from "./middleware/locals.ts";
import { makeLimiterFactory } from "./routes/rateLimit.ts";
import { healthRouter } from "./routes/health.ts";
import { publicRouter } from "./routes/public.ts";
import { errorHandler } from "./middleware/errorHandler.ts";
import { registerRouter } from "./routes/register.ts";
import { authRouter } from "./routes/auth.ts";
import { accountRouter } from "./routes/account.ts";
import { verifyRouter } from "./routes/verify.ts";
import { sitesRouter } from "./routes/sites.ts";
import { resultsRouter } from "./routes/results.ts";
import type { SystemMailer } from "./mail/system.ts";
import type { ScanQueue } from "./scan/queue.ts";
import type { Notifier } from "./notify/process.ts";
import { settingsRouter } from "./routes/settings.ts";
import { statusRouter } from "./routes/status.ts";
import { adminRouter } from "./routes/admin.ts";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

// Logged-out form routes use sessionless cookie-csrf instead of small-csrf (§6.1).
export const PRE_AUTH_PATHS: ReadonlySet<string> = new Set([
  "/login",
  "/register",
  "/verify",
  "/verify/resend",
  "/forgot-password",
  "/reset-password",
]);

export interface AppDeps {
  sessionStore: session.Store;
  mailer: SystemMailer;
  queue: ScanQueue;
  notifier: Notifier;
  scheduler: { lastTickAt: Date | null };
}

export interface RouteContext {
  config: Config;
  deps: AppDeps;
  limiter: ReturnType<typeof makeLimiterFactory>;
  preAuthCsrf: express.RequestHandler;
}

// App factory: no side effects (no listen, no DB open).
export function createApp(config: Config, deps: AppDeps): express.Express {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", config.trustProxy);
  app.set("views", path.join(ROOT, "views"));
  app.set("view engine", "ejs");
  if (config.nodeEnv !== "development") app.enable("view cache");

  app.use(helmet());
  app.use(baseLocals(config));

  // Stylesheet with a content-hash URL and immutable caching, before static.
  const stylePath = path.join(ROOT, "public", "css", "style.css");
  app.locals.cssVersion = createHash("sha256")
    .update(readFileSync(stylePath))
    .digest("hex")
    .slice(0, 10);
  app.get("/css/style.css", (_req, res) => {
    res.sendFile(stylePath, {
      maxAge: 365 * 24 * 60 * 60 * 1000,
      immutable: true,
    });
  });
  app.use(express.static(path.join(ROOT, "public"), { index: false }));

  app.use(express.urlencoded({ extended: false, limit: "20kb" }));
  app.use(cookieParser(config.cookieSecret));
  app.use(
    session({
      name: "sid",
      secret: config.sessionSecret,
      store: deps.sessionStore,
      resave: false,
      saveUninitialized: false,
      rolling: true,
      cookie: {
        httpOnly: true,
        sameSite: "lax",
        secure: config.secureCookie,
        maxAge: SESSION_MAX_AGE_MS,
      },
    }),
  );

  // Logged-out visitors to /admin (GET or POST) go to /login, like every other
  // authenticated page, rather than hitting the CSRF check first.
  app.use("/admin", (req, res, next) => {
    if (!req.session.userId) return res.redirect("/login");
    next();
  });

  const globalCsrf = csrfProtection({
    secret: config.csrfSecret,
    cookie: { secure: config.secureCookie },
  });
  app.use((req, res, next) => {
    if (
      PRE_AUTH_PATHS.has(req.path) ||
      req.path === "/health" ||
      req.path.startsWith("/status/")
    ) {
      return next();
    }
    globalCsrf(req, res, next);
  });
  const preAuthCsrf = cookieCsrfProtection({
    secret: config.csrfSecret,
    cookie: { secure: config.secureCookie },
  });

  app.use(flash);
  app.use(locals(config));

  const ctx: RouteContext = {
    config,
    deps,
    limiter: makeLimiterFactory(config),
    preAuthCsrf,
  };
  app.use(healthRouter(ctx.limiter));
  app.use(publicRouter());
  app.use(registerRouter(ctx));
  app.use(verifyRouter(ctx));
  app.use(authRouter(ctx));
  app.use(accountRouter(ctx));
  app.use(resultsRouter(ctx));
  app.use(sitesRouter(ctx));
  app.use(settingsRouter(ctx));
  app.use(statusRouter(ctx));
  app.use(adminRouter(ctx));

  app.use((_req, _res, next) => {
    next(Object.assign(new Error("Not found"), { status: 404 }));
  });

  app.use(errorHandler(config));

  return app;
}

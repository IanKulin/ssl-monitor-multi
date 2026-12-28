import { test, mock } from "node:test";
import assert from "node:assert/strict";
import type { Request, Response } from "express";
import { errorHandler } from "../../src/middleware/errorHandler.ts";
import logger from "../../src/logger.ts";

function run(nodeEnv: string, err: Error & { status?: number; code?: string }) {
  mock.method(logger, "error", () => {});
  mock.method(logger, "warn", () => {});
  const out: {
    status?: number;
    view?: string;
    locals?: Record<string, unknown>;
  } = {};
  const res = {
    status(s: number) {
      out.status = s;
      return this;
    },
    render(view: string, locals: Record<string, unknown>) {
      out.view = view;
      out.locals = locals;
    },
  } as unknown as Response;
  errorHandler({ nodeEnv })(
    err,
    { method: "GET", path: "/x" } as Request,
    res,
    () => {},
  );
  mock.restoreAll();
  return out;
}

test("a thrown error renders 500 without a stack trace in production", () => {
  const out = run("production", new Error("db exploded"));
  assert.equal(out.status, 500);
  assert.equal(out.view, "error");
  assert.equal(out.locals?.message, "Something went wrong.");
});

test("development shows the stack trace", () => {
  const out = run("development", new Error("db exploded"));
  assert.match(String(out.locals?.message), /db exploded[\s\S]*at /);
});

test("EBADCSRFTOKEN renders 403", () => {
  const out = run(
    "production",
    Object.assign(new Error("bad"), { code: "EBADCSRFTOKEN" }),
  );
  assert.equal(out.status, 403);
});

test("404 renders the not-found message", () => {
  const out = run(
    "production",
    Object.assign(new Error("Not found"), { status: 404 }),
  );
  assert.equal(out.status, 404);
  assert.equal(out.locals?.message, "Page not found.");
});

import type { RequestHandler } from "express";
import type { FlashMessage } from "../types/augment.d.ts";

// Flash messages stored in the session and shown once. Reading only touches
// the session when there is something to consume, so anonymous GETs stay
// unpersisted (saveUninitialized: false).
export const flash: RequestHandler = (req, res, next) => {
  req.flash = (type, text) => {
    const list = req.session.flash ?? [];
    list.push({ type, text });
    req.session.flash = list;
  };
  let consumed: FlashMessage[] | null = null;
  Object.defineProperty(res.locals, "flash", {
    enumerable: true,
    configurable: true,
    get(): FlashMessage[] {
      if (consumed === null) {
        consumed = req.session?.flash ?? [];
        if (req.session?.flash) delete req.session.flash;
      }
      return consumed;
    },
  });
  next();
};

import "express-session";
import type { User } from "../db/types.ts";

export type FlashType = "success" | "error" | "info";
export interface FlashMessage {
  type: FlashType;
  text: string;
}

declare module "express-session" {
  interface SessionData {
    userId?: string;
    flash?: FlashMessage[];
  }
}

declare global {
  namespace Express {
    interface Request {
      flash(type: FlashType, text: string): void;
      user?: User;
    }
  }
}

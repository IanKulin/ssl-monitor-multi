import { APP_NAME } from "../../constants.ts";
import { wrap, type SystemEmail } from "./common.ts";

export function deletedEmail(baseUrl: string): SystemEmail {
  return wrap(
    baseUrl,
    `Your ${APP_NAME} account was deleted`,
    [
      `Your ${APP_NAME} account and all its sites, settings and results have been permanently deleted.`,
    ],
    `<p>Your ${APP_NAME} account and all its sites, settings and results have been permanently deleted.</p>`,
  );
}

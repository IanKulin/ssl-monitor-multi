import Logger from "@iankulin/logger";

// One shared instance. Never log tokens, codes or secrets.
const logger = new Logger({
  level: process.env.NODE_ENV === "development" ? "debug" : "info",
  format: process.env.NODE_ENV === "development" ? "simple" : "json",
});

export default logger;

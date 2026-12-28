// Pure configuration loader (spec §3). Takes an env object rather than reading
// process.env so it unit-tests without booting the app. Fails closed: every
// problem is collected and thrown in one error.

export const MIN_SECRET_LEN = 32;
export const DEFAULT_POSTMARK_API_URL = "https://api.postmarkapp.com";

export type TrustProxy = number | boolean | string;

export interface HostMapEntry {
  ip: string;
  port: number;
}

export interface Config {
  port: number;
  dbDir: string;
  nodeEnv: string;
  trustProxy: TrustProxy;
  secureCookie: boolean;
  sessionSecret: string;
  cookieSecret: string;
  csrfSecret: string;
  encryptionKey: Buffer;
  appBaseUrl: string;
  systemPostmarkToken: string;
  systemPostmarkFrom: string;
  systemPostmarkStream: string;
  postmarkApiUrl: string;
  adminEmails: ReadonlySet<string>;
  scanIntervalHours: number;
  scanConcurrency: number;
  maxSitesPerUser: number;
  registrationOpen: boolean;
  allowPrivateTargets: boolean;
  testHostMap: ReadonlyMap<string, HostMapEntry>;
}

export interface LoadedConfig {
  config: Config;
  warnings: string[];
}

export class ConfigError extends Error {
  errors: string[];
  constructor(errors: string[]) {
    super(`Invalid configuration:\n  - ${errors.join("\n  - ")}`);
    this.name = "ConfigError";
    this.errors = errors;
  }
}

// Hop counts must be numbers: Express treats a string as an IP/subnet list.
export function parseTrustProxy(v: string): TrustProxy {
  const t = v.trim();
  if (/^\d+$/.test(t)) return Number(t);
  if (t.toLowerCase() === "true") return true;
  if (t.toLowerCase() === "false") return false;
  return t;
}

export function resolveTrustProxy(raw: string | undefined): TrustProxy {
  if (raw === undefined || raw.trim() === "") {
    throw new Error(
      "TRUST_PROXY must be set explicitly — there is no safe default. " +
        "Use 0 if the app is exposed directly to clients, or 1 if it sits behind a " +
        "single reverse proxy.",
    );
  }
  return parseTrustProxy(raw);
}

export function checkSecret(
  name: string,
  raw: string | undefined,
  errors: string[],
): string {
  if (!raw || raw.length < MIN_SECRET_LEN) {
    errors.push(
      `${name} must be set and at least ${MIN_SECRET_LEN} characters`,
    );
    return "";
  }
  return raw;
}

function required(
  name: string,
  raw: string | undefined,
  errors: string[],
): string {
  const v = raw?.trim() ?? "";
  if (v === "") errors.push(`${name} must be set`);
  return v;
}

function intInRange(
  name: string,
  raw: string | undefined,
  def: number,
  min: number,
  max: number,
  errors: string[],
): number {
  if (raw === undefined || raw.trim() === "") return def;
  const t = raw.trim();
  if (!/^-?\d+$/.test(t)) {
    errors.push(`${name} must be an integer`);
    return def;
  }
  const n = Number(t);
  if (n < min || n > max) {
    errors.push(
      max === Number.MAX_SAFE_INTEGER
        ? `${name} must be at least ${min}`
        : `${name} must be between ${min} and ${max}`,
    );
    return def;
  }
  return n;
}

const IP_PORT = /^(\d{1,3}(?:\.\d{1,3}){3}|\[[0-9a-fA-F:.]+\]):(\d{1,5})$/;

export function parseTestHostMap(raw: string): Map<string, HostMapEntry> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("TEST_HOST_MAP must be valid JSON");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(
      'TEST_HOST_MAP must be a JSON object of { "hostname": "ip:port" }',
    );
  }
  const map = new Map<string, HostMapEntry>();
  for (const [host, value] of Object.entries(parsed)) {
    const m = typeof value === "string" ? IP_PORT.exec(value) : null;
    const port = m ? Number(m[2]) : 0;
    if (!m || port < 1 || port > 65535) {
      throw new Error(`TEST_HOST_MAP entry for "${host}" must be "ip:port"`);
    }
    map.set(host.toLowerCase(), { ip: m[1].replace(/^\[|\]$/g, ""), port });
  }
  return map;
}

export function loadConfig(env: NodeJS.ProcessEnv): LoadedConfig {
  const errors: string[] = [];
  const warnings: string[] = [];

  const nodeEnv = env.NODE_ENV?.trim() || "production";
  const isTest = nodeEnv === "test";

  let trustProxy: TrustProxy = false;
  try {
    trustProxy = resolveTrustProxy(env.TRUST_PROXY);
  } catch (err) {
    errors.push((err as Error).message);
  }

  const sessionSecret = checkSecret(
    "SESSION_SECRET",
    env.SESSION_SECRET,
    errors,
  );
  const cookieSecret = checkSecret("COOKIE_SECRET", env.COOKIE_SECRET, errors);
  const csrfSecret = checkSecret("CSRF_SECRET", env.CSRF_SECRET, errors);

  const keyHex = env.ENCRYPTION_KEY?.trim() ?? "";
  if (!/^[0-9a-fA-F]{64}$/.test(keyHex)) {
    errors.push("ENCRYPTION_KEY must be a 64-character hex string (32 bytes)");
  }
  const encryptionKey = Buffer.from(
    /^[0-9a-fA-F]{64}$/.test(keyHex) ? keyHex : "",
    "hex",
  );

  const appBaseUrl = required("APP_BASE_URL", env.APP_BASE_URL, errors);
  if (appBaseUrl !== "") {
    let ok: boolean;
    try {
      const u = new URL(appBaseUrl);
      ok =
        (u.protocol === "http:" || u.protocol === "https:") &&
        !appBaseUrl.endsWith("/");
    } catch {
      ok = false;
    }
    if (!ok) {
      errors.push(
        "APP_BASE_URL must be an absolute http(s) URL with no trailing slash, e.g. https://sslmonitor.example.com",
      );
    }
  }

  const systemPostmarkToken = required(
    "SYSTEM_POSTMARK_TOKEN",
    env.SYSTEM_POSTMARK_TOKEN,
    errors,
  );
  const systemPostmarkFrom = required(
    "SYSTEM_POSTMARK_FROM",
    env.SYSTEM_POSTMARK_FROM,
    errors,
  );
  const systemPostmarkStream = env.SYSTEM_POSTMARK_STREAM?.trim() || "outbound";

  let postmarkApiUrl = DEFAULT_POSTMARK_API_URL;
  const rawPostmarkUrl = env.POSTMARK_API_URL?.trim();
  if (rawPostmarkUrl) {
    if (isTest) postmarkApiUrl = rawPostmarkUrl.replace(/\/+$/, "");
    else
      warnings.push(
        "POSTMARK_API_URL is set but NODE_ENV is not test; ignoring it",
      );
  }

  let testHostMap = new Map<string, HostMapEntry>();
  const rawHostMap = env.TEST_HOST_MAP?.trim();
  if (rawHostMap) {
    if (isTest) {
      try {
        testHostMap = parseTestHostMap(rawHostMap);
      } catch (err) {
        errors.push((err as Error).message);
      }
    } else {
      warnings.push(
        "TEST_HOST_MAP is set but NODE_ENV is not test; ignoring it",
      );
    }
  }

  const allowPrivateTargets = env.ALLOW_PRIVATE_TARGETS?.trim() === "true";
  if (allowPrivateTargets) {
    warnings.push(
      "ALLOW_PRIVATE_TARGETS=true: SSRF address filtering is DISABLED (dev/test only)",
    );
  }

  const port = intInRange("PORT", env.PORT, 3000, 0, 65535, errors);
  const scanIntervalHours = intInRange(
    "SCAN_INTERVAL_HOURS",
    env.SCAN_INTERVAL_HOURS,
    24,
    1,
    168,
    errors,
  );
  const scanConcurrency = intInRange(
    "SCAN_CONCURRENCY",
    env.SCAN_CONCURRENCY,
    10,
    1,
    100,
    errors,
  );
  const maxSitesPerUser = intInRange(
    "MAX_SITES_PER_USER",
    env.MAX_SITES_PER_USER,
    25,
    1,
    Number.MAX_SAFE_INTEGER,
    errors,
  );

  const adminEmails = new Set(
    (env.ADMIN_EMAILS ?? "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter((e) => e !== ""),
  );

  if (errors.length > 0) throw new ConfigError(errors);

  const config: Config = Object.freeze({
    port,
    dbDir: env.DB_DIR?.trim() || "data",
    nodeEnv,
    trustProxy,
    secureCookie: env.SECURE_COOKIE !== "false",
    sessionSecret,
    cookieSecret,
    csrfSecret,
    encryptionKey,
    appBaseUrl,
    systemPostmarkToken,
    systemPostmarkFrom,
    systemPostmarkStream,
    postmarkApiUrl,
    adminEmails,
    scanIntervalHours,
    scanConcurrency,
    maxSitesPerUser,
    registrationOpen: env.REGISTRATION_OPEN?.trim() !== "false",
    allowPrivateTargets,
    testHostMap,
  });
  return { config, warnings };
}

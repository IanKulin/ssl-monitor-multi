// Fixed values. Side-effect free so scripts can import it without a full env.

export const BCRYPT_COST = 12;

export const MINUTE_MS = 60 * 1000;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

export const PENDING_EXPIRY_MS = 24 * HOUR_MS;
export const RESET_EXPIRY_MS = HOUR_MS;
export const RESEND_COOLDOWN_MS = 60 * 1000;
export const MAX_VERIFY_ATTEMPTS = 5;
export const MANUAL_SCAN_COOLDOWN_MS = 10 * MINUTE_MS;
export const SCHEDULER_TICK_MS = 15 * MINUTE_MS;
export const HOUSEKEEPING_INTERVAL_MS = HOUR_MS;
export const NOTIFICATION_LOG_KEEP = 100;
export const RECENT_DELIVERIES = 20;

export const SESSION_MAX_AGE_MS = 30 * DAY_MS;
export const SHUTDOWN_TIMEOUT_MS = 9_000;

export const CERT_CHECK_TIMEOUT_MS = 10_000;
export const HTTP_SEND_TIMEOUT_MS = 10_000;
export const NTFY_MAX_BODY_BYTES = 4 * 1024;

export const PASSWORD_MIN_BYTES = 10;
export const PASSWORD_MAX_BYTES = 72;
export const EMAIL_MAX_LEN = 254;
export const SITE_NAME_MAX_LEN = 100;

export const DEFAULT_WARNING_DAYS = 28;
export const DEFAULT_CRITICAL_DAYS = 7;

export const APP_NAME = "SSL Monitor";

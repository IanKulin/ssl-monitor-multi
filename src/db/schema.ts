// Schema from spec §4.1, verbatim.
export const APP_SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id                  TEXT PRIMARY KEY,
  email               TEXT NOT NULL UNIQUE COLLATE NOCASE, -- the verified address
  password_hash       TEXT NOT NULL,
  created_at          TEXT NOT NULL,
  last_login_at       TEXT,
  disabled_at         TEXT,               -- set by admin; blocks login and scanning
  max_sites           INTEGER,            -- NULL = use MAX_SITES_PER_USER
  status_token        TEXT NOT NULL UNIQUE, -- for /status/:token (§8.6)
  last_scan_at        TEXT,               -- last completed full scan (§10)
  last_manual_scan_at TEXT
);

-- Registrations awaiting email confirmation. Not a user until confirmed.
CREATE TABLE IF NOT EXISTS pending_registrations (
  id              TEXT PRIMARY KEY,
  email           TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash   TEXT NOT NULL,
  code_hash       TEXT NOT NULL,          -- sha256 of the 6-digit code
  link_token_hash TEXT NOT NULL UNIQUE,   -- sha256 of the 32-byte link token
  attempts        INTEGER NOT NULL DEFAULT 0,
  last_sent_at    TEXT NOT NULL,          -- for the resend cooldown (§5.3)
  created_at      TEXT NOT NULL,
  expires_at      TEXT NOT NULL
);

-- At most one live reset token per user: a new request replaces the old one (§6.2).
CREATE TABLE IF NOT EXISTS password_resets (
  token_hash TEXT PRIMARY KEY,            -- sha256 of the 32-byte token
  user_id    TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_settings (
  user_id            TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  warning_days       INTEGER NOT NULL DEFAULT 28,
  critical_days      INTEGER NOT NULL DEFAULT 7,
  email_on_warning   INTEGER NOT NULL DEFAULT 0,
  email_on_critical  INTEGER NOT NULL DEFAULT 0,
  postmark_token_enc TEXT,                -- AES-256-GCM, NULL = not configured
  postmark_from      TEXT,
  postmark_stream    TEXT,                -- NULL = 'outbound'
  ntfy_on_warning    INTEGER NOT NULL DEFAULT 0,
  ntfy_on_critical   INTEGER NOT NULL DEFAULT 0,
  ntfy_url_enc       TEXT                 -- AES-256-GCM, NULL = not configured
);

CREATE TABLE IF NOT EXISTS sites (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  hostname   TEXT NOT NULL,               -- normalised, lower-case, no scheme/path
  enabled    INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  UNIQUE (user_id, hostname)
);
CREATE INDEX IF NOT EXISTS sites_user ON sites(user_id);

-- Latest result per site (history is out of scope for v1).
-- A row has either error set, or expiry_date/days_left/key_type/chain_valid set.
CREATE TABLE IF NOT EXISTS scan_results (
  site_id     TEXT PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE,
  checked_at  TEXT NOT NULL,
  expiry_date TEXT,
  days_left   INTEGER,
  key_type    TEXT,
  chain_valid INTEGER,                    -- socket.authorized (§9.3)
  chain_error TEXT,                       -- socket.authorizationError, e.g. CERT_HAS_EXPIRED
  error       TEXT                        -- connection/handshake failure; other fields NULL
);

-- Last status we notified on, per site (replaces notifications.json).
CREATE TABLE IF NOT EXISTS notification_state (
  site_id     TEXT PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE,
  last_status TEXT NOT NULL CHECK (last_status IN ('normal','warning','critical')),
  updated_at  TEXT NOT NULL
);

-- Delivery log, for the user's settings page, the admin page and debugging.
CREATE TABLE IF NOT EXISTS notification_log (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  site_id    TEXT REFERENCES sites(id) ON DELETE SET NULL,
  site_name  TEXT,                        -- snapshot, so the log still reads after a site is deleted
  channel    TEXT NOT NULL CHECK (channel IN ('email','ntfy')),
  status     TEXT NOT NULL CHECK (status IN ('warning','critical','test')),
  ok         INTEGER NOT NULL,
  detail     TEXT,                        -- error message or HTTP status
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS notification_log_user ON notification_log(user_id, created_at);
`;

// Session store (spec §4.2): the playbook's hand-written store plus user_id.
export const SESSION_SCHEMA = `
CREATE TABLE IF NOT EXISTS sessions (
  sid        TEXT PRIMARY KEY,
  sess       TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  user_id    TEXT
);
CREATE INDEX IF NOT EXISTS sessions_expires ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
`;

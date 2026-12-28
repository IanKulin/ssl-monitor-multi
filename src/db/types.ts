export interface User {
  id: string;
  email: string;
  password_hash: string;
  created_at: string;
  last_login_at: string | null;
  disabled_at: string | null;
  max_sites: number | null;
  status_token: string;
  last_scan_at: string | null;
  last_manual_scan_at: string | null;
}

export interface PendingRegistration {
  id: string;
  email: string;
  password_hash: string;
  code_hash: string;
  link_token_hash: string;
  attempts: number;
  last_sent_at: string;
  created_at: string;
  expires_at: string;
}

export interface PasswordReset {
  token_hash: string;
  user_id: string;
  created_at: string;
  expires_at: string;
}

export interface UserSettings {
  user_id: string;
  warning_days: number;
  critical_days: number;
  email_on_warning: number;
  email_on_critical: number;
  postmark_token_enc: string | null;
  postmark_from: string | null;
  postmark_stream: string | null;
  ntfy_on_warning: number;
  ntfy_on_critical: number;
  ntfy_url_enc: string | null;
}

export interface Site {
  id: string;
  user_id: string;
  name: string;
  hostname: string;
  enabled: number;
  created_at: string;
}

export interface ScanResult {
  site_id: string;
  checked_at: string;
  expiry_date: string | null;
  days_left: number | null;
  key_type: string | null;
  chain_valid: number | null;
  chain_error: string | null;
  error: string | null;
}

// A site joined with its (optional) latest result.
export interface SiteWithResult {
  id: string;
  name: string;
  hostname: string;
  enabled: number;
  checked_at: string | null;
  expiry_date: string | null;
  days_left: number | null;
  key_type: string | null;
  chain_valid: number | null;
  chain_error: string | null;
  error: string | null;
}

export type Status = "normal" | "warning" | "critical";
export type LogStatus = "warning" | "critical" | "test";
export type Channel = "email" | "ntfy";

export interface NotificationLogRow {
  id: string;
  user_id: string;
  site_id: string | null;
  site_name: string | null;
  channel: Channel;
  status: LogStatus;
  ok: number;
  detail: string | null;
  created_at: string;
}

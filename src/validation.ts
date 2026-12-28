import {
  EMAIL_MAX_LEN,
  PASSWORD_MAX_BYTES,
  PASSWORD_MIN_BYTES,
} from "./constants.ts";

// Pragmatic local@domain.tld, no whitespace or control characters.
const EMAIL_RE = /^[^\s@\p{Cc}]+@[^\s@\p{Cc}]+\.[^\s@\p{Cc}]+$/u;

export function normaliseEmail(raw: unknown): string {
  return typeof raw === "string" ? raw.trim() : "";
}

export function emailError(email: string): string | null {
  if (email === "") return "Enter your email address.";
  if (email.length > EMAIL_MAX_LEN) return "That email address is too long.";
  if (!EMAIL_RE.test(email))
    return "Enter a valid email address, like name@example.com.";
  return null;
}

// bcrypt truncates past 72 bytes, so reject rather than silently truncate (§5.1).
export function passwordError(password: string): string | null {
  const bytes = Buffer.byteLength(password, "utf8");
  if (bytes < PASSWORD_MIN_BYTES) {
    return `Use a password of at least ${PASSWORD_MIN_BYTES} characters.`;
  }
  if (bytes > PASSWORD_MAX_BYTES) {
    return `That password is too long (the limit is ${PASSWORD_MAX_BYTES} bytes; accented letters and emoji count as more than one).`;
  }
  return null;
}

export function newPasswordErrors(password: string, confirm: string): string[] {
  const errors: string[] = [];
  const pe = passwordError(password);
  if (pe) errors.push(pe);
  else if (password !== confirm) errors.push("The two passwords don't match.");
  return errors;
}

export function str(raw: unknown): string {
  return typeof raw === "string" ? raw : "";
}

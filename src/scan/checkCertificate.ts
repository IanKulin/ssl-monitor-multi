import { X509Certificate } from "node:crypto";
import tls, { type TLSSocket } from "node:tls";
import { CERT_CHECK_TIMEOUT_MS, DAY_MS } from "../constants.ts";
import {
  DestinationNotAllowed,
  resolveVetted,
  type SafeConnectOptions,
} from "./safeConnect.ts";

export type CertCheckResult =
  | { error: string }
  | {
      expiry_date: string;
      days_left: number;
      key_type: string;
      chain_valid: 0 | 1;
      chain_error: string | null;
    };

export interface CheckOptions {
  now?: () => Date;
  timeoutMs?: number;
  safe: SafeConnectOptions;
  // Test-only: extra trusted CAs (the app process uses NODE_EXTRA_CA_CERTS).
  extraCa?: string[];
}

export function daysLeft(notAfter: Date, now: Date): number {
  return Math.floor((notAfter.getTime() - now.getTime()) / DAY_MS);
}

const CURVE_BITS: Record<string, number> = {
  prime256v1: 256,
  "P-256": 256,
  secp384r1: 384,
  "P-384": 384,
  secp521r1: 521,
  "P-521": 521,
};

export function keyTypeOf(cert: tls.PeerCertificate): string {
  try {
    const key = new X509Certificate(cert.raw).publicKey;
    const type = key.asymmetricKeyType;
    const details = key.asymmetricKeyDetails ?? {};
    if (type === "rsa" || type === "rsa-pss") {
      return `RSA ${cert.bits ?? details.modulusLength ?? "?"}`;
    }
    if (type === "ec") {
      const curve =
        cert.asn1Curve ?? cert.nistCurve ?? details.namedCurve ?? "";
      return `EC ${cert.bits ?? CURVE_BITS[curve] ?? curve}`;
    }
    if (type === "ed25519") return "Ed25519";
    if (type === "ed448") return "Ed448";
    return type ?? "unknown";
  } catch {
    if (cert.bits) return `${cert.asn1Curve ? "EC" : "RSA"} ${cert.bits}`;
    return "unknown";
  }
}

function describeError(err: unknown, timeoutMs: number): string {
  if (err instanceof DestinationNotAllowed) return "Destination not allowed";
  const e = err as NodeJS.ErrnoException;
  if (e?.name === "TimeoutError") return `Timed out after ${timeoutMs / 1000}s`;
  switch (e?.code) {
    case "ENOTFOUND":
    case "EAI_AGAIN":
    case "EAI_NODATA":
      return `DNS lookup failed (${e.code})`;
    case "ECONNREFUSED":
      return "Connection refused";
    case "ECONNRESET":
      return "Connection reset";
    case "EHOSTUNREACH":
    case "ENETUNREACH":
      return `Host unreachable (${e.code})`;
    default:
      return e?.code ? `${e.code}: ${e.message}` : (e?.message ?? String(err));
  }
}

// TLS connect to the vetted IP with SNI = hostname. The chain is not enforced
// during the handshake, so expired/self-signed/mismatched certs still report
// their expiry (§9.3). One timeout covers DNS, connect and handshake.
export async function checkCertificate(
  hostname: string,
  opts: CheckOptions,
): Promise<CertCheckResult> {
  const timeoutMs = opts.timeoutMs ?? CERT_CHECK_TIMEOUT_MS;
  let socket: TLSSocket | undefined;
  let timer: NodeJS.Timeout | undefined;
  let finished = false;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () =>
        reject(Object.assign(new Error("Timed out"), { name: "TimeoutError" })),
      timeoutMs,
    );
  });

  const attempt = async (): Promise<CertCheckResult> => {
    const vetted = await resolveVetted(hostname, opts.safe);
    // The timeout may have fired during DNS: don't open a socket nobody will close.
    if (finished) throw new Error("aborted");
    const cert = await new Promise<{ cert: tls.PeerCertificate; s: TLSSocket }>(
      (resolve, reject) => {
        const s = tls.connect({
          host: vetted.address,
          port: vetted.port ?? 443,
          servername: hostname,
          rejectUnauthorized: false,
          ALPNProtocols: ["http/1.1"],
          ca: opts.extraCa
            ? [...tls.rootCertificates, ...opts.extraCa]
            : undefined,
        });
        socket = s;
        s.once("secureConnect", () =>
          resolve({ cert: s.getPeerCertificate(), s }),
        );
        s.once("error", reject);
      },
    );
    const peer = cert.cert;
    if (!peer || !peer.valid_to) return { error: "No certificate presented" };
    const notAfter = new Date(peer.valid_to);
    const now = (opts.now ?? (() => new Date()))();
    return {
      expiry_date: notAfter.toISOString(),
      days_left: daysLeft(notAfter, now),
      key_type: keyTypeOf(peer),
      chain_valid: cert.s.authorized ? 1 : 0,
      chain_error: cert.s.authorized
        ? null
        : String(cert.s.authorizationError ?? "UNKNOWN"),
    };
  };

  try {
    return await Promise.race([attempt(), timeout]);
  } catch (err) {
    return { error: describeError(err, timeoutMs) };
  } finally {
    finished = true;
    clearTimeout(timer);
    socket?.destroy();
  }
}

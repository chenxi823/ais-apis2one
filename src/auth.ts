import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { getConnInfo } from "@hono/node-server/conninfo";
import type { Context } from "hono";

export const SESSION_COOKIE_NAME = "ais_admin_session";

export function safeEqual(a: string, b: string): boolean {
  const hashA = createHash("sha256").update(a).digest();
  const hashB = createHash("sha256").update(b).digest();
  return timingSafeEqual(hashA, hashB);
}

function deriveSessionSecret(adminKey: string): Buffer {
  return createHmac("sha256", adminKey).update("ais-apis2one-session-v1").digest();
}

export function createSessionToken(adminKey: string, ttlMs: number, now = Date.now()): string {
  const payload = Buffer.from(
    JSON.stringify({
      exp: now + ttlMs,
      nonce: randomBytes(12).toString("base64url"),
    }),
    "utf8"
  ).toString("base64url");

  const sig = createHmac("sha256", deriveSessionSecret(adminKey))
    .update(payload)
    .digest("base64url");

  return `${payload}.${sig}`;
}

export function verifySessionToken(
  token: string | undefined,
  adminKey: string,
  now = Date.now()
): boolean {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  if (!payload || !sig) return false;

  const expectedSig = createHmac("sha256", deriveSessionSecret(adminKey))
    .update(payload)
    .digest("base64url");
  if (!safeEqual(sig, expectedSig)) return false;

  try {
    const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      exp?: unknown;
    };
    return typeof decoded.exp === "number" && Number.isFinite(decoded.exp) && decoded.exp > now;
  } catch {
    return false;
  }
}

export function parseCookie(cookieHeader: string | undefined, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      return part.slice(idx + 1).trim();
    }
  }
  return undefined;
}

export function isHttpsRequest(c: Context): boolean {
  const forwardedProto = c.req.header("x-forwarded-proto");
  if (forwardedProto) {
    const first = forwardedProto.split(",")[0]?.trim().toLowerCase();
    if (first === "https") return true;
  }
  return c.req.url.toLowerCase().startsWith("https://");
}

export function formatSessionCookie(value: string, maxAgeSeconds: number, secure: boolean): string {
  const attrs = [
    `${SESSION_COOKIE_NAME}=${value}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
  ];
  if (secure) attrs.push("Secure");
  return attrs.join("; ");
}

export function extractBearerToken(authHeader: string | undefined): string | undefined {
  if (!authHeader) return undefined;
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  return match?.[1]?.trim() || undefined;
}

export function extractProxyApiKey(c: Context): string | undefined {
  const goog = c.req.header("x-goog-api-key")?.trim();
  if (goog) return goog;

  const xApiKey = c.req.header("x-api-key")?.trim();
  if (xApiKey) return xApiKey;

  const bearer = extractBearerToken(c.req.header("authorization"));
  if (bearer) return bearer;

  const queryKey = c.req.query("key")?.trim();
  if (queryKey) return queryKey;

  return undefined;
}

export function isAdminAuthenticated(c: Context, adminKey: string, now = Date.now()): boolean {
  const headerKey =
    c.req.header("x-api-key")?.trim() || extractBearerToken(c.req.header("authorization"));
  if (headerKey && safeEqual(headerKey, adminKey)) {
    return true;
  }

  const sessionToken = parseCookie(c.req.header("cookie"), SESSION_COOKIE_NAME);
  return verifySessionToken(sessionToken, adminKey, now);
}

export function getClientIp(c: Context, trustProxy: boolean): string {
  if (trustProxy) {
    const forwarded = c.req.header("x-forwarded-for")?.split(",").at(-1)?.trim();
    if (forwarded && isIP(forwarded)) return forwarded;
  }
  if (c.env?.incoming || c.env?.server?.incoming) {
    return getConnInfo(c).remote.address ?? "local";
  }
  return "local";
}

interface LoginBucket {
  timestamps: number[];
}

export class LoginRateLimiter {
  private readonly buckets = new Map<string, LoginBucket>();

  constructor(
    private readonly maxAttempts = 10,
    private readonly windowMs = 15 * 60 * 1000
  ) {}

  check(ip: string, now = Date.now()): { allowed: boolean; retryAfterSec: number } {
    this.pruneIfLarge(now);
    const bucket = this.buckets.get(ip);
    if (!bucket) return { allowed: true, retryAfterSec: 0 };

    const cutoff = now - this.windowMs;
    bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);
    if (bucket.timestamps.length === 0) {
      this.buckets.delete(ip);
      return { allowed: true, retryAfterSec: 0 };
    }

    if (bucket.timestamps.length >= this.maxAttempts) {
      const oldest = bucket.timestamps[0]!;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      return { allowed: false, retryAfterSec };
    }

    return { allowed: true, retryAfterSec: 0 };
  }

  recordFailure(ip: string, now = Date.now()): void {
    const bucket = this.buckets.get(ip) ?? { timestamps: [] };
    const cutoff = now - this.windowMs;
    bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);
    bucket.timestamps.push(now);
    this.buckets.set(ip, bucket);
  }

  clear(ip: string): void {
    this.buckets.delete(ip);
  }

  private pruneIfLarge(now: number): void {
    if (this.buckets.size < 500) return;
    const cutoff = now - this.windowMs;
    for (const [ip, bucket] of this.buckets.entries()) {
      bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);
      if (bucket.timestamps.length === 0) {
        this.buckets.delete(ip);
      }
    }
  }
}

import { resolve } from "node:path";

export interface AppConfig {
  authKey: string;
  adminKey: string;
  port: number;
  host: string;
  trustProxy: boolean;
  dbPath: string;
  geminiApiBase: string;
  upstreamProxy?: string;
  keyMinIntervalMs: number;
  defaultCooldownMs: number;
  dailyQuotaCooldownMs: number;
  transientCooldownMs: number;
  overloadCooldownMs: number;
  maxRetryKeys: number;
  requestTimeoutMs: number;
  firstByteTimeoutMs: number;
  streamIdleTimeoutMs: number;
  raceInitialConcurrency: number;
  raceMaxConcurrency: number;
  hedgeDelayMs: number;
  sessionTtlMs: number;
  defaultGeminiKeys: string[];
}

function parseIntEnv(
  env: Record<string, string | undefined>,
  name: string,
  defaultValue: number,
  min: number,
  max: number
): number {
  const raw = env[name]?.trim();
  if (!raw) return defaultValue;
  const parsed = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  return parsed;
}

function parseHttpUrl(value: string, name: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`${name} must be a valid URL`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`${name} must use http:// or https://`);
  }
  return value.replace(/\/+$/, "");
}

export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const authKey = env.AUTH_KEY?.trim();
  if (!authKey) {
    throw new Error("AUTH_KEY environment variable is required");
  }

  const adminKey = env.ADMIN_KEY?.trim() || authKey;
  const port = parseIntEnv(env, "PORT", 3060, 1, 65535);
  const host = env.HOST?.trim() || "127.0.0.1";
  const dbPathRaw = env.DB_PATH?.trim() || "./data/ais-proxy.db";
  const dbPath = dbPathRaw === ":memory:" ? ":memory:" : resolve(dbPathRaw);

  const geminiApiBase = parseHttpUrl(
    env.GEMINI_API_BASE?.trim() || "https://generativelanguage.googleapis.com",
    "GEMINI_API_BASE"
  );

  const proxyRaw = env.UPSTREAM_PROXY?.trim();
  const upstreamProxy = proxyRaw ? parseHttpUrl(proxyRaw, "UPSTREAM_PROXY") : undefined;

  const defaultKeysRaw = env.DEFAULT_GEMINI_KEYS?.trim() ?? "";
  const defaultGeminiKeys = defaultKeysRaw
    ? defaultKeysRaw
        .split(/[\r\n,]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

  const raceInitialConcurrency = parseIntEnv(env, "RACE_INITIAL_CONCURRENCY", 3, 1, 10);
  const raceMaxConcurrency = Math.max(
    raceInitialConcurrency,
    parseIntEnv(env, "RACE_MAX_CONCURRENCY", 5, 1, 15)
  );

  return {
    authKey,
    adminKey,
    port,
    host,
    trustProxy: env.TRUST_PROXY?.trim() === "1",
    dbPath,
    geminiApiBase,
    upstreamProxy,
    keyMinIntervalMs: parseIntEnv(env, "KEY_MIN_INTERVAL_MS", 200, 0, 60_000),
    defaultCooldownMs: parseIntEnv(env, "DEFAULT_COOLDOWN_MS", 60_000, 1_000, 86_400_000),
    dailyQuotaCooldownMs: parseIntEnv(env, "DAILY_QUOTA_COOLDOWN_MS", 1_800_000, 5_000, 86_400_000),
    transientCooldownMs: parseIntEnv(env, "TRANSIENT_COOLDOWN_MS", 15_000, 1_000, 3_600_000),
    overloadCooldownMs: parseIntEnv(env, "OVERLOAD_COOLDOWN_MS", 5_000, 500, 3_600_000),
    maxRetryKeys: parseIntEnv(env, "MAX_RETRY_KEYS", 25, 1, 100),
    requestTimeoutMs: parseIntEnv(env, "REQUEST_TIMEOUT_MS", 600_000, 5_000, 1_800_000),
    firstByteTimeoutMs: parseIntEnv(env, "FIRST_BYTE_TIMEOUT_MS", 120_000, 1_000, 1_800_000),
    streamIdleTimeoutMs: parseIntEnv(env, "STREAM_IDLE_TIMEOUT_MS", 60_000, 5_000, 1_800_000),
    raceInitialConcurrency,
    raceMaxConcurrency,
    hedgeDelayMs: parseIntEnv(env, "HEDGE_DELAY_MS", 4_000, 0, 120_000),
    sessionTtlMs: parseIntEnv(env, "SESSION_TTL_MS", 7 * 24 * 60 * 60 * 1000, 60_000, 365 * 24 * 60 * 60 * 1000),
    defaultGeminiKeys,
  };
}

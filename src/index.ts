import { existsSync } from "node:fs";
import { serve } from "@hono/node-server";
import { Agent, ProxyAgent, fetch as undiciFetch, type Dispatcher } from "undici";
import { ActivityLog } from "./activity-log.js";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { KeyStore } from "./database.js";
import { KeyPool, maskApiKey, validateApiKeyFormat, type FetchLike } from "./key-pool.js";

// Automatically load .env for local / native runs (never overrides existing environment variables)
if (existsSync(".env") && typeof process.loadEnvFile === "function") {
  try {
    process.loadEnvFile(".env");
  } catch (err) {
    console.warn(`[Init] Skipped loading .env: ${err instanceof Error ? err.message : String(err)}`);
  }
}

const config = loadConfig();
const store = new KeyStore(config.dbPath);
const keyPool = new KeyPool(store, config);
const activityLog = new ActivityLog(50);

const initialKeys = config.defaultGeminiKeys.filter((rawKey) => {
  const check = validateApiKeyFormat(rawKey);
  if (!check.valid) {
    console.warn(`[Init] Skipped invalid DEFAULT_GEMINI_KEYS entry: ${check.reason}`);
  }
  return check.valid;
});
const imported = store.seedInitialUpstreamKeys(initialKeys);
for (const key of imported) {
  console.log(`[Init] Imported initial key: ${maskApiKey(key.apiKey)}`);
}
if (imported.length > 0) {
  console.log(`[Init] Auto-imported ${imported.length} key(s) from DEFAULT_GEMINI_KEYS`);
}

const undiciHeadersTimeoutMs = Math.max(
  300_000,
  config.firstByteTimeoutMs + 10_000,
  config.requestTimeoutMs + 10_000
);
const undiciBodyTimeoutMs = Math.max(300_000, config.streamIdleTimeoutMs + 10_000);
const dispatcher: Dispatcher = config.upstreamProxy
  ? new ProxyAgent({
      uri: config.upstreamProxy,
      headersTimeout: undiciHeadersTimeoutMs,
      bodyTimeout: undiciBodyTimeoutMs,
    })
  : new Agent({
      headersTimeout: undiciHeadersTimeoutMs,
      bodyTimeout: undiciBodyTimeoutMs,
    });
const fetchFn: FetchLike = (input, init) =>
  undiciFetch(input, init as Parameters<typeof undiciFetch>[1]) as unknown as Promise<Response>;

const app = createApp({
  config,
  store,
  keyPool,
  activityLog,
  fetchFn,
  dispatcher,
});

const server = serve(
  {
    fetch: app.fetch,
    port: config.port,
    hostname: config.host,
  },
  (info) => {
    console.log(`ais-apis2one listening on http://${info.address}:${info.port}`);
    console.log(`Web UI: http://${info.address}:${info.port}/ui`);
    console.log(`SQLite database: ${config.dbPath}`);
    console.log(`Upstream base: ${config.geminiApiBase}${config.upstreamProxy ? " (via UPSTREAM_PROXY)" : ""}`);
    console.log(
      `Race & timeouts: concurrency=${config.raceInitialConcurrency}->${config.raceMaxConcurrency} (hedge=${config.hedgeDelayMs}ms, maxRetry=${config.maxRetryKeys}), firstByte=${config.firstByteTimeoutMs}ms, total=${config.requestTimeoutMs}ms, streamIdle=${config.streamIdleTimeoutMs}ms`
    );
  }
);

let shuttingDown = false;
function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}, shutting down gracefully...`);
  server.close(() => {
    store.close();
    void dispatcher.close().finally(() => process.exit(0));
  });
  setTimeout(() => {
    store.close();
    process.exit(0);
  }, 5_000).unref();
}

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));

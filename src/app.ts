import { randomBytes } from "node:crypto";
import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import { trimTrailingSlash } from "hono/trailing-slash";
import type { Dispatcher } from "undici";
import { ActivityLog } from "./activity-log.js";
import {
  LoginRateLimiter,
  createSessionToken,
  extractProxyApiKey,
  formatSessionCookie,
  getClientIp,
  isAdminAuthenticated,
  isHttpsRequest,
  safeEqual,
} from "./auth.js";
import type { AppConfig } from "./config.js";
import type { KeyStore, StoredClientKey } from "./database.js";
import {
  KeyPool,
  maskApiKey,
  parseBatchKeys,
  validateApiKeyFormat,
  type FetchLike,
  type ProbeResult,
} from "./key-pool.js";
import { handleProxyRequest, resolveUpstreamTarget } from "./proxy.js";
import { readLimitedBody } from "./request-body.js";
import { renderAdminUiHtml } from "./ui.js";

export interface AppDependencies {
  config: AppConfig;
  store: KeyStore;
  keyPool: KeyPool;
  activityLog: ActivityLog;
  fetchFn?: FetchLike;
  dispatcher?: Dispatcher;
  loginRateLimiter?: LoginRateLimiter;
}

async function runWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;

  async function next(): Promise<void> {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx]!);
    }
  }

  const runners = Array.from({ length: Math.min(concurrency, items.length) }, () => next());
  await Promise.all(runners);
  return results;
}

function parsePositiveId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const n = Number.parseInt(raw, 10);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

async function readJsonObject(source: Request | Buffer): Promise<Record<string, unknown> | null> {
  try {
    const value: unknown = Buffer.isBuffer(source)
      ? JSON.parse(new TextDecoder().decode(source))
      : await source.json();
    return value && typeof value === "object" && !Array.isArray(value)
      ? value as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

function parseKeyPatch(body: Record<string, unknown>): { name?: string; enabled?: boolean } | { error: string } {
  const patch: { name?: string; enabled?: boolean } = {};
  if (body.name !== undefined) {
    if (typeof body.name !== "string") return { error: "name must be a string" };
    patch.name = body.name;
  }
  if (body.enabled !== undefined) {
    if (typeof body.enabled !== "boolean") return { error: "enabled must be a boolean" };
    patch.enabled = body.enabled;
  }
  return patch;
}

const CLIENT_KEY_RE = /^[\x21-\x7E]{8,256}$/;

function formatClientKeyDto(k: StoredClientKey) {
  return {
    id: k.id,
    token: k.token,
    maskedToken: "*".repeat(Math.min(32, Math.max(16, k.token.length))),
    name: k.name,
    enabled: k.enabled,
    totalRequests: k.totalRequests,
    lastUsedAt: k.lastUsedAt > 0 ? new Date(k.lastUsedAt).toISOString() : null,
    createdAt: new Date(k.createdAt).toISOString(),
  };
}

function parseTimestampParam(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d{10,16}$/.test(trimmed)) {
    const n = Number.parseInt(trimmed, 10);
    return Number.isFinite(n) ? n : null;
  }
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? ms : null;
}

function resolveUsageWindow(
  range: string,
  fromParam: string | undefined,
  toParam: string | undefined,
  tzOffsetMinRaw: string | undefined,
  now = Date.now()
): { range: string; from: number; to: number; bucketMs: number } | { error: string } {
  const tzParsed = tzOffsetMinRaw ? Number.parseInt(tzOffsetMinRaw, 10) : 0;
  const tzOffsetMin =
    Number.isFinite(tzParsed) && tzParsed >= -840 && tzParsed <= 840 ? tzParsed : 0;
  const tzOffsetMs = tzOffsetMin * 60_000;

  if (range === "custom" || (fromParam && toParam)) {
    const from = parseTimestampParam(fromParam);
    const to = parseTimestampParam(toParam);
    if (from === null || to === null) {
      return { error: "自定义时间范围参数无效" };
    }
    if (to <= from) {
      return { error: "结束时间必须晚于开始时间" };
    }
    const maxSpan = 90 * 24 * 60 * 60 * 1000;
    const clampedFrom = to - from > maxSpan ? to - maxSpan : from;
    const span = to - clampedFrom;
    let bucketMs: number;
    if (span <= 2 * 60 * 60 * 1000) bucketMs = 5 * 60 * 1000;
    else if (span <= 8 * 60 * 60 * 1000) bucketMs = 30 * 60 * 1000;
    else if (span <= 48 * 60 * 60 * 1000) bucketMs = 60 * 60 * 1000;
    else if (span <= 7 * 24 * 60 * 60 * 1000) bucketMs = 6 * 60 * 60 * 1000;
    else bucketMs = 24 * 60 * 60 * 1000;

    return { range: "custom", from: clampedFrom, to, bucketMs };
  }

  if (range === "1h") {
    const bucketMs = 5 * 60 * 1000;
    const to = Math.ceil((now + 1) / bucketMs) * bucketMs;
    return { range: "1h", from: to - 12 * bucketMs, to, bucketMs };
  }

  if (range === "6h") {
    const bucketMs = 30 * 60 * 1000;
    const to = Math.ceil((now + 1) / bucketMs) * bucketMs;
    return { range: "6h", from: to - 12 * bucketMs, to, bucketMs };
  }

  if (range === "7d" || range === "30d") {
    const days = range === "7d" ? 7 : 30;
    const bucketMs = 24 * 60 * 60 * 1000;
    const localNow = now - tzOffsetMs;
    const localNextMidnight = (Math.floor(localNow / bucketMs) + 1) * bucketMs;
    const to = localNextMidnight + tzOffsetMs;
    return { range, from: to - days * bucketMs, to, bucketMs };
  }

  // Default: 24h
  const bucketMs = 60 * 60 * 1000;
  const to = Math.ceil((now + 1) / bucketMs) * bucketMs;
  return { range: "24h", from: to - 24 * bucketMs, to, bucketMs };
}

export function createApp(deps: AppDependencies): Hono {
  const { config, store, keyPool, activityLog } = deps;
  const fetchFn: FetchLike = deps.fetchFn ?? ((input, init) => fetch(input, init as RequestInit));
  const loginRateLimiter = deps.loginRateLimiter ?? new LoginRateLimiter();

  // Seed .env AUTH_KEY into client_keys once so it's visible and manageable in Web UI
  store.ensureSeededClientKey(config.authKey);

  const app = new Hono();

  app.use("*", cors());
  app.use(trimTrailingSlash());

  app.use("*", async (c, next) => {
    const start = Date.now();
    await next();
    const ms = Date.now() - start;
    const path = c.req.path;
    if (path !== "/health") {
      console.log(`[HTTP] ${c.req.method} ${path} -> ${c.res.status} (${ms}ms)`);
    }
  });

  // -------------------------------------------------------------------------
  // Public Health & Web UI Entry
  // -------------------------------------------------------------------------
  app.get("/health", (c) => c.json({ status: "healthy" }));

  app.get("/", (c) => {
    const accept = c.req.header("accept") ?? "";
    if (accept.includes("text/html")) {
      return c.redirect("./ui", 302);
    }
    const summary = keyPool.getSummary();
    return c.json({
      status: "ok",
      service: "ais-apis2one",
      version: "1.0.0",
      keyPool: {
        active: summary.active,
        cooldown: summary.cooldown,
        invalid: summary.invalid,
        disabled: summary.disabled,
        total: summary.total,
      },
      ui: "/ui",
      timestamp: new Date().toISOString(),
    });
  });

  app.get("/ui", (c) => {
    c.header("Cache-Control", "no-store");
    return c.html(renderAdminUiHtml());
  });

  // -------------------------------------------------------------------------
  // Admin Session Endpoints
  // -------------------------------------------------------------------------
  app.get("/admin/session", (c) => {
    c.header("Cache-Control", "no-store");
    return c.json({
      authenticated: isAdminAuthenticated(c, config.adminKey),
    });
  });

  app.post("/admin/login", async (c) => {
    const bytes = await readLimitedBody(c.req.raw, 64 * 1024);
    if (bytes === null) return c.json({ error: "登录请求体不能超过 64 KiB" }, 413);
    const body = await readJsonObject(bytes);
    // No await between the rate check and recording a failed login.
    const ip = getClientIp(c, config.trustProxy);
    const rate = loginRateLimiter.check(ip);
    if (!rate.allowed) {
      c.header("Retry-After", String(rate.retryAfterSec));
      return c.json(
        { error: `登录失败次数过多，请在 ${rate.retryAfterSec} 秒后重试` },
        429
      );
    }

    if (!body) return c.json({ error: "请求体必须是 JSON 对象" }, 400);

    const password = typeof body.password === "string" ? body.password.trim() : "";
    if (!password || !safeEqual(password, config.adminKey)) {
      loginRateLimiter.recordFailure(ip);
      return c.json({ error: "密码错误" }, 401);
    }

    loginRateLimiter.clear(ip);
    const token = createSessionToken(config.adminKey, config.sessionTtlMs);
    const secure = isHttpsRequest(c);
    c.header(
      "Set-Cookie",
      formatSessionCookie(token, Math.floor(config.sessionTtlMs / 1000), secure)
    );
    return c.json({ success: true });
  });

  app.post("/admin/logout", (c) => {
    const secure = isHttpsRequest(c);
    c.header("Set-Cookie", formatSessionCookie("", 0, secure));
    return c.json({ success: true });
  });

  // -------------------------------------------------------------------------
  // Admin API Auth Guard (/api/*)
  // -------------------------------------------------------------------------
  app.use("/api/*", async (c, next) => {
    if (c.req.method === "OPTIONS") return next();
    if (!isAdminAuthenticated(c, config.adminKey)) {
      return c.json({ error: "Unauthorized: admin login or x-api-key header required" }, 401);
    }
    c.header("Cache-Control", "no-store");
    return next();
  });

  // -------------------------------------------------------------------------
  // Admin API: Overview, Keys CRUD, Probe, Reset, Activity
  // -------------------------------------------------------------------------
  app.get("/api/overview", (c) => {
    const now = Date.now();
    const keys = keyPool.getSnapshots(now);
    const summary = keyPool.getSummary(now, keys);
    return c.json({
      summary,
      keys,
      clientKeyCount: store.countClientKeys(),
      activity: activityLog.list(),
      totalFailovers: store.getTotalFailovers(),
      config: {
        geminiApiBase: config.geminiApiBase,
        hasUpstreamProxy: Boolean(config.upstreamProxy),
        keyMinIntervalMs: config.keyMinIntervalMs,
        defaultCooldownMs: config.defaultCooldownMs,
        overloadCooldownMs: config.overloadCooldownMs,
        maxRetryKeys: config.maxRetryKeys,
        requestTimeoutMs: config.requestTimeoutMs,
        firstByteTimeoutMs: config.firstByteTimeoutMs,
        streamIdleTimeoutMs: config.streamIdleTimeoutMs,
        raceInitialConcurrency: config.raceInitialConcurrency,
        raceMaxConcurrency: config.raceMaxConcurrency,
        hedgeDelayMs: config.hedgeDelayMs,
        separateAdminKey: !safeEqual(config.adminKey, config.authKey),
      },
      serverTime: new Date(now).toISOString(),
    });
  });

  app.get("/api/keys", (c) => {
    const now = Date.now();
    const keys = keyPool.getSnapshots(now);
    const summary = keyPool.getSummary(now, keys);
    return c.json({ keys, summary, total: keys.length });
  });

  app.post("/api/keys", async (c) => {
    const body = await readJsonObject(c.req.raw);
    if (!body) return c.json({ error: "Expected a JSON object" }, 400);

    // Batch import mode: { text } or { keys: [...] }
    if (typeof body.text === "string" || Array.isArray(body.keys)) {
      const items = typeof body.text === "string" ? parseBatchKeys(body.text) : [];
      if (Array.isArray(body.keys)) {
        for (const item of body.keys) {
          if (typeof item === "string") {
            items.push({ apiKey: item.trim(), name: "" });
          } else if (item && typeof item === "object" && typeof (item as Record<string, unknown>).apiKey === "string") {
            const obj = item as { apiKey: string; name?: unknown };
            items.push({
              apiKey: obj.apiKey.trim(),
              name: typeof obj.name === "string" ? obj.name.trim() : "",
            });
          }
        }
      }

      if (items.length === 0) {
        return c.json({ error: "未解析到任何 API Key" }, 400);
      }

      let added = 0;
      let updated = 0;
      const failed: Array<{ itemIndex: number; input: string; reason: string }> = [];
      const savedIds: number[] = [];

      for (const [itemIndex, item] of items.entries()) {
        const check = validateApiKeyFormat(item.apiKey);
        if (!check.valid) {
          failed.push({ itemIndex, input: maskApiKey(item.apiKey), reason: check.reason ?? "格式不合法" });
          continue;
        }
        const result = store.upsert(item.apiKey, item.name);
        keyPool.removeKeyMemory(result.key.id);
        savedIds.push(result.key.id);
        if (result.created) added += 1;
        else updated += 1;
      }

      console.log(`[Admin] Batch import keys: added=${added}, updated=${updated}, failed=${failed.length}`);
      return c.json({
        success: true,
        added,
        updated,
        failed,
        savedIds,
      });
    }

    // Single key mode: { apiKey, name? }
    const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const check = validateApiKeyFormat(apiKey);
    if (!check.valid) {
      return c.json({ error: check.reason }, 400);
    }

    const { key, created } = store.upsert(apiKey, name);
    keyPool.removeKeyMemory(key.id);
    console.log(`[Admin] ${created ? "Added" : "Updated"} key #${key.id} (${maskApiKey(key.apiKey)})`);
    return c.json({
      success: true,
      created,
      warning: check.warning,
      key: keyPool.toSnapshot(key),
    });
  });

  app.patch("/api/keys/:id", async (c) => {
    const id = parsePositiveId(c.req.param("id"));
    if (!id) return c.json({ error: "Invalid key id" }, 400);

    const body = await readJsonObject(c.req.raw);
    if (!body) return c.json({ error: "Expected a JSON object" }, 400);
    const patch = parseKeyPatch(body);
    if ("error" in patch) return c.json(patch, 400);

    const updated = store.updateMeta(id, patch);
    if (!updated) return c.json({ error: "Key not found" }, 404);
    return c.json({ success: true, key: keyPool.toSnapshot(updated) });
  });

  app.post("/api/keys/reset-all", (c) => {
    const resetCount = keyPool.resetAll();
    console.log(`[Admin] Reset all cooldown/invalid keys (${resetCount})`);
    return c.json({ success: true, resetCount });
  });

  app.post("/api/keys/reactivate", (c) => {
    const resetCount = keyPool.resetAll();
    console.log(`[Admin] Reactivated all cooldown/invalid keys (${resetCount})`);
    return c.json({ success: true, resetCount });
  });

  app.post("/api/keys/test-all", async (c) => {
    const keys = store.list().filter((k) => k.enabled);
    const results = (
      await runWithConcurrency(keys, 3, (k) => keyPool.probeKey(k.id, fetchFn, deps.dispatcher))
    ).filter((r): r is ProbeResult => r !== null);

    const okCount = results.filter((r) => r.ok).length;
    const failCount = results.length - okCount;
    return c.json({ success: true, results, okCount, failCount });
  });

  app.delete("/api/keys/invalid", (c) => {
    const invalidIds = store.deleteInvalid();
    const deleted = invalidIds.length;
    for (const id of invalidIds) {
      keyPool.removeKeyMemory(id);
    }
    console.log(`[Admin] Deleted ${deleted} invalid key(s)`);
    return c.json({ success: true, deleted });
  });

  app.post("/api/keys/:id/reset", (c) => {
    const id = parsePositiveId(c.req.param("id"));
    if (!id) return c.json({ error: "Invalid key id" }, 400);

    const updated = keyPool.resetKey(id);
    if (!updated) return c.json({ error: "Key not found" }, 404);
    console.log(`[Admin] Reset key #${id}`);
    return c.json({ success: true, key: keyPool.toSnapshot(updated) });
  });

  app.post("/api/keys/:id/test", async (c) => {
    const id = parsePositiveId(c.req.param("id"));
    if (!id) return c.json({ error: "Invalid key id" }, 400);

    const result = await keyPool.probeKey(id, fetchFn, deps.dispatcher);
    if (!result) return c.json({ error: "Key not found" }, 404);
    return c.json(result);
  });

  app.delete("/api/keys/:id", (c) => {
    const id = parsePositiveId(c.req.param("id"));
    if (!id) return c.json({ error: "Invalid key id" }, 400);

    const deleted = store.deleteById(id);
    if (!deleted) return c.json({ error: "Key not found" }, 404);
    keyPool.removeKeyMemory(id);
    console.log(`[Admin] Deleted key #${id} (${maskApiKey(deleted.apiKey)})`);
    return c.json({ success: true, id, deleted: maskApiKey(deleted.apiKey) });
  });

  // Backward-compatible CLI delete: DELETE /api/keys?id=1 or { apiKey / id }
  app.delete("/api/keys", async (c) => {
    let idParam = c.req.query("id");
    let apiKeyParam = c.req.query("apiKey");
    if (!idParam && !apiKeyParam) {
      const body = await readJsonObject(c.req.raw);
      if (body?.id !== undefined) idParam = String(body.id);
      if (typeof body?.apiKey === "string") apiKeyParam = body.apiKey;
    }

    if (idParam) {
      const id = parsePositiveId(idParam);
      if (!id) return c.json({ error: "Invalid id" }, 400);
      const deleted = store.deleteById(id);
      if (!deleted) return c.json({ error: "Key not found" }, 404);
      keyPool.removeKeyMemory(id);
      return c.json({ success: true, id, deleted: maskApiKey(deleted.apiKey) });
    }

    if (apiKeyParam) {
      let target = store.getByApiKey(apiKeyParam);
      if (!target) {
        const matches = store.list().filter((k) => maskApiKey(k.apiKey) === apiKeyParam);
        if (matches.length > 1) {
          return c.json({ error: "多条密钥的掩码相同，请指定密钥 ID" }, 409);
        }
        target = matches[0] ?? null;
      }
      if (!target) return c.json({ error: "Key not found" }, 404);
      store.deleteById(target.id);
      keyPool.removeKeyMemory(target.id);
      return c.json({ success: true, id: target.id, deleted: maskApiKey(target.apiKey) });
    }

    return c.json({ error: "id or apiKey is required" }, 400);
  });

  app.get("/api/activity", (c) => {
    return c.json({
      entries: activityLog.list(),
      totalFailovers: store.getTotalFailovers(),
    });
  });

  app.delete("/api/activity", (c) => {
    activityLog.clear();
    return c.json({ success: true });
  });

  // -------------------------------------------------------------------------
  // Admin API: Client Access Keys (我的密钥)
  // -------------------------------------------------------------------------
  app.get("/api/client-keys", (c) => {
    const keys = store.listClientKeys().map(formatClientKeyDto);
    const enabledCount = keys.filter((k) => k.enabled).length;
    return c.json({ keys, total: keys.length, enabledCount });
  });

  app.post("/api/client-keys", async (c) => {
    const body = await readJsonObject(c.req.raw);
    if (!body) return c.json({ error: "Expected a JSON object" }, 400);
    if (body.token !== undefined && typeof body.token !== "string") {
      return c.json({ error: "token must be a string" }, 400);
    }
    if (body.name !== undefined && typeof body.name !== "string") {
      return c.json({ error: "name must be a string" }, 400);
    }

    const name = typeof body.name === "string" ? body.name.trim() : "";
    const rawToken = typeof body.token === "string" ? body.token.trim() : "";
    const token = rawToken || `sk-ais-${randomBytes(24).toString("hex")}`;

    if (!CLIENT_KEY_RE.test(token)) {
      return c.json(
        { error: "调用密钥格式不合法（长度需在 8～256 之间，仅支持可见 ASCII 字符且不含空格）" },
        400
      );
    }

    const result = store.createClientKey(token, name);
    if (!result.created) {
      return c.json({ error: "该调用密钥已存在，请更换或留空自动生成" }, 409);
    }

    console.log(`[Admin] Created client access key #${result.key.id} (${result.key.name || "未命名"})`);
    return c.json({ success: true, key: formatClientKeyDto(result.key) });
  });

  app.patch("/api/client-keys/:id", async (c) => {
    const id = parsePositiveId(c.req.param("id"));
    if (!id) return c.json({ error: "Invalid client key id" }, 400);

    const body = await readJsonObject(c.req.raw);
    if (!body) return c.json({ error: "Expected a JSON object" }, 400);
    const patch = parseKeyPatch(body);
    if ("error" in patch) return c.json(patch, 400);

    const updated = store.updateClientKey(id, patch);
    if (!updated) return c.json({ error: "Client key not found" }, 404);
    return c.json({ success: true, key: formatClientKeyDto(updated) });
  });

  app.delete("/api/client-keys/:id", (c) => {
    const id = parsePositiveId(c.req.param("id"));
    if (!id) return c.json({ error: "Invalid client key id" }, 400);

    const deleted = store.deleteClientKey(id);
    if (!deleted) return c.json({ error: "Client key not found" }, 404);
    console.log(`[Admin] Deleted client access key #${id} (${deleted.name || "未命名"})`);
    return c.json({ success: true, id });
  });

  // -------------------------------------------------------------------------
  // Admin API: Usage Monitoring (用量监控)
  // -------------------------------------------------------------------------
  app.get("/api/usage", (c) => {
    const rangeParam = c.req.query("range")?.trim() || "24h";
    const resolved = resolveUsageWindow(
      rangeParam,
      c.req.query("from"),
      c.req.query("to"),
      c.req.query("tzOffsetMin")
    );
    if ("error" in resolved) {
      return c.json({ error: resolved.error }, 400);
    }

    const series = store.queryUsageSeries({
      from: resolved.from,
      to: resolved.to,
      bucketMs: resolved.bucketMs,
    });

    return c.json({
      range: resolved.range,
      ...series,
    });
  });

  // -------------------------------------------------------------------------
  // Proxy Endpoints (Gemini Native + OpenAI Compatible)
  // -------------------------------------------------------------------------
  async function proxyHandler(c: Context) {
    if (c.req.method === "OPTIONS") {
      return c.body(null, 204);
    }

    const url = new URL(c.req.url);
    const target = resolveUpstreamTarget(c.req.path, url.searchParams, c.req.raw.headers);
    if (!target) {
      return c.json(
        {
          error: {
            message: `Endpoint not found: ${c.req.method} ${c.req.path}`,
            type: "invalid_request_error",
          },
        },
        404
      );
    }

    const providedKey = extractProxyApiKey(c);
    const matchedClientKey = providedKey ? store.getClientKeyByToken(providedKey) : null;

    if (!matchedClientKey?.enabled) {
      const msg =
        "Unauthorized: invalid or missing API key. Provide a valid access key via Authorization: Bearer, x-goog-api-key, x-api-key, or ?key=";
      return c.json(
        target.protocol === "openai"
          ? { error: { message: msg, type: "authentication_error", code: 401 } }
          : { error: { code: 401, message: msg, status: "UNAUTHENTICATED" } },
        401
      );
    }

    store.recordClientKeyUsage(matchedClientKey.id);

    return handleProxyRequest(c, target, {
      config,
      keyPool,
      activityLog,
      fetchFn,
      dispatcher: deps.dispatcher,
      clientKeyId: matchedClientKey.id,
      recordFailover: () => store.recordFailover(),
      recordUsage: (ev) => store.recordUsageEvent(ev),
    });
  }

  app.all("/v1/chat/completions", proxyHandler);
  app.all("/chat/completions", proxyHandler);
  app.all("/v1/v1/chat/completions", proxyHandler);
  app.all("/v1/embeddings", proxyHandler);
  app.all("/embeddings", proxyHandler);
  app.all("/v1/models", proxyHandler);
  app.all("/models", proxyHandler);
  app.all("/v1/models/*", proxyHandler);
  app.all("/v1/cachedContents", proxyHandler);
  app.all("/v1/cachedContents/*", proxyHandler);
  app.all("/v1/files", proxyHandler);
  app.all("/v1/files/*", proxyHandler);
  app.all("/openai/*", proxyHandler);
  app.all("/v1beta/*", proxyHandler);
  app.all("/gemini/*", proxyHandler);

  app.notFound((c) => {
    return c.json(
      {
        error: {
          message: `Endpoint not found: ${c.req.method} ${c.req.path}. Available: /ui, /health, /v1/chat/completions, /v1/models, /v1beta/models/*`,
          type: "invalid_request_error",
        },
      },
      404
    );
  });

  return app;
}

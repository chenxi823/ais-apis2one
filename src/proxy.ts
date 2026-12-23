import type { ReadableStreamDefaultReader, ReadableStreamReadResult } from "node:stream/web";
import type { Context } from "hono";
import type { Dispatcher } from "undici";
import type { ActivityLog } from "./activity-log.js";
import type { AppConfig } from "./config.js";
import type { StoredKey, UsageEventInput } from "./database.js";
import {
  classifyUpstreamError,
  maskApiKey,
  type FetchLike,
  type KeyPool,
} from "./key-pool.js";
import { ResponseUsageObserver, type TokenUsage } from "./token-usage.js";
import { readLimitedBody } from "./request-body.js";

export type ProxyProtocol = "gemini" | "openai";

export interface ResolvedTarget {
  protocol: ProxyProtocol;
  upstreamPath: string;
  upstreamSearch: string;
  model?: string;
}

const MAX_REQUEST_BODY_BYTES = 50 * 1024 * 1024;

const STRIPPED_REQUEST_HEADERS = new Set([
  "host",
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "content-length",
  "accept-encoding",
  "authorization",
  "x-api-key",
  "x-goog-api-key",
  "cookie",
]);

const STRIPPED_RESPONSE_HEADERS = new Set([
  "connection",
  "keep-alive",
  "transfer-encoding",
  "content-encoding",
  "content-length",
  "set-cookie",
]);

export function resolveUpstreamTarget(
  path: string,
  searchParams: URLSearchParams,
  headers: Headers
): ResolvedTarget | null {
  const filteredParams = new URLSearchParams();
  for (const [k, v] of searchParams.entries()) {
    if (k.toLowerCase() === "key") continue;
    filteredParams.append(k, v);
  }
  const qs = filteredParams.toString();
  const upstreamSearch = qs ? `?${qs}` : "";

  const isGeminiAuthStyle =
    Boolean(headers.get("x-goog-api-key")) || searchParams.has("key");

  // Explicit OpenAI paths
  if (path === "/v1/chat/completions" || path === "/chat/completions" || path === "/v1/v1/chat/completions") {
    return { protocol: "openai", upstreamPath: "/v1beta/openai/chat/completions", upstreamSearch };
  }
  if (path === "/v1/embeddings" || path === "/embeddings") {
    return { protocol: "openai", upstreamPath: "/v1beta/openai/embeddings", upstreamSearch };
  }
  if (path.startsWith("/openai/v1/")) {
    return {
      protocol: "openai",
      upstreamPath: `/v1beta/openai/${path.slice("/openai/v1/".length)}`,
      upstreamSearch,
    };
  }
  if (path.startsWith("/v1beta/openai/")) {
    return { protocol: "openai", upstreamPath: path, upstreamSearch };
  }

  // Shared /v1/models & /models path: differentiate by client auth style
  if (path === "/v1/models" || path === "/models") {
    if (isGeminiAuthStyle) {
      return { protocol: "gemini", upstreamPath: "/v1/models", upstreamSearch };
    }
    return { protocol: "openai", upstreamPath: "/v1beta/openai/models", upstreamSearch };
  }

  // Gemini native paths (direct or under /gemini prefix)
  let geminiPath: string | null = null;
  if (path.startsWith("/gemini/v1beta/") || path === "/gemini/v1beta" || path.startsWith("/gemini/v1/")) {
    geminiPath = path.slice("/gemini".length);
  } else if (path.startsWith("/v1beta/") || path.startsWith("/v1/models/") || path.startsWith("/v1/cachedContents") || path.startsWith("/v1/files")) {
    geminiPath = path;
  }

  if (geminiPath) {
    const modelMatch = /\/models\/([^/:?#]+)/.exec(geminiPath);
    return {
      protocol: "gemini",
      upstreamPath: geminiPath,
      upstreamSearch,
      model: modelMatch?.[1],
    };
  }

  return null;
}

function buildProtocolError(
  protocol: ProxyProtocol,
  status: number,
  message: string,
  extra?: Record<string, unknown>
): Record<string, unknown> {
  if (protocol === "openai") {
    return {
      error: {
        message,
        type:
          status === 429
            ? "rate_limit_error"
            : status === 401 || status === 403
              ? "authentication_error"
              : "upstream_error",
        code: status,
        ...extra,
      },
    };
  }

  return {
    error: {
      code: status,
      message,
      status:
        status === 429
          ? "RESOURCE_EXHAUSTED"
          : status === 503
            ? "UNAVAILABLE"
            : "INTERNAL",
      ...extra,
    },
  };
}

function startsWithJsonObjectBrace(bytes: Uint8Array): boolean {
  let i = 0;
  if (bytes.byteLength >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    i = 3;
  }
  while (i < bytes.byteLength) {
    const b = bytes[i]!;
    if (b === 0x20 || b === 0x09 || b === 0x0a || b === 0x0d) {
      i += 1;
      continue;
    }
    return b === 0x7b; // '{'
  }
  return false;
}

function parseJsonRequestBody(
  bodyBytes: Uint8Array | undefined,
  contentType: string | null
): Record<string, unknown> | undefined {
  if (!bodyBytes || bodyBytes.byteLength === 0) {
    return undefined;
  }
  const ct = (contentType ?? "").toLowerCase().trim();
  const isDeclaredJson = ct.includes("application/json") || ct.includes("+json");
  const isSniffableText =
    !ct ||
    ct.startsWith("text/plain") ||
    ct.includes("application/x-www-form-urlencoded");
  if (!isDeclaredJson && !(isSniffableText && startsWithJsonObjectBrace(bodyBytes))) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bodyBytes));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Ignore non-JSON or malformed bodies; upstream will validate
  }
  return undefined;
}

function buildUpstreamHeaders(
  incoming: Headers,
  protocol: ProxyProtocol,
  apiKey: string
): Headers {
  const out = new Headers();
  for (const [k, v] of incoming.entries()) {
    if (STRIPPED_REQUEST_HEADERS.has(k.toLowerCase())) continue;
    out.set(k, v);
  }
  if (protocol === "openai") {
    out.set("Authorization", `Bearer ${apiKey}`);
  } else {
    out.set("x-goog-api-key", apiKey);
  }
  return out;
}

function buildClientResponseHeaders(upstreamHeaders: Headers, isStreamHint: boolean): Headers {
  const out = new Headers();
  for (const [k, v] of upstreamHeaders.entries()) {
    if (STRIPPED_RESPONSE_HEADERS.has(k.toLowerCase())) continue;
    out.append(k, v);
  }
  const contentType = (upstreamHeaders.get("content-type") ?? "").toLowerCase();
  if (isStreamHint || contentType.includes("text/event-stream")) {
    out.set("Cache-Control", "no-cache, no-transform");
    out.set("X-Accel-Buffering", "no");
  }
  return out;
}

type AttemptCancelReason =
  | "race_lost"
  | "client_aborted"
  | "non_retryable"
  | "first_byte_timeout"
  | "request_timeout";

// Unknown writes may create durable resources even when their response is lost.
// Opt in to retries and parallel requests only for known stateless operations.
function dispatchMode(method: string, path: string): "race" | "sequential" | "once" {
  if (method === "GET" || method === "HEAD") return "sequential";
  if (method !== "POST") return "once";
  if (path === "/v1beta/openai/chat/completions" ||
      /^\/v1(?:beta)?\/models\/[^/:]+:(?:generateContent|streamGenerateContent)$/.test(path)) {
    return "race";
  }
  if (path === "/v1beta/openai/embeddings" ||
      /^\/v1(?:beta)?\/models\/[^/:]+:(?:countTokens|embedContent|batchEmbedContents)$/.test(path)) {
    return "sequential";
  }
  return "once";
}

function raceWithAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    promise.catch(() => {});
    return Promise.reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      promise.catch(() => {});
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      }
    );
  });
}

async function readFirstNonEmptyChunk(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  signal: AbortSignal
): Promise<{ done: true } | { done: false; chunk: Uint8Array }> {
  for (;;) {
    const res = await raceWithAbort(reader.read(), signal);
    if (res.done) return { done: true };
    if (res.value && res.value.byteLength > 0) {
      return { done: false, chunk: res.value };
    }
  }
}

function safeReleaseReaderLock(reader: ReadableStreamDefaultReader<Uint8Array>): void {
  try {
    reader.releaseLock();
  } catch {
    // Ignore if reader still has a pending cancel/read
  }
}

function observeResponseStream(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  options: {
    initialChunk: Uint8Array;
    idleTimeoutMs: number;
    abortUpstream: () => void;
    onChunk?: (chunk: Uint8Array) => void;
    complete(): void;
    fail(error: unknown, timedOut: boolean): void;
    cancel(): void;
  }
): ReadableStream<Uint8Array> {
  let pendingInitialChunk: Uint8Array | undefined = options.initialChunk;
  let finished = false;
  let activeTimer: ReturnType<typeof setTimeout> | undefined;
  let activeReadAbort: AbortController | null = null;

  const clearTimer = () => {
    if (activeTimer !== undefined) {
      clearTimeout(activeTimer);
      activeTimer = undefined;
    }
    activeReadAbort = null;
  };

  return new ReadableStream({
    async pull(controller) {
      if (finished) return;
      if (pendingInitialChunk !== undefined) {
        const first = pendingInitialChunk;
        pendingInitialChunk = undefined;
        options.onChunk?.(first);
        controller.enqueue(first);
        return;
      }

      let timedOut = false;
      const readAbort = new AbortController();
      activeReadAbort = readAbort;

      activeTimer = setTimeout(() => {
        timedOut = true;
        options.abortUpstream();
        readAbort.abort(new DOMException(`Stream idle timeout (${options.idleTimeoutMs}ms)`, "TimeoutError"));
      }, options.idleTimeoutMs);

      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = await raceWithAbort(reader.read(), readAbort.signal);
      } catch (error) {
        clearTimer();
        if (!finished) {
          finished = true;
          if (timedOut) {
            void reader.cancel(error).catch(() => {}).finally(() => safeReleaseReaderLock(reader));
          } else {
            safeReleaseReaderLock(reader);
          }
          controller.error(error);
          options.fail(error, timedOut);
        }
        return;
      }

      clearTimer();
      if (finished) return;
      if (chunk.done) {
        finished = true;
        safeReleaseReaderLock(reader);
        options.complete();
        controller.close();
      } else {
        if (chunk.value && chunk.value.byteLength > 0) {
          options.onChunk?.(chunk.value);
        }
        controller.enqueue(chunk.value);
      }
    },
    async cancel(reason) {
      if (finished) return;
      finished = true;
      const pendingReadAbort = activeReadAbort;
      clearTimer();
      options.cancel();
      pendingReadAbort?.abort(reason);
      options.abortUpstream();
      try {
        await reader.cancel(reason);
      } catch {
        // Ignore upstream cancel errors
      } finally {
        safeReleaseReaderLock(reader);
      }
    },
  });
}

export async function handleProxyRequest(
  c: Context,
  target: ResolvedTarget,
  deps: {
    config: AppConfig;
    keyPool: KeyPool;
    activityLog: ActivityLog;
    fetchFn: FetchLike;
    dispatcher?: Dispatcher;
    clientKeyId?: number | null;
    recordFailover: () => void;
    recordUsage?: (event: UsageEventInput) => void;
  }
): Promise<Response> {
  const startedAt = Date.now();
  const requestDeadline = startedAt + deps.config.requestTimeoutMs;
  const method = c.req.method.toUpperCase();
  const clientSignal = c.req.raw.signal;
  let bodyBytes: Buffer<ArrayBuffer> | undefined;

  if (method !== "GET" && method !== "HEAD") {
    const upload = new AbortController();
    const timer = setTimeout(() => upload.abort(), Math.max(1, requestDeadline - Date.now()));
    try {
      const signal = AbortSignal.any([clientSignal, upload.signal]);
      const buf = await readLimitedBody(c.req.raw, MAX_REQUEST_BODY_BYTES, signal);
      if (buf === null) {
        return c.json(buildProtocolError(target.protocol, 413, "Request body exceeds 50 MB limit"), 413);
      }
      bodyBytes = buf;
    } catch (err) {
      if (clientSignal.aborted) return new Response(null, { status: 499 });
      if (upload.signal.aborted) {
        return c.json(buildProtocolError(target.protocol, 408, "Request body upload timed out"), 408);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  const jsonBody = target.model === undefined
    ? parseJsonRequestBody(bodyBytes, c.req.header("content-type") ?? null)
    : undefined;
  const bodyModel = jsonBody?.model;
  const model = target.model ?? (typeof bodyModel === "string" && bodyModel.trim()
    ? bodyModel.trim().replace(/^models\//, "")
    : undefined);
  const usageModelLabel =
    model ??
    (target.upstreamPath.endsWith("/models") ? "models.list" : target.upstreamPath || "other");

  const activity = deps.activityLog.add({
    protocol: target.protocol,
    method,
    path: c.req.path,
    model: model ?? null,
    status: null,
    latencyMs: 0,
    attempts: 0,
    failovers: 0,
    keyId: null,
    keyLabel: null,
    keyName: null,
    promptTokens: null,
    completionTokens: null,
    cachedTokens: null,
    totalTokens: null,
    note: "正在获取 Key",
  }, startedAt);

  const recordAttemptOutcome = (entry: {
    status: number;
    latencyMs: number;
    attempts: number;
    failovers: number;
    keyId: number | null;
    keyLabel: string | null;
    keyName: string | null;
    note: string | null;
    tokenUsage?: TokenUsage | null;
  }) => {
    const { tokenUsage, ...activityFields } = entry;
    deps.activityLog.update(activity.id, {
      ...activityFields,
      promptTokens: tokenUsage ? tokenUsage.promptTokens : null,
      completionTokens: tokenUsage ? tokenUsage.completionTokens : null,
      cachedTokens: tokenUsage ? tokenUsage.cachedTokens : null,
      totalTokens: tokenUsage ? tokenUsage.totalTokens : null,
    });
    deps.recordUsage?.({
      model: usageModelLabel,
      protocol: target.protocol,
      status: entry.status,
      ok: entry.status >= 200 && entry.status < 400,
      keyId: entry.keyId,
      clientKeyId: deps.clientKeyId ?? null,
      latencyMs: entry.latencyMs,
      failovers: entry.failovers,
      promptTokens: tokenUsage?.promptTokens ?? 0,
      completionTokens: tokenUsage?.completionTokens ?? 0,
      cachedTokens: tokenUsage?.cachedTokens ?? 0,
      totalTokens: tokenUsage?.totalTokens ?? 0,
    });
  };
  const isStreamHint =
    c.req.query("alt") === "sse" ||
    target.upstreamPath.includes(":streamGenerateContent") ||
    jsonBody?.stream === true ||
    (bodyBytes !== undefined &&
      bodyBytes.byteLength < 512_000 &&
      /"stream"\s*:\s*true/.test(new TextDecoder().decode(bodyBytes)));

  if (target.upstreamPath === "/v1beta/openai/chat/completions" && jsonBody) {
    let bodyMutated = false;
    if (Object.hasOwn(jsonBody, "frequency_penalty")) {
      delete jsonBody.frequency_penalty;
      bodyMutated = true;
    }
    if (jsonBody.stream === true) {
      const existingOpts = jsonBody.stream_options;
      const isPlainObj =
        existingOpts !== null &&
        typeof existingOpts === "object" &&
        !Array.isArray(existingOpts);
      if (!isPlainObj || (existingOpts as Record<string, unknown>).include_usage !== true) {
        jsonBody.stream_options = isPlainObj
          ? { ...(existingOpts as Record<string, unknown>), include_usage: true }
          : { include_usage: true };
        bodyMutated = true;
      }
    }
    if (bodyMutated) {
      bodyBytes = Buffer.from(JSON.stringify(jsonBody));
    }
  }

  const mode = dispatchMode(method, target.upstreamPath);
  const raceEligible = mode === "race";
  const maxAttempts = mode === "once" ? 1 : deps.config.maxRetryKeys;
  const initialConcurrency = raceEligible
    ? Math.min(deps.config.raceInitialConcurrency, maxAttempts)
    : 1;
  const maxConcurrency = raceEligible
    ? Math.min(Math.max(deps.config.raceMaxConcurrency, initialConcurrency), maxAttempts)
    : 1;

  let targetConcurrency = initialConcurrency;
  const triedIds = new Set<number>();
  let failedAttempts = 0;
  let recordedFailovers = 0;
  let lastErrorResponse: { status: number; bodyText: string; contentType: string; retryAfter?: string } | null = null;
  let lastErrorNote: string | null = null;
  let lastKeyMeta: { id: number; label: string; name: string } | null = null;
  let lastAcquireFailure: { reason?: "no_keys" | "all_cooling" | "all_tried"; retryAfterSeconds?: number } | null = null;

  const recordCancellation = (keyMeta = lastKeyMeta, tokenUsage: TokenUsage | null = null) => recordAttemptOutcome({
    status: 499,
    latencyMs: Date.now() - startedAt,
    attempts: triedIds.size,
    failovers: recordedFailovers,
    keyId: keyMeta?.id ?? null,
    keyLabel: keyMeta?.label ?? null,
    keyName: keyMeta?.name ?? null,
    note: "客户端取消请求",
    tokenUsage,
  });

  if (clientSignal.aborted) {
    recordCancellation();
    return new Response(null, { status: 499 });
  }

  interface ActiveAttempt {
    id: number;
    key: StoredKey;
    controller: AbortController;
    cancelReason: AttemptCancelReason | null;
    firstByteTimer?: ReturnType<typeof setTimeout>;
  }

  const activeAttempts = new Map<number, ActiveAttempt>();
  let nextAttemptSeq = 1;
  let settled = false;
  let filling = false;
  let fillRequested = false;
  let hedgeTimer: ReturnType<typeof setTimeout> | undefined;
  let requestBudgetTimer: ReturnType<typeof setTimeout> | undefined;
  const acquireController = new AbortController();
  const acquireSignal = AbortSignal.any([clientSignal, acquireController.signal]);

  return new Promise<Response>((resolveRequest) => {
    const clearCoordinatorTimers = () => {
      if (hedgeTimer !== undefined) {
        clearTimeout(hedgeTimer);
        hedgeTimer = undefined;
      }
      if (requestBudgetTimer !== undefined) {
        clearTimeout(requestBudgetTimer);
        requestBudgetTimer = undefined;
      }
    };

    const abortOtherAttempts = (reason: AttemptCancelReason, exceptId?: number) => {
      for (const [id, attempt] of activeAttempts.entries()) {
        if (id === exceptId) continue;
        if (attempt.firstByteTimer !== undefined) {
          clearTimeout(attempt.firstByteTimer);
          attempt.firstByteTimer = undefined;
        }
        attempt.cancelReason = reason;
        attempt.controller.abort(new DOMException(`Attempt cancelled: ${reason}`, "AbortError"));
      }
    };

    const settle = (response: Response) => {
      if (settled) return;
      settled = true;
      // A queued racer may still hold a future slot in the pool.
      acquireController.abort();
      clearCoordinatorTimers();
      clientSignal.removeEventListener("abort", onClientAbort);
      resolveRequest(response);
    };

    // These tasks run outside the request's promise chain. A local failure
    // (for example, SQLite being unavailable) must still settle the request.
    const onCoordinatorError = (error: unknown) => {
      if (settled) return;
      abortOtherAttempts("non_retryable");
      activeAttempts.clear();
      console.error("[Proxy] Request scheduling failed", error);
      deps.activityLog.update(activity.id, {
        status: 500,
        latencyMs: Date.now() - startedAt,
        note: "代理内部调度失败",
      });
      settle(Response.json(buildProtocolError(target.protocol, 500, "Proxy scheduling failed"), { status: 500 }));
    };

    const updatePendingActivity = (focusKey: StoredKey) => {
      if (settled) return;
      const inFlight = activeAttempts.size;
      let note: string;
      if (inFlight > 1) {
        note = lastErrorResponse
          ? `并发竞速中（在途 ${inFlight}，已切换 ${recordedFailovers} 次，上次 ${lastErrorResponse.status}）`
          : `并发竞速中（在途 ${inFlight} 个 Key 等待首字）`;
      } else {
        note = lastErrorResponse
          ? `上一次尝试返回 ${lastErrorResponse.status}，正在使用新 Key 重试`
          : "等待上游响应";
      }
      deps.activityLog.update(activity.id, {
        latencyMs: Date.now() - startedAt,
        attempts: triedIds.size,
        failovers: recordedFailovers,
        keyId: focusKey.id,
        keyLabel: maskApiKey(focusKey.apiKey),
        keyName: focusKey.name || null,
        note,
      });
    };

    const finalizeExhausted = () => {
      if (settled) return;
      const latencyMs = Date.now() - startedAt;

      if (triedIds.size > 0 && lastErrorResponse) {
        recordAttemptOutcome({
          status: lastErrorResponse.status,
          latencyMs,
          attempts: triedIds.size,
          failovers: recordedFailovers,
          keyId: lastKeyMeta?.id ?? null,
          keyLabel: lastKeyMeta?.label ?? null,
          keyName: lastKeyMeta?.name ?? null,
          note:
            lastErrorNote ??
            (triedIds.size >= maxAttempts
              ? `已达到最大尝试次数 (${maxAttempts})`
              : "所有可用 Key 均尝试失败"),
        });

        const headers = new Headers({ "Content-Type": lastErrorResponse.contentType });
        if (lastErrorResponse.retryAfter) {
          headers.set("Retry-After", lastErrorResponse.retryAfter);
        }
        settle(
          new Response(lastErrorResponse.bodyText, {
            status: lastErrorResponse.status,
            headers,
          })
        );
        return;
      }

      if (triedIds.size === 0 && lastAcquireFailure) {
        const status = lastAcquireFailure.reason === "all_cooling" ? 429 : 503;
        const msg =
          lastAcquireFailure.reason === "all_cooling"
            ? `All Google AI Studio API keys are currently cooling down. Retry after ~${lastAcquireFailure.retryAfterSeconds ?? 30}s.`
            : "No active Google AI Studio API keys available in the pool. Please add keys in the Web UI.";

        recordAttemptOutcome({
          status,
          latencyMs,
          attempts: 0,
          failovers: 0,
          keyId: null,
          keyLabel: null,
          keyName: null,
          note: msg,
        });

        const headers = new Headers({ "Content-Type": "application/json; charset=utf-8" });
        if (lastAcquireFailure.retryAfterSeconds) {
          headers.set("Retry-After", String(lastAcquireFailure.retryAfterSeconds));
        }
        settle(
          new Response(JSON.stringify(buildProtocolError(target.protocol, status, msg)), {
            status,
            headers,
          })
        );
        return;
      }

      const fallbackMsg = "All retry attempts exhausted";
      recordAttemptOutcome({
        status: 503,
        latencyMs,
        attempts: triedIds.size,
        failovers: recordedFailovers,
        keyId: lastKeyMeta?.id ?? null,
        keyLabel: lastKeyMeta?.label ?? null,
        keyName: lastKeyMeta?.name ?? null,
        note: lastErrorNote ?? fallbackMsg,
      });
      settle(
        new Response(JSON.stringify(buildProtocolError(target.protocol, 503, fallbackMsg)), {
          status: 503,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        })
      );
    };

    const onClientAbort = () => {
      if (settled) return;
      abortOtherAttempts("client_aborted");
      activeAttempts.clear();
      recordCancellation();
      settle(new Response(null, { status: 499 }));
    };

    const onRequestBudgetTimeout = () => {
      if (settled) return;
      const reason = `上游请求总超时 (${deps.config.requestTimeoutMs}ms)`;
      const hadActive = activeAttempts.size > 0;
      const timedOutKeys = [...activeAttempts.values()].map((a) => a.key);
      abortOtherAttempts("request_timeout");
      activeAttempts.clear();

      if (hadActive && failedAttempts === 0) {
        for (const k of timedOutKeys) {
          deps.keyPool.reportTransientFailure(k.id, deps.config.transientCooldownMs, 504, reason);
        }
      }

      const latencyMs = Date.now() - startedAt;
      recordAttemptOutcome({
        status: 504,
        latencyMs,
        attempts: triedIds.size,
        failovers: recordedFailovers,
        keyId: lastKeyMeta?.id ?? timedOutKeys[0]?.id ?? null,
        keyLabel: lastKeyMeta?.label ?? (timedOutKeys[0] ? maskApiKey(timedOutKeys[0].apiKey) : null),
        keyName: lastKeyMeta?.name ?? timedOutKeys[0]?.name ?? null,
        note: lastErrorResponse ? `${reason}（最后错误 ${lastErrorResponse.status}）` : reason,
      });
      settle(
        new Response(JSON.stringify(buildProtocolError(target.protocol, 504, reason)), {
          status: 504,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        })
      );
    };

    const scheduleHedgeEscalation = () => {
      if (settled || !raceEligible || deps.config.hedgeDelayMs <= 0 || targetConcurrency >= maxConcurrency) {
        return;
      }
      if (hedgeTimer !== undefined) return;
      hedgeTimer = setTimeout(() => {
        hedgeTimer = undefined;
        if (settled) return;
        if (targetConcurrency < maxConcurrency) {
          targetConcurrency += 1;
          scheduleFill();
          if (targetConcurrency < maxConcurrency) {
            scheduleHedgeEscalation();
          }
        }
      }, deps.config.hedgeDelayMs);
    };

    const launchAttempt = (key: StoredKey) => {
      const attemptId = nextAttemptSeq++;
      const controller = new AbortController();
      const attempt: ActiveAttempt = {
        id: attemptId,
        key,
        controller,
        cancelReason: null,
      };
      activeAttempts.set(attemptId, attempt);

      const firstByteBudgetMs = deps.config.firstByteTimeoutMs;
      if (firstByteBudgetMs < requestDeadline - Date.now()) {
        attempt.firstByteTimer = setTimeout(() => {
          attempt.firstByteTimer = undefined;
          if (settled || attempt.cancelReason !== null) return;
          attempt.cancelReason = "first_byte_timeout";
          controller.abort(new DOMException(`First byte timeout (${firstByteBudgetMs}ms)`, "TimeoutError"));
        }, firstByteBudgetMs);
      }

      const upstreamUrl = `${deps.config.geminiApiBase}${target.upstreamPath}${target.upstreamSearch}`;
      const upstreamHeaders = buildUpstreamHeaders(c.req.raw.headers, target.protocol, key.apiKey);

      void (async () => {
        let preReadReader: ReadableStreamDefaultReader<Uint8Array> | null = null;
        try {
          const upstreamRes = await raceWithAbort(
            deps.fetchFn(upstreamUrl, {
              method,
              headers: upstreamHeaders,
              body: bodyBytes,
              redirect: "error",
              signal: controller.signal,
              ...(deps.dispatcher ? { dispatcher: deps.dispatcher } : {}),
            }),
            controller.signal
          );

          if (settled || attempt.cancelReason !== null) {
            void upstreamRes.body?.cancel().catch(() => {});
            return;
          }

          if (upstreamRes.ok || upstreamRes.status === 304) {
            // Keep both deadlines armed through the first byte, even on the last key.
            let initialChunk: Uint8Array | undefined;
            if (upstreamRes.body) {
              preReadReader = upstreamRes.body.getReader();
              const first = await readFirstNonEmptyChunk(preReadReader, controller.signal);
              if (first.done) {
                safeReleaseReaderLock(preReadReader);
                preReadReader = null;
              } else {
                initialChunk = first.chunk;
              }
            }
            if (raceEligible && upstreamRes.status === 200 && !initialChunk) {
              throw new Error("上游生成请求返回了空响应");
            }

            if (settled || attempt.cancelReason !== null || clientSignal.aborted) {
              if (preReadReader) {
                const readerToCancel = preReadReader;
                preReadReader = null;
                void readerToCancel.cancel().catch(() => {}).finally(() => safeReleaseReaderLock(readerToCancel));
              } else {
                void upstreamRes.body?.cancel().catch(() => {});
              }
              return;
            }

            // Winner selected! Stop all race timers & cancel every losing attempt without penalty.
            if (attempt.firstByteTimer !== undefined) {
              clearTimeout(attempt.firstByteTimer);
              attempt.firstByteTimer = undefined;
            }
            activeAttempts.delete(attemptId);
            abortOtherAttempts("race_lost", attemptId);
            activeAttempts.clear();

            const winnerAttempts = triedIds.size;
            const winnerFailovers = recordedFailovers;
            const winnerKeyMeta = { id: key.id, label: maskApiKey(key.apiKey), name: key.name };
            const successNote =
              winnerFailovers > 0 && winnerAttempts > winnerFailovers + 1
                ? `并发竞速命中（切换 ${winnerFailovers} 次，尝试 ${winnerAttempts} 个 Key）`
                : winnerFailovers > 0
                  ? `自动切换 ${winnerFailovers} 次后成功`
                  : winnerAttempts > 1
                    ? `并发竞速命中（${winnerAttempts} 个 Key 中最先出字）`
                    : null;

            const logResult = (status: number, note: string | null, tokenUsage: TokenUsage | null = null) =>
              recordAttemptOutcome({
                status,
                latencyMs: Date.now() - startedAt,
                attempts: winnerAttempts,
                failovers: winnerFailovers,
                keyId: key.id,
                keyLabel: winnerKeyMeta.label,
                keyName: key.name || null,
                note,
                tokenUsage,
              });

            const responseHeaders = buildClientResponseHeaders(upstreamRes.headers, isStreamHint);

            if (!initialChunk || !preReadReader) {
              deps.keyPool.reportSuccess(key.id);
              logResult(upstreamRes.status, successNote);
              settle(
                new Response(null, {
                  status: upstreamRes.status,
                  headers: responseHeaders,
                })
              );
              return;
            }

            const streamReader = preReadReader;
            preReadReader = null;

            const onWinnerClientAbort = () => {
              controller.abort(clientSignal.reason);
            };
            const cleanupWinnerClientAbort = () => {
              clientSignal.removeEventListener("abort", onWinnerClientAbort);
            };
            clientSignal.addEventListener("abort", onWinnerClientAbort, { once: true });

            const usageObserver = new ResponseUsageObserver({
              contentType: upstreamRes.headers.get("content-type"),
              isStreamHint,
            });

            const observedBody = observeResponseStream(streamReader, {
              initialChunk,
              idleTimeoutMs: deps.config.streamIdleTimeoutMs,
              abortUpstream: () => {
                controller.abort(new DOMException("Upstream stream aborted", "TimeoutError"));
              },
              onChunk: (chunk) => {
                usageObserver.push(chunk);
              },
              complete() {
                cleanupWinnerClientAbort();
                const tokenUsage = usageObserver.finish();
                deps.keyPool.reportSuccess(key.id);
                logResult(upstreamRes.status, successNote, tokenUsage);
              },
              fail(error, timedOut) {
                cleanupWinnerClientAbort();
                const tokenUsage = usageObserver.finish();
                if (clientSignal.aborted) {
                  recordCancellation(winnerKeyMeta, tokenUsage);
                  return;
                }
                const status = timedOut ? 504 : 502;
                const reason = timedOut
                  ? `上游流式空闲超时 (${deps.config.streamIdleTimeoutMs}ms)`
                  : `上游响应体中断: ${error instanceof Error ? error.message : String(error)}`;
                deps.keyPool.reportTransientFailure(key.id, deps.config.transientCooldownMs, status, reason);
                logResult(status, reason, tokenUsage);
              },
              cancel() {
                cleanupWinnerClientAbort();
                const tokenUsage = usageObserver.finish();
                recordCancellation(winnerKeyMeta, tokenUsage);
              },
            });

            settle(
              new Response(observedBody, {
                status: upstreamRes.status,
                headers: responseHeaders,
              })
            );
            return;
          }

          // Non-OK upstream response
          const errorText = await raceWithAbort(upstreamRes.text(), controller.signal);

          if (attempt.firstByteTimer !== undefined) {
            clearTimeout(attempt.firstByteTimer);
            attempt.firstByteTimer = undefined;
          }
          activeAttempts.delete(attemptId);

          if (settled || attempt.cancelReason !== null) {
            return;
          }

          const retryAfter = upstreamRes.headers.get("retry-after") ?? undefined;
          const contentType = upstreamRes.headers.get("content-type") || "application/json; charset=utf-8";
          const classified = classifyUpstreamError(
            upstreamRes.status,
            errorText,
            retryAfter,
            deps.config,
            key.consecutiveFailures
          );

          lastErrorResponse = {
            status: upstreamRes.status,
            bodyText: errorText,
            contentType,
            retryAfter,
          };
          lastErrorNote = classified.reason;
          lastKeyMeta = { id: key.id, label: maskApiKey(key.apiKey), name: key.name };

          console.warn(
            `[Proxy] key=#${key.id}(${maskApiKey(key.apiKey)}) ${method} ${c.req.path} -> ${upstreamRes.status} [${classified.action}]: ${classified.reason}`
          );

          if (classified.action === "invalidate_and_retry") {
            failedAttempts += 1;
            deps.keyPool.reportInvalid(key.id, upstreamRes.status, classified.reason);
            scheduleFill();
            return;
          }

          if (classified.action === "cooldown_and_retry") {
            failedAttempts += 1;
            deps.keyPool.reportCooldown(key.id, classified.cooldownMs, upstreamRes.status, classified.reason, { model });
            scheduleFill();
            return;
          }

          if (classified.action === "transient_and_retry") {
            failedAttempts += 1;
            deps.keyPool.reportTransientFailure(
              key.id,
              classified.cooldownMs,
              upstreamRes.status,
              classified.reason,
              { model: classified.modelScoped ? model : undefined }
            );
            scheduleFill();
            return;
          }

          // Non-retryable (client error or geo-restriction): cancel other racers & return immediately
          abortOtherAttempts("non_retryable", attemptId);
          activeAttempts.clear();
          recordAttemptOutcome({
            status: upstreamRes.status,
            latencyMs: Date.now() - startedAt,
            attempts: triedIds.size,
            failovers: recordedFailovers,
            keyId: key.id,
            keyLabel: maskApiKey(key.apiKey),
            keyName: key.name || null,
            note: classified.reason,
          });
          settle(
            new Response(errorText, {
              status: upstreamRes.status,
              headers: buildClientResponseHeaders(upstreamRes.headers, false),
            })
          );
        } catch (err) {
          if (preReadReader) {
            const readerToCancel = preReadReader;
            preReadReader = null;
            void readerToCancel.cancel(err).catch(() => {}).finally(() => safeReleaseReaderLock(readerToCancel));
          }
          if (attempt.firstByteTimer !== undefined) {
            clearTimeout(attempt.firstByteTimer);
            attempt.firstByteTimer = undefined;
          }
          activeAttempts.delete(attemptId);

          if (
            settled ||
            clientSignal.aborted ||
            attempt.cancelReason === "race_lost" ||
            attempt.cancelReason === "non_retryable" ||
            attempt.cancelReason === "client_aborted" ||
            attempt.cancelReason === "request_timeout"
          ) {
            return;
          }

          const errMsg = err instanceof Error ? err.message : String(err);
          const isTimeout = attempt.cancelReason === "first_byte_timeout";
          const status = isTimeout ? 504 : 502;
          const reason = isTimeout
            ? `上游首字超时 (${deps.config.firstByteTimeoutMs}ms)`
            : `上游网络异常: ${errMsg}`;

          console.error(`[Proxy] key=#${key.id}(${maskApiKey(key.apiKey)}) network error: ${reason}`);
          failedAttempts += 1;
          deps.keyPool.reportTransientFailure(key.id, deps.config.transientCooldownMs, status, reason);
          lastErrorResponse = {
            status,
            bodyText: JSON.stringify(buildProtocolError(target.protocol, status, reason)),
            contentType: "application/json; charset=utf-8",
          };
          lastErrorNote = reason;
          lastKeyMeta = { id: key.id, label: maskApiKey(key.apiKey), name: key.name };
          scheduleFill();
        }
      })().catch(onCoordinatorError);
    };

    const fillSlots = async () => {
      if (filling || settled) {
        fillRequested = true;
        return;
      }
      filling = true;
      try {
        do {
          fillRequested = false;
          while (
            !settled &&
            !clientSignal.aborted &&
            Date.now() < requestDeadline &&
            activeAttempts.size < targetConcurrency &&
            triedIds.size < maxAttempts
          ) {
            const acquired = await deps.keyPool.acquire({
              model,
              excludedIds: triedIds,
              signal: acquireSignal,
              allowCooldownWait: activeAttempts.size === 0,
            });

            if (settled || clientSignal.aborted) return;
            if (Date.now() >= requestDeadline) {
              onRequestBudgetTimeout();
              return;
            }

            if (!acquired.key) {
              lastAcquireFailure = {
                reason: acquired.reason,
                retryAfterSeconds: acquired.retryAfterSeconds,
              };
              break;
            }

            const key = acquired.key;
            triedIds.add(key.id);
            lastKeyMeta = { id: key.id, label: maskApiKey(key.apiKey), name: key.name };
            if (failedAttempts > recordedFailovers) {
              recordedFailovers += 1;
              deps.recordFailover();
            }
            launchAttempt(key);
            updatePendingActivity(key);
          }

          if (!settled && activeAttempts.size === 0) {
            if (Date.now() >= requestDeadline) {
              onRequestBudgetTimeout();
            } else {
              finalizeExhausted();
            }
            return;
          }
        } while (fillRequested && !settled);
      } finally {
        filling = false;
      }
    };

    const scheduleFill = () => {
      if (settled) return;
      void fillSlots().catch(onCoordinatorError);
    };

    clientSignal.addEventListener("abort", onClientAbort, { once: true });
    requestBudgetTimer = setTimeout(onRequestBudgetTimeout, Math.max(1, requestDeadline - Date.now()));
    scheduleHedgeEscalation();
    scheduleFill();
  });
}

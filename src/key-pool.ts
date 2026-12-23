import { setTimeout as delay } from "node:timers/promises";
import type { Dispatcher } from "undici";
import type { AppConfig } from "./config.js";
import type { KeyStore, StoredKey } from "./database.js";

export type EffectiveKeyStatus = "active" | "cooldown" | "invalid" | "disabled";

export interface ModelCooldownInfo {
  model: string;
  until: string;
  remainingMs: number;
  reason: string;
}

export interface KeySnapshot {
  id: number;
  maskedKey: string;
  name: string;
  enabled: boolean;
  effectiveStatus: EffectiveKeyStatus;
  cooldownUntil: string | null;
  cooldownRemainingMs: number;
  modelCooldowns: ModelCooldownInfo[];
  consecutiveFailures: number;
  totalRequests: number;
  successCount: number;
  failCount: number;
  lastUsedAt: string | null;
  lastErrorCode: number | null;
  lastErrorMessage: string | null;
  lastErrorAt: string | null;
  createdAt: string;
}

export interface PoolSummary {
  total: number;
  active: number;
  cooldown: number;
  invalid: number;
  disabled: number;
  totalRequests: number;
  successCount: number;
  failCount: number;
}

export type ErrorAction =
  | "cooldown_and_retry"
  | "invalidate_and_retry"
  | "transient_and_retry"
  | "abort_no_penalty"
  | "passthrough_no_retry";

export interface ErrorClassification {
  action: ErrorAction;
  retryable: boolean;
  reason: string;
  cooldownMs: number;
  isDailyQuota: boolean;
  modelScoped?: boolean;
}

export interface AcquireResult {
  key: StoredKey | null;
  reason?: "no_keys" | "all_cooling" | "all_tried";
  retryAfterSeconds?: number;
}

export interface ProbeResult {
  id: number;
  maskedKey: string;
  name: string;
  ok: boolean;
  status: number;
  latencyMs: number;
  message: string;
  effectiveStatus: EffectiveKeyStatus;
}

export type FetchInit = Omit<RequestInit, "dispatcher"> & { dispatcher?: Dispatcher };
export type FetchLike = (input: string, init?: FetchInit) => Promise<Response>;

const KEY_FORMAT_RE = /^[A-Za-z0-9._\-+=~]{10,512}$/;

function isKnownGoogleApiKeyPrefix(apiKey: string): boolean {
  return apiKey.startsWith("AIza") || apiKey.startsWith("AQ.");
}

export function maskApiKey(apiKey: string): string {
  if (apiKey.length <= 12) return "••••";
  return `${apiKey.slice(0, 8)}...${apiKey.slice(-4)}`;
}

export function validateApiKeyFormat(apiKey: string): {
  valid: boolean;
  reason?: string;
  warning?: string;
} {
  const trimmed = apiKey.trim();
  if (!trimmed) {
    return { valid: false, reason: "API Key 不能为空" };
  }
  if (/\s/.test(trimmed)) {
    return { valid: false, reason: "API Key 不能包含空白字符" };
  }
  if (!KEY_FORMAT_RE.test(trimmed)) {
    return { valid: false, reason: "API Key 格式不合法（长度需在 10～512 之间且仅含字母数字及 . _ - + = ~）" };
  }
  if (!isKnownGoogleApiKeyPrefix(trimmed)) {
    return {
      valid: true,
      warning: "该 Key 不是常见的 AIza 或 AQ. 开头，请确认是否为 Google AI Studio API Key",
    };
  }
  return { valid: true };
}

export function parseBatchKeys(rawText: string): Array<{ apiKey: string; name: string }> {
  const results: Array<{ apiKey: string; name: string }> = [];
  for (const rawLine of rawText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    // Support multiple keys separated by commas on a single line
    const commaParts = line.split(/\s*[,，]\s*/).filter(Boolean);
    if (
      commaParts.length >= 2 &&
      commaParts.every((p) => isKnownGoogleApiKeyPrefix(p) && KEY_FORMAT_RE.test(p))
    ) {
      for (const part of commaParts) {
        results.push({ apiKey: part, name: "" });
      }
      continue;
    }

    let apiKey = line;
    let name = "";

    const sepMatch = /^(.+?)(?:\s*[,，\t|]\s*|\s*[:：]\s+)(.+)$/.exec(line);
    if (sepMatch) {
      const left = sepMatch[1]!.trim();
      const right = sepMatch[2]!.trim();
      if (isKnownGoogleApiKeyPrefix(left) && !isKnownGoogleApiKeyPrefix(right)) {
        apiKey = left;
        name = right;
      } else if (isKnownGoogleApiKeyPrefix(right) && !isKnownGoogleApiKeyPrefix(left)) {
        name = left;
        apiKey = right;
      } else if (KEY_FORMAT_RE.test(right)) {
        name = left;
        apiKey = right;
      } else if (KEY_FORMAT_RE.test(left)) {
        apiKey = left;
        name = right;
      }
    }

    results.push({ apiKey, name });
  }
  return results;
}

function parseDurationMs(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  const secOnly = /^(\d+(?:\.\d+)?)s$/i.exec(trimmed);
  if (secOnly) {
    return Math.ceil(Number.parseFloat(secOnly[1]!) * 1000);
  }

  let totalMs = 0;
  let matched = false;
  const partRe = /(\d+(?:\.\d+)?)(h|m|s)/gi;
  let match: RegExpExecArray | null;
  while ((match = partRe.exec(trimmed)) !== null) {
    matched = true;
    const n = Number.parseFloat(match[1]!);
    const unit = match[2]!.toLowerCase();
    if (unit === "h") totalMs += n * 3_600_000;
    else if (unit === "m") totalMs += n * 60_000;
    else totalMs += n * 1_000;
  }
  return matched && totalMs > 0 ? Math.ceil(totalMs) : null;
}

function parseRetryAfterMs(headerValue: string | null | undefined, now: number): number | null {
  if (!headerValue) return null;
  const trimmed = headerValue.trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) {
    return Number.parseInt(trimmed, 10) * 1000;
  }
  const dateMs = Date.parse(trimmed);
  if (!Number.isNaN(dateMs) && dateMs > now) {
    return dateMs - now;
  }
  return null;
}

interface ParsedGoogleError {
  message: string;
  statusText: string;
  reasons: string[];
  quotaIds: string[];
  retryDelayMs: number | null;
}

function parseGoogleErrorBody(bodyText: string): ParsedGoogleError {
  const empty: ParsedGoogleError = {
    message: bodyText.slice(0, 300).trim(),
    statusText: "",
    reasons: [],
    quotaIds: [],
    retryDelayMs: null,
  };
  if (!bodyText.trim()) return empty;

  try {
    const raw = JSON.parse(bodyText) as unknown;
    const root = Array.isArray(raw) ? raw[0] : raw;
    const errObj =
      root && typeof root === "object" && "error" in root
        ? (root as { error?: Record<string, unknown> }).error
        : (root as Record<string, unknown> | undefined);

    if (!errObj || typeof errObj !== "object") return empty;

    const message = typeof errObj.message === "string" ? errObj.message : empty.message;
    const statusText = typeof errObj.status === "string" ? errObj.status : "";
    const reasons: string[] = [];
    const quotaIds: string[] = [];
    let retryDelayMs: number | null = null;

    if (Array.isArray(errObj.details)) {
      for (const detail of errObj.details) {
        if (!detail || typeof detail !== "object") continue;
        const d = detail as Record<string, unknown>;
        if (typeof d.reason === "string") {
          reasons.push(d.reason);
        }
        if (typeof d.retryDelay === "string") {
          const parsed = parseDurationMs(d.retryDelay);
          if (parsed !== null) {
            retryDelayMs = Math.max(retryDelayMs ?? 0, parsed);
          }
        }
        if (Array.isArray(d.violations)) {
          for (const v of d.violations) {
            if (v && typeof v === "object" && typeof (v as Record<string, unknown>).quotaId === "string") {
              quotaIds.push((v as Record<string, unknown>).quotaId as string);
            }
          }
        }
      }
    }

    return { message, statusText, reasons, quotaIds, retryDelayMs };
  } catch {
    return empty;
  }
}

export function classifyUpstreamError(
  status: number,
  bodyText: string,
  retryAfterHeader: string | null | undefined,
  config: Pick<AppConfig, "defaultCooldownMs" | "dailyQuotaCooldownMs" | "transientCooldownMs"> & {
    overloadCooldownMs?: number;
  },
  consecutiveFailures = 0,
  now = Date.now()
): ErrorClassification {
  const parsed = parseGoogleErrorBody(bodyText);
  const combined = `${parsed.statusText} ${parsed.reasons.join(" ")} ${parsed.quotaIds.join(" ")} ${parsed.message}`;

  // 1. Geo / region restriction is an exit-IP problem, never penalize or invalidate keys
  if (/user\s+location\s+is\s+not\s+supported|location\s+is\s+not\s+supported/i.test(combined)) {
    return {
      action: "abort_no_penalty",
      retryable: false,
      reason: "服务器出口地区不受 Google API 支持 (User location is not supported)",
      cooldownMs: 0,
      isDailyQuota: false,
    };
  }

  // 2. Definitive invalid / leaked / expired / blocked API key
  const hasInvalidReason = parsed.reasons.some((r) =>
    /^(API_KEY_INVALID|API_KEY_EXPIRED|API_KEY_SERVICE_BLOCKED|API_KEY_HTTP_REFERRER_BLOCKED|API_KEY_IP_ADDRESS_BLOCKED)$/i.test(
      r
    )
  );
  const msgIndicatesBadKey =
    /api[\s_-]*key[\s_-]*(not\s*valid|invalid|expired|revoked|leaked|suspended|disabled)/i.test(
      parsed.message
    ) ||
    /reported\s+as\s+leaked|consumer\s+.*suspended|has\s+been\s+suspended|billing\s+account\s+.*closed/i.test(
      parsed.message
    );

  if (
    status === 401 ||
    hasInvalidReason ||
    ((status === 400 || status === 403) && msgIndicatesBadKey)
  ) {
    return {
      action: "invalidate_and_retry",
      retryable: true,
      reason: parsed.message || `API Key 无效或被拒 (${status})`,
      cooldownMs: 0,
      isDailyQuota: false,
    };
  }

  // 3. Rate limit / quota exhausted
  if (status === 429 || /RESOURCE_EXHAUSTED/i.test(parsed.statusText)) {
    const isDailyQuota = /per\s*day|perday|daily|rpd/i.test(combined);
    const headerMs = parseRetryAfterMs(retryAfterHeader, now);
    const hintedMs = parsed.retryDelayMs ?? headerMs;

    let cooldownMs: number;
    if (hintedMs !== null && hintedMs > 0) {
      cooldownMs = Math.min(config.dailyQuotaCooldownMs, Math.max(5_000, hintedMs + 1_000));
    } else if (isDailyQuota) {
      cooldownMs = config.dailyQuotaCooldownMs;
    } else {
      const factor = Math.min(4, 2 ** Math.min(consecutiveFailures, 3));
      cooldownMs = Math.min(600_000, config.defaultCooldownMs * factor);
    }

    return {
      action: "cooldown_and_retry",
      retryable: true,
      reason: parsed.message || (isDailyQuota ? "每日配额已用尽 (429)" : "触发速率限制 (429)"),
      cooldownMs,
      isDailyQuota,
    };
  }

  // 4. Transient upstream server errors
  if (
    status === 408 ||
    status >= 500 ||
    /^(UNAVAILABLE|INTERNAL|DEADLINE_EXCEEDED|ABORTED)$/i.test(parsed.statusText)
  ) {
    const isOverload =
      status === 503 ||
      /^UNAVAILABLE$/i.test(parsed.statusText) ||
      /\boverloaded\b|high\s+demand/i.test(parsed.message);
    return {
      action: "transient_and_retry",
      retryable: true,
      reason: parsed.message || `上游临时错误 (${status})`,
      cooldownMs: isOverload
        ? (config.overloadCooldownMs ?? Math.min(config.transientCooldownMs, 5_000))
        : config.transientCooldownMs,
      isDailyQuota: false,
      modelScoped: isOverload,
    };
  }

  // 5. Client / request payload errors — return directly without penalizing the key
  return {
    action: "passthrough_no_retry",
    retryable: false,
    reason: parsed.message || `上游返回 ${status}`,
    cooldownMs: 0,
    isDailyQuota: false,
  };
}

interface ModelCooldownEntry {
  until: number;
  reason: string;
}

export class KeyPool {
  private readonly nextSlotAt = new Map<number, number>();
  private readonly modelCooldowns = new Map<number, Map<string, ModelCooldownEntry>>();
  private readonly transientBackoffUntil = new Map<number, number>();

  constructor(
    private readonly store: KeyStore,
    private readonly config: AppConfig
  ) {}

  private pruneInMemoryCooldowns(now: number): void {
    for (const [keyId, modelMap] of this.modelCooldowns.entries()) {
      for (const [model, entry] of modelMap.entries()) {
        if (entry.until <= now) {
          modelMap.delete(model);
        }
      }
      if (modelMap.size === 0) {
        this.modelCooldowns.delete(keyId);
      }
    }
    for (const [keyId, until] of this.transientBackoffUntil.entries()) {
      if (until <= now) {
        this.transientBackoffUntil.delete(keyId);
      }
    }
  }

  private getCooldownExpiry(key: StoredKey, model: string | undefined, now: number): number {
    let until = 0;
    if (key.status === "cooldown" && key.cooldownUntil > now) {
      until = Math.max(until, key.cooldownUntil);
    }
    const transient = this.transientBackoffUntil.get(key.id) ?? 0;
    if (transient > now) {
      until = Math.max(until, transient);
    }
    if (model) {
      const modelEntry = this.modelCooldowns.get(key.id)?.get(model);
      if (modelEntry && modelEntry.until > now) {
        until = Math.max(until, modelEntry.until);
      }
    }
    return until;
  }

  async acquire(options: {
    model?: string;
    excludedIds?: ReadonlySet<number>;
    signal?: AbortSignal;
    allowCooldownWait?: boolean;
    now?: () => number;
  } = {}): Promise<AcquireResult> {
    const excludedIds = options.excludedIds ?? new Set<number>();
    const nowFn = options.now ?? Date.now;
    const deadline = nowFn() + 6_000;

    while (true) {
      options.signal?.throwIfAborted();
      const now = nowFn();
      this.store.recoverExpiredCooldowns(now);
      this.pruneInMemoryCooldowns(now);

      const allEnabledValid = this.store
        .list()
        .filter((k) => k.enabled && k.status !== "invalid");

      if (allEnabledValid.length === 0) {
        return { key: null, reason: "no_keys" };
      }

      const untried = allEnabledValid.filter((k) => !excludedIds.has(k.id));
      if (untried.length === 0) {
        return { key: null, reason: "all_tried" };
      }

      const ready: StoredKey[] = [];
      let soonestCooldownUntil = Number.POSITIVE_INFINITY;

      for (const k of untried) {
        const coolUntil = this.getCooldownExpiry(k, options.model, now);
        if (coolUntil > now) {
          soonestCooldownUntil = Math.min(soonestCooldownUntil, coolUntil);
        } else {
          ready.push(k);
        }
      }

      if (ready.length === 0) {
        const waitMs = soonestCooldownUntil - now;
        if (options.allowCooldownWait !== false && waitMs > 0 && waitMs <= 3_000 && now + waitMs <= deadline) {
          await delay(waitMs, undefined, { signal: options.signal });
          continue;
        }
        return {
          key: null,
          reason: "all_cooling",
          retryAfterSeconds: Math.max(1, Math.ceil(waitMs / 1000)),
        };
      }

      // Apply the LRU and health score only among keys available at the same time.
      const scoreKey = (k: StoredKey, slot: number): number => {
        const base = Math.max(slot, k.lastUsedAt);
        const failurePenaltyMs =
          k.consecutiveFailures > 0 && k.lastErrorAt !== null && now - k.lastErrorAt < 600_000
            ? Math.min(300_000, k.consecutiveFailures * 30_000)
            : 0;
        return base + failurePenaltyMs;
      };

      let selected = ready[0]!;
      let prevSlot = this.nextSlotAt.get(selected.id) ?? 0;
      let scheduledAt = Math.max(now, prevSlot);
      let bestScore = scoreKey(selected, prevSlot);
      for (let i = 1; i < ready.length; i++) {
        const k = ready[i]!;
        const slot = this.nextSlotAt.get(k.id) ?? 0;
        const availableAt = Math.max(now, slot);
        if (availableAt > scheduledAt) continue;
        const score = scoreKey(k, slot);
        if (availableAt < scheduledAt || score < bestScore || (score === bestScore && k.id < selected.id)) {
          selected = k;
          prevSlot = slot;
          scheduledAt = availableAt;
          bestScore = score;
        }
      }

      if (scheduledAt > deadline) {
        return {
          key: null,
          reason: "all_cooling",
          retryAfterSeconds: Math.max(1, Math.ceil((scheduledAt - now) / 1000)),
        };
      }

      const nextSlot = scheduledAt + this.config.keyMinIntervalMs;
      this.nextSlotAt.set(selected.id, nextSlot);

      if (scheduledAt > now) {
        try {
          await delay(scheduledAt - now, undefined, { signal: options.signal });
        } catch (err) {
          if (this.nextSlotAt.get(selected.id) === nextSlot) {
            this.nextSlotAt.set(selected.id, prevSlot);
          }
          throw err;
        }
      }

      const current = this.store.getById(selected.id);
      const acquiredAt = nowFn();
      if (current && current.enabled && current.status !== "invalid" &&
          this.getCooldownExpiry(current, options.model, acquiredAt) <= acquiredAt) {
        this.store.touchUsed(current.id, acquiredAt);
        return { key: current };
      }
    }
  }

  reportSuccess(keyId: number, now = Date.now()): void {
    this.store.recordSuccess(keyId, now);
  }

  reportCooldown(
    keyId: number,
    cooldownMs: number,
    code: number,
    reason: string,
    opts: { model?: string; now?: number } = {}
  ): void {
    const now = opts.now ?? Date.now();
    const until = now + cooldownMs;

    if (opts.model) {
      let modelMap = this.modelCooldowns.get(keyId);
      if (!modelMap) {
        modelMap = new Map();
        this.modelCooldowns.set(keyId, modelMap);
      }
      const existing = modelMap.get(opts.model);
      modelMap.set(opts.model, {
        until: Math.max(existing?.until ?? 0, until),
        reason,
      });
      this.store.recordSoftFailure(keyId, code, `[${opts.model}] ${reason}`, now);
    } else {
      this.store.recordGlobalCooldown(keyId, until, code, reason, now);
    }
  }

  reportTransientFailure(
    keyId: number,
    cooldownMs: number,
    code: number,
    reason: string,
    opts: number | { model?: string; now?: number } = {}
  ): void {
    const now = typeof opts === "number" ? opts : (opts.now ?? Date.now());
    const model = typeof opts === "number" ? undefined : opts.model;

    if (model) {
      let modelMap = this.modelCooldowns.get(keyId);
      if (!modelMap) {
        modelMap = new Map();
        this.modelCooldowns.set(keyId, modelMap);
      }
      const existing = modelMap.get(model);
      modelMap.set(model, {
        until: Math.max(existing?.until ?? 0, now + cooldownMs),
        reason,
      });
      this.store.recordSoftFailure(keyId, code, `[${model}] ${reason}`, now);
      return;
    }

    this.transientBackoffUntil.set(keyId, Math.max(this.transientBackoffUntil.get(keyId) ?? 0, now + cooldownMs));
    this.store.recordSoftFailure(keyId, code, reason, now);
  }

  reportInvalid(keyId: number, code: number, reason: string, now = Date.now()): void {
    this.modelCooldowns.delete(keyId);
    this.transientBackoffUntil.delete(keyId);
    this.store.recordInvalid(keyId, code, reason, now);
  }

  resetKey(keyId: number): StoredKey | null {
    this.modelCooldowns.delete(keyId);
    this.transientBackoffUntil.delete(keyId);
    this.nextSlotAt.delete(keyId);
    return this.store.resetKey(keyId);
  }

  resetAll(): number {
    const hadInMemory = this.modelCooldowns.size + this.transientBackoffUntil.size;
    this.modelCooldowns.clear();
    this.transientBackoffUntil.clear();
    this.nextSlotAt.clear();
    return Math.max(this.store.resetAll(), hadInMemory);
  }

  removeKeyMemory(keyId: number): void {
    this.modelCooldowns.delete(keyId);
    this.transientBackoffUntil.delete(keyId);
    this.nextSlotAt.delete(keyId);
  }

  toSnapshot(k: StoredKey, now = Date.now()): KeySnapshot {
    const activeModelCooldowns: ModelCooldownInfo[] = [];
    const modelMap = this.modelCooldowns.get(k.id);
    if (modelMap) {
      for (const [model, entry] of modelMap.entries()) {
        if (entry.until > now) {
          activeModelCooldowns.push({
            model,
            until: new Date(entry.until).toISOString(),
            remainingMs: entry.until - now,
            reason: entry.reason,
          });
        }
      }
    }

    const transientUntil = this.transientBackoffUntil.get(k.id) ?? 0;
    const globalCooldownUntil = Math.max(
      k.status === "cooldown" && k.cooldownUntil > now ? k.cooldownUntil : 0,
      transientUntil > now ? transientUntil : 0
    );

    let effectiveStatus: EffectiveKeyStatus;
    if (!k.enabled) {
      effectiveStatus = "disabled";
    } else if (k.status === "invalid") {
      effectiveStatus = "invalid";
    } else if (globalCooldownUntil > now || activeModelCooldowns.length > 0) {
      effectiveStatus = "cooldown";
    } else {
      effectiveStatus = "active";
    }

    const maxCooldownUntil = Math.max(
      globalCooldownUntil,
      ...activeModelCooldowns.map((m) => Date.parse(m.until))
    );

    return {
      id: k.id,
      maskedKey: maskApiKey(k.apiKey),
      name: k.name,
      enabled: k.enabled,
      effectiveStatus,
      cooldownUntil: maxCooldownUntil > now ? new Date(maxCooldownUntil).toISOString() : null,
      cooldownRemainingMs: maxCooldownUntil > now ? maxCooldownUntil - now : 0,
      modelCooldowns: activeModelCooldowns,
      consecutiveFailures: k.consecutiveFailures,
      totalRequests: k.totalRequests,
      successCount: k.successCount,
      failCount: k.failCount,
      lastUsedAt: k.lastUsedAt > 0 ? new Date(k.lastUsedAt).toISOString() : null,
      lastErrorCode: k.lastErrorCode,
      lastErrorMessage: k.lastErrorMessage,
      lastErrorAt: k.lastErrorAt ? new Date(k.lastErrorAt).toISOString() : null,
      createdAt: new Date(k.createdAt).toISOString(),
    };
  }

  getSnapshots(now = Date.now()): KeySnapshot[] {
    this.store.recoverExpiredCooldowns(now);
    this.pruneInMemoryCooldowns(now);
    return this.store.list().map((k) => this.toSnapshot(k, now));
  }

  getSummary(now = Date.now(), snapshots = this.getSnapshots(now)): PoolSummary {
    const summary: PoolSummary = {
      total: snapshots.length,
      active: 0,
      cooldown: 0,
      invalid: 0,
      disabled: 0,
      totalRequests: 0,
      successCount: 0,
      failCount: 0,
    };
    for (const s of snapshots) {
      summary[s.effectiveStatus] += 1;
      summary.totalRequests += s.totalRequests;
      summary.successCount += s.successCount;
      summary.failCount += s.failCount;
    }
    return summary;
  }

  async probeKey(
    keyId: number,
    fetchFn: FetchLike,
    dispatcher?: Dispatcher,
    now = Date.now()
  ): Promise<ProbeResult | null> {
    const key = this.store.getById(keyId);
    if (!key) return null;

    const url = `${this.config.geminiApiBase}/v1beta/models?pageSize=1`;
    const started = Date.now();

    try {
      const res = await fetchFn(url, {
        method: "GET",
        headers: {
          "x-goog-api-key": key.apiKey,
          Accept: "application/json",
        },
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
        ...(dispatcher ? { dispatcher } : {}),
      });

      const latencyMs = Date.now() - started;
      const bodyText = await res.text();

      if (res.ok) {
        const updated = this.store.getById(key.id);
        if (!updated) return null;
        return {
          id: key.id,
          maskedKey: maskApiKey(key.apiKey),
          name: key.name,
          ok: true,
          status: res.status,
          latencyMs,
          message: "连接正常，Key 有效",
          effectiveStatus: this.toSnapshot(updated, Date.now()).effectiveStatus,
        };
      }

      const classified = classifyUpstreamError(
        res.status,
        bodyText,
        res.headers.get("retry-after"),
        this.config,
        key.consecutiveFailures,
        now
      );

      if (classified.action === "invalidate_and_retry") {
        this.modelCooldowns.delete(key.id);
        this.transientBackoffUntil.delete(key.id);
        this.store.recordProbeInvalid(key.id, res.status, classified.reason, Date.now());
      } else if (classified.action === "cooldown_and_retry") {
        const failedAt = Date.now();
        this.store.recordProbeCooldown(
          key.id,
          failedAt + classified.cooldownMs,
          res.status,
          classified.reason,
          failedAt
        );
      }

      const updated = this.store.getById(key.id);
      if (!updated) return null;
      return {
        id: key.id,
        maskedKey: maskApiKey(key.apiKey),
        name: key.name,
        ok: false,
        status: res.status,
        latencyMs,
        message: classified.reason,
        effectiveStatus: this.toSnapshot(updated, Date.now()).effectiveStatus,
      };
    } catch (err) {
      const latencyMs = Date.now() - started;
      const message = err instanceof Error ? err.message : String(err);
      const updated = this.store.getById(key.id);
      if (!updated) return null;
      return {
        id: key.id,
        maskedKey: maskApiKey(key.apiKey),
        name: key.name,
        ok: false,
        status: 0,
        latencyMs,
        message: `网络请求失败: ${message}`,
        effectiveStatus: this.toSnapshot(updated, Date.now()).effectiveStatus,
      };
    }
  }
}

import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type StoredKeyStatus = "active" | "cooldown" | "invalid";

export interface StoredClientKey {
  id: number;
  token: string;
  name: string;
  enabled: boolean;
  totalRequests: number;
  lastUsedAt: number;
  createdAt: number;
}

interface RawClientKeyRow {
  id: number;
  token: string;
  name: string;
  enabled: number;
  total_requests: number;
  last_used_at: number;
  created_at: number;
}

export interface TokenStats {
  prompt: number;
  completion: number;
  cached: number;
  total: number;
}

export interface UsageEventInput {
  ts?: number;
  model: string;
  protocol: string;
  status: number;
  ok: boolean;
  keyId?: number | null;
  clientKeyId?: number | null;
  latencyMs: number;
  failovers: number;
  promptTokens?: number;
  completionTokens?: number;
  cachedTokens?: number;
  totalTokens?: number;
}

export interface UsageBucket {
  start: number;
  end: number;
  total: number;
  byModel: Record<string, number>;
  tokens: TokenStats;
  tokensByModel: Record<string, TokenStats>;
}

export interface UsageSeriesResult {
  from: number;
  to: number;
  bucketMs: number;
  models: string[];
  buckets: UsageBucket[];
  totals: {
    requests: number;
    success: number;
    fail: number;
    failovers: number;
    byModel: Record<string, number>;
    tokens: TokenStats;
    tokensByModel: Record<string, TokenStats>;
  };
}

function emptyTokenStats(): TokenStats {
  return { prompt: 0, completion: 0, cached: 0, total: 0 };
}

function addTokenStats(target: TokenStats, prompt: number, completion: number, cached: number, total: number): void {
  target.prompt += prompt;
  target.completion += completion;
  target.cached += cached;
  target.total += total;
}

function mapClientKeyRow(row: RawClientKeyRow): StoredClientKey {
  return {
    id: row.id,
    token: row.token,
    name: row.name,
    enabled: row.enabled === 1,
    totalRequests: row.total_requests,
    lastUsedAt: row.last_used_at,
    createdAt: row.created_at,
  };
}

export interface StoredKey {
  id: number;
  apiKey: string;
  name: string;
  enabled: boolean;
  status: StoredKeyStatus;
  cooldownUntil: number;
  consecutiveFailures: number;
  totalRequests: number;
  successCount: number;
  failCount: number;
  lastUsedAt: number;
  lastErrorCode: number | null;
  lastErrorMessage: string | null;
  lastErrorAt: number | null;
  createdAt: number;
}

interface RawKeyRow {
  id: number;
  api_key: string;
  name: string;
  enabled: number;
  status: StoredKeyStatus;
  cooldown_until: number;
  consecutive_failures: number;
  total_requests: number;
  success_count: number;
  fail_count: number;
  last_used_at: number;
  last_error_code: number | null;
  last_error_message: string | null;
  last_error_at: number | null;
  created_at: number;
}

function mapRow(row: RawKeyRow): StoredKey {
  return {
    id: row.id,
    apiKey: row.api_key,
    name: row.name,
    enabled: row.enabled === 1,
    status: row.status,
    cooldownUntil: row.cooldown_until,
    consecutiveFailures: row.consecutive_failures,
    totalRequests: row.total_requests,
    successCount: row.success_count,
    failCount: row.fail_count,
    lastUsedAt: row.last_used_at,
    lastErrorCode: row.last_error_code,
    lastErrorMessage: row.last_error_message,
    lastErrorAt: row.last_error_at,
    createdAt: row.created_at,
  };
}

const SELECT_COLUMNS = `
  id, api_key, name, enabled, status, cooldown_until,
  consecutive_failures, total_requests, success_count, fail_count,
  last_used_at, last_error_code, last_error_message, last_error_at, created_at
`;

function truncateMessage(message: string, maxLen = 300): string {
  const cleaned = message.replace(/\s+/g, " ").trim();
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
}

export class KeyStore {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ":memory:") {
      mkdirSync(dirname(path), { recursive: true });
    }
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS api_keys (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        api_key TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL DEFAULT '',
        enabled INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'active',
        cooldown_until INTEGER NOT NULL DEFAULT 0,
        consecutive_failures INTEGER NOT NULL DEFAULT 0,
        total_requests INTEGER NOT NULL DEFAULT 0,
        success_count INTEGER NOT NULL DEFAULT 0,
        fail_count INTEGER NOT NULL DEFAULT 0,
        last_used_at INTEGER NOT NULL DEFAULT 0,
        last_error_code INTEGER,
        last_error_message TEXT,
        last_error_at INTEGER,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS app_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS client_keys (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        token TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL DEFAULT '',
        enabled INTEGER NOT NULL DEFAULT 1,
        total_requests INTEGER NOT NULL DEFAULT 0,
        last_used_at INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS usage_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts INTEGER NOT NULL,
        model TEXT NOT NULL,
        protocol TEXT NOT NULL,
        status INTEGER NOT NULL,
        ok INTEGER NOT NULL,
        key_id INTEGER,
        client_key_id INTEGER,
        latency_ms INTEGER NOT NULL DEFAULT 0,
        failovers INTEGER NOT NULL DEFAULT 0,
        prompt_tokens INTEGER NOT NULL DEFAULT 0,
        completion_tokens INTEGER NOT NULL DEFAULT 0,
        cached_tokens INTEGER NOT NULL DEFAULT 0,
        total_tokens INTEGER NOT NULL DEFAULT 0
      );

      CREATE INDEX IF NOT EXISTS idx_usage_events_ts ON usage_events(ts);
    `);
    this.ensureUsageTokenColumns();
    this.db.exec(`
      INSERT OR IGNORE INTO app_meta (key, value)
      SELECT 'total_failovers', (SELECT COALESCE(SUM(failovers), 0) FROM usage_events)
      WHERE NOT EXISTS (SELECT 1 FROM app_meta WHERE key = 'total_failovers');
    `);
  }

  private ensureUsageTokenColumns(): void {
    const columns = new Set(
      (this.db.prepare("PRAGMA table_info(usage_events)").all() as Array<{ name: string }>).map(
        (c) => c.name
      )
    );
    for (const col of ["prompt_tokens", "completion_tokens", "cached_tokens", "total_tokens"] as const) {
      if (!columns.has(col)) {
        this.db.exec(`ALTER TABLE usage_events ADD COLUMN ${col} INTEGER NOT NULL DEFAULT 0;`);
      }
    }
  }

  getTotalFailovers(): number {
    const row = this.db.prepare("SELECT value FROM app_meta WHERE key = 'total_failovers'").get();
    return Number(row?.value ?? 0);
  }

  recordFailover(): void {
    this.db.prepare("UPDATE app_meta SET value = value + 1 WHERE key = 'total_failovers'").run();
  }

  list(): StoredKey[] {
    const rows = this.db
      .prepare(`SELECT ${SELECT_COLUMNS} FROM api_keys ORDER BY id ASC`)
      .all() as unknown as RawKeyRow[];
    return rows.map(mapRow);
  }

  getById(id: number): StoredKey | null {
    const row = this.db
      .prepare(`SELECT ${SELECT_COLUMNS} FROM api_keys WHERE id = ?`)
      .get(id) as unknown as RawKeyRow | undefined;
    return row ? mapRow(row) : null;
  }

  getByApiKey(apiKey: string): StoredKey | null {
    const row = this.db
      .prepare(`SELECT ${SELECT_COLUMNS} FROM api_keys WHERE api_key = ?`)
      .get(apiKey) as unknown as RawKeyRow | undefined;
    return row ? mapRow(row) : null;
  }

  upsert(apiKey: string, name = "", now = Date.now()): { key: StoredKey; created: boolean } {
    const trimmedKey = apiKey.trim();
    const trimmedName = name.trim().slice(0, 64);
    const existing = this.getByApiKey(trimmedKey);

    if (existing) {
      const nextName = trimmedName || existing.name;
      this.db
        .prepare(`
          UPDATE api_keys
          SET name = ?, enabled = 1, status = 'active', cooldown_until = 0,
              consecutive_failures = 0, last_error_code = NULL,
              last_error_message = NULL, last_error_at = NULL
          WHERE id = ?
        `)
        .run(nextName, existing.id);
      return { key: this.getById(existing.id)!, created: false };
    }

    const result = this.db
      .prepare(`
        INSERT INTO api_keys (api_key, name, enabled, status, cooldown_until, created_at)
        VALUES (?, ?, 1, 'active', 0, ?)
      `)
      .run(trimmedKey, trimmedName, now);

    const insertedId = Number(result.lastInsertRowid);
    return { key: this.getById(insertedId)!, created: true };
  }

  seedInitialUpstreamKeys(apiKeys: string[]): StoredKey[] {
    if (apiKeys.length === 0) return [];

    return this.transaction(() => {
      // AUTOINCREMENT retains this entry after all upstream keys are deleted.
      const hadKeys = this.db
        .prepare("SELECT 1 FROM sqlite_sequence WHERE name = 'api_keys' AND seq > 0")
        .get();
      if (hadKeys) return [];

      return [...new Set(apiKeys)].map(
        (apiKey, index) => this.upsert(apiKey, `初始Key-${index + 1}`).key
      );
    });
  }

  updateMeta(id: number, patch: { name?: string; enabled?: boolean }): StoredKey | null {
    const existing = this.getById(id);
    if (!existing) return null;

    const nextName = patch.name !== undefined ? patch.name.trim().slice(0, 64) : existing.name;
    const nextEnabled = patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : existing.enabled ? 1 : 0;

    this.db
      .prepare("UPDATE api_keys SET name = ?, enabled = ? WHERE id = ?")
      .run(nextName, nextEnabled, id);

    return this.getById(id);
  }

  deleteById(id: number): StoredKey | null {
    const existing = this.getById(id);
    if (!existing) return null;
    this.db.prepare("DELETE FROM api_keys WHERE id = ?").run(id);
    return existing;
  }

  deleteInvalid(): number[] {
    // Match the panel's effective status. Disabled keys are a separate category.
    const deleted = this.db
      .prepare("DELETE FROM api_keys WHERE enabled = 1 AND status = 'invalid' RETURNING id")
      .all();
    return deleted.map((row) => Number(row.id));
  }

  recoverExpiredCooldowns(now = Date.now()): void {
    this.db
      .prepare(`
        UPDATE api_keys
        SET status = 'active', cooldown_until = 0
        WHERE status = 'cooldown' AND cooldown_until <= ?
      `)
      .run(now);
  }

  recordSuccess(id: number, now = Date.now()): void {
    this.db
      .prepare(`
        UPDATE api_keys
        SET consecutive_failures = CASE WHEN status = 'active' THEN 0 ELSE consecutive_failures END,
            total_requests = total_requests + 1,
            success_count = success_count + 1,
            last_used_at = ?
        WHERE id = ?
      `)
      .run(now, id);
  }

  recordGlobalCooldown(
    id: number,
    until: number,
    code: number,
    message: string,
    now = Date.now()
  ): void {
    this.db
      .prepare(`
        UPDATE api_keys
        SET status = 'cooldown',
            cooldown_until = MAX(cooldown_until, ?),
            consecutive_failures = consecutive_failures + 1,
            total_requests = total_requests + 1,
            fail_count = fail_count + 1,
            last_used_at = ?,
            last_error_code = ?,
            last_error_message = ?,
            last_error_at = ?
        WHERE id = ? AND status <> 'invalid'
      `)
      .run(until, now, code, truncateMessage(message), now, id);
  }

  recordSoftFailure(id: number, code: number, message: string, now = Date.now()): void {
    this.db
      .prepare(`
        UPDATE api_keys
        SET consecutive_failures = consecutive_failures + 1,
            total_requests = total_requests + 1,
            fail_count = fail_count + 1,
            last_used_at = ?,
            last_error_code = ?,
            last_error_message = ?,
            last_error_at = ?
        WHERE id = ?
      `)
      .run(now, code, truncateMessage(message), now, id);
  }

  recordInvalid(id: number, code: number, message: string, now = Date.now()): void {
    this.db
      .prepare(`
        UPDATE api_keys
        SET status = 'invalid',
            cooldown_until = 0,
            consecutive_failures = consecutive_failures + 1,
            total_requests = total_requests + 1,
            fail_count = fail_count + 1,
            last_used_at = ?,
            last_error_code = ?,
            last_error_message = ?,
            last_error_at = ?
        WHERE id = ?
      `)
      .run(now, code, truncateMessage(message), now, id);
  }

  recordProbeCooldown(id: number, until: number, code: number, message: string, now = Date.now()): void {
    this.db
      .prepare(`
        UPDATE api_keys
        SET status = 'cooldown', cooldown_until = MAX(cooldown_until, ?),
            last_error_code = ?, last_error_message = ?, last_error_at = ?
        WHERE id = ? AND status <> 'invalid'
      `)
      .run(until, code, truncateMessage(message), now, id);
  }

  recordProbeInvalid(id: number, code: number, message: string, now = Date.now()): void {
    this.db
      .prepare(`
        UPDATE api_keys
        SET status = 'invalid',
            cooldown_until = 0,
            last_error_code = ?,
            last_error_message = ?,
            last_error_at = ?
        WHERE id = ?
      `)
      .run(code, truncateMessage(message), now, id);
  }

  touchUsed(id: number, now = Date.now()): void {
    this.db.prepare("UPDATE api_keys SET last_used_at = ? WHERE id = ?").run(now, id);
  }

  resetKey(id: number): StoredKey | null {
    const existing = this.getById(id);
    if (!existing) return null;
    this.db
      .prepare(`
        UPDATE api_keys
        SET status = 'active',
            cooldown_until = 0,
            consecutive_failures = 0,
            last_error_code = NULL,
            last_error_message = NULL,
            last_error_at = NULL
        WHERE id = ?
      `)
      .run(id);
    return this.getById(id);
  }

  resetAll(): number {
    const result = this.db
      .prepare(`
        UPDATE api_keys
        SET status = 'active',
            cooldown_until = 0,
            consecutive_failures = 0,
            last_error_code = NULL,
            last_error_message = NULL,
            last_error_at = NULL
        WHERE status IN ('cooldown', 'invalid') OR cooldown_until > 0 OR consecutive_failures > 0
      `)
      .run();
    return Number(result.changes);
  }

  // -------------------------------------------------------------------------
  // Client Access Keys (我的密钥)
  // -------------------------------------------------------------------------
  ensureSeededClientKey(authKey: string, now = Date.now()): void {
    const trimmed = authKey.trim();
    if (!trimmed) return;
    const hash = createHash("sha256").update(trimmed).digest("hex");
    this.transaction(() => {
      const meta = this.db
        .prepare("SELECT value FROM app_meta WHERE key = 'env_auth_key_hash'")
        .get() as { value: string } | undefined;
      if (meta?.value === hash) return;

      if (meta) {
        const previous = this.listClientKeys().find(
          (key) => createHash("sha256").update(key.token).digest("hex") === meta.value
        );
        if (previous) {
          this.db.prepare("UPDATE client_keys SET enabled = 0 WHERE id = ?").run(previous.id);
        }
      }

      this.db
        .prepare(`
          INSERT INTO client_keys (token, name, enabled, total_requests, last_used_at, created_at)
          VALUES (?, ?, 1, 0, 0, ?)
          ON CONFLICT(token) DO UPDATE SET enabled = 1
        `)
        .run(trimmed, "默认主密钥 (.env)", now);

      this.db
        .prepare(`
          INSERT INTO app_meta (key, value) VALUES ('env_auth_key_hash', ?)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value
        `)
        .run(hash);
    });
  }

  countClientKeys(): number {
    return Number(this.db.prepare("SELECT COUNT(*) AS total FROM client_keys").get()!.total);
  }

  listClientKeys(): StoredClientKey[] {
    const rows = this.db
      .prepare(`
        SELECT id, token, name, enabled, total_requests, last_used_at, created_at
        FROM client_keys
        ORDER BY id ASC
      `)
      .all() as unknown as RawClientKeyRow[];
    return rows.map(mapClientKeyRow);
  }

  getClientKeyById(id: number): StoredClientKey | null {
    const row = this.db
      .prepare(`
        SELECT id, token, name, enabled, total_requests, last_used_at, created_at
        FROM client_keys
        WHERE id = ?
      `)
      .get(id) as unknown as RawClientKeyRow | undefined;
    return row ? mapClientKeyRow(row) : null;
  }

  getClientKeyByToken(token: string): StoredClientKey | null {
    const row = this.db
      .prepare(`
        SELECT id, token, name, enabled, total_requests, last_used_at, created_at
        FROM client_keys
        WHERE token = ?
      `)
      .get(token) as unknown as RawClientKeyRow | undefined;
    return row ? mapClientKeyRow(row) : null;
  }

  createClientKey(
    token: string,
    name = "",
    now = Date.now()
  ): { key: StoredClientKey; created: boolean } {
    const trimmedToken = token.trim();
    const trimmedName = name.trim().slice(0, 64);
    const existing = this.getClientKeyByToken(trimmedToken);
    if (existing) {
      return { key: existing, created: false };
    }

    const result = this.db
      .prepare(`
        INSERT INTO client_keys (token, name, enabled, total_requests, last_used_at, created_at)
        VALUES (?, ?, 1, 0, 0, ?)
      `)
      .run(trimmedToken, trimmedName, now);

    const insertedId = Number(result.lastInsertRowid);
    return { key: this.getClientKeyById(insertedId)!, created: true };
  }

  updateClientKey(
    id: number,
    patch: { name?: string; enabled?: boolean }
  ): StoredClientKey | null {
    const existing = this.getClientKeyById(id);
    if (!existing) return null;

    const nextName = patch.name !== undefined ? patch.name.trim().slice(0, 64) : existing.name;
    const nextEnabled =
      patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : existing.enabled ? 1 : 0;

    this.db
      .prepare("UPDATE client_keys SET name = ?, enabled = ? WHERE id = ?")
      .run(nextName, nextEnabled, id);

    return this.getClientKeyById(id);
  }

  deleteClientKey(id: number): StoredClientKey | null {
    const existing = this.getClientKeyById(id);
    if (!existing) return null;
    this.db.prepare("DELETE FROM client_keys WHERE id = ?").run(id);
    return existing;
  }

  recordClientKeyUsage(id: number, now = Date.now()): void {
    this.db
      .prepare(`
        UPDATE client_keys
        SET total_requests = total_requests + 1,
            last_used_at = ?
        WHERE id = ?
      `)
      .run(now, id);
  }

  // -------------------------------------------------------------------------
  // Persistent Usage Monitoring (用量监控)
  // -------------------------------------------------------------------------
  recordUsageEvent(event: UsageEventInput): void {
    const ts = event.ts ?? Date.now();
    const model = event.model.trim().slice(0, 128) || "other";
    const promptTokens = Math.max(0, Math.round(event.promptTokens ?? 0));
    const completionTokens = Math.max(0, Math.round(event.completionTokens ?? 0));
    const cachedTokens = promptTokens > 0
      ? Math.min(promptTokens, Math.max(0, Math.round(event.cachedTokens ?? 0)))
      : 0;
    const rawTotal = Math.max(0, Math.round(event.totalTokens ?? 0));
    const totalTokens = rawTotal > 0 ? rawTotal : promptTokens + completionTokens;

    const result = this.db
      .prepare(`
        INSERT INTO usage_events (
          ts, model, protocol, status, ok, key_id, client_key_id, latency_ms, failovers,
          prompt_tokens, completion_tokens, cached_tokens, total_tokens
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        ts,
        model,
        event.protocol,
        event.status,
        event.ok ? 1 : 0,
        event.keyId ?? null,
        event.clientKeyId ?? null,
        Math.max(0, Math.round(event.latencyMs)),
        Math.max(0, Math.round(event.failovers)),
        promptTokens,
        completionTokens,
        cachedTokens,
        totalTokens
      );

    const rowId = Number(result.lastInsertRowid);
    if (rowId > 0 && rowId % 500 === 0) {
      const cutoff = ts - 90 * 24 * 60 * 60 * 1000;
      this.db.prepare("DELETE FROM usage_events WHERE ts < ?").run(cutoff);
    }
  }

  queryUsageSeries(params: {
    from: number;
    to: number;
    bucketMs: number;
  }): UsageSeriesResult {
    const from = Math.floor(params.from);
    const to = Math.max(from + 1, Math.floor(params.to));
    const bucketMs = Math.max(60_000, Math.floor(params.bucketMs));

    const bucketCount = Math.max(1, Math.min(200, Math.ceil((to - from) / bucketMs)));
    const buckets: UsageBucket[] = [];
    for (let i = 0; i < bucketCount; i++) {
      const start = from + i * bucketMs;
      const end = Math.min(to, start + bucketMs);
      buckets.push({
        start,
        end,
        total: 0,
        byModel: Object.create(null) as Record<string, number>,
        tokens: emptyTokenStats(),
        tokensByModel: Object.create(null) as Record<string, TokenStats>,
      });
    }

    // Keep individual events in SQLite. Clamp cached tokens and derive missing
    // totals per event before summing, including data from older databases.
    const rows = this.db
      .prepare(`
        SELECT CAST((ts - ?) / ? AS INTEGER) AS bucket_index, model,
               COUNT(*) AS requests, SUM(ok = 1) AS success, SUM(failovers) AS failovers,
               SUM(MAX(0, prompt_tokens)) AS prompt_tokens,
               SUM(MAX(0, completion_tokens)) AS completion_tokens,
               SUM(MAX(0, MIN(prompt_tokens, cached_tokens))) AS cached_tokens,
               SUM(CASE WHEN total_tokens > 0 THEN total_tokens
                        ELSE MAX(0, prompt_tokens) + MAX(0, completion_tokens) END) AS total_tokens
        FROM usage_events
        WHERE ts >= ? AND ts < ?
        GROUP BY bucket_index, model
      `)
      .all(from, bucketMs, from, to) as Array<{
        bucket_index: number;
        model: string;
        requests: number;
        success: number;
        failovers: number;
        prompt_tokens: number;
        completion_tokens: number;
        cached_tokens: number;
        total_tokens: number;
      }>;

    const byModelTotal = Object.create(null) as Record<string, number>;
    const tokensTotal = emptyTokenStats();
    const tokensByModelTotal = Object.create(null) as Record<string, TokenStats>;
    let requests = 0;
    let success = 0;
    let failovers = 0;

    for (const row of rows) {
      const idx = Math.min(bucketCount - 1, row.bucket_index);
      const bucket = buckets[idx]!;
      const model = row.model || "other";
      const { prompt_tokens: prompt, completion_tokens: completion, cached_tokens: cached, total_tokens: total } = row;

      bucket.total += row.requests;
      bucket.byModel[model] = (bucket.byModel[model] ?? 0) + row.requests;
      addTokenStats(bucket.tokens, prompt, completion, cached, total);
      const bucketModelTokens = bucket.tokensByModel[model] ??= emptyTokenStats();
      addTokenStats(bucketModelTokens, prompt, completion, cached, total);

      byModelTotal[model] = (byModelTotal[model] ?? 0) + row.requests;
      addTokenStats(tokensTotal, prompt, completion, cached, total);
      const totalModelTokens = tokensByModelTotal[model] ??= emptyTokenStats();
      addTokenStats(totalModelTokens, prompt, completion, cached, total);

      requests += row.requests;
      success += row.success;
      failovers += row.failovers;
    }

    const models = Object.keys(byModelTotal).sort((a, b) => {
      const diff = (byModelTotal[b] ?? 0) - (byModelTotal[a] ?? 0);
      return diff !== 0 ? diff : a.localeCompare(b);
    });

    return {
      from,
      to,
      bucketMs,
      models,
      buckets,
      totals: {
        requests,
        success,
        fail: requests - success,
        failovers,
        byModel: byModelTotal,
        tokens: tokensTotal,
        tokensByModel: tokensByModelTotal,
      },
    };
  }

  private transaction<T>(work: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  close(): void {
    this.db.close();
  }
}

import test from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../src/config.js";
import { KeyStore } from "../src/database.js";
import {
  KeyPool,
  classifyUpstreamError,
  maskApiKey,
  parseBatchKeys,
  validateApiKeyFormat,
} from "../src/key-pool.js";

const baseConfig = loadConfig({
  AUTH_KEY: "test-auth-key",
  DB_PATH: ":memory:",
  KEY_MIN_INTERVAL_MS: "0",
  DEFAULT_COOLDOWN_MS: "60000",
  DAILY_QUOTA_COOLDOWN_MS: "1800000",
  TRANSIENT_COOLDOWN_MS: "15000",
});

test("maskApiKey & validateApiKeyFormat handle normal and malformed inputs", () => {
  assert.equal(maskApiKey("AIzaSyABCDEF1234567890WXYZ"), "AIzaSyAB...WXYZ");
  assert.equal(maskApiKey("short"), "••••");

  assert.equal(validateApiKeyFormat("AIzaSyABCDEF1234567890WXYZ").valid, true);
  assert.equal(validateApiKeyFormat("AIzaSyABCDEF1234567890WXYZ").warning, undefined);

  assert.equal(validateApiKeyFormat("AQ.SAMPLEABCDEF1234567890_xyz-123").valid, true);
  assert.equal(validateApiKeyFormat("AQ.SAMPLEABCDEF1234567890_xyz-123").warning, undefined);

  const nonAiza = validateApiKeyFormat("custom_valid_key_12345");
  assert.equal(nonAiza.valid, true);
  assert.ok(nonAiza.warning);

  assert.equal(validateApiKeyFormat("").valid, false);
  assert.equal(validateApiKeyFormat("AIza has space").valid, false);
  assert.equal(validateApiKeyFormat("too-short").valid, false);
});

test("parseBatchKeys parses plain lines, comments, AQ. keys, and remark pairs", () => {
  const input = `
    # comment line
    AIzaTest0001
    AQ.SAMPLEKeyDot1234567890
    主账号,AIzaTest0002
    AIzaTest0003,备用账号
    测试号: AIzaTest0004
    新格式号,AQ.SAMPLEKeyFive1234567890
    AQ.SAMPLEKeySix1234567890,新格式备注
    AQ.SAMPLEKeySeven123456,AQ.SAMPLEKeyEight123456
  `;
  const parsed = parseBatchKeys(input);
  assert.deepEqual(parsed, [
    { apiKey: "AIzaTest0001", name: "" },
    { apiKey: "AQ.SAMPLEKeyDot1234567890", name: "" },
    { apiKey: "AIzaTest0002", name: "主账号" },
    { apiKey: "AIzaTest0003", name: "备用账号" },
    { apiKey: "AIzaTest0004", name: "测试号" },
    { apiKey: "AQ.SAMPLEKeyFive1234567890", name: "新格式号" },
    { apiKey: "AQ.SAMPLEKeySix1234567890", name: "新格式备注" },
    { apiKey: "AQ.SAMPLEKeySeven123456", name: "" },
    { apiKey: "AQ.SAMPLEKeyEight123456", name: "" },
  ]);
});

test("classifyUpstreamError accurately classifies Gemini API error payloads", () => {
  // 1. Geo restriction -> abort without penalty
  const geo = classifyUpstreamError(
    400,
    JSON.stringify({
      error: {
        code: 400,
        message: "User location is not supported for the API use.",
        status: "FAILED_PRECONDITION",
      },
    }),
    null,
    baseConfig
  );
  assert.equal(geo.action, "abort_no_penalty");
  assert.equal(geo.retryable, false);

  // 2. Google 400 API_KEY_INVALID -> invalidate and retry
  const invalidKey = classifyUpstreamError(
    400,
    JSON.stringify({
      error: {
        code: 400,
        message: "API key not valid. Please pass a valid API key.",
        status: "INVALID_ARGUMENT",
        details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "API_KEY_INVALID" }],
      },
    }),
    null,
    baseConfig
  );
  assert.equal(invalidKey.action, "invalidate_and_retry");
  assert.equal(invalidKey.retryable, true);

  // 3. Leaked key 403 -> invalidate and retry
  const leaked = classifyUpstreamError(
    403,
    JSON.stringify({
      error: {
        code: 403,
        message: "Your API key was reported as leaked. Please use another API key.",
        status: "PERMISSION_DENIED",
      },
    }),
    null,
    baseConfig
  );
  assert.equal(leaked.action, "invalidate_and_retry");
  assert.equal(leaked.retryable, true);

  const forbiddenModel = classifyUpstreamError(
    403,
    JSON.stringify({
      error: { status: "PERMISSION_DENIED", message: "Permission denied for this model in this project." },
    }),
    null,
    baseConfig
  );
  assert.equal(forbiddenModel.action, "passthrough_no_retry");
  assert.equal(forbiddenModel.retryable, false);

  // 4. 429 with RetryInfo retryDelay -> cooldown and retry
  const rl = classifyUpstreamError(
    429,
    JSON.stringify({
      error: {
        code: 429,
        message: "You exceeded your current quota.",
        status: "RESOURCE_EXHAUSTED",
        details: [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "42s" }],
      },
    }),
    null,
    baseConfig
  );
  assert.equal(rl.action, "cooldown_and_retry");
  assert.equal(rl.retryable, true);
  assert.equal(rl.cooldownMs, 43_000);
  assert.equal(rl.isDailyQuota, false);

  // 5. Daily quota 429 -> extended cooldown
  const daily = classifyUpstreamError(
    429,
    JSON.stringify({
      error: {
        code: 429,
        message: "Quota exceeded for quota metric 'GenerateRequestsPerDayPerProjectPerModel'",
        status: "RESOURCE_EXHAUSTED",
      },
    }),
    null,
    baseConfig
  );
  assert.equal(daily.action, "cooldown_and_retry");
  assert.equal(daily.isDailyQuota, true);
  assert.equal(daily.cooldownMs, baseConfig.dailyQuotaCooldownMs);

  // 6. 503 Overloaded -> model-scoped short transient and retry
  const overloaded = classifyUpstreamError(
    503,
    JSON.stringify({ error: { code: 503, message: "The model is overloaded.", status: "UNAVAILABLE" } }),
    null,
    baseConfig
  );
  assert.equal(overloaded.action, "transient_and_retry");
  assert.equal(overloaded.retryable, true);
  assert.equal(overloaded.cooldownMs, baseConfig.overloadCooldownMs);
  assert.equal(overloaded.modelScoped, true);

  // 7. Ordinary client 400 -> passthrough without retry
  const badReq = classifyUpstreamError(
    400,
    JSON.stringify({
      error: { code: 400, message: "Invalid value at 'contents[0]'", status: "INVALID_ARGUMENT" },
    }),
    null,
    baseConfig
  );
  assert.equal(badReq.action, "passthrough_no_retry");
  assert.equal(badReq.retryable, false);
});

test("KeyPool performs fair LRU rotation, per-model cooldown isolation, and auto-recovery", async () => {
  const store = new KeyStore(":memory:");
  const pool = new KeyPool(store, baseConfig);

  try {
    const k1 = store.upsert("AIzaSyKey1_000000000001", "k1", 1000).key;
    const k2 = store.upsert("AIzaSyKey2_000000000002", "k2", 1001).key;
    const k3 = store.upsert("AIzaSyKey3_000000000003", "k3", 1002).key;

    let clock = 10_000;
    const nowFn = () => clock;

    // 1. Fair rotation: k1 -> k2 -> k3 -> k1
    const order: number[] = [];
    for (let i = 0; i < 4; i++) {
      clock += 100;
      const res = await pool.acquire({ model: "gemini-2.5-pro", now: nowFn });
      assert.ok(res.key);
      order.push(res.key.id);
      pool.reportSuccess(res.key.id, clock);
    }
    assert.deepEqual(order, [k1.id, k2.id, k3.id, k1.id]);

    // 2. Per-model cooldown: cool k2 & k3 for gemini-2.5-pro, keep k1 available
    pool.reportCooldown(k2.id, 30_000, 429, "RPM limit", { model: "gemini-2.5-pro", now: clock });
    pool.reportCooldown(k3.id, 30_000, 429, "RPM limit", { model: "gemini-2.5-pro", now: clock });

    clock += 100;
    const proRes = await pool.acquire({ model: "gemini-2.5-pro", now: nowFn });
    assert.equal(proRes.key?.id, k1.id);

    // But k2 & k3 are STILL eligible for gemini-2.5-flash!
    clock += 100;
    const flashRes = await pool.acquire({
      model: "gemini-2.5-flash",
      excludedIds: new Set([k1.id]),
      now: nowFn,
    });
    assert.ok(flashRes.key && (flashRes.key.id === k2.id || flashRes.key.id === k3.id));

    // 3. Global cooldown when all keys are cooling returns all_cooling + retryAfterSeconds
    pool.reportCooldown(k1.id, 20_000, 429, "Daily limit without a model", { now: clock });
    const blocked = await pool.acquire({ model: "gemini-2.5-pro", now: nowFn });
    assert.equal(blocked.key, null);
    assert.equal(blocked.reason, "all_cooling");
    assert.ok((blocked.retryAfterSeconds ?? 0) >= 19);

    // 4. Advance clock past cooldown -> auto recovers!
    clock += 35_000;
    const recovered = await pool.acquire({ model: "gemini-2.5-pro", now: nowFn });
    assert.ok(recovered.key);

    // 5. Disabled and invalid keys are skipped
    store.updateMeta(k1.id, { enabled: false });
    pool.reportInvalid(k2.id, 400, "API_KEY_INVALID", clock);
    clock += 100;
    const onlyK3 = await pool.acquire({ model: "gemini-2.5-pro", now: nowFn });
    assert.equal(onlyK3.key?.id, k3.id);

    // 6. resetAll restores invalid key k2 (while keeping disabled k1 disabled)
    pool.resetAll();
    const snaps = pool.getSnapshots(clock);
    assert.equal(snaps.find((s) => s.id === k1.id)?.effectiveStatus, "disabled");
    assert.equal(snaps.find((s) => s.id === k2.id)?.effectiveStatus, "active");
  } finally {
    store.close();
  }
});

test("KeyPool isolates 503 overload cooldown by model and gently deprioritizes recently failed keys", async () => {
  const store = new KeyStore(":memory:");
  const pool = new KeyPool(store, baseConfig);

  try {
    const k1 = store.upsert("AIzaSyHealth1_0000000001", "k1", 1000).key;
    const k2 = store.upsert("AIzaSyHealth2_0000000002", "k2", 1001).key;
    let clock = 100_000;
    const nowFn = () => clock;

    // Report model-scoped 503 overload on k1 for gemini-2.5-flash (5s cooldown)
    pool.reportTransientFailure(k1.id, 5_000, 503, "The model is overloaded.", {
      model: "gemini-2.5-flash",
      now: clock,
    });

    // k1 is cooling for gemini-2.5-flash, so k2 is selected
    const flashPick = await pool.acquire({ model: "gemini-2.5-flash", now: nowFn });
    assert.equal(flashPick.key?.id, k2.id);

    // But k1 is STILL immediately usable for another model!
    const otherModelPick = await pool.acquire({
      model: "gemini-2.5-flash-lite",
      excludedIds: new Set([k2.id]),
      now: nowFn,
    });
    assert.equal(otherModelPick.key?.id, k1.id);

    // After 6s, k1's 5s overload cooldown expires, and both k1 and k2 have similar lastUsedAt,
    // but k1 has consecutiveFailures=1 while k2 is healthy -> k2 should be preferred over k1!
    clock += 6_000;
    pool.reportSuccess(k2.id, clock - 1_000);
    const healthyFirst = await pool.acquire({ model: "gemini-2.5-flash", now: nowFn });
    assert.equal(healthyFirst.key?.id, k2.id);
  } finally {
    store.close();
  }
});

test("KeyPool prefers the earliest slot over a lower failure penalty", async (t) => {
  const store = new KeyStore(":memory:");
  t.after(() => store.close());
  const pool = new KeyPool(store, { ...baseConfig, keyMinIntervalMs: 10_000 });
  const a = store.upsert("upstream-key-a").key;
  const b = store.upsert("upstream-key-b").key;
  let clock = 100_000;
  const options = { model: "flash", now: () => clock };

  pool.reportCooldown(b.id, 60_000, 429, "Pro quota", { model: "pro", now: clock });
  assert.equal((await pool.acquire(options)).key?.id, a.id);
  clock += 1_000;
  assert.equal((await pool.acquire(options)).key?.id, b.id);

  // Both slots are reserved. A now has a higher penalty but its slot is available sooner.
  pool.reportCooldown(a.id, 60_000, 429, "Pro quota", { model: "pro", now: clock });
  pool.reportSuccess(b.id, clock);
  const waiting = await pool.acquire(options);
  assert.equal(waiting.reason, "all_cooling");
  assert.equal(waiting.retryAfterSeconds, 9);
});

test("A rate-limited probe cools the key without counting a proxy request or changing LRU", async (t) => {
  const store = new KeyStore(":memory:");
  t.after(() => store.close());
  const pool = new KeyPool(store, baseConfig);
  const { key } = store.upsert("upstream-key-probe");
  pool.reportSuccess(key.id, 100_000);
  const limited = async () => new Response("Quota", { status: 429 });
  const result = await pool.probeKey(key.id, limited);
  assert.equal(result?.status, 429);
  assert.equal(result?.effectiveStatus, "cooldown");
  const current = store.getById(key.id)!;
  assert.equal(current.lastErrorCode, 429);
  assert.equal(current.totalRequests, 1);
  assert.equal(current.failCount, 0);
  assert.equal(current.consecutiveFailures, 0);
  assert.equal(current.lastUsedAt, 100_000);

  pool.reportInvalid(key.id, 401, "Invalid API key");
  assert.equal((await pool.probeKey(key.id, limited))?.effectiveStatus, "invalid");
  assert.equal(store.getById(key.id)?.lastErrorCode, 401);
});

test("KeyPool summarizes the supplied snapshot even after the store changes", (t) => {
  const store = new KeyStore(":memory:");
  t.after(() => store.close());
  const pool = new KeyPool(store, baseConfig);
  const { key } = store.upsert("upstream-key-summary");
  const now = Date.now();
  const snapshots = pool.getSnapshots(now);
  store.updateMeta(key.id, { enabled: false });
  assert.equal(pool.getSummary(now, snapshots).active, 1);
  assert.equal(pool.getSummary(now).disabled, 1);
});

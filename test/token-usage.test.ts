import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { KeyStore } from "../src/database.js";
import {
  ResponseUsageObserver,
  extractTokenUsageFromObject,
} from "../src/token-usage.js";

const enc = new TextEncoder();

test("extractTokenUsageFromObject parses OpenAI usage with prompt_tokens_details.cached_tokens", () => {
  const usage = extractTokenUsageFromObject({
    id: "chatcmpl-1",
    usage: {
      prompt_tokens: 2000,
      completion_tokens: 300,
      total_tokens: 2300,
      prompt_tokens_details: {
        cached_tokens: 1500,
      },
    },
  });

  assert.deepEqual(usage, {
    promptTokens: 2000,
    completionTokens: 300,
    cachedTokens: 1500,
    totalTokens: 2300,
  });
});

test("extractTokenUsageFromObject supports fallback cached token keys and clamps cachedTokens <= promptTokens", () => {
  const withFallback = extractTokenUsageFromObject({
    usage: {
      prompt_tokens: 100,
      completion_tokens: 25,
      prompt_cache_hit_tokens: 150,
    },
  });
  assert.deepEqual(withFallback, {
    promptTokens: 100,
    completionTokens: 25,
    cachedTokens: 100,
    totalTokens: 125,
  });

  const withDirectCached = extractTokenUsageFromObject({
    usage: {
      prompt_tokens: 80,
      completion_tokens: 20,
      cached_tokens: 40,
      total_tokens: 100,
    },
  });
  assert.deepEqual(withDirectCached, {
    promptTokens: 80,
    completionTokens: 20,
    cachedTokens: 40,
    totalTokens: 100,
  });

  assert.equal(extractTokenUsageFromObject({ usage: null }), null);
  assert.equal(extractTokenUsageFromObject({ usage: {} }), null);
});

test("extractTokenUsageFromObject parses Gemini usageMetadata and handles thoughtsTokenCount without double counting", () => {
  // Separate thoughtsTokenCount (standard Gemini API: total = prompt + candidates + thoughts)
  const separate = extractTokenUsageFromObject({
    usageMetadata: {
      promptTokenCount: 1200,
      cachedContentTokenCount: 800,
      candidatesTokenCount: 150,
      thoughtsTokenCount: 50,
      totalTokenCount: 1400,
    },
  });
  assert.deepEqual(separate, {
    promptTokens: 1200,
    completionTokens: 200,
    cachedTokens: 800,
    totalTokens: 1400,
  });

  // Bundled case where candidatesTokenCount already includes thoughtsTokenCount
  const bundled = extractTokenUsageFromObject({
    usageMetadata: {
      promptTokenCount: 1000,
      candidatesTokenCount: 200,
      thoughtsTokenCount: 50,
      totalTokenCount: 1200,
    },
  });
  assert.deepEqual(bundled, {
    promptTokens: 1000,
    completionTokens: 200,
    cachedTokens: 0,
    totalTokens: 1200,
  });

  // JSON array response (Gemini streamGenerateContent without alt=sse)
  const arrayUsage = extractTokenUsageFromObject([
    { candidates: [{ content: { parts: [{ text: "hello" }] } }] },
    {
      candidates: [{ content: { parts: [{ text: " world" }] } }],
      usageMetadata: {
        promptTokenCount: 300,
        cachedContentTokenCount: 200,
        candidatesTokenCount: 45,
        totalTokenCount: 345,
      },
    },
  ]);
  assert.deepEqual(arrayUsage, {
    promptTokens: 300,
    completionTokens: 45,
    cachedTokens: 200,
    totalTokens: 345,
  });
});

test("ResponseUsageObserver overwrites cumulative SSE usage, survives split UTF-8/line chunks, and ignores trailing null/[DONE]", () => {
  const observer = new ResponseUsageObserver({
    contentType: "text/event-stream; charset=utf-8",
    isStreamHint: true,
  });

  const ssePayload = [
    'data: {"id":"1","choices":[{"delta":{"content":"你好世界"}}],"usage":{"prompt_tokens":1000,"completion_tokens":10,"total_tokens":1010,"prompt_tokens_details":{"cached_tokens":600}}}',
    "",
    'data: {malformed json line with "usage": 123',
    "",
    'data: {"id":"1","choices":[{"delta":{"content":"继续输出"}}],"usage":{"prompt_tokens":1000,"completion_tokens":25,"total_tokens":1025,"prompt_tokens_details":{"cached_tokens":600}}}',
    "",
    'data: {"id":"1","choices":[],"usage":{"prompt_tokens":1000,"completion_tokens":40,"total_tokens":1040,"prompt_tokens_details":{"cached_tokens":600}}}',
    "",
    'data: {"id":"1","choices":[],"usage":null}',
    "",
    "data: [DONE]",
    "",
  ].join("\n");

  const fullBytes = enc.encode(ssePayload);
  // Feed in tiny 7-byte slices to split both multi-byte UTF-8 characters and SSE data lines
  for (let i = 0; i < fullBytes.byteLength; i += 7) {
    observer.push(fullBytes.subarray(i, Math.min(i + 7, fullBytes.byteLength)));
  }

  assert.deepEqual(observer.finish(), {
    promptTokens: 1000,
    completionTokens: 40,
    cachedTokens: 600,
    totalTokens: 1040,
  });
});

test("SSE usage recognizes CR, LF, and split CRLF without counting an event twice", () => {
  const observer = new ResponseUsageObserver({ contentType: "text/event-stream" });
  observer.push(enc.encode('data: {"usage":{"prompt_tokens":2}}\n\ndata: {"usage":{"prompt_tokens":4}}\r'));
  observer.push(enc.encode('\n\r\ndata: {"usage":{"prompt_tokens":8}}\r\rdata: [DONE]\r\r'));
  assert.equal(observer.finish()?.promptTokens, 8);
});

test("Only oversized SSE data lines can update usage, even with split field names", () => {
  const observer = new ResponseUsageObserver({ contentType: "text/event-stream" });
  const filler = "A".repeat(270_000);
  observer.push(enc.encode(`: ${filler}\n\nda`));
  observer.push(enc.encode(`ta: {"content":"${filler}","usage":{"prompt_tokens":42}}\n\n`));
  observer.push(enc.encode(`: ${filler} {"usage":{"prompt_tokens":123}}\n\ndat`));
  observer.push(enc.encode(`ax: ${filler} {"usageMetadata":{"promptTokenCount":99}}\n\n`));
  assert.equal(observer.finish()?.promptTokens, 42);
});

test("ResponseUsageObserver parses Gemini SSE streams, oversized >2MB JSON via tail fallback, and ignores binary payloads", () => {
  // Gemini SSE
  const geminiSse = new ResponseUsageObserver({
    contentType: "text/event-stream",
    isStreamHint: true,
  });
  geminiSse.push(
    enc.encode(
      'data: {"candidates":[{"content":{"parts":[{"text":"hi"}]}}],"usageMetadata":{"promptTokenCount":400,"candidatesTokenCount":12,"cachedContentTokenCount":300,"totalTokenCount":412}}\r\n\r\n'
    )
  );
  assert.deepEqual(geminiSse.finish(), {
    promptTokens: 400,
    completionTokens: 12,
    cachedTokens: 300,
    totalTokens: 412,
  });

  // Oversized >2MB JSON response with trailing usageMetadata
  const bigJson = new ResponseUsageObserver({
    contentType: "application/json; charset=utf-8",
    isStreamHint: false,
  });
  bigJson.push(enc.encode('{"candidates":[{"content":{"parts":[{"inlineData":{"data":"'));
  const filler = enc.encode("A".repeat(256 * 1024));
  for (let i = 0; i < 10; i++) {
    bigJson.push(filler);
  }
  bigJson.push(
    enc.encode(
      '"}}]}}],"usageMetadata":{"promptTokenCount":500,"candidatesTokenCount":80,"totalTokenCount":580}}'
    )
  );
  assert.deepEqual(bigJson.finish(), {
    promptTokens: 500,
    completionTokens: 80,
    cachedTokens: 0,
    totalTokens: 580,
  });

  // Binary payload ignored safely
  const binary = new ResponseUsageObserver({
    contentType: "image/png",
    isStreamHint: false,
  });
  binary.push(new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
  assert.equal(binary.finish(), null);
});

test("KeyStore migrates legacy usage_events table without losing rows and aggregates token stats", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ais-usage-migrate-"));
  const dbPath = join(dir, "legacy.db");

  const now = Date.now();
  // Create a legacy database lacking token columns
  const rawDb = new DatabaseSync(dbPath);
  rawDb.exec(`
    CREATE TABLE usage_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts INTEGER NOT NULL,
      model TEXT NOT NULL,
      protocol TEXT NOT NULL,
      status INTEGER NOT NULL,
      ok INTEGER NOT NULL,
      key_id INTEGER,
      client_key_id INTEGER,
      latency_ms INTEGER NOT NULL DEFAULT 0,
      failovers INTEGER NOT NULL DEFAULT 0
    );
  `);
  rawDb
    .prepare(
      `INSERT INTO usage_events (ts, model, protocol, status, ok, latency_ms, failovers)
       VALUES (?, 'gemini-2.5-flash', 'openai', 200, 1, 150, 0)`
    )
    .run(now - 60_000);
  rawDb.close();

  const store = new KeyStore(dbPath);
  t.after(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  // Record new events with tokens
  store.recordUsageEvent({
    ts: now - 30_000,
    model: "gemini-2.5-flash",
    protocol: "openai",
    status: 200,
    ok: true,
    latencyMs: 200,
    failovers: 0,
    promptTokens: 1000,
    completionTokens: 200,
    cachedTokens: 600,
    totalTokens: 1200,
  });
  store.recordUsageEvent({
    ts: now - 10_000,
    model: "gemini-2.5-pro",
    protocol: "gemini",
    status: 200,
    ok: true,
    latencyMs: 300,
    failovers: 1,
    promptTokens: 500,
    completionTokens: 100,
    cachedTokens: 250,
    totalTokens: 600,
  });

  const series = store.queryUsageSeries({
    from: now - 300_000,
    to: now + 60_000,
    bucketMs: 60_000,
  });

  assert.equal(series.totals.requests, 3);
  assert.equal(series.totals.byModel["gemini-2.5-flash"], 2);
  assert.equal(series.totals.byModel["gemini-2.5-pro"], 1);
  assert.deepEqual(series.totals.tokens, {
    prompt: 1500,
    completion: 300,
    cached: 850,
    total: 1800,
  });
  assert.deepEqual(series.totals.tokensByModel["gemini-2.5-flash"], {
    prompt: 1000,
    completion: 200,
    cached: 600,
    total: 1200,
  });
  assert.deepEqual(series.totals.tokensByModel["gemini-2.5-pro"], {
    prompt: 500,
    completion: 100,
    cached: 250,
    total: 600,
  });
  assert.equal(
    series.buckets.reduce((sum, b) => sum + b.tokens.total, 0),
    1800
  );
});

test("extractTokenUsageFromObject includes Gemini toolUsePromptTokenCount and ignores all-zero usage frames", () => {
  // Separate thoughts + toolUsePromptTokenCount
  const withToolsSeparate = extractTokenUsageFromObject({
    usageMetadata: {
      promptTokenCount: 800,
      toolUsePromptTokenCount: 200,
      cachedContentTokenCount: 500,
      candidatesTokenCount: 150,
      thoughtsTokenCount: 50,
      totalTokenCount: 1200,
    },
  });
  assert.deepEqual(withToolsSeparate, {
    promptTokens: 1000,
    completionTokens: 200,
    cachedTokens: 500,
    totalTokens: 1200,
  });

  // Bundled thoughts + toolUsePromptTokenCount must not double-count thoughts
  const withToolsBundled = extractTokenUsageFromObject({
    usageMetadata: {
      promptTokenCount: 800,
      toolUsePromptTokenCount: 200,
      candidatesTokenCount: 200,
      thoughtsTokenCount: 50,
      totalTokenCount: 1200,
    },
  });
  assert.deepEqual(withToolsBundled, {
    promptTokens: 1000,
    completionTokens: 200,
    cachedTokens: 0,
    totalTokens: 1200,
  });

  // All-zero usage payloads return null and never overwrite captured SSE usage
  assert.equal(
    extractTokenUsageFromObject({
      usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
    }),
    null
  );
  assert.equal(
    extractTokenUsageFromObject({
      usageMetadata: { promptTokenCount: 0, candidatesTokenCount: 0, totalTokenCount: 0 },
    }),
    null
  );

  const observer = new ResponseUsageObserver({ contentType: "text/event-stream", isStreamHint: true });
  observer.push(
    enc.encode(
      'data: {"usage":{"prompt_tokens":500,"completion_tokens":80,"total_tokens":580,"prompt_tokens_details":{"cached_tokens":300}}}\n\n' +
      'data: {"usage":{"prompt_tokens":0,"completion_tokens":0,"total_tokens":0}}\n\n' +
      'data: [DONE]\n\n'
    )
  );
  assert.deepEqual(observer.finish(), {
    promptTokens: 500,
    completionTokens: 80,
    cachedTokens: 300,
    totalTokens: 580,
  });
});

test("KeyStore.queryUsageSeries safely handles model names matching Object.prototype properties", (t) => {
  const store = new KeyStore(":memory:");
  t.after(() => store.close());
  const now = Date.now();
  store.recordUsageEvent({
    ts: now,
    model: "constructor",
    protocol: "openai",
    status: 200,
    ok: true,
    latencyMs: 10,
    failovers: 0,
    promptTokens: 120,
    completionTokens: 30,
    cachedTokens: 60,
    totalTokens: 150,
  });
  store.recordUsageEvent({
    ts: now,
    model: "toString",
    protocol: "openai",
    status: 200,
    ok: true,
    latencyMs: 10,
    failovers: 0,
    promptTokens: 80,
    completionTokens: 20,
    cachedTokens: 0,
    totalTokens: 100,
  });

  const series = store.queryUsageSeries({
    from: now - 60_000,
    to: now + 60_000,
    bucketMs: 60_000,
  });
  assert.equal(series.totals.byModel["constructor"], 1);
  assert.equal(series.totals.byModel["toString"], 1);
  assert.deepEqual(series.totals.tokensByModel["constructor"], {
    prompt: 120,
    completion: 30,
    cached: 60,
    total: 150,
  });
  assert.deepEqual(series.totals.tokensByModel["toString"], {
    prompt: 80,
    completion: 20,
    cached: 0,
    total: 100,
  });
});

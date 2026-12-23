import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { KeyStore } from "../src/database.js";

test("Usage buckets honor [from, to), keep gaps and count every request in each group", (t) => {
  const store = new KeyStore(":memory:");
  t.after(() => store.close());
  const from = 12_345;
  const to = from + 150_000;
  const event = { model: "flash", protocol: "gemini", status: 200, ok: true, latencyMs: 10, failovers: 0 };
  store.recordUsageEvent({ ...event, ts: from - 1 });
  store.recordUsageEvent({ ...event, ts: from, failovers: 1 });
  store.recordUsageEvent({ ...event, ts: from + 59_999, status: 503, ok: false, failovers: 2 });
  store.recordUsageEvent({ ...event, ts: from + 120_000 });
  store.recordUsageEvent({ ...event, ts: to - 1, model: "pro" });
  store.recordUsageEvent({ ...event, ts: to });

  const { buckets, totals } = store.queryUsageSeries({ from, to, bucketMs: 60_000 });
  assert.deepEqual(buckets.map((b) => b.total), [2, 0, 2]);
  assert.equal(buckets[0]!.byModel.flash, 2);
  assert.equal(buckets[2]!.end, to);
  assert.deepEqual({ ...totals.byModel }, { flash: 3, pro: 1 });
  assert.equal(totals.requests, 4);
  assert.equal(totals.success, 3);
  assert.equal(totals.fail, 1);
  assert.equal(totals.failovers, 3);
});

test("Usage aggregation clamps cached tokens and fills missing totals per legacy row", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ais-usage-aggregate-"));
  const path = join(dir, "usage.db");
  const store = new KeyStore(path);
  t.after(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  // Insert historical values directly to bypass normalization on new writes.
  const db = new DatabaseSync(path);
  try {
    db.exec(`
      INSERT INTO usage_events
        (ts, model, protocol, status, ok, prompt_tokens, completion_tokens, cached_tokens, total_tokens)
      VALUES (1, 'flash', 'gemini', 200, 1, 10, 2, 30, 0),
             (2, 'flash', 'gemini', 200, 1, 90, 8,  5, 105)
    `);
  } finally {
    db.close();
  }
  const { buckets, totals } = store.queryUsageSeries({ from: 0, to: 60_000, bucketMs: 60_000 });
  const expected = { prompt: 100, completion: 10, cached: 15, total: 117 };
  assert.deepEqual(buckets[0]!.tokensByModel.flash, expected);
  assert.deepEqual(totals.tokens, expected);
});

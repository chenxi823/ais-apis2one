import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { ActivityLog, type ActivityEntry } from "../src/activity-log.js";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { KeyStore } from "../src/database.js";
import { KeyPool, type FetchLike, type KeySnapshot } from "../src/key-pool.js";
import { renderAdminUiHtml } from "../src/ui.js";

function createTestHarness(fetchFn: FetchLike, envOverrides: Record<string, string> = {}) {
  const config = loadConfig({
    AUTH_KEY: "proxy-secret-key",
    ADMIN_KEY: "admin-secret-key",
    DB_PATH: ":memory:",
    KEY_MIN_INTERVAL_MS: "0",
    DEFAULT_COOLDOWN_MS: "60000",
    MAX_RETRY_KEYS: "5",
    RACE_INITIAL_CONCURRENCY: "1",
    RACE_MAX_CONCURRENCY: "1",
    ...envOverrides,
  });
  const store = new KeyStore(":memory:");
  const keyPool = new KeyPool(store, config);
  const activityLog = new ActivityLog(50);
  const app = createApp({ config, store, keyPool, activityLog, fetchFn });
  return { app, config, store, keyPool, activityLog };
}

test("A daily quota limit is model-specific and a healthy probe preserves it", async (t) => {
  const calls: string[] = [];
  const { app, config, store, keyPool } = createTestHarness(async (url) => {
    calls.push(new URL(url).pathname);
    if (url.includes("/models/gemini-pro:")) {
      return Response.json({ error: { message: "Requests per day exceeded" } }, { status: 429 });
    }
    return Response.json({});
  });
  t.after(() => store.close());
  const { key } = store.upsert("AIzaSyQuotaTest_00000001");
  const generate = (model: string) => app.request(`/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": config.authKey },
  });
  assert.equal((await generate("gemini-pro")).status, 429);
  assert.equal((await generate("gemini-flash")).status, 200);
  const probed = await app.request(`/api/keys/${key.id}/test`, {
    method: "POST",
    headers: { "x-api-key": config.adminKey },
  });
  assert.equal(probed.status, 200);
  assert.equal((await probed.json() as { ok: boolean }).ok, true);
  assert.deepEqual(keyPool.getSnapshots()[0]?.modelCooldowns.map((entry) => entry.model), ["gemini-pro"]);
  assert.equal((await generate("gemini-pro")).status, 429);
  assert.deepEqual(calls, [
    "/v1beta/models/gemini-pro:generateContent",
    "/v1beta/models/gemini-flash:generateContent",
    "/v1beta/models",
  ]);
});

test("A large OpenAI request retains its model-specific cooldown", async (t) => {
  const calls: string[] = [];
  const { app, config, store, keyPool } = createTestHarness(async (_url, init) => {
    const { model } = JSON.parse(Buffer.from(init?.body as Uint8Array).toString("utf8"));
    calls.push(model);
    return model === "gemini-pro"
      ? Response.json({ error: { message: "Requests per day exceeded" } }, { status: 429 })
      : Response.json({ ok: true });
  });
  t.after(() => store.close());
  store.upsert("AIzaSyLargeQuota_0000001");
  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${config.authKey}` };
  const messages = [{ role: "user", content: "a".repeat(2 * 1024 * 1024) }];
  const generate = (body: object) =>
    app.request("/v1/chat/completions", { method: "POST", headers, body: JSON.stringify(body) });

  assert.equal((await generate({ messages, model: "gemini-pro" })).status, 429);
  assert.equal((await generate({ model: "gemini-pro" })).status, 429);
  assert.deepEqual(await (await generate({ model: "gemini-flash" })).json(), { ok: true });
  assert.deepEqual(calls, ["gemini-pro", "gemini-flash"]);
  assert.deepEqual(keyPool.getSnapshots()[0]?.modelCooldowns.map((entry) => entry.model), ["gemini-pro"]);
});

test("OpenAI chat omits frequency_penalty before the first upstream attempt", async (t) => {
  const calls: Array<{ path: string; body: unknown }> = [];
  const { app, config, store } = createTestHarness(async (url, init) => {
    const body = JSON.parse(Buffer.from(init?.body as Uint8Array).toString("utf8"));
    calls.push({ path: new URL(url).pathname, body });
    if (Object.hasOwn(body, "frequency_penalty")) {
      return Response.json({ error: {
        message: 'Invalid JSON payload received. Unknown name "frequency_penalty": Cannot find field.',
      } }, { status: 400 });
    }
    return Response.json({ ok: true });
  });
  t.after(() => store.close());
  store.upsert("AIzaSyFrequencyTest_00001");

  const expectedBody = {
    model: "gemini-4-hydrogen",
    messages: [{ role: "user", content: "What is frequency_penalty?" }],
    temperature: 0.7,
  };
  const res = await app.request("/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.authKey}` },
    body: JSON.stringify({ ...expectedBody, frequency_penalty: 0 }),
  });

  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  assert.deepEqual(calls, [{ path: "/v1beta/openai/chat/completions", body: expectedBody }]);
});

test("The overview shows errors and switches while the next key is still pending", async (t) => {
  const controller = new AbortController();
  let reportNextAttempt!: () => void;
  const nextAttempt = new Promise<void>((resolve) => { reportNextAttempt = resolve; });
  let attempts = 0;
  const { app, config, store } = createTestHarness(async (_url, init) => {
    if (++attempts <= 4) {
      return Response.json({ error: { message: "Upstream busy" } }, { status: 503 });
    }
    reportNextAttempt();
    return new Promise<Response>((_, reject) => {
      const signal = init!.signal!;
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
  });
  t.after(() => store.close());
  t.after(() => controller.abort());
  const keys = Array.from({ length: 5 }, (_, i) => store.upsert(`AIzaSyPendingTest_00000${i}`).key);
  const pending = app.request("/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.authKey}` },
    body: JSON.stringify({ model: "gemini-pro" }),
    signal: controller.signal,
  });

  await nextAttempt;
  const readOverview = async () => (await app.request("/api/overview", {
    headers: { "x-api-key": config.adminKey },
  })).json() as Promise<{ activity: ActivityEntry[]; keys: KeySnapshot[]; totalFailovers: number }>;
  try {
    const overview = await readOverview();
    assert.deepEqual(overview.activity.map(({ status, failovers, keyId }) => ({ status, failovers, keyId })),
      [{ status: null, failovers: 4, keyId: keys[4]!.id }]);
    assert.deepEqual(
      keys.map(({ id }) => overview.keys.find((k) => k.id === id)?.lastErrorCode),
      [503, 503, 503, 503, null],
    );
    assert.equal(overview.totalFailovers, 4);
  } finally {
    controller.abort();
    assert.equal((await pending).status, 499);
  }
  const finalOverview = await readOverview();
  assert.equal(finalOverview.totalFailovers, 4);
  assert.equal(finalOverview.activity.length, 1);
  assert.equal(finalOverview.activity[0].status, 499);
});

test("An older in-flight success cannot reactivate an invalid key", async (t) => {
  let respond!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => { respond = resolve; });
  let notifyStarted!: () => void;
  const started = new Promise<void>((resolve) => { notifyStarted = resolve; });
  const { app, config, store } = createTestHarness(async (url) => {
    if (url.includes("/models/slow:")) {
      notifyStarted();
      return pending;
    }
    return Response.json({ error: { message: "API key not valid." } }, { status: 400 });
  });
  t.after(() => store.close());
  const { key } = store.upsert("AIzaSyConcurrentTest_001");
  const generate = (model: string) => app.request(`/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": config.authKey },
  });
  const slow = generate("slow");
  await started;
  assert.equal((await generate("fast")).status, 400);
  respond(Response.json({}));
  const slowResponse = await slow;
  assert.equal(slowResponse.status, 200);
  await slowResponse.json();
  const updated = store.getById(key.id);
  assert.equal(updated?.successCount, 1);
  assert.equal(updated?.status, "invalid");
  assert.equal((await generate("later")).status, 503);
});

test("Deleting a key during a probe returns 404", async (t) => {
  let respond!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => { respond = resolve; });
  let notifyStarted!: () => void;
  const started = new Promise<void>((resolve) => { notifyStarted = resolve; });
  const { app, config, store } = createTestHarness(() => {
    notifyStarted();
    return pending;
  });
  t.after(() => store.close());
  const { key } = store.upsert("AIzaSyDeletedProbe_00001");
  const headers = { "x-api-key": config.adminKey };
  const path = `/api/keys/${key.id}`;
  const probe = app.request(`${path}/test`, { method: "POST", headers });
  await started;
  assert.equal((await app.request(path, { method: "DELETE", headers })).status, 200);
  respond(Response.json({ models: [] }));
  assert.equal((await probe).status, 404);
});

test("A chunked upload is rejected before its entire body is read", async (t) => {
  const { app, config, store } = createTestHarness(async () => {
    assert.fail("Oversized upload reached the upstream");
  });
  t.after(() => store.close());
  store.upsert("AIzaSyUploadTest_0000001");
  const chunk = new Uint8Array(1024 * 1024);
  let chunksRead = 0;
  let canceled = false;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(chunk);
      if (++chunksRead === 55) controller.close();
    },
    cancel() { canceled = true; },
  });
  const init = {
    method: "POST",
    headers: { Authorization: `Bearer ${config.authKey}` },
    body,
    duplex: "half",
  } as const;
  const out = await app.request("/v1/chat/completions", init);
  assert.equal(out.status, 413);
  assert.match((await out.json() as { error: { message: string } }).error.message, /50 MB/);
  assert.ok(chunksRead < 55);
  assert.equal(canceled, true);
});

test("An unfinished upload is canceled when the request budget expires", async (t) => {
  const { app, config, store } = createTestHarness(async () => assert.fail("Unexpected upstream request"));
  t.after(() => store.close());
  config.requestTimeoutMs = 30;
  let canceled = false;
  const body = new ReadableStream<Uint8Array>({ cancel() { canceled = true; } });
  const init = { method: "POST", headers: { "x-api-key": config.authKey }, body, duplex: "half" } as const;
  assert.equal((await app.request("/v1/chat/completions", init)).status, 408);
  assert.equal(canceled, true);
});

test("Login rejects oversized chunks and applies one shared limit to concurrent submissions", async (t) => {
  const { app, store } = createTestHarness(async () => assert.fail("Unexpected upstream request"));
  t.after(() => store.close());
  let canceled = false;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) { controller.enqueue(new Uint8Array(4096)); },
    cancel() { canceled = true; },
  });
  const init = { method: "POST", body, duplex: "half" } as const;
  assert.equal((await app.request("/admin/login", init)).status, 413);
  assert.equal(canceled, true);
  const results = await Promise.all(Array.from({ length: 12 }, () =>
    app.request("/admin/login", { method: "POST", body: JSON.stringify({ password: "incorrect" }) })));
  assert.equal(results.filter((r) => r.status === 401).length, 10);
  assert.equal(results.filter((r) => r.status === 429 && r.headers.has("retry-after")).length, 2);
});

test("A failed pool lookup returns a local error without leaking internal details", async (t) => {
  const { app, config, store, keyPool, activityLog } = createTestHarness(async () => assert.fail("Unexpected upstream request"));
  t.after(() => store.close());
  keyPool.acquire = async () => { throw new Error("internal storage error"); };
  const response = await app.request("/v1/models", { headers: { "x-api-key": config.authKey } });
  assert.equal(response.status, 500);
  assert.doesNotMatch(await response.text(), /internal storage error/);
  assert.equal(activityLog.list()[0]?.status, 500);
});

test("SSE interruption counts as an upstream failure after the first chunk", async (t) => {
  let upstream!: ReadableStreamDefaultController<Uint8Array>;
  const { app, config, store, activityLog } = createTestHarness(async () => new Response(
    new ReadableStream<Uint8Array>({ start(controller) {
      upstream = controller;
      controller.enqueue(new TextEncoder().encode("data: first\n\n"));
    } }),
    { headers: { "Content-Type": "text/event-stream" } }
  ));
  t.after(() => store.close());
  const { key } = store.upsert("AIzaSyStreamTest_0000001");
  const res = await app.request("/v1beta/models/gemini-pro:streamGenerateContent?alt=sse", {
    method: "POST",
    headers: { "x-goog-api-key": config.authKey },
  });
  assert.equal(res.status, 200);
  const reader = res.body!.getReader();
  assert.equal(new TextDecoder().decode((await reader.read()).value), "data: first\n\n");
  assert.equal(store.getById(key.id)?.totalRequests, 0);
  upstream.error(new Error("upstream disconnected"));
  await assert.rejects(reader.read(), /upstream disconnected/);
  assert.equal(store.getById(key.id)?.successCount, 0);
  assert.equal(store.getById(key.id)?.failCount, 1);
  assert.equal(activityLog.list()[0]?.status, 502);
});

test("An interrupted JSON response records a failure and backs off the key", async (t) => {
  let upstream!: ReadableStreamDefaultController<Uint8Array>;
  const { app, config, store, activityLog } = createTestHarness(async () => new Response(
    new ReadableStream<Uint8Array>({ start(controller) {
      upstream = controller;
      controller.enqueue(new TextEncoder().encode('{"candidates":['));
    } }),
    { headers: { "Content-Type": "application/json" } }
  ));
  t.after(() => store.close());
  const { key } = store.upsert("AIzaSyJsonStream_0000001");
  const generate = () => app.request("/v1beta/models/gemini-pro:generateContent", {
    method: "POST",
    headers: { "x-goog-api-key": config.authKey },
  });
  const res = await generate();
  assert.equal(res.status, 200);
  const reader = res.body!.getReader();
  assert.equal(new TextDecoder().decode((await reader.read()).value), '{"candidates":[');
  assert.equal(store.getById(key.id)?.totalRequests, 0);
  upstream.error(new Error("upstream disconnected"));
  await assert.rejects(reader.read(), /upstream disconnected/);
  assert.equal(store.getById(key.id)?.successCount, 0);
  assert.equal(store.getById(key.id)?.failCount, 1);
  assert.equal(activityLog.list()[0]?.status, 502);
  assert.equal((await generate()).status, 429);
});

test("Canceling SSE closes the upstream and leaves key statistics intact", async (t) => {
  let canceled = false;
  const { app, config, store, activityLog } = createTestHarness(async () => new Response(
    new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new TextEncoder().encode("data: first\n\n")); },
      cancel() { canceled = true; },
    }),
    { headers: { "Content-Type": "text/event-stream" } }
  ));
  t.after(() => store.close());
  const { key } = store.upsert("AIzaSyCanceledSSE_000001");
  const res = await app.request("/v1beta/models/gemini-pro:streamGenerateContent?alt=sse", {
    method: "POST",
    headers: { "x-goog-api-key": config.authKey },
  });
  await res.body!.cancel();
  assert.equal(canceled, true);
  assert.equal(store.getById(key.id)?.totalRequests, 0);
  assert.deepEqual(activityLog.list().map((entry) => entry.status), [499]);
});

test("A conditional upstream 304 is forwarded without a body", async (t) => {
  const etag = '"models-1"';
  const { app, config, store, activityLog } = createTestHarness(async (_url, init) => {
    assert.equal(new Headers(init?.headers).get("if-none-match"), etag);
    return new Response(null, { status: 304, headers: { etag } });
  });
  t.after(() => store.close());
  const { key } = store.upsert("AIzaSyConditional_000001");
  const res = await app.request("/v1beta/models", {
    headers: { "x-goog-api-key": config.authKey, "If-None-Match": etag },
  });
  assert.equal(res.status, 304);
  assert.equal(res.body, null);
  assert.equal(res.headers.get("etag"), etag);
  assert.equal(store.getById(key.id)?.failCount, 0);
  assert.equal(activityLog.list()[0]?.status, 304);
});

test("An empty generation cannot win a race or count as a successful response", async (t) => {
  const { app, config, store, keyPool, activityLog } = createTestHarness(async (_, init) => {
    if (new Headers(init?.headers).get("x-goog-api-key") === "upstream-empty") {
      return new Response("");
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
    return Response.json({ answer: "ok" });
  }, { RACE_INITIAL_CONCURRENCY: "2" });
  t.after(() => store.close());
  const empty = store.upsert("upstream-empty").key;
  const good = store.upsert("upstream-good").key;
  const generate = () => app.request("/v1beta/models/flash:generateContent", {
    method: "POST", headers: { "x-goog-api-key": config.authKey },
  });
  assert.deepEqual(await (await generate()).json(), { answer: "ok" });
  assert.equal(activityLog.list()[0]?.keyId, good.id);
  assert.equal(store.getById(empty.id)?.lastErrorCode, 502);
  assert.equal(store.getById(empty.id)?.successCount, 0);
  keyPool.resetKey(empty.id);
  store.updateMeta(good.id, { enabled: false });
  assert.equal((await generate()).status, 502);
});

test("A single 200 with stalled body keeps both first-byte and overall deadlines", async (t) => {
  let canceled = 0;
  const { app, config, store, keyPool, activityLog } = createTestHarness(async () => new Response(
    new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new Uint8Array(0)); },
      cancel() { canceled++; },
    })
  ));
  t.after(() => store.close());
  const { key } = store.upsert("upstream-stalled");
  for (const [firstByte, overall] of [[30, 500], [500, 30]] as const) {
    keyPool.resetKey(key.id);
    config.firstByteTimeoutMs = firstByte;
    config.requestTimeoutMs = overall;
    const response = await app.request("/v1/chat/completions", {
      method: "POST", headers: { "x-api-key": config.authKey },
    });
    assert.equal(response.status, 504);
    assert.equal(activityLog.list()[0]?.status, 504);
    assert.equal(store.getById(key.id)?.lastErrorCode, 504);
  }
  assert.equal(canceled, 2);
});

test("Aborting before the first byte cancels the reader without penalizing the key", async (t) => {
  const client = new AbortController();
  let canceled = false;
  const { app, config, store, activityLog } = createTestHarness(async () => new Response(
    new ReadableStream<Uint8Array>({
      start() { setImmediate(() => client.abort()); },
      cancel() { canceled = true; },
    })
  ));
  t.after(() => store.close());
  const { key } = store.upsert("upstream-canceled");
  const response = await app.request("/v1/chat/completions", {
    method: "POST", headers: { "x-api-key": config.authKey }, signal: client.signal,
  });
  assert.equal(response.status, 499);
  assert.equal(canceled, true);
  assert.equal(store.getById(key.id)?.totalRequests, 0);
  assert.deepEqual(activityLog.list().map((a) => a.status), [499]);
});

test("Settling a race cancels outstanding reservations for other keys", async (t) => {
  const { app, config, store, keyPool } = createTestHarness(async () => Response.json({ ok: true }),
    { KEY_MIN_INTERVAL_MS: "100", RACE_INITIAL_CONCURRENCY: "2" });
  t.after(() => store.close());
  const reserved = store.upsert("upstream-reserved").key;
  await keyPool.acquire();
  const lastUsedAt = store.getById(reserved.id)!.lastUsedAt;
  store.upsert("upstream-ready");
  const response = await app.request("/v1/chat/completions", {
    method: "POST", headers: { "x-api-key": config.authKey },
  });
  assert.deepEqual(await response.json(), { ok: true });
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal(store.getById(reserved.id)?.lastUsedAt, lastUsedAt);
});

test("Stateful and unknown writes are sent once even on failure, embeddings fail over sequentially", async (t) => {
  const paths: string[] = [];
  const { app, config, store, keyPool } = createTestHarness(async (url) => {
    const path = new URL(url).pathname;
    paths.push(path);
    if (path.endsWith("/embeddings") && paths.length === 2) return Response.json({ ok: true });
    return Response.json({ error: { message: "unavailable" } }, { status: 503 });
  }, { RACE_INITIAL_CONCURRENCY: "3", HEDGE_DELAY_MS: "1" });
  t.after(() => store.close());
  for (let i = 0; i < 3; i++) store.upsert("upstream-write-" + i);
  const post = (path: string) => app.request(path, { method: "POST", headers: { "x-api-key": config.authKey } });
  for (const path of ["/v1beta/models/flash:batchGenerateContent", "/v1/files", "/v1beta/custom"]) {
    paths.length = 0;
    const response = await post(path);
    assert.equal(response.status, 503);
    assert.deepEqual(paths, [path]);
    keyPool.resetAll();
  }
  paths.length = 0;
  assert.deepEqual(await (await post("/v1/embeddings")).json(), { ok: true });
  assert.deepEqual(paths, ["/v1beta/openai/embeddings", "/v1beta/openai/embeddings"]);
});

test("Invalid admin JSON never creates credentials or updates existing keys", async (t) => {
  const { app, config, store } = createTestHarness(async () => Response.json({}));
  t.after(() => store.close());
  store.upsert("upstream-test");
  const headers = { "x-api-key": config.adminKey, "Content-Type": "application/json" };
  const paths = ["/admin/login", "/api/keys", "/api/client-keys", "/api/keys/1", "/api/client-keys/1"];
  for (const path of paths) {
    const method = path.endsWith("/1") ? "PATCH" : "POST";
    for (const body of ["null", "[]", "false", "{"]) {
      assert.equal((await app.request(path, { method, headers, body })).status, 400, path);
    }
  }
  const badToken = await app.request("/api/client-keys", { method: "POST", headers, body: '{"token":12}' });
  assert.equal(badToken.status, 400);
  assert.equal(store.countClientKeys(), 1);
  assert.equal(store.list().length, 1);
  const overview = await app.request("/api/overview", { headers });
  assert.equal((await overview.json() as { clientKeyCount: number }).clientKeyCount, 1);
});

test("Ambiguous masked deletes and invalid-key cleanup preserve unrelated and disabled keys", async (t) => {
  const { app, config, store, keyPool } = createTestHarness(async () => Response.json({}));
  t.after(() => store.close());
  const a = store.upsert("AIzaDemoFirst1234").key;
  const b = store.upsert("AIzaDemoOther1234").key;
  const remove = (path: string) => app.request(path, { method: "DELETE", headers: { "x-api-key": config.adminKey } });
  assert.equal((await remove("/api/keys?apiKey=AIzaDemo...1234")).status, 409);
  assert.equal(store.list().length, 2);
  keyPool.reportInvalid(a.id, 401, "invalid");
  keyPool.reportInvalid(b.id, 401, "invalid");
  store.updateMeta(a.id, { enabled: false });
  assert.deepEqual(await (await remove("/api/keys/invalid")).json(), { success: true, deleted: 1 });
  assert.deepEqual(store.list().map((key) => key.id), [a.id]);
  assert.equal((await remove("/api/keys?apiKey=AIzaDemo...1234")).status, 200);
  assert.equal(store.list().length, 0);
});

test("Health, UI redirect, admin cookie login, key CRUD, and auth separation", async () => {
  const mockFetch: FetchLike = async (url, init) => {
    const key = new Headers(init?.headers).get("x-goog-api-key");
    if (url.includes("/v1beta/models") && key === "AIzaSyGoodKey_0000000001") {
      return new Response(JSON.stringify({ models: [{ name: "models/gemini-2.5-flash" }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(
      JSON.stringify({
        error: {
          code: 400,
          message: "API key not valid.",
          details: [{ reason: "API_KEY_INVALID" }],
        },
      }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  };

  const { app, store } = createTestHarness(mockFetch);

  try {
    // Public health & browser redirect
    const healthRes = await app.request("/health");
    assert.equal(healthRes.status, 200);

    const rootJson = await app.request("/");
    assert.equal(rootJson.status, 200);
    const rootBody = (await rootJson.json()) as { service: string };
    assert.equal(rootBody.service, "ais-apis2one");

    const rootHtml = await app.request("/", { headers: { Accept: "text/html" } });
    assert.equal(rootHtml.status, 302);
    assert.equal(rootHtml.headers.get("location"), "./ui");

    const uiRes = await app.request("/ui");
    assert.equal(uiRes.status, 200);
    assert.ok((await uiRes.text()).includes("AIS APIs2One"));

    // Unauthenticated admin access rejected
    const unauth = await app.request("/api/keys");
    assert.equal(unauth.status, 401);

    // AUTH_KEY cannot access admin when ADMIN_KEY is separate
    const wrongAdmin = await app.request("/api/keys", {
      headers: { "x-api-key": "proxy-secret-key" },
    });
    assert.equal(wrongAdmin.status, 401);

    // Login with ADMIN_KEY sets HttpOnly cookie
    const loginRes = await app.request("/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "admin-secret-key" }),
    });
    assert.equal(loginRes.status, 200);
    const setCookie = loginRes.headers.get("set-cookie") ?? "";
    assert.ok(setCookie.includes("ais_admin_session="));
    assert.ok(setCookie.includes("HttpOnly"));
    assert.ok(setCookie.includes("SameSite=Strict"));
    const cookiePair = setCookie.split(";")[0]!;

    // Session check succeeds with cookie
    const sess = await app.request("/admin/session", { headers: { Cookie: cookiePair } });
    assert.deepEqual(await sess.json(), { authenticated: true });

    // Batch import keys
    const batchRes = await app.request("/api/keys", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookiePair },
      body: JSON.stringify({
        text: "主号,AIzaSyGoodKey_0000000001\n坏号,AIzaSyBadKey__0000000002\ninvalid key with space",
      }),
    });
    assert.equal(batchRes.status, 200);
    const batchBody = (await batchRes.json()) as { added: number; failed: Array<{ itemIndex: number }> };
    assert.equal(batchBody.added, 2);
    assert.equal(batchBody.failed.length, 1);
    assert.equal(batchBody.failed[0]?.itemIndex, 2);

    // List returns masked keys only (never raw apiKey)
    const listRes = await app.request("/api/keys", { headers: { Cookie: cookiePair } });
    const listBody = (await listRes.json()) as {
      keys: Array<{ id: number; maskedKey: string; name: string; apiKey?: string }>;
    };
    assert.equal(listBody.keys.length, 2);
    assert.equal(listBody.keys[0]!.maskedKey, "AIzaSyGo...0001");
    assert.equal(listBody.keys[0]!.apiKey, undefined);

    // Test all keys: good stays active, bad becomes invalid
    const testAllRes = await app.request("/api/keys/test-all", {
      method: "POST",
      headers: { Cookie: cookiePair },
    });
    const testAllBody = (await testAllRes.json()) as { okCount: number; failCount: number };
    assert.equal(testAllBody.okCount, 1);
    assert.equal(testAllBody.failCount, 1);

    // Delete invalid keys cleans up bad key
    const delInvalid = await app.request("/api/keys/invalid", {
      method: "DELETE",
      headers: { Cookie: cookiePair },
    });
    assert.deepEqual(await delInvalid.json(), { success: true, deleted: 1 });

    // Rename & disable remaining key
    const remainingId = listBody.keys[0]!.id;
    const patchRes = await app.request(`/api/keys/${remainingId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookiePair },
      body: JSON.stringify({ name: "重命名主号", enabled: false }),
    });
    assert.equal(patchRes.status, 200);
    const patchBody = (await patchRes.json()) as { key: { name: string; effectiveStatus: string } };
    assert.equal(patchBody.key.name, "重命名主号");
    assert.equal(patchBody.key.effectiveStatus, "disabled");
  } finally {
    store.close();
  }
});

test("Proxy rotates keys and transparently fails over across 429, invalid key, and 503", async () => {
  const calls: Array<{ url: string; key: string | null }> = [];
  let key2CallCount = 0;

  const mockFetch: FetchLike = async (url, init) => {
    const headers = new Headers(init?.headers);
    const key = headers.get("x-goog-api-key") ?? headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? null;
    calls.push({ url, key });

    // Key 1: invalid key (400 API_KEY_INVALID)
    if (key === "AIzaSyKeyOne__0000000001") {
      return new Response(
        JSON.stringify({
          error: {
            code: 400,
            message: "API key not valid.",
            details: [{ reason: "API_KEY_INVALID" }],
          },
        }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      );
    }

    // Key 2: first call 429 rate-limited, later calls succeed
    if (key === "AIzaSyKeyTwo__0000000002") {
      key2CallCount += 1;
      if (key2CallCount === 1) {
        return new Response(
          JSON.stringify({
            error: {
              code: 429,
              message: "Quota exceeded.",
              status: "RESOURCE_EXHAUSTED",
              details: [{ retryDelay: "30s" }],
            },
          }),
          { status: 429, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(JSON.stringify({ ok: true, usedKey: "k2" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    // Key 3: returns 200 OK
    if (key === "AIzaSyKeyThree0000000003") {
      return new Response(JSON.stringify({ ok: true, usedKey: "k3" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    return new Response("unexpected", { status: 500 });
  };

  const { app, store, keyPool, activityLog } = createTestHarness(mockFetch);

  try {
    const k1 = store.upsert("AIzaSyKeyOne__0000000001", "坏Key").key;
    const k2 = store.upsert("AIzaSyKeyTwo__0000000002", "限流Key").key;
    const k3 = store.upsert("AIzaSyKeyThree0000000003", "正常Key").key;

    // 1. Missing AUTH_KEY -> 401
    const unauth = await app.request("/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: "gemini-2.5-flash", messages: [{ role: "user", content: "hi" }] }),
    });
    assert.equal(unauth.status, 401);

    // 2. OpenAI request hits k1 (invalid) -> k2 (429) -> k3 (200 OK) transparently!
    const res = await app.request("/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer proxy-secret-key",
      },
      body: JSON.stringify({ model: "gemini-2.5-flash", messages: [{ role: "user", content: "hi" }] }),
    });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, usedKey: "k3" });
    assert.equal(calls.length, 3);
    assert.equal(calls[0]!.url, "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");

    const snaps = keyPool.getSnapshots();
    assert.equal(snaps.find((s) => s.id === k1.id)?.effectiveStatus, "invalid");
    assert.equal(snaps.find((s) => s.id === k2.id)?.effectiveStatus, "cooldown");
    assert.equal(snaps.find((s) => s.id === k3.id)?.effectiveStatus, "active");
    assert.equal(store.getTotalFailovers(), 2);

    // 3. Gemini native request for a DIFFERENT model (gemini-2.5-pro) can still use k2!
    const geminiRes = await app.request(
      "/v1beta/models/gemini-2.5-pro:generateContent?key=proxy-secret-key",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ parts: [{ text: "hello" }] }] }),
      }
    );
    assert.equal(geminiRes.status, 200);
    const lastCall = calls[calls.length - 1]!;
    // Client ?key= must be stripped from upstream URL!
    assert.equal(
      lastCall.url,
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent"
    );
  } finally {
    store.close();
  }
});

test("Proxy preserves SSE streaming, does not penalize keys on geo-restriction or client 400, and routes /v1/models accurately", async () => {
  const seenUrls: string[] = [];

  const mockFetch: FetchLike = async (url) => {
    seenUrls.push(url);

    if (url.includes("alt=sse")) {
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode('data: {"candidates":[{"content":{"parts":[{"text":"hi"}]}}]}\n\n'));
          controller.enqueue(encoder.encode("data: [DONE]\n\n"));
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { "Content-Type": "text/event-stream; charset=utf-8" },
      });
    }

    if (url.includes("geo-test")) {
      return new Response(
        JSON.stringify({
          error: {
            code: 400,
            message: "User location is not supported for the API use.",
            status: "FAILED_PRECONDITION",
          },
        }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      );
    }

    if (url.includes("bad-param")) {
      return new Response(
        JSON.stringify({
          error: { code: 400, message: "Invalid JSON payload received.", status: "INVALID_ARGUMENT" },
        }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      );
    }

    return new Response(JSON.stringify({ data: [] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  const { app, store, keyPool } = createTestHarness(mockFetch);

  try {
    const k1 = store.upsert("AIzaSyKeyA____0000000001", "A").key;
    store.upsert("AIzaSyKeyB____0000000002", "B");

    // 1. Streaming SSE
    const sseRes = await app.request(
      "/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": "proxy-secret-key",
        },
        body: JSON.stringify({ contents: [] }),
      }
    );
    assert.equal(sseRes.status, 200);
    assert.equal(sseRes.headers.get("x-accel-buffering"), "no");
    const sseText = await sseRes.text();
    assert.ok(sseText.includes('"text":"hi"'));

    // 2. Geo restriction does NOT retry or invalidate keys
    const beforeGeo = seenUrls.length;
    const geoRes = await app.request("/v1beta/models/geo-test:generateContent", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": "proxy-secret-key" },
      body: "{}",
    });
    assert.equal(geoRes.status, 400);
    assert.equal(seenUrls.length - beforeGeo, 1);
    assert.equal(keyPool.getSnapshots().find((s) => s.id === k1.id)?.effectiveStatus, "active");

    // 3. Ordinary client 400 does NOT retry or invalidate keys
    const beforeBad = seenUrls.length;
    const badRes = await app.request("/v1beta/models/bad-param:generateContent", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": "proxy-secret-key" },
      body: "{}",
    });
    assert.equal(badRes.status, 400);
    assert.equal(seenUrls.length - beforeBad, 1);

    // 4. /v1/models routes to OpenAI with Bearer and Gemini with x-goog-api-key
    await app.request("/v1/models", { headers: { Authorization: "Bearer proxy-secret-key" } });
    assert.equal(seenUrls.at(-1), "https://generativelanguage.googleapis.com/v1beta/openai/models");

    await app.request("/v1/models", { headers: { "x-goog-api-key": "proxy-secret-key" } });
    assert.equal(seenUrls.at(-1), "https://generativelanguage.googleapis.com/v1/models");
  } finally {
    store.close();
  }
});

test("Embedded Web UI script has valid JavaScript syntax and renders Usage Monitor token controls", () => {
  const html = renderAdminUiHtml();
  const match = /<script>([\s\S]*?)<\/script>/.exec(html);
  assert.ok(match && match[1], "Expected inline <script> tag in UI HTML");
  assert.doesNotThrow(() => new vm.Script(match[1]!), "Embedded UI JS must parse without syntax errors");
  assert.match(html, /data-usage-metric="tokens"/);
  assert.match(html, /data-usage-metric="requests"/);
  assert.match(html, /id="usagePromptTokens"/);
  assert.match(html, /id="usageCompletionTokens"/);
  assert.match(html, /id="usageCacheHitRate"/);
  assert.match(html, /<th[^>]*>Token<\/th>/);
});

test("Proxy fails over on 503 and network errors, and returns 429 when all keys are cooling down", async () => {
  let attempt = 0;
  const mockFetch: FetchLike = async (_url, init) => {
    attempt += 1;
    const key = new Headers(init?.headers).get("authorization")?.replace(/^Bearer\s+/i, "");

    if (key === "AIzaSyNetErr__0000000001") {
      throw new Error("ECONNRESET");
    }
    if (key === "AIzaSy503Err__0000000002") {
      return new Response(
        JSON.stringify({ error: { code: 503, message: "Service unavailable", status: "UNAVAILABLE" } }),
        { status: 503, headers: { "Content-Type": "application/json" } }
      );
    }
    if (key === "AIzaSyHealthy_0000000003") {
      return new Response(JSON.stringify({ id: "cmpl-ok", attempt }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response("unknown", { status: 500 });
  };

  const { app, store, keyPool } = createTestHarness(mockFetch);

  try {
    const k1 = store.upsert("AIzaSyNetErr__0000000001", "net").key;
    const k2 = store.upsert("AIzaSy503Err__0000000002", "503").key;
    const k3 = store.upsert("AIzaSyHealthy_0000000003", "ok").key;

    const okRes = await app.request("/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer proxy-secret-key",
      },
      body: JSON.stringify({ model: "gemini-2.5-flash", messages: [{ role: "user", content: "ping" }] }),
    });
    assert.equal(okRes.status, 200);
    assert.equal(attempt, 3);

    // Neither k1 nor k2 should be permanently invalid after transient/network errors
    const snaps = keyPool.getSnapshots();
    assert.notEqual(snaps.find((s) => s.id === k1.id)?.effectiveStatus, "invalid");
    assert.notEqual(snaps.find((s) => s.id === k2.id)?.effectiveStatus, "invalid");
    assert.equal(snaps.find((s) => s.id === k3.id)?.effectiveStatus, "active");

    // Put k3 into cooldown as well -> all keys cooling -> 429 with Retry-After
    keyPool.reportCooldown(k3.id, 45_000, 429, "Quota exceeded");
    const coolRes = await app.request("/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer proxy-secret-key",
      },
      body: JSON.stringify({ model: "gemini-2.5-flash", messages: [{ role: "user", content: "ping" }] }),
    });
    assert.equal(coolRes.status, 429);
    assert.ok(Number(coolRes.headers.get("retry-after")) >= 1);

    // Single reset restores k3 immediately via admin API
    const resetRes = await app.request(`/api/keys/${k3.id}/reset`, {
      method: "POST",
      headers: { "x-api-key": "admin-secret-key" },
    });
    assert.equal(resetRes.status, 200);

    const recoveredRes = await app.request("/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer proxy-secret-key",
      },
      body: JSON.stringify({ model: "gemini-2.5-flash", messages: [{ role: "user", content: "ping" }] }),
    });
    assert.equal(recoveredRes.status, 200);

    // Delete single key by ID
    const delRes = await app.request(`/api/keys/${k1.id}`, {
      method: "DELETE",
      headers: { "x-api-key": "admin-secret-key" },
    });
    assert.equal(delRes.status, 200);
    assert.equal(store.getById(k1.id), null);
  } finally {
    store.close();
  }
});

test("Client access keys CRUD works end-to-end and controls proxy authentication", async (t) => {
  const { app, store, config } = createTestHarness(async () =>
    Response.json({ id: "cmpl-ok", choices: [] })
  );
  t.after(() => store.close());
  store.upsert("AQ.SAMPLEClientKeyTest_0001", "upstream");

  const adminHeaders = { "x-api-key": config.adminKey, "Content-Type": "application/json" };

  // 1. Seeded .env AUTH_KEY exists initially
  const list1 = await app.request("/api/client-keys", { headers: adminHeaders });
  assert.equal(list1.status, 200);
  const body1 = (await list1.json()) as {
    keys: Array<{ id: number; token: string; maskedToken: string; totalRequests: number }>;
  };
  assert.equal(body1.keys.length, 1);
  assert.equal(body1.keys[0]!.token, "proxy-secret-key");
  assert.match(body1.keys[0]!.maskedToken, /^\*+$/);

  // 2. Create an auto-generated client key
  const createAuto = await app.request("/api/client-keys", {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({ name: "Cherry Studio" }),
  });
  assert.equal(createAuto.status, 200);
  const autoKey = ((await createAuto.json()) as { key: { id: number; token: string; name: string } }).key;
  assert.ok(autoKey.token.startsWith("sk-ais-"));
  assert.equal(autoKey.name, "Cherry Studio");

  // 3. Create a custom key & verify duplicate rejection (409)
  const createCustom = await app.request("/api/client-keys", {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({ name: "Custom", token: "my-custom-access-key-01" }),
  });
  assert.equal(createCustom.status, 200);

  const dupRes = await app.request("/api/client-keys", {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({ name: "Dup", token: "my-custom-access-key-01" }),
  });
  assert.equal(dupRes.status, 409);

  // 4. Proxy accepts the newly created key and increments its usage counter
  const callOk = await app.request("/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${autoKey.token}` },
    body: JSON.stringify({ model: "gemini-2.5-flash", messages: [{ role: "user", content: "hi" }] }),
  });
  assert.equal(callOk.status, 200);

  const updatedAuto = store.getClientKeyById(autoKey.id);
  assert.equal(updatedAuto?.totalRequests, 1);

  // 5. Disabling the key blocks proxy access
  const disableRes = await app.request(`/api/client-keys/${autoKey.id}`, {
    method: "PATCH",
    headers: adminHeaders,
    body: JSON.stringify({ enabled: false }),
  });
  assert.equal(disableRes.status, 200);

  const callBlocked = await app.request("/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${autoKey.token}` },
    body: JSON.stringify({ model: "gemini-2.5-flash", messages: [{ role: "user", content: "hi" }] }),
  });
  assert.equal(callBlocked.status, 401);

  // 6. Deleting the seeded key does NOT resurrect it on restart
  const seededId = body1.keys[0]!.id;
  const delSeeded = await app.request(`/api/client-keys/${seededId}`, {
    method: "DELETE",
    headers: adminHeaders,
  });
  assert.equal(delSeeded.status, 200);
  store.ensureSeededClientKey(config.authKey);
  assert.equal(store.getClientKeyByToken(config.authKey), null);
});

test("Usage monitoring persists model calls and aggregates stacked buckets across time ranges", async (t) => {
  const { app, store, config } = createTestHarness(async () => Response.json({ ok: true }));
  t.after(() => store.close());
  store.upsert("AQ.SAMPLEUsageTest_000001", "upstream");

  const adminHeaders = { "x-api-key": config.adminKey };

  // Make real proxy calls across two models
  for (const model of ["gemini-2.5-flash", "gemini-2.5-flash", "gemini-2.5-pro"]) {
    const res = await app.request("/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.authKey}` },
      body: JSON.stringify({ model, messages: [{ role: "user", content: "ping" }] }),
    });
    assert.equal(res.status, 200);
    await res.json();
  }

  // Also seed an older event 3 days ago to verify time-range filtering
  const threeDaysAgo = Date.now() - 3 * 24 * 60 * 60 * 1000;
  store.recordUsageEvent({
    ts: threeDaysAgo,
    model: "gemini-2.0-flash",
    protocol: "openai",
    status: 200,
    ok: true,
    latencyMs: 120,
    failovers: 0,
  });

  // 24h range excludes the 3-day-old event
  const res24h = await app.request("/api/usage?range=24h&tzOffsetMin=-480", { headers: adminHeaders });
  assert.equal(res24h.status, 200);
  const data24h = (await res24h.json()) as {
    models: string[];
    buckets: Array<{ total: number; byModel: Record<string, number> }>;
    totals: { requests: number; success: number; byModel: Record<string, number> };
  };
  assert.equal(data24h.totals.requests, 3);
  assert.equal(data24h.totals.success, 3);
  assert.deepEqual(data24h.models, ["gemini-2.5-flash", "gemini-2.5-pro"]);
  assert.equal(data24h.totals.byModel["gemini-2.5-flash"], 2);
  assert.equal(data24h.totals.byModel["gemini-2.5-pro"], 1);
  assert.equal(
    data24h.buckets.reduce((sum, b) => sum + b.total, 0),
    3
  );

  // 7d range includes all 4 events across 3 models
  const res7d = await app.request("/api/usage?range=7d&tzOffsetMin=-480", { headers: adminHeaders });
  assert.equal(res7d.status, 200);
  const data7d = (await res7d.json()) as {
    models: string[];
    totals: { requests: number; byModel: Record<string, number> };
  };
  assert.equal(data7d.totals.requests, 4);
  assert.equal(data7d.totals.byModel["gemini-2.0-flash"], 1);

  // Custom invalid range -> 400
  const badRange = await app.request("/api/usage?range=custom&from=2000&to=1000", {
    headers: adminHeaders,
  });
  assert.equal(badRange.status, 400);
});

test("Numeric environment settings reject partial integers instead of silently truncating", () => {
  for (const bad of ["3060px", "3059.8", "3e3", "0x0bf4"]) {
    assert.throws(() => loadConfig({ AUTH_KEY: "test", PORT: bad }), /PORT must be an integer/);
  }
  assert.equal(loadConfig({ AUTH_KEY: "test", PORT: " 3060 " }).port, 3060);
});

test("Default config enables aggressive Flash racing and 3-stage timeouts", () => {
  const cfg = loadConfig({ AUTH_KEY: "test-secret" });
  assert.equal(cfg.raceInitialConcurrency, 3);
  assert.equal(cfg.raceMaxConcurrency, 5);
  assert.equal(cfg.hedgeDelayMs, 4_000);
  assert.equal(cfg.firstByteTimeoutMs, 120_000);
  assert.equal(cfg.requestTimeoutMs, 600_000);
  assert.equal(cfg.streamIdleTimeoutMs, 60_000);
  assert.equal(cfg.maxRetryKeys, 25);
  assert.equal(cfg.overloadCooldownMs, 5_000);
});

test("Concurrent race picks first SSE byte winner, aborts stalled 200 loser without penalty, and isolates 503 by model", async (t) => {
  let stalledAborted = false;
  const startedKeys: string[] = [];

  const config = loadConfig({
    AUTH_KEY: "proxy-secret-key",
    ADMIN_KEY: "admin-secret-key",
    DB_PATH: ":memory:",
    KEY_MIN_INTERVAL_MS: "0",
    HEDGE_DELAY_MS: "0",
  });
  const store = new KeyStore(":memory:");
  t.after(() => store.close());
  const keyPool = new KeyPool(store, config);
  const activityLog = new ActivityLog(50);

  const mockFetch: FetchLike = async (_url, init) => {
    const key = new Headers(init?.headers).get("x-goog-api-key") ?? "";
    startedKeys.push(key);

    // Key 1: immediately returns HTTP 200 SSE headers, then stalls without sending any bytes
    if (key === "AIzaSyRaceStall_00000001") {
      return new Response(
        new ReadableStream<Uint8Array>({
          start() {
            init?.signal?.addEventListener("abort", () => {
              stalledAborted = true;
            }, { once: true });
          },
          cancel() {
            stalledAborted = true;
          },
        }),
        { status: 200, headers: { "Content-Type": "text/event-stream" } }
      );
    }

    // Key 2: immediately returns 503 overloaded
    if (key === "AIzaSyRace503___00000002") {
      return Response.json(
        { error: { code: 503, message: "The model is overloaded.", status: "UNAVAILABLE" } },
        { status: 503 }
      );
    }

    // Key 3: returns HTTP 200 SSE and emits actual first token shortly after
    if (key === "AIzaSyRaceWin___00000003") {
      const encoder = new TextEncoder();
      return new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            setTimeout(() => {
              controller.enqueue(encoder.encode('data: {"text":"first-token"}\n\n'));
              controller.enqueue(encoder.encode("data: [DONE]\n\n"));
              controller.close();
            }, 25);
          },
        }),
        { status: 200, headers: { "Content-Type": "text/event-stream" } }
      );
    }

    return Response.json({ error: { message: "unexpected" } }, { status: 500 });
  };

  const app = createApp({ config, store, keyPool, activityLog, fetchFn: mockFetch });
  const k1 = store.upsert("AIzaSyRaceStall_00000001", "stalled").key;
  const k2 = store.upsert("AIzaSyRace503___00000002", "overloaded").key;
  const k3 = store.upsert("AIzaSyRaceWin___00000003", "winner").key;

  const res = await app.request("/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": config.authKey },
    body: JSON.stringify({ contents: [] }),
  });

  assert.equal(res.status, 200);
  const text = await res.text();
  assert.ok(text.includes("first-token"));
  assert.ok(text.includes("[DONE]"));

  // All 3 keys launched concurrently
  assert.equal(startedKeys.length, 3);
  // Stalled HTTP 200 loser was aborted and NOT penalized
  assert.equal(stalledAborted, true);
  assert.equal(store.getById(k1.id)?.failCount, 0);
  assert.equal(keyPool.getSnapshots().find((s) => s.id === k1.id)?.effectiveStatus, "active");
  // 503 key got model-scoped cooldown for gemini-2.5-flash only
  const k2Snap = keyPool.getSnapshots().find((s) => s.id === k2.id);
  assert.equal(k2Snap?.effectiveStatus, "cooldown");
  assert.deepEqual(k2Snap?.modelCooldowns.map((m) => m.model), ["gemini-2.5-flash"]);
  // Winner recorded success
  assert.equal(store.getById(k3.id)?.successCount, 1);
  assert.equal(activityLog.list()[0]?.keyId, k3.id);
  assert.equal(activityLog.list()[0]?.status, 200);
});

test("Concurrent race replenishes slots immediately through a 503 storm up to MAX_RETRY_KEYS", async (t) => {
  const seenKeys: string[] = [];
  const config = loadConfig({
    AUTH_KEY: "proxy-secret-key",
    ADMIN_KEY: "admin-secret-key",
    DB_PATH: ":memory:",
    KEY_MIN_INTERVAL_MS: "0",
    HEDGE_DELAY_MS: "0",
  });
  const store = new KeyStore(":memory:");
  t.after(() => store.close());
  const keyPool = new KeyPool(store, config);
  const activityLog = new ActivityLog(50);

  const mockFetch: FetchLike = async (_url, init) => {
    const key = new Headers(init?.headers).get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    seenKeys.push(key);
    if (key.endsWith("00000007")) {
      return Response.json({ id: "cmpl-win", choices: [{ message: { content: "ok-7" } }] });
    }
    return Response.json(
      { error: { code: 503, message: "The model is overloaded.", status: "UNAVAILABLE" } },
      { status: 503 }
    );
  };

  const app = createApp({ config, store, keyPool, activityLog, fetchFn: mockFetch });
  for (let i = 1; i <= 8; i++) {
    store.upsert(`AIzaSyStormKey_0000000${i}`, `k${i}`);
  }

  const res = await app.request("/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.authKey}` },
    body: JSON.stringify({ model: "gemini-2.5-flash", messages: [{ role: "user", content: "hi" }] }),
  });

  assert.equal(res.status, 200);
  const data = (await res.json()) as { id: string };
  assert.equal(data.id, "cmpl-win");
  assert.ok(seenKeys.length >= 7);
});

test("Staggered hedging escalates concurrency after HEDGE_DELAY_MS and cancels slow racers cleanly", async (t) => {
  const launched: string[] = [];
  const abortedKeys: string[] = [];

  const config = {
    ...loadConfig({
      AUTH_KEY: "proxy-secret-key",
      ADMIN_KEY: "admin-secret-key",
      DB_PATH: ":memory:",
      KEY_MIN_INTERVAL_MS: "0",
      RACE_INITIAL_CONCURRENCY: "2",
      RACE_MAX_CONCURRENCY: "4",
      HEDGE_DELAY_MS: "40",
    }),
  };
  const store = new KeyStore(":memory:");
  t.after(() => store.close());
  const keyPool = new KeyPool(store, config);
  const activityLog = new ActivityLog(50);

  const mockFetch: FetchLike = async (_url, init) => {
    const key = new Headers(init?.headers).get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    launched.push(key);

    if (key.endsWith("00000003")) {
      return Response.json({ winner: "k3" });
    }

    return new Promise<Response>((_, reject) => {
      init?.signal?.addEventListener("abort", () => {
        abortedKeys.push(key);
        reject(init.signal!.reason);
      }, { once: true });
    });
  };

  const app = createApp({ config, store, keyPool, activityLog, fetchFn: mockFetch });
  const k1 = store.upsert("AIzaSyHedgeKey_00000001", "k1").key;
  const k2 = store.upsert("AIzaSyHedgeKey_00000002", "k2").key;
  store.upsert("AIzaSyHedgeKey_00000003", "k3");

  const res = await app.request("/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.authKey}` },
    body: JSON.stringify({ model: "gemini-2.5-flash", messages: [{ role: "user", content: "hi" }] }),
  });

  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { winner: "k3" });
  assert.equal(launched.length, 3);
  assert.equal(abortedKeys.length, 2);
  // Slow losers cancelled by hedge victory are NOT marked as failures
  assert.equal(store.getById(k1.id)?.failCount, 0);
  assert.equal(store.getById(k2.id)?.failCount, 0);
});

test("First-byte timeout aborts hung attempt and fails over; stream idle timeout resets per chunk and survives past requestTimeoutMs", async (t) => {
  const base = loadConfig({
    AUTH_KEY: "proxy-secret-key",
    ADMIN_KEY: "admin-secret-key",
    DB_PATH: ":memory:",
    KEY_MIN_INTERVAL_MS: "0",
    RACE_INITIAL_CONCURRENCY: "1",
    RACE_MAX_CONCURRENCY: "1",
    HEDGE_DELAY_MS: "0",
  });
  const config = {
    ...base,
    firstByteTimeoutMs: 70,
    requestTimeoutMs: 240,
    streamIdleTimeoutMs: 110,
  };
  const store = new KeyStore(":memory:");
  t.after(() => store.close());
  const keyPool = new KeyPool(store, config);
  const activityLog = new ActivityLog(50);

  let mode: "failover-and-long-stream" | "idle-stall" = "failover-and-long-stream";
  const mockFetch: FetchLike = async (_url, init) => {
    const key = new Headers(init?.headers).get("x-goog-api-key") ?? "";

    if (mode === "failover-and-long-stream" && key === "AIzaSyTimeKey__00000001") {
      // Hang until firstByteTimeoutMs fires
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal!.reason), { once: true });
      });
    }

    if (mode === "failover-and-long-stream") {
      // Emit 7 chunks spaced 45ms apart (~315ms total > requestTimeoutMs=240ms & > firstByteTimeoutMs=70ms,
      // but each gap 45ms < streamIdleTimeoutMs=110ms -> MUST succeed!)
      const encoder = new TextEncoder();
      let count = 0;
      return new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            const emit = () => {
              count += 1;
              controller.enqueue(encoder.encode(`data: chunk-${count}\n\n`));
              if (count >= 7) {
                controller.close();
              } else {
                setTimeout(emit, 45);
              }
            };
            emit();
          },
        }),
        { status: 200, headers: { "Content-Type": "text/event-stream" } }
      );
    }

    // mode === "idle-stall": emit first chunk, then stall forever -> must trigger streamIdleTimeoutMs (504)
    const encoder = new TextEncoder();
    return new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode("data: partial\n\n"));
        },
      }),
      { status: 200, headers: { "Content-Type": "text/event-stream" } }
    );
  };

  const app = createApp({ config, store, keyPool, activityLog, fetchFn: mockFetch });
  const k1 = store.upsert("AIzaSyTimeKey__00000001", "hung").key;
  const k2 = store.upsert("AIzaSyTimeKey__00000002", "streaming").key;

  // 1. k1 hits firstByteTimeoutMs (70ms) -> records 504 -> switches to k2 -> streams past requestTimeoutMs (240ms) to completion!
  const res1 = await app.request("/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse", {
    method: "POST",
    headers: { "x-goog-api-key": config.authKey },
  });
  assert.equal(res1.status, 200);
  const body1 = await res1.text();
  assert.ok(body1.includes("chunk-7"));
  assert.equal(store.getById(k1.id)?.lastErrorCode, 504);
  assert.match(store.getById(k1.id)?.lastErrorMessage ?? "", /首字超时/);
  assert.equal(store.getById(k2.id)?.successCount, 1);

  // 2. Idle stall after first chunk triggers 504 stream idle timeout
  mode = "idle-stall";
  const res2 = await app.request("/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse", {
    method: "POST",
    headers: { "x-goog-api-key": config.authKey },
  });
  assert.equal(res2.status, 200);
  const reader = res2.body!.getReader();
  const first = await reader.read();
  assert.equal(new TextDecoder().decode(first.value), "data: partial\n\n");
  await assert.rejects(reader.read());
  assert.equal(activityLog.list()[0]?.status, 504);
  assert.match(activityLog.list()[0]?.note ?? "", /空闲超时/);
});

test("Non-retryable 400 aborts sibling racers immediately, and stateful /v1/files never races concurrently", async (t) => {
  let siblingAborted = false;
  let fileCalls = 0;

  const config = loadConfig({
    AUTH_KEY: "proxy-secret-key",
    ADMIN_KEY: "admin-secret-key",
    DB_PATH: ":memory:",
    KEY_MIN_INTERVAL_MS: "0",
    HEDGE_DELAY_MS: "0",
  });
  const store = new KeyStore(":memory:");
  t.after(() => store.close());
  const keyPool = new KeyPool(store, config);
  const activityLog = new ActivityLog(50);

  const mockFetch: FetchLike = async (url, init) => {
    const key = new Headers(init?.headers).get("x-goog-api-key") ?? "";
    if (url.includes("/v1/files")) {
      fileCalls += 1;
      return Response.json({ file: { name: "files/123" } });
    }
    if (key === "AIzaSyBadReq___00000001") {
      return Response.json(
        { error: { code: 400, message: "Invalid JSON payload", status: "INVALID_ARGUMENT" } },
        { status: 400 }
      );
    }
    return new Promise<Response>((_, reject) => {
      init?.signal?.addEventListener("abort", () => {
        siblingAborted = true;
        reject(init.signal!.reason);
      }, { once: true });
    });
  };

  const app = createApp({ config, store, keyPool, activityLog, fetchFn: mockFetch });
  const k1 = store.upsert("AIzaSyBadReq___00000001", "k1").key;
  const k2 = store.upsert("AIzaSyBadReq___00000002", "k2").key;
  store.upsert("AIzaSyBadReq___00000003", "k3");

  const badRes = await app.request("/v1beta/models/gemini-2.5-flash:generateContent", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": config.authKey },
    body: "{}",
  });
  assert.equal(badRes.status, 400);
  assert.equal(siblingAborted, true);
  assert.equal(store.getById(k1.id)?.failCount, 0);
  assert.equal(store.getById(k2.id)?.failCount, 0);

  // Stateful /v1/files POST must only invoke 1 upstream key even with RACE_INITIAL_CONCURRENCY=3
  const fileRes = await app.request("/v1/files", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": config.authKey },
    body: JSON.stringify({ file: { displayName: "doc" } }),
  });
  assert.equal(fileRes.status, 200);
  assert.equal(fileCalls, 1);
});

test("Overall REQUEST_TIMEOUT_MS budget aborts stalled race and returns 504 promptly", async (t) => {
  const base = loadConfig({
    AUTH_KEY: "proxy-secret-key",
    ADMIN_KEY: "admin-secret-key",
    DB_PATH: ":memory:",
    KEY_MIN_INTERVAL_MS: "0",
    HEDGE_DELAY_MS: "0",
  });
  const config = {
    ...base,
    firstByteTimeoutMs: 500,
    requestTimeoutMs: 90,
  };
  const store = new KeyStore(":memory:");
  t.after(() => store.close());
  const keyPool = new KeyPool(store, config);
  const activityLog = new ActivityLog(50);

  let abortedCount = 0;
  const mockFetch: FetchLike = async (_url, init) =>
    new Promise<Response>((_, reject) => {
      init?.signal?.addEventListener("abort", () => {
        abortedCount += 1;
        reject(init.signal!.reason);
      }, { once: true });
    });

  const app = createApp({ config, store, keyPool, activityLog, fetchFn: mockFetch });
  store.upsert("AIzaSyBudget___00000001", "k1");
  store.upsert("AIzaSyBudget___00000002", "k2");
  store.upsert("AIzaSyBudget___00000003", "k3");

  const t0 = Date.now();
  const res = await app.request("/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.authKey}` },
    body: JSON.stringify({ model: "gemini-2.5-flash", messages: [{ role: "user", content: "hi" }] }),
  });
  const elapsed = Date.now() - t0;

  assert.equal(res.status, 504);
  assert.ok(elapsed < 400, `Expected fast 504 within total budget, got ${elapsed}ms`);
  assert.equal(abortedCount, 3);
  assert.equal(activityLog.list()[0]?.status, 504);
  assert.match(activityLog.list()[0]?.note ?? "", /总超时/);
});

test("OpenAI streaming chat auto-injects stream_options.include_usage and records deduplicated SSE tokens", async (t) => {
  const sentBodies: Array<Record<string, unknown>> = [];
  const sseText = [
    'data: {"id":"cmpl-1","choices":[{"delta":{"content":"hello "}}],"usage":{"prompt_tokens":1000,"completion_tokens":10,"total_tokens":1010,"prompt_tokens_details":{"cached_tokens":600}}}',
    "",
    'data: {"id":"cmpl-1","choices":[{"delta":{"content":"world"}}],"usage":{"prompt_tokens":1000,"completion_tokens":120,"total_tokens":1120,"prompt_tokens_details":{"cached_tokens":600}}}',
    "",
    "data: [DONE]",
    "",
  ].join("\n");

  const { app, config, store } = createTestHarness(async (_url, init) => {
    const parsed = JSON.parse(Buffer.from(init?.body as Uint8Array).toString("utf8")) as Record<string, unknown>;
    sentBodies.push(parsed);
    if (parsed.stream === true) {
      const enc = new TextEncoder();
      const mid = Math.floor(sseText.length / 2);
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(enc.encode(sseText.slice(0, mid)));
          controller.enqueue(enc.encode(sseText.slice(mid)));
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { "Content-Type": "text/event-stream; charset=utf-8" },
      });
    }
    return Response.json({
      id: "cmpl-2",
      choices: [{ message: { role: "assistant", content: "ok" } }],
      usage: { prompt_tokens: 200, completion_tokens: 50, total_tokens: 250 },
    });
  });
  t.after(() => store.close());
  store.upsert("AIzaSyStreamUsage_00001", "stream-key");

  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${config.authKey}`,
  };

  // 1. Streaming chat without stream_options -> injects include_usage: true and strips frequency_penalty
  const res1 = await app.request("/v1/chat/completions", {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: "gemini-2.5-flash",
      stream: true,
      frequency_penalty: 0.2,
      messages: [{ role: "user", content: "hi" }],
    }),
  });
  assert.equal(res1.status, 200);
  const rawSse = await res1.text();
  assert.equal(rawSse, sseText);

  // 2. Streaming chat with existing stream_options -> preserves custom keys and adds include_usage: true
  const res2 = await app.request("/v1/chat/completions", {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: "gemini-2.5-flash",
      stream: true,
      stream_options: { custom_flag: 1 },
      messages: [{ role: "user", content: "hi again" }],
    }),
  });
  assert.equal(res2.status, 200);
  await res2.text();

  // 3. Non-streaming chat -> does NOT inject stream_options
  const res3 = await app.request("/v1/chat/completions", {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: "gemini-2.5-flash",
      stream: false,
      messages: [{ role: "user", content: "no stream" }],
    }),
  });
  assert.equal(res3.status, 200);
  await res3.json();

  assert.equal(Object.hasOwn(sentBodies[0]!, "frequency_penalty"), false);
  assert.deepEqual(sentBodies[0]!.stream_options, { include_usage: true });
  assert.deepEqual(sentBodies[1]!.stream_options, { custom_flag: 1, include_usage: true });
  assert.equal(Object.hasOwn(sentBodies[2]!, "stream_options"), false);

  const usageRes = await app.request("/api/usage?range=1h", {
    headers: { "x-api-key": config.adminKey },
  });
  assert.equal(usageRes.status, 200);
  const usageData = (await usageRes.json()) as {
    totals: {
      requests: number;
      tokens: { prompt: number; completion: number; cached: number; total: number };
      tokensByModel: Record<string, { prompt: number; completion: number; cached: number; total: number }>;
    };
  };
  assert.equal(usageData.totals.requests, 3);
  assert.deepEqual(usageData.totals.tokens, {
    prompt: 2200,
    completion: 290,
    cached: 1200,
    total: 2490,
  });
  assert.deepEqual(usageData.totals.tokensByModel["gemini-2.5-flash"], {
    prompt: 2200,
    completion: 290,
    cached: 1200,
    total: 2490,
  });

  const overviewRes = await app.request("/api/overview", {
    headers: { "x-api-key": config.adminKey },
  });
  const overview = (await overviewRes.json()) as {
    activity: Array<{
      promptTokens: number | null;
      completionTokens: number | null;
      cachedTokens: number | null;
      totalTokens: number | null;
    }>;
  };
  // Most recent is res3 (non-stream), second most recent is res2 (stream)
  assert.equal(overview.activity[0]?.promptTokens, 200);
  assert.equal(overview.activity[0]?.completionTokens, 50);
  assert.equal(overview.activity[1]?.promptTokens, 1000);
  assert.equal(overview.activity[1]?.completionTokens, 120);
  assert.equal(overview.activity[1]?.cachedTokens, 600);
  assert.equal(overview.activity[1]?.totalTokens, 1120);
});

test("Pre-read initialChunk with multiple keys still captures Gemini native usageMetadata including thoughts", async (t) => {
  const { app, config, store } = createTestHarness(async () =>
    Response.json({
      candidates: [{ content: { parts: [{ text: "answer" }] } }],
      usageMetadata: {
        promptTokenCount: 500,
        cachedContentTokenCount: 400,
        candidatesTokenCount: 80,
        thoughtsTokenCount: 20,
        totalTokenCount: 600,
      },
    })
  );
  t.after(() => store.close());
  // Two keys ensure shouldPreReadFirstByte is true so the entire JSON fits inside initialChunk
  store.upsert("AIzaSyPreReadKey_000001", "k1");
  store.upsert("AIzaSyPreReadKey_000002", "k2");

  const res = await app.request("/v1beta/models/gemini-2.5-pro:generateContent", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": config.authKey,
    },
    body: JSON.stringify({ contents: [{ parts: [{ text: "hi" }] }] }),
  });
  assert.equal(res.status, 200);
  await res.json();

  const usageRes = await app.request("/api/usage?range=1h", {
    headers: { "x-api-key": config.adminKey },
  });
  const usageData = (await usageRes.json()) as {
    totals: {
      tokens: { prompt: number; completion: number; cached: number; total: number };
    };
  };
  assert.deepEqual(usageData.totals.tokens, {
    prompt: 500,
    completion: 100,
    cached: 400,
    total: 600,
  });
});

test("Early client SSE close after [DONE] preserves captured tokens, and missing Content-Type still injects stream_options", async (t) => {
  const sentBodies: Array<Record<string, unknown>> = [];
  const { app, config, store, activityLog } = createTestHarness(async (_url, init) => {
    const parsed = JSON.parse(Buffer.from(init?.body as Uint8Array).toString("utf8")) as Record<string, unknown>;
    sentBodies.push(parsed);
    const enc = new TextEncoder();
    // Upstream emits usage + [DONE] but stays open until canceled by client
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          enc.encode(
            'data: {"choices":[],"usage":{"prompt_tokens":900,"completion_tokens":75,"total_tokens":975,"prompt_tokens_details":{"cached_tokens":450}}}\n\n' +
            "data: [DONE]\n\n"
          )
        );
      },
    });
    return new Response(stream, {
      status: 200,
      headers: { "Content-Type": "text/event-stream" },
    });
  });
  t.after(() => store.close());
  store.upsert("AIzaSyEarlyClose_000001", "k1");

  // Send JSON without Content-Type header (e.g. text/plain or omitted)
  const res = await app.request("/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${config.authKey}` },
    body: JSON.stringify({
      model: "gemini-2.5-flash",
      stream: true,
      messages: [{ role: "user", content: "stop early" }],
    }),
  });
  assert.equal(res.status, 200);
  const reader = res.body!.getReader();
  const first = await reader.read();
  assert.equal(first.done, false);
  // Client immediately cancels reader upon seeing [DONE], before upstream EOF
  await reader.cancel();

  assert.deepEqual(sentBodies[0]?.stream_options, { include_usage: true });
  assert.equal(activityLog.list()[0]?.model, "gemini-2.5-flash");
  assert.equal(activityLog.list()[0]?.promptTokens, 900);
  assert.equal(activityLog.list()[0]?.completionTokens, 75);
  assert.equal(activityLog.list()[0]?.cachedTokens, 450);

  const usageRes = await app.request("/api/usage?range=1h", {
    headers: { "x-api-key": config.adminKey },
  });
  const usageData = (await usageRes.json()) as {
    totals: {
      tokens: { prompt: number; completion: number; cached: number; total: number };
    };
  };
  assert.deepEqual(usageData.totals.tokens, {
    prompt: 900,
    completion: 75,
    cached: 450,
    total: 975,
  });
});

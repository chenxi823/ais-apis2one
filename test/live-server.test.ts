import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { KeyStore } from "../src/database.js";

test("Rotating the configured client key preserves its history and leaves manual keys enabled", (t) => {
  const tempDir = mkdtempSync(join(tmpdir(), "ais-client-rotation-"));
  const dbPath = join(tempDir, "test.db");
  t.after(() => rmSync(tempDir, { recursive: true, force: true }));

  const oldStore = new KeyStore(dbPath);
  try {
    oldStore.ensureSeededClientKey("old-test-token");
    const oldKey = oldStore.getClientKeyByToken("old-test-token")!;
    oldStore.updateClientKey(oldKey.id, { name: "Renamed" });
    oldStore.recordClientKeyUsage(oldKey.id);
    oldStore.createClientKey("manual-test-token", "Manual");
  } finally {
    oldStore.close();
  }

  const store = new KeyStore(dbPath);
  try {
    store.ensureSeededClientKey("new-test-token");
    const previous = store.getClientKeyByToken("old-test-token");
    assert.equal(previous?.enabled, false);
    assert.equal(previous?.name, "Renamed");
    assert.equal(previous?.totalRequests, 1);
    assert.equal(store.getClientKeyByToken("new-test-token")?.enabled, true);
    assert.equal(store.getClientKeyByToken("manual-test-token")?.enabled, true);
  } finally {
    store.close();
  }
});

test("Initial upstream keys stay deleted when the empty database is reopened", (t) => {
  const tempDir = mkdtempSync(join(tmpdir(), "ais-initial-keys-"));
  const dbPath = join(tempDir, "test.db");
  t.after(() => rmSync(tempDir, { recursive: true, force: true }));
  const defaults = ["AIzaSyInitialTest00001", "AIzaSyInitialTest00002"];

  const firstStore = new KeyStore(dbPath);
  try {
    const seeded = firstStore.seedInitialUpstreamKeys(defaults);
    assert.deepEqual(seeded.map((key) => key.apiKey), defaults);
    for (const key of seeded) firstStore.deleteById(key.id);
  } finally {
    firstStore.close();
  }

  const store = new KeyStore(dbPath);
  try {
    assert.deepEqual(store.seedInitialUpstreamKeys(defaults), []);
    assert.deepEqual(store.list(), []);
  } finally {
    store.close();
  }
});

async function waitForHealth(url: string, timeoutMs = 8_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // keep polling until server is listening
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for server health at ${url}`);
}

test("Compiled dist/index.js runs end-to-end with SQLite, Web UI login, and upstream failover", async () => {
  const tempDir = mkdtempSync(join(tmpdir(), "ais-apis2one-e2e-"));
  const dbPath = join(tempDir, "test.db");

  // 1. Start mock Google AI Studio upstream server
  const upstreamCalls: string[] = [];
  const redirectCalls: string[] = [];
  let redirectEnabled = false;
  const mockUpstream = createServer((req, res) => {
    if (redirectEnabled) {
      redirectCalls.push(req.url ?? "");
      res.writeHead(307, { Location: "/redirect-destination" });
      res.end();
      return;
    }

    const auth = req.headers.authorization ?? "";
    const key = auth.replace(/^Bearer\s+/i, "");
    upstreamCalls.push(`${req.method} ${req.url} key=${key}`);

    if (key === "AIzaSyLiveKey1_000000001") {
      res.writeHead(429, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          error: {
            code: 429,
            message: "Rate limit exceeded",
            status: "RESOURCE_EXHAUSTED",
            details: [{ retryDelay: "30s" }],
          },
        })
      );
      return;
    }

    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        id: "chatcmpl-live",
        object: "chat.completion",
        choices: [{ index: 0, message: { role: "assistant", content: "hello from key2" }, finish_reason: "stop" }],
      })
    );
  });

  await new Promise<void>((r) => mockUpstream.listen(0, "127.0.0.1", () => r()));
  const upstreamPort = (mockUpstream.address() as AddressInfo).port;

  // Pick a free ephemeral port for our server
  const portProbe = createServer();
  await new Promise<void>((r) => portProbe.listen(0, "127.0.0.1", () => r()));
  const appPort = (portProbe.address() as AddressInfo).port;
  await new Promise<void>((r) => portProbe.close(() => r()));

  const distEntry = resolve("dist/index.js");
  const child = spawn(process.execPath, [distEntry], {
    env: {
      ...process.env,
      AUTH_KEY: "live-proxy-secret",
      ADMIN_KEY: "live-admin-secret",
      HOST: "127.0.0.1",
      PORT: String(appPort),
      DB_PATH: dbPath,
      GEMINI_API_BASE: `http://127.0.0.1:${upstreamPort}`,
      KEY_MIN_INTERVAL_MS: "0",
      RACE_INITIAL_CONCURRENCY: "1",
      RACE_MAX_CONCURRENCY: "1",
      DEFAULT_GEMINI_KEYS: "",
      UPSTREAM_PROXY: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  const baseUrl = `http://127.0.0.1:${appPort}`;

  try {
    await waitForHealth(`${baseUrl}/health`);

    // 2. Check UI HTML loads
    const uiRes = await fetch(`${baseUrl}/ui`);
    assert.equal(uiRes.status, 200);
    assert.ok((await uiRes.text()).includes("AIS APIs2One"));

    // 3. Login via /admin/login and obtain session cookie
    const loginRes = await fetch(`${baseUrl}/admin/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "live-admin-secret" }),
    });
    assert.equal(loginRes.status, 200);
    const cookie = (loginRes.headers.get("set-cookie") ?? "").split(";")[0]!;
    assert.ok(cookie.startsWith("ais_admin_session="));

    // 4. Add two keys through admin API
    const addRes = await fetch(`${baseUrl}/api/keys`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        text: "Key1,AIzaSyLiveKey1_000000001\nKey2,AIzaSyLiveKey2_000000002",
      }),
    });
    assert.equal(addRes.status, 200);

    // 5. Call OpenAI proxy endpoint -> Key1 hits 429 -> seamlessly switches to Key2 -> 200 OK
    const chatRes = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer live-proxy-secret",
      },
      body: JSON.stringify({
        model: "gemini-2.5-flash",
        messages: [{ role: "user", content: "say hi" }],
      }),
    });
    assert.equal(chatRes.status, 200);
    const chatBody = (await chatRes.json()) as { choices: Array<{ message: { content: string } }> };
    assert.equal(chatBody.choices[0]!.message.content, "hello from key2");
    assert.equal(upstreamCalls.length, 2);

    // 6. Verify dashboard overview shows failover & status accurately
    const overviewRes = await fetch(`${baseUrl}/api/overview`, { headers: { Cookie: cookie } });
    assert.equal(overviewRes.status, 200);
    const overview = (await overviewRes.json()) as {
      totalFailovers: number;
      summary: { total: number; active: number; cooldown: number };
      keys: Array<{ id: number; effectiveStatus: string }>;
    };
    assert.equal(overview.totalFailovers, 1);
    assert.equal(overview.summary.total, 2);
    assert.equal(overview.summary.cooldown, 1);
    assert.equal(overview.summary.active, 1);

    redirectEnabled = true;
    const activeKey = overview.keys.find((key) => key.effectiveStatus === "active")!;
    const probeRes = await fetch(`${baseUrl}/api/keys/${activeKey.id}/test`, {
      method: "POST",
      headers: { Cookie: cookie },
    });
    assert.equal(probeRes.status, 200);
    assert.equal((await probeRes.json() as { ok: boolean }).ok, false);
    const proxyRes = await fetch(`${baseUrl}/v1beta/models`, {
      headers: { "x-goog-api-key": "live-proxy-secret" },
    });
    assert.equal(proxyRes.status, 502);
    assert.equal(proxyRes.headers.get("location"), null);
    assert.deepEqual(redirectCalls, ["/v1beta/models?pageSize=1", "/v1beta/models", "/v1beta/models"]);
  } finally {
    child.kill();
    await new Promise<void>((r) => {
      if (child.exitCode !== null || child.killed) {
        setTimeout(r, 150);
      } else {
        child.once("exit", () => r());
      }
    });
    await new Promise<void>((r) => mockUpstream.close(() => r()));
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("Compiled dist/index.js default racing mode wins fast on SSE when one key hangs and another returns 503", async () => {
  const tempDir = mkdtempSync(join(tmpdir(), "ais-apis2one-race-e2e-"));
  const dbPath = join(tempDir, "test.db");

  const openHungResponses: Array<import("node:http").ServerResponse> = [];
  let hungClientClosed = false;
  const mockUpstream = createServer((req, res) => {
    const auth = req.headers.authorization ?? "";
    const key = auth.replace(/^Bearer\s+/i, "");

    if (key === "AIzaSyLiveHang_000000001") {
      openHungResponses.push(res);
      req.on("close", () => {
        hungClientClosed = true;
      });
      // Intentionally never respond (simulates hung upstream)
      return;
    }

    if (key === "AIzaSyLive503__000000002") {
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { code: 503, message: "The model is overloaded.", status: "UNAVAILABLE" } }));
      return;
    }

    res.writeHead(200, { "Content-Type": "text/event-stream" });
    setTimeout(() => {
      res.write('data: {"choices":[{"delta":{"content":"fast-race-ok"}}]}\n\n');
      res.end("data: [DONE]\n\n");
    }, 30);
  });

  await new Promise<void>((r) => mockUpstream.listen(0, "127.0.0.1", () => r()));
  const upstreamPort = (mockUpstream.address() as AddressInfo).port;

  const portProbe = createServer();
  await new Promise<void>((r) => portProbe.listen(0, "127.0.0.1", () => r()));
  const appPort = (portProbe.address() as AddressInfo).port;
  await new Promise<void>((r) => portProbe.close(() => r()));

  const distEntry = resolve("dist/index.js");
  const child = spawn(process.execPath, [distEntry], {
    env: {
      ...process.env,
      AUTH_KEY: "live-race-secret",
      ADMIN_KEY: "live-race-admin",
      HOST: "127.0.0.1",
      PORT: String(appPort),
      DB_PATH: dbPath,
      GEMINI_API_BASE: `http://127.0.0.1:${upstreamPort}`,
      KEY_MIN_INTERVAL_MS: "0",
      DEFAULT_GEMINI_KEYS: "",
      UPSTREAM_PROXY: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  const baseUrl = `http://127.0.0.1:${appPort}`;

  try {
    await waitForHealth(`${baseUrl}/health`);

    const addRes = await fetch(`${baseUrl}/api/keys`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": "live-race-admin" },
      body: JSON.stringify({
        text: [
          "Hung,AIzaSyLiveHang_000000001",
          "Overloaded,AIzaSyLive503__000000002",
          "Fast,AIzaSyLiveFast_000000003",
        ].join("\n"),
      }),
    });
    assert.equal(addRes.status, 200);

    const t0 = Date.now();
    const chatRes = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer live-race-secret",
      },
      body: JSON.stringify({
        model: "gemini-2.5-flash",
        stream: true,
        messages: [{ role: "user", content: "race test" }],
      }),
    });
    assert.equal(chatRes.status, 200);
    const sseText = await chatRes.text();
    const elapsed = Date.now() - t0;

    assert.ok(sseText.includes("fast-race-ok"));
    assert.ok(elapsed < 3_000, `Expected fast concurrent win, took ${elapsed}ms`);

    // Give TCP FIN a moment to propagate to mockUpstream
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(hungClientClosed, true);

    const overviewRes = await fetch(`${baseUrl}/api/overview`, {
      headers: { "x-api-key": "live-race-admin" },
    });
    const overview = (await overviewRes.json()) as {
      keys: Array<{ name: string; failCount: number; successCount: number }>;
    };
    const hungKey = overview.keys.find((k) => k.name === "Hung")!;
    const fastKey = overview.keys.find((k) => k.name === "Fast")!;
    assert.equal(hungKey.failCount, 0);
    assert.equal(fastKey.successCount, 1);
  } finally {
    for (const r of openHungResponses) {
      if (!r.writableEnded) r.destroy();
    }
    child.kill();
    await new Promise<void>((r) => {
      if (child.exitCode !== null || child.killed) {
        setTimeout(r, 150);
      } else {
        child.once("exit", () => r());
      }
    });
    await new Promise<void>((r) => mockUpstream.close(() => r()));
    rmSync(tempDir, { recursive: true, force: true });
  }
});

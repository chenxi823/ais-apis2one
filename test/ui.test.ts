import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { renderAdminUiHtml } from "../src/ui.js";

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
const overview = { summary: { total: 1 }, clientKeyCount: 3, activity: [{ note: "request-log" }] };
const clients = { keys: [{ id: 1, token: "demo-token", maskedToken: "********" }] };

// Run the shipped script, keeping just the DOM operations used by these interactions.
async function openPanel(hash = "#pool") {
  const handlers = new Map<string, (event: object) => unknown>();
  const timers = new Map<number, () => void>();
  const requests: string[] = [];
  const replies = new Map<string, () => Response | Promise<Response>>([
    ["/admin/session", () => Response.json({ authenticated: true })],
    ["/api/overview", () => Response.json(overview)],
    ["/api/client-keys", () => Response.json(clients)],
  ]);
  class Element {
    value = "";
    innerHTML = "";
    checked = true;
    classList = { add() {}, remove() {}, toggle() {} };
    constructor(readonly id: string) {}
    set textContent(value: string) { this.innerHTML = String(value); }
    get textContent() { return this.innerHTML; }
    addEventListener(name: string, fn: (event: object) => unknown) { handlers.set(this.id + name, fn); }
    appendChild(child: Element) { this.innerHTML += child.textContent; }
    querySelectorAll() { return []; }
    focus() {}
    reset() { if (this.id === "batchAddForm") el("batchKeysInput").value = ""; }
  }
  const elements = new Map<string, Element>();
  function el(id: string): Element {
    if (!elements.has(id)) elements.set(id, new Element(id));
    return elements.get(id)!;
  }
  const script = /<script>([\s\S]*?)<\/script>/.exec(renderAdminUiHtml())![1]!;
  vm.runInNewContext(script, {
    document: Object.assign(el("document"), { getElementById: el, createElement: (id: string) => new Element(id) }),
    window: el("window"), location: { hash, pathname: "/ui" }, history: { replaceState() {} },
    setInterval(fn: () => void, ms: number) { timers.set(ms, fn); return ms; },
    clearInterval(ms: number) { timers.delete(ms); }, setTimeout() {},
    async fetch(url: string) {
      requests.push(url);
      const path = url.split("?")[0]!;
      return replies.get(path)?.() ?? Response.json({ range: "24h" });
    },
  });
  await settle();
  async function fire(id: string, dataset = {}, name = "click") {
    await handlers.get(id + name)!({ preventDefault() {}, target: { closest: () => ({ dataset, classList: el(id).classList }) } });
    await settle();
  }
  return { el, fire, requests, replies, timers };
}

test("Panel polls only visible data and ignores stale usage responses", async () => {
  const { el, fire, requests, replies, timers } = await openPanel();
  assert.deepEqual(requests, ["/admin/session", "/api/overview"]);
  assert.equal(el("navClientKeysCount").textContent, "3");
  timers.get(10_000)!();
  await settle();
  assert.deepEqual(requests.slice(2), ["/api/overview"]);

  let finish!: (response: Response) => void;
  replies.set("/api/usage", () => new Promise((resolve) => { finish = resolve; }));
  await fire("mainNavTabs", { page: "usage" });
  assert.match(el("activityTbody").innerHTML, /request-log/);
  assert.equal(requests.filter((url) => url.startsWith("/api/usage")).length, 1);
  assert.ok(!requests.includes("/api/client-keys"));
  replies.set("/api/usage", () => Response.json({ range: "7d" }));
  await fire("usageRangeBtns", { range: "7d" });
  finish(Response.json({ range: "24h" }));
  await settle();
  assert.match(el("usageSummaryBadge").textContent, /近 7 天/);
});

test("Batch imports preserve failed rows and keep ambiguous multi-key input intact", async () => {
  const { el, fire, replies } = await openPanel();
  const input = el("batchKeysInput");
  input.value = "# comment\n\nok-key-001\nbad\nok-key-002";
  replies.set("/api/keys", () => Response.json({ added: 2, updated: 0, failed: [{ itemIndex: 1 }] }));
  await fire("batchAddForm", {}, "submit");
  assert.equal(input.value, "bad");

  const multi = "AIzaSimulation1,AQ.Simulation2\nbad";
  input.value = multi;
  await fire("batchAddForm", {}, "submit");
  assert.equal(input.value, multi);
  replies.set("/api/keys", () => Response.json({ added: 1, updated: 0, failed: [] }));
  input.value = "ok-key-003";
  await fire("batchAddForm", {}, "submit");
  assert.equal(input.value, "");
});

test("Failed logout allows retry, successful logout clears secrets and rejects late data", async () => {
  const { el, fire, replies, timers } = await openPanel("#keys");
  await fire("clientKeysTbody", { ckAction: "eye", id: "1" });
  assert.match(el("clientKeysTbody").innerHTML, /demo-token/);
  el("batchKeysInput").value = "draft";
  replies.set("/admin/logout", () => { throw new Error("offline"); });
  await fire("logoutBtn");
  assert.match(el("toastBox").textContent, /未能确认退出/);
  assert.doesNotMatch(el("toastBox").textContent, /已退出登录/);
  let finish!: (response: Response) => void;
  replies.set("/api/client-keys", () => new Promise((resolve) => { finish = resolve; }));
  timers.get(10_000)!();
  replies.set("/admin/logout", () => Response.json({ success: true }));
  await fire("logoutBtn");
  finish(Response.json(clients));
  await settle();
  assert.match(el("toastBox").textContent, /已退出登录/);
  assert.equal(el("clientKeysTbody").innerHTML, "");
  assert.equal(el("batchKeysInput").value, "");
  assert.equal(timers.size, 0);
});

test("Expired sessions purge keys and skip the refresh success message", async () => {
  const { el, fire, replies, timers } = await openPanel("#keys");
  replies.set("/api/overview", () => new Response(null, { status: 401 }));
  await fire("refreshBtn");
  assert.equal(el("clientKeysTbody").innerHTML, "");
  assert.match(el("loginError").textContent, /登录状态已失效/);
  assert.doesNotMatch(el("toastBox").textContent, /数据已刷新/);
  assert.equal(timers.size, 0);
});

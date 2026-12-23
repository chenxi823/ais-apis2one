import test from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import {
  LoginRateLimiter,
  createSessionToken,
  getClientIp,
  parseCookie,
  safeEqual,
  verifySessionToken,
} from "../src/auth.js";

test("safeEqual compares strings accurately including different lengths", () => {
  assert.equal(safeEqual("secret-123", "secret-123"), true);
  assert.equal(safeEqual("secret-123", "secret-124"), false);
  assert.equal(safeEqual("short", "much-longer-secret"), false);
  assert.equal(safeEqual("", ""), true);
});

test("session tokens verify when valid and fail when tampered, expired, or secret changes", () => {
  const now = 1_700_000_000_000;
  const token = createSessionToken("admin-secret", 60_000, now);

  assert.equal(verifySessionToken(token, "admin-secret", now + 30_000), true);
  assert.equal(verifySessionToken(token, "admin-secret", now + 60_001), false);
  assert.equal(verifySessionToken(token, "other-secret", now + 10_000), false);
  assert.equal(verifySessionToken(`${token}x`, "admin-secret", now + 10_000), false);
  assert.equal(verifySessionToken("malformed", "admin-secret", now + 10_000), false);
  assert.equal(verifySessionToken(undefined, "admin-secret", now + 10_000), false);
});

test("parseCookie extracts named cookie from Cookie header", () => {
  assert.equal(parseCookie("foo=1; ais_admin_session=abc.def; bar=2", "ais_admin_session"), "abc.def");
  assert.equal(parseCookie("foo=1; bar=2", "ais_admin_session"), undefined);
  assert.equal(parseCookie(undefined, "ais_admin_session"), undefined);
});

test("LoginRateLimiter blocks after max failures and resets on clear or window expiry", () => {
  const limiter = new LoginRateLimiter(3, 10_000);
  const t0 = 1_000_000;

  assert.equal(limiter.check("192.0.2.10", t0).allowed, true);
  limiter.recordFailure("192.0.2.10", t0);
  limiter.recordFailure("192.0.2.10", t0 + 100);
  assert.equal(limiter.check("192.0.2.10", t0 + 200).allowed, true);

  limiter.recordFailure("192.0.2.10", t0 + 300);
  const blocked = limiter.check("192.0.2.10", t0 + 400);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec >= 9);

  // Other IP unaffected
  assert.equal(limiter.check("192.0.2.20", t0 + 400).allowed, true);

  // Window expires
  assert.equal(limiter.check("192.0.2.10", t0 + 10_500).allowed, true);

  // Clear resets immediately
  limiter.recordFailure("192.0.2.30", t0);
  limiter.recordFailure("192.0.2.30", t0);
  limiter.recordFailure("192.0.2.30", t0);
  assert.equal(limiter.check("192.0.2.30", t0 + 10).allowed, false);
  limiter.clear("192.0.2.30");
  assert.equal(limiter.check("192.0.2.30", t0 + 10).allowed, true);
});

test("Login rate limit identity uses the TCP peer or the last address from a trusted proxy", async () => {
  const app = new Hono();
  app.get("/direct", (c) => c.text(getClientIp(c, false)));
  app.get("/proxied", (c) => c.text(getClientIp(c, true)));
  const bindings = { incoming: { socket: { remoteAddress: "127.0.0.1" } } };
  const headers = { "X-Forwarded-For": "192.0.2.1, 192.0.2.2" };
  assert.equal(await (await app.request("/direct", { headers }, bindings)).text(), "127.0.0.1");
  assert.equal(await (await app.request("/proxied", { headers }, bindings)).text(), "192.0.2.2");
  assert.equal(await (await app.request("/proxied", {}, bindings)).text(), "127.0.0.1");
});

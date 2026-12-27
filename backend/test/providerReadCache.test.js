import test from "node:test";
import assert from "node:assert/strict";
import { createProviderReadCache } from "../src/server/services/providerReadCache.js";

test("coalesces concurrent reads and caches successful values briefly", async () => {
  let now = 1_000, calls = 0;
  const cache = createProviderReadCache({ ttlMs: 4_000, now: () => now });
  const load = async () => { calls += 1; return "balance"; };
  const [a, b] = await Promise.all([cache.read("wallet", load), cache.read("wallet", load)]);
  assert.equal(a, "balance");
  assert.equal(b, "balance");
  assert.equal(calls, 1);
  assert.equal(await cache.read("wallet", load), "balance");
  assert.equal(calls, 1);
  now += 4_001;
  await cache.read("wallet", load);
  assert.equal(calls, 2);
});

test("cools down a rate-limited read using Retry-After", async () => {
  let now = 10_000, calls = 0;
  const cache = createProviderReadCache({ failureTtlMs: 1_500, now: () => now });
  const load = async () => {
    calls += 1;
    const error = new Error("rate limited");
    error.response = { status: 429, headers: { "retry-after": "3" } };
    throw error;
  };
  await assert.rejects(cache.read("wallet", load), /rate limited/);
  await assert.rejects(cache.read("wallet", load), /rate limited/);
  assert.equal(calls, 1);
  now += 3_001;
  await assert.rejects(cache.read("wallet", load), /rate limited/);
  assert.equal(calls, 2);
});

test("cools down transient 503 errors but does not cache other failures", async () => {
  let calls = 0;
  const cache = createProviderReadCache({ now: () => 50_000 });
  const unavailable = async () => {
    calls += 1;
    const error = new Error("temporarily unavailable");
    error.status = 503;
    throw error;
  };
  await assert.rejects(cache.read("service", unavailable));
  await assert.rejects(cache.read("service", unavailable));
  assert.equal(calls, 1);

  const invalid = async () => {
    calls += 1;
    const error = new Error("invalid contract");
    error.status = 400;
    throw error;
  };
  await assert.rejects(cache.read("contract", invalid));
  await assert.rejects(cache.read("contract", invalid));
  assert.equal(calls, 3);
});

test("bounds Retry-After cooldown to thirty seconds", async () => {
  const cache = createProviderReadCache({ now: () => 0 });
  let calls = 0;
  const load = async () => {
    calls += 1;
    const error = new Error("rate limited");
    error.status = 429;
    error.retryAfter = "3600";
    throw error;
  };
  await assert.rejects(cache.read("wallet", load));
  await assert.rejects(cache.read("wallet", load));
  assert.equal(calls, 1);
});

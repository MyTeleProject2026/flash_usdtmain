import test from "node:test";
import assert from "node:assert/strict";
import { createProviderReadCache } from "../src/server/services/providerReadCache.js";

test("coalesces concurrent identical provider reads", async () => {
  let calls = 0;
  const cache = createProviderReadCache();
  const load = async () => { calls += 1; await new Promise(resolve => setTimeout(resolve, 5)); return "balance"; };
  const [a, b, c] = await Promise.all([
    cache("same-wallet", load), cache("same-wallet", load), cache("same-wallet", load)
  ]);
  assert.deepEqual([a, b, c], ["balance", "balance", "balance"]);
  assert.equal(calls, 1);
});

test("caches successful reads for the configured short TTL", async () => {
  let time = 1_000;
  let calls = 0;
  const cache = createProviderReadCache({ successTtlMs: 5_000, now: () => time });
  const load = async () => ++calls;
  assert.equal(await cache("balance", load), 1);
  assert.equal(await cache("balance", load), 1);
  assert.equal(calls, 1);
  time += 5_001;
  assert.equal(await cache("balance", load), 2);
});

test("cools down HTTP 429 responses and honors Retry-After", async () => {
  let time = 10_000;
  let calls = 0;
  const cache = createProviderReadCache({
    failureCooldownMs: 1_000, maxFailureCooldownMs: 10_000, now: () => time
  });
  const load = async () => {
    calls += 1;
    const error = new Error("rate limited");
    error.status = 429;
    error.response = { headers: { "retry-after": "5" } };
    throw error;
  };
  await assert.rejects(cache("balance", load), /rate limited/);
  await assert.rejects(cache("balance", load), /rate limited/);
  assert.equal(calls, 1, "a repeated refresh must not immediately hit the rate-limited provider");
  time += 5_001;
  await assert.rejects(cache("balance", load), /rate limited/);
  assert.equal(calls, 2);
});

test("does not cache permanent authentication or contract errors", async () => {
  let calls = 0;
  const cache = createProviderReadCache();
  const load = async () => { calls += 1; const error = new Error("unauthorized"); error.status = 401; throw error; };
  await assert.rejects(cache("history", load), /unauthorized/);
  await assert.rejects(cache("history", load), /unauthorized/);
  assert.equal(calls, 2);
});

test("bounds a transient failure cooldown when Retry-After is excessive", async () => {
  let time = 0;
  let calls = 0;
  const cache = createProviderReadCache({
    failureCooldownMs: 1_000, maxFailureCooldownMs: 3_000, now: () => time
  });
  const load = async () => {
    calls += 1;
    const error = new Error("busy");
    error.status = 503;
    error.retryAfter = "3600";
    throw error;
  };
  await assert.rejects(cache("rpc", load));
  await assert.rejects(cache("rpc", load));
  assert.equal(calls, 1);
  time = 3_001;
  await assert.rejects(cache("rpc", load));
  assert.equal(calls, 2);
});


test("zero success TTL coalesces in-flight reads without caching completed values", async () => {
  let calls = 0;
  const cache = createProviderReadCache({ successTtlMs: 0 });
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const load = async () => {
    calls += 1;
    await gate;
    return calls;
  };
  const first = cache("inflight-only", load);
  const second = cache("inflight-only", load);
  release();
  assert.deepEqual(await Promise.all([first, second]), [1, 1]);
  assert.equal(await cache("inflight-only", load), 2);
  assert.equal(calls, 2);
});

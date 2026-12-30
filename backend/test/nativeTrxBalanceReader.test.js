import test from "node:test";
import assert from "node:assert/strict";
import { readNativeTrxBalance, resolveNativeBalanceRestUrl } from "../src/server/services/nativeTrxBalanceReader.js";

const jsonResponse = (payload, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: {
    get(name) {
      if (name === "content-type") return "application/json";
      if (name === "retry-after") return status === 429 ? "3" : null;
      return null;
    }
  },
  async json() { return payload; }
});

test("native TRX balance uses the configured RPC when it succeeds", async () => {
  let fetchCalled = false;
  const result = await readNativeTrxBalance({
    address: "TAddress",
    rpcRead: async () => "1234567",
    restApiUrl: "https://api.trongrid.io",
    fetchImpl: async () => { fetchCalled = true; return jsonResponse({ data: [] }); }
  });
  assert.deepEqual(result, { sun: "1234567", source: "rpc" });
  assert.equal(fetchCalled, false);
});

test("native TRX balance falls back to the configured REST account endpoint after RPC failure", async () => {
  let requestedUrl = "";
  let requestOptions;
  const result = await readNativeTrxBalance({
    address: "TExampleAddress",
    rpcRead: async () => { throw Object.assign(new Error("HTTP 405"), { status: 405 }); },
    restApiUrl: "https://api.trongrid.io/v1/",
    restHeaders: { "TRON-PRO-API-KEY": "test-key" },
    fetchImpl: async (url, options) => {
      requestedUrl = url;
      requestOptions = options;
      return jsonResponse({ data: [{ balance: "987654321" }] });
    }
  });
  assert.deepEqual(result, { sun: "987654321", source: "rest" });
  assert.equal(requestedUrl, "https://api.trongrid.io/v1/accounts/TExampleAddress");
  assert.equal(requestOptions.method, "GET");
  assert.equal(requestOptions.headers["TRON-PRO-API-KEY"], "test-key");
});

test("a successful REST response for an unactivated address is a real zero balance", async () => {
  const result = await readNativeTrxBalance({
    address: "TUnactivated",
    rpcRead: async () => { throw new Error("RPC unavailable"); },
    restApiUrl: "https://api.trongrid.io",
    fetchImpl: async () => jsonResponse({ data: [] })
  });
  assert.deepEqual(result, { sun: "0", source: "rest" });
});

test("provider failures are not silently converted into a zero balance", async () => {
  const rpcError = Object.assign(new Error("RPC method not allowed"), { status: 405 });
  await assert.rejects(
    readNativeTrxBalance({
      address: "TAddress",
      rpcRead: async () => { throw rpcError; },
      restApiUrl: "https://api.trongrid.io",
      fetchImpl: async () => jsonResponse({ message: "rate limited" }, 429)
    }),
    error => {
      assert.equal(error.rpcCause, rpcError);
      assert.equal(error.restCause.status, 429);
      assert.equal(error.restCause.retryAfter, "3");
      return true;
    }
  );
});

test("invalid REST payloads are rejected instead of inventing a balance", async () => {
  await assert.rejects(
    readNativeTrxBalance({
      address: "TAddress",
      rpcRead: async () => { throw new Error("RPC unavailable"); },
      restApiUrl: "https://api.trongrid.io",
      fetchImpl: async () => jsonResponse({ result: "success" })
    }),
    /could not be read from either/
  );
});

test("invalid RPC balance values trigger REST fallback rather than being returned", async () => {
  const result = await readNativeTrxBalance({
    address: "TAddress",
    rpcRead: async () => "not-a-number",
    restApiUrl: "https://api.trongrid.io",
    fetchImpl: async () => jsonResponse({ data: [{ balance: 2500000 }] })
  });
  assert.deepEqual(result, { sun: "2500000", source: "rest" });
});

test("does not treat SwiftNodes TRON RPC as a TronGrid REST account endpoint", () => {
  assert.equal(resolveNativeBalanceRestUrl({ apiUrl: "https://rpc.swiftnodes.io/rpc/tron", historyApiUrl: "https://history.provider.example/v1" }), "");
  assert.equal(resolveNativeBalanceRestUrl({ apiUrl: "https://api.trongrid.io/v1" }), "https://api.trongrid.io/v1");
});

test("preserves HTTP 429 and Retry-After when native RPC and REST reads both fail", async () => {
  const { createProviderReadCache } = await import("../src/server/services/providerReadCache.js");
  let time = 1_000;
  let rpcCalls = 0;
  let restCalls = 0;
  const cache = createProviderReadCache({
    failureCooldownMs: 1_000,
    maxFailureCooldownMs: 10_000,
    now: () => time
  });
  const load = () => readNativeTrxBalance({
    address: "TAddress",
    rpcRead: async () => {
      rpcCalls += 1;
      const error = new Error("rate limited");
      error.status = 429;
      error.retryAfter = "5";
      throw error;
    },
    restApiUrl: "https://api.trongrid.io",
    fetchImpl: async () => {
      restCalls += 1;
      return jsonResponse({ message: "upstream unavailable" }, 502);
    }
  });
  await assert.rejects(cache("native:mainnet:TAddress", load), error => {
    assert.equal(error.status, 429);
    assert.equal(error.retryAfter, "5");
    return true;
  });
  await assert.rejects(cache("native:mainnet:TAddress", load), error => error.status === 429);
  assert.equal(rpcCalls, 1, "the cached cooldown must prevent an immediate second RPC request");
  assert.equal(restCalls, 1, "the cached cooldown must prevent an immediate second REST request");
  time += 5_001;
  await assert.rejects(cache("native:mainnet:TAddress", load), error => error.status === 429);
  assert.equal(rpcCalls, 2);
  assert.equal(restCalls, 2);
});


test("preserves RPC HTTP 429 and Retry-After when no REST fallback exists", async () => {
  const { createProviderReadCache } = await import("../src/server/services/providerReadCache.js");
  let time = 1_000;
  let rpcCalls = 0;
  const cache = createProviderReadCache({
    failureCooldownMs: 1_000,
    maxFailureCooldownMs: 10_000,
    now: () => time
  });
  const load = () => readNativeTrxBalance({
    address: "TAddress",
    rpcRead: async () => {
      rpcCalls += 1;
      const error = new Error("rate limited");
      error.status = 429;
      error.retryAfter = "5";
      throw error;
    },
    restApiUrl: ""
  });
  await assert.rejects(cache("native:no-rest:TAddress", load), error => {
    assert.equal(error.status, 429);
    assert.equal(error.retryAfter, "5");
    return true;
  });
  await assert.rejects(cache("native:no-rest:TAddress", load), error => error.status === 429);
  assert.equal(rpcCalls, 1, "the cooldown must prevent another RPC call before Retry-After expires");
  time += 5_001;
  await assert.rejects(cache("native:no-rest:TAddress", load), error => error.status === 429);
  assert.equal(rpcCalls, 2);
});

test("prefers an RPC 429 Retry-After when the REST fallback fails with a different status", async () => {
  const rpcError = Object.assign(new Error("RPC rate limited"), { status: 429, retryAfter: "7" });
  await assert.rejects(readNativeTrxBalance({
    address: "TAddress",
    rpcRead: async () => { throw rpcError; },
    restApiUrl: "https://api.trongrid.io",
    fetchImpl: async () => jsonResponse({ message: "method not allowed" }, 405)
  }), error => {
    assert.equal(error.status, 429);
    assert.equal(error.retryAfter, "7");
    assert.equal(error.rpcCause, rpcError);
    assert.equal(error.restCause.status, 405);
    return true;
  });
});

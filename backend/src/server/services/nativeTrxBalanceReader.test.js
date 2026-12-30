import test from "node:test";
import assert from "node:assert/strict";
import {
  readNativeTrxBalance,
  resolveNativeBalanceRestUrl
} from "./nativeTrxBalanceReader.js";

test("native balance REST fallback uses TRON_API_URL, not the history endpoint", () => {
  assert.equal(resolveNativeBalanceRestUrl({
    apiUrl: "https://rest-provider.example",
    historyApiUrl: "https://history-provider.example"
  }), "https://rest-provider.example");
});

test("native balance does not use the history endpoint as an implicit fallback", () => {
  assert.equal(resolveNativeBalanceRestUrl({
    historyApiUrl: "https://history-provider.example"
  }), "");
});

test("native balance keeps a REST 405 as a provider failure, never as zero", async () => {
  await assert.rejects(
    readNativeTrxBalance({
      address: "TExampleAddress",
      rpcRead: async () => { throw new Error("RPC unavailable"); },
      restApiUrl: "https://rest-provider.example",
      fetchImpl: async () => ({
        ok: false,
        status: 405,
        headers: { get: () => null }
      })
    }),
    error => error.restCause?.status === 405
  );
});

test("a successful empty REST account response represents zero TRX", async () => {
  const result = await readNativeTrxBalance({
    address: "TExampleAddress",
    rpcRead: async () => { throw new Error("RPC unavailable"); },
    restApiUrl: "https://rest-provider.example",
    fetchImpl: async () => ({
      ok: true,
      headers: { get: () => "application/json" },
      json: async () => ({ data: [] })
    })
  });
  assert.deepEqual(result, { sun: "0", source: "rest" });
});

test("native balance prefers a successful RPC read", async () => {
  const result = await readNativeTrxBalance({
    address: "TExampleAddress",
    rpcRead: async () => "1250000",
    restApiUrl: "https://rest-provider.example",
    fetchImpl: async () => { throw new Error("REST fallback should not run"); }
  });
  assert.deepEqual(result, { sun: "1250000", source: "rpc" });
});

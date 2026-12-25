import test from "node:test";
import assert from "node:assert/strict";
import { getWalletCapabilities } from "../src/server/controllers/tokenController.js";

const keys = ["TRON_NETWORK", "TRON_NETWORK_ENABLED", "TRON_TESTNET_ENABLED", "TRON_NETWORKS_JSON", "TRON_RPC_URL", "TRON_TESTNET_RPC_URL", "TRON_CHAIN_ID", "TRON_ALLOWANCE_ENABLED"];
async function withEnv(values, run) {
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  for (const key of keys) delete process.env[key];
  Object.assign(process.env, values);
  try { return await run(); } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
}
function responseRecorder() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
}


test("allowance reads are disabled in capabilities unless explicitly enabled", async () => {
  await withEnv({
    TRON_NETWORK: "nile",
    TRON_NETWORK_ENABLED: "true",
    TRON_TESTNET_ENABLED: "true",
    TRON_TESTNET_RPC_URL: "https://nile-rpc.example",
    TRON_CHAIN_ID: "nile-chain"
  }, async () => {
    const response = responseRecorder();
    await getWalletCapabilities({ query: {} }, response);
    assert.equal(response.body.configurationReady, true);
    assert.equal(response.body.allowanceRead, false);
  });
  await withEnv({
    TRON_NETWORK: "nile",
    TRON_NETWORK_ENABLED: "true",
    TRON_TESTNET_ENABLED: "true",
    TRON_TESTNET_RPC_URL: "https://nile-rpc.example",
    TRON_CHAIN_ID: "nile-chain",
    TRON_ALLOWANCE_ENABLED: "true"
  }, async () => {
    const response = responseRecorder();
    await getWalletCapabilities({ query: {} }, response);
    assert.equal(response.body.allowanceRead, true);
  });
});

test("capabilities discovery returns an actionable configuration response for non-array TRON_NETWORKS_JSON", async () => {
  await withEnv({
    TRON_NETWORK: "nile",
    TRON_NETWORK_ENABLED: "true",
    TRON_TESTNET_ENABLED: "true",
    TRON_NETWORKS_JSON: '{"network":"nile"}'
  }, async () => {
    const response = responseRecorder();
    await getWalletCapabilities({ query: {} }, response);
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.configurationReady, false);
    assert.match(response.body.configurationError, /TRON_NETWORKS_JSON must contain a JSON array/);
    assert.deepEqual(response.body.availableNetworks, []);
    assert.equal(response.body.capabilities, null);
  });
});

test("capabilities discovery uses the configured single-network profile when profile JSON is an empty array", async () => {
  await withEnv({
    TRON_NETWORK: "nile",
    TRON_NETWORK_ENABLED: "true",
    TRON_TESTNET_ENABLED: "true",
    TRON_NETWORKS_JSON: "[]",
    TRON_TESTNET_RPC_URL: "https://nile-rpc.example",
    TRON_CHAIN_ID: "nile-chain"
  }, async () => {
    const response = responseRecorder();
    await getWalletCapabilities({ query: {} }, response);
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.configurationReady, true);
    assert.equal(response.body.network, "nile");
    assert.equal(response.body.chainId, "nile-chain");
    assert.equal(response.body.writes, false);
  });
});

test("capabilities discovery honors an explicitly requested configured profile", async () => {
  await withEnv({
    TRON_NETWORK: "nile",
    TRON_NETWORK_ENABLED: "true",
    TRON_TESTNET_ENABLED: "true",
    TRON_NETWORKS_JSON: JSON.stringify([
      { network: "nile", chainId: "nile-chain", rpcUrl: "https://nile-rpc.example", enabled: true },
      { network: "shasta", chainId: "shasta-chain", rpcUrl: "https://shasta-rpc.example", enabled: true }
    ])
  }, async () => {
    const response = responseRecorder();
    await getWalletCapabilities({ query: { network: "shasta" } }, response);
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.configurationReady, true);
    assert.equal(response.body.network, "shasta");
    assert.equal(response.body.chainId, "shasta-chain");
  });
});

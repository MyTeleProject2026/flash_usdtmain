import test from "node:test";
import assert from "node:assert/strict";
import { getNetwork } from "../src/server/controllers/tokenController.js";

const keys = ["TRON_NETWORK", "TRON_NETWORK_ENABLED", "TRON_TESTNET_ENABLED", "TRON_NETWORKS_JSON", "TRON_RPC_URL", "TRON_CHAIN_ID"];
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

test("network discovery returns actionable configuration state instead of HTTP 400 for malformed Render JSON", async () => {
  await withEnv({
    TRON_NETWORK: "nile",
    TRON_NETWORK_ENABLED: "true",
    TRON_TESTNET_ENABLED: "true",
    TRON_NETWORKS_JSON: "{not-json"
  }, async () => {
    const response = responseRecorder();
    await getNetwork({ query: {} }, response);
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.configurationReady, false);
    assert.match(response.body.configurationError, /TRON_NETWORKS_JSON/);
    assert.equal(response.body.message, response.body.configurationError);
    assert.deepEqual(response.body.availableNetworks, []);
  });
});

test("network discovery honors the profile selected by the signed-in app", async () => {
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
    await getNetwork({ query: { network: "shasta" } }, response);
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.configurationReady, true);
    assert.equal(response.body.network, "shasta");
    assert.equal(response.body.chainId, "shasta-chain");
  });
});

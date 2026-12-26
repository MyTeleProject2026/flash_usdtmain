import test from "node:test";
import assert from "node:assert/strict";
import { getNetworkConfig, getAvailableNetworkProfiles, getProviderHeaders, assertNetworkWritesEnabled } from "../src/server/services/tronService.js";

const keys = ["TRON_NETWORK","TRON_NETWORK_DISPLAY_NAME","TRON_NETWORK_ENABLED","TRON_CHAIN_ID","TRON_RPC_URL","TRON_API_URL","TRON_API_KEY","TRON_API_KEY_HEADER","TRON_HISTORY_API_KEY","TRON_HISTORY_API_KEY_HEADER","TRON_CONTRACT_ADDRESS","TRON_TOKEN_DECIMALS","TRON_FEE_LIMIT","TRON_WRITES_ENABLED","TRON_TRANSFER_ENABLED","TRON_TESTNET_ENABLED","TRON_MAINNET_ENABLED","TRON_NETWORKS_JSON","SWIFTNODES_TRON_RPC_URL","SWIFTNODES_API_KEY"];
function withEnv(values, run) {
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  for (const key of keys) delete process.env[key];
  Object.assign(process.env, values);
  try { return run(); } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
}
const base = { TRON_NETWORK:"operator-selected-network", TRON_NETWORK_ENABLED:"true", TRON_CHAIN_ID:"operator-chain-id", TRON_RPC_URL:"https://rpc.operator.example", TRON_API_URL:"https://api.operator.example" };

test("uses one generic Render profile for any configured network label", () => withEnv({...base,TRON_NETWORK:"nile",TRON_CONTRACT_ADDRESS:"TConfigured",TRON_TOKEN_DECIMALS:"6",TRON_FEE_LIMIT:"70000000"}, () => {
  const config = getNetworkConfig();
  assert.equal(config.network,"nile");
  assert.equal(config.chainId,"operator-chain-id");
  assert.equal(config.fullHost,"https://rpc.operator.example");
  assert.equal(config.apiUrl,"https://api.operator.example");
  assert.equal(config.contractAddress,"TConfigured");
  assert.equal(config.decimals,6);
  assert.equal(config.feeLimit,70000000);
  assert.equal(config.networkKind,"configured");
  assert.equal(config.isTestnet,false);
  assert.equal(getAvailableNetworkProfiles().length,1);
}));

test("client network parameters cannot switch the Render-selected network", () => withEnv(base, () => {
  assert.equal(getNetworkConfig("mainnet").network,"operator-selected-network");
  assert.equal(getNetworkConfig("nile").fullHost,"https://rpc.operator.example");
}));

test("legacy profile JSON and mainnet/testnet switches do not filter the single profile", () => withEnv({...base,TRON_NETWORKS_JSON:"{this is deliberately ignored",TRON_MAINNET_ENABLED:"false",TRON_TESTNET_ENABLED:"false"}, () => {
  assert.equal(getNetworkConfig().network,"operator-selected-network");
  assert.equal(getAvailableNetworkProfiles().length,1);
}));

test("fails closed when the single network is disabled or RPC/chain identity is missing", () => {
  withEnv({...base,TRON_NETWORK_ENABLED:"false"}, () => assert.throws(() => getNetworkConfig(),/TRON_NETWORK_ENABLED/));
  withEnv({...base,TRON_RPC_URL:""}, () => assert.throws(() => getNetworkConfig(),/TRON_RPC_URL/));
  withEnv({...base,TRON_CHAIN_ID:""}, () => assert.throws(() => getNetworkConfig(),/TRON_CHAIN_ID/));
});

test("uses the generic SwiftNodes RPC credential only for its configured RPC host", () => withEnv({...base,TRON_RPC_URL:"https://rpc.swiftnodes.io/rpc/tron",SWIFTNODES_API_KEY:"swift-secret",TRON_API_URL:"https://api.trongrid.io",TRON_HISTORY_API_KEY:"history-secret"}, () => {
  assert.deepEqual(getProviderHeaders("anything","https://rpc.swiftnodes.io/rpc/tron"),{"x-api-key":"swift-secret"});
  assert.deepEqual(getProviderHeaders("anything","https://api.trongrid.io"),{"TRON-PRO-API-KEY":"history-secret"});
}));

test("history provider header name is generic and operator-configurable", () => withEnv({...base,TRON_API_URL:"https://history.example",TRON_HISTORY_API_KEY:"history-secret",TRON_HISTORY_API_KEY_HEADER:"X-History-Key"}, () => {
  assert.deepEqual(getProviderHeaders("ignored","https://history.example"),{"X-History-Key":"history-secret"});
}));

test("write permissions depend only on generic Render switches", () => withEnv({...base,TRON_WRITES_ENABLED:"true",TRON_TRANSFER_ENABLED:"true",TRON_MAINNET_ENABLED:"false",TRON_TESTNET_ENABLED:"false"}, () => {
  assert.doesNotThrow(() => assertNetworkWritesEnabled("transfer","some-other-client-label"));
}));

import test from "node:test";
import assert from "node:assert/strict";
import { getNetworkConfig, getAvailableNetworkProfiles, getProviderHeaders, assertNetworkWritesEnabled } from "../src/server/services/tronService.js";

const keys = ["TRON_NETWORK","TRON_NETWORK_DISPLAY_NAME","TRON_NETWORK_ENABLED","TRON_CHAIN_ID","TRON_RPC_URL","TRON_API_URL","TRON_API_KEY","TRON_API_KEY_HEADER","TRONGRID_API_KEY","TRON-PRO-API-KEY","TRON_HISTORY_API_KEY","TRON_HISTORY_API_KEY_HEADER","TRON_CONTRACT_ADDRESS","TRON_TOKEN_DECIMALS","TRON_FEE_LIMIT","TRON_WRITES_ENABLED","TRON_TRANSFER_ENABLED","TRON_TESTNET_ENABLED","TRON_MAINNET_ENABLED","TRON_NETWORKS_JSON","TRON_MAINNET_TRANSFER_ENABLED","TRON_NILE_TRANSFER_ENABLED","TRON_MAINNET_TRX_TRANSFER_ENABLED","TRON_NILE_NETWORK_ENABLED","TRON_NETWORK_ENABLED_NILE","SWIFTNODES_TRON_RPC_URL","SWIFTNODES_API_KEY"];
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
  assert.equal(getAvailableNetworkProfiles().length,1);
}));

test("client network parameters cannot switch the Render-selected network", () => withEnv(base, () => {
  assert.equal(getNetworkConfig("mainnet").network,"operator-selected-network");
  assert.equal(getNetworkConfig("nile").fullHost,"https://rpc.operator.example");
}));

test("TRON_NETWORKS_JSON exposes every enabled profile with independent endpoints", () => withEnv({
  TRON_NETWORK:"mainnet",
  TRON_NETWORKS_JSON:JSON.stringify([
    {network:"mainnet",displayName:"TRON Mainnet",enabled:true,chainId:"0x2b6653dc",rpcUrl:"https://mainnet.rpc.example",apiUrl:"https://mainnet.api.example",contractAddress:"TMain",permissions:{TRON_TRANSFER_ENABLED:true}},
    {network:"nile",displayName:"Nile Testnet",enabled:true,chainId:"0xcd8690dc",rpcUrl:"https://nile.rpc.example",apiUrl:"https://nile.api.example",contractAddress:"TNile",permissions:{TRON_TRANSFER_ENABLED:false}},
    {network:"shasta",displayName:"Shasta Testnet",enabled:false,chainId:"0x94a9059e",rpcUrl:"https://shasta.rpc.example"}
  ])
}, () => {
  assert.equal(getAvailableNetworkProfiles().length,3);
  assert.equal(getNetworkConfig("mainnet").fullHost,"https://mainnet.rpc.example");
  assert.equal(getNetworkConfig("nile").contractAddress,"TNile");
  assert.equal(getAvailableNetworkProfiles().find(item=>item.network==="mainnet").selected,true);
  assert.equal(getAvailableNetworkProfiles().find(item=>item.network==="shasta").enabled,false);
  assert.throws(()=>getNetworkConfig("shasta"),/disabled/);
}));
test("malformed profile JSON is rejected instead of silently ignored", () => withEnv({...base,TRON_NETWORKS_JSON:"{bad json"}, () => {
  assert.throws(()=>getNetworkConfig(),/valid JSON array/);
}));

test("fails closed when explicitly disabled or RPC is missing, but permits read-only access without chain ID", () => {
  withEnv({...base,TRON_NETWORK_ENABLED:"false"}, () => assert.throws(() => getNetworkConfig(),/TRON_NETWORK_ENABLED/));
  withEnv({...base,TRON_RPC_URL:""}, () => assert.throws(() => getNetworkConfig(),/TRON_RPC_URL/));
  withEnv({...base,TRON_CHAIN_ID:""}, () => {
    const config = getNetworkConfig();
    assert.equal(config.chainId, null);
    assert.equal(config.fullHost, "https://rpc.operator.example");
  });
});

test("generic provider credentials work regardless of provider hostname", () => withEnv({...base,TRON_API_KEY:"provider-secret",TRON_API_KEY_HEADER:"X-Provider-Key"}, () => {
  assert.deepEqual(getProviderHeaders("ignored","https://rpc.swiftnodes.io/rpc/tron"),{"X-Provider-Key":"provider-secret"});
}));

test("accepts existing TronGrid credential aliases without treating them as header names", () => {
  withEnv({...base,TRONGRID_API_KEY:"trongrid-secret"}, () => {
    assert.deepEqual(getProviderHeaders("ignored","https://api.trongrid.io"),{"TRON-PRO-API-KEY":"trongrid-secret"});
  });
  withEnv({...base,"TRON-PRO-API-KEY":"legacy-secret"}, () => {
    assert.deepEqual(getProviderHeaders("ignored","https://api.trongrid.io"),{"TRON-PRO-API-KEY":"legacy-secret"});
  });
});

test("history provider header name is generic and operator-configurable", () => withEnv({...base,TRON_API_URL:"https://history.example",TRON_HISTORY_API_KEY:"history-secret",TRON_HISTORY_API_KEY_HEADER:"X-History-Key"}, () => {
  assert.deepEqual(getProviderHeaders("ignored","https://history.example","history"),{"X-History-Key":"history-secret"});
}));

test("write permissions depend only on generic Render switches", () => withEnv({...base,TRON_WRITES_ENABLED:"true",TRON_TRANSFER_ENABLED:"true",TRON_MAINNET_ENABLED:"false",TRON_TESTNET_ENABLED:"false"}, () => {
  assert.doesNotThrow(() => assertNetworkWritesEnabled("transfer","some-other-client-label"));
}));

test("per-operation write permission works without the global TRON_WRITES_ENABLED gate", () => withEnv({...base,TRON_WRITES_ENABLED:"false",TRON_TRANSFER_ENABLED:"true"}, () => {
  assert.doesNotThrow(()=>assertNetworkWritesEnabled("transfer"));
}));
test("each network profile can independently allow or deny the same write action", () => withEnv({
  TRON_NETWORK:"mainnet",
  TRON_NETWORKS_JSON:JSON.stringify([
    {network:"mainnet",enabled:true,chainId:"main-chain",rpcUrl:"https://main.rpc.example",permissions:{TRON_TRANSFER_ENABLED:true}},
    {network:"nile",enabled:true,chainId:"nile-chain",rpcUrl:"https://nile.rpc.example",permissions:{TRON_TRANSFER_ENABLED:false}}
  ])
}, () => {
  assert.doesNotThrow(()=>assertNetworkWritesEnabled("transfer","mainnet"));
  assert.throws(()=>assertNetworkWritesEnabled("transfer","nile"),/disabled for the nile profile/);
}));
test("network-specific Render switches override generic write switches", () => withEnv({...base,TRON_NETWORK:"mainnet",TRON_WRITES_ENABLED:"false",TRON_TRANSFER_ENABLED:"false",TRON_MAINNET_TRANSFER_ENABLED:"true"}, () => {
  assert.doesNotThrow(()=>assertNetworkWritesEnabled("transfer","mainnet"));
}));


test("an explicit global disable switch cannot be overridden by a profile enable switch", () => withEnv({
  TRON_NETWORK: "nile",
  TRON_NETWORK_ENABLED: "false",
  TRON_NILE_NETWORK_ENABLED: "true",
  TRON_NETWORKS_JSON: JSON.stringify([{
    network: "nile",
    enabled: true,
    rpcUrl: "https://nile.rpc.example"
  }])
}, () => {
  assert.throws(() => getNetworkConfig(), /disabled by explicit configuration/);
  assert.equal(getAvailableNetworkProfiles()[0].enabled, false);
}));

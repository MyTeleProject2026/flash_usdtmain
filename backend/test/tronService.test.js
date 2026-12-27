import test from "node:test";
import assert from "node:assert/strict";
import {
  getNetworkConfig, getAvailableNetworkProfiles, networkFeatureEnabled,
  getProviderHeaders, getTokenActionFeatureFlag, getTokenWriteReadiness, classifyConfirmedReceipt, getTokenContract,
  assertNetworkWritesEnabled, getProviderFailureDiagnostic, getAccountHistory, STANDARD_TRC20_ABI, FLASHUSDT_ARTIFACT_ABI, TOKEN_DEV_COMPILED_ARTIFACTS, TOKEN_DEV_TRC20_ABI
} from "../src/server/services/tronService.js";

const keys = [
  "TRON_NETWORK","TRON_NETWORK_DISPLAY_NAME","TRON_NETWORK_ENABLED","TRON_CHAIN_ID",
  "TRON_RPC_URL","TRON_API_URL","TRON_API_KEY","TRON_API_KEY_HEADER",
  "TRON_HISTORY_API_KEY","TRON_HISTORY_API_KEY_HEADER","TRON_HISTORY_API_KEY_HEADER_MAINNET","TRON_HISTORY_API_KEY_MAINNET",
  "TRONGRID_API_KEY","TRON-PRO-API-KEY","TRON_CONTRACT_ADDRESS",
  "TRON_TOKEN_DECIMALS","TRON_FEE_LIMIT","TRON_WRITES_ENABLED",
  "TRON_TRANSFER_ENABLED","TRON_TRX_TRANSFER_ENABLED","TRON_ALLOWANCE_ENABLED",
  "TRON_MAINNET_ENABLED","TRON_TESTNET_ENABLED","TRON_MAINNET_ONLY_WRITES",
  "TRON_TESTNET_ONLY_WRITES","TRON_NETWORKS_JSON","TRON_CONTRACT_ALLOWLIST_ENABLED",
  "TRON_ALLOWED_CONTRACT_ADDRESSES","TRON_TOKENS_JSON","TRON_CUSTOM_TOKEN_PRICE_SOURCE","TRON_CUSTOM_TOKEN_PRICE_NETWORK","TRON_CUSTOM_TOKEN_PRICE_API_URL","TRON_CUSTOM_TOKEN_PRICE_ENABLED","TRON_CUSTOM_TOKEN_PRICE_API_KEY","TRON_CUSTOM_TOKEN_PRICE_API_KEY_HEADER"
];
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
async function withEnvAsync(values, run) {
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

const base = {
  TRON_NETWORK: "operator-network",
  TRON_NETWORK_ENABLED: "true",
  TRON_CHAIN_ID: "operator-chain-id",
  TRON_RPC_URL: "https://rpc.operator.example"
};

test("uses one generic Render profile for any network label", () => withEnv({
  ...base, TRON_NETWORK: "nile", TRON_API_URL: "https://api.operator.example",
  TRON_CONTRACT_ADDRESS: "TConfigured", TRON_TOKEN_DECIMALS: "6", TRON_FEE_LIMIT: "70000000"
}, () => {
  const config = getNetworkConfig();
  assert.equal(config.network, "nile");
  assert.equal(config.chainId, "operator-chain-id");
  assert.equal(config.fullHost, "https://rpc.operator.example");
  assert.equal(config.apiUrl, "https://api.operator.example");
  assert.equal(config.contractAddress, "TConfigured");
  assert.equal(config.decimals, 6);
  assert.equal(config.feeLimit, 70000000);
  assert.equal(config.networkKind, "configured");
  assert.equal(getAvailableNetworkProfiles().length, 1);
}));

test("client-supplied network labels cannot switch the active Render network", () => withEnv(base, () => {
  assert.equal(getNetworkConfig("mainnet").network, "operator-network");
  assert.equal(getNetworkConfig("nile").fullHost, "https://rpc.operator.example");
}));

test("legacy network JSON and Mainnet/testnet switches do not filter the active profile", () => withEnv({
  ...base, TRON_NETWORKS_JSON: "{ignored legacy value",
  TRON_MAINNET_ENABLED: "false", TRON_TESTNET_ENABLED: "false"
}, () => {
  assert.equal(getNetworkConfig().network, "operator-network");
  assert.equal(getAvailableNetworkProfiles().length, 1);
}));

test("fails closed when the active network is disabled or required RPC/chain values are absent", () => {
  withEnv({...base, TRON_NETWORK_ENABLED:"false"}, () => assert.throws(() => getNetworkConfig(), /TRON_NETWORK_ENABLED/));
  withEnv({...base, TRON_RPC_URL:""}, () => assert.throws(() => getNetworkConfig(), /TRON_RPC_URL/));
  withEnv({...base, TRON_CHAIN_ID:""}, () => assert.throws(() => getNetworkConfig(), /TRON_CHAIN_ID/));
});

test("generic provider API key and header are used for configured RPC", () => withEnv({
  ...base, TRON_API_KEY:"provider-secret", TRON_API_KEY_HEADER:"X-Provider-Key"
}, () => {
  assert.deepEqual(getProviderHeaders("operator-network", "https://rpc.operator.example"), {"X-Provider-Key":"provider-secret"});
}));

test("normalizes an incorrectly named TronGrid API key header to its required header", () => withEnv({
  ...base, TRON_API_KEY:"provider-secret", TRON_API_KEY_HEADER:"X-Provider-Key"
}, () => {
  assert.deepEqual(
    getProviderHeaders("operator-network", "https://api.trongrid.io"),
    {"TRON-PRO-API-KEY":"provider-secret"}
  );
  assert.deepEqual(
    getProviderHeaders("operator-network", "https://nile.trongrid.io", "history"),
    {"TRON-PRO-API-KEY":"provider-secret"}
  );
}));

test("history and RPC share the primary Render API key and header", () => withEnv({
  ...base, TRON_API_URL:"https://api.trongrid.io",
  TRON_API_KEY:"shared-render-secret", TRON_API_KEY_HEADER:"TRON-PRO-API-KEY",
  TRON_HISTORY_API_KEY:"stale-history-secret", TRON_HISTORY_API_KEY_HEADER:"X-Old-History-Key"
}, () => {
  assert.deepEqual(getProviderHeaders("operator-network", "https://api.trongrid.io"), {"TRON-PRO-API-KEY":"shared-render-secret"});
}));


test("network-scoped history credentials and header override shared RPC credentials for history only", () => withEnv({
  ...base, TRON_NETWORK:"mainnet", TRON_API_URL:"https://api.trongrid.io",
  TRON_API_KEY:"shared-rpc-secret", TRON_API_KEY_HEADER:"X-RPC-Key",
  TRON_HISTORY_API_KEY:"generic-history-secret", TRON_HISTORY_API_KEY_HEADER:"X-Generic-History",
  TRON_HISTORY_API_KEY_MAINNET:"mainnet-history-secret",
  TRON_HISTORY_API_KEY_HEADER_MAINNET:"TRON-PRO-API-KEY"
}, () => {
  assert.deepEqual(
    getProviderHeaders("mainnet", "https://api.trongrid.io", "history"),
    {"TRON-PRO-API-KEY":"mainnet-history-secret"}
  );
  assert.deepEqual(
    getProviderHeaders("mainnet", "https://rpc.operator.example", "rpc"),
    {"X-RPC-Key":"shared-rpc-secret"}
  );
}));

test("provider diagnostics classify HTTP 405 as an incompatible endpoint method", () => {
  const diagnostic=getProviderFailureDiagnostic(
    {response:{status:405},code:"ERR_BAD_REQUEST"},
    "https://rpc.operator.example",
    "native_balance"
  );
  assert.equal(diagnostic.category,"provider_method_not_allowed");
  assert.equal(diagnostic.upstreamStatus,405);
});

test("write operations depend on the global Render write switch and their own action switch", () => withEnv({
  ...base, TRON_WRITES_ENABLED:"true", TRON_TRANSFER_ENABLED:"true",
  TRON_MAINNET_ENABLED:"false", TRON_TESTNET_ENABLED:"false"
}, () => {
  assert.doesNotThrow(() => assertNetworkWritesEnabled("transfer", "another-client-network"));
  assert.equal(networkFeatureEnabled("TRON_TRANSFER_ENABLED", "another-client-network", false), true);
}));

test("global write switch remains disabled unless explicitly enabled", () => withEnv({
  ...base, TRON_WRITES_ENABLED:"false", TRON_TRANSFER_ENABLED:"true"
}, () => assert.throws(() => assertNetworkWritesEnabled("transfer"), /TRON_WRITES_ENABLED/)));

test("token write capabilities require global permission, a fee limit, and the action switch", () => {
  assert.deepEqual(getTokenWriteReadiness({writesEnabled:false,feeLimitConfigured:true}), {
    enabled:false,reason:"Token writes are disabled by TRON_WRITES_ENABLED"
  });
  assert.deepEqual(getTokenWriteReadiness({writesEnabled:true,feeLimitConfigured:false}), {
    enabled:false,reason:"TRON_FEE_LIMIT must be configured in Render before preparing TRC-20 write transactions"
  });
  assert.deepEqual(getTokenWriteReadiness({writesEnabled:true,feeLimitConfigured:true,actionEnabled:false}), {
    enabled:false,reason:"This token action is disabled by its Render environment setting"
  });
  assert.deepEqual(getTokenWriteReadiness({writesEnabled:true,feeLimitConfigured:true,actionEnabled:true}), {
    enabled:true,reason:null
  });
});

test("maps each existing token write action to its independent Render switch", () => {
  assert.equal(getTokenActionFeatureFlag("transfer"), "TRON_TRANSFER_ENABLED");
  assert.equal(getTokenActionFeatureFlag("token-withdraw"), "TRON_TOKEN_WITHDRAW_ENABLED");
  assert.equal(getTokenActionFeatureFlag("transferFrom"), "TRON_TRANSFER_FROM_ENABLED");
  assert.equal(getTokenActionFeatureFlag("approve"), "TRON_APPROVE_ENABLED");
  assert.equal(getTokenActionFeatureFlag("mint"), "TRON_MINT_ENABLED");
  assert.equal(getTokenActionFeatureFlag("burn"), "TRON_BURN_ENABLED");
  assert.equal(getTokenActionFeatureFlag("unknown"), null);
});

test("existing token_dev build artifacts are loaded and merged into the runtime TRC-20 ABI without recompilation", () => {
  assert.equal(TOKEN_DEV_COMPILED_ARTIFACTS.FlashUSDT.contractName, "FlashUSDT");
  assert.equal(TOKEN_DEV_COMPILED_ARTIFACTS.TRC20.contractName, "TRC20");
  assert.equal(TOKEN_DEV_COMPILED_ARTIFACTS.ITRC20.contractName, "ITRC20");
  assert.equal(TOKEN_DEV_COMPILED_ARTIFACTS.TRC20Detailed.contractName, "TRC20Detailed");
  assert.ok(TOKEN_DEV_COMPILED_ARTIFACTS.FlashUSDT.bytecode.length > 2);
  const signatures = new Set(TOKEN_DEV_TRC20_ABI.map(entry =>
    `${entry.name}(${(entry.inputs || []).map(input => input.type).join(",")})`
  ));
  for (const signature of [
    "balanceOf(address)", "allowance(address,address)", "decimals()", "symbol()", "name()",
    "totalSupply()", "transfer(address,uint256)", "approve(address,uint256)",
    "transferFrom(address,address,uint256)", "mint(address,uint256)", "burn(uint256)",
    "owner()", "transferOwnership(address)"
  ]) {
    assert.ok(signatures.has(signature), `missing compiled TRC-20 artifact method: ${signature}`);
  }
  assert.ok(FLASHUSDT_ARTIFACT_ABI.some(entry => entry.name === "mint"));
});

test("standard TRC-20 fallback exposes required read and write methods", () => {
  const methods = new Set(STANDARD_TRC20_ABI.map(entry => entry.name));
  for (const method of ["balanceOf","allowance","decimals","symbol","name","totalSupply","transfer","approve","transferFrom","owner","mint","burn","transferOwnership"]) {
    assert.ok(methods.has(method), `missing standard TRC-20 method: ${method}`);
  }
});

test("receipt classifier confirms only SUCCESS and fails only explicit execution failures", () => {
  assert.equal(classifyConfirmedReceipt(" SUCCESS "), "confirmed");
  for (const result of ["REVERT","OUT_OF_ENERGY","TRANSFER_FAILED","CONTRACT_EXE_ERROR","FAILED"]) {
    assert.equal(classifyConfirmedReceipt(result), "failed");
  }
  for (const result of ["",null,undefined,"UNKNOWN","PENDING","NEW_PROVIDER_STATUS"]) {
    assert.equal(classifyConfirmedReceipt(result), "pending");
  }
});

test("provider diagnostics never expose raw provider errors or credentials", () => {
  const diagnostic = getProviderFailureDiagnostic(
    {response:{status:403},message:"secret provider body"},
    "https://rpc.example/path?api_key=secret",
    "balance"
  );
  assert.equal(diagnostic.category,"provider_authentication");
  assert.equal(diagnostic.providerHost,"rpc.example");
  assert.equal(diagnostic.upstreamStatus,403);
  assert.equal(JSON.stringify(diagnostic).includes("secret"),false);
});


test("custom-token discovery can bypass the write allowlist while transaction contract lookup remains restricted", async () => withEnvAsync({
  ...base,
  TRON_RPC_URL: "https://127.0.0.1:1",
  TRON_CONTRACT_ALLOWLIST_ENABLED: "true",
  TRON_ALLOWED_CONTRACT_ADDRESSES: ""
}, async () => {
  const customTokenAddress = "TPL66VK2gCXNCD7EJg9pgJRfqcRazjhUZY";
  await assert.rejects(
    getTokenContract(customTokenAddress),
    error => error.status === 403 && /allowlist/.test(error.message)
  );
  const discovered = await getTokenContract(customTokenAddress, null, { enforceAllowlist: false });
  assert.equal(discovered.contractAddress, customTokenAddress);
  assert.equal(typeof discovered.contract.balanceOf, "function");
}));


test("reads independent custom-token market quote settings from Render", () => withEnv({
  ...base,
  TRON_CUSTOM_TOKEN_PRICE_ENABLED:"true",
  TRON_CUSTOM_TOKEN_PRICE_SOURCE:"geckoterminal",
  TRON_CUSTOM_TOKEN_PRICE_NETWORK:"tron",
  TRON_CUSTOM_TOKEN_PRICE_API_URL:"https://api.geckoterminal.com/api/v2/simple/networks/{network}/token_price/{addresses}"
}, () => {
  const config=getNetworkConfig();
  assert.equal(config.customTokenPriceSource,"geckoterminal");
  assert.equal(config.customTokenPriceNetwork,"tron");
  assert.match(config.customTokenPriceApiUrl,/simple\/networks/);
  assert.equal(config.customTokenPriceEnabled,true);
}));


test("history cache is isolated by REST provider and API credentials", async () => {
  const oldFetch=globalThis.fetch;
  const observed=[];
  globalThis.fetch=async(url,options)=>{
    observed.push({url:String(url),key:options.headers["TRON-PRO-API-KEY"]});
    return {ok:true,status:200,headers:{get:name=>name==="content-type"?"application/json":null},text:async()=>JSON.stringify({data:[]})};
  };
  const address="TPL66VK2gCXNCD7EJg9pgJRfqcRazjhUZY";
  const common={...base,TRON_NETWORK:"nile",TRON_API_URL:"https://api.trongrid.io",TRON_API_KEY_HEADER:"TRON-PRO-API-KEY"};
  try {
    await withEnvAsync({...common,TRON_API_KEY:"history-key-one"},()=>getAccountHistory(address,7));
    await withEnvAsync({...common,TRON_API_KEY:"history-key-two"},()=>getAccountHistory(address,7));
    assert.equal(observed.length,4,"both native and TRC-20 endpoints must be fetched for each credential scope");
    assert.deepEqual([...new Set(observed.map(item=>item.key))],["history-key-one","history-key-two"]);
  } finally { globalThis.fetch=oldFetch; }
});

test("partial history responses are not cached, allowing the failed source to recover", async () => {
  const oldFetch=globalThis.fetch;
  let trc20Calls=0;
  globalThis.fetch=async(url)=>{
    const isTrc20=String(url).includes("/transactions/trc20");
    if(isTrc20) {
      trc20Calls++;
      if(trc20Calls===1) return {ok:false,status:401,headers:{get:name=>name==="content-type"?"application/json":null},text:async()=>"{}"};
    }
    return {ok:true,status:200,headers:{get:name=>name==="content-type"?"application/json":null},text:async()=>JSON.stringify({data:[]})};
  };
  const address="TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE";
  try {
    await withEnvAsync({...base,TRON_NETWORK:"nile",TRON_API_URL:"https://api.operator.example"},async()=>{
      const first=await getAccountHistory(address,9);
      assert.equal(first.warnings.length,1);
      const second=await getAccountHistory(address,9);
      assert.equal(second.warnings.length,0);
      assert.equal(trc20Calls,2);
    });
  } finally { globalThis.fetch=oldFetch; }
});

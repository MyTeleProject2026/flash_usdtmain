import test from "node:test";
import assert from "node:assert/strict";
import {
  getNetworkConfig, getAvailableNetworkProfiles, networkFeatureEnabled,
  getProviderHeaders, getReadOnlyTronWebCandidates, getAccountHistory, getAccountTokenHoldings, getTrc20TokenInfo, normalizeTronRpcBaseUrl, getTokenActionFeatureFlag, getTokenWriteReadiness, classifyConfirmedReceipt, getTokenContract,
  assertNetworkWritesEnabled, getProviderFailureDiagnostic, STANDARD_TRC20_ABI, FLASHUSDT_ARTIFACT_ABI, TOKEN_DEV_COMPILED_ARTIFACTS, TOKEN_DEV_TRC20_ABI, TOKEN_DEV_FLASHUSDT_SOURCE_PROFILE, TOKEN_DEV_FLASHUSDT_SOURCE_ABI, TOKEN_DEV_FLASHUSDT_ABI_SIGNATURES
} from "../src/server/services/tronService.js";

const keys = [
  "TRON_NETWORK","TRON_NETWORK_DISPLAY_NAME","TRON_NETWORK_ENABLED","TRON_CHAIN_ID",
  "TRON_RPC_URL","TRON_JSON_RPC_URL","SWIFTNODES_TRON_RPC_URL","TRON_API_URL","TRON_HISTORY_API_URL","TRON_API_KEY","TRON_API_KEY_HEADER",
  "TRON_HISTORY_API_KEY","TRON_HISTORY_API_KEY_HEADER","TRON_HISTORY_API_KEY_HEADER_MAINNET","TRON_HISTORY_API_KEY_MAINNET",
  "TRONGRID_API_KEY","TRON-PRO-API-KEY","TRON_CONTRACT_ADDRESS",
  "TRON_TOKEN_DECIMALS","TRON_FEE_LIMIT","TRON_WRITES_ENABLED",
  "TRON_TRANSFER_ENABLED","TRON_TRX_TRANSFER_ENABLED","TRON_ALLOWANCE_ENABLED",
  "TRON_MAINNET_ENABLED","TRON_TESTNET_ENABLED","TRON_MAINNET_ONLY_WRITES",
  "TRON_TESTNET_ONLY_WRITES","TRON_NETWORKS_JSON","TRON_CONTRACT_ALLOWLIST_ENABLED",
  "TRON_ALLOWED_CONTRACT_ADDRESSES","TRON_TOKENS_JSON"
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

test("normalizes TronGrid REST /v1 suffixes out of the TronWeb RPC base URL", () => {
  assert.equal(normalizeTronRpcBaseUrl("https://api.trongrid.io/v1/"), "https://api.trongrid.io");
  assert.equal(normalizeTronRpcBaseUrl("https://nile.trongrid.io/v1"), "https://nile.trongrid.io");
  assert.equal(normalizeTronRpcBaseUrl("https://api.shasta.trongrid.io/v1/"), "https://api.shasta.trongrid.io");
  assert.equal(normalizeTronRpcBaseUrl("https://rpc.swiftnodes.io/rpc/tron"), "https://rpc.swiftnodes.io/rpc/tron");
});

test("Oracle read-provider candidates use existing API, history, and RPC endpoints with their matching credentials", () => withEnv({
  ...base,
  TRON_API_URL: "https://read.provider.example/v1",
  TRON_API_KEY: "read-secret",
  TRON_API_KEY_HEADER: "X-Read-Key",
  TRON_HISTORY_API_URL: "https://history.provider.example/v1",
  TRON_HISTORY_API_KEY: "history-secret",
  TRON_HISTORY_API_KEY_HEADER: "X-History-Key"
}, () => {
  const providers = getReadOnlyTronWebCandidates();
  assert.deepEqual(providers.map(item => item.source), [
    "TRON_API_URL", "TRON_HISTORY_API_URL", "TRON_RPC_URL"
  ]);
  assert.deepEqual(providers.map(item => item.host), [
    "read.provider.example", "history.provider.example", "rpc.operator.example"
  ]);
  assert.ok(providers.every(item => item.tronWeb?.fullNode));
  assert.deepEqual(getProviderHeaders("operator-network", "https://read.provider.example/v1", "api"), { "X-Read-Key": "read-secret" });
  assert.deepEqual(getProviderHeaders("operator-network", "https://history.provider.example/v1", "history"), { "X-History-Key": "history-secret" });
}));

test("Oracle read-provider candidates include existing Render RPC aliases after profile endpoints", () => withEnv({
  ...base,
  TRON_JSON_RPC_URL: "https://json-rpc.provider.example/rpc",
  SWIFTNODES_TRON_RPC_URL: "https://rpc.swiftnodes.io/rpc/tron"
}, () => {
  const providers = getReadOnlyTronWebCandidates();
  assert.deepEqual(providers.map(item => item.source), [
    "TRON_RPC_URL", "TRON_JSON_RPC_URL", "SWIFTNODES_TRON_RPC_URL"
  ]);
  assert.deepEqual(providers.map(item => item.host), [
    "rpc.operator.example", "json-rpc.provider.example", "rpc.swiftnodes.io"
  ]);
}));

test("network config applies TronGrid RPC path normalization without changing REST API URLs", () => withEnv({
  ...base, TRON_RPC_URL: "https://api.trongrid.io/v1/",
  TRON_API_URL: "https://api.trongrid.io/v1"
}, () => {
  const config = getNetworkConfig();
  assert.equal(config.fullHost, "https://api.trongrid.io");
  assert.equal(config.apiUrl, "https://api.trongrid.io/v1");
}));

test("uses one generic Render profile for any network label", () => withEnv({
  ...base, TRON_NETWORK: "nile", TRON_API_URL: "https://api.operator.example",
  TRON_CONTRACT_ADDRESS: "TConfigured", TRON_TOKEN_DECIMALS: "6", TRON_FEE_LIMIT: "70000000"
}, () => {
  const config = getNetworkConfig();
  assert.equal(config.network, "nile");
  assert.equal(config.chainId, "operator-chain-id");
  assert.equal(config.fullHost, "https://rpc.operator.example");
  assert.equal(config.apiUrl, "https://api.operator.example");
  assert.equal(config.historyApiUrl, "https://api.operator.example");
  assert.equal(config.contractAddress, "TConfigured");
  assert.equal(config.decimals, 6);
  assert.equal(config.feeLimit, 70000000);
  assert.equal(config.networkKind, "configured");
  assert.equal(getAvailableNetworkProfiles().length, 1);
}));


test("uses a source-code default fee limit when TRON_FEE_LIMIT is absent", () => withEnv({
  ...base
}, () => {
  assert.equal(getNetworkConfig().feeLimit, 70000000);
}));

test("allows an explicit valid TRON_FEE_LIMIT override", () => withEnv({
  ...base, TRON_FEE_LIMIT: "55000000"
}, () => {
  assert.equal(getNetworkConfig().feeLimit, 55000000);
}));

test("rejects an invalid TRON_FEE_LIMIT override", () => withEnv({
  ...base, TRON_FEE_LIMIT: "-1"
}, () => {
  assert.throws(() => getNetworkConfig(), /TRON_FEE_LIMIT must be a positive safe integer/);
}));

test("dedicated history REST URL overrides the general API URL without changing RPC configuration", () => withEnv({
  ...base,
  TRON_API_URL: "https://shared-api.operator.example",
  TRON_HISTORY_API_URL: "https://history.operator.example/v1"
}, () => {
  const config = getNetworkConfig();
  assert.equal(config.apiUrl, "https://shared-api.operator.example");
  assert.equal(config.historyApiUrl, "https://history.operator.example/v1");
  assert.equal(config.fullHost, "https://rpc.operator.example");
}));

test("dedicated history REST URL rejects query-string credentials", () => withEnv({
  ...base, TRON_HISTORY_API_URL: "https://history.operator.example/v1?key=secret"
}, () => assert.throws(() => getNetworkConfig(), /Keep provider credentials out of TRON_HISTORY_API_URL/)));

test("client-supplied network labels cannot switch the active Render network", () => withEnv(base, () => {
  assert.equal(getNetworkConfig("mainnet").network, "operator-network");
  assert.equal(getNetworkConfig("nile").fullHost, "https://rpc.operator.example");
}));

test("malformed network profile JSON is rejected rather than silently ignored", () => withEnv({
  ...base, TRON_NETWORKS_JSON: "{ignored invalid value"
}, () => {
  assert.throws(() => getNetworkConfig(), /TRON_NETWORKS_JSON must contain a valid JSON array/);
}));

test("fails closed when the active network is disabled or required RPC/chain values are absent", () => {
  withEnv({...base, TRON_NETWORK_ENABLED:"false"}, () => assert.throws(() => getNetworkConfig(), /TRON_NETWORK_ENABLED/));
  withEnv({...base, TRON_RPC_URL:""}, () => assert.throws(() => getNetworkConfig(), /TRON_RPC_URL/));
  withEnv({...base, TRON_CHAIN_ID:""}, () => assert.throws(() => getNetworkConfig(), /TRON_CHAIN_ID/));
});

test("separate REST account provider uses history credentials and never leaks RPC credentials", () => withEnv({
  ...base,
  TRON_API_URL: "https://accounts.provider.example/v1",
  TRON_API_KEY: "rpc-secret",
  TRON_API_KEY_HEADER: "X-RPC-Key",
  TRON_HISTORY_API_KEY: "history-secret",
  TRON_HISTORY_API_KEY_HEADER: "TRON-PRO-API-KEY"
}, () => {
  assert.deepEqual(
    getProviderHeaders("operator-network", "https://accounts.provider.example/v1", "history"),
    { "TRON-PRO-API-KEY": "history-secret" }
  );
}));

test("TRC-20 REST read fallback uses generic API credentials on its own host", () => withEnv({
  ...base,
  TRON_RPC_URL: "https://rpc.swiftnodes.io/rpc/tron",
  TRON_API_URL: "https://api.read-provider.example/v1",
  TRON_API_KEY: "read-provider-secret",
  TRON_API_KEY_HEADER: "X-Read-Key",
  TRON_HISTORY_API_URL: "https://history.provider.example/v1",
  TRON_HISTORY_API_KEY: "history-only-secret",
  TRON_HISTORY_API_KEY_HEADER: "X-History-Key"
}, () => {
  assert.deepEqual(
    getProviderHeaders("operator-network", "https://api.read-provider.example/v1", "api"),
    { "X-Read-Key": "read-provider-secret" }
  );
  assert.deepEqual(
    getProviderHeaders("operator-network", "https://history.provider.example/v1", "history"),
    { "X-History-Key": "history-only-secret" }
  );
}));

test("generic provider API key and header are used for configured RPC", () => withEnv({
  ...base, TRON_API_KEY:"provider-secret", TRON_API_KEY_HEADER:"X-Provider-Key"
}, () => {
  assert.deepEqual(getProviderHeaders("operator-network", "https://rpc.operator.example"), {"X-Provider-Key":"provider-secret"});
}));

test("normalizes quoted provider header names and a trailing colon", () => withEnv({
  ...base, TRON_API_KEY:"provider-secret", TRON_API_KEY_HEADER:'"TRON-PRO-API-KEY":'
}, () => {
  assert.deepEqual(
    getProviderHeaders("operator-network", "https://rpc.operator.example"),
    {"TRON-PRO-API-KEY":"provider-secret"}
  );
}));

test("normalizes a pasted provider header line without using its value", () => withEnv({
  ...base, TRON_API_KEY:"provider-secret", TRON_API_KEY_HEADER:"TRON-PRO-API-KEY: accidental-inline-value"
}, () => {
  assert.deepEqual(
    getProviderHeaders("operator-network", "https://rpc.operator.example"),
    {"TRON-PRO-API-KEY":"provider-secret"}
  );
}));

test("normalizes an equals-form provider header setting", () => withEnv({
  ...base, TRON_API_KEY:"provider-secret", TRON_API_KEY_HEADER:"X-Provider-Key=ignored"
}, () => {
  assert.deepEqual(
    getProviderHeaders("operator-network", "https://rpc.operator.example"),
    {"X-Provider-Key":"provider-secret"}
  );
}));

test("accepts RFC-valid header field names containing token punctuation", () => withEnv({
  ...base, TRON_API_KEY:"provider-secret", TRON_API_KEY_HEADER:"X_PROVIDER.Key"
}, () => {
  assert.deepEqual(
    getProviderHeaders("operator-network", "https://rpc.operator.example"),
    {"X_PROVIDER.Key":"provider-secret"}
  );
}));

test("rejects multiple fields mistakenly placed in the header-name setting", () => withEnv({
  ...base, TRON_API_KEY:"provider-secret", TRON_API_KEY_HEADER:"TRON-PRO-API-KEY, X-OTHER"
}, () => {
  assert.throws(
    () => getProviderHeaders("operator-network", "https://rpc.operator.example"),
    /valid HTTP header name/
  );
}));

test("history and RPC share the primary Render API key and header on the same provider", () => withEnv({
  ...base, TRON_RPC_URL:"https://api.trongrid.io", TRON_API_URL:"https://api.trongrid.io",
  TRON_API_KEY:"shared-render-secret", TRON_API_KEY_HEADER:"TRON-PRO-API-KEY"
}, () => {
  assert.deepEqual(getProviderHeaders("operator-network", "https://api.trongrid.io"), {"TRON-PRO-API-KEY":"shared-render-secret"});
  assert.deepEqual(getProviderHeaders("operator-network", "https://api.trongrid.io", "history"), {"TRON-PRO-API-KEY":"shared-render-secret"});
}));


test("history endpoint on another provider uses dedicated history key and header", () => withEnv({
  ...base,
  TRON_RPC_URL:"https://rpc.swiftnodes.io/rpc/tron",
  TRON_API_KEY:"swift-rpc-secret",
  TRON_API_KEY_HEADER:"x-api-key",
  TRON_HISTORY_API_URL:"https://api.trongrid.io",
  TRON_HISTORY_API_KEY:"trongrid-history-secret",
  TRON_HISTORY_API_KEY_HEADER:"TRON-PRO-API-KEY"
}, () => {
  assert.deepEqual(
    getProviderHeaders("operator-network", "https://api.trongrid.io", "history"),
    {"TRON-PRO-API-KEY":"trongrid-history-secret"}
  );
  assert.deepEqual(
    getProviderHeaders("operator-network", "https://rpc.swiftnodes.io/rpc/tron", "rpc"),
    {"x-api-key":"swift-rpc-secret"}
  );
}));

test("history endpoint on another provider does not receive the RPC key or RPC header", () => withEnv({
  ...base,
  TRON_RPC_URL:"https://rpc.swiftnodes.io/rpc/tron",
  TRON_API_KEY:"swift-rpc-secret",
  TRON_API_KEY_HEADER:"x-api-key",
  TRON_HISTORY_API_URL:"https://api.trongrid.io"
}, () => {
  assert.deepEqual(
    getProviderHeaders("operator-network", "https://api.trongrid.io", "history"),
    {}
  );
}));

test("network-specific history credentials override generic credentials for the matching profile", () => withEnv({
  ...base, TRON_NETWORK:"mainnet", TRON_API_URL:"https://history.operator.example",
  TRON_API_KEY:"shared-rpc-secret", TRON_API_KEY_HEADER:"X-RPC-Key",
  TRON_HISTORY_API_KEY:"generic-history-secret", TRON_HISTORY_API_KEY_HEADER:"X-Generic-History",
  TRON_HISTORY_API_KEY_MAINNET:"ignored-legacy-secret",
  TRON_HISTORY_API_KEY_HEADER_MAINNET:"TRON-PRO-API-KEY"
}, () => {
  assert.deepEqual(
    getProviderHeaders("mainnet", "https://history.operator.example", "history"),
    {"TRON-PRO-API-KEY":"ignored-legacy-secret"}
  );
  assert.deepEqual(
    getProviderHeaders("mainnet", "https://rpc.operator.example", "rpc"),
    {"X-RPC-Key":"shared-rpc-secret"}
  );
}));

test("legacy provider-specific keys stay ignored while suffixed profile credentials are supported", () => withEnv({
  ...base, TRON_NETWORK:"mainnet",
  TRONGRID_API_KEY:"legacy-provider-secret",
  "TRON-PRO-API-KEY":"legacy-provider-secret",
  TRON_HISTORY_API_KEY_MAINNET:"legacy-history-secret",
  TRON_HISTORY_API_KEY_HEADER_MAINNET:"TRON-PRO-API-KEY"
}, () => {
  assert.deepEqual(getProviderHeaders("mainnet", "https://rpc.operator.example"), {});
  assert.deepEqual(getProviderHeaders("mainnet", "https://history.operator.example", "history"), {"TRON-PRO-API-KEY":"legacy-history-secret"});
}));

test("history endpoint missing returns an actionable 503 before cache-key construction", async () => withEnvAsync({
  ...base
}, async () => {
  await assert.rejects(
    getAccountHistory("TPL66VK2gCXNCD7EJg9pgJRfqcRazjhUZY", 10),
    error => error.status === 503 && /TRON_HISTORY_API_URL/.test(error.message)
  );
}));

test("history cache is isolated by provider endpoint and history credentials", async () => withEnvAsync({
  ...base,
  TRON_API_URL:"https://rpc.operator.example",
  TRON_HISTORY_API_URL:"https://history-one.operator.example",
  TRON_HISTORY_API_KEY:"history-key-one",
  TRON_HISTORY_API_KEY_HEADER:"X-History-Key"
}, async () => {
  const oldFetch=globalThis.fetch;
  let calls=0;
  globalThis.fetch=async()=>{calls++;return {
    ok:true,status:200,
    headers:{get:name=>String(name).toLowerCase()==="content-type"?"application/json":null},
    text:async()=>JSON.stringify({data:[]})
  };};
  try {
    const address="TPL66VK2gCXNCD7EJg9pgJRfqcRazjhUZY";
    await getAccountHistory(address,10);
    await getAccountHistory(address,10);
    assert.equal(calls,2,"identical provider configuration should use the cache");
    process.env.TRON_HISTORY_API_URL="https://history-two.operator.example";
    await getAccountHistory(address,10);
    assert.equal(calls,4,"a different history endpoint must not reuse the previous provider cache");
    process.env.TRON_HISTORY_API_KEY="history-key-two";
    await getAccountHistory(address,10);
    assert.equal(calls,6,"rotating the history credential must invalidate provider-scoped cached history");
  } finally {globalThis.fetch=oldFetch;}
}));

test("partial history results are not cached so a failed source can recover on refresh", async () => withEnvAsync({
  ...base,TRON_API_URL:"https://rpc.operator.example",
  TRON_HISTORY_API_URL:"https://history.operator.example"
},async()=>{
  const oldFetch=globalThis.fetch;
  let failTrc20=true;
  let trc20Calls=0;
  globalThis.fetch=async(url)=>{
    const isTrc20=String(url).includes("/trc20");
    if(isTrc20)trc20Calls++;
    return {
      ok:!(failTrc20&&isTrc20),
      status:failTrc20&&isTrc20?503:200,
      headers:{get:name=>String(name).toLowerCase()==="content-type"?"application/json":null},
      text:async()=>JSON.stringify({data:[]})
    };
  };
  try {
    const address="TPL66VK2gCXNCD7EJg9pgJRfqcRazjhUZY";
    const first=await getAccountHistory(address,11);
    assert.equal(first.warnings.length,1);
    failTrc20=false;
    const second=await getAccountHistory(address,11);
    assert.equal(second.warnings.length,0);
    assert.equal(trc20Calls,2,"the next refresh must retry the previously failed TRC-20 source");
  } finally {globalThis.fetch=oldFetch;}
}));

test("provider diagnostics inspect nested RPC and REST wrapper errors", () => {
  const diagnostic=getProviderFailureDiagnostic({
    message:"TRC-20 read failed",
    rpcCause:{message:"RPC wrapper",cause:{response:{status:429,headers:{"retry-after":"3"}},code:"ERR_BAD_REQUEST"}},
    fallbackCause:{message:"REST fallback unavailable",status:503}
  },"https://api.trongrid.io","trc20_balance");
  assert.equal(diagnostic.category,"provider_rate_limited");
  assert.equal(diagnostic.upstreamStatus,429);
  assert.equal(diagnostic.retryAfter,"3");
});

test("provider diagnostics classify nested network failures without exposing raw messages", () => {
  const diagnostic=getProviderFailureDiagnostic({
    message:"contract call failed",
    cause:{cause:{code:"ECONNRESET",message:"socket hang up"}}
  },"https://api.trongrid.io","trc20_balance");
  assert.equal(diagnostic.category,"provider_network_error");
  assert.match(diagnostic.summary,/could not establish a connection/);
  assert.equal(diagnostic.summary.includes("socket hang up"),false);
});

test("provider diagnostics classify HTTP 405 as an incompatible endpoint method", () => {
  const diagnostic=getProviderFailureDiagnostic(
    {response:{status:405},code:"ERR_BAD_REQUEST"},
    "https://rpc.operator.example",
    "native_balance"
  );
  assert.equal(diagnostic.category,"provider_method_not_allowed");
  assert.equal(diagnostic.upstreamStatus,405);
});

test("write operations depend on the matching action switch without a global master switch", () => withEnv({
  ...base, TRON_WRITES_ENABLED:"true", TRON_TRANSFER_ENABLED:"true",
  TRON_MAINNET_ENABLED:"false", TRON_TESTNET_ENABLED:"false"
}, () => {
  assert.doesNotThrow(() => assertNetworkWritesEnabled("transfer", "another-client-network"));
  assert.equal(networkFeatureEnabled("TRON_TRANSFER_ENABLED", "another-client-network", false), true);
}));

test("global write switch no longer blocks an explicitly enabled operation", () => withEnv({
  ...base, TRON_WRITES_ENABLED:"false", TRON_TRANSFER_ENABLED:"true"
}, () => assert.doesNotThrow(() => assertNetworkWritesEnabled("transfer"))));

test("token write capabilities require global permission, a fee limit, and the action switch", () => {
  assert.deepEqual(getTokenWriteReadiness({writesEnabled:false,feeLimitConfigured:true}), {
    enabled:false,reason:"No token write operation is enabled for this network profile"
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

test("current FlashUSDT source interface is used instead of stale checked-in ABI artifacts", () => {
  assert.equal(TOKEN_DEV_COMPILED_ARTIFACTS.FlashUSDT.contractName, "FlashUSDT");
  assert.equal(TOKEN_DEV_COMPILED_ARTIFACTS.TRC20.contractName, "TRC20");
  assert.equal(TOKEN_DEV_COMPILED_ARTIFACTS.ITRC20.contractName, "ITRC20");
  assert.equal(TOKEN_DEV_COMPILED_ARTIFACTS.TRC20Detailed.contractName, "TRC20Detailed");
  // The backend consumes these artifacts as ABI sources only. It must not
  // treat the checked-in bytecode as deployable contract output.
  assert.equal(TOKEN_DEV_FLASHUSDT_SOURCE_PROFILE.name, "MTP Test Dollar");
  assert.equal(TOKEN_DEV_FLASHUSDT_SOURCE_PROFILE.symbol, "TSTUSD");
  assert.equal(TOKEN_DEV_FLASHUSDT_SOURCE_PROFILE.decimals, 6);
  assert.equal(
    TOKEN_DEV_FLASHUSDT_SOURCE_ABI.filter(entry => entry.type === "function").length,
    STANDARD_TRC20_ABI.length
  );
  const signatures = new Set(TOKEN_DEV_FLASHUSDT_ABI_SIGNATURES);
  for (const signature of [
    "balanceOf(address)", "allowance(address,address)", "decimals()", "symbol()", "name()",
    "totalSupply()", "transfer(address,uint256)", "approve(address,uint256)",
    "transferFrom(address,address,uint256)", "mint(address,uint256)", "burn(uint256)",
    "owner()", "transferOwnership(address)"
  ]) {
    assert.ok(signatures.has(signature), `missing FlashUSDT source method: ${signature}`);
  }
  assert.ok(FLASHUSDT_ARTIFACT_ABI.some(entry => entry.name === "mint"));
  assert.ok(TOKEN_DEV_FLASHUSDT_SOURCE_ABI.some(entry => entry.name === "mint"));

  const sourceEvents = new Map(TOKEN_DEV_FLASHUSDT_SOURCE_ABI
    .filter(entry => entry.type === "event")
    .map(entry => [entry.name, entry]));
  const expectedEvents = {
    Transfer: [["from", "address", true], ["to", "address", true], ["value", "uint256", false]],
    Approval: [["tokenOwner", "address", true], ["spender", "address", true], ["value", "uint256", false]],
    OwnershipTransferred: [["previousOwner", "address", true], ["newOwner", "address", true]]
  };
  for (const [eventName, expectedInputs] of Object.entries(expectedEvents)) {
    const event = sourceEvents.get(eventName);
    assert.ok(event, `missing FlashUSDT source event: ${eventName}`);
    assert.equal(event.anonymous, false, `${eventName} must be a non-anonymous Solidity event`);
    assert.deepEqual(
      event.inputs.map(input => [input.name, input.type, input.indexed]),
      expectedInputs,
      `${eventName} ABI must match FlashUSDT.sol`
    );
  }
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


test("discovers every non-zero TRC-20 holding across TronGrid pagination", async () => withEnvAsync({
  ...base,
  TRON_HISTORY_API_URL:"https://history.operator.example/v1"
}, async () => {
  const oldFetch=globalThis.fetch;
  const requestedUrls=[];
  globalThis.fetch=async url=>{
    const value=String(url);
    requestedUrls.push(value);
    const secondPage=value.includes("fingerprint=next-page");
    const data=secondPage
      ?[{"TG3XXyExBkPp9nzdajDZsozEu4BkaSJozs":"9876543"}]
      :[
        {"TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t":"1234567"},
        {"TInvalidContractAddress":"999"},
        {"TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf":"0"}
      ];
    return {
      ok:true,status:200,
      headers:{get:name=>String(name).toLowerCase()==="content-type"?"application/json":null},
      text:async()=>JSON.stringify({data,meta:secondPage?{}:{fingerprint:"next-page"}})
    };
  };
  try {
    const address="TPL66VK2gCXNCD7EJg9pgJRfqcRazjhUZY";
    const result=await getAccountTokenHoldings(address);
    assert.equal(requestedUrls.length,2);
    assert.ok(requestedUrls[0].includes("https://history.operator.example/v1/accounts/"+address+"/trc20/balance?limit=200"));
    assert.ok(requestedUrls[1].includes("fingerprint=next-page"));
    assert.equal(result.pagesRead,2);
    assert.equal(result.tokens.length,2);
    assert.equal(result.tokens[0].contractAddress,"TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t");
    assert.equal(result.tokens[0].rawBalance,"1234567");
    assert.equal(result.tokens[1].contractAddress,"TG3XXyExBkPp9nzdajDZsozEu4BkaSJozs");
    assert.equal(result.tokens[1].rawBalance,"9876543");
  } finally {
    globalThis.fetch=oldFetch;
  }
}));


test("reads token decimals, symbol, and name from TronGrid metadata when RPC metadata is unavailable", async () => withEnvAsync({
  ...base,
  TRON_HISTORY_API_URL:"https://history.operator.example/v1"
}, async () => {
  const oldFetch=globalThis.fetch;
  globalThis.fetch=async url=>{
    assert.equal(String(url),"https://history.operator.example/v1/trc20/info?contract_list=TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t");
    return {
      ok:true,status:200,
      headers:{get:name=>String(name).toLowerCase()==="content-type"?"application/json":null},
      text:async()=>JSON.stringify({data:[{
        contract_address:"TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t",
        name:"Tether USD",symbol:"USDT",decimals:"6"
      }]})
    };
  };
  try {
    const result=await getTrc20TokenInfo(["TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t"]);
    const item=[...result.values()][0];
    assert.equal(item.name,"Tether USD");
    assert.equal(item.symbol,"USDT");
    assert.equal(item.decimals,6);
  } finally { globalThis.fetch=oldFetch; }
}));

test("falls back to account summary when the provider does not implement the TRC-20 balance index", async () => withEnvAsync({
  ...base,
  TRON_HISTORY_API_URL:"https://history.operator.example"
}, async () => {
  const oldFetch=globalThis.fetch;
  const requestedUrls=[];
  globalThis.fetch=async url=>{
    const value=String(url);
    requestedUrls.push(value);
    if(value.includes("/trc20/balance")) {
      return {
        ok:false,status:405,
        headers:{get:name=>String(name).toLowerCase()==="content-type"?"application/json":null},
        text:async()=>"{}"
      };
    }
    return {
      ok:true,status:200,
      headers:{get:name=>String(name).toLowerCase()==="content-type"?"application/json":null},
      text:async()=>JSON.stringify({data:[{trc20:[
        {"TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t":"1234567"},
        {"TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf":"0"}
      ]}]})
    };
  };
  try {
    const address="TPL66VK2gCXNCD7EJg9pgJRfqcRazjhUZY";
    const result=await getAccountTokenHoldings(address);
    assert.equal(requestedUrls.length,2);
    assert.ok(requestedUrls[1].endsWith("/v1/accounts/"+address));
    assert.equal(result.pagesRead,1);
    assert.equal(result.tokens.length,1);
    assert.equal(result.tokens[0].rawBalance,"1234567");
  } finally {
    globalThis.fetch=oldFetch;
  }
}));

test("history API header from the selected TRON_NETWORKS_JSON profile is honored", () => withEnv({
  TRON_NETWORK: "profile-mainnet",
  TRON_NETWORKS_JSON: JSON.stringify([{
    network: "profile-mainnet",
    enabled: true,
    chainId: "0x2b6653dc",
    rpcUrl: "https://rpc.swiftnodes.io/rpc/tron",
    historyApiUrl: "https://history.provider.example/v1",
    historyApiKeyHeader: "X-Profile-History-Key"
  }]),
  TRON_HISTORY_API_KEY: "profile-history-secret"
}, () => {
  assert.deepEqual(
    getProviderHeaders("profile-mainnet", "https://history.provider.example/v1", "history"),
    { "X-Profile-History-Key": "profile-history-secret" }
  );
}));

test("rejects SwiftNodes RPC endpoint as an indexed account-history provider", async () => withEnvAsync({
  ...base,
  TRON_HISTORY_API_URL: "https://rpc.swiftnodes.io/rpc/tron"
}, async () => {
  const oldFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => { called = true; throw new Error("must not call RPC host as history REST"); };
  try {
    await assert.rejects(
      getAccountHistory("TPL66VK2gCXNCD7EJg9pgJRfqcRazjhUZY", 10),
      error => error.status === 503 && /SwiftNodes provides TRON RPC, not the TronGrid-compatible/.test(error.message)
    );
    assert.equal(called, false);
  } finally { globalThis.fetch = oldFetch; }
}));


test("coalesces concurrent identical TRON history requests", async () => withEnvAsync({
  ...base, TRON_HISTORY_API_URL: "https://history-coalesce.operator.example/v1"
}, async () => {
  const oldFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    await new Promise(resolve => setTimeout(resolve, 20));
    return {
      ok: true, status: 200,
      headers: { get: name => String(name).toLowerCase() === "content-type" ? "application/json" : null },
      text: async () => JSON.stringify({ data: [] })
    };
  };
  try {
    const address = "TPL66VK2gCXNCD7EJg9pgJRfqcRazjhUZY";
    const [first, second] = await Promise.all([
      getAccountHistory(address, 17), getAccountHistory(address, 17)
    ]);
    assert.deepEqual(first, second);
    assert.equal(calls, 2, "one native and one TRC-20 request should serve both callers");
  } finally { globalThis.fetch = oldFetch; }
}));

test("cools down repeated TRC-20 holdings HTTP 429 responses", async () => withEnvAsync({
  ...base, TRON_HISTORY_API_URL: "https://history-holdings-429.operator.example/v1"
}, async () => {
  const oldFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return {
      ok: false, status: 429,
      headers: { get: name => {
        const key = String(name).toLowerCase();
        return key === "content-type" ? "application/json" : key === "retry-after" ? "4" : null;
      }},
      text: async () => "{}"
    };
  };
  try {
    const address = "TPL66VK2gCXNCD7EJg9pgJRfqcRazjhUZY";
    await assert.rejects(getAccountTokenHoldings(address), error => error.status === 429);
    await assert.rejects(getAccountTokenHoldings(address), error => error.status === 429);
    assert.equal(calls, 1, "a second refresh during Retry-After must not hit the provider");
  } finally { globalThis.fetch = oldFetch; }
}));

test("does not cool down holdings authentication failures", async () => withEnvAsync({
  ...base, TRON_HISTORY_API_URL: "https://history-auth-401.operator.example/v1"
}, async () => {
  const oldFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return {
      ok: false, status: 401,
      headers: { get: name => String(name).toLowerCase() === "content-type" ? "application/json" : null },
      text: async () => "{}"
    };
  };
  try {
    const address = "TPL66VK2gCXNCD7EJg9pgJRfqcRazjhUZY";
    await assert.rejects(getAccountTokenHoldings(address), error => error.status === 401);
    await assert.rejects(getAccountTokenHoldings(address), error => error.status === 401);
    assert.equal(calls, 2, "authentication errors must remain immediately diagnosable");
  } finally { globalThis.fetch = oldFetch; }
}));

test("cools down fully failed transaction history reads while preserving 429", async () => withEnvAsync({
  ...base, TRON_HISTORY_API_URL: "https://history-history-429.operator.example/v1"
}, async () => {
  const oldFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return {
      ok: false, status: 429,
      headers: { get: name => {
        const key = String(name).toLowerCase();
        return key === "content-type" ? "application/json" : key === "retry-after" ? "4" : null;
      }},
      text: async () => "{}"
    };
  };
  try {
    const address = "TPL66VK2gCXNCD7EJg9pgJRfqcRazjhUZY";
    await assert.rejects(getAccountHistory(address, 19), error => error.status === 429 && error.retryAfter === "4");
    await assert.rejects(getAccountHistory(address, 19), error => error.status === 429);
    assert.equal(calls, 2, "native and TRC-20 provider calls should not repeat during cooldown");
  } finally { globalThis.fetch = oldFetch; }
}));


test("coalesces concurrent TRC-20 metadata reads for the same contract batch", async () => withEnvAsync({
  ...base, TRON_HISTORY_API_URL: "https://metadata-coalesce.operator.example/v1"
}, async () => {
  const oldFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    await new Promise(resolve => setTimeout(resolve, 20));
    return {
      ok: true, status: 200,
      headers: { get: name => String(name).toLowerCase() === "content-type" ? "application/json" : null },
      text: async () => JSON.stringify({ data: [] })
    };
  };
  try {
    const contract = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
    await Promise.all([getTrc20TokenInfo([contract]), getTrc20TokenInfo([contract])]);
    assert.equal(calls, 1);
  } finally { globalThis.fetch = oldFetch; }
}));

test("cools down TRC-20 metadata provider HTTP 429 responses", async () => withEnvAsync({
  ...base, TRON_HISTORY_API_URL: "https://metadata-429.operator.example/v1"
}, async () => {
  const oldFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return {
      ok: false, status: 429,
      headers: { get: name => {
        const key = String(name).toLowerCase();
        return key === "content-type" ? "application/json" : key === "retry-after" ? "3" : null;
      }},
      text: async () => "{}"
    };
  };
  try {
    const contract = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
    await assert.rejects(getTrc20TokenInfo([contract]), error => error.status === 429);
    await assert.rejects(getTrc20TokenInfo([contract]), error => error.status === 429);
    assert.equal(calls, 1);
  } finally { globalThis.fetch = oldFetch; }
}));

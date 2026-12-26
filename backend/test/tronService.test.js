import test from "node:test";
import assert from "node:assert/strict";
import { getNetworkConfig, getAvailableNetworkProfiles, networkFeatureEnabled, getProviderHeaders, getTokenActionFeatureFlag, classifyConfirmedReceipt, assertBalanceWriteEnabled, assertNetworkWritesEnabled, buildUnsignedTokenTransaction, getAccountHistory, STANDARD_TRC20_ABI } from "../src/server/services/tronService.js";

const keys = [
  "TRON_NETWORK","TRON_NETWORK_ENABLED","TRON_HISTORY_API_KEY","TRON_HISTORY_API_KEY_HEADER","TRON_MAINNET_ENABLED","TRON_TESTNET_ENABLED","TRON_TESTNET_ONLY_WRITES","TRON_MAINNET_ONLY_WRITES","TRON_RPC_URL","TRON_API_URL",
  "TRON_CONTRACT_ADDRESS","TRON_TOKEN_DECIMALS","TRON_FEE_LIMIT","TRON_CHAIN_ID","TRON_TRANSFER_ENABLED",
  "TRON_WRITES_ENABLED","TRON_BALANCE_WRITE_ENABLED","TRON_NATIVE_BALANCE_WRITE_ENABLED",
  "TRON_CONTRACT_ALLOWLIST_ENABLED","TRON_NETWORKS_JSON","TRON_WRITES_ENABLED_PROFILE_A","TRON_WRITES_ENABLED_PROFILE_B","TRON_API_KEY","TRON_API_KEY_HEADER","TRON_API_KEY_ENV","TRON-PRO-API-KEY","TRONGRID_API_KEY","PROFILE_B_PROVIDER_KEY"
];

function withEnvironment(values, run) {
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  for (const key of keys) delete process.env[key];
  Object.assign(process.env, values);
  try { run(); }
  finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
}

test("network configuration uses only operator-provided endpoints and identifiers", () => {
  withEnvironment({
    TRON_NETWORK: "operator-network",
    TRON_NETWORK_ENABLED: "true",
    TRON_RPC_URL: "https://rpc.operator.invalid/custom/path",
    TRON_API_URL: "https://api.operator.invalid/rest",
    TRON_CONTRACT_ADDRESS: "TConfiguredContract",
    TRON_TOKEN_DECIMALS: "8",
    TRON_CHAIN_ID: "operator-chain"
  }, () => {
    const config = getNetworkConfig();
    assert.equal(config.network, "operator-network");
    assert.equal(config.fullHost, "https://rpc.operator.invalid/custom/path");
    assert.equal(config.apiUrl, "https://api.operator.invalid/rest");
    assert.equal(config.contractAddress, "TConfiguredContract");
    assert.equal(config.decimals, 8);
    assert.equal(config.feeLimit, null);
    assert.equal(config.chainId, "operator-chain");
  });
});

test("operator can select any enabled profile without changing the Render default", () => {
  withEnvironment({
    TRON_NETWORK: "profile-a",
    TRON_NETWORK_ENABLED: "true",
    TRON_NETWORKS_JSON: JSON.stringify([
      { network: "profile-a", chainId: "chain-a", rpcUrl: "https://rpc-a.example", apiUrl: "https://api-a.example", enabled: true },
      { network: "profile-b", chainId: "chain-b", rpcUrl: "https://rpc-b.example", apiUrl: "https://api-b.example", enabled: true, apiKeyEnv: "PROFILE_B_PROVIDER_KEY", apiKeyHeader: "X-Profile-Key", decimals: 18 }
    ]),
    PROFILE_B_PROVIDER_KEY: "profile-b-secret"
  }, () => {
    const config = getNetworkConfig("profile-b");
    assert.equal(config.network, "profile-b");
    assert.equal(config.chainId, "chain-b");
    assert.equal(config.fullHost, "https://rpc-b.example");
    assert.equal(config.apiUrl, "https://api-b.example");
    assert.equal(config.decimals, 18);
    assert.deepEqual(getProviderHeaders("profile-b"), { "X-Profile-Key": "profile-b-secret" });
    assert.equal(process.env.TRON_NETWORK, "profile-a");
  });
});

test("disabled and unconfigured profiles cannot be selected by a client", () => {
  withEnvironment({
    TRON_NETWORK: "profile-a",
    TRON_NETWORK_ENABLED: "true",
    TRON_NETWORKS_JSON: JSON.stringify([
      { network: "profile-a", chainId: "chain-a", rpcUrl: "https://rpc-a.example", enabled: true },
      { network: "profile-b", chainId: "chain-b", rpcUrl: "https://rpc-b.example", enabled: false }
    ])
  }, () => {
    assert.throws(() => getNetworkConfig("profile-b"), error => error.status === 403);
    assert.throws(() => getNetworkConfig("not-configured"), /does not match any profile/);
    assert.deepEqual(getAvailableNetworkProfiles().map(item => [item.network,item.enabled]), [["profile-a",true],["profile-b",false]]);
  });
});


test("network configuration does not invent token decimals or a transaction fee limit", () => {
  withEnvironment({
    TRON_NETWORK: "operator-network",
    TRON_NETWORK_ENABLED: "true",
    TRON_RPC_URL: "https://rpc.operator.invalid",
    TRON_CHAIN_ID: "operator-chain"
  }, () => {
    const config = getNetworkConfig();
    assert.equal(config.decimals, null);
    assert.equal(config.feeLimit, null);
  });
});

test("network configuration accepts only an explicitly configured positive fee limit", () => {
  withEnvironment({
    TRON_NETWORK: "operator-network",
    TRON_NETWORK_ENABLED: "true",
    TRON_RPC_URL: "https://rpc.operator.invalid",
    TRON_CHAIN_ID: "operator-chain",
    TRON_FEE_LIMIT: "150000000"
  }, () => assert.equal(getNetworkConfig().feeLimit, 150000000));
  withEnvironment({
    TRON_NETWORK: "operator-network",
    TRON_NETWORK_ENABLED: "true",
    TRON_RPC_URL: "https://rpc.operator.invalid",
    TRON_CHAIN_ID: "operator-chain",
    TRON_FEE_LIMIT: "not-a-number"
  }, () => assert.throws(() => getNetworkConfig(), /TRON_FEE_LIMIT must be a positive safe integer/));
});

test("TRC-20 write preparation fails closed when no fee limit is configured", async () => {
  let preparation;
  withEnvironment({
    TRON_NETWORK: "operator-network",
    TRON_NETWORK_ENABLED: "true",
    TRON_RPC_URL: "https://rpc.operator.invalid",
    TRON_CHAIN_ID: "operator-chain",
    TRON_WRITES_ENABLED: "true",
    TRON_BALANCE_WRITE_ENABLED: "true",
    TRON_TRANSFER_ENABLED: "true"
  }, () => {
    preparation = buildUnsignedTokenTransaction({
      action: "transfer",
      signerAddress: "TConfiguredSigner",
      ownerAddress: "TConfiguredSigner",
      recipientAddress: "TConfiguredRecipient",
      amountRaw: "1",
      network: "operator-network"
    });
  });
  await assert.rejects(
    preparation,
    error => error.status === 503 && /TRON_FEE_LIMIT/.test(error.message)
  );
});

test("network access is disabled unless explicitly enabled", () => {
  withEnvironment({
    TRON_NETWORK: "operator-network",
    TRON_RPC_URL: "https://rpc.operator.invalid",
    TRON_CHAIN_ID: "operator-chain"
  }, () => assert.throws(() => getNetworkConfig(), /TRON_NETWORK_ENABLED/));
});

test("network configuration requires an operator-provided RPC endpoint", () => {
  withEnvironment({
    TRON_NETWORK: "operator-network",
    TRON_NETWORK_ENABLED: "true",
    TRON_CHAIN_ID: "operator-chain"
  }, () => assert.throws(() => getNetworkConfig(), /TRON_RPC_URL/));
});

test("network configuration rejects invalid and non-HTTPS RPC endpoints", () => {
  withEnvironment({
    TRON_NETWORK: "operator-network",
    TRON_NETWORK_ENABLED: "true",
    TRON_RPC_URL: "not-a-url",
    TRON_CHAIN_ID: "operator-chain"
  }, () => assert.throws(() => getNetworkConfig(), /valid HTTPS URL/));
  withEnvironment({
    TRON_NETWORK: "operator-network",
    TRON_NETWORK_ENABLED: "true",
    TRON_RPC_URL: "http://rpc.operator.invalid",
    TRON_CHAIN_ID: "operator-chain"
  }, () => assert.throws(() => getNetworkConfig(), /must use HTTPS/));
});

test("network configuration requires an operator-provided chain identifier", () => {
  withEnvironment({
    TRON_NETWORK: "operator-network",
    TRON_NETWORK_ENABLED: "true",
    TRON_RPC_URL: "https://rpc.operator.invalid"
  }, () => assert.throws(() => getNetworkConfig(), /TRON_CHAIN_ID/));
});

test("token balance writes require the Render master switch", () => {
  withEnvironment({}, () => assert.throws(() => assertBalanceWriteEnabled("transfer"), /TRON_BALANCE_WRITE_ENABLED/));
  withEnvironment({ TRON_BALANCE_WRITE_ENABLED: "false" }, () => assert.throws(() => assertBalanceWriteEnabled("mint"), /TRON_BALANCE_WRITE_ENABLED/));
  withEnvironment({ TRON_BALANCE_WRITE_ENABLED: "true" }, () => assert.doesNotThrow(() => assertBalanceWriteEnabled("transferFrom")));
});

test("native balance writes require their independent Render master switch", () => {
  withEnvironment({}, () => assert.throws(() => assertBalanceWriteEnabled("trx-transfer"), /TRON_NATIVE_BALANCE_WRITE_ENABLED/));
  withEnvironment({ TRON_NATIVE_BALANCE_WRITE_ENABLED: "false" }, () => assert.throws(() => assertBalanceWriteEnabled("trx-transfer"), /TRON_NATIVE_BALANCE_WRITE_ENABLED/));
  withEnvironment({ TRON_NATIVE_BALANCE_WRITE_ENABLED: "true" }, () => assert.doesNotThrow(() => assertBalanceWriteEnabled("trx-transfer")));
});

test("all write operations obey the generic Render write switch", () => {
  const env = { TRON_NETWORK: "operator-network", TRON_NETWORK_ENABLED: "true", TRON_RPC_URL: "https://rpc.operator.invalid", TRON_CHAIN_ID: "operator-chain" };
  withEnvironment(env, () => assert.throws(() => assertNetworkWritesEnabled("mint"), /TRON_WRITES_ENABLED/));
  withEnvironment({ ...env, TRON_WRITES_ENABLED: "true" }, () => assert.doesNotThrow(() => assertNetworkWritesEnabled("mint")));
});


test("testnet-only and mainnet-only write restrictions are enforced from Render",()=>{
  const mainnet={TRON_NETWORK:"mainnet",TRON_NETWORK_ENABLED:"true",TRON_MAINNET_ENABLED:"true",TRON_RPC_URL:"https://rpc.mainnet.example",TRON_CHAIN_ID:"mainnet",TRON_WRITES_ENABLED:"true",TRON_BALANCE_WRITE_ENABLED:"true",TRON_TESTNET_ONLY_WRITES:"true"};
  withEnvironment(mainnet,()=>assert.throws(()=>assertNetworkWritesEnabled("transfer"),/restricted to testnet/));
  const nile={TRON_NETWORK:"nile",TRON_NETWORK_ENABLED:"true",TRON_TESTNET_ENABLED:"true",TRON_TESTNET_RPC_URL:"https://rpc.nile.example",TRON_CHAIN_ID:"nile",TRON_WRITES_ENABLED:"true",TRON_BALANCE_WRITE_ENABLED:"true",TRON_TESTNET_ONLY_WRITES:"true"};
  withEnvironment(nile,()=>assert.doesNotThrow(()=>assertNetworkWritesEnabled("transfer")));
  withEnvironment({...nile,TRON_TESTNET_ONLY_WRITES:"false",TRON_MAINNET_ONLY_WRITES:"true"},()=>assert.throws(()=>assertNetworkWritesEnabled("transfer"),/restricted to mainnet/));
  withEnvironment({...nile,TRON_TESTNET_ONLY_WRITES:"true",TRON_MAINNET_ONLY_WRITES:"true"},()=>assert.throws(()=>assertNetworkWritesEnabled("transfer"),/Conflicting Render write restrictions/));
});
test("maps each token operation to its independent Render feature flag", () => {
  assert.equal(getTokenActionFeatureFlag("transfer"), "TRON_TRANSFER_ENABLED");
  assert.equal(getTokenActionFeatureFlag("token-withdraw"), "TRON_TOKEN_WITHDRAW_ENABLED");
  assert.equal(getTokenActionFeatureFlag("mint"), "TRON_MINT_ENABLED");
  assert.equal(getTokenActionFeatureFlag("burn"), "TRON_BURN_ENABLED");
  assert.equal(getTokenActionFeatureFlag("approve"), "TRON_APPROVE_ENABLED");
  assert.equal(getTokenActionFeatureFlag("transferFrom"), "TRON_TRANSFER_FROM_ENABLED");
  assert.equal(getTokenActionFeatureFlag("unknown"), null);
});

test("solidified receipt classifier confirms only SUCCESS", () => {
  assert.equal(classifyConfirmedReceipt("SUCCESS"), "confirmed");
  assert.equal(classifyConfirmedReceipt("success"), "confirmed");
});

test("solidified receipt classifier fails only known explicit execution failures", () => {
  for (const result of ["REVERT", "OUT_OF_ENERGY", "TRANSFER_FAILED", "CONTRACT_EXE_ERROR", "FAILED"]) {
    assert.equal(classifyConfirmedReceipt(result), "failed", result);
  }
});

test("all documented execution failure receipts remain failures", () => {
  const failures = [
    "REVERT", "BAD_JUMP_DESTINATION", "OUT_OF_MEMORY", "PRECOMPILED_CONTRACT",
    "STACK_TOO_SMALL", "STACK_TOO_LARGE", "ILLEGAL_OPERATION", "OUT_OF_ENERGY",
    "OUT_OF_TIME", "JVM_STACK_OVER_FLOW", "TRANSFER_FAILED",
    "CONTRACT_VALIDATE_ERROR", "CONTRACT_EXE_ERROR", "BANDWIDTH_ERROR",
    "DUP_TRANSACTION_ERROR", "TAPOS_ERROR", "TOO_BIG_TRANSACTION_ERROR",
    "TRANSACTION_EXPIRATION_ERROR", "SERVER_BUSY", "OTHER_ERROR", "FAILED"
  ];
  for (const result of failures) assert.equal(classifyConfirmedReceipt(result), "failed", result);
});

test("receipt classification trims whitespace and normalizes case", () => {
  assert.equal(classifyConfirmedReceipt("  success  "), "confirmed");
  assert.equal(classifyConfirmedReceipt("  out_of_energy "), "failed");
});

test("unknown or absent receipt values remain pending", () => {
  for (const result of ["", null, undefined, "UNKNOWN", "PENDING", "PROVIDER_MAINTENANCE", "SOMETHING_NEW"]) {
    assert.equal(classifyConfirmedReceipt(result), "pending", String(result));
  }
});

test("standard TRC-20 ABI exposes balance, allowance, metadata and write methods", () => {
  const methods = new Set(STANDARD_TRC20_ABI.map(entry => entry.name));
  for (const method of ["balanceOf", "allowance", "decimals", "symbol", "name", "totalSupply", "transfer", "approve", "transferFrom"]) {
    assert.ok(methods.has(method), `missing standard TRC-20 method: ${method}`);
  }
});

test("provider auth header is optional when no API key is configured", () => {
  withEnvironment({}, () => assert.deepEqual(getProviderHeaders(), {}));
});

test("provider auth header defaults compatibly when an API key exists", () => {
  withEnvironment({ TRON_API_KEY: "operator-key" }, () => {
    assert.deepEqual(getProviderHeaders(), { "TRON-PRO-API-KEY": "operator-key" });
  });
});

test("provider auth header name remains operator-configurable", () => {
  withEnvironment({ TRON_API_KEY: "operator-key", TRON_API_KEY_HEADER: "X-Provider-Key" }, () => {
    assert.deepEqual(getProviderHeaders(), { "X-Provider-Key": "operator-key" });
  });
});

test("provider auth supports legacy key environment names", () => {
  withEnvironment({ "TRON-PRO-API-KEY": "legacy-key" }, () => {
    assert.deepEqual(getProviderHeaders(), { "TRON-PRO-API-KEY": "legacy-key" });
  });
});

test("provider auth rejects invalid configured header names", () => {
  withEnvironment({ TRON_API_KEY: "operator-key", TRON_API_KEY_HEADER: "bad header" }, () => {
    assert.throws(() => getProviderHeaders(), /valid HTTP header name/);
  });
});


test("history preserves HTTP 429 and Retry-After when both provider endpoints are throttled", async () => {
  const envKeys = ["TRON_NETWORK","TRON_NETWORK_ENABLED","TRON_NETWORKS_JSON","TRON_RPC_URL","TRON_API_URL","TRON_CHAIN_ID","TRON_API_KEY","TRON_API_KEY_HEADER"];
  const previousEnv = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));
  const previousFetch = globalThis.fetch;
  for (const key of envKeys) delete process.env[key];
  Object.assign(process.env, {
    TRON_NETWORK: "operator-network",
    TRON_NETWORK_ENABLED: "true",
    TRON_RPC_URL: "https://rpc.operator.example",
    TRON_API_URL: "https://api.operator.example",
    TRON_CHAIN_ID: "operator-chain",
    TRON_API_KEY: "provider-key"
  });
  globalThis.fetch = async () => new Response(JSON.stringify({ Error: "rate limit exceeded" }), {
    status: 429,
    headers: { "content-type": "application/json", "retry-after": "4" }
  });
  try {
    await assert.rejects(
      getAccountHistory("T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb", 10),
      error => error.status === 429 && error.retryAfter === "4"
    );
  } finally {
    globalThis.fetch = previousFetch;
    for (const key of envKeys) {
      if (previousEnv[key] === undefined) delete process.env[key];
      else process.env[key] = previousEnv[key];
    }
  }
});


test("Render permission switches override and cannot be granted by profile JSON", () => {
  withEnvironment({
    TRON_NETWORK: "profile-a",
    TRON_NETWORK_ENABLED: "true",
    TRON_CONTRACT_ALLOWLIST_ENABLED: "true",
    TRON_WRITES_ENABLED: "false",
    TRON_NETWORKS_JSON: JSON.stringify([
      { network: "profile-a", chainId: "chain-a", rpcUrl: "https://rpc-a.example", enabled: true,
        permissions: { TRON_CONTRACT_ALLOWLIST_ENABLED: false, TRON_WRITES_ENABLED: true, TRON_TRANSFER_ENABLED: true } },
      { network: "profile-b", chainId: "chain-b", rpcUrl: "https://rpc-b.example", enabled: true,
        permissions: { TRON_CONTRACT_ALLOWLIST_ENABLED: true, TRON_WRITES_ENABLED: false, TRON_TRANSFER_ENABLED: false } }
    ])
  }, () => {
    assert.equal(networkFeatureEnabled("TRON_CONTRACT_ALLOWLIST_ENABLED", "profile-a", true), true);
    assert.equal(networkFeatureEnabled("TRON_CONTRACT_ALLOWLIST_ENABLED", "profile-b", true), true);
    assert.equal(networkFeatureEnabled("TRON_WRITES_ENABLED", "profile-a", false), false);
    assert.equal(networkFeatureEnabled("TRON_WRITES_ENABLED", "profile-b", false), false);
    assert.equal(networkFeatureEnabled("TRON_TRANSFER_ENABLED", "profile-a", false), false);
    assert.equal(networkFeatureEnabled("TRON_TRANSFER_ENABLED", "profile-b", false), false);
  });
  withEnvironment({
    TRON_NETWORK: "profile-a",
    TRON_NETWORK_ENABLED: "true",
    TRON_NETWORKS_JSON: JSON.stringify([
      { network: "profile-a", chainId: "chain-a", rpcUrl: "https://rpc-a.example", enabled: true },
      { network: "profile-b", chainId: "chain-b", rpcUrl: "https://rpc-b.example", enabled: true }
    ]),
    TRON_WRITES_ENABLED: "false",
    TRON_WRITES_ENABLED_PROFILE_A: "true",
    TRON_WRITES_ENABLED_PROFILE_B: "false"
  }, () => {
    assert.equal(networkFeatureEnabled("TRON_WRITES_ENABLED", "profile-a", false), true);
    assert.equal(networkFeatureEnabled("TRON_WRITES_ENABLED", "profile-b", false), false);
  });
});


test("provider failure diagnostics classify upstream errors without exposing raw messages", async () => {
  const { getProviderFailureDiagnostic } = await import("../src/server/services/tronService.js");
  const auth = getProviderFailureDiagnostic({ response: { status: 403 }, message: "secret-bearing provider response" }, "https://rpc.example/v1?api_key=hidden", "trc20_balance");
  assert.equal(auth.category, "provider_authentication");
  assert.equal(auth.providerHost, "rpc.example");
  assert.equal(auth.upstreamStatus, 403);
  assert.equal(auth.operation, "trc20_balance");
  assert.equal(JSON.stringify(auth).includes("secret-bearing"), false);
  assert.equal(JSON.stringify(auth).includes("hidden"), false);
  const limited = getProviderFailureDiagnostic({ response: { status: 429, headers: { "retry-after": "30" } } }, "https://api.example", "history");
  assert.equal(limited.category, "provider_rate_limited");
  assert.equal(limited.retryAfter, "30");
  const timeout = getProviderFailureDiagnostic({ code: "ETIMEDOUT" }, "https://rpc.example", "native_balance");
  assert.equal(timeout.category, "provider_timeout");
});


test("TRON Grid history credentials require the provider's documented header name", () => {
  withEnvironment({
    TRON_NETWORK: "mainnet",
    TRON_NETWORK_ENABLED: "true",
    TRON_MAINNET_ENABLED: "true",
    TRON_RPC_URL: "https://rpc.example",
    TRON_API_URL: "https://api.trongrid.io",
    TRON_CHAIN_ID: "mainnet",
    TRON_HISTORY_API_KEY: "test-history-key",
    TRON_HISTORY_API_KEY_HEADER: "not-a-header-name-but-looks-like-a-key"
  }, () => {
    assert.throws(
      () => getProviderHeaders("mainnet", "https://api.trongrid.io"),
      error => error.status === 503 && /TRON-PRO-API-KEY/.test(error.message)
    );
  });
  withEnvironment({
    TRON_NETWORK: "mainnet",
    TRON_NETWORK_ENABLED: "true",
    TRON_MAINNET_ENABLED: "true",
    TRON_RPC_URL: "https://rpc.example",
    TRON_API_URL: "https://api.trongrid.io",
    TRON_CHAIN_ID: "mainnet",
    TRON_HISTORY_API_KEY: "test-history-key",
    TRON_HISTORY_API_KEY_HEADER: "TRON-PRO-API-KEY"
  }, () => {
    assert.deepEqual(
      getProviderHeaders("mainnet", "https://api.trongrid.io"),
      { "TRON-PRO-API-KEY": "test-history-key" }
    );
  });
});

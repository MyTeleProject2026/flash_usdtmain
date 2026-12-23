import test from "node:test";
import assert from "node:assert/strict";
import { getNetworkConfig, getTokenActionFeatureFlag, classifyConfirmedReceipt, assertBalanceWriteEnabled, assertTestnetWritesEnabled, STANDARD_TRC20_ABI } from "../src/server/services/tronService.js";

const keys = ["TRON_NETWORK","TRON_TESTNET_ENABLED","TRON_MAINNET_ENABLED","TRON_OTHER_NETWORK_ENABLED","TRON_RPC_URL","TRON_API_URL","TRON_CONTRACT_ADDRESS","TRON_USDT_CONTRACT","TRON_TOKEN_DECIMALS","TRON_CHAIN_ID","TRON_BALANCE_WRITE_ENABLED","TRON_NATIVE_BALANCE_WRITE_ENABLED","TRON_TESTNET_ONLY_WRITES","TRON_MAINNET_ONLY_WRITES"];

function withEnvironment(values, run) {
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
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

test("testnet configuration reads operator-provided network, chain and RPC settings", () => {
  withEnvironment({
    TRON_NETWORK: "testnet",
    TRON_TESTNET_ENABLED: "true",
    TRON_MAINNET_ENABLED: "false",
    TRON_RPC_URL: "https://testnet.example/rpc",
    TRON_CONTRACT_ADDRESS: "TTestContractAddress",
    TRON_TOKEN_DECIMALS: "6",
    TRON_CHAIN_ID: "0xcd8690dc",
  }, () => {
    const config = getNetworkConfig();
    assert.equal(config.network, "testnet");
    assert.equal(config.fullHost, "https://testnet.example");
    assert.equal(config.apiUrl, "https://testnet.example");
    assert.equal(config.contractAddress, "TTestContractAddress");
    assert.equal(config.decimals, 6);
    assert.equal(config.chainId, "0xcd8690dc");
  });
});

test("mainnet is disabled unless explicitly enabled", () => {
  withEnvironment({
    TRON_NETWORK: "mainnet",
    TRON_MAINNET_ENABLED: "false",
    TRON_RPC_URL: "https://mainnet.example/rpc",
    TRON_CHAIN_ID: "0x2b6653dc",
  }, () => assert.throws(() => getNetworkConfig(), /disabled/));
});

test("Nile and Shasta aliases obey the testnet switch and normalize a /v1 API base", () => {
  withEnvironment({
    TRON_NETWORK: "nile",
    TRON_TESTNET_ENABLED: "false",
    TRON_RPC_URL: "https://nile.example",
    TRON_API_URL: "https://nile.example/v1",
    TRON_CHAIN_ID: "0xcd8690dc",
  }, () => assert.throws(() => getNetworkConfig(), /disabled/));

  withEnvironment({
    TRON_NETWORK: "nile",
    TRON_TESTNET_ENABLED: "true",
    TRON_RPC_URL: "https://nile.example",
    TRON_API_URL: "https://nile.example/v1",
    TRON_USDT_CONTRACT: "TNileTokenContract",
    TRON_CHAIN_ID: "0xcd8690dc",
  }, () => {
    const config = getNetworkConfig();
    assert.equal(config.apiUrl, "https://nile.example");
    assert.equal(config.contractAddress, "TNileTokenContract");
  });
});

test("mainnet is disabled by default unless explicitly enabled", () => {
  withEnvironment({
    TRON_NETWORK: "mainnet",
    TRON_RPC_URL: "https://mainnet.example",
    TRON_CHAIN_ID: "0x2b6653dc",
  }, () => assert.throws(() => getNetworkConfig(), /disabled/));
});

test("rejects invalid network identifiers and non-HTTPS RPC endpoints", () => {
  withEnvironment({
    TRON_NETWORK: "invalid network!",
    TRON_RPC_URL: "https://testnet.example/rpc",
    TRON_CHAIN_ID: "0xcd8690dc",
  }, () => assert.throws(() => getNetworkConfig(), /valid network identifier/));

  withEnvironment({
    TRON_NETWORK: "testnet",
    TRON_TESTNET_ENABLED: "true",
    TRON_RPC_URL: "http://localhost:9090",
    TRON_CHAIN_ID: "0xcd8690dc",
  }, () => assert.throws(() => getNetworkConfig(), /HTTPS endpoint/));
});

test("requires a valid operator-provided hexadecimal chain identifier", () => {
  withEnvironment({
    TRON_NETWORK: "testnet",
    TRON_TESTNET_ENABLED: "true",
    TRON_RPC_URL: "https://testnet.example/rpc",
    TRON_CHAIN_ID: "not-a-chain-id",
  }, () => assert.throws(() => getNetworkConfig(), /hexadecimal chain identifier/));
});

test("token balance writes require the Render master switch", () => {
  withEnvironment({}, () => assert.throws(() => assertBalanceWriteEnabled("transfer"), /TRON_BALANCE_WRITE_ENABLED/));
  withEnvironment({ TRON_BALANCE_WRITE_ENABLED: "false" }, () => assert.throws(() => assertBalanceWriteEnabled("mint"), /TRON_BALANCE_WRITE_ENABLED/));
  withEnvironment({ TRON_BALANCE_WRITE_ENABLED: "true" }, () => assert.doesNotThrow(() => assertBalanceWriteEnabled("transferFrom")));
});

test("native TRX balance writes require their independent Render master switch", () => {
  withEnvironment({}, () => assert.throws(() => assertBalanceWriteEnabled("trx-transfer"), /TRON_NATIVE_BALANCE_WRITE_ENABLED/));
  withEnvironment({ TRON_NATIVE_BALANCE_WRITE_ENABLED: "false" }, () => assert.throws(() => assertBalanceWriteEnabled("trx-transfer"), /TRON_NATIVE_BALANCE_WRITE_ENABLED/));
  withEnvironment({ TRON_NATIVE_BALANCE_WRITE_ENABLED: "true" }, () => assert.doesNotThrow(() => assertBalanceWriteEnabled("trx-transfer")));
});


test("write operations follow the selected network when network-only restrictions are disabled", () => {
  const common = { TRON_RPC_URL: "https://tron.example", TRON_CHAIN_ID: "0xcd8690dc" };
  withEnvironment({ ...common, TRON_NETWORK: "nile", TRON_TESTNET_ENABLED: "true", TRON_TESTNET_ONLY_WRITES: "true", TRON_MAINNET_ONLY_WRITES: "false" }, () => assert.doesNotThrow(() => assertTestnetWritesEnabled("mint")));
  withEnvironment({ ...common, TRON_NETWORK: "mainnet", TRON_MAINNET_ENABLED: "true", TRON_TESTNET_ONLY_WRITES: "false", TRON_MAINNET_ONLY_WRITES: "false" }, () => assert.doesNotThrow(() => assertTestnetWritesEnabled("transfer")));
});

test("testnet-only and mainnet-only write settings each restrict the other network", () => {
  const common = { TRON_RPC_URL: "https://tron.example", TRON_CHAIN_ID: "0xcd8690dc" };
  withEnvironment({ ...common, TRON_NETWORK: "mainnet", TRON_MAINNET_ENABLED: "true", TRON_TESTNET_ONLY_WRITES: "true", TRON_MAINNET_ONLY_WRITES: "false" }, () => assert.throws(() => assertTestnetWritesEnabled("mint"), /TRON_TESTNET_ONLY_WRITES/));
  withEnvironment({ ...common, TRON_NETWORK: "nile", TRON_TESTNET_ENABLED: "true", TRON_TESTNET_ONLY_WRITES: "false", TRON_MAINNET_ONLY_WRITES: "true" }, () => assert.throws(() => assertTestnetWritesEnabled("transfer"), /TRON_MAINNET_ONLY_WRITES/));
  withEnvironment({ ...common, TRON_NETWORK: "mainnet", TRON_MAINNET_ENABLED: "true", TRON_TESTNET_ONLY_WRITES: "true", TRON_MAINNET_ONLY_WRITES: "true" }, () => assert.throws(() => assertTestnetWritesEnabled("mint"), /cannot both be enabled/));
});

test("maps each token operation to its Render feature flag", () => {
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

test("all documented TRON execution failure receipts remain failures", () => {
  const failures = [
    "REVERT", "BAD_JUMP_DESTINATION", "OUT_OF_MEMORY", "PRECOMPILED_CONTRACT",
    "STACK_TOO_SMALL", "STACK_TOO_LARGE", "ILLEGAL_OPERATION", "OUT_OF_ENERGY",
    "OUT_OF_TIME", "JVM_STACK_OVER_FLOW", "TRANSFER_FAILED",
    "CONTRACT_VALIDATE_ERROR", "CONTRACT_EXE_ERROR", "BANDWIDTH_ERROR",
    "DUP_TRANSACTION_ERROR", "TAPOS_ERROR", "TOO_BIG_TRANSACTION_ERROR",
    "TRANSACTION_EXPIRATION_ERROR", "SERVER_BUSY", "OTHER_ERROR", "FAILED"
  ];
  for (const result of failures) {
    assert.equal(classifyConfirmedReceipt(result), "failed", result);
  }
});

test("receipt classification trims whitespace and normalizes case", () => {
  assert.equal(classifyConfirmedReceipt("  success  "), "confirmed");
  assert.equal(classifyConfirmedReceipt("  out_of_energy "), "failed");
});

test("unknown or absent receipt values remain pending, never false failures", () => {
  for (const result of ["", null, undefined, "UNKNOWN", "PENDING", "PROVIDER_MAINTENANCE", "SOMETHING_NEW"]) {
    assert.equal(classifyConfirmedReceipt(result), "pending", String(result));
  }
});
test("standard TRC-20 fallback ABI exposes balance, allowance, metadata and write methods", () => {
  const methods = new Set(STANDARD_TRC20_ABI.map((entry) => entry.name));
  for (const method of ["balanceOf", "allowance", "decimals", "symbol", "name", "totalSupply", "transfer", "approve", "transferFrom"]) {
    assert.ok(methods.has(method), `missing standard TRC-20 method: ${method}`);
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import { envEnabled, getNetworkConfig, networkFeatureEnabled, networkMasterFeatureEnabled, getNetworkEnvValue, assertBalanceWriteEnabled, assertNetworkWritesEnabled } from "../src/server/services/tronService.js";

const keys = [
  "TRON_NETWORK", "TRON_NETWORK_ENABLED", "TRON_MAINNET_ENABLED", "TRON_TESTNET_ENABLED",
  "TRON_NETWORKS_JSON", "TRON_RPC_URL", "TRON_TESTNET_RPC_URL", "TRON_CHAIN_ID",
  "TRON_BALANCE_READ_ENABLED", "TRON_BALANCE_READ_ENABLED_NILE",
  "TRON_TRANSFER_ENABLED", "TRON_TRANSFER_ENABLED_NILE",
  "TRON_WRITES_ENABLED", "TRON_WRITES_ENABLED_NILE", "TRON_BALANCE_WRITE_ENABLED", "TRON_BALANCE_WRITE_ENABLED_NILE",
  "TRON_ALLOWED_CONTRACT_ADDRESSES", "TRON_ALLOWED_CONTRACT_ADDRESSES_NILE",
  "TRON_TESTNET_ONLY_WRITES", "TRON_TESTNET_ONLY_WRITES_NILE", "TRON_MAINNET_ONLY_WRITES", "TRON_MAINNET_ONLY_WRITES_NILE",
  "TRON_NETWORK_ENABLED_NILE", "TRON_TESTNET_ENABLED_NILE"
];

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

function nileProfile(extra = {}) {
  return {
    TRON_NETWORK: "nile",
    TRON_NETWORK_ENABLED: "true",
    TRON_TESTNET_ENABLED: "true",
    TRON_NETWORKS_JSON: JSON.stringify([{
      network: "nile", networkType: "testnet", enabled: true,
      chainId: "nile", rpcUrl: "https://nile-rpc.example",
      permissions: { TRON_BALANCE_READ_ENABLED: true, TRON_WRITES_ENABLED: true, TRON_TRANSFER_ENABLED: true },
      ...extra
    }])
  };
}

test("missing and malformed Render permission switches fail closed", () => {
  assert.equal(envEnabled("VEXA_TEST_MISSING_PERMISSION", false), false);
  process.env.VEXA_TEST_INVALID_PERMISSION = "maybe";
  assert.equal(envEnabled("VEXA_TEST_INVALID_PERMISSION", true), false);
  process.env.VEXA_TEST_TRUE_PERMISSION = "yes";
  assert.equal(envEnabled("VEXA_TEST_TRUE_PERMISSION", false), true);
  delete process.env.VEXA_TEST_INVALID_PERMISSION;
  delete process.env.VEXA_TEST_TRUE_PERMISSION;
});

test("TRON_NETWORKS_JSON permissions cannot grant capabilities absent from Render", async () => {
  await withEnv(nileProfile(), async () => {
    assert.equal(getNetworkConfig().network, "nile");
    assert.equal(networkFeatureEnabled("TRON_BALANCE_READ_ENABLED", "nile"), false);
    assert.equal(networkFeatureEnabled("TRON_WRITES_ENABLED", "nile"), false);
    assert.equal(networkFeatureEnabled("TRON_TRANSFER_ENABLED", "nile"), false);
  });
});

test("network-scoped Render permission overrides the generic Render switch", async () => {
  await withEnv({
    ...nileProfile(),
    TRON_BALANCE_READ_ENABLED: "true",
    TRON_BALANCE_READ_ENABLED_NILE: "false",
    TRON_TRANSFER_ENABLED: "false",
    TRON_TRANSFER_ENABLED_NILE: "true"
  }, async () => {
    assert.equal(networkFeatureEnabled("TRON_BALANCE_READ_ENABLED", "nile"), false);
    assert.equal(networkFeatureEnabled("TRON_TRANSFER_ENABLED", "nile"), true);
  });
});

test("network-scoped contract allowlist value takes precedence over generic list", async () => {
  await withEnv({
    ...nileProfile(),
    TRON_ALLOWED_CONTRACT_ADDRESSES: "TMainnetContract",
    TRON_ALLOWED_CONTRACT_ADDRESSES_NILE: "TNileContract"
  }, async () => {
    assert.equal(getNetworkEnvValue("TRON_ALLOWED_CONTRACT_ADDRESSES", "nile"), "TNileContract");
  });
});

test("token write class gate remains mandatory even when operation switch is enabled", async () => {
  await withEnv({
    ...nileProfile(),
    TRON_WRITES_ENABLED: "true",
    TRON_TRANSFER_ENABLED: "true",
    TRON_BALANCE_WRITE_ENABLED: "false"
  }, async () => {
    assert.throws(() => assertBalanceWriteEnabled("transfer", "nile"), /TRON_BALANCE_WRITE_ENABLED/);
  });
});

test("network-scoped write restrictions override generic restrictions", async () => {
  await withEnv({
    ...nileProfile(),
    TRON_WRITES_ENABLED: "true",
    TRON_TESTNET_ONLY_WRITES: "false",
    TRON_TESTNET_ONLY_WRITES_NILE: "true"
  }, async () => {
    assert.doesNotThrow(() => assertNetworkWritesEnabled("transfer", "nile"));
  });
  await withEnv({
    ...nileProfile(),
    TRON_WRITES_ENABLED: "true",
    TRON_TESTNET_ONLY_WRITES: "false",
    TRON_TESTNET_ONLY_WRITES_NILE: "false",
    TRON_MAINNET_ONLY_WRITES_NILE: "true"
  }, async () => {
    assert.throws(() => assertNetworkWritesEnabled("transfer", "nile"), /restricted to mainnet profiles/);
  });
});

test("network-scoped switches cannot bypass global network and write master gates", async () => {
  await withEnv({
    ...nileProfile(),
    TRON_WRITES_ENABLED: "false",
    TRON_WRITES_ENABLED_NILE: "true"
  }, async () => {
    assert.equal(networkMasterFeatureEnabled("TRON_WRITES_ENABLED", "nile", false), false);
    assert.throws(() => assertNetworkWritesEnabled("transfer", "nile"), /TRON_WRITES_ENABLED/);
  });
  await withEnv({
    ...nileProfile(),
    TRON_NETWORK_ENABLED: "false",
    TRON_NETWORK_ENABLED_NILE: "true"
  }, async () => {
    assert.throws(() => getNetworkConfig("nile"), /TRON_NETWORK_ENABLED/);
  });
  await withEnv({
    ...nileProfile(),
    TRON_TESTNET_ENABLED: "false",
    TRON_TESTNET_ENABLED_NILE: "true"
  }, async () => {
    assert.throws(() => getNetworkConfig("nile"), /TRON_TESTNET_ENABLED/);
  });
});

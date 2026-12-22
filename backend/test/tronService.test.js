import test from "node:test";
import assert from "node:assert/strict";
import { getNetworkConfig } from "../src/server/services/tronService.js";

const keys = [
  "TRON_NETWORK",
  "TRON_TESTNET_ENABLED",
  "TRON_MAINNET_ENABLED",
  "TRON_RPC_URL",
  "TRON_CONTRACT_ADDRESS",
  "TRON_TOKEN_DECIMALS",\n  "TRON_CHAIN_ID",
];

function withEnvironment(values, run) {
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  for (const key of keys) delete process.env[key];
  Object.assign(process.env, values);
  try {
    run();
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
}

test("testnet configuration requires explicit enablement and HTTPS RPC", () => {
  withEnvironment({
    TRON_NETWORK: "testnet",
    TRON_TESTNET_ENABLED: "true",
    TRON_MAINNET_ENABLED: "false",
    TRON_RPC_URL: "https://testnet.example/rpc",
    TRON_CONTRACT_ADDRESS: "TTestContractAddress",
    TRON_TOKEN_DECIMALS: "6",
  }, () => {
    const config = getNetworkConfig();
    assert.equal(config.network, "testnet");
    assert.equal(config.fullHost, "https://testnet.example/rpc");
    assert.equal(config.contractAddress, "TTestContractAddress");
    assert.equal(config.decimals, 6);\n    assert.equal(config.chainId, "0x94a9059e");
  });
});

test("mainnet is disabled unless explicitly enabled", () => {
  withEnvironment({
    TRON_NETWORK: "mainnet",
    TRON_MAINNET_ENABLED: "false",
    TRON_RPC_URL: "https://mainnet.example/rpc",
  }, () => {
    assert.throws(() => getNetworkConfig(), /disabled/);
  });
});

test("rejects unknown networks and non-HTTPS RPC endpoints", () => {
  withEnvironment({
    TRON_NETWORK: "unknown",
    TRON_TESTNET_ENABLED: "true",
    TRON_RPC_URL: "https://testnet.example/rpc",
  }, () => {
    assert.throws(() => getNetworkConfig(), /must be mainnet or testnet/);
  });

  withEnvironment({
    TRON_NETWORK: "testnet",
    TRON_TESTNET_ENABLED: "true",
    TRON_RPC_URL: "http://localhost:9090",
  }, () => {
    assert.throws(() => getNetworkConfig(), /HTTPS endpoint/);
  });
});

test("rejects a mainnet chain identifier on testnet", () => {
  withEnvironment({
    TRON_NETWORK: "testnet",
    TRON_TESTNET_ENABLED: "true",
    TRON_RPC_URL: "https://testnet.example/rpc",
    TRON_CHAIN_ID: "0x2b6653dc",
  }, () => {
    assert.throws(() => getNetworkConfig(), /does not match the selected network/);
  });
});

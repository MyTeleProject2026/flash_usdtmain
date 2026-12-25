import test from "node:test";
import assert from "node:assert/strict";
import { getDemoConfig, parseDemoUnits } from "../src/server/controllers/demoCreditController.js";

test("parses demo credit decimal amounts without floating point rounding", () => {
  assert.equal(parseDemoUnits("10.25", 6), "10250000");
  assert.equal(parseDemoUnits("0.000001", 6), "1");
  assert.equal(parseDemoUnits("7", 0), "7");
});

test("rejects invalid, zero, negative and over-precision demo credit amounts", () => {
  for (const value of ["", "0", "0.0", "-1", "1e6", "1,000", "abc"]) {
    assert.throws(() => parseDemoUnits(value, 6));
  }
  assert.throws(() => parseDemoUnits("1.0000001", 6), /decimal places/);
});

test("only explicitly marked testnet profiles can issue demo credits", () => {
  const keys = ["TRON_NETWORK", "TRON_NETWORK_ENABLED", "TRON_NETWORKS_JSON", "TRON_DEMO_CREDITS_ENABLED"];
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  try {
    process.env.TRON_NETWORK = "qa-profile";
    process.env.TRON_NETWORK_ENABLED = "true";
    process.env.TRON_DEMO_CREDITS_ENABLED = "true";
    process.env.TRON_NETWORKS_JSON = JSON.stringify([{
      network: "qa-profile", enabled: true, isTestnet: true, demoCreditsEnabled: true,
      rpcUrl: "https://rpc.example.invalid", chainId: "test-chain",
      demoCreditAssets: [{ symbol: "USDT-DEMO", decimals: 6, maxGrant: "1000", priceId: "tether" }]
    }]);
    assert.equal(getDemoConfig().demoCreditAssets[0].symbol, "USDT-DEMO");

    process.env.TRON_NETWORKS_JSON = JSON.stringify([{
      network: "qa-profile", enabled: true, isTestnet: false, demoCreditsEnabled: true,
      rpcUrl: "https://rpc.example.invalid", chainId: "main-chain",
      demoCreditAssets: [{ symbol: "USDT-DEMO", decimals: 6, maxGrant: "1000", priceId: "tether" }]
    }]);
    assert.throws(() => getDemoConfig(), /only when the selected Render profile is explicitly enabled as a testnet sandbox/);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import { getConfiguredTokens, getTokenMarketPrice } from "../src/server/services/tokenRegistry.js";

const keys = ["TRON_NETWORK", "TRON_NETWORKS_JSON", "TRON_CONTRACT_ADDRESS", "TRON_TOKEN_DECIMALS", "TRON_TOKENS_JSON", "TRON_TOKEN_PRICE_SOURCE", "TRON_TOKEN_PRICE_USD", "TRON_TOKEN_PRICE_NETWORK", "TRON_TOKEN_PRICE_API_URL"];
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

test("loads only token contracts configured for the selected network", () => {
  withEnv({
    TRON_NETWORK: "operator-network",
    TRON_TOKENS_JSON: JSON.stringify([
      { network: "operator-network", contractAddress: "TTokenOne", decimals: 6 },
      { network: "another-network", contractAddress: "TTokenTwo", decimals: 18 }
    ])
  }, () => {
    const tokens = getConfiguredTokens();
    assert.equal(tokens.length, 1);
    assert.equal(tokens[0].contractAddress, "TTokenOne");
    assert.equal(tokens[0].decimals, 6);
    assert.equal(tokens[0].priceSource, "coingecko");
  });
});

test("includes the legacy configured contract as a token entry", () => {
  withEnv({
    TRON_NETWORK: "operator-network",
    TRON_CONTRACT_ADDRESS: "TLegacyToken",
    TRON_TOKEN_DECIMALS: "8",
    TRON_TOKEN_PRICE_SOURCE: "operator-configured",
    TRON_TOKEN_PRICE_USD: "0.25"
  }, () => {
    const tokens = getConfiguredTokens();
    assert.equal(tokens.length, 1);
    assert.equal(tokens[0].contractAddress, "TLegacyToken");
    assert.equal(tokens[0].decimals, 8);
    assert.equal(tokens[0].priceSource, "operator-configured");
    assert.equal(tokens[0].priceUsd, "0.25");
  });
});

test("rejects malformed token registry JSON and invalid decimals", () => {
  withEnv({ TRON_TOKENS_JSON: "{" }, () => assert.throws(() => getConfiguredTokens(), /valid JSON array/));
  withEnv({ TRON_TOKENS_JSON: JSON.stringify([{ contractAddress: "TBad", decimals: 31 }]) },
    () => assert.throws(() => getConfiguredTokens(), /decimals must be an integer/));
});

test("operator price source never invents a price when no price is configured", async () => {
  await withEnv({ TRON_TOKEN_PRICE_SOURCE: "operator-configured" }, async () => {
    const result = await getTokenMarketPrice({ contractAddress: "TCustomToken", tokenConfig: { priceSource: "operator-configured" } });
    assert.equal(result.priceUsd, null);
  });
});

test("disabled price source returns no price without a provider request", async () => {
  const result = await getTokenMarketPrice({ contractAddress: "TCustomToken", tokenConfig: { priceSource: "none" } });
  assert.equal(result.priceUsd, null);
  assert.equal(result.source, null);
});

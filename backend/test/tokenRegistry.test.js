import test from "node:test";
import assert from "node:assert/strict";
import { getConfiguredTokens, getTokenMarketPrice } from "../src/server/services/tokenRegistry.js";

const keys = ["TRON_NETWORK_MAINNET_ENABLED","TRON_NETWORK_NILE_ENABLED","TRON_NETWORK_SHASTA_ENABLED","TRON_NETWORK_ENABLED","TRON_MAINNET_ENABLED","TRON_TESTNET_ENABLED","TRON_CHAIN_ID_NILE","TRON_API_URL_NILE","TRON_CONTRACT_ADDRESS_NILE","TRON_TOKEN_DECIMALS_NILE","TRON_TOKEN_PRICE_SOURCE_NILE","TRON_TOKEN_PRICE_USD_NILE","TRON_TOKEN_PRICE_NETWORK_NILE","SWIFTNODES_TRON_NILE_RPC_URL","TRON_NETWORK", "TRON_NETWORKS_JSON", "TRON_CONTRACT_ADDRESS", "TRON_TOKEN_DECIMALS", "TRON_TOKENS_JSON", "TRON_TOKEN_PRICE_SOURCE", "TRON_TOKEN_PRICE_USD", "TRON_TOKEN_PRICE_NETWORK", "TRON_TOKEN_PRICE_API_URL", "TRON_TOKEN_PRICE_API_URL_MAINNET", "TRON_TOKEN_PRICE_API_URL_NILE", "TRON_TOKEN_PRICE_API_URL_SHASTA", "TRON_TOKEN_PRICE_API_KEY", "TRON_TOKEN_PRICE_API_KEY_MAINNET", "TRON_TOKEN_PRICE_API_KEY_NILE", "TRON_TOKEN_PRICE_API_KEY_SHASTA", "TRON_TOKEN_PRICE_API_KEY_HEADER", "TRON_TOKEN_PRICE_API_KEY_HEADER_MAINNET", "TRON_TOKEN_PRICE_API_KEY_HEADER_NILE", "TRON_TOKEN_PRICE_API_KEY_HEADER_SHASTA", "TRON_TOKEN_PRICE_NETWORK_MAINNET", "TRON_TOKEN_PRICE_NETWORK_NILE", "TRON_TOKEN_PRICE_NETWORK_SHASTA"];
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
    assert.equal(tokens[0].priceSource, "none");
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

test("network profile defaults override legacy token settings and apply to each token", () => {
  withEnv({
    TRON_NETWORK: "profile-b",
    TRON_NETWORKS_JSON: JSON.stringify([
      { network: "profile-b", contractAddress: "TProfileDefault", decimals: 18, priceNetwork: "profile-market-network" }
    ]),
    TRON_CONTRACT_ADDRESS: "TLegacyDefault",
    TRON_TOKEN_PRICE_SOURCE: "operator-configured",
    TRON_TOKEN_PRICE_USD: "0.75",
    TRON_TOKENS_JSON: JSON.stringify([
      { network: "profile-b", contractAddress: "TCustomOne", decimals: 6 }
    ])
  }, () => {
    const tokens = getConfiguredTokens("profile-b");
    assert.equal(tokens.length, 2);
    const defaultToken = tokens.find(item => item.contractAddress === "TProfileDefault");
    const customToken = tokens.find(item => item.contractAddress === "TCustomOne");
    assert.equal(defaultToken.decimals, 18);
    assert.equal(defaultToken.priceUsd, "0.75");
    assert.equal(defaultToken.priceSource, "operator-configured");
    assert.equal(customToken.priceSource, "operator-configured");
    assert.equal(customToken.priceNetwork, "profile-market-network");
    assert.equal(tokens.some(item => item.contractAddress === "TLegacyDefault"), false);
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


test("an unset global price source does not silently call a market-price provider", async () => {
  await withEnv({}, async () => {
    const result = await getTokenMarketPrice({ contractAddress: "TCustomToken" });
    assert.equal(result.priceUsd, null);
    assert.equal(result.source, null);
  });
});

test("disabled price source returns no price without a provider request", async () => {
  const result = await getTokenMarketPrice({ contractAddress: "TCustomToken", tokenConfig: { priceSource: "none" } });
  assert.equal(result.priceUsd, null);
  assert.equal(result.source, null);
});


test("uses the Render-selected profile contract and token defaults without editing profile JSON",()=>{
 withEnv({
  TRON_NETWORK:"mainnet",
  TRON_NETWORK_ENABLED:"true",TRON_MAINNET_ENABLED:"true",TRON_TESTNET_ENABLED:"true",
  TRON_NETWORK_MAINNET_ENABLED:"false",TRON_NETWORK_NILE_ENABLED:"true",TRON_NETWORK_SHASTA_ENABLED:"false",
  TRON_NETWORKS_JSON:JSON.stringify([{network:"mainnet",networkType:"mainnet",enabled:true,contractAddress:"TMainnet"}]),
  TRON_CONTRACT_ADDRESS:"TMainnetLegacy",TRON_CONTRACT_ADDRESS_NILE:"TNileConfigured",
  TRON_TOKEN_DECIMALS:"6",TRON_TOKEN_DECIMALS_NILE:"18",
  TRON_TOKEN_PRICE_SOURCE:"operator-configured",TRON_TOKEN_PRICE_USD:"1",
  TRON_TOKEN_PRICE_SOURCE_NILE:"operator-configured",TRON_TOKEN_PRICE_USD_NILE:"0.04",
  TRON_TOKEN_PRICE_NETWORK_NILE:"nile-price"
 },()=>{
  const tokens=getConfiguredTokens("nile");
  assert.equal(tokens.length,1);
  assert.equal(tokens[0].contractAddress,"TNileConfigured");
  assert.equal(tokens[0].decimals,18);
  assert.equal(tokens[0].priceSource,"operator-configured");
  assert.equal(tokens[0].priceUsd,"0.04");
  assert.equal(tokens[0].priceNetwork,"nile-price");
 });
});


test("queries the configured price endpoint for the exact contract address", async () => {
  const originalFetch = globalThis.fetch;
  let requestedUrl;
  try {
    globalThis.fetch = async (url) => {
      requestedUrl = String(url);
      return {
        ok: true,
        json: async () => ({ data: { attributes: { token_prices: { "TExactContract": "1.0004" } } } })
      };
    };
    await withEnv({
      TRON_TOKEN_PRICE_SOURCE: "coingecko",
      TRON_TOKEN_PRICE_API_URL: "https://prices.example/{network}/{addresses}",
      TRON_TOKEN_PRICE_NETWORK: "tron"
    }, async () => {
      const result = await getTokenMarketPrice({
        contractAddress: "TExactContract",
        tokenConfig: { network: "", priceSource: "coingecko", priceNetwork: "tron" }
      });
      assert.equal(requestedUrl, "https://prices.example/tron/TExactContract");
      assert.equal(result.priceUsd, "1.0004");
      assert.equal(result.source, "coingecko");
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("does not fabricate a market price when the provider has no exact contract quote", async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({
      ok: true,
      json: async () => ({ data: { attributes: { token_prices: { "TSomeOtherContract": "1" } } } })
    });
    await withEnv({
      TRON_TOKEN_PRICE_SOURCE: "coingecko",
      TRON_TOKEN_PRICE_API_URL: "https://prices.example/{network}/{addresses}",
      TRON_TOKEN_PRICE_NETWORK: "tron"
    }, async () => {
      const result = await getTokenMarketPrice({
        contractAddress: "TNoQuoteContract",
        tokenConfig: { network: "", priceSource: "coingecko", priceNetwork: "tron" }
      });
      assert.equal(result.priceUsd, null);
      assert.match(result.unavailableReason, /exact network and contract address/);
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("returns a readable unavailable reason for a malformed provider URL template", async () => {
  await withEnv({
    TRON_TOKEN_PRICE_SOURCE: "coingecko",
    TRON_TOKEN_PRICE_API_URL: "https://prices.example/static",
    TRON_TOKEN_PRICE_NETWORK: "tron"
  }, async () => {
    const result = await getTokenMarketPrice({
      contractAddress: "TExactContract",
      tokenConfig: { network: "", priceSource: "coingecko", priceNetwork: "tron" }
    });
    assert.equal(result.priceUsd, null);
    assert.match(result.unavailableReason, /placeholders/);
  });
});

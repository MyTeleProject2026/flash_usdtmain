import test from "node:test";
import assert from "node:assert/strict";
import { marketPriceConfigFor, resolveCustomTokenValuation } from "../src/server/controllers/tokenController.js";
import { getTokenMarketPrice, getUsdtUsdReference } from "../src/server/services/tokenRegistry.js";

test("does not assign one fixed operator valuation to every automatically discovered token", () => {
  const result = marketPriceConfigFor({
    tokenConfig: null,
    customToken: null,
    network: "mainnet",
    globalMarketSource: "operator-configured",
    allowGlobalOperatorPrice: false,
    globalPriceNetwork: "tron",
    globalPriceApiUrl: "https://prices.example/{network}/{addresses}"
  });
  assert.equal(result.priceSource, "geckoterminal");
  assert.equal(result.priceUsd, null);
});

test("inherits the address-based live market provider for automatically discovered tokens", () => {
  const result = marketPriceConfigFor({
    tokenConfig: null,
    customToken: null,
    network: "mainnet",
    globalMarketSource: "geckoterminal",
    globalPriceNetwork: "tron",
    globalPriceApiUrl: "https://prices.example/{network}/{addresses}"
  });
  assert.equal(result.priceSource, "geckoterminal");
  assert.equal(result.priceNetwork, "tron");
  assert.equal(result.priceApiUrl, "https://prices.example/{network}/{addresses}");
});

test("keeps explicit user estimates out of the genuine market-price field", () => {
  const result = marketPriceConfigFor({
    tokenConfig: null,
    customToken: { priceSource: "operator-configured", priceUsd: "1.00", priceIsExplicit: true },
    network: "mainnet",
    globalMarketSource: "geckoterminal",
    globalPriceNetwork: "tron"
  });
  assert.equal(result.priceSource, "geckoterminal");
  assert.equal(result.priceUsd, null);
});

test("custom token registration has no inherited fixed quote by default", () => {
  assert.deepEqual(resolveCustomTokenValuation({}), { priceSource: "none", priceUsd: null, priceIsExplicit: false, fallbackPriceUsdt: null });
});

test("custom token registration accepts an explicit informational USD estimate", () => {
  assert.deepEqual(resolveCustomTokenValuation({ priceUsd: "1.00" }), {
    priceSource: "operator-configured", priceUsd: "1.00", priceIsExplicit: true, fallbackPriceUsdt: null
  });
  const market = marketPriceConfigFor({tokenConfig:null,customToken:{priceSource:"operator-configured",priceUsd:"1.00",priceIsExplicit:true},network:"mainnet",globalMarketSource:"geckoterminal"});
  assert.equal(market.priceSource,"geckoterminal");
  assert.equal(market.priceUsd,null);
});

test("custom token registration accepts an explicit per-contract USDT fallback assumption", () => {
  assert.deepEqual(resolveCustomTokenValuation({ fallbackPriceUsdt: "1.25" }), {
    priceSource: "none", priceUsd: null, priceIsExplicit: false, fallbackPriceUsdt: "1.25"
  });
  assert.deepEqual(resolveCustomTokenValuation({ priceUsd: "2.00", fallbackPriceUsdt: "0.75" }), {
    priceSource: "operator-configured", priceUsd: "2.00", priceIsExplicit: true, fallbackPriceUsdt: "0.75"
  });
});

test("custom token registration rejects invalid USDT fallback assumptions", () => {
  for (const fallbackPriceUsdt of ["", "-1", "0", "1.123456789", "1e2", ".5"]) {
    if (fallbackPriceUsdt === "") continue;
    assert.throws(() => resolveCustomTokenValuation({ fallbackPriceUsdt }), error =>
      error.status === 400 && /fallbackPriceUsdt/.test(error.message)
    );
  }
});

test("custom token registration accepts an explicit per-contract USDT fallback assumption", () => {
  assert.deepEqual(resolveCustomTokenValuation({ fallbackPriceUsdt: "1.25" }), {
    priceSource: "none", priceUsd: null, priceIsExplicit: false, fallbackPriceUsdt: "1.25"
  });
  assert.deepEqual(resolveCustomTokenValuation({ priceUsd: "2.00", fallbackPriceUsdt: "0.75" }), {
    priceSource: "operator-configured", priceUsd: "2.00", priceIsExplicit: true, fallbackPriceUsdt: "0.75"
  });
});

test("custom token registration rejects invalid USDT fallback assumptions", () => {
  for (const fallbackPriceUsdt of ["-1", "0", "1.123456789", "1e2", ".5"]) {
    assert.throws(() => resolveCustomTokenValuation({ fallbackPriceUsdt }), error =>
      error.status === 400 && /fallbackPriceUsdt/.test(error.message)
    );
  }
});

test("custom token registration rejects malformed per-token USD estimates", () => {
  for (const priceUsd of ["", "-1", "1.123456789", "1e2", ".5"]) {
    assert.throws(() => resolveCustomTokenValuation({ priceUsd }), error =>
      error.status === 400 && /priceUsd/.test(error.message)
    );
  }
});

test("ignores legacy custom-token prices that were not explicitly assigned per contract", () => {
  const result = marketPriceConfigFor({
    tokenConfig: null,
    customToken: { priceSource: "operator-configured", priceUsd: "1.00" },
    network: "mainnet",
    globalMarketSource: "none"
  });
  assert.equal(result.priceSource, "geckoterminal");
  assert.equal(result.priceUsd, null);
});


test("unpriced custom tokens default to exact-address GeckoTerminal market lookup", () => {
  const result = marketPriceConfigFor({
    tokenConfig: null,
    customToken: null,
    network: "mainnet",
    globalMarketSource: "operator-configured",
    allowGlobalOperatorPrice: false
  });
  assert.equal(result.priceSource, "geckoterminal");
  assert.equal(result.priceNetwork, "tron");
  assert.equal(result.priceApiUrl, "https://api.geckoterminal.com/api/v2/simple/networks/{network}/token_price/{addresses}");
  assert.equal(result.priceUsd, null);
});

test("legacy coingecko source label uses the safe GeckoTerminal fallback URL", () => {
  const result = marketPriceConfigFor({
    tokenConfig: null,
    customToken: null,
    network: "mainnet",
    globalMarketSource: "coingecko",
    globalPriceNetwork: "tron",
    globalPriceApiUrl: "https://old.example/prices"
  });
  assert.equal(result.priceApiUrl,
    "https://api.geckoterminal.com/api/v2/simple/networks/{network}/token_price/{addresses}");
});

test("invalid legacy GeckoTerminal URL falls back to the built-in exact-address endpoint", () => {
  const result = marketPriceConfigFor({
    tokenConfig: null,
    customToken: null,
    network: "mainnet",
    globalMarketSource: "geckoterminal",
    globalPriceNetwork: "tron",
    globalPriceApiUrl: "https://api.example.invalid/prices"
  });
  assert.equal(result.priceApiUrl,
    "https://api.geckoterminal.com/api/v2/simple/networks/{network}/token_price/{addresses}");
});

test("USDT USD fallback reference reads the canonical TRON USDT contract from GeckoTerminal", async () => {
  const previous = {
    network: process.env.TRON_NETWORK,
    profiles: process.env.TRON_NETWORKS_JSON,
    enabled: process.env.TRON_TOKEN_PRICE_ENABLED,
    fetch: globalThis.fetch
  };
  const usdt = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
  try {
    process.env.TRON_NETWORK = "mainnet";
    process.env.TRON_NETWORKS_JSON = JSON.stringify([
      { network: "mainnet", enabled: true, chainId: "tron-mainnet", rpcUrl: "https://api.trongrid.io" }
    ]);
    process.env.TRON_TOKEN_PRICE_ENABLED = "true";
    globalThis.fetch = async (url, options) => {
      assert.equal(String(url), "https://api.geckoterminal.com/api/v2/simple/networks/tron/token_price/" + usdt);
      assert.equal(options.headers.Accept, "application/json;version=20230203");
      return { ok: true, json: async () => ({ data: { attributes: { token_prices: { [usdt.toLowerCase()]: "0.9992" } } } }) };
    };
    const result = await getUsdtUsdReference("mainnet");
    assert.equal(result.available, true);
    assert.equal(result.priceUsd, "0.9992");
    assert.equal(result.source, "geckoterminal");
  } finally {
    if (previous.network === undefined) delete process.env.TRON_NETWORK; else process.env.TRON_NETWORK = previous.network;
    if (previous.profiles === undefined) delete process.env.TRON_NETWORKS_JSON; else process.env.TRON_NETWORKS_JSON = previous.profiles;
    if (previous.enabled === undefined) delete process.env.TRON_TOKEN_PRICE_ENABLED; else process.env.TRON_TOKEN_PRICE_ENABLED = previous.enabled;
    globalThis.fetch = previous.fetch;
  }
});

test("GeckoTerminal default lookup reads only the exact TRON contract price", async () => {
  const previousProfiles = process.env.TRON_NETWORKS_JSON;
  const previousNetwork = process.env.TRON_NETWORK;
  const previousPriceKey = process.env.TRON_TOKEN_PRICE_API_KEY;
  const previousPriceHeader = process.env.TRON_TOKEN_PRICE_API_KEY_HEADER;
  const previousFetch = globalThis.fetch;
  const contractAddress = "TExactContractForPriceTest000000000";
  try {
    process.env.TRON_TOKEN_PRICE_API_KEY = "unrelated-coingecko-key";
    delete process.env.TRON_TOKEN_PRICE_API_KEY_HEADER;
    process.env.TRON_NETWORK = "mainnet";
    process.env.TRON_NETWORKS_JSON = JSON.stringify([
      { network: "mainnet", enabled: true, chainId: "tron-mainnet", rpcUrl: "https://api.trongrid.io" }
    ]);
    globalThis.fetch = async (url, options) => {
      assert.equal(String(url), "https://api.geckoterminal.com/api/v2/simple/networks/tron/token_price/" + contractAddress);
      assert.equal(options.headers.Accept, "application/json;version=20230203");
      return {
        ok: true,
        json: async () => ({
          data: { attributes: { token_prices: { [contractAddress.toLowerCase()]: "0.125" } } }
        })
      };
    };
    const result = await getTokenMarketPrice({
      contractAddress,
      tokenConfig: { network: "mainnet", priceSource: "geckoterminal" }
    });
    assert.equal(result.priceUsd, "0.125");
    assert.equal(result.source, "geckoterminal");
  } finally {
    if (previousProfiles === undefined) delete process.env.TRON_NETWORKS_JSON;
    else process.env.TRON_NETWORKS_JSON = previousProfiles;
    if (previousNetwork === undefined) delete process.env.TRON_NETWORK;
    else process.env.TRON_NETWORK = previousNetwork;
    if (previousPriceKey === undefined) delete process.env.TRON_TOKEN_PRICE_API_KEY;
    else process.env.TRON_TOKEN_PRICE_API_KEY = previousPriceKey;
    if (previousPriceHeader === undefined) delete process.env.TRON_TOKEN_PRICE_API_KEY_HEADER;
    else process.env.TRON_TOKEN_PRICE_API_KEY_HEADER = previousPriceHeader;
    globalThis.fetch = previousFetch;
  }
});

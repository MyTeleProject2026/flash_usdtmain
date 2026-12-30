import test from "node:test";
import assert from "node:assert/strict";
import { getConfiguredTokenPrice, formatUsdValue, calculateFallbackValuation, marketPriceConfigFor, readTokenDecimals } from "../src/server/controllers/tokenController.js";

test("accepts a configured decimal token price", () => {
  const previous = process.env.TRON_TOKEN_PRICE_USD;
  try {
    process.env.TRON_TOKEN_PRICE_USD = "1";
    assert.equal(getConfiguredTokenPrice(), "1");
    process.env.TRON_TOKEN_PRICE_USD = "0.125";
    assert.equal(getConfiguredTokenPrice(), "0.125");
  } finally {
    if (previous === undefined) delete process.env.TRON_TOKEN_PRICE_USD;
    else process.env.TRON_TOKEN_PRICE_USD = previous;
  }
});

test("rejects malformed token prices", () => {
  const previous = process.env.TRON_TOKEN_PRICE_USD;
  try {
    for (const value of ["abc", "-1", "1.123456789", "1e2", ".5"]) {
      process.env.TRON_TOKEN_PRICE_USD = value;
      assert.throws(() => getConfiguredTokenPrice(), /TRON_TOKEN_PRICE_USD/);
    }
  } finally {
    if (previous === undefined) delete process.env.TRON_TOKEN_PRICE_USD;
    else process.env.TRON_TOKEN_PRICE_USD = previous;
  }
});

test("calculates the USD balance using token decimals and rounds to cents", () => {
  assert.equal(formatUsdValue("1250500000", 6, "1"), "$1250.50");
  assert.equal(formatUsdValue("1234567", 6, "1"), "$1.23");
  assert.equal(formatUsdValue("1", 6, "1"), "$0.00");
  assert.equal(formatUsdValue("2500000", 6, "0.5"), "$1.25");
});

test("calculates a per-contract 1:1 USDT fallback without calling it a verified market price", () => {
  const result = calculateFallbackValuation({
    rawBalance: "2500000",
    decimals: 6,
    tokenUsdtAssumption: "1",
    usdtUsdPrice: "0.9992",
    referenceSource: "geckoterminal"
  });
  assert.equal(result.tokenUsdtAssumption, "1");
  assert.equal(result.configured, true);
  assert.equal(result.estimatedUsdtValue, "2.50 USDT");
  assert.equal(result.estimatedUsdPerToken, "0.9992");
  assert.equal(result.estimatedUsdValue, "$2.50");
  assert.equal(result.verifiedAsMarketPrice, false);
  assert.equal(result.redeemable, false);
  assert.equal(result.valuationOnly, true);
});

test("keeps a configured USDT estimate visible when the live USDT/USD reference is unavailable", () => {
  const result = calculateFallbackValuation({
    rawBalance: "2500000",
    decimals: 6,
    tokenUsdtAssumption: "1",
    usdtUsdPrice: null
  });
  assert.equal(result.estimatedUsdtValue, "2.50 USDT");
  assert.equal(result.estimatedUsdPerToken, null);
  assert.equal(result.estimatedUsdValue, null);
  assert.equal(result.referenceAvailable, false);
  assert.equal(result.status, "usdt-only-estimate");
});


test("registered custom tokens inherit a live market source but never a fixed operator price", () => {
  const config = marketPriceConfigFor({
    tokenConfig: null,
    customToken: { contractAddress: "TCustom", decimals: 6 },
    network: "mainnet",
    globalMarketSource: "coingecko",
    globalPriceNetwork: "tron",
    globalPriceApiUrl: "https://prices.example/{network}/{addresses}"
  });
  assert.equal(config.priceSource, "coingecko");
  assert.equal(config.priceNetwork, "tron");
  assert.equal(config.priceApiUrl, "https://prices.example/{network}/{addresses}");
  assert.equal(config.priceUsd, null);
});

test("registered custom tokens do not inherit a global fixed operator valuation", () => {
  const previous = {
    network: process.env.TRON_NETWORK,
    profiles: process.env.TRON_NETWORKS_JSON,
    price: process.env.TRON_TOKEN_PRICE_USD
  };
  try {
    process.env.TRON_NETWORK = "mainnet";
    process.env.TRON_NETWORKS_JSON = JSON.stringify([
      { network: "mainnet", enabled: true, chainId: "test-chain", rpcUrl: "https://rpc.example" }
    ]);
    process.env.TRON_TOKEN_PRICE_USD = "1.00";
    const config = marketPriceConfigFor({
      tokenConfig: null,
      customToken: { contractAddress: "TCustom", decimals: 6 },
      network: "mainnet",
      globalMarketSource: "operator-configured"
    });
    assert.equal(config.priceSource, "geckoterminal");
    assert.equal(config.priceUsd, null);
  } finally {
    if (previous.network === undefined) delete process.env.TRON_NETWORK;
    else process.env.TRON_NETWORK = previous.network;
    if (previous.profiles === undefined) delete process.env.TRON_NETWORKS_JSON;
    else process.env.TRON_NETWORKS_JSON = previous.profiles;
    if (previous.price === undefined) delete process.env.TRON_TOKEN_PRICE_USD;
    else process.env.TRON_TOKEN_PRICE_USD = previous.price;
  }
});

test("explicit per-token market quote settings override global market settings", () => {
  const config = marketPriceConfigFor({
    tokenConfig: null,
    customToken: { contractAddress: "TCustom", priceIsExplicit: true, priceSource: "geckoterminal", priceNetwork: "tron", priceApiUrl: "https://token.example/{network}/{addresses}" },
    network: "mainnet",
    globalMarketSource: "coingecko",
    globalPriceNetwork: "other",
    globalPriceApiUrl: "https://prices.example/{network}/{addresses}"
  });
  assert.equal(config.priceSource, "geckoterminal");
  assert.equal(config.priceNetwork, "tron");
  assert.equal(config.priceApiUrl, "https://token.example/{network}/{addresses}");
});

test("public read address resolver accepts a valid requested address without requiring account wallet registration", async () => {
  const { resolvePublicReadAddress } = await import("../src/server/controllers/tokenController.js");
  const validAddress = "TPL66VK2gCXNCD7EJg9pgJRfqcRazjhUZY";
  const web = { isAddress: value => value === validAddress };
  assert.equal(resolvePublicReadAddress({ user: {} }, web, validAddress), validAddress);
  assert.throws(
    () => resolvePublicReadAddress({ user: {} }, web, "not-an-address"),
    error => error.status === 400
  );
});

test("public read address resolver defaults to the account wallet when no address is supplied", async () => {
  const { resolvePublicReadAddress } = await import("../src/server/controllers/tokenController.js");
  const validAddress = "TPL66VK2gCXNCD7EJg9pgJRfqcRazjhUZY";
  const web = { isAddress: value => value === validAddress };
  assert.equal(
    resolvePublicReadAddress({ user: { walletAddress: validAddress } }, web, null),
    validAddress
  );
});


test("uses configured token decimals when the metadata RPC call is unavailable", async () => {
  const contract = { decimals: () => ({ call: async () => { throw new Error("RPC unavailable"); } }) };
  const result = await readTokenDecimals(
    contract,
    { contractAddress: "TPrimary", decimals: null },
    "TCustom",
    { decimals: 6 }
  );
  assert.equal(result, 6);
});

test("prefers actual on-chain decimals over configured metadata", async () => {
  const contract = { decimals: () => ({ call: async () => "18" }) };
  const result = await readTokenDecimals(
    contract,
    { contractAddress: "TPrimary", decimals: null },
    "TCustom",
    { decimals: 6 }
  );
  assert.equal(result, "18");
});

import test from "node:test";
import assert from "node:assert/strict";
import { resolveTokenMarketPrice, readPublishedOraclePrice } from "../src/server/controllers/tokenController.js";

const contractAddress = "TAFjULxiVgT4qWk6UZwjqwZXTSaGaqnVp4";

test("reads only a fresh oracle answer with the configured minimum independent source count", async () => {
  const previous = {
    network: process.env.TRON_NETWORK,
    profiles: process.env.TRON_NETWORKS_JSON,
    oracle: process.env.TRON_ORACLE_CONTRACT_ADDRESS,
    minSources: process.env.TRON_ORACLE_MIN_SOURCES,
    maxAge: process.env.TRON_ORACLE_MAX_PRICE_AGE_SECONDS
  };
  try {
    process.env.TRON_NETWORK = "mainnet";
    process.env.TRON_NETWORKS_JSON = JSON.stringify([
      { network: "mainnet", enabled: true, chainId: "tron-mainnet", rpcUrl: "https://api.trongrid.io" }
    ]);
    process.env.TRON_ORACLE_CONTRACT_ADDRESS = "TOracleContractAddressForTest000000";
    delete process.env.TRON_ORACLE_MIN_SOURCES;
    delete process.env.TRON_ORACLE_MAX_PRICE_AGE_SECONDS;
    let oracleResult = {
      answer: "38",
      updatedAt: String(Math.floor(Date.now() / 1000)),
      sourceCount: "2",
      stale: false
    };
    const tronWeb = {
      isAddress: () => true,
      trx: { getContract: async () => ({ bytecode: "0x1234" }) },
      contract: async () => ({
        getPrice: () => ({ call: async () => oracleResult })
      })
    };
    const config = { network: "mainnet" };
    const fresh = await readPublishedOraclePrice({ tronWeb, config, tokenAddress: contractAddress });
    assert.equal(fresh.priceUsdt, "0.00000038");
    assert.equal(fresh.priceUsd, null);
    assert.equal(fresh.verificationLevel, "on_chain_oracle");
    assert.equal(fresh.onChainVerified, true);
    assert.equal(fresh.oraclePublished, true);

    oracleResult = { ...oracleResult, stale: true };
    assert.equal(await readPublishedOraclePrice({ tronWeb, config, tokenAddress: contractAddress }), null);

    oracleResult = {
      answer: "38",
      updatedAt: String(Math.floor(Date.now() / 1000)),
      sourceCount: "1",
      stale: false
    };
    assert.equal(await readPublishedOraclePrice({ tronWeb, config, tokenAddress: contractAddress }), null);
  } finally {
    if (previous.network === undefined) delete process.env.TRON_NETWORK;
    else process.env.TRON_NETWORK = previous.network;
    if (previous.profiles === undefined) delete process.env.TRON_NETWORKS_JSON;
    else process.env.TRON_NETWORKS_JSON = previous.profiles;
    if (previous.oracle === undefined) delete process.env.TRON_ORACLE_CONTRACT_ADDRESS;
    else process.env.TRON_ORACLE_CONTRACT_ADDRESS = previous.oracle;
    if (previous.minSources === undefined) delete process.env.TRON_ORACLE_MIN_SOURCES;
    else process.env.TRON_ORACLE_MIN_SOURCES = previous.minSources;
    if (previous.maxAge === undefined) delete process.env.TRON_ORACLE_MAX_PRICE_AGE_SECONDS;
    else process.env.TRON_ORACLE_MAX_PRICE_AGE_SECONDS = previous.maxAge;
  }
});

test("keeps the published USDT oracle quote distinct from corroborated USD market pricing", async () => {
  let discoveryCalls = 0;
  let providerCalls = 0;
  const result = await resolveTokenMarketPrice({
    contractAddress,
    network: "mainnet",
    tokenConfig: {},
    tronWeb: {},
    config: { network: "mainnet" },
    oracleReaderFn: async () => ({
      priceUsdt: "0.00000039",
      priceUsd: null,
      source: "vexa-price-oracle",
      updatedAt: "2026-12-30T00:00:00.000Z",
      verificationLevel: "on_chain_oracle",
      independentSources: ["VexaPriceOracle"],
      quoteCurrency: "USDT",
      oraclePublished: true,
      oracleEligible: false,
      onChainVerified: true
    }),
    discoverFn: async () => {
      discoveryCalls++;
      return {
        marketPriceUsd: "0.00000038",
        pools: [{
          eligible: true, sourceAgreement: true,
          independentSources: ["geckoterminal", "dexscreener"],
          reserveUsd: 4000000, volume24hUsd: 4900, transactions24h: 25,
          marketPriceUsd: "0.00000038", marketPriceUsdt: "0.00000039",
          poolAddress: "TLKyq7eJ4YKbs3TGEvoBJWkAXWYQKWo2Nn",
          lastTradeAt: "2026-12-30T00:00:00.000Z"
        }]
      };
    },
    singleSourceFn: async () => { providerCalls++; throw new Error("must not run"); }
  });
  assert.equal(result.priceUsd, "0.00000038");
  assert.equal(result.priceUsdt, "0.00000039");
  assert.equal(result.verificationLevel, "on_chain_oracle");
  assert.equal(result.usdVerificationLevel, "cross_provider");
  assert.equal(result.oraclePublished, true);
  assert.equal(result.onChainVerified, true);
  assert.equal(discoveryCalls, 1);
  assert.equal(providerCalls, 0);
});

test("does not treat an oracle USDT quote as a USD price when market USD data is unavailable", async () => {
  const result = await resolveTokenMarketPrice({
    contractAddress, network: "mainnet", tokenConfig: {},
    tronWeb: {}, config: { network: "mainnet" },
    oracleReaderFn: async () => ({
      priceUsdt: "0.00000039", priceUsd: null,
      source: "vexa-price-oracle", verificationLevel: "on_chain_oracle",
      independentSources: ["VexaPriceOracle"], quoteCurrency: "USDT",
      oraclePublished: true, oracleEligible: false, onChainVerified: true
    }),
    discoverFn: async () => ({ eligible: false, pools: [], unavailableReason: "Market USD quote unavailable" }),
    singleSourceFn: async () => { throw new Error("must not replace published USDT quote"); }
  });
  assert.equal(result.priceUsd, null);
  assert.equal(result.priceUsdt, "0.00000039");
  assert.equal(result.quoteCurrency, "USDT");
  assert.equal(result.oraclePublished, true);
});

test("uses a corroborated direct TRON/USDT pool when the simple price endpoint fails", async () => {
  let singleProviderCalls = 0;
  const result = await resolveTokenMarketPrice({
    contractAddress,
    network: "mainnet",
    tokenConfig: { priceSource: "geckoterminal" },
    discoverFn: async () => ({
      eligible: true,
      marketPriceUsd: "0.00000038",
      pools: [{
        eligible: true,
        sourceAgreement: true,
        independentSources: ["geckoterminal", "dexscreener"],
        reserveUsd: 4000000,
        volume24hUsd: 4900,
        transactions24h: 25,
        marketPriceUsd: "0.00000038",
        marketPriceUsdt: "0.00000039",
        poolAddress: "TLKyq7eJ4YKbs3TGEvoBJWkAXWYQKWo2Nn",
        lastTradeAt: "2026-12-30T00:00:00.000Z"
      }]
    }),
    singleSourceFn: async () => {
      singleProviderCalls++;
      return { priceUsd: null, source: "geckoterminal", unavailableReason: "The market-price provider returned HTTP 404" };
    }
  });
  assert.equal(result.priceUsd, "0.00000038");
  assert.equal(result.source, "geckoterminal+dexscreener");
  assert.equal(result.verificationLevel, "cross_provider");
  assert.deepEqual(result.independentSources, ["geckoterminal", "dexscreener"]);
  assert.equal(result.quoteCurrency, "USD");
  assert.equal(result.priceUsdt, "0.00000039");
  assert.equal(result.poolAddress, "TLKyq7eJ4YKbs3TGEvoBJWkAXWYQKWo2Nn");
  assert.equal(result.onChainVerified, false);
  assert.equal(result.oracleEligible, false);
  assert.equal(singleProviderCalls, 0);
});

test("uses an exact-contract single-provider quote only as a marked fallback", async () => {
  const result = await resolveTokenMarketPrice({
    contractAddress,
    network: "mainnet",
    tokenConfig: {},
    discoverFn: async () => ({ eligible: false, pools: [], unavailableReason: "No direct USDT pool passed policy" }),
    singleSourceFn: async () => ({ priceUsd: "0.25", source: "geckoterminal", updatedAt: "2026-12-30T00:00:00.000Z" })
  });
  assert.equal(result.priceUsd, "0.25");
  assert.equal(result.verificationLevel, "single_provider");
  assert.equal(result.onChainVerified, false);
  assert.equal(result.oracleEligible, false);
});

test("does not query TRON Mainnet pool discovery for a testnet profile", async () => {
  let discoveryCalls = 0;
  const result = await resolveTokenMarketPrice({
    contractAddress,
    network: "nile",
    tokenConfig: {},
    discoverFn: async () => { discoveryCalls++; throw new Error("must not run"); },
    singleSourceFn: async () => ({ priceUsd: null, source: "geckoterminal", unavailableReason: "not listed" })
  });
  assert.equal(discoveryCalls, 0);
  assert.equal(result.verificationLevel, "unavailable");
  assert.equal(result.priceUsd, null);
});

test("preserves both discovery and provider failure reasons when no price is available", async () => {
  const result = await resolveTokenMarketPrice({
    contractAddress,
    network: "mainnet",
    tokenConfig: {},
    discoverFn: async () => ({ eligible: false, pools: [], unavailableReason: "No corroborated USDT pool" }),
    singleSourceFn: async () => ({ priceUsd: null, source: "geckoterminal", unavailableReason: "HTTP 404" })
  });
  assert.equal(result.priceUsd, null);
  assert.match(result.unavailableReason, /No corroborated USDT pool/);
  assert.match(result.unavailableReason, /HTTP 404/);
});


test("uses a qualifying DEX-only direct USDT quote as a single-provider fallback", async () => {
 const result = await resolveTokenMarketPrice({
  contractAddress, network: "mainnet", tokenConfig: {},
  discoverFn: async () => ({
   eligible: false, pools: [],
   singleProviderFallback: {
    poolAddress: "TPOOL429", marketPriceUsd: "0.00000038",
    reserveUsd: 4000000, volume24hUsd: 4900, transactions24h: 25,
    independentSources: ["dexscreener"]
   }
  }),
  singleSourceFn: async () => {
   throw new Error("the fallback must not retry the throttled provider");
  }
 });
 assert.equal(result.priceUsd, "0.00000038");
 assert.equal(result.source, "dexscreener");
 assert.equal(result.verificationLevel, "single_provider");
 assert.deepEqual(result.independentSources, ["dexscreener"]);
 assert.equal(result.oracleEligible, false);
 assert.equal(result.onChainVerified, false);
 assert.match(result.unavailableReason, /one provider only/);
});

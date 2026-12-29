import test from "node:test";
import assert from "node:assert/strict";
import { resolveTokenMarketPrice, readPublishedOraclePrice, marketPriceConfigFor } from "../src/server/controllers/tokenController.js";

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
      { network: "mainnet", enabled: true, chainId: "tron-mainnet", rpcUrl: "https://api.trongrid.io" },
      { network: "edge-lab", enabled: true, chainId: "728126428", rpcUrl: "https://api.trongrid.io" }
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
    const customProfilePrice = await readPublishedOraclePrice({
      tronWeb, config: { network: "edge-lab", chainId: "728126428" }, tokenAddress: contractAddress
    });
    assert.equal(customProfilePrice.priceUsdt, "0.00000038", "Mainnet chain identity must work with an arbitrary Render profile label");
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
    tronWeb: { address: { toHex: value => String(value) } },
    verifyFn: async ({ candidatePools }) => ({
      pools: [{ verified: true, poolAddress: candidatePools[0].poolAddress,
        factoryAddress: "TFactory11111111111111111111111111111",
        onChainPriceUsdt: "0.00000039", reserveUsdt: "4000000",
        priceDeviationPct: "0.2", blockNumber: 123, verifiedAt: "2026-12-30T00:00:00.000Z" }]
    }),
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
  assert.equal(result.verificationLevel, "cross_verified");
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
    tronWeb: { address: { toHex: value => String(value) } },
    verifyFn: async ({ candidatePools }) => ({
      pools: [{ verified: true, poolAddress: candidatePools[0].poolAddress,
        factoryAddress: "TFactory11111111111111111111111111111",
        onChainPriceUsdt: "0.00000039", reserveUsdt: "4000000",
        priceDeviationPct: "0.2", blockNumber: 123, verifiedAt: "2026-12-30T00:00:00.000Z" }]
    }),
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
  assert.equal(result.source, "geckoterminal+dexscreener+tron-onchain");
  assert.equal(result.verificationLevel, "cross_verified");
  assert.deepEqual(result.independentSources, ["geckoterminal", "dexscreener", "tron-onchain-pair"]);
  assert.equal(result.quoteCurrency, "USD");
  assert.equal(result.priceUsdt, "0.00000039");
  assert.equal(result.poolAddress, "TLKyq7eJ4YKbs3TGEvoBJWkAXWYQKWo2Nn");
  assert.equal(result.onChainVerified, true);
  assert.equal(result.verificationLevel, "cross_verified");
  assert.equal(result.oracleEligible, false);
  assert.equal(singleProviderCalls, 0);
});

test("does not present an unverified single-provider quote as a market price", async () => {
  const result = await resolveTokenMarketPrice({
    contractAddress, network: "mainnet", tokenConfig: {},
    discoverFn: async () => ({ eligible: false, pools: [], unavailableReason: "No direct USDT pool passed policy" })
  });
  assert.equal(result.priceUsd, null);
  assert.equal(result.verificationLevel, "unavailable");
  assert.equal(result.oraclePublished, false);
  assert.equal(result.onChainVerified, false);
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

test("preserves the direct-pool discovery failure reason when no verified quote is available", async () => {
  const result = await resolveTokenMarketPrice({
    contractAddress, network: "mainnet", tokenConfig: {},
    discoverFn: async () => ({ eligible: false, pools: [], unavailableReason: "No corroborated USDT pool" })
  });
  assert.equal(result.priceUsd, null);
  assert.match(result.unavailableReason, /No corroborated USDT pool/);
});


test("does not use a DEX-only fallback when GeckoTerminal is rate limited", async () => {
 const result = await resolveTokenMarketPrice({
  contractAddress, network: "mainnet", tokenConfig: {},
  discoverFn: async () => ({
   eligible: false, pools: [],
   singleProviderFallback: {
    poolAddress: "TPOOL429", marketPriceUsd: "0.00000038",
    reserveUsd: 4000000, volume24hUsd: 4900, transactions24h: 25,
    independentSources: ["dexscreener"]
   }
  })
 });
 assert.equal(result.priceUsd, null);
 assert.equal(result.verificationLevel, "unavailable");
 assert.equal(result.oraclePublished, false);
});


test("cross-verifies a DEX-only USDT reserve quote on-chain when GeckoTerminal is throttled", async () => {
 const result = await resolveTokenMarketPrice({
  contractAddress, network: "mainnet", tokenConfig: {},
  tronWeb: { address: { toHex: value => String(value) } },
  discoverFn: async () => ({
   eligible: false, pools: [], marketPriceUsd: null,
   dexOnlyPools: [{
    poolAddress: "TLKyq7eJ4YKbs3TGEvoBJWkAXWYQKWo2Nn",
    dex: "sunswap", reserveUsd: 4000000, volume24hUsd: 4900,
    transactions24h: 25, independentSources: ["dexscreener"],
    eligible: true, sourceAgreement: false, onChainQuoteOnly: true,
    marketPriceUsd: null, marketPriceUsdt: null
   }]
  }),
  verifyFn: async ({ candidatePools }) => ({
   verified: true, pools: [{
    verified: true, poolAddress: candidatePools[0].poolAddress,
    factoryAddress: "TKWJdrQkqHisa1X8HUdHEfREvTzw4pMAaY",
    onChainQuoteOnly: true, onChainPriceUsdt: "0.00000038",
    reserveUsdt: "4000000", blockNumber: 456,
    verifiedAt: "2026-12-30T00:00:00.000Z"
   }]
  })
 });
 assert.equal(result.priceUsd, null);
 assert.equal(result.priceUsdt, "0.00000038");
 assert.equal(result.verificationLevel, "cross_verified");
 assert.equal(result.usdVerificationLevel, "unavailable");
 assert.deepEqual(result.independentSources, ["dexscreener", "tron-onchain-pair"]);
 assert.equal(result.oraclePublished, false);
 assert.equal(result.onChainVerified, true);
});


test("uses Mainnet pool pricing for an arbitrary Render profile label with Mainnet chain identity", async () => {
 let discoveredNetwork = null;
 const poolAddress = "TLKyq7eJ4YKbs3TGEvoBJWkAXWYQKWo2Nn";
 const result = await resolveTokenMarketPrice({
  contractAddress, network: "edge-lab",
  config: { network: "edge-lab", networkKind: "mainnet", chainId: "728126428" },
  tronWeb: { address: { toHex: value => String(value) } },
  oracleReaderFn: async () => null,
  discoverFn: async ({ network }) => {
   discoveredNetwork = network;
   return { pools: [{
    poolAddress, eligible: true, sourceAgreement: true,
    independentSources: ["geckoterminal", "dexscreener"],
    reserveUsd: 4000000, volume24hUsd: 4900, transactions24h: 25,
    marketPriceUsd: "0.00000038", marketPriceUsdt: "0.00000039"
   }] };
  },
  verifyFn: async ({ network, candidatePools }) => ({
   pools: [{ verified: true, poolAddress: candidatePools[0].poolAddress,
    factoryAddress: "TKWJdrQkqHisa1X8HUdHEfREvTzw4pMAaY",
    onChainPriceUsdt: "0.00000039", reserveUsdt: "4000000",
    verifiedAt: "2026-12-30T00:00:00.000Z", network }
   ]
  })
 });
 assert.equal(discoveredNetwork, "mainnet");
 assert.equal(result.verificationLevel, "cross_verified");
 assert.equal(result.priceUsd, "0.00000038");
});

test("uses TRON market API defaults for a custom-named Mainnet Render profile", () => {
  const result = marketPriceConfigFor({
    tokenConfig: {}, customToken: null, network: "edge-lab",
    config: { network: "edge-lab", networkKind: "mainnet", chainId: "728126428" }
  });
  assert.equal(result.priceSource, "geckoterminal");
  assert.equal(result.priceNetwork, "tron");
  assert.ok(result.priceApiUrl.includes("{network}"));
  assert.ok(result.priceApiUrl.includes("{addresses}"));
  assert.equal(result.priceUsd, null);
});

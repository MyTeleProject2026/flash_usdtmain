import test from "node:test";
import assert from "node:assert/strict";
import { verifyUsdtPoolCandidatesOnChain } from "../src/server/services/tronPoolVerifier.js";

const TOKEN = "T111111111111111111111111111111111";
const USDT = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
const FACTORY = "T222222222222222222222222222222222";
const PAIR = "T333333333333333333333333333333333";
const candidate = { poolAddress: PAIR, dex: "sunswap", eligible: true, sourceAgreement: true, marketPriceUsdt: "1" };

function mockWeb({ factoryPair = PAIR, token0 = TOKEN, token1 = USDT, reserve0 = "5000000000", reserve1 = "5000000000", bytecode = "60006000", factoryBytecode = "60006000", tokenDecimals = "6", usdtDecimals = "6" } = {}) {
  const web = {
    isAddress: value => /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(String(value)),
    address: { toHex: value => String(value).toLowerCase() },
    contract: async (_abi, address) => {
      if (address === FACTORY) return { getPair: () => ({ call: async () => factoryPair }) };
      if (address === TOKEN || address === USDT) return { decimals: () => ({ call: async () => address === TOKEN ? tokenDecimals : usdtDecimals }) };
      if (address === PAIR) return {
        token0: () => ({ call: async () => token0 }),
        token1: () => ({ call: async () => token1 }),
        getReserves: () => ({ call: async () => ({ _reserve0: reserve0, _reserve1: reserve1 }) })
      };
      throw new Error("unexpected contract");
    },
    trx: {
      getContract: async address => ({ bytecode: address === FACTORY ? factoryBytecode : bytecode }),
      getCurrentBlock: async () => ({ block_header: { raw_data: { number: 123 } } })
    }
  };
  return web;
}
const config = JSON.stringify([{ network: "mainnet", factoryAddress: FACTORY, dexId: "sunswap" }]);

test("verifies a corroborated pool against its configured factory and on-chain reserves", async () => {
  const result = await verifyUsdtPoolCandidatesOnChain({
    contractAddress: TOKEN, network: "mainnet", candidatePools: [candidate],
    tronWeb: mockWeb(), factoryConfigJson: config
  });
  assert.equal(result.verified, true);
  assert.equal(result.oracleEligible, false);
  assert.equal(result.verifiedPoolCount, 1);
  assert.equal(result.pools[0].blockNumber, 123);
  assert.equal(result.pools[0].onChainPriceUsdt, "1");
});

test("rejects a configured factory address with no deployed bytecode", async () => {
  const result = await verifyUsdtPoolCandidatesOnChain({
    contractAddress: TOKEN, network: "mainnet", candidatePools: [{ ...candidate, marketPriceUsdt: "1.0006" }],
    tronWeb: mockWeb({ factoryBytecode: "0x" }), factoryConfigJson: config
  });
  assert.equal(result.verified, false);
  assert.equal(result.verifiedPoolCount, 0);
});

test("rejects a candidate not returned by the configured factory", async () => {
  const result = await verifyUsdtPoolCandidatesOnChain({
    contractAddress: TOKEN, network: "mainnet", candidatePools: [{ ...candidate, marketPriceUsdt: "1.0002" }],
    tronWeb: mockWeb({ factoryPair: "T444444444444444444444444444444444" }),
    factoryConfigJson: config
  });
  assert.equal(result.verified, false);
});

test("rejects pair contracts with incorrect token addresses", async () => {
  const result = await verifyUsdtPoolCandidatesOnChain({
    contractAddress: TOKEN, network: "mainnet", candidatePools: [{ ...candidate, marketPriceUsdt: "1.0003" }],
    tronWeb: mockWeb({ token1: "T555555555555555555555555555555555" }),
    factoryConfigJson: config
  });
  assert.equal(result.verified, false);
});

test("rejects insufficient on-chain USDT reserves", async () => {
  const result = await verifyUsdtPoolCandidatesOnChain({
    contractAddress: TOKEN, network: "mainnet", candidatePools: [{ ...candidate, marketPriceUsdt: "1.0004" }],
    tronWeb: mockWeb({ reserve1: "1000000" }), factoryConfigJson: config
  });
  assert.equal(result.verified, false);
});

test("rejects a reserve price that disagrees with the market quote", async () => {
  const result = await verifyUsdtPoolCandidatesOnChain({
    contractAddress: TOKEN, network: "mainnet", candidatePools: [{ ...candidate, marketPriceUsdt: "2" }],
    tronWeb: mockWeb(), factoryConfigJson: config
  });
  assert.equal(result.verified, false);
});

test("does not claim testnet support", async () => {
  const result = await verifyUsdtPoolCandidatesOnChain({
    contractAddress: TOKEN, network: "nile", candidatePools: [candidate],
    tronWeb: mockWeb(), factoryConfigJson: config
  });
  assert.equal(result.supported, false);
  assert.equal(result.oracleEligible, false);
});

test("does not verify a pool that failed market-data eligibility", async () => {
  const result = await verifyUsdtPoolCandidatesOnChain({
    contractAddress: TOKEN, network: "mainnet",
    candidatePools: [{ ...candidate, eligible: false }],
    tronWeb: mockWeb(), factoryConfigJson: config
  });
  assert.equal(result.verified, false);
  assert.match(result.pools[0].reason, /did not pass market-data eligibility/);
});


test("reuses a recent verification result without repeating RPC reads", async () => {
  let factoryCalls = 0;
  const web = mockWeb();
  const originalContract = web.contract;
  web.contract = async (...args) => {
    if (args[1] === FACTORY) factoryCalls++;
    return originalContract(...args);
  };
  const cacheTestCandidate = { ...candidate, marketPriceUsdt: "1.0001" };
  const args = { contractAddress: TOKEN, network: "mainnet", candidatePools: [cacheTestCandidate], tronWeb: web, factoryConfigJson: config };
  const first = await verifyUsdtPoolCandidatesOnChain(args);
  const callsAfterFirst = factoryCalls;
  const second = await verifyUsdtPoolCandidatesOnChain(args);
  assert.equal(first.cache.hit, false);
  assert.equal(second.cache.hit, true);
  assert.equal(factoryCalls, callsAfterFirst);
});

test("caps the number of candidates checked per public request", async () => {
  const manyCandidates = Array.from({ length: 25 }, (_, index) => ({
    ...candidate, poolAddress: "T" + String(index + 1).padStart(33, "1")
  }));
  const result = await verifyUsdtPoolCandidatesOnChain({
    contractAddress: TOKEN, network: "mainnet", candidatePools: manyCandidates,
    tronWeb: mockWeb({ factoryPair: "T999999999999999999999999999999999" }), factoryConfigJson: config
  });
  assert.equal(result.pools.length, 20);
  assert.equal(result.truncatedCandidateCount, 5);
});

test("deduplicates repeated factory addresses before source verification", async () => {
  let factoryReads = 0;
  const web = mockWeb();
  const originalGetContract = web.trx.getContract;
  web.trx.getContract = async address => {
    if (address === FACTORY) factoryReads++;
    return originalGetContract(address);
  };
  const duplicateConfig = JSON.stringify([
    { network: "mainnet", factoryAddress: FACTORY, dexId: "sunswap" },
    { network: "mainnet", factoryAddress: FACTORY, dexId: "sunswap" }
  ]);
  const result = await verifyUsdtPoolCandidatesOnChain({
    contractAddress: TOKEN, network: "mainnet",
    candidatePools: [{ ...candidate, marketPriceUsdt: "1.0005" }],
    tronWeb: web, factoryConfigJson: duplicateConfig
  });
  assert.equal(result.verifiedPoolCount, 1);
  assert.equal(factoryReads, 1);
});

test("calculates reserve price correctly for an 18-decimal token", async () => {
  const result = await verifyUsdtPoolCandidatesOnChain({
    contractAddress: TOKEN, network: "mainnet",
    candidatePools: [{ ...candidate, marketPriceUsdt: "1.0008" }],
    tronWeb: mockWeb({
      reserve0: "1000000000000000000", reserve1: "1000000",
      tokenDecimals: "18", usdtDecimals: "6"
    }),
    minimumUsdtReserve: "1",
    factoryConfigJson: config
  });
  assert.equal(result.verified, true);
  assert.equal(result.pools[0].onChainPriceUsdt, "1");
  assert.equal(result.pools[0].reserveUsdt, "1");
});

test("rejects market prices with more precision than the fixed-point scale", async () => {
  const result = await verifyUsdtPoolCandidatesOnChain({
    contractAddress: TOKEN, network: "mainnet",
    candidatePools: [{ ...candidate, marketPriceUsdt: "1.0000000000000000001" }],
    tronWeb: mockWeb(), factoryConfigJson: config
  });
  assert.equal(result.verified, false);
  assert.match(result.pools[0].reason, /market price is invalid/);
});

test("does not trust a factory without an explicit operator DEX venue identity", async () => {
  const result = await verifyUsdtPoolCandidatesOnChain({
    contractAddress: TOKEN, network: "mainnet", candidatePools: [{ ...candidate, marketPriceUsdt: "1.0007" }],
    tronWeb: mockWeb(),
    factoryConfigJson: JSON.stringify([{ network: "mainnet", factoryAddress: FACTORY }])
  });
  assert.equal(result.verified, false);
  assert.equal(result.verifiedPoolCount, 0);
});

test("accepts the tron network alias for Mainnet factory configuration", async () => {
  const result = await verifyUsdtPoolCandidatesOnChain({
    contractAddress: TOKEN, network: "tron", candidatePools: [candidate],
    tronWeb: mockWeb(), factoryConfigJson: config
  });
  assert.equal(result.verified, true);
  assert.equal(result.verifiedPoolCount, 1);
});

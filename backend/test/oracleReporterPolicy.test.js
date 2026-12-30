import test from "node:test";
import assert from "node:assert/strict";
import { buildOracleProvenanceDigest, convertTwapPriceToOracleUnits } from "../src/server/services/oracleReporterPolicy.js";

test("converts 18-decimal TWAP prices to the oracle's 8-decimal units", () => {
  assert.equal(convertTwapPriceToOracleUnits("1000000000000000000"), "100000000");
  assert.equal(convertTwapPriceToOracleUnits("1234567890123456789"), "123456789");
});

test("rejects zero, malformed, and sub-precision prices", () => {
  assert.throws(() => convertTwapPriceToOracleUnits("0"), /positive/);
  assert.throws(() => convertTwapPriceToOracleUnits("1"), /precision/);
  assert.throws(() => convertTwapPriceToOracleUnits("not-a-number"), /integer string/);
});

test("creates deterministic 32-byte provenance digest", () => {
  const input = {
    tokenAddress: "TToken",
    priceScaled: "1000000000000000000",
    observationTimestamp: 2000000000,
    pools: [
      { poolAddress: "TPoolB", factoryAddress: "TFactoryB", dex: "venue-b", twapPriceScaled: "101", blockTimestamp: 1999999900, twapWindowSeconds: 1800, deviationPct: 1 },
      { poolAddress: "TPoolA", factoryAddress: "TFactoryA", dex: "venue-a", twapPriceScaled: "100", blockTimestamp: 1999999800, twapWindowSeconds: 1800, deviationPct: 0 }
    ]
  };
  const digest = buildOracleProvenanceDigest(input);
  assert.match(digest, /^0x[0-9a-f]{64}$/);
  assert.equal(digest, buildOracleProvenanceDigest({ ...input, pools: [...input.pools].reverse() }));
});

test("provenance digest requires distinct configured DEX venues", () => {
  const input = {
    tokenAddress: "TToken",
    priceScaled: "1000000000000000000",
    observationTimestamp: 2000000000,
    pools: [
      { poolAddress: "TPoolA", factoryAddress: "TFactoryA", dex: "same-venue", twapPriceScaled: "100", blockTimestamp: 1999999800, twapWindowSeconds: 1800, deviationPct: 0 },
      { poolAddress: "TPoolB", factoryAddress: "TFactoryB", dex: "same-venue", twapPriceScaled: "101", blockTimestamp: 1999999900, twapWindowSeconds: 1800, deviationPct: 1 }
    ]
  };
  assert.throws(() => buildOracleProvenanceDigest(input), /distinct factories and DEX venues/);
});

test("provenance digest requires a venue identity for every pool", () => {
  const input = {
    tokenAddress: "TToken",
    priceScaled: "1000000000000000000",
    observationTimestamp: 2000000000,
    pools: [
      { poolAddress: "TPoolA", factoryAddress: "TFactoryA", dex: "venue-a", twapPriceScaled: "100", blockTimestamp: 1999999800, twapWindowSeconds: 1800, deviationPct: 0 },
      { poolAddress: "TPoolB", factoryAddress: "TFactoryB", dex: "", twapPriceScaled: "101", blockTimestamp: 1999999900, twapWindowSeconds: 1800, deviationPct: 1 }
    ]
  };
  assert.throws(() => buildOracleProvenanceDigest(input), /distinct factories and DEX venues/);
});

test("provenance digest rejects non-positive or malformed fixed-point prices", () => {
  const input = {
    tokenAddress: "TToken",
    priceScaled: "0",
    observationTimestamp: 2000000000,
    pools: [
      { poolAddress: "TPoolA", factoryAddress: "TFactoryA", dex: "venue-a", twapPriceScaled: "100", blockTimestamp: 1999999800, twapWindowSeconds: 1800, deviationPct: 0 },
      { poolAddress: "TPoolB", factoryAddress: "TFactoryB", dex: "venue-b", twapPriceScaled: "101", blockTimestamp: 1999999900, twapWindowSeconds: 1800, deviationPct: 1 }
    ]
  };
  assert.throws(() => buildOracleProvenanceDigest(input), /positive fixed-point prices/);
  assert.throws(() => buildOracleProvenanceDigest({ ...input, priceScaled: "1.2" }), /positive fixed-point prices/);
});

test("provenance digest rejects duplicate pools and invalid observation metadata", () => {
  const poolA = { poolAddress: "TPoolA", factoryAddress: "TFactoryA", dex: "venue-a", twapPriceScaled: "100", blockTimestamp: 1999999800, twapWindowSeconds: 1800, deviationPct: 0 };
  const poolB = { poolAddress: "TPoolB", factoryAddress: "TFactoryB", dex: "venue-b", twapPriceScaled: "101", blockTimestamp: 1999999900, twapWindowSeconds: 1800, deviationPct: 1 };
  const input = { tokenAddress: "TToken", priceScaled: "100", observationTimestamp: 2000000000, pools: [poolA, poolB] };
  assert.throws(() => buildOracleProvenanceDigest({ ...input, pools: [poolA, { ...poolB, poolAddress: "TPoolA" }] }), /positive fixed-point prices/);
  assert.throws(() => buildOracleProvenanceDigest({ ...input, pools: [poolA, { ...poolB, twapWindowSeconds: 0 }] }), /positive fixed-point prices/);
  assert.throws(() => buildOracleProvenanceDigest({ ...input, pools: [poolA, { ...poolB, deviationPct: Number.NaN }] }), /positive fixed-point prices/);
});

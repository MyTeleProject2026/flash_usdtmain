import test from "node:test";
import assert from "node:assert/strict";
import { aggregateVerifiedPoolTwaps } from "../src/server/services/oracleTwapAggregation.js";

const now = 2_000_000_000;
const observation = (poolAddress, factoryAddress, twapFromPrevious, extra = {}) => ({
  network: "mainnet", onChainVerified: true, marketSourceCount: 2, poolAddress, factoryAddress, dex: factoryAddress,
  twapFromPrevious, blockTimestamp: now - 60, twapWindowSeconds: 1800, ...extra
});

test("aggregates fresh verified TWAPs from independent factory contracts", () => {
  const result = aggregateVerifiedPoolTwaps({
    nowSeconds: now,
    observations: [
      observation("pool-a", "factory-a", "1000000000000000000"),
      observation("pool-b", "factory-b", "1020000000000000000")
    ]
  });
  assert.equal(result.eligibleForReporter, true);
  assert.equal(result.oracleEligible, false);
  assert.equal(result.sourceCount, 2);
  assert.equal(result.poolCount, 2);
  assert.equal(result.medianPriceScaled, "1010000000000000000");
});

test("refuses multiple pools controlled by only one factory", () => {
  const result = aggregateVerifiedPoolTwaps({
    nowSeconds: now,
    observations: [
      observation("pool-a", "same-factory", "100"),
      observation("pool-b", "same-factory", "101")
    ]
  });
  assert.equal(result.eligibleForReporter, false);
  assert.equal(result.sourceCount, 1);
});

test("rejects stale, unverified, future, and out-of-window observations", () => {
  const result = aggregateVerifiedPoolTwaps({
    nowSeconds: now,
    observations: [
      observation("pool-a", "factory-a", "100", { blockTimestamp: now - 1000 }),
      observation("pool-b", "factory-b", "100", { onChainVerified: false }),
      observation("pool-c", "factory-c", "100", { blockTimestamp: now + 1 }),
      observation("pool-d", "factory-d", "100", { twapWindowSeconds: 10 })
    ]
  });
  assert.equal(result.eligibleForReporter, false);
  assert.equal(result.rejected.length, 4);
});

test("rejects a pool far from the cross-pool median", () => {
  const result = aggregateVerifiedPoolTwaps({
    nowSeconds: now,
    observations: [
      observation("pool-a", "factory-a", "1000000000000000000"),
      observation("pool-b", "factory-b", "1010000000000000000"),
      observation("pool-c", "factory-c", "3000000000000000000"),
      observation("pool-d", "factory-d", "3100000000000000000")
    ]
  });
  assert.equal(result.eligibleForReporter, false);
  assert.equal(result.poolCount, 0);
  assert.match(result.reason, /Too few independent pools/);
});

test("rejects duplicate pool rows", () => {
  const result = aggregateVerifiedPoolTwaps({
    nowSeconds: now,
    observations: [
      observation("pool-a", "factory-a", "100"),
      observation("pool-a", "factory-b", "101"),
      observation("pool-b", "factory-a", "100")
    ]
  });
  assert.equal(result.eligibleForReporter, false);
  assert.ok(result.rejected.some(item => /Duplicate pool/.test(item.reason)));
});

test("refuses two factory addresses claiming the same DEX venue", () => {
  const result = aggregateVerifiedPoolTwaps({
    nowSeconds: now,
    observations: [
      observation("pool-a", "factory-a", "1000000000000000000", { dex: "same-venue" }),
      observation("pool-b", "factory-b", "1010000000000000000", { dex: "same-venue" })
    ]
  });
  assert.equal(result.eligibleForReporter, false);
  assert.equal(result.factoryCount, 2);
  assert.equal(result.venueCount, 1);
  assert.equal(result.sourceCount, 1);
});

test("rejects observations without a configured venue identity", () => {
  const result = aggregateVerifiedPoolTwaps({
    nowSeconds: now,
    observations: [
      observation("pool-a", "factory-a", "1000000000000000000", { dex: "" }),
      observation("pool-b", "factory-b", "1010000000000000000", { dex: "venue-b" })
    ]
  });
  assert.equal(result.eligibleForReporter, false);
  assert.ok(result.rejected.some(item => /venue identity/.test(item.reason)));
});

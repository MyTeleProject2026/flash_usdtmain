import test from "node:test";
import assert from "node:assert/strict";
import { calculateV2Twap, medianTwapPrice } from "../src/server/services/v2Twap.js";

const Q112 = 1n << 112n;

test("calculates a token0-to-token1 TWAP with decimal normalization", () => {
  const cumulative = 2n * Q112 * 1800n;
  const result = calculateV2Twap({
    olderCumulative: "0", newerCumulative: cumulative.toString(),
    olderTimestamp: 1000, newerTimestamp: 2800,
    tokenIsToken0: true, tokenDecimals: 6, quoteDecimals: 6
  });
  assert.equal(result.price, "2000000000000000000");
  assert.equal(result.elapsedSeconds, 1800);
  assert.equal(result.direction, "price0");
});

test("calculates token1-to-token0 price using the opposite cumulative accumulator", () => {
  const cumulative = Q112 / 2n * 3600n;
  const result = calculateV2Twap({
    olderCumulative: "0", newerCumulative: cumulative.toString(),
    olderTimestamp: 10, newerTimestamp: 3610,
    tokenIsToken0: false, tokenDecimals: 18, quoteDecimals: 6
  });
  assert.equal(result.price, "500000000000000000000000000000");
  assert.equal(result.direction, "price1");
});

test("handles uint32 timestamp rollover", () => {
  const start = (1n << 32n) - 900n;
  const end = 900n;
  const elapsed = 1800n;
  const result = calculateV2Twap({
    olderCumulative: "0", newerCumulative: (Q112 * elapsed).toString(),
    olderTimestamp: start.toString(), newerTimestamp: end.toString(),
    tokenIsToken0: true, tokenDecimals: 6, quoteDecimals: 6
  });
  assert.equal(result.price, "1000000000000000000");
  assert.equal(result.elapsedSeconds, 1800);
});

test("handles uint256 cumulative accumulator rollover", () => {
  const oldValue = (1n << 256n) - Q112 * 1800n;
  const result = calculateV2Twap({
    olderCumulative: oldValue.toString(), newerCumulative: "0",
    olderTimestamp: 1, newerTimestamp: 1801,
    tokenIsToken0: true, tokenDecimals: 6, quoteDecimals: 6
  });
  assert.equal(result.price, "1000000000000000000");
});

test("rejects observations that are too close, stale, or unchanged", () => {
  const base = {
    olderCumulative: "0", newerCumulative: Q112.toString(),
    olderTimestamp: 100, newerTimestamp: 200,
    tokenIsToken0: true, tokenDecimals: 6, quoteDecimals: 6
  };
  assert.throws(() => calculateV2Twap(base), /outside the permitted/);
  assert.throws(() => calculateV2Twap({ ...base, newerTimestamp: 100 + 90000 }), /outside the permitted/);
  assert.throws(() => calculateV2Twap({ ...base, newerCumulative: "0", newerTimestamp: 1900 }), /did not advance/);
});

test("normalizes token and quote decimals", () => {
  const result = calculateV2Twap({
    olderCumulative: "0", newerCumulative: (Q112 * 1800n).toString(),
    olderTimestamp: 0, newerTimestamp: 1800,
    tokenIsToken0: true, tokenDecimals: 18, quoteDecimals: 6
  });
  assert.equal(result.price, "1000000000000000000000000000000");
});

test("takes a median only after the required number of pool TWAPs", () => {
  assert.equal(medianTwapPrice(["100", "300", "200"]), "200");
  assert.equal(medianTwapPrice(["100", "300"]), "200");
  assert.throws(() => medianTwapPrice(["100"], { minimumPools: 2 }), /Insufficient/);
});

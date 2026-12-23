import test from "node:test";
import assert from "node:assert/strict";
import { getConfiguredTokenPrice, formatUsdValue } from "../src/server/controllers/tokenController.js";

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
  assert.equal(formatUsdValue("1250500000", 6, "1"), "$1,250.50");
  assert.equal(formatUsdValue("1234567", 6, "1"), "$1.23");
  assert.equal(formatUsdValue("1", 6, "1"), "$0.00");
  assert.equal(formatUsdValue("2500000", 6, "0.5"), "$1.25");
});

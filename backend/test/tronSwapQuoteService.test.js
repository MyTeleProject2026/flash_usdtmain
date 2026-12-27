import test from "node:test";
import assert from "node:assert/strict";
import { validateUniversalRouterQuote, getUniversalRouterQuote } from "../src/server/services/tronSwapQuoteService.js";

const from = "TNUC9Qb1rRpS5CbWLmNMxXBjyFoydXjWFR";
const to = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
const route = (overrides = {}) => ({
  tokens: [from, to], amountInRaw: "1000000", amountOutRaw: "995000",
  amountOutMinimumRaw: "990025", amountOut: "0.995", inUsd: "1",
  outUsd: "0.995", impact: "-0.005", fee: "0.003",
  poolVersions: ["v2"], poolFees: ["3000", "0"], poolKeys: [{ token0: from, token1: to, fee: 3000, hooks: from, parameters: "0x" + "0".repeat(64) }], symbols: ["WTRX", "USDT"],
  containsUnverifiedHook: false, ...overrides
});

test("accepts only exact token route and exact input amount", () => {
  const result = validateUniversalRouterQuote({ code: 0, data: [route()] }, { fromToken: from, toToken: to, amountIn: "1000000" });
  assert.equal(result.length, 1);
  assert.equal(result[0].amountOutRaw, "995000");
});

test("rejects wrong token endpoints, stale input and unverified hooks", () => {
  assert.throws(() => validateUniversalRouterQuote({ code: 0, data: [
    route({ tokens: [to, from] }),
    route({ amountInRaw: "1000001" }),
    route({ containsUnverifiedHook: true })
  ] }, { fromToken: from, toToken: to, amountIn: "1000000" }), /no usable route/);
});

test("rejects a minimum output that ignores the requested slippage floor", () => {
  assert.throws(() => validateUniversalRouterQuote({ code: 0, data: [route({ amountOutMinimumRaw: "980000" })] }, {
    fromToken: from, toToken: to, amountIn: "1000000", slippageBips: 50
  }), /no usable route/);
});

test("rejects minimum output greater than quoted output", () => {
  assert.throws(() => validateUniversalRouterQuote({ code: 0, data: [route({ amountOutMinimumRaw: "995001" })] }, {
    fromToken: from, toToken: to, amountIn: "1000000"
  }), /no usable route/);
});

test("requests a read-only quote and validates the response", async () => {
  let requested;
  const result = await getUniversalRouterQuote({
    fromToken: from, toToken: to, amountIn: "1000000", apiBaseUrl: "https://open.sun.io",
    fetchImpl: async url => {
      requested = new URL(url);
      return { ok: true, json: async () => ({ code: 0, data: [route()] }) };
    }
  });
  assert.equal(requested.pathname, "/apiv2/quote/swap/routerUniversal");
  assert.equal(requested.searchParams.get("slippageBips"), "50");
  assert.equal(requested.searchParams.get("includeUnverifiedV4Hook"), "false");
  assert.equal(result[0].amountOutRaw, "995000");
});

test("requires an explicit quote API URL and never falls back to a provider", async () => {
  await assert.rejects(
    getUniversalRouterQuote({ fromToken: from, toToken: to, amountIn: "1000000", apiBaseUrl: "" }),
    error => error.status === 503 && /no quote-provider fallback/.test(error.message)
  );
});

test("rejects non-HTTPS quote API URLs", async () => {
  await assert.rejects(
    getUniversalRouterQuote({ fromToken: from, toToken: to, amountIn: "1000000", apiBaseUrl: "http://open.sun.io" }),
    /official HTTPS SUN.io endpoint/
  );
});

test("rejects non-SUN quote hosts even when HTTPS is used", async () => {
  await assert.rejects(
    getUniversalRouterQuote({ fromToken: from, toToken: to, amountIn: "1000000", apiBaseUrl: "https://quotes.example.com" }),
    /official HTTPS SUN.io endpoint/
  );
});

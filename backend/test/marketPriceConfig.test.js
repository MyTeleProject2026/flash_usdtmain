import test from "node:test";
import assert from "node:assert/strict";
import { marketPriceConfigFor, resolveCustomTokenValuation } from "../src/server/controllers/tokenController.js";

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
  assert.equal(result.priceSource, "none");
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

test("preserves an explicit user-registered token valuation", () => {
  const result = marketPriceConfigFor({
    tokenConfig: null,
    customToken: { priceSource: "operator-configured", priceUsd: "1.00", priceIsExplicit: true },
    network: "mainnet",
    globalMarketSource: "geckoterminal",
    globalPriceNetwork: "tron"
  });
  assert.equal(result.priceSource, "operator-configured");
  assert.equal(result.priceUsd, "1.00");
});

test("custom token registration has no inherited fixed quote by default", () => {
  assert.deepEqual(resolveCustomTokenValuation({}), { priceSource: "none", priceUsd: null, priceIsExplicit: false });
});

test("custom token registration accepts an explicit informational USD estimate", () => {
  assert.deepEqual(resolveCustomTokenValuation({ priceUsd: "1.00" }), {
    priceSource: "operator-configured", priceUsd: "1.00", priceIsExplicit: true
  });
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
  assert.equal(result.priceSource, "none");
  assert.equal(result.priceUsd, null);
});

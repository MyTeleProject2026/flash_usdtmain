import test from "node:test";
import assert from "node:assert/strict";
import { effectiveMarketPriceConfig } from "../src/server/controllers/tokenController.js";

const deployment = {
  network: "nile",
  customTokenPriceSource: "geckoterminal",
  customTokenPriceEnabled: true,
  customTokenPriceNetwork: "tron",
  customTokenPriceApiUrl: "https://prices.invalid/{addresses}",
};

test("explicit per-token priceSource none remains disabled", () => {
  const result = effectiveMarketPriceConfig(
    { contractAddress: "TExample", priceSource: "none" },
    deployment,
  );
  assert.equal(result.priceSource, "none");
  assert.equal(result.priceEnabled, false);
});

test("explicit per-token disabled source is not replaced by deployment pricing", () => {
  const result = effectiveMarketPriceConfig(
    { contractAddress: "TExample", priceSource: "disabled" },
    deployment,
  );
  assert.equal(result.priceSource, "none");
  assert.equal(result.priceEnabled, false);
});

test("tokens without an explicit source inherit the custom-token market provider", () => {
  const result = effectiveMarketPriceConfig(
    { contractAddress: "TExample", marketPriceEnabled: true },
    deployment,
  );
  assert.equal(result.priceSource, "geckoterminal");
  assert.equal(result.priceEnabled, true);
  assert.equal(result.priceApiUrl, deployment.customTokenPriceApiUrl);
});

test("user market-price opt-out overrides the deployment provider", () => {
  const result = effectiveMarketPriceConfig(
    null,
    deployment,
    { contractAddress: "TExample", marketPriceEnabled: false },
  );
  assert.equal(result.priceSource, "none");
  assert.equal(result.priceEnabled, false);
});

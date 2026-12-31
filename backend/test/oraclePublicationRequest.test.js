import test from "node:test";
import assert from "node:assert/strict";
import OraclePublicationRequest from "../src/server/models/OraclePublicationRequest.js";

test("Oracle publication requests are unique per network and token", () => {
  const indexes = OraclePublicationRequest.schema.indexes();
  assert.ok(indexes.some(([keys, options]) =>
    keys.network === 1 && keys.tokenAddress === 1 && options.unique === true
  ));
});

test("Oracle publication request lifecycle is constrained", () => {
  const status = OraclePublicationRequest.schema.path("status");
  assert.deepEqual(status.enumValues, [
    "pending_observation",
    "observing",
    "awaiting_reporter",
    "published",
    "rejected"
  ]);
});

test("Oracle publication request requires valid token precision", () => {
  const decimals = OraclePublicationRequest.schema.path("tokenDecimals");
  assert.equal(decimals.isRequired, true);
  assert.equal(decimals.options.min, 0);
  assert.equal(decimals.options.max, 30);
});

test("Oracle publication request defaults to pending observation", () => {
  const request = new OraclePublicationRequest({
    network: "mainnet",
    tokenAddress: "41aabbcc",
    tokenDecimals: 6
  });
  assert.equal(request.status, "pending_observation");
  assert.equal(request.requestCount, 1);
});

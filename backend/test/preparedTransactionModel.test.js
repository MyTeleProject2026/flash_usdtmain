import test from "node:test";
import assert from "node:assert/strict";
import PreparedTransaction from "../src/server/models/PreparedTransaction.js";

test("prepared transaction expiry is indexed but never uses MongoDB TTL deletion", () => {
  const expiryIndex = PreparedTransaction.schema.indexes().find(([keys]) => keys.expiresAt === 1);
  assert.ok(expiryIndex, "expiresAt should remain indexed for expiry queries");
  assert.equal(expiryIndex[1]?.expireAfterSeconds, undefined,
    "signing expiry must not delete permanent transaction history");
});

import test from "node:test";
import assert from "node:assert/strict";
import { classifyConfirmedReceipt } from "../src/server/services/tronService.js";

test("marks an explicit SUCCESS receipt confirmed", () => {
  assert.equal(classifyConfirmedReceipt("SUCCESS"), "confirmed");
});

test("keeps missing and unknown receipt results pending", () => {
  assert.equal(classifyConfirmedReceipt(undefined), "pending");
  assert.equal(classifyConfirmedReceipt(""), "pending");
  assert.equal(classifyConfirmedReceipt("UNKNOWN"), "pending");
});

test("marks explicit contract execution errors failed", () => {
  assert.equal(classifyConfirmedReceipt("REVERT"), "failed");
  assert.equal(classifyConfirmedReceipt("OUT_OF_ENERGY"), "failed");
  assert.equal(classifyConfirmedReceipt("FAILED"), "failed");
});

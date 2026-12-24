import test from "node:test";
import assert from "node:assert/strict";
import { parseDemoUnits } from "../src/server/controllers/demoCreditController.js";

test("parses demo credit decimal amounts without floating point rounding", () => {
  assert.equal(parseDemoUnits("10.25", 6), "10250000");
  assert.equal(parseDemoUnits("0.000001", 6), "1");
  assert.equal(parseDemoUnits("7", 0), "7");
});

test("rejects invalid, zero, negative and over-precision demo credit amounts", () => {
  for (const value of ["", "0", "0.0", "-1", "1e6", "1,000", "abc"]) {
    assert.throws(() => parseDemoUnits(value, 6));
  }
  assert.throws(() => parseDemoUnits("1.0000001", 6), /decimal places/);
});

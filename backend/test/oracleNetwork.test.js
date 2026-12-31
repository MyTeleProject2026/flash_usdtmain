import test from "node:test";
import assert from "node:assert/strict";
import { isTronMainnetNetwork } from "../src/server/services/oracleNetwork.js";

test("TRON Mainnet collector accepts canonical and legacy network labels", () => {
  assert.equal(isTronMainnetNetwork("mainnet"), true);
  assert.equal(isTronMainnetNetwork("tron"), true);
  assert.equal(isTronMainnetNetwork("TRON"), true);
  assert.equal(isTronMainnetNetwork("nile"), false);
  assert.equal(isTronMainnetNetwork("shasta"), false);
  assert.equal(isTronMainnetNetwork(""), false);
});

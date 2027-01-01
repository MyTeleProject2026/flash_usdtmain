import test from "node:test";
import assert from "node:assert/strict";
import {
  isTronMainnetNetwork,
  normalizeOraclePublicationNetwork
} from "../src/server/services/oracleNetwork.js";

test("TRON Mainnet collector accepts canonical and legacy network labels", () => {
  assert.equal(isTronMainnetNetwork("mainnet"), true);
  assert.equal(isTronMainnetNetwork("tron"), true);
  assert.equal(isTronMainnetNetwork("TRON"), true);
  assert.equal(isTronMainnetNetwork("nile"), false);
  assert.equal(isTronMainnetNetwork("shasta"), false);
  assert.equal(isTronMainnetNetwork(""), false);
});

test("Oracle publication request normalizes tron and mainnet aliases only on Mainnet", () => {
  assert.equal(normalizeOraclePublicationNetwork("tron", "tron"), "mainnet");
  assert.equal(normalizeOraclePublicationNetwork("mainnet", "tron"), "mainnet");
  assert.equal(normalizeOraclePublicationNetwork("tron", "mainnet"), "mainnet");
  assert.equal(normalizeOraclePublicationNetwork("nile", "nile"), null);
  assert.equal(normalizeOraclePublicationNetwork("tron", "nile"), null);
  assert.equal(normalizeOraclePublicationNetwork("mainnet", "shasta"), null);
});

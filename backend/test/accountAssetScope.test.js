import test from "node:test";
import assert from "node:assert/strict";
import { resolveAccountWallet } from "../src/server/controllers/tokenController.js";

const registered = "TSPz5ULCfd4zbMUCfF337KWyia8F1F5kYR";
const another = "TQ8Y7z8X9aBcDeFgHiJkLmNoPqRsTuVwXy";
const web = {
  isAddress: value => typeof value === "string" && /^T[A-Za-z0-9]{33}$/.test(value),
  address: { toHex: value => value.toLowerCase() }
};

test("portfolio defaults to the authenticated account's registered wallet", () => {
  assert.equal(resolveAccountWallet({ user: { walletAddress: registered } }, web), registered);
});

test("portfolio accepts an explicitly supplied matching wallet", () => {
  assert.equal(resolveAccountWallet({ user: { walletAddress: registered } }, web, registered), registered);
});

test("portfolio rejects requests to read another wallet", () => {
  assert.throws(
    () => resolveAccountWallet({ user: { walletAddress: registered } }, web, another),
    error => error.status === 403
  );
});

test("portfolio rejects accounts without a valid registered wallet", () => {
  assert.throws(
    () => resolveAccountWallet({ user: {} }, web),
    error => error.status === 409
  );
});

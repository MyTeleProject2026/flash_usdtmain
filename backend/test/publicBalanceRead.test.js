import test from "node:test";
import assert from "node:assert/strict";
import { resolvePublicReadAddress, findIndexedTokenBalance } from "../src/server/controllers/tokenController.js";

const wallet = "T" + "a".repeat(33);
const otherWallet = "T" + "b".repeat(33);
const web = {
  isAddress: value => typeof value === "string" && /^T[a-z]{33}$/.test(value)
};

test("public balance and allowance reads can inspect another owner's address", () => {
  const req = { user: { walletAddress: wallet } };
  assert.equal(resolvePublicReadAddress(req, web, otherWallet), otherWallet);
});

test("public reads default to the authenticated account wallet when no address is supplied", () => {
  const req = { user: { walletAddress: wallet } };
  assert.equal(resolvePublicReadAddress(req, web, undefined), wallet);
});

test("public reads reject invalid addresses", () => {
  assert.throws(
    () => resolvePublicReadAddress({ user: { walletAddress: wallet } }, web, "not-a-tron-address"),
    error => error.status === 400 && /Valid TRON address/.test(error.message)
  );
});


test("indexed TRC-20 balance fallback matches contract addresses independent of case", () => {
  const web = { address: { toHex: value => String(value).toLowerCase() } };
  assert.equal(findIndexedTokenBalance({
    tokens: [{ contractAddress: "TContractAddress", rawBalance: "1234500" }],
    contractAddress: "tcontractaddress",
    tronWeb: web
  }), "1234500");
});

test("a missing indexed token row is not treated as a verified zero balance", () => {
  const web = { address: { toHex: value => String(value).toLowerCase() } };
  assert.equal(findIndexedTokenBalance({
    tokens: [{ contractAddress: "TAnotherContract", rawBalance: "42" }],
    contractAddress: "TTargetContract",
    tronWeb: web
  }), null);
});

test("indexed balance fallback rejects malformed provider quantities", () => {
  const web = { address: { toHex: value => String(value).toLowerCase() } };
  assert.throws(() => findIndexedTokenBalance({
    tokens: [{ contractAddress: "TTargetContract", rawBalance: "not-a-number" }],
    contractAddress: "TTargetContract",
    tronWeb: web
  }), /invalid raw token balance/);
});

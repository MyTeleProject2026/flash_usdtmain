import test from "node:test";
import assert from "node:assert/strict";
import { resolvePublicReadAddress } from "../src/server/controllers/tokenController.js";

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

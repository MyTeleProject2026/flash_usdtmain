import test from "node:test";
import assert from "node:assert/strict";
import { resolveAuthenticatedWalletAddress } from "../src/server/controllers/tokenController.js";

const registered = "TSPz5ULCfd4zbMUCfF337KWyia8F1F5kYR";
const other = "TA8iZ1k3h4r7o9p2q5w6e8u1v3x4y6z8ab";
const web = {
  isAddress: value => typeof value === "string" && /^T[A-Za-z0-9]{33}$/.test(value),
  address: { toHex: value => value.toLowerCase() }
};

test("asset reads default to the authenticated user's registered wallet", () => {
  assert.equal(resolveAuthenticatedWalletAddress({ user: { walletAddress: registered } }, web), registered);
});

test("asset reads accept an explicitly supplied matching wallet", () => {
  assert.equal(resolveAuthenticatedWalletAddress({ user: { walletAddress: registered } }, web, registered), registered);
});

test("asset reads reject a different wallet instead of exposing another account's portfolio", () => {
  assert.throws(
    () => resolveAuthenticatedWalletAddress({ user: { walletAddress: registered } }, web, other),
    error => error.status === 403 && /restricted to the wallet registered/.test(error.message)
  );
});

test("asset reads reject accounts without a registered valid wallet", () => {
  assert.throws(
    () => resolveAuthenticatedWalletAddress({ user: {} }, web),
    error => error.status === 409 && /No valid TRON wallet/.test(error.message)
  );
});

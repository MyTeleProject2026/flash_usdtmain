import test, { mock } from "node:test";
import assert from "node:assert/strict";
import User from "../src/server/models/User.js";
import { register, me } from "../src/server/controllers/authController.js";

function response() {
  return {
    statusCode: 200,
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

test("registration maps a MongoDB unique-index race to HTTP 409", async () => {
  const exists = mock.method(User, "exists", async () => false);
  const create = mock.method(User, "create", async () => {
    const error = new Error("duplicate key");
    error.code = 11000;
    throw error;
  });
  try {
    const res = response();
    await register({
      body: {
        name: "Wallet User",
        email: "wallet@example.com",
        password: "long-enough-password",
        walletAddress: "TSPz5ULCfd4zbMUCfF337KWyia8F1F5kYR"
      }
    }, res);
    assert.equal(res.statusCode, 409);
    assert.equal(res.body.message, "Email or TRON wallet address is already registered");
    assert.equal(exists.mock.callCount(), 1);
    assert.equal(create.mock.callCount(), 1);
  } finally {
    exists.mock.restore();
    create.mock.restore();
  }
});

test("current-user response includes the wallet address loaded by auth middleware", async () => {
  const res = response();
  await me({
    user: {
      _id: "65a000000000000000000099",
      name: "Wallet User",
      email: "wallet@example.com",
      walletAddress: "TSPz5ULCfd4zbMUCfF337KWyia8F1F5kYR"
    }
  }, res);
  assert.equal(res.body.user.walletAddress, "TSPz5ULCfd4zbMUCfF337KWyia8F1F5kYR");
});

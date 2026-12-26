import test, { mock } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import User from "../src/server/models/User.js";
import auth from "../src/server/middleware/auth.js";

function response() {
  return {
    statusCode: 200,
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

test("authenticated request loads walletAddress for /api/auth/me and wallet-scoped controllers", async () => {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = "test-jwt-secret-that-is-long-enough-for-tests";
  const id = "65a000000000000000000099";
  const walletAddress = "TSPz5ULCfd4zbMUCfF337KWyia8F1F5kYR";
  const user = { _id: id, name: "Wallet User", email: "wallet@example.com", walletAddress };
  let selectedFields;
  const lookup = mock.method(User, "findById", () => ({
    select: async fields => { selectedFields = fields; return user; }
  }));

  try {
    const token = jwt.sign({ userId: id }, process.env.JWT_SECRET, {
      expiresIn: "5m", issuer: "mtp-tron-api", audience: "mtp-tron-app"
    });
    const req = { headers: { authorization: `Bearer ${token}` } };
    const res = response();
    let nextCalled = false;

    await auth(req, res, () => { nextCalled = true; });

    assert.equal(nextCalled, true);
    assert.equal(req.user.walletAddress, walletAddress);
    assert.match(selectedFields, /walletAddress/);
    assert.equal(lookup.mock.callCount(), 1);
  } finally {
    lookup.mock.restore();
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  }
});

test("authentication rejects missing bearer credentials before database lookup", async () => {
  const lookup = mock.method(User, "findById", () => {
    throw new Error("database lookup must not run");
  });
  try {
    const res = response();
    let nextCalled = false;
    await auth({ headers: {} }, res, () => { nextCalled = true; });
    assert.equal(res.statusCode, 401);
    assert.equal(res.body.message, "Authentication required");
    assert.equal(nextCalled, false);
    assert.equal(lookup.mock.callCount(), 0);
  } finally {
    lookup.mock.restore();
  }
});

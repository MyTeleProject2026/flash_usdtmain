import test, { mock } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import User from "../src/server/models/User.js";
import auth from "../src/server/middleware/auth.js";

const secret = "auth-middleware-test-secret";

function response() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

function request(authorization) {
  return { headers: authorization ? { authorization } : {} };
}

function issueToken() {
  return jwt.sign({ userId: "65a000000000000000000099" }, secret, {
    expiresIn: "5m",
    issuer: "mtp-tron-api",
    audience: "mtp-tron-app",
  });
}

test("missing bearer credentials return 401 without querying the user", async () => {
  const find = mock.method(User, "findById", () => {
    throw new Error("User lookup must not run");
  });
  const res = response();
  let nextCalled = false;
  const originalSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  try {
    await auth(request(undefined), res, () => { nextCalled = true; });
    assert.equal(res.statusCode, 401);
    assert.deepEqual(res.body, { message: "Authentication required" });
    assert.equal(nextCalled, false);
    assert.equal(find.mock.callCount(), 0);
  } finally {
    find.mock.restore();
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
  }
});

test("invalid bearer tokens return 401 without querying the user", async () => {
  const find = mock.method(User, "findById", () => {
    throw new Error("User lookup must not run");
  });
  const res = response();
  let nextCalled = false;
  const originalSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  try {
    await auth(request("Bearer not-a-valid-token"), res, () => { nextCalled = true; });
    assert.equal(res.statusCode, 401);
    assert.deepEqual(res.body, { message: "Invalid or expired session" });
    assert.equal(nextCalled, false);
    assert.equal(find.mock.callCount(), 0);
  } finally {
    find.mock.restore();
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
  }
});

test("a valid bearer token loads the account and continues", async () => {
  const user = {
    _id: "65a000000000000000000099",
    name: "Wallet owner",
    walletAddress: "TExampleWallet",
  };
  let selectedFields;
  const find = mock.method(User, "findById", id => {
    assert.equal(id, user._id);
    return {
      select: async fields => {
        selectedFields = fields;
        return user;
      },
    };
  });
  const res = response();
  const req = request("Bearer " + issueToken());
  let nextCalled = false;
  const originalSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  try {
    await auth(req, res, () => { nextCalled = true; });
    assert.equal(nextCalled, true);
    assert.equal(req.user, user);
    assert.equal(selectedFields, "_id name email walletAddress customTokens");
    assert.equal(find.mock.callCount(), 1);
    assert.equal(res.statusCode, 200);
  } finally {
    find.mock.restore();
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
  }
});

test("database lookup failures are delegated instead of misreported as expired sessions", async () => {
  const databaseError = new Error("database unavailable");
  const find = mock.method(User, "findById", () => ({
    select: async () => { throw databaseError; },
  }));
  const res = response();
  let forwardedError;
  const originalSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  try {
    await auth(request("Bearer " + issueToken()), res, error => { forwardedError = error; });
    assert.equal(forwardedError, databaseError);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body, null);
    assert.equal(find.mock.callCount(), 1);
  } finally {
    find.mock.restore();
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
  }
});

test("deleted accounts remain unauthorized", async () => {
  const find = mock.method(User, "findById", () => ({
    select: async () => null,
  }));
  const res = response();
  let nextCalled = false;
  const originalSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  try {
    await auth(request("Bearer " + issueToken()), res, () => { nextCalled = true; });
    assert.equal(res.statusCode, 401);
    assert.deepEqual(res.body, { message: "Account no longer exists" });
    assert.equal(nextCalled, false);
  } finally {
    find.mock.restore();
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
  }
});

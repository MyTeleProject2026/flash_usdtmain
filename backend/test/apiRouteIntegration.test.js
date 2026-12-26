import test, { mock } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import User from "../src/server/models/User.js";
import auth from "../src/server/middleware/auth.js";
import authRoutes from "../src/server/routes/authRoutes.js";
import tokenRoutes from "../src/server/routes/tokenRoutes.js";
import renderEnvironmentRoutes from "../src/server/routes/renderEnvironmentRoutes.js";

function response() {
  return {
    statusCode: 200,
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

test("auth middleware loads the wallet address required by authenticated controllers", async () => {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = "integration-test-jwt-secret-at-least-32-characters";
  const walletAddress = "TSPz5ULCfd4zbMUCfF337KWyia8F1F5kYR";
  const user = { _id: "65a000000000000000000099", name: "Test", email: "test@example.com", walletAddress };
  let projection = "";
  const lookup = mock.method(User, "findById", () => ({
    select: async fields => { projection = fields; return user; }
  }));
  try {
    const token = jwt.sign({ userId: user._id }, process.env.JWT_SECRET, {
      expiresIn: "5m", issuer: "mtp-tron-api", audience: "mtp-tron-app"
    });
    const req = { headers: { authorization: `Bearer ${token}` } };
    const res = response();
    let nextCalled = false;
    await auth(req, res, () => { nextCalled = true; });
    assert.equal(nextCalled, true);
    assert.equal(req.user.walletAddress, walletAddress);
    assert.match(projection, /walletAddress/);
    assert.equal(lookup.mock.callCount(), 1);
  } finally {
    lookup.mock.restore();
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  }
});

test("auth middleware rejects missing bearer token without querying MongoDB", async () => {
  const lookup = mock.method(User, "findById", () => { throw new Error("unexpected DB lookup"); });
  try {
    const res = response();
    let nextCalled = false;
    await auth({ headers: {} }, res, () => { nextCalled = true; });
    assert.equal(res.statusCode, 401);
    assert.equal(nextCalled, false);
    assert.equal(lookup.mock.callCount(), 0);
  } finally {
    lookup.mock.restore();
  }
});

function routeMap(router) {
  return router.stack.filter(layer => layer.route).map(layer => ({
    path: layer.route.path,
    methods: Object.keys(layer.route.methods),
    handlers: layer.route.stack.map(item => item.handle.name)
  }));
}

test("authentication, token, and Render environment routers expose the intended methods", () => {
  const authMap = routeMap(authRoutes);
  const tokenMap = routeMap(tokenRoutes);
  const renderMap = routeMap(renderEnvironmentRoutes);
  for (const [path, method] of [
    ["/register", "post"], ["/login", "post"], ["/me", "get"],
    ["/wallet-backup", "get"], ["/wallet-backup", "put"], ["/wallet-backup", "delete"]
  ]) assert.ok(authMap.some(r => r.path === path && r.methods.includes(method)), `missing auth ${method.toUpperCase()} ${path}`);

  for (const [path, method] of [
    ["/network", "get"], ["/capabilities", "get"], ["/tokens", "get"],
    ["/balance", "get"], ["/metadata", "get"], ["/native-balance", "get"],
    ["/allowance", "get"], ["/history", "get"], ["/transactions", "get"],
    ["/transactions/:txID", "get"], ["/transactions/:txID/broadcast", "post"],
    ["/wallet/connect", "post"], ["/wallet/sign", "post"],
    ["/wallet/callback", "post"], ["/wallet/requests/:actionId", "get"],
    ["/prepare/:action", "post"]
  ]) assert.ok(tokenMap.some(r => r.path === path && r.methods.includes(method)), `missing token ${method.toUpperCase()} ${path}`);

  for (const [path, method] of [["/", "get"], ["/:key", "put"], ["/:key", "delete"]])
    assert.ok(renderMap.some(r => r.path === path && r.methods.includes(method)), `missing Render environment ${method.toUpperCase()} ${path}`);
});

test("only the one-time wallet callback is public; other token endpoints require bearer auth", () => {
  const routes = routeMap(tokenRoutes);
  for (const route of routes) {
    const isPublicCallback = route.path === "/wallet/callback" && route.methods.includes("post");
    if (isPublicCallback) continue;
    assert.ok(route.handlers.includes("auth"), `route is missing auth middleware: ${route.methods.join(",")} ${route.path}`);
  }
});

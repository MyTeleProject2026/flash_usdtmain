import test from "node:test";
import assert from "node:assert/strict";
import tokenRouter from "../src/server/routes/tokenRoutes.js";

const routes = new Map(
  tokenRouter.stack
    .filter(layer => layer.route)
    .map(layer => [layer.route.path, layer.route])
);

function handlers(method, path) {
  const route = routes.get(path);
  assert.ok(route, `Expected route ${method.toUpperCase()} ${path} to exist`);
  assert.ok(route.methods && Object.keys(route.methods).length > 0, "route must declare an HTTP method");
  return route.stack.length;
}

test("read-only TRON chain endpoints are available to watch-only clients", () => {
  for (const path of [
    "/network",
    "/capabilities",
    "/balance",
    "/metadata",
    "/native-balance",
    "/allowance",
    "/history",
    "/market-price/:contractAddress",
    "/oracle-price/:contractAddress",
    "/market-pools/:contractAddress",
  ]) {
    assert.equal(handlers("get", path), 1, `${path} must not require JWT authentication`);
  }
});

test("account-specific token registry and wallet transaction endpoints remain authenticated", () => {
  assert.equal(handlers("get", "/tokens"), 2);
  assert.equal(handlers("post", "/tokens"), 2);
  assert.equal(handlers("get", "/transactions"), 2);
  assert.equal(handlers("post", "/prepare/:action"), 2);
  assert.equal(handlers("post", "/wallet/sign"), 2);
});

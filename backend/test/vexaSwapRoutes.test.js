import test from "node:test";
import assert from "node:assert/strict";
import { findVexaSwapPaths } from "../src/server/services/vexaSwapService.js";

test("VexaSwap route search evaluates more than the former 40-route cutoff", () => {
  const graph = new Map();
  const add = (from, edge) => {
    const key = from.toLowerCase();
    if (!graph.has(key)) graph.set(key, []);
    graph.get(key).push(edge);
  };

  for (let i = 0; i < 60; i++) {
    const middle = `T${i}`;
    add("A", { address: `pool-a-${i}`, from: "A", to: middle });
    add(middle, { address: `pool-z-${i}`, from: middle, to: "Z" });
  }

  const routes = findVexaSwapPaths(graph, "A", "Z", 2, 5000);
  assert.equal(routes.length, 60);
  assert.ok(routes.every((route) => route.pools.length === 2));
});

test("VexaSwap route search fails closed when its computation budget is exceeded", () => {
  const graph = new Map();
  graph.set("a", Array.from({ length: 100001 }, (_, i) => ({
    address: `pool-${i}`,
    from: "A",
    to: `T${i}`,
  })));

  assert.throws(
    () => findVexaSwapPaths(graph, "A", "Z", 4, 5000),
    /computation budget/,
  );
});

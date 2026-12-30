import test from "node:test";
import assert from "node:assert/strict";
import { checkMongoReadiness } from "../src/server/services/readiness.js";

test("MongoDB readiness requires an open connection and a successful live ping", async () => {
  let pingCalls = 0;
  const connection = {
    readyState: 1,
    db: { admin: () => ({ ping: async () => { pingCalls += 1; return { ok: 1 }; } }) }
  };
  assert.equal(await checkMongoReadiness(connection), true);
  assert.equal(pingCalls, 1);
});

test("MongoDB readiness fails when the connection is not connected", async () => {
  let pingCalls = 0;
  const connection = {
    readyState: 0,
    db: { admin: () => ({ ping: async () => { pingCalls += 1; return { ok: 1 }; } }) }
  };
  assert.equal(await checkMongoReadiness(connection), false);
  assert.equal(pingCalls, 0);
});

test("MongoDB readiness fails when the live ping rejects", async () => {
  const connection = {
    readyState: 1,
    db: { admin: () => ({ ping: async () => { throw new Error("database unavailable"); } }) }
  };
  assert.equal(await checkMongoReadiness(connection), false);
});

test("MongoDB readiness fails when the live ping does not finish before timeout", async () => {
  const connection = {
    readyState: 1,
    db: { admin: () => ({ ping: () => new Promise(() => {}) }) }
  };
  assert.equal(await checkMongoReadiness(connection, 100), false);
});

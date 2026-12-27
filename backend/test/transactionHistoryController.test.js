import test, { mock } from "node:test";
import assert from "node:assert/strict";
import PreparedTransaction from "../src/server/models/PreparedTransaction.js";
import { listPreparedTransactions } from "../src/server/controllers/tokenController.js";

function response() {
  return {
    statusCode: 200,
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

test("transaction history is scoped to the authenticated user and capped", async () => {
  const userId = "65a000000000000000000011";
  const records = [{
    txID: "a".repeat(64),
    action: "transfer",
    network: "operator-network",
    chainId: "0xcd8690dc",
    signerAddress: "TExampleAddress",
    contractAddress: "TExampleContract",
    status: "submitted",
    createdAt: new Date("2026-12-22T00:00:00Z"),
  }];
  let query;
  const find = mock.method(PreparedTransaction, "find", (filter) => {
    query = { filter, sort: null, limit: null, select: null };
    return {
      sort(value) { query.sort = value; return this; },
      limit(value) { query.limit = value; return this; },
      select(value) { query.select = value; return this; },
      lean: async () => records,
    };
  });
  const original = {
    network: process.env.TRON_NETWORK,
    enabled: process.env.TRON_NETWORK_ENABLED,
    rpc: process.env.TRON_RPC_URL,
    chain: process.env.TRON_CHAIN_ID,
    history: process.env.TRON_TRANSACTION_HISTORY_ENABLED,
  };
  process.env.TRON_NETWORK = "operator-network";
  process.env.TRON_NETWORK_ENABLED = "true";
  process.env.TRON_RPC_URL = "https://rpc.operator.invalid/rpc";
  process.env.TRON_CHAIN_ID = "0xcd8690dc";
  process.env.TRON_TRANSACTION_HISTORY_ENABLED = "true";
  try {
    const res = response();
    await listPreparedTransactions({ user: { _id: userId }, query: { limit: "500" } }, res);
    assert.deepEqual(query.filter, { userId });
    assert.deepEqual(query.sort, { createdAt: -1 });
    assert.equal(query.limit, 100);
    assert.match(query.select, /txID action network/);
    assert.equal(res.body.network, "operator-network");
    assert.equal(res.body.transactions[0].transactionHash, "a".repeat(64));
    assert.equal(res.body.transactions[0].status, "submitted");
    assert.equal("userId" in res.body.transactions[0], false);
  } finally {
    find.mock.restore();
    for (const [key, value] of Object.entries({
      TRON_NETWORK: original.network,
      TRON_NETWORK_ENABLED: original.enabled,
      TRON_RPC_URL: original.rpc,
      TRON_CHAIN_ID: original.chain,
      TRON_TRANSACTION_HISTORY_ENABLED: original.history,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("transaction history returns an empty list when the user has no transactions", async () => {
  const find = mock.method(PreparedTransaction, "find", () => ({
    sort() { return this; },
    limit() { return this; },
    select() { return this; },
    lean: async () => [],
  }));
  const original = {
    network: process.env.TRON_NETWORK,
    enabled: process.env.TRON_NETWORK_ENABLED,
    rpc: process.env.TRON_RPC_URL,
    chain: process.env.TRON_CHAIN_ID,
    history: process.env.TRON_TRANSACTION_HISTORY_ENABLED,
  };
  Object.assign(process.env, {
    TRON_NETWORK: "operator-network",
    TRON_NETWORK_ENABLED: "true",
    TRON_RPC_URL: "https://rpc.operator.invalid/rpc",
    TRON_CHAIN_ID: "0xcd8690dc",
    TRON_TRANSACTION_HISTORY_ENABLED: "false",
  });
  try {
    const res = response();
    await listPreparedTransactions({ user: { _id: "65a000000000000000000012" }, query: {} }, res);
    assert.deepEqual(res.body.transactions, []);
  } finally {
    find.mock.restore();
    for (const [key, value] of Object.entries({
      TRON_NETWORK: original.network,
      TRON_NETWORK_ENABLED: original.enabled,
      TRON_RPC_URL: original.rpc,
      TRON_CHAIN_ID: original.chain,
      TRON_TRANSACTION_HISTORY_ENABLED: original.history,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

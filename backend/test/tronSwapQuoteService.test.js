import test from "node:test";
import assert from "node:assert/strict";
import { validateUniversalRouterQuote, getUniversalRouterQuote, buildUniversalRouterTransaction, getNetTokenTransferReceived, SUN_TRON_MAINNET_UNIVERSAL_ROUTER } from "../src/server/services/tronSwapQuoteService.js";

const from = "TNUC9Qb1rRpS5CbWLmNMxXBjyFoydXjWFR";
const to = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
const route = (overrides = {}) => ({
  tokens: [from, to], amountInRaw: "1000000", amountOutRaw: "995000",
  amountOutMinimumRaw: "990025", amountOut: "0.995", inUsd: "1",
  outUsd: "0.995", impact: "-0.005", fee: "0.003",
  poolVersions: ["v2"], poolFees: ["3000", "0"], poolKeys: [{ token0: from, token1: to, fee: 3000, hooks: from, parameters: "0x" + "0".repeat(64) }], symbols: ["WTRX", "USDT"],
  containsUnverifiedHook: false, ...overrides
});

test("accepts only exact token route and exact input amount", () => {
  const result = validateUniversalRouterQuote({ code: 0, data: [route()] }, { fromToken: from, toToken: to, amountIn: "1000000" });
  assert.equal(result.length, 1);
  assert.equal(result[0].amountOutRaw, "995000");
});

test("rejects wrong token endpoints, stale input and unverified hooks", () => {
  assert.throws(() => validateUniversalRouterQuote({ code: 0, data: [
    route({ tokens: [to, from] }),
    route({ amountInRaw: "1000001" }),
    route({ containsUnverifiedHook: true })
  ] }, { fromToken: from, toToken: to, amountIn: "1000000" }), /no usable route/);
});

test("rejects a minimum output that ignores the requested slippage floor", () => {
  assert.throws(() => validateUniversalRouterQuote({ code: 0, data: [route({ amountOutMinimumRaw: "980000" })] }, {
    fromToken: from, toToken: to, amountIn: "1000000", slippageBips: 50
  }), /no usable route/);
});

test("rejects minimum output greater than quoted output", () => {
  assert.throws(() => validateUniversalRouterQuote({ code: 0, data: [route({ amountOutMinimumRaw: "995001" })] }, {
    fromToken: from, toToken: to, amountIn: "1000000"
  }), /no usable route/);
});

test("requests a read-only quote and validates the response", async () => {
  let requested;
  const result = await getUniversalRouterQuote({
    fromToken: from, toToken: to, amountIn: "1000000", apiBaseUrl: "https://open.sun.io",
    fetchImpl: async url => {
      requested = new URL(url);
      return { ok: true, json: async () => ({ code: 0, data: [route()] }) };
    }
  });
  assert.equal(requested.pathname, "/apiv2/quote/swap/routerUniversal");
  assert.equal(requested.searchParams.get("slippageBips"), "50");
  assert.equal(requested.searchParams.get("includeUnverifiedV4Hook"), "false");
  assert.equal(result[0].amountOutRaw, "995000");
});

test("requires an explicit quote API URL and never falls back to a provider", async () => {
  await assert.rejects(
    getUniversalRouterQuote({ fromToken: from, toToken: to, amountIn: "1000000", apiBaseUrl: "" }),
    error => error.status === 503 && /no quote-provider fallback/.test(error.message)
  );
});

test("rejects non-HTTPS quote API URLs", async () => {
  await assert.rejects(
    getUniversalRouterQuote({ fromToken: from, toToken: to, amountIn: "1000000", apiBaseUrl: "http://open.sun.io" }),
    /official HTTPS SUN.io endpoint/
  );
});

test("rejects non-SUN quote hosts even when HTTPS is used", async () => {
  await assert.rejects(
    getUniversalRouterQuote({ fromToken: from, toToken: to, amountIn: "1000000", apiBaseUrl: "https://quotes.example.com" }),
    /official HTTPS SUN.io endpoint/
  );
});

test("encodes a validated TRC-20 route into an unsigned Universal Router transaction", async () => {
  let call;
  const fakeWeb = {
    isAddress: () => true,
    address: { fromHex: () => SUN_TRON_MAINNET_UNIVERSAL_ROUTER },
    transactionBuilder: {
      triggerSmartContract: async (...args) => {
        call = args;
        return {
          result: { result: true },
          transaction: {
            txID: "a".repeat(64),
            raw_data: { contract: [{ parameter: { value: { contract_address: "41" + "1".repeat(40) } } }] }
          }
        };
      }
    }
  };
  const inputRoute = route({ poolKeys: [null], poolFees: ["3000"], poolVersions: ["v2"] });
  const result = await buildUniversalRouterTransaction({
    tronWeb: fakeWeb,
    route: inputRoute,
    ownerAddress: from,
    routerAddress: SUN_TRON_MAINNET_UNIVERSAL_ROUTER,
    feeLimit: 30000000,
    now: 1700000000000
  });
  assert.equal(call[0], SUN_TRON_MAINNET_UNIVERSAL_ROUTER);
  assert.equal(call[1], "execute(bytes,bytes[],uint256)");
  assert.equal(call[2].callValue, 0);
  assert.match(call[3][0].value, /^0x[0-9a-f]+$/i);
  assert.equal(call[3][1].value.length, 2);
  assert.equal(result.transaction.txID, "a".repeat(64));
  assert.equal(result.deadline, 1700000120);
});

test("counts net USDT transfers to the wallet and ignores unrelated logs", () => {
  const token = "41" + "1".repeat(40);
  const owner = "41" + "2".repeat(40);
  const other = "41" + "3".repeat(40);
  const toTopic = value => "0x" + value.slice(2).padStart(64, "0");
  const transfer = (fromAddress, toAddress, amount, contract = token) => ({
    address: contract,
    topics: [
      "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
      toTopic(fromAddress),
      toTopic(toAddress)
    ],
    data: "0x" + BigInt(amount).toString(16).padStart(64, "0")
  });
  const tronWeb = { address: { toHex: value => value } };
  const logs = [
    transfer(other, owner, 1000n),
    transfer(owner, other, 100n),
    transfer(other, owner, 500n, "41" + "4".repeat(40)),
    transfer(other, other, 300n),
    { address: token, topics: [], data: "0x00" }
  ];
  assert.equal(
    getNetTokenTransferReceived(logs, { tokenContractAddress: token, recipientAddress: owner, tronWeb }),
    900n
  );
});

test("never reports negative net token receipt", () => {
  const token = "41" + "1".repeat(40);
  const owner = "41" + "2".repeat(40);
  const other = "41" + "3".repeat(40);
  const topic = value => "0x" + value.slice(2).padStart(64, "0");
  const log = {
    address: token,
    topics: [
      "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
      topic(owner), topic(other)
    ],
    data: "0x" + (500n).toString(16).padStart(64, "0")
  };
  assert.equal(getNetTokenTransferReceived([log], {
    tokenContractAddress: token, recipientAddress: owner, tronWeb: { address: { toHex: value => value } }
  }), 0n);
});

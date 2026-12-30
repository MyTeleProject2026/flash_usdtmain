import test from "node:test";
import assert from "node:assert/strict";
import { verifyTrc20TransferEffect } from "../src/server/services/transactionEffectVerifier.js";

const topic = "ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const contract = "41" + "1".repeat(40);
const from = "41" + "2".repeat(40);
const to = "41" + "3".repeat(40);
const web = { address: { toHex: value => String(value) } };
const word = value => String(value).replace(/^0x/i, "").slice(-40).padStart(64, "0");
const event = (overrides = {}) => ({
  address: contract,
  topics: ["0x" + topic, "0x" + word(from), "0x" + word(to)],
  data: "0x" + (25n).toString(16).padStart(64, "0"),
  ...overrides
});
const expected = {
  logs: [event()], web, contractAddress: contract,
  fromAddress: from, toAddress: to, amountRaw: "25"
};

test("verifies the exact Transfer event from the expected token contract", () => {
  assert.deepEqual(verifyTrc20TransferEffect(expected), {
    verified: true, amountRaw: "25", contractAddress: contract
  });
});

test("does not accept a Transfer event emitted by another contract", () => {
  assert.equal(verifyTrc20TransferEffect({
    ...expected, logs: [event({ address: "41" + "4".repeat(40) })]
  }).verified, false);
});

test("does not accept a Transfer event to a different recipient", () => {
  assert.equal(verifyTrc20TransferEffect({
    ...expected, toAddress: "41" + "5".repeat(40)
  }).verified, false);
});

test("does not accept a Transfer event for a different amount", () => {
  assert.equal(verifyTrc20TransferEffect({
    ...expected, amountRaw: "26"
  }).verified, false);
});

test("supports the zero address used by standard mint and burn Transfer events", () => {
  const zero = "0x" + "0".repeat(40);
  const mintEvent = event({
    topics: ["0x" + topic, "0x" + word(zero), "0x" + word(to)]
  });
  assert.equal(verifyTrc20TransferEffect({
    ...expected, logs: [mintEvent], fromAddress: zero
  }).verified, true);
});

test("fails closed when the prepared amount or receipt logs are missing", () => {
  assert.equal(verifyTrc20TransferEffect({ ...expected, amountRaw: "" }).verified, false);
  assert.equal(verifyTrc20TransferEffect({ ...expected, logs: [] }).verified, false);
});
test("normalizes Base58 prepared wallet and contract addresses against hexadecimal receipt logs", () => {
  const base58Contract = "TContractAddress";
  const base58From = "TFromWalletAddress";
  const base58To = "TToWalletAddress";
  const mappings = new Map([
    [base58Contract, contract],
    [base58From, from],
    [base58To, to]
  ]);
  const base58Web = { address: { toHex: value => mappings.get(String(value)) || "" } };
  assert.equal(verifyTrc20TransferEffect({
    ...expected,
    web: base58Web,
    contractAddress: base58Contract,
    fromAddress: base58From,
    toAddress: base58To
  }).verified, true);
});


import { verifyNativeTrxTransferEffect } from "../src/server/services/transactionEffectVerifier.js";

const trxContract = {
  type: "TransferContract",
  parameter: { value: { owner_address: from, to_address: to, amount: 1000000 } }
};
const trxExpected = {
  transaction: { raw_data: { contract: [trxContract] } },
  web, signerAddress: from, recipientAddress: to, amountSun: "1000000"
};

test("verifies the exact native TRX sender, recipient, and SUN amount", () => {
  assert.deepEqual(verifyNativeTrxTransferEffect(trxExpected), {
    verified: true, amountSun: "1000000", recipientAddress: to
  });
});

test("rejects a native TRX transfer to a different recipient", () => {
  assert.equal(verifyNativeTrxTransferEffect({
    ...trxExpected, recipientAddress: "41" + "4".repeat(40)
  }).verified, false);
});

test("rejects a native TRX transfer with a different amount", () => {
  assert.equal(verifyNativeTrxTransferEffect({
    ...trxExpected, amountSun: "1000001"
  }).verified, false);
});

test("rejects a native TRX transfer from a different signer", () => {
  assert.equal(verifyNativeTrxTransferEffect({
    ...trxExpected, signerAddress: "41" + "5".repeat(40)
  }).verified, false);
});

test("fails closed for non-transfer or malformed confirmed transactions", () => {
  assert.equal(verifyNativeTrxTransferEffect({
    ...trxExpected, transaction: { raw_data: { contract: [{ ...trxContract, type: "TriggerSmartContract" }] } }
  }).verified, false);
  assert.equal(verifyNativeTrxTransferEffect({
    ...trxExpected, amountSun: ""
  }).verified, false);
});

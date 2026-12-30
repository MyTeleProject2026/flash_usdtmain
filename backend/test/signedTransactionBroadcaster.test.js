import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { validateSignedTransaction, broadcastSignedTransaction } from "../src/server/services/signedTransactionBroadcaster.js";

const now = 1_800_000_000_000;
const raw = "0a0b0c";
const txID = createHash("sha256").update(Buffer.from(raw, "hex")).digest("hex");
const owner = "41" + "a".repeat(40);
const contractHex = "41" + "b".repeat(40);
const web = { address: { toHex: () => owner, fromHex: value => value === contractHex ? "TContract" : "TUnknown" }, trx: { sendRawTransaction: async () => ({ result: true, txid: txID }) } };
function fixture() {
  return {
    transaction: { txID, raw_data_hex: raw, signature: ["a".repeat(130)], raw_data: {
      expiration: now + 60_000,
      contract: [{ type: "TriggerSmartContract", parameter: { value: { owner_address: owner, contract_address: contractHex } } }]
    }},
    prepared: {
      txID, status: "prepared", network: "testnet", chainId: "0xcd8690dc",
      signerAddress: "TSigner", contractAddress: "TContract", action: "transfer",
      expiresAt: new Date(now + 120_000), unsignedRawDataHex: raw,
      unsignedRawData: {
        expiration: now + 60_000,
        contract: [{ type: "TriggerSmartContract", parameter: { value: { owner_address: owner, contract_address: contractHex } } }]
      }
    },
    web, network: "testnet", chainId: "0xcd8690dc", now
  };
}

test("validates the signed transaction against the exact prepared wallet and network", () => {
  const result = validateSignedTransaction(fixture());
  assert.equal(result.txID, txID);
  assert.equal(result.contractType, "TriggerSmartContract");
});

test("rejects a missing, malformed or multiple signature set", () => {
  for (const signature of [undefined, [], ["abcd"], ["a".repeat(130), "b".repeat(130)]]) {
    const input = fixture(); input.transaction.signature = signature;
    assert.throws(() => validateSignedTransaction(input), /signature/);
  }
});

test("rejects signed transaction metadata that differs from the exact unsigned payload", () => {
  const input = fixture();
  const expectedTransaction = structuredClone(input.transaction);
  input.transaction.raw_data.contract[0].parameter.value.contract_address = "41" + "d".repeat(40);
  assert.throws(
    () => validateSignedTransaction({...input, expectedTransaction}),
    /changed the exact unsigned transaction/
  );
});

test("rejects missing or malformed signed raw_data metadata", () => {
  for (const raw_data of [undefined, null, [], "not-an-object"]) {
    const input = fixture();
    input.transaction.raw_data = raw_data;
    assert.throws(() => validateSignedTransaction(input), /raw data is missing or malformed/);
  }
});

test("rejects changed raw transaction data and mismatched owner", () => {
  const changed = fixture(); changed.transaction.raw_data_hex = "0d0e0f";
  assert.throws(() => validateSignedTransaction(changed), /does not match/);
  const wrong = fixture(); wrong.transaction.raw_data.contract[0].parameter.value.owner_address = "41" + "c".repeat(40);
  wrong.prepared.unsignedRawData = structuredClone(wrong.transaction.raw_data);
  assert.throws(() => validateSignedTransaction(wrong), /owner does not match/);
});

test("rejects wrong network, chain, status, contract, and expired authorization", () => {
  for (const change of [
    x => x.prepared.network = "mainnet",
    x => x.prepared.chainId = "0x2b6653dc",
    x => x.prepared.status = "submitted",
    x => x.prepared.contractAddress = "TOtherContract",
    x => x.prepared.expiresAt = new Date(now)
  ]) {
    const input = fixture(); change(input);
    assert.throws(() => validateSignedTransaction(input));
  }
});

test("broadcasts only after validation and returns the node-accepted transaction ID", async () => {
  const input = fixture();
  const result = await broadcastSignedTransaction({...input, now});
  assert.equal(result.txID, txID);
  assert.equal(result.status, "submitted");
  assert.equal(result.broadcast, true);
});

test("does not report success when the configured node rejects broadcast", async () => {
  const input = fixture();
  input.web.trx.sendRawTransaction = async () => ({ result: false, code: "SIGERROR" });
  await assert.rejects(() => broadcastSignedTransaction({...input, now}), /rejected/);
});

test("marks a transport timeout as an ambiguous broadcast outcome", async () => {
  const input = fixture();
  input.web.trx.sendRawTransaction = async () => { throw new Error("socket timeout"); };
  await assert.rejects(
    () => broadcastSignedTransaction({...input, now}),
    error => error.message === "socket timeout" && error.broadcastOutcomeUnknown === true
  );
});

test("does not classify an explicit node rejection as an ambiguous broadcast", async () => {
  const input = fixture();
  input.web.trx.sendRawTransaction = async () => ({ result: false, code: "SIGERROR" });
  await assert.rejects(
    () => broadcastSignedTransaction({...input, now}),
    error => error.providerCode === "SIGERROR" && error.broadcastOutcomeUnknown !== true
  );
});


test("rejects changed raw_data metadata at broadcast even when txID and raw_data_hex are unchanged", async () => {
  const input = fixture();
  input.transaction.raw_data.contract[0].parameter.value.contract_address = "41" + "d".repeat(40);
  await assert.rejects(
    () => broadcastSignedTransaction({ ...input, now }),
    /changed the exact unsigned transaction/
  );
});

test("rejects broadcast when the immutable unsigned transaction snapshot is absent", async () => {
  const input = fixture();
  delete input.prepared.unsignedRawDataHex;
  delete input.prepared.unsignedRawData;
  await assert.rejects(
    () => broadcastSignedTransaction({ ...input, now }),
    /immutable unsigned transaction snapshot is missing/
  );
});


test("keeps duplicate transaction-ID responses ambiguous for reconciliation", async () => {
  const input = fixture();
  input.web.trx.sendRawTransaction = async () => ({ result: false, code: "DUP_TRANSACTION_ERROR" });
  await assert.rejects(
    () => broadcastSignedTransaction({ ...input, now }),
    error => error.providerCode === "DUP_TRANSACTION_ERROR" && error.broadcastOutcomeUnknown === true
  );
});

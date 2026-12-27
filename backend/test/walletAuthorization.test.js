import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { validatePreparedWalletAuthorization } from "../src/server/services/walletAuthorization.js";

const now = 1_800_000_000_000;
const loginAddress = "TSignerAddress";
const ownerAddressHex = "41" + "a".repeat(40);
const rawDataHex = "0a0b0c";
const txID = createHash("sha256").update(Buffer.from(rawDataHex, "hex")).digest("hex");

function syncPreparedPayload(input) {
  input.prepared.unsignedRawData = structuredClone(input.transaction.raw_data);
  input.prepared.unsignedRawDataHex = input.transaction.raw_data_hex;
  return input;
}

function fixture(overrides = {}) {
  const rawData = {
    expiration: now + 60_000,
    contract: [{
      type: "TriggerSmartContract",
      parameter: { value: { owner_address: ownerAddressHex, contract_address: "41" + "b".repeat(40) } },
    }],
  };
  const transaction = { txID, raw_data_hex: rawDataHex, raw_data: rawData };
  const prepared = {
    txID, status: "prepared", action: "transfer", signerAddress: loginAddress,
    network: "operator-network", chainId: "operator-chain", expiresAt: new Date(now + 120_000),
    unsignedRawDataHex: rawDataHex, unsignedRawData: structuredClone(rawData),
  };
  return {
    transaction, loginAddress, network: "operator-network", chainId: "operator-chain",
    prepared, ownerAddressHex, now, ...overrides,
  };
}

test("authorizes the exact prepared token transaction for its signer and network", () => {
  const result = validatePreparedWalletAuthorization(fixture());
  assert.equal(result.contract.type, "TriggerSmartContract");
});

test("rejects a modified raw transaction whose hash no longer matches txID", () => {
  const input = fixture();
  input.transaction.raw_data_hex = "0d0e0f";
  assert.throws(() => validatePreparedWalletAuthorization(input), /does not match/);
});

test("rejects a different signer, network or chain", () => {
  assert.throws(() => validatePreparedWalletAuthorization(fixture({ loginAddress: "TOtherSigner" })), /not prepared/);
  assert.throws(() => validatePreparedWalletAuthorization(fixture({ network: "alternate-network" })), /not prepared/);
  assert.throws(() => validatePreparedWalletAuthorization(fixture({ chainId: "alternate-chain" })), /not prepared/);
});

test("rejects expired transaction or prepared authorization", () => {
  const expiredTx = fixture();
  expiredTx.transaction.raw_data.expiration = now;
  syncPreparedPayload(expiredTx);
  assert.throws(() => validatePreparedWalletAuthorization(expiredTx), /expired/);
  const expiredPrepared = fixture();
  expiredPrepared.prepared.expiresAt = new Date(now);
  assert.throws(() => validatePreparedWalletAuthorization(expiredPrepared), /not prepared/);
});

test("rejects wrong owner and multi-contract transactions", () => {
  const wrongOwner = fixture();
  wrongOwner.transaction.raw_data.contract[0].parameter.value.owner_address = "41" + "c".repeat(40);
  syncPreparedPayload(wrongOwner);
  assert.throws(() => validatePreparedWalletAuthorization(wrongOwner), /owner does not match/);
  const multiple = fixture();
  multiple.transaction.raw_data.contract.push(multiple.transaction.raw_data.contract[0]);
  syncPreparedPayload(multiple);
  assert.throws(() => validatePreparedWalletAuthorization(multiple), /one-contract/);
});

test("rejects native transfer submitted under a token operation", () => {
  const input = fixture();
  input.transaction.raw_data.contract[0].type = "TransferContract";
  syncPreparedPayload(input);
  assert.throws(() => validatePreparedWalletAuthorization(input), /does not match/);
});


test("rejects a transaction whose expiration is implausibly far in the future", () => {
  const input = fixture();
  input.transaction.raw_data.expiration = now + 11 * 60 * 1000;
  syncPreparedPayload(input);
  assert.throws(() => validatePreparedWalletAuthorization(input), /expired or has an invalid expiration/);
});

test("rejects a prepared transaction that is no longer in the prepared state", () => {
  for (const status of ["signing", "submitted", "confirmed", "failed", "rejected", "expired"]) {
    const input = fixture();
    input.prepared.status = status;
    assert.throws(() => validatePreparedWalletAuthorization(input), /not prepared/);
  }
});

test("rejects a transaction ID not bound to the persisted preparation record", () => {
  const input = fixture();
  input.prepared.txID = "f".repeat(64);
  assert.throws(() => validatePreparedWalletAuthorization(input), /not prepared/);
});

test("rejects missing, malformed and unsupported contract structures", () => {
  const missing = fixture();
  missing.transaction.raw_data.contract = [];
  syncPreparedPayload(missing);
  assert.throws(() => validatePreparedWalletAuthorization(missing), /one-contract/);

  const unsupported = fixture();
  unsupported.transaction.raw_data.contract[0].type = "AccountPermissionUpdateContract";
  syncPreparedPayload(unsupported);
  assert.throws(() => validatePreparedWalletAuthorization(unsupported), /Unsupported TRON transaction type/);

  const malformed = fixture();
  malformed.transaction.raw_data.contract[0].parameter.value.owner_address = "not-an-address";
  syncPreparedPayload(malformed);
  assert.throws(() => validatePreparedWalletAuthorization(malformed), /owner does not match/);
});


test("rejects altered raw_data metadata even when the supplied txID and raw_data_hex are unchanged", () => {
  const input = fixture();
  input.transaction.raw_data.contract[0].parameter.value.contract_address = "41" + "d".repeat(40);
  assert.throws(() => validatePreparedWalletAuthorization(input), /immutable preparation/);
});

test("rejects legacy preparation records without a persisted unsigned payload", () => {
  const input = fixture();
  delete input.prepared.unsignedRawDataHex;
  delete input.prepared.unsignedRawData;
  assert.throws(() => validatePreparedWalletAuthorization(input), /immutable preparation/);
});

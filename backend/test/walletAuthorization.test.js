import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { validatePreparedWalletAuthorization } from "../src/server/services/walletAuthorization.js";

const now = 1_800_000_000_000;
const loginAddress = "TSignerAddress";
const ownerAddressHex = "41" + "a".repeat(40);
const rawDataHex = "0a0b0c";
const txID = createHash("sha256").update(Buffer.from(rawDataHex, "hex")).digest("hex");

function fixture(overrides = {}) {
  const transaction = {
    txID,
    raw_data_hex: rawDataHex,
    raw_data: {
      expiration: now + 60_000,
      contract: [{
        type: "TriggerSmartContract",
        parameter: { value: { owner_address: ownerAddressHex, contract_address: "41" + "b".repeat(40) } },
      }],
    },
  };
  const prepared = {
    txID, status: "prepared", action: "transfer", signerAddress: loginAddress,
    network: "testnet", chainId: "0xcd8690dc", expiresAt: new Date(now + 120_000),
  };
  return {
    transaction, loginAddress, network: "testnet", chainId: "0xcd8690dc",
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
  assert.throws(() => validatePreparedWalletAuthorization(fixture({ network: "mainnet" })), /not prepared/);
  assert.throws(() => validatePreparedWalletAuthorization(fixture({ chainId: "0x2b6653dc" })), /not prepared/);
});

test("rejects expired transaction or prepared authorization", () => {
  const expiredTx = fixture();
  expiredTx.transaction.raw_data.expiration = now;
  assert.throws(() => validatePreparedWalletAuthorization(expiredTx), /expired/);
  const expiredPrepared = fixture();
  expiredPrepared.prepared.expiresAt = new Date(now);
  assert.throws(() => validatePreparedWalletAuthorization(expiredPrepared), /not prepared/);
});

test("rejects wrong owner and multi-contract transactions", () => {
  const wrongOwner = fixture();
  wrongOwner.transaction.raw_data.contract[0].parameter.value.owner_address = "41" + "c".repeat(40);
  assert.throws(() => validatePreparedWalletAuthorization(wrongOwner), /owner does not match/);
  const multiple = fixture();
  multiple.transaction.raw_data.contract.push(multiple.transaction.raw_data.contract[0]);
  assert.throws(() => validatePreparedWalletAuthorization(multiple), /one-contract/);
});

test("rejects native transfer submitted under a token operation", () => {
  const input = fixture();
  input.transaction.raw_data.contract[0].type = "TransferContract";
  assert.throws(() => validatePreparedWalletAuthorization(input), /does not match/);
});

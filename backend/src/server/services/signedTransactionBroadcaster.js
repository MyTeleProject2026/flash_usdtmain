import { createHash } from "node:crypto";

function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

/**
 * Validate a wallet-signed transaction against the exact transaction prepared
 * for this authenticated user. The node performs cryptographic signature
 * verification when sendRawTransaction is called; the server never receives a
 * private key.
 */
function canonicalJson(value) {
  if (Array.isArray(value)) return value.map(canonicalJson);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonicalJson(value[key])]));
  }
  return value;
}

export function validateSignedTransaction({ transaction, prepared, web, network, chainId, expectedTransaction = null, now = Date.now() }) {
  const persistedExpected = expectedTransaction || (prepared?.unsignedRawDataHex && prepared?.unsignedRawData
    ? { txID: prepared.txID, raw_data_hex: prepared.unsignedRawDataHex, raw_data: prepared.unsignedRawData }
    : null);
  if (!persistedExpected) fail(409, "The immutable unsigned transaction snapshot is missing; prepare a new transaction");
  if (!transaction || typeof transaction !== "object" ||
      !/^[0-9a-f]{64}$/i.test(String(transaction.txID || "")) ||
      typeof transaction.raw_data_hex !== "string" ||
      !/^(?:[0-9a-f]{2})+$/i.test(transaction.raw_data_hex)) {
    fail(400, "A complete signed TRON transaction is required");
  }
  const txID = createHash("sha256").update(Buffer.from(transaction.raw_data_hex, "hex")).digest("hex");
  if (txID !== String(transaction.txID).toLowerCase()) fail(400, "Signed transaction data does not match its transaction ID");
  if (!transaction.raw_data || typeof transaction.raw_data !== "object" || Array.isArray(transaction.raw_data)) {
    fail(400, "Signed transaction raw data is missing or malformed");
  }
  if (persistedExpected) {
    if (String(persistedExpected.txID || "").toLowerCase() !== txID ||
        String(persistedExpected.raw_data_hex || "").toLowerCase() !== transaction.raw_data_hex.toLowerCase() ||
        JSON.stringify(canonicalJson(persistedExpected.raw_data)) !== JSON.stringify(canonicalJson(transaction.raw_data))) {
      fail(400, "Signed transaction changed the exact unsigned transaction approved by the wallet");
    }
  }
  if (!Array.isArray(transaction.signature) || transaction.signature.length !== 1 ||
      !/^[0-9a-f]{130}$/i.test(String(transaction.signature[0] || ""))) {
    fail(400, "Exactly one valid 65-byte TRON transaction signature is required");
  }
  const expiration = Number(transaction.raw_data?.expiration);
  if (!Number.isFinite(expiration) || expiration <= now || expiration > now + 10 * 60 * 1000) {
    fail(400, "Signed transaction is expired or has an invalid expiration");
  }
  if (!prepared || !["prepared", "signed"].includes(prepared.status) ||
      String(prepared.txID).toLowerCase() !== txID ||
      prepared.network !== network || prepared.chainId !== chainId ||
      !prepared.expiresAt || new Date(prepared.expiresAt).getTime() <= now) {
    fail(403, "Transaction is not an active preparation for this account and network");
  }
  const contracts = transaction.raw_data?.contract;
  if (!Array.isArray(contracts) || contracts.length !== 1) fail(400, "Only single-contract transactions are supported");
  const contract = contracts[0];
  const value = contract?.parameter?.value || {};
  let expectedOwner;
  try { expectedOwner = web.address.toHex(prepared.signerAddress); }
  catch { fail(400, "Prepared signer address is invalid"); }
  if (String(value.owner_address || "").toLowerCase() !== String(expectedOwner).toLowerCase()) {
    fail(403, "Signed transaction owner does not match the prepared wallet");
  }
  if (contract.type === "TransferContract") {
    if (prepared.action !== "trx-transfer") fail(403, "Native transfer does not match the prepared action");
  } else if (contract.type === "TriggerSmartContract") {
    if (prepared.action === "trx-transfer") fail(403, "Token contract call does not match the prepared action");
    const target = web.address.fromHex(value.contract_address || "");
    if (prepared.contractAddress && target !== prepared.contractAddress) fail(403, "Signed contract does not match the prepared contract");
  } else {
    fail(400, "Unsupported TRON transaction type");
  }
  return { txID, contractType: contract.type };
}

export async function broadcastSignedTransaction({ transaction, prepared, web, network, chainId, expectedTransaction = null, now = Date.now() }) {
  const validated = validateSignedTransaction({ transaction, prepared, web, network, chainId, expectedTransaction, now });
  let result;
  try {
    result = await web.trx.sendRawTransaction(transaction);
  } catch (error) {
    // A transport failure is ambiguous: the node may have accepted the tx
    // before the response was interrupted. The caller must reconcile by txID.
    error.broadcastOutcomeUnknown = true;
    throw error;
  }
  if (!result?.result) {
    const providerCode = String(result?.code || "BROADCAST_REJECTED").toUpperCase();
    const error = new Error(providerCode === "DUP_TRANSACTION_ERROR"
      ? "TRON node reports this transaction ID already exists; reconcile its chain status before retrying"
      : "TRON node rejected the signed transaction");
    error.status = 502;
    error.providerCode = providerCode;
    // A duplicate-ID response is not proof of failure: the original attempt
    // may already be in the node pool. Keep it ambiguous for txID reconciliation.
    if (providerCode === "DUP_TRANSACTION_ERROR") error.broadcastOutcomeUnknown = true;
    throw error;
  }
  const returnedId = String(result.txid || result.transaction?.txID || validated.txID).toLowerCase();
  if (returnedId !== validated.txID) {
    const error = new Error("TRON node returned a different transaction ID after accepting the broadcast");
    error.status = 502;
    error.broadcastOutcomeUnknown = true;
    throw error;
  }
  return { txID: validated.txID, network, status: "submitted", broadcast: true, nodeResult: "accepted" };
}

import { createHash } from "node:crypto";

function reject(status, message) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

function canonicalJson(value) {
  if (Array.isArray(value)) return value.map(canonicalJson);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonicalJson(value[key])]));
  }
  return value;
}

/**
 * Bind a wallet signature request to the immutable transaction snapshot
 * persisted when the backend prepared it, as well as account, signer, network
 * and chain. A txID alone is insufficient if mutable raw_data JSON is trusted.
 */
export function validatePreparedWalletAuthorization({
  transaction, loginAddress, network, chainId, prepared, ownerAddressHex, now = Date.now(),
}) {
  if (!transaction || typeof transaction !== "object" ||
      !/^[0-9a-f]{64}$/i.test(String(transaction.txID || "")) ||
      !transaction.raw_data || !transaction.raw_data_hex ||
      !/^(?:[0-9a-f]{2})+$/i.test(transaction.raw_data_hex)) {
    reject(400, "A complete unsigned TRON transaction is required");
  }

  const calculatedTxID = createHash("sha256")
    .update(Buffer.from(transaction.raw_data_hex, "hex"))
    .digest("hex");
  if (calculatedTxID.toLowerCase() !== String(transaction.txID).toLowerCase()) {
    reject(400, "Transaction ID does not match its raw transaction data");
  }

  if (!prepared?.unsignedRawDataHex || !prepared?.unsignedRawData ||
      String(prepared.unsignedRawDataHex).toLowerCase() !== String(transaction.raw_data_hex).toLowerCase() ||
      JSON.stringify(canonicalJson(prepared.unsignedRawData)) !== JSON.stringify(canonicalJson(transaction.raw_data))) {
    reject(403, "Transaction payload does not match the immutable preparation stored by the backend");
  }

  const expiration = Number(transaction.raw_data.expiration);
  if (!Number.isFinite(expiration) || expiration <= now || expiration > now + 10 * 60 * 1000) {
    reject(400, "Transaction is expired or has an invalid expiration");
  }

  if (!prepared || prepared.status !== "prepared" ||
      String(prepared.txID).toLowerCase() !== String(transaction.txID).toLowerCase() ||
      prepared.signerAddress !== loginAddress ||
      prepared.network !== network ||
      prepared.chainId !== chainId ||
      !prepared.expiresAt || new Date(prepared.expiresAt).getTime() <= now) {
    reject(403, "Transaction was not prepared for this account, wallet and network, or it has expired");
  }

  const contracts = transaction.raw_data.contract;
  if (!Array.isArray(contracts) || contracts.length !== 1) {
    reject(400, "Only one-contract transactions are supported");
  }
  const contract = contracts[0];
  const value = contract?.parameter?.value || {};
  if (!ownerAddressHex || String(value.owner_address || "").toLowerCase() !== ownerAddressHex.toLowerCase()) {
    reject(403, "Transaction owner does not match the connected wallet");
  }
  if (contract.type === "TransferContract" && prepared.action !== "trx-transfer") {
    reject(403, "Native transfer does not match the prepared operation");
  }
  if (contract.type === "TriggerSmartContract" && prepared.action === "trx-transfer") {
    reject(403, "Token contract call does not match the prepared operation");
  }
  if (!["TransferContract", "TriggerSmartContract"].includes(contract.type)) {
    reject(400, "Unsupported TRON transaction type");
  }
  return { contract, value };
}

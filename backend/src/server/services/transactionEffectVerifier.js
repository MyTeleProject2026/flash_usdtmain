const TRANSFER_EVENT_TOPIC = "ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

function addressWord(value) {
  return String(value || "").replace(/^0x/i, "").slice(-40).toLowerCase();
}

function normalizedAddress(value, web) {
  if (value == null || value === "") return "";
  const raw = String(value).trim();
  // Receipt logs and ABI topics are hexadecimal. Accept both TRON's 0x41
  // prefixed address form and an EVM-style 20-byte address directly.
  if (/^(?:0x)?41[0-9a-f]{40}$/i.test(raw)) return raw.replace(/^0x/i, "").slice(-40).toLowerCase();
  if (/^0x[0-9a-f]{40}$/i.test(raw)) return raw.slice(-40).toLowerCase();
  if (!web?.address?.toHex) return "";
  try {
    const hex = String(web.address.toHex(raw) || "");
    if (!/^(?:0x)?41[0-9a-f]{40}$/i.test(hex) && !/^0x[0-9a-f]{40}$/i.test(hex)) return "";
    return addressWord(hex);
  } catch {
    return "";
  }
}

/**
 * Verify the actual standard TRC-20 Transfer event emitted by the expected
 * token contract. A successful transaction receipt alone is not proof that
 * the requested wallet received the requested token amount.
 */
export function verifyTrc20TransferEffect({
  logs,
  web,
  contractAddress,
  fromAddress,
  toAddress,
  amountRaw
}) {
  let expectedAmount;
  try {
    expectedAmount = BigInt(String(amountRaw));
    if (expectedAmount <= 0n) throw new Error("non-positive");
  } catch {
    return { verified: false, reason: "Prepared token amount is missing or invalid" };
  }

  const expectedContract = normalizedAddress(contractAddress, web);
  const expectedFrom = normalizedAddress(fromAddress, web);
  const expectedTo = normalizedAddress(toAddress, web);
  if (!expectedContract || !expectedFrom || !expectedTo) {
    return { verified: false, reason: "Prepared token transfer addresses could not be verified" };
  }

  for (const log of Array.isArray(logs) ? logs : []) {
    if (normalizedAddress(log?.address, web) !== expectedContract) continue;
    const topics = Array.isArray(log?.topics) ? log.topics : [];
    if (String(topics[0] || "").replace(/^0x/i, "").toLowerCase() !== TRANSFER_EVENT_TOPIC) continue;
    if (addressWord(topics[1]) !== expectedFrom || addressWord(topics[2]) !== expectedTo) continue;

    const data = String(log?.data || "").replace(/^0x/i, "");
    if (!/^[0-9a-f]+$/i.test(data)) continue;
    let actualAmount;
    try { actualAmount = BigInt("0x" + data); } catch { continue; }
    if (actualAmount !== expectedAmount) continue;

    return { verified: true, amountRaw: actualAmount.toString(), contractAddress };
  }

  return {
    verified: false,
    reason: "The confirmed receipt did not contain the exact expected TRC-20 Transfer event from the configured token contract"
  };
}


/**
 * Verify the exact native TRX TransferContract included in the solidified
 * transaction. A successful receipt does not prove the intended recipient or
 * SUN amount without checking the transaction payload itself.
 */
export function verifyNativeTrxTransferEffect({ transaction, web, signerAddress, recipientAddress, amountSun }) {
  const contracts = transaction?.raw_data?.contract;
  if (!Array.isArray(contracts) || contracts.length !== 1 || contracts[0]?.type !== "TransferContract") {
    return { verified: false, reason: "Confirmed transaction is not a single native TRX TransferContract" };
  }
  const value = contracts[0]?.parameter?.value || {};
  const expectedSender = normalizedAddress(signerAddress, web);
  const actualSender = normalizedAddress(value.owner_address, web);
  const expectedRecipient = normalizedAddress(recipientAddress, web);
  const actualRecipient = normalizedAddress(value.to_address, web);
  let expectedAmount, actualAmount;
  try {
    expectedAmount = BigInt(String(amountSun));
    actualAmount = BigInt(String(value.amount));
    if (expectedAmount <= 0n || actualAmount <= 0n) throw new Error("non-positive");
  } catch {
    return { verified: false, reason: "Prepared or confirmed native TRX amount is missing or invalid" };
  }
  if (!expectedSender || !actualSender || actualSender !== expectedSender) {
    return { verified: false, reason: "Confirmed native TRX sender does not match the prepared wallet" };
  }
  if (!expectedRecipient || !actualRecipient || actualRecipient !== expectedRecipient) {
    return { verified: false, reason: "Confirmed native TRX recipient does not match the prepared recipient" };
  }
  if (actualAmount !== expectedAmount) {
    return { verified: false, reason: "Confirmed native TRX amount does not match the prepared SUN amount" };
  }
  return { verified: true, amountSun: actualAmount.toString(), recipientAddress };
}

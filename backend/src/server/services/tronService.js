import TronWeb from "tronweb";

// Render environment variables are the operator source of truth.
// A feature/network is enabled unless explicitly set to false.
export function envEnabled(name, fallback = true) {
  const value = process.env[name];
  if (value == null || value.trim() === "") return fallback;
  return !["false", "0", "off", "no"].includes(value.trim().toLowerCase());
}

export function getNetworkConfig() {
  // Never pin the application to a particular chain. Render is the source of truth.
  // Set TRON_NETWORK, TRON_CHAIN_ID and TRON_RPC_URL for the network you operate.
  const network = String(process.env.TRON_NETWORK || "").trim().toLowerCase();
  if (!network) throw new Error("TRON_NETWORK is required; set it in Render (for example: testnet or mainnet)");
  if (!/^[a-z0-9_-]{2,32}$/.test(network)) throw new Error("TRON_NETWORK must be a valid network identifier");
  const isTestnet = ["testnet", "nile", "shasta", "nile-testnet", "shasta-testnet"].includes(network);
  const networkFlag = network === "mainnet" ? "TRON_MAINNET_ENABLED" : isTestnet ? "TRON_TESTNET_ENABLED" : "TRON_OTHER_NETWORK_ENABLED";
  const enabled = envEnabled(networkFlag, isTestnet);
  if (!enabled) throw new Error(`TRON network ${network} is disabled by Render environment settings`);
  const fullHost = process.env.TRON_RPC_URL;
  if (!fullHost || !/^https:\/\//i.test(fullHost)) throw new Error("TRON_RPC_URL must be an HTTPS endpoint configured for the selected TRON_NETWORK");
  const decimals = Number(process.env.TRON_TOKEN_DECIMALS || 6);
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 30) throw new Error("TRON_TOKEN_DECIMALS must be an integer from 0 to 30");
  // The operator may provide the chain ID matching the configured endpoint.
  const chainId = String(process.env.TRON_CHAIN_ID || "").trim().toLowerCase();
  if (!chainId) throw new Error("TRON_CHAIN_ID is required and must match the selected TRON_NETWORK and RPC endpoint");
  if (!/^(0x)?[0-9a-f]+$/.test(chainId)) throw new Error("TRON_CHAIN_ID must be a hexadecimal chain identifier");
  // TronWeb expects the node base URL, not a JSON-RPC path such as /jsonrpc.
  // Keep REST API origin separately; never combine /jsonrpc with walletsolidity paths.
  const rpcUrl = new URL(fullHost);
  const nodeBaseUrl = rpcUrl.origin;
  const apiUrl = (process.env.TRON_API_URL || rpcUrl.origin).replace(/\/+$/, "").replace(/\/v1$/i, "");
  return { network, chainId, fullHost: nodeBaseUrl, apiUrl,
    contractAddress: process.env.TRON_CONTRACT_ADDRESS || process.env.TRON_USDT_CONTRACT || process.env.FLASHUSDT_ADDRESS || "", decimals,
    feeLimit: Number(process.env.TRON_FEE_LIMIT || 100000000) };
}
// Minimal standard TRC-20 ABI fallback for nodes that do not publish verified ABIs.
export const STANDARD_TRC20_ABI = [
  { constant: true, inputs: [{ name: 'owner', type: 'address' }], name: 'balanceOf', outputs: [{ name: '', type: 'uint256' }], payable: false, stateMutability: 'view', type: 'function' },
  { constant: true, inputs: [], name: 'decimals', outputs: [{ name: '', type: 'uint8' }], payable: false, stateMutability: 'view', type: 'function' },
  { constant: true, inputs: [], name: 'symbol', outputs: [{ name: '', type: 'string' }], payable: false, stateMutability: 'view', type: 'function' },
  { constant: true, inputs: [], name: 'name', outputs: [{ name: '', type: 'string' }], payable: false, stateMutability: 'view', type: 'function' },
  { constant: true, inputs: [{ name: 'owner', type: 'address' }, { name: 'spender', type: 'address' }], name: 'allowance', outputs: [{ name: '', type: 'uint256' }], payable: false, stateMutability: 'view', type: 'function' },
  { constant: false, inputs: [{ name: 'spender', type: 'address' }, { name: 'amount', type: 'uint256' }], name: 'approve', outputs: [{ name: '', type: 'bool' }], payable: false, stateMutability: 'nonpayable', type: 'function' },
  { constant: false, inputs: [{ name: 'to', type: 'address' }, { name: 'amount', type: 'uint256' }], name: 'transfer', outputs: [{ name: '', type: 'bool' }], payable: false, stateMutability: 'nonpayable', type: 'function' },
  { constant: false, inputs: [{ name: 'from', type: 'address' }, { name: 'to', type: 'address' }, { name: 'amount', type: 'uint256' }], name: 'transferFrom', outputs: [{ name: '', type: 'bool' }], payable: false, stateMutability: 'nonpayable', type: 'function' },
  { constant: true, inputs: [], name: 'totalSupply', outputs: [{ name: '', type: 'uint256' }], payable: false, stateMutability: 'view', type: 'function' }
];

export function getTronWeb() {
  const config = getNetworkConfig();
  const apiKey = process.env.TRON_API_KEY || process.env.TRONGRID_API_KEY || process.env["TRON-PRO-API-KEY"];
  const headers = apiKey ? { "TRON-PRO-API-KEY": apiKey } : {};
  return new TronWeb({ fullHost: config.fullHost, headers });
}
export async function getTokenContract(addressOverride) {
  const config = getNetworkConfig(), contractAddress = String(addressOverride || config.contractAddress || "").trim();
  if (!contractAddress) {
    const error = new Error("No token contract is configured. Set TRON_CONTRACT_ADDRESS in Render to a deployed TRC-20 contract on the selected network.");
    error.status = 503;
    throw error;
  }
  const tronWeb = getTronWeb();
  if (!tronWeb.isAddress(contractAddress)) {
    const error = new Error("Token contract address is invalid for the selected TRON network.");
    error.status = 400;
    throw error;
  }
  const normalize = value => {
    try { return tronWeb.address.toHex(value).toLowerCase(); } catch { return String(value).trim().toLowerCase(); }
  };
  const allowed = (process.env.TRON_ALLOWED_CONTRACT_ADDRESSES || "").split(",").map(x => x.trim()).filter(Boolean);
  // The operator-configured default contract is always permitted. Additional
  // contract overrides must be explicitly listed in TRON_ALLOWED_CONTRACT_ADDRESSES.
  const permitted = [config.contractAddress, ...allowed].filter(Boolean).map(normalize);
  if (!permitted.includes(normalize(contractAddress))) {
    const error = new Error("Token contract is not permitted. Use the configured TRON_CONTRACT_ADDRESS or add this contract to TRON_ALLOWED_CONTRACT_ADDRESSES.");
    error.status = 403;
    throw error;
  }
  try {
    let contract = null;
    // Prefer a node-published ABI, then fall back to standard TRC-20 methods.
    try { contract = await tronWeb.contract().at(contractAddress); } catch { contract = null; }
    if (!contract || typeof contract.balanceOf !== "function" || typeof contract.allowance !== "function") {
      contract = await tronWeb.contract(STANDARD_TRC20_ABI, contractAddress);
    }
    if (!contract || typeof contract.balanceOf !== "function" || typeof contract.allowance !== "function") {
      throw new Error("Contract does not expose standard TRC-20 balanceOf and allowance methods");
    }
    return { tronWeb, config, contractAddress, contract };
  } catch (cause) {
    const error = new Error("Unable to load a usable TRC-20 interface for this contract on the selected network. Verify that it is deployed and implements standard TRC-20 methods.");
    error.status = 502;
    error.cause = cause;
    throw error;
  }
}

/**
 * Classify a solidified TRON transaction receipt conservatively.
 * Missing/unknown receipt data is not proof of failure; keep it pending until
 * the node returns an explicit execution result.
 */
export function classifyConfirmedReceipt(receiptResult) {
  const result = String(receiptResult || "").trim().toUpperCase();
  if (result === "SUCCESS") return "confirmed";
  // A missing, transient, or unrecognized provider value is not proof of a
  // failed contract execution. Keep it pending until a known TRON result arrives.
  if (!result || result === "UNKNOWN" || result === "PENDING") return "pending";
  const failures = new Set([
    "REVERT", "BAD_JUMP_DESTINATION", "OUT_OF_MEMORY", "PRECOMPILED_CONTRACT",
    "STACK_TOO_SMALL", "STACK_TOO_LARGE", "ILLEGAL_OPERATION", "OUT_OF_ENERGY",
    "OUT_OF_TIME", "JVM_STACK_OVER_FLOW", "TRANSFER_FAILED",
    "CONTRACT_VALIDATE_ERROR", "CONTRACT_EXE_ERROR", "BANDWIDTH_ERROR",
    "DUP_TRANSACTION_ERROR", "TAPOS_ERROR", "TOO_BIG_TRANSACTION_ERROR",
    "TRANSACTION_EXPIRATION_ERROR", "SERVER_BUSY", "OTHER_ERROR", "FAILED"
  ]);
  return failures.has(result) ? "failed" : "pending";
}

async function readHistoryJson(response, source) {
  const contentType = response.headers.get("content-type") || "unknown content-type";
  const body = await response.text();

  if (!response.ok) {
    const error = new Error(`TRON ${source} history API returned HTTP ${response.status} (${contentType})`);
    error.status = 502;
    throw error;
  }

  // Some misconfigured RPC URLs, gateways, and access-denied pages return HTML
  // with HTTP 200. Detect that explicitly instead of leaking a JSON SyntaxError.
  if (!contentType.toLowerCase().includes("json")) {
    const error = new Error(`TRON ${source} history API returned a non-JSON response (${contentType}). Check that TRON_API_URL points to the provider's REST API base URL, not its RPC/dashboard URL.`);
    error.status = 502;
    throw error;
  }

  try {
    return JSON.parse(body);
  } catch {
    const error = new Error(`TRON ${source} history API returned invalid JSON (HTTP ${response.status}). Check the configured TRON_API_URL/provider response.`);
    error.status = 502;
    throw error;
  }
}

export async function getAccountHistory(address, limit = 20) {
  const config = getNetworkConfig(), tronWeb = getTronWeb();
  if (!tronWeb.isAddress(address)) {
    const error = new Error("Valid TRON address required");
    error.status = 400;
    throw error;
  }
  const safeLimit = Math.max(1, Math.min(Number(limit) || 20, 50));
  const apiKey = process.env.TRON_API_KEY || process.env.TRONGRID_API_KEY || process.env["TRON-PRO-API-KEY"];
  const headers = { Accept: "application/json", ...(apiKey ? { "TRON-PRO-API-KEY": apiKey } : {}) };
  const base = config.apiUrl.replace(/\/+$/, "").replace(/\/v1$/i, "");
  const addressPath = encodeURIComponent(address);
  const urls = [
    `${base}/v1/accounts/${addressPath}/transactions?limit=${safeLimit}&only_confirmed=true`,
    `${base}/v1/accounts/${addressPath}/transactions/trc20?limit=${safeLimit}&only_confirmed=true`
  ];
  const results = await Promise.allSettled(urls.map(async (url, index) => {
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
    return readHistoryJson(response, index === 0 ? "native" : "TRC-20");
  }));
  const warnings = [];
  const native = results[0].status === "fulfilled" ? results[0].value : null;
  const trc20 = results[1].status === "fulfilled" ? results[1].value : null;
  if (!native) warnings.push({ source: "native", message: results[0].reason?.message || "Native history is unavailable" });
  if (!trc20) warnings.push({ source: "trc20", message: results[1].reason?.message || "TRC-20 history is unavailable" });
  if (!native && !trc20) {
    const error = new Error(`Both TRON history endpoints failed. Check TRON_API_URL for the selected network. ${warnings.map(x => x.message).join("; ")}`);
    error.status = 502;
    throw error;
  }
  return {
    transactions: Array.isArray(native?.data) ? native.data : [],
    tokenTransactions: Array.isArray(trc20?.data) ? trc20.data : [],
    warnings
  };
}


// Master write controls are operator-configured in Render. These gates only
// permit transaction construction; the wallet owner must still sign each spend.
export function assertTestnetWritesEnabled(action) {
  // The selected network must first be enabled by its corresponding Render switch.
  const { network } = getNetworkConfig();
  const isTestnet = ["testnet", "nile", "shasta", "nile-testnet", "shasta-testnet"].includes(network);
  const isMainnet = network === "mainnet";
  const testnetOnly = envEnabled("TRON_TESTNET_ONLY_WRITES", false);
  const mainnetOnly = envEnabled("TRON_MAINNET_ONLY_WRITES", false);

  if (testnetOnly && mainnetOnly) {
    const error = new Error("TRON_TESTNET_ONLY_WRITES and TRON_MAINNET_ONLY_WRITES cannot both be enabled");
    error.status = 409;
    throw error;
  }
  if (testnetOnly && !isTestnet) {
    const error = new Error(`${action || "This"} write operation is disabled because TRON_TESTNET_ONLY_WRITES is enabled and TRON_NETWORK is ${network}`);
    error.status = 403;
    throw error;
  }
  if (mainnetOnly && !isMainnet) {
    const error = new Error(`${action || "This"} write operation is disabled because TRON_MAINNET_ONLY_WRITES is enabled and TRON_NETWORK is ${network}`);
    error.status = 403;
    throw error;
  }
}

export function assertBalanceWriteEnabled(action) {
  const native = action === "trx-transfer";
  const flag = native ? "TRON_NATIVE_BALANCE_WRITE_ENABLED" : "TRON_BALANCE_WRITE_ENABLED";
  if (!envEnabled(flag, false)) {
    const error = new Error(`${native ? "Native TRX" : "TRC-20 token"} balance-changing transactions are disabled by Render environment settings (${flag})`);
    error.status = 403;
    throw error;
  }
}

export function getTokenActionFeatureFlag(action) {
  return ({ transfer: "TRON_TRANSFER_ENABLED", "token-withdraw": "TRON_TOKEN_WITHDRAW_ENABLED", transferFrom: "TRON_TRANSFER_FROM_ENABLED", approve: "TRON_APPROVE_ENABLED", mint: "TRON_MINT_ENABLED", burn: "TRON_BURN_ENABLED" })[action] || null;
}

export async function buildUnsignedTokenTransaction({ action, contractAddress, signerAddress, ownerAddress, recipientAddress, spenderAddress, amountRaw }) {
  assertBalanceWriteEnabled(action);
  assertTestnetWritesEnabled(action);
  const enabledName = getTokenActionFeatureFlag(action);
  if (!enabledName || !envEnabled(enabledName)) throw new Error(`${action} is disabled by Render environment settings`);
  const { tronWeb, config, contractAddress: target } = await getTokenContract(contractAddress);
  const address = value => typeof value === "string" && tronWeb.isAddress(value);
  if (!address(signerAddress)) throw new Error("A valid connected wallet signer address is required");
  if (!/^\d+$/.test(String(amountRaw || "")) || (action !== "approve" && BigInt(amountRaw) <= 0n)) throw new Error("amountRaw must be a non-negative integer for approval, and positive for other actions");
  const amount = String(amountRaw);
  let selector, parameters;
  if (action === "transfer" || action === "token-withdraw") {
    if (!address(ownerAddress) || !address(recipientAddress) || signerAddress !== ownerAddress) throw new Error("The signer must match the token owner and a valid recipient is required");
    selector = "transfer(address,uint256)"; parameters = [{ type: "address", value: recipientAddress }, { type: "uint256", value: amount }];
  } else if (action === "approve") {
    if (!address(ownerAddress) || !address(spenderAddress) || signerAddress !== ownerAddress) throw new Error("The signer must match the token owner and a valid spender is required");
    selector = "approve(address,uint256)"; parameters = [{ type: "address", value: spenderAddress }, { type: "uint256", value: amount }];
  } else if (action === "transferFrom") {
    if (!address(ownerAddress) || !address(recipientAddress) || !address(spenderAddress) || signerAddress !== spenderAddress) throw new Error("The connected signer must be the approved spender");
    selector = "transferFrom(address,address,uint256)"; parameters = [{ type: "address", value: ownerAddress }, { type: "address", value: recipientAddress }, { type: "uint256", value: amount }];
  } else if (action === "mint") {
    if (!address(recipientAddress)) throw new Error("A valid mint recipient address is required");
    selector = process.env.TRON_MINT_FUNCTION || "mint(address,uint256)"; parameters = [{ type: "address", value: recipientAddress }, { type: "uint256", value: amount }];
  } else if (action === "burn") {
    if (!address(ownerAddress) || signerAddress !== ownerAddress) throw new Error("The signer must match the token holder for burn");
    selector = process.env.TRON_BURN_FUNCTION || "burn(uint256)"; parameters = [{ type: "uint256", value: amount }];
  } else throw new Error("Unsupported token transaction action");
  const built = await tronWeb.transactionBuilder.triggerSmartContract(target, selector,
    { feeLimit: config.feeLimit, callValue: 0, shouldPollResponse: false }, parameters, signerAddress);
  if (!built?.result?.result || !built.transaction) throw new Error("TRON node did not return an unsigned transaction");
  return { network: config.network, chainId: config.chainId, contractAddress: target, action, signerAddress, method: selector, transaction: built.transaction, signingRequired: true, broadcastByServer: false };
}
export function createTronLinkDeepLink(request) {
  return `tronlinkoutside://pull.activity?param=${encodeURIComponent(JSON.stringify(request))}`;
}
export function getWalletDappConfig() {
  const dappUrl = process.env.TRON_DAPP_URL, callbackUrl = process.env.TRON_WALLET_CALLBACK_URL;
  if (!dappUrl || !/^https:\/\//i.test(dappUrl)) throw new Error("TRON_DAPP_URL must be a public HTTPS URL");
  if (!callbackUrl || !/^https:\/\//i.test(callbackUrl)) throw new Error("TRON_WALLET_CALLBACK_URL must be a public HTTPS URL");
  const config = getNetworkConfig();
  return { dappUrl, callbackUrl, chainId: config.chainId, network: config.network };
}

export async function buildUnsignedTrxTransfer({ signerAddress, recipientAddress, amountSun }) {
  assertBalanceWriteEnabled("trx-transfer");
  assertTestnetWritesEnabled("trx-transfer");
  if (!envEnabled("TRON_TRX_TRANSFER_ENABLED")) throw new Error("TRX transfers are disabled by Render environment settings");
  const web = getTronWeb();
  if (!web.isAddress(signerAddress) || !web.isAddress(recipientAddress)) throw new Error("Valid sender and recipient TRON addresses are required");
  if (!/^\d+$/.test(String(amountSun || "")) || !Number.isSafeInteger(Number(amountSun)) || Number(amountSun) <= 0) throw new Error("amountSun must be a positive safe integer");
  const transaction = await web.transactionBuilder.sendTrx(recipientAddress, Number(amountSun), signerAddress);
  if (!transaction?.txID || !transaction?.raw_data_hex) throw new Error("TRON node did not return an unsigned TRX transaction");
  const config = getNetworkConfig();
  return { network: config.network, chainId: config.chainId, action: "trx-transfer", signerAddress, method: "TransferContract", transaction, signingRequired: true, broadcastByServer: false };
}

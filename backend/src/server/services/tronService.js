import TronWeb from "tronweb";

// Render environment variables are the operator source of truth.
// A feature/network is enabled unless explicitly set to false.
export function envEnabled(name, fallback = true) {
  const value = process.env[name];
  if (value == null || value.trim() === "") return fallback;
  return !["false", "0", "off", "no"].includes(value.trim().toLowerCase());
}

export function getNetworkConfig() {
  const network = String(process.env.TRON_NETWORK || "testnet").toLowerCase();
  if (!["mainnet", "testnet"].includes(network)) throw new Error("TRON_NETWORK must be mainnet or testnet");
  const enabled = envEnabled(network === "mainnet" ? "TRON_MAINNET_ENABLED" : "TRON_TESTNET_ENABLED");
  if (!enabled) throw new Error(`TRON ${network} is disabled by Render environment settings`);
  const fullHost = process.env.TRON_RPC_URL;
  if (!fullHost || !/^https:\/\//i.test(fullHost)) throw new Error("TRON_RPC_URL must be an HTTPS endpoint");
  const decimals = Number(process.env.TRON_TOKEN_DECIMALS || 6);
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 30) throw new Error("TRON_TOKEN_DECIMALS must be an integer from 0 to 30");
  // The operator may provide the chain ID matching the configured endpoint.
  const chainId = String(process.env.TRON_CHAIN_ID || (network === "mainnet" ? "0x2b6653dc" : "0xcd8690dc")).toLowerCase();
  return { network, chainId, fullHost, apiUrl: process.env.TRON_API_URL || new URL(fullHost).origin,
    contractAddress: process.env.TRON_CONTRACT_ADDRESS || process.env.FLASHUSDT_ADDRESS || "", decimals,
    feeLimit: Number(process.env.TRON_FEE_LIMIT || 100000000) };
}
export function getTronWeb() {
  const config = getNetworkConfig();
  const headers = process.env.TRON_API_KEY ? { "TRON-PRO-API-KEY": process.env.TRON_API_KEY } : {};
  return new TronWeb({ fullHost: config.fullHost, headers });
}
export async function getTokenContract(addressOverride) {
  const config = getNetworkConfig(), contractAddress = addressOverride || config.contractAddress;
  if (!contractAddress) throw new Error("A TRON token contract address is required");
  const tronWeb = getTronWeb();
  if (!tronWeb.isAddress(contractAddress)) throw new Error("Token contract address is invalid");
  const allowed = (process.env.TRON_ALLOWED_CONTRACT_ADDRESSES || "").split(",").map(x => x.trim()).filter(Boolean);
  if (allowed.length && !allowed.includes(contractAddress)) throw new Error("Token contract is not in TRON_ALLOWED_CONTRACT_ADDRESSES");
  return { tronWeb, config, contractAddress, contract: await tronWeb.contract().at(contractAddress) };
}
export async function getAccountHistory(address, limit = 20) {
  const config = getNetworkConfig(), tronWeb = getTronWeb();
  if (!tronWeb.isAddress(address)) throw new Error("Valid TRON address required");
  const safeLimit = Math.max(1, Math.min(Number(limit) || 20, 50));
  const headers = process.env.TRON_API_KEY ? { "TRON-PRO-API-KEY": process.env.TRON_API_KEY } : {};
  const base = config.apiUrl.replace(/\/$/, "");
  const [normal, trc20] = await Promise.all([
    fetch(`${base}/v1/accounts/${encodeURIComponent(address)}/transactions?limit=${safeLimit}&only_confirmed=true`, { headers }),
    fetch(`${base}/v1/accounts/${encodeURIComponent(address)}/transactions/trc20?limit=${safeLimit}&only_confirmed=true`, { headers })]);
  if (!normal.ok || !trc20.ok) throw new Error(`TRON history API returned HTTP ${!normal.ok ? normal.status : trc20.status}`);
  const [transactions, tokenTransactions] = await Promise.all([normal.json(), trc20.json()]);
  return { transactions: transactions.data || [], tokenTransactions: tokenTransactions.data || [] };
}
export async function buildUnsignedTokenTransaction({ action, contractAddress, signerAddress, ownerAddress, recipientAddress, spenderAddress, amountRaw }) {
  const enabledNames = { transfer: "TRON_TRANSFER_ENABLED", transferFrom: "TRON_TRANSFER_FROM_ENABLED", approve: "TRON_APPROVE_ENABLED", mint: "TRON_MINT_ENABLED", burn: "TRON_BURN_ENABLED" };
  const enabledName = enabledNames[action];
  if (!enabledName || !envEnabled(enabledName)) throw new Error(`${action} is disabled by Render environment settings`);
  const { tronWeb, config, contractAddress: target } = await getTokenContract(contractAddress);
  const address = value => typeof value === "string" && tronWeb.isAddress(value);
  if (!address(signerAddress)) throw new Error("A valid connected wallet signer address is required");
  if (!/^\d+$/.test(String(amountRaw || "")) || BigInt(amountRaw) <= 0n) throw new Error("amountRaw must be a positive integer in the token's smallest units");
  const amount = String(amountRaw);
  let selector, parameters;
  if (action === "transfer") {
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
  if (!envEnabled("TRON_TRX_TRANSFER_ENABLED")) throw new Error("TRX transfers are disabled by Render environment settings");
  const web = getTronWeb();
  if (!web.isAddress(signerAddress) || !web.isAddress(recipientAddress)) throw new Error("Valid sender and recipient TRON addresses are required");
  if (!/^\d+$/.test(String(amountSun || "")) || !Number.isSafeInteger(Number(amountSun)) || Number(amountSun) <= 0) throw new Error("amountSun must be a positive safe integer");
  const transaction = await web.transactionBuilder.sendTrx(recipientAddress, Number(amountSun), signerAddress);
  if (!transaction?.txID || !transaction?.raw_data_hex) throw new Error("TRON node did not return an unsigned TRX transaction");
  const config = getNetworkConfig();
  return { network: config.network, chainId: config.chainId, action: "trx-transfer", signerAddress, method: "TransferContract", transaction, signingRequired: true, broadcastByServer: false };
}

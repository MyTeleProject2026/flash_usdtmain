import OracleObservation from "../models/OracleObservation.js";
import {
  getNetworkConfig, getNetworkEnvValue, getProviderHeaders, getTronWeb
} from "./tronService.js";
import { assertTronNetworkIdentity } from "./tronChainIdentity.js";
import { aggregateVerifiedPoolTwaps } from "./oracleTwapAggregation.js";
import { verifyUsdtPoolCandidatesOnChain } from "./tronPoolVerifier.js";
import { convertTwapPriceToOracleUnits, buildOracleProvenanceDigest } from "./oracleReporterPolicy.js";

const ORACLE_ABI = [
  { constant: true, inputs: [], name: "owner", outputs: [{ name: "", type: "address" }], stateMutability: "view", type: "function" },
  { constant: true, inputs: [{ name: "reporter", type: "address" }], name: "reporters", outputs: [{ name: "", type: "bool" }], stateMutability: "view", type: "function" },
  { constant: true, inputs: [], name: "minimumSources", outputs: [{ name: "", type: "uint16" }], stateMutability: "view", type: "function" },
  { constant: true, inputs: [], name: "maxPriceAge", outputs: [{ name: "", type: "uint256" }], stateMutability: "view", type: "function" },
  { constant: true, inputs: [], name: "paused", outputs: [{ name: "", type: "bool" }], stateMutability: "view", type: "function" },
  { constant: true, inputs: [{ name: "token", type: "address" }], name: "getPrice", outputs: [
    { name: "answer", type: "int256" }, { name: "updatedAt", type: "uint256" },
    { name: "sourceCount", type: "uint16" }, { name: "sourceDigest", type: "bytes32" },
    { name: "stale", type: "bool" }
  ], stateMutability: "view", type: "function" }
];

const valueOf = (result, name, index) => result?.[name] ?? result?.[index];
const fail = (status, message) => { const error = new Error(message); error.status = status; throw error; };

/**
 * Builds an unsigned Mainnet oracle update for the user's already registered
 * wallet. No private key is loaded by this service and no transaction is sent.
 */
export async function prepareWalletOraclePublication({ tokenAddress, signerAddress }) {
  const config = getNetworkConfig();
  const chainId = String(config.chainId || "").trim().toLowerCase();
  const isMainnet = /mainnet/i.test(String(config.networkKind || config.networkClass || config.network)) ||
    String(config.network).toLowerCase() === "tron" ||
    chainId === "728126428" || chainId === "0x2b6653dc";
  if (!isMainnet) fail(403, "On-chain oracle publication is restricted to the configured TRON Mainnet profile");
  const walletPublishingEnabled = String(getNetworkEnvValue("TRON_ORACLE_WALLET_PUBLISHING_ENABLED", config.network, "false")).trim().toLowerCase() === "true";
  if (!walletPublishingEnabled) fail(403, "Interactive oracle publication is disabled by Render configuration");
  const web = getTronWeb(config.network);
  if (!web.isAddress(tokenAddress) || !web.isAddress(signerAddress)) {
    fail(400, "A valid TRC-20 token address and registered wallet address are required");
  }
  const jsonRpcUrl = [
    getNetworkEnvValue("TRON_JSON_RPC_URL", config.network, ""),
    getNetworkEnvValue("SWIFTNODES_TRON_RPC_URL", config.network, "")
  ].map(value => String(value ?? "").trim()).find(Boolean) || null;
  const headers = getProviderHeaders(config.network, jsonRpcUrl || config.fullHost);
  await assertTronNetworkIdentity({
    network: "mainnet", configuredChainId: config.chainId,
    rpcUrl: config.fullHost, jsonRpcUrl, headers
  });

  const oracleAddress = String(getNetworkEnvValue("TRON_ORACLE_CONTRACT_ADDRESS", config.network, "")).trim();
  if (!web.isAddress(oracleAddress)) fail(409, "TRON_ORACLE_CONTRACT_ADDRESS is not configured with a deployed Mainnet oracle");
  const code = await web.trx.getContract(oracleAddress);
  if (!code?.bytecode || /^0x?0*$/.test(String(code.bytecode))) fail(409, "Configured oracle address has no deployed contract bytecode");
  const oracle = await web.contract(ORACLE_ABI, oracleAddress);
  const [authorized, paused, minimumSourcesRaw, maxAgeRaw] = await Promise.all([
    oracle.reporters(signerAddress).call(),
    oracle.paused().call(),
    oracle.minimumSources().call(),
    oracle.maxPriceAge().call()
  ]);
  if (!(authorized === true || String(authorized).toLowerCase() === "true")) {
    fail(403, "Your existing wallet is not yet authorized as a reporter by the oracle owner. No new wallet is required, but the owner must authorize this address once.");
  }
  if (paused === true || String(paused).toLowerCase() === "true") fail(409, "The deployed oracle is paused");
  const minimumSources = Number(minimumSourcesRaw);
  const maxAge = Number(maxAgeRaw);
  if (!Number.isInteger(minimumSources) || minimumSources < 2 || !Number.isSafeInteger(maxAge) || maxAge < 60) {
    fail(409, "The deployed oracle source-count or freshness policy is invalid");
  }

  const block = await web.trx.getCurrentBlock();
  const nowSeconds = Math.floor(Number(block?.block_header?.raw_data?.timestamp) / 1000);
  if (!Number.isSafeInteger(nowSeconds)) fail(502, "Unable to read the current Mainnet block timestamp");
  const tokenContract = await web.contract([{
    constant: true, inputs: [], name: "decimals", outputs: [{ name: "", type: "uint8" }],
    stateMutability: "view", type: "function"
  }], tokenAddress);
  const tokenDecimals = Number(await tokenContract.decimals().call());
  if (!Number.isInteger(tokenDecimals) || tokenDecimals < 0 || tokenDecimals > 30) {
    fail(409, "The selected token does not expose valid TRC-20 decimal metadata");
  }

  const tokenKey = web.address.toHex(tokenAddress).toLowerCase();
  const rows = await OracleObservation.find({
    network: "mainnet", tokenAddress: tokenKey,
    onChainVerified: true, marketSourceCount: { $gte: 1 },
    twapFromPrevious: { $ne: null }
  }).sort({ blockTimestamp: -1 }).limit(200).lean();
  const latestByPool = new Map();
  for (const row of rows) if (!latestByPool.has(row.poolAddress)) latestByPool.set(row.poolAddress, row);
  const aggregate = aggregateVerifiedPoolTwaps({
    observations: [...latestByPool.values()], nowSeconds,
    minimumPools: minimumSources, minimumFactories: minimumSources,
    maximumObservationAgeSeconds: Math.min(15 * 60, maxAge)
  });
  if (!aggregate.eligibleForReporter || aggregate.poolCount < minimumSources || aggregate.sourceCount < minimumSources) {
    fail(409, aggregate.reason || "Insufficient independent verified Mainnet TWAP sources");
  }
  const observedAt = Number(aggregate.observationTimestamp);
  if (!Number.isSafeInteger(observedAt) || observedAt > nowSeconds || nowSeconds - observedAt > maxAge) {
    fail(409, "The aggregated TWAP observation is outside the deployed oracle freshness policy");
  }

  const rowsByPool = new Map(rows.map(row => [row.poolAddress, row]));
  const verification = await verifyUsdtPoolCandidatesOnChain({
    contractAddress: tokenAddress, network: "mainnet", profileNetwork: config.network, tronWeb: web,
    candidatePools: aggregate.pools.map(pool => {
      const row = rowsByPool.get(pool.poolAddress);
      return {
        poolAddress: pool.poolAddress, dex: row?.dex || "", eligible: true,
        sourceAgreement: Number(row?.marketSourceCount) >= 2,
        onChainQuoteOnly: Number(row?.marketSourceCount) < 2,
        marketPriceUsdt: row?.marketPriceUsdt || null
      };
    })
  });
  const verifiedFactories = new Map((verification.pools || [])
    .filter(pool => pool.verified && pool.factoryAddress)
    .map(pool => [web.address.toHex(pool.poolAddress).toLowerCase(), web.address.toHex(pool.factoryAddress).toLowerCase()]));
  const allPoolsVerified = aggregate.pools.every(pool =>
    verifiedFactories.get(web.address.toHex(pool.poolAddress).toLowerCase()) ===
    web.address.toHex(pool.factoryAddress).toLowerCase());
  if (!allPoolsVerified) fail(409, "Fresh on-chain verification did not confirm every TWAP pool and its configured factory");

  const current = await oracle.getPrice(tokenAddress).call();
  const currentUpdatedAt = Number(valueOf(current, "updatedAt", 1) || 0);
  if (Number.isSafeInteger(currentUpdatedAt) && currentUpdatedAt >= observedAt) {
    fail(409, "The oracle already contains an equal or newer observation for this token");
  }
  const price = convertTwapPriceToOracleUnits(aggregate.medianPriceScaled);
  const sourceCount = Number(aggregate.sourceCount);
  if (!Number.isInteger(sourceCount) || sourceCount < minimumSources || sourceCount > 65535) {
    fail(409, "The verified source count is outside the deployed uint16 oracle policy");
  }
  const sourceDigest = buildOracleProvenanceDigest({
    tokenAddress, priceScaled: aggregate.medianPriceScaled,
    observationTimestamp: observedAt, pools: aggregate.pools
  });
  const feeLimit = Number(getNetworkEnvValue("TRON_ORACLE_FEE_LIMIT", config.network, "100000000"));
  if (!Number.isSafeInteger(feeLimit) || feeLimit <= 0 || feeLimit > 1_000_000_000) {
    fail(409, "TRON_ORACLE_FEE_LIMIT must be a positive safe integer no greater than 1,000,000,000 SUN");
  }
  const parameters = [
    { type: "address", value: tokenAddress },
    { type: "uint256", value: String(price) },
    { type: "uint256", value: String(observedAt) },
    { type: "uint16", value: String(sourceCount) },
    { type: "bytes32", value: sourceDigest }
  ];
  const built = await web.transactionBuilder.triggerSmartContract(
    oracleAddress,
    "updatePrice(address,uint256,uint256,uint16,bytes32)",
    { feeLimit, callValue: 0, shouldPollResponse: false },
    parameters,
    signerAddress
  );
  if (!built?.result?.result || !built?.transaction?.txID ||
      !built.transaction.raw_data || !built.transaction.raw_data_hex) {
    fail(502, "TRON RPC did not return a complete unsigned oracle transaction");
  }
  return {
    transaction: built.transaction,
    action: "oracle-publish",
    network: config.network,
    chainId: config.chainId,
    signerAddress,
    oracleAddress,
    tokenAddress,
    price: String(price),
    priceDecimals: 8,
    observedAt,
    sourceCount,
    sourceDigest,
    poolCount: aggregate.poolCount,
    factoryCount: aggregate.factoryCount,
    feeLimitSun: feeLimit,
    signingMode: "existing-wallet-local-signature"
  };
}

/** Build an unsigned owner-authorized self-registration for the existing wallet. */
export async function prepareWalletReporterAuthorization({ signerAddress }) {
  const config = getNetworkConfig();
  const chainId = String(config.chainId || "").trim().toLowerCase();
  const isMainnet = /mainnet/i.test(String(config.networkKind || config.networkClass || config.network)) ||
    String(config.network).toLowerCase() === "tron" ||
    chainId === "728126428" || chainId === "0x2b6653dc";
  if (!isMainnet) fail(403, "Reporter authorization is restricted to the configured TRON Mainnet profile");
  const walletPublishingEnabled = String(getNetworkEnvValue("TRON_ORACLE_WALLET_PUBLISHING_ENABLED", config.network, "false")).trim().toLowerCase() === "true";
  if (!walletPublishingEnabled) fail(403, "Interactive oracle reporter authorization is disabled by Render configuration");
  const web = getTronWeb(config.network);
  if (!web.isAddress(signerAddress)) fail(400, "A valid existing TRON wallet address is required");
  const jsonRpcUrl = [
    getNetworkEnvValue("TRON_JSON_RPC_URL", config.network, ""),
    getNetworkEnvValue("SWIFTNODES_TRON_RPC_URL", config.network, "")
  ].map(value => String(value ?? "").trim()).find(Boolean) || null;
  const headers = getProviderHeaders(config.network, jsonRpcUrl || config.fullHost);
  await assertTronNetworkIdentity({
    network: "mainnet", configuredChainId: config.chainId,
    rpcUrl: config.fullHost, jsonRpcUrl, headers
  });
  const oracleAddress = String(getNetworkEnvValue("TRON_ORACLE_CONTRACT_ADDRESS", config.network, "")).trim();
  if (!web.isAddress(oracleAddress)) fail(409, "TRON_ORACLE_CONTRACT_ADDRESS is not configured");
  const code = await web.trx.getContract(oracleAddress);
  if (!code?.bytecode || /^0x?0*$/.test(String(code.bytecode))) fail(409, "Configured oracle address has no deployed contract bytecode");
  const oracle = await web.contract(ORACLE_ABI, oracleAddress);
  const [owner, alreadyAuthorized] = await Promise.all([
    oracle.owner().call(), oracle.reporters(signerAddress).call()
  ]);
  if (web.address.toHex(owner).toLowerCase() !== web.address.toHex(signerAddress).toLowerCase()) {
    fail(403, "Only the deployed oracle owner can authorize this wallet. Connect the existing wallet that owns the oracle, or have the current owner authorize this address.");
  }
  if (alreadyAuthorized === true || String(alreadyAuthorized).toLowerCase() === "true") {
    fail(409, "This wallet is already authorized as an oracle reporter");
  }
  const feeLimit = Number(getNetworkEnvValue("TRON_ORACLE_FEE_LIMIT", config.network, "100000000"));
  if (!Number.isSafeInteger(feeLimit) || feeLimit <= 0 || feeLimit > 1_000_000_000) {
    fail(409, "TRON_ORACLE_FEE_LIMIT must be a positive safe integer no greater than 1,000,000,000 SUN");
  }
  const built = await web.transactionBuilder.triggerSmartContract(
    oracleAddress, "setReporter(address,bool)",
    { feeLimit, callValue: 0, shouldPollResponse: false },
    [{ type: "address", value: signerAddress }, { type: "bool", value: true }],
    signerAddress
  );
  if (!built?.result?.result || !built?.transaction?.txID ||
      !built.transaction.raw_data || !built.transaction.raw_data_hex) {
    fail(502, "TRON RPC did not return a complete unsigned reporter-authorization transaction");
  }
  return {
    transaction: built.transaction,
    action: "oracle-authorize-reporter",
    network: config.network,
    chainId: config.chainId,
    signerAddress,
    oracleAddress,
    feeLimitSun: feeLimit
  };
}

/**
 * Prepare an explicitly classified operator quote. This does not write to the
 * verified-market price mapping and requires the connected authorized reporter.
 */
export async function prepareWalletOperatorQuote({ tokenAddress, signerAddress, priceUsdt }) {
  const config = getNetworkConfig();
  const chainId = String(config.chainId || "").trim().toLowerCase();
  const isMainnet = /mainnet/i.test(String(config.networkKind || config.networkClass || config.network)) ||
    String(config.network).toLowerCase() === "tron" || chainId === "728126428" || chainId === "0x2b6653dc";
  if (!isMainnet) fail(403, "Operator quote publication is restricted to TRON Mainnet");
  if (String(getNetworkEnvValue("TRON_ORACLE_WALLET_PUBLISHING_ENABLED", config.network, "false")).trim().toLowerCase() !== "true") {
    fail(403, "Interactive oracle publication is disabled by Render configuration");
  }
  const web = getTronWeb(config.network);
  if (!web.isAddress(tokenAddress) || !web.isAddress(signerAddress)) fail(400, "Valid token and signer addresses are required");
  const parsed = Number(priceUsdt);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 1e12 || !/^\d+(?:\.\d{1,8})?$/.test(String(priceUsdt).trim())) {
    fail(400, "USDT-per-token quote must be a positive decimal with at most 8 decimal places");
  }
  const price = BigInt(Math.round(parsed * 1e8));
  if (price <= 0n) fail(400, "Quote is below the supported precision");
  const oracleAddress = String(getNetworkEnvValue("TRON_ORACLE_CONTRACT_ADDRESS", config.network, "")).trim();
  if (!web.isAddress(oracleAddress)) fail(409, "TRON_ORACLE_CONTRACT_ADDRESS is not configured");
  const code = await web.trx.getContract(oracleAddress);
  if (!code?.bytecode || /^0x?0*$/.test(String(code.bytecode))) fail(409, "Configured oracle address has no deployed contract bytecode");
  const oracleAbi = [
    { constant: true, inputs: [{name:"reporter",type:"address"}], name:"reporters", outputs:[{name:"",type:"bool"}], stateMutability:"view", type:"function" }
  ];
  const oracle = await web.contract(oracleAbi, oracleAddress);
  const authorized = await oracle.reporters(signerAddress).call();
  if (!(authorized === true || String(authorized).toLowerCase() === "true")) fail(403, "Connected wallet is not an authorized Oracle reporter");
  const tokenContract = await web.contract([{constant:true,inputs:[],name:"decimals",outputs:[{name:"",type:"uint8"}],stateMutability:"view",type:"function"}], tokenAddress);
  const tokenDecimals = Number(await tokenContract.decimals().call());
  if (!Number.isInteger(tokenDecimals) || tokenDecimals < 0 || tokenDecimals > 30) fail(422, "Selected address is not a valid deployed TRC-20 token");
  const observedAt = Math.floor(Date.now() / 1000);
  const quoteDigest = web.sha3(web.utils.utf8ToHex(JSON.stringify({
    type: "OPERATOR_QUOTE", tokenAddress: web.address.toHex(tokenAddress),
    priceUsdt: String(priceUsdt).trim(), observedAt, signerAddress: web.address.toHex(signerAddress)
  })));
  const feeLimit = Number(getNetworkEnvValue("TRON_ORACLE_FEE_LIMIT", config.network, "100000000"));
  if (!Number.isSafeInteger(feeLimit) || feeLimit <= 0 || feeLimit > 1_000_000_000) fail(409, "TRON_ORACLE_FEE_LIMIT is invalid");
  const built = await web.transactionBuilder.triggerSmartContract(
    oracleAddress, "updateOperatorQuote(address,uint256,uint256,bytes32)",
    { feeLimit, callValue: 0, shouldPollResponse: false },
    [{type:"address",value:tokenAddress},{type:"uint256",value:String(price)},{type:"uint256",value:String(observedAt)},{type:"bytes32",value:quoteDigest}],
    signerAddress
  );
  if (!built?.result?.result || !built?.transaction?.txID || !built.transaction.raw_data || !built.transaction.raw_data_hex) {
    fail(502, "TRON RPC did not return a complete unsigned operator-quote transaction");
  }
  return { transaction: built.transaction, action:"oracle-operator-quote", network:config.network,
    chainId:config.chainId, signerAddress, oracleAddress, tokenAddress,
    price:String(price), priceDecimals:8, observedAt, quoteDigest,
    quoteType:"OPERATOR_QUOTE", feeLimitSun:feeLimit, signingMode:"existing-wallet-local-signature" };
}

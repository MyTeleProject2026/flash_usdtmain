import "dotenv/config";
import mongoose from "mongoose";
import TronWeb from "tronweb";
import connectDb from "../config/dbconnection.js";
import User from "../models/User.js";
import OracleObservation from "../models/OracleObservation.js";
import {
  getNetworkConfig, getNetworkEnvValue, getProviderHeaders, getAccountTokenHoldings
} from "../services/tronService.js";
import { verifyUsdtPoolCandidatesOnChain } from "../services/tronPoolVerifier.js";
import { assertTronNetworkIdentity } from "../services/tronChainIdentity.js";
import { getConfiguredTokens } from "../services/tokenRegistry.js";
import { aggregateVerifiedPoolTwaps } from "../services/oracleTwapAggregation.js";
import {
  buildOracleProvenanceDigest, convertTwapPriceToOracleUnits
} from "../services/oracleReporterPolicy.js";

const ORACLE_ABI = [
  { constant: true, inputs: [{ name: "reporter", type: "address" }], name: "reporters", outputs: [{ name: "", type: "bool" }], stateMutability: "view", type: "function" },
  { constant: true, inputs: [], name: "minimumSources", outputs: [{ name: "", type: "uint16" }], stateMutability: "view", type: "function" },
  { constant: true, inputs: [], name: "maxPriceAge", outputs: [{ name: "", type: "uint256" }], stateMutability: "view", type: "function" },
  { constant: true, inputs: [{ name: "token", type: "address" }], name: "getPrice", outputs: [
    { name: "answer", type: "int256" }, { name: "updatedAt", type: "uint256" },
    { name: "sourceCount", type: "uint16" }, { name: "sourceDigest", type: "bytes32" },
    { name: "stale", type: "bool" }
  ], stateMutability: "view", type: "function" },
  { inputs: [
    { name: "token", type: "address" }, { name: "price", type: "uint256" },
    { name: "observedAt", type: "uint256" }, { name: "sourceCount", type: "uint16" },
    { name: "sourceDigest", type: "bytes32" }
  ], name: "updatePrice", outputs: [], stateMutability: "nonpayable", type: "function" }
];
const ERC20_ABI = [{
  constant: true, inputs: [], name: "decimals", outputs: [{ name: "", type: "uint8" }],
  stateMutability: "view", type: "function"
}];
const USDT_IDENTITY_ABI = [
  { constant: true, inputs: [], name: "name", outputs: [{ name: "", type: "string" }], stateMutability: "view", type: "function" },
  { constant: true, inputs: [], name: "symbol", outputs: [{ name: "", type: "string" }], stateMutability: "view", type: "function" },
  { constant: true, inputs: [], name: "decimals", outputs: [{ name: "", type: "uint8" }], stateMutability: "view", type: "function" }
];
const normalize = (web, address) => web.address.toHex(address).toLowerCase();
const resultValue = (result, name, index) => result?.[name] ?? result?.[index];

async function listMainnetTokens(web, profileNetwork = "mainnet") {
  const candidates = getConfiguredTokens(profileNetwork).map(item => item.contractAddress);
  const users = await User.find({}).select("walletAddress customTokens").lean();
  for (const user of users) {
    for (const token of user.customTokens || []) {
      if ([String(profileNetwork).toLowerCase(), "mainnet"].includes(String(token.network).toLowerCase())) candidates.push(token.contractAddress);
    }
    if (web.isAddress(String(user.walletAddress || ""))) {
      try {
        const holdings = await getAccountTokenHoldings(user.walletAddress, profileNetwork);
        for (const holding of holdings.tokens || []) candidates.push(holding.contractAddress);
      } catch (error) {
        console.warn(JSON.stringify({
          event: "oracle_wallet_token_discovery_unavailable",
          error: error.message
        }));
      }
    }
  }
  const unique = new Map();
  const usdtKey = normalize(web, "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t");
  for (const address of candidates) {
    if (!web.isAddress(String(address || ""))) continue;
    const key = normalize(web, address);
    if (key !== usdtKey) unique.set(key, String(address));
  }
  return [...unique.values()];
}

async function waitForSuccessfulReceipt(web, txId, attempts = 12, intervalMs = 5000) {
  if (!txId) throw new Error("TRON node did not return a transaction ID");
  for (let attempt = 0; attempt < attempts; attempt++) {
    const info = await web.trx.getTransactionInfo(txId).catch(() => null);
    const result = String(info?.receipt?.result || "").toUpperCase();
    if (result === "SUCCESS") return info;
    if (result && result !== "SUCCESS") {
      throw new Error("Oracle publication transaction failed on-chain: " + result);
    }
    await new Promise(resolve => setTimeout(resolve, intervalMs));
  }
  throw new Error("Oracle publication transaction was broadcast but no successful receipt was observed before timeout; retry will reconcile against the on-chain updatedAt value");
}

async function main() {
  const config = getNetworkConfig();
  const chainId = String(config.chainId || "").trim().toLowerCase();
  const isMainnet = /mainnet/i.test(String(config.networkKind || config.networkClass || config.network)) ||
    String(config.network).toLowerCase() === "tron" ||
    chainId === "728126428" || chainId === "0x2b6653dc";
  if (!isMainnet) throw new Error("Oracle reporting is restricted to a configured TRON Mainnet provider");
  const reportingEnabled = String(getNetworkEnvValue("TRON_ORACLE_REPORTING_ENABLED", config.network, "false")).trim().toLowerCase() === "true";
  if (!reportingEnabled) {
    console.log(JSON.stringify({
      event: "oracle_reporter_disabled",
      message: "No signing or publication attempted. Set TRON_ORACLE_REPORTING_ENABLED=true only after deployment and reporter authorization are independently verified."
    }));
    return;
  }

  const privateKey = String(getNetworkEnvValue("TRON_ORACLE_REPORTER_PRIVATE_KEY", config.network, "")).trim();
  const oracleAddress = String(getNetworkEnvValue("TRON_ORACLE_CONTRACT_ADDRESS", config.network, "")).trim();
  const configuredReporterAddress = String(getNetworkEnvValue("TRON_ORACLE_REPORTER_ADDRESS", config.network, "")).trim();
  const feeLimit = Number(getNetworkEnvValue("TRON_ORACLE_FEE_LIMIT", config.network, "100000000"));
  if (!privateKey || !oracleAddress || !configuredReporterAddress) {
    throw new Error("Enabled oracle reporting requires the oracle address, configured reporter address, and protected reporter private key");
  }
  if (!Number.isSafeInteger(feeLimit) || feeLimit <= 0 || feeLimit > 1_000_000_000) {
    throw new Error("TRON_ORACLE_FEE_LIMIT must be a positive safe integer no greater than 1,000,000,000 SUN");
  }

  const rpcHeaders = getProviderHeaders(config.network, config.fullHost);
  await assertTronNetworkIdentity({
    network: "mainnet", configuredChainId: config.chainId,
    rpcUrl: config.fullHost,
    jsonRpcUrl: getNetworkEnvValue("TRON_JSON_RPC_URL", config.network, "") || null,
    headers: rpcHeaders
  });
  const web = new TronWeb({
    fullHost: config.fullHost,
    headers: rpcHeaders,
    privateKey
  });
  if (!web.isAddress(oracleAddress) || !web.isAddress(configuredReporterAddress)) {
    throw new Error("Oracle and configured reporter addresses must be valid TRON addresses");
  }
  const reporterAddress = web.defaultAddress.base58;
  if (!reporterAddress || web.address.toHex(reporterAddress) !== web.address.toHex(configuredReporterAddress)) {
    throw new Error("The reporter private key does not match TRON_ORACLE_REPORTER_ADDRESS");
  }

  await connectDb();
  const [oracleCode, usdtCode] = await Promise.all([
    web.trx.getContract(oracleAddress),
    web.trx.getContract("TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t")
  ]);
  const hasCode = value => Boolean(value?.bytecode && !/^0x?0*$/.test(String(value.bytecode)));
  if (!hasCode(oracleCode)) throw new Error("Configured oracle contract has no deployed bytecode");
  if (!hasCode(usdtCode)) throw new Error("Canonical TRON USDT contract bytecode could not be verified on the configured Mainnet RPC");
  const usdtIdentity = await web.contract(USDT_IDENTITY_ABI, "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t");
  const [usdtName, usdtSymbol, usdtDecimals] = await Promise.all([
    usdtIdentity.name().call(), usdtIdentity.symbol().call(), usdtIdentity.decimals().call()
  ]);
  if (String(usdtName).trim() !== "Tether USD" || String(usdtSymbol).trim().toUpperCase() !== "USDT" || Number(usdtDecimals) !== 6) {
    throw new Error("Canonical TRON USDT contract metadata did not match the expected Tether USD / USDT / 6-decimal identity");
  }
  const oracle = await web.contract(ORACLE_ABI, oracleAddress);
  const [authorized, paused, owner] = await Promise.all([
    oracle.reporters(reporterAddress).call(),
    oracle.paused().call(),
    oracle.owner().call()
  ]);
  if (paused === true || String(paused).toLowerCase() === "true") {
    throw new Error("The deployed VexaPriceOracle is paused; publication is blocked");
  }
  if (web.address.toHex(owner) === web.address.toHex(reporterAddress)) {
    throw new Error("Use a dedicated reporter account separate from the oracle owner");
  }
  const factoryRaw = String(getNetworkEnvValue("TRON_DEX_FACTORY_ADDRESSES_JSON", config.network, "[]"));
  let factoryEntries;
  try { factoryEntries = JSON.parse(factoryRaw); } catch { throw new Error("TRON_DEX_FACTORY_ADDRESSES_JSON must contain a valid JSON array"); }
  if (!Array.isArray(factoryEntries)) throw new Error("TRON_DEX_FACTORY_ADDRESSES_JSON must contain a JSON array");
  const factoryByKey = new Map();
  for (const item of factoryEntries) {
    const address = String(item?.factoryAddress || "").trim();
    if (!item || !["mainnet", String(config.network).toLowerCase()].includes(String(item.network || "").toLowerCase()) || !web.isAddress(address)) continue;
    factoryByKey.set(web.address.toHex(address).toLowerCase(), address);
  }
  const factoryAddresses = [...factoryByKey.values()];
  if (factoryAddresses.length < Number(await oracle.minimumSources().call())) {
    throw new Error("Configured distinct Mainnet DEX factories are fewer than the deployed oracle minimumSources policy");
  }
  const factoryCodes = await Promise.all(factoryAddresses.map(address => web.trx.getContract(address).catch(() => null)));
  if (factoryCodes.filter(hasCode).length < factoryAddresses.length) {
    throw new Error("One or more configured DEX factory addresses have no deployed bytecode");
  }
  if (authorized !== true && String(authorized).toLowerCase() !== "true") {
    throw new Error("Configured signing address is not an authorized oracle reporter");
  }
  const minimumSources = Number(await oracle.minimumSources().call());
  const maxPriceAge = Number(await oracle.maxPriceAge().call());
  if (!Number.isInteger(minimumSources) || minimumSources < 2 ||
      !Number.isFinite(maxPriceAge) || maxPriceAge < 60 || maxPriceAge > 86400) {
    throw new Error("Oracle contract policy is invalid or unsupported");
  }

  const block = await web.trx.getCurrentBlock();
  const nowSeconds = Math.floor(Number(block?.block_header?.raw_data?.timestamp) / 1000);
  if (!Number.isSafeInteger(nowSeconds)) throw new Error("Current TRON Mainnet block timestamp is unavailable");
  const tokens = await listMainnetTokens(web, config.network);
  let published = 0;
  let skipped = 0;
  const failures = [];

  for (const tokenAddress of tokens) {
    try {
      const tokenKey = normalize(web, tokenAddress);
      const rows = await OracleObservation.find({
        network: "mainnet", tokenAddress: tokenKey,
        onChainVerified: true, marketSourceCount: { $gte: 1 },
        twapFromPrevious: { $ne: null }
      }).sort({ blockTimestamp: -1 }).lean();
      const latestByPool = new Map();
      for (const row of rows) {
        if (!latestByPool.has(row.poolAddress)) latestByPool.set(row.poolAddress, row);
      }
      const aggregate = aggregateVerifiedPoolTwaps({
        observations: [...latestByPool.values()],
        nowSeconds,
        minimumPools: minimumSources,
        minimumFactories: minimumSources,
        maximumObservationAgeSeconds: Math.min(15 * 60, maxPriceAge)
      });
      if (!aggregate.eligibleForReporter || aggregate.poolCount < minimumSources ||
          aggregate.sourceCount < minimumSources) {
        skipped++;
        console.log(JSON.stringify({
          event: "oracle_publication_skipped", tokenAddress,
          reason: aggregate.reason, poolCount: aggregate.poolCount,
          sourceCount: aggregate.sourceCount
        }));
        continue;
      }

      const observedAt = aggregate.observationTimestamp;
      if (nowSeconds - observedAt > maxPriceAge || observedAt > nowSeconds) {
        skipped++;
        console.log(JSON.stringify({ event: "oracle_publication_skipped", tokenAddress, reason: "Candidate observation violates deployed oracle freshness policy" }));
        continue;
      }
      const price = convertTwapPriceToOracleUnits(aggregate.medianPriceScaled);
      const sourceCount = aggregate.sourceCount;
      if (sourceCount < minimumSources || sourceCount > 65535) {
        skipped++;
        continue;
      }
      const candidateByPool = new Map(rows.map(row => [row.poolAddress, row]));
      const verification = await verifyUsdtPoolCandidatesOnChain({
        contractAddress: tokenAddress,
        network: "mainnet", profileNetwork: config.network,
        tronWeb: web,
        candidatePools: aggregate.pools.map(pool => {
          const row = candidateByPool.get(pool.poolAddress);
          return {
            poolAddress: pool.poolAddress,
            dex: row?.dex || "",
            eligible: true,
            sourceAgreement: Number(row?.marketSourceCount) >= 2,
            onChainQuoteOnly: Number(row?.marketSourceCount) < 2,
            marketPriceUsdt: row?.marketPriceUsdt || null
          };
        })
      });
      const verifiedFactoryByPool = new Map((verification.pools || [])
        .filter(pool => pool.verified && pool.factoryAddress)
        .map(pool => [normalize(web, pool.poolAddress), normalize(web, pool.factoryAddress)]));
      const acceptedPoolsMatchVerifiedFactories = aggregate.pools.every(pool => {
        const poolKey = normalize(web, pool.poolAddress);
        const verifiedFactory = verifiedFactoryByPool.get(poolKey);
        return Boolean(verifiedFactory) && verifiedFactory === normalize(web, pool.factoryAddress);
      });
      if (!acceptedPoolsMatchVerifiedFactories) {
        skipped++;
        console.log(JSON.stringify({ event: "oracle_publication_skipped", tokenAddress, reason: "One or more persisted TWAP pools failed fresh factory, pair, reserve, or market-price verification" }));
        continue;
      }

      const sourceDigest = buildOracleProvenanceDigest({
        tokenAddress, priceScaled: aggregate.medianPriceScaled,
        observationTimestamp: observedAt, pools: aggregate.pools
      });

      const current = await oracle.getPrice(tokenAddress).call();
      const currentUpdatedAt = Number(resultValue(current, "updatedAt", 1) || 0);
      if (Number.isSafeInteger(currentUpdatedAt) && currentUpdatedAt >= observedAt) {
        skipped++;
        continue;
      }

      const tokenContract = await web.contract(ERC20_ABI, tokenAddress);
      await tokenContract.decimals().call();
      const transaction = await oracle.updatePrice(
        tokenAddress, price, observedAt, sourceCount, sourceDigest
      ).send({ feeLimit });
      const txId = typeof transaction === "string" ? transaction : transaction?.txid || transaction?.txID || transaction?.transaction?.txID || transaction?.transaction?.txid || null;
      const receipt = await waitForSuccessfulReceipt(web, txId);
      published++;
      console.log(JSON.stringify({
        event: "oracle_price_published", tokenAddress, price,
        priceScale: "100000000", observedAt, sourceCount, sourceDigest, txId,
        confirmedBlockNumber: receipt?.blockNumber ?? null
      }));
    } catch (error) {
      failures.push({ tokenAddress, error: error.message });
      console.error(JSON.stringify({ event: "oracle_publication_failed", tokenAddress, error: error.message }));
    }
  }

  console.log(JSON.stringify({
    event: "oracle_reporter_complete", network: "mainnet",
    tokenCount: tokens.length, tokenLimit: MAX_TOKENS_PER_RUN,
    published, skipped, failures
  }));
  if (failures.length) process.exitCode = 1;
}

main().catch(error => {
  console.error("Oracle reporter failed:", error.message);
  process.exitCode = 1;
}).finally(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
});

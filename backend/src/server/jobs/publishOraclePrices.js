import "dotenv/config";
import mongoose from "mongoose";
import TronWeb from "tronweb";
import connectDb from "../config/dbconnection.js";
import User from "../models/User.js";
import OracleObservation from "../models/OracleObservation.js";
import {
  getNetworkConfig, getProviderHeaders, envEnabled
} from "../services/tronService.js";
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
const MAX_TOKENS_PER_RUN = 100;
const normalize = (web, address) => web.address.toHex(address).toLowerCase();
const resultValue = (result, name, index) => result?.[name] ?? result?.[index];

async function listMainnetTokens(web) {
  const candidates = getConfiguredTokens("mainnet").map(item => item.contractAddress);
  const users = await User.find({ "customTokens.network": "mainnet" }).select("customTokens").lean();
  for (const user of users) {
    for (const token of user.customTokens || []) {
      if (String(token.network).toLowerCase() === "mainnet") candidates.push(token.contractAddress);
    }
  }
  const unique = new Map();
  for (const address of candidates) {
    if (!web.isAddress(String(address || ""))) continue;
    const key = normalize(web, address);
    unique.set(key, String(address));
  }
  return [...unique.values()].slice(0, MAX_TOKENS_PER_RUN);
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
  if (!envEnabled("TRON_ORACLE_REPORTING_ENABLED", false)) {
    console.log(JSON.stringify({
      event: "oracle_reporter_disabled",
      message: "No signing or publication attempted. Set TRON_ORACLE_REPORTING_ENABLED=true only after deployment and reporter authorization are independently verified."
    }));
    return;
  }

  const privateKey = String(process.env.TRON_ORACLE_REPORTER_PRIVATE_KEY || "").trim();
  const oracleAddress = String(process.env.TRON_ORACLE_CONTRACT_ADDRESS || "").trim();
  if (!privateKey || !oracleAddress) {
    throw new Error("Enabled oracle reporting requires TRON_ORACLE_REPORTER_PRIVATE_KEY and TRON_ORACLE_CONTRACT_ADDRESS");
  }

  const config = getNetworkConfig("mainnet");
  if (!/mainnet/i.test(config.network) && !/^tron$/i.test(config.network)) {
    throw new Error("Oracle reporting is restricted to TRON Mainnet");
  }
  const web = new TronWeb({
    fullHost: config.fullHost,
    headers: getProviderHeaders(config.network, config.fullHost),
    privateKey
  });
  if (!web.isAddress(oracleAddress)) throw new Error("TRON_ORACLE_CONTRACT_ADDRESS is not a valid TRON address");

  await connectDb();
  const oracleCode = await web.trx.getContract(oracleAddress);
  if (!oracleCode?.bytecode || /^0x?0*$/.test(String(oracleCode.bytecode))) {
    throw new Error("Configured oracle contract has no deployed bytecode");
  }
  const oracle = await web.contract(ORACLE_ABI, oracleAddress);
  const reporterAddress = web.defaultAddress.base58;
  const authorized = await oracle.reporters(reporterAddress).call();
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
  const tokens = await listMainnetTokens(web);
  let published = 0;
  let skipped = 0;
  const failures = [];

  for (const tokenAddress of tokens) {
    try {
      const tokenKey = normalize(web, tokenAddress);
      const rows = await OracleObservation.find({
        network: "mainnet", tokenAddress: tokenKey,
        onChainVerified: true, marketSourceCount: { $gte: 2 },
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
      ).send({ feeLimit: Number(process.env.TRON_ORACLE_FEE_LIMIT || 100_000_000) });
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

import "dotenv/config";
import mongoose from "mongoose";
import { pathToFileURL } from "node:url";
import connectDb from "../config/dbconnection.js";
import User from "../models/User.js";
import OracleObservation from "../models/OracleObservation.js";
import OraclePublicationRequest from "../models/OraclePublicationRequest.js";
import {
  getNetworkConfig, getReadOnlyTronWebCandidates
} from "../services/tronService.js";
import { getConfiguredTokens } from "../services/tokenRegistry.js";
import { discoverUsdtPoolCandidates } from "../services/marketPriceDiscovery.js";
import { verifyUsdtPoolCandidatesOnChain } from "../services/tronPoolVerifier.js";
import { calculateV2Twap } from "../services/v2Twap.js";
import { aggregateVerifiedPoolTwaps } from "../services/oracleTwapAggregation.js";
import { isTronMainnetNetwork } from "../services/oracleNetwork.js";

const USDT = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
const Q112 = 1n << 112n;
const UINT256_MOD = 1n << 256n;
const MIN_WINDOW_SECONDS = 30 * 60;
const MAX_WINDOW_SECONDS = 24 * 60 * 60;
const MAX_TOKENS_PER_RUN = 100;
const PAIR_ABI = [
  { constant: true, inputs: [], name: "token0", outputs: [{ name: "", type: "address" }], stateMutability: "view", type: "function" },
  { constant: true, inputs: [], name: "getReserves", outputs: [
    { name: "_reserve0", type: "uint112" }, { name: "_reserve1", type: "uint112" },
    { name: "_blockTimestampLast", type: "uint32" }
  ], stateMutability: "view", type: "function" },
  { constant: true, inputs: [], name: "price0CumulativeLast", outputs: [{ name: "", type: "uint256" }], stateMutability: "view", type: "function" },
  { constant: true, inputs: [], name: "price1CumulativeLast", outputs: [{ name: "", type: "uint256" }], stateMutability: "view", type: "function" }
];
const ERC20_ABI = [{
  constant: true, inputs: [], name: "decimals", outputs: [{ name: "", type: "uint8" }],
  stateMutability: "view", type: "function"
}];

const asBigInt = value => BigInt(String(value));
const normalize = (web, address) => web.address.toHex(address).toLowerCase();
const safeFailureMessage = error => String(error?.message || error || "Unknown observation failure")
  .replace(/https?:\/\/[^\s"'<>]+/gi, "[provider URL redacted]")
  .replace(/(?:api[-_ ]?key|authorization|token|secret|password)=?[^\s&,;]+/gi, "[credential redacted]")
  .slice(0, 300);

async function listMainnetTokens(web) {
  const configured = getConfiguredTokens("mainnet").map(item => ({
    contractAddress: item.contractAddress, source: "configured"
  }));
  const users = await User.find({ "customTokens.network": { $in: ["mainnet", "tron"] } })
    .select("customTokens").lean();
  for (const user of users) {
    for (const token of user.customTokens || []) {
      if (isTronMainnetNetwork(token.network)) {
        configured.push({ contractAddress: token.contractAddress, source: "user-custom" });
      }
    }
  }
  const requests = await OraclePublicationRequest.find({ network: "mainnet", status: { $in: ["pending_observation", "observing", "awaiting_reporter"] } })
    .select("tokenAddress").lean();
  configured.unshift(...requests.map(request => ({ contractAddress: request.tokenAddress, source: "publication-request" })));
  const unique = new Map();
  for (const token of configured) {
    if (!web.isAddress(String(token.contractAddress || ""))) continue;
    const key = normalize(web, token.contractAddress);
    if (key !== normalize(web, USDT)) unique.set(key, String(token.contractAddress));
  }
  return [...unique.values()].slice(0, MAX_TOKENS_PER_RUN);
}

async function observePool({ web, tokenAddress, pool, block, marketSourceCount }) {
  if (!Number.isInteger(marketSourceCount) || marketSourceCount < 2) {
    throw new Error("Pool is missing two-provider market-data corroboration");
  }
  const pair = await web.contract(PAIR_ABI, pool.poolAddress);
  const [token0Raw, reserves, price0Raw, price1Raw] = await Promise.all([
    pair.token0().call({ from: USDT }), pair.getReserves().call({ from: USDT }),
    pair.price0CumulativeLast().call({ from: USDT }), pair.price1CumulativeLast().call({ from: USDT })
  ]);
  const tokenIsToken0 = normalize(web, token0Raw) === normalize(web, tokenAddress);
  const token0IsUsdt = normalize(web, token0Raw) === normalize(web, USDT);
  if (!tokenIsToken0 && !token0IsUsdt) throw new Error("Pool token0 is neither the target token nor canonical USDT");

  const reserve0 = asBigInt(reserves._reserve0 ?? reserves[0]);
  const reserve1 = asBigInt(reserves._reserve1 ?? reserves[1]);
  if (reserve0 <= 0n || reserve1 <= 0n) throw new Error("Pool reserves are zero");
  const reserveToken = tokenIsToken0 ? reserve0 : reserve1;
  const reserveUsdt = tokenIsToken0 ? reserve1 : reserve0;
  const tokenContract = await web.contract(ERC20_ABI, tokenAddress);
  const usdtContract = await web.contract(ERC20_ABI, USDT);
  const [tokenDecimalsRaw, quoteDecimalsRaw] = await Promise.all([
    tokenContract.decimals().call({ from: USDT }), usdtContract.decimals().call({ from: USDT })
  ]);
  const tokenDecimals = Number(tokenDecimalsRaw);
  const quoteDecimals = Number(quoteDecimalsRaw);
  if (![tokenDecimals, quoteDecimals].every(value => Number.isInteger(value) && value >= 0 && value <= 30)) {
    throw new Error("Pool token decimals are invalid");
  }

  const nowSeconds = Math.floor(Number(block.block_header.raw_data.timestamp) / 1000);
  const blockTimestampLast = Number(reserves._blockTimestampLast ?? reserves[2]);
  if (!Number.isSafeInteger(nowSeconds) || !Number.isInteger(blockTimestampLast)) {
    throw new Error("TRON block or pair timestamp is unavailable");
  }
  const elapsedSincePairUpdate = (nowSeconds - blockTimestampLast + 2 ** 32) % 2 ** 32;
  const storedCumulative = asBigInt(tokenIsToken0 ? price0Raw : price1Raw);
  const instantaneousQ112 = tokenIsToken0
    ? (reserve1 << 112n) / reserve0
    : (reserve0 << 112n) / reserve1;
  const cumulative = (storedCumulative + instantaneousQ112 * BigInt(elapsedSincePairUpdate)) % UINT256_MOD;
  const cumulativePrice = cumulative.toString();
  const blockTimestamp = nowSeconds;
  const blockNumber = Number(block.block_header.raw_data.number);
  const tokenUnits = Number(reserveToken) / (10 ** tokenDecimals);
  const usdtUnits = Number(reserveUsdt) / (10 ** quoteDecimals);
  const spotPriceUsdt = usdtUnits / tokenUnits;
  if (!Number.isFinite(spotPriceUsdt) || spotPriceUsdt <= 0) throw new Error("Pool spot price is invalid");

  const previous = await OracleObservation.findOne({
    network: "mainnet", tokenAddress: normalize(web, tokenAddress),
    poolAddress: normalize(web, pool.poolAddress),
    blockTimestamp: { $lte: blockTimestamp - MIN_WINDOW_SECONDS }
  }).sort({ blockTimestamp: -1 }).lean();

  let twapFromPrevious = null;
  let twapWindowSeconds = null;
  if (previous && blockTimestamp > previous.blockTimestamp) {
    const elapsed = blockTimestamp - previous.blockTimestamp;
    if (elapsed >= MIN_WINDOW_SECONDS && elapsed <= MAX_WINDOW_SECONDS) {
      const calculated = calculateV2Twap({
        olderCumulative: previous.cumulativePrice,
        newerCumulative: cumulativePrice,
        olderTimestamp: previous.blockTimestamp,
        newerTimestamp: blockTimestamp,
        tokenIsToken0,
        tokenDecimals,
        quoteDecimals,
        minimumWindowSeconds: MIN_WINDOW_SECONDS,
        maximumWindowSeconds: MAX_WINDOW_SECONDS
      });
      twapFromPrevious = calculated.price;
      twapWindowSeconds = calculated.elapsedSeconds;
    }
  }

  await OracleObservation.updateOne(
    { network: "mainnet", tokenAddress: normalize(web, tokenAddress),
      poolAddress: normalize(web, pool.poolAddress), blockNumber },
    { $setOnInsert: {
      network: "mainnet", tokenAddress: normalize(web, tokenAddress),
      poolAddress: normalize(web, pool.poolAddress),
      factoryAddress: normalize(web, pool.factoryAddress),
      dex: pool.dex || null, onChainVerified: true, marketSourceCount,
      marketPriceUsdt: pool.marketPriceUsdt || null, blockNumber, blockTimestamp,
      observedAt: new Date(Number(block.block_header.raw_data.timestamp)),
      cumulativePrice, tokenIsToken0, tokenDecimals, quoteDecimals,
      reserveTokenRaw: reserveToken.toString(), reserveUsdtRaw: reserveUsdt.toString(),
      spotPriceUsdt: String(spotPriceUsdt), twapFromPrevious, twapWindowSeconds,
      policyVersion: "v1"
    } },
    { upsert: true }
  );
  return { poolAddress: pool.poolAddress, blockNumber, blockTimestamp, twapWindowSeconds, twapAvailable: twapFromPrevious != null };
}

export async function runOracleObservationCollection() {
  const config = getNetworkConfig("mainnet");
  if (!/mainnet/i.test(config.network) && !/^tron$/i.test(config.network)) {
    throw new Error("Oracle observation collection is restricted to TRON Mainnet");
  }
  await OracleObservation.createIndexes();
  await OraclePublicationRequest.createIndexes();
  const readProviders = getReadOnlyTronWebCandidates(config.network);
  if (!readProviders.length) throw new Error("No configured TRON read provider is available");
  let web = null;
  let block = null;
  let tokens = [];
  const providerStartupFailures = [];
  for (const provider of readProviders) {
    try {
      const candidateBlock = await provider.tronWeb.trx.getCurrentBlock();
      if (!candidateBlock?.block_header?.raw_data?.timestamp ||
          !Number.isFinite(Number(candidateBlock.block_header.raw_data.number))) {
        throw new Error("Provider did not return a usable current block");
      }
      const candidateTokens = await listMainnetTokens(provider.tronWeb);
      web = provider.tronWeb;
      block = candidateBlock;
      tokens = candidateTokens;
      console.log(JSON.stringify({
        event: "oracle_read_provider_selected",
        source: provider.source,
        host: provider.host,
        availableReadProviders: readProviders.length
      }));
      break;
    } catch (error) {
      providerStartupFailures.push({
        source: provider.source,
        host: provider.host,
        error: safeFailureMessage(error)
      });
    }
  }
  if (!web || !block) {
    throw new Error("No configured TRON read provider passed startup checks: " +
      providerStartupFailures.map(item => item.source + " " + item.error).join("; "));
  }
  if (providerStartupFailures.length) {
    console.warn(JSON.stringify({
      event: "oracle_read_provider_startup_fallback",
      failures: providerStartupFailures
    }));
  }
  let checkedTokens = 0;
  let verifiedPools = 0;
  let observationsWritten = 0;
  const failures = [];

  for (const tokenAddress of tokens) {
    let failureStage = "market_discovery";
    try {
      const discovery = await discoverUsdtPoolCandidates({ contractAddress: tokenAddress, network: config.network });
      console.log(JSON.stringify({
        event: "oracle_market_discovery",
        tokenAddress,
        providerStatus: discovery.providerStatus || null,
        providerErrors: discovery.providerErrors || null,
        providerSourceCount: discovery.sourceCount || 0,
        directUsdtPoolCount: discovery.directUsdtPoolCount || 0,
        eligiblePoolCount: Array.isArray(discovery.pools) ? discovery.pools.filter(item => item.eligible).length : 0,
        unavailableReason: discovery.unavailableReason || null
      }));
      failureStage = "onchain_factory_and_pair_verification";
      let verification = null;
      let verificationWeb = web;
      const verificationFailures = [];
      for (const provider of readProviders) {
        try {
          const candidateVerification = await verifyUsdtPoolCandidatesOnChain({
            contractAddress: tokenAddress, network: config.network,
            candidatePools: discovery.pools, tronWeb: provider.tronWeb
          });
          verification = candidateVerification;
          verificationWeb = provider.tronWeb;
          if (provider.tronWeb !== web) {
            console.log(JSON.stringify({
              event: "oracle_read_provider_fallback_used",
              tokenAddress,
              source: provider.source,
              host: provider.host
            }));
          }
          break;
        } catch (error) {
          verificationFailures.push({
            source: provider.source,
            host: provider.host,
            error: safeFailureMessage(error)
          });
        }
      }
      if (!verification) {
        const last = verificationFailures[verificationFailures.length - 1];
        throw new Error(last?.error || "All configured TRON read providers failed pool verification");
      }
      if (verificationFailures.length) {
        console.warn(JSON.stringify({
          event: "oracle_read_provider_verification_fallback",
          tokenAddress,
          failures: verificationFailures
        }));
      }
      console.log(JSON.stringify({
        event: "oracle_onchain_pool_verification",
        tokenAddress,
        supported: verification.supported,
        verifiedPoolCount: verification.verifiedPoolCount || 0,
        reason: verification.reason || null,
        poolResults: (verification.pools || []).map(item => ({
          poolAddress: item.poolAddress || null,
          factoryAddress: item.factoryAddress || null,
          verified: item.verified === true,
          reason: item.reason || null
        }))
      }));
      checkedTokens++;
      failureStage = "twap_observation";
      for (const pool of verification.pools.filter(item => item.verified)) {
        verifiedPools++;
        try {
          const marketCandidate = discovery.pools.find(item =>
            normalize(web, item.poolAddress) === normalize(web, pool.poolAddress));
          const marketSourceCount = marketCandidate?.independentSources?.length || 0;
          const result = await observePool({ web: verificationWeb, tokenAddress, pool, block, marketSourceCount });
          observationsWritten++;
          console.log(JSON.stringify({ event: "oracle_observation", tokenAddress, ...result }));
        } catch (error) {
          failures.push({ tokenAddress, poolAddress: pool.poolAddress, error: error.message });
        }
      }
      const latestRows = await OracleObservation.find({
        network: "mainnet", tokenAddress: normalize(web, tokenAddress),
        onChainVerified: true, marketSourceCount: { $gte: 2 },
        twapFromPrevious: { $ne: null }
      }).sort({ blockTimestamp: -1 }).lean();
      const latestByPool = new Map();
      for (const row of latestRows) {
        if (!latestByPool.has(row.poolAddress)) latestByPool.set(row.poolAddress, row);
      }
      const aggregate = aggregateVerifiedPoolTwaps({
        observations: [...latestByPool.values()],
        nowSeconds: Math.floor(Number(block.block_header.raw_data.timestamp) / 1000)
      });
      const publicationRequest = await OraclePublicationRequest.findOne({
        network: "mainnet", tokenAddress: normalize(web, tokenAddress)
      });
      if (publicationRequest && publicationRequest.status !== "published") {
        publicationRequest.status = aggregate.eligibleForReporter ? "awaiting_reporter" : "observing";
        publicationRequest.lastCheckedAt = new Date();
        publicationRequest.reason = aggregate.eligibleForReporter ? null : (aggregate.reason || "Waiting for fresh independent verified TWAP sources");
        await publicationRequest.save();
      }
      console.log(JSON.stringify({
        event: "oracle_twap_candidate", tokenAddress,
        eligibleForReporter: aggregate.eligibleForReporter,
        oracleEligible: aggregate.oracleEligible,
        sourceCount: aggregate.sourceCount, poolCount: aggregate.poolCount,
        medianPriceScaled: aggregate.medianPriceScaled,
        reason: aggregate.reason
      }));
    } catch (error) {
      failures.push({ tokenAddress, stage: failureStage, error: safeFailureMessage(error) });
      console.error(JSON.stringify({ event: "oracle_observation_token_failed", tokenAddress, stage: failureStage, error: safeFailureMessage(error) }));
    }
  }
  const stats = {
    network: config.network,
    blockNumber: Number(block.block_header.raw_data.number),
    tokenCount: tokens.length,
    tokenLimit: MAX_TOKENS_PER_RUN,
    checkedTokens,
    verifiedPools,
    observationsWritten,
    failures
  };
  console.log(JSON.stringify({ event: "oracle_observation_job_complete", ...stats }));
  return stats;
}

async function main() {
  try {
    await connectDb();
    const stats = await runOracleObservationCollection();
    if (stats.failures.length) process.exitCode = 1;
  } catch (error) {
    console.error("Oracle observation job failed:", error.message);
    process.exitCode = 1;
  } finally {
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main();
}

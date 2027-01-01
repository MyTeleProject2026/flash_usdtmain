import asyncHandler from "express-async-handler";
import OracleObservation from "../models/OracleObservation.js";
import OraclePublicationRequest from "../models/OraclePublicationRequest.js";
import { getNetworkConfig, getTronWeb, getNetworkEnvValue } from "../services/tronService.js";
import { normalizeOraclePublicationNetwork } from "../services/oracleNetwork.js";
import { aggregateVerifiedPoolTwaps } from "../services/oracleTwapAggregation.js";

const normalizeAddress = (web, address) => web.address.toHex(address).toLowerCase();

/**
 * Returns a read-only, evidence-based view of a token's Oracle lifecycle.
 * Discovery is handled by the existing /market-pools route; this endpoint
 * summarizes persisted verified observations and reporter readiness.
 */
export const getOracleTokenStatus = asyncHandler(async (req, res) => {
  const tokenAddress = String(req.params.tokenAddress || "").trim();
  const config = getNetworkConfig();
  const network = normalizeOraclePublicationNetwork(
    String(req.query.network || config.network).trim().toLowerCase(),
    config.network
  );
  if (!network) {
    return res.status(400).json({
      message: "Oracle status is currently supported on the configured TRON Mainnet profile only"
    });
  }

  const web = getTronWeb(config.network);
  if (!web.isAddress(tokenAddress)) {
    return res.status(400).json({ message: "A valid TRC-20 token contract address is required" });
  }
  const normalized = normalizeAddress(web, tokenAddress);
  const [request, rows] = await Promise.all([
    OraclePublicationRequest.findOne({ network, tokenAddress: normalized })
      .select("network tokenAddress tokenName tokenSymbol tokenDecimals status requestCount lastRequestedAt lastCheckedAt publishedAt transactionId reason")
      .lean(),
    OracleObservation.find({
      network,
      tokenAddress: normalized,
      onChainVerified: true,
      marketSourceCount: { $gte: 2 },
      twapFromPrevious: { $ne: null }
    }).sort({ blockTimestamp: -1 }).limit(250).lean()
  ]);

  const latestByPool = new Map();
  for (const row of rows) {
    if (!latestByPool.has(row.poolAddress)) latestByPool.set(row.poolAddress, row);
  }
  const aggregate = aggregateVerifiedPoolTwaps({
    observations: [...latestByPool.values()],
    nowSeconds: Math.floor(Date.now() / 1000)
  });
  const oracleAddress = String(
    getNetworkEnvValue("TRON_ORACLE_CONTRACT_ADDRESS", config.network, "") || ""
  ).trim();
  const oracleAddressValid = web.isAddress(oracleAddress);
  let oracleContractDeployed = false;
  if (oracleAddressValid) {
    const deployedContract = await web.trx.getContract(oracleAddress).catch(() => null);
    const bytecode = String(deployedContract?.bytecode || "").replace(/^0x/i, "");
    oracleContractDeployed = Boolean(bytecode && /[1-9a-f]/i.test(bytecode));
  }

  return res.json({
    network: config.network,
    chainId: config.chainId,
    tokenAddress: normalized,
    oracle: {
      addressConfigured: oracleAddressValid,
      contractDeployed: oracleContractDeployed,
      contractAddress: oracleAddressValid ? oracleAddress : null,
      publicationEnabled: String(
        getNetworkEnvValue("TRON_ORACLE_WALLET_PUBLISHING_ENABLED", config.network, "false")
      ).toLowerCase() === "true"
    },
    request: request || null,
    evidence: {
      verifiedObservationCount: rows.length,
      distinctPoolCount: latestByPool.size,
      poolCount: aggregate.poolCount,
      factoryCount: aggregate.factoryCount,
      venueCount: aggregate.venueCount,
      sourceCount: aggregate.sourceCount,
      eligibleForReporter: aggregate.eligibleForReporter,
      oracleEligible: false,
      medianPriceScaled: aggregate.medianPriceScaled,
      priceScale: aggregate.priceScale || "1000000000000000000",
      observationTimestamp: aggregate.observationTimestamp || null,
      minimumWindowSeconds: aggregate.minimumWindowSeconds || null,
      pools: aggregate.pools || [],
      rejected: aggregate.rejected || [],
      reason: aggregate.reason
    },
    nextAction: !request
      ? "request_verification"
      : aggregate.eligibleForReporter
        ? "connect_authorized_wallet_and_prepare_publication"
        : "collect_more_verified_observations",
    note: "Reporter readiness is not proof of publication. Only a confirmed wallet-signed transaction and verified Oracle contract read can mark a price as published."
  });
});

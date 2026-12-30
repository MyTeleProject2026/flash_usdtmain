import { medianTwapPrice } from "./v2Twap.js";

const asPositiveBigInt = value => {
  try {
    const parsed = BigInt(String(value));
    return parsed > 0n ? parsed : null;
  } catch { return null; }
};

/**
 * Selects a reporter-ready candidate from persisted, on-chain verified pool TWAPs.
 * It never marks a price as published or oracleEligible; a protected reporter
 * must still independently enforce its signing and publication policy.
 */
export function aggregateVerifiedPoolTwaps({
  observations, nowSeconds = Math.floor(Date.now() / 1000),
  minimumPools = 2, minimumFactories = 2,
  maximumObservationAgeSeconds = 15 * 60,
  minimumWindowSeconds = 30 * 60, maximumWindowSeconds = 24 * 60 * 60,
  maximumDeviationPct = 5
}) {
  if (!Array.isArray(observations)) throw new TypeError("observations must be an array");
  const rejected = [];
  const candidates = [];
  const seenPools = new Set();

  for (const item of observations) {
    const pool = String(item?.poolAddress || "").toLowerCase();
    const factory = String(item?.factoryAddress || "").toLowerCase();
    const venue = String(item?.dex || "").trim().toLowerCase();
    const price = asPositiveBigInt(item?.twapFromPrevious);
    const timestamp = Number(item?.blockTimestamp);
    const window = Number(item?.twapWindowSeconds);
    const age = nowSeconds - timestamp;
    let reason = null;
    if (item?.network !== "mainnet") reason = "Observation is not from TRON Mainnet";
    else if (item?.onChainVerified !== true) reason = "Pool has no persisted on-chain verification flag";
    else if (Number(item?.marketSourceCount) < 2) reason = "Pool lacks two-provider market-data corroboration";
    else if (!pool || !factory || !venue || !price) reason = "Pool, factory, venue identity, or TWAP is invalid";
    else if (seenPools.has(pool)) reason = "Duplicate pool observation";
    else if (!Number.isSafeInteger(timestamp) || age < 0 || age > maximumObservationAgeSeconds) reason = "TWAP observation is stale or from the future";
    else if (!Number.isInteger(window) || window < minimumWindowSeconds || window > maximumWindowSeconds) reason = "TWAP observation window is outside policy";
    if (reason) {
      rejected.push({ poolAddress: pool || null, reason });
      continue;
    }
    seenPools.add(pool);
    candidates.push({ poolAddress: pool, factoryAddress: factory, venue, price, timestamp, window });
  }

  const uniqueFactories = new Set(candidates.map(item => item.factoryAddress));
  const uniqueVenues = new Set(candidates.map(item => item.venue));
  if (candidates.length < minimumPools || uniqueFactories.size < minimumFactories || uniqueVenues.size < minimumFactories) {
    return {
      eligibleForReporter: false, oracleEligible: false, medianPriceScaled: null,
      sourceCount: Math.min(uniqueFactories.size, uniqueVenues.size), factoryCount: uniqueFactories.size, venueCount: uniqueVenues.size, poolCount: candidates.length,
      rejected, reason: "Insufficient fresh, verified TWAP pools from independent factory contracts"
    };
  }

  const median = BigInt(medianTwapPrice(candidates.map(item => item.price.toString()), { minimumPools }));
  const maximumDeviationBps = BigInt(Math.round(maximumDeviationPct * 100));
  const accepted = [];
  for (const item of candidates) {
    const delta = item.price >= median ? item.price - median : median - item.price;
    const deviationBps = delta * 10_000n / median;
    if (deviationBps > maximumDeviationBps) {
      rejected.push({ poolAddress: item.poolAddress, reason: "Pool TWAP deviates too far from the cross-pool median" });
    } else {
      accepted.push({ ...item, deviationPct: Number(deviationBps) / 100 });
    }
  }

  const acceptedFactories = new Set(accepted.map(item => item.factoryAddress));
  const acceptedVenues = new Set(accepted.map(item => item.venue));
  if (accepted.length < minimumPools || acceptedFactories.size < minimumFactories || acceptedVenues.size < minimumFactories) {
    return {
      eligibleForReporter: false, oracleEligible: false, medianPriceScaled: null,
      sourceCount: Math.min(acceptedFactories.size, acceptedVenues.size), factoryCount: acceptedFactories.size, venueCount: acceptedVenues.size, poolCount: accepted.length,
      rejected, reason: "Too few independent pools remain after median-deviation filtering"
    };
  }

  const acceptedMedian = BigInt(medianTwapPrice(accepted.map(item => item.price.toString()), { minimumPools }));
  return {
    eligibleForReporter: true, oracleEligible: false,
    medianPriceScaled: acceptedMedian.toString(), priceScale: "1000000000000000000",
    sourceCount: Math.min(acceptedFactories.size, acceptedVenues.size), factoryCount: acceptedFactories.size, venueCount: acceptedVenues.size, poolCount: accepted.length,
    maximumDeviationPct, observationTimestamp: Math.min(...accepted.map(item => item.timestamp)),
    minimumWindowSeconds: Math.min(...accepted.map(item => item.window)),
    pools: accepted.map(item => ({
      poolAddress: item.poolAddress, factoryAddress: item.factoryAddress, dex: item.venue,
      twapPriceScaled: item.price.toString(), deviationPct: item.deviationPct,
      blockTimestamp: item.timestamp, twapWindowSeconds: item.window
    })),
    rejected,
    reason: "Fresh on-chain verified pool TWAPs passed independent-factory and median-deviation policy; protected reporter authorization is still required"
  };
}

import { createHash } from "node:crypto";

const SCALE_18 = 10n ** 18n;
const SCALE_8 = 10n ** 8n;
const CONVERSION = SCALE_18 / SCALE_8;

export function convertTwapPriceToOracleUnits(priceScaled) {
  let value;
  try { value = BigInt(String(priceScaled)); }
  catch { throw new TypeError("TWAP price must be an integer string"); }
  if (value <= 0n) throw new RangeError("TWAP price must be positive");
  const answer = value / CONVERSION;
  if (answer <= 0n) throw new RangeError("TWAP price is below the oracle's 8-decimal precision");
  if (answer > (1n << 255n) - 1n) throw new RangeError("TWAP price exceeds the oracle int256 limit");
  return answer.toString();
}

export function buildOracleProvenanceDigest({ tokenAddress, priceScaled, observationTimestamp, pools }) {
  if (!tokenAddress || !Array.isArray(pools) || pools.length < 2) {
    throw new TypeError("Token and at least two accepted pool records are required for provenance");
  }
  const canonical = {
    schema: "vexawallet-oracle-provenance-v1",
    network: "tron-mainnet",
    quoteCurrency: "USDT",
    tokenAddress: String(tokenAddress).toLowerCase(),
    priceScale: "1000000000000000000",
    priceScaled: String(priceScaled),
    observationTimestamp: Number(observationTimestamp),
    pools: pools.map(pool => ({
      poolAddress: String(pool.poolAddress).toLowerCase(),
      factoryAddress: String(pool.factoryAddress).toLowerCase(),
      twapPriceScaled: String(pool.twapPriceScaled),
      blockTimestamp: Number(pool.blockTimestamp),
      twapWindowSeconds: Number(pool.twapWindowSeconds),
      deviationPct: Number(pool.deviationPct)
    })).sort((a, b) => a.poolAddress.localeCompare(b.poolAddress))
  };
  if (!Number.isSafeInteger(canonical.observationTimestamp) ||
      canonical.pools.some(pool => !pool.poolAddress || !pool.factoryAddress ||
        !Number.isSafeInteger(pool.blockTimestamp) || !Number.isInteger(pool.twapWindowSeconds))) {
    throw new TypeError("Oracle provenance contains invalid pool metadata");
  }
  return "0x" + createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

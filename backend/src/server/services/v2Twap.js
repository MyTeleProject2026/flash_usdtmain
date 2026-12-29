const Q112 = 1n << 112n;
const UINT256_MOD = 1n << 256n;
const UINT32_MOD = 1n << 32n;
const PRICE_SCALE = 10n ** 18n;

function toUint(value, label, maximum = null) {
  let parsed;
  try { parsed = BigInt(String(value)); } catch { throw new TypeError(`${label} must be an integer`); }
  if (parsed < 0n || (maximum != null && parsed > maximum)) throw new RangeError(`${label} is out of range`);
  return parsed;
}

/**
 * Computes a Uniswap-V2-style cumulative-price TWAP from two observations.
 * cumulative must be price0CumulativeLast when token is token0, otherwise
 * price1CumulativeLast. The cumulative value is Q112.112 fixed point.
 * Returns quote-token per token, scaled by 1e18.
 */
export function calculateV2Twap({
  olderCumulative, newerCumulative, olderTimestamp, newerTimestamp,
  tokenIsToken0, tokenDecimals, quoteDecimals,
  minimumWindowSeconds = 30 * 60, maximumWindowSeconds = 24 * 60 * 60
}) {
  if (typeof tokenIsToken0 !== "boolean") throw new TypeError("tokenIsToken0 must be boolean");
  const tokenDec = Number(tokenDecimals);
  const quoteDec = Number(quoteDecimals);
  if (!Number.isInteger(tokenDec) || tokenDec < 0 || tokenDec > 30 ||
      !Number.isInteger(quoteDec) || quoteDec < 0 || quoteDec > 30) {
    throw new RangeError("Token decimals must be integers between 0 and 30");
  }
  const minWindow = Number(minimumWindowSeconds);
  const maxWindow = Number(maximumWindowSeconds);
  if (!Number.isInteger(minWindow) || !Number.isInteger(maxWindow) ||
      minWindow < 1 || maxWindow < minWindow) throw new RangeError("Invalid TWAP window policy");

  const oldTime = toUint(olderTimestamp, "olderTimestamp", UINT32_MOD - 1n);
  const newTime = toUint(newerTimestamp, "newerTimestamp", UINT32_MOD - 1n);
  const elapsed = Number((newTime - oldTime + UINT32_MOD) % UINT32_MOD);
  if (elapsed < minWindow || elapsed > maxWindow) {
    throw new RangeError("Observation interval is outside the permitted TWAP window");
  }

  const oldCumulative = toUint(olderCumulative, "olderCumulative", UINT256_MOD - 1n);
  const newCumulative = toUint(newerCumulative, "newerCumulative", UINT256_MOD - 1n);
  const cumulativeDelta = (newerCumulative === oldCumulative.toString()
    ? 0n : (newCumulative - oldCumulative + UINT256_MOD) % UINT256_MOD);
  if (cumulativeDelta === 0n) throw new RangeError("Cumulative price did not advance");

  const decimalScale = 10n ** BigInt(tokenDec);
  const quoteScale = 10n ** BigInt(quoteDec);
  const normalized = cumulativeDelta * PRICE_SCALE * decimalScale /
    (BigInt(elapsed) * Q112 * quoteScale);
  if (normalized <= 0n) throw new RangeError("TWAP price rounded to zero");
  return {
    price: normalized.toString(),
    scale: "1000000000000000000",
    elapsedSeconds: elapsed,
    direction: tokenIsToken0 ? "price0" : "price1"
  };
}

/** Median of already validated, identically scaled pool TWAP prices. */
export function medianTwapPrice(prices, { minimumPools = 2 } = {}) {
  if (!Array.isArray(prices) || prices.length < minimumPools) {
    throw new RangeError("Insufficient independently verified pool TWAPs");
  }
  const values = prices.map(value => toUint(value, "TWAP price")).sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
  const middle = Math.floor(values.length / 2);
  const median = values.length % 2
    ? values[middle]
    : (values[middle - 1] + values[middle]) / 2n;
  if (median <= 0n) throw new RangeError("Median TWAP must be positive");
  return median.toString();
}

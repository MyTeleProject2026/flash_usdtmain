const GECKO_BASE = "https://api.geckoterminal.com/api/v2";
const DEXSCREENER_BASE = "https://api.dexscreener.com";
const TRON_USDT = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
const cache = new Map();
const numeric = value => {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
};
const decimalString = value => {
  const raw = String(value ?? "").trim();
  const match = raw.match(/^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i);
  if (!match) return null;
  const whole = match[1];
  const fraction = match[2] || "";
  const exponent = Number(match[3] || 0);
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 60) return null;
  const digits = whole + fraction;
  const position = whole.length + exponent;
  const expanded = position <= 0
    ? "0." + "0".repeat(-position) + digits
    : position >= digits.length
      ? digits + "0".repeat(position - digits.length)
      : digits.slice(0, position) + "." + digits.slice(position);
  const [integerPart, fractionalPart = ""] = expanded.split(".");
  const cleanInteger = integerPart.replace(/^0+(?=\d)/, "");
  const cleanFraction = fractionalPart.replace(/0+$/, "");
  const result = cleanFraction ? cleanInteger + "." + cleanFraction : cleanInteger;
  return /^\d+(?:\.\d+)?$/.test(result) && Number(result) > 0 ? result : null;
};
const normalizeAddress = value => String(value || "").trim().toLowerCase();
const relationshipAddress = (row, name) => {
  const id = row?.relationships?.[name]?.data?.id;
  if (typeof id !== "string") return "";
  return normalizeAddress(id.includes("_") ? id.slice(id.indexOf("_") + 1) : id);
};
const within = (a, b, maxDeviationPct) => {
  if (!(a > 0) || !(b > 0)) return false;
  return Math.abs(a - b) / ((a + b) / 2) * 100 <= maxDeviationPct;
};
const timedFetch = async (fetchImpl, url) => {
  const response = await fetchImpl(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(12_000)
  });
  if (!response.ok) throw new Error("HTTP " + response.status);
  return response.json();
};

async function readGeckoPools({ address, fetchImpl }) {
  const url = new URL(`${GECKO_BASE}/networks/tron/tokens/${encodeURIComponent(address)}/pools`);
  url.searchParams.set("include", "base_token,quote_token,dex");
  url.searchParams.set("page", "1");
  const payload = await timedFetch(fetchImpl, url);
  const included = new Map((Array.isArray(payload?.included) ? payload.included : [])
    .filter(item => item?.type === "token")
    .map(item => [String(item.id).toLowerCase(), item]));
  const rows = Array.isArray(payload?.data) ? payload.data : [];
  return rows.flatMap(row => {
    const attrs = row?.attributes || {};
    const base = relationshipAddress(row, "base_token");
    const quote = relationshipAddress(row, "quote_token");
    const target = normalizeAddress(address);
    const usdt = normalizeAddress(TRON_USDT);
    if (!((base === target && quote === usdt) || (base === usdt && quote === target))) return [];
    const reserveUsd = numeric(attrs.reserve_in_usd);
    const volume24hUsd = numeric(attrs.volume_usd?.h24);
    const tx = attrs.transactions?.h24;
    const txCount = tx && Number.isFinite(Number(tx.buys)) && Number.isFinite(Number(tx.sells))
      ? Number(tx.buys) + Number(tx.sells) : null;
    const targetUsd = numeric(base === target ? attrs.base_token_price_usd : attrs.quote_token_price_usd);
    const usdtUsd = numeric(base === usdt ? attrs.base_token_price_usd : attrs.quote_token_price_usd);
    const priceUsd = targetUsd != null && usdtUsd > 0 ? targetUsd : null;
    const lastTradeMs = attrs.last_trade_timestamp ? Date.parse(attrs.last_trade_timestamp) : NaN;
    const freshTrade = Number.isFinite(lastTradeMs) && Date.now() - lastTradeMs >= 0 &&
      Date.now() - lastTradeMs <= 24 * 60 * 60 * 1000;
    const baseInfo = included.get(String(row.relationships?.base_token?.data?.id || "").toLowerCase());
    const quoteInfo = included.get(String(row.relationships?.quote_token?.data?.id || "").toLowerCase());
    return [{
      poolAddress: attrs.address || String(row.id || "").split("_").slice(1).join("_"),
      poolKey: normalizeAddress(attrs.address || String(row.id || "").split("_").slice(1).join("_")),
      poolName: attrs.name || null,
      dex: row.relationships?.dex?.data?.id || null,
      baseTokenAddress: base, quoteTokenAddress: quote,
      baseTokenSymbol: baseInfo?.attributes?.symbol || null,
      quoteTokenSymbol: quoteInfo?.attributes?.symbol || null,
      priceUsd, reserveUsd, volume24hUsd, transactions24h: txCount,
      lastTradeAt: attrs.last_trade_timestamp || null, tradeFresh: freshTrade,
      usdtUsdReference: usdtUsd
    }];
  });
}

async function readDexScreenerPools({ address, fetchImpl }) {
  const url = `${DEXSCREENER_BASE}/token-pairs/v1/tron/${encodeURIComponent(address)}`;
  const rows = await timedFetch(fetchImpl, url);
  if (!Array.isArray(rows)) return [];
  const target = normalizeAddress(address);
  const usdt = normalizeAddress(TRON_USDT);
  return rows.flatMap(row => {
    if (String(row?.chainId || "").toLowerCase() !== "tron") return [];
    const base = normalizeAddress(row.baseToken?.address);
    const quote = normalizeAddress(row.quoteToken?.address);
    if (!((base === target && quote === usdt) || (base === usdt && quote === target))) return [];
    const tx = row.txns?.h24;
    const txCount = tx && Number.isFinite(Number(tx.buys)) && Number.isFinite(Number(tx.sells))
      ? Number(tx.buys) + Number(tx.sells) : null;
    const createdAt = Number(row.pairCreatedAt);
    return [{
      poolAddress: row.pairAddress || "",
      poolKey: normalizeAddress(row.pairAddress),
      dex: row.dexId || null,
      baseTokenAddress: base, quoteTokenAddress: quote,
      priceUsd: numeric(row.priceUsd),
      priceUsdRaw: String(row.priceUsd ?? ""),
      reserveUsd: numeric(row.liquidity?.usd),
      volume24hUsd: numeric(row.volume?.h24),
      transactions24h: txCount,
      pairCreatedAt: Number.isFinite(createdAt) && createdAt > 0 ? new Date(createdAt).toISOString() : null
    }];
  });
}

export async function discoverUsdtPoolCandidates({
  contractAddress, network, fetchImpl = fetch,
  geckoFetchImpl = fetchImpl, dexFetchImpl = fetchImpl,
  maxSourceDeviationPct = 5
}) {
  const networkId = /mainnet/i.test(String(network)) || /^tron$/i.test(String(network)) ? "tron" : "";
  if (!networkId) return {
    source: "geckoterminal+dexscreener", eligible: false, oracleEligible: false, pools: [],
    unavailableReason: "Verified pool discovery is currently supported for TRON Mainnet only"
  };
  const address = String(contractAddress || "").trim();
  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(address)) {
    throw Object.assign(new Error("Valid TRON contract address required"), { status: 400 });
  }
  const key = networkId + ":" + address.toLowerCase();
  const existing = cache.get(key);
  if (existing && Date.now() - existing.at < 60_000) return existing.value;

  const [geckoResult, dexResult] = await Promise.allSettled([
    readGeckoPools({ address, fetchImpl: geckoFetchImpl }),
    readDexScreenerPools({ address, fetchImpl: dexFetchImpl })
  ]);
  const gecko = geckoResult.status === "fulfilled" ? geckoResult.value : [];
  const dex = dexResult.status === "fulfilled" ? dexResult.value : [];
  const dexByPool = new Map(dex.filter(pool => pool.poolKey).map(pool => [pool.poolKey, pool]));
  const pools = [];
  for (const pool of gecko) {
    const independent = pool.poolKey ? dexByPool.get(pool.poolKey) : null;
    const sourceAgreement = Boolean(independent &&
      within(pool.priceUsd, independent.priceUsd, maxSourceDeviationPct));
    const reserveUsd = Math.min(pool.reserveUsd ?? 0, independent?.reserveUsd ?? 0);
    const volume24hUsd = Math.min(pool.volume24hUsd ?? 0, independent?.volume24hUsd ?? 0);
    const txCount = Math.min(pool.transactions24h ?? 0, independent?.transactions24h ?? 0);
    const priceUsd = sourceAgreement
      ? Number((((pool.priceUsd + independent.priceUsd) / 2).toPrecision(12))) : null;
    const eligible = sourceAgreement && pool.tradeFresh &&
      reserveUsd >= 10_000 && volume24hUsd >= 1_000 && txCount >= 5;
    pools.push({
      poolAddress: pool.poolAddress, poolName: pool.poolName, dex: pool.dex,
      baseTokenAddress: pool.baseTokenAddress, quoteTokenAddress: pool.quoteTokenAddress,
      baseTokenSymbol: pool.baseTokenSymbol, quoteTokenSymbol: pool.quoteTokenSymbol,
      marketPriceUsd: priceUsd == null ? null : String(priceUsd),
      marketPriceUsdt: priceUsd == null || !(pool.usdtUsdReference > 0)
        ? null : String(Number((priceUsd / pool.usdtUsdReference).toPrecision(12))),
      reserveUsd, volume24hUsd, transactions24h: txCount,
      lastTradeAt: pool.lastTradeAt, tradeFresh: pool.tradeFresh,
      independentSources: independent ? ["geckoterminal", "dexscreener"] : ["geckoterminal"],
      sourceAgreement, sourceDeviationLimitPct: maxSourceDeviationPct,
      eligible,
      eligibilityPolicy: {
        minimumReserveUsd: 10_000, minimumVolume24hUsd: 1_000,
        minimumTransactions24h: 5, maximumSourceDeviationPct: maxSourceDeviationPct
      }
    });
  }
  pools.sort((a, b) => (b.reserveUsd || 0) - (a.reserveUsd || 0));
  const eligiblePools = pools.filter(pool => pool.eligible);
  // Keep every active, sufficiently liquid direct TRON/USDT DEX candidate
  // for independent factory, pair identity and reserve verification. This
  // path also covers GeckoTerminal 429s, missing listings, stale listings and
  // disagreement between indexers. It carries no indexer-supplied price:
  // the quote is derived from live on-chain reserves after factory validation.
  const dexOnlyPools = dex
    .filter(pool => pool.poolKey && Number(pool.reserveUsd) >= 10_000 &&
      Number(pool.volume24hUsd) >= 1_000 && Number(pool.transactions24h) >= 5 &&
      Boolean(pool.poolAddress))
    .sort((a, b) => (b.reserveUsd || 0) - (a.reserveUsd || 0))
    .map(pool => ({
      poolAddress: pool.poolAddress,
      dex: pool.dex,
      baseTokenAddress: pool.baseTokenAddress,
      quoteTokenAddress: pool.quoteTokenAddress,
      marketPriceUsd: null,
      marketPriceUsdt: null,
      reserveUsd: pool.reserveUsd,
      volume24hUsd: pool.volume24hUsd,
      transactions24h: pool.transactions24h,
      independentSources: ["dexscreener"],
      sourceAgreement: false,
      eligible: true,
      onChainQuoteOnly: true,
      eligibilityPolicy: {
        minimumReserveUsd: 10_000, minimumVolume24hUsd: 1_000,
        minimumTransactions24h: 5, requiresOnChainReserveVerification: true
      }
    }));

  const value = {
    source: "geckoterminal+dexscreener",
    sourceCount: geckoResult.status === "fulfilled" && dexResult.status === "fulfilled" ? 2 : 1,
    oracleEligible: false,
    contractAddress: address,
    quoteCurrency: "USDT",
    directUsdtPoolCount: pools.length,
    eligible: eligiblePools.length > 0,
    marketPriceUsd: eligiblePools.length ? eligiblePools[0].marketPriceUsd : null,
    marketPriceUsdt: eligiblePools.length ? eligiblePools[0].marketPriceUsdt : null,
    pools,
    dexOnlyPools,
    providerStatus: {
      geckoterminal: geckoResult.status === "fulfilled" ? "ok" : "unavailable",
      dexscreener: dexResult.status === "fulfilled" ? "ok" : "unavailable"
    },
    unavailableReason: eligiblePools.length
      ? "Two market-data providers agree on a direct USDT pool candidate. On-chain pair identity and reserve verification are still required before oracle publication."
      : "No direct USDT pool was independently corroborated by both providers and passed liquidity, volume, trading-activity and freshness checks"
  };
  cache.set(key, { at: Date.now(), value });
  return value;
}

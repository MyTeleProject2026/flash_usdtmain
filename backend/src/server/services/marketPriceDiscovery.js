const API_BASE = "https://api.geckoterminal.com/api/v2";
const TRON_USDT = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
const cache = new Map();

const numeric = value => {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
};
const relationshipAddress = (row, name) => {
  const id = row?.relationships?.[name]?.data?.id;
  if (typeof id !== "string") return "";
  return id.includes("_") ? id.slice(id.indexOf("_") + 1).toLowerCase() : id.toLowerCase();
};

export async function discoverUsdtPoolCandidates({ contractAddress, network, fetchImpl = fetch }) {
  const networkId = /mainnet/i.test(String(network)) || /^tron$/i.test(String(network)) ? "tron" : "";
  if (!networkId) {
    return { source: "geckoterminal", eligible: false, pools: [],
      unavailableReason: "Verified pool discovery is currently supported for TRON Mainnet only" };
  }
  const address = String(contractAddress || "").trim();
  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(address)) {
    throw Object.assign(new Error("Valid TRON contract address required"), { status: 400 });
  }
  const key = networkId + ":" + address.toLowerCase();
  const existing = cache.get(key);
  if (existing && Date.now() - existing.at < 60_000) return existing.value;

  const url = new URL(`${API_BASE}/networks/${networkId}/tokens/${encodeURIComponent(address)}/pools`);
  url.searchParams.set("include", "base_token,quote_token,dex");
  url.searchParams.set("page", "1");
  const response = await fetchImpl(url, {
    headers: { Accept: "application/json;version=20230203" },
    signal: AbortSignal.timeout(12_000)
  });
  if (!response.ok) {
    return { source: "geckoterminal", eligible: false, pools: [],
      unavailableReason: "Market-pool provider returned HTTP " + response.status };
  }
  const payload = await response.json();
  const included = new Map((Array.isArray(payload?.included) ? payload.included : [])
    .filter(item => item?.type === "token")
    .map(item => [String(item.id).toLowerCase(), item]));
  const rows = Array.isArray(payload?.data) ? payload.data : [];
  const pools = [];
  for (const row of rows) {
    const attrs = row?.attributes || {};
    const base = relationshipAddress(row, "base_token");
    const quote = relationshipAddress(row, "quote_token");
    const target = address.toLowerCase();
    const usdt = TRON_USDT.toLowerCase();
    const isDirectUsdtPair = (base === target && quote === usdt) || (base === usdt && quote === target);
    if (!isDirectUsdtPair) continue;
    const reserveUsd = numeric(attrs.reserve_in_usd);
    const volume24hUsd = numeric(attrs.volume_usd?.h24);
    const transactions24h = attrs.transactions?.h24;
    const txCount = transactions24h && Number.isFinite(Number(transactions24h.buys)) &&
      Number.isFinite(Number(transactions24h.sells))
      ? Number(transactions24h.buys) + Number(transactions24h.sells) : null;
    const targetPriceUsd = numeric(base === target ? attrs.base_token_price_usd : attrs.quote_token_price_usd);
    const usdtPriceUsd = numeric(base === usdt ? attrs.base_token_price_usd : attrs.quote_token_price_usd);
    const priceUsdt = targetPriceUsd != null && usdtPriceUsd != null && usdtPriceUsd > 0
      ? targetPriceUsd / usdtPriceUsd : null;
    const lastTradeMs = attrs.last_trade_timestamp ? Date.parse(attrs.last_trade_timestamp) : NaN;
    const freshTrade = Number.isFinite(lastTradeMs) && Date.now() - lastTradeMs <= 24 * 60 * 60 * 1000;
    const tokenInfo = included.get((row.relationships?.base_token?.data?.id || "").toLowerCase());
    const quoteInfo = included.get((row.relationships?.quote_token?.data?.id || "").toLowerCase());
    const valid = reserveUsd != null && volume24hUsd != null && txCount != null && priceUsdt != null && freshTrade;
    pools.push({
      poolAddress: attrs.address || String(row.id || "").split("_").slice(1).join("_"),
      poolName: attrs.name || null,
      dex: row.relationships?.dex?.data?.id || null,
      baseTokenAddress: base,
      quoteTokenAddress: quote,
      baseTokenSymbol: tokenInfo?.attributes?.symbol || null,
      quoteTokenSymbol: quoteInfo?.attributes?.symbol || null,
      marketPriceUsdt: valid ? String(Number(priceUsdt.toPrecision(12))) : null,
      reserveUsd, volume24hUsd, transactions24h: txCount,
      lastTradeAt: attrs.last_trade_timestamp || null, tradeFresh: freshTrade,
      eligible: valid && reserveUsd >= 10_000 && volume24hUsd >= 1_000 && txCount >= 5,
      eligibilityPolicy: { minimumReserveUsd: 10_000, minimumVolume24hUsd: 1_000, minimumTransactions24h: 5 }
    });
  }
  pools.sort((a, b) => (b.reserveUsd || 0) - (a.reserveUsd || 0));
  const eligiblePools = pools.filter(pool => pool.eligible);
  const value = {
    source: "geckoterminal", sourceCount: 1, oracleEligible: false, contractAddress: address,
    quoteCurrency: "USDT", directUsdtPoolCount: pools.length,
    eligible: eligiblePools.length > 0,
    marketPriceUsdt: eligiblePools.length ? eligiblePools[0].marketPriceUsdt : null,
    pools,
    unavailableReason: eligiblePools.length ? "Pool candidate found. A second independent source and on-chain pair verification are still required before oracle publication." :
      "No direct USDT pool passed the minimum liquidity, 24-hour volume and transaction checks"
  };
  cache.set(key, { at: Date.now(), value });
  return value;
}

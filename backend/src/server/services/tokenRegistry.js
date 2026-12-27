import { getNetworkProfile, getNetworkEnvValue } from "./tronService.js";

const DECIMAL_PATTERN = /^\d+(?:\.\d{1,30})?$/;
const priceCache = new Map();

// A custom token is eligible for this user's transaction flow only after it
// has been validated and persisted on the authenticated user's token list.
// The allowlist exception is scoped to that user and active Render network.
export function isUserRegisteredCustomToken({ customTokens, contractAddress, network, tronWeb }) {
  if (!Array.isArray(customTokens) || !contractAddress || !network ||
      !tronWeb || typeof tronWeb.isAddress !== "function" || !tronWeb.isAddress(contractAddress)) {
    return false;
  }
  const normalize = value => {
    try { return tronWeb.address.toHex(value).toLowerCase(); }
    catch { return ""; }
  };
  const target = normalize(contractAddress);
  if (!target) return false;
  return customTokens.some(token =>
    token && String(token.network || "") === String(network) &&
    normalize(token.contractAddress) === target
  );
}

function normalizeDecimal(value) {
  const raw = String(value ?? "").trim();
  if (!/^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(raw)) return null;
  const [coefficient, exponentText] = raw.toLowerCase().split("e");
  const exponent = Number(exponentText || 0);
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 60) return null;
  const [whole, fraction = ""] = coefficient.split(".");
  const digits = whole + fraction;
  const decimalPosition = whole.length + exponent;
  let normalized;
  if (decimalPosition <= 0) normalized = "0." + "0".repeat(-decimalPosition) + digits;
  else if (decimalPosition >= digits.length) normalized = digits + "0".repeat(decimalPosition - digits.length);
  else normalized = digits.slice(0, decimalPosition) + "." + digits.slice(decimalPosition);
  const [integerPart, fractionalPart = ""] = normalized.split(".");
  const cleanInteger = integerPart.replace(/^0+(?=\d)/, "");
  const cleanFraction = fractionalPart.replace(/0+$/, "");
  const result = cleanFraction ? cleanInteger + "." + cleanFraction : cleanInteger;
  return DECIMAL_PATTERN.test(result) ? result : null;
}

export function getConfiguredTokens(network) {
  const raw = String(process.env.TRON_TOKENS_JSON || "").trim();
  let tokens = [];
  if (raw) {
    try { tokens = JSON.parse(raw); } catch { throw new Error("TRON_TOKENS_JSON must contain a valid JSON array"); }
    if (!Array.isArray(tokens)) throw new Error("TRON_TOKENS_JSON must contain a JSON array");
  }
  const requestedNetwork = String(network || process.env.TRON_NETWORK || "").trim();
  const profile = getNetworkProfile(requestedNetwork);
  const selectedNetwork = String(profile?.network || process.env.TRON_NETWORK || requestedNetwork).trim();
  const selected = tokens.filter(item => item && typeof item === "object");
  const legacyDefaultMatches = selectedNetwork.toLowerCase() === String(process.env.TRON_NETWORK || "").trim().toLowerCase();
  const profileAddress = String(profile?.contractAddress || "").trim();
  const profilePriceNetwork = String(profile?.priceNetwork ||
    (legacyDefaultMatches ? process.env.TRON_TOKEN_PRICE_NETWORK : "") || "").trim();
  const profileDecimals = profile?.decimals ?? (legacyDefaultMatches ? process.env.TRON_TOKEN_DECIMALS : null);
  const profilePriceSource = String(profile?.priceSource ||
    (legacyDefaultMatches ? process.env.TRON_TOKEN_PRICE_SOURCE : "none") || "none");
  const profilePriceUsd = profile?.priceUsd ?? (legacyDefaultMatches ? process.env.TRON_TOKEN_PRICE_USD : null);
  const profilePriceEnabled = profile?.priceEnabled !== false &&
    !["false", "0", "off", "no"].includes(String(profile?.priceEnabled ?? "").trim().toLowerCase());
  const legacyAddress = String(profileAddress || (legacyDefaultMatches ? process.env.TRON_CONTRACT_ADDRESS : "") || "").trim();
  if (legacyAddress && !selected.some(item => String(item.contractAddress || "").trim() === legacyAddress)) {
    selected.unshift({
      network: selectedNetwork, contractAddress: legacyAddress,
      decimals: profileDecimals != null ? Number(profileDecimals) : undefined,
      priceSource: profilePriceSource,
      priceUsd: profilePriceUsd,
      priceEnabled: profilePriceEnabled,
      priceNetwork: profilePriceNetwork, legacy: true
    });
  }
  const seen = new Set();
  return selected.map(item => {
    const contractAddress = String(item.contractAddress || "").trim();
    if (!contractAddress) throw new Error("Every TRON_TOKENS_JSON entry requires contractAddress");
    if (item.decimals != null && (!Number.isInteger(Number(item.decimals)) || Number(item.decimals) < 0 || Number(item.decimals) > 30)) {
      throw new Error("Token decimals must be an integer from 0 to 30");
    }
    const key = contractAddress.toLowerCase();
    if (seen.has(key)) throw new Error("TRON_TOKENS_JSON contains duplicate contract addresses for the selected network");
    seen.add(key);
    const isPrimaryContract = Boolean(legacyAddress && contractAddress.toLowerCase() === legacyAddress.toLowerCase());
    return {
      id: String(item.id || contractAddress), network: selectedNetwork, contractAddress,
      name: String(item.name || ""), symbol: String(item.symbol || ""),
      decimals: item.decimals == null ? null : Number(item.decimals),
      // The deployment-wide operator price belongs only to its primary contract.
      // Other configured contracts must carry their own explicit price settings.
      priceSource: String(item.priceSource || (isPrimaryContract ? profilePriceSource : "none")),
      priceNetwork: String(item.priceNetwork || profilePriceNetwork),
      priceApiUrl: String(item.priceApiUrl || ""),
      priceApiKey: String(item.priceApiKey || ""),
      priceApiKeyHeader: String(item.priceApiKeyHeader || ""),
      priceEnabled: profilePriceEnabled && item.priceEnabled !== false && !["false", "0", "off", "no"].includes(String(item.priceEnabled).trim().toLowerCase()),
      priceUsd: item.priceUsd == null ? (isPrimaryContract && profilePriceUsd != null ? String(profilePriceUsd) : null) : String(item.priceUsd),
      legacy: item.legacy === true
    };
  });
}

async function getTokenMarketPriceLegacy({ contractAddress, tokenConfig = null }) {
  // A registered user-added token has no implicit price merely because the
  // deployment's primary token has an operator-configured valuation.
  if (!tokenConfig) {
    return { priceUsd: null, source: null, updatedAt: null, unavailableReason: "No price is configured for this token" };
  }
  const network = String(tokenConfig.network || process.env.TRON_NETWORK || "").trim();
  const networkValue = (name, fallback = "") => network
    ? getNetworkEnvValue(name, network, fallback)
    : (process.env[name] == null ? fallback : process.env[name]);
  const source = String(tokenConfig.priceSource || "none").trim().toLowerCase();
  if (tokenConfig?.priceEnabled === false || source === "none" || source === "disabled") {
    return { priceUsd: null, source: null, updatedAt: null };
  }

  if (source === "operator-configured") {
    const configured = tokenConfig.priceUsd ?? null;
    const price = configured == null ? null : normalizeDecimal(configured);
    if (configured == null || String(configured).trim() === "") return { priceUsd: null, source, updatedAt: null };
    if (price == null) throw new Error("Configured token price must be a non-negative decimal");
    return { priceUsd: price, source, updatedAt: new Date().toISOString() };
  }

  // "coingecko" is retained as a backwards-compatible alias for existing
  // deployments. The address-based endpoint/response format is GeckoTerminal's
  // on-chain market data API, not CoinGecko's simple price API.
  if (!["coingecko", "geckoterminal"].includes(source)) {
    return { priceUsd: null, source, updatedAt: null, unavailableReason: "The configured token price source is not supported" };
  }

  // Price-provider settings are resolved for the selected profile first. A
  // token entry may override them, but credentials are never returned to clients.
  const template = String(tokenConfig?.priceApiUrl || networkValue("TRON_TOKEN_PRICE_API_URL", "") || "").trim();
  const priceNetwork = String(tokenConfig?.priceNetwork || networkValue("TRON_TOKEN_PRICE_NETWORK", "") || "").trim();
  if (!template || !priceNetwork) {
    return { priceUsd: null, source, updatedAt: null, unavailableReason: "The selected network has no complete market-price API URL and provider network mapping" };
  }
  if (!template.includes("{network}") || !template.includes("{addresses}")) {
    return { priceUsd: null, source, updatedAt: null, unavailableReason: "The selected market-price API URL must include {network} and {addresses} placeholders" };
  }

  const cacheKey = [network.toLowerCase(), priceNetwork.toLowerCase(), template, contractAddress.toLowerCase()].join(":");
  const cached = priceCache.get(cacheKey);
  if (cached && Date.now() - cached.cachedAt < 30000) return cached.value;

  const endpoint = template.replaceAll("{network}", encodeURIComponent(priceNetwork))
    .replaceAll("{addresses}", encodeURIComponent(contractAddress));
  let url;
  try { url = new URL(endpoint); } catch {
    return { priceUsd: null, source, updatedAt: null, unavailableReason: "The configured market-price API URL is invalid" };
  }
  if (url.protocol !== "https:") {
    return { priceUsd: null, source, updatedAt: null, unavailableReason: "The configured market-price API URL must use HTTPS" };
  }

  const headers = { Accept: "application/json" };
  const apiKey = String(tokenConfig?.priceApiKey || networkValue("TRON_TOKEN_PRICE_API_KEY", "") || "").trim();
  if (apiKey) {
    const header = String(tokenConfig?.priceApiKeyHeader || networkValue("TRON_TOKEN_PRICE_API_KEY_HEADER", "") || "").trim();
    if (!/^[A-Za-z0-9-]+$/.test(header)) {
      return { priceUsd: null, source, updatedAt: null, unavailableReason: "A valid price-provider API key header name is required when an API key is configured" };
    }
    headers[header] = apiKey;
  }

  let response;
  try {
    response = await fetch(url, { headers, signal: AbortSignal.timeout(12000) });
  } catch {
    return { priceUsd: null, source, updatedAt: null, unavailableReason: "The market-price provider could not be reached" };
  }
  if (!response.ok) {
    return { priceUsd: null, source, updatedAt: null, unavailableReason: "The market-price provider returned HTTP " + response.status };
  }

  let payload;
  try { payload = await response.json(); } catch {
    return { priceUsd: null, source, updatedAt: null, unavailableReason: "The market-price provider returned invalid JSON" };
  }
  const addressKey = String(contractAddress).toLowerCase();
  const tokenRows = Array.isArray(payload?.data) ? payload.data : (payload?.data ? [payload.data] : []);
  const matchingRow = tokenRows.find(row =>
    String(row?.attributes?.address || row?.attributes?.token_address || row?.id || "").toLowerCase() === addressKey ||
    String(row?.id || "").toLowerCase().endsWith("_" + addressKey)
  );
  const priceMap = payload?.data?.attributes?.token_prices || payload?.token_prices || payload?.prices || {};
  const mappedPrice = priceMap[contractAddress] ?? Object.entries(priceMap)
    .find(([address]) => String(address).toLowerCase() === addressKey)?.[1];
  // Accept only an explicit USD quote for the requested token contract.
  // Never substitute the USDT reference price or another token's price.
  const price = mappedPrice ??
    matchingRow?.attributes?.price_usd ??
    matchingRow?.attributes?.priceUsd;
  const normalizedPrice = price == null ? null : normalizeDecimal(price);
  if (normalizedPrice == null) {
    const value = { priceUsd: null, source, updatedAt: null, unavailableReason: "No market price was returned for this exact network and contract address" };
    priceCache.set(cacheKey, { cachedAt: Date.now(), value });
    return value;
  }

  const value = { priceUsd: normalizedPrice, source, updatedAt: new Date().toISOString() };
  priceCache.set(cacheKey, { cachedAt: Date.now(), value });
  return value;
}


/**
 * Fetch exact-contract market quotes in batches. GeckoTerminal's simple token
 * price endpoint accepts multiple addresses on the same network; batching is
 * important because the public API is rate limited. Every returned quote is
 * keyed to the exact requested contract, never copied from USDT or another token.
 */
export async function getTokenMarketPrices(tokens = []) {
  const results = new Map();
  const groups = new Map();
  const now = Date.now();
  const setUnavailable = (address, source, reason) => results.set(String(address).toLowerCase(), {
    priceUsd: null, source: source || null, updatedAt: null, unavailableReason: reason
  });

  for (const item of tokens) {
    const address = String(item?.contractAddress || "").trim();
    if (!address) continue;
    const key = address.toLowerCase();
    const config = item?.tokenConfig || null;
    if (!config) {
      setUnavailable(address, null, "No market-price configuration is available for this token");
      continue;
    }
    const source = String(config.priceSource || "none").trim().toLowerCase();
    if (config.priceEnabled === false || source === "none" || source === "disabled") {
      setUnavailable(address, source, "Market quotes are disabled for this token");
      continue;
    }
    if (source === "operator-configured") {
      const configured = config.priceUsd == null ? null : normalizeDecimal(config.priceUsd);
      results.set(key, configured == null
        ? { priceUsd: null, source, updatedAt: null, unavailableReason: "No valid operator price is configured for this token" }
        : { priceUsd: configured, source, updatedAt: new Date().toISOString(), quoteType: "operator_valuation" });
      continue;
    }
    if (!["geckoterminal", "coingecko"].includes(source)) {
      setUnavailable(address, source, "The configured token price source is not supported");
      continue;
    }
    const network = String(config.network || process.env.TRON_NETWORK || "").trim();
    const template = String(config.priceApiUrl || process.env.TRON_CUSTOM_TOKEN_PRICE_API_URL ||
      process.env.TRON_TOKEN_PRICE_API_URL || "").trim();
    const priceNetwork = String(config.priceNetwork || process.env.TRON_CUSTOM_TOKEN_PRICE_NETWORK ||
      process.env.TRON_TOKEN_PRICE_NETWORK || "").trim();
    if (!template || !priceNetwork || !template.includes("{network}") || !template.includes("{addresses}")) {
      setUnavailable(address, source, "Configure a market-price URL template containing {network} and {addresses}, plus the GeckoTerminal TRON network ID");
      continue;
    }
    const apiKey = String(config.priceApiKey || process.env.TRON_CUSTOM_TOKEN_PRICE_API_KEY ||
      process.env.TRON_TOKEN_PRICE_API_KEY || "").trim();
    const apiKeyHeader = String(config.priceApiKeyHeader || process.env.TRON_CUSTOM_TOKEN_PRICE_API_KEY_HEADER ||
      process.env.TRON_TOKEN_PRICE_API_KEY_HEADER || "").trim();
    const groupKey = [network, source, template, priceNetwork, apiKeyHeader, apiKey].join("|");
    if (!groups.has(groupKey)) groups.set(groupKey, {
      source, template, priceNetwork, apiKey, apiKeyHeader, addresses: []
    });
    const group = groups.get(groupKey);
    group.addresses.push(address);
  }

  for (const group of groups.values()) {
    const uniqueAddresses = [...new Map(group.addresses.map(address => [address.toLowerCase(), address])).values()];
    const pending = [];
    for (const address of uniqueAddresses) {
      const key = address.toLowerCase();
      const cacheKey = [group.priceNetwork.toLowerCase(), group.template, key].join(":");
      const cached = priceCache.get(cacheKey);
      if (cached && now - cached.cachedAt < 30000) results.set(key, cached.value);
      else pending.push(address);
    }
    for (let offset = 0; offset < pending.length; offset += 30) {
      const chunk = pending.slice(offset, offset + 30);
      let valueByAddress = new Map();
      let unavailableReason = null;
      let url;
      try {
        const endpoint = group.template
          .replaceAll("{network}", encodeURIComponent(group.priceNetwork))
          .replaceAll("{addresses}", chunk.map(encodeURIComponent).join(","));
        url = new URL(endpoint);
        if (url.protocol !== "https:") throw new Error("Market-price API URL must use HTTPS");
      } catch (error) {
        unavailableReason = error.message || "The configured market-price API URL is invalid";
      }
      if (!unavailableReason) {
        const headers = { Accept: "application/json;version=20230203" };
        if (group.apiKey) {
          if (!/^[A-Za-z0-9-]+$/.test(group.apiKeyHeader)) {
            unavailableReason = "A valid price-provider API key header name is required when an API key is configured";
          } else headers[group.apiKeyHeader] = group.apiKey;
        }
        if (!unavailableReason) {
          try {
            const response = await fetch(url, { headers, signal: AbortSignal.timeout(12000) });
            if (!response.ok) unavailableReason = "The market-price provider returned HTTP " + response.status;
            else {
              const payload = await response.json();
              const data = payload?.data;
              const attrs = data?.attributes || {};
              const priceMap = attrs.token_prices || attrs.prices || payload?.token_prices || payload?.prices || {};
              for (const address of chunk) {
                const key = address.toLowerCase();
                const mapped = Object.entries(priceMap).find(([candidate]) => String(candidate).toLowerCase() === key)?.[1];
                const rows = Array.isArray(data) ? data : data ? [data] : [];
                const row = rows.find(candidate =>
                  String(candidate?.attributes?.address || candidate?.attributes?.token_address || candidate?.id || "").toLowerCase() === key ||
                  String(candidate?.id || "").toLowerCase().endsWith("_" + key)
                );
                const rawPrice = mapped ?? row?.attributes?.price_usd ?? row?.attributes?.priceUsd ??
                  (rows.length === 1 ? attrs.price_usd ?? attrs.priceUsd : null);
                const normalized = rawPrice == null ? null : normalizeDecimal(rawPrice);
                if (normalized != null) valueByAddress.set(key, normalized);
              }
            }
          } catch {
            unavailableReason = "The market-price provider could not be reached or returned invalid JSON";
          }
        }
      }
      for (const address of chunk) {
        const key = address.toLowerCase();
        const price = valueByAddress.get(key);
        const cacheKey = [group.priceNetwork.toLowerCase(), group.template, key].join(":");
        const value = price == null
          ? { priceUsd: null, source: group.source, updatedAt: null, unavailableReason: unavailableReason || "No market price was returned for this exact TRON contract address" }
          : { priceUsd: price, source: group.source, updatedAt: new Date().toISOString(), quoteType: "external_market_quote" };
        results.set(key, value);
        priceCache.set(cacheKey, { cachedAt: Date.now(), value });
      }
    }
  }
  return results;
}

export async function getTokenMarketPrice({ contractAddress, tokenConfig = null }) {
  const results = await getTokenMarketPrices([{ contractAddress, tokenConfig }]);
  return results.get(String(contractAddress || "").toLowerCase()) || {
    priceUsd: null, source: null, updatedAt: null, unavailableReason: "No market price is available"
  };
}

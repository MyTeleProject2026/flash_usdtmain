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
  // Explicit token network tags are enforced in multi-profile mode. In the
  // legacy single-network deployment, older registry entries may carry stale
  // labels; preserve their historical behavior and bind them to the selected
  // Render network as the returned token metadata below already does.
  const hasNetworkProfiles = Boolean(String(process.env.TRON_NETWORKS_JSON || "").trim());
  const selected = tokens.filter(item => {
    if (!item || typeof item !== "object") return false;
    const entryNetwork = String(item.network || "").trim();
    return !hasNetworkProfiles || !entryNetwork ||
      entryNetwork.toLowerCase() === selectedNetwork.toLowerCase();
  });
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

export async function getTokenMarketPrice({ contractAddress, tokenConfig = null }) {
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
  const enabledValue = networkValue("TRON_TOKEN_PRICE_ENABLED", "true");
  const networkPriceEnabled = !["false", "0", "off", "no"].includes(String(enabledValue).trim().toLowerCase());
  const tokenPriceEnabled = tokenConfig?.priceEnabled !== false;
  if (!networkPriceEnabled || !tokenPriceEnabled || source === "none" || source === "disabled") {
    return { priceUsd: null, source: null, updatedAt: null };
  }

  if (source === "operator-configured") {
    return { priceUsd: null, source: null, updatedAt: null,
      unavailableReason: "Manual valuations are not verified market prices" };
  }

  // "coingecko" is retained as a backwards-compatible alias for existing
  // deployments. The address-based endpoint/response format is GeckoTerminal's
  // on-chain market data API, not CoinGecko's simple price API.
  if (!["coingecko", "geckoterminal"].includes(source)) {
    return { priceUsd: null, source, updatedAt: null, unavailableReason: "The configured token price source is not supported" };
  }

  // Price-provider settings are resolved for the selected profile first. A
  // token entry may override them, but credentials are never returned to clients.
  const isTronMainnet = /mainnet/i.test(network) || /^tron$/i.test(network);
  const defaultGeckoTemplate = "https://api.geckoterminal.com/api/v2/simple/networks/{network}/token_price/{addresses}";
  const configuredTemplate = String(tokenConfig?.priceApiUrl || networkValue("TRON_TOKEN_PRICE_API_URL", "") || "").trim();
  // A malformed legacy Render URL must not disable the built-in public
  // GeckoTerminal source. Fall back only for GeckoTerminal; other providers
  // retain their explicit configuration/error behavior.
  const configuredTemplateIsUsable = configuredTemplate.includes("{network}") &&
    configuredTemplate.includes("{addresses}") && /^https:\/\//i.test(configuredTemplate);
  const template = ["coingecko", "geckoterminal"].includes(source)
    ? (configuredTemplateIsUsable ? configuredTemplate : defaultGeckoTemplate)
    : configuredTemplate;
  const priceNetwork = String(tokenConfig?.priceNetwork || networkValue("TRON_TOKEN_PRICE_NETWORK", "") ||
    (source === "geckoterminal" && isTronMainnet ? "tron" : "")).trim();
  if (!template || !priceNetwork) {
    return { priceUsd: null, source, updatedAt: null, unavailableReason: "The selected network has no supported market-price network mapping or complete provider URL" };
  }
  if (!template.includes("{network}") || !template.includes("{addresses}")) {
    return { priceUsd: null, source, updatedAt: null, unavailableReason: "The selected market-price API URL must include {network} and {addresses} placeholders" };
  }

  const cacheKey = [network.toLowerCase(), priceNetwork.toLowerCase(), template, contractAddress.toLowerCase()].join(":");
  const cached = priceCache.get(cacheKey);
  if (cached && Date.now() - cached.cachedAt < 60000) return cached.value;

  const endpoint = template.replaceAll("{network}", encodeURIComponent(priceNetwork))
    .replaceAll("{addresses}", encodeURIComponent(contractAddress));
  let url;
  try { url = new URL(endpoint); } catch {
    return { priceUsd: null, source, updatedAt: null, unavailableReason: "The configured market-price API URL is invalid" };
  }
  if (url.protocol !== "https:") {
    return { priceUsd: null, source, updatedAt: null, unavailableReason: "The configured market-price API URL must use HTTPS" };
  }

  const usesGeckoTerminal = url.hostname.toLowerCase() === "api.geckoterminal.com";
  const headers = { Accept: usesGeckoTerminal ? "application/json;version=20230203" : "application/json" };
  // GeckoTerminal's public endpoint does not require a CoinGecko API key.
  // The legacy "coingecko" source label is retained for compatibility, but
  // when its URL resolves to GeckoTerminal it uses the public no-key API.
  const apiKey = usesGeckoTerminal
    ? ""
    : String(tokenConfig?.priceApiKey || networkValue("TRON_TOKEN_PRICE_API_KEY", "") || "").trim();
  if (!usesGeckoTerminal && source === "coingecko" && !apiKey) {
    return { priceUsd: null, source, updatedAt: null, unavailableReason: "A CoinGecko Demo or Pro API key is required for contract-address market pricing" };
  }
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


// Live USDT/USD reference used only to convert explicitly estimated values.
const TRON_USDT_CONTRACT = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
export async function getUsdtUsdReference(network) {
  const result = await getTokenMarketPrice({ contractAddress: TRON_USDT_CONTRACT,
    tokenConfig: { network, priceSource: "geckoterminal", priceNetwork: "tron", priceEnabled: true, priceApiUrl: "https://api.geckoterminal.com/api/v2/simple/networks/{network}/token_price/{addresses}" } });
  const price = normalizeDecimal(result?.priceUsd);
  if (!price || Number(price) <= 0) return { available: false, priceUsd: null, source: "geckoterminal", updatedAt: result?.updatedAt || null,
    unavailableReason: result?.unavailableReason || "A live USDT/USD reference is unavailable" };
  return { available: true, priceUsd: price, source: "geckoterminal", updatedAt: result.updatedAt || new Date().toISOString() };
}

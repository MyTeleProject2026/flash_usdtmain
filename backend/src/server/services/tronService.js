import TronWeb from "tronweb";

// Render environment variables are the only permission authority.
// Missing or malformed switches fail closed; callers may opt into a safe
// fallback only for protective controls such as an enabled contract allowlist.
export function envEnabled(name, fallback = false) {
  const value = process.env[name];
  if (value == null || String(value).trim() === "") return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (["true", "1", "on", "yes"].includes(normalized)) return true;
  if (["false", "0", "off", "no"].includes(normalized)) return false;
  return false;
}

function envEnabledForNetwork(name, network, fallback = false) {
  const suffix = String(network || "").trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_");
  const scopedName = suffix ? `${name}_${suffix}` : "";
  if (scopedName && process.env[scopedName] != null && String(process.env[scopedName]).trim() !== "") {
    return envEnabled(scopedName, false);
  }
  return envEnabled(name, fallback);
}

function stripTrailingSlashes(value) {
  let result = String(value || "");
  while (result.endsWith("/")) result = result.slice(0, -1);
  return result;
}

function classifyNetworkProfile(profile, selectedNetwork) {
  const explicitType = String(profile?.networkType || profile?.type || "").trim().toLowerCase();
  if (["testnet", "devnet"].includes(explicitType)) return "testnet";
  if (["mainnet", "production"].includes(explicitType)) return "mainnet";
  const explicitTestnet = profile?.isTestnet;
  if (explicitTestnet === true || ["true", "1", "yes"].includes(String(explicitTestnet ?? "").trim().toLowerCase())) return "testnet";
  const explicitMainnet = profile?.isMainnet;
  if (explicitTestnet === false || ["false", "0", "no"].includes(String(explicitTestnet ?? "").trim().toLowerCase()) ||
      explicitMainnet === true || ["true", "1", "yes"].includes(String(explicitMainnet ?? "").trim().toLowerCase())) return "mainnet";
  const name = String(profile?.network || selectedNetwork || "").trim().toLowerCase();
  if (["nile", "shasta", "testnet", "devnet"].includes(name) || /(^|[._-])(nile|shasta|testnet|devnet)([._-]|$)/.test(name)) return "testnet";
  if (["main", "mainnet", "tron", "production", "prod"].includes(name) || /(^|[._-])(mainnet|tron|production|prod)([._-]|$)/.test(name)) return "mainnet";
  return "unknown";
}

const ENV_NETWORK_PROFILES = [
  { network: "mainnet", displayName: "TRON Mainnet", networkType: "mainnet", enabledEnv: "TRON_NETWORK_MAINNET_ENABLED", chainIdEnv: "TRON_CHAIN_ID_MAINNET", rpcEnv: "SWIFTNODES_TRON_RPC_URL", fallbackRpcEnv: "TRON_RPC_URL", apiEnv: "TRON_API_URL_MAINNET", contractEnv: "TRON_CONTRACT_ADDRESS_MAINNET", decimalsEnv: "TRON_TOKEN_DECIMALS_MAINNET", feeLimitEnv: "TRON_FEE_LIMIT_MAINNET", historyKeyEnv: "TRON_HISTORY_API_KEY_MAINNET", historyHeaderEnv: "TRON_HISTORY_API_KEY_HEADER_MAINNET", priceSourceEnv: "TRON_TOKEN_PRICE_SOURCE_MAINNET", priceUsdEnv: "TRON_TOKEN_PRICE_USD_MAINNET", priceNetworkEnv: "TRON_TOKEN_PRICE_NETWORK_MAINNET" },
  { network: "nile", displayName: "TRON Nile", networkType: "testnet", enabledEnv: "TRON_NETWORK_NILE_ENABLED", chainIdEnv: "TRON_CHAIN_ID_NILE", rpcEnv: "SWIFTNODES_TRON_NILE_RPC_URL", fallbackRpcEnv: "TRON_TESTNET_RPC_URL", apiEnv: "TRON_API_URL_NILE", contractEnv: "TRON_CONTRACT_ADDRESS_NILE", decimalsEnv: "TRON_TOKEN_DECIMALS_NILE", feeLimitEnv: "TRON_FEE_LIMIT_NILE", historyKeyEnv: "TRON_HISTORY_API_KEY_NILE", historyHeaderEnv: "TRON_HISTORY_API_KEY_HEADER_NILE", priceSourceEnv: "TRON_TOKEN_PRICE_SOURCE_NILE", priceUsdEnv: "TRON_TOKEN_PRICE_USD_NILE", priceNetworkEnv: "TRON_TOKEN_PRICE_NETWORK_NILE" },
  { network: "shasta", displayName: "TRON Shasta", networkType: "testnet", enabledEnv: "TRON_NETWORK_SHASTA_ENABLED", chainIdEnv: "TRON_CHAIN_ID_SHASTA", rpcEnv: "SWIFTNODES_TRON_SHASTA_RPC_URL", fallbackRpcEnv: "TRON_TESTNET_RPC_URL", apiEnv: "TRON_API_URL_SHASTA", contractEnv: "TRON_CONTRACT_ADDRESS_SHASTA", decimalsEnv: "TRON_TOKEN_DECIMALS_SHASTA", feeLimitEnv: "TRON_FEE_LIMIT_SHASTA", historyKeyEnv: "TRON_HISTORY_API_KEY_SHASTA", historyHeaderEnv: "TRON_HISTORY_API_KEY_HEADER_SHASTA", priceSourceEnv: "TRON_TOKEN_PRICE_SOURCE_SHASTA", priceUsdEnv: "TRON_TOKEN_PRICE_USD_SHASTA", priceNetworkEnv: "TRON_TOKEN_PRICE_NETWORK_SHASTA" }
];

function getConfiguredNetworkProfiles() {
  const raw = String(process.env.TRON_NETWORKS_JSON || "").trim();
  let profiles = [];
  if (raw) {
    try { profiles = JSON.parse(raw); } catch { throw new Error("TRON_NETWORKS_JSON must contain a valid JSON array of network profiles; TRON_NETWORKS_JSON must contain valid JSON"); }
    if (!Array.isArray(profiles)) throw new Error("TRON_NETWORKS_JSON must contain a JSON array");
  }
  const togglesConfigured = ENV_NETWORK_PROFILES.some(item => process.env[item.enabledEnv] != null && String(process.env[item.enabledEnv]).trim() !== "");
  if (!togglesConfigured) return profiles;

  // Keep existing JSON profile data intact, but let dedicated Render booleans
  // control the enabled state of standard TRON profiles. Missing standard
  // profiles are synthesized from their dedicated endpoint variables.
  const merged = profiles.map(item => ({ ...item }));
  for (const definition of ENV_NETWORK_PROFILES) {
    const index = merged.findIndex(item => String(item?.network || "").trim().toLowerCase() === definition.network);
    const existing = index >= 0 ? merged[index] : {};
    const legacyDefaultMatches = String(process.env.TRON_NETWORK || "").trim().toLowerCase() === definition.network;
    const profile = {
      ...existing,
      network: definition.network,
      displayName: existing.displayName || existing.label || definition.displayName,
      networkType: existing.networkType || existing.type || definition.networkType,
      enabled: envEnabled(definition.enabledEnv, false),
      // Chain identity must come from operator configuration. Never invent a
      // chain ID from a profile label or silently substitute a default.
      chainId: existing.chainId || process.env[definition.chainIdEnv] ||
        (legacyDefaultMatches ? process.env.TRON_CHAIN_ID : null) || null,
      rpcUrl: existing.rpcUrl || process.env[definition.rpcEnv] ||
        (legacyDefaultMatches ? process.env[definition.fallbackRpcEnv] : "") || "",
      apiUrl: existing.apiUrl || process.env[definition.apiEnv] ||
        (legacyDefaultMatches ? process.env.TRON_API_URL : "") || "",
      contractAddress: existing.contractAddress || process.env[definition.contractEnv] ||
        (legacyDefaultMatches ? process.env.TRON_CONTRACT_ADDRESS : "") || "",
      decimals: existing.decimals ?? process.env[definition.decimalsEnv] ??
        (legacyDefaultMatches ? process.env.TRON_TOKEN_DECIMALS : undefined),
      feeLimit: existing.feeLimit ?? process.env[definition.feeLimitEnv] ??
        (legacyDefaultMatches ? process.env.TRON_FEE_LIMIT : undefined),
      historyApiKeyEnv: existing.historyApiKeyEnv || definition.historyKeyEnv,
      historyApiKeyHeader: existing.historyApiKeyHeader || process.env[definition.historyHeaderEnv] || "",
      priceSource: existing.priceSource || process.env[definition.priceSourceEnv] ||
        (legacyDefaultMatches ? process.env.TRON_TOKEN_PRICE_SOURCE : "none"),
      priceUsd: existing.priceUsd ?? process.env[definition.priceUsdEnv] ??
        (legacyDefaultMatches ? process.env.TRON_TOKEN_PRICE_USD : null),
      priceNetwork: existing.priceNetwork || process.env[definition.priceNetworkEnv] ||
        (legacyDefaultMatches ? process.env.TRON_TOKEN_PRICE_NETWORK : "")
    };
    if (index >= 0) merged[index] = profile;
    else merged.push(profile);
  }
  return merged;
}

function getEnvironmentSelectedNetwork(profiles) {
  const enabled = profiles.filter(item => item.enabled !== false &&
    !["false", "0", "off", "no"].includes(String(item.enabled ?? "").trim().toLowerCase()));
  if (enabled.length !== 1) return "";
  return String(enabled[0].network || "").trim();
}

export function getNetworkConfig(networkOverride = null) {
  const configuredProfiles = getConfiguredNetworkProfiles();
  const togglesConfigured = ENV_NETWORK_PROFILES.some(item => process.env[item.enabledEnv] != null && String(process.env[item.enabledEnv]).trim() !== "");
  const automaticSelection = togglesConfigured ? getEnvironmentSelectedNetwork(configuredProfiles) : "";
  if (togglesConfigured && !automaticSelection) {
    throw new Error("Exactly one TRON network profile must be enabled with its TRON_NETWORK_*_ENABLED Render switch");
  }
  const selectedNetwork = String(networkOverride || (togglesConfigured ? automaticSelection : process.env.TRON_NETWORK) || "").trim();
  if (!selectedNetwork || !/^[a-zA-Z0-9_.-]{2,64}$/.test(selectedNetwork)) {
    throw new Error(togglesConfigured
      ? "Exactly one TRON network profile must be enabled with its TRON_NETWORK_*_ENABLED Render switch"
      : "TRON_NETWORK must identify the network selected in Render");
  }
  if (!envEnabled("TRON_NETWORK_ENABLED", false) || !envEnabledForNetwork("TRON_NETWORK_ENABLED", selectedNetwork, true)) {
    const error = new Error("The selected TRON network is disabled by Render settings (TRON_NETWORK_ENABLED)");
    error.status = 403;
    throw error;
  }
  let profile = null;
  const hasConfiguredProfiles = configuredProfiles.length > 0;
  if (hasConfiguredProfiles) {
    const names = new Set();
    for (const item of configuredProfiles) {
      const name = String(item?.network || "").trim();
      if (!item || typeof item !== "object" || Array.isArray(item) || !/^[a-zA-Z0-9_.-]{2,64}$/.test(name)) {
        throw new Error("Every TRON_NETWORKS_JSON or environment-managed profile requires a valid network name");
      }
      if (names.has(name)) throw new Error("Network configuration contains duplicate network names");
      names.add(name);
    }
    profile = configuredProfiles.find(item => String(item.network || "").trim() === selectedNetwork);
    if (!profile) throw new Error("TRON_NETWORK does not match any profile in TRON_NETWORKS_JSON or environment-managed profiles");
    if (profile.enabled === false || ["false", "0", "off", "no"].includes(String(profile.enabled).trim().toLowerCase())) {
      const error = new Error("The selected network profile is disabled by its Render environment switch or TRON_NETWORKS_JSON");
      error.status = 403;
      throw error;
    }
  }
  if (!hasConfiguredProfiles && selectedNetwork !== String(process.env.TRON_NETWORK || "").trim()) {
    const error = new Error("The requested network is not configured in TRON_NETWORKS_JSON");
    error.status = 403;
    throw error;
  }
  const networkKind = classifyNetworkProfile(profile, selectedNetwork);
  const networkGate = networkKind === "testnet" ? "TRON_TESTNET_ENABLED"
    : networkKind === "mainnet" ? "TRON_MAINNET_ENABLED" : null;
  if (networkGate && (!envEnabled(networkGate, false) || !envEnabledForNetwork(networkGate, selectedNetwork, true))) {
    const error = new Error(`The selected ${networkKind} network is disabled by Render settings (${networkGate})`);
    error.status = 403;
    throw error;
  }
  const networkName = selectedNetwork.toLowerCase();
  const swiftNodesRpcByProfile = networkName.includes("nile")
    ? process.env.SWIFTNODES_TRON_NILE_RPC_URL
    : networkName.includes("shasta")
      ? process.env.SWIFTNODES_TRON_SHASTA_RPC_URL
      : networkKind === "mainnet"
        ? process.env.SWIFTNODES_TRON_RPC_URL
        : "";
  const legacyDefaultMatches = selectedNetwork.toLowerCase() === String(process.env.TRON_NETWORK || "").trim().toLowerCase();
  const rpcValue = String(profile?.rpcUrl || swiftNodesRpcByProfile ||
    (legacyDefaultMatches ? (networkKind === "testnet" ? process.env.TRON_TESTNET_RPC_URL : process.env.TRON_RPC_URL) : "") || "").trim();
  if (!rpcValue) {
    const message = networkKind === "testnet"
      ? "The selected testnet requires its own profile rpcUrl or TRON_TESTNET_RPC_URL; do not use the mainnet RPC endpoint."
      : "The selected network requires rpcUrl in TRON_NETWORKS_JSON or a matching Render RPC environment variable (TRON_RPC_URL for mainnet/other networks; TRON_TESTNET_RPC_URL for testnets).";
    throw new Error(message);
  }
  let rpcUrl;
  try { rpcUrl = new URL(rpcValue); } catch { throw new Error("The selected network RPC endpoint must be a valid HTTPS URL"); }
  if (rpcUrl.protocol !== "https:") throw new Error("The selected network RPC endpoint must use HTTPS");
  if (rpcUrl.hostname.toLowerCase() === "public-api.birdeye.io" || rpcUrl.hostname.toLowerCase().endsWith(".birdeye.io")) {
    throw new Error("Birdeye is not a compatible TRON JSON-RPC endpoint. Configure SWIFTNODES_TRON_RPC_URL (mainnet), SWIFTNODES_TRON_NILE_RPC_URL (Nile), or a dedicated TRON RPC URL.");
  }
  const usesSwiftNodes = rpcUrl.hostname.toLowerCase() === "rpc.swiftnodes.io";
  if (usesSwiftNodes) {
    if (rpcUrl.search || rpcUrl.hash) {
      throw new Error("Do not put SwiftNodes credentials in the RPC URL. Use the clean endpoint URL and set SWIFTNODES_API_KEY in Render; the backend sends it in the x-api-key header.");
    }
    const expectedPath = networkName.includes("nile") ? "/rpc/tron-nile"
      : networkName.includes("shasta") ? "/rpc/tron-shasta"
      : networkKind === "mainnet" ? "/rpc/tron" : null;
    if (!expectedPath || rpcUrl.pathname.replace(/\/+$/, "") !== expectedPath) {
      throw new Error("The SwiftNodes TRON RPC path must match the selected profile: mainnet=/rpc/tron, Nile=/rpc/tron-nile, Shasta=/rpc/tron-shasta.");
    }
  }
  const chainId = String(profile?.chainId || (legacyDefaultMatches ? process.env.TRON_CHAIN_ID : "") || "").trim();
  if (!chainId) throw new Error("The selected network requires chainId in TRON_NETWORKS_JSON or TRON_CHAIN_ID in Render");
  const decimalsRaw = profile?.decimals ?? (legacyDefaultMatches ? process.env.TRON_TOKEN_DECIMALS : null);
  const decimals = decimalsRaw == null || String(decimalsRaw).trim() === "" ? null : Number(decimalsRaw);
  if (decimals !== null && (!Number.isInteger(decimals) || decimals < 0 || decimals > 30)) {
    throw new Error("TRON_TOKEN_DECIMALS must be an integer from 0 to 30");
  }
  const feeLimitRaw = profile?.feeLimit ?? (legacyDefaultMatches ? process.env.TRON_FEE_LIMIT : null);
  const feeLimit = feeLimitRaw == null || String(feeLimitRaw).trim() === "" ? null : Number(feeLimitRaw);
  if (feeLimit !== null && (!Number.isSafeInteger(feeLimit) || feeLimit <= 0)) {
    throw new Error("TRON_FEE_LIMIT must be a positive safe integer");
  }
  const apiValue = String(profile?.apiUrl || (legacyDefaultMatches ? process.env.TRON_API_URL : "") || "").trim();
  if (apiValue) {
    let apiUrl;
    try { apiUrl = new URL(apiValue); } catch { throw new Error("The selected network REST API endpoint must be a valid HTTPS URL"); }
    if (apiUrl.protocol !== "https:") throw new Error("The selected network REST API endpoint must use HTTPS");
  }
  const apiKeyEnv = String(profile?.apiKeyEnv || (legacyDefaultMatches ? process.env.TRON_API_KEY_ENV : "") || "").trim();
  if (apiKeyEnv && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(apiKeyEnv)) throw new Error("Network profile apiKeyEnv must be a valid Render environment-variable name");
  return {
    network: selectedNetwork, chainId,
    fullHost: stripTrailingSlashes(rpcUrl.toString()),
    apiUrl: stripTrailingSlashes(apiValue),
    contractAddress: String(profile?.contractAddress || (legacyDefaultMatches ? process.env.TRON_CONTRACT_ADDRESS : "") || "").trim(),
    decimals, feeLimit,
    providerApiKeyEnv: apiKeyEnv,
    providerApiKeyHeader: String(profile?.apiKeyHeader || (legacyDefaultMatches ? process.env.TRON_API_KEY_HEADER : "") || "").trim(),
    historyApiKeyEnv: String(profile?.historyApiKeyEnv || "").trim(),
    historyApiKeyHeader: String(profile?.historyApiKeyHeader || (legacyDefaultMatches ? process.env.TRON_HISTORY_API_KEY_HEADER : "") || "").trim(),
    useLegacyHistoryApiKey: legacyDefaultMatches,
    isTestnet: networkKind === "testnet",
    networkKind,
    usesSwiftNodes,
    priceSource: String(profile?.priceSource || (legacyDefaultMatches ? process.env.TRON_TOKEN_PRICE_SOURCE : "none") || "none").trim(),
    priceUsd: profile?.priceUsd ?? (legacyDefaultMatches ? process.env.TRON_TOKEN_PRICE_USD : null),
    priceEnabled: profile?.priceEnabled !== false && !["false","0","off","no"].includes(String(profile?.priceEnabled ?? "").trim().toLowerCase()),
    priceNetwork: String(profile?.priceNetwork || (legacyDefaultMatches ? process.env.TRON_TOKEN_PRICE_NETWORK : "") || "").trim(),
    allowedContractAddresses: Array.isArray(profile?.allowedContractAddresses) ? profile.allowedContractAddresses.map(x => String(x).trim()).filter(Boolean) : [],
    permissions: profile?.permissions && typeof profile.permissions === "object" && !Array.isArray(profile.permissions)
      ? profile.permissions : {}
  };
}

// Render flags are authoritative. JSON profile permissions are descriptive
// only and cannot grant a capability that Render has not enabled. A network-
// scoped variable (for example TRON_TRANSFER_ENABLED_NILE) overrides the
// generic variable for that network; otherwise the generic Render switch applies.
export function networkFeatureEnabled(name, networkOverride = null, fallback = false) {
  const config = getNetworkConfig(networkOverride);
  return envEnabledForNetwork(name, config.network, fallback);
}

export function networkMasterFeatureEnabled(name, networkOverride = null, fallback = false) {
  const config = getNetworkConfig(networkOverride);
  return envEnabled(name, fallback) && envEnabledForNetwork(name, config.network, true);
}

export function networkRestrictionEnabled(name, networkOverride = null) {
  const config = getNetworkConfig(networkOverride);
  return envEnabled(name, false) || envEnabledForNetwork(name, config.network, false);
}

export function getNetworkEnvValue(name, networkOverride = null, fallback = "") {
  const config = getNetworkConfig(networkOverride);
  const suffix = String(config.network || "").trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_");
  const scopedName = suffix ? `${name}_${suffix}` : "";
  if (scopedName && process.env[scopedName] != null && String(process.env[scopedName]).trim() !== "") {
    return process.env[scopedName];
  }
  return process.env[name] == null ? fallback : process.env[name];
}

export function getNetworkProfile(network) {
  const name = String(network || "").trim().toLowerCase();
  return getConfiguredNetworkProfiles().find(item =>
    String(item?.network || "").trim().toLowerCase() === name
  ) || null;
}

export function getAvailableNetworkProfiles() {
  const profiles = getConfiguredNetworkProfiles();
  const togglesConfigured = ENV_NETWORK_PROFILES.some(item => process.env[item.enabledEnv] != null && String(process.env[item.enabledEnv]).trim() !== "");
  if (!togglesConfigured && profiles.length === 0) {
    if (!process.env.TRON_NETWORK) return [];
    const network = String(process.env.TRON_NETWORK).trim();
    const kind = classifyNetworkProfile(null, network);
    const networkGate = kind === "testnet" ? "TRON_TESTNET_ENABLED"
      : kind === "mainnet" ? "TRON_MAINNET_ENABLED" : null;
    return [{
      network, displayName: network, networkType: kind,
      chainId: String(process.env.TRON_CHAIN_ID || "").trim() || null,
      selected: true,
      enabled: envEnabled("TRON_NETWORK_ENABLED", false) && envEnabledForNetwork("TRON_NETWORK_ENABLED", network, true) && (!networkGate || (envEnabled(networkGate, false) && envEnabledForNetwork(networkGate, network, true)))
    }];
  }
  const names = new Set();
  for (const item of profiles) {
    const name = String(item?.network || "").trim();
    if (!item || typeof item !== "object" || Array.isArray(item) || !/^[a-zA-Z0-9_.-]{2,64}$/.test(name)) {
      throw new Error("Every network profile requires a valid network name");
    }
    if (names.has(name)) throw new Error("Network configuration contains duplicate network names");
    names.add(name);
  }
  const selected = togglesConfigured ? getEnvironmentSelectedNetwork(profiles) : String(process.env.TRON_NETWORK || "").trim();
  return profiles.map(item => {
    const network = String(item.network || "");
    const kind = classifyNetworkProfile(item, network);
    const networkGate = kind === "testnet" ? "TRON_TESTNET_ENABLED"
      : kind === "mainnet" ? "TRON_MAINNET_ENABLED" : null;
    const profileEnabled = item.enabled !== false && !["false", "0", "off", "no"].includes(String(item.enabled).trim().toLowerCase());
    return {
      network,
      displayName: String(item.displayName || item.label || network).trim(),
      networkType: kind,
      chainId: item.chainId == null ? null : String(item.chainId),
      selected: network === selected,
      enabled: profileEnabled && envEnabled("TRON_NETWORK_ENABLED", false) && envEnabledForNetwork("TRON_NETWORK_ENABLED", network, true) && (!networkGate || (envEnabled(networkGate, false) && envEnabledForNetwork(networkGate, network, true)))
    };
  });
}

// Minimal standard TRC-20 ABI fallback for nodes that do not publish verified ABIs.
export const STANDARD_TRC20_ABI = [
  { constant: true, inputs: [{ name: 'owner', type: 'address' }], name: 'balanceOf', outputs: [{ name: '', type: 'uint256' }], payable: false, stateMutability: 'view', type: 'function' },
  { constant: true, inputs: [], name: 'decimals', outputs: [{ name: '', type: 'uint8' }], payable: false, stateMutability: 'view', type: 'function' },
  { constant: true, inputs: [], name: 'symbol', outputs: [{ name: '', type: 'string' }], payable: false, stateMutability: 'view', type: 'function' },
  { constant: true, inputs: [], name: 'name', outputs: [{ name: '', type: 'string' }], payable: false, stateMutability: 'view', type: 'function' },
  { constant: true, inputs: [{ name: 'owner', type: 'address' }, { name: 'spender', type: 'address' }], name: 'allowance', outputs: [{ name: '', type: 'uint256' }], payable: false, stateMutability: 'view', type: 'function' },
  { constant: false, inputs: [{ name: 'spender', type: 'address' }, { name: 'amount', type: 'uint256' }], name: 'approve', outputs: [{ name: '', type: 'bool' }], payable: false, stateMutability: 'nonpayable', type: 'function' },
  { constant: false, inputs: [{ name: 'to', type: 'address' }, { name: 'amount', type: 'uint256' }], name: 'transfer', outputs: [{ name: '', type: 'bool' }], payable: false, stateMutability: 'nonpayable', type: 'function' },
  { constant: false, inputs: [{ name: 'from', type: 'address' }, { name: 'to', type: 'address' }, { name: 'amount', type: 'uint256' }], name: 'transferFrom', outputs: [{ name: '', type: 'bool' }], payable: false, stateMutability: 'nonpayable', type: 'function' },
  { constant: true, inputs: [], name: 'totalSupply', outputs: [{ name: '', type: 'uint256' }], payable: false, stateMutability: 'view', type: 'function' }
];

export function getProviderHeaders(networkOverride = null, endpointOverride = null) {
  let config = null;
  try { config = getNetworkConfig(networkOverride); } catch {}
  const useLegacyCredentials = !endpointOverride || !config ? true : config.useLegacyHistoryApiKey;
  const endpoint = String(endpointOverride || config?.fullHost || "").trim();
  let endpointHost = "";
  try { endpointHost = new URL(endpoint).hostname.toLowerCase(); } catch {}
  if (endpointHost === "rpc.swiftnodes.io") {
    const key = String(process.env.SWIFTNODES_API_KEY || "").trim();
    if (!key) {
      const error = new Error("SWIFTNODES_API_KEY is missing in Render. Add the provider key before using the configured SwiftNodes TRON RPC endpoint.");
      error.status = 503;
      error.expose = true;
      throw error;
    }
    return { "x-api-key": key };
  }
  // Never forward the SwiftNodes credential to a separate history/indexer host.
  const configuredEnvName = config?.providerApiKeyEnv === "SWIFTNODES_API_KEY" ? "" : (config?.providerApiKeyEnv || "");
  const isHistoryEndpoint = Boolean(endpointOverride && config?.apiUrl && endpoint === config.apiUrl);
  const apiKey = String(
    (isHistoryEndpoint && config?.historyApiKeyEnv ? process.env[config.historyApiKeyEnv] : "") ||
    (isHistoryEndpoint && useLegacyCredentials ? process.env.TRON_HISTORY_API_KEY : "") ||
    (configuredEnvName ? process.env[configuredEnvName] : "") ||
    (useLegacyCredentials ? process.env.TRON_API_KEY : "") ||
    (useLegacyCredentials ? process.env["TRON-PRO-API-KEY"] : "") ||
    (useLegacyCredentials ? process.env.TRONGRID_API_KEY : "") ||
    ""
  ).trim();
  if (!apiKey) return {};
  const headerName = String(
    (isHistoryEndpoint ? config?.historyApiKeyHeader : "") ||
    (isHistoryEndpoint && useLegacyCredentials ? process.env.TRON_HISTORY_API_KEY_HEADER : "") ||
    config?.providerApiKeyHeader ||
    (useLegacyCredentials ? process.env.TRON_API_KEY_HEADER : "") ||
    "TRON-PRO-API-KEY"
  ).trim();
  if (!/^[A-Za-z0-9-]+$/.test(headerName)) throw new Error("TRON_API_KEY_HEADER must be a valid HTTP header name");
  if (endpointHost === "api.trongrid.io" && headerName.toUpperCase() !== "TRON-PRO-API-KEY") {
    const error = new Error("TRON Grid requires the header name TRON-PRO-API-KEY. Set TRON_HISTORY_API_KEY_HEADER (or TRON_HISTORY_API_KEY_HEADER_MAINNET) to that header name; keep the credential in TRON_HISTORY_API_KEY.");
    error.status = 503;
    error.expose = true;
    throw error;
  }
  return { [headerName]: apiKey };
}


/**
 * Convert upstream TRON provider failures into safe, actionable diagnostics.
 * Never return raw provider messages, URLs with query strings, or headers.
 */
export function getProviderFailureDiagnostic(error, endpoint, operation) {
  const chain = [];
  let current = error;
  for (let depth = 0; current && depth < 4; depth += 1) {
    chain.push(current);
    current = current.cause;
  }
  const status = chain.map(item =>
    Number(item?.response?.status || item?.status || item?.statusCode || item?.response?.statusCode || 0)
  ).find(value => Number.isInteger(value) && value >= 100 && value <= 599) || null;
  const code = chain.map(item => String(item?.code || item?.errno || "")).find(Boolean) || null;
  let providerHost = null;
  try { providerHost = new URL(String(endpoint || "")).hostname.toLowerCase(); } catch {}
  let category = "provider_error";
  let summary = "The configured TRON provider could not complete this read.";
  if (status === 401 || status === 403) {
    category = "provider_authentication";
    summary = "The provider rejected the configured credentials or access permissions.";
  } else if (status === 429) {
    category = "provider_rate_limited";
    summary = "The provider rate-limited this request. Respect Retry-After and reduce request frequency.";
  } else if (status === 408 || /TIMEOUT|ETIMEDOUT|ESOCKETTIMEDOUT/i.test(code || "")) {
    category = "provider_timeout";
    summary = "The provider did not respond before the request timed out.";
  } else if (status && status >= 500) {
    category = "provider_upstream_error";
    summary = "The provider returned an upstream server error.";
  } else if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|EHOSTUNREACH|EAI_AGAIN/i.test(code || "")) {
    category = "provider_network_error";
    summary = "The backend could not establish a connection to the configured provider.";
  } else if (status === 400 || status === 404) {
    category = "provider_request_or_endpoint";
    summary = "The provider rejected the request or the configured endpoint path is incorrect.";
  }
  const retryAfter = chain.map(item => item?.response?.headers?.["retry-after"] || item?.retryAfter).find(Boolean) || null;
  return {
    operation: String(operation || "read"),
    category,
    providerHost,
    upstreamStatus: status,
    providerCode: code,
    retryAfter: retryAfter == null ? null : String(retryAfter).slice(0, 80),
    summary
  };
}

export function getTronWeb(networkOverride = null) {
  const config = getNetworkConfig(networkOverride);
  return new TronWeb({ fullHost: config.fullHost, headers: getProviderHeaders(config.network, config.fullHost) });
}
export async function getTokenContract(addressOverride, networkOverride = null) {
  const config = getNetworkConfig(networkOverride);
  const contractAddress = String(addressOverride || config.contractAddress || "").trim();
  if (!contractAddress) {
    const error = new Error("No token contract is configured. Set TRON_CONTRACT_ADDRESS or add a token to TRON_TOKENS_JSON.");
    error.status = 503;
    throw error;
  }
  const tronWeb = getTronWeb(config.network);
  if (!tronWeb.isAddress(contractAddress)) {
    const error = new Error("Token contract address is invalid for the selected network.");
    error.status = 400;
    throw error;
  }
  const normalize = value => {
    try { return tronWeb.address.toHex(value).toLowerCase(); } catch { return String(value).trim().toLowerCase(); }
  };
  let configuredTokens = [];
  const tokensRaw = String(process.env.TRON_TOKENS_JSON || "").trim();
  if (tokensRaw) {
    try { configuredTokens = JSON.parse(tokensRaw); } catch {
      throw new Error("TRON_TOKENS_JSON must contain a valid JSON array");
    }
    if (!Array.isArray(configuredTokens)) throw new Error("TRON_TOKENS_JSON must contain a JSON array");
  }
  const registryAddresses = configuredTokens
    .filter(item => item && (!item.network || String(item.network) === config.network))
    .map(item => String(item.contractAddress || "").trim()).filter(Boolean);
  const allowed = String(getNetworkEnvValue("TRON_ALLOWED_CONTRACT_ADDRESSES", config.network, "") || "").split(",").map(x => x.trim()).filter(Boolean);
  const permitted = [config.contractAddress, ...config.allowedContractAddresses, ...registryAddresses, ...allowed].filter(Boolean).map(normalize);
  if (networkFeatureEnabled("TRON_CONTRACT_ALLOWLIST_ENABLED", config.network, true) && !permitted.includes(normalize(contractAddress))) {
    const error = new Error("Token contract is not permitted by the Render contract allowlist.");
    error.status = 403;
    throw error;
  }
  const registryToken = configuredTokens.find(item =>
    item && (!item.network || String(item.network) === config.network) &&
    item.contractAddress && normalize(item.contractAddress) === normalize(contractAddress)
  );
  // Always attach the selected network to registry entries. Without this,
  // market-price lookup could accidentally read the default TRON_NETWORK
  // settings when the user selected a different enabled profile in the app.
  const tokenConfig = registryToken ? {
    ...registryToken,
    network: config.network,
    priceSource: registryToken.priceSource ?? config.priceSource ?? "none",
    priceNetwork: registryToken.priceNetwork ?? config.priceNetwork ?? "",
    priceUsd: registryToken.priceUsd ?? config.priceUsd ?? null,
    priceEnabled: config.priceEnabled !== false && registryToken.priceEnabled !== false
  } : (normalize(config.contractAddress) === normalize(contractAddress) ? {
    network: config.network,
    contractAddress,
    decimals: config.decimals,
    priceSource: config.priceSource || "none",
    priceNetwork: config.priceNetwork,
    priceUsd: config.priceUsd ?? null,
    priceEnabled: config.priceEnabled,
    legacy: true
  } : null);
  try {
    let contract = null;
    try { contract = await tronWeb.contract().at(contractAddress); } catch { contract = null; }
    if (!contract || typeof contract.balanceOf !== "function" || typeof contract.allowance !== "function") {
      contract = await tronWeb.contract(STANDARD_TRC20_ABI, contractAddress);
    }
    if (!contract || typeof contract.balanceOf !== "function" || typeof contract.allowance !== "function") {
      throw new Error("Contract does not expose standard TRC-20 balanceOf and allowance methods");
    }
    return { tronWeb, config, contractAddress, contract, tokenConfig };
  } catch (cause) {
    const error = new Error("Unable to load a usable TRC-20 interface for this contract on the selected network. Verify that it is deployed and implements standard TRC-20 methods.");
    error.status = 502;
    error.cause = cause;
    throw error;
  }
}

/**
 * Classify a solidified TRON transaction receipt conservatively.
 * Missing/unknown receipt data is not proof of failure; keep it pending until
 * the node returns an explicit execution result.
 */
export function classifyConfirmedReceipt(receiptResult) {
  const result = String(receiptResult || "").trim().toUpperCase();
  if (result === "SUCCESS") return "confirmed";
  // A missing, transient, or unrecognized provider value is not proof of a
  // failed contract execution. Keep it pending until a known TRON result arrives.
  if (!result || result === "UNKNOWN" || result === "PENDING") return "pending";
  const failures = new Set([
    "REVERT", "BAD_JUMP_DESTINATION", "OUT_OF_MEMORY", "PRECOMPILED_CONTRACT",
    "STACK_TOO_SMALL", "STACK_TOO_LARGE", "ILLEGAL_OPERATION", "OUT_OF_ENERGY",
    "OUT_OF_TIME", "JVM_STACK_OVER_FLOW", "TRANSFER_FAILED",
    "CONTRACT_VALIDATE_ERROR", "CONTRACT_EXE_ERROR", "BANDWIDTH_ERROR",
    "DUP_TRANSACTION_ERROR", "TAPOS_ERROR", "TOO_BIG_TRANSACTION_ERROR",
    "TRANSACTION_EXPIRATION_ERROR", "SERVER_BUSY", "OTHER_ERROR", "FAILED"
  ]);
  return failures.has(result) ? "failed" : "pending";
}

async function readHistoryJson(response, source) {
  const contentType = response.headers.get("content-type") || "unknown content-type";
  const body = await response.text();

  if (!response.ok) {
    const error = new Error(`TRON ${source} history API returned HTTP ${response.status} (${contentType})`);
    // Preserve provider throttling so clients can back off instead of treating
    // HTTP 429 as an indistinguishable gateway failure.
    error.status = response.status === 429 ? 429 : 502;
    error.expose = true;
    if (response.status === 401 || response.status === 403) {
      error.message = `TRON ${source} history API rejected authentication (HTTP ${response.status}). Check TRON_API_URL, TRON_HISTORY_API_KEY, and TRON_HISTORY_API_KEY_HEADER in Render.`;
    }
    error.retryAfter = response.headers.get("retry-after") || null;
    throw error;
  }

  // Some misconfigured RPC URLs, gateways, and access-denied pages return HTML
  // with HTTP 200. Detect that explicitly instead of leaking a JSON SyntaxError.
  if (!contentType.toLowerCase().includes("json")) {
    const error = new Error(`TRON ${source} history API returned a non-JSON response (${contentType}). Check that TRON_API_URL points to the provider's REST API base URL, not its RPC/dashboard URL.`);
    error.status = 502;
    throw error;
  }

  try {
    return JSON.parse(body);
  } catch {
    const error = new Error(`TRON ${source} history API returned invalid JSON (HTTP ${response.status}). Check the configured TRON_API_URL/provider response.`);
    error.status = 502;
    throw error;
  }
}

export async function getAccountHistory(address, limit = 20, networkOverride = null) {
  const config = getNetworkConfig(networkOverride), tronWeb = getTronWeb(config.network);
  if (!tronWeb.isAddress(address)) {
    const error = new Error("Valid TRON address required");
    error.status = 400;
    throw error;
  }
  const safeLimit = Math.max(1, Math.min(Number(limit) || 20, 50));
  const headers = { Accept: "application/json", ...getProviderHeaders(config.network, config.apiUrl) };
  if (!config.apiUrl) {
    const error = new Error("TRON_API_URL must be configured in Render to enable transaction history");
    error.status = 503;
    throw error;
  }
  const baseWithNoSlash = stripTrailingSlashes(config.apiUrl);
  const base = baseWithNoSlash.toLowerCase().endsWith("/v1") ? baseWithNoSlash.slice(0, -3) : baseWithNoSlash;
  const addressPath = encodeURIComponent(address);
  const urls = [
    `${base}/v1/accounts/${addressPath}/transactions?limit=${safeLimit}&only_confirmed=true`,
    `${base}/v1/accounts/${addressPath}/transactions/trc20?limit=${safeLimit}&only_confirmed=true`
  ];
  const results = await Promise.allSettled(urls.map(async (url, index) => {
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
    return readHistoryJson(response, index === 0 ? "native" : "TRC-20");
  }));
  const warnings = [];
  const native = results[0].status === "fulfilled" ? results[0].value : null;
  const trc20 = results[1].status === "fulfilled" ? results[1].value : null;
  if (!native) warnings.push({ source: "native", message: results[0].reason?.message || "Native history is unavailable" });
  if (!trc20) warnings.push({ source: "trc20", message: results[1].reason?.message || "TRC-20 history is unavailable" });
  if (!native && !trc20) {
    const rateLimited = results
      .map(result => result.status === "rejected" ? result.reason : null)
      .find(reason => reason?.status === 429);
    const error = new Error(`Both TRON history endpoints failed. Check TRON_API_URL for the selected network. ${warnings.map(x => x.message).join("; ")}`);
    // Preserve provider throttling so the API client can back off instead of
    // turning an upstream 429 into a misleading gateway error.
    error.status = rateLimited ? 429 : 502;
    error.expose = true;
    error.retryAfter = rateLimited?.retryAfter || null;
    throw error;
  }
  return {
    transactions: Array.isArray(native?.data) ? native.data : [],
    tokenTransactions: Array.isArray(trc20?.data) ? trc20.data : [],
    warnings
  };
}


// Master write controls are operator-configured in Render. These gates only
// permit transaction construction; the wallet owner must still sign each spend.
export function assertNetworkWritesEnabled(action, networkOverride = null) {
  const config = getNetworkConfig(networkOverride);
  const testnetOnly = networkRestrictionEnabled("TRON_TESTNET_ONLY_WRITES", networkOverride);
  const mainnetOnly = networkRestrictionEnabled("TRON_MAINNET_ONLY_WRITES", networkOverride);
  if (testnetOnly && mainnetOnly) {
    const error = new Error("Conflicting Render write restrictions: only one of TRON_TESTNET_ONLY_WRITES and TRON_MAINNET_ONLY_WRITES may be enabled");
    error.status = 403;
    throw error;
  }
  if (testnetOnly && config.networkKind !== "testnet") {
    const error = new Error(`${action || "This"} write operation is restricted to testnet profiles by TRON_TESTNET_ONLY_WRITES`);
    error.status = 403;
    throw error;
  }
  if (mainnetOnly && config.networkKind !== "mainnet") {
    const error = new Error(`${action || "This"} write operation is restricted to mainnet profiles by TRON_MAINNET_ONLY_WRITES`);
    error.status = 403;
    throw error;
  }
  if (!networkMasterFeatureEnabled("TRON_WRITES_ENABLED", networkOverride, false)) {
    const error = new Error(`${action || "This"} write operation is disabled by Render settings (TRON_WRITES_ENABLED)`);
    error.status = 403;
    throw error;
  }
}

export function assertBalanceWriteEnabled(action, networkOverride = null) {
  const native = action === "trx-transfer";
  const flag = native ? "TRON_NATIVE_BALANCE_WRITE_ENABLED" : "TRON_BALANCE_WRITE_ENABLED";
  const enabled = networkOverride == null ? envEnabled(flag, false) : networkMasterFeatureEnabled(flag, networkOverride, false);
  if (!enabled) {
    const error = new Error(`${native ? "Native TRX" : "TRC-20 token"} balance-changing transactions are disabled by Render environment settings (${flag})`);
    error.status = 403;
    throw error;
  }
}

export function getTokenActionFeatureFlag(action) {
  return ({ transfer: "TRON_TRANSFER_ENABLED", "token-withdraw": "TRON_TOKEN_WITHDRAW_ENABLED", transferFrom: "TRON_TRANSFER_FROM_ENABLED", approve: "TRON_APPROVE_ENABLED", mint: "TRON_MINT_ENABLED", burn: "TRON_BURN_ENABLED" })[action] || null;
}

export async function buildUnsignedTokenTransaction({ action, contractAddress, signerAddress, ownerAddress, recipientAddress, spenderAddress, amountRaw, network }) {
  assertBalanceWriteEnabled(action, network);
  assertNetworkWritesEnabled(action, network);
  const enabledName = getTokenActionFeatureFlag(action);
  if (!enabledName || !networkFeatureEnabled(enabledName, network, false)) throw new Error(`${action} is disabled by Render environment settings`);
  const config = getNetworkConfig(network);
  if (config.feeLimit == null) {
    const error = new Error("TRON_FEE_LIMIT must be configured in Render or the selected network profile before preparing TRC-20 write transactions");
    error.status = 503;
    error.expose = true;
    throw error;
  }
  const { tronWeb, contractAddress: target } = await getTokenContract(contractAddress, network);
  const address = value => typeof value === "string" && tronWeb.isAddress(value);
  if (!address(signerAddress)) throw new Error("A valid connected wallet signer address is required");
  if (!/^\d+$/.test(String(amountRaw || "")) || (action !== "approve" && BigInt(amountRaw) <= 0n)) throw new Error("amountRaw must be a non-negative integer for approval, and positive for other actions");
  const amount = String(amountRaw);
  let selector, parameters;
  if (action === "transfer" || action === "token-withdraw") {
    if (!address(ownerAddress) || !address(recipientAddress) || signerAddress !== ownerAddress) throw new Error("The signer must match the token owner and a valid recipient is required");
    selector = "transfer(address,uint256)"; parameters = [{ type: "address", value: recipientAddress }, { type: "uint256", value: amount }];
  } else if (action === "approve") {
    if (!address(ownerAddress) || !address(spenderAddress) || signerAddress !== ownerAddress) throw new Error("The signer must match the token owner and a valid spender is required");
    selector = "approve(address,uint256)"; parameters = [{ type: "address", value: spenderAddress }, { type: "uint256", value: amount }];
  } else if (action === "transferFrom") {
    if (!address(ownerAddress) || !address(recipientAddress) || !address(spenderAddress) || signerAddress !== spenderAddress) throw new Error("The connected signer must be the approved spender");
    selector = "transferFrom(address,address,uint256)"; parameters = [{ type: "address", value: ownerAddress }, { type: "address", value: recipientAddress }, { type: "uint256", value: amount }];
  } else if (action === "mint") {
    if (!address(recipientAddress)) throw new Error("A valid mint recipient address is required");
    selector = String(getNetworkEnvValue("TRON_MINT_FUNCTION", network, "mint(address,uint256)")); parameters = [{ type: "address", value: recipientAddress }, { type: "uint256", value: amount }];
  } else if (action === "burn") {
    if (!address(ownerAddress) || signerAddress !== ownerAddress) throw new Error("The signer must match the token holder for burn");
    selector = String(getNetworkEnvValue("TRON_BURN_FUNCTION", network, "burn(uint256)")); parameters = [{ type: "uint256", value: amount }];
  } else throw new Error("Unsupported token transaction action");
  const built = await tronWeb.transactionBuilder.triggerSmartContract(target, selector,
    { feeLimit: config.feeLimit, callValue: 0, shouldPollResponse: false }, parameters, signerAddress);
  if (!built?.result?.result || !built.transaction) throw new Error("TRON node did not return an unsigned transaction");
  return { network: config.network, chainId: config.chainId, contractAddress: target, action, signerAddress, method: selector, transaction: built.transaction, signingRequired: true, broadcastByServer: false };
}
export function createTronLinkDeepLink(request) {
  return `tronlinkoutside://pull.activity?param=${encodeURIComponent(JSON.stringify(request))}`;
}
export function getWalletDappConfig(networkOverride = null) {
  const dappUrl = getNetworkEnvValue("TRON_DAPP_URL", networkOverride, ""), callbackUrl = getNetworkEnvValue("TRON_WALLET_CALLBACK_URL", networkOverride, "");
  if (!dappUrl || !/^https:\/\//i.test(dappUrl)) throw new Error("TRON_DAPP_URL must be a public HTTPS URL");
  if (!callbackUrl || !/^https:\/\//i.test(callbackUrl)) throw new Error("TRON_WALLET_CALLBACK_URL must be a public HTTPS URL");
  const config = getNetworkConfig(networkOverride);
  return { dappUrl, callbackUrl, chainId: config.chainId, network: config.network };
}

export async function buildUnsignedTrxTransfer({ signerAddress, recipientAddress, amountSun, network }) {
  assertBalanceWriteEnabled("trx-transfer", network);
  assertNetworkWritesEnabled("trx-transfer", network);
  if (!networkFeatureEnabled("TRON_TRX_TRANSFER_ENABLED", network, false)) throw new Error("TRX transfers are disabled by Render environment settings");
  const web = getTronWeb(network);
  if (!web.isAddress(signerAddress) || !web.isAddress(recipientAddress)) throw new Error("Valid sender and recipient TRON addresses are required");
  if (!/^\d+$/.test(String(amountSun || "")) || !Number.isSafeInteger(Number(amountSun)) || Number(amountSun) <= 0) throw new Error("amountSun must be a positive safe integer");
  const transaction = await web.transactionBuilder.sendTrx(recipientAddress, Number(amountSun), signerAddress);
  if (!transaction?.txID || !transaction?.raw_data_hex) throw new Error("TRON node did not return an unsigned TRX transaction");
  const config = getNetworkConfig(network);
  return { network: config.network, chainId: config.chainId, action: "trx-transfer", signerAddress, method: "TransferContract", transaction, signingRequired: true, broadcastByServer: false };
}

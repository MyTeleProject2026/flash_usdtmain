import TronWeb from "tronweb";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { createProviderReadCache } from "./providerReadCache.js";

const serviceDirectory = path.dirname(fileURLToPath(import.meta.url));
const tokenDevArtifactsDirectory = path.resolve(serviceDirectory, "../../../../token_dev/build/contracts");
function readTokenDevArtifact(name) {
  const artifactPath = path.join(tokenDevArtifactsDirectory, `${name}.json`);
  const artifact = JSON.parse(readFileSync(artifactPath, "utf8"));
  // Backend contract interaction needs the checked-in ABI, not deployment
  // bytecode. The token_dev bytecode artifacts may belong to an older build;
  // never make runtime ABI loading depend on bytecode being present or current.
  if (!artifact.contractName || !Array.isArray(artifact.abi)) {
    throw new Error(`Invalid existing token_dev ABI artifact: ${name}.json`);
  }
  return artifact;
}

// Use the checked-in build outputs as-is. This deliberately does not invoke
// TronBox, solc, migrations, or alter any file under token_dev.
export const TOKEN_DEV_COMPILED_ARTIFACTS = Object.freeze({
  FlashUSDT: readTokenDevArtifact("FlashUSDT"),
  TRC20: readTokenDevArtifact("TRC20"),
  ITRC20: readTokenDevArtifact("ITRC20"),
  TRC20Detailed: readTokenDevArtifact("TRC20Detailed")
});
export const FLASHUSDT_ARTIFACT_ABI = TOKEN_DEV_COMPILED_ARTIFACTS.FlashUSDT.abi;

// TRON feeLimit is measured in SUN. This is a maximum execution-fee cap (70 TRX),
// not a fee charged up front. Operators may override it with TRON_FEE_LIMIT.
export const DEFAULT_TRON_FEE_LIMIT_SUN = 70_000_000;

// Render environment variables are the only permission authority.
// Missing or malformed switches use explicit caller defaults. Security-sensitive
// transaction authorization remains enforced independently of optional feature flags.
export function envEnabled(name, fallback = false) {
  const value = process.env[name];
  if (value == null || String(value).trim() === "") return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (["true", "1", "on", "yes"].includes(normalized)) return true;
  if (["false", "0", "off", "no"].includes(normalized)) return false;
  return false;
}

function stripTrailingSlashes(value) {
  let result = String(value || "");
  while (result.endsWith("/")) result = result.slice(0, -1);
  return result;
}

// Render-controlled network profiles. TRON_NETWORKS_JSON enables multiple
// independently configured networks; legacy single-network variables remain supported.
function readNetworkProfiles() {
  const raw = String(process.env.TRON_NETWORKS_JSON || "").trim();
  if (!raw) return null;
  let profiles;
  try { profiles = JSON.parse(raw); } catch { throw new Error("TRON_NETWORKS_JSON must contain a valid JSON array"); }
  if (!Array.isArray(profiles) || profiles.length === 0) throw new Error("TRON_NETWORKS_JSON must contain a non-empty JSON array");
  const seen = new Set();
  for (const profile of profiles) {
    if (!profile || typeof profile !== "object" || Array.isArray(profile)) throw new Error("Each TRON_NETWORKS_JSON entry must be an object");
    const network = String(profile.network || "").trim();
    if (!/^[a-zA-Z0-9_.-]{2,64}$/.test(network)) throw new Error("Each profile must have a valid network label");
    if (seen.has(network.toLowerCase())) throw new Error("Duplicate TRON network profile: " + network);
    seen.add(network.toLowerCase());
  }
  return profiles;
}
function profileEnvName(network, name) {
  return "TRON_" + String(network).replace(/[^a-zA-Z0-9]/g, "_").toUpperCase() + "_" + String(name).replace(/^TRON_/, "");
}
function profileEnvValue(network, name) {
  const prefixed = process.env[profileEnvName(network, name)];
  if (prefixed != null && String(prefixed).trim() !== "") return prefixed;
  const suffixed = process.env[String(name) + "_" + String(network).replace(/[^a-zA-Z0-9]/g, "_").toUpperCase()];
  return suffixed != null && String(suffixed).trim() !== "" ? suffixed : null;
}
function profileValue(profile, network, name, property, fallback = "") {
  const specific = profileEnvValue(network, name);
  if (specific != null) return specific;
  if (profile[property] != null) return profile[property];
  return process.env[name] == null ? fallback : process.env[name];
}
export function normalizeTronRpcBaseUrl(value) {
  const url = value instanceof URL ? new URL(value.toString()) : new URL(String(value));
  const host = url.hostname.toLowerCase();
  const tronGridHosts = new Set(["api.trongrid.io", "nile.trongrid.io", "api.shasta.trongrid.io"]);
  // TronGrid node methods live at /wallet/* and /solidity/*, not /v1/wallet/*.
  // Operators sometimes paste the REST API's /v1 suffix into TRON_RPC_URL.
  if (tronGridHosts.has(host) && url.pathname.replace(/\/+$/, "").toLowerCase() === "/v1") {
    url.pathname = "/";
  }
  return stripTrailingSlashes(url.toString());
}
function buildNetworkConfig(profile, network) {
  const enabled = profile.enabled === true || String(profile.enabled).toLowerCase() === "true";
  if (!enabled) { const error = new Error('The TRON network profile "' + network + '" is disabled'); error.status = 403; throw error; }
  const rpcValue = String(profileValue(profile, network, "TRON_RPC_URL", "rpcUrl")).trim();
  if (!rpcValue) throw new Error('Set TRON_RPC_URL (rpcUrl) for the "' + network + '" profile');
  let rpcUrl;
  try { rpcUrl = new URL(rpcValue); } catch { throw new Error('The RPC URL for "' + network + '" must be valid HTTPS'); }
  if (rpcUrl.protocol !== "https:" || rpcUrl.search || rpcUrl.hash) throw new Error('The RPC URL for "' + network + '" must use HTTPS without query credentials');
  const chainId = String(profileValue(profile, network, "TRON_CHAIN_ID", "chainId")).trim();
  if (!chainId) throw new Error('Set TRON_CHAIN_ID (chainId) for the "' + network + '" profile');
  const apiUrl = String(profileValue(profile, network, "TRON_API_URL", "apiUrl")).trim();
  const historyApiUrl = String(profileValue(profile, network, "TRON_HISTORY_API_URL", "historyApiUrl", apiUrl)).trim();
  for (const [label, value] of [["REST API", apiUrl], ["history API", historyApiUrl]]) {
    if (!value) continue;
    let parsed;
    try { parsed = new URL(value); } catch { throw new Error('The ' + label + ' URL for "' + network + '" is invalid'); }
    if (parsed.protocol !== "https:" || parsed.search || parsed.hash) throw new Error((label === "history API" ? "Keep provider credentials out of TRON_HISTORY_API_URL or TRON_API_URL" : "Keep provider credentials out of TRON_API_URL") + ' for profile "' + network + '"');
  }
  const decimalsRaw = profileValue(profile, network, "TRON_TOKEN_DECIMALS", "decimals", null);
  const decimals = decimalsRaw == null || String(decimalsRaw).trim() === "" ? null : Number(decimalsRaw);
  if (decimals !== null && (!Number.isInteger(decimals) || decimals < 0 || decimals > 30)) throw new Error('Token decimals for "' + network + '" must be 0-30');
  const feeRaw = profileValue(profile, network, "TRON_FEE_LIMIT", "feeLimit", DEFAULT_TRON_FEE_LIMIT_SUN);
  const feeLimit = feeRaw == null || String(feeRaw).trim() === "" ? DEFAULT_TRON_FEE_LIMIT_SUN : Number(feeRaw);
  if (!Number.isSafeInteger(feeLimit) || feeLimit <= 0) throw new Error('TRON_FEE_LIMIT must be a positive safe integer for profile "' + network + '" ');
  return {
    network, chainId, fullHost: normalizeTronRpcBaseUrl(rpcUrl),
    apiUrl: stripTrailingSlashes(apiUrl), historyApiUrl: stripTrailingSlashes(historyApiUrl),
    contractAddress: String(profileValue(profile, network, "TRON_CONTRACT_ADDRESS", "contractAddress")).trim(),
    decimals, feeLimit, historyApiKeyEnv: "TRON_HISTORY_API_KEY",
    historyApiKeyHeader: String(profileValue(profile, network, "TRON_HISTORY_API_KEY_HEADER", "historyApiKeyHeader", "TRON-PRO-API-KEY")).trim(),
    useLegacyHistoryApiKey: true, networkKind: "configured",
    priceSource: String(profile.priceSource ?? process.env.TRON_TOKEN_PRICE_SOURCE ?? "none").trim(),
    priceUsd: profile.priceUsd ?? process.env.TRON_TOKEN_PRICE_USD ?? null,
    priceEnabled: profile.priceEnabled !== false && envEnabled("TRON_TOKEN_PRICE_ENABLED", true),
    priceNetwork: String(profile.priceNetwork ?? process.env.TRON_TOKEN_PRICE_NETWORK ?? "").trim(),
    allowedContractAddresses: Array.isArray(profile.allowedContractAddresses)
      ? profile.allowedContractAddresses.map(value => String(value).trim()).filter(Boolean)
      : String(profile.allowedContractAddresses ?? process.env.TRON_ALLOWED_CONTRACT_ADDRESSES ?? "").split(",").map(value => value.trim()).filter(Boolean),
    permissions: profile.permissions && typeof profile.permissions === "object" ? profile.permissions : {},
    displayName: String(profile.displayName || network), enabled: true
  };
}
export function getNetworkConfig(networkOverride = null) {
  const profiles = readNetworkProfiles();
  if (profiles) {
    const selected = String(networkOverride || process.env.TRON_NETWORK || "").trim();
    if (!selected) throw new Error("Set TRON_NETWORK or request a configured network profile");
    const profile = profiles.find(item => String(item.network).toLowerCase() === selected.toLowerCase());
    if (!profile) { const error = new Error('TRON network profile "' + selected + '" is not configured'); error.status = 404; throw error; }
    return buildNetworkConfig(profile, String(profile.network));
  }
  const selected = String(process.env.TRON_NETWORK || "").trim();
  if (!selected) throw new Error("Set TRON_NETWORK in Render");
  if (!/^[a-zA-Z0-9_.-]{2,64}$/.test(selected)) throw new Error("TRON_NETWORK must be a valid network label");
  if (!envEnabled("TRON_NETWORK_ENABLED", false)) { const error = new Error("The configured TRON network is disabled by TRON_NETWORK_ENABLED"); error.status = 403; throw error; }
  const legacy = {network:selected,enabled:true,chainId:process.env.TRON_CHAIN_ID,rpcUrl:process.env.TRON_RPC_URL,
    apiUrl:process.env.TRON_API_URL,historyApiUrl:process.env.TRON_HISTORY_API_URL,contractAddress:process.env.TRON_CONTRACT_ADDRESS,
    decimals:process.env.TRON_TOKEN_DECIMALS,feeLimit:process.env.TRON_FEE_LIMIT,
    allowedContractAddresses:process.env.TRON_ALLOWED_CONTRACT_ADDRESSES,priceSource:process.env.TRON_TOKEN_PRICE_SOURCE,
    priceUsd:process.env.TRON_TOKEN_PRICE_USD,priceNetwork:process.env.TRON_TOKEN_PRICE_NETWORK};
  return buildNetworkConfig(legacy, selected);
}
export function networkFeatureEnabled(name, networkOverride = null, fallback = true) {
  const config = getNetworkConfig(networkOverride);
  if (name === "TRON_NETWORK_ENABLED") return true;
  // Explicit Render environment switches are the permission source of truth.
  // A network-specific switch wins over a generic switch; profile JSON
  // permissions are fallbacks only when no matching Render switch is set.
  const specific = profileEnvValue(config.network, name);
  if (specific != null) return ["true","1","on","yes"].includes(String(specific).trim().toLowerCase());
  if (process.env[name] != null && String(process.env[name]).trim() !== "") return envEnabled(name, false);
  const configured = config.permissions?.[name];
  if (configured != null) return configured === true || String(configured).toLowerCase() === "true";
  return fallback;
}
export function networkMasterFeatureEnabled(name, networkOverride = null, fallback = false) {
  const config = getNetworkConfig(networkOverride);
  // This aggregate describes whether any transaction action is enabled.
  // Keep native TRX transfers in the overall write status; TRC-20 readiness
  // is reported separately by the capability endpoint.
  return [
    "TRON_TRANSFER_ENABLED",
    "TRON_TOKEN_WITHDRAW_ENABLED",
    "TRON_TRX_TRANSFER_ENABLED",
    "TRON_APPROVE_ENABLED",
    "TRON_TRANSFER_FROM_ENABLED",
    "TRON_MINT_ENABLED",
    "TRON_BURN_ENABLED"
  ].some(flag => networkFeatureEnabled(flag, config.network, false));
}
export function getNetworkProfile(network) {
  try {
    const active = getNetworkConfig(network);
    return {network:active.network,displayName:active.displayName||active.network,chainId:active.chainId,
      contractAddress:active.contractAddress,decimals:active.decimals,feeLimit:active.feeLimit,
      priceSource:active.priceSource,priceUsd:active.priceUsd,priceNetwork:active.priceNetwork,
      priceEnabled:active.priceEnabled,allowedContractAddresses:active.allowedContractAddresses};
  } catch { return null; }
}
export function getAvailableNetworkProfiles() {
  const profiles = readNetworkProfiles();
  if (profiles) {
    const selected = String(process.env.TRON_NETWORK || "").trim().toLowerCase();
    return profiles.map(profile => ({network:String(profile.network),displayName:String(profile.displayName||profile.network),
      networkType:"configured",chainId:profile.chainId||null,selected:String(profile.network).toLowerCase()===selected,
      enabled:profile.enabled===true||String(profile.enabled).toLowerCase()==="true",configurationError:null}));
  }
  let config;
  try { config = getNetworkConfig(); }
  catch (error) {
    const network = String(process.env.TRON_NETWORK || "tron").trim();
    return [{network,displayName:String(process.env.TRON_NETWORK_DISPLAY_NAME||network),networkType:"configured",
      chainId:String(process.env.TRON_CHAIN_ID||"").trim()||null,selected:true,
      enabled:envEnabled("TRON_NETWORK_ENABLED",false),configurationError:error.message}];
  }
  return [{network:config.network,displayName:String(process.env.TRON_NETWORK_DISPLAY_NAME||config.network),
    networkType:"configured",chainId:config.chainId,selected:true,enabled:true}];
}

export function getNetworkEnvValue(name, networkOverride = null, fallback = "") {
  const config = getNetworkConfig(networkOverride);
  const profile = readNetworkProfiles()?.find(item => String(item.network).toLowerCase() === config.network.toLowerCase());
  const property = name === "TRON_MINT_FUNCTION" ? "mintFunction" : name === "TRON_BURN_FUNCTION" ? "burnFunction" : null;
  if (property && profile?.[property] != null) return profile[property];
  const specific = profileEnvValue(config.network, name);
  if (specific != null) return specific;
  return process.env[name] == null ? fallback : process.env[name];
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
  { constant: true, inputs: [], name: 'totalSupply', outputs: [{ name: '', type: 'uint256' }], payable: false, stateMutability: 'view', type: 'function' },
  { constant: true, inputs: [], name: 'owner', outputs: [{ name: '', type: 'address' }], payable: false, stateMutability: 'view', type: 'function' },
  { constant: false, inputs: [{ name: 'account', type: 'address' }, { name: 'amount', type: 'uint256' }], name: 'mint', outputs: [], payable: false, stateMutability: 'nonpayable', type: 'function' },
  { constant: false, inputs: [{ name: 'amount', type: 'uint256' }], name: 'burn', outputs: [], payable: false, stateMutability: 'nonpayable', type: 'function' },
  { constant: false, inputs: [{ name: 'newOwner', type: 'address' }], name: 'transferOwnership', outputs: [], payable: false, stateMutability: 'nonpayable', type: 'function' }
];

function abiEntryKey(entry) {
  return `${entry.type || "function"}:${entry.name || ""}(${(entry.inputs || []).map(input => input.type).join(",")})`;
}

// Prefer the checked-in compiled contract ABIs, then fill any missing
// standard interface entries from the existing fallback. Duplicate signatures
// are removed so TronWeb receives one unambiguous interface.
export const TOKEN_DEV_TRC20_ABI = [...new Map([
  ...TOKEN_DEV_COMPILED_ARTIFACTS.FlashUSDT.abi,
  ...TOKEN_DEV_COMPILED_ARTIFACTS.TRC20.abi,
  ...TOKEN_DEV_COMPILED_ARTIFACTS.ITRC20.abi,
  ...TOKEN_DEV_COMPILED_ARTIFACTS.TRC20Detailed.abi,
  ...STANDARD_TRC20_ABI
].map(entry => [abiEntryKey(entry), entry])).values()];

// Contract details are taken from the existing token_dev Solidity source.
// These values describe the source interface only; the backend still reads
// name/symbol/decimals from the deployed contract before displaying a balance.
export const TOKEN_DEV_FLASHUSDT_SOURCE_PROFILE = Object.freeze({
  contractName: "FlashUSDT",
  name: "MTP Test Dollar",
  symbol: "TSTUSD",
  decimals: 6,
  requiredMethods: Object.freeze([
    "balanceOf(address)",
    "allowance(address,address)",
    "decimals()",
    "symbol()",
    "name()",
    "totalSupply()",
    "transfer(address,uint256)",
    "approve(address,uint256)",
    "transferFrom(address,address,uint256)",
    "mint(address,uint256)",
    "burn(uint256)",
    "owner()",
    "transferOwnership(address)"
  ])
});

// This ABI is built from the current FlashUSDT.sol interface, not from the
// checked-in FlashUSDT.json artifacts. The README documents that those
// artifacts embed an older Solidity source and must not be treated as current.
export const TOKEN_DEV_FLASHUSDT_SOURCE_ABI = Object.freeze([
  ...STANDARD_TRC20_ABI,
  { anonymous: false, inputs: [
    { indexed: true, name: "from", type: "address" },
    { indexed: true, name: "to", type: "address" },
    { indexed: false, name: "value", type: "uint256" }
  ], name: "Transfer", type: "event" },
  { anonymous: false, inputs: [
    { indexed: true, name: "tokenOwner", type: "address" },
    { indexed: true, name: "spender", type: "address" },
    { indexed: false, name: "value", type: "uint256" }
  ], name: "Approval", type: "event" },
  { anonymous: false, inputs: [
    { indexed: true, name: "previousOwner", type: "address" },
    { indexed: true, name: "newOwner", type: "address" }
  ], name: "OwnershipTransferred", type: "event" }
]);

export const TOKEN_DEV_FLASHUSDT_ABI_SIGNATURES = Object.freeze(
  [...new Set(TOKEN_DEV_FLASHUSDT_SOURCE_ABI
    .filter(entry => entry.type === "function")
    .map(entry => `${entry.name}(${(entry.inputs || []).map(input => input.type).join(",")})`))]
);

const tokenDevMissingMethods = TOKEN_DEV_FLASHUSDT_SOURCE_PROFILE.requiredMethods
  .filter(signature => !TOKEN_DEV_FLASHUSDT_ABI_SIGNATURES.includes(signature));
if (tokenDevMissingMethods.length) {
  throw new Error(`Existing token_dev ABI is missing FlashUSDT source methods: ${tokenDevMissingMethods.join(", ")}`);
}

export function getProviderHeaders(networkOverride = null, endpointOverride = null, credentialScope = "rpc") {
  let config = null;
  try { config = getNetworkConfig(networkOverride); } catch {}
  const endpoint = String(endpointOverride || config?.fullHost || "").trim();
  let endpointHost = "";
  try { endpointHost = new URL(endpoint).hostname.toLowerCase(); } catch {}
  const isHistory = credentialScope === "history";

  // Resolve network-specific Render credentials before generic credentials.
  // Legacy provider-specific names are deliberately not consulted.
  const network = config?.network || String(networkOverride || process.env.TRON_NETWORK || "");
  const rpcHost = (() => {
    try { return new URL(config?.fullHost || "").hostname.toLowerCase(); } catch { return ""; }
  })();
  const sameProvider = !isHistory || Boolean(rpcHost && endpointHost && rpcHost === endpointHost);
  // Accept the established generic TronGrid aliases used by existing
  // Render services, while always sending the credential under the configured
  // HTTP header name (default TRON-PRO-API-KEY). Header names are never treated
  // as credential values.
  const isTronGridHost = new Set(["api.trongrid.io", "nile.trongrid.io", "api.shasta.trongrid.io"]).has(endpointHost);
  const genericApiKey = String(
    profileEnvValue(network, "TRON_API_KEY") || process.env.TRON_API_KEY ||
    (isTronGridHost ? (process.env.TRONGRID_API_KEY || process.env["TRON-PRO-API-KEY"]) : "") || ""
  ).trim();
  const historyApiKey = String(
    profileEnvValue(network, "TRON_HISTORY_API_KEY") || process.env.TRON_HISTORY_API_KEY || ""
  ).trim();
  // Do not send an RPC provider's credential to a different history provider.
  // A separate history key is required when the history endpoint has another host.
  const apiKey = isHistory
    ? (historyApiKey || (sameProvider ? genericApiKey : ""))
    : genericApiKey;
  if (!apiKey) return {};

  // Render dashboard values are sometimes pasted with surrounding quotes or
  // the conventional trailing colon from an HTTP header example. Normalize
  // those harmless presentation characters, but never accept a value that
  // contains whitespace, a secret, or multiple header fields.
  const genericHeaderName = String(profileEnvValue(network, "TRON_API_KEY_HEADER") || process.env.TRON_API_KEY_HEADER || "").trim();
  const historyHeaderName = String(profileEnvValue(network, "TRON_HISTORY_API_KEY_HEADER") || process.env.TRON_HISTORY_API_KEY_HEADER || "").trim();
  const configuredHeaderName = isHistory
    ? (historyHeaderName || (sameProvider ? genericHeaderName : "") || config?.historyApiKeyHeader || "TRON-PRO-API-KEY")
    : (genericHeaderName || "TRON-PRO-API-KEY");
  // Accept common dashboard copy/paste forms without ever forwarding a
  // complete "Header: value" line as a field name. The credential itself must
  // still come from the dedicated API-key variable above.
  let normalizedHeaderName = configuredHeaderName.trim();
  // Strip a trailing colon before quote handling (for '"Header-Name":').
  if (normalizedHeaderName.endsWith(":")) normalizedHeaderName = normalizedHeaderName.slice(0, -1).trim();
  const hasMatchingQuotes = (normalizedHeaderName.startsWith('"') && normalizedHeaderName.endsWith('"')) ||
    (normalizedHeaderName.startsWith("'") && normalizedHeaderName.endsWith("'"));
  if (hasMatchingQuotes) normalizedHeaderName = normalizedHeaderName.slice(1, -1).trim();

  // Some operators paste "Header: value" or "Header=value" into the
  // header-name field. Keep only the valid field-name portion; never use the
  // pasted value as a credential.
  const pastedHeader = normalizedHeaderName.match(/^([!#$%&'*+.^_`|~0-9A-Za-z-]+)\s*[:=]\s*.+$/);
  if (pastedHeader) normalizedHeaderName = pastedHeader[1];
  if (normalizedHeaderName.endsWith(":")) normalizedHeaderName = normalizedHeaderName.slice(0, -1).trim();
  const headerName = normalizedHeaderName;
  // RFC 9110 token grammar for HTTP field names.
  if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(headerName)) {
    const error = new Error(isHistory
      ? "The configured TRON history API header name is invalid"
      : "TRON_API_KEY_HEADER must be a valid HTTP header name");
    error.status = 503;
    error.expose = true;
    throw error;
  }
  if ((endpointHost === "api.trongrid.io" || endpointHost === "nile.trongrid.io" ||
       endpointHost === "api.shasta.trongrid.io") && headerName.toUpperCase() !== "TRON-PRO-API-KEY") {
    const error = new Error("TronGrid requires the header name TRON-PRO-API-KEY. Configure the matching TRON API header variable in Render.");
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
  // TronWeb, Axios, and our own RPC/REST fallback wrappers do not all expose
  // upstream failures through Error.cause. Walk the known wrapper fields too,
  // while bounding depth and deduplicating references to avoid cycles.
  const chain = [];
  const queue = [{ value: error, depth: 0 }];
  const seen = new Set();
  while (queue.length && chain.length < 16) {
    const { value, depth } = queue.shift();
    if (!value || (typeof value !== "object" && typeof value !== "function") || seen.has(value) || depth > 5) continue;
    seen.add(value);
    chain.push(value);
    for (const key of ["cause", "rpcCause", "fallbackCause", "restCause", "originalError", "error", "responseError"]) {
      if (value[key]) queue.push({ value: value[key], depth: depth + 1 });
    }
  }
  const statuses = chain.map(item =>
    Number(item?.response?.status || item?.response?.statusCode || item?.status || item?.statusCode ||
      item?.response?.data?.statusCode || item?.response?.data?.status || 0)
  ).filter(value => Number.isInteger(value) && value >= 100 && value <= 599);
  // Prefer actionable client/provider throttling and method/auth errors over
  // a generic 5xx emitted by an outer fallback wrapper.
  const status = [401, 403, 429, 408, 405, 400, 404]
    .find(candidate => statuses.includes(candidate)) || statuses[0] || null;
  const code = chain.map(item => String(item?.code || item?.errno || item?.cause?.code || "")).find(Boolean) || null;
  const messages = chain.map(item => String(item?.message || "")).filter(Boolean).join(" ");
  let providerHost = null;
  try { providerHost = new URL(String(endpoint || "")).hostname.toLowerCase(); } catch {}
  let category = "provider_error";
  let summary = "The configured TRON provider could not complete this read. Check the provider endpoint, authentication header, and upstream response.";
  if (status === 401 || status === 403) {
    category = "provider_authentication";
    summary = "The provider rejected the configured credentials or access permissions. Verify the API key value and header name in Render.";
  } else if (status === 429) {
    category = "provider_rate_limited";
    summary = "The provider rate-limited this request. Respect Retry-After and reduce request frequency.";
  } else if (status === 408 || /TIMEOUT|ETIMEDOUT|ESOCKETTIMEDOUT/i.test(code || "") || /timed? ?out|timeout/i.test(messages)) {
    category = "provider_timeout";
    summary = "The provider did not respond before the request timed out.";
  } else if (status && status >= 500) {
    category = "provider_upstream_error";
    summary = "The provider returned an upstream server error.";
  } else if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|EHOSTUNREACH|EAI_AGAIN/i.test(code || "") || /fetch failed|network error|socket hang up/i.test(messages)) {
    category = "provider_network_error";
    summary = "The backend could not establish a connection to the configured provider.";
  } else if (status === 405) {
    category = "provider_method_not_allowed";
    summary = "The configured provider endpoint does not allow the HTTP method used by this TRON operation. Verify the RPC base URL and provider API compatibility.";
  } else if (status === 400 || status === 404) {
    category = "provider_request_or_endpoint";
    summary = "The provider rejected the request or the configured endpoint path is incorrect.";
  } else if (/invalid.*(api.?key|credential)|unauthorized|forbidden/i.test(messages)) {
    category = "provider_authentication";
    summary = "The provider rejected the configured credentials or access permissions. Verify the API key value and header name in Render.";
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

/**
 * Oracle observation reads use the separately configured REST API endpoint
 * when available. Some RPC gateways accept wallet queries but do not implement
 * /wallet/triggerconstantcontract, which TronWeb contract().call() requires.
 * This endpoint is read-only here; signing and broadcasting always use getTronWeb.
 */
export function getReadOnlyTronWebCandidates(networkOverride = null) {
  const config = getNetworkConfig(networkOverride);
  // Preserve the profile's configured endpoints first, then include legacy
  // provider URLs already present in Render. These aliases were historically
  // set by operators but were not included in Oracle's read failover chain.
  // They are read-only candidates; transaction signing/broadcast still uses
  // the active profile's configured TRON_RPC_URL only.
  const candidates = [
    { url: config.apiUrl, scope: "api", source: "TRON_API_URL" },
    { url: config.historyApiUrl, scope: "history", source: "TRON_HISTORY_API_URL" },
    { url: config.fullHost, scope: "rpc", source: "TRON_RPC_URL" },
    { url: process.env.TRON_JSON_RPC_URL, scope: "rpc", source: "TRON_JSON_RPC_URL" },
    { url: process.env.SWIFTNODES_TRON_RPC_URL, scope: "rpc", source: "SWIFTNODES_TRON_RPC_URL" }
  ];
  const seen = new Set();
  return candidates.flatMap(candidate => {
    const url = String(candidate.url || "").trim();
    if (!url) return [];
    let host;
    try { host = new URL(url).host.toLowerCase(); } catch { return []; }
    const key = url.replace(/\/+$/, "").toLowerCase() + ":" + candidate.scope;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{
      source: candidate.source,
      host,
      tronWeb: new TronWeb({
        fullHost: normalizeTronRpcBaseUrl(url),
        headers: getProviderHeaders(config.network, url, candidate.scope)
      })
    }];
  });
}

/**
 * Preserve the original single-provider API for existing callers. Oracle
 * collection uses the candidate list so an authenticated REST/history endpoint
 * can fail over to another already-configured read endpoint without changing
 * transaction signing or broadcasting.
 */
export function getReadOnlyTronWeb(networkOverride = null) {
  const candidates = getReadOnlyTronWebCandidates(networkOverride);
  if (!candidates.length) throw new Error("No configured TRON read provider is available");
  return candidates[0].tronWeb;
}
export async function getTokenContract(addressOverride, networkOverride = null, { enforceAllowlist = true } = {}) {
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
  const hasNetworkProfiles = Boolean(String(process.env.TRON_NETWORKS_JSON || "").trim());
  const registryAddresses = configuredTokens
    .filter(item => item && typeof item === "object" &&
      (!hasNetworkProfiles || !item.network || String(item.network).toLowerCase() === config.network.toLowerCase()))
    .map(item => String(item.contractAddress || "").trim()).filter(Boolean);
  const allowed = String(getNetworkEnvValue("TRON_ALLOWED_CONTRACT_ADDRESSES", config.network, "") || "").split(",").map(x => x.trim()).filter(Boolean);
  const permitted = [config.contractAddress, ...config.allowedContractAddresses, ...registryAddresses, ...allowed].filter(Boolean).map(normalize);
  if (enforceAllowlist && networkFeatureEnabled("TRON_CONTRACT_ALLOWLIST_ENABLED", config.network, false) && !permitted.includes(normalize(contractAddress))) {
    const error = new Error("Token contract is not permitted by the Render contract allowlist.");
    error.status = 403;
    throw error;
  }
  const registryToken = configuredTokens.find(item =>
    item && item.contractAddress &&
    (!hasNetworkProfiles || !item.network || String(item.network).toLowerCase() === config.network.toLowerCase()) &&
    normalize(item.contractAddress) === normalize(contractAddress)
  );
  const isPrimaryContract = Boolean(config.contractAddress && normalize(config.contractAddress) === normalize(contractAddress));
  // Always attach the selected network to registry entries. The deployment's
  // default price is inherited only by its primary contract, never by unrelated
  // contracts that happen to be listed in TRON_TOKENS_JSON.
  const tokenConfig = registryToken ? {
    ...registryToken,
    network: config.network,
    priceSource: registryToken.priceSource ?? (isPrimaryContract ? config.priceSource : "none"),
    priceNetwork: registryToken.priceNetwork ?? config.priceNetwork ?? "",
    priceUsd: registryToken.priceUsd ?? (isPrimaryContract ? config.priceUsd : null),
    priceEnabled: config.priceEnabled !== false && registryToken.priceEnabled !== false
  } : (isPrimaryContract ? {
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
    if (isPrimaryContract) {
      // The primary token uses the explicit ABI matching the current
      // token_dev/contracts/FlashUSDT.sol interface. Stale checked-in artifact
      // ABI/bytecode and provider-side verified ABI availability are not used.
      // This backend only interacts with the already deployed address.
      contract = await tronWeb.contract(TOKEN_DEV_FLASHUSDT_SOURCE_ABI, contractAddress);
    } else {
      // For unrelated custom tokens, prefer their provider-published ABI so
      // token-specific methods remain available; use the shared TRC-20 ABI as
      // a read/write fallback when the provider has no usable ABI.
      try { contract = await tronWeb.contract().at(contractAddress); } catch { contract = null; }
      if (!contract || typeof contract.balanceOf !== "function" || typeof contract.allowance !== "function") {
        contract = await tronWeb.contract(TOKEN_DEV_TRC20_ABI, contractAddress);
      }
    }
    if (!contract || typeof contract.balanceOf !== "function" || typeof contract.allowance !== "function") {
      throw new Error("Contract does not expose standard TRC-20 balanceOf and allowance methods");
    }
    // Reads may use a separate, explicitly configured REST-compatible node.
    // Never use this fallback for signing, broadcasting, or write operations.
    let readFallbackContract = null;
    if (config.apiUrl) {
      try {
        const rpcHost = new URL(config.fullHost).hostname.toLowerCase();
        const apiHost = new URL(config.apiUrl).hostname.toLowerCase();
        if (apiHost !== rpcHost) {
          const fallbackBase = normalizeTronRpcBaseUrl(config.apiUrl);
          const fallbackWeb = new TronWeb({
            fullHost: fallbackBase,
            headers: getProviderHeaders(config.network, fallbackBase, "api")
          });
          const fallbackAbi = isPrimaryContract ? TOKEN_DEV_FLASHUSDT_SOURCE_ABI : TOKEN_DEV_TRC20_ABI;
          readFallbackContract = await fallbackWeb.contract(fallbackAbi, contractAddress);
        }
      } catch (fallbackSetupError) {
        // Keep the primary provider usable; fallback failures surface only if needed.
        readFallbackContract = null;
      }
    }
    return { tronWeb, config, contractAddress, contract, tokenConfig, readFallbackContract };
  } catch (cause) {
    const error = new Error("Unable to load a usable TRC-20 interface for this contract on the selected network. Verify that the contract is deployed on the configured chain and implements standard TRC-20 methods.");
    error.status = 502;
    error.expose = true;
    error.cause = cause;
    error.providerDiagnostic = getProviderFailureDiagnostic(cause, config.fullHost, "trc20_contract_interface");
    throw error;
  }
}

/**
 * Classify a solidified TRON transaction receipt conservatively.
 * Missing/unknown receipt data is not proof of failure; keep it pending until
 * the node returns an explicit execution result.
 */
export async function verifyApprovalAllowance({ contract, ownerAddress, spenderAddress, expectedAllowanceRaw }) {
  if (!contract || typeof contract.allowance !== "function") {
    throw new Error("TRC-20 contract does not expose allowance(owner, spender)");
  }
  if (!/^\d+$/.test(String(expectedAllowanceRaw ?? ""))) {
    throw new Error("Prepared approval amount is missing or invalid");
  }
  const actual = await contract.allowance(ownerAddress, spenderAddress).call();
  const actualAllowanceRaw = BigInt(actual.toString()).toString();
  const expected = BigInt(String(expectedAllowanceRaw)).toString();
  return { verified: actualAllowanceRaw === expected, expectedAllowanceRaw: expected, actualAllowanceRaw };
}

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
    error.status = [401, 403, 429].includes(response.status) ? response.status : 502;
    error.upstreamStatus = response.status;
    error.expose = true;
    if (response.status === 401 || response.status === 403) {
      error.message = `TRON ${source} history API rejected authentication (HTTP ${response.status}). Check TRON_HISTORY_API_URL, TRON_HISTORY_API_KEY, and TRON_HISTORY_API_KEY_HEADER in Render.`;
    }
    error.retryAfter = response.headers.get("retry-after") || null;
    throw error;
  }

  // Some misconfigured RPC URLs, gateways, and access-denied pages return HTML
  // with HTTP 200. Detect that explicitly instead of leaking a JSON SyntaxError.
  if (!contentType.toLowerCase().includes("json")) {
    const error = new Error(`TRON ${source} history API returned a non-JSON response (${contentType}). Check that TRON_HISTORY_API_URL points to the provider's REST API base URL, not its RPC/dashboard URL.`);
    error.status = 502;
    throw error;
  }

  try {
    return JSON.parse(body);
  } catch {
    const error = new Error(`TRON ${source} history API returned invalid JSON (HTTP ${response.status}). Check the configured TRON_HISTORY_API_URL/provider response.`);
    error.status = 502;
    throw error;
  }
}


const accountTokenHoldingsCache = new Map();
const ACCOUNT_TOKEN_HOLDINGS_CACHE_TTL_MS = 20_000;
const ACCOUNT_TOKEN_HOLDINGS_CACHE_MAX_ENTRIES = 500;
const trc20MetadataProviderRead = createProviderReadCache({
  successTtlMs: 0, failureCooldownMs: 2_000, maxFailureCooldownMs: 30_000
});
const accountTokenHoldingsProviderRead = createProviderReadCache({
  successTtlMs: 0, failureCooldownMs: 2_000, maxFailureCooldownMs: 30_000
});

/**
 * Discover the TRC-20 contracts with non-zero balances for one account.
 * TronGrid's indexed account endpoint returns the current TRC-20 holdings
 * keyed by contract address, so no per-token Render registry is required.
 */
async function loadAccountTokenHoldings(address, networkOverride = null) {
  const config = getNetworkConfig(networkOverride);
  const tronWeb = getTronWeb(config.network);
  if (!tronWeb.isAddress(address)) {
    const error = new Error("Valid TRON address required");
    error.status = 400;
    throw error;
  }
  const providerBase = config.historyApiUrl || config.apiUrl;
  if (!providerBase) {
    const error = new Error("A TRONGrid-compatible REST account API URL is required for automatic TRC-20 holdings discovery");
    error.status = 503;
    throw error;
  }
  const headersFromProvider = getProviderHeaders(config.network, providerBase, "history");
  const headerName = Object.keys(headersFromProvider)[0] || "";
  const credentialFingerprint = headerName
    ? createHash("sha256").update(String(headersFromProvider[headerName])).digest("hex")
    : "anonymous";
  const normalizedAddress = address.toLowerCase();
  const cacheKey = JSON.stringify([
    config.network, providerBase.toLowerCase(), normalizedAddress,
    headerName.toLowerCase(), credentialFingerprint
  ]);
  const cached = accountTokenHoldingsCache.get(cacheKey);
  if (cached && Date.now() - cached.at < ACCOUNT_TOKEN_HOLDINGS_CACHE_TTL_MS) {
    return cached.value;
  }

  const base = stripTrailingSlashes(providerBase).replace(/\/v1$/i, "");
  const endpoint = `${base}/v1/accounts/${encodeURIComponent(address)}/trc20/balance`;
  const seen = new Set();
  const tokens = [];
  const seenFingerprints = new Set();
  let fingerprint = null;
  let pageCount = 0;
  do {
    if (pageCount >= 100) {
      const error = new Error("TRC-20 holdings discovery exceeded the safe pagination limit");
      error.status = 502;
      error.expose = true;
      throw error;
    }
    const url = new URL(endpoint);
    url.searchParams.set("limit", "200");
    if (fingerprint) {
      if (seenFingerprints.has(fingerprint)) {
        const error = new Error("TRC-20 holdings provider returned a repeated pagination cursor");
        error.status = 502;
        error.expose = true;
        throw error;
      }
      seenFingerprints.add(fingerprint);
      url.searchParams.set("fingerprint", fingerprint);
    }
    let payload;
    try {
      const response = await fetch(url.toString(), {
        headers: { Accept: "application/json", ...headersFromProvider },
        signal: AbortSignal.timeout(15000)
      });
      payload = await readHistoryJson(response, "TRC-20 account holdings");
    } catch (primaryError) {
      // Some TronGrid-compatible gateways implement GET /v1/accounts/{address}
      // but omit /trc20/balance. The account summary includes the same raw
      // TRC-20 contract-to-balance map, so use it only for 404/405 responses.
      if (![404, 405].includes(Number(primaryError.upstreamStatus))) throw primaryError;
      const accountUrl = `${base}/v1/accounts/${encodeURIComponent(address)}`;
      const accountResponse = await fetch(accountUrl, {
        headers: { Accept: "application/json", ...headersFromProvider },
        signal: AbortSignal.timeout(15000)
      });
      const accountPayload = await readHistoryJson(accountResponse, "TRC-20 account summary");
      const account = Array.isArray(accountPayload?.data) ? accountPayload.data[0] : null;
      if (!account || !Array.isArray(account.trc20)) throw primaryError;
      const rows = account.trc20;
      for (const row of rows) {
        if (!row || typeof row !== "object" || Array.isArray(row)) continue;
        for (const [contractAddress, rawBalance] of Object.entries(row)) {
          if (!tronWeb.isAddress(String(contractAddress))) continue;
          const raw = String(rawBalance ?? "").trim();
          if (!/^(?:0x[0-9a-f]+|[0-9]+)$/i.test(raw)) continue;
          const quantity = BigInt(raw);
          if (quantity <= 0n) continue;
          const normalizedContract = tronWeb.address.toHex(contractAddress).toLowerCase();
          if (seen.has(normalizedContract)) continue;
          seen.add(normalizedContract);
          tokens.push({ contractAddress: tronWeb.address.fromHex(normalizedContract), rawBalance: quantity.toString() });
        }
      }
      fingerprint = null;
      pageCount += 1;
      break;
    }
    const rows = Array.isArray(payload?.data) ? payload.data : [];
    for (const row of rows) {
      if (!row || typeof row !== "object" || Array.isArray(row)) continue;
      for (const [contractAddress, rawBalance] of Object.entries(row)) {
        if (!tronWeb.isAddress(String(contractAddress))) continue;
        let quantity;
        try {
          const raw = String(rawBalance ?? "").trim();
          if (!/^(?:0x[0-9a-f]+|[0-9]+)$/i.test(raw)) continue;
          quantity = BigInt(raw);
        } catch {
          continue;
        }
        if (quantity <= 0n) continue;
        const normalizedContract = tronWeb.address.toHex(contractAddress).toLowerCase();
        if (seen.has(normalizedContract)) continue;
        seen.add(normalizedContract);
        tokens.push({
          contractAddress: tronWeb.address.fromHex(normalizedContract),
          rawBalance: quantity.toString()
        });
      }
    }
    fingerprint = payload?.meta?.fingerprint ? String(payload.meta.fingerprint) : null;
    pageCount += 1;
  } while (fingerprint);

  const value = { tokens, providerHost: new URL(providerBase).hostname, pagesRead: pageCount };
  if (accountTokenHoldingsCache.size >= ACCOUNT_TOKEN_HOLDINGS_CACHE_MAX_ENTRIES) {
    const oldestKey = accountTokenHoldingsCache.keys().next().value;
    if (oldestKey) accountTokenHoldingsCache.delete(oldestKey);
  }
  accountTokenHoldingsCache.set(cacheKey, { at: Date.now(), value });
  return value;
}


/**
 * Coalesce concurrent holdings refreshes and cool down transient provider errors.
 * The existing 20-second map remains the successful-result cache.
 */
export async function getAccountTokenHoldings(address, networkOverride = null) {
  const config = getNetworkConfig(networkOverride);
  const tronWeb = getTronWeb(config.network);
  if (!tronWeb.isAddress(address)) {
    const error = new Error("Valid TRON address required");
    error.status = 400;
    throw error;
  }
  const providerBase = config.historyApiUrl || config.apiUrl;
  if (!providerBase) {
    const error = new Error("A TRONGrid-compatible REST account API URL is required for automatic TRC-20 holdings discovery");
    error.status = 503;
    throw error;
  }
  const headers = getProviderHeaders(config.network, providerBase, "history");
  const headerName = Object.keys(headers)[0] || "";
  const credentialFingerprint = headerName
    ? createHash("sha256").update(String(headers[headerName])).digest("hex")
    : "anonymous";
  const cacheKey = JSON.stringify([
    "trc20-holdings", config.network, providerBase.toLowerCase(),
    address.toLowerCase(), headerName.toLowerCase(), credentialFingerprint
  ]);
  return accountTokenHoldingsProviderRead(cacheKey, () => loadAccountTokenHoldings(address, networkOverride));
}

/**
 * Read verified TRC-20 metadata from TronGrid's indexed contract-info API.
 * This is a read-only fallback for periods when constant-call RPC is
 * unavailable. Requests are batched to the provider's documented limit.
 */
export async function getTrc20TokenInfo(contractAddresses, networkOverride = null) {
  const config = getNetworkConfig(networkOverride);
  const tronWeb = getTronWeb(config.network);
  const providerBase = config.historyApiUrl || config.apiUrl;
  if (!providerBase) throw new Error("A TronGrid-compatible REST API URL is required for token metadata fallback");
  const addresses = [...new Set((Array.isArray(contractAddresses) ? contractAddresses : [])
    .map(value => String(value || "").trim())
    .filter(value => tronWeb.isAddress(value)))];
  const result = new Map();
  const base = stripTrailingSlashes(providerBase).replace(/\/v1$/i, "");
  const providerHeaders = getProviderHeaders(config.network, providerBase, "history");
  const headers = { Accept: "application/json", ...providerHeaders };
  const headerName = Object.keys(providerHeaders)[0] || "";
  const credentialFingerprint = headerName
    ? createHash("sha256").update(String(providerHeaders[headerName])).digest("hex")
    : "anonymous";
  for (let offset = 0; offset < addresses.length; offset += 20) {
    const batch = addresses.slice(offset, offset + 20);
    const normalizedBatch = batch.map(address => tronWeb.address.toHex(address).toLowerCase()).sort();
    const cacheKey = JSON.stringify([
      "trc20-metadata", config.network, providerBase.toLowerCase(),
      normalizedBatch, headerName.toLowerCase(), credentialFingerprint
    ]);
    const payload = await trc20MetadataProviderRead(cacheKey, async () => {
      const url = new URL(`${base}/v1/trc20/info`);
      url.searchParams.set("contract_list", batch.join(","));
      const response = await fetch(url.toString(), {
        headers,
        signal: AbortSignal.timeout(15000)
      });
      return readHistoryJson(response, "TRC-20 token metadata");
    });
    for (const item of Array.isArray(payload?.data) ? payload.data : []) {
      const address = String(item?.contract_address || item?.contractAddress || "").trim();
      if (!tronWeb.isAddress(address)) continue;
      const decimals = Number(item?.decimals);
      if (!Number.isInteger(decimals) || decimals < 0 || decimals > 30) continue;
      result.set(tronWeb.address.toHex(address).toLowerCase(), {
        contractAddress: tronWeb.address.fromHex(tronWeb.address.toHex(address)),
        name: String(item?.name || "").trim(),
        symbol: String(item?.symbol || "").trim(),
        decimals
      });
    }
  }
  return result;
}

const historyCache = new Map();
const HISTORY_CACHE_TTL_MS = 20_000;
const HISTORY_CACHE_MAX_ENTRIES = 250;
const historyProviderRead = createProviderReadCache({
  successTtlMs: 0, failureCooldownMs: 2_000, maxFailureCooldownMs: 30_000
});


/**
 * Coalesce identical history reads and cool down transient provider failures.
 * Successful results remain in historyCache; partial results are not cached.
 */
export async function getAccountHistory(address, limit = 20, networkOverride = null) {
  const config = getNetworkConfig(networkOverride);
  const tronWeb = getTronWeb(config.network);
  if (!tronWeb.isAddress(address)) {
    const error = new Error("Valid TRON address required");
    error.status = 400;
    throw error;
  }
  if (!config.historyApiUrl) {
    const error = new Error("TRON_HISTORY_API_URL (or the legacy TRON_API_URL) must be configured in Render to enable transaction history");
    error.status = 503;
    throw error;
  }
  const endpoint = new URL(config.historyApiUrl);
  if (endpoint.hostname.toLowerCase() === "rpc.swiftnodes.io" &&
      /^\/rpc\/(?:tron|tron-evm)(?:\/|$)/i.test(endpoint.pathname)) {
    const error = new Error("SwiftNodes provides TRON RPC, not the TronGrid-compatible /v1 account-history API. Configure TRON_HISTORY_API_URL with a separate indexed TRON REST history provider.");
    error.status = 503;
    error.expose = true;
    throw error;
  }
  const safeLimit = Math.max(1, Math.min(Number(limit) || 20, 50));
  const headers = getProviderHeaders(config.network, config.historyApiUrl, "history");
  const headerName = Object.keys(headers)[0] || "";
  const credentialFingerprint = headerName
    ? createHash("sha256").update(String(headers[headerName])).digest("hex")
    : "anonymous";
  const cacheKey = JSON.stringify([
    "account-history", config.network, config.historyApiUrl.toLowerCase(),
    address.toLowerCase(), safeLimit, headerName.toLowerCase(), credentialFingerprint
  ]);
  return historyProviderRead(cacheKey, () => loadAccountHistory(address, limit, networkOverride));
}

async function loadAccountHistory(address, limit = 20, networkOverride = null) {
  const config = getNetworkConfig(networkOverride), tronWeb = getTronWeb(config.network);
  if (!tronWeb.isAddress(address)) {
    const error = new Error("Valid TRON address required");
    error.status = 400;
    throw error;
  }
  if (!config.historyApiUrl) {
    const error = new Error("TRON_HISTORY_API_URL (or the legacy TRON_API_URL) must be configured in Render to enable transaction history");
    error.status = 503;
    throw error;
  }
  let historyEndpoint;
  try { historyEndpoint = new URL(config.historyApiUrl); } catch {}
  if (historyEndpoint?.hostname.toLowerCase() === "rpc.swiftnodes.io" &&
      /^\/rpc\/(?:tron|tron-evm)(?:\/|$)/i.test(historyEndpoint.pathname)) {
    const error = new Error("SwiftNodes provides TRON RPC, not the TronGrid-compatible /v1 account-history API. Configure TRON_HISTORY_API_URL with a separate indexed TRON REST history provider.");
    error.status = 503;
    error.expose = true;
    throw error;
  }
  const safeLimit = Math.max(1, Math.min(Number(limit) || 20, 50));
  const historyHeaders = getProviderHeaders(config.network, config.historyApiUrl, "history");
  const historyHeaderName = Object.keys(historyHeaders)[0] || "";
  const historyCredentialFingerprint = historyHeaderName
    ? createHash("sha256").update(String(historyHeaders[historyHeaderName])).digest("hex")
    : "anonymous";
  const cacheKey = JSON.stringify([
    config.network,
    config.historyApiUrl.toLowerCase(),
    address.toLowerCase(),
    safeLimit,
    historyHeaderName.toLowerCase(),
    historyCredentialFingerprint
  ]);
  const cached = historyCache.get(cacheKey);
  if (cached && Date.now() - cached.at < HISTORY_CACHE_TTL_MS) return cached.value;
  const headers = { Accept: "application/json", ...historyHeaders };
  const baseWithNoSlash = stripTrailingSlashes(config.historyApiUrl);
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
    const failures = results.map(result => result.status === "rejected" ? result.reason : null).filter(Boolean);
    const rateLimited = failures.find(reason => Number(reason?.status) === 429);
    const authenticationFailure = failures.find(reason => [401, 403].includes(Number(reason?.status)));
    const error = new Error(`Both TRON history endpoints failed. Check TRON_HISTORY_API_URL for the selected network. ${warnings.map(x => x.message).join("; ")}`);
    // Preserve provider throttling so the API client can back off instead of
    // turning an upstream 429 into a misleading gateway error.
    error.status = rateLimited ? 429 : authenticationFailure ? authenticationFailure.status : 502;
    error.expose = true;
    error.retryAfter = rateLimited?.retryAfter || null;
    if (authenticationFailure) error.message = authenticationFailure.message;
    throw error;
  }
  const value = {
    transactions: Array.isArray(native?.data) ? native.data : [],
    tokenTransactions: Array.isArray(trc20?.data) ? trc20.data : [],
    warnings
  };
  if (historyCache.size >= HISTORY_CACHE_MAX_ENTRIES) {
    const oldestKey = historyCache.keys().next().value;
    if (oldestKey) historyCache.delete(oldestKey);
  }
  // Retry partial provider failures on the next refresh instead of caching an incomplete history result.
  if (native && trc20) historyCache.set(cacheKey, { at: Date.now(), value });
  return value;
}


// Master write controls are operator-configured in Render. These gates only
// permit transaction construction; the wallet owner must still sign each spend.
export function assertNetworkWritesEnabled(action, networkOverride = null) {
  const config = getNetworkConfig(networkOverride);
  const flag = getTokenActionFeatureFlag(action) || (action === "trx-transfer" ? "TRON_TRX_TRANSFER_ENABLED" : null);
  if (!flag || !networkFeatureEnabled(flag, config.network, false)) {
    const error = new Error(`${action || "This"} write operation is disabled for the ${config.network} profile. Enable its ${flag || "operation permission"} explicitly.`);
    error.status = 403;
    throw error;
  }
}

export function assertBalanceWriteEnabled(action, networkOverride = null) {
  // Validate that the selected network profile is usable. The operation-specific
  // permission is enforced by assertNetworkWritesEnabled; there is no global
  // TRON_WRITES_ENABLED gate. Legacy balance-write switches are ignored.
  getNetworkConfig(networkOverride);
}

export function getTokenActionFeatureFlag(action) {
  return ({ transfer: "TRON_TRANSFER_ENABLED", "token-withdraw": "TRON_TOKEN_WITHDRAW_ENABLED", transferFrom: "TRON_TRANSFER_FROM_ENABLED", approve: "TRON_APPROVE_ENABLED", mint: "TRON_MINT_ENABLED", burn: "TRON_BURN_ENABLED", vexaswap: "TRON_VEXASWAP_SWAP_ENABLED", "vexaswap-create-pool": "TRON_VEXASWAP_POOL_CREATE_ENABLED", "vexaswap-add-liquidity": "TRON_VEXASWAP_LIQUIDITY_ENABLED", "vexaswap-remove-liquidity": "TRON_VEXASWAP_LIQUIDITY_WITHDRAW_ENABLED" })[action] || null;
}

export function getTokenWriteReadiness({ writesEnabled, feeLimitConfigured, actionEnabled = true }) {
  if (!writesEnabled) {
    return { enabled: false, reason: "No token write operation is enabled for this network profile" };
  }
  if (!feeLimitConfigured) {
    return { enabled: false, reason: "TRON_FEE_LIMIT must be configured in Render before preparing TRC-20 write transactions" };
  }
  if (!actionEnabled) {
    return { enabled: false, reason: "This token action is disabled by its Render environment setting" };
  }
  return { enabled: true, reason: null };
}


export async function buildUnsignedTokenTransaction({ action, contractAddress, signerAddress, ownerAddress, recipientAddress, spenderAddress, amountRaw, network }) {
  // Transaction construction is available to the authenticated wallet owner.
  // The user must still sign the exact payload and the contract enforces its own rules.
  const config = getNetworkConfig(network);
  if (config.feeLimit == null) {
    const error = new Error("TRON_FEE_LIMIT must be configured in Render before preparing TRC-20 write transactions");
    error.status = 503;
    error.expose = true;
    throw error;
  }
  const { tronWeb, contractAddress: target } = await getTokenContract(contractAddress, network, { enforceAllowlist: false });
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
  // Native transfers are authorized by the registered wallet signature.
  const web = getTronWeb(network);
  if (!web.isAddress(signerAddress) || !web.isAddress(recipientAddress)) throw new Error("Valid sender and recipient TRON addresses are required");
  if (!/^\d+$/.test(String(amountSun || "")) || !Number.isSafeInteger(Number(amountSun)) || Number(amountSun) <= 0) throw new Error("amountSun must be a positive safe integer");
  const transaction = await web.transactionBuilder.sendTrx(recipientAddress, Number(amountSun), signerAddress);
  if (!transaction?.txID || !transaction?.raw_data_hex) throw new Error("TRON node did not return an unsigned TRX transaction");
  const config = getNetworkConfig(network);
  return { network: config.network, chainId: config.chainId, action: "trx-transfer", signerAddress, method: "TransferContract", transaction, signingRequired: true, broadcastByServer: false };
}

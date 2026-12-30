const EXPECTED_CHAIN_IDS = Object.freeze({
  mainnet: { hex: "0x2b6653dc", decimal: "728126428" },
  tron: { hex: "0x2b6653dc", decimal: "728126428" },
  "tron-mainnet": { hex: "0x2b6653dc", decimal: "728126428" },
  nile: { hex: "0xcd8690dc", decimal: "3448148188" },
  shasta: { hex: "0x94a9059e", decimal: "2494104990" }
});

function normalizeChainId(value) {
  const raw = String(value ?? "").trim().toLowerCase();
  if (!raw) return null;
  try {
    const numeric = BigInt(raw);
    if (numeric < 0n) return null;
    return "0x" + numeric.toString(16);
  } catch {
    return null;
  }
}

function resolveJsonRpcEndpoint({ rpcUrl, jsonRpcUrl }) {
  let endpoint;
  try {
    endpoint = new URL(String(jsonRpcUrl || rpcUrl || ""));
  } catch {
    throw new Error("A valid TRON JSON-RPC URL is required for chain identity verification");
  }
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
    throw new Error("TRON JSON-RPC URL must use HTTPS without embedded credentials, query strings, or fragments");
  }
  // Bare provider hosts use TronGrid-style /jsonrpc. A non-root path is
  // already the provider-specific RPC endpoint and must be preserved exactly.
  if (!jsonRpcUrl && (!endpoint.pathname || endpoint.pathname === "/")) {
    endpoint.pathname = "/jsonrpc";
  }
  return endpoint;
}

/**
 * Confirms the RPC endpoint is connected to the expected TRON network using
 * eth_chainId. A Render profile label alone is not proof of chain identity.
 */
export async function assertTronNetworkIdentity({
  network, configuredChainId, rpcUrl, jsonRpcUrl = null, headers = {}, fetchImpl = fetch
}) {
  const key = String(network || "").trim().toLowerCase();
  const expected = EXPECTED_CHAIN_IDS[key];
  if (!expected) throw new Error("Unsupported TRON network identity: " + key);
  const configured = normalizeChainId(configuredChainId);
  if (!configured) throw new Error("TRON_CHAIN_ID must be a valid hexadecimal or decimal chain ID");
  if (configured !== expected.hex) {
    throw new Error("Configured TRON_CHAIN_ID does not match the expected " + key + " chain ID");
  }
  const endpoint = resolveJsonRpcEndpoint({ rpcUrl, jsonRpcUrl });
  const response = await fetchImpl(endpoint, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json", ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", method: "eth_chainId", params: [], id: 1 }),
    signal: AbortSignal.timeout(10_000)
  });
  if (!response.ok) throw new Error("TRON RPC chain identity check returned HTTP " + response.status);
  const payload = await response.json();
  const actual = normalizeChainId(payload?.result);
  if (payload?.error || !actual) throw new Error("TRON RPC did not return a valid eth_chainId result");
  if (actual !== expected.hex) {
    throw new Error("TRON RPC chain mismatch: expected " + expected.hex + " for " + key + ", received " + actual);
  }
  return { network: key, chainId: expected.hex, endpoint: endpoint.origin, jsonRpcPath: endpoint.pathname };
}

export const TRON_CHAIN_IDS = EXPECTED_CHAIN_IDS;

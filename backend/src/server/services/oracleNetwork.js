export function isTronMainnetNetwork(value) {
  const normalized = String(value || "").trim().toLowerCase();
  return normalized === "mainnet" || normalized === "tron";
}

/**
 * Oracle requests use the canonical database key "mainnet". The UI may call
 * the same chain "tron"; accept either label only when the active Render
 * profile is also TRON Mainnet. Never reinterpret Nile or Shasta as Mainnet.
 */
export function normalizeOraclePublicationNetwork(requested, active) {
  return isTronMainnetNetwork(requested) && isTronMainnetNetwork(active)
    ? "mainnet"
    : null;
}

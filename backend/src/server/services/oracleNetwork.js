export function isTronMainnetNetwork(value) {
  const normalized = String(value || "").trim().toLowerCase();
  return normalized === "mainnet" || normalized === "tron";
}

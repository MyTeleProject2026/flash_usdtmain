const API_BASE = "https://open.sun.io";
const UINT256_MAX = (1n << 256n) - 1n;

function positiveRaw(value, field) {
  const raw = String(value ?? "");
  if (!/^[1-9][0-9]*$/.test(raw) || BigInt(raw) > UINT256_MAX) {
    throw new Error(`SUN.io quote returned an invalid ${field}`);
  }
  return raw;
}

export function validateUniversalRouterQuote(body, { fromToken, toToken, amountIn }) {
  if (!body || body.code !== 0 || !Array.isArray(body.data)) {
    throw new Error(body?.message || "SUN.io could not find a valid swap route");
  }
  const requestedIn = positiveRaw(amountIn, "input amount");
  const sameAddress = (a, b) => String(a || "").toLowerCase() === String(b || "").toLowerCase();
  const routes = body.data.filter(route => {
    if (!Array.isArray(route?.tokens) || route.tokens.length < 2) return false;
    if (!sameAddress(route.tokens[0], fromToken) || !sameAddress(route.tokens.at(-1), toToken)) return false;
    if (String(route.amountInRaw || "") !== requestedIn) return false;
    if (route.containsUnverifiedHook === true) return false;
    try {
      const output = positiveRaw(route.amountOutRaw, "output amount");
      const minimum = positiveRaw(route.amountOutMinimumRaw, "minimum output amount");
      return BigInt(minimum) <= BigInt(output);
    } catch {
      return false;
    }
  });
  if (!routes.length) {
    throw new Error("SUN.io returned no usable route for these exact token contracts and amount");
  }
  return routes.sort((a, b) => {
    const left = BigInt(a.amountOutRaw), right = BigInt(b.amountOutRaw);
    return left === right ? 0 : left > right ? -1 : 1;
  }).slice(0, 3);
}

export async function getUniversalRouterQuote({ fromToken, toToken, amountIn, slippageBips = 50, fetchImpl = fetch }) {
  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(String(fromToken)) ||
      !/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(String(toToken))) {
    throw new Error("Valid TRON token contract addresses are required for a swap quote");
  }
  positiveRaw(amountIn, "input amount");
  if (!Number.isInteger(slippageBips) || slippageBips < 1 || slippageBips > 500) {
    throw new Error("slippageBips must be an integer from 1 to 500");
  }
  const url = new URL("/apiv2/quote/swap/routerUniversal", API_BASE);
  url.searchParams.set("fromToken", fromToken);
  url.searchParams.set("toToken", toToken);
  url.searchParams.set("amountIn", String(amountIn));
  url.searchParams.set("slippageBips", String(slippageBips));
  url.searchParams.set("includeUnverifiedV4Hook", "false");
  url.searchParams.set("maxCost", "3");
  const response = await fetchImpl(url, {
    method: "GET",
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(12000)
  });
  if (!response.ok) {
    const error = new Error(`SUN.io quote service returned HTTP ${response.status}`);
    error.status = response.status === 429 ? 429 : 502;
    throw error;
  }
  const body = await response.json();
  return validateUniversalRouterQuote(body, { fromToken, toToken, amountIn });
}

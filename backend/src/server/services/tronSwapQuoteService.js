const UINT256_MAX = (1n << 256n) - 1n;

function positiveRaw(value, field) {
  const raw = String(value ?? "");
  if (!/^[1-9][0-9]*$/.test(raw) || BigInt(raw) > UINT256_MAX) {
    throw new Error(`SUN.io quote returned an invalid ${field}`);
  }
  return raw;
}

const sameAddress = (a, b) => String(a || "").toLowerCase() === String(b || "").toLowerCase();

export function validateUniversalRouterQuote(body, { fromToken, toToken, amountIn, slippageBips = 50 }) {
  if (!body || body.code !== 0 || !Array.isArray(body.data)) {
    throw new Error(body?.message || "SUN.io could not find a valid swap route");
  }
  const requestedIn = positiveRaw(amountIn, "input amount");
  const routes = body.data.filter(route => {
    if (!Array.isArray(route?.tokens) || route.tokens.length < 2 ||
        !Array.isArray(route?.poolVersions) || !route.poolVersions.length ||
        route.tokens.length !== route.poolVersions.length + 1 ||
        !Array.isArray(route?.poolFees) || route.poolFees.length < route.poolVersions.length ||
        !Array.isArray(route?.poolKeys) || route.poolKeys.length < route.poolVersions.length ||
        route.containsUnverifiedHook !== false) return false;
    if (!sameAddress(route.tokens[0], fromToken) || !sameAddress(route.tokens.at(-1), toToken)) return false;
    if (String(route.amountInRaw || "") !== requestedIn) return false;
    if (route.containsUnverifiedHook === true) return false;
    try {
      const output = positiveRaw(route.amountOutRaw, "output amount");
      const minimum = positiveRaw(route.amountOutMinimumRaw, "minimum output amount");
      const floor = BigInt(output) * BigInt(10000 - slippageBips) / 10000n;
      return BigInt(minimum) >= floor && BigInt(minimum) <= BigInt(output);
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

export async function getUniversalRouterQuote({ fromToken, toToken, amountIn, slippageBips = 50, fetchImpl = fetch, apiBaseUrl = process.env.TRON_SWAP_QUOTE_API_URL }) {
  positiveRaw(amountIn, "input amount");
  if (!Number.isInteger(slippageBips) || slippageBips < 1 || slippageBips > 500) {
    throw new Error("slippageBips must be an integer from 1 to 500");
  }
  if (!apiBaseUrl) { const error = new Error("TRON_SWAP_QUOTE_API_URL must be configured; no quote-provider fallback is used"); error.status = 503; throw error; }
  const base = new URL(apiBaseUrl);
  if (base.protocol !== "https:" || base.hostname !== "open.sun.io" || base.port || base.pathname !== "/" || base.username || base.password || base.search || base.hash) throw new Error("TRON_SWAP_QUOTE_API_URL must use the official HTTPS SUN.io endpoint https://open.sun.io");
  const url = new URL("/apiv2/quote/swap/routerUniversal", base);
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
  return validateUniversalRouterQuote(body, { fromToken, toToken, amountIn, slippageBips });
}

export async function buildUniversalRouterTransaction({ tronWeb, route, ownerAddress, routerAddress, feeLimit, now = Date.now() }) {
  if (!tronWeb?.isAddress?.(ownerAddress) || !tronWeb?.isAddress?.(routerAddress)) {
    throw new Error("Valid TRON owner and Universal Router addresses are required");
  }
  if (!Number.isSafeInteger(feeLimit) || feeLimit <= 0) throw new Error("A positive configured TRON fee limit is required");
  if (!route || !Array.isArray(route.tokens) || !Array.isArray(route.poolVersions) ||
      !Array.isArray(route.poolFees) || !Array.isArray(route.poolKeys)) {
    throw new Error("A complete validated SUN.io route is required to build a swap");
  }
  const { parseRouteAPIResponse, TradePlanner, Address } = await import("@sun-protocol/universal-router-sdk");
  const trade = parseRouteAPIResponse(route, false);
  if (trade.minimumAmountOut !== BigInt(route.amountOutMinimumRaw)) {
    throw new Error("SUN.io SDK minimum output does not match the validated quote");
  }
  trade.recipient = new Address(ownerAddress);
  const planner = new TradePlanner([trade]);
  planner.encode();
  if (typeof planner.commands !== "string" || !/^0x[0-9a-f]+$/i.test(planner.commands) ||
      !Array.isArray(planner.inputs) || !planner.inputs.length ||
      planner.inputs.some(input => typeof input !== "string" || !/^0x[0-9a-f]*$/i.test(input))) {
    throw new Error("SUN.io SDK returned invalid Universal Router command encoding");
  }
  const deadline = Math.floor(now / 1000) + 120;
  const built = await tronWeb.transactionBuilder.triggerSmartContract(
    routerAddress,
    "execute(bytes,bytes[],uint256)",
    { feeLimit, callValue: 0, shouldPollResponse: false },
    [
      { type: "bytes", value: planner.commands },
      { type: "bytes[]", value: planner.inputs },
      { type: "uint256", value: String(deadline) }
    ],
    ownerAddress
  );
  if (!built?.result?.result || !built.transaction?.txID || !built.transaction?.raw_data) {
    throw new Error("Configured TRON RPC did not build the unsigned Universal Router transaction");
  }
  const call = built.transaction.raw_data.contract?.[0]?.parameter?.value || {};
  const actualTarget = call.contract_address ? tronWeb.address.fromHex(call.contract_address) : "";
  if (actualTarget !== routerAddress) throw new Error("Unsigned swap transaction targets an unexpected contract");
  return { transaction: built.transaction, deadline, commands: planner.commands, inputs: planner.inputs };
}

export const SUN_TRON_MAINNET_UNIVERSAL_ROUTER = "TQqgNg13s2DjvXhW1ky4v6TsR8wZGvb7Y4";
export const SUN_TRON_MAINNET_PERMIT2 = "TTJxU3P8rHycAyFY4kVtGNfmnMH4ezcuM9";
export const SUN_TRON_MAINNET_USDT = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";

export function getNetTokenTransferReceived(logs, { tokenContractAddress, recipientAddress, tronWeb }) {
  const tokenHex = tronWeb.address.toHex(tokenContractAddress).toLowerCase().replace(/^41/, "");
  const recipientHex = tronWeb.address.toHex(recipientAddress).toLowerCase().replace(/^41/, "");
  const transferTopic = "ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
  let net = 0n;
  for (const log of Array.isArray(logs) ? logs : []) {
    const logAddress = String(log?.address || "").replace(/^0x/i, "").replace(/^41/i, "").toLowerCase();
    const topics = Array.isArray(log?.topics) ? log.topics.map(value => String(value).replace(/^0x/i, "").toLowerCase()) : [];
    if (logAddress !== tokenHex || topics[0] !== transferTopic || topics.length < 3) continue;
    const data = String(log?.data || "").replace(/^0x/i, "");
    if (!/^[0-9a-f]{64}$/i.test(data)) continue;
    const amount = BigInt("0x" + data);
    if (topics[2].slice(-40) === recipientHex) net += amount;
    if (topics[1].slice(-40) === recipientHex) net -= amount;
  }
  return net > 0n ? net : 0n;
}

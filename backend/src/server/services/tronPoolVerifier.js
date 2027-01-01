import { createHash } from "node:crypto";
import { getNetworkEnvValue } from "./tronService.js";
import { isTronMainnetNetwork } from "./oracleNetwork.js";

const USDT_MAINNET = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
const FACTORY_ABI = [{
  constant: true, inputs: [{ name: "tokenA", type: "address" }, { name: "tokenB", type: "address" }],
  name: "getPair", outputs: [{ name: "pair", type: "address" }],
  stateMutability: "view", type: "function"
}];
const PAIR_ABI = [
  { constant: true, inputs: [], name: "token0", outputs: [{ name: "", type: "address" }], stateMutability: "view", type: "function" },
  { constant: true, inputs: [], name: "token1", outputs: [{ name: "", type: "address" }], stateMutability: "view", type: "function" },
  { constant: true, inputs: [], name: "getReserves", outputs: [
    { name: "_reserve0", type: "uint112" }, { name: "_reserve1", type: "uint112" },
    { name: "_blockTimestampLast", type: "uint32" }
  ], stateMutability: "view", type: "function" }
];
const verificationCache = new Map();
const CACHE_TTL_MS = 10_000;
const CACHE_MAX_ENTRIES = 250;
const MAX_CANDIDATES = 20;
const MAX_FACTORIES = 5;
const ERC20_ABI = [{
  constant: true, inputs: [], name: "decimals", outputs: [{ name: "", type: "uint8" }],
  stateMutability: "view", type: "function"
}];

const asBigInt = value => {
  try {
    const parsed = BigInt(String(value));
    return parsed >= 0n ? parsed : null;
  } catch { return null; }
};
const addressKey = (web, value) => {
  try { return web.address.toHex(String(value)).toLowerCase(); }
  catch { return ""; }
};
const readReserve = (reserves, name, index) =>
  reserves?.[name] ?? reserves?.[index] ?? reserves?.[String(index)] ?? null;
const PRICE_SCALE = 10n ** 18n;
const parseDecimalScaled = (value, scale = PRICE_SCALE) => {
  const text = String(value ?? "").trim();
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) return null;
  const decimals = scale.toString().length - 1;
  if ((match[2] || "").length > decimals) return null;
  const fraction = (match[2] || "").padEnd(decimals, "0");
  try { return BigInt(match[1]) * scale + BigInt(fraction || "0"); }
  catch { return null; }
};
const formatScaled = (value, decimals = 18) => {
  const digits = value.toString().padStart(decimals + 1, "0");
  const whole = digits.slice(0, -decimals);
  const fraction = digits.slice(-decimals).replace(/0+$/, "");
  return fraction ? whole + "." + fraction : whole;
};
const formatDeviationPct = (a, b) => {
  const delta = a >= b ? a - b : b - a;
  // |a-b| / ((a+b)/2) * 100, rounded to four decimal places.
  const scaled = (delta * 2_000_000n + (a + b) / 2n) / (a + b);
  return formatScaled(scaled, 4);
};
const priceFromReserves = ({ reserveToken, reserveQuote, tokenDecimals, quoteDecimals }) => {
  if (reserveToken <= 0n || reserveQuote <= 0n) return null;
  const numerator = reserveQuote * (10n ** BigInt(tokenDecimals)) * PRICE_SCALE;
  const denominator = reserveToken * (10n ** BigInt(quoteDecimals));
  const value = numerator / denominator;
  return value > 0n ? value : null;
};
const withinDeviation = (a, b, maxPct) => {
  if (typeof a !== "bigint" || typeof b !== "bigint" || a <= 0n || b <= 0n ||
      !Number.isFinite(maxPct) || maxPct < 0) return false;
  const delta = a >= b ? a - b : b - a;
  const deviationBps = BigInt(Math.round(maxPct * 100));
  return delta * 20_000n <= (a + b) * deviationBps;
};

function parseFactories(raw, network, web) {
  let entries;
  try { entries = JSON.parse(String(raw || "[]")); }
  catch { throw new Error("TRON_DEX_FACTORY_ADDRESSES_JSON must contain a valid JSON array"); }
  if (!Array.isArray(entries)) throw new Error("TRON_DEX_FACTORY_ADDRESSES_JSON must contain a JSON array");
  const unique = new Map();
  for (const entry of entries) {
    if (!entry || typeof entry !== "object" ||
        !isTronMainnetNetwork(entry.network) || !isTronMainnetNetwork(network)) continue;
    const factoryAddress = String(entry.factoryAddress || "").trim();
    if (!web.isAddress(factoryAddress) || typeof entry.dexId !== "string" || !entry.dexId.trim()) continue;
    const key = addressKey(web, factoryAddress);
    if (!key || unique.has(key)) continue;
    unique.set(key, {
      network: String(entry.network), factoryAddress,
      dexId: String(entry.dexId).trim().toLowerCase()
    });
  }
  return [...unique.values()];
}

/**
 * Independently checks market-data pool candidates against configured on-chain
 * V2-compatible factories and pair contracts. Factory addresses are explicit
 * operator configuration; no aggregator-provided address is trusted by itself.
 */
export async function verifyUsdtPoolCandidatesOnChain({
  contractAddress, network, candidatePools = [], tronWeb = null,
  factoryConfigJson = null, maxPriceDeviationPct = 5, minimumUsdtReserve = "5000"
}) {
  const isMainnet = /mainnet/i.test(String(network)) || /^tron$/i.test(String(network));
  if (!isMainnet) return {
    supported: false, verified: false, oracleEligible: false, verifiedPoolCount: 0,
    reason: "Direct pool verification is currently configured for TRON Mainnet only", pools: []
  };
  if (!tronWeb?.contract || !tronWeb?.isAddress || !tronWeb?.address?.toHex) {
    throw new TypeError("A configured TronWeb instance is required for on-chain pool verification");
  }
  if (!tronWeb.isAddress(contractAddress)) throw new Error("Valid TRC-20 contract address required");
  const targetKey = addressKey(tronWeb, contractAddress);
  const usdtKey = addressKey(tronWeb, USDT_MAINNET);
  if (!targetKey || !usdtKey || targetKey === usdtKey) throw new Error("Invalid token or USDT contract address");

  const rawFactories = factoryConfigJson == null
    ? getNetworkEnvValue("TRON_DEX_FACTORY_ADDRESSES_JSON", network, "[]")
    : factoryConfigJson;
  const factories = parseFactories(rawFactories, network, tronWeb).slice(0, MAX_FACTORIES);
  const candidates = (Array.isArray(candidatePools) ? candidatePools : []).slice(0, MAX_CANDIDATES);
  const cacheKey = createHash("sha256").update(JSON.stringify({
    network: String(network).toLowerCase(), targetKey, factories,
    providerIdentity: tronWeb.fullNode?.host || tronWeb.fullHost || "default-provider",
    candidates: candidates.map(item => ({
      poolAddress: item?.poolAddress || null, dex: item?.dex || null,
      eligible: item?.eligible === true, sourceAgreement: item?.sourceAgreement === true,
      marketPriceUsdt: item?.marketPriceUsdt || null
    })),
    maxPriceDeviationPct, minimumUsdtReserve
  })).digest("hex");
  const cached = verificationCache.get(cacheKey);
  if (cached && Date.now() - cached.cachedAt < CACHE_TTL_MS) {
    return { ...structuredClone(cached.value), cache: { hit: true, ageMs: Date.now() - cached.cachedAt, ttlMs: CACHE_TTL_MS } };
  }
  if (cached) verificationCache.delete(cacheKey);
  if (!factories.length) return {
    supported: true, verified: false, oracleEligible: false, verifiedPoolCount: 0,
    reason: "No valid TRON Mainnet V2-compatible DEX factory is configured in TRON_DEX_FACTORY_ADDRESSES_JSON",
    pools: []
  };

  const tokenContract = await tronWeb.contract(ERC20_ABI, contractAddress);
  const usdtContract = await tronWeb.contract(ERC20_ABI, USDT_MAINNET);
  const [tokenDecimalsRaw, usdtDecimalsRaw] = await Promise.all([
    tokenContract.decimals().call({ from: USDT_MAINNET }), usdtContract.decimals().call({ from: USDT_MAINNET })
  ]);
  const tokenDecimals = Number(tokenDecimalsRaw);
  const usdtDecimals = Number(usdtDecimalsRaw);
  if (!Number.isInteger(tokenDecimals) || tokenDecimals < 0 || tokenDecimals > 30 ||
      !Number.isInteger(usdtDecimals) || usdtDecimals < 0 || usdtDecimals > 30) {
    throw new Error("On-chain token decimals are invalid");
  }

  const checks = [];
  let lastProviderError = null;
  for (let offset = 0; offset < candidates.length; offset += 2) {
    const batch = candidates.slice(offset, offset + 2);
    checks.push(...await Promise.all(batch.map(async candidate => {
    const candidateAddress = String(candidate?.poolAddress || "").trim();
    const candidateKey = addressKey(tronWeb, candidateAddress);
    const candidateDex = String(candidate?.dex || "").trim().toLowerCase();
    if (!candidateKey || candidate?.eligible !== true || !candidate?.marketPriceUsdt || !candidate?.sourceAgreement) {
      return { poolAddress: candidateAddress || null, verified: false, reason: "Candidate did not pass market-data eligibility or is missing a corroborated USDT quote and valid pair address" };
    }
    const expectedPrice = parseDecimalScaled(candidate.marketPriceUsdt);
    if (expectedPrice == null || expectedPrice <= 0n) {
      return { poolAddress: candidateAddress, verified: false, reason: "Candidate market price is invalid" };
    }

    for (const factoryConfig of factories) {
      if (factoryConfig.dexId && candidateDex && factoryConfig.dexId !== candidateDex) continue;
      try {
        // A configured address is not proof of a deployed factory. Verify code
        // before trusting its getPair response, and bind the result to this exact
        // factory address. Duplicate config entries are removed by parseFactories.
        const factoryCode = await tronWeb.trx.getContract(factoryConfig.factoryAddress);
        if (!factoryCode?.bytecode || /^0x?0*$/.test(String(factoryCode.bytecode))) continue;
        const factory = await tronWeb.contract(FACTORY_ABI, factoryConfig.factoryAddress);
        const factoryPair = await factory.getPair(contractAddress, USDT_MAINNET).call({ from: USDT_MAINNET });
        const returnedPairKey = addressKey(tronWeb, factoryPair);
        if (!returnedPairKey || /^(?:41)?0{40}$/.test(returnedPairKey.replace(/^0x/, ""))) continue;
        if (addressKey(tronWeb, factoryPair) !== candidateKey) continue;

        const pair = await tronWeb.contract(PAIR_ABI, candidateAddress);
        const [token0Raw, token1Raw, reservesRaw, code] = await Promise.all([
          pair.token0().call({ from: USDT_MAINNET }), pair.token1().call({ from: USDT_MAINNET }), pair.getReserves().call({ from: USDT_MAINNET }),
          tronWeb.trx.getContract(candidateAddress)
        ]);
        if (!code?.bytecode || /^0x?0*$/.test(String(code.bytecode))) {
          return { poolAddress: candidateAddress, factoryAddress: factoryConfig.factoryAddress, verified: false, reason: "Pair contract has no deployed bytecode" };
        }
        const token0 = addressKey(tronWeb, token0Raw);
        const token1 = addressKey(tronWeb, token1Raw);
        if (!((token0 === targetKey && token1 === usdtKey) || (token0 === usdtKey && token1 === targetKey))) {
          return { poolAddress: candidateAddress, factoryAddress: factoryConfig.factoryAddress, verified: false, reason: "Pair token addresses do not match the requested token and canonical TRON USDT" };
        }
        const reserve0 = asBigInt(readReserve(reservesRaw, "_reserve0", 0));
        const reserve1 = asBigInt(readReserve(reservesRaw, "_reserve1", 1));
        if (reserve0 == null || reserve1 == null || reserve0 === 0n || reserve1 === 0n) {
          return { poolAddress: candidateAddress, factoryAddress: factoryConfig.factoryAddress, verified: false, reason: "On-chain pair reserves are missing or zero" };
        }
        const tokenIs0 = token0 === targetKey;
        const reserveToken = tokenIs0 ? reserve0 : reserve1;
        const reserveUsdt = tokenIs0 ? reserve1 : reserve0;
        const minimumUsdtReserveScaled = parseDecimalScaled(minimumUsdtReserve);
        const reserveUsdtUnitsScaled = reserveUsdt * PRICE_SCALE / (10n ** BigInt(usdtDecimals));
        if (minimumUsdtReserveScaled == null || minimumUsdtReserveScaled < 0n ||
            reserveUsdtUnitsScaled < minimumUsdtReserveScaled) {
          return { poolAddress: candidateAddress, factoryAddress: factoryConfig.factoryAddress, verified: false, reason: "On-chain USDT-side reserve is below the configured minimum" };
        }
        const onChainPriceUsdt = priceFromReserves({ reserveToken, reserveQuote: reserveUsdt, tokenDecimals, quoteDecimals: usdtDecimals });
        const priceAgreement = withinDeviation(onChainPriceUsdt, expectedPrice, maxPriceDeviationPct);
        if (!priceAgreement) {
          return {
            poolAddress: candidateAddress, factoryAddress: factoryConfig.factoryAddress,
            verified: false, onChainPriceUsdt: onChainPriceUsdt == null ? null : formatScaled(onChainPriceUsdt),
            reserveUsdtRaw: reserveUsdt.toString(),
            reason: "On-chain reserve ratio disagrees with the independently corroborated market quote"
          };
        }
        const block = await tronWeb.trx.getCurrentBlock().catch(() => null);
        return {
          poolAddress: candidateAddress, factoryAddress: factoryConfig.factoryAddress,
          dex: factoryConfig.dexId, verified: true,
          token0: String(token0Raw), token1: String(token1Raw),
          reserve0Raw: reserve0.toString(), reserve1Raw: reserve1.toString(),
          reserveUsdtRaw: reserveUsdt.toString(), reserveUsdt: formatScaled(reserveUsdt, usdtDecimals),
          onChainPriceUsdt: formatScaled(onChainPriceUsdt),
          marketPriceUsdt: String(candidate.marketPriceUsdt),
          priceDeviationPct: formatDeviationPct(onChainPriceUsdt, expectedPrice),
          maxPriceDeviationPct, blockNumber: block?.block_header?.raw_data?.number ?? null,
          verifiedAt: new Date().toISOString()
        };
      } catch (error) {
        // Preserve provider failures so the collector can try another configured
        // read endpoint. A rejected RPC call is not evidence that a pool is valid.
        lastProviderError = error;
        continue;
      }
    }
    return { poolAddress: candidateAddress, verified: false, reason: "No configured factory returned this exact pair for the requested token and canonical USDT" };
    })));
  }
  const verified = checks.filter(item => item.verified);
  const providerStatus = Number(lastProviderError?.response?.status || lastProviderError?.status ||
    lastProviderError?.response?.statusCode || 0);
  if (!verified.length && [401, 403, 405, 408, 429, 500, 502, 503, 504].includes(providerStatus)) {
    const error = new Error("Configured TRON read provider rejected factory or pair verification (HTTP " + providerStatus + ")");
    error.status = providerStatus;
    throw error;
  }
  const result = {
    supported: true, verified: verified.length > 0, oracleEligible: false,
    verifiedPoolCount: verified.length, minimumUsdtReserve,
    maxPriceDeviationPct, verifiedAt: verified.length ? new Date().toISOString() : null,
    limits: { maxCandidates: MAX_CANDIDATES, maxFactories: MAX_FACTORIES, concurrentPoolChecks: 2 },
    truncatedCandidateCount: Math.max(0, (Array.isArray(candidatePools) ? candidatePools.length : 0) - candidates.length),
    reason: verified.length
      ? "Factory identity, pair token addresses, deployed bytecode, reserves and reserve-derived USDT price were checked against the configured TRON node. Protected oracle reporter controls are still required."
      : "No market-data candidate passed direct factory, pair, reserve and price verification",
    pools: checks, cache: { hit: false, ttlMs: CACHE_TTL_MS }
  };
  verificationCache.set(cacheKey, { cachedAt: Date.now(), value: structuredClone(result) });
  while (verificationCache.size > CACHE_MAX_ENTRIES) verificationCache.delete(verificationCache.keys().next().value);
  return result;
}

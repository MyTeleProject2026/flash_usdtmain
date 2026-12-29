import { createHash } from "node:crypto";
import { getNetworkEnvValue } from "./tronService.js";

const USDT_MAINNET = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
// Official current SunSwap V2 Mainnet factory from SUN.io's contract registry.
// Render's TRON_DEX_FACTORY_ADDRESSES_JSON overrides this built-in read-only
// verification target; the reporter still requires multiple verified factories.
const DEFAULT_FACTORY_CONFIG = JSON.stringify([
  { network: "mainnet", factoryAddress: "TKWJdrQkqHisa1X8HUdHEfREvTzw4pMAaY" },
  { network: "tron", factoryAddress: "TKWJdrQkqHisa1X8HUdHEfREvTzw4pMAaY" }
]);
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
const priceFromReserves = ({ reserveToken, reserveQuote, tokenDecimals, quoteDecimals }) => {
  if (reserveToken <= 0n || reserveQuote <= 0n) return null;
  const value = (Number(reserveQuote) / (10 ** quoteDecimals)) /
    (Number(reserveToken) / (10 ** tokenDecimals));
  return Number.isFinite(value) && value > 0 ? value : null;
};
const withinDeviation = (a, b, maxPct) =>
  Number.isFinite(a) && Number.isFinite(b) && a > 0 && b > 0 &&
  Math.abs(a - b) / ((a + b) / 2) * 100 <= maxPct;

function parseFactories(raw, network, web, profileNetwork = network) {
  let entries;
  try { entries = JSON.parse(String(raw || "[]")); }
  catch { throw new Error("TRON_DEX_FACTORY_ADDRESSES_JSON must contain a valid JSON array"); }
  if (!Array.isArray(entries)) throw new Error("TRON_DEX_FACTORY_ADDRESSES_JSON must contain a JSON array");
  return entries.filter(entry => entry && typeof entry === "object" &&
    [String(network).toLowerCase(), String(profileNetwork).toLowerCase()].includes(String(entry.network || "").toLowerCase()) &&
    web.isAddress(String(entry.factoryAddress || "")) &&
    (!entry.dexId || typeof entry.dexId === "string"))
    .map(entry => ({
      network: String(entry.network), factoryAddress: String(entry.factoryAddress).trim(),
      dexId: String(entry.dexId || "").trim().toLowerCase()
    }));
}

/**
 * Independently checks market-data pool candidates against configured on-chain
 * V2-compatible factories and pair contracts. Factory addresses are explicit
 * operator configuration; no aggregator-provided address is trusted by itself.
 */
export async function verifyUsdtPoolCandidatesOnChain({
  contractAddress, network, profileNetwork = network, candidatePools = [], tronWeb = null,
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
    ? getNetworkEnvValue("TRON_DEX_FACTORY_ADDRESSES_JSON", profileNetwork, DEFAULT_FACTORY_CONFIG)
    : factoryConfigJson;
  const factories = parseFactories(rawFactories, network, tronWeb, profileNetwork).slice(0, MAX_FACTORIES);
  const candidates = (Array.isArray(candidatePools) ? candidatePools : []).slice(0, MAX_CANDIDATES);
  const cacheKey = createHash("sha256").update(JSON.stringify({
    network: String(network).toLowerCase(), profileNetwork: String(profileNetwork).toLowerCase(), targetKey, factories,
    providerIdentity: tronWeb.fullNode?.host || tronWeb.fullHost || "default-provider",
    candidates: candidates.map(item => ({
      poolAddress: item?.poolAddress || null, dex: item?.dex || null,
      eligible: item?.eligible === true, sourceAgreement: item?.sourceAgreement === true,
      onChainQuoteOnly: item?.onChainQuoteOnly === true,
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
    tokenContract.decimals().call(), usdtContract.decimals().call()
  ]);
  const tokenDecimals = Number(tokenDecimalsRaw);
  const usdtDecimals = Number(usdtDecimalsRaw);
  if (!Number.isInteger(tokenDecimals) || tokenDecimals < 0 || tokenDecimals > 30 ||
      !Number.isInteger(usdtDecimals) || usdtDecimals < 0 || usdtDecimals > 30) {
    throw new Error("On-chain token decimals are invalid");
  }

  const checks = [];
  for (let offset = 0; offset < candidates.length; offset += 2) {
    const batch = candidates.slice(offset, offset + 2);
    checks.push(...await Promise.all(batch.map(async candidate => {
    const candidateAddress = String(candidate?.poolAddress || "").trim();
    const candidateKey = addressKey(tronWeb, candidateAddress);
    const candidateDex = String(candidate?.dex || "").trim().toLowerCase();
    const onChainQuoteOnly = candidate?.onChainQuoteOnly === true;
    if (!candidateKey || candidate?.eligible !== true ||
        (!onChainQuoteOnly && (!candidate?.marketPriceUsdt || !candidate?.sourceAgreement))) {
      return { poolAddress: candidateAddress || null, verified: false, reason: "Candidate did not pass market-data eligibility or lacks the required direct USDT quote and valid pair address" };
    }
    const expectedPrice = candidate?.marketPriceUsdt == null ? null : Number(candidate.marketPriceUsdt);
    if (!onChainQuoteOnly && (!Number.isFinite(expectedPrice) || expectedPrice <= 0)) {
      return { poolAddress: candidateAddress, verified: false, reason: "Candidate market price is invalid" };
    }

    for (const factoryConfig of factories) {
      if (factoryConfig.dexId && candidateDex && factoryConfig.dexId !== candidateDex) continue;
      try {
        const factory = await tronWeb.contract(FACTORY_ABI, factoryConfig.factoryAddress);
        const factoryPair = await factory.getPair(contractAddress, USDT_MAINNET).call();
        if (addressKey(tronWeb, factoryPair) !== candidateKey) continue;

        const pair = await tronWeb.contract(PAIR_ABI, candidateAddress);
        const [token0Raw, token1Raw, reservesRaw, code] = await Promise.all([
          pair.token0().call(), pair.token1().call(), pair.getReserves().call(),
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
        const reserveUsdtUnits = Number(reserveUsdt) / (10 ** usdtDecimals);
        if (!Number.isFinite(reserveUsdtUnits) || reserveUsdtUnits < Number(minimumUsdtReserve)) {
          return { poolAddress: candidateAddress, factoryAddress: factoryConfig.factoryAddress, verified: false, reason: "On-chain USDT-side reserve is below the configured minimum" };
        }
        const onChainPriceUsdt = priceFromReserves({ reserveToken, reserveQuote: reserveUsdt, tokenDecimals, quoteDecimals: usdtDecimals });
        const priceAgreement = expectedPrice == null
          ? null : withinDeviation(onChainPriceUsdt, expectedPrice, maxPriceDeviationPct);
        if (priceAgreement === false) {
          return {
            poolAddress: candidateAddress, factoryAddress: factoryConfig.factoryAddress,
            verified: false, onChainPriceUsdt: onChainPriceUsdt == null ? null : String(onChainPriceUsdt),
            reserveUsdtRaw: reserveUsdt.toString(),
            reason: "On-chain reserve ratio disagrees with the independently corroborated market quote"
          };
        }
        const block = await tronWeb.trx.getCurrentBlock().catch(() => null);
        return {
          poolAddress: candidateAddress, factoryAddress: factoryConfig.factoryAddress,
          dex: factoryConfig.dexId || candidateDex || null, verified: true,
          token0: String(token0Raw), token1: String(token1Raw),
          reserve0Raw: reserve0.toString(), reserve1Raw: reserve1.toString(),
          reserveUsdtRaw: reserveUsdt.toString(), reserveUsdt: String(reserveUsdtUnits),
          onChainPriceUsdt: String(onChainPriceUsdt),
          marketPriceUsdt: expectedPrice == null ? null : String(expectedPrice),
          priceDeviationPct: expectedPrice == null ? null : String(Math.abs(onChainPriceUsdt - expectedPrice) / ((onChainPriceUsdt + expectedPrice) / 2) * 100),
          onChainQuoteOnly,
          maxPriceDeviationPct, blockNumber: block?.block_header?.raw_data?.number ?? null,
          verifiedAt: new Date().toISOString()
        };
      } catch {
        // A failed factory/pair call is not evidence that the candidate is valid.
        continue;
      }
    }
    return { poolAddress: candidateAddress, verified: false, reason: "No configured factory returned this exact pair for the requested token and canonical USDT" };
    })));
  }
  const verified = checks.filter(item => item.verified);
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

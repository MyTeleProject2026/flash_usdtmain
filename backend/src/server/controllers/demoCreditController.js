import { randomUUID } from "node:crypto";
import asyncHandler from "express-async-handler";
import DemoCredit from "../models/DemoCredit.js";
import { envEnabled, getNetworkConfig } from "../services/tronService.js";

function getDemoConfig(networkOverride) {
  const config = getNetworkConfig(networkOverride);
  if (!config.isTestnet || !config.demoCreditsEnabled || !envEnabled("TRON_DEMO_CREDITS_ENABLED", false)) {
    const error = new Error("Demo credits are available only when the selected Render profile is explicitly enabled as a testnet sandbox.");
    error.status = 403;
    throw error;
  }
  if (!config.demoCreditAssets.length) {
    const error = new Error("Configure demoCreditAssets on the selected testnet profile before issuing demo credits.");
    error.status = 503;
    throw error;
  }
  return config;
}

export function parseDemoUnits(amount, decimals) {
  const value = String(amount ?? "").trim();
  if (!/^\\d+(?:\\.\\d+)?$/.test(value)) throw new Error("Enter a positive decimal amount.");
  const [whole, fraction = ""] = value.split(".");
  if (fraction.length > decimals) throw new Error(`Amount supports at most ${decimals} decimal places.`);
  const raw = BigInt(whole) * (10n ** BigInt(decimals)) + BigInt((fraction + "0".repeat(decimals)).slice(0, decimals) || "0");
  if (raw <= 0n) throw new Error("Demo credit amount must be greater than zero.");
  return raw.toString();
}

function formatDemoUnits(raw, decimals) {
  const value = BigInt(raw);
  const scale = 10n ** BigInt(decimals);
  const whole = value / scale;
  const fraction = (value % scale).toString().padStart(decimals, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

function formatUsd(amount, price) {
  if (price == null) return null;
  const [whole, fraction = ""] = String(price).split(".");
  const scale = 10n ** BigInt(fraction.length);
  const priceUnits = BigInt(whole) * scale + BigInt(fraction || "0");
  const amountParts = String(amount).split(".");
  const amountScale = 10n ** BigInt(amountParts[1]?.length || 0);
  const amountUnits = BigInt(amountParts[0]) * amountScale + BigInt(amountParts[1] || "0");
  const cents = (amountUnits * priceUnits * 100n + (amountScale * scale) / 2n) / (amountScale * scale);
  return "$" + (cents / 100n).toString() + "." + (cents % 100n).toString().padStart(2, "0");
}

const priceCache = new Map();
async function getDemoMarketPrice(priceId) {
  if (!priceId) return { priceUsd: null, source: null, updatedAt: null };
  const endpoint = String(process.env.TRON_DEMO_PRICE_API_URL || "").trim();
  if (!endpoint) return { priceUsd: null, source: null, updatedAt: null, unavailableReason: "Set TRON_DEMO_PRICE_API_URL in Render to enable live reference prices." };
  let url;
  try { url = new URL(endpoint); } catch { throw new Error("TRON_DEMO_PRICE_API_URL must be a valid HTTPS URL"); }
  if (url.protocol !== "https:") throw new Error("TRON_DEMO_PRICE_API_URL must use HTTPS");
  const cached = priceCache.get(priceId);
  if (cached && Date.now() - cached.cachedAt < 30000) return cached.value;
  const headers = { Accept: "application/json" };
  const key = String(process.env.TRON_DEMO_PRICE_API_KEY || "").trim();
  const header = String(process.env.TRON_DEMO_PRICE_API_KEY_HEADER || "x-cg-demo-api-key").trim();
  if (key) {
    if (!/^[A-Za-z0-9-]+$/.test(header)) throw new Error("TRON_DEMO_PRICE_API_KEY_HEADER is invalid");
    headers[header] = key;
  }
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(10000) });
  if (!response.ok) return { priceUsd: null, source: "coingecko", updatedAt: null, unavailableReason: `Market price provider returned HTTP ${response.status}.` };
  const payload = await response.json();
  const raw = payload?.[priceId]?.usd;
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) {
    return { priceUsd: null, source: "coingecko", updatedAt: null, unavailableReason: `No valid USD quote was returned for ${priceId}.` };
  }
  const value = { priceUsd: String(raw), source: "coingecko", updatedAt: new Date().toISOString() };
  priceCache.set(priceId, { cachedAt: Date.now(), value });
  return value;
}

async function buildBalance(userId, network, assetConfig, records) {
  const matching = records.filter(item => item.asset === assetConfig.symbol);
  const totalRaw = matching.reduce((sum, item) => sum + BigInt(item.amountRaw), 0n);
  const amount = formatDemoUnits(totalRaw.toString(), assetConfig.decimals);
  let price = { priceUsd: null, source: null, updatedAt: null };
  try { price = await getDemoMarketPrice(assetConfig.priceId); }
  catch (error) { price = { priceUsd: null, source: "coingecko", updatedAt: null, unavailableReason: error.message }; }
  return {
    asset: assetConfig.symbol,
    name: assetConfig.name || assetConfig.symbol,
    amount,
    rawAmount: totalRaw.toString(),
    decimals: assetConfig.decimals,
    marketPriceUsd: price.priceUsd,
    priceSource: price.source,
    priceUpdatedAt: price.updatedAt,
    priceUnavailableReason: price.unavailableReason || null,
    indicativeUsdValue: formatUsd(amount, price.priceUsd),
    spendable: false,
    onChain: false
  };
}

export const getDemoCredits = asyncHandler(async (req, res) => {
  const config = getDemoConfig(req.query.network);
  const records = await DemoCredit.find({ userId: req.user._id, network: config.network })
    .sort({ createdAt: -1 }).limit(500).lean();
  const balances = await Promise.all(config.demoCreditAssets.map(asset => buildBalance(req.user._id, config.network, asset, records)));
  res.json({
    network: config.network,
    environment: "testnet",
    accountType: "sandbox",
    warning: "Demo credits are simulated application ledger entries. They are not blockchain tokens, deposits, redeemable USDT, or spendable funds.",
    balances,
    entries: records.slice(0, 100).map(item => ({
      id: String(item._id), asset: item.asset,
      amount: formatDemoUnits(item.amountRaw, item.decimals),
      label: item.label, createdAt: item.createdAt
    }))
  });
});

export const createDemoCredit = asyncHandler(async (req, res) => {
  const config = getDemoConfig(req.body?.network);
  const asset = config.demoCreditAssets.find(item => item.symbol === String(req.body?.asset || "").trim());
  if (!asset) return res.status(400).json({ message: "The requested demo asset is not configured for this testnet profile." });
  if (!Number.isInteger(asset.decimals) || asset.decimals < 0 || asset.decimals > 30) {
    return res.status(500).json({ message: "The configured demo asset has invalid decimals." });
  }
  const amountRaw = parseDemoUnits(req.body?.amount, asset.decimals);
  const maxGrant = String(asset.maxGrant || "").trim();
  if (!maxGrant) return res.status(503).json({ message: `Configure maxGrant for ${asset.symbol} in the testnet profile.` });
  const maxRaw = parseDemoUnits(maxGrant, asset.decimals);
  if (BigInt(amountRaw) > BigInt(maxRaw)) return res.status(400).json({ message: `A single demo grant cannot exceed ${maxGrant} ${asset.symbol}.` });
  const idempotencyKey = String(req.get("Idempotency-Key") || req.body?.idempotencyKey || randomUUID()).trim();
  if (!/^[A-Za-z0-9_.:-]{8,128}$/.test(idempotencyKey)) return res.status(400).json({ message: "Idempotency-Key must contain 8 to 128 safe characters." });
  const label = String(req.body?.label || "Sandbox demo credit").trim().slice(0, 80) || "Sandbox demo credit";
  let entry;
  try {
    entry = await DemoCredit.create({
      userId: req.user._id, network: config.network, asset: asset.symbol,
      amountRaw, decimals: asset.decimals, idempotencyKey, label
    });
  } catch (error) {
    if (error?.code !== 11000) throw error;
    entry = await DemoCredit.findOne({ userId: req.user._id, network: config.network, asset: asset.symbol, idempotencyKey }).lean();
    if (!entry) throw error;
    return res.status(200).json({ created: false, idempotentReplay: true, asset: entry.asset, amount: formatDemoUnits(entry.amountRaw, entry.decimals), spendable: false, onChain: false });
  }
  res.status(201).json({
    created: true, idempotentReplay: false, network: config.network,
    asset: entry.asset, amount: formatDemoUnits(entry.amountRaw, entry.decimals),
    spendable: false, onChain: false,
    warning: "This is a simulated testnet demo credit. It does not mint or transfer a blockchain token."
  });
});

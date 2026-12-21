import asyncHandler from "express-async-handler";
import User from "../models/User.js";
import { getNetworkConfig, getTokenContract, getTronWeb, getAccountHistory, buildUnsignedTokenTransaction } from "../services/tronService.js";

const validAddress = (web, address) => typeof address === "string" && web.isAddress(address);
const formatUnits = (raw, decimals) => {
  const value = BigInt(raw.toString());
  const base = 10n ** BigInt(decimals);
  const whole = value / base;
  const fraction = (value % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
};

export const getNetwork = asyncHandler(async (_req, res) => {
  const c = getNetworkConfig();
  res.json({ network: c.network, contractAddress: c.contractAddress || null });
});

export const getBalance = asyncHandler(async (req, res) => {
  const address = String(req.query.address || "");
  const { tronWeb, config, contract, contractAddress } = await getTokenContract(req.query.contractAddress);
  if (!validAddress(tronWeb, address)) return res.status(400).json({ message: "Valid TRON address required" });
  const [raw, decimalsValue, symbolValue, nameValue] = await Promise.all([
    contract.balanceOf(address).call(),
    contract.decimals().call().catch(() => config.decimals),
    contract.symbol().call().catch(() => "UNKNOWN"),
    contract.name().call().catch(() => "Unknown token"),
  ]);
  const decimals = Number(decimalsValue);
  res.json({ address, network: config.network, contractAddress, name: nameValue, symbol: symbolValue, decimals, rawBalance: raw.toString(), balance: formatUnits(raw, decimals) });
});

export const getAllowance = asyncHandler(async (req, res) => {
  const { owner, spender } = req.query;
  const { tronWeb, config, contract, contractAddress } = await getTokenContract(req.query.contractAddress);
  if (!validAddress(tronWeb, owner) || !validAddress(tronWeb, spender)) return res.status(400).json({ message: "Valid owner and spender addresses required" });
  const [raw, decimalsValue] = await Promise.all([contract.allowance(owner, spender).call(), contract.decimals().call().catch(() => config.decimals)]);
  const decimals = Number(decimalsValue);
  res.json({ network: config.network, contractAddress, rawAllowance: raw.toString(), allowance: formatUnits(raw, decimals), decimals });
});

export const getNativeBalance = asyncHandler(async (req, res) => {
  const web = getTronWeb();
  const address = String(req.query.address || "");
  if (!validAddress(web, address)) return res.status(400).json({ message: "Valid TRON address required" });
  const [sun, resources] = await Promise.all([web.trx.getBalance(address), web.trx.getAccountResources(address)]);
  res.json({
    network: getNetworkConfig().network, address, trxSun: String(sun), trx: (Number(sun) / 1e6).toFixed(6),
    bandwidth: { freeNetUsed: resources.freeNetUsed || 0, freeNetLimit: resources.freeNetLimit || 0, netUsed: resources.NetUsed || 0, netLimit: resources.NetLimit || 0 },
    energy: { energyUsed: resources.EnergyUsed || 0, energyLimit: resources.EnergyLimit || 0 },
  });
});

export const getHistory = asyncHandler(async (req, res) => {
  const address = String(req.query.address || "");
  const limit = Number(req.query.limit || 20);
  const data = await getAccountHistory(address, limit);
  res.json({ network: getNetworkConfig().network, address, ...data });
});

export const prepareTransaction = asyncHandler(async (req, res) => {
  const result = await buildUnsignedTokenTransaction({ ...req.body, action: req.params.action });
  res.status(200).json(result);
});

export const verifyTransaction = asyncHandler(async (req, res) => {
  const txID = String(req.params.txID || "");
  if (!/^[0-9a-fA-F]{64}$/.test(txID)) return res.status(400).json({ message: "Invalid transaction ID" });
  const c = getNetworkConfig(), web = getTronWeb();
  const [tx, info] = await Promise.all([web.trx.getTransaction(txID), web.trx.getTransactionInfo(txID)]);
  if (!tx?.txID || !info?.id) return res.status(404).json({ status: "not_found", txID });
  const result = info.receipt?.result || info.result || "PENDING";
  const confirmed = result === "SUCCESS";
  if (confirmed) await User.updateOne({ _id: req.user._id }, { $addToSet: { transactions: { txID, network: c.network, contractAddress: tx.raw_data?.contract?.[0]?.parameter?.value?.contract_address || "unknown", status: "confirmed", timestamp: info.blockTimeStamp ? new Date(info.blockTimeStamp) : new Date() } } });
  res.json({ txID, network: c.network, blockNumber: info.blockNumber ?? null, status: confirmed ? "confirmed" : result === "PENDING" ? "pending" : "failed", confirmed });
});

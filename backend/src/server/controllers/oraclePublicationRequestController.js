import asyncHandler from "express-async-handler";
import OraclePublicationRequest from "../models/OraclePublicationRequest.js";
import { getNetworkConfig, getTronWeb } from "../services/tronService.js";

const CANONICAL_TRON_USDT = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
const ERC20_METADATA_ABI = [
  { constant: true, inputs: [], name: "decimals", outputs: [{ name: "", type: "uint8" }], stateMutability: "view", type: "function" },
  { constant: true, inputs: [], name: "symbol", outputs: [{ name: "", type: "string" }], stateMutability: "view", type: "function" },
  { constant: true, inputs: [], name: "name", outputs: [{ name: "", type: "string" }], stateMutability: "view", type: "function" }
];

const normalizeAddress = (web, address) => web.address.toHex(address).toLowerCase();

/**
 * Any authenticated account can request verification for a deployed Mainnet
 * TRC-20. A request is not a price assertion and cannot write to the Oracle.
 * The observation/reporter pipeline remains responsible for market validation.
 */
export const requestOraclePublication = asyncHandler(async (req, res) => {
  const network = String(req.body?.network || "mainnet").trim().toLowerCase();
  const tokenAddress = String(req.body?.tokenAddress || "").trim();
  if (network !== "mainnet") {
    return res.status(400).json({ message: "Verified Vexa Oracle publication requests are currently supported on TRON Mainnet only" });
  }
  const config = getNetworkConfig(network);
  const web = getTronWeb(network);
  if (!web.isAddress(tokenAddress)) {
    return res.status(400).json({ message: "A valid TRC-20 contract address is required" });
  }
  const normalized = normalizeAddress(web, tokenAddress);
  if (normalized === normalizeAddress(web, CANONICAL_TRON_USDT)) {
    return res.status(409).json({ message: "Canonical USDT is the quote asset and does not need a token-price publication request" });
  }

  let contract;
  try {
    contract = await web.contract(ERC20_METADATA_ABI, tokenAddress);
    const [decimalsRaw, symbolRaw, nameRaw] = await Promise.all([
      contract.decimals().call(), contract.symbol().call(), contract.name().call()
    ]);
    const decimals = Number(decimalsRaw);
    if (!Number.isInteger(decimals) || decimals < 0 || decimals > 30) {
      return res.status(422).json({ message: "Token returned invalid TRC-20 decimals" });
    }
    const symbol = String(symbolRaw || "").trim().slice(0, 32);
    const name = String(nameRaw || "").trim().slice(0, 96);
    if (!symbol || !name) {
      return res.status(422).json({ message: "Token metadata is incomplete; a standard deployed TRC-20 contract is required" });
    }

    const now = new Date();
    let request = await OraclePublicationRequest.findOne({
      network: config.network, tokenAddress: normalized
    });
    if (request) {
      request.requestedBy.addToSet(req.user._id);
      request.requestCount += 1;
      request.lastRequestedAt = now;
      request.lastCheckedAt = now;
      await request.save();
    } else {
      try {
        request = await OraclePublicationRequest.create({
          network: config.network, tokenAddress: normalized,
          tokenName: name, tokenSymbol: symbol, tokenDecimals: decimals,
          requestedBy: [req.user._id], requestCount: 1,
          status: "pending_observation", lastRequestedAt: now, lastCheckedAt: now
        });
      } catch (createError) {
        if (createError?.code !== 11000) throw createError;
        request = await OraclePublicationRequest.findOneAndUpdate(
          { network: config.network, tokenAddress: normalized },
          { $addToSet: { requestedBy: req.user._id }, $inc: { requestCount: 1 },
            $set: { lastRequestedAt: now, lastCheckedAt: now } },
          { new: true }
        );
      }
    }

    return res.status(202).json({
      accepted: true,
      request: {
        network: request.network, tokenAddress: request.tokenAddress,
        tokenName: request.tokenName, tokenSymbol: request.tokenSymbol,
        tokenDecimals: request.tokenDecimals, status: request.status,
        requestCount: request.requestCount, requestedAt: request.lastRequestedAt,
        reason: request.reason
      },
      message: "Verification requested. Market observations and independent source checks must pass before an authorized reporter can publish a price."
    });
  } catch (error) {
    if (error?.code === 11000) {
      const existing = await OraclePublicationRequest.findOneAndUpdate(
        { network: config.network, tokenAddress: normalized },
        { $addToSet: { requestedBy: req.user._id }, $inc: { requestCount: 1 }, $set: { lastRequestedAt: new Date() } },
        { new: true }
      ).lean();
      return res.status(202).json({ accepted: true, request: existing, message: "A verification request for this token is already queued." });
    }
    const failure = new Error("The selected address could not be verified as a deployed TRC-20 contract");
    failure.status = 422;
    failure.expose = true;
    failure.cause = error;
    throw failure;
  }
});

export const getOraclePublicationRequest = asyncHandler(async (req, res) => {
  const network = String(req.query.network || "mainnet").trim().toLowerCase();
  const tokenAddress = String(req.params.tokenAddress || "").trim();
  if (network !== "mainnet") {
    return res.status(400).json({ message: "Verified Vexa Oracle publication requests are currently supported on TRON Mainnet only" });
  }
  const web = getTronWeb(network);
  if (!web.isAddress(tokenAddress)) {
    return res.status(400).json({ message: "A valid TRC-20 contract address is required" });
  }
  const request = await OraclePublicationRequest.findOne({
    network, tokenAddress: normalizeAddress(web, tokenAddress)
  }).select("network tokenAddress tokenName tokenSymbol tokenDecimals status requestCount lastRequestedAt lastCheckedAt publishedAt transactionId reason").lean();
  if (!request) return res.status(404).json({ message: "No Oracle publication request exists for this token" });
  return res.json({ request });
});

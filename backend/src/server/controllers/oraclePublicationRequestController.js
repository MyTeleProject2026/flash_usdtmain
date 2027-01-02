import asyncHandler from "express-async-handler";
import OraclePublicationRequest from "../models/OraclePublicationRequest.js";
import { getNetworkConfig, getTronWeb } from "../services/tronService.js";
import { normalizeOraclePublicationNetwork } from "../services/oracleNetwork.js";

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
 */
export const requestOraclePublication = asyncHandler(async (req, res) => {
  const requestedNetwork = String(req.body?.network || "mainnet").trim().toLowerCase();
  const tokenAddress = String(req.body?.tokenAddress || "").trim();
  const config = getNetworkConfig();
  const network = normalizeOraclePublicationNetwork(requestedNetwork, config.network);
  if (!network) {
    return res.status(400).json({ message: "Verified Vexa Oracle publication requests are currently supported on the configured TRON Mainnet profile only" });
  }

  const web = getTronWeb(config.network);
  if (!web.isAddress(tokenAddress)) {
    return res.status(400).json({ message: "A valid TRC-20 contract address is required" });
  }
  const normalized = normalizeAddress(web, tokenAddress);
  if (normalized === normalizeAddress(web, CANONICAL_TRON_USDT)) {
    return res.status(409).json({ message: "Canonical USDT is the quote asset and does not need a token-price publication request" });
  }

  let metadata;
  try {
    // A deployed TRC-20 must expose decimals so balances and prices can be
    // scaled correctly. symbol() and name() are optional metadata in practice:
    // contracts with valid balances should not be blocked just because either
    // getter is absent, returns bytes32, or is implemented non-standardly.
    const deployed = await web.trx.getContract(tokenAddress);
    const bytecode = String(deployed?.bytecode || "").replace(/^0x/i, "");
    if (!bytecode || /^0+$/.test(bytecode)) {
      return res.status(422).json({ message: "The selected address has no deployed contract bytecode" });
    }

    const contract = await web.contract(ERC20_METADATA_ABI, tokenAddress);
    let decimalsRaw;
    try {
      decimalsRaw = await contract.decimals().call();
    } catch (error) {
      return res.status(422).json({
        message: "The selected contract does not expose readable TRC-20 decimals",
        detail: error.message
      });
    }
    const decimals = Number(decimalsRaw);
    if (!Number.isInteger(decimals) || decimals < 0 || decimals > 30) {
      return res.status(422).json({ message: "Token returned invalid TRC-20 decimals" });
    }

    const [symbolResult, nameResult] = await Promise.allSettled([
      contract.symbol().call(),
      contract.name().call()
    ]);
    const cleanMetadata = value => {
      if (value == null) return null;
      const text = String(value).replace(/\\0+$/g, "").trim();
      return text || null;
    };
    metadata = {
      decimals,
      symbol: symbolResult.status === "fulfilled" ? cleanMetadata(symbolResult.value)?.slice(0, 32) || null : null,
      name: nameResult.status === "fulfilled" ? cleanMetadata(nameResult.value)?.slice(0, 96) || null : null
    };
  } catch (error) {
    return res.status(422).json({
      message: "The selected address could not be verified as a deployed TRC-20 contract",
      detail: error.message
    });
  }

  const now = new Date();
  // Oracle observation collection stores Mainnet requests under the canonical
  // "mainnet" key even when Render labels the active profile "tron".
  const filter = { network, tokenAddress: normalized };
  const update = {
    $setOnInsert: {
      tokenName: metadata.name,
      tokenSymbol: metadata.symbol,
      tokenDecimals: metadata.decimals,
      requestCount: 0,
      status: "pending_observation"
    },
    $addToSet: { requestedBy: req.user._id },
    $inc: { requestCount: 1 },
    $set: { lastRequestedAt: now }
  };
  let request;
  try {
    request = await OraclePublicationRequest.findOneAndUpdate(filter, update, {
      new: true, upsert: true, setDefaultsOnInsert: true
    });
  } catch (error) {
    if (error?.code !== 11000) throw error;
    request = await OraclePublicationRequest.findOneAndUpdate(filter, {
      $addToSet: { requestedBy: req.user._id },
      $inc: { requestCount: 1 },
      $set: { lastRequestedAt: now }
    }, { new: true });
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
});

export const getOraclePublicationRequest = asyncHandler(async (req, res) => {
  const requestedNetwork = String(req.query.network || "mainnet").trim().toLowerCase();
  const tokenAddress = String(req.params.tokenAddress || "").trim();
  const config = getNetworkConfig();
  const network = normalizeOraclePublicationNetwork(requestedNetwork, config.network);
  if (!network) {
    return res.status(400).json({ message: "Verified Vexa Oracle publication requests are currently supported on the configured TRON Mainnet profile only" });
  }
  const web = getTronWeb(config.network);
  if (!web.isAddress(tokenAddress)) {
    return res.status(400).json({ message: "A valid TRC-20 contract address is required" });
  }
  const request = await OraclePublicationRequest.findOne({
    network, tokenAddress: normalizeAddress(web, tokenAddress)
  }).select("network tokenAddress tokenName tokenSymbol tokenDecimals status requestCount lastRequestedAt lastCheckedAt publishedAt transactionId reason").lean();
  if (!request) return res.status(404).json({ message: "No Oracle publication request exists for this token" });
  return res.json({ request });
});

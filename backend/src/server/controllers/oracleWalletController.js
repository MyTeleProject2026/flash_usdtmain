import asyncHandler from "express-async-handler";
import PreparedTransaction from "../models/PreparedTransaction.js";
import { getNetworkConfig, getProviderFailureDiagnostic, getTronWeb } from "../services/tronService.js";
import { prepareWalletOraclePublication, prepareWalletReporterAuthorization, prepareWalletOperatorQuote } from "../services/oracleWalletPublication.js";

async function prepareWithProviderDiagnostics(operation, callback) {
  try {
    return await callback();
  } catch (error) {
    if (error?.status) throw error;
    const message = String(error?.message || "");
    const looksLikeProviderFailure = Boolean(error?.response || error?.statusCode) ||
      /HTTP\s+(?:401|403|408|429|5\d\d)|status code\s+(?:401|403|408|429|5\d\d)|fetch failed|timeout|timed out|network error|does not support constant/i.test(message);
    if (!looksLikeProviderFailure) throw error;

    const config = getNetworkConfig();
    const diagnostic = getProviderFailureDiagnostic(error, config.fullHost, operation);
    error.status = diagnostic.upstreamStatus === 429 ? 503 : 502;
    error.expose = true;
    error.message = diagnostic.summary;
    error.providerDiagnostic = diagnostic;
    throw error;
  }
}

/**
 * Prepare, but never sign or broadcast, a verified oracle update for the
 * authenticated user's existing wallet. The Flutter client signs locally.
 */
export const prepareWalletOracleUpdate = asyncHandler(async (req, res) => {
  const signerAddress = String(req.user?.walletAddress || "").trim();
  const tokenAddress = String(req.body?.tokenAddress || "").trim();
  const web = getTronWeb();
  if (!web.isAddress(signerAddress)) {
    return res.status(409).json({ message: "Your account does not have a registered TRON wallet address" });
  }
  if (!web.isAddress(tokenAddress)) {
    return res.status(400).json({ message: "A valid TRC-20 token contract address is required" });
  }
  const result = await prepareWithProviderDiagnostics("oracle_publish_prepare", () =>
    prepareWalletOraclePublication({ tokenAddress, signerAddress })
  );
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000);
  await PreparedTransaction.create({
    txID: result.transaction.txID,
    userId: req.user._id,
    action: "oracle-publish",
    network: result.network,
    chainId: result.chainId,
    signerAddress,
    contractAddress: result.oracleAddress,
    operation: {
      tokenAddress: result.tokenAddress,
      price: result.price,
      priceDecimals: result.priceDecimals,
      observedAt: result.observedAt,
      sourceCount: result.sourceCount,
      sourceDigest: result.sourceDigest,
      poolCount: result.poolCount,
      factoryCount: result.factoryCount
    },
    unsignedRawDataHex: String(result.transaction.raw_data_hex).toLowerCase(),
    unsignedRawData: result.transaction.raw_data,
    expiresAt
  });
  res.status(200).json({
    transaction: result.transaction,
    action: result.action,
    network: result.network,
    chainId: result.chainId,
    signerAddress: result.signerAddress,
    oracleAddress: result.oracleAddress,
    tokenAddress: result.tokenAddress,
    price: result.price,
    priceDecimals: result.priceDecimals,
    observedAt: result.observedAt,
    sourceCount: result.sourceCount,
    sourceDigest: result.sourceDigest,
    poolCount: result.poolCount,
    factoryCount: result.factoryCount,
    feeLimitSun: result.feeLimitSun,
    signingMode: result.signingMode,
    expiresAt
  });
});

/** Prepare a self-authorization transaction when the existing wallet owns the oracle. */
export const prepareWalletReporterAuthorizationUpdate = asyncHandler(async (req, res) => {
  const signerAddress = String(req.user?.walletAddress || "").trim();
  const web = getTronWeb();
  if (!web.isAddress(signerAddress)) {
    return res.status(409).json({ message: "Your account does not have a registered TRON wallet address" });
  }
  const result = await prepareWithProviderDiagnostics("oracle_reporter_authorize_prepare", () =>
    prepareWalletReporterAuthorization({ signerAddress })
  );
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000);
  await PreparedTransaction.create({
    txID: result.transaction.txID,
    userId: req.user._id,
    action: "oracle-authorize-reporter",
    network: result.network,
    chainId: result.chainId,
    signerAddress,
    contractAddress: result.oracleAddress,
    operation: { reporterAddress: signerAddress },
    unsignedRawDataHex: String(result.transaction.raw_data_hex).toLowerCase(),
    unsignedRawData: result.transaction.raw_data,
    expiresAt
  });
  res.status(200).json({
    transaction: result.transaction,
    action: result.action,
    network: result.network,
    chainId: result.chainId,
    signerAddress: result.signerAddress,
    oracleAddress: result.oracleAddress,
    feeLimitSun: result.feeLimitSun,
    expiresAt
  });
});


/** Prepare a wallet-signed, explicitly classified operator quote. */
export const prepareWalletOperatorQuoteUpdate = asyncHandler(async (req, res) => {
  const signerAddress = String(req.user?.walletAddress || "").trim();
  const tokenAddress = String(req.body?.tokenAddress || "").trim();
  const priceUsdt = String(req.body?.priceUsdt ?? "").trim();
  const web = getTronWeb();
  if (!web.isAddress(signerAddress)) {
    return res.status(409).json({ message: "Your account does not have a registered TRON wallet address" });
  }
  if (!web.isAddress(tokenAddress)) {
    return res.status(400).json({ message: "A valid TRC-20 token contract address is required" });
  }
  const result = await prepareWithProviderDiagnostics("oracle_operator_quote_prepare", () =>
    prepareWalletOperatorQuote({ tokenAddress, signerAddress, priceUsdt })
  );
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000);
  await PreparedTransaction.create({
    txID: result.transaction.txID, userId: req.user._id,
    action: "oracle-operator-quote", network: result.network, chainId: result.chainId,
    signerAddress, contractAddress: result.oracleAddress,
    operation: {
      tokenAddress: result.tokenAddress, price: result.price,
      priceDecimals: result.priceDecimals, observedAt: result.observedAt,
      quoteDigest: result.quoteDigest, quoteType: result.quoteType
    },
    unsignedRawDataHex: String(result.transaction.raw_data_hex).toLowerCase(),
    unsignedRawData: result.transaction.raw_data, expiresAt
  });
  return res.status(200).json({
    transaction: result.transaction, action: result.action,
    network: result.network, chainId: result.chainId,
    signerAddress: result.signerAddress, oracleAddress: result.oracleAddress,
    tokenAddress: result.tokenAddress, price: result.price,
    priceDecimals: result.priceDecimals, observedAt: result.observedAt,
    quoteDigest: result.quoteDigest, quoteType: result.quoteType,
    feeLimitSun: result.feeLimitSun, signingMode: result.signingMode, expiresAt
  });
});

import { randomUUID, randomBytes, createHash } from "node:crypto";
import asyncHandler from "express-async-handler";
import User from "../models/User.js";
import WalletRequest from "../models/WalletRequest.js";
import PreparedTransaction from "../models/PreparedTransaction.js";
import OraclePublicationRequest from "../models/OraclePublicationRequest.js";
import { getNetworkConfig, getProviderHeaders, networkFeatureEnabled, networkMasterFeatureEnabled, getNetworkEnvValue, getTokenContract, getTronWeb, getAccountHistory, buildUnsignedTokenTransaction, buildUnsignedTrxTransfer, createTronLinkDeepLink, getWalletDappConfig, classifyConfirmedReceipt, verifyApprovalAllowance, getTokenWriteReadiness, getProviderFailureDiagnostic, getAccountTokenHoldings, getTrc20TokenInfo, assertNetworkWritesEnabled } from "../services/tronService.js";
import { validatePreparedWalletAuthorization } from "../services/walletAuthorization.js";
import { broadcastSignedTransaction, validateSignedTransaction } from "../services/signedTransactionBroadcaster.js";
import { getConfiguredTokens, getUsdtUsdReference } from "../services/tokenRegistry.js";
import { discoverUsdtPoolCandidates } from "../services/marketPriceDiscovery.js";
import { verifyUsdtPoolCandidatesOnChain } from "../services/tronPoolVerifier.js";
import { verifyTrc20TransferEffect, verifyNativeTrxTransferEffect } from "../services/transactionEffectVerifier.js";
import { quoteVexaSwap, buildUnsignedVexaSwap, verifyVexaSwapOutput, getVexaSwapPoolInfo, buildUnsignedVexaPoolCreation, buildUnsignedVexaAddLiquidity, buildUnsignedVexaRemoveLiquidity } from "../services/vexaSwapService.js";
import { createProviderReadCache } from "../services/providerReadCache.js";

const CANONICAL_TRON_USDT = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
import { readNativeTrxBalance, resolveNativeBalanceRestUrl } from "../services/nativeTrxBalanceReader.js";
// The dashboard may expose interactive oracle actions only for an explicitly
// configured TRON Mainnet profile. The publication service independently
// verifies the RPC chain identity before preparing any transaction.
const isTronMainnetConfig = (network, config = {}) => {
 config = config || {};
 const labels = [network, config.network, config.networkKind, config.networkClass]
  .map(value => String(value || "").trim().toLowerCase());
 const chainId = String(config.chainId || "").trim().toLowerCase();
 return labels.some(value => value === "mainnet" || value === "tron-mainnet") ||
  chainId === "728126428" || chainId === "0x2b6653dc";
};
// Coalesce duplicate reads and cool down transient provider failures (429/5xx).
const cachedProviderRead=createProviderReadCache({successTtlMs:15000,failureCooldownMs:2000,maxFailureCooldownMs:30000,maxEntries:500});
export const nativeBalanceRestUrl=resolveNativeBalanceRestUrl;
export const readFailureDiagnostics=(error,config,operation,fallbackEndpoint=config.apiUrl)=>{
 const primaryError=error?.rpcCause||error;
 const fallbackError=error?.fallbackCause||null;
 return {
  providerDiagnostic:error?.providerDiagnostic||getProviderFailureDiagnostic(primaryError,config.fullHost,operation),
  fallbackProviderDiagnostic:error?.fallbackProviderDiagnostic||error?.fallbackDiagnostic||
   (fallbackError?getProviderFailureDiagnostic(fallbackError,fallbackEndpoint,operation+"_fallback"):null)
 };
};
const validAddress=(web,address)=>typeof address==="string"&&web.isAddress(address);
const resolveAccountWallet=(req,web,requestedAddress)=>{
 const registered=String(req.user?.walletAddress||"").trim();
 if(!validAddress(web,registered)){
  const error=new Error("No valid TRON wallet is registered to this account");error.status=409;throw error;
 }
 if(requestedAddress){
  if(!validAddress(web,String(requestedAddress).trim())){
   const error=new Error("Valid TRON wallet address required");error.status=400;throw error;
  }
  if(web.address.toHex(String(requestedAddress).trim()).toLowerCase()!==web.address.toHex(registered).toLowerCase()){
   const error=new Error("This account can only access its registered wallet");error.status=403;throw error;
  }
 }
 return registered;
};
export const resolvePublicReadAddress = (req, web, requestedAddress) => {
 const address = String(requestedAddress || req.user?.walletAddress || "").trim();
 if (!validAddress(web, address)) {
  const error = new Error("Valid TRON address required for this public on-chain read");
  error.status = 400;
  throw error;
 }
 return address;
};
const formatUnits=(raw,decimals)=>{const value=BigInt(raw.toString()),base=10n**BigInt(decimals),whole=value/base,fraction=(value%base).toString().padStart(decimals,"0").replace(/0+$/,"");return fraction?`${whole}.${fraction}`:whole.toString();};
export const readTokenDecimals=async(contract,config,contractAddress,tokenConfig,registryDecimals=null)=>{
 const fallback=tokenConfig?.decimals??registryDecimals??(config.contractAddress===contractAddress?config.decimals:null);
 try{return await contract.decimals().call();}
 catch(error){if(fallback==null)throw error;return fallback;}
};
// User-added TRC-20 contracts may use the configured address-based market
// quote provider. Never copy the primary token's operator-entered fixed price
// onto another contract: only inherit live, address-specific market sources.
export const marketPriceConfigFor = ({ tokenConfig, customToken, network, config = null, globalMarketSource = null, globalPriceNetwork = null, globalPriceApiUrl = null, allowGlobalOperatorPrice = false }) => {
 const networkValue = (name, fallback = "") => {
  try { return getNetworkEnvValue(name, network, fallback); }
  catch { return fallback; }
 };
 const source = String(globalMarketSource ?? networkValue("TRON_TOKEN_PRICE_SOURCE", "none") ?? "none").trim().toLowerCase();
 // Custom contracts never inherit a fixed operator estimate from the primary
 // token. When no live source is configured, use exact-address GeckoTerminal
 // quotes by default; unsupported/unlisted tokens remain unpriced.
 const inheritedMarketSource = ["coingecko", "geckoterminal"].includes(source)
  ? source
  : (source === "disabled" ? "none" : "geckoterminal");
 // Manual operator estimates are never selected as market prices.
 const explicitTokenSource = tokenConfig?.priceIsExplicit ? tokenConfig?.priceSource : customToken?.priceIsExplicit ? customToken?.priceSource : "";
 const priceSource = ["coingecko", "geckoterminal"].includes(String(explicitTokenSource || "").toLowerCase())
  ? String(explicitTokenSource).toLowerCase()
  : inheritedMarketSource;
 const needsMarketApi = ["coingecko", "geckoterminal"].includes(String(priceSource).toLowerCase());
 const profileLabel = String(config?.networkKind || config?.networkClass || network || "").trim().toLowerCase();
 const chainId = String(config?.chainId || "").trim().toLowerCase();
 const mainnet = /mainnet/.test(profileLabel) || profileLabel === "tron" || profileLabel === "tron-mainnet" ||
  chainId === "728126428" || chainId === "0x2b6653dc";
 const defaultPriceUrl = ["coingecko", "geckoterminal"].includes(priceSource)
  ? "https://api.geckoterminal.com/api/v2/simple/networks/{network}/token_price/{addresses}"
  : "";
 const configuredPriceUrl = String(tokenConfig?.priceApiUrl || customToken?.priceApiUrl ||
  (needsMarketApi ? (globalPriceApiUrl ?? networkValue("TRON_TOKEN_PRICE_API_URL", defaultPriceUrl)) : "") || "").trim();
 const usablePriceUrl = configuredPriceUrl.includes("{network}") &&
  configuredPriceUrl.includes("{addresses}") && /^https:\/\//i.test(configuredPriceUrl);
 return {
  ...(tokenConfig || {}),
  ...(customToken || {}),
  network,
  priceSource,
  priceNetwork: tokenConfig?.priceNetwork || customToken?.priceNetwork ||
    (needsMarketApi ? (globalPriceNetwork ?? networkValue("TRON_TOKEN_PRICE_NETWORK", mainnet ? "tron" : "")) : ""),
  priceApiUrl: ["coingecko", "geckoterminal"].includes(priceSource)
    ? (usablePriceUrl ? configuredPriceUrl : defaultPriceUrl)
    : configuredPriceUrl,
  // Manual estimates are never exposed as genuine market quotes.
  priceUsd: null
 };
};

const findUserCustomToken = (tokens, address, network, tronWeb) => {
 if (!Array.isArray(tokens) || !address || !tronWeb) return null;
 const normalize = value => {
  try { return tronWeb.address.toHex(value).toLowerCase(); } catch { return ""; }
 };
 const target = normalize(address);
 return tokens.find(item => String(item.network || "") === String(network) &&
  normalize(item.contractAddress) === target) || null;
};

/**
 * Resolve a token's raw balance from the authenticated account's indexed
 * TRC-20 holdings response. The index endpoint returns only non-zero rows, so
 * an omitted contract is zero only after the account query succeeds.
 */
export const findIndexedTokenBalance = ({ tokens, contractAddress, tronWeb }) => {
 if (!Array.isArray(tokens) || !contractAddress || !tronWeb?.address?.toHex) {
  throw new TypeError("A token holdings list, contract address, and TRON address codec are required");
 }
 const target = tronWeb.address.toHex(contractAddress).toLowerCase();
 const match = tokens.find(item => {
  try { return tronWeb.address.toHex(item?.contractAddress).toLowerCase() === target; }
  catch { return false; }
 });
 // Indexed holdings omit zero-balance tokens. Absence is not proof that
 // an arbitrary contract exists or has a verified zero balance.
 if (!match) return null;
 const raw = String(match.rawBalance ?? "").trim();
 if (!/^\d+$/.test(raw)) throw new Error("TRON account index returned an invalid raw token balance");
 return BigInt(raw).toString();
};

export const getConfiguredTokenPrice=()=>{
 const raw=String(process.env.TRON_TOKEN_PRICE_USD||"").trim();
 if(!raw)return null;
 if(!/^\d+(?:\.\d{1,8})?$/.test(raw))throw new Error("TRON_TOKEN_PRICE_USD must be a non-negative decimal with up to 8 decimal places");
 return raw;
};
export const formatUsdValue=(raw,decimals,price)=>{
 if(price===null)return null;
 const [whole,fraction=""]=price.split(".");
 const priceScale=10n**BigInt(fraction.length);
 const priceUnits=BigInt(whole)*priceScale+BigInt(fraction||"0");
 const numerator=BigInt(raw.toString())*priceUnits*100n;
 const denominator=(10n**BigInt(decimals))*priceScale;
 const cents=(numerator+denominator/2n)/denominator;
 return "$"+(cents/100n).toString()+"."+(cents%100n).toString().padStart(2,"0");
};
export const calculateFallbackValuation = ({
 rawBalance, decimals, tokenUsdtAssumption, usdtUsdPrice,
 referenceSource = "geckoterminal", referenceUpdatedAt = null, marketQuote = false
}) => {
 if (rawBalance == null || !Number.isInteger(Number(decimals)) ||
     Number(decimals) < 0 || Number(decimals) > 30) return null;
 const parse = value => {
  const match = /^(\d+)(?:\.(\d{1,18}))?$/.exec(String(value ?? "").trim());
  if (!match) return null;
  const fraction = match[2] || "";
  return { units: BigInt(match[1] + fraction), digits: fraction.length };
 };
 const tokenPrice = parse(tokenUsdtAssumption);
 const usdtPrice = usdtUsdPrice == null ? null : parse(usdtUsdPrice);
 if (!tokenPrice || tokenPrice.units <= 0n) return null;
 const referenceAvailable = Boolean(usdtPrice && usdtPrice.units > 0n);
 let estimatedUsdPerToken = null;
 let estimatedUsdValue = null;
 if (referenceAvailable) {
  const product = tokenPrice.units * usdtPrice.units;
  const places = tokenPrice.digits + usdtPrice.digits;
  const scale = 10n ** BigInt(places);
  const whole = product / scale;
  const fraction = (product % scale).toString().padStart(places, "0").replace(/0+$/, "");
  estimatedUsdPerToken = fraction ? whole.toString() + "." + fraction : whole.toString();
  estimatedUsdValue = formatUsdValue(rawBalance, Number(decimals), estimatedUsdPerToken);
 }
 return {
  enabled: true,
  configured: !marketQuote,
  tokenUsdtAssumption: String(tokenUsdtAssumption),
  usdtUsdPrice: referenceAvailable ? String(usdtUsdPrice) : null,
  estimatedUsdPerToken,
  estimatedUsdValue,
  estimatedUsdtValue: formatUsdValue(rawBalance, Number(decimals), String(tokenUsdtAssumption)).replace("$", "") + " USDT",
  source: marketQuote
   ? (referenceAvailable ? "on-chain-usdt-quote+live-usdt-usd-reference" : "on-chain-usdt-quote")
   : (referenceAvailable ? "configured-token-usdt-assumption+live-usdt-usd-reference" : "configured-token-usdt-assumption"),
  referenceSource: referenceAvailable ? referenceSource : null,
  referenceUpdatedAt: referenceAvailable ? referenceUpdatedAt : null,
  referenceAvailable,
  verifiedAsMarketPrice: false,
  redeemable: false,
  valuationOnly: true,
  spendabilityUnchanged: true,
  status: referenceAvailable
   ? (marketQuote ? "on-chain-usdt-quote-converted-estimate" : "configured-fallback-estimate")
   : "usdt-only-estimate"
 };
};
const resolveFallbackTokenValuation = async ({ rawBalance, decimals, network, config, price, customToken }) => {
 if (!isTronMainnetConfig(network, config) || rawBalance == null || decimals == null || price?.priceUsd != null) return null;
 const marketQuote = price?.priceUsdt != null && String(price.priceUsdt).trim() !== "";
 const tokenUsdtAssumption = marketQuote ? price.priceUsdt : customToken?.fallbackPriceUsdt;
 if (!tokenUsdtAssumption) return null;
 let reference = { available: false, priceUsd: null, source: null, updatedAt: null };
 try {
  reference = await getUsdtUsdReference(network);
 } catch {
  // Keep the USDT-denominated estimate visible even if the USD reference API is unavailable.
 }
 return calculateFallbackValuation({
  rawBalance, decimals, tokenUsdtAssumption,
  usdtUsdPrice: reference.available ? reference.priceUsd : null,
  referenceSource: reference.source, referenceUpdatedAt: reference.updatedAt, marketQuote
 });
};
export const getNetwork=asyncHandler(async(req,res)=>{
 const { getAvailableNetworkProfiles } = await import("../services/tronService.js");
 let availableNetworks;
 try {
  availableNetworks=getAvailableNetworkProfiles();
 } catch(error) {
  // Report malformed operator configuration as a client-readable configuration
  // problem; do not collapse it into an opaque HTTP 500.
  return res.status(200).json({network:null,chainId:null,contractAddress:null,configurationReady:false,configurationError:error.message,message:error.message,availableNetworks:[]});
 }
 const requested=String(req.query.network||"").trim();
 const activeProfile=availableNetworks.find(item=>item.enabled&&item.selected) ||
   availableNetworks.find(item=>item.enabled) || null;
 const defaultNetwork=String(process.env.TRON_NETWORK||"").trim();
 const selected=requested||(activeProfile?.network||(
   availableNetworks.some(item=>item.network===defaultNetwork&&item.enabled)?defaultNetwork:""
 ));
 if(!selected){const message=availableNetworks.length?"No enabled network is selected":"No network profiles are configured";return res.json({network:null,chainId:null,contractAddress:null,configurationReady:false,configurationError:message,message,availableNetworks});}
 try {
  const c=getNetworkConfig(selected);
  return res.json({
   network:c.network,chainId:c.chainId,contractAddress:c.contractAddress||null,
   configurationReady:true,configurationError:null,availableNetworks,
   rpcConfigured:Boolean(c.fullHost),historyApiConfigured:Boolean(c.historyApiUrl),
   contractConfigured:Boolean(c.contractAddress||String(process.env.TRON_TOKENS_JSON||"").trim()),
   networkType:c.networkKind,provider:new URL(c.fullHost).hostname
  });
 } catch(error) {
  // Network discovery must remain available even before RPC credentials and
  // chain metadata have been entered in Render. Never return provider secrets.
  const status=error.status===403?403:200;
  return res.status(status).json({network:selected,chainId:null,contractAddress:null,configurationReady:false,configurationError:error.message,message:error.message,availableNetworks});
 }
});
export const getBalance=asyncHandler(async(req,res)=>{
 const{tronWeb,config,contract,contractAddress,tokenConfig,readFallbackContract}=await getTokenContract(req.query.contractAddress,req.query.network,{enforceAllowlist:false});
 const address=resolvePublicReadAddress(req,tronWeb,req.query.address);
 const customToken=findUserCustomToken(req.user?.customTokens,contractAddress,config.network,tronWeb);
 // Resolve an exact-contract live market quote. Manual estimates are excluded.
 const priceConfig=marketPriceConfigFor({tokenConfig,customToken,network:config.network,config});
 const includeTokenInfo=true;
 let raw=null,dv=null,sv=tokenConfig?.symbol||customToken?.symbol||"TOKEN",nv=tokenConfig?.name||customToken?.name||"Token";
 let balanceReadError=null,decimalsReadError=null,balanceReadSource="rpc",balanceUnavailableReasonOverride=null;
 const readWithFallback = async primaryRead => {
  try { return await primaryRead(contract); }
  catch (primaryError) {
    if (!readFallbackContract) throw primaryError;
    try { return await primaryRead(readFallbackContract); }
    catch (fallbackError) {
      const combined = new Error("Both the configured TRON RPC and the separately configured REST-compatible read provider rejected this TRC-20 read.");
      combined.cause = fallbackError;
      combined.rpcCause = primaryError;
      combined.fallbackCause = fallbackError;
      // The cache must see transient provider failures from either upstream.
      const failures = [primaryError, fallbackError];
      const rateLimited = failures.find(error => Number(error?.status ?? error?.statusCode ?? error?.response?.status) === 429);
      const transient = rateLimited || failures.find(error => [408, 429, 502, 503, 504].includes(Number(error?.status ?? error?.statusCode ?? error?.response?.status)));
      if (transient) {
       combined.status = Number(transient.status ?? transient.statusCode ?? transient.response?.status);
       combined.retryAfter = transient.retryAfter
        ?? transient.response?.headers?.["retry-after"]
        ?? transient.response?.headers?.["Retry-After"]
        ?? null;
       if (transient.code) combined.code = transient.code;
      }
      throw combined;
    }
  }
 };
 const [balanceResult,decimalsResult,symbolResult,nameResult]=await Promise.allSettled([
  cachedProviderRead(`trc20:${config.network}:${contractAddress.toLowerCase()}:${address.toLowerCase()}`,()=>readWithFallback(readContract=>readContract.balanceOf(address).call())),
  readWithFallback(readContract=>readTokenDecimals(readContract,config,contractAddress,tokenConfig,customToken?.decimals)),
  includeTokenInfo?readWithFallback(readContract=>readContract.symbol().call()):Promise.resolve(sv),
  includeTokenInfo?readWithFallback(readContract=>readContract.name().call()):Promise.resolve(nv)
 ]);
 if(balanceResult.status==="fulfilled")raw=balanceResult.value;
 else {
  // TronGrid's indexed account API is an independent read path from the
  // contract constant-call RPC. Use it when balanceOf() is unavailable.
  // A successful response with no matching row is a verified zero balance;
  // provider failures are never converted into zero.
  try {
   const indexed=await getAccountTokenHoldings(address,config.network);
   const indexedBalance=findIndexedTokenBalance({tokens:indexed.tokens,contractAddress,tronWeb});
   if(indexedBalance==null){
    balanceReadError=readFailureDiagnostics(balanceResult.reason,config,"trc20_balance");
    balanceUnavailableReasonOverride="The indexed account API did not report this contract; a zero balance cannot be confirmed while the RPC read is unavailable.";
   }else{
    raw=indexedBalance;
    balanceReadSource="account_index";
   }
  } catch(indexError) {
   const combined=new Error("TRC-20 balance could not be read from the configured RPC or indexed account API");
   combined.rpcCause=balanceResult.reason;
   combined.fallbackCause=indexError;
   balanceReadError=readFailureDiagnostics(combined,config,"trc20_balance",config.historyApiUrl||config.apiUrl);
  }
 }
 if(decimalsResult.status==="fulfilled")dv=decimalsResult.value;
 else decimalsReadError=readFailureDiagnostics(decimalsResult.reason,config,"trc20_decimals");
 if(symbolResult.status==="fulfilled"&&symbolResult.value)sv=symbolResult.value;
 if(nameResult.status==="fulfilled"&&nameResult.value)nv=nameResult.value;
 const decimals=dv==null?null:Number(dv);
 if(decimals!=null&&(!Number.isInteger(decimals)||decimals<0||decimals>30))throw new Error("Contract returned invalid token decimals");
 if(decimals!=null&&tokenConfig?.decimals!=null&&Number(tokenConfig.decimals)!==decimals){
  const error=new Error("Configured decimals do not match the contract's on-chain decimals. Correct this token's decimals in TRON_TOKENS_JSON.");
  error.status=409;throw error;
 }
 // Market prices are independent of RPC balance availability; missing market data stays unavailable.
 let price;
 try { price=await getResolvedTokenMarketPrice({contractAddress,network:config.network,tokenConfig:priceConfig,tronWeb,config}); }
 catch(error) {
  console.warn("Token market-price lookup unavailable:", error.message);
  price={priceUsd:null,source:tokenConfig?.priceSource||"none",updatedAt:null,unavailableReason:"Market-price provider is temporarily unavailable"};
 }
 let fallbackValuation=null;
  try {
   fallbackValuation=await resolveFallbackTokenValuation({rawBalance:raw,decimals,network:config.network,config,price,customToken});
  } catch(error) {
   console.warn("USDT reference valuation unavailable:",error.message);
  }
  const operatorQuote=await readPublishedOperatorQuote({tronWeb,config,tokenAddress:contractAddress});
  let operatorQuoteValuation=null;
  if(operatorQuote && raw!=null && decimals!=null){
   try{
    const reference=await getUsdtUsdReference(config.network);
    const estimate=calculateFallbackValuation({
     rawBalance:raw,decimals,tokenUsdtAssumption:operatorQuote.priceUsdtPerToken,
     usdtUsdPrice:reference.available?reference.priceUsd:null,
     referenceSource:reference.source,referenceUpdatedAt:reference.updatedAt,marketQuote:true
    });
    operatorQuoteValuation=estimate?{
     ...estimate,configured:false,source:"on-chain-operator-quote",
     status:"operator-quote-estimate",classification:"operator_quote",
     verifiedAsMarketPrice:false,redeemable:false,valuationOnly:true
    }:null;
   }catch(error){console.warn("Operator quote USD conversion unavailable:",error.message);}
  }
  const balance=raw==null||decimals==null?null:formatUnits(raw,decimals);
 res.json({
  address,network:config.network,chainId:config.chainId,contractAddress,name:nv,symbol:sv,decimals,
  rawBalance:raw==null?null:raw.toString(),balance,balanceAvailable:balance!=null,
  rawBalanceAvailable:raw!=null,decimalsAvailable:decimals!=null,
  balanceReadSource:raw==null?null:balanceReadSource,
  balanceUnavailableReason:balanceUnavailableReasonOverride||balanceReadError?.providerDiagnostic?.summary|| (decimalsReadError?.providerDiagnostic?.summary??null),
  balanceProviderDiagnostic:balanceReadError||decimalsReadError||null,
  marketPriceUsd:price.priceUsd,marketPriceUsdt:price.priceUsdt||null,
  priceCurrency:price.priceUsd!=null?"USD":price.priceUsdt!=null?"USDT":null,
  priceSource:price.source,priceUpdatedAt:price.updatedAt,priceUnavailableReason:price.unavailableReason||null,
  priceVerificationLevel:price.verificationLevel||"unavailable",
  priceIndependentSources:price.independentSources||[],pricePoolAddress:price.poolAddress||null,
  oraclePublished:price.oraclePublished===true,onChainVerified:price.onChainVerified===true,
  priceOracleAddress:price.oracleAddress||operatorQuote?.oracleAddress||null,
  usdValue:raw==null||decimals==null?null:formatUsdValue(raw,decimals,price.priceUsd),fallbackValuation,estimatedUsdValue:fallbackValuation?.estimatedUsdValue||null,
  operatorQuote,operatorQuoteValuation,operatorEstimatedUsdValue:operatorQuoteValuation?.estimatedUsdValue||null,
  usdtValue:raw==null||decimals==null||price.priceUsdt==null?null:formatUsdValue(raw,decimals,price.priceUsdt).replace("$","")+" USDT"
 });
});

export const getPublicMarketPrice=asyncHandler(async(req,res)=>{
 const contractAddress=String(req.params.contractAddress||"").trim();
 const network=String(req.query.network||process.env.TRON_NETWORK||"").trim();
 if(!network){return res.status(400).json({message:"A configured TRON network is required"});}
 const {tronWeb,config,contractAddress:verifiedAddress,tokenConfig}=await getTokenContract(contractAddress,network,{enforceAllowlist:false});
 if(!validAddress(tronWeb,verifiedAddress))return res.status(400).json({message:"Valid TRC-20 contract address required"});
 const customToken=null;
 const priceConfig=marketPriceConfigFor({tokenConfig,customToken,network:config.network,config});
 const price=await getResolvedTokenMarketPrice({contractAddress:verifiedAddress,network:config.network,tokenConfig:priceConfig,tronWeb,config});
 res.set("Cache-Control","public, max-age=15, stale-while-revalidate=30");
 res.json({network:config.network,chainId:config.chainId,contractAddress:verifiedAddress,
  currency:price.priceUsd!=null?"USD":price.priceUsdt!=null?"USDT":null,
  marketPriceUsd:price.priceUsd,marketPriceUsdt:price.priceUsdt||null,
  source:price.source,updatedAt:price.updatedAt,unavailableReason:price.unavailableReason||null,
  verificationLevel:price.verificationLevel||"unavailable",
  usdVerificationLevel:price.usdVerificationLevel||null,
  independentSources:price.independentSources||[],poolAddress:price.poolAddress||null,
  oraclePublished:price.oraclePublished===true,onChainVerified:price.onChainVerified===true,
  oracleAddress:price.oracleAddress||null,
  oracleEligible:price.oracleEligible===true,isMarketQuote:price.priceUsd!=null||price.priceUsdt!=null});
});

const PUBLIC_ORACLE_ABI = [
 {
  constant: true, inputs: [{ name: "token", type: "address" }], name: "getPrice",
  outputs: [
   { name: "answer", type: "int256" }, { name: "updatedAt", type: "uint256" },
   { name: "sourceCount", type: "uint16" }, { name: "sourceDigest", type: "bytes32" },
   { name: "stale", type: "bool" }
  ], stateMutability: "view", type: "function"
 },
 {
  constant: true, inputs: [{ name: "token", type: "address" }], name: "getPriceClassification",
  outputs: [{ name: "classification", type: "uint8" }],
  stateMutability: "view", type: "function"
 },
 {
  constant: true, inputs: [{ name: "token", type: "address" }], name: "getOperatorQuote",
  outputs: [
   { name: "answer", type: "int256" }, { name: "updatedAt", type: "uint256" },
   { name: "roundId", type: "uint80" }, { name: "quoteDigest", type: "bytes32" },
   { name: "stale", type: "bool" }
  ], stateMutability: "view", type: "function"
 }
];

const formatOracleUnits = raw => {
 const value = BigInt(String(raw));
 const whole = value / 100000000n;
 const fraction = (value % 100000000n).toString().padStart(8, "0").replace(/0+$/, "");
 return fraction ? `${whole}.${fraction}` : whole.toString();
};

/** Public read-only view of the independently deployed on-chain oracle. */
export const getPublicOraclePrice = asyncHandler(async (req, res) => {
 const tokenAddress = String(req.params.contractAddress || "").trim();
 const network = String(req.query.network || process.env.TRON_NETWORK || "").trim();
 if (!network) return res.status(400).json({ message: "A configured TRON network is required" });
 const { tronWeb, config, contractAddress: verifiedToken } =
  await getTokenContract(tokenAddress, network, { enforceAllowlist: false });
 if (!validAddress(tronWeb, verifiedToken)) {
  return res.status(400).json({ message: "Valid TRC-20 token contract address required" });
 }
 if (!(/mainnet/i.test(config.network) || /^tron$/i.test(config.network))) {
  return res.status(400).json({ message: "Public oracle reads are currently restricted to TRON Mainnet" });
 }
 const oracleAddress = String(getNetworkEnvValue(
  "TRON_ORACLE_CONTRACT_ADDRESS", config.network,
  process.env.TRON_ORACLE_CONTRACT_ADDRESS || ""
 )).trim();
 if (!tronWeb.isAddress(oracleAddress)) {
  return res.status(503).json({
   network: config.network, contractAddress: verifiedToken,
   oracleConfigured: false, oraclePriceAvailable: false,
   message: "The public TRON price oracle contract is not configured"
  });
 }
 const code = await tronWeb.trx.getContract(oracleAddress);
 if (!code?.bytecode || /^0x?0*$/.test(String(code.bytecode))) {
  return res.status(503).json({
   network: config.network, contractAddress: verifiedToken,
   oracleAddress, oracleConfigured: false, oraclePriceAvailable: false,
   message: "The configured oracle address has no deployed contract bytecode"
  });
 }
 const oracle = await tronWeb.contract(PUBLIC_ORACLE_ABI, oracleAddress);
 const result = await oracle.getPrice(verifiedToken).call();
 // New Oracle deployments expose an explicit classification and a physically
 // separate operator-quote mapping. Older deployed contracts remain readable:
 // their getPrice mapping is still the verified-market publication interface.
 let priceClassification = 1;
 let operatorQuote = null;
 try {
  const classification = await oracle.getPriceClassification(verifiedToken).call();
  priceClassification = Number(classification);
 } catch {
  priceClassification = 1;
 }
 try {
  const quote = await oracle.getOperatorQuote(verifiedToken).call();
  const quoteRaw = String(quote?.answer ?? quote?.[0] ?? "0");
  const quoteUpdatedAt = Number(String(quote?.updatedAt ?? quote?.[1] ?? "0"));
  const quoteStaleRaw = quote?.stale ?? quote?.[4] ?? true;
  const quoteStale = quoteStaleRaw === true || String(quoteStaleRaw).toLowerCase() === "true";
  const quoteAnswer = BigInt(quoteRaw);
  const now = Math.floor(Date.now() / 1000);
  if (!quoteStale && quoteAnswer > 0n && Number.isSafeInteger(quoteUpdatedAt) &&
      quoteUpdatedAt > 0 && quoteUpdatedAt <= now + 30 && now - quoteUpdatedAt <= 86400) {
   operatorQuote = {
    priceUsdtPerToken: formatOracleUnits(quoteRaw),
    answerRaw: quoteAnswer.toString(),
    updatedAt: quoteUpdatedAt,
    roundId: Number(quote?.roundId ?? quote?.[2] ?? 0),
    quoteDigest: String(quote?.quoteDigest ?? quote?.[3] ?? "0x"),
    classification: "operator_quote",
    verifiedAsMarketPrice: false,
    redeemable: false,
    valuationOnly: true
   };
  }
 } catch {
  // Legacy Oracle instances do not expose the separate operator quote getter.
 }
 const answerRaw = String(result?.answer ?? result?.[0] ?? "0");
 const updatedAtRaw = String(result?.updatedAt ?? result?.[1] ?? "0");
 const sourceCount = Number(result?.sourceCount ?? result?.[2] ?? 0);
 const sourceDigest = String(result?.sourceDigest ?? result?.[3] ?? "0x");
 const staleRaw = result?.stale ?? result?.[4] ?? true;
 const stale = staleRaw === true || String(staleRaw).toLowerCase() === "true";
 const answer = BigInt(answerRaw);
 const updatedAt = Number(updatedAtRaw);
 const available = !stale && answer > 0n && Number.isSafeInteger(updatedAt) && updatedAt > 0;
 res.set("Cache-Control", "public, max-age=10, stale-while-revalidate=20");
 return res.json({
  network: config.network, chainId: config.chainId,
  tokenAddress: verifiedToken, oracleAddress,
  quoteCurrency: "USDT", priceScale: 8,
  priceUsdtPerToken: available && priceClassification === 1 ? formatOracleUnits(answerRaw) : null,
  answerRaw: answer.toString(), updatedAt: Number.isSafeInteger(updatedAt) ? updatedAt : null,
  sourceCount, sourceDigest, stale: !(available && priceClassification === 1),
  classification: available && priceClassification === 1 ? "verified_market" : "unavailable",
  verifiedAsMarketPrice: available && priceClassification === 1,
  operatorQuote,
  oracleConfigured: true, oraclePriceAvailable: available && priceClassification === 1,
  source: "VexaPriceOracle on-chain read",
  disclaimer: "Reporter-published market observation only. It does not prove backing, redemption, or guaranteed liquidity."
 });
});


/** Read the separately stored, explicitly non-market operator quote. */
export async function readPublishedOperatorQuote({ tronWeb, config, tokenAddress }) {
 try {
  if (!tronWeb || !config || !isTronMainnetConfig(config.network, config) ||
      !tronWeb.isAddress(tokenAddress)) return null;
  const oracleAddress = String(getNetworkEnvValue(
   "TRON_ORACLE_CONTRACT_ADDRESS", config.network,
   process.env.TRON_ORACLE_CONTRACT_ADDRESS || ""
  )).trim();
  if (!tronWeb.isAddress(oracleAddress)) return null;
  const deployed = await tronWeb.trx.getContract(oracleAddress);
  if (!deployed?.bytecode || /^0x?0*$/.test(String(deployed.bytecode))) return null;
  const oracle = await tronWeb.contract(PUBLIC_ORACLE_ABI, oracleAddress);
  const result = await oracle.getOperatorQuote(tokenAddress).call();
  const answerRaw = String(result?.answer ?? result?.[0] ?? "0");
  const updatedAt = Number(String(result?.updatedAt ?? result?.[1] ?? "0"));
  const staleRaw = result?.stale ?? result?.[4] ?? true;
  const stale = staleRaw === true || String(staleRaw).toLowerCase() === "true";
  const answer = BigInt(answerRaw);
  const now = Math.floor(Date.now() / 1000);
  const maxAge = Number(getNetworkEnvValue(
   "TRON_ORACLE_MAX_PRICE_AGE_SECONDS", config.network,
   process.env.TRON_ORACLE_MAX_PRICE_AGE_SECONDS || "900"
  ));
  if (stale || answer <= 0n || !Number.isSafeInteger(updatedAt) ||
      updatedAt <= 0 || updatedAt > now + 30 || !Number.isInteger(maxAge) ||
      maxAge < 60 || now - updatedAt > maxAge) return null;
  return {
   priceUsdtPerToken: formatOracleUnits(answerRaw), answerRaw: answer.toString(),
   updatedAt: new Date(updatedAt * 1000).toISOString(),
   oracleAddress,
   roundId: Number(result?.roundId ?? result?.[2] ?? 0),
   quoteDigest: String(result?.quoteDigest ?? result?.[3] ?? "0x"),
   classification: "operator_quote", verifiedAsMarketPrice: false,
   redeemable: false, valuationOnly: true
  };
 } catch { return null; }
}

/** Read only a fresh answer already published to the configured TRON oracle. */
export async function readPublishedOraclePrice({ tronWeb, config, tokenAddress }) {
 try {
  if (!tronWeb || !config || !isTronMainnetConfig(config.network, config)) return null;
  const oracleAddress = String(getNetworkEnvValue(
   "TRON_ORACLE_CONTRACT_ADDRESS", config.network,
   process.env.TRON_ORACLE_CONTRACT_ADDRESS || ""
  )).trim();
  if (!tronWeb.isAddress(oracleAddress) || !tronWeb.isAddress(tokenAddress)) return null;
  const deployed = await tronWeb.trx.getContract(oracleAddress);
  if (!deployed?.bytecode || /^0x?0*$/.test(String(deployed.bytecode))) return null;
  const oracle = await tronWeb.contract(PUBLIC_ORACLE_ABI, oracleAddress);
  const result = await oracle.getPrice(tokenAddress).call();
  const answerRaw = String(result?.answer ?? result?.[0] ?? "0");
  const updatedAt = Number(String(result?.updatedAt ?? result?.[1] ?? "0"));
  const sourceCount = Number(result?.sourceCount ?? result?.[2] ?? 0);
  const staleValue = result?.stale ?? result?.[4] ?? true;
  const stale = staleValue === true || String(staleValue).toLowerCase() === "true";
  const answer = BigInt(answerRaw);
  const now = Math.floor(Date.now() / 1000);
  const minSourcesRaw = getNetworkEnvValue("TRON_ORACLE_MIN_SOURCES", config.network, process.env.TRON_ORACLE_MIN_SOURCES || "2");
  const maxAgeRaw = getNetworkEnvValue("TRON_ORACLE_MAX_PRICE_AGE_SECONDS", config.network, process.env.TRON_ORACLE_MAX_PRICE_AGE_SECONDS || "900");
  const minSources = Number(minSourcesRaw);
  const maxAge = Number(maxAgeRaw);
  if (stale || answer <= 0n || !Number.isSafeInteger(updatedAt) || updatedAt <= 0 ||
      updatedAt > now + 30 || !Number.isInteger(minSources) || minSources < 1 ||
      !Number.isInteger(maxAge) || maxAge < 1 || sourceCount < minSources || now - updatedAt > maxAge) return null;
  return {
   priceUsdt: formatOracleUnits(answerRaw), priceUsd: null,
   source: "vexa-price-oracle", updatedAt: new Date(updatedAt * 1000).toISOString(),
   verificationLevel: "on_chain_oracle", independentSources: ["VexaPriceOracle"],
   quoteCurrency: "USDT", poolAddress: null, oracleAddress, oraclePublished: true,
   oracleEligible: false, onChainVerified: true
  };
 } catch {
  return null;
 }
}

/** Prefer cross-provider market discovery and direct on-chain pool verification. */
export async function resolveTokenMarketPrice({
 contractAddress, network, tokenConfig, tronWeb = null, config = null,
 discoverFn = discoverUsdtPoolCandidates,
 verifyFn = verifyUsdtPoolCandidatesOnChain,
 oracleReaderFn = readPublishedOraclePrice
}) {
 const isMainnet = isTronMainnetConfig(network, config);
 const marketNetwork = isMainnet ? "mainnet" : network;
 let discoveryError = null;
 let published = null;
 if (isMainnet && tronWeb && config) published = await oracleReaderFn({ tronWeb, config, tokenAddress: contractAddress });
 if (isMainnet) {
  try {
   const discovery = await discoverFn({ contractAddress, network: marketNetwork });
   const corroboratedCandidates = (discovery?.pools || []).filter(pool =>
    pool?.eligible === true && pool?.sourceAgreement === true &&
    Array.isArray(pool.independentSources) &&
    pool.independentSources.includes("geckoterminal") &&
    pool.independentSources.includes("dexscreener") &&
    Number(pool.reserveUsd) >= 10000 && Number(pool.volume24hUsd) >= 1000 &&
    Number(pool.transactions24h) >= 5 &&
    /^\d+(?:\.\d+)?$/.test(String(pool.marketPriceUsdt || "")) &&
    Number(pool.marketPriceUsdt) > 0
   );
   const dexOnlyCandidates = (discovery?.dexOnlyPools || []).filter(pool =>
    pool?.onChainQuoteOnly === true && pool?.eligible === true &&
    Array.isArray(pool.independentSources) && pool.independentSources.includes("dexscreener") &&
    Number(pool.reserveUsd) >= 10000 && Number(pool.volume24hUsd) >= 1000 &&
    Number(pool.transactions24h) >= 5
   );
   const candidates = [...corroboratedCandidates, ...dexOnlyCandidates];
   if (!candidates.length) {
    discoveryError = discovery?.unavailableReason || "No direct TRON/USDT pool passed two-provider liquidity, activity and freshness checks";
   } else if (!tronWeb) {
    discoveryError = "Configured TRON provider is unavailable for direct on-chain pool verification";
   } else {
    const verification = await verifyFn({
     contractAddress, network: marketNetwork, profileNetwork: config?.network || network,
     candidatePools: candidates, tronWeb, maxPriceDeviationPct: 5
    });
    const verifiedPool = (verification?.pools || []).find(item => item.verified === true);
    if (verifiedPool) {
     const candidate = candidates.find(item => {
      try {
       return tronWeb.address.toHex(item.poolAddress).toLowerCase() ===
        tronWeb.address.toHex(verifiedPool.poolAddress).toLowerCase();
      } catch { return false; }
     });
     if (candidate?.onChainQuoteOnly === true) {
      return {
       priceUsd: null, priceUsdt: published?.priceUsdt || String(verifiedPool.onChainPriceUsdt),
       source: published ? "vexa-price-oracle+dexscreener+tron-onchain" : "dexscreener+tron-onchain",
       updatedAt: published?.updatedAt || verifiedPool.verifiedAt || new Date().toISOString(),
       verificationLevel: published ? "on_chain_oracle" : "on_chain_reserve_verified",
       usdVerificationLevel: "unavailable",
       independentSources: published ? ["VexaPriceOracle", "dexscreener", "tron-onchain-pair"] : ["dexscreener", "tron-onchain-pair"],
       quoteCurrency: "USDT", oracleQuoteCurrency: "USDT", poolAddress: verifiedPool.poolAddress, oracleAddress: published?.oracleAddress || null,
       oraclePublished: published?.oraclePublished === true, oracleEligible: false, onChainVerified: true,
       onChainVerification: {
        factoryAddress: verifiedPool.factoryAddress, reserveUsdt: verifiedPool.reserveUsdt,
        onChainPriceUsdt: verifiedPool.onChainPriceUsdt, blockNumber: verifiedPool.blockNumber,
        verifiedAt: verifiedPool.verifiedAt
       }
      };
     }
     if (candidate) {
      return {
       priceUsd: String(candidate.marketPriceUsd),
       priceUsdt: published?.priceUsdt || String(verifiedPool.onChainPriceUsdt || candidate.marketPriceUsdt),
       source: published ? "vexa-price-oracle+geckoterminal+dexscreener+tron-onchain" : "geckoterminal+dexscreener+tron-onchain",
       updatedAt: verifiedPool.verifiedAt || candidate.lastTradeAt || new Date().toISOString(),
       verificationLevel: "cross_verified", usdVerificationLevel: "cross_provider",
       independentSources: published ? ["VexaPriceOracle", "geckoterminal", "dexscreener", "tron-onchain-pair"] : ["geckoterminal", "dexscreener", "tron-onchain-pair"],
       quoteCurrency: "USD", oracleQuoteCurrency: "USDT", poolAddress: verifiedPool.poolAddress, oracleAddress: published?.oracleAddress || null,
       oraclePublished: published?.oraclePublished === true, oracleEligible: false, onChainVerified: true,
       onChainVerification: {
        factoryAddress: verifiedPool.factoryAddress, reserveUsdt: verifiedPool.reserveUsdt,
        onChainPriceUsdt: verifiedPool.onChainPriceUsdt, priceDeviationPct: verifiedPool.priceDeviationPct,
        blockNumber: verifiedPool.blockNumber, verifiedAt: verifiedPool.verifiedAt
       },
       oraclePriceUsdt: published?.priceUsdt || null, oracleUpdatedAt: published?.updatedAt || null
      };
     }
    }
    discoveryError = verification?.reason ||
     (verification?.pools || []).map(item => item.reason).filter(Boolean).join("; ") ||
     "No pool passed direct factory, pair identity, reserve and price verification";
   }
  } catch (error) {
   discoveryError = error?.message || "Direct TRON/USDT pool verification failed";
  }
 }
 if (published) return { ...published, priceUsd: null, priceUsdt: published.priceUsdt, unavailableReason: discoveryError || null };
 return {
  priceUsd: null, priceUsdt: null, source: "unavailable", updatedAt: null,
  verificationLevel: "unavailable", independentSources: [], quoteCurrency: null,
  oracleEligible: false, oraclePublished: false, onChainVerified: false,
  unavailableReason: discoveryError || "No direct TRON/USDT pool passed cross-provider and on-chain verification"
 };
}

export async function getResolvedTokenMarketPrice(args) {
 const { contractAddress, network, config } = args;
 const key = String(contractAddress || "").trim().toLowerCase();
 if (!key) throw new TypeError("A token contract address is required for market-price resolution");
 return cachedProviderRead(
  `verified-market-price:${config?.network || network}:${key}`,
  () => resolveTokenMarketPrice(args)
 );
}

export const getPublicMarketPools=asyncHandler(async(req,res)=>{
 const contractAddress=String(req.params.contractAddress||"").trim();
 const network=String(req.query.network||process.env.TRON_NETWORK||"").trim();
 if(!network)return res.status(400).json({message:"A configured TRON network is required"});
 const {tronWeb,config,contractAddress:verifiedAddress}=await getTokenContract(contractAddress,network,{enforceAllowlist:false});
 if(!validAddress(tronWeb,verifiedAddress))return res.status(400).json({message:"Valid TRC-20 contract address required"});
 const discovery=await discoverUsdtPoolCandidates({contractAddress:verifiedAddress,network:config.network});
 const onChainVerification=await verifyUsdtPoolCandidatesOnChain({
  contractAddress:verifiedAddress,network:config.network,candidatePools:discovery.pools,tronWeb,
  factoryConfigJson:getNetworkEnvValue("TRON_DEX_FACTORY_ADDRESSES_JSON",config.network,"[]")
 });
 const verifiedByAddress=new Map(onChainVerification.pools.map(pool=>[String(pool.poolAddress||"").toLowerCase(),pool]));
 const pools=discovery.pools.map(pool=>({...pool,onChainVerification:verifiedByAddress.get(String(pool.poolAddress||"").toLowerCase())||null}));
 res.set("Cache-Control","public, max-age=15, stale-while-revalidate=30");
 res.json({network:config.network,chainId:config.chainId,contractAddress:verifiedAddress,...discovery,
  pools,onChainVerification,oracleEligible:false});
});

export const getTokenMetadata=asyncHandler(async(req,res)=>{
 const{config,contract,contractAddress,tokenConfig,readFallbackContract}=await getTokenContract(req.query.contractAddress,req.query.network,{enforceAllowlist:false});
 const readWithFallback=async read=>{
  try{return await read(contract);}
  catch(primaryError){
   if(!readFallbackContract)throw primaryError;
   try{return await read(readFallbackContract);}
   catch(fallbackError){
    const combined=new Error("Both configured TRON providers failed to read this token's metadata.");
    combined.cause=fallbackError;combined.rpcCause=primaryError;combined.fallbackCause=fallbackError;
    throw combined;
   }
  }
 };
 let decimalsRaw;
 try {
  decimalsRaw=await readWithFallback(readContract=>readTokenDecimals(readContract,config,contractAddress,tokenConfig));
 } catch(cause) {
  const error=new Error("Token decimals could not be read. Confirm this contract is deployed on the selected TRON network and implements the standard TRC-20 decimals() method.");
  error.status=502;error.expose=true;error.cause=cause;
  error.providerDiagnostic=getProviderFailureDiagnostic(cause.rpcCause||cause,config.fullHost,"token_metadata_decimals");
  if(cause.fallbackCause)error.fallbackDiagnostic=getProviderFailureDiagnostic(cause.fallbackCause,config.apiUrl,"token_metadata_decimals_fallback");
  throw error;
 }
 const decimals=Number(decimalsRaw);
 if(!Number.isInteger(decimals)||decimals<0||decimals>30)throw new Error("Contract returned invalid token decimals");
 if(tokenConfig?.decimals!=null&&Number(tokenConfig.decimals)!==decimals){
  const error=new Error("Configured decimals do not match the contract's on-chain decimals. Correct this token's decimals in TRON_TOKENS_JSON.");
  error.status=409;throw error;
 }
 let symbol=tokenConfig?.symbol||"TOKEN",name=tokenConfig?.name||"Token";
 [symbol,name]=await Promise.all([
  readWithFallback(readContract=>readContract.symbol().call()).catch(()=>symbol),
  readWithFallback(readContract=>readContract.name().call()).catch(()=>name)
 ]);
 res.json({network:config.network,chainId:config.chainId,contractAddress,name,symbol,decimals});
});
export const getTokenRegistry=asyncHandler(async(req,res)=>{
 // The registry is also the dashboard balance source. Keep it available when
 // optional on-chain metadata reads are disabled; configured token labels are
 // used as fallbacks below, while balance reads retain their own permission.
 const config=getNetworkConfig(req.query.network);
 const walletWeb=getTronWeb(config.network);
 const walletAddress=resolvePublicReadAddress(req,walletWeb,req.query.address);
 const configuredTokens=getConfiguredTokens(config.network);
 const userTokens=Array.isArray(req.user?.customTokens)?req.user.customTokens.filter(item=>String(item.network||"")===config.network):[];
 const tokenByAddress=new Map();
 const normalizeAddress=value=>{
  try{return walletWeb.address.toHex(String(value||"")).toLowerCase();}
  catch{return "";}
 };
 for(const item of [...configuredTokens,...userTokens]){
  const key=normalizeAddress(item.contractAddress);
  if(key&&!tokenByAddress.has(key))tokenByAddress.set(key,{...item});
 }
 let discoveryError=null;
 let discoveredCount=0;
 let discoveredHoldings=[];
 try{
  const discovered=await getAccountTokenHoldings(walletAddress,config.network);
  discoveredHoldings=discovered.tokens||[];
  for(const holding of discoveredHoldings){
   const key=normalizeAddress(holding.contractAddress);
   if(!key)continue;
   const existing=tokenByAddress.get(key);
   if(existing)existing.rawBalance=holding.rawBalance;
   else tokenByAddress.set(key,{contractAddress:holding.contractAddress,rawBalance:holding.rawBalance});
   discoveredCount++;
  }
 }catch(error){
  discoveryError=getProviderFailureDiagnostic(error,config.historyApiUrl||config.apiUrl,"trc20_holdings_discovery");
 }
 const items=[];
 const registryEntries=[...tokenByAddress.values()];
 let indexedTokenInfo=new Map();
 try {
  indexedTokenInfo=await getTrc20TokenInfo(registryEntries.map(item=>item.contractAddress),config.network);
 } catch(error) {
  // Metadata can still come from the contract RPC or explicit registry
  // decimals. Keep the account index balances usable if this optional
  // metadata endpoint is temporarily unavailable.
  console.warn("TRC-20 indexed metadata lookup unavailable:", error.message);
 }
 // Read a small batch of contracts concurrently. Serial reads make wallets
 // with many holdings painfully slow; an unbounded Promise.all can trigger
 // provider 429s. Three contracts keeps refreshes responsive without flooding
 // the configured RPC/REST providers.
 const registryConcurrency=3;
 for(let offset=0;offset<registryEntries.length;offset+=registryConcurrency){
  const batch=registryEntries.slice(offset,offset+registryConcurrency);
  const batchItems=await Promise.all(batch.map(async item=>{
   try{
    const {tronWeb,contract,contractAddress,tokenConfig,readFallbackContract}=await getTokenContract(item.contractAddress,config.network,{enforceAllowlist:false});
    const readWithFallback=async read=>{
     try{return await read(contract);}
     catch(primaryError){
      if(!readFallbackContract)throw primaryError;
      try{return await read(readFallbackContract);}
      catch(fallbackError){
       const combined=new Error("Configured TRON RPC and REST-compatible read provider both failed for this token.");
       combined.cause=fallbackError;combined.rpcCause=primaryError;combined.fallbackCause=fallbackError;
       throw combined;
      }
     }
    };
    const userCustomToken=findUserCustomToken(userTokens,contractAddress,config.network,tronWeb);
    const indexedMetadata=indexedTokenInfo.get(tronWeb.address.toHex(contractAddress).toLowerCase())||null;
    // Live address-based market quotes are inherited; manual estimates are excluded.
    const priceConfig=marketPriceConfigFor({tokenConfig,customToken:userCustomToken,network:config.network,config});
    if(!validAddress(tronWeb,walletAddress)){
     const error=new Error("Valid TRON wallet address required");
     error.status=400;
     throw error;
    }
    // The indexer discovers candidate contracts only. Every balance is read
    // directly from the selected chain provider before it reaches the UI.
    const [chainDecimals,symbol,name,balanceResult]=await Promise.all([
     readWithFallback(readContract=>readTokenDecimals(readContract,config,contractAddress,tokenConfig,item.decimals??indexedMetadata?.decimals)),
     readWithFallback(readContract=>readContract.symbol().call()).catch(()=>tokenConfig?.symbol||item.symbol||indexedMetadata?.symbol||"TOKEN"),
     readWithFallback(readContract=>readContract.name().call()).catch(()=>tokenConfig?.name||item.name||indexedMetadata?.name||"Token"),
     (async()=>{
      try {
       return {raw:await cachedProviderRead(`trc20:${config.network}:${contractAddress.toLowerCase()}:${walletAddress.toLowerCase()}`,()=>readWithFallback(readContract=>readContract.balanceOf(walletAddress).call())),source:"rpc"};
      } catch(rpcError) {
       // The registry already fetched the account index. Use that exact
       // contract row as an independent raw-balance fallback instead of
       // discarding a known on-chain holding when constant-call RPC is down.
       const indexedRaw=String(item.rawBalance??"").trim();
       if(!/^\d+$/.test(indexedRaw)) throw rpcError;
       return {raw:indexedRaw,source:"account_index"};
      }
     })()
    ]);
    const decimals=Number(chainDecimals);
    if(!Number.isInteger(decimals)||decimals<0||decimals>30)throw new Error("Contract returned invalid token decimals");
    const mismatch=tokenConfig?.decimals!=null&&Number(tokenConfig.decimals)!==decimals;
    let price;
    try { price=await getResolvedTokenMarketPrice({contractAddress,network:config.network,tokenConfig:priceConfig,tronWeb,config}); }
    catch(error) {
     console.warn("Token market-price lookup unavailable:", error.message);
     price={priceUsd:null,source:tokenConfig?.priceSource||"none",updatedAt:null,unavailableReason:"Market-price provider is temporarily unavailable"};
    }
    let fallbackValuation=null;
    try {
     fallbackValuation=await resolveFallbackTokenValuation({
      rawBalance:balanceResult.raw,decimals,network:config.network,config,price,customToken:userCustomToken
     });
    } catch(error) {
     console.warn("USDT reference valuation unavailable for token registry:",error.message);
    }
    const operatorQuote=await readPublishedOperatorQuote({tronWeb,config,tokenAddress:contractAddress});
    let operatorQuoteValuation=null;
    if(operatorQuote){
     try{
      const reference=await getUsdtUsdReference(config.network);
      const estimate=calculateFallbackValuation({
       rawBalance:balanceResult.raw,decimals,
       tokenUsdtAssumption:operatorQuote.priceUsdtPerToken,
       usdtUsdPrice:reference.available?reference.priceUsd:null,
       referenceSource:reference.source,referenceUpdatedAt:reference.updatedAt,
       marketQuote:true
      });
      operatorQuoteValuation=estimate?{
       ...estimate,configured:false,source:"on-chain-operator-quote",
       status:"operator-quote-estimate",classification:"operator_quote",
       verifiedAsMarketPrice:false,redeemable:false,valuationOnly:true
      }:null;
     }catch(error){console.warn("Operator quote USD conversion unavailable for token registry:",error.message);}
    }
    return {
     contractAddress,name,symbol,decimals,configuredDecimals:tokenConfig?.decimals??null,
     decimalsMatch:!mismatch,priceSource:price.source,marketPriceUsd:price.priceUsd,marketPriceUsdt:price.priceUsdt||null,
     priceCurrency:price.priceUsd!=null?"USD":price.priceUsdt!=null?"USDT":null,
     priceUpdatedAt:price.updatedAt,priceUnavailableReason:price.unavailableReason||null,
     priceVerificationLevel:price.verificationLevel||"unavailable",
     priceIndependentSources:price.independentSources||[],pricePoolAddress:price.poolAddress||null,
     priceOracleAddress:price.oracleAddress||operatorQuote?.oracleAddress||null,
     operatorQuote,operatorQuoteValuation,
     operatorEstimatedUsdValue:operatorQuoteValuation?.estimatedUsdValue||null,
     symbolMatchesCanonicalUsdt:String(symbol||"").trim().toUpperCase()==="USDT",
     isCanonicalUsdtContract:normalizeAddress(contractAddress)===normalizeAddress(CANONICAL_TRON_USDT),
     canonicalQuoteTokenAddress:CANONICAL_TRON_USDT,
     oraclePublished:price.oraclePublished===true,onChainVerified:price.onChainVerified===true,
     rawBalance:balanceResult.raw.toString(),balance:formatUnits(balanceResult.raw,decimals),
     balanceReadSource:balanceResult.source,
     balanceAvailable:true,available:true,
     usdValue:formatUsdValue(balanceResult.raw,decimals,price.priceUsd),
     usdtValue:price.priceUsdt==null?null:formatUsdValue(balanceResult.raw,decimals,price.priceUsdt).replace("$","")+" USDT",
     fallbackValuation,estimatedUsdValue:fallbackValuation?.estimatedUsdValue||null,
     estimatedUsdtValue:fallbackValuation?.estimatedUsdtValue||null
    };
   }catch(error){
    const diagnostics=readFailureDiagnostics(error,config,"trc20_token_registry");
    return {
     contractAddress:item.contractAddress,name:item.name||null,symbol:item.symbol||null,
     decimals:item.decimals,available:false,balanceAvailable:false,
     balanceError:error.status===403?error.message:diagnostics.providerDiagnostic.summary,
     error:error.status===403?error.message:diagnostics.providerDiagnostic.summary,
     balanceProviderDiagnostic:diagnostics,
     providerDiagnostic:diagnostics.providerDiagnostic,
     fallbackProviderDiagnostic:diagnostics.fallbackProviderDiagnostic
    };
   }
  }));
  items.push(...batchItems);
 }
 res.json({
  network:config.network,chainId:config.chainId,address:walletAddress||null,tokens:items,
  discovery:{available:discoveryError==null,source:"tron-account-indexer",discoveredCount,providerDiagnostic:discoveryError},
  customTokenRegistrationEnabled:true
 });
});
export const resolveCustomTokenValuation = (body = {}) => {
 const hasExplicitPrice=Object.prototype.hasOwnProperty.call(body,"priceUsd");
 let priceUsd=null,priceSource="none",priceIsExplicit=false;
 if(hasExplicitPrice){priceUsd=String(body.priceUsd??"").trim();if(!/^\d+(?:\.\d{1,8})?$/.test(priceUsd)){const error=new Error("priceUsd must be a non-negative decimal with up to 8 decimal places");error.status=400;throw error;}priceSource="operator-configured";priceIsExplicit=true;}
 let fallbackPriceUsdt=null;
 if(Object.prototype.hasOwnProperty.call(body,"fallbackPriceUsdt")){const raw=String(body.fallbackPriceUsdt??"").trim();if(raw){if(!/^\d+(?:\.\d{1,8})?$/.test(raw)||BigInt(raw.replace(".",""))<=0n){const error=new Error("fallbackPriceUsdt must be a positive decimal with up to 8 decimal places");error.status=400;throw error;}fallbackPriceUsdt=raw;}}
 return {priceSource,priceUsd,priceIsExplicit,fallbackPriceUsdt};
};
export const registerCustomToken=asyncHandler(async(req,res)=>{
 const config=getNetworkConfig();
 const web=getTronWeb(config.network);
 const contractAddress=String(req.body?.contractAddress||"").trim();
 if(!validAddress(web,contractAddress))return res.status(400).json({message:"A valid TRON token contract address is required"});
 const normalized=web.address.toHex(contractAddress).toLowerCase();
 const user=await User.findById(req.user?._id||req.user?.id);
 if(!user)return res.status(404).json({message:"Authenticated user was not found"});
 const existing=(user.customTokens||[]).find(item=>String(item.network||"")===config.network&&web.address.toHex(item.contractAddress).toLowerCase()===normalized);
 if(existing){
  if(Object.prototype.hasOwnProperty.call(req.body||{},"priceUsd")||Object.prototype.hasOwnProperty.call(req.body||{},"fallbackPriceUsdt")){
    const valuation=resolveCustomTokenValuation(req.body||{});
    if(Object.prototype.hasOwnProperty.call(req.body||{},"priceUsd")){existing.priceSource=valuation.priceSource;existing.priceUsd=valuation.priceUsd;existing.priceIsExplicit=valuation.priceIsExplicit;}
    if(Object.prototype.hasOwnProperty.call(req.body||{},"fallbackPriceUsdt"))existing.fallbackPriceUsdt=valuation.fallbackPriceUsdt;
    await user.save();
   }
  return res.status(200).json({message:"Token is already registered",token:existing});
 }
 let verifiedAddress,decimalsRaw,symbol,name;
 try{
  const loaded=await getTokenContract(contractAddress,config.network,{enforceAllowlist:false});
  verifiedAddress=loaded.contractAddress;
  let indexedMetadata=null;
  try {
   const metadata=await getTrc20TokenInfo([verifiedAddress],config.network);
   indexedMetadata=metadata.get(web.address.toHex(verifiedAddress).toLowerCase())||null;
  } catch {
   // The contract RPC remains the primary metadata source. The indexed
   // metadata API is a read-only fallback when constant-call RPC is down.
  }
  const readWithFallback=async read=>{
   try{return await read(loaded.contract);}
   catch(primaryError){
    if(!loaded.readFallbackContract)throw primaryError;
    try{return await read(loaded.readFallbackContract);}
    catch(fallbackError){
     const combined=new Error("Both configured TRON providers failed to verify this token's metadata.");
     combined.cause=fallbackError;combined.rpcCause=primaryError;combined.fallbackCause=fallbackError;
     throw combined;
    }
   }
  };
  [decimalsRaw,symbol,name]=await Promise.all([
   // Use verified on-chain decimals when available, otherwise honor the
   // explicitly configured per-contract decimals from TRON_TOKENS_JSON.
   readWithFallback(contract=>readTokenDecimals(contract,config,verifiedAddress,loaded.tokenConfig,indexedMetadata?.decimals)).catch(error=>indexedMetadata?.decimals??Promise.reject(error)),
   typeof loaded.contract.symbol==="function"?readWithFallback(contract=>contract.symbol().call()).catch(()=>String(loaded.tokenConfig?.symbol||indexedMetadata?.symbol||"")):Promise.resolve(String(loaded.tokenConfig?.symbol||indexedMetadata?.symbol||"")),
   typeof loaded.contract.name==="function"?readWithFallback(contract=>contract.name().call()).catch(()=>String(loaded.tokenConfig?.name||indexedMetadata?.name||"")):Promise.resolve(String(loaded.tokenConfig?.name||indexedMetadata?.name||""))
  ]);
 }catch(cause){
  if(cause.status===400||cause.status===403||cause.status===404)throw cause;
  const error=new Error("Custom TRC-20 registration could not verify contract metadata on the configured network.");
  error.status=Number(cause.status)===429?429:502;
  error.expose=true;error.cause=cause;
  error.providerDiagnostic=cause.providerDiagnostic||getProviderFailureDiagnostic(cause,config.fullHost,"custom_token_registration");
  if(cause.retryAfter)error.retryAfter=cause.retryAfter;
  throw error;
 }
 const decimals=Number(decimalsRaw);
 if(!Number.isInteger(decimals)||decimals<0||decimals>30)return res.status(422).json({message:"Contract returned invalid TRC-20 decimals"});
 const valuation=resolveCustomTokenValuation(req.body||{});
 const token={network:config.network,contractAddress:verifiedAddress,name:String(name||""),symbol:String(symbol||""),decimals,priceSource:valuation.priceSource,priceUsd:valuation.priceUsd,priceIsExplicit:valuation.priceIsExplicit,fallbackPriceUsdt:valuation.fallbackPriceUsdt,addedAt:new Date()};
 user.customTokens.push(token);
 await user.save();
 return res.status(201).json({message:"Custom TRC-20 token registered",token});
});

export const getWalletCapabilities=asyncHandler(async(req,res)=>{
 const { getAvailableNetworkProfiles } = await import("../services/tronService.js");
 let availableNetworks=[];
 let config;
 try {
  availableNetworks=getAvailableNetworkProfiles();
  const requested=String(req.query.network||"").trim();
  const activeProfile=availableNetworks.find(item=>requested&&String(item.network).toLowerCase()===requested.toLowerCase()) ||
    availableNetworks.find(item=>item.selected) || availableNetworks.find(item=>item.enabled) || availableNetworks[0] || null;
  const selected=activeProfile?.network || "";
  if(!selected) {
   const message=availableNetworks.length?"No enabled network is selected":"No network profiles are configured";
   return res.status(200).json({
    network:null,chainId:null,configurationReady:false,
    configurationError:message,message,availableNetworks,capabilities:null
   });
  }
  config=getNetworkConfig(selected);
  // Capability discovery must describe feature policy, not perform provider
  // authentication validation. A malformed/expired API header must not stop
  // Flutter from issuing balance/metadata requests or hide their real upstream
  // diagnostic behind configurationReady=false. Provider headers are validated
  // by the actual RPC/history operation and reported on that operation.
 } catch(error) {
  // Capabilities discovery must remain readable even when the operator's
  // profile JSON is malformed or incomplete. Never expose provider secrets.
  const status=error.status===403?403:200;
  return res.status(status).json({
   network:null,chainId:null,configurationReady:false,
   configurationError:error.message,message:error.message,
   availableNetworks,capabilities:null
  });
 }
 const feeLimitConfigured=config.feeLimit!=null;
 // Capability flags mirror the per-network permissions enforced by transaction preparation.
 const tokenActionEnabled={
  transfer:networkFeatureEnabled("TRON_TRANSFER_ENABLED",config.network,false),
  tokenWithdraw:networkFeatureEnabled("TRON_TOKEN_WITHDRAW_ENABLED",config.network,false),
  approve:networkFeatureEnabled("TRON_APPROVE_ENABLED",config.network,false),
  transferFrom:networkFeatureEnabled("TRON_TRANSFER_FROM_ENABLED",config.network,false),
  mint:networkFeatureEnabled("TRON_MINT_ENABLED",config.network,false),
  burn:networkFeatureEnabled("TRON_BURN_ENABLED",config.network,false)
 };
 const anyTokenWriteEnabled=Object.values(tokenActionEnabled).some(Boolean);
 const tokenWriteReadiness=getTokenWriteReadiness({writesEnabled:anyTokenWriteEnabled,feeLimitConfigured});
 const vexaswapFactoryAddress=String(process.env.TRON_VEXASWAP_FACTORY_ADDRESS||"").trim();
 const vexaswapRouterAddress=String(process.env.TRON_VEXASWAP_ROUTER_ADDRESS||"").trim();
 let vexaswapConfigured=false;
 if(networkFeatureEnabled("TRON_VEXASWAP_ENABLED",config.network,false)&&vexaswapFactoryAddress&&vexaswapRouterAddress){
  try{const swapWeb=getTronWeb(config.network);vexaswapConfigured=swapWeb.isAddress(vexaswapFactoryAddress)&&swapWeb.isAddress(vexaswapRouterAddress);}catch{vexaswapConfigured=false;}
 }
 const vexaswapSwap=vexaswapConfigured&&feeLimitConfigured&&networkFeatureEnabled("TRON_VEXASWAP_SWAP_ENABLED",config.network,false);
 const vexaswapPoolCreate=vexaswapConfigured&&feeLimitConfigured&&networkFeatureEnabled("TRON_VEXASWAP_POOL_CREATE_ENABLED",config.network,false);
 const vexaswapLiquidity=vexaswapConfigured&&feeLimitConfigured&&networkFeatureEnabled("TRON_VEXASWAP_LIQUIDITY_ENABLED",config.network,false);
 const vexaswapLiquidityWithdraw=vexaswapConfigured&&feeLimitConfigured&&networkFeatureEnabled("TRON_VEXASWAP_LIQUIDITY_WITHDRAW_ENABLED",config.network,false);
 res.json({
  network:config.network,
  chainId:config.chainId,
  configurationReady:true,
  configurationError:null,
  networkType:config.networkKind,
  provider:new URL(config.fullHost).hostname,
  rpcConfigured:true,
  historyApiConfigured:Boolean(config.historyApiUrl),
  contractConfigured:Boolean(config.contractAddress||String(process.env.TRON_TOKENS_JSON||"").trim()),
  feeLimitConfigured,
  tokenPriceSource:config.priceSource,
  tokenPriceConfigured:config.priceSource==="operator-configured"
    ?config.priceUsd!=null&&String(config.priceUsd).trim()!==""
    :["coingecko","geckoterminal"].includes(String(config.priceSource||"").toLowerCase())&&Boolean(config.priceNetwork)&&Boolean(String(process.env.TRON_TOKEN_PRICE_API_URL||"").trim()),
  networkEnabled:true,
  balanceRead:true,
  nativeBalanceRead:true,
  allowanceRead:true,
  tokenInfoRead:true,
  historyRead:Boolean(config.historyApiUrl),
  transactionVerify:true,
  walletConnect:Boolean(String(getNetworkEnvValue("TRON_DAPP_URL",config.network,"")||"").trim()&&String(getNetworkEnvValue("TRON_WALLET_CALLBACK_URL",config.network,"")||"").trim()),
  bandwidthRead:networkFeatureEnabled("TRON_BANDWIDTH_ENABLED",config.network),
  energyRead:networkFeatureEnabled("TRON_ENERGY_ENABLED",config.network),
  contractAllowlist:false,
  customTokenRegistration:true,
  writes:networkMasterFeatureEnabled("writes",config.network),
  tokenWrite:tokenWriteReadiness.enabled,
  tokenWriteReason:tokenWriteReadiness.reason,
  nativeWrite:networkFeatureEnabled("TRON_TRX_TRANSFER_ENABLED",config.network,false),
  transfer:feeLimitConfigured&&tokenActionEnabled.transfer,
  tokenWithdraw:feeLimitConfigured&&tokenActionEnabled.tokenWithdraw,
  trxTransfer:networkFeatureEnabled("TRON_TRX_TRANSFER_ENABLED",config.network,false),
  approve:feeLimitConfigured&&tokenActionEnabled.approve,
  transferFrom:feeLimitConfigured&&tokenActionEnabled.transferFrom,
  vexaswapEnabled:vexaswapConfigured,
  vexaswapSwap,
  vexaswapPoolCreate,
  vexaswapLiquidity,
  vexaswapLiquidityWithdraw,
  vexaswapFactoryAddress:vexaswapConfigured?vexaswapFactoryAddress:null,
  vexaswapRouterAddress:vexaswapConfigured?vexaswapRouterAddress:null,
  mint:feeLimitConfigured&&tokenActionEnabled.mint,
  burn:feeLimitConfigured&&tokenActionEnabled.burn,
  permissionSource:"wallet-owner-signature-and-on-chain-contract-rules",
  oracleWalletPublishing:isTronMainnetConfig(config.network,config) &&
    String(getNetworkEnvValue("TRON_ORACLE_WALLET_PUBLISHING_ENABLED",config.network,"false")).trim().toLowerCase()==="true" &&
    Boolean(String(getNetworkEnvValue("TRON_ORACLE_CONTRACT_ADDRESS",config.network,"")).trim()),
  multiNetworkProfiles:true
 });
});
export const getAllowance=asyncHandler(async(req,res)=>{
 const{spender}=req.query;
 const{tronWeb,config,contract,contractAddress,tokenConfig,readFallbackContract}=await getTokenContract(req.query.contractAddress,req.query.network,{enforceAllowlist:false});
 const owner=resolvePublicReadAddress(req,tronWeb,req.query.owner);
 if(!validAddress(tronWeb,spender))return res.status(400).json({message:"Valid spender address required"});
 const readWithFallback=async read=>{
  try{return await read(contract);}
  catch(primaryError){
   if(!readFallbackContract)throw primaryError;
   try{return await read(readFallbackContract);}
   catch(fallbackError){
    const combined=new Error("Both configured TRON providers failed to read this token allowance.");
    combined.cause=fallbackError;combined.rpcCause=primaryError;combined.fallbackCause=fallbackError;
    throw combined;
   }
  }
 };
 const[raw,dv]=await Promise.all([
  readWithFallback(readContract=>readContract.allowance(owner,spender).call()),
  readWithFallback(readContract=>readTokenDecimals(readContract,config,contractAddress,tokenConfig))
 ]);
 const decimals=Number(dv);
 if(!Number.isInteger(decimals)||decimals<0||decimals>30)throw new Error("Contract returned invalid token decimals");
 if(tokenConfig?.decimals!=null&&Number(tokenConfig.decimals)!==decimals){const error=new Error("Configured decimals do not match the contract's on-chain decimals");error.status=409;throw error;}
 res.json({network:config.network,contractAddress,rawAllowance:raw.toString(),allowance:formatUnits(raw,decimals),decimals});
});
export const getNativeBalance=asyncHandler(async(req,res)=>{
 const config=getNetworkConfig(req.query.network);
 const web=getTronWeb(config.network);
 // Native-balance lookup is a public chain read, matching the dashboard's
 // public-address flow. Transaction preparation remains wallet-bound.
 const address=resolvePublicReadAddress(req,web,req.query.address);
 const needBandwidth=networkFeatureEnabled("TRON_BANDWIDTH_ENABLED",config.network),needEnergy=networkFeatureEnabled("TRON_ENERGY_ENABLED",config.network);
 let balance;
 try {
  balance=await cachedProviderRead(
   `native:${config.network}:${address.toLowerCase()}`,
   ()=>readNativeTrxBalance({
    address,
    rpcRead:()=>web.trx.getBalance(address),
    restApiUrl:nativeBalanceRestUrl(config),
    restHeaders:getProviderHeaders(config.network,nativeBalanceRestUrl(config),"history")
   })
  );
 } catch(cause) {
  const error=new Error("Native TRX balance could not be read from the configured RPC or REST account endpoint.");
  error.status=Number(cause.status)===429||Number(cause.restCause?.status)===429||Number(cause.rpcCause?.status)===429?429:502;error.expose=true;error.cause=cause;
  const retryAfter=cause.retryAfter??cause.restCause?.retryAfter??cause.rpcCause?.retryAfter??
   cause.rpcCause?.response?.headers?.get?.("retry-after")??cause.rpcCause?.response?.headers?.["retry-after"]??null;
  if(retryAfter!=null)error.retryAfter=retryAfter;
  if(cause.restCause){
   error.providerDiagnostic=getProviderFailureDiagnostic(cause.restCause,nativeBalanceRestUrl(config),"native_balance_rest_fallback");
   error.rpcDiagnostic=getProviderFailureDiagnostic(cause.rpcCause,config.fullHost,"native_balance_rpc");
  }else{
   error.providerDiagnostic=getProviderFailureDiagnostic(cause.rpcCause||cause,config.fullHost,"native_balance");
  }
  throw error;
 }
 const sun=balance.sun;
 let resources={},resourceWarning=null;
 if(needBandwidth||needEnergy){
  try{resources=await web.trx.getAccountResources(address);}
  catch(error){resourceWarning="Account resource data is temporarily unavailable from the configured provider";}
 }
 const rawSun=BigInt(sun);
 const trx=(rawSun/1000000n).toString()+"."+(rawSun%1000000n).toString().padStart(6,"0");
 res.json({
  network:config.network,address,trxSun:sun,trx,balanceSource:balance.source,
  bandwidth:needBandwidth?{freeNetUsed:resources.freeNetUsed||0,freeNetLimit:resources.freeNetLimit||0,netUsed:resources.NetUsed||0,netLimit:resources.NetLimit||0}:null,
  energy:needEnergy?{energyUsed:resources.EnergyUsed||0,energyLimit:resources.EnergyLimit||0}:null,
  resourceWarning
 });
});
export const getHistory=asyncHandler(async(req,res)=>{
 const web=getTronWeb(req.query.network);
 // Account history is public chain data. Keep it consistent with public
 // balance reads; signed transaction actions still require the account wallet.
 const address=resolvePublicReadAddress(req,web,req.query.address);
 const limit=Math.max(1,Math.min(Number(req.query.limit)||20,100));
 const data=await getAccountHistory(address,limit,req.query.network);
 res.json({network:getNetworkConfig(req.query.network).network,address,...data});
});
export const getVexaSwapPool=asyncHandler(async(req,res)=>{
 const pool=await getVexaSwapPoolInfo({
  tokenA:req.query.tokenA,tokenB:req.query.tokenB,
  signerAddress:resolveAccountWallet(req,getTronWeb(req.query.network),req.query.signerAddress),
  network:req.query.network
 });
 res.json(pool);
});

export const getVexaSwapQuote=asyncHandler(async(req,res)=>{
 const web=getTronWeb(req.body?.network);
 const signerAddress=resolveAccountWallet(req,web,req.body?.signerAddress);
 const quote=await quoteVexaSwap({
  tokenIn:req.body?.tokenIn,tokenOut:req.body?.tokenOut,
  amountInRaw:req.body?.amountInRaw,network:req.body?.network,
  signerAddress
 });
 res.json({...quote,signerAddress});
});

export const prepareTransaction=asyncHandler(async(req,res)=>{
  // Keep compatibility with older Flutter clients that named the approve
  // action after a TronLink initiator method.
  const requestedAction=String(req.params.action||req.body?.action||"").trim();
  const action=["approveGeneralInitiator","approveGeneralInitiatorxhr","approveGeneralInitiatorXHR"].includes(requestedAction)?"approve":requestedAction;
  const supported=["transfer","token-withdraw","mint","burn","approve","transferFrom","trx-transfer","vexaswap","vexaswap-create-pool","vexaswap-add-liquidity","vexaswap-remove-liquidity"];
  if(!supported.includes(action)) return res.status(400).json({message:"Unsupported or missing transaction action. Use transfer, token-withdraw, mint, burn, approve, transferFrom, or trx-transfer."});
  // Enforce the same Render action switch advertised by capabilities before any unsigned transaction is built.
  assertNetworkWritesEnabled(action, req.body?.network);
  const result=action==="trx-transfer"
    ? await buildUnsignedTrxTransfer({...req.body,network:req.body?.network})
    : action==="vexaswap"
      ? await buildUnsignedVexaSwap({...req.body,network:req.body?.network})
      : action==="vexaswap-create-pool"
        ? await buildUnsignedVexaPoolCreation({...req.body,network:req.body?.network})
        : action==="vexaswap-add-liquidity"
          ? await buildUnsignedVexaAddLiquidity({...req.body,network:req.body?.network})
          : action==="vexaswap-remove-liquidity"
            ? await buildUnsignedVexaRemoveLiquidity({...req.body,network:req.body?.network})
            : await (async()=>{
        const config=getNetworkConfig(req.body?.network);
        return buildUnsignedTokenTransaction({...req.body,action,network:config.network});
      })();
  const walletWeb=getTronWeb(result.network);
  const registeredWallet=resolveAccountWallet(req,walletWeb,req.user.walletAddress);
  if(!result.signerAddress||walletWeb.address.toHex(result.signerAddress).toLowerCase()!==walletWeb.address.toHex(registeredWallet).toLowerCase()){
    return res.status(403).json({message:"Transaction signer must be the wallet registered to this authenticated account"});
  }
  const expiresAt=new Date(Date.now()+5*60*1000);
  if(!result.transaction?.txID||!result.transaction?.raw_data_hex||!result.transaction?.raw_data){
    return res.status(502).json({message:"TRON node returned an incomplete unsigned transaction; no signing authorization was stored"});
  }
  await PreparedTransaction.create({txID:result.transaction.txID,userId:req.user._id,action:result.action,network:result.network,chainId:result.chainId,signerAddress:result.signerAddress,contractAddress:result.contractAddress||null,
    operation:action==="approve"
      ?{spenderAddress:String(req.body?.spenderAddress||""),amountRaw:String(req.body?.amountRaw||"")}
      :action==="trx-transfer"?{
        recipientAddress:String(result.transaction.raw_data.contract?.[0]?.parameter?.value?.to_address||""),
        amountSun:String(result.transaction.raw_data.contract?.[0]?.parameter?.value?.amount||"")
      }
      :["transfer","token-withdraw","transferFrom","mint","burn"].includes(action)?{
        fromAddress:action==="mint"?"0x0000000000000000000000000000000000000000":action==="transferFrom"?String(req.body?.ownerAddress||""):registeredWallet,
        toAddress:action==="burn"?"0x0000000000000000000000000000000000000000":String(req.body?.recipientAddress||""),
        amountRaw:String(req.body?.amountRaw||"")
      }
      :action==="vexaswap"?{
        tokenIn:result.quote.tokenIn,tokenOut:result.quote.tokenOut,
        amountInRaw:result.quote.amountInRaw,quotedAmountOutRaw:result.quote.amountOutRaw,
        minAmountOutRaw:result.quote.minAmountOutRaw,path:result.quote.path,
        poolAddresses:result.quote.poolAddresses,slippageBps:result.quote.slippageBps,
        deadline:result.quote.deadline,routerAddress:result.contractAddress
      }:action.startsWith("vexaswap-")?result.operation:null,
    unsignedRawDataHex:String(result.transaction.raw_data_hex).toLowerCase(),
    unsignedRawData:result.transaction.raw_data,
    expiresAt});
  res.status(200).json(result);
});
export const createWalletConnect=asyncHandler(async(req,res)=>{const network=String(req.body?.network||"").trim()||null;getTronWeb(network);const c=getWalletDappConfig(network),actionId=randomUUID(),callbackToken=randomBytes(32).toString("base64url"),callbackUrl=new URL(c.callbackUrl);callbackUrl.searchParams.set("token",callbackToken);const expiresAt=new Date(Date.now()+5*60*1000);await WalletRequest.create({actionId,userId:req.user._id,action:"login",network:c.network,chainId:c.chainId,callbackTokenHash:createHash("sha256").update(callbackToken).digest("hex"),expiresAt});const request={url:c.dappUrl,callbackUrl:callbackUrl.toString(),dappName:process.env.TRON_DAPP_NAME||"VexaWallet",protocol:"TronLink",version:"1.0",chainId:c.chainId,action:"login",actionId};res.json({actionId,network:c.network,chainId:c.chainId,deepLink:createTronLinkDeepLink(request),expiresAt});});
export const createWalletSign=asyncHandler(async(req,res)=>{
  const {transaction,loginAddress,method,localSigning=false,signedTransaction}=req.body||{};
  const prepared=await PreparedTransaction.findOne({
    txID:String(transaction?.txID||""),userId:req.user._id
  }).select("+unsignedRawDataHex +unsignedRawData");
  if(!prepared)return res.status(404).json({message:"Prepared transaction was not found for this account"});
  const web=getTronWeb(prepared.network),c=localSigning?null:getWalletDappConfig(prepared.network);
  if(!validAddress(web,loginAddress))return res.status(400).json({message:"Valid connected wallet address required"});
  if(prepared.status!=="prepared"||prepared.expiresAt<=new Date())return res.status(409).json({message:"Prepared transaction is expired or no longer available for signing"});
  const authorization=validatePreparedWalletAuthorization({
    transaction,loginAddress,network:prepared.network,chainId:prepared.chainId,prepared,
    ownerAddressHex:web.address.toHex(loginAddress)
  });
  const contract=authorization.contract,v=authorization.value;
  if(contract.type==="TransferContract"){
    if(!web.isAddress(web.address.fromHex(v.to_address||""))||!/^[0-9]+$/.test(String(v.amount||""))||BigInt(v.amount)<=0n)return res.status(400).json({message:"Invalid native TRX transfer"});
  }else if(contract.type==="TriggerSmartContract"){
    if(!web.isAddress(web.address.fromHex(v.contract_address||"")))return res.status(400).json({message:"Invalid TRC20 contract address"});
    const target=web.address.fromHex(v.contract_address);
    if(prepared.contractAddress&&target.toLowerCase()!==String(prepared.contractAddress).toLowerCase())return res.status(403).json({message:"Transaction contract does not match the prepared operation"});
  }
  if(localSigning===true){
    if(!signedTransaction||typeof signedTransaction!=="object"||Array.isArray(signedTransaction)){
      return res.status(400).json({message:"A locally signed transaction payload is required"});
    }
    const checked=validateSignedTransaction({
      transaction:signedTransaction,
      prepared:prepared.toObject(),
      web,
      network:prepared.network,
      chainId:prepared.chainId,
      expectedTransaction:transaction
    });
    if(checked.txID!==String(transaction.txID).toLowerCase()){
      return res.status(400).json({message:"Local signature does not match the prepared transaction"});
    }
    const claimed=await PreparedTransaction.updateOne(
      {_id:prepared._id,userId:req.user._id,status:"prepared",expiresAt:{$gt:new Date()}},
      {$set:{status:"signed",failureReason:null}}
    );
    if(claimed.modifiedCount!==1){
      return res.status(409).json({message:"Prepared transaction is expired, already signed, or no longer available"});
    }
    return res.json({
      txID:checked.txID,
      network:prepared.network,
      chainId:prepared.chainId,
      status:"signed",
      localSigning:true
    });
  }
  // Atomically claim the prepared transaction so two concurrent signing
  // requests cannot create multiple wallet-approval requests for the same tx.
  const claimed=await PreparedTransaction.updateOne(
    {_id:prepared._id,userId:req.user._id,status:"prepared",expiresAt:{$gt:new Date()}},
    {$set:{status:"signing"}}
  );
  if(claimed.modifiedCount!==1)return res.status(409).json({message:"Prepared transaction is expired, already claimed, or no longer available for signing"});
  prepared.status="signing";
  const actionId=randomUUID(),callbackToken=randomBytes(32).toString("base64url"),callbackUrl=new URL(c.callbackUrl);
  callbackUrl.searchParams.set("token",callbackToken);
  const expiresAt=new Date(Date.now()+5*60*1000),methodName=String(method||"TRON contract transaction");
  try {
    await WalletRequest.create({actionId,userId:req.user._id,action:"sign",network:c.network,chainId:c.chainId,preparedTransactionId:prepared._id,callbackTokenHash:createHash("sha256").update(callbackToken).digest("hex"),signerAddress:loginAddress,txID:transaction.txID,method:methodName,expiresAt});
  } catch (error) {
    // Do not strand a prepared transaction in "signing" if request persistence fails.
    await PreparedTransaction.updateOne(
      {_id:prepared._id,userId:req.user._id,status:"signing"},
      {$set:{status:prepared.expiresAt>new Date()?"prepared":"expired"}}
    );
    throw error;
  }
  const request={url:c.dappUrl,callbackUrl:callbackUrl.toString(),dappName:process.env.TRON_DAPP_NAME||"VexaWallet",protocol:"TronLink",version:"1.0",chainId:c.chainId,action:"sign",actionId,loginAddress,signType:"signTransaction",method:methodName,data:JSON.stringify(transaction)};
  res.json({actionId,txID:transaction.txID,network:c.network,chainId:c.chainId,deepLink:createTronLinkDeepLink(request),expiresAt,status:"awaiting_wallet_approval"});
});
export const walletCallback=asyncHandler(async(req,res)=>{const{actionId,code,message,address,transactionHash,successful}=req.body||{},signedTransaction=req.body?.signedTransaction||req.body?.transaction||null,token=String(req.query.token||"");if(typeof actionId!=="string"||!/^[0-9a-f-]{36}$/i.test(actionId)||!Number.isInteger(Number(code))||token.length<32)return res.status(400).json({message:"Invalid wallet callback"});const record=await WalletRequest.findOne({actionId,status:"pending",expiresAt:{$gt:new Date()}}).select("+callbackTokenHash");if(!record)return res.status(404).json({message:"Wallet request not found or expired"});const suppliedHash=createHash("sha256").update(token).digest("hex");if(suppliedHash!==record.callbackTokenHash)return res.status(401).json({message:"Wallet callback token is invalid"});if(record.action==="login"&&Number(code)===0&&!validAddress(getTronWeb(record.network),address))return res.status(400).json({message:"Wallet returned an invalid TRON address"});if(transactionHash&&!/^[0-9a-f]{64}$/i.test(transactionHash))return res.status(400).json({message:"Invalid transaction hash"});
  if(record.action==="sign"&&Number(code)===0){if(!signedTransaction||typeof signedTransaction!=="object"||Array.isArray(signedTransaction))return res.status(400).json({message:"Wallet must return the signed transaction payload before broadcast"});if(String(signedTransaction.txID||"").toLowerCase()!==String(record.txID||"").toLowerCase())return res.status(400).json({message:"Signed transaction ID does not match the transaction approved by the app"});if(!Array.isArray(signedTransaction.signature)||signedTransaction.signature.length!==1||!/^[0-9a-f]{130}$/i.test(String(signedTransaction.signature[0]||"")))return res.status(400).json({message:"Wallet did not return one valid transaction signature"});if(String(transactionHash||record.txID||"").toLowerCase()!==String(record.txID||"").toLowerCase())return res.status(400).json({message:"Wallet callback transaction hash does not match the transaction approved by the app"});if(address&&String(address).toLowerCase()!==String(record.signerAddress||"").toLowerCase())return res.status(400).json({message:"Wallet callback signer does not match the authorized account"});}
  const approved=Number(code)===0&&(record.action!=="sign"||successful===true);
  const callback={code:Number(code),message:String(message||""),address:address||null,transactionHash:transactionHash||signedTransaction?.txID||null,signedTransaction:record.action==="sign"&&approved?signedTransaction:null,successful:approved,receivedAt:new Date()};
  // Claim the callback exactly once. Concurrent/replayed callbacks cannot overwrite
  // the first accepted wallet response or change a transaction's outcome.
  const claimed=await WalletRequest.updateOne(
    {_id:record._id,status:"pending",expiresAt:{$gt:new Date()},callbackTokenHash:suppliedHash},
    {$set:{callback,status:"callback_received"}}
  );
  if(claimed.modifiedCount!==1)return res.status(409).json({message:"Wallet callback was already processed or expired"});
  if(record.action==="sign"&&record.preparedTransactionId){
    await PreparedTransaction.updateOne({_id:record.preparedTransactionId,status:"signing"},{$set:{status:approved?"signed":"rejected"}});
  }
  res.json({accepted:true,actionId,status:approved?"callback_received":"rejected"});});
export const getWalletRequest=asyncHandler(async(req,res)=>{
  const record=await WalletRequest.findOne({actionId:req.params.actionId,userId:req.user._id});
  if(!record)return res.status(404).json({message:"Wallet request not found"});
  if(record.status==="pending"&&record.expiresAt<=new Date()){
    record.status="expired";
    await record.save();
    if(record.action==="sign"&&record.preparedTransactionId){
      const prepared=await PreparedTransaction.findOne({_id:record.preparedTransactionId,userId:req.user._id,status:"signing"});
      if(prepared){
        const nextStatus=prepared.expiresAt>new Date()?"prepared":"expired";
        await PreparedTransaction.updateOne(
          {_id:prepared._id,userId:req.user._id,status:"signing"},
          {$set:{status:nextStatus}}
        );
      }
    }
  }
  res.json({actionId:record.actionId,action:record.action,status:record.status,network:record.network,chainId:record.chainId,txID:record.txID,callback:record.callback,expiresAt:record.expiresAt});
});
export const broadcastPreparedTransaction=asyncHandler(async(req,res)=>{
  const txID=String(req.params.txID||"").toLowerCase();
  if(!/^[0-9a-f]{64}$/.test(txID))return res.status(400).json({message:"Invalid transaction ID"});
  const prepared=await PreparedTransaction.findOne({txID,userId:req.user._id}).select("+unsignedRawDataHex +unsignedRawData");
  if(!prepared)return res.status(404).json({message:"Prepared transaction was not found for this account"});
  const config=getNetworkConfig(prepared.network);
  if(prepared.chainId!==config.chainId)return res.status(409).json({message:"Prepared transaction belongs to a different configured network"});
  const transaction=req.body?.transaction;
  const web=getTronWeb(prepared.network);

  // A retry of an ambiguous broadcast first reconciles the exact txID against
  // both node views. If already known, never submit a new transaction.
  if(prepared.status==="broadcast_unknown"){
    const [confirmed,observed]=await Promise.all([
      web.trx.getConfirmedTransaction(txID).catch(()=>null),
      web.trx.getTransaction(txID).catch(()=>null)
    ]);
    if(confirmed?.txID||observed?.txID){
      await PreparedTransaction.updateOne(
        {_id:prepared._id,userId:req.user._id,status:"broadcast_unknown"},
        {$set:{status:"submitted",failureReason:null}}
      );
      return res.status(202).json({txID,network:prepared.network,status:"submitted",broadcast:true,reconciled:true});
    }
  }

  // Claim once before broadcasting. A retry after an ambiguous response may
  // only re-submit the same signed payload and therefore the same transaction
  // ID; TRON cannot execute a different payload under that ID.
  const allowedStatuses=prepared.status==="broadcast_unknown"?["broadcast_unknown"]:["signed"];
  const claim=await PreparedTransaction.updateOne(
    {_id:prepared._id,userId:req.user._id,status:{$in:allowedStatuses},expiresAt:{$gt:new Date()}},
    {$set:{status:"broadcasting"}}
  );
  if(claim.modifiedCount!==1)return res.status(409).json({message:"Transaction is expired, already submitted, or already being broadcast"});
  try{
    const persisted=prepared.toObject();
    if(!persisted.unsignedRawDataHex||!persisted.unsignedRawData){
      const error=new Error("This prepared transaction predates immutable payload protection. Prepare a new transaction before signing or broadcasting.");
      error.status=409;
      throw error;
    }
    const result=await broadcastSignedTransaction({
      transaction,
      prepared:{...persisted,status:"signed"},
      expectedTransaction:{txID:persisted.txID,raw_data_hex:persisted.unsignedRawDataHex,raw_data:persisted.unsignedRawData},
      web,network:config.network,chainId:config.chainId
    });
    await PreparedTransaction.updateOne({_id:prepared._id,status:"broadcasting"},{$set:{status:"submitted",failureReason:null}});
    return res.status(202).json(result);
  }catch(error){
    // If this was already ambiguous, keep it ambiguous unless the provider
    // definitively rejected it. Never downgrade it to a fresh signed state.
    const nextStatus=error.broadcastOutcomeUnknown
      ?"broadcast_unknown"
      :error.providerCode?"rejected"
      :prepared.status==="broadcast_unknown"?"broadcast_unknown":"signed";
    await PreparedTransaction.updateOne(
      {_id:prepared._id,status:"broadcasting"},
      {$set:{status:nextStatus,failureReason:error.message||"Broadcast failed"}}
    );
    throw error;
  }
});

export const verifyTransaction=asyncHandler(async(req,res)=>{
  const txID=String(req.params.txID||"").toLowerCase();
  if(!/^[0-9a-f]{64}$/.test(txID))return res.status(400).json({message:"Invalid transaction ID"});
  const prepared=await PreparedTransaction.findOne({txID,userId:req.user._id});
  if(!prepared)return res.status(404).json({message:"Transaction record not found for this account"});
  const config=getNetworkConfig(prepared.network);
  if(prepared.chainId!==config.chainId)return res.status(409).json({message:"Transaction network configuration differs from the network used when it was prepared",status:prepared.status});
  const web=getTronWeb(prepared.network);
  const confirmedTx=await web.trx.getConfirmedTransaction(txID).catch(()=>null);
  if(!confirmedTx?.txID){
    // Check the ordinary node view as well. A transaction can be accepted into
    // the pending/unconfirmed pool before it becomes solidified. This is still
    // pending, never a successful confirmation.
    const observedTx=await web.trx.getTransaction(txID).catch(()=>null);
    if(observedTx?.txID&&["broadcasting","broadcast_unknown"].includes(prepared.status)){
      await PreparedTransaction.updateOne(
        {_id:prepared._id,userId:req.user._id,status:{$in:["broadcasting","broadcast_unknown"]}},
        {$set:{status:"submitted",failureReason:null}}
      );
    }
    if(prepared.status==="confirmed"||prepared.status==="failed"){
      return res.json({txID,network:prepared.network,status:prepared.status,confirmed:prepared.status==="confirmed",finality:prepared.status==="confirmed"?"solidified":"failed",broadcastSeen:true,blockNumber:prepared.blockNumber??null});
    }
    return res.json({
      txID,network:prepared.network,status:"pending",confirmed:false,
      submissionStatus:observedTx?.txID?"submitted":prepared.status,
      finality:observedTx?.txID?"included_unconfirmed":"not_yet_observed",
      broadcastSeen:Boolean(observedTx?.txID),blockNumber:null
    });
  }
  if(String(confirmedTx.txID).toLowerCase()!==txID)return res.status(502).json({message:"Configured TRON node returned a mismatched transaction"});
  const contract=confirmedTx.raw_data?.contract?.[0];
  const value=contract?.parameter?.value||{};
  const actualContract=value.contract_address&&web.address.fromHex(value.contract_address);
  if(prepared.contractAddress&&actualContract&&actualContract!==prepared.contractAddress)return res.status(409).json({message:"Confirmed transaction contract does not match the prepared transaction"});
  const info=await web.trx.getTransactionInfo(txID);
  if(!info?.id||String(info.id).toLowerCase()!==txID)return res.status(502).json({message:"Confirmed transaction receipt is not available from the configured node"});
  const receiptResult=String(info.receipt?.result||confirmedTx.ret?.[0]?.contractRet||"").toUpperCase();
  let status=classifyConfirmedReceipt(receiptResult);
  let effectVerification=null;
  let vexaSwapEffect=null;
  if(status==="confirmed"&&prepared.action==="oracle-authorize-reporter"){
    try{
      const oracle=await web.contract([{
        constant:true,inputs:[{name:"reporter",type:"address"}],name:"reporters",
        outputs:[{name:"",type:"bool"}],stateMutability:"view",type:"function"
      }],prepared.contractAddress);
      const authorized=await oracle.reporters(prepared.signerAddress).call();
      const verified=authorized===true||String(authorized).toLowerCase()==="true";
      effectVerification={verified,reason:verified?null:"Confirmed transaction has not yet produced the expected reporter authorization state"};
      if(!verified)status="pending";
    }catch(error){
      effectVerification={verified:false,reason:error.message||"Reporter authorization could not be read back from the oracle"};
      status="pending";
    }
  }else if(status==="confirmed"&&prepared.action==="oracle-publish"){
    try{
      const oracle=await web.contract([{
        constant:true,inputs:[{name:"token",type:"address"}],name:"getPrice",
        outputs:[
          {name:"answer",type:"int256"},{name:"updatedAt",type:"uint256"},
          {name:"sourceCount",type:"uint16"},{name:"sourceDigest",type:"bytes32"},
          {name:"stale",type:"bool"}
        ],stateMutability:"view",type:"function"
      }],prepared.contractAddress);
      const published=await oracle.getPrice(prepared.operation.tokenAddress).call();
      const answer=String(published?.answer??published?.[0]??"0");
      const updatedAt=String(published?.updatedAt??published?.[1]??"0");
      const sourceCount=String(published?.sourceCount??published?.[2]??"0");
      const sourceDigest=String(published?.sourceDigest??published?.[3]??"").toLowerCase();
      const stale=published?.stale??published?.[4]??true;
      const verified=answer===String(prepared.operation.price)&&
        updatedAt===String(prepared.operation.observedAt)&&
        sourceCount===String(prepared.operation.sourceCount)&&
        sourceDigest===String(prepared.operation.sourceDigest).toLowerCase()&&
        !(stale===true||String(stale).toLowerCase()==="true");
      effectVerification={verified,answer,updatedAt,sourceCount,sourceDigest,
        reason:verified?null:"Confirmed transaction receipt does not yet match the expected fresh on-chain oracle answer"};
      if(!verified)status="pending";
    }catch(error){
      effectVerification={verified:false,reason:error.message||"Published oracle answer could not be read back"};
      status="pending";
    }
  }else if(status==="confirmed"&&prepared.action.startsWith("vexaswap")){
    try{
      if(prepared.action==="vexaswap"){
        vexaSwapEffect=verifyVexaSwapOutput({
          logs:info.log||[],web,operation:prepared.operation,
          signerAddress:prepared.signerAddress
        });
      }else if(prepared.action==="vexaswap-create-pool"){
        const pool=await getVexaSwapPoolInfo({
          tokenA:prepared.operation?.tokenA,tokenB:prepared.operation?.tokenB,
          signerAddress:prepared.signerAddress,network:prepared.network
        });
        vexaSwapEffect={verified:pool.exists===true,poolAddress:pool.poolAddress||null,reason:pool.exists?null:"Factory has not exposed the created pool yet"};
      }else if(prepared.action==="vexaswap-add-liquidity"){
        const previous=prepared.operation||{};
        const pool=await getVexaSwapPoolInfo({
          tokenA:previous.tokenA,tokenB:previous.tokenB,
          signerAddress:prepared.signerAddress,network:prepared.network
        });
        const increased=pool.exists===true&&
          BigInt(pool.reserve0Raw)>BigInt(previous.reserve0Raw||"0")&&
          BigInt(pool.reserve1Raw)>BigInt(previous.reserve1Raw||"0")&&
          BigInt(pool.totalSupplyRaw)>BigInt(previous.totalSupplyRaw||"0");
        vexaSwapEffect={verified:increased,poolAddress:pool.poolAddress||null,
          reserve0Raw:pool.reserve0Raw||null,reserve1Raw:pool.reserve1Raw||null,
          liquiditySupplyRaw:pool.totalSupplyRaw||null,
          reason:increased?null:"Pool reserves and LP supply have not yet reflected the confirmed liquidity deposit"};
      }else if(prepared.action==="vexaswap-remove-liquidity"){
        const previous=prepared.operation||{};
        const pool=await getVexaSwapPoolInfo({
          tokenA:previous.tokenA,tokenB:previous.tokenB,
          signerAddress:prepared.signerAddress,network:prepared.network
        });
        const decreased=pool.exists===true&&
          BigInt(pool.reserve0Raw)<BigInt(previous.reserve0Raw||"0")&&
          BigInt(pool.reserve1Raw)<BigInt(previous.reserve1Raw||"0")&&
          BigInt(pool.totalSupplyRaw)<BigInt(previous.totalSupplyRaw||"0");
        vexaSwapEffect={verified:decreased,poolAddress:pool.poolAddress||null,
          reserve0Raw:pool.reserve0Raw||null,reserve1Raw:pool.reserve1Raw||null,
          liquiditySupplyRaw:pool.totalSupplyRaw||null,
          reason:decreased?null:"Pool reserves and LP supply have not yet reflected the confirmed LP withdrawal"};
      }
    }catch(error){
      vexaSwapEffect={verified:false,reason:error.message||"VexaSwap effect could not be verified"};
    }
    if(!vexaSwapEffect?.verified)status="pending";
  }
  // Native TRX transfers must match the exact prepared sender, recipient,
  // and SUN amount in the solidified transaction payload.
  if(status==="confirmed"&&prepared.action==="trx-transfer"){
    effectVerification=verifyNativeTrxTransferEffect({
      transaction:confirmedTx,web,signerAddress:prepared.signerAddress,
      recipientAddress:prepared.operation?.recipientAddress,
      amountSun:prepared.operation?.amountSun
    });
    if(!effectVerification.verified)status="pending";
  }
  // A successful solidified APPROVE receipt is not enough by itself: verify
  // the actual allowance state against the exact amount prepared by this user.
  if(status==="confirmed"&&prepared.action==="approve"){
    const operation=prepared.operation||{};
    try{
      const {contract}=await getTokenContract(prepared.contractAddress,prepared.network,{enforceAllowlist:false});
      effectVerification=await verifyApprovalAllowance({
        contract,ownerAddress:prepared.signerAddress,
        spenderAddress:operation.spenderAddress,
        expectedAllowanceRaw:operation.amountRaw
      });
    }catch{
      // A provider outage is not proof that the approval effect failed. Keep
      // the solidified receipt pending until the allowance can be read.
      effectVerification={verified:false,reason:"The confirmed approval receipt is solidified, but the resulting allowance could not yet be read from the configured TRON provider"};
    }
    if(!effectVerification.verified)status="pending";
  }else if(status==="confirmed"&&["transfer","token-withdraw","transferFrom","mint","burn"].includes(prepared.action)){
    const operation=prepared.operation||{};
    effectVerification=verifyTrc20TransferEffect({
      logs:info.log||[],web,contractAddress:prepared.contractAddress,
      fromAddress:operation.fromAddress,toAddress:operation.toAddress,
      amountRaw:operation.amountRaw
    });
    if(!effectVerification.verified)status="pending";
  }
  if(status!=="pending"){
    const transactionUpdate={$set:{
      status,blockNumber:info.blockNumber??null,
      blockTimeStamp:info.blockTimeStamp?new Date(info.blockTimeStamp):null,
      failureReason:status==="failed"?(receiptResult||"CONTRACT_EXECUTION_FAILED"):null
    }};
    if(status==="confirmed"&&effectVerification?.verified&&["transfer","token-withdraw","transferFrom","mint","burn"].includes(prepared.action)){
      transactionUpdate.$set["operation.actualTransferAmountRaw"]=effectVerification.amountRaw;
      transactionUpdate.$set["operation.transferEffectVerifiedAt"]=new Date();
    }
    if(status==="confirmed"&&prepared.action==="trx-transfer"&&effectVerification?.verified){
      transactionUpdate.$set["operation.actualAmountSun"]=effectVerification.amountSun;
      transactionUpdate.$set["operation.transferEffectVerifiedAt"]=new Date();
    }
    if(status==="confirmed"&&prepared.action==="vexaswap"&&vexaSwapEffect?.verified){
      transactionUpdate.$set["operation.actualAmountOutRaw"]=vexaSwapEffect.amountOutRaw;
      transactionUpdate.$set["operation.actualOutputVerifiedAt"]=new Date();
    }
    if(status==="confirmed"&&prepared.action==="vexaswap-create-pool"&&vexaSwapEffect?.verified){
      transactionUpdate.$set["operation.poolAddress"]=vexaSwapEffect.poolAddress;
    }
    if(status==="confirmed"&&(prepared.action==="vexaswap-add-liquidity"||prepared.action==="vexaswap-remove-liquidity")&&vexaSwapEffect?.verified){
      transactionUpdate.$set["operation.verifiedReserve0Raw"]=vexaSwapEffect.reserve0Raw;
      transactionUpdate.$set["operation.verifiedReserve1Raw"]=vexaSwapEffect.reserve1Raw;
      transactionUpdate.$set["operation.verifiedLiquiditySupplyRaw"]=vexaSwapEffect.liquiditySupplyRaw;
    }
    await PreparedTransaction.updateOne({txID,userId:req.user._id},transactionUpdate);
    if(status==="confirmed"&&prepared.action==="oracle-publish"&&effectVerification?.verified){
      await OraclePublicationRequest.updateOne(
        {network:"mainnet",tokenAddress:web.address.toHex(prepared.operation.tokenAddress).toLowerCase()},
        {$set:{status:"published",publishedAt:new Date(),transactionId:txID,lastCheckedAt:new Date(),reason:null}}
      );
    }
    if(status==="confirmed")await User.updateOne({_id:req.user._id,"transactions.txID":{$ne:txID}},{$push:{transactions:{txID,network:prepared.network,contractAddress:actualContract||prepared.contractAddress||"native",status:"confirmed",timestamp:info.blockTimeStamp?new Date(info.blockTimeStamp):new Date()}}});
  }
  res.json({
    txID,network:prepared.network,status,confirmed:status==="confirmed",
    receiptStatus:classifyConfirmedReceipt(receiptResult),
    finality:status==="pending"?(effectVerification||vexaSwapEffect?"solidified_effect_pending":"solidified_receipt_pending"):status==="confirmed"?"solidified":"failed",
    effectVerification,vexaSwapEffect,
    actualAmountOutRaw:vexaSwapEffect?.verified?vexaSwapEffect.amountOutRaw:null,
    broadcastSeen:true,receiptResult:receiptResult||null,
    blockNumber:info.blockNumber??null,blockTimeStamp:info.blockTimeStamp??null
  });
});

export const listPreparedTransactions=asyncHandler(async(req,res)=>{
  const limit=Math.max(1,Math.min(Number(req.query.limit)||50,100));
  const records=await PreparedTransaction.find({userId:req.user._id})
    .sort({createdAt:-1}).limit(limit)
    .select("txID action network chainId signerAddress contractAddress status createdAt updatedAt expiresAt")
    .lean();
  res.json({network:process.env.TRON_NETWORK||null,transactions:records.map(record=>({
    transactionHash:record.txID,action:record.action,network:record.network,
    chainId:record.chainId,signerAddress:record.signerAddress,
    contractAddress:record.contractAddress,status:record.status,
    createdAt:record.createdAt,updatedAt:record.updatedAt,expiresAt:record.expiresAt
  }))});
});

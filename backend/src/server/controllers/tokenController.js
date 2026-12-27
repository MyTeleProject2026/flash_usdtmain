import { randomUUID, randomBytes, createHash } from "node:crypto";
import asyncHandler from "express-async-handler";
import User from "../models/User.js";
import WalletRequest from "../models/WalletRequest.js";
import PreparedTransaction from "../models/PreparedTransaction.js";
import { getNetworkConfig, getProviderHeaders, networkFeatureEnabled, networkMasterFeatureEnabled, getNetworkEnvValue, getTokenContract, getTronWeb, getAccountHistory, buildUnsignedTokenTransaction, buildUnsignedTrxTransfer, createTronLinkDeepLink, getWalletDappConfig, classifyConfirmedReceipt, verifyApprovalAllowance, getTokenActionFeatureFlag, getTokenWriteReadiness, assertBalanceWriteEnabled, assertNetworkWritesEnabled, getProviderFailureDiagnostic, getAccountTokenHoldings } from "../services/tronService.js";
import { validatePreparedWalletAuthorization } from "../services/walletAuthorization.js";
import { broadcastSignedTransaction, validateSignedTransaction } from "../services/signedTransactionBroadcaster.js";
import { getConfiguredTokens, getTokenMarketPrice, isUserRegisteredCustomToken } from "../services/tokenRegistry.js";
import { createProviderReadCache } from "../services/providerReadCache.js";
import { readNativeTrxBalance } from "../services/nativeTrxBalanceReader.js";
// Coalesce duplicate reads and cool down transient provider failures (429/5xx).
const cachedProviderRead=createProviderReadCache({successTtlMs:15000,failureCooldownMs:2000,maxFailureCooldownMs:30000,maxEntries:500});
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
const readTokenDecimals=async(contract,config,contractAddress,tokenConfig,registryDecimals=null)=>{
 const fallback=tokenConfig?.decimals??registryDecimals??(config.contractAddress===contractAddress?config.decimals:null);
 try{return await contract.decimals().call();}
 catch(error){if(fallback==null)throw error;return fallback;}
};
// User-added TRC-20 contracts may use the configured address-based market
// quote provider. Never copy the primary token's operator-entered fixed price
// onto another contract: only inherit a live market source (GeckoTerminal).
export const marketPriceConfigFor = ({ tokenConfig, customToken, network, globalMarketSource = null, globalPriceNetwork = null, globalPriceApiUrl = null }) => {
 const source = String(globalMarketSource ?? getNetworkEnvValue("TRON_TOKEN_PRICE_SOURCE", network, "none") ?? "none").trim().toLowerCase();
 const inheritedMarketSource = ["coingecko", "geckoterminal", "operator-configured"].includes(source) ? source : "none";
 const priceSource = tokenConfig?.priceSource && tokenConfig.priceSource !== "none"
  ? tokenConfig.priceSource
  : customToken?.priceSource && customToken.priceSource !== "none"
    ? customToken.priceSource
    : inheritedMarketSource;
 const needsMarketApi = ["coingecko", "geckoterminal"].includes(String(priceSource).toLowerCase());
 return {
  ...(tokenConfig || {}),
  ...(customToken || {}),
  network,
  priceSource,
  priceNetwork: tokenConfig?.priceNetwork || customToken?.priceNetwork ||
    (needsMarketApi ? (globalPriceNetwork ?? getNetworkEnvValue("TRON_TOKEN_PRICE_NETWORK", network, "")) : ""),
  priceApiUrl: tokenConfig?.priceApiUrl || customToken?.priceApiUrl ||
    (needsMarketApi ? (globalPriceApiUrl ?? getNetworkEnvValue("TRON_TOKEN_PRICE_API_URL", network, "")) : ""),
  priceUsd: tokenConfig?.priceUsd ?? customToken?.priceUsd ??
    (String(priceSource).toLowerCase() === "operator-configured"
      ? getNetworkEnvValue("TRON_TOKEN_PRICE_USD", network, null)
      : null)
 };
};

const hasAccountTokenHolding=async(address,contractAddress,network,tronWeb)=>{
 try{
  const target=tronWeb.address.toHex(contractAddress).toLowerCase();
  const holdings=await getAccountTokenHoldings(address,network);
  return (holdings.tokens||[]).some(item=>{
   try{return tronWeb.address.toHex(item.contractAddress).toLowerCase()===target&&BigInt(item.rawBalance)>0n;}
   catch{return false;}
  });
 }catch{return false;}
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
 if(!networkFeatureEnabled("TRON_BALANCE_READ_ENABLED", req.query.network))return res.status(403).json({message:"TRC-20 balance reads are disabled by Render environment settings"});
 const{tronWeb,config,contract,contractAddress,tokenConfig}=await getTokenContract(req.query.contractAddress,req.query.network,{enforceAllowlist:false});
 const address=resolvePublicReadAddress(req,tronWeb,req.query.address);
 const customToken=findUserCustomToken(req.user?.customTokens,contractAddress,config.network,tronWeb);
 const priceConfig=customToken
  ? marketPriceConfigFor({tokenConfig,customToken,network:config.network})
  : tokenConfig;
 const includeTokenInfo=networkFeatureEnabled("TRON_TOKEN_INFO_ENABLED", req.query.network);
 let raw=null,dv=null,sv=tokenConfig?.symbol||"TOKEN",nv=tokenConfig?.name||"Token";
 let balanceReadError=null,decimalsReadError=null;
 const [balanceResult,decimalsResult,symbolResult,nameResult]=await Promise.allSettled([
  cachedProviderRead(`trc20:${config.network}:${contractAddress.toLowerCase()}:${address.toLowerCase()}`,()=>contract.balanceOf(address).call()),
  readTokenDecimals(contract,config,contractAddress,tokenConfig),
  includeTokenInfo?contract.symbol().call():Promise.resolve(sv),
  includeTokenInfo?contract.name().call():Promise.resolve(nv)
 ]);
 if(balanceResult.status==="fulfilled")raw=balanceResult.value;
 else balanceReadError=getProviderFailureDiagnostic(balanceResult.reason,config.fullHost,"trc20_balance");
 if(decimalsResult.status==="fulfilled")dv=decimalsResult.value;
 else decimalsReadError=getProviderFailureDiagnostic(decimalsResult.reason,config.fullHost,"trc20_decimals");
 if(symbolResult.status==="fulfilled"&&symbolResult.value)sv=symbolResult.value;
 if(nameResult.status==="fulfilled"&&nameResult.value)nv=nameResult.value;
 const decimals=dv==null?null:Number(dv);
 if(decimals!=null&&(!Number.isInteger(decimals)||decimals<0||decimals>30))throw new Error("Contract returned invalid token decimals");
 if(decimals!=null&&tokenConfig?.decimals!=null&&Number(tokenConfig.decimals)!==decimals){
  const error=new Error("Configured decimals do not match the contract's on-chain decimals. Correct this token's decimals in TRON_TOKENS_JSON.");
  error.status=409;throw error;
 }
 // A configured operator valuation is independent of RPC balance availability.
 // Return it even when the provider is down, while never inventing a zero balance.
 let price;
 try { price=await getTokenMarketPrice({contractAddress,tokenConfig:priceConfig}); }
 catch(error) {
  console.warn("Token market-price lookup unavailable:", error.message);
  price={priceUsd:null,source:tokenConfig?.priceSource||"none",updatedAt:null,unavailableReason:"Market-price provider is temporarily unavailable"};
 }
 const balance=raw==null||decimals==null?null:formatUnits(raw,decimals);
 res.json({
  address,network:config.network,chainId:config.chainId,contractAddress,name:nv,symbol:sv,decimals,
  rawBalance:raw==null?null:raw.toString(),balance,balanceAvailable:raw!=null,
  balanceUnavailableReason:balanceReadError?.summary|| (decimalsReadError?.summary??null),
  balanceProviderDiagnostic:balanceReadError||decimalsReadError||null,
  marketPriceUsd:price.priceUsd,priceCurrency:"USD",
  priceSource:price.source,priceUpdatedAt:price.updatedAt,priceUnavailableReason:price.unavailableReason||null,
  usdValue:raw==null||decimals==null?null:formatUsdValue(raw,decimals,price.priceUsd)
 });
});
export const getTokenMetadata=asyncHandler(async(req,res)=>{
 if(!networkFeatureEnabled("TRON_TOKEN_INFO_ENABLED", req.query.network))return res.status(403).json({message:"Token metadata reads are disabled by Render environment settings"});
 const{config,contract,contractAddress,tokenConfig}=await getTokenContract(req.query.contractAddress,req.query.network,{enforceAllowlist:false});
 let decimalsRaw;
 try {
  decimalsRaw=await readTokenDecimals(contract,config,contractAddress,tokenConfig);
 } catch(cause) {
  const error=new Error("Token decimals could not be read. Confirm this contract is deployed on the configured TRON network, implements TRC-20 decimals(), or has its actual decimals configured in the token registry.");
  error.status=502;error.expose=true;error.cause=cause;
  error.providerDiagnostic=getProviderFailureDiagnostic(cause,config.fullHost,"token_metadata_decimals");
  throw error;
 }
 const decimals=Number(decimalsRaw);
 if(!Number.isInteger(decimals)||decimals<0||decimals>30)throw new Error("Contract returned invalid token decimals");
 if(tokenConfig?.decimals!=null&&Number(tokenConfig.decimals)!==decimals){
  const error=new Error("Configured decimals do not match the contract's on-chain decimals. Correct this token's decimals in TRON_TOKENS_JSON.");
  error.status=409;throw error;
 }
 let symbol=tokenConfig?.symbol||"TOKEN",name=tokenConfig?.name||"Token";
 if(networkFeatureEnabled("TRON_TOKEN_INFO_ENABLED", req.query.network)){
  [symbol,name]=await Promise.all([contract.symbol().call().catch(()=>symbol),contract.name().call().catch(()=>name)]);
 }
 res.json({network:config.network,chainId:config.chainId,contractAddress,name,symbol,decimals});
});
export const getTokenRegistry=asyncHandler(async(req,res)=>{
 // The registry is also the dashboard balance source. Keep it available when
 // optional on-chain metadata reads are disabled; configured token labels are
 // used as fallbacks below, while balance reads retain their own permission.
 const config=getNetworkConfig(req.query.network);
 const walletWeb=getTronWeb(config.network);
 const walletAddress=resolveAccountWallet(req,walletWeb,req.query.address);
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
 try{
  const discovered=await getAccountTokenHoldings(walletAddress,config.network);
  for(const holding of discovered.tokens||[]){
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
 for(const item of tokenByAddress.values()){
  try{
   const {tronWeb,contract,contractAddress,tokenConfig}=await getTokenContract(item.contractAddress,config.network,{enforceAllowlist:false});
   const userCustomToken=findUserCustomToken(userTokens,contractAddress,config.network,tronWeb);
   const priceConfig=userCustomToken
    ? marketPriceConfigFor({tokenConfig,customToken:userCustomToken,network:config.network})
    : tokenConfig;
   if(!validAddress(tronWeb,walletAddress)){
    return res.status(400).json({message:"Valid TRON wallet address required"});
   }
   // Metadata and balance reads for the authenticated account's holdings are
   // read-only operations. They do not require per-token registration or
   // transaction permission flags.
   const discoveredRaw=item.rawBalance==null?null:String(item.rawBalance);
   const [chainDecimals,symbol,name,rawBalance]=await Promise.all([
    readTokenDecimals(contract,config,contractAddress,tokenConfig,item.decimals),
    contract.symbol().call().catch(()=>tokenConfig?.symbol||item.symbol||"TOKEN"),
    contract.name().call().catch(()=>tokenConfig?.name||item.name||"Token"),
    discoveredRaw!=null
      ?Promise.resolve(discoveredRaw)
      :cachedProviderRead(`trc20:${config.network}:${contractAddress.toLowerCase()}:${walletAddress.toLowerCase()}`,()=>contract.balanceOf(walletAddress).call())
   ]);
   const decimals=Number(chainDecimals);
   if(!Number.isInteger(decimals)||decimals<0||decimals>30)throw new Error("Contract returned invalid token decimals");
   const mismatch=tokenConfig?.decimals!=null&&Number(tokenConfig.decimals)!==decimals;
   let price;
   try { price=await getTokenMarketPrice({contractAddress,tokenConfig:priceConfig}); }
   catch(error) {
    console.warn("Token market-price lookup unavailable:", error.message);
    price={priceUsd:null,source:tokenConfig?.priceSource||"none",updatedAt:null,unavailableReason:"Market-price provider is temporarily unavailable"};
   }
   const itemResult={contractAddress,name,symbol,decimals,configuredDecimals:tokenConfig?.decimals??null,decimalsMatch:!mismatch,priceSource:price.source,marketPriceUsd:price.priceUsd,priceUpdatedAt:price.updatedAt,priceUnavailableReason:price.unavailableReason||null};
   itemResult.rawBalance=rawBalance.toString();
   itemResult.balance=formatUnits(rawBalance,decimals);
   itemResult.usdValue=formatUsdValue(rawBalance,decimals,price.priceUsd);
   items.push(itemResult);
  }catch(error){
   items.push({contractAddress:item.contractAddress,name:item.name||null,symbol:item.symbol||null,decimals:item.decimals,available:false,error:error.status===403?error.message:"Token metadata or balance could not be loaded from the configured network"});
  }
 }
 res.json({
  network:config.network,chainId:config.chainId,address:walletAddress||null,tokens:items,
  discovery:{available:discoveryError==null,source:"tron-account-indexer",discoveredCount,providerDiagnostic:discoveryError},
  customTokenRegistrationEnabled:true
 });
});
export const registerCustomToken=asyncHandler(async(req,res)=>{
 const config=getNetworkConfig();
 const web=getTronWeb(config.network);
 const contractAddress=String(req.body?.contractAddress||"").trim();
 if(!validAddress(web,contractAddress))return res.status(400).json({message:"A valid TRON token contract address is required"});
 const normalized=web.address.toHex(contractAddress).toLowerCase();
 const user=await User.findById(req.user?._id||req.user?.id);
 if(!user)return res.status(404).json({message:"Authenticated user was not found"});
 const existing=(user.customTokens||[]).find(item=>String(item.network||"")===config.network&&web.address.toHex(item.contractAddress).toLowerCase()===normalized);
 if(existing)return res.status(200).json({message:"Token is already registered",token:existing});
 let verifiedAddress,decimalsRaw,symbol,name;
 try{
  const loaded=await getTokenContract(contractAddress,config.network,{enforceAllowlist:false});
  verifiedAddress=loaded.contractAddress;
  [decimalsRaw,symbol,name]=await Promise.all([
   loaded.contract.decimals().call(),
   typeof loaded.contract.symbol==="function"?loaded.contract.symbol().call().catch(()=>""):Promise.resolve(""),
   typeof loaded.contract.name==="function"?loaded.contract.name().call().catch(()=>""):Promise.resolve("")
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
 const configuredPriceSource=String(getNetworkEnvValue("TRON_TOKEN_PRICE_SOURCE",config.network,"none")||"none").trim().toLowerCase();
 const configuredPriceRaw=getNetworkEnvValue("TRON_TOKEN_PRICE_USD",config.network,null);
 const configuredPrice=configuredPriceRaw==null||String(configuredPriceRaw).trim()===""?null:String(configuredPriceRaw).trim();
 if(configuredPrice!=null&&!/^(?:\d+)(?:\.\d{1,8})?$/.test(configuredPrice)){
  const error=new Error("TRON_TOKEN_PRICE_USD must be a non-negative decimal with up to 8 decimal places");error.status=503;throw error;
 }
 const priceSource=["operator-configured","coingecko","geckoterminal"].includes(configuredPriceSource)?configuredPriceSource:"none";
 const token={network:config.network,contractAddress:verifiedAddress,name:String(name||""),symbol:String(symbol||""),decimals,priceSource,priceUsd:priceSource==="operator-configured"?configuredPrice:null,addedAt:new Date()};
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
 const enabled=(name,fallback=true)=>networkFeatureEnabled(name,config.network,fallback);
 const writesEnabled=networkMasterFeatureEnabled("TRON_WRITES_ENABLED",config.network,false);
 const tokenWritesEnabled=[
  "TRON_TRANSFER_ENABLED",
  "TRON_TOKEN_WITHDRAW_ENABLED",
  "TRON_APPROVE_ENABLED",
  "TRON_TRANSFER_FROM_ENABLED",
  "TRON_MINT_ENABLED",
  "TRON_BURN_ENABLED"
 ].some(name=>enabled(name,false));
 const feeLimitConfigured=config.feeLimit!=null;
 const tokenWriteReadiness=getTokenWriteReadiness({writesEnabled:tokenWritesEnabled,feeLimitConfigured});
 const tokenActionReady=name=>getTokenWriteReadiness({writesEnabled:tokenWritesEnabled,feeLimitConfigured,actionEnabled:enabled(name,false)}).enabled;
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
  networkEnabled:enabled("TRON_NETWORK_ENABLED",false),
  balanceRead:enabled("TRON_BALANCE_READ_ENABLED"),
  nativeBalanceRead:enabled("TRON_NATIVE_BALANCE_READ_ENABLED"),
  allowanceRead:enabled("TRON_ALLOWANCE_ENABLED"),
  tokenInfoRead:enabled("TRON_TOKEN_INFO_ENABLED"),
  historyRead:enabled("TRON_TRANSACTION_HISTORY_ENABLED"),
  transactionVerify:enabled("TRON_TRANSACTION_VERIFY_ENABLED"),
  walletConnect:enabled("TRON_WALLET_CONNECT_ENABLED",false),
  bandwidthRead:enabled("TRON_BANDWIDTH_ENABLED"),
  energyRead:enabled("TRON_ENERGY_ENABLED"),
  contractAllowlist:enabled("TRON_CONTRACT_ALLOWLIST_ENABLED",false),
  customTokenRegistration:true,
  writes:writesEnabled,
  tokenWrite:tokenWriteReadiness.enabled,
  tokenWriteReason:tokenWriteReadiness.reason,
  nativeWrite:enabled("TRON_TRX_TRANSFER_ENABLED",false),
  transfer:tokenActionReady("TRON_TRANSFER_ENABLED"),
  tokenWithdraw:tokenActionReady("TRON_TOKEN_WITHDRAW_ENABLED"),
  trxTransfer:enabled("TRON_TRX_TRANSFER_ENABLED",false),
  approve:tokenActionReady("TRON_APPROVE_ENABLED"),
  transferFrom:tokenActionReady("TRON_TRANSFER_FROM_ENABLED"),
  mint:tokenActionReady("TRON_MINT_ENABLED"),
  burn:tokenActionReady("TRON_BURN_ENABLED"),
  permissionSource:"render-environment",
  multiNetworkProfiles:true
 });
});
export const getAllowance=asyncHandler(async(req,res)=>{if(!networkFeatureEnabled("TRON_ALLOWANCE_ENABLED", req.query.network))return res.status(403).json({message:"Allowance reads are disabled by Render environment settings"});const{spender}=req.query;const{tronWeb,config,contract,contractAddress,tokenConfig}=await getTokenContract(req.query.contractAddress,req.query.network,{enforceAllowlist:false});const owner=resolvePublicReadAddress(req,tronWeb,req.query.owner);if(!validAddress(tronWeb,spender))return res.status(400).json({message:"Valid spender address required"});const[raw,dv]=await Promise.all([contract.allowance(owner,spender).call(),readTokenDecimals(contract,config,contractAddress,tokenConfig)]);const decimals=Number(dv);if(!Number.isInteger(decimals)||decimals<0||decimals>30)throw new Error("Contract returned invalid token decimals");if(tokenConfig?.decimals!=null&&Number(tokenConfig.decimals)!==decimals){const error=new Error("Configured decimals do not match the contract's on-chain decimals");error.status=409;throw error;}res.json({network:config.network,contractAddress,rawAllowance:raw.toString(),allowance:formatUnits(raw,decimals),decimals});});
export const getNativeBalance=asyncHandler(async(req,res)=>{
 if(!networkFeatureEnabled("TRON_NATIVE_BALANCE_READ_ENABLED", req.query.network))return res.status(403).json({message:"Native TRX balance reads are disabled by Render environment settings"});
 const config=getNetworkConfig(req.query.network);
 const web=getTronWeb(config.network);
 const address=resolveAccountWallet(req,web,req.query.address);
 const needBandwidth=networkFeatureEnabled("TRON_BANDWIDTH_ENABLED",config.network),needEnergy=networkFeatureEnabled("TRON_ENERGY_ENABLED",config.network);
 let balance;
 try {
  balance=await cachedProviderRead(
   `native:${config.network}:${address.toLowerCase()}`,
   ()=>readNativeTrxBalance({
    address,
    rpcRead:()=>web.trx.getBalance(address),
    restApiUrl:config.apiUrl,
    restHeaders:getProviderHeaders(config.network,config.apiUrl,"rpc")
   })
  );
 } catch(cause) {
  const error=new Error("Native TRX balance could not be read from the configured RPC or REST account endpoint.");
  error.status=Number(cause.restCause?.status)===429||Number(cause.rpcCause?.status)===429?429:502;error.expose=true;error.cause=cause;
  if(cause.restCause){
   error.retryAfter=cause.restCause.retryAfter||null;
   error.providerDiagnostic=getProviderFailureDiagnostic(cause.restCause,config.apiUrl,"native_balance_rest_fallback");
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
export const getHistory=asyncHandler(async(req,res)=>{if(!networkFeatureEnabled("TRON_TRANSACTION_HISTORY_ENABLED", req.query.network))return res.status(403).json({message:"Transaction history is disabled by Render environment settings"});const web=getTronWeb(req.query.network),address=resolveAccountWallet(req,web,req.query.address),limit=Math.max(1,Math.min(Number(req.query.limit)||20,100)),data=await getAccountHistory(address,limit,req.query.network);res.json({network:getNetworkConfig(req.query.network).network,address,...data});});
export const prepareTransaction=asyncHandler(async(req,res)=>{
  // Keep compatibility with older Flutter clients that named the approve
  // action after a TronLink initiator method.
  const requestedAction=String(req.params.action||req.body?.action||"").trim();
  const action=["approveGeneralInitiator","approveGeneralInitiatorxhr","approveGeneralInitiatorXHR"].includes(requestedAction)?"approve":requestedAction;
  const supported=["transfer","token-withdraw","mint","burn","approve","transferFrom","trx-transfer"];
  if(!supported.includes(action)) return res.status(400).json({message:"Unsupported or missing transaction action. Use transfer, token-withdraw, mint, burn, approve, transferFrom, or trx-transfer."});
  const result=action==="trx-transfer"
    ? await buildUnsignedTrxTransfer({...req.body,network:req.body?.network})
    : await (async()=>{
      const config=getNetworkConfig(req.body?.network);
      const web=getTronWeb(config.network);
      const contractAddress=String(req.body?.contractAddress||config.contractAddress||"").trim();
      const registeredCustomToken=isUserRegisteredCustomToken({
        customTokens:req.user?.customTokens,
        contractAddress,
        network:config.network,
        tronWeb:web
      });
      const allowRegisteredCustomToken=registeredCustomToken||
        await hasAccountTokenHolding(req.user?.walletAddress,contractAddress,config.network,web);
      return buildUnsignedTokenTransaction({
        ...req.body,action,network:config.network,allowRegisteredCustomToken
      });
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
    operation:action==="approve"?{spenderAddress:String(req.body?.spenderAddress||""),amountRaw:String(req.body?.amountRaw||"")}:null,
    unsignedRawDataHex:String(result.transaction.raw_data_hex).toLowerCase(),
    unsignedRawData:result.transaction.raw_data,
    expiresAt});
  res.status(200).json(result);
});
export const createWalletConnect=asyncHandler(async(req,res)=>{const network=String(req.body?.network||"").trim()||null;if(!networkFeatureEnabled("TRON_WALLET_CONNECT_ENABLED", network, false))return res.status(403).json({message:"Wallet connection is disabled by Render environment settings"});getTronWeb(network);const c=getWalletDappConfig(network),actionId=randomUUID(),callbackToken=randomBytes(32).toString("base64url"),callbackUrl=new URL(c.callbackUrl);callbackUrl.searchParams.set("token",callbackToken);const expiresAt=new Date(Date.now()+5*60*1000);await WalletRequest.create({actionId,userId:req.user._id,action:"login",network:c.network,chainId:c.chainId,callbackTokenHash:createHash("sha256").update(callbackToken).digest("hex"),expiresAt});const request={url:c.dappUrl,callbackUrl:callbackUrl.toString(),dappName:process.env.TRON_DAPP_NAME||"VexaWallet",protocol:"TronLink",version:"1.0",chainId:c.chainId,action:"login",actionId};res.json({actionId,network:c.network,chainId:c.chainId,deepLink:createTronLinkDeepLink(request),expiresAt});});
export const createWalletSign=asyncHandler(async(req,res)=>{
  const {transaction,loginAddress,method,localSigning=false,signedTransaction}=req.body||{};
  const prepared=await PreparedTransaction.findOne({
    txID:String(transaction?.txID||""),userId:req.user._id
  }).select("+unsignedRawDataHex +unsignedRawData");
  if(!prepared)return res.status(404).json({message:"Prepared transaction was not found for this account"});
  const web=getTronWeb(prepared.network),c=localSigning?null:getWalletDappConfig(prepared.network);
  if(!validAddress(web,loginAddress))return res.status(400).json({message:"Valid connected wallet address required"});
  if(prepared.status!=="prepared"||prepared.expiresAt<=new Date())return res.status(409).json({message:"Prepared transaction is expired or no longer available for signing"});
  assertBalanceWriteEnabled(prepared.action,prepared.network);
  assertNetworkWritesEnabled(prepared.action,prepared.network);
  const actionFlag=prepared.action==="trx-transfer"?"TRON_TRX_TRANSFER_ENABLED":getTokenActionFeatureFlag(prepared.action);
  if(!actionFlag||!networkFeatureEnabled(actionFlag, prepared.network, true))return res.status(403).json({message:"This transaction action is disabled by current Render environment settings"});
  const authorization=validatePreparedWalletAuthorization({
    transaction,loginAddress,network:prepared.network,chainId:prepared.chainId,prepared,
    ownerAddressHex:web.address.toHex(loginAddress)
  });
  const contract=authorization.contract,v=authorization.value;
  if(contract.type==="TransferContract"){
    if(!networkFeatureEnabled("TRON_TRX_TRANSFER_ENABLED", prepared.network, true))return res.status(403).json({message:"TRX transfers are disabled by Render environment settings"});
    if(!web.isAddress(web.address.fromHex(v.to_address||""))||!/^[0-9]+$/.test(String(v.amount||""))||BigInt(v.amount)<=0n)return res.status(400).json({message:"Invalid native TRX transfer"});
  }else if(contract.type==="TriggerSmartContract"){
    if(!web.isAddress(web.address.fromHex(v.contract_address||"")))return res.status(400).json({message:"Invalid TRC20 contract address"});
    const target=web.address.fromHex(v.contract_address),networkConfig=getNetworkConfig(prepared.network),configured=networkConfig.contractAddress,registry=getConfiguredTokens(prepared.network).map(item=>item.contractAddress),allow=[configured,...networkConfig.allowedContractAddresses,...registry,...String(getNetworkEnvValue("TRON_ALLOWED_CONTRACT_ADDRESSES", prepared.network, "")||"").split(",")].map(x=>String(x||"").trim()).filter(Boolean).map(x=>web.address.toHex(x).toLowerCase());
    if(prepared.contractAddress&&target.toLowerCase()!==String(prepared.contractAddress).toLowerCase())return res.status(403).json({message:"Transaction contract does not match the prepared operation"});
    const registeredCustomToken=isUserRegisteredCustomToken({
      customTokens:req.user?.customTokens,contractAddress:target,network:prepared.network,tronWeb:web
    });
    const contractAllowlistEnabled=networkFeatureEnabled("TRON_CONTRACT_ALLOWLIST_ENABLED",prepared.network,false);
    const discoveredAccountToken=contractAllowlistEnabled&&!registeredCustomToken
      ?await hasAccountTokenHolding(prepared.signerAddress,target,prepared.network,web)
      :false;
    if(contractAllowlistEnabled&&!allow.includes(web.address.toHex(target).toLowerCase())&&
      !registeredCustomToken&&!discoveredAccountToken){
      return res.status(403).json({message:"Transaction contract is not configured or held by this wallet on the selected network"});
    }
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
  assertBalanceWriteEnabled(prepared.action,prepared.network);
  assertNetworkWritesEnabled(prepared.action,prepared.network);
  const actionFlag=prepared.action==="trx-transfer"?"TRON_TRX_TRANSFER_ENABLED":getTokenActionFeatureFlag(prepared.action);
  if(!actionFlag||!networkFeatureEnabled(actionFlag, prepared.network, true))return res.status(403).json({message:"This transaction action is disabled by Render environment settings"});
  const transaction=req.body?.transaction;
  const web=getTronWeb(prepared.network);
  // Claim once before broadcasting. A retry after a network timeout must first
  // inspect the transaction hash instead of submitting duplicate work.
  const claim=await PreparedTransaction.updateOne(
    {_id:prepared._id,userId:req.user._id,status:"signed",expiresAt:{$gt:new Date()}},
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
    await PreparedTransaction.updateOne({_id:prepared._id,status:"broadcasting"},{$set:{status:"submitted"}});
    return res.status(202).json(result);
  }catch(error){
    // Never reset an attempted broadcast to "prepared": the node may have
    // accepted the transaction even when the HTTP response was lost.
    const nextStatus=error.broadcastOutcomeUnknown
      ?"broadcast_unknown"
      :error.providerCode?"rejected":"signed";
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
  if(!networkFeatureEnabled("TRON_TRANSACTION_VERIFY_ENABLED", prepared.network))return res.status(403).json({message:"Transaction verification is disabled by Render environment settings"});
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
  // A successful solidified APPROVE receipt is not enough by itself: verify
  // the actual allowance state against the exact amount prepared by this user.
  if(status==="confirmed"&&prepared.action==="approve"){
    const operation=prepared.operation||{};
    const {contract}=await getTokenContract(prepared.contractAddress,prepared.network,{enforceAllowlist:false});
    effectVerification=await verifyApprovalAllowance({
      contract,ownerAddress:prepared.signerAddress,
      spenderAddress:operation.spenderAddress,
      expectedAllowanceRaw:operation.amountRaw
    });
    if(!effectVerification.verified)status="pending";
  }
  if(status!=="pending"){
    await PreparedTransaction.updateOne({txID,userId:req.user._id},{$set:{status,blockNumber:info.blockNumber??null,blockTimeStamp:info.blockTimeStamp?new Date(info.blockTimeStamp):null,failureReason:status==="failed"?(receiptResult||"CONTRACT_EXECUTION_FAILED"):null}});
    if(status==="confirmed")await User.updateOne({_id:req.user._id},{$addToSet:{transactions:{txID,network:prepared.network,contractAddress:actualContract||prepared.contractAddress||"native",status:"confirmed",timestamp:info.blockTimeStamp?new Date(info.blockTimeStamp):new Date()}}});
  }
  res.json({
    txID,network:prepared.network,status,confirmed:status==="confirmed",
    receiptStatus:classifyConfirmedReceipt(receiptResult),
    finality:status==="pending"?(effectVerification?"solidified_effect_pending":"solidified_receipt_pending"):status==="confirmed"?"solidified":"failed",
    effectVerification,
    broadcastSeen:true,receiptResult:receiptResult||null,
    blockNumber:info.blockNumber??null,blockTimeStamp:info.blockTimeStamp??null
  });
});

export const listPreparedTransactions=asyncHandler(async(req,res)=>{
  if(!networkFeatureEnabled("TRON_TRANSACTION_HISTORY_ENABLED", req.query.network))return res.status(403).json({message:"Transaction history reads are disabled by Render environment settings"});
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

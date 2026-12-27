import { randomUUID, randomBytes, createHash } from "node:crypto";
import asyncHandler from "express-async-handler";
import User from "../models/User.js";
import WalletRequest from "../models/WalletRequest.js";
import PreparedTransaction from "../models/PreparedTransaction.js";
import { getNetworkConfig, getProviderHeaders, networkFeatureEnabled, networkMasterFeatureEnabled, getNetworkEnvValue, getTokenContract, getTronWeb, getAccountHistory, buildUnsignedTokenTransaction, buildUnsignedTrxTransfer, createTronLinkDeepLink, getWalletDappConfig, classifyConfirmedReceipt, verifyApprovalAllowance, getTokenActionFeatureFlag, getTokenWriteReadiness, assertBalanceWriteEnabled, assertNetworkWritesEnabled, getProviderFailureDiagnostic } from "../services/tronService.js";
import { validatePreparedWalletAuthorization } from "../services/walletAuthorization.js";
import { broadcastSignedTransaction, validateSignedTransaction } from "../services/signedTransactionBroadcaster.js";
import { getConfiguredTokens, getTokenMarketPrice, getTokenMarketPrices, isUserRegisteredCustomToken } from "../services/tokenRegistry.js";
import { getVexaSwapConfig, quoteVexaSwap, buildUnsignedVexaSwap, verifyVexaSwapOutput, getVexaSwapPoolInfo, buildUnsignedVexaPoolCreation, buildUnsignedVexaAddLiquidity, buildUnsignedVexaRemoveLiquidity } from "../services/vexaSwapService.js";
// Short-lived request coalescing prevents dashboard refreshes and token
// registry fan-out from issuing duplicate RPC reads. Failed reads are never cached.
const providerReadCache = new Map();
const providerReadInFlight = new Map();
const PROVIDER_READ_CACHE_TTL_MS = 4000;
const PROVIDER_READ_CACHE_MAX = 500;
const cachedProviderRead = async (key, load) => {
 const now=Date.now(),cached=providerReadCache.get(key);
 if(cached&&cached.expiresAt>now)return cached.value;
 if(providerReadInFlight.has(key))return providerReadInFlight.get(key);
 const pending=Promise.resolve().then(load).then(value=>{
  if(providerReadCache.size>=PROVIDER_READ_CACHE_MAX){
   const oldest=providerReadCache.keys().next().value;
   if(oldest)providerReadCache.delete(oldest);
  }
  providerReadCache.set(key,{value,expiresAt:Date.now()+PROVIDER_READ_CACHE_TTL_MS});
  return value;
 }).finally(()=>providerReadInFlight.delete(key));
 providerReadInFlight.set(key,pending);
 return pending;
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
const formatUnits=(raw,decimals)=>{const value=BigInt(raw.toString()),base=10n**BigInt(decimals),whole=value/base,fraction=(value%base).toString().padStart(decimals,"0").replace(/0+$/,"");return fraction?`${whole}.${fraction}`:whole.toString();};
const readTokenDecimals=async(contract,config,contractAddress,tokenConfig,registryDecimals=null)=>{
 const fallback=tokenConfig?.decimals??registryDecimals??(config.contractAddress===contractAddress?config.decimals:null);
 try{return await contract.decimals().call();}
 catch(error){if(fallback==null)throw error;return fallback;}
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
export const effectiveMarketPriceConfig=(tokenConfig,config,tokenOverride=null)=>{
 const merged={...(tokenOverride||{}),...(tokenConfig||{})};
 if(merged.marketPriceEnabled===false)return {...merged,network:config.network,priceSource:"none",priceEnabled:false};
 const configuredSource=String(merged.priceSource||"").trim().toLowerCase();
 const hasExplicitPriceSource=Object.prototype.hasOwnProperty.call(tokenConfig||{},"priceSource")||
  Object.prototype.hasOwnProperty.call(tokenOverride||{},"priceSource");
 if(configuredSource&&configuredSource!=="none"&&configuredSource!=="disabled")return merged;
 if(hasExplicitPriceSource&&["none","disabled"].includes(configuredSource)){
  return {...merged,network:config.network,priceSource:"none",priceEnabled:false};
 }
 const customSource=String(config?.customTokenPriceSource||"").trim().toLowerCase();
 const deploymentSource=["geckoterminal","coingecko"].includes(customSource)
  ?customSource:String(config?.priceSource||"").trim().toLowerCase();
 if(!["geckoterminal","coingecko"].includes(deploymentSource))return merged;
 return {
  ...merged,network:config.network,priceSource:deploymentSource,
  priceNetwork:config.customTokenPriceNetwork||config.priceNetwork,
  priceApiUrl:config.customTokenPriceApiUrl||"",
  priceApiKey:config.customTokenPriceApiKey||"",
  priceApiKeyHeader:config.customTokenPriceApiKeyHeader||"",
  priceEnabled:config.customTokenPriceEnabled!==false
 };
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
   rpcConfigured:true,historyApiConfigured:Boolean(c.apiUrl),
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
 const address=resolveAccountWallet(req,tronWeb,req.query.address);
 const userTokenRecord=(req.user?.customTokens||[]).find(item=>
  String(item.network||"")===config.network&&
  String(item.contractAddress||"").toLowerCase()===contractAddress.toLowerCase()
 );
 const userToken=userTokenRecord
  ?(typeof userTokenRecord.toObject==="function"?userTokenRecord.toObject():userTokenRecord)
  :null;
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
 try { price=await getTokenMarketPrice({contractAddress,tokenConfig:effectiveMarketPriceConfig(tokenConfig,config,userToken)}); }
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
  priceSource:price.source,priceQuoteType:price.quoteType||null,
  priceUpdatedAt:price.updatedAt,priceUnavailableReason:price.unavailableReason||null,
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
 if(!networkFeatureEnabled("TRON_TOKEN_INFO_ENABLED", req.query.network))return res.status(403).json({message:"Token registry and metadata reads are disabled by Render environment settings"});
 const config=getNetworkConfig(req.query.network);
 const walletWeb=getTronWeb(config.network);
 const walletAddress=resolveAccountWallet(req,walletWeb,req.query.address);
 const includeBalances=true;
 if(includeBalances&&!networkFeatureEnabled("TRON_BALANCE_READ_ENABLED",config.network)){
  return res.status(403).json({message:"Token balance reads are disabled by Render environment settings"});
 }
 const configuredTokens=getConfiguredTokens(config.network);
 const userTokens=Array.isArray(req.user?.customTokens)
  ?req.user.customTokens.filter(item=>String(item.network||"")===config.network).map(item=>({
    ...(typeof item.toObject==="function"?item.toObject():item),isCustomToken:true
   }))
  :[];
 const known=new Set(configuredTokens.map(item=>String(item.contractAddress||"").toLowerCase()));
 const tokens=[...configuredTokens,...userTokens.filter(item=>!known.has(String(item.contractAddress||"").toLowerCase()))];
 const items=[];
 const priceConfigs=tokens.map(item=>({
  contractAddress:item.contractAddress,
  tokenConfig:effectiveMarketPriceConfig(null,config,item)
 }));
 const priceByAddress=await getTokenMarketPrices(priceConfigs);
 for(const item of tokens){
  const contractAddress=String(item.contractAddress||"");
  const price=priceByAddress.get(contractAddress)||{
   priceUsd:null,source:null,updatedAt:null,
   unavailableReason:"No market quote is available for this exact contract"
  };
  try{
   const {tronWeb,contract,contractAddress:verifiedAddress,tokenConfig}=await getTokenContract(contractAddress,config.network,{enforceAllowlist:false});
   if(walletAddress&&!validAddress(tronWeb,walletAddress)){
    return res.status(400).json({message:"Valid TRON wallet address required"});
   }
   const includeTokenInfo=networkFeatureEnabled("TRON_TOKEN_INFO_ENABLED",req.query.network);
   const [decimalsResult,symbolResult,nameResult,balanceResult]=await Promise.allSettled([
    readTokenDecimals(contract,config,verifiedAddress,tokenConfig,item.decimals),
    includeTokenInfo?contract.symbol().call():Promise.resolve(tokenConfig?.symbol||item.symbol||"TOKEN"),
    includeTokenInfo?contract.name().call():Promise.resolve(tokenConfig?.name||item.name||"Token"),
    includeBalances?cachedProviderRead(`trc20:${config.network}:${verifiedAddress.toLowerCase()}:${walletAddress.toLowerCase()}`,()=>contract.balanceOf(walletAddress).call()):Promise.resolve(null)
   ]);
   const decimals=decimalsResult.status==="fulfilled"?Number(decimalsResult.value):(item.decimals==null?NaN:Number(item.decimals));
   const decimalsAvailable=Number.isInteger(decimals)&&decimals>=0&&decimals<=30;
   const symbol=symbolResult.status==="fulfilled"&&symbolResult.value?symbolResult.value:(tokenConfig?.symbol||item.symbol||"TOKEN");
   const name=nameResult.status==="fulfilled"&&nameResult.value?nameResult.value:(tokenConfig?.name||item.name||"Token");
   const mismatch=tokenConfig?.decimals!=null&&decimalsAvailable&&Number(tokenConfig.decimals)!==decimals;
   const balanceAvailable=balanceResult.status==="fulfilled"&&balanceResult.value!=null&&decimalsAvailable&&!mismatch;
   const rawBalance=balanceAvailable?balanceResult.value:null;
   const balanceDiagnostic=balanceResult.status==="rejected"
    ?getProviderFailureDiagnostic(balanceResult.reason,config.fullHost,"trc20_registry_balance")
    :null;
   const itemResult={
    contractAddress:verifiedAddress,name,symbol,decimals:decimalsAvailable?decimals:null,
    configuredDecimals:tokenConfig?.decimals??item.decimals??null,
    decimalsMatch:!mismatch,available:decimalsAvailable&&!mismatch,balanceAvailable,
    priceSource:price.source,priceQuoteType:price.quoteType||null,
    marketPriceUsd:price.priceUsd,
    priceUpdatedAt:price.updatedAt,priceUnavailableReason:price.unavailableReason||null,
    balanceUnavailableReason:balanceDiagnostic?.summary||null,
    isCustomToken:item.isCustomToken===true,marketPriceEnabled:item.marketPriceEnabled!==false
   };
   if(balanceAvailable){
    itemResult.rawBalance=rawBalance.toString();
    itemResult.balance=formatUnits(rawBalance,decimals);
    itemResult.usdValue=formatUsdValue(rawBalance,decimals,price.priceUsd);
   }else{
    itemResult.rawBalance=null;itemResult.balance=null;itemResult.usdValue=null;
    itemResult.balanceError=balanceDiagnostic?.summary||
     (decimalsResult.status==="rejected"?decimalsResult.reason?.message:
      mismatch?"Configured decimals do not match the on-chain decimals":
      "The configured network did not return this token balance");
    itemResult.providerDiagnostic=balanceDiagnostic;
   }
   if(!decimalsAvailable||mismatch){
    itemResult.error=decimalsResult.status==="rejected"
     ?decimalsResult.reason?.message||"Token decimals could not be verified"
     :"Configured token decimals do not match the on-chain decimals";
   }
   items.push(itemResult);
  }catch(error){
   const diagnostic=error.providerDiagnostic||(
    error.cause||error.response||error.code
     ?getProviderFailureDiagnostic(error.cause||error,config.fullHost,"token_registry_read")
     :null
   );
   items.push({
    contractAddress,name:item.name||null,symbol:item.symbol||null,
    decimals:item.decimals??null,available:false,balanceAvailable:false,
    balance:null,rawBalance:null,usdValue:null,
    marketPriceUsd:price.priceUsd,priceSource:price.source,priceQuoteType:price.quoteType||null,
    priceUpdatedAt:price.updatedAt,priceUnavailableReason:price.unavailableReason||null,
    isCustomToken:item.isCustomToken===true,marketPriceEnabled:item.marketPriceEnabled!==false,
    error:error.status===403||error.status===409||error.status===400||error.expose===true
     ?error.message:"Token metadata or balance could not be loaded from the configured TRON network",
    balanceError:diagnostic?.summary||error.message||"Token read failed",
    balanceUnavailableReason:diagnostic?.summary||error.message||"Token read failed",
    providerDiagnostic:diagnostic
   });
  }
 }
 res.json({network:config.network,chainId:config.chainId,address:walletAddress||null,tokens:items,customTokenRegistrationEnabled:true});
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
 const {contract,contractAddress:verifiedAddress}=await getTokenContract(contractAddress,config.network,{enforceAllowlist:false});
 const [decimalsRaw,symbol,name]=await Promise.all([
  contract.decimals().call(),
  typeof contract.symbol==="function"?contract.symbol().call().catch(()=>""):Promise.resolve(""),
  typeof contract.name==="function"?contract.name().call().catch(()=>""):Promise.resolve("")
 ]);
 const decimals=Number(decimalsRaw);
 if(!Number.isInteger(decimals)||decimals<0||decimals>30)return res.status(422).json({message:"Contract returned invalid TRC-20 decimals"});
 const token={network:config.network,contractAddress:verifiedAddress,name:String(name||""),symbol:String(symbol||""),decimals,marketPriceEnabled:true,addedAt:new Date()};
 user.customTokens.push(token);
 await user.save();
 return res.status(201).json({message:"Custom TRC-20 token registered",token});
});

export const setCustomTokenMarketPrice=asyncHandler(async(req,res)=>{
 const enabled=req.body?.enabled;
 if(typeof enabled!=="boolean")return res.status(400).json({message:"enabled must be a boolean"});
 const config=getNetworkConfig();
 const web=getTronWeb(config.network);
 const contractAddress=String(req.params.contractAddress||"").trim();
 if(!web.isAddress(contractAddress))return res.status(400).json({message:"A valid TRON custom-token contract address is required"});
 const normalized=web.address.toHex(contractAddress).toLowerCase();
 const user=await User.findById(req.user?._id||req.user?.id);
 if(!user)return res.status(404).json({message:"Authenticated user was not found"});
 const token=(user.customTokens||[]).find(item=>
  String(item.network||"")===config.network&&
  web.address.toHex(item.contractAddress).toLowerCase()===normalized
 );
 if(!token)return res.status(404).json({message:"This contract is not registered as a custom token for this account"});
 token.marketPriceEnabled=enabled;
 await user.save();
 res.json({
  network:config.network,contractAddress:token.contractAddress,
  marketPriceEnabled:enabled,
  message:enabled?"Market quotes enabled for this custom token":"Market quotes disabled for this custom token"
 });
});

export const getWalletCapabilities=asyncHandler(async(req,res)=>{
 const { getAvailableNetworkProfiles } = await import("../services/tronService.js");
 let availableNetworks=[];
 let config;
 try {
  availableNetworks=getAvailableNetworkProfiles();
  const activeProfile=availableNetworks.find(item=>item.selected) || availableNetworks[0] || null;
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
 const feeLimitConfigured=config.feeLimit!=null;
 const tokenWriteReadiness=getTokenWriteReadiness({writesEnabled,feeLimitConfigured});
 const tokenActionReady=name=>getTokenWriteReadiness({writesEnabled,feeLimitConfigured,actionEnabled:enabled(name)}).enabled;
 const tokenPriceApiUrl=String(process.env.TRON_TOKEN_PRICE_API_URL||"").trim();
 const tokenPriceConfigured=config.priceEnabled!==false&&(
  config.priceSource==="operator-configured"
    ?config.priceUsd!=null&&String(config.priceUsd).trim()!==""
    :["coingecko","geckoterminal"].includes(config.priceSource)&&Boolean(config.priceNetwork&&tokenPriceApiUrl.includes("{network}")&&tokenPriceApiUrl.includes("{addresses}"))
 );
 const customTokenPriceApiUrl=String(config.customTokenPriceApiUrl||"").trim();
 const vexaswapEnabled=enabled("TRON_VEXASWAP_ENABLED",false);
 const vexaswapSwapEnabled=vexaswapEnabled&&enabled("TRON_VEXASWAP_SWAP_ENABLED",false);
 const vexaswapFactoryAddress=String(process.env.TRON_VEXASWAP_FACTORY_ADDRESS||"").trim();
 const vexaswapRouterAddress=String(process.env.TRON_VEXASWAP_ROUTER_ADDRESS||"").trim();
 let vexaswapConfigured=false;
 if(vexaswapEnabled&&vexaswapFactoryAddress&&vexaswapRouterAddress){
  try{
   const swapWeb=getTronWeb(config.network);
   vexaswapConfigured=swapWeb.isAddress(vexaswapFactoryAddress)&&swapWeb.isAddress(vexaswapRouterAddress);
  }catch{vexaswapConfigured=false;}
 }
 const vexaswapPoolCreateEnabled=vexaswapConfigured&&writesEnabled&&feeLimitConfigured&&enabled("TRON_VEXASWAP_POOL_CREATE_ENABLED",false);
 const vexaswapLiquidityEnabled=vexaswapConfigured&&writesEnabled&&feeLimitConfigured&&enabled("TRON_VEXASWAP_LIQUIDITY_ENABLED",false);
 const vexaswapLiquidityWithdrawEnabled=vexaswapConfigured&&writesEnabled&&feeLimitConfigured&&enabled("TRON_VEXASWAP_LIQUIDITY_WITHDRAW_ENABLED",false);
 const customTokenPriceConfigured=config.customTokenPriceEnabled!==false&&
  ["coingecko","geckoterminal"].includes(String(config.customTokenPriceSource||"").toLowerCase())&&
  Boolean(config.customTokenPriceNetwork&&customTokenPriceApiUrl.includes("{network}")&&customTokenPriceApiUrl.includes("{addresses}"));
 const readinessWarnings=[];
 if(!config.contractAddress&&!String(process.env.TRON_TOKENS_JSON||"").trim())readinessWarnings.push("No default token contract is configured. Add a custom TRC-20 token or set TRON_CONTRACT_ADDRESS / TRON_TOKENS_JSON in Render.");
 if(!config.apiUrl)readinessWarnings.push("TRON_API_URL is not configured; account transaction history is unavailable.");
 if(!tokenPriceConfigured)readinessWarnings.push("The primary token has no valid price configuration. Operator-configured prices are display valuations only, not redemption guarantees.");
 if(!customTokenPriceConfigured)readinessWarnings.push("Market quotes for imported custom tokens are disabled or not configured. Set TRON_CUSTOM_TOKEN_PRICE_SOURCE=geckoterminal, TRON_CUSTOM_TOKEN_PRICE_NETWORK=tron and TRON_CUSTOM_TOKEN_PRICE_API_URL to the GeckoTerminal simple token-price URL template.");
 if(!vexaswapConfigured)readinessWarnings.push("VexaSwap is not enabled or its deployed factory/router addresses are missing. On-chain swap quotes are unavailable until the independent contracts are deployed and configured.");
 res.json({
  network:config.network,
  chainId:config.chainId,
  configurationReady:true,
  configurationError:null,
  networkType:config.networkKind,
  provider:new URL(config.fullHost).hostname,
  rpcConfigured:true,
  historyApiConfigured:Boolean(config.apiUrl),
  contractConfigured:Boolean(config.contractAddress||String(process.env.TRON_TOKENS_JSON||"").trim()),
  feeLimitConfigured,
  tokenPriceSource:config.priceSource,
  tokenPriceConfigured,
  customTokenPriceSource:config.customTokenPriceSource||null,
  customTokenPriceConfigured,
  readinessWarnings,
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
  nativeWrite:writesEnabled&&feeLimitConfigured&&enabled("TRON_TRX_TRANSFER_ENABLED"),
  transfer:tokenActionReady("TRON_TRANSFER_ENABLED"),
  tokenWithdraw:tokenActionReady("TRON_TOKEN_WITHDRAW_ENABLED"),
  trxTransfer:writesEnabled&&feeLimitConfigured&&enabled("TRON_TRX_TRANSFER_ENABLED"),
  approve:tokenActionReady("TRON_APPROVE_ENABLED"),
  transferFrom:tokenActionReady("TRON_TRANSFER_FROM_ENABLED"),
  vexaswapEnabled:vexaswapConfigured,
  vexaswapSwap:vexaswapConfigured&&writesEnabled&&feeLimitConfigured&&vexaswapSwapEnabled,
  vexaswapPoolCreate:vexaswapPoolCreateEnabled,
  vexaswapLiquidity:vexaswapLiquidityEnabled,
  vexaswapLiquidityWithdraw:vexaswapLiquidityWithdrawEnabled,
  vexaswapFactoryAddress:vexaswapConfigured?vexaswapFactoryAddress:null,
  vexaswapRouterAddress:vexaswapConfigured?vexaswapRouterAddress:null,
  mint:tokenActionReady("TRON_MINT_ENABLED"),
  burn:tokenActionReady("TRON_BURN_ENABLED"),
  permissionSource:"render-environment",
  singleNetworkPerDeployment:true
 });
});
export const getAllowance=asyncHandler(async(req,res)=>{if(!networkFeatureEnabled("TRON_ALLOWANCE_ENABLED", req.query.network))return res.status(403).json({message:"Allowance reads are disabled by Render environment settings"});const{spender}=req.query;const{tronWeb,config,contract,contractAddress,tokenConfig}=await getTokenContract(req.query.contractAddress,req.query.network,{enforceAllowlist:false});const owner=resolveAccountWallet(req,tronWeb,req.query.owner);if(!validAddress(tronWeb,spender))return res.status(400).json({message:"Valid spender address required"});const[raw,dv]=await Promise.all([contract.allowance(owner,spender).call(),readTokenDecimals(contract,config,contractAddress,tokenConfig)]);const decimals=Number(dv);if(!Number.isInteger(decimals)||decimals<0||decimals>30)throw new Error("Contract returned invalid token decimals");if(tokenConfig?.decimals!=null&&Number(tokenConfig.decimals)!==decimals){const error=new Error("Configured decimals do not match the contract's on-chain decimals");error.status=409;throw error;}res.json({network:config.network,contractAddress,rawAllowance:raw.toString(),allowance:formatUnits(raw,decimals),decimals});});
export const getNativeBalance=asyncHandler(async(req,res)=>{
 if(!networkFeatureEnabled("TRON_NATIVE_BALANCE_READ_ENABLED", req.query.network))return res.status(403).json({message:"Native TRX balance reads are disabled by Render environment settings"});
 const config=getNetworkConfig(req.query.network);
 const web=getTronWeb(config.network);
 const address=resolveAccountWallet(req,web,req.query.address);
 const needBandwidth=networkFeatureEnabled("TRON_BANDWIDTH_ENABLED",req.query.network),needEnergy=networkFeatureEnabled("TRON_ENERGY_ENABLED",req.query.network);
 let sun;
 try {
  sun=await cachedProviderRead(`native:${config.network}:${address.toLowerCase()}`,()=>web.trx.getBalance(address));
 } catch(rpcCause) {
  // TronGrid's REST account endpoint is an independent read path. Use it only
  // after the configured RPC balance method fails, never as a fabricated zero.
  if(config.apiUrl){
   try{
    const base=config.apiUrl.toLowerCase().endsWith("/v1")?config.apiUrl.slice(0,-3):config.apiUrl;
    const endpoint=base.replace(/\/+$/,"")+"/v1/accounts/"+encodeURIComponent(address);
    const response=await fetch(endpoint,{
     headers:{Accept:"application/json",...getProviderHeaders(config.network,config.apiUrl,"history")},
     signal:AbortSignal.timeout(12000)
    });
    if(!response.ok){
     const failure=new Error("TRON account REST fallback returned HTTP "+response.status);
     failure.status=response.status;
     failure.retryAfter=response.headers.get("retry-after");
     throw failure;
    }
    const payload=await response.json();
    const account=Array.isArray(payload?.data)?payload.data[0]:null;
    if(!account||account.balance==null)throw new Error("TRON account REST fallback returned no account balance");
    sun=String(account.balance);
   }catch(restCause){
    const error=new Error("Native TRX balance could not be read from either the configured RPC or REST account endpoint.");
    error.status=502;error.expose=true;error.cause=restCause;
    error.providerDiagnostic=getProviderFailureDiagnostic(restCause,config.apiUrl,"native_balance_rest_fallback");
    error.rpcDiagnostic=getProviderFailureDiagnostic(rpcCause,config.fullHost,"native_balance_rpc");
    throw error;
   }
  }else{
   const error=new Error("Native TRX balance read failed and TRON_API_URL is not configured for the REST fallback.");
   error.status=502;error.expose=true;error.cause=rpcCause;
   error.providerDiagnostic=getProviderFailureDiagnostic(rpcCause,config.fullHost,"native_balance");
   throw error;
  }
 }
 let resources={},resourceWarning=null;
 if(needBandwidth||needEnergy){
  try{resources=await web.trx.getAccountResources(address);}
  catch(error){resourceWarning="Account resource data is temporarily unavailable from the configured provider";}
 }
 res.json({
  network:config.network,address,trxSun:String(sun),trx:(Number(sun)/1e6).toFixed(6),
  bandwidth:needBandwidth?{freeNetUsed:resources.freeNetUsed||0,freeNetLimit:resources.freeNetLimit||0,netUsed:resources.NetUsed||0,netLimit:resources.NetLimit||0}:null,
  energy:needEnergy?{energyUsed:resources.EnergyUsed||0,energyLimit:resources.EnergyLimit||0}:null,
  resourceWarning
 });
});
export const getHistory=asyncHandler(async(req,res)=>{
 if(!networkFeatureEnabled("TRON_TRANSACTION_HISTORY_ENABLED",req.query.network))return res.status(403).json({message:"Transaction history is disabled by Render environment settings"});
 const config=getNetworkConfig(req.query.network);
 const web=getTronWeb(config.network);
 const address=resolveAccountWallet(req,web,req.query.address);
 const limit=Math.max(1,Math.min(Number(req.query.limit)||20,100));
 if(!config.apiUrl){
  return res.json({
   network:config.network,address,transactions:[],tokenTransactions:[],
   historyAvailable:false,
   warnings:[{source:"configuration",message:"TRON_API_URL is not configured. Add your TRON provider's REST API base URL in Render to load account history."}]
  });
 }
 try {
  const data=await getAccountHistory(address,limit,config.network);
  res.json({network:config.network,address,historyAvailable:true,...data});
 } catch(error) {
  const diagnostic=error.providerDiagnostic||null;
  // Keep the dashboard responsive while exposing the provider failure reason.
  // Empty history is never represented as a successful history response.
  res.json({
   network:config.network,address,historyAvailable:false,
   transactions:[],tokenTransactions:[],
   warnings:[{
    source:"provider",
    message:error.expose===true?error.message:"The configured TRON history provider could not return account activity.",
    upstreamStatus:diagnostic?.upstreamStatus||error.upstreamStatus||error.status||null,
    retryAfter:error.retryAfter||null,
    providerDiagnostic:diagnostic
   }]
  });
 }
});
export const getVexaSwapPool=asyncHandler(async(req,res)=>{
 const pool=await getVexaSwapPoolInfo({
  tokenA:req.query.tokenA,tokenB:req.query.tokenB,
  signerAddress:req.query.signerAddress||req.user?.walletAddress,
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
  signerAddress,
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
  if(!supported.includes(action)) return res.status(400).json({message:"Unsupported or missing transaction action."});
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
      const web=getTronWeb(config.network);
      const contractAddress=String(req.body?.contractAddress||config.contractAddress||"").trim();
      const allowRegisteredCustomToken=isUserRegisteredCustomToken({
        customTokens:req.user?.customTokens,
        contractAddress,
        network:config.network,
        tronWeb:web
      });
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
  await PreparedTransaction.create({txID:result.transaction.txID,userId:req.user._id,action:result.action,network:result.network,chainId:result.chainId,signerAddress:result.signerAddress,contractAddress:result.contractAddress||null,
    operation:action==="approve"?{spenderAddress:String(req.body?.spenderAddress||""),amountRaw:String(req.body?.amountRaw||"")}:action==="vexaswap"?{
      tokenIn:result.quote.tokenIn,tokenOut:result.quote.tokenOut,
      amountInRaw:result.quote.amountInRaw,quotedAmountOutRaw:result.quote.amountOutRaw,
      minAmountOutRaw:result.quote.minAmountOutRaw,path:result.quote.path,
      poolAddresses:result.quote.poolAddresses,slippageBps:result.quote.slippageBps,
      deadline:result.quote.deadline,routerAddress:result.contractAddress
    }:action.startsWith("vexaswap-")?result.operation:null,
    expiresAt});
  res.status(200).json(result);
});
export const createWalletConnect=asyncHandler(async(req,res)=>{const network=String(req.body?.network||"").trim()||null;if(!networkFeatureEnabled("TRON_WALLET_CONNECT_ENABLED", network, false))return res.status(403).json({message:"Wallet connection is disabled by Render environment settings"});getTronWeb(network);const c=getWalletDappConfig(network),actionId=randomUUID(),callbackToken=randomBytes(32).toString("base64url"),callbackUrl=new URL(c.callbackUrl);callbackUrl.searchParams.set("token",callbackToken);const expiresAt=new Date(Date.now()+5*60*1000);await WalletRequest.create({actionId,userId:req.user._id,action:"login",network:c.network,chainId:c.chainId,callbackTokenHash:createHash("sha256").update(callbackToken).digest("hex"),expiresAt});const request={url:c.dappUrl,callbackUrl:callbackUrl.toString(),dappName:process.env.TRON_DAPP_NAME||"VexaWallet",protocol:"TronLink",version:"1.0",chainId:c.chainId,action:"login",actionId};res.json({actionId,network:c.network,chainId:c.chainId,deepLink:createTronLinkDeepLink(request),expiresAt});});
export const createWalletSign=asyncHandler(async(req,res)=>{
  const {transaction,loginAddress,method,localSigning=false,signedTransaction}=req.body||{};
  const prepared=await PreparedTransaction.findOne({
    txID:String(transaction?.txID||""),userId:req.user._id
  });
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
    const target=web.address.fromHex(v.contract_address),networkConfig=getNetworkConfig(prepared.network),configured=networkConfig.contractAddress,registry=getConfiguredTokens(prepared.network).map(item=>item.contractAddress);
    const swapConfig=prepared.action.startsWith("vexaswap")?getVexaSwapConfig(prepared.network):null;
    const swapAllowed=[prepared.action==="vexaswap"?swapConfig?.routerAddress:null,
      prepared.action==="vexaswap-create-pool"?swapConfig?.factoryAddress:null,
      prepared.action.startsWith("vexaswap-")&&prepared.action!=="vexaswap-create-pool"?prepared.operation?.poolAddress:null];
    const allow=[configured,...swapAllowed,...networkConfig.allowedContractAddresses,...registry,...String(getNetworkEnvValue("TRON_ALLOWED_CONTRACT_ADDRESSES", prepared.network, "")||"").split(",")].map(x=>String(x||"").trim()).filter(Boolean).map(x=>web.address.toHex(x).toLowerCase());
    if(prepared.contractAddress&&target.toLowerCase()!==String(prepared.contractAddress).toLowerCase())return res.status(403).json({message:"Transaction contract does not match the prepared operation"});
    if(networkFeatureEnabled("TRON_CONTRACT_ALLOWLIST_ENABLED", prepared.network, false)&&!allow.includes(web.address.toHex(target).toLowerCase()))return res.status(403).json({message:"Transaction contract is not allowed by Render settings"});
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
      {$set:{status:"signed",signedTransaction,failureReason:null}}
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
  const prepared=await PreparedTransaction.findOne({txID,userId:req.user._id});
  if(!prepared)return res.status(404).json({message:"Prepared transaction was not found for this account"});
  const config=getNetworkConfig(prepared.network);
  if(prepared.chainId!==config.chainId)return res.status(409).json({message:"Prepared transaction belongs to a different configured network"});
  assertBalanceWriteEnabled(prepared.action,prepared.network);
  assertNetworkWritesEnabled(prepared.action,prepared.network);
  const actionFlag=prepared.action==="trx-transfer"?"TRON_TRX_TRANSFER_ENABLED":getTokenActionFeatureFlag(prepared.action);
  if(!actionFlag||!networkFeatureEnabled(actionFlag, prepared.network, true))return res.status(403).json({message:"This transaction action is disabled by Render environment settings"});
  const web=getTronWeb(prepared.network);
  const supplied=req.body?.transaction;
  if(supplied&&String(supplied.txID||"").toLowerCase()!==txID)return res.status(400).json({message:"Broadcast payload transaction ID does not match the requested transaction"});
  // Prefer the exact payload accepted by the signing endpoint. The signature is
  // public transaction data; the private key is never persisted or transmitted.
  const transaction=prepared.signedTransaction||supplied;
  if(!transaction)return res.status(409).json({message:"No locally signed payload is available to resume this transaction"});
  if(["confirmed","failed"].includes(prepared.status)){
    return res.json({txID,network:prepared.network,status:prepared.status,confirmed:prepared.status==="confirmed",broadcast:true,idempotent:true});
  }
  // Reconcile ambiguous or already-submitted attempts before considering a retry.
  if(["submitted","broadcast_unknown","broadcasting"].includes(prepared.status)){
    const [confirmed,observed]=await Promise.all([
      web.trx.getConfirmedTransaction(txID).catch(()=>null),
      web.trx.getTransaction(txID).catch(()=>null)
    ]);
    if(confirmed?.txID||observed?.txID){
      await PreparedTransaction.updateOne(
        {_id:prepared._id,userId:req.user._id,status:{$in:["broadcast_unknown","broadcasting"]}},
        {$set:{status:"submitted",failureReason:null}}
      );
      return res.status(202).json({txID,network:config.network,status:"submitted",broadcast:true,idempotent:true,finality:confirmed?.txID?"solidified":"included_unconfirmed"});
    }
    if(prepared.status==="submitted"||prepared.status==="broadcasting"){
      return res.status(202).json({txID,network:config.network,status:"pending",broadcast:false,idempotent:true,finality:"not_yet_observed",message:"The prior broadcast attempt is still being reconciled. No second broadcast was sent."});
    }
    // A broadcast_unknown transaction can be retried only with the same signed
    // bytes and only while the node transaction itself is still within expiry.
    const rawExpiration=Number(transaction.raw_data?.expiration);
    if(!Number.isFinite(rawExpiration)||rawExpiration<=Date.now()){
      return res.status(202).json({txID,network:config.network,status:"pending",broadcast:false,idempotent:true,finality:"not_yet_observed",message:"The broadcast outcome remains unknown and the signed transaction has expired. It was not re-signed or replaced."});
    }
  }
  const allowedStatuses=prepared.status==="broadcast_unknown"?["broadcast_unknown"]:["signed"];
  const claim=await PreparedTransaction.updateOne(
    {_id:prepared._id,userId:req.user._id,status:{$in:allowedStatuses}},
    {$set:{status:"broadcasting"}}
  );
  if(claim.modifiedCount!==1)return res.status(409).json({message:"Transaction is expired, already submitted, or already being broadcast"});
  try{
    const result=await broadcastSignedTransaction({transaction,prepared:{...prepared.toObject(),status:"signed"},web,network:config.network,chainId:config.chainId});
    await PreparedTransaction.updateOne({_id:prepared._id,userId:req.user._id,status:"broadcasting"},{$set:{status:"submitted",failureReason:null}});
    return res.status(202).json(result);
  }catch(error){
    // Transport failures remain ambiguous. Validation/provider rejections do
    // not return the transaction to a state that could be signed differently.
    const nextStatus=error.broadcastOutcomeUnknown?"broadcast_unknown":
      (error.providerCode||Number(error.status)<500)?"rejected":"signed";
    await PreparedTransaction.updateOne(
      {_id:prepared._id,userId:req.user._id,status:"broadcasting"},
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
      return res.json({
       txID,network:prepared.network,status:prepared.status,
       confirmed:prepared.status==="confirmed",
       finality:prepared.status==="confirmed"?"solidified":"failed",
       actualAmountOutRaw:prepared.operation?.actualAmountOutRaw??null,
       broadcastSeen:true,blockNumber:prepared.blockNumber??null
      });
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
  if(status==="confirmed"&&prepared.action.startsWith("vexaswap")){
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
    const transactionUpdate={$set:{
      status,blockNumber:info.blockNumber??null,
      blockTimeStamp:info.blockTimeStamp?new Date(info.blockTimeStamp):null,
      failureReason:status==="failed"?(receiptResult||"CONTRACT_EXECUTION_FAILED"):null
    }};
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
    if(status==="confirmed")await User.updateOne({_id:req.user._id},{$addToSet:{transactions:{txID,network:prepared.network,contractAddress:actualContract||prepared.contractAddress||"native",status:"confirmed",timestamp:info.blockTimeStamp?new Date(info.blockTimeStamp):new Date()}}});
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
  if(!networkFeatureEnabled("TRON_TRANSACTION_HISTORY_ENABLED", req.query.network))return res.status(403).json({message:"Transaction history reads are disabled by Render environment settings"});
  const limit=Math.max(1,Math.min(Number(req.query.limit)||50,100));
  const records=await PreparedTransaction.find({userId:req.user._id})
    .sort({createdAt:-1}).limit(limit)
    .select("txID action network chainId signerAddress contractAddress operation status createdAt updatedAt expiresAt")
    .lean();
  res.json({network:process.env.TRON_NETWORK||null,transactions:records.map(record=>({
    transactionHash:record.txID,action:record.action,network:record.network,
    chainId:record.chainId,signerAddress:record.signerAddress,
    contractAddress:record.contractAddress,status:record.status,
    actualAmountOutRaw:record.operation?.actualAmountOutRaw??null,
    tokenIn:record.operation?.tokenIn??null,tokenOut:record.operation?.tokenOut??null,
    createdAt:record.createdAt,updatedAt:record.updatedAt,expiresAt:record.expiresAt
  }))});
});

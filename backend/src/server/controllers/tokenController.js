import { randomUUID, randomBytes, createHash } from "node:crypto";
import asyncHandler from "express-async-handler";
import User from "../models/User.js";
import WalletRequest from "../models/WalletRequest.js";
import PreparedTransaction from "../models/PreparedTransaction.js";
import { getNetworkConfig, getProviderHeaders, networkFeatureEnabled, networkMasterFeatureEnabled, getNetworkEnvValue, getTokenContract, getTronWeb, getAccountHistory, buildUnsignedTokenTransaction, buildUnsignedTrxTransfer, createTronLinkDeepLink, getWalletDappConfig, classifyConfirmedReceipt, verifyApprovalAllowance, getTokenActionFeatureFlag, getTokenWriteReadiness, assertBalanceWriteEnabled, assertNetworkWritesEnabled, getProviderFailureDiagnostic } from "../services/tronService.js";
import { validatePreparedWalletAuthorization } from "../services/walletAuthorization.js";
import { broadcastSignedTransaction, validateSignedTransaction } from "../services/signedTransactionBroadcaster.js";
import { getConfiguredTokens, getTokenMarketPrice, isUserRegisteredCustomToken } from "../services/tokenRegistry.js";
import { getUniversalRouterQuote, buildUniversalRouterTransaction, SUN_TRON_MAINNET_UNIVERSAL_ROUTER, SUN_TRON_MAINNET_PERMIT2, SUN_TRON_MAINNET_USDT } from "../services/tronSwapQuoteService.js";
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
 try { price=await getTokenMarketPrice({contractAddress,tokenConfig}); }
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
 if(!networkFeatureEnabled("TRON_TOKEN_INFO_ENABLED", req.query.network))return res.status(403).json({message:"Token registry and metadata reads are disabled by Render environment settings"});
 const config=getNetworkConfig(req.query.network);
 const walletWeb=getTronWeb(config.network);
 const walletAddress=resolveAccountWallet(req,walletWeb,req.query.address);
 const includeBalances=true;
 if(includeBalances&&!networkFeatureEnabled("TRON_BALANCE_READ_ENABLED",config.network)){
  return res.status(403).json({message:"Token balance reads are disabled by Render environment settings"});
 }
 const configuredTokens=getConfiguredTokens(config.network);
 const userTokens=Array.isArray(req.user?.customTokens)?req.user.customTokens.filter(item=>String(item.network||"")===config.network):[];
 const known=new Set(configuredTokens.map(item=>String(item.contractAddress||"").toLowerCase()));
 const tokens=[...configuredTokens,...userTokens.filter(item=>!known.has(String(item.contractAddress||"").toLowerCase()))];
 const items=[];
 for(const item of tokens){
  try{
   const {tronWeb,contract,contractAddress,tokenConfig}=await getTokenContract(item.contractAddress,config.network,{enforceAllowlist:false});
   if(walletAddress&&!validAddress(tronWeb,walletAddress)){
    return res.status(400).json({message:"Valid TRON wallet address required"});
   }
   const includeTokenInfo=networkFeatureEnabled("TRON_TOKEN_INFO_ENABLED", req.query.network);
   const [chainDecimals,symbol,name,rawBalance]=await Promise.all([
    readTokenDecimals(contract,config,contractAddress,tokenConfig,item.decimals),
    includeTokenInfo?contract.symbol().call().catch(()=>tokenConfig?.symbol||"TOKEN"):Promise.resolve(tokenConfig?.symbol||"TOKEN"),
    includeTokenInfo?contract.name().call().catch(()=>tokenConfig?.name||"Token"):Promise.resolve(tokenConfig?.name||"Token"),
    includeBalances?cachedProviderRead(`trc20:${config.network}:${contractAddress.toLowerCase()}:${walletAddress.toLowerCase()}`,()=>contract.balanceOf(walletAddress).call()):Promise.resolve(null)
   ]);
   const decimals=Number(chainDecimals);
   const mismatch=tokenConfig?.decimals!=null&&Number(tokenConfig.decimals)!==decimals;
   let price;
   try { price=await getTokenMarketPrice({contractAddress,tokenConfig}); }
   catch(error) {
    console.warn("Token market-price lookup unavailable:", error.message);
    price={priceUsd:null,source:tokenConfig?.priceSource||"none",updatedAt:null,unavailableReason:"Market-price provider is temporarily unavailable"};
   }
   const itemResult={contractAddress,name,symbol,decimals,configuredDecimals:tokenConfig?.decimals??null,decimalsMatch:!mismatch,priceSource:price.source,marketPriceUsd:price.priceUsd,priceUpdatedAt:price.updatedAt,priceUnavailableReason:price.unavailableReason||null};
   if(includeBalances){
    itemResult.rawBalance=rawBalance.toString();
    itemResult.balance=formatUnits(rawBalance,decimals);
    itemResult.usdValue=formatUsdValue(rawBalance,decimals,price.priceUsd);
   }
   items.push(itemResult);
  }catch(error){
   items.push({contractAddress:item.contractAddress,name:item.name||null,symbol:item.symbol||null,decimals:item.decimals,available:false,error:error.status===403?error.message:"Token metadata or balance could not be loaded from the configured network"});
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
 const token={network:config.network,contractAddress:verifiedAddress,name:String(name||""),symbol:String(symbol||""),decimals,addedAt:new Date()};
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
  tokenPriceConfigured:config.priceSource==="operator-configured"
    ?config.priceUsd!=null&&String(config.priceUsd).trim()!==""
    :config.priceSource==="coingecko"&&Boolean(config.priceNetwork),
  networkEnabled:enabled("TRON_NETWORK_ENABLED",false),
  balanceRead:enabled("TRON_BALANCE_READ_ENABLED"),
  nativeBalanceRead:enabled("TRON_NATIVE_BALANCE_READ_ENABLED"),
  allowanceRead:enabled("TRON_ALLOWANCE_ENABLED"),
  tokenInfoRead:enabled("TRON_TOKEN_INFO_ENABLED"),
  historyRead:enabled("TRON_TRANSACTION_HISTORY_ENABLED"),
  transactionVerify:enabled("TRON_TRANSACTION_VERIFY_ENABLED"),
  swapQuotes:enabled("TRON_SWAP_QUOTES_ENABLED",false),
  swapTransactions:enabled("TRON_SWAP_ENABLED",false),
  walletConnect:enabled("TRON_WALLET_CONNECT_ENABLED",false),
  bandwidthRead:enabled("TRON_BANDWIDTH_ENABLED"),
  energyRead:enabled("TRON_ENERGY_ENABLED"),
  contractAllowlist:enabled("TRON_CONTRACT_ALLOWLIST_ENABLED",false),
  customTokenRegistration:true,
  writes:writesEnabled,
  tokenWrite:tokenWriteReadiness.enabled,
  tokenWriteReason:tokenWriteReadiness.reason,
  nativeWrite:writesEnabled,
  transfer:tokenActionReady("TRON_TRANSFER_ENABLED"),
  tokenWithdraw:tokenActionReady("TRON_TOKEN_WITHDRAW_ENABLED"),
  trxTransfer:writesEnabled&&enabled("TRON_TRX_TRANSFER_ENABLED"),
  approve:tokenActionReady("TRON_APPROVE_ENABLED"),
  transferFrom:tokenActionReady("TRON_TRANSFER_FROM_ENABLED"),
  mint:tokenActionReady("TRON_MINT_ENABLED"),
  burn:tokenActionReady("TRON_BURN_ENABLED"),
  permissionSource:"render-environment",
  singleNetworkPerDeployment:true
 });
});
export const getSwapQuote=asyncHandler(async(req,res)=>{
 if(!networkFeatureEnabled("TRON_SWAP_QUOTES_ENABLED",req.query.network,false))return res.status(403).json({message:"TRON swap quotes are disabled by Render environment settings"});
 const config=getNetworkConfig(req.query.network),web=getTronWeb(config.network);
 await assertSwapMainnet(config,web);
 const owner=resolveAccountWallet(req,web);
 const inputAddress=String(req.query.contractAddress||"").trim();
 const amountInRaw=String(req.query.amountRaw||"").trim();
 const slippageBips=Number(req.query.slippageBips??50);
 if(!web.isAddress(inputAddress))return res.status(400).json({message:"A valid TRC-20 input contract address is required"});
 if(!/^[1-9][0-9]*$/.test(amountInRaw)||BigInt(amountInRaw)>=(1n<<160n))return res.status(400).json({message:"amountRaw must be a positive uint160 integer in token base units for Permit2"});
 if(!Number.isInteger(slippageBips)||slippageBips<1||slippageBips>500)return res.status(400).json({message:"slippageBips must be an integer from 1 to 500 (0.01% to 5%)"});
 const usdtAddress=String(process.env.TRON_USDT_CONTRACT_ADDRESS||"").trim();
 if(!web.isAddress(usdtAddress)||web.address.toHex(usdtAddress).toLowerCase()!==web.address.toHex(SUN_TRON_MAINNET_USDT).toLowerCase())return res.status(503).json({message:"TRON_USDT_CONTRACT_ADDRESS must equal the canonical TRON Mainnet USDT contract"});
 if(web.address.toHex(inputAddress).toLowerCase()===web.address.toHex(usdtAddress).toLowerCase())return res.status(400).json({message:"Input token is already the configured USDT output token"});
 const registered=isUserRegisteredCustomToken({customTokens:req.user?.customTokens,contractAddress:inputAddress,network:config.network,tronWeb:web});
 const configured=getConfiguredTokens(config.network).some(item=>web.address.toHex(item.contractAddress).toLowerCase()===web.address.toHex(inputAddress).toLowerCase());
 if(!registered&&!configured)return res.status(403).json({message:"Import/register this token in the authenticated VexaWallet account before requesting a swap quote"});
 const input=await getTokenContract(inputAddress,config.network,{enforceAllowlist:false});
 const pendingSwap=await PreparedTransaction.findOne({
  userId:req.user._id,action:"swap",network:config.network,signerAddress:owner,
  "operation.inputContractAddress":input.contractAddress,
  status:{$in:["prepared","signing","signed","broadcasting","broadcast_unknown","submitted"]},
  $or:[{expiresAt:{$gt:new Date()}},{status:{$in:["broadcasting","broadcast_unknown","submitted"]}}]
 }).sort({createdAt:-1});
 if(pendingSwap)return res.status(409).json({message:"A swap for this input token is already prepared or awaiting confirmation. Check the existing transaction instead of preparing another.",txID:pendingSwap.txID,status:pendingSwap.status});
 const output=await getTokenContract(usdtAddress,config.network,{enforceAllowlist:false});
 const [inputDecimalsRaw,outputDecimalsRaw,inputBalance,inputSymbol,outputSymbol]=await Promise.all([
  readTokenDecimals(input.contract,input.config,input.contractAddress,input.tokenConfig),
  readTokenDecimals(output.contract,output.config,output.contractAddress,output.tokenConfig),
  input.contract.balanceOf(owner).call(),
  input.contract.symbol().call().catch(()=>input.tokenConfig?.symbol||"TOKEN"),
  output.contract.symbol().call().catch(()=>output.tokenConfig?.symbol||"USDT")
 ]);
 const inputDecimals=Number(inputDecimalsRaw),outputDecimals=Number(outputDecimalsRaw);
 if(!Number.isInteger(inputDecimals)||inputDecimals<0||inputDecimals>30||!Number.isInteger(outputDecimals)||outputDecimals<0||outputDecimals>30)throw new Error("Input or USDT contract returned invalid token decimals");
 if(BigInt(amountInRaw)>BigInt(inputBalance.toString()))return res.status(409).json({message:"Requested swap amount exceeds the wallet's live on-chain token balance",balanceRaw:inputBalance.toString()});
 const quote=await getUniversalRouterQuote({fromToken:input.contractAddress,toToken:output.contractAddress,amountIn:amountInRaw,slippageBips});
 res.json({
  network:config.network,chainId:config.chainId,ownerAddress:owner,
  input:{contractAddress:input.contractAddress,symbol:inputSymbol,decimals:inputDecimals,amountInRaw},
  output:{contractAddress:output.contractAddress,symbol:outputSymbol,decimals:outputDecimals},
  quoteProvider:"SUN.io Universal Router Calculation Service",
  quoteIsEstimate:true,redeemableNow:false,
  routes:quote.map(route=>({
   amountOut:route.amountOut,amountOutRaw:route.amountOutRaw,
   amountOutMinimum:route.amountOutMinimum,amountOutMinimumRaw:route.amountOutMinimumRaw,
   inUsd:route.inUsd??null,outUsd:route.outUsd??null,priceImpact:route.impact??null,
   fee:route.fee??null,path:route.tokens,symbols:route.symbols,
   poolVersions:route.poolVersions,poolFees:route.poolFees,poolKeys:route.poolKeys,stepAmountsOut:route.stepAmountsOut,
   amountInRaw:route.amountInRaw,containsUnverifiedHook:Boolean(route.containsUnverifiedHook)
  }))
 });
});

const PERMIT2_ABI=[{"constant":true,"inputs":[{"name":"owner","type":"address"},{"name":"token","type":"address"},{"name":"spender","type":"address"}],"name":"allowance","outputs":[{"name":"amount","type":"uint160"},{"name":"expiration","type":"uint48"},{"name":"nonce","type":"uint48"}],"stateMutability":"view","type":"function"},{"constant":false,"inputs":[{"name":"token","type":"address"},{"name":"spender","type":"address"},{"name":"amount","type":"uint160"},{"name":"expiration","type":"uint48"}],"name":"approve","outputs":[],"stateMutability":"nonpayable","type":"function"}];
const readPermit2Allowance=async(web,owner,token,router)=>{
 const permit2=await web.contract(PERMIT2_ABI,SUN_TRON_MAINNET_PERMIT2);
 const result=await permit2.allowance(owner,token,router).call();
 return {amount:BigInt(String(result.amount??result[0]??0)),expiration:BigInt(String(result.expiration??result[1]??0)),nonce:BigInt(String(result.nonce??result[2]??0))};
};
const assertSwapMainnet=async(config,web)=>{
 if(String(config.network||"").toLowerCase()!=="mainnet") { const error=new Error("SUN.io Universal Router execution is currently enabled only for TRON Mainnet");error.status=403;throw error; }
 const genesis=await web.trx.getBlockByNumber(0);
 if(!/^[0-9a-f]{64}$/i.test(String(genesis?.blockID||""))||!String(genesis.blockID).toLowerCase().endsWith("2b6653dc")) { const error=new Error("Configured RPC genesis block does not match TRON Mainnet; swap preparation is blocked");error.status=409;throw error; }
};
export const getSwapAllowance=asyncHandler(async(req,res)=>{
 const config=getNetworkConfig(req.query.network),web=getTronWeb(config.network);
 await assertSwapMainnet(config,web);
 if(!networkFeatureEnabled("TRON_SWAP_QUOTES_ENABLED",config.network,false))return res.status(403).json({message:"TRON swap quote and allowance reads are disabled by Render environment settings"});
 const tokenAddress=String(req.query.contractAddress||"").trim(),amountRaw=String(req.query.amountRaw||"").trim();
 if(!web.isAddress(tokenAddress))return res.status(400).json({message:"A valid TRC-20 input contract address is required"});
 if(amountRaw&&(!/^[1-9][0-9]*$/.test(amountRaw)||BigInt(amountRaw)>=(1n<<160n)))return res.status(400).json({message:"amountRaw must be a positive uint160 integer"});
 const owner=resolveAccountWallet(req,web,req.user.walletAddress);
 const registered=isUserRegisteredCustomToken({customTokens:req.user?.customTokens,contractAddress:tokenAddress,network:config.network,tronWeb:web});
 const configured=getConfiguredTokens(config.network).some(item=>web.address.toHex(item.contractAddress).toLowerCase()===web.address.toHex(tokenAddress).toLowerCase());
 if(!registered&&!configured)return res.status(403).json({message:"Import this token into the authenticated VexaWallet account before checking swap allowances"});
 const token=await getTokenContract(tokenAddress,config.network,{enforceAllowlist:false});
 const [tokenAllowance,permitAllowance]=await Promise.all([
  token.contract.allowance(owner,SUN_TRON_MAINNET_PERMIT2).call(),
  readPermit2Allowance(web,owner,token.contractAddress,SUN_TRON_MAINNET_UNIVERSAL_ROUTER)
 ]);
 const pendingStatuses=["prepared","signing","signed","broadcasting","broadcast_unknown","submitted"];
 const pendingFilter={$or:[{expiresAt:{$gt:new Date()}},{status:{$in:["broadcasting","broadcast_unknown","submitted"]}}]};
 const [pendingTokenApproval,pendingPermit2Approval,pendingSwap]=await Promise.all([
  PreparedTransaction.findOne({userId:req.user._id,action:"approve",network:config.network,signerAddress:owner,contractAddress:token.contractAddress,"operation.spenderAddress":SUN_TRON_MAINNET_PERMIT2,status:{$in:pendingStatuses},...pendingFilter}).sort({createdAt:-1}),
  PreparedTransaction.findOne({userId:req.user._id,action:"permit2-approve",network:config.network,signerAddress:owner,"operation.tokenAddress":token.contractAddress,status:{$in:pendingStatuses},...pendingFilter}).sort({createdAt:-1}),
  PreparedTransaction.findOne({userId:req.user._id,action:"swap",network:config.network,signerAddress:owner,"operation.inputContractAddress":token.contractAddress,status:{$in:pendingStatuses},...pendingFilter}).sort({createdAt:-1})
 ]);
 const required=amountRaw?BigInt(amountRaw):0n,now=BigInt(Math.floor(Date.now()/1000));
 res.json({
  network:config.network,ownerAddress:owner,tokenContractAddress:token.contractAddress,
  permit2Address:SUN_TRON_MAINNET_PERMIT2,routerAddress:SUN_TRON_MAINNET_UNIVERSAL_ROUTER,
  tokenAllowanceRaw:String(tokenAllowance),permit2AllowanceRaw:permitAllowance.amount.toString(),
  permit2Expiration:permitAllowance.expiration.toString(),requiredAmountRaw:amountRaw||null,
  tokenApprovalRequired:required>0n&&BigInt(String(tokenAllowance))<required,
  permit2ApprovalRequired:required>0n&&(permitAllowance.amount<required||permitAllowance.expiration<now+30n),
  pendingTokenApprovalTxID:pendingTokenApproval?.txID??null,
  pendingTokenApprovalStatus:pendingTokenApproval?.status??null,
  pendingPermit2ApprovalTxID:pendingPermit2Approval?.txID??null,
  pendingPermit2ApprovalStatus:pendingPermit2Approval?.status??null,
  pendingSwapTxID:pendingSwap?.txID??null,
  pendingSwapStatus:pendingSwap?.status??null
 });
});
export const preparePermit2Approval=asyncHandler(async(req,res)=>{
 const config=getNetworkConfig(req.body?.network),web=getTronWeb(config.network);
 await assertSwapMainnet(config,web);
 if(!networkFeatureEnabled("TRON_SWAP_ENABLED",config.network,false))return res.status(403).json({message:"TRON swap transactions are disabled by Render environment settings"});
 if(!networkFeatureEnabled("TRON_SWAP_QUOTES_ENABLED",config.network,false))return res.status(403).json({message:"TRON_SWAP_QUOTES_ENABLED must also be enabled before preparing Permit2 approval"});
 assertNetworkWritesEnabled("permit2-approve",config.network);
 if(config.feeLimit==null)return res.status(503).json({message:"TRON_FEE_LIMIT must be configured before preparing a Permit2 approval"});
 const tokenAddress=String(req.body?.contractAddress||"").trim(),amountRaw=String(req.body?.amountRaw||"").trim();
 if(!web.isAddress(tokenAddress)||!/^[1-9][0-9]*$/.test(amountRaw)||BigInt(amountRaw)>=(1n<<160n))return res.status(400).json({message:"A valid TRC-20 contract and positive uint160 approval amount are required"});
 const owner=resolveAccountWallet(req,web,req.user.walletAddress);
 const isCustom=isUserRegisteredCustomToken({customTokens:req.user?.customTokens,contractAddress:tokenAddress,network:config.network,tronWeb:web});
 const isConfigured=getConfiguredTokens(config.network).some(item=>web.address.toHex(item.contractAddress).toLowerCase()===web.address.toHex(tokenAddress).toLowerCase());
 if(!isCustom&&!isConfigured)return res.status(403).json({message:"Register this token in VexaWallet before preparing a Permit2 approval"});
 const token=await getTokenContract(tokenAddress,config.network,{enforceAllowlist:false});
 const pendingApproval=await PreparedTransaction.findOne({
  userId:req.user._id,action:"permit2-approve",network:config.network,signerAddress:owner,
  "operation.tokenAddress":token.contractAddress,
  status:{$in:["prepared","signing","signed","broadcasting","broadcast_unknown","submitted"]},
  $or:[{expiresAt:{$gt:new Date()}},{status:{$in:["broadcasting","broadcast_unknown","submitted"]}}]
 }).sort({createdAt:-1});
 if(pendingApproval)return res.status(409).json({message:"A Permit2 approval for this token is already prepared or awaiting confirmation. Check the existing transaction instead of creating another.",txID:pendingApproval.txID,status:pendingApproval.status});
 const expiration=Math.floor(Date.now()/1000)+600;
 const built=await web.transactionBuilder.triggerSmartContract(
  SUN_TRON_MAINNET_PERMIT2,"approve(address,address,uint160,uint48)",
  {feeLimit:config.feeLimit,callValue:0,shouldPollResponse:false},
  [{type:"address",value:token.contractAddress},{type:"address",value:SUN_TRON_MAINNET_UNIVERSAL_ROUTER},{type:"uint160",value:amountRaw},{type:"uint48",value:String(expiration)}],
  owner
 );
 if(!built?.result?.result||!built.transaction?.txID||!built.transaction?.raw_data)throw new Error("TRON RPC did not build the Permit2 approval transaction");
 const target=web.address.fromHex(built.transaction.raw_data.contract?.[0]?.parameter?.value?.contract_address||"");
 if(target!==SUN_TRON_MAINNET_PERMIT2)throw new Error("Permit2 approval transaction targets an unexpected contract");
 const expiresAt=new Date(Date.now()+5*60*1000);
 await PreparedTransaction.create({txID:built.transaction.txID,userId:req.user._id,action:"permit2-approve",network:config.network,chainId:config.chainId,signerAddress:owner,contractAddress:SUN_TRON_MAINNET_PERMIT2,operation:{tokenAddress:token.contractAddress,spenderAddress:SUN_TRON_MAINNET_UNIVERSAL_ROUTER,amountRaw,expiration},expiresAt});
 res.status(200).json({network:config.network,chainId:config.chainId,action:"permit2-approve",contractAddress:SUN_TRON_MAINNET_PERMIT2,tokenAddress:token.contractAddress,spenderAddress:SUN_TRON_MAINNET_UNIVERSAL_ROUTER,amountRaw,expiration,transaction:built.transaction,txID:built.transaction.txID,signerAddress:owner,signingRequired:true,broadcastByServer:false});
});
export const prepareSwapTransaction=asyncHandler(async(req,res)=>{
 const config=getNetworkConfig(req.body?.network),web=getTronWeb(config.network);
 assertSwapMainnet(config);
 if(!networkFeatureEnabled("TRON_SWAP_ENABLED",config.network,false))return res.status(403).json({message:"TRON swap transactions are disabled by Render environment settings"});
 if(!networkFeatureEnabled("TRON_SWAP_QUOTES_ENABLED",config.network,false))return res.status(403).json({message:"TRON_SWAP_QUOTES_ENABLED must also be enabled before preparing a swap"});
 assertNetworkWritesEnabled("swap",config.network);
 if(config.feeLimit==null)return res.status(503).json({message:"TRON_FEE_LIMIT must be configured before preparing a swap"});
 const owner=resolveAccountWallet(req,web,req.user.walletAddress);
 const inputAddress=String(req.body?.contractAddress||"").trim(),amountRaw=String(req.body?.amountRaw||"").trim();
 const slippageBips=Number(req.body?.slippageBips??50);
 if(!web.isAddress(inputAddress)||!/^[1-9][0-9]*$/.test(amountRaw)||BigInt(amountRaw)>=(1n<<160n))return res.status(400).json({message:"A valid input token contract and positive uint160 amount are required for Permit2"});
 if(!Number.isInteger(slippageBips)||slippageBips<1||slippageBips>500)return res.status(400).json({message:"Slippage must be between 1 and 500 basis points"});
 const registered=isUserRegisteredCustomToken({customTokens:req.user?.customTokens,contractAddress:inputAddress,network:config.network,tronWeb:web});
 const configured=getConfiguredTokens(config.network).some(item=>web.address.toHex(item.contractAddress).toLowerCase()===web.address.toHex(inputAddress).toLowerCase());
 if(!registered&&!configured)return res.status(403).json({message:"Import this token into the authenticated VexaWallet account before swapping"});
 const usdtAddress=String(process.env.TRON_USDT_CONTRACT_ADDRESS||"").trim();
 if(!web.isAddress(usdtAddress)||web.address.toHex(usdtAddress).toLowerCase()!==web.address.toHex(SUN_TRON_MAINNET_USDT).toLowerCase())return res.status(503).json({message:"TRON_USDT_CONTRACT_ADDRESS must equal the canonical TRON Mainnet USDT contract"});
 const input=await getTokenContract(inputAddress,config.network,{enforceAllowlist:false});
 const output=await getTokenContract(usdtAddress,config.network,{enforceAllowlist:false});
 const [balance,decimalsRaw,outputDecimalsRaw,tokenAllowance]=await Promise.all([
  input.contract.balanceOf(owner).call(),
  readTokenDecimals(input.contract,config,input.contractAddress,input.tokenConfig),
  readTokenDecimals(output.contract,config,output.contractAddress,output.tokenConfig),
  input.contract.allowance(owner,SUN_TRON_MAINNET_PERMIT2).call()
 ]);
 if(BigInt(amountRaw)>BigInt(String(balance)))return res.status(409).json({message:"Swap amount exceeds the live on-chain token balance"});
 if(BigInt(String(tokenAllowance))<BigInt(amountRaw))return res.status(409).json({message:"Approve only the required input amount to the canonical SUN.io Permit2 contract first",approvalStage:"token-permit2",spenderAddress:SUN_TRON_MAINNET_PERMIT2,requiredAmountRaw:amountRaw,prepareApprovalEndpoint:"/api/token/prepare/approve"});
 const permitAllowance=await readPermit2Allowance(web,owner,input.contractAddress,SUN_TRON_MAINNET_UNIVERSAL_ROUTER);
 if(permitAllowance.amount<BigInt(amountRaw)||permitAllowance.expiration<BigInt(Math.floor(Date.now()/1000)+30))return res.status(409).json({message:"A time-limited Permit2 allowance for the Universal Router is required before swapping",approvalStage:"permit2-router",requiredAmountRaw:amountRaw,prepareApprovalEndpoint:"/api/token/swap/prepare-permit2-approval"});
 const quote=await getUniversalRouterQuote({fromToken:input.contractAddress,toToken:output.contractAddress,amountIn:amountRaw,slippageBips});
 const route=quote[0];
 const built=await buildUniversalRouterTransaction({tronWeb:web,route,ownerAddress:owner,routerAddress:SUN_TRON_MAINNET_UNIVERSAL_ROUTER,feeLimit:config.feeLimit});
 const expiresAt=new Date(Date.now()+5*60*1000);
 const operation={inputContractAddress:input.contractAddress,outputContractAddress:output.contractAddress,amountInRaw:amountRaw,amountOutMinimumRaw:route.amountOutMinimumRaw,amountOutRaw:route.amountOutRaw,outputDecimals:Number(outputDecimalsRaw),deadline:built.deadline,recipientAddress:owner,routerAddress:SUN_TRON_MAINNET_UNIVERSAL_ROUTER};
 await PreparedTransaction.create({txID:built.transaction.txID,userId:req.user._id,action:"swap",network:config.network,chainId:config.chainId,signerAddress:owner,contractAddress:SUN_TRON_MAINNET_UNIVERSAL_ROUTER,operation,expiresAt});
 res.status(200).json({network:config.network,chainId:config.chainId,action:"swap",signerAddress:owner,contractAddress:SUN_TRON_MAINNET_UNIVERSAL_ROUTER,operation,quote:{inputAmountRaw:amountRaw,expectedOutput:formatUnits(BigInt(route.amountOutRaw),Number(outputDecimalsRaw)),minimumOutput:formatUnits(BigInt(route.amountOutMinimumRaw),Number(outputDecimalsRaw)),expectedOutputRaw:route.amountOutRaw,minimumOutputRaw:route.amountOutMinimumRaw,slippageBips,priceImpact:route.impact,fee:route.fee,path:route.tokens,symbols:route.symbols},transaction:built.transaction,txID:built.transaction.txID,signingRequired:true,broadcastByServer:false,expiresAt});
});
export const getAllowance=asyncHandler(async(req,res)=>{if(!networkFeatureEnabled("TRON_ALLOWANCE_ENABLED", req.query.network))return res.status(403).json({message:"Allowance reads are disabled by Render environment settings"});const{spender}=req.query;const{tronWeb,config,contract,contractAddress,tokenConfig}=await getTokenContract(req.query.contractAddress,req.query.network,{enforceAllowlist:false});const owner=resolveAccountWallet(req,tronWeb,req.query.owner);if(!validAddress(tronWeb,spender))return res.status(400).json({message:"Valid spender address required"});const[raw,dv]=await Promise.all([contract.allowance(owner,spender).call(),readTokenDecimals(contract,config,contractAddress,tokenConfig)]);const decimals=Number(dv);if(!Number.isInteger(decimals)||decimals<0||decimals>30)throw new Error("Contract returned invalid token decimals");if(tokenConfig?.decimals!=null&&Number(tokenConfig.decimals)!==decimals){const error=new Error("Configured decimals do not match the contract's on-chain decimals");error.status=409;throw error;}res.json({network:config.network,contractAddress,rawAllowance:raw.toString(),allowance:formatUnits(raw,decimals),decimals});});
export const getNativeBalance=asyncHandler(async(req,res)=>{
 if(!networkFeatureEnabled("TRON_NATIVE_BALANCE_READ_ENABLED", req.query.network))return res.status(403).json({message:"Native TRX balance reads are disabled by Render environment settings"});
 const web=getTronWeb(req.query.network);
 const address=resolveAccountWallet(req,web,req.query.address);
 const needBandwidth=networkFeatureEnabled("TRON_BANDWIDTH_ENABLED",req.query.network),needEnergy=networkFeatureEnabled("TRON_ENERGY_ENABLED",req.query.network);
 let sun;
 try { sun=await cachedProviderRead(`native:${getNetworkConfig(req.query.network).network}:${address.toLowerCase()}`,()=>web.trx.getBalance(address)); }
 catch(cause) {
  const error=new Error("Native TRX balance read failed on the Render-configured TRON RPC. Check the provider diagnostic for authentication, rate limiting, endpoint, or upstream errors.");
  error.status=502;error.expose=true;error.cause=cause;error.providerDiagnostic=getProviderFailureDiagnostic(cause,getNetworkConfig().fullHost,"native_balance");throw error;
 }
 let resources={},resourceWarning=null;
 if(needBandwidth||needEnergy){
  try{resources=await web.trx.getAccountResources(address);}
  catch(error){resourceWarning="Account resource data is temporarily unavailable from the configured provider";}
 }
 res.json({
  network:getNetworkConfig(req.query.network).network,address,trxSun:String(sun),trx:(Number(sun)/1e6).toFixed(6),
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
  if(action==="approve"&&String(req.body?.spenderAddress||"").trim()===SUN_TRON_MAINNET_PERMIT2){
    const pendingApproval=await PreparedTransaction.findOne({
      userId:req.user._id,action:"approve",network:result.network,signerAddress:result.signerAddress,
      contractAddress:result.contractAddress,"operation.spenderAddress":SUN_TRON_MAINNET_PERMIT2,
      status:{$in:["prepared","signing","signed","broadcasting","broadcast_unknown","submitted"]},
      $or:[{expiresAt:{$gt:new Date()}},{status:{$in:["broadcasting","broadcast_unknown","submitted"]}}]
    }).sort({createdAt:-1});
    if(pendingApproval)return res.status(409).json({message:"A token-to-Permit2 approval is already prepared or awaiting confirmation. Check the existing transaction instead of creating another.",txID:pendingApproval.txID,status:pendingApproval.status});
  }
  await PreparedTransaction.create({txID:result.transaction.txID,userId:req.user._id,action:result.action,network:result.network,chainId:result.chainId,signerAddress:result.signerAddress,contractAddress:result.contractAddress||null,
    operation:action==="approve"?{spenderAddress:String(req.body?.spenderAddress||""),amountRaw:String(req.body?.amountRaw||"")}:null,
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
  if(["swap","permit2-approve"].includes(prepared.action)&&!networkFeatureEnabled("TRON_SWAP_QUOTES_ENABLED",prepared.network,false))return res.status(403).json({message:"Swap quote and execution permissions must remain enabled through signing and broadcast"});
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
    const target=web.address.fromHex(v.contract_address),networkConfig=getNetworkConfig(prepared.network),configured=networkConfig.contractAddress,registry=getConfiguredTokens(prepared.network).map(item=>item.contractAddress),allow=[configured,...networkConfig.allowedContractAddresses,...registry,...(prepared.action==="swap"?[SUN_TRON_MAINNET_UNIVERSAL_ROUTER]:[]),...(prepared.action==="permit2-approve"?[SUN_TRON_MAINNET_PERMIT2]:[]),...String(getNetworkEnvValue("TRON_ALLOWED_CONTRACT_ADDRESSES", prepared.network, "")||"").split(",")].map(x=>String(x||"").trim()).filter(Boolean).map(x=>web.address.toHex(x).toLowerCase());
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
      chainId:prepared.chainId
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
  const prepared=await PreparedTransaction.findOne({txID,userId:req.user._id});
  if(!prepared)return res.status(404).json({message:"Prepared transaction was not found for this account"});
  const config=getNetworkConfig(prepared.network);
  if(prepared.chainId!==config.chainId)return res.status(409).json({message:"Prepared transaction belongs to a different configured network"});
  assertBalanceWriteEnabled(prepared.action,prepared.network);
  assertNetworkWritesEnabled(prepared.action,prepared.network);
  const actionFlag=prepared.action==="trx-transfer"?"TRON_TRX_TRANSFER_ENABLED":getTokenActionFeatureFlag(prepared.action);
  if(["swap","permit2-approve"].includes(prepared.action)&&!networkFeatureEnabled("TRON_SWAP_QUOTES_ENABLED",prepared.network,false))return res.status(403).json({message:"Swap quote and execution permissions must remain enabled through signing and broadcast"});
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
    const result=await broadcastSignedTransaction({transaction,prepared:{...prepared.toObject(),status:"signed"},web,network:config.network,chainId:config.chainId});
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
  if(status==="confirmed"&&prepared.action==="permit2-approve"){
    const operation=prepared.operation||{};
    const allowance=await readPermit2Allowance(web,prepared.signerAddress,operation.tokenAddress,operation.spenderAddress);
    const verified=allowance.amount>=BigInt(operation.amountRaw)&&allowance.expiration>=BigInt(operation.expiration);
    effectVerification={verified,allowanceRaw:allowance.amount.toString(),expiration:allowance.expiration.toString(),expectedAmountRaw:operation.amountRaw,expectedExpiration:String(operation.expiration)};
    if(!verified)status="pending";
  }
  if(status==="confirmed"&&prepared.action==="swap"){
    const operation=prepared.operation||{};
    const ownerHex=web.address.toHex(prepared.signerAddress).replace(/^41/i,"").toLowerCase();
    const outputHex=web.address.toHex(operation.outputContractAddress).replace(/^41/i,"").toLowerCase();
    const transferTopic="ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
    let received=0n;
    for(const log of Array.isArray(info.log)?info.log:[]){
      const logAddress=String(log.address||"").replace(/^0x/i,"").replace(/^41/i,"").toLowerCase();
      const topics=Array.isArray(log.topics)?log.topics.map(value=>String(value||"").replace(/^0x/i,"").toLowerCase()):[];
      if(logAddress!==outputHex||topics[0]!==transferTopic||topics.length<3)continue;
      const data=String(log.data||"").replace(/^0x/i,"");
      if(!/^[0-9a-f]{64}$/i.test(data))continue;
      const amount=BigInt("0x"+data);
      if(topics[2].slice(-40)===ownerHex)received+=amount;
      if(topics[1].slice(-40)===ownerHex)received-=amount;
    }
    const minimum=BigInt(operation.amountOutMinimumRaw||"0");
    const netReceived=received>0n?received:0n;
    effectVerification={verified:netReceived>=minimum,receivedRaw:netReceived.toString(),receivedAmount:formatUnits(netReceived,Number(operation.outputDecimals||6)),minimumRaw:minimum.toString(),outputContractAddress:operation.outputContractAddress,recipientAddress:prepared.signerAddress};
    if(!effectVerification.verified)status="pending";
  }
  if(status!=="pending"){
    await PreparedTransaction.updateOne({txID,userId:req.user._id},{$set:{status,blockNumber:info.blockNumber??null,blockTimeStamp:info.blockTimeStamp?new Date(info.blockTimeStamp):null,failureReason:status==="failed"?(receiptResult||"CONTRACT_EXECUTION_FAILED"):null}});
    if(status==="confirmed")await User.updateOne({_id:req.user._id},{$addToSet:{transactions:{txID,network:prepared.network,contractAddress:prepared.action==="swap"?(prepared.operation?.outputContractAddress||actualContract||prepared.contractAddress):actualContract||prepared.contractAddress||"native",status:"confirmed",timestamp:info.blockTimeStamp?new Date(info.blockTimeStamp):new Date()}}});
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

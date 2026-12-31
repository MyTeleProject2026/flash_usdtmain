import { getNetworkConfig, getNetworkEnvValue, getTronWeb, getTokenContract, networkFeatureEnabled } from "./tronService.js";

const FACTORY_ABI = [
  { constant:true, inputs:[{name:"",type:"address"},{name:"",type:"address"}], name:"getPool", outputs:[{name:"",type:"address"}], stateMutability:"view", type:"function" },
  { constant:false, inputs:[{name:"tokenA",type:"address"},{name:"tokenB",type:"address"}], name:"createPool", outputs:[{name:"pool",type:"address"}], stateMutability:"nonpayable", type:"function" },
  { constant:true, inputs:[], name:"allPoolsLength", outputs:[{name:"",type:"uint256"}], stateMutability:"view", type:"function" },
  { constant:true, inputs:[{name:"",type:"uint256"}], name:"allPools", outputs:[{name:"",type:"address"}], stateMutability:"view", type:"function" }
];
const POOL_ABI = [
  { constant:true, inputs:[], name:"token0", outputs:[{name:"",type:"address"}], stateMutability:"view", type:"function" },
  { constant:true, inputs:[], name:"token1", outputs:[{name:"",type:"address"}], stateMutability:"view", type:"function" },
  { constant:true, inputs:[], name:"getReserves", outputs:[{name:"reserve0",type:"uint112"},{name:"reserve1",type:"uint112"}], stateMutability:"view", type:"function" },
  { constant:true, inputs:[], name:"totalSupply", outputs:[{name:"",type:"uint256"}], stateMutability:"view", type:"function" },
  { constant:true, inputs:[{name:"account",type:"address"}], name:"balanceOf", outputs:[{name:"",type:"uint256"}], stateMutability:"view", type:"function" },
  { constant:false, inputs:[{name:"amount0Desired",type:"uint256"},{name:"amount1Desired",type:"uint256"},{name:"minLiquidity",type:"uint256"},{name:"recipient",type:"address"}], name:"addLiquidity", outputs:[{name:"amount0",type:"uint256"},{name:"amount1",type:"uint256"},{name:"liquidity",type:"uint256"}], stateMutability:"nonpayable", type:"function" },
  { constant:true, inputs:[{name:"tokenIn",type:"address"},{name:"amountIn",type:"uint256"}], name:"getAmountOut", outputs:[{name:"",type:"uint256"}], stateMutability:"view", type:"function" }
];
const ROUTER_ABI = [
  { constant:true, inputs:[], name:"factory", outputs:[{name:"",type:"address"}], stateMutability:"view", type:"function" },
  { constant:true, inputs:[{name:"amountIn",type:"uint256"},{name:"path",type:"address[]"}], name:"getAmountsOut", outputs:[{name:"amounts",type:"uint256[]"}], stateMutability:"view", type:"function" }
];
const TRANSFER_TOPIC = "ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const normalizeAddress = (web,address) => {
  if(typeof address!=="string"||!web.isAddress(address)) {
    const error=new Error("A valid TRON TRC-20 contract address is required");
    error.status=400;error.expose=true;throw error;
  }
  return web.address.fromHex(web.address.toHex(address));
};
const asBigInt = (value,label) => {
  try {
    const result=BigInt(String(value));
    if(result<0n)throw new Error();
    return result;
  } catch {
    const error=new Error(label+" must be a non-negative integer in raw token units");
    error.status=400;error.expose=true;throw error;
  }
};
export function getVexaSwapConfig(network=null,{requireSwap=false}={}) {
  const config=getNetworkConfig(network);
  const enabled=networkFeatureEnabled("TRON_VEXASWAP_ENABLED",config.network,false);
  const swapEnabled=enabled&&networkFeatureEnabled("TRON_VEXASWAP_SWAP_ENABLED",config.network,false);
  const factoryAddress=String(getNetworkEnvValue("TRON_VEXASWAP_FACTORY_ADDRESS",config.network,"")).trim();
  const routerAddress=String(getNetworkEnvValue("TRON_VEXASWAP_ROUTER_ADDRESS",config.network,"")).trim();
  if(!enabled) {
    const error=new Error("VexaSwap is disabled. Enable TRON_VEXASWAP_ENABLED in the backend environment after deploying and verifying its contracts.");
    error.status=503;error.expose=true;throw error;
  }
  if(!factoryAddress||!routerAddress) {
    const error=new Error("VexaSwap factory and router addresses are not configured. Set TRON_VEXASWAP_FACTORY_ADDRESS and TRON_VEXASWAP_ROUTER_ADDRESS after deployment.");
    error.status=503;error.expose=true;throw error;
  }
  if(requireSwap&&!swapEnabled) {
    const error=new Error("VexaSwap transactions are disabled by TRON_VEXASWAP_SWAP_ENABLED.");
    error.status=403;error.expose=true;throw error;
  }
  const web=getTronWeb(config.network);
  if(!web.isAddress(factoryAddress)||!web.isAddress(routerAddress)) {
    const error=new Error("VexaSwap factory or router address is invalid for the configured TRON network.");
    error.status=409;error.expose=true;throw error;
  }
  if(requireSwap&&config.feeLimit==null) {
    const error=new Error("TRON_FEE_LIMIT must be configured before preparing a VexaSwap transaction.");
    error.status=503;error.expose=true;throw error;
  }
  return { ...config, enabled, swapEnabled, factoryAddress, routerAddress };
}
async function readPools(web,config) {
  const factory=await web.contract(FACTORY_ABI,config.factoryAddress);
  const count=Number(await factory.allPoolsLength().call());
  const configuredMaximum=Number(getNetworkEnvValue("TRON_VEXASWAP_MAX_POOLS",config.network,"1000"));
  const maximum=Math.max(1,Math.min(Number.isFinite(configuredMaximum)&&configuredMaximum>0?Math.floor(configuredMaximum):1000,5000));
  if(!Number.isSafeInteger(count)||count<0) {
    const error=new Error("VexaSwap factory returned an invalid pool count.");
    error.status=502;error.expose=true;throw error;
  }
  // Permissionless pool creation means the registry can grow indefinitely.
  // Scan a bounded rolling window of the newest pools instead of disabling
  // every quote once the registry passes the configured discovery budget.
  // Operators can raise TRON_VEXASWAP_MAX_POOLS (up to 5000) when needed.
  const start=Math.max(0,count-maximum);
  const addresses=[];
  for(let offset=start;offset<count;offset+=20) {
    const end=Math.min(count,offset+20);
    const batch=await Promise.all(Array.from({length:end-offset},(_,i)=>factory.allPools(offset+i).call()));
    addresses.push(...batch.map(address=>normalizeAddress(web,address)));
  }
  return {addresses,totalPools:count,scannedFrom:start};
}
async function discoverGraph(web,config) {
  const discovery=await readPools(web,config);
  const poolAddresses=discovery.addresses;
  const graph=new Map();
  for(let offset=0;offset<poolAddresses.length;offset+=10) {
    const batch=await Promise.all(poolAddresses.slice(offset,offset+10).map(async address=>{
      const pool=await web.contract(POOL_ABI,address);
      const [token0,token1]=await Promise.all([pool.token0().call(),pool.token1().call()]);
      return {address,token0:normalizeAddress(web,token0),token1:normalizeAddress(web,token1)};
    }));
    for(const pool of batch) {
      for(const [from,to] of [[pool.token0,pool.token1],[pool.token1,pool.token0]]) {
        const key=from.toLowerCase();
        if(!graph.has(key))graph.set(key,[]);
        graph.get(key).push({ ...pool,from,to });
      }
    }
  }
  return {graph,poolCount:poolAddresses.length,totalPools:discovery.totalPools,scannedFrom:discovery.scannedFrom};
}
export function findVexaSwapPaths(graph,start,end,maxHops=4,maxRoutes=5000) {
  const found=[];
  let expansions=0;
  const maxExpansions=100000;
  const walk=(current,path,pools,seen)=>{
    if(pools.length>0&&current.toLowerCase()===end.toLowerCase()) {
      if(found.length>=maxRoutes) {
        const error=new Error("Too many possible VexaSwap routes to quote safely. Narrow the token pair or reduce pool discovery scope.");
        error.status=503;error.expose=true;throw error;
      }
      found.push({path,pools});return;
    }
    if(pools.length>=maxHops)return;
    for(const edge of graph.get(current.toLowerCase())||[]) {
      expansions++;
      if(expansions>maxExpansions) {
        const error=new Error("VexaSwap route search exceeded its safe computation budget; no partial or potentially inferior quote was returned.");
        error.status=503;error.expose=true;throw error;
      }
      if(seen.has(edge.to.toLowerCase()))continue;
      const nextSeen=new Set(seen);nextSeen.add(edge.to.toLowerCase());
      walk(edge.to,[...path,edge.to],[...pools,edge],nextSeen);
    }
  };
  walk(start,[start],[],new Set([start.toLowerCase()]));
  return found;
}
async function quotePath(web,route,amountIn) {
  let amount=amountIn;
  const amounts=[amount.toString()];
  for(const edge of route.pools) {
    const pool=await web.contract(POOL_ABI,edge.address);
    amount=asBigInt(await pool.getAmountOut(edge.from,amount.toString()).call(),"Quoted output");
    if(amount<=0n)return null;
    amounts.push(amount.toString());
  }
  return {amountOut:amount,amounts};
}

function sqrtBigInt(value){
  if(value<0n)throw new Error("Cannot square-root a negative liquidity amount");
  if(value<2n)return value;
  let x=value,y=(x+1n)>>1n;
  while(y<x){x=y;y=(x+value/x)>>1n;}
  return x;
}
async function getPoolAddress(web,config,tokenA,tokenB){
  const factory=await web.contract(FACTORY_ABI,config.factoryAddress);
  const value=await factory.getPool(tokenA,tokenB).call();
  const hex=String(web.address.toHex(value)).toLowerCase().replace(/^0x/,"");
  if(hex.endsWith("0".repeat(40)))return null;
  return normalizeAddress(web,value);
}
export async function getVexaSwapPoolInfo({tokenA,tokenB,signerAddress=null,network=null}){
  const config=getVexaSwapConfig(network),web=getTronWeb(config.network);
  const a=normalizeAddress(web,tokenA),b=normalizeAddress(web,tokenB);
  if(a.toLowerCase()===b.toLowerCase()){
    const error=new Error("Choose two different token contracts.");
    error.status=400;error.expose=true;throw error;
  }
  const poolAddress=await getPoolAddress(web,config,a,b);
  if(!poolAddress)return {network:config.network,exists:false,tokenA:a,tokenB:b,poolAddress:null};
  const pool=await web.contract(POOL_ABI,poolAddress);
  const [token0Raw,token1Raw,reserves,totalSupply,lpBalance]=await Promise.all([
    pool.token0().call(),pool.token1().call(),pool.getReserves().call(),
    pool.totalSupply().call(),
    signerAddress?pool.balanceOf(normalizeAddress(web,signerAddress)).call():Promise.resolve(null)
  ]);
  const token0=normalizeAddress(web,token0Raw),token1=normalizeAddress(web,token1Raw);
  const pairMatches=(token0.toLowerCase()===a.toLowerCase()&&token1.toLowerCase()===b.toLowerCase())||
    (token0.toLowerCase()===b.toLowerCase()&&token1.toLowerCase()===a.toLowerCase());
  if(!pairMatches)throw Object.assign(new Error("VexaSwap factory returned a pool for a different token pair."),{status:502,expose:true});
  return {
    network:config.network,exists:true,poolAddress,tokenA:a,tokenB:b,
    token0:normalizeAddress(web,token0),token1:normalizeAddress(web,token1),
    reserve0Raw:String(reserves[0]),reserve1Raw:String(reserves[1]),
    totalSupplyRaw:String(totalSupply),lpBalanceRaw:lpBalance==null?null:String(lpBalance)
  };
}
export async function buildUnsignedVexaPoolCreation({tokenA,tokenB,signerAddress,network=null}){
  const config=getVexaSwapConfig(network),web=getTronWeb(config.network);
  if(config.feeLimit==null)throw Object.assign(new Error("TRON_FEE_LIMIT must be configured before preparing pool creation."),{status:503,expose:true});
  if(!networkFeatureEnabled("TRON_VEXASWAP_POOL_CREATE_ENABLED",config.network,false)){
    const error=new Error("VexaSwap pool creation is disabled by TRON_VEXASWAP_POOL_CREATE_ENABLED.");
    error.status=403;error.expose=true;throw error;
  }
  const signer=normalizeAddress(web,signerAddress),a=normalizeAddress(web,tokenA),b=normalizeAddress(web,tokenB);
  if(a.toLowerCase()===b.toLowerCase())throw Object.assign(new Error("Choose two different token contracts."),{status:400,expose:true});
  const existing=await getPoolAddress(web,config,a,b);
  if(existing)throw Object.assign(new Error("A VexaSwap pool already exists for this token pair."),{status:409,expose:true});
  const built=await web.transactionBuilder.triggerSmartContract(
    config.factoryAddress,"createPool(address,address)",
    {feeLimit:config.feeLimit,callValue:0,shouldPollResponse:false},
    [{type:"address",value:a},{type:"address",value:b}],signer
  );
  if(!built?.result?.result||!built.transaction?.txID||!built.transaction?.raw_data_hex){
    const error=new Error("The TRON RPC did not return a complete unsigned pool-creation transaction.");
    error.status=502;error.expose=true;throw error;
  }
  return {network:config.network,chainId:config.chainId,action:"vexaswap-create-pool",
    contractAddress:config.factoryAddress,signerAddress:signer,transaction:built.transaction,
    operation:{tokenA:a,tokenB:b,factoryAddress:config.factoryAddress},
    signingRequired:true,broadcastByServer:false};
}

export async function buildUnsignedVexaRemoveLiquidity({tokenA,tokenB,liquidityRaw,slippageBps=100,signerAddress,network=null}){
  const config=getVexaSwapConfig(network),web=getTronWeb(config.network);
  if(config.feeLimit==null)throw Object.assign(new Error("TRON_FEE_LIMIT must be configured before preparing liquidity withdrawal."),{status:503,expose:true});
  if(!networkFeatureEnabled("TRON_VEXASWAP_LIQUIDITY_WITHDRAW_ENABLED",config.network,false)){
    const error=new Error("VexaSwap liquidity withdrawals are disabled by TRON_VEXASWAP_LIQUIDITY_WITHDRAW_ENABLED.");
    error.status=403;error.expose=true;throw error;
  }
  const signer=normalizeAddress(web,signerAddress);
  const info=await getVexaSwapPoolInfo({tokenA,tokenB,signerAddress:signer,network:config.network});
  if(!info.exists)throw Object.assign(new Error("No VexaSwap pool exists for this token pair."),{status:404,expose:true});
  const liquidity=asBigInt(liquidityRaw,"liquidityRaw");
  const balance=BigInt(info.lpBalanceRaw||"0");
  const supply=BigInt(info.totalSupplyRaw),reserve0=BigInt(info.reserve0Raw),reserve1=BigInt(info.reserve1Raw);
  if(liquidity<=0n||liquidity>balance||liquidity>=supply){
    const error=new Error("LP withdrawal amount must be positive, no greater than your LP balance, and less than total pool supply.");
    error.status=400;error.expose=true;throw error;
  }
  const amount0=liquidity*reserve0/supply,amount1=liquidity*reserve1/supply;
  const bps=Number(slippageBps);
  if(!Number.isInteger(bps)||bps<1||bps>5000)throw Object.assign(new Error("Slippage tolerance must be between 1 and 5000 basis points."),{status:400,expose:true});
  const minAmount0=amount0*BigInt(10000-bps)/10000n;
  const minAmount1=amount1*BigInt(10000-bps)/10000n;
  const built=await web.transactionBuilder.triggerSmartContract(
    info.poolAddress,"removeLiquidity(uint256,uint256,uint256,address)",
    {feeLimit:config.feeLimit,callValue:0,shouldPollResponse:false},
    [
      {type:"uint256",value:liquidity.toString()},
      {type:"uint256",value:minAmount0.toString()},
      {type:"uint256",value:minAmount1.toString()},
      {type:"address",value:signer}
    ],signer
  );
  if(!built?.result?.result||!built.transaction?.txID||!built.transaction?.raw_data_hex){
    const error=new Error("The TRON RPC did not return a complete unsigned liquidity withdrawal transaction.");
    error.status=502;error.expose=true;throw error;
  }
  return {network:config.network,chainId:config.chainId,action:"vexaswap-remove-liquidity",
    contractAddress:info.poolAddress,signerAddress:signer,transaction:built.transaction,
    operation:{...info,liquidityRaw:liquidity.toString(),expectedAmount0Raw:amount0.toString(),
      expectedAmount1Raw:amount1.toString(),minAmount0Raw:minAmount0.toString(),minAmount1Raw:minAmount1.toString()},
    signingRequired:true,broadcastByServer:false};
}

export async function buildUnsignedVexaAddLiquidity({tokenA,tokenB,amount0Raw,amount1Raw,slippageBps=100,signerAddress,network=null}){
  const config=getVexaSwapConfig(network),web=getTronWeb(config.network);
  if(config.feeLimit==null)throw Object.assign(new Error("TRON_FEE_LIMIT must be configured before preparing liquidity transactions."),{status:503,expose:true});
  if(!networkFeatureEnabled("TRON_VEXASWAP_LIQUIDITY_ENABLED",config.network,false)){
    const error=new Error("VexaSwap liquidity deposits are disabled by TRON_VEXASWAP_LIQUIDITY_ENABLED.");
    error.status=403;error.expose=true;throw error;
  }
  const signer=normalizeAddress(web,signerAddress),info=await getVexaSwapPoolInfo({tokenA,tokenB,signerAddress:signer,network:config.network});
  if(!info.exists)throw Object.assign(new Error("Create this token pair's pool before adding liquidity."),{status:404,expose:true});
  const amount0=asBigInt(amount0Raw,"amount0Raw"),amount1=asBigInt(amount1Raw,"amount1Raw");
  if(amount0<=0n||amount1<=0n)throw Object.assign(new Error("Both liquidity amounts must be positive."),{status:400,expose:true});
  const reserve0=BigInt(info.reserve0Raw),reserve1=BigInt(info.reserve1Raw),supply=BigInt(info.totalSupplyRaw);
  let expected;
  if(supply===0n)expected=sqrtBigInt(amount0*amount1)-1000n;
  else{
    if(reserve0===0n||reserve1===0n)throw Object.assign(new Error("Pool reserve state is invalid."),{status:409,expose:true});
    const l0=amount0*supply/reserve0,l1=amount1*supply/reserve1;
    expected=l0<l1?l0:l1;
  }
  if(expected<=0n)throw Object.assign(new Error("Liquidity deposit is too small to mint LP shares."),{status:400,expose:true});
  const bps=Number(slippageBps);
  if(!Number.isInteger(bps)||bps<1||bps>5000)throw Object.assign(new Error("Slippage tolerance must be between 1 and 5000 basis points."),{status:400,expose:true});
  const minLiquidity=expected*BigInt(10000-bps)/10000n;
  const built=await web.transactionBuilder.triggerSmartContract(
    info.poolAddress,"addLiquidity(uint256,uint256,uint256,address)",
    {feeLimit:config.feeLimit,callValue:0,shouldPollResponse:false},
    [
      {type:"uint256",value:amount0.toString()},
      {type:"uint256",value:amount1.toString()},
      {type:"uint256",value:minLiquidity.toString()},
      {type:"address",value:signer}
    ],signer
  );
  if(!built?.result?.result||!built.transaction?.txID||!built.transaction?.raw_data_hex){
    const error=new Error("The TRON RPC did not return a complete unsigned liquidity transaction.");
    error.status=502;error.expose=true;throw error;
  }
  return {network:config.network,chainId:config.chainId,action:"vexaswap-add-liquidity",
    contractAddress:info.poolAddress,signerAddress:signer,transaction:built.transaction,
    operation:{...info,amount0Raw:amount0.toString(),amount1Raw:amount1.toString(),
      minLiquidityRaw:minLiquidity.toString(),expectedLiquidityRaw:expected.toString()},
    signingRequired:true,broadcastByServer:false};
}

export async function quoteVexaSwap({tokenIn,tokenOut,amountInRaw,network=null,signerAddress=null}) {
  const config=getVexaSwapConfig(network);
  const web=getTronWeb(config.network);
  const input=normalizeAddress(web,tokenIn),output=normalizeAddress(web,tokenOut);
  if(input.toLowerCase()===output.toLowerCase()) {
    const error=new Error("Choose two different token contracts to swap.");
    error.status=400;error.expose=true;throw error;
  }
  const amountIn=asBigInt(amountInRaw,"amountInRaw");
  if(amountIn<=0n) {
    const error=new Error("Enter a positive swap amount.");
    error.status=400;error.expose=true;throw error;
  }
  const {graph,poolCount,totalPools,scannedFrom}=await discoverGraph(web,config);
  const routes=findVexaSwapPaths(graph,input,output,4,5000);
  if(!routes.length) {
    const error=new Error("No VexaSwap liquidity route exists between these contracts. A pool path with real reserves must be created and funded first.");
    error.status=404;error.expose=true;throw error;
  }
  const quoted=[];
  // Bound provider concurrency while still evaluating every enumerated route.
  for(let offset=0;offset<routes.length;offset+=20) {
    const batch=await Promise.all(routes.slice(offset,offset+20).map(async route=>{
      try{return {...route,...await quotePath(web,route,amountIn)};}catch{return null;}
    }));
    quoted.push(...batch);
  }
  const viable=quoted.filter(item=>item&&item.amountOut>0n).sort((a,b)=>a.amountOut===b.amountOut?0:a.amountOut>b.amountOut?-1:1);
  if(!viable.length) {
    const error=new Error("VexaSwap routes exist, but their reserves cannot satisfy this amount. Check pool liquidity and token transfer restrictions.");
    error.status=409;error.expose=true;throw error;
  }
  const best=viable[0];
  // Cross-check the locally discovered best path against the deployed router's
  // own quote method before presenting an executable quote.
  const router=await web.contract(ROUTER_ABI,config.routerAddress);
  const linkedFactory=normalizeAddress(web,await router.factory().call());
  if(linkedFactory.toLowerCase()!==config.factoryAddress.toLowerCase()){
    const error=new Error("Configured VexaSwap router is linked to a different factory. Trading is blocked until both contract addresses match.");
    error.status=409;error.expose=true;throw error;
  }
  const routerAmounts=await router.getAmountsOut(amountIn.toString(),best.path).call();
  const routerOut=asBigInt(routerAmounts[routerAmounts.length-1],"Router quote");
  if(routerOut!==best.amountOut) {
    const error=new Error("VexaSwap pool discovery and router quote disagree. Trading is blocked until the deployed contracts are consistent.");
    error.status=502;error.expose=true;throw error;
  }
  let allowanceRaw=null;
  if(signerAddress) {
    const signer=normalizeAddress(web,signerAddress);
    const {contract}=await getTokenContract(input,config.network,{enforceAllowlist:false});
    allowanceRaw=String(await contract.allowance(signer,config.routerAddress).call());
  }
  return {
    network:config.network,chainId:config.chainId,tokenIn:input,tokenOut:output,
    routerAddress:config.routerAddress,allowanceRaw,
    requiresApproval:allowanceRaw==null?null:BigInt(allowanceRaw)<amountIn,
    amountInRaw:amountIn.toString(),amountOutRaw:best.amountOut.toString(),
    amountsRaw:best.amounts,path:best.path,poolAddresses:best.pools.map(pool=>pool.address),
    hops:best.pools.length,poolCount,totalPools,scannedFrom,feeBps:30,
    quoteSource:"vexaswap_onchain_pool_reserves",
    priceImpactWarning:"Output is an on-chain pool quote and may change before confirmation. Minimum output is enforced by the router."
  };
}
export async function buildUnsignedVexaSwap({tokenIn,tokenOut,amountInRaw,minAmountOutRaw,signerAddress,slippageBps=100,network=null,deadlineSeconds=1200}) {
  const config=getVexaSwapConfig(network,{requireSwap:true});
  const web=getTronWeb(config.network);
  const signer=normalizeAddress(web,signerAddress);
  const quote=await quoteVexaSwap({tokenIn,tokenOut,amountInRaw,network:config.network,signerAddress:signer});
  if(quote.requiresApproval===true){
    const error=new Error("VexaSwap router allowance is insufficient. Confirm the exact input-token approval before preparing this swap.");
    error.status=403;error.expose=true;throw error;
  }
  const amountIn=asBigInt(amountInRaw,"amountInRaw");
  const minOut=asBigInt(minAmountOutRaw,"minAmountOutRaw");
  const quotedOut=BigInt(quote.amountOutRaw);
  if(minOut<=0n||minOut>quotedOut) {
    const error=new Error("Minimum output must be positive and cannot exceed the current on-chain quote.");
    error.status=400;error.expose=true;throw error;
  }
  const bps=Number(slippageBps);
  if(!Number.isInteger(bps)||bps<1||bps>5000) {
    const error=new Error("Slippage tolerance must be between 1 and 5000 basis points.");
    error.status=400;error.expose=true;throw error;
  }
  const calculatedMinimum=quotedOut*BigInt(10000-bps)/10000n;
  if(minOut<calculatedMinimum) {
    const error=new Error("Minimum output is below the selected slippage protection. Recalculate the minimum output from the latest quote.");
    error.status=400;error.expose=true;throw error;
  }
  const deadline= Math.floor(Date.now()/1000)+Math.min(3600,Math.max(60,Number(deadlineSeconds)||1200));
  const built=await web.transactionBuilder.triggerSmartContract(
    config.routerAddress,
    "swapExactTokensForTokens(uint256,uint256,address[],address,uint256)",
    {feeLimit:config.feeLimit,callValue:0,shouldPollResponse:false},
    [
      {type:"uint256",value:amountIn.toString()},
      {type:"uint256",value:minOut.toString()},
      {type:"address[]",value:quote.path},
      {type:"address",value:signer},
      {type:"uint256",value:String(deadline)}
    ],
    signer
  );
  if(!built?.result?.result||!built.transaction?.txID||!built.transaction?.raw_data_hex) {
    const error=new Error("The configured TRON RPC did not return a complete unsigned VexaSwap transaction.");
    error.status=502;error.expose=true;throw error;
  }
  return {
    network:config.network,chainId:config.chainId,action:"vexaswap",
    contractAddress:config.routerAddress,signerAddress:signer,
    method:"swapExactTokensForTokens(uint256,uint256,address[],address,uint256)",
    transaction:built.transaction,signingRequired:true,broadcastByServer:false,
    quote:{...quote,minAmountOutRaw:minOut.toString(),slippageBps:bps,deadline}
  };
}
export function verifyVexaSwapOutput({logs,web,operation,signerAddress}) {
  if(!operation||!Array.isArray(logs))return {verified:false,reason:"Confirmed receipt does not contain verifiable swap event logs",amountOutRaw:null};
  const expectedToken=String(operation.tokenOut||"");
  const pools=Array.isArray(operation.poolAddresses)?operation.poolAddresses:[];
  const finalPool=pools.length?pools[pools.length-1]:null;
  if(!finalPool)return {verified:false,reason:"Prepared swap is missing its final pool address",amountOutRaw:null};
  const expectedFrom=web.address.toHex(finalPool).toLowerCase().replace(/^0x/,"").slice(-40);
  const expectedTo=web.address.toHex(signerAddress).toLowerCase().replace(/^0x/,"").slice(-40);
  let total=0n;
  for(const log of logs) {
    if(!log||!Array.isArray(log.topics)||log.topics.length<3)continue;
    if(String(log.topics[0]).toLowerCase().replace(/^0x/,"")!==TRANSFER_TOPIC)continue;
    let contract;
    try{contract=web.address.fromHex(String(log.address||""));}catch{continue;}
    if(web.address.toHex(contract).toLowerCase()!==web.address.toHex(expectedToken).toLowerCase())continue;
    const sender=String(log.topics[1]).toLowerCase().replace(/^0x/,"").slice(-40);
    const recipient=String(log.topics[2]).toLowerCase().replace(/^0x/,"").slice(-40);
    if(sender!==expectedFrom||recipient!==expectedTo)continue;
    const data=String(log.data||"").replace(/^0x/,"");
    if(!/^[0-9a-f]+$/i.test(data))continue;
    total+=BigInt("0x"+data);
  }
  const minimum=asBigInt(operation.minAmountOutRaw,"minAmountOutRaw");
  return {verified:total>=minimum,amountOutRaw:total.toString(),minimumAmountOutRaw:minimum.toString(),reason:total>=minimum?null:"Confirmed receipt output is below the prepared minimum amount"};
}

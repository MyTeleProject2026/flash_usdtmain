import test from "node:test";
import assert from "node:assert/strict";
import { getConfiguredTokens, getTokenMarketPrice, isUserRegisteredCustomToken } from "../src/server/services/tokenRegistry.js";

const keys=["TRON_NETWORK","TRON_NETWORK_ENABLED","TRON_CHAIN_ID","TRON_RPC_URL","TRON_CONTRACT_ADDRESS","TRON_TOKEN_DECIMALS","TRON_TOKENS_JSON","TRON_TOKEN_PRICE_SOURCE","TRON_TOKEN_PRICE_USD","TRON_TOKEN_PRICE_NETWORK","TRON_TOKEN_PRICE_API_URL","TRON_TOKEN_PRICE_API_KEY","TRON_TOKEN_PRICE_API_KEY_HEADER","TRON_CONTRACT_ALLOWLIST_ENABLED","TRON_ALLOWED_CONTRACT_ADDRESSES"];
function withEnv(values,run){const previous=Object.fromEntries(keys.map(key=>[key,process.env[key]]));for(const key of keys)delete process.env[key];Object.assign(process.env,values);try{return run();}finally{for(const key of keys){if(previous[key]===undefined)delete process.env[key];else process.env[key]=previous[key];}}}

test("treats the token registry as belonging to the one Render-selected network",()=>withEnv({TRON_NETWORK:"active-network",TRON_TOKENS_JSON:JSON.stringify([{network:"legacy-mainnet-tag",contractAddress:"TOne",decimals:6},{network:"legacy-testnet-tag",contractAddress:"TTwo",decimals:18}])},()=>{const tokens=getConfiguredTokens();assert.equal(tokens.length,2);assert.deepEqual(tokens.map(x=>x.network),["active-network","active-network"]);}));
test("adds the generic configured contract to the active token registry",()=>withEnv({TRON_NETWORK:"active-network",TRON_CONTRACT_ADDRESS:"TDefault",TRON_TOKEN_DECIMALS:"6",TRON_TOKEN_PRICE_SOURCE:"operator-configured",TRON_TOKEN_PRICE_USD:"1"},()=>{const [token]=getConfiguredTokens();assert.equal(token.contractAddress,"TDefault");assert.equal(token.decimals,6);assert.equal(token.priceUsd,"1");}));
test("rejects malformed token registry JSON and invalid decimals",()=>{withEnv({TRON_TOKENS_JSON:"{"},()=>assert.throws(()=>getConfiguredTokens(),/valid JSON array/));withEnv({TRON_TOKENS_JSON:JSON.stringify([{contractAddress:"TBad",decimals:31}])},()=>assert.throws(()=>getConfiguredTokens(),/decimals must be an integer/));});
test("operator-configured pricing never invents a quote",async()=>{const result=await getTokenMarketPrice({contractAddress:"TToken",tokenConfig:{priceSource:"operator-configured"}});assert.equal(result.priceUsd,null);});
test("operator-configured pricing never masquerades as a market quote",async()=>withEnv({TRON_NETWORK:"active-network",TRON_NETWORK_ENABLED:"true",TRON_RPC_URL:"https://rpc.example",TRON_CHAIN_ID:"test-chain",TRON_TOKEN_PRICE_SOURCE:"operator-configured",TRON_TOKEN_PRICE_USD:"1"},async()=>{const result=await getTokenMarketPrice({contractAddress:"TToken",tokenConfig:{network:"active-network",priceSource:"operator-configured",priceUsd:"1"}});assert.equal(result.priceUsd,null);assert.equal(result.source,null);assert.match(result.unavailableReason,/not verified market prices/);}));
test("uses the CoinGecko on-chain URL, exact contract address and API key header",async()=>{const oldFetch=globalThis.fetch;let url,headers;globalThis.fetch=async(value,options)=>{url=String(value);headers=options.headers;return{ok:true,json:async()=>({data:{attributes:{token_prices:{TToken:"1.0004"}}}})};};try{await withEnv({TRON_TOKEN_PRICE_SOURCE:"coingecko",TRON_TOKEN_PRICE_API_KEY:"demo-key",TRON_TOKEN_PRICE_API_KEY_HEADER:"x-cg-demo-api-key",TRON_TOKEN_PRICE_API_URL:"https://api.coingecko.com/api/v3/onchain/simple/networks/{network}/token_price/{addresses}",TRON_TOKEN_PRICE_NETWORK:"tron"},async()=>{const result=await getTokenMarketPrice({contractAddress:"TToken",tokenConfig:{network:"",priceSource:"coingecko",priceNetwork:"tron"}});assert.equal(url,"https://api.coingecko.com/api/v3/onchain/simple/networks/tron/token_price/TToken");assert.equal(headers["x-cg-demo-api-key"],"demo-key");assert.equal(result.priceUsd,"1.0004");});}finally{globalThis.fetch=oldFetch;}});
test("falls back to the built-in exact-address market endpoint when a legacy price URL is malformed",async()=>{
 const oldFetch=globalThis.fetch;let requestedUrl,requestedHeaders;
 globalThis.fetch=async(value,options)=>{requestedUrl=String(value);requestedHeaders=options.headers;return{ok:true,json:async()=>({data:[{id:"tron_TToken",attributes:{address:"TToken",price_usd:"0.9975"}}]})};};
 try{
  await withEnv({TRON_TOKEN_PRICE_SOURCE:"coingecko",TRON_TOKEN_PRICE_API_KEY:"demo-key",TRON_TOKEN_PRICE_API_KEY_HEADER:"x-cg-demo-api-key",TRON_TOKEN_PRICE_API_URL:"https://prices.example/static",TRON_TOKEN_PRICE_NETWORK:"tron"},async()=>{
   const result=await getTokenMarketPrice({contractAddress:"TToken",tokenConfig:{network:"",priceSource:"coingecko",priceNetwork:"tron"}});
   assert.equal(requestedUrl,"https://api.geckoterminal.com/api/v2/simple/networks/tron/token_price/TToken");
   assert.equal(requestedHeaders.Accept,"application/json;version=20230203");
   assert.equal(result.priceUsd,"0.9975");
   assert.equal(result.source,"coingecko");
  });
 }finally{globalThis.fetch=oldFetch;}
});
test("preserves per-token metadata and market-price overrides for the active network",()=>withEnv({TRON_NETWORK:"operator-selected",TRON_TOKEN_PRICE_SOURCE:"coingecko",TRON_TOKEN_PRICE_NETWORK:"tron",TRON_TOKEN_PRICE_API_URL:"https://prices.example/{network}/{addresses}",TRON_TOKENS_JSON:JSON.stringify([{contractAddress:"TUsdt",name:"Tether USD",symbol:"USDT",decimals:6,priceSource:"coingecko",priceNetwork:"tron",priceApiUrl:"https://prices.example/{network}/{addresses}"},{contractAddress:"TCustom",name:"Custom Asset",symbol:"CST",decimals:18,priceSource:"operator-configured",priceUsd:"0.9"}])},()=>{const tokens=getConfiguredTokens();assert.equal(tokens.length,2);assert.equal(tokens[0].network,"operator-selected");assert.equal(tokens[0].priceApiUrl,"https://prices.example/{network}/{addresses}");assert.equal(tokens[1].priceUsd,"0.9");assert.equal(tokens[1].decimals,18);}));

test("reads an address-specific USD quote from a GeckoTerminal token response",async()=>{const oldFetch=globalThis.fetch;globalThis.fetch=async()=>({ok:true,json:async()=>({data:[{id:"tron_TGeckoExact9987",attributes:{address:"TGeckoExact9987",price_usd:"0.9987"}}]})});try{await withEnv({TRON_TOKEN_PRICE_SOURCE:"geckoterminal",TRON_TOKEN_PRICE_API_KEY:"demo-key",TRON_TOKEN_PRICE_API_KEY_HEADER:"x-cg-demo-api-key",TRON_TOKEN_PRICE_API_URL:"https://prices.example/{network}/{addresses}",TRON_TOKEN_PRICE_NETWORK:"tron"},async()=>{const result=await getTokenMarketPrice({contractAddress:"TGeckoExact9987",tokenConfig:{network:"",priceSource:"geckoterminal",priceNetwork:"tron",priceApiUrl:"https://prices.example/{network}/{addresses}"}});assert.equal(result.priceUsd,"0.9987");assert.equal(result.source,"geckoterminal");});}finally{globalThis.fetch=oldFetch;}});
test("does not substitute another contract's USDT quote for the requested token",async()=>{const oldFetch=globalThis.fetch;globalThis.fetch=async()=>({ok:true,json:async()=>({data:{attributes:{token_prices:{TUsdt:"1.0000"}}}})});try{await withEnv({TRON_TOKEN_PRICE_SOURCE:"geckoterminal",TRON_TOKEN_PRICE_API_KEY:"demo-key",TRON_TOKEN_PRICE_API_KEY_HEADER:"x-cg-demo-api-key",TRON_TOKEN_PRICE_API_URL:"https://prices.example/{network}/{addresses}",TRON_TOKEN_PRICE_NETWORK:"tron"},async()=>{const result=await getTokenMarketPrice({contractAddress:"TCustom",tokenConfig:{network:"",priceSource:"geckoterminal",priceNetwork:"tron",priceApiUrl:"https://prices.example/{network}/{addresses}"}});assert.equal(result.priceUsd,null);assert.match(result.unavailableReason,/exact network and contract address/);});}finally{globalThis.fetch=oldFetch;}});

test("rejects an unscoped top-level price even when the response contains a USD value",async()=>{const oldFetch=globalThis.fetch;globalThis.fetch=async()=>({ok:true,json:async()=>({price_usd:"1.0000"})});try{await withEnv({TRON_TOKEN_PRICE_SOURCE:"geckoterminal",TRON_TOKEN_PRICE_API_KEY:"demo-key",TRON_TOKEN_PRICE_API_KEY_HEADER:"x-cg-demo-api-key",TRON_TOKEN_PRICE_API_URL:"https://prices.example/{network}/{addresses}",TRON_TOKEN_PRICE_NETWORK:"tron"},async()=>{const result=await getTokenMarketPrice({contractAddress:"TGeckoUnscoped",tokenConfig:{network:"",priceSource:"geckoterminal",priceNetwork:"tron",priceApiUrl:"https://prices.example/{network}/{addresses}"}});assert.equal(result.priceUsd,null);assert.match(result.unavailableReason,/exact network and contract address/);});}finally{globalThis.fetch=oldFetch;}});


test("only the authenticated user's registered custom token receives the scoped write-allowlist exception",()=>{
  const addresses=new Map([
    ["TRegistered","410000000000000000000000000000000000000001"],
    ["TUnregistered","410000000000000000000000000000000000000002"]
  ]);
  const tronWeb={
    isAddress:value=>addresses.has(value),
    address:{toHex:value=>addresses.get(value)}
  };
  const customTokens=[{network:"nile",contractAddress:"TRegistered"}];
  assert.equal(isUserRegisteredCustomToken({customTokens,contractAddress:"TRegistered",network:"nile",tronWeb}),true);
  assert.equal(isUserRegisteredCustomToken({customTokens,contractAddress:"TRegistered",network:"mainnet",tronWeb}),false);
  assert.equal(isUserRegisteredCustomToken({customTokens,contractAddress:"TUnregistered",network:"nile",tronWeb}),false);
  assert.equal(isUserRegisteredCustomToken({customTokens,contractAddress:"invalid",network:"nile",tronWeb}),false);
});

test("deployment-wide operator price is never configured as a market quote",()=>withEnv({
  TRON_NETWORK:"active-network",
  TRON_CONTRACT_ADDRESS:"TPrimary",
  TRON_TOKEN_PRICE_SOURCE:"operator-configured",
  TRON_TOKEN_PRICE_USD:"1",
  TRON_TOKENS_JSON:JSON.stringify([
    {contractAddress:"TPrimary",symbol:"MAIN"},
    {contractAddress:"TCustom",symbol:"CUSTOM"}
  ])
},()=>{
  const tokens=getConfiguredTokens();
  const primary=tokens.find(token=>token.contractAddress==="TPrimary");
  const custom=tokens.find(token=>token.contractAddress==="TCustom");
  assert.equal(primary.priceSource,"operator-configured");
  assert.equal(primary.priceUsd,"1");
  assert.equal(custom.priceSource,"none");
  assert.equal(custom.priceUsd,null);
}));

test("unregistered custom tokens never inherit the deployment-wide operator price",async()=>withEnv({
  TRON_TOKEN_PRICE_SOURCE:"operator-configured",
  TRON_TOKEN_PRICE_USD:"1"
},async()=>{
  const result=await getTokenMarketPrice({contractAddress:"TUserAdded"});
  assert.equal(result.priceUsd,null);
  assert.equal(result.source,null);
  assert.match(result.unavailableReason,/No price is configured/);
}));

test("user-added tokens do not inherit a global fixed operator valuation",async()=>{
  const { marketPriceConfigFor }=await import("../src/server/controllers/tokenController.js");
  const result=withEnv({
    TRON_NETWORK:"active-network",
    TRON_NETWORKS_JSON:JSON.stringify([{network:"active-network",enabled:true,chainId:"test-chain",rpcUrl:"https://rpc.example"}]),
    TRON_TOKEN_PRICE_SOURCE:"operator-configured",
    TRON_TOKEN_PRICE_USD:"1.00"
  },()=>marketPriceConfigFor({tokenConfig:null,customToken:{contractAddress:"TCustom",decimals:6},network:"active-network"}));
  assert.equal(result.priceSource,"geckoterminal");
  assert.equal(result.priceUsd,null);
});


test("disables market quotes when the network price switch is off",async()=>withEnv({TRON_TOKEN_PRICE_ENABLED:"false",TRON_TOKEN_PRICE_SOURCE:"coingecko",TRON_TOKEN_PRICE_API_KEY:"demo-key",TRON_TOKEN_PRICE_API_URL:"https://api.coingecko.com/api/v3/onchain/simple/networks/{network}/token_price/{addresses}",TRON_TOKEN_PRICE_NETWORK:"tron"},async()=>{const result=await getTokenMarketPrice({contractAddress:"TToken",tokenConfig:{network:"active-network",priceSource:"coingecko",priceNetwork:"tron"}});assert.equal(result.priceUsd,null);assert.equal(result.source,null);}));


test("uses the exact TRON Tether contract address for CoinGecko valuation",async()=>{const oldFetch=globalThis.fetch;let requested;globalThis.fetch=async(value)=>{requested=String(value);return{ok:true,json:async()=>({data:{attributes:{token_prices:{TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t:"1.0001"}}}})};};try{await withEnv({TRON_NETWORK:"mainnet",TRON_NETWORKS_JSON:JSON.stringify([{network:"mainnet",enabled:true,chainId:"728126428",rpcUrl:"https://rpc.example"}]),TRON_NETWORK_ENABLED:"true",TRON_RPC_URL:"https://rpc.example",TRON_CHAIN_ID:"728126428",TRON_TOKEN_PRICE_ENABLED:"true",TRON_TOKEN_PRICE_SOURCE:"coingecko",TRON_TOKEN_PRICE_API_KEY:"demo-key",TRON_TOKEN_PRICE_API_KEY_HEADER:"x-cg-demo-api-key",TRON_TOKEN_PRICE_API_URL:"https://api.coingecko.com/api/v3/onchain/simple/networks/{network}/token_price/{addresses}",TRON_TOKEN_PRICE_NETWORK:"tron"},async()=>{const result=await getTokenMarketPrice({contractAddress:"TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t",tokenConfig:{network:"mainnet",priceSource:"coingecko",priceNetwork:"tron"}});assert.equal(requested,"https://api.coingecko.com/api/v3/onchain/simple/networks/tron/token_price/TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t");assert.equal(result.priceUsd,"1.0001");});}finally{globalThis.fetch=oldFetch;}});

test("scopes per-token decimals to the matching network profile",()=>withEnv({
  TRON_NETWORK:"mainnet",
  TRON_NETWORKS_JSON:JSON.stringify([
    {network:"mainnet",enabled:true,chainId:"728126428",rpcUrl:"https://rpc.mainnet.example"},
    {network:"nile",enabled:true,chainId:"3448148188",rpcUrl:"https://rpc.nile.example"}
  ]),
  TRON_TOKENS_JSON:JSON.stringify([
    {network:"mainnet",contractAddress:"TSameContract",symbol:"MAIN",decimals:6},
    {network:"nile",contractAddress:"TSameContract",symbol:"TEST",decimals:18},
    {contractAddress:"TLegacyEntry",symbol:"LEGACY",decimals:8}
  ])
},()=>{
  const mainnet=getConfiguredTokens("mainnet");
  const nile=getConfiguredTokens("nile");
  assert.deepEqual(mainnet.map(x=>[x.contractAddress,x.decimals]),[["TSameContract",6],["TLegacyEntry",8]]);
  assert.deepEqual(nile.map(x=>[x.contractAddress,x.decimals]),[["TSameContract",18],["TLegacyEntry",8]]);
}));
test("supports separate decimals for two contracts on one network",()=>withEnv({
  TRON_NETWORK:"mainnet",
  TRON_NETWORKS_JSON:JSON.stringify([{network:"mainnet",enabled:true,chainId:"728126428",rpcUrl:"https://rpc.mainnet.example"}]),
  TRON_TOKENS_JSON:JSON.stringify([
    {network:"mainnet",contractAddress:"TTokenSix",symbol:"SIX",decimals:6},
    {network:"mainnet",contractAddress:"TTokenEighteen",symbol:"EIGHTEEN",decimals:18}
  ])
},()=>{
  const tokens=getConfiguredTokens("mainnet");
  assert.deepEqual(tokens.map(x=>x.decimals),[6,18]);
}));

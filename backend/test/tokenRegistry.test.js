import test from "node:test";
import assert from "node:assert/strict";
import { getConfiguredTokens, getTokenMarketPrice, isUserRegisteredCustomToken } from "../src/server/services/tokenRegistry.js";

const keys=["TRON_NETWORK","TRON_NETWORK_ENABLED","TRON_CHAIN_ID","TRON_RPC_URL","TRON_CONTRACT_ADDRESS","TRON_TOKEN_DECIMALS","TRON_TOKENS_JSON","TRON_TOKEN_PRICE_SOURCE","TRON_TOKEN_PRICE_USD","TRON_TOKEN_PRICE_NETWORK","TRON_TOKEN_PRICE_API_URL","TRON_TOKEN_PRICE_API_KEY","TRON_TOKEN_PRICE_API_KEY_HEADER","TRON_CONTRACT_ALLOWLIST_ENABLED","TRON_ALLOWED_CONTRACT_ADDRESSES"];
function withEnv(values,run){const previous=Object.fromEntries(keys.map(key=>[key,process.env[key]]));for(const key of keys)delete process.env[key];Object.assign(process.env,values);try{return run();}finally{for(const key of keys){if(previous[key]===undefined)delete process.env[key];else process.env[key]=previous[key];}}}

test("treats the token registry as belonging to the one Render-selected network",()=>withEnv({TRON_NETWORK:"active-network",TRON_TOKENS_JSON:JSON.stringify([{network:"legacy-mainnet-tag",contractAddress:"TOne",decimals:6},{network:"legacy-testnet-tag",contractAddress:"TTwo",decimals:18}])},()=>{const tokens=getConfiguredTokens();assert.equal(tokens.length,2);assert.deepEqual(tokens.map(x=>x.network),["active-network","active-network"]);}));
test("adds the generic configured contract to the active token registry",()=>withEnv({TRON_NETWORK:"active-network",TRON_CONTRACT_ADDRESS:"TDefault",TRON_TOKEN_DECIMALS:"6",TRON_TOKEN_PRICE_SOURCE:"operator-configured",TRON_TOKEN_PRICE_USD:"1"},()=>{const [token]=getConfiguredTokens();assert.equal(token.contractAddress,"TDefault");assert.equal(token.decimals,6);assert.equal(token.priceUsd,"1");}));
test("rejects malformed token registry JSON and invalid decimals",()=>{withEnv({TRON_TOKENS_JSON:"{"},()=>assert.throws(()=>getConfiguredTokens(),/valid JSON array/));withEnv({TRON_TOKENS_JSON:JSON.stringify([{contractAddress:"TBad",decimals:31}])},()=>assert.throws(()=>getConfiguredTokens(),/decimals must be an integer/));});
test("operator-configured pricing never invents a quote",async()=>{const result=await getTokenMarketPrice({contractAddress:"TToken",tokenConfig:{priceSource:"operator-configured"}});assert.equal(result.priceUsd,null);});
test("operator-configured pricing returns the configured USD valuation",async()=>withEnv({TRON_TOKEN_PRICE_SOURCE:"operator-configured",TRON_TOKEN_PRICE_USD:"1"},async()=>{const result=await getTokenMarketPrice({contractAddress:"TToken",tokenConfig:{network:"active-network",priceSource:"operator-configured",priceUsd:"1"}});assert.equal(result.priceUsd,"1");assert.equal(result.source,"operator-configured");}));
test("uses the generic CoinGecko URL template and exact contract address",async()=>{const oldFetch=globalThis.fetch;let url;globalThis.fetch=async value=>{url=String(value);return{ok:true,json:async()=>({data:{attributes:{token_prices:{TToken:"1.0004"}}}})};};try{await withEnv({TRON_TOKEN_PRICE_SOURCE:"coingecko",TRON_TOKEN_PRICE_API_URL:"https://prices.example/{network}/{addresses}",TRON_TOKEN_PRICE_NETWORK:"tron"},async()=>{const result=await getTokenMarketPrice({contractAddress:"TToken",tokenConfig:{network:"",priceSource:"coingecko",priceNetwork:"tron"}});assert.equal(url,"https://prices.example/tron/TToken");assert.equal(result.priceUsd,"1.0004");});}finally{globalThis.fetch=oldFetch;}});
test("rejects a market-price URL without required placeholders",async()=>{await withEnv({TRON_TOKEN_PRICE_SOURCE:"coingecko",TRON_TOKEN_PRICE_API_URL:"https://prices.example/static",TRON_TOKEN_PRICE_NETWORK:"tron"},async()=>{const result=await getTokenMarketPrice({contractAddress:"TToken",tokenConfig:{network:"",priceSource:"coingecko",priceNetwork:"tron"}});assert.equal(result.priceUsd,null);assert.match(result.unavailableReason,/placeholders/);});});
test("preserves per-token metadata and market-price overrides for the active network",()=>withEnv({TRON_NETWORK:"operator-selected",TRON_TOKEN_PRICE_SOURCE:"coingecko",TRON_TOKEN_PRICE_NETWORK:"tron",TRON_TOKEN_PRICE_API_URL:"https://prices.example/{network}/{addresses}",TRON_TOKENS_JSON:JSON.stringify([{contractAddress:"TUsdt",name:"Tether USD",symbol:"USDT",decimals:6,priceSource:"coingecko",priceNetwork:"tron",priceApiUrl:"https://prices.example/{network}/{addresses}"},{contractAddress:"TCustom",name:"Custom Asset",symbol:"CST",decimals:18,priceSource:"operator-configured",priceUsd:"0.9"}])},()=>{const tokens=getConfiguredTokens();assert.equal(tokens.length,2);assert.equal(tokens[0].network,"operator-selected");assert.equal(tokens[0].priceApiUrl,"https://prices.example/{network}/{addresses}");assert.equal(tokens[1].priceUsd,"0.9");assert.equal(tokens[1].decimals,18);}));

test("reads an address-specific USD quote from a GeckoTerminal token response",async()=>{const oldFetch=globalThis.fetch;globalThis.fetch=async()=>({ok:true,json:async()=>({data:[{id:"tron_TGeckoExact9987",attributes:{address:"TGeckoExact9987",price_usd:"0.9987"}}]})});try{await withEnv({TRON_TOKEN_PRICE_SOURCE:"geckoterminal",TRON_TOKEN_PRICE_API_URL:"https://prices.example/{network}/{addresses}",TRON_TOKEN_PRICE_NETWORK:"tron"},async()=>{const result=await getTokenMarketPrice({contractAddress:"TGeckoExact9987",tokenConfig:{network:"",priceSource:"geckoterminal",priceNetwork:"tron",priceApiUrl:"https://prices.example/{network}/{addresses}"}});assert.equal(result.priceUsd,"0.9987");assert.equal(result.source,"geckoterminal");});}finally{globalThis.fetch=oldFetch;}});
test("does not substitute another contract's USDT quote for the requested token",async()=>{const oldFetch=globalThis.fetch;globalThis.fetch=async()=>({ok:true,json:async()=>({data:{attributes:{token_prices:{TUsdt:"1.0000"}}}})});try{await withEnv({TRON_TOKEN_PRICE_SOURCE:"geckoterminal",TRON_TOKEN_PRICE_API_URL:"https://prices.example/{network}/{addresses}",TRON_TOKEN_PRICE_NETWORK:"tron"},async()=>{const result=await getTokenMarketPrice({contractAddress:"TCustom",tokenConfig:{network:"",priceSource:"geckoterminal",priceNetwork:"tron",priceApiUrl:"https://prices.example/{network}/{addresses}"}});assert.equal(result.priceUsd,null);assert.match(result.unavailableReason,/exact network and contract address/);});}finally{globalThis.fetch=oldFetch;}});

test("rejects an unscoped top-level price even when the response contains a USD value",async()=>{const oldFetch=globalThis.fetch;globalThis.fetch=async()=>({ok:true,json:async()=>({price_usd:"1.0000"})});try{await withEnv({TRON_TOKEN_PRICE_SOURCE:"geckoterminal",TRON_TOKEN_PRICE_API_URL:"https://prices.example/{network}/{addresses}",TRON_TOKEN_PRICE_NETWORK:"tron"},async()=>{const result=await getTokenMarketPrice({contractAddress:"TGeckoUnscoped",tokenConfig:{network:"",priceSource:"geckoterminal",priceNetwork:"tron",priceApiUrl:"https://prices.example/{network}/{addresses}"}});assert.equal(result.priceUsd,null);assert.match(result.unavailableReason,/exact network and contract address/);});}finally{globalThis.fetch=oldFetch;}});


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

test("deployment-wide operator price applies only to the primary configured contract",()=>withEnv({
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


test("market quote requests honor Retry-After after HTTP 429", async () => {
  const oldFetch=globalThis.fetch;
  let calls=0;
  globalThis.fetch=async()=>{calls++;return {ok:false,status:429,headers:{get:name=>String(name).toLowerCase()==="retry-after"?"60":null}};};
  try {
    await withEnv({TRON_NETWORK:"nile"},async()=>{
      const tokenConfig={network:"nile",priceSource:"geckoterminal",priceNetwork:"tron",priceApiUrl:"https://prices.example/{network}/{addresses}"};
      const first=await getTokenMarketPrice({contractAddress:"TRetryAfterUnique9001",tokenConfig});
      const second=await getTokenMarketPrice({contractAddress:"TRetryAfterUnique9001",tokenConfig});
      assert.equal(calls,1);
      assert.equal(first.priceUsd,null);
      assert.equal(second.unavailableReason,first.unavailableReason);
      assert.match(first.unavailableReason,/HTTP 429/);
    });
  } finally {globalThis.fetch=oldFetch;}
});

test("market quote cache is isolated by provider API credentials", async () => {
  const oldFetch=globalThis.fetch;
  const keys=[];
  globalThis.fetch=async(_url,options)=>{keys.push(options.headers["X-Price-Key"]);return {
    ok:true,json:async()=>({data:{attributes:{token_prices:{TPriceCredentialUnique9002:keys.length===1?"0.25":"0.75"}}}})
  };};
  try {
    const base={network:"nile",priceSource:"geckoterminal",priceNetwork:"tron",priceApiUrl:"https://prices.example/{network}/{addresses}",priceApiKeyHeader:"X-Price-Key"};
    const first=await getTokenMarketPrice({contractAddress:"TPriceCredentialUnique9002",tokenConfig:{...base,priceApiKey:"key-one"}});
    const second=await getTokenMarketPrice({contractAddress:"TPriceCredentialUnique9002",tokenConfig:{...base,priceApiKey:"key-two"}});
    assert.deepEqual(keys,["key-one","key-two"]);
    assert.equal(first.priceUsd,"0.25");
    assert.equal(second.priceUsd,"0.75");
  } finally {globalThis.fetch=oldFetch;}
});

import test from "node:test";
import assert from "node:assert/strict";
import { discoverUsdtPoolCandidates } from "../src/server/services/marketPriceDiscovery.js";

const TOKEN="T111111111111111111111111111111111";
const USDT="TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
const recentTrade=new Date().toISOString();

test("accepts only direct USDT pools corroborated by both independent providers", async()=>{
 const geckoFetch=async url=>{
  assert.match(String(url),/networks\/tron\/tokens\//);
  return {ok:true,json:async()=>({data:[{
   id:"tron_TPOOL",type:"pool",
   attributes:{address:"TPOOL",name:"TOKEN / USDT",base_token_price_usd:"0.25",quote_token_price_usd:"1",reserve_in_usd:"50000",volume_usd:{h24:"12000"},transactions:{h24:{buys:30,sells:20}},last_trade_timestamp:recentTrade},
   relationships:{base_token:{data:{id:"tron_"+TOKEN}},quote_token:{data:{id:"tron_"+USDT}},dex:{data:{id:"sunswap"}}}
  }],included:[]})};
 };
 const dexFetch=async url=>{
  assert.match(String(url),/token-pairs\/v1\/tron\//);
  return {ok:true,json:async()=>[{
   chainId:"tron",dexId:"sunswap",pairAddress:"TPOOL",
   baseToken:{address:TOKEN},quoteToken:{address:USDT},priceUsd:"0.251",
   liquidity:{usd:49000},volume:{h24:11000},txns:{h24:{buys:28,sells:19}}
  }]};
 };
 const result=await discoverUsdtPoolCandidates({contractAddress:TOKEN,network:"mainnet",geckoFetchImpl:geckoFetch,dexFetchImpl:dexFetch});
 assert.equal(result.eligible,true);
 assert.equal(result.sourceCount,2);
 assert.equal(result.marketPriceUsd,"0.2505");
 assert.equal(result.oracleEligible,false);
 assert.equal(result.pools[0].quoteTokenAddress,USDT.toLowerCase());
 assert.deepEqual(result.pools[0].independentSources,["geckoterminal","dexscreener"]);
});

test("rejects source price disagreement even when both providers list the pool",async()=>{
 const TOKEN_DISAGREE="T333333333333333333333333333333333";
 const geckoFetch=async()=>({ok:true,json:async()=>({data:[{
  id:"tron_TPOOL2",attributes:{address:"TPOOL2",base_token_price_usd:"0.25",quote_token_price_usd:"1",reserve_in_usd:"50000",volume_usd:{h24:"12000"},transactions:{h24:{buys:30,sells:20}},last_trade_timestamp:recentTrade},
  relationships:{base_token:{data:{id:"tron_"+TOKEN_DISAGREE}},quote_token:{data:{id:"tron_"+USDT}}}
 }]})});
 const dexFetch=async()=>({ok:true,json:async()=>[{
  chainId:"tron",pairAddress:"TPOOL2",baseToken:{address:TOKEN_DISAGREE},quoteToken:{address:USDT},
  priceUsd:"0.50",liquidity:{usd:50000},volume:{h24:12000},txns:{h24:{buys:30,sells:20}}
 }]});
 const result=await discoverUsdtPoolCandidates({contractAddress:TOKEN_DISAGREE,network:"mainnet",geckoFetchImpl:geckoFetch,dexFetchImpl:dexFetch});
 assert.equal(result.eligible,false);
 assert.equal(result.pools[0].sourceAgreement,false);
 assert.equal(result.pools[0].marketPriceUsd,null);
});

test("rejects low-liquidity pools and non-USDT pairs",async()=>{
 const TOKEN2="T222222222222222222222222222222222";
 const geckoFetch=async()=>({ok:true,json:async()=>({data:[{
  id:"tron_pool2",attributes:{address:"TPOOL2",base_token_price_usd:"9",reserve_in_usd:"50",volume_usd:{h24:"1"},transactions:{h24:{buys:1,sells:0}}},
  relationships:{base_token:{data:{id:"tron_"+TOKEN2}},quote_token:{data:{id:"tron_TOTHER"}},dex:{data:{id:"sunswap"}}}
 }]})});
 const dexFetch=async()=>({ok:true,json:async()=>[]});
 const result=await discoverUsdtPoolCandidates({contractAddress:TOKEN2,network:"mainnet",geckoFetchImpl:geckoFetch,dexFetchImpl:dexFetch});
 assert.equal(result.eligible,false);
 assert.equal(result.pools.length,0);
});

test("does not claim testnet support from mainnet pool data",async()=>{
 const result=await discoverUsdtPoolCandidates({contractAddress:TOKEN,network:"nile",fetchImpl:async()=>{throw new Error("must not call");}});
 assert.equal(result.eligible,false);
 assert.equal(result.oracleEligible,false);
});

test("retries a temporarily rate-limited market-data provider", async () => {
 let attempts = 0;
 const geckoFetch = async () => {
  attempts++;
  if (attempts === 1) {
   return { ok: false, status: 429, headers: { get: () => "0" } };
  }
  return { ok: true, json: async () => ({ data: [] }) };
 };
 const dexFetch = async () => ({ ok: true, json: async () => [] });
 const result = await discoverUsdtPoolCandidates({
  contractAddress: "T444444444444444444444444444444444",
  network: "mainnet", geckoFetchImpl: geckoFetch, dexFetchImpl: dexFetch
 });
 assert.equal(attempts, 2);
 assert.equal(result.providerStatus.geckoterminal, "ok");
 assert.equal(result.providerStatus.dexscreener, "ok");
});

test("does not retry non-transient market-data provider errors", async () => {
 let attempts = 0;
 const geckoFetch = async () => {
  attempts++;
  return { ok: false, status: 401 };
 };
 const dexFetch = async () => ({ ok: true, json: async () => [] });
 const result = await discoverUsdtPoolCandidates({
  contractAddress: "T555555555555555555555555555555555",
  network: "mainnet", geckoFetchImpl: geckoFetch, dexFetchImpl: dexFetch
 });
 assert.equal(attempts, 1);
 assert.equal(result.providerStatus.geckoterminal, "unavailable");
 assert.equal(result.providerErrors.geckoterminal.status, 401);
 assert.equal(result.providerErrors.dexscreener, null);
});

test("shares GeckoTerminal 429 cooldown across token discovery requests", async () => {
 let geckoAttempts = 0;
 const rateLimited = async () => {
  geckoAttempts++;
  return { ok: false, status: 429, headers: { get: () => "0" } };
 };
 const dexFetch = async () => ({ ok: true, json: async () => [] });
 const first = await discoverUsdtPoolCandidates({
  contractAddress: "T666666666666666666666666666666666",
  network: "mainnet", geckoFetchImpl: rateLimited, dexFetchImpl: dexFetch
 });
 assert.equal(first.providerErrors.geckoterminal.status, 429);
 const attemptsAfterFirst = geckoAttempts;
 const second = await discoverUsdtPoolCandidates({
  contractAddress: "T777777777777777777777777777777777",
  network: "mainnet", geckoFetchImpl: rateLimited, dexFetchImpl: dexFetch
 });
 assert.equal(second.providerErrors.geckoterminal.code, "PROVIDER_COOLDOWN");
 assert.equal(geckoAttempts, attemptsAfterFirst);
});

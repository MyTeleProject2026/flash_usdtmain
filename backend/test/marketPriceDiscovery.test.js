import test from "node:test";
import assert from "node:assert/strict";
import { discoverUsdtPoolCandidates } from "../src/server/services/marketPriceDiscovery.js";

const TOKEN="T111111111111111111111111111111111";
const USDT="TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";

test("accepts only exact-token direct USDT pools that pass liquidity and activity thresholds", async()=>{
 const fetchImpl=async url=>{
  assert.match(String(url),/networks\/tron\/tokens\//);
  return {ok:true,json:async()=>({data:[{
   id:"tron_pool1",type:"pool",
   attributes:{address:"TPOOL",name:"TOKEN / USDT",base_token_price_usd:"0.25",quote_token_price_usd:"1",reserve_in_usd:"50000",volume_usd:{h24:"12000"},transactions:{h24:{buys:30,sells:20}},last_trade_timestamp:"2026-12-29T00:00:00Z"},
   relationships:{base_token:{data:{id:"tron_"+TOKEN}},quote_token:{data:{id:"tron_"+USDT}},dex:{data:{id:"sunswap"}}}
  }] ,included:[]})};
 };
 const result=await discoverUsdtPoolCandidates({contractAddress:TOKEN,network:"mainnet",fetchImpl});
 assert.equal(result.eligible,true);
 assert.equal(result.marketPriceUsdt,"0.25");
 assert.equal(result.oracleEligible,false);
 assert.equal(result.pools[0].quoteTokenAddress,USDT.toLowerCase());
});

test("rejects low-liquidity pools and non-USDT pairs",async()=>{
 const TOKEN2="T222222222222222222222222222222222";
 const fetchImpl=async()=>({ok:true,json:async()=>({data:[{
  id:"tron_pool2",attributes:{address:"TPOOL2",base_token_price_usd:"9",reserve_in_usd:"50",volume_usd:{h24:"1"},transactions:{h24:{buys:1,sells:0}}},
  relationships:{base_token:{data:{id:"tron_"+TOKEN2}},quote_token:{data:{id:"tron_TOTHER"}},dex:{data:{id:"sunswap"}}}
 }]})});
 const result=await discoverUsdtPoolCandidates({contractAddress:TOKEN2,network:"mainnet",fetchImpl});
 assert.equal(result.eligible,false);
 assert.equal(result.pools.length,0);
});

test("does not claim testnet support from mainnet pool data",async()=>{
 const result=await discoverUsdtPoolCandidates({contractAddress:TOKEN,network:"nile",fetchImpl:async()=>{throw new Error("must not call");}});
 assert.equal(result.eligible,false);
});

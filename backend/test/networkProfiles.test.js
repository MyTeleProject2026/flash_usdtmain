import test from "node:test";
import assert from "node:assert/strict";
import { getNetworkConfig, getAvailableNetworkProfiles, getProviderHeaders, assertNetworkWritesEnabled } from "../src/server/services/tronService.js";

const keys=["TRON_TOKEN_DECIMALS_MAINNET","TRON_TOKEN_DECIMALS_NILE","TRON_TOKEN_DECIMALS_SHASTA","TRON_FEE_LIMIT_MAINNET","TRON_FEE_LIMIT_NILE","TRON_FEE_LIMIT_SHASTA","TRON_HISTORY_API_KEY_MAINNET","TRON_HISTORY_API_KEY_NILE","TRON_HISTORY_API_KEY_SHASTA","TRON_HISTORY_API_KEY_HEADER_MAINNET","TRON_HISTORY_API_KEY_HEADER_NILE","TRON_HISTORY_API_KEY_HEADER_SHASTA","TRON_TOKEN_PRICE_SOURCE_MAINNET","TRON_TOKEN_PRICE_SOURCE_NILE","TRON_TOKEN_PRICE_SOURCE_SHASTA","TRON_TOKEN_PRICE_USD_MAINNET","TRON_TOKEN_PRICE_USD_NILE","TRON_TOKEN_PRICE_USD_SHASTA","TRON_TOKEN_PRICE_NETWORK_MAINNET","TRON_TOKEN_PRICE_NETWORK_NILE","TRON_TOKEN_PRICE_NETWORK_SHASTA","TRON_NETWORK_MAINNET_ENABLED","TRON_NETWORK_NILE_ENABLED","TRON_NETWORK_SHASTA_ENABLED","TRON_CHAIN_ID_MAINNET","TRON_CHAIN_ID_NILE","TRON_CHAIN_ID_SHASTA","TRON_API_URL_MAINNET","TRON_API_URL_NILE","TRON_API_URL_SHASTA","TRON_CONTRACT_ADDRESS_MAINNET","TRON_CONTRACT_ADDRESS_NILE","TRON_CONTRACT_ADDRESS_SHASTA","TRON_NETWORK","TRON_NETWORK_ENABLED","TRON_MAINNET_ENABLED","TRON_TESTNET_ENABLED","TRON_TESTNET_ONLY_WRITES","TRON_MAINNET_ONLY_WRITES","TRON_WRITES_ENABLED","TRON_NETWORKS_JSON","TRON_RPC_URL","TRON_API_URL","TRON_CHAIN_ID","TRON_CONTRACT_ADDRESS","TRON_TOKEN_DECIMALS","TRON_FEE_LIMIT","SWIFTNODES_TRON_RPC_URL","SWIFTNODES_TRON_NILE_RPC_URL","SWIFTNODES_TRON_SHASTA_RPC_URL","SWIFTNODES_API_KEY","TRON_TESTNET_RPC_URL","TRON_HISTORY_API_KEY","TRON_HISTORY_API_KEY_HEADER","TRON_API_KEY","TRON_API_KEY_HEADER","TRON_TOKEN_PRICE_SOURCE","TRON_TOKEN_PRICE_USD","TRON_TOKEN_PRICE_NETWORK"];
function withEnv(values,run){
 const previous=Object.fromEntries(keys.map(key=>[key,process.env[key]]));
 for(const key of keys)delete process.env[key];
 Object.assign(process.env,values);
 try{return run();}finally{
  for(const key of keys){if(previous[key]===undefined)delete process.env[key];else process.env[key]=previous[key];}
 }
}

test("selects an operator-defined network profile without assuming a particular chain",()=>{
 withEnv({
  TRON_NETWORK:"operator-chain-b",
  TRON_NETWORK_ENABLED:"true",
  TRON_NETWORKS_JSON:JSON.stringify([
   {network:"operator-chain-a",chainId:"chain-a",rpcUrl:"https://rpc-a.example",enabled:true},
   {network:"operator-chain-b",chainId:"chain-b",rpcUrl:"https://rpc-b.example/rpc",apiUrl:"https://api-b.example",enabled:true,feeLimit:70000000}
  ])
 },()=>{
  const config=getNetworkConfig();
  assert.equal(config.network,"operator-chain-b");
  assert.equal(config.chainId,"chain-b");
  assert.equal(config.fullHost,"https://rpc-b.example/rpc");
  assert.equal(config.apiUrl,"https://api-b.example");
  assert.equal(config.feeLimit,70000000);
  const profiles=getAvailableNetworkProfiles();
  assert.equal(profiles.length,2);
  assert.equal(profiles.find(item=>item.network==="operator-chain-b").selected,true);
 });
});


test("mainnet and testnet profiles require their dedicated Render enable switches",()=>{
 withEnv({TRON_NETWORK:"mainnet",TRON_NETWORK_ENABLED:"true",TRON_MAINNET_ENABLED:"false",TRON_RPC_URL:"https://rpc.example",TRON_CHAIN_ID:"mainnet"},()=>assert.throws(()=>getNetworkConfig(),/TRON_MAINNET_ENABLED/));
 withEnv({TRON_NETWORK:"nile",TRON_NETWORK_ENABLED:"true",TRON_TESTNET_ENABLED:"false",TRON_TESTNET_RPC_URL:"https://rpc.example",TRON_CHAIN_ID:"nile"},()=>assert.throws(()=>getNetworkConfig(),/TRON_TESTNET_ENABLED/));
 withEnv({TRON_NETWORK:"mainnet",TRON_NETWORK_ENABLED:"true",TRON_MAINNET_ENABLED:"true",TRON_RPC_URL:"https://rpc.example",TRON_CHAIN_ID:"mainnet"},()=>assert.equal(getAvailableNetworkProfiles()[0].enabled,true));
});
test("rejects a selected network missing from the operator profile list",()=>{
 withEnv({
  TRON_NETWORK:"missing-chain",
  TRON_NETWORK_ENABLED:"true",
  TRON_NETWORKS_JSON:JSON.stringify([{network:"configured-chain",chainId:"x",rpcUrl:"https://rpc.example"}])
 },()=>assert.throws(()=>getNetworkConfig(),/does not match any profile/));
});

test("a disabled profile cannot be activated by the global switch alone",()=>{
 withEnv({
  TRON_NETWORK:"operator-chain",
  TRON_NETWORK_ENABLED:"true",
  TRON_NETWORKS_JSON:JSON.stringify([{network:"operator-chain",chainId:"x",rpcUrl:"https://rpc.example",enabled:false}])
 },()=>assert.throws(()=>getNetworkConfig(),/profile is disabled/));
});


test("rejects malformed network profile JSON with an actionable configuration error", () => {
 withEnv({TRON_NETWORK:"operator-network",TRON_NETWORK_ENABLED:"true",TRON_NETWORKS_JSON:"{not-json",TRON_RPC_URL:"https://rpc.example",TRON_CHAIN_ID:"chain"},()=>{
  assert.throws(()=>getNetworkConfig(),/TRON_NETWORKS_JSON must contain a valid JSON array/);
  assert.throws(()=>getAvailableNetworkProfiles(),/TRON_NETWORKS_JSON must contain valid JSON/);
 });
});

test("rejects duplicate and malformed network profile names", () => {
 withEnv({TRON_NETWORK:"operator-network",TRON_NETWORK_ENABLED:"true",TRON_NETWORKS_JSON:JSON.stringify([
  {network:"operator-network",chainId:"a",rpcUrl:"https://rpc-a.example"},
  {network:"operator-network",chainId:"b",rpcUrl:"https://rpc-b.example"}
 ])},()=>assert.throws(()=>getNetworkConfig(),/duplicate network names/));
 withEnv({TRON_NETWORK:"operator-network",TRON_NETWORK_ENABLED:"true",TRON_NETWORKS_JSON:JSON.stringify([{network:"bad network"}])},()=>assert.throws(()=>getAvailableNetworkProfiles(),/valid network name/));
});

test("falls back to the explicit single-network Render settings when TRON_NETWORKS_JSON is an empty array", () => {
 withEnv({
  TRON_NETWORK:"nile",
  TRON_NETWORK_ENABLED:"true",
  TRON_TESTNET_ENABLED:"true",
  TRON_NETWORKS_JSON:"[]",
  TRON_TESTNET_RPC_URL:"https://nile-rpc.example",
  TRON_CHAIN_ID:"nile-chain",
  TRON_CONTRACT_ADDRESS:"TConfiguredTestToken"
 },()=>{
  const config=getNetworkConfig();
  assert.equal(config.network,"nile");
  assert.equal(config.chainId,"nile-chain");
  assert.equal(config.fullHost,"https://nile-rpc.example");
  assert.equal(config.contractAddress,"TConfiguredTestToken");
  const profiles=getAvailableNetworkProfiles();
  assert.equal(profiles.length,1);
  assert.equal(profiles[0].network,"nile");
  assert.equal(profiles[0].enabled,true);
 });
});

test("does not let an empty profile list activate a different network than TRON_NETWORK", () => {
 withEnv({
  TRON_NETWORK:"nile",
  TRON_NETWORK_ENABLED:"true",
  TRON_NETWORKS_JSON:"[]",
  TRON_RPC_URL:"https://nile-rpc.example",
  TRON_CHAIN_ID:"nile-chain"
 },()=>assert.throws(()=>getNetworkConfig("shasta"),/requested network is not configured/));
});

test("prefers the dedicated SwiftNodes mainnet RPC endpoint for a mainnet profile", () => {
 withEnv({
  TRON_NETWORK:"mainnet",TRON_NETWORK_ENABLED:"true",TRON_MAINNET_ENABLED:"true",
  TRON_NETWORKS_JSON:"[]",TRON_RPC_URL:"https://public-api.birdeye.io/v1/rpc/tron",
  SWIFTNODES_TRON_RPC_URL:"https://rpc.swiftnodes.io/rpc/tron",
  TRON_CHAIN_ID:"tron-mainnet"
 },()=>{
  const config=getNetworkConfig();
  assert.equal(config.fullHost,"https://rpc.swiftnodes.io/rpc/tron");
  assert.equal(config.usesSwiftNodes,true);
  assert.equal(config.isTestnet,false);
 });
});

test("selects the matching SwiftNodes Nile endpoint instead of the mainnet endpoint", () => {
 withEnv({
  TRON_NETWORK:"nile",TRON_NETWORK_ENABLED:"true",TRON_TESTNET_ENABLED:"true",
  TRON_NETWORKS_JSON:"[]",TRON_RPC_URL:"https://rpc.swiftnodes.io/rpc/tron",
  SWIFTNODES_TRON_RPC_URL:"https://rpc.swiftnodes.io/rpc/tron",
  SWIFTNODES_TRON_NILE_RPC_URL:"https://rpc.swiftnodes.io/rpc/tron-nile",
  TRON_CHAIN_ID:"nile-chain"
 },()=>{
  const config=getNetworkConfig();
  assert.equal(config.fullHost,"https://rpc.swiftnodes.io/rpc/tron-nile");
  assert.equal(config.isTestnet,true);
 });
});

test("rejects Birdeye as a TRON RPC endpoint when no supported endpoint is configured", () => {
 withEnv({
  TRON_NETWORK:"mainnet",TRON_NETWORK_ENABLED:"true",TRON_MAINNET_ENABLED:"true",
  TRON_NETWORKS_JSON:"[]",TRON_RPC_URL:"https://public-api.birdeye.io/v1/rpc/tron",
  TRON_CHAIN_ID:"tron-mainnet"
 },()=>assert.throws(()=>getNetworkConfig(),/Birdeye is not a compatible TRON JSON-RPC endpoint/));
});

test("uses the SwiftNodes API key only for the SwiftNodes RPC endpoint", () => {
 withEnv({
  TRON_NETWORK:"mainnet",TRON_NETWORK_ENABLED:"true",TRON_MAINNET_ENABLED:"true",TRON_NETWORKS_JSON:"[]",
  TRON_CHAIN_ID:"tron-mainnet",TRON_RPC_URL:"https://public-api.birdeye.io/v1/rpc/tron",
  SWIFTNODES_TRON_RPC_URL:"https://rpc.swiftnodes.io/rpc/tron",
  SWIFTNODES_API_KEY:"swift-secret",
  TRON_API_URL:"https://api.trongrid.io",
  TRON_HISTORY_API_KEY:"history-secret"
 },()=>{
  assert.deepEqual(getProviderHeaders("mainnet","https://rpc.swiftnodes.io/rpc/tron"),{"x-api-key":"swift-secret"});
  assert.deepEqual(getProviderHeaders("mainnet","https://api.trongrid.io"),{"TRON-PRO-API-KEY":"history-secret"});
 });
});

test("honors a dedicated history API key header without reusing the SwiftNodes header", () => {
 withEnv({
  TRON_NETWORK:"mainnet",TRON_NETWORK_ENABLED:"true",TRON_MAINNET_ENABLED:"true",TRON_NETWORKS_JSON:"[]",
  TRON_CHAIN_ID:"tron-mainnet",SWIFTNODES_TRON_RPC_URL:"https://rpc.swiftnodes.io/rpc/tron",
  SWIFTNODES_API_KEY:"swift-secret",
  TRON_API_URL:"https://history.example",
  TRON_HISTORY_API_KEY:"history-secret",
  TRON_HISTORY_API_KEY_HEADER:"X-TRON-HISTORY-KEY"
 },()=>{
  assert.deepEqual(getProviderHeaders("mainnet","https://history.example"),{"X-TRON-HISTORY-KEY":"history-secret"});
 });
});

test("returns an exposed configuration error when the SwiftNodes API key is missing", () => {
 withEnv({
  TRON_NETWORK:"mainnet",TRON_NETWORK_ENABLED:"true",TRON_MAINNET_ENABLED:"true",TRON_NETWORKS_JSON:"[]",
  TRON_CHAIN_ID:"tron-mainnet",
  SWIFTNODES_TRON_RPC_URL:"https://rpc.swiftnodes.io/rpc/tron"
 },()=>{
  assert.throws(
   ()=>getProviderHeaders("mainnet","https://rpc.swiftnodes.io/rpc/tron"),
   error=>error.status===503 && error.expose===true && /SWIFTNODES_API_KEY is missing in Render/.test(error.message)
  );
 });
});

test("rejects SwiftNodes API credentials embedded in the RPC URL", () => {
 withEnv({
  TRON_NETWORK:"mainnet",TRON_NETWORK_ENABLED:"true",TRON_MAINNET_ENABLED:"true",TRON_NETWORKS_JSON:"[]",
  TRON_CHAIN_ID:"tron-mainnet",
  SWIFTNODES_TRON_RPC_URL:"https://rpc.swiftnodes.io/rpc/tron?key=must-not-be-in-url"
 },()=>assert.throws(
  ()=>getNetworkConfig(),
  error=>/Do not put SwiftNodes credentials in the RPC URL/.test(error.message) && !error.message.includes("must-not-be-in-url")
 ));
});


test("accepts custom Render profile IDs with explicit networkType and profile RPC precedence",()=>{
 withEnv({
  TRON_NETWORK:"operator-chain-a",
  TRON_NETWORK_ENABLED:"true",
  TRON_TESTNET_ENABLED:"true",
  TRON_NETWORKS_JSON:JSON.stringify([{
   network:"operator-chain-a",
   displayName:"Operator Chain A",
   networkType:"testnet",
   chainId:"chain-a-77",
   rpcUrl:"https://profile-rpc.example",
   apiUrl:"https://profile-api.example",
   enabled:true
  }]),
  SWIFTNODES_TRON_NILE_RPC_URL:"https://rpc.swiftnodes.io/rpc/tron-nile",
  TRON_TESTNET_RPC_URL:"https://legacy-testnet-rpc.example"
 },()=>{
  const config=getNetworkConfig();
  assert.equal(config.network,"operator-chain-a");
  assert.equal(config.networkKind,"testnet");
  assert.equal(config.fullHost,"https://profile-rpc.example");
  assert.equal(config.apiUrl,"https://profile-api.example");
  const [profile]=getAvailableNetworkProfiles();
  assert.equal(profile.displayName,"Operator Chain A");
  assert.equal(profile.networkType,"testnet");
  assert.equal(profile.enabled,true);
 });
});

test("unknown custom profiles are rejected by testnet-only write restrictions",()=>{
 withEnv({
  TRON_NETWORK:"operator-chain-unknown",
  TRON_NETWORK_ENABLED:"true",
  TRON_TESTNET_ONLY_WRITES:"true",
  TRON_WRITES_ENABLED:"true",
  TRON_NETWORKS_JSON:JSON.stringify([{
   network:"operator-chain-unknown",
   chainId:"custom-1",
   rpcUrl:"https://custom-rpc.example",
   enabled:true
  }])
 },()=>{
  assert.throws(()=>assertNetworkWritesEnabled("Transfer","operator-chain-unknown"),/restricted to testnet profiles/);
 });
});


test("Render boolean profile switches select Nile without editing existing profile JSON",()=>{
 withEnv({
  TRON_NETWORK:"mainnet",
  TRON_NETWORK_ENABLED:"true",
  TRON_MAINNET_ENABLED:"false",
  TRON_TESTNET_ENABLED:"true",
  TRON_NETWORK_MAINNET_ENABLED:"false",
  TRON_NETWORK_NILE_ENABLED:"true",
  TRON_NETWORK_SHASTA_ENABLED:"false",
  TRON_NETWORKS_JSON:JSON.stringify([{
   network:"mainnet",displayName:"Existing Mainnet Profile",networkType:"mainnet",
   chainId:"mainnet-existing",rpcUrl:"https://existing-mainnet-rpc.example",
   apiUrl:"https://existing-mainnet-api.example",contractAddress:"TMainnetContract",enabled:true
  }]),
  SWIFTNODES_TRON_NILE_RPC_URL:"https://rpc.swiftnodes.io/rpc/tron-nile",
  TRON_API_URL_NILE:"https://nile-api.example",
  TRON_CHAIN_ID_NILE:"nile-chain",
  TRON_CONTRACT_ADDRESS_NILE:"TNileContract",
  SWIFTNODES_API_KEY:"test-provider-key"
 },()=>{
  const profiles=getAvailableNetworkProfiles();
  assert.equal(profiles.find(item=>item.network==="mainnet").enabled,false);
  assert.equal(profiles.find(item=>item.network==="nile").enabled,true);
  assert.equal(profiles.find(item=>item.network==="nile").selected,true);
  const config=getNetworkConfig();
  assert.equal(config.network,"nile");
  assert.equal(config.chainId,"nile-chain");
  assert.equal(config.fullHost,"https://rpc.swiftnodes.io/rpc/tron-nile");
  assert.equal(config.apiUrl,"https://nile-api.example");
  assert.equal(config.contractAddress,"TNileContract");
  assert.equal(process.env.TRON_NETWORKS_JSON.includes("Existing Mainnet Profile"),true);
  assert.match(process.env.TRON_NETWORKS_JSON,/mainnet/);
 });
});

test("Render boolean profile switches fail closed when zero or multiple profiles are enabled",()=>{
 const base={
  TRON_NETWORK:"mainnet",TRON_NETWORK_ENABLED:"true",TRON_MAINNET_ENABLED:"true",TRON_TESTNET_ENABLED:"true",
  TRON_NETWORKS_JSON:"[]",TRON_NETWORK_MAINNET_ENABLED:"false",TRON_NETWORK_NILE_ENABLED:"false",
  TRON_NETWORK_SHASTA_ENABLED:"false",SWIFTNODES_TRON_RPC_URL:"https://rpc.swiftnodes.io/rpc/tron",
  SWIFTNODES_TRON_NILE_RPC_URL:"https://rpc.swiftnodes.io/rpc/tron-nile",
  TRON_CHAIN_ID:"legacy"
 };
 withEnv(base,()=>assert.throws(()=>getNetworkConfig(),/Exactly one TRON network profile/));
 withEnv({...base,TRON_NETWORK_MAINNET_ENABLED:"true",TRON_NETWORK_NILE_ENABLED:"true"},()=>assert.throws(()=>getNetworkConfig("nile"),/Exactly one TRON network profile/));
});


test("testnet profile never inherits a mainnet REST API URL",()=>{
 withEnv({
  TRON_NETWORK:"mainnet",TRON_NETWORK_ENABLED:"true",TRON_MAINNET_ENABLED:"true",TRON_TESTNET_ENABLED:"true",
  TRON_NETWORK_MAINNET_ENABLED:"false",TRON_NETWORK_NILE_ENABLED:"true",TRON_NETWORK_SHASTA_ENABLED:"false",
  TRON_NETWORKS_JSON:"[]",TRON_API_URL:"https://api.trongrid.io",
  TRON_CHAIN_ID_NILE:"nile-chain",
  SWIFTNODES_TRON_NILE_RPC_URL:"https://rpc.swiftnodes.io/rpc/tron-nile"
 },()=>{
  const config=getNetworkConfig();
  assert.equal(config.network,"nile");
  assert.equal(config.apiUrl,"");
 });
});


test("selects the Render boolean profile even when legacy TRON_NETWORK points elsewhere",()=>{
 withEnv({
  TRON_NETWORK:"mainnet",TRON_NETWORK_ENABLED:"true",TRON_MAINNET_ENABLED:"true",TRON_TESTNET_ENABLED:"true",
  TRON_NETWORK_MAINNET_ENABLED:"false",TRON_NETWORK_NILE_ENABLED:"true",TRON_NETWORK_SHASTA_ENABLED:"false",
  TRON_NETWORKS_JSON:JSON.stringify([{network:"mainnet",enabled:true,networkType:"mainnet",chainId:"json-mainnet",rpcUrl:"https://json-mainnet-rpc.example",apiUrl:"https://api.trongrid.io",contractAddress:"TMainnetJson"}]),
  TRON_CHAIN_ID:"mainnet-chain",TRON_CHAIN_ID_NILE:"nile-chain",
  TRON_CONTRACT_ADDRESS:"TMainnetLegacy",TRON_CONTRACT_ADDRESS_NILE:"TNileToken",
  TRON_TOKEN_DECIMALS:"6",TRON_TOKEN_DECIMALS_NILE:"18",
  TRON_FEE_LIMIT:"100000000",TRON_FEE_LIMIT_NILE:"20000000",
  TRON_API_URL:"https://api.trongrid.io",TRON_API_URL_NILE:"https://nile-api.example",
  SWIFTNODES_TRON_RPC_URL:"https://rpc.swiftnodes.io/rpc/tron",
  SWIFTNODES_TRON_NILE_RPC_URL:"https://rpc.swiftnodes.io/rpc/tron-nile",SWIFTNODES_API_KEY:"swift-secret",
  TRON_HISTORY_API_KEY:"mainnet-history-secret",TRON_HISTORY_API_KEY_NILE:"nile-history-secret",
  TRON_HISTORY_API_KEY_HEADER_NILE:"X-NILE-HISTORY-KEY",
  TRON_TOKEN_PRICE_SOURCE:"operator-configured",TRON_TOKEN_PRICE_USD:"1",
  TRON_TOKEN_PRICE_SOURCE_NILE:"operator-configured",TRON_TOKEN_PRICE_USD_NILE:"0.05",
  TRON_TOKEN_PRICE_NETWORK_NILE:"nile-market"
 },()=>{
  const profiles=getAvailableNetworkProfiles();
  assert.equal(profiles.find(item=>item.network==="nile").selected,true);
  assert.equal(profiles.find(item=>item.network==="nile").enabled,true);
  const config=getNetworkConfig();
  assert.equal(config.network,"nile");
  assert.equal(config.chainId,"nile-chain");
  assert.equal(config.contractAddress,"TNileToken");
  assert.equal(config.decimals,18);
  assert.equal(config.feeLimit,20000000);
  assert.equal(config.apiUrl,"https://nile-api.example");
  assert.equal(config.priceSource,"operator-configured");
  assert.equal(config.priceUsd,"0.05");
  assert.equal(config.priceNetwork,"nile-market");
  assert.deepEqual(getProviderHeaders("nile","https://nile-api.example"),{"X-NILE-HISTORY-KEY":"nile-history-secret"});
 });
});


test("standard Render profiles require an operator-supplied chain ID",()=>{
 withEnv({
  TRON_NETWORK:"nile",
  TRON_NETWORK_ENABLED:"true",
  TRON_TESTNET_ENABLED:"true",
  TRON_NETWORKS_JSON:"[]",
  TRON_NETWORK_MAINNET_ENABLED:"false",
  TRON_NETWORK_NILE_ENABLED:"true",
  TRON_NETWORK_SHASTA_ENABLED:"false",
  SWIFTNODES_TRON_NILE_RPC_URL:"https://rpc.example"
 },()=>{
  assert.throws(()=>getNetworkConfig(),/requires chainId in TRON_NETWORKS_JSON or TRON_CHAIN_ID/);
  assert.equal(getAvailableNetworkProfiles().find(item=>item.network==="nile").chainId,null);
 });
});

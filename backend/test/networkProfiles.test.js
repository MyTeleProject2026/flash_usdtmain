import test from "node:test";
import assert from "node:assert/strict";
import { getNetworkConfig, getAvailableNetworkProfiles, getProviderHeaders } from "../src/server/services/tronService.js";

const keys=["TRON_NETWORK","TRON_NETWORK_ENABLED","TRON_NETWORKS_JSON","TRON_RPC_URL","TRON_TESTNET_RPC_URL","TRON_API_URL","TRON_CHAIN_ID","TRON_CONTRACT_ADDRESS","TRON_TOKEN_DECIMALS","TRON_FEE_LIMIT","TRON_API_KEY","TRON_API_KEY_HEADER","SWIFTNODES_TRON_RPC_URL","SWIFTNODES_TRON_NILE_RPC_URL","SWIFTNODES_TRON_SHASTA_RPC_URL","SWIFTNODES_API_KEY"];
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


test("uses the shared SwiftNodes endpoint and x-api-key header for a mainnet profile",()=>{
 withEnv({
  TRON_NETWORK:"mainnet",
  TRON_NETWORK_ENABLED:"true",
  TRON_NETWORKS_JSON:JSON.stringify([{network:"mainnet",chainId:"tron-mainnet",rpcUrl:"https://old-provider.example"}]),
  SWIFTNODES_TRON_RPC_URL:"https://rpc.swiftnodes.io/rpc/tron",
  SWIFTNODES_API_KEY:"sn_test_secret"
 },()=>{
  const config=getNetworkConfig();
  assert.equal(config.fullHost,"https://rpc.swiftnodes.io/rpc/tron");
  assert.equal(config.usesSwiftNodes,true);
  assert.deepEqual(getProviderHeaders("mainnet"),{"x-api-key":"sn_test_secret"});
 });
});

test("routes Nile and Shasta profiles to their dedicated SwiftNodes endpoints using the shared key",()=>{
 for (const [network, rpcKey, path] of [
  ["nile","SWIFTNODES_TRON_NILE_RPC_URL","/rpc/tron-nile"],
  ["shasta","SWIFTNODES_TRON_SHASTA_RPC_URL","/rpc/tron-shasta"]
 ]) {
  withEnv({
   TRON_NETWORK:network,
   TRON_NETWORK_ENABLED:"true",
   TRON_NETWORKS_JSON:JSON.stringify([{network,isTestnet:true,chainId:network+"-chain",rpcUrl:"https://old-testnet.example"}]),
   SWIFTNODES_TRON_RPC_URL:"https://rpc.swiftnodes.io/rpc/tron",
   [rpcKey]:"https://rpc.swiftnodes.io"+path,
   SWIFTNODES_API_KEY:"sn_test_secret"
  },()=>{
   const config=getNetworkConfig();
   assert.equal(config.fullHost,"https://rpc.swiftnodes.io"+path);
   assert.equal(config.isTestnet,true);
   assert.equal(config.usesSwiftNodes,true);
   assert.deepEqual(getProviderHeaders(network),{"x-api-key":"sn_test_secret"});
  });
 }
});

test("rejects a SwiftNodes endpoint whose network path does not match the selected profile",()=>{
 withEnv({
  TRON_NETWORK:"nile",
  TRON_NETWORK_ENABLED:"true",
  TRON_NETWORKS_JSON:JSON.stringify([{network:"nile",isTestnet:true,chainId:"nile-chain",rpcUrl:"https://rpc.swiftnodes.io/rpc/tron"}]),
  SWIFTNODES_API_KEY:"sn_test_secret"
 },()=>assert.throws(()=>getNetworkConfig(),/path must match the selected profile/));
});

test("does not route a Nile profile to the SwiftNodes mainnet endpoint",()=>{
 withEnv({
  TRON_NETWORK:"nile",
  TRON_NETWORK_ENABLED:"true",
  TRON_NETWORKS_JSON:JSON.stringify([{network:"nile",isTestnet:true,chainId:"nile-chain",rpcUrl:"https://nile-node.example"}]),
  SWIFTNODES_TRON_RPC_URL:"https://rpc.swiftnodes.io/rpc/tron",
  SWIFTNODES_API_KEY:"sn_test_secret"
 },()=>{
  const config=getNetworkConfig();
  assert.equal(config.fullHost,"https://nile-node.example");
  assert.equal(config.isTestnet,true);
  assert.equal(config.usesSwiftNodes,false);
  assert.deepEqual(getProviderHeaders("nile"),{});
 });
});

test("requires the SwiftNodes key when the selected mainnet RPC uses SwiftNodes",()=>{
 withEnv({
  TRON_NETWORK:"mainnet",
  TRON_NETWORK_ENABLED:"true",
  TRON_NETWORKS_JSON:JSON.stringify([{network:"mainnet",chainId:"tron-mainnet"}]),
  SWIFTNODES_TRON_RPC_URL:"https://rpc.swiftnodes.io/rpc/tron"
 },()=>{
  assert.throws(()=>getProviderHeaders("mainnet"),/SWIFTNODES_API_KEY is required/);
 });
});

test("does not send the SwiftNodes key to a separate configured history API host",()=>{
 withEnv({
  TRON_NETWORK:"mainnet",
  TRON_NETWORK_ENABLED:"true",
  TRON_NETWORKS_JSON:JSON.stringify([{network:"mainnet",chainId:"tron-mainnet",apiUrl:"https://api.trongrid.io"}]),
  SWIFTNODES_TRON_RPC_URL:"https://rpc.swiftnodes.io/rpc/tron",
  SWIFTNODES_API_KEY:"sn_test_secret"
 },()=>{
  assert.deepEqual(getProviderHeaders("mainnet","https://api.trongrid.io"),{});
 });
});

test("uses the testnet-specific Render RPC variable when a testnet profile has no rpcUrl",()=>{
 withEnv({
  TRON_NETWORK:"nile",
  TRON_NETWORK_ENABLED:"true",
  TRON_NETWORKS_JSON:JSON.stringify([{network:"nile",isTestnet:true,chainId:"nile-chain"}]),
  TRON_TESTNET_RPC_URL:"https://nile-node.example"
 },()=>{
  assert.equal(getNetworkConfig().fullHost,"https://nile-node.example");
 });
});

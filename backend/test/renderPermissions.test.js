import test from "node:test";
import assert from "node:assert/strict";
import { envEnabled, getNetworkConfig, networkFeatureEnabled, networkMasterFeatureEnabled, getNetworkEnvValue, assertBalanceWriteEnabled, assertNetworkWritesEnabled } from "../src/server/services/tronService.js";

const keys = [
  "TRON_NETWORK","TRON_NETWORK_ENABLED","TRON_CHAIN_ID","TRON_RPC_URL","TRON_API_URL",
  "TRON_BALANCE_READ_ENABLED","TRON_TRANSFER_ENABLED","TRON_WRITES_ENABLED","TRON_WALLET_CONNECT_ENABLED",
  "TRON_ALLOWED_CONTRACT_ADDRESSES","TRON_CONTRACT_ALLOWLIST_ENABLED",
  "TRON_MAINNET_ENABLED","TRON_TESTNET_ENABLED","TRON_TESTNET_ONLY_WRITES",
  "TRON_MAINNET_ONLY_WRITES","TRON_BALANCE_WRITE_ENABLED","TRON_NATIVE_BALANCE_WRITE_ENABLED",
  "TRON_NETWORKS_JSON","TRON_TRANSFER_ENABLED_NILE","TRON_WRITES_ENABLED_NILE",
  "TRON_ALLOWED_CONTRACT_ADDRESSES_NILE"
];
function withEnv(values,run){
  const previous=Object.fromEntries(keys.map(key=>[key,process.env[key]]));
  for(const key of keys)delete process.env[key];
  Object.assign(process.env,values);
  try{return run();}finally{for(const key of keys){if(previous[key]===undefined)delete process.env[key];else process.env[key]=previous[key];}}
}
const base={TRON_NETWORK:"configured-network",TRON_NETWORK_ENABLED:"true",TRON_CHAIN_ID:"configured-chain",TRON_RPC_URL:"https://rpc.example"};

test("missing and malformed Render permission switches fail closed",()=>{
  assert.equal(envEnabled("VEXA_TEST_MISSING_PERMISSION",false),false);
  process.env.VEXA_TEST_INVALID_PERMISSION="maybe";
  assert.equal(envEnabled("VEXA_TEST_INVALID_PERMISSION",true),false);
  process.env.VEXA_TEST_TRUE_PERMISSION="yes";
  assert.equal(envEnabled("VEXA_TEST_TRUE_PERMISSION",false),true);
  delete process.env.VEXA_TEST_INVALID_PERMISSION;delete process.env.VEXA_TEST_TRUE_PERMISSION;
});

test("explicit generic Render permissions override profile JSON permissions",()=>withEnv({
  ...base,TRON_NETWORKS_JSON:JSON.stringify([{network:"configured-network",enabled:true,chainId:"profile-chain",rpcUrl:"https://profile.rpc.example",permissions:{TRON_BALANCE_READ_ENABLED:false,TRON_TRANSFER_ENABLED:true}}]),
  TRON_MAINNET_ENABLED:"false",TRON_TESTNET_ENABLED:"false",TRON_TRANSFER_ENABLED:"false"
},()=>{
  assert.equal(getNetworkConfig().network,"configured-network");
  assert.equal(networkFeatureEnabled("TRON_BALANCE_READ_ENABLED"),false);
  assert.equal(networkFeatureEnabled("TRON_TRANSFER_ENABLED"),false);
  assert.equal(networkMasterFeatureEnabled("TRON_WRITES_ENABLED"),false);
}));

test("third-party wallet connection remains opt-in when its switch is omitted",()=>withEnv({
  ...base
},()=>{
  assert.equal(networkFeatureEnabled("TRON_WALLET_CONNECT_ENABLED",null,false),false);
}));

test("explicit generic false switches disable optional reads and operations",()=>withEnv({
  ...base,TRON_BALANCE_READ_ENABLED:"false",TRON_TRANSFER_ENABLED:"false"
},()=>{
  assert.equal(networkFeatureEnabled("TRON_BALANCE_READ_ENABLED"),false);
  assert.equal(networkFeatureEnabled("TRON_TRANSFER_ENABLED"),false);
}));

test("generic Render permission switches control the active network",()=>withEnv({
  ...base,TRON_BALANCE_READ_ENABLED:"true",TRON_TRANSFER_ENABLED:"true",TRON_WRITES_ENABLED:"true"
},()=>{
  assert.equal(networkFeatureEnabled("TRON_BALANCE_READ_ENABLED","any-client-label"),true);
  assert.equal(networkFeatureEnabled("TRON_TRANSFER_ENABLED","another-client-label"),true);
  assert.equal(networkMasterFeatureEnabled("TRON_WRITES_ENABLED"),true);
}));

test("contract allowlisting is opt-in and explicit false permits configured token contracts",()=>withEnv({
  ...base
},()=>{
  assert.equal(networkFeatureEnabled("TRON_CONTRACT_ALLOWLIST_ENABLED",null,false),false);
}));
test("an explicitly enabled contract allowlist is enforced",()=>withEnv({
  ...base,TRON_CONTRACT_ALLOWLIST_ENABLED:"true"
},()=>{
  assert.equal(networkFeatureEnabled("TRON_CONTRACT_ALLOWLIST_ENABLED",null,false),true);
}));

test("generic allowlist value is used without network suffixes",()=>withEnv({
  ...base,TRON_ALLOWED_CONTRACT_ADDRESSES:"TOne,TTwo"
},()=>{
  assert.equal(getNetworkEnvValue("TRON_ALLOWED_CONTRACT_ADDRESSES","client-label"),"TOne,TTwo");
}));

test("legacy balance-write switches do not block operation-specific writes",()=>withEnv({
  ...base,TRON_WRITES_ENABLED:"true",TRON_TRANSFER_ENABLED:"true",
  TRON_BALANCE_WRITE_ENABLED:"false",TRON_NATIVE_BALANCE_WRITE_ENABLED:"false"
},()=>{
  assert.doesNotThrow(()=>assertBalanceWriteEnabled("transfer"));
  assert.doesNotThrow(()=>assertNetworkWritesEnabled("transfer"));
}));

test("global write switch does not block an explicitly enabled operation",()=>withEnv({
  ...base,TRON_WRITES_ENABLED:"false",TRON_TRANSFER_ENABLED:"true"
},()=>{
  assert.equal(networkMasterFeatureEnabled("TRON_WRITES_ENABLED"),true);
  assert.doesNotThrow(()=>assertNetworkWritesEnabled("transfer"));
}));

test("native TRX transfer contributes to overall write readiness without enabling TRC-20 writes",()=>withEnv({
  ...base,TRON_TRX_TRANSFER_ENABLED:"true",TRON_TRANSFER_ENABLED:"false",TRON_FEE_LIMIT:"70000000"
},()=>{
  assert.equal(networkMasterFeatureEnabled("TRON_WRITES_ENABLED"),true);
  assert.equal(networkFeatureEnabled("TRON_TRX_TRANSFER_ENABLED"),true);
  assert.equal(networkFeatureEnabled("TRON_TRANSFER_ENABLED"),false);
}));

test("TRC-20 write readiness remains independent from native TRX transfer permission",()=>withEnv({
  ...base,TRON_TRX_TRANSFER_ENABLED:"true",TRON_TRANSFER_ENABLED:"false"
},()=>{
  assert.equal(networkMasterFeatureEnabled("TRON_WRITES_ENABLED"),true);
  assert.equal(networkFeatureEnabled("TRON_TRANSFER_ENABLED"),false);
  assert.equal(networkFeatureEnabled("TRON_TRX_TRANSFER_ENABLED"),true);
}));

test("network activation remains controlled by the one generic network switch",()=>{
  withEnv({...base,TRON_NETWORK_ENABLED:"false"},()=>assert.throws(()=>getNetworkConfig(),/TRON_NETWORK_ENABLED/));
});

test("suffix-style network permission variables are honored for their profile",()=>withEnv({
  ...base,TRON_NETWORKS_JSON:JSON.stringify([{network:"nile",enabled:true,chainId:"nile-chain",rpcUrl:"https://nile.rpc.example",permissions:{TRON_TRANSFER_ENABLED:false}}]),
  TRON_TRANSFER_ENABLED_NILE:"true",TRON_WRITES_ENABLED:"false"
},()=>{
  assert.equal(networkFeatureEnabled("TRON_TRANSFER_ENABLED","nile",false),true);
  assert.doesNotThrow(()=>assertNetworkWritesEnabled("transfer","nile"));
}));

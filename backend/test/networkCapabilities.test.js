import test from "node:test";
import assert from "node:assert/strict";
import { getWalletCapabilities } from "../src/server/controllers/tokenController.js";

const keys=["TRON_NETWORK","TRON_NETWORK_ENABLED","TRON_CHAIN_ID","TRON_RPC_URL","TRON_ALLOWANCE_ENABLED","TRON_CONTRACT_ALLOWLIST_ENABLED","TRON_NETWORKS_JSON","TRON_TRANSFER_ENABLED","TRON_TRX_TRANSFER_ENABLED","TRON_MAINNET_TRANSFER_ENABLED","TRON_NILE_TRANSFER_ENABLED","TRON_API_URL","TRON_HISTORY_API_URL"];
async function withEnv(values,run){const previous=Object.fromEntries(keys.map(key=>[key,process.env[key]]));for(const key of keys)delete process.env[key];Object.assign(process.env,values);try{return await run();}finally{for(const key of keys){if(previous[key]===undefined)delete process.env[key];else process.env[key]=previous[key];}}}
function responseRecorder(){return{statusCode:200,body:null,status(code){this.statusCode=code;return this;},json(body){this.body=body;return this;}}}
const base={TRON_NETWORK:"configured-network",TRON_NETWORK_ENABLED:"true",TRON_CHAIN_ID:"chain-id",TRON_RPC_URL:"https://rpc.example"};
test("capabilities expose supported reads by default for the enabled Render network",async()=>withEnv(base,async()=>{const res=responseRecorder();await getWalletCapabilities({query:{network:"mainnet"}},res);assert.equal(res.body.configurationReady,true);assert.equal(res.body.network,"configured-network");assert.equal(res.body.allowanceRead,true);assert.equal(res.body.contractAllowlist,false);assert.equal(res.body.customTokenRegistration,true);}));
test("legacy Render read switches cannot disable wallet balance or allowance reads",async()=>withEnv({...base,TRON_ALLOWANCE_ENABLED:"false"},async()=>{const res=responseRecorder();await getWalletCapabilities({query:{}},res);assert.equal(res.body.allowanceRead,true);assert.equal(res.body.balanceRead,true);assert.equal(res.body.tokenInfoRead,true);}));
test("generic Render permission explicitly enables allowance reads",async()=>withEnv({...base,TRON_ALLOWANCE_ENABLED:"true"},async()=>{const res=responseRecorder();await getWalletCapabilities({query:{}},res);assert.equal(res.body.allowanceRead,true);}));


test("contract allowlist does not disable personal custom-token registration",async()=>withEnv({...base,TRON_CONTRACT_ALLOWLIST_ENABLED:"true"},async()=>{const res=responseRecorder();await getWalletCapabilities({query:{}},res);assert.equal(res.body.contractAllowlist,false);assert.equal(res.body.customTokenRegistration,true);}));


test("history capability recognizes the dedicated history REST URL",async()=>withEnv({...base,TRON_HISTORY_API_URL:"https://history.example/v1"},async()=>{const res=responseRecorder();await getWalletCapabilities({query:{}},res);assert.equal(res.body.historyApiConfigured,true);}));

test("history capability remains false when neither history nor legacy REST URL is configured",async()=>withEnv(base,async()=>{const res=responseRecorder();await getWalletCapabilities({query:{}},res);assert.equal(res.body.historyApiConfigured,false);}));

test("capabilities mirror each requested network profile's per-operation Render permissions",async()=>withEnv({
 TRON_NETWORK:"mainnet",
 TRON_NETWORKS_JSON:JSON.stringify([
  {network:"mainnet",enabled:true,chainId:"main-chain",rpcUrl:"https://main.rpc.example",permissions:{TRON_TRANSFER_ENABLED:true,TRON_TRX_TRANSFER_ENABLED:false}},
  {network:"nile",enabled:true,chainId:"nile-chain",rpcUrl:"https://nile.rpc.example",permissions:{TRON_TRANSFER_ENABLED:false,TRON_TRX_TRANSFER_ENABLED:true}},
  {network:"shasta",enabled:true,chainId:"shasta-chain",rpcUrl:"https://shasta.rpc.example",permissions:{TRON_TRANSFER_ENABLED:false,TRON_TRX_TRANSFER_ENABLED:false}}
 ])
},async()=>{
 const main=responseRecorder();await getWalletCapabilities({query:{network:"mainnet"}},main);
 assert.equal(main.body.network,"mainnet");assert.equal(main.body.transfer,true);assert.equal(main.body.trxTransfer,false);assert.equal(main.body.writes,true);
 const nile=responseRecorder();await getWalletCapabilities({query:{network:"nile"}},nile);
 assert.equal(nile.body.network,"nile");assert.equal(nile.body.transfer,false);assert.equal(nile.body.trxTransfer,true);assert.equal(nile.body.writes,true);

 const shasta=responseRecorder();await getWalletCapabilities({query:{network:"shasta"}},shasta);
 assert.equal(shasta.body.network,"shasta");assert.equal(shasta.body.transfer,false);assert.equal(shasta.body.trxTransfer,false);assert.equal(shasta.body.writes,false);
}));

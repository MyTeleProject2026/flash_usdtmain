import test from "node:test";
import assert from "node:assert/strict";
import { getWalletCapabilities } from "../src/server/controllers/tokenController.js";

const keys=["TRON_NETWORK","TRON_NETWORK_ENABLED","TRON_CHAIN_ID","TRON_RPC_URL","TRON_ALLOWANCE_ENABLED","TRON_CONTRACT_ALLOWLIST_ENABLED","TRON_NETWORKS_JSON","TRON_WRITES_ENABLED","TRON_TRX_TRANSFER_ENABLED","TRON_FEE_LIMIT"];
async function withEnv(values,run){const previous=Object.fromEntries(keys.map(key=>[key,process.env[key]]));for(const key of keys)delete process.env[key];Object.assign(process.env,values);try{return await run();}finally{for(const key of keys){if(previous[key]===undefined)delete process.env[key];else process.env[key]=previous[key];}}}
function responseRecorder(){return{statusCode:200,body:null,status(code){this.statusCode=code;return this;},json(body){this.body=body;return this;}}}
const base={TRON_NETWORK:"configured-network",TRON_NETWORK_ENABLED:"true",TRON_CHAIN_ID:"chain-id",TRON_RPC_URL:"https://rpc.example"};
test("capabilities expose supported reads by default for the enabled Render network",async()=>withEnv(base,async()=>{const res=responseRecorder();await getWalletCapabilities({query:{network:"mainnet"}},res);assert.equal(res.body.configurationReady,true);assert.equal(res.body.network,"configured-network");assert.equal(res.body.allowanceRead,true);assert.equal(res.body.contractAllowlist,false);assert.equal(res.body.customTokenRegistration,true);}));
test("an explicit Render false disables an optional read",async()=>withEnv({...base,TRON_ALLOWANCE_ENABLED:"false"},async()=>{const res=responseRecorder();await getWalletCapabilities({query:{}},res);assert.equal(res.body.allowanceRead,false);}));
test("generic Render permission explicitly enables allowance reads",async()=>withEnv({...base,TRON_ALLOWANCE_ENABLED:"true"},async()=>{const res=responseRecorder();await getWalletCapabilities({query:{}},res);assert.equal(res.body.allowanceRead,true);}));


test("contract allowlist does not disable personal custom-token registration",async()=>withEnv({...base,TRON_CONTRACT_ALLOWLIST_ENABLED:"true"},async()=>{const res=responseRecorder();await getWalletCapabilities({query:{}},res);assert.equal(res.body.contractAllowlist,true);assert.equal(res.body.customTokenRegistration,true);}));


test("native TRX write readiness requires the master switch, operation switch and fee limit",async()=>withEnv({...base,TRON_WRITES_ENABLED:"true",TRON_TRX_TRANSFER_ENABLED:"true"},async()=>{const res=responseRecorder();await getWalletCapabilities({query:{}},res);assert.equal(res.body.nativeWrite,false);assert.equal(res.body.trxTransfer,false);assert.equal(res.body.writes,true);}));
test("native TRX write capability becomes ready only after fee limit is configured",async()=>withEnv({...base,TRON_WRITES_ENABLED:"true",TRON_TRX_TRANSFER_ENABLED:"true",TRON_FEE_LIMIT:"100000000"},async()=>{const res=responseRecorder();await getWalletCapabilities({query:{}},res);assert.equal(res.body.nativeWrite,true);assert.equal(res.body.trxTransfer,true);}));
test("native TRX write capability respects an explicit per-operation restriction",async()=>withEnv({...base,TRON_WRITES_ENABLED:"true",TRON_TRX_TRANSFER_ENABLED:"false",TRON_FEE_LIMIT:"100000000"},async()=>{const res=responseRecorder();await getWalletCapabilities({query:{}},res);assert.equal(res.body.nativeWrite,false);assert.equal(res.body.trxTransfer,false);}));

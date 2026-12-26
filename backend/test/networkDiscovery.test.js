import test from "node:test";
import assert from "node:assert/strict";
import { getNetwork } from "../src/server/controllers/tokenController.js";

const keys=["TRON_NETWORK","TRON_NETWORK_DISPLAY_NAME","TRON_NETWORK_ENABLED","TRON_CHAIN_ID","TRON_RPC_URL","TRON_API_URL","TRON_CONTRACT_ADDRESS","TRON_NETWORKS_JSON"];
async function withEnv(values,run){const previous=Object.fromEntries(keys.map(key=>[key,process.env[key]]));for(const key of keys)delete process.env[key];Object.assign(process.env,values);try{return await run();}finally{for(const key of keys){if(previous[key]===undefined)delete process.env[key];else process.env[key]=previous[key];}}}
function responseRecorder(){return{statusCode:200,body:null,status(code){this.statusCode=code;return this;},json(body){this.body=body;return this;}}}
const base={TRON_NETWORK:"render-network",TRON_NETWORK_ENABLED:"true",TRON_CHAIN_ID:"chain-id",TRON_RPC_URL:"https://rpc.example"};
test("network discovery returns the one Render-configured profile",async()=>withEnv(base,async()=>{const res=responseRecorder();await getNetwork({query:{}},res);assert.equal(res.statusCode,200);assert.equal(res.body.configurationReady,true);assert.equal(res.body.network,"render-network");assert.equal(res.body.availableNetworks.length,1);assert.equal(res.body.availableNetworks[0].selected,true);}));
test("client network query cannot switch away from the Render-configured profile",async()=>withEnv(base,async()=>{const res=responseRecorder();await getNetwork({query:{network:"another-network"}},res);assert.equal(res.statusCode,200);assert.equal(res.body.network,"render-network");assert.equal(res.body.chainId,"chain-id");}));
test("incomplete single-network settings are reported without exposing secrets",async()=>withEnv({...base,TRON_RPC_URL:""},async()=>{const res=responseRecorder();await getNetwork({query:{}},res);assert.equal(res.statusCode,200);assert.equal(res.body.configurationReady,false);assert.match(res.body.configurationError,/TRON_RPC_URL/);}));

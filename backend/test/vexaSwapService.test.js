import test from "node:test";
import assert from "node:assert/strict";
import { findVexaSwapPaths, getVexaSwapConfig, verifyVexaSwapOutput } from "../src/server/services/vexaSwapService.js";

const edge=(from,to,address)=>({from,to,address});

test("VexaSwap reads factory and router addresses from the selected TRON network profile",()=>{
  const keys=[
    "TRON_NETWORK","TRON_NETWORK_ENABLED","TRON_NETWORKS_JSON",
    "TRON_MAINNET_VEXASWAP_ENABLED","TRON_MAINNET_VEXASWAP_SWAP_ENABLED",
    "TRON_MAINNET_VEXASWAP_FACTORY_ADDRESS","TRON_MAINNET_VEXASWAP_ROUTER_ADDRESS"
  ];
  const previous=Object.fromEntries(keys.map(key=>[key,process.env[key]]));
  try{
    process.env.TRON_NETWORK="mainnet";
    process.env.TRON_NETWORK_ENABLED="true";
    process.env.TRON_NETWORKS_JSON=JSON.stringify([{
      network:"mainnet",enabled:true,rpcUrl:"https://api.trongrid.io",
      chainId:"728126428",permissions:{}
    }]);
    process.env.TRON_MAINNET_VEXASWAP_ENABLED="true";
    process.env.TRON_MAINNET_VEXASWAP_SWAP_ENABLED="true";
    process.env.TRON_MAINNET_VEXASWAP_FACTORY_ADDRESS="TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
    process.env.TRON_MAINNET_VEXASWAP_ROUTER_ADDRESS="TJRabPrwbZy45sbavfcjinPJC18kjpRTv8";
    const config=getVexaSwapConfig("mainnet",{requireSwap:true});
    assert.equal(config.factoryAddress,process.env.TRON_MAINNET_VEXASWAP_FACTORY_ADDRESS);
    assert.equal(config.routerAddress,process.env.TRON_MAINNET_VEXASWAP_ROUTER_ADDRESS);
    assert.equal(config.swapEnabled,true);
  }finally{
    for(const key of keys){
      if(previous[key]===undefined)delete process.env[key];
      else process.env[key]=previous[key];
    }
  }
});

test("VexaSwap route discovery finds direct and multi-hop routes without cycles",()=>{
  const graph=new Map([
    ["a",[edge("A","B","AB"),edge("A","C","AC")]],
    ["b",[edge("B","A","AB"),edge("B","C","BC"),edge("B","D","BD")]],
    ["c",[edge("C","A","AC"),edge("C","B","BC"),edge("C","D","CD")]],
    ["d",[edge("D","B","BD"),edge("D","C","CD")]]
  ]);
  const paths=findVexaSwapPaths(graph,"A","D",4,20);
  const actual=paths.map(item=>item.path.join("->")).sort();
  const expected=[
    ["A","B","D"],["A","B","C","D"],["A","C","D"],["A","C","B","D"]
  ].map(path=>path.join("->")).sort();
  assert.deepEqual(actual,expected);
  assert.ok(paths.every(item=>item.path.length<=5));
  assert.ok(paths.every(item=>new Set(item.path).size===item.path.length));
});

test("VexaSwap receipt verification counts only output-token transfers to the prepared wallet",()=>{
  const addressHex={TOutput:"41"+"a".repeat(40),TWrong:"41"+"c".repeat(40),TWallet:"41"+"b".repeat(40),Tpool:"41"+"d".repeat(40)};
  const web={
    address:{
      toHex:value=>addressHex[value]||String(value).toLowerCase(),
      fromHex:value=>String(value).toLowerCase()
    }
  };
  const operation={tokenOut:"TOutput",poolAddresses:["Tpool"],minAmountOutRaw:"900"};
  const wallet="TWallet";
  const topic0="ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
  const topic=(value)=>String(value).toLowerCase().padStart(64,"0");
  const logs=[
    {address:"41"+"a".repeat(40),topics:[topic0,topic("d".repeat(40)),topic("b".repeat(40))],data:"0x3e8"},
    {address:"41"+"c".repeat(40),topics:[topic0,topic("Tpool"),topic("b".repeat(40))],data:"0x3e8"},
    {address:"41"+"a".repeat(40),topics:[topic0,topic("Tpool"),topic("c".repeat(40))],data:"0xffff"}
  ];
  const result=verifyVexaSwapOutput({logs,web,operation,signerAddress:wallet});
  assert.equal(result.verified,true);
  assert.equal(result.amountOutRaw,"1000");
});

test("VexaSwap receipt verification never accepts a missing or insufficient output transfer",()=>{
  const addressHex={TOutput:"41"+"a".repeat(40),TWallet:"41"+"b".repeat(40),Tpool:"41"+"d".repeat(40)};
  const web={address:{toHex:value=>addressHex[value]||String(value).toLowerCase(),fromHex:value=>String(value).toLowerCase()}};
  const operation={tokenOut:"TOutput",poolAddresses:["Tpool"],minAmountOutRaw:"1000"};
  const topic0="ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
  const topic=(value)=>String(value).toLowerCase().padStart(64,"0");
  const logs=[{address:"41"+"a".repeat(40),topics:[topic0,topic("Tpool"),topic("b".repeat(40))],data:"0x3e7"}];
  assert.equal(verifyVexaSwapOutput({logs,web,operation,signerAddress:"TWallet"}).verified,false);
  assert.equal(verifyVexaSwapOutput({logs:[],web,operation,signerAddress:"TWallet"}).verified,false);
});

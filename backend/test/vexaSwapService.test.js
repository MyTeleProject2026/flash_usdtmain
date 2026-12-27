import test from "node:test";
import assert from "node:assert/strict";
import { findVexaSwapPaths, verifyVexaSwapOutput } from "../src/server/services/vexaSwapService.js";

const edge=(from,to,address)=>({from,to,address});
test("VexaSwap route discovery finds direct and multi-hop routes without cycles",()=>{
  const graph=new Map([
    ["A",[edge("A","B","AB"),edge("A","C","AC")]],
    ["B",[edge("B","A","AB"),edge("B","C","BC"),edge("B","D","BD")]],
    ["C",[edge("C","A","AC"),edge("C","B","BC"),edge("C","D","CD")]],
    ["D",[edge("D","B","BD"),edge("D","C","CD")]]
  ]);
  const paths=findVexaSwapPaths(graph,"A","D",4,20);
  assert.deepEqual(paths.map(item=>item.path),[
    ["A","B","D"],["A","B","C","D"],["A","C","D"],["A","C","B","D"]
  ]);
  assert.ok(paths.every(item=>item.path.length<=5));
  assert.ok(paths.every(item=>new Set(item.path).size===item.path.length));
});

test("VexaSwap receipt verification counts only output-token transfers to the prepared wallet",()=>{
  const web={
    address:{
      toHex:value=>String(value).toLowerCase(),
      fromHex:value=>String(value).toLowerCase()
    }
  };
  const operation={tokenOut:"TOutput",minAmountOutRaw:"900"};
  const wallet="TWallet";
  const topic0="ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
  const topic=(value)=>String(value).toLowerCase().padStart(64,"0");
  const logs=[
    {address:"TOutput",topics:[topic0,topic("Tpool"),topic(wallet)],data:"0x3e8"},
    {address:"TWrong",topics:[topic0,topic("Tpool"),topic(wallet)],data:"0x3e8"},
    {address:"TOutput",topics:[topic0,topic("Tpool"),topic("TOther")],data:"0xffff"}
  ];
  const result=verifyVexaSwapOutput({logs,web,operation,signerAddress:wallet});
  assert.equal(result.verified,true);
  assert.equal(result.amountOutRaw,"1000");
});

test("VexaSwap receipt verification never accepts a missing or insufficient output transfer",()=>{
  const web={address:{toHex:value=>String(value).toLowerCase(),fromHex:value=>String(value).toLowerCase()}};
  const operation={tokenOut:"TOutput",minAmountOutRaw:"1000"};
  const topic0="ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
  const topic=(value)=>String(value).toLowerCase().padStart(64,"0");
  const logs=[{address:"TOutput",topics:[topic0,topic("Tpool"),topic("TWallet")],data:"0x3e7"}];
  assert.equal(verifyVexaSwapOutput({logs,web,operation,signerAddress:"TWallet"}).verified,false);
  assert.equal(verifyVexaSwapOutput({logs:[],web,operation,signerAddress:"TWallet"}).verified,false);
});

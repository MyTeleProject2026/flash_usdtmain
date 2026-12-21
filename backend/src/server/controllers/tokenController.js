import asyncHandler from "express-async-handler";
import User from "../models/User.js";
import {getNetworkConfig,getTokenContract,getTronWeb} from "../services/tronService.js";
const validAddress=(web,address)=>typeof address==="string"&&web.isAddress(address);
export const getNetwork=asyncHandler(async(_req,res)=>{const c=getNetworkConfig();res.json({network:c.network,contractAddress:c.contractAddress||null});});
export const getBalance=asyncHandler(async(req,res)=>{
 const address=String(req.query.address||""),{tronWeb,config,contract}=await getTokenContract();
 if(!validAddress(tronWeb,address))return res.status(400).json({message:"Valid TRON address required"});
 const [raw,decimals,symbol,name]=await Promise.all([contract.balanceOf(address).call(),contract.decimals().call().catch(()=>config.decimals),contract.symbol().call().catch(()=>"TEST"),contract.name().call().catch(()=>"Test Token")]);
 const d=Number(decimals);res.json({address,network:config.network,contractAddress:config.contractAddress,name,symbol,decimals:d,rawBalance:raw.toString(),balance:Number(raw.toString())/(10**d)});
});
export const getAllowance=asyncHandler(async(req,res)=>{
 const {owner,spender}=req.query,{tronWeb,config,contract}=await getTokenContract();
 if(!validAddress(tronWeb,owner)||!validAddress(tronWeb,spender))return res.status(400).json({message:"Valid owner and spender addresses required"});
 const [raw,decimals]=await Promise.all([contract.allowance(owner,spender).call(),contract.decimals().call().catch(()=>config.decimals)]),d=Number(decimals);
 res.json({network:config.network,contractAddress:config.contractAddress,rawAllowance:raw.toString(),allowance:Number(raw.toString())/(10**d),decimals:d});
});
export const verifyTransaction=asyncHandler(async(req,res)=>{
 const txID=String(req.params.txID||"");if(!/^[0-9a-fA-F]{64}$/.test(txID))return res.status(400).json({message:"Invalid transaction ID"});
 const c=getNetworkConfig(),web=getTronWeb(),[tx,info]=await Promise.all([web.trx.getTransaction(txID),web.trx.getTransactionInfo(txID)]);
 if(!tx?.txID||!info?.id)return res.status(404).json({status:"not_found",txID});
 const result=info.receipt?.result||info.result||"PENDING",confirmed=result==="SUCCESS";
 if(confirmed)await User.updateOne({_id:req.user._id},{$addToSet:{transactions:{txID,network:c.network,contractAddress:c.contractAddress||"unknown",status:"confirmed",timestamp:info.blockTimeStamp?new Date(info.blockTimeStamp):new Date()}}});
 res.json({txID,network:c.network,blockNumber:info.blockNumber??null,status:confirmed?"confirmed":result==="PENDING"?"pending":"failed",confirmed,contractAddress:c.contractAddress||null});
});
export const unsupportedWrite=(_req,res)=>res.status(501).json({message:"Wallet transactions must be reviewed and signed by the wallet owner. This server never accepts private keys or recovery phrases."});
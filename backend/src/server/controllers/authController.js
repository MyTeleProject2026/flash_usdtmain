import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import asyncHandler from "express-async-handler";
import User from "../models/User.js";
const issueToken=user=>jwt.sign({userId:user._id.toString()},process.env.JWT_SECRET,{expiresIn:"7d",issuer:"mtp-tron-api",audience:"mtp-tron-app"});
export const register=asyncHandler(async(req,res)=>{
 const name=String(req.body.name||"").trim(),email=String(req.body.email||"").trim().toLowerCase(),password=String(req.body.password||""),walletAddress=String(req.body.walletAddress||"").trim();
 if(!name||name.length>80||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||password.length<10||!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(walletAddress))return res.status(400).json({message:"Provide a username, valid email, password of at least 10 characters, and valid TRON wallet address"});
 if(await User.exists({$or:[{email},{walletAddress}]}))return res.status(409).json({message:"Email or TRON wallet address is already registered"});
 let user;
 try {
  user=await User.create({name,email,walletAddress,password:await bcrypt.hash(password,12)});
 } catch(error) {
  // The preflight exists() check improves the common path; unique MongoDB
  // indexes remain the source of truth when two registrations race.
  if(error?.code===11000) {
   return res.status(409).json({message:"Email or TRON wallet address is already registered"});
  }
  throw error;
 }
 return res.status(201).json({token:issueToken(user),user:{userId:user._id,name:user.name,email:user.email,walletAddress:user.walletAddress}});
});
export const login=asyncHandler(async(req,res)=>{
 const email=String(req.body.email||"").trim().toLowerCase(),password=String(req.body.password||"");
 const user=await User.findOne({email}).select("+password");
 if(!user||!(await bcrypt.compare(password,user.password)))return res.status(401).json({message:"Invalid email or password"});
 return res.json({token:issueToken(user),user:{userId:user._id,name:user.name,email:user.email,walletAddress:user.walletAddress}});
});
export const me=asyncHandler(async(req,res)=>res.json({user:{userId:req.user._id,name:req.user.name,email:req.user.email,walletAddress:req.user.walletAddress}}));
import express from "express";
import auth from "../middleware/auth.js";
import {getNetwork,getBalance,getAllowance,verifyTransaction,unsupportedWrite} from "../controllers/tokenController.js";
const router=express.Router();router.get("/network",auth,getNetwork);router.get("/balance",auth,getBalance);router.get("/allowance",auth,getAllowance);router.get("/transactions/:txID",auth,verifyTransaction);
for(const action of ["transfer","mint","burn","approve","transferFrom"])router.post(`/${action}`,auth,unsupportedWrite);
export default router;
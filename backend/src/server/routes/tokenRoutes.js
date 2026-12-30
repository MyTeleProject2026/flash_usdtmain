import express from "express";
import { prepareWalletOracleUpdate, prepareWalletReporterAuthorizationUpdate } from "../controllers/oracleWalletController.js";
import auth from "../middleware/auth.js";
import { getNetwork,getBalance,getPublicMarketPrice,getPublicOraclePrice,getPublicMarketPools,getTokenMetadata,getTokenRegistry,getWalletCapabilities,registerCustomToken,getVexaSwapQuote,getVexaSwapPool,getAllowance,getNativeBalance,getHistory,verifyTransaction,prepareTransaction,createWalletConnect,createWalletSign,walletCallback,getWalletRequest,listPreparedTransactions,broadcastPreparedTransaction } from "../controllers/tokenController.js";
const router=express.Router();
router.post("/wallet/callback",walletCallback);
router.post("/oracle/publish/prepare",auth,prepareWalletOracleUpdate);
router.post("/oracle/reporter/authorize/prepare",auth,prepareWalletReporterAuthorizationUpdate);

// These endpoints expose public blockchain/configuration data only. They
// require a valid TRON address in the query when no authenticated wallet is
// available, but they must remain readable by watch-only wallets and public
// portfolio clients. Never attach user-specific records or secrets here.
router.get("/network",getNetwork);
router.get("/capabilities",getWalletCapabilities);
router.get("/market-price/:contractAddress",getPublicMarketPrice);
router.get("/oracle-price/:contractAddress",getPublicOraclePrice);
router.get("/market-pools/:contractAddress",getPublicMarketPools);
router.get("/balance",getBalance);
router.get("/metadata",getTokenMetadata);
router.get("/native-balance",getNativeBalance);
router.get("/allowance",getAllowance);
router.get("/history",getHistory);

// The token registry contains per-account custom-token records and therefore
// remains authenticated. All state-changing wallet and transaction routes
// also remain authenticated and wallet-bound.
router.get("/tokens",auth,getTokenRegistry);
router.post("/tokens",auth,registerCustomToken);
router.post("/swap/quote",auth,getVexaSwapQuote);
router.get("/swap/pool",auth,getVexaSwapPool);
router.get("/transactions",auth,listPreparedTransactions);
router.get("/transactions/:txID",auth,verifyTransaction);
router.post("/transactions/:txID/broadcast",auth,broadcastPreparedTransaction);
router.post("/wallet/connect",auth,createWalletConnect);
router.post("/wallet/sign",auth,createWalletSign);
router.get("/wallet/requests/:actionId",auth,getWalletRequest);
router.post("/prepare/:action",auth,prepareTransaction);
export default router;

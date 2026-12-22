import express from "express";
import { register, login, me } from "../controllers/authController.js";
import { saveWalletBackup, getWalletBackup, deleteWalletBackup } from "../controllers/walletBackupController.js";
import auth from "../middleware/auth.js";

const router = express.Router();
router.post("/register", register);
router.post("/login", login);
router.get("/me", auth, me);
router.put("/wallet-backup", auth, saveWalletBackup);
router.get("/wallet-backup", auth, getWalletBackup);
router.delete("/wallet-backup", auth, deleteWalletBackup);
export default router;

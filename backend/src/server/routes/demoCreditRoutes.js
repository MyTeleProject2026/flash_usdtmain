import express from "express";
import auth from "../middleware/auth.js";
import { createDemoCredit, getDemoCredits } from "../controllers/demoCreditController.js";

const router = express.Router();
router.use(auth);
router.get("/", getDemoCredits);
router.post("/", createDemoCredit);
export default router;

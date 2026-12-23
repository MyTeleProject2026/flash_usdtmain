import "dotenv/config";
import express from "express";
import cors from "cors";
import connectDb from "./config/dbconnection.js";
import authRoutes from "./routes/authRoutes.js";
import tokenRoutes from "./routes/tokenRoutes.js";
import renderEnvironmentRoutes from "./routes/renderEnvironmentRoutes.js";
import { errorHandler, notFound } from "./middleware/errorHandler.js";
import { getNetworkConfig } from "./services/tronService.js";
import PreparedTransaction from "./models/PreparedTransaction.js";

const app = express();
const port = Number(process.env.PORT || 3002);
const origins = (process.env.FRONTEND_URL || "http://localhost:3000").split(",").map(x => x.trim()).filter(Boolean);
app.disable("x-powered-by");
app.use(cors({ origin(origin, cb) {
  if (!origin || origins.includes("*") || origins.includes(origin)) return cb(null, true);
  return cb(new Error("Origin is not allowed by CORS"));
}, credentials: true }));
app.use(express.json({ limit: "32kb" }));
const healthHandler = (_req, res) => {
  let network = "misconfigured";
  try { network = getNetworkConfig().network; } catch {}
  res.json({ status: "ok", service: "mtp-tron-api", network, timestamp: new Date().toISOString() });
};
app.get("/health", healthHandler);
app.get("/api/health", healthHandler);
app.use("/api/auth", authRoutes);
app.use("/api/token", tokenRoutes);
app.use("/api/admin/render-environment", renderEnvironmentRoutes);
app.use(notFound);
app.use(errorHandler);

async function start() {
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) throw new Error("JWT_SECRET must contain at least 32 characters");
  await connectDb();
  // Older deployments may still have a TTL index on PreparedTransaction.expiresAt.
  // Remove it: signing expiry must never delete the permanent transaction ledger.
  const transactionIndexes = await PreparedTransaction.collection.indexes();
  for (const index of transactionIndexes) {
    if (index.key?.expiresAt === 1 && index.expireAfterSeconds !== undefined) {
      await PreparedTransaction.collection.dropIndex(index.name);
      console.log(`Removed obsolete transaction-history TTL index: ${index.name}`);
    }
  }
  await PreparedTransaction.createIndexes();
  getNetworkConfig();
  app.listen(port, () => console.log(`API listening on ${port}`));
}
start().catch(error => { console.error("Startup failed:", error.message); process.exit(1); });
export default app;
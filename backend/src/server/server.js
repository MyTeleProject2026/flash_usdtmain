import "dotenv/config";
import express from "express";
import cors from "cors";
import mongoose from "mongoose";
import connectDb from "./config/dbconnection.js";
import authRoutes from "./routes/authRoutes.js";
import tokenRoutes from "./routes/tokenRoutes.js";
import renderEnvironmentRoutes from "./routes/renderEnvironmentRoutes.js";
import { errorHandler, notFound } from "./middleware/errorHandler.js";
import PreparedTransaction from "./models/PreparedTransaction.js";
import User from "./models/User.js";
import WalletRequest from "./models/WalletRequest.js";
import WalletBackup from "./models/WalletBackup.js";
import { getNetworkConfig } from "./services/tronService.js";

const app = express();
const port = Number(process.env.PORT);
const origins = (process.env.FRONTEND_URL || "").split(",").map(x => x.trim()).filter(Boolean);
app.disable("x-powered-by");
app.use(cors({ origin(origin, cb) {
  if (!origin || origins.includes("*") || origins.includes(origin)) return cb(null, true);
  return cb(new Error("Origin is not allowed by CORS"));
}, credentials: true }));
app.use(express.json({ limit: "32kb" }));

let isReady = false;
const healthHandler = (_req, res) => {
  let network = "misconfigured";
  try { network = getNetworkConfig().network; } catch {}
  const status = isReady ? 200 : 503;
  res.status(status).json({
    status: isReady ? "ok" : "starting",
    service: "mtp-tron-api",
    database: isReady ? "connected" : "initializing",
    network,
    timestamp: new Date().toISOString()
  });
};
app.get("/health", healthHandler);
app.get("/api/health", healthHandler);
app.use("/api/auth", authRoutes);
app.use("/api/token", tokenRoutes);
app.use("/api/admin/render-environment", renderEnvironmentRoutes);
app.use(notFound);
app.use(errorHandler);

let httpServer;
let shuttingDown = false;

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}; gracefully shutting down HTTP server`);
  if (httpServer) {
    await new Promise(resolve => httpServer.close(resolve));
  }
  try {
    await mongoose.disconnect();
    console.log("MongoDB disconnected; shutdown complete");
  } catch (error) {
    console.error("MongoDB disconnect failed during shutdown:", error.message);
    process.exitCode = 1;
  }
}

process.once("SIGTERM", () => { void shutdown("SIGTERM"); });
process.once("SIGINT", () => { void shutdown("SIGINT"); });

async function initializeApplication() {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be provided by the hosting platform");
  if (!process.env.FRONTEND_URL) throw new Error("FRONTEND_URL must be configured in Render");
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
    throw new Error("JWT_SECRET must contain at least 32 characters");
  }

  console.log("Startup: connecting to MongoDB");
  await connectDb();
  console.log("Startup: MongoDB connection established; checking transaction indexes");

  const transactionIndexes = await PreparedTransaction.collection.indexes();
  for (const index of transactionIndexes) {
    if (index.key?.expiresAt === 1 && index.expireAfterSeconds !== undefined) {
      console.log(`Startup: removing obsolete transaction-history TTL index ${index.name}`);
      await PreparedTransaction.collection.dropIndex(index.name);
      console.log(`Removed obsolete transaction-history TTL index: ${index.name}`);
    }
  }

  console.log("Startup: ensuring application database indexes exist");
  // Explicitly create indexes for every persisted feature, rather than relying
  // on background autoIndex behavior in a production deployment. This enforces
  // unique accounts, one backup per account, expiring wallet requests, and
  // transaction lookup/expiry indexes before the API is marked ready.
  await Promise.all([
    User.createIndexes(),
    WalletBackup.createIndexes(),
    WalletRequest.createIndexes(),
    PreparedTransaction.createIndexes()
  ]);
  console.log("Startup: all application database indexes are ready");
  isReady = true;
  console.log("Startup complete; API is ready");
}

// Bind the HTTP port before database initialization so Render can detect the
// web service even while MongoDB is connecting. /health remains 503 until all
// required startup work has completed, so the service is not marked healthy early.
httpServer = app.listen(port, "0.0.0.0", () => {
  console.log(`HTTP listener bound on 0.0.0.0:${port}; initialization is pending`);
  initializeApplication().catch(error => {
    isReady = false;
    console.error("Startup failed:", error.name || "Error", error.message || "Unknown startup error");
    if (httpServer) {
      httpServer.close(() => process.exit(1));
    } else {
      process.exit(1);
    }
  });
});

export default app;

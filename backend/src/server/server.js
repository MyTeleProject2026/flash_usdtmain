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
import { getNetworkConfig } from "./services/tronService.js";
import { checkMongoReadiness } from "./services/readiness.js";
import { runTransactionReconciliation } from "./jobs/reconcileTransactions.js";
import OracleObservation from "./models/OracleObservation.js";
import OraclePublicationRequest from "./models/OraclePublicationRequest.js";
import { runOracleObservationCollection } from "./jobs/collectOracleObservations.js";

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
const healthHandler = async (_req, res) => {
  let network = "misconfigured";
  try { network = getNetworkConfig().network; } catch {}
  const databaseReady = isReady && await checkMongoReadiness(mongoose.connection, 1500);
  const status = databaseReady ? 200 : 503;
  res.status(status).json({
    status: databaseReady ? "ok" : isReady ? "degraded" : "starting",
    service: "mtp-tron-api",
    database: databaseReady ? "connected" : isReady ? "unavailable" : "initializing",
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
let reconciliationTimer = null;
let reconciliationRunning = false;
let oracleObservationTimer = null;
let oracleObservationRunning = false;
async function runReconciliationTick() {
  if (!isReady || shuttingDown || reconciliationRunning) return;
  reconciliationRunning = true;
  try {
    const stats = await runTransactionReconciliation();
    if (stats.scanned > 0) console.log(JSON.stringify({ event: "transaction_reconciliation_tick", ...stats }));
  } catch (error) {
    console.error(JSON.stringify({ event: "transaction_reconciliation_tick_failed", message: error.message || "Unknown error" }));
  } finally {
    reconciliationRunning = false;
  }
}

async function runOracleObservationTick() {
  if (!isReady || shuttingDown || oracleObservationRunning) return;
  oracleObservationRunning = true;
  try {
    const stats = await runOracleObservationCollection();
    console.log(JSON.stringify({ event: "oracle_observation_worker_tick", ...stats }));
  } catch (error) {
    console.error(JSON.stringify({
      event: "oracle_observation_worker_tick_failed",
      message: error.message || "Unknown error"
    }));
  } finally {
    oracleObservationRunning = false;
  }
}

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}; gracefully shutting down HTTP server`);
  if (reconciliationTimer) clearInterval(reconciliationTimer);
  if (oracleObservationTimer) clearInterval(oracleObservationTimer);
  if (httpServer) {
    await new Promise(resolve => httpServer.close(resolve));
  }
  while (reconciliationRunning || oracleObservationRunning) await new Promise(resolve => setTimeout(resolve, 100));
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

  console.log("Startup: ensuring transaction indexes exist");
  await PreparedTransaction.createIndexes();
  await OracleObservation.createIndexes();
  await OraclePublicationRequest.createIndexes();
  isReady = true;
  console.log("Startup complete; API is ready");
  // Reconcile accepted/ambiguous broadcasts and solidified receipts continuously.
  // The job never accesses wallet keys and fails closed when chain/effect proof is absent.
  void runReconciliationTick();
  reconciliationTimer = setInterval(() => { void runReconciliationTick(); }, 60_000);
  reconciliationTimer.unref?.();
  console.log("Transaction reconciliation worker scheduled (60-second interval)");
  // Oracle collection only records verified observations. It never signs or
  // publishes prices, so no reporter key is needed by this web service.
  oracleObservationTimer = setInterval(() => { void runOracleObservationTick(); }, 5 * 60_000);
  oracleObservationTimer.unref?.();
  console.log("Oracle observation worker scheduled (300-second interval)");
  void runOracleObservationTick();
}

// Bind the HTTP port before database initialization so Render can detect the
// web service even while MongoDB is connecting. /health remains 503 until all
// required startup work has completed and the database answers a live ping.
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
